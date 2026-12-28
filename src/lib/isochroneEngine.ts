import { area, featureCollection, isobands, pointGrid, polygon } from '@turf/turf';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import {
  ALL_TRAVEL_BANDS,
  MODE_LABELS,
  formatMinutesHr,
  getActiveBands,
  getBandForMinutes,
  getTrafficRegimeInfo,
} from './bands';
import {
  canDropoffBajs,
  canPickupBajs,
} from './bajsGbfs';
import {
  getModeLabel,
  isAnyTransitMode,
  isCustomTransitMode,
} from './customGtfs';
import { edgeShapeKey, expandStopSequenceWithShapes, polylineLengthKm } from './routeHelpers';
import {
  DEFAULT_ROUTING_CONFIG,
  formatTimeWindowRangeLabel,
  getBajsUnlockAndDockMin,
  getDepartureSamplesForWindow,
  getMaxWalkLimitMetersForMode,
  normalizeRoutingConfig,
} from './routingConfig';
import {
  BAJS_TRANSIT_MAX_LINK_KM,
  DEFAULT_DISTANCE_WEIGHT_MIN_PER_KM,
  formatSpeedHr,
} from './travelSettings';
import type {
  AccessibilityContext,
  BajsDataset,
  BajsDropoffReach,
  BajsLeg,
  BajsStation,
  BandAreaStat,
  CustomGtfsSystemMeta,
  DayRegime,
  GtfsDataset,
  GtfsEdge,
  GtfsStop,
  HexGridLookup,
  IsochroneFeatureProps,
  IsochroneResult,
  LatLng,
  ModeBreakdown,
  PointEstimate,
  RouteGeometry,
  RouteSegment,
  RouteStop,
  RouteWaypoint,
  RoutingConfig,
  SelectedRoutesByMode,
  SharedTransitMode,
  StopReach,
  TimeWindowPreset,
  TrafficAnchor,
  TransitBajsEgressReach,
  TransitLeg,
  TransitMode,
  TransitModeSummary,
  TransportMode,
  TravelStep,
  VisualizationStyle,
} from './types';
import {
  BIKE_DETOUR_FACTOR,
  LOCAL_CAR_DETOUR_FACTOR,
  LOCAL_CAR_SPEED_KMH,
  SAVA_BRIDGES,
  WALK_DETOUR_FACTOR,
  ZAGREB_ROAD_ADJ,
  ZAGREB_ROAD_NODES,
  ZAGREB_ROAD_NODES_BY_ID,
  computeNetworkDistanceKm,
  computeSurfacePath,
  computeSurfaceTravelDistanceKm,
  getSavaLatAtLng,
  getSavaSide,
  getTerrainPenalty,
  haversineKm,
} from './zagrebGeography';

/** Fiksni opisani radijus (duljina stranice) pravilnog heksagona u metrima i kilometrima */
export const HEX_RADIUS_METERS = 200;
export const HEX_RADIUS_KM = HEX_RADIUS_METERS / 1000;

/** Zadano i najveće dopušteno ograničenje broja presjedanja u javnom prijevozu */
export const DEFAULT_MAX_TRANSFERS = DEFAULT_ROUTING_CONFIG.maxTransfers;
export const MAX_TRANSFERS_LIMIT = 5;

/** Određuje stvarni maksimalan broj presjedanja uz povratnu kompatibilnost za allowTransfers */
export function resolveEffectiveMaxTransfers(
  maxTransfers?: number,
  allowTransfers?: boolean
): number {
  if (allowTransfers === false) return 0;
  if (typeof maxTransfers === 'number' && Number.isFinite(maxTransfers)) {
    return Math.max(0, Math.min(MAX_TRANSFERS_LIMIT, Math.round(maxTransfers)));
  }
  return DEFAULT_MAX_TRANSFERS;
}

/** Raspon dopuštenog postotka odstupanja duljine putovanja od zračne udaljenosti (0–100%) */
export const MIN_MAX_DETOUR_PERCENT = 0;
export const MAX_MAX_DETOUR_PERCENT = 100;

/** Zadani najveći dopušteni omjer prijeđenog puta i zračne udaljenosti pri uključivanju ograničenja (+20%) */
export const DEFAULT_MAX_DETOUR_RATIO = 1.2;

/** Pretvara postotak odstupanja (0–100) u omjer (1.0–2.0) */
export function detourPercentToRatio(percent: number): number {
  const clamped = Math.max(
    MIN_MAX_DETOUR_PERCENT,
    Math.min(MAX_MAX_DETOUR_PERCENT, Math.round(Number.isFinite(percent) ? percent : 20))
  );
  return 1 + clamped / 100;
}

/** Određuje stvarno ograničenje obilaska (undefined/null/neispravno -> null, tj. sva putovanja) */
export function resolveEffectiveMaxDetourRatio(maxDetourRatio?: number | null): number | null {
  if (maxDetourRatio === null || maxDetourRatio === undefined) return null;
  if (typeof maxDetourRatio === 'number' && Number.isFinite(maxDetourRatio) && maxDetourRatio >= 1) {
    return maxDetourRatio;
  }
  return null;
}

/** Provjerava je li prijeđeni put unutar dopuštenog obilaska (zaokruženo na 0,1 postotnog boda) */
export function isWithinDetourLimit(
  travelDistanceKm: number,
  directDistanceKm: number,
  maxDetourRatio: number | null = null
): boolean {
  if (maxDetourRatio === null) return true;
  if (!Number.isFinite(travelDistanceKm) || !Number.isFinite(directDistanceKm)) return false;
  if (directDistanceKm <= 1e-6) return true;
  const actualPct = (travelDistanceKm / directDistanceKm - 1) * 100;
  const limitPct = (maxDetourRatio - 1) * 100;
  return Math.round(actualPct * 10) <= Math.round(limitPct * 10);
}

const KM_PER_DEG_LAT = 111.32;
const SQRT3 = Math.sqrt(3);
const HEX_DX_FACTOR = 1.5;
const HEX_COS60 = [1, 0.5, -0.5, -1, -0.5, 0.5];
const HEX_SIN60 = [0, SQRT3 / 2, SQRT3 / 2, 0, -SQRT3 / 2, -SQRT3 / 2];

const WALK_BRIDGES = SAVA_BRIDGES.filter((b) => b.allowsWalkBike);
const CAR_BRIDGES = SAVA_BRIDGES.filter((b) => b.allowsCar);

/** Maksimalan broj različitih kombinacija linija/stanica prikazanih za isti način prijevoza */
export const MAX_VARIANTS_PER_MODE = 3;
/** Maksimalan broj različitih nizova linija pohranjenih po stajalištu za pretragu alternativa */
const MAX_ALT_CHAINS_PER_STOP = 4;

interface CachedTransitReach {
  reach: Record<string, StopReach>;
  alts: Record<string, StopReach[]>;
}

/** Lijena predmemorija pojedinačnih i čisto pješačkih modova javnog prijevoza po kontekstu (samo pri kliku) */
const singleModeReachCache = new WeakMap<
  AccessibilityContext,
  Partial<Record<TransitMode, CachedTransitReach>>
>();
const walkOnlyTransitReachCache = new WeakMap<AccessibilityContext, CachedTransitReach>();
const gtfsEdgeDistCache = new WeakMap<GtfsDataset, Map<string, number>>();

/** Vraća duljinu (km) usmjerenog GTFS brida iz shapes.txt geometrije ili razmaka stajališta */
function getGtfsEdgeDistanceKm(
  dataset: GtfsDataset,
  routeId: string,
  fromStopId: string,
  toStopId: string
): number {
  let cache = gtfsEdgeDistCache.get(dataset);
  if (!cache) {
    cache = new Map<string, number>();
    gtfsEdgeDistCache.set(dataset, cache);
  }
  const key = edgeShapeKey(routeId, fromStopId, toStopId);
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const slice = dataset.edgeShapes?.[key];
  let dist = 0;
  if (slice && slice.length >= 2) {
    dist = polylineLengthKm(slice);
  } else {
    const from = dataset.stopsById[fromStopId];
    const to = dataset.stopsById[toStopId];
    if (from && to) dist = haversineKm(from.lat, from.lng, to.lat, to.lng);
  }
  cache.set(key, dist);
  return dist;
}

/** Jednostavna i brza binarna min-gomila za Dijkstrin algoritam */
class MinHeap<T> {
  private items: Array<{ key: number; value: T }> = [];

  get size(): number {
    return this.items.length;
  }

  push(key: number, value: T): void {
    const node = { key, value };
    this.items.push(node);
    this.bubbleUp(this.items.length - 1);
  }

  pop(): T | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0].value;
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      this.bubbleDown(0);
    }
    return top;
  }

  private bubbleUp(idx: number): void {
    let i = idx;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.items[i].key >= this.items[parent].key) break;
      const tmp = this.items[i];
      this.items[i] = this.items[parent];
      this.items[parent] = tmp;
      i = parent;
    }
  }

  private bubbleDown(idx: number): void {
    let i = idx;
    const n = this.items.length;
    while (true) {
      const left = i * 2 + 1;
      const right = left + 1;
      let smallest = i;
      if (left < n && this.items[left].key < this.items[smallest].key) smallest = left;
      if (right < n && this.items[right].key < this.items[smallest].key) smallest = right;
      if (smallest === i) break;
      const tmp = this.items[i];
      this.items[i] = this.items[smallest];
      this.items[smallest] = tmp;
      i = smallest;
    }
  }
}

/** Binarna pretraga prvog polaska >= targetMin u sortiranom nizu minuta od ponoći */
function findNextDepartureWait(departures: number[], arrivalClockMin: number): number {
  if (departures.length === 0) return Infinity;
  const modMin = ((arrivalClockMin % 1440) + 1440) % 1440;
  let lo = 0;
  let hi = departures.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (departures[mid] < modMin) lo = mid + 1;
    else hi = mid;
  }
  if (lo < departures.length) {
    return departures[lo] - modMin;
  }
  return 1440 - modMin + departures[0];
}

