import { edgeShapeKey } from './routeHelpers';
import type { GtfsDataset, GtfsEdge, GtfsRoute, GtfsStop, LatLng, TransitMode } from './types';
import { buildTransferIndex } from './zagrebGtfs';

const BUILTIN_MODE_TO_CODE: Record<string, number> = { tram: 0, bus: 1, rail: 2 };
const BUILTIN_CODE_TO_MODE: TransitMode[] = ['tram', 'bus', 'rail'];
const COORD_SCALE = 1e5;

/** Kompaktan JSON format za brz prijenos i predmemoriranje obrađenog GTFS skupa */
export interface CompactGtfsPayload {
  v: 1;
  sourceLabel: string;
  loadedSources: string[];
  /** Dodatni vlastiti modovi javnog prijevoza (kodovi >= 3 -> extraModes[code - 3]) */
  extraModes?: string[];
  /** [id, name, lat, lng] */
  stops: Array<[string, string, number, number]>;
  /** [id, shortName, longName, modeCode, color, stopPathIndices[][]] */
  routes: Array<[string, string, string, number, string, number[][]]>;
  /** [fromIdx, toIdx, routeIdx, modeCode, runTimeTenths, depsWdDelta, depsWeDelta, shapeIdx?] */
  edges: Array<[number, number, number, number, number, number[], number[], number?]>;
  /** Deduplicirane delta-kodirane geometrije (1e5 stupnjeva: [lat0, lng0, dLat1, dLng1, ...]) */
  shapes?: number[][];
}

function encodeDeltas(sorted: number[] | undefined): number[] {
  if (!sorted || sorted.length === 0) return [];
  const out = new Array<number>(sorted.length);
  out[0] = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    out[i] = sorted[i] - sorted[i - 1];
  }
  return out;
}

function decodeDeltas(deltas: number[]): number[] {
  if (deltas.length === 0) return [];
  const out = new Array<number>(deltas.length);
  let acc = 0;
  for (let i = 0; i < deltas.length; i++) {
    acc += deltas[i];
    out[i] = acc;
  }
  return out;
}

function encodePolyline(points: LatLng[]): number[] {
  const out = new Array<number>(points.length * 2);
  let prevLat = 0;
  let prevLng = 0;
  for (let i = 0; i < points.length; i++) {
    const qLat = Math.round(points[i].lat * COORD_SCALE);
    const qLng = Math.round(points[i].lng * COORD_SCALE);
    out[i * 2] = qLat - prevLat;
    out[i * 2 + 1] = qLng - prevLng;
    prevLat = qLat;
    prevLng = qLng;
  }
  return out;
}

function decodePolyline(nums: number[]): LatLng[] {
  const count = Math.floor(nums.length / 2);
  const out = new Array<LatLng>(count);
  let lat = 0;
  let lng = 0;
  for (let i = 0; i < count; i++) {
    lat += nums[i * 2];
    lng += nums[i * 2 + 1];
    out[i] = { lat: lat / COORD_SCALE, lng: lng / COORD_SCALE };
  }
  return out;
}

