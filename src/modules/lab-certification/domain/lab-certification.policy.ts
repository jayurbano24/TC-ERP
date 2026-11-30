import type { OntRun } from '@/modules/ont-runs/domain/types';
import { assessOntRunReportQuality } from '@/modules/ont-runs/domain/ontRunReportQuality';
import type {
  EquipmentSerialContext,
  IngressCycleContext,
  LabGate,
  LabRunState,
  LabValidationResult,
  LabVigencyStatus,
} from './lab-certification.types';
import { gateAllowsState, pickLabRunForGate } from './pickLabRunForGate';

const STATE_MESSAGES: Partial<Record<LabRunState, string>> = {
  MISSING:
    'No existe una corrida de TC-LAB para este DUT en el ciclo actual. Ejecute y sincronice las pruebas antes de completar el diagnóstico.',
  NOT_RUN: 'La última corrida está marcada como NOT_RUN (prueba no ejecutada).',
  ABORTED: 'La corrida fue abortada o no produjo un resultado técnico válido.',
  INCOMPLETE: 'La corrida está incompleta o es un registro stub — no hay evidencia técnica suficiente.',
  INVALID: 'La corrida pertenece a otro DUT (serie no coincide con el equipo).',
  STALE: 'La única corrida encontrada es de un ingreso anterior — no aplica al ciclo actual.',
};

function reasonForState(state: LabRunState, vigency: LabVigencyStatus): string | undefined {
  if (vigency === 'UNKNOWN') {
    return 'No se pudo determinar con confianza el inicio del ciclo de ingreso; la vigencia queda sin resolver.';
  }
  return STATE_MESSAGES[state];
}

export function buildLabValidationResult(params: {
  gate: LabGate;
  equipment: EquipmentSerialContext;
  cycle: IngressCycleContext;
  run: OntRun | null;
  state: LabRunState;
  stale: boolean;
}): LabValidationResult {
  const { gate, equipment, cycle, run, state, stale } = params;

  let vigencyStatus: LabVigencyStatus = 'OK';
  if (cycle.confidence === 'low') {
    vigencyStatus = 'UNKNOWN';
  } else if (stale || state === 'STALE') {
    vigencyStatus = 'STALE';
  }

  let effectiveState = state;
  if (vigencyStatus === 'UNKNOWN' && state !== 'MISSING') {
    effectiveState = state;
  }

  const policyCompliant =
    vigencyStatus !== 'UNKNOWN' && vigencyStatus !== 'STALE' && gateAllowsState(gate, effectiveState);

  const quality = run ? assessOntRunReportQuality(run) : null;
  const labVerdict =
    run && (effectiveState === 'PASS' || effectiveState === 'FAIL') ? effectiveState : undefined;

  const message = reasonForState(effectiveState, vigencyStatus);

  return {
    allowed: policyCompliant,
    gate,
    state: effectiveState,
    seriesId: equipment.seriesId,
    serial: equipment.primarySerial,
    serviceOrderId: equipment.serviceOrderId ?? undefined,
    serviceOrderLabel: equipment.serviceOrderLabel,
    ingressCount: equipment.ingressCount,
    runId: run?.runId,
    recordedAt: run?.recordedAt,
    profile: quality?.profile,
    station: run?.station,
    deviceType: run?.deviceType,
    cycleStartAt: cycle.cycleStartAt ?? undefined,
    vigencyStatus,
    reasonCode: effectiveState,
    message,
    labVerdict,
    policyCompliant,
    transactionalBlock: false,
  };
}

export function validateLabGateFromRuns(
  gate: LabGate,
  equipment: EquipmentSerialContext,
  cycle: IngressCycleContext,
  runs: OntRun[],
): LabValidationResult {
  const aliasSet = new Set(equipment.aliases);
  const picked = pickLabRunForGate(runs, {
    gate,
    aliasSet,
    cycleStartAt: cycle.cycleStartAt,
    cycleConfidence: cycle.confidence,
  });

  return buildLabValidationResult({
    gate,
    equipment,
    cycle,
    run: picked.run,
    state: picked.state,
    stale: picked.stale,
  });
}