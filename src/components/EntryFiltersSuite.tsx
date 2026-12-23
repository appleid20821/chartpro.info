import { Activity, BarChart2, BellOff, Check, Clock, ShieldAlert, TrendingUp } from 'lucide-react';
import type {
  BacktestSettings,
  EntryFiltersConfig,
  FilteredEntryBreakdown,
} from '../types/market';
import {
  countActiveEntryFilters,
  normalizeEntryFilters,
  type NormalizedEntryFiltersConfig,
} from '../lib/entryFilters';

interface EntryFiltersSuiteProps {
  settings: BacktestSettings;
  onSettingsChange: (next: BacktestSettings) => void;
  breakdown?: FilteredEntryBreakdown;
  showFilteredCount?: boolean;
  disabled?: boolean;
  compact?: boolean;
  isDark?: boolean;
}

const WEEKDAYS_FA: ReadonlyArray<{ id: number; short: string; full: string }> = [
  { id: 6, short: 'ش', full: 'شنبه' },
  { id: 0, short: 'ی', full: 'یکشنبه' },
  { id: 1, short: 'د', full: 'دوشنبه' },
  { id: 2, short: 'س', full: 'سه‌شنبه' },
  { id: 3, short: 'چ', full: 'چهارشنبه' },
  { id: 4, short: 'پ', full: 'پنجشنبه' },
  { id: 5, short: 'ج', full: 'جمعه' },
];

