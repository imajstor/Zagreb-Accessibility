import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  BAJS_GBFS_BASE_URL,
  normalizeBajsGbfsPayload,
} from './src/lib/bajsGbfs';
import {
  DEFAULT_TRAVEL_SETTINGS,
  normalizeGbfsBaseUrlInput,
  normalizeTravelSettings,
} from './src/lib/travelSettings';
import {
  DEFAULT_CUSTOM_SYSTEM_COLOR,
  MAX_CUSTOM_GTFS_SYSTEMS,
  MAX_GTFS_UPLOAD_BYTES,
  isValidCustomSystemColor,
  isValidCustomSystemId,
  toCustomTransitMode,
} from './src/lib/customGtfs';
import { serializeGtfsDataset } from './src/lib/gtfsCompact';
import { parseGtfsZipBuffer } from './src/lib/gtfsParser';
import { simplifyPolylineKm } from './src/lib/routeHelpers';
import {
  type LogAuthStatus,
  type SearchLogEntry,
  type SearchLogFilter,
  computeSearchLogStats,
  filterSearchLogEntries,
  formatLogsAsCsv,
  sanitizeLogText,
  summarizeUserAgent,
  validateRecordPayload,
} from './src/lib/searchLog';
import type {
  BajsDataset,
  CustomGtfsSystemMeta,
  GbfsSourceStatus,
  GtfsSettingsPayload,
  GtfsSourceStatus,
  LatLng,
  TravelSettings,
} from './src/lib/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number.parseInt(process.env.PORT ?? '3000', 10) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

type GtfsSourceKey = 'zet' | 'hzpp';

/** Strogo dopušteni (allowlist) službeni GTFS izvori — sprječava proizvoljne zahtjeve */
const ALLOWED_GTFS_SOURCES: Record<
  GtfsSourceKey,
  { url: string; fallbackUrls?: string[]; fileName: string; label: string }
> = {
  zet: {
    url: 'https://www.zet.hr/gtfs-scheduled/latest',
    fallbackUrls: ['https://files.mobilitydatabase.org/tld-1071/latest.zip'],
    fileName: 'ZET-GTFS.zip',
    label: 'ZET GTFS (službeni)',
  },
  hzpp: {
    url: 'https://files.mobilitydatabase.org/mdb-3043/latest.zip',
    fileName: 'HZPP-GTFS.zip',
    label: 'HŽPP GTFS (službeni)',
  },
};

const MAX_GTFS_PROXY_BYTES = MAX_GTFS_UPLOAD_BYTES; // 60 MB
const GTFS_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 sati
const MAX_GTFS_REDIRECTS = 5;

const GTFS_DATA_DIR = path.resolve(__dirname, 'data', 'gtfs');
const GTFS_CUSTOM_DIR = path.resolve(GTFS_DATA_DIR, 'custom');
const GTFS_CONFIG_PATH = path.resolve(GTFS_DATA_DIR, 'config.json');

const LOG_DIR = path.resolve(__dirname, 'data', 'logs');
const LOG_FILE_PATH = path.resolve(LOG_DIR, 'search-log.jsonl');
const LOG_AUTH_FILE_PATH = path.resolve(LOG_DIR, 'auth.json');
const MAX_LOG_FILE_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_LOG_KEEP_LINES = 15000;
const LOG_SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 sati
const LOG_RECORD_RATE_LIMIT = 60; // po minuti po IP-u
const LOG_LOGIN_RATE_LIMIT = 10; // po 15 minuta po IP-u
const LOG_LOGIN_WINDOW_MS = 15 * 60 * 1000;
const VISITOR_COOKIE_NAME = 'iz_vid';

interface PersistedLogAuth {
  username: string;
  salt: string;
  hash: string;
  createdAt: string;
}

interface ActiveLogSession {
  username: string;
  expiresAt: number;
}

const logSessions = new Map<string, ActiveLogSession>();
const logRecordRateMap = new Map<string, { count: number; resetAt: number }>();
const logLoginRateMap = new Map<string, { count: number; resetAt: number }>();

function assertSafeLogPath(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(LOG_DIR + path.sep)) {
    throw new Error('Nevažeća putanja datoteke dnevnika.');
  }
  return resolved;
}

function ensureLogDir(): void {
  fs.mkdirSync(LOG_DIR, { recursive: true });
}

function normalizeClientIp(raw: string | undefined): string {
  if (!raw) return 'nepoznato';
  const first = raw.split(',')[0]?.trim() ?? '';
  const cleaned = first.replace(/^::ffff:/i, '');
  if (!cleaned) return 'nepoznato';
  return net.isIP(cleaned) ? cleaned : 'nepoznato';
}

function extractClientIp(req: express.Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    const candidate = normalizeClientIp(forwarded);
    if (candidate !== 'nepoznato') return candidate;
  }
  const direct = normalizeClientIp(req.ip || req.socket.remoteAddress);
  return direct;
}

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

function resolveVisitorId(req: express.Request, res: express.Response, clientIp: string, rawUa: string): string {
  const cookies = parseCookieHeader(req.headers.cookie);
  const existing = cookies[VISITOR_COOKIE_NAME];
  if (existing && /^[a-z0-9-]{8,40}$/i.test(existing)) {
    return existing;
  }
  const isHttps = req.secure || String(req.headers['x-forwarded-proto'] ?? '').includes('https');
  const generated = `pos-${crypto.createHash('sha256').update(`${clientIp}|${rawUa}`).digest('hex').slice(0, 12)}`;
  const cookieAttrs = isHttps
    ? `${VISITOR_COOKIE_NAME}=${generated}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=None; Partitioned`
    : `${VISITOR_COOKIE_NAME}=${generated}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`;
  res.append('Set-Cookie', cookieAttrs);
  return generated;
}

function checkRateLimit(
  bucket: Map<string, { count: number; resetAt: number }>,
  key: string,
  limit: number,
  windowMs: number
): boolean {
  const now = Date.now();
  if (bucket.size > 2000) {
    for (const [k, v] of bucket.entries()) {
      if (v.resetAt <= now) bucket.delete(k);
    }
  }
  const current = bucket.get(key);
  if (!current || current.resetAt <= now) {
    bucket.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (current.count >= limit) {
    return false;
  }
  current.count += 1;
  return true;
}

function sha256Equal(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a, 'utf-8').digest();
  const hb = crypto.createHash('sha256').update(b, 'utf-8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

function hashPasswordScrypt(password: string, saltHex: string): string {
  return crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64).toString('hex');
}

function loadPersistedLogAuth(): PersistedLogAuth | null {
  try {
    const safePath = assertSafeLogPath(LOG_AUTH_FILE_PATH);
    if (!fs.existsSync(safePath)) return null;
    const raw = JSON.parse(fs.readFileSync(safePath, 'utf-8')) as Partial<PersistedLogAuth>;
    if (
      typeof raw.username === 'string' &&
      raw.username.trim() &&
      typeof raw.salt === 'string' &&
      /^[0-9a-f]{32,64}$/i.test(raw.salt) &&
      typeof raw.hash === 'string' &&
      /^[0-9a-f]{128}$/i.test(raw.hash)
    ) {
      return {
        username: raw.username.trim(),
        salt: raw.salt,
        hash: raw.hash,
        createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
      };
    }
    return null;
  } catch {
    return null;
  }
}

function getLogAuthStatus(): LogAuthStatus {
  const envPass = process.env.LOG_ADMIN_PASS ?? '';
  if (envPass.length > 0) {
    return { configured: true, setupRequired: false, authSource: 'env' };
  }
  const fileAuth = loadPersistedLogAuth();
  if (fileAuth) {
    return { configured: true, setupRequired: false, authSource: 'file' };
  }
  return { configured: false, setupRequired: true, authSource: 'none' };
}

function verifyLogCredentials(username: string, password: string): { ok: boolean; canonicalUser: string } {
  const envPass = process.env.LOG_ADMIN_PASS ?? '';
  if (envPass.length > 0) {
    const envUser = (process.env.LOG_ADMIN_USER ?? '').trim() || 'admin';
    const userOk = sha256Equal(username, envUser);
    const passOk = sha256Equal(password, envPass);
    return { ok: userOk && passOk, canonicalUser: envUser };
  }
  const fileAuth = loadPersistedLogAuth();
  if (!fileAuth) {
    return { ok: false, canonicalUser: '' };
  }
  const userOk = sha256Equal(username, fileAuth.username);
  let passOk = false;
  try {
    const computed = Buffer.from(hashPasswordScrypt(password, fileAuth.salt), 'hex');
    const stored = Buffer.from(fileAuth.hash, 'hex');
    passOk = computed.length === stored.length && crypto.timingSafeEqual(computed, stored);
  } catch {
    passOk = false;
  }
  return { ok: userOk && passOk, canonicalUser: fileAuth.username };
}

function issueLogSession(username: string): { token: string; expiresAt: string } {
  const now = Date.now();
  for (const [k, v] of logSessions.entries()) {
    if (v.expiresAt <= now) logSessions.delete(k);
  }
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAtMs = now + LOG_SESSION_TTL_MS;
  logSessions.set(token, { username, expiresAt: expiresAtMs });
  return { token, expiresAt: new Date(expiresAtMs).toISOString() };
}

function extractBearerToken(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const match = /^Bearer\s+([0-9a-f]{64})$/i.exec(header.trim());
  return match ? match[1] : null;
}

function requireLogAdminAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  res.setHeader('Cache-Control', 'no-store');
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Potrebna je prijava za pristup dnevniku.' });
    return;
  }
  const session = logSessions.get(token);
  if (!session || session.expiresAt <= Date.now()) {
    if (session) logSessions.delete(token);
    res.status(401).json({ error: 'Sesija je istekla. Prijavite se ponovno.' });
    return;
  }
  next();
}

