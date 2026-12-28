import {
  BAJS_COLOR,
  MODE_LABELS,
  ROUTE_BADGE_SOLID_CLASSES,
  ROUTE_MODE_COLORS,
  ROUTE_WAYPOINT_BORDER_CLASSES,
  TRANSIT_BADGE_CLASSES,
  TRANSIT_DOT_CLASSES,
  TRANSIT_LINE_COLORS,
} from './bands';
import type {
  BuiltinTransitMode,
  CustomGtfsSystemMeta,
  CustomTransitMode,
  SharedTransitMode,
  TransitMode,
  TransportMode,
} from './types';

/** Najveći dopušteni broj dodatnih vlastitih GTFS sustava */
export const MAX_CUSTOM_GTFS_SYSTEMS = 10;

/** Najveća dopuštena veličina jedne GTFS ZIP datoteke (60 MB) */
export const MAX_GTFS_UPLOAD_BYTES = 60 * 1024 * 1024;

export interface CustomSystemColorOption {
  key: string;
  label: string;
  hex: string;
  buttonActiveClass: string;
  dotClass: string;
  badgeClass: string;
  solidBadgeClass: string;
  borderClass: string;
  swatchRingClass: string;
}

/** Osam kontrastnih boja za vlastite GTFS sustave (odvojene od tramvaja, autobusa, vlaka i Bajsa) */
export const CUSTOM_SYSTEM_COLORS: readonly CustomSystemColorOption[] = [
  {
    key: 'crimson',
    label: 'Tamnocrvena',
    hex: '#B91C1C',
    buttonActiveClass: 'border-[#B91C1C] bg-[#B91C1C] text-white',
    dotClass: 'bg-[#B91C1C]',
    badgeClass: 'bg-[#B91C1C]/12 text-[#B91C1C] dark:bg-red-500/20 dark:text-red-300',
    solidBadgeClass: 'bg-[#B91C1C] text-white',
    borderClass: 'border-[#B91C1C]',
    swatchRingClass: 'ring-[#B91C1C]',
  },
  {
    key: 'indigo',
    label: 'Indigo',
    hex: '#4338CA',
    buttonActiveClass: 'border-[#4338CA] bg-[#4338CA] text-white',
    dotClass: 'bg-[#4338CA]',
    badgeClass: 'bg-[#4338CA]/12 text-[#4338CA] dark:bg-indigo-500/20 dark:text-indigo-300',
    solidBadgeClass: 'bg-[#4338CA] text-white',
    borderClass: 'border-[#4338CA]',
    swatchRingClass: 'ring-[#4338CA]',
  },
  {
    key: 'teal',
    label: 'Petrolej',
    hex: '#0F766E',
    buttonActiveClass: 'border-[#0F766E] bg-[#0F766E] text-white',
    dotClass: 'bg-[#0F766E]',
    badgeClass: 'bg-[#0F766E]/12 text-[#0F766E] dark:bg-teal-500/20 dark:text-teal-300',
    solidBadgeClass: 'bg-[#0F766E] text-white',
    borderClass: 'border-[#0F766E]',
    swatchRingClass: 'ring-[#0F766E]',
  },
  {
    key: 'orange',
    label: 'Narančasta',
    hex: '#C2410C',
    buttonActiveClass: 'border-[#C2410C] bg-[#C2410C] text-white',
    dotClass: 'bg-[#C2410C]',
    badgeClass: 'bg-[#C2410C]/12 text-[#C2410C] dark:bg-orange-500/20 dark:text-orange-300',
    solidBadgeClass: 'bg-[#C2410C] text-white',
    borderClass: 'border-[#C2410C]',
    swatchRingClass: 'ring-[#C2410C]',
  },
  {
    key: 'magenta',
    label: 'Purpurna',
    hex: '#A21CAF',
    buttonActiveClass: 'border-[#A21CAF] bg-[#A21CAF] text-white',
    dotClass: 'bg-[#A21CAF]',
    badgeClass: 'bg-[#A21CAF]/12 text-[#A21CAF] dark:bg-fuchsia-500/20 dark:text-fuchsia-300',
    solidBadgeClass: 'bg-[#A21CAF] text-white',
    borderClass: 'border-[#A21CAF]',
    swatchRingClass: 'ring-[#A21CAF]',
  },
  {
    key: 'olive',
    label: 'Maslinasta',
    hex: '#4D7C0F',
    buttonActiveClass: 'border-[#4D7C0F] bg-[#4D7C0F] text-white',
    dotClass: 'bg-[#4D7C0F]',
    badgeClass: 'bg-[#4D7C0F]/12 text-[#4D7C0F] dark:bg-lime-500/20 dark:text-lime-300',
    solidBadgeClass: 'bg-[#4D7C0F] text-white',
    borderClass: 'border-[#4D7C0F]',
    swatchRingClass: 'ring-[#4D7C0F]',
  },
  {
    key: 'cyan',
    label: 'Tirkizna',
    hex: '#0E7490',
    buttonActiveClass: 'border-[#0E7490] bg-[#0E7490] text-white',
    dotClass: 'bg-[#0E7490]',
    badgeClass: 'bg-[#0E7490]/12 text-[#0E7490] dark:bg-cyan-500/20 dark:text-cyan-300',
    solidBadgeClass: 'bg-[#0E7490] text-white',
    borderClass: 'border-[#0E7490]',
    swatchRingClass: 'ring-[#0E7490]',
  },
  {
    key: 'rose',
    label: 'Malina',
    hex: '#BE123C',
    buttonActiveClass: 'border-[#BE123C] bg-[#BE123C] text-white',
    dotClass: 'bg-[#BE123C]',
    badgeClass: 'bg-[#BE123C]/12 text-[#BE123C] dark:bg-rose-500/20 dark:text-rose-300',
    solidBadgeClass: 'bg-[#BE123C] text-white',
    borderClass: 'border-[#BE123C]',
    swatchRingClass: 'ring-[#BE123C]',
  },
];

export const DEFAULT_CUSTOM_SYSTEM_COLOR = CUSTOM_SYSTEM_COLORS[0].hex;

export const BUILTIN_TRANSIT_MODES: readonly BuiltinTransitMode[] = ['tram', 'bus', 'rail'];

export function isBuiltinTransitMode(mode: string): mode is BuiltinTransitMode {
  return mode === 'tram' || mode === 'bus' || mode === 'rail';
}

export function isCustomTransitMode(mode: string): mode is CustomTransitMode {
  return mode.startsWith('custom:') && mode.length > 'custom:'.length;
}

export function isAnyTransitMode(mode: string): mode is TransitMode {
  return isBuiltinTransitMode(mode) || isCustomTransitMode(mode);
}

export function toCustomTransitMode(systemId: string): CustomTransitMode {
  return `custom:${systemId}`;
}

export function getCustomSystemIdFromMode(mode: string): string | null {
  if (!isCustomTransitMode(mode)) return null;
  return mode.slice('custom:'.length);
}

export function isValidCustomSystemId(id: string): boolean {
  return /^[a-z0-9]{8,24}$/.test(id);
}

export function isValidCustomSystemColor(hex: string): boolean {
  const upper = hex.trim().toUpperCase();
  return CUSTOM_SYSTEM_COLORS.some((c) => c.hex.toUpperCase() === upper);
}

export function getCustomColorOption(hex?: string | null): CustomSystemColorOption {
  if (!hex) return CUSTOM_SYSTEM_COLORS[0];
  const upper = hex.trim().toUpperCase();
  return (
    CUSTOM_SYSTEM_COLORS.find((c) => c.hex.toUpperCase() === upper) ?? CUSTOM_SYSTEM_COLORS[0]
  );
}

export function findCustomSystemByMode(
  mode: string,
  customSystems?: readonly CustomGtfsSystemMeta[]
): CustomGtfsSystemMeta | undefined {
  const id = getCustomSystemIdFromMode(mode);
  if (!id || !customSystems) return undefined;
  return customSystems.find((s) => s.id === id);
}

export function getModeLabel(
  mode: TransportMode,
  customSystems?: readonly CustomGtfsSystemMeta[]
): string {
  if (mode in MODE_LABELS) {
    return MODE_LABELS[mode as keyof typeof MODE_LABELS];
  }
  const sys = findCustomSystemByMode(mode, customSystems);
  if (sys) return sys.name;
  const id = getCustomSystemIdFromMode(mode);
  return id ? `Sustav ${id.slice(0, 4).toUpperCase()}` : mode;
}

export function getTransitDotClass(
  mode: SharedTransitMode,
  customSystems?: readonly CustomGtfsSystemMeta[]
): string {
  if (mode in TRANSIT_DOT_CLASSES) {
    return TRANSIT_DOT_CLASSES[mode as keyof typeof TRANSIT_DOT_CLASSES];
  }
  const sys = findCustomSystemByMode(mode, customSystems);
  return getCustomColorOption(sys?.color).dotClass;
}

export function getTransitBadgeClass(
  mode: SharedTransitMode,
  customSystems?: readonly CustomGtfsSystemMeta[]
): string {
  if (mode in TRANSIT_BADGE_CLASSES) {
    return TRANSIT_BADGE_CLASSES[mode as keyof typeof TRANSIT_BADGE_CLASSES];
  }
  const sys = findCustomSystemByMode(mode, customSystems);
  return getCustomColorOption(sys?.color).badgeClass;
}

export function getRouteBadgeSolidClass(
  mode: TransportMode,
  customSystems?: readonly CustomGtfsSystemMeta[]
): string {
  if (mode in ROUTE_BADGE_SOLID_CLASSES) {
    return ROUTE_BADGE_SOLID_CLASSES[mode as keyof typeof ROUTE_BADGE_SOLID_CLASSES];
  }
  const sys = findCustomSystemByMode(mode, customSystems);
  return getCustomColorOption(sys?.color).solidBadgeClass;
}

export function getRouteWaypointBorderClass(
  mode: TransportMode,
  customSystems?: readonly CustomGtfsSystemMeta[]
): string {
  if (mode in ROUTE_WAYPOINT_BORDER_CLASSES) {
    return ROUTE_WAYPOINT_BORDER_CLASSES[mode as keyof typeof ROUTE_WAYPOINT_BORDER_CLASSES];
  }
  const sys = findCustomSystemByMode(mode, customSystems);
  return getCustomColorOption(sys?.color).borderClass;
}

export function getRouteModeColor(
  mode: TransportMode,
  customSystems?: readonly CustomGtfsSystemMeta[]
): string {
  if (mode in ROUTE_MODE_COLORS) {
    return ROUTE_MODE_COLORS[mode as keyof typeof ROUTE_MODE_COLORS];
  }
  const sys = findCustomSystemByMode(mode, customSystems);
  return sys ? getCustomColorOption(sys.color).hex : BAJS_COLOR;
}

export function getTransitLineColor(
  mode: TransitMode,
  customSystems?: readonly CustomGtfsSystemMeta[]
): string {
  if (mode in TRANSIT_LINE_COLORS) {
    return TRANSIT_LINE_COLORS[mode as keyof typeof TRANSIT_LINE_COLORS];
  }
  const sys = findCustomSystemByMode(mode, customSystems);
  return getCustomColorOption(sys?.color).hex;
}

export function isSafeHttpUrlInput(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function formatBytesHr(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

export function formatIsoDateHr(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('hr-HR', {
      timeZone: 'Europe/Zagreb',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}