function simpleHash(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

/** Računa vrijeme čekanja na ukrcaj za pojedini GTFS segment */
function computeEdgeWaitMinutes(
  edge: GtfsEdge,
  arrivalClockMin: number,
  regime: DayRegime
): number {
  // Stvarni učitani GTFS vozni red
  if (edge.departuresWd || edge.departuresWe) {
    const list = regime === 'WE' ? edge.departuresWe ?? edge.departuresWd : edge.departuresWd ?? edge.departuresWe;
    if (!list || list.length === 0) return Infinity;
    return findNextDepartureWait(list, arrivalClockMin);
  }

  // Ugrađeni sintetički GTFS temeljen na intervalu slijeđenja (headway)
  const info = getTrafficRegimeInfo(arrivalClockMin, regime);
  if (info.isNight && !edge.isNight) return Infinity;
  if (!info.isNight && edge.isNight) return Infinity;

  const headway =
    regime === 'WE'
      ? edge.headwayWeekendMin ?? 18
      : info.isPeak
      ? edge.headwayPeakMin ?? 10
      : edge.headwayOffPeakMin ?? 14;

  // Determinističko realno čekanje (~0.45 * headway) blago ovisno o točnoj minuti polaska
  const phase = (Math.floor(arrivalClockMin) + simpleHash(edge.routeId)) % headway;
  return Math.max(0.8, 0.3 * headway + 0.3 * (headway - phase));
}

interface StopIdNode {
  id: string;
  prev: StopIdNode | null;
}

interface TransitLegNode extends TransitLeg {
  distanceKm: number;
  transferBeforeKm: number;
  prev: TransitLegNode | null;
  stopTail: StopIdNode | null;
}

interface TransitQueueItem {
  stopId: string;
  routeId: string;
  arrivalMin: number;
  /** Generalizirani percipirani trošak (T_perc, min) korišten za optimizaciju */
  tPercMin: number;
  distanceKm: number;
  mode: TransitMode;
  routeShortName: string;
  boardStopName: string;
  accessWalkMin: number;
  accessWalkKm: number;
  accessBajs?: BajsLeg;
  waitMin: number;
  transferWalkMin: number;
  transferWalkKm: number;
  /** Pješačko vrijeme presjedanja koje čeka ukrcaj na iduću liniju */
  pendingTransferMin: number;
  /** Duljina pješačenja pri presjedanju koje čeka ukrcaj na iduću liniju (km) */
  pendingTransferKm: number;
  transfers: number;
  leg: TransitLegNode | null;
}

export interface TransitReachOptions {
  selectedRoutesByMode?: SelectedRoutesByMode;
  allowTransfers?: boolean;
  maxTransfers?: number;
  bajsStations?: BajsStation[];
  bajsRequireBike?: boolean;
  bajsRequireDock?: boolean;
  /** Brzina pješačenja (km/h); zadano iz routingConfig */
  walkSpeedKmh?: number;
  /** Brzina bicikla / Bajsa (km/h); zadano iz routingConfig */
  bikeSpeedKmh?: number;
  /** Prethodno izračunata veza Bajs stanica -> strogo najbliža JPP stanica (≤ 300 m) */
  nearestStopByBajsId?: Map<string, NearestStopLink>;
  /** Maksimalna udaljenost za vezu Bajs stanice i najbliže JPP stanice (km); zadano 0,3 */
  bajsMaxLinkKm?: number;
  /** Težina udaljenosti u funkciji troška (zadržano zbog kompatibilnosti) */
  distanceWeightMinPerKm?: number;
  /** Centralizirani parametri modela generaliziranog troška (T_perc) */
  routingConfig?: RoutingConfig;
  /** Smije li se koristiti Bajs + JGP pristup s obzirom na prag udaljenosti */
  allowBajsJgpCombo?: boolean;
  /** Opcionalni spremnik za dodatne alternativne nizove linija po dosegnutom stajalištu */
  outAlts?: Record<string, StopReach[]>;
}

/** Veza jedne Bajs stanice na njezinu strogo najbližu stanicu javnog prijevoza */
export interface NearestStopLink {
  stop: GtfsStop;
  distanceKm: number;
}

/**
 * Za svaku Bajs stanicu pronalazi strogo najbližu aktivnu stanicu javnog prijevoza.
 * Poveznica postoji isključivo ako je udaljenost ≤ maxLinkKm (zadano 300 m).
 */
export function buildNearestTransitStopByBajsStation(
  stations: BajsStation[],
  stops: GtfsStop[],
  maxLinkKm = BAJS_TRANSIT_MAX_LINK_KM,
  isStopAllowed?: (stopId: string) => boolean
): Map<string, NearestStopLink> {
  const result = new Map<string, NearestStopLink>();
  if (stations.length === 0 || stops.length === 0 || maxLinkKm <= 0) return result;
  const maxDLat = maxLinkKm / KM_PER_DEG_LAT;
  const maxDLng = maxLinkKm / 76.0;

  for (const station of stations) {
    let bestStop: GtfsStop | null = null;
    let bestDistKm = maxLinkKm + 1e-9;
    for (const stop of stops) {
      if (Math.abs(stop.lat - station.lat) > maxDLat) continue;
      if (Math.abs(stop.lng - station.lng) > maxDLng) continue;
      if (isStopAllowed && !isStopAllowed(stop.id)) continue;
      const dKm = haversineKm(station.lat, station.lng, stop.lat, stop.lng);
      if (dKm <= maxLinkKm && dKm < bestDistKm) {
        bestDistKm = dKm;
        bestStop = stop;
      }
    }
    if (bestStop) {
      result.set(station.id, { stop: bestStop, distanceKm: bestDistKm });
    }
  }
  return result;
}

function resolveDistanceWeight(weight?: number): number {
  return typeof weight === 'number' && Number.isFinite(weight) && weight >= 0
    ? weight
    : DEFAULT_DISTANCE_WEIGHT_MIN_PER_KM;
}

/** Spaja explicitni routingConfig s eventualnim pojedinačnim parametrima za punu kompatibilnost */
function resolveRoutingConfig(
  routingConfig?: RoutingConfig,
  overrides?: {
    walkSpeedKmh?: number;
    bikeSpeedKmh?: number;
    maxTransfers?: number;
    allowTransfers?: boolean;
  }
): RoutingConfig {
  const base = routingConfig
    ? normalizeRoutingConfig(routingConfig)
    : { ...DEFAULT_ROUTING_CONFIG };
  if (!routingConfig) {
    if (
      typeof overrides?.walkSpeedKmh === 'number' &&
      Number.isFinite(overrides.walkSpeedKmh) &&
      overrides.walkSpeedKmh > 0
    ) {
      base.walkSpeedKmh = overrides.walkSpeedKmh;
    }
    if (
      typeof overrides?.bikeSpeedKmh === 'number' &&
      Number.isFinite(overrides.bikeSpeedKmh) &&
      overrides.bikeSpeedKmh > 0
    ) {
      base.bikeSpeedKmh = overrides.bikeSpeedKmh;
    }
  }
  if (overrides?.allowTransfers === false) {
    base.maxTransfers = 0;
  } else if (
    !routingConfig &&
    typeof overrides?.maxTransfers === 'number' &&
    Number.isFinite(overrides.maxTransfers)
  ) {
    base.maxTransfers = Math.max(0, Math.min(MAX_TRANSFERS_LIMIT, Math.round(overrides.maxTransfers)));
  }
  return base;
}

/** Vraća udaljenost (m) do najbližeg relevantnog JGP stajališta od polazišta */
export function computeNearestRelevantJgpStopDistM(
  origin: LatLng,
  dataset: GtfsDataset,
  isStopAllowed: (stopId: string) => boolean
): number {
  let bestKm = Infinity;
  for (const stop of dataset.stops) {
    if (!isStopAllowed(stop.id)) continue;
    const quickKm = haversineKm(origin.lat, origin.lng, stop.lat, stop.lng);
    if (quickKm >= bestKm) continue;
    bestKm = quickKm;
  }
  return Number.isFinite(bestKm) ? bestKm * 1000 : Infinity;
}

/** Određuje tvrdi limit pješačenja (m) do/od danog stajališta prema modu zadnje dionice */
function getStopEgressMaxWalkMeters(
  reach: StopReach,
  config: RoutingConfig
): number {
  const lastLeg = reach.legs && reach.legs.length > 0 ? reach.legs[reach.legs.length - 1] : null;
  const egressMode = lastLeg ? lastLeg.mode : reach.mode;
  return getMaxWalkLimitMetersForMode(egressMode, config);
}

/** Određuje tvrdi limit pješačenja (m) za pristup stajalištu prema dopuštenim izlaznim linijama */
function getStopAccessMaxWalkMeters(
  stopId: string,
  dataset: GtfsDataset,
  isEdgeAllowed: (edge: GtfsEdge) => boolean,
  config: RoutingConfig
): number {
  const edges = dataset.edgesByFromStop[stopId];
  if (!edges || edges.length === 0) return 0;
  let maxLimitM = 0;
  for (const edge of edges) {
    if (!isEdgeAllowed(edge)) continue;
    const lim = getMaxWalkLimitMetersForMode(edge.mode, config);
    if (lim > maxLimitM) maxLimitM = lim;
  }
  return maxLimitM;
}

/** Gradi čitljivi opis redoslijeda modova putovanja (npr. 'Pješačenje + Autobus + Tramvaj') */
function formatModeBreakdownLabel(
  parts: string[]
): string {
  const deduped: string[] = [];
  for (const p of parts) {
    if (p && deduped[deduped.length - 1] !== p) deduped.push(p);
  }
  return deduped.join(' + ');
}

/** Brzo sastavlja kompaktni ključ niza linija bez alokacije polja dionica (npr. '6>268') */
function buildLegChainKey(head: TransitLegNode | null): string {
  if (!head) return '';
  const parts: string[] = [];
  let cur: TransitLegNode | null = head;
  while (cur) {
    parts.push(`${cur.mode}:${cur.routeShortName}`);
    cur = cur.prev;
  }
  parts.reverse();
  return parts.join('>');
}

/** Stabilni ključ konkretne kombinacije linija i eventualnih Bajs stanica */
function buildReachComboKey(reach: StopReach, egressBajs?: BajsLeg): string {
  const parts: string[] = [];
  if (reach.accessBajs) {
    parts.push(`ba:${reach.accessBajs.pickupStationId}>${reach.accessBajs.dropoffStationId}`);
  }
  if (reach.legs && reach.legs.length > 0) {
    for (const l of reach.legs) {
      parts.push(`${l.mode}:${l.routeShortName}`);
    }
  } else {
    parts.push(`${reach.mode}:${reach.routeShortName}`);
  }
  if (egressBajs) {
    parts.push(`be:${egressBajs.pickupStationId}>${egressBajs.dropoffStationId}`);
  }
  return parts.join('|');
}

/** Kratka čitljiva oznaka konkretne varijante putovanja unutar istog načina */
function buildReachVariantLabel(reach: StopReach, egressBajs?: BajsLeg): string {
  const legs = reach.legs && reach.legs.length > 0 ? reach.legs : [];
  const hasBajs = Boolean(reach.accessBajs || egressBajs);
  if (!hasBajs && legs.length === 1) {
    return `linija ${legs[0].routeShortName}`;
  }
  const parts: string[] = [];
  if (reach.accessBajs) parts.push('Bajs');
  for (const l of legs) {
    parts.push(l.routeShortName);
  }
  if (parts.length === 0 && reach.routeShortName) {
    parts.push(reach.routeShortName);
  }
  if (egressBajs) parts.push('Bajs');
  return parts.join(' → ');
}

function buildRouteFilterSets(
  selectedRoutesByMode?: SelectedRoutesByMode
): Partial<Record<TransitMode, Set<string>>> | null {
  if (!selectedRoutesByMode) return null;
  let sets: Partial<Record<TransitMode, Set<string>>> | null = null;
  for (const mode of Object.keys(selectedRoutesByMode)) {
    if (!isAnyTransitMode(mode)) continue;
    const raw = selectedRoutesByMode[mode];
    if (!raw || raw.length === 0) continue;
    const cleaned = raw.map((s) => s.trim()).filter(Boolean);
    if (cleaned.length === 0) continue;
    if (!sets) sets = {};
    sets[mode] = new Set(cleaned);
  }
  return sets;
}

function materializeLegs(head: TransitLegNode | null): { legs: TransitLeg[]; usedModes: TransitMode[] } {
  const reversed: TransitLeg[] = [];
  let cur = head;
  while (cur) {
    const stopIds: string[] = [];
    let sn = cur.stopTail;
    while (sn) {
      stopIds.push(sn.id);
      sn = sn.prev;
    }
    stopIds.reverse();
    reversed.push({
      mode: cur.mode,
      routeId: cur.routeId,
      routeShortName: cur.routeShortName,
      fromStopName: cur.fromStopName,
      toStopName: cur.toStopName,
      rideMin: cur.rideMin,
      distanceKm: cur.distanceKm,
      waitMin: cur.waitMin,
      transferBeforeMin: cur.transferBeforeMin,
      transferBeforeKm: cur.transferBeforeKm,
      stopsCount: cur.stopsCount,
      stopIds,
    });
    cur = cur.prev;
  }
  reversed.reverse();
  const usedModes: TransitMode[] = [];
  const seen = new Set<TransitMode>();
  for (const leg of reversed) {
    if (!seen.has(leg.mode)) {
      seen.add(leg.mode);
      usedModes.push(leg.mode);
    }
  }
  return { legs: reversed, usedModes };
}

/** Maksimalno dopušteno pješačenje do/od stajališta (pri 4,5 km/h) u ovisnosti o ukupnom budžetu */
export function getMaxTransitWalkMinutes(maxMinutes: number): number {
  return Math.max(8, Math.min(30, maxMinutes * 0.78));
}

/** Maksimalno pješačenje do/od Bajs stanice kod samostalne vožnje i zadnje milje */
export function getMaxBajsWalkMinutes(maxMinutes: number): number {
  return Math.max(8, Math.min(18, maxMinutes * 0.6));
}

/** Maksimalno pješačenje između Bajs stanice i stajališta javnog prijevoza */
export function getMaxBajsTransitTransferWalkMinutes(maxMinutes: number): number {
  return Math.max(6, Math.min(12, getMaxTransitWalkMinutes(maxMinutes)));
}

/** Maksimalno trajanje jedne Bajs vožnje kao prve/zadnje milje uz javni prijevoz */
export function getMaxBajsTransitRideMinutes(maxMinutes: number): number {
  return Math.max(10, Math.min(30, maxMinutes * 0.6));
}

export interface BajsReachOptions {
  requireBike?: boolean;
  requireDock?: boolean;
  maxWalkToPickupMin?: number;
  maxRideMin?: number;
  walkSpeedKmh?: number;
  bikeSpeedKmh?: number;
  routingConfig?: RoutingConfig;
}

/**
 * Računa najpovoljniji dolazak prema T_perc (hod × walkFactor + otključavanje + vožnja + zaključavanje)
 * do svake prihvatljive odredišne Bajs stanice, uz povrat stvarnog vremena arrivalMin (T_real).
 */
export function computeBajsStandaloneReach(
  origin: LatLng,
  stations: BajsStation[],
  maxMinutes: number,
  options?: BajsReachOptions
): BajsDropoffReach[] {
  const cfg = resolveRoutingConfig(options?.routingConfig, {
    walkSpeedKmh: options?.walkSpeedKmh,
  });
  const { unlockMin, dockMin } = getBajsUnlockAndDockMin(cfg);
  const fixedMin = unlockMin + dockMin;
  if (stations.length === 0 || maxMinutes <= fixedMin) return [];
  const walkSpeed = cfg.walkSpeedKmh;
  const bajsSpeed = cfg.bajsSpeedKmh;
  const minTripKm = Math.max(0, cfg.bajsMinTripDistM) / 1000;
  const requireBike = options?.requireBike !== false;
  const requireDock = options?.requireDock === true;
  const maxWalkMin = options?.maxWalkToPickupMin ?? getMaxBajsWalkMinutes(maxMinutes);
  const maxRideMin = options?.maxRideMin ?? Math.max(0, maxMinutes - fixedMin);
  const maxWalkKm = (maxWalkMin / 60) * walkSpeed;
  const maxRideKm = (maxRideMin / 60) * bajsSpeed;

  // 1. Pristup pješačenjem do polaznih Bajs stanica
  const pickups: Array<{
    station: BajsStation;
    walkMin: number;
    walkKm: number;
    readyMin: number;
    readyPercMin: number;
  }> = [];
  for (const s of stations) {
    if (!canPickupBajs(s, requireBike)) continue;
    const quickKm = haversineKm(origin.lat, origin.lng, s.lat, s.lng);
    if (quickKm > maxWalkKm) continue;
    const walkKm = computeSurfaceTravelDistanceKm(origin.lat, origin.lng, s.lat, s.lng, 'walk');
    const netKm = computeNetworkDistanceKm(origin.lat, origin.lng, s.lat, s.lng, 'walk');
    const walkMin = (netKm / walkSpeed) * 60;
    if (walkMin > maxWalkMin) continue;
    const readyMin = walkMin + unlockMin;
    if (readyMin + dockMin >= maxMinutes) continue;
    const readyPercMin = walkMin * cfg.walkFactor + unlockMin;
    pickups.push({ station: s, walkMin, walkKm, readyMin, readyPercMin });
  }
  if (pickups.length === 0) return [];
  pickups.sort((a, b) => a.readyPercMin - b.readyPercMin);

  // 2. Najniži generalizirani trošak (T_perc) vožnje Bajsom do svake odredišne stanice
  const results: BajsDropoffReach[] = [];
  const minBikeMinPerKm = (60 * BIKE_DETOUR_FACTOR) / bajsSpeed;
  for (const drop of stations) {
    if (!canDropoffBajs(drop, requireDock)) continue;
    let best: BajsDropoffReach | null = null;
    let bestPerc = Infinity;
    for (const p of pickups) {
      if (p.station.id === drop.id) continue;
      if (p.readyPercMin + dockMin >= bestPerc) break;
      if (p.readyMin + dockMin >= maxMinutes) continue;
      const quickKm = haversineKm(p.station.lat, p.station.lng, drop.lat, drop.lng);
      if (quickKm > maxRideKm) continue;
      const minRideMin = quickKm * minBikeMinPerKm;
      if (p.readyPercMin + minRideMin + dockMin >= bestPerc) continue;
      if (p.readyMin + minRideMin + dockMin > maxMinutes) continue;
      const rideKm = computeSurfaceTravelDistanceKm(p.station.lat, p.station.lng, drop.lat, drop.lng, 'bike');
      if (rideKm < minTripKm) continue;
      const bikeKm = computeNetworkDistanceKm(p.station.lat, p.station.lng, drop.lat, drop.lng, 'bike');
      const rideMin = (bikeKm / bajsSpeed) * 60;
      if (rideMin > maxRideMin) continue;
      const arrivalMin = p.readyMin + rideMin + dockMin;
      if (arrivalMin > maxMinutes) continue;
      const percMin = p.readyPercMin + rideMin + dockMin;
      if (
        percMin + 1e-6 < bestPerc ||
        (Math.abs(percMin - bestPerc) <= 1e-6 && arrivalMin < (best?.arrivalMin ?? Infinity))
      ) {
        bestPerc = percMin;
        best = {
          station: drop,
          arrivalMin,
          arrivalDistKm: p.walkKm + rideKm,
          pickupStation: p.station,
          walkToPickupMin: p.walkMin,
          walkToPickupKm: p.walkKm,
          unlockMin,
          rideMin,
          rideKm,
          dockMin,
        };
      }
    }
    if (best) results.push(best);
  }
  results.sort((a, b) => a.arrivalMin - b.arrivalMin);
  return results;
}

/**
 * Računa najbrži dolazak do odredišne Bajs stanice nakon izlaska iz javnog prijevoza (zadnja milja):
 * stajalište -> hod -> preuzimanje Bajsa -> vožnja -> vraćanje.
 */
export function computeTransitBajsEgressReach(
  transitReach: Record<string, StopReach>,
  dataset: GtfsDataset,
  stations: BajsStation[],
  maxMinutes: number,
  options?: {
    requireBike?: boolean;
    requireDock?: boolean;
    walkSpeedKmh?: number;
    bikeSpeedKmh?: number;
    nearestStopByBajsId?: Map<string, NearestStopLink>;
    bajsMaxLinkKm?: number;
    distanceWeightMinPerKm?: number;
    routingConfig?: RoutingConfig;
  }
): TransitBajsEgressReach[] {
  const stopEntries = Object.entries(transitReach);
  if (stopEntries.length === 0 || stations.length === 0) return [];
  const cfg = resolveRoutingConfig(options?.routingConfig, {
    walkSpeedKmh: options?.walkSpeedKmh,
  });
  const walkSpeed = cfg.walkSpeedKmh;
  const bajsSpeed = cfg.bajsSpeedKmh;
  const { unlockMin, dockMin } = getBajsUnlockAndDockMin(cfg);
  const fixedMin = unlockMin + dockMin;
  const minTripKm = Math.max(0, cfg.bajsMinTripDistM) / 1000;
  const requireBike = options?.requireBike !== false;
  const requireDock = options?.requireDock === true;
  const maxLinkKm = options?.bajsMaxLinkKm ?? BAJS_TRANSIT_MAX_LINK_KM;
  const maxStopWalkMin = getMaxBajsTransitTransferWalkMinutes(maxMinutes);
  const maxRideMin = getMaxBajsTransitRideMinutes(maxMinutes);
  const maxRideKm = (maxRideMin / 60) * bajsSpeed;
  const minBikeMinPerKm = (60 * BIKE_DETOUR_FACTOR) / bajsSpeed;

  const nearestMap =
    options?.nearestStopByBajsId ??
    buildNearestTransitStopByBajsStation(stations, dataset.stops, maxLinkKm);

  // 1. Svaka polazna Bajs stanica povezuje se isključivo sa svojom strogo najbližom JPP stanicom (≤ 300 m)
  const pickupCandidates: Array<{
    station: BajsStation;
    readyMin: number;
    readyPercMin: number;
    walkToPickupMin: number;
    walkToPickupKm: number;
    stopId: string;
    stopName: string;
    stopReach: StopReach;
  }> = [];

  for (const s of stations) {
    if (!canPickupBajs(s, requireBike)) continue;
    const link = nearestMap.get(s.id);
    if (!link || link.distanceKm > maxLinkKm) continue;
    const reach = transitReach[link.stop.id];
    if (!reach) continue;
    if (reach.arrivalMin + fixedMin >= maxMinutes) continue;

    const walkDistKm = computeSurfaceTravelDistanceKm(link.stop.lat, link.stop.lng, s.lat, s.lng, 'walk');
    const walkKm = computeNetworkDistanceKm(link.stop.lat, link.stop.lng, s.lat, s.lng, 'walk');
    const walkMin = (walkKm / walkSpeed) * 60;
    if (walkMin > maxStopWalkMin) continue;
    const readyMin = reach.arrivalMin + walkMin + unlockMin;
    if (readyMin + dockMin < maxMinutes) {
      const stopPerc = reach.tPercMin ?? reach.arrivalMin;
      const readyPercMin = stopPerc + walkMin * cfg.walkFactor + unlockMin;
      pickupCandidates.push({
        station: s,
        readyMin,
        readyPercMin,
        walkToPickupMin: walkMin,
        walkToPickupKm: walkDistKm,
        stopId: link.stop.id,
        stopName: link.stop.name,
        stopReach: reach,
      });
    }
  }
  if (pickupCandidates.length === 0) return [];
  pickupCandidates.sort((a, b) => a.readyPercMin - b.readyPercMin);

  // 2. Najniži T_perc od polaznih Bajs stanica do svake odredišne Bajs stanice
  const results: TransitBajsEgressReach[] = [];
  for (const drop of stations) {
    if (!canDropoffBajs(drop, requireDock)) continue;
    let best: TransitBajsEgressReach | null = null;
    let bestPerc = Infinity;
    for (const p of pickupCandidates) {
      if (p.station.id === drop.id) continue;
      if (p.readyPercMin + dockMin >= bestPerc) break;
      if (p.readyMin + dockMin >= maxMinutes) continue;
      const quickKm = haversineKm(p.station.lat, p.station.lng, drop.lat, drop.lng);
      if (quickKm > maxRideKm) continue;
      const minRideMin = quickKm * minBikeMinPerKm;
      if (p.readyPercMin + minRideMin + dockMin >= bestPerc) continue;
      if (p.readyMin + minRideMin + dockMin > maxMinutes) continue;
      const rideKm = computeSurfaceTravelDistanceKm(p.station.lat, p.station.lng, drop.lat, drop.lng, 'bike');
      if (rideKm < minTripKm) continue;
      const bikeKm = computeNetworkDistanceKm(p.station.lat, p.station.lng, drop.lat, drop.lng, 'bike');
      const rideMin = (bikeKm / bajsSpeed) * 60;
      if (rideMin > maxRideMin) continue;
      const arrivalMin = p.readyMin + rideMin + dockMin;
      if (arrivalMin > maxMinutes) continue;
      const arrivalDistKm = (p.stopReach.distanceKm ?? 0) + p.walkToPickupKm + rideKm;
      const percMin = p.readyPercMin + rideMin + dockMin;
      if (
        percMin + 1e-6 < bestPerc ||
        (Math.abs(percMin - bestPerc) <= 1e-6 && arrivalMin < (best?.arrivalMin ?? Infinity))
      ) {
        bestPerc = percMin;
        best = {
          station: drop,
          arrivalMin,
          arrivalDistKm,
          stopId: p.stopId,
          stopName: p.stopName,
          stopReach: p.stopReach,
          bajs: {
            walkToPickupMin: p.walkToPickupMin,
            walkToPickupKm: p.walkToPickupKm,
            pickupStationId: p.station.id,
            pickupStationName: p.station.name,
            pickupBikesAvailable: p.station.numBikesAvailable,
            unlockMin,
            rideMin,
            rideKm,
            dockMin,
            dropoffStationId: drop.id,
            dropoffStationName: drop.name,
            dropoffDocksAvailable: drop.numDocksAvailable,
          },
        };
      }
    }
    if (best) results.push(best);
  }
  results.sort((a, b) => a.arrivalMin - b.arrivalMin);
  return results;
}

/**
 * Vremenski ovisan Dijkstrin algoritam za javni prijevoz (tramvaj, autobus, vlak).
 * Uključuje pješački pristup (4.5 km/h), čekanje prema vremenu polaska, filtriranje linija i presjedanja.
 */
export function computeTransitReachability(
  origin: LatLng,
  dataset: GtfsDataset,
  enabledModes: TransitMode[],
  departureMinutes: number,
  regime: DayRegime,
  maxMinutes: number,
  options?: TransitReachOptions
): Record<string, StopReach> {
  if (enabledModes.length === 0) return {};
  const modeSet = new Set<TransitMode>(enabledModes);
  const filterSets = buildRouteFilterSets(options?.selectedRoutesByMode);
  const cfg = resolveRoutingConfig(options?.routingConfig, {
    walkSpeedKmh: options?.walkSpeedKmh,
    maxTransfers: options?.maxTransfers,
    allowTransfers: options?.allowTransfers,
  });
  const maxTransfers = cfg.maxTransfers;
  const regimeInfo = getTrafficRegimeInfo(departureMinutes, regime);

  const walkSpeed = cfg.walkSpeedKmh;
  const maxAccessWalkMin = getMaxTransitWalkMinutes(maxMinutes);
  const maxWalkOverallM = Math.max(cfg.maxWalkBusTramM, cfg.maxWalkTrainM);
  const maxAccessKm = Math.min((maxAccessWalkMin / 60) * walkSpeed, maxWalkOverallM / 1000);

  // Dvo-kriterijsko Pareto stanje indeksirano po stopId|routeId i broju presjedanja:
  // primarni kriterij je generalizirani percipirani trošak (T_perc), sekundarni stvarno vrijeme (T_real).
  const stateSlots = maxTransfers + 1;
  const bestState = new Map<string, { perc: Float64Array; arr: Float64Array }>();
  const getBestRecord = (key: string): { perc: Float64Array; arr: Float64Array } | undefined =>
    bestState.get(key);
  const tryRecordState = (
    key: string,
    transfers: number,
    tPercMin: number,
    arrivalMin: number
  ): boolean => {
    let rec = bestState.get(key);
    if (!rec) {
      const percArr = new Float64Array(stateSlots);
      const arrArr = new Float64Array(stateSlots);
      percArr.fill(Infinity);
      arrArr.fill(Infinity);
      rec = { perc: percArr, arr: arrArr };
      bestState.set(key, rec);
    } else {
      const betterPerc = tPercMin + 1e-6 < rec.perc[transfers];
      const betterArr = arrivalMin + 0.05 < rec.arr[transfers];
      if (!betterPerc && !betterArr) {
        return false;
      }
    }
    for (let k = transfers; k <= maxTransfers; k++) {
      let updated = false;
      if (tPercMin < rec.perc[k]) {
        rec.perc[k] = tPercMin;
        updated = true;
      }
      if (arrivalMin < rec.arr[k]) {
        rec.arr[k] = arrivalMin;
        updated = true;
      }
      if (!updated) break;
    }
    return true;
  };
  const bestStop: Record<string, StopReach> = {};
  const bestStopPerc: Record<string, number> = {};
  const outAlts = options?.outAlts;
  const altChainIndex = outAlts ? new Map<string, Array<{ key: string; perc: number; arr: number }>>() : null;
  const heap = new MinHeap<TransitQueueItem>();

  const isEdgeAllowed = (edge: GtfsEdge): boolean => {
    if (!modeSet.has(edge.mode)) return false;
    const allowedSet = filterSets?.[edge.mode];
    if (!allowedSet) return true;
    const route = dataset.routesById[edge.routeId];
    return Boolean(route && allowedSet.has(route.shortName.trim()));
  };

  const hasAllowedDeparture = (stopId: string): boolean => {
    const edges = dataset.edgesByFromStop[stopId];
    if (!edges || edges.length === 0) return false;
    for (const e of edges) {
      if (isEdgeAllowed(e)) return true;
    }
    return false;
  };

  // 1. Pješački pristup uz tvrde limite pješačenja (bus/tram vs. vlak)
  for (const stop of dataset.stops) {
    const quickKm = haversineKm(origin.lat, origin.lng, stop.lat, stop.lng);
    if (quickKm > maxAccessKm) continue;
    const stopLimitM = getStopAccessMaxWalkMeters(stop.id, dataset, isEdgeAllowed, cfg);
    if (stopLimitM <= 0 || quickKm * 1000 > stopLimitM) continue;
    const netKm = computeNetworkDistanceKm(origin.lat, origin.lng, stop.lat, stop.lng, 'walk');
    if (netKm * 1000 > stopLimitM) continue;
    const walkMin = (netKm / walkSpeed) * 60;
    if (walkMin > maxAccessWalkMin || walkMin >= maxMinutes) continue;

    const stateKey = `${stop.id}|`;
    const walkDistKm = computeSurfaceTravelDistanceKm(origin.lat, origin.lng, stop.lat, stop.lng, 'walk');
    const initPerc = walkMin * cfg.walkFactor;
    if (!tryRecordState(stateKey, 0, initPerc, walkMin)) continue;
    heap.push(initPerc, {
      stopId: stop.id,
      routeId: '',
      arrivalMin: walkMin,
      tPercMin: initPerc,
      distanceKm: walkDistKm,
      mode: enabledModes[0],
      routeShortName: '',
      boardStopName: stop.name,
      accessWalkMin: walkMin,
      accessWalkKm: walkDistKm,
      waitMin: 0,
      transferWalkMin: 0,
      transferWalkKm: 0,
      pendingTransferMin: 0,
      pendingTransferKm: 0,
      transfers: 0,
      leg: null,
    });
  }

  // 1b. Bajs + JGP pristup dopušten SAMO ako je polazište dalje od praga bajsJgpAccessThresholdM
  const allowBajsCombo =
    options?.allowBajsJgpCombo !== undefined
      ? options.allowBajsJgpCombo
      : options?.bajsStations && options.bajsStations.length > 0
      ? cfg.bajsJgpAccessThresholdM <= 0 ||
        computeNearestRelevantJgpStopDistM(origin, dataset, hasAllowedDeparture) >
          cfg.bajsJgpAccessThresholdM
      : false;

  if (allowBajsCombo && options?.bajsStations && options.bajsStations.length > 0) {
    const maxDropWalkMin = getMaxBajsTransitTransferWalkMinutes(maxMinutes);
    const maxLinkKm = options.bajsMaxLinkKm ?? BAJS_TRANSIT_MAX_LINK_KM;
    const nearestMap =
      options.nearestStopByBajsId ??
      buildNearestTransitStopByBajsStation(options.bajsStations, dataset.stops, maxLinkKm, hasAllowedDeparture);
    const bajsDrops = computeBajsStandaloneReach(
      origin,
      options.bajsStations,
      Math.min(maxMinutes * 0.85, 45),
      {
        requireBike: options.bajsRequireBike !== false,
        requireDock: options.bajsRequireDock === true,
        maxRideMin: getMaxBajsTransitRideMinutes(maxMinutes),
        routingConfig: cfg,
      }
    );

    for (const drop of bajsDrops) {
      if (drop.arrivalMin >= maxMinutes) break;
      const link = nearestMap.get(drop.station.id);
      if (!link || link.distanceKm > maxLinkKm) continue;
      const stop = link.stop;
      const stopLimitM = getStopAccessMaxWalkMeters(stop.id, dataset, isEdgeAllowed, cfg);
      if (stopLimitM <= 0) continue;
      const stateKey = `${stop.id}|`;
      const walkKm = computeNetworkDistanceKm(
        drop.station.lat,
        drop.station.lng,
        stop.lat,
        stop.lng,
        'walk'
      );
      if (walkKm * 1000 > stopLimitM) continue;
      const walkMin = (walkKm / walkSpeed) * 60;
      if (walkMin > maxDropWalkMin) continue;
      const totalArr = drop.arrivalMin + walkMin;
      if (totalArr >= maxMinutes) continue;
      const walkDistKm = computeSurfaceTravelDistanceKm(
        drop.station.lat,
        drop.station.lng,
        stop.lat,
        stop.lng,
        'walk'
      );
      const walkToPickupKm = drop.walkToPickupKm ?? 0;
      const rideKm = drop.rideKm ?? 0;
      const totalDistKm = (drop.arrivalDistKm ?? walkToPickupKm + rideKm) + walkDistKm;
      const accessWalkKm = walkToPickupKm + walkDistKm;
      const totalPerc =
        (drop.walkToPickupMin + walkMin) * cfg.walkFactor +
        drop.unlockMin +
        drop.rideMin +
        drop.dockMin;
      if (tryRecordState(stateKey, 0, totalPerc, totalArr)) {
        const accessBajs: BajsLeg = {
          walkToPickupMin: drop.walkToPickupMin,
          walkToPickupKm,
          pickupStationId: drop.pickupStation.id,
          pickupStationName: drop.pickupStation.name,
          pickupBikesAvailable: drop.pickupStation.numBikesAvailable,
          unlockMin: drop.unlockMin,
          rideMin: drop.rideMin,
          rideKm,
          dockMin: drop.dockMin,
          dropoffStationId: drop.station.id,
          dropoffStationName: drop.station.name,
          dropoffDocksAvailable: drop.station.numDocksAvailable,
          walkFromDropoffMin: walkMin,
          walkFromDropoffKm: walkDistKm,
          totalMin: totalArr,
          totalDistanceKm: totalDistKm,
        };
        heap.push(totalPerc, {
          stopId: stop.id,
          routeId: '',
          arrivalMin: totalArr,
          tPercMin: totalPerc,
          distanceKm: totalDistKm,
          mode: enabledModes[0],
          routeShortName: '',
          boardStopName: stop.name,
          accessWalkMin: drop.walkToPickupMin + walkMin,
          accessWalkKm,
          accessBajs,
          waitMin: 0,
          transferWalkMin: 0,
          transferWalkKm: 0,
          pendingTransferMin: 0,
          pendingTransferKm: 0,
          transfers: 0,
          leg: null,
        });
      }
    }
  }

  // 2. Širenje po mreži linija i pješačkim presjedanjima (minimizacija T_perc)
  const MAX_POPS = 240000;
  let pops = 0;
  while (heap.size > 0 && pops < MAX_POPS) {
    pops++;
    const cur = heap.pop()!;
    if (cur.arrivalMin > maxMinutes) continue;
    const curKey = `${cur.stopId}|${cur.routeId}`;
    const curRec = getBestRecord(curKey);
    if (
      curRec &&
      cur.tPercMin > curRec.perc[cur.transfers] + 1e-6 &&
      cur.arrivalMin > curRec.arr[cur.transfers] + 1e-6
    ) {
      continue;
    }

    // Izlazne vožnje javnim prijevozom
    const edges = dataset.edgesByFromStop[cur.stopId];
    if (edges) {
      for (const edge of edges) {
        if (!isEdgeAllowed(edge)) continue;
        // Poštuj tvrdi limit pješačenja ako smo se tek pristupili pješke na ovo stajalište
        if (cur.routeId === '' && cur.leg === null && !cur.accessBajs) {
          const edgeLimitM = getMaxWalkLimitMetersForMode(edge.mode, cfg);
          if (cur.accessWalkKm * 1000 > edgeLimitM + 1e-3) continue;
        }
        const sameRoute = cur.routeId === edge.routeId && cur.leg !== null;
        let wait = 0;
        let transferRealBuffer = 0;
        let transferPercPenalty = 0;
        let transfers = cur.transfers;

        if (!sameRoute) {
          if (cur.routeId !== '') {
            // Presjedanje na istom stajalištu: realno vrijeme prijelaza (buffer) + fiksni percipirani penal
            transferRealBuffer = 2.5;
            transferPercPenalty = transferRealBuffer * cfg.waitFactor + cfg.transferPenaltyMin;
            transfers += 1;
            if (transfers > maxTransfers) continue;
          }
          wait = computeEdgeWaitMinutes(
            edge,
            departureMinutes + cur.arrivalMin + transferRealBuffer,
            regime
          );
          if (!Number.isFinite(wait)) continue;
        }

        // Stvarni GTFS vozni red već uključuje vršna vremena vožnje; korekcija ide na sintetički model
        const isScheduled = Boolean(edge.departuresWd || edge.departuresWe);
        const speedFactor = edge.mode === 'rail' || isScheduled ? 1.0 : regimeInfo.transitSpeedFactor;
        const rideMin = edge.runTimeMin / speedFactor;
        const nextArr = cur.arrivalMin + transferRealBuffer + wait + rideMin;
        if (nextArr > maxMinutes) continue;

        const nextKey = `${edge.toStopId}|${edge.routeId}`;
        const edgeKm = getGtfsEdgeDistanceKm(dataset, edge.routeId, cur.stopId, edge.toStopId);
        const nextDistKm = cur.distanceKm + edgeKm;
        const nextPerc = cur.tPercMin + transferPercPenalty + wait * cfg.waitFactor + rideMin;
        if (tryRecordState(nextKey, transfers, nextPerc, nextArr)) {
          const routeObj = dataset.routesById[edge.routeId];
          const routeShortName = routeObj?.shortName ?? edge.routeId;
          const fromStopName = dataset.stopsById[cur.stopId]?.name ?? '';
          const toStopName = dataset.stopsById[edge.toStopId]?.name ?? '';

          const nextLeg: TransitLegNode = sameRoute
            ? {
                ...cur.leg!,
                toStopName,
                rideMin: cur.leg!.rideMin + rideMin,
                distanceKm: cur.leg!.distanceKm + edgeKm,
                stopsCount: cur.leg!.stopsCount + 1,
                stopTail: { id: edge.toStopId, prev: cur.leg!.stopTail },
              }
            : {
                mode: edge.mode,
                routeId: edge.routeId,
                routeShortName,
                fromStopName,
                toStopName,
                rideMin,
                distanceKm: edgeKm,
                waitMin: wait,
                transferBeforeMin: cur.routeId === '' ? cur.pendingTransferMin : transferRealBuffer,
                transferBeforeKm: cur.routeId === '' ? cur.pendingTransferKm : 0,
                stopsCount: 1,
                prev: cur.leg,
                stopTail: { id: edge.toStopId, prev: { id: cur.stopId, prev: null } },
              };

          const nextItem: TransitQueueItem = {
            stopId: edge.toStopId,
            routeId: edge.routeId,
            arrivalMin: nextArr,
            tPercMin: nextPerc,
            distanceKm: nextDistKm,
            mode: edge.mode,
            routeShortName,
            boardStopName: cur.transfers === 0 && cur.routeId === '' ? fromStopName : cur.boardStopName,
            accessWalkMin: cur.accessWalkMin,
            accessWalkKm: cur.accessWalkKm,
            accessBajs: cur.accessBajs,
            waitMin: cur.waitMin + wait,
            transferWalkMin: cur.transferWalkMin + transferRealBuffer,
            transferWalkKm: cur.transferWalkKm,
            pendingTransferMin: 0,
            pendingTransferKm: 0,
            transfers,
            leg: nextLeg,
          };
          heap.push(nextPerc, nextItem);

          const prevBest = bestStop[edge.toStopId];
          const prevBestPerc = bestStopPerc[edge.toStopId] ?? Infinity;
          let materialized: { legs: TransitLeg[]; usedModes: TransitMode[] } | null = null;
          let builtReach: StopReach | null = null;
          const ensureBuiltReach = (): StopReach => {
            if (!builtReach) {
              materialized = materializeLegs(nextLeg);
              builtReach = {
                arrivalMin: nextArr,
                tPercMin: nextPerc,
                distanceKm: nextItem.distanceKm,
                mode: edge.mode,
                routeId: edge.routeId,
                routeShortName,
                boardStopName: nextItem.boardStopName,
                accessWalkMin: nextItem.accessWalkMin,
                accessWalkKm: nextItem.accessWalkKm,
                accessBajs: nextItem.accessBajs,
                waitMin: nextItem.waitMin,
                transferWalkMin: nextItem.transferWalkMin,
                transferWalkKm: nextItem.transferWalkKm,
                transfers: nextItem.transfers,
                legs: materialized.legs,
                usedModes: materialized.usedModes,
              };
            }
            return builtReach;
          };

          if (
            !prevBest ||
            nextPerc + 1e-6 < prevBestPerc ||
            (Math.abs(nextPerc - prevBestPerc) <= 1e-6 && nextArr < prevBest.arrivalMin)
          ) {
            bestStopPerc[edge.toStopId] = nextPerc;
            bestStop[edge.toStopId] = ensureBuiltReach();
          }

          if (outAlts && altChainIndex) {
            const chainKey = `${nextItem.accessBajs ? `ba:${nextItem.accessBajs.pickupStationId}>${nextItem.accessBajs.dropoffStationId}|` : ''}${buildLegChainKey(nextLeg)}`;
            let meta = altChainIndex.get(edge.toStopId);
            let list = outAlts[edge.toStopId];
            if (!meta || !list) {
              meta = [];
              list = [];
              altChainIndex.set(edge.toStopId, meta);
              outAlts[edge.toStopId] = list;
            }
            const existingIdx = meta.findIndex((m) => m.key === chainKey);
            if (existingIdx >= 0) {
              const curEntry = meta[existingIdx];
              if (
                nextPerc + 1e-6 < curEntry.perc ||
                (Math.abs(nextPerc - curEntry.perc) <= 1e-6 && nextArr < curEntry.arr)
              ) {
                curEntry.perc = nextPerc;
                curEntry.arr = nextArr;
                list[existingIdx] = ensureBuiltReach();
                // Održavaj sortiranje po T_perc
                let i = existingIdx;
                while (i > 0 && meta[i].perc < meta[i - 1].perc) {
                  const tm = meta[i];
                  meta[i] = meta[i - 1];
                  meta[i - 1] = tm;
                  const tr = list[i];
                  list[i] = list[i - 1];
                  list[i - 1] = tr;
                  i--;
                }
              }
            } else if (
              meta.length < MAX_ALT_CHAINS_PER_STOP ||
              nextPerc + 1e-6 < meta[meta.length - 1].perc
            ) {
              const reachObj = ensureBuiltReach();
              let insertAt = meta.length;
              while (insertAt > 0 && nextPerc < meta[insertAt - 1].perc) {
                insertAt--;
              }
              meta.splice(insertAt, 0, { key: chainKey, perc: nextPerc, arr: nextArr });
              list.splice(insertAt, 0, reachObj);
              if (meta.length > MAX_ALT_CHAINS_PER_STOP) {
                meta.pop();
                list.pop();
              }
            }
          }
        }
      }
    }

    // Pješačka presjedanja (samo nakon što smo već stigli nekom linijom i ako su presjedanja dopuštena)
    if (cur.routeId !== '' && cur.transfers < maxTransfers) {
      const transfers = dataset.transfersByStop[cur.stopId];
      if (transfers) {
        const fromStop = dataset.stopsById[cur.stopId];
        for (const tr of transfers) {
          const nextArr = cur.arrivalMin + tr.walkTimeMin;
          if (nextArr > maxMinutes) continue;
          const nextKey = `${tr.toStopId}|`;
          const nextTransfers = cur.transfers + 1;
          const toStop = dataset.stopsById[tr.toStopId];
          const trKm =
            fromStop && toStop && cur.stopId !== tr.toStopId
              ? computeSurfaceTravelDistanceKm(fromStop.lat, fromStop.lng, toStop.lat, toStop.lng, 'walk')
              : 0;
          const nextDistKm = cur.distanceKm + trKm;
          const nextTransferWalkKm = cur.transferWalkKm + trKm;
          const nextPerc =
            cur.tPercMin + tr.walkTimeMin * cfg.walkFactor + cfg.transferPenaltyMin;
          if (tryRecordState(nextKey, nextTransfers, nextPerc, nextArr)) {
            heap.push(nextPerc, {
              stopId: tr.toStopId,
              routeId: '',
              arrivalMin: nextArr,
              tPercMin: nextPerc,
              distanceKm: nextDistKm,
              mode: cur.mode,
              routeShortName: cur.routeShortName,
              boardStopName: cur.boardStopName,
              accessWalkMin: cur.accessWalkMin,
              accessWalkKm: cur.accessWalkKm,
              accessBajs: cur.accessBajs,
              waitMin: cur.waitMin,
              transferWalkMin: cur.transferWalkMin + tr.walkTimeMin,
              transferWalkKm: nextTransferWalkKm,
              pendingTransferMin: tr.walkTimeMin,
              pendingTransferKm: trKm,
              transfers: nextTransfers,
              leg: cur.leg,
            });
          }
        }
      }
    }
  }

  return bestStop;
}

function computeRoadShortestTree(
  origin: LatLng,
  departureMinutes: number,
  regime: DayRegime,
  maxMinutes: number,
  carParkingPenaltyMin = DEFAULT_ROUTING_CONFIG.carParkingPenaltyMin
): { best: Record<string, number>; dist: Record<string, number>; parent: Record<string, string | null> } {
  const info = getTrafficRegimeInfo(departureMinutes, regime);
  const localSpeed = LOCAL_CAR_SPEED_KMH * (0.5 + 0.5 * info.carSpeedFactor);
  // Realno i percipirano fiksno vrijeme za traženje parkinga i hodanje do cilja
  const startupMin = Math.max(0, carParkingPenaltyMin);

  const best: Record<string, number> = {};
  const dist: Record<string, number> = {};
  const parent: Record<string, string | null> = {};
  const heap = new MinHeap<string>();

  for (const node of ZAGREB_ROAD_NODES) {
    const netKm = computeNetworkDistanceKm(origin.lat, origin.lng, node.lat, node.lng, 'car');
    if (netKm > 16) continue;
    const t = startupMin + (netKm / localSpeed) * 60;
    if (t <= maxMinutes) {
      best[node.id] = t;
      dist[node.id] = computeSurfaceTravelDistanceKm(origin.lat, origin.lng, node.lat, node.lng, 'car');
      parent[node.id] = null;
      heap.push(t, node.id);
    }
  }

  while (heap.size > 0) {
    const nodeId = heap.pop()!;
    const curT = best[nodeId];
    if (curT > maxMinutes) break;
    const curD = dist[nodeId] ?? 0;

    const neighbors = ZAGREB_ROAD_ADJ[nodeId];
    if (!neighbors) continue;
    for (const edge of neighbors) {
      // Autoceste imaju manje relativno usporavanje u vršnom satu od gradskog centra
      const classFactor =
        edge.roadClass === 'autocesta'
          ? 0.78 + 0.22 * info.carSpeedFactor
          : edge.roadClass === 'avenija'
          ? 0.35 + 0.65 * info.carSpeedFactor
          : edge.roadClass === 'centar'
          ? 0.15 + 0.85 * info.carSpeedFactor
          : 0.25 + 0.75 * info.carSpeedFactor;

      const speed = Math.max(11, edge.baseSpeedKmh * classFactor);
      const delay = edge.roadClass === 'most' ? edge.delayMin * info.bridgeDelayFactor : edge.delayMin;
      const nextT = curT + (edge.distKm / speed) * 60 + delay;
      if (nextT < (best[edge.to] ?? Infinity) && nextT <= maxMinutes) {
        best[edge.to] = nextT;
        dist[edge.to] = curD + edge.distKm;
        parent[edge.to] = nodeId;
        heap.push(nextT, edge.to);
      }
    }
  }

  return { best, dist, parent };
}

/**
 * Dijkstrin algoritam po pojednostavljenoj hijerarhijskoj cestovnoj mreži Zagreba.
 * Uključuje kategorije prometnica, savske mostove i vršna zagušenja (WD/WE).
 */
export function computeRoadReachability(
  origin: LatLng,
  departureMinutes: number,
  regime: DayRegime,
  maxMinutes: number,
  carParkingPenaltyMin = DEFAULT_ROUTING_CONFIG.carParkingPenaltyMin
): Record<string, number> {
  return computeRoadShortestTree(origin, departureMinutes, regime, maxMinutes, carParkingPenaltyMin).best;
}

/** Generira do 36 radijalnih sidrenih točaka za Google Maps RouteMatrix (1 ekonomičan poziv) */
export function buildCalibrationAnchors(origin: LatLng, maxMinutes: number): LatLng[] {
  const maxRadiusKm = Math.min(44, Math.max(5, maxMinutes * 0.48));
  const rings = [maxRadiusKm * 0.3, maxRadiusKm * 0.62, maxRadiusKm * 0.95];
  const bearingsPerRing = 12;
  const latScale = 1 / 111.32;
  const lngScale = 1 / (111.32 * Math.cos((origin.lat * Math.PI) / 180));

  const points: LatLng[] = [];
  rings.forEach((radiusKm, ringIdx) => {
    const offsetDeg = ringIdx * 15;
    for (let i = 0; i < bearingsPerRing; i++) {
      const deg = (i * 360) / bearingsPerRing + offsetDeg;
      const rad = (deg * Math.PI) / 180;
      const lat = origin.lat + Math.cos(rad) * radiusKm * latScale;
      const lng = origin.lng + Math.sin(rad) * radiusKm * lngScale;
      // Drži točke unutar šire zagrebačke regije (do ~45 km za 90-minutni doseg)
      points.push({
        lat: Number(Math.max(45.42, Math.min(46.18, lat)).toFixed(5)),
        lng: Number(Math.max(15.4, Math.min(16.68, lng)).toFixed(5)),
      });
    }
  });
  return points;
}

/** Primjenjuje IDW (Inverse Distance Weighting) kalibraciju vremena vožnje prema Google Maps sidrima */
export function applyIdwCalibration(
  baseMinutes: number,
  point: LatLng,
  anchors: TrafficAnchor[]
): number {
  if (anchors.length === 0 || !Number.isFinite(baseMinutes)) return baseMinutes;
  let weightedSum = 0;
  let weightTotal = 0;

  for (const anchor of anchors) {
    const dKm = haversineKm(point.lat, point.lng, anchor.lat, anchor.lng);
    if (dKm < 0.15) {
      return Math.max(1, baseMinutes * anchor.ratio);
    }
    const w = 1 / (dKm * dKm + 0.5);
    weightedSum += w * anchor.ratio;
    weightTotal += w;
  }

  if (weightTotal <= 0) return baseMinutes;
  const ratio = Math.max(0.45, Math.min(2.2, weightedSum / weightTotal));
  return Math.max(1, baseMinutes * ratio);
}

/** Izgrađuje sirovu (nekalibriranu) procjenu osobnog vozila za zadanu točku */
export function estimateRawCarMinutes(
  point: LatLng,
  origin: LatLng,
  roadReach: Record<string, number>,
  departureMinutes: number,
  regime: DayRegime
): number {
  const info = getTrafficRegimeInfo(departureMinutes, regime);
  const localSpeed = LOCAL_CAR_SPEED_KMH * (0.5 + 0.5 * info.carSpeedFactor);
  const startupMin = 2.0;

  const directKm = computeNetworkDistanceKm(origin.lat, origin.lng, point.lat, point.lng, 'car');
  let best = startupMin + (directKm / localSpeed) * 60;

  for (const [nodeId, nodeTime] of Object.entries(roadReach)) {
    const node = ZAGREB_ROAD_NODES_BY_ID[nodeId];
    if (!node) continue;
    const quickKm = haversineKm(node.lat, node.lng, point.lat, point.lng);
    if (quickKm > 25) continue;
    const egressKm = computeNetworkDistanceKm(node.lat, node.lng, point.lat, point.lng, 'car');
    const total = nodeTime + (egressKm / localSpeed) * 60;
    if (total < best) best = total;
  }

  return best;
}

/** Prostorni indeks za brzo pronalaženje najbližih dosegnutih stajališta */
interface StopSpatialIndex {
  cellSize: number;
  buckets: Record<string, Array<{ id: string; lat: number; lng: number; reach: StopReach }>>;
}

function buildStopSpatialIndex(
  dataset: GtfsDataset,
  transitReach: Record<string, StopReach>
): StopSpatialIndex {
  const cellSize = 0.018; // ~2.0 km lat / ~1.4 km lng po ćeliji (brži upit i na 2500+ stajališta)
  const buckets: StopSpatialIndex['buckets'] = {};
  for (const [id, reach] of Object.entries(transitReach)) {
    const stop = dataset.stopsById[id];
    if (!stop) continue;
    const key = `${Math.floor(stop.lat / cellSize)},${Math.floor(stop.lng / cellSize)}`;
    (buckets[key] ??= []).push({ id, lat: stop.lat, lng: stop.lng, reach });
  }
  return { cellSize, buckets };
}

interface TransitHit {
  total: number;
  tPercMin: number;
  egressMin: number;
  egressKm: number;
  totalDistanceKm: number;
  stopId?: string;
  stopName: string;
  reach: StopReach;
  egressBajs?: BajsLeg;
}

function dedupeRoutePoints(points: LatLng[]): LatLng[] {
  const out: LatLng[] = [];
  for (const p of points) {
    const prev = out[out.length - 1];
    if (!prev || haversineKm(prev.lat, prev.lng, p.lat, p.lng) > 0.005) {
      out.push({ lat: p.lat, lng: p.lng });
    }
  }
  return out.length >= 2 ? out : points.slice(0, 2);
}

function appendBajsLegRoute(
  segments: RouteSegment[],
  waypoints: RouteWaypoint[],
  fromPt: LatLng,
  toPt: LatLng,
  leg: BajsLeg,
  stationsById: Record<string, BajsStation>,
  egressLabel: string
): void {
  const pickup = stationsById[leg.pickupStationId];
  const dropoff = stationsById[leg.dropoffStationId];
  if (!pickup || !dropoff) return;

  if (haversineKm(fromPt.lat, fromPt.lng, pickup.lat, pickup.lng) > 0.015) {
    segments.push({
      mode: 'walk',
      kind: 'walk',
      points: computeSurfacePath(fromPt, pickup, 'walk'),
      label: 'Hod do Bajs stanice',
      minutes: leg.walkToPickupMin,
    });
  }
  waypoints.push({
    lat: pickup.lat,
    lng: pickup.lng,
    kind: 'bajs_pickup',
    mode: 'bajs',
    title: 'Preuzimanje · Bajs',
    subtitle: `${leg.pickupStationName} (${leg.pickupBikesAvailable} raspolož.)`,
  });
  segments.push({
    mode: 'bajs',
    kind: 'ride',
    points: computeSurfacePath(pickup, dropoff, 'bike'),
    label: 'Bajs',
    minutes: leg.rideMin,
  });
  waypoints.push({
    lat: dropoff.lat,
    lng: dropoff.lng,
    kind: 'bajs_dropoff',
    mode: 'bajs',
    title: 'Vraćanje · Bajs',
    subtitle:
      leg.dropoffDocksAvailable > 0
        ? `${leg.dropoffStationName} (${leg.dropoffDocksAvailable} slob. mjesta)`
        : `${leg.dropoffStationName} (0 slob. stalaka)`,
  });
  if (haversineKm(dropoff.lat, dropoff.lng, toPt.lat, toPt.lng) > 0.015) {
    segments.push({
      mode: 'walk',
      kind: 'walk',
      points: computeSurfacePath(dropoff, toPt, 'walk'),
      label: egressLabel,
      minutes: leg.walkFromDropoffMin,
    });
  }
}

function buildDirectRoute(
  origin: LatLng,
  point: LatLng,
  mode: 'walk' | 'bike',
  minutes: number
): RouteGeometry {
  return {
    segments: [
      {
        mode,
        kind: mode === 'walk' ? 'walk' : 'ride',
        points: computeSurfacePath(origin, point, mode),
        label: MODE_LABELS[mode],
        minutes,
      },
    ],
    waypoints: [
      {
        lat: point.lat,
        lng: point.lng,
        kind: 'destination',
        mode,
        title: 'Odredište',
      },
    ],
  };
}

function buildCarRoute(
  origin: LatLng,
  point: LatLng,
  departureMinutes: number,
  regime: DayRegime,
  roadBudgetMinutes: number,
  minutes: number,
  preferredExitId?: string | null,
  carParkingPenaltyMin = DEFAULT_ROUTING_CONFIG.carParkingPenaltyMin
): RouteGeometry {
  const { best, parent } = computeRoadShortestTree(
    origin,
    departureMinutes,
    regime,
    roadBudgetMinutes,
    carParkingPenaltyMin
  );

  let bestExitId: string | null = null;
  if (preferredExitId === null) {
    bestExitId = null;
  } else if (preferredExitId !== undefined && preferredExitId in best) {
    bestExitId = preferredExitId;
  } else {
    const info = getTrafficRegimeInfo(departureMinutes, regime);
    const localSpeed = LOCAL_CAR_SPEED_KMH * (0.5 + 0.5 * info.carSpeedFactor);
    const startupMin = Math.max(0, carParkingPenaltyMin);
    const directKm = computeNetworkDistanceKm(origin.lat, origin.lng, point.lat, point.lng, 'car');
    let bestTime = startupMin + (directKm / localSpeed) * 60;

    for (const [nodeId, nodeTime] of Object.entries(best)) {
      const node = ZAGREB_ROAD_NODES_BY_ID[nodeId];
      if (!node) continue;
      const quickKm = haversineKm(node.lat, node.lng, point.lat, point.lng);
      if (quickKm > 25) continue;
      const egressKm = computeNetworkDistanceKm(node.lat, node.lng, point.lat, point.lng, 'car');
      const total = nodeTime + (egressKm / localSpeed) * 60;
      if (total < bestTime) {
        bestTime = total;
        bestExitId = nodeId;
      }
    }
  }

  let points: LatLng[];
  if (!bestExitId) {
    points = computeSurfacePath(origin, point, 'car');
  } else {
    const chain: LatLng[] = [];
    let cur: string | null = bestExitId;
    const guard = new Set<string>();
    while (cur && !guard.has(cur)) {
      guard.add(cur);
      const node = ZAGREB_ROAD_NODES_BY_ID[cur];
      if (node) chain.push({ lat: node.lat, lng: node.lng });
      cur = parent[cur] ?? null;
    }
    chain.reverse();
    if (chain.length === 0) {
      points = computeSurfacePath(origin, point, 'car');
    } else {
      const combined: LatLng[] = [
        ...computeSurfacePath(origin, chain[0], 'car'),
        ...chain.slice(1),
        ...computeSurfacePath(chain[chain.length - 1], point, 'car').slice(1),
      ];
      points = dedupeRoutePoints(combined);
    }
  }

  return {
    segments: [
      {
        mode: 'car',
        kind: 'ride',
        points,
        label: MODE_LABELS.car,
        minutes,
      },
    ],
    waypoints: [
      {
        lat: point.lat,
        lng: point.lng,
        kind: 'destination',
        mode: 'car',
        title: 'Odredište',
      },
    ],
  };
}

function buildBajsStandaloneRoute(
  origin: LatLng,
  point: LatLng,
  drop: BajsDropoffReach,
  walkFromDropoffMin: number
): RouteGeometry {
  const segments: RouteSegment[] = [];
  const waypoints: RouteWaypoint[] = [];
  const leg: BajsLeg = {
    walkToPickupMin: drop.walkToPickupMin,
    pickupStationId: drop.pickupStation.id,
    pickupStationName: drop.pickupStation.name,
    pickupBikesAvailable: drop.pickupStation.numBikesAvailable,
    unlockMin: drop.unlockMin,
    rideMin: drop.rideMin,
    dockMin: drop.dockMin,
    dropoffStationId: drop.station.id,
    dropoffStationName: drop.station.name,
    dropoffDocksAvailable: drop.station.numDocksAvailable,
    walkFromDropoffMin,
    totalMin: drop.arrivalMin + walkFromDropoffMin,
  };
  const stationsById: Record<string, BajsStation> = {
    [drop.pickupStation.id]: drop.pickupStation,
    [drop.station.id]: drop.station,
  };
  appendBajsLegRoute(segments, waypoints, origin, point, leg, stationsById, 'Hod od Bajs stanice');
  waypoints.push({
    lat: point.lat,
    lng: point.lng,
    kind: 'destination',
    mode: 'bajs',
    title: 'Odredište',
  });
  return { segments, waypoints };
}

function buildTransitRoute(
  origin: LatLng,
  point: LatLng,
  hit: TransitHit,
  dataset: GtfsDataset,
  stationsById: Record<string, BajsStation>,
  dominantMode: TransportMode,
  customSystems?: readonly CustomGtfsSystemMeta[]
): RouteGeometry {
  const segments: RouteSegment[] = [];
  const waypoints: RouteWaypoint[] = [];
  const { reach, egressMin, egressBajs } = hit;
  const legs = reach.legs ?? [];

  const firstStopId = legs[0]?.stopIds?.[0];
  const firstStop = firstStopId ? dataset.stopsById[firstStopId] : undefined;
  const lastStopId = legs.length > 0 ? legs[legs.length - 1].stopIds?.slice(-1)[0] : hit.stopId;
  const lastStop = (lastStopId ? dataset.stopsById[lastStopId] : undefined) ?? (hit.stopId ? dataset.stopsById[hit.stopId] : undefined);

  // Pristup početnom stajalištu (pješačenje ili Bajs)
  if (reach.accessBajs && firstStop) {
    appendBajsLegRoute(
      segments,
      waypoints,
      origin,
      firstStop,
      reach.accessBajs,
      stationsById,
      'Hod do stajališta'
    );
  } else if (firstStop && haversineKm(origin.lat, origin.lng, firstStop.lat, firstStop.lng) > 0.015) {
    segments.push({
      mode: 'walk',
      kind: 'walk',
      points: computeSurfacePath(origin, firstStop, 'walk'),
      label: 'Hod do stajališta',
      minutes: reach.accessWalkMin,
    });
  }

  // Dionice javnog prijevoza i presjedanja
  let prevStop: { id: string; lat: number; lng: number } | null = null;
  let prevLeg: TransitLeg | null = null;
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    const stopIds = leg.stopIds ?? [];
    const rawStopCoords: LatLng[] = [];
    for (const sid of stopIds) {
      const s = dataset.stopsById[sid];
      if (s) rawStopCoords.push({ lat: s.lat, lng: s.lng });
    }
    const expanded = expandStopSequenceWithShapes(stopIds, leg.routeId, dataset);
    const pts = expanded.points;
    const startStopId = stopIds[0];
    const endStopId = stopIds[stopIds.length - 1];
    const startStop = startStopId ? dataset.stopsById[startStopId] : undefined;
    const endStop = endStopId ? dataset.stopsById[endStopId] : undefined;

    if (prevStop && prevLeg && startStop) {
      const sameStop =
        prevStop.id === startStop.id ||
        haversineKm(prevStop.lat, prevStop.lng, startStop.lat, startStop.lng) <= 0.025;
      if (sameStop && waypoints.length > 0 && waypoints[waypoints.length - 1].kind === 'alight') {
        waypoints[waypoints.length - 1] = {
          lat: startStop.lat,
          lng: startStop.lng,
          kind: 'transfer',
          mode: leg.mode,
          title: `Presjedanje · ${leg.fromStopName}`,
          subtitle: `${getModeLabel(prevLeg.mode, customSystems)} ${prevLeg.routeShortName} → ${getModeLabel(leg.mode, customSystems)} ${leg.routeShortName}`,
        };
      } else {
        if (!sameStop) {
          segments.push({
            mode: 'walk',
            kind: 'transfer',
            points: computeSurfacePath(prevStop, startStop, 'walk'),
            label: 'Presjedanje',
            minutes: leg.transferBeforeMin,
          });
        }
        waypoints.push({
          lat: startStop.lat,
          lng: startStop.lng,
          kind: 'board',
          mode: leg.mode,
          title: `Ukrcaj · ${getModeLabel(leg.mode, customSystems)} ${leg.routeShortName}`,
          subtitle: leg.fromStopName,
        });
      }
    } else if (startStop) {
      waypoints.push({
        lat: startStop.lat,
        lng: startStop.lng,
        kind: 'board',
        mode: leg.mode,
        title: `Ukrcaj · ${getModeLabel(leg.mode, customSystems)} ${leg.routeShortName}`,
        subtitle: leg.fromStopName,
      });
    }

    if (pts.length >= 2) {
      const isShaped = expanded.fullyShaped || expanded.shapedRatio >= 0.8;
      const legLabel = `${getModeLabel(leg.mode, customSystems)} ${leg.routeShortName}`;
      const legStops: RouteStop[] = [];
      for (let sIdx = 0; sIdx < stopIds.length; sIdx++) {
        const sid = stopIds[sIdx];
        const s = dataset.stopsById[sid];
        if (!s) continue;
        if (legStops.length > 0 && legStops[legStops.length - 1].id === s.id) continue;
        legStops.push({
          id: s.id,
          name: s.name,
          lat: s.lat,
          lng: s.lng,
          mode: leg.mode,
          routeShortName: leg.routeShortName,
          label: legLabel,
          isEndpoint: false,
        });
      }
      if (legStops.length > 0) {
        legStops[0].isEndpoint = true;
        legStops[legStops.length - 1].isEndpoint = true;
      }
      segments.push({
        mode: leg.mode,
        kind: 'ride',
        points: dedupeRoutePoints(pts),
        label: legLabel,
        routeShortName: leg.routeShortName,
        routeId: leg.routeId,
        stopIds: stopIds.length > 0 ? stopIds : undefined,
        stops: legStops.length > 0 ? legStops : undefined,
        snapped: isShaped ? true : undefined,
        snapWaypoints: !isShaped && rawStopCoords.length >= 2 && pts.length > rawStopCoords.length ? rawStopCoords : undefined,
        minutes: leg.rideMin,
      });
    }

    if (endStop) {
      waypoints.push({
        lat: endStop.lat,
        lng: endStop.lng,
        kind: 'alight',
        mode: leg.mode,
        title: `Iskrcaj · ${getModeLabel(leg.mode, customSystems)} ${leg.routeShortName}`,
        subtitle: leg.toStopName,
      });
      prevStop = { id: endStop.id, lat: endStop.lat, lng: endStop.lng };
    }
    prevLeg = leg;
  }

  // Odlazak sa zadnjeg stajališta (pješačenje ili Bajs)
  if (egressBajs && lastStop) {
    appendBajsLegRoute(
      segments,
      waypoints,
      lastStop,
      point,
      egressBajs,
      stationsById,
      'Hod od Bajs stanice'
    );
  } else if (lastStop && haversineKm(lastStop.lat, lastStop.lng, point.lat, point.lng) > 0.015) {
    segments.push({
      mode: 'walk',
      kind: 'walk',
      points: computeSurfacePath(lastStop, point, 'walk'),
      label: 'Hod od stajališta',
      minutes: egressMin,
    });
  }

  waypoints.push({
    lat: point.lat,
    lng: point.lng,
    kind: 'destination',
    mode: dominantMode,
    title: 'Odredište',
  });

  return { segments, waypoints };
}

