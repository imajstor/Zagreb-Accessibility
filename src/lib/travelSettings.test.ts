import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildNearestTransitStopByBajsStation,
  computeIsochrone,
  computeTransitReachability,
  evaluatePointAccessibility,
} from './isochroneEngine';
import {
  BAJS_TRANSIT_MAX_LINK_KM,
  DEFAULT_BIKE_SPEED_KMH,
  DEFAULT_DISTANCE_WEIGHT_MIN_PER_KM,
  DEFAULT_WALK_SPEED_KMH,
  DEPARTURE_WINDOW_OFFSETS_MIN,
  TRANSIT_WALK_PENALTY_MIN_PER_KM,
  computeTransitSelectionScore,
  computeTripCost,
  formatDepartureWindowLabel,
  formatDistanceWeightHr,
  formatSpeedHr,
  normalizeGbfsBaseUrlInput,
  normalizeTravelSettings,
} from './travelSettings';
import { DEFAULT_ROUTING_CONFIG } from './routingConfig';
import type { AccessibilityContext, BajsStation, GtfsDataset, GtfsStop } from './types';
import { ZAGREB_CENTER } from './zagrebGeography';
import { buildDefaultZagrebGtfs } from './zagrebGtfs';

test('normalizeTravelSettings vraća zadane vrijednosti i ograničava raspone', () => {
  const defaults = normalizeTravelSettings({});
  assert.equal(defaults.walkSpeedKmh, DEFAULT_WALK_SPEED_KMH);
  assert.equal(defaults.bikeSpeedKmh, DEFAULT_BIKE_SPEED_KMH);
  assert.equal(defaults.distanceWeightMinPerKm, DEFAULT_DISTANCE_WEIGHT_MIN_PER_KM);

  const clampedHigh = normalizeTravelSettings({
    walkSpeedKmh: 99,
    bikeSpeedKmh: 45,
    distanceWeightMinPerKm: 12,
  });
  assert.equal(clampedHigh.walkSpeedKmh, 7.0);
  assert.equal(clampedHigh.bikeSpeedKmh, 20.0);
  assert.equal(clampedHigh.distanceWeightMinPerKm, 5.0);

  const clampedLow = normalizeTravelSettings({
    walkSpeedKmh: 0.5,
    bikeSpeedKmh: 2,
    distanceWeightMinPerKm: -3,
  });
  assert.equal(clampedLow.walkSpeedKmh, 3.0);
  assert.equal(clampedLow.bikeSpeedKmh, 10.0);
  assert.equal(clampedLow.distanceWeightMinPerKm, 0.0);

  const fromStrings = normalizeTravelSettings({
    walkSpeedKmh: '5,2',
    bikeSpeedKmh: '17,5',
    distanceWeightMinPerKm: '1,2',
  });
  assert.deepEqual(fromStrings, {
    walkSpeedKmh: 5.2,
    bikeSpeedKmh: 17.5,
    distanceWeightMinPerKm: 1.2,
  });
});

test('normalizeGbfsBaseUrlInput normalizira putanju i odbacuje neispravne sheme', () => {
  assert.equal(
    normalizeGbfsBaseUrlInput('https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_hd/hr'),
    'https://gbfs.nextbike.net/maps/gbfs/v2/nextbike_hd/hr/'
  );
  assert.equal(
    normalizeGbfsBaseUrlInput(
      'https://primjer.hr/gbfs/station_information.json?foo=bar#hash'
    ),
    'https://primjer.hr/gbfs/'
  );
  assert.equal(normalizeGbfsBaseUrlInput('ftp://primjer.hr/gbfs/'), null);
  assert.equal(normalizeGbfsBaseUrlInput('javascript:alert(1)'), null);
  assert.equal(normalizeGbfsBaseUrlInput('https://user:pass@primjer.hr/gbfs/'), null);
  assert.equal(normalizeGbfsBaseUrlInput(''), null);
});

test('computeTripCost i formatiranje oznaka za centrirani 15-min prozor', () => {
  // Kraća ruta s blago duljim vremenom pobjeđuje pri visokom alpha
  const slowerShorter = computeTripCost(12, 2.0, 2.0); // 16.0
  const fasterLonger = computeTripCost(10, 5.0, 2.0); // 20.0
  assert.ok(slowerShorter < fasterLonger);

  // Pri alpha = 0 odlučuje isključivo vrijeme
  assert.equal(computeTripCost(10, 50, 0), 10);
  assert.equal(DEPARTURE_WINDOW_OFFSETS_MIN.length, 6);
  assert.equal(DEPARTURE_WINDOW_OFFSETS_MIN[0], -7.5);
  assert.equal(DEPARTURE_WINDOW_OFFSETS_MIN[5], 7.5);
  assert.equal(formatDepartureWindowLabel(8 * 60), '07:53 – 08:08');
  assert.equal(formatSpeedHr(4.5), '4,5 km/h');
  assert.equal(formatSpeedHr(15), '15 km/h');
  assert.equal(formatDistanceWeightHr(0.5), '0,5 min/km');
});

