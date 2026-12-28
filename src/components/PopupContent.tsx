import { ChevronDown, ChevronRight, MapPin, Route, X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  BAND_SWATCH_CLASSES,
  computeAverageSpeedKmh,
  formatAverageSpeedHr,
  formatCoords,
  formatDetourPercentHr,
  formatDistanceHr,
  formatMinutesHr,
  getBandForMinutes,
} from '../lib/bands';
import {
  getModeLabel,
  getTransitBadgeClass,
  getTransitDotClass,
  isAnyTransitMode,
} from '../lib/customGtfs';
import { formatDistanceWeightHr } from '../lib/travelSettings';
import type {
  CustomGtfsSystemMeta,
  ModeBreakdown,
  PointEstimate,
  SharedTransitMode,
} from '../lib/types';

export function getBreakdownKey(b: ModeBreakdown, idx: number): string {
  return b.key ?? `${b.mode}-${idx}`;
}

/** Vraća aktivno odabranu opciju putovanja ili najpovoljniju dostupnu ako ključ više ne postoji */
export function resolveActiveBreakdown(
  estimate: PointEstimate | null,
  selectedKey: string | null
): { breakdown: ModeBreakdown | null; key: string } {
  if (!estimate || estimate.breakdowns.length === 0) {
    return { breakdown: null, key: '' };
  }
  if (selectedKey) {
    const idx = estimate.breakdowns.findIndex((b, i) => getBreakdownKey(b, i) === selectedKey);
    if (idx >= 0) {
      return { breakdown: estimate.breakdowns[idx], key: selectedKey };
    }
  }
  return { breakdown: estimate.breakdowns[0], key: getBreakdownKey(estimate.breakdowns[0], 0) };
}

function formatCostHr(value: number): string {
  return `${value.toFixed(1).replace('.', ',')}`;
}

function formatOptionsCountHr(count: number): string {
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod10 === 1 && mod100 !== 11) return `${count} opcija`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} opcije`;
  return `${count} opcija`;
}

function formatStopsCountHr(count: number): string {
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod10 === 1 && mod100 !== 11) return `${count} stajalište`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} stajališta`;
  return `${count} stajališta`;
}

function getBreakdownModeKey(b: ModeBreakdown, idx: number): string {
  return b.modeKey ?? getBreakdownKey(b, idx).split('#')[0];
}

function formatBreakdownOptionTitle(
  b: ModeBreakdown,
  customSystems?: CustomGtfsSystemMeta[]
): string {
  const label = b.label ?? getModeLabel(b.mode, customSystems);
  return b.variantLabel ? `${label} (${b.variantLabel})` : label;
}

interface PopupContentProps {
  estimate: PointEstimate;
  maxMinutes: number;
  gtfsSourceLabel: string;
  customSystems?: CustomGtfsSystemMeta[];
  bajsSystemLabel?: string;
  snappedRouteKm?: number | null;
  selectedKey?: string | null;
  onSelectKey?: (key: string) => void;
  detailsOpen?: boolean;
  onOpenDetails?: () => void;
  onFitRoute?: () => void;
  onClose?: () => void;
  onSetOrigin: (lat: number, lng: number) => void;
}

