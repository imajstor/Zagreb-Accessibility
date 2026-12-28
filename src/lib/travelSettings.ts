import type { TravelSettings } from './types';

export const MIN_WALK_SPEED_KMH = 3.0;
export const MAX_WALK_SPEED_KMH = 7.0;
export const DEFAULT_WALK_SPEED_KMH = 4.5;

export const MIN_BIKE_SPEED_KMH = 10.0;
export const MAX_BIKE_SPEED_KMH = 20.0;
export const DEFAULT_BIKE_SPEED_KMH = 15.0;

export const MIN_DISTANCE_WEIGHT_MIN_PER_KM = 0.0;
export const MAX_DISTANCE_WEIGHT_MIN_PER_KM = 5.0;
export const DEFAULT_DISTANCE_WEIGHT_MIN_PER_KM = 0.5;

/** Najveća dopuštena udaljenost između Bajs stanice i njezine najbliže stanice JPP (300 m) */
export const BAJS_TRANSIT_MAX_LINK_KM = 0.3;

/** Širina centriranog intervala uprosječivanja polazaka (minute) */
export const DEPARTURE_WINDOW_MINUTES = 15;

/** Simetrični pomaci polazaka unutar centriranog 15-minutnog intervala (-7,5 do +7,5 min) */
export const DEPARTURE_WINDOW_OFFSETS_MIN: readonly number[] = [-7.5, -4.5, -1.5, 1.5, 4.5, 7.5];

export const DEFAULT_TRAVEL_SETTINGS: TravelSettings = {
  walkSpeedKmh: DEFAULT_WALK_SPEED_KMH,
  bikeSpeedKmh: DEFAULT_BIKE_SPEED_KMH,
  distanceWeightMinPerKm: DEFAULT_DISTANCE_WEIGHT_MIN_PER_KM,
};

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : typeof value === 'string' ? Number.parseFloat(value.replace(',', '.')) : NaN;
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.max(min, Math.min(max, num));
  return Math.round(clamped * 10) / 10;
}

/** Validira i ograničava postavke brzina i težine udaljenosti na dopuštene raspone */
export function normalizeTravelSettings(raw: unknown): TravelSettings {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    walkSpeedKmh: clampNumber(obj.walkSpeedKmh, MIN_WALK_SPEED_KMH, MAX_WALK_SPEED_KMH, DEFAULT_WALK_SPEED_KMH),
    bikeSpeedKmh: clampNumber(obj.bikeSpeedKmh, MIN_BIKE_SPEED_KMH, MAX_BIKE_SPEED_KMH, DEFAULT_BIKE_SPEED_KMH),
    distanceWeightMinPerKm: clampNumber(
      obj.distanceWeightMinPerKm,
      MIN_DISTANCE_WEIGHT_MIN_PER_KM,
      MAX_DISTANCE_WEIGHT_MIN_PER_KM,
      DEFAULT_DISTANCE_WEIGHT_MIN_PER_KM
    ),
  };
}

/**
 * Kazna za pješačenje (min/km) pri odabiru kombiniranih ruta javnog prijevoza.
 * Služi isključivo za rangiranje stajališta i ruta kako bi se minimizirala duljina
 * pješačenja do i od stajališta (te pri presjedanjima), bez mijenjanja stvarnog
 * vremena putovanja ili prikazanog troška putovanja.
 */
export const TRANSIT_WALK_PENALTY_MIN_PER_KM = 12.0;

/** Funkcija troška za odabir „najkraćeg” putovanja: vrijeme (min) + α × udaljenost (km) */
export function computeTripCost(
  minutes: number,
  distanceKm: number,
  distanceWeightMinPerKm = DEFAULT_DISTANCE_WEIGHT_MIN_PER_KM
): number {
  if (!Number.isFinite(minutes)) return Infinity;
  const safeDist = Number.isFinite(distanceKm) && distanceKm > 0 ? distanceKm : 0;
  const safeWeight =
    Number.isFinite(distanceWeightMinPerKm) && distanceWeightMinPerKm >= 0
      ? distanceWeightMinPerKm
      : DEFAULT_DISTANCE_WEIGHT_MIN_PER_KM;
  return minutes + safeWeight * safeDist;
}

/**
 * Unutarnja funkcija za rangiranje ruta javnog prijevoza koja minimizira
 * ukupnu duljinu pješačenja do/od stajališta i pri presjedanjima.
 */
export function computeTransitSelectionScore(
  minutes: number,
  totalDistanceKm: number,
  totalWalkKm: number,
  distanceWeightMinPerKm = DEFAULT_DISTANCE_WEIGHT_MIN_PER_KM
): number {
  if (!Number.isFinite(minutes)) return Infinity;
  const baseCost = computeTripCost(minutes, totalDistanceKm, distanceWeightMinPerKm);
  const safeWalkKm = Number.isFinite(totalWalkKm) && totalWalkKm > 0 ? totalWalkKm : 0;
  return baseCost + TRANSIT_WALK_PENALTY_MIN_PER_KM * safeWalkKm;
}

/** Formatira minute od ponoći u "HH:MM" s kruženjem oko 24 sata */
export function formatMinutesToClock(minutes: number): string {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Formatira oznaku centriranog 15-minutnog intervala (npr. "07:53 – 08:08") */
export function formatDepartureWindowLabel(departureMinutes: number): string {
  const half = DEPARTURE_WINDOW_MINUTES / 2;
  return `${formatMinutesToClock(departureMinutes - half)} – ${formatMinutesToClock(departureMinutes + half)}`;
}

/** Formatira brzinu s hrvatskim decimalnim zarezom (npr. "4,5 km/h") */
export function formatSpeedHr(speedKmh: number): string {
  const rounded = Math.round(speedKmh * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',');
  return `${text} km/h`;
}

/** Formatira koeficijent težine udaljenosti (npr. "0,5 min/km") */
export function formatDistanceWeightHr(weight: number): string {
  const rounded = Math.round(weight * 10) / 10;
  return `${rounded.toFixed(1).replace('.', ',')} min/km`;
}

/** Normalizira unesenu osnovnu GBFS poveznicu (uklanja naziv pojedine JSON datoteke i dodaje završnu kosu crtu) */
export function normalizeGbfsBaseUrlInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password) return null;

  parsed.search = '';
  parsed.hash = '';
  let pathname = parsed.pathname || '/';
  const knownFiles = [
    '/system_information.json',
    '/station_information.json',
    '/station_status.json',
    '/gbfs.json',
  ];
  const lowerPath = pathname.toLowerCase();
  for (const suffix of knownFiles) {
    if (lowerPath.endsWith(suffix)) {
      pathname = pathname.slice(0, pathname.length - suffix.length) || '/';
      break;
    }
  }
  if (!pathname.endsWith('/')) {
    pathname = `${pathname}/`;
  }
  parsed.pathname = pathname;
  return parsed.toString();
}
