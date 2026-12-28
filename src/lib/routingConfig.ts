import type { RoutingConfig, TimeWindowPreset, TransitMode } from './types';
import { DEPARTURE_WINDOW_OFFSETS_MIN, formatDepartureWindowLabel, formatMinutesToClock } from './travelSettings';

/** Zadane vrijednosti centraliziranog modela generaliziranog troška (T_perc) */
export const DEFAULT_ROUTING_CONFIG: RoutingConfig = {
  walkSpeedKmh: 4.5,
  walkFactor: 1.7,
  maxWalkBusTramM: 500,
  maxWalkTrainM: 1000,
  waitFactor: 1.8,
  transferPenaltyMin: 7,
  maxTransfers: 2,
  bikeSpeedKmh: 14,
  bajsSpeedKmh: 13,
  bajsFixedCostMin: 3.0,
  bajsMinTripDistM: 500,
  bajsJgpAccessThresholdM: 600,
  carParkingPenaltyMin: 5,
};

export interface RoutingConfigFieldLimit {
  min: number;
  max: number;
  step: number;
  integer?: boolean;
}

/** Dopušteni rasponi za sve parametre routingConfig (UI slideri + validacija) */
export const ROUTING_CONFIG_LIMITS: Record<keyof RoutingConfig, RoutingConfigFieldLimit> = {
  walkSpeedKmh: { min: 3.0, max: 7.0, step: 0.1 },
  walkFactor: { min: 1.0, max: 3.5, step: 0.1 },
  maxWalkBusTramM: { min: 150, max: 1500, step: 50, integer: true },
  maxWalkTrainM: { min: 300, max: 2500, step: 50, integer: true },
  waitFactor: { min: 1.0, max: 3.5, step: 0.1 },
  transferPenaltyMin: { min: 0, max: 20, step: 0.5 },
  maxTransfers: { min: 0, max: 5, step: 1, integer: true },
  bikeSpeedKmh: { min: 8, max: 25, step: 0.5 },
  bajsSpeedKmh: { min: 8, max: 22, step: 0.5 },
  bajsFixedCostMin: { min: 0, max: 10, step: 0.5 },
  bajsMinTripDistM: { min: 0, max: 2000, step: 50, integer: true },
  bajsJgpAccessThresholdM: { min: 0, max: 1500, step: 50, integer: true },
  carParkingPenaltyMin: { min: 0, max: 20, step: 0.5 },
};

function clampConfigValue(
  raw: unknown,
  limit: RoutingConfigFieldLimit,
  fallback: number
): number {
  const num =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string'
      ? Number.parseFloat(raw.replace(',', '.'))
      : NaN;
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.max(limit.min, Math.min(limit.max, num));
  if (limit.integer) return Math.round(clamped);
  const decimals = limit.step < 0.2 ? 1 : limit.step < 1 ? 1 : 0;
  const factor = 10 ** decimals;
  return Math.round(clamped * factor) / factor;
}

/** Validira i spaja djelomični ili sirovi objekt postavki u valjan RoutingConfig */
export function normalizeRoutingConfig(raw: unknown): RoutingConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    walkSpeedKmh: clampConfigValue(obj.walkSpeedKmh, ROUTING_CONFIG_LIMITS.walkSpeedKmh, DEFAULT_ROUTING_CONFIG.walkSpeedKmh),
    walkFactor: clampConfigValue(obj.walkFactor, ROUTING_CONFIG_LIMITS.walkFactor, DEFAULT_ROUTING_CONFIG.walkFactor),
    maxWalkBusTramM: clampConfigValue(obj.maxWalkBusTramM, ROUTING_CONFIG_LIMITS.maxWalkBusTramM, DEFAULT_ROUTING_CONFIG.maxWalkBusTramM),
    maxWalkTrainM: clampConfigValue(obj.maxWalkTrainM, ROUTING_CONFIG_LIMITS.maxWalkTrainM, DEFAULT_ROUTING_CONFIG.maxWalkTrainM),
    waitFactor: clampConfigValue(obj.waitFactor, ROUTING_CONFIG_LIMITS.waitFactor, DEFAULT_ROUTING_CONFIG.waitFactor),
    transferPenaltyMin: clampConfigValue(obj.transferPenaltyMin, ROUTING_CONFIG_LIMITS.transferPenaltyMin, DEFAULT_ROUTING_CONFIG.transferPenaltyMin),
    maxTransfers: clampConfigValue(obj.maxTransfers, ROUTING_CONFIG_LIMITS.maxTransfers, DEFAULT_ROUTING_CONFIG.maxTransfers),
    bikeSpeedKmh: clampConfigValue(obj.bikeSpeedKmh, ROUTING_CONFIG_LIMITS.bikeSpeedKmh, DEFAULT_ROUTING_CONFIG.bikeSpeedKmh),
    bajsSpeedKmh: clampConfigValue(obj.bajsSpeedKmh, ROUTING_CONFIG_LIMITS.bajsSpeedKmh, DEFAULT_ROUTING_CONFIG.bajsSpeedKmh),
    bajsFixedCostMin: clampConfigValue(obj.bajsFixedCostMin, ROUTING_CONFIG_LIMITS.bajsFixedCostMin, DEFAULT_ROUTING_CONFIG.bajsFixedCostMin),
    bajsMinTripDistM: clampConfigValue(obj.bajsMinTripDistM, ROUTING_CONFIG_LIMITS.bajsMinTripDistM, DEFAULT_ROUTING_CONFIG.bajsMinTripDistM),
    bajsJgpAccessThresholdM: clampConfigValue(obj.bajsJgpAccessThresholdM, ROUTING_CONFIG_LIMITS.bajsJgpAccessThresholdM, DEFAULT_ROUTING_CONFIG.bajsJgpAccessThresholdM),
    carParkingPenaltyMin: clampConfigValue(obj.carParkingPenaltyMin, ROUTING_CONFIG_LIMITS.carParkingPenaltyMin, DEFAULT_ROUTING_CONFIG.carParkingPenaltyMin),
  };
}