function appendSearchLogEntry(entry: SearchLogEntry): void {
  ensureLogDir();
  const safePath = assertSafeLogPath(LOG_FILE_PATH);
  const line = `${JSON.stringify(entry)}\n`;
  fs.appendFileSync(safePath, line, { encoding: 'utf-8', mode: 0o600 });

  // Jednostavna rotacija ako datoteka prijeđe 20 MB
  try {
    const stat = fs.statSync(safePath);
    if (stat.size > MAX_LOG_FILE_BYTES) {
      const lines = fs
        .readFileSync(safePath, 'utf-8')
        .split('\n')
        .filter((l) => l.trim().length > 0);
      const trimmed = lines.slice(-MAX_LOG_KEEP_LINES).join('\n') + '\n';
      writeFileAtomic(safePath, trimmed);
    }
  } catch {
    // Ako provjera veličine ne uspije, ne prekidamo zapis
  }
}

function readAllSearchLogEntries(): SearchLogEntry[] {
  try {
    const safePath = assertSafeLogPath(LOG_FILE_PATH);
    if (!fs.existsSync(safePath)) return [];
    const content = fs.readFileSync(safePath, 'utf-8');
    const out: SearchLogEntry[] = [];
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as SearchLogEntry;
        if (parsed && typeof parsed.id === 'string' && typeof parsed.timestamp === 'string') {
          out.push(parsed);
        }
      } catch {
        // Preskoči oštećenu liniju dnevnika
      }
    }
    return out;
  } catch {
    return [];
  }
}

function parseLogFilterFromQuery(query: express.Request['query']): SearchLogFilter {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 120) : undefined);
  return {
    q: str(query.q),
    mode: str(query.mode),
    eventType: str(query.eventType),
    client: str(query.client),
    from: str(query.from),
    to: str(query.to),
  };
}

interface PersistedSourceOverride {
  url: string;
  stopCount?: number;
  routeCount?: number;
  updatedAt?: string;
}

interface PersistedGbfsOverride {
  url: string;
  stationCount?: number;
  updatedAt?: string;
}

interface PersistedGtfsConfig {
  version: 1;
  sources: Partial<Record<GtfsSourceKey, PersistedSourceOverride>>;
  gbfs?: PersistedGbfsOverride;
  travelSettings?: TravelSettings;
  customSystems: CustomGtfsSystemMeta[];
}

function ensureGtfsDirs(): void {
  fs.mkdirSync(GTFS_CUSTOM_DIR, { recursive: true });
}

function writeFileAtomic(targetPath: string, data: Buffer | string): void {
  const parent = path.dirname(targetPath);
  fs.mkdirSync(parent, { recursive: true });
  const tmpPath = `${targetPath}.tmp-${crypto.randomBytes(6).toString('hex')}`;
  try {
    fs.writeFileSync(tmpPath, data);
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Zanemari grešku brisanja privremene datoteke
    }
    throw err;
  }
}

function resolveSafeCustomFile(fileName: string): string {
  const resolved = path.resolve(GTFS_CUSTOM_DIR, fileName);
  if (!resolved.startsWith(GTFS_CUSTOM_DIR + path.sep)) {
    throw new Error('Nevažeća putanja datoteke.');
  }
  return resolved;
}

function loadGtfsConfig(): PersistedGtfsConfig {
  try {
    if (!fs.existsSync(GTFS_CONFIG_PATH)) {
      return { version: 1, sources: {}, customSystems: [] };
    }
    const raw = JSON.parse(fs.readFileSync(GTFS_CONFIG_PATH, 'utf-8')) as Partial<PersistedGtfsConfig>;
    const customSystems = Array.isArray(raw.customSystems)
      ? raw.customSystems.filter(
          (item): item is CustomGtfsSystemMeta =>
            Boolean(item) &&
            typeof item.id === 'string' &&
            isValidCustomSystemId(item.id) &&
            typeof item.name === 'string' &&
            typeof item.color === 'string'
        )
      : [];
    const sources: Partial<Record<GtfsSourceKey, PersistedSourceOverride>> = {};
    if (raw.sources && typeof raw.sources === 'object') {
      for (const key of ['zet', 'hzpp'] as const) {
        const entry = raw.sources[key];
        if (entry && typeof entry.url === 'string' && entry.url.trim().length > 0) {
          sources[key] = {
            url: entry.url.trim(),
            stopCount: typeof entry.stopCount === 'number' ? entry.stopCount : undefined,
            routeCount: typeof entry.routeCount === 'number' ? entry.routeCount : undefined,
            updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : undefined,
          };
        }
      }
    }
    let gbfs: PersistedGbfsOverride | undefined;
    if (raw.gbfs && typeof raw.gbfs === 'object' && typeof raw.gbfs.url === 'string') {
      const normalized = normalizeGbfsBaseUrlInput(raw.gbfs.url);
      if (normalized) {
        gbfs = {
          url: normalized,
          stationCount: typeof raw.gbfs.stationCount === 'number' ? raw.gbfs.stationCount : undefined,
          updatedAt: typeof raw.gbfs.updatedAt === 'string' ? raw.gbfs.updatedAt : undefined,
        };
      }
    }
    const travelSettings = raw.travelSettings
      ? normalizeTravelSettings(raw.travelSettings)
      : { ...DEFAULT_TRAVEL_SETTINGS };
    return { version: 1, sources, gbfs, travelSettings, customSystems };
  } catch {
    return { version: 1, sources: {}, travelSettings: { ...DEFAULT_TRAVEL_SETTINGS }, customSystems: [] };
  }
}

function saveGtfsConfig(cfg: PersistedGtfsConfig): void {
  ensureGtfsDirs();
  writeFileAtomic(GTFS_CONFIG_PATH, JSON.stringify(cfg, null, 2));
}

function getEffectiveSourceUrl(source: GtfsSourceKey): string {
  const override = gtfsConfig.sources[source]?.url?.trim();
  return override || ALLOWED_GTFS_SOURCES[source].url;
}

function buildSourceStatus(source: GtfsSourceKey): GtfsSourceStatus {
  const def = ALLOWED_GTFS_SOURCES[source];
  const ov = gtfsConfig.sources[source];
  const runtime = parsedGtfsStats.get(source);
  const customUrl = ov?.url?.trim() || undefined;
  return {
    key: source,
    label: def.label,
    defaultUrl: def.url,
    customUrl,
    activeUrl: customUrl ?? def.url,
    isCustomUrl: Boolean(customUrl),
    stopCount: runtime?.stopCount ?? ov?.stopCount,
    routeCount: runtime?.routeCount ?? ov?.routeCount,
    updatedAt: runtime?.updatedAt ?? ov?.updatedAt,
  };
}

function getEffectiveGbfsBaseUrl(): string {
  const override = gtfsConfig.gbfs?.url?.trim();
  return override || BAJS_GBFS_BASE_URL;
}

function buildGbfsStatus(): GbfsSourceStatus {
  const ov = gtfsConfig.gbfs;
  const customUrl = ov?.url?.trim() || undefined;
  return {
    defaultUrl: BAJS_GBFS_BASE_URL,
    customUrl,
    activeUrl: customUrl ?? BAJS_GBFS_BASE_URL,
    isCustomUrl: Boolean(customUrl),
    stationCount: cachedBajsGbfs?.dataset.stations.length ?? ov?.stationCount,
    updatedAt: cachedBajsGbfs
      ? new Date(cachedBajsGbfs.fetchedAt).toISOString()
      : ov?.updatedAt,
  };
}

function buildSettingsPayload(): GtfsSettingsPayload {
  return {
    sources: {
      zet: buildSourceStatus('zet'),
      hzpp: buildSourceStatus('hzpp'),
    },
    gbfs: buildGbfsStatus(),
    travelSettings: normalizeTravelSettings(gtfsConfig.travelSettings ?? DEFAULT_TRAVEL_SETTINGS),
    customSystems: gtfsConfig.customSystems,
  };
}

function sanitizeDisplayFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? 'gtfs.zip';
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]+/g, '_').trim();
  return (cleaned || 'gtfs.zip').slice(0, 80);
}

function sanitizeSystemName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (cleaned.length < 1 || cleaned.length > 32) return null;
  return cleaned;
}

function isZipSignature(buf: Buffer): boolean {
  if (buf.byteLength < 4) return false;
  return (
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    ((buf[2] === 0x03 && buf[3] === 0x04) ||
      (buf[2] === 0x05 && buf[3] === 0x06) ||
      (buf[2] === 0x07 && buf[3] === 0x08))
  );
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  const family = net.isIP(ip);
  if (family === 4) return isPrivateOrReservedIpv4(ip);
  if (family === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true;
    }
    if (ip.startsWith('ff')) return true;
    const mappedPrefix = '::ffff:';
    if (ip.startsWith(mappedPrefix)) {
      const rest = ip.slice(mappedPrefix.length);
      if (net.isIP(rest) === 4) return isPrivateOrReservedIpv4(rest);
      return true;
    }
    return false;
  }
  return true;
}

