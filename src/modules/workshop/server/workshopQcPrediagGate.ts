import type { SupabaseClient } from '@supabase/supabase-js';
import { BusinessException } from '@/shared/errors/Exceptions';
import { BATCH_LIMITS } from '@/shared/constants/batchLimits';
import {
  formatCacWarehousePrediagError,
  isOperatorPrediagnosticoComplete,
} from '@/modules/backoffice/prediagnostico/warehousePrediagGate';
import { WORKSHOP_STAGE_ACTIONS } from '@/modules/workshop/server/workshopStagePrerequisites';

function chunkIds(ids: string[], size = BATCH_LIMITS.UUID_IN_CLAUSE): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) {
    chunks.push(ids.slice(i, i + size));
  }
  return chunks;
}

/**
 * QC → Equipo listo mueve la serie a `in_central_warehouse` (mismo guard que ingreso CAC).
 * Fail-fast con mensaje operativo antes de la RPC.
 */
export async function assertOperatorPrediagBeforeQcListo(
  db: SupabaseClient,
  params: {
    actionName: string;
    result: string;
    seriesIds: string[];
    seriesToOs: Map<string, string | null>;
  },
): Promise<void> {
  const { actionName, result, seriesIds, seriesToOs } = params;
  if (actionName !== WORKSHOP_STAGE_ACTIONS.QC || result !== 'listo') {
    return;
  }

  const osIds = new Set<string>();
  for (const id of seriesIds) {
    const osId = seriesToOs.get(id);
    if (osId) osIds.add(osId);
  }
  if (osIds.size === 0) return;

  const osList = [...osIds];
  const byOs = new Map<string, Parameters<typeof isOperatorPrediagnosticoComplete>[0]>();

  for (const chunk of chunkIds(osList)) {
    const { data, error } = await db
      .from('prediagnosticos')
      .select('service_order_id, dictamen, clase_carcasa, observaciones')
      .in('service_order_id', chunk);
    if (error) {
      throw new BusinessException(
        'No se pudo verificar el prediagnóstico de la orden de servicio. Intente de nuevo.',
      );
    }
    for (const row of data || []) {
      byOs.set(String(row.service_order_id), row);
    }
  }

  const missingOs = osList.filter((osId) => !isOperatorPrediagnosticoComplete(byOs.get(osId)));
  if (missingOs.length === 0) return;

  const blockedSerials: string[] = [];
  for (const chunk of chunkIds(seriesIds)) {
    const { data, error } = await db
      .from('series')
      .select('id, serial_number, service_order_id')
      .in('id', chunk);
    if (error) {
      throw new BusinessException(
        'No se pudo verificar las series del equipo. Intente de nuevo.',
      );
    }
    for (const row of data || []) {
      const osId = row.service_order_id ? String(row.service_order_id) : null;
      if (!osId || !missingOs.includes(osId)) continue;
      const sn = String(row.serial_number ?? '').trim();
      if (sn) blockedSerials.push(sn);
    }
  }

  throw new BusinessException(formatCacWarehousePrediagError(blockedSerials));
}