export function EntryFiltersSuite({
  settings,
  onSettingsChange,
  breakdown,
  showFilteredCount = false,
  disabled = false,
  compact = false,
  isDark,
}: EntryFiltersSuiteProps) {
  const filters = normalizeEntryFilters(settings.entryFilters);
  const activeCount = countActiveEntryFilters(settings);

  const patchFilters = (patch: Partial<EntryFiltersConfig>) => {
    const merged: NormalizedEntryFiltersConfig = {
      postSlCooldown: patch.postSlCooldown ?? filters.postSlCooldown,
      postWinAlertSkip: patch.postWinAlertSkip ?? filters.postWinAlertSkip,
      atrVolatility: patch.atrVolatility ?? filters.atrVolatility,
      volumeRatio: patch.volumeRatio ?? filters.volumeRatio,
      sessionTime: patch.sessionTime ?? filters.sessionTime,
      trendAdx: patch.trendAdx ?? filters.trendAdx,
    };
    onSettingsChange({
      ...settings,
      entryFilters: merged,
    });
  };

  const useExplicitTheme = typeof isDark === 'boolean';
  const dividerCls = useExplicitTheme
    ? 'border-slate-500/15'
    : 'border-slate-200 dark:border-[#1E2636]';

  const cardSurfaceCls = useExplicitTheme
    ? isDark
      ? 'border-slate-700/80 bg-slate-950/55'
      : 'border-slate-200 bg-slate-50/80'
    : 'border-slate-200 dark:border-[#243047] bg-slate-50/60 dark:bg-[#0B101A]';

  const groupBoxCls = useExplicitTheme
    ? isDark
      ? 'border-slate-700 bg-slate-950/80'
      : 'border-slate-300 bg-white'
    : 'border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0D121D]';

  const inputCls = useExplicitTheme
    ? isDark
      ? 'border-slate-700 bg-slate-950 text-slate-100 focus:border-sky-400'
      : 'border-slate-300 bg-white text-slate-900 focus:border-sky-500'
    : 'border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0D121D] text-slate-900 dark:text-slate-100 focus:border-sky-500';

  const mutedCls = useExplicitTheme
    ? isDark
      ? 'text-slate-400'
      : 'text-slate-500'
    : 'text-slate-500 dark:text-slate-400';

  const titleCls = useExplicitTheme
    ? isDark
      ? 'text-slate-200'
      : 'text-slate-800'
    : 'text-slate-800 dark:text-slate-200';

  const inactiveBtnCls = useExplicitTheme
    ? isDark
      ? 'text-slate-400 hover:text-slate-200'
      : 'text-slate-600 hover:text-slate-900'
    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200';

  const inactiveHeaderBtnCls = useExplicitTheme
    ? isDark
      ? 'border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-slate-600'
      : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400'
    : 'border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0D121D] text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600';

  const inactiveBadgeCls = useExplicitTheme
    ? isDark
      ? 'bg-slate-800 text-slate-400'
      : 'bg-slate-200 text-slate-600'
    : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400';

  const btnPad = compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3 py-2 text-xs';
  const numInputPad = compact ? 'w-16 px-1.5 py-0.5 text-[11px]' : 'w-20 px-2 py-1 text-xs';

  const toggleHour = (h: number) => {
    const exists = filters.sessionTime.hoursUtc.includes(h);
    const nextHours = exists
      ? filters.sessionTime.hoursUtc.filter((x) => x !== h)
      : [...filters.sessionTime.hoursUtc, h].sort((a, b) => a - b);
    patchFilters({ sessionTime: { ...filters.sessionTime, hoursUtc: nextHours } });
  };

  const toggleDay = (d: number) => {
    const exists = filters.sessionTime.daysUtc.includes(d);
    const nextDays = exists
      ? filters.sessionTime.daysUtc.filter((x) => x !== d)
      : [...filters.sessionTime.daysUtc, d].sort((a, b) => a - b);
    patchFilters({ sessionTime: { ...filters.sessionTime, daysUtc: nextDays } });
  };

  return (
    <div className={`pt-2 border-t ${dividerCls} space-y-2`}>
      {/* Section Header */}
      <div className="flex items-center justify-between gap-2">
        <span className={`text-[11px] font-bold ${titleCls}`}>
          فیلترهای هوشمند ورود (بکتست + آلارم زنده)
        </span>
        <span
          className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono-num ${
            activeCount > 0 ? 'bg-sky-500/20 text-sky-600 dark:text-sky-300' : inactiveBadgeCls
          }`}
        >
          {activeCount > 0 ? `${activeCount} فیلتر فعال` : 'خاموش'}
        </span>
      </div>

      {/* 1. Post-SL Cooldown */}
      <div className="space-y-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={() =>
            patchFilters({
              postSlCooldown: { ...filters.postSlCooldown, enabled: !filters.postSlCooldown.enabled },
            })
          }
          className={`w-full flex items-center justify-between gap-2 rounded-lg border font-semibold transition-colors cursor-pointer disabled:opacity-50 ${btnPad} ${
            filters.postSlCooldown.enabled
              ? useExplicitTheme
                ? isDark
                  ? 'border-rose-500/55 bg-rose-500/15 text-rose-300'
                  : 'border-rose-400 bg-rose-50 text-rose-800'
                : 'border-rose-500/55 bg-rose-500/12 text-rose-800 dark:text-rose-300'
              : inactiveHeaderBtnCls
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            <span>کول‌داون بعد از استاپ‌لاس (Post-SL Cooldown)</span>
          </span>
          <span
            dir="ltr"
            className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono-num ${
              filters.postSlCooldown.enabled ? 'bg-rose-500 text-white' : inactiveBadgeCls
            }`}
          >
            {filters.postSlCooldown.enabled
              ? `${filters.postSlCooldown.consecutiveSlCount}SL → ${filters.postSlCooldown.cooldownBars}b`
              : 'خاموش'}
          </span>
        </button>

        {filters.postSlCooldown.enabled && (
          <div className={`rounded-lg border ${compact ? 'p-2' : 'p-2.5'} space-y-2 ${cardSurfaceCls}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className={`text-[10.5px] font-medium ${mutedCls}`}>تعداد SL متوالی:</span>
                <div className={`inline-flex items-center rounded border overflow-hidden ${groupBoxCls}`}>
                  {[1, 2, 3].map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        patchFilters({
                          postSlCooldown: { ...filters.postSlCooldown, consecutiveSlCount: cnt },
                        })
                      }
                      className={`px-2 py-0.5 text-[10.5px] font-mono-num font-bold cursor-pointer ${
                        filters.postSlCooldown.consecutiveSlCount === cnt
                          ? 'bg-rose-500 text-white'
                          : inactiveBtnCls
                      }`}
                    >
                      {cnt}
                    </button>
                  ))}
                </div>
                <input
                  dir="ltr"
                  type="number"
                  min={1}
                  max={10}
                  step={1}
                  disabled={disabled}
                  value={filters.postSlCooldown.consecutiveSlCount}
                  onChange={(e) => {
                    const v = Math.round(Number(e.target.value));
                    if (!Number.isFinite(v) || v < 1) return;
                    patchFilters({
                      postSlCooldown: {
                        ...filters.postSlCooldown,
                        consecutiveSlCount: Math.min(10, v),
                      },
                    });
                  }}
                  className={`w-12 px-1.5 py-0.5 text-[11px] rounded border font-mono-num font-bold outline-none ${inputCls}`}
                />
              </div>

              <div className="flex items-center gap-1.5">
                <span className={`text-[10.5px] font-medium ${mutedCls}`}>توقف (کندل):</span>
                <input
                  dir="ltr"
                  type="number"
                  min={1}
                  max={200}
                  step={1}
                  disabled={disabled}
                  value={filters.postSlCooldown.cooldownBars}
                  onChange={(e) => {
                    const v = Math.round(Number(e.target.value));
                    if (!Number.isFinite(v) || v < 1) return;
                    patchFilters({
                      postSlCooldown: {
                        ...filters.postSlCooldown,
                        cooldownBars: Math.min(200, v),
                      },
                    });
                  }}
                  className={`${numInputPad} rounded border font-mono-num font-bold outline-none ${inputCls}`}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1">
                {[2, 4, 6, 10, 20].map((bars) => (
                  <button
                    key={bars}
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      patchFilters({
                        postSlCooldown: { ...filters.postSlCooldown, cooldownBars: bars },
                      })
                    }
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-num font-bold cursor-pointer ${
                      filters.postSlCooldown.cooldownBars === bars
                        ? 'border-rose-500 bg-rose-500/20 text-rose-600 dark:text-rose-300'
                        : `${groupBoxCls} ${inactiveBtnCls}`
                    }`}
                  >
                    {bars} کندل
                  </button>
                ))}
              </div>
              {showFilteredCount && (
                <span className="text-[10px] font-mono-num font-semibold text-rose-600 dark:text-rose-300">
                  فیلترشده: {(breakdown?.postSlCooldown ?? 0).toLocaleString('en-US')}
                </span>
              )}
            </div>

            <p className={`text-[10px] leading-relaxed ${mutedCls}`}>
              بعد از {filters.postSlCooldown.consecutiveSlCount} استاپ‌لاس متوالی، تا{' '}
              {filters.postSlCooldown.cooldownBars} کندل بعدی هیچ پوزیشن جدیدی باز نمی‌شود و آلارم ورود به صرافی ارسال نمی‌گردد.
            </p>
          </div>
        )}
      </div>

      {/* 1b. Post-Win Alert Skip */}
      <div className="space-y-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={() =>
            patchFilters({
              postWinAlertSkip: {
                ...filters.postWinAlertSkip,
                enabled: !filters.postWinAlertSkip.enabled,
              },
            })
          }
          className={`w-full flex items-center justify-between gap-2 rounded-lg border font-semibold transition-colors cursor-pointer disabled:opacity-50 ${btnPad} ${
            filters.postWinAlertSkip.enabled
              ? useExplicitTheme
                ? isDark
                  ? 'border-violet-500/55 bg-violet-500/15 text-violet-300'
                  : 'border-violet-400 bg-violet-50 text-violet-800'
                : 'border-violet-500/55 bg-violet-500/12 text-violet-800 dark:text-violet-300'
              : inactiveHeaderBtnCls
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <BellOff className="w-3.5 h-3.5 shrink-0" />
            <span>اسکیپ آلارم بعد از ترید موفق (Post-Win Skip Alert)</span>
          </span>
          <span
            dir="ltr"
            className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono-num ${
              filters.postWinAlertSkip.enabled ? 'bg-violet-500 text-white' : inactiveBadgeCls
            }`}
          >
            {filters.postWinAlertSkip.enabled
              ? `≥${filters.postWinAlertSkip.minProfitPct}% → Skip ${filters.postWinAlertSkip.skipTradesCount}`
              : 'خاموش'}
          </span>
        </button>

        {filters.postWinAlertSkip.enabled && (
          <div className={`rounded-lg border ${compact ? 'p-2' : 'p-2.5'} space-y-2 ${cardSurfaceCls}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className={`text-[10.5px] font-medium ${mutedCls}`}>حداقل سود ترید (%):</span>
                <input
                  dir="ltr"
                  type="number"
                  min={0.1}
                  max={1000}
                  step={0.1}
                  disabled={disabled}
                  value={filters.postWinAlertSkip.minProfitPct}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (!Number.isFinite(v) || v < 0.1) return;
                    patchFilters({
                      postWinAlertSkip: {
                        ...filters.postWinAlertSkip,
                        minProfitPct: Math.min(1000, Math.round(v * 100) / 100),
                      },
                    });
                  }}
                  className={`${numInputPad} rounded border font-mono-num font-bold outline-none ${inputCls}`}
                />
              </div>

              <div className="flex items-center gap-1.5">
                <span className={`text-[10.5px] font-medium ${mutedCls}`}>تعداد معامله اسکیپ:</span>
                <div className={`inline-flex items-center rounded border overflow-hidden ${groupBoxCls}`}>
                  {[1, 2, 3, 5].map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        patchFilters({
                          postWinAlertSkip: {
                            ...filters.postWinAlertSkip,
                            skipTradesCount: cnt,
                          },
                        })
                      }
                      className={`px-2 py-0.5 text-[10.5px] font-mono-num font-bold cursor-pointer ${
                        filters.postWinAlertSkip.skipTradesCount === cnt
                          ? 'bg-violet-500 text-white'
                          : inactiveBtnCls
                      }`}
                    >
                      {cnt}
                    </button>
                  ))}
                </div>
                <input
                  dir="ltr"
                  type="number"
                  min={1}
                  max={50}
                  step={1}
                  disabled={disabled}
                  value={filters.postWinAlertSkip.skipTradesCount}
                  onChange={(e) => {
                    const v = Math.round(Number(e.target.value));
                    if (!Number.isFinite(v) || v < 1) return;
                    patchFilters({
                      postWinAlertSkip: {
                        ...filters.postWinAlertSkip,
                        skipTradesCount: Math.min(50, v),
                      },
                    });
                  }}
                  className={`w-12 px-1.5 py-0.5 text-[11px] rounded border font-mono-num font-bold outline-none ${inputCls}`}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1">
                {[1, 2, 3, 5, 10].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      patchFilters({
                        postWinAlertSkip: {
                          ...filters.postWinAlertSkip,
                          minProfitPct: pct,
                        },
                      })
                    }
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-num font-bold cursor-pointer ${
                      filters.postWinAlertSkip.minProfitPct === pct
                        ? 'border-violet-500 bg-violet-500/20 text-violet-600 dark:text-violet-300'
                        : `${groupBoxCls} ${inactiveBtnCls}`
                    }`}
                  >
                    ≥{pct}%
                  </button>
                ))}
              </div>
              {showFilteredCount && (
                <span className="text-[10px] font-mono-num font-semibold text-violet-600 dark:text-violet-300">
                  الرت اسکیپ‌شده: {(breakdown?.postWinAlertSkip ?? 0).toLocaleString('en-US')}
                </span>
              )}
            </div>

            <p className={`text-[10px] leading-relaxed ${mutedCls}`}>
              بعد از بسته شدن هر ترید موفق با سود حداقل{' '}
              <span dir="ltr" className="font-mono-num font-bold">{filters.postWinAlertSkip.minProfitPct}%</span>،
              برای{' '}
              <span dir="ltr" className="font-mono-num font-bold">{filters.postWinAlertSkip.skipTradesCount}</span>{' '}
              سیگنال معامله بعدی آلارم ارسال نمی‌شود، در سود/زیان و نمودار سرمایه محاسبه نمی‌گردد و روی چارت با برچسب{' '}
              <span dir="ltr" className="font-mono-num font-semibold text-violet-500 dark:text-violet-300">Skip Alert</span>{' '}
              نشان داده می‌شود.
            </p>
          </div>
        )}
      </div>

      {/* 2. ATR% Volatility Filter */}
      <div className="space-y-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={() =>
            patchFilters({
              atrVolatility: { ...filters.atrVolatility, enabled: !filters.atrVolatility.enabled },
            })
          }
          className={`w-full flex items-center justify-between gap-2 rounded-lg border font-semibold transition-colors cursor-pointer disabled:opacity-50 ${btnPad} ${
            filters.atrVolatility.enabled
              ? useExplicitTheme
                ? isDark
                  ? 'border-sky-500/55 bg-sky-500/15 text-sky-300'
                  : 'border-sky-400 bg-sky-50 text-sky-800'
                : 'border-sky-500/55 bg-sky-500/12 text-sky-800 dark:text-sky-300'
              : inactiveHeaderBtnCls
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 shrink-0" />
            <span>فیلتر نوسان بازار (حداقل و حداکثر ATR٪)</span>
          </span>
          <span
            dir="ltr"
            className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono-num ${
              filters.atrVolatility.enabled ? 'bg-sky-500 text-slate-950' : inactiveBadgeCls
            }`}
          >
            {filters.atrVolatility.enabled
              ? `ATR(${filters.atrVolatility.period}) ${
                  filters.atrVolatility.minAtrPct > 0 ? `${filters.atrVolatility.minAtrPct}%..` : '≤'
                }${filters.atrVolatility.maxAtrPct > 0 ? `${filters.atrVolatility.maxAtrPct}%` : '∞'}`
              : 'خاموش'}
          </span>
        </button>

        {filters.atrVolatility.enabled && (
          <div className={`rounded-lg border ${compact ? 'p-2' : 'p-2.5'} space-y-2 ${cardSurfaceCls}`}>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-0.5">
                <span className={`block text-[10px] font-medium ${mutedCls}`}>دوره ATR</span>
                <input
                  dir="ltr"
                  type="number"
                  min={2}
                  max={200}
                  step={1}
                  disabled={disabled}
                  value={filters.atrVolatility.period}
                  onChange={(e) => {
                    const v = Math.round(Number(e.target.value));
                    if (!Number.isFinite(v) || v < 2) return;
                    patchFilters({
                      atrVolatility: { ...filters.atrVolatility, period: Math.min(200, v) },
                    });
                  }}
                  className={`w-full px-2 py-1 text-[11px] rounded border font-mono-num font-bold outline-none ${inputCls}`}
                />
              </label>
              <label className="space-y-0.5">
                <span className={`block text-[10px] font-medium ${mutedCls}`}>حداقل ATR٪ (۰=خاموش)</span>
                <input
                  dir="ltr"
                  type="number"
                  min={0}
                  max={100}
                  step={0.05}
                  disabled={disabled}
                  value={filters.atrVolatility.minAtrPct}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (!Number.isFinite(v) || v < 0) return;
                    patchFilters({
                      atrVolatility: { ...filters.atrVolatility, minAtrPct: Math.min(100, v) },
                    });
                  }}
                  className={`w-full px-2 py-1 text-[11px] rounded border font-mono-num font-bold outline-none ${inputCls}`}
                />
              </label>
              <label className="space-y-0.5">
                <span className={`block text-[10px] font-medium ${mutedCls}`}>حداکثر ATR٪ (۰=خاموش)</span>
                <input
                  dir="ltr"
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  disabled={disabled}
                  value={filters.atrVolatility.maxAtrPct}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (!Number.isFinite(v) || v < 0) return;
                    patchFilters({
                      atrVolatility: { ...filters.atrVolatility, maxAtrPct: Math.min(100, v) },
                    });
                  }}
                  className={`w-full px-2 py-1 text-[11px] rounded border font-mono-num font-bold outline-none ${inputCls}`}
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1">
                {[
                  { label: '0.25%–2%', min: 0.25, max: 2 },
                  { label: '0.5%–3%', min: 0.5, max: 3 },
                  { label: '≤ 1.5%', min: 0, max: 1.5 },
                  { label: '≤ 2.5%', min: 0, max: 2.5 },
                ].map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    disabled={disabled}
                    dir="ltr"
                    onClick={() =>
                      patchFilters({
                        atrVolatility: {
                          ...filters.atrVolatility,
                          minAtrPct: p.min,
                          maxAtrPct: p.max,
                        },
                      })
                    }
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-num font-bold cursor-pointer ${
                      Math.abs(filters.atrVolatility.minAtrPct - p.min) < 1e-6 &&
                      Math.abs(filters.atrVolatility.maxAtrPct - p.max) < 1e-6
                        ? 'border-sky-500 bg-sky-500/20 text-sky-600 dark:text-sky-300'
                        : `${groupBoxCls} ${inactiveBtnCls}`
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {showFilteredCount && (
                <span className="text-[10px] font-mono-num font-semibold text-sky-600 dark:text-sky-300">
                  فیلترشده: {(breakdown?.atrVolatility ?? 0).toLocaleString('en-US')}
                </span>
              )}
            </div>

            <p className={`text-[10px] leading-relaxed ${mutedCls}`}>
              نوسان میانگین ATR({filters.atrVolatility.period}) به درصد قیمت محاسبه می‌شود؛ اگر بازار بیش از حد راکد (کمتر از حداقل) یا بیش از حد پرنوسان (بیشتر از حداکثر) باشد، ورود لغو می‌شود.
            </p>
          </div>
        )}
      </div>

      {/* 3. Relative Volume Ratio Filter */}
      <div className="space-y-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={() =>
            patchFilters({
              volumeRatio: { ...filters.volumeRatio, enabled: !filters.volumeRatio.enabled },
            })
          }
          className={`w-full flex items-center justify-between gap-2 rounded-lg border font-semibold transition-colors cursor-pointer disabled:opacity-50 ${btnPad} ${
            filters.volumeRatio.enabled
              ? useExplicitTheme
                ? isDark
                  ? 'border-violet-500/55 bg-violet-500/15 text-violet-300'
                  : 'border-violet-400 bg-violet-50 text-violet-800'
                : 'border-violet-500/55 bg-violet-500/12 text-violet-800 dark:text-violet-300'
              : inactiveHeaderBtnCls
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <BarChart2 className="w-3.5 h-3.5 shrink-0" />
            <span>فیلتر حجم غیرعادی (نسبت به میانگین حجم)</span>
          </span>
          <span
            dir="ltr"
            className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono-num ${
              filters.volumeRatio.enabled ? 'bg-violet-500 text-white' : inactiveBadgeCls
            }`}
          >
            {filters.volumeRatio.enabled
              ? `${filters.volumeRatio.minRatio > 0 ? `${filters.volumeRatio.minRatio}x..` : '≤'}${
                  filters.volumeRatio.maxRatio > 0 ? `${filters.volumeRatio.maxRatio}x` : '∞'
                }`
              : 'خاموش'}
          </span>
        </button>

        {filters.volumeRatio.enabled && (
          <div className={`rounded-lg border ${compact ? 'p-2' : 'p-2.5'} space-y-2 ${cardSurfaceCls}`}>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-0.5">
                <span className={`block text-[10px] font-medium ${mutedCls}`}>دوره SMA حجم</span>
                <input
                  dir="ltr"
                  type="number"
                  min={2}
                  max={200}
                  step={1}
                  disabled={disabled}
                  value={filters.volumeRatio.maPeriod}
                  onChange={(e) => {
                    const v = Math.round(Number(e.target.value));
                    if (!Number.isFinite(v) || v < 2) return;
                    patchFilters({
                      volumeRatio: { ...filters.volumeRatio, maPeriod: Math.min(200, v) },
                    });
                  }}
                  className={`w-full px-2 py-1 text-[11px] rounded border font-mono-num font-bold outline-none ${inputCls}`}
                />
              </label>
              <label className="space-y-0.5">
                <span className={`block text-[10px] font-medium ${mutedCls}`}>حداقل ضریب (۰=خاموش)</span>
                <input
                  dir="ltr"
                  type="number"
                  min={0}
                  max={50}
                  step={0.1}
                  disabled={disabled}
                  value={filters.volumeRatio.minRatio}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (!Number.isFinite(v) || v < 0) return;
                    patchFilters({
                      volumeRatio: { ...filters.volumeRatio, minRatio: Math.min(50, v) },
                    });
                  }}
                  className={`w-full px-2 py-1 text-[11px] rounded border font-mono-num font-bold outline-none ${inputCls}`}
                />
              </label>
              <label className="space-y-0.5">
                <span className={`block text-[10px] font-medium ${mutedCls}`}>حداکثر ضریب (۰=خاموش)</span>
                <input
                  dir="ltr"
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  disabled={disabled}
                  value={filters.volumeRatio.maxRatio}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (!Number.isFinite(v) || v < 0) return;
                    patchFilters({
                      volumeRatio: { ...filters.volumeRatio, maxRatio: Math.min(100, v) },
                    });
                  }}
                  className={`w-full px-2 py-1 text-[11px] rounded border font-mono-num font-bold outline-none ${inputCls}`}
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1">
                {[
                  { label: '0.4x–2.5x', min: 0.4, max: 2.5 },
                  { label: '0.5x–3x', min: 0.5, max: 3 },
                  { label: '≤ 2x', min: 0, max: 2 },
                  { label: '≥ 0.5x', min: 0.5, max: 0 },
                ].map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    disabled={disabled}
                    dir="ltr"
                    onClick={() =>
                      patchFilters({
                        volumeRatio: {
                          ...filters.volumeRatio,
                          minRatio: p.min,
                          maxRatio: p.max,
                        },
                      })
                    }
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-num font-bold cursor-pointer ${
                      Math.abs(filters.volumeRatio.minRatio - p.min) < 1e-6 &&
                      Math.abs(filters.volumeRatio.maxRatio - p.max) < 1e-6
                        ? 'border-violet-500 bg-violet-500/20 text-violet-600 dark:text-violet-300'
                        : `${groupBoxCls} ${inactiveBtnCls}`
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {showFilteredCount && (
                <span className="text-[10px] font-mono-num font-semibold text-violet-600 dark:text-violet-300">
                  فیلترشده: {(breakdown?.volumeRatio ?? 0).toLocaleString('en-US')}
                </span>
              )}
            </div>

            <p className={`text-[10px] leading-relaxed ${mutedCls}`}>
              نسبت حجم کندل ورود به میانگین SMA({filters.volumeRatio.maPeriod}) سنجیده می‌شود؛ جلوی ورود روی کندل‌های اسپایک خبری/لیکوییدیشن یا کندل‌های بی‌حجم را می‌گیرد.
            </p>
          </div>
        )}
      </div>

      {/* 4. Session / Time-of-Day & Weekday Filter */}
      <div className="space-y-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={() =>
            patchFilters({
              sessionTime: { ...filters.sessionTime, enabled: !filters.sessionTime.enabled },
            })
          }
          className={`w-full flex items-center justify-between gap-2 rounded-lg border font-semibold transition-colors cursor-pointer disabled:opacity-50 ${btnPad} ${
            filters.sessionTime.enabled
              ? useExplicitTheme
                ? isDark
                  ? 'border-indigo-500/55 bg-indigo-500/15 text-indigo-300'
                  : 'border-indigo-400 bg-indigo-50 text-indigo-800'
                : 'border-indigo-500/55 bg-indigo-500/12 text-indigo-800 dark:text-indigo-300'
              : inactiveHeaderBtnCls
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span>فیلتر ساعت و روز معاملاتی (UTC)</span>
          </span>
          <span
            className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono-num ${
              filters.sessionTime.enabled ? 'bg-indigo-500 text-white' : inactiveBadgeCls
            }`}
          >
            {filters.sessionTime.enabled
              ? filters.sessionTime.hoursUtc.length + filters.sessionTime.daysUtc.length > 0
                ? `${filters.sessionTime.mode === 'allow' ? 'مجاز' : 'مسدود'}: ${filters.sessionTime.hoursUtc.length}س / ${filters.sessionTime.daysUtc.length}ر`
                : 'انتخاب نشده'
              : 'خاموش'}
          </span>
        </button>

        {filters.sessionTime.enabled && (
          <div className={`rounded-lg border ${compact ? 'p-2' : 'p-2.5'} space-y-2 ${cardSurfaceCls}`}>
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className={`inline-flex items-center rounded border overflow-hidden ${groupBoxCls}`}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    patchFilters({ sessionTime: { ...filters.sessionTime, mode: 'block' } })
                  }
                  className={`px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                    filters.sessionTime.mode === 'block'
                      ? 'bg-indigo-500 text-white'
                      : inactiveBtnCls
                  }`}
                >
                  مسدودسازی انتخاب‌ها
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    patchFilters({ sessionTime: { ...filters.sessionTime, mode: 'allow' } })
                  }
                  className={`px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                    filters.sessionTime.mode === 'allow'
                      ? 'bg-indigo-500 text-white'
                      : inactiveBtnCls
                  }`}
                >
                  فقط اجازه در انتخاب‌ها
                </button>
              </div>

              {showFilteredCount && (
                <span className="text-[10px] font-mono-num font-semibold text-indigo-600 dark:text-indigo-300">
                  فیلترشده: {(breakdown?.sessionTime ?? 0).toLocaleString('en-US')}
                </span>
              )}
            </div>

            {/* Quick Session Presets */}
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  patchFilters({
                    sessionTime: { ...filters.sessionTime, hoursUtc: [13, 14, 15] },
                  })
                }
                className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold cursor-pointer ${groupBoxCls} ${inactiveBtnCls}`}
              >
                باز شدن NY (13-15)
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  patchFilters({
                    sessionTime: {
                      ...filters.sessionTime,
                      hoursUtc: [0, 1, 2, 3, 4, 5, 6, 7],
                    },
                  })
                }
                className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold cursor-pointer ${groupBoxCls} ${inactiveBtnCls}`}
              >
                آسیا (00-07)
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  patchFilters({
                    sessionTime: {
                      ...filters.sessionTime,
                      hoursUtc: [7, 8, 9, 10, 11, 12, 13, 14, 15],
                    },
                  })
                }
                className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold cursor-pointer ${groupBoxCls} ${inactiveBtnCls}`}
              >
                لندن (07-15)
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  patchFilters({
                    sessionTime: { ...filters.sessionTime, daysUtc: [0, 6] },
                  })
                }
                className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold cursor-pointer ${groupBoxCls} ${inactiveBtnCls}`}
              >
                آخر هفته (ش/ی)
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  patchFilters({
                    sessionTime: { ...filters.sessionTime, hoursUtc: [], daysUtc: [] },
                  })
                }
                className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold cursor-pointer ${groupBoxCls} text-rose-500 hover:text-rose-400`}
              >
                پاک کردن
              </button>
            </div>

            {/* 24h UTC Grid */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className={`text-[10px] font-medium ${mutedCls}`}>ساعت‌های UTC (تهران = UTC + 3:30):</span>
              </div>
              <div dir="ltr" className="grid grid-cols-8 sm:grid-cols-12 gap-1">
                {Array.from({ length: 24 }, (_, h) => {
                  const selected = filters.sessionTime.hoursUtc.includes(h);
                  return (
                    <button
                      key={h}
                      type="button"
                      disabled={disabled}
                      onClick={() => toggleHour(h)}
                      className={`py-0.5 rounded border text-[10px] font-mono-num font-bold cursor-pointer transition-colors ${
                        selected
                          ? filters.sessionTime.mode === 'allow'
                            ? 'border-emerald-500 bg-emerald-500 text-slate-950'
                            : 'border-indigo-500 bg-indigo-500 text-white'
                          : `${groupBoxCls} ${inactiveBtnCls}`
                      }`}
                    >
                      {String(h).padStart(2, '0')}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 7 Weekdays Strip */}
            <div className="space-y-1">
              <span className={`block text-[10px] font-medium ${mutedCls}`}>روزهای هفته (UTC):</span>
              <div className="grid grid-cols-7 gap-1">
                {WEEKDAYS_FA.map((day) => {
                  const selected = filters.sessionTime.daysUtc.includes(day.id);
                  return (
                    <button
                      key={day.id}
                      type="button"
                      disabled={disabled}
                      title={day.full}
                      onClick={() => toggleDay(day.id)}
                      className={`py-1 rounded border text-[10px] font-semibold cursor-pointer transition-colors truncate ${
                        selected
                          ? filters.sessionTime.mode === 'allow'
                            ? 'border-emerald-500 bg-emerald-500 text-slate-950'
                            : 'border-indigo-500 bg-indigo-500 text-white'
                          : `${groupBoxCls} ${inactiveBtnCls}`
                      }`}
                    >
                      {compact ? day.short : day.full}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 5. EMA Trend & ADX Strength Filter */}
      <div className="space-y-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={() =>
            patchFilters({
              trendAdx: { ...filters.trendAdx, enabled: !filters.trendAdx.enabled },
            })
          }
          className={`w-full flex items-center justify-between gap-2 rounded-lg border font-semibold transition-colors cursor-pointer disabled:opacity-50 ${btnPad} ${
            filters.trendAdx.enabled
              ? useExplicitTheme
                ? isDark
                  ? 'border-emerald-500/55 bg-emerald-500/15 text-emerald-300'
                  : 'border-emerald-500 bg-emerald-50 text-emerald-800'
                : 'border-emerald-500/55 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
              : inactiveHeaderBtnCls
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 shrink-0" />
            <span>فیلتر روند (EMA) و قدرت روند (ADX)</span>
          </span>
          <span
            dir="ltr"
            className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono-num ${
              filters.trendAdx.enabled ? 'bg-emerald-500 text-slate-950' : inactiveBadgeCls
            }`}
          >
            {filters.trendAdx.enabled
              ? [
                  filters.trendAdx.emaEnabled ? `EMA${filters.trendAdx.emaPeriod}` : null,
                  filters.trendAdx.adxEnabled &&
                  (filters.trendAdx.minAdx > 0 || filters.trendAdx.maxAdx > 0)
                    ? `ADX${filters.trendAdx.maxAdx > 0 ? `≤${filters.trendAdx.maxAdx}` : `≥${filters.trendAdx.minAdx}`}`
                    : null,
                ]
                  .filter(Boolean)
                  .join('+') || 'فعال'
              : 'خاموش'}
          </span>
        </button>

        {filters.trendAdx.enabled && (
          <div className={`rounded-lg border ${compact ? 'p-2' : 'p-2.5'} space-y-2.5 ${cardSurfaceCls}`}>
            {/* Sub-filter A: EMA Trend */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    patchFilters({
                      trendAdx: { ...filters.trendAdx, emaEnabled: !filters.trendAdx.emaEnabled },
                    })
                  }
                  className="inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <span
                    className={`inline-flex items-center justify-center w-4 h-4 rounded border transition-colors ${
                      filters.trendAdx.emaEnabled
                        ? 'border-emerald-500 bg-emerald-500 text-slate-950'
                        : `${groupBoxCls} text-transparent`
                    }`}
                  >
                    <Check className="w-3 h-3 stroke-[3]" />
                  </span>
                  <span className={`text-[11px] font-bold ${titleCls}`}>فیلتر روند EMA</span>
                </button>

                {filters.trendAdx.emaEnabled && (
                  <div className={`inline-flex items-center rounded border overflow-hidden ${groupBoxCls}`}>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        patchFilters({ trendAdx: { ...filters.trendAdx, emaMode: 'with_trend' } })
                      }
                      className={`px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                        filters.trendAdx.emaMode === 'with_trend'
                          ? 'bg-emerald-500 text-slate-950'
                          : inactiveBtnCls
                      }`}
                    >
                      هم‌جهت روند
                    </button>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        patchFilters({ trendAdx: { ...filters.trendAdx, emaMode: 'counter_trend' } })
                      }
                      className={`px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                        filters.trendAdx.emaMode === 'counter_trend'
                          ? 'bg-amber-500 text-slate-950'
                          : inactiveBtnCls
                      }`}
                    >
                      خلاف روند (بازگشتی)
                    </button>
                  </div>
                )}
              </div>

              {filters.trendAdx.emaEnabled && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`text-[10px] font-medium ${mutedCls}`}>دوره EMA:</span>
                  <input
                    dir="ltr"
                    type="number"
                    min={5}
                    max={500}
                    step={1}
                    disabled={disabled}
                    value={filters.trendAdx.emaPeriod}
                    onChange={(e) => {
                      const v = Math.round(Number(e.target.value));
                      if (!Number.isFinite(v) || v < 5) return;
                      patchFilters({
                        trendAdx: { ...filters.trendAdx, emaPeriod: Math.min(500, v) },
                      });
                    }}
                    className={`w-16 px-2 py-0.5 text-[11px] rounded border font-mono-num font-bold outline-none ${inputCls}`}
                  />
                  {[50, 100, 200].map((len) => (
                    <button
                      key={len}
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        patchFilters({ trendAdx: { ...filters.trendAdx, emaPeriod: len } })
                      }
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-num font-bold cursor-pointer ${
                        filters.trendAdx.emaPeriod === len
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-600 dark:text-emerald-300'
                          : `${groupBoxCls} ${inactiveBtnCls}`
                      }`}
                    >
                      EMA {len}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Sub-filter B: ADX Strength */}
            <div className={`pt-2 border-t ${dividerCls} space-y-1.5`}>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    patchFilters({
                      trendAdx: { ...filters.trendAdx, adxEnabled: !filters.trendAdx.adxEnabled },
                    })
                  }
                  className="inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <span
                    className={`inline-flex items-center justify-center w-4 h-4 rounded border transition-colors ${
                      filters.trendAdx.adxEnabled
                        ? 'border-emerald-500 bg-emerald-500 text-slate-950'
                        : `${groupBoxCls} text-transparent`
                    }`}
                  >
                    <Check className="w-3 h-3 stroke-[3]" />
                  </span>
                  <span className={`text-[11px] font-bold ${titleCls}`}>فیلتر قدرت روند ADX</span>
                </button>

                {showFilteredCount && (
                  <span className="text-[10px] font-mono-num font-semibold text-emerald-600 dark:text-emerald-300">
                    فیلترشده: {(breakdown?.trendAdx ?? 0).toLocaleString('en-US')}
                  </span>
                )}
              </div>

              {filters.trendAdx.adxEnabled && (
                <>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-0.5">
                      <span className={`block text-[10px] font-medium ${mutedCls}`}>دوره ADX</span>
                      <input
                        dir="ltr"
                        type="number"
                        min={2}
                        max={100}
                        step={1}
                        disabled={disabled}
                        value={filters.trendAdx.adxPeriod}
                        onChange={(e) => {
                          const v = Math.round(Number(e.target.value));
                          if (!Number.isFinite(v) || v < 2) return;
                          patchFilters({
                            trendAdx: { ...filters.trendAdx, adxPeriod: Math.min(100, v) },
                          });
                        }}
                        className={`w-full px-2 py-1 text-[11px] rounded border font-mono-num font-bold outline-none ${inputCls}`}
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className={`block text-[10px] font-medium ${mutedCls}`}>حداقل ADX (۰=خاموش)</span>
                      <input
                        dir="ltr"
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        disabled={disabled}
                        value={filters.trendAdx.minAdx}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isFinite(v) || v < 0) return;
                          patchFilters({
                            trendAdx: { ...filters.trendAdx, minAdx: Math.min(100, v) },
                          });
                        }}
                        className={`w-full px-2 py-1 text-[11px] rounded border font-mono-num font-bold outline-none ${inputCls}`}
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className={`block text-[10px] font-medium ${mutedCls}`}>حداکثر ADX (۰=خاموش)</span>
                      <input
                        dir="ltr"
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        disabled={disabled}
                        value={filters.trendAdx.maxAdx}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isFinite(v) || v < 0) return;
                          patchFilters({
                            trendAdx: { ...filters.trendAdx, maxAdx: Math.min(100, v) },
                          });
                        }}
                        className={`w-full px-2 py-1 text-[11px] rounded border font-mono-num font-bold outline-none ${inputCls}`}
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    {[
                      { label: 'بازگشتی: ADX ≤ 30', min: 0, max: 30 },
                      { label: 'بازگشتی سخت: ADX ≤ 22', min: 0, max: 22 },
                      { label: 'روندی: ADX ≥ 20', min: 20, max: 0 },
                    ].map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          patchFilters({
                            trendAdx: { ...filters.trendAdx, minAdx: p.min, maxAdx: p.max },
                          })
                        }
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold cursor-pointer ${
                          Math.abs(filters.trendAdx.minAdx - p.min) < 1e-6 &&
                          Math.abs(filters.trendAdx.maxAdx - p.max) < 1e-6
                            ? 'border-emerald-500 bg-emerald-500/20 text-emerald-600 dark:text-emerald-300'
                            : `${groupBoxCls} ${inactiveBtnCls}`
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            <p className={`text-[10px] leading-relaxed ${mutedCls}`}>
              برای استراتژی‌های بازگشتی (Mean Reversion) تنظیم حداکثر ADX (مثل ۳۰) جلوی ورود در روندهای قوی یک‌طرفه را می‌گیرد؛ EMA نیز جهت ورود را نسبت به میانگین متحرک فیلتر می‌کند.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
