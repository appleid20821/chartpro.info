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
type HistoryFilter = 'all' | 'alerts' | 'manual';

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

function formatHistoryTime(ts: number): string {
  try {
    const d = new Date(ts);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) {
      return d.toLocaleTimeString('fa-IR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    }
    return d.toLocaleString('fa-IR', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function getTradeSourceMeta(h: ClosedTradeRecord): { label: string; tone: 'blue' | 'amber' | 'rose' | 'slate' } {
  if (h.source === 'server_alert' || h.closeReason === 'alert_exit' || h.alertId) {
    return { label: h.closeReason === 'reverse' ? 'الرت · معکوس' : 'الرت سایت', tone: 'blue' };
  }
  if (h.closeReason === 'liquidation') {
    return { label: 'لیکوئید', tone: 'rose' };
  }
  if (h.closeReason === 'reverse') {
    return { label: 'معکوس دستی', tone: 'amber' };
  }
  if (h.source === 'exchange_sync' || h.closeReason === 'exchange_sync') {
    return { label: 'بسته در صرافی', tone: 'slate' };
  }
  return { label: 'معامله دستی', tone: 'slate' };
}

function getPriceSourceHint(priceSource?: ClosedTradeRecord['priceSource']): string {
  if (priceSource === 'exchange_fill') return 'قیمت اجرای واقعی ثبت‌شده از سفارش صرافی';
  if (priceSource === 'exchange_position') return 'قیمت میانگین ثبت‌شده از پوزیشن صرافی';
  if (priceSource === 'estimated') return 'قیمت تخمینی در زمان ارسال سفارش';
  return '';
}

function isSlippageFavorable(side: 'long' | 'short', leg: 'entry' | 'exit', diffPct: number): boolean {
  if (leg === 'entry') {
    return side === 'long' ? diffPct <= 0 : diffPct >= 0;
  }
  return side === 'long' ? diffPct >= 0 : diffPct <= 0;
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
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');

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

  const filteredHistory = useMemo(() => {
    if (historyFilter === 'all') return history;
    if (historyFilter === 'alerts') {
      return history.filter((h) => h.source === 'server_alert' || h.closeReason === 'alert_exit' || Boolean(h.alertId));
    }
    return history.filter((h) => h.source !== 'server_alert' && h.closeReason !== 'alert_exit' && !h.alertId);
  }, [history, historyFilter]);

  const historyComparisonSummary = useMemo(() => {
    let sitePnlSum = 0;
    let siteCount = 0;
    let exchangePnlSum = 0;
    let pnlDiffSum = 0;
    let diffCount = 0;
    let entrySlipSum = 0;
    let entrySlipCount = 0;
    let exitSlipSum = 0;
    let exitSlipCount = 0;

    for (const h of filteredHistory) {
      const exPnl = typeof h.exchangePnlUsd === 'number' && Number.isFinite(h.exchangePnlUsd)
        ? h.exchangePnlUsd
        : h.realizedPnlUsd;
      if (Number.isFinite(exPnl)) exchangePnlSum += exPnl;

      if (typeof h.sitePnlUsd === 'number' && Number.isFinite(h.sitePnlUsd)) {
        sitePnlSum += h.sitePnlUsd;
        siteCount += 1;
        const diff =
          typeof h.pnlDiffUsd === 'number' && Number.isFinite(h.pnlDiffUsd)
            ? h.pnlDiffUsd
            : exPnl - h.sitePnlUsd;
        if (Number.isFinite(diff)) {
          pnlDiffSum += diff;
          diffCount += 1;
        }
      }

      if (typeof h.entryDiffPct === 'number' && Number.isFinite(h.entryDiffPct)) {
        // Positive = favorable for trade direction, negative = unfavorable slippage
        const directional = h.side === 'long' ? -h.entryDiffPct : h.entryDiffPct;
        entrySlipSum += directional;
        entrySlipCount += 1;
      }
      if (typeof h.exitDiffPct === 'number' && Number.isFinite(h.exitDiffPct)) {
        const directional = h.side === 'long' ? h.exitDiffPct : -h.exitDiffPct;
        exitSlipSum += directional;
        exitSlipCount += 1;
      }
    }

    return {
      totalCount: filteredHistory.length,
      siteCount,
      sitePnlSum,
      exchangePnlSum,
      diffCount,
      pnlDiffSum,
      avgEntryAdvPct: entrySlipCount > 0 ? entrySlipSum / entrySlipCount : null,
      avgExitAdvPct: exitSlipCount > 0 ? exitSlipSum / exitSlipCount : null,
    };
  }, [filteredHistory]);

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
        <div className={`${tab === 'history' ? 'max-h-[300px]' : 'max-h-[220px]'} overflow-auto`}>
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
              <div>
                {/* Comparison Summary Strip & Source Filter */}
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b text-[11px] ${borderClass} ${
                    isDark ? 'bg-[#0B111E]' : 'bg-slate-50/80'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      <span className={mutedText}>پرافیت الرت سایت:</span>
                      <span
                        dir="ltr"
                        className={`font-mono-num tabular-nums font-bold ${
                          historyComparisonSummary.siteCount === 0
                            ? mutedText
                            : historyComparisonSummary.sitePnlSum >= 0
                              ? 'text-emerald-500'
                              : 'text-rose-500'
                        }`}
                      >
                        {historyComparisonSummary.siteCount > 0
                          ? formatSignedUsd(historyComparisonSummary.sitePnlSum)
                          : '—'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      <span className={mutedText}>پرافیت واقعی صرافی:</span>
                      <span
                        dir="ltr"
                        className={`font-mono-num tabular-nums font-bold ${
                          historyComparisonSummary.exchangePnlSum >= 0 ? 'text-emerald-500' : 'text-rose-500'
                        }`}
                      >
                        {formatSignedUsd(historyComparisonSummary.exchangePnlSum)}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      <span className={mutedText}>اختلاف (صرافی − سایت):</span>
                      <span
                        dir="ltr"
                        className={`font-mono-num tabular-nums font-bold ${
                          historyComparisonSummary.diffCount === 0
                            ? mutedText
                            : historyComparisonSummary.pnlDiffSum >= 0
                              ? 'text-emerald-500'
                              : 'text-rose-500'
                        }`}
                        title="اختلاف کل سود/زیان واقعی صرافی نسبت به قیمت سیگنال/الرت سایت"
                      >
                        {historyComparisonSummary.diffCount > 0
                          ? formatSignedUsd(historyComparisonSummary.pnlDiffSum)
                          : '—'}
                      </span>
                    </div>

                    {(historyComparisonSummary.avgEntryAdvPct !== null ||
                      historyComparisonSummary.avgExitAdvPct !== null) && (
                      <div className={`hidden md:flex items-center gap-2 text-[10.5px] ${mutedText} whitespace-nowrap`}>
                        <span>میانگین لغزش:</span>
                        {historyComparisonSummary.avgEntryAdvPct !== null && (
                          <span
                            dir="ltr"
                            className={`font-mono-num tabular-nums font-semibold ${
                              Math.abs(historyComparisonSummary.avgEntryAdvPct) < 0.005
                                ? mutedText
                                : historyComparisonSummary.avgEntryAdvPct >= 0
                                  ? 'text-emerald-500'
                                  : 'text-rose-500'
                            }`}
                            title="میانگین برتری یا لغزش قیمت ورود صرافی نسبت به سایت (مثبت یعنی ورود بهتر از سایت)"
                          >
                            ورود {formatSignedPct(historyComparisonSummary.avgEntryAdvPct)}
                          </span>
                        )}
                        {historyComparisonSummary.avgExitAdvPct !== null && (
                          <span
                            dir="ltr"
                            className={`font-mono-num tabular-nums font-semibold ${
                              Math.abs(historyComparisonSummary.avgExitAdvPct) < 0.005
                                ? mutedText
                                : historyComparisonSummary.avgExitAdvPct >= 0
                                  ? 'text-emerald-500'
                                  : 'text-rose-500'
                            }`}
                            title="میانگین برتری یا لغزش قیمت خروج صرافی نسبت به سایت (مثبت یعنی خروج بهتر از سایت)"
                          >
                            خروج {formatSignedPct(historyComparisonSummary.avgExitAdvPct)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Filter Segmented Buttons */}
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: 'all', label: 'همه' },
                        { id: 'alerts', label: 'الرت سایت' },
                        { id: 'manual', label: 'دستی و صرافی' },
                      ] as const
                    ).map((f) => {
                      const active = historyFilter === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setHistoryFilter(f.id)}
                          className={`px-2 py-0.5 rounded text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? isDark
                                ? 'bg-slate-800 text-white border border-slate-700'
                                : 'bg-white text-slate-900 border border-slate-300 shadow-2xs'
                              : isDark
                                ? 'text-slate-400 hover:text-slate-200'
                                : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {f.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {filteredHistory.length === 0 ? (
                  <div className={`px-4 py-5 text-center text-xs ${mutedText}`}>
                    معامله‌ای در این فیلتر ثبت نشده است.
                  </div>
                ) : (
                  <table className="w-full text-[11px] border-collapse">
                    <thead className={`sticky top-0 z-10 ${headerBg} border-b ${borderClass}`}>
                      <tr className={`text-[10px] font-semibold ${mutedText}`}>
                        <th className="py-1.5 px-3 text-right font-semibold whitespace-nowrap">جفت‌ارز · صرافی · منبع</th>
                        <th className="py-1.5 px-2 text-right font-semibold whitespace-nowrap">جهت</th>
                        <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">ورود (سایت / صرافی)</th>
                        <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">خروج (سایت / صرافی)</th>
                        <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">پرافیت سایت</th>
                        <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">پرافیت صرافی</th>
                        <th className="py-1.5 px-2.5 text-left font-semibold whitespace-nowrap">تفاوت پرافیت</th>
                        <th className="py-1.5 px-3 text-left font-semibold whitespace-nowrap">زمان</th>
                      </tr>
                    </thead>
                    <tbody className={`divide-y ${isDark ? 'divide-slate-800/80' : 'divide-slate-200/80'}`}>
                      {filteredHistory.map((h) => {
                        const src = getTradeSourceMeta(h);
                        const hasSiteEntry = typeof h.siteEntryPrice === 'number' && Number.isFinite(h.siteEntryPrice) && h.siteEntryPrice > 0;
                        const exEntry =
                          typeof h.exchangeEntryPrice === 'number' && Number.isFinite(h.exchangeEntryPrice) && h.exchangeEntryPrice > 0
                            ? h.exchangeEntryPrice
                            : h.entryPrice;
                        const entryDiffPct =
                          typeof h.entryDiffPct === 'number' && Number.isFinite(h.entryDiffPct)
                            ? h.entryDiffPct
                            : hasSiteEntry && h.siteEntryPrice! > 0
                              ? ((exEntry - h.siteEntryPrice!) / h.siteEntryPrice!) * 100
                              : null;
                        const entryDiffUsd =
                          typeof h.entryDiffUsd === 'number' && Number.isFinite(h.entryDiffUsd)
                            ? h.entryDiffUsd
                            : hasSiteEntry
                              ? exEntry - h.siteEntryPrice!
                              : null;

                        const hasSiteExit = typeof h.siteExitPrice === 'number' && Number.isFinite(h.siteExitPrice) && h.siteExitPrice > 0;
                        const exExit =
                          typeof h.exchangeExitPrice === 'number' && Number.isFinite(h.exchangeExitPrice) && h.exchangeExitPrice > 0
                            ? h.exchangeExitPrice
                            : h.exitPrice;
                        const exitDiffPct =
                          typeof h.exitDiffPct === 'number' && Number.isFinite(h.exitDiffPct)
                            ? h.exitDiffPct
                            : hasSiteExit && h.siteExitPrice! > 0
                              ? ((exExit - h.siteExitPrice!) / h.siteExitPrice!) * 100
                              : null;
                        const exitDiffUsd =
                          typeof h.exitDiffUsd === 'number' && Number.isFinite(h.exitDiffUsd)
                            ? h.exitDiffUsd
                            : hasSiteExit
                              ? exExit - h.siteExitPrice!
                              : null;

                        const hasSitePnl = typeof h.sitePnlUsd === 'number' && Number.isFinite(h.sitePnlUsd);
                        const exPnlUsd =
                          typeof h.exchangePnlUsd === 'number' && Number.isFinite(h.exchangePnlUsd)
                            ? h.exchangePnlUsd
                            : h.realizedPnlUsd;
                        const exRoiPct =
                          typeof h.exchangeRoiPct === 'number' && Number.isFinite(h.exchangeRoiPct)
                            ? h.exchangeRoiPct
                            : h.realizedRoiPct;

                        const pnlDiffUsd =
                          typeof h.pnlDiffUsd === 'number' && Number.isFinite(h.pnlDiffUsd)
                            ? h.pnlDiffUsd
                            : hasSitePnl
                              ? exPnlUsd - h.sitePnlUsd!
                              : null;
                        const roiDiffPct =
                          typeof h.roiDiffPct === 'number' && Number.isFinite(h.roiDiffPct)
                            ? h.roiDiffPct
                            : hasSitePnl && typeof h.siteRoiPct === 'number' && Number.isFinite(h.siteRoiPct)
                              ? exRoiPct - h.siteRoiPct
                              : null;

                        const srcColorClass =
                          src.tone === 'blue'
                            ? 'text-blue-400'
                            : src.tone === 'amber'
                              ? 'text-amber-500'
                              : src.tone === 'rose'
                                ? 'text-rose-400'
                                : mutedText;

                        const priceSourceTitle = getPriceSourceHint(h.priceSource);
                        const entryFav = entryDiffPct !== null ? isSlippageFavorable(h.side, 'entry', entryDiffPct) : true;
                        const exitFav = exitDiffPct !== null ? isSlippageFavorable(h.side, 'exit', exitDiffPct) : true;

                        return (
                          <tr key={h.id} className={`transition-colors ${rowHover}`}>
                            {/* Pair + Exchange + Source/Alert */}
                            <td className="py-2 px-3 whitespace-nowrap align-top">
                              <div className="flex items-center gap-1.5">
                                <span dir="ltr" className="font-mono-num font-bold">{h.pairLabel}</span>
                                <span aria-hidden="true" className={mutedText}>·</span>
                                <span className={`text-[10.5px] ${mutedText}`}>
                                  {getTradingExchangeShortName(h.exchange)}
                                </span>
                                <span aria-hidden="true" className={mutedText}>·</span>
                                <span className={`text-[10px] font-medium ${h.marketMode === 'futures' ? 'text-amber-500' : 'text-blue-400'}`}>
                                  {h.marketMode === 'futures' ? `${h.leverage}x` : 'اسپات'}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5 text-[10px] flex-wrap">
                                <span className={`font-semibold ${srcColorClass}`}>{src.label}</span>
                                {(h.alertName || h.exitReason) && (
                                  <span
                                    className={`truncate max-w-[155px] ${mutedText}`}
                                    title={[h.alertName, h.exitReason].filter(Boolean).join(' — ')}
                                  >
                                    {h.alertName || h.exitReason}
                                  </span>
                                )}
                                {h.apiProfileName && (
                                  <span
                                    title={`اجرا شده با API: ${h.apiProfileName}`}
                                    className="inline-flex items-center px-1.5 py-[1px] rounded bg-indigo-500/12 border border-indigo-500/25 text-indigo-500 dark:text-indigo-300 text-[9px] font-semibold max-w-[115px] truncate"
                                  >
                                    API: {h.apiProfileName}
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Direction */}
                            <td className="py-2 px-2 whitespace-nowrap align-top">
                              <span className={`font-bold text-[11px] ${h.side === 'long' ? 'text-emerald-500' : 'text-rose-500'}`}>
                                {h.side === 'long' ? 'LONG ▲' : 'SHORT ▼'}
                              </span>
                            </td>

                            {/* Entry: Site vs Exchange + Diff */}
                            <td
                              className="py-2 px-2.5 text-left whitespace-nowrap align-top"
                              title={
                                hasSiteEntry && entryDiffUsd !== null
                                  ? `اختلاف ورود (صرافی − سایت): ${formatSignedUsd(entryDiffUsd)}${priceSourceTitle ? ` | ${priceSourceTitle}` : ''}`
                                  : priceSourceTitle || undefined
                              }
                            >
                              {hasSiteEntry ? (
                                <div className="flex flex-col items-end gap-0.5 leading-tight">
                                  <div className="flex items-center gap-1.5">
                                    <span className={`text-[9.5px] ${mutedText}`}>سایت</span>
                                    <span dir="ltr" className="font-mono-num tabular-nums text-[10.5px] opacity-85">
                                      ${formatAssetPrice(h.siteEntryPrice!)}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <span className={`text-[9.5px] ${mutedText}`}>صرافی</span>
                                    <span dir="ltr" className="font-mono-num tabular-nums font-semibold">
                                      ${formatAssetPrice(exEntry)}
                                    </span>
                                    {entryDiffPct !== null && (
                                      <span
                                        dir="ltr"
                                        className={`font-mono-num tabular-nums text-[9.5px] font-semibold ${
                                          Math.abs(entryDiffPct) < 0.005
                                            ? mutedText
                                            : entryFav
                                              ? 'text-emerald-500'
                                              : 'text-rose-500'
                                        }`}
                                      >
                                        {formatSignedPct(entryDiffPct)}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              ) : (
                                <span dir="ltr" className="font-mono-num tabular-nums">
                                  ${formatAssetPrice(exEntry)}
                                </span>
                              )}
                            </td>

                            {/* Exit: Site vs Exchange + Diff */}
                            <td
                              className="py-2 px-2.5 text-left whitespace-nowrap align-top"
                              title={
                                hasSiteExit && exitDiffUsd !== null
                                  ? `اختلاف خروج (صرافی − سایت): ${formatSignedUsd(exitDiffUsd)}${priceSourceTitle ? ` | ${priceSourceTitle}` : ''}`
                                  : priceSourceTitle || undefined
                              }
                            >
                              {hasSiteExit ? (
                                <div className="flex flex-col items-end gap-0.5 leading-tight">
                                  <div className="flex items-center gap-1.5">
                                    <span className={`text-[9.5px] ${mutedText}`}>سایت</span>
                                    <span dir="ltr" className="font-mono-num tabular-nums text-[10.5px] opacity-85">
                                      ${formatAssetPrice(h.siteExitPrice!)}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <span className={`text-[9.5px] ${mutedText}`}>صرافی</span>
                                    <span dir="ltr" className="font-mono-num tabular-nums font-semibold">
                                      ${formatAssetPrice(exExit)}
                                    </span>
                                    {exitDiffPct !== null && (
                                      <span
                                        dir="ltr"
                                        className={`font-mono-num tabular-nums text-[9.5px] font-semibold ${
                                          Math.abs(exitDiffPct) < 0.005
                                            ? mutedText
                                            : exitFav
                                              ? 'text-emerald-500'
                                              : 'text-rose-500'
                                        }`}
                                      >
                                        {formatSignedPct(exitDiffPct)}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              ) : (
                                <span dir="ltr" className="font-mono-num tabular-nums">
                                  ${formatAssetPrice(exExit)}
                                </span>
                              )}
                            </td>

                            {/* Site Alert Profit */}
                            <td dir="ltr" className="py-2 px-2.5 text-left font-mono-num tabular-nums whitespace-nowrap align-top">
                              {hasSitePnl ? (
                                <div className={`flex flex-col items-end leading-tight ${h.sitePnlUsd! >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                                  <span className="font-semibold">{formatSignedUsd(h.sitePnlUsd!)}</span>
                                  {typeof h.siteRoiPct === 'number' && Number.isFinite(h.siteRoiPct) && (
                                    <span className="text-[10px] opacity-85">({formatSignedPct(h.siteRoiPct)})</span>
                                  )}
                                </div>
                              ) : (
                                <span className={mutedText}>—</span>
                              )}
                            </td>

                            {/* Exchange Actual Profit */}
                            <td dir="ltr" className="py-2 px-2.5 text-left font-mono-num tabular-nums whitespace-nowrap align-top">
                              <div className={`flex flex-col items-end leading-tight ${exPnlUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                                <span className="font-bold">{formatSignedUsd(exPnlUsd)}</span>
                                <span className="text-[10px] opacity-90">({formatSignedPct(exRoiPct)})</span>
                                {typeof h.feeUsd === 'number' && Number.isFinite(h.feeUsd) && h.feeUsd > 0 && (
                                  <span className={`text-[9.5px] ${mutedText}`}>
                                    fee ${h.feeUsd.toFixed(3)}
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Profit Difference (Exchange - Site) */}
                            <td dir="ltr" className="py-2 px-2.5 text-left font-mono-num tabular-nums whitespace-nowrap align-top">
                              {pnlDiffUsd !== null ? (
                                <div
                                  className={`flex flex-col items-end leading-tight ${
                                    Math.abs(pnlDiffUsd) < 0.005
                                      ? mutedText
                                      : pnlDiffUsd > 0
                                        ? 'text-emerald-500'
                                        : 'text-rose-500'
                                  }`}
                                  title="تفاوت پرافیت واقعی صرافی نسبت به الرت سایت (صرافی منهای سایت)"
                                >
                                  <span className="font-bold">{formatSignedUsd(pnlDiffUsd)}</span>
                                  {roiDiffPct !== null && (
                                    <span className="text-[10px] opacity-85">({formatSignedPct(roiDiffPct)})</span>
                                  )}
                                </div>
                              ) : (
                                <span className={mutedText}>—</span>
                              )}
                            </td>

                            {/* Closed Time */}
                            <td className={`py-2 px-3 text-left font-mono-num tabular-nums whitespace-nowrap align-top text-[10.5px] ${mutedText}`}>
                              {formatHistoryTime(h.closedAt)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            )
          )}
        </div>
      )}
    </section>
  );
};
