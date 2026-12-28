import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_TRAVEL_BANDS,
  BAND_SWATCH_CLASSES,
  DEFAULT_TRAVEL_MINUTES,
  computeAverageSpeedKmh,
  formatAreaHr,
  formatAverageSpeedHr,
  formatDetourPercentHr,
  formatDistanceHr,
  formatMinutesHr,
  getActiveBands,
  getBandForMinutes,
  getTrafficRegimeInfo,
  parseTimeToMinutes,
} from './bands';
import {
  DEFAULT_MAX_DETOUR_RATIO,
  DEFAULT_MAX_TRANSFERS,
  HEX_RADIUS_METERS,
  MAX_TRANSFERS_LIMIT,
  applyIdwCalibration,
  buildCalibrationAnchors,
  computeIsochrone,
  computeTransitReachability,
  detourPercentToRatio,
  evaluatePointAccessibility,
  isWithinDetourLimit,
  resolveEffectiveMaxDetourRatio,
  resolveEffectiveMaxTransfers,
  snapLatLngToHexCell,
} from './isochroneEngine';
import {
  collectRouteIntermediateStops,
  collectRouteLineBadges,
  computeSnappedRouteDistanceKm,
  extractSelectedRoutesByModeFromBreakdown,
  formatActiveModesLabel,
  resolveFocusedBreakdownFilter,
} from './routeHelpers';
import { DEFAULT_ROUTING_CONFIG } from './routingConfig';
import type { BajsDataset, GtfsDataset } from './types';
import {
  SAVA_BRIDGES,
  ZAGREB_CENTER,
  computeNetworkDistanceKm,
  computeSurfacePath,
  getSavaSide,
  haversineKm,
} from './zagrebGeography';
import { buildDefaultZagrebGtfs } from './zagrebGtfs';

const defaultGtfs = buildDefaultZagrebGtfs();

test('5-minutni pojasevi koriste paletu plave (0–15), zelene (15–30), žute (30–45), crvene (45–60) i sive (60–90)', () => {
  const expectedColors = [
    '#083d77', '#1d70b8', '#5ab4f0',
    '#157f3d', '#3eb34f', '#a4e070',
    '#fef05a', '#f7c91c', '#e5a608',
    '#f0645a', '#d7191c', '#8f0a2c',
    '#7b8290', '#646b78', '#4f5561', '#3b404a', '#282c34', '#151820',
  ];
  assert.equal(ALL_TRAVEL_BANDS.length, 18);
  expectedColors.forEach((hex, idx) => {
    assert.equal(ALL_TRAVEL_BANDS[idx].color, hex);
    assert.equal(BAND_SWATCH_CLASSES[idx], `bg-[${hex}]`);
  });

  assert.equal(getBandForMinutes(0, 30)?.index, 0);
  assert.equal(getBandForMinutes(4.9, 30)?.index, 0);
  assert.equal(getBandForMinutes(5.0, 30)?.index, 0);
  assert.equal(getBandForMinutes(5.1, 30)?.index, 1);
  assert.equal(getBandForMinutes(29.8, 30)?.index, 5);
  assert.equal(getBandForMinutes(30.1, 30), null);
  assert.equal(getBandForMinutes(42, 45)?.label, '40 – 45 min');
  assert.equal(getBandForMinutes(74, 90)?.label, '70 – 75 min');
  assert.equal(getBandForMinutes(89.5, 90)?.label, '85 – 90 min');
  assert.equal(getBandForMinutes(90.5, 90), null);
  assert.equal(getActiveBands(30).length, 6);
  assert.equal(getActiveBands(60).length, 12);
  assert.equal(getActiveBands(90).length, 18);
});

test('prometni režimi WD/WE ispravno razlikuju vršni sat i noćni režim', () => {
  const morningPeak = getTrafficRegimeInfo(parseTimeToMinutes('08:00'), 'WD');
  const weekend = getTrafficRegimeInfo(parseTimeToMinutes('08:00'), 'WE');
  const night = getTrafficRegimeInfo(parseTimeToMinutes('01:30'), 'WD');

  assert.equal(morningPeak.isPeak, true);
  assert.equal(weekend.isPeak, false);
  assert.equal(night.isNight, true);
  assert.ok(morningPeak.carSpeedFactor < weekend.carSpeedFactor);
  assert.equal(formatMinutesHr(14.2), '14,2 min');
  assert.equal(formatAreaHr(42.84), '42,8 km²');
});

test('prelazak rijeke Save usmjerava rutu preko najbližeg dopuštenog mosta', () => {
  // Jarun (sjever) -> Blato (jug), bez direktnog mosta u blizini
  const north = { lat: 45.781, lng: 15.92 };
  const south = { lat: 45.771, lng: 15.92 };
  assert.equal(getSavaSide(north.lat, north.lng), 1);
  assert.equal(getSavaSide(south.lat, south.lng), -1);

  const straightKm = haversineKm(north.lat, north.lng, south.lat, south.lng);
  const walkNetKm = computeNetworkDistanceKm(north.lat, north.lng, south.lat, south.lng, 'walk');
  assert.ok(walkNetKm > straightKm * 3, `Očekivan zaobilazak preko mosta, dobiveno ${walkNetKm} km vs ${straightKm} km`);
});

test('ugrađeni GTFS ima stajališta, linije i omogućuje dosezanje Maksimira tramvajem i Sesveta vlakom', () => {
  assert.ok(defaultGtfs.stops.length > 120);
  assert.ok(defaultGtfs.routes.length >= 25);

  const tramReach = computeTransitReachability(
    ZAGREB_CENTER,
    defaultGtfs,
    ['tram'],
    parseTimeToMinutes('08:00'),
    'WD',
    30
  );
  assert.ok(tramReach['t_maks'], 'Maksimir mora biti dosegljiv tramvajem u 30 min s Trga');
  assert.ok(tramReach['t_maks'].arrivalMin > 8 && tramReach['t_maks'].arrivalMin < 25);

  const gk = { lat: 45.8045, lng: 15.9788 };
  const railReach = computeTransitReachability(
    gk,
    defaultGtfs,
    ['rail'],
    parseTimeToMinutes('08:00'),
    'WD',
    30
  );
  assert.ok(railReach['r_sesv'], 'Sesvete moraju biti dosegljive HŽPP vlakom u 30 min s Glavnog kolodvora');
  assert.ok(railReach['r_sesv'].arrivalMin < 25);
});

test('izračun izohrona generira valjane heksagone i glatke isoband zone uz realnu površinu', () => {
  const walkHex = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['walk'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 30,
    visualization: 'hex',
    dataset: defaultGtfs,
  });
  assert.ok(walkHex.featureCount > 50);
  assert.ok(walkHex.totalAreaKm2 > 6 && walkHex.totalAreaKm2 < 20, `Površina pješačenja: ${walkHex.totalAreaKm2}`);

  const multimodalHex = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['walk', 'tram', 'rail'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 30,
    visualization: 'hex',
    dataset: defaultGtfs,
  });
  assert.ok(multimodalHex.totalAreaKm2 > walkHex.totalAreaKm2 * 2);

  const carIso = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['car'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 30,
    visualization: 'isobands',
    dataset: defaultGtfs,
  });
  assert.ok(carIso.featureCount >= 3);
  assert.ok(carIso.totalAreaKm2 > 30);

  // Provjera točne procjene za kliknutu točku
  const est = evaluatePointAccessibility({ lat: 45.8152, lng: 15.9968 }, multimodalHex.context);
  assert.equal(est.isReachable, true);
  assert.ok(est.bestMinutes > 4 && est.bestMinutes < 18);
});