async function validateExternalGtfsUrl(rawUrl: string): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    return { ok: false, error: 'Unesite valjanu HTTP ili HTTPS adresu (do 2048 znakova).' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Uneseni link nije valjana web adresa.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Dopuštene su isključivo https:// ili http:// adrese.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Adresa ne smije sadržavati korisničko ime ni lozinku.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return { ok: false, error: 'Pristup lokalnim i internim mrežnim adresama nije dopušten.' };
  }

  if (net.isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host)) {
      return { ok: false, error: 'Pristup privatnim ili rezerviranim IP adresama nije dopušten.' };
    }
    return { ok: true, url: parsed };
  }

  try {
    const records = await dns.lookup(host, { all: true, verbatim: true });
    if (records.length === 0) {
      return { ok: false, error: 'Nije moguće razriješiti domenu unesenog GTFS linka.' };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return { ok: false, error: 'Domena pokazuje na internu mrežnu adresu i nije dopuštena.' };
      }
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, error: 'Nije moguće pronaći poslužitelj na unesenoj adresi.' };
  }
}

function removeFileIfExists(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // Zanemari ako datoteka već ne postoji
  }
}

const MAX_GBFS_PROXY_BYTES = 5 * 1024 * 1024; // 5 MB po GBFS datoteci
const GBFS_MIN_REFRESH_INTERVAL_MS = 10 * 1000; // 10 s zaštita od učestalog ručnog osvježavanja
const GBFS_STALE_FALLBACK_MAX_MS = 30 * 60 * 1000; // 30 min rezervni presjek pri privremenom ispadu

type RouteProfile = 'foot' | 'bike' | 'car';

/** Strogo dopušteni (allowlist) OSRM poslužitelji po prometnom profilu (nikad iz korisničkog unosa) */
const ALLOWED_ROUTE_UPSTREAMS: Record<RouteProfile, readonly string[]> = {
  car: [
    'https://routing.openstreetmap.de/routed-car/route/v1/driving/',
    'https://router.project-osrm.org/route/v1/driving/',
  ],
  bike: ['https://routing.openstreetmap.de/routed-bike/route/v1/driving/'],
  foot: ['https://routing.openstreetmap.de/routed-foot/route/v1/driving/'],
};

/** Dopušteni geografski okvir (šire zagrebačko područje) — sprječava zlouporabu kao globalni proxy */
const ROUTE_BOUNDS = { minLat: 45.0, maxLat: 46.4, minLng: 15.0, maxLng: 17.0 };
const ROUTE_OUTPUT_MARGIN_DEG = 0.5;
const MAX_ROUTE_BATCH = 12;
const MIN_ROUTE_POINTS = 2;
const MAX_ROUTE_POINTS = 80;
const MAX_ROUTE_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB
const ROUTE_TIMEOUT_MS = 7500;
const ROUTE_CACHE_MAX = 600;
const ROUTE_CACHE_TTL_MS = 30 * 60 * 1000; // 30 min
const ROUTE_RATE_WINDOW_MS = 60 * 1000; // 60 s
const ROUTE_RATE_MAX_REQ = 60;
const ROUTE_RATE_MAX_KEYS = 2000;
const ROUTE_MAX_OUTPUT_POINTS = 2500;
const ROUTE_BATCH_CONCURRENCY = 4;

interface ValidatedRouteItem {
  id?: string;
  profile: RouteProfile;
  points: LatLng[];
  continueStraight: boolean;
}

interface ComputedRouteData {
  points: LatLng[];
  distanceMeters: number;
  durationSeconds: number;
}

interface CachedRouteEntry {
  data: ComputedRouteData;
  expiresAt: number;
}

const routeLruCache = new Map<string, CachedRouteEntry>();
const inFlightRoutes = new Map<string, Promise<ComputedRouteData | null>>();
const routeRateBuckets = new Map<string, number[]>();

interface CachedParsedGtfs {
  jsonBuffer: Buffer;
  gzipBuffer: Buffer;
  expiresAt: number;
}

const parsedGtfsCache = new Map<GtfsSourceKey, CachedParsedGtfs>();
const parsedGtfsStats = new Map<GtfsSourceKey, { stopCount: number; routeCount: number; updatedAt: string }>();
const inFlightParsedGtfs = new Map<GtfsSourceKey, Promise<CachedParsedGtfs>>();
const customGtfsCache = new Map<string, { jsonBuffer: Buffer; gzipBuffer: Buffer }>();
const gtfsConfig = loadGtfsConfig();

interface CachedBajsGbfs {
  dataset: BajsDataset;
  expiresAt: number;
  fetchedAt: number;
}

let cachedBajsGbfs: CachedBajsGbfs | null = null;
let inFlightBajsGbfs: Promise<BajsDataset> | null = null;

function isGtfsSourceKey(value: unknown): value is GtfsSourceKey {
  return value === 'zet' || value === 'hzpp';
}

async function fetchExternalGtfsZip(
  rawUrl: string,
  label: string,
  timeoutMs = 25000
): Promise<{ status: number; buffer?: Buffer; error?: string }> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= MAX_GTFS_REDIRECTS; hop++) {
    const check = await validateExternalGtfsUrl(currentUrl);
    if (!check.ok) {
      return { status: 400, error: check.error };
    }

    try {
      const upstream = await fetch(check.url.toString(), {
        headers: {
          'User-Agent': 'IzohroneZagreb/1.0',
          Accept: 'application/zip, application/octet-stream, */*',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (upstream.status >= 300 && upstream.status < 400) {
        const location = upstream.headers.get('location');
        if (!location) {
          return { status: 502, error: `Udaljeni poslužitelj (${label}) vratio je prazno preusmjeravanje.` };
        }
        if (hop === MAX_GTFS_REDIRECTS) {
          return { status: 502, error: `Udaljeni poslužitelj (${label}) ima previše preusmjeravanja.` };
        }
        currentUrl = new URL(location, check.url).toString();
        continue;
      }

      if (!upstream.ok || !upstream.body) {
        return {
          status: 502,
          error: `Udaljeni poslužitelj (${label}) vratio je status ${upstream.status}. Preuzmite ZIP ručno i učitajte ga u Postavkama.`,
        };
      }

      const contentLength = Number.parseInt(upstream.headers.get('content-length') ?? '0', 10);
      if (Number.isFinite(contentLength) && contentLength > MAX_GTFS_PROXY_BYTES) {
        return { status: 413, error: 'GTFS arhiva premašuje dopušteno ograničenje od 60 MB.' };
      }

      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      const reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_GTFS_PROXY_BYTES) {
          await reader.cancel();
          return { status: 413, error: 'GTFS arhiva premašuje dopušteno ograničenje od 60 MB.' };
        }
        chunks.push(value);
      }

      const buffer = Buffer.concat(chunks, totalBytes);
      if (!isZipSignature(buffer)) {
        return {
          status: 400,
          error: `Adresa (${label}) ne vraća valjanu ZIP datoteku. Provjerite vodi li link izravno na GTFS .zip arhivu.`,
        };
      }

      return { status: 200, buffer };
    } catch {
      return {
        status: 502,
        error: `Preuzimanje ${label} GTFS datoteke nije uspjelo (istek vremena ili mrežna greška).`,
      };
    }
  }
  return { status: 502, error: `Preuzimanje ${label} GTFS datoteke nije uspjelo.` };
}

async function fetchAllowlistedGtfsZip(
  source: GtfsSourceKey
): Promise<{ status: number; buffer?: Buffer; error?: string }> {
  const override = gtfsConfig.sources[source]?.url?.trim();
  const label = source.toUpperCase();
  if (override) {
    return fetchExternalGtfsZip(override, label, 25000);
  }
  const def = ALLOWED_GTFS_SOURCES[source];
  const candidates = [def.url, ...(def.fallbackUrls ?? [])];
  let lastResult: { status: number; buffer?: Buffer; error?: string } = {
    status: 502,
    error: `Preuzimanje ${label} GTFS datoteke nije uspjelo.`,
  };
  for (let i = 0; i < candidates.length; i++) {
    const isLast = i === candidates.length - 1;
    const timeoutMs = isLast ? 30000 : 6000;
    const res = await fetchExternalGtfsZip(candidates[i], label, timeoutMs);
    if (res.buffer) return res;
    lastResult = res;
  }
  return lastResult;
}

async function parseAndCacheSourceBuffer(
  source: GtfsSourceKey,
  buffer: Buffer
): Promise<{ cached: CachedParsedGtfs; stopCount: number; routeCount: number; updatedAt: string }> {
  const dataset = await parseGtfsZipBuffer(buffer, {
    sourceName: ALLOWED_GTFS_SOURCES[source].label,
  });
  const compact = serializeGtfsDataset(dataset);
  const jsonBuffer = Buffer.from(JSON.stringify(compact), 'utf-8');
  const gzipBuffer = gzipSync(jsonBuffer, { level: 6 });
  const updatedAt = new Date().toISOString();
  const cached: CachedParsedGtfs = {
    jsonBuffer,
    gzipBuffer,
    expiresAt: Date.now() + GTFS_CACHE_TTL_MS,
  };
  return {
    cached,
    stopCount: dataset.stops.length,
    routeCount: dataset.routes.length,
    updatedAt,
  };
}

