import type { LatLng, NamedLocation, RoadEdge, RoadNode } from './types';

/** Zadano polazište: Trg bana Josipa Jelačića */
export const ZAGREB_CENTER: NamedLocation = {
  lat: 45.813,
  lng: 15.9772,
  label: 'Trg bana Josipa Jelačića',
  subtitle: 'Donji grad, Zagreb',
};

/** Okvir šireg područja Zagreba (za ograničenje pretrage i filtriranje GTFS-a) */
export const ZAGREB_BOUNDS = {
  minLat: 45.65,
  maxLat: 45.95,
  minLng: 15.72,
  maxLng: 16.28,
};

/** Fiksne prosječne brzine aktivnih modova prema specifikaciji */
export const WALK_SPEED_KMH = 4.5;
export const BIKE_SPEED_KMH = 15.0;

/** Faktor zaobilaženja urbane ulične mreže (odnos stvarnog puta i zračne linije) */
export const WALK_DETOUR_FACTOR = 1.2;
export const BIKE_DETOUR_FACTOR = 1.18;
export const LOCAL_CAR_DETOUR_FACTOR = 1.2;
export const LOCAL_CAR_SPEED_KMH = 26;

/** Ključna zagrebačka čvorišta za brzu lokalnu pretragu (bez čekanja vanjskog API-ja) */
export const ZAGREB_HUBS: NamedLocation[] = [
  ZAGREB_CENTER,
  { lat: 45.8045, lng: 15.9788, label: 'Zagreb Glavni kolodvor', subtitle: 'Trg kralja Tomislava 12' },
  { lat: 45.8031, lng: 15.9942, label: 'Autobusni kolodvor Zagreb', subtitle: 'Avenija Marina Držića 4' },
  { lat: 45.8139, lng: 15.9362, label: 'Črnomerec (okretište)', subtitle: 'Ilica, Črnomerec' },
  { lat: 45.8152, lng: 15.9968, label: 'Kvaternikov trg', subtitle: 'Maksimir / Donji grad' },
  { lat: 45.8185, lng: 16.0176, label: 'Park Maksimir', subtitle: 'Maksimirska cesta' },
  { lat: 45.8266, lng: 16.0439, label: 'Okretište Dubrava', subtitle: 'Avenija Dubrava' },
  { lat: 45.8294, lng: 16.0772, label: 'Dubec', subtitle: 'Gornja Dubrava' },
  { lat: 45.8267, lng: 16.1135, label: 'Sesvete (centar / kolodvor)', subtitle: 'Sesvete' },
  { lat: 45.7862, lng: 15.9532, label: 'Savski most', subtitle: 'Trešnjevka - jug' },
  { lat: 45.7982, lng: 15.9465, label: 'Ljubljanica (Remiza)', subtitle: 'Ozaljska ulica, Trešnjevka' },
  { lat: 45.7924, lng: 15.9016, label: 'Prečko', subtitle: 'Horvaćanska cesta' },
  { lat: 45.7834, lng: 15.9212, label: 'Jarun', subtitle: 'Aleja Matije Ljubeka' },
  { lat: 45.7717, lng: 15.9428, label: 'Arena Zagreb / Lanište', subtitle: 'Ulica Vice Vukova 8' },
  { lat: 45.7775, lng: 15.9788, label: 'Avenue Mall / Središće', subtitle: 'Avenija Dubrovnik 16' },
  { lat: 45.7795, lng: 15.9998, label: 'Zapruđe', subtitle: 'Novi Zagreb - istok' },
  { lat: 45.7644, lng: 15.9946, label: 'Dugave', subtitle: 'Novi Zagreb - istok' },
  { lat: 45.8008, lng: 15.9711, label: 'FER / Ulica grada Vukovara', subtitle: 'Unska ulica 3, Trnje' },
  { lat: 45.8245, lng: 16.0068, label: 'KBC Zagreb (Rebro)', subtitle: 'Kišpatićeva ulica 12' },
  { lat: 45.8087, lng: 15.9562, label: 'Zagreb Zapadni kolodvor', subtitle: 'Trg Francuske Republike' },
  { lat: 45.8065, lng: 15.8998, label: 'Špansko', subtitle: 'Trg Ivana Kukuljevića' },
  { lat: 45.8152, lng: 15.8842, label: 'Gajnice', subtitle: 'Aleja grada Bologne' },
  { lat: 45.8021, lng: 16.0085, label: 'Radnička cesta / Green Gold', subtitle: 'Peščenica - Žitnjak' },
  { lat: 45.7429, lng: 16.0688, label: 'Zračna luka Franjo Tuđman', subtitle: 'Velika Gorica' },
];

