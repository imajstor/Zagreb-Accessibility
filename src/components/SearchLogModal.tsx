import {
  AlertCircle,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Download,
  ListFilter,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  type LogAuthStatus,
  SEARCH_LOG_EVENT_LABELS,
  SEARCH_LOG_EVENT_TYPES,
  type SearchLogEntry,
  type SearchLogStats,
  getModeDisplayLabel,
} from '../lib/searchLog';

interface SearchLogModalProps {
  open: boolean;
  onClose: () => void;
}

type LogTab = 'stats' | 'entries';

interface LogsResponse {
  entries: SearchLogEntry[];
  total: number;
  totalAll: number;
  limit: number;
  offset: number;
  availableModes: string[];
  availableIps: string[];
}

interface FilterState {
  q: string;
  mode: string;
  eventType: string;
  client: string;
  from: string;
  to: string;
}

const EMPTY_FILTER: FilterState = {
  q: '',
  mode: '',
  eventType: '',
  client: '',
  from: '',
  to: '',
};

const PAGE_SIZE = 50;

const dateTimeFmt = new Intl.DateTimeFormat('hr-HR', {
  timeZone: 'Europe/Zagreb',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function formatTimestampHr(iso: string | null): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  try {
    return dateTimeFmt.format(new Date(ms));
  } catch {
    return iso;
  }
}

function buildFilterParams(filter: FilterState): URLSearchParams {
  const params = new URLSearchParams();
  if (filter.q.trim()) params.set('q', filter.q.trim());
  if (filter.mode) params.set('mode', filter.mode);
  if (filter.eventType) params.set('eventType', filter.eventType);
  if (filter.client.trim()) params.set('client', filter.client.trim());
  if (filter.from) params.set('from', filter.from);
  if (filter.to) params.set('to', filter.to);
  return params;
}

export function SearchLogModal({ open, onClose }: SearchLogModalProps) {
  // Autentifikacijski token čuva se isključivo u radnoj memoriji (nikad u localStorage/sessionStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<LogAuthStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<LogTab>('stats');
  const [draftFilter, setDraftFilter] = useState<FilterState>(EMPTY_FILTER);
  const [appliedFilter, setAppliedFilter] = useState<FilterState>(EMPTY_FILTER);
  const [offset, setOffset] = useState(0);

  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [stats, setStats] = useState<SearchLogStats | null>(null);
  const [entries, setEntries] = useState<SearchLogEntry[]>([]);
  const [totalFiltered, setTotalFiltered] = useState(0);
  const [totalAll, setTotalAll] = useState(0);
  const [availableModes, setAvailableModes] = useState<string[]>([]);
  const [availableIps, setAvailableIps] = useState<string[]>([]);

  const [downloading, setDownloading] = useState<'csv' | 'jsonl' | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);

  const hasActiveFilter = useMemo(
    () =>
      Boolean(
        appliedFilter.q ||
          appliedFilter.mode ||
          appliedFilter.eventType ||
          appliedFilter.client ||
          appliedFilter.from ||
          appliedFilter.to
      ),
    [appliedFilter]
  );

  const fetchAuthStatus = useCallback(async () => {
    setStatusLoading(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/logs/auth/status', { cache: 'no-store' });
      if (!res.ok) {
        throw new Error('Provjera statusa zaštite dnevnika nije uspjela.');
      }
      const data = (await res.json()) as LogAuthStatus;
      setAuthStatus(data);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Provjera statusa zaštite dnevnika nije uspjela.'
      );
    } finally {
      setStatusLoading(false);
    }
  }, []);

  const fetchLogsAndStats = useCallback(
    async (token: string, filter: FilterState, pageOffset: number) => {
      setDataLoading(true);
      setDataError(null);
      try {
        const baseParams = buildFilterParams(filter);
        const listParams = new URLSearchParams(baseParams);
        listParams.set('limit', String(PAGE_SIZE));
        listParams.set('offset', String(pageOffset));

        const headers = { Authorization: `Bearer ${token}` };
        const [statsRes, listRes] = await Promise.all([
          fetch(`/api/logs/stats?${baseParams.toString()}`, { headers, cache: 'no-store' }),
          fetch(`/api/logs?${listParams.toString()}`, { headers, cache: 'no-store' }),
        ]);

        if (statsRes.status === 401 || listRes.status === 401) {
          setAuthToken(null);
          setAuthUser(null);
          setAuthError('Sesija je istekla. Prijavite se ponovno.');
          return;
        }
        if (!statsRes.ok || !listRes.ok) {
          throw new Error('Dohvat dnevnika i statistike nije uspio.');
        }

        const statsJson = (await statsRes.json()) as { stats: SearchLogStats; totalAll: number };
        const listJson = (await listRes.json()) as LogsResponse;

        setStats(statsJson.stats);
        setEntries(listJson.entries);
        setTotalFiltered(listJson.total);
        setTotalAll(listJson.totalAll);
        setAvailableModes(listJson.availableModes);
        setAvailableIps(listJson.availableIps);
      } catch (err) {
        setDataError(
          err instanceof Error ? err.message : 'Dohvat dnevnika i statistike nije uspio.'
        );
      } finally {
        setDataLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!open) return;
    void fetchAuthStatus();
  }, [open, fetchAuthStatus]);

  useEffect(() => {
    if (!open || !authToken) return;
    void fetchLogsAndStats(authToken, appliedFilter, offset);
  }, [open, authToken, appliedFilter, offset, fetchLogsAndStats]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const maxHourCount = useMemo(
    () => Math.max(1, ...(stats?.byHour.map((b) => b.count) ?? [0])),
    [stats]
  );

  const maxDayCount = useMemo(
    () => Math.max(1, ...(stats?.byDay.map((b) => b.count) ?? [0])),
    [stats]
  );

  if (!open) return null;

  const handleSetupSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const trimmedUser = username.trim();
    if (trimmedUser.length < 3) {
      setAuthError('Korisničko ime mora sadržavati najmanje 3 znaka.');
      return;
    }
    if (password.length < 8) {
      setAuthError('Lozinka mora sadržavati najmanje 8 znakova.');
      return;
    }
    if (password !== confirmPassword) {
      setAuthError('Lozinke se ne podudaraju.');
      return;
    }

    setAuthBusy(true);
    try {
      const res = await fetch('/api/logs/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: trimmedUser, password }),
      });
      const json = (await res.json()) as { token?: string; username?: string; error?: string };
      if (!res.ok || !json.token) {
        setAuthError(json.error ?? 'Postavljanje pristupa nije uspjelo.');
        if (res.status === 409) {
          void fetchAuthStatus();
        }
        return;
      }
      setAuthToken(json.token);
      setAuthUser(json.username ?? trimmedUser);
      setAuthStatus({ configured: true, setupRequired: false, authSource: 'file' });
      setPassword('');
      setConfirmPassword('');
    } catch {
      setAuthError('Greška pri povezivanju s poslužiteljem.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const trimmedUser = username.trim();
    if (!trimmedUser || !password) {
      setAuthError('Unesite korisničko ime i lozinku.');
      return;
    }

    setAuthBusy(true);
    try {
      const res = await fetch('/api/logs/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: trimmedUser, password }),
      });
      const json = (await res.json()) as { token?: string; username?: string; error?: string };
      if (!res.ok || !json.token) {
        setAuthError(json.error ?? 'Prijava nije uspjela.');
        return;
      }
      setAuthToken(json.token);
      setAuthUser(json.username ?? trimmedUser);
      setPassword('');
    } catch {
      setAuthError('Greška pri povezivanju s poslužiteljem.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    if (authToken) {
      try {
        await fetch('/api/logs/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}` },
        });
      } catch {
        // Zanemari grešku pri odjavi
      }
    }
    setAuthToken(null);
    setAuthUser(null);
    setStats(null);
    setEntries([]);
    setConfirmClear(false);
  };

  const handleApplyFilter = (e: FormEvent) => {
    e.preventDefault();
    setOffset(0);
    setAppliedFilter({ ...draftFilter });
  };

  const handleResetFilter = () => {
    setDraftFilter(EMPTY_FILTER);
    setAppliedFilter(EMPTY_FILTER);
    setOffset(0);
  };

  const handleFilterByClient = (clientValue: string) => {
    const next = { ...EMPTY_FILTER, client: clientValue };
    setDraftFilter(next);
    setAppliedFilter(next);
    setOffset(0);
    setActiveTab('entries');
  };

  const handleDownload = async (format: 'csv' | 'jsonl') => {
    if (!authToken) return;
    setDownloading(format);
    setDataError(null);
    try {
      const params = buildFilterParams(appliedFilter);
      params.set('format', format);
      const res = await fetch(`/api/logs/download?${params.toString()}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.status === 401) {
        setAuthToken(null);
        setAuthUser(null);
        setAuthError('Sesija je istekla. Prijavite se ponovno.');
        return;
      }
      if (!res.ok) {
        throw new Error('Preuzimanje dnevnika nije uspjelo.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `izohrone-log-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Preuzimanje dnevnika nije uspjelo.');
    } finally {
      setDownloading(null);
    }
  };

  const handleClearLogs = async () => {
    if (!authToken) return;
    setClearing(true);
    setDataError(null);
    try {
      const res = await fetch('/api/logs', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) {
        throw new Error('Brisanje dnevnika nije uspjelo.');
      }
      setConfirmClear(false);
      setOffset(0);
      await fetchLogsAndStats(authToken, appliedFilter, 0);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Brisanje dnevnika nije uspjelo.');
    } finally {
      setClearing(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Dnevnik i statistika pretraživanja"
      className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-[2px] sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
        {/* Zaglavlje */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0B57D0]/10 text-[#0B57D0] dark:bg-blue-500/20 dark:text-blue-300">
              {authToken ? <BarChart3 className="h-5 w-5" /> : <Lock className="h-4.5 w-4.5" />}
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-base font-bold text-slate-900 dark:text-white">
                Dnevnik i statistika pretraživanja
              </h2>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                {authToken
                  ? `Prijavljeni kao ${authUser ?? 'administrator'} · Ukupno zapisa: ${totalAll}`
                  : 'Zaštićeni administracijski pregled zapisa i analiza'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {authToken && (
              <>
                <button
                  type="button"
                  onClick={() => void fetchLogsAndStats(authToken, appliedFilter, offset)}
                  disabled={dataLoading}
                  title="Osvježi podatke"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${dataLoading ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">Osvježi</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownload('csv')}
                  disabled={downloading !== null}
                  title="Preuzmi kao CSV"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{downloading === 'csv' ? 'Priprema...' : 'CSV'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownload('jsonl')}
                  disabled={downloading !== null}
                  title="Preuzmi izvorni JSONL"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">
                    {downloading === 'jsonl' ? 'Priprema...' : 'JSONL'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  title="Odjavi se"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Odjava</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Zatvori dnevnik"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>
        </div>

        {/* Tijelo */}
        {!authToken ? (
          <div className="flex flex-1 items-center justify-center overflow-y-auto px-5 py-10">
            {statusLoading ? (
              <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Provjera pristupa dnevniku...</span>
              </div>
            ) : authStatus?.setupRequired ? (
              <form
                onSubmit={handleSetupSubmit}
                className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-6 dark:border-slate-700 dark:bg-slate-800/60"
              >
                <div className="flex items-start gap-3">
                  <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#0B57D0] dark:text-blue-400" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Prvo postavljanje pristupa dnevniku
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      Korisničko ime i lozinka još nisu postavljeni. Unesite ih sada — lozinka se
                      sprema isključivo kao siguran kriptografski sažetak na poslužitelju.
                    </p>
                  </div>
                </div>

                {authError && (
                  <p
                    role="alert"
                    className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                  >
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{authError}</span>
                  </p>
                )}

                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="log-setup-user"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Korisničko ime
                    </label>
                    <input
                      id="log-setup-user"
                      type="text"
                      autoComplete="username"
                      required
                      minLength={3}
                      maxLength={48}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="npr. admin"
                      className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0B57D0] focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="log-setup-pass"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Lozinka (min. 8 znakova)
                    </label>
                    <input
                      id="log-setup-pass"
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={8}
                      maxLength={128}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0B57D0] focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="log-setup-confirm"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Potvrdite lozinku
                    </label>
                    <input
                      id="log-setup-confirm"
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={8}
                      maxLength={128}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0B57D0] focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={authBusy}
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md bg-[#0B57D0] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#0947ad] disabled:opacity-60"
                >
                  {authBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>Spremi i otvori dnevnik</span>
                </button>
              </form>
            ) : (
              <form
                onSubmit={handleLoginSubmit}
                className="w-full max-w-sm space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-6 dark:border-slate-700 dark:bg-slate-800/60"
              >
                <div className="flex items-start gap-3">
                  <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#0B57D0] dark:text-blue-400" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Prijava za pregled dnevnika
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      Unesite administratorsko korisničko ime i lozinku za pristup zapisima i
                      statističkoj analizi.
                    </p>
                  </div>
                </div>

                {authError && (
                  <p
                    role="alert"
                    className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                  >
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{authError}</span>
                  </p>
                )}

                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="log-login-user"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Korisničko ime
                    </label>
                    <input
                      id="log-login-user"
                      type="text"
                      autoComplete="username"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0B57D0] focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="log-login-pass"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Lozinka
                    </label>
                    <input
                      id="log-login-pass"
                      type="password"
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0B57D0] focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={authBusy}
                  className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md bg-[#0B57D0] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#0947ad] disabled:opacity-60"
                >
                  {authBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>Prijavi se</span>
                </button>
              </form>
            )}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Kartice + filtri */}
            <div className="shrink-0 space-y-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="tablist"
                  aria-label="Prikazi dnevnika"
                  className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'stats'}
                    onClick={() => setActiveTab('stats')}
                    className={`inline-flex h-8 items-center gap-1.5 rounded px-3 text-xs font-semibold transition-colors ${
                      activeTab === 'stats'
                        ? 'bg-[#0B57D0] text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    <BarChart3 className="h-3.5 w-3.5" />
                    <span>Statistika</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'entries'}
                    onClick={() => setActiveTab('entries')}
                    className={`inline-flex h-8 items-center gap-1.5 rounded px-3 text-xs font-semibold transition-colors ${
                      activeTab === 'entries'
                        ? 'bg-[#0B57D0] text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    <ListFilter className="h-3.5 w-3.5" />
                    <span>Zapisi</span>
                    <span className="rounded bg-black/10 px-1.5 font-mono text-[10px] tabular-nums dark:bg-white/15">
                      {totalFiltered}
                    </span>
                  </button>
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Napomena: preglednici ne otkrivaju fizičku MAC adresu; korisnici se razlikuju po IP
                  adresi i anonimnom ID-u.
                </p>
              </div>

              <form onSubmit={handleApplyFilter} className="grid grid-cols-2 gap-2 md:grid-cols-12">
                <div className="relative col-span-2 md:col-span-3">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={draftFilter.q}
                    onChange={(e) => setDraftFilter((prev) => ({ ...prev, q: e.target.value }))}
                    placeholder="Pretraži polazište, odredište, liniju..."
                    className="h-8 w-full rounded-md border border-slate-300 bg-white pr-2.5 pl-8 text-xs text-slate-900 focus:border-[#0B57D0] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <select
                  aria-label="Filtriraj po načinu prijevoza"
                  value={draftFilter.mode}
                  onChange={(e) => setDraftFilter((prev) => ({ ...prev, mode: e.target.value }))}
                  className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:border-[#0B57D0] focus:outline-none md:col-span-2 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="">Svi načini prijevoza</option>
                  {availableModes.map((m) => (
                    <option key={m} value={m}>
                      {getModeDisplayLabel(m)}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filtriraj po vrsti događaja"
                  value={draftFilter.eventType}
                  onChange={(e) =>
                    setDraftFilter((prev) => ({ ...prev, eventType: e.target.value }))
                  }
                  className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:border-[#0B57D0] focus:outline-none md:col-span-2 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="">Svi događaji</option>
                  {SEARCH_LOG_EVENT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {SEARCH_LOG_EVENT_LABELS[t]}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  list="log-ip-options"
                  value={draftFilter.client}
                  onChange={(e) => setDraftFilter((prev) => ({ ...prev, client: e.target.value }))}
                  placeholder="IP ili ID"
                  aria-label="Filtriraj po IP adresi ili ID-u"
                  className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:border-[#0B57D0] focus:outline-none md:col-span-1 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <datalist id="log-ip-options">
                  {availableIps.map((ip) => (
                    <option key={ip} value={ip} />
                  ))}
                </datalist>
                <input
                  type="date"
                  value={draftFilter.from}
                  onChange={(e) => setDraftFilter((prev) => ({ ...prev, from: e.target.value }))}
                  aria-label="Datum od"
                  className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:border-[#0B57D0] focus:outline-none md:col-span-1 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <input
                  type="date"
                  value={draftFilter.to}
                  onChange={(e) => setDraftFilter((prev) => ({ ...prev, to: e.target.value }))}
                  aria-label="Datum do"
                  className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:border-[#0B57D0] focus:outline-none md:col-span-1 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <div className="col-span-2 flex items-center gap-1.5 md:col-span-2">
                  <button
                    type="submit"
                    className="h-8 flex-1 rounded-md bg-[#0B57D0] px-2.5 text-xs font-semibold text-white hover:bg-[#0947ad]"
                  >
                    Primijeni
                  </button>
                  {(hasActiveFilter ||
                    draftFilter.q ||
                    draftFilter.mode ||
                    draftFilter.eventType ||
                    draftFilter.client ||
                    draftFilter.from ||
                    draftFilter.to) && (
                    <button
                      type="button"
                      onClick={handleResetFilter}
                      className="h-8 rounded-md border border-slate-300 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      Očisti
                    </button>
                  )}
                </div>
              </form>
            </div>

            {dataError && (
              <div
                role="alert"
                className="mx-5 mt-3 flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{dataError}</span>
              </div>
            )}

            {/* Sadržaj aktivne kartice */}
            <div className="flex-1 overflow-y-auto px-5 py-4">
              {dataLoading && !stats ? (
                <div className="flex h-48 items-center justify-center gap-2 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Učitavanje dnevnika...</span>
                </div>
              ) : activeTab === 'stats' && stats ? (
                <div className="space-y-5">
                  {/* KPI sažetak */}
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
                      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                        <span>Jedinstvenih osoba</span>
                        <Users className="h-4 w-4 text-[#0B57D0] dark:text-blue-400" />
                      </div>
                      <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                        {stats.uniqueVisitors}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        IP adresa: <span className="font-mono tabular-nums">{stats.uniqueIps}</span>
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Ukupno pretraga</div>
                      <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                        {stats.totalSearches}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                        Zadnja: {formatTimestampHr(stats.lastEntryAt)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Prosjek po osobi
                      </div>
                      <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                        {stats.avgSearchesPerVisitor.toLocaleString('hr-HR')}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                        Od: {formatTimestampHr(stats.firstEntryAt)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Najčešći način</div>
                      <p className="mt-1.5 truncate text-xl font-bold text-slate-900 dark:text-white">
                        {stats.topMode?.label ?? '—'}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                        {stats.topMode ? `${stats.topMode.count} (${stats.topMode.percent}%)` : 'Nema zapisa'}
                      </p>
                    </div>
                  </div>

                  {stats.totalSearches === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
                      Trenutno nema zapisa koji odgovaraju odabranim filtrima.
                    </div>
                  ) : (
                    <>
                      <div className="grid gap-4 lg:grid-cols-2">
                        {/* Načini prijevoza */}
                        <section className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                            Odabrani načini prijevoza
                          </h3>
                          <div className="mt-3 space-y-2.5">
                            {stats.byMode.map((item) => (
                              <div key={item.key}>
                                <div className="flex items-center justify-between text-xs">
                                  <span className="font-medium text-slate-800 dark:text-slate-200">
                                    {item.label}
                                  </span>
                                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                                    {item.count} ({item.percent}%)
                                  </span>
                                </div>
                                <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                                  <div
                                    className="h-full rounded-full bg-[#0B57D0] dark:bg-blue-500"
                                    style={{ width: `${Math.max(4, item.percent)}%` }}
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        </section>

                        {/* Vrste događaja */}
                        <section className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                            Vrste aktivnosti
                          </h3>
                          <div className="mt-3 space-y-2.5">
                            {stats.byEventType.map((item) => (
                              <div key={item.key}>
                                <div className="flex items-center justify-between text-xs">
                                  <span className="font-medium text-slate-800 dark:text-slate-200">
                                    {item.label}
                                  </span>
                                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                                    {item.count} ({item.percent}%)
                                  </span>
                                </div>
                                <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                                  <div
                                    className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500"
                                    style={{ width: `${item.count > 0 ? Math.max(4, item.percent) : 0}%` }}
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        </section>
                      </div>

                      {/* Aktivnost po posjetitelju */}
                      <section className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                        <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                          Pretrage po osobi (IP adresa i anonimni ID)
                        </h3>
                        <div className="mt-3 overflow-x-auto">
                          <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                            <thead>
                              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-700 dark:text-slate-400">
                                <th className="py-2 pr-3 font-semibold">IP adresa</th>
                                <th className="py-2 pr-3 font-semibold">ID posjetitelja</th>
                                <th className="py-2 pr-3 font-semibold">Preglednik / OS</th>
                                <th className="py-2 pr-3 text-right font-semibold">Pretraga</th>
                                <th className="py-2 pr-3 text-right font-semibold">Polazišta</th>
                                <th className="py-2 pr-3 text-right font-semibold">Odredišta</th>
                                <th className="py-2 pr-3 font-semibold">Najčešći mod</th>
                                <th className="py-2 font-semibold">Zadnja aktivnost</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                              {stats.byVisitor.map((v) => (
                                <tr
                                  key={v.clientId}
                                  className="cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"
                                  onClick={() => handleFilterByClient(v.clientId)}
                                  title="Kliknite za prikaz zapisa ovog posjetitelja"
                                >
                                  <td className="py-2 pr-3 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                                    {v.clientIp}
                                  </td>
                                  <td className="py-2 pr-3 font-mono text-slate-600 dark:text-slate-300">
                                    {v.clientId}
                                  </td>
                                  <td className="py-2 pr-3 text-slate-600 dark:text-slate-300">
                                    {v.userAgentShort}
                                  </td>
                                  <td className="py-2 pr-3 text-right font-mono font-semibold tabular-nums text-[#0B57D0] dark:text-blue-400">
                                    {v.count}
                                  </td>
                                  <td className="py-2 pr-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                    {v.uniqueOrigins}
                                  </td>
                                  <td className="py-2 pr-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                    {v.uniqueDestinations}
                                  </td>
                                  <td className="max-w-[160px] truncate py-2 pr-3 text-slate-700 dark:text-slate-200">
                                    {v.topMode}
                                  </td>
                                  <td className="py-2 whitespace-nowrap font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                                    {formatTimestampHr(v.lastSeen)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </section>

                      {/* Aktivnost po satu i danu */}
                      <div className="grid gap-4 lg:grid-cols-2">
                        <section className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                            Aktivnost po satu (Zagreb)
                          </h3>
                          <div className="mt-4 flex h-28 items-end gap-1">
                            {stats.byHour.map((b) => (
                              <div
                                key={b.hour}
                                className="flex flex-1 flex-col items-center gap-1"
                                title={`${String(b.hour).padStart(2, '0')}:00 — ${b.count}`}
                              >
                                <div className="flex h-20 w-full items-end">
                                  <div
                                    className="w-full rounded-t bg-[#0B57D0]/85 dark:bg-blue-500/80"
                                    style={{
                                      height: b.count > 0 ? `${Math.max(8, (b.count / maxHourCount) * 100)}%` : '2px',
                                      opacity: b.count > 0 ? 1 : 0.25,
                                    }}
                                  />
                                </div>
                                {b.hour % 3 === 0 ? (
                                  <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                                    {String(b.hour).padStart(2, '0')}
                                  </span>
                                ) : (
                                  <span className="h-[14px]" aria-hidden="true" />
                                )}
                              </div>
                            ))}
                          </div>
                        </section>

                        <section className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                            Aktivnost po danima
                          </h3>
                          <div className="mt-3 space-y-1.5">
                            {stats.byDay.slice(-10).map((d) => (
                              <div key={d.day} className="flex items-center gap-2 text-xs">
                                <span className="w-20 shrink-0 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                  {d.day}
                                </span>
                                <div className="h-2.5 flex-1 overflow-hidden rounded bg-slate-100 dark:bg-slate-800">
                                  <div
                                    className="h-full rounded bg-slate-700 dark:bg-slate-300"
                                    style={{ width: `${Math.max(4, (d.count / maxDayCount) * 100)}%` }}
                                  />
                                </div>
                                <span className="w-8 shrink-0 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                                  {d.count}
                                </span>
                              </div>
                            ))}
                          </div>
                        </section>
                      </div>

                      {/* Top polazišta, odredišta i linije */}
                      <div className="grid gap-4 md:grid-cols-3">
                        <section className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                            Najčešća polazišta
                          </h3>
                          <ul className="mt-2.5 space-y-1.5 text-xs">
                            {stats.topOrigins.length === 0 ? (
                              <li className="text-slate-500">Nema podataka</li>
                            ) : (
                              stats.topOrigins.map((item) => (
                                <li
                                  key={item.label}
                                  className="flex items-center justify-between gap-2"
                                >
                                  <span className="truncate text-slate-800 dark:text-slate-200">
                                    {item.label}
                                  </span>
                                  <span className="shrink-0 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                    {item.count}
                                  </span>
                                </li>
                              ))
                            )}
                          </ul>
                        </section>

                        <section className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                            Najčešća odredišta
                          </h3>
                          <ul className="mt-2.5 space-y-1.5 text-xs">
                            {stats.topDestinations.length === 0 ? (
                              <li className="text-slate-500">Nema podataka</li>
                            ) : (
                              stats.topDestinations.map((item) => (
                                <li
                                  key={item.label}
                                  className="flex items-center justify-between gap-2"
                                >
                                  <span className="truncate text-slate-800 dark:text-slate-200">
                                    {item.label}
                                  </span>
                                  <span className="shrink-0 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                    {item.count}
                                  </span>
                                </li>
                              ))
                            )}
                          </ul>
                        </section>

                        <section className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                            Najčešće linije
                          </h3>
                          <ul className="mt-2.5 space-y-1.5 text-xs">
                            {stats.topLines.length === 0 ? (
                              <li className="text-slate-500">Nema podataka</li>
                            ) : (
                              stats.topLines.map((item) => (
                                <li
                                  key={item.label}
                                  className="flex items-center justify-between gap-2"
                                >
                                  <span className="truncate text-slate-800 dark:text-slate-200">
                                    {item.label}
                                  </span>
                                  <span className="shrink-0 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                    {item.count}
                                  </span>
                                </li>
                              ))
                            )}
                          </ul>
                        </section>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {entries.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
                      Nema zapisa za prikaz.
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                      <table className="w-full min-w-[820px] border-collapse text-left text-xs">
                        <thead className="bg-slate-50 text-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
                          <tr className="border-b border-slate-200 dark:border-slate-700">
                            <th className="px-3 py-2 font-semibold">Vrijeme</th>
                            <th className="px-3 py-2 font-semibold">Događaj</th>
                            <th className="px-3 py-2 font-semibold">IP / ID</th>
                            <th className="px-3 py-2 font-semibold">Polazište</th>
                            <th className="px-3 py-2 font-semibold">Odredište</th>
                            <th className="px-3 py-2 font-semibold">Način i linije</th>
                            <th className="px-3 py-2 text-right font-semibold">Trajanje</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {entries.map((entry) => (
                            <tr
                              key={entry.id}
                              className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                            >
                              <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                                {formatTimestampHr(entry.timestamp)}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap text-slate-800 dark:text-slate-200">
                                {SEARCH_LOG_EVENT_LABELS[entry.eventType] ?? entry.eventType}
                              </td>
                              <td className="px-3 py-2">
                                <div className="font-mono text-[11px] tabular-nums text-slate-900 dark:text-slate-100">
                                  {entry.clientIp}
                                </div>
                                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                  {entry.clientId} · {entry.userAgentShort}
                                </div>
                              </td>
                              <td className="max-w-[180px] px-3 py-2">
                                <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                                  {entry.originLabel}
                                </div>
                                {entry.originLat !== null && entry.originLng !== null && (
                                  <div className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                                    {entry.originLat.toFixed(4)}, {entry.originLng.toFixed(4)}
                                  </div>
                                )}
                              </td>
                              <td className="max-w-[180px] px-3 py-2">
                                {entry.destinationLabel ? (
                                  <>
                                    <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                                      {entry.destinationLabel}
                                    </div>
                                    {entry.destinationLat !== null &&
                                      entry.destinationLng !== null && (
                                        <div className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                                          {entry.destinationLat.toFixed(4)},{' '}
                                          {entry.destinationLng.toFixed(4)}
                                        </div>
                                      )}
                                  </>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="max-w-[220px] px-3 py-2">
                                <div className="truncate text-slate-800 dark:text-slate-200">
                                  {entry.selectedModeLabel}
                                </div>
                                {entry.selectedLines.length > 0 && (
                                  <div className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                                    Linije: {entry.selectedLines.join(', ')}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                                {entry.travelMinutes !== null ? `${entry.travelMinutes} min` : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Straničenje i brisanje */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={offset <= 0 || dataLoading}
                        onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        <span>Prethodna</span>
                      </button>
                      <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                        {totalFiltered === 0
                          ? '0'
                          : `${offset + 1}–${Math.min(offset + PAGE_SIZE, totalFiltered)}`}{' '}
                        / {totalFiltered}
                      </span>
                      <button
                        type="button"
                        disabled={offset + PAGE_SIZE >= totalFiltered || dataLoading}
                        onClick={() => setOffset((o) => o + PAGE_SIZE)}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <span>Sljedeća</span>
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div>
                      {confirmClear ? (
                        <div className="inline-flex items-center gap-2">
                          <span className="text-xs font-medium text-red-600 dark:text-red-400">
                            Obrisati sve zapise?
                          </span>
                          <button
                            type="button"
                            disabled={clearing}
                            onClick={() => void handleClearLogs()}
                            className="h-8 rounded-md bg-red-600 px-2.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                          >
                            {clearing ? 'Brisanje...' : 'Potvrdi'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmClear(false)}
                            className="h-8 rounded-md border border-slate-300 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            Odustani
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={totalAll === 0}
                          onClick={() => setConfirmClear(true)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-red-200 px-2.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-40 dark:border-red-900/60 dark:text-red-300 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Obriši dnevnik</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
