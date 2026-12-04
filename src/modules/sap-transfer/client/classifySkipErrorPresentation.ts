/**
 * Presentación de errores de classify a partir del payload estructurado del RPC (errors[]).
 * No inventa «OS abierta» ni «serie duplicada» sin código o texto del servidor.
 */

import type { ClassifyErrorDiagnostic, ClassifyUnitSkipError } from '../domain/types/equipment-unit.types';
import type { HumanClassifyError } from './humanizeClassifyError';

const ACTIVE_OS_CODES = new Set([
  'ACTIVE_MAIN_SERIAL_RACE',
  'SERIAL_ACTIVE_CONFLICT',
]);

const BATCH_DUPLICATE_CODES = new Set([
  'BATCH_DUPLICATE_MAIN',
  'BATCH_SERIAL_CROSS_EQUIPMENT',
]);

const IDENTITY_CODES = new Set([
  'EQUIPMENT_IDENTITY_MISMATCH',
  'ACTIVE_OS_CONTEXT_MISMATCH',
  'PARTIAL_SERIAL_MATCH',
]);

function normalizeSn(value: string | undefined): string | undefined {
  const t = String(value || '').trim().toUpperCase();
  return t || undefined;
}

const VALID_SLOTS = new Set(['S1', 'S2', 'S3', 'S4']);

function parseSerialSlot(value: string | undefined): ClassifyErrorDiagnostic['serialSlot'] {
  const slot = String(value || '').trim().toUpperCase();
  return VALID_SLOTS.has(slot) ? (slot as ClassifyErrorDiagnostic['serialSlot']) : undefined;
}

export function inferClassifySerialSlot(
  mainSerial: string | undefined,
  conflictingSerial: string | undefined,
  explicitSlot?: string,
): ClassifyErrorDiagnostic['serialSlot'] {
  const fromPayload = parseSerialSlot(explicitSlot);
  if (fromPayload) return fromPayload;
  const main = normalizeSn(mainSerial);
  const conflict = normalizeSn(conflictingSerial);
  if (!conflict) return undefined;
  if (!main || conflict === main) return 'S1';
  return undefined;
}

export function buildClassifyErrorDiagnostic(
  skip: ClassifyUnitSkipError,
  correlationId?: string,
): ClassifyErrorDiagnostic {
  const mainSerial = normalizeSn(skip.main_serial);
  const conflictingSerial = normalizeSn(skip.serial) ?? mainSerial;
  const serialSlot = inferClassifySerialSlot(mainSerial, conflictingSerial, skip.serial_slot);
  const isSecondarySerialConflict =
    Boolean(conflictingSerial && mainSerial && conflictingSerial !== mainSerial) && !serialSlot;

  return {
    code: skip.code?.trim() || undefined,
    conflictingSerial,
    mainSerial,
    serialSlot,
    isSecondarySerialConflict: isSecondarySerialConflict || undefined,
    activeOsLabel: skip.active_os?.trim() || undefined,
    activeStatus: skip.active_status?.trim() || undefined,
    rawError: skip.error?.trim() || undefined,
    correlationId: correlationId?.trim() || undefined,
  };
}

export function formatClassifySupportReference(diagnostic: ClassifyErrorDiagnostic): string {
  const parts: string[] = [];
  if (diagnostic.correlationId) parts.push(`corr=${diagnostic.correlationId}`);
  if (diagnostic.code) parts.push(`código=${diagnostic.code}`);
  if (diagnostic.conflictingSerial) parts.push(`serie=${diagnostic.conflictingSerial}`);
  if (diagnostic.serialSlot) parts.push(`pos=${diagnostic.serialSlot}`);
  if (diagnostic.activeOsLabel) parts.push(`OS=${diagnostic.activeOsLabel}`);
  if (diagnostic.activeStatus) parts.push(`estado=${diagnostic.activeStatus}`);
  return parts.length > 0 ? parts.join(' · ') : 'sin referencia';
}

function slotLabel(slot: ClassifyErrorDiagnostic['serialSlot']): string {
  if (slot === 'S1') return 'S1 (principal)';
  if (slot === 'S2' || slot === 'S3' || slot === 'S4') return `${slot} (secundaria)`;
  return '';
}

function conflictingSerialPhrase(d: ClassifyErrorDiagnostic): string {
  const sn = d.conflictingSerial;
  if (!sn) return '';
  const slot = slotLabel(d.serialSlot);
  if (slot) return `La serie ${sn} (${slot})`;
  if (d.isSecondarySerialConflict) return `La serie secundaria ${sn}`;
  return `La serie ${sn}`;
}

