import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Code2,
  Droplets,
  GripHorizontal,
  Maximize2,
  Minimize2,
  Play,
  RotateCcw,
  Save,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { BacktestResult, StrategyPreset } from '../types/market';
import type { SavedPineScript } from '../lib/userStorage';
import type { LivePineIndicatorSession } from './StrategyPanel';
import { STRATEGY_PRESETS } from '../lib/presets';
import { VipBadge } from './VipBadge';
import type { PineCatalogScript } from '../types/access';
import { PineCodeEditor } from './PineCodeEditor';

const OPACITY_STORAGE_KEY = 'ethlab_floating_pine_opacity_v1';

interface FloatingPineEditorProps {
  open: boolean;
  onClose: () => void;
  isDark: boolean;
  isGuestLocked: boolean;
  // Strategy editing state
  script: string;
  onScriptChange: (code: string) => void;
  activePresetId: string;
  onSelectPreset: (preset: StrategyPreset) => void;
  savedScripts: SavedPineScript[];
  activeSavedScriptId: string | null;
  onSelectSavedScript: (saved: SavedPineScript) => void;
  onSaveQuick?: () => void;
  isSavingScript?: boolean;
  saveStatus?: 'saved' | 'unsaved' | 'saving' | 'just_saved';
  // Live backtest vs manual (>= 150K) state
  isLiveBacktestMode: boolean;
  activeCandleCount: number;
  hasPendingBacktest: boolean;
  isRangeRunning: boolean;
  liveStrategyError: string | null;
  result: BacktestResult | null;
  onRunBacktest: () => void;
  onOpenFullMetrics: () => void;
  // Optional built-in indicator live editing mode
  editingIndicator: LivePineIndicatorSession | null;
  onChangeIndicatorPineCode: (code: string) => void;
  onResetIndicatorPineCode: () => void;
  onExitIndicatorPineEdit: () => void;
  onOpenStrategySettings?: () => void;
  // Published Free & VIP Site Scripts Catalog
  catalogScripts?: PineCatalogScript[];
  activeCatalogScriptId?: string | null;
  onSelectCatalogScript?: (script: PineCatalogScript) => void;
}

function readSavedOpacity(): number {
  try {
    const raw = window.localStorage.getItem(OPACITY_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= 0.25 && parsed <= 1) {
      return parsed;
    }
  } catch {
    // ignore storage read errors
  }
  return 0.82;
}

