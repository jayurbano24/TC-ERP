import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS } from '../domain/labGateTechnologyScope';
import {
  LAB_GATE_OPERATION_CODES,
  type LabGateEnforcementMode,
  type LabGateOperationCode,
} from '../domain/labGateRuntimePolicy';
import { readLabGateEffectiveFromDate } from '../domain/labGateEffectiveFrom';
import { listLabGatePolicyAudit, loadActiveLabGateRuntimePolicy } from '../infrastructure/labGatePolicyRepository';

const MIN_ADMIN_EFFECTIVE_FROM = readLabGateEffectiveFromDate();

const UpdateBody = z.object({
  general_obligation_enabled: z.boolean(),
  enforcement_mode: z.enum(['informational', 'mandatory']),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Ignorado en servidor: no se puede activar vía API hasta Fase 2 explícita. */
  transactional_gate_authorized: z.boolean().optional(),
  change_reason: z.string().min(3).max(2000),
  technologies: z
    .array(
      z.object({
        technology_id: z.string().uuid(),
        enabled: z.boolean(),
      }),
    )
    .length(3),
  operations: z.array(
    z.object({
      operation_code: z.enum(LAB_GATE_OPERATION_CODES as unknown as [LabGateOperationCode, ...LabGateOperationCode[]]),
      block_when_mandatory: z.boolean(),
    }),
  ),
});

export type LabGatePolicyDto = {
  version: number;
  general_obligation_enabled: boolean;
  enforcement_mode: LabGateEnforcementMode;
  effective_from: string;
  transactional_gate_authorized: boolean;
  technologies: { technology_id: string; enabled: boolean; label: string }[];
  operations: { operation_code: LabGateOperationCode; block_when_mandatory: boolean; label: string }[];
  last_modified_at?: string;
  last_modified_by?: string;
};

const TECH_LABELS: Record<string, string> = {
  [LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.ONT_GPON]: 'ONT / GPON',
  [LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.EMTA_DOCSIS_3_0]: 'EMTA DOCSIS 3.0',
  [LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS.EMTA_DOCSIS_3_1]: 'EMTA DOCSIS 3.1',
};

const OP_LABELS: Record<LabGateOperationCode, string> = {
  'GATE:INITIAL_DIAGNOSTIC': 'Diagnóstico inicial (consulta)',
  'GATE:QUALITY_CONTROL': 'Control de calidad',
  'GATE:DISPATCH': 'Despacho',
  'WORKSHOP:REPARACIÓN COMPLETADA': 'Reparación',
  'WORKSHOP:REACONDICIONADO COMPLETADO': 'Reacondicionamiento',
  'WORKSHOP:CONTROL DE CALIDAD COMPLETADO': 'Completar control de calidad',
};

export async function getLabGatePolicyForAdmin(supabase: SupabaseClient): Promise<LabGatePolicyDto> {
  const runtime = await loadActiveLabGateRuntimePolicy(supabase);
  const technologies = Object.values(LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS).map((id) => ({
    technology_id: id,
    enabled: runtime.technologyEnabled.get(id) !== false,
    label: TECH_LABELS[id] ?? id,
  }));
  const operations = LAB_GATE_OPERATION_CODES.map((code) => ({
    operation_code: code,
    block_when_mandatory: runtime.operationBlockWhenMandatory.get(code) === true,
    label: OP_LABELS[code],
  }));

  return {
    version: runtime.version,
    general_obligation_enabled: runtime.generalObligationEnabled,
    enforcement_mode: runtime.enforcementMode,
    effective_from: runtime.effectiveFrom,
    transactional_gate_authorized: runtime.transactionalGateAuthorized,
    technologies,
    operations,
    last_modified_at: runtime.lastModifiedAt,
    last_modified_by: runtime.lastModifiedByName,
  };
}

