export type SearchLogEventType =
  | 'origin_search'
  | 'origin_pick'
  | 'route_inspect'
  | 'mode_select';

export const SEARCH_LOG_EVENT_TYPES: readonly SearchLogEventType[] = [
  'origin_search',
  'origin_pick',
  'route_inspect',
  'mode_select',
];

export const SEARCH_LOG_EVENT_LABELS: Record<SearchLogEventType, string> = {
  origin_search: 'Pretraga polazišta',
  origin_pick: 'Odabir polazišta na karti',
  route_inspect: 'Uvid u odredište',
  mode_select: 'Odabir opcije prijevoza',
};

const BUILTIN_MODE_LABELS: Record<string, string> = {
  walk: 'Pješačenje',
  bike: 'Bicikl',
  bajs: 'Bajs',
  tram: 'Tramvaj',
  bus: 'Autobus',
  rail: 'Vlak',
  car: 'Automobil',
};

export interface SearchLogEntry {
  id: string;
  timestamp: string;
  eventType: SearchLogEventType;
  clientIp: string;
  clientId: string;
  userAgentShort: string;
  originLabel: string;
  originLat: number | null;
  originLng: number | null;
  destinationLabel: string | null;
  destinationLat: number | null;
  destinationLng: number | null;
  modes: string[];
  selectedModeLabel: string;
  selectedLines: string[];
  useBajsForTransit: boolean;
  travelMinutes: number | null;
}

export interface SearchLogRecordPayload {
  eventType: SearchLogEventType;
  originLabel: string;
  originLat: number | null;
  originLng: number | null;
  destinationLabel: string | null;
  destinationLat: number | null;
  destinationLng: number | null;
  modes: string[];
  selectedModeLabel: string;
  selectedLines: string[];
  useBajsForTransit: boolean;
  travelMinutes: number | null;
}

export interface SearchLogFilter {
  q?: string;
  mode?: string;
  eventType?: string;
  client?: string;
  from?: string;
  to?: string;
}

export interface SearchLogBreakdownItem {
  key: string;
  label: string;
  count: number;
  percent: number;
}

export interface SearchLogVisitorStat {
  clientId: string;
  clientIp: string;
  userAgentShort: string;
  count: number;
  lastSeen: string;
  uniqueOrigins: number;
  uniqueDestinations: number;
  topMode: string;
}

export interface SearchLogStats {
  totalSearches: number;
  uniqueVisitors: number;
  uniqueIps: number;
  avgSearchesPerVisitor: number;
  firstEntryAt: string | null;
  lastEntryAt: string | null;
  topMode: SearchLogBreakdownItem | null;
  byMode: SearchLogBreakdownItem[];
  byEventType: Array<{
    key: SearchLogEventType;
    label: string;
    count: number;
    percent: number;
  }>;
  byVisitor: SearchLogVisitorStat[];
  byDay: Array<{ day: string; count: number }>;
  byHour: Array<{ hour: number; count: number }>;
  topOrigins: Array<{ label: string; count: number }>;
  topDestinations: Array<{ label: string; count: number }>;
  topLines: Array<{ label: string; count: number }>;
}

export interface LogAuthStatus {
  configured: boolean;
  setupRequired: boolean;
  authSource: 'env' | 'file' | 'none';
}

export function isSearchLogEventType(value: unknown): value is SearchLogEventType {
  return (
    typeof value === 'string' &&
    (SEARCH_LOG_EVENT_TYPES as readonly string[]).includes(value)
  );
}

export function sanitizeLogText(value: unknown, maxLen = 160): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function getModeDisplayLabel(modeKey: string): string {
  const normalized = modeKey.trim().toLowerCase();
  if (BUILTIN_MODE_LABELS[normalized]) {
    return BUILTIN_MODE_LABELS[normalized];
  }
  if (normalized.startsWith('custom:')) {
    return normalized.slice('custom:'.length) || modeKey;
  }
  return modeKey || 'Nepoznato';
}

function sanitizeCoord(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < min || value > max) return null;
  return Number(value.toFixed(5));
}

function sanitizeModeKey(value: unknown): string | null {
  const clean = sanitizeLogText(value, 64).toLowerCase();
  if (!clean) return null;
  if (!/^[a-z0-9:_-]+$/.test(clean)) return null;
  return clean;
}

