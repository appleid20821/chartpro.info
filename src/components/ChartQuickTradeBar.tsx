import React, { useEffect, useRef, useState } from 'react';
import { GripVertical, Loader2, Settings2 } from 'lucide-react';
import type { TradingExchangeId } from '../lib/chartStylePrefs';
import {
  getTradingExchangeShortName,
  type LiveQuote,
  type TradeMarginMode,
  type TradeMarketMode,
  type TradeOrderType,
} from '../lib/realtimeTrading';
import { formatAssetPrice } from '../lib/format';

interface ChartQuickTradeBarProps {
  storageScopeKey?: string;
  isDark: boolean;
  pairLabel: string;
  quote: LiveQuote | null;
  fallbackPrice: number | null;
  exchange: TradingExchangeId;
  marketMode: TradeMarketMode;
  leverage: number;
  marginMode: TradeMarginMode;
  orderSize: string;
  orderType: TradeOrderType;
  isLiveConnected: boolean;
  isSubmitting: 'buy' | 'sell' | null;
  lastFeedback: { ok: boolean; text: string } | null;
  onChangeMarketMode: (mode: TradeMarketMode) => void;
  onChangeLeverage: (lev: number) => void;
  onChangeMarginMode: (mode: TradeMarginMode) => void;
  onChangeOrderSize: (size: string) => void;
  onChangeOrderType: (type: TradeOrderType) => void;
  onExecuteOrder: (params: {
    action: 'buy' | 'sell';
    orderType: TradeOrderType;
    limitPrice?: number;
  }) => void;
  onOpenSettings: () => void;
}

const LEVERAGE_PRESETS = [1, 3, 5, 10, 20, 50, 100];
const BAR_POS_KEY = 'ethlab_quick_trade_bar_pos_v1';

function buildBarPosKey(scopeKey?: string): string {
  if (!scopeKey || !scopeKey.includes('__')) return BAR_POS_KEY;
  return `${BAR_POS_KEY}_${scopeKey.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 160)}`;
}

