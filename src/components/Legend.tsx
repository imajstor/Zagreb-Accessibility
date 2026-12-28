import { EyeOff, GripHorizontal, List, RotateCcw } from 'lucide-react';
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react';
import { BAND_SWATCH_CLASSES, formatAreaHr, getActiveBands } from '../lib/bands';
import type { BandAreaStat } from '../lib/types';

interface LegendProps {
  maxMinutes: number;
  opacity: number;
  activeModeLabel: string;
  bandStats?: BandAreaStat[];
  totalAreaKm2?: number;
  isFocusedMode?: boolean;
  offsetForRightDrawer?: boolean;
  onResetFocus?: () => void;
}

interface DragOrigin {
  pointerId: number;
  startX: number;
  startY: number;
  originLeft: number;
  originTop: number;
  width: number;
  height: number;
  parentWidth: number;
  parentHeight: number;
}

const EDGE_MARGIN_PX = 8;

function clampPosition(
  left: number,
  top: number,
  width: number,
  height: number,
  parentWidth: number,
  parentHeight: number
): { left: number; top: number } {
  const maxLeft = Math.max(EDGE_MARGIN_PX, parentWidth - width - EDGE_MARGIN_PX);
  const maxTop = Math.max(EDGE_MARGIN_PX, parentHeight - height - EDGE_MARGIN_PX);
  return {
    left: Math.min(Math.max(EDGE_MARGIN_PX, left), maxLeft),
    top: Math.min(Math.max(EDGE_MARGIN_PX, top), maxTop),
  };
}

