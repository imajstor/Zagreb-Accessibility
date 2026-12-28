import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import {
  DEFAULT_CUSTOM_SYSTEM_COLOR,
  getModeLabel,
  getRouteModeColor,
  getTransitBadgeClass,
  getTransitDotClass,
  getTransitLineColor,
  isAnyTransitMode,
  isBuiltinTransitMode,
  isCustomTransitMode,
  isSafeHttpUrlInput,
  isValidCustomSystemColor,
  isValidCustomSystemId,
  toCustomTransitMode,
} from './customGtfs';
import { deserializeGtfsDataset, serializeGtfsDataset } from './gtfsCompact';
import { mergeGtfsDatasets, parseGtfsZipBuffer } from './gtfsParser';
import { computeIsochrone, evaluatePointAccessibility } from './isochroneEngine';
import { formatActiveModesLabel, resolveFocusedBreakdownFilter } from './routeHelpers';
import type { CustomGtfsSystemMeta, TransitMode } from './types';
import { buildDefaultZagrebGtfs } from './zagrebGtfs';

async function buildSyntheticMetroZip(): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file(
    'stops.txt',
    [
      'stop_id,stop_name,stop_lat,stop_lon',
      'M1,Trg bana Jelacica Metro,45.8131,15.9772',
      'M2,Glavni kolodvor Metro,45.8048,15.9788',
      'M3,Avenue Mall Metro,45.7768,15.9776',
    ].join('\n')
  );
  zip.file(
    'routes.txt',
    [
      'route_id,route_short_name,route_long_name,route_type',
      'R_M1,M1,Centar - Novi Zagreb,1',
    ].join('\n')
  );
  zip.file(
    'calendar.txt',
    [
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
      'WD,1,1,1,1,1,0,0,20260101,20261231',
      'WE,0,0,0,0,0,1,1,20260101,20261231',
    ].join('\n')
  );
  zip.file(
    'trips.txt',
    [
      'route_id,service_id,trip_id',
      'R_M1,WD,T1',
      'R_M1,WD,T2',
      'R_M1,WE,T3',
    ].join('\n')
  );
  zip.file(
    'stop_times.txt',
    [
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
      'T1,08:00:00,08:00:00,M1,1',
      'T1,08:02:00,08:02:00,M2,2',
      'T1,08:06:00,08:06:00,M3,3',
      'T2,08:10:00,08:10:00,M1,1',
      'T2,08:12:00,08:12:00,M2,2',
      'T2,08:16:00,08:16:00,M3,3',
      'T3,08:05:00,08:05:00,M1,1',
      'T3,08:07:00,08:07:00,M2,2',
      'T3,08:11:00,08:11:00,M3,3',
    ].join('\n')
  );
  return zip.generateAsync({ type: 'arraybuffer' });
}

const SAMPLE_META: CustomGtfsSystemMeta = {
  id: 'a1b2c3d4e5f6',
  name: 'Metro',
  color: '#4338CA',
  sourceType: 'zip',
  fileName: 'metro.zip',
  hasData: true,
  stopCount: 3,
  routeCount: 1,
  sizeBytes: 1234,
};

