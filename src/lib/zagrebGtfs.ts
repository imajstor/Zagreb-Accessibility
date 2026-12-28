import { getTransitLineColor } from './customGtfs';
import type { GtfsDataset, GtfsEdge, GtfsRoute, GtfsStop, TransferEdge, TransitMode } from './types';
import { WALK_DETOUR_FACTOR, WALK_SPEED_KMH, haversineKm } from './zagrebGeography';

/** Definicija stajališta za ugrađeni sintetički GTFS skup Zagreba */
const STOP_DEFS: Array<[string, string, number, number]> = [
  // Glavna tramvajska os zapad - istok (Ilica - Trg - Maksimirska - Dubrava - Dubec)
  ['t_crn', 'Črnomerec', 45.8139, 15.9362],
  ['t_svdu', 'Sveti Duh', 45.8137, 15.9412],
  ['t_mand', 'Mandaličina', 45.8135, 15.9455],
  ['t_sloven', 'Slovenska', 45.8134, 15.9502],
  ['t_tfr', 'Trg dr. F. Tuđmana', 45.8133, 15.9554],
  ['t_brit', 'Britanski trg', 45.8132, 15.9652],
  ['t_frank', 'Frankopanska', 45.8131, 15.9698],
  ['t_trg', 'Trg bana J. Jelačića', 45.813, 15.9772],
  ['t_drask', 'Draškovićeva', 45.8124, 15.9838],
  ['t_vonc', 'Vončinina', 45.8136, 15.9874],
  ['t_petr', 'Petrova', 45.8144, 15.9918],
  ['t_kvat', 'Kvaternikov trg', 45.8152, 15.9968],
  ['t_mas', 'Mašićeva', 45.8162, 16.0022],
  ['t_jord', 'Jordanovac', 45.8171, 16.0068],
  ['t_maks', 'Park Maksimir / Bukovačka', 45.8181, 16.0128],
  ['t_hond', 'Hondlova', 45.8194, 16.0205],
  ['t_ravn', 'Ravnice', 45.8211, 16.0272],
  ['t_kras', 'Kraš', 45.8229, 16.0338],
  ['t_dubr', 'Dubrava (okretište)', 45.8266, 16.0439],
  ['t_ljubij', 'Ljubijska', 45.8271, 16.0512],
  ['t_kape', 'Kapucinska', 45.8276, 16.0585],
  ['t_gris', 'Grižanska', 45.8282, 16.0645],
  ['t_dank', 'Dankovečka', 45.8288, 16.0708],
  ['t_dubec', 'Dubec', 45.8294, 16.0772],

  // Zvonimirova - Borongaj
  ['t_zrt', 'Trg žrtava fašizma', 45.8099, 15.9872],
  ['t_sub', 'Šubićeva', 45.8108, 15.9942],
  ['t_hein', 'Heinzelova', 45.8118, 16.0012],
  ['t_svet', 'Svetice', 45.8132, 16.0092],
  ['t_boro', 'Borongaj', 45.8136, 16.0195],

  // Zelena potkova / Glavni kolodvor / Vodnikova / Jukićeva
  ['t_zrin', 'Zrinjevac', 45.8096, 15.978],
  ['t_gk', 'Glavni kolodvor', 45.8051, 15.9788],
  ['t_bot', 'Botanički vrt', 45.8056, 15.9718],
  ['t_vod', 'Vodnikova', 45.8058, 15.9665],
  ['t_hnk', 'Trg Republike Hrvatske', 45.8095, 15.9698],
  ['t_sc', 'Studentski centar', 45.8035, 15.9662],
  ['t_tehn', 'Tehnički muzej', 45.8034, 15.9634],
  ['t_zap_t', 'Zapadni kolodvor (tram)', 45.8092, 15.9558],
  ['t_adzi', 'Adžijina / Dom sportova', 45.8062, 15.9532],

  // Savska - Remiza - Jarun - Prečko - Savski most
  ['t_badal', 'Badalićeva', 45.8022, 15.9585],
  ['t_tres', 'Trešnjevački trg', 45.8012, 15.9542],
  ['t_neha', 'Nehajska', 45.7998, 15.9502],
  ['t_remi', 'Ljubljanica (Remiza)', 45.7982, 15.9465],
  ['t_zagr', 'Zagrepčanka', 45.8002, 15.9634],
  ['t_vjes', 'Vjesnik', 45.7955, 15.9602],
  ['t_pris', 'Prisavlje', 45.7918, 15.9578],
  ['t_vesl', 'Veslačka', 45.7888, 15.9555],
  ['t_smost', 'Savski most', 45.7862, 15.9532],
  ['t_knez', 'Knežija', 45.7882, 15.9478],
  ['t_sdstj', 'SD Stjepan Radić', 45.7848, 15.9445],
  ['t_horv', 'Horvati / Srednjaci', 45.7878, 15.9388],
  ['t_gred', 'Gredice', 45.7882, 15.9318],
  ['t_jarun', 'Jarun', 45.7888, 15.9245],
  ['t_stagl', 'Staglišće', 45.7896, 15.9182],
  ['t_vrb', 'Vrbani', 45.7905, 15.9112],
  ['t_prec', 'Prečko', 45.7924, 15.9016],

  // Branimirova - Držićeva - Novi Zagreb
  ['t_bran', 'Branimirova', 45.8058, 15.9852],
  ['t_brtr', 'Branimirova tržnica', 45.8065, 15.9912],
  ['t_akz', 'Autobusni kolodvor', 45.8031, 15.9942],
  ['t_vuk_d', 'Držićeva', 45.7998, 15.9948],
  ['t_foln', 'Folnegovićevo naselje', 45.7938, 15.9978],
  ['t_borov', 'Borovje', 45.7904, 16.0012],
  ['t_zapr', 'Zapruđe', 45.7795, 15.9998],
  ['t_utrin', 'Utrina', 45.7782, 15.9932],
  ['t_sred', 'Središće', 45.7778, 15.9862],
  ['t_sopot', 'Sopot / Avenue Mall', 45.7775, 15.9788],
  ['t_veles', 'Velesajam', 45.7775, 15.9698],
  ['t_siget', 'Siget', 45.7774, 15.9625],
  ['t_trns', 'Trnsko', 45.7772, 15.9565],
  ['t_arena', 'Arena Zagreb (Rotor)', 45.7768, 15.9518],

  // Vukovarska - Žitnjak - Savišće
  ['t_ucit', 'Sveučilišna aleja / FER', 45.8004, 15.9712],
  ['t_lisin', 'Miramarska / Lisinski', 45.8003, 15.9772],
  ['t_kruge', 'Kruge', 45.8005, 15.9862],
  ['t_radn', 'Radnička', 45.8012, 16.0042],
  ['t_heinz_v', 'Heinzelova (Vukovarska)', 45.8014, 16.0098],
  ['t_dsvet', 'Donje Svetice', 45.8018, 16.0178],
  ['t_ivg', 'Ivanićgradska', 45.802, 16.0252],
  ['t_fere', 'Ferenščica', 45.8021, 16.0328],
  ['t_geta', 'Getaldićeva', 45.8022, 16.0402],
  ['t_zitn', 'Žitnjak', 45.8015, 16.0475],
  ['t_savis', 'Savišće', 45.7985, 16.0535],

  // Medveščak - Mihaljevac - Gračansko Dolje
  ['t_ribn', 'Ribnjak', 45.8178, 15.9788],
  ['t_gupc', 'Gupčeva zvijezda', 45.8242, 15.9788],
  ['t_miha', 'Mihaljevac', 45.8398, 15.9772],
  ['t_dolje', 'Gračansko Dolje', 45.8548, 15.9845],

  // Autobusna stajališta (glavni prigradski i poprečni koridori)
  ['b_selska_o', 'Selska - Ozaljska', 45.8018, 15.9455],
  ['b_selska_b', 'Selska - Baštijanova', 45.8065, 15.9445],
  ['b_selska_z', 'Selska - Zagrebačka', 45.7955, 15.947],
  ['b_kajz', 'Kajzerica', 45.7832, 15.9635],
  ['b_lanis', 'Lanište (Arena Centar)', 45.7705, 15.9395],
  ['b_slob', 'Sloboština', 45.7635, 15.9845],
  ['b_trav', 'Travno', 45.7695, 15.9912],
  ['b_duga', 'Dugave', 45.7644, 15.996],
  ['b_bund', 'Bundek / NSK', 45.7852, 15.9788],
  ['b_buzin', 'Buzin', 45.747, 15.9855],
  ['b_mlaka', 'Velika Mlaka', 45.7365, 16.012],
  ['b_vg', 'Velika Gorica (centar)', 45.7142, 16.0752],
  ['b_zracna', 'Zračna luka F. Tuđman', 45.7429, 16.0688],
  ['b_savica', 'Savica', 45.7942, 15.9885],
  ['b_volt', 'Voltino', 45.8005, 15.9295],
  ['b_rudes', 'Rudeš', 45.7995, 15.9185],
  ['b_span', 'Špansko', 45.8065, 15.8998],
  ['b_oran', 'Oranice', 45.8095, 15.9125],
  ['b_male', 'Malešnica', 45.8112, 15.8955],
  ['b_jank', 'Jankomir (King Cross)', 45.7998, 15.8685],
  ['b_vrap_b', 'Vrapče (tržnica)', 45.8142, 15.9022],
  ['b_gajn_b', 'Gajnice', 45.8152, 15.8842],
  ['b_stenj', 'Stenjevec', 45.8115, 15.8755],
  ['b_pods_b', 'Podsused (trg)', 45.814, 15.8405],
  ['b_zapr_b', 'Zaprešić (terminal)', 45.8542, 15.8065],
  ['b_sreb', 'Srebrnjak', 45.8222, 15.9975],
  ['b_rebro', 'KBC Rebro', 45.8248, 16.0068],
  ['b_buko', 'Bukovac', 45.8345, 16.0125],
  ['b_jazb', 'Jazbina', 45.8405, 16.0265],
  ['b_cret', 'Čret / KB Dubrava', 45.8352, 16.0465],
  ['b_ses_b', 'Sesvete (terminal)', 45.8267, 16.1135],
  ['b_novi_j', 'Novi Jelkovec', 45.8135, 16.1165],
  ['b_kralj_b', 'Sesvetski Kraljevec', 45.8185, 16.165],
  ['b_sest', 'Šestine', 45.8475, 15.9505],
  ['b_mikul', 'Mikulići', 45.8365, 15.9325],
  ['b_luka', 'Lučko', 45.7625, 15.8805],
  ['b_blato', 'Blato', 45.7685, 15.9215],
  ['b_resnik', 'Resnik', 45.7985, 16.0825],

  // Željeznička stajališta (HŽPP prigradska željeznica)
  ['r_zapr', 'Zaprešić (HŽPP)', 45.8482, 15.8058],
  ['r_pods', 'Podsused (stajalište)', 45.8135, 15.8415],
  ['r_gajn', 'Gajnice (stajalište)', 45.8138, 15.8842],
  ['r_vrap', 'Vrapče (stajalište)', 45.8128, 15.9022],
  ['r_kust', 'Kustošija', 45.8108, 15.9295],
  ['r_zap', 'Zagreb Zapadni kolodvor', 45.8087, 15.9562],
  ['r_gk', 'Zagreb Glavni kolodvor (HŽPP)', 45.8045, 15.9788],
  ['r_maks', 'Maksimir (stajalište)', 45.8125, 16.0175],
  ['r_trna', 'Trnava', 45.8165, 16.0465],
  ['r_culi', 'Čulinec', 45.8195, 16.0685],
  ['r_sesv', 'Sesvete (HŽPP)', 45.8258, 16.1132],
  ['r_kralj', 'Sesvetski Kraljevec (HŽPP)', 45.8178, 16.165],
  ['r_dugo', 'Dugo Selo', 45.8045, 16.2385],
  ['r_reme', 'Remetinec', 45.7685, 15.9485],
  ['r_lesk', 'Hrvatski Leskovac', 45.7475, 15.8995],
  ['r_klara', 'Zagreb Klara', 45.7615, 15.9695],
  ['r_odra', 'Odra', 45.7295, 16.0025],
  ['r_vg', 'Velika Gorica (HŽPP)', 45.7215, 16.0855],
];

