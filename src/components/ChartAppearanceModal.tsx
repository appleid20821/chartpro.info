import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  CandlestickChart,
  Circle,
  Crosshair,
  Droplets,
  GripHorizontal,
  Maximize2,
  Minimize2,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import {
  CHART_STYLE_PRESETS,
  DEFAULT_CHART_STYLE,
  type ChartMarkerShape,
  type ChartStyleConfig,
  type TradingExchangeId,
} from '../lib/chartStylePrefs';
import { TRADING_EXCHANGE_META } from '../lib/realtimeTrading';

const STYLE_OPACITY_KEY = 'ethlab_floating_chart_style_opacity_v1';

interface ChartAppearanceModalProps {
  open: boolean;
  onClose: () => void;
  isDark?: boolean;
  config: ChartStyleConfig;
  onChange: (next: ChartStyleConfig) => void;
  onReset: () => void;
  lbankConnected?: boolean;
  mexcConnected?: boolean;
  tabdealConnected?: boolean;
  bingxConnected?: boolean;
  hyperliquidConnected?: boolean;
  initialTab?: StyleTab;
  tabBadgeLabel?: string;
}

export type StyleTab = 'trading' | 'candles' | 'signals' | 'trailing' | 'risk';

const LEVERAGE_PRESETS = [2, 5, 10, 20, 50, 100] as const;
const ORDER_SIZE_PRESETS = ['10', '25', '50', '100', '250'] as const;

const SHAPE_OPTIONS: Array<{
  value: ChartMarkerShape;
  label: string;
  Icon: typeof ArrowUp;
}> = [
  { value: 'arrowUp', label: 'فلش بالا', Icon: ArrowUp },
  { value: 'arrowDown', label: 'فلش پایین', Icon: ArrowDown },
  { value: 'circle', label: 'دایره', Icon: Circle },
  { value: 'square', label: 'مربع', Icon: Square },
];

const QUICK_SWATCHES = [
  '#10B981',
  '#26A69A',
  '#3B82F6',
  '#06B6D4',
  '#F59E0B',
  '#FACC15',
  '#F97316',
  '#F43F5E',
  '#A855F7',
  '#E2E8F0',
];

function readSavedOpacity(): number {
  try {
    const raw = window.localStorage.getItem(STYLE_OPACITY_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= 0.35 && n <= 1) return n;
  } catch {
    // ignore storage errors
  }
  return 0.92;
}

function ColorRow({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (hex: string) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <div className="min-w-0">
        <div className="text-xs font-medium text-slate-800 dark:text-slate-200">{label}</div>
        {hint && <div className="text-[10px] text-slate-500 dark:text-slate-400">{hint}</div>}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <span dir="ltr" className="text-[10px] font-mono text-slate-500 dark:text-slate-400 uppercase">
          {value}
        </span>
        <label className="relative inline-flex items-center justify-center w-7 h-7 rounded-lg border border-slate-300 dark:border-[#2A364F] cursor-pointer overflow-hidden shadow-xs">
          <span className="w-full h-full block" style={{ backgroundColor: value }} />
          <input
            type="color"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="absolute inset-0 opacity-0 cursor-pointer"
          />
        </label>
      </div>
    </div>
  );
}

