import { polylineLengthKm } from './routeHelpers';
import type { LatLng, RouteGeometry, RouteSegment } from './types';
import { haversineKm } from './zagrebGeography';

export type SnapProfile = 'foot' | 'bike' | 'car';
export type RouteSnapStatus = 'idle' | 'loading' | 'snapped' | 'partial' | 'fallback';

export interface SnapLegRequest {
  segmentIndex: number;
  cacheKey: string;
  profile: SnapProfile;
  points: LatLng[];
  continueStraight?: boolean;
}

export interface SnapLegResult {
  points: LatLng[];
  distanceMeters?: number;
  durationSeconds?: number;
}

/** Najmanja udaljenost (km) iznad koje se za automobil dodaje kratka točkasta pješačka spojnica do ceste */
export const CAR_CONNECTOR_MIN_KM = 0.025;
/** Raspon udaljenosti (km) u kojem se pješačka/biciklistička ruta vizualno spaja na točnu polaznu/završnu točku */
const SURFACE_STITCH_MIN_KM = 0.008;
const SURFACE_STITCH_MAX_KM = 0.6;
/** Minimalna duljina dionice (km) vrijedna slanja na mrežno prilagođavanje */
const MIN_SNAP_SPAN_KM = 0.03;
const MIN_CAR_SNAP_SPAN_KM = 0.025;
const MAX_TRANSIT_WAYPOINTS = 75;

/** Stabilan ključ predmemorije za jedan zahtjev usklađivanja dionice */
export function makeSnapCacheKey(
  profile: SnapProfile,
  points: LatLng[],
  continueStraight = false
): string {
  const coords = points.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join(';');
  return `${profile}|${continueStraight ? 1 : 0}|${coords}`;
}

/** Stabilan tekstualni potpis rute za sprječavanje suvišnih mrežnih zahtjeva */
export function getRouteFingerprint(route: RouteGeometry | null): string {
  if (!route || route.segments.length === 0) return '';
  return route.segments
    .map((seg) => {
      const first = seg.points[0];
      const mid = seg.points[Math.floor(seg.points.length / 2)];
      const last = seg.points[seg.points.length - 1];
      const fStr = first ? `${first.lat.toFixed(5)},${first.lng.toFixed(5)}` : 'x';
      const mStr = mid ? `${mid.lat.toFixed(5)},${mid.lng.toFixed(5)}` : 'x';
      const lStr = last ? `${last.lat.toFixed(5)},${last.lng.toFixed(5)}` : 'x';
      return `${seg.mode}:${seg.kind}:${seg.snapped ? 1 : 0}:${seg.routeId ?? ''}:${seg.points.length}:${fStr}>${mStr}>${lStr}`;
    })
    .join('|');
}

function dedupeAndCapWaypoints(points: LatLng[], maxPoints: number): LatLng[] {
  const deduped: LatLng[] = [];
  for (const pt of points) {
    const prev = deduped[deduped.length - 1];
    if (!prev || haversineKm(prev.lat, prev.lng, pt.lat, pt.lng) > 0.005) {
      deduped.push({ lat: pt.lat, lng: pt.lng });
    }
  }
  if (deduped.length <= maxPoints) return deduped;
  const sampled: LatLng[] = [];
  const step = (deduped.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints - 1; i++) {
    sampled.push(deduped[Math.round(i * step)]);
  }
  sampled.push(deduped[deduped.length - 1]);
  return sampled;
}

/**
 * Gradi popis zahtjeva za prilagođavanje onih dionica rute koje još nisu usklađene s mrežom.
 * Preskače već usklađene GTFS shapes.txt dionice, vlakove (ne smiju na auto-ceste) i prekratke spojnice.
 */
export function buildSnapBatchForRoute(route: RouteGeometry): SnapLegRequest[] {
  const requests: SnapLegRequest[] = [];

  for (let i = 0; i < route.segments.length; i++) {
    const seg = route.segments[i];
    if (seg.snapped === true || seg.points.length < 2) continue;

    const first = { lat: seg.points[0].lat, lng: seg.points[0].lng };
    const last = { lat: seg.points[seg.points.length - 1].lat, lng: seg.points[seg.points.length - 1].lng };
    const directKm = haversineKm(first.lat, first.lng, last.lat, last.lng);

    if (seg.kind === 'walk' || seg.kind === 'transfer' || seg.mode === 'walk') {
      if (directKm < MIN_SNAP_SPAN_KM) continue;
      const pts = [first, last];
      requests.push({
        segmentIndex: i,
        profile: 'foot',
        points: pts,
        cacheKey: makeSnapCacheKey('foot', pts, false),
      });
    } else if (seg.mode === 'bike' || seg.mode === 'bajs') {
      if (directKm < MIN_SNAP_SPAN_KM) continue;
      const pts = [first, last];
      requests.push({
        segmentIndex: i,
        profile: 'bike',
        points: pts,
        cacheKey: makeSnapCacheKey('bike', pts, false),
      });
    } else if (seg.mode === 'car') {
      if (directKm < MIN_CAR_SNAP_SPAN_KM) continue;
      // Šaljemo isključivo polazište i odredište kako bi usmjereni cestovni graf poštovao jednosmjerne ulice
      const pts = [first, last];
      requests.push({
        segmentIndex: i,
        profile: 'car',
        points: pts,
        cacheKey: makeSnapCacheKey('car', pts, false),
      });
    } else if (seg.mode === 'bus' || seg.mode === 'tram') {
      // Zamjensko prilagođavanje cesti za autobus/tramvaj bez GTFS shapes.txt geometrije
      const raw = seg.snapWaypoints && seg.snapWaypoints.length >= 2 ? seg.snapWaypoints : seg.points;
      const pts = dedupeAndCapWaypoints(raw, MAX_TRANSIT_WAYPOINTS);
      if (pts.length < 2) continue;
      requests.push({
        segmentIndex: i,
        profile: 'car',
        points: pts,
        continueStraight: true,
        cacheKey: makeSnapCacheKey('car', pts, true),
      });
    }
    // seg.mode === 'rail' namjerno se ne šalje na cestovni OSRM
  }

  return requests;
}

