import {
  AlertCircle,
  BarChart3,
  Bike,
  Bus,
  Car,
  Check,
  ChevronDown,
  Crosshair,
  Footprints,
  Loader2,
  Map as MapIcon,
  PanelLeftClose,
  Route,
  Search,
  Settings,
  TrainFront,
  TramFront,
  X,
} from 'lucide-react';
import { type FormEvent, useMemo, useRef, useState } from 'react';
import { BAJS_SNAPSHOT_DISCLAIMER, summarizeBajsDataset } from '../lib/bajsGbfs';
import {
  MAX_TRAVEL_MINUTES,
  MIN_TRAVEL_MINUTES,
  MODE_HINTS,
  MODE_LABELS,
  formatAreaHr,
  formatCoords,
  getTrafficRegimeInfo,
  parseTimeToMinutes,
} from '../lib/bands';
import {
  findCustomSystemByMode,
  getCustomColorOption,
  getModeLabel,
  getTransitBadgeClass,
  isCustomTransitMode,
  toCustomTransitMode,
} from '../lib/customGtfs';
import {
  MAX_MAX_DETOUR_PERCENT,
  MAX_TRANSFERS_LIMIT,
  MIN_MAX_DETOUR_PERCENT,
} from '../lib/isochroneEngine';
import {
  formatTimeWindowRangeLabel,
  getTimeWindowSampleDescription,
} from '../lib/routingConfig';
import type {
  BajsDataset,
  BasemapStyle,
  BuiltinTransitMode,
  CustomGtfsSystemMeta,
  DayRegime,
  GeocodeResult,
  GtfsDataset,
  GtfsSettingsPayload,
  NamedLocation,
  RoutingConfig,
  SelectedRoutesByMode,
  TimeWindowPreset,
  TransitMode,
  TransportMode,
  VisualizationStyle,
} from '../lib/types';
import { ZAGREB_HUBS } from '../lib/zagrebGeography';
import {
  type InitialAttachPayload,
  SettingsPanel,
  type SettingsSectionKey,
} from './SettingsPanel';

type SidebarTab = 'trips' | 'map' | 'settings';

const PERSONAL_MODE_ORDER: Array<'walk' | 'bike' | 'bajs' | 'car'> = ['walk', 'bike', 'bajs', 'car'];
const TRANSIT_MODE_ORDER: BuiltinTransitMode[] = ['tram', 'bus', 'rail'];
const ROUTE_TAB_GRID_CLASSES: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
};

const MODE_ICONS: Record<'walk' | 'bike' | 'bajs' | 'tram' | 'bus' | 'rail' | 'car', typeof Footprints> = {
  walk: Footprints,
  bike: Bike,
  bajs: Bike,
  tram: TramFront,
  bus: Bus,
  rail: TrainFront,
  car: Car,
};

const RANGE_TICKS = [15, 30, 45, 60, 75, 90];
const DETOUR_TICKS = [0, 20, 40, 60, 80, 100];
const TRANSFER_OPTIONS = Array.from({ length: MAX_TRANSFERS_LIMIT + 1 }, (_, i) => i);

function formatMaxTransfersHint(value: number): string {
  if (value <= 0) return 'Bez presjedanja';
  return `Do ${value} presj.`;
}

interface SidebarProps {
  origin: NamedLocation;
  isPickingOrigin: boolean;
  modes: TransportMode[];
  selectedRoutesByMode: SelectedRoutesByMode;
  maxTransfers: number;
  limitDetour: boolean;
  maxDetourPercent: number;
  departureTime: string;
  timeWindowPreset: TimeWindowPreset;
  routingConfig: RoutingConfig;
  regime: DayRegime;
  maxMinutes: number;
  opacity: number;
  visualization: VisualizationStyle;
  basemap: BasemapStyle;
  showTransitNetwork: boolean;
  showBajsStations: boolean;
  bajsDataset: BajsDataset | null;
  bajsLoading: boolean;
  bajsError: string | null;
  useBajsForTransit: boolean;
  bajsRequireBike: boolean;
  bajsRequireDock: boolean;
  totalAreaKm2: number;
  focusedModeLabel?: string | null;
  dataset: GtfsDataset;
  customSystems: CustomGtfsSystemMeta[];
  gtfsSettings: GtfsSettingsPayload | null;
  settingsLoading: boolean;
  settingsError: string | null;
  settingsNotice: string | null;
  settingsBusyKey: string | null;
  googleMapsConfigured: boolean;
  useGoogleTraffic: boolean;
  googleTrafficLoading: boolean;
  googleTrafficError: string | null;
  googleTrafficAnchorCount: number;
  googleTrafficStale: boolean;
  onSelectOrigin: (loc: NamedLocation) => void;
  onTogglePickOrigin: () => void;
  onToggleMode: (mode: TransportMode) => void;
  onToggleRoute: (mode: TransitMode, shortName: string) => void;
  onClearRoutesForMode: (mode?: TransitMode) => void;
  onChangeMaxTransfers: (max: number) => void;
  onChangeRoutingConfig: (next: RoutingConfig) => void;
  onChangeTimeWindowPreset: (preset: TimeWindowPreset) => void;
  onToggleLimitDetour: (enabled: boolean) => void;
  onChangeMaxDetourPercent: (percent: number) => void;
  onClearFocusedMode?: () => void;
  onToggleUseBajsForTransit: (val: boolean) => void;
  onToggleBajsRequireBike: (val: boolean) => void;
  onToggleBajsRequireDock: (val: boolean) => void;
  onToggleBajsStations: (val: boolean) => void;
  onRefreshBajs: () => void;
  onSaveGbfsUrl: (url: string) => Promise<{ ok: boolean; error?: string }>;
  onResetGbfsUrl: () => Promise<{ ok: boolean; error?: string }>;
  onChangeDepartureTime: (val: string) => void;
  onChangeRegime: (regime: DayRegime) => void;
  onChangeMaxMinutes: (min: number) => void;
  onChangeOpacity: (val: number) => void;
  onChangeVisualization: (val: VisualizationStyle) => void;
  onChangeBasemap: (val: BasemapStyle) => void;
  onToggleTransitNetwork: (val: boolean) => void;
  onRefreshGtfsSettings: () => void;
  onSaveSourceUrl: (key: 'zet' | 'hzpp', url: string) => Promise<{ ok: boolean; error?: string }>;
  onResetSourceUrl: (key: 'zet' | 'hzpp') => Promise<{ ok: boolean; error?: string }>;
  onCreateCustomSystem: (
    name: string,
    color: string,
    initialAttach: InitialAttachPayload
  ) => Promise<{ ok: boolean; error?: string }>;
  onUpdateCustomSystem: (
    id: string,
    name: string,
    color: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onUploadCustomZip: (id: string, file: File) => Promise<{ ok: boolean; error?: string }>;
  onFetchCustomUrl: (id: string, url: string) => Promise<{ ok: boolean; error?: string }>;
  onDetachCustomData: (id: string) => Promise<{ ok: boolean; error?: string }>;
  onDeleteCustomSystem: (id: string) => Promise<{ ok: boolean; error?: string }>;
  onToggleGoogleTraffic: (enabled: boolean) => void;
  onRefreshGoogleTraffic: () => void;
  autoRefreshOnStartup: boolean;
  lastDataRefreshAt: string | null;
  refreshingAllSources: boolean;
  onToggleAutoRefreshOnStartup: (enabled: boolean) => void;
  onRefreshAllSources: () => void;
  onCollapseDesktop?: () => void;
  onCloseMobile?: () => void;
  onOpenLogs?: () => void;
}

/** Bočna traka s kontrolama za polazište, načine prijevoza, vrijeme, GTFS, Bajs (GBFS) i Google Maps promet */
export function Sidebar({
  origin,
  isPickingOrigin,
  modes,
  selectedRoutesByMode,
  maxTransfers,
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
  totalAreaKm2,
  focusedModeLabel,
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
  googleTrafficAnchorCount,
  googleTrafficStale,
  onSelectOrigin,
  onTogglePickOrigin,
  onToggleMode,
  onToggleRoute,
  onClearRoutesForMode,
  onChangeMaxTransfers,
  onChangeRoutingConfig,
  onChangeTimeWindowPreset,
  onToggleLimitDetour,
  onChangeMaxDetourPercent,
  onClearFocusedMode,
  onToggleUseBajsForTransit,
  onToggleBajsRequireBike,
  onToggleBajsRequireDock,
  onToggleBajsStations,
  onRefreshBajs,
  onSaveGbfsUrl,
  onResetGbfsUrl,
  onChangeDepartureTime,
  onChangeRegime,
  onChangeMaxMinutes,
  onChangeOpacity,
  onChangeVisualization,
  onChangeBasemap,
  onToggleTransitNetwork,
  onRefreshGtfsSettings,
  onSaveSourceUrl,
  onResetSourceUrl,
  onCreateCustomSystem,
  onUpdateCustomSystem,
  onUploadCustomZip,
  onFetchCustomUrl,
  onDetachCustomData,
  onDeleteCustomSystem,
  onToggleGoogleTraffic,
  onRefreshGoogleTraffic,
  autoRefreshOnStartup,
  lastDataRefreshAt,
  refreshingAllSources,
  onToggleAutoRefreshOnStartup,
  onRefreshAllSources,
  onCollapseDesktop,
  onCloseMobile,
  onOpenLogs,
}: SidebarProps) {
  const [activeTab, setActiveTab] = useState<SidebarTab>('trips');
  const [settingsFocusSection, setSettingsFocusSection] = useState<SettingsSectionKey | null>(null);
  const [settingsFocusSeq, setSettingsFocusSeq] = useState(0);
  const [query, setQuery] = useState(origin.label);
  const [searchFocused, setSearchFocused] = useState(false);
  const [remoteResults, setRemoteResults] = useState<GeocodeResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchWarning, setSearchWarning] = useState<string | null>(null);
  const [routesOpen, setRoutesOpen] = useState(false);
  const [activeRouteTab, setActiveRouteTab] = useState<TransitMode>('tram');
  const [routeSearch, setRouteSearch] = useState('');

