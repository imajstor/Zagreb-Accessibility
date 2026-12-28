import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_ROUTING_CONFIG,
  TIME_WINDOW_PRESETS,
  areRoutingConfigsEqual,
  computeBajsPerceivedCost,
  computeTransitPerceivedCost,
  formatTimeWindowRangeLabel,
  getBajsUnlockAndDockMin,
  getDepartureSamplesForWindow,
  normalizeRoutingConfig,
} from './routingConfig';
import {
  MAX_VARIANTS_PER_MODE,
  computeIsochrone,
  evaluatePointAccessibility,
} from './isochroneEngine';
import { resolveFocusedBreakdownFilter } from './routeHelpers';
import type { BajsDataset, GtfsDataset, GtfsStop } from './types';
import { ZAGREB_CENTER } from './zagrebGeography';
import { buildDefaultZagrebGtfs } from './zagrebGtfs';

function buildTestGtfs(
  stops: GtfsStop[],
  routes: GtfsDataset['routes'],
  edgesByFromStop: GtfsDataset['edgesByFromStop'],
  transfersByStop: GtfsDataset['transfersByStop'] = {}
): GtfsDataset {
  return {
    sourceLabel: 'Test GTFS',
    isCustom: true,
    loadedSources: ['Test GTFS'],
    stops,
    stopsById: Object.fromEntries(stops.map((s) => [s.id, s])),
    routes,
    routesById: Object.fromEntries(routes.map((r) => [r.id, r])),
    edgesByFromStop,
    transfersByStop,
  };
}

function buildTestBajs(stations: BajsDataset['stations']): BajsDataset {
  return {
    systemId: 'bajs_test',
    name: 'Bajs test',
    operator: 'Test',
    lastUpdated: 1766050000,
    ttl: 60,
    fetchedAt: 1766050000000,
    stations,
  };
}

test('DEFAULT_ROUTING_CONFIG sadrži svih 13 točnih zadanih parametara i normalizeRoutingConfig ograničava raspone', () => {
  assert.deepEqual(DEFAULT_ROUTING_CONFIG, {
    walkSpeedKmh: 4.5,
    walkFactor: 1.7,
    maxWalkBusTramM: 500,
    maxWalkTrainM: 1000,
    waitFactor: 1.8,
    transferPenaltyMin: 7,
    maxTransfers: 2,
    bikeSpeedKmh: 14,
    bajsSpeedKmh: 13,
    bajsFixedCostMin: 3.0,
    bajsMinTripDistM: 500,
    bajsJgpAccessThresholdM: 600,
    carParkingPenaltyMin: 5,
  });

  const normalized = normalizeRoutingConfig({
    walkSpeedKmh: '5,2',
    walkFactor: 9.9,
    maxWalkBusTramM: 40,
    maxWalkTrainM: 9999,
    waitFactor: 0.2,
    transferPenaltyMin: -5,
    maxTransfers: 99,
    bikeSpeedKmh: 15.5,
    bajsSpeedKmh: 2,
    bajsFixedCostMin: 4.5,
    bajsMinTripDistM: 4000,
    bajsJgpAccessThresholdM: -10,
    carParkingPenaltyMin: '6,5',
  });

  assert.equal(normalized.walkSpeedKmh, 5.2);
  assert.equal(normalized.walkFactor, 3.5);
  assert.equal(normalized.maxWalkBusTramM, 150);
  assert.equal(normalized.maxWalkTrainM, 2500);
  assert.equal(normalized.waitFactor, 1.0);
  assert.equal(normalized.transferPenaltyMin, 0);
  assert.equal(normalized.maxTransfers, 5);
  assert.equal(normalized.bikeSpeedKmh, 15.5);
  assert.equal(normalized.bajsSpeedKmh, 8);
  assert.equal(normalized.bajsFixedCostMin, 4.5);
  assert.equal(normalized.bajsMinTripDistM, 2000);
  assert.equal(normalized.bajsJgpAccessThresholdM, 0);
  assert.equal(normalized.carParkingPenaltyMin, 6.5);

  assert.equal(areRoutingConfigsEqual(DEFAULT_ROUTING_CONFIG, normalizeRoutingConfig({})), true);
  assert.equal(areRoutingConfigsEqual(DEFAULT_ROUTING_CONFIG, normalized), false);
  assert.deepEqual(getBajsUnlockAndDockMin(DEFAULT_ROUTING_CONFIG), { unlockMin: 1.5, dockMin: 1.5 });
});