function getSignatureForModes(modes: SharedTransitMode[]): string {
  return [...new Set(modes)].sort().join('+');
}

function appendBajsSteps(
  steps: TravelStep[],
  leg: BajsLeg,
  role: 'standalone' | 'access' | 'egress',
  linkedStopName?: string
): void {
  steps.push({
    label: 'Hod do Bajs stanice',
    detail:
      role === 'egress' && linkedStopName
        ? `${linkedStopName} → ${leg.pickupStationName}`
        : leg.pickupStationName,
    minutes: leg.walkToPickupMin,
    distanceKm: leg.walkToPickupKm,
    kind: 'walk',
  });
  steps.push({
    label: 'Preuzimanje bicikla',
    detail: `${leg.pickupBikesAvailable} raspolož.`,
    minutes: leg.unlockMin,
    kind: 'dock',
    transitMode: 'bajs',
  });
  steps.push({
    label: 'Bajs',
    detail: `${leg.pickupStationName} → ${leg.dropoffStationName}`,
    minutes: leg.rideMin,
    distanceKm: leg.rideKm,
    kind: 'ride',
    transitMode: 'bajs',
  });
  steps.push({
    label: 'Vraćanje bicikla',
    detail:
      leg.dropoffDocksAvailable > 0
        ? `${leg.dropoffDocksAvailable} slob. mjesta`
        : '0 slobodnih stalaka',
    minutes: leg.dockMin,
    kind: 'dock',
    transitMode: 'bajs',
  });
  steps.push({
    label: role === 'access' ? 'Hod do stajališta' : 'Hod od Bajs stanice',
    detail:
      role === 'access' && linkedStopName
        ? `${leg.dropoffStationName} → ${linkedStopName}`
        : leg.dropoffStationName,
    minutes: leg.walkFromDropoffMin,
    distanceKm: leg.walkFromDropoffKm,
    kind: 'walk',
  });
}