export interface ApplySnapOutcome {
  route: RouteGeometry;
  matchedCount: number;
  failedCount: number;
  pendingCount: number;
}

/**
 * Primjenjuje dohvaćene geometrije na izvornu rutu.
 * Za automobil koji započinje ili završava izvan kolnika (npr. pješačka zona) dodaje kratku točkastu pješačku spojnicu.
 */
export function applySnappedBatchToRoute(
  route: RouteGeometry,
  snappedByKey: ReadonlyMap<string, SnapLegResult | null>,
  requests: SnapLegRequest[]
): ApplySnapOutcome {
  if (requests.length === 0) {
    return { route, matchedCount: 0, failedCount: 0, pendingCount: 0 };
  }

  const reqByIndex = new Map<number, SnapLegRequest>();
  for (const r of requests) reqByIndex.set(r.segmentIndex, r);

  const nextSegments: RouteSegment[] = [];
  let matchedCount = 0;
  let failedCount = 0;
  let pendingCount = 0;

  for (let i = 0; i < route.segments.length; i++) {
    const seg = route.segments[i];
    const req = reqByIndex.get(i);
    if (!req) {
      nextSegments.push(seg);
      continue;
    }

    if (!snappedByKey.has(req.cacheKey)) {
      pendingCount++;
      nextSegments.push(seg);
      continue;
    }

    const res = snappedByKey.get(req.cacheKey);
    if (!res || res.points.length < 2) {
      failedCount++;
      nextSegments.push(seg);
      continue;
    }

    const resDistanceKm =
      typeof res.distanceMeters === 'number' && Number.isFinite(res.distanceMeters) && res.distanceMeters > 0
        ? res.distanceMeters / 1000
        : polylineLengthKm(res.points);

    if (seg.mode === 'car') {
      const first = req.points[0];
      const last = req.points[req.points.length - 1];
      const snappedFirst = res.points[0];
      const snappedLast = res.points[res.points.length - 1];
      const startGap = haversineKm(first.lat, first.lng, snappedFirst.lat, snappedFirst.lng);
      const endGap = haversineKm(last.lat, last.lng, snappedLast.lat, snappedLast.lng);

      if (startGap > CAR_CONNECTOR_MIN_KM) {
        nextSegments.push({
          mode: 'walk',
          kind: 'walk',
          points: [first, snappedFirst],
          label: 'Pristup do ceste',
          distanceKm: startGap,
          snapped: true,
        });
      }
      nextSegments.push({ ...seg, points: res.points, distanceKm: resDistanceKm, snapped: true });
      if (endGap > CAR_CONNECTOR_MIN_KM) {
        nextSegments.push({
          mode: 'walk',
          kind: 'walk',
          points: [snappedLast, last],
          label: 'Pristup od ceste',
          distanceKm: endGap,
          snapped: true,
        });
      }
      matchedCount++;
    } else if (seg.kind === 'walk' || seg.kind === 'transfer' || seg.mode === 'bike' || seg.mode === 'bajs') {
      const first = req.points[0];
      const last = req.points[req.points.length - 1];
      const snappedFirst = res.points[0];
      const snappedLast = res.points[res.points.length - 1];
      const startGap = haversineKm(first.lat, first.lng, snappedFirst.lat, snappedFirst.lng);
      const endGap = haversineKm(last.lat, last.lng, snappedLast.lat, snappedLast.lng);
      const stitched = res.points.slice();
      let extraKm = 0;
      if (startGap > SURFACE_STITCH_MIN_KM && startGap < SURFACE_STITCH_MAX_KM) {
        stitched.unshift(first);
        extraKm += startGap;
      }
      if (endGap > SURFACE_STITCH_MIN_KM && endGap < SURFACE_STITCH_MAX_KM) {
        stitched.push(last);
        extraKm += endGap;
      }
      nextSegments.push({ ...seg, points: stitched, distanceKm: resDistanceKm + extraKm, snapped: true });
      matchedCount++;
    } else {
      // Autobus / tramvaj bez shapes.txt — odbaci očito nerealne obilaske
      const baseLen = polylineLengthKm(req.points);
      const snappedLen = polylineLengthKm(res.points);
      if (snappedLen > Math.max(2.0, baseLen * 4.5 + 2.0)) {
        failedCount++;
        nextSegments.push(seg);
      } else {
        nextSegments.push({ ...seg, points: res.points, distanceKm: resDistanceKm, snapped: true });
        matchedCount++;
      }
    }
  }

  return {
    route: { segments: nextSegments, waypoints: route.waypoints },
    matchedCount,
    failedCount,
    pendingCount,
  };
}