function readSavedPos(storageKey: string): { x: number; y: number } {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as { x?: number; y?: number };
      if (Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
        return { x: Math.max(8, parsed.x as number), y: Math.max(8, parsed.y as number) };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { x: 64, y: 12 };
}

export const ChartQuickTradeBar: React.FC<ChartQuickTradeBarProps> = ({
  storageScopeKey,
  isDark,
  pairLabel,
  quote,
  fallbackPrice,
  exchange,
  marketMode,
  leverage,
  marginMode,
  orderSize,
  orderType,
  isLiveConnected,
  isSubmitting,
  lastFeedback,
  onChangeMarketMode,
  onChangeLeverage,
  onChangeMarginMode,
  onChangeOrderSize,
  onChangeOrderType,
  onExecuteOrder,
  onOpenSettings,
}) => {
  const barRef = useRef<HTMLDivElement | null>(null);
  const posStorageKey = buildBarPosKey(storageScopeKey);
  const [pos, setPos] = useState<{ x: number; y: number }>(() => readSavedPos(posStorageKey));
  const [showLevPopover, setShowLevPopover] = useState(false);
  const [limitPriceInput, setLimitPriceInput] = useState('');

  const dragRef = useRef<{
    startMouseX: number;
    startMouseY: number;
    startX: number;
    startY: number;
  } | null>(null);

  const bidPrice = quote?.bid ?? fallbackPrice ?? 0;
  const askPrice = quote?.ask ?? fallbackPrice ?? 0;
  const midPrice = quote?.mid ?? fallbackPrice ?? 0;

  useEffect(() => {
    if (orderType === 'limit' && !limitPriceInput && midPrice > 0) {
      setLimitPriceInput(String(Number(midPrice.toFixed(midPrice >= 100 ? 2 : midPrice >= 1 ? 4 : 6))));
    }
  }, [orderType, limitPriceInput, midPrice]);

  useEffect(() => {
    setLimitPriceInput('');
  }, [pairLabel]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      const d = dragRef.current;
      const parent = barRef.current?.parentElement;
      const maxX = parent ? Math.max(8, parent.clientWidth - (barRef.current?.offsetWidth ?? 360) - 8) : 900;
      const maxY = parent ? Math.max(8, parent.clientHeight - (barRef.current?.offsetHeight ?? 72) - 8) : 500;
      const nextX = Math.max(8, Math.min(maxX, d.startX + (e.clientX - d.startMouseX)));
      const nextY = Math.max(8, Math.min(maxY, d.startY + (e.clientY - d.startMouseY)));
      setPos({ x: nextX, y: nextY });
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      try {
        window.localStorage.setItem(posStorageKey, JSON.stringify(pos));
      } catch {
        // ignore
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [pos, posStorageKey]);

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('input') || target.closest('select')) return;
    dragRef.current = {
      startMouseX: e.clientX,
      startMouseY: e.clientY,
      startX: pos.x,
      startY: pos.y,
    };
  };

  const handleTrigger = (action: 'buy' | 'sell') => {
    if (orderType === 'limit') {
      const parsed = Number(limitPriceInput.replace(/,/g, '').trim());
      const validLimit = Number.isFinite(parsed) && parsed > 0 ? parsed : action === 'buy' ? askPrice : bidPrice;
      onExecuteOrder({ action, orderType: 'limit', limitPrice: validLimit });
    } else {
      onExecuteOrder({ action, orderType: 'market' });
    }
  };

  const exchangeLabel = getTradingExchangeShortName(exchange);
  const surfaceClass = isDark
    ? 'bg-[#0D1320]/95 border-slate-700/80 text-slate-100'
    : 'bg-white/95 border-slate-300/90 text-slate-900';

  const controlBg = isDark
    ? 'bg-slate-900/90 border-slate-700/80 text-slate-200'
    : 'bg-slate-50 border-slate-300 text-slate-800';

  const priceFlashSell =
    quote?.direction === 'down'
      ? 'text-rose-200'
      : 'text-white';
  const priceFlashBuy =
    quote?.direction === 'up'
      ? 'text-emerald-100'
      : 'text-white';

  return (
    <div
      ref={barRef}
      dir="rtl"
      style={{ transform: `translate3d(${pos.x}px, ${pos.y}px, 0)` }}
      className={`absolute top-0 left-0 z-[22] rounded-xl border backdrop-blur-md shadow-lg select-none max-w-[calc(100%-16px)] ${surfaceClass}`}
    >
      {/* Top compact row: Drag handle + Exchange + Spot/Futures + Order Type + Settings */}
      <div
        onPointerDown={handleDragStart}
        className={`flex items-center justify-between gap-2 px-2 py-1 border-b cursor-move ${
          isDark ? 'border-slate-800/90' : 'border-slate-200'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <GripVertical className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="text-[10.5px] font-bold whitespace-nowrap">
            {exchangeLabel}
          </span>
          <span aria-hidden="true" className="text-slate-500 text-[10px]">·</span>
          <span
            className={`text-[10px] font-medium whitespace-nowrap ${
              isLiveConnected
                ? isDark
                  ? 'text-emerald-400'
                  : 'text-emerald-700'
                : isDark
                  ? 'text-slate-400'
                  : 'text-slate-500'
            }`}
          >
            {exchange === 'paper'
              ? 'شبیه‌ساز'
              : isLiveConnected
                ? 'متصل واقعی'
                : 'شبیه‌ساز (کلید ثبت‌نشده)'}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Spot / Futures Switcher */}
          <div
            className={`inline-flex items-center rounded-md p-0.5 border ${
              isDark ? 'bg-slate-950/80 border-slate-800' : 'bg-slate-100 border-slate-200'
            }`}
          >
            {(
              [
                ...(exchange !== 'tabdeal' && exchange !== 'bingx' && exchange !== 'hyperliquid'
                  ? ([{ id: 'spot', label: 'اسپات' }] as const)
                  : []),
                { id: 'futures', label: 'فیوچرز' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onChangeMarketMode(m.id)}
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  marketMode === m.id ||
                  ((exchange === 'tabdeal' || exchange === 'bingx' || exchange === 'hyperliquid') && m.id === 'futures')
                    ? m.id === 'futures'
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-blue-600 text-white'
                    : isDark
                      ? 'text-slate-400 hover:text-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* Market / Limit Switcher */}
          <div
            className={`inline-flex items-center rounded-md p-0.5 border ${
              isDark ? 'bg-slate-950/80 border-slate-800' : 'bg-slate-100 border-slate-200'
            }`}
          >
            {(
              [
                { id: 'market', label: 'مارکت' },
                { id: 'limit', label: 'لیمیت' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeOrderType(t.id)}
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  orderType === t.id
                    ? isDark
                      ? 'bg-slate-700 text-white'
                      : 'bg-white text-slate-900 shadow-xs'
                    : isDark
                      ? 'text-slate-400 hover:text-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            title="تنظیمات چارت و معامله"
            className={`p-1 rounded-md transition-colors cursor-pointer ${
              isDark ? 'text-slate-400 hover:text-white hover:bg-slate-800' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-200/70'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Trading Action Strip: SELL | Size & Leverage (if Futures) | BUY */}
      <div className="p-2 flex items-center gap-1.5 flex-wrap">
        {/* BUY / LONG Button */}
        <button
          type="button"
          disabled={isSubmitting !== null || askPrice <= 0}
          onClick={() => handleTrigger('buy')}
          className="min-w-[104px] px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] disabled:opacity-50 text-white transition-all cursor-pointer flex flex-col items-center justify-center leading-tight"
        >
          <span className="text-[10px] font-bold tracking-tight whitespace-nowrap flex items-center gap-1">
            {isSubmitting === 'buy' && <Loader2 className="w-3 h-3 animate-spin" />}
            {marketMode === 'futures' ? 'خرید / LONG' : 'خرید (BUY)'}
          </span>
          <span dir="ltr" className={`text-[12px] font-mono-num tabular-nums font-bold mt-0.5 ${priceFlashBuy}`}>
            {askPrice > 0 ? formatAssetPrice(askPrice) : '—'}
          </span>
        </button>

        {/* Center Inputs: Amount (USDT) + Leverage (ONLY in Futures mode) + Optional Limit Price */}
        <div className="flex items-center gap-1.5">
          <div className="flex flex-col gap-0.5">
            <span className={`text-[9px] font-semibold px-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              مبلغ (USDT)
            </span>
            <input
              type="number"
              dir="ltr"
              min={1}
              step="any"
              value={orderSize}
              onChange={(e) => onChangeOrderSize(e.target.value)}
              aria-label="مبلغ سفارش به دلار"
              className={`w-[74px] px-2 py-1 rounded-md border text-[11.5px] font-mono-num tabular-nums font-semibold outline-none focus:border-blue-500 ${controlBg}`}
            />
          </div>

          {orderType === 'limit' && (
            <div className="flex flex-col gap-0.5">
              <span className={`text-[9px] font-semibold px-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                قیمت لیمیت
              </span>
              <input
                type="number"
                dir="ltr"
                step="any"
                value={limitPriceInput}
                onChange={(e) => setLimitPriceInput(e.target.value)}
                placeholder={midPrice > 0 ? formatAssetPrice(midPrice) : '0'}
                aria-label="قیمت سفارش لیمیت"
                className={`w-[86px] px-2 py-1 rounded-md border text-[11.5px] font-mono-num tabular-nums font-semibold outline-none focus:border-blue-500 ${controlBg}`}
              />
            </div>
          )}

          {/* Leverage Selector right next to Buy/Sell when Futures mode is active */}
          {marketMode === 'futures' && (
            <div className="relative flex flex-col gap-0.5">
              <span className={`text-[9px] font-semibold px-0.5 ${isDark ? 'text-amber-400' : 'text-amber-700'}`}>
                اهرم · {marginMode === 'isolated' ? 'ایزوله' : 'کراس'}
              </span>
              <button
                type="button"
                onClick={() => setShowLevPopover((v) => !v)}
                className={`h-[29px] px-2 rounded-md border text-[11.5px] font-mono-num tabular-nums font-bold cursor-pointer transition-colors whitespace-nowrap ${
                  isDark
                    ? 'border-amber-500/50 bg-amber-500/12 text-amber-300 hover:bg-amber-500/20'
                    : 'border-amber-400 bg-amber-50 text-amber-800 hover:bg-amber-100'
                }`}
              >
                {leverage}x
              </button>

              {showLevPopover && (
                <div
                  className={`absolute top-full right-0 mt-1.5 z-30 w-56 rounded-xl border p-2.5 shadow-xl space-y-2 ${
                    isDark ? 'bg-[#0F1626] border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-900'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-bold">
                    <span>تنظیم اهرم فیوچرز</span>
                    <span dir="ltr" className="font-mono-num tabular-nums text-amber-500">
                      {leverage}x
                    </span>
                  </div>

                  {/* Isolated vs Cross */}
                  <div className="grid grid-cols-2 gap-1">
                    {(
                      [
                        { id: 'isolated', label: 'ایزوله (Isolated)' },
                        { id: 'cross', label: 'کراس (Cross)' },
                      ] as const
                    ).map((mm) => (
                      <button
                        key={mm.id}
                        type="button"
                        onClick={() => onChangeMarginMode(mm.id)}
                        className={`py-1 rounded-md border text-[10px] font-bold cursor-pointer transition-colors ${
                          marginMode === mm.id
                            ? isDark
                              ? 'border-blue-500 bg-blue-500/20 text-blue-300'
                              : 'border-blue-600 bg-blue-50 text-blue-700'
                            : isDark
                              ? 'border-slate-700 bg-slate-900 text-slate-400'
                              : 'border-slate-200 bg-slate-50 text-slate-600'
                        }`}
                      >
                        {mm.label}
                      </button>
                    ))}
                  </div>

                  <input
                    type="range"
                    dir="ltr"
                    min={1}
                    max={125}
                    step={1}
                    value={leverage}
                    onChange={(e) => onChangeLeverage(Number(e.target.value))}
                    className="w-full accent-amber-500 cursor-pointer"
                  />

                  <div className="grid grid-cols-4 gap-1" dir="ltr">
                    {LEVERAGE_PRESETS.map((lv) => (
                      <button
                        key={lv}
                        type="button"
                        onClick={() => {
                          onChangeLeverage(lv);
                          setShowLevPopover(false);
                        }}
                        className={`py-1 rounded border text-[10.5px] font-mono-num font-bold cursor-pointer ${
                          leverage === lv
                            ? 'border-amber-500 bg-amber-500 text-slate-950'
                            : isDark
                              ? 'border-slate-700 bg-slate-900 text-slate-300 hover:border-amber-500/50'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-amber-500'
                        }`}
                      >
                        {lv}x
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setShowLevPopover(false)}
                      className={`py-1 rounded border text-[10px] font-bold cursor-pointer ${
                        isDark ? 'border-slate-700 bg-slate-800 text-slate-200' : 'border-slate-200 bg-slate-100 text-slate-700'
                      }`}
                    >
                      تایید
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* SELL / SHORT Button */}
        <button
          type="button"
          disabled={isSubmitting !== null || bidPrice <= 0}
          onClick={() => handleTrigger('sell')}
          className="min-w-[104px] px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 active:scale-[0.98] disabled:opacity-50 text-white transition-all cursor-pointer flex flex-col items-center justify-center leading-tight"
        >
          <span className="text-[10px] font-bold tracking-tight whitespace-nowrap flex items-center gap-1">
            {isSubmitting === 'sell' && <Loader2 className="w-3 h-3 animate-spin" />}
            {marketMode === 'futures' ? 'فروش / SHORT' : 'فروش (SELL)'}
          </span>
          <span dir="ltr" className={`text-[12px] font-mono-num tabular-nums font-bold mt-0.5 ${priceFlashSell}`}>
            {bidPrice > 0 ? formatAssetPrice(bidPrice) : '—'}
          </span>
        </button>
      </div>

      {/* Inline Instant Execution Feedback */}
      {lastFeedback && (
        <div
          className={`px-2.5 py-1 border-t text-[10.5px] font-medium truncate max-w-[440px] ${
            lastFeedback.ok
              ? isDark
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : isDark
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
          title={lastFeedback.text}
        >
          {lastFeedback.text}
        </div>
      )}
    </div>
  );
};
