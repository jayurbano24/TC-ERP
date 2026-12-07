import type { SupabaseClient } from '@supabase/supabase-js';
import { humanizeClassifyEquipmentError } from '../../client/humanizeClassifyError';
import type {
  ClassifyBatchParams,
  ClassifyBatchProgress,
  ClassifyBatchResult,
  ClassifyUnitOperationalState,
  ClassifyUnitSkipError,
} from '../../domain/types/equipment-unit.types';
import { chunkClassifyUnits } from './classify-equipment-batch-chunk';
import {
  classifyChunkCorrelationId,
  resolveClassifyBatchTuning,
} from './classify-equipment-batch-config';
import { partitionUnitsByPersistence } from './classify-batch-prefilter';
import {
  CLASSIFY_TIMEOUT_SAFE_MESSAGE,
  findReconciledOpenServiceOrder,
  isClassifyIdentityMismatch,
  isClassifyLockTimeout,
  isClassifyRpcTimeout,
  reconciledClassifyResult,
  reconciledClassifyResultMany,
} from './classify-batch-reconcile';
import { formatSkippedClassifyError, mergeClassifyBatchResults } from './classify-equipment-batch-merge';

export const CLASSIFY_MAX_CONCURRENCY = 2;

export async function mapClassifyRpcPayload(
  params: ClassifyBatchParams,
  data: unknown,
  correlationId: string,
): Promise<ClassifyBatchResult> {
  const payload = data as {
    rejected_all?: boolean;
    technical_error?: boolean;
    classification_outcome?: string;
    service_orders?: unknown[];
    series_ids?: string[];
    errors?: ClassifyUnitSkipError[];
    units_processed?: number;
    units_skipped?: number;
    correlation_id?: string;
  } | null;

  const serviceOrders = Array.isArray(payload?.service_orders)
    ? payload.service_orders
    : [];

  const seriesIds = Array.isArray(payload?.series_ids)
    ? payload.series_ids.filter((id): id is string => typeof id === 'string')
    : [];

  const skippedErrors = Array.isArray(payload?.errors)
    ? payload.errors.filter((e): e is ClassifyUnitSkipError => !!e && typeof e === 'object')
    : [];

  const unitsProcessed = Number(payload?.units_processed ?? serviceOrders.length);
  const unitsSkipped = Number(payload?.units_skipped ?? skippedErrors.length);

  const rejectedAll =
    payload?.rejected_all === true ||
    (serviceOrders.length === 0 &&
      unitsProcessed === 0 &&
      skippedErrors.length > 0 &&
      skippedErrors.length === params.units.length);

  let partialError: string | undefined;
  let errorTitle: string | undefined;
  let diagnostic: ClassifyBatchResult['diagnostic'];

  if (skippedErrors.length > 0) {
    const formatted = formatSkippedClassifyError(skippedErrors[0], correlationId);
    partialError = formatted.description;
    errorTitle = formatted.title;
    diagnostic = formatted.diagnostic;
  } else if (unitsSkipped > 0 && serviceOrders.length < params.units.length) {
    partialError = `${params.units.length - serviceOrders.length} equipo(s) no se procesaron; el servidor no devolvió detalle por unidad.`;
    errorTitle = 'No se pudo clasificar';
  }

  const isTechnicalError =
    payload?.technical_error === true ||
    payload?.classification_outcome === 'technical_error' ||
    diagnostic?.isTechnicalError === true ||
    skippedErrors.some((e) => e.is_technical_error === true);

  return {
    data: serviceOrders.length > 0 ? serviceOrders : undefined,
    error: partialError,
    errorTitle,
    diagnostic: diagnostic
      ? {
          ...diagnostic,
          correlationId: diagnostic.correlationId ?? payload?.correlation_id ?? correlationId,
        }
      : rejectedAll
        ? { correlationId: payload?.correlation_id ?? correlationId }
        : undefined,
    skippedErrors: skippedErrors.length > 0 ? skippedErrors : undefined,
    unitsProcessed,
    unitsSkipped,
    rejectedAll: rejectedAll || undefined,
    isTechnicalError: isTechnicalError || undefined,
  };
}

