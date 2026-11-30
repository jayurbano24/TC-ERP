export type LabGate = 'INITIAL_DIAGNOSTIC' | 'QUALITY_CONTROL' | 'DISPATCH';

export type LabRunState =
  | 'PASS'
  | 'FAIL'
  | 'MISSING'
  | 'INCOMPLETE'
  | 'ABORTED'
  | 'NOT_RUN'
  | 'STALE'
  | 'INVALID';

export type LabVigencyStatus = 'OK' | 'STALE' | 'UNKNOWN';

export interface LabValidationResult {
  allowed: boolean;
  gate: LabGate;
  state: LabRunState;
  seriesId: string;
  serial: string;
  serviceOrderId?: string;
  serviceOrderLabel?: string;
  ingressCount?: number;
  runId?: string;
  recordedAt?: string;
  completedAt?: string;
  profile?: string;
  station?: string;
  deviceType?: string;
  cycleStartAt?: string;
  vigencyStatus: LabVigencyStatus;
  reasonCode?: string;
  message?: string;
  /** Resultado técnico del laboratorio (PASS/FAIL) cuando aplica. */
  labVerdict?: string;
  /** Cumpliría la política de Gate 01 (informativo en Fase 1). */
  policyCompliant: boolean;
  /** En Fase 1 no bloquea transacciones; refleja política futura. */
  transactionalBlock: boolean;
}

export interface EquipmentSerialContext {
  seriesId: string;
  serviceOrderId: string | null;
  ingressCount: number;
  aliases: string[];
  primarySerial: string;
  serviceOrderLabel?: string;
}

export interface IngressCycleContext {
  cycleStartAt: string | null;
  confidence: 'high' | 'low';
  source?: string;
}