  const openSettingsSection = (section: SettingsSectionKey) => {
    setSettingsFocusSection(section);
    setSettingsFocusSeq((prev) => prev + 1);
    setActiveTab('settings');
  };

  const lastOriginLabelRef = useRef(origin.label);
  if (lastOriginLabelRef.current !== origin.label) {
    lastOriginLabelRef.current = origin.label;
    setQuery(origin.label);
  }

  const departureMinutesValue = useMemo(() => parseTimeToMinutes(departureTime), [departureTime]);
  const departureWindowLabel = useMemo(
    () => formatTimeWindowRangeLabel(departureMinutesValue, timeWindowPreset),
    [departureMinutesValue, timeWindowPreset]
  );
  const departureSampleDesc = useMemo(
    () => getTimeWindowSampleDescription(timeWindowPreset),
    [timeWindowPreset]
  );

  const regimeInfo = useMemo(
    () => getTrafficRegimeInfo(departureMinutesValue, regime),
    [departureMinutesValue, regime]
  );

  const bajsSummary = useMemo(() => summarizeBajsDataset(bajsDataset), [bajsDataset]);

  const activeTransitModes = useMemo<TransitMode[]>(() => {
    const list: TransitMode[] = TRANSIT_MODE_ORDER.filter((m) => modes.includes(m));
    for (const sys of customSystems) {
      const m = toCustomTransitMode(sys.id);
      if (sys.hasData && modes.includes(m)) {
        list.push(m);
      }
    }
    return list;
  }, [modes, customSystems]);

  const isBajsActive = modes.includes('bajs');
  const showBajsOptions = isBajsActive || (activeTransitModes.length > 0 && useBajsForTransit);

  const effectiveRouteTab: TransitMode = activeTransitModes.includes(activeRouteTab)
    ? activeRouteTab
    : (activeTransitModes[0] ?? 'tram');

  const routesByMode = useMemo(() => {
    const map: Record<string, Array<{ shortName: string; longName: string }>> = {
      tram: [],
      bus: [],
      rail: [],
    };
    const seen: Record<string, Set<string>> = {
      tram: new Set(),
      bus: new Set(),
      rail: new Set(),
    };
    for (const r of dataset.routes) {
      if (!map[r.mode]) {
        map[r.mode] = [];
        seen[r.mode] = new Set();
      }
      const code = r.shortName.trim();
      if (!code || seen[r.mode].has(code)) continue;
      seen[r.mode].add(code);
      map[r.mode].push({ shortName: code, longName: r.longName.trim() });
    }
    for (const key of Object.keys(map)) {
      map[key].sort((a, b) => a.shortName.localeCompare(b.shortName, 'hr', { numeric: true }));
    }
    return map;
  }, [dataset.routes]);

  const activeSelectedEntries = useMemo(() => {
    const entries: Array<{ mode: TransitMode; shortName: string }> = [];
    for (const m of activeTransitModes) {
      const selected = selectedRoutesByMode[m] ?? [];
      for (const code of selected) {
        entries.push({ mode: m, shortName: code });
      }
    }
    return entries;
  }, [activeTransitModes, selectedRoutesByMode]);

  const totalAvailableTransitRoutes = useMemo(
    () => activeTransitModes.reduce((sum, m) => sum + (routesByMode[m]?.length ?? 0), 0),
    [activeTransitModes, routesByMode]
  );