export async function classifyEquipmentBatchOnce(
  supabase: SupabaseClient,
  params: ClassifyBatchParams,
): Promise<ClassifyBatchResult> {
  const correlationId = params.correlationId ?? params.receptionId;

  const { data, error } = await supabase.rpc('classify_equipment_batch_tx', {
    p_reception_id: params.receptionId,
    p_sap_transfer_id: params.sapTransferId,
    p_units: params.units,
    p_registered_by: params.registeredBy,
    p_correlation_id: correlationId,
  });

  if (error) {
    console.error('classify_equipment_batch_tx:', error);
    if (isClassifyLockTimeout(error.message, error.code)) {
      return {
        error: 'Conflicto de bloqueo al clasificar. Espere un momento e intente de nuevo.',
        rpcCode: error.code,
      };
    }
    const human = humanizeClassifyEquipmentError(error.message);
    return { error: human.description, rpcCode: error.code };
  }

  return mapClassifyRpcPayload(params, data, correlationId);
}

async function reconcileChunkAfterTimeout(
  supabase: SupabaseClient,
  params: ClassifyBatchParams,
): Promise<ClassifyBatchResult> {
  const reconciledRows = (
    await Promise.all(
      params.units.map((u) =>
        findReconciledOpenServiceOrder(supabase, {
          receptionId: params.receptionId,
          sapTransferId: params.sapTransferId,
          mainSerial: u.main_serial,
          allSeries: u.all_series,
        }),
      ),
    )
  ).filter((row): row is NonNullable<typeof row> => row !== null);

  if (reconciledRows.length === params.units.length) {
    return reconciledClassifyResultMany(reconciledRows);
  }

  return {
    data: reconciledRows.length > 0 ? reconciledRows : undefined,
    unitsProcessed: reconciledRows.length,
    unitsSkipped: params.units.length - reconciledRows.length,
    error: CLASSIFY_TIMEOUT_SAFE_MESSAGE,
  };
}

async function classifyChunkWithReconcile(
  supabase: SupabaseClient,
  params: ClassifyBatchParams,
): Promise<ClassifyBatchResult> {
  const mainSerial = params.units[0]?.main_serial ?? '';
  const last = await classifyEquipmentBatchOnce(supabase, params);

  if (!last.error || last.data?.length) {
    return last;
  }

  if (isClassifyLockTimeout(last.error ?? '', last.rpcCode)) {
    return {
      error: last.error ?? 'Conflicto de bloqueo al clasificar. Espere e intente de nuevo.',
      rpcCode: last.rpcCode,
    };
  }

  if (isClassifyRpcTimeout(last.error ?? '', last.rpcCode)) {
    if (params.units.length === 1) {
      const reconciled = await findReconciledOpenServiceOrder(supabase, {
        receptionId: params.receptionId,
        sapTransferId: params.sapTransferId,
        mainSerial,
        allSeries: params.units[0]?.all_series,
      });
      if (reconciled) {
        return reconciledClassifyResult(reconciled);
      }
      return { error: CLASSIFY_TIMEOUT_SAFE_MESSAGE, rpcCode: last.rpcCode };
    }
    return { ...(await reconcileChunkAfterTimeout(supabase, params)), rpcCode: last.rpcCode };
  }

  if (last.isTechnicalError) {
    return last;
  }

  if (params.units.length === 1) {
    const identityHint =
      last.skippedErrors?.find(
        (skip) =>
          isClassifyIdentityMismatch(String(skip.error || '')) ||
          /EQUIPMENT_IDENTITY_MISMATCH|ACTIVE_OS_CONTEXT_MISMATCH/i.test(String(skip.code || '')),
      )?.error ?? last.error ?? '';

    if (isClassifyIdentityMismatch(identityHint)) {
      const reconciled = await findReconciledOpenServiceOrder(supabase, {
        receptionId: params.receptionId,
        sapTransferId: params.sapTransferId,
        mainSerial,
        allSeries: params.units[0]?.all_series,
      });
      if (reconciled) {
        return reconciledClassifyResult(reconciled);
      }
    }
  }

  return last;
}

