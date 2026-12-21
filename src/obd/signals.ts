import type { SignalDef, VehicleProfile } from './types';
import rx350 from './profiles/lexus-rx350-al10.json';

export const PROFILES: VehicleProfile[] = [rx350 as VehicleProfile];
export const DEFAULT_PROFILE = PROFILES[0];

/** Изчислени показатели, които не идват директно от колата. */
export const SYNTHETIC: SignalDef[] = [
  { id: 'SYN_FUEL_LH', name: 'Разход (л/ч)', nameEn: 'Fuel rate', unit: 'litersPerHour', bix: 0, len: 0, group: 'Гориво' },
  { id: 'SYN_FUEL_L100', name: 'Разход (л/100 км)', nameEn: 'Fuel economy', unit: 'litersPer100km', bix: 0, len: 0, group: 'Гориво' },
  { id: 'SYN_TRIM_B1', name: 'Обща корекция банк 1', nameEn: 'Total fuel trim B1', unit: 'percent', bix: 0, len: 0, group: 'Гориво' },
  { id: 'SYN_DISTANCE', name: 'Изминато в сесията', nameEn: 'Session distance', unit: 'kilometers', bix: 0, len: 0, group: 'Пътуване' },
];

export function allSignals(profile: VehicleProfile): SignalDef[] {
  const seen = new Set<string>();
  const out: SignalDef[] = [];
  for (const c of profile.commands)
    for (const s of c.signals)
      if (!seen.has(s.id)) {
        seen.add(s.id);
        out.push(s);
      }
  return [...SYNTHETIC, ...out];
}

/** Първата налична стойност от няколко алтернативни сигнала (напр. RPM от 21 01 или от 01 0C). */
export const ALIASES: Record<string, string[]> = {
  rpm: ['RX_ENGINE_SPEED', 'RPM'],
  // Стандартната 01 0D е сигурна за всяка кола; 21 01 е резервна.
  speed: ['VSS', 'RX_VEHICLE_SPEED', 'RX_VSS'],
  coolant: ['RX_COOLANT_TEMP', 'ECT'],
  maf: ['MAF', 'RX_MAF'],
  stft1: ['SHRTFT1', 'RX_SHORT_FT_B1S1'],
  ltft1: ['LONGFT1', 'RX_LONG_FT_B1S1'],
  // V6: банк 2 е другата редица цилиндри
  stft2: ['SHRTFT2'],
  ltft2: ['LONGFT2'],
  voltage: ['VPWR', 'RX_BATTERY_VOLTAGE', 'TOYOTA_BAT_V'],
  oil: ['RX_EOT_V2', 'RX_VVTOT'],
  atf: ['TOYOTA_ATF_T_V_10_7E1', 'TOYOTA_ATF_T_V_14_7E1', 'TOYOTA_ATF_T_V_21_7E1'],
  odo: ['TOYOTA_ODO'],
  ambient: ['RX_AAT_7C4', 'AAT', 'RX_ADJUSTED_AMBIENT_T'],
  cabin: ['RX_CABIN_T'],
  fuelL100: ['SYN_FUEL_L100'],
  trim: ['SYN_TRIM_B1'],
};

/**
 * Основни показатели за таблото. Ключът е псевдоним от ALIASES — плочката
 * показва първия сигнал, за който колата отговаря (напр. ATF от 21 82 или 21 D9).
 */
export const DASH_ITEMS: Record<string, { label: string; unit: string; group: string }> = {
  speed: { label: 'Скорост', unit: 'kilometersPerHour', group: 'Основни' },
  rpm: { label: 'Обороти', unit: 'rpm', group: 'Основни' },
  coolant: { label: 'Двигател', unit: 'celsius', group: 'Основни' },
  oil: { label: 'Масло', unit: 'celsius', group: 'Основни' },
  atf: { label: 'Скоростна кутия', unit: 'celsius', group: 'Основни' },
  voltage: { label: 'Акумулатор', unit: 'volts', group: 'Основни' },
  fuelL100: { label: 'Разход', unit: 'litersPer100km', group: 'Основни' },
  stft1: { label: 'Кратка корекция Б1', unit: 'percent', group: 'Основни' },
  ltft1: { label: 'Дълга корекция Б1', unit: 'percent', group: 'Основни' },
  stft2: { label: 'Кратка корекция Б2', unit: 'percent', group: 'Основни' },
  ltft2: { label: 'Дълга корекция Б2', unit: 'percent', group: 'Основни' },
  trim: { label: 'Обща корекция Б1', unit: 'percent', group: 'Основни' },
  ambient: { label: 'Навън', unit: 'celsius', group: 'Основни' },
  cabin: { label: 'Купе', unit: 'celsius', group: 'Основни' },
};

