import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, Crosshair, LayoutGrid, Lock, Palette, Clock, Radio } from 'lucide-react';
import {
  CHART_GRID_LAYOUTS,
  type ChartGridLayout,
} from '../lib/multiChartWorkspace';
import { VipBadge } from './VipBadge';

interface MultiChartLayoutMenuProps {
  layout: ChartGridLayout;
  activePaneIndex: number;
  activePairLabel: string;
  isProVip: boolean;
  hasPremiumAccess: boolean;
  zoomedPaneIndex: number | null;
  allLiveMode: boolean;
  onToggleAllLiveMode: () => void;
  syncCrosshair: boolean;
  onToggleSyncCrosshair: () => void;
  onSelectLayout: (nextLayout: ChartGridLayout) => void;
  onExitZoom: () => void;
  onSyncStrategyToAll: () => void;
  onSyncTimeframeToAll: () => void;
  onSyncStyleToAll: () => void;
}

function GridThumb({ cols, rows, active }: { cols: number; rows: number; active: boolean }) {
  const total = cols * rows;
  return (
    <div
      style={{
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
      }}
      className="grid gap-[1.5px] w-6 h-5 p-[2px] rounded border border-current/30 shrink-0"
      aria-hidden="true"
    >
      {Array.from({ length: total }, (_, idx) => (
        <span
          key={idx}
          className={`rounded-[1px] ${
            active ? 'bg-blue-500' : 'bg-current opacity-65'
          }`}
        />
      ))}
    </div>
  );
}