test('customGtfs helpers validate IDs, colors, URLs, and dynamic labels/classes', () => {
  const mode = toCustomTransitMode(SAMPLE_META.id);
  assert.equal(isCustomTransitMode(mode), true);
  assert.equal(isBuiltinTransitMode(mode), false);
  assert.equal(isAnyTransitMode(mode), true);
  assert.equal(isAnyTransitMode('walk'), false);

  assert.equal(isValidCustomSystemId('a1b2c3d4e5f6'), true);
  assert.equal(isValidCustomSystemId('../etc/passwd'), false);
  assert.equal(isValidCustomSystemId('short'), false);

  assert.equal(isValidCustomSystemColor('#4338CA'), true);
  assert.equal(isValidCustomSystemColor('#4338ca'), true);
  assert.equal(isValidCustomSystemColor('#123456'), false);
  assert.equal(isValidCustomSystemColor(DEFAULT_CUSTOM_SYSTEM_COLOR), true);

  assert.equal(isSafeHttpUrlInput('https://example.com/gtfs.zip'), true);
  assert.equal(isSafeHttpUrlInput('http://example.com/gtfs.zip'), true);
  assert.equal(isSafeHttpUrlInput('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrlInput('file:///etc/passwd'), false);

  assert.equal(getModeLabel(mode, [SAMPLE_META]), 'Metro');
  assert.equal(getTransitLineColor(mode, [SAMPLE_META]), '#4338CA');
  assert.equal(getRouteModeColor(mode, [SAMPLE_META]), '#4338CA');
  assert.ok(getTransitDotClass(mode, [SAMPLE_META]).includes('#4338CA'));
  assert.ok(getTransitBadgeClass(mode, [SAMPLE_META]).includes('#4338CA'));
});

test('parseGtfsZipBuffer overrideMode and CompactGtfsPayload extraModes round-trip cleanly', async () => {
  const customMode: TransitMode = toCustomTransitMode(SAMPLE_META.id);
  const zipBuf = await buildSyntheticMetroZip();
  const parsed = await parseGtfsZipBuffer(zipBuf, {
    sourceName: 'Metro',
    overrideMode: customMode,
    overrideColor: SAMPLE_META.color,
  });

  assert.equal(parsed.routes.length, 1);
  assert.equal(parsed.routes[0].mode, customMode);
  assert.equal(parsed.routes[0].color, '#4338CA');
  const firstStopEdges = parsed.edgesByFromStop[parsed.stops[0].id];
  assert.ok(firstStopEdges && firstStopEdges.length > 0);
  assert.ok(firstStopEdges.every((e) => e.mode === customMode));

  const compact = serializeGtfsDataset(parsed);
  assert.ok(compact.extraModes?.includes(customMode));

  const restored = deserializeGtfsDataset(compact, {
    isCustom: true,
    sourceLabel: 'Metro',
  });
  assert.equal(restored.routes.length, 1);
  assert.equal(restored.routes[0].mode, customMode);
  assert.equal(restored.stops.length, 3);
  const restoredFirstEdges = restored.edgesByFromStop[restored.stops[0].id];
  assert.ok(restoredFirstEdges && restoredFirstEdges.length > 0);
  assert.ok(restoredFirstEdges.every((e) => e.mode === customMode));
});

test('isochroneEngine routes with custom GTFS mode and preserves labels in routeHelpers', async () => {
  const customMode: TransitMode = toCustomTransitMode(SAMPLE_META.id);
  const zipBuf = await buildSyntheticMetroZip();
  const metroDs = await parseGtfsZipBuffer(zipBuf, {
    sourceName: 'Metro',
    overrideMode: customMode,
    overrideColor: SAMPLE_META.color,
  });

  const baseDs = buildDefaultZagrebGtfs();
  const merged = mergeGtfsDatasets(baseDs, metroDs);

  const origin = { lat: 45.8131, lng: 15.9772 };
  const dest = { lat: 45.7768, lng: 15.9776 };

  const res = computeIsochrone({
    origin,
    modes: ['tram', customMode],
    departureMinutes: 8 * 60,
    regime: 'WD',
    maxMinutes: 60,
    visualization: 'hex',
    dataset: merged,
    customSystems: [SAMPLE_META],
  });

  assert.ok(res.totalAreaKm2 > 0);
  const est = evaluatePointAccessibility(dest, res.context);
  assert.equal(est.isReachable, true);
  assert.ok(est.breakdowns.some((b) => b.mode === customMode && b.label?.includes('Metro')));

  const label = formatActiveModesLabel(['walk', 'tram', customMode], false, [SAMPLE_META]);
  assert.equal(label, 'Pješak · Tramvaj · Metro');

  const focused = resolveFocusedBreakdownFilter(
    `transit:${customMode}`,
    ['tram', customMode],
    false,
    [SAMPLE_META]
  );
  assert.ok(focused);
  assert.deepEqual(focused.modes, [customMode]);
  assert.equal(focused.label, 'Metro');
  assert.equal(focused.isSubset, true);
});