/** Pomična i sklopiva legenda s 5-minutnim intervalima i sažetkom površine po zonama */
export function Legend({
  maxMinutes,
  opacity,
  activeModeLabel,
  bandStats,
  totalAreaKm2,
  isFocusedMode = false,
  onResetFocus,
}: LegendProps) {
  const [hidden, setHidden] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const asideRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<DragOrigin | null>(null);

  const bands = getActiveBands(maxMinutes);
  const rows: BandAreaStat[] =
    bandStats && bandStats.length > 0
      ? bandStats
      : bands.map((band) => ({ band, areaKm2: 0, cumulativeKm2: 0 }));
  const computedTotal =
    totalAreaKm2 ??
    (rows.length > 0 ? rows[rows.length - 1].cumulativeKm2 : 0);
  const hasAreaData = Boolean(bandStats && bandStats.length > 0);

  const opacityClass =
    opacity <= 0.35
      ? 'opacity-50'
      : opacity <= 0.55
      ? 'opacity-70'
      : opacity <= 0.75
      ? 'opacity-85'
      : 'opacity-100';

  // Održi legendu unutar vidljivih granica pri promjeni veličine prozora
  useEffect(() => {
    const handleResize = () => {
      setPosition((prev) => {
        if (!prev) return null;
        const el = asideRef.current;
        const parent = el?.parentElement;
        if (!el || !parent) return prev;
        return clampPosition(
          prev.left,
          prev.top,
          el.offsetWidth,
          el.offsetHeight,
          parent.clientWidth,
          parent.clientHeight
        );
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const handleDragStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const el = asideRef.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;

    const elRect = el.getBoundingClientRect();
    const parentRect = parent.getBoundingClientRect();
    const originLeft = elRect.left - parentRect.left;
    const originTop = elRect.top - parentRect.top;

    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originLeft,
      originTop,
      width: elRect.width,
      height: elRect.height,
      parentWidth: parentRect.width,
      parentHeight: parentRect.height,
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Zanemari ako preglednik ne podržava capture u testnom okruženju
    }
    setIsDragging(true);
    setPosition(
      clampPosition(
        originLeft,
        originTop,
        elRect.width,
        elRect.height,
        parentRect.width,
        parentRect.height
      )
    );
  };

  const handleDragMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const nextLeft = drag.originLeft + (e.clientX - drag.startX);
    const nextTop = drag.originTop + (e.clientY - drag.startY);
    setPosition(
      clampPosition(
        nextLeft,
        nextTop,
        drag.width,
        drag.height,
        drag.parentWidth,
        drag.parentHeight
      )
    );
  };

  const handleDragEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Zanemari ako je capture već oslobođen
    }
    setIsDragging(false);
  };

  if (hidden) {
    return (
      <button
        type="button"
        onClick={() => setHidden(false)}
        data-testid="legend-show-button"
        aria-label="Prikaži legendu vremena putovanja"
        className="pointer-events-auto absolute bottom-7 left-3 z-[800] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white/95 px-3 py-2 text-xs font-semibold text-slate-800 shadow-sm backdrop-blur-[2px] transition-colors hover:border-[#0B57D0] hover:text-[#0B57D0] focus-visible:outline-2 focus-visible:outline-[#0B57D0] sm:bottom-8 sm:left-4 dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-100 dark:hover:border-blue-400 dark:hover:text-blue-300"
      >
        <List className="h-3.5 w-3.5 shrink-0" />
        <span>Legenda</span>
      </button>
    );
  }

  return (
    <aside
      ref={asideRef}
      aria-label="Legenda vremena putovanja"
      data-testid="map-legend"
      style={position ? { left: `${position.left}px`, top: `${position.top}px` } : undefined}
      className={`pointer-events-auto absolute z-[800] w-[268px] rounded-lg border border-slate-200 bg-white/95 text-slate-900 shadow-sm backdrop-blur-[2px] sm:w-[292px] dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-100 ${
        position ? '' : 'bottom-7 left-3 sm:bottom-8 sm:left-4'
      } ${isDragging ? 'shadow-md ring-1 ring-[#0B57D0]/30 dark:ring-blue-400/35' : ''}`}
    >
      {/* Zaglavlje s ručicom za premještanje i gumbima za vraćanje položaja i skrivanje */}
      <div className="flex items-center justify-between gap-1 border-b border-slate-100 px-2.5 py-1.5 dark:border-slate-800">
        <div
          role="presentation"
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          onDoubleClick={() => setPosition(null)}
          data-testid="legend-drag-handle"
          title="Povucite za premještanje legende (dvoklik vraća zadani položaj)"
          className="flex min-w-0 flex-1 cursor-grab touch-none items-center gap-1.5 rounded px-1 py-0.5 select-none active:cursor-grabbing"
        >
          <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
          <span className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
            Vrijeme i površina zona
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {position && (
            <button
              type="button"
              onClick={() => setPosition(null)}
              data-testid="legend-reset-position"
              title="Vrati legendu u donji lijevi kut"
              aria-label="Vrati legendu na zadani položaj"
              className="flex h-6 w-6 items-center justify-center rounded text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-[#0B57D0] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setHidden(true)}
            data-testid="legend-hide-button"
            title="Sakrij legendu"
            aria-label="Sakrij legendu"
            className="flex h-6 w-6 items-center justify-center rounded text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-[#0B57D0] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <EyeOff className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="px-3 py-2">
        <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] leading-snug">
          <span
            data-testid="legend-active-modes"
            title={activeModeLabel}
            className={`min-w-0 truncate ${
              isFocusedMode
                ? 'font-semibold text-[#0B57D0] dark:text-blue-400'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            {activeModeLabel}
          </span>
          {isFocusedMode && onResetFocus && (
            <button
              type="button"
              onClick={onResetFocus}
              data-testid="legend-reset-mode"
              className="shrink-0 font-semibold whitespace-nowrap text-[#0B57D0] underline underline-offset-2 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-[#0B57D0] dark:text-blue-400"
            >
              Prikaži sve
            </button>
          )}
        </div>

        <div className="max-h-52 overflow-y-auto pr-0.5 sm:max-h-72 lg:max-h-[min(46vh,380px)]">
          <table className="w-full text-xs" data-testid="legend-zone-summary">
            <thead className="sticky top-0 bg-white/95 dark:bg-slate-900/95">
              <tr className="border-b border-slate-200 text-[10px] font-medium text-slate-500 dark:border-slate-700 dark:text-slate-400">
                <th className="pb-1 text-left font-medium">Interval</th>
                {hasAreaData && (
                  <>
                    <th className="pb-1 text-right font-medium">Pojas</th>
                    <th className="pb-1 text-right font-medium">Ukupno</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100/90 dark:divide-slate-800/70">
              {rows.map((row) => (
                <tr key={row.band.index}>
                  <td className="py-1 pr-2 text-slate-700 dark:text-slate-200">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className={`inline-block h-3 w-3 shrink-0 rounded-[2px] border border-black/15 dark:border-white/20 ${
                          BAND_SWATCH_CLASSES[row.band.index] ?? 'bg-slate-500'
                        } ${opacityClass}`}
                        aria-hidden="true"
                      />
                      <span className="font-mono text-[11px] tabular-nums whitespace-nowrap">
                        {row.band.label}
                      </span>
                    </span>
                  </td>
                  {hasAreaData && (
                    <>
                      <td className="py-1 px-1 text-right font-mono text-[11px] tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-300">
                        {formatAreaHr(row.areaKm2)}
                      </td>
                      <td className="py-1 pl-1 text-right font-mono text-[11px] font-semibold tabular-nums whitespace-nowrap text-slate-900 dark:text-white">
                        {formatAreaHr(row.cumulativeKm2)}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-1.5 text-[10px] dark:border-slate-800">
          <span className="truncate text-slate-500 dark:text-slate-400">
            Kliknite zonu za rutu
          </span>
          {hasAreaData && (
            <span
              className="shrink-0 font-mono font-semibold tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-200"
              data-testid="legend-total-area"
            >
              Ukupno: {formatAreaHr(computedTotal)}
            </span>
          )}
        </div>
      </div>
    </aside>
  );
}
