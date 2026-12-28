import { MODE_LABELS } from './bands';
import { getModeLabel, isAnyTransitMode, isCustomTransitMode } from './customGtfs';
import type {
  CustomGtfsSystemMeta,
  GtfsDataset,
  LatLng,
  ModeBreakdown,
  RouteGeometry,
  SelectedRoutesByMode,
  TransitMode,
  TransportMode,
} from './types';
import { haversineKm } from './zagrebGeography';

/** Minimalna duljina dionice (km) za prikaz oznake broja linije na sredini rute */
export const ROUTE_BADGE_MIN_KM = 0.45;

/** Minimalna udaljenost (km) između dvije oznake linija kako se ne bi preklapale */
const ROUTE_BADGE_MIN_SEPARATION_KM = 0.16;

const KM_PER_DEG_LAT = 111.32;

export interface RouteLineBadge {
  key: string;
  lat: number;
  lng: number;
  mode: TransportMode;
  label: string;
}

/** Stabilan ključ usmjerenog segmenta za pohranu geometrije između dva uzastopna stajališta */
export function edgeShapeKey(routeId: string, fromStopId: string, toStopId: string): string {
  return `${routeId}|${fromStopId}|${toStopId}`;
}

/** Ukupna duljina polilinije u kilometrima */
export function polylineLengthKm(points: LatLng[]): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineKm(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng);
  }
  return total;
}

/** Ukupan broj točaka u svim segmentima rute (za metrike i testiranje) */
export function countRoutePoints(route: RouteGeometry | null): number {
  if (!route) return 0;
  let total = 0;
  for (const seg of route.segments) {
    total += seg.points.length;
  }
  return total;
}

/** Vraća ukupnu duljinu (km) rute usklađene putem /api/route ili null ako nijedna dionica nije usklađena */
export function computeSnappedRouteDistanceKm(route: RouteGeometry | null): number | null {
  if (!route || route.segments.length === 0) return null;
  let hasSnappedDistance = false;
  let total = 0;
  for (const seg of route.segments) {
    if (typeof seg.distanceKm === 'number' && Number.isFinite(seg.distanceKm)) {
      total += seg.distanceKm;
      hasSnappedDistance = true;
    } else if (seg.points.length >= 2) {
      total += polylineLengthKm(seg.points);
    }
  }
  return hasSnappedDistance ? total : null;
}

/** Računa geografsku sredinu i ukupnu duljinu polilinije u kilometrima */
export function getSegmentMidpoint(points: LatLng[]): { point: LatLng; lengthKm: number } | null {
  if (points.length < 2) return null;
  let total = 0;
  const segLens: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const d = haversineKm(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng);
    segLens.push(d);
    total += d;
  }
  if (total <= 0) return { point: points[0], lengthKm: 0 };

  const half = total / 2;
  let acc = 0;
  for (let i = 0; i < segLens.length; i++) {
    const d = segLens[i];
    if (acc + d >= half && d > 0) {
      const t = (half - acc) / d;
      return {
        point: {
          lat: points[i].lat + (points[i + 1].lat - points[i].lat) * t,
          lng: points[i].lng + (points[i + 1].lng - points[i].lng) * t,
        },
        lengthKm: total,
      };
    }
    acc += d;
  }
  return { point: points[Math.floor(points.length / 2)], lengthKm: total };
}

/** Izdvaja nepreklapajuće oznake linija na sredinama dovoljno dugih dionica vožnje */
export function collectRouteLineBadges(route: RouteGeometry | null): RouteLineBadge[] {
  if (!route) return [];
  const badges: RouteLineBadge[] = [];
  route.segments.forEach((seg, idx) => {
    if (seg.kind !== 'ride' || !seg.routeShortName || seg.points.length < 2) return;
    const mid = getSegmentMidpoint(seg.points);
    if (!mid || mid.lengthKm < ROUTE_BADGE_MIN_KM) return;
    const tooClose = badges.some(
      (b) => haversineKm(b.lat, b.lng, mid.point.lat, mid.point.lng) < ROUTE_BADGE_MIN_SEPARATION_KM
    );
    if (tooClose) return;
    badges.push({
      key: `${idx}-${seg.mode}-${seg.routeShortName}`,
      lat: mid.point.lat,
      lng: mid.point.lng,
      mode: seg.mode,
      label: seg.routeShortName,
    });
  });
  return badges;
}

