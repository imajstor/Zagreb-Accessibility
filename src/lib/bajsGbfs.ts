import type { BajsDataset, BajsStation } from './types';

/** Službene GBFS v2 datoteke za BAJS Zagreb (operator: Sustav javnih bicikala d.o.o.) */
export const BAJS_GBFS_BASE_URL = 'https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_hd/hr/';
export const BAJS_SYSTEM_INFO_URL = `${BAJS_GBFS_BASE_URL}system_information.json`;
export const BAJS_STATION_INFO_URL = `${BAJS_GBFS_BASE_URL}station_information.json`;
export const BAJS_STATION_STATUS_URL = `${BAJS_GBFS_BASE_URL}station_status.json`;

/** Prosječno vrijeme otključavanja/preuzimanja i zaključavanja/vraćanja Bajs bicikla (min) */
export const BAJS_UNLOCK_MIN = 1.0;
export const BAJS_DOCK_MIN = 0.5;

/** Obvezna napomena o operativnoj prirodi GBFS stanja */
export const BAJS_SNAPSHOT_DISCLAIMER =
  'Stanje je operativni presjek, ne službena evidencija dovršenih vožnji.';

const PRESERVED_ACRONYMS = new Set([
  'HNK',
  'MSU',
  'KBC',
  'KB',
  'ZET',
  'HŽ',
  'HZ',
  'FER',
  'PMF',
  'FSB',
  'SC',
  'HRT',
  'INA',
  'MUP',
  'DZ',
  'OŠ',
  'NSK',
  'TC',
  'AK',
  'GK',
  'II',
  'III',
  'IV',
  'I.',
  'II.',
  'III.',
  'IV.',
  'V.',
  'VI.',
  'VII.',
  'VIII.',
  'IX.',
  'X.',
  'XI.',
  'XII.',
  'XIII.',
  'XIV.',
  'XV.',
  'XVI.',
  'XVII.',
]);

const LOWERCASE_WORDS = new Set([
  'ul.',
  'c.',
  'dr.',
  'sv.',
  'b.b.',
  'i',
  'u',
  'na',
  'od',
  'do',
  'za',
  'kod',
  'pri',
  'pod',
  'nad',
  'kraj',
  's',
  'sa',
]);

function capFirstHr(word: string): string {
  if (!word) return word;
  const first = word.charAt(0).toLocaleUpperCase('hr-HR');
  return first + word.slice(1);
}

/** Pretvara nazive stanica iz GBFS-a (često PISANE VELIKIM SLOVIMA) u čitljiv hrvatski oblik */
export function formatBajsStationName(raw: string): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (!collapsed) return 'Bajs stanica';

  const letters = collapsed.replace(/[^A-Za-zČĆŽŠĐčćžšđ]/g, '');
  const upperLetters = collapsed.replace(/[^A-ZČĆŽŠĐ]/g, '');
  const isMostlyUpper = letters.length >= 4 && upperLetters.length / letters.length > 0.78;
  if (!isMostlyUpper) return collapsed;

  const tokens = collapsed.split(' ');
  return tokens
    .map((token, idx) => {
      if (token === '-' || token === '–' || token === '/') return token;
      const upper = token.toLocaleUpperCase('hr-HR');
      if (PRESERVED_ACRONYMS.has(upper)) return upper;

      const lower = token.toLocaleLowerCase('hr-HR');
      const afterSep = idx > 0 && (tokens[idx - 1] === '-' || tokens[idx - 1] === '–' || tokens[idx - 1] === '/');
      if (idx > 0 && !afterSep && LOWERCASE_WORDS.has(lower)) {
        return lower;
      }

      if (lower.includes('-')) {
        return lower.split('-').map((part) => capFirstHr(part)).join('-');
      }
      if (lower.includes('/')) {
        return lower.split('/').map((part) => capFirstHr(part)).join('/');
      }
      return capFirstHr(lower);
    })
    .join(' ');
}

function clampString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function safeHttpUrl(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 300) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function toNonNegInt(val: unknown, fallback = 0): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(0, Math.round(val));
}

function toBool(val: unknown, fallback = true): boolean {
  if (typeof val === 'boolean') return val;
  if (val === 1 || val === '1' || val === 'true') return true;
  if (val === 0 || val === '0' || val === 'false') return false;
  return fallback;
}