export function FloatingPineEditor({
  open,
  onClose,
  isDark,
  isGuestLocked,
  script,
  onScriptChange,
  activePresetId,
  onSelectPreset,
  savedScripts,
  activeSavedScriptId,
  onSelectSavedScript,
  onSaveQuick,
  isSavingScript = false,
  saveStatus = 'saved',
  isLiveBacktestMode,
  activeCandleCount,
  hasPendingBacktest,
  isRangeRunning,
  liveStrategyError,
  result,
  onRunBacktest,
  onOpenFullMetrics,
  editingIndicator,
  onChangeIndicatorPineCode,
  onResetIndicatorPineCode,
  onExitIndicatorPineEdit,
  onOpenStrategySettings,
  catalogScripts = [],
  activeCatalogScriptId = null,
  onSelectCatalogScript,
}: FloatingPineEditorProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);

  const [bgOpacity, setBgOpacity] = useState<number>(() => readSavedOpacity());
  const [minimized, setMinimized] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 580, h: 460 });

  const dragRef = useRef<{
    startMouseX: number;
    startMouseY: number;
    startX: number;
    startY: number;
  } | null>(null);

  const resizeRef = useRef<{
    startMouseX: number;
    startMouseY: number;
    startW: number;
    startH: number;
    startX: number;
    edge: 'bl' | 'br';
  } | null>(null);

  // Position cleanly near the right edge on first open so chart candles stay visible
  useEffect(() => {
    if (!open) return;
    setPos((prev) => {
      if (prev) return prev;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const defaultW = Math.min(580, Math.max(360, vw - 40));
      setSize((s) => ({ ...s, w: defaultW }));
      return {
        x: Math.max(16, vw - defaultW - 28),
        y: 92,
      };
    });
  }, [open]);

  useEffect(() => {
    try {
      window.localStorage.setItem(OPACITY_STORAGE_KEY, String(bgOpacity));
    } catch {
      // ignore storage write errors
    }
  }, [bgOpacity]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (dragRef.current) {
        const d = dragRef.current;
        const panelW = panelRef.current?.offsetWidth ?? size.w;
        const maxX = Math.max(12, window.innerWidth - Math.min(panelW, window.innerWidth - 24) - 12);
        const maxY = Math.max(12, window.innerHeight - 80);
        const nextX = Math.min(maxX, Math.max(12, d.startX + (e.clientX - d.startMouseX)));
        const nextY = Math.min(maxY, Math.max(12, d.startY + (e.clientY - d.startMouseY)));
        setPos({ x: nextX, y: nextY });
        return;
      }

      if (resizeRef.current) {
        const r = resizeRef.current;
        const maxW = Math.min(960, window.innerWidth - 24);
        const maxH = Math.max(320, Math.floor(window.innerHeight * 0.84));
        const dx = e.clientX - r.startMouseX;
        const dy = e.clientY - r.startMouseY;
        const nextH = Math.min(maxH, Math.max(280, r.startH + dy));

        if (r.edge === 'br') {
          const nextW = Math.min(maxW, Math.max(380, r.startW + dx));
          setSize({ w: nextW, h: nextH });
        } else {
          const rawW = r.startW - dx;
          const nextW = Math.min(maxW, Math.max(380, rawW));
          const deltaW = nextW - r.startW;
          const nextX = Math.max(12, r.startX - deltaW);
          setSize({ w: nextW, h: nextH });
          setPos((prev) => (prev ? { ...prev, x: nextX } : { x: nextX, y: 92 }));
        }
      }
    };

    const onPointerUp = () => {
      dragRef.current = null;
      resizeRef.current = null;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [size.w]);

  const isIndicatorMode = Boolean(editingIndicator);
  const editorCode = editingIndicator ? editingIndicator.code : script;
  const activeError = isIndicatorMode ? editingIndicator?.error ?? null : liveStrategyError;

  const activeStrategyLabel = useMemo(() => {
    if (activeSavedScriptId) {
      const found = savedScripts.find((s) => s.id === activeSavedScriptId);
      if (found) return found.name;
    }
    const preset = STRATEGY_PRESETS.find((p) => p.id === activePresetId);
    return preset?.name ?? 'استراتژی سفارشی';
  }, [activeSavedScriptId, savedScripts, activePresetId]);

  if (!open) return null;

  const leftPx = pos?.x ?? 24;
  const topPx = pos?.y ?? 92;
  const opacityPct = Math.round(bgOpacity * 100);

  // Translucent glass surface that keeps chart visible underneath while preserving crisp text contrast
  const surfaceBg = isDark
    ? `rgba(11, 16, 28, ${bgOpacity.toFixed(2)})`
    : `rgba(255, 255, 255, ${bgOpacity.toFixed(2)})`;
  const editorBg = isDark
    ? `rgba(8, 12, 22, ${Math.min(0.95, bgOpacity * 0.78).toFixed(2)})`
    : `rgba(248, 250, 252, ${Math.min(0.95, bgOpacity * 0.82).toFixed(2)})`;
  const chromeBg = isDark
    ? `rgba(15, 22, 38, ${Math.min(0.96, bgOpacity + 0.06).toFixed(2)})`
    : `rgba(241, 245, 249, ${Math.min(0.96, bgOpacity + 0.06).toFixed(2)})`;

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('input') || target.closest('select')) return;
    const currentPos = pos ?? { x: 24, y: 92 };
    dragRef.current = {
      startMouseX: e.clientX,
      startMouseY: e.clientY,
      startX: currentPos.x,
      startY: currentPos.y,
    };
  };

  const handleResizePointerDown = (edge: 'bl' | 'br') => (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const currentPos = pos ?? { x: 24, y: 92 };
    resizeRef.current = {
      startMouseX: e.clientX,
      startMouseY: e.clientY,
      startW: size.w,
      startH: size.h,
      startX: currentPos.x,
      edge,
    };
  };

  const metrics = result?.metrics;
  const isStrategyEditable = !isGuestLocked || isIndicatorMode;

  const selectValue = activeSavedScriptId
    ? `saved:${activeSavedScriptId}`
    : activeCatalogScriptId
    ? `catalog:${activeCatalogScriptId}`
    : `preset:${activePresetId}`;

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="پنجره شناور ویرایشگر پاین‌اسکریپت"
      style={{
        transform: `translate3d(${leftPx}px, ${topPx}px, 0)`,
        width: minimized ? 360 : size.w,
        height: minimized ? 'auto' : size.h,
        backgroundColor: surfaceBg,
      }}
      className="fixed top-0 left-0 z-50 max-w-[calc(100vw-24px)] max-h-[calc(100vh-24px)] flex flex-col rounded-xl border border-slate-300/80 dark:border-[#2A3955]/90 backdrop-blur-md text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden"
    >
      {/* Draggable Header with Opacity Slider */}
      <div
        onPointerDown={handleHeaderPointerDown}
        style={{ backgroundColor: chromeBg }}
        className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-200/80 dark:border-[#1F2C43] cursor-move select-none shrink-0"
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <Code2
            className={`w-4 h-4 shrink-0 ${
              isIndicatorMode
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-blue-600 dark:text-blue-400'
            }`}
          />
          <span className="text-xs font-semibold text-slate-900 dark:text-white whitespace-nowrap truncate">
            {isIndicatorMode
              ? `اندیکاتور ${editingIndicator?.shortName}`
              : `پاین‌اسکریپت · ${activeStrategyLabel}`}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Adjustable Transparency Control */}
          <label
            className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap"
            title="تنظیم شفافیت پنجره شناور"
          >
            <Droplets className="w-3.5 h-3.5 text-blue-500 shrink-0" />
            <input
              type="range"
              dir="ltr"
              min={25}
              max={100}
              step={1}
              value={opacityPct}
              onChange={(e) => setBgOpacity(Number(e.target.value) / 100)}
              aria-label="تنظیم شفافیت پنجره پاین‌اسکریپت"
              className="w-16 sm:w-20 h-1 accent-blue-500 cursor-pointer"
            />
            <span dir="ltr" className="font-mono-num text-[10px] w-7 text-left text-slate-500 dark:text-slate-400">
              {opacityPct}%
            </span>
          </label>

          {!isIndicatorMode && onOpenStrategySettings && (
            <button
              type="button"
              onClick={onOpenStrategySettings}
              title="باز کردن پنجره شناور تنظیمات پارامترها و آلارم استراتژی"
              className="px-2 py-1 rounded-md border border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3 h-3" />
              تنظیمات
            </button>
          )}

          <button
            type="button"
            onClick={() => setMinimized((m) => !m)}
            title={minimized ? 'باز کردن ویرایشگر' : 'جمع کردن موقت'}
            aria-label={minimized ? 'باز کردن ویرایشگر' : 'جمع کردن موقت'}
            className="p-1 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-700/50 transition-colors"
          >
            {minimized ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="بستن پنجره پاین‌اسکریپت شناور"
            className="p-1 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-700/50 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {!minimized && (
        <>
          {/* Mode Selector + Live Execution Status Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200/70 dark:border-[#1E2A40] text-[11px] shrink-0">
            {isIndicatorMode ? (
              <div className="flex items-center justify-between gap-2 w-full">
                <div className="flex items-center gap-2 min-w-0 text-emerald-700 dark:text-emerald-300">
                  <span className="truncate font-medium">
                    ویرایش زنده اندیکاتور ({editingIndicator?.nameFa})
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={!editingIndicator?.isCustomized}
                    onClick={onResetIndicatorPineCode}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300/80 dark:border-slate-600 text-[11px] text-slate-700 dark:text-slate-200 hover:border-amber-500/60 disabled:opacity-40 transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    پیش‌فرض
                  </button>
                  <button
                    type="button"
                    onClick={onExitIndicatorPineEdit}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-blue-600/15 border border-blue-500/40 text-blue-700 dark:text-blue-300 hover:bg-blue-600/25 font-medium transition-colors whitespace-nowrap"
                  >
                    بازگشت به استراتژی
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2 min-w-0">
                  <select
                    value={selectValue}
                    disabled={isGuestLocked}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val.startsWith('saved:')) {
                        const id = val.slice(6);
                        const found = savedScripts.find((s) => s.id === id);
                        if (found) onSelectSavedScript(found);
                      } else if (val.startsWith('catalog:')) {
                        const id = val.slice(8);
                        const found = catalogScripts.find((s) => s.id === id);
                        if (found && onSelectCatalogScript) onSelectCatalogScript(found);
                      } else if (val.startsWith('preset:')) {
                        const id = val.slice(7);
                        const found = STRATEGY_PRESETS.find((p) => p.id === id);
                        if (found) onSelectPreset(found);
                      }
                    }}
                    aria-label="انتخاب استراتژی"
                    className="max-w-[200px] px-2 py-1 rounded-md border border-slate-300/80 dark:border-[#24324B] bg-white/75 dark:bg-[#0D1322]/85 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500 disabled:opacity-55"
                  >
                    <optgroup label="استراتژی‌های آماده">
                      {STRATEGY_PRESETS.map((p) => (
                        <option key={p.id} value={`preset:${p.id}`}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                    {catalogScripts.length > 0 && (
                      <optgroup label="اسکریپت‌های منتشرشده سایت">
                        {catalogScripts.map((sc) => (
                          <option key={sc.id} value={`catalog:${sc.id}`}>
                            {`[v${sc.pineVersion}] ${sc.name}${sc.accessTier === 'vip' ? ' (VIP)' : ' (رایگان)'}`}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {savedScripts.length > 0 && (
                      <optgroup label="استراتژی‌های ذخیره‌شده من">
                        {savedScripts.map((s) => (
                          <option key={s.id} value={`saved:${s.id}`}>
                            {s.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>

                  {isGuestLocked && <VipBadge compact />}
                </div>

                {/* Live / Manual Threshold Status (clean unboxed text) */}
                <div className="flex items-center gap-2 text-[11px] min-w-0">
                  {isLiveBacktestMode ? (
                    <span className="text-emerald-700 dark:text-emerald-400 font-medium whitespace-nowrap">
                      اعمال و بکتست لایو فعال · {activeCandleCount.toLocaleString('en-US')} کندل
                    </span>
                  ) : (
                    <span className="text-amber-700 dark:text-amber-400 font-medium whitespace-nowrap">
                      بازه ≥ ۱۵۰K ({activeCandleCount.toLocaleString('en-US')}) · بکتست دستی
                    </span>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Inline Error Strip (preserves last valid chart overlays) */}
          {activeError && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-500/15 border-b border-rose-500/35 text-[11px] text-rose-700 dark:text-rose-300 shrink-0">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                خطا در کد (آخرین وضعیت سالم روی چارت حفظ شده): {activeError}
              </span>
            </div>
          )}

          {/* Translucent Smart Pine Script Code Editor (inline error markers + autocomplete) */}
          <div
            style={{ backgroundColor: editorBg }}
            className="flex flex-1 min-h-0 overflow-hidden"
          >
            <PineCodeEditor
              value={editorCode}
              onChange={(nextVal) => {
                if (isIndicatorMode) {
                  onChangeIndicatorPineCode(nextVal);
                } else if (!isGuestLocked) {
                  onScriptChange(nextVal);
                }
              }}
              disabled={!isStrategyEditable}
              externalError={activeError}
              compact
              minHeightClass="min-h-0 h-full"
              ariaLabel="کد پاین‌اسکریپت در پنجره شناور"
              onRunShortcut={!isIndicatorMode ? onRunBacktest : undefined}
              onSaveShortcut={!isIndicatorMode && onSaveQuick ? onSaveQuick : undefined}
            />
          </div>

          {/* Footer: Live Strategy Metrics + Manual Backtest Trigger (>= 150K) */}
          <div
            style={{ backgroundColor: chromeBg }}
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-t border-slate-200/80 dark:border-[#1F2C43] shrink-0"
          >
            {isIndicatorMode ? (
              <div className="flex items-center justify-between w-full text-[11px] text-slate-600 dark:text-slate-300">
                <span>تغییرات کد اندیکاتور به‌صورت زنده روی چارت رسم می‌شود</span>
                <span dir="ltr" className="font-mono-num text-[10px] text-slate-400">
                  Pine Script v5
                </span>
              </div>
            ) : (
              <>
                {/* Compact Live Tabular Metrics */}
                <div
                  className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-num transition-opacity ${
                    hasPendingBacktest && !isLiveBacktestMode ? 'opacity-55' : 'opacity-100'
                  }`}
                >
                  {metrics ? (
                    <>
                      <span
                        className={
                          metrics.netProfitPct >= 0
                            ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                            : 'text-rose-600 dark:text-rose-400 font-semibold'
                        }
                      >
                        سود: {metrics.netProfitPct >= 0 ? '+' : ''}
                        {metrics.netProfitPct.toFixed(2)}%
                      </span>
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span className="text-slate-700 dark:text-slate-200">
                        برد: {metrics.winRate.toFixed(1)}%
                      </span>
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span className="text-slate-700 dark:text-slate-200">
                        معاملات: {metrics.totalTrades}
                      </span>
                      <span className="text-slate-400 hidden sm:inline" aria-hidden="true">·</span>
                      <span className="text-slate-600 dark:text-slate-300 hidden sm:inline">
                        PF: {Number.isFinite(metrics.profitFactor) ? metrics.profitFactor.toFixed(2) : '∞'}
                      </span>
                      <span className="text-slate-400 hidden md:inline" aria-hidden="true">·</span>
                      <span className="text-rose-600 dark:text-rose-400 hidden md:inline">
                        DD: -{metrics.maxDrawdownPct.toFixed(1)}%
                      </span>
                    </>
                  ) : (
                    <span className="text-slate-500 dark:text-slate-400">
                      آماده برای اجرای بکتست
                    </span>
                  )}
                </div>

                {/* Action Buttons */}
                <div className="flex items-center gap-1.5 shrink-0">
                  {onSaveQuick && !isGuestLocked && (
                    <button
                      type="button"
                      disabled={isSavingScript}
                      onClick={onSaveQuick}
                      title="ذخیره سریع استراتژی (Ctrl+S)"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300/80 dark:border-[#24324B] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-emerald-500/60 hover:text-emerald-600 dark:hover:text-emerald-400 disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      <Save className="w-3 h-3" />
                      <span>{saveStatus === 'just_saved' ? 'ذخیره شد' : 'ذخیره'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isGuestLocked}
                    onClick={onOpenFullMetrics}
                    title="مشاهده آمار و نمودار کامل بکتست"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300/80 dark:border-[#24324B] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-blue-500/60 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    <BarChart3 className="w-3 h-3" />
                    <span>آمار</span>
                  </button>

                  <button
                    type="button"
                    disabled={isGuestLocked || isRangeRunning}
                    onClick={onRunBacktest}
                    title="اجرای بکتست روی بازه فعلی (Ctrl+Enter)"
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap disabled:opacity-55 ${
                      hasPendingBacktest && !isLiveBacktestMode
                        ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-sm'
                        : 'bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/40 text-blue-700 dark:text-blue-300'
                    }`}
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>
                      {isRangeRunning
                        ? 'در حال اجرا...'
                        : hasPendingBacktest && !isLiveBacktestMode
                        ? 'اجرای بکتست'
                        : 'بکتست'}
                    </span>
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Bottom-Left & Bottom-Right Resize Grips */}
          <div
            onPointerDown={handleResizePointerDown('bl')}
            title="تغییر اندازه پنجره"
            className="absolute bottom-0 left-0 w-3.5 h-3.5 cursor-nesw-resize"
          />
          <div
            onPointerDown={handleResizePointerDown('br')}
            title="تغییر اندازه پنجره"
            className="absolute bottom-0 right-0 w-3.5 h-3.5 cursor-nwse-resize"
          />
        </>
      )}
    </div>
  );
}