export function MultiChartLayoutMenu({
  layout,
  activePaneIndex,
  activePairLabel,
  isProVip,
  hasPremiumAccess,
  zoomedPaneIndex,
  allLiveMode,
  onToggleAllLiveMode,
  syncCrosshair,
  onToggleSyncCrosshair,
  onSelectLayout,
  onExitZoom,
  onSyncStrategyToAll,
  onSyncTimeframeToAll,
  onSyncStyleToAll,
}: MultiChartLayoutMenuProps) {
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const showToast = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 1800);
  };

  return (
    <div ref={wrapRef} className="relative flex flex-wrap items-center gap-1 shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="چیدمان چندچارته همزمان (۱ و ۲ رایگان · ۴، ۸ و ۱۶ چارت VIP)"
        className={`inline-flex items-center gap-1 xl:gap-1.5 px-2 py-1 xl:px-2.5 xl:py-1.5 text-[11px] xl:text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          layout > 1 || open
            ? 'border-blue-500/60 bg-blue-500/15 text-blue-700 dark:text-blue-300 hover:bg-blue-500/20'
            : 'border-slate-200 dark:border-[#1E2636] text-slate-700 dark:text-slate-200 hover:border-blue-500/45 hover:text-blue-600 dark:hover:text-blue-400'
        }`}
      >
        <LayoutGrid className="w-3 h-3 xl:w-3.5 xl:h-3.5" />
        <span>چندچارته</span>
        <span dir="ltr" className="font-mono-num tabular-nums text-[10px] xl:text-[11px] font-bold">
          {layout === 1 ? '1' : `${layout}x`}
        </span>
        <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {layout > 1 && zoomedPaneIndex !== null && (
        <button
          type="button"
          onClick={onExitZoom}
          className="inline-flex items-center gap-1 px-2 py-1 xl:px-2.5 xl:py-1.5 text-[11px] xl:text-xs font-semibold rounded-md border border-blue-500/60 bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <LayoutGrid className="w-3 h-3 xl:w-3.5 xl:h-3.5" />
          <span>بازگشت به {layout} چارت</span>
        </button>
      )}

      {open && (
        <div
          dir="rtl"
          className="absolute right-0 top-full mt-1.5 z-[85] w-72 max-w-[calc(100vw-1.5rem)] rounded-xl border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0F1523] shadow-2xl overflow-hidden"
        >
          <div className="px-3 py-2 border-b border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#131A2A]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900 dark:text-white">
                تعداد چارت همزمان در صفحه
              </span>
              {layout > 1 && (
                <span className="text-[10px] font-mono-num text-blue-600 dark:text-blue-400 font-semibold">
                  فعال: #{activePaneIndex + 1}
                </span>
              )}
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              روی هر چارت کلیک کنید تا پاین، تنظیمات و گزارش معاملات مال همان چارت شود.
            </p>
          </div>

          <div className="p-2 flex flex-col gap-1">
            {CHART_GRID_LAYOUTS.map((item) => {
              const isSelected = layout === item.count;
              const isLocked = item.vipOnly && isProVip && !hasPremiumAccess;
              return (
                <button
                  key={item.count}
                  type="button"
                  onClick={() => {
                    onSelectLayout(item.count);
                    if (!isLocked) setOpen(false);
                  }}
                  className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1A2233]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <GridThumb cols={item.cols} rows={item.rows} active={isSelected} />
                    <span className="truncate">{item.label}</span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {!item.vipOnly ? (
                      <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                        رایگان
                      </span>
                    ) : (
                      <>
                        <VipBadge compact />
                        {isLocked && <Lock className="w-3 h-3 text-amber-500" />}
                      </>
                    )}
                    {isSelected && <Check className="w-3.5 h-3.5 text-blue-500" />}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="px-2.5 py-2 border-t border-slate-200 dark:border-[#1E2636] bg-slate-50/80 dark:bg-[#0D1320]">
            <button
              type="button"
              role="switch"
              aria-checked={allLiveMode}
              onClick={() => {
                onToggleAllLiveMode();
                showToast(
                  allLiveMode
                    ? 'حالت لایو همزمان همه چارت‌ها غیرفعال شد'
                    : 'حالت لایو همزمان تا ۱۶ چارت فعال شد'
                );
              }}
              className="w-full flex items-center justify-between gap-2.5 px-2 py-1.5 rounded-lg hover:bg-slate-200/60 dark:hover:bg-[#192234] transition-colors cursor-pointer text-right"
            >
              <div className="flex items-start gap-2 min-w-0">
                <Radio
                  className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                    allLiveMode
                      ? 'text-emerald-500'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
                <div className="flex flex-col min-w-0">
                  <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 leading-tight">
                    لایو همزمان همه چارت‌ها (تا ۱۶)
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                    آپدیت لحظه‌ای همه چارت‌ها و جابجایی بدون ریلود
                  </span>
                </div>
              </div>
              <span
                dir="ltr"
                aria-hidden="true"
                className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                  allLiveMode
                    ? 'bg-emerald-500 justify-end'
                    : 'bg-slate-300 dark:bg-slate-700 justify-start'
                }`}
              >
                <span className="inline-block h-4 w-4 rounded-full bg-white shadow" />
              </span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={syncCrosshair}
              onClick={() => {
                onToggleSyncCrosshair();
                showToast(
                  syncCrosshair
                    ? 'همگام‌سازی خط موس بین چارت‌ها غیرفعال شد'
                    : 'همگام‌سازی خط موس بین چارت‌ها فعال شد'
                );
              }}
              className="w-full flex items-center justify-between gap-2.5 px-2 py-1.5 mt-1 rounded-lg hover:bg-slate-200/60 dark:hover:bg-[#192234] transition-colors cursor-pointer text-right"
            >
              <div className="flex items-start gap-2 min-w-0">
                <Crosshair
                  className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                    syncCrosshair
                      ? 'text-blue-500'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
                <div className="flex flex-col min-w-0">
                  <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 leading-tight">
                    همگام‌سازی خط موس (Crosshair)
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                    نمایش همزمان خطوط موس روی همه چارت‌ها
                  </span>
                </div>
              </div>
              <span
                dir="ltr"
                aria-hidden="true"
                className={`inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                  syncCrosshair
                    ? 'bg-blue-500 justify-end'
                    : 'bg-slate-300 dark:bg-slate-700 justify-start'
                }`}
              >
                <span className="inline-block h-4 w-4 rounded-full bg-white shadow" />
              </span>
            </button>
          </div>

          {layout > 1 && (
            <div className="px-2.5 py-2 border-t border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#0B0F1A] flex flex-col gap-1">
              <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 px-1 mb-0.5">
                <span>چارت انتخاب‌شده:</span>
                <span dir="ltr" className="font-mono-num font-semibold text-slate-700 dark:text-slate-200">
                  #{activePaneIndex + 1} · {activePairLabel}
                </span>
              </div>

              <button
                type="button"
                onClick={() => {
                  onSyncStrategyToAll();
                  showToast('استراتژی و تنظیمات روی همه چارت‌ها اعمال شد');
                }}
                className="flex items-center gap-2 px-2 py-1.5 rounded-md text-[11px] text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-[#1B2436] transition-colors cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>اعمال پاین و تنظیمات به همه {layout} چارت</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onSyncTimeframeToAll();
                  showToast('تایم‌فریم روی همه چارت‌ها همگام شد');
                }}
                className="flex items-center gap-2 px-2 py-1.5 rounded-md text-[11px] text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-[#1B2436] transition-colors cursor-pointer"
              >
                <Clock className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                <span>همگام‌سازی تایم‌فریم همه چارت‌ها</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onSyncStyleToAll();
                  showToast('رنگ و علامت روی همه چارت‌ها اعمال شد');
                }}
                className="flex items-center gap-2 px-2 py-1.5 rounded-md text-[11px] text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-[#1B2436] transition-colors cursor-pointer"
              >
                <Palette className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>اعمال رنگ و علامت به همه چارت‌ها</span>
              </button>
            </div>
          )}

          {feedback && (
            <div className="px-2.5 py-1.5 border-t border-slate-200 dark:border-[#1E2636] bg-emerald-500/15 text-[10px] font-medium text-emerald-700 dark:text-emerald-300 text-center">
              {feedback}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