test('buildNearestTransitStopByBajsStation veže Bajs isključivo za najbliže stajalište unutar 300 m', () => {
  const stations: BajsStation[] = [
    {
      id: 'b-close',
      name: 'Blizu',
      lat: 45.813,
      lng: 15.977,
      capacity: 12,
      numBikesAvailable: 5,
      numDocksAvailable: 7,
      isInstalled: true,
      isRenting: true,
      isReturning: true,
      isVirtual: false,
    },
    {
      id: 'b-far',
      name: 'Predaleko',
      lat: 45.83,
      lng: 15.977,
      capacity: 10,
      numBikesAvailable: 4,
      numDocksAvailable: 6,
      isInstalled: true,
      isRenting: true,
      isReturning: true,
      isVirtual: false,
    },
  ];
  const stops: GtfsStop[] = [
    { id: 's-120', name: 'Trg 120 m', lat: 45.813 + 0.0011, lng: 15.977 }, // ~122 m
    { id: 's-220', name: 'Ulica 220 m', lat: 45.813 + 0.002, lng: 15.977 }, // ~222 m
    { id: 's-450', name: 'Daleko 450 m', lat: 45.813 + 0.0041, lng: 15.977 }, // ~455 m
  ];

  const links = buildNearestTransitStopByBajsStation(stations, stops, BAJS_TRANSIT_MAX_LINK_KM);
  assert.equal(links.size, 1);
  assert.ok(links.has('b-close'));
  assert.equal(links.has('b-far'), false);
  const link = links.get('b-close')!;
  assert.equal(link.stop.id, 's-120');
  assert.ok(link.distanceKm <= BAJS_TRANSIT_MAX_LINK_KM);
});

test('computeIsochrone računa prosjek u 15-min prozoru i primjenjuje prilagođenu brzinu', () => {
  const dataset = buildDefaultZagrebGtfs();
  const slowWalk = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['walk'],
    departureMinutes: 8 * 60,
    regime: 'WD',
    maxMinutes: 60,
    visualization: 'hex',
    dataset,
    walkSpeedKmh: 3.0,
    bikeSpeedKmh: 15.0,
    distanceWeightMinPerKm: 0.5,
  });
  const fastWalk = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['walk'],
    departureMinutes: 8 * 60,
    regime: 'WD',
    maxMinutes: 60,
    visualization: 'hex',
    dataset,
    walkSpeedKmh: 7.0,
    bikeSpeedKmh: 15.0,
    distanceWeightMinPerKm: 0.5,
  });
  assert.ok(fastWalk.totalAreaKm2 > slowWalk.totalAreaKm2);

  const transit = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['tram', 'bus', 'rail'],
    departureMinutes: 8 * 60,
    regime: 'WD',
    maxMinutes: 60,
    visualization: 'hex',
    dataset,
    walkSpeedKmh: 4.5,
    bikeSpeedKmh: 15.0,
    distanceWeightMinPerKm: 0.5,
  });
  assert.equal(transit.context.transitWindowSamples?.length, DEPARTURE_WINDOW_OFFSETS_MIN.length);

  const est = evaluatePointAccessibility({ lat: 45.804, lng: 15.978 }, transit.context);
  assert.equal(est.isReachable, true);
  assert.equal(est.distanceWeightMinPerKm, 0.5);
  assert.equal(est.departureWindowLabel, '07:53 – 08:08');
  assert.ok(est.bestCostScore !== undefined && Number.isFinite(est.bestCostScore));
  assert.ok(est.breakdowns.length >= 1);
  assert.ok(
    est.breakdowns[0].costScore !== undefined &&
      est.breakdowns[0].windowSampleCount !== undefined &&
      est.breakdowns[0].windowSampleCount >= 1
  );
});

function buildWalkMinDataset(stops: GtfsStop[], routes: GtfsDataset['routes'], edgesByFromStop: GtfsDataset['edgesByFromStop']): GtfsDataset {
  const stopsById: Record<string, GtfsStop> = {};
  for (const s of stops) stopsById[s.id] = s;
  const routesById: Record<string, GtfsDataset['routes'][number]> = {};
  for (const r of routes) routesById[r.id] = r;
  return {
    sourceLabel: 'Test',
    isCustom: false,
    loadedSources: ['Test'],
    stops,
    stopsById,
    routes,
    routesById,
    edgesByFromStop,
    transfersByStop: {},
  };
}