/** Pojednostavljena linija toka rijeke Save od zapada prema istoku (za provjeru prijelaza) */
const SAVA_POINTS: Array<{ lng: number; lat: number }> = [
  { lng: 15.72, lat: 45.814 },
  { lng: 15.835, lat: 45.809 },
  { lng: 15.862, lat: 45.792 },
  { lng: 15.902, lat: 45.774 },
  { lng: 15.932, lat: 45.777 },
  { lng: 15.954, lat: 45.785 },
  { lng: 15.978, lat: 45.789 },
  { lng: 16.002, lat: 45.787 },
  { lng: 16.038, lat: 45.781 },
  { lng: 16.075, lat: 45.773 },
  { lng: 16.14, lat: 45.762 },
  { lng: 16.28, lat: 45.748 },
];

/** Savski mostovi s dozvoljenim načinima prijelaza */
export interface BridgePoint extends LatLng {
  name: string;
  allowsWalkBike: boolean;
  allowsCar: boolean;
}

export const SAVA_BRIDGES: BridgePoint[] = [
  { name: 'Podsusedski most', lat: 45.8095, lng: 15.836, allowsWalkBike: true, allowsCar: true },
  { name: 'Jankomirski most', lat: 45.792, lng: 15.862, allowsWalkBike: false, allowsCar: true },
  { name: 'Jadranski most', lat: 45.7848, lng: 15.9518, allowsWalkBike: true, allowsCar: true },
  { name: 'Savski pješački most', lat: 45.7851, lng: 15.9542, allowsWalkBike: true, allowsCar: false },
  { name: 'Most slobode', lat: 45.789, lng: 15.9782, allowsWalkBike: true, allowsCar: true },
  { name: 'Most mladosti', lat: 45.7872, lng: 16.0022, allowsWalkBike: true, allowsCar: true },
  { name: 'Domovinski most', lat: 45.7735, lng: 16.0748, allowsWalkBike: true, allowsCar: true },
];

/** Haversine zračna udaljenost između dvije točke u kilometrima */
export function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371.0088;
  const toRad = Math.PI / 180;
  const dLat = (bLat - aLat) * toRad;
  const dLng = (bLng - aLng) * toRad;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(aLat * toRad) * Math.cos(bLat * toRad) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Procjenjuje geografsku širinu korita rijeke Save za zadanu dužinu */
export function getSavaLatAtLng(lng: number): number {
  if (lng <= SAVA_POINTS[0].lng) return SAVA_POINTS[0].lat;
  for (let i = 0; i < SAVA_POINTS.length - 1; i++) {
    const p1 = SAVA_POINTS[i];
    const p2 = SAVA_POINTS[i + 1];
    if (lng >= p1.lng && lng <= p2.lng) {
      const t = (lng - p1.lng) / (p2.lng - p1.lng);
      return p1.lat + t * (p2.lat - p1.lat);
    }
  }
  return SAVA_POINTS[SAVA_POINTS.length - 1].lat;
}

/** Vraća 1 ako je točka sjeverno od Save, -1 ako je južno */
export function getSavaSide(lat: number, lng: number): 1 | -1 {
  return lat >= getSavaLatAtLng(lng) ? 1 : -1;
}

/** Penalizacija nagiba Medvednice za točke sjeverno od podsljemenske zone */
export function getTerrainPenalty(aLat: number, bLat: number, mode: 'walk' | 'bike' | 'car'): number {
  const maxLat = Math.max(aLat, bLat);
  if (maxLat <= 45.852) return 1.0;
  const excess = Math.min(0.06, maxLat - 45.852);
  if (mode === 'bike') return 1 + excess * 18;
  if (mode === 'walk') return 1 + excess * 10;
  return 1 + excess * 9;
}

function findBestSavaBridge(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
  mode: 'walk' | 'bike' | 'car'
): { bridge: BridgePoint; totalKm: number } | null {
  let bestBridge: BridgePoint | null = null;
  let best = Infinity;
  for (const bridge of SAVA_BRIDGES) {
    if (mode === 'car' && !bridge.allowsCar) continue;
    if (mode !== 'car' && !bridge.allowsWalkBike) continue;
    const d =
      haversineKm(aLat, aLng, bridge.lat, bridge.lng) +
      haversineKm(bridge.lat, bridge.lng, bLat, bLng);
    if (d < best) {
      best = d;
      bestBridge = bridge;
    }
  }
  return bestBridge ? { bridge: bestBridge, totalKm: best } : null;
}

/**
 * Vraća geometriju površinske dionice (pješačenje, bicikl/Bajs ili lokalna vožnja autom),
 * usmjeravajući prijelaz rijeke Save preko najbližeg dopuštenog mosta.
 */
