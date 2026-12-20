import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, ChevronDown, ChevronUp, Trash2, X } from 'lucide-react';
import {
  computePositionPnl,
  getTradingExchangeShortName,
  type ClosedTradeRecord,
  type LiveOpenOrder,
  type LivePosition,
  type LiveQuote,
} from '../lib/realtimeTrading';
import { formatAssetPrice } from '../lib/format';

interface LivePositionsDockProps {
  isDark: boolean;
  positions: LivePosition[];
  openOrders: LiveOpenOrder[];
  history: ClosedTradeRecord[];
  quotes: Record<string, LiveQuote>;
  activeSymbol: string;
  activeFallbackPrice: number | null;
  closingPositionId: string | null;
  cancelingOrderId: string | null;
  mexcLiveSynced?: boolean;
  tabdealLiveSynced?: boolean;
  bingxLiveSynced?: boolean;
  hyperliquidLiveSynced?: boolean;
  onClosePosition: (pos: LivePosition, markPrice: number) => void;
  onReversePosition: (pos: LivePosition, markPrice: number) => void;
  onCloseAllPositions: () => void;
  onRemovePosition?: (pos: LivePosition) => void;
  onCancelOrder: (order: LiveOpenOrder) => void;
  onClearHistory: () => void;
}

function normalizeSymbolKey(sym: string): string {
  return String(sym || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

type DockTab = 'positions' | 'orders' | 'history';

function formatSignedUsd(val: number): string {
  if (!Number.isFinite(val)) return '$0.00';
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${sign}$${Math.abs(val).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatSignedPct(val: number): string {
  if (!Number.isFinite(val)) return '0.00%';
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${sign}${Math.abs(val).toFixed(2)}%`;
}

function formatQtyClean(qty: number): string {
  if (!Number.isFinite(qty) || qty <= 0) return '0';
  if (qty >= 1000) return qty.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (qty >= 1) return qty.toFixed(4).replace(/\.?0+$/, '');
  return qty.toFixed(6).replace(/\.?0+$/, '');
}

function formatTimeShort(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '—';
  }
}

export const LivePositionsDock: React.FC<LivePositionsDockProps> = ({
  isDark,
  positions,
  openOrders,
  history,
  quotes,
  activeSymbol,
  activeFallbackPrice,
  closingPositionId,
  cancelingOrderId,
  mexcLiveSynced,
  tabdealLiveSynced,
  bingxLiveSynced,
  hyperliquidLiveSynced,
  onClosePosition,
  onReversePosition,
  onCloseAllPositions,
  onRemovePosition,
  onCancelOrder,
  onClearHistory,
}) => {
  const [tab, setTab] = useState<DockTab>('positions');
  const [collapsed, setCollapsed] = useState(false);

  const activeSymNorm = normalizeSymbolKey(activeSymbol);

  const findQuote = (symbol: string): LiveQuote | undefined => {
    const upper = symbol.toUpperCase();
    if (quotes[upper] && quotes[upper].mid > 0) return quotes[upper];
    const norm = normalizeSymbolKey(symbol);
    if (quotes[norm] && quotes[norm].mid > 0) return quotes[norm];
    return undefined;
  };

  const getMarkPrice = (symbol: string, fallbackEntry: number): { price: number; direction: 'up' | 'down' | 'flat' } => {
    const norm = normalizeSymbolKey(symbol);
    if (norm === activeSymNorm && activeFallbackPrice && activeFallbackPrice > 0) {
      const q = findQuote(symbol);
      return { price: activeFallbackPrice, direction: q?.direction ?? 'flat' };
    }
    const q = findQuote(symbol);
    if (q && q.mid > 0) return { price: q.mid, direction: q.direction };
    return { price: fallbackEntry, direction: 'flat' };
  };

  const summary = useMemo(() => {
    let totalUnrealized = 0;
    let totalMargin = 0;
    for (const pos of positions) {
      const norm = normalizeSymbolKey(pos.symbol);
      const q = quotes[pos.symbol.toUpperCase()] ?? quotes[norm];
      const mark =
        norm === activeSymNorm && activeFallbackPrice && activeFallbackPrice > 0
          ? activeFallbackPrice
          : q && q.mid > 0
            ? q.mid
            : pos.entryPrice;
      const { pnlUsd } = computePositionPnl(pos, mark);
      totalUnrealized += pnlUsd;
      totalMargin += pos.marginUsd;
    }
    const totalRoi = totalMargin > 0 ? (totalUnrealized / totalMargin) * 100 : 0;
    return { totalUnrealized, totalMargin, totalRoi };
  }, [positions, quotes, activeSymNorm, activeFallbackPrice]);

  const borderClass = isDark ? 'border-[#1E2636]' : 'border-slate-200';
  const bgClass = isDark ? 'bg-[#0A0F1A] text-slate-100' : 'bg-white text-slate-900';
  const headerBg = isDark ? 'bg-[#0E1422]' : 'bg-slate-50';
  const rowHover = isDark ? 'hover:bg-slate-800/45' : 'hover:bg-slate-50';
  const mutedText = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <section
      dir="rtl"
      aria-label="پوزیشن‌ها و سفارش‌های زنده"
      className={`border-b ${borderClass} ${bgClass}`}
    >
      {/* Top Bar: Tabs + Real-time Total PnL + Collapse/Close-All Controls */}
      <div className={`flex items-center justify-between gap-2 px-3 py-1.5 border-b ${borderClass} ${headerBg} flex-wrap`}>
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'positions', label: 'پوزیشن‌های باز', count: positions.length },
              { id: 'orders', label: 'سفارش‌های باز', count: openOrders.length },
              { id: 'history', label: 'تاریخچه معاملات', count: history.length },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  if (collapsed) setCollapsed(false);
                }}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                  active
                    ? isDark
                      ? 'bg-slate-800 text-white'
                      : 'bg-white text-slate-900 shadow-xs border border-slate-200'
                    : isDark
                      ? 'text-slate-400 hover:text-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>{item.label}</span>
                <span dir="ltr" className={`font-mono-num tabular-nums text-[10.5px] ${active ? 'text-blue-400' : mutedText}`}>
                  ({item.count})
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3">
          {(mexcLiveSynced || tabdealLiveSynced || bingxLiveSynced || hyperliquidLiveSynced) && (
            <span
              className="hidden sm:inline-flex items-center gap-1.5 text-[10.5px] font-medium text-emerald-500 whitespace-nowrap"
              title="پوزیشن‌های فیوچرز مستقیماً از صرافی همگام‌سازی می‌شوند"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              مانیتور زنده{' '}
              {[
                mexcLiveSynced ? 'MEXC' : null,
                tabdealLiveSynced ? 'تبدیل' : null,
                bingxLiveSynced ? 'BingX' : null,
                hyperliquidLiveSynced ? 'Hyperliquid' : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
          {positions.length > 0 && (
            <div className="flex items-center gap-2 text-[11px] whitespace-nowrap">
              <span className={mutedText}>سود/زیان باز کل:</span>
              <span
                dir="ltr"
                className={`font-mono-num tabular-nums font-bold ${
                  summary.totalUnrealized > 0
                    ? 'text-emerald-500'
                    : summary.totalUnrealized < 0
                      ? 'text-rose-500'
                      : mutedText
                }`}
              >
                {formatSignedUsd(summary.totalUnrealized)} ({formatSignedPct(summary.totalRoi)})
              </span>
              <button
                type="button"
                onClick={onCloseAllPositions}
                className={`px-2 py-0.5 rounded border text-[10px] font-semibold transition-colors cursor-pointer ${
                  isDark
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                    : 'border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100'
                }`}
              >
                بستن همه
              </button>
            </div>
          )}

          {tab === 'history' && history.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-medium cursor-pointer ${
                isDark
                  ? 'border-slate-700 text-slate-400 hover:text-rose-300 hover:border-rose-500/40'
                  : 'border-slate-200 text-slate-600 hover:text-rose-700'
              }`}
            >
              <Trash2 className="w-3 h-3" />
              پاک‌کردن
            </button>
          )}

          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            title={collapsed ? 'باز کردن پنل معاملات' : 'جمع کردن پنل معاملات'}
            className={`p-1 rounded-md transition-colors cursor-pointer ${
              isDark ? 'text-slate-400 hover:text-white hover:bg-slate-800' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-200/70'
            }`}
          >
            {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Table Body */}
      {!collapsed && (
        <div className="max-h-[220px] overflow-auto">
          {tab === 'positions' && (
            positions.length === 0 ? (
              <div className={`px-4 py-5 text-center text-xs ${mutedText}`}>
                هنوز پوزیشن بازی وجود ندارد — از دکمه‌های خرید و فروش روی چارت برای ثبت سفارش آنی استفاده کنید.
              </div>
            ) : (
              <table className="w-full text-[11.5px] border-collapse">
                <thead className={`sticky top-0 z-10 ${headerBg} border-b ${borderClass}`}>
                  <tr className={`text-[10.5px] font-semibold ${mutedText}`}>
                    <th className="py-1.5 px-3 text-right font-semibold whitespace-nowrap">جفت‌ارز · صرافی</th>
                    <th className="py-1.5 px-2.5 text-right font-semibold whitespace-nowrap">جهت</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">حجم</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">قیمت ورود</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">قیمت لحظه‌ای</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">قیمت لیکوئید</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">مارجین</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">سود / زیان زنده (ROI)</th>
                    <th className="py-1.5 px-3 text-left font-semibold whitespace-nowrap">عملیات</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${isDark ? 'divide-slate-800/80' : 'divide-slate-200/80'}`}>
                  {positions.map((pos) => {
                    const { price: mark, direction } = getMarkPrice(pos.symbol, pos.entryPrice);
                    const { pnlUsd, roiPct } = computePositionPnl(pos, mark);
                    const isProfit = pnlUsd >= 0;
                    const isClosing = closingPositionId === pos.id;
                    const exLabel = getTradingExchangeShortName(pos.exchange);
                    return (
                      <tr key={pos.id} className={`transition-colors ${rowHover}`}>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span dir="ltr" className="font-mono-num font-bold">
                              {pos.pairLabel}
                            </span>
                            <span aria-hidden="true" className={mutedText}>·</span>
                            <span className={`text-[10.5px] ${mutedText}`}>
                              {exLabel}
                              {pos.executionMode === 'lbank_live' ||
                              pos.executionMode === 'mexc_live' ||
                              pos.executionMode === 'tabdeal_live' ||
                              pos.executionMode === 'bingx_live' ||
                              pos.executionMode === 'hyperliquid_live'
                                ? ' (واقعی)'
                                : pos.executionMode === 'webhook_live'
                                  ? ' (وبهوک)'
                                  : ''}
                            </span>
                            <span aria-hidden="true" className={mutedText}>·</span>
                            <span className={`text-[10.5px] font-medium ${pos.marketMode === 'futures' ? 'text-amber-500' : 'text-blue-400'}`}>
                              {pos.marketMode === 'futures'
                                ? `فیوچرز ${pos.leverage}x ${pos.marginMode === 'isolated' ? 'ایزوله' : 'کراس'}`
                                : 'اسپات'}
                            </span>
                          </div>
                        </td>
                        <td className="py-2 px-2.5 whitespace-nowrap">
                          <span
                            className={`font-bold text-[11px] ${
                              pos.side === 'long' ? 'text-emerald-500' : 'text-rose-500'
                            }`}
                          >
                            {pos.marketMode === 'futures'
                              ? pos.side === 'long'
                                ? 'LONG ▲'
                                : 'SHORT ▼'
                              : pos.side === 'long'
                                ? 'BUY ▲'
                                : 'SELL ▼'}
                          </span>
                        </td>
                        <td dir="ltr" className="py-2 px-2.5 text-left font-mono-num tabular-nums whitespace-nowrap">
                          <span>{formatQtyClean(pos.quantity)}</span>
                          <span className={`text-[10px] ml-1 ${mutedText}`}>(${pos.notionalUsd.toFixed(1)})</span>
                        </td>
                        <td dir="ltr" className="py-2 px-2.5 text-left font-mono-num tabular-nums whitespace-nowrap">
                          ${formatAssetPrice(pos.entryPrice)}
                        </td>
                        <td
                          dir="ltr"
                          className={`py-2 px-2.5 text-left font-mono-num tabular-nums font-semibold whitespace-nowrap ${
                            direction === 'up'
                              ? 'text-emerald-400'
                              : direction === 'down'
                                ? 'text-rose-400'
                                : ''
                          }`}
                        >
                          ${formatAssetPrice(mark)}
                        </td>
                        <td dir="ltr" className={`py-2 px-2.5 text-left font-mono-num tabular-nums whitespace-nowrap ${pos.liquidationPrice ? 'text-amber-500' : mutedText}`}>
                          {pos.liquidationPrice ? `$${formatAssetPrice(pos.liquidationPrice)}` : '—'}
                        </td>
                        <td dir="ltr" className="py-2 px-2.5 text-left font-mono-num tabular-nums whitespace-nowrap">
                          ${pos.marginUsd.toFixed(2)}
                        </td>
                        <td
                          dir="ltr"
                          className={`py-2 px-2.5 text-left font-mono-num tabular-nums font-bold whitespace-nowrap ${
                            isProfit ? 'text-emerald-500' : 'text-rose-500'
                          }`}
                        >
                          {formatSignedUsd(pnlUsd)} <span className="text-[10.5px] opacity-90">({formatSignedPct(roiPct)})</span>
                        </td>
                        <td className="py-2 px-3 text-left whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {pos.marketMode === 'futures' && (
                              <button
                                type="button"
                                disabled={isClosing}
                                onClick={() => onReversePosition(pos, mark)}
                                title="بستن و بازکردن جهت معکوس"
                                className={`px-2 py-0.5 rounded border text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50 ${
                                  isDark
                                    ? 'border-slate-700 bg-slate-900 text-slate-300 hover:border-amber-500/60 hover:text-amber-300'
                                    : 'border-slate-300 bg-white text-slate-700 hover:border-amber-500'
                                }`}
                              >
                                <ArrowLeftRight className="w-3 h-3" />
                                معکوس
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isClosing}
                              onClick={() => onClosePosition(pos, mark)}
                              className={`px-2 py-0.5 rounded border text-[10.5px] font-bold cursor-pointer transition-colors disabled:opacity-50 ${
                                isDark
                                  ? 'border-rose-500/50 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                                  : 'border-rose-400 bg-rose-50 text-rose-700 hover:bg-rose-100'
                              }`}
                            >
                              {isClosing ? '...' : 'بستن مارکت'}
                            </button>
                            {onRemovePosition &&
                              !(pos.executionMode === 'mexc_live' && pos.marketMode === 'futures' && mexcLiveSynced) &&
                              !(pos.executionMode === 'tabdeal_live' && pos.marketMode === 'futures' && tabdealLiveSynced) &&
                              !(pos.executionMode === 'bingx_live' && pos.marketMode === 'futures' && bingxLiveSynced) &&
                              !(pos.executionMode === 'hyperliquid_live' && pos.marketMode === 'futures' && hyperliquidLiveSynced) && (
                                <button
                                  type="button"
                                  disabled={isClosing}
                                  onClick={() => onRemovePosition(pos)}
                                  title="حذف این ردیف از لیست نمایش (بدون ارسال سفارش جدید به صرافی)"
                                  className={`p-1 rounded border cursor-pointer transition-colors disabled:opacity-50 ${
                                    isDark
                                      ? 'border-slate-700 text-slate-400 hover:text-rose-300 hover:border-rose-500/50'
                                      : 'border-slate-300 text-slate-500 hover:text-rose-600 hover:border-rose-400'
                                  }`}
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          )}

          {tab === 'orders' && (
            openOrders.length === 0 ? (
              <div className={`px-4 py-5 text-center text-xs ${mutedText}`}>
                سفارش لیمیت بازی در انتظار اجرا نیست.
              </div>
            ) : (
              <table className="w-full text-[11.5px] border-collapse">
                <thead className={`sticky top-0 z-10 ${headerBg} border-b ${borderClass}`}>
                  <tr className={`text-[10.5px] font-semibold ${mutedText}`}>
                    <th className="py-1.5 px-3 text-right font-semibold whitespace-nowrap">جفت‌ارز · صرافی</th>
                    <th className="py-1.5 px-2.5 text-right font-semibold whitespace-nowrap">نوع سفارش</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">حجم</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">قیمت لیمیت</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">قیمت لحظه‌ای</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">فاصله تا اجرا</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">زمان ثبت</th>
                    <th className="py-1.5 px-3 text-left font-semibold whitespace-nowrap">عملیات</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${isDark ? 'divide-slate-800/80' : 'divide-slate-200/80'}`}>
                  {openOrders.map((ord) => {
                    const { price: mark } = getMarkPrice(ord.symbol, ord.limitPrice);
                    const distPct = mark > 0 ? ((ord.limitPrice - mark) / mark) * 100 : 0;
                    const isCanceling = cancelingOrderId === ord.id;
                    return (
                      <tr key={ord.id} className={`transition-colors ${rowHover}`}>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span dir="ltr" className="font-mono-num font-bold">
                            {ord.pairLabel}
                          </span>
                          <span className={`mx-1.5 text-[10.5px] ${mutedText}`}>
                            · {getTradingExchangeShortName(ord.exchange)} ·{' '}
                            {ord.marketMode === 'futures' ? `فیوچرز ${ord.leverage}x` : 'اسپات'}
                          </span>
                        </td>
                        <td className="py-2 px-2.5 whitespace-nowrap">
                          <span className={`font-bold ${ord.side === 'long' ? 'text-emerald-500' : 'text-rose-500'}`}>
                            {ord.side === 'long' ? 'LIMIT BUY' : 'LIMIT SELL'}
                          </span>
                        </td>
                        <td dir="ltr" className="py-2 px-2.5 text-left font-mono-num tabular-nums whitespace-nowrap">
                          {formatQtyClean(ord.quantity)} <span className={`text-[10px] ${mutedText}`}>(${ord.notionalUsd.toFixed(1)})</span>
                        </td>
                        <td dir="ltr" className="py-2 px-2.5 text-left font-mono-num tabular-nums font-bold whitespace-nowrap">
                          ${formatAssetPrice(ord.limitPrice)}
                        </td>
                        <td dir="ltr" className="py-2 px-2.5 text-left font-mono-num tabular-nums whitespace-nowrap">
                          ${formatAssetPrice(mark)}
                        </td>
                        <td dir="ltr" className={`py-2 px-2.5 text-left font-mono-num tabular-nums whitespace-nowrap ${mutedText}`}>
                          {formatSignedPct(distPct)}
                        </td>
                        <td className={`py-2 px-2.5 text-left font-mono-num tabular-nums whitespace-nowrap ${mutedText}`}>
                          {formatTimeShort(ord.createdAt)}
                        </td>
                        <td className="py-2 px-3 text-left whitespace-nowrap">
                          <button
                            type="button"
                            disabled={isCanceling}
                            onClick={() => onCancelOrder(ord)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10.5px] font-bold cursor-pointer transition-colors disabled:opacity-50 ${
                              isDark
                                ? 'border-slate-700 bg-slate-900 text-rose-300 hover:border-rose-500/60'
                                : 'border-slate-300 bg-white text-rose-700 hover:border-rose-400'
                            }`}
                          >
                            <X className="w-3 h-3" />
                            {isCanceling ? '...' : 'لغو'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          )}

          {tab === 'history' && (
            history.length === 0 ? (
              <div className={`px-4 py-5 text-center text-xs ${mutedText}`}>
                هنوز معامله بسته‌شده‌ای ثبت نشده است.
              </div>
            ) : (
              <table className="w-full text-[11.5px] border-collapse">
                <thead className={`sticky top-0 z-10 ${headerBg} border-b ${borderClass}`}>
                  <tr className={`text-[10.5px] font-semibold ${mutedText}`}>
                    <th className="py-1.5 px-3 text-right font-semibold whitespace-nowrap">جفت‌ارز · صرافی</th>
                    <th className="py-1.5 px-2.5 text-right font-semibold whitespace-nowrap">جهت</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">ورود</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">خروج</th>
                    <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">سود / زیان نهایی</th>
                    <th className="py-1.5 px-3 text-left font-semibold whitespace-nowrap">زمان بسته شدن</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${isDark ? 'divide-slate-800/80' : 'divide-slate-200/80'}`}>
                  {history.map((h) => (
                    <tr key={h.id} className={rowHover}>
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span dir="ltr" className="font-mono-num font-bold">{h.pairLabel}</span>
                        <span className={`mx-1.5 text-[10.5px] ${mutedText}`}>
                          · {getTradingExchangeShortName(h.exchange)} ·{' '}
                          {h.marketMode === 'futures' ? `فیوچرز ${h.leverage}x` : 'اسپات'}
                        </span>
                      </td>
                      <td className="py-2 px-2.5 whitespace-nowrap">
                        <span className={`font-bold ${h.side === 'long' ? 'text-emerald-500' : 'text-rose-500'}`}>
                          {h.side === 'long' ? 'LONG' : 'SHORT'}
                        </span>
                      </td>
                      <td dir="ltr" className="py-2 px-2.5 text-left font-mono-num tabular-nums whitespace-nowrap">
                        ${formatAssetPrice(h.entryPrice)}
                      </td>
                      <td dir="ltr" className="py-2 px-2.5 text-left font-mono-num tabular-nums whitespace-nowrap">
                        ${formatAssetPrice(h.exitPrice)}
                      </td>
                      <td
                        dir="ltr"
                        className={`py-2 px-2.5 text-left font-mono-num tabular-nums font-bold whitespace-nowrap ${
                          h.realizedPnlUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'
                        }`}
                      >
                        {formatSignedUsd(h.realizedPnlUsd)} ({formatSignedPct(h.realizedRoiPct)})
                      </td>
                      <td className={`py-2 px-3 text-left font-mono-num tabular-nums whitespace-nowrap ${mutedText}`}>
                        {formatTimeShort(h.closedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}
        </div>
      )}
    </section>
  );
};