interface CorridorDef {
  id: string;
  shortName: string;
  longName: string;
  mode: TransitMode;
  stops: string[];
  /** Prosječna komercijalna brzina (km/h) uključujući stajanje */
  avgSpeedKmh: number;
  /** Fiksno vrijeme zadržavanja po stanici (min) */
  dwellMin: number;
  headwayPeakMin: number;
  headwayOffPeakMin: number;
  headwayWeekendMin: number;
  isNight?: boolean;
}

const CORRIDORS: CorridorDef[] = [
  // ZET Tramvajske linije
  {
    id: 'zet_t_2',
    shortName: '2',
    longName: 'Črnomerec – Savišće',
    mode: 'tram',
    stops: ['t_crn', 't_svdu', 't_mand', 't_sloven', 't_tfr', 't_zap_t', 't_adzi', 't_vod', 't_bot', 't_gk', 't_bran', 't_brtr', 't_akz', 't_vuk_d', 't_radn', 't_heinz_v', 't_dsvet', 't_ivg', 't_fere', 't_geta', 't_zitn', 't_savis'],
    avgSpeedKmh: 16.5, dwellMin: 0.45, headwayPeakMin: 8, headwayOffPeakMin: 11, headwayWeekendMin: 13,
  },
  {
    id: 'zet_t_4',
    shortName: '4',
    longName: 'Savski most – Dubec',
    mode: 'tram',
    stops: ['t_smost', 't_vesl', 't_pris', 't_vjes', 't_zagr', 't_sc', 't_vod', 't_bot', 't_gk', 't_bran', 't_drask', 't_vonc', 't_petr', 't_kvat', 't_mas', 't_jord', 't_maks', 't_hond', 't_ravn', 't_kras', 't_dubr', 't_ljubij', 't_kape', 't_gris', 't_dank', 't_dubec'],
    avgSpeedKmh: 16.8, dwellMin: 0.45, headwayPeakMin: 7, headwayOffPeakMin: 10, headwayWeekendMin: 12,
  },
  {
    id: 'zet_t_5',
    shortName: '5',
    longName: 'Prečko – Park Maksimir',
    mode: 'tram',
    stops: ['t_prec', 't_vrb', 't_stagl', 't_jarun', 't_gred', 't_horv', 't_sdstj', 't_knez', 't_vesl', 't_pris', 't_vjes', 't_zagr', 't_ucit', 't_lisin', 't_kruge', 't_vuk_d', 't_akz', 't_brtr', 't_sub', 't_kvat', 't_mas', 't_jord', 't_maks'],
    avgSpeedKmh: 17.5, dwellMin: 0.42, headwayPeakMin: 8, headwayOffPeakMin: 11, headwayWeekendMin: 14,
  },
  {
    id: 'zet_t_6',
    shortName: '6',
    longName: 'Črnomerec – Sopot',
    mode: 'tram',
    stops: ['t_crn', 't_svdu', 't_mand', 't_sloven', 't_tfr', 't_brit', 't_frank', 't_trg', 't_zrin', 't_gk', 't_bran', 't_brtr', 't_akz', 't_vuk_d', 't_foln', 't_borov', 't_zapr', 't_utrin', 't_sred', 't_sopot'],
    avgSpeedKmh: 16.2, dwellMin: 0.48, headwayPeakMin: 7, headwayOffPeakMin: 10, headwayWeekendMin: 12,
  },
  {
    id: 'zet_t_7',
    shortName: '7',
    longName: 'Savski most – Dubrava',
    mode: 'tram',
    stops: ['t_smost', 't_arena', 't_trns', 't_siget', 't_veles', 't_sopot', 't_sred', 't_utrin', 't_zapr', 't_borov', 't_foln', 't_vuk_d', 't_akz', 't_brtr', 't_sub', 't_kvat', 't_mas', 't_jord', 't_maks', 't_hond', 't_ravn', 't_kras', 't_dubr'],
    avgSpeedKmh: 18.2, dwellMin: 0.42, headwayPeakMin: 7, headwayOffPeakMin: 10, headwayWeekendMin: 13,
  },
  {
    id: 'zet_t_9',
    shortName: '9',
    longName: 'Ljubljanica – Borongaj',
    mode: 'tram',
    stops: ['t_remi', 't_neha', 't_tres', 't_badal', 't_tehn', 't_vod', 't_bot', 't_gk', 't_bran', 't_zrt', 't_sub', 't_hein', 't_svet', 't_boro'],
    avgSpeedKmh: 15.8, dwellMin: 0.48, headwayPeakMin: 9, headwayOffPeakMin: 12, headwayWeekendMin: 15,
  },
  {
    id: 'zet_t_11',
    shortName: '11',
    longName: 'Črnomerec – Dubec',
    mode: 'tram',
    stops: ['t_crn', 't_svdu', 't_mand', 't_sloven', 't_tfr', 't_brit', 't_frank', 't_trg', 't_drask', 't_vonc', 't_petr', 't_kvat', 't_mas', 't_jord', 't_maks', 't_hond', 't_ravn', 't_kras', 't_dubr', 't_ljubij', 't_kape', 't_gris', 't_dank', 't_dubec'],
    avgSpeedKmh: 16.5, dwellMin: 0.45, headwayPeakMin: 6, headwayOffPeakMin: 9, headwayWeekendMin: 11,
  },
  {
    id: 'zet_t_12',
    shortName: '12',
    longName: 'Ljubljanica – Dubrava',
    mode: 'tram',
    stops: ['t_remi', 't_neha', 't_tres', 't_badal', 't_tehn', 't_sc', 't_hnk', 't_frank', 't_trg', 't_drask', 't_vonc', 't_petr', 't_kvat', 't_mas', 't_jord', 't_maks', 't_hond', 't_ravn', 't_kras', 't_dubr'],
    avgSpeedKmh: 15.6, dwellMin: 0.48, headwayPeakMin: 7, headwayOffPeakMin: 10, headwayWeekendMin: 12,
  },
  {
    id: 'zet_t_14',
    shortName: '14',
    longName: 'Mihaljevac – Zapruđe',
    mode: 'tram',
    stops: ['t_miha', 't_gupc', 't_ribn', 't_drask', 't_trg', 't_frank', 't_hnk', 't_sc', 't_zagr', 't_vjes', 't_pris', 't_vesl', 't_smost', 't_arena', 't_trns', 't_siget', 't_veles', 't_sopot', 't_sred', 't_utrin', 't_zapr'],
    avgSpeedKmh: 17.0, dwellMin: 0.44, headwayPeakMin: 8, headwayOffPeakMin: 11, headwayWeekendMin: 13,
  },
  {
    id: 'zet_t_15',
    shortName: '15',
    longName: 'Mihaljevac – Gračansko Dolje',
    mode: 'tram',
    stops: ['t_miha', 't_dolje'],
    avgSpeedKmh: 21.0, dwellMin: 0.4, headwayPeakMin: 12, headwayOffPeakMin: 15, headwayWeekendMin: 18,
  },
  {
    id: 'zet_t_17',
    shortName: '17',
    longName: 'Prečko – Borongaj',
    mode: 'tram',
    stops: ['t_prec', 't_vrb', 't_stagl', 't_jarun', 't_gred', 't_horv', 't_sdstj', 't_knez', 't_vesl', 't_pris', 't_vjes', 't_zagr', 't_sc', 't_hnk', 't_frank', 't_trg', 't_drask', 't_zrt', 't_sub', 't_hein', 't_svet', 't_boro'],
    avgSpeedKmh: 17.2, dwellMin: 0.44, headwayPeakMin: 6, headwayOffPeakMin: 9, headwayWeekendMin: 11,
  },
  // Noćne tramvajske linije (31–34)
  {
    id: 'zet_t_31',
    shortName: '31',
    longName: 'Črnomerec – Savski most (noćna)',
    mode: 'tram',
    stops: ['t_crn', 't_tfr', 't_brit', 't_trg', 't_gk', 't_akz', 't_zapr', 't_sopot', 't_veles', 't_arena', 't_smost'],
    avgSpeedKmh: 19.5, dwellMin: 0.4, headwayPeakMin: 35, headwayOffPeakMin: 35, headwayWeekendMin: 30, isNight: true,
  },
  {
    id: 'zet_t_34',
    shortName: '34',
    longName: 'Ljubljanica – Dubec (noćna)',
    mode: 'tram',
    stops: ['t_remi', 't_tres', 't_hnk', 't_trg', 't_kvat', 't_maks', 't_dubr', 't_dubec'],
    avgSpeedKmh: 20.0, dwellMin: 0.4, headwayPeakMin: 35, headwayOffPeakMin: 35, headwayWeekendMin: 30, isNight: true,
  },

  // ZET Autobusne linije
  {
    id: 'zet_b_107',
    shortName: '107',
    longName: 'Jankomir – Žitnjak',
    mode: 'bus',
    stops: ['b_jank', 'b_rudes', 'b_selska_z', 't_vjes', 't_lisin', 't_vuk_d', 't_zitn', 'b_resnik'],
    avgSpeedKmh: 27.0, dwellMin: 0.4, headwayPeakMin: 16, headwayOffPeakMin: 24, headwayWeekendMin: 35,
  },
  {
    id: 'zet_b_109',
    shortName: '109',
    longName: 'Črnomerec – Dugave',
    mode: 'bus',
    stops: ['t_crn', 'b_selska_b', 'b_selska_o', 'b_selska_z', 't_knez', 't_arena', 't_siget', 't_veles', 't_sopot', 'b_trav', 'b_duga'],
    avgSpeedKmh: 21.5, dwellMin: 0.45, headwayPeakMin: 6, headwayOffPeakMin: 9, headwayWeekendMin: 12,
  },
  {
    id: 'zet_b_115',
    shortName: '115',
    longName: 'Ljubljanica – Špansko – Jankomir',
    mode: 'bus',
    stops: ['t_remi', 'b_volt', 'b_rudes', 'b_span', 'b_jank'],
    avgSpeedKmh: 22.0, dwellMin: 0.4, headwayPeakMin: 10, headwayOffPeakMin: 15, headwayWeekendMin: 20,
  },
  {
    id: 'zet_b_118',
    shortName: '118',
    longName: 'Trg Mažuranića – Voltino',
    mode: 'bus',
    stops: ['t_hnk', 't_adzi', 'b_selska_b', 'b_volt', 'b_oran'],
    avgSpeedKmh: 20.0, dwellMin: 0.45, headwayPeakMin: 9, headwayOffPeakMin: 13, headwayWeekendMin: 18,
  },
  {
    id: 'zet_b_120',
    shortName: '120',
    longName: 'Črnomerec – Gajnice – Prečko',
    mode: 'bus',
    stops: ['t_crn', 'b_oran', 'b_male', 'b_gajn_b', 'b_stenj', 'b_span', 't_prec'],
    avgSpeedKmh: 22.5, dwellMin: 0.4, headwayPeakMin: 14, headwayOffPeakMin: 20, headwayWeekendMin: 25,
  },
  {
    id: 'zet_b_127',
    shortName: '127',
    longName: 'Črnomerec – Mikulići – Šestine',
    mode: 'bus',
    stops: ['t_crn', 'b_mikul', 'b_sest', 't_miha'],
    avgSpeedKmh: 19.5, dwellMin: 0.45, headwayPeakMin: 18, headwayOffPeakMin: 25, headwayWeekendMin: 30,
  },
  {
    id: 'zet_b_132',
    shortName: '132',
    longName: 'Savski most – Blato – Lučko',
    mode: 'bus',
    stops: ['t_smost', 'b_lanis', 'b_blato', 'b_luka'],
    avgSpeedKmh: 25.0, dwellMin: 0.4, headwayPeakMin: 18, headwayOffPeakMin: 28, headwayWeekendMin: 35,
  },
  {
    id: 'zet_b_172',
    shortName: '172',
    longName: 'Črnomerec – Zaprešić',
    mode: 'bus',
    stops: ['t_crn', 'b_vrap_b', 'b_gajn_b', 'b_pods_b', 'b_zapr_b'],
    avgSpeedKmh: 27.5, dwellMin: 0.4, headwayPeakMin: 10, headwayOffPeakMin: 15, headwayWeekendMin: 20,
  },
  {
    id: 'zet_b_201',
    shortName: '201',
    longName: 'Kaptol – Srebrnjak – Kvaternikov trg',
    mode: 'bus',
    stops: ['t_ribn', 'b_sreb', 'b_rebro', 't_kvat'],
    avgSpeedKmh: 19.0, dwellMin: 0.45, headwayPeakMin: 12, headwayOffPeakMin: 18, headwayWeekendMin: 24,
  },
  {
    id: 'zet_b_218',
    shortName: '218',
    longName: 'Glavni kolodvor – Savica – Borovje',
    mode: 'bus',
    stops: ['t_gk', 't_lisin', 't_kruge', 'b_savica', 't_foln', 't_borov'],
    avgSpeedKmh: 20.5, dwellMin: 0.45, headwayPeakMin: 12, headwayOffPeakMin: 16, headwayWeekendMin: 22,
  },
  {
    id: 'zet_b_220',
    shortName: '220',
    longName: 'Glavni kolodvor – Dugave',
    mode: 'bus',
    stops: ['t_gk', 't_lisin', 'b_bund', 't_sopot', 'b_slob', 'b_duga'],
    avgSpeedKmh: 23.0, dwellMin: 0.4, headwayPeakMin: 9, headwayOffPeakMin: 13, headwayWeekendMin: 18,
  },
  {
    id: 'zet_b_221',
    shortName: '221',
    longName: 'Glavni kolodvor – Travno',
    mode: 'bus',
    stops: ['t_gk', 't_lisin', 'b_bund', 't_sred', 'b_trav'],
    avgSpeedKmh: 23.0, dwellMin: 0.4, headwayPeakMin: 9, headwayOffPeakMin: 14, headwayWeekendMin: 20,
  },
  {
    id: 'zet_b_227',
    shortName: '227',
    longName: 'Svetice – Rebro – Bukovac – Gračani',
    mode: 'bus',
    stops: ['t_svet', 't_maks', 'b_rebro', 'b_buko', 'b_jazb', 't_dolje'],
    avgSpeedKmh: 20.5, dwellMin: 0.45, headwayPeakMin: 12, headwayOffPeakMin: 18, headwayWeekendMin: 24,
  },
  {
    id: 'zet_b_232',
    shortName: '232',
    longName: 'Dubrava – KB Dubrava – Jazbina',
    mode: 'bus',
    stops: ['t_dubr', 'b_cret', 'b_jazb'],
    avgSpeedKmh: 20.0, dwellMin: 0.4, headwayPeakMin: 15, headwayOffPeakMin: 22, headwayWeekendMin: 28,
  },
  {
    id: 'zet_b_234',
    shortName: '234',
    longName: 'Glavni kolodvor – Kajzerica – Lanište',
    mode: 'bus',
    stops: ['t_gk', 't_lisin', 'b_bund', 'b_kajz', 't_arena', 'b_lanis'],
    avgSpeedKmh: 22.5, dwellMin: 0.4, headwayPeakMin: 12, headwayOffPeakMin: 18, headwayWeekendMin: 24,
  },
  {
    id: 'zet_b_268',
    shortName: '268',
    longName: 'Glavni kolodvor – Velika Gorica',
    mode: 'bus',
    stops: ['t_gk', 'b_bund', 't_sopot', 'b_slob', 'b_buzin', 'b_mlaka', 'b_vg'],
    avgSpeedKmh: 30.0, dwellMin: 0.4, headwayPeakMin: 10, headwayOffPeakMin: 15, headwayWeekendMin: 20,
  },
  {
    id: 'zet_b_290',
    shortName: '290',
    longName: 'Kvaternikov trg – Zračna luka – V. Gorica',
    mode: 'bus',
    stops: ['t_kvat', 't_heinz_v', 'b_zracna', 'b_vg'],
    avgSpeedKmh: 34.0, dwellMin: 0.4, headwayPeakMin: 35, headwayOffPeakMin: 35, headwayWeekendMin: 35,
  },
  {
    id: 'zet_b_269',
    shortName: '269',
    longName: 'Borongaj – Dubec – Sesvetski Kraljevec',
    mode: 'bus',
    stops: ['t_boro', 't_dubec', 'b_ses_b', 'b_kralj_b'],
    avgSpeedKmh: 26.5, dwellMin: 0.4, headwayPeakMin: 10, headwayOffPeakMin: 16, headwayWeekendMin: 22,
  },
  {
    id: 'zet_b_279',
    shortName: '279',
    longName: 'Dubec – Novi Jelkovec – Sesvete',
    mode: 'bus',
    stops: ['t_dubec', 'b_novi_j', 'b_ses_b'],
    avgSpeedKmh: 24.0, dwellMin: 0.4, headwayPeakMin: 12, headwayOffPeakMin: 18, headwayWeekendMin: 24,
  },

  // HŽPP Gradsko-prigradska željeznica
  {
    id: 'hzpp_r_1',
    shortName: 'V1',
    longName: 'Zaprešić – Zagreb GK – Dugo Selo',
    mode: 'rail',
    stops: ['r_zapr', 'r_pods', 'r_gajn', 'r_vrap', 'r_kust', 'r_zap', 'r_gk', 'r_maks', 'r_trna', 'r_culi', 'r_sesv', 'r_kralj', 'r_dugo'],
    avgSpeedKmh: 48.0, dwellMin: 0.7, headwayPeakMin: 14, headwayOffPeakMin: 24, headwayWeekendMin: 30,
  },
  {
    id: 'hzpp_r_2',
    shortName: 'V2',
    longName: 'Zagreb GK – Hrvatski Leskovac',
    mode: 'rail',
    stops: ['r_gk', 'r_reme', 'r_lesk'],
    avgSpeedKmh: 46.0, dwellMin: 0.7, headwayPeakMin: 30, headwayOffPeakMin: 45, headwayWeekendMin: 60,
  },
  {
    id: 'hzpp_r_3',
    shortName: 'V3',
    longName: 'Zagreb GK – Velika Gorica',
    mode: 'rail',
    stops: ['r_gk', 'r_klara', 'r_odra', 'r_vg'],
    avgSpeedKmh: 50.0, dwellMin: 0.7, headwayPeakMin: 25, headwayOffPeakMin: 40, headwayWeekendMin: 55,
  },
];

