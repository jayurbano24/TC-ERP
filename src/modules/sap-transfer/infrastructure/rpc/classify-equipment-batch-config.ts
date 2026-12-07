import type { EquipmentUnitPayload } from '../../domain/types/equipment-unit.types';

export type ClassifyBatchTuningProfile = 'certified' | 'contingency';

export type ResolvedClassifyBatchTuning = {
  profile: ClassifyBatchTuningProfile;
  chunkSize: number;
  maxConcurrency: number;
  label: string;
};

const CERTIFIED_CHUNK_DEFAULT = 10;
const CERTIFIED_CHUNK_IPTV = 5;
const CERTIFIED_MAX_CONCURRENCY = 2;

function readIntEnv(name: string): number | undefined {
  const raw = process.env[name]?.trim();
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : undefined;
}

function isContingencyEnv(): boolean {
  const flag = process.env.CLASSIFY_CONTINGENCY?.trim().toLowerCase();
  return flag === '1' || flag === 'true' || flag === 'yes';
}

export function maxSeriesPerUnit(units: EquipmentUnitPayload[]): number {
  let max = 1;
  for (const unit of units) {
    max = Math.max(max, unit.all_series?.length ?? 1);
  }
  return max;
}

/**
 * Config C: chunk 10 + conc 2 (certificación empírica post-318).
 * IPTV (≥4 series/unidad): chunk 5 sin aumentar concurrencia.
 * Contingencia: CLASSIFY_CONTINGENCY=1 → chunk 1, conc 1.
 */
export function resolveClassifyBatchTuning(
  units: EquipmentUnitPayload[],
  overrides?: { chunkSize?: number; maxConcurrency?: number },
): ResolvedClassifyBatchTuning {
  if (isContingencyEnv()) {
    return {
      profile: 'contingency',
      chunkSize: overrides?.chunkSize ?? 1,
      maxConcurrency: overrides?.maxConcurrency ?? 1,
      label: 'contingency:1x1',
    };
  }

  const envChunk = readIntEnv('CLASSIFY_CHUNK_SIZE');
  const envConc = readIntEnv('CLASSIFY_MAX_CONCURRENCY');

  let chunkSize = overrides?.chunkSize ?? envChunk ?? CERTIFIED_CHUNK_DEFAULT;
  const maxConcurrency = overrides?.maxConcurrency ?? envConc ?? CERTIFIED_MAX_CONCURRENCY;

  if (!overrides?.chunkSize && !envChunk && maxSeriesPerUnit(units) >= 4) {
    chunkSize = CERTIFIED_CHUNK_IPTV;
  }

  chunkSize = Math.max(1, Math.min(10, chunkSize));

  return {
    profile: 'certified',
    chunkSize,
    maxConcurrency: Math.max(1, Math.min(2, maxConcurrency)),
    label: `certified:${chunkSize}x${maxConcurrency}`,
  };
}

export function classifyChunkCorrelationId(baseCorrelation: string, chunkOrdinal: number): string {
  return `${baseCorrelation}:u${chunkOrdinal}`;
}