async function parseAndCacheSourceFromUrl(
  source: GtfsSourceKey,
  url: string
): Promise<{ cached: CachedParsedGtfs; stopCount: number; routeCount: number; updatedAt: string }> {
  const fetched = await fetchExternalGtfsZip(url, source.toUpperCase());
  if (!fetched.buffer) {
    const err = new Error(fetched.error ?? 'Preuzimanje GTFS arhive nije uspjelo.') as Error & {
      httpStatus?: number;
    };
    err.httpStatus = fetched.status;
    throw err;
  }
  return parseAndCacheSourceBuffer(source, fetched.buffer);
}

async function getParsedGtfsCached(source: GtfsSourceKey, forceRefresh: boolean): Promise<CachedParsedGtfs> {
  const now = Date.now();
  const cached = parsedGtfsCache.get(source);
  if (!forceRefresh && cached && cached.expiresAt > now) {
    return cached;
  }
  const existing = inFlightParsedGtfs.get(source);
  if (!forceRefresh && existing) {
    return existing;
  }

  const job = (async () => {
    const fetched = await fetchAllowlistedGtfsZip(source);
    if (!fetched.buffer) {
      const err = new Error(fetched.error ?? 'Preuzimanje GTFS arhive nije uspjelo.') as Error & {
        httpStatus?: number;
      };
      err.httpStatus = fetched.status;
      throw err;
    }
    const res = await parseAndCacheSourceBuffer(source, fetched.buffer);
    parsedGtfsCache.set(source, res.cached);
    parsedGtfsStats.set(source, {
      stopCount: res.stopCount,
      routeCount: res.routeCount,
      updatedAt: res.updatedAt,
    });
    return res.cached;
  })().finally(() => {
    inFlightParsedGtfs.delete(source);
  });

  inFlightParsedGtfs.set(source, job);
  return job;
}

async function persistCustomSystemDataset(
  system: CustomGtfsSystemMeta,
  zipBuffer: Buffer,
  metaUpdate: { sourceType: 'zip' | 'url'; sourceUrl?: string; fileName?: string }
): Promise<CustomGtfsSystemMeta> {
  if (!isZipSignature(zipBuffer)) {
    const err = new Error('Datoteka nije valjana ZIP arhiva.') as Error & { httpStatus?: number };
    err.httpStatus = 400;
    throw err;
  }
  const dataset = await parseGtfsZipBuffer(zipBuffer, {
    sourceName: system.name,
    overrideMode: toCustomTransitMode(system.id),
    overrideColor: system.color,
  });
  const compact = serializeGtfsDataset(dataset);
  const jsonBuffer = Buffer.from(JSON.stringify(compact), 'utf-8');
  const gzipBuffer = gzipSync(jsonBuffer, { level: 6 });

  const zipPath = resolveSafeCustomFile(`${system.id}.zip`);
  const compactPath = resolveSafeCustomFile(`${system.id}.compact.json`);
  writeFileAtomic(zipPath, zipBuffer);
  writeFileAtomic(compactPath, jsonBuffer);

  customGtfsCache.set(system.id, { jsonBuffer, gzipBuffer });

  system.sourceType = metaUpdate.sourceType;
  system.sourceUrl = metaUpdate.sourceUrl;
  system.fileName = metaUpdate.fileName;
  system.hasData = true;
  system.stopCount = dataset.stops.length;
  system.routeCount = dataset.routes.length;
  system.sizeBytes = zipBuffer.byteLength;
  system.updatedAt = new Date().toISOString();
  saveGtfsConfig(gtfsConfig);
  return system;
}

function getCustomParsedCached(id: string): { jsonBuffer: Buffer; gzipBuffer: Buffer } | null {
  const cached = customGtfsCache.get(id);
  if (cached) return cached;
  const compactPath = resolveSafeCustomFile(`${id}.compact.json`);
  if (!fs.existsSync(compactPath)) return null;
  const jsonBuffer = fs.readFileSync(compactPath);
  const gzipBuffer = gzipSync(jsonBuffer, { level: 6 });
  const entry = { jsonBuffer, gzipBuffer };
  customGtfsCache.set(id, entry);
  return entry;
}

async function fetchExternalGbfsJson(rawUrl: string): Promise<unknown> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= MAX_GTFS_REDIRECTS; hop++) {
    const check = await validateExternalGtfsUrl(currentUrl);
    if (!check.ok) {
      throw new Error(`GBFS adresa nije dopuštena: ${check.error}`);
    }
    const upstream = await fetch(check.url.toString(), {
      headers: {
        'User-Agent': 'IzohroneZagreb/1.0',
        Accept: 'application/json',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });

    if (upstream.status >= 300 && upstream.status < 400) {
      const location = upstream.headers.get('location');
      if (!location) {
        throw new Error('GBFS poslužitelj vratio je prazno preusmjeravanje.');
      }
      if (hop === MAX_GTFS_REDIRECTS) {
        throw new Error('GBFS poslužitelj ima previše preusmjeravanja.');
      }
      currentUrl = new URL(location, check.url).toString();
      continue;
    }

    if (!upstream.ok || !upstream.body) {
      throw new Error(`GBFS poslužitelj vratio je status ${upstream.status}.`);
    }

    const contentLength = Number.parseInt(upstream.headers.get('content-length') ?? '0', 10);
    if (Number.isFinite(contentLength) && contentLength > MAX_GBFS_PROXY_BYTES) {
      throw new Error('GBFS odgovor premašuje dopušteno ograničenje od 5 MB.');
    }

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_GBFS_PROXY_BYTES) {
        await reader.cancel();
        throw new Error('GBFS odgovor premašuje dopušteno ograničenje od 5 MB.');
      }
      chunks.push(value);
    }

    const text = Buffer.concat(chunks, totalBytes).toString('utf-8');
    return JSON.parse(text) as unknown;
  }
  throw new Error('GBFS dohvat nije uspio.');
}

async function fetchBajsDatasetFromBaseUrl(baseUrl: string): Promise<BajsDataset> {
  const [systemInfo, stationInfo, stationStatus] = await Promise.all([
    fetchExternalGbfsJson(`${baseUrl}system_information.json`),
    fetchExternalGbfsJson(`${baseUrl}station_information.json`),
    fetchExternalGbfsJson(`${baseUrl}station_status.json`),
  ]);
  const fetchedAt = Date.now();
  const dataset = normalizeBajsGbfsPayload(systemInfo, stationInfo, stationStatus, fetchedAt);
  if (dataset.stations.length === 0) {
    throw new Error('GBFS feed trenutno ne sadrži nijednu valjanu stanicu.');
  }
  return dataset;
}

async function getBajsGbfsCached(forceRefresh: boolean): Promise<BajsDataset> {
  const now = Date.now();
  if (cachedBajsGbfs) {
    const withinCooldown = now - cachedBajsGbfs.fetchedAt < GBFS_MIN_REFRESH_INTERVAL_MS;
    if ((!forceRefresh && cachedBajsGbfs.expiresAt > now) || (forceRefresh && withinCooldown)) {
      return cachedBajsGbfs.dataset;
    }
  }
  if (inFlightBajsGbfs) {
    return inFlightBajsGbfs;
  }

  const baseUrl = getEffectiveGbfsBaseUrl();
  const job = (async () => {
    try {
      const dataset = await fetchBajsDatasetFromBaseUrl(baseUrl);
      const fetchedAt = dataset.fetchedAt;
      cachedBajsGbfs = {
        dataset,
        fetchedAt,
        expiresAt: fetchedAt + dataset.ttl * 1000,
      };
      return dataset;
    } catch (err) {
      if (cachedBajsGbfs && Date.now() - cachedBajsGbfs.fetchedAt <= GBFS_STALE_FALLBACK_MAX_MS) {
        return { ...cachedBajsGbfs.dataset, stale: true };
      }
      throw err;
    }
  })().finally(() => {
    inFlightBajsGbfs = null;
  });

  inFlightBajsGbfs = job;
  return job;
}

function isRouteProfile(value: unknown): value is RouteProfile {
  return value === 'foot' || value === 'bike' || value === 'car';
}

function isPointInRouteBounds(lat: number, lng: number, margin = 0): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= ROUTE_BOUNDS.minLat - margin &&
    lat <= ROUTE_BOUNDS.maxLat + margin &&
    lng >= ROUTE_BOUNDS.minLng - margin &&
    lng <= ROUTE_BOUNDS.maxLng + margin
  );
}

function validateRouteItem(raw: unknown): ValidatedRouteItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!isRouteProfile(obj.profile)) return null;
  if (!Array.isArray(obj.points)) return null;
  if (obj.points.length < MIN_ROUTE_POINTS || obj.points.length > MAX_ROUTE_POINTS) return null;

  const points: LatLng[] = [];
  for (const pt of obj.points) {
    if (!pt || typeof pt !== 'object') return null;
    const p = pt as Record<string, unknown>;
    if (typeof p.lat !== 'number' || typeof p.lng !== 'number') return null;
    if (!isPointInRouteBounds(p.lat, p.lng)) return null;
    points.push({ lat: p.lat, lng: p.lng });
  }

  let id: string | undefined;
  if (typeof obj.id === 'string' && obj.id.length > 0) {
    if (obj.id.length > 64) return null;
    id = obj.id;
  } else if (obj.id !== undefined) {
    return null;
  }

  return {
    id,
    profile: obj.profile,
    points,
    continueStraight: obj.continueStraight === true,
  };
}