export function computeSurfacePath(
  from: LatLng,
  to: LatLng,
  mode: 'walk' | 'bike' | 'car'
): LatLng[] {
  const start = { lat: from.lat, lng: from.lng };
  const end = { lat: to.lat, lng: to.lng };
  if (getSavaSide(start.lat, start.lng) === getSavaSide(end.lat, end.lng)) {
    return [start, end];
  }
  const found = findBestSavaBridge(start.lat, start.lng, end.lat, end.lng, mode);
  if (!found) return [start, end];
  const mid = { lat: found.bridge.lat, lng: found.bridge.lng };
  const pts: LatLng[] = [start];
  if (haversineKm(start.lat, start.lng, mid.lat, mid.lng) > 0.015) pts.push(mid);
  if (haversineKm(pts[pts.length - 1].lat, pts[pts.length - 1].lng, end.lat, end.lng) > 0.015) {
    pts.push(end);
  }
  return pts.length >= 2 ? pts : [start, end];
}

/**
 * Računa modelirani prijeđeni put po površinskoj mreži u km (bez nagibne penalizacije),
 * uzimajući u obzir faktor zaobilaženja urbane mreže i prijelaz Save preko najbližeg dopuštenog mosta.
 */
export function computeSurfaceTravelDistanceKm(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
  mode: 'walk' | 'bike' | 'car'
): number {
  const detour = mode === 'walk' ? WALK_DETOUR_FACTOR : mode === 'bike' ? BIKE_DETOUR_FACTOR : LOCAL_CAR_DETOUR_FACTOR;
  const sideA = getSavaSide(aLat, aLng);
  const sideB = getSavaSide(bLat, bLng);

  const rawKm =
    sideA === sideB
      ? haversineKm(aLat, aLng, bLat, bLng)
      : findBestSavaBridge(aLat, aLng, bLat, bLng, mode)?.totalKm ?? Infinity;

  return rawKm * detour;
}

/**
 * Računa efektivnu udaljenost po mreži u km (za izračun trajanja) uzimajući u obzir:
 * - faktor zaobilaženja urbane mreže
 * - obvezan prijelaz rijeke Save preko najbližeg dopuštenog mosta
 * - nagib Medvednice na sjeveru grada
 */
export function computeNetworkDistanceKm(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
  mode: 'walk' | 'bike' | 'car'
): number {
  return computeSurfaceTravelDistanceKm(aLat, aLng, bLat, bLng, mode) * getTerrainPenalty(aLat, bLat, mode);
}