/** Izgrađuje pješačka presjedanja između stajališta unutar zadanog radijusa (u metrima) */
export function buildTransferIndex(
  stops: GtfsStop[],
  maxTransferMeters = 360,
  maxPerStop = 14
): Record<string, TransferEdge[]> {
  const transfers: Record<string, TransferEdge[]> = {};
  for (const s of stops) transfers[s.id] = [];

  // Jednostavna prostorna mreža (~0.0045 deg ≈ 350–500 m) za O(N) izgradnju i na velikim GTFS skupovima
  const cellSize = 0.0045;
  const buckets: Record<string, GtfsStop[]> = {};
  for (const s of stops) {
    const key = `${Math.floor(s.lat / cellSize)},${Math.floor(s.lng / cellSize)}`;
    (buckets[key] ??= []).push(s);
  }

  const maxKm = maxTransferMeters / 1000;
  for (const a of stops) {
    const bx = Math.floor(a.lat / cellSize);
    const by = Math.floor(a.lng / cellSize);
    const candidates: Array<{ toStopId: string; walkTimeMin: number; dKm: number }> = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = buckets[`${bx + dx},${by + dy}`];
        if (!list) continue;
        for (const b of list) {
          if (a.id === b.id) continue;
          const dKm = haversineKm(a.lat, a.lng, b.lat, b.lng);
          if (dKm <= maxKm) {
            const walkTimeMin = Math.max(0.6, ((dKm * WALK_DETOUR_FACTOR) / WALK_SPEED_KMH) * 60 + 0.4);
            candidates.push({ toStopId: b.id, walkTimeMin, dKm });
          }
        }
      }
    }
    if (candidates.length > maxPerStop) {
      candidates.sort((x, y) => x.dKm - y.dKm);
      candidates.length = maxPerStop;
    }
    transfers[a.id] = candidates.map(({ toStopId, walkTimeMin }) => ({ toStopId, walkTimeMin }));
  }

  return transfers;
}

