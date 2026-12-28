import type { CustomTransitMode, DayRegime, TransportMode, TravelBand } from './types';

type BuiltinTransportMode = Exclude<TransportMode, CustomTransitMode>;

export const MIN_TRAVEL_MINUTES = 15;
export const DEFAULT_TRAVEL_MINUTES = 60;
export const MAX_TRAVEL_MINUTES = 90;

/** Boje za 5-minutne intervale: plave (0–15 min), zelene (15–30 min), žute (30–45 min), crvene (45–60 min) i sive (60–90 min) */
export const ALL_TRAVEL_BANDS: TravelBand[] = [
  // 0 – 15 min: plave nijanse (tamno plava -> svijetlo plava)
  { index: 0, minMinutes: 0, maxMinutes: 5, label: '0 – 5 min', color: '#083d77', textColor: '#ffffff' },
  { index: 1, minMinutes: 5, maxMinutes: 10, label: '5 – 10 min', color: '#1d70b8', textColor: '#ffffff' },
  { index: 2, minMinutes: 10, maxMinutes: 15, label: '10 – 15 min', color: '#5ab4f0', textColor: '#0b2239' },
  // 15 – 30 min: zelene nijanse (tamno zelena -> svijetlo zelena)
  { index: 3, minMinutes: 15, maxMinutes: 20, label: '15 – 20 min', color: '#157f3d', textColor: '#ffffff' },
  { index: 4, minMinutes: 20, maxMinutes: 25, label: '20 – 25 min', color: '#3eb34f', textColor: '#0e2813' },
  { index: 5, minMinutes: 25, maxMinutes: 30, label: '25 – 30 min', color: '#a4e070', textColor: '#1b2e0a' },
  // 30 – 45 min: žute nijanse (svijetlo žuta -> zlatno žuta)
  { index: 6, minMinutes: 30, maxMinutes: 35, label: '30 – 35 min', color: '#fef05a', textColor: '#2c2608' },
  { index: 7, minMinutes: 35, maxMinutes: 40, label: '35 – 40 min', color: '#f7c91c', textColor: '#2c2105' },
  { index: 8, minMinutes: 40, maxMinutes: 45, label: '40 – 45 min', color: '#e5a608', textColor: '#2c1e04' },
  // 45 – 60 min: crvene nijanse (svjetlija crvena -> tamno crvena)
  { index: 9, minMinutes: 45, maxMinutes: 50, label: '45 – 50 min', color: '#f0645a', textColor: '#ffffff' },
  { index: 10, minMinutes: 50, maxMinutes: 55, label: '50 – 55 min', color: '#d7191c', textColor: '#ffffff' },
  { index: 11, minMinutes: 55, maxMinutes: 60, label: '55 – 60 min', color: '#8f0a2c', textColor: '#ffffff' },
  // 60 – 90 min: postupna siva skala (kao i do sada)
  { index: 12, minMinutes: 60, maxMinutes: 65, label: '60 – 65 min', color: '#7b8290', textColor: '#ffffff' },
  { index: 13, minMinutes: 65, maxMinutes: 70, label: '65 – 70 min', color: '#646b78', textColor: '#ffffff' },
  { index: 14, minMinutes: 70, maxMinutes: 75, label: '70 – 75 min', color: '#4f5561', textColor: '#ffffff' },
  { index: 15, minMinutes: 75, maxMinutes: 80, label: '75 – 80 min', color: '#3b404a', textColor: '#ffffff' },
  { index: 16, minMinutes: 80, maxMinutes: 85, label: '80 – 85 min', color: '#282c34', textColor: '#ffffff' },
  { index: 17, minMinutes: 85, maxMinutes: 90, label: '85 – 90 min', color: '#151820', textColor: '#ffffff' },
];

