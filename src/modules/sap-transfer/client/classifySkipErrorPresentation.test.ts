import { describe, expect, it } from 'vitest';
import {
  buildClassifyErrorDiagnostic,
  formatClassifySupportReference,
  humanizeClassifySkipError,
} from './classifySkipErrorPresentation';

const CORR = 'recep-111:u1';

describe('humanizeClassifySkipError (sintético QA)', () => {
  it('OS activa real: conserva código, serie S1, OS y correlación', () => {
    const skip = {
      main_serial: 'ZTEATV41201994574',
      code: 'ACTIVE_MAIN_SERIAL_RACE',
      active_os: 'TC-83916',
      active_status: 'INGRESADO',
      error:
        'Serie duplicada: ZTEATV41201994574 ya está registrada con la orden TC-83916 (estado INGRESADO). No se puede ingresar de nuevo hasta cerrar o despachar ese ciclo.',
    };
    const out = humanizeClassifySkipError(skip, { correlationId: CORR });
    expect(out.title).toBe('Serie ya registrada en TC');
    expect(out.description).toMatch(/ZTEATV41201994574/);
    expect(out.description).toMatch(/TC-83916/);
    expect(out.description).toMatch(/S1 \(principal\)/);
    expect(out.description).toMatch(/Ref\. soporte:/);
    expect(out.diagnostic.code).toBe('ACTIVE_MAIN_SERIAL_RACE');
    expect(out.diagnostic.correlationId).toBe(CORR);
    expect(formatClassifySupportReference(out.diagnostic)).toMatch(/corr=recep-111:u1/);
  });

  it('duplicado interno de lote', () => {
    const out = humanizeClassifySkipError(
      {
        main_serial: 'ZTEATV41201994574',
        code: 'BATCH_DUPLICATE_MAIN',
        error: 'Serie duplicada: ZTEATV41201994574 está repetida en este mismo lote.',
      },
      { correlationId: CORR },
    );
    expect(out.title).toBe('Duplicado en el mismo lote');
    expect(out.description).toMatch(/ZTEATV41201994574/);
    expect(out.description).not.toMatch(/orden de servicio abierta en el sistema/i);
  });

  it('conflicto en serie secundaria (S2–S4)', () => {
    const out = humanizeClassifySkipError(
      {
        main_serial: 'MAINONT001',
        serial: 'ZTEATV41201994574',
        code: 'PARTIAL_SERIAL_MATCH',
        active_os: 'TC-70001',
        active_status: 'INGRESADO',
        error: 'La serie ZTEATV41201994574 pertenece a otra identidad de equipo activa.',
      },
      { correlationId: CORR },
    );
    expect(out.title).toBe('Conflicto de identidad S1–S4');
    expect(out.description).toMatch(/ZTEATV41201994574/);
    expect(out.diagnostic.isSecondarySerialConflict).toBe(true);
    expect(out.diagnostic.serialSlot).toBeUndefined();
    expect(out.diagnostic.conflictingSerial).toBe('ZTEATV41201994574');
    expect(out.description).toMatch(/TC-70001/);
  });

  it('sin detalle del RPC: mensaje neutral, sin inventar OS abierta', () => {
    const out = humanizeClassifySkipError(
      { main_serial: 'ZTEATV41201994574' },
      { correlationId: CORR },
    );
    expect(out.title).toBe('No se pudo clasificar');
    expect(out.description).toMatch(/No se recibió detalle del servidor/);
    expect(out.description).not.toMatch(/orden de servicio abierta/i);
    expect(out.description).toMatch(/corr=recep-111:u1/);
  });

  it('SERIAL_ACTIVE_CONFLICT usa SQLERRM sin prefijo fabricado', () => {
    const out = humanizeClassifySkipError({
      main_serial: 'SN-A',
      serial: 'SN-A',
      code: 'SERIAL_ACTIVE_CONFLICT',
      error: 'La serie SN-A ya posee una Orden de Servicio activa.',
    });
    expect(out.title).toBe('Serie ya registrada en TC');
    expect(out.diagnostic.code).toBe('SERIAL_ACTIVE_CONFLICT');
  });
});