import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import { BAJS_COLOR } from '../lib/bands';
import {
  getRouteBadgeSolidClass,
  getRouteModeColor,
  getTransitLineColor,
  isAnyTransitMode,
} from '../lib/customGtfs';
import {
  evaluatePointAccessibility,
  getHexLatLngsForCell,
  snapLatLngToHexCell,
} from '../lib/isochroneEngine';
import {
  collectRouteIntermediateStops,
  collectRouteLineBadges,
  computeSnappedRouteDistanceKm,
  countRoutePoints,
  expandStopSequenceWithShapes,
} from '../lib/routeHelpers';
import { useSnappedRoute } from '../lib/useSnappedRoute';
import type {
  AccessibilityContext,
  BajsDataset,
  BasemapStyle,
  CustomGtfsSystemMeta,
  GtfsDataset,
  IsochroneResult,
  LatLng,
  ModeBreakdown,
  PointEstimate,
  SelectedRoutesByMode,
  TransitMode,
  VisualizationStyle,
} from '../lib/types';
import {
  PopupContent,
  RouteInspectorCard,
  TripDetailsDrawer,
  resolveActiveBreakdown,
} from './PopupContent';

const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> doprinositelji';

/** Statička SVG ikona oznake polazišta (bez interpolacije korisničkog unosa) */
const ORIGIN_PIN_SVG = `<svg width="28" height="36" viewBox="0 0 28 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M14 2C7.37258 2 2 7.37258 2 14C2 22.5 14 34 14 34C14 34 26 22.5 26 14C26 7.37258 20.6274 2 14 2Z" fill="#0B57D0" stroke="#FFFFFF" stroke-width="2.5"/>
  <circle cx="14" cy="14" r="4.5" fill="#FFFFFF"/>
</svg>`;

interface LeafletMapViewProps {
  origin: LatLng;
  recenterSeq: number;
  basemap: Exclude<BasemapStyle, 'google'>;
  result: IsochroneResult;
  /** Puni kontekst svih modova iz bočne trake za očuvanje usporedbe pri fokusiranju jednog moda */
  inspectContext?: AccessibilityContext;
  selectedBreakdownKey?: string | null;
  onSelectBreakdownKey?: (key: string | null, breakdown?: ModeBreakdown | null) => void;
  detailDrawerOpen?: boolean;
  onDetailDrawerOpenChange?: (open: boolean) => void;
  opacity: number;
  maxMinutes: number;
  visualization: VisualizationStyle;
  showTransitNetwork: boolean;
  showBajsStations: boolean;
  bajsDataset: BajsDataset | null;
  dataset: GtfsDataset;
  customSystems?: CustomGtfsSystemMeta[];
  selectedRoutesByMode?: SelectedRoutesByMode;
  isPickingOrigin: boolean;
  onPickOrigin: (lat: number, lng: number, recenter?: boolean) => void;
  onInspectDestination?: (estimate: PointEstimate) => void;
}

function getHexStrokeForZoom(zoom: number, opacity: number): { stroke: boolean; weight: number; opacity: number } {
  if (zoom >= 13) return { stroke: true, weight: 0.55, opacity: Math.min(0.6, opacity + 0.05) };
  if (zoom === 12) return { stroke: true, weight: 0.35, opacity: Math.min(0.4, opacity * 0.65) };
  if (zoom === 11) return { stroke: true, weight: 0.2, opacity: 0.16 };
  return { stroke: false, weight: 0, opacity: 0 };
}