test('javni prijevoz uključuje pješačenje do i od stajališta te izravno pješačenje za kratke relacije', () => {
  // Polazište ~280 m sjeverozapadno od stajališta Trg bana J. Jelačića kako bi hod do stajališta bio > 0
  const originOffStop = { lat: 45.8152, lng: 15.9752 };
  const tramOnly = computeIsochrone({
    origin: originOffStop,
    modes: ['tram'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 45,
    visualization: 'hex',
    dataset: defaultGtfs,
    // Sintetička točka 350 m sjeverno od stajališta namjerno ima ~+25,8% obilaska
    maxDetourRatio: null,
  });

  // Točka ~350 m sjeverno od tramvajskog stajališta Maksimir: mora sadržavati hod do i od stajališta
  const offStop = evaluatePointAccessibility({ lat: 45.8218, lng: 16.0176 }, tramOnly.context);
  assert.equal(offStop.isReachable, true);
  assert.equal(offStop.bestMode, 'tram');
  const steps = offStop.breakdowns[0].steps ?? [];
  const access = steps.find((s) => s.label === 'Hod do stajališta');
  const egress = steps.find((s) => s.label === 'Hod od stajališta');
  assert.ok(access && access.minutes > 2, 'Nedostaje hod do stajališta za polazište udaljeno od stajališta');
  assert.ok(egress && egress.minutes > 2, 'Nedostaje hod od stajališta za točku udaljenu od stajališta');
  const stepSum = steps.reduce((acc, s) => acc + s.minutes, 0);
  assert.ok(
    Math.abs(stepSum - offStop.bestMinutes) < 0.25,
    `Zbroj koraka (${stepSum}) mora odgovarati ukupnom vremenu (${offStop.bestMinutes})`
  );

  // Točka ~180 m od polazišta kada Pješak nije uključen: ne smije biti rupa, izravni hod pobjeđuje
  const nearOrigin = evaluatePointAccessibility({ lat: 45.8165, lng: 15.9756 }, tramOnly.context);
  assert.equal(nearOrigin.isReachable, true);
  assert.equal(nearOrigin.bestMode, 'walk');
  assert.ok(nearOrigin.bestMinutes < 5);
});

test('maksimalno vrijeme od 90 min širi doseg izohrona bez greške i uz razuman broj ćelija', () => {
  const car30 = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['car'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 30,
    visualization: 'hex',
    dataset: defaultGtfs,
  });
  const car90 = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['car'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 90,
    visualization: 'hex',
    dataset: defaultGtfs,
  });
  assert.ok(car90.totalAreaKm2 > car30.totalAreaKm2 * 2, 'Doseg za 90 min mora biti znatno veći od 30 min');
  assert.equal(car90.bandStats.length, 18);
  assert.equal(car90.hexRadiusMeters, HEX_RADIUS_METERS);
  assert.ok(car90.geojson.features.length <= 18, `Očekivano <= 18 MultiPolygon slojeva, dobiveno ${car90.geojson.features.length}`);
  assert.ok(
    car90.featureCount > 5000 && car90.featureCount < 60000,
    `Neočekivan broj 200 m heksagona za 90 min: ${car90.featureCount}`
  );
});

test('IDW kalibracija i sidrene točke za Google Maps Routes API rade unutar ograničenja', () => {
  const anchors = buildCalibrationAnchors(ZAGREB_CENTER, 30);
  assert.equal(anchors.length, 36);
  const anchors90 = buildCalibrationAnchors(ZAGREB_CENTER, 90);
  assert.equal(anchors90.length, 36);

  const calibrated = applyIdwCalibration(10, { lat: 45.81, lng: 16.02 }, [
    { lat: 45.81, lng: 16.02, apiMinutes: 15, distanceMeters: 4000, ratio: 1.5 },
  ]);
  assert.equal(calibrated, 15);
});

test('heksagonalna mreža ima fiksni radijus 200 m i O(1) lookup vraća ishodišnu ćeliju', () => {
  assert.equal(HEX_RADIUS_METERS, 200);
  const walkHex = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['walk'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 30,
    visualization: 'hex',
    dataset: defaultGtfs,
  });

  assert.equal(walkHex.hexRadiusMeters, 200);
  assert.ok(walkHex.hexLookup, 'hexLookup mora biti generiran za heksagonalni prikaz');
  assert.ok(walkHex.geojson.features.length > 0 && walkHex.geojson.features.length <= 6);

  let totalPolys = 0;
  let totalHexProp = 0;
  for (const feat of walkHex.geojson.features) {
    assert.equal(feat.geometry.type, 'MultiPolygon');
    totalPolys += feat.geometry.coordinates.length;
    totalHexProp += feat.properties.hexCount ?? 0;
  }
  assert.equal(totalPolys, walkHex.featureCount);
  assert.equal(totalHexProp, walkHex.featureCount);

  const firstFeat = walkHex.geojson.features[0];
  assert.equal(firstFeat.geometry.type, 'MultiPolygon');
  const ring = firstFeat.geometry.coordinates[0][0];
  assert.equal(ring.length, 7, 'Zatvoreni prsten heksagona mora imati 7 koordinata');
  const avgLng = ring.slice(0, 6).reduce((s, c) => s + c[0], 0) / 6;
  const avgLat = ring.slice(0, 6).reduce((s, c) => s + c[1], 0) / 6;
  for (let i = 0; i < 6; i++) {
    const distKm = haversineKm(avgLat, avgLng, ring[i][1], ring[i][0]);
    assert.ok(
      distKm >= 0.195 && distKm <= 0.205,
      `Vrh ${i} udaljen ${(distKm * 1000).toFixed(1)} m umjesto 200 m`
    );
  }

  const originCell = snapLatLngToHexCell(ZAGREB_CENTER.lat, ZAGREB_CENTER.lng, walkHex.hexLookup);
  assert.deepEqual(originCell, { col: 0, row: 0, bandIndex: 0 });
});

