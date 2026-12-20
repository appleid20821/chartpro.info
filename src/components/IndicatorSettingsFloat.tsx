import { useEffect, useRef, useState } from 'react';
import {
  Code2,
  Eye,
  EyeOff,
  GripHorizontal,
  Minus,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  getIndicatorDefinition,
  type ActiveIndicatorConfig,
} from '../lib/technicalIndicators';

const STYLE_COLORS = [
  '#38BDF8',
  '#3B82F6',
  '#8B5CF6',
  '#A855F7',
  '#EC4899',
  '#F43F5E',
  '#F97316',
  '#F59E0B',
  '#EAB308',
  '#22C55E',
  '#10B981',
  '#14B8A6',
  '#94A3B8',
  '#FFFFFF',
];

const LINE_WIDTHS: (1 | 2 | 3 | 4)[] = [1, 2, 3, 4];

const LINE_STYLES: { id: 'solid' | 'dashed' | 'dotted'; label: string }[] = [
  { id: 'solid', label: 'ممتد' },
  { id: 'dashed', label: 'خط‌چین' },
  { id: 'dotted', label: 'نقطه‌چین' },
];

interface IndicatorSettingsFloatProps {
  config: ActiveIndicatorConfig | null;
  onClose: () => void;
  onUpdateParams: (id: string, nextParams: Record<string, number>) => void;
  onUpdateStyle: (
    id: string,
    patch: Partial<Pick<ActiveIndicatorConfig, 'color' | 'lineWidth' | 'lineStyle'>>
  ) => void;
  onToggleVisible: (id: string) => void;
  onReset: (id: string) => void;
  onRemove: (id: string) => void;
  onEditPine?: (id: string) => void;
}

