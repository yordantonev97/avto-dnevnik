// Общи типове за OBD модула. Профилите на колите са данни (JSON), не код —
// така се добавя нова кола, без да се пипа логиката.

export type Tier = 'fast' | 'medium' | 'slow';
export type CommandStatus = 'verified' | 'candidate';

export interface SignalDef {
  id: string;
  name: string;
  nameEn: string;
  unit?: string | null;
  /** Бит, от който започва стойността (0 = най-старшият бит на първия байт данни). */
  bix: number;
  len: number;
  mul?: number;
  div?: number;
  add?: number;
  min?: number;
  max?: number;
  sign?: boolean;
  nullmin?: number;
  nullmax?: number;
  map?: Record<string, string>;
  group: string;
}

export interface CommandDef {
  /** Напр. "7E0.2101" */
  id: string;
  /** Адрес на заявката (CAN ID), напр. "7E0" */
  hdr: string;
  /** Адрес на отговора, напр. "7E8" */
  rax: string;
  /** Заявката в hex, напр. "2101" или "010C" */
  cmd: string;
  tier: Tier;
  /** verified = отговаря при RX от същото поколение; candidate = за проверка */
  status: CommandStatus;
  source: string;
  signals: SignalDef[];
  fcm1?: boolean;
  tmo?: number;
  eax?: string;
}

export interface VehicleProfile {
  id: string;
  name: string;
  /** Протокол на ELM327 (6 = CAN 11 бита, 500 kbps) */
  protocol: string;
  license: string;
  commands: CommandDef[];
}

export interface Reading {
  t: number;
  signalId: string;
  value: number;
}

export type CommandState = 'unknown' | 'ok' | 'unsupported' | 'error';