test('kombiniranje tramvaja i autobusa raščlanjuje vožnju zasebno po modu i liniji te poštuje filtriranje i presjedanja', () => {
  const stops = [
    { id: 's_trg', name: 'Trg bana J. Jelačića', lat: 45.813, lng: 15.9772 },
    { id: 's_hub', name: 'Dubrava (tramvaj)', lat: 45.826, lng: 16.042 },
    { id: 's_hub_bus', name: 'Dubrava (autobus)', lat: 45.826, lng: 16.044 },
    { id: 's_sesv', name: 'Sesvete', lat: 45.826, lng: 16.125 },
    { id: 's_maks', name: 'Maksimir', lat: 45.819, lng: 16.017 },
  ];
  const routes = [
    { id: 'r_t6', shortName: '6', longName: 'Črnomerec - Dubrava', mode: 'tram' as const, stopIds: ['s_trg', 's_hub'] },
    { id: 'r_t11', shortName: '11', longName: 'Črnomerec - Maksimir', mode: 'tram' as const, stopIds: ['s_trg', 's_maks'] },
    { id: 'r_b268', shortName: '268', longName: 'Dubrava - Sesvete', mode: 'bus' as const, stopIds: ['s_hub_bus', 's_sesv'] },
  ];
  const synthetic: GtfsDataset = {
    sourceLabel: 'Test GTFS',
    isCustom: true,
    loadedSources: ['Test GTFS'],
    stops,
    stopsById: Object.fromEntries(stops.map((s) => [s.id, s])),
    routes,
    routesById: Object.fromEntries(routes.map((r) => [r.id, r])),
    edgesByFromStop: {
      s_trg: [
        { fromStopId: 's_trg', toStopId: 's_hub', routeId: 'r_t6', mode: 'tram', runTimeMin: 9, headwayPeakMin: 6, headwayOffPeakMin: 8, headwayWeekendMin: 10 },
        { fromStopId: 's_trg', toStopId: 's_maks', routeId: 'r_t11', mode: 'tram', runTimeMin: 6, headwayPeakMin: 6, headwayOffPeakMin: 8, headwayWeekendMin: 10 },
      ],
      s_hub_bus: [
        { fromStopId: 's_hub_bus', toStopId: 's_sesv', routeId: 'r_b268', mode: 'bus', runTimeMin: 18, headwayPeakMin: 10, headwayOffPeakMin: 15, headwayWeekendMin: 20 },
      ],
    },
    transfersByStop: {
      s_hub: [{ toStopId: 's_hub_bus', walkTimeMin: 1.5 }],
    },
  };

  const origin = { lat: 45.814, lng: 15.9766 }; // ~120 m od s_trg
  const targetVg = { lat: 45.8268, lng: 16.1265 }; // ~150 m od s_sesv

  const combinedIso = computeIsochrone({
    origin,
    modes: ['tram', 'bus'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 60,
    visualization: 'hex',
    dataset: synthetic,
    allowTransfers: true,
  });

  const est = evaluatePointAccessibility(targetVg, combinedIso.context);
  assert.equal(est.isReachable, true);
  const best = est.breakdowns[0];
  assert.equal(best.label, 'Tramvaj + Autobus');
  assert.ok(best.transitModeSummaries && best.transitModeSummaries.length === 2);

  const tramSummary = best.transitModeSummaries.find((m) => m.mode === 'tram');
  const busSummary = best.transitModeSummaries.find((m) => m.mode === 'bus');
  assert.ok(tramSummary && tramSummary.lines.includes('6') && tramSummary.rideMin > 3);
  assert.ok(busSummary && busSummary.lines.includes('268') && busSummary.rideMin > 15);
  assert.ok((best.totalWalkMin ?? 0) > 2);
  assert.ok((best.totalWaitTransferMin ?? 0) > 1);

  const summarySum =
    tramSummary.rideMin + busSummary.rideMin + (best.totalWalkMin ?? 0) + (best.totalWaitTransferMin ?? 0);
  assert.ok(
    Math.abs(summarySum - best.minutes) < 1e-3,
    `Zbroj raspodjele po modovima (${summarySum}) != ukupno (${best.minutes})`
  );
  const stepsSum = (best.steps ?? []).reduce((acc, s) => acc + s.minutes, 0);
  assert.ok(
    Math.abs(stepsSum - best.minutes) < 1e-3,
    `Zbroj koraka (${stepsSum}) != ukupno (${best.minutes})`
  );

  // Filtriranje na tramvaj 11 + bus 268 onemogućuje dolazak u Veliku Goricu
  const wrongTram = computeIsochrone({
    origin,
    modes: ['tram', 'bus'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 60,
    visualization: 'hex',
    dataset: synthetic,
    selectedRoutesByMode: { tram: ['11'], bus: ['268'] },
    allowTransfers: true,
  });
  assert.equal(evaluatePointAccessibility(targetVg, wrongTram.context).isReachable, false);

  // Isključena presjedanja sprječavaju prelazak s tramvaja 6 na autobus 268, ali Glavni kolodvor ostaje dostupan
  const noTransfer = computeIsochrone({
    origin,
    modes: ['tram', 'bus'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 60,
    visualization: 'hex',
    dataset: synthetic,
    selectedRoutesByMode: { tram: ['6'], bus: ['268'] },
    allowTransfers: false,
  });
  assert.equal(evaluatePointAccessibility(targetVg, noTransfer.context).isReachable, false);
  assert.equal(evaluatePointAccessibility({ lat: 45.826, lng: 16.042 }, noTransfer.context).isReachable, true);

  // Ugrađeni GTFS: pojedinačna linija ima strogo manju površinu od svih tramvajskih linija
  const allTram = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['tram'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 30,
    visualization: 'hex',
    dataset: defaultGtfs,
  });
  const only11 = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['tram'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 30,
    visualization: 'hex',
    dataset: defaultGtfs,
    selectedRoutesByMode: { tram: ['11'] },
    // Provjera dosega pojedinačne linije bez filtra obilaska (~+22,7% na sintetičkoj mreži) i širim limitom hoda za testnu točku
    maxDetourRatio: null,
    routingConfig: { ...DEFAULT_ROUTING_CONFIG, maxWalkBusTramM: 800 },
  });
  assert.ok(only11.totalAreaKm2 > 0 && only11.totalAreaKm2 < allTram.totalAreaKm2);
  const maksEst = evaluatePointAccessibility({ lat: 45.8241, lng: 16.0178 }, only11.context);
  assert.equal(maksEst.isReachable, true);
  assert.equal(only11.context.transitReach['t_maks']?.legs[0]?.routeShortName, '11');
});

test('computeSurfacePath vodi rutu preko dopuštenog savskog mosta ovisno o modu', () => {
  const a = { lat: 45.813, lng: 15.9772 };
  const b = { lat: 45.818, lng: 15.995 };
  assert.equal(computeSurfacePath(a, b, 'walk').length, 2);

  // Jarun (sjever) -> Blato (jug)
  const north = { lat: 45.781, lng: 15.92 };
  const south = { lat: 45.771, lng: 15.92 };
  const walkPath = computeSurfacePath(north, south, 'walk');
  const carPath = computeSurfacePath(north, south, 'car');
  assert.equal(walkPath.length, 3);
  assert.equal(carPath.length, 3);

  const walkBridge = SAVA_BRIDGES.find(
    (br) => Math.abs(br.lat - walkPath[1].lat) < 1e-6 && Math.abs(br.lng - walkPath[1].lng) < 1e-6
  );
  const carBridge = SAVA_BRIDGES.find(
    (br) => Math.abs(br.lat - carPath[1].lat) < 1e-6 && Math.abs(br.lng - carPath[1].lng) < 1e-6
  );
  assert.ok(walkBridge?.allowsWalkBike, 'Pješačka ruta mora koristiti most dopušten za pješake i bicikle');
  assert.ok(carBridge?.allowsCar, 'Automobilska ruta mora koristiti cestovni most');
});

test('evaluatePointAccessibility generira geometriju rute za pješačenje, bicikl, auto, tramvaj i Bajs kombinaciju', () => {
  const avenueMall = { lat: 45.7775, lng: 15.9788 };
  const surfaceIso = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['walk', 'bike', 'car'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 90,
    visualization: 'hex',
    dataset: defaultGtfs,
  });
  const surfaceEst = evaluatePointAccessibility(avenueMall, surfaceIso.context);
  assert.equal(surfaceEst.isReachable, true);

  for (const mode of ['walk', 'bike', 'car'] as const) {
    const bd = surfaceEst.breakdowns.find((b) => b.mode === mode);
    assert.ok(bd?.route, `Nedostaje route geometrija za mod ${mode}`);
    assert.ok(bd.route.segments.length >= 1);
    assert.equal(bd.route.waypoints.at(-1)?.kind, 'destination');
    if (mode === 'car') {
      assert.ok(bd.route.segments[0].points.length >= 3, 'Auto ruta mora pratiti čvorove cestovne mreže Zagreba');
    } else {
      assert.equal(bd.route.segments[0].points.length, 3, `${mode} ruta preko Save mora proći kroz most`);
    }
  }

  // Tramvaj do Maksimira: čuva međustajališta iz GTFS-a i postavlja oznaku linije na sredini dionice
  const originOffStop = { lat: 45.8152, lng: 15.9752 };
  const tramIso = computeIsochrone({
    origin: originOffStop,
    modes: ['tram'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 45,
    visualization: 'hex',
    dataset: defaultGtfs,
    // Provjera geometrije tramvajske rute na sintetičkoj točki s ~+25,8% obilaska
    maxDetourRatio: null,
  });
  const tramEst = evaluatePointAccessibility({ lat: 45.8218, lng: 16.0176 }, tramIso.context);
  const tramRoute = tramEst.breakdowns[0]?.route;
  assert.ok(tramRoute, 'Nedostaje route geometrija za tramvaj');
  const tramRide = tramRoute.segments.find((s) => s.kind === 'ride' && s.mode === 'tram');
  assert.ok(tramRide && tramRide.routeShortName, 'Nedostaje tramvajska ride dionica s oznakom linije');
  assert.ok(tramRide.points.length >= 3, `Očekivana međustajališta duž tramvajske dionice, dobiveno ${tramRide.points.length}`);
  assert.ok(tramRoute.segments.some((s) => s.kind === 'walk'));
  assert.ok(tramRoute.waypoints.some((w) => w.kind === 'board'));
  assert.ok(tramRoute.waypoints.some((w) => w.kind === 'alight'));
  assert.equal(tramRoute.waypoints.at(-1)?.kind, 'destination');
  const badges = collectRouteLineBadges(tramRoute);
  assert.ok(badges.some((b) => b.mode === 'tram' && b.label === tramRide.routeShortName));

  // Uređeni popis stajališta na dionici (ukrcaj, međustajališta, iskrcaj)
  assert.ok(tramRide.stops && tramRide.stops.length >= 3, 'Nedostaje popis stajališta duž tramvajske dionice');
  assert.equal(tramRide.stops[0].isEndpoint, true);
  assert.equal(tramRide.stops.at(-1)?.isEndpoint, true);
  assert.ok(tramRide.stops.slice(1, -1).every((s) => !s.isEndpoint));
  const intermediateStops = collectRouteIntermediateStops(tramRoute, defaultGtfs.stopsById);
  assert.equal(
    intermediateStops.length,
    tramRide.stops.length - 2,
    'Očekivana su sva međustajališta između ukrcaja i iskrcaja'
  );
  assert.equal(intermediateStops[0].order, 2);
  assert.equal(intermediateStops[0].totalStops, tramRide.stops.length);
  // Provjera fallbacka preko stopIds + stopsById kada stops polje nije popunjeno
  const fallbackRoute = {
    segments: [{ ...tramRide, stops: undefined }],
    waypoints: tramRoute.waypoints,
  };
  const fallbackStops = collectRouteIntermediateStops(fallbackRoute, defaultGtfs.stopsById);
  assert.equal(fallbackStops.length, intermediateStops.length);

  // Tramvaj + Bajs (zadnja milja): uključuje preuzimanje i vraćanje Bajsa + tramvajsku i pješačke dionice
  const syntheticBajs: BajsDataset = {
    systemId: 'bajs_test',
    name: 'BAJS Zagreb',
    operator: 'Sustav javnih bicikala d.o.o.',
    lastUpdated: 1734500000,
    ttl: 60,
    fetchedAt: Date.now(),
    stations: [
      {
        id: 'b_maks',
        name: 'Maksimir ulaz',
        lat: 45.8191,
        lng: 16.0132,
        capacity: 12,
        numBikesAvailable: 6,
        numDocksAvailable: 6,
        isInstalled: true,
        isRenting: true,
        isReturning: true,
        isVirtual: false,
      },
      {
        id: 'b_bukovac',
        name: 'Bukovac',
        lat: 45.8345,
        lng: 16.0285,
        capacity: 10,
        numBikesAvailable: 3,
        numDocksAvailable: 7,
        isInstalled: true,
        isRenting: true,
        isReturning: true,
        isVirtual: false,
      },
    ],
  };
  const bajsTramIso = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['tram'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 45,
    visualization: 'hex',
    dataset: defaultGtfs,
    bajsDataset: syntheticBajs,
    useBajsForTransit: true,
    // Provjera geometrije Tramvaj + Bajs rute na sintetičkom skretanju prema Bukovcu (> +20% obilaska)
    maxDetourRatio: null,
    // Eksplicitno dopuštamo Bajs+JGP za provjeru geometrije zadnje milje i iz centra grada
    routingConfig: { ...DEFAULT_ROUTING_CONFIG, bajsJgpAccessThresholdM: 0 },
  });
  const bajsTramEst = evaluatePointAccessibility({ lat: 45.8352, lng: 16.0292 }, bajsTramIso.context);
  const combined = bajsTramEst.breakdowns.find((b) => b.bajsUsed);
  assert.ok(combined?.route, 'Nedostaje route geometrija za kombinaciju Tramvaj + Bajs');
  assert.ok(combined.route.segments.some((s) => s.kind === 'ride' && s.mode === 'tram'));
  assert.ok(combined.route.segments.some((s) => s.kind === 'ride' && s.mode === 'bajs'));
  assert.ok(combined.route.segments.some((s) => s.kind === 'walk'));
  assert.ok(combined.route.waypoints.some((w) => w.kind === 'bajs_pickup'));
  assert.ok(combined.route.waypoints.some((w) => w.kind === 'bajs_dropoff'));
  assert.equal(combined.route.waypoints.at(-1)?.kind, 'destination');
});

