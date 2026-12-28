import {
  AlertCircle,
  Bike,
  Check,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Link2,
  Loader2,
  MapPinned,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  TrainFront,
  Trash2,
  Unlink,
  Upload,
  X,
} from 'lucide-react';
import { type DragEvent, type FormEvent, type ReactNode, useId, useMemo, useRef, useState } from 'react';
import {
  BAJS_GBFS_BASE_URL,
  BAJS_SNAPSHOT_DISCLAIMER,
  BAJS_SYSTEM_INFO_URL,
  summarizeBajsDataset,
} from '../lib/bajsGbfs';
import { formatUnixTimeHr } from '../lib/bands';
import {
  CUSTOM_SYSTEM_COLORS,
  DEFAULT_CUSTOM_SYSTEM_COLOR,
  MAX_CUSTOM_GTFS_SYSTEMS,
  MAX_GTFS_UPLOAD_BYTES,
  formatBytesHr,
  formatIsoDateHr,
  getCustomColorOption,
  isSafeHttpUrlInput,
} from '../lib/customGtfs';
import {
  DEFAULT_ROUTING_CONFIG,
  areRoutingConfigsEqual,
} from '../lib/routingConfig';
import {
  normalizeGbfsBaseUrlInput,
} from '../lib/travelSettings';
import type {
  BajsDataset,
  CustomGtfsSystemMeta,
  GtfsSettingsPayload,
  RoutingConfig,
} from '../lib/types';
import { RoutingConfigPanel } from './RoutingConfigPanel';

export type SettingsSectionKey = 'costs' | 'gtfs' | 'gbfs' | 'google';

export type InitialAttachPayload =
  | { kind: 'none' }
  | { kind: 'zip'; file: File }
  | { kind: 'url'; url: string };

interface SettingsPanelProps {
  gtfsSettings: GtfsSettingsPayload | null;
  settingsLoading: boolean;
  settingsError: string | null;
  settingsNotice: string | null;
  busyKey: string | null;
  routingConfig: RoutingConfig;
  onChangeRoutingConfig: (next: RoutingConfig) => void;
  focusSection?: SettingsSectionKey | null;
  focusSeq?: number;
  onRefreshSettings: () => void;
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
  bajsDataset: BajsDataset | null;
  bajsLoading: boolean;
  bajsError: string | null;
  onRefreshBajs: () => void;
  onSaveGbfsUrl: (url: string) => Promise<{ ok: boolean; error?: string }>;
  onResetGbfsUrl: () => Promise<{ ok: boolean; error?: string }>;
  googleMapsConfigured: boolean;
  useGoogleTraffic: boolean;
  googleTrafficLoading: boolean;
  googleTrafficError: string | null;
  googleTrafficAnchorCount: number;
  googleTrafficStale: boolean;
  onToggleGoogleTraffic: (enabled: boolean) => void;
  onRefreshGoogleTraffic: () => void;
  autoRefreshOnStartup: boolean;
  lastDataRefreshAt: string | null;
  refreshingAllSources: boolean;
  onToggleAutoRefreshOnStartup: (enabled: boolean) => void;
  onRefreshAllSources: () => void;
}

interface OfficialSourceEditorProps {
  sourceKey: 'zet' | 'hzpp';
  title: string;
  activeUrl: string;
  defaultUrl: string;
  isCustomUrl: boolean;
  stopCount?: number;
  routeCount?: number;
  updatedAt?: string;
  busy: boolean;
  disabled: boolean;
  onSave: (key: 'zet' | 'hzpp', url: string) => Promise<{ ok: boolean; error?: string }>;
  onReset: (key: 'zet' | 'hzpp') => Promise<{ ok: boolean; error?: string }>;
}

function OfficialSourceEditor({
  sourceKey,
  title,
  activeUrl,
  defaultUrl,
  isCustomUrl,
  stopCount,
  routeCount,
  updatedAt,
  busy,
  disabled,
  onSave,
  onReset,
}: OfficialSourceEditorProps) {
  const [urlInput, setUrlInput] = useState(activeUrl);
  const [localError, setLocalError] = useState<string | null>(null);
  const lastActiveRef = useRef(activeUrl);
  if (lastActiveRef.current !== activeUrl) {
    lastActiveRef.current = activeUrl;
    setUrlInput(activeUrl);
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!isSafeHttpUrlInput(trimmed)) {
      setLocalError('Unesite ispravan HTTP ili HTTPS link na GTFS ZIP datoteku.');
      return;
    }
    setLocalError(null);
    const res = await onSave(sourceKey, trimmed);
    if (!res.ok && res.error) setLocalError(res.error);
  };

  const handleReset = async () => {
    setLocalError(null);
    const res = await onReset(sourceKey);
    if (!res.ok && res.error) {
      setLocalError(res.error);
    } else {
      setUrlInput(defaultUrl);
    }
  };

  const updatedLabel = formatIsoDateHr(updatedAt);

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/40"
      data-testid={`gtfs-source-card-${sourceKey}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="truncate text-xs font-semibold text-slate-900 dark:text-white">{title}</h3>
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
              isCustomUrl
                ? 'bg-[#0B57D0]/12 text-[#0B57D0] dark:bg-blue-500/20 dark:text-blue-300'
                : 'bg-slate-200/80 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
            }`}
          >
            {isCustomUrl ? 'Prilagođeni' : 'Zadani'}
          </span>
        </div>
        <a
          href={activeUrl}
          target="_blank"
          rel="noopener noreferrer"
          title="Otvori aktivni GTFS link"
          className="inline-flex shrink-0 items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
        >
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      {(stopCount !== undefined && routeCount !== undefined) && (
        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="font-mono tabular-nums">{stopCount}</span> stajališta ·{' '}
          <span className="font-mono tabular-nums">{routeCount}</span> linija
          {updatedLabel ? ` · ${updatedLabel}` : ''}
        </p>
      )}

      <label
        htmlFor={`gtfs-url-${sourceKey}`}
        className="mt-2 block text-[11px] font-medium text-slate-600 dark:text-slate-300"
      >
        URL adresa GTFS ZIP datoteke
      </label>
      <input
        id={`gtfs-url-${sourceKey}`}
        type="url"
        value={urlInput}
        onChange={(e) => {
          setUrlInput(e.target.value);
          if (localError) setLocalError(null);
        }}
        placeholder="https://..."
        autoComplete="off"
        data-testid={`gtfs-url-input-${sourceKey}`}
        className="mt-1 h-8 w-full rounded border border-slate-300 bg-white px-2.5 font-mono text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-[#0B57D0] focus:outline-none focus:ring-2 focus:ring-[#0B57D0]/15 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
      />

      <div className="mt-2 flex items-center gap-1.5">
        <button
          type="submit"
          disabled={disabled || busy}
          data-testid={`gtfs-url-save-${sourceKey}`}
          className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded border border-[#0B57D0] bg-[#0B57D0] px-2.5 text-[11px] font-semibold whitespace-nowrap text-white transition-colors hover:bg-[#0947AD] disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
          <span>Spremi i osvježi</span>
        </button>
        {isCustomUrl && (
          <button
            type="button"
            disabled={disabled || busy}
            onClick={handleReset}
            data-testid={`gtfs-url-reset-${sourceKey}`}
            title="Vrati zadani službeni link"
            className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2.5 text-[11px] font-semibold whitespace-nowrap text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Zadani</span>
          </button>
        )}
      </div>

      {localError && (
        <p role="alert" className="mt-1.5 flex items-start gap-1 text-[11px] text-red-700 dark:text-red-400">
          <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
          <span>{localError}</span>
        </p>
      )}
    </form>
  );
}

