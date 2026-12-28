import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';

/** Ugrađeni načini javnog prijevoza temeljeni na GTFS podacima */
export type BuiltinTransitMode = 'tram' | 'bus' | 'rail';

/** Vlastiti dodani GTFS sustav prijevoza (npr. metro, BRT) */
export type CustomTransitMode = `custom:${string}`;

/** Svi načini javnog prijevoza temeljeni na GTFS podacima (ugrađeni + vlastiti) */
export type TransitMode = BuiltinTransitMode | CustomTransitMode;

/** Svi podržani načini prijevoza */
export type TransportMode = 'walk' | 'bike' | 'bajs' | 'car' | TransitMode;

/** Mod pojedinačne dionice u javnom / dijeljenom prijevozu (za boje i raspodjelu) */
export type SharedTransitMode = TransitMode | 'bajs';

/** Metapodaci vlastitog GTFS sustava spremljenog na poslužitelju */
export interface CustomGtfsSystemMeta {
  id: string;
  name: string;
  color: string;
  sourceType: 'zip' | 'url' | 'none';
  sourceUrl?: string;
  fileName?: string;
  hasData: boolean;
  stopCount: number;
  routeCount: number;
  sizeBytes: number;
  updatedAt?: string;
}

/** Status konfiguracije službenog GTFS izvora (ZET / HŽPP) */
export interface GtfsSourceStatus {
  key: 'zet' | 'hzpp';
  label: string;
  defaultUrl: string;
  customUrl?: string;
  activeUrl: string;
  isCustomUrl: boolean;
  stopCount?: number;
  routeCount?: number;
  updatedAt?: string;
}

/** Korisničke postavke brzina i funkcije troška za odabir najkraćeg putovanja */
export interface TravelSettings {
  /** Brzina pješačenja (km/h), zadano 4,5, raspon 3,0–7,0 */
  walkSpeedKmh: number;
  /** Brzina vožnje bicikla / Bajsa (km/h), zadano 15,0, raspon 10,0–20,0 */
  bikeSpeedKmh: number;
  /** Težina udaljenosti u funkciji troška (min/km), zadano 0,5, raspon 0,0–5,0 */
  distanceWeightMinPerKm: number;
}

/** Status konfiguracije GBFS izvora (BAJS Zagreb) */
export interface GbfsSourceStatus {
  defaultUrl: string;
  customUrl?: string;
  activeUrl: string;
  isCustomUrl: boolean;
  stationCount?: number;
  updatedAt?: string;
}

/** Cjelovite postavke GTFS/GBFS izvora i parametara kretanja s poslužitelja */
export interface GtfsSettingsPayload {
  sources: {
    zet: GtfsSourceStatus;
    hzpp: GtfsSourceStatus;
  };
  gbfs?: GbfsSourceStatus;
  travelSettings?: TravelSettings;
  customSystems: CustomGtfsSystemMeta[];
}

/** Režim dana: WD = radni dan, WE = vikend / blagdan */
export type DayRegime = 'WD' | 'WE';

/** Odabir kartografske podloge */
export type BasemapStyle = 'light' | 'dark' | 'google';

/** Način prikaza prostorne dostupnosti */
export type VisualizationStyle = 'hex' | 'isobands';

/** Geografska koordinata (WGS84) */
export interface LatLng {
  lat: number;
  lng: number;
}

/** Točka interesa / polazište s nazivom */
export interface NamedLocation extends LatLng {
  label: string;
  subtitle?: string;
}

/** Kategorija prometnice za simulaciju brzine osobnog vozila */
export type RoadClass = 'autocesta' | 'avenija' | 'glavna' | 'centar' | 'most' | 'sabirna';