/** Čvorovi glavne cestovne mreže Zagreba za pametni fallback model osobnih vozila */
export const ZAGREB_ROAD_NODES: RoadNode[] = [
  { id: 'trg', name: 'Centar / Zeleni val', lat: 45.8105, lng: 15.977 },
  { id: 'hnk', name: 'Trg RH / HNK', lat: 45.8094, lng: 15.9698 },
  { id: 'gk', name: 'Glavni kolodvor', lat: 45.8056, lng: 15.979 },
  { id: 'branimir', name: 'Branimirova - Držićeva', lat: 45.8068, lng: 15.9935 },
  { id: 'kvatric', name: 'Kvaternikov trg', lat: 45.8148, lng: 15.9968 },
  { id: 'britanac', name: 'Britanski trg', lat: 45.8132, lng: 15.9652 },
  { id: 'zapadni', name: 'Trg Francuske Rep.', lat: 45.8118, lng: 15.9555 },
  { id: 'crnomerec', name: 'Črnomerec', lat: 45.8139, lng: 15.9362 },
  { id: 'selska_ilica', name: 'Selska - Ilica', lat: 45.8136, lng: 15.9435 },
  { id: 'vrapce', name: 'Vrapče', lat: 45.8142, lng: 15.9022 },
  { id: 'gajnice', name: 'Gajnice', lat: 45.8152, lng: 15.8842 },
  { id: 'podsused', name: 'Podsused', lat: 45.814, lng: 15.8405 },
  { id: 'zapresic', name: 'Zaprešić (čvor)', lat: 45.8495, lng: 15.808 },
  { id: 'jankomir_cvor', name: 'Čvor Jankomir (A2/A3)', lat: 45.7965, lng: 15.846 },
  { id: 'jankomir_most', name: 'Jankomirski most', lat: 45.792, lng: 15.862 },
  { id: 'ljub_skorpik', name: 'Ljubljanska - Škorpikova', lat: 45.8012, lng: 15.8755 },
  { id: 'spanska_zag', name: 'Zagrebačka av. - Špansko', lat: 45.7975, lng: 15.9015 },
  { id: 'zag_cesta', name: 'Zagrebačka av. - Zagrebačka c.', lat: 45.7962, lng: 15.9218 },
  { id: 'selska_zag', name: 'Selska - Zagrebačka av.', lat: 45.7955, lng: 15.947 },
  { id: 'selska_oz', name: 'Selska - Ozaljska', lat: 45.8018, lng: 15.9455 },
  { id: 'remiza', name: 'Ljubljanica / Remiza', lat: 45.7982, lng: 15.9465 },
  { id: 'savska_vuk', name: 'Savska - Vukovarska', lat: 45.8005, lng: 15.9638 },
  { id: 'savska_slav', name: 'Savska - Slavonska', lat: 45.7945, lng: 15.9598 },
  { id: 'jadranski', name: 'Jadranski most', lat: 45.7848, lng: 15.9518 },
  { id: 'rotor', name: 'Rotor Remetinec', lat: 45.777, lng: 15.9522 },
  { id: 'arena', name: 'Lanište / Arena', lat: 45.7712, lng: 15.9422 },
  { id: 'lucko', name: 'Čvor Lučko (A1/A3)', lat: 45.758, lng: 15.888 },
  { id: 'precko', name: 'Prečko (Horvaćanska)', lat: 45.7918, lng: 15.9025 },
  { id: 'jarun', name: 'Jarun (Horvaćanska)', lat: 45.7885, lng: 15.9245 },
  { id: 'horv_selska', name: 'Horvaćanska - Selska', lat: 45.7875, lng: 15.949 },
  { id: 'vuk_mir', name: 'Vukovarska - Miramarska', lat: 45.8004, lng: 15.9735 },
  { id: 'vuk_hbr', name: 'Vukovarska - Hrv. bratske zaj.', lat: 45.8002, lng: 15.9802 },
  { id: 'vuk_drz', name: 'Vukovarska - Držićeva', lat: 45.8008, lng: 15.9942 },
  { id: 'vuk_hein', name: 'Vukovarska - Heinzelova', lat: 45.8012, lng: 16.0052 },
  { id: 'vuk_svet', name: 'Vukovarska - Donje Svetice', lat: 45.8018, lng: 16.0178 },
  { id: 'vuk_zit', name: 'Vukovarska - Žitnjak', lat: 45.8022, lng: 16.046 },
  { id: 'slav_hbr', name: 'Slavonska - Holjevca', lat: 45.7938, lng: 15.9795 },
  { id: 'slav_drz', name: 'Slavonska - Držićeva (petlja)', lat: 45.7942, lng: 15.9968 },
  { id: 'slav_hein', name: 'Slavonska - Heinzelova', lat: 45.7955, lng: 16.0112 },
  { id: 'slav_cavi', name: 'Slavonska - Čavićeva', lat: 45.7968, lng: 16.0485 },
  { id: 'slav_ljud', name: 'Slavonska - Ljudevita Posavskog', lat: 45.8015, lng: 16.098 },
  { id: 'ivan_reka', name: 'Čvor Ivanja Reka (A3/A4)', lat: 45.792, lng: 16.143 },
  { id: 'most_slobode', name: 'Most slobode', lat: 45.789, lng: 15.9782 },
  { id: 'ave_mall', name: 'Av. Dubrovnik - Holjevca', lat: 45.7778, lng: 15.9788 },
  { id: 'dubr_svet', name: 'Av. Dubrovnik - SR Njemačke', lat: 45.7778, lng: 15.9875 },
  { id: 'zaprude', name: 'Zapruđe (rotor)', lat: 45.7795, lng: 16.0018 },
  { id: 'most_mladosti', name: 'Most mladosti', lat: 45.7872, lng: 16.0022 },
  { id: 'dugave', name: 'Dugave / Sarajevska', lat: 45.7642, lng: 15.996 },
  { id: 'slobostina', name: 'Sloboština', lat: 45.7635, lng: 15.9845 },
  { id: 'buzin', name: 'Čvor Buzin (A3)', lat: 45.747, lng: 15.985 },
  { id: 'jaku_cvor', name: 'Čvor Jakuševec (A3/A11)', lat: 45.7515, lng: 16.028 },
  { id: 'kosnica', name: 'Čvor Kosnica (A3)', lat: 45.759, lng: 16.086 },
  { id: 'domovinski', name: 'Domovinski most', lat: 45.7735, lng: 16.0748 },
  { id: 'radnicka_dom', name: 'Radnička - Petruševec', lat: 45.7855, lng: 16.0595 },
  { id: 'vg_aerodrom', name: 'Velika Gorica / Zračna luka', lat: 45.736, lng: 16.068 },
  { id: 'maksimir', name: 'Maksimir / Svetice', lat: 45.8178, lng: 16.0125 },
  { id: 'rebro', name: 'KBC Rebro / Bukovačka', lat: 45.8252, lng: 16.0085 },
  { id: 'dubrava', name: 'Dubrava (rotor / okretište)', lat: 45.8266, lng: 16.0439 },
  { id: 'suska', name: 'Av. Gojka Šuška - Dubrava', lat: 45.827, lng: 16.0525 },
  { id: 'dubec', name: 'Dubec', lat: 45.8294, lng: 16.0772 },
  { id: 'sesvete', name: 'Sesvete', lat: 45.8267, lng: 16.1135 },
  { id: 'kraljevec', name: 'Sesvetski Kraljevec', lat: 45.8185, lng: 16.165 },
  { id: 'branimir_dub', name: 'Branimirova - Mandlova', lat: 45.8192, lng: 16.0398 },
  { id: 'branimir_ses', name: 'Branimirova - Zagrebačka (Sesvete)', lat: 45.8225, lng: 16.086 },
  { id: 'kaptol', name: 'Medveščak / Gupčeva zvijezda', lat: 45.8242, lng: 15.9788 },
  { id: 'mihaljevac', name: 'Mihaljevac', lat: 45.8398, lng: 15.9772 },
  { id: 'sestine', name: 'Šestine', lat: 45.8475, lng: 15.9505 },
  { id: 'gracani', name: 'Gračani', lat: 45.8535, lng: 15.9845 },
];

