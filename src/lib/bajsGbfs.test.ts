import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BAJS_SNAPSHOT_DISCLAIMER,
  canDropoffBajs,
  canPickupBajs,
  formatBajsStationName,
  normalizeBajsGbfsPayload,
  summarizeBajsDataset,
} from './bajsGbfs';
import { computeIsochrone, evaluatePointAccessibility } from './isochroneEngine';
import { DEFAULT_ROUTING_CONFIG } from './routingConfig';
import type { BajsDataset, BajsStation, GtfsDataset } from './types';

function makeStation(overrides: Partial<BajsStation> & { id: string; name: string; lat: number; lng: number }): BajsStation {
  return {
    capacity: 12,
    numBikesAvailable: 5,
    numDocksAvailable: 7,
    isInstalled: true,
    isRenting: true,
    isReturning: true,
    isVirtual: false,
    ...overrides,
  };
}

function makeBajsDataset(stations: BajsStation[]): BajsDataset {
  return {
    systemId: 'nextbike_hd',
    name: 'Bajs Zagreb (Croatia)',
    operator: 'Sustav javnih bicikala d.o.o.',
    url: 'https://bajs.zagreb.hr',
    licenseId: 'CC0-1.0',
    lastUpdated: 1766050000,
    ttl: 60,
    fetchedAt: 1766050000000,
    stations,
  };
}

function makeSyntheticTramDataset(): GtfsDataset {
  const sA = { id: 's_a', name: 'Kvatrić', lat: 45.814, lng: 16.008 };
  const sB = { id: 's_b', name: 'Dubrava', lat: 45.826, lng: 16.058 };
  const route = {
    id: 'r_11',
    shortName: '11',
    longName: 'Kvatrić - Dubrava',
    mode: 'tram' as const,
    stopIds: ['s_a', 's_b'],
  };
  return {
    sourceLabel: 'Sintetički tramvaj',
    isCustom: false,
    loadedSources: ['test'],
    stops: [sA, sB],
    stopsById: { s_a: sA, s_b: sB },
    routes: [route],
    routesById: { r_11: route },
    edgesByFromStop: {
      s_a: [
        {
          fromStopId: 's_a',
          toStopId: 's_b',
          routeId: 'r_11',
          mode: 'tram',
          runTimeMin: 10,
          headwayPeakMin: 4,
          headwayOffPeakMin: 6,
          headwayWeekendMin: 8,
        },
      ],
      s_b: [
        {
          fromStopId: 's_b',
          toStopId: 's_a',
          routeId: 'r_11',
          mode: 'tram',
          runTimeMin: 10,
          headwayPeakMin: 4,
          headwayOffPeakMin: 6,
          headwayWeekendMin: 8,
        },
      ],
    },
    transfersByStop: {},
  };
}

test('formatBajsStationName pretvara velika slova u čitljiv hrvatski oblik i čuva kratice', () => {
  assert.equal(formatBajsStationName('AUTOBUSNI TERMINAL SESVETE'), 'Autobusni Terminal Sesvete');
  assert.equal(formatBajsStationName('TRG HNK I MSU'), 'Trg HNK i MSU');
  assert.equal(formatBajsStationName('UL. DR. FRANJE TUĐMANA'), 'Ul. dr. Franje Tuđmana');
  assert.equal(formatBajsStationName('OKRETIŠTE ZET - FER'), 'Okretište ZET - FER');
  assert.equal(formatBajsStationName('Kvatrić (ulaz zapad)'), 'Kvatrić (ulaz zapad)');
  assert.equal(formatBajsStationName('   '), 'Bajs stanica');
});

test('normalizeBajsGbfsPayload spaja stanice, filtrira neispravne koordinate/URL i ograničava TTL', () => {
  const sys = {
    last_updated: 1766050000,
    ttl: 15,
    data: {
      system_id: 'nextbike_hd',
      name: 'Bajs Zagreb (Croatia)',
      operator: 'Sustav javnih bicikala d.o.o.',
      url: 'javascript:alert(1)',
      license_id: 'CC0-1.0',
    },
  };
  const info = {
    last_updated: 1766050010,
    data: {
      stations: [
        { station_id: 'st2', name: 'GLAVNI KOLODVOR', lat: 45.8045, lon: 15.9788, capacity: 20 },
        { station_id: 'st1', name: 'ARENA ZAGREB', lat: 45.7712, lon: 15.9428, capacity: 16 },
        { station_id: 'bad_geo', name: 'IZVAN ZAGREBA', lat: 48.2, lon: 16.37, capacity: 10 },
        { station_id: 'bad_nan', name: 'NEISPRAVNA', lat: 'abc', lon: 15.98, capacity: 10 },
        { station_id: 'st2', name: 'DUPLIKAT', lat: 45.8045, lon: 15.9788, capacity: 20 },
      ],
    },
  };
  const status = {
    last_updated: 1766050025,
    ttl: 10,
    data: {
      stations: [
        {
          station_id: 'st2',
          num_bikes_available: 105,
          num_docks_available: 0,
          is_installed: true,
          is_renting: true,
          is_returning: true,
        },
        {
          station_id: 'st1',
          num_bikes_available: 0,
          num_docks_available: 16,
          is_installed: 1,
          is_renting: 1,
          is_returning: 1,
        },
      ],
    },
  };

  const ds = normalizeBajsGbfsPayload(sys, info, status, 1766050030000);
  assert.equal(ds.name, 'Bajs Zagreb (Croatia)');
  assert.equal(ds.operator, 'Sustav javnih bicikala d.o.o.');
  assert.equal(ds.licenseId, 'CC0-1.0');
  assert.equal(ds.url, undefined);
  assert.equal(ds.ttl, 60);
  assert.equal(ds.lastUpdated, 1766050025);
  assert.equal(ds.stations.length, 2);
  assert.equal(ds.stations[0].name, 'Arena Zagreb');
  assert.equal(ds.stations[1].name, 'Glavni Kolodvor');
  assert.equal(ds.stations[1].numBikesAvailable, 105);
  assert.equal(ds.stations[1].numDocksAvailable, 0);

  const summary = summarizeBajsDataset(ds);
  assert.deepEqual(summary, {
    stationCount: 2,
    stationsWithBikes: 1,
    stationsWithDocks: 1,
    totalBikes: 105,
    totalDocks: 16,
  });
  assert.ok(BAJS_SNAPSHOT_DISCLAIMER.includes('operativni presjek'));
});

