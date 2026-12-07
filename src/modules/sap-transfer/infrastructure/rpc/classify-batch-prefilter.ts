import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ClassifyBatchParams,
  ClassifyUnitOperationalState,
  EquipmentUnitPayload,
} from '../../domain/types/equipment-unit.types';

export type UnitPersistencePartition = {
  pending: EquipmentUnitPayload[];
  confirmed: unknown[];
  unitStates: Array<{ main_serial: string; state: ClassifyUnitOperationalState }>;
};

const OPEN_ORDER_STATUSES = new Set([
  'INGRESADO',
  'EN_PROCESO',
  'EN_REPARACION',
  'EN_DIAGNOSTICO',
  'PENDIENTE',
  'RECEPCIONADO',
]);

/** Evita re-clasificar unidades ya persistidas en recepción + transfer SAP (idempotencia operativa). */
export async function partitionUnitsByPersistence(
  supabase: SupabaseClient,
  params: Pick<ClassifyBatchParams, 'receptionId' | 'sapTransferId'>,
  units: EquipmentUnitPayload[],
): Promise<UnitPersistencePartition> {
  const mainKeys = [...new Set(units.map((u) => u.main_serial.trim().toUpperCase()).filter(Boolean))];
  const confirmedByMain = new Map<string, unknown>();

  if (mainKeys.length) {
    const { data: rows, error } = await supabase
      .from('service_orders')
      .select('id, main_serial, status, reception_id, sap_transfer_id')
      .eq('reception_id', params.receptionId)
      .eq('sap_transfer_id', params.sapTransferId)
      .in('main_serial', mainKeys);

    if (!error && rows?.length) {
      for (const row of rows) {
        const main = String(row.main_serial || '').trim().toUpperCase();
        const status = String(row.status || '').toUpperCase();
        if (main && (OPEN_ORDER_STATUSES.has(status) || status === '')) {
          confirmedByMain.set(main, row);
        }
      }
    }
  }

  const pending: EquipmentUnitPayload[] = [];
  const confirmed: unknown[] = [];
  const unitStates: UnitPersistencePartition['unitStates'] = [];

  for (const unit of units) {
    const main = unit.main_serial.trim().toUpperCase();
    const existing = confirmedByMain.get(main);
    if (existing) {
      confirmed.push(existing);
      unitStates.push({ main_serial: main, state: 'CONFIRMED' });
    } else {
      pending.push(unit);
      unitStates.push({ main_serial: main, state: 'PENDING' });
    }
  }

  return { pending, confirmed, unitStates };
}