function checkRouteRateLimit(clientKey: string): boolean {
  const now = Date.now();
  const cutoff = now - ROUTE_RATE_WINDOW_MS;
  let stamps = routeRateBuckets.get(clientKey);
  if (stamps) {
    stamps = stamps.filter((ts) => ts > cutoff);
  } else {
    stamps = [];
  }
  if (stamps.length >= ROUTE_RATE_MAX_REQ) {
    routeRateBuckets.set(clientKey, stamps);
    return false;
  }
  stamps.push(now);
  routeRateBuckets.delete(clientKey);
  routeRateBuckets.set(clientKey, stamps);

  if (routeRateBuckets.size > ROUTE_RATE_MAX_KEYS) {
    for (const [k, list] of routeRateBuckets.entries()) {
      const fresh = list.filter((ts) => ts > cutoff);
      if (fresh.length === 0) routeRateBuckets.delete(k);
      if (routeRateBuckets.size <= ROUTE_RATE_MAX_KEYS) break;
    }
    while (routeRateBuckets.size > ROUTE_RATE_MAX_KEYS) {
      const oldest = routeRateBuckets.keys().next().value;
      if (oldest === undefined) break;
      routeRateBuckets.delete(oldest);
    }
  }
  return true;
}

function makeServerRouteCacheKey(item: ValidatedRouteItem): string {
  const coords = item.points.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join(';');
  return `${item.profile}|${item.continueStraight ? 1 : 0}|${coords}`;
}

function capRoutePoints(points: LatLng[]): LatLng[] {
  let out = simplifyPolylineKm(points, 0.005);
  if (out.length > ROUTE_MAX_OUTPUT_POINTS) out = simplifyPolylineKm(out, 0.012);
  if (out.length > ROUTE_MAX_OUTPUT_POINTS) out = simplifyPolylineKm(out, 0.025);
  if (out.length > ROUTE_MAX_OUTPUT_POINTS) {
    const stride = Math.ceil((out.length - 1) / (ROUTE_MAX_OUTPUT_POINTS - 1));
    const sampled: LatLng[] = [];
    for (let i = 0; i < out.length - 1; i += stride) sampled.push(out[i]);
    sampled.push(out[out.length - 1]);
    out = sampled;
  }
  return out.map((p) => ({
    lat: Number(p.lat.toFixed(6)),
    lng: Number(p.lng.toFixed(6)),
  }));
}

async function fetchSingleOsrmRoute(baseUrl: string, item: ValidatedRouteItem): Promise<ComputedRouteData | null> {
  const coordPath = item.points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  const qs = new URLSearchParams({
    overview: 'full',
    geometries: 'geojson',
    steps: 'false',
    continue_straight: item.continueStraight ? 'true' : 'default',
  });
  const targetUrl = `${baseUrl}${coordPath}?${qs.toString()}`;

  try {
    const upstream = await fetch(targetUrl, {
      headers: {
        'User-Agent': 'IzohroneZagreb/1.0',
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(ROUTE_TIMEOUT_MS),
    });

    if (!upstream.ok || !upstream.body) return null;

    const contentLength = Number.parseInt(upstream.headers.get('content-length') ?? '0', 10);
    if (Number.isFinite(contentLength) && contentLength > MAX_ROUTE_RESPONSE_BYTES) return null;

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_ROUTE_RESPONSE_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }

    const parsed = JSON.parse(Buffer.concat(chunks, totalBytes).toString('utf-8')) as {
      code?: unknown;
      routes?: Array<{
        distance?: unknown;
        duration?: unknown;
        geometry?: { type?: unknown; coordinates?: unknown };
      }>;
    };

    if (parsed?.code !== 'Ok' || !Array.isArray(parsed.routes) || parsed.routes.length === 0) return null;
    const best = parsed.routes[0];
    const coords = best?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) return null;

    const rawPoints: LatLng[] = [];
    for (const pair of coords) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const lng = pair[0];
      const lat = pair[1];
      if (typeof lat !== 'number' || typeof lng !== 'number') continue;
      if (!isPointInRouteBounds(lat, lng, ROUTE_OUTPUT_MARGIN_DEG)) continue;
      rawPoints.push({ lat, lng });
    }
    if (rawPoints.length < 2) return null;

    const distanceMeters = typeof best.distance === 'number' && Number.isFinite(best.distance) ? Math.round(best.distance) : 0;
    const durationSeconds = typeof best.duration === 'number' && Number.isFinite(best.duration) ? Math.round(best.duration) : 0;
    return {
      points: capRoutePoints(rawPoints),
      distanceMeters,
      durationSeconds,
    };
  } catch {
    return null;
  }
}

