import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type RouteSnapStatus,
  type SnapLegRequest,
  type SnapLegResult,
  applySnappedBatchToRoute,
  buildSnapBatchForRoute,
  getRouteFingerprint,
} from './routeSnapping';
import type { LatLng, RouteGeometry } from './types';

const CLIENT_CACHE_MAX = 400;
const CLIENT_HIT_TTL_MS = 30 * 60 * 1000; // 30 min
const CLIENT_MISS_TTL_MS = 25 * 1000; // 25 s (omogućuje oporavak nakon privremenog prekida)
const BATCH_CHUNK_SIZE = 12;

interface CacheEntry {
  value: SnapLegResult | null;
  expiresAt: number;
}

const clientSnapCache = new Map<string, CacheEntry>();

function readFreshCacheMap(requests: SnapLegRequest[]): Map<string, SnapLegResult | null> {
  const now = Date.now();
  const view = new Map<string, SnapLegResult | null>();
  for (const req of requests) {
    const entry = clientSnapCache.get(req.cacheKey);
    if (!entry) continue;
    if (entry.expiresAt > now) {
      view.set(req.cacheKey, entry.value);
    } else {
      clientSnapCache.delete(req.cacheKey);
    }
  }
  return view;
}

function writeCacheEntry(key: string, value: SnapLegResult | null): void {
  clientSnapCache.delete(key);
  while (clientSnapCache.size >= CLIENT_CACHE_MAX) {
    const oldest = clientSnapCache.keys().next().value;
    if (oldest === undefined) break;
    clientSnapCache.delete(oldest);
  }
  clientSnapCache.set(key, {
    value,
    expiresAt: Date.now() + (value ? CLIENT_HIT_TTL_MS : CLIENT_MISS_TTL_MS),
  });
}

function isValidLatLngArray(raw: unknown): raw is LatLng[] {
  if (!Array.isArray(raw) || raw.length < 2) return false;
  for (const p of raw) {
    if (!p || typeof p !== 'object') return false;
    const obj = p as Record<string, unknown>;
    if (typeof obj.lat !== 'number' || typeof obj.lng !== 'number') return false;
    if (!Number.isFinite(obj.lat) || !Number.isFinite(obj.lng)) return false;
  }
  return true;
}

/**
 * React hook koji trenutno prikazuje izvornu (ili predmemoriranu) geometriju rute
 * te asinkrono dohvaća i nadograđuje dionice putem /api/route kako bi pratile stvarnu mrežu.
 */
export function useSnappedRoute(rawRoute: RouteGeometry | null): {
  route: RouteGeometry | null;
  status: RouteSnapStatus;
} {
  const [revision, setRevision] = useState(0);
  const fingerprint = useMemo(() => getRouteFingerprint(rawRoute), [rawRoute]);
  const rawRouteRef = useRef(rawRoute);
  rawRouteRef.current = rawRoute;

  const requests = useMemo(() => {
    const current = rawRouteRef.current;
    return current && fingerprint ? buildSnapBatchForRoute(current) : [];
  }, [fingerprint]);

  const { route, status } = useMemo((): { route: RouteGeometry | null; status: RouteSnapStatus } => {
    if (!rawRoute || rawRoute.segments.length === 0) {
      return { route: rawRoute, status: 'idle' };
    }
    const hasUnsnappedRail = rawRoute.segments.some(
      (s) => s.mode === 'rail' && s.kind === 'ride' && s.snapped !== true
    );
    if (requests.length === 0) {
      return { route: rawRoute, status: hasUnsnappedRail ? 'partial' : 'snapped' };
    }
    // revision osigurava ponovno čitanje nakon ažuriranja modulne predmemorije
    void revision;
    const cacheView = readFreshCacheMap(requests);
    const applied = applySnappedBatchToRoute(rawRoute, cacheView, requests);
    let nextStatus: RouteSnapStatus;
    if (applied.pendingCount > 0) {
      nextStatus = 'loading';
    } else if (applied.matchedCount > 0 && applied.failedCount === 0) {
      nextStatus = hasUnsnappedRail ? 'partial' : 'snapped';
    } else if (applied.matchedCount > 0) {
      nextStatus = 'partial';
    } else {
      nextStatus = 'fallback';
    }
    return { route: applied.route, status: nextStatus };
  }, [rawRoute, requests, revision]);

  useEffect(() => {
    if (!fingerprint || requests.length === 0) return;

    const fresh = readFreshCacheMap(requests);
    const uniqueMissing: SnapLegRequest[] = [];
    const seen = new Set<string>();
    for (const req of requests) {
      if (fresh.has(req.cacheKey) || seen.has(req.cacheKey)) continue;
      seen.add(req.cacheKey);
      uniqueMissing.push(req);
    }
    if (uniqueMissing.length === 0) return;

    const controller = new AbortController();
    let active = true;

    const run = async () => {
      try {
        for (let i = 0; i < uniqueMissing.length; i += BATCH_CHUNK_SIZE) {
          const chunk = uniqueMissing.slice(i, i + BATCH_CHUNK_SIZE);
          const idToKey = new Map<string, string>();
          const resp = await fetch('/api/route', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              requests: chunk.map((item, localIdx) => {
                const shortId = String(localIdx);
                idToKey.set(shortId, item.cacheKey);
                return {
                  id: shortId,
                  profile: item.profile,
                  points: item.points,
                  continueStraight: item.continueStraight === true,
                };
              }),
            }),
            signal: controller.signal,
          });

          if (!active || controller.signal.aborted) return;

          if (!resp.ok) {
            for (const item of chunk) writeCacheEntry(item.cacheKey, null);
            continue;
          }

          const payload = (await resp.json()) as {
            results?: Array<{
              id?: string;
              ok?: boolean;
              points?: unknown;
              distanceMeters?: unknown;
              durationSeconds?: unknown;
            }>;
          };
          const list = Array.isArray(payload?.results) ? payload.results : [];
          const returnedKeys = new Set<string>();
          for (const res of list) {
            const key = typeof res.id === 'string' ? idToKey.get(res.id) ?? '' : '';
            if (!key) continue;
            returnedKeys.add(key);
            if (res.ok && isValidLatLngArray(res.points)) {
              writeCacheEntry(key, {
                points: res.points,
                distanceMeters: typeof res.distanceMeters === 'number' ? res.distanceMeters : undefined,
                durationSeconds: typeof res.durationSeconds === 'number' ? res.durationSeconds : undefined,
              });
            } else {
              writeCacheEntry(key, null);
            }
          }
          for (const item of chunk) {
            if (!returnedKeys.has(item.cacheKey)) {
              writeCacheEntry(item.cacheKey, null);
            }
          }
        }
        if (active && !controller.signal.aborted) {
          setRevision((v) => v + 1);
        }
      } catch (err) {
        if (!active || controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        for (const item of uniqueMissing) {
          if (!clientSnapCache.has(item.cacheKey)) {
            writeCacheEntry(item.cacheKey, null);
          }
        }
        setRevision((v) => v + 1);
      }
    };

    void run();

    return () => {
      active = false;
      controller.abort();
    };
  }, [fingerprint, requests]);

  return { route, status };
}