  const filteredTabRoutes = useMemo(() => {
    const list = routesByMode[effectiveRouteTab] ?? [];
    const q = routeSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (r) => r.shortName.toLowerCase().includes(q) || r.longName.toLowerCase().includes(q)
    );
  }, [routesByMode, effectiveRouteTab, routeSearch]);

  const currentTabSelected = selectedRoutesByMode[effectiveRouteTab] ?? [];

  // Instant filtriranje lokalnih zagrebačkih čvorišta
  const localMatches = useMemo<GeocodeResult[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q || q === origin.label.toLowerCase()) {
      return ZAGREB_HUBS.slice(0, 6).map((h) => ({
        label: h.label,
        subtitle: h.subtitle ?? 'Zagreb',
        lat: h.lat,
        lng: h.lng,
        source: 'hub' as const,
      }));
    }
    return ZAGREB_HUBS.filter(
      (h) =>
        h.label.toLowerCase().includes(q) || (h.subtitle ?? '').toLowerCase().includes(q)
    )
      .slice(0, 5)
      .map((h) => ({
        label: h.label,
        subtitle: h.subtitle ?? 'Zagreb',
        lat: h.lat,
        lng: h.lng,
        source: 'hub' as const,
      }));
  }, [query, origin.label]);

  const combinedResults = useMemo(() => {
    const list: GeocodeResult[] = [...localMatches];
    for (const r of remoteResults) {
      const duplicate = list.some(
        (x) => Math.abs(x.lat - r.lat) < 0.0015 && Math.abs(x.lng - r.lng) < 0.0015
      );
      if (!duplicate) list.push(r);
    }
    return list.slice(0, 8);
  }, [localMatches, remoteResults]);

  const handleSearchSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (trimmed.length < 2) return;
    setSearchFocused(true);
    setSearching(true);
    setSearchWarning(null);
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(trimmed)}`);
      if (!res.ok) {
        setSearchWarning('Pretraga nije uspjela. Odaberite čvorište s popisa ili kliknite kartu.');
        return;
      }
      const data = (await res.json()) as { results?: GeocodeResult[]; warning?: string };
      setRemoteResults(Array.isArray(data.results) ? data.results : []);
      setSearchWarning(data.warning ?? null);
    } catch {
      setSearchWarning('Nije moguće kontaktirati Nominatim servis. Prikazana su lokalna čvorišta.');
    } finally {
      setSearching(false);
    }
  };

  const handleChooseResult = (item: GeocodeResult) => {
    setQuery(item.label);
    setRemoteResults([]);
    setSearchWarning(null);
    setSearchFocused(false);
    onSelectOrigin({
      lat: item.lat,
      lng: item.lng,
      label: item.label,
      subtitle: item.subtitle,
    });
    onCloseMobile?.();
  };

  const showDropdown = searchFocused && (combinedResults.length > 0 || searching || Boolean(searchWarning));
  const attachedCustomCount = customSystems.filter((s) => s.hasData).length;
  const activeCustomSelectedCount = modes.filter((m) => isCustomTransitMode(m) && findCustomSystemByMode(m, customSystems)?.hasData).length;

  return (
    <aside
      aria-label="Kontrole i postavke prostorne dostupnosti"
      className="flex h-full w-full flex-col bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
    >
      {/* Zaglavlje bočne trake */}
      <div className="shrink-0 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2 px-5 pt-4 pb-3">
          <h1 className="text-lg font-bold tracking-tight whitespace-nowrap text-slate-900 dark:text-white">
            Izohrone Zagreb
          </h1>
          <div className="flex shrink-0 items-center gap-1">
            {onOpenLogs && (
              <button
                type="button"
                onClick={onOpenLogs}
                aria-label="Dnevnik i statistika pretraživanja"
                title="Dnevnik i statistika pretraživanja"
                data-testid="open-logs-button"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-[#0B57D0] focus-visible:outline-2 focus-visible:outline-[#0B57D0] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-blue-400"
              >
                <BarChart3 className="h-4 w-4" />
              </button>
            )}
            {onCollapseDesktop && (
              <button
                type="button"
                onClick={onCollapseDesktop}
                aria-label="Sakrij glavni izbornik"
                title="Sakrij glavni izbornik"
                data-testid="collapse-sidebar-button"
                className="hidden h-8 w-8 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-[#0B57D0] lg:inline-flex dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            )}
            {onCloseMobile && (
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Zatvori bočnu traku"
                data-testid="close-mobile-sidebar-button"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-[#0B57D0] lg:hidden dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            )}
          </div>
        </div>

        {/* Kartice: Putovanja | Karta | Postavke */}
        <div
          role="tablist"
          aria-label="Sekcije bočne trake"
          className="grid grid-cols-3 px-4"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'trips'}
            data-testid="sidebar-tab-trips"
            onClick={() => setActiveTab('trips')}
            className={`inline-flex h-9 items-center justify-center gap-1.5 border-b-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'trips'
                ? 'border-[#0B57D0] text-[#0B57D0] dark:border-blue-400 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Route className="h-3.5 w-3.5 shrink-0" />
            <span>Putovanja</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'map'}
            data-testid="sidebar-tab-map"
            onClick={() => setActiveTab('map')}
            className={`inline-flex h-9 items-center justify-center gap-1.5 border-b-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'map'
                ? 'border-[#0B57D0] text-[#0B57D0] dark:border-blue-400 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <MapIcon className="h-3.5 w-3.5 shrink-0" />
            <span>Karta</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'settings'}
            data-testid="sidebar-tab-settings"
            onClick={() => setActiveTab('settings')}
            className={`inline-flex h-9 items-center justify-center gap-1.5 border-b-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'settings'
                ? 'border-[#0B57D0] text-[#0B57D0] dark:border-blue-400 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Settings className="h-3.5 w-3.5 shrink-0" />
            <span>Postavke</span>
            {customSystems.length > 0 && (
              <span
                className="rounded bg-slate-100 px-1 py-0 font-mono text-[10px] font-medium tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                title={`Dodatnih sustava: ${customSystems.length} (aktivno ${attachedCustomCount})`}
              >
                {customSystems.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {activeTab === 'settings' ? (
        <SettingsPanel
          gtfsSettings={gtfsSettings}
          settingsLoading={settingsLoading}
          settingsError={settingsError}
          settingsNotice={settingsNotice}
          busyKey={settingsBusyKey}
          routingConfig={routingConfig}
          onChangeRoutingConfig={onChangeRoutingConfig}
          focusSection={settingsFocusSection}
          focusSeq={settingsFocusSeq}
          onRefreshSettings={onRefreshGtfsSettings}
          onSaveSourceUrl={onSaveSourceUrl}
          onResetSourceUrl={onResetSourceUrl}
          onCreateCustomSystem={onCreateCustomSystem}
          onUpdateCustomSystem={onUpdateCustomSystem}
          onUploadCustomZip={onUploadCustomZip}
          onFetchCustomUrl={onFetchCustomUrl}
          onDetachCustomData={onDetachCustomData}
          onDeleteCustomSystem={onDeleteCustomSystem}
          bajsDataset={bajsDataset}
          bajsLoading={bajsLoading}
          bajsError={bajsError}
          onRefreshBajs={onRefreshBajs}
          onSaveGbfsUrl={onSaveGbfsUrl}
          onResetGbfsUrl={onResetGbfsUrl}
          googleMapsConfigured={googleMapsConfigured}
          useGoogleTraffic={useGoogleTraffic}
          googleTrafficLoading={googleTrafficLoading}
          googleTrafficError={googleTrafficError}
          googleTrafficAnchorCount={googleTrafficAnchorCount}
          googleTrafficStale={googleTrafficStale}
          onToggleGoogleTraffic={onToggleGoogleTraffic}
          onRefreshGoogleTraffic={onRefreshGoogleTraffic}
          autoRefreshOnStartup={autoRefreshOnStartup}
          lastDataRefreshAt={lastDataRefreshAt}
          refreshingAllSources={refreshingAllSources}
          onToggleAutoRefreshOnStartup={onToggleAutoRefreshOnStartup}
          onRefreshAllSources={onRefreshAllSources}
        />
      ) : activeTab === 'map' ? (
      /* Kartica Karta: prozirnost, prikaz mreže/zona, podloga i slojevi */
      <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
        {/* 1. Prozirnost, prikaz mreže/zona i kartografska podloga */}
        <section className="space-y-3.5 px-5 py-4">
          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="opacity-slider"
                className="text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Prozirnost sloja
              </label>
              <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white">
                {Math.round(opacity * 100)}%
              </span>
            </div>
            <input
              id="opacity-slider"
              type="range"
              min={15}
              max={90}
              step={5}
              value={Math.round(opacity * 100)}
              onChange={(e) => onChangeOpacity(Number(e.target.value) / 100)}
              className="iso-slider mt-2"
            />
          </div>

          <div className="grid grid-cols-5 gap-2">
            <div className="col-span-2">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Prikaz
              </span>
              <div
                className="mt-1.5 grid h-9 grid-cols-2 rounded-md border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800"
                role="group"
                aria-label="Način prikaza zona"
              >
                <button
                  type="button"
                  aria-pressed={visualization === 'hex'}
                  onClick={() => onChangeVisualization('hex')}
                  className={`rounded px-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    visualization === 'hex'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  Mreža
                </button>
                <button
                  type="button"
                  aria-pressed={visualization === 'isobands'}
                  onClick={() => onChangeVisualization('isobands')}
                  className={`rounded px-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    visualization === 'isobands'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  Zone
                </button>
              </div>
            </div>

            <div className="col-span-3">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Vrsta podloge
              </span>
              <div
                className="mt-1.5 grid h-9 grid-cols-3 rounded-md border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800"
                role="group"
                aria-label="Kartografska podloga"
              >
                <button
                  type="button"
                  aria-pressed={basemap === 'light'}
                  onClick={() => onChangeBasemap('light')}
                  className={`rounded text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    basemap === 'light'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  Svijetla
                </button>
                <button
                  type="button"
                  aria-pressed={basemap === 'dark'}
                  onClick={() => onChangeBasemap('dark')}
                  className={`rounded text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    basemap === 'dark'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  Tamna
                </button>
                <button
                  type="button"
                  aria-pressed={basemap === 'google'}
                  disabled={!googleMapsConfigured}
                  title={
                    googleMapsConfigured
                      ? 'Google Maps podloga'
                      : 'Google Maps API ključ nije konfiguriran'
                  }
                  onClick={() => onChangeBasemap('google')}
                  className={`rounded text-[11px] font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    basemap === 'google'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  Google
                </button>
              </div>
            </div>
          </div>

          {visualization === 'hex' && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Heksagoni radijusa 200 m (≈ 0,10 km² po ćeliji).
            </p>
          )}

          <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-700 select-none dark:text-slate-300">
            <input
              type="checkbox"
              checked={showTransitNetwork}
              onChange={(e) => onToggleTransitNetwork(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 accent-[#0B57D0] dark:border-slate-600"
            />
            <span>Prikaži stanice i linije javnog prijevoza</span>
          </label>
          {showTransitNetwork && (
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 pl-6 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-3.5 bg-[#0B57D0]" aria-hidden="true" />
                Tramvaj
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0 w-3.5 border-t-2 border-dashed border-[#0D7A5F]" aria-hidden="true" />
                Autobus
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-3.5 bg-[#B45309]" aria-hidden="true" />
                Vlak
              </span>
              {customSystems
                .filter((s) => s.hasData)
                .map((s) => {
                  const colorOpt = getCustomColorOption(s.color);
                  return (
                    <span key={s.id} className="inline-flex items-center gap-1.5">
                      <span
                        className={`inline-block h-1 w-3.5 rounded-full ${colorOpt.dotClass}`}
                        aria-hidden="true"
                      />
                      {s.name}
                    </span>
                  );
                })}
            </div>
          )}

          <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-700 select-none dark:text-slate-300">
            <input
              type="checkbox"
              checked={showBajsStations}
              onChange={(e) => onToggleBajsStations(e.target.checked)}
              data-testid="show-bajs-stations-checkbox"
              className="h-4 w-4 rounded border-slate-300 accent-[#6D28D9] dark:border-slate-600"
            />
            <span>
              Prikaži Bajs stanice
              {bajsSummary.stationCount > 0 && (
                <span className="ml-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  ({bajsSummary.stationCount})
                </span>
              )}
            </span>
          </label>
          {showBajsStations && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-full border border-white bg-[#6D28D9] shadow-2xs" aria-hidden="true" />
                Bicikli i stalci
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#9333EA] ring-1 ring-amber-300" aria-hidden="true" />
                0 slob. stalaka
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2 w-2 rounded-full border border-slate-600 bg-slate-300" aria-hidden="true" />
                Bez bicikala
              </span>
            </div>
          )}
        </section>

        {/* Brzi link za izvore podataka */}
        <section className="px-5 py-3">
          <button
            type="button"
            onClick={() => openSettingsSection('gtfs')}
            data-testid="open-settings-link"
            className="flex w-full items-center justify-between text-left text-[11px] text-slate-500 transition-colors hover:text-[#0B57D0] dark:text-slate-400 dark:hover:text-blue-400"
          >
            <span className="truncate">
              Izvor: {dataset.sourceLabel} ({dataset.routes.length} lin.)
            </span>
            <span className="ml-2 shrink-0 font-semibold whitespace-nowrap">Postavke →</span>
          </button>
        </section>
      </div>
      ) : (
      /* Kartica Putovanja: polazište, načini prijevoza, vrijeme polaska, presjedanja, linije, odstupanje */
      <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
        {/* 1. Polazište ili adresa */}
        <section className="px-5 py-4" data-testid="origin-section">
          <form onSubmit={handleSearchSubmit} className="relative">
            <label
              htmlFor="origin-search-input"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Polazište ili adresa
            </label>
            <div className="mt-1.5 flex gap-2">
              <div className="relative min-w-0 flex-1">
                <input
                  id="origin-search-input"
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setSearchFocused(true);
                  }}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => {
                    window.setTimeout(() => setSearchFocused(false), 180);
                  }}
                  placeholder="Unesite adresu ili kvart..."
                  autoComplete="off"
                  className="h-10 w-full rounded-md border border-slate-300 bg-white pr-8 pl-3 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-[#0B57D0] focus:outline-none focus:ring-2 focus:ring-[#0B57D0]/15 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Očisti unos adrese"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setQuery('');
                      setRemoteResults([]);
                      setSearchWarning(null);
                      setSearchFocused(true);
                    }}
                    className="absolute top-1/2 right-1.5 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                aria-label="Pretraži adresu"
                disabled={searching || query.trim().length < 2}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[#0B57D0] text-white transition-colors hover:bg-[#0947AD] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B57D0]"
              >
                {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              </button>
            </div>

            {showDropdown && (
              <div
                role="listbox"
                aria-label="Prijedlozi adresa"
                className="absolute right-0 left-0 z-30 mt-1 max-h-60 overflow-y-auto rounded-md border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900"
              >
                {combinedResults.map((item, idx) => (
                  <button
                    key={`${item.source}-${item.lat}-${item.lng}-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={false}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleChooseResult(item)}
                    className="flex w-full flex-col border-b border-slate-100 px-3 py-2 text-left transition-colors last:border-b-0 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800"
                  >
                    <span className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                      {item.label}
                    </span>
                    <span className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {item.subtitle}
                    </span>
                  </button>
                ))}
                {!searching && combinedResults.length === 0 && (
                  <p className="px-3 py-2.5 text-xs text-slate-500 dark:text-slate-400">
                    Nema rezultata. Pokušajte s nazivom ulice ili kliknite kartu.
                  </p>
                )}
                {searchWarning && (
                  <p className="border-t border-slate-100 px-3 py-2 text-[11px] text-amber-700 dark:border-slate-800 dark:text-amber-300">
                    {searchWarning}
                  </p>
                )}
              </div>
            )}
          </form>

          <button
            type="button"
            onClick={() => {
              onTogglePickOrigin();
              if (!isPickingOrigin) onCloseMobile?.();
            }}
            aria-pressed={isPickingOrigin}
            className={`mt-2.5 inline-flex h-10 w-full items-center justify-center gap-2 rounded-md border px-3 text-xs font-semibold transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#0B57D0] ${
              isPickingOrigin
                ? 'border-[#0B57D0] bg-[#0B57D0]/10 text-[#0B57D0] dark:border-blue-400 dark:bg-blue-500/15 dark:text-blue-300'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5 shrink-0" />
            <span>{isPickingOrigin ? 'Kliknite točku na karti...' : 'Odaberi na karti'}</span>
          </button>

          <div
            className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400"
            data-testid="origin-summary"
          >
            <span className="font-mono tabular-nums">{formatCoords(origin.lat, origin.lng)}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200" data-testid="total-area">
              {formatAreaHr(totalAreaKm2)}
            </span>
          </div>
          {focusedModeLabel && onClearFocusedMode && (
            <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[#0B57D0] dark:text-blue-400">
              <span className="truncate font-medium">Prikaz: {focusedModeLabel}</span>
              <button
                type="button"
                onClick={onClearFocusedMode}
                className="shrink-0 font-semibold whitespace-nowrap underline underline-offset-2 hover:opacity-80"
              >
                Prikaži sve
              </button>
            </div>
          )}
        </section>

        {/* 2. Način prijevoza */}
        <section className="px-5 py-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Način prijevoza
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Višestruki odabir
            </span>
          </div>

          <div className="mt-2.5 grid grid-cols-4 gap-1.5">
            {PERSONAL_MODE_ORDER.map((mode) => {
              const active = modes.includes(mode);
              const Icon = MODE_ICONS[mode];
              const isBajs = mode === 'bajs';
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onToggleMode(mode)}
                  className={`relative flex min-h-[58px] flex-col items-center justify-center rounded-md border px-1 py-2 text-center transition-colors focus-visible:outline-2 focus-visible:outline-[#0B57D0] ${
                    active
                      ? 'border-[#0B57D0] bg-[#0B57D0] text-white'
                      : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-800'
                  }`}
                >
                  {isBajs && (
                    <span
                      className={`absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full ${
                        active ? 'bg-violet-200' : 'bg-[#6D28D9]'
                      }`}
                      aria-hidden="true"
                    />
                  )}
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="mt-1 text-[11px] font-semibold leading-none whitespace-nowrap">
                    {MODE_LABELS[mode]}
                  </span>
                  <span
                    className={`mt-1 font-mono text-[10px] leading-none tabular-nums whitespace-nowrap ${
                      active ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {MODE_HINTS[mode]}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-2 grid grid-cols-3 gap-2">
            {TRANSIT_MODE_ORDER.map((mode) => {
              const active = modes.includes(mode);
              const Icon = MODE_ICONS[mode];
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onToggleMode(mode)}
                  className={`flex min-h-[58px] flex-col items-center justify-center rounded-md border px-2 py-2 text-center transition-colors focus-visible:outline-2 focus-visible:outline-[#0B57D0] ${
                    active
                      ? 'border-[#0B57D0] bg-[#0B57D0] text-white'
                      : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="mt-1 text-xs font-semibold leading-none whitespace-nowrap">
                    {MODE_LABELS[mode]}
                  </span>
                  <span
                    className={`mt-1 font-mono text-[10px] leading-none tabular-nums whitespace-nowrap ${
                      active ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {MODE_HINTS[mode]}
                  </span>
                </button>
              );
            })}
          </div>

          {customSystems.length > 0 && (
            <div className="mt-2.5" data-testid="custom-modes-group">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Dodatni sustavi
                  {activeCustomSelectedCount > 0 ? ` (${activeCustomSelectedCount})` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => openSettingsSection('gtfs')}
                  className="text-[11px] font-medium text-[#0B57D0] hover:underline dark:text-blue-400"
                >
                  Uredi u Postavkama
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {customSystems.map((sys) => {
                  const mode = toCustomTransitMode(sys.id);
                  const active = sys.hasData && modes.includes(mode);
                  const colorOpt = getCustomColorOption(sys.color);
                  return (
                    <button
                      key={sys.id}
                      type="button"
                      disabled={!sys.hasData}
                      aria-pressed={active}
                      title={
                        sys.hasData
                          ? `${sys.name} · ${sys.routeCount} linija`
                          : 'Nije pridružen GTFS zapis'
                      }
                      data-testid={`custom-mode-button-${sys.id}`}
                      onClick={() => {
                        if (sys.hasData) onToggleMode(mode);
                      }}
                      className={`flex min-h-[54px] flex-col items-center justify-center rounded-md border px-2 py-1.5 text-center transition-colors focus-visible:outline-2 focus-visible:outline-[#0B57D0] ${
                        !sys.hasData
                          ? 'cursor-not-allowed border-dashed border-slate-200 bg-slate-100/80 text-slate-400 dark:border-slate-700/80 dark:bg-slate-800/40 dark:text-slate-500'
                          : active
                          ? colorOpt.buttonActiveClass
                          : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="flex max-w-full items-center gap-1.5">
                        <span
                          className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                            !sys.hasData
                              ? 'bg-slate-300 dark:bg-slate-600'
                              : active
                              ? 'bg-white'
                              : colorOpt.dotClass
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate text-xs font-semibold leading-none">
                          {sys.name}
                        </span>
                      </span>
                      <span
                        className={`mt-1 text-[10px] leading-tight ${
                          !sys.hasData
                            ? 'text-slate-400 dark:text-slate-500'
                            : active
                            ? 'font-mono text-white/90 tabular-nums'
                            : 'font-mono text-slate-500 tabular-nums dark:text-slate-400'
                        }`}
                      >
                        {sys.hasData ? `${sys.routeCount} lin.` : 'Nije pridružen GTFS zapis'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {modes.length === 0 ? (
            <p className="mt-2.5 flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>Odaberite barem jedan način prijevoza.</span>
            </p>
          ) : (
            <>
              {activeTransitModes.length > 0 && (
                <label className="mt-2.5 flex cursor-pointer items-start gap-2 text-xs leading-snug text-slate-700 select-none dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={useBajsForTransit}
                    onChange={(e) => onToggleUseBajsForTransit(e.target.checked)}
                    data-testid="bajs-transit-checkbox"
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-slate-300 accent-[#6D28D9] dark:border-slate-600"
                  />
                  <span>Koristi Bajs za pristup i odlazak sa stajališta</span>
                </label>
              )}

              {activeTransitModes.length > 0 ? (
                <p className="mt-1.5 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                  {useBajsForTransit
                    ? 'Bajs se povezuje isključivo na najbliže aktivno stajalište javnog prijevoza unutar 300 m na polazištu i odredištu.'
                    : 'Javni prijevoz uključuje pješačenje do i od stajališta.'}
                </p>
              ) : (
                isBajsActive && (
                  <p className="mt-2 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                    Samostalni Bajs uključuje pješačenje do i od najbliže stanice te preuzimanje i
                    vraćanje bicikla.
                  </p>
                )
              )}

              {showBajsOptions && (
                <div
                  className="mt-2.5 rounded-md border border-violet-200 bg-violet-50/70 px-3 py-2.5 dark:border-violet-800/70 dark:bg-violet-950/30"
                  data-testid="bajs-options-box"
                >
                  {bajsLoading && !bajsDataset ? (
                    <p className="flex items-center gap-1.5 text-[11px] text-violet-800 dark:text-violet-200">
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      <span>Učitavanje BAJS Zagreb stanica...</span>
                    </p>
                  ) : bajsError && !bajsDataset ? (
                    <div className="space-y-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                      <p className="flex items-start gap-1.5">
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{bajsError}</span>
                      </p>
                      <button
                        type="button"
                        onClick={onRefreshBajs}
                        className="font-semibold text-[#6D28D9] underline underline-offset-2 hover:opacity-80 dark:text-violet-300"
                      >
                        Pokušaj ponovno
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <label className="flex cursor-pointer items-start gap-2 text-[11px] leading-snug text-slate-700 select-none dark:text-slate-200">
                        <input
                          type="checkbox"
                          checked={bajsRequireBike}
                          onChange={(e) => onToggleBajsRequireBike(e.target.checked)}
                          data-testid="bajs-require-bike-checkbox"
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-slate-300 accent-[#6D28D9] dark:border-slate-600"
                        />
                        <span>
                          Samo stanice s raspoloživim biciklima{' '}
                          <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                            ({bajsSummary.stationsWithBikes}/{bajsSummary.stationCount})
                          </span>
                        </span>
                      </label>
                      <label className="flex cursor-pointer items-start gap-2 text-[11px] leading-snug text-slate-700 select-none dark:text-slate-200">
                        <input
                          type="checkbox"
                          checked={bajsRequireDock}
                          onChange={(e) => onToggleBajsRequireDock(e.target.checked)}
                          data-testid="bajs-require-dock-checkbox"
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-slate-300 accent-[#6D28D9] dark:border-slate-600"
                        />
                        <span>
                          Zahtijevaj slobodan stalak za povrat{' '}
                          <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                            ({bajsSummary.stationsWithDocks}/{bajsSummary.stationCount})
                          </span>
                        </span>
                      </label>
                      <p className="pt-0.5 text-[10px] leading-snug text-slate-500 dark:text-slate-400">
                        {BAJS_SNAPSHOT_DISCLAIMER}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {activeTransitModes.length > 0 && (
                <div className="mt-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      Maks. presjedanja
                    </span>
                    <span
                      className="font-mono tabular-nums text-slate-500 dark:text-slate-400"
                      data-testid="max-transfers-hint"
                    >
                      {formatMaxTransfersHint(maxTransfers)}
                    </span>
                  </div>
                  <div
                    className="mt-1 grid h-8 grid-cols-6 gap-0.5 rounded-md border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800"
                    role="group"
                    aria-label="Maksimalan broj presjedanja"
                    data-testid="max-transfers-group"
                  >
                    {TRANSFER_OPTIONS.map((val) => {
                      const active = maxTransfers === val;
                      const label =
                        val === 0
                          ? 'Bez presjedanja'
                          : val === 1
                          ? 'Najviše 1 presjedanje'
                          : `Najviše ${val} presjedanja`;
                      return (
                        <button
                          key={val}
                          type="button"
                          aria-pressed={active}
                          aria-label={label}
                          title={label}
                          data-testid={`max-transfers-${val}`}
                          onClick={() => onChangeMaxTransfers(val)}
                          className={`rounded font-mono text-xs font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-[#0B57D0] ${
                            active
                              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                          }`}
                        >
                          {val}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {activeTransitModes.length > 0 && (
                /* Kompaktni odabir jedne ili više linija po modovima */
                <div
                  className="mt-2.5 overflow-hidden rounded-md border border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/40"
                  data-testid="route-filter-panel"
                >
                  <button
                    type="button"
                    aria-expanded={routesOpen}
                    data-testid="route-filter-toggle"
                    onClick={() => setRoutesOpen((prev) => !prev)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100/80 focus-visible:outline-2 focus-visible:outline-[#0B57D0] dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <span className="truncate">Odabir linija</span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          activeSelectedEntries.length > 0
                            ? 'font-semibold text-[#0B57D0] dark:text-blue-400'
                            : 'font-normal text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {activeSelectedEntries.length > 0
                          ? `Odabrano: ${activeSelectedEntries.length}`
                          : `Sve (${totalAvailableTransitRoutes})`}
                      </span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 text-slate-400 transition-transform ${
                          routesOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </span>
                  </button>

                  {activeSelectedEntries.length > 0 && (
                    <div
                      className="flex flex-wrap items-center gap-1.5 border-t border-slate-200/80 px-2.5 py-2 dark:border-slate-700/80"
                      data-testid="active-route-chips"
                    >
                      {activeSelectedEntries.map((entry) => {
                        const modeLabel = getModeLabel(entry.mode, customSystems);
                        const badgeClass = getTransitBadgeClass(entry.mode, customSystems);
                        return (
                          <button
                            key={`${entry.mode}:${entry.shortName}`}
                            type="button"
                            onClick={() => onToggleRoute(entry.mode, entry.shortName)}
                            aria-label={`Ukloni liniju ${modeLabel} ${entry.shortName}`}
                            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-[#0B57D0] ${badgeClass}`}
                          >
                            <span className="whitespace-nowrap">
                              {modeLabel} {entry.shortName}
                            </span>
                            <X className="h-3 w-3 shrink-0" />
                          </button>
                        );
                      })}
                      {activeSelectedEntries.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onClearRoutesForMode()}
                          className="ml-auto text-[11px] font-medium text-slate-500 underline underline-offset-2 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                        >
                          Poništi
                        </button>
                      )}
                    </div>
                  )}

                  {routesOpen && (
                    <div className="space-y-2 border-t border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900">
                      {activeTransitModes.length > 1 && (
                        <div
                          role="tablist"
                          aria-label="Modovi javnog prijevoza"
                          className={`gap-0.5 rounded-md border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800 ${
                            activeTransitModes.length <= 3
                              ? `grid h-8 ${ROUTE_TAB_GRID_CLASSES[activeTransitModes.length] ?? 'grid-cols-3'}`
                              : 'flex flex-wrap'
                          }`}
                        >
                          {activeTransitModes.map((m) => {
                            const selectedCount = (selectedRoutesByMode[m] ?? []).length;
                            const totalCount = routesByMode[m]?.length ?? 0;
                            const isActive = m === effectiveRouteTab;
                            const modeLabel = getModeLabel(m, customSystems);
                            return (
                              <button
                                key={m}
                                type="button"
                                role="tab"
                                aria-selected={isActive}
                                data-testid={`route-tab-${m}`}
                                onClick={() => {
                                  setActiveRouteTab(m);
                                  setRouteSearch('');
                                }}
                                className={`flex min-w-0 items-center justify-center gap-1 rounded px-1.5 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                                  activeTransitModes.length > 3 ? 'h-7' : ''
                                } ${
                                  isActive
                                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                                }`}
                              >
                                <span className="truncate">{modeLabel}</span>
                                <span className="font-mono text-[10px] font-normal tabular-nums opacity-75">
                                  {selectedCount > 0 ? `${selectedCount}/${totalCount}` : totalCount}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      <div className="relative">
                        <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          value={routeSearch}
                          onChange={(e) => setRouteSearch(e.target.value)}
                          placeholder="Traži liniju (npr. 6, 268)..."
                          aria-label={`Pretraži linije: ${getModeLabel(effectiveRouteTab, customSystems)}`}
                          data-testid="route-search-input"
                          className="h-8 w-full rounded border border-slate-300 bg-white pr-7 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#0B57D0] focus:outline-none focus:ring-2 focus:ring-[#0B57D0]/15 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                        />
                        {routeSearch && (
                          <button
                            type="button"
                            aria-label="Očisti pretragu linija"
                            onClick={() => setRouteSearch('')}
                            className="absolute top-1/2 right-1 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="tabular-nums">
                          {currentTabSelected.length === 0
                            ? `Aktivne sve linije (${routesByMode[effectiveRouteTab]?.length ?? 0})`
                            : `Odabrano ${currentTabSelected.length} od ${routesByMode[effectiveRouteTab]?.length ?? 0}`}
                        </span>
                        {currentTabSelected.length > 0 && (
                          <button
                            type="button"
                            onClick={() => onClearRoutesForMode(effectiveRouteTab)}
                            className="font-medium text-[#0B57D0] hover:underline dark:text-blue-400"
                          >
                            Sve linije
                          </button>
                        )}
                      </div>

                      <div className="max-h-48 overflow-y-auto rounded border border-slate-200/80 divide-y divide-slate-100 dark:border-slate-800 dark:divide-slate-800">
                        {filteredTabRoutes.length === 0 ? (
                          <p className="px-2.5 py-3 text-center text-[11px] text-slate-500 dark:text-slate-400">
                            Nema pronađenih linija.
                          </p>
                        ) : (
                          filteredTabRoutes.map((route) => {
                            const isSelected = currentTabSelected.includes(route.shortName);
                            const badgeClass = getTransitBadgeClass(effectiveRouteTab, customSystems);
                            const modeLabel = getModeLabel(effectiveRouteTab, customSystems);
                            return (
                              <button
                                key={`${effectiveRouteTab}:${route.shortName}`}
                                type="button"
                                role="checkbox"
                                aria-checked={isSelected}
                                data-testid={`route-option-${effectiveRouteTab}-${route.shortName}`}
                                onClick={() => onToggleRoute(effectiveRouteTab, route.shortName)}
                                className={`flex w-full items-center gap-2 px-2 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-[#0B57D0] ${
                                  isSelected
                                    ? 'bg-[#0B57D0]/8 dark:bg-blue-500/15'
                                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/70'
                                }`}
                              >
                                <span
                                  className={`inline-flex min-w-[2.6rem] shrink-0 items-center justify-center rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${badgeClass}`}
                                >
                                  {route.shortName}
                                </span>
                                <span className="min-w-0 flex-1 truncate text-[11px] text-slate-700 dark:text-slate-200">
                                  {route.longName || `${modeLabel} ${route.shortName}`}
                                </span>
                                <span
                                  className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                    isSelected
                                      ? 'border-[#0B57D0] bg-[#0B57D0] text-white'
                                      : 'border-slate-300 dark:border-slate-600'
                                  }`}
                                  aria-hidden="true"
                                >
                                  {isSelected && <Check className="h-3 w-3 stroke-[2.75]" />}
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>

                    </div>
                  )}
                </div>
              )}
            </>
          )}

          <div className="mt-2.5 border-t border-slate-100 pt-2.5 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <label className="flex min-w-0 cursor-pointer items-center gap-2 text-[11px] leading-snug text-slate-700 select-none dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={limitDetour}
                  onChange={(e) => onToggleLimitDetour(e.target.checked)}
                  data-testid="limit-detour-checkbox"
                  className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 accent-[#0B57D0] dark:border-slate-600"
                />
                <span className="truncate font-semibold">Odstupanje od zračne</span>
              </label>
              <span
                data-testid="detour-limit-value"
                className={`shrink-0 font-mono text-[11px] tabular-nums ${
                  limitDetour
                    ? 'font-semibold text-[#0B57D0] dark:text-blue-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {limitDetour ? `+${maxDetourPercent}%` : 'Sva putovanja'}
              </span>
            </div>
            <div className={`mt-1.5 transition-opacity ${limitDetour ? 'opacity-100' : 'opacity-65'}`}>
              <input
                id="max-detour-slider"
                type="range"
                aria-label="Najveće dopušteno odstupanje duljine putovanja od zračne udaljenosti (%)"
                data-testid="detour-percent-slider"
                min={MIN_MAX_DETOUR_PERCENT}
                max={MAX_MAX_DETOUR_PERCENT}
                step={1}
                value={maxDetourPercent}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  onChangeMaxDetourPercent(next);
                  if (!limitDetour) onToggleLimitDetour(true);
                }}
                className="iso-slider"
              />
              <div className="mt-1 flex items-center justify-between">
                {DETOUR_TICKS.map((tick) => {
                  const active = limitDetour && maxDetourPercent === tick;
                  return (
                    <button
                      key={tick}
                      type="button"
                      data-testid={`detour-tick-${tick}`}
                      onClick={() => {
                        onChangeMaxDetourPercent(tick);
                        if (!limitDetour) onToggleLimitDetour(true);
                      }}
                      className={`font-mono text-[10px] tabular-nums transition-colors ${
                        active
                          ? 'font-semibold text-[#0B57D0] dark:text-blue-400'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {tick}%
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* 3. Vrijeme polaska i domet */}
        <section className="space-y-4 px-5 py-4">
          <div className="space-y-3">
            <div>
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Vremenski okvir (vršni sat)
              </span>
              <div
                className="mt-1.5 grid h-9 grid-cols-3 rounded-md border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800"
                role="group"
                aria-label="Odabir vršnog sata"
                data-testid="time-window-preset-group"
              >
                <button
                  type="button"
                  aria-pressed={timeWindowPreset === 'morning_peak'}
                  data-testid="preset-morning-peak"
                  onClick={() => onChangeTimeWindowPreset('morning_peak')}
                  className={`rounded px-1 text-[10px] font-semibold whitespace-nowrap transition-colors ${
                    timeWindowPreset === 'morning_peak'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  07:30–08:30
                </button>
                <button
                  type="button"
                  aria-pressed={timeWindowPreset === 'afternoon_peak'}
                  data-testid="preset-afternoon-peak"
                  onClick={() => onChangeTimeWindowPreset('afternoon_peak')}
                  className={`rounded px-1 text-[10px] font-semibold whitespace-nowrap transition-colors ${
                    timeWindowPreset === 'afternoon_peak'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  16:00–17:00
                </button>
                <button
                  type="button"
                  aria-pressed={timeWindowPreset === 'custom'}
                  data-testid="preset-custom"
                  onClick={() => onChangeTimeWindowPreset('custom')}
                  className={`rounded px-1 text-[10px] font-semibold whitespace-nowrap transition-colors ${
                    timeWindowPreset === 'custom'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  Prilagođeno
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="departure-time-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Vrijeme polaska
                </label>
                <input
                  id="departure-time-input"
                  type="time"
                  value={departureTime}
                  onChange={(e) => onChangeDepartureTime(e.target.value || '08:00')}
                  className="mt-1.5 h-10 w-full rounded-md border border-slate-300 bg-white px-2.5 font-mono text-sm tabular-nums text-slate-900 focus:border-[#0B57D0] focus:outline-none focus:ring-2 focus:ring-[#0B57D0]/15 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Režim dana
                </span>
                <div
                  className="mt-1.5 grid h-10 grid-cols-2 rounded-md border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800"
                  role="group"
                  aria-label="Režim dana"
                >
                  <button
                    type="button"
                    aria-pressed={regime === 'WD'}
                    onClick={() => onChangeRegime('WD')}
                    className={`rounded text-xs font-semibold whitespace-nowrap transition-colors ${
                      regime === 'WD'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    Radni
                  </button>
                  <button
                    type="button"
                    aria-pressed={regime === 'WE'}
                    onClick={() => onChangeRegime('WE')}
                    className={`rounded text-xs font-semibold whitespace-nowrap transition-colors ${
                      regime === 'WE'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    Vikend
                  </button>
                </div>
              </div>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {regimeInfo.label}
            </p>
            <p
              className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400"
              data-testid="departure-window-hint"
            >
              Prosjek polazaka: {departureWindowLabel} · {departureSampleDesc}
            </p>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="max-minutes-slider"
                className="text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Maksimalno vrijeme
              </label>
              <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white">
                {maxMinutes} min
              </span>
            </div>
            <input
              id="max-minutes-slider"
              type="range"
              min={MIN_TRAVEL_MINUTES}
              max={MAX_TRAVEL_MINUTES}
              step={5}
              value={maxMinutes}
              onChange={(e) => onChangeMaxMinutes(Number(e.target.value))}
              className="iso-slider mt-2"
            />
            <div className="mt-1.5 flex items-center justify-between">
              {RANGE_TICKS.map((tick) => (
                <button
                  key={tick}
                  type="button"
                  onClick={() => onChangeMaxMinutes(tick)}
                  className={`font-mono text-[11px] tabular-nums transition-colors ${
                    maxMinutes === tick
                      ? 'font-semibold text-[#0B57D0] dark:text-blue-400'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {tick}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Brza poveznica za generalizirane troškove i izvore u Postavkama */}
        <section className="px-5 py-3">
          <button
            type="button"
            onClick={() => openSettingsSection('costs')}
            data-testid="trips-open-settings-link"
            className="flex w-full items-center justify-between gap-2 text-left text-[11px] text-slate-500 transition-colors hover:text-[#0B57D0] dark:text-slate-400 dark:hover:text-blue-400"
          >
            <span className="truncate">
              Troškovi i izvori podataka (GTFS, GBFS, Google)
            </span>
            <span className="shrink-0 font-semibold whitespace-nowrap">Postavke →</span>
          </button>
        </section>
      </div>
      )}
    </aside>
  );
}