export const ZAGREB_ROAD_NODES_BY_ID: Record<string, RoadNode> = Object.fromEntries(
  ZAGREB_ROAD_NODES.map((n) => [n.id, n])
);

const RAW_ROAD_EDGES: RoadEdge[] = [
  // Centar i Zeleni val
  { from: 'trg', to: 'hnk', roadClass: 'centar', baseSpeedKmh: 28, delayMin: 0.6 },
  { from: 'trg', to: 'gk', roadClass: 'centar', baseSpeedKmh: 28, delayMin: 0.6 },
  { from: 'trg', to: 'kvatric', roadClass: 'glavna', baseSpeedKmh: 36, delayMin: 0.7 },
  { from: 'trg', to: 'kaptol', roadClass: 'glavna', baseSpeedKmh: 35, delayMin: 0.6 },
  { from: 'hnk', to: 'britanac', roadClass: 'centar', baseSpeedKmh: 28, delayMin: 0.6 },
  { from: 'hnk', to: 'savska_vuk', roadClass: 'glavna', baseSpeedKmh: 38, delayMin: 0.6 },
  { from: 'gk', to: 'branimir', roadClass: 'glavna', baseSpeedKmh: 40, delayMin: 0.6 },
  { from: 'gk', to: 'vuk_mir', roadClass: 'glavna', baseSpeedKmh: 38, delayMin: 0.5 },
  { from: 'gk', to: 'vuk_hbr', roadClass: 'glavna', baseSpeedKmh: 40, delayMin: 0.5 },
  // Ilica i Aleja Bologne (zapad)
  { from: 'britanac', to: 'zapadni', roadClass: 'glavna', baseSpeedKmh: 38, delayMin: 0.5 },
  { from: 'zapadni', to: 'selska_ilica', roadClass: 'glavna', baseSpeedKmh: 40, delayMin: 0.5 },
  { from: 'selska_ilica', to: 'crnomerec', roadClass: 'glavna', baseSpeedKmh: 38, delayMin: 0.6 },
  { from: 'crnomerec', to: 'vrapce', roadClass: 'avenija', baseSpeedKmh: 55, delayMin: 0.6 },
  { from: 'vrapce', to: 'gajnice', roadClass: 'avenija', baseSpeedKmh: 60, delayMin: 0.4 },
  { from: 'gajnice', to: 'podsused', roadClass: 'avenija', baseSpeedKmh: 62, delayMin: 0.4 },
  { from: 'podsused', to: 'zapresic', roadClass: 'avenija', baseSpeedKmh: 68, delayMin: 0.3 },
  // Ljubljanska / Zagrebačka / Slavonska avenija (glavna os zapad-istok)
  { from: 'podsused', to: 'jankomir_cvor', roadClass: 'most', baseSpeedKmh: 58, delayMin: 0.7 },
  { from: 'jankomir_cvor', to: 'ljub_skorpik', roadClass: 'avenija', baseSpeedKmh: 68, delayMin: 0.4 },
  { from: 'ljub_skorpik', to: 'spanska_zag', roadClass: 'avenija', baseSpeedKmh: 68, delayMin: 0.4 },
  { from: 'gajnice', to: 'ljub_skorpik', roadClass: 'glavna', baseSpeedKmh: 45, delayMin: 0.5 },
  { from: 'vrapce', to: 'spanska_zag', roadClass: 'glavna', baseSpeedKmh: 42, delayMin: 0.5 },
  { from: 'spanska_zag', to: 'zag_cesta', roadClass: 'avenija', baseSpeedKmh: 68, delayMin: 0.4 },
  { from: 'crnomerec', to: 'zag_cesta', roadClass: 'glavna', baseSpeedKmh: 42, delayMin: 0.5 },
  { from: 'zag_cesta', to: 'selska_zag', roadClass: 'avenija', baseSpeedKmh: 66, delayMin: 0.5 },
  { from: 'selska_zag', to: 'savska_slav', roadClass: 'avenija', baseSpeedKmh: 64, delayMin: 0.5 },
  { from: 'savska_slav', to: 'slav_hbr', roadClass: 'avenija', baseSpeedKmh: 68, delayMin: 0.4 },
  { from: 'slav_hbr', to: 'slav_drz', roadClass: 'avenija', baseSpeedKmh: 66, delayMin: 0.5 },
  { from: 'slav_drz', to: 'slav_hein', roadClass: 'avenija', baseSpeedKmh: 68, delayMin: 0.4 },
  { from: 'slav_hein', to: 'slav_cavi', roadClass: 'avenija', baseSpeedKmh: 72, delayMin: 0.4 },
  { from: 'slav_cavi', to: 'slav_ljud', roadClass: 'avenija', baseSpeedKmh: 74, delayMin: 0.4 },
  { from: 'slav_ljud', to: 'ivan_reka', roadClass: 'avenija', baseSpeedKmh: 76, delayMin: 0.3 },
  // Selska, Savska, Horvaćanska
  { from: 'selska_ilica', to: 'selska_oz', roadClass: 'glavna', baseSpeedKmh: 40, delayMin: 0.6 },
  { from: 'selska_oz', to: 'remiza', roadClass: 'glavna', baseSpeedKmh: 36, delayMin: 0.4 },
  { from: 'selska_oz', to: 'selska_zag', roadClass: 'glavna', baseSpeedKmh: 42, delayMin: 0.5 },
  { from: 'selska_zag', to: 'horv_selska', roadClass: 'glavna', baseSpeedKmh: 42, delayMin: 0.5 },
  { from: 'horv_selska', to: 'jadranski', roadClass: 'glavna', baseSpeedKmh: 42, delayMin: 0.5 },
  { from: 'savska_vuk', to: 'savska_slav', roadClass: 'glavna', baseSpeedKmh: 38, delayMin: 0.6 },
  { from: 'savska_slav', to: 'jadranski', roadClass: 'glavna', baseSpeedKmh: 42, delayMin: 0.5 },
  { from: 'precko', to: 'spanska_zag', roadClass: 'glavna', baseSpeedKmh: 40, delayMin: 0.5 },
  { from: 'precko', to: 'jarun', roadClass: 'avenija', baseSpeedKmh: 50, delayMin: 0.5 },
  { from: 'jarun', to: 'horv_selska', roadClass: 'avenija', baseSpeedKmh: 50, delayMin: 0.5 },
  { from: 'remiza', to: 'savska_vuk', roadClass: 'glavna', baseSpeedKmh: 38, delayMin: 0.6 },
  // Vukovarska
  { from: 'savska_vuk', to: 'vuk_mir', roadClass: 'glavna', baseSpeedKmh: 44, delayMin: 0.5 },
  { from: 'vuk_mir', to: 'vuk_hbr', roadClass: 'glavna', baseSpeedKmh: 44, delayMin: 0.5 },
  { from: 'vuk_hbr', to: 'vuk_drz', roadClass: 'glavna', baseSpeedKmh: 44, delayMin: 0.5 },
  { from: 'vuk_drz', to: 'vuk_hein', roadClass: 'glavna', baseSpeedKmh: 46, delayMin: 0.5 },
  { from: 'vuk_hein', to: 'vuk_svet', roadClass: 'glavna', baseSpeedKmh: 48, delayMin: 0.4 },
  { from: 'vuk_svet', to: 'vuk_zit', roadClass: 'glavna', baseSpeedKmh: 52, delayMin: 0.4 },
  { from: 'vuk_zit', to: 'slav_cavi', roadClass: 'glavna', baseSpeedKmh: 50, delayMin: 0.4 },
  // Sjever-jug transverzale i savski mostovi
  { from: 'kvatric', to: 'branimir', roadClass: 'glavna', baseSpeedKmh: 40, delayMin: 0.5 },
  { from: 'kvatric', to: 'vuk_hein', roadClass: 'avenija', baseSpeedKmh: 52, delayMin: 0.5 },
  { from: 'branimir', to: 'vuk_drz', roadClass: 'avenija', baseSpeedKmh: 50, delayMin: 0.5 },
  { from: 'vuk_drz', to: 'slav_drz', roadClass: 'avenija', baseSpeedKmh: 50, delayMin: 0.5 },
  { from: 'vuk_hein', to: 'slav_hein', roadClass: 'avenija', baseSpeedKmh: 54, delayMin: 0.4 },
  { from: 'vuk_hbr', to: 'slav_hbr', roadClass: 'avenija', baseSpeedKmh: 52, delayMin: 0.4 },
  { from: 'jadranski', to: 'rotor', roadClass: 'most', baseSpeedKmh: 48, delayMin: 0.9 },
  { from: 'slav_hbr', to: 'most_slobode', roadClass: 'most', baseSpeedKmh: 50, delayMin: 0.8 },
  { from: 'most_slobode', to: 'ave_mall', roadClass: 'avenija', baseSpeedKmh: 58, delayMin: 0.4 },
  { from: 'slav_drz', to: 'most_mladosti', roadClass: 'most', baseSpeedKmh: 50, delayMin: 0.9 },
  { from: 'most_mladosti', to: 'zaprude', roadClass: 'avenija', baseSpeedKmh: 56, delayMin: 0.5 },
  // Novi Zagreb i Velika Gorica
  { from: 'rotor', to: 'arena', roadClass: 'avenija', baseSpeedKmh: 56, delayMin: 0.4 },
  { from: 'arena', to: 'lucko', roadClass: 'avenija', baseSpeedKmh: 72, delayMin: 0.3 },
  { from: 'rotor', to: 'ave_mall', roadClass: 'avenija', baseSpeedKmh: 62, delayMin: 0.5 },
  { from: 'ave_mall', to: 'dubr_svet', roadClass: 'avenija', baseSpeedKmh: 60, delayMin: 0.4 },
  { from: 'dubr_svet', to: 'zaprude', roadClass: 'avenija', baseSpeedKmh: 60, delayMin: 0.4 },
  { from: 'ave_mall', to: 'buzin', roadClass: 'avenija', baseSpeedKmh: 66, delayMin: 0.5 },
  { from: 'dubr_svet', to: 'slobostina', roadClass: 'glavna', baseSpeedKmh: 48, delayMin: 0.4 },
  { from: 'slobostina', to: 'dugave', roadClass: 'glavna', baseSpeedKmh: 46, delayMin: 0.4 },
  { from: 'zaprude', to: 'dugave', roadClass: 'avenija', baseSpeedKmh: 56, delayMin: 0.4 },
  { from: 'dugave', to: 'jaku_cvor', roadClass: 'avenija', baseSpeedKmh: 68, delayMin: 0.4 },
  { from: 'slav_hein', to: 'radnicka_dom', roadClass: 'avenija', baseSpeedKmh: 64, delayMin: 0.4 },
  { from: 'radnicka_dom', to: 'domovinski', roadClass: 'most', baseSpeedKmh: 68, delayMin: 0.4 },
  { from: 'domovinski', to: 'kosnica', roadClass: 'avenija', baseSpeedKmh: 72, delayMin: 0.3 },
  { from: 'kosnica', to: 'vg_aerodrom', roadClass: 'avenija', baseSpeedKmh: 76, delayMin: 0.3 },
  { from: 'buzin', to: 'vg_aerodrom', roadClass: 'avenija', baseSpeedKmh: 72, delayMin: 0.4 },
  // Zagrebačka obilaznica (A3) i A2/A4
  { from: 'zapresic', to: 'jankomir_cvor', roadClass: 'autocesta', baseSpeedKmh: 105, delayMin: 0.2 },
  { from: 'jankomir_cvor', to: 'jankomir_most', roadClass: 'autocesta', baseSpeedKmh: 95, delayMin: 0.4 },
  { from: 'jankomir_most', to: 'lucko', roadClass: 'autocesta', baseSpeedKmh: 105, delayMin: 0.3 },
  { from: 'lucko', to: 'buzin', roadClass: 'autocesta', baseSpeedKmh: 105, delayMin: 0.2 },
  { from: 'buzin', to: 'jaku_cvor', roadClass: 'autocesta', baseSpeedKmh: 105, delayMin: 0.2 },
  { from: 'jaku_cvor', to: 'kosnica', roadClass: 'autocesta', baseSpeedKmh: 105, delayMin: 0.2 },
  { from: 'kosnica', to: 'ivan_reka', roadClass: 'autocesta', baseSpeedKmh: 105, delayMin: 0.2 },
  { from: 'ivan_reka', to: 'kraljevec', roadClass: 'avenija', baseSpeedKmh: 72, delayMin: 0.4 },
  // Istok: Maksimirska, Branimirova, Dubrava, Sesvete
  { from: 'kvatric', to: 'maksimir', roadClass: 'glavna', baseSpeedKmh: 42, delayMin: 0.5 },
  { from: 'kvatric', to: 'rebro', roadClass: 'glavna', baseSpeedKmh: 40, delayMin: 0.5 },
  { from: 'maksimir', to: 'rebro', roadClass: 'glavna', baseSpeedKmh: 42, delayMin: 0.4 },
  { from: 'maksimir', to: 'vuk_svet', roadClass: 'glavna', baseSpeedKmh: 46, delayMin: 0.4 },
  { from: 'maksimir', to: 'dubrava', roadClass: 'glavna', baseSpeedKmh: 46, delayMin: 0.5 },
  { from: 'branimir', to: 'branimir_dub', roadClass: 'avenija', baseSpeedKmh: 62, delayMin: 0.5 },
  { from: 'branimir_dub', to: 'dubrava', roadClass: 'glavna', baseSpeedKmh: 46, delayMin: 0.4 },
  { from: 'branimir_dub', to: 'branimir_ses', roadClass: 'avenija', baseSpeedKmh: 62, delayMin: 0.4 },
  { from: 'dubrava', to: 'suska', roadClass: 'glavna', baseSpeedKmh: 44, delayMin: 0.4 },
  { from: 'suska', to: 'dubec', roadClass: 'glavna', baseSpeedKmh: 48, delayMin: 0.5 },
  { from: 'dubec', to: 'branimir_ses', roadClass: 'glavna', baseSpeedKmh: 46, delayMin: 0.4 },
  { from: 'dubec', to: 'sesvete', roadClass: 'glavna', baseSpeedKmh: 50, delayMin: 0.5 },
  { from: 'branimir_ses', to: 'sesvete', roadClass: 'avenija', baseSpeedKmh: 58, delayMin: 0.4 },
  { from: 'sesvete', to: 'kraljevec', roadClass: 'glavna', baseSpeedKmh: 54, delayMin: 0.4 },
  { from: 'sesvete', to: 'slav_ljud', roadClass: 'avenija', baseSpeedKmh: 58, delayMin: 0.4 },
  // Podsljeme (sjever)
  { from: 'kaptol', to: 'mihaljevac', roadClass: 'glavna', baseSpeedKmh: 42, delayMin: 0.5 },
  { from: 'mihaljevac', to: 'gracani', roadClass: 'glavna', baseSpeedKmh: 42, delayMin: 0.4 },
  { from: 'mihaljevac', to: 'sestine', roadClass: 'sabirna', baseSpeedKmh: 36, delayMin: 0.5 },
  { from: 'britanac', to: 'sestine', roadClass: 'sabirna', baseSpeedKmh: 34, delayMin: 0.6 },
  { from: 'gracani', to: 'suska', roadClass: 'sabirna', baseSpeedKmh: 38, delayMin: 0.5 },
];