function messageForActiveOs(d: ClassifyErrorDiagnostic): string {
  const prefix = conflictingSerialPhrase(d);
  const osPart = d.activeOsLabel
    ? `orden ${d.activeOsLabel}${d.activeStatus ? ` (${d.activeStatus})` : ''}`
    : 'una orden de servicio abierta en TC';
  if (prefix) {
    return `${prefix} ya está vinculada a ${osPart}. Cierre o despache ese ciclo antes de ingresarla de nuevo.`;
  }
  return `El equipo ya está vinculado a ${osPart}. Cierre o despache ese ciclo antes de ingresarlo de nuevo.`;
}

function isActiveOsFromRaw(raw: string): boolean {
  const t = raw.toLowerCase();
  return (
    t.includes('uniq_service_orders_active_main_serial') ||
    t.includes('ya posee una orden de servicio activa') ||
    /ya está registrada con la orden/i.test(raw)
  );
}

function isBatchDuplicateFromRaw(raw: string): boolean {
  return /repetida en este mismo lote|reclamada por otro equipo en este mismo lote|está repetida en este/i.test(
    raw,
  );
}

export function humanizeClassifySkipError(
  skip: ClassifyUnitSkipError,
  context?: { correlationId?: string },
): HumanClassifyError & { diagnostic: ClassifyErrorDiagnostic } {
  const diagnostic = buildClassifyErrorDiagnostic(skip, context?.correlationId);
  const code = String(skip.code || '').toUpperCase();
  const raw = String(skip.error || '').trim();
  const ref = formatClassifySupportReference(diagnostic);

  if (!raw && !code) {
    return {
      title: 'No se pudo clasificar',
      description: `No se recibió detalle del servidor para este equipo. Intente de nuevo; si persiste, contacte soporte (${ref}).`,
      isDuplicate: false,
      diagnostic,
    };
  }

  if (IDENTITY_CODES.has(code) || /identidad S1-S4|contexto recepci[oó]n\/SAP/i.test(raw)) {
    const sn = diagnostic.conflictingSerial;
    const slot = slotLabel(diagnostic.serialSlot);
    const base =
      raw ||
      (code === 'PARTIAL_SERIAL_MATCH' && sn
        ? `La serie ${sn} pertenece a otra identidad de equipo activa.`
        : 'La identidad S1–S4 o el contexto recepción/SAP no coincide con la OS activa.');
    const withOs =
      diagnostic.activeOsLabel && !base.includes(diagnostic.activeOsLabel)
        ? `${base} OS activa: ${diagnostic.activeOsLabel}${diagnostic.activeStatus ? ` (${diagnostic.activeStatus})` : ''}.`
        : base;
    const conflictLine = sn
      ? diagnostic.isSecondarySerialConflict && !slot
        ? ` Serie secundaria en conflicto: ${sn}.`
        : slot && !withOs.includes(sn)
          ? ` Serie en conflicto: ${sn} (${slot}).`
          : !withOs.includes(sn)
            ? ` Serie en conflicto: ${sn}.`
            : ''
      : '';
    const suffix = conflictLine;
    return {
      title: 'Conflicto de identidad S1–S4',
      description: `${withOs}${suffix} Ref. soporte: ${ref}.`,
      isDuplicate: false,
      diagnostic,
    };
  }

  if (BATCH_DUPLICATE_CODES.has(code) || (raw && isBatchDuplicateFromRaw(raw))) {
    const sn = diagnostic.conflictingSerial ?? diagnostic.mainSerial;
    return {
      title: 'Duplicado en el mismo lote',
      description: sn
        ? `La serie ${sn} está repetida o reclamada dos veces en esta caja o guía. Quite el duplicado e intente de nuevo. Ref. soporte: ${ref}.`
        : `Hay series repetidas o en conflicto dentro de esta guía. Revise la grilla e intente de nuevo. Ref. soporte: ${ref}.`,
      isDuplicate: true,
      diagnostic,
    };
  }

  if (ACTIVE_OS_CODES.has(code) || (raw && isActiveOsFromRaw(raw))) {
    return {
      title: 'Serie ya registrada en TC',
      description: `${messageForActiveOs(diagnostic)} Ref. soporte: ${ref}.`,
      isDuplicate: true,
      diagnostic,
    };
  }

  if (raw) {
    return {
      title: 'No se pudo clasificar',
      description: `${raw} Ref. soporte: ${ref}.`,
      isDuplicate: false,
      diagnostic,
    };
  }

  return {
    title: 'No se pudo clasificar',
    description: `El servidor rechazó la clasificación (código ${code || 'desconocido'}). Intente de nuevo; si persiste, contacte soporte (${ref}).`,
    isDuplicate: false,
    diagnostic,
  };
}

export type ClassifySkipPresentation = ReturnType<typeof humanizeClassifySkipError>;