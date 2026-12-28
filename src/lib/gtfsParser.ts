import JSZip from 'jszip';
import Papa from 'papaparse';
import { TRANSIT_LINE_COLORS } from './bands';
import { edgeShapeKey, sliceShapeBetweenStops } from './routeHelpers';
import type { GtfsDataset, GtfsEdge, GtfsRoute, GtfsStop, LatLng, TransitMode } from './types';
import { haversineKm } from './zagrebGeography';
import { buildTransferIndex } from './zagrebGtfs';

/** Maksimalna veličina GTFS ZIP arhive koja se obrađuje u pregledniku (80 MB) */
const MAX_ZIP_BYTES = 80 * 1024 * 1024;
/** Maksimalna veličina raspakirane datoteke shapes.txt (25 MB) */
const MAX_SHAPES_CHARS = 25 * 1024 * 1024;

/** Prošireni geografski okvir za filtriranje nacionalnih GTFS skupova (npr. HŽPP) */
const GTFS_FILTER_BOUNDS = {
  minLat: 45.45,
  maxLat: 46.18,
  minLng: 15.38,
  maxLng: 16.72,
};

/** Pretvara GTFS route_type (standardni i prošireni HVT) u naš tip javnog prijevoza */
export function mapGtfsRouteType(rawType: string | undefined): TransitMode | null {
  const code = Number.parseInt((rawType ?? '').trim(), 10);
  if (!Number.isFinite(code)) return 'bus';
  if (code === 0 || (code >= 900 && code <= 907)) return 'tram';
  if (code === 1 || code === 2 || (code >= 100 && code <= 117)) return 'rail';
  if (code === 3 || code === 11 || (code >= 700 && code <= 717)) return 'bus';
  if (code === 5 || code === 6 || code === 7) return 'tram';
  return 'bus';
}

/** Pretvara GTFS vrijeme "HH:MM:SS" (može biti >= 24:00:00) u minute od ponoći */
export function parseGtfsTimeToMinutes(value: string | undefined): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(':');
  if (parts.length < 2) return null;
  const h = Number.parseInt(parts[0], 10);
  const m = Number.parseInt(parts[1], 10);
  const s = parts[2] ? Number.parseInt(parts[2], 10) : 0;
  if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(s)) return null;
  return h * 60 + m + s / 60;
}

/** Pronalazi GTFS datoteku unutar ZIP arhive (podržava i ugniježđene mape) */
function findZipEntry(zip: JSZip, fileName: string): JSZip.JSZipObject | null {
  const lower = fileName.toLowerCase();
  const entries = Object.values(zip.files);
  for (const entry of entries) {
    if (entry.dir) continue;
    const base = entry.name.split('/').pop()?.toLowerCase();
    if (base === lower) return entry;
  }
  return null;
}

/** Brzi RFC-4180 parser jednog CSV retka (izbjegava milijun instanciranja PapaParse-a na stop_times.txt) */
function fastSplitCsvLine(line: string): string[] {
  const out: string[] = [];
  const len = line.length;
  let i = 0;
  while (i <= len) {
    if (i < len && line.charCodeAt(i) === 34) {
      i++;
      let start = i;
      let val = '';
      while (i < len) {
        const ch = line.charCodeAt(i);
        if (ch === 34) {
          if (i + 1 < len && line.charCodeAt(i + 1) === 34) {
            val += line.slice(start, i + 1);
            i += 2;
            start = i;
          } else {
            val += line.slice(start, i);
            i++;
            break;
          }
        } else {
          i++;
        }
      }
      out.push(val);
      while (i < len && line.charCodeAt(i) !== 44) i++;
      if (i < len && line.charCodeAt(i) === 44) i++;
      else break;
    } else {
      const comma = line.indexOf(',', i);
      if (comma === -1) {
        out.push(line.slice(i));
        break;
      }
      out.push(line.slice(i, comma));
      i = comma + 1;
    }
  }
  return out;
}

