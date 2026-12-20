import React from 'react';
import {
  Activity,
  Archive,
  Bell,
  BellRing,
  CheckCircle2,
  Code2,
  Copy,
  Crown,
  Droplets,
  Flame,
  Layers,
  Loader2,
  MessageSquare,
  Monitor,
  Moon,
  Palette,
  Play,
  Plus,
  Rewind,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Wallet,
  X,
} from 'lucide-react';

export interface MobileToolTileAction {
  id: string;
  label: string;
  icon: React.ReactNode;
  accent?: 'blue' | 'emerald' | 'amber' | 'purple' | 'default';
  active?: boolean;
  onClick: () => void;
}

interface MobileToolsSheetProps {
  isOpen: boolean;
  onClose: () => void;
  pairLabel: string;
  timeframe: string;
  isDark: boolean;
  onToggleDark: () => void;
  onSwitchToDesktop: () => void;
  actions: MobileToolTileAction[];
}

export const MobileToolsSheet: React.FC<MobileToolsSheetProps> = ({
  isOpen,
  onClose,
  pairLabel,
  timeframe,
  isDark,
  onToggleDark,
  onSwitchToDesktop,
  actions,
}) => {
  if (!isOpen) return null;

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end justify-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="ابزارهای سریع موبایل"
        onClick={(e) => e.stopPropagation()}
        className="animate-mobile-sheet w-full max-w-lg max-h-[84vh] overflow-y-auto rounded-t-3xl border-t border-x border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 shadow-2xl pb-safe"
      >
        {/* Drag Handle */}
        <div className="pt-3 pb-1 flex justify-center">
          <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Sheet Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-2.5 border-b border-slate-100 dark:border-[#1E2636]">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              ابزارها و تنظیمات سریع
            </h2>
            <p dir="ltr" className="text-[11px] text-slate-500 dark:text-slate-400 text-right truncate">
              {pairLabel} · {timeframe}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-[#131926] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3-Column Touch-Friendly Tools Grid */}
        <div className="p-4 grid grid-cols-3 gap-2.5">
          {actions.map((item) => {
            const accentCls = item.active
              ? 'border-blue-500 bg-blue-500/12 text-blue-700 dark:text-blue-300'
              : item.accent === 'emerald'
                ? 'border-emerald-500/30 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300'
                : item.accent === 'amber'
                  ? 'border-amber-500/30 bg-amber-500/8 text-amber-700 dark:text-amber-300'
                  : item.accent === 'purple'
                    ? 'border-purple-500/30 bg-purple-500/8 text-purple-700 dark:text-purple-300'
                    : item.accent === 'blue'
                      ? 'border-blue-500/30 bg-blue-500/8 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-[#1E2636] bg-slate-50/80 dark:bg-[#111622] text-slate-700 dark:text-slate-200';

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onClose();
                  item.onClick();
                }}
                className={`min-h-[68px] p-2.5 rounded-2xl border flex flex-col items-center justify-center gap-1.5 text-center transition-transform active:scale-95 cursor-pointer ${accentCls}`}
              >
                <span className="shrink-0">{item.icon}</span>
                <span className="text-[11px] font-semibold leading-tight line-clamp-2">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>

        {/* Footer Quick Controls: Dark/Light + Switch to Desktop */}
        <div className="px-4 pb-5 pt-1 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onToggleDark}
            className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#111622] text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-2 active:scale-95 transition-transform cursor-pointer"
          >
            {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-blue-500" />}
            <span>{isDark ? 'تم روشن' : 'تم تاریک'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onSwitchToDesktop();
            }}
            className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#111622] text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-2 active:scale-95 transition-transform cursor-pointer"
          >
            <Monitor className="w-4 h-4 text-blue-500" />
            <span>نمای دسکتاپ</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export interface MobileTabSheetItem {
  id: string;
  orderNumber: number;
  label: string;
  isActive: boolean;
  isSleeping: boolean;
  isBusy: boolean;
  activityLabel: string | null;
  unreadNotice: 'completed' | 'alert' | null;
}

interface MobileTabsSheetProps {
  isOpen: boolean;
  onClose: () => void;
  tabs: MobileTabSheetItem[];
  quotaSummary: string;
  isAdmin: boolean;
  hasPremium: boolean;
  canAddMore: boolean;
  onSelectTab: (tabId: string) => void;
  onAddTab: () => void;
  onDuplicateTab: (tabId: string) => void;
  onToggleSleepTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
}

export const MobileTabsSheet: React.FC<MobileTabsSheetProps> = ({
  isOpen,
  onClose,
  tabs,
  quotaSummary,
  isAdmin,
  hasPremium,
  canAddMore,
  onSelectTab,
  onAddTab,
  onDuplicateTab,
  onToggleSleepTab,
  onCloseTab,
}) => {
  if (!isOpen) return null;

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end justify-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="مدیریت تب‌های فضای کاری"
        onClick={(e) => e.stopPropagation()}
        className="animate-mobile-sheet w-full max-w-lg max-h-[82vh] flex flex-col rounded-t-3xl border-t border-x border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 shadow-2xl pb-safe"
      >
        {/* Drag Handle */}
        <div className="pt-3 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-2.5 border-b border-slate-100 dark:border-[#1E2636] shrink-0">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              تب‌های باز فضای کاری
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
              {isAdmin ? (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              ) : hasPremium ? (
                <Crown className="w-3.5 h-3.5 text-amber-500" />
              ) : null}
              <span>{quotaSummary}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-[#131926] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Tabs List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {tabs.map((tab, idx) => (
            <div
              key={tab.id}
              onClick={() => {
                onSelectTab(tab.id);
                onClose();
              }}
              className={`min-h-[58px] px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-2.5 transition-colors cursor-pointer ${
                tab.isActive
                  ? 'border-blue-500 bg-blue-500/8'
                  : 'border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#111622]'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <span className="w-7 h-7 rounded-xl bg-slate-200/70 dark:bg-[#1A2233] text-xs font-mono-num font-bold text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
                  {idx + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span dir="ltr" className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {tab.label}
                    </span>
                    {tab.isSleeping ? (
                      <Moon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    ) : tab.unreadNotice === 'alert' ? (
                      <BellRing className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    ) : tab.unreadNotice === 'completed' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    ) : tab.isBusy ? (
                      <Loader2 className="w-3.5 h-3.5 text-blue-500 animate-spin shrink-0" />
                    ) : null}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {tab.isActive
                      ? 'تب فعال فعلی'
                      : tab.isSleeping
                        ? 'در حالت خواب (حافظه آزاد)'
                        : tab.unreadNotice === 'alert'
                          ? 'آلارم جدید فعال شد'
                          : tab.unreadNotice === 'completed'
                            ? 'بکتست پس‌زمینه آماده است'
                            : tab.activityLabel || 'فعال در پس‌زمینه'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => onDuplicateTab(tab.id)}
                  aria-label="کپی تب"
                  title="کپی تب"
                  className="min-w-[38px] min-h-[38px] rounded-xl flex items-center justify-center text-slate-500 hover:text-blue-500 hover:bg-slate-200/70 dark:hover:bg-[#1A2233] cursor-pointer"
                >
                  <Copy className="w-4 h-4" />
                </button>
                {tabs.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => onToggleSleepTab(tab.id)}
                      aria-label={tab.isSleeping ? 'بیدار کردن تب' : 'خواباندن تب'}
                      className="min-w-[38px] min-h-[38px] rounded-xl flex items-center justify-center text-slate-500 hover:text-amber-500 hover:bg-slate-200/70 dark:hover:bg-[#1A2233] cursor-pointer"
                    >
                      {tab.isSleeping ? <Play className="w-4 h-4 text-blue-500" /> : <Moon className="w-4 h-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => onCloseTab(tab.id)}
                      aria-label="بستن تب"
                      className="min-w-[38px] min-h-[38px] rounded-xl flex items-center justify-center text-slate-500 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Sticky Bottom Primary CTA: Add New Tab */}
        <div className="p-4 pt-2 border-t border-slate-100 dark:border-[#1E2636] shrink-0">
          <button
            type="button"
            onClick={() => {
              onAddTab();
              if (canAddMore) onClose();
            }}
            className="w-full h-12 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-lg shadow-blue-600/20 active:scale-[0.98] transition-transform cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>باز کردن تب جدید</span>
          </button>
        </div>
      </div>
    </div>
  );
};

// Re-export icons helper list for clean mobile tools assembly
export const MOBILE_TOOL_ICONS = {
  Archive,
  Palette,
  Activity,
  SlidersHorizontal,
  Bell,
  Rewind,
  Layers,
  Flame,
  Droplets,
  MessageSquare,
  Wallet,
  Shield,
  Code2,
};
