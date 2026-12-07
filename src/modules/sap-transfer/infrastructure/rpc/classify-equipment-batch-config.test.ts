import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { resolveClassifyBatchTuning, maxSeriesPerUnit } from './classify-equipment-batch-config';

describe('classify-equipment-batch-config', () => {
  const env = process.env;

  beforeEach(() => {
    process.env = { ...env };
    delete process.env.CLASSIFY_CONTINGENCY;
    delete process.env.CLASSIFY_CHUNK_SIZE;
    delete process.env.CLASSIFY_MAX_CONCURRENCY;
  });

  afterEach(() => {
    process.env = env;
  });

  it('certifica chunk 10 y conc 2 por defecto', () => {
    const tuning = resolveClassifyBatchTuning([
      { main_serial: 'A', model_id: 'm', brand_id: 'b', all_series: ['A'] },
    ]);
    expect(tuning.label).toBe('certified:10x2');
    expect(tuning.chunkSize).toBe(10);
    expect(tuning.maxConcurrency).toBe(2);
  });

  it('reduce chunk a 5 en equipos IPTV (>=4 series)', () => {
    const tuning = resolveClassifyBatchTuning([
      {
        main_serial: 'IPTV',
        model_id: 'm',
        brand_id: 'b',
        all_series: ['S1', 'S2', 'S3', 'S4'],
      },
    ]);
    expect(tuning.chunkSize).toBe(5);
  });

  it('contingencia 1x1 con CLASSIFY_CONTINGENCY=1', () => {
    process.env.CLASSIFY_CONTINGENCY = '1';
    const tuning = resolveClassifyBatchTuning([
      { main_serial: 'A', model_id: 'm', brand_id: 'b', all_series: ['A'] },
    ]);
    expect(tuning.label).toBe('contingency:1x1');
  });

  it('maxSeriesPerUnit', () => {
    expect(
      maxSeriesPerUnit([
        { main_serial: 'A', model_id: 'm', brand_id: 'b', all_series: ['A', 'B'] },
        { main_serial: 'B', model_id: 'm', brand_id: 'b', all_series: ['X', 'Y', 'Z', 'W'] },
      ]),
    ).toBe(4);
  });
});