/** Таблото по подразбиране: първата плочка е голямата. */
export const DASH_DEFAULT = ['speed', 'rpm', 'coolant', 'atf', 'oil', 'voltage', 'fuelL100', 'stft1', 'ltft1', 'ambient', 'cabin'];

/** Ключ на избраните плочки в настройките. */
export const TILES_KEY = 'dash.tiles.v2';

/** Изчислените показатели се опресняват, когато дойдат тези, от които се смятат. */
const COMPUTED_FROM: Record<string, string[]> = {
  fuelL100: ['maf', 'speed'],
  SYN_FUEL_L100: ['maf', 'speed'],
  SYN_FUEL_LH: ['maf'],
  SYN_DISTANCE: ['speed'],
  trim: ['stft1', 'ltft1'],
  SYN_TRIM_B1: ['stft1', 'ltft1'],
};

/** Сигналите зад плочките: по една група взаимозаменяеми източници за всеки показател. */
export function tileSources(tiles: string[]): string[][] {
  return [...new Set(tiles.flatMap((id) => COMPUTED_FROM[id] ?? [id]))].map((id) => ALIASES[id] ?? [id]);
}

/** Начални 6 плочки (решение от въпросника): ATF, двигател/масло, гориво, акумулатор. */
export const DEFAULT_TILES = [
  'TOYOTA_ATF_T_V_10_7E1',
  'RX_COOLANT_TEMP',
  'RX_EOT_V2',
  'SYN_TRIM_B1',
  'SYN_FUEL_L100',
  'VPWR',
];

export const UNIT_LABEL: Record<string, string> = {
  celsius: '°C',
  percent: '%',
  rpm: 'об/мин',
  kilometersPerHour: 'км/ч',
  volts: 'V',
  kilopascal: 'kPa',
  gramsPerSecond: 'г/с',
  degrees: '°',
  kilometers: 'км',
  litersPerHour: 'л/ч',
  litersPer100km: 'л/100км',
  seconds: 'с',
  milliseconds: 'мс',
  bars: 'bar',
  gravity: 'g',
  metersPerSecondSquared: 'м/с²',
};

/** Граници по подразбиране (червено) — предварителни, редактират се. null = само сравнение с историята. */
export const DEFAULT_LIMITS: Record<string, { low?: number; high?: number }> = {
  RX_COOLANT_TEMP: { high: 105 },
  ECT: { high: 105 },
  SYN_TRIM_B1: { low: -15, high: 15 },
  VPWR: { low: 12.4, high: 15 },
  RX_BATTERY_VOLTAGE: { low: 12.4, high: 15 },
  TOYOTA_BAT_V: { low: 12.4, high: 15 },
  RX_EOT_V2: { high: 110 },
  RX_VVTOT: { high: 110 },
  TOYOTA_ATF_T_V_10_7E1: { high: 110 },
  TOYOTA_ATF_T_V_14_7E1: { high: 110 },
  TOYOTA_ATF_T_V_21_7E1: { high: 110 },
  // Навън: под 3 °C е възможна поледица (пътят е по-студен от въздуха)
  RX_AAT_7C4: { low: 3 },
  AAT: { low: 3 },
  RX_ADJUSTED_AMBIENT_T: { low: 3 },
  // Корекции на горивото (виж бележката при WARN_LIMITS)
  stft1: { low: -25, high: 25 },
  stft2: { low: -25, high: 25 },
  SHRTFT1: { low: -25, high: 25 },
  SHRTFT2: { low: -25, high: 25 },
  RX_SHORT_FT_B1S1: { low: -25, high: 25 },
  ltft1: { low: -10, high: 10 },
  ltft2: { low: -10, high: 10 },
  LONGFT1: { low: -10, high: 10 },
  LONGFT2: { low: -10, high: 10 },
  RX_LONG_FT_B1S1: { low: -10, high: 10 },
  // за плочките с псевдоними (предварителни, ще се уточнят по историята)
  coolant: { high: 105 },
  oil: { high: 110 },
  atf: { high: 110 },
  voltage: { low: 12.4, high: 15 },
  trim: { low: -15, high: 15 },
  ambient: { low: 3 },
};

