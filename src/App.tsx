import { APIProvider } from '@vis.gl/react-google-maps';
import { PanelLeftOpen, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GoogleMapView } from './components/GoogleMapView';
import { LeafletMapView } from './components/LeafletMapView';
import { Legend } from './components/Legend';
import { QuotaBanner } from './components/QuotaBanner';
import { SearchLogModal } from './components/SearchLogModal';
import type { InitialAttachPayload } from './components/SettingsPanel';
import { Sidebar } from './components/Sidebar';
import { DEFAULT_TRAVEL_MINUTES, formatAreaHr, parseTimeToMinutes } from './lib/bands';
import { toCustomTransitMode } from './lib/customGtfs';
import {
  type CompactGtfsPayload,
  deserializeGtfsDataset,
  filterGtfsDatasetByModes,
} from './lib/gtfsCompact';
import { mergeGtfsDatasets } from './lib/gtfsParser';
import {
  DEFAULT_MAX_TRANSFERS,
  computeIsochrone,
  detourPercentToRatio,
} from './lib/isochroneEngine';
import {
  extractSelectedRoutesByModeFromBreakdown,
  formatActiveModesLabel,
  resolveFocusedBreakdownFilter,
} from './lib/routeHelpers';
import {
  DEFAULT_ROUTING_CONFIG,
  TIME_WINDOW_PRESETS,
  normalizeRoutingConfig,
} from './lib/routingConfig';
import type { SearchLogRecordPayload } from './lib/searchLog';
import {
  DEFAULT_TRAVEL_SETTINGS,
  normalizeTravelSettings,
} from './lib/travelSettings';
import type {
  BajsDataset,
  BasemapStyle,
  CustomGtfsSystemMeta,
  DayRegime,
  GtfsDataset,
  GtfsSettingsPayload,
  ModeBreakdown,
  NamedLocation,
  PointEstimate,
  RoutingConfig,
  SelectedRoutesByMode,
  TimeWindowPreset,
  TrafficAnchor,
  TransitMode,
  TransportMode,
  TravelSettings,
  VisualizationStyle,
} from './lib/types';
import { ZAGREB_CENTER } from './lib/zagrebGeography';
import { buildDefaultZagrebGtfs } from './lib/zagrebGtfs';

const PREFS_KEY = 'izohrone_zagreb_prefs_v1';
const ROUTING_CONFIG_KEY = 'izohrone_routing_config_v1';
const EMPTY_TRAFFIC_ANCHORS: TrafficAnchor[] = [];
const EMPTY_CUSTOM_SYSTEMS: CustomGtfsSystemMeta[] = [];

interface SavedPrefs {
  opacity?: number;
  visualization?: VisualizationStyle;
  basemap?: BasemapStyle;
  autoRefreshOnStartup?: boolean;
  lastDataRefreshAt?: string | null;
}

function loadPrefs(): SavedPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as SavedPrefs;
  } catch {
    return {};
  }
}

function loadRoutingConfig(): RoutingConfig {
  try {
    const raw = window.localStorage.getItem(ROUTING_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_ROUTING_CONFIG };
    return normalizeRoutingConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_ROUTING_CONFIG };
  }
}

