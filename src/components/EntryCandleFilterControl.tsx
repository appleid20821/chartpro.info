import { Check, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { BacktestSettings, EntryCandleFilterRule } from '../types/market';
import {
  buildSettingsPatchWithCandleRules,
  createNextEntryCandleRule,
  ENTRY_CANDLE_DIR_OPTIONS,
  ENTRY_CANDLE_MODE_OPTIONS,
  formatEntryCandleRuleFa,
  getActiveEntryCandleRules,
  getEffectiveEntryCandleRules,
  normalizeEntryCandleFilterLogic,
} from '../lib/entryCandleFilter';

interface EntryCandleFilterControlProps {
  settings: BacktestSettings;
  onSettingsChange: (next: BacktestSettings) => void;
  filteredCount?: number;
  showFilteredCount?: boolean;
  disabled?: boolean;
  compact?: boolean;
  /** Optional explicit theme override (used by floating modals that manage theme via prop). */
  isDark?: boolean;
}

export function EntryCandleFilterControl({
  settings,
  onSettingsChange,
  filteredCount = 0,
  showFilteredCount = false,
  disabled = false,
  compact = false,
  isDark,
}: EntryCandleFilterControlProps) {
  const filterEnabled = Boolean(settings.maxEntryCandleSizeEnabled);
  const rules = getEffectiveEntryCandleRules(settings);
  const activeRules = getActiveEntryCandleRules(settings);
  const logic = normalizeEntryCandleFilterLogic(settings.entryCandleFilterLogic);

  const commitRules = (
    nextRules: EntryCandleFilterRule[],
    extra?: { enabled?: boolean; logic?: 'any' | 'all' }
  ) => {
    onSettingsChange(buildSettingsPatchWithCandleRules(settings, nextRules, extra));
  };

  const updateRule = (id: string, patch: Partial<EntryCandleFilterRule>) => {
    const next = rules.map((r) => (r.id === id ? { ...r, ...patch } : r));
    commitRules(next);
  };

  const addRule = () => {
    if (rules.length >= 10) return;
    commitRules([...rules, createNextEntryCandleRule(rules)], { enabled: true });
  };

  const removeRule = (id: string) => {
    if (rules.length <= 1) return;
    commitRules(rules.filter((r) => r.id !== id));
  };

  // Style helpers supporting both Tailwind `dark:` class (StrategyPanel) and explicit `isDark` prop (FloatingPineStrategyModal)
  const useExplicitTheme = typeof isDark === 'boolean';
  const cardCls = useExplicitTheme
    ? isDark
      ? 'border-slate-700/80 bg-slate-950/55'
      : 'border-slate-200 bg-slate-50/80'
    : 'border-slate-200 dark:border-[#243047] bg-slate-50/70 dark:bg-[#0B101A]';

  const groupBoxCls = useExplicitTheme
    ? isDark
      ? 'border-slate-700 bg-slate-950/80'
      : 'border-slate-300 bg-white'
    : 'border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0D121D]';

  const inputCls = useExplicitTheme
    ? isDark
      ? 'border-slate-700 bg-slate-950 text-slate-100 focus:border-amber-400'
      : 'border-slate-300 bg-white text-slate-900 focus:border-amber-500'
    : 'border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0D121D] text-slate-900 dark:text-slate-100 focus:border-amber-500';

  const mutedTextCls = useExplicitTheme
    ? isDark
      ? 'text-slate-400'
      : 'text-slate-500'
    : 'text-slate-500 dark:text-slate-400';

  const inactiveBtnCls = useExplicitTheme
    ? isDark
      ? 'text-slate-400 hover:text-slate-200'
      : 'text-slate-600 hover:text-slate-900'
    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200';

  const headerBtnCls = filterEnabled
    ? useExplicitTheme
      ? isDark
        ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
        : 'border-amber-500 bg-amber-50 text-amber-800'
      : 'border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-300'
    : useExplicitTheme
      ? isDark
        ? 'border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-amber-500/40'
        : 'border-slate-300 bg-white text-slate-700 hover:border-amber-500/40'
      : 'border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0D121D] text-slate-700 dark:text-slate-300 hover:border-amber-500/40';

  const headerBadgeText = !filterEnabled
    ? 'خاموش'
    : activeRules.length === 0
      ? 'بدون شرط فعال'
      : activeRules.length === 1
        ? `≤ ${activeRules[0].maxPct}%`
        : `${activeRules.length} شرط همزمان`;

  const summaryText =
    activeRules.length === 0
      ? 'هیچ شرط فعالی انتخاب نشده است.'
      : `اگر ${activeRules.map((r) => `(${formatEntryCandleRuleFa(r)})`).join(logic === 'all' ? ' و همزمان ' : ' یا ')} باشد، پوزیشن باز نمی‌شود و آلارم ورود به صرافی ارسال نمی‌گردد.`;

  return (
    <div
      className={`pt-2 border-t ${
        useExplicitTheme ? 'border-slate-500/15' : 'border-slate-200 dark:border-[#1E2636]'
      } space-y-2`}
    >
      <button
        type="button"
        disabled={disabled}
        onClick={() => commitRules(rules, { enabled: !filterEnabled })}
        className={`w-full flex items-center justify-between gap-2 ${
          compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3 py-2 text-xs'
        } rounded-lg border font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${headerBtnCls}`}
      >
        <span className="inline-flex items-center gap-1.5">
          <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
          <span>فیلتر حداکثر اندازه کندل ورود</span>
        </span>
        <span
          dir={activeRules.length === 1 && filterEnabled ? 'ltr' : 'rtl'}
          className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono-num ${
            filterEnabled && activeRules.length > 0
              ? 'bg-amber-500 text-slate-950'
              : useExplicitTheme
                ? isDark
                  ? 'bg-slate-800 text-slate-400'
                  : 'bg-slate-200 text-slate-600'
                : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
          }`}
        >
          {headerBadgeText}
        </span>
      </button>

      {filterEnabled && (
        <div className="space-y-2">
          {/* Simultaneous Rule Cards */}
          <div className="space-y-1.5">
            {rules.map((rule, idx) => (
              <div
                key={rule.id}
                className={`rounded-lg border ${compact ? 'p-2' : 'p-2.5'} space-y-1.5 transition-opacity ${cardCls} ${
                  rule.enabled ? 'opacity-100' : 'opacity-60'
                }`}
              >
                {/* Row 1: Enable toggle + Mode selector + Delete */}
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => updateRule(rule.id, { enabled: !rule.enabled })}
                      title={rule.enabled ? 'غیرفعال کردن این شرط' : 'فعال کردن این شرط'}
                      className={`inline-flex items-center justify-center w-5 h-5 rounded border transition-colors cursor-pointer disabled:opacity-50 ${
                        rule.enabled
                          ? 'border-amber-500 bg-amber-500 text-slate-950'
                          : `${groupBoxCls} text-transparent`
                      }`}
                    >
                      <Check className="w-3 h-3 stroke-[3]" />
                    </button>

                    <span className={`text-[10px] font-mono-num font-bold ${mutedTextCls}`}>
                      #{idx + 1}
                    </span>

                    <div
                      className={`inline-flex flex-wrap items-center rounded border overflow-hidden ${groupBoxCls}`}
                    >
                      {ENTRY_CANDLE_MODE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={disabled}
                          onClick={() => updateRule(rule.id, { mode: opt.id })}
                          className={`${
                            compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[10.5px]'
                          } font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                            rule.mode === opt.id
                              ? 'bg-amber-500 text-slate-950'
                              : inactiveBtnCls
                          }`}
                        >
                          {opt.labelFa}
                        </button>
                      ))}
                    </div>
                  </div>

                  {rules.length > 1 && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => removeRule(rule.id)}
                      title="حذف این شرط"
                      className={`p-1 rounded transition-colors cursor-pointer disabled:opacity-50 ${
                        useExplicitTheme
                          ? isDark
                            ? 'text-slate-500 hover:text-rose-400 hover:bg-rose-500/10'
                            : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
                          : 'text-slate-400 hover:text-rose-500 hover:bg-rose-500/10'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Row 2: Max % input + Presets + Bullish/Bearish direction */}
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="flex items-center gap-1">
                      <input
                        dir="ltr"
                        type="number"
                        min={0.05}
                        max={100}
                        step={0.1}
                        disabled={disabled}
                        value={rule.maxPct}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isFinite(v) || v <= 0) return;
                          updateRule(rule.id, { maxPct: Math.max(0.01, Math.min(100, v)) });
                        }}
                        className={`${
                          compact ? 'w-16 px-1.5 py-0.5 text-[11px]' : 'w-20 px-2 py-1 text-xs'
                        } rounded border font-mono-num font-bold outline-none disabled:opacity-50 ${inputCls}`}
                      />
                      <span className={`text-[10.5px] font-mono-num font-semibold ${mutedTextCls}`}>
                        %
                      </span>
                    </div>

                    <div className="inline-flex items-center gap-1">
                      {[0.5, 1, 2, 3].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          disabled={disabled}
                          dir="ltr"
                          onClick={() => updateRule(rule.id, { maxPct: preset })}
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-num font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                            Math.abs(rule.maxPct - preset) < 1e-6
                              ? 'border-amber-500 bg-amber-500/20 text-amber-700 dark:text-amber-300'
                              : `${groupBoxCls} ${inactiveBtnCls}`
                          }`}
                        >
                          {preset}%
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-1">
                    <span className={`text-[10px] font-medium ${mutedTextCls}`}>جهت:</span>
                    <div
                      className={`inline-flex items-center rounded border overflow-hidden ${groupBoxCls}`}
                    >
                      {ENTRY_CANDLE_DIR_OPTIONS.map((dirOpt) => {
                        const isSelected = rule.direction === dirOpt.id;
                        const activeStyle =
                          dirOpt.id === 'bullish'
                            ? 'bg-emerald-500 text-slate-950'
                            : dirOpt.id === 'bearish'
                              ? 'bg-rose-500 text-white'
                              : 'bg-amber-500 text-slate-950';
                        return (
                          <button
                            key={dirOpt.id}
                            type="button"
                            disabled={disabled}
                            onClick={() => updateRule(rule.id, { direction: dirOpt.id })}
                            className={`${
                              compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[10.5px]'
                            } font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                              isSelected ? activeStyle : inactiveBtnCls
                            }`}
                          >
                            {dirOpt.labelFa}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Add Rule + Combinator Logic + Filtered Counter */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {rules.length < 10 && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={addRule}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[10.5px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                    useExplicitTheme
                      ? isDark
                        ? 'border-amber-500/45 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                        : 'border-amber-400 bg-amber-50 text-amber-800 hover:bg-amber-100'
                      : 'border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20'
                  }`}
                >
                  <Plus className="w-3 h-3" />
                  <span>افزودن شرط همزمان</span>
                </button>
              )}

              {activeRules.length >= 2 && (
                <div
                  className={`inline-flex items-center rounded-md border overflow-hidden ${groupBoxCls}`}
                  title="نحوه ترکیب شروط همزمان"
                >
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => commitRules(rules, { logic: 'any' })}
                    className={`px-2 py-1 text-[10px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      logic === 'any' ? 'bg-amber-500 text-slate-950' : inactiveBtnCls
                    }`}
                  >
                    هر کدام (OR)
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => commitRules(rules, { logic: 'all' })}
                    className={`px-2 py-1 text-[10px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      logic === 'all' ? 'bg-amber-500 text-slate-950' : inactiveBtnCls
                    }`}
                  >
                    همه با هم (AND)
                  </button>
                </div>
              )}
            </div>

            {showFilteredCount && (
              <span
                className={`text-[10.5px] font-mono-num font-semibold ${
                  useExplicitTheme
                    ? isDark
                      ? 'text-amber-300'
                      : 'text-amber-700'
                    : 'text-amber-700 dark:text-amber-300'
                }`}
              >
                {compact
                  ? `فیلترشده: ${filteredCount.toLocaleString('en-US')}`
                  : `ورود فیلترشده در بکتست: ${filteredCount.toLocaleString('en-US')} بار`}
              </span>
            )}
          </div>

          <p className={`text-[10px] leading-relaxed ${mutedTextCls}`}>{summaryText}</p>
        </div>
      )}

      {!filterEnabled && (
        <p className={`text-[10.5px] ${mutedTextCls}`}>
          می‌توانید چند شرط همزمان (مثلاً بدنه ۲٪ + شدو ۱٪ صعودی) برای جلوگیری از ورود روی کندل‌های بزرگ تعریف کنید (روی بکتست و آلارم سرور هم‌زمان اعمال می‌شود).
        </p>
      )}
    </div>
  );
}