export interface RouteIntermediateStop {
  key: string;
  id: string;
  name: string;
  lat: number;
  lng: number;
  mode: TransportMode;
  routeShortName?: string;
  legLabel?: string;
  /** Redni broj stajališta unutar dionice (1-based) */
  order: number;
  /** Ukupan broj stajališta u dionici (uključujući početno i završno) */
  totalStops: number;
}

/** Minimalni razmak (km) od ključnih točaka rute kako se oznake međustajališta ne bi preklapale */
const INTERMEDIATE_STOP_WAYPOINT_GAP_KM = 0.018;

/**
 * Izdvaja sva međustajališta (između ukrcaja i iskrcaja) duž dionica javnog prijevoza
 * odabrane rute, bez duplikata i preklapanja s ključnim točkama (ukrcaj, iskrcaj, presjedanje).
 */
export function collectRouteIntermediateStops(
  route: RouteGeometry | null,
  stopsById?: Record<string, { id: string; name: string; lat: number; lng: number }>
): RouteIntermediateStop[] {
  if (!route) return [];
  const result: RouteIntermediateStop[] = [];
  const seenKeys = new Set<string>();

  route.segments.forEach((seg, segIdx) => {
    if (seg.kind !== 'ride') return;

    const resolvedStops: Array<{
      id: string;
      name: string;
      lat: number;
      lng: number;
      mode: TransportMode;
      routeShortName?: string;
      legLabel?: string;
      isEndpoint: boolean;
    }> = [];

    if (seg.stops && seg.stops.length > 0) {
      for (const st of seg.stops) {
        if (resolvedStops.length > 0 && resolvedStops[resolvedStops.length - 1].id === st.id) continue;
        resolvedStops.push({
          id: st.id,
          name: st.name,
          lat: st.lat,
          lng: st.lng,
          mode: st.mode,
          routeShortName: st.routeShortName ?? seg.routeShortName,
          legLabel: st.label ?? seg.label,
          isEndpoint: st.isEndpoint,
        });
      }
    } else if (seg.stopIds && seg.stopIds.length > 0 && stopsById) {
      for (let i = 0; i < seg.stopIds.length; i++) {
        const s = stopsById[seg.stopIds[i]];
        if (!s) continue;
        if (resolvedStops.length > 0 && resolvedStops[resolvedStops.length - 1].id === s.id) continue;
        resolvedStops.push({
          id: s.id,
          name: s.name,
          lat: s.lat,
          lng: s.lng,
          mode: seg.mode,
          routeShortName: seg.routeShortName,
          legLabel: seg.label,
          isEndpoint: false,
        });
      }
    }

    if (resolvedStops.length < 3) return;
    resolvedStops[0].isEndpoint = true;
    resolvedStops[resolvedStops.length - 1].isEndpoint = true;

    const totalStops = resolvedStops.length;
    for (let i = 1; i < totalStops - 1; i++) {
      const st = resolvedStops[i];
      if (st.isEndpoint) continue;
      const tooCloseToWaypoint = route.waypoints.some(
        (wp) => haversineKm(wp.lat, wp.lng, st.lat, st.lng) < INTERMEDIATE_STOP_WAYPOINT_GAP_KM
      );
      if (tooCloseToWaypoint) continue;
      const dedupeKey = `${st.id}:${st.lat.toFixed(5)}:${st.lng.toFixed(5)}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      result.push({
        key: `${segIdx}-${i}-${st.id}`,
        id: st.id,
        name: st.name,
        lat: st.lat,
        lng: st.lng,
        mode: st.mode,
        routeShortName: st.routeShortName,
        legLabel: st.legLabel,
        order: i + 1,
        totalStops,
      });
    }
  });

  return result;
}

/** Iterativno Douglas-Peucker pojednostavljenje polilinije u kilometrima (lokalna ravninska projekcija) */
export function simplifyPolylineKm(points: LatLng[], toleranceKm: number): LatLng[] {
  const n = points.length;
  if (n <= 2 || toleranceKm <= 0) return points.slice();

  const refLat = points[0].lat;
  const kmPerDegLng = KM_PER_DEG_LAT * Math.cos((refLat * Math.PI) / 180);
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    xs[i] = (points[i].lng - points[0].lng) * kmPerDegLng;
    ys[i] = (points[i].lat - refLat) * KM_PER_DEG_LAT;
  }

  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const tolSq = toleranceKm * toleranceKm;
  const stack: number[] = [0, n - 1];

  while (stack.length > 0) {
    const end = stack.pop()!;
    const start = stack.pop()!;
    if (end <= start + 1) continue;

    const ax = xs[start];
    const ay = ys[start];
    const dx = xs[end] - ax;
    const dy = ys[end] - ay;
    const lenSq = dx * dx + dy * dy;

    let maxDistSq = -1;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      let px = ax;
      let py = ay;
      if (lenSq > 0) {
        const t = Math.max(0, Math.min(1, ((xs[i] - ax) * dx + (ys[i] - ay) * dy) / lenSq));
        px = ax + t * dx;
        py = ay + t * dy;
      }
      const ex = xs[i] - px;
      const ey = ys[i] - py;
      const dSq = ex * ex + ey * ey;
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        maxIdx = i;
      }
    }

    if (maxIdx !== -1 && maxDistSq > tolSq) {
      keep[maxIdx] = 1;
      stack.push(start, maxIdx, maxIdx, end);
    }
  }

  const out: LatLng[] = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) out.push(points[i]);
  }
  return out.length >= 2 ? out : [points[0], points[n - 1]];
}

interface ShapeProjection {
  segIdx: number;
  t: number;
  distKm: number;
  arcKm: number;
  point: LatLng;
}

export interface SliceShapeOptions {
  /** Najveća dopuštena udaljenost stajališta od GTFS polilinije (km) */
  maxSnapKm?: number;
  /** Tolerancija Douglas-Peucker pojednostavljenja (km) */
  simplifyKm?: number;
}

/**
 * Reže GTFS shape poliliniju na isječke između uzastopnih stajališta pomoću monotone
 * projekcije unaprijed (ne oslanja se na shape_dist_traveled koji je u ZET GTFS-u prazan).
 * Sigurno za kružne i povratne linije jer ograničava prozor pretrage unaprijed.
 */
export function sliceShapeBetweenStops(
  shape: LatLng[],
  stops: LatLng[],
  options?: SliceShapeOptions
): Array<LatLng[] | null> {
  const pairCount = Math.max(0, stops.length - 1);
  if (pairCount === 0 || shape.length < 2) {
    return new Array<LatLng[] | null>(pairCount).fill(null);
  }

  const maxSnapKm = options?.maxSnapKm ?? 0.28;
  const simplifyKm = options?.simplifyKm ?? 0.008;
  const m = shape.length;
  const refLat = shape[0].lat;
  const refLng = shape[0].lng;
  const kmPerDegLng = KM_PER_DEG_LAT * Math.cos((refLat * Math.PI) / 180);

  const sx = new Float64Array(m);
  const sy = new Float64Array(m);
  const cumLen = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    sx[i] = (shape[i].lng - refLng) * kmPerDegLng;
    sy[i] = (shape[i].lat - refLat) * KM_PER_DEG_LAT;
    if (i > 0) {
      cumLen[i] = cumLen[i - 1] + Math.hypot(sx[i] - sx[i - 1], sy[i] - sy[i - 1]);
    }
  }

  const projectOntoRange = (
    stop: LatLng,
    startSeg: number,
    minT: number,
    baseArc: number,
    maxForwardKm: number,
    minPreferredArc: number,
    earlyStopAfterCloseKm: number
  ): ShapeProjection | null => {
    const px = (stop.lng - refLng) * kmPerDegLng;
    const py = (stop.lat - refLat) * KM_PER_DEG_LAT;
    let best: ShapeProjection | null = null;
    let foundClose = false;

    for (let seg = startSeg; seg < m - 1; seg++) {
      if (cumLen[seg] - baseArc > maxForwardKm) break;
      const ax = sx[seg];
      const ay = sy[seg];
      const dx = sx[seg + 1] - ax;
      const dy = sy[seg + 1] - ay;
      const lenSq = dx * dx + dy * dy;
      let t = lenSq > 0 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
      const lo = seg === startSeg ? minT : 0;
      if (t < lo) t = lo;
      if (t > 1) t = 1;

      const fx = ax + t * dx;
      const fy = ay + t * dy;
      const distKm = Math.hypot(px - fx, py - fy);
      const segLen = cumLen[seg + 1] - cumLen[seg];
      const arcKm = cumLen[seg] + t * segLen;

      if (arcKm - baseArc > maxForwardKm) continue;

      if (distKm <= maxSnapKm) {
        if (!best) {
          best = {
            segIdx: seg,
            t,
            distKm,
            arcKm,
            point: {
              lat: shape[seg].lat + (shape[seg + 1].lat - shape[seg].lat) * t,
              lng: shape[seg].lng + (shape[seg + 1].lng - shape[seg].lng) * t,
            },
          };
        } else {
          const nearBest = arcKm - best.arcKm <= 0.16;
          const significantlyBetter = distKm < best.distKm - 0.018;
          if ((nearBest && distKm < best.distKm) || (!foundClose && distKm < best.distKm) || significantlyBetter) {
            // Kod kružnih / povratnih linija ne skači preko okretnice na suprotni peron ako je već nađen blizak pogodak
            if (!(foundClose && arcKm - best.arcKm > 0.35 && distKm >= best.distKm - 0.035)) {
              best = {
                segIdx: seg,
                t,
                distKm,
                arcKm,
                point: {
                  lat: shape[seg].lat + (shape[seg + 1].lat - shape[seg].lat) * t,
                  lng: shape[seg].lng + (shape[seg + 1].lng - shape[seg].lng) * t,
                },
              };
            }
          }
        }
        if (best.distKm <= 0.075 && best.arcKm >= minPreferredArc) {
          foundClose = true;
        }
      }

      if (foundClose && best && cumLen[seg + 1] - best.arcKm > earlyStopAfterCloseKm) {
        break;
      }
    }

    return best;
  };

  const projections: Array<ShapeProjection | null> = new Array(stops.length).fill(null);
  let lastValid: ShapeProjection | null = null;
  let lastValidStop: LatLng | null = null;

  for (let i = 0; i < stops.length; i++) {
    const stop = stops[i];
    if (!lastValid || !lastValidStop) {
      const proj = projectOntoRange(stop, 0, 0, 0, Number.POSITIVE_INFINITY, 0, 0.35);
      projections[i] = proj;
      if (proj) {
        lastValid = proj;
        lastValidStop = stop;
      }
    } else {
      const crowKm = haversineKm(lastValidStop.lat, lastValidStop.lng, stop.lat, stop.lng);
      const isImmediate = projections[i - 1] !== null;
      const maxForwardKm = isImmediate
        ? Math.max(1.2, crowKm * 3.8 + 0.8)
        : Math.max(2.0, crowKm * 4.2 + 1.2);
      const minPrefArc = lastValid.arcKm + Math.max(0.015, crowKm * 0.45);
      const proj = projectOntoRange(
        stop,
        lastValid.segIdx,
        lastValid.t,
        lastValid.arcKm,
        maxForwardKm,
        minPrefArc,
        0.4
      );
      projections[i] = proj;
      if (proj) {
        lastValid = proj;
        lastValidStop = stop;
      }
    }
  }

  const slices: Array<LatLng[] | null> = new Array(pairCount).fill(null);
  for (let i = 0; i < pairCount; i++) {
    const a = projections[i];
    const b = projections[i + 1];
    if (!a || !b || b.arcKm < a.arcKm) continue;

    const sliceArc = b.arcKm - a.arcKm;
    const crowKm = haversineKm(stops[i].lat, stops[i].lng, stops[i + 1].lat, stops[i + 1].lng);
    if (sliceArc > Math.max(0.85, crowKm * 4.2 + 0.45)) continue;

    const raw: LatLng[] = [a.point];
    for (let k = a.segIdx + 1; k <= b.segIdx; k++) {
      const pt = shape[k];
      const prev = raw[raw.length - 1];
      if (Math.abs(pt.lat - prev.lat) > 1e-6 || Math.abs(pt.lng - prev.lng) > 1e-6) {
        raw.push(pt);
      }
    }
    const last = raw[raw.length - 1];
    if (Math.abs(b.point.lat - last.lat) > 1e-6 || Math.abs(b.point.lng - last.lng) > 1e-6) {
      raw.push(b.point);
    }

    if (raw.length < 2) continue;
    const simplified = simplifyPolylineKm(raw, simplifyKm);
    if (simplified.length >= 2) {
      slices[i] = simplified;
    }
  }

  return slices;
}

export interface ExpandedStopPath {
  points: LatLng[];
  fullyShaped: boolean;
  shapedRatio: number;
}

/**
 * Proširuje niz ID-eva stajališta u detaljnu poliliniju koristeći GTFS shapes.txt isječke
 * kada su dostupni; za parove bez geometrije sigurno koristi izravne koordinate stajališta.
 */
export function expandStopSequenceWithShapes(
  stopIds: string[],
  routeId: string | undefined,
  dataset: GtfsDataset
): ExpandedStopPath {
  const validStops: Array<{ id: string; lat: number; lng: number }> = [];
  for (const sid of stopIds) {
    const s = dataset.stopsById[sid];
    if (s) validStops.push(s);
  }
  if (validStops.length < 2) {
    return {
      points: validStops.map((s) => ({ lat: s.lat, lng: s.lng })),
      fullyShaped: false,
      shapedRatio: 0,
    };
  }

  const edgeShapes = routeId ? dataset.edgeShapes : undefined;
  const out: LatLng[] = [];
  const pushDedup = (pt: LatLng) => {
    const prev = out[out.length - 1];
    if (!prev || Math.abs(pt.lat - prev.lat) > 1e-5 || Math.abs(pt.lng - prev.lng) > 1e-5) {
      out.push({ lat: pt.lat, lng: pt.lng });
    }
  };

  let pairs = 0;
  let shapedPairs = 0;
  for (let i = 0; i < validStops.length - 1; i++) {
    const a = validStops[i];
    const b = validStops[i + 1];
    if (a.id === b.id) continue;
    pairs++;
    const slice = edgeShapes && routeId ? edgeShapes[edgeShapeKey(routeId, a.id, b.id)] : undefined;
    if (slice && slice.length >= 2) {
      shapedPairs++;
      for (const pt of slice) pushDedup(pt);
    } else {
      pushDedup({ lat: a.lat, lng: a.lng });
      pushDedup({ lat: b.lat, lng: b.lng });
    }
  }

  const shapedRatio = pairs > 0 ? shapedPairs / pairs : 0;
  return {
    points: out,
    fullyShaped: pairs > 0 && shapedPairs === pairs,
    shapedRatio,
  };
}

const BUILTIN_MODE_DISPLAY_ORDER: TransportMode[] = [
  'walk',
  'bike',
  'bajs',
  'tram',
  'bus',
  'rail',
  'car',
];
const BUILTIN_TRANSIT_DISPLAY_ORDER: TransitMode[] = ['tram', 'bus', 'rail'];

function isDirectMode(mode: string): mode is 'walk' | 'bike' | 'bajs' | 'car' {
  return mode === 'walk' || mode === 'bike' || mode === 'bajs' || mode === 'car';
}

function orderModesForDisplay(
  modes: TransportMode[],
  customSystems?: readonly CustomGtfsSystemMeta[]
): TransportMode[] {
  const unique = new Set(modes);
  const result: TransportMode[] = [];
  for (const m of BUILTIN_MODE_DISPLAY_ORDER) {
    if (unique.has(m)) {
      result.push(m);
      unique.delete(m);
    }
  }
  const customModes = [...unique].filter(isCustomTransitMode);
  if (customSystems && customSystems.length > 0) {
    const orderIdx = new Map(customSystems.map((s, idx) => [`custom:${s.id}`, idx]));
    customModes.sort((a, b) => (orderIdx.get(a) ?? 999) - (orderIdx.get(b) ?? 999));
  } else {
    customModes.sort();
  }
  result.push(...customModes);
  return result;
}

/** Formatira sažeti prikaz aktivnih načina putovanja za legendu i bočnu traku */
export function formatActiveModesLabel(
  modes: TransportMode[],
  useBajsForTransit = false,
  customSystems?: readonly CustomGtfsSystemMeta[]
): string {
  if (modes.length === 0) return 'Nije odabrano';
  const ordered = orderModesForDisplay(modes, customSystems);
  if (ordered.length === 0) return 'Nije odabrano';
  const hasTransit = ordered.some((m) => isAnyTransitMode(m));
  const labels = ordered.map((m) => getModeLabel(m, customSystems));
  if (useBajsForTransit && hasTransit && !ordered.includes('bajs')) {
    labels.push('Bajs');
  }
  return labels.join(' · ');
}

/**
 * Izdvaja točne oznake linija javnog prijevoza po modu iz odabrane opcije putovanja
 * (npr. Tramvaj 9 + Autobus 115 -> { tram: ['9'], bus: ['115'] }).
 */
export function extractSelectedRoutesByModeFromBreakdown(
  breakdown: ModeBreakdown | null | undefined
): SelectedRoutesByMode | null {
  if (!breakdown) return null;
  const collected = new Map<TransitMode, Set<string>>();
  const addRoute = (mode: string, shortName: string | undefined) => {
    if (!isAnyTransitMode(mode)) return;
    const cleaned = (shortName ?? '').trim();
    if (!cleaned) return;
    let set = collected.get(mode);
    if (!set) {
      set = new Set<string>();
      collected.set(mode, set);
    }
    set.add(cleaned);
  };

  if (breakdown.legs && breakdown.legs.length > 0) {
    for (const leg of breakdown.legs) {
      addRoute(leg.mode, leg.routeShortName);
    }
  } else if (breakdown.route?.segments) {
    for (const seg of breakdown.route.segments) {
      if (seg.kind === 'ride') {
        addRoute(seg.mode, seg.routeShortName);
      }
    }
  }

  if (collected.size === 0) return null;
  const out: SelectedRoutesByMode = {};
  for (const [mode, set] of collected.entries()) {
    out[mode] = [...set];
  }
  return out;
}

function normalizeRoutesForMode(
  routesByMode: SelectedRoutesByMode | null | undefined,
  mode: TransitMode
): string[] {
  const raw = routesByMode?.[mode];
  if (!raw || raw.length === 0) return [];
  const unique = [...new Set(raw.map((s) => s.trim()).filter(Boolean))];
  unique.sort((a, b) => a.localeCompare(b, 'hr', { numeric: true }));
  return unique;
}

/** Uspoređuje dva filtra linija neovisno o redoslijedu oznaka unutar pojedinog moda */
export function areSelectedRoutesEqual(
  a: SelectedRoutesByMode | null | undefined,
  b: SelectedRoutesByMode | null | undefined,
  modesToCheck: readonly TransitMode[]
): boolean {
  for (const mode of modesToCheck) {
    const la = normalizeRoutesForMode(a, mode);
    const lb = normalizeRoutesForMode(b, mode);
    if (la.length !== lb.length) return false;
    for (let i = 0; i < la.length; i++) {
      if (la[i] !== lb[i]) return false;
    }
  }
  return true;
}

export interface FocusedModeFilter {
  modes: TransportMode[];
  useBajsForTransit: boolean;
  /** Točne linije odabrane opcije putovanja kada ih je moguće izdvojiti (npr. { tram: ['9'], bus: ['115'] }) */
  selectedRoutesByMode?: SelectedRoutesByMode;
  /** True kada je odabrana opcija uža ili različita od ukupnog odabira u bočnoj traci */
  isSubset: boolean;
  label: string;
}

/**
 * Pretvara ključ odabrane stavke iz „Usporedba načina” u točan podskup modova (i linija) za prikaz
 * prostorne dostupnosti na karti (npr. 'bike', 'transit:tram' + { tram: ['9'] }, 'transit:bus+tram' + { tram: ['9'], bus: ['115'] }).
 */
export function resolveFocusedBreakdownFilter(
  key: string | null | undefined,
  activeModes: TransportMode[],
  activeUseBajsForTransit: boolean,
  customSystems?: readonly CustomGtfsSystemMeta[],
  focusedRoutesByMode?: SelectedRoutesByMode | null,
  activeSelectedRoutesByMode?: SelectedRoutesByMode | null
): FocusedModeFilter | null {
  if (!key) return null;
  const baseKey = key.split('#')[0];
  if (!baseKey) return null;
  const activeSet = new Set<TransportMode>(activeModes);
  const effectiveActiveBajs = activeUseBajsForTransit && activeModes.some((m) => isAnyTransitMode(m));

  if (isDirectMode(baseKey)) {
    const isSubset = !(activeSet.size === 1 && activeSet.has(baseKey) && !effectiveActiveBajs);
    return {
      modes: [baseKey],
      useBajsForTransit: false,
      isSubset,
      label: MODE_LABELS[baseKey],
    };
  }

  if (baseKey.startsWith('transit:')) {
    const tokens = baseKey
      .slice('transit:'.length)
      .split('+')
      .map((t) => t.trim())
      .filter(Boolean);
    const tokenSet = new Set(tokens);
    const builtinModes = BUILTIN_TRANSIT_DISPLAY_ORDER.filter((m) => tokenSet.has(m));
    const customModes = tokens.filter(isCustomTransitMode);
    const uniqueCustom = [...new Set(customModes)];
    if (customSystems && customSystems.length > 0) {
      const orderIdx = new Map(customSystems.map((s, idx) => [`custom:${s.id}`, idx]));
      uniqueCustom.sort((a, b) => (orderIdx.get(a) ?? 999) - (orderIdx.get(b) ?? 999));
    } else {
      uniqueCustom.sort();
    }
    const transitModes: TransitMode[] = [...builtinModes, ...uniqueCustom];
    if (transitModes.length === 0) return null;
    const nextBajs = tokenSet.has('bajs');

    let cleanedRoutes: SelectedRoutesByMode | undefined;
    if (focusedRoutesByMode) {
      const scoped: SelectedRoutesByMode = {};
      let hasAnyRoute = false;
      for (const mode of transitModes) {
        const list = normalizeRoutesForMode(focusedRoutesByMode, mode);
        if (list.length > 0) {
          scoped[mode] = list;
          hasAnyRoute = true;
        }
      }
      if (hasAnyRoute) cleanedRoutes = scoped;
    }

    const sameModes =
      activeSet.size === transitModes.length && transitModes.every((m) => activeSet.has(m));
    const sameRoutes = cleanedRoutes
      ? areSelectedRoutesEqual(cleanedRoutes, activeSelectedRoutesByMode, transitModes)
      : true;
    const isSubset = !(sameModes && effectiveActiveBajs === nextBajs && sameRoutes);
    const labelParts = transitModes.map((m) => {
      const baseLabel = getModeLabel(m, customSystems);
      const lines = cleanedRoutes?.[m];
      return lines && lines.length > 0 ? `${baseLabel} ${lines.join(', ')}` : baseLabel;
    });
    if (nextBajs) labelParts.push(MODE_LABELS.bajs);
    return {
      modes: transitModes,
      useBajsForTransit: nextBajs,
      ...(cleanedRoutes ? { selectedRoutesByMode: cleanedRoutes } : {}),
      isSubset,
      label: labelParts.join(' + '),
    };
  }

  return null;
}
