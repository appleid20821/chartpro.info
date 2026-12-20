import { useEffect, useRef, useState, type ComponentType } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Eye,
  EyeOff,
  GitCommitHorizontal,
  Lock,
  Magnet,
  Minus,
  MousePointer2,
  MoveHorizontal,
  PenTool,
  Percent,
  Ruler,
  SeparatorVertical,
  Square,
  Trash2,
  TrendingUp,
  Type,
  Undo2,
  Unlock,
} from 'lucide-react';
import { DRAWING_COLORS, TOOL_LABELS, type DrawingTool } from '../types/drawings';
import { VipBadge } from './VipBadge';

interface ChartDrawingToolbarProps {
  activeTool: DrawingTool;
  onSelectTool: (tool: DrawingTool) => void;
  activeColor: string;
  onSelectColor: (hex: string) => void;
  magnetEnabled: boolean;
  onToggleMagnet: () => void;
  stayInDrawingMode: boolean;
  onToggleStayInDrawingMode: () => void;
  drawingsHidden: boolean;
  onToggleDrawingsHidden: () => void;
  canUndo: boolean;
  onUndo: () => void;
  drawingsCount: number;
  onClearAll: () => void;
  isGuestLocked?: boolean;
}

interface ToolItem {
  id: DrawingTool;
  icon: ComponentType<{ className?: string }>;
  accent?: string;
}

const PRIMARY_TOOLS: ToolItem[] = [
  { id: 'select', icon: MousePointer2 },
  { id: 'ruler', icon: Ruler },
  { id: 'rect', icon: Square },
  { id: 'trendline', icon: TrendingUp },
  { id: 'ray', icon: MoveHorizontal },
  { id: 'hline', icon: Minus },
  { id: 'vline', icon: SeparatorVertical },
  { id: 'fib', icon: Percent },
  { id: 'long', icon: ArrowUpRight, accent: 'text-emerald-500' },
  { id: 'short', icon: ArrowDownRight, accent: 'text-rose-500' },
  { id: 'brush', icon: PenTool },
  { id: 'text', icon: Type },
];

const GUEST_LOCK_TOOLTIP = 'برای استفاده از این ابزار، ابتدا با جیمیل یا ولت وارد شوید (VIP)';