/** Čvor u modelu cestovne mreže Zagreba */
export interface RoadNode {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

/** Segment (brid) u modelu cestovne mreže Zagreba */
export interface RoadEdge {
  from: string;
  to: string;
  roadClass: RoadClass;
  /** Osnovna brzina slobodnog toka u km/h */
  baseSpeedKmh: number;
  /** Dodatno fiksno kašnjenje na semaforima / mostu u minutama */
  delayMin?: number;
}

/** Stajalište iz GTFS skupa podataka */
export interface GtfsStop {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

/** Linija iz GTFS skupa podataka */
export interface GtfsRoute {
  id: string;
  shortName: string;
  longName: string;
  mode: TransitMode;
  color?: string;
  /** Slijed ID-eva stajališta za iscrtavanje koridora na karti (najduži smjer) */
  stopIds: string[];
  /** Dodatni smjerovi / ogranci linije (do 3 najduža uzorka) za potpuniji prikaz na karti */
  stopPaths?: string[][];
}

/** Usmjereni segment između dva uzastopna stajališta na određenoj liniji */
export interface GtfsEdge {
  fromStopId: string;
  toStopId: string;
  routeId: string;
  mode: TransitMode;
  /** Prosječno vrijeme vožnje na dionici u minutama */
  runTimeMin: number;
  /** Sortirani polasci (minute od ponoći) za radni dan (WD) — koristi se za učitani GTFS */
  departuresWd?: number[];
  /** Sortirani polasci (minute od ponoći) za vikend (WE) — koristi se za učitani GTFS */
  departuresWe?: number[];
  /** Interval slijeđenja (headway) u vršnom satu (min) — za ugrađeni sintetički GTFS */
  headwayPeakMin?: number;
  /** Interval slijeđenja izvan vršnog sata (min) */
  headwayOffPeakMin?: number;
  /** Interval slijeđenja vikendom (min) */
  headwayWeekendMin?: number;
  /** Radi li linija u noćnom režimu (23:30–04:30) */
  isNight?: boolean;
}

/** Pješačko presjedanje između obližnjih stajališta */
export interface TransferEdge {
  toStopId: string;
  walkTimeMin: number;
}

/** Kompletan indeksirani GTFS skup podataka */
export interface GtfsDataset {
  sourceLabel: string;
  isCustom: boolean;
  loadedSources: string[];
  stops: GtfsStop[];
  stopsById: Record<string, GtfsStop>;
  routes: GtfsRoute[];
  routesById: Record<string, GtfsRoute>;
  edgesByFromStop: Record<string, GtfsEdge[]>;
  transfersByStop: Record<string, TransferEdge[]>;
  /** Pojednostavljene geometrije između uzastopnih stajališta (ključ: `${routeId}|${fromStopId}|${toStopId}`) */
  edgeShapes?: Record<string, LatLng[]>;
}

/** Stanica sustava javnih bicikala (GBFS station_information + station_status) */
export interface BajsStation {
  id: string;
  shortName?: string;
  name: string;
  lat: number;
  lng: number;
  capacity: number;
  numBikesAvailable: number;
  numDocksAvailable: number;
  isInstalled: boolean;
  isRenting: boolean;
  isReturning: boolean;
  isVirtual: boolean;
  lastReported?: number;
}

/** Normalizirani operativni presjek sustava BAJS Zagreb iz GBFS v2 feeda */
export interface BajsDataset {
  systemId: string;
  name: string;
  operator: string;
  url?: string;
  licenseId?: string;
  /** UNIX timestamp (sekunde) iz GBFS feeda */
  lastUpdated: number;
  /** Preporučeni TTL u sekundama */
  ttl: number;
  /** Vrijeme dohvata na poslužitelju (ms) */
  fetchedAt: number;
  stations: BajsStation[];
  stale?: boolean;
}

/** Dionica putovanja javnim biciklom (Bajs) s pješačenjem do i od stanica */
export interface BajsLeg {
  walkToPickupMin: number;
  walkToPickupKm?: number;
  pickupStationId: string;
  pickupStationName: string;
  pickupBikesAvailable: number;
  unlockMin: number;
  rideMin: number;
  rideKm?: number;
  dockMin: number;
  dropoffStationId: string;
  dropoffStationName: string;
  dropoffDocksAvailable: number;
  walkFromDropoffMin: number;
  walkFromDropoffKm?: number;
  /** Ukupno trajanje dionice = hod do stanice + preuzimanje + vožnja + vraćanje + hod od stanice */
  totalMin: number;
  /** Ukupan prijeđeni put (km) = hod do stanice + vožnja Bajsom + hod od stanice */
  totalDistanceKm?: number;
}

/** Najbrži dolazak do pojedine odredišne Bajs stanice (samostalna vožnja Bajsom) */
export interface BajsDropoffReach {
  station: BajsStation;
  /** Vrijeme do zaključavanja bicikla na odredišnoj stanici */
  arrivalMin: number;
  /** Prijeđeni put (km) od polazišta do odredišne stanice */
  arrivalDistKm?: number;
  pickupStation: BajsStation;
  walkToPickupMin: number;
  walkToPickupKm?: number;
  unlockMin: number;
  rideMin: number;
  rideKm?: number;
  dockMin: number;
}

/** Najbrži dolazak do odredišne Bajs stanice nakon izlaska iz javnog prijevoza (zadnja milja) */
export interface TransitBajsEgressReach {
  station: BajsStation;
  arrivalMin: number;
  /** Ukupan prijeđeni put (km) od polazišta do odredišne Bajs stanice */
  arrivalDistKm?: number;
  stopId: string;
  stopName: string;
  stopReach: StopReach;
  bajs: Omit<BajsLeg, 'walkFromDropoffMin' | 'walkFromDropoffKm' | 'totalMin' | 'totalDistanceKm'>;
}

/** 5-minutni interval dostupnosti i pridružena boja */
export interface TravelBand {
  index: number;
  minMinutes: number;
  maxMinutes: number;
  label: string;
  color: string;
  textColor: string;
}

/** Sidrena točka iz Google Maps Routes API matrice za kalibraciju brzine automobila */
export interface TrafficAnchor {
  lat: number;
  lng: number;
  /** Stvarno / predviđeno vrijeme vožnje iz API-ja u minutama */
  apiMinutes: number;
  /** Udaljenost po cestovnoj mreži u metrima */
  distanceMeters: number;
  /** Omjer apiMinutes / modelMinutes izračunat kod kalibracije */
  ratio: number;
}

/** Odabrane kratke oznake linija (shortName) po modu javnog prijevoza; prazan niz znači sve linije */
export type SelectedRoutesByMode = Partial<Record<TransitMode, string[]>>;

/** Pojedinačna dionica vožnje javnim prijevozom (jedna linija) */
export interface TransitLeg {
  mode: TransitMode;
  routeId: string;
  routeShortName: string;
  fromStopName: string;
  toStopName: string;
  rideMin: number;
  /** Duljina vožnje na ovoj dionici u kilometrima (GTFS shapes.txt ili razmak stajališta) */
  distanceKm?: number;
  waitMin: number;
  /** Pješačenje i/ili vrijeme presjedanja neposredno prije ukrcaja na ovu liniju */
  transferBeforeMin: number;
  /** Duljina pješačenja pri presjedanju neposredno prije ukrcaja (km) */
  transferBeforeKm?: number;
  stopsCount: number;
  /** Slijed ID-eva stajališta duž ove dionice (uključujući početno i završno) za iscrtavanje rute */
  stopIds?: string[];
}

/** Zbrojeno trajanje vožnje po pojedinom modu javnog/dijeljenog prijevoza (s popisom linija ili napomenom) */
export interface TransitModeSummary {
  mode: SharedTransitMode;
  rideMin: number;
  /** Zbrojeni prijeđeni put (km) za ovaj mod */
  distanceKm?: number;
  lines: string[];
  /** Dodatna kratka oznaka (npr. za Bajs: '2 vožnje' ili naziv relacije) */
  note?: string;
}

/** Rezultat dosegljivosti pojedinog stajališta iz polazišta */
export interface StopReach {
  arrivalMin: number;
  /** Ukupan prijeđeni put (km) od polazišta do dolaska na ovo stajalište */
  distanceKm?: number;
  mode: TransitMode;
  routeId: string;
  routeShortName: string;
  boardStopName: string;
  /** Ukupno pristupno pješačenje (izravno do stajališta ili zbroj hoda do/od Bajs stanica kod pristupa Bajsom) */
  accessWalkMin: number;
  /** Duljina pristupnog pješačenja (km) */
  accessWalkKm?: number;
  /** Opcionalna Bajs dionica za pristup početnom stajalištu (prva milja) */
  accessBajs?: BajsLeg;
  waitMin: number;
  transferWalkMin: number;
  /** Ukupna duljina pješačenja pri presjedanjima (km) */
  transferWalkKm?: number;
  transfers: number;
  /** Kronološki popis svih dionica vožnje javnim prijevozom do ovog stajališta */
  legs: TransitLeg[];
  /** Različiti modovi javnog prijevoza korišteni redoslijedom pojavljivanja */
  usedModes: TransitMode[];
  /** Generalizirani percipirani trošak dolaska do stajališta (T_perc, min) korišten za optimizaciju */
  tPercMin?: number;
}

/** Pojedinačna dionica putovanja za jasan prikaz u skočnom prozoru */
export interface TravelStep {
  label: string;
  minutes: number;
  /** Prijeđeni put na ovoj dionici (km) — prisutan za korake kretanja */
  distanceKm?: number;
  /** Podnaslov koraka (npr. relacija stajališta ili oznaka linije) */
  detail?: string;
  kind?: 'walk' | 'wait' | 'ride' | 'transfer' | 'dock';
  transitMode?: SharedTransitMode;
}

/** Procjena vremena putovanja za jedan način ili kombinaciju prijevoza */
export interface ModeBreakdown {
  /** Jedinstveni ključ za stabilnu usporedbu (npr. 'transit:tram+bus', 'transit:tram#alt-1', 'bajs#alt-1') */
  key?: string;
  /** Kanonski ključ načina/kombinacije bez sufiksa varijante (npr. 'transit:tram', 'transit:tram+bus', 'bajs') */
  modeKey?: string;
  /** Kratki opis konkretne kombinacije linija ili stanica unutar istog načina (npr. 'linija 11', '6 → 14', 'Trg → Črnomerec') */
  variantLabel?: string;
  /** True za najpovoljniju (najniži T_perc) kombinaciju unutar istog načina */
  isPrimaryForMode?: boolean;
  mode: TransportMode;
  /** Prikazni naziv (npr. 'Tramvaj + Autobus' kod kombiniranog putovanja) */
  label?: string;
  minutes: number;
  /** Ukupan prijeđeni put od vrata do vrata u kilometrima (prema prometnom modelu) */
  travelDistanceKm?: number;
  /** Izračunati trošak putovanja: vrijeme (min) + α × udaljenost (km) */
  costScore?: number;
  /** Prosječni raspon u centriranom 15-minutnom intervalu polazaka (za javni prijevoz) */
  windowRangeLabel?: string;
  windowSampleCount?: number;
  windowMinMinutes?: number;
  windowMaxMinutes?: number;
  /** Omjer prijeđenog puta i izravne zračne udaljenosti (npr. 1.15 = +15%) */
  detourRatio?: number;
  /** True kada opcija prelazi najveći dopušteni obilazak odabran od korisnika */
  excludedByDetour?: boolean;
  /** Detaljan opis na hrvatskom */
  summary: string;
  /** Kronološka raščlamba dionica (hod do stajališta, čekanje, vožnje po linijama, presjedanja, hod od stajališta) */
  steps?: TravelStep[];
  /** Pojedinačne dionice vožnje javnim prijevozom */
  legs?: TransitLeg[];
  /** Korišteni modovi javnog prijevoza redoslijedom pojavljivanja */
  usedTransitModes?: TransitMode[];
  /** Zasebna raspodjela vožnje za tramvaj, autobus, vlak i Bajs */
  transitModeSummaries?: TransitModeSummary[];
  /** Ukupno pješačenje (pristup + odlazak + hod do/od Bajs stanica) */
  totalWalkMin?: number;
  /** Ukupna duljina pješačenja (km), bez pješačenja pri presjedanju koje se prikazuje zasebno */
  totalWalkDistanceKm?: number;
  /** Ukupno čekanje i presjedanja */
  totalWaitTransferMin?: number;
  /** Ukupno vrijeme preuzimanja i vraćanja Bajs bicikla */
  totalUnlockDockMin?: number;
  /** Je li u ovoj opciji korišten javni bicikl Bajs */
  bajsUsed?: boolean;
  /** Stvarno vrijeme putovanja bez psiholoških penala (T_real, min; jednako minutes) */
  tRealMin?: number;
  /** Generalizirani percipirani trošak putovanja (T_perc, min) korišten za odabir rute */
  tPercMin?: number;
  /** Tekstualni sažetak korištenih načina putovanja (npr. 'Pješačenje + Autobus + Tramvaj') */
  modeBreakdown?: string;
  /** Ukupan broj presjedanja u javnom prijevozu */
  transfersCount?: number;
  /** Ukupna udaljenost pješačenja od vrata do vrata u metrima */
  walkDistanceM?: number;
  /** Je li korištena kalibracija putem Google Maps prometa */
  calibratedWithGoogle?: boolean;
  /** Geometrija dionica i ključnih točaka rute za prikaz na karti (izračunava se pri kliku) */
  route?: RouteGeometry;
}

/** Stajalište duž dionice javnog prijevoza na odabranoj ruti */
export interface RouteStop {
  id: string;
  name: string;
  lat: number;
  lng: number;
  mode: TransportMode;
  routeShortName?: string;
  label?: string;
  isEndpoint: boolean;
}

/** Pojedinačna dionica putovanja za iscrtavanje na karti */
export interface RouteSegment {
  mode: TransportMode;
  kind: 'walk' | 'ride' | 'transfer';
  points: LatLng[];
  label?: string;
  routeShortName?: string;
  minutes?: number;
  /** Duljina dionice (km) iz stvarne prometne mreže (/api/route) kada je usklađena */
  distanceKm?: number;
  /** Je li geometrija već usklađena sa stvarnom prometnom mrežom (GTFS shapes.txt ili /api/route) */
  snapped?: boolean;
  /** ID GTFS linije za dionice javnog prijevoza */
  routeId?: string;
  /** Slijed ID-eva stajališta duž dionice javnog prijevoza */
  stopIds?: string[];
  /** Uređeni popis stajališta (s nazivima i koordinatama) duž dionice javnog prijevoza */
  stops?: RouteStop[];
  /** Izvorne koordinate stajališta za zamjensko prilagođavanje cesti kada shapes.txt pokriva samo dio dionice */
  snapWaypoints?: LatLng[];
}

/** Ključna točka duž iscrtane rute (ukrcaj, iskrcaj, presjedanje, Bajs stanica, odredište) */
export interface RouteWaypoint {
  lat: number;
  lng: number;
  kind: 'board' | 'alight' | 'transfer' | 'bajs_pickup' | 'bajs_dropoff' | 'destination';
  mode: TransportMode;
  title: string;
  subtitle?: string;
}

/** Potpuna geometrija putovanja za jedan način ili kombinaciju prijevoza */
export interface RouteGeometry {
  segments: RouteSegment[];
  waypoints: RouteWaypoint[];
}

/** Procjena vremena putovanja za bilo koju kliknutu točku na karti */
export interface PointEstimate {
  lat: number;
  lng: number;
  bestMinutes: number;
  bestMode: TransportMode;
  /** Prijeđeni put (km) najkraćeg prihvatljivog načina putovanja */
  bestTravelDistanceKm?: number;
  /** Trošak najboljeg načina putovanja prema funkciji troška */
  bestCostScore?: number;
  /** Aktivni koeficijent težine udaljenosti (min/km) */
  distanceWeightMinPerKm?: number;
  /** Oznaka centriranog 15-minutnog intervala (npr. 07:53 – 08:08) */
  departureWindowLabel?: string;
  band: TravelBand | null;
  distanceKm: number;
  /** Najveći dopušteni prijeđeni put (km) prema aktivnom ograničenju obilaska */
  maxAllowedDistanceKm?: number;
  /** Aktivni postotak dopuštenog odstupanja od zračne udaljenosti (0–100%) */
  maxDetourPercent?: number;
  /** Stvarno vrijeme najbolje rute prema T_perc (T_real, min; jednako bestMinutes) */
  bestTRealMin?: number;
  /** Generalizirani percipirani trošak najbolje rute (T_perc, min) */
  bestTPercMin?: number;
  /** Aktivni parametri generaliziranog troška */
  routingConfig?: RoutingConfig;
  /** Prihvatljivi načini putovanja (unutar ograničenja obilaska), sortirani po trošku */
  breakdowns: ModeBreakdown[];
  /** Načini putovanja isključeni jer su duži od dopuštenog obilaska (samo za informativni prikaz pri kliku) */
  excludedBreakdowns?: ModeBreakdown[];
  isReachable: boolean;
}

/** Svojstva pojedinog GeoJSON poligona izohrone / heksagonalnog pojasa */
export interface IsochroneFeatureProps {
  bandIndex: number;
  color: string;
  label: string;
  minutes: number;
  mode: TransportMode | 'mixed';
  /** Broj heksagona objedinjenih u ovom pojasu (kada je prikaz 'hex') */
  hexCount?: number;
}

/** Kompaktni O(1) indeks heksagonalne mreže za brzo isticanje pojedinog heksagona pri prelasku mišem */
export interface HexGridLookup {
  originLat: number;
  originLng: number;
  kmPerDegLng: number;
  radiusKm: number;
  minCol: number;
  minRow: number;
  cols: number;
  rows: number;
  /** Indeks 5-minutnog pojasa po ćeliji (-1 = izvan dosega) */
  bands: Int8Array;
}

/** Površina dostupnosti za pojedini 5-minutni pojas */
export interface BandAreaStat {
  band: TravelBand;
  areaKm2: number;
  cumulativeKm2: number;
}

/** Izračunati kontekst za trenutno ispitivanje kliknutih točaka bez ponovnog izračuna */
export interface AccessibilityContext {
  origin: LatLng;
  modes: TransportMode[];
  departureMinutes: number;
  regime: DayRegime;
  maxMinutes: number;
  dataset: GtfsDataset;
  transitReach: Record<string, StopReach>;
  /** Dodatne alternativne kombinacije linija po dosegnutom stajalištu (za prikaz više opcija istog moda) */
  transitReachAlts?: Record<string, StopReach[]>;
  reachedStopIds: string[];
  roadReach: Record<string, number>;
  /** Kumulativni prijeđeni put (km) od polazišta do svakog dosegnutog čvora cestovne mreže */
  roadDist?: Record<string, number>;
  trafficAnchors: TrafficAnchor[];
  selectedRoutesByMode?: SelectedRoutesByMode;
  allowTransfers?: boolean;
  maxTransfers?: number;
  /** Najveći dopušteni omjer prijeđenog puta i zračne udaljenosti (1.0–2.0 tj. 0–100%; zadano null = sva putovanja) */
  maxDetourRatio?: number | null;
  bajsDataset?: BajsDataset | null;
  useBajsForTransit?: boolean;
  bajsRequireBike?: boolean;
  bajsRequireDock?: boolean;
  bajsStandaloneReach?: BajsDropoffReach[];
  bajsTransitEgressReach?: TransitBajsEgressReach[];
  /** Centrirani uzorci dosegljivosti javnog prijevoza unutar 15-minutnog intervala (-7,5 do +7,5 min) */
  transitWindowSamples?: Array<{
    departureMinutes: number;
    transitReach: Record<string, StopReach>;
    transitReachAlts?: Record<string, StopReach[]>;
    reachedStopIds: string[];
    bajsTransitEgressReach?: TransitBajsEgressReach[];
  }>;
  /** Brzina pješačenja (km/h) */
  walkSpeedKmh?: number;
  /** Brzina bicikla / Bajsa (km/h) */
  bikeSpeedKmh?: number;
  /** Koeficijent težine udaljenosti u funkciji troška (min/km) */
  distanceWeightMinPerKm?: number;
  /** Centralizirani parametri generaliziranog troška (T_perc) */
  routingConfig?: RoutingConfig;
  /** Odabrani vršni vremenski prozor ili prilagođeno vrijeme */
  timeWindowPreset?: TimeWindowPreset;
  customSystems?: CustomGtfsSystemMeta[];
}

/** Odabrani vremenski okvir za uprosječivanje GTFS polazaka */
export type TimeWindowPreset = 'custom' | 'morning_peak' | 'afternoon_peak';

/** Centralizirani parametri modela generaliziranog troška (T_perc) i ograničenja mreže */
export interface RoutingConfig {
  /** Brzina pješačenja (km/h) */
  walkSpeedKmh: number;
  /** Težinski faktor za pješačenje (1 min hoda = walkFactor min percipiranog troška) */
  walkFactor: number;
  /** Tvrdi limit pješačenja do/od autobusne ili tramvajske stanice (m) */
  maxWalkBusTramM: number;
  /** Tvrdi limit pješačenja do/od željezničke stanice (m) */
  maxWalkTrainM: number;
  /** Težinski faktor za čekanje na stanici */
  waitFactor: number;
  /** Fiksni penal u minutama percipiranog troška po presjedanju */
  transferPenaltyMin: number;
  /** Maksimalan broj presjedanja */
  maxTransfers: number;
  /** Brzina osobnog bicikla (km/h) */
  bikeSpeedKmh: number;
  /** Brzina javnog bicikla Bajs (km/h) */
  bajsSpeedKmh: number;
  /** Fiksno ukupno vrijeme otključavanja i zaključavanja Bajsa (min) */
  bajsFixedCostMin: number;
  /** Minimalna udaljenost vožnje Bajsom (m) */
  bajsMinTripDistM: number;
  /** Prag udaljenosti od najbližeg relevantnog JGP stajališta za Bajs + JGP kombinaciju (m) */
  bajsJgpAccessThresholdM: number;
  /** Fiksni trošak za traženje parkinga i hodanje do cilja za automobil (min) */
  carParkingPenaltyMin: number;
}

/** Konačni rezultat izračuna izohrone za prikaz na karti */
export interface IsochroneResult {
  geojson: FeatureCollection<Polygon | MultiPolygon, IsochroneFeatureProps>;
  totalAreaKm2: number;
  bandStats: BandAreaStat[];
  /** Ukupan broj dosegljivih heksagona (za 'hex') odnosno konturnih pojaseva (za 'isobands') */
  featureCount: number;
  context: AccessibilityContext;
  computeTimeMs: number;
  hexLookup?: HexGridLookup;
  hexRadiusMeters?: number;
}

/** Rezultat pretrage adrese */
export interface GeocodeResult {
  label: string;
  subtitle: string;
  lat: number;
  lng: number;
  source: 'hub' | 'nominatim';
}
