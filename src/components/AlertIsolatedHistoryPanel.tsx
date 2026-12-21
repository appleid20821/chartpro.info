import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  Loader2,
  RefreshCw,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  syncClearAlertHistory,
  syncFetchAlertHistory,
  type IsolatedAlertHistoryResponse,
  type PriceAlert,
} from '../lib/priceAlerts';
import { getDirectExchangeMeta } from '../lib/exchangeProfilesClient';
import { formatAssetPrice } from '../lib/format';

interface AlertIsolatedHistoryPanelProps {
  isDark: boolean;
  ownerKey: string;
  alerts: PriceAlert[];
  selectedAlertId: string | null;
  onSelectAlertId: (alertId: string) => void;
  onOpenAlertInNewTab?: (alert: PriceAlert) => void;
}

function formatTimeFa(ts: number | undefined): string {
  if (!ts) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleTimeString();
  }
}

function formatUsdSigned(v: number | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toFixed(2)}`;
}

export const AlertIsolatedHistoryPanel: React.FC<AlertIsolatedHistoryPanelProps> = ({
  isDark,
  ownerKey,
  alerts,
  selectedAlertId,
  onSelectAlertId,
  onOpenAlertInNewTab,
}) => {
  const [subTab, setSubTab] = useState<'events' | 'trades'>('events');
  const [loading, setLoading] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [data, setData] = useState<IsolatedAlertHistoryResponse | null>(null);

  const effectiveAlertId = useMemo(() => {
    if (selectedAlertId && alerts.some((a) => a.id === selectedAlertId)) return selectedAlertId;
    return alerts[0]?.id ?? null;
  }, [selectedAlertId, alerts]);

  const selectedAlert = useMemo(
    () => alerts.find((a) => a.id === effectiveAlertId) ?? null,
    [alerts, effectiveAlertId]
  );

  const loadHistory = useCallback(async () => {
    if (!ownerKey || !effectiveAlertId) {
      setData(null);
      return;
    }
    setLoading(true);
    const res = await syncFetchAlertHistory({ ownerKey, alertId: effectiveAlertId });
    setData(res);
    setLoading(false);
  }, [ownerKey, effectiveAlertId]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const handleClear = async () => {
    if (!ownerKey || !effectiveAlertId) return;
    setClearing(true);
    const res = await syncClearAlertHistory({ ownerKey, alertId: effectiveAlertId });
    setClearing(false);
    if (res.ok) {
      await loadHistory();
    }
  };

  if (alerts.length === 0) {
    return (
      <div
        className={`rounded-lg border p-6 text-center space-y-1.5 ${
          isDark ? 'border-slate-800 bg-slate-900/50' : 'border-slate-200 bg-slate-50'
        }`}
      >
        <History className={`w-6 h-6 mx-auto ${isDark ? 'text-slate-600' : 'text-slate-400'}`} />
        <p className={`text-[12px] font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
          هنوز هشداری برای مشاهده تاریخچه ثبت نشده است
        </p>
        <p className={`text-[10.5px] ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
          هر هشداری که ذخیره کنید تاریخچه رویدادها و معاملات آن به‌صورت کاملاً مجزا در این بخش نگهداری می‌شود.
        </p>
      </div>
    );
  }

  const events = data?.events ?? [];
  const trades = data?.trades ?? [];
  const summary = data?.summary;

  return (
    <div className="space-y-2.5">
      {/* Alert Selector */}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label className={`text-[10.5px] font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
            انتخاب هشدار (تاریخچه اختصاصی و مجزا از تاریخچه صرافی زیر چارت):
          </label>
          <div className="flex items-center gap-1">
            {selectedAlert && onOpenAlertInNewTab && (
              <button
                type="button"
                onClick={() => onOpenAlertInNewTab(selectedAlert)}
                title="باز کردن چارت و استراتژی این آلارم در یک تب جدید"
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-500/40 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 text-[10px] font-semibold cursor-pointer"
              >
                <ExternalLink className="w-3 h-3" />
                <span>چارت در تب جدید</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadHistory()}
              disabled={loading}
              title="بروزرسانی"
              className={`p-1 rounded border cursor-pointer ${
                isDark
                  ? 'border-slate-700 text-slate-300 hover:bg-slate-800'
                  : 'border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => void handleClear()}
              disabled={clearing || (events.length === 0 && trades.length === 0)}
              title="پاک‌سازی تاریخچه فقط این آلارم"
              className={`p-1 rounded border cursor-pointer disabled:opacity-40 ${
                isDark
                  ? 'border-slate-700 text-rose-400 hover:bg-rose-500/10'
                  : 'border-slate-300 text-rose-600 hover:bg-rose-50'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <select
          value={effectiveAlertId ?? ''}
          onChange={(e) => onSelectAlertId(e.target.value)}
          className={`w-full px-2.5 py-1.5 rounded-lg border text-[11.5px] font-semibold outline-none ${
            isDark
              ? 'bg-slate-950 border-slate-700 text-slate-100'
              : 'bg-white border-slate-300 text-slate-900'
          }`}
        >
          {alerts.map((a) => {
            const name =
              a.kind === 'pine'
                ? a.pineName || 'پاین‌اسکریپت'
                : a.kind === 'price'
                  ? `قیمت $${formatAssetPrice(a.targetPrice)}`
                  : a.kind === 'oscillator'
                    ? `اسیلاتور ${a.oscillatorId?.toUpperCase() || ''}`
                    : `حجم ${(a.volumeMaType || 'SMA').toUpperCase()}`;
            return (
              <option key={a.id} value={a.id}>
                {a.pairLabel} ({a.timeframe || '15m'}) · {name} · {a.triggerCount}× اجرا
              </option>
            );
          })}
        </select>

        {/* Selected Alert Multi-API Badges */}
        {selectedAlert && selectedAlert.exchangeTargets && selectedAlert.exchangeTargets.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            <span className="text-[9.5px] text-slate-500 dark:text-slate-400">APIهای متصل:</span>
            {selectedAlert.exchangeTargets.map((t) => {
              const meta = getDirectExchangeMeta(t.exchange);
              return (
                <span
                  key={t.profileId}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9.5px] font-semibold ${meta.badgeClass}`}
                >
                  <Zap className="w-2.5 h-2.5" />
                  <span>{t.label}</span>
                  <span className="opacity-75">({meta.shortName})</span>
                </span>
              );
            })}
          </div>
        )}
      </div>

      {/* KPI Summary Strip */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          <div
            className={`rounded-lg border px-2 py-1.5 ${
              isDark ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-slate-50'
            }`}
          >
            <div className="text-[9.5px] text-slate-500 dark:text-slate-400">رویداد / معامله</div>
            <div className="text-[12px] font-bold font-mono-num tabular-nums">
              {summary.eventsCount} / {summary.tradesCount}
            </div>
          </div>
          <div
            className={`rounded-lg border px-2 py-1.5 ${
              isDark ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-slate-50'
            }`}
          >
            <div className="text-[9.5px] text-slate-500 dark:text-slate-400">پرافیت سایت</div>
            <div
              dir="ltr"
              className={`text-[12px] font-bold font-mono-num tabular-nums ${
                summary.totalSitePnlUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'
              }`}
            >
              {formatUsdSigned(summary.totalSitePnlUsd)}
            </div>
          </div>
          <div
            className={`rounded-lg border px-2 py-1.5 ${
              isDark ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-slate-50'
            }`}
          >
            <div className="text-[9.5px] text-slate-500 dark:text-slate-400">پرافیت صرافی</div>
            <div
              dir="ltr"
              className={`text-[12px] font-bold font-mono-num tabular-nums ${
                summary.totalExchangePnlUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'
              }`}
            >
              {formatUsdSigned(summary.totalExchangePnlUsd)}
            </div>
          </div>
          <div
            className={`rounded-lg border px-2 py-1.5 ${
              isDark ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-slate-50'
            }`}
          >
            <div className="text-[9.5px] text-slate-500 dark:text-slate-400">اختلاف (صرافی − سایت)</div>
            <div
              dir="ltr"
              className={`text-[12px] font-bold font-mono-num tabular-nums ${
                summary.totalPnlDiffUsd >= 0 ? 'text-sky-400' : 'text-amber-400'
              }`}
            >
              {formatUsdSigned(summary.totalPnlDiffUsd)}
            </div>
          </div>
        </div>
      )}

      {/* Sub-tabs */}
      <div className="grid grid-cols-2 gap-1 text-[11px] font-semibold">
        <button
          type="button"
          onClick={() => setSubTab('events')}
          className={`py-1.5 rounded-lg border cursor-pointer transition-colors ${
            subTab === 'events'
              ? isDark
                ? 'border-amber-400/70 bg-amber-500/15 text-amber-300'
                : 'border-amber-500 bg-amber-50 text-amber-800'
              : isDark
                ? 'border-slate-800 text-slate-400 hover:text-slate-200'
                : 'border-slate-200 text-slate-600 hover:text-slate-900'
          }`}
        >
          رویدادها و وضعیت هر API ({events.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('trades')}
          className={`py-1.5 rounded-lg border cursor-pointer transition-colors ${
            subTab === 'trades'
              ? isDark
                ? 'border-amber-400/70 bg-amber-500/15 text-amber-300'
                : 'border-amber-500 bg-amber-50 text-amber-800'
              : isDark
                ? 'border-slate-800 text-slate-400 hover:text-slate-200'
                : 'border-slate-200 text-slate-600 hover:text-slate-900'
          }`}
        >
          معاملات بسته این آلارم ({trades.length})
        </button>
      </div>

      {/* Loading / Error */}
      {loading ? (
        <div className="py-8 flex items-center justify-center gap-2 text-[11.5px] text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>در حال بارگذاری تاریخچه این آلارم...</span>
        </div>
      ) : data && !data.ok ? (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-500">
          {data.error || 'خطا در دریافت تاریخچه.'}
        </div>
      ) : subTab === 'events' ? (
        events.length === 0 ? (
          <div className="py-6 text-center text-[11px] text-slate-500 dark:text-slate-400">
            هنوز هیچ رویدادی برای این آلارم ثبت نشده است.
          </div>
        ) : (
          <div className="space-y-1.5 max-h-[340px] overflow-y-auto pr-0.5">
            {events.map((ev) => (
              <div
                key={ev.id}
                className={`rounded-lg border px-2.5 py-2 space-y-1.5 ${
                  isDark ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {ev.signalAction && (
                      <span
                        className={`px-1.5 py-0.5 rounded font-bold text-[9.5px] ${
                          ev.isExit
                            ? 'bg-amber-500/15 text-amber-500'
                            : ev.signalAction === 'buy'
                              ? 'bg-emerald-500/15 text-emerald-500'
                              : 'bg-rose-500/15 text-rose-500'
                        }`}
                      >
                        {ev.isExit ? 'EXIT' : ev.signalAction.toUpperCase()}
                      </span>
                    )}
                    <span className="font-bold text-slate-900 dark:text-white">
                      {ev.signalSummary || ev.message}
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[9.5px] text-slate-400 shrink-0 font-mono-num">
                    <Clock className="w-3 h-3" />
                    {formatTimeFa(ev.triggeredAt)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-500 dark:text-slate-400">
                  <span>
                    قیمت سایت:{' '}
                    <strong dir="ltr" className="font-mono-num text-slate-800 dark:text-slate-200">
                      ${formatAssetPrice(ev.triggeredPrice)}
                    </strong>
                  </span>
                  {ev.deliverySummary && (
                    <span className="text-slate-500 dark:text-slate-400 truncate max-w-full">
                      {ev.deliverySummary}
                    </span>
                  )}
                </div>

                {ev.apiDeliveries && ev.apiDeliveries.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {ev.apiDeliveries.map((d, idx) => {
                      const meta = getDirectExchangeMeta(d.exchange);
                      return (
                        <div
                          key={`${d.profileId}_${idx}`}
                          title={d.ok ? d.summaryFa : d.error}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9.5px] ${
                            d.ok
                              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {d.ok ? <CheckCircle2 className="w-2.5 h-2.5 shrink-0" /> : <XCircle className="w-2.5 h-2.5 shrink-0" />}
                          <span className="font-bold">{d.profileName}</span>
                          <span className="opacity-75">({meta.shortName})</span>
                          {typeof d.executedPrice === 'number' && d.executedPrice > 0 && (
                            <span dir="ltr" className="font-mono-num">
                              @${formatAssetPrice(d.executedPrice)}
                            </span>
                          )}
                          {!d.ok && d.error && (
                            <span className="max-w-[140px] truncate opacity-85">· {d.error}</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        )
      ) : trades.length === 0 ? (
        <div className="py-6 text-center text-[11px] text-slate-500 dark:text-slate-400">
          هنوز معامله بسته‌شده‌ای برای این آلارم ثبت نشده است.
        </div>
      ) : (
        <div className="space-y-1.5 max-h-[340px] overflow-y-auto pr-0.5">
          {trades.map((tr) => {
            const siteEntry = tr.siteEntryPrice ?? tr.entryPrice;
            const exEntry = tr.exchangeEntryPrice ?? tr.entryPrice;
            const siteExit = tr.siteExitPrice ?? tr.exitPrice;
            const exExit = tr.exchangeExitPrice ?? tr.exitPrice;
            const sitePnl = tr.sitePnlUsd ?? tr.realizedPnlUsd;
            const exPnl = tr.exchangePnlUsd ?? tr.realizedPnlUsd;
            const diffPnl = tr.pnlDiffUsd ?? exPnl - sitePnl;
            return (
              <div
                key={tr.id}
                className={`rounded-lg border px-2.5 py-2 space-y-1 text-[10.5px] ${
                  isDark ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`px-1.5 py-0.5 rounded font-bold text-[9.5px] ${
                        tr.side === 'long'
                          ? 'bg-emerald-500/15 text-emerald-500'
                          : 'bg-rose-500/15 text-rose-500'
                      }`}
                    >
                      {tr.side === 'long' ? 'LONG' : 'SHORT'} {tr.leverage}x
                    </span>
                    <span className="font-bold text-slate-900 dark:text-white">{tr.pairLabel}</span>
                    {tr.apiProfileName && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-[9px] font-semibold">
                        API: {tr.apiProfileName}
                      </span>
                    )}
                  </div>
                  <span className="text-[9.5px] text-slate-400 font-mono-num">{formatTimeFa(tr.closedAt)}</span>
                </div>

                <div className="grid grid-cols-3 gap-1.5 pt-1 text-[10px]">
                  <div className="rounded bg-slate-500/5 px-1.5 py-1">
                    <div className="text-[9px] text-slate-400">ورود (سایت / صرافی)</div>
                    <div dir="ltr" className="font-mono-num font-semibold">
                      ${formatAssetPrice(siteEntry)} / ${formatAssetPrice(exEntry)}
                    </div>
                  </div>
                  <div className="rounded bg-slate-500/5 px-1.5 py-1">
                    <div className="text-[9px] text-slate-400">خروج (سایت / صرافی)</div>
                    <div dir="ltr" className="font-mono-num font-semibold">
                      ${formatAssetPrice(siteExit)} / ${formatAssetPrice(exExit)}
                    </div>
                  </div>
                  <div className="rounded bg-slate-500/5 px-1.5 py-1">
                    <div className="text-[9px] text-slate-400">پرافیت (سایت / صرافی / اختلاف)</div>
                    <div dir="ltr" className="font-mono-num font-semibold">
                      <span className={sitePnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                        {formatUsdSigned(sitePnl)}
                      </span>
                      {' / '}
                      <span className={exPnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                        {formatUsdSigned(exPnl)}
                      </span>
                      {' '}
                      <span className="text-[9px] text-amber-400">({formatUsdSigned(diffPnl)})</span>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
