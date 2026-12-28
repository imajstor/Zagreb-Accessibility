import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import { deserializeGtfsDataset, filterGtfsDatasetByModes, serializeGtfsDataset } from './gtfsCompact';
import {
  mapGtfsRouteType,
  mergeGtfsDatasets,
  parseGtfsTimeToMinutes,
  parseGtfsZipBuffer,
} from './gtfsParser';
import { edgeShapeKey, expandStopSequenceWithShapes } from './routeHelpers';

async function createSampleGtfsZip(prefix: string): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    'stops.txt',
    [
      'stop_id,stop_name,stop_lat,stop_lon',
      `${prefix}1,Trg bana Jelačića,45.8130,15.9772`,
      `${prefix}2,Kvaternikov trg,45.8152,15.9968`,
      `${prefix}3,Maksimir,45.8185,16.0176`,
    ].join('\n')
  );
  zip.file(
    'routes.txt',
    [
      'route_id,route_short_name,route_long_name,route_type,route_color',
      `${prefix}R1,11,Črnomerec - Dubec,0,0057B8`,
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
      `${prefix}R1,WD,${prefix}T1`,
      `${prefix}R1,WE,${prefix}T2`,
    ].join('\n')
  );
  zip.file(
    'stop_times.txt',
    [
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
      `${prefix}T1,08:05:00,08:05:00,${prefix}1,1`,
      `${prefix}T1,08:11:00,08:11:00,${prefix}2,2`,
      `${prefix}T1,08:16:00,08:16:00,${prefix}3,3`,
      `${prefix}T2,09:00:00,09:00:00,${prefix}1,1`,
      `${prefix}T2,09:06:00,09:06:00,${prefix}2,2`,
      `${prefix}T2,09:11:00,09:11:00,${prefix}3,3`,
    ].join('\n')
  );
  return zip.generateAsync({ type: 'uint8array' });
}

test('pomoćne funkcije GTFS parsera ispravno mapiraju tipove linija i vremena', () => {
  assert.equal(mapGtfsRouteType('0'), 'tram');
  assert.equal(mapGtfsRouteType('900'), 'tram');
  assert.equal(mapGtfsRouteType('2'), 'rail');
  assert.equal(mapGtfsRouteType('109'), 'rail');
  assert.equal(mapGtfsRouteType('3'), 'bus');
  assert.equal(parseGtfsTimeToMinutes('08:30:00'), 510);
  assert.equal(parseGtfsTimeToMinutes('25:15:00'), 1515);
  assert.equal(parseGtfsTimeToMinutes(''), null);
});

test('parseGtfsZipBuffer parsira valjani GTFS ZIP i spaja dva skupa bez kolizija', async () => {
  const bufA = await createSampleGtfsZip('A');
  const dsA = await parseGtfsZipBuffer(bufA, { sourceName: 'test-zet.zip' });

  assert.equal(dsA.isCustom, true);
  assert.equal(dsA.stops.length, 3);
  assert.equal(dsA.routes.length, 1);
  assert.equal(dsA.routes[0].mode, 'tram');
  assert.equal(dsA.routes[0].shortName, '11');
  assert.equal(dsA.routes[0].stopIds.length, 3);

  const firstStop = dsA.stops.find((s) => s.name.includes('Jelačića'));
  assert.ok(firstStop);
  const edges = dsA.edgesByFromStop[firstStop.id];
  assert.equal(edges.length, 1);
  assert.equal(edges[0].runTimeMin, 6);
  assert.deepEqual(edges[0].departuresWd, [485]);
  assert.deepEqual(edges[0].departuresWe, [540]);

  const bufB = await createSampleGtfsZip('B');
  const dsB = await parseGtfsZipBuffer(bufB, { sourceName: 'test-hzpp.zip' });
  const merged = mergeGtfsDatasets(dsA, dsB);
  assert.equal(merged.stops.length, 6);
  assert.equal(merged.routes.length, 2);
});