/** Tailwind pozadinske klase za uzorke boja (bez inline stilova) */
export const BAND_SWATCH_CLASSES: Record<number, string> = {
  0: 'bg-[#083d77]',
  1: 'bg-[#1d70b8]',
  2: 'bg-[#5ab4f0]',
  3: 'bg-[#157f3d]',
  4: 'bg-[#3eb34f]',
  5: 'bg-[#a4e070]',
  6: 'bg-[#fef05a]',
  7: 'bg-[#f7c91c]',
  8: 'bg-[#e5a608]',
  9: 'bg-[#f0645a]',
  10: 'bg-[#d7191c]',
  11: 'bg-[#8f0a2c]',
  12: 'bg-[#7b8290]',
  13: 'bg-[#646b78]',
  14: 'bg-[#4f5561]',
  15: 'bg-[#3b404a]',
  16: 'bg-[#282c34]',
  17: 'bg-[#151820]',
};

/** Vraća aktivne 5-minutne pojaseve do zadanog maksimalnog vremena */
export function getActiveBands(maxMinutes: number): TravelBand[] {
  return ALL_TRAVEL_BANDS.filter((band) => band.minMinutes < maxMinutes);
}

/** Određuje 5-minutni pojas za zadano vrijeme putovanja u minutama */
export function getBandForMinutes(minutes: number, maxMinutes: number): TravelBand | null {
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > maxMinutes) {
    return null;
  }
  const active = getActiveBands(maxMinutes);
  if (active.length === 0) return null;
  if (minutes === 0) return active[0];
  const idx = Math.min(Math.ceil(minutes / 5) - 1, active.length - 1);
  return active[Math.max(0, idx)] ?? null;
}

/** Nazivi načina prijevoza na hrvatskom jeziku */
export const MODE_LABELS: Record<BuiltinTransportMode, string> = {
  walk: 'Pješak',
  bike: 'Bicikl',
  bajs: 'Bajs',
  tram: 'Tramvaj',
  bus: 'Autobus',
  rail: 'Vlak',
  car: 'Auto',
};

/** Kratki opisi u izborniku načina prijevoza (bez prikaza brzina) */
export const MODE_HINTS: Record<BuiltinTransportMode, string> = {
  walk: 'Pješice',
  bike: 'Osobni',
  bajs: 'Javni',
  tram: 'ZET',
  bus: 'ZET',
  rail: 'HŽPP',
  car: 'Cesta',
};

/** Boja sustava javnih bicikala Bajs na karti (odvojena od tramvaja, autobusa, vlaka i izohrona) */
export const BAJS_COLOR = '#6D28D9';

/** Boje koridora na karti kada je uključen prikaz javnog prijevoza */
export const TRANSIT_LINE_COLORS: Record<'tram' | 'bus' | 'rail', string> = {
  tram: '#0B57D0',
  bus: '#0D7A5F',
  rail: '#B45309',
};

/** Boje aktivne rute putovanja na karti po načinu prijevoza */
export const ROUTE_MODE_COLORS: Record<BuiltinTransportMode, string> = {
  walk: '#1e293b',
  bike: '#0891b2',
  bajs: '#6D28D9',
  tram: '#0B57D0',
  bus: '#0D7A5F',
  rail: '#B45309',
  car: '#0B57D0',
};

/** Pune Tailwind klase za oznake broja linije izravno na aktivnoj ruti (bez inline stilova) */
export const ROUTE_BADGE_SOLID_CLASSES: Record<BuiltinTransportMode, string> = {
  walk: 'bg-slate-800 text-white',
  bike: 'bg-[#0891b2] text-white',
  bajs: 'bg-[#6D28D9] text-white',
  tram: 'bg-[#0B57D0] text-white',
  bus: 'bg-[#0D7A5F] text-white',
  rail: 'bg-[#B45309] text-white',
  car: 'bg-[#0B57D0] text-white',
};

/** Tailwind klase obruba ključnih točaka rute na karti (bez inline stilova) */
export const ROUTE_WAYPOINT_BORDER_CLASSES: Record<BuiltinTransportMode, string> = {
  walk: 'border-slate-800',
  bike: 'border-[#0891b2]',
  bajs: 'border-[#6D28D9]',
  tram: 'border-[#0B57D0]',
  bus: 'border-[#0D7A5F]',
  rail: 'border-[#B45309]',
  car: 'border-[#0B57D0]',
};