/** Config C: chunks certificados + concurrencia 2, con pre-filtro idempotente y reconciliación por chunk. */
export async function runClassifyEquipmentBatchChunked(
  supabase: SupabaseClient,
  params: ClassifyBatchParams,
): Promise<ClassifyBatchResult> {
  if (!params.units.length) {
    return { error: 'No hay equipos para clasificar.' };
  }

  const operationId = params.operationId ?? params.correlationId ?? params.receptionId;
  const tuning = resolveClassifyBatchTuning(params.units, params.tuning);
  const partition = await partitionUnitsByPersistence(supabase, params, params.units);

  const emitProgress = (state: ClassifyUnitOperationalState, extra?: Partial<ClassifyBatchProgress>) => {
    params.onProgress?.({
      operationId,
      totalUnits: params.units.length,
      confirmedUnits: partition.confirmed.length,
      processedUnits: 0,
      pendingUnits: partition.pending.length,
      state,
      tuningLabel: tuning.label,
      ...extra,
    });
  };

  if (!partition.pending.length) {
    emitProgress('CONFIRMED', {
      confirmedUnits: params.units.length,
      processedUnits: params.units.length,
      pendingUnits: 0,
    });
    return {
      data: partition.confirmed,
      unitsProcessed: partition.confirmed.length,
      unitsSkipped: 0,
      operationId,
      unitStates: partition.unitStates.map((u) => ({ ...u, state: 'CONFIRMED' as const })),
      tuningLabel: tuning.label,
    };
  }

  const chunks = chunkClassifyUnits(partition.pending, tuning.chunkSize);
  const parts: ClassifyBatchResult[] = [];
  if (partition.confirmed.length) {
    parts.push({
      data: partition.confirmed,
      unitsProcessed: partition.confirmed.length,
      unitsSkipped: 0,
    });
  }

  const baseCorrelation = params.correlationId ?? params.receptionId;
  const concurrency =
    chunks.length > 1 ? Math.min(CLASSIFY_MAX_CONCURRENCY, chunks.length) : 1;

  let processedInRun = partition.confirmed.length;
  emitProgress('PROCESSING', {
    totalChunks: chunks.length,
    currentChunk: 0,
    processedUnits: processedInRun,
  });

  for (let start = 0; start < chunks.length; start += concurrency) {
    const wave = chunks.slice(start, start + concurrency);
    const waveParts = await Promise.all(
      wave.map((chunkUnits, offset) => {
        const chunkOrdinal = start + offset + 1;
        emitProgress('PROCESSING', {
          currentChunk: chunkOrdinal,
          totalChunks: chunks.length,
          processedUnits: processedInRun,
        });
        return classifyChunkWithReconcile(supabase, {
          ...params,
          units: chunkUnits,
          correlationId: classifyChunkCorrelationId(baseCorrelation, chunkOrdinal),
        });
      }),
    );

    parts.push(...waveParts);
    processedInRun += waveParts.reduce(
      (sum, part) => sum + Number(part.unitsProcessed ?? part.data?.length ?? 0),
      0,
    );

    if (waveParts.some((part) => part.error && !part.data?.length)) {
      break;
    }
  }

  const merged = mergeClassifyBatchResults(
    { ...params, units: params.units },
    parts,
  );

  const hasTimeout = merged.error === CLASSIFY_TIMEOUT_SAFE_MESSAGE;
  const finalStates = partition.unitStates.map((row) => {
    const done = merged.data?.some(
      (order) =>
        String((order as { main_serial?: string }).main_serial || '').trim().toUpperCase() ===
        row.main_serial,
    );
    if (done) return { main_serial: row.main_serial, state: hasTimeout ? 'RECONCILING' as const : 'CONFIRMED' as const };
    if (row.state === 'CONFIRMED') return row;
    if (merged.skippedErrors?.some((e) => e.main_serial?.toUpperCase() === row.main_serial)) {
      return { main_serial: row.main_serial, state: 'REJECTED' as const };
    }
    return { main_serial: row.main_serial, state: 'PENDING' as const };
  });

  emitProgress(hasTimeout ? 'RECONCILING' : merged.error ? 'REJECTED' : 'CONFIRMED', {
    processedUnits: Number(merged.unitsProcessed ?? 0),
    pendingUnits: params.units.length - Number(merged.unitsProcessed ?? 0),
  });

  return {
    ...merged,
    operationId,
    unitStates: finalStates,
    tuningLabel: tuning.label,
  };
}