test('vršni vremenski okviri (07:30–08:30 i 16:00–17:00) uzorkuju polaske svakih 10 min', () => {
  const morning = getDepartureSamplesForWindow(480, 'morning_peak');
  assert.equal(morning.length, 7);
  assert.equal(morning[0], 7 * 60 + 30);
  assert.equal(morning[6], 8 * 60 + 30);
  assert.equal(TIME_WINDOW_PRESETS.morning_peak.stepMinutes, 10);
  assert.equal(formatTimeWindowRangeLabel(480, 'morning_peak'), '07:30 – 08:30');

  const afternoon = getDepartureSamplesForWindow(990, 'afternoon_peak');
  assert.equal(afternoon.length, 7);
  assert.equal(afternoon[0], 16 * 60);
  assert.equal(afternoon[6], 17 * 60);
  assert.equal(formatTimeWindowRangeLabel(990, 'afternoon_peak'), '16:00 – 17:00');

  const custom = getDepartureSamplesForWindow(480, 'custom');
  assert.equal(custom.length, 6);
});

test('formule T_perc uračunavaju faktore hoda, čekanja, presjedanja i Bajs fiksnog troška', () => {
  const tPercTransit = computeTransitPerceivedCost(
    { walkMin: 5, waitMin: 4, rideMin: 10, transfersCount: 1, bajsFixedMin: 0 },
    DEFAULT_ROUTING_CONFIG
  );
  // 5*1.7 + 4*1.8 + 10 + 1*7 = 8.5 + 7.2 + 10 + 7 = 32.7
  assert.ok(Math.abs(tPercTransit - 32.7) < 1e-9);

  const tPercBajs = computeBajsPerceivedCost(
    { walkToPickupMin: 2, walkFromDropoffMin: 1, rideMin: 8 },
    DEFAULT_ROUTING_CONFIG
  );
  // 3*1.7 + 8 + 3 = 16.1
  assert.ok(Math.abs(tPercBajs - 16.1) < 1e-9);
});

