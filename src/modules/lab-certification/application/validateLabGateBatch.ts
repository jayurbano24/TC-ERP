import type { SupabaseClient } from '@supabase/supabase-js';
import type { OntRun } from '@/modules/ont-runs/domain/types';
import { normalizeSerial } from '@/lib/sap/normalizeSerial';
import type { LabGate, LabValidationResult } from '../domain/lab-certification.types';
import { validateLabGateFromRuns } from '../domain/lab-certification.policy';
import {
  type SeriesRowForLab,
  toEquipmentSerialContext,
} from '../domain/equipmentSerialAliases';
import { fetchOntRunsForSerialAliases } from '../infrastructure/ontRunsRepository';
import { resolveIngressCycleStart } from '../infrastructure/resolveIngressCycleStart';
import { runSerialTokens } from '../domain/labRunValidity';
import { BATCH_LIMITS } from '@/shared/constants/batchLimits';

export type LabBatchSummary = {
  totalEquipments: number;
  passValid: number;
  failValid: number;
  missing: number;
  stale: number;
  unknownVigency: number;
  invalid: number;
  notCompliant: number;
  results: LabValidationResult[];
  durationMs: number;
  queries: { seriesLoads: number; ontRunLoads: number };
};

function runMatchesAliases(run: OntRun, aliases: ReadonlySet<string>): boolean {
  return runSerialTokens(run)
    .map((t) => normalizeSerial(t))
    .filter(Boolean)
    .some((t) => aliases.has(t));
}

function summarize(results: LabValidationResult[]) {
  let passValid = 0;
  let failValid = 0;
  let missing = 0;
  let stale = 0;
  let unknownVigency = 0;
  let invalid = 0;
  let notCompliant = 0;

  for (const r of results) {
    if (r.policyCompliant && r.state === 'PASS') passValid += 1;
    else if (r.policyCompliant && r.state === 'FAIL') failValid += 1;
    if (r.state === 'MISSING') missing += 1;
    if (r.vigencyStatus === 'STALE' || r.state === 'STALE') stale += 1;
    if (r.vigencyStatus === 'UNKNOWN') unknownVigency += 1;
    if (r.state === 'INVALID') invalid += 1;
    if (!r.policyCompliant) notCompliant += 1;
  }

  return {
    totalEquipments: results.length,
    passValid,
    failValid,
    missing,
    stale,
    unknownVigency,
    invalid,
    notCompliant,
  };
}

/** Una fila por equipo físico (OS); evita duplicar hermanas S1–S4. */
export function dedupeCanonicalSeriesIds(rows: SeriesRowForLab[]): string[] {
  const byEquipment = new Map<string, string>();
  for (const row of rows) {
    const equipmentKey = row.service_order_id ? String(row.service_order_id) : String(row.id);
    if (!byEquipment.has(equipmentKey)) {
      byEquipment.set(equipmentKey, String(row.id));
    }
  }
  return [...byEquipment.values()];
}

export async function validateLabGateBatch(
  supabase: SupabaseClient,
  seriesIds: string[],
  gate: LabGate,
): Promise<LabBatchSummary> {
  const started = Date.now();
  const unique = [...new Set(seriesIds.filter(Boolean))].slice(
    0,
    BATCH_LIMITS.WORKSHOP_OPERATE_MAX_EQUIPMENTS,
  );

  if (unique.length === 0) {
    return {
      totalEquipments: 0,
      passValid: 0,
      failValid: 0,
      missing: 0,
      stale: 0,
      unknownVigency: 0,
      invalid: 0,
      notCompliant: 0,
      results: [],
      durationMs: 0,
      queries: { seriesLoads: 0, ontRunLoads: 0 },
    };
  }

  const { data: seriesRows, error } = await supabase
    .from('series')
    .select(
      'id, serial_number, s2, s3, s4, service_order_id, ingress_count, created_at, service_orders(os_label)',
    )
    .in('id', unique);

  if (error) throw new Error(error.message);

  const rows = (seriesRows || []) as SeriesRowForLab[];
  const canonicalIds = dedupeCanonicalSeriesIds(rows);
  const rowById = new Map(rows.map((r) => [String(r.id), r]));

  const aliasUnion: string[] = [];
  for (const seriesId of canonicalIds) {
    const row = rowById.get(seriesId);
    if (!row) continue;
    const equipment = toEquipmentSerialContext(row);
    for (const a of equipment.aliases) {
      if (!aliasUnion.includes(a)) aliasUnion.push(a);
    }
  }

  let ontRuns: OntRun[] = [];
  let ontRunLoads = 0;
  try {
    ontRuns = aliasUnion.length > 0 ? await fetchOntRunsForSerialAliases(supabase, aliasUnion) : [];
    ontRunLoads = 1;
  } catch {
    ontRuns = [];
    ontRunLoads = 1;
  }

  const results: LabValidationResult[] = [];

  for (const seriesId of canonicalIds) {
    const row = rowById.get(seriesId);
    if (!row) continue;

    const equipment = toEquipmentSerialContext(row);
    const aliasSet = new Set(equipment.aliases);

    try {
      const cycle = await resolveIngressCycleStart(
        supabase,
        seriesId,
        equipment.ingressCount,
        row.created_at ? String(row.created_at) : null,
      );

      const runsForEquipment = ontRuns.filter((run) => runMatchesAliases(run, aliasSet));
      const validated = validateLabGateFromRuns(gate, equipment, cycle, runsForEquipment);
      results.push({ ...validated, transactionalBlock: false });
    } catch (err) {
      results.push({
        allowed: false,
        gate,
        state: 'MISSING',
        seriesId,
        serial: equipment.primarySerial,
        serviceOrderId: equipment.serviceOrderId ?? undefined,
        vigencyStatus: 'UNKNOWN',
        policyCompliant: false,
        transactionalBlock: false,
        message: err instanceof Error ? err.message : 'Error al validar equipo.',
        reasonCode: 'BATCH_ITEM_ERROR',
      });
    }
  }

  const partial = summarize(results);
  return {
    ...partial,
    results,
    durationMs: Date.now() - started,
    queries: { seriesLoads: 1, ontRunLoads },
  };
}