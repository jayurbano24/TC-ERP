import { describe, expect, it, vi } from 'vitest';
import { LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS } from '../domain/labGateTechnologyScope';
import { LAB_GATE_OPERATION_CODES } from '../domain/labGateRuntimePolicy';
import { updateLabGatePolicy } from './labGatePolicyService';

function validPayload(overrides: Record<string, unknown> = {}) {
  return {
    general_obligation_enabled: true,
    enforcement_mode: 'mandatory' as const,
    effective_from: '2026-11-29',
    transactional_gate_authorized: true,
    change_reason: 'prueba unitaria',
    technologies: Object.values(LAB_GATE_CERTIFICATION_TECHNOLOGY_IDS).map((technology_id) => ({
      technology_id,
      enabled: true,
    })),
    operations: LAB_GATE_OPERATION_CODES.map((operation_code) => ({
      operation_code,
      block_when_mandatory: false,
    })),
    ...overrides,
  };
}

function buildMockAdmin(current: Record<string, unknown> | null) {
  const inserts: Record<string, unknown>[] = [];
  const chain = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: current, error: null }),
    update: vi.fn().mockReturnThis(),
    insert: vi.fn().mockImplementation((row: Record<string, unknown>) => {
      inserts.push(row);
      return {
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: { id: 'new-settings-id' }, error: null }),
      };
    }),
    from: vi.fn(function (this: unknown, table: string) {
      return { ...chain, _table: table };
    }),
  };
  return { admin: chain as never, inserts, chain };
}

describe('updateLabGatePolicy', () => {
  it('rechaza fecha anterior al corte mínimo', async () => {
    const { admin } = buildMockAdmin(null);
    const r = await updateLabGatePolicy(admin, 'u1', 'Admin', validPayload({ effective_from: '2026-01-01' }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('EFFECTIVE_FROM_BEFORE_MINIMUM');
  });

  it('rechaza UUID de tecnología no autorizado', async () => {
    const { admin } = buildMockAdmin(null);
    const techs = validPayload().technologies.map((t, i) =>
      i === 0 ? { ...t, technology_id: '00000000-0000-4000-8000-000000000099' } : t,
    );
    const r = await updateLabGatePolicy(admin, 'u1', 'Admin', validPayload({ technologies: techs }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('TECHNOLOGY_NOT_ALLOWED');
  });

  it('ignora transactional_gate_authorized del cliente y conserva false', async () => {
    const { admin, inserts, chain } = buildMockAdmin({
      id: 'cur',
      version: 1,
      transactional_gate_authorized: false,
    });
    chain.update.mockReturnValue(chain);

    const r = await updateLabGatePolicy(
      admin,
      'u1',
      'Admin',
      validPayload({ transactional_gate_authorized: true }),
    );
    expect(r.ok).toBe(true);
    const settingsInsert = inserts.find((row) => row.transactional_gate_authorized !== undefined);
    expect(settingsInsert?.transactional_gate_authorized).toBe(false);
  });
});