test('zadani prikaz je 60 min, a ograničenje broja presjedanja zadano je 2 uz povratnu kompatibilnost', () => {
  assert.equal(DEFAULT_TRAVEL_MINUTES, 60);
  assert.equal(DEFAULT_MAX_TRANSFERS, 2);
  assert.equal(resolveEffectiveMaxTransfers(), 2);
  assert.equal(resolveEffectiveMaxTransfers(undefined, true), 2);
  assert.equal(resolveEffectiveMaxTransfers(undefined, false), 0);
  assert.equal(resolveEffectiveMaxTransfers(4, false), 0);
  assert.equal(resolveEffectiveMaxTransfers(0), 0);
  assert.equal(resolveEffectiveMaxTransfers(2), 2);
  assert.equal(resolveEffectiveMaxTransfers(3), 3);
  assert.equal(resolveEffectiveMaxTransfers(-2), 0);
  assert.equal(resolveEffectiveMaxTransfers(99), MAX_TRANSFERS_LIMIT);
});

test('computeTransitReachability strogo poštuje maxTransfers (0..4) i čuva sporije putove s manje presjedanja', () => {
  // Lanac od 5 uzastopnih linija (0 do 4 presjedanja), razmak ~3,1 km da se ne može preskočiti hodom
  const stops = [
    { id: 's0', name: 'Start', lat: 45.81, lng: 15.9 },
    { id: 's1', name: 'K1', lat: 45.81, lng: 15.94 },
    { id: 's2', name: 'K2', lat: 45.81, lng: 15.98 },
    { id: 's3', name: 'K3', lat: 45.81, lng: 16.02 },
    { id: 's4', name: 'K4', lat: 45.81, lng: 16.06 },
    { id: 's5', name: 'K5', lat: 45.81, lng: 16.1 },
  ];
  const routes = [
    { id: 'r1', shortName: '1', longName: 'L1', mode: 'tram' as const, stopIds: ['s0', 's1'] },
    { id: 'r2', shortName: '2', longName: 'L2', mode: 'tram' as const, stopIds: ['s1', 's2'] },
    { id: 'r3', shortName: '3', longName: 'L3', mode: 'tram' as const, stopIds: ['s2', 's3'] },
    { id: 'r4', shortName: '4', longName: 'L4', mode: 'tram' as const, stopIds: ['s3', 's4'] },
    { id: 'r5', shortName: '5', longName: 'L5', mode: 'tram' as const, stopIds: ['s4', 's5'] },
  ];
  const departures = Array.from({ length: 120 }, (_, i) => 450 + i);
  const chainDataset: GtfsDataset = {
    sourceLabel: 'Test lanac',
    loadedSources: ['Test lanac'],
    isCustom: true,
    stops,
    stopsById: Object.fromEntries(stops.map((s) => [s.id, s])),
    routes,
    routesById: Object.fromEntries(routes.map((r) => [r.id, r])),
    edgesByFromStop: {
      s0: [{ fromStopId: 's0', toStopId: 's1', routeId: 'r1', mode: 'tram', runTimeMin: 3, headwayPeakMin: 1, headwayOffPeakMin: 1, headwayWeekendMin: 1, departuresWd: departures }],
      s1: [{ fromStopId: 's1', toStopId: 's2', routeId: 'r2', mode: 'tram', runTimeMin: 3, headwayPeakMin: 1, headwayOffPeakMin: 1, headwayWeekendMin: 1, departuresWd: departures }],
      s2: [{ fromStopId: 's2', toStopId: 's3', routeId: 'r3', mode: 'tram', runTimeMin: 3, headwayPeakMin: 1, headwayOffPeakMin: 1, headwayWeekendMin: 1, departuresWd: departures }],
      s3: [{ fromStopId: 's3', toStopId: 's4', routeId: 'r4', mode: 'tram', runTimeMin: 3, headwayPeakMin: 1, headwayOffPeakMin: 1, headwayWeekendMin: 1, departuresWd: departures }],
      s4: [{ fromStopId: 's4', toStopId: 's5', routeId: 'r5', mode: 'tram', runTimeMin: 3, headwayPeakMin: 1, headwayOffPeakMin: 1, headwayWeekendMin: 1, departuresWd: departures }],
    },
    transfersByStop: {},
  };

  const origin = { lat: 45.81, lng: 15.9002 };
  const reach0 = computeTransitReachability(origin, chainDataset, ['tram'], 480, 'WD', 60, { maxTransfers: 0 });
  assert.ok(reach0['s1']);
  assert.equal(reach0['s2'], undefined);

  const reach1 = computeTransitReachability(origin, chainDataset, ['tram'], 480, 'WD', 60, { maxTransfers: 1 });
  assert.ok(reach1['s2']);
  assert.equal(reach1['s3'], undefined);

  const reachDefault = computeTransitReachability(origin, chainDataset, ['tram'], 480, 'WD', 60);
  assert.ok(reachDefault['s3'], 'Zadano max 2 presjedanja mora doseći 3. liniju (s3)');
  assert.equal(reachDefault['s4'], undefined, 'Zadano max 2 presjedanja ne smije doseći 4. liniju (s4)');

  const reach4 = computeTransitReachability(origin, chainDataset, ['tram'], 480, 'WD', 60, { maxTransfers: 4 });
  assert.ok(reach4['s5'], 'Uz maxTransfers=4 mora doseći 5. liniju (s5)');

  for (const [limit, res] of [
    [0, reach0],
    [1, reach1],
    [2, reachDefault],
    [4, reach4],
  ] as const) {
    for (const stopReach of Object.values(res)) {
      assert.ok(stopReach.transfers <= limit, `Prekoračeno ograničenje ${limit}: dobiveno ${stopReach.transfers}`);
    }
  }

  // Pareto dominacija na istom ključu čvorišta (phub2|): brži put F1->F2->hod stiže na phub2 s 2 presjedanja,
  // dok sporiji izravni put D1->hod stiže s 1 presjedanjem i jedini može nastaviti T1->T2 (ukupno 2 presjedanja)
  const pStops = [
    { id: 'pa', name: 'A', lat: 45.8, lng: 15.88 },
    { id: 'pm', name: 'M', lat: 45.8, lng: 15.92 },
    { id: 'phub', name: 'Hub', lat: 45.8, lng: 15.96 },
    { id: 'phub2', name: 'Hub2', lat: 45.8005, lng: 15.9605 },
    { id: 'pgoal', name: 'Goal', lat: 45.8, lng: 16.0 },
    { id: 'pgoal2', name: 'Goal2', lat: 45.8, lng: 16.04 },
  ];
  const pRoutes = [
    { id: 'fast1', shortName: 'F1', longName: 'F1', mode: 'tram' as const, stopIds: ['pa', 'pm'] },
    { id: 'fast2', shortName: 'F2', longName: 'F2', mode: 'tram' as const, stopIds: ['pm', 'phub'] },
    { id: 'direct', shortName: 'D1', longName: 'D1', mode: 'tram' as const, stopIds: ['pa', 'phub'] },
    { id: 'tail1', shortName: 'T1', longName: 'T1', mode: 'tram' as const, stopIds: ['phub2', 'pgoal'] },
    { id: 'tail2', shortName: 'T2', longName: 'T2', mode: 'tram' as const, stopIds: ['pgoal', 'pgoal2'] },
  ];
  const paretoDataset: GtfsDataset = {
    sourceLabel: 'Test Pareto',
    loadedSources: ['Test Pareto'],
    isCustom: true,
    stops: pStops,
    stopsById: Object.fromEntries(pStops.map((s) => [s.id, s])),
    routes: pRoutes,
    routesById: Object.fromEntries(pRoutes.map((r) => [r.id, r])),
    edgesByFromStop: {
      pa: [
        { fromStopId: 'pa', toStopId: 'pm', routeId: 'fast1', mode: 'tram', runTimeMin: 2, headwayPeakMin: 1, headwayOffPeakMin: 1, headwayWeekendMin: 1, departuresWd: departures },
        { fromStopId: 'pa', toStopId: 'phub', routeId: 'direct', mode: 'tram', runTimeMin: 18, headwayPeakMin: 1, headwayOffPeakMin: 1, headwayWeekendMin: 1, departuresWd: departures },
      ],
      pm: [
        { fromStopId: 'pm', toStopId: 'phub', routeId: 'fast2', mode: 'tram', runTimeMin: 2, headwayPeakMin: 1, headwayOffPeakMin: 1, headwayWeekendMin: 1, departuresWd: departures },
      ],
      phub2: [
        { fromStopId: 'phub2', toStopId: 'pgoal', routeId: 'tail1', mode: 'tram', runTimeMin: 4, headwayPeakMin: 1, headwayOffPeakMin: 1, headwayWeekendMin: 1, departuresWd: departures },
      ],
      pgoal: [
        { fromStopId: 'pgoal', toStopId: 'pgoal2', routeId: 'tail2', mode: 'tram', runTimeMin: 4, headwayPeakMin: 1, headwayOffPeakMin: 1, headwayWeekendMin: 1, departuresWd: departures },
      ],
    },
    transfersByStop: {
      phub: [{ toStopId: 'phub2', walkTimeMin: 1 }],
    },
  };
  const paretoReach = computeTransitReachability(
    { lat: 45.8, lng: 15.8801 },
    paretoDataset,
    ['tram'],
    480,
    'WD',
    60,
    { maxTransfers: 2 }
  );
  assert.ok(paretoReach['phub']);
  assert.equal(paretoReach['phub'].transfers, 1, 'Do čvorišta Hub brži je put F1->F2 s 1 presjedanjem');
  assert.ok(paretoReach['pgoal2'], 'Cilj Goal2 mora ostati dosegljiv putem D1->T1->T2 uz maxTransfers=2');
  assert.equal(paretoReach['pgoal2'].transfers, 2);
  assert.deepEqual(
    paretoReach['pgoal2'].legs.map((l) => l.routeShortName),
    ['D1', 'T1', 'T2']
  );
});