function MarkerStyleRow({
  label,
  color,
  shape,
  onColorChange,
  onShapeChange,
}: {
  label: string;
  color: string;
  shape: ChartMarkerShape;
  onColorChange: (hex: string) => void;
  onShapeChange: (s: ChartMarkerShape) => void;
}) {
  return (
    <div className="p-2.5 rounded-xl border border-slate-200/80 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#0B0F17]/70 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">{label}</span>
        <div className="flex items-center gap-1.5">
          <span dir="ltr" className="text-[10px] font-mono text-slate-500 uppercase">
            {color}
          </span>
          <label className="relative inline-flex items-center justify-center w-6 h-6 rounded-md border border-slate-300 dark:border-[#2A364F] cursor-pointer overflow-hidden">
            <span className="w-full h-full block" style={{ backgroundColor: color }} />
            <input
              type="color"
              value={color}
              onChange={(e) => onColorChange(e.target.value)}
              className="absolute inset-0 opacity-0 cursor-pointer"
            />
          </label>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1">
          {SHAPE_OPTIONS.map(({ value, label: sLabel, Icon }) => {
            const active = shape === value;
            return (
              <button
                key={value}
                type="button"
                onClick={() => onShapeChange(value)}
                title={sLabel}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium border transition-colors ${
                  active
                    ? 'border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-300'
                    : 'border-slate-200 dark:border-[#243047] bg-white dark:bg-[#111622] text-slate-600 dark:text-slate-400 hover:border-slate-400'
                }`}
              >
                <Icon className="w-3 h-3" style={{ color: active ? color : undefined }} />
                <span>{sLabel}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1">
          {QUICK_SWATCHES.slice(0, 6).map((sw) => (
            <button
              key={sw}
              type="button"
              onClick={() => onColorChange(sw)}
              title={sw}
              className={`w-4 h-4 rounded-full border transition-transform hover:scale-110 ${
                color.toLowerCase() === sw.toLowerCase()
                  ? 'border-white ring-2 ring-blue-500'
                  : 'border-black/20 dark:border-white/20'
              }`}
              style={{ backgroundColor: sw }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function ChartAppearanceModal({
  open,
  onClose,
  isDark = true,
  config,
  onChange,
  onReset,
  lbankConnected = false,
  mexcConnected = false,
  tabdealConnected = false,
  bingxConnected = false,
  hyperliquidConnected = false,
  initialTab,
  tabBadgeLabel,
}: ChartAppearanceModalProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [tab, setTab] = useState<StyleTab>(initialTab ?? 'trading');
  const [minimized, setMinimized] = useState(false);
  const [bgOpacity, setBgOpacity] = useState<number>(() => readSavedOpacity());
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (open && initialTab) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  const dragRef = useRef<{
    startMouseX: number;
    startMouseY: number;
    startX: number;
    startY: number;
  } | null>(null);

  // Position neatly near the left side on first open so chart candles remain clearly visible
  useEffect(() => {
    if (!open) return;
    setPos((prev) => {
      if (prev) return prev;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const panelW = Math.min(480, Math.max(330, vw - 32));
      return {
        x: Math.max(16, Math.min(28, vw - panelW - 16)),
        y: 112,
      };
    });
  }, [open]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STYLE_OPACITY_KEY, String(bgOpacity));
    } catch {
      // ignore storage errors
    }
  }, [bgOpacity]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      const d = dragRef.current;
      const panelW = panelRef.current?.offsetWidth ?? 460;
      const maxX = Math.max(12, window.innerWidth - Math.min(panelW, window.innerWidth - 24) - 12);
      const maxY = Math.max(12, window.innerHeight - 64);
      const nextX = Math.min(maxX, Math.max(12, d.startX + (e.clientX - d.startMouseX)));
      const nextY = Math.min(maxY, Math.max(12, d.startY + (e.clientY - d.startMouseY)));
      setPos({ x: nextX, y: nextY });
    };
    const onPointerUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  if (!open) return null;

  const update = (patch: Partial<ChartStyleConfig>) => {
    onChange({ ...config, ...patch });
  };

  const leftPx = pos?.x ?? 24;
  const topPx = pos?.y ?? 112;
  const opacityPct = Math.round(bgOpacity * 100);

  const surfaceBg = isDark
    ? `rgba(13, 18, 30, ${bgOpacity.toFixed(2)})`
    : `rgba(255, 255, 255, ${bgOpacity.toFixed(2)})`;
  const chromeBg = isDark
    ? `rgba(17, 24, 39, ${Math.min(0.98, bgOpacity + 0.05).toFixed(2)})`
    : `rgba(241, 245, 249, ${Math.min(0.98, bgOpacity + 0.05).toFixed(2)})`;

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('input') || target.closest('select')) return;
    const cur = pos ?? { x: 24, y: 112 };
    dragRef.current = {
      startMouseX: e.clientX,
      startMouseY: e.clientY,
      startX: cur.x,
      startY: cur.y,
    };
  };

  return (
    <div
      ref={panelRef}
      dir="rtl"
      role="dialog"
      aria-label="پنجره شناور تنظیمات رنگ‌ها و علامت‌های چارت"
      style={{
        transform: `translate3d(${leftPx}px, ${topPx}px, 0)`,
        width: minimized ? 320 : 'min(480px, calc(100vw - 24px))',
        backgroundColor: surfaceBg,
      }}
      className="fixed top-0 left-0 z-[95] max-h-[calc(100vh-28px)] flex flex-col rounded-2xl border border-slate-300/80 dark:border-[#2A3955]/90 backdrop-blur-md shadow-2xl overflow-hidden"
    >
      {/* Draggable Header */}
      <div
        onPointerDown={handleHeaderPointerDown}
        style={{ backgroundColor: chromeBg }}
        className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-slate-200/80 dark:border-[#1E2636] cursor-move select-none shrink-0"
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <Palette className="w-4 h-4 text-blue-500 shrink-0" />
          <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
            تنظیمات رنگ و علامت چارت
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <label
            className="inline-flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-300"
            title="شفافیت پنجره شناور"
          >
            <Droplets className="w-3 h-3 text-blue-500" />
            <input
              type="range"
              dir="ltr"
              min={35}
              max={100}
              step={1}
              value={opacityPct}
              onChange={(e) => setBgOpacity(Number(e.target.value) / 100)}
              className="w-12 h-1 accent-blue-500 cursor-pointer"
            />
          </label>

          <button
            type="button"
            onClick={onReset}
            title="بازگردانی همه رنگ‌ها و علامت‌ها به حالت پیش‌فرض"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-[#243047] bg-white/80 dark:bg-[#111622]/80 text-[10px] font-medium text-slate-600 dark:text-slate-300 hover:border-amber-500/50 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
          >
            <RotateCcw className="w-3 h-3" />
            <span>پیش‌فرض</span>
          </button>

          <button
            type="button"
            onClick={() => setMinimized((m) => !m)}
            title={minimized ? 'باز کردن' : 'جمع کردن'}
            className="p-1 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
          >
            {minimized ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="p-1 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {!minimized && (
        <>
          {/* Quick Presets Bar */}
          <div className="px-3 py-2 border-b border-slate-200/70 dark:border-[#1E2636] flex items-center gap-1.5 flex-wrap shrink-0">
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
              <Sparkles className="w-3 h-3 text-amber-500" />
              تم آماده:
            </span>
            {CHART_STYLE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  onChange({
                    ...DEFAULT_CHART_STYLE,
                    ...preset.patch,
                    showChartTradeBar: config.showChartTradeBar,
                    showTradeLinesOnChart: config.showTradeLinesOnChart,
                    showTradePositionsDock: config.showTradePositionsDock,
                    tradingExchange: config.tradingExchange,
                    exchangeMarketModes: config.exchangeMarketModes,
                    tradingOrderSize: config.tradingOrderSize,
                    tradingLeverage: config.tradingLeverage,
                    tradingMarginMode: config.tradingMarginMode,
                    tradingOrderType: config.tradingOrderType,
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 dark:border-[#243047] bg-white/80 dark:bg-[#121826]/80 hover:border-blue-500/50 text-[10px] font-medium text-slate-700 dark:text-slate-200 transition-colors"
              >
                <span className="inline-flex items-center gap-0.5">
                  <span
                    className="w-2 h-2 rounded-xs"
                    style={{ backgroundColor: preset.patch.candleUpColor ?? DEFAULT_CHART_STYLE.candleUpColor }}
                  />
                  <span
                    className="w-2 h-2 rounded-xs"
                    style={{ backgroundColor: preset.patch.candleDownColor ?? DEFAULT_CHART_STYLE.candleDownColor }}
                  />
                </span>
                <span>{preset.label}</span>
              </button>
            ))}
          </div>

          {/* Section Tabs */}
          <div className="grid grid-cols-5 gap-1 p-1.5 border-b border-slate-200/70 dark:border-[#1E2636] shrink-0">
            {(
              [
                { id: 'trading', label: 'معامله و صرافی', Icon: ArrowLeftRight },
                { id: 'signals', label: 'سیگنال‌ها', Icon: SlidersHorizontal },
                { id: 'trailing', label: 'تریل‌استاپ', Icon: Crosshair },
                { id: 'candles', label: 'کندل‌ها', Icon: CandlestickChart },
                { id: 'risk', label: 'خطوط ریسک', Icon: Palette },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`inline-flex items-center justify-center gap-1 px-1 py-1.5 rounded-lg text-[10px] font-semibold transition-colors ${
                  tab === id
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-[#182032]'
                }`}
              >
                <Icon className="w-3 h-3 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>

          {/* Scrollable Tab Body */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2.5 max-h-[60vh]">
            {tab === 'trading' && (() => {
              const activeEx = config.tradingExchange;
              const activeMode = config.exchangeMarketModes[activeEx] ?? 'futures';

              const setExchangeMode = (exId: TradingExchangeId, mode: 'spot' | 'futures') => {
                update({
                  exchangeMarketModes: {
                    ...config.exchangeMarketModes,
                    [exId]: mode,
                  },
                });
              };

              return (
                <div className="space-y-2.5">
                  {tabBadgeLabel && (
                    <div className="px-2.5 py-1.5 rounded-lg border border-blue-500/25 bg-blue-500/8 text-[10px] text-blue-700 dark:text-blue-300 flex items-center justify-between gap-2">
                      <span>تنظیمات صرافی، اهرم، حجم و پوزیشن‌ها کاملاً مستقل برای همین تب ذخیره می‌شوند.</span>
                      <span className="font-semibold shrink-0">{tabBadgeLabel}</span>
                    </div>
                  )}
                  {/* On-Chart Quick Trade Visibility Toggles */}
                  <div className="p-2.5 rounded-xl border border-slate-200/80 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#0B0F17]/70 divide-y divide-slate-200/70 dark:divide-[#1E2636]">
                    <label className="flex items-center justify-between gap-2 pb-2 cursor-pointer">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                          نمایش دکمه‌های خرید و فروش (Buy / Sell) روی چارت
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          نوار معامله سریع با قیمت لحظه‌ای، اسپات/فیوچرز و اهرم روی چارت
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={config.showChartTradeBar}
                        onChange={(e) => update({ showChartTradeBar: e.target.checked })}
                        className="w-4 h-4 accent-emerald-500 rounded cursor-pointer shrink-0"
                      />
                    </label>

                    <label className="flex items-center justify-between gap-2 py-2 cursor-pointer">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                          نمایش خطوط زنده پوزیشن و سفارش روی چارت
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          خط قیمت ورود، قیمت لیکوئیدیشن و سفارش‌های لیمیت باز روی نمودار
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={config.showTradeLinesOnChart}
                        onChange={(e) => update({ showTradeLinesOnChart: e.target.checked })}
                        className="w-4 h-4 accent-blue-600 rounded cursor-pointer shrink-0"
                      />
                    </label>

                    <label className="flex items-center justify-between gap-2 pt-2 cursor-pointer">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                          نمایش پنل پوزیشن‌ها و سفارش‌های زنده زیر چارت
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          لیست پوزیشن‌های باز با سود و زیان میلی‌ثانیه‌ای، سفارش‌ها و تاریخچه
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={config.showTradePositionsDock}
                        onChange={(e) => update({ showTradePositionsDock: e.target.checked })}
                        className="w-4 h-4 accent-blue-600 rounded cursor-pointer shrink-0"
                      />
                    </label>
                  </div>

                  {/* Per-Exchange Spot / Futures Selector */}
                  <div className="p-2.5 rounded-xl border border-slate-200/80 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#0B0F17]/70 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                          صرافی فعال و انتخاب اسپات / فیوچرز هر صرافی
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          روی نام صرافی کلیک کنید تا فعال شود و نوع بازار آن را تنظیم کنید
                        </div>
                      </div>
                    </div>

                    <div className="divide-y divide-slate-200/70 dark:divide-[#1E2636] rounded-lg border border-slate-200/80 dark:border-[#1E2636] overflow-hidden bg-white dark:bg-[#0E1420]">
                      {TRADING_EXCHANGE_META.map((ex) => {
                        const isSelected = activeEx === ex.id;
                        const exMode = config.exchangeMarketModes[ex.id] ?? 'futures';
                        return (
                          <div
                            key={ex.id}
                            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 transition-colors ${
                              isSelected ? 'bg-blue-500/8 dark:bg-blue-500/12' : ''
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => update({ tradingExchange: ex.id })}
                              className="flex items-center gap-2 min-w-0 text-right flex-1 cursor-pointer"
                            >
                              <span
                                className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 ${
                                  isSelected
                                    ? 'border-blue-500 bg-blue-500'
                                    : 'border-slate-400 dark:border-slate-600'
                                }`}
                              >
                                {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`text-[11px] font-semibold truncate ${
                                      isSelected
                                        ? 'text-blue-700 dark:text-blue-300'
                                        : 'text-slate-800 dark:text-slate-200'
                                    }`}
                                  >
                                    {ex.name}
                                  </span>
                                  {((ex.id === 'lbank' && lbankConnected) ||
                                    (ex.id === 'mexc' && mexcConnected) ||
                                    (ex.id === 'tabdeal' && tabdealConnected) ||
                                    (ex.id === 'bingx' && bingxConnected) ||
                                    (ex.id === 'hyperliquid' && hyperliquidConnected)) && (
                                    <span className="text-[9px] font-semibold text-emerald-600 dark:text-emerald-400">
                                      متصل API
                                    </span>
                                  )}
                                </div>
                              </div>
                            </button>

                            <div className="inline-flex items-center rounded border border-slate-200 dark:border-[#243047] bg-slate-100 dark:bg-[#131B2A] p-0.5 shrink-0">
                              {ex.supportsSpot && (
                                <button
                                  type="button"
                                  onClick={() => setExchangeMode(ex.id, 'spot')}
                                  className={`px-2 py-0.5 text-[10px] font-semibold rounded-xs transition-colors cursor-pointer ${
                                    exMode === 'spot'
                                      ? 'bg-blue-600 text-white'
                                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                                  }`}
                                >
                                  اسپات
                                </button>
                              )}
                              {ex.supportsFutures && (
                                <button
                                  type="button"
                                  onClick={() => setExchangeMode(ex.id, 'futures')}
                                  className={`px-2 py-0.5 text-[10px] font-semibold rounded-xs transition-colors cursor-pointer ${
                                    exMode === 'futures' || !ex.supportsSpot
                                      ? 'bg-amber-500 text-slate-950'
                                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                                  }`}
                                >
                                  فیوچرز
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Order Size & Futures Leverage Defaults */}
                  <div className="p-2.5 rounded-xl border border-slate-200/80 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#0B0F17]/70 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        حجم پیش‌فرض معامله (USDT)
                      </span>
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          dir="ltr"
                          min={1}
                          step="any"
                          value={config.tradingOrderSize}
                          onChange={(e) => update({ tradingOrderSize: e.target.value })}
                          className="w-20 px-2 py-1 text-xs font-mono tabular-nums rounded-md border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0E1420] text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
                        />
                        <span className="text-[10px] font-mono text-slate-500">USDT</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 flex-wrap">
                      {ORDER_SIZE_PRESETS.map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => update({ tradingOrderSize: sz })}
                          className={`px-2 py-0.5 rounded text-[10px] font-mono tabular-nums border transition-colors cursor-pointer ${
                            config.tradingOrderSize === sz
                              ? 'border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-300 font-semibold'
                              : 'border-slate-200 dark:border-[#243047] bg-white dark:bg-[#111622] text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          ${sz}
                        </button>
                      ))}
                    </div>

                    {activeMode === 'futures' && (
                      <div className="pt-2 border-t border-slate-200/70 dark:border-[#1E2636] space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                            اهرم فیوچرز (Leverage)
                          </span>
                          <span
                            dir="ltr"
                            className="text-xs font-mono tabular-nums font-bold text-amber-600 dark:text-amber-400"
                          >
                            {config.tradingLeverage}x
                          </span>
                        </div>
                        <input
                          type="range"
                          dir="ltr"
                          min={1}
                          max={125}
                          step={1}
                          value={config.tradingLeverage}
                          onChange={(e) => update({ tradingLeverage: Number(e.target.value) })}
                          className="w-full accent-amber-500 cursor-pointer"
                        />
                        <div className="flex items-center justify-between gap-1 flex-wrap">
                          <div className="flex items-center gap-1 flex-wrap">
                            {LEVERAGE_PRESETS.map((lev) => (
                              <button
                                key={lev}
                                type="button"
                                onClick={() => update({ tradingLeverage: lev })}
                                className={`px-2 py-0.5 rounded text-[10px] font-mono tabular-nums border transition-colors cursor-pointer ${
                                  config.tradingLeverage === lev
                                    ? 'border-amber-500 bg-amber-500/20 text-amber-600 dark:text-amber-300 font-bold'
                                    : 'border-slate-200 dark:border-[#243047] bg-white dark:bg-[#111622] text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {lev}x
                              </button>
                            ))}
                          </div>

                          <div className="inline-flex items-center rounded border border-slate-200 dark:border-[#243047] bg-slate-100 dark:bg-[#131B2A] p-0.5">
                            <button
                              type="button"
                              onClick={() => update({ tradingMarginMode: 'isolated' })}
                              className={`px-2 py-0.5 text-[10px] font-semibold rounded-xs cursor-pointer ${
                                config.tradingMarginMode === 'isolated'
                                  ? 'bg-blue-600 text-white'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              ایزوله
                            </button>
                            <button
                              type="button"
                              onClick={() => update({ tradingMarginMode: 'cross' })}
                              className={`px-2 py-0.5 text-[10px] font-semibold rounded-xs cursor-pointer ${
                                config.tradingMarginMode === 'cross'
                                  ? 'bg-blue-600 text-white'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              کراس
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {tab === 'signals' && (
              <>
                <div className="p-2.5 rounded-xl border border-slate-200/80 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#0B0F17]/70 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      اندازه علامت‌ها روی چارت
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      تغییر زنده سایز سیگنال‌ها
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="range"
                      min={0.4}
                      max={1.4}
                      step={0.1}
                      value={config.markerSize}
                      onChange={(e) => update({ markerSize: Number(e.target.value) })}
                      className="w-20 accent-blue-600 cursor-pointer"
                    />
                    <span dir="ltr" className="w-8 text-center text-xs font-mono-num font-semibold text-blue-600 dark:text-blue-400">
                      {config.markerSize.toFixed(1)}x
                    </span>
                  </div>
                </div>

                <MarkerStyleRow
                  label="ورود خرید (Long)"
                  color={config.longEntryColor}
                  shape={config.longEntryShape}
                  onColorChange={(c) => update({ longEntryColor: c })}
                  onShapeChange={(s) => update({ longEntryShape: s })}
                />
                <MarkerStyleRow
                  label="ورود فروش (Short)"
                  color={config.shortEntryColor}
                  shape={config.shortEntryShape}
                  onColorChange={(c) => update({ shortEntryColor: c })}
                  onShapeChange={(s) => update({ shortEntryShape: s })}
                />
                <MarkerStyleRow
                  label="خروج با تریل استاپ (TSL)"
                  color={config.tslExitColor}
                  shape={config.tslExitShape}
                  onColorChange={(c) => update({ tslExitColor: c })}
                  onShapeChange={(s) => update({ tslExitShape: s })}
                />
                <MarkerStyleRow
                  label="خروج حد سود (TP)"
                  color={config.tpExitColor}
                  shape={config.tpExitShape}
                  onColorChange={(c) => update({ tpExitColor: c })}
                  onShapeChange={(s) => update({ tpExitShape: s })}
                />
                <MarkerStyleRow
                  label="خروج حد ضرر (SL)"
                  color={config.slExitColor}
                  shape={config.slExitShape}
                  onColorChange={(c) => update({ slExitColor: c })}
                  onShapeChange={(s) => update({ slExitShape: s })}
                />
                <MarkerStyleRow
                  label="خروج سیگنالی / سایر (Exit)"
                  color={config.signalExitColor}
                  shape={config.signalExitShape}
                  onColorChange={(c) => update({ signalExitColor: c })}
                  onShapeChange={(s) => update({ signalExitShape: s })}
                />
              </>
            )}

            {tab === 'trailing' && (
              <div className="space-y-2.5">
                <div className="p-2.5 rounded-xl border border-slate-200/80 dark:border-[#1E2636] bg-slate-950/90 flex items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-white">
                      خط ریز نقطه خروج تریل استاپ داخل کندل
                    </div>
                    <p className="text-[10.5px] text-slate-400 leading-relaxed">
                      دقیقاً روی قیمت برخورد تریل استاپ داخل همان کندل نمایش داده می‌شود.
                    </p>
                  </div>
                  <svg width="70" height="64" viewBox="0 0 78 72" className="shrink-0 rounded-lg bg-[#0D121D] border border-slate-800">
                    <line x1="39" y1="8" x2="39" y2="64" stroke={config.wickDownColor} strokeWidth="1.5" />
                    <rect x="29" y="18" width="20" height="34" rx="1" fill={config.candleDownColor} />
                    {config.showTrailingExitTicks && (
                      <g>
                        <line
                          x1="24"
                          y1="32"
                          x2="54"
                          y2="32"
                          stroke="#090D16"
                          strokeWidth={config.trailingExitTickWidth + 2}
                          strokeOpacity="0.85"
                        />
                        <line
                          x1="24"
                          y1="32"
                          x2="54"
                          y2="32"
                          stroke={config.trailingExitTickColor}
                          strokeWidth={config.trailingExitTickWidth}
                          strokeDasharray={config.trailingExitTickStyle === 'dashed' ? '3 2' : undefined}
                          strokeLinecap="round"
                        />
                        {config.trailingExitTickDot && (
                          <circle
                            cx="39"
                            cy="32"
                            r={Math.max(2, config.trailingExitTickWidth + 0.6)}
                            fill={config.trailingExitTickColor}
                            stroke="#090D16"
                            strokeWidth="1"
                          />
                        )}
                      </g>
                    )}
                  </svg>
                </div>

                <div className="p-2.5 rounded-xl border border-slate-200/80 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#0B0F17]/70 space-y-2">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      نمایش خط ریز خروج داخل کندل
                    </span>
                    <input
                      type="checkbox"
                      checked={config.showTrailingExitTicks}
                      onChange={(e) => update({ showTrailingExitTicks: e.target.checked })}
                      className="w-4 h-4 accent-amber-500 rounded cursor-pointer"
                    />
                  </label>

                  <ColorRow
                    label="رنگ خط نقطه خروج"
                    value={config.trailingExitTickColor}
                    onChange={(c) => update({ trailingExitTickColor: c })}
                  />

                  <div className="flex items-center justify-between gap-2 py-1">
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200">ضخامت خط</span>
                    <div className="flex items-center gap-1">
                      {[1, 1.5, 2, 2.5].map((w) => (
                        <button
                          key={w}
                          type="button"
                          onClick={() => update({ trailingExitTickWidth: w })}
                          className={`px-2 py-0.5 rounded-md text-[10.5px] font-mono-num border transition-colors ${
                            config.trailingExitTickWidth === w
                              ? 'border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-300 font-semibold'
                              : 'border-slate-200 dark:border-[#243047] bg-white dark:bg-[#111622] text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {w}px
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 py-1">
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200">نوع خط</span>
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { id: 'solid', label: 'ممتد' },
                          { id: 'dashed', label: 'خط‌چین' },
                        ] as const
                      ).map((st) => (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => update({ trailingExitTickStyle: st.id })}
                          className={`px-2.5 py-0.5 rounded-md text-[10.5px] font-medium border transition-colors ${
                            config.trailingExitTickStyle === st.id
                              ? 'border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-300 font-semibold'
                              : 'border-slate-200 dark:border-[#243047] bg-white dark:bg-[#111622] text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {st.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="flex items-center justify-between gap-2 pt-1 cursor-pointer">
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                      نقطه مرکزی روی خط خروج
                    </span>
                    <input
                      type="checkbox"
                      checked={config.trailingExitTickDot}
                      onChange={(e) => update({ trailingExitTickDot: e.target.checked })}
                      className="w-4 h-4 accent-amber-500 rounded cursor-pointer"
                    />
                  </label>
                </div>
              </div>
            )}

            {tab === 'candles' && (
              <div className="space-y-2.5">
                <div className="p-2.5 rounded-xl border border-slate-200/80 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#0B0F17]/70 divide-y divide-slate-200/70 dark:divide-[#1E2636]">
                  <ColorRow
                    label="بدنه کندل صعودی"
                    value={config.candleUpColor}
                    onChange={(c) => update({ candleUpColor: c, wickUpColor: c, borderUpColor: c })}
                  />
                  <ColorRow
                    label="بدنه کندل نزولی"
                    value={config.candleDownColor}
                    onChange={(c) => update({ candleDownColor: c, wickDownColor: c, borderDownColor: c })}
                  />
                  <ColorRow
                    label="شدو کندل صعودی"
                    value={config.wickUpColor}
                    onChange={(c) => update({ wickUpColor: c })}
                  />
                  <ColorRow
                    label="شدو کندل نزولی"
                    value={config.wickDownColor}
                    onChange={(c) => update({ wickDownColor: c })}
                  />
                  <div className="py-1.5 space-y-1">
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                        کادر دور کندل‌ها (Border)
                      </span>
                      <input
                        type="checkbox"
                        checked={config.candleBorderVisible}
                        onChange={(e) => update({ candleBorderVisible: e.target.checked })}
                        className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
                      />
                    </label>
                    {config.candleBorderVisible && (
                      <div className="pt-1 space-y-1">
                        <ColorRow
                          label="کادر کندل صعودی"
                          value={config.borderUpColor}
                          onChange={(c) => update({ borderUpColor: c })}
                        />
                        <ColorRow
                          label="کادر کندل نزولی"
                          value={config.borderDownColor}
                          onChange={(c) => update({ borderDownColor: c })}
                        />
                      </div>
                    )}
                  </div>
                </div>

                <div className="p-2.5 rounded-xl border border-slate-200/80 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#0B0F17]/70 divide-y divide-slate-200/70 dark:divide-[#1E2636]">
                  <div className="pb-1.5 space-y-1.5">
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        رنگ سفارشی پس‌زمینه چارت
                      </span>
                      <input
                        type="checkbox"
                        checked={config.useCustomBg}
                        onChange={(e) => update({ useCustomBg: e.target.checked })}
                        className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
                      />
                    </label>
                    {config.useCustomBg && (
                      <ColorRow
                        label="رنگ پس‌زمینه"
                        value={config.backgroundColor}
                        onChange={(c) => update({ backgroundColor: c })}
                      />
                    )}
                  </div>

                  <ColorRow
                    label="رنگ خطوط شبکه (Grid)"
                    value={config.gridColor}
                    onChange={(c) => update({ gridColor: c })}
                  />
                  <div className="flex items-center justify-between gap-3 py-1.5">
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                      شفافیت خطوط شبکه
                    </span>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={0}
                        max={0.3}
                        step={0.02}
                        value={config.gridOpacity}
                        onChange={(e) => update({ gridOpacity: Number(e.target.value) })}
                        className="w-20 accent-blue-600 cursor-pointer"
                      />
                      <span dir="ltr" className="w-8 text-xs font-mono-num text-slate-500">
                        {Math.round(config.gridOpacity * 100)}%
                      </span>
                    </div>
                  </div>
                  <ColorRow
                    label="رنگ خطوط ماوس (Crosshair)"
                    value={config.crosshairColor}
                    onChange={(c) => update({ crosshairColor: c })}
                  />
                  <ColorRow
                    label="رنگ حجم صعودی"
                    value={config.volumeUpColor}
                    onChange={(c) => update({ volumeUpColor: c })}
                  />
                  <ColorRow
                    label="رنگ حجم نزولی"
                    value={config.volumeDownColor}
                    onChange={(c) => update({ volumeDownColor: c })}
                  />
                </div>
              </div>
            )}

            {tab === 'risk' && (
              <div className="p-2.5 rounded-xl border border-slate-200/80 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#0B0F17]/70 divide-y divide-slate-200/70 dark:divide-[#1E2636]">
                <ColorRow
                  label="خط ورود لانگ (Entry Long)"
                  value={config.riskEntryLongColor}
                  onChange={(c) => update({ riskEntryLongColor: c })}
                />
                <ColorRow
                  label="خط ورود شورت (Entry Short)"
                  value={config.riskEntryShortColor}
                  onChange={(c) => update({ riskEntryShortColor: c })}
                />
                <ColorRow
                  label="خط حد سود زنده (TP)"
                  value={config.riskTpColor}
                  onChange={(c) => update({ riskTpColor: c })}
                />
                <ColorRow
                  label="خط حد ضرر ثابت (SL)"
                  value={config.riskSlColor}
                  onChange={(c) => update({ riskSlColor: c })}
                />
                <ColorRow
                  label="خط تریل استاپ زنده (Trail)"
                  value={config.riskTrailColor}
                  onChange={(c) => update({ riskTrailColor: c })}
                />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