/** Pretvara GtfsDataset u kompaktni JSON bez duplikata i s delta-kodiranim polascima i geometrijama */
export function serializeGtfsDataset(dataset: GtfsDataset): CompactGtfsPayload {
  const extraModes: string[] = [];
  const extraModeToCode = new Map<string, number>();
  const getModeCode = (mode: TransitMode): number => {
    const builtin = BUILTIN_MODE_TO_CODE[mode];
    if (builtin !== undefined) return builtin;
    const existing = extraModeToCode.get(mode);
    if (existing !== undefined) return existing;
    const code = BUILTIN_CODE_TO_MODE.length + extraModes.length;
    extraModes.push(mode);
    extraModeToCode.set(mode, code);
    return code;
  };

  const stopIdxById = new Map<string, number>();
  const stops: CompactGtfsPayload['stops'] = dataset.stops.map((s, idx) => {
    stopIdxById.set(s.id, idx);
    return [s.id, s.name, Number(s.lat.toFixed(6)), Number(s.lng.toFixed(6))];
  });

  const routeIdxById = new Map<string, number>();
  const routes: CompactGtfsPayload['routes'] = dataset.routes.map((r, idx) => {
    routeIdxById.set(r.id, idx);
    const rawPaths = r.stopPaths && r.stopPaths.length > 0 ? r.stopPaths : [r.stopIds];
    const encodedPaths = rawPaths
      .map((path) => path.map((sid) => stopIdxById.get(sid) ?? -1).filter((n) => n >= 0))
      .filter((p) => p.length >= 2);
    return [r.id, r.shortName, r.longName, getModeCode(r.mode), r.color ?? '', encodedPaths];
  });

  const shapePool: number[][] = [];
  const shapeIdxByKey = new Map<string, number>();
  const edgeShapes = dataset.edgeShapes;

  const edges: CompactGtfsPayload['edges'] = [];
  for (const list of Object.values(dataset.edgesByFromStop)) {
    for (const e of list) {
      const fi = stopIdxById.get(e.fromStopId);
      const ti = stopIdxById.get(e.toStopId);
      const ri = routeIdxById.get(e.routeId);
      if (fi === undefined || ti === undefined || ri === undefined) continue;

      let shapeIdx: number | undefined;
      if (edgeShapes) {
        const poly = edgeShapes[edgeShapeKey(e.routeId, e.fromStopId, e.toStopId)];
        if (poly && poly.length >= 2) {
          const encoded = encodePolyline(poly);
          const dedupeKey = encoded.join(',');
          const existing = shapeIdxByKey.get(dedupeKey);
          if (existing !== undefined) {
            shapeIdx = existing;
          } else {
            shapeIdx = shapePool.length;
            shapePool.push(encoded);
            shapeIdxByKey.set(dedupeKey, shapeIdx);
          }
        }
      }

      const tuple: CompactGtfsPayload['edges'][number] = [
        fi,
        ti,
        ri,
        getModeCode(e.mode),
        Math.max(1, Math.round(e.runTimeMin * 10)),
        encodeDeltas(e.departuresWd),
        encodeDeltas(e.departuresWe),
      ];
      if (shapeIdx !== undefined) tuple.push(shapeIdx);
      edges.push(tuple);
    }
  }

  return {
    v: 1,
    sourceLabel: dataset.sourceLabel,
    loadedSources: dataset.loadedSources,
    extraModes: extraModes.length > 0 ? extraModes : undefined,
    stops,
    routes,
    edges,
    shapes: shapePool.length > 0 ? shapePool : undefined,
  };
}

