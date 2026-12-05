import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  join(process.cwd(), 'supabase', 'migrations', '311_cac_classify_structured_total_rejection.sql'),
  'utf8'
);

describe('311_cac_classify_structured_total_rejection', () => {
  it('returns structured JSON when preflight rejects all units', () => {
    expect(migration).toContain("'rejected_all', true");
    expect(migration).toContain("'classification_outcome', 'rejected_all'");
    expect(migration).toContain("'units_processed', 0");
    expect(migration).not.toMatch(
      /IF jsonb_array_length\(v_valid_units\) = 0 THEN\s+RAISE EXCEPTION/s
    );
  });

  it('preserves auth raises and writer grant surface', () => {
    expect(migration).toContain("RAISE EXCEPTION 'Not authenticated'");
    expect(migration).toContain('classify_equipment_batch_tx_validated_write');
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.classify_equipment_batch_tx');
    expect(migration).toContain('TO authenticated, service_role');
    expect(migration).not.toContain('TO anon');
  });
});