interface ColorPickerProps {
  value: string;
  onChange: (hex: string) => void;
  ariaLabel: string;
}

function ColorPicker({ value, onChange, ariaLabel }: ColorPickerProps) {
  const upper = value.toUpperCase();
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={ariaLabel}>
      {CUSTOM_SYSTEM_COLORS.map((opt) => {
        const selected = opt.hex.toUpperCase() === upper;
        return (
          <button
            key={opt.key}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={opt.label}
            title={opt.label}
            onClick={() => onChange(opt.hex)}
            className={`inline-flex h-6 w-6 items-center justify-center rounded-full transition-transform ${opt.dotClass} ${
              selected ? `ring-2 ring-offset-2 ring-offset-white dark:ring-offset-slate-900 ${opt.swatchRingClass} scale-105` : 'opacity-80 hover:opacity-100'
            }`}
          >
            {selected && <Check className="h-3.5 w-3.5 text-white stroke-[3]" />}
          </button>
        );
      })}
    </div>
  );
}

interface CustomSystemCardProps {
  system: CustomGtfsSystemMeta;
  busyKey: string | null;
  onUpdate: (id: string, name: string, color: string) => Promise<{ ok: boolean; error?: string }>;
  onUploadZip: (id: string, file: File) => Promise<{ ok: boolean; error?: string }>;
  onFetchUrl: (id: string, url: string) => Promise<{ ok: boolean; error?: string }>;
  onDetachData: (id: string) => Promise<{ ok: boolean; error?: string }>;
  onDelete: (id: string) => Promise<{ ok: boolean; error?: string }>;
}

