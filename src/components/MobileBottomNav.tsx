import React from 'react';
import {
  BarChart3,
  Code2,
  LineChart,
  ListOrdered,
  SlidersHorizontal,
} from 'lucide-react';

export type MobileActiveSection = 'chart' | 'metrics' | 'trades' | 'editor' | 'risk';

interface MobileBottomNavProps {
  activeSection: MobileActiveSection;
  onSelectSection: (section: MobileActiveSection) => void;
  tradesCount: number;
  hasStrategyError?: boolean;
}

const NAV_ITEMS: Array<{
  id: MobileActiveSection;
  label: string;
  Icon: React.FC<{ className?: string }>;
}> = [
  { id: 'chart', label: 'چارت', Icon: LineChart },
  { id: 'metrics', label: 'آمار بکتست', Icon: BarChart3 },
  { id: 'trades', label: 'معاملات', Icon: ListOrdered },
  { id: 'editor', label: 'ادیتور پاین', Icon: Code2 },
  { id: 'risk', label: 'ریسک و کدها', Icon: SlidersHorizontal },
];

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeSection,
  onSelectSection,
  tradesCount,
  hasStrategyError = false,
}) => {
  return (
    <nav
      dir="rtl"
      aria-label="ناوبری پایین موبایل"
      className="fixed bottom-0 left-0 right-0 z-40 ws-themed-surface bg-white/92 dark:bg-[#0B0F17]/92 backdrop-blur-md border-t border-slate-200 dark:border-[#1E2636] pb-safe select-none"
    >
      <div className="grid grid-cols-5 h-[58px] max-w-xl mx-auto">
        {NAV_ITEMS.map(({ id, label, Icon }) => {
          const active = activeSection === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectSection(id)}
              aria-current={active ? 'page' : undefined}
              className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer active:scale-95 ${
                active
                  ? 'text-blue-600 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {/* Crisp top active hairline */}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 left-3 right-3 h-0.5 rounded-b-full bg-blue-600 dark:bg-blue-400"
                />
              )}

              <div className="relative flex items-center justify-center">
                <Icon className="w-[20px] h-[20px]" />
                {id === 'trades' && tradesCount > 0 && (
                  <span className="absolute -top-1.5 -left-3 text-[9px] font-mono-num font-bold text-blue-600 dark:text-blue-400 leading-none">
                    {tradesCount > 999 ? '999+' : tradesCount}
                  </span>
                )}
                {id === 'editor' && hasStrategyError && (
                  <span
                    aria-label="خطای کد"
                    className="absolute -top-1 -left-1.5 w-2 h-2 rounded-full bg-rose-500"
                  />
                )}
              </div>

              <span
                className={`text-[10px] leading-tight whitespace-nowrap ${
                  active ? 'font-bold' : 'font-medium'
                }`}
              >
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
