/// <reference types="@types/google.maps" />
import {
  AdvancedMarker,
  Map as GoogleMap,
  type MapMouseEvent,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { useEffect, useRef, useState } from 'react';
import {
  getRouteBadgeSolidClass,
  getRouteModeColor,
  getRouteWaypointBorderClass,
  getTransitLineColor,
  isAnyTransitMode,
} from '../lib/customGtfs';
import {
  buildCalibrationAnchors,
  computeRoadReachability,
  estimateRawCarMinutes,
  evaluatePointAccessibility,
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
  CustomGtfsSystemMeta,
  DayRegime,
  GtfsDataset,
  IsochroneResult,
  LatLng,
  ModeBreakdown,
  PointEstimate,
  RouteGeometry,
  SelectedRoutesByMode,
  TrafficAnchor,
  TransitMode,
  VisualizationStyle,
} from '../lib/types';
import {
  PopupContent,
  RouteInspectorCard,
  TripDetailsDrawer,
  resolveActiveBreakdown,
} from './PopupContent';

const DEFAULT_CENTER = { lat: 45.813, lng: 15.9772 };
const ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

/** Računa najbliži budući Date objekt za zadano vrijeme polaska (Routes API zahtijeva buduće vrijeme) */
function buildFutureDepartureDate(departureMinutes: number, regime: DayRegime): Date | undefined {
  const now = new Date();
  const target = new Date(now.getTime());
  const h = Math.floor(departureMinutes / 60);
  const m = departureMinutes % 60;
  target.setHours(h, m, 0, 0);

  if (target.getTime() < now.getTime() + 5 * 60 * 1000) {
    target.setDate(target.getDate() + 1);
  }
  for (let i = 0; i < 7; i++) {
    const day = target.getDay();
    const isWeekend = day === 0 || day === 6;
    if ((regime === 'WE' && isWeekend) || (regime === 'WD' && !isWeekend)) {
      return target;
    }
    target.setDate(target.getDate() + 1);
  }
  return target;
}

function isQuotaError(err: unknown): boolean {
  const text = String(err ?? '');
  return (
    text.includes('429') ||
    text.includes('RESOURCE_EXHAUSTED') ||
    text.includes('OVER_QUERY_LIMIT') ||
    text.includes('QuotaExceededError')
  );
}

interface GoogleOverlaysProps {
  origin: LatLng;
  recenterSeq: number;
  result: IsochroneResult;
  inspectContext: AccessibilityContext;
  opacity: number;
  visualization: VisualizationStyle;
  showTransitNetwork: boolean;
  dataset: GtfsDataset;
  customSystems?: CustomGtfsSystemMeta[];
  selectedRoutesByMode?: SelectedRoutesByMode;
  isPickingOrigin: boolean;
  activeRoute: RouteGeometry | null;
  fitRouteSeq: number;
  onInspect: (est: PointEstimate | null) => void;
  onInspectDestination?: (est: PointEstimate) => void;
  onPickOrigin: (lat: number, lng: number, recenter?: boolean) => void;
}

/** Sinkronizira GeoJSON izohrone, opcionalne GTFS koridore i aktivnu rutu na Google Maps instanci */
function GoogleOverlays({
  origin,
  recenterSeq,
  result,
  inspectContext,
  opacity,
  visualization,
  showTransitNetwork,
  dataset,
  customSystems,
  selectedRoutesByMode,
  isPickingOrigin,
  activeRoute,
  fitRouteSeq,
  onInspect,
  onInspectDestination,
  onPickOrigin,
}: GoogleOverlaysProps) {
  const map = useMap();
  const dataFeaturesRef = useRef<google.maps.Data.Feature[]>([]);
  const transitLinesRef = useRef<google.maps.Polyline[]>([]);
  const routeLinesRef = useRef<google.maps.Polyline[]>([]);

  const resultRef = useRef(result);
  resultRef.current = result;
  const inspectContextRef = useRef(inspectContext);
  inspectContextRef.current = inspectContext;
  const pickingRef = useRef(isPickingOrigin);
  pickingRef.current = isPickingOrigin;
  const activeRouteRef = useRef(activeRoute);
  activeRouteRef.current = activeRoute;
  const originRef = useRef(origin);
  originRef.current = origin;
  const inspectRef = useRef(onInspect);
  inspectRef.current = onInspect;
  const inspectDestinationRef = useRef(onInspectDestination);
  inspectDestinationRef.current = onInspectDestination;
  const pickRef = useRef(onPickOrigin);
  pickRef.current = onPickOrigin;

  useEffect(() => {
    if (!map || recenterSeq === 0) return;
    map.panTo({ lat: origin.lat, lng: origin.lng });
    if ((map.getZoom() ?? 12) < 12) map.setZoom(12);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, recenterSeq]);

  useEffect(() => {
    if (!map) return;

    // Ukloni prethodne poligone
    for (const f of dataFeaturesRef.current) {
      map.data.remove(f);
    }
    dataFeaturesRef.current = [];

    if (result.geojson.features.length > 0) {
      dataFeaturesRef.current = map.data.addGeoJson(result.geojson);
    }

    const applyStyle = () => {
      const z = map.getZoom() ?? 12;
      const hexWeight = z >= 13 ? 0.5 : z >= 12 ? 0.35 : 0;
      map.data.setStyle((feature) => {
        const color = String(feature.getProperty('color') ?? '#005a32');
        const bandIndex = Number(feature.getProperty('bandIndex') ?? 0);
        return {
          fillColor: color,
          fillOpacity: opacity,
          strokeColor: '#0f172a',
          strokeOpacity: visualization === 'hex' && hexWeight === 0 ? 0 : Math.min(0.28, opacity * 0.45),
          strokeWeight: visualization === 'hex' ? hexWeight : 0.7,
          zIndex: 30 - bandIndex,
        };
      });
    };
    applyStyle();
    const zoomListener =
      visualization === 'hex' ? map.addListener('zoom_changed', applyStyle) : null;

    const clickListener = map.data.addListener(
      'click',
      (event: google.maps.Data.MouseEvent) => {
        const ll = event.latLng;
        if (!ll) return;
        const lat = ll.lat();
        const lng = ll.lng();
        if (pickingRef.current) {
          inspectRef.current(null);
          pickRef.current(lat, lng, false);
          return;
        }
        const displayCtx = resultRef.current.context;
        const fullCtx = inspectContextRef.current;
        const displayEst = evaluatePointAccessibility({ lat, lng }, displayCtx);
        if (displayEst.isReachable) {
          const est =
            fullCtx === displayCtx ? displayEst : evaluatePointAccessibility({ lat, lng }, fullCtx);
          if (est.isReachable) {
            inspectRef.current(est);
            inspectDestinationRef.current?.(est);
            return;
          }
        }
        inspectRef.current(null);
        pickRef.current(lat, lng, false);
      }
    );

    return () => {
      clickListener.remove();
      zoomListener?.remove();
    };
  }, [map, result.geojson, opacity, visualization]);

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
    if (!map) return;
    for (const line of transitLinesRef.current) line.setMap(null);
    transitLinesRef.current = [];

    if (!showTransitNetwork) return;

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
      .slice(0, 800);

    const created: google.maps.Polyline[] = [];
    for (const route of routesToDraw) {
      const isEmphasized = hasAnyRouteFilter || !hasActiveTransit || activeSet.has(route.mode);
      const paths = route.stopPaths && route.stopPaths.length > 0 ? route.stopPaths : [route.stopIds];
      for (const stopSeq of paths) {
        const expanded = expandStopSequenceWithShapes(stopSeq, route.id, dataset);
        if (expanded.points.length < 2) continue;
        const path: google.maps.LatLngLiteral[] = expanded.points.map((p) => ({ lat: p.lat, lng: p.lng }));
        const poly = new google.maps.Polyline({
          path,
          strokeColor: getTransitLineColor(route.mode, customSystems),
          strokeOpacity: hasAnyRouteFilter ? 0.85 : isEmphasized ? 0.68 : 0.24,
          strokeWeight: hasAnyRouteFilter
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
          clickable: false,
          zIndex: route.mode === 'rail' ? 42 : route.mode === 'tram' ? 41 : 40,
          map,
        });
        created.push(poly);
      }
    }
    transitLinesRef.current = created;

    return () => {
      for (const line of transitLinesRef.current) line.setMap(null);
      transitLinesRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, showTransitNetwork, dataset, activeTransitKey, selectedRoutesKey, customSystemsColorKey]);

  useEffect(() => {
    if (!map) return;
    for (const line of routeLinesRef.current) line.setMap(null);
    routeLinesRef.current = [];

    if (!activeRoute || activeRoute.segments.length === 0) return;

    const created: google.maps.Polyline[] = [];
    for (const seg of activeRoute.segments) {
      if (seg.points.length < 2) continue;
      const path: google.maps.LatLngLiteral[] = seg.points.map((p) => ({ lat: p.lat, lng: p.lng }));
      if (seg.kind === 'walk' || seg.kind === 'transfer') {
        created.push(
          new google.maps.Polyline({
            path,
            strokeOpacity: 0,
            icons: [
              {
                icon: {
                  path: google.maps.SymbolPath.CIRCLE,
                  fillOpacity: 1,
                  fillColor: '#1e293b',
                  strokeColor: '#ffffff',
                  strokeWeight: 1.5,
                  scale: 3.2,
                },
                offset: '0',
                repeat: '11px',
              },
            ],
            clickable: false,
            zIndex: 55,
            map,
          })
        );
      } else {
        const isRail = seg.mode === 'rail';
        created.push(
          new google.maps.Polyline({
            path,
            strokeColor: '#ffffff',
            strokeOpacity: 0.95,
            strokeWeight: isRail ? 8.5 : 7.5,
            clickable: false,
            zIndex: 54,
            map,
          })
        );
        created.push(
          new google.maps.Polyline({
            path,
            strokeColor: getRouteModeColor(seg.mode, customSystems),
            strokeOpacity: 0.98,
            strokeWeight: isRail ? 5 : 4.5,
            clickable: false,
            zIndex: 55,
            map,
          })
        );
      }
    }
    routeLinesRef.current = created;

    return () => {
      for (const line of routeLinesRef.current) line.setMap(null);
      routeLinesRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, activeRoute, customSystemsColorKey]);

  useEffect(() => {
    if (!map || fitRouteSeq === 0) return;
    const route = activeRouteRef.current;
    if (!route) return;
    const bounds = new google.maps.LatLngBounds();
    bounds.extend({ lat: originRef.current.lat, lng: originRef.current.lng });
    for (const seg of route.segments) {
      for (const pt of seg.points) bounds.extend({ lat: pt.lat, lng: pt.lng });
    }
    for (const wp of route.waypoints) {
      bounds.extend({ lat: wp.lat, lng: wp.lng });
    }
    const mapDiv = map.getDiv();
    const isDesktop = mapDiv.clientWidth >= 640;
    const isWide = window.innerWidth >= 1024;
    map.fitBounds(bounds, {
      top: isDesktop ? (isWide ? 48 : 84) : 76,
      left: isDesktop ? 384 : 36,
      bottom: isDesktop ? 60 : Math.round(mapDiv.clientHeight * 0.54),
      right: isDesktop ? 228 : 36,
    });
    const idleListener = google.maps.event.addListenerOnce(map, 'idle', () => {
      if ((map.getZoom() ?? 15) > 15) map.setZoom(15);
    });
    return () => {
      idleListener.remove();
    };
  }, [map, fitRouteSeq]);

  return null;
}

interface GoogleRoutesSyncProps {
  requestId: number;
  originLat: number;
  originLng: number;
  departureMinutes: number;
  regime: DayRegime;
  maxMinutes: number;
  onStart: () => void;
  onSuccess: (anchors: TrafficAnchor[]) => void;
  onError: (message: string) => void;
}

/**
 * Poziva moderni Google Maps JS SDK RouteMatrix.computeRouteMatrix isključivo na eksplicitni
 * zahtjev korisnika (štiti kvotu i izbjegava automatsko ponavljanje na 429/403/400).
 */
function GoogleRoutesSync({
  requestId,
  originLat,
  originLng,
  departureMinutes,
  regime,
  maxMinutes,
  onStart,
  onSuccess,
  onError,
}: GoogleRoutesSyncProps) {
  const routesLib = useMapsLibrary('routes');
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{ key: string; promise: Promise<unknown> } | null>(null);

  const onStartRef = useRef(onStart);
  onStartRef.current = onStart;
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    if (requestId === 0 || !routesLib) return;

    const requestKey = `${requestId}:${originLat.toFixed(4)},${originLng.toFixed(4)}:${departureMinutes}:${regime}:${maxMinutes}`;
    if (lastFetchedKeyRef.current === requestKey) return;

    const RouteMatrixClass = (
      routesLib as unknown as {
        RouteMatrix?: {
          computeRouteMatrix: (req: Record<string, unknown>) => Promise<{
            matrix?: {
              rows?: Array<{
                items?: Array<{
                  condition?: string;
                  durationMillis?: number;
                  distanceMeters?: number;
                }>;
              }>;
            };
          }>;
        };
      }
    ).RouteMatrix;

    if (!RouteMatrixClass || typeof RouteMatrixClass.computeRouteMatrix !== 'function') {
      lastFetchedKeyRef.current = requestKey;
      onErrorRef.current(
        'RouteMatrix API trenutno nije dostupan u ovom pregledniku. Koristi se simulirani cestovni model.'
      );
      return;
    }

    let cancelled = false;
    const anchorCoords = buildCalibrationAnchors({ lat: originLat, lng: originLng }, maxMinutes);
    let activePromise: Promise<unknown>;

    if (inFlightRef.current?.key === requestKey) {
      activePromise = inFlightRef.current.promise;
    } else {
      onStartRef.current();
      const departureTime = buildFutureDepartureDate(departureMinutes, regime);
      const reqPayload: Record<string, unknown> = {
        origins: [{ lat: originLat, lng: originLng }],
        destinations: anchorCoords.map((p) => ({ lat: p.lat, lng: p.lng })),
        travelMode: 'DRIVING',
        routingPreference: 'TRAFFIC_AWARE',
        fields: ['distanceMeters', 'durationMillis', 'condition'],
      };
      if (departureTime) {
        reqPayload.departureTime = departureTime;
      }

      activePromise = RouteMatrixClass.computeRouteMatrix(reqPayload);
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    activePromise
      .then((raw) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) inFlightRef.current = null;
        lastFetchedKeyRef.current = requestKey;

        const response = raw as {
          matrix?: {
            rows?: Array<{
              items?: Array<{
                condition?: string;
                durationMillis?: number;
                distanceMeters?: number;
              }>;
            }>;
          };
        };
        const items = response?.matrix?.rows?.[0]?.items ?? [];
        const baseRoadReach = computeRoadReachability(
          { lat: originLat, lng: originLng },
          departureMinutes,
          regime,
          Math.max(60, maxMinutes * 1.6)
        );

        const anchors: TrafficAnchor[] = [];
        items.forEach((item, idx) => {
          const coord = anchorCoords[idx];
          if (!coord || item.condition !== 'ROUTE_EXISTS' || !item.durationMillis) return;
          const apiMinutes = item.durationMillis / 60000;
          const modelMinutes = Math.max(
            2,
            estimateRawCarMinutes(
              coord,
              { lat: originLat, lng: originLng },
              baseRoadReach,
              departureMinutes,
              regime
            )
          );
          const ratio = Math.max(0.45, Math.min(2.2, apiMinutes / modelMinutes));
          anchors.push({
            lat: coord.lat,
            lng: coord.lng,
            apiMinutes,
            distanceMeters: item.distanceMeters ?? 0,
            ratio,
          });
        });

        if (anchors.length === 0) {
          onErrorRef.current(
            'Google Maps Routes API nije vratio valjane rute za zadano polazište. Koristi se simulirani model.'
          );
          return;
        }
        onSuccessRef.current(anchors);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        // Zaključaj ključ zahtjeva — bez automatskog ponavljanja nakon 429/403/400
        if (inFlightRef.current?.key === requestKey) inFlightRef.current = null;
        lastFetchedKeyRef.current = requestKey;

        if (isQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          onErrorRef.current(
            'Dosegnuta je kvota Google Maps Platforme. Aktiviran je simulirani model cestovne mreže.'
          );
        } else {
          onErrorRef.current(
            'Dohvat stvarnog prometa putem Google Maps API-ja nije uspio. Koristi se simulirani cestovni model.'
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [requestId, routesLib, originLat, originLng, departureMinutes, regime, maxMinutes]);

  return null;
}

interface GoogleMapViewProps {
  origin: LatLng;
  recenterSeq: number;
  result: IsochroneResult;
  inspectContext?: AccessibilityContext;
  selectedBreakdownKey?: string | null;
  onSelectBreakdownKey?: (key: string | null, breakdown?: ModeBreakdown | null) => void;
  detailDrawerOpen?: boolean;
  onDetailDrawerOpenChange?: (open: boolean) => void;
  opacity: number;
  maxMinutes: number;
  departureMinutes: number;
  regime: DayRegime;
  visualization: VisualizationStyle;
  showTransitNetwork: boolean;
  showBajsStations: boolean;
  bajsDataset: BajsDataset | null;
  dataset: GtfsDataset;
  customSystems?: CustomGtfsSystemMeta[];
  selectedRoutesByMode?: SelectedRoutesByMode;
  isPickingOrigin: boolean;
  trafficRequestId: number;
  onPickOrigin: (lat: number, lng: number, recenter?: boolean) => void;
  onInspectDestination?: (est: PointEstimate) => void;
  onTrafficStart: () => void;
  onTrafficSuccess: (anchors: TrafficAnchor[]) => void;
  onTrafficError: (message: string) => void;
}

/** Kontrole zuma u gornjem desnom kutu kako ih legenda u donjem desnom kutu ne bi prekrila */
function GoogleZoomControls() {
  const map = useMap();
  return (
    <div className="absolute top-3 right-3 z-10 flex flex-col overflow-hidden rounded border border-slate-300 bg-white shadow-sm">
      <button
        type="button"
        aria-label="Povećaj kartu"
        onClick={() => {
          if (!map) return;
          map.setZoom(Math.min(18, (map.getZoom() ?? 12) + 1));
        }}
        className="flex h-8 w-8 items-center justify-center border-b border-slate-200 text-base font-semibold text-slate-800 transition-colors hover:bg-slate-100"
      >
        +
      </button>
      <button
        type="button"
        aria-label="Smanji kartu"
        onClick={() => {
          if (!map) return;
          map.setZoom(Math.max(8, (map.getZoom() ?? 12) - 1));
        }}
        className="flex h-8 w-8 items-center justify-center text-base font-semibold text-slate-800 transition-colors hover:bg-slate-100"
      >
        −
      </button>
    </div>
  );
}

/** Prikaz karte putem službenog @vis.gl/react-google-maps SDK-a i Routes API RouteMatrix kalibracije */
export function GoogleMapView({
  origin,
  recenterSeq,
  result,
  inspectContext,
  selectedBreakdownKey: controlledBreakdownKey,
  onSelectBreakdownKey,
  detailDrawerOpen: controlledDetailDrawerOpen,
  onDetailDrawerOpenChange,
  opacity,
  maxMinutes,
  departureMinutes,
  regime,
  visualization,
  showTransitNetwork,
  showBajsStations,
  bajsDataset,
  dataset,
  customSystems,
  selectedRoutesByMode,
  isPickingOrigin,
  trafficRequestId,
  onPickOrigin,
  onInspectDestination,
  onTrafficStart,
  onTrafficSuccess,
  onTrafficError,
}: GoogleMapViewProps) {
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
  const [fitRouteSeq, setFitRouteSeq] = useState(0);

  const activeInspectContext = inspectContext ?? result.context;

  const { breakdown: activeBreakdown, key: activeBreakdownKey } = resolveActiveBreakdown(
    inspected,
    selectedBreakdownKey
  );
  const rawActiveRoute = activeBreakdown?.route ?? null;
  const { route: activeRoute, status: routeSnapStatus } = useSnappedRoute(rawActiveRoute);
  const totalRoutePoints = countRoutePoints(activeRoute);
  const snappedRouteKm = computeSnappedRouteDistanceKm(activeRoute);
  const routeBadges = collectRouteLineBadges(activeRoute);
  const routeStops = collectRouteIntermediateStops(activeRoute, dataset.stopsById);

  const handleInspect = (est: PointEstimate | null) => {
    setSelectedKeyRef.current(null, null);
    if (!est) setDetailDrawerOpenRef.current(false);
    setInspected(est);
  };

  const handleSelectBreakdown = (key: string) => {
    const matched = resolveActiveBreakdown(inspected, key).breakdown;
    setSelectedKeyRef.current(key, matched);
  };

  useEffect(() => {
    setInspected(null);
    setSelectedKeyRef.current(null);
    setDetailDrawerOpenRef.current(false);
  }, [origin.lat, origin.lng]);

  useEffect(() => {
    if (isPickingOrigin) {
      setInspected(null);
      setSelectedKeyRef.current(null);
      setDetailDrawerOpenRef.current(false);
    }
  }, [isPickingOrigin]);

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

  const handleMapClick = (event: MapMouseEvent) => {
    const ll = event.detail.latLng;
    if (!ll) return;
    handleInspect(null);
    onPickOrigin(ll.lat, ll.lng, false);
  };

  return (
    <div
      className="relative h-full w-full"
      data-route-mode={activeBreakdown?.mode ?? ''}
      data-route-key={activeBreakdownKey}
      data-route-segments={String(activeRoute?.segments.length ?? 0)}
      data-route-stops={String(routeStops.length)}
      data-route-waypoints={String(activeRoute?.waypoints.length ?? 0)}
      data-route-points={String(totalRoutePoints)}
      data-route-snapped={routeSnapStatus}
      data-route-distance={
        activeBreakdown?.travelDistanceKm !== undefined
          ? activeBreakdown.travelDistanceKm.toFixed(2)
          : ''
      }
    >
      <GoogleMap
        className="h-full w-full"
        defaultCenter={DEFAULT_CENTER}
        defaultZoom={12}
        minZoom={8}
        mapId="DEMO_MAP_ID"
        renderingType="RASTER"
        colorScheme="LIGHT"
        gestureHandling="greedy"
        zoomControl={false}
        streetViewControl={false}
        mapTypeControl={false}
        fullscreenControl={false}
        internalUsageAttributionIds={ATTRIBUTION_IDS}
        onClick={handleMapClick}
        draggableCursor={isPickingOrigin ? 'crosshair' : undefined}
      >
        <GoogleZoomControls />
        <GoogleOverlays
          origin={origin}
          recenterSeq={recenterSeq}
          result={result}
          inspectContext={activeInspectContext}
          opacity={opacity}
          visualization={visualization}
          showTransitNetwork={showTransitNetwork}
          dataset={dataset}
          customSystems={customSystems}
          selectedRoutesByMode={selectedRoutesByMode}
          isPickingOrigin={isPickingOrigin}
          activeRoute={activeRoute}
          fitRouteSeq={fitRouteSeq}
          onInspect={handleInspect}
          onInspectDestination={onInspectDestination}
          onPickOrigin={onPickOrigin}
        />

        <GoogleRoutesSync
          requestId={trafficRequestId}
          originLat={origin.lat}
          originLng={origin.lng}
          departureMinutes={departureMinutes}
          regime={regime}
          maxMinutes={maxMinutes}
          onStart={onTrafficStart}
          onSuccess={onTrafficSuccess}
          onError={onTrafficError}
        />

        <AdvancedMarker
          position={{ lat: origin.lat, lng: origin.lng }}
          draggable
          zIndex={70}
          title="Polazište (povucite za premještanje)"
          onDragEnd={(e) => {
            const ll = e.latLng;
            if (!ll) return;
            handleInspect(null);
            onPickOrigin(ll.lat(), ll.lng(), false);
          }}
        >
          <div className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-[#0B57D0] shadow-md">
            <div className="h-2.5 w-2.5 rounded-full bg-white" />
          </div>
        </AdvancedMarker>

        {showBajsStations &&
          bajsDataset?.stations
            .filter((s) => s.isInstalled)
            .map((s) => {
              const hasBikes = s.isRenting && s.numBikesAvailable > 0;
              const hasDocks = s.numDocksAvailable > 0;
              const dotClass = !hasBikes
                ? 'h-2 w-2 border border-slate-600 bg-slate-300'
                : hasDocks
                ? 'h-2.5 w-2.5 border-[1.5px] border-white bg-[#6D28D9] shadow-xs'
                : 'h-2.5 w-2.5 border-[1.5px] border-amber-200 bg-[#9333EA] shadow-xs';
              return (
                <AdvancedMarker
                  key={s.id}
                  position={{ lat: s.lat, lng: s.lng }}
                  zIndex={48}
                  title={`Bajs · ${s.name} — ${s.numBikesAvailable} bic., ${s.numDocksAvailable} slob. mjesta (kap. ${s.capacity})`}
                  onClick={() => {
                    if (isPickingOrigin) {
                      handleInspect(null);
                      onPickOrigin(s.lat, s.lng, false);
                      return;
                    }
                    const est = evaluatePointAccessibility({ lat: s.lat, lng: s.lng }, activeInspectContext);
                    if (est.isReachable) {
                      handleInspect(est);
                    } else {
                      handleInspect(null);
                      onPickOrigin(s.lat, s.lng, false);
                    }
                  }}
                >
                  <div className={`rounded-full ${dotClass}`} />
                </AdvancedMarker>
              );
            })}

        {routeBadges.map((badge) => (
          <AdvancedMarker
            key={badge.key}
            position={{ lat: badge.lat, lng: badge.lng }}
            zIndex={60}
            className="pointer-events-none"
          >
            <span
              className={`inline-flex translate-y-1/2 items-center justify-center rounded-full border-[1.5px] border-white px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none whitespace-nowrap shadow-sm ${getRouteBadgeSolidClass(badge.mode, customSystems)}`}
            >
              {badge.label}
            </span>
          </AdvancedMarker>
        ))}

        {routeStops.map((st) => (
          <AdvancedMarker
            key={st.key}
            position={{ lat: st.lat, lng: st.lng }}
            zIndex={59}
            title={
              st.legLabel
                ? `${st.name} — ${st.legLabel} (${st.order}/${st.totalStops})`
                : `${st.name} (${st.order}/${st.totalStops})`
            }
          >
            <div
              className={`h-2 w-2 translate-y-1/2 rounded-full border-[1.5px] bg-white shadow-xs ${getRouteWaypointBorderClass(st.mode, customSystems)}`}
            />
          </AdvancedMarker>
        ))}

        {activeRoute?.waypoints.map((wp, idx) => {
          const dotClass =
            wp.kind === 'destination'
              ? 'h-3.5 w-3.5 border-2 border-white bg-slate-900 ring-4 ring-slate-900/18 shadow-sm'
              : wp.kind === 'transfer'
              ? 'h-3 w-3 border-2 border-slate-900 bg-white shadow-xs'
              : `h-2.5 w-2.5 border-2 bg-white shadow-xs ${getRouteWaypointBorderClass(wp.mode, customSystems)}`;
          return (
            <AdvancedMarker
              key={`${wp.kind}-${idx}-${wp.lat.toFixed(5)}-${wp.lng.toFixed(5)}`}
              position={{ lat: wp.lat, lng: wp.lng }}
              zIndex={wp.kind === 'destination' ? 62 : 61}
              title={wp.subtitle ? `${wp.title} — ${wp.subtitle}` : wp.title}
            >
              <div className={`translate-y-1/2 rounded-full ${dotClass}`} />
            </AdvancedMarker>
          );
        })}
      </GoogleMap>

      {inspected && (
        <RouteInspectorCard
          onClose={() => handleInspect(null)}
          escapeDisabled={detailDrawerOpen}
        >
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
            onFitRoute={activeRoute ? () => setFitRouteSeq((n) => n + 1) : undefined}
            onClose={() => handleInspect(null)}
            onSetOrigin={(lat, lng) => {
              handleInspect(null);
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
          onFitRoute={activeRoute ? () => setFitRouteSeq((n) => n + 1) : undefined}
          onClose={() => setDetailDrawerOpenRef.current(false)}
          onSetOrigin={(lat, lng) => {
            handleInspect(null);
            onPickOrigin(lat, lng, true);
          }}
        />
      )}
    </div>
  );
}
