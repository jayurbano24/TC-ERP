import { BusinessException } from '@/shared/errors/Exceptions';
import { LabGateBlockedException } from '@/modules/lab-certification/domain/labGateBlockedException';

/** Mapea errores de workshop_operate_batch_tx a excepciones de dominio. */
export function mapWorkshopOperateRpcError(message: string): Error {
  const msg = String(message || 'Error en operación de taller').trim();
  const gateMatch = msg.match(/LAB_GATE_BLOCKED:\s*series\s*([0-9a-f-]{36})\s*—\s*(.+)/i);
  if (gateMatch) {
    return new LabGateBlockedException([
      {
        seriesId: gateMatch[1],
        reasonCode: 'LAB_GATE_BLOCKED',
        message: gateMatch[2].trim(),
      },
    ]);
  }
  if (/LAB_GATE_BLOCKED/i.test(msg)) {
    return new LabGateBlockedException([
      {
        seriesId: '00000000-0000-4000-8000-000000000000',
        reasonCode: 'LAB_GATE_BLOCKED',
        message: msg.replace(/^LAB_GATE_BLOCKED:\s*/i, ''),
      },
    ]);
  }
  if (/FORBIDDEN/i.test(msg)) {
    return new BusinessException(msg);
  }
  if (/TRANSITION_NOT_ALLOWED/i.test(msg)) {
    return new BusinessException(msg);
  }
  if (/CONFLICT/i.test(msg)) {
    return new BusinessException(msg);
  }
  if (/NOT_FOUND/i.test(msg)) {
    return new BusinessException(msg);
  }
  return new Error(msg);
}