/** Obnavlja puni GtfsDataset (uključujući indeks presjedanja i geometrije linija) iz kompaktnog JSON zapisa */
export function deserializeGtfsDataset(
  payload: CompactGtfsPayload,
  options?: { isCustom?: boolean; sourceLabel?: string }
): GtfsDataset {
  if (!payload || payload.v !== 1 || !Array.isArray(payload.stops) || !Array.isArray(payload.routes)) {
    throw new Error('Neispravan kompaktni GTFS zapis.');
  }

  const modeLookup: TransitMode[] = [
    ...BUILTIN_CODE_TO_MODE,
    ...((Array.isArray(payload.extraModes) ? payload.extraModes : []) as TransitMode[]),
  ];
  const resolveMode = (code: number): TransitMode => modeLookup[code] ?? 'bus';

  const stops: GtfsStop[] = payload.stops.map(([id, name, lat, lng]) => ({ id, name, lat, lng }));
  const stopsById: Record<string, GtfsStop> = {};
  for (const s of stops) stopsById[s.id] = s;

  const routes: GtfsRoute[] = payload.routes.map(([id, shortName, longName, modeCode, color, paths]) => {
    const mode = resolveMode(modeCode);
    const stopPaths = paths
      .map((p) => p.map((idx) => stops[idx]?.id).filter((sid): sid is string => Boolean(sid)))
      .filter((p) => p.length >= 2);
    const stopIds = stopPaths[0] ?? [];
    return {
      id,
      shortName,
      longName,
      mode,
      color: color || undefined,
      stopIds,
      stopPaths: stopPaths.length > 0 ? stopPaths : undefined,
    };
  });
  const routesById: Record<string, GtfsRoute> = {};
  for (const r of routes) routesById[r.id] = r;

  const decodedShapes: LatLng[][] = Array.isArray(payload.shapes)
    ? payload.shapes.map((nums) => (Array.isArray(nums) ? decodePolyline(nums) : []))
    : [];
  const edgeShapes: Record<string, LatLng[]> = {};
  let hasEdgeShapes = false;

  const edgesByFromStop: Record<string, GtfsEdge[]> = {};
  for (const s of stops) edgesByFromStop[s.id] = [];

  for (const [fi, ti, ri, modeCode, runTenths, wdDelta, weDelta, shapeIdx] of payload.edges) {
    const fromStop = stops[fi];
    const toStop = stops[ti];
    const route = routes[ri];
    if (!fromStop || !toStop || !route) continue;
    edgesByFromStop[fromStop.id].push({
      fromStopId: fromStop.id,
      toStopId: toStop.id,
      routeId: route.id,
      mode: resolveMode(modeCode),
      runTimeMin: runTenths / 10,
      departuresWd: decodeDeltas(wdDelta),
      departuresWe: decodeDeltas(weDelta),
    });
    if (typeof shapeIdx === 'number' && shapeIdx >= 0 && shapeIdx < decodedShapes.length) {
      const poly = decodedShapes[shapeIdx];
      if (poly.length >= 2) {
        edgeShapes[edgeShapeKey(route.id, fromStop.id, toStop.id)] = poly;
        hasEdgeShapes = true;
      }
    }
  }

  const label = options?.sourceLabel ?? payload.sourceLabel;
  return {
    sourceLabel: label,
    isCustom: options?.isCustom ?? true,
    loadedSources: options?.sourceLabel ? [options.sourceLabel] : payload.loadedSources,
    stops,
    stopsById,
    routes,
    routesById,
    edgesByFromStop,
    transfersByStop: buildTransferIndex(stops, 360),
    edgeShapes: hasEdgeShapes ? edgeShapes : undefined,
  };
}

/** Izdvaja podskup GTFS podataka za određene načine prijevoza (npr. ugrađeni HŽPP uz službeni ZET) */
export function filterGtfsDatasetByModes(
  dataset: GtfsDataset,
  allowedModes: TransitMode[],
  sourceLabel?: string
): GtfsDataset {
  const allowed = new Set<TransitMode>(allowedModes);
  const usedStops = new Set<string>();
  const routes = dataset.routes.filter((r) => allowed.has(r.mode));
  const routesById: Record<string, GtfsRoute> = {};
  for (const r of routes) routesById[r.id] = r;

  const edgesByFromStop: Record<string, GtfsEdge[]> = {};
  const edgeShapes: Record<string, LatLng[]> = {};
  let hasEdgeShapes = false;
  for (const [sid, list] of Object.entries(dataset.edgesByFromStop)) {
    const kept = list.filter((e) => allowed.has(e.mode));
    if (kept.length > 0) {
      edgesByFromStop[sid] = kept;
      usedStops.add(sid);
      for (const e of kept) {
        usedStops.add(e.toStopId);
        if (dataset.edgeShapes) {
          const k = edgeShapeKey(e.routeId, e.fromStopId, e.toStopId);
          const poly = dataset.edgeShapes[k];
          if (poly) {
            edgeShapes[k] = poly;
            hasEdgeShapes = true;
          }
        }
      }
    }
  }

  const stops = dataset.stops.filter((s) => usedStops.has(s.id));
  const stopsById: Record<string, GtfsStop> = {};
  for (const s of stops) {
    stopsById[s.id] = s;
    if (!edgesByFromStop[s.id]) edgesByFromStop[s.id] = [];
  }

  const label = sourceLabel ?? dataset.sourceLabel;
  return {
    sourceLabel: label,
    isCustom: dataset.isCustom,
    loadedSources: [label],
    stops,
    stopsById,
    routes,
    routesById,
    edgesByFromStop,
    transfersByStop: buildTransferIndex(stops, 360),
    edgeShapes: hasEdgeShapes ? edgeShapes : undefined,
  };
}