/** Kompaktna kartica na karti s padajućim izbornikom usporedbe načina koji otvara desnu karticu detalja */
export function PopupContent({
  estimate,
  maxMinutes,
  gtfsSourceLabel,
  customSystems,
  snappedRouteKm,
  selectedKey,
  onSelectKey,
  detailsOpen = false,
  onOpenDetails,
  onFitRoute,
  onClose,
  onSetOrigin,
}: PopupContentProps) {
  const [internalSelectedKey, setInternalSelectedKey] = useState<string | null>(null);
  const lastEstimateRef = useRef(estimate);
  const isControlled = onSelectKey !== undefined;
  if (!isControlled && lastEstimateRef.current !== estimate) {
    lastEstimateRef.current = estimate;
    if (internalSelectedKey !== null) setInternalSelectedKey(null);
  }

  const effectiveSelectedKey = isControlled ? (selectedKey ?? null) : internalSelectedKey;
  const handleSelectKey = onSelectKey ?? setInternalSelectedKey;

  const { breakdown: activeBreakdown, key: activeKey } = resolveActiveBreakdown(
    estimate,
    effectiveSelectedKey
  );

  const activeBand = activeBreakdown
    ? getBandForMinutes(activeBreakdown.minutes, maxMinutes)
    : estimate.band;

  const activeMode = activeBreakdown?.mode ?? estimate.bestMode;
  const activeLabel = activeBreakdown?.label ?? getModeLabel(activeMode, customSystems);
  const activeVariantLabel = activeBreakdown?.variantLabel;
  const activeIdx = activeBreakdown ? estimate.breakdowns.indexOf(activeBreakdown) : -1;
  const activeModeKey =
    activeBreakdown && activeIdx >= 0
      ? getBreakdownModeKey(activeBreakdown, activeIdx)
      : undefined;
  const activeModeVariantCount = activeModeKey
    ? estimate.breakdowns.filter((b, i) => getBreakdownModeKey(b, i) === activeModeKey).length
    : 0;
  const isTransit =
    isAnyTransitMode(activeMode) ||
    Boolean(activeBreakdown?.usedTransitModes && activeBreakdown.usedTransitModes.length > 0);
  const activeTravelDistanceKm = activeBreakdown?.travelDistanceKm ?? estimate.bestTravelDistanceKm;
  const activeTRealMin = activeBreakdown?.tRealMin ?? activeBreakdown?.minutes ?? estimate.bestTRealMin ?? estimate.bestMinutes;
  const activeAvgSpeedKmh = computeAverageSpeedKmh(activeTravelDistanceKm, activeTRealMin);
  const activeTPercMin = activeBreakdown?.tPercMin ?? activeBreakdown?.costScore ?? estimate.bestTPercMin ?? estimate.bestCostScore;
  const activeWalkDistanceM = activeBreakdown?.walkDistanceM;
  const activeTransfersCount = activeBreakdown?.transfersCount;
  const excludedBreakdowns = estimate.excludedBreakdowns ?? [];
  const detourLimitPct =
    estimate.maxDetourPercent ??
    (estimate.maxAllowedDistanceKm !== undefined && estimate.distanceKm > 1e-6
      ? Math.round((estimate.maxAllowedDistanceKm / estimate.distanceKm - 1) * 100)
      : null);
  const showSnappedDistance =
    snappedRouteKm != null &&
    Number.isFinite(snappedRouteKm) &&
    activeTravelDistanceKm !== undefined &&
    Math.abs(snappedRouteKm - activeTravelDistanceKm) >= 0.25;

  return (
    <div
      className="relative max-h-[inherit] overflow-y-auto p-3 text-slate-900 dark:text-slate-100"
      data-testid="zone-popup"
    >
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Zatvori sažetak točke"
          data-testid="close-route-popup"
          className="absolute top-2.5 right-2.5 flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-[#0B57D0] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      )}

      <div className="flex items-center gap-2 pr-8 text-xs text-slate-500 dark:text-slate-400">
        {activeBand && (
          <span
            className={`inline-block h-3 w-3 shrink-0 rounded-[3px] border border-black/20 dark:border-white/25 ${
              BAND_SWATCH_CLASSES[activeBand.index] ?? 'bg-slate-500'
            }`}
            aria-hidden="true"
          />
        )}
        <span className="font-mono tabular-nums">
          {activeBand ? activeBand.label : `Izvan ${maxMinutes} min`}
        </span>
      </div>

      <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span
          className="font-mono text-2xl font-semibold tracking-tight tabular-nums text-slate-900 dark:text-white"
          data-testid="popup-t-real"
        >
          {formatMinutesHr(activeTRealMin)}
        </span>
        {activeTravelDistanceKm !== undefined && (
          <>
            <span aria-hidden="true" className="text-sm text-slate-300 dark:text-slate-600">
              ·
            </span>
            <span
              className="font-mono text-sm font-semibold tabular-nums text-slate-600 dark:text-slate-300"
              data-testid="popup-travel-distance"
            >
              {formatDistanceHr(activeTravelDistanceKm)}
            </span>
          </>
        )}
        {activeAvgSpeedKmh !== null && (
          <>
            <span aria-hidden="true" className="text-sm text-slate-300 dark:text-slate-600">
              ·
            </span>
            <span
              className="font-mono text-sm font-semibold tabular-nums text-slate-600 dark:text-slate-300"
              data-testid="popup-avg-speed"
            >
              {formatAverageSpeedHr(activeAvgSpeedKmh)}
            </span>
          </>
        )}
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
          {activeBreakdown?.modeBreakdown ?? activeLabel}
          {activeVariantLabel ? ` · ${activeVariantLabel}` : ''}
        </span>
      </div>

      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
        {activeTPercMin !== undefined && (
          <span className="font-mono tabular-nums" data-testid="popup-cost-score">
            T_perc {formatCostHr(activeTPercMin)} min
          </span>
        )}
        {activeTransfersCount !== undefined && isTransit && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {activeTransfersCount} presj.
            </span>
          </>
        )}
        {activeWalkDistanceM !== undefined && activeWalkDistanceM > 0 && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {activeWalkDistanceM} m hoda
            </span>
          </>
        )}
        <span aria-hidden="true">·</span>
        <span className="font-mono tabular-nums">
          {estimate.distanceKm.toFixed(2).replace('.', ',')} km zračno
        </span>
        {estimate.maxAllowedDistanceKm !== undefined && detourLimitPct !== null && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              maks. +{detourLimitPct}%
            </span>
          </>
        )}
        {showSnappedDistance && snappedRouteKm != null && (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums" data-testid="popup-snapped-distance">
              po mreži {formatDistanceHr(snappedRouteKm)}
            </span>
          </>
        )}
      </div>

      {/* Padajući izbornik za usporedbu načina — odabir otvara desnu karticu detalja */}
      <div
        className="mt-2.5 border-t border-slate-200 pt-2.5 dark:border-slate-700"
        data-testid="popup-comparisons"
      >
        <div className="mb-1 flex items-center justify-between gap-2">
          <label
            htmlFor="mode-comparison-select"
            className="text-[11px] font-semibold text-slate-700 dark:text-slate-300"
          >
            Usporedba načina i kombinacija
          </label>
          <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
            {formatOptionsCountHr(estimate.breakdowns.length)}
          </span>
        </div>

        <select
          id="mode-comparison-select"
          value={activeKey}
          data-testid="mode-comparison-select"
          onChange={(e) => {
            const nextKey = e.target.value;
            if (!nextKey) return;
            handleSelectKey(nextKey);
            onOpenDetails?.();
          }}
          className="h-9 w-full cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900 transition-colors hover:border-slate-400 focus:border-[#0B57D0] focus:outline-none focus:ring-2 focus:ring-[#0B57D0]/15 dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100"
        >
          {estimate.breakdowns.map((b, idx) => {
            const key = getBreakdownKey(b, idx);
            const tReal = b.tRealMin ?? b.minutes;
            const tPerc = b.tPercMin ?? b.costScore;
            const within = tReal <= maxMinutes;
            const title = formatBreakdownOptionTitle(b, customSystems);
            const timeText = within ? formatMinutesHr(tReal) : `> ${maxMinutes} min`;
            const percText = tPerc !== undefined ? ` · T_perc ${formatCostHr(tPerc)}` : '';
            const distText =
              b.travelDistanceKm !== undefined ? ` · ${formatDistanceHr(b.travelDistanceKm)}` : '';
            const avgSpeed = computeAverageSpeedKmh(b.travelDistanceKm, tReal);
            const speedText = avgSpeed !== null ? ` · ${formatAverageSpeedHr(avgSpeed)}` : '';
            return (
              <option key={key} value={key}>
                {title} — {timeText}
                {distText}
                {speedText}
                {percText}
              </option>
            );
          })}
          {excludedBreakdowns.length > 0 && (
            <optgroup
              label={`Isključeno (> +${detourLimitPct ?? 0}%)`}
              data-testid="popup-excluded-comparisons"
            >
              {excludedBreakdowns.map((b, idx) => {
                const key = `excl-${getBreakdownKey(b, idx)}`;
                const within = b.minutes <= maxMinutes;
                const label = b.label ?? getModeLabel(b.mode, customSystems);
                const timeText = within ? formatMinutesHr(b.minutes) : `> ${maxMinutes} min`;
                const distText =
                  b.travelDistanceKm !== undefined ? ` · ${formatDistanceHr(b.travelDistanceKm)}` : '';
                const avgSpeed = computeAverageSpeedKmh(b.travelDistanceKm, b.tRealMin ?? b.minutes);
                const speedText = avgSpeed !== null ? ` · ${formatAverageSpeedHr(avgSpeed)}` : '';
                const detourText =
                  b.travelDistanceKm !== undefined
                    ? ` (${formatDetourPercentHr(
                        b.travelDistanceKm,
                        estimate.distanceKm,
                        detourLimitPct ?? 20
                      )})`
                    : '';
                return (
                  <option key={key} value={key} disabled>
                    {label} — {timeText}
                    {distText}
                    {speedText}
                    {detourText}
                  </option>
                );
              })}
            </optgroup>
          )}
        </select>

        {activeModeVariantCount > 1 && (
          <p className="mt-1.5 text-[10px] text-slate-500 dark:text-slate-400" data-testid="popup-variant-count">
            Dostupno {activeModeVariantCount} kombinacije za {activeLabel}
          </p>
        )}

        {onOpenDetails && (
          <button
            type="button"
            onClick={onOpenDetails}
            data-testid="open-trip-details-button"
            aria-expanded={detailsOpen}
            className="mt-2 inline-flex h-8 w-full items-center justify-between gap-2 rounded-md border border-[#0B57D0]/30 bg-[#0B57D0]/6 px-2.5 text-xs font-semibold text-[#0B57D0] transition-colors hover:border-[#0B57D0] hover:bg-[#0B57D0]/12 focus-visible:outline-2 focus-visible:outline-[#0B57D0] dark:border-blue-400/35 dark:bg-blue-500/12 dark:text-blue-300 dark:hover:border-blue-400"
          >
            <span>{detailsOpen ? 'Detalji otvoreni s desne strane' : 'Prikaži detalje putovanja'}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
          </button>
        )}
      </div>

      {isTransit && (
        <p className="mt-2 truncate text-[10px] text-slate-500 dark:text-slate-400">
          {gtfsSourceLabel}
          {activeBreakdown?.windowRangeLabel ? ` · Prosjek ${activeBreakdown.windowRangeLabel}` : ''}
        </p>
      )}
      <div className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-400 dark:text-slate-500">
        {formatCoords(estimate.lat, estimate.lng)}
      </div>

      <div className="mt-2.5 flex items-center gap-1.5">
        {onFitRoute && (
          <button
            type="button"
            onClick={onFitRoute}
            data-testid="fit-route-button"
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-[#0B57D0] hover:text-[#0B57D0] focus-visible:outline-2 focus-visible:outline-[#0B57D0] dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-400 dark:hover:text-blue-300"
          >
            <Route className="h-3.5 w-3.5 shrink-0" />
            <span className="whitespace-nowrap">Prikaži rutu</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => onSetOrigin(estimate.lat, estimate.lng)}
          className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:border-[#0B57D0] hover:bg-[#0B57D0]/5 hover:text-[#0B57D0] focus-visible:outline-2 focus-visible:outline-[#0B57D0] dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:border-blue-400 dark:hover:text-blue-300"
        >
          <MapPin className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate whitespace-nowrap">Postavi kao polazište</span>
        </button>
      </div>
    </div>
  );
}

interface TripDetailsDrawerProps {
  estimate: PointEstimate;
  maxMinutes: number;
  gtfsSourceLabel: string;
  customSystems?: CustomGtfsSystemMeta[];
  bajsSystemLabel?: string;
  snappedRouteKm?: number | null;
  selectedKey?: string | null;
  onSelectKey: (key: string) => void;
  onFitRoute?: () => void;
  onClose: () => void;
  onSetOrigin: (lat: number, lng: number) => void;
}

/** Dodatna desna kartica s potpunim detaljima odabranog putovanja (koraci, raspodjela, 15-min prozor, trošak) */
export function TripDetailsDrawer({
  estimate,
  maxMinutes,
  gtfsSourceLabel,
  customSystems,
  bajsSystemLabel,
  snappedRouteKm,
  selectedKey,
  onSelectKey,
  onFitRoute,
  onClose,
  onSetOrigin,
}: TripDetailsDrawerProps) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [stopsExpanded, setStopsExpanded] = useState(true);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const { breakdown: activeBreakdown, key: activeKey } = resolveActiveBreakdown(
    estimate,
    selectedKey ?? null
  );

  const activeBand = activeBreakdown
    ? getBandForMinutes(activeBreakdown.minutes, maxMinutes)
    : estimate.band;
  const activeMode = activeBreakdown?.mode ?? estimate.bestMode;
  const activeLabel = activeBreakdown?.label ?? getModeLabel(activeMode, customSystems);
  const activeVariantLabel = activeBreakdown?.variantLabel;
  const activeIdx = activeBreakdown ? estimate.breakdowns.indexOf(activeBreakdown) : -1;
  const activeModeKey =
    activeBreakdown && activeIdx >= 0
      ? getBreakdownModeKey(activeBreakdown, activeIdx)
      : undefined;
  const sameModeVariants = activeModeKey
    ? estimate.breakdowns
        .map((b, idx) => ({ breakdown: b, key: getBreakdownKey(b, idx), idx }))
        .filter(({ breakdown, idx }) => getBreakdownModeKey(breakdown, idx) === activeModeKey)
    : [];
  const isTransit =
    isAnyTransitMode(activeMode) ||
    Boolean(activeBreakdown?.usedTransitModes && activeBreakdown.usedTransitModes.length > 0);
  const usesBajs = Boolean(activeBreakdown?.bajsUsed || activeMode === 'bajs');
  const hasCombinedModeSummary = Boolean(
    activeBreakdown?.transitModeSummaries && activeBreakdown.transitModeSummaries.length >= 2
  );
  const activeTravelDistanceKm = activeBreakdown?.travelDistanceKm ?? estimate.bestTravelDistanceKm;
  const activeTRealMin = activeBreakdown?.tRealMin ?? activeBreakdown?.minutes ?? estimate.bestTRealMin ?? estimate.bestMinutes;
  const activeAvgSpeedKmh = computeAverageSpeedKmh(activeTravelDistanceKm, activeTRealMin);
  const activeTPercMin = activeBreakdown?.tPercMin ?? activeBreakdown?.costScore ?? estimate.bestTPercMin ?? estimate.bestCostScore;
  const activeTransfersCount = activeBreakdown?.transfersCount ?? 0;
  const activeWalkDistanceM = activeBreakdown?.walkDistanceM;
  const alpha = estimate.distanceWeightMinPerKm;
  const detourLimitPct =
    estimate.maxDetourPercent ??
    (estimate.maxAllowedDistanceKm !== undefined && estimate.distanceKm > 1e-6
      ? Math.round((estimate.maxAllowedDistanceKm / estimate.distanceKm - 1) * 100)
      : null);
  const detourPct =
    activeTravelDistanceKm !== undefined && estimate.distanceKm > 1e-6
      ? Math.round((activeTravelDistanceKm / estimate.distanceKm - 1) * 100)
      : null;
  const showSnappedDistance =
    snappedRouteKm != null &&
    Number.isFinite(snappedRouteKm) &&
    activeTravelDistanceKm !== undefined &&
    Math.abs(snappedRouteKm - activeTravelDistanceKm) >= 0.25;
  const transitStopLegs = (activeBreakdown?.route?.segments ?? []).filter(
    (seg): seg is typeof seg & { mode: SharedTransitMode } =>
      seg.kind === 'ride' &&
      seg.stops !== undefined &&
      seg.stops.length >= 2 &&
      (seg.mode === 'bajs' || isAnyTransitMode(seg.mode))
  );
  const totalLegStopsCount = transitStopLegs.reduce(
    (sum, seg) => sum + (seg.stops?.length ?? 0),
    0
  );

  return (
    <aside
      aria-label="Detalji odabranog putovanja"
      data-testid="trip-details-drawer"
      className="pointer-events-auto absolute right-3 bottom-3 left-3 z-[830] flex max-h-[min(64vh,540px)] flex-col overflow-hidden rounded-[10px] border border-slate-200 bg-white/98 shadow-[0_14px_32px_-6px_rgba(15,23,42,0.24),0_6px_12px_-4px_rgba(15,23,42,0.12)] backdrop-blur-[2px] sm:top-16 sm:right-3 sm:bottom-auto sm:left-auto sm:max-h-[min(740px,calc(100vh-5.25rem))] sm:w-[368px] lg:top-3 lg:max-h-[min(760px,calc(100vh-1.5rem))] dark:border-slate-700 dark:bg-slate-900/98"
    >
      {/* Zaglavlje desne kartice */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
        <div className="min-w-0">
          <h2 className="truncate text-xs font-bold tracking-tight text-slate-900 dark:text-white">
            Detalji putovanja
          </h2>
          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
            {activeLabel}
            {activeVariantLabel ? ` · ${activeVariantLabel}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Zatvori karticu detalja putovanja"
          data-testid="close-trip-details"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-[#0B57D0] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Tijelo desne kartice */}
      <div className="flex-1 space-y-2.5 overflow-y-auto px-3.5 py-3 text-slate-900 dark:text-slate-100">
        {/* Brza promjena načina unutar kartice detalja */}
        {estimate.breakdowns.length > 1 && (
          <div>
            <label
              htmlFor="drawer-mode-select"
              className="sr-only"
            >
              Odaberi način putovanja
            </label>
            <select
              id="drawer-mode-select"
              value={activeKey}
              data-testid="drawer-mode-select"
              onChange={(e) => {
                if (e.target.value) onSelectKey(e.target.value);
              }}
              className="h-8 w-full cursor-pointer rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-medium text-slate-900 focus:border-[#0B57D0] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              {estimate.breakdowns.map((b, idx) => {
                const key = getBreakdownKey(b, idx);
                const title = formatBreakdownOptionTitle(b, customSystems);
                const tReal = b.tRealMin ?? b.minutes;
                const tPerc = b.tPercMin ?? b.costScore;
                const within = tReal <= maxMinutes;
                const avgSpeed = computeAverageSpeedKmh(b.travelDistanceKm, tReal);
                return (
                  <option key={key} value={key}>
                    {title} — {within ? formatMinutesHr(tReal) : `> ${maxMinutes} min`}
                    {b.travelDistanceKm !== undefined ? ` · ${formatDistanceHr(b.travelDistanceKm)}` : ''}
                    {avgSpeed !== null ? ` · ${formatAverageSpeedHr(avgSpeed)}` : ''}
                    {tPerc !== undefined ? ` · T_perc ${formatCostHr(tPerc)}` : ''}
                  </option>
                );
              })}
            </select>
          </div>
        )}

        {/* Ključne brojke */}
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            {activeBand && (
              <span
                className={`inline-block h-3 w-3 shrink-0 rounded-[3px] border border-black/20 dark:border-white/25 ${
                  BAND_SWATCH_CLASSES[activeBand.index] ?? 'bg-slate-500'
                }`}
                aria-hidden="true"
              />
            )}
            <span className="font-mono tabular-nums">
              {activeBand ? activeBand.label : `Izvan ${maxMinutes} min`}
            </span>
          </div>

          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span
              className="font-mono text-2xl font-semibold tracking-tight tabular-nums text-slate-900 dark:text-white"
              data-testid="drawer-travel-minutes"
            >
              {formatMinutesHr(activeTRealMin)}
            </span>
            {activeTravelDistanceKm !== undefined && (
              <>
                <span aria-hidden="true" className="text-sm text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span
                  className="font-mono text-sm font-semibold tabular-nums text-slate-600 dark:text-slate-300"
                  data-testid="drawer-travel-distance"
                >
                  {formatDistanceHr(activeTravelDistanceKm)}
                </span>
              </>
            )}
            {activeAvgSpeedKmh !== null && (
              <>
                <span aria-hidden="true" className="text-sm text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span
                  className="font-mono text-sm font-semibold tabular-nums text-slate-600 dark:text-slate-300"
                  data-testid="drawer-avg-speed"
                >
                  {formatAverageSpeedHr(activeAvgSpeedKmh)}
                </span>
              </>
            )}
          </div>

          {activeBreakdown?.summary && (
            <p className="mt-1 text-xs leading-snug text-slate-600 dark:text-slate-300">
              {activeBreakdown.summary.split(' · ')[0]}
            </p>
          )}
        </div>

        {/* Metrika stvarnog vremena (T_real), generaliziranog troška (T_perc), duljine, brzine, presjedanja i hoda */}
        <dl className="grid grid-cols-2 gap-2 rounded-md border border-slate-200 bg-slate-50/80 p-2.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/60">
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Stvarno vrijeme (T_real)</dt>
            <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
              {formatMinutesHr(activeTRealMin)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Generalizirani trošak (T_perc)</dt>
            <dd
              className="mt-0.5 font-mono font-semibold tabular-nums text-[#0B57D0] dark:text-blue-400"
              data-testid="drawer-cost-score"
            >
              {activeTPercMin !== undefined ? `${formatCostHr(activeTPercMin)} min` : '—'}
            </dd>
          </div>
          <div className="border-t border-slate-200/80 pt-1.5 dark:border-slate-700/80">
            <dt className="text-slate-500 dark:text-slate-400">Duljina putovanja</dt>
            <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
              {activeTravelDistanceKm !== undefined ? formatDistanceHr(activeTravelDistanceKm) : '—'}
            </dd>
          </div>
          <div className="border-t border-slate-200/80 pt-1.5 dark:border-slate-700/80">
            <dt className="text-slate-500 dark:text-slate-400">Prosječna brzina</dt>
            <dd
              className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white"
              data-testid="drawer-avg-speed-value"
            >
              {activeAvgSpeedKmh !== null ? formatAverageSpeedHr(activeAvgSpeedKmh) : '—'}
            </dd>
          </div>
          <div className="border-t border-slate-200/80 pt-1.5 dark:border-slate-700/80">
            <dt className="text-slate-500 dark:text-slate-400">Pješačenje ukupno</dt>
            <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
              {activeWalkDistanceM !== undefined ? `${activeWalkDistanceM} m` : '—'}
            </dd>
          </div>
          <div className="border-t border-slate-200/80 pt-1.5 dark:border-slate-700/80">
            <dt className="text-slate-500 dark:text-slate-400">Presjedanja</dt>
            <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
              {activeTransfersCount}
            </dd>
          </div>
          <div className="border-t border-slate-200/80 pt-1.5 dark:border-slate-700/80">
            <dt className="text-slate-500 dark:text-slate-400">Zračna udaljenost</dt>
            <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
              {estimate.distanceKm.toFixed(2).replace('.', ',')} km
            </dd>
          </div>
          <div className="border-t border-slate-200/80 pt-1.5 dark:border-slate-700/80">
            <dt className="text-slate-500 dark:text-slate-400">Odstupanje puta</dt>
            <dd className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
              {detourPct !== null ? `${detourPct >= 0 ? '+' : ''}${detourPct}%` : '—'}
              {detourLimitPct !== null && (
                <span className="font-normal text-slate-500 dark:text-slate-400">
                  {' '}/ +{detourLimitPct}%
                </span>
              )}
            </dd>
          </div>
          {activeBreakdown?.modeBreakdown && (
            <div className="col-span-2 border-t border-slate-200/80 pt-1.5 dark:border-slate-700/80">
              <dt className="text-slate-500 dark:text-slate-400">
                Struktura putovanja
                {alpha !== undefined ? ` (α = ${formatDistanceWeightHr(alpha)})` : ''}
              </dt>
              <dd className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                {activeBreakdown.modeBreakdown}
              </dd>
            </div>
          )}
        </dl>

        {/* Kombinacije istog načina prijevoza */}
        {sameModeVariants.length > 1 && (
          <div
            className="rounded-md border border-slate-200 bg-slate-50/70 p-2 dark:border-slate-700 dark:bg-slate-800/50"
            data-testid="drawer-same-mode-variants"
          >
            <div className="mb-1.5 flex items-center justify-between gap-2 px-0.5">
              <h3 className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                Kombinacije ({activeLabel})
              </h3>
              <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                {formatOptionsCountHr(sameModeVariants.length)}
              </span>
            </div>
            <div className="space-y-1">
              {sameModeVariants.map(({ breakdown: vb, key: vKey }) => {
                const selected = vKey === activeKey;
                const vReal = vb.tRealMin ?? vb.minutes;
                const vPerc = vb.tPercMin ?? vb.costScore;
                const vTransfers = vb.transfersCount ?? 0;
                const vWalkM = vb.walkDistanceM;
                const vAvgSpeed = computeAverageSpeedKmh(vb.travelDistanceKm, vReal);
                return (
                  <button
                    key={vKey}
                    type="button"
                    onClick={() => onSelectKey(vKey)}
                    aria-pressed={selected}
                    className={`flex w-full items-start justify-between gap-2 rounded border px-2 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-[#0B57D0] ${
                      selected
                        ? 'border-[#0B57D0] bg-[#0B57D0]/8 text-slate-900 dark:border-blue-400 dark:bg-blue-500/15 dark:text-white'
                        : 'border-slate-200/80 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900/70 dark:text-slate-200 dark:hover:border-slate-600'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[11px] font-semibold leading-tight">
                        {vb.variantLabel ?? vb.label ?? getModeLabel(vb.mode, customSystems)}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                        {vPerc !== undefined && <span>T_perc {formatCostHr(vPerc)}</span>}
                        {vb.travelDistanceKm !== undefined && (
                          <span>· {formatDistanceHr(vb.travelDistanceKm)}</span>
                        )}
                        {vAvgSpeed !== null && (
                          <span>· {formatAverageSpeedHr(vAvgSpeed)}</span>
                        )}
                        {vWalkM !== undefined && vWalkM > 0 && <span>· {vWalkM} m hoda</span>}
                        {isTransit && <span>· {vTransfers} presj.</span>}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-slate-900 dark:text-white">
                      {vReal <= maxMinutes ? formatMinutesHr(vReal) : `> ${maxMinutes} min`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Sažetak prozora polazaka */}
        {activeBreakdown?.windowRangeLabel && (
          <div
            className="rounded-md border border-[#0B57D0]/20 bg-[#0B57D0]/5 px-2.5 py-2 text-[11px] dark:border-blue-500/30 dark:bg-blue-950/30"
            data-testid="drawer-window-summary"
          >
            <div className="font-semibold text-[#0B57D0] dark:text-blue-300">
              Prosjek prozora polazaka ({activeBreakdown.windowRangeLabel})
            </div>
            <div className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-600 dark:text-slate-300">
              {activeBreakdown.windowSampleCount ?? 0} uzoraka
              {activeBreakdown.windowMinMinutes !== undefined &&
                activeBreakdown.windowMaxMinutes !== undefined &&
                ` · raspon ${formatMinutesHr(activeBreakdown.windowMinMinutes)} – ${formatMinutesHr(
                  activeBreakdown.windowMaxMinutes
                )}`}
            </div>
          </div>
        )}

        {/* Raspodjela po modovima */}
        {hasCombinedModeSummary && activeBreakdown?.transitModeSummaries && (
          <div
            className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-700 dark:bg-slate-800/80"
            data-testid="drawer-mode-summary"
          >
            <h3 className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
              Raspodjela po modovima
            </h3>
            <dl className="mt-1 space-y-1 text-[11px]">
              {activeBreakdown.transitModeSummaries.map((ms) => (
                <div key={ms.mode} className="flex items-center justify-between gap-2">
                  <dt className="flex min-w-0 flex-wrap items-center gap-1.5 text-slate-700 dark:text-slate-200">
                    <span
                      className={`inline-block h-2 w-2 shrink-0 rounded-full ${getTransitDotClass(ms.mode, customSystems)}`}
                      aria-hidden="true"
                    />
                    <span className="font-medium">{getModeLabel(ms.mode, customSystems)}</span>
                    <span className="flex flex-wrap items-center gap-1">
                      {ms.lines.map((line) => (
                        <span
                          key={line}
                          className={`rounded px-1 py-0 font-mono text-[10px] font-semibold leading-4 tabular-nums ${getTransitBadgeClass(ms.mode, customSystems)}`}
                        >
                          {line}
                        </span>
                      ))}
                      {ms.note && (
                        <span
                          className={`rounded px-1 py-0 font-mono text-[10px] font-semibold leading-4 tabular-nums ${getTransitBadgeClass(ms.mode, customSystems)}`}
                        >
                          {ms.note}
                        </span>
                      )}
                    </span>
                  </dt>
                  <dd className="shrink-0 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                    {formatMinutesHr(ms.rideMin)}
                    {ms.distanceKm !== undefined && (
                      <span className="font-normal text-slate-500 dark:text-slate-400">
                        {' '}· {formatDistanceHr(ms.distanceKm)}
                        {(() => {
                          const msSpeed = computeAverageSpeedKmh(ms.distanceKm, ms.rideMin);
                          return msSpeed !== null ? ` · ${formatAverageSpeedHr(msSpeed)}` : '';
                        })()}
                      </span>
                    )}
                  </dd>
                </div>
              ))}
              <div className="flex items-center justify-between gap-2 border-t border-slate-200/80 pt-1 dark:border-slate-700/80">
                <dt className="flex min-w-0 items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-slate-400 dark:bg-slate-500" aria-hidden="true" />
                  <span className="truncate">
                    {usesBajs ? 'Pješačenje (do/od stanica)' : 'Pješačenje (do i od stajališta)'}
                  </span>
                </dt>
                <dd className="shrink-0 font-mono font-medium tabular-nums text-slate-800 dark:text-slate-200">
                  {formatMinutesHr(activeBreakdown.totalWalkMin ?? 0)}
                  {activeBreakdown.totalWalkDistanceKm !== undefined && (
                    <span className="font-normal text-slate-500 dark:text-slate-400">
                      {' '}· {formatDistanceHr(activeBreakdown.totalWalkDistanceKm)}
                    </span>
                  )}
                </dd>
              </div>
              {(activeBreakdown.totalUnlockDockMin ?? 0) > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                    <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-[#6D28D9]/45" aria-hidden="true" />
                    <span>Preuzimanje i vraćanje (Bajs)</span>
                  </dt>
                  <dd className="shrink-0 font-mono font-medium tabular-nums text-slate-800 dark:text-slate-200">
                    {formatMinutesHr(activeBreakdown.totalUnlockDockMin ?? 0)}
                  </dd>
                </div>
              )}
              {(isTransit || (activeBreakdown.totalWaitTransferMin ?? 0) > 0) && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                    <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-slate-300 dark:bg-slate-600" aria-hidden="true" />
                    <span>Čekanje i presjedanje</span>
                  </dt>
                  <dd className="shrink-0 font-mono font-medium tabular-nums text-slate-800 dark:text-slate-200">
                    {formatMinutesHr(activeBreakdown.totalWaitTransferMin ?? 0)}
                  </dd>
                </div>
              )}
            </dl>
          </div>
        )}

        {/* Kronološki tijek putovanja */}
        {activeBreakdown?.steps && activeBreakdown.steps.length > 0 && (
          <div
            className="rounded-md bg-slate-50 px-2.5 py-2 dark:bg-slate-800/60"
            data-testid="popup-steps"
          >
            <h3 className="mb-1 text-[10px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
              Tijek putovanja
            </h3>
            <dl className="space-y-1 text-[11px]">
              {activeBreakdown.steps.map((step, idx) => {
                const isRide = step.kind === 'ride' && step.transitMode;
                const inlineDetail = Boolean(step.detail && (step.kind === 'wait' || step.kind === 'dock'));
                return (
                  <div key={`${step.label}-${idx}`} className="flex items-start justify-between gap-3">
                    <dt className="min-w-0">
                      <span
                        className={`flex items-center gap-1.5 ${
                          isRide
                            ? 'font-semibold text-slate-900 dark:text-white'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {isRide && step.transitMode && (
                          <span
                            className={`inline-block h-2 w-2 shrink-0 rounded-full ${getTransitDotClass(step.transitMode, customSystems)}`}
                            aria-hidden="true"
                          />
                        )}
                        <span className="truncate leading-snug">
                          {step.label}
                          {inlineDetail && (
                            <span className="font-normal text-slate-500 dark:text-slate-400">
                              {' '}· {step.detail}
                            </span>
                          )}
                        </span>
                      </span>
                      {step.detail && !inlineDetail && (
                        <span
                          className={`block truncate text-[10px] leading-tight text-slate-500 dark:text-slate-400 ${
                            isRide ? 'pl-3.5' : ''
                          }`}
                          title={step.detail}
                        >
                          {step.detail}
                        </span>
                      )}
                    </dt>
                    <dd
                      className={`shrink-0 text-right font-mono tabular-nums ${
                        isRide
                          ? 'font-semibold text-slate-900 dark:text-white'
                          : 'font-medium text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      <span className="block leading-snug">{formatMinutesHr(step.minutes)}</span>
                      {step.distanceKm !== undefined &&
                        (step.kind === 'walk' || step.kind === 'ride' || step.kind === 'transfer') && (
                          <span className="block text-[10px] leading-tight font-normal text-slate-500 dark:text-slate-400">
                            {formatDistanceHr(step.distanceKm)}
                          </span>
                        )}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </div>
        )}

        {/* Popis stajališta duž dionica javnog prijevoza na odabranoj ruti */}
        {transitStopLegs.length > 0 && (
          <div
            className="rounded-md border border-slate-200 bg-slate-50/70 px-2.5 py-2 dark:border-slate-700 dark:bg-slate-800/50"
            data-testid="drawer-route-stops"
          >
            <button
              type="button"
              onClick={() => setStopsExpanded((prev) => !prev)}
              aria-expanded={stopsExpanded}
              className="flex w-full items-center justify-between gap-2 text-left focus-visible:outline-2 focus-visible:outline-[#0B57D0]"
            >
              <span className="text-[10px] font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                Stajališta duž rute
              </span>
              <span className="flex items-center gap-1 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                <span>{formatStopsCountHr(totalLegStopsCount)}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-150 ${
                    stopsExpanded ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>

            {stopsExpanded && (
              <div className="mt-2 max-h-56 space-y-2.5 overflow-y-auto pr-1">
                {transitStopLegs.map((seg, legIdx) => {
                  const stops = seg.stops ?? [];
                  return (
                    <div key={`${seg.routeId ?? seg.mode}-${legIdx}`}>
                      <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                        <span className="flex min-w-0 items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                          <span
                            className={`inline-block h-2 w-2 shrink-0 rounded-full ${getTransitDotClass(seg.mode, customSystems)}`}
                            aria-hidden="true"
                          />
                          <span className="truncate">{seg.label ?? getModeLabel(seg.mode, customSystems)}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                          {formatStopsCountHr(stops.length)}
                        </span>
                      </div>
                      <ol className="relative ml-1 border-l-2 border-slate-300 pl-3.5 dark:border-slate-600">
                        {stops.map((st, sIdx) => {
                          const isEndpoint = sIdx === 0 || sIdx === stops.length - 1 || st.isEndpoint;
                          return (
                            <li
                              key={`${st.id}-${sIdx}`}
                              className="relative py-0.5 text-[11px] leading-snug"
                            >
                              <span
                                aria-hidden="true"
                                className={`absolute top-1/2 -translate-y-1/2 rounded-full ${
                                  isEndpoint
                                    ? `-left-[19px] h-2.5 w-2.5 border border-white shadow-xs dark:border-slate-900 ${getTransitDotClass(seg.mode, customSystems)}`
                                    : '-left-[17px] h-1.5 w-1.5 border border-slate-500 bg-white dark:border-slate-400 dark:bg-slate-900'
                                }`}
                              />
                              <span
                                className={
                                  isEndpoint
                                    ? 'font-semibold text-slate-900 dark:text-white'
                                    : 'text-slate-600 dark:text-slate-300'
                                }
                              >
                                {st.name}
                              </span>
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Izvor i dodatne napomene */}
        <div className="space-y-0.5 border-t border-slate-200 pt-2 text-[10px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
          {showSnappedDistance && snappedRouteKm != null && (
            <p className="font-mono tabular-nums">
              Duljina iscrtane rute po mreži: {formatDistanceHr(snappedRouteKm)}
            </p>
          )}
          {isTransit && <p className="truncate">GTFS izvor: {gtfsSourceLabel}</p>}
          {usesBajs && (
            <p>
              {(bajsSystemLabel ?? 'BAJS Zagreb').replace(/\s*\([^)]*\)\s*$/, '')} · spajanje na
              najbliže aktivno stajalište JPP unutar 300 m
            </p>
          )}
          <p className="font-mono tabular-nums text-slate-400 dark:text-slate-500">
            {formatCoords(estimate.lat, estimate.lng)}
          </p>
        </div>
      </div>

      {/* Podnožje s akcijama */}
      <div className="flex shrink-0 items-center gap-1.5 border-t border-slate-200 bg-white px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        {onFitRoute && (
          <button
            type="button"
            onClick={onFitRoute}
            data-testid="drawer-fit-route-button"
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border border-[#0B57D0]/30 bg-[#0B57D0]/8 px-2.5 py-1.5 text-xs font-semibold text-[#0B57D0] transition-colors hover:border-[#0B57D0] hover:bg-[#0B57D0]/15 focus-visible:outline-2 focus-visible:outline-[#0B57D0] dark:border-blue-400/35 dark:bg-blue-500/15 dark:text-blue-300 dark:hover:border-blue-400 dark:hover:bg-blue-500/25"
          >
            <Route className="h-3.5 w-3.5 shrink-0" />
            <span className="whitespace-nowrap">Prikaži rutu</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => onSetOrigin(estimate.lat, estimate.lng)}
          className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:border-[#0B57D0] hover:bg-[#0B57D0]/5 hover:text-[#0B57D0] focus-visible:outline-2 focus-visible:outline-[#0B57D0] dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:border-blue-400 dark:hover:text-blue-300"
        >
          <MapPin className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate whitespace-nowrap">Postavi kao polazište</span>
        </button>
      </div>
    </aside>
  );
}

interface RouteInspectorCardProps {
  onClose: () => void;
  escapeDisabled?: boolean;
  children: ReactNode;
}

/** Kompaktna plutajuća kartica sa sažetkom i padajućim izbornikom usporedbe načina */
export function RouteInspectorCard({
  onClose,
  escapeDisabled = false,
  children,
}: RouteInspectorCardProps) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const escapeDisabledRef = useRef(escapeDisabled);
  escapeDisabledRef.current = escapeDisabled;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !escapeDisabledRef.current) onCloseRef.current();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <aside
      aria-label="Sažetak točke i usporedba načina"
      className="pointer-events-auto absolute right-3 bottom-3 left-3 z-[820] max-h-[min(46vh,360px)] overflow-hidden rounded-[10px] border border-slate-200 bg-white/98 shadow-[0_12px_28px_-6px_rgba(15,23,42,0.2),0_4px_10px_-4px_rgba(15,23,42,0.1)] backdrop-blur-[2px] sm:top-16 sm:right-auto sm:bottom-auto sm:left-3 sm:max-h-[min(420px,calc(100vh-5.25rem))] sm:w-[336px] lg:top-3 dark:border-slate-700 dark:bg-slate-900/98"
    >
      {children}
    </aside>
  );
}