/**
 * Жълта зона — „внимание“: стойността е извън обичайното, но още не е проблем.
 * Между жълтите граници плочката е зелена („норма“).
 */
export const WARN_LIMITS: Record<string, { low?: number; high?: number }> = {
  // Двигател: обичайно 83–90 °C; над 90 искам да го забелязвам
  RX_COOLANT_TEMP: { high: 90 },
  ECT: { high: 90 },
  coolant: { high: 90 },
  // Обща корекция на горивото: до ±10 % е нормално
  SYN_TRIM_B1: { low: -10, high: 10 },
  trim: { low: -10, high: 10 },
  /*
   * Корекции на горивото (проучване, дек. 2026):
   * - Toyota 2GR-FE пали P0171/P0174 (беден) или P0172/P0175 (богат), когато
   *   кратка + дълга надхвърлят ±35 % при двигател над 75 °C.
   * - Сервизна практика: идеално до ±5 %, приемливо до ±10 %.
   * - Кратката подскача постоянно (нормално ±10 %, за миг и до ±25 %) — по-свободни граници.
   * - Дългата е наученото от компютъра — тя показва истинското състояние, затова е по-строга.
   * Под 75 °C (студен двигател) корекциите не се оценяват.
   */
  stft1: { low: -10, high: 10 },
  stft2: { low: -10, high: 10 },
  SHRTFT1: { low: -10, high: 10 },
  SHRTFT2: { low: -10, high: 10 },
  RX_SHORT_FT_B1S1: { low: -10, high: 10 },
  ltft1: { low: -5, high: 5 },
  ltft2: { low: -5, high: 5 },
  LONGFT1: { low: -5, high: 5 },
  LONGFT2: { low: -5, high: 5 },
  RX_LONG_FT_B1S1: { low: -5, high: 5 },
  // Масло: жълто над 100 °C, червено над 110 °C
  RX_EOT_V2: { high: 100 },
  RX_VVTOT: { high: 100 },
  oil: { high: 100 },
  // Скоростна кутия (ATF): жълто над 95 °C, червено над 110 °C
  TOYOTA_ATF_T_V_10_7E1: { high: 95 },
  TOYOTA_ATF_T_V_14_7E1: { high: 95 },
  TOYOTA_ATF_T_V_21_7E1: { high: 95 },
  atf: { high: 95 },
  // Акумулатор при работещ двигател: 13,0–14,8 V
  VPWR: { low: 13, high: 14.8 },
  RX_BATTERY_VOLTAGE: { low: 13, high: 14.8 },
  TOYOTA_BAT_V: { low: 13, high: 14.8 },
  voltage: { low: 13, high: 14.8 },
};

/** Показатели, при които зеленото „норма“ не се изписва (има смисъл само предупреждението). */
/** Корекциите се оценяват само на загрят двигател (Toyota: над 75 °C). */
export const TRIM_WARM_C = 75;
export const TRIM_IDS = new Set([
  'trim', 'stft1', 'stft2', 'ltft1', 'ltft2',
  'SYN_TRIM_B1', 'SHRTFT1', 'SHRTFT2', 'LONGFT1', 'LONGFT2', 'RX_SHORT_FT_B1S1', 'RX_LONG_FT_B1S1',
]);

export const NO_OK_NOTE = new Set(['ambient', 'RX_AAT_7C4', 'AAT', 'RX_ADJUSTED_AMBIENT_T']);

/** Текст в самата плочка, когато показателят е извън нормата. */
export const LIMIT_NOTES: Record<string, string> = {
  ambient: '⚠ Възможна поледица',
  RX_AAT_7C4: '⚠ Възможна поледица',
  AAT: '⚠ Възможна поледица',
  RX_ADJUSTED_AMBIENT_T: '⚠ Възможна поледица',
};