test('parseGtfsZipBuffer odbija neispravnu arhivu ili arhivu bez obveznih datoteka', async () => {
  const badBytes = new TextEncoder().encode('nije zip');
  await assert.rejects(() => parseGtfsZipBuffer(badBytes, { sourceName: 'bad.zip' }), /ZIP/);

  const emptyZip = new JSZip();
  emptyZip.file('stops.txt', 'stop_id,stop_name,stop_lat,stop_lon\n');
  const buf = await emptyZip.generateAsync({ type: 'uint8array' });
  await assert.rejects(() => parseGtfsZipBuffer(buf, { sourceName: 'incomplete.zip' }), /nedostaju/);
});

test('calendar_dates.txt razdvaja WD/WE režime, čuva vikend-linije i podržava kompaktni prijenos', async () => {
  const zip = new JSZip();
  zip.file(
    'stops.txt',
    [
      'stop_id,stop_name,stop_lat,stop_lon',
      '"S1","Glavni kolodvor",45.8045,15.9788',
      '"S2","NSK",45.7965,15.9775',
      '"S3","Velika Gorica",45.7142,16.0752',
    ].join('\n')
  );
  zip.file(
    'routes.txt',
    [
      'route_id,route_short_name,route_long_name,route_type',
      '268,"268","Zagreb - V. Gorica",3',
      '122,"122","Vikend linija",3',
    ].join('\n')
  );
  // Poput ZET-a: calendar.txt ima sve nule, datumi su u calendar_dates.txt
  zip.file(
    'calendar.txt',
    [
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
      '"WD_SVC",0,0,0,0,0,0,0,20261201,20261231',
      '"WE_SVC",0,0,0,0,0,0,0,20261201,20261231',
    ].join('\n')
  );
  zip.file(
    'calendar_dates.txt',
    [
      'service_id,date,exception_type',
      '"WD_SVC",20261214,1', // ponedjeljak
      '"WD_SVC",20261215,1', // utorak
      '"WE_SVC",20261219,1', // subota
      '"WE_SVC",20261220,1', // nedjelja
    ].join('\n')
  );
  zip.file(
    'trips.txt',
    [
      'route_id,service_id,trip_id,direction_id',
      '268,"WD_SVC","T268_0",0',
      '268,"WD_SVC","T268_1",1',
      '122,"WE_SVC","T122_0",0',
    ].join('\n')
  );
  zip.file(
    'stop_times.txt',
    [
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
      '"T268_0","08:00:00","08:00:00","S1",1',
      '"T268_0","08:05:00","08:05:00","S2",2',
      '"T268_0","08:25:00","08:25:00","S3",3',
      '"T268_1","08:30:00","08:30:00","S3",1',
      '"T268_1","08:50:00","08:50:00","S2",2',
      '"T268_1","08:55:00","08:55:00","S1",3',
      '"T122_0","09:10:00","09:10:00","S1",1',
      '"T122_0","09:20:00","09:20:00","S2",2',
    ].join('\n')
  );

  const buf = await zip.generateAsync({ type: 'uint8array' });
  const ds = await parseGtfsZipBuffer(buf, { sourceName: 'zet-mini.zip' });
  assert.equal(ds.routes.length, 2);
  const r268 = ds.routes.find((r) => r.shortName === '268');
  const r122 = ds.routes.find((r) => r.shortName === '122');
  assert.ok(r268 && r122);
  assert.equal(r268.mode, 'bus');
  assert.equal(r268.stopPaths?.length, 2);

  const s1 = ds.stops.find((s) => s.name === 'Glavni kolodvor')!;
  const e268 = ds.edgesByFromStop[s1.id].find((e) => e.routeId === r268.id)!;
  const e122 = ds.edgesByFromStop[s1.id].find((e) => e.routeId === r122.id)!;
  assert.deepEqual(e268.departuresWd, [480]);
  assert.deepEqual(e268.departuresWe, []);
  assert.deepEqual(e122.departuresWd, []);
  assert.deepEqual(e122.departuresWe, [550]);

  const compact = serializeGtfsDataset(ds);
  const restored = deserializeGtfsDataset(compact, { isCustom: false });
  assert.equal(restored.stops.length, ds.stops.length);
  assert.equal(restored.routes.length, ds.routes.length);
  assert.deepEqual(restored.edgesByFromStop[s1.id].find((e) => e.routeId === r268.id)?.departuresWd, [480]);
  assert.equal(restored.edgeShapes, undefined);
  assert.equal(filterGtfsDatasetByModes(restored, ['tram']).routes.length, 0);
});