/** Brzo izdvaja prvi stupac (ili n-ti) bez alociranja cijelog niza polja radi preskakanja tuđih trip_id zapisa */
function peekCsvColumn(text: string, lineStart: number, lineEnd: number, colIdx: number): string {
  let pos = lineStart;
  let col = 0;
  while (pos < lineEnd && col < colIdx) {
    if (text.charCodeAt(pos) === 34) {
      pos++;
      while (pos < lineEnd) {
        if (text.charCodeAt(pos) === 34) {
          if (pos + 1 < lineEnd && text.charCodeAt(pos + 1) === 34) pos += 2;
          else {
            pos++;
            break;
          }
        } else {
          pos++;
        }
      }
    }
    const comma = text.indexOf(',', pos);
    if (comma === -1 || comma >= lineEnd) return '';
    pos = comma + 1;
    col++;
  }
  if (pos >= lineEnd) return '';
  if (text.charCodeAt(pos) === 34) {
    pos++;
    const endQuote = text.indexOf('"', pos);
    if (endQuote === -1 || endQuote > lineEnd) return text.slice(pos, lineEnd).trim();
    if (endQuote + 1 < lineEnd && text.charCodeAt(endQuote + 1) === 34) {
      return fastSplitCsvLine(text.slice(lineStart, lineEnd))[colIdx]?.trim() ?? '';
    }
    return text.slice(pos, endQuote).trim();
  }
  const comma = text.indexOf(',', pos);
  const stop = comma === -1 || comma > lineEnd ? lineEnd : comma;
  return text.slice(pos, stop).trim();
}

function parseCsvTable<T extends Record<string, string>>(text: string): T[] {
  const cleaned = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const res = Papa.parse<T>(cleaned, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim(),
  });
  return res.data;
}

export interface GtfsParseOptions {
  sourceName: string;
  onProgress?: (message: string) => void;
  /** Opcionalno dodjeljuje svim linijama i vezama vlastiti mod (npr. custom:metro1) */
  overrideMode?: TransitMode;
  /** Opcionalna boja linija vlastitog sustava */
  overrideColor?: string;
}

/**
 * Parsira GTFS .zip datoteku (ArrayBuffer / Uint8Array) u indeksirani GtfsDataset.
 * Koristi JSZip za raspakiravanje i PapaParse za CSV tablice.
 */