test('resolveFocusedBreakdownFilter i formatActiveModesLabel točno mapiraju odabrani način putovanja', () => {
  assert.equal(resolveFocusedBreakdownFilter(null, ['walk', 'tram'], false), null);
  assert.equal(resolveFocusedBreakdownFilter('unknown:xyz', ['walk'], false), null);

  const bikeFromMulti = resolveFocusedBreakdownFilter('bike', ['walk', 'bike', 'car'], false);
  assert.deepEqual(bikeFromMulti, {
    modes: ['bike'],
    useBajsForTransit: false,
    isSubset: true,
    label: 'Bicikl',
  });

  // Zaostala kvačica Bajs uz javni prijevoz bez aktivnog javnog prijevoza ne smije označiti podskup
  const carOnly = resolveFocusedBreakdownFilter('car', ['car'], true);
  assert.equal(carOnly?.isSubset, false);

  const tramOnlyFromBajs = resolveFocusedBreakdownFilter('transit:tram', ['tram'], true);
  assert.deepEqual(tramOnlyFromBajs, {
    modes: ['tram'],
    useBajsForTransit: false,
    isSubset: true,
    label: 'Tramvaj',
  });

  const tramBajsFull = resolveFocusedBreakdownFilter('transit:bajs+tram', ['tram'], true);
  assert.equal(tramBajsFull?.isSubset, false);
  assert.equal(tramBajsFull?.useBajsForTransit, true);

  const busFromCombined = resolveFocusedBreakdownFilter('transit:bus', ['tram', 'bus'], false);
  assert.deepEqual(busFromCombined, {
    modes: ['bus'],
    useBajsForTransit: false,
    isSubset: true,
    label: 'Autobus',
  });

  // Izdvajanje točnih linija iz odabrane opcije (npr. tramvaj 9 + autobus 115)
  const extracted = extractSelectedRoutesByModeFromBreakdown({
    mode: 'tram',
    minutes: 24,
    summary: 'Tramvaj 9 → Autobus 115',
    legs: [
      {
        mode: 'tram',
        routeId: 'r9',
        routeShortName: '9',
        fromStopName: 'A',
        toStopName: 'B',
        rideMin: 10,
        waitMin: 3,
        transferBeforeMin: 0,
        stopsCount: 4,
      },
      {
        mode: 'bus',
        routeId: 'r115',
        routeShortName: '115',
        fromStopName: 'B',
        toStopName: 'C',
        rideMin: 8,
        waitMin: 3,
        transferBeforeMin: 2,
        stopsCount: 3,
      },
    ],
  });
  assert.deepEqual(extracted, { tram: ['9'], bus: ['115'] });

  const tram9Bus115 = resolveFocusedBreakdownFilter(
    'transit:bus+tram',
    ['walk', 'bike', 'bajs', 'tram', 'bus', 'rail', 'car'],
    true,
    undefined,
    extracted,
    {}
  );
  assert.deepEqual(tram9Bus115, {
    modes: ['tram', 'bus'],
    useBajsForTransit: false,
    selectedRoutesByMode: { tram: ['9'], bus: ['115'] },
    isSubset: true,
    label: 'Tramvaj 9 + Autobus 115',
  });

  const exactMatch = resolveFocusedBreakdownFilter(
    'transit:bus+tram',
    ['tram', 'bus'],
    false,
    undefined,
    extracted,
    { bus: ['115'], tram: ['9'] }
  );
  assert.equal(exactMatch?.isSubset, false);

  const singleTram9 = resolveFocusedBreakdownFilter(
    'transit:tram',
    ['tram'],
    false,
    undefined,
    { tram: ['9'] },
    {}
  );
  assert.deepEqual(singleTram9, {
    modes: ['tram'],
    useBajsForTransit: false,
    selectedRoutesByMode: { tram: ['9'] },
    isSubset: true,
    label: 'Tramvaj 9',
  });

  const fallbackFromSegments = extractSelectedRoutesByModeFromBreakdown({
    mode: 'tram',
    minutes: 12,
    summary: 'Tramvaj 9',
    route: {
      segments: [
        { mode: 'walk', kind: 'walk', points: [] },
        { mode: 'tram', kind: 'ride', routeShortName: '9', points: [] },
      ],
      waypoints: [],
    },
  });
  assert.deepEqual(fallbackFromSegments, { tram: ['9'] });

  assert.equal(formatActiveModesLabel([], false), 'Nije odabrano');
  assert.equal(formatActiveModesLabel(['tram', 'walk'], false), 'Pješak · Tramvaj');
  assert.equal(formatActiveModesLabel(['tram'], true), 'Tramvaj · Bajs');
  assert.equal(formatActiveModesLabel(['bajs', 'tram'], true), 'Bajs · Tramvaj');
  assert.equal(formatActiveModesLabel(['car'], true), 'Auto');
});

