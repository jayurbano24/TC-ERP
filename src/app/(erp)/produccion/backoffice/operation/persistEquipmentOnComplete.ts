'use client';

import { getSupabaseBrowserClient } from '@/lib/supabase/client';
import { notify } from '@/components/ui/messaging/messageStore';
import { createServiceOrders } from '@/modules/recepcion/client/receptions';
import { createOrGetSapTransfer, classifyEquipmentBatch } from '@/modules/sap-transfer/client/sapTransferData';
import {
  buildClassifyOperationId,
  clearClassifyOperationLock,
  readClassifyOperationLock,
  writeClassifyOperationLock,
} from '@/modules/sap-transfer/infrastructure/rpc/classify-operation-id';
import { CLASSIFY_TIMEOUT_SAFE_MESSAGE } from '@/modules/sap-transfer/infrastructure/rpc/classify-batch-reconcile';
import { generateClientCorrelationId } from '@/shared/infrastructure/http/correlationId.client';
import { countReadyEquipmentUnits } from '../historyTrayUtils';
import type { GuideItem, SapTransferGroup } from '../types';

export type PersistEquipmentParams = {
  activeReceptionId: string;
  scannedGuides: string[];
  guideItems: GuideItem[];
  sapGroups: SapTransferGroup[];
  sapTransferNumber: string;
  agencyLabel: string;
  currentUserFullName: string;
  /** Si no se pasa, se genera uno por operación de finalización. */
  correlationId?: string;
};

export type PersistEquipmentOperationalState =
  | 'CONFIRMED'
  | 'PARTIAL'
  | 'RECONCILING'
  | 'REJECTED';

export type PersistEquipmentResult = {
  aborted: boolean;
  osCreatedCount: number;
  equipmentPersistError: string | null;
  equipmentClassifyTitle?: string | null;
  equipmentClassifyDiagnostic?: import('@/modules/sap-transfer/domain/types/equipment-unit.types').ClassifyErrorDiagnostic | null;
  expectedUnits: number;
  correlationId: string;
  operationId?: string;
  operationalState?: PersistEquipmentOperationalState;
  tuningLabel?: string;
};