/** Tailwind klase za točkice modova javnog/dijeljenog prijevoza (bez inline stilova) */
export const TRANSIT_DOT_CLASSES: Record<'tram' | 'bus' | 'rail' | 'bajs', string> = {
  tram: 'bg-[#0B57D0]',
  bus: 'bg-[#0D7A5F]',
  rail: 'bg-[#B45309]',
  bajs: 'bg-[#6D28D9]',
};

/** Tailwind klase za kompaktne oznake broja linije ili moda u filtru i skočnom prozoru */
export const TRANSIT_BADGE_CLASSES: Record<'tram' | 'bus' | 'rail' | 'bajs', string> = {
  tram: 'bg-[#0B57D0]/12 text-[#0B57D0] dark:bg-blue-500/20 dark:text-blue-300',
  bus: 'bg-[#0D7A5F]/12 text-[#0D7A5F] dark:bg-emerald-500/20 dark:text-emerald-300',
  rail: 'bg-[#B45309]/12 text-[#B45309] dark:bg-amber-500/20 dark:text-amber-300',
  bajs: 'bg-[#6D28D9]/12 text-[#6D28D9] dark:bg-violet-500/20 dark:text-violet-300',
};

/** Pretvara string "HH:MM" u broj minuta od ponoći */
export function parseTimeToMinutes(hhmm: string): number {
  const parts = hhmm.split(':');
  const h = Number.parseInt(parts[0] ?? '8', 10);
  const m = Number.parseInt(parts[1] ?? '0', 10);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 480;
  return Math.max(0, Math.min(23, h)) * 60 + Math.max(0, Math.min(59, m));
}

export interface TrafficRegimeInfo {
  label: string;
  isPeak: boolean;
  isNight: boolean;
  /** Faktor usporavanja osobnih vozila (1.0 = slobodan tok, < 1.0 = zagušenje) */
  carSpeedFactor: number;
  /** Faktor dodatnog kašnjenja na savskim mostovima */
  bridgeDelayFactor: number;
  /** Faktor usporavanja tramvaja/autobusa u mješovitom prometu */
  transitSpeedFactor: number;
}

/** Određuje prometni režim (vršni sat, izvanvršno, noćni) i faktore zagušenja za Zagreb */
export function getTrafficRegimeInfo(departureMinutes: number, regime: DayRegime): TrafficRegimeInfo {
  const m = ((departureMinutes % 1440) + 1440) % 1440;
  const hour = m / 60;

  if (hour >= 23.5 || hour < 4.5) {
    return {
      label: `Noćni režim · ${regime}`,
      isPeak: false,
      isNight: true,
      carSpeedFactor: 1.0,
      bridgeDelayFactor: 0.3,
      transitSpeedFactor: 1.08,
    };
  }

  if (regime === 'WE') {
    if (hour >= 10 && hour <= 19) {
      return {
        label: 'Dnevni režim · WE',
        isPeak: false,
        isNight: false,
        carSpeedFactor: 0.88,
        bridgeDelayFactor: 0.8,
        transitSpeedFactor: 1.0,
      };
    }
    return {
      label: 'Mirni režim · WE',
      isPeak: false,
      isNight: false,
      carSpeedFactor: 0.96,
      bridgeDelayFactor: 0.5,
      transitSpeedFactor: 1.04,
    };
  }

  // Radni dan (WD)
  if (hour >= 7.0 && hour <= 9.25) {
    return {
      label: 'Jutarnji vršni sat · WD',
      isPeak: true,
      isNight: false,
      carSpeedFactor: 0.62,
      bridgeDelayFactor: 2.2,
      transitSpeedFactor: 0.9,
    };
  }
  if (hour >= 15.0 && hour <= 17.75) {
    return {
      label: 'Popodnevni vršni sat · WD',
      isPeak: true,
      isNight: false,
      carSpeedFactor: 0.58,
      bridgeDelayFactor: 2.4,
      transitSpeedFactor: 0.88,
    };
  }
  if ((hour >= 9.25 && hour < 15.0) || (hour > 17.75 && hour <= 20.5)) {
    return {
      label: 'Izvanvršno razdoblje · WD',
      isPeak: false,
      isNight: false,
      carSpeedFactor: 0.82,
      bridgeDelayFactor: 1.0,
      transitSpeedFactor: 0.95,
    };
  }

  return {
    label: 'Rani / večernji režim · WD',
    isPeak: false,
    isNight: false,
    carSpeedFactor: 0.94,
    bridgeDelayFactor: 0.6,
    transitSpeedFactor: 1.03,
  };
}