/** Provjerava jesu li dva RoutingConfig objekta jednaka po svim poljima */
export function areRoutingConfigsEqual(a: RoutingConfig, b: RoutingConfig): boolean {
  return (
    a.walkSpeedKmh === b.walkSpeedKmh &&
    a.walkFactor === b.walkFactor &&
    a.maxWalkBusTramM === b.maxWalkBusTramM &&
    a.maxWalkTrainM === b.maxWalkTrainM &&
    a.waitFactor === b.waitFactor &&
    a.transferPenaltyMin === b.transferPenaltyMin &&
    a.maxTransfers === b.maxTransfers &&
    a.bikeSpeedKmh === b.bikeSpeedKmh &&
    a.bajsSpeedKmh === b.bajsSpeedKmh &&
    a.bajsFixedCostMin === b.bajsFixedCostMin &&
    a.bajsMinTripDistM === b.bajsMinTripDistM &&
    a.bajsJgpAccessThresholdM === b.bajsJgpAccessThresholdM &&
    a.carParkingPenaltyMin === b.carParkingPenaltyMin
  );
}

/** Dijeli fiksno vrijeme Bajsa (otključavanje + zaključavanje) na polaznu i završnu polovicu */
export function getBajsUnlockAndDockMin(config: RoutingConfig): { unlockMin: number; dockMin: number } {
  const half = Math.max(0, config.bajsFixedCostMin) / 2;
  return { unlockMin: half, dockMin: half };
}

/** Vraća tvrdi limit pješačenja (u metrima) za zadani mod javnog prijevoza */
export function getMaxWalkLimitMetersForMode(mode: TransitMode, config: RoutingConfig): number {
  return mode === 'rail' ? config.maxWalkTrainM : config.maxWalkBusTramM;
}

/** Izračun percipiranog vremena pješačenja (T_perc) */
export function computeWalkPerceivedMin(walkMin: number, config: RoutingConfig): number {
  if (!Number.isFinite(walkMin) || walkMin <= 0) return 0;
  return walkMin * config.walkFactor;
}

/** Izračun percipiranog vremena čekanja (T_perc) */
export function computeWaitPerceivedMin(waitMin: number, config: RoutingConfig): number {
  if (!Number.isFinite(waitMin) || waitMin <= 0) return 0;
  return waitMin * config.waitFactor;
}

/**
 * Izračun generaliziranog troška (T_perc) za javni prijevoz (+ opcionalni Bajs):
 * - pješačenje (pristup + presjedanje + odlazak) × walkFactor
 * - čekanje × waitFactor
 * - vožnja vozilom / Bajsom × 1.0
 * - fiksni penal po presjedanju × transferPenaltyMin
 * - fiksno vrijeme otključavanja/zaključavanja Bajsa × 1.0
 */
export function computeTransitPerceivedCost(
  params: {
    walkMin: number;
    waitMin: number;
    rideMin: number;
    transfersCount: number;
    bajsFixedMin?: number;
  },
  config: RoutingConfig
): number {
  const safeWalk = Number.isFinite(params.walkMin) && params.walkMin > 0 ? params.walkMin : 0;
  const safeWait = Number.isFinite(params.waitMin) && params.waitMin > 0 ? params.waitMin : 0;
  const safeRide = Number.isFinite(params.rideMin) && params.rideMin > 0 ? params.rideMin : 0;
  const safeTransfers = Math.max(0, Math.round(params.transfersCount));
  const safeFixed = Number.isFinite(params.bajsFixedMin) && (params.bajsFixedMin ?? 0) > 0 ? params.bajsFixedMin! : 0;
  return (
    safeWalk * config.walkFactor +
    safeWait * config.waitFactor +
    safeRide +
    safeTransfers * config.transferPenaltyMin +
    safeFixed
  );
}