test('parseGtfsZipBuffer izdvaja shapes.txt u edgeShapes i čuva ih kroz kompaktni zapis, filtriranje i spajanje', async () => {
  const zip = new JSZip();
  zip.file(
    'stops.txt',
    [
      'stop_id,stop_name,stop_lat,stop_lon',
      '"S1","Trg",45.81300,15.97700',
      '"S2","Draškovićeva",45.81300,15.98400',
      '"S3","Kvaternikov",45.81600,15.99100',
    ].join('\n')
  );
  zip.file(
    'routes.txt',
    ['route_id,route_short_name,route_long_name,route_type', '11,"11","Trg - Kvatrić",0'].join('\n')
  );
  zip.file(
    'calendar.txt',
    ['service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date', 'W,1,1,1,1,1,1,1,20260101,20261231'].join('\n')
  );
  zip.file(
    'trips.txt',
    ['route_id,service_id,trip_id,direction_id,shape_id', '11,W,"T1",0,"SH_11"'].join('\n')
  );
  zip.file(
    'stop_times.txt',
    [
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence,shape_dist_traveled',
      '"T1","08:00:00","08:00:00","S1",1,',
      '"T1","08:03:00","08:03:00","S2",2,',
      '"T1","08:06:00","08:06:00","S3",3,',
    ].join('\n')
  );
  // Namjerno ispremiješan shape_pt_sequence i prazan shape_dist_traveled (kao u ZET GTFS-u), plus nekorišteni SH_UNUSED
  zip.file(
    'shapes.txt',
    [
      'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence,shape_dist_traveled',
      '"SH_11",45.81300,15.97700,1,',
      '"SH_11",45.81410,15.98050,2,', // izraziti zavoj prema sjeveru između S1 i S2
      '"SH_11",45.81300,15.98400,3,',
      '"SH_11",45.81600,15.99100,5,',
      '"SH_11",45.81240,15.98850,4,', // izraziti zavoj prema jugu između S2 i S3 (izvan redoslijeda)
      '"SH_UNUSED",45.80000,15.90000,1,',
      '"SH_UNUSED",45.80100,15.90100,2,',
    ].join('\n')
  );

  const buf = await zip.generateAsync({ type: 'uint8array' });
  const ds = await parseGtfsZipBuffer(buf, { sourceName: 'zet-shapes.zip' });
  const route = ds.routes[0];
  const s1 = ds.stops.find((s) => s.name === 'Trg')!;
  const s2 = ds.stops.find((s) => s.name === 'Draškovićeva')!;
  const s3 = ds.stops.find((s) => s.name === 'Kvaternikov')!;

  assert.ok(ds.edgeShapes, 'Očekivani edgeShapes iz shapes.txt');
  const slice12 = ds.edgeShapes[edgeShapeKey(route.id, s1.id, s2.id)];
  const slice23 = ds.edgeShapes[edgeShapeKey(route.id, s2.id, s3.id)];
  assert.ok(slice12 && slice12.length >= 3, 'Segment S1->S2 mora sadržavati međutočku zavoja');
  assert.ok(slice23 && slice23.length >= 3, 'Segment S2->S3 mora sadržavati međutočku zavoja');

  const compact = serializeGtfsDataset(ds);
  assert.ok(compact.shapes && compact.shapes.length === 2);
  const restored = deserializeGtfsDataset(compact, { isCustom: false });
  const expanded = expandStopSequenceWithShapes([s1.id, s2.id, s3.id], route.id, restored);
  assert.equal(expanded.fullyShaped, true);
  assert.ok(expanded.points.length >= 5);
  assert.ok(Math.abs(expanded.points[1].lat - 45.8141) < 0.0001);

  const filtered = filterGtfsDatasetByModes(restored, ['tram']);
  assert.ok(filtered.edgeShapes?.[edgeShapeKey(route.id, s1.id, s2.id)]);
  const merged = mergeGtfsDatasets(filtered, await parseGtfsZipBuffer(await createSampleGtfsZip('M'), { sourceName: 'm.zip' }));
  assert.ok(merged.edgeShapes?.[edgeShapeKey(route.id, s1.id, s2.id)]);
});