async function resolveRouteCached(item: ValidatedRouteItem): Promise<ComputedRouteData | null> {
  const key = makeServerRouteCacheKey(item);
  const now = Date.now();
  const cached = routeLruCache.get(key);
  if (cached) {
    if (cached.expiresAt > now) {
      routeLruCache.delete(key);
      routeLruCache.set(key, cached);
      return cached.data;
    }
    routeLruCache.delete(key);
  }

  const existing = inFlightRoutes.get(key);
  if (existing) return existing;

  const job = (async () => {
    const upstreams = ALLOWED_ROUTE_UPSTREAMS[item.profile];
    for (const baseUrl of upstreams) {
      const data = await fetchSingleOsrmRoute(baseUrl, item);
      if (data) {
        while (routeLruCache.size >= ROUTE_CACHE_MAX) {
          const oldest = routeLruCache.keys().next().value;
          if (oldest === undefined) break;
          routeLruCache.delete(oldest);
        }
        routeLruCache.set(key, { data, expiresAt: Date.now() + ROUTE_CACHE_TTL_MS });
        return data;
      }
    }
    return null;
  })().finally(() => {
    inFlightRoutes.delete(key);
  });

  inFlightRoutes.set(key, job);
  return job;
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx]);
    }
  });
  await Promise.all(runners);
  return results;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  /** Provjera dostupnosti poslužitelja */
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  /** Zapisivanje događaja pretrage u serversku JSONL log datoteku */
  app.post('/api/logs/record', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const clientIp = extractClientIp(req);
    if (!checkRateLimit(logRecordRateMap, clientIp, LOG_RECORD_RATE_LIMIT, 60_000)) {
      res.status(429).json({ error: 'Previše zahtjeva za zapisivanje dnevnika.' });
      return;
    }

    const validated = validateRecordPayload(req.body);
    if (!validated) {
      res.status(400).json({ error: 'Neispravni podaci zapisa.' });
      return;
    }

    const rawUa = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
    const clientId = resolveVisitorId(req, res, clientIp, rawUa);
    const entry: SearchLogEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      ...validated,
      clientIp,
      clientId,
      userAgentShort: summarizeUserAgent(rawUa),
    };

    try {
      appendSearchLogEntry(entry);
      res.status(201).json({ ok: true, id: entry.id });
    } catch {
      res.status(500).json({ error: 'Zapis u dnevnik trenutno nije uspio.' });
    }
  });

  /** Status autentifikacije za pregled dnevnika pretraživanja */
  app.get('/api/logs/auth/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getLogAuthStatus());
  });

  /** Jednokratno postavljanje korisničkog imena i lozinke (samo kad env i auth.json nisu postavljeni) */
  app.post('/api/logs/auth/setup', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const status = getLogAuthStatus();
    if (!status.setupRequired) {
      res.status(409).json({ error: 'Pristup dnevniku je već konfiguriran.' });
      return;
    }

    const username = sanitizeLogText(req.body?.username, 48);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (username.length < 3 || username.length > 48) {
      res.status(400).json({ error: 'Korisničko ime mora sadržavati između 3 i 48 znakova.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Lozinka mora sadržavati najmanje 8 znakova.' });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashPasswordScrypt(password, salt);
    const record: PersistedLogAuth = {
      username,
      salt,
      hash,
      createdAt: new Date().toISOString(),
    };

    try {
      ensureLogDir();
      const safePath = assertSafeLogPath(LOG_AUTH_FILE_PATH);
      fs.writeFileSync(safePath, JSON.stringify(record, null, 2), {
        encoding: 'utf-8',
        flag: 'wx',
        mode: 0o600,
      });
      const session = issueLogSession(username);
      res.status(201).json({
        token: session.token,
        username,
        expiresAt: session.expiresAt,
        authSource: 'file',
      });
    } catch (err) {
      const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (code === 'EEXIST') {
        res.status(409).json({ error: 'Pristup dnevniku je već konfiguriran.' });
        return;
      }
      res.status(500).json({ error: 'Spremanje pristupnih podataka nije uspjelo.' });
    }
  });

  /** Prijava administratora dnevnika */
  app.post('/api/logs/auth/login', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const clientIp = extractClientIp(req);
    if (!checkRateLimit(logLoginRateMap, clientIp, LOG_LOGIN_RATE_LIMIT, LOG_LOGIN_WINDOW_MS)) {
      res.status(429).json({ error: 'Previše neuspjelih pokušaja prijave. Pokušajte za 15 minuta.' });
      return;
    }

    const status = getLogAuthStatus();
    if (!status.configured) {
      res.status(409).json({ error: 'Najprije postavite korisničko ime i lozinku za dnevnik.' });
      return;
    }

    const username = sanitizeLogText(req.body?.username, 64);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!username || !password) {
      res.status(400).json({ error: 'Unesite korisničko ime i lozinku.' });
      return;
    }

    const check = verifyLogCredentials(username, password);
    if (!check.ok) {
      res.status(401).json({ error: 'Neispravno korisničko ime ili lozinka.' });
      return;
    }

    logLoginRateMap.delete(clientIp);
    const session = issueLogSession(check.canonicalUser);
    res.json({
      token: session.token,
      username: check.canonicalUser,
      expiresAt: session.expiresAt,
      authSource: status.authSource,
    });
  });

  /** Odjava administratora dnevnika */
  app.post('/api/logs/auth/logout', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const token = extractBearerToken(req);
    if (token) logSessions.delete(token);
    res.json({ ok: true });
  });

  /** Pregled i pretraživanje zapisa dnevnika (zaštićeno prijavom) */
  app.get('/api/logs', requireLogAdminAuth, (req, res) => {
    const allEntries = readAllSearchLogEntries();
    const filter = parseLogFilterFromQuery(req.query);
    const filtered = filterSearchLogEntries(allEntries, filter);
    // Najnoviji zapisi prvi
    const sorted = filtered.slice().reverse();

    const rawLimit = Number.parseInt(String(req.query.limit ?? '50'), 10);
    const rawOffset = Number.parseInt(String(req.query.offset ?? '0'), 10);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(250, rawLimit)) : 50;
    const offset = Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0;

    const modeSet = new Set<string>();
    const clientSet = new Set<string>();
    for (const entry of allEntries) {
      for (const m of entry.modes) modeSet.add(m);
      if (entry.clientIp) clientSet.add(entry.clientIp);
    }

    res.json({
      entries: sorted.slice(offset, offset + limit),
      total: sorted.length,
      totalAll: allEntries.length,
      limit,
      offset,
      availableModes: Array.from(modeSet).sort(),
      availableIps: Array.from(clientSet).sort(),
    });
  });

  /** Statistička analiza dnevnika pretraživanja (zaštićeno prijavom) */
  app.get('/api/logs/stats', requireLogAdminAuth, (req, res) => {
    const allEntries = readAllSearchLogEntries();
    const filter = parseLogFilterFromQuery(req.query);
    const filtered = filterSearchLogEntries(allEntries, filter);
    res.json({
      stats: computeSearchLogStats(filtered),
      totalAll: allEntries.length,
    });
  });

  /** Preuzimanje dnevnika u CSV ili JSONL formatu (zaštićeno prijavom) */
  app.get('/api/logs/download', requireLogAdminAuth, (req, res) => {
    const format = String(req.query.format ?? 'csv').toLowerCase() === 'jsonl' ? 'jsonl' : 'csv';
    const allEntries = readAllSearchLogEntries();
    const filter = parseLogFilterFromQuery(req.query);
    const filtered = filterSearchLogEntries(allEntries, filter).slice().reverse();
    const dateStamp = new Date().toISOString().slice(0, 10);

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    if (format === 'jsonl') {
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="izohrone-log-${dateStamp}.jsonl"`);
      const body = filtered.map((e) => JSON.stringify(e)).join('\n') + (filtered.length ? '\n' : '');
      res.send(body);
    } else {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="izohrone-log-${dateStamp}.csv"`);
      res.send(formatLogsAsCsv(filtered));
    }
  });

  /** Brisanje svih zapisa dnevnika (zaštićeno prijavom) */
  app.delete('/api/logs', requireLogAdminAuth, (_req, res) => {
    try {
      ensureLogDir();
      const safePath = assertSafeLogPath(LOG_FILE_PATH);
      writeFileAtomic(safePath, '');
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Brisanje dnevnika nije uspjelo.' });
    }
  });

  /** Vraća javni status konfiguracije (bez ikakvog izlaganja API ključeva) */
  app.get('/api/config', (_req, res) => {
    const configured = Boolean(
      (process.env.VITE_GOOGLE_MAPS_API_KEY ?? '').trim() ||
        (process.env.GOOGLE_MAPS_API_KEY ?? '').trim()
    );
    res.json({ googleMapsConfigured: configured });
  });

  /** Proxy za geokodiranje adresa putem Nominatim OpenStreetMap API-ja (Zagreb bias) */
  app.get('/api/geocode', async (req, res) => {
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (rawQuery.length < 2 || rawQuery.length > 120) {
      res.status(400).json({ error: 'Upit mora sadržavati između 2 i 120 znakova.', results: [] });
      return;
    }

    try {
      const params = new URLSearchParams({
        q: rawQuery,
        format: 'jsonv2',
        addressdetails: '1',
        countrycodes: 'hr',
        viewbox: '15.72,45.95,16.28,45.65',
        bounded: '0',
        limit: '6',
        'accept-language': 'hr',
      });

      const upstream = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
        headers: {
          'User-Agent': 'IzohroneZagreb/1.0 (https://izohrone-zagreb.local)',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(6500),
      });

      if (!upstream.ok) {
        res.status(200).json({
          results: [],
          warning: 'Nominatim servis trenutno ne odgovara. Prikazani su lokalni zagrebački rezultati.',
        });
        return;
      }

      const payload = (await upstream.json()) as Array<{
        display_name?: string;
        name?: string;
        lat?: string;
        lon?: string;
        address?: Record<string, string>;
      }>;

      const results = (Array.isArray(payload) ? payload : [])
        .map((item) => {
          const lat = Number.parseFloat(item.lat ?? '');
          const lng = Number.parseFloat(item.lon ?? '');
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
          const parts = (item.display_name ?? '').split(',').map((s) => s.trim()).filter(Boolean);
          const label = item.name?.trim() || parts[0] || rawQuery;
          const subtitle = parts.slice(item.name ? 1 : 1, 3).join(', ') || 'Zagreb, Hrvatska';
          return { label, subtitle, lat, lng, source: 'nominatim' as const };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      res.json({ results });
    } catch {
      res.status(200).json({
        results: [],
        warning: 'Vanjska pretraga adresa trenutno nije dostupna. Koriste se lokalna čvorišta.',
      });
    }
  });

  /** Dohvat postavki GTFS izvora (ZET/HŽPP URL-ovi i vlastiti sustavi) */
  app.get('/api/settings/gtfs-sources', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildSettingsPayload());
  });

  /** Ažuriranje i provjera prilagođene URL adrese za ZET ili HŽPP GTFS */
  app.put('/api/settings/gtfs-sources/:key', async (req, res) => {
    const rawKey = String(req.params.key ?? '').trim().toLowerCase();
    if (!isGtfsSourceKey(rawKey)) {
      res.status(400).json({ error: 'Dopušteni GTFS izvori su isključivo "zet" ili "hzpp".' });
      return;
    }
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const check = await validateExternalGtfsUrl(rawUrl);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }

    try {
      const normalizedUrl = check.url.toString();
      let parsed: { cached: CachedParsedGtfs; stopCount: number; routeCount: number; updatedAt: string };
      if (normalizedUrl === ALLOWED_GTFS_SOURCES[rawKey].url) {
        delete gtfsConfig.sources[rawKey];
        const fetched = await fetchAllowlistedGtfsZip(rawKey);
        if (!fetched.buffer) {
          const err = new Error(fetched.error ?? 'Preuzimanje GTFS arhive nije uspjelo.') as Error & {
            httpStatus?: number;
          };
          err.httpStatus = fetched.status;
          throw err;
        }
        parsed = await parseAndCacheSourceBuffer(rawKey, fetched.buffer);
      } else {
        parsed = await parseAndCacheSourceFromUrl(rawKey, normalizedUrl);
      }
      parsedGtfsCache.set(rawKey, parsed.cached);
      parsedGtfsStats.set(rawKey, {
        stopCount: parsed.stopCount,
        routeCount: parsed.routeCount,
        updatedAt: parsed.updatedAt,
      });
      const isDefaultUrl = normalizedUrl === ALLOWED_GTFS_SOURCES[rawKey].url;
      if (isDefaultUrl) {
        delete gtfsConfig.sources[rawKey];
      } else {
        gtfsConfig.sources[rawKey] = {
          url: normalizedUrl,
          stopCount: parsed.stopCount,
          routeCount: parsed.routeCount,
          updatedAt: parsed.updatedAt,
        };
      }
      saveGtfsConfig(gtfsConfig);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ source: buildSourceStatus(rawKey), settings: buildSettingsPayload() });
    } catch (err) {
      const status =
        typeof err === 'object' && err !== null && 'httpStatus' in err && typeof (err as { httpStatus?: unknown }).httpStatus === 'number'
          ? (err as { httpStatus: number }).httpStatus
          : 400;
      const message = err instanceof Error ? err.message : 'Dohvat ili obrada GTFS linka nije uspjela.';
      res.status(status).json({ error: message });
    }
  });

  /** Vraćanje ZET ili HŽPP GTFS izvora na zadanu službenu adresu */
  app.delete('/api/settings/gtfs-sources/:key', (req, res) => {
    const rawKey = String(req.params.key ?? '').trim().toLowerCase();
    if (!isGtfsSourceKey(rawKey)) {
      res.status(400).json({ error: 'Dopušteni GTFS izvori su isključivo "zet" ili "hzpp".' });
      return;
    }
    delete gtfsConfig.sources[rawKey];
    parsedGtfsCache.delete(rawKey);
    parsedGtfsStats.delete(rawKey);
    saveGtfsConfig(gtfsConfig);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ source: buildSourceStatus(rawKey), settings: buildSettingsPayload() });
  });

  /** Ažuriranje i provjera prilagođene osnovne URL adrese za GBFS (BAJS Zagreb) */
  app.put('/api/settings/gbfs-source', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const normalized = normalizeGbfsBaseUrlInput(rawUrl);
    if (!normalized) {
      res.status(400).json({ error: 'Unesite valjanu HTTP ili HTTPS adresu osnovne GBFS mape.' });
      return;
    }
    const check = await validateExternalGtfsUrl(normalized);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }

    try {
      const dataset = await fetchBajsDatasetFromBaseUrl(normalized);
      const updatedAt = new Date().toISOString();
      cachedBajsGbfs = {
        dataset,
        fetchedAt: dataset.fetchedAt,
        expiresAt: dataset.fetchedAt + dataset.ttl * 1000,
      };
      gtfsConfig.gbfs = {
        url: normalized,
        stationCount: dataset.stations.length,
        updatedAt,
      };
      saveGtfsConfig(gtfsConfig);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ gbfs: buildGbfsStatus(), dataset, settings: buildSettingsPayload() });
    } catch (err) {
      const message =
        err instanceof Error && err.message.startsWith('GBFS')
          ? err.message
          : 'Provjera ili dohvat unesenog GBFS izvora nije uspio.';
      res.status(400).json({ error: message });
    }
  });

  /** Vraćanje GBFS izvora na zadanu službenu adresu */
  app.delete('/api/settings/gbfs-source', (_req, res) => {
    delete gtfsConfig.gbfs;
    cachedBajsGbfs = null;
    saveGtfsConfig(gtfsConfig);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ gbfs: buildGbfsStatus(), settings: buildSettingsPayload() });
  });

  /** Spremanje postavki brzina kretanja i težine udaljenosti (funkcija troška) */
  app.put('/api/settings/travel', (req, res) => {
    const next = normalizeTravelSettings(req.body);
    gtfsConfig.travelSettings = next;
    saveGtfsConfig(gtfsConfig);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ travelSettings: next, settings: buildSettingsPayload() });
  });

  /** Vraćanje brzina kretanja i težine udaljenosti na zadane vrijednosti */
  app.delete('/api/settings/travel', (_req, res) => {
    gtfsConfig.travelSettings = { ...DEFAULT_TRAVEL_SETTINGS };
    saveGtfsConfig(gtfsConfig);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ travelSettings: gtfsConfig.travelSettings, settings: buildSettingsPayload() });
  });

  /** Popis svih dodatnih vlastitih GTFS sustava */
  app.get('/api/gtfs/custom', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ customSystems: gtfsConfig.customSystems });
  });

  /** Kreiranje novog vlastitog GTFS sustava (npr. Metro, BRT) */
  app.post('/api/gtfs/custom', (req, res) => {
    if (gtfsConfig.customSystems.length >= MAX_CUSTOM_GTFS_SYSTEMS) {
      res.status(400).json({ error: `Najveći dopušteni broj dodatnih sustava je ${MAX_CUSTOM_GTFS_SYSTEMS}.` });
      return;
    }
    const name = sanitizeSystemName(req.body?.name);
    if (!name) {
      res.status(400).json({ error: 'Naziv sustava mora imati između 1 i 32 znaka.' });
      return;
    }
    const rawColor = typeof req.body?.color === 'string' ? req.body.color.trim() : DEFAULT_CUSTOM_SYSTEM_COLOR;
    const color = isValidCustomSystemColor(rawColor) ? rawColor.toUpperCase() : DEFAULT_CUSTOM_SYSTEM_COLOR;

    let id = crypto.randomBytes(6).toString('hex');
    while (gtfsConfig.customSystems.some((s) => s.id === id)) {
      id = crypto.randomBytes(6).toString('hex');
    }

    const system: CustomGtfsSystemMeta = {
      id,
      name,
      color,
      sourceType: 'none',
      hasData: false,
      stopCount: 0,
      routeCount: 0,
      sizeBytes: 0,
    };
    gtfsConfig.customSystems.push(system);
    saveGtfsConfig(gtfsConfig);
    res.status(201).json({ system, customSystems: gtfsConfig.customSystems });
  });

  /** Uređivanje naziva ili boje vlastitog sustava */
  app.patch('/api/gtfs/custom/:id', (req, res) => {
    const id = String(req.params.id ?? '').trim();
    if (!isValidCustomSystemId(id)) {
      res.status(400).json({ error: 'Nevažeći identifikator sustava.' });
      return;
    }
    const system = gtfsConfig.customSystems.find((s) => s.id === id);
    if (!system) {
      res.status(404).json({ error: 'Sustav nije pronađen.' });
      return;
    }
    if (req.body?.name !== undefined) {
      const nextName = sanitizeSystemName(req.body.name);
      if (!nextName) {
        res.status(400).json({ error: 'Naziv sustava mora imati između 1 i 32 znaka.' });
        return;
      }
      system.name = nextName;
    }
    if (req.body?.color !== undefined) {
      const rawColor = typeof req.body.color === 'string' ? req.body.color.trim() : '';
      if (!isValidCustomSystemColor(rawColor)) {
        res.status(400).json({ error: 'Odaberite jednu od ponuđenih boja sustava.' });
        return;
      }
      system.color = rawColor.toUpperCase();
    }
    saveGtfsConfig(gtfsConfig);
    res.json({ system, customSystems: gtfsConfig.customSystems });
  });

  /** Učitavanje i trajno spremanje GTFS ZIP arhive za vlastiti sustav */
  app.post(
    '/api/gtfs/custom/:id/upload',
    express.raw({
      type: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'],
      limit: `${Math.floor(MAX_GTFS_PROXY_BYTES / (1024 * 1024))}mb`,
    }),
    async (req: express.Request, res: express.Response) => {
      const id = String(req.params.id ?? '').trim();
      if (!isValidCustomSystemId(id)) {
        res.status(400).json({ error: 'Nevažeći identifikator sustava.' });
        return;
      }
      const system = gtfsConfig.customSystems.find((s) => s.id === id);
      if (!system) {
        res.status(404).json({ error: 'Sustav nije pronađen.' });
        return;
      }
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.byteLength === 0) {
        res.status(400).json({ error: 'Datoteka nije poslana ili je prazna.' });
        return;
      }
      if (body.byteLength > MAX_GTFS_PROXY_BYTES) {
        res.status(413).json({ error: 'GTFS ZIP arhiva premašuje dopušteno ograničenje od 60 MB.' });
        return;
      }

      const rawNameHeader = req.headers['x-file-name'];
      let rawFileName = `${system.name}.zip`;
      if (typeof rawNameHeader === 'string' && rawNameHeader.trim()) {
        try {
          rawFileName = decodeURIComponent(rawNameHeader.slice(0, 400));
        } catch {
          rawFileName = rawNameHeader.slice(0, 160);
        }
      } else if (typeof req.query.fileName === 'string' && req.query.fileName.trim()) {
        rawFileName = req.query.fileName;
      }
      const fileName = sanitizeDisplayFileName(rawFileName);

      try {
        const updated = await persistCustomSystemDataset(system, body, {
          sourceType: 'zip',
          fileName,
          sourceUrl: undefined,
        });
        res.setHeader('Cache-Control', 'no-store');
        res.json({ system: updated, customSystems: gtfsConfig.customSystems });
      } catch (err) {
        const status =
          typeof err === 'object' && err !== null && 'httpStatus' in err && typeof (err as { httpStatus?: unknown }).httpStatus === 'number'
            ? (err as { httpStatus: number }).httpStatus
            : 400;
        const message = err instanceof Error ? err.message : 'Obrada GTFS ZIP arhive nije uspjela.';
        res.status(status).json({ error: message });
      }
    },
    (err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (!err) {
        next();
        return;
      }
      const errObj = err as { type?: string; status?: number; message?: string };
      if (errObj.type === 'entity.too.large' || errObj.status === 413) {
        res.status(413).json({
          error: 'GTFS ZIP arhiva premašuje dopušteno ograničenje od 60 MB.',
        });
        return;
      }
      res.status(400).json({
        error: errObj.message || 'Slanje GTFS ZIP datoteke nije uspjelo.',
      });
    }
  );

  /** Dohvat i trajno spremanje GTFS ZIP arhive s vanjskog URL linka za vlastiti sustav */
  app.post('/api/gtfs/custom/:id/fetch', async (req, res) => {
    const id = String(req.params.id ?? '').trim();
    if (!isValidCustomSystemId(id)) {
      res.status(400).json({ error: 'Nevažeći identifikator sustava.' });
      return;
    }
    const system = gtfsConfig.customSystems.find((s) => s.id === id);
    if (!system) {
      res.status(404).json({ error: 'Sustav nije pronađen.' });
      return;
    }
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const fetched = await fetchExternalGtfsZip(rawUrl, system.name);
    if (!fetched.buffer) {
      res.status(fetched.status).json({ error: fetched.error ?? 'Preuzimanje GTFS arhive nije uspjelo.' });
      return;
    }
    try {
      const updated = await persistCustomSystemDataset(system, fetched.buffer, {
        sourceType: 'url',
        sourceUrl: rawUrl,
        fileName: undefined,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ system: updated, customSystems: gtfsConfig.customSystems });
    } catch (err) {
      const status =
        typeof err === 'object' && err !== null && 'httpStatus' in err && typeof (err as { httpStatus?: unknown }).httpStatus === 'number'
          ? (err as { httpStatus: number }).httpStatus
          : 400;
      const message = err instanceof Error ? err.message : 'Obrada GTFS arhive s linka nije uspjela.';
      res.status(status).json({ error: message });
    }
  });

  /** Uklanjanje GTFS zapisa s postojećeg sustava (sustav ostaje u izborniku zasivljen) */
  app.delete('/api/gtfs/custom/:id/data', (req, res) => {
    const id = String(req.params.id ?? '').trim();
    if (!isValidCustomSystemId(id)) {
      res.status(400).json({ error: 'Nevažeći identifikator sustava.' });
      return;
    }
    const system = gtfsConfig.customSystems.find((s) => s.id === id);
    if (!system) {
      res.status(404).json({ error: 'Sustav nije pronađen.' });
      return;
    }
    removeFileIfExists(resolveSafeCustomFile(`${id}.zip`));
    removeFileIfExists(resolveSafeCustomFile(`${id}.compact.json`));
    customGtfsCache.delete(id);
    system.sourceType = 'none';
    system.sourceUrl = undefined;
    system.fileName = undefined;
    system.hasData = false;
    system.stopCount = 0;
    system.routeCount = 0;
    system.sizeBytes = 0;
    system.updatedAt = undefined;
    saveGtfsConfig(gtfsConfig);
    res.json({ system, customSystems: gtfsConfig.customSystems });
  });

  /** Potpuno brisanje vlastitog sustava i njegovih datoteka */
  app.delete('/api/gtfs/custom/:id', (req, res) => {
    const id = String(req.params.id ?? '').trim();
    if (!isValidCustomSystemId(id)) {
      res.status(400).json({ error: 'Nevažeći identifikator sustava.' });
      return;
    }
    const idx = gtfsConfig.customSystems.findIndex((s) => s.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Sustav nije pronađen.' });
      return;
    }
    removeFileIfExists(resolveSafeCustomFile(`${id}.zip`));
    removeFileIfExists(resolveSafeCustomFile(`${id}.compact.json`));
    customGtfsCache.delete(id);
    gtfsConfig.customSystems.splice(idx, 1);
    saveGtfsConfig(gtfsConfig);
    res.json({ ok: true, customSystems: gtfsConfig.customSystems });
  });

  /** Predobrađeni kompaktni GTFS zapis za odabrani vlastiti sustav */
  app.get('/api/gtfs/custom/:id/parsed', (req, res) => {
    const id = String(req.params.id ?? '').trim();
    if (!isValidCustomSystemId(id)) {
      res.status(400).json({ error: 'Nevažeći identifikator sustava.' });
      return;
    }
    const system = gtfsConfig.customSystems.find((s) => s.id === id);
    if (!system || !system.hasData) {
      res.status(404).json({ error: 'Sustavu nije pridružen GTFS zapis.' });
      return;
    }
    const cached = getCustomParsedCached(id);
    if (!cached) {
      res.status(404).json({ error: 'Spremljeni GTFS zapis nije pronađen na poslužitelju.' });
      return;
    }
    const acceptEncoding = String(req.headers['accept-encoding'] ?? '');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Vary', 'Accept-Encoding');
    if (acceptEncoding.includes('gzip')) {
      res.setHeader('Content-Encoding', 'gzip');
      res.send(cached.gzipBuffer);
    } else {
      res.send(cached.jsonBuffer);
    }
  });

  /** Proxy za preuzimanje sirovih službenih ZET / HŽPP GTFS ZIP arhiva */
  app.get('/api/gtfs/fetch', async (req, res) => {
    const raw = typeof req.query.source === 'string' ? req.query.source.trim().toLowerCase() : '';
    if (!isGtfsSourceKey(raw)) {
      res.status(400).json({ error: 'Dopušteni GTFS izvori su isključivo "zet" ili "hzpp".' });
      return;
    }

    const fetched = await fetchAllowlistedGtfsZip(raw);
    if (!fetched.buffer) {
      res.status(fetched.status).json({ error: fetched.error });
      return;
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${ALLOWED_GTFS_SOURCES[raw].fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(fetched.buffer);
  });

  /** Predobrađeni i predmemorirani kompaktni GTFS (brzo učitavanje svih 155 ZET linija bez zamrzavanja preglednika) */
  app.get('/api/gtfs/parsed', async (req, res) => {
    const raw = typeof req.query.source === 'string' ? req.query.source.trim().toLowerCase() : '';
    if (!isGtfsSourceKey(raw)) {
      res.status(400).json({ error: 'Dopušteni GTFS izvori su isključivo "zet" ili "hzpp".' });
      return;
    }
    const forceRefresh = req.query.refresh === '1';

    try {
      const cached = await getParsedGtfsCached(raw, forceRefresh);
      const acceptEncoding = String(req.headers['accept-encoding'] ?? '');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', forceRefresh ? 'no-store' : 'public, max-age=3600');
      res.setHeader('Vary', 'Accept-Encoding');
      if (acceptEncoding.includes('gzip')) {
        res.setHeader('Content-Encoding', 'gzip');
        res.send(cached.gzipBuffer);
      } else {
        res.send(cached.jsonBuffer);
      }
    } catch (err) {
      const status =
        typeof err === 'object' && err !== null && 'httpStatus' in err && typeof (err as { httpStatus?: unknown }).httpStatus === 'number'
          ? (err as { httpStatus: number }).httpStatus
          : 502;
      const message = err instanceof Error ? err.message : 'Obrada GTFS podataka nije uspjela.';
      res.status(status).json({ error: message });
    }
  });

  /** Proxy za službeni BAJS Zagreb GBFS v2 feed (Sustav javnih bicikala d.o.o.) — operativni presjek */
  app.get('/api/gbfs/bajs', async (req, res) => {
    const forceRefresh = req.query.refresh === '1';
    try {
      const dataset = await getBajsGbfsCached(forceRefresh);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', forceRefresh ? 'no-store' : 'public, max-age=30');
      res.json(dataset);
    } catch (err) {
      const message =
        err instanceof Error && err.message.startsWith('GBFS')
          ? err.message
          : 'Dohvat BAJS Zagreb GBFS podataka trenutno nije uspio. Pokušajte ponovno za nekoliko trenutaka.';
      res.status(502).json({ error: message });
    }
  });

  /**
   * Proxy za usklađivanje prikazanih ruta s OpenStreetMap cestovnom, biciklističkom i pješačkom mrežom.
   * Podržava pojedinačni zahtjev ili skupni zahtjev (do 12 dionica) uz strogu validaciju i ograničenje učestalosti.
   */
  app.post('/api/route', async (req, res) => {
    const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkRouteRateLimit(clientKey)) {
      res.status(429).json({ error: 'Previše zahtjeva za izračun ruta. Pokušajte ponovno za minutu.' });
      return;
    }

    const body = req.body;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Neispravno tijelo zahtjeva.' });
      return;
    }

    const isBatch = Array.isArray((body as { requests?: unknown }).requests);
    if (isBatch) {
      const rawList = (body as { requests: unknown[] }).requests;
      if (rawList.length === 0 || rawList.length > MAX_ROUTE_BATCH) {
        res.status(400).json({ error: `Skupni zahtjev mora sadržavati između 1 i ${MAX_ROUTE_BATCH} dionica.` });
        return;
      }
      const validated: ValidatedRouteItem[] = [];
      for (const rawItem of rawList) {
        const parsed = validateRouteItem(rawItem);
        if (!parsed) {
          res.status(400).json({ error: 'Neispravan profil ili koordinate izvan dopuštenog područja Zagreba.' });
          return;
        }
        validated.push(parsed);
      }

      const settled = await mapWithConcurrency(validated, ROUTE_BATCH_CONCURRENCY, async (item) => {
        const data = await resolveRouteCached(item);
        if (!data) return { id: item.id, ok: false as const };
        return {
          id: item.id,
          ok: true as const,
          points: data.points,
          distanceMeters: data.distanceMeters,
          durationSeconds: data.durationSeconds,
        };
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ results: settled });
      return;
    }

    const single = validateRouteItem(body);
    if (!single) {
      res.status(400).json({ error: 'Neispravan profil ili koordinate izvan dopuštenog područja Zagreba.' });
      return;
    }

    const data = await resolveRouteCached(single);
    if (!data) {
      res.status(502).json({ error: 'Servis za izračun rute trenutno nije dostupan.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      points: data.points,
      distanceMeters: data.distanceMeters,
      durationSeconds: data.durationSeconds,
    });
  });

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    // Fallback za SPA rute u razvojnom načinu
    app.use('*', async (req, res, next) => {
      try {
        const templatePath = path.resolve(__dirname, 'index.html');
        let html = fs.readFileSync(templatePath, 'utf-8');
        html = await vite.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (err) {
        next(err);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Izohrone Zagreb poslužitelj aktivan na http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Greška pri pokretanju poslužitelja:', err);
  process.exit(1);
});
