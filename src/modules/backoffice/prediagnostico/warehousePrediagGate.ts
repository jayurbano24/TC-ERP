import { isPrediagnosticoBackfillNotes } from './prediagnosticoBackfillMarkers';

export type PrediagWarehouseRow = {
  dictamen?: string | null;
  clase_carcasa?: string | null;
  observaciones?: string | null;
};

/** Pre-diagnóstico operador (CAC / OS), no filas sintéticas CHG-015. */
export function isOperatorPrediagnosticoComplete(row: PrediagWarehouseRow | null | undefined): boolean {
  if (!row) return false;
  if (isPrediagnosticoBackfillNotes(row.observaciones)) return false;
  const dictamen = String(row.dictamen ?? '').trim();
  const clase = String(row.clase_carcasa ?? '').trim();
  return dictamen.length > 0 && clase.length > 0;
}

export const CAC_WAREHOUSE_PREDIAG_MESSAGE =
  'Falta pre-diagnóstico en Backoffice (pestaña Pre-diagnóstico del Historial CAC). ' +
  'Complete clase, dictamen y checks del equipo antes de ingresarlo a Bodega General o Bodega Central.';

export const PX_FINALIZE_PREDIAG_MESSAGE_PREFIX =
  'Recepción PX: complete el pre-diagnóstico en cada caja (panel por equipo, no es el mismo flujo que CAC).';