export async function parseGtfsZipBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options: GtfsParseOptions
): Promise<GtfsDataset> {
  const byteLength = buffer instanceof Uint8Array ? buffer.byteLength : buffer.byteLength;
  if (byteLength === 0) {
    throw new Error('Odabrana datoteka je prazna.');
  }
  if (byteLength > MAX_ZIP_BYTES) {
    throw new Error('GTFS ZIP arhiva prelazi dopuštenu veličinu od 80 MB.');
  }

  options.onProgress?.('Raspakiravanje GTFS arhive...');
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error('Datoteka nije valjana ZIP arhiva.');
  }

  const stopsEntry = findZipEntry(zip, 'stops.txt');
  const routesEntry = findZipEntry(zip, 'routes.txt');
  const tripsEntry = findZipEntry(zip, 'trips.txt');
  const stopTimesEntry = findZipEntry(zip, 'stop_times.txt');
  const calendarEntry = findZipEntry(zip, 'calendar.txt');
  const calendarDatesEntry = findZipEntry(zip, 'calendar_dates.txt');
  const shapesEntry = findZipEntry(zip, 'shapes.txt');

  const missing: string[] = [];
  if (!stopsEntry) missing.push('stops.txt');
  if (!routesEntry) missing.push('routes.txt');
  if (!tripsEntry) missing.push('trips.txt');
  if (!stopTimesEntry) missing.push('stop_times.txt');
  if (missing.length > 0) {
    throw new Error(`GTFS arhivi nedostaju obvezne datoteke: ${missing.join(', ')}.`);
  }

  // Prefiks izvora sprječava kolizije ID-eva kod spajanja ZET i HŽPP arhiva
  const prefix = `${options.sourceName.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18) || 'gtfs'}_${Math.floor(byteLength % 10000)}_`;

  options.onProgress?.('Učitavanje stajališta i linija...');
  const [stopsText, routesText, tripsText, calendarText, calendarDatesText] = await Promise.all([
    stopsEntry!.async('string'),
    routesEntry!.async('string'),
    tripsEntry!.async('string'),
    calendarEntry ? calendarEntry.async('string') : Promise.resolve(''),
    calendarDatesEntry ? calendarDatesEntry.async('string') : Promise.resolve(''),
  ]);

  const rawStops = parseCsvTable<{
    stop_id?: string;
    stop_name?: string;
    stop_lat?: string;
    stop_lon?: string;
    location_type?: string;
  }>(stopsText);

  const allValidStops: Array<{ rawId: string; stop: GtfsStop }> = [];
  for (const row of rawStops) {
    const rawId = row.stop_id?.trim();
    const lat = Number.parseFloat(row.stop_lat ?? '');
    const lng = Number.parseFloat(row.stop_lon ?? '');
    if (!rawId || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    allValidStops.push({
      rawId,
      stop: {
        id: `${prefix}${rawId}`,
        name: (row.stop_name ?? rawId).trim(),
        lat,
        lng,
      },
    });
  }

  if (allValidStops.length === 0) {
    throw new Error('U datoteci stops.txt nisu pronađena valjana stajališta s koordinatama.');
  }

  // Filtriraj na šire zagrebačko područje; ako nema nijednog (npr. testni skup), zadrži sve do 4000
  let filteredStops = allValidStops.filter(
    ({ stop }) =>
      stop.lat >= GTFS_FILTER_BOUNDS.minLat &&
      stop.lat <= GTFS_FILTER_BOUNDS.maxLat &&
      stop.lng >= GTFS_FILTER_BOUNDS.minLng &&
      stop.lng <= GTFS_FILTER_BOUNDS.maxLng
  );
  if (filteredStops.length === 0) {
    filteredStops = allValidStops.slice(0, 4000);
  }

  const rawToPrefixedStop: Record<string, string> = {};
  const stopsById: Record<string, GtfsStop> = {};
  for (const item of filteredStops) {
    rawToPrefixedStop[item.rawId] = item.stop.id;
    stopsById[item.stop.id] = item.stop;
  }

  // Kalendar usluga (WD / WE) — kombinira calendar.txt i calendar_dates.txt (ZET koristi calendar_dates.txt!)
  interface ServiceInfo {
    wd: boolean;
    we: boolean;
    wdWeight: number;
    weWeight: number;
    hasExplicitDate: boolean;
  }
  const serviceInfo = new Map<string, ServiceInfo>();
  const ensureSvc = (sid: string): ServiceInfo => {
    let info = serviceInfo.get(sid);
    if (!info) {
      info = { wd: false, we: false, wdWeight: 0, weWeight: 0, hasExplicitDate: false };
      serviceInfo.set(sid, info);
    }
    return info;
  };

  if (calendarText) {
    const rawCal = parseCsvTable<Record<string, string>>(calendarText);
    for (const row of rawCal) {
      const sid = row.service_id?.trim();
      if (!sid) continue;
      const wdDays =
        (row.monday === '1' ? 1 : 0) +
        (row.tuesday === '1' ? 1 : 0) +
        (row.wednesday === '1' ? 1 : 0) +
        (row.thursday === '1' ? 1 : 0) +
        (row.friday === '1' ? 1 : 0);
      const weDays = (row.saturday === '1' ? 1 : 0) + (row.sunday === '1' ? 1 : 0);
      const info = ensureSvc(sid);
      if (wdDays > 0) {
        info.wd = true;
        info.wdWeight += wdDays;
      }
      if (weDays > 0) {
        info.we = true;
        info.weWeight += weDays;
      }
    }
  }

  if (calendarDatesText) {
    const rawCd = parseCsvTable<{ service_id?: string; date?: string; exception_type?: string }>(
      calendarDatesText
    );
    for (const row of rawCd) {
      const sid = row.service_id?.trim();
      const d = row.date?.trim();
      const exc = row.exception_type?.trim();
      if (!sid || !d || d.length !== 8 || exc !== '1') continue;
      const year = Number.parseInt(d.slice(0, 4), 10);
      const month = Number.parseInt(d.slice(4, 6), 10);
      const dayNum = Number.parseInt(d.slice(6, 8), 10);
      if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(dayNum)) continue;
      const dow = new Date(Date.UTC(year, month - 1, dayNum)).getUTCDay();
      const info = ensureSvc(sid);
      info.hasExplicitDate = true;
      if (dow === 0 || dow === 6) {
        info.we = true;
        info.weWeight += 1;
      } else {
        info.wd = true;
        info.wdWeight += 1;
      }
    }
  }

  // Ako neki service_id ima većinu dana na radni dan ili vikend (npr. ZET praznici s 15 nedjelja i 3 blagdana)
  const classifiedSvc = new Map<string, { wd: boolean; we: boolean; wdWeight: number; weWeight: number }>();
  for (const [sid, info] of serviceInfo.entries()) {
    let wd = info.wd;
    let we = info.we;
    if (info.hasExplicitDate && wd && we) {
      // Spriječi da nedjeljni/blagdanski raspored uđe u redovni radni dan (npr. 3 blagdana vs 15 vikenda)
      if (info.weWeight >= info.wdWeight * 2) wd = false;
      else if (info.wdWeight >= info.weWeight * 2) we = false;
    }
    if (!wd && !we) {
      wd = true;
      we = true;
    }
    classifiedSvc.set(sid, { wd, we, wdWeight: info.wdWeight, weWeight: info.weWeight });
  }

  // Linije
  const rawRoutes = parseCsvTable<{
    route_id?: string;
    route_short_name?: string;
    route_long_name?: string;
    route_type?: string;
    route_color?: string;
  }>(routesText);

  const routesByRawId: Record<string, { id: string; shortName: string; longName: string; mode: TransitMode; color: string }> = {};
  for (const row of rawRoutes) {
    const rawId = row.route_id?.trim();
    if (!rawId) continue;
    const mode = options.overrideMode ?? mapGtfsRouteType(row.route_type);
    if (!mode) continue;
    const shortName = (row.route_short_name || row.route_long_name || rawId).trim();
    const longName = (row.route_long_name || shortName).trim();
    const hex = row.route_color?.trim().replace(/^#/, '');
    const fallbackColor =
      options.overrideColor ??
      (mode === 'tram' || mode === 'bus' || mode === 'rail'
        ? TRANSIT_LINE_COLORS[mode]
        : '#B91C1C');
    const color =
      options.overrideColor ?? (hex && /^[0-9a-fA-F]{6}$/.test(hex) ? `#${hex}` : fallbackColor);
    routesByRawId[rawId] = { id: `${prefix}${rawId}`, shortName, longName, mode, color };
  }

  // Polasci (trips) — u velikim feedovima s više zamjenskih dnevnih kalendara (npr. ZET) odaberi
  // reprezentativni WD i WE service_id kako se ne bi umnožavali polasci i usporavalo parsiranje.
  const rawTrips = parseCsvTable<{
    trip_id?: string;
    route_id?: string;
    service_id?: string;
    direction_id?: string;
    shape_id?: string;
  }>(tripsText);

  const routesPerSvc = new Map<string, Set<string>>();
  const routeSvcs = new Map<string, Set<string>>();
  for (const row of rawTrips) {
    const routeRawId = row.route_id?.trim();
    const sid = row.service_id?.trim() ?? '';
    if (!routeRawId || !routesByRawId[routeRawId]) continue;
    let rs = routesPerSvc.get(sid);
    if (!rs) {
      rs = new Set<string>();
      routesPerSvc.set(sid, rs);
    }
    rs.add(routeRawId);
    let rSet = routeSvcs.get(routeRawId);
    if (!rSet) {
      rSet = new Set<string>();
      routeSvcs.set(routeRawId, rSet);
    }
    rSet.add(sid);
  }

  const totalActiveRoutes = routeSvcs.size;
  let dominantWdSvc: string | null = null;
  let dominantWdScore = -1;
  let dominantWeSvc: string | null = null;
  let dominantWeScore = -1;

  for (const [sid, rSet] of routesPerSvc.entries()) {
    // Samo servisi koji pokrivaju cijelu mrežu (>= 30% linija) smatraju se dnevnim rasporedima
    if (totalActiveRoutes < 10 || rSet.size < totalActiveRoutes * 0.3) continue;
    const cls = classifiedSvc.get(sid);
    if (!cls) continue;
    if (cls.wd && cls.wdWeight > dominantWdScore) {
      dominantWdScore = cls.wdWeight;
      dominantWdSvc = sid;
    }
    if (cls.we && cls.weWeight > dominantWeScore) {
      // Prednost servisu s više vikend-dana i više linija (npr. subota vs nedjelja)
      const score = cls.weWeight + rSet.size / Math.max(1, totalActiveRoutes);
      if (score > dominantWeScore) {
        dominantWeScore = score;
        dominantWeSvc = sid;
      }
    }
  }

  const useNetworkServiceFilter =
    routesPerSvc.size >= 4 && (dominantWdSvc !== null || dominantWeSvc !== null);

  // Za svaku liniju koja izostane iz dominantnog WD/WE servisa (npr. vikend-linija 122), zadrži njen najbolji servis
  const allowedRouteSvcPairs = new Set<string>();
  if (useNetworkServiceFilter) {
    for (const [routeRawId, sids] of routeSvcs.entries()) {
      let hasWd = false;
      let hasWe = false;
      if (dominantWdSvc && sids.has(dominantWdSvc)) {
        allowedRouteSvcPairs.add(`${routeRawId}|${dominantWdSvc}`);
        hasWd = true;
      }
      if (dominantWeSvc && sids.has(dominantWeSvc)) {
        allowedRouteSvcPairs.add(`${routeRawId}|${dominantWeSvc}`);
        hasWe = true;
      }
      if (!hasWd) {
        let bestSid: string | null = null;
        let bestW = -1;
        for (const sid of sids) {
          const cls = classifiedSvc.get(sid);
          if (cls?.wd && cls.wdWeight > bestW) {
            bestW = cls.wdWeight;
            bestSid = sid;
          }
        }
        if (bestSid) allowedRouteSvcPairs.add(`${routeRawId}|${bestSid}`);
      }
      if (!hasWe) {
        let bestSid: string | null = null;
        let bestW = -1;
        for (const sid of sids) {
          const cls = classifiedSvc.get(sid);
          if (cls?.we && cls.weWeight > bestW) {
            bestW = cls.weWeight;
            bestSid = sid;
          }
        }
        if (bestSid) allowedRouteSvcPairs.add(`${routeRawId}|${bestSid}`);
      }
    }
  }

  const tripMeta = new Map<string, { routeRawId: string; dir: string; wd: boolean; we: boolean; shapeId: string }>();
  const referencedShapeIds = new Set<string>();
  let feedHasAnyWd = false;
  let feedHasAnyWe = false;
  for (const row of rawTrips) {
    const tripId = row.trip_id?.trim();
    const routeRawId = row.route_id?.trim();
    if (!tripId || !routeRawId || !routesByRawId[routeRawId]) continue;
    const sid = row.service_id?.trim() ?? '';
    if (useNetworkServiceFilter && !allowedRouteSvcPairs.has(`${routeRawId}|${sid}`)) continue;
    const cls = classifiedSvc.get(sid) ?? { wd: true, we: true, wdWeight: 1, weWeight: 1 };
    const dir = (row.direction_id ?? '0').trim() || '0';
    const shapeId = (row.shape_id ?? '').trim();
    tripMeta.set(tripId, { routeRawId, dir, wd: cls.wd, we: cls.we, shapeId });
    if (shapeId) referencedShapeIds.add(shapeId);
    if (cls.wd) feedHasAnyWd = true;
    if (cls.we) feedHasAnyWe = true;
  }

  // Opcionalne službene geometrije trasa (shapes.txt) — učitaj samo korištene shape_id zapise
  const shapesById = new Map<string, LatLng[]>();
  if (shapesEntry && referencedShapeIds.size > 0) {
    const shapeMeta = (shapesEntry as unknown as { _data?: { uncompressedSize?: number } })._data;
    const withinLimit = !shapeMeta?.uncompressedSize || shapeMeta.uncompressedSize <= MAX_SHAPES_CHARS;
    if (withinLimit) {
      options.onProgress?.('Učitavanje geometrija trasa (shapes.txt)...');
      const shapesText = await shapesEntry.async('string');
      if (shapesText.length > 0 && shapesText.length <= MAX_SHAPES_CHARS) {
        let sPos = shapesText.charCodeAt(0) === 0xfeff ? 1 : 0;
        const sFirstNl = shapesText.indexOf('\n', sPos);
        if (sFirstNl !== -1) {
          const sHeaderEnd = sFirstNl > sPos && shapesText.charCodeAt(sFirstNl - 1) === 13 ? sFirstNl - 1 : sFirstNl;
          const sCols = fastSplitCsvLine(shapesText.slice(sPos, sHeaderEnd)).map((h) => h.trim());
          const idxShapeId = sCols.indexOf('shape_id');
          const idxLat = sCols.indexOf('shape_pt_lat');
          const idxLon = sCols.indexOf('shape_pt_lon');
          const idxPtSeq = sCols.indexOf('shape_pt_sequence');
          if (idxShapeId !== -1 && idxLat !== -1 && idxLon !== -1) {
            const rawShapes = new Map<string, Array<{ seq: number; lat: number; lng: number }>>();
            sPos = sFirstNl + 1;
            const sLen = shapesText.length;
            while (sPos < sLen) {
              let nl = shapesText.indexOf('\n', sPos);
              if (nl === -1) nl = sLen;
              const end = nl > sPos && shapesText.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
              if (end - sPos >= 4) {
                const shId = peekCsvColumn(shapesText, sPos, end, idxShapeId);
                if (shId && referencedShapeIds.has(shId)) {
                  const cols = fastSplitCsvLine(shapesText.slice(sPos, end));
                  const lat = Number.parseFloat(cols[idxLat] ?? '');
                  const lng = Number.parseFloat(cols[idxLon] ?? '');
                  if (Number.isFinite(lat) && Number.isFinite(lng)) {
                    let list = rawShapes.get(shId);
                    if (!list) {
                      list = [];
                      rawShapes.set(shId, list);
                    }
                    const seq = idxPtSeq !== -1 ? Number.parseInt(cols[idxPtSeq] ?? '0', 10) : list.length;
                    list.push({ seq: Number.isFinite(seq) ? seq : list.length, lat, lng });
                  }
                }
              }
              sPos = nl + 1;
            }
            for (const [shId, pts] of rawShapes.entries()) {
              if (pts.length < 2) continue;
              pts.sort((a, b) => a.seq - b.seq);
              shapesById.set(
                shId,
                pts.map((p) => ({ lat: p.lat, lng: p.lng }))
              );
            }
          }
        }
      }
    }
  }

  options.onProgress?.('Obrada voznog reda (stop_times.txt)...');
  const stopTimesText = await stopTimesEntry!.async('string');
  const textLen = stopTimesText.length;
  let pos = stopTimesText.charCodeAt(0) === 0xfeff ? 1 : 0;
  let firstNl = stopTimesText.indexOf('\n', pos);
  if (firstNl === -1) {
    throw new Error('Datoteka stop_times.txt ne sadrži zapise voznog reda.');
  }
  const headerEnd = firstNl > pos && stopTimesText.charCodeAt(firstNl - 1) === 13 ? firstNl - 1 : firstNl;
  const headerCols = fastSplitCsvLine(stopTimesText.slice(pos, headerEnd)).map((h) => h.trim());
  const idxTrip = headerCols.indexOf('trip_id');
  const idxArr = headerCols.indexOf('arrival_time');
  const idxDep = headerCols.indexOf('departure_time');
  const idxStop = headerCols.indexOf('stop_id');
  const idxSeq = headerCols.indexOf('stop_sequence');

  if (idxTrip === -1 || idxStop === -1 || (idxDep === -1 && idxArr === -1)) {
    throw new Error('Datoteka stop_times.txt nema obvezne stupce (trip_id, stop_id, departure_time).');
  }
  pos = firstNl + 1;

  interface EdgeAcc {
    fromStopId: string;
    toStopId: string;
    routeId: string;
    mode: TransitMode;
    runSum: number;
    runCount: number;
    depsWd: Set<number>;
    depsWe: Set<number>;
  }

  const edgeMap = new Map<string, EdgeAcc>();
  // Najduži slijed stajališta po (routeId, direction_id) i završnom paru radi prikaza oba smjera i ogranaka
  const routeDirLongest = new Map<string, Map<string, string[]>>();
  const usedStopIds = new Set<string>();
  const edgeShapes: Record<string, LatLng[]> = {};
  const slicedPatternKeys = new Set<string>();

  interface TripPoint {
    seq: number;
    stopId: string;
    arr: number | null;
    dep: number | null;
  }

  let currentTripId = '';
  let currentPoints: TripPoint[] = [];

  const flushTrip = () => {
    if (!currentTripId || currentPoints.length < 2) {
      currentPoints = [];
      return;
    }
    const meta = tripMeta.get(currentTripId);
    if (!meta) {
      currentPoints = [];
      return;
    }
    const route = routesByRawId[meta.routeRawId];
    if (!route) {
      currentPoints = [];
      return;
    }

    currentPoints.sort((a, b) => a.seq - b.seq);

    // Zapamti najduži slijed stajališta za svaki smjer (i različita krajnja stajališta)
    let dirMap = routeDirLongest.get(route.id);
    if (!dirMap) {
      dirMap = new Map<string, string[]>();
      routeDirLongest.set(route.id, dirMap);
    }
    const patternKey = `${meta.dir}|${currentPoints[0].stopId}|${currentPoints[currentPoints.length - 1].stopId}`;
    const existingLongest = dirMap.get(patternKey);
    if (!existingLongest || currentPoints.length > existingLongest.length) {
      dirMap.set(patternKey, currentPoints.map((p) => p.stopId));
    }

    // Izreži službenu shape poliliniju između uzastopnih stajališta samo ako barem jedan brid još nema geometriju
    if (meta.shapeId) {
      const shape = shapesById.get(meta.shapeId);
      if (shape && shape.length >= 2) {
        let missingAny = false;
        for (let i = 0; i < currentPoints.length - 1; i++) {
          const a = currentPoints[i];
          const b = currentPoints[i + 1];
          if (a.stopId !== b.stopId && !edgeShapes[edgeShapeKey(route.id, a.stopId, b.stopId)]) {
            missingAny = true;
            break;
          }
        }
        if (missingAny) {
          const sliceKey = `${route.id}|${meta.shapeId}|${currentPoints.map((p) => p.stopId).join(',')}`;
          if (!slicedPatternKeys.has(sliceKey)) {
            slicedPatternKeys.add(sliceKey);
            const stopCoords = currentPoints.map((p) => stopsById[p.stopId]);
            const slices = sliceShapeBetweenStops(shape, stopCoords);
            for (let i = 0; i < slices.length; i++) {
              const sl = slices[i];
              if (!sl) continue;
              const a = currentPoints[i];
              const b = currentPoints[i + 1];
              if (a.stopId === b.stopId) continue;
              const k = edgeShapeKey(route.id, a.stopId, b.stopId);
              if (!edgeShapes[k]) edgeShapes[k] = sl;
            }
          }
        }
      }
    }

    for (let i = 0; i < currentPoints.length - 1; i++) {
      const a = currentPoints[i];
      const b = currentPoints[i + 1];
      if (a.stopId === b.stopId) continue;

      const depA = a.dep ?? a.arr;
      const arrB = b.arr ?? b.dep;
      if (depA === null) continue;

      let runMin: number;
      if (arrB !== null && arrB > depA && arrB - depA < 90) {
        runMin = arrB - depA;
      } else {
        const stopA = stopsById[a.stopId];
        const stopB = stopsById[b.stopId];
        const dKm = haversineKm(stopA.lat, stopA.lng, stopB.lat, stopB.lng) * 1.12;
        const speed = route.mode === 'rail' ? 45 : route.mode === 'tram' ? 16 : 22;
        runMin = Math.max(0.8, (dKm / speed) * 60);
      }

      const key = `${a.stopId}|${b.stopId}|${route.id}`;
      let acc = edgeMap.get(key);
      if (!acc) {
        acc = {
          fromStopId: a.stopId,
          toStopId: b.stopId,
          routeId: route.id,
          mode: route.mode,
          runSum: 0,
          runCount: 0,
          depsWd: new Set<number>(),
          depsWe: new Set<number>(),
        };
        edgeMap.set(key, acc);
      }
      acc.runSum += runMin;
      acc.runCount += 1;
      const depMinute = Math.round(depA) % 1440;
      if (meta.wd) acc.depsWd.add(depMinute);
      if (meta.we) acc.depsWe.add(depMinute);

      usedStopIds.add(a.stopId);
      usedStopIds.add(b.stopId);
    }
    currentPoints = [];
  };

  const isBrowser = typeof window !== 'undefined';
  let scannedLines = 0;

  while (pos < textLen) {
    let nl = stopTimesText.indexOf('\n', pos);
    if (nl === -1) nl = textLen;
    const end = nl > pos && stopTimesText.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
    scannedLines++;
    if (end - pos >= 4) {
      const tid = peekCsvColumn(stopTimesText, pos, end, idxTrip);
      if (tid && tripMeta.has(tid)) {
        const cols = fastSplitCsvLine(stopTimesText.slice(pos, end));
        const rawStopId = cols[idxStop]?.trim();
        const stopId = rawStopId ? rawToPrefixedStop[rawStopId] : undefined;
        if (stopId) {
          if (tid !== currentTripId) {
            flushTrip();
            currentTripId = tid;
          }
          const seq = idxSeq !== -1 ? Number.parseInt(cols[idxSeq] ?? '0', 10) : currentPoints.length;
          const arr = idxArr !== -1 ? parseGtfsTimeToMinutes(cols[idxArr]) : null;
          const dep = idxDep !== -1 ? parseGtfsTimeToMinutes(cols[idxDep]) : null;
          currentPoints.push({ seq: Number.isFinite(seq) ? seq : currentPoints.length, stopId, arr, dep });
        }
      }
    }
    pos = nl + 1;

    if (isBrowser && scannedLines % 120000 === 0) {
      const pct = Math.min(99, Math.round((pos / textLen) * 100));
      options.onProgress?.(`Obrada voznog reda (${pct}%)...`);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  flushTrip();

  const edges = Array.from(edgeMap.values());
  if (edges.length === 0) {
    throw new Error('Iz voznog reda nije moguće izraditi nijednu aktivnu vezu za zagrebačko područje.');
  }

  options.onProgress?.('Indeksiranje mreže i pješačkih presjedanja...');
  const finalStops: GtfsStop[] = Array.from(usedStopIds).map((id) => stopsById[id]);
  const finalStopsById: Record<string, GtfsStop> = Object.fromEntries(finalStops.map((s) => [s.id, s]));

  const edgesByFromStop: Record<string, GtfsEdge[]> = {};
  for (const s of finalStops) edgesByFromStop[s.id] = [];

  for (const acc of edges) {
    const depsWd = Array.from(acc.depsWd).sort((a, b) => a - b);
    const depsWe = Array.from(acc.depsWe).sort((a, b) => a - b);
    // Ako cijeli skup uopće nema vikend ili radne servise (npr. mali testni ZIP), primijeni zamjenski režim
    const finalWd = depsWd.length > 0 || feedHasAnyWd ? depsWd : depsWe;
    const finalWe = depsWe.length > 0 || feedHasAnyWe ? depsWe : depsWd;
    edgesByFromStop[acc.fromStopId].push({
      fromStopId: acc.fromStopId,
      toStopId: acc.toStopId,
      routeId: acc.routeId,
      mode: acc.mode,
      runTimeMin: Math.max(0.6, acc.runSum / acc.runCount),
      departuresWd: finalWd,
      departuresWe: finalWe,
    });
  }

  const routes: GtfsRoute[] = [];
  const routesById: Record<string, GtfsRoute> = {};
  for (const r of Object.values(routesByRawId)) {
    const dirMap = routeDirLongest.get(r.id);
    if (!dirMap || dirMap.size === 0) continue;
    const sortedPaths = Array.from(dirMap.values())
      .filter((p) => p.length >= 2)
      .sort((a, b) => b.length - a.length);
    if (sortedPaths.length === 0) continue;
    // Zadrži do 3 najduža različita smjera/ogranka za potpun prikaz autobusnih i kružnih linija
    const stopPaths = sortedPaths.slice(0, 3);
    const routeObj: GtfsRoute = {
      id: r.id,
      shortName: r.shortName,
      longName: r.longName,
      mode: r.mode,
      color: r.color,
      stopIds: stopPaths[0],
      stopPaths,
    };
    routes.push(routeObj);
    routesById[routeObj.id] = routeObj;
  }

  return {
    sourceLabel: options.sourceName,
    isCustom: true,
    loadedSources: [options.sourceName],
    stops: finalStops,
    stopsById: finalStopsById,
    routes,
    routesById,
    edgesByFromStop,
    transfersByStop: buildTransferIndex(finalStops, 360),
    edgeShapes: Object.keys(edgeShapes).length > 0 ? edgeShapes : undefined,
  };
}

/** Spaja dva GTFS skupa podataka (npr. ZET i HŽPP učitane jedan za drugim) */
export function mergeGtfsDatasets(base: GtfsDataset, incoming: GtfsDataset): GtfsDataset {
  const stops = [...base.stops, ...incoming.stops];
  const stopsById: Record<string, GtfsStop> = { ...base.stopsById, ...incoming.stopsById };
  const routes = [...base.routes, ...incoming.routes];
  const routesById: Record<string, GtfsRoute> = { ...base.routesById, ...incoming.routesById };
  const edgesByFromStop: Record<string, GtfsEdge[]> = { ...base.edgesByFromStop };

  for (const [sid, list] of Object.entries(incoming.edgesByFromStop)) {
    edgesByFromStop[sid] = [...(edgesByFromStop[sid] ?? []), ...list];
  }

  const hasShapes = Boolean(base.edgeShapes || incoming.edgeShapes);
  const edgeShapes = hasShapes ? { ...(base.edgeShapes ?? {}), ...(incoming.edgeShapes ?? {}) } : undefined;

  const loadedSources = [...base.loadedSources, ...incoming.loadedSources];
  return {
    sourceLabel: loadedSources.join(' + '),
    isCustom: true,
    loadedSources,
    stops,
    stopsById,
    routes,
    routesById,
    edgesByFromStop,
    transfersByStop: buildTransferIndex(stops, 360),
    edgeShapes: edgeShapes && Object.keys(edgeShapes).length > 0 ? edgeShapes : undefined,
  };
}