test('canPickupBajs i canDropoffBajs ispravno primjenjuju filtre raspoloživosti i statusa', () => {
  const full = makeStation({ id: '1', name: 'A', lat: 45.81, lng: 15.97, numBikesAvailable: 12, numDocksAvailable: 0 });
  const empty = makeStation({ id: '2', name: 'B', lat: 45.81, lng: 15.97, numBikesAvailable: 0, numDocksAvailable: 12 });
  const offline = makeStation({ id: '3', name: 'C', lat: 45.81, lng: 15.97, isInstalled: false });
  const noRent = makeStation({ id: '4', name: 'D', lat: 45.81, lng: 15.97, isRenting: false, isReturning: false });

  assert.equal(canPickupBajs(full, true), true);
  assert.equal(canPickupBajs(empty, true), false);
  assert.equal(canPickupBajs(empty, false), true);
  assert.equal(canPickupBajs(offline, false), false);
  assert.equal(canPickupBajs(noRent, false), false);

  assert.equal(canDropoffBajs(full, false), true);
  assert.equal(canDropoffBajs(full, true), false);
  assert.equal(canDropoffBajs(empty, true), true);
  assert.equal(canDropoffBajs(offline, false), false);
  assert.equal(canDropoffBajs(noRent, false), false);
});

test('samostalni Bajs uključuje hod do/od stanica, izravni hod oko polazišta i filtar slobodnih stalaka', () => {
  const origin = { lat: 45.813, lng: 15.9772 };
  const sPickup = makeStation({ id: 'p', name: 'Trg', lat: 45.8133, lng: 15.978, numBikesAvailable: 8, numDocksAvailable: 4 });
  const sDrop = makeStation({ id: 'd', name: 'Črnomerec', lat: 45.813, lng: 15.948, numBikesAvailable: 10, numDocksAvailable: 0 });
  const bajsDataset = makeBajsDataset([sPickup, sDrop]);
  const emptyGtfs = makeSyntheticTramDataset();
  const target = { lat: 45.8132, lng: 15.947 }; // ~2.35 km zapadno, odmah kraj sDrop
  const nearOrigin = { lat: 45.8139, lng: 15.9775 }; // ~105 m od polazišta

  const iso = computeIsochrone({
    origin,
    modes: ['bajs'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 30,
    visualization: 'hex',
    dataset: emptyGtfs,
    bajsDataset,
    bajsRequireBike: true,
    bajsRequireDock: false,
    // Polazna stanica u sintetičkom testu namjerno je istočno od polazišta (~+24% obilaska)
    maxDetourRatio: null,
  });

  const est = evaluatePointAccessibility(target, iso.context);
  assert.equal(est.isReachable, true);
  assert.equal(est.bestMode, 'bajs');
  const best = est.breakdowns[0];
  assert.ok(best.steps && best.steps.length === 5, `Očekivano 5 koraka, dobiveno ${best.steps?.length}`);
  const stepSum = best.steps.reduce((acc, s) => acc + s.minutes, 0);
  assert.ok(Math.abs(stepSum - best.minutes) < 1e-6, `Zbroj koraka ${stepSum} != ${best.minutes}`);
  const rideMin = best.transitModeSummaries?.[0]?.rideMin ?? 0;
  assert.ok(
    Math.abs((best.totalWalkMin ?? 0) + rideMin + (best.totalUnlockDockMin ?? 0) - best.minutes) < 1e-6
  );
  assert.ok(Math.abs((best.totalUnlockDockMin ?? 0) - DEFAULT_ROUTING_CONFIG.bajsFixedCostMin) < 1e-6);

  // Bez "rupe" oko polazišta kad Pješak nije označen
  const nearEst = evaluatePointAccessibility(nearOrigin, iso.context);
  assert.equal(nearEst.isReachable, true);
  assert.ok(nearEst.bestMinutes < 3);

  // S uključenim bajsRequireDock, stanica s 0 stalaka je isključena za povrat
  const isoDock = computeIsochrone({
    origin,
    modes: ['bajs'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 30,
    visualization: 'hex',
    dataset: emptyGtfs,
    bajsDataset,
    bajsRequireBike: true,
    bajsRequireDock: true,
  });
  const estDock = evaluatePointAccessibility(target, isoDock.context);
  assert.notEqual(estDock.bestMode, 'bajs');
});

test('Bajs + javni prijevoz podržava prvu milju (pristup) i zadnju milju (odlazak) uz točan zbroj dionica', () => {
  const gtfs = makeSyntheticTramDataset();
  // Prva milja: polazište ~2.2 km zapadno od Kvatrića (preko limita pješačenja za pristup)
  const originWest = { lat: 45.814, lng: 15.979 };
  const sOrigin = makeStation({ id: 'bo', name: 'Centar', lat: 45.8141, lng: 15.98 });
  const sKvatric = makeStation({ id: 'bk', name: 'Kvatrić Bajs', lat: 45.8141, lng: 16.007 });
  const sDubrava = makeStation({ id: 'bd', name: 'Dubrava Bajs', lat: 45.8261, lng: 16.059 });
  const sEast = makeStation({ id: 'be', name: 'Poljanice', lat: 45.826, lng: 16.09 });
  const bajsDataset = makeBajsDataset([sOrigin, sKvatric, sDubrava, sEast]);

  // 1) Prva milja: originWest -> Bajs -> Kvatrić -> Tramvaj 11 -> Dubrava
  const firstMileTarget = { lat: 45.8262, lng: 16.0585 };
  const isoFirst = computeIsochrone({
    origin: originWest,
    modes: ['tram'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 45,
    visualization: 'hex',
    dataset: gtfs,
    bajsDataset,
    useBajsForTransit: true,
    bajsRequireBike: true,
    bajsRequireDock: false,
  });
  const reachFirst = evaluatePointAccessibility(firstMileTarget, isoFirst.context);
  assert.equal(reachFirst.isReachable, true);
  const firstBest = reachFirst.breakdowns[0];
  assert.ok(firstBest.label?.includes('Bajs') && firstBest.label?.includes('Tramvaj'), `Neočekivana oznaka: ${firstBest.label}`);
  assert.ok(firstBest.steps && firstBest.steps.length >= 6);
  const firstSum = firstBest.steps.reduce((acc, s) => acc + s.minutes, 0);
  assert.ok(Math.abs(firstSum - firstBest.minutes) < 1e-6);

  // 2) Zadnja milja: Kvatrić -> Tramvaj 11 -> Dubrava -> Bajs -> Poljanice (~2.4 km istočno od Dubrave)
  const originKvatric = { lat: 45.814, lng: 16.0078 };
  const lastMileTarget = { lat: 45.8261, lng: 16.0908 };
  const isoLast = computeIsochrone({
    origin: originKvatric,
    modes: ['tram'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 45,
    visualization: 'hex',
    dataset: gtfs,
    bajsDataset,
    useBajsForTransit: true,
    bajsRequireBike: true,
    bajsRequireDock: false,
    // Eksplicitno dopuštamo Bajs+JGP za provjeru zadnje milje i kada je polazište uz tramvajsko stajalište
    routingConfig: { ...DEFAULT_ROUTING_CONFIG, bajsJgpAccessThresholdM: 0 },
  });
  const reachLast = evaluatePointAccessibility(lastMileTarget, isoLast.context);
  assert.equal(reachLast.isReachable, true);
  const lastBest = reachLast.breakdowns[0];
  assert.equal(lastBest.bajsUsed, true);
  const modesInSummary = (lastBest.transitModeSummaries ?? []).map((m) => m.mode);
  assert.ok(modesInSummary.includes('tram') && modesInSummary.includes('bajs'));
  const tramEntry = lastBest.transitModeSummaries?.find((m) => m.mode === 'tram');
  assert.deepEqual(tramEntry?.lines, ['11']);
  assert.ok(Math.abs((lastBest.totalUnlockDockMin ?? 0) - DEFAULT_ROUTING_CONFIG.bajsFixedCostMin) < 1e-6);
  const lastSum = (lastBest.steps ?? []).reduce((acc, s) => acc + s.minutes, 0);
  assert.ok(Math.abs(lastSum - lastBest.minutes) < 1e-6);

  // Bez Bajsa, lastMileTarget nije dosegljiv unutar 45 min (ili je znatno sporiji)
  const isoNoBajs = computeIsochrone({
    origin: originKvatric,
    modes: ['tram'],
    departureMinutes: 480,
    regime: 'WD',
    maxMinutes: 45,
    visualization: 'hex',
    dataset: gtfs,
    bajsDataset,
    useBajsForTransit: false,
  });
  const reachNoBajs = evaluatePointAccessibility(lastMileTarget, isoNoBajs.context);
  assert.ok(!reachNoBajs.isReachable || reachNoBajs.bestMinutes > reachLast.bestMinutes + 5);
});