export function ChartDrawingToolbar({
  activeTool,
  onSelectTool,
  activeColor,
  onSelectColor,
  magnetEnabled,
  onToggleMagnet,
  stayInDrawingMode,
  onToggleStayInDrawingMode,
  drawingsHidden,
  onToggleDrawingsHidden,
  canUndo,
  onUndo,
  drawingsCount,
  onClearAll,
  isGuestLocked = false,
}: ChartDrawingToolbarProps) {
  const [colorOpen, setColorOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const colorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isGuestLocked) {
      setColorOpen(false);
      setConfirmClear(false);
    }
  }, [isGuestLocked]);

  useEffect(() => {
    if (!colorOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (colorRef.current && !colorRef.current.contains(e.target as Node)) {
        setColorOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [colorOpen]);

  useEffect(() => {
    if (!confirmClear) return;
    const t = window.setTimeout(() => setConfirmClear(false), 3000);
    return () => window.clearTimeout(t);
  }, [confirmClear]);

  return (
    <aside
      aria-label="ابزارهای ترسیم تریدینگ‌ویو"
      className={`relative z-20 flex flex-col items-center justify-between ${
        isGuestLocked ? 'w-12' : 'w-11'
      } shrink-0 py-1.5 bg-slate-50 dark:bg-[#0B0F17] border-l border-slate-200 dark:border-[#1E2636] select-none`}
    >
      {/* Main Drawing Tools Stack */}
      <div className="flex flex-col items-center gap-0.5 w-full px-1 overflow-y-auto no-scrollbar">
        {PRIMARY_TOOLS.map((item) => {
          const Icon = item.icon;
          const isActive = !isGuestLocked && activeTool === item.id;
          return (
            <button
              key={item.id}
              type="button"
              disabled={isGuestLocked}
              onClick={() => {
                if (!isGuestLocked) onSelectTool(item.id);
              }}
              title={isGuestLocked ? `${TOOL_LABELS[item.id]} — ${GUEST_LOCK_TOOLTIP}` : TOOL_LABELS[item.id]}
              aria-label={TOOL_LABELS[item.id]}
              aria-pressed={isActive}
              className={`${
                isGuestLocked ? 'w-10 h-8 flex-col gap-0.5 opacity-65 cursor-not-allowed' : 'w-8 h-7'
              } flex items-center justify-center rounded-md transition-colors ${
                isActive
                  ? 'bg-blue-600 text-white shadow-xs'
                  : `text-slate-600 dark:text-slate-400 ${
                      isGuestLocked
                        ? ''
                        : 'hover:bg-slate-200/70 dark:hover:bg-[#192234] hover:text-slate-900 dark:hover:text-white'
                    } ${item.accent ?? ''}`
              }`}
            >
              <Icon className={isGuestLocked ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
              {isGuestLocked && <VipBadge compact />}
            </button>
          );
        })}

        <div className="w-6 h-px my-1 bg-slate-200 dark:bg-[#1E2636]" />

        {/* Color Picker Trigger */}
        <div ref={colorRef} className="relative">
          <button
            type="button"
            disabled={isGuestLocked}
            onClick={() => {
              if (!isGuestLocked) setColorOpen((v) => !v);
            }}
            title={isGuestLocked ? `رنگ ابزار ترسیم — ${GUEST_LOCK_TOOLTIP}` : 'رنگ ابزار ترسیم'}
            aria-label="انتخاب رنگ ابزار ترسیم"
            className={`${
              isGuestLocked ? 'w-10 h-8 flex-col gap-0.5 opacity-65 cursor-not-allowed' : 'w-8 h-7 hover:bg-slate-200/70 dark:hover:bg-[#192234]'
            } flex items-center justify-center rounded-md transition-colors`}
          >
            <span
              className="w-3.5 h-3.5 rounded-full border border-white/60 dark:border-slate-900 shadow-xs"
              style={{ backgroundColor: activeColor }}
            />
            {isGuestLocked && <VipBadge compact />}
          </button>

          {colorOpen && !isGuestLocked && (
            <div className="absolute right-10 top-0 p-2 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#111622] shadow-xl flex items-center gap-1.5 z-40">
              {DRAWING_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    onSelectColor(c.hex);
                    setColorOpen(false);
                  }}
                  title={c.label}
                  aria-label={c.label}
                  className={`w-5 h-5 rounded-full border-2 transition-transform hover:scale-110 ${
                    activeColor.toLowerCase() === c.hex.toLowerCase()
                      ? 'border-slate-900 dark:border-white scale-110'
                      : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c.hex }}
                />
              ))}
            </div>
          )}
        </div>

        {/* Magnet OHLC Snap Toggle */}
        <button
          type="button"
          disabled={isGuestLocked}
          onClick={() => {
            if (!isGuestLocked) onToggleMagnet();
          }}
          title={
            isGuestLocked
              ? `آهنربای کندل — ${GUEST_LOCK_TOOLTIP}`
              : magnetEnabled
              ? 'آهنربای کندل (OHLC) فعال است'
              : 'فعال‌سازی آهنربای کندل (OHLC)'
          }
          aria-label="آهنربای کندل"
          aria-pressed={!isGuestLocked && magnetEnabled}
          className={`${
            isGuestLocked ? 'w-10 h-8 flex-col gap-0.5 opacity-65 cursor-not-allowed' : 'w-8 h-7'
          } flex items-center justify-center rounded-md transition-colors ${
            !isGuestLocked && magnetEnabled
              ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/40'
              : `text-slate-500 dark:text-slate-400 ${
                  isGuestLocked ? '' : 'hover:bg-slate-200/70 dark:hover:bg-[#192234] hover:text-slate-900 dark:hover:text-white'
                }`
          }`}
        >
          <Magnet className="w-3.5 h-3.5" />
          {isGuestLocked && <VipBadge compact />}
        </button>

        {/* Keep Drawing Mode Lock Toggle */}
        <button
          type="button"
          disabled={isGuestLocked}
          onClick={() => {
            if (!isGuestLocked) onToggleStayInDrawingMode();
          }}
          title={
            isGuestLocked
              ? `قفل ترسیم پیوسته — ${GUEST_LOCK_TOOLTIP}`
              : stayInDrawingMode
              ? 'حالت ترسیم پیوسته فعال است'
              : 'قفل ابزار برای ترسیم پیوسته'
          }
          aria-label="قفل ترسیم پیوسته"
          aria-pressed={!isGuestLocked && stayInDrawingMode}
          className={`${
            isGuestLocked ? 'w-10 h-8 flex-col gap-0.5 opacity-65 cursor-not-allowed' : 'w-8 h-7'
          } flex items-center justify-center rounded-md transition-colors ${
            !isGuestLocked && stayInDrawingMode
              ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-blue-500/40'
              : `text-slate-500 dark:text-slate-400 ${
                  isGuestLocked ? '' : 'hover:bg-slate-200/70 dark:hover:bg-[#192234] hover:text-slate-900 dark:hover:text-white'
                }`
          }`}
        >
          {stayInDrawingMode ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
          {isGuestLocked && <VipBadge compact />}
        </button>

        {/* Show / Hide Drawings */}
        <button
          type="button"
          disabled={isGuestLocked}
          onClick={() => {
            if (!isGuestLocked) onToggleDrawingsHidden();
          }}
          title={
            isGuestLocked
              ? `نمایش یا مخفی کردن ترسیم‌ها — ${GUEST_LOCK_TOOLTIP}`
              : drawingsHidden
              ? 'نمایش ترسیم‌ها'
              : 'مخفی کردن موقت ترسیم‌ها'
          }
          aria-label="نمایش یا مخفی کردن ترسیم‌ها"
          className={`${
            isGuestLocked ? 'w-10 h-8 flex-col gap-0.5 opacity-65 cursor-not-allowed' : 'w-8 h-7'
          } flex items-center justify-center rounded-md transition-colors ${
            !isGuestLocked && drawingsHidden
              ? 'bg-slate-200 dark:bg-[#1E293B] text-slate-900 dark:text-white'
              : `text-slate-500 dark:text-slate-400 ${
                  isGuestLocked ? '' : 'hover:bg-slate-200/70 dark:hover:bg-[#192234] hover:text-slate-900 dark:hover:text-white'
                }`
          }`}
        >
          {drawingsHidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          {isGuestLocked && <VipBadge compact />}
        </button>

        {/* Undo */}
        <button
          type="button"
          onClick={() => {
            if (!isGuestLocked) onUndo();
          }}
          disabled={isGuestLocked || !canUndo}
          title={isGuestLocked ? `بازگشت — ${GUEST_LOCK_TOOLTIP}` : 'بازگشت (Ctrl+Z)'}
          aria-label="بازگشت به مرحله قبل"
          className={`${
            isGuestLocked ? 'w-10 h-8 flex-col gap-0.5 opacity-65 cursor-not-allowed' : 'w-8 h-7 hover:bg-slate-200/70 dark:hover:bg-[#192234] hover:text-slate-900 dark:hover:text-white disabled:opacity-30'
          } flex items-center justify-center rounded-md text-slate-500 dark:text-slate-400 transition-colors`}
        >
          <Undo2 className="w-3.5 h-3.5" />
          {isGuestLocked && <VipBadge compact />}
        </button>

        {/* Clear All Drawings (2-click safe confirm) */}
        <div className="relative">
          <button
            type="button"
            disabled={isGuestLocked || drawingsCount === 0}
            onClick={() => {
              if (isGuestLocked) return;
              if (confirmClear) {
                setConfirmClear(false);
                onClearAll();
              } else {
                setConfirmClear(true);
              }
            }}
            title={
              isGuestLocked
                ? `پاک کردن ترسیم‌ها — ${GUEST_LOCK_TOOLTIP}`
                : confirmClear
                ? 'برای پاک کردن همه ترسیم‌ها دوباره کلیک کنید'
                : `پاک کردن همه ترسیم‌ها (${drawingsCount})`
            }
            aria-label="پاک کردن همه ترسیم‌ها"
            className={`${
              isGuestLocked ? 'w-10 h-8 flex-col gap-0.5 opacity-65 cursor-not-allowed' : 'w-8 h-7 disabled:opacity-30'
            } flex items-center justify-center rounded-md transition-colors ${
              !isGuestLocked && confirmClear
                ? 'bg-rose-600 text-white'
                : `text-slate-500 dark:text-slate-400 ${
                    isGuestLocked ? '' : 'hover:bg-rose-500/10 hover:text-rose-500'
                  }`
            }`}
          >
            {confirmClear && !isGuestLocked ? (
              <GitCommitHorizontal className="w-3.5 h-3.5" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" />
            )}
            {isGuestLocked && <VipBadge compact />}
          </button>

          {confirmClear && !isGuestLocked && (
            <button
              type="button"
              onClick={() => {
                setConfirmClear(false);
                onClearAll();
              }}
              className="absolute right-10 bottom-0 px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-medium whitespace-nowrap shadow-lg z-40"
            >
              پاک کردن {drawingsCount} ترسیم؟
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