export async function persistEquipmentOnComplete(params: PersistEquipmentParams): Promise<PersistEquipmentResult> {
  const {
    activeReceptionId,
    scannedGuides,
    guideItems,
    sapGroups,
    sapTransferNumber,
    agencyLabel,
    currentUserFullName,
  } = params;

  const correlationId = params.correlationId ?? generateClientCorrelationId();

  let osCreatedCount = 0;
  let equipmentPersistError: string | null = null;
  let equipmentClassifyTitle: string | null = null;
  let equipmentClassifyDiagnostic: PersistEquipmentResult['equipmentClassifyDiagnostic'] = null;

  const expectedUnits = countReadyEquipmentUnits(guideItems);
  const requiredUnits = guideItems.reduce((sum, item) => sum + item.cantidad, 0);

  if (requiredUnits > 0 && expectedUnits < requiredUnits) {
    notify.warning(`Complete el pistoleo de series: ${expectedUnits}/${requiredUnits} unidades listas.`, {
      description: 'Cada unidad debe tener todas sus series antes de finalizar.',
    });
    return { aborted: true, osCreatedCount: 0, equipmentPersistError: null, expectedUnits, correlationId };
  }

  const sapGroupsInManifest = Array.from(
    new Map(
      guideItems
        .map((item) => {
          const g = sapGroups.find((sg) => sg.id === item.sapGroupId);
          return g && g.sapDocument.trim() ? [g.id, g] as const : null;
        })
        .filter(Boolean) as [string, SapTransferGroup][]
    ).values()
  );

  const groupsToProcess =
    sapGroupsInManifest.length > 0
      ? sapGroupsInManifest
      : sapTransferNumber.trim()
        ? [{ id: 'legacy', sapDocument: sapTransferNumber.trim() }]
        : [];

  if (groupsToProcess.length === 0) {
    notify.warning('Debe registrar al menos un Documento SAP con equipos antes de finalizar.');
    return { aborted: true, osCreatedCount: 0, equipmentPersistError: null, expectedUnits, correlationId };
  }

  const supabaseClient = getSupabaseBrowserClient();
  let updatedGuideId: string | undefined;
  if (supabaseClient) {
    const primaryGuideNumber = scannedGuides[0]?.trim();
    if (primaryGuideNumber) {
      const { data: guideRow } = await supabaseClient
        .from('reception_guides')
        .select('id')
        .eq('reception_id', activeReceptionId)
        .eq('guide_number', primaryGuideNumber)
        .maybeSingle();
      updatedGuideId = guideRow?.id;
    }
  }

  if (!updatedGuideId) {
    equipmentPersistError = 'No se encontró reception_guide para esta guía.';
    console.warn('[OS] Sin reception_guide_id');
  }

  const supabaseForUser = getSupabaseBrowserClient();
  const { data: userData } = supabaseForUser ? await supabaseForUser.auth.getUser() : { data: null };
  // Nombre de quien clasifica (bandeja / auditoría). Email solo como fallback.
  const registeredBy =
    (currentUserFullName && currentUserFullName !== 'SISTEMA'
      ? currentUserFullName
      : null) ||
    userData?.user?.email ||
    'SISTEMA';

  for (const sapGroup of groupsToProcess) {
    const groupItems = guideItems.filter((i) =>
      sapGroupsInManifest.length > 0 ? i.sapGroupId === sapGroup.id : true
    );

    const unitsForOS = groupItems.flatMap((item) =>
      item.series
        .filter(
          (unitSerials) =>
            Array.isArray(unitSerials) &&
            unitSerials.length >= item.seriesPerUnit &&
            String(unitSerials[0] || '').trim()
        )
        .map((unitSerials) => ({
          main_serial: String(unitSerials[0]).trim().toUpperCase(),
          model_id: item.modelo,
          brand_id: item.marca,
          all_series: unitSerials.map((sn) => String(sn).trim().toUpperCase()),
          material: item.sapMaterialNumber?.trim() || undefined,
        }))
    );

    if (unitsForOS.length === 0) continue;

    if (updatedGuideId) {
      const sapRes = await createOrGetSapTransfer({
        receptionId: activeReceptionId,
        receptionGuideId: updatedGuideId,
        sapDocumentNumber: sapGroup.sapDocument,
        agency: agencyLabel,
        registeredBy,
      });

      if (sapRes.error) {
        equipmentPersistError = sapRes.error;
        notify.error(`Error Documento SAP ${sapGroup.sapDocument}`, { description: sapRes.error, duration: 0 });
        continue;
      }

      const operationId = buildClassifyOperationId(
        activeReceptionId,
        sapRes.data!.id,
        unitsForOS.map((u) => u.main_serial),
      );
      const lock = readClassifyOperationLock(operationId);
      if (lock === 'CONFIRMED') {
        osCreatedCount += unitsForOS.length;
        continue;
      }
      if (lock === 'PROCESSING') {
        notify.warning('Clasificación en curso', {
          description: 'Espere a que termine la operación actual o pulse Finalizar de nuevo para reconciliar.',
        });
        return {
          aborted: true,
          osCreatedCount,
          equipmentPersistError: null,
          expectedUnits,
          correlationId,
          operationId,
          operationalState: 'RECONCILING',
        };
      }

      writeClassifyOperationLock(operationId, 'PROCESSING');

      let batchRes: Awaited<ReturnType<typeof classifyEquipmentBatch>>;
      try {
        batchRes = await classifyEquipmentBatch({
          receptionId: activeReceptionId,
          sapTransferId: sapRes.data!.id,
          units: unitsForOS,
          registeredBy,
          correlationId,
          operationId,
        });
      } finally {
        clearClassifyOperationLock(operationId);
      }

      if (batchRes.data?.length) {
        osCreatedCount += batchRes.data.length;
      }

      if (batchRes.error) {
        equipmentPersistError = batchRes.error;
        equipmentClassifyTitle = batchRes.errorTitle ?? null;
        equipmentClassifyDiagnostic = batchRes.diagnostic ?? null;
      }

      if (!batchRes.error && (batchRes.data?.length ?? 0) >= unitsForOS.length) {
        writeClassifyOperationLock(operationId, 'CONFIRMED');
      } else if (batchRes.error === CLASSIFY_TIMEOUT_SAFE_MESSAGE && (batchRes.data?.length ?? 0) > 0) {
        writeClassifyOperationLock(operationId, 'CONFIRMED');
      }
    } else {
      const legacyRes = await createServiceOrders(activeReceptionId, unitsForOS, updatedGuideId);
      if (legacyRes.error) {
        equipmentPersistError = legacyRes.error;
      } else if (legacyRes.data) {
        osCreatedCount += legacyRes.data.length;
      }
    }
  }

  const operationalState: PersistEquipmentOperationalState =
    equipmentPersistError === CLASSIFY_TIMEOUT_SAFE_MESSAGE && osCreatedCount > 0
      ? 'RECONCILING'
      : equipmentPersistError
        ? osCreatedCount > 0
          ? 'PARTIAL'
          : 'REJECTED'
        : 'CONFIRMED';

  return {
    aborted: false,
    osCreatedCount,
    equipmentPersistError,
    equipmentClassifyTitle,
    equipmentClassifyDiagnostic,
    expectedUnits,
    correlationId,
    operationalState,
  };
}