function buildBajsStandaloneBreakdown(
  drop: BajsDropoffReach,
  walkFromDropoffMin: number,
  walkFromDropoffKm: number,
  directKm: number,
  cfg: RoutingConfig,
  variantKey?: string,
  isPrimary = true
): ModeBreakdown {
  const total = drop.arrivalMin + walkFromDropoffMin;
  const walkToPickupKm = drop.walkToPickupKm ?? 0;
  const rideKm = drop.rideKm ?? 0;
  const travelDistanceKm = (drop.arrivalDistKm ?? walkToPickupKm + rideKm) + walkFromDropoffKm;
  const leg: BajsLeg = {
    walkToPickupMin: drop.walkToPickupMin,
    walkToPickupKm,
    pickupStationId: drop.pickupStation.id,
    pickupStationName: drop.pickupStation.name,
    pickupBikesAvailable: drop.pickupStation.numBikesAvailable,
    unlockMin: drop.unlockMin,
    rideMin: drop.rideMin,
    rideKm,
    dockMin: drop.dockMin,
    dropoffStationId: drop.station.id,
    dropoffStationName: drop.station.name,
    dropoffDocksAvailable: drop.station.numDocksAvailable,
    walkFromDropoffMin,
    walkFromDropoffKm,
    totalMin: total,
    totalDistanceKm: travelDistanceKm,
  };
  const steps: TravelStep[] = [];
  appendBajsSteps(steps, leg, 'standalone');
  const totalWalkMin = drop.walkToPickupMin + walkFromDropoffMin;
  const totalWalkDistanceKm = walkToPickupKm + walkFromDropoffKm;
  const totalUnlockDockMin = drop.unlockMin + drop.dockMin;
  const tPercMin = totalWalkMin * cfg.walkFactor + drop.rideMin + totalUnlockDockMin;
  const routeText = `${drop.pickupStation.name} → ${drop.station.name}`;
  return {
    key: variantKey ?? 'bajs',
    modeKey: 'bajs',
    variantLabel: routeText,
    isPrimaryForMode: isPrimary,
    mode: 'bajs',
    label: MODE_LABELS.bajs,
    minutes: total,
    tRealMin: total,
    tPercMin,
    costScore: tPercMin,
    modeBreakdown: 'Pješačenje + Bajs',
    transfersCount: 0,
    walkDistanceM: Math.round(totalWalkDistanceKm * 1000),
    travelDistanceKm,
    detourRatio: directKm > 1e-6 ? travelDistanceKm / directKm : 1,
    summary: `${routeText} · vožnja ${formatMinutesHr(drop.rideMin)}, hod ${formatMinutesHr(totalWalkMin)}`,
    steps,
    transitModeSummaries: [
      { mode: 'bajs', rideMin: drop.rideMin, distanceKm: rideKm, lines: [] },
    ],
    totalWalkMin,
    totalWalkDistanceKm,
    totalUnlockDockMin,
    bajsUsed: true,
  };
}

function buildTransitBreakdown(
  hit: TransitHit,
  signature: string,
  directKm: number,
  customSystems?: readonly CustomGtfsSystemMeta[],
  variantKey?: string,
  isPrimary = true
): ModeBreakdown {
  const { reach, egressMin, egressKm, totalDistanceKm, stopName, total, egressBajs } = hit;
  const accessBajs = reach.accessBajs;
  const hasBajs = Boolean(accessBajs || egressBajs);
  const legs = reach.legs && reach.legs.length > 0 ? reach.legs : [];
  const usedModes =
    reach.usedModes && reach.usedModes.length > 0 ? reach.usedModes : [reach.mode];

  // Redoslijed pojavljivanja modova uključujući Bajs (prva / zadnja milja)
  const orderedSharedModes: SharedTransitMode[] = [];
  const pushUniqueMode = (m: SharedTransitMode) => {
    if (!orderedSharedModes.includes(m)) orderedSharedModes.push(m);
  };
  if (accessBajs) pushUniqueMode('bajs');
  for (const m of usedModes) pushUniqueMode(m);
  if (egressBajs) pushUniqueMode('bajs');

  // Zasebna raspodjela trajanja vožnje i udaljenosti za tramvaj, autobus, vlak i Bajs
  const summaryMap = new Map<SharedTransitMode, TransitModeSummary>();
  for (const leg of legs) {
    let entry = summaryMap.get(leg.mode);
    if (!entry) {
      entry = { mode: leg.mode, rideMin: 0, distanceKm: 0, lines: [] };
      summaryMap.set(leg.mode, entry);
    }
    entry.rideMin += leg.rideMin;
    entry.distanceKm = (entry.distanceKm ?? 0) + (leg.distanceKm ?? 0);
    if (!entry.lines.includes(leg.routeShortName)) {
      entry.lines.push(leg.routeShortName);
    }
  }
  if (hasBajs) {
    const bajsRideMin = (accessBajs?.rideMin ?? 0) + (egressBajs?.rideMin ?? 0);
    const bajsRideKm = (accessBajs?.rideKm ?? 0) + (egressBajs?.rideKm ?? 0);
    const bajsLegsCount = (accessBajs ? 1 : 0) + (egressBajs ? 1 : 0);
    summaryMap.set('bajs', {
      mode: 'bajs',
      rideMin: bajsRideMin,
      distanceKm: bajsRideKm,
      lines: [],
      note: bajsLegsCount > 1 ? '2 vožnje' : undefined,
    });
  }
  const transitModeSummaries = orderedSharedModes
    .map((m) => summaryMap.get(m))
    .filter((s): s is TransitModeSummary => Boolean(s));

  // Kronološki koraci od vrata do vrata (zbroj je točno jednak total)
  const steps: TravelStep[] = [];
  const boardStop = legs[0]?.fromStopName || reach.boardStopName || undefined;
  if (accessBajs) {
    appendBajsSteps(steps, accessBajs, 'access', boardStop);
  } else {
    steps.push({
      label: 'Hod do stajališta',
      detail: boardStop,
      minutes: reach.accessWalkMin,
      distanceKm: reach.accessWalkKm,
      kind: 'walk',
    });
  }

  let prevToName = boardStop;
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    if (leg.transferBeforeMin > 0.05) {
      const sameName = prevToName && leg.fromStopName && prevToName === leg.fromStopName;
      const transferKm = leg.transferBeforeKm ?? 0;
      steps.push({
        label: 'Presjedanje',
        detail: sameName
          ? `Na stajalištu ${leg.fromStopName}`
          : prevToName && leg.fromStopName
          ? `${prevToName} → ${leg.fromStopName}`
          : undefined,
        minutes: leg.transferBeforeMin,
        distanceKm: transferKm > 0.001 ? transferKm : undefined,
        kind: 'transfer',
      });
    }
    steps.push({
      label: 'Čekanje',
      detail: `${getModeLabel(leg.mode, customSystems)} ${leg.routeShortName}`,
      minutes: leg.waitMin,
      kind: 'wait',
      transitMode: leg.mode,
    });
    steps.push({
      label: `${getModeLabel(leg.mode, customSystems)} · linija ${leg.routeShortName}`,
      detail: `${leg.fromStopName} → ${leg.toStopName}`,
      minutes: leg.rideMin,
      distanceKm: leg.distanceKm,
      kind: 'ride',
      transitMode: leg.mode,
    });
    prevToName = leg.toStopName;
  }

  if (egressBajs) {
    appendBajsSteps(steps, egressBajs, 'egress', stopName || undefined);
  } else {
    steps.push({
      label: 'Hod od stajališta',
      detail: stopName || undefined,
      minutes: egressMin,
      distanceKm: egressKm,
      kind: 'walk',
    });
  }

  // Prikazni naziv (npr. 'Bajs + Tramvaj', 'Tramvaj + Autobus') i dominantni mod za sort/tip
  const label = orderedSharedModes.map((m) => getModeLabel(m, customSystems)).join(' + ');
  let dominantMode: SharedTransitMode = reach.mode;
  let maxRide = -1;
  for (const s of transitModeSummaries) {
    if (s.rideMin > maxRide) {
      maxRide = s.rideMin;
      dominantMode = s.mode;
    }
  }

  const chainParts: string[] = [];
  if (accessBajs) chainParts.push('Bajs');
  for (const l of legs) chainParts.push(`${getModeLabel(l.mode, customSystems)} ${l.routeShortName}`);
  if (egressBajs) chainParts.push('Bajs');
  const routeChain =
    hasBajs || legs.length >= 2
      ? chainParts.join(' → ')
      : `Linija ${reach.routeShortName} (${reach.boardStopName} → ${stopName})`;

  const totalWalkMin =
    (accessBajs ? accessBajs.walkToPickupMin + accessBajs.walkFromDropoffMin : reach.accessWalkMin) +
    (egressBajs ? egressBajs.walkToPickupMin + egressBajs.walkFromDropoffMin : egressMin);
  const totalWalkDistanceKm =
    (accessBajs
      ? (accessBajs.walkToPickupKm ?? 0) + (accessBajs.walkFromDropoffKm ?? 0)
      : reach.accessWalkKm ?? 0) +
    (egressBajs
      ? (egressBajs.walkToPickupKm ?? 0) + (egressBajs.walkFromDropoffKm ?? 0)
      : egressKm);
  const totalUnlockDockMin =
    (accessBajs ? accessBajs.unlockMin + accessBajs.dockMin : 0) +
    (egressBajs ? egressBajs.unlockMin + egressBajs.dockMin : 0);
  const totalWaitTransferMin = reach.waitMin + reach.transferWalkMin;
  const rideSummaryText = transitModeSummaries
    .map((s) =>
      s.lines.length > 0
        ? `${getModeLabel(s.mode, customSystems)} (${s.lines.join(', ')}): ${formatMinutesHr(s.rideMin)}`
        : `${getModeLabel(s.mode, customSystems)}: ${formatMinutesHr(s.rideMin)}`
    )
    .join(', ');
  const transferNote = reach.transfers > 0 ? ` · ${reach.transfers} presj.` : '';
  const transferWalkOnlyKm = reach.transferWalkKm ?? 0;
  const totalWalkAllM = Math.round((totalWalkDistanceKm + transferWalkOnlyKm) * 1000);
  const breakdownParts: string[] = [];
  if (totalWalkMin > 0.05) breakdownParts.push('Pješačenje');
  for (const m of orderedSharedModes) {
    breakdownParts.push(getModeLabel(m, customSystems));
  }
  const modeBreakdown = formatModeBreakdownLabel(breakdownParts) || label;

  const modeKey = `transit:${signature}`;
  return {
    key: variantKey ?? modeKey,
    modeKey,
    variantLabel: buildReachVariantLabel(reach, egressBajs),
    isPrimaryForMode: isPrimary,
    mode: dominantMode,
    label,
    minutes: total,
    tRealMin: total,
    tPercMin: hit.tPercMin,
    costScore: hit.tPercMin,
    modeBreakdown,
    transfersCount: reach.transfers,
    walkDistanceM: totalWalkAllM,
    travelDistanceKm: totalDistanceKm,
    detourRatio: directKm > 1e-6 ? totalDistanceKm / directKm : 1,
    summary: `${routeChain} · ${rideSummaryText} · hod ${formatMinutesHr(totalWalkMin)}${transferNote}`,
    steps,
    legs,
    usedTransitModes: usedModes,
    transitModeSummaries,
    totalWalkMin,
    totalWalkDistanceKm,
    totalWaitTransferMin,
    totalUnlockDockMin: totalUnlockDockMin > 0 ? totalUnlockDockMin : undefined,
    bajsUsed: hasBajs || undefined,
  };
}