test('ograničenje obilaska (zadano sva putovanja, odabir 0–100%), formatiranje udaljenosti i computeSnappedRouteDistanceKm rade točno na rubovima', () => {
  assert.equal(DEFAULT_MAX_DETOUR_RATIO, 1.2);
  assert.equal(resolveEffectiveMaxDetourRatio(undefined), null);
  assert.equal(resolveEffectiveMaxDetourRatio(null), null);
  assert.equal(resolveEffectiveMaxDetourRatio(Number.NaN), null);
  assert.equal(resolveEffectiveMaxDetourRatio(0.9), null);
  assert.equal(resolveEffectiveMaxDetourRatio(1.0), 1.0);
  assert.equal(resolveEffectiveMaxDetourRatio(1.35), 1.35);
  assert.equal(resolveEffectiveMaxDetourRatio(2.0), 2.0);

  assert.equal(detourPercentToRatio(0), 1.0);
  assert.equal(detourPercentToRatio(20), 1.2);
  assert.equal(detourPercentToRatio(100), 2.0);
  assert.equal(detourPercentToRatio(-10), 1.0);
  assert.equal(detourPercentToRatio(150), 2.0);

  assert.equal(isWithinDetourLimit(5.0, 1.0), true); // zadano bez ograničenja
  assert.equal(isWithinDetourLimit(1.2, 1.0, DEFAULT_MAX_DETOUR_RATIO), true);
  assert.equal(isWithinDetourLimit(1.2004, 1.0, DEFAULT_MAX_DETOUR_RATIO), true); // +20,04% -> zaokruženo +20,0%
  assert.equal(isWithinDetourLimit(1.201, 1.0, DEFAULT_MAX_DETOUR_RATIO), false); // +20,1%
  assert.equal(isWithinDetourLimit(1.21, 1.0, DEFAULT_MAX_DETOUR_RATIO), false);
  assert.equal(isWithinDetourLimit(1.0, 1.0, 1.0), true); // 0% granica
  assert.equal(isWithinDetourLimit(1.01, 1.0, 1.0), false);
  assert.equal(isWithinDetourLimit(2.0, 1.0, 2.0), true); // 100% granica
  assert.equal(isWithinDetourLimit(2.01, 1.0, 2.0), false);
  assert.equal(isWithinDetourLimit(0, 0, DEFAULT_MAX_DETOUR_RATIO), true);
  assert.equal(isWithinDetourLimit(0.2, 0, DEFAULT_MAX_DETOUR_RATIO), true);
  assert.equal(isWithinDetourLimit(5.0, 1.0, null), true);

  assert.equal(formatDistanceHr(0.42), '420 m');
  assert.equal(formatDistanceHr(0.999), '999 m');
  assert.equal(formatDistanceHr(4.664), '4,66 km');
  assert.equal(formatDistanceHr(12.34), '12,3 km');

  assert.equal(computeAverageSpeedKmh(6, 30), 12);
  assert.equal(computeAverageSpeedKmh(0, 15), 0);
  assert.equal(computeAverageSpeedKmh(4.5, 15), 18);
  assert.equal(computeAverageSpeedKmh(undefined, 15), null);
  assert.equal(computeAverageSpeedKmh(4.5, undefined), null);
  assert.equal(computeAverageSpeedKmh(4.5, 0), null);
  assert.equal(computeAverageSpeedKmh(4.5, -5), null);
  assert.equal(computeAverageSpeedKmh(-1, 10), null);
  assert.equal(computeAverageSpeedKmh(Number.NaN, 10), null);
  assert.equal(computeAverageSpeedKmh(3, Number.POSITIVE_INFINITY), null);
  assert.equal(formatAverageSpeedHr(18.44), '18,4 km/h');
  assert.equal(formatAverageSpeedHr(4.5), '4,5 km/h');
  assert.equal(formatAverageSpeedHr(0), '0,0 km/h');

  assert.equal(formatDetourPercentHr(1.0, 1.0), '+0%');
  assert.equal(formatDetourPercentHr(1.0, 0), '+0%');
  assert.equal(formatDetourPercentHr(1.201, 1.0), '+20,1%');
  assert.equal(formatDetourPercentHr(1.209, 1.0), '+20,9%');
  assert.equal(formatDetourPercentHr(1.354, 1.0, 35), '+35,4%');
  assert.equal(formatDetourPercentHr(1.8, 1.0), '+80%');

  assert.equal(computeSnappedRouteDistanceKm(null), null);
  assert.equal(
    computeSnappedRouteDistanceKm({
      segments: [
        { mode: 'walk', kind: 'walk', points: [{ lat: 45.81, lng: 15.97 }, { lat: 45.81, lng: 15.98 }] },
      ],
      waypoints: [],
    }),
    null
  );
  const snappedTotal = computeSnappedRouteDistanceKm({
    segments: [
      { mode: 'walk', kind: 'walk', points: [{ lat: 45.81, lng: 15.97 }, { lat: 45.81, lng: 15.98 }], distanceKm: 1.15 },
      { mode: 'tram', kind: 'ride', points: [{ lat: 45.81, lng: 15.98 }, { lat: 45.81, lng: 16.0 }] },
    ],
    waypoints: [],
  });
  assert.ok(snappedTotal !== null && snappedTotal > 2.5 && snappedTotal < 2.9, `Neočekivani zbroj: ${snappedTotal}`);
});