export default function App() {
  const clientGoogleKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? '').trim();
  const [serverGoogleConfigured, setServerGoogleConfigured] = useState(false);
  const googleMapsConfigured = Boolean(clientGoogleKey) || serverGoogleConfigured;

  const initialPrefs = useMemo(() => loadPrefs(), []);
  const initialRoutingConfig = useMemo(() => loadRoutingConfig(), []);
  const defaultDataset = useMemo(() => buildDefaultZagrebGtfs(), []);

  const [origin, setOrigin] = useState<NamedLocation>(ZAGREB_CENTER);
  const [recenterSeq, setRecenterSeq] = useState(0);
  const [isPickingOrigin, setIsPickingOrigin] = useState(false);
  const [modes, setModes] = useState<TransportMode[]>([
    'walk',
    'bike',
    'bajs',
    'tram',
    'bus',
    'rail',
    'car',
  ]);
  const [selectedRoutesByMode, setSelectedRoutesByMode] = useState<SelectedRoutesByMode>({});
  const [routingConfig, setRoutingConfig] = useState<RoutingConfig>(initialRoutingConfig);
  const [maxTransfers, setMaxTransfers] = useState(initialRoutingConfig.maxTransfers ?? DEFAULT_MAX_TRANSFERS);
  const [limitDetour, setLimitDetour] = useState(false);
  const [maxDetourPercent, setMaxDetourPercent] = useState(20);
  const [selectedBreakdownKey, setSelectedBreakdownKey] = useState<string | null>(null);
  const [focusedRoutesByMode, setFocusedRoutesByMode] = useState<SelectedRoutesByMode | null>(null);
  const [detailDrawerOpen, setDetailDrawerOpen] = useState(false);
  const [travelSettings, setTravelSettings] = useState<TravelSettings>(DEFAULT_TRAVEL_SETTINGS);
  const [timeWindowPreset, setTimeWindowPreset] = useState<TimeWindowPreset>('custom');
  const [departureTime, setDepartureTime] = useState('08:00');
  const [regime, setRegime] = useState<DayRegime>('WD');
  const [maxMinutes, setMaxMinutes] = useState(DEFAULT_TRAVEL_MINUTES);
  const [opacity, setOpacity] = useState(
    typeof initialPrefs.opacity === 'number' && initialPrefs.opacity >= 0.15 && initialPrefs.opacity <= 0.9
      ? Math.round(initialPrefs.opacity * 20) / 20
      : 0.6
  );
  const [visualization, setVisualization] = useState<VisualizationStyle>(
    initialPrefs.visualization === 'isobands' ? 'isobands' : 'hex'
  );
  const [basemap, setBasemap] = useState<BasemapStyle>(() => {
    if (initialPrefs.basemap === 'dark') return 'dark';
    return 'light';
  });
  const [showTransitNetwork, setShowTransitNetwork] = useState(false);
  const [showBajsStations, setShowBajsStations] = useState(false);
  const [useBajsForTransit, setUseBajsForTransit] = useState(true);
  const [bajsRequireBike, setBajsRequireBike] = useState(true);
  const [bajsRequireDock, setBajsRequireDock] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : true
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => {
      setIsDesktop(e.matches);
      if (e.matches) {
        setMobileDrawerOpen(false);
      }
    };
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // BAJS Zagreb (GBFS) stanje
  const [bajsDataset, setBajsDataset] = useState<BajsDataset | null>(null);
  const [bajsLoading, setBajsLoading] = useState(false);
  const [bajsError, setBajsError] = useState<string | null>(null);

  // GTFS i postavke izvora stanje
  const [dataset, setDataset] = useState<GtfsDataset>(defaultDataset);
  const [gtfsSettings, setGtfsSettings] = useState<GtfsSettingsPayload | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);
  const [settingsBusyKey, setSettingsBusyKey] = useState<string | null>(null);
  const [autoRefreshOnStartup, setAutoRefreshOnStartup] = useState<boolean>(
    () => Boolean(initialPrefs.autoRefreshOnStartup)
  );
  const [lastDataRefreshAt, setLastDataRefreshAt] = useState<string | null>(
    () => (typeof initialPrefs.lastDataRefreshAt === 'string' ? initialPrefs.lastDataRefreshAt : null)
  );
  const [refreshingAllSources, setRefreshingAllSources] = useState(false);

  const remoteCacheRef = useRef<{ zet?: GtfsDataset; hzpp?: GtfsDataset }>({});
  const remoteSlotsRef = useRef<{
    zet: 'live' | 'default' | 'none';
    hzpp: 'live' | 'default' | 'none';
  }>({ zet: 'default', hzpp: 'default' });
  const customDatasetsRef = useRef<Map<string, GtfsDataset>>(new Map());
  const gtfsSettingsRef = useRef<GtfsSettingsPayload | null>(null);
  gtfsSettingsRef.current = gtfsSettings;

  const customSystems = gtfsSettings?.customSystems ?? EMPTY_CUSTOM_SYSTEMS;

  const rebuildDataset = useCallback(
    (systemsList?: readonly CustomGtfsSystemMeta[]) => {
      const slots = remoteSlotsRef.current;
      const settingsNow = gtfsSettingsRef.current;
      const zetLabel = settingsNow?.sources.zet.isCustomUrl
        ? 'ZET GTFS (prilagođeni)'
        : 'ZET GTFS (službeni)';
      const hzppLabel = settingsNow?.sources.hzpp.isCustomUrl
        ? 'HŽPP GTFS (prilagođeni)'
        : 'HŽPP GTFS (službeni)';

      const zetPart =
        slots.zet === 'live' && remoteCacheRef.current.zet
          ? { ...remoteCacheRef.current.zet, sourceLabel: zetLabel }
          : filterGtfsDatasetByModes(defaultDataset, ['tram', 'bus'], 'ZET model');
      const hzppPart =
        slots.hzpp === 'live' && remoteCacheRef.current.hzpp
          ? { ...remoteCacheRef.current.hzpp, sourceLabel: hzppLabel }
          : filterGtfsDatasetByModes(defaultDataset, ['rail'], 'HŽPP model');

      let combined = mergeGtfsDatasets(zetPart, hzppPart);
      const labelParts: string[] = [zetLabel, hzppLabel];
      if (slots.zet !== 'live') labelParts[0] = 'ZET model';
      if (slots.hzpp !== 'live') labelParts[1] = 'HŽPP model';
      let isCustom = Boolean(
        settingsNow?.sources.zet.isCustomUrl || settingsNow?.sources.hzpp.isCustomUrl
      );

      const list = systemsList ?? settingsNow?.customSystems ?? [];
      for (const sys of list) {
        if (!sys.hasData) continue;
        const ds = customDatasetsRef.current.get(sys.id);
        if (!ds) continue;
        combined = mergeGtfsDatasets(combined, ds);
        labelParts.push(sys.name);
        isCustom = true;
      }

      combined.sourceLabel = labelParts.join(' + ');
      combined.isCustom = isCustom;
      setDataset(combined);
    },
    [defaultDataset]
  );

  const loadCustomSystemParsed = useCallback(async (sys: CustomGtfsSystemMeta): Promise<GtfsDataset | null> => {
    if (!sys.hasData) {
      customDatasetsRef.current.delete(sys.id);
      return null;
    }
    const res = await fetch(`/api/gtfs/custom/${encodeURIComponent(sys.id)}/parsed`);
    if (!res.ok) return null;
    const payload = (await res.json()) as CompactGtfsPayload;
    const parsed = deserializeGtfsDataset(payload, {
      isCustom: true,
      sourceLabel: sys.name,
    });
    customDatasetsRef.current.set(sys.id, parsed);
    return parsed;
  }, []);

  const loadOfficialSourceParsed = useCallback(
    async (source: 'zet' | 'hzpp', isCustomUrl: boolean, forceRefresh = false): Promise<boolean> => {
      try {
        const res = await fetch(
          `/api/gtfs/parsed?source=${source}${forceRefresh ? '&refresh=1' : ''}`
        );
        if (!res.ok) return false;
        const payload = (await res.json()) as CompactGtfsPayload;
        const label =
          source === 'zet'
            ? isCustomUrl
              ? 'ZET GTFS (prilagođeni)'
              : 'ZET GTFS (službeni)'
            : isCustomUrl
            ? 'HŽPP GTFS (prilagođeni)'
            : 'HŽPP GTFS (službeni)';
        remoteCacheRef.current[source] = deserializeGtfsDataset(payload, {
          isCustom: isCustomUrl,
          sourceLabel: label,
        });
        remoteSlotsRef.current = { ...remoteSlotsRef.current, [source]: 'live' };
        return true;
      } catch {
        return false;
      }
    },
    []
  );

  const refreshGtfsSettings = useCallback(
    async (alsoLoadData = false) => {
      setSettingsLoading(true);
      try {
        const res = await fetch('/api/settings/gtfs-sources');
        if (!res.ok) return;
        const data = (await res.json()) as GtfsSettingsPayload;
        gtfsSettingsRef.current = data;
        setGtfsSettings(data);
        if (data.travelSettings) {
          setTravelSettings(normalizeTravelSettings(data.travelSettings));
        }

        if (alsoLoadData) {
          const activeIds = new Set(data.customSystems.filter((s) => s.hasData).map((s) => s.id));
          for (const key of Array.from(customDatasetsRef.current.keys())) {
            if (!activeIds.has(key)) customDatasetsRef.current.delete(key);
          }
          await Promise.allSettled([
            loadOfficialSourceParsed('zet', data.sources.zet.isCustomUrl),
            ...(data.sources.hzpp.isCustomUrl
              ? [loadOfficialSourceParsed('hzpp', true)]
              : []),
            ...data.customSystems.filter((s) => s.hasData).map((s) => loadCustomSystemParsed(s)),
          ]);
          rebuildDataset(data.customSystems);
        }
      } catch {
        // Neometan rad uz lokalni model ako je poslužitelj nedostupan
      } finally {
        setSettingsLoading(false);
      }
    },
    [loadCustomSystemParsed, loadOfficialSourceParsed, rebuildDataset]
  );

  // Provjera konfiguracije na poslužitelju (bez čitanja samog ključa)
  useEffect(() => {
    let active = true;
    fetch('/api/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { googleMapsConfigured?: boolean } | null) => {
        if (active && data?.googleMapsConfigured) {
          setServerGoogleConfigured(true);
        }
      })
      .catch(() => {
        // Neometan rad uz lokalni model
      });
    return () => {
      active = false;
    };
  }, []);

  // Google Maps Routes API stanje
  const [useGoogleTraffic, setUseGoogleTraffic] = useState(false);
  const [trafficAnchors, setTrafficAnchors] = useState<TrafficAnchor[]>([]);
  const [trafficRequestId, setTrafficRequestId] = useState(0);
  const [googleTrafficLoading, setGoogleTrafficLoading] = useState(false);
  const [googleTrafficError, setGoogleTrafficError] = useState<string | null>(null);
  const [googleTrafficStale, setGoogleTrafficStale] = useState(false);
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  // Na pokretanju učitaj postavke GTFS izvora, ZET (ili prilagođeni link), vlastite sustave i Bajs
  // (ako je uključeno automatsko ažuriranje pri pokretanju, osvježi sve izvore sa zaobilaženjem predmemorije)
  const useGoogleTrafficRef = useRef(useGoogleTraffic);
  useGoogleTrafficRef.current = useGoogleTraffic;
  const googleMapsConfiguredRef = useRef(googleMapsConfigured);
  googleMapsConfiguredRef.current = googleMapsConfigured;
  const clientGoogleKeyRef = useRef(clientGoogleKey);
  clientGoogleKeyRef.current = clientGoogleKey;

  const handleRefreshAllSources = useCallback(async () => {
    setRefreshingAllSources(true);
    setSettingsError(null);
    setSettingsNotice(null);
    setBajsLoading(true);
    setBajsError(null);

    const refreshedLabels: string[] = [];
    const failedLabels: string[] = [];

    try {
      let settingsData: GtfsSettingsPayload | null = gtfsSettingsRef.current;
      try {
        const settingsRes = await fetch('/api/settings/gtfs-sources');
        if (settingsRes.ok) {
          settingsData = (await settingsRes.json()) as GtfsSettingsPayload;
          gtfsSettingsRef.current = settingsData;
          setGtfsSettings(settingsData);
          if (settingsData.travelSettings) {
            setTravelSettings(normalizeTravelSettings(settingsData.travelSettings));
          }
        }
      } catch {
        // Nastavi s poznatim postavkama ako dohvat postavki trenutno nije uspio
      }

      const zetIsCustom = Boolean(settingsData?.sources.zet.isCustomUrl);
      const hzppIsCustom = Boolean(settingsData?.sources.hzpp.isCustomUrl);
      const customSystemsList = settingsData?.customSystems ?? [];
      const activeIds = new Set(customSystemsList.filter((s) => s.hasData).map((s) => s.id));
      for (const key of Array.from(customDatasetsRef.current.keys())) {
        if (!activeIds.has(key)) customDatasetsRef.current.delete(key);
      }

      const tasks: Promise<void>[] = [
        loadOfficialSourceParsed('zet', zetIsCustom, true).then((ok) => {
          if (ok) refreshedLabels.push('ZET');
          else failedLabels.push('ZET');
        }),
        loadOfficialSourceParsed('hzpp', hzppIsCustom, true).then((ok) => {
          if (ok) refreshedLabels.push('HŽPP');
          else failedLabels.push('HŽPP');
        }),
        (async () => {
          try {
            const res = await fetch('/api/gbfs/bajs?refresh=1');
            if (!res.ok) {
              const body = (await res.json().catch(() => null)) as { error?: string } | null;
              throw new Error(body?.error ?? 'Osvježavanje BAJS Zagreb (GBFS) podataka nije uspjelo.');
            }
            const data = (await res.json()) as BajsDataset;
            setBajsDataset(data);
            setBajsError(null);
            refreshedLabels.push('Bajs');
          } catch (err) {
            const msg =
              err instanceof Error
                ? err.message
                : 'Osvježavanje BAJS Zagreb (GBFS) podataka nije uspjelo.';
            setBajsError(msg);
            failedLabels.push('Bajs');
          }
        })(),
        ...customSystemsList
          .filter((sys) => sys.hasData || (sys.sourceType === 'url' && sys.sourceUrl))
          .map(async (sys) => {
            try {
              if (sys.sourceType === 'url' && sys.sourceUrl) {
                const res = await fetch(`/api/gtfs/custom/${encodeURIComponent(sys.id)}/fetch`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ url: sys.sourceUrl }),
                });
                if (!res.ok) throw new Error('fetch-failed');
              }
              const parsed = await loadCustomSystemParsed(sys);
              if (parsed) {
                refreshedLabels.push(sys.name);
              } else {
                failedLabels.push(sys.name);
              }
            } catch {
              failedLabels.push(sys.name);
            }
          }),
      ];

      await Promise.allSettled(tasks);

      // Osvježi metapodatke i vremenske oznake svih GTFS/GBFS izvora nakon dohvaćanja
      try {
        const postRes = await fetch('/api/settings/gtfs-sources');
        if (postRes.ok) {
          const postData = (await postRes.json()) as GtfsSettingsPayload;
          gtfsSettingsRef.current = postData;
          setGtfsSettings(postData);
          rebuildDataset(postData.customSystems);
        } else {
          rebuildDataset(customSystemsList);
        }
      } catch {
        rebuildDataset(customSystemsList);
      }

      if (useGoogleTrafficRef.current && googleMapsConfiguredRef.current && clientGoogleKeyRef.current) {
        setGoogleTrafficError(null);
        setGoogleTrafficStale(false);
        setTrafficRequestId((n) => n + 1);
        refreshedLabels.push('Google promet');
      }

      const nowIso = new Date().toISOString();
      setLastDataRefreshAt(nowIso);

      if (failedLabels.length === 0) {
        setSettingsNotice(
          refreshedLabels.length > 0
            ? `Svi izvori su ažurirani (${refreshedLabels.join(', ')}).`
            : 'Nema aktivnih izvora za ažuriranje.'
        );
      } else {
        setSettingsError(
          `Djelomično ažuriranje. Neuspjelo: ${failedLabels.join(', ')}.` +
            (refreshedLabels.length > 0 ? ` Ažurirano: ${refreshedLabels.join(', ')}.` : '')
        );
      }
    } catch {
      setSettingsError('Ažuriranje svih izvora podataka nije uspjelo.');
    } finally {
      setBajsLoading(false);
      setRefreshingAllSources(false);
    }
  }, [loadCustomSystemParsed, loadOfficialSourceParsed, rebuildDataset]);

  const startupRanRef = useRef(false);
  useEffect(() => {
    if (startupRanRef.current) return;
    startupRanRef.current = true;
    if (initialPrefs.autoRefreshOnStartup) {
      void handleRefreshAllSources();
      return;
    }

    void refreshGtfsSettings(true);
    let active = true;
    setBajsLoading(true);
    fetch('/api/gbfs/bajs')
      .then(async (r) => {
        if (!r.ok) {
          const body = (await r.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? 'Dohvat BAJS Zagreb (GBFS) podataka nije uspio.');
        }
        return r.json() as Promise<BajsDataset>;
      })
      .then((data) => {
        if (!active) return;
        setBajsDataset(data);
        setBajsError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setBajsError(
          err instanceof Error ? err.message : 'Dohvat BAJS Zagreb (GBFS) podataka nije uspio.'
        );
      })
      .finally(() => {
        if (active) setBajsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [handleRefreshAllSources, initialPrefs.autoRefreshOnStartup, refreshGtfsSettings]);

  // Praćenje događaja prekoračenja kvote Google Maps Platforme
  useEffect(() => {
    const handler = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handler);
    return () => window.removeEventListener('gmp-quota-exceeded', handler);
  }, []);

  // Sinkronizacija tamnog načina s tamnom OpenStreetMap podlogom
  useEffect(() => {
    document.documentElement.classList.toggle('dark', basemap === 'dark');
  }, [basemap]);

  // Spremanje korisničkih postavki prikaza (nikad API ključeve)
  useEffect(() => {
    try {
      const toSave: SavedPrefs = {
        opacity,
        visualization,
        basemap: basemap === 'dark' ? 'dark' : 'light',
        autoRefreshOnStartup,
        lastDataRefreshAt,
      };
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(toSave));
    } catch {
      // Zanemari ako je localStorage nedostupan
    }
  }, [opacity, visualization, basemap, autoRefreshOnStartup, lastDataRefreshAt]);

  // Označi postojeću Google prometnu matricu zastarjelom pri promjeni ključnih parametara
  const invalidateTraffic = useCallback(() => {
    setTrafficAnchors((prev) => (prev.length > 0 ? [] : prev));
    setGoogleTrafficError(null);
    if (useGoogleTraffic) {
      setGoogleTrafficStale(true);
    }
  }, [useGoogleTraffic]);

  const [logModalOpen, setLogModalOpen] = useState(false);
  const lastInspectedRef = useRef<{ lat: number; lng: number; label: string } | null>(null);

  const buildCurrentSelectedLines = useCallback(
    (routesByMode: SelectedRoutesByMode): string[] => {
      const out: string[] = [];
      for (const [modeKey, lines] of Object.entries(routesByMode)) {
        if (!Array.isArray(lines)) continue;
        const label = formatActiveModesLabel([modeKey as TransportMode], false, customSystems);
        for (const shortName of lines) {
          const clean = shortName.trim();
          if (clean) out.push(`${label} ${clean}`);
        }
      }
      return out;
    },
    [customSystems]
  );

  const postSearchLog = useCallback((payload: SearchLogRecordPayload) => {
    void fetch('/api/logs/record', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {
      // Ne ometaj rad aplikacije ako zapisivanje dnevnika trenutno nije dostupno
    });
  }, []);

  const handleSelectOrigin = useCallback(
    (loc: NamedLocation) => {
      setOrigin(loc);
      setRecenterSeq((n) => n + 1);
      setIsPickingOrigin(false);
      invalidateTraffic();
      lastInspectedRef.current = null;
      postSearchLog({
        eventType: 'origin_search',
        originLabel: loc.label,
        originLat: loc.lat,
        originLng: loc.lng,
        destinationLabel: null,
        destinationLat: null,
        destinationLng: null,
        modes,
        selectedModeLabel: formatActiveModesLabel(
          modes,
          useBajsForTransit && modes.includes('bajs'),
          customSystems
        ),
        selectedLines: buildCurrentSelectedLines(selectedRoutesByMode),
        useBajsForTransit,
        travelMinutes: null,
      });
    },
    [
      buildCurrentSelectedLines,
      customSystems,
      invalidateTraffic,
      modes,
      postSearchLog,
      selectedRoutesByMode,
      useBajsForTransit,
    ]
  );

  const handlePickOrigin = useCallback(
    (lat: number, lng: number, recenter = false) => {
      const nextOrigin = {
        lat: Number(lat.toFixed(5)),
        lng: Number(lng.toFixed(5)),
        label: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        subtitle: 'Odabrano na karti',
      };
      setOrigin(nextOrigin);
      if (recenter) setRecenterSeq((n) => n + 1);
      setIsPickingOrigin(false);
      invalidateTraffic();
      lastInspectedRef.current = null;
      postSearchLog({
        eventType: 'origin_pick',
        originLabel: nextOrigin.label,
        originLat: nextOrigin.lat,
        originLng: nextOrigin.lng,
        destinationLabel: null,
        destinationLat: null,
        destinationLng: null,
        modes,
        selectedModeLabel: formatActiveModesLabel(
          modes,
          useBajsForTransit && modes.includes('bajs'),
          customSystems
        ),
        selectedLines: buildCurrentSelectedLines(selectedRoutesByMode),
        useBajsForTransit,
        travelMinutes: null,
      });
    },
    [
      buildCurrentSelectedLines,
      customSystems,
      invalidateTraffic,
      modes,
      postSearchLog,
      selectedRoutesByMode,
      useBajsForTransit,
    ]
  );

  const handleInspectDestination = useCallback(
    (estimate: PointEstimate) => {
      const destLabel = `${estimate.lat.toFixed(4)}, ${estimate.lng.toFixed(4)}`;
      lastInspectedRef.current = { lat: estimate.lat, lng: estimate.lng, label: destLabel };
      const bestBreakdown = estimate.breakdowns?.[0] ?? null;
      const routeLines = extractSelectedRoutesByModeFromBreakdown(bestBreakdown) ?? {};
      const selectedLines = buildCurrentSelectedLines(routeLines);
      const usedModes =
        Object.keys(routeLines).length > 0
          ? (Object.keys(routeLines) as TransportMode[])
          : [estimate.bestMode];
      postSearchLog({
        eventType: 'route_inspect',
        originLabel: origin.label,
        originLat: origin.lat,
        originLng: origin.lng,
        destinationLabel: destLabel,
        destinationLat: estimate.lat,
        destinationLng: estimate.lng,
        modes: usedModes,
        selectedModeLabel:
          bestBreakdown?.modeBreakdown ??
          formatActiveModesLabel(usedModes, Boolean(bestBreakdown?.bajsUsed), customSystems),
        selectedLines,
        useBajsForTransit,
        travelMinutes: estimate.bestMinutes,
      });
    },
    [buildCurrentSelectedLines, customSystems, origin.label, origin.lat, origin.lng, postSearchLog, useBajsForTransit]
  );

  const handleToggleMode = useCallback((mode: TransportMode) => {
    setModes((prev) => (prev.includes(mode) ? prev.filter((m) => m !== mode) : [...prev, mode]));
  }, []);

  const handleToggleRoute = useCallback((mode: TransitMode, shortName: string) => {
    const key = shortName.trim();
    if (!key) return;
    setSelectedRoutesByMode((prev) => {
      const current = prev[mode] ?? [];
      const nextList = current.includes(key)
        ? current.filter((item) => item !== key)
        : [...current, key];
      return { ...prev, [mode]: nextList };
    });
  }, []);

  const handleClearRoutesForMode = useCallback((mode?: TransitMode) => {
    if (!mode) {
      setSelectedRoutesByMode({});
      return;
    }
    setSelectedRoutesByMode((prev) => {
      if (!prev[mode] || prev[mode]!.length === 0) return prev;
      return { ...prev, [mode]: [] };
    });
  }, []);

  const handleChangeBasemap = useCallback(
    (next: BasemapStyle) => {
      if (next === 'google' && !clientGoogleKey) {
        setGoogleTrafficError(
          'Google Maps ključ nije dostupan u pregledniku. Ponovno pokrenite aplikaciju nakon postavljanja tajne.'
        );
        return;
      }
      setBasemap(next);
      setSelectedBreakdownKey(null);
      // Ako korisnik napušta Google kartu, ugasi Google kalibraciju radi sukladnosti s uvjetima korištenja
      if (next !== 'google' && useGoogleTraffic) {
        setUseGoogleTraffic(false);
        setTrafficAnchors([]);
        setGoogleTrafficStale(false);
      }
    },
    [clientGoogleKey, useGoogleTraffic]
  );

  const pruneCustomMode = useCallback((systemId: string) => {
    const modeKey = toCustomTransitMode(systemId);
    setModes((prev) => (prev.includes(modeKey) ? prev.filter((m) => m !== modeKey) : prev));
    setSelectedRoutesByMode((prev) => {
      if (!(modeKey in prev)) return prev;
      const next = { ...prev };
      delete next[modeKey];
      return next;
    });
  }, []);

  const handleSaveSourceUrl = useCallback(
    async (key: 'zet' | 'hzpp', url: string): Promise<{ ok: boolean; error?: string }> => {
      setSettingsBusyKey(`source:${key}`);
      setSettingsError(null);
      setSettingsNotice(null);
      try {
        const res = await fetch(`/api/settings/gtfs-sources/${key}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url }),
        });
        const body = (await res.json().catch(() => null)) as {
          error?: string;
          settings?: GtfsSettingsPayload;
        } | null;
        if (!res.ok || !body?.settings) {
          const msg = body?.error ?? 'Spremanje i dohvat GTFS linka nije uspjelo.';
          setSettingsError(msg);
          return { ok: false, error: msg };
        }
        gtfsSettingsRef.current = body.settings;
        setGtfsSettings(body.settings);
        const loaded = await loadOfficialSourceParsed(key, true);
        if (loaded) rebuildDataset(body.settings.customSystems);
        setSettingsNotice(
          `Link za ${key.toUpperCase()} je spremljen i podaci su osvježeni.`
        );
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Greška pri komunikaciji s poslužiteljem.';
        setSettingsError(msg);
        return { ok: false, error: msg };
      } finally {
        setSettingsBusyKey(null);
      }
    },
    [loadOfficialSourceParsed, rebuildDataset]
  );

  const handleResetSourceUrl = useCallback(
    async (key: 'zet' | 'hzpp'): Promise<{ ok: boolean; error?: string }> => {
      setSettingsBusyKey(`source:${key}`);
      setSettingsError(null);
      setSettingsNotice(null);
      try {
        const res = await fetch(`/api/settings/gtfs-sources/${key}`, { method: 'DELETE' });
        const body = (await res.json().catch(() => null)) as {
          error?: string;
          settings?: GtfsSettingsPayload;
        } | null;
        if (!res.ok || !body?.settings) {
          const msg = body?.error ?? 'Vraćanje zadanog linka nije uspjelo.';
          setSettingsError(msg);
          return { ok: false, error: msg };
        }
        gtfsSettingsRef.current = body.settings;
        setGtfsSettings(body.settings);
        delete remoteCacheRef.current[key];
        remoteSlotsRef.current = { ...remoteSlotsRef.current, [key]: 'default' };
        if (key === 'zet') {
          await loadOfficialSourceParsed('zet', false);
        }
        rebuildDataset(body.settings.customSystems);
        setSettingsNotice(`Vraćen je zadani službeni link za ${key.toUpperCase()}.`);
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Greška pri komunikaciji s poslužiteljem.';
        setSettingsError(msg);
        return { ok: false, error: msg };
      } finally {
        setSettingsBusyKey(null);
      }
    },
    [loadOfficialSourceParsed, rebuildDataset]
  );

  const updateCustomSystemsList = useCallback((nextList: CustomGtfsSystemMeta[]) => {
    setGtfsSettings((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, customSystems: nextList };
      gtfsSettingsRef.current = updated;
      return updated;
    });
  }, []);

  const uploadZipToCustomId = useCallback(
    async (id: string, file: File): Promise<{ ok: boolean; system?: CustomGtfsSystemMeta; customSystems?: CustomGtfsSystemMeta[]; error?: string }> => {
      try {
        const buf = await file.arrayBuffer();
        if (!buf || buf.byteLength === 0) {
          return { ok: false, error: 'Odabrana datoteka je prazna.' };
        }
        const res = await fetch(`/api/gtfs/custom/${encodeURIComponent(id)}/upload`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/zip',
            'X-File-Name': encodeURIComponent(file.name),
          },
          body: buf,
        });
        const body = (await res.json().catch(() => null)) as {
          error?: string;
          system?: CustomGtfsSystemMeta;
          customSystems?: CustomGtfsSystemMeta[];
        } | null;
        if (!res.ok || !body?.system || !body.customSystems) {
          if (res.status === 413) {
            return { ok: false, error: 'GTFS ZIP arhiva premašuje dopušteno ograničenje od 60 MB.' };
          }
          return { ok: false, error: body?.error ?? 'Učitavanje GTFS ZIP datoteke nije uspjelo.' };
        }
        return { ok: true, system: body.system, customSystems: body.customSystems };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Čitanje ili slanje GTFS ZIP datoteke nije uspjelo.',
        };
      }
    },
    []
  );

  const fetchUrlForCustomId = useCallback(
    async (id: string, url: string): Promise<{ ok: boolean; system?: CustomGtfsSystemMeta; customSystems?: CustomGtfsSystemMeta[]; error?: string }> => {
      const res = await fetch(`/api/gtfs/custom/${encodeURIComponent(id)}/fetch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const body = (await res.json().catch(() => null)) as {
        error?: string;
        system?: CustomGtfsSystemMeta;
        customSystems?: CustomGtfsSystemMeta[];
      } | null;
      if (!res.ok || !body?.system || !body.customSystems) {
        return { ok: false, error: body?.error ?? 'Dohvat GTFS arhive s linka nije uspio.' };
      }
      return { ok: true, system: body.system, customSystems: body.customSystems };
    },
    []
  );

  const handleCreateCustomSystem = useCallback(
    async (
      name: string,
      color: string,
      initialAttach: InitialAttachPayload
    ): Promise<{ ok: boolean; error?: string }> => {
      setSettingsBusyKey('create-custom');
      setSettingsError(null);
      setSettingsNotice(null);
      try {
        const res = await fetch('/api/gtfs/custom', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, color }),
        });
        const body = (await res.json().catch(() => null)) as {
          error?: string;
          system?: CustomGtfsSystemMeta;
          customSystems?: CustomGtfsSystemMeta[];
        } | null;
        if (!res.ok || !body?.system || !body.customSystems) {
          const msg = body?.error ?? 'Dodavanje novog sustava nije uspjelo.';
          setSettingsError(msg);
          return { ok: false, error: msg };
        }

        let currentList = body.customSystems;
        let currentSys = body.system;
        updateCustomSystemsList(currentList);

        if (initialAttach.kind === 'zip') {
          const up = await uploadZipToCustomId(currentSys.id, initialAttach.file);
          if (!up.ok || !up.system || !up.customSystems) {
            const msg = `Sustav „${currentSys.name}” je kreiran, ali ZIP nije učitan: ${up.error ?? 'nepoznata greška'}`;
            setSettingsError(msg);
            return { ok: true };
          }
          currentList = up.customSystems;
          currentSys = up.system;
          updateCustomSystemsList(currentList);
          await loadCustomSystemParsed(currentSys);
          rebuildDataset(currentList);
          setSettingsNotice(
            `Sustav „${currentSys.name}” je spremljen (${currentSys.stopCount} stajališta, ${currentSys.routeCount} linija).`
          );
        } else if (initialAttach.kind === 'url') {
          const ft = await fetchUrlForCustomId(currentSys.id, initialAttach.url);
          if (!ft.ok || !ft.system || !ft.customSystems) {
            const msg = `Sustav „${currentSys.name}” je kreiran, ali link nije dohvaćen: ${ft.error ?? 'nepoznata greška'}`;
            setSettingsError(msg);
            return { ok: true };
          }
          currentList = ft.customSystems;
          currentSys = ft.system;
          updateCustomSystemsList(currentList);
          await loadCustomSystemParsed(currentSys);
          rebuildDataset(currentList);
          setSettingsNotice(
            `Sustav „${currentSys.name}” je spremljen (${currentSys.stopCount} stajališta, ${currentSys.routeCount} linija).`
          );
        } else {
          setSettingsNotice(
            `Sustav „${currentSys.name}” je dodan (zasivljen dok ne pridružite GTFS zapis).`
          );
        }
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Greška pri komunikaciji s poslužiteljem.';
        setSettingsError(msg);
        return { ok: false, error: msg };
      } finally {
        setSettingsBusyKey(null);
      }
    },
    [
      fetchUrlForCustomId,
      loadCustomSystemParsed,
      rebuildDataset,
      updateCustomSystemsList,
      uploadZipToCustomId,
    ]
  );

  const handleUpdateCustomSystem = useCallback(
    async (id: string, name: string, color: string): Promise<{ ok: boolean; error?: string }> => {
      setSettingsBusyKey(`custom:${id}`);
      setSettingsError(null);
      setSettingsNotice(null);
      try {
        const res = await fetch(`/api/gtfs/custom/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, color }),
        });
        const body = (await res.json().catch(() => null)) as {
          error?: string;
          system?: CustomGtfsSystemMeta;
          customSystems?: CustomGtfsSystemMeta[];
        } | null;
        if (!res.ok || !body?.system || !body.customSystems) {
          const msg = body?.error ?? 'Ažuriranje sustava nije uspjelo.';
          setSettingsError(msg);
          return { ok: false, error: msg };
        }
        updateCustomSystemsList(body.customSystems);
        rebuildDataset(body.customSystems);
        setSettingsNotice(`Postavke sustava „${body.system.name}” su ažurirane.`);
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Greška pri komunikaciji s poslužiteljem.';
        setSettingsError(msg);
        return { ok: false, error: msg };
      } finally {
        setSettingsBusyKey(null);
      }
    },
    [rebuildDataset, updateCustomSystemsList]
  );

  const handleUploadCustomZip = useCallback(
    async (id: string, file: File): Promise<{ ok: boolean; error?: string }> => {
      setSettingsBusyKey(`custom:${id}`);
      setSettingsError(null);
      setSettingsNotice(null);
      try {
        const up = await uploadZipToCustomId(id, file);
        if (!up.ok || !up.system || !up.customSystems) {
          const msg = up.error ?? 'Učitavanje GTFS ZIP datoteke nije uspjelo.';
          setSettingsError(msg);
          return { ok: false, error: msg };
        }
        updateCustomSystemsList(up.customSystems);
        await loadCustomSystemParsed(up.system);
        rebuildDataset(up.customSystems);
        setSettingsNotice(
          `GTFS za „${up.system.name}” je spremljen (${up.system.stopCount} stajališta, ${up.system.routeCount} linija).`
        );
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Greška pri učitavanju ZIP datoteke.';
        setSettingsError(msg);
        return { ok: false, error: msg };
      } finally {
        setSettingsBusyKey(null);
      }
    },
    [loadCustomSystemParsed, rebuildDataset, updateCustomSystemsList, uploadZipToCustomId]
  );

  const handleFetchCustomUrl = useCallback(
    async (id: string, url: string): Promise<{ ok: boolean; error?: string }> => {
      setSettingsBusyKey(`custom:${id}`);
      setSettingsError(null);
      setSettingsNotice(null);
      try {
        const ft = await fetchUrlForCustomId(id, url);
        if (!ft.ok || !ft.system || !ft.customSystems) {
          const msg = ft.error ?? 'Dohvat GTFS linka nije uspio.';
          setSettingsError(msg);
          return { ok: false, error: msg };
        }
        updateCustomSystemsList(ft.customSystems);
        await loadCustomSystemParsed(ft.system);
        rebuildDataset(ft.customSystems);
        setSettingsNotice(
          `GTFS za „${ft.system.name}” je preuzet (${ft.system.stopCount} stajališta, ${ft.system.routeCount} linija).`
        );
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Greška pri dohvatu GTFS linka.';
        setSettingsError(msg);
        return { ok: false, error: msg };
      } finally {
        setSettingsBusyKey(null);
      }
    },
    [fetchUrlForCustomId, loadCustomSystemParsed, rebuildDataset, updateCustomSystemsList]
  );

  const handleDetachCustomData = useCallback(
    async (id: string): Promise<{ ok: boolean; error?: string }> => {
      setSettingsBusyKey(`custom:${id}`);
      setSettingsError(null);
      setSettingsNotice(null);
      try {
        const res = await fetch(`/api/gtfs/custom/${encodeURIComponent(id)}/data`, {
          method: 'DELETE',
        });
        const body = (await res.json().catch(() => null)) as {
          error?: string;
          system?: CustomGtfsSystemMeta;
          customSystems?: CustomGtfsSystemMeta[];
        } | null;
        if (!res.ok || !body?.system || !body.customSystems) {
          const msg = body?.error ?? 'Uklanjanje GTFS zapisa nije uspjelo.';
          setSettingsError(msg);
          return { ok: false, error: msg };
        }
        customDatasetsRef.current.delete(id);
        pruneCustomMode(id);
        updateCustomSystemsList(body.customSystems);
        rebuildDataset(body.customSystems);
        setSettingsNotice(
          `GTFS zapis je uklonjen iz sustava „${body.system.name}”. Sustav ostaje zasivljen u izborniku.`
        );
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Greška pri komunikaciji s poslužiteljem.';
        setSettingsError(msg);
        return { ok: false, error: msg };
      } finally {
        setSettingsBusyKey(null);
      }
    },
    [pruneCustomMode, rebuildDataset, updateCustomSystemsList]
  );

  const handleDeleteCustomSystem = useCallback(
    async (id: string): Promise<{ ok: boolean; error?: string }> => {
      setSettingsBusyKey(`custom:${id}`);
      setSettingsError(null);
      setSettingsNotice(null);
      try {
        const res = await fetch(`/api/gtfs/custom/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
        const body = (await res.json().catch(() => null)) as {
          error?: string;
          customSystems?: CustomGtfsSystemMeta[];
        } | null;
        if (!res.ok || !body?.customSystems) {
          const msg = body?.error ?? 'Brisanje sustava nije uspjelo.';
          setSettingsError(msg);
          return { ok: false, error: msg };
        }
        customDatasetsRef.current.delete(id);
        pruneCustomMode(id);
        updateCustomSystemsList(body.customSystems);
        rebuildDataset(body.customSystems);
        setSettingsNotice('Vlastiti sustav je trajno obrisan.');
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Greška pri komunikaciji s poslužiteljem.';
        setSettingsError(msg);
        return { ok: false, error: msg };
      } finally {
        setSettingsBusyKey(null);
      }
    },
    [pruneCustomMode, rebuildDataset, updateCustomSystemsList]
  );

  const handleRefreshBajs = useCallback(async () => {
    setBajsLoading(true);
    setBajsError(null);
    try {
      const res = await fetch('/api/gbfs/bajs?refresh=1');
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? 'Osvježavanje BAJS Zagreb (GBFS) podataka nije uspjelo.');
      }
      const data = (await res.json()) as BajsDataset;
      setBajsDataset(data);
    } catch (err) {
      setBajsError(
        err instanceof Error ? err.message : 'Osvježavanje BAJS Zagreb (GBFS) podataka nije uspjelo.'
      );
    } finally {
      setBajsLoading(false);
    }
  }, []);

  const handleSaveGbfsUrl = useCallback(
    async (url: string): Promise<{ ok: boolean; error?: string }> => {
      setSettingsBusyKey('source:gbfs');
      setSettingsError(null);
      setSettingsNotice(null);
      setBajsLoading(true);
      setBajsError(null);
      try {
        const res = await fetch('/api/settings/gbfs-source', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url }),
        });
        const body = (await res.json().catch(() => null)) as {
          error?: string;
          settings?: GtfsSettingsPayload;
          dataset?: BajsDataset;
        } | null;
        if (!res.ok || !body?.settings) {
          const msg = body?.error ?? 'Spremanje i dohvat GBFS linka nije uspjelo.';
          setSettingsError(msg);
          setBajsError(msg);
          return { ok: false, error: msg };
        }
        gtfsSettingsRef.current = body.settings;
        setGtfsSettings(body.settings);
        if (body.dataset) {
          setBajsDataset(body.dataset);
        }
        setSettingsNotice('GBFS link je spremljen i podaci sustava su osvježeni.');
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Greška pri komunikaciji s poslužiteljem.';
        setSettingsError(msg);
        setBajsError(msg);
        return { ok: false, error: msg };
      } finally {
        setBajsLoading(false);
        setSettingsBusyKey(null);
      }
    },
    []
  );

  const handleResetGbfsUrl = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    setSettingsBusyKey('source:gbfs');
    setSettingsError(null);
    setSettingsNotice(null);
    try {
      const res = await fetch('/api/settings/gbfs-source', { method: 'DELETE' });
      const body = (await res.json().catch(() => null)) as {
        error?: string;
        settings?: GtfsSettingsPayload;
      } | null;
      if (!res.ok || !body?.settings) {
        const msg = body?.error ?? 'Vraćanje zadanog GBFS linka nije uspjelo.';
        setSettingsError(msg);
        return { ok: false, error: msg };
      }
      gtfsSettingsRef.current = body.settings;
      setGtfsSettings(body.settings);
      await handleRefreshBajs();
      setSettingsNotice('Vraćen je zadani službeni GBFS link za BAJS Zagreb.');
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Greška pri komunikaciji s poslužiteljem.';
      setSettingsError(msg);
      return { ok: false, error: msg };
    } finally {
      setSettingsBusyKey(null);
    }
  }, [handleRefreshBajs]);

  const handleRefreshGoogleTraffic = useCallback(() => {
    if (!clientGoogleKey) {
      setGoogleTrafficError('Google Maps API ključ nije dostupan u klijentskom okruženju.');
      return;
    }
    setUseGoogleTraffic(true);
    setGoogleTrafficError(null);
    setGoogleTrafficStale(false);
    setBasemap('google');
    setModes((prev) => (prev.includes('car') ? prev : [...prev, 'car']));
    setTrafficRequestId((n) => n + 1);
  }, [clientGoogleKey]);

  const handleToggleGoogleTraffic = useCallback(
    (enabled: boolean) => {
      if (!enabled) {
        setUseGoogleTraffic(false);
        setTrafficAnchors([]);
        setGoogleTrafficStale(false);
        setGoogleTrafficError(null);
        return;
      }
      handleRefreshGoogleTraffic();
    },
    [handleRefreshGoogleTraffic]
  );

  const departureMinutes = useMemo(() => parseTimeToMinutes(departureTime), [departureTime]);

  const handleApplyRoutingConfig = useCallback((next: RoutingConfig) => {
    const normalized = normalizeRoutingConfig(next);
    setRoutingConfig(normalized);
    setMaxTransfers(normalized.maxTransfers);
    try {
      window.localStorage.setItem(ROUTING_CONFIG_KEY, JSON.stringify(normalized));
    } catch {
      // Ignoriraj grešku memorije preglednika
    }
  }, []);

  const handleChangeMaxTransfers = useCallback((next: number) => {
    setMaxTransfers(next);
    setRoutingConfig((prev) => {
      const updated = normalizeRoutingConfig({ ...prev, maxTransfers: next });
      try {
        window.localStorage.setItem(ROUTING_CONFIG_KEY, JSON.stringify(updated));
      } catch {
        // Ignoriraj grešku memorije preglednika
      }
      return updated;
    });
  }, []);

  const handleChangeTimeWindowPreset = useCallback(
    (preset: TimeWindowPreset) => {
      setTimeWindowPreset(preset);
      if (preset === 'morning_peak' || preset === 'afternoon_peak') {
        setDepartureTime(TIME_WINDOW_PRESETS[preset].centerTime);
      }
      invalidateTraffic();
    },
    [invalidateTraffic]
  );

  // Resetiraj fokusirani način putovanja kada se promijene osnovni parametri pretrage
  useEffect(() => {
    setSelectedBreakdownKey(null);
    setFocusedRoutesByMode(null);
  }, [
    modes,
    useBajsForTransit,
    maxTransfers,
    limitDetour,
    maxDetourPercent,
    origin.lat,
    origin.lng,
    selectedRoutesByMode,
    dataset,
    travelSettings,
    routingConfig,
    timeWindowPreset,
  ]);

  const activeTrafficAnchors = useGoogleTraffic ? trafficAnchors : EMPTY_TRAFFIC_ANCHORS;
  const allowTransfers = routingConfig.maxTransfers > 0;
  const maxDetourRatio = limitDetour ? detourPercentToRatio(maxDetourPercent) : null;

  // Glavni izračun prostorne dostupnosti za sve modove odabrane u bočnoj traci (minimizacija T_perc, prikaz T_real)
  const isochroneResult = useMemo(
    () =>
      computeIsochrone({
        origin,
        modes,
        departureMinutes,
        regime,
        maxMinutes,
        visualization,
        dataset,
        trafficAnchors: activeTrafficAnchors,
        selectedRoutesByMode,
        allowTransfers,
        maxTransfers: routingConfig.maxTransfers,
        maxDetourRatio,
        bajsDataset,
        useBajsForTransit,
        bajsRequireBike,
        bajsRequireDock,
        customSystems,
        walkSpeedKmh: routingConfig.walkSpeedKmh,
        bikeSpeedKmh: routingConfig.bikeSpeedKmh,
        distanceWeightMinPerKm: travelSettings.distanceWeightMinPerKm,
        routingConfig,
        timeWindowPreset,
      }),
    [
      origin,
      modes,
      departureMinutes,
      regime,
      maxMinutes,
      visualization,
      dataset,
      activeTrafficAnchors,
      selectedRoutesByMode,
      allowTransfers,
      maxDetourRatio,
      bajsDataset,
      useBajsForTransit,
      bajsRequireBike,
      bajsRequireDock,
      customSystems,
      travelSettings,
      routingConfig,
      timeWindowPreset,
    ]
  );

  // Ako korisnik u usporedbi odabere konkretnu opciju, prikaži dostupnost samo za tu opciju (uključujući točne linije)
  const effectiveBaseBajs = Boolean(isochroneResult.context.useBajsForTransit);
  const focusedFilter = useMemo(
    () =>
      resolveFocusedBreakdownFilter(
        selectedBreakdownKey,
        modes,
        effectiveBaseBajs,
        customSystems,
        focusedRoutesByMode,
        selectedRoutesByMode
      ),
    [
      selectedBreakdownKey,
      modes,
      effectiveBaseBajs,
      customSystems,
      focusedRoutesByMode,
      selectedRoutesByMode,
    ]
  );
  const isFocusedMode = Boolean(focusedFilter?.isSubset);

  const displayIsochroneResult = useMemo(() => {
    if (!focusedFilter || !focusedFilter.isSubset) return isochroneResult;
    return computeIsochrone({
      origin,
      modes: focusedFilter.modes,
      departureMinutes,
      regime,
      maxMinutes,
      visualization,
      dataset,
      trafficAnchors: activeTrafficAnchors,
      selectedRoutesByMode: focusedFilter.selectedRoutesByMode ?? selectedRoutesByMode,
      allowTransfers,
      maxTransfers: routingConfig.maxTransfers,
      maxDetourRatio,
      bajsDataset,
      useBajsForTransit: focusedFilter.useBajsForTransit,
      bajsRequireBike,
      bajsRequireDock,
      customSystems,
      walkSpeedKmh: routingConfig.walkSpeedKmh,
      bikeSpeedKmh: routingConfig.bikeSpeedKmh,
      distanceWeightMinPerKm: travelSettings.distanceWeightMinPerKm,
      routingConfig,
      timeWindowPreset,
    });
  }, [
    focusedFilter,
    isochroneResult,
    origin,
    departureMinutes,
    regime,
    maxMinutes,
    visualization,
    dataset,
    activeTrafficAnchors,
    selectedRoutesByMode,
    allowTransfers,
    maxDetourRatio,
    bajsDataset,
    bajsRequireBike,
    bajsRequireDock,
    customSystems,
    travelSettings,
    routingConfig,
    timeWindowPreset,
  ]);

  const displayedModes = isFocusedMode && focusedFilter ? focusedFilter.modes : modes;
  const activeModeLabel =
    isFocusedMode && focusedFilter
      ? focusedFilter.label
      : formatActiveModesLabel(modes, effectiveBaseBajs, customSystems);
  const handleSelectBreakdownKey = useCallback(
    (key: string | null, breakdown?: ModeBreakdown | null) => {
      setSelectedBreakdownKey(key);
      if (!key) {
        setFocusedRoutesByMode(null);
      } else {
        const extracted = extractSelectedRoutesByModeFromBreakdown(breakdown);
        setFocusedRoutesByMode(extracted);
        if (breakdown) {
          const dest = lastInspectedRef.current;
          const safeExtracted = extracted ?? {};
          const usedModes =
            Object.keys(safeExtracted).length > 0
              ? (Object.keys(safeExtracted) as TransportMode[])
              : [breakdown.mode];
          postSearchLog({
            eventType: 'mode_select',
            originLabel: origin.label,
            originLat: origin.lat,
            originLng: origin.lng,
            destinationLabel: dest?.label ?? null,
            destinationLat: dest?.lat ?? null,
            destinationLng: dest?.lng ?? null,
            modes: usedModes,
            selectedModeLabel:
              breakdown.modeBreakdown ??
              formatActiveModesLabel(usedModes, Boolean(breakdown.bajsUsed), customSystems),
            selectedLines: buildCurrentSelectedLines(safeExtracted),
            useBajsForTransit,
            travelMinutes: breakdown.minutes,
          });
        }
      }
    },
    [buildCurrentSelectedLines, customSystems, origin.label, origin.lat, origin.lng, postSearchLog, useBajsForTransit]
  );
  const handleClearFocusedMode = useCallback(() => {
    setSelectedBreakdownKey(null);
    setFocusedRoutesByMode(null);
  }, []);

  const useGoogleMap = basemap === 'google' && Boolean(clientGoogleKey);

  const sidebarProps = {
    origin,
    isPickingOrigin,
    modes,
    selectedRoutesByMode,
    maxTransfers: routingConfig.maxTransfers,
    limitDetour,
    maxDetourPercent,
    departureTime,
    timeWindowPreset,
    routingConfig,
    regime,
    maxMinutes,
    opacity,
    visualization,
    basemap,
    showTransitNetwork,
    showBajsStations,
    bajsDataset,
    bajsLoading,
    bajsError,
    useBajsForTransit,
    bajsRequireBike,
    bajsRequireDock,
    totalAreaKm2: displayIsochroneResult.totalAreaKm2,
    focusedModeLabel: isFocusedMode && focusedFilter ? focusedFilter.label : null,
    dataset,
    customSystems,
    gtfsSettings,
    settingsLoading,
    settingsError,
    settingsNotice,
    settingsBusyKey,
    googleMapsConfigured,
    useGoogleTraffic,
    googleTrafficLoading,
    googleTrafficError,
    googleTrafficAnchorCount: trafficAnchors.length,
    googleTrafficStale,
    onSelectOrigin: handleSelectOrigin,
    onTogglePickOrigin: () => setIsPickingOrigin((prev) => !prev),
    onToggleMode: handleToggleMode,
    onToggleRoute: handleToggleRoute,
    onClearRoutesForMode: handleClearRoutesForMode,
    onChangeMaxTransfers: handleChangeMaxTransfers,
    onChangeRoutingConfig: handleApplyRoutingConfig,
    onChangeTimeWindowPreset: handleChangeTimeWindowPreset,
    onToggleLimitDetour: setLimitDetour,
    onChangeMaxDetourPercent: setMaxDetourPercent,
    onClearFocusedMode: handleClearFocusedMode,
    onToggleUseBajsForTransit: setUseBajsForTransit,
    onToggleBajsRequireBike: setBajsRequireBike,
    onToggleBajsRequireDock: setBajsRequireDock,
    onToggleBajsStations: setShowBajsStations,
    onRefreshBajs: handleRefreshBajs,
    onSaveGbfsUrl: handleSaveGbfsUrl,
    onResetGbfsUrl: handleResetGbfsUrl,
    onChangeDepartureTime: (val: string) => {
      setTimeWindowPreset('custom');
      setDepartureTime(val);
      invalidateTraffic();
    },
    onChangeRegime: (val: DayRegime) => {
      setRegime(val);
      invalidateTraffic();
    },
    onChangeMaxMinutes: (val: number) => {
      setMaxMinutes(val);
      invalidateTraffic();
    },
    onChangeOpacity: setOpacity,
    onChangeVisualization: setVisualization,
    onChangeBasemap: handleChangeBasemap,
    onToggleTransitNetwork: setShowTransitNetwork,
    onRefreshGtfsSettings: () => {
      void refreshGtfsSettings(true);
    },
    onSaveSourceUrl: handleSaveSourceUrl,
    onResetSourceUrl: handleResetSourceUrl,
    onCreateCustomSystem: handleCreateCustomSystem,
    onUpdateCustomSystem: handleUpdateCustomSystem,
    onUploadCustomZip: handleUploadCustomZip,
    onFetchCustomUrl: handleFetchCustomUrl,
    onDetachCustomData: handleDetachCustomData,
    onDeleteCustomSystem: handleDeleteCustomSystem,
    onToggleGoogleTraffic: handleToggleGoogleTraffic,
    onRefreshGoogleTraffic: handleRefreshGoogleTraffic,
    autoRefreshOnStartup,
    lastDataRefreshAt,
    refreshingAllSources,
    onToggleAutoRefreshOnStartup: setAutoRefreshOnStartup,
    onRefreshAllSources: () => {
      void handleRefreshAllSources();
    },
    onOpenLogs: () => setLogModalOpen(true),
  };

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-slate-100 dark:bg-slate-950">
      {quotaExceeded && <QuotaBanner onDismiss={() => setQuotaExceeded(false)} />}

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Desktop sklopiva bočna traka (montirana samo na desktopu radi jedinstvenih DOM ID-ova) */}
        {isDesktop && (
          <div
            className={`h-full w-[348px] shrink-0 border-r border-slate-200 dark:border-slate-800 ${
              sidebarHidden ? 'hidden' : 'block'
            }`}
            data-testid="desktop-sidebar-container"
            aria-hidden={sidebarHidden || undefined}
          >
            <Sidebar
              {...sidebarProps}
              onCollapseDesktop={() => setSidebarHidden(true)}
            />
          </div>
        )}

        {/* Mobilna klizna bočna traka (montirana samo kad je otvorena na užem ekranu) */}
        {!isDesktop && mobileDrawerOpen && (
          <div className="fixed inset-0 z-[1000] flex">
            <div className="h-full w-[min(348px,88vw)] border-r border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
              <Sidebar {...sidebarProps} onCloseMobile={() => setMobileDrawerOpen(false)} />
            </div>
            <button
              type="button"
              aria-label="Zatvori pozadinu izbornika"
              onClick={() => setMobileDrawerOpen(false)}
              className="flex-1 bg-slate-950/40"
            />
          </div>
        )}

        {/* Glavna površina karte */}
        <main
          className="relative h-full min-w-0 flex-1"
          data-testid="map-stage"
          data-origin={`${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}`}
          data-modes={modes.join(',')}
          data-display-modes={displayedModes.join(',')}
          data-display-area={displayIsochroneResult.totalAreaKm2.toFixed(1)}
          data-max-minutes={String(maxMinutes)}
          data-max-transfers={String(routingConfig.maxTransfers)}
          data-detour-limit={maxDetourRatio !== null ? String(maxDetourRatio) : 'none'}
          data-detour-percent={limitDetour ? String(maxDetourPercent) : 'all'}
          data-visualization={visualization}
          data-basemap={basemap}
          data-feature-count={String(displayIsochroneResult.featureCount)}
          data-bajs-transit={useBajsForTransit ? 'true' : 'false'}
          data-walk-speed={String(routingConfig.walkSpeedKmh)}
          data-bike-speed={String(routingConfig.bikeSpeedKmh)}
          data-distance-weight={String(travelSettings.distanceWeightMinPerKm)}
          data-time-window={timeWindowPreset}
        >
          {/* Desktop gumb za ponovni prikaz skrivenog glavnog izbornika */}
          {sidebarHidden && (
            <div className="pointer-events-none absolute top-3 left-3 z-[800] hidden lg:flex">
              <button
                type="button"
                onClick={() => setSidebarHidden(false)}
                aria-label="Prikaži glavni izbornik"
                title="Prikaži glavni izbornik"
                data-testid="expand-sidebar-button"
                className="pointer-events-auto inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white/95 px-3 text-xs font-semibold text-slate-900 shadow-sm backdrop-blur-[2px] transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-[#0B57D0] dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-100 dark:hover:bg-slate-800"
              >
                <PanelLeftOpen className="h-4 w-4 shrink-0 text-[#0B57D0] dark:text-blue-400" />
                <span>Izbornik</span>
              </button>
            </div>
          )}

          {/* Kompaktna mobilna gornja traka (56px, < 7% visine 844px) */}
          <div className="pointer-events-none absolute top-3 right-14 left-3 z-[800] flex items-center lg:hidden">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-expanded={mobileDrawerOpen}
              aria-label="Otvori postavke dostupnosti"
              className="pointer-events-auto flex h-11 max-w-full items-center gap-2.5 rounded-lg border border-slate-200 bg-white/95 px-3 text-left text-slate-900 shadow-sm backdrop-blur-[2px] dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-100"
            >
              <SlidersHorizontal className="h-4 w-4 shrink-0 text-[#0B57D0] dark:text-blue-400" />
              <span className="truncate text-xs font-semibold">{origin.label}</span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                ·
              </span>
              <span className="shrink-0 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                {formatAreaHr(displayIsochroneResult.totalAreaKm2)}
              </span>
            </button>
          </div>

          {/* Karta: Leaflet (OpenStreetMap svijetla / tamna) ili Google Maps */}
          {useGoogleMap ? (
            <APIProvider apiKey={clientGoogleKey} language="hr" region="HR">
              <GoogleMapView
                origin={origin}
                recenterSeq={recenterSeq}
                result={displayIsochroneResult}
                inspectContext={isochroneResult.context}
                selectedBreakdownKey={selectedBreakdownKey}
                onSelectBreakdownKey={handleSelectBreakdownKey}
                detailDrawerOpen={detailDrawerOpen}
                onDetailDrawerOpenChange={setDetailDrawerOpen}
                opacity={opacity}
                maxMinutes={maxMinutes}
                departureMinutes={departureMinutes}
                regime={regime}
                visualization={visualization}
                showTransitNetwork={showTransitNetwork}
                showBajsStations={showBajsStations}
                bajsDataset={bajsDataset}
                dataset={dataset}
                customSystems={customSystems}
                selectedRoutesByMode={selectedRoutesByMode}
                isPickingOrigin={isPickingOrigin}
                trafficRequestId={trafficRequestId}
                onPickOrigin={handlePickOrigin}
                onInspectDestination={handleInspectDestination}
                onTrafficStart={() => {
                  setGoogleTrafficLoading(true);
                  setGoogleTrafficError(null);
                }}
                onTrafficSuccess={(anchors) => {
                  setTrafficAnchors(anchors);
                  setGoogleTrafficLoading(false);
                  setGoogleTrafficStale(false);
                  setGoogleTrafficError(null);
                }}
                onTrafficError={(msg) => {
                  setGoogleTrafficLoading(false);
                  setGoogleTrafficError(msg);
                }}
              />
            </APIProvider>
          ) : (
            <LeafletMapView
              origin={origin}
              recenterSeq={recenterSeq}
              basemap={basemap === 'dark' ? 'dark' : 'light'}
              result={displayIsochroneResult}
              inspectContext={isochroneResult.context}
              selectedBreakdownKey={selectedBreakdownKey}
              onSelectBreakdownKey={handleSelectBreakdownKey}
              detailDrawerOpen={detailDrawerOpen}
              onDetailDrawerOpenChange={setDetailDrawerOpen}
              opacity={opacity}
              maxMinutes={maxMinutes}
              visualization={visualization}
              showTransitNetwork={showTransitNetwork}
              showBajsStations={showBajsStations}
              bajsDataset={bajsDataset}
              dataset={dataset}
              customSystems={customSystems}
              selectedRoutesByMode={selectedRoutesByMode}
              isPickingOrigin={isPickingOrigin}
              onPickOrigin={handlePickOrigin}
              onInspectDestination={handleInspectDestination}
            />
          )}

          {/* Kratka uputa kada je aktivan odabir polazišta na karti */}
          {isPickingOrigin && (
            <div
              role="status"
              className="pointer-events-none absolute top-4 left-1/2 z-[800] -translate-x-1/2 rounded-md border border-[#0B57D0] bg-[#0B57D0] px-3.5 py-2 text-xs font-semibold whitespace-nowrap text-white shadow-sm"
            >
              Kliknite bilo gdje na kartu za novo polazište
            </div>
          )}

          {/* Pomična i sklopiva legenda s prikazom površine po zonama */}
          <Legend
            maxMinutes={maxMinutes}
            opacity={opacity}
            activeModeLabel={activeModeLabel}
            bandStats={displayIsochroneResult.bandStats}
            totalAreaKm2={displayIsochroneResult.totalAreaKm2}
            isFocusedMode={isFocusedMode}
            offsetForRightDrawer={detailDrawerOpen}
            onResetFocus={handleClearFocusedMode}
          />
        </main>
      </div>

      <SearchLogModal open={logModalOpen} onClose={() => setLogModalOpen(false)} />
    </div>
  );
}
