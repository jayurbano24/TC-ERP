import { describe, expect, it } from 'vitest';
import type { LabRunState } from '../domain/lab-certification.types';

/**
 * Política futura Gate 01 (Fase 2) — solo documentación ejecutable.
 * PASS/FAIL vigentes permiten; UNKNOWN, STALE, MISSING, INVALID bloquean.
 */
function wouldBlockTransactionalGate(state: LabRunState, vigency: 'OK' | 'STALE' | 'UNKNOWN'): boolean {
  if (vigency === 'UNKNOWN' || vigency === 'STALE') return true;
  if (state === 'STALE' || state === 'MISSING' || state === 'INVALID') return true;
  if (state === 'NOT_RUN' || state === 'ABORTED' || state === 'INCOMPLETE') return true;
  return !(state === 'PASS' || state === 'FAIL');
}

describe('policy Phase 2 (design oracle)', () => {
  it('PASS vigente → no bloquea', () => {
    expect(wouldBlockTransactionalGate('PASS', 'OK')).toBe(false);
  });
  it('FAIL vigente → no bloquea', () => {
    expect(wouldBlockTransactionalGate('FAIL', 'OK')).toBe(false);
  });
  it('UNKNOWN → bloquea', () => {
    expect(wouldBlockTransactionalGate('PASS', 'UNKNOWN')).toBe(true);
  });
  it('STALE → bloquea', () => {
    expect(wouldBlockTransactionalGate('PASS', 'STALE')).toBe(true);
  });
});