test('travelDistanceKm je popunjen za sve modove i odgovara zbroju koraka kretanja', () => {
  const target = { lat: 45.7775, lng: 15.9788 }; // Avenue Mall
  const iso = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['walk', 'bike', 'car'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 90,
    visualization: 'hex',
    dataset: defaultGtfs,
    maxDetourRatio: null,
  });
  const est = evaluatePointAccessibility(target, iso.context);
  assert.ok(est.bestTravelDistanceKm && est.bestTravelDistanceKm > est.distanceKm);
  for (const mode of ['walk', 'bike', 'car'] as const) {
    const bd = est.breakdowns.find((b) => b.mode === mode);
    assert.ok(bd && typeof bd.travelDistanceKm === 'number' && bd.travelDistanceKm > 3.5);
  }

  // Provjera zbroja koraka za javni prijevoz + presjedanje
  const stops = [
    { id: 'a', name: 'A', lat: 45.81, lng: 15.95 },
    { id: 'b', name: 'B', lat: 45.81, lng: 15.98 },
    { id: 'b2', name: 'B2', lat: 45.81, lng: 15.982 },
    { id: 'c', name: 'C', lat: 45.81, lng: 16.02 },
  ];
  const routes = [
    { id: 'rt', shortName: '1', longName: 'T1', mode: 'tram' as const, stopIds: ['a', 'b'] },
    { id: 'rb', shortName: '10', longName: 'B10', mode: 'bus' as const, stopIds: ['b2', 'c'] },
  ];
  const ds: GtfsDataset = {
    sourceLabel: 'Dist Test',
    isCustom: true,
    loadedSources: ['Dist Test'],
    stops,
    stopsById: Object.fromEntries(stops.map((s) => [s.id, s])),
    routes,
    routesById: Object.fromEntries(routes.map((r) => [r.id, r])),
    edgesByFromStop: {
      a: [{ fromStopId: 'a', toStopId: 'b', routeId: 'rt', mode: 'tram', runTimeMin: 6, headwayPeakMin: 4 }],
      b2: [{ fromStopId: 'b2', toStopId: 'c', routeId: 'rb', mode: 'bus', runTimeMin: 7, headwayPeakMin: 5 }],
    },
    transfersByStop: { b: [{ toStopId: 'b2', walkTimeMin: 2.5 }] },
  };
  const tIso = computeIsochrone({
    origin: { lat: 45.81, lng: 15.948 },
    modes: ['tram', 'bus'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 60,
    visualization: 'hex',
    dataset: ds,
  });
  const tEst = evaluatePointAccessibility({ lat: 45.81, lng: 16.022 }, tIso.context);
  assert.equal(tEst.isReachable, true);
  const best = tEst.breakdowns[0];
  assert.ok(best.travelDistanceKm && best.travelDistanceKm > 5);
  const waitSteps = (best.steps ?? []).filter((s) => s.kind === 'wait');
  assert.ok(waitSteps.length >= 2 && waitSteps.every((s) => s.distanceKm === undefined));
  const stepDistSum = (best.steps ?? []).reduce((sum, s) => sum + (s.distanceKm ?? 0), 0);
  assert.ok(
    Math.abs(stepDistSum - best.travelDistanceKm) < 1e-6,
    `Zbroj udaljenosti koraka (${stepDistSum}) != travelDistanceKm (${best.travelDistanceKm})`
  );
});

