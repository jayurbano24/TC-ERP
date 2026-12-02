import { describe, expect, it } from 'vitest';
import { isOperatorPrediagnosticoComplete } from './warehousePrediagGate';

describe('isOperatorPrediagnosticoComplete', () => {
  it('rechaza ausencia y backfill CHG-015', () => {
    expect(isOperatorPrediagnosticoComplete(null)).toBe(false);
    expect(
      isOperatorPrediagnosticoComplete({
        clase_carcasa: 'A',
        dictamen: 'reacondicionado',
        observaciones: '[BACKFILL] sintético',
      }),
    ).toBe(false);
  });

  it('acepta prediagnóstico operador', () => {
    expect(
      isOperatorPrediagnosticoComplete({
        clase_carcasa: 'B',
        dictamen: 'reparado',
        observaciones: 'rayón leve',
      }),
    ).toBe(true);
  });
});