function getOrComputeSingleModeReach(
  ctx: AccessibilityContext,
  mode: TransitMode
): CachedTransitReach {
  let entry = singleModeReachCache.get(ctx);
  if (!entry) {
    entry = {};
    singleModeReachCache.set(ctx, entry);
  }
  if (!entry[mode]) {
    const alts: Record<string, StopReach[]> = {};
    const reach = computeTransitReachability(
      ctx.origin,
      ctx.dataset,
      [mode],
      ctx.departureMinutes,
      ctx.regime,
      ctx.maxMinutes,
      {
        selectedRoutesByMode: ctx.selectedRoutesByMode,
        allowTransfers: ctx.allowTransfers,
        maxTransfers: ctx.maxTransfers,
        walkSpeedKmh: ctx.walkSpeedKmh,
        bikeSpeedKmh: ctx.bikeSpeedKmh,
        distanceWeightMinPerKm: ctx.distanceWeightMinPerKm,
        routingConfig: ctx.routingConfig,
        allowBajsJgpCombo: false,
        outAlts: alts,
      }
    );
    entry[mode] = { reach, alts };
  }
  return entry[mode]!;
}

function getOrComputeWalkOnlyTransitReach(
  ctx: AccessibilityContext,
  activeTransit: TransitMode[]
): CachedTransitReach {
  const cached = walkOnlyTransitReachCache.get(ctx);
  if (cached) return cached;
  const alts: Record<string, StopReach[]> = {};
  const reach = computeTransitReachability(
    ctx.origin,
    ctx.dataset,
    activeTransit,
    ctx.departureMinutes,
    ctx.regime,
    ctx.maxMinutes,
    {
      selectedRoutesByMode: ctx.selectedRoutesByMode,
      allowTransfers: ctx.allowTransfers,
      maxTransfers: ctx.maxTransfers,
      walkSpeedKmh: ctx.walkSpeedKmh,
      bikeSpeedKmh: ctx.bikeSpeedKmh,
      distanceWeightMinPerKm: ctx.distanceWeightMinPerKm,
      routingConfig: ctx.routingConfig,
      allowBajsJgpCombo: false,
      outAlts: alts,
    }
  );
  const computed = { reach, alts };
  walkOnlyTransitReachCache.set(ctx, computed);
  return computed;
}