test('computeTransitSelectionScore penalizira pješačenje bez mijenjanja computeTripCost', () => {
  const base = computeTripCost(15, 3.0, 0.5);
  assert.equal(base, 16.5);
  const shortWalk = computeTransitSelectionScore(15, 3.0, 0.2, 0.5);
  const longWalk = computeTransitSelectionScore(13, 3.0, 1.0, 0.5);
  assert.ok(shortWalk < longWalk);
  assert.ok(Math.abs(shortWalk - (base + TRANSIT_WALK_PENALTY_MIN_PER_KM * 0.2)) < 1e-9);
});

test('computeTransitReachability bira bliže početno stajalište čak i kada je udaljenije neznatno brže', () => {
  const origin = { lat: 45.813, lng: 15.977 };
  const sClose: GtfsStop = { id: 'close', name: 'Bliža stanica', lat: 45.814, lng: 15.977 }; // ~111 m
  const sFar: GtfsStop = { id: 'far', name: 'Dalja stanica', lat: 45.8206, lng: 15.977 }; // ~845 m
  const dest: GtfsStop = { id: 'dest', name: 'Cilj', lat: 45.835, lng: 15.977 };

  const dataset = buildWalkMinDataset(
    [sClose, sFar, dest],
    [
      { id: 'r-close', shortName: '1', longName: 'Blizu', mode: 'tram', stopIds: ['close', 'dest'] },
      { id: 'r-far', shortName: '2', longName: 'Dalje', mode: 'tram', stopIds: ['far', 'dest'] },
    ],
    {
      // Bliža stanica: ~1.8 min hoda + čekanje + 14 min vožnje (malo sporije od daljeg stajališta, ali znatno manje hoda)
      close: [{ fromStopId: 'close', toStopId: 'dest', routeId: 'r-close', mode: 'tram', runTimeMin: 14, headwayPeakMin: 2, headwayOffPeakMin: 2, headwayWeekendMin: 2 }],
      // Dalja stanica: ~13.5 min hoda + čekanje + 0.5 min vožnje (~1.8 min brže, ali ~730 m više hoda!)
      far: [{ fromStopId: 'far', toStopId: 'dest', routeId: 'r-far', mode: 'tram', runTimeMin: 0.5, headwayPeakMin: 2, headwayOffPeakMin: 2, headwayWeekendMin: 2 }],
    }
  );

  const reach = computeTransitReachability(origin, dataset, ['tram'], 8 * 60, 'WD', 60, {
    walkSpeedKmh: 4.5,
    distanceWeightMinPerKm: 0.5,
  });

  assert.ok(reach.dest);
  assert.equal(reach.dest.boardStopName, 'Bliža stanica');
  assert.ok((reach.dest.accessWalkKm ?? 99) < 0.25);
});

test('evaluatePointAccessibility silazi na bližem izlaznom stajalištu umjesto ranijeg izlaska i dugog hoda', () => {
  const origin = { lat: 45.813, lng: 15.977 };
  const sStart: GtfsStop = { id: 'start', name: 'Start', lat: 45.814, lng: 15.977 };
  const sEarly: GtfsStop = { id: 'early', name: 'Rani izlaz', lat: 45.8287, lng: 15.977 }; // ~700 m od cilja
  const sNear: GtfsStop = { id: 'near', name: 'Bliži izlaz', lat: 45.834, lng: 15.977 }; // ~111 m od cilja
  const target = { lat: 45.835, lng: 15.977 };

  const dataset = buildWalkMinDataset(
    [sStart, sEarly, sNear],
    [{ id: 'r1', shortName: '5', longName: 'Tram 5', mode: 'tram', stopIds: ['start', 'early', 'near'] }],
    {
      start: [{ fromStopId: 'start', toStopId: 'early', routeId: 'r1', mode: 'tram', runTimeMin: 5, headwayPeakMin: 2, headwayOffPeakMin: 2, headwayWeekendMin: 2 }],
      // Dodatna stanica traje 12.5 min vožnje (malo sporije od ~11.2 min hoda od sEarly), ali štedi ~590 m hoda!
      early: [{ fromStopId: 'early', toStopId: 'near', routeId: 'r1', mode: 'tram', runTimeMin: 12.5, headwayPeakMin: 2, headwayOffPeakMin: 2, headwayWeekendMin: 2 }],
    }
  );

  const reach = computeTransitReachability(origin, dataset, ['tram'], 8 * 60, 'WD', 60, {
    walkSpeedKmh: 4.5,
    distanceWeightMinPerKm: 0.5,
  });
  const ctx: AccessibilityContext = {
    origin,
    modes: ['tram'],
    departureMinutes: 8 * 60,
    regime: 'WD',
    maxMinutes: 60,
    dataset,
    transitReach: reach,
    reachedStopIds: Object.keys(reach),
    roadReach: {},
    roadDist: {},
    trafficAnchors: [],
    walkSpeedKmh: 4.5,
    bikeSpeedKmh: 15.0,
    distanceWeightMinPerKm: 0.5,
  };

  const est = evaluatePointAccessibility(target, ctx);
  assert.equal(est.isReachable, true);
  assert.equal(est.breakdowns.length, 1);
  const bd = est.breakdowns[0];
  assert.equal(bd.legs?.[0].toStopName, 'Bliži izlaz');
  assert.ok((bd.totalWalkDistanceKm ?? 99) < 0.4);
  assert.ok(
    Math.abs((bd.costScore ?? 0) - (bd.tPercMin ?? 0)) < 1e-6 &&
      (bd.tPercMin ?? 0) >= (bd.tRealMin ?? 0)
  );
});