export function IndicatorSettingsFloat({
  config,
  onClose,
  onUpdateParams,
  onUpdateStyle,
  onToggleVisible,
  onReset,
  onRemove,
  onEditPine,
}: IndicatorSettingsFloatProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const dragStateRef = useRef<{
    startMouseX: number;
    startMouseY: number;
    startX: number;
    startY: number;
  } | null>(null);

  // Position cleanly near the right edge on first open so the central chart stays unobstructed
  useEffect(() => {
    if (!config) return;
    setPos((prev) => {
      if (prev) return prev;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const panelW = 320;
      return {
        x: Math.max(16, vw - panelW - 24),
        y: 112,
      };
    });
  }, [config]);

  useEffect(() => {
    if (!config) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [config, onClose]);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const panelW = panelRef.current?.offsetWidth ?? 320;
      const panelH = panelRef.current?.offsetHeight ?? 360;
      const maxX = Math.max(12, window.innerWidth - panelW - 12);
      const maxY = Math.max(12, window.innerHeight - Math.min(panelH, 160) - 12);
      const nextX = Math.min(maxX, Math.max(12, drag.startX + (e.clientX - drag.startMouseX)));
      const nextY = Math.min(maxY, Math.max(12, drag.startY + (e.clientY - drag.startMouseY)));
      setPos({ x: nextX, y: nextY });
    };

    const onPointerUp = () => {
      dragStateRef.current = null;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  if (!config) return null;
  const def = getIndicatorDefinition(config.id);
  if (!def) return null;

  const activeColor = config.color ?? def.accentColor;
  const activeLineWidth = config.lineWidth ?? 2;
  const activeLineStyle = config.lineStyle ?? 'solid';
  const showLineControls = def.id !== 'psar' && def.id !== 'ao';
  const showColorControl = def.id !== 'supertrend' && def.id !== 'psar' && def.id !== 'ao';

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const currentPos = pos ?? { x: 24, y: 112 };
    dragStateRef.current = {
      startMouseX: e.clientX,
      startMouseY: e.clientY,
      startX: currentPos.x,
      startY: currentPos.y,
    };
  };

  const clampParam = (val: number, min: number, max: number, step: number): number => {
    const clamped = Math.min(max, Math.max(min, val));
    if (step >= 1) return Math.round(clamped);
    const decimals = String(step).split('.')[1]?.length ?? 2;
    return Number(clamped.toFixed(decimals));
  };

  const leftPx = pos?.x ?? 24;
  const topPx = pos?.y ?? 112;

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={`تنظیمات ${def.shortName}`}
      style={{ transform: `translate3d(${leftPx}px, ${topPx}px, 0)` }}
      className="fixed top-0 left-0 z-50 w-[320px] max-w-[calc(100vw-24px)] rounded-xl border border-slate-200 dark:border-[#243047] bg-white/95 dark:bg-[#0F1523]/95 backdrop-blur-md text-slate-900 dark:text-slate-100 shadow-2xl select-none"
    >
      {/* Draggable Floating Header */}
      <div
        onPointerDown={handleHeaderPointerDown}
        className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-200 dark:border-[#1E2636] cursor-move"
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span
            className="w-2.5 h-2.5 rounded-xs shrink-0"
            style={{ backgroundColor: activeColor }}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span dir="ltr" className="text-xs font-semibold font-mono-num text-slate-900 dark:text-white">
                {def.shortName}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {def.nameFa}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onToggleVisible(config.id)}
            title={config.visible ? 'مخفی کردن روی چارت' : 'نمایش روی چارت'}
            className={`p-1 rounded-md transition-colors ${
              config.visible
                ? 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1A2233]'
                : 'text-amber-500 bg-amber-500/10'
            }`}
          >
            {config.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن پنجره تنظیمات"
            className="p-1 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1A2233] transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Live Controls Body */}
      <div className="p-3.5 space-y-4 max-h-[70vh] overflow-y-auto">
        {/* Parameters Section */}
        {def.params.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span className="font-medium text-slate-700 dark:text-slate-200">پارامترها</span>
              <span>اعمال لحظه‌ای روی چارت</span>
            </div>

            {def.params.map((spec) => {
              const currentVal = config.params[spec.key] ?? spec.defaultValue;
              const sliderMax = Math.min(spec.max, spec.defaultValue <= 50 ? Math.max(100, spec.defaultValue * 4) : spec.max);
              const handleSet = (raw: number) => {
                if (!Number.isFinite(raw)) return;
                const next = clampParam(raw, spec.min, spec.max, spec.step);
                onUpdateParams(config.id, { ...config.params, [spec.key]: next });
              };

              return (
                <div key={spec.key} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-slate-700 dark:text-slate-300">{spec.label}</span>
                    <div className="inline-flex items-center gap-1" dir="ltr">
                      <button
                        type="button"
                        onClick={() => handleSet(currentVal - spec.step)}
                        disabled={currentVal <= spec.min}
                        aria-label="کاهش"
                        className="p-1 rounded border border-slate-200 dark:border-[#1E2636] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2233] disabled:opacity-35 transition-colors"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <input
                        type="number"
                        min={spec.min}
                        max={spec.max}
                        step={spec.step}
                        value={currentVal}
                        onChange={(e) => {
                          const parsed = parseFloat(e.target.value);
                          if (Number.isFinite(parsed)) handleSet(parsed);
                        }}
                        className="w-16 px-1.5 py-0.5 text-center text-xs font-mono-num rounded border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
                      />
                      <button
                        type="button"
                        onClick={() => handleSet(currentVal + spec.step)}
                        disabled={currentVal >= spec.max}
                        aria-label="افزایش"
                        className="p-1 rounded border border-slate-200 dark:border-[#1E2636] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2233] disabled:opacity-35 transition-colors"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  <input
                    type="range"
                    dir="ltr"
                    min={spec.min}
                    max={sliderMax}
                    step={spec.step}
                    value={Math.min(sliderMax, currentVal)}
                    onChange={(e) => handleSet(parseFloat(e.target.value))}
                    className="w-full h-1.5 accent-blue-500 cursor-pointer"
                  />
                </div>
              );
            })}
          </div>
        )}

        {/* Live Appearance / Style Section */}
        {(showColorControl || showLineControls) && (
          <div className={`space-y-3 ${def.params.length > 0 ? 'pt-3 border-t border-slate-200/80 dark:border-[#1E2636]' : ''}`}>
            <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-200">
              ظاهر و استایل خط
            </span>

            {showColorControl && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>رنگ اصلی</span>
                  <span dir="ltr" className="font-mono-num text-[10px]">
                    {activeColor.toUpperCase()}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {STYLE_COLORS.map((hex) => {
                    const selected = activeColor.toLowerCase() === hex.toLowerCase();
                    return (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => onUpdateStyle(config.id, { color: hex })}
                        aria-label={`رنگ ${hex}`}
                        style={{ backgroundColor: hex }}
                        className={`w-5 h-5 rounded-md border transition-transform ${
                          selected
                            ? 'scale-110 ring-2 ring-blue-500 ring-offset-1 ring-offset-white dark:ring-offset-[#0F1523] border-white'
                            : 'border-slate-300 dark:border-slate-700 hover:scale-105'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>
            )}

            {showLineControls && (
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    ضخامت خط
                  </span>
                  <div className="grid grid-cols-4 gap-1">
                    {LINE_WIDTHS.map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => onUpdateStyle(config.id, { lineWidth: w })}
                        className={`py-1 text-[11px] font-mono-num rounded border transition-colors ${
                          activeLineWidth === w
                            ? 'border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-400 font-semibold'
                            : 'border-slate-200 dark:border-[#1E2636] text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1A2233]'
                        }`}
                      >
                        {w}px
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    نوع خط
                  </span>
                  <div className="grid grid-cols-3 gap-1">
                    {LINE_STYLES.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => onUpdateStyle(config.id, { lineStyle: st.id })}
                        className={`py-1 text-[10px] rounded border transition-colors whitespace-nowrap ${
                          activeLineStyle === st.id
                            ? 'border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-400 font-semibold'
                            : 'border-slate-200 dark:border-[#1E2636] text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1A2233]'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="flex items-center justify-between gap-1.5 px-3.5 py-2.5 border-t border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#0B101C]/80 rounded-b-xl">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onReset(config.id)}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-[#1E2636] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2233] transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3 h-3" />
            پیش‌فرض
          </button>

          {onEditPine && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onEditPine(config.id);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/15 transition-colors whitespace-nowrap"
            >
              <Code2 className="w-3 h-3" />
              ادیت Pine
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            onRemove(config.id);
            onClose();
          }}
          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors whitespace-nowrap"
        >
          <Trash2 className="w-3 h-3" />
          حذف
        </button>
      </div>
    </div>
  );
}