/** Računa točno vrijeme putovanja za bilo koju točku za sve odabrane načine prijevoza */
export function evaluatePointAccessibility(
  point: LatLng,
  ctx: AccessibilityContext,
  spatialIndex?: StopSpatialIndex
): PointEstimate {
  const breakdowns: ModeBreakdown[] = [];
  const excludedBreakdowns: ModeBreakdown[] = [];
  const distanceKm = haversineKm(ctx.origin.lat, ctx.origin.lng, point.lat, point.lng);
  const modeSet = new Set<TransportMode>(ctx.modes);
  const maxDetourRatio = resolveEffectiveMaxDetourRatio(ctx.maxDetourRatio);
  const maxAllowedDistanceKm = maxDetourRatio !== null ? distanceKm * maxDetourRatio : undefined;
  const maxDetourPercent =
    maxDetourRatio !== null ? Math.round((maxDetourRatio - 1) * 100) : undefined;

  const includeRoute = !spatialIndex;
  const cfg = resolveRoutingConfig(ctx.routingConfig, {
    walkSpeedKmh: ctx.walkSpeedKmh,
    bikeSpeedKmh: ctx.bikeSpeedKmh,
    maxTransfers: ctx.maxTransfers,
    allowTransfers: ctx.allowTransfers,
  });
  const walkSpeed = cfg.walkSpeedKmh;
  const bikeSpeed = cfg.bikeSpeedKmh;
  const distanceWeight = resolveDistanceWeight(ctx.distanceWeightMinPerKm);
  const departureWindowLabel = formatTimeWindowRangeLabel(
    ctx.departureMinutes,
    ctx.timeWindowPreset ?? 'custom'
  );

  const pushCandidate = (bd: ModeBreakdown, travelKm: number, tPercMin: number) => {
    const withDist: ModeBreakdown = {
      ...bd,
      tRealMin: bd.minutes,
      tPercMin,
      costScore: tPercMin,
      travelDistanceKm: travelKm,
      detourRatio: distanceKm > 1e-6 ? travelKm / distanceKm : 1,
    };
    if (isWithinDetourLimit(travelKm, distanceKm, maxDetourRatio)) {
      breakdowns.push(withDist);
    } else if (includeRoute) {
      excludedBreakdowns.push({ ...withDist, excludedByDetour: true, route: undefined });
    }
  };

  if (modeSet.has('walk')) {
    const travelKm = computeSurfaceTravelDistanceKm(ctx.origin.lat, ctx.origin.lng, point.lat, point.lng, 'walk');
    const netKm = computeNetworkDistanceKm(ctx.origin.lat, ctx.origin.lng, point.lat, point.lng, 'walk');
    const minutes = (netKm / walkSpeed) * 60;
    const tPercMin = minutes * cfg.walkFactor;
    const eligible = isWithinDetourLimit(travelKm, distanceKm, maxDetourRatio);
    pushCandidate(
      {
        key: 'walk',
        mode: 'walk',
        label: MODE_LABELS.walk,
        minutes,
        modeBreakdown: 'Pješačenje',
        transfersCount: 0,
        walkDistanceM: Math.round(travelKm * 1000),
        summary: `Pješačenje po gradskoj mreži (${formatSpeedHr(walkSpeed)})`,
        route: includeRoute && eligible ? buildDirectRoute(ctx.origin, point, 'walk', minutes) : undefined,
      },
      travelKm,
      tPercMin
    );
  }

  if (modeSet.has('bike')) {
    const travelKm = computeSurfaceTravelDistanceKm(ctx.origin.lat, ctx.origin.lng, point.lat, point.lng, 'bike');
    const netKm = computeNetworkDistanceKm(ctx.origin.lat, ctx.origin.lng, point.lat, point.lng, 'bike');
    const minutes = (netKm / bikeSpeed) * 60;
    const tPercMin = minutes;
    const eligible = isWithinDetourLimit(travelKm, distanceKm, maxDetourRatio);
    pushCandidate(
      {
        key: 'bike',
        mode: 'bike',
        label: MODE_LABELS.bike,
        minutes,
        modeBreakdown: 'Bicikl',
        transfersCount: 0,
        walkDistanceM: 0,
        summary: `Vožnja biciklom po gradskoj mreži (${formatSpeedHr(bikeSpeed)})`,
        route: includeRoute && eligible ? buildDirectRoute(ctx.origin, point, 'bike', minutes) : undefined,
      },
      travelKm,
      tPercMin
    );
  }

  // Samostalni Bajs (hod × walkFactor + otključavanje + vožnja + zaključavanje + hod × walkFactor)
  const maxBajsWalkMin = getMaxBajsWalkMinutes(ctx.maxMinutes);
  const maxBajsWalkKm = (maxBajsWalkMin / 60) * walkSpeed;
  const minWalkMinPerKm = (60 * WALK_DETOUR_FACTOR) / walkSpeed;
  let fastestBajsMin = Infinity;
  let bestBajsPerc = Infinity;
  if (modeSet.has('bajs') && ctx.bajsStandaloneReach && ctx.bajsStandaloneReach.length > 0) {
    interface BajsCandidate {
      drop: BajsDropoffReach;
      walkFrom: number;
      walkFromKm: number;
      total: number;
      totalPerc: number;
    }
    const collectBajsVariants = !spatialIndex;
    const bajsByPair = new Map<string, BajsCandidate>();
    let bestDrop: BajsDropoffReach | null = null;
    let bestWalkFrom = 0;
    let bestWalkFromKm = 0;
    let bestExclDrop: BajsDropoffReach | null = null;
    let bestExclWalkFrom = 0;
    let bestExclWalkFromKm = 0;
    let bestExclPerc = Infinity;
    for (const drop of ctx.bajsStandaloneReach) {
      const dropPerc =
        drop.walkToPickupMin * cfg.walkFactor + drop.unlockMin + drop.rideMin + drop.dockMin;
      if (dropPerc >= bestBajsPerc && !includeRoute && !collectBajsVariants) continue;
      const quickKm = haversineKm(drop.station.lat, drop.station.lng, point.lat, point.lng);
      if (quickKm > maxBajsWalkKm) continue;
      const minWalkPerc = quickKm * minWalkMinPerKm * cfg.walkFactor;
      if (dropPerc + minWalkPerc >= bestBajsPerc && !includeRoute && !collectBajsVariants) continue;
      const walkKm = computeNetworkDistanceKm(
        drop.station.lat,
        drop.station.lng,
        point.lat,
        point.lng,
        'walk'
      );
      const walkMin = (walkKm / walkSpeed) * 60;
      if (walkMin > maxBajsWalkMin) continue;
      const total = drop.arrivalMin + walkMin;
      const walkFromDistKm = computeSurfaceTravelDistanceKm(
        drop.station.lat,
        drop.station.lng,
        point.lat,
        point.lng,
        'walk'
      );
      const totalDistKm = (drop.arrivalDistKm ?? 0) + walkFromDistKm;
      const totalPerc = dropPerc + walkMin * cfg.walkFactor;
      if (isWithinDetourLimit(totalDistKm, distanceKm, maxDetourRatio)) {
        if (
          totalPerc + 1e-6 < bestBajsPerc ||
          (Math.abs(totalPerc - bestBajsPerc) <= 1e-6 && total < fastestBajsMin)
        ) {
          bestBajsPerc = totalPerc;
          fastestBajsMin = total;
          bestDrop = drop;
          bestWalkFrom = walkMin;
          bestWalkFromKm = walkFromDistKm;
        }
        if (collectBajsVariants) {
          const pairKey = `${drop.pickupStation.id}>${drop.station.id}`;
          const prev = bajsByPair.get(pairKey);
          if (!prev || totalPerc + 1e-6 < prev.totalPerc) {
            bajsByPair.set(pairKey, {
              drop,
              walkFrom: walkMin,
              walkFromKm: walkFromDistKm,
              total,
              totalPerc,
            });
          }
        }
      } else if (includeRoute && !bestDrop && totalPerc < bestExclPerc) {
        bestExclPerc = totalPerc;
        bestExclDrop = drop;
        bestExclWalkFrom = walkMin;
        bestExclWalkFromKm = walkFromDistKm;
      }
    }
    if (collectBajsVariants && bajsByPair.size > 0) {
      const sortedBajs = [...bajsByPair.values()].sort(
        (a, b) => a.totalPerc - b.totalPerc || a.total - b.total
      );
      const primary = sortedBajs[0];
      const maxAltPerc = Math.max(primary.totalPerc * 1.85, primary.totalPerc + 15);
      const selected = sortedBajs
        .filter((c, i) => i === 0 || (c.total <= ctx.maxMinutes && c.totalPerc <= maxAltPerc))
        .slice(0, MAX_VARIANTS_PER_MODE);
      selected.forEach((cand, idx) => {
        const variantKey = idx === 0 ? 'bajs' : `bajs#alt-${idx}`;
        const bd = buildBajsStandaloneBreakdown(
          cand.drop,
          cand.walkFrom,
          cand.walkFromKm,
          distanceKm,
          cfg,
          variantKey,
          idx === 0
        );
        if (includeRoute) {
          bd.route = buildBajsStandaloneRoute(ctx.origin, point, cand.drop, cand.walkFrom);
        }
        breakdowns.push(bd);
      });
    } else if (bestDrop) {
      const bd = buildBajsStandaloneBreakdown(bestDrop, bestWalkFrom, bestWalkFromKm, distanceKm, cfg);
      if (includeRoute) {
        bd.route = buildBajsStandaloneRoute(ctx.origin, point, bestDrop, bestWalkFrom);
      }
      breakdowns.push(bd);
    } else if (includeRoute && bestExclDrop) {
      const bd = buildBajsStandaloneBreakdown(
        bestExclDrop,
        bestExclWalkFrom,
        bestExclWalkFromKm,
        distanceKm,
        cfg
      );
      excludedBreakdowns.push({ ...bd, excludedByDetour: true });
    }
  }

  // Javni prijevoz: strogo minimiziranje T_perc uz tvrde limite pješačenja (bus/tram vs. vlak)
  const activeTransit: TransitMode[] = [];
  if (modeSet.has('tram')) activeTransit.push('tram');
  if (modeSet.has('bus')) activeTransit.push('bus');
  if (modeSet.has('rail')) activeTransit.push('rail');
  for (const m of ctx.modes) {
    if (isCustomTransitMode(m) && !activeTransit.includes(m)) {
      activeTransit.push(m);
    }
  }

  const maxTransitWalkMin = getMaxTransitWalkMinutes(ctx.maxMinutes);
  const maxOverallWalkM = Math.max(cfg.maxWalkBusTramM, cfg.maxWalkTrainM);
  const maxEgressKm = Math.min((maxTransitWalkMin / 60) * walkSpeed, maxOverallWalkM / 1000);
  let fastestTransitMin = Infinity;

  if (activeTransit.length > 0 && ctx.reachedStopIds.length > 0) {
    const getHitWalkKm = (h: TransitHit): number =>
      (h.reach.accessWalkKm ?? 0) +
      (h.reach.transferWalkKm ?? 0) +
      (h.egressBajs
        ? (h.egressBajs.walkToPickupKm ?? 0) + (h.egressBajs.walkFromDropoffKm ?? 0)
        : h.egressKm);

    const getReachTPerc = (reach: StopReach): number =>
      reach.tPercMin ??
      reach.accessWalkMin * cfg.walkFactor +
        reach.waitMin * cfg.waitFactor +
        Math.max(0, reach.arrivalMin - reach.accessWalkMin - reach.waitMin - reach.transferWalkMin) +
        reach.transfers * cfg.transferPenaltyMin +
        (reach.accessBajs ? reach.accessBajs.unlockMin + reach.accessBajs.dockMin : 0);

    const collectVariants = !spatialIndex;

    const collectSampleHits = (
      sampleReach: Record<string, StopReach>,
      sampleStopIds: string[],
      sampleBajsEgress?: TransitBajsEgressReach[],
      useIndex?: StopSpatialIndex,
      sampleAlts?: Record<string, StopReach[]>
    ): {
      bestBySig: Record<string, TransitHit>;
      bestCombosBySig: Record<string, Record<string, TransitHit>>;
      exclBySig: Record<string, TransitHit>;
    } => {
      const bestBySig: Record<string, TransitHit> = {};
      const bestPercBySig: Record<string, number> = {};
      const bestCombosBySig: Record<string, Record<string, TransitHit>> = {};
      const bestPercByCombo = new Map<string, number>();
      const exclBySig: Record<string, TransitHit> = {};
      const exclPercBySig: Record<string, number> = {};

      const recordComboHit = (sig: string, hit: TransitHit) => {
        if (!collectVariants) return;
        const comboKey = buildReachComboKey(hit.reach, hit.egressBajs);
        const fullKey = `${sig}@@${comboKey}`;
        const prevPerc = bestPercByCombo.get(fullKey) ?? Infinity;
        let bucket = bestCombosBySig[sig];
        const prevHit = bucket?.[comboKey];
        if (
          hit.tPercMin + 1e-6 < prevPerc ||
          (Math.abs(hit.tPercMin - prevPerc) <= 1e-6 && hit.total < (prevHit?.total ?? Infinity))
        ) {
          bestPercByCombo.set(fullKey, hit.tPercMin);
          if (!bucket) {
            bucket = {};
            bestCombosBySig[sig] = bucket;
          }
          bucket[comboKey] = hit;
        }
      };

      const visitStop = (
        stopId: string,
        stopLat: number,
        stopLng: number,
        stopName: string,
        reach: StopReach,
        targetSig?: string
      ) => {
        const used: SharedTransitMode[] =
          reach.usedModes && reach.usedModes.length > 0 ? [...reach.usedModes] : [reach.mode];
        if (reach.accessBajs) used.push('bajs');
        const sig = targetSig ?? getSignatureForModes(used);
        const basePerc = getReachTPerc(reach);
        const curLimitPerc = collectVariants
          ? (bestPercByCombo.get(`${sig}@@${buildReachComboKey(reach)}`) ?? Infinity)
          : (bestPercBySig[sig] ?? Infinity);
        if (basePerc >= curLimitPerc) return;
        const stopMaxWalkM = getStopEgressMaxWalkMeters(reach, cfg);
        const quickKm = haversineKm(stopLat, stopLng, point.lat, point.lng);
        if (quickKm > maxEgressKm || quickKm * 1000 > stopMaxWalkM) return;
        const minPossibleEgressKm = quickKm * WALK_DETOUR_FACTOR;
        const minPossibleEgress = (minPossibleEgressKm / walkSpeed) * 60;
        if (minPossibleEgress > maxTransitWalkMin) return;
        if (basePerc + minPossibleEgress * cfg.walkFactor >= curLimitPerc) return;
        const egressNetKm = computeNetworkDistanceKm(stopLat, stopLng, point.lat, point.lng, 'walk');
        if (egressNetKm * 1000 > stopMaxWalkM) return;
        const egressMin = (egressNetKm / walkSpeed) * 60;
        if (egressMin > maxTransitWalkMin) return;
        const total = reach.arrivalMin + egressMin;
        const egressDistKm = computeSurfaceTravelDistanceKm(stopLat, stopLng, point.lat, point.lng, 'walk');
        const totalDistanceKm = (reach.distanceKm ?? 0) + egressDistKm;
        const totalPerc = basePerc + egressMin * cfg.walkFactor;
        if (isWithinDetourLimit(totalDistanceKm, distanceKm, maxDetourRatio)) {
          const hit: TransitHit = {
            total,
            tPercMin: totalPerc,
            egressMin,
            egressKm: egressDistKm,
            totalDistanceKm,
            stopId,
            stopName,
            reach,
          };
          const sigLimitPerc = bestPercBySig[sig] ?? Infinity;
          if (
            totalPerc + 1e-6 < sigLimitPerc ||
            (Math.abs(totalPerc - sigLimitPerc) <= 1e-6 && total < (bestBySig[sig]?.total ?? Infinity))
          ) {
            bestPercBySig[sig] = totalPerc;
            bestBySig[sig] = hit;
          }
          recordComboHit(sig, hit);
        } else if (includeRoute && !bestBySig[sig]) {
          const prevExclPerc = exclPercBySig[sig] ?? Infinity;
          if (totalPerc < prevExclPerc) {
            exclPercBySig[sig] = totalPerc;
            exclBySig[sig] = {
              total,
              tPercMin: totalPerc,
              egressMin,
              egressKm: egressDistKm,
              totalDistanceKm,
              stopId,
              stopName,
              reach,
            };
          }
        }
      };

      if (useIndex) {
        const bx = Math.floor(point.lat / useIndex.cellSize);
        const by = Math.floor(point.lng / useIndex.cellSize);
        const radiusCells = Math.ceil(maxEgressKm / (useIndex.cellSize * 77.5));
        for (let dx = -radiusCells; dx <= radiusCells; dx++) {
          for (let dy = -radiusCells; dy <= radiusCells; dy++) {
            const list = useIndex.buckets[`${bx + dx},${by + dy}`];
            if (!list) continue;
            for (const item of list) {
              visitStop(item.id, item.lat, item.lng, ctx.dataset.stopsById[item.id]?.name ?? '', item.reach);
            }
          }
        }
      } else {
        for (const id of sampleStopIds) {
          const stop = ctx.dataset.stopsById[id];
          const reach = sampleReach[id];
          if (stop && reach) {
            visitStop(id, stop.lat, stop.lng, stop.name, reach);
            const altList = sampleAlts?.[id];
            if (altList && altList.length > 0) {
              for (const altReach of altList) {
                visitStop(id, stop.lat, stop.lng, stop.name, altReach);
              }
            }
          }
        }
      }

      // Opcionalni odlazak sa stajališta Bajsom (zadnja milja — strogo najbliža JPP stanica ≤ 300 m)
      if (ctx.useBajsForTransit && sampleBajsEgress && sampleBajsEgress.length > 0) {
        for (const item of sampleBajsEgress) {
          const used: SharedTransitMode[] =
            item.stopReach.usedModes && item.stopReach.usedModes.length > 0
              ? [...item.stopReach.usedModes, 'bajs']
              : [item.stopReach.mode, 'bajs'];
          const sig = getSignatureForModes(used);
          const basePerc =
            getReachTPerc(item.stopReach) +
            item.bajs.walkToPickupMin * cfg.walkFactor +
            item.bajs.unlockMin +
            item.bajs.rideMin +
            item.bajs.dockMin;
          const comboBaseKey = `${sig}@@${buildReachComboKey(item.stopReach, {
            ...item.bajs,
            walkFromDropoffMin: 0,
            totalMin: 0,
          })}`;
          const curLimitPerc = collectVariants
            ? (bestPercByCombo.get(comboBaseKey) ?? Infinity)
            : (bestPercBySig[sig] ?? Infinity);
          if (basePerc >= curLimitPerc) continue;
          const quickKm = haversineKm(item.station.lat, item.station.lng, point.lat, point.lng);
          if (quickKm > maxBajsWalkKm) continue;
          const minWalkMin = ((quickKm * WALK_DETOUR_FACTOR) / walkSpeed) * 60;
          if (minWalkMin > maxBajsWalkMin) continue;
          if (basePerc + minWalkMin * cfg.walkFactor >= curLimitPerc) continue;
          const walkKm = computeNetworkDistanceKm(
            item.station.lat,
            item.station.lng,
            point.lat,
            point.lng,
            'walk'
          );
          const walkMin = (walkKm / walkSpeed) * 60;
          if (walkMin > maxBajsWalkMin) continue;
          const total = item.arrivalMin + walkMin;
          const walkFromDistKm = computeSurfaceTravelDistanceKm(
            item.station.lat,
            item.station.lng,
            point.lat,
            point.lng,
            'walk'
          );
          const totalDistanceKm = (item.arrivalDistKm ?? 0) + walkFromDistKm;
          const totalPerc = basePerc + walkMin * cfg.walkFactor;
          const withinDetour = isWithinDetourLimit(totalDistanceKm, distanceKm, maxDetourRatio);
          const prevExclPerc = exclPercBySig[sig] ?? Infinity;
          if (
            (withinDetour && totalPerc < curLimitPerc) ||
            (!withinDetour && includeRoute && !bestBySig[sig] && totalPerc < prevExclPerc)
          ) {
            const egressBajs: BajsLeg = {
              ...item.bajs,
              walkFromDropoffMin: walkMin,
              walkFromDropoffKm: walkFromDistKm,
              totalMin:
                item.bajs.walkToPickupMin +
                item.bajs.unlockMin +
                item.bajs.rideMin +
                item.bajs.dockMin +
                walkMin,
              totalDistanceKm: (item.bajs.walkToPickupKm ?? 0) + (item.bajs.rideKm ?? 0) + walkFromDistKm,
            };
            const hit: TransitHit = {
              total,
              tPercMin: totalPerc,
              egressMin: 0,
              egressKm: 0,
              totalDistanceKm,
              stopId: item.stopId,
              stopName: item.stopName,
              reach: item.stopReach,
              egressBajs,
            };
            if (withinDetour) {
              if (totalPerc < (bestPercBySig[sig] ?? Infinity)) {
                bestPercBySig[sig] = totalPerc;
                bestBySig[sig] = hit;
              }
              recordComboHit(sig, hit);
            } else {
              exclPercBySig[sig] = totalPerc;
              exclBySig[sig] = hit;
            }
          }
        }
      }

      return { bestBySig, bestCombosBySig, exclBySig };
    };

    interface WindowAggStat {
      avgMin: number;
      avgPerc: number;
      avgDistKm: number;
      minMin: number;
      maxMin: number;
      count: number;
    }

    const bestBySignature: Record<string, TransitHit> = {};
    const bestCombosBySignature: Record<string, Record<string, TransitHit>> = {};
    const bestExcludedBySignature: Record<string, TransitHit> = {};
    const windowStatsBySig: Record<string, WindowAggStat> = {};
    const windowStatsByVariantKey: Record<string, WindowAggStat> = {};
    const windowExclStatsBySig: Record<string, WindowAggStat> = {};

    const useWindowSamples =
      !spatialIndex && ctx.transitWindowSamples && ctx.transitWindowSamples.length > 0;

    if (useWindowSamples && ctx.transitWindowSamples) {
      const sampleHitsBySig = new Map<string, TransitHit[]>();
      const sampleHitsByVariant = new Map<string, TransitHit[]>();
      const sampleExclBySig = new Map<string, TransitHit[]>();
      for (const sample of ctx.transitWindowSamples) {
        const res = collectSampleHits(
          sample.transitReach,
          sample.reachedStopIds,
          sample.bajsTransitEgressReach,
          undefined,
          sample.transitReachAlts
        );
        for (const [sig, hit] of Object.entries(res.bestBySig)) {
          let list = sampleHitsBySig.get(sig);
          if (!list) {
            list = [];
            sampleHitsBySig.set(sig, list);
          }
          list.push(hit);
        }
        if (collectVariants) {
          for (const [sig, comboMap] of Object.entries(res.bestCombosBySig)) {
            for (const [comboKey, hit] of Object.entries(comboMap)) {
              const vKey = `${sig}@@${comboKey}`;
              let list = sampleHitsByVariant.get(vKey);
              if (!list) {
                list = [];
                sampleHitsByVariant.set(vKey, list);
              }
              list.push(hit);
            }
          }
        }
        for (const [sig, hit] of Object.entries(res.exclBySig)) {
          let list = sampleExclBySig.get(sig);
          if (!list) {
            list = [];
            sampleExclBySig.set(sig, list);
          }
          list.push(hit);
        }
      }

      const pickRepresentativeHit = (
        hits: TransitHit[]
      ): { rep: TransitHit; stat: WindowAggStat } => {
        let sumMin = 0;
        let sumPerc = 0;
        let sumDist = 0;
        let minMin = Infinity;
        let maxMin = -Infinity;
        for (const h of hits) {
          sumMin += h.total;
          sumPerc += h.tPercMin;
          sumDist += h.totalDistanceKm;
          if (h.total < minMin) minMin = h.total;
          if (h.total > maxMin) maxMin = h.total;
        }
        const avgMin = sumMin / hits.length;
        const avgPerc = sumPerc / hits.length;
        const avgDistKm = sumDist / hits.length;
        let rep = hits[0];
        let bestDiff = Math.abs(rep.tPercMin - avgPerc);
        let bestWalkKm = getHitWalkKm(rep);
        for (let i = 1; i < hits.length; i++) {
          const diff = Math.abs(hits[i].tPercMin - avgPerc);
          const walkKm = getHitWalkKm(hits[i]);
          if (
            diff + 1e-6 < bestDiff ||
            (Math.abs(diff - bestDiff) <= 1e-6 && walkKm + 1e-6 < bestWalkKm)
          ) {
            bestDiff = diff;
            bestWalkKm = walkKm;
            rep = hits[i];
          }
        }
        return { rep, stat: { avgMin, avgPerc, avgDistKm, minMin, maxMin, count: hits.length } };
      };

      const aggregateHits = (
        src: Map<string, TransitHit[]>,
        targetHits: Record<string, TransitHit>,
        targetStats: Record<string, WindowAggStat>
      ) => {
        for (const [sig, hits] of src.entries()) {
          if (hits.length === 0) continue;
          const { rep, stat } = pickRepresentativeHit(hits);
          targetHits[sig] = rep;
          targetStats[sig] = stat;
        }
      };

      aggregateHits(sampleHitsBySig, bestBySignature, windowStatsBySig);
      aggregateHits(sampleExclBySig, bestExcludedBySignature, windowExclStatsBySig);

      if (collectVariants) {
        for (const [vKey, hits] of sampleHitsByVariant.entries()) {
          if (hits.length === 0) continue;
          const sepIdx = vKey.indexOf('@@');
          if (sepIdx < 0) continue;
          const sig = vKey.slice(0, sepIdx);
          const comboKey = vKey.slice(sepIdx + 2);
          const { rep, stat } = pickRepresentativeHit(hits);
          if (!bestCombosBySignature[sig]) bestCombosBySignature[sig] = {};
          bestCombosBySignature[sig][comboKey] = rep;
          windowStatsByVariantKey[vKey] = stat;
        }
      }
    } else {
      const single = collectSampleHits(
        ctx.transitReach,
        ctx.reachedStopIds,
        ctx.bajsTransitEgressReach,
        spatialIndex,
        ctx.transitReachAlts
      );
      Object.assign(bestBySignature, single.bestBySig);
      Object.assign(bestCombosBySignature, single.bestCombosBySig);
      Object.assign(bestExcludedBySignature, single.exclBySig);
    }

    // Pri kliku: dodaj čisto pješačke/pojedinačne modove javnog prijevoza radi izravne usporedbe
    if (!spatialIndex) {
      let bestOverallPerc = Infinity;
      let anyBajsHit = false;
      for (const [sig, h] of Object.entries(bestBySignature)) {
        const st = windowStatsBySig[sig];
        const effPerc = st ? st.avgPerc : h.tPercMin;
        if (effPerc < bestOverallPerc) bestOverallPerc = effPerc;
        if (h.reach.accessBajs || h.egressBajs) anyBajsHit = true;
      }
      if (!anyBajsHit) {
        for (const h of Object.values(bestExcludedBySignature)) {
          if (h.reach.accessBajs || h.egressBajs) {
            anyBajsHit = true;
            break;
          }
        }
      }

      const addComparisonReach = (cached: CachedTransitReach, forcedSig?: string) => {
        const visitCompReach = (id: string, reach: StopReach) => {
          const stop = ctx.dataset.stopsById[id];
          if (!stop) return;
          const used: SharedTransitMode[] =
            reach.usedModes && reach.usedModes.length > 0 ? [...reach.usedModes] : [reach.mode];
          if (reach.accessBajs) used.push('bajs');
          const sig = forcedSig ?? getSignatureForModes(used);
          const comboKey = buildReachComboKey(reach);
          const existingCombo = bestCombosBySignature[sig]?.[comboKey];
          const curPerc = existingCombo ? existingCombo.tPercMin : Infinity;
          const basePerc = getReachTPerc(reach);
          if (basePerc >= curPerc) return;
          const stopMaxWalkM = getStopEgressMaxWalkMeters(reach, cfg);
          const quickKm = haversineKm(stop.lat, stop.lng, point.lat, point.lng);
          if (quickKm > maxEgressKm || quickKm * 1000 > stopMaxWalkM) return;
          const minPossibleEgress = ((quickKm * WALK_DETOUR_FACTOR) / walkSpeed) * 60;
          if (minPossibleEgress > maxTransitWalkMin) return;
          if (basePerc + minPossibleEgress * cfg.walkFactor >= curPerc) return;
          const egressNetKm = computeNetworkDistanceKm(stop.lat, stop.lng, point.lat, point.lng, 'walk');
          if (egressNetKm * 1000 > stopMaxWalkM) return;
          const egressMin = (egressNetKm / walkSpeed) * 60;
          if (egressMin > maxTransitWalkMin) return;
          const total = reach.arrivalMin + egressMin;
          const egressDistKm = computeSurfaceTravelDistanceKm(stop.lat, stop.lng, point.lat, point.lng, 'walk');
          const totalDistanceKm = (reach.distanceKm ?? 0) + egressDistKm;
          const totalPerc = basePerc + egressMin * cfg.walkFactor;
          if (isWithinDetourLimit(totalDistanceKm, distanceKm, maxDetourRatio)) {
            const hit: TransitHit = {
              total,
              tPercMin: totalPerc,
              egressMin,
              egressKm: egressDistKm,
              totalDistanceKm,
              stopId: id,
              stopName: stop.name,
              reach,
            };
            const cur = bestBySignature[sig];
            if (totalPerc < (cur?.tPercMin ?? Infinity) && (!windowStatsBySig[sig] || !cur)) {
              bestBySignature[sig] = hit;
            }
            if (!windowStatsByVariantKey[`${sig}@@${comboKey}`]) {
              if (!bestCombosBySignature[sig]) bestCombosBySignature[sig] = {};
              if (!existingCombo || totalPerc < existingCombo.tPercMin) {
                bestCombosBySignature[sig][comboKey] = hit;
              }
            }
          }
        };

        for (const [id, reach] of Object.entries(cached.reach)) {
          visitCompReach(id, reach);
          const altList = cached.alts[id];
          if (altList && altList.length > 0) {
            for (const altReach of altList) {
              visitCompReach(id, altReach);
            }
          }
        }
      };

      if (ctx.useBajsForTransit && anyBajsHit) {
        const walkOnlyReach = getOrComputeWalkOnlyTransitReach(ctx, activeTransit);
        addComparisonReach(walkOnlyReach);
      }

      if (activeTransit.length >= 2 && cfg.maxTransfers > 0) {
        for (const tm of activeTransit) {
          const cur = bestBySignature[tm];
          if (cur) {
            const st = windowStatsBySig[tm];
            const curPerc = st ? st.avgPerc : cur.tPercMin;
            if (curPerc <= bestOverallPerc + 1e-6) continue;
          }
          const singleReach = getOrComputeSingleModeReach(ctx, tm);
          addComparisonReach(singleReach, tm);
        }
      }
    }

    let bajsStationsById: Record<string, BajsStation> | null = null;
    if (includeRoute && ctx.bajsDataset && ctx.bajsDataset.stations.length > 0) {
      bajsStationsById = {};
      for (const s of ctx.bajsDataset.stations) bajsStationsById[s.id] = s;
    }

    const applyWindowAverage = (
      bd: ModeBreakdown,
      st: WindowAggStat
    ) => {
      const prevMin = bd.minutes;
      const delta = st.avgMin - prevMin;
      bd.minutes = st.avgMin;
      bd.tRealMin = st.avgMin;
      bd.tPercMin = st.avgPerc;
      bd.costScore = st.avgPerc;
      bd.travelDistanceKm = st.avgDistKm;
      bd.detourRatio = distanceKm > 1e-6 ? st.avgDistKm / distanceKm : 1;
      bd.windowRangeLabel = departureWindowLabel;
      bd.windowSampleCount = st.count;
      bd.windowMinMinutes = st.minMin;
      bd.windowMaxMinutes = st.maxMin;

      if (Math.abs(delta) > 1e-9) {
        let appliedToWait = false;
        if (bd.steps && bd.steps.length > 0) {
          const waitIdx = bd.steps.findIndex((s) => s.kind === 'wait');
          if (waitIdx >= 0 && bd.steps[waitIdx].minutes + delta >= 0) {
            const nextSteps = bd.steps.slice();
            nextSteps[waitIdx] = {
              ...nextSteps[waitIdx],
              minutes: nextSteps[waitIdx].minutes + delta,
            };
            bd.steps = nextSteps;
            bd.totalWaitTransferMin = Math.max(0, (bd.totalWaitTransferMin ?? 0) + delta);
            appliedToWait = true;
          } else if (delta > 0) {
            bd.steps = [
              ...bd.steps,
              { label: 'Prilagodba prozora polazaka', minutes: delta, kind: 'wait' },
            ];
            bd.totalWaitTransferMin = Math.max(0, (bd.totalWaitTransferMin ?? 0) + delta);
            appliedToWait = true;
          }
        }
        if (!appliedToWait && prevMin > 1e-6) {
          const factor = st.avgMin / prevMin;
          if (bd.steps) {
            bd.steps = bd.steps.map((s) => ({ ...s, minutes: s.minutes * factor }));
          }
          if (bd.transitModeSummaries) {
            bd.transitModeSummaries = bd.transitModeSummaries.map((m) => ({
              ...m,
              rideMin: m.rideMin * factor,
            }));
          }
          if (bd.totalWalkMin !== undefined) bd.totalWalkMin *= factor;
          if (bd.totalWaitTransferMin !== undefined) bd.totalWaitTransferMin *= factor;
          if (bd.totalUnlockDockMin !== undefined) bd.totalUnlockDockMin *= factor;
        }
      }
    };

    const emitTransitBreakdown = (
      sig: string,
      hit: TransitHit,
      st: WindowAggStat | undefined,
      variantKey: string | undefined,
      isPrimary: boolean
    ) => {
      const bd = buildTransitBreakdown(hit, sig, distanceKm, ctx.customSystems, variantKey, isPrimary);
      if (st) {
        applyWindowAverage(bd, st);
      }
      if (bd.minutes < fastestTransitMin) fastestTransitMin = bd.minutes;
      if (includeRoute) {
        bd.route = buildTransitRoute(
          ctx.origin,
          point,
          hit,
          ctx.dataset,
          bajsStationsById ?? {},
          bd.mode,
          ctx.customSystems
        );
      }
      breakdowns.push(bd);
    };

    const allSigs = new Set<string>([
      ...Object.keys(bestBySignature),
      ...Object.keys(bestCombosBySignature),
    ]);
    for (const sig of allSigs) {
      if (collectVariants) {
        const comboMap = bestCombosBySignature[sig];
        const entries = comboMap ? Object.entries(comboMap) : [];
        if (entries.length > 0) {
          const ranked = entries
            .map(([comboKey, hit]) => {
              const st = windowStatsByVariantKey[`${sig}@@${comboKey}`];
              return {
                comboKey,
                hit,
                st,
                effPerc: st ? st.avgPerc : hit.tPercMin,
                effReal: st ? st.avgMin : hit.total,
                walkKm: getHitWalkKm(hit),
              };
            })
            .sort(
              (a, b) =>
                a.effPerc - b.effPerc || a.effReal - b.effReal || a.walkKm - b.walkKm
            );
          const primary = ranked[0];
          const maxAltPerc = Math.max(primary.effPerc * 1.85, primary.effPerc + 15);
          const selected = ranked
            .filter(
              (item, idx) =>
                idx === 0 || (item.effReal <= ctx.maxMinutes && item.effPerc <= maxAltPerc)
            )
            .slice(0, MAX_VARIANTS_PER_MODE);
          selected.forEach((item, idx) => {
            const variantKey = idx === 0 ? `transit:${sig}` : `transit:${sig}#alt-${idx}`;
            emitTransitBreakdown(sig, item.hit, item.st, variantKey, idx === 0);
          });
          continue;
        }
      }

      const fallbackHit = bestBySignature[sig];
      if (fallbackHit) {
        emitTransitBreakdown(sig, fallbackHit, windowStatsBySig[sig], `transit:${sig}`, true);
      }
    }

    if (includeRoute) {
      for (const [sig, hit] of Object.entries(bestExcludedBySignature)) {
        if (bestBySignature[sig]) continue;
        const bd = buildTransitBreakdown(hit, sig, distanceKm, ctx.customSystems);
        const st = windowExclStatsBySig[sig];
        if (st) {
          applyWindowAverage(bd, st);
        }
        excludedBreakdowns.push({ ...bd, excludedByDetour: true });
      }
    }
  }

  // Izravno pješačenje unutar praga kad je odabran JGP ili Bajs (bez gumba Pješak)
  const needsWalkFallback = (activeTransit.length > 0 || modeSet.has('bajs')) && !modeSet.has('walk');
  const maxTransitAccessLimitM =
    activeTransit.length > 0
      ? activeTransit.every((m) => m === 'rail')
        ? cfg.maxWalkTrainM
        : cfg.maxWalkBusTramM
      : Infinity;
  const fallbackWalkMaxMin = activeTransit.length > 0 ? maxTransitWalkMin : maxBajsWalkMin;
  const fallbackWalkMaxKm = Math.min(
    (fallbackWalkMaxMin / 60) * walkSpeed,
    maxTransitAccessLimitM / 1000
  );
  if (needsWalkFallback && distanceKm <= fallbackWalkMaxKm) {
    const travelKm = computeSurfaceTravelDistanceKm(ctx.origin.lat, ctx.origin.lng, point.lat, point.lng, 'walk');
    const netKm = computeNetworkDistanceKm(ctx.origin.lat, ctx.origin.lng, point.lat, point.lng, 'walk');
    const directMin = (netKm / walkSpeed) * 60;
    const directPerc = directMin * cfg.walkFactor;
    if (
      netKm * 1000 <= maxTransitAccessLimitM &&
      directMin <= fallbackWalkMaxMin &&
      directMin < Math.min(fastestTransitMin, fastestBajsMin) &&
      isWithinDetourLimit(travelKm, distanceKm, maxDetourRatio)
    ) {
      breakdowns.push({
        key: 'walk',
        mode: 'walk',
        label: MODE_LABELS.walk,
        minutes: directMin,
        tRealMin: directMin,
        tPercMin: directPerc,
        costScore: directPerc,
        modeBreakdown: 'Pješačenje',
        transfersCount: 0,
        walkDistanceM: Math.round(travelKm * 1000),
        travelDistanceKm: travelKm,
        detourRatio: distanceKm > 1e-6 ? travelKm / distanceKm : 1,
        summary: `Izravno pješačenje (${formatSpeedHr(walkSpeed)}) · uključeno uz ${activeTransit.length > 0 ? 'javni prijevoz' : 'Bajs'}`,
        steps: [{ label: 'Izravno pješačenje', minutes: directMin, distanceKm: travelKm, kind: 'walk' }],
        route: includeRoute ? buildDirectRoute(ctx.origin, point, 'walk', directMin) : undefined,
      });
    }
  }

  if (modeSet.has('car')) {
    const info = getTrafficRegimeInfo(ctx.departureMinutes, ctx.regime);
    const localSpeed = LOCAL_CAR_SPEED_KMH * (0.5 + 0.5 * info.carSpeedFactor);
    const startupMin = Math.max(0, cfg.carParkingPenaltyMin);

    let bestRawMin = Infinity;
    let bestDistKm = 0;
    let bestExitId: string | null = null;
    let exclRawMin = Infinity;
    let exclDistKm = 0;

    const considerCar = (rawMin: number, totalDistKm: number, exitId: string | null) => {
      if (isWithinDetourLimit(totalDistKm, distanceKm, maxDetourRatio)) {
        if (rawMin < bestRawMin) {
          bestRawMin = rawMin;
          bestDistKm = totalDistKm;
          bestExitId = exitId;
        }
      } else if (includeRoute && rawMin < exclRawMin) {
        exclRawMin = rawMin;
        exclDistKm = totalDistKm;
      }
    };

    const directTravelKm = computeSurfaceTravelDistanceKm(ctx.origin.lat, ctx.origin.lng, point.lat, point.lng, 'car');
    const directNetKm = computeNetworkDistanceKm(ctx.origin.lat, ctx.origin.lng, point.lat, point.lng, 'car');
    considerCar(startupMin + (directNetKm / localSpeed) * 60, directTravelKm, null);

    for (const [nodeId, nodeTime] of Object.entries(ctx.roadReach)) {
      const node = ZAGREB_ROAD_NODES_BY_ID[nodeId];
      if (!node) continue;
      const quickKm = haversineKm(node.lat, node.lng, point.lat, point.lng);
      if (quickKm > 25) continue;
      const egressNetKm = computeNetworkDistanceKm(node.lat, node.lng, point.lat, point.lng, 'car');
      const totalMin = nodeTime + (egressNetKm / localSpeed) * 60;
      const nodeDistKm =
        ctx.roadDist?.[nodeId] ??
        computeSurfaceTravelDistanceKm(ctx.origin.lat, ctx.origin.lng, node.lat, node.lng, 'car');
      const egressTravelKm = computeSurfaceTravelDistanceKm(node.lat, node.lng, point.lat, point.lng, 'car');
      considerCar(totalMin, nodeDistKm + egressTravelKm, nodeId);
    }

    const calibrated = ctx.trafficAnchors.length > 0;
    const carSummary = calibrated
      ? 'Kalibrirano putem Google Maps Routes API prometa'
      : `Simulirana cestovna mreža Zagreba (uključeno parkiranje ${startupMin.toFixed(0)} min)`;

    if (Number.isFinite(bestRawMin)) {
      const minutes = calibrated ? applyIdwCalibration(bestRawMin, point, ctx.trafficAnchors) : bestRawMin;
      const rawCarBudget = calibrated ? Math.min(130, ctx.maxMinutes * 1.4) : ctx.maxMinutes;
      breakdowns.push({
        key: 'car',
        mode: 'car',
        label: MODE_LABELS.car,
        minutes,
        tRealMin: minutes,
        tPercMin: minutes,
        costScore: minutes,
        modeBreakdown: 'Automobil + parkiranje',
        transfersCount: 0,
        walkDistanceM: 0,
        travelDistanceKm: bestDistKm,
        detourRatio: distanceKm > 1e-6 ? bestDistKm / distanceKm : 1,
        summary: carSummary,
        calibratedWithGoogle: calibrated,
        route: includeRoute
          ? buildCarRoute(
              ctx.origin,
              point,
              ctx.departureMinutes,
              ctx.regime,
              rawCarBudget,
              minutes,
              bestExitId,
              startupMin
            )
          : undefined,
      });
    } else if (includeRoute && Number.isFinite(exclRawMin)) {
      const minutes = calibrated ? applyIdwCalibration(exclRawMin, point, ctx.trafficAnchors) : exclRawMin;
      excludedBreakdowns.push({
        key: 'car',
        mode: 'car',
        label: MODE_LABELS.car,
        minutes,
        tRealMin: minutes,
        tPercMin: minutes,
        costScore: minutes,
        modeBreakdown: 'Automobil + parkiranje',
        transfersCount: 0,
        walkDistanceM: 0,
        travelDistanceKm: exclDistKm,
        detourRatio: distanceKm > 1e-6 ? exclDistKm / distanceKm : 1,
        excludedByDetour: true,
        summary: carSummary,
        calibratedWithGoogle: calibrated,
      });
    }
  }

  // Strogi odabir optimalne opcije isključivo prema minimiziranju T_perc
  const compareByTPerc = (a: ModeBreakdown, b: ModeBreakdown): number => {
    const pa = a.tPercMin ?? a.costScore ?? a.minutes;
    const pb = b.tPercMin ?? b.costScore ?? b.minutes;
    if (Math.abs(pa - pb) > 1e-6) return pa - pb;
    const ra = a.tRealMin ?? a.minutes;
    const rb = b.tRealMin ?? b.minutes;
    if (Math.abs(ra - rb) > 1e-6) return ra - rb;
    return (a.walkDistanceM ?? 0) - (b.walkDistanceM ?? 0);
  };
  breakdowns.sort(compareByTPerc);
  excludedBreakdowns.sort(compareByTPerc);
  const best = breakdowns[0];
  if (!best) {
    return {
      lat: point.lat,
      lng: point.lng,
      bestMinutes: Infinity,
      bestTRealMin: Infinity,
      bestTPercMin: Infinity,
      bestMode: 'walk',
      distanceWeightMinPerKm: distanceWeight,
      routingConfig: cfg,
      departureWindowLabel: activeTransit.length > 0 ? departureWindowLabel : undefined,
      band: null,
      distanceKm,
      maxAllowedDistanceKm,
      maxDetourPercent,
      breakdowns: [],
      excludedBreakdowns: excludedBreakdowns.length > 0 ? excludedBreakdowns : undefined,
      isReachable: false,
    };
  }

  const bestReal = best.tRealMin ?? best.minutes;
  const bestPerc = best.tPercMin ?? best.costScore ?? bestReal;
  const band = getBandForMinutes(bestReal, ctx.maxMinutes);
  return {
    lat: point.lat,
    lng: point.lng,
    bestMinutes: bestReal,
    bestTRealMin: bestReal,
    bestTPercMin: bestPerc,
    bestMode: best.mode,
    bestTravelDistanceKm: best.travelDistanceKm,
    bestCostScore: bestPerc,
    distanceWeightMinPerKm: distanceWeight,
    routingConfig: cfg,
    departureWindowLabel: activeTransit.length > 0 ? departureWindowLabel : undefined,
    band,
    distanceKm,
    maxAllowedDistanceKm,
    maxDetourPercent,
    breakdowns,
    excludedBreakdowns: excludedBreakdowns.length > 0 ? excludedBreakdowns : undefined,
    isReachable: band !== null,
  };
}