test('evaluatePointAccessibility rangira kombinirani JPP (tramvaj + autobus) s manje hoda ispred pojedinačnog moda s dugim hodom', () => {
  const origin = { lat: 45.813, lng: 15.977 };
  const tStart: GtfsStop = { id: 't0', name: 'Tram polazak', lat: 45.814, lng: 15.977 }; // ~111 m
  const tMid: GtfsStop = { id: 't1', name: 'Presjedanje', lat: 45.825, lng: 15.977 };
  const tFarDest: GtfsStop = { id: 't2', name: 'Tram daleko od cilja', lat: 45.8278, lng: 15.977 }; // ~800 m od cilja
  const bNearDest: GtfsStop = { id: 'b1', name: 'Bus blizu cilja', lat: 45.834, lng: 15.977 }; // ~111 m od cilja
  const target = { lat: 45.835, lng: 15.977 };

  const dataset = buildWalkMinDataset(
    [tStart, tMid, tFarDest, bNearDest],
    [
      { id: 'rt', shortName: '6', longName: 'Tram 6', mode: 'tram', stopIds: ['t0', 't1', 't2'] },
      { id: 'rb', shortName: '101', longName: 'Bus 101', mode: 'bus', stopIds: ['t1', 'b1'] },
    ],
    {
      t0: [{ fromStopId: 't0', toStopId: 't1', routeId: 'rt', mode: 'tram', runTimeMin: 6, headwayPeakMin: 2, headwayOffPeakMin: 2, headwayWeekendMin: 2 }],
      t1: [
        // Tramvaj nastavlja do stajališta udaljenog ~800 m od cilja (ukupno manje vremena za ~1 min, ali mnogo više hoda)
        { fromStopId: 't1', toStopId: 't2', routeId: 'rt', mode: 'tram', runTimeMin: 1, headwayPeakMin: 2, headwayOffPeakMin: 2, headwayWeekendMin: 2 },
        // Autobus nastavlja izravno do stajališta udaljenog ~111 m od cilja
        { fromStopId: 't1', toStopId: 'b1', routeId: 'rb', mode: 'bus', runTimeMin: 11, headwayPeakMin: 2, headwayOffPeakMin: 2, headwayWeekendMin: 2 },
      ],
    }
  );

  const testCfg = {
    ...DEFAULT_ROUTING_CONFIG,
    maxWalkBusTramM: 1200,
    walkFactor: 2.2,
    transferPenaltyMin: 2,
  };
  const reach = computeTransitReachability(origin, dataset, ['tram', 'bus'], 8 * 60, 'WD', 60, {
    walkSpeedKmh: 4.5,
    distanceWeightMinPerKm: 0.5,
    routingConfig: testCfg,
  });
  const ctx: AccessibilityContext = {
    origin,
    modes: ['tram', 'bus'],
    departureMinutes: 8 * 60,
    regime: 'WD',
    maxMinutes: 60,
    dataset,
    transitReach: reach,
    reachedStopIds: Object.keys(reach),
    roadReach: {},
    roadDist: {},
    trafficAnchors: [],
    walkSpeedKmh: 4.5,
    bikeSpeedKmh: 15.0,
    distanceWeightMinPerKm: 0.5,
    routingConfig: testCfg,
  };

  const est = evaluatePointAccessibility(target, ctx);
  assert.equal(est.isReachable, true);
  assert.ok(est.breakdowns.length >= 2);
  const top = est.breakdowns[0];
  assert.deepEqual(top.usedTransitModes, ['tram', 'bus']);
  assert.ok((top.totalWalkDistanceKm ?? 99) < 0.4);
  const tramOnly = est.breakdowns.find((b) => b.usedTransitModes?.length === 1 && b.usedTransitModes[0] === 'tram');
  assert.ok(tramOnly);
  assert.ok((tramOnly.totalWalkDistanceKm ?? 0) > (top.totalWalkDistanceKm ?? 0));
  assert.ok(
    Math.abs((top.costScore ?? 0) - (top.tPercMin ?? 0)) < 1e-6 &&
      (top.tPercMin ?? 0) < (tramOnly.tPercMin ?? 0)
  );
});
