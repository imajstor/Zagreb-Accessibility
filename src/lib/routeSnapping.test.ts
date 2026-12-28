import assert from 'node:assert/strict';
import test from 'node:test';
import { polylineLengthKm, simplifyPolylineKm, sliceShapeBetweenStops } from './routeHelpers';
import {
  type SnapLegResult,
  applySnappedBatchToRoute,
  buildSnapBatchForRoute,
} from './routeSnapping';
import type { LatLng, RouteGeometry } from './types';

test('simplifyPolylineKm uklanja kolinearne točke i čuva oštre zavoje', () => {
  const line: LatLng[] = [
    { lat: 45.81, lng: 15.97 },
    { lat: 45.81, lng: 15.972 }, // kolinearno
    { lat: 45.81, lng: 15.974 }, // kolinearno
    { lat: 45.81, lng: 15.976 }, // kut
    { lat: 45.814, lng: 15.976 },
  ];
  const simplified = simplifyPolylineKm(line, 0.008);
  assert.equal(simplified.length, 3);
  assert.deepEqual(simplified[0], line[0]);
  assert.deepEqual(simplified[1], line[3]);
  assert.deepEqual(simplified[2], line[4]);
});

test('sliceShapeBetweenStops obrađuje kružnu/povratnu trasu bez skoka na povratni krak i odbija udaljena stajališta', () => {
  // Potkovasta / povratna trasa: polazak od A -> B -> okretnica C -> povratak pored B -> natrag do A
  const horseshoe: LatLng[] = [
    { lat: 45.81, lng: 15.97 },
    { lat: 45.81, lng: 15.975 }, // odlazni krak
    { lat: 45.812, lng: 15.98 }, // zavoj prije okretnice
    { lat: 45.81, lng: 15.986 }, // okretnica C
    { lat: 45.8099, lng: 15.975 }, // povratni krak (11 m južnije od odlaznog!)
    { lat: 45.8099, lng: 15.97 }, // povratak na A
  ];
  const stops: LatLng[] = [
    { lat: 45.81, lng: 15.97 }, // A
    { lat: 45.80994, lng: 15.975 }, // B — 4 m bliže povratnom kraku, ali mora ostati na odlaznom!
    { lat: 45.81, lng: 15.986 }, // C
  ];

  const slices = sliceShapeBetweenStops(horseshoe, stops);
  assert.equal(slices.length, 2);
  assert.ok(slices[0], 'Prvi isječak A->B mora biti pronađen');
  assert.ok(slices[1], 'Drugi isječak B->C mora biti pronađen');
  // Da je B preskočio na povratni krak, A->B bi bio ~2.5 km dug i B->C bi bio null
  assert.ok(polylineLengthKm(slices[0]) < 0.7, `A->B ne smije obići okretnicu (${polylineLengthKm(slices[0]).toFixed(2)} km)`);
  assert.ok(polylineLengthKm(slices[1]) > 0.8 && polylineLengthKm(slices[1]) < 1.5);

  // Stajalište udaljeno > 280 m od polilinije mora dati null za susjedne isječke
  const withOutlier = sliceShapeBetweenStops(horseshoe, [
    stops[0],
    { lat: 45.825, lng: 15.975 },
    stops[2],
  ]);
  assert.equal(withOutlier[0], null);
  assert.equal(withOutlier[1], null);
});