/** O(1) pronalaženje indeksa heksagona i pojasa za zadanu koordinatu */
export function snapLatLngToHexCell(
  lat: number,
  lng: number,
  lookup: HexGridLookup
): { col: number; row: number; bandIndex: number } | null {
  const x = (lng - lookup.originLng) * lookup.kmPerDegLng;
  const y = (lat - lookup.originLat) * KM_PER_DEG_LAT;
  const qf = ((2 / 3) * x) / lookup.radiusKm;
  const rf = ((-1 / 3) * x + (SQRT3 / 3) * y) / lookup.radiusKm;
  const sf = -qf - rf;

  let q = Math.round(qf);
  let r = Math.round(rf);
  const s = Math.round(sf);
  const qDiff = Math.abs(q - qf);
  const rDiff = Math.abs(r - rf);
  const sDiff = Math.abs(s - sf);
  if (qDiff > rDiff && qDiff > sDiff) {
    q = -r - s;
  } else if (rDiff > sDiff) {
    r = -q - s;
  }

  const col = q;
  const row = r + ((q - (q & 1)) >> 1);
  const ci = col - lookup.minCol;
  const ri = row - lookup.minRow;
  if (ci < 0 || ci >= lookup.cols || ri < 0 || ri >= lookup.rows) return null;
  return { col, row, bandIndex: lookup.bands[ri * lookup.cols + ci] };
}

/** Vraća zatvoreni GeoJSON prsten ([lng, lat]) pravilnog heksagona za (col, row) */
export function getHexGeoJsonRing(col: number, row: number, lookup: HexGridLookup): Position[] {
  const cx = col * lookup.radiusKm * HEX_DX_FACTOR;
  const cy = (row + (col & 1) * 0.5) * lookup.radiusKm * SQRT3;
  const invLng = 1 / lookup.kmPerDegLng;
  const invLat = 1 / KM_PER_DEG_LAT;
  const ring: Position[] = new Array(7);
  for (let k = 0; k < 6; k++) {
    ring[k] = [
      lookup.originLng + (cx + lookup.radiusKm * HEX_COS60[k]) * invLng,
      lookup.originLat + (cy + lookup.radiusKm * HEX_SIN60[k]) * invLat,
    ];
  }
  ring[6] = [ring[0][0], ring[0][1]];
  return ring;
}

/** Vraća vrhove heksagona kao [lat, lng] parove za brzo isticanje na Leaflet karti */
export function getHexLatLngsForCell(
  col: number,
  row: number,
  lookup: HexGridLookup
): Array<[number, number]> {
  const cx = col * lookup.radiusKm * HEX_DX_FACTOR;
  const cy = (row + (col & 1) * 0.5) * lookup.radiusKm * SQRT3;
  const invLng = 1 / lookup.kmPerDegLng;
  const invLat = 1 / KM_PER_DEG_LAT;
  const pts: Array<[number, number]> = new Array(6);
  for (let k = 0; k < 6; k++) {
    pts[k] = [
      lookup.originLat + (cy + lookup.radiusKm * HEX_SIN60[k]) * invLat,
      lookup.originLng + (cx + lookup.radiusKm * HEX_COS60[k]) * invLng,
    ];
  }
  return pts;
}

/** Procjenjuje maksimalni radijus pretrage (km) i korak točaka za glatke isoband konture */
function chooseIsobandParams(
  modes: TransportMode[],
  maxMinutes: number,
  transitExtentKm: number | undefined,
  walkSpeedKmh: number,
  bikeSpeedKmh: number
): { radiusKm: number; pointStepKm: number } {
  const hasCar = modes.includes('car');
  const hasBike = modes.includes('bike');
  const hasWalk = modes.includes('walk');
  let maxSpeedKmPerMin = 0;
  for (const m of modes) {
    if (m === 'walk') maxSpeedKmPerMin = Math.max(maxSpeedKmPerMin, walkSpeedKmh / 60 + 0.01);
    if (m === 'bike' || m === 'bajs') maxSpeedKmPerMin = Math.max(maxSpeedKmPerMin, bikeSpeedKmh / 60);
    if (m === 'tram') maxSpeedKmPerMin = Math.max(maxSpeedKmPerMin, 0.36);
    if (m === 'bus') maxSpeedKmPerMin = Math.max(maxSpeedKmPerMin, 0.44);
    if (m === 'rail') maxSpeedKmPerMin = Math.max(maxSpeedKmPerMin, 0.68);
    if (isCustomTransitMode(m)) maxSpeedKmPerMin = Math.max(maxSpeedKmPerMin, 0.58);
    if (m === 'car') maxSpeedKmPerMin = Math.max(maxSpeedKmPerMin, 0.72);
  }
  let radiusKm = Math.min(58, Math.max(1.8, maxSpeedKmPerMin * maxMinutes * 1.04));

  if (!hasCar && !hasBike && !modes.includes('bajs') && transitExtentKm !== undefined) {
    const walkMinRadius = hasWalk
      ? (maxMinutes / 60) * walkSpeedKmh
      : (getMaxTransitWalkMinutes(maxMinutes) / 60) * walkSpeedKmh;
    radiusKm = Math.min(radiusKm, Math.max(1.8, walkMinRadius, transitExtentKm));
  }

  const pointStepKm = Math.max(0.09, Math.min(2.05, radiusKm / 26));
  return { radiusKm, pointStepKm };
}

export interface ComputeIsochroneParams {
  origin: LatLng;
  modes: TransportMode[];
  departureMinutes: number;
  regime: DayRegime;
  maxMinutes: number;
  visualization: VisualizationStyle;
  dataset: GtfsDataset;
  trafficAnchors?: TrafficAnchor[];
  selectedRoutesByMode?: SelectedRoutesByMode;
  allowTransfers?: boolean;
  maxTransfers?: number;
  maxDetourRatio?: number | null;
  bajsDataset?: BajsDataset | null;
  useBajsForTransit?: boolean;
  bajsRequireBike?: boolean;
  bajsRequireDock?: boolean;
  walkSpeedKmh?: number;
  bikeSpeedKmh?: number;
  distanceWeightMinPerKm?: number;
  /** Centralizirani parametri modela generaliziranog troška (T_perc) */
  routingConfig?: RoutingConfig;
  /** Odabrani vremenski okvir za uprosječivanje GTFS polazaka */
  timeWindowPreset?: TimeWindowPreset;
  customSystems?: CustomGtfsSystemMeta[];
}

/** Prosjek dosegljivosti stajališta (T_real i T_perc) kroz uzorke vremenskog prozora */
function averageTransitSamples(
  samples: Array<{ transitReach: Record<string, StopReach> }>
): Record<string, StopReach> {
  if (samples.length === 0) return {};
  if (samples.length === 1) return samples[0].transitReach;
  const agg = new Map<
    string,
    { sumMin: number; sumPerc: number; percCount: number; sumDist: number; count: number; items: StopReach[] }
  >();
  for (const s of samples) {
    for (const [stopId, reach] of Object.entries(s.transitReach)) {
      let entry = agg.get(stopId);
      if (!entry) {
        entry = { sumMin: 0, sumPerc: 0, percCount: 0, sumDist: 0, count: 0, items: [] };
        agg.set(stopId, entry);
      }
      entry.sumMin += reach.arrivalMin;
      if (typeof reach.tPercMin === 'number' && Number.isFinite(reach.tPercMin)) {
        entry.sumPerc += reach.tPercMin;
        entry.percCount++;
      }
      entry.sumDist += reach.distanceKm ?? 0;
      entry.count++;
      entry.items.push(reach);
    }
  }
  const out: Record<string, StopReach> = {};
  for (const [stopId, entry] of agg.entries()) {
    const avgMin = entry.sumMin / entry.count;
    const avgPerc = entry.percCount > 0 ? entry.sumPerc / entry.percCount : avgMin;
    const avgDist = entry.sumDist / entry.count;
    let rep = entry.items[0];
    let bestDiff = Math.abs((rep.tPercMin ?? rep.arrivalMin) - avgPerc);
    for (let i = 1; i < entry.items.length; i++) {
      const diff = Math.abs((entry.items[i].tPercMin ?? entry.items[i].arrivalMin) - avgPerc);
      if (diff < bestDiff) {
        bestDiff = diff;
        rep = entry.items[i];
      }
    }
    out[stopId] = { ...rep, arrivalMin: avgMin, tPercMin: avgPerc, distanceKm: avgDist };
  }
  return out;
}

/** Prosjek Bajs odlaznih (zadnja milja) dosegljivosti kroz uzorke vremenskog prozora */
function averageBajsEgressSamples(
  samples: Array<{ bajsTransitEgressReach?: TransitBajsEgressReach[] }>
): TransitBajsEgressReach[] {
  const agg = new Map<string, { sumMin: number; sumDist: number; count: number; items: TransitBajsEgressReach[] }>();
  for (const s of samples) {
    if (!s.bajsTransitEgressReach) continue;
    for (const item of s.bajsTransitEgressReach) {
      const key = item.station.id;
      let entry = agg.get(key);
      if (!entry) {
        entry = { sumMin: 0, sumDist: 0, count: 0, items: [] };
        agg.set(key, entry);
      }
      entry.sumMin += item.arrivalMin;
      entry.sumDist += item.arrivalDistKm ?? 0;
      entry.count++;
      entry.items.push(item);
    }
  }
  const out: TransitBajsEgressReach[] = [];
  for (const entry of agg.values()) {
    const avgMin = entry.sumMin / entry.count;
    const avgDist = entry.sumDist / entry.count;
    let rep = entry.items[0];
    let bestDiff = Math.abs(rep.arrivalMin - avgMin);
    for (let i = 1; i < entry.items.length; i++) {
      const diff = Math.abs(entry.items[i].arrivalMin - avgMin);
      if (diff < bestDiff) {
        bestDiff = diff;
        rep = entry.items[i];
      }
    }
    out.push({ ...rep, arrivalMin: avgMin, arrivalDistKm: avgDist });
  }
  out.sort((a, b) => a.arrivalMin - b.arrivalMin);
  return out;
}