function CustomSystemCard({
  system,
  busyKey,
  onUpdate,
  onUploadZip,
  onFetchUrl,
  onDetachData,
  onDelete,
}: CustomSystemCardProps) {
  const [editingMeta, setEditingMeta] = useState(false);
  const [editName, setEditName] = useState(system.name);
  const [editColor, setEditColor] = useState(system.color);
  const [attachOpen, setAttachOpen] = useState(false);
  const [attachMode, setAttachMode] = useState<'zip' | 'url'>('zip');
  const [attachUrl, setAttachUrl] = useState(system.sourceUrl ?? '');
  const [dragging, setDragging] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const instanceId = useId();
  const editNameInputId = `${instanceId}-edit-name`;
  const zipInputId = `${instanceId}-zip`;
  const colorOpt = getCustomColorOption(system.color);
  const isThisBusy = busyKey === `custom:${system.id}`;
  const anyBusy = busyKey !== null;

  const handleSaveMeta = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = editName.trim();
    if (!trimmed || trimmed.length > 32) {
      setLocalError('Naziv sustava mora imati između 1 i 32 znaka.');
      return;
    }
    setLocalError(null);
    const res = await onUpdate(system.id, trimmed, editColor);
    if (!res.ok) {
      setLocalError(res.error ?? 'Spremanje izmjena nije uspjelo.');
    } else {
      setEditingMeta(false);
    }
  };

  const handleFileChosen = async (file: File | null | undefined) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setLocalError('Odaberite GTFS datoteku u .zip formatu.');
      return;
    }
    if (file.size > MAX_GTFS_UPLOAD_BYTES) {
      setLocalError('Datoteka premašuje dopušteno ograničenje od 60 MB.');
      return;
    }
    setLocalError(null);
    const res = await onUploadZip(system.id, file);
    if (!res.ok) {
      setLocalError(res.error ?? 'Učitavanje ZIP datoteke nije uspjelo.');
    } else {
      setAttachOpen(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    void handleFileChosen(file);
  };

  const handleFetchSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = attachUrl.trim();
    if (!isSafeHttpUrlInput(trimmed)) {
      setLocalError('Unesite ispravan HTTP ili HTTPS link na GTFS ZIP datoteku.');
      return;
    }
    setLocalError(null);
    const res = await onFetchUrl(system.id, trimmed);
    if (!res.ok) {
      setLocalError(res.error ?? 'Dohvat GTFS linka nije uspio.');
    } else {
      setAttachOpen(false);
    }
  };

  const handleDetach = async () => {
    setLocalError(null);
    const res = await onDetachData(system.id);
    if (!res.ok) setLocalError(res.error ?? 'Uklanjanje GTFS zapisa nije uspjelo.');
  };

  const handleDelete = async () => {
    setLocalError(null);
    const res = await onDelete(system.id);
    if (!res.ok) {
      setLocalError(res.error ?? 'Brisanje sustava nije uspjelo.');
      setConfirmDelete(false);
    }
  };

  const updatedLabel = formatIsoDateHr(system.updatedAt);

  return (
    <div
      className="rounded-md border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900"
      data-testid={`custom-system-card-${system.id}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${colorOpt.dotClass}`}
              aria-hidden="true"
            />
            <h3 className="truncate text-xs font-semibold text-slate-900 dark:text-white">
              {system.name}
            </h3>
            <span
              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                system.hasData
                  ? 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                  : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
              }`}
            >
              {system.hasData ? 'Aktivan' : 'Bez GTFS-a'}
            </span>
          </div>

          {system.hasData ? (
            <div className="mt-1 space-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              <p>
                <span className="font-mono tabular-nums">{system.stopCount}</span> stajališta ·{' '}
                <span className="font-mono tabular-nums">{system.routeCount}</span> linija ·{' '}
                <span className="font-mono tabular-nums">{formatBytesHr(system.sizeBytes)}</span>
              </p>
              <p className="truncate">
                {system.sourceType === 'zip'
                  ? `ZIP: ${system.fileName ?? 'gtfs.zip'}`
                  : system.sourceType === 'url'
                  ? `Link: ${system.sourceUrl ?? ''}`
                  : ''}
                {updatedLabel ? ` · ${updatedLabel}` : ''}
              </p>
            </div>
          ) : (
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Nije pridružen GTFS zapis — gumb je zasivljen u izborniku.
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setEditName(system.name);
            setEditColor(system.color);
            setEditingMeta((prev) => !prev);
            setAttachOpen(false);
            setConfirmDelete(false);
            setLocalError(null);
          }}
          disabled={anyBusy}
          aria-label={`Uredi sustav ${system.name}`}
          title="Uredi naziv i boju"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
      </div>

      {editingMeta && (
        <form
          onSubmit={handleSaveMeta}
          className="mt-2.5 space-y-2 rounded border border-slate-200 bg-slate-50/80 p-2.5 dark:border-slate-700 dark:bg-slate-800/50"
        >
          <div>
            <label
              htmlFor={editNameInputId}
              className="block text-[11px] font-medium text-slate-600 dark:text-slate-300"
            >
              Naziv sustava
            </label>
            <input
              id={editNameInputId}
              type="text"
              maxLength={32}
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className="mt-1 h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-[#0B57D0] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
          <div>
            <span className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
              Boja oznake i linija
            </span>
            <ColorPicker
              value={editColor}
              onChange={setEditColor}
              ariaLabel={`Odaberi boju za sustav ${system.name}`}
            />
          </div>
          <div className="flex items-center gap-1.5 pt-0.5">
            <button
              type="submit"
              disabled={isThisBusy}
              className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded bg-[#0B57D0] px-2.5 text-[11px] font-semibold text-white hover:bg-[#0947AD] disabled:opacity-50"
            >
              {isThisBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
              <span>Spremi</span>
            </button>
            <button
              type="button"
              onClick={() => setEditingMeta(false)}
              className="inline-flex h-7 items-center justify-center rounded border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
            >
              Odustani
            </button>
          </div>
        </form>
      )}

      {attachOpen && (
        <div className="mt-2.5 space-y-2 rounded border border-slate-200 bg-slate-50/80 p-2.5 dark:border-slate-700 dark:bg-slate-800/50">
          <div className="grid h-7 grid-cols-2 rounded border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => {
                setAttachMode('zip');
                setLocalError(null);
              }}
              className={`rounded text-[11px] font-semibold transition-colors ${
                attachMode === 'zip'
                  ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
              }`}
            >
              ZIP datoteka
            </button>
            <button
              type="button"
              onClick={() => {
                setAttachMode('url');
                setLocalError(null);
              }}
              className={`rounded text-[11px] font-semibold transition-colors ${
                attachMode === 'url'
                  ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
              }`}
            >
              S linka (URL)
            </button>
          </div>

          {attachMode === 'zip' ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={`relative flex flex-col items-center justify-center rounded border border-dashed px-2.5 py-3 text-center transition-colors ${
                dragging
                  ? 'border-[#0B57D0] bg-[#0B57D0]/5 text-[#0B57D0]'
                  : 'border-slate-300 bg-white text-slate-600 hover:border-slate-400 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              <input
                id={zipInputId}
                type="file"
                accept=".zip,application/zip,application/x-zip-compressed"
                disabled={isThisBusy}
                aria-label={`Odaberite GTFS ZIP datoteku za ${system.name}`}
                data-testid={`custom-zip-input-${system.id}`}
                className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = '';
                  void handleFileChosen(file);
                }}
              />
              {isThisBusy ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#0B57D0]" />
              ) : (
                <Upload className="h-4 w-4" />
              )}
              <span className="mt-1 text-[11px] font-semibold">
                {isThisBusy ? 'Spremanje na poslužitelj...' : 'Odaberite ili povucite GTFS .zip'}
              </span>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                Do 60 MB · trajno spremanje na poslužitelj
              </span>
            </div>
          ) : (
            <form onSubmit={handleFetchSubmit} className="space-y-1.5">
              <input
                type="url"
                value={attachUrl}
                onChange={(e) => setAttachUrl(e.target.value)}
                placeholder="https://primjer.hr/gtfs.zip"
                className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 font-mono text-[11px] text-slate-900 focus:border-[#0B57D0] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={isThisBusy}
                className="inline-flex h-7 w-full items-center justify-center gap-1 rounded bg-[#0B57D0] px-2.5 text-[11px] font-semibold text-white hover:bg-[#0947AD] disabled:opacity-50"
              >
                {isThisBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link2 className="h-3 w-3" />}
                <span>Dohvati i spremi</span>
              </button>
            </form>
          )}
        </div>
      )}

      {confirmDelete && (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded border border-red-200 bg-red-50 px-2.5 py-2 text-[11px] text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          <span className="font-medium">Trajno obrisati „{system.name}”?</span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={isThisBusy}
              onClick={handleDelete}
              className="rounded bg-red-700 px-2 py-1 text-[10px] font-semibold text-white hover:bg-red-800 disabled:opacity-50"
            >
              Obriši
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
            >
              Ne
            </button>
          </div>
        </div>
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={anyBusy}
          onClick={() => {
            setAttachOpen((prev) => !prev);
            setEditingMeta(false);
            setConfirmDelete(false);
            setLocalError(null);
          }}
          className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          <Upload className="h-3 w-3" />
          <span>{system.hasData ? 'Zamijeni GTFS' : 'Pridruži GTFS'}</span>
        </button>

        {system.hasData && (
          <button
            type="button"
            disabled={anyBusy}
            onClick={handleDetach}
            title="Ukloni GTFS zapis ali zadrži sustav zasivljen u izborniku"
            className="inline-flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Unlink className="h-3 w-3" />
            <span>Ukloni GTFS</span>
          </button>
        )}

        <button
          type="button"
          disabled={anyBusy}
          onClick={() => {
            setConfirmDelete((prev) => !prev);
            setEditingMeta(false);
            setAttachOpen(false);
            setLocalError(null);
          }}
          title="Trajno obriši sustav"
          className="ml-auto inline-flex h-7 items-center gap-1 rounded border border-transparent px-2 text-[11px] font-medium text-red-700 transition-colors hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-950/40"
        >
          <Trash2 className="h-3 w-3" />
          <span>Obriši</span>
        </button>
      </div>

      {isThisBusy && !attachOpen && (
        <p className="mt-1.5 flex items-center gap-1 text-[11px] text-[#0B57D0] dark:text-blue-400">
          <Loader2 className="h-3 w-3 animate-spin" />
          <span>Obrada u tijeku...</span>
        </p>
      )}

      {localError && (
        <p role="alert" className="mt-1.5 flex items-start gap-1 text-[11px] text-red-700 dark:text-red-400">
          <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
          <span>{localError}</span>
        </p>
      )}
    </div>
  );
}