test('brža ruta s obilaskom > +20% ne blokira sporiju prihvatljivu rutu i heksagonalna mreža se podudara s točkom', () => {
  // Polazište (15.95) -> cilj (16.05), ~7,75 km zračno
  // Brza tramvajska linija 99 ide sjeverno na veliki obilazak (+65% udaljenosti)
  // Sporija autobusna linija 50 ide ravno (+0% obilaska)
  // Također dodajemo sporiju tramvajsku stanicu t_dir na istom koridoru (slična cijena)
  const stops = [
    { id: 's0', name: 'Start', lat: 45.8, lng: 15.95 },
    { id: 's_north', name: 'Obilazak sjever', lat: 45.85, lng: 16.0 },
    { id: 's_end_fast', name: 'Cilj brzi', lat: 45.8, lng: 16.05 },
    { id: 's_end_direct', name: 'Cilj izravni', lat: 45.8, lng: 16.049 },
    { id: 's_bus_end', name: 'Cilj bus', lat: 45.8, lng: 16.05 },
  ];
  const routes = [
    { id: 'r_fast', shortName: '99', longName: 'Obilazni tramvaj', mode: 'tram' as const, stopIds: ['s0', 's_north', 's_end_fast'] },
    { id: 'r_dir', shortName: '12', longName: 'Izravni tramvaj', mode: 'tram' as const, stopIds: ['s0', 's_end_direct'] },
    { id: 'r_bus_only_detour', shortName: '88', longName: 'Obilazni bus', mode: 'bus' as const, stopIds: ['s0', 's_north', 's_bus_end'] },
  ];
  const ds: GtfsDataset = {
    sourceLabel: 'Detour Test',
    isCustom: true,
    loadedSources: ['Detour Test'],
    stops,
    stopsById: Object.fromEntries(stops.map((s) => [s.id, s])),
    routes,
    routesById: Object.fromEntries(routes.map((r) => [r.id, r])),
    edgesByFromStop: {
      s0: [
        { fromStopId: 's0', toStopId: 's_north', routeId: 'r_fast', mode: 'tram', runTimeMin: 3, headwayPeakMin: 2 },
        { fromStopId: 's0', toStopId: 's_end_direct', routeId: 'r_dir', mode: 'tram', runTimeMin: 18, headwayPeakMin: 2 },
        { fromStopId: 's0', toStopId: 's_north', routeId: 'r_bus_only_detour', mode: 'bus', runTimeMin: 3, headwayPeakMin: 2 },
      ],
      s_north: [
        { fromStopId: 's_north', toStopId: 's_end_fast', routeId: 'r_fast', mode: 'tram', runTimeMin: 3, headwayPeakMin: 2 },
        { fromStopId: 's_north', toStopId: 's_bus_end', routeId: 'r_bus_only_detour', mode: 'bus', runTimeMin: 3, headwayPeakMin: 2 },
      ],
    },
    transfersByStop: {},
  };

  const origin = { lat: 45.8, lng: 15.95 };
  const target = { lat: 45.8, lng: 16.05 };

  // 1) Tramvaj ima i brzi obilazni (99) i sporiji izravni (12): pod 1.2 mora pobijediti 12
  const tramLimited = computeIsochrone({
    origin,
    modes: ['tram'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 45,
    visualization: 'hex',
    dataset: ds,
    maxDetourRatio: DEFAULT_MAX_DETOUR_RATIO,
  });
  const tramEst = evaluatePointAccessibility(target, tramLimited.context);
  assert.equal(tramEst.isReachable, true);
  assert.equal(tramEst.maxDetourPercent, 20);
  assert.equal(tramEst.breakdowns[0].legs?.[0]?.routeShortName, '12');

  // 2) Autobus ima samo obilazni (88, > +60%): isključen pod 1.2, prihvaćen pod zadanim (null) i pod +100%
  const busLimited = computeIsochrone({
    origin,
    modes: ['bus'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 45,
    visualization: 'hex',
    dataset: ds,
    maxDetourRatio: DEFAULT_MAX_DETOUR_RATIO,
  });
  const busEstLimited = evaluatePointAccessibility(target, busLimited.context);
  assert.equal(busEstLimited.isReachable, false);
  assert.equal(busEstLimited.breakdowns.length, 0);
  assert.equal(busEstLimited.maxDetourPercent, 20);
  assert.ok(busEstLimited.excludedBreakdowns && busEstLimited.excludedBreakdowns.length === 1);
  assert.equal(busEstLimited.excludedBreakdowns[0].excludedByDetour, true);
  assert.ok(busLimited.hexLookup);
  const cellLimited = snapLatLngToHexCell(target.lat, target.lng, busLimited.hexLookup);
  assert.ok(cellLimited === null || cellLimited.bandIndex === -1, 'Isključeni cilj ne smije biti obojen na mreži');

  const busUnrestricted = computeIsochrone({
    origin,
    modes: ['bus'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 45,
    visualization: 'hex',
    dataset: ds,
  });
  const busEstFree = evaluatePointAccessibility(target, busUnrestricted.context);
  assert.equal(busEstFree.isReachable, true);
  assert.equal(busEstFree.maxDetourPercent, undefined);
  assert.ok(busLimited.totalAreaKm2 < busUnrestricted.totalAreaKm2);

  // 3) Usporedba na ugrađenoj mreži Zagreba: površina tramvaja strogo manja uz +20% nego bez ograničenja
  const zgLimited = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['walk', 'tram'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 60,
    visualization: 'hex',
    dataset: defaultGtfs,
    maxDetourRatio: DEFAULT_MAX_DETOUR_RATIO,
  });
  const zgFree = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['walk', 'tram'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 60,
    visualization: 'hex',
    dataset: defaultGtfs,
  });
  assert.ok(
    zgLimited.totalAreaKm2 < zgFree.totalAreaKm2,
    `Očekivana manja površina uz +20% (${zgLimited.totalAreaKm2}) vs bez (${zgFree.totalAreaKm2})`
  );

  const carNear = computeIsochrone({
    origin: ZAGREB_CENTER,
    modes: ['car'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 30,
    visualization: 'hex',
    dataset: defaultGtfs,
  });
  const nearCarEst = evaluatePointAccessibility({ lat: 45.8145, lng: 15.981 }, carNear.context);
  assert.equal(nearCarEst.isReachable, true);
  assert.equal(nearCarEst.bestMode, 'car');
});