/** Glavna funkcija za izračun prostorne dostupnosti i generiranje GeoJSON sloja */
export function computeIsochrone(params: ComputeIsochroneParams): IsochroneResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const {
    origin,
    modes,
    departureMinutes,
    regime,
    maxMinutes,
    visualization,
    dataset,
    selectedRoutesByMode,
    bajsDataset,
  } = params;
  const cfg = resolveRoutingConfig(params.routingConfig, {
    walkSpeedKmh: params.walkSpeedKmh,
    bikeSpeedKmh: params.bikeSpeedKmh,
    maxTransfers: params.maxTransfers,
    allowTransfers: params.allowTransfers,
  });
  const maxTransfers = cfg.maxTransfers;
  const allowTransfers = maxTransfers > 0;
  const maxDetourRatio = resolveEffectiveMaxDetourRatio(params.maxDetourRatio);
  const walkSpeed = cfg.walkSpeedKmh;
  const bikeSpeed = cfg.bikeSpeedKmh;
  const distanceWeight = resolveDistanceWeight(params.distanceWeightMinPerKm);
  const timeWindowPreset: TimeWindowPreset = params.timeWindowPreset ?? 'custom';
  const trafficAnchors = params.trafficAnchors ?? [];
  const bajsStations = bajsDataset?.stations ?? [];
  const bajsRequireBike = params.bajsRequireBike !== false;
  const bajsRequireDock = params.bajsRequireDock === true;
  const useBajsForTransitFlag = Boolean(params.useBajsForTransit);

  const activeBands = getActiveBands(maxMinutes);
  const emptyStats: BandAreaStat[] = activeBands.map((band) => ({
    band,
    areaKm2: 0,
    cumulativeKm2: 0,
  }));

  if (modes.length === 0) {
    const emptyCtx: AccessibilityContext = {
      origin,
      modes,
      departureMinutes,
      regime,
      maxMinutes,
      dataset,
      transitReach: {},
      reachedStopIds: [],
      roadReach: {},
      roadDist: {},
      trafficAnchors,
      selectedRoutesByMode,
      allowTransfers,
      maxTransfers,
      maxDetourRatio,
      bajsDataset,
      useBajsForTransit: useBajsForTransitFlag,
      bajsRequireBike,
      bajsRequireDock,
      walkSpeedKmh: walkSpeed,
      bikeSpeedKmh: bikeSpeed,
      distanceWeightMinPerKm: distanceWeight,
      routingConfig: cfg,
      timeWindowPreset,
      customSystems: params.customSystems,
    };
    return {
      geojson: featureCollection([]),
      totalAreaKm2: 0,
      bandStats: emptyStats,
      featureCount: 0,
      context: emptyCtx,
      computeTimeMs: 0,
    };
  }

  const enabledTransit = modes.filter(isAnyTransitMode);
  const hasBajs = modes.includes('bajs');
  const requestedBajsForTransit =
    useBajsForTransitFlag && enabledTransit.length > 0 && bajsStations.length > 0;

  // 1. Samostalni Bajs (hod -> Bajs stanica -> vožnja -> Bajs stanica)
  const bajsStandaloneReach =
    hasBajs && bajsStations.length > 0
      ? computeBajsStandaloneReach(origin, bajsStations, maxMinutes, {
          requireBike: bajsRequireBike,
          requireDock: bajsRequireDock,
          routingConfig: cfg,
        })
      : [];

  // 2. Predizračun stroge veze Bajs -> najbliža JPP stanica (≤ 300 m) i provjera praga bajsJgpAccessThresholdM
  const transitModeSet = new Set<TransitMode>(enabledTransit);
  const filterSets = buildRouteFilterSets(selectedRoutesByMode);
  const isStopActiveForModes = (stopId: string): boolean => {
    const edges = dataset.edgesByFromStop[stopId];
    if (!edges || edges.length === 0) return false;
    for (const e of edges) {
      if (!transitModeSet.has(e.mode)) continue;
      const allowedSet = filterSets?.[e.mode];
      if (!allowedSet) return true;
      const route = dataset.routesById[e.routeId];
      if (route && allowedSet.has(route.shortName.trim())) return true;
    }
    return false;
  };

  // Dopusti Bajs + JGP kombinaciju samo ako je polazište udaljeno više od bajsJgpAccessThresholdM od najbližeg relevantnog JGP stajališta
  const nearestJgpStopDistM =
    requestedBajsForTransit
      ? computeNearestRelevantJgpStopDistM(origin, dataset, isStopActiveForModes)
      : Infinity;
  const activeBajsForTransit =
    requestedBajsForTransit &&
    (cfg.bajsJgpAccessThresholdM <= 0 || nearestJgpStopDistM > cfg.bajsJgpAccessThresholdM);

  const nearestStopByBajsId = activeBajsForTransit
    ? buildNearestTransitStopByBajsStation(
        bajsStations,
        dataset.stops,
        BAJS_TRANSIT_MAX_LINK_KM,
        isStopActiveForModes
      )
    : undefined;

  const transitWindowSamples: Array<{
    departureMinutes: number;
    transitReach: Record<string, StopReach>;
    transitReachAlts?: Record<string, StopReach[]>;
    reachedStopIds: string[];
    bajsTransitEgressReach?: TransitBajsEgressReach[];
  }> = [];

  if (enabledTransit.length > 0) {
    const departureSamples = getDepartureSamplesForWindow(departureMinutes, timeWindowPreset);
    for (const sampleDep of departureSamples) {
      const sampleAlts: Record<string, StopReach[]> = {};
      const sampleReach = computeTransitReachability(
        origin,
        dataset,
        enabledTransit,
        sampleDep,
        regime,
        maxMinutes,
        {
          selectedRoutesByMode,
          allowTransfers,
          maxTransfers,
          bajsStations: activeBajsForTransit ? bajsStations : undefined,
          bajsRequireBike,
          bajsRequireDock,
          nearestStopByBajsId,
          bajsMaxLinkKm: BAJS_TRANSIT_MAX_LINK_KM,
          distanceWeightMinPerKm: distanceWeight,
          routingConfig: cfg,
          allowBajsJgpCombo: activeBajsForTransit,
          outAlts: sampleAlts,
        }
      );
      const sampleStopIds = Object.keys(sampleReach);
      const sampleBajsEgress =
        activeBajsForTransit && sampleStopIds.length > 0
          ? computeTransitBajsEgressReach(sampleReach, dataset, bajsStations, maxMinutes, {
              requireBike: bajsRequireBike,
              requireDock: bajsRequireDock,
              nearestStopByBajsId,
              bajsMaxLinkKm: BAJS_TRANSIT_MAX_LINK_KM,
              distanceWeightMinPerKm: distanceWeight,
              routingConfig: cfg,
            })
          : undefined;
      transitWindowSamples.push({
        departureMinutes: sampleDep,
        transitReach: sampleReach,
        transitReachAlts: sampleAlts,
        reachedStopIds: sampleStopIds,
        bajsTransitEgressReach: sampleBajsEgress,
      });
    }
  }

  const transitReach = averageTransitSamples(transitWindowSamples);
  const reachedStopIds = Object.keys(transitReach);
  const fallbackTransitAlts =
    transitWindowSamples.length > 0
      ? transitWindowSamples[Math.floor(transitWindowSamples.length / 2)].transitReachAlts
      : undefined;

  // 3. Prosječni Bajs izlazni (zadnja milja) doseg kroz odabrani vremenski okvir
  const bajsTransitEgressReach =
    activeBajsForTransit && reachedStopIds.length > 0
      ? averageBajsEgressSamples(transitWindowSamples)
      : [];

  // Ako je uključen Google promet i omjer smanjuje vrijeme, proširi internu Dijkstru
  const hasCar = modes.includes('car');
  const rawCarBudget = trafficAnchors.length > 0 ? Math.min(130, maxMinutes * 1.4) : maxMinutes;
  const roadTree = hasCar
    ? computeRoadShortestTree(origin, departureMinutes, regime, rawCarBudget, cfg.carParkingPenaltyMin)
    : null;
  const roadReach = roadTree?.best ?? {};
  const roadDist = roadTree?.dist ?? {};

  const context: AccessibilityContext = {
    origin,
    modes,
    departureMinutes,
    regime,
    maxMinutes,
    dataset,
    transitReach,
    transitReachAlts: fallbackTransitAlts,
    reachedStopIds,
    roadReach,
    roadDist,
    trafficAnchors,
    selectedRoutesByMode,
    allowTransfers,
    maxTransfers,
    maxDetourRatio,
    bajsDataset,
    useBajsForTransit: activeBajsForTransit,
    bajsRequireBike,
    bajsRequireDock,
    bajsStandaloneReach,
    bajsTransitEgressReach,
    transitWindowSamples: transitWindowSamples.length > 0 ? transitWindowSamples : undefined,
    walkSpeedKmh: walkSpeed,
    bikeSpeedKmh: bikeSpeed,
    distanceWeightMinPerKm: distanceWeight,
    routingConfig: cfg,
    timeWindowPreset,
    customSystems: params.customSystems,
  };

  const bandAreas: Record<number, number> = {};
  for (const b of activeBands) bandAreas[b.index] = 0;

  const features: Array<Feature<Polygon | MultiPolygon, IsochroneFeatureProps>> = [];
  let featureCount = 0;
  let hexLookup: HexGridLookup | undefined;

  if (visualization === 'hex') {
    // 4. Brza pravilna heksagonalna mreža fiksnog radijusa 200 m (prikazuje T_real)
    const kmPerDegLng = KM_PER_DEG_LAT * Math.cos((origin.lat * Math.PI) / 180);
    const invKmPerDegLat = 1 / KM_PER_DEG_LAT;
    const invKmPerDegLng = 1 / kmPerDegLng;
    const colStepKm = HEX_RADIUS_KM * HEX_DX_FACTOR;
    const rowStepKm = HEX_RADIUS_KM * SQRT3;

    const hasWalk = modes.includes('walk');
    const hasBike = modes.includes('bike');
    const maxTransitWalkMin = getMaxTransitWalkMinutes(maxMinutes);
    const maxBajsWalkMin = getMaxBajsWalkMinutes(maxMinutes);
    const info = hasCar ? getTrafficRegimeInfo(departureMinutes, regime) : null;
    const localCarSpeed = info ? LOCAL_CAR_SPEED_KMH * (0.5 + 0.5 * info.carSpeedFactor) : LOCAL_CAR_SPEED_KMH;
    const carStartupMin = Math.max(0, cfg.carParkingPenaltyMin);

    // Uske metričke granice samo oko stvarno dosegnutih izvora (izbjegava prazna rubna područja)
    let minX = -HEX_RADIUS_KM;
    let maxX = HEX_RADIUS_KM;
    let minY = -HEX_RADIUS_KM;
    let maxY = HEX_RADIUS_KM;
    const expand = (x: number, y: number, r: number) => {
      if (x - r < minX) minX = x - r;
      if (x + r > maxX) maxX = x + r;
      if (y - r < minY) minY = y - r;
      if (y + r > maxY) maxY = y + r;
    };

    if (hasWalk) {
      expand(0, 0, (maxMinutes / 60) * (walkSpeed / WALK_DETOUR_FACTOR));
    }
    if (hasBike) {
      expand(0, 0, (maxMinutes / 60) * (bikeSpeed / BIKE_DETOUR_FACTOR));
    }
    if (hasBajs) {
      if (!hasWalk && enabledTransit.length === 0) {
        expand(0, 0, (Math.min(maxMinutes, maxBajsWalkMin) / 60) * (walkSpeed / WALK_DETOUR_FACTOR));
      }
      for (const drop of bajsStandaloneReach) {
        if (drop.arrivalMin >= maxMinutes) break;
        const rem = Math.min(maxBajsWalkMin, maxMinutes - drop.arrivalMin);
        const rad = (rem / 60) * (walkSpeed / WALK_DETOUR_FACTOR);
        expand((drop.station.lng - origin.lng) * kmPerDegLng, (drop.station.lat - origin.lat) * KM_PER_DEG_LAT, rad);
      }
    }
    if (enabledTransit.length > 0) {
      if (!hasWalk) {
        expand(0, 0, (Math.min(maxMinutes, maxTransitWalkMin) / 60) * (walkSpeed / WALK_DETOUR_FACTOR));
      }
      for (const id of reachedStopIds) {
        const reach = transitReach[id];
        if (!reach || reach.arrivalMin >= maxMinutes) continue;
        const s = dataset.stopsById[id];
        if (!s) continue;
        const rem = Math.min(maxTransitWalkMin, maxMinutes - reach.arrivalMin);
        const rad = (rem / 60) * (walkSpeed / WALK_DETOUR_FACTOR);
        expand((s.lng - origin.lng) * kmPerDegLng, (s.lat - origin.lat) * KM_PER_DEG_LAT, rad);
      }
      for (const item of bajsTransitEgressReach) {
        if (item.arrivalMin >= maxMinutes) break;
        const rem = Math.min(maxBajsWalkMin, maxMinutes - item.arrivalMin);
        const rad = (rem / 60) * (walkSpeed / WALK_DETOUR_FACTOR);
        expand((item.station.lng - origin.lng) * kmPerDegLng, (item.station.lat - origin.lat) * KM_PER_DEG_LAT, rad);
      }
    }
    if (hasCar) {
      const directCarRad = Math.max(0, ((rawCarBudget - carStartupMin) / 60) * (localCarSpeed / LOCAL_CAR_DETOUR_FACTOR));
      expand(0, 0, Math.min(58, directCarRad));
      for (const [nodeId, nodeTime] of Object.entries(roadReach)) {
        if (nodeTime >= rawCarBudget) continue;
        const node = ZAGREB_ROAD_NODES_BY_ID[nodeId];
        if (!node) continue;
        const rad = Math.min(25, ((rawCarBudget - nodeTime) / 60) * (localCarSpeed / LOCAL_CAR_DETOUR_FACTOR));
        expand((node.lng - origin.lng) * kmPerDegLng, (node.lat - origin.lat) * KM_PER_DEG_LAT, rad);
      }
    }

    const MAX_EXTENT_KM = 58;
    minX = Math.max(-MAX_EXTENT_KM, minX) - HEX_RADIUS_KM * 1.5;
    maxX = Math.min(MAX_EXTENT_KM, maxX) + HEX_RADIUS_KM * 1.5;
    minY = Math.max(-MAX_EXTENT_KM, minY) - HEX_RADIUS_KM * 1.5;
    maxY = Math.min(MAX_EXTENT_KM, maxY) + HEX_RADIUS_KM * 1.5;

    const minCol = Math.floor(minX / colStepKm);
    const maxCol = Math.ceil(maxX / colStepKm);
    const minRow = Math.floor(minY / rowStepKm) - 1;
    const maxRow = Math.ceil(maxY / rowStepKm) + 1;
    const cols = maxCol - minCol + 1;
    const rows = maxRow - minRow + 1;
    const totalCells = cols * rows;

    const gridMin = new Float64Array(totalCells);
    gridMin.fill(Infinity);
    const carGrid = hasCar && trafficAnchors.length > 0 ? new Float64Array(totalCells).fill(Infinity) : null;

    // Predizračun x/lng i širine Save po stupcu (svi heksagoni u istom stupcu dijele istu geo. dužinu)
    const colX = new Float64Array(cols);
    const colLng = new Float64Array(cols);
    const colOddOffset = new Float64Array(cols);
    const savaLatByCol = new Float64Array(cols);
    for (let ci = 0; ci < cols; ci++) {
      const col = minCol + ci;
      const x = col * colStepKm;
      const lng = origin.lng + x * invKmPerDegLng;
      colX[ci] = x;
      colLng[ci] = lng;
      colOddOffset[ci] = (col & 1) * 0.5 * rowStepKm;
      savaLatByCol[ci] = getSavaLatAtLng(lng);
    }

    const walkBridgeXY = WALK_BRIDGES.map((b) => ({
      x: (b.lng - origin.lng) * kmPerDegLng,
      y: (b.lat - origin.lat) * KM_PER_DEG_LAT,
    }));
    const carBridgeXY = CAR_BRIDGES.map((b) => ({
      x: (b.lng - origin.lng) * kmPerDegLng,
      y: (b.lat - origin.lat) * KM_PER_DEG_LAT,
    }));
    const srcBridgeDist = new Float64Array(Math.max(walkBridgeXY.length, carBridgeXY.length));

    const stampSource = (
      target: Float64Array,
      srcLat: number,
      srcX: number,
      srcY: number,
      srcSide: 1 | -1,
      baseTime: number,
      baseDistKm: number,
      maxAddMin: number,
      maxRawKm: number,
      speedKmh: number,
      detour: number,
      mode: 'walk' | 'bike' | 'car',
      budgetCap: number
    ) => {
      const cappedAdd = Math.min(maxAddMin, budgetCap - baseTime);
      if (cappedAdd <= 0) return;
      const isOriginSource = srcX === 0 && srcY === 0 && baseDistKm === 0;
      if (!isOriginSource && maxDetourRatio !== null && detour >= maxDetourRatio) {
        const srcAirKm = Math.hypot(srcX, srcY);
        if (srcAirKm > 0.05 && baseDistKm > srcAirKm * maxDetourRatio + 0.05) {
          return;
        }
      }
      const minPerKm = (60 * detour) / speedKmh;
      const effMaxKm = Math.min(maxRawKm, cappedAdd / minPerKm + 1e-6);
      if (effMaxKm < 0) return;
      const effMaxKmSq = effMaxKm * effMaxKm;

      const ci0 = Math.max(0, Math.floor((srcX - effMaxKm) / colStepKm) - minCol);
      const ci1 = Math.min(cols - 1, Math.ceil((srcX + effMaxKm) / colStepKm) - minCol);
      const ri0 = Math.max(0, Math.floor((srcY - effMaxKm) / rowStepKm) - minRow - 1);
      const ri1 = Math.min(rows - 1, Math.ceil((srcY + effMaxKm) / rowStepKm) - minRow + 1);

      const bridges = mode === 'car' ? carBridgeXY : walkBridgeXY;
      const bLen = bridges.length;
      let bridgesReady = false;

      for (let ri = ri0; ri <= ri1; ri++) {
        const baseY = (minRow + ri) * rowStepKm;
        const rowOff = ri * cols;
        for (let ci = ci0; ci <= ci1; ci++) {
          const idx = rowOff + ci;
          const curBest = target[idx];
          if (baseTime >= curBest) continue;

          const dx = colX[ci] - srcX;
          const y = baseY + colOddOffset[ci];
          const dy = y - srcY;
          const dSq = dx * dx + dy * dy;
          if (dSq > effMaxKmSq) continue;

          const dKm = Math.sqrt(dSq);
          const lowerAdd = dKm * minPerKm;
          if (lowerAdd > cappedAdd || baseTime + lowerAdd >= curBest) continue;

          const lat = origin.lat + y * invKmPerDegLat;
          const cellSide: 1 | -1 = lat >= savaLatByCol[ci] ? 1 : -1;
          let rawKm = dKm;
          if (cellSide !== srcSide) {
            if (!bridgesReady) {
              for (let b = 0; b < bLen; b++) {
                const bx = bridges[b].x - srcX;
                const by = bridges[b].y - srcY;
                srcBridgeDist[b] = Math.sqrt(bx * bx + by * by);
              }
              bridgesReady = true;
            }
            let bestBridge = Infinity;
            for (let b = 0; b < bLen; b++) {
              const bx = colX[ci] - bridges[b].x;
              const by = y - bridges[b].y;
              const via = srcBridgeDist[b] + Math.sqrt(bx * bx + by * by);
              if (via < bestBridge) bestBridge = via;
            }
            rawKm = bestBridge;
          }

          if (maxDetourRatio !== null) {
            const cellAirKm = isOriginSource ? dKm : Math.hypot(colX[ci], y);
            if (
              cellAirKm > 1e-6 &&
              !isWithinDetourLimit(baseDistKm + rawKm * detour, cellAirKm, maxDetourRatio)
            ) {
              continue;
            }
          }

          const addMin = ((rawKm * detour * getTerrainPenalty(srcLat, lat, mode)) / speedKmh) * 60;
          const total = baseTime + addMin;
          if (addMin <= cappedAdd && total < curBest) {
            target[idx] = total;
          }
        }
      }
    };

    const originSide = getSavaSide(origin.lat, origin.lng);

    if (hasWalk) {
      stampSource(gridMin, origin.lat, 0, 0, originSide, 0, 0, maxMinutes, 60, walkSpeed, WALK_DETOUR_FACTOR, 'walk', maxMinutes);
    } else if (enabledTransit.length > 0 || hasBajs) {
      // Izravno pješačenje unutar tvrdog limita uz javni prijevoz ili Bajs (uklanja praznu rupu oko polazišta)
      const fbMin = enabledTransit.length > 0 ? maxTransitWalkMin : maxBajsWalkMin;
      const fbMaxKm =
        enabledTransit.length > 0
          ? (enabledTransit.every((m) => m === 'rail') ? cfg.maxWalkTrainM : cfg.maxWalkBusTramM) /
            1000 /
            WALK_DETOUR_FACTOR
          : 60;
      stampSource(gridMin, origin.lat, 0, 0, originSide, 0, 0, Math.min(maxMinutes, fbMin), fbMaxKm, walkSpeed, WALK_DETOUR_FACTOR, 'walk', maxMinutes);
    }

    if (hasBike) {
      stampSource(gridMin, origin.lat, 0, 0, originSide, 0, 0, maxMinutes, 60, bikeSpeed, BIKE_DETOUR_FACTOR, 'bike', maxMinutes);
    }

    if (bajsStandaloneReach.length > 0) {
      for (const drop of bajsStandaloneReach) {
        if (drop.arrivalMin >= maxMinutes) break;
        const bx = (drop.station.lng - origin.lng) * kmPerDegLng;
        const by = (drop.station.lat - origin.lat) * KM_PER_DEG_LAT;
        const bSide = getSavaSide(drop.station.lat, drop.station.lng);
        stampSource(
          gridMin,
          drop.station.lat,
          bx,
          by,
          bSide,
          drop.arrivalMin,
          drop.arrivalDistKm ?? 0,
          maxBajsWalkMin,
          60,
          walkSpeed,
          WALK_DETOUR_FACTOR,
          'walk',
          maxMinutes
        );
      }
    }

    if (reachedStopIds.length > 0) {
      // Sortiraj po vremenu dolaska radi maksimalnog ranog odbacivanja ćelija
      const sortedStops = reachedStopIds
        .map((id) => ({ stop: dataset.stopsById[id], reach: transitReach[id] }))
        .filter((x): x is { stop: NonNullable<typeof x.stop>; reach: StopReach } =>
          Boolean(x.stop && x.reach && x.reach.arrivalMin < maxMinutes)
        )
        .sort((a, b) => a.reach.arrivalMin - b.reach.arrivalMin);

      for (const { stop, reach } of sortedStops) {
        const sx = (stop.lng - origin.lng) * kmPerDegLng;
        const sy = (stop.lat - origin.lat) * KM_PER_DEG_LAT;
        const sSide = getSavaSide(stop.lat, stop.lng);
        const stopMaxWalkKm = getStopEgressMaxWalkMeters(reach, cfg) / 1000;
        const stopMaxWalkMin = Math.min(maxTransitWalkMin, (stopMaxWalkKm / walkSpeed) * 60);
        stampSource(
          gridMin,
          stop.lat,
          sx,
          sy,
          sSide,
          reach.arrivalMin,
          reach.distanceKm ?? 0,
          stopMaxWalkMin,
          stopMaxWalkKm / WALK_DETOUR_FACTOR,
          walkSpeed,
          WALK_DETOUR_FACTOR,
          'walk',
          maxMinutes
        );
      }
    }

    if (bajsTransitEgressReach.length > 0) {
      for (const item of bajsTransitEgressReach) {
        if (item.arrivalMin >= maxMinutes) break;
        const bx = (item.station.lng - origin.lng) * kmPerDegLng;
        const by = (item.station.lat - origin.lat) * KM_PER_DEG_LAT;
        const bSide = getSavaSide(item.station.lat, item.station.lng);
        stampSource(
          gridMin,
          item.station.lat,
          bx,
          by,
          bSide,
          item.arrivalMin,
          item.arrivalDistKm ?? 0,
          maxBajsWalkMin,
          60,
          walkSpeed,
          WALK_DETOUR_FACTOR,
          'walk',
          maxMinutes
        );
      }
    }

    if (hasCar) {
      const carTarget = carGrid ?? gridMin;
      stampSource(
        carTarget,
        origin.lat,
        0,
        0,
        originSide,
        carStartupMin,
        0,
        rawCarBudget - carStartupMin,
        60,
        localCarSpeed,
        LOCAL_CAR_DETOUR_FACTOR,
        'car',
        rawCarBudget
      );
      const sortedNodes = Object.entries(roadReach)
        .map(([id, nodeTime]) => ({ node: ZAGREB_ROAD_NODES_BY_ID[id], nodeTime }))
        .filter((x): x is { node: NonNullable<typeof x.node>; nodeTime: number } =>
          Boolean(x.node && x.nodeTime < rawCarBudget)
        )
        .sort((a, b) => a.nodeTime - b.nodeTime);

      for (const { node, nodeTime } of sortedNodes) {
        const nx = (node.lng - origin.lng) * kmPerDegLng;
        const ny = (node.lat - origin.lat) * KM_PER_DEG_LAT;
        const nSide = getSavaSide(node.lat, node.lng);
        stampSource(
          carTarget,
          node.lat,
          nx,
          ny,
          nSide,
          nodeTime,
          roadDist[node.id] ?? 0,
          rawCarBudget - nodeTime,
          25,
          localCarSpeed,
          LOCAL_CAR_DETOUR_FACTOR,
          'car',
          rawCarBudget
        );
      }

      if (carGrid && trafficAnchors.length > 0) {
        for (let ri = 0; ri < rows; ri++) {
          const baseY = (minRow + ri) * rowStepKm;
          const rowOff = ri * cols;
          for (let ci = 0; ci < cols; ci++) {
            const idx = rowOff + ci;
            const rawMin = carGrid[idx];
            if (!Number.isFinite(rawMin)) continue;
            const lat = origin.lat + (baseY + colOddOffset[ci]) * invKmPerDegLat;
            const cal = applyIdwCalibration(rawMin, { lat, lng: colLng[ci] }, trafficAnchors);
            if (cal < gridMin[idx]) gridMin[idx] = cal;
          }
        }
      }
    }

    // Grupiraj heksagone po 5-minutnom pojasu u MultiPolygon (najviše 18 GeoJSON značajki)
    const bandsArr = new Int8Array(totalCells);
    bandsArr.fill(-1);
    const lookup: HexGridLookup = {
      originLat: origin.lat,
      originLng: origin.lng,
      kmPerDegLng,
      radiusKm: HEX_RADIUS_KM,
      minCol,
      minRow,
      cols,
      rows,
      bands: bandsArr,
    };
    const singleHexAreaKm2 = area(polygon([getHexGeoJsonRing(0, 0, lookup)])) / 1_000_000;

    const ringsByBand = new Map<number, Position[][][]>();
    const maxBandIdx = activeBands.length - 1;
    const dLngV = HEX_COS60.map((c) => c * HEX_RADIUS_KM * invKmPerDegLng);
    const dLatV = HEX_SIN60.map((s) => s * HEX_RADIUS_KM * invKmPerDegLat);

    for (let ri = 0; ri < rows; ri++) {
      const baseY = (minRow + ri) * rowStepKm;
      const rowOff = ri * cols;
      for (let ci = 0; ci < cols; ci++) {
        const idx = rowOff + ci;
        const minutes = gridMin[idx];
        if (!Number.isFinite(minutes) || minutes < 0 || minutes > maxMinutes) continue;
        const bIdx = minutes === 0 ? 0 : Math.min(Math.max(0, Math.ceil(minutes / 5) - 1), maxBandIdx);
        bandsArr[idx] = bIdx;
        bandAreas[bIdx] += singleHexAreaKm2;
        featureCount++;

        const cLng = colLng[ci];
        const cLat = origin.lat + (baseY + colOddOffset[ci]) * invKmPerDegLat;
        const p0: Position = [cLng + dLngV[0], cLat + dLatV[0]];
        const ring: Position[] = [
          p0,
          [cLng + dLngV[1], cLat + dLatV[1]],
          [cLng + dLngV[2], cLat + dLatV[2]],
          [cLng + dLngV[3], cLat + dLatV[3]],
          [cLng + dLngV[4], cLat + dLatV[4]],
          [cLng + dLngV[5], cLat + dLatV[5]],
          [p0[0], p0[1]],
        ];
        let list = ringsByBand.get(bIdx);
        if (!list) {
          list = [];
          ringsByBand.set(bIdx, list);
        }
        list.push([ring]);
      }
    }

    // Sortiraj od vanjskih prema unutarnjima radi ispravnog slojevanja
    for (let i = activeBands.length - 1; i >= 0; i--) {
      const band = activeBands[i];
      const polys = ringsByBand.get(band.index);
      if (!polys || polys.length === 0) continue;
      features.push({
        type: 'Feature',
        geometry: {
          type: 'MultiPolygon',
          coordinates: polys,
        },
        properties: {
          bandIndex: band.index,
          color: band.color,
          label: band.label,
          minutes: (band.minMinutes + band.maxMinutes) / 2,
          mode: modes.length === 1 ? modes[0] : 'mixed',
          hexCount: polys.length,
        },
      });
    }
    hexLookup = lookup;
  } else {
    // Glatke koncentrične izohrone zone pomoću Turf.js isobands
    const spatialIndex = reachedStopIds.length > 0 ? buildStopSpatialIndex(dataset, transitReach) : undefined;
    let transitExtentKm: number | undefined;
    if (enabledTransit.length > 0) {
      let farthest = 0;
      const maxWalkKm = (getMaxTransitWalkMinutes(maxMinutes) / 60) * walkSpeed;
      for (const id of reachedStopIds) {
        const s = dataset.stopsById[id];
        if (!s) continue;
        const d = haversineKm(origin.lat, origin.lng, s.lat, s.lng);
        if (d > farthest) farthest = d;
      }
      for (const item of bajsTransitEgressReach) {
        const d = haversineKm(origin.lat, origin.lng, item.station.lat, item.station.lng);
        if (d > farthest) farthest = d;
      }
      transitExtentKm = farthest + maxWalkKm + 0.5;
    }

    const { radiusKm, pointStepKm } = chooseIsobandParams(modes, maxMinutes, transitExtentKm, walkSpeed, bikeSpeed);
    const dLat = radiusKm / KM_PER_DEG_LAT;
    const dLng = radiusKm / (KM_PER_DEG_LAT * Math.cos((origin.lat * Math.PI) / 180));
    const bbox: [number, number, number, number] = [
      origin.lng - dLng,
      origin.lat - dLat,
      origin.lng + dLng,
      origin.lat + dLat,
    ];

    const pts = pointGrid(bbox, pointStepKm, { units: 'kilometers' });
    for (const pt of pts.features) {
      const [lng, lat] = pt.geometry.coordinates;
      const est = evaluatePointAccessibility({ lat, lng }, context, spatialIndex);
      pt.properties = {
        minutes: est.isReachable ? Math.max(0.05, est.bestMinutes) : maxMinutes + 25,
      };
    }

    const breaks: number[] = [0];
    for (const b of activeBands) breaks.push(b.maxMinutes);

    const bandsFc = isobands(pts, breaks, { zProperty: 'minutes' });
    for (const feat of bandsFc.features) {
      const rawRange = String(feat.properties?.minutes ?? '');
      const low = Number.parseFloat(rawRange.split('-')[0] ?? '-1');
      const band = ALL_TRAVEL_BANDS.find((b) => Math.abs(b.minMinutes - low) < 0.01);
      if (!band || band.minMinutes >= maxMinutes) continue;
      if (feat.geometry.coordinates.length === 0) continue;

      const km2 = area(feat) / 1_000_000;
      bandAreas[band.index] += km2;

      features.push({
        type: 'Feature',
        geometry: feat.geometry,
        properties: {
          bandIndex: band.index,
          color: band.color,
          label: band.label,
          minutes: (band.minMinutes + band.maxMinutes) / 2,
          mode: modes.length === 1 ? modes[0] : 'mixed',
        },
      });
    }
    features.sort((a, b) => b.properties.bandIndex - a.properties.bandIndex);
    featureCount = features.length;
  }

  let cumulative = 0;
  const bandStats: BandAreaStat[] = activeBands.map((band) => {
    const a = bandAreas[band.index] ?? 0;
    cumulative += a;
    return { band, areaKm2: a, cumulativeKm2: cumulative };
  });

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    geojson: featureCollection(features),
    totalAreaKm2: cumulative,
    bandStats,
    featureCount,
    context,
    computeTimeMs: Math.round(t1 - t0),
    hexLookup,
    hexRadiusMeters: visualization === 'hex' ? HEX_RADIUS_METERS : undefined,
  };
}

/** Formatira kratak naziv pobjedničkog načina prijevoza */
export function describeModesList(
  modes: TransportMode[],
  customSystems?: readonly CustomGtfsSystemMeta[]
): string {
  if (modes.length === 0) return 'Nije odabrano';
  return modes.map((m) => getModeLabel(m, customSystems)).join(', ');
}
