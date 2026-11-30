import type { EquipmentSerialContext, IngressCycleContext, LabGate, LabRunState } from './lab-certification.types';
import { evaluateLabGateTechnologyScope } from './labGateTechnologyScope';
import { evaluateLabGateTemporalApplicability } from './labGateEffectiveFrom';

export type LabGateMandatoryVerdict =
  | { outcome: 'EVALUATE_LAB'; gateMandatory: true }
  | { outcome: LabRunState; gateMandatory: false };

const AUTHORIZED_LAB_GATES = new Set<LabGate>(['INITIAL_DIAGNOSTIC', 'QUALITY_CONTROL', 'DISPATCH']);

/**
 * Obligatoriedad solo si tecnología en alcance + ciclo en vigencia + gate autorizado.
 */
export function resolveLabGateMandatory(params: {
  gate: LabGate;
  equipment: EquipmentSerialContext;
  cycle: IngressCycleContext;
}): LabGateMandatoryVerdict {
  if (!AUTHORIZED_LAB_GATES.has(params.gate)) {
    return { outcome: 'REQUIRES_REVIEW', gateMandatory: false };
  }

  const tech = evaluateLabGateTechnologyScope({
    technologyId: params.equipment.technologyId,
    technologyName: params.equipment.technologyName,
  });
  const temporal = evaluateLabGateTemporalApplicability(params.cycle);

  if (tech === 'NOT_APPLICABLE_TECHNOLOGY') {
    return { outcome: 'NOT_APPLICABLE_TECHNOLOGY', gateMandatory: false };
  }
  if (temporal === 'NOT_APPLICABLE_LEGACY_CYCLE') {
    return { outcome: 'NOT_APPLICABLE_LEGACY_CYCLE', gateMandatory: false };
  }
  if (tech === 'REQUIRES_REVIEW' || temporal === 'REQUIRES_REVIEW') {
    return { outcome: 'REQUIRES_REVIEW', gateMandatory: false };
  }
  return { outcome: 'EVALUATE_LAB', gateMandatory: true };
}