/** Interaktivna Leaflet.js karta s OpenStreetMap podlogom (svijetli/tamni filtar) i Turf.js izohronama */
export function LeafletMapView({
  origin,
  recenterSeq,
  basemap,
  result,
  inspectContext,
  selectedBreakdownKey: controlledBreakdownKey,
  onSelectBreakdownKey,
  detailDrawerOpen: controlledDetailDrawerOpen,
  onDetailDrawerOpenChange,
  opacity,
  maxMinutes,
  visualization,
  showTransitNetwork,
  showBajsStations,
  bajsDataset,
  dataset,
  customSystems,
  selectedRoutesByMode,
  isPickingOrigin,
  onPickOrigin,
  onInspectDestination,
}: LeafletMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const rendererRef = useRef<L.Canvas | null>(null);
  const geoLayerRef = useRef<L.GeoJSON | null>(null);
  const hoverHexRef = useRef<L.Polygon | null>(null);
  const hoveredCellKeyRef = useRef<string | null>(null);
  const transitLayerRef = useRef<L.LayerGroup | null>(null);
  const bajsLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const markerRef = useRef<L.Marker | null>(null);

  const [inspected, setInspected] = useState<PointEstimate | null>(null);
  const [internalBreakdownKey, setInternalBreakdownKey] = useState<string | null>(null);
  const [internalDetailDrawerOpen, setInternalDetailDrawerOpen] = useState(false);
  const selectedBreakdownKey =
    onSelectBreakdownKey !== undefined ? (controlledBreakdownKey ?? null) : internalBreakdownKey;
  const setSelectedKeyRef = useRef<
    (key: string | null, breakdown?: ModeBreakdown | null) => void
  >((key) => setInternalBreakdownKey(key));
  setSelectedKeyRef.current = onSelectBreakdownKey ?? ((key) => setInternalBreakdownKey(key));
  const detailDrawerOpen =
    onDetailDrawerOpenChange !== undefined
      ? Boolean(controlledDetailDrawerOpen)
      : internalDetailDrawerOpen;
  const setDetailDrawerOpenRef = useRef<(open: boolean) => void>(setInternalDetailDrawerOpen);
  setDetailDrawerOpenRef.current = onDetailDrawerOpenChange ?? setInternalDetailDrawerOpen;

  const activeInspectContext = inspectContext ?? result.context;

  const { breakdown: activeBreakdown, key: activeBreakdownKey } = resolveActiveBreakdown(
    inspected,
    selectedBreakdownKey
  );
  const rawActiveRoute = activeBreakdown?.route ?? null;
  const { route: activeRoute, status: routeSnapStatus } = useSnappedRoute(rawActiveRoute);
  const totalRoutePoints = countRoutePoints(activeRoute);
  const snappedRouteKm = computeSnappedRouteDistanceKm(activeRoute);
  const routeIntermediateStops = collectRouteIntermediateStops(activeRoute, dataset.stopsById);

  const bringRouteToFront = () => {
    routeLayerRef.current?.eachLayer((l) => {
      if ('bringToFront' in l && typeof (l as L.Path).bringToFront === 'function') {
        (l as L.Path).bringToFront();
      }
    });
  };

  // Refovi za stabilne callbackove bez ponovnog inicijaliziranja karte
  const resultRef = useRef(result);
  resultRef.current = result;
  const inspectContextRef = useRef(activeInspectContext);
  inspectContextRef.current = activeInspectContext;
  const isPickingRef = useRef(isPickingOrigin);
  isPickingRef.current = isPickingOrigin;
  const onPickRef = useRef(onPickOrigin);
  onPickRef.current = onPickOrigin;
  const onInspectDestinationRef = useRef(onInspectDestination);
  onInspectDestinationRef.current = onInspectDestination;
  const basemapRef = useRef(basemap);
  basemapRef.current = basemap;
  const opacityRef = useRef(opacity);
  opacityRef.current = opacity;
  const vizRef = useRef(visualization);
  vizRef.current = visualization;

  // 1. Inicijalizacija Leaflet karte (jednom)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const renderer = L.canvas({ padding: 0.5 });
    const map = L.map(el, {
      center: [origin.lat, origin.lng],
      zoom: 12,
      minZoom: 8,
      maxZoom: 18,
      zoomControl: false,
      preferCanvas: true,
      renderer,
    });

    L.control.zoom({ position: 'topright' }).addTo(map);

    L.tileLayer(OSM_TILE_URL, {
      attribution: TILE_ATTRIBUTION,
      maxZoom: 19,
      crossOrigin: true,
    }).addTo(map);

    const pinIcon = L.divIcon({
      className: 'origin-pin-wrapper',
      html: ORIGIN_PIN_SVG,
      iconSize: [28, 36],
      iconAnchor: [14, 34],
    });

    const marker = L.marker([origin.lat, origin.lng], {
      icon: pinIcon,
      draggable: true,
      zIndexOffset: 1000,
      title: 'Polazište (povucite za premještanje)',
      alt: 'Oznaka polazišta',
    }).addTo(map);

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      setInspected(null);
      setSelectedKeyRef.current(null);
      onPickRef.current(pos.lat, pos.lng, false);
    });

    // O(1) isticanje pojedinog heksagona pri prelasku mišem (bez DOM hit-testinga na tisućama poligona)
    let hoverRaf = 0;
    let pendingLatLng: L.LatLng | null = null;
    const clearHoverHex = () => {
      if (hoverHexRef.current) {
        map.removeLayer(hoverHexRef.current);
        hoverHexRef.current = null;
      }
      hoveredCellKeyRef.current = null;
    };
    const updateHoverHex = () => {
      hoverRaf = 0;
      const ll = pendingLatLng;
      pendingLatLng = null;
      if (!ll || isPickingRef.current || vizRef.current !== 'hex' || map.getZoom() < 11) {
        clearHoverHex();
        return;
      }
      const lookup = resultRef.current.hexLookup;
      if (!lookup) {
        clearHoverHex();
        return;
      }
      const cell = snapLatLngToHexCell(ll.lat, ll.lng, lookup);
      if (!cell || cell.bandIndex < 0) {
        clearHoverHex();
        return;
      }
      const key = `${cell.col},${cell.row}`;
      if (hoveredCellKeyRef.current === key && hoverHexRef.current) return;
      hoveredCellKeyRef.current = key;
      const pts = getHexLatLngsForCell(cell.col, cell.row, lookup);
      const color = basemapRef.current === 'dark' ? '#f8fafc' : '#0f172a';
      if (hoverHexRef.current) {
        hoverHexRef.current.setLatLngs(pts);
        hoverHexRef.current.setStyle({ color });
      } else {
        hoverHexRef.current = L.polygon(pts, {
          renderer,
          fill: false,
          color,
          weight: 1.5,
          opacity: 0.85,
          interactive: false,
        }).addTo(map);
        bringRouteToFront();
      }
    };

    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      pendingLatLng = e.latlng;
      if (!hoverRaf) hoverRaf = window.requestAnimationFrame(updateHoverHex);
    });
    map.on('mouseout', clearHoverHex);
    map.on('zoomstart', clearHoverHex);
    map.on('zoomend', () => {
      const layer = geoLayerRef.current;
      if (!layer || vizRef.current !== 'hex') return;
      const st = getHexStrokeForZoom(map.getZoom(), opacityRef.current);
      layer.setStyle({
        stroke: st.stroke,
        weight: st.weight,
        opacity: st.opacity,
      });
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      const { lat, lng } = e.latlng;
      if (isPickingRef.current) {
        setInspected(null);
        setSelectedKeyRef.current(null);
        onPickRef.current(lat, lng, false);
        return;
      }

      const displayCtx = resultRef.current.context;
      const fullCtx = inspectContextRef.current;
      if (displayCtx.modes.length > 0) {
        const displayEst = evaluatePointAccessibility({ lat, lng }, displayCtx);
        if (displayEst.isReachable) {
          const estimate =
            fullCtx === displayCtx ? displayEst : evaluatePointAccessibility({ lat, lng }, fullCtx);
          if (estimate.isReachable) {
            setSelectedKeyRef.current(null);
            setInspected(estimate);
            onInspectDestinationRef.current?.(estimate);
            // Ako bi usidrena kartica prekrila kliknutu točku, blago pomakni kartu u stranu
            const pt = map.latLngToContainerPoint([lat, lng]);
            const size = map.getSize();
            if (size.x >= 640 && pt.x < 392) {
              map.panBy([pt.x - 420, 0], { animate: true });
            } else if (size.x < 640 && pt.y > size.y * 0.48) {
              map.panBy([0, pt.y - size.y * 0.32], { animate: true });
            }
            return;
          }
        }
      }

      // Klik izvan obojene zone premješta polazište
      setInspected(null);
      setSelectedKeyRef.current(null);
      onPickRef.current(lat, lng, false);
    });

    mapRef.current = map;
    rendererRef.current = renderer;
    markerRef.current = marker;

    const ro = new ResizeObserver(() => {
      map.invalidateSize();
    });
    ro.observe(el);

    return () => {
      if (hoverRaf) window.cancelAnimationFrame(hoverRaf);
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      rendererRef.current = null;
      geoLayerRef.current = null;
      hoverHexRef.current = null;
      transitLayerRef.current = null;
      bajsLayerRef.current = null;
      routeLayerRef.current = null;
      markerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. Promjena svijetlog / tamnog vizualnog filtra OpenStreetMap podloge
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const container = map.getContainer();
    container.classList.toggle('basemap-light', basemap === 'light');
    container.classList.toggle('basemap-dark', basemap === 'dark');
  }, [basemap]);

  // 3. Kursor za odabir polazišta na karti
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const container = map.getContainer();
    container.classList.toggle('picking-origin', isPickingOrigin);
    if (isPickingOrigin) {
      setInspected(null);
      setSelectedKeyRef.current(null);
    }
  }, [isPickingOrigin]);

  // 4. Ažuriranje položaja oznake polazišta i zatvaranje starog prikaza rute
  useEffect(() => {
    const marker = markerRef.current;
    if (marker) {
      marker.setLatLng([origin.lat, origin.lng]);
    }
    setInspected(null);
    setSelectedKeyRef.current(null);
  }, [origin.lat, origin.lng]);

  // 5. Centriranje karte kada korisnik odabere adresu iz pretrage ili skočnog prozora
  useEffect(() => {
    if (recenterSeq === 0) return;
    const map = mapRef.current;
    if (!map) return;
    map.setView([origin.lat, origin.lng], Math.max(map.getZoom(), 12), { animate: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recenterSeq]);

  // 6. Iscrtavanje GeoJSON izohrona / heksagonalne mreže (200 m MultiPolygon po pojasu)
  useEffect(() => {
    const map = mapRef.current;
    const renderer = rendererRef.current;
    if (!map || !renderer) return;

    if (geoLayerRef.current) {
      map.removeLayer(geoLayerRef.current);
      geoLayerRef.current = null;
    }
    if (hoverHexRef.current) {
      map.removeLayer(hoverHexRef.current);
      hoverHexRef.current = null;
      hoveredCellKeyRef.current = null;
    }

    if (result.geojson.features.length === 0) return;

    const strokeColor = basemap === 'dark' ? 'rgba(255,255,255,0.24)' : 'rgba(15,23,42,0.18)';
    const hexStroke = getHexStrokeForZoom(map.getZoom(), opacity);
    const layer = L.geoJSON(result.geojson, {
      interactive: visualization !== 'hex',
      style: (feature) => {
        const color = (feature?.properties as { color?: string } | undefined)?.color ?? '#005a32';
        if (visualization === 'hex') {
          return {
            renderer,
            fillColor: color,
            fillOpacity: opacity,
            color: strokeColor,
            stroke: hexStroke.stroke,
            weight: hexStroke.weight,
            opacity: hexStroke.opacity,
          };
        }
        return {
          renderer,
          fillColor: color,
          fillOpacity: opacity,
          color: strokeColor,
          stroke: true,
          weight: 0.7,
          opacity: Math.min(0.65, opacity + 0.05),
        };
      },
    }).addTo(map);

    geoLayerRef.current = layer;

    // Ako je uključen sloj javnog prijevoza ili Bajs stanica, drži ih iznad poligona
    if (transitLayerRef.current) {
      transitLayerRef.current.eachLayer((l) => {
        if ('bringToFront' in l && typeof (l as L.Path).bringToFront === 'function') {
          (l as L.Path).bringToFront();
        }
      });
    }
    if (bajsLayerRef.current) {
      bajsLayerRef.current.eachLayer((l) => {
        if ('bringToFront' in l && typeof (l as L.Path).bringToFront === 'function') {
          (l as L.Path).bringToFront();
        }
      });
    }
    bringRouteToFront();
  }, [result.geojson, opacity, visualization, basemap]);

  // 7. Opcionalni prikaz stajališta i koridora javnog prijevoza (poštuje aktivni filtar linija)
  const activeTransitKey = result.context.modes
    .filter(isAnyTransitMode)
    .sort()
    .join(',');
  const selectedRoutesKey = Object.keys(selectedRoutesByMode ?? {})
    .filter(isAnyTransitMode)
    .sort()
    .map((m) => `${m}:${[...(selectedRoutesByMode?.[m] ?? [])].sort().join('.')}`)
    .join('|');
  const customSystemsColorKey = (customSystems ?? [])
    .map((s) => `${s.id}:${s.color}:${s.name}`)
    .join('|');

  useEffect(() => {
    const map = mapRef.current;
    const renderer = rendererRef.current;
    if (!map || !renderer) return;

    if (transitLayerRef.current) {
      map.removeLayer(transitLayerRef.current);
      transitLayerRef.current = null;
    }

    if (!showTransitNetwork) return;

    const group = L.layerGroup();
    const activeSet = new Set(activeTransitKey ? activeTransitKey.split(',') : []);
    const hasActiveTransit = activeSet.size > 0;
    const filterSets: Partial<Record<TransitMode, Set<string>>> = {};
    let hasAnyRouteFilter = false;
    for (const m of Object.keys(selectedRoutesByMode ?? {})) {
      if (!isAnyTransitMode(m)) continue;
      const list = selectedRoutesByMode?.[m];
      if (list && list.length > 0 && activeSet.has(m)) {
        filterSets[m] = new Set(list.map((s) => s.trim()));
        hasAnyRouteFilter = true;
      }
    }

    // Sortiraj autobus -> tramvaj -> vlak -> vlastiti sustavi kako bi brzi koridori ostali čitljivi
    const getModeDrawOrder = (m: TransitMode): number => {
      if (m === 'bus') return 0;
      if (m === 'tram') return 1;
      if (m === 'rail') return 2;
      return 3;
    };
    const routesToDraw = [...dataset.routes]
      .filter((route) => {
        if (!hasAnyRouteFilter) return true;
        if (!activeSet.has(route.mode)) return false;
        const f = filterSets[route.mode];
        return !f || f.has(route.shortName.trim());
      })
      .sort((a, b) => getModeDrawOrder(a.mode) - getModeDrawOrder(b.mode))
      .slice(0, 1200);

    const allowedStopIds = hasAnyRouteFilter ? new Set<string>() : null;

    for (const route of routesToDraw) {
      const isEmphasized = hasAnyRouteFilter || !hasActiveTransit || activeSet.has(route.mode);
      const baseOpacity = hasAnyRouteFilter
        ? basemap === 'dark'
          ? 0.9
          : 0.85
        : isEmphasized
        ? basemap === 'dark'
          ? 0.74
          : 0.68
        : basemap === 'dark'
        ? 0.24
        : 0.22;
      const paths = route.stopPaths && route.stopPaths.length > 0 ? route.stopPaths : [route.stopIds];
      for (const stopSeq of paths) {
        for (const sid of stopSeq) {
          if (dataset.stopsById[sid]) allowedStopIds?.add(sid);
        }
        const expanded = expandStopSequenceWithShapes(stopSeq, route.id, dataset);
        if (expanded.points.length < 2) continue;
        const coords: L.LatLngExpression[] = expanded.points.map((p) => [p.lat, p.lng]);
        L.polyline(coords, {
          renderer,
          color: getTransitLineColor(route.mode, customSystems),
          weight: hasAnyRouteFilter
            ? route.mode === 'rail'
              ? 3.2
              : 2.6
            : route.mode === 'rail'
            ? 2.6
            : route.mode === 'tram'
            ? 2.0
            : isEmphasized
            ? 1.8
            : 1.1,
          opacity: baseOpacity,
          dashArray: route.mode === 'bus' ? '4 4' : undefined,
          interactive: false,
        }).addTo(group);
      }
    }

    // Stajališta: prikaži sve (ili samo odabranih linija), spoji preklapajuće perone unutar ~18 m
    const seenCells = new Set<string>();
    let drawnStops = 0;
    for (const stop of dataset.stops) {
      if (drawnStops >= 6000) break;
      if (allowedStopIds && !allowedStopIds.has(stop.id)) continue;
      const cellKey = `${Math.round(stop.lat / 0.00018)},${Math.round(stop.lng / 0.00018)}`;
      if (seenCells.has(cellKey)) continue;
      seenCells.add(cellKey);
      drawnStops++;

      const cm = L.circleMarker([stop.lat, stop.lng], {
        renderer,
        radius: hasAnyRouteFilter ? 3.1 : 2.3,
        fillColor: basemap === 'dark' ? '#f8fafc' : '#0f172a',
        color: basemap === 'dark' ? '#0f172a' : '#ffffff',
        weight: 0.9,
        fillOpacity: hasAnyRouteFilter ? 0.92 : 0.82,
      });
      const labelEl = document.createElement('span');
      labelEl.textContent = stop.name;
      cm.bindTooltip(labelEl, { direction: 'top', offset: [0, -4] });
      cm.addTo(group);
    }

    group.addTo(map);
    transitLayerRef.current = group;
    if (bajsLayerRef.current) {
      bajsLayerRef.current.eachLayer((l) => {
        if ('bringToFront' in l && typeof (l as L.Path).bringToFront === 'function') {
          (l as L.Path).bringToFront();
        }
      });
    }
    bringRouteToFront();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showTransitNetwork, dataset, basemap, activeTransitKey, selectedRoutesKey, customSystemsColorKey]);

  // 8. Opcionalni prikaz BAJS Zagreb stanica iz GBFS feeda (siguran DOM tooltip bez innerHTML-a)
  useEffect(() => {
    const map = mapRef.current;
    const renderer = rendererRef.current;
    if (!map || !renderer) return;

    if (bajsLayerRef.current) {
      map.removeLayer(bajsLayerRef.current);
      bajsLayerRef.current = null;
    }

    if (!showBajsStations || !bajsDataset) return;

    const group = L.layerGroup();
    for (const s of bajsDataset.stations) {
      if (!s.isInstalled) continue;
      const hasBikes = s.isRenting && s.numBikesAvailable > 0;
      const hasDocks = s.numDocksAvailable > 0;
      const cm = L.circleMarker([s.lat, s.lng], {
        renderer,
        radius: hasBikes ? 4.6 : 3.8,
        fillColor: !hasBikes ? '#cbd5e1' : hasDocks ? BAJS_COLOR : '#9333EA',
        color: !hasBikes ? (basemap === 'dark' ? '#94a3b8' : '#475569') : hasDocks ? '#ffffff' : '#FDE68A',
        weight: !hasBikes ? 1.1 : hasDocks ? 1.4 : 1.8,
        fillOpacity: hasBikes ? 0.92 : 0.85,
        bubblingMouseEvents: true,
      });

      const wrapper = document.createElement('div');
      wrapper.className = 'text-xs leading-snug';
      const titleEl = document.createElement('div');
      titleEl.className = 'font-semibold';
      titleEl.textContent = `Bajs · ${s.name}`;
      const statsEl = document.createElement('div');
      statsEl.className = 'font-mono text-[11px] tabular-nums';
      statsEl.textContent = `${s.numBikesAvailable} bic. · ${s.numDocksAvailable} slob. mjesta (kap. ${s.capacity})`;
      wrapper.appendChild(titleEl);
      wrapper.appendChild(statsEl);

      cm.bindTooltip(wrapper, { direction: 'top', offset: [0, -5] });
      cm.addTo(group);
    }

    group.addTo(map);
    bajsLayerRef.current = group;
    bringRouteToFront();
  }, [showBajsStations, bajsDataset, basemap]);

  // 9. Prikaz aktivne rute putovanja za odabrani način prijevoza (uvijek iznad izohrona i mreža)
  useEffect(() => {
    const map = mapRef.current;
    const renderer = rendererRef.current;
    if (!map || !renderer) return;

    if (routeLayerRef.current) {
      map.removeLayer(routeLayerRef.current);
      routeLayerRef.current = null;
    }

    if (!activeRoute || activeRoute.segments.length === 0) return;

    const group = L.layerGroup();
    const isDark = basemap === 'dark';
    const walkColor = isDark ? '#f8fafc' : '#1e293b';
    const walkCasing = isDark ? '#0f172a' : '#ffffff';

    for (const seg of activeRoute.segments) {
      if (seg.points.length < 2) continue;
      const coords: L.LatLngExpression[] = seg.points.map((p) => [p.lat, p.lng]);
      if (seg.kind === 'walk' || seg.kind === 'transfer') {
        L.polyline(coords, {
          renderer,
          color: walkCasing,
          weight: 6.5,
          opacity: 0.92,
          dashArray: '1 8.5',
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(group);
        L.polyline(coords, {
          renderer,
          color: walkColor,
          weight: 3.5,
          opacity: 0.98,
          dashArray: '1 8.5',
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(group);
      } else {
        const isRail = seg.mode === 'rail';
        const color = getRouteModeColor(seg.mode, customSystems);
        L.polyline(coords, {
          renderer,
          color: '#ffffff',
          weight: isRail ? 8.5 : 7.5,
          opacity: 0.95,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(group);
        L.polyline(coords, {
          renderer,
          color,
          weight: isRail ? 5 : 4.5,
          opacity: 0.98,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(group);
      }
    }

    // Oznake brojeva linija na sredinama dovoljno dugih dionica (siguran DOM bez HTML interpolacije)
    const badges = collectRouteLineBadges(activeRoute);
    for (const badge of badges) {
      const badgeEl = document.createElement('span');
      badgeEl.className = `inline-flex w-max -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-[1.5px] border-white px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none whitespace-nowrap shadow-sm ${getRouteBadgeSolidClass(badge.mode, customSystems)}`;
      badgeEl.textContent = badge.label;
      L.marker([badge.lat, badge.lng], {
        icon: L.divIcon({
          className: 'route-badge-wrapper',
          html: badgeEl,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        }),
        interactive: false,
        keyboard: false,
        zIndexOffset: 650,
      }).addTo(group);
    }

    // Međustajališta duž dionica javnog prijevoza odabrane rute (ispod ključnih točaka)
    for (const st of routeIntermediateStops) {
      const stopColor = getRouteModeColor(st.mode, customSystems);
      const cm = L.circleMarker([st.lat, st.lng], {
        renderer,
        radius: 3.6,
        fillColor: isDark ? '#0f172a' : '#ffffff',
        color: stopColor,
        weight: 1.8,
        fillOpacity: 1,
        opacity: 1,
        bubblingMouseEvents: true,
      });

      const tooltipEl = document.createElement('div');
      tooltipEl.className = 'text-xs leading-snug';
      const nameEl = document.createElement('div');
      nameEl.className = 'font-semibold';
      nameEl.textContent = st.name;
      tooltipEl.appendChild(nameEl);
      const subEl = document.createElement('div');
      subEl.className = 'text-[11px] text-slate-600';
      subEl.textContent = st.legLabel
        ? `${st.legLabel} · stajalište ${st.order}/${st.totalStops}`
        : `Stajalište ${st.order}/${st.totalStops}`;
      tooltipEl.appendChild(subEl);
      cm.bindTooltip(tooltipEl, { direction: 'top', offset: [0, -5] });
      cm.addTo(group);
    }

    // Ključne točke rute (ukrcaj, iskrcaj, presjedanje, Bajs stanice, odredište)
    for (const wp of activeRoute.waypoints) {
      let radius = 5.2;
      let fillColor = '#ffffff';
      let color = getRouteModeColor(wp.mode, customSystems);
      let weight = 2.5;
      if (wp.kind === 'transfer') {
        radius = 5.8;
        color = '#0f172a';
        weight = 2.6;
      } else if (wp.kind === 'destination') {
        radius = 6.5;
        fillColor = '#0f172a';
        color = '#ffffff';
        weight = 2.5;
        L.circleMarker([wp.lat, wp.lng], {
          renderer,
          radius: 12,
          fillColor: '#0f172a',
          fillOpacity: 0.16,
          stroke: false,
          interactive: false,
        }).addTo(group);
      }

      const cm = L.circleMarker([wp.lat, wp.lng], {
        renderer,
        radius,
        fillColor,
        color,
        weight,
        fillOpacity: 1,
        opacity: 1,
        bubblingMouseEvents: true,
      });

      const tooltipEl = document.createElement('div');
      tooltipEl.className = 'text-xs leading-snug';
      const titleEl = document.createElement('div');
      titleEl.className = 'font-semibold';
      titleEl.textContent = wp.title;
      tooltipEl.appendChild(titleEl);
      if (wp.subtitle) {
        const subEl = document.createElement('div');
        subEl.className = 'text-[11px] text-slate-600';
        subEl.textContent = wp.subtitle;
        tooltipEl.appendChild(subEl);
      }
      cm.bindTooltip(tooltipEl, { direction: 'top', offset: [0, -6] });
      cm.addTo(group);
    }

    group.addTo(map);
    routeLayerRef.current = group;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRoute, basemap, customSystemsColorKey, dataset]);

  const handleCloseInspector = () => {
    setInspected(null);
    setSelectedKeyRef.current(null, null);
    setDetailDrawerOpenRef.current(false);
  };

  const handleSelectBreakdown = (key: string) => {
    const matched = resolveActiveBreakdown(inspected, key).breakdown;
    setSelectedKeyRef.current(key, matched);
  };

  const handleFitRoute = () => {
    const map = mapRef.current;
    if (!map || !activeRoute) return;
    const bounds = L.latLngBounds([[origin.lat, origin.lng]]);
    for (const seg of activeRoute.segments) {
      for (const pt of seg.points) bounds.extend([pt.lat, pt.lng]);
    }
    for (const wp of activeRoute.waypoints) {
      bounds.extend([wp.lat, wp.lng]);
    }
    const size = map.getSize();
    const isDesktop = size.x >= 640;
    const isWide = window.innerWidth >= 1024;
    const rightPad = detailDrawerOpen ? 396 : 228;
    map.fitBounds(bounds, {
      paddingTopLeft: isDesktop ? [356, isWide ? 48 : 84] : [36, 76],
      paddingBottomRight: isDesktop ? [rightPad, 60] : [36, Math.round(size.y * 0.54)],
      maxZoom: 15,
      animate: true,
    });
  };

  // Osvježi ili zatvori otvoreni prikaz rute pri promjeni parametara / odabranih linija (ne i pri fokusu na jedan mod)
  useEffect(() => {
    setInspected((prev) => {
      if (!prev) return null;
      if (activeInspectContext.modes.length === 0) return null;
      const next = evaluatePointAccessibility({ lat: prev.lat, lng: prev.lng }, activeInspectContext);
      if (!next.isReachable) return null;
      return next;
    });
  }, [activeInspectContext]);

  // Sinkroniziraj zatvaranje desne kartice kad nema inspektirane točke
  useEffect(() => {
    if (!inspected) {
      setDetailDrawerOpenRef.current(false);
    }
  }, [inspected]);

  return (
    <div className="relative h-full w-full">
      <div
        ref={containerRef}
        className="h-full w-full"
        aria-label="Interaktivna karta Zagreba"
        data-route-mode={activeBreakdown?.mode ?? ''}
        data-route-key={activeBreakdownKey}
        data-route-segments={String(activeRoute?.segments.length ?? 0)}
        data-route-stops={String(routeIntermediateStops.length)}
        data-route-waypoints={String(activeRoute?.waypoints.length ?? 0)}
        data-route-points={String(totalRoutePoints)}
        data-route-snapped={routeSnapStatus}
        data-route-distance={
          activeBreakdown?.travelDistanceKm !== undefined
            ? activeBreakdown.travelDistanceKm.toFixed(2)
            : ''
        }
      />
      {inspected && (
        <RouteInspectorCard onClose={handleCloseInspector} escapeDisabled={detailDrawerOpen}>
          <PopupContent
            estimate={inspected}
            maxMinutes={maxMinutes}
            gtfsSourceLabel={dataset.sourceLabel}
            customSystems={customSystems}
            bajsSystemLabel={bajsDataset?.name}
            snappedRouteKm={snappedRouteKm}
            selectedKey={selectedBreakdownKey}
            onSelectKey={handleSelectBreakdown}
            detailsOpen={detailDrawerOpen}
            onOpenDetails={() => setDetailDrawerOpenRef.current(true)}
            onFitRoute={activeRoute ? handleFitRoute : undefined}
            onClose={handleCloseInspector}
            onSetOrigin={(lat, lng) => {
              handleCloseInspector();
              onPickOrigin(lat, lng, true);
            }}
          />
        </RouteInspectorCard>
      )}
      {inspected && detailDrawerOpen && (
        <TripDetailsDrawer
          estimate={inspected}
          maxMinutes={maxMinutes}
          gtfsSourceLabel={dataset.sourceLabel}
          customSystems={customSystems}
          bajsSystemLabel={bajsDataset?.name}
          snappedRouteKm={snappedRouteKm}
          selectedKey={selectedBreakdownKey}
          onSelectKey={handleSelectBreakdown}
          onFitRoute={activeRoute ? handleFitRoute : undefined}
          onClose={() => setDetailDrawerOpenRef.current(false)}
          onSetOrigin={(lat, lng) => {
            handleCloseInspector();
            onPickOrigin(lat, lng, true);
          }}
        />
      )}
    </div>
  );
}
