const STORAGE_PREFIX = 'tc-erp:cac-classify-op:';

export function buildClassifyOperationId(receptionId: string, sapTransferId: string, unitKeys: string[]): string {
  const sorted = [...unitKeys].map((k) => k.trim().toUpperCase()).filter(Boolean).sort();
  const fingerprint = sorted.join('|');
  return `${receptionId}:${sapTransferId}:${fingerprint}`.slice(0, 200);
}

export function readClassifyOperationLock(operationId: string): 'PROCESSING' | 'CONFIRMED' | null {
  if (typeof sessionStorage === 'undefined') return null;
  const raw = sessionStorage.getItem(`${STORAGE_PREFIX}${operationId}`);
  if (raw === 'PROCESSING' || raw === 'CONFIRMED') return raw;
  return null;
}

export function writeClassifyOperationLock(operationId: string, state: 'PROCESSING' | 'CONFIRMED'): void {
  if (typeof sessionStorage === 'undefined') return;
  sessionStorage.setItem(`${STORAGE_PREFIX}${operationId}`, state);
}

export function clearClassifyOperationLock(operationId: string): void {
  if (typeof sessionStorage === 'undefined') return;
  sessionStorage.removeItem(`${STORAGE_PREFIX}${operationId}`);
}