export interface IndexedRoadNeighbor {
  to: string;
  distKm: number;
  baseSpeedKmh: number;
  delayMin: number;
  roadClass: RoadEdge['roadClass'];
}

/** Dvosmjerni graf susjedstva za brzu Dijkstrinu pretragu cestovne mreže */
export const ZAGREB_ROAD_ADJ: Record<string, IndexedRoadNeighbor[]> = (() => {
  const adj: Record<string, IndexedRoadNeighbor[]> = {};
  for (const node of ZAGREB_ROAD_NODES) {
    adj[node.id] = [];
  }
  for (const edge of RAW_ROAD_EDGES) {
    const a = ZAGREB_ROAD_NODES_BY_ID[edge.from];
    const b = ZAGREB_ROAD_NODES_BY_ID[edge.to];
    if (!a || !b) continue;
    const distKm = haversineKm(a.lat, a.lng, b.lat, b.lng) * 1.12;
    const delayMin = edge.delayMin ?? 0.3;
    adj[edge.from].push({ to: edge.to, distKm, baseSpeedKmh: edge.baseSpeedKmh, delayMin, roadClass: edge.roadClass });
    adj[edge.to].push({ to: edge.from, distKm, baseSpeedKmh: edge.baseSpeedKmh, delayMin, roadClass: edge.roadClass });
  }
  return adj;
})();