/** Gradi unaprijed ugrađeni realistični GTFS skup podataka za šire područje Zagreba */
export function buildDefaultZagrebGtfs(): GtfsDataset {
  const stops: GtfsStop[] = STOP_DEFS.map(([id, name, lat, lng]) => ({ id, name, lat, lng }));
  const stopsById: Record<string, GtfsStop> = Object.fromEntries(stops.map((s) => [s.id, s]));
  const routes: GtfsRoute[] = [];
  const routesById: Record<string, GtfsRoute> = {};
  const edgesByFromStop: Record<string, GtfsEdge[]> = {};

  for (const s of stops) edgesByFromStop[s.id] = [];

  for (const c of CORRIDORS) {
    const route: GtfsRoute = {
      id: c.id,
      shortName: c.shortName,
      longName: c.longName,
      mode: c.mode,
      color: getTransitLineColor(c.mode),
      stopIds: c.stops,
    };
    routes.push(route);
    routesById[route.id] = route;

    for (let i = 0; i < c.stops.length - 1; i++) {
      const a = stopsById[c.stops[i]];
      const b = stopsById[c.stops[i + 1]];
      if (!a || !b) continue;
      const distKm = haversineKm(a.lat, a.lng, b.lat, b.lng) * (c.mode === 'rail' ? 1.04 : 1.08);
      const runTimeMin = Math.max(0.8, (distKm / c.avgSpeedKmh) * 60 + c.dwellMin * 0.28);
      const baseEdge = {
        routeId: c.id,
        mode: c.mode,
        runTimeMin,
        headwayPeakMin: c.headwayPeakMin,
        headwayOffPeakMin: c.headwayOffPeakMin,
        headwayWeekendMin: c.headwayWeekendMin,
        isNight: c.isNight,
      };
      edgesByFromStop[a.id].push({ fromStopId: a.id, toStopId: b.id, ...baseEdge });
      edgesByFromStop[b.id].push({ fromStopId: b.id, toStopId: a.id, ...baseEdge });
    }
  }

  return {
    sourceLabel: 'Ugrađeni ZET / HŽPP model',
    isCustom: false,
    loadedSources: ['Ugrađeni ZET / HŽPP'],
    stops,
    stopsById,
    routes,
    routesById,
    edgesByFromStop,
    transfersByStop: buildTransferIndex(stops, 320),
  };
}