export async function updateLabGatePolicy(
  admin: SupabaseClient,
  userId: string,
  userName: string,
  raw: unknown,
): Promise<{ ok: true; version: number } | { ok: false; error: string }> {
  const parsed = UpdateBody.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: 'VALIDATION_ERROR' };
  }

  const allowedIds = new Set(Object.values(LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS));
  for (const t of parsed.data.technologies) {
    if (!allowedIds.has(t.technology_id)) {
      return { ok: false, error: 'TECHNOLOGY_NOT_ALLOWED' };
    }
  }

  if (parsed.data.effective_from < MIN_ADMIN_EFFECTIVE_FROM) {
    return { ok: false, error: 'EFFECTIVE_FROM_BEFORE_MINIMUM' };
  }

  const { data: current } = await admin
    .from('lab_gate_settings')
    .select('*')
    .eq('is_active', true)
    .maybeSingle();

  const newVersion = current ? Number(current.version) + 1 : 1;

  const transactionalGateAuthorized = current
    ? Boolean(current.transactional_gate_authorized)
    : false;

  if (current) {
    await admin.from('lab_gate_settings').update({ is_active: false }).eq('id', current.id);
  }

  const snapshot = {
    general_obligation_enabled: parsed.data.general_obligation_enabled,
    enforcement_mode: parsed.data.enforcement_mode,
    effective_from: parsed.data.effective_from,
    transactional_gate_authorized: transactionalGateAuthorized,
    technologies: parsed.data.technologies,
    operations: parsed.data.operations,
  };

  const { data: inserted, error: insErr } = await admin
    .from('lab_gate_settings')
    .insert({
      version: newVersion,
      is_active: true,
      general_obligation_enabled: parsed.data.general_obligation_enabled,
      enforcement_mode: parsed.data.enforcement_mode,
      effective_from: parsed.data.effective_from,
      transactional_gate_authorized: transactionalGateAuthorized,
      created_by: userId,
      created_by_name: userName,
      change_reason: parsed.data.change_reason,
    })
    .select('id')
    .single();

  if (insErr || !inserted) {
    if (current) {
      await admin.from('lab_gate_settings').update({ is_active: true }).eq('id', current.id);
    }
    return { ok: false, error: insErr?.message ?? 'INSERT_FAILED' };
  }

  const settingsId = inserted.id;

  async function compensateAfterPartialWrite(reason: string): Promise<{ ok: false; error: string }> {
    await admin.from('lab_gate_technology_policies').delete().eq('settings_id', settingsId);
    await admin.from('lab_gate_operation_policies').delete().eq('settings_id', settingsId);
    await admin.from('lab_gate_policy_audit').delete().eq('settings_id', settingsId);
    await admin.from('lab_gate_settings').delete().eq('id', settingsId);
    if (current) {
      await admin.from('lab_gate_settings').update({ is_active: true }).eq('id', current.id);
    }
    return { ok: false, error: reason };
  }

  const { error: techErr } = await admin.from('lab_gate_technology_policies').insert(
    parsed.data.technologies.map((t) => ({
      settings_id: settingsId,
      technology_id: t.technology_id,
      enabled: t.enabled,
    })),
  );
  if (techErr) {
    return compensateAfterPartialWrite(techErr.message);
  }

  const { error: opErr } = await admin.from('lab_gate_operation_policies').insert(
    parsed.data.operations.map((o) => ({
      settings_id: settingsId,
      operation_code: o.operation_code,
      block_when_mandatory: o.block_when_mandatory,
    })),
  );
  if (opErr) {
    return compensateAfterPartialWrite(opErr.message);
  }

  const { error: auditErr } = await admin.from('lab_gate_policy_audit').insert({
    settings_id: settingsId,
    version: newVersion,
    actor_id: userId,
    actor_name: userName,
    action: 'UPDATE',
    change_reason: parsed.data.change_reason,
    previous_snapshot: current ? { version: current.version, ...current } : null,
    new_snapshot: snapshot,
  });
  if (auditErr) {
    return compensateAfterPartialWrite(auditErr.message);
  }

  const { count: activeCount, error: countErr } = await admin
    .from('lab_gate_settings')
    .select('id', { count: 'exact', head: true })
    .eq('is_active', true);
  if (countErr || activeCount !== 1) {
    return compensateAfterPartialWrite(countErr?.message ?? 'ACTIVE_VERSION_COUNT_INVALID');
  }

  return { ok: true, version: newVersion };
}

export { listLabGatePolicyAudit, loadActiveLabGateRuntimePolicy };