interface SettingsAccordionProps {
  id: SettingsSectionKey;
  title: string;
  subtitle: string;
  icon: typeof SlidersHorizontal;
  open: boolean;
  onToggle: (id: SettingsSectionKey) => void;
  badge?: string;
  badgeAccent?: boolean;
  children: ReactNode;
}

function SettingsAccordion({
  id,
  title,
  subtitle,
  icon: Icon,
  open,
  onToggle,
  badge,
  badgeAccent = false,
  children,
}: SettingsAccordionProps) {
  return (
    <section data-testid={`settings-group-${id}`}>
      <button
        type="button"
        aria-expanded={open}
        data-testid={`settings-group-toggle-${id}`}
        onClick={() => onToggle(id)}
        className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-[#0B57D0] dark:hover:bg-slate-800/50"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border transition-colors ${
              open
                ? 'border-[#0B57D0]/30 bg-[#0B57D0]/10 text-[#0B57D0] dark:border-blue-400/30 dark:bg-blue-500/15 dark:text-blue-400'
                : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300'
            }`}
          >
            <Icon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                {title}
              </h2>
              {badge && (
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                    badgeAccent
                      ? 'bg-[#0B57D0]/12 text-[#0B57D0] dark:bg-blue-500/20 dark:text-blue-300'
                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {badge}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
              {subtitle}
            </p>
          </div>
        </div>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div className="border-t border-slate-100 bg-white px-5 pt-3 pb-4 dark:border-slate-800/80 dark:bg-slate-900">
          {children}
        </div>
      )}
    </section>
  );
}

interface GbfsUrlEditorProps {
  activeUrl: string;
  defaultUrl: string;
  isCustomUrl: boolean;
  updatedAt?: string;
  busy: boolean;
  disabled: boolean;
  onSave: (url: string) => Promise<{ ok: boolean; error?: string }>;
  onReset: () => Promise<{ ok: boolean; error?: string }>;
}

function GbfsUrlEditor({
  activeUrl,
  defaultUrl,
  isCustomUrl,
  updatedAt,
  busy,
  disabled,
  onSave,
  onReset,
}: GbfsUrlEditorProps) {
  const [urlInput, setUrlInput] = useState(activeUrl);
  const [localError, setLocalError] = useState<string | null>(null);
  const lastActiveRef = useRef(activeUrl);
  if (lastActiveRef.current !== activeUrl) {
    lastActiveRef.current = activeUrl;
    setUrlInput(activeUrl);
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const normalized = normalizeGbfsBaseUrlInput(urlInput);
    if (!normalized) {
      setLocalError('Unesite ispravan HTTP ili HTTPS link na GBFS v2 direktorij (završava s /).');
      return;
    }
    setLocalError(null);
    const res = await onSave(normalized);
    if (!res.ok && res.error) setLocalError(res.error);
  };

  const handleReset = async () => {
    setLocalError(null);
    const res = await onReset();
    if (!res.ok && res.error) {
      setLocalError(res.error);
    } else {
      setUrlInput(defaultUrl);
    }
  };

  const updatedLabel = formatIsoDateHr(updatedAt);

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-2.5 rounded-md border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/40"
      data-testid="gbfs-source-card"
    >
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor="gbfs-url-input"
          className="text-[11px] font-semibold text-slate-800 dark:text-slate-100"
        >
          GBFS v2 link (direktorij)
        </label>
        <span
          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
            isCustomUrl
              ? 'bg-[#6D28D9]/12 text-[#6D28D9] dark:bg-violet-500/20 dark:text-violet-300'
              : 'bg-slate-200/80 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
          }`}
        >
          {isCustomUrl ? 'Prilagođeni' : 'Zadani'}
        </span>
      </div>

      <input
        id="gbfs-url-input"
        type="url"
        value={urlInput}
        disabled={busy || disabled}
        onChange={(e) => setUrlInput(e.target.value)}
        placeholder={defaultUrl}
        data-testid="gbfs-url-input"
        className="mt-1.5 h-8 w-full rounded border border-slate-300 bg-white px-2.5 font-mono text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-[#6D28D9] focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
      />

      {updatedLabel && (
        <p className="mt-1 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
          Spremljeno: {updatedLabel}
        </p>
      )}

      {localError && (
        <p role="alert" className="mt-1.5 flex items-start gap-1 text-[11px] text-red-700 dark:text-red-400">
          <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
          <span>{localError}</span>
        </p>
      )}

      <div className="mt-2 flex items-center gap-1.5">
        <button
          type="submit"
          disabled={busy || disabled || urlInput.trim().length === 0}
          data-testid="gbfs-url-save"
          className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded bg-[#6D28D9] px-2.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#5B21B6] disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
          <span>{busy ? 'Dohvaćanje...' : 'Spremi i osvježi'}</span>
        </button>
        {isCustomUrl && (
          <button
            type="button"
            disabled={busy || disabled}
            onClick={handleReset}
            data-testid="gbfs-url-reset"
            className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Zadani</span>
          </button>
        )}
      </div>
    </form>
  );
}

export function SettingsPanel({
  gtfsSettings,
  settingsLoading,
  settingsError,
  settingsNotice,
  busyKey,
  routingConfig,
  onChangeRoutingConfig,
  focusSection,
  focusSeq,
  onRefreshSettings,
  onSaveSourceUrl,
  onResetSourceUrl,
  onCreateCustomSystem,
  onUpdateCustomSystem,
  onUploadCustomZip,
  onFetchCustomUrl,
  onDetachCustomData,
  onDeleteCustomSystem,
  bajsDataset,
  bajsLoading,
  bajsError,
  onRefreshBajs,
  onSaveGbfsUrl,
  onResetGbfsUrl,
  googleMapsConfigured,
  useGoogleTraffic,
  googleTrafficLoading,
  googleTrafficError,
  googleTrafficAnchorCount,
  googleTrafficStale,
  onToggleGoogleTraffic,
  onRefreshGoogleTraffic,
  autoRefreshOnStartup,
  lastDataRefreshAt,
  refreshingAllSources,
  onToggleAutoRefreshOnStartup,
  onRefreshAllSources,
}: SettingsPanelProps) {
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState<string>(DEFAULT_CUSTOM_SYSTEM_COLOR);
  const [initialMode, setInitialMode] = useState<'none' | 'zip' | 'url'>('none');
  const [initialFile, setInitialFile] = useState<File | null>(null);
  const [initialUrl, setInitialUrl] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  const [openSections, setOpenSections] = useState<Record<SettingsSectionKey, boolean>>(() => ({
    costs: focusSection === 'costs',
    gtfs: focusSection === 'gtfs',
    gbfs: focusSection === 'gbfs',
    google: focusSection === 'google',
  }));
  const lastFocusSeqRef = useRef(focusSeq ?? 0);
  if (focusSection && (focusSeq ?? 0) !== lastFocusSeqRef.current) {
    lastFocusSeqRef.current = focusSeq ?? 0;
    if (!openSections[focusSection]) {
      setOpenSections((prev) => ({ ...prev, [focusSection]: true }));
    }
  }
  const toggleSection = (id: SettingsSectionKey) => {
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const bajsSummary = useMemo(() => summarizeBajsDataset(bajsDataset), [bajsDataset]);
  const customSystems = gtfsSettings?.customSystems ?? [];
  const canAddMore = customSystems.length < MAX_CUSTOM_GTFS_SYSTEMS;
  const isCreating = busyKey === 'create-custom';
  const isCustomCostConfig = !areRoutingConfigsEqual(routingConfig, DEFAULT_ROUTING_CONFIG);
  const gtfsSubtitle =
    customSystems.length > 0
      ? `ZET, HŽPP i ${customSystems.length} dod. sustav(a)`
      : 'ZET, HŽPP i dodatni sustavi';
  const gbfsSubtitle = bajsDataset
    ? `${bajsSummary.stationCount} stanica · ${bajsSummary.totalBikes} bicikala`
    : bajsLoading
    ? 'Učitavanje...'
    : 'BAJS Zagreb (GBFS v2)';
  const googleSubtitle = !googleMapsConfigured
    ? 'Simulirani cestovni model'
    : useGoogleTraffic
    ? googleTrafficStale
      ? 'Stvarni promet (potrebno osvježiti)'
      : googleTrafficAnchorCount > 0
      ? `Stvarni promet (${googleTrafficAnchorCount} točaka)`
      : 'Stvarni promet aktivan'
    : 'API spreman · simulirani model';

  const [newZipDragging, setNewZipDragging] = useState(false);
  const newSystemInstanceId = useId();
  const newSystemNameInputId = `${newSystemInstanceId}-name`;
  const newSystemZipInputId = `${newSystemInstanceId}-zip`;

  const handleInitialFilePicked = (file: File | null | undefined) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setInitialFile(null);
      setAddError('Odabrana datoteka mora imati ekstenziju .zip.');
      return;
    }
    if (file.size > MAX_GTFS_UPLOAD_BYTES) {
      setInitialFile(null);
      setAddError('Datoteka premašuje dopušteno ograničenje od 60 MB.');
      return;
    }
    setInitialFile(file);
    setAddError(null);
  };

  const resetAddForm = () => {
    setNewName('');
    setNewColor(
      CUSTOM_SYSTEM_COLORS[customSystems.length % CUSTOM_SYSTEM_COLORS.length]?.hex ??
        DEFAULT_CUSTOM_SYSTEM_COLOR
    );
    setInitialMode('none');
    setInitialFile(null);
    setInitialUrl('');
    setNewZipDragging(false);
    setAddError(null);
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || trimmed.length > 32) {
      setAddError('Unesite naziv sustava (1–32 znaka), npr. Metro ili BRT.');
      return;
    }

    let attach: InitialAttachPayload = { kind: 'none' };
    if (initialMode === 'zip') {
      if (!initialFile) {
        setAddError('Odaberite GTFS .zip datoteku ili promijenite opciju na „Bez GTFS-a za sada”.');
        return;
      }
      if (!initialFile.name.toLowerCase().endsWith('.zip')) {
        setAddError('Odabrana datoteka mora imati ekstenziju .zip.');
        return;
      }
      if (initialFile.size > MAX_GTFS_UPLOAD_BYTES) {
        setAddError('Datoteka premašuje dopušteno ograničenje od 60 MB.');
        return;
      }
      attach = { kind: 'zip', file: initialFile };
    } else if (initialMode === 'url') {
      const trimmedUrl = initialUrl.trim();
      if (!isSafeHttpUrlInput(trimmedUrl)) {
        setAddError('Unesite ispravan HTTP ili HTTPS link na GTFS ZIP datoteku.');
        return;
      }
      attach = { kind: 'url', url: trimmedUrl };
    }

    setAddError(null);
    const res = await onCreateCustomSystem(trimmed, newColor, attach);
    if (!res.ok) {
      setAddError(res.error ?? 'Dodavanje sustava nije uspjelo.');
    } else {
      setAddOpen(false);
      resetAddForm();
    }
  };

  const lastAllRefreshLabel = lastDataRefreshAt ? formatIsoDateHr(lastDataRefreshAt) : null;

  return (
    <div
      className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800"
      data-testid="settings-panel"
    >
      {/* Ažuriranje svih izvora podataka */}
      <section className="space-y-2.5 px-5 py-3.5" data-testid="refresh-all-section">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRefreshAllSources}
            disabled={refreshingAllSources}
            data-testid="refresh-all-sources-button"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-[#0B57D0] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#0947ad] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${refreshingAllSources ? 'animate-spin' : ''}`} />
            <span>{refreshingAllSources ? 'Ažuriranje...' : 'Ažuriraj sve izvore'}</span>
          </button>
          <span
            data-testid="last-data-refresh-timestamp"
            className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400"
            title="Vrijeme posljednjeg ažuriranja svih izvora podataka"
          >
            {lastAllRefreshLabel ? `Zadnje: ${lastAllRefreshLabel}` : 'Nije još ažurirano'}
          </span>
        </div>

        <label className="flex cursor-pointer items-start gap-2.5">
          <input
            type="checkbox"
            checked={autoRefreshOnStartup}
            onChange={(e) => onToggleAutoRefreshOnStartup(e.target.checked)}
            data-testid="auto-refresh-startup-toggle"
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-[#0B57D0] focus:ring-[#0B57D0] dark:border-slate-600 dark:bg-slate-800"
          />
          <span className="text-xs leading-snug text-slate-700 dark:text-slate-200">
            Automatski ažuriraj sve izvore pri pokretanju aplikacije
            <span className="block text-[11px] text-slate-500 dark:text-slate-400">
              {googleMapsConfigured
                ? 'ZET, HŽPP, Bajs, dodatni GTFS i promet'
                : 'ZET, HŽPP, Bajs i dodatni GTFS'}
            </span>
          </span>
        </label>
      </section>

      {/* Statusna traka postavki */}
      {(settingsError || settingsNotice) && (
        <div className="px-5 py-3">
          {settingsError && (
            <p
              role="alert"
              className="flex items-start gap-1.5 text-xs text-red-700 dark:text-red-400"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{settingsError}</span>
            </p>
          )}
          {settingsNotice && !settingsError && (
            <p className="flex items-start gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{settingsNotice}</span>
            </p>
          )}
        </div>
      )}

      {/* 1. Generalizirani troškovi (svih 13 parametara za T_perc i T_real) */}
      <SettingsAccordion
        id="costs"
        title="Generalizirani troškovi"
        subtitle="Brzine, faktori hoda/čekanja, penali i pragovi"
        icon={SlidersHorizontal}
        open={openSections.costs}
        onToggle={toggleSection}
        badge={isCustomCostConfig ? 'Prilagođeno' : 'Zadano'}
        badgeAccent={isCustomCostConfig}
      >
        <RoutingConfigPanel
          config={routingConfig}
          onApply={onChangeRoutingConfig}
          defaultOpen
          embedded
        />
      </SettingsAccordion>

      {/* 2. GTFS izvori (ZET, HŽPP i dodatni sustavi) */}
      <SettingsAccordion
        id="gtfs"
        title="GTFS (javni prijevoz)"
        subtitle={gtfsSubtitle}
        icon={TrainFront}
        open={openSections.gtfs}
        onToggle={toggleSection}
        badge={customSystems.length > 0 ? `${customSystems.length}/${MAX_CUSTOM_GTFS_SYSTEMS}` : undefined}
      >
        <div className="space-y-5">
          {/* Službeni GTFS izvori (ZET i HŽPP) */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Službeni izvori (ZET i HŽPP)
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Prilagodite linkove ako se promijeni lokacija podataka.
                </p>
              </div>
              <button
                type="button"
                onClick={onRefreshSettings}
                disabled={settingsLoading || busyKey !== null}
                title="Osvježi status izvora"
                aria-label="Osvježi status GTFS izvora"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${settingsLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {gtfsSettings ? (
              <div className="space-y-2.5">
                <OfficialSourceEditor
                  sourceKey="zet"
                  title="ZET (tramvaj i autobus)"
                  activeUrl={gtfsSettings.sources.zet.activeUrl}
                  defaultUrl={gtfsSettings.sources.zet.defaultUrl}
                  isCustomUrl={gtfsSettings.sources.zet.isCustomUrl}
                  stopCount={gtfsSettings.sources.zet.stopCount}
                  routeCount={gtfsSettings.sources.zet.routeCount}
                  updatedAt={gtfsSettings.sources.zet.updatedAt}
                  busy={busyKey === 'source:zet'}
                  disabled={busyKey !== null && busyKey !== 'source:zet'}
                  onSave={onSaveSourceUrl}
                  onReset={onResetSourceUrl}
                />
                <OfficialSourceEditor
                  sourceKey="hzpp"
                  title="HŽPP (prigradska željeznica)"
                  activeUrl={gtfsSettings.sources.hzpp.activeUrl}
                  defaultUrl={gtfsSettings.sources.hzpp.defaultUrl}
                  isCustomUrl={gtfsSettings.sources.hzpp.isCustomUrl}
                  stopCount={gtfsSettings.sources.hzpp.stopCount}
                  routeCount={gtfsSettings.sources.hzpp.routeCount}
                  updatedAt={gtfsSettings.sources.hzpp.updatedAt}
                  busy={busyKey === 'source:hzpp'}
                  disabled={busyKey !== null && busyKey !== 'source:hzpp'}
                  onSave={onSaveSourceUrl}
                  onReset={onResetSourceUrl}
                />
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Učitavanje postavki izvora...</span>
              </div>
            )}
          </div>

          {/* Dodatni GTFS sustavi (Metro, BRT i drugi) */}
          <div
            className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800"
            data-testid="custom-gtfs-section"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Dodatni sustavi
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Metro, BRT ili drugi sustavi trajno spremljeni na poslužitelju.
                </p>
              </div>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {customSystems.length}/{MAX_CUSTOM_GTFS_SYSTEMS}
              </span>
            </div>

            {!addOpen ? (
              <button
                type="button"
                disabled={!canAddMore || busyKey !== null}
                onClick={() => {
                  resetAddForm();
                  setAddOpen(true);
                }}
                data-testid="add-custom-system-button"
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-[#0B57D0]/50 bg-[#0B57D0]/5 px-3 text-xs font-semibold text-[#0B57D0] transition-colors hover:border-[#0B57D0] hover:bg-[#0B57D0]/10 disabled:cursor-not-allowed disabled:opacity-50 dark:border-blue-400/50 dark:bg-blue-500/10 dark:text-blue-300"
              >
                <Plus className="h-4 w-4" />
                <span>Dodaj sustav (Metro, BRT...)</span>
              </button>
            ) : (
              <form
                onSubmit={handleCreateSubmit}
                data-testid="add-custom-system-form"
                className="space-y-2.5 rounded-md border border-[#0B57D0]/35 bg-[#0B57D0]/4 p-3 dark:border-blue-500/40 dark:bg-blue-950/20"
              >
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Novi sustav prijevoza
                  </h4>
                  <button
                    type="button"
                    aria-label="Zatvori obrazac"
                    onClick={() => {
                      setAddOpen(false);
                      setAddError(null);
                    }}
                    className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-white/70 hover:text-slate-900 dark:hover:bg-slate-800"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div>
                  <label
                    htmlFor={newSystemNameInputId}
                    className="block text-[11px] font-medium text-slate-700 dark:text-slate-300"
                  >
                    Naziv sustava
                  </label>
                  <input
                    id={newSystemNameInputId}
                    type="text"
                    maxLength={32}
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="npr. Metro, BRT, Žičara..."
                    data-testid="new-custom-system-name"
                    className="mt-1 h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-[#0B57D0] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <span className="mb-1.5 block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    Boja sustava
                  </span>
                  <ColorPicker
                    value={newColor}
                    onChange={setNewColor}
                    ariaLabel="Boja novog sustava prijevoza"
                  />
                </div>

                <div>
                  <span className="mb-1 block text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    Početni GTFS zapis
                  </span>
                  <div className="grid h-7 grid-cols-3 rounded border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setInitialMode('none');
                        setAddError(null);
                      }}
                      className={`rounded text-[10px] font-semibold transition-colors ${
                        initialMode === 'none'
                          ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Za sada bez
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setInitialMode('zip');
                        setAddError(null);
                      }}
                      className={`rounded text-[10px] font-semibold transition-colors ${
                        initialMode === 'zip'
                          ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Učitaj ZIP
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setInitialMode('url');
                        setAddError(null);
                      }}
                      className={`rounded text-[10px] font-semibold transition-colors ${
                        initialMode === 'url'
                          ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      S linka
                    </button>
                  </div>

                  {initialMode === 'zip' && (
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setNewZipDragging(true);
                      }}
                      onDragLeave={() => setNewZipDragging(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setNewZipDragging(false);
                        handleInitialFilePicked(e.dataTransfer.files?.[0]);
                      }}
                      className={`relative mt-2 flex items-center justify-center gap-1.5 rounded border border-dashed px-2.5 py-2.5 text-[11px] font-medium transition-colors ${
                        newZipDragging
                          ? 'border-[#0B57D0] bg-[#0B57D0]/10 text-[#0B57D0]'
                          : initialFile
                          ? 'border-emerald-400/80 bg-emerald-50/70 text-emerald-800 dark:border-emerald-600/70 dark:bg-emerald-950/30 dark:text-emerald-200'
                          : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200'
                      }`}
                    >
                      <input
                        id={newSystemZipInputId}
                        type="file"
                        accept=".zip,application/zip,application/x-zip-compressed"
                        disabled={isCreating}
                        aria-label="Odaberi GTFS .zip datoteku"
                        data-testid="new-custom-system-zip"
                        className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                        onChange={(e) => {
                          const file = e.currentTarget.files?.[0];
                          e.currentTarget.value = '';
                          handleInitialFilePicked(file);
                        }}
                      />
                      <Upload className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">
                        {initialFile
                          ? `${initialFile.name} (${formatBytesHr(initialFile.size)})`
                          : 'Odaberi ili povuci GTFS .zip'}
                      </span>
                    </div>
                  )}

                  {initialMode === 'url' && (
                    <input
                      type="url"
                      value={initialUrl}
                      onChange={(e) => setInitialUrl(e.target.value)}
                      placeholder="https://primjer.hr/gtfs.zip"
                      className="mt-2 h-8 w-full rounded border border-slate-300 bg-white px-2.5 font-mono text-[11px] text-slate-900 focus:border-[#0B57D0] focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  )}

                  {initialMode === 'none' && (
                    <p className="mt-1.5 text-[10px] leading-snug text-slate-500 dark:text-slate-400">
                      Sustav će se odmah prikazati zasivljen u izborniku „Način prijevoza” s napomenom da
                      nije pridružen GTFS zapis.
                    </p>
                  )}
                </div>

                {addError && (
                  <p role="alert" className="flex items-start gap-1 text-[11px] text-red-700 dark:text-red-400">
                    <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                    <span>{addError}</span>
                  </p>
                )}

                <div className="flex items-center gap-1.5 pt-0.5">
                  <button
                    type="submit"
                    disabled={isCreating}
                    data-testid="submit-custom-system-button"
                    className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded bg-[#0B57D0] px-3 text-[11px] font-semibold text-white hover:bg-[#0947AD] disabled:opacity-50"
                  >
                    {isCreating ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    <span>{isCreating ? 'Spremanje...' : 'Spremi sustav'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isCreating}
                    onClick={() => {
                      setAddOpen(false);
                      setAddError(null);
                    }}
                    className="inline-flex h-8 items-center justify-center rounded border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                  >
                    Odustani
                  </button>
                </div>
              </form>
            )}

            {customSystems.length === 0 ? (
              <p className="rounded-md bg-slate-50 px-3 py-2.5 text-[11px] leading-snug text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
                Još nema dodanih vlastitih sustava. Dodajte npr. Metro ili BRT i učitajte GTFS ZIP arhivu
                kako bi postao dostupan za odabir na karti.
              </p>
            ) : (
              <div className="space-y-2">
                {customSystems.map((sys) => (
                  <CustomSystemCard
                    key={sys.id}
                    system={sys}
                    busyKey={busyKey}
                    onUpdate={onUpdateCustomSystem}
                    onUploadZip={onUploadCustomZip}
                    onFetchUrl={onFetchCustomUrl}
                    onDetachData={onDetachCustomData}
                    onDelete={onDeleteCustomSystem}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </SettingsAccordion>

      {/* 3. GBFS (BAJS Zagreb) */}
      <SettingsAccordion
        id="gbfs"
        title="GBFS (BAJS Zagreb)"
        subtitle={gbfsSubtitle}
        icon={Bike}
        open={openSections.gbfs}
        onToggle={toggleSection}
        badge={gtfsSettings?.gbfs?.isCustomUrl ? 'Prilagođeni' : undefined}
      >
        <div data-testid="bajs-gbfs-section">
          <p
            className="text-xs text-slate-600 dark:text-slate-300"
            data-testid="bajs-gbfs-status"
          >
            {bajsDataset ? (
              <>
                {bajsDataset.name} ·{' '}
                <span className="font-mono tabular-nums">{bajsSummary.stationCount}</span> stanica ·{' '}
                <span className="font-mono tabular-nums">{bajsSummary.totalBikes}</span> bicikala ·{' '}
                <span className="font-mono tabular-nums">{bajsSummary.totalDocks}</span> slob. mjesta
              </>
            ) : bajsLoading ? (
              'Učitavanje GBFS stanja...'
            ) : (
              'Podaci sustava BAJS Zagreb trenutno nisu učitani.'
            )}
          </p>
          <p className="mt-1 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
            Operator: {bajsDataset?.operator ?? 'Sustav javnih bicikala d.o.o.'}
          </p>
          {bajsDataset && (
            <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              Ažurirano: {formatUnixTimeHr(bajsDataset.lastUpdated)}
              {bajsDataset.stale ? ' (pričuvni presjek)' : ''}
            </p>
          )}
          <p className="mt-1 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
            {BAJS_SNAPSHOT_DISCLAIMER}
          </p>

          <GbfsUrlEditor
            activeUrl={gtfsSettings?.gbfs?.activeUrl ?? BAJS_GBFS_BASE_URL}
            defaultUrl={gtfsSettings?.gbfs?.defaultUrl ?? BAJS_GBFS_BASE_URL}
            isCustomUrl={Boolean(gtfsSettings?.gbfs?.isCustomUrl)}
            updatedAt={gtfsSettings?.gbfs?.updatedAt}
            busy={busyKey === 'source:gbfs'}
            disabled={busyKey !== null && busyKey !== 'source:gbfs'}
            onSave={onSaveGbfsUrl}
            onReset={onResetGbfsUrl}
          />

          <button
            type="button"
            disabled={bajsLoading || busyKey === 'source:gbfs'}
            onClick={onRefreshBajs}
            data-testid="refresh-bajs-button"
            className="mt-2.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {bajsLoading ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>{bajsLoading ? 'Osvježavanje...' : 'Osvježi Bajs (GBFS)'}</span>
          </button>

          {bajsError && !bajsLoading && (
            <p role="alert" className="mt-2 flex items-start gap-1.5 text-xs text-red-700 dark:text-red-400">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{bajsError}</span>
            </p>
          )}

          <div className="mt-2.5 flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            <a
              href={
                gtfsSettings?.gbfs?.isCustomUrl
                  ? `${gtfsSettings.gbfs.activeUrl}system_information.json`
                  : BAJS_SYSTEM_INFO_URL
              }
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 underline hover:text-slate-800 dark:hover:text-slate-200"
            >
              <span>GBFS izvor</span>
              <ExternalLink className="h-3 w-3" />
            </a>
            <span aria-hidden="true">·</span>
            <a
              href={bajsDataset?.url ?? 'https://bajs.zagreb.hr'}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 underline hover:text-slate-800 dark:hover:text-slate-200"
            >
              <span>bajs.zagreb.hr</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      </SettingsAccordion>

      {/* 4. Google Maps (Routes API promet) */}
      <SettingsAccordion
        id="google"
        title="Google Maps"
        subtitle={googleSubtitle}
        icon={MapPinned}
        open={openSections.google}
        onToggle={toggleSection}
        badge={useGoogleTraffic && !googleTrafficStale ? 'Aktivno' : undefined}
        badgeAccent={useGoogleTraffic && !googleTrafficStale}
      >
        <div>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            {googleMapsConfigured
              ? 'API ključ je konfiguriran u sigurnim postavkama okruženja.'
              : 'API ključ nije konfiguriran — koristi se simulirani model cestovne mreže Zagreba.'}
          </p>

          {googleMapsConfigured && (
            <div className="mt-2.5 space-y-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={useGoogleTraffic}
                  onChange={(e) => onToggleGoogleTraffic(e.target.checked)}
                  className="h-4 w-4 rounded accent-[#0B57D0]"
                />
                <span>Koristi stvarni promet (prebacuje na Google kartu)</span>
              </label>

              <button
                type="button"
                disabled={googleTrafficLoading}
                onClick={onRefreshGoogleTraffic}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                {googleTrafficLoading ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>
                  {googleTrafficLoading ? 'Dohvaćanje prometa...' : 'Osvježi matricu prometa'}
                </span>
              </button>

              {googleTrafficAnchorCount > 0 && !googleTrafficStale && !googleTrafficError && (
                <p className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Kalibrirano s{' '}
                    <span className="font-mono tabular-nums">{googleTrafficAnchorCount}</span> sidrenih
                    točaka prometa.
                  </span>
                </p>
              )}

              {useGoogleTraffic && googleTrafficStale && !googleTrafficLoading && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  Parametri su promijenjeni. Kliknite „Osvježi matricu prometa” za novi izračun
                  (trenutno je prikazan simulirani cestovni model).
                </p>
              )}

              {googleTrafficError && (
                <p role="alert" className="flex items-start gap-1.5 text-xs text-red-700 dark:text-red-400">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{googleTrafficError}</span>
                </p>
              )}
            </div>
          )}

          <p className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            Bez aktivne kalibracije aplikacija koristi ugrađeni hijerarhijski model zagrebačkih
            prometnica, savskih mostova i vršnih opterećenja (WD/WE).
          </p>
        </div>
      </SettingsAccordion>
    </div>
  );
}
