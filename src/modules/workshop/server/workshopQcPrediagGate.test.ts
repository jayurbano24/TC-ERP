import { describe, expect, it } from 'vitest';
import { assertOperatorPrediagBeforeQcListo } from './workshopQcPrediagGate';
import { WORKSHOP_STAGE_ACTIONS } from './workshopStagePrerequisites';
import { BusinessException } from '@/shared/errors/Exceptions';

describe('assertOperatorPrediagBeforeQcListo', () => {
  it('no aplica fuera de QC → listo', async () => {
    await expect(
      assertOperatorPrediagBeforeQcListo({ from: () => ({}) } as never, {
        actionName: WORKSHOP_STAGE_ACTIONS.QC,
        result: 'rechazado_qc',
        seriesIds: ['00000000-0000-4000-8000-000000000001'],
        seriesToOs: new Map(),
      }),
    ).resolves.toBeUndefined();
  });

  it('bloquea cuando falta prediagnóstico en la OS', async () => {
    const osId = '10000000-0000-4000-8000-000000000099';
    const seriesId = '20000000-0000-4000-8000-000000000001';
    const supabase = {
      from: (table: string) => {
        if (table === 'prediagnosticos') {
          return {
            select: () => ({
              in: async () => ({ data: [], error: null }),
            }),
          };
        }
        if (table === 'series') {
          return {
            select: () => ({
              in: async () => ({
                data: [
                  {
                    id: seriesId,
                    serial_number: 'SN-TEST-01',
                    service_order_id: osId,
                  },
                ],
                error: null,
              }),
            }),
          };
        }
        throw new Error(`unexpected table ${table}`);
      },
    };

    await expect(
      assertOperatorPrediagBeforeQcListo(supabase as never, {
        actionName: WORKSHOP_STAGE_ACTIONS.QC,
        result: 'listo',
        seriesIds: [seriesId],
        seriesToOs: new Map([[seriesId, osId]]),
      }),
    ).rejects.toBeInstanceOf(BusinessException);
  });
});