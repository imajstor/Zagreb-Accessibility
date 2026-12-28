import { ChevronDown, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  DEFAULT_ROUTING_CONFIG,
  ROUTING_CONFIG_LIMITS,
  areRoutingConfigsEqual,
  formatNumberHr,
  normalizeRoutingConfig,
} from '../lib/routingConfig';
import type { RoutingConfig } from '../lib/types';

interface RoutingConfigPanelProps {
  config: RoutingConfig;
  onApply: (next: RoutingConfig) => void;
  defaultOpen?: boolean;
  embedded?: boolean;
}

interface ParamFieldMeta {
  key: keyof RoutingConfig;
  label: string;
  unit: string;
  hint: string;
  decimals: number;
}

const PARAM_GROUPS: Array<{ title: string; fields: ParamFieldMeta[] }> = [
  {
    title: '1. Pješačenje',
    fields: [
      {
        key: 'walkSpeedKmh',
        label: 'Brzina pješačenja',
        unit: 'km/h',
        hint: 'Prosječna brzina hoda po gradskoj mreži.',
        decimals: 1,
      },
      {
        key: 'walkFactor',
        label: 'Težinski faktor hoda',
        unit: '×',
        hint: '1 min hoda računa se kao ovoliko min troška (T_perc).',
        decimals: 1,
      },
      {
        key: 'maxWalkBusTramM',
        label: 'Maks. hod bus / tramvaj',
        unit: 'm',
        hint: 'Tvrdi limit pješačenja do i od autobusnog/tramvajskog stajališta.',
        decimals: 0,
      },
      {
        key: 'maxWalkTrainM',
        label: 'Maks. hod vlak',
        unit: 'm',
        hint: 'Tvrdi limit pješačenja do i od željezničke stanice.',
        decimals: 0,
      },
    ],
  },
  {
    title: '2. Javni prijevoz & presjedanja',
    fields: [
      {
        key: 'waitFactor',
        label: 'Težinski faktor čekanja',
        unit: '×',
        hint: 'Psihološki faktor za čekanje vozila na stanici.',
        decimals: 1,
      },
      {
        key: 'transferPenaltyMin',
        label: 'Penal po presjedanju',
        unit: 'min',
        hint: 'Fiksni percipirani trošak (T_perc) za svako presjedanje.',
        decimals: 1,
      },
      {
        key: 'maxTransfers',
        label: 'Maks. broj presjedanja',
        unit: 'presj.',
        hint: 'Najveći dopušteni broj presjedanja u jednoj ruti.',
        decimals: 0,
      },
    ],
  },
  {
    title: '3. Bicikl & Bajs',
    fields: [
      {
        key: 'bikeSpeedKmh',
        label: 'Brzina osobnog bicikla',
        unit: 'km/h',
        hint: 'Prosječna brzina vožnje vlastitim biciklom.',
        decimals: 1,
      },
      {
        key: 'bajsSpeedKmh',
        label: 'Brzina javnog bicikla Bajs',
        unit: 'km/h',
        hint: 'Prosječna brzina vožnje Bajs biciklom.',
        decimals: 1,
      },
      {
        key: 'bajsFixedCostMin',
        label: 'Otključavanje i zaključavanje',
        unit: 'min',
        hint: 'Ukupno fiksno vrijeme za preuzimanje i povrat Bajsa (T_real i T_perc).',
        decimals: 1,
      },
      {
        key: 'bajsMinTripDistM',
        label: 'Minimalna vožnja Bajsom',
        unit: 'm',
        hint: 'Vožnje Bajsom kraće od ovog praga nisu dopuštene.',
        decimals: 0,
      },
      {
        key: 'bajsJgpAccessThresholdM',
        label: 'Prag za Bajs + JGP',
        unit: 'm',
        hint: 'Dopušta kombinaciju samo ako je najbliža JGP stanica dalje od ovog praga.',
        decimals: 0,
      },
    ],
  },
  {
    title: '4. Automobil',
    fields: [
      {
        key: 'carParkingPenaltyMin',
        label: 'Penal parkiranja',
        unit: 'min',
        hint: 'Fiksno vrijeme za traženje parkinga i hod do cilja (T_real i T_perc).',
        decimals: 1,
      },
    ],
  },
];

/** Sklopivi panel za podešavanje svih parametara modela generaliziranog troška (T_perc) */
export function RoutingConfigPanel({
  config,
  onApply,
  defaultOpen = false,
  embedded = false,
}: RoutingConfigPanelProps) {
  const [open, setOpen] = useState(defaultOpen || embedded);
  const [draft, setDraft] = useState<RoutingConfig>(config);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const isDirty = !areRoutingConfigsEqual(draft, config);
  const isDefault = areRoutingConfigsEqual(draft, DEFAULT_ROUTING_CONFIG);

  const updateField = (key: keyof RoutingConfig, rawValue: number) => {
    if (!Number.isFinite(rawValue)) return;
    setDraft((prev) => normalizeRoutingConfig({ ...prev, [key]: rawValue }));
  };

  const handleApply = () => {
    const normalized = normalizeRoutingConfig(draft);
    setDraft(normalized);
    onApply(normalized);
  };

  const handleReset = () => {
    const defaults = { ...DEFAULT_ROUTING_CONFIG };
    setDraft(defaults);
    onApply(defaults);
  };

  const innerContent = (
    <div
      className={
        embedded
          ? 'space-y-4'
          : 'border-t border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'
      }
    >
      <div className={embedded ? 'space-y-4' : 'space-y-4 px-3 py-3'}>
        <p className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
          Rute se biraju minimiziranjem percipiranog troška{' '}
          <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
            T_perc
          </span>
          , dok karta i tablice prikazuju stvarno vrijeme{' '}
          <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
            T_real
          </span>
          .
        </p>

              {PARAM_GROUPS.map((group) => (
                <div
                  key={group.title}
                  className="space-y-2.5 border-t border-slate-100 pt-2.5 first:border-t-0 first:pt-0 dark:border-slate-800"
                >
                  <h3 className="text-[11px] font-bold tracking-tight text-slate-800 dark:text-slate-200">
                    {group.title}
                  </h3>

                  {group.fields.map((field) => {
                    const limit = ROUTING_CONFIG_LIMITS[field.key];
                    const val = draft[field.key];
                    const inputId = `rc-${field.key}`;
                    return (
                      <div key={field.key} className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor={inputId}
                            className="min-w-0 text-[11px] font-medium text-slate-700 dark:text-slate-300"
                          >
                            {field.label}
                          </label>
                          <div className="flex shrink-0 items-center gap-1">
                            <input
                              id={inputId}
                              type="number"
                              min={limit.min}
                              max={limit.max}
                              step={limit.step}
                              value={val}
                              data-testid={`rc-input-${field.key}`}
                              onChange={(e) => {
                                const parsed = Number.parseFloat(e.target.value);
                                if (Number.isFinite(parsed)) updateField(field.key, parsed);
                              }}
                              className="h-7 w-16 rounded border border-slate-300 bg-white px-1.5 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:border-[#0B57D0] focus:outline-none focus:ring-1 focus:ring-[#0B57D0]/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                            />
                            <span className="w-8 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                              {field.unit}
                            </span>
                          </div>
                        </div>

                        <input
                          type="range"
                          aria-label={field.label}
                          data-testid={`rc-slider-${field.key}`}
                          min={limit.min}
                          max={limit.max}
                          step={limit.step}
                          value={val}
                          onChange={(e) => updateField(field.key, Number(e.target.value))}
                          className="iso-slider"
                        />

                        <div className="flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500">
                          <span className="truncate pr-2">{field.hint}</span>
                          <span className="shrink-0 font-mono tabular-nums">
                            {formatNumberHr(limit.min, field.decimals)}–{formatNumberHr(limit.max, field.decimals)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>

            <div
              className={
                embedded
                  ? 'mt-3 flex items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-slate-700'
                  : 'flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3 py-2.5 dark:border-slate-700 dark:bg-slate-800/70'
              }
            >
              <button
                type="button"
                onClick={handleReset}
                disabled={isDefault && areRoutingConfigsEqual(config, DEFAULT_ROUTING_CONFIG)}
                data-testid="routing-config-reset"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Vrati na zadano</span>
              </button>

              <button
                type="button"
                onClick={handleApply}
                data-testid="routing-config-apply"
                className={`inline-flex h-8 items-center justify-center rounded-md px-3 text-[11px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[#0B57D0] ${
                  isDirty
                    ? 'bg-[#0B57D0] text-white hover:bg-[#0948B0]'
                    : 'border border-[#0B57D0]/30 bg-[#0B57D0]/8 text-[#0B57D0] hover:bg-[#0B57D0]/15 dark:border-blue-400/40 dark:bg-blue-500/15 dark:text-blue-300'
                }`}
              >
                {isDirty ? 'Primijeni / Preračunaj' : 'Preračunaj'}
              </button>
            </div>
    </div>
  );

  if (embedded) {
    return (
      <div data-testid="routing-config-panel">
        {innerContent}
      </div>
    );
  }

  return (
    <section
      className="px-5 py-3"
      data-testid="routing-config-panel"
    >
      <div className="overflow-hidden rounded-md border border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/40">
        <button
          type="button"
          aria-expanded={open}
          data-testid="routing-config-toggle"
          onClick={() => setOpen((prev) => !prev)}
          className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100/80 focus-visible:outline-2 focus-visible:outline-[#0B57D0] dark:text-slate-100 dark:hover:bg-slate-800"
        >
          <span className="flex min-w-0 items-center gap-2">
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-[#0B57D0] dark:text-blue-400" />
            <span className="truncate">Postavke generaliziranog troška</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            {isDirty && (
              <span
                className="h-2 w-2 rounded-full bg-amber-500"
                title="Postoje neprimijenjene promjene"
                aria-label="Neprimijenjene promjene"
              />
            )}
            <ChevronDown
              className={`h-4 w-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
            />
          </span>
        </button>

        {open && innerContent}
      </div>
    </section>
  );
}