/** Izračun generaliziranog troška (T_perc) za samostalno putovanje Bajsom */
export function computeBajsPerceivedCost(
  params: { walkToPickupMin: number; walkFromDropoffMin: number; rideMin: number; fixedMin?: number },
  config: RoutingConfig
): number {
  const walkMin = Math.max(0, params.walkToPickupMin) + Math.max(0, params.walkFromDropoffMin);
  const rideMin = Math.max(0, params.rideMin);
  const fixedMin = params.fixedMin !== undefined ? Math.max(0, params.fixedMin) : Math.max(0, config.bajsFixedCostMin);
  return walkMin * config.walkFactor + rideMin + fixedMin;
}

/** Definicije vršnih vremenskih okvira (jutarnji i poslijepodnevni vršni sat) */
export interface TimeWindowPresetMeta {
  id: TimeWindowPreset;
  label: string;
  shortLabel: string;
  rangeLabel: string;
  startMinutes: number;
  endMinutes: number;
  centerTime: string;
  centerMinutes: number;
  /** Korak uzorkovanja u minutama (5–10 min unutar vršnog sata) */
  stepMinutes: number;
}

export const TIME_WINDOW_PRESETS: Record<Exclude<TimeWindowPreset, 'custom'>, TimeWindowPresetMeta> = {
  morning_peak: {
    id: 'morning_peak',
    label: 'Jutarnji vršni sat (07:30–08:30)',
    shortLabel: 'Jutarnji vrh',
    rangeLabel: '07:30 – 08:30',
    startMinutes: 7 * 60 + 30,
    endMinutes: 8 * 60 + 30,
    centerTime: '08:00',
    centerMinutes: 8 * 60,
    stepMinutes: 10,
  },
  afternoon_peak: {
    id: 'afternoon_peak',
    label: 'Popodnevni vršni sat (16:00–17:00)',
    shortLabel: 'Popodnevni vrh',
    rangeLabel: '16:00 – 17:00',
    startMinutes: 16 * 60,
    endMinutes: 17 * 60,
    centerTime: '16:30',
    centerMinutes: 16 * 60 + 30,
    stepMinutes: 10,
  },
};

/** Vraća sve uzorke minuta polazaka za odabrani vremenski prozor */
export function getDepartureSamplesForWindow(
  departureMinutes: number,
  preset: TimeWindowPreset = 'custom'
): number[] {
  if (preset === 'morning_peak' || preset === 'afternoon_peak') {
    const meta = TIME_WINDOW_PRESETS[preset];
    const samples: number[] = [];
    for (let m = meta.startMinutes; m <= meta.endMinutes; m += meta.stepMinutes) {
      samples.push(((m % 1440) + 1440) % 1440);
    }
    return samples;
  }
  return DEPARTURE_WINDOW_OFFSETS_MIN.map(
    (offset) => ((departureMinutes + offset) % 1440 + 1440) % 1440
  );
}

/** Formatira čitljivu oznaku aktivnog prozora uzorkovanja polazaka */
export function formatTimeWindowRangeLabel(
  departureMinutes: number,
  preset: TimeWindowPreset = 'custom'
): string {
  if (preset === 'morning_peak' || preset === 'afternoon_peak') {
    const meta = TIME_WINDOW_PRESETS[preset];
    return `${formatMinutesToClock(meta.startMinutes)} – ${formatMinutesToClock(meta.endMinutes)}`;
  }
  return formatDepartureWindowLabel(departureMinutes);
}

/** Formatira decimalni broj s hrvatskim zarezom (npr. 1,7) */
export function formatNumberHr(value: number, decimals = 1): string {
  if (!Number.isFinite(value)) return '—';
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  if (decimals === 0 || Number.isInteger(rounded)) return String(Math.round(rounded));
  return rounded.toFixed(decimals).replace('.', ',');
}

/** Prepoznaje poklapa li se vrijeme polaska s vršnim prozorom */
export function getTimeWindowSampleDescription(preset: TimeWindowPreset = 'custom'): string {
  if (preset === 'morning_peak') return 'svakih 10 min (7 uzoraka)';
  if (preset === 'afternoon_peak') return 'svakih 10 min (7 uzoraka)';
  return '±7,5 min (6 uzoraka)';
}