test('buildSnapBatchForRoute odabire ispravne profile i preskače usklađeni GTFS, vlakove i kratke spojnice', () => {
  const route: RouteGeometry = {
    segments: [
      // 0: kratki hod (< 30 m) -> preskače se
      {
        mode: 'walk',
        kind: 'walk',
        points: [
          { lat: 45.813, lng: 15.977 },
          { lat: 45.8131, lng: 15.977 },
        ],
      },
      // 1: hod do stajališta s međutočkom mosta -> šalje samo [first, last] s profilom foot
      {
        mode: 'walk',
        kind: 'walk',
        points: [
          { lat: 45.813, lng: 15.977 },
          { lat: 45.79, lng: 15.978 },
          { lat: 45.777, lng: 15.978 },
        ],
      },
      // 2: tramvaj već usklađen iz GTFS shapes.txt -> preskače se
      {
        mode: 'tram',
        kind: 'ride',
        snapped: true,
        points: [
          { lat: 45.813, lng: 15.977 },
          { lat: 45.805, lng: 15.978 },
        ],
      },
      // 3: autobus bez shapes.txt -> šalje sva stajališta s profile=car i continueStraight=true
      {
        mode: 'bus',
        kind: 'ride',
        points: [
          { lat: 45.805, lng: 15.978 },
          { lat: 45.796, lng: 15.978 },
          { lat: 45.777, lng: 15.979 },
        ],
      },
      // 4: vlak bez shapes.txt -> nikad se ne šalje na cestovni OSRM
      {
        mode: 'rail',
        kind: 'ride',
        points: [
          { lat: 45.8045, lng: 15.9788 },
          { lat: 45.8125, lng: 16.0175 },
        ],
      },
      // 5: Bajs vožnja -> bike profil, samo [first, last]
      {
        mode: 'bajs',
        kind: 'ride',
        points: [
          { lat: 45.777, lng: 15.951 },
          { lat: 45.77, lng: 15.946 },
        ],
      },
      // 6: automobil s makro-čvorovima -> car profil, samo [first, last] radi jednosmjernih ulica
      {
        mode: 'car',
        kind: 'ride',
        points: [
          { lat: 45.813, lng: 15.9772 },
          { lat: 45.805, lng: 15.978 },
          { lat: 45.795, lng: 15.978 },
          { lat: 45.7775, lng: 15.9788 },
        ],
      },
    ],
    waypoints: [],
  };

  const batch = buildSnapBatchForRoute(route);
  assert.deepEqual(
    batch.map((r) => [r.segmentIndex, r.profile, r.points.length, Boolean(r.continueStraight)]),
    [
      [1, 'foot', 2, false],
      [3, 'car', 3, true],
      [5, 'bike', 2, false],
      [6, 'car', 2, false],
    ]
  );
});

test('applySnappedBatchToRoute dodaje točkastu pješačku spojnicu kada je auto u pješačkoj zoni i spaja krajeve pješačenja', () => {
  const origin: LatLng = { lat: 45.813, lng: 15.9772 }; // Trg bana Jelačića (pješačka zona)
  const dest: LatLng = { lat: 45.7775, lng: 15.9788 };
  const route: RouteGeometry = {
    segments: [{ mode: 'car', kind: 'ride', points: [origin, dest], label: 'Auto' }],
    waypoints: [{ lat: dest.lat, lng: dest.lng, kind: 'destination', mode: 'car', title: 'Odredište' }],
  };
  const requests = buildSnapBatchForRoute(route);
  const snappedStart: LatLng = { lat: 45.8137, lng: 15.9774 }; // ~79 m sjevernije na dopuštenom kolniku
  const snappedEnd: LatLng = { lat: 45.7779, lng: 15.9788 }; // ~44 m sjevernije
  const cache = new Map<string, SnapLegResult | null>([
    [
      requests[0].cacheKey,
      {
        points: [snappedStart, { lat: 45.795, lng: 15.982 }, snappedEnd],
        distanceMeters: 6300,
        durationSeconds: 650,
      },
    ],
  ]);

  const outcome = applySnappedBatchToRoute(route, cache, requests);
  assert.equal(outcome.matchedCount, 1);
  assert.equal(outcome.failedCount, 0);
  assert.equal(outcome.route.segments.length, 3);
  assert.equal(outcome.route.segments[0].kind, 'walk');
  assert.equal(outcome.route.segments[0].label, 'Pristup do ceste');
  assert.deepEqual(outcome.route.segments[0].points[0], origin);
  assert.equal(outcome.route.segments[1].mode, 'car');
  assert.equal(outcome.route.segments[1].snapped, true);
  assert.equal(outcome.route.segments[2].kind, 'walk');
  assert.equal(outcome.route.segments[2].label, 'Pristup od ceste');
  assert.deepEqual(outcome.route.segments[2].points[1], dest);

  // Provjera spajanja krajeva za pješačenje (gap ~30 m)
  const walkRoute: RouteGeometry = {
    segments: [{ mode: 'walk', kind: 'walk', points: [origin, { lat: 45.811, lng: 15.978 }] }],
    waypoints: [],
  };
  const wReqs = buildSnapBatchForRoute(walkRoute);
  const wCache = new Map<string, SnapLegResult | null>([
    [
      wReqs[0].cacheKey,
      {
        points: [
          { lat: 45.81275, lng: 15.97725 },
          { lat: 45.811, lng: 15.978 },
        ],
      },
    ],
  ]);
  const wOut = applySnappedBatchToRoute(walkRoute, wCache, wReqs);
  assert.equal(wOut.route.segments.length, 1);
  assert.deepEqual(wOut.route.segments[0].points[0], origin);
});
