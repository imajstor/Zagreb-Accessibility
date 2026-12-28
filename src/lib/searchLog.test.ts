import assert from 'node:assert/strict';
import test from 'node:test';
import {
  type SearchLogEntry,
  computeSearchLogStats,
  escapeCsvCell,
  filterSearchLogEntries,
  formatLogsAsCsv,
  summarizeUserAgent,
  validateRecordPayload,
} from './searchLog';

const sampleEntries: SearchLogEntry[] = [
  {
    id: '1',
    timestamp: '2026-12-20T07:15:00.000Z',
    eventType: 'origin_search',
    clientIp: '193.198.10.1',
    clientId: 'pos-aaa111',
    userAgentShort: 'Chrome · Windows',
    originLabel: 'Trg bana Jelačića',
    originLat: 45.8131,
    originLng: 15.9775,
    destinationLabel: null,
    destinationLat: null,
    destinationLng: null,
    modes: ['tram', 'bus'],
    selectedModeLabel: 'Tramvaj + Autobus',
    selectedLines: [],
    useBajsForTransit: true,
    travelMinutes: null,
  },
  {
    id: '2',
    timestamp: '2026-12-20T07:20:00.000Z',
    eventType: 'route_inspect',
    clientIp: '193.198.10.1',
    clientId: 'pos-aaa111',
    userAgentShort: 'Chrome · Windows',
    originLabel: 'Trg bana Jelačića',
    originLat: 45.8131,
    originLng: 15.9775,
    destinationLabel: 'Glavni kolodvor',
    destinationLat: 45.8045,
    destinationLng: 15.9788,
    modes: ['tram'],
    selectedModeLabel: 'Tramvaj',
    selectedLines: ['Tramvaj 9'],
    useBajsForTransit: false,
    travelMinutes: 12,
  },
  {
    id: '3',
    timestamp: '2026-12-21T16:45:00.000Z',
    eventType: 'mode_select',
    clientIp: '193.198.10.1',
    clientId: 'pos-bbb222',
    userAgentShort: 'Safari · iOS',
    originLabel: 'Črnomerec',
    originLat: 45.8152,
    originLng: 15.9367,
    destinationLabel: 'Borongaj',
    destinationLat: 45.8112,
    destinationLng: 16.0199,
    modes: ['tram', 'bus'],
    selectedModeLabel: 'Tramvaj 9 + Autobus 115',
    selectedLines: ['Tramvaj 9', 'Autobus 115'],
    useBajsForTransit: true,
    travelMinutes: 38,
  },
];

test('validateRecordPayload accepts valid input and rejects invalid coordinates/events', () => {
  const valid = validateRecordPayload({
    eventType: 'route_inspect',
    originLabel: '  Trg\n\t bana   Jelačića  ',
    originLat: 45.81312345,
    originLng: 15.97751234,
    destinationLabel: 'Dubrava',
    destinationLat: 45.825,
    destinationLng: 16.045,
    modes: ['tram', 'TRAM', 'bad mode!', 'bus'],
    selectedModeLabel: 'Tramvaj + Autobus',
    selectedLines: ['Tramvaj 11', 'Tramvaj 11', 'Autobus 210'],
    useBajsForTransit: true,
    travelMinutes: 27.6,
  });

  assert.ok(valid);
  assert.equal(valid.originLabel, 'Trg bana Jelačića');
  assert.equal(valid.originLat, 45.81312);
  assert.deepEqual(valid.modes, ['tram', 'bus']);
  assert.deepEqual(valid.selectedLines, ['Tramvaj 11', 'Autobus 210']);
  assert.equal(valid.travelMinutes, 28);

  assert.equal(validateRecordPayload({ eventType: 'invalid_event' }), null);
  assert.equal(validateRecordPayload(null), null);
});

test('filterSearchLogEntries filters by query, mode, eventType, client and date range', () => {
  assert.equal(filterSearchLogEntries(sampleEntries, { q: 'borongaj' }).length, 1);
  assert.equal(filterSearchLogEntries(sampleEntries, { mode: 'bus' }).length, 2);
  assert.equal(filterSearchLogEntries(sampleEntries, { eventType: 'route_inspect' }).length, 1);
  assert.equal(filterSearchLogEntries(sampleEntries, { client: 'bbb222' }).length, 1);
  assert.equal(
    filterSearchLogEntries(sampleEntries, { from: '2026-12-21', to: '2026-12-21' }).length,
    1
  );
});

test('computeSearchLogStats aggregates unique visitors behind shared IP and mode counts', () => {
  const stats = computeSearchLogStats(sampleEntries);
  assert.equal(stats.totalSearches, 3);
  assert.equal(stats.uniqueVisitors, 2);
  assert.equal(stats.uniqueIps, 1);
  assert.equal(stats.avgSearchesPerVisitor, 1.5);
  assert.equal(stats.byMode[0]?.key, 'tram');
  assert.equal(stats.byMode[0]?.count, 3);
  assert.equal(stats.byVisitor[0]?.clientId, 'pos-aaa111');
  assert.equal(stats.byVisitor[0]?.count, 2);
  assert.equal(stats.topOrigins[0]?.label, 'Trg bana Jelačića');
  assert.equal(stats.topLines[0]?.label, 'Tramvaj 9');
  assert.equal(stats.topLines[0]?.count, 2);
  assert.equal(stats.byDay.length, 2);
});

test('escapeCsvCell and formatLogsAsCsv neutralize spreadsheet formula injection', () => {
  assert.equal(escapeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
  assert.equal(escapeCsvCell('+1+1'), `"'+1+1"`);
  assert.equal(escapeCsvCell('-2*3'), `"'-2*3"`);
  assert.equal(escapeCsvCell('@SUM(A1)'), `"'@SUM(A1)"`);
  assert.equal(escapeCsvCell('Normalno'), `"Normalno"`);

  const csv = formatLogsAsCsv([
    {
      ...sampleEntries[0],
      originLabel: '=HYPERLINK("https://evil.test")',
    },
  ]);
  assert.ok(csv.includes(`"'=HYPERLINK(""https://evil.test"")"`));
  assert.ok(csv.startsWith('\uFEFF'));
});

test('summarizeUserAgent returns compact browser and platform string', () => {
  assert.equal(
    summarizeUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36'),
    'Chrome · Windows'
  );
  assert.equal(
    summarizeUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Version/18.0 Mobile Safari/604.1'),
    'Safari · iOS'
  );
});