export function summarizeUserAgent(rawUa: string): string {
  const ua = sanitizeLogText(rawUa, 280);
  if (!ua) return 'Nepoznat preglednik';

  let browser = 'Preglednik';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/opr\/|opera/i.test(ua)) browser = 'Opera';
  else if (/firefox\/|fxios\//i.test(ua)) browser = 'Firefox';
  else if (/chrome\/|crios\//i.test(ua) && !/chromium/i.test(ua)) browser = 'Chrome';
  else if (/safari\//i.test(ua) && !/chrome\//i.test(ua)) browser = 'Safari';
  else if (/curl/i.test(ua)) browser = 'curl';

  let os = 'Nepoznat OS';
  if (/iphone|ipad|ipod/i.test(ua)) os = 'iOS';
  else if (/android/i.test(ua)) os = 'Android';
  else if (/windows/i.test(ua)) os = 'Windows';
  else if (/mac os x|macintosh/i.test(ua)) os = 'macOS';
  else if (/linux/i.test(ua)) os = 'Linux';

  return `${browser} · ${os}`;
}

export function validateRecordPayload(raw: unknown): SearchLogRecordPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (!isSearchLogEventType(obj.eventType)) {
    return null;
  }

  const originLat = sanitizeCoord(obj.originLat, -90, 90);
  const originLng = sanitizeCoord(obj.originLng, -180, 180);
  const rawOriginLabel = sanitizeLogText(obj.originLabel, 140);
  const originLabel =
    rawOriginLabel ||
    (originLat !== null && originLng !== null
      ? `${originLat.toFixed(4)}, ${originLng.toFixed(4)}`
      : 'Nepoznato polazište');

  const destinationLat = sanitizeCoord(obj.destinationLat, -90, 90);
  const destinationLng = sanitizeCoord(obj.destinationLng, -180, 180);
  const rawDestLabel = sanitizeLogText(obj.destinationLabel, 140);
  const destinationLabel =
    rawDestLabel ||
    (destinationLat !== null && destinationLng !== null
      ? `${destinationLat.toFixed(4)}, ${destinationLng.toFixed(4)}`
      : null);

  const modes: string[] = [];
  if (Array.isArray(obj.modes)) {
    const seen = new Set<string>();
    for (const item of obj.modes.slice(0, 16)) {
      const m = sanitizeModeKey(item);
      if (m && !seen.has(m)) {
        seen.add(m);
        modes.push(m);
      }
    }
  }

  const selectedLines: string[] = [];
  if (Array.isArray(obj.selectedLines)) {
    const seen = new Set<string>();
    for (const item of obj.selectedLines.slice(0, 24)) {
      const line = sanitizeLogText(item, 48);
      if (line && !seen.has(line)) {
        seen.add(line);
        selectedLines.push(line);
      }
    }
  }

  const selectedModeLabel =
    sanitizeLogText(obj.selectedModeLabel, 140) ||
    (modes.length > 0 ? modes.map(getModeDisplayLabel).join(' + ') : 'Bez odabira');

  let travelMinutes: number | null = null;
  if (typeof obj.travelMinutes === 'number' && Number.isFinite(obj.travelMinutes)) {
    if (obj.travelMinutes >= 0 && obj.travelMinutes <= 600) {
      travelMinutes = Math.round(obj.travelMinutes);
    }
  }

  return {
    eventType: obj.eventType,
    originLabel,
    originLat,
    originLng,
    destinationLabel,
    destinationLat,
    destinationLng,
    modes,
    selectedModeLabel,
    selectedLines,
    useBajsForTransit: Boolean(obj.useBajsForTransit),
    travelMinutes,
  };
}

function parseDateBoundaryMs(value: string | undefined, endOfDay: boolean): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Podrška za YYYY-MM-DD i pune ISO datume
  const isoCandidate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`
    : trimmed;
  const ms = Date.parse(isoCandidate);
  return Number.isFinite(ms) ? ms : null;
}

export function matchesSearchLogFilter(entry: SearchLogEntry, filter: SearchLogFilter): boolean {
  if (filter.eventType && isSearchLogEventType(filter.eventType)) {
    if (entry.eventType !== filter.eventType) return false;
  }

  if (filter.mode) {
    const modeNeedle = filter.mode.trim().toLowerCase();
    if (modeNeedle) {
      const hasMode =
        entry.modes.some((m) => m.toLowerCase() === modeNeedle) ||
        entry.selectedModeLabel.toLowerCase().includes(modeNeedle);
      if (!hasMode) return false;
    }
  }

  if (filter.client) {
    const clientNeedle = filter.client.trim().toLowerCase();
    if (clientNeedle) {
      const matchesClient =
        entry.clientIp.toLowerCase().includes(clientNeedle) ||
        entry.clientId.toLowerCase().includes(clientNeedle);
      if (!matchesClient) return false;
    }
  }

  const fromMs = parseDateBoundaryMs(filter.from, false);
  const toMs = parseDateBoundaryMs(filter.to, true);
  if (fromMs !== null || toMs !== null) {
    const entryMs = Date.parse(entry.timestamp);
    if (!Number.isFinite(entryMs)) return false;
    if (fromMs !== null && entryMs < fromMs) return false;
    if (toMs !== null && entryMs > toMs) return false;
  }

  if (filter.q) {
    const needle = filter.q.trim().toLowerCase();
    if (needle) {
      const haystack = [
        entry.originLabel,
        entry.destinationLabel ?? '',
        entry.clientIp,
        entry.clientId,
        entry.userAgentShort,
        entry.selectedModeLabel,
        entry.modes.join(' '),
        entry.selectedLines.join(' '),
        SEARCH_LOG_EVENT_LABELS[entry.eventType],
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
  }

  return true;
}

export function filterSearchLogEntries(
  entries: SearchLogEntry[],
  filter: SearchLogFilter
): SearchLogEntry[] {
  return entries.filter((entry) => matchesSearchLogFilter(entry, filter));
}

const zagrebDayFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Zagreb',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const zagrebHourFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Zagreb',
  hour: '2-digit',
  hour12: false,
});

function toZagrebDayKey(iso: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  try {
    return zagrebDayFmt.format(new Date(ms));
  } catch {
    return iso.slice(0, 10);
  }
}

function toZagrebHour(iso: string): number | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  try {
    const raw = Number.parseInt(zagrebHourFmt.format(new Date(ms)), 10);
    if (!Number.isFinite(raw)) return null;
    return raw === 24 ? 0 : Math.max(0, Math.min(23, raw));
  } catch {
    return new Date(ms).getUTCHours();
  }
}

export function computeSearchLogStats(entries: SearchLogEntry[]): SearchLogStats {
  const totalSearches = entries.length;
  const visitorMap = new Map<
    string,
    {
      clientId: string;
      clientIp: string;
      userAgentShort: string;
      count: number;
      lastSeen: string;
      origins: Set<string>;
      destinations: Set<string>;
      modes: Map<string, number>;
    }
  >();
  const ipSet = new Set<string>();
  const modeCounts = new Map<string, number>();
  const eventCounts = new Map<SearchLogEventType, number>();
  const dayCounts = new Map<string, number>();
  const hourCounts = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }));
  const originCounts = new Map<string, number>();
  const destinationCounts = new Map<string, number>();
  const lineCounts = new Map<string, number>();

  let firstEntryAt: string | null = null;
  let lastEntryAt: string | null = null;

  for (const entry of entries) {
    if (!firstEntryAt || entry.timestamp < firstEntryAt) firstEntryAt = entry.timestamp;
    if (!lastEntryAt || entry.timestamp > lastEntryAt) lastEntryAt = entry.timestamp;

    if (entry.clientIp) ipSet.add(entry.clientIp);

    const vKey = entry.clientId || entry.clientIp || 'unknown';
    let visitor = visitorMap.get(vKey);
    if (!visitor) {
      visitor = {
        clientId: entry.clientId || vKey,
        clientIp: entry.clientIp || 'Nepoznato',
        userAgentShort: entry.userAgentShort || 'Nepoznat preglednik',
        count: 0,
        lastSeen: entry.timestamp,
        origins: new Set(),
        destinations: new Set(),
        modes: new Map(),
      };
      visitorMap.set(vKey, visitor);
    }
    visitor.count += 1;
    if (entry.timestamp > visitor.lastSeen) {
      visitor.lastSeen = entry.timestamp;
      if (entry.clientIp) visitor.clientIp = entry.clientIp;
      if (entry.userAgentShort) visitor.userAgentShort = entry.userAgentShort;
    }
    if (entry.originLabel) visitor.origins.add(entry.originLabel);
    if (entry.destinationLabel) visitor.destinations.add(entry.destinationLabel);

    const modeSummary = entry.selectedModeLabel || 'Bez odabira';
    visitor.modes.set(modeSummary, (visitor.modes.get(modeSummary) ?? 0) + 1);

    if (entry.modes.length > 0) {
      for (const m of entry.modes) {
        modeCounts.set(m, (modeCounts.get(m) ?? 0) + 1);
      }
    } else {
      modeCounts.set('none', (modeCounts.get('none') ?? 0) + 1);
    }

    eventCounts.set(entry.eventType, (eventCounts.get(entry.eventType) ?? 0) + 1);

    const dayKey = toZagrebDayKey(entry.timestamp);
    if (dayKey) dayCounts.set(dayKey, (dayCounts.get(dayKey) ?? 0) + 1);

    const hour = toZagrebHour(entry.timestamp);
    if (hour !== null && hourCounts[hour]) {
      hourCounts[hour].count += 1;
    }

    if (entry.originLabel) {
      originCounts.set(entry.originLabel, (originCounts.get(entry.originLabel) ?? 0) + 1);
    }
    if (entry.destinationLabel) {
      destinationCounts.set(
        entry.destinationLabel,
        (destinationCounts.get(entry.destinationLabel) ?? 0) + 1
      );
    }
    for (const line of entry.selectedLines) {
      lineCounts.set(line, (lineCounts.get(line) ?? 0) + 1);
    }
  }

  const byMode: SearchLogBreakdownItem[] = Array.from(modeCounts.entries())
    .map(([key, count]) => ({
      key,
      label: key === 'none' ? 'Bez odabira' : getModeDisplayLabel(key),
      count,
      percent: totalSearches > 0 ? Math.round((count / totalSearches) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'hr'));

  const byEventType = SEARCH_LOG_EVENT_TYPES.map((key) => {
    const count = eventCounts.get(key) ?? 0;
    return {
      key,
      label: SEARCH_LOG_EVENT_LABELS[key],
      count,
      percent: totalSearches > 0 ? Math.round((count / totalSearches) * 100) : 0,
    };
  }).sort((a, b) => b.count - a.count);

  const byVisitor: SearchLogVisitorStat[] = Array.from(visitorMap.values())
    .map((v) => {
      let topMode = '—';
      let topModeCount = -1;
      for (const [label, c] of v.modes.entries()) {
        if (c > topModeCount) {
          topModeCount = c;
          topMode = label;
        }
      }
      return {
        clientId: v.clientId,
        clientIp: v.clientIp,
        userAgentShort: v.userAgentShort,
        count: v.count,
        lastSeen: v.lastSeen,
        uniqueOrigins: v.origins.size,
        uniqueDestinations: v.destinations.size,
        topMode,
      };
    })
    .sort((a, b) => b.count - a.count || b.lastSeen.localeCompare(a.lastSeen))
    .slice(0, 50);

  const byDay = Array.from(dayCounts.entries())
    .map(([day, count]) => ({ day, count }))
    .sort((a, b) => a.day.localeCompare(b.day))
    .slice(-30);

  const topOrigins = Array.from(originCounts.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'hr'))
    .slice(0, 10);

  const topDestinations = Array.from(destinationCounts.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'hr'))
    .slice(0, 10);

  const topLines = Array.from(lineCounts.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'hr'))
    .slice(0, 15);

  const uniqueVisitors = visitorMap.size;

  return {
    totalSearches,
    uniqueVisitors,
    uniqueIps: ipSet.size,
    avgSearchesPerVisitor:
      uniqueVisitors > 0 ? Number((totalSearches / uniqueVisitors).toFixed(1)) : 0,
    firstEntryAt,
    lastEntryAt,
    topMode: byMode[0] ?? null,
    byMode,
    byEventType,
    byVisitor,
    byDay,
    byHour: hourCounts,
    topOrigins,
    topDestinations,
    topLines,
  };
}

/** Neutralizacija formula za Excel/Calc (sprječava CSV formula injection) */
export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function formatLogsAsCsv(entries: SearchLogEntry[]): string {
  const header = [
    'Vrijeme',
    'Vrsta događaja',
    'IP adresa',
    'ID posjetitelja',
    'Preglednik / OS',
    'Polazište',
    'Polazište lat',
    'Polazište lng',
    'Odredište',
    'Odredište lat',
    'Odredište lng',
    'Načini prijevoza',
    'Odabrana opcija',
    'Linije',
    'Bajs uz JPP',
    'Vrijeme putovanja (min)',
  ].map(escapeCsvCell);

  const rows = entries.map((entry) =>
    [
      entry.timestamp,
      SEARCH_LOG_EVENT_LABELS[entry.eventType] ?? entry.eventType,
      entry.clientIp,
      entry.clientId,
      entry.userAgentShort,
      entry.originLabel,
      entry.originLat ?? '',
      entry.originLng ?? '',
      entry.destinationLabel ?? '',
      entry.destinationLat ?? '',
      entry.destinationLng ?? '',
      entry.modes.map(getModeDisplayLabel).join(' + '),
      entry.selectedModeLabel,
      entry.selectedLines.join(', '),
      entry.useBajsForTransit ? 'Da' : 'Ne',
      entry.travelMinutes ?? '',
    ].map(escapeCsvCell)
  );

  return '\uFEFF' + [header.join(';'), ...rows.map((r) => r.join(';'))].join('\r\n');
}