/** Formatira minute na hrvatski decimalni zarez (npr. 14,2 min) */
export function formatMinutesHr(minutes: number): string {
  if (!Number.isFinite(minutes)) return 'Nedostupno';
  return `${minutes.toFixed(1).replace('.', ',')} min`;
}

/** Formatira prijeđeni put na hrvatski zapis (< 1 km u metrima, 1–10 km na 2 decimale, >= 10 km na 1 decimalu) */
export function formatDistanceHr(distanceKm: number): string {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return 'Nedostupno';
  if (distanceKm < 1) {
    return `${Math.round(distanceKm * 1000)} m`;
  }
  if (distanceKm < 10) {
    return `${distanceKm.toFixed(2).replace('.', ',')} km`;
  }
  return `${distanceKm.toFixed(1).replace('.', ',')} km`;
}

/** Izračunava prosječnu brzinu putovanja (km/h) iz prijeđene udaljenosti (km) i stvarnog vremena (min) */
export function computeAverageSpeedKmh(
  travelDistanceKm: number | undefined,
  travelMinutes: number | undefined
): number | null {
  if (
    travelDistanceKm === undefined ||
    travelMinutes === undefined ||
    !Number.isFinite(travelDistanceKm) ||
    !Number.isFinite(travelMinutes) ||
    travelDistanceKm < 0 ||
    travelMinutes <= 0
  ) {
    return null;
  }
  const speedKmh = (travelDistanceKm / travelMinutes) * 60;
  return Number.isFinite(speedKmh) ? speedKmh : null;
}

/** Formatira prosječnu brzinu putovanja na hrvatski zapis (npr. 18,4 km/h) */
export function formatAverageSpeedHr(speedKmh: number): string {
  if (!Number.isFinite(speedKmh) || speedKmh < 0) return 'Nedostupno';
  return `${speedKmh.toFixed(1).replace('.', ',')} km/h`;
}

/** Formatira relativno produljenje puta u odnosu na zračnu udaljenost (npr. +20,1%, +44%) */
export function formatDetourPercentHr(
  travelDistanceKm: number,
  directDistanceKm: number,
  limitPercent = 20
): string {
  if (!Number.isFinite(travelDistanceKm) || !Number.isFinite(directDistanceKm) || directDistanceKm <= 1e-6) {
    return '+0%';
  }
  const pct = (travelDistanceKm / directDistanceKm - 1) * 100;
  if (pct <= 0.05) return '+0%';
  if (pct > limitPercent && pct < limitPercent + 1) {
    return `+${pct.toFixed(1).replace('.', ',')}%`;
  }
  return `+${Math.round(pct)}%`;
}

/** Formatira površinu u km² na hrvatski zapis */
export function formatAreaHr(areaKm2: number): string {
  if (!Number.isFinite(areaKm2) || areaKm2 <= 0) return '0,0 km²';
  if (areaKm2 < 10) return `${areaKm2.toFixed(2).replace('.', ',')} km²`;
  return `${areaKm2.toFixed(1).replace('.', ',')} km²`;
}

/** Formatira koordinate u čitljiv oblik (npr. 45.8130° N, 15.9772° E) */
export function formatCoords(lat: number, lng: number): string {
  return `${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E`;
}

/** Formatira UNIX timestamp (sekunde) u kratki hrvatski datum i vrijeme (Europe/Zagreb) */
export function formatUnixTimeHr(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) return '';
  try {
    return new Intl.DateTimeFormat('hr-HR', {
      timeZone: 'Europe/Zagreb',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(unixSeconds * 1000));
  } catch {
    return new Date(unixSeconds * 1000).toISOString().slice(0, 16).replace('T', ' ');
  }
}