/** Validira i spaja GBFS system_information, station_information i station_status u siguran BajsDataset */
export function normalizeBajsGbfsPayload(
  systemInfoRaw: unknown,
  stationInfoRaw: unknown,
  stationStatusRaw: unknown,
  fetchedAtMs = Date.now()
): BajsDataset {
  const sysEnvelope = (systemInfoRaw && typeof systemInfoRaw === 'object'
    ? systemInfoRaw
    : {}) as Record<string, unknown>;
  const sysData = (sysEnvelope.data && typeof sysEnvelope.data === 'object'
    ? sysEnvelope.data
    : {}) as Record<string, unknown>;

  const infoEnvelope = (stationInfoRaw && typeof stationInfoRaw === 'object'
    ? stationInfoRaw
    : {}) as Record<string, unknown>;
  const infoData = (infoEnvelope.data && typeof infoEnvelope.data === 'object'
    ? infoEnvelope.data
    : {}) as Record<string, unknown>;

  const statusEnvelope = (stationStatusRaw && typeof stationStatusRaw === 'object'
    ? stationStatusRaw
    : {}) as Record<string, unknown>;
  const statusData = (statusEnvelope.data && typeof statusEnvelope.data === 'object'
    ? statusEnvelope.data
    : {}) as Record<string, unknown>;

  const rawInfoList = Array.isArray(infoData.stations) ? infoData.stations : [];
  const rawStatusList = Array.isArray(statusData.stations) ? statusData.stations : [];

  const statusById = new Map<string, Record<string, unknown>>();
  for (const item of rawStatusList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = clampString(rec.station_id, 64);
    if (id) statusById.set(id, rec);
  }

  const stations: BajsStation[] = [];
  const seenIds = new Set<string>();
  for (const item of rawInfoList) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = clampString(rec.station_id, 64);
    if (!id || seenIds.has(id)) continue;

    const lat = typeof rec.lat === 'number' ? rec.lat : Number.parseFloat(String(rec.lat ?? ''));
    const lng = typeof rec.lon === 'number' ? rec.lon : Number.parseFloat(String(rec.lon ?? ''));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat < 45.0 || lat > 46.5 || lng < 15.0 || lng > 17.0) continue;

    const st = statusById.get(id);
    const capacity = toNonNegInt(rec.capacity, 0);
    const numBikesAvailable = st ? toNonNegInt(st.num_bikes_available, 0) : 0;
    const numDocksAvailable = st ? toNonNegInt(st.num_docks_available, 0) : 0;
    const isInstalled = st ? toBool(st.is_installed, true) : true;
    const isRenting = st ? toBool(st.is_renting, true) : true;
    const isReturning = st ? toBool(st.is_returning, true) : true;
    const lastReported =
      st && typeof st.last_reported === 'number' && Number.isFinite(st.last_reported)
        ? Math.round(st.last_reported)
        : undefined;

    seenIds.add(id);
    stations.push({
      id,
      shortName: clampString(rec.short_name, 32) || undefined,
      name: formatBajsStationName(clampString(rec.name, 140)),
      lat,
      lng,
      capacity,
      numBikesAvailable,
      numDocksAvailable,
      isInstalled,
      isRenting,
      isReturning,
      isVirtual: toBool(rec.is_virtual_station, false),
      lastReported,
    });
  }

  stations.sort((a, b) => a.name.localeCompare(b.name, 'hr'));

  const lastUpdatedCandidates = [
    statusEnvelope.last_updated,
    infoEnvelope.last_updated,
    sysEnvelope.last_updated,
  ].filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const lastUpdated =
    lastUpdatedCandidates.length > 0
      ? Math.max(...lastUpdatedCandidates)
      : Math.floor(fetchedAtMs / 1000);

  const rawTtl =
    typeof statusEnvelope.ttl === 'number' && Number.isFinite(statusEnvelope.ttl)
      ? statusEnvelope.ttl
      : 60;
  const ttl = Math.max(60, Math.min(300, Math.round(rawTtl)));

  return {
    systemId: clampString(sysData.system_id, 64) || 'nextbike_hd',
    name: clampString(sysData.name, 100) || 'BAJS Zagreb',
    operator: clampString(sysData.operator, 160) || 'Sustav javnih bicikala d.o.o.',
    url: safeHttpUrl(sysData.url),
    licenseId: clampString(sysData.license_id, 40) || undefined,
    lastUpdated: Math.round(lastUpdated),
    ttl,
    fetchedAt: fetchedAtMs,
    stations,
  };
}

/** Provjerava može li se na stanici preuzeti Bajs bicikl prema odabranom filtru */
export function canPickupBajs(station: BajsStation, requireBike: boolean): boolean {
  if (!station.isInstalled || !station.isRenting) return false;
  return requireBike ? station.numBikesAvailable > 0 : true;
}

/** Provjerava može li se na stanici vratiti Bajs bicikl (Nextbike pametne brave omogućuju povrat kad je isReturning=true) */
export function canDropoffBajs(station: BajsStation, requireDock: boolean): boolean {
  if (!station.isInstalled || !station.isReturning) return false;
  return requireDock ? station.numDocksAvailable > 0 : true;
}

/** Vraća sažete brojke raspoloživosti iz BajsDataset presjeka */
export function summarizeBajsDataset(dataset: BajsDataset | null): {
  stationCount: number;
  stationsWithBikes: number;
  stationsWithDocks: number;
  totalBikes: number;
  totalDocks: number;
} {
  if (!dataset) {
    return {
      stationCount: 0,
      stationsWithBikes: 0,
      stationsWithDocks: 0,
      totalBikes: 0,
      totalDocks: 0,
    };
  }
  let stationsWithBikes = 0;
  let stationsWithDocks = 0;
  let totalBikes = 0;
  let totalDocks = 0;
  for (const s of dataset.stations) {
    if (!s.isInstalled) continue;
    if (s.isRenting && s.numBikesAvailable > 0) stationsWithBikes++;
    if (s.isReturning && s.numDocksAvailable > 0) stationsWithDocks++;
    totalBikes += s.numBikesAvailable;
    totalDocks += s.numDocksAvailable;
  }
  return {
    stationCount: dataset.stations.length,
    stationsWithBikes,
    stationsWithDocks,
    totalBikes,
    totalDocks,
  };
}