test('optimizacija minimizira T_perc dok prikazani izlaz i polja rute strogo odvajaju T_real i T_perc', () => {
  // Brža opcija s 1 presjedanjem (T_real manji), sporija izravna opcija s 0 presjedanja (T_perc manji zbog transferPenaltyMin = 7)
  const origin = { lat: 45.81, lng: 15.95 };
  const sA: GtfsStop = { id: 'a', name: 'A', lat: 45.81, lng: 15.9508 };
  const sMid: GtfsStop = { id: 'mid', name: 'Mid', lat: 45.81, lng: 15.98 };
  const sGoal: GtfsStop = { id: 'goal', name: 'Goal', lat: 45.81, lng: 16.01 };
  const target = { lat: 45.81, lng: 16.0108 };
  const departures = Array.from({ length: 120 }, (_, i) => 440 + i);

  const ds = buildTestGtfs(
    [sA, sMid, sGoal],
    [
      { id: 'r_direct', shortName: 'D', longName: 'Izravna', mode: 'tram', stopIds: ['a', 'goal'] },
      { id: 'r_fast1', shortName: 'F1', longName: 'Brza 1', mode: 'tram', stopIds: ['a', 'mid'] },
      { id: 'r_fast2', shortName: 'F2', longName: 'Brza 2', mode: 'tram', stopIds: ['mid', 'goal'] },
    ],
    {
      a: [
        { fromStopId: 'a', toStopId: 'goal', routeId: 'r_direct', mode: 'tram', runTimeMin: 15, headwayPeakMin: 2, departuresWd: departures },
        { fromStopId: 'a', toStopId: 'mid', routeId: 'r_fast1', mode: 'tram', runTimeMin: 4, headwayPeakMin: 2, departuresWd: departures },
      ],
      mid: [
        { fromStopId: 'mid', toStopId: 'goal', routeId: 'r_fast2', mode: 'tram', runTimeMin: 4, headwayPeakMin: 2, departuresWd: departures },
      ],
    }
  );

  // Uz transferPenaltyMin = 7 i waitFactor = 1.8:
  // Presjedanje: 4 + 2.5 (buffer) + 4 = 10.5 real min, ali 10.5 + 2.5*0.8 + 7 = 19.5 perc min (plus pristup/čekanje/egress)
  // Izravna: 15 real min, bez penala presjedanja -> manji T_perc!
  const isoHighPenalty = computeIsochrone({
    origin,
    modes: ['tram'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 60,
    visualization: 'hex',
    dataset: ds,
    routingConfig: DEFAULT_ROUTING_CONFIG,
    timeWindowPreset: 'morning_peak',
  });
  const estHigh = evaluatePointAccessibility(target, isoHighPenalty.context);
  assert.equal(estHigh.isReachable, true);
  assert.equal(estHigh.bestMinutes, estHigh.bestTRealMin);
  assert.ok((estHigh.bestTPercMin ?? 0) > (estHigh.bestTRealMin ?? 0));

  const bdHigh = estHigh.breakdowns[0];
  assert.equal(bdHigh.transfersCount, 0, 'Uz visoki penal presjedanja routing mora odabrati izravnu liniju (manji T_perc)');
  assert.equal(bdHigh.legs?.[0]?.routeShortName, 'D');
  assert.equal(bdHigh.tRealMin, bdHigh.minutes);
  assert.ok((bdHigh.tPercMin ?? 0) > (bdHigh.tRealMin ?? 0));
  assert.ok(typeof bdHigh.modeBreakdown === 'string' && bdHigh.modeBreakdown.includes('Tramvaj'));
  assert.ok(typeof bdHigh.walkDistanceM === 'number' && bdHigh.walkDistanceM > 0);
  assert.equal(isoHighPenalty.context.transitWindowSamples?.length, 7);

  // Uz transferPenaltyMin = 0 i waitFactor = 1.0 mora pobijediti brža ruta s presjedanjem (F1 -> F2)
  const lowPenaltyCfg = { ...DEFAULT_ROUTING_CONFIG, transferPenaltyMin: 0, waitFactor: 1.0 };
  const isoLowPenalty = computeIsochrone({
    origin,
    modes: ['tram'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 60,
    visualization: 'hex',
    dataset: ds,
    routingConfig: lowPenaltyCfg,
  });
  const estLow = evaluatePointAccessibility(target, isoLowPenalty.context);
  assert.equal(estLow.isReachable, true);
  assert.equal(estLow.breakdowns[0].transfersCount, 1);
  assert.ok((estLow.bestTRealMin ?? 99) < (estHigh.bestTRealMin ?? 0));
});

test('tvrdi limiti pješačenja razlikuju bus/tram (500 m) i vlak (1000 m)', () => {
  const origin = { lat: 45.81, lng: 15.95 };
  // Stajalište busa je ~680 m mrežnog hoda od polazišta (> 500 m)
  const sBus: GtfsStop = { id: 'bus_a', name: 'Bus A', lat: 45.8152, lng: 15.95 };
  const sBusEnd: GtfsStop = { id: 'bus_b', name: 'Bus B', lat: 45.8152, lng: 16.0 };
  // Stajalište vlaka je na istoj udaljenosti (~680 m, unutar 1000 m)
  const sRail: GtfsStop = { id: 'rail_a', name: 'Rail A', lat: 45.8152, lng: 15.95 };
  const sRailEnd: GtfsStop = { id: 'rail_b', name: 'Rail B', lat: 45.8152, lng: 16.0 };
  const target = { lat: 45.8152, lng: 16.0005 };

  const ds = buildTestGtfs(
    [sBus, sBusEnd, sRail, sRailEnd],
    [
      { id: 'rb', shortName: '100', longName: 'Bus 100', mode: 'bus', stopIds: ['bus_a', 'bus_b'] },
      { id: 'rr', shortName: 'S1', longName: 'Vlak S1', mode: 'rail', stopIds: ['rail_a', 'rail_b'] },
    ],
    {
      bus_a: [{ fromStopId: 'bus_a', toStopId: 'bus_b', routeId: 'rb', mode: 'bus', runTimeMin: 6, headwayPeakMin: 5 }],
      rail_a: [{ fromStopId: 'rail_a', toStopId: 'rail_b', routeId: 'rr', mode: 'rail', runTimeMin: 6, headwayPeakMin: 5 }],
    }
  );

  const busIso = computeIsochrone({
    origin,
    modes: ['bus'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 60,
    visualization: 'hex',
    dataset: ds,
    routingConfig: DEFAULT_ROUTING_CONFIG,
  });
  assert.equal(evaluatePointAccessibility(target, busIso.context).isReachable, false);

  const railIso = computeIsochrone({
    origin,
    modes: ['rail'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 60,
    visualization: 'hex',
    dataset: ds,
    routingConfig: DEFAULT_ROUTING_CONFIG,
  });
  assert.equal(evaluatePointAccessibility(target, railIso.context).isReachable, true);
});

test('Bajs poštuje minimalnu duljinu vožnje (500 m) i prag udaljenosti od JGP-a (600 m)', () => {
  const sA: GtfsStop = { id: 'a', name: 'A', lat: 45.814, lng: 15.98 };
  const sB: GtfsStop = { id: 'b', name: 'B', lat: 45.814, lng: 16.03 };
  const gtfs = buildTestGtfs(
    [sA, sB],
    [{ id: 'rt', shortName: '11', longName: 'T11', mode: 'tram', stopIds: ['a', 'b'] }],
    { a: [{ fromStopId: 'a', toStopId: 'b', routeId: 'rt', mode: 'tram', runTimeMin: 8, headwayPeakMin: 4 }] }
  );

  // Kratka vožnja Bajsom (~250 m < 500 m) mora biti odbačena
  const shortBajs = buildTestBajs([
    { id: 'b1', name: 'B1', lat: 45.814, lng: 15.98, capacity: 10, numBikesAvailable: 5, numDocksAvailable: 5, isInstalled: true, isRenting: true, isReturning: true, isVirtual: false },
    { id: 'b2', name: 'B2', lat: 45.814, lng: 15.9825, capacity: 10, numBikesAvailable: 5, numDocksAvailable: 5, isInstalled: true, isRenting: true, isReturning: true, isVirtual: false },
  ]);
  const shortIso = computeIsochrone({
    origin: { lat: 45.814, lng: 15.98 },
    modes: ['bajs'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 30,
    visualization: 'hex',
    dataset: gtfs,
    bajsDataset: shortBajs,
    routingConfig: DEFAULT_ROUTING_CONFIG,
  });
  const shortEst = evaluatePointAccessibility({ lat: 45.814, lng: 15.9826 }, shortIso.context);
  assert.notEqual(shortEst.bestMode, 'bajs');

  // Bajs + JGP: kad je polazište ~100 m od stajališta A (< 600 m), kombinacija se ne aktivira
  const comboBajs = buildTestBajs([
    { id: 'bo', name: 'Blizu polazišta', lat: 45.814, lng: 15.962, capacity: 10, numBikesAvailable: 5, numDocksAvailable: 5, isInstalled: true, isRenting: true, isReturning: true, isVirtual: false },
    { id: 'ba', name: 'Uz A', lat: 45.814, lng: 15.9805, capacity: 10, numBikesAvailable: 5, numDocksAvailable: 5, isInstalled: true, isRenting: true, isReturning: true, isVirtual: false },
    { id: 'bb', name: 'Uz B', lat: 45.814, lng: 16.0305, capacity: 10, numBikesAvailable: 5, numDocksAvailable: 5, isInstalled: true, isRenting: true, isReturning: true, isVirtual: false },
    { id: 'be', name: 'Istok', lat: 45.814, lng: 16.052, capacity: 10, numBikesAvailable: 5, numDocksAvailable: 5, isInstalled: true, isRenting: true, isReturning: true, isVirtual: false },
  ]);

  const nearOriginIso = computeIsochrone({
    origin: { lat: 45.814, lng: 15.981 }, // ~78 m od stajališta A
    modes: ['tram'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 45,
    visualization: 'hex',
    dataset: gtfs,
    bajsDataset: comboBajs,
    useBajsForTransit: true,
    routingConfig: DEFAULT_ROUTING_CONFIG,
  });
  const nearEst = evaluatePointAccessibility({ lat: 45.814, lng: 16.0522 }, nearOriginIso.context);
  assert.equal(nearEst.breakdowns.some((b) => b.bajsUsed), false);

  // Kad je polazište ~1.4 km od stajališta A (> 600 m), Bajs + JGP kombinacija je dopuštena
  const farOriginIso = computeIsochrone({
    origin: { lat: 45.814, lng: 15.9615 },
    modes: ['tram'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 45,
    visualization: 'hex',
    dataset: gtfs,
    bajsDataset: comboBajs,
    useBajsForTransit: true,
    routingConfig: DEFAULT_ROUTING_CONFIG,
  });
  const farEst = evaluatePointAccessibility({ lat: 45.814, lng: 16.0308 }, farOriginIso.context);
  assert.equal(farEst.isReachable, true);
  assert.equal(farEst.breakdowns.some((b) => b.bajsUsed), true);
});

test('automobil uključuje carParkingPenaltyMin (5 min) u T_real i T_perc', () => {
  const gtfs = buildDefaultZagrebGtfs();
  const target = { lat: 45.8145, lng: 15.981 };
  const iso5 = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['car'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 45,
    visualization: 'hex',
    dataset: gtfs,
    routingConfig: { ...DEFAULT_ROUTING_CONFIG, carParkingPenaltyMin: 5 },
  });
  const iso10 = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['car'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 45,
    visualization: 'hex',
    dataset: gtfs,
    routingConfig: { ...DEFAULT_ROUTING_CONFIG, carParkingPenaltyMin: 10 },
  });

  const est5 = evaluatePointAccessibility(target, iso5.context);
  const est10 = evaluatePointAccessibility(target, iso10.context);
  assert.equal(est5.isReachable, true);
  assert.equal(est10.isReachable, true);
  assert.ok((est5.bestTRealMin ?? 0) >= 5);
  assert.ok(Math.abs(((est10.bestTRealMin ?? 0) - (est5.bestTRealMin ?? 0)) - 5) < 0.05);
  assert.ok(Math.abs(((est10.bestTPercMin ?? 0) - (est5.bestTPercMin ?? 0)) - 5) < 0.05);
});

test('za isto putovanje nudi više različitih kombinacija istog načina prijevoza (tramvaj, Bajs) i fokusiranje poštuje #alt ključeve', () => {
  // 4 tramvajske linije između polazišta i cilja -> vraća najviše MAX_VARIANTS_PER_MODE (3) različite kombinacije
  const origin = { lat: 45.81, lng: 15.95 };
  const sA: GtfsStop = { id: 'a', name: 'A', lat: 45.81, lng: 15.9506 };
  const sB: GtfsStop = { id: 'b', name: 'B', lat: 45.81, lng: 16.0 };
  const target = { lat: 45.81, lng: 16.0006 };
  const ds = buildTestGtfs(
    [sA, sB],
    [
      { id: 'r1', shortName: '4', longName: 'Tram 4', mode: 'tram', stopIds: ['a', 'b'] },
      { id: 'r2', shortName: '7', longName: 'Tram 7', mode: 'tram', stopIds: ['a', 'b'] },
      { id: 'r3', shortName: '11', longName: 'Tram 11', mode: 'tram', stopIds: ['a', 'b'] },
      { id: 'r4', shortName: '12', longName: 'Tram 12', mode: 'tram', stopIds: ['a', 'b'] },
    ],
    {
      a: [
        { fromStopId: 'a', toStopId: 'b', routeId: 'r1', mode: 'tram', runTimeMin: 9, headwayPeakMin: 4 },
        { fromStopId: 'a', toStopId: 'b', routeId: 'r2', mode: 'tram', runTimeMin: 10, headwayPeakMin: 4 },
        { fromStopId: 'a', toStopId: 'b', routeId: 'r3', mode: 'tram', runTimeMin: 11, headwayPeakMin: 4 },
        { fromStopId: 'a', toStopId: 'b', routeId: 'r4', mode: 'tram', runTimeMin: 12, headwayPeakMin: 4 },
      ],
    }
  );

  const tramIso = computeIsochrone({
    origin,
    modes: ['tram'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 45,
    visualization: 'hex',
    dataset: ds,
    routingConfig: DEFAULT_ROUTING_CONFIG,
  });
  const tramEst = evaluatePointAccessibility(target, tramIso.context);
  assert.equal(tramEst.isReachable, true);
  const tramVariants = tramEst.breakdowns.filter((b) => b.modeKey === 'transit:tram');
  assert.equal(tramVariants.length, MAX_VARIANTS_PER_MODE);
  assert.equal(tramVariants[0].key, 'transit:tram');
  assert.equal(tramVariants[0].isPrimaryForMode, true);
  assert.equal(tramVariants[1].key, 'transit:tram#alt-1');
  assert.equal(tramVariants[1].isPrimaryForMode, false);
  assert.deepEqual(
    tramVariants.map((v) => v.variantLabel),
    ['linija 4', 'linija 7', 'linija 11']
  );
  // Sortirano rastuće po T_perc
  assert.ok((tramVariants[0].tPercMin ?? 0) <= (tramVariants[1].tPercMin ?? 0));
  assert.ok((tramVariants[1].tPercMin ?? 0) <= (tramVariants[2].tPercMin ?? 0));
  // Svaka alternativa ima vlastitu rutu
  assert.ok(tramVariants.every((v) => v.route && v.route.segments.length >= 2));

  // resolveFocusedBreakdownFilter skida #alt suffix kako bi fokus na karti ostao na Tramvaju
  const focused = resolveFocusedBreakdownFilter('transit:tram#alt-1', ['walk', 'tram', 'bus'], false);
  assert.deepEqual(focused, {
    modes: ['tram'],
    useBajsForTransit: false,
    isSubset: true,
    label: 'Tramvaj',
  });

  // Samostalni Bajs s više parova stanica -> više distinct Bajs kombinacija
  const bajsDs = buildTestBajs([
    { id: 'p1', name: 'Start A', lat: 45.81, lng: 15.9508, capacity: 10, numBikesAvailable: 5, numDocksAvailable: 5, isInstalled: true, isRenting: true, isReturning: true, isVirtual: false },
    { id: 'p2', name: 'Start B', lat: 45.8112, lng: 15.9508, capacity: 10, numBikesAvailable: 5, numDocksAvailable: 5, isInstalled: true, isRenting: true, isReturning: true, isVirtual: false },
    { id: 'd1', name: 'Cilj A', lat: 45.81, lng: 15.978, capacity: 10, numBikesAvailable: 5, numDocksAvailable: 5, isInstalled: true, isRenting: true, isReturning: true, isVirtual: false },
    { id: 'd2', name: 'Cilj B', lat: 45.811, lng: 15.9785, capacity: 10, numBikesAvailable: 5, numDocksAvailable: 5, isInstalled: true, isRenting: true, isReturning: true, isVirtual: false },
  ]);
  const bajsIso = computeIsochrone({
    origin,
    modes: ['bajs'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 30,
    visualization: 'hex',
    dataset: ds,
    bajsDataset: bajsDs,
    routingConfig: DEFAULT_ROUTING_CONFIG,
  });
  const bajsEst = evaluatePointAccessibility({ lat: 45.8104, lng: 15.9788 }, bajsIso.context);
  assert.equal(bajsEst.isReachable, true);
  const bajsVariants = bajsEst.breakdowns.filter((b) => b.modeKey === 'bajs');
  assert.ok(bajsVariants.length >= 2 && bajsVariants.length <= MAX_VARIANTS_PER_MODE);
  assert.equal(bajsVariants[0].key, 'bajs');
  assert.equal(bajsVariants[1].key, 'bajs#alt-1');
  assert.notEqual(bajsVariants[0].variantLabel, bajsVariants[1].variantLabel);
  assert.deepEqual(resolveFocusedBreakdownFilter('bajs#alt-1', ['walk', 'bajs'], false), {
    modes: ['bajs'],
    useBajsForTransit: false,
    isSubset: true,
    label: 'Bajs',
  });
});
