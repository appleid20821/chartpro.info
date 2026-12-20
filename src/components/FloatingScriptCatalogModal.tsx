import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookmarkCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Crown,
  Droplets,
  FilePlus2,
  GripHorizontal,
  Layers,
  Lock,
  Pencil,
  Search,
  Sparkles,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import type { BacktestResult, StrategyPreset } from '../types/market';
import type { PineCatalogScript } from '../types/access';
import { STRATEGY_PRESETS } from '../lib/presets';
import {
  FAMOUS_INDICATORS,
  type ActiveIndicatorConfig,
} from '../lib/technicalIndicators';
import { MAX_SCRIPT_NAME_LEN, type SavedPineScript } from '../lib/userStorage';
import { VipBadge } from './VipBadge';

const OPACITY_STORAGE_KEY = 'ethlab_floating_catalog_opacity_v1';

type CatalogMainTab = 'all' | 'strategies' | 'indicators' | 'personal';
type CatalogTierFilter = 'all' | 'free' | 'vip';

interface StepSelectableItem {
  key: string;
  label: string;
  onSelect: () => void;
}

export interface FloatingScriptCatalogModalProps {
  open: boolean;
  onClose: () => void;
  isDark: boolean;
  isGuestLocked: boolean;
  // Built-in presets
  activePresetId: string;
  onSelectPreset: (preset: StrategyPreset) => void;
  // Published Free & VIP Pine scripts (strategies + indicators)
  catalogScripts: PineCatalogScript[];
  activeCatalogScriptId: string | null;
  onSelectCatalogScript: (script: PineCatalogScript) => void;
  // Personal saved scripts
  savedScripts: SavedPineScript[];
  activeSavedScriptId: string | null;
  onSelectSavedScript: (saved: SavedPineScript) => void;
  onRenameSavedScript: (scriptId: string, newName: string) => Promise<void>;
  onDeleteSavedScript: (scriptId: string) => Promise<void>;
  onNewBlankScript: () => void;
  // Built-in chart indicators (optional quick toggle inside Indicators tab)
  activeIndicators?: ActiveIndicatorConfig[];
  onToggleIndicator?: (id: string) => void;
  // Live backtest snapshot for current active strategy
  result: BacktestResult | null;
}

function readSavedOpacity(): number {
  try {
    const raw = window.localStorage.getItem(OPACITY_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= 0.35 && parsed <= 1) {
      return parsed;
    }
  } catch {
    // ignore storage read errors
  }
  return 0.94;
}

export function FloatingScriptCatalogModal({
  open,
  onClose,
  isDark,
  isGuestLocked,
  activePresetId,
  onSelectPreset,
  catalogScripts,
  activeCatalogScriptId,
  onSelectCatalogScript,
  savedScripts,
  activeSavedScriptId,
  onSelectSavedScript,
  onRenameSavedScript,
  onDeleteSavedScript,
  onNewBlankScript,
  activeIndicators = [],
  onToggleIndicator,
  result,
}: FloatingScriptCatalogModalProps) {
  const [mainTab, setMainTab] = useState<CatalogMainTab>('all');
  const [tierFilter, setTierFilter] = useState<CatalogTierFilter>('all');
  const [query, setQuery] = useState('');
  const [bgOpacity, setBgOpacity] = useState<number>(() => readSavedOpacity());
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  // Personal scripts inline rename/delete state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const dragRef = useRef<{
    startMouseX: number;
    startMouseY: number;
    startX: number;
    startY: number;
  } | null>(null);

  // Initial comfortable floating position (top-left so RTL chart stays clear)
  useEffect(() => {
    if (!open || pos !== null) return;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const x = Math.max(16, Math.min(28, vw - 456));
    setPos({ x, y: 84 });
  }, [open, pos]);

  // Persist opacity preference
  useEffect(() => {
    try {
      window.localStorage.setItem(OPACITY_STORAGE_KEY, String(bgOpacity));
    } catch {
      // ignore
    }
  }, [bgOpacity]);

  // Pointer drag lifecycle
  useEffect(() => {
    const handleMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      const dx = e.clientX - dragRef.current.startMouseX;
      const dy = e.clientY - dragRef.current.startMouseY;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const nextX = Math.max(8, Math.min(vw - 260, dragRef.current.startX + dx));
      const nextY = Math.max(8, Math.min(vh - 80, dragRef.current.startY + dy));
      setPos({ x: nextX, y: nextY });
    };
    const handleUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, []);

  const normQuery = query.trim().toLowerCase();

  const matchesSearch = (textParts: Array<string | undefined | null>) => {
    if (!normQuery) return true;
    return textParts.some((p) => (p || '').toLowerCase().includes(normQuery));
  };

  const activeIndicatorSet = useMemo(
    () => new Set(activeIndicators.map((i) => i.id)),
    [activeIndicators]
  );

  // Published catalog splits
  const publishedStrategies = useMemo(
    () =>
      catalogScripts.filter((sc) => {
        if (sc.kind !== 'strategy') return false;
        if (tierFilter !== 'all' && sc.accessTier !== tierFilter) return false;
        return matchesSearch([sc.name, sc.description, sc.category, `v${sc.pineVersion}`]);
      }),
    [catalogScripts, tierFilter, normQuery]
  );

  const publishedIndicators = useMemo(
    () =>
      catalogScripts.filter((sc) => {
        if (sc.kind !== 'indicator') return false;
        if (tierFilter !== 'all' && sc.accessTier !== tierFilter) return false;
        return matchesSearch([sc.name, sc.description, sc.category, `v${sc.pineVersion}`]);
      }),
    [catalogScripts, tierFilter, normQuery]
  );

  // Built-in presets (always free)
  const filteredPresets = useMemo(() => {
    if (tierFilter === 'vip') return [];
    return STRATEGY_PRESETS.filter((p) => matchesSearch([p.name, p.description, 'آماده']));
  }, [tierFilter, normQuery]);

  // Built-in chart indicators (always free, toggleable on chart)
  const filteredChartIndicators = useMemo(() => {
    if (tierFilter === 'vip') return [];
    return FAMOUS_INDICATORS.filter((ind) =>
      matchesSearch([ind.nameFa, ind.shortName, ind.descriptionFa, ind.category])
    );
  }, [tierFilter, normQuery]);

  // Personal saved scripts
  const filteredPersonal = useMemo(
    () => savedScripts.filter((s) => matchesSearch([s.name, s.description])),
    [savedScripts, normQuery]
  );

  // Ordered selectable Pine script sequence for Prev/Next rapid stepping
  const steppableItems = useMemo<StepSelectableItem[]>(() => {
    const list: StepSelectableItem[] = [];
    if (mainTab === 'all' || mainTab === 'strategies') {
      for (const sc of publishedStrategies) {
        list.push({
          key: `catalog:${sc.id}`,
          label: sc.name,
          onSelect: () => onSelectCatalogScript(sc),
        });
      }
      for (const p of filteredPresets) {
        list.push({
          key: `preset:${p.id}`,
          label: p.name,
          onSelect: () => onSelectPreset(p),
        });
      }
    }
    if (mainTab === 'all' || mainTab === 'indicators') {
      for (const sc of publishedIndicators) {
        list.push({
          key: `catalog:${sc.id}`,
          label: sc.name,
          onSelect: () => onSelectCatalogScript(sc),
        });
      }
    }
    if (mainTab === 'all' || mainTab === 'personal') {
      for (const s of filteredPersonal) {
        list.push({
          key: `saved:${s.id}`,
          label: s.name,
          onSelect: () => onSelectSavedScript(s),
        });
      }
    }
    return list;
  }, [
    mainTab,
    publishedStrategies,
    filteredPresets,
    publishedIndicators,
    filteredPersonal,
    onSelectCatalogScript,
    onSelectPreset,
    onSelectSavedScript,
  ]);

  const activeKey = activeSavedScriptId
    ? `saved:${activeSavedScriptId}`
    : activeCatalogScriptId
      ? `catalog:${activeCatalogScriptId}`
      : `preset:${activePresetId}`;

  const currentStepIdx = useMemo(
    () => steppableItems.findIndex((item) => item.key === activeKey),
    [steppableItems, activeKey]
  );

  const handleStep = (delta: 1 | -1) => {
    if (steppableItems.length === 0) return;
    if (currentStepIdx === -1) {
      steppableItems[0].onSelect();
      return;
    }
    const nextIdx = (currentStepIdx + delta + steppableItems.length) % steppableItems.length;
    steppableItems[nextIdx].onSelect();
  };

  // Counts for tab badges
  const totalStrategiesCount =
    catalogScripts.filter((s) => s.kind === 'strategy').length + STRATEGY_PRESETS.length;
  const totalIndicatorsCount =
    catalogScripts.filter((s) => s.kind === 'indicator').length +
    (onToggleIndicator ? FAMOUS_INDICATORS.length : 0);
  const totalAllCount = totalStrategiesCount + totalIndicatorsCount + savedScripts.length;

  const handleCommitRename = async (scriptId: string) => {
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenamingId(null);
      return;
    }
    await onRenameSavedScript(scriptId, trimmed.slice(0, MAX_SCRIPT_NAME_LEN));
    setRenamingId(null);
  };

  if (!open) return null;

  const leftPx = pos?.x ?? 24;
  const topPx = pos?.y ?? 84;
  const surfaceBg = isDark
    ? `rgba(11, 16, 28, ${bgOpacity.toFixed(2)})`
    : `rgba(255, 255, 255, ${bgOpacity.toFixed(2)})`;
  const headerBg = isDark
    ? `rgba(15, 22, 38, ${Math.min(0.98, bgOpacity + 0.04).toFixed(2)})`
    : `rgba(241, 245, 249, ${Math.min(0.98, bgOpacity + 0.04).toFixed(2)})`;

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('input')) return;
    const currentPos = pos ?? { x: 24, y: 84 };
    dragRef.current = {
      startMouseX: e.clientX,
      startMouseY: e.clientY,
      startX: currentPos.x,
      startY: currentPos.y,
    };
  };

  const renderCatalogCard = (sc: PineCatalogScript) => {
    const isActive = !activeSavedScriptId && activeCatalogScriptId === sc.id;
    const isVip = sc.accessTier === 'vip';
    const isLocked = Boolean(sc.locked || (isVip && !sc.code.trim()));

    return (
      <button
        key={sc.id}
        type="button"
        onClick={() => onSelectCatalogScript(sc)}
        className={`w-full text-right flex items-start justify-between gap-2 px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
          isActive
            ? 'border-blue-500/70 bg-blue-600/15 text-blue-700 dark:text-blue-300'
            : isVip
              ? isDark
                ? 'border-amber-500/25 bg-amber-500/5 hover:border-amber-400/60 text-slate-100'
                : 'border-amber-300/70 bg-amber-50/50 hover:border-amber-400 text-slate-800'
              : isDark
                ? 'border-[#1E293B] bg-[#0F172A]/65 hover:border-emerald-500/50 text-slate-100'
                : 'border-slate-200 bg-white/80 hover:border-emerald-400 text-slate-800'
        }`}
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs font-semibold truncate">{sc.name}</span>
            <span
              dir="ltr"
              className="font-mono text-[10px] px-1 py-0.5 rounded bg-slate-500/15 text-slate-500 dark:text-slate-400"
            >
              v{sc.pineVersion}
            </span>
            {sc.kind === 'indicator' ? (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 font-medium">
                اندیکاتور
              </span>
            ) : (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300 font-medium">
                استراتژی
              </span>
            )}
          </div>
          {sc.description && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
              {sc.description}
            </p>
          )}
        </div>

        <div className="flex flex-col items-end gap-1 shrink-0">
          {isVip ? (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300 text-[10px] font-bold">
              {isLocked ? <Lock className="w-2.5 h-2.5" /> : <Crown className="w-2.5 h-2.5" />}
              VIP
            </span>
          ) : (
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
              رایگان
            </span>
          )}
          {isActive && (
            <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">
              فعال ✓
            </span>
          )}
        </div>
      </button>
    );
  };

  const showTierFilter = mainTab !== 'personal';
  const showStrategiesSection = mainTab === 'all' || mainTab === 'strategies';
  const showIndicatorsSection = mainTab === 'all' || mainTab === 'indicators';
  const showPersonalSection = mainTab === 'all' || mainTab === 'personal';

  const metrics = result?.metrics;

  return (
    <div
      dir="rtl"
      style={{
        left: `${leftPx}px`,
        top: `${topPx}px`,
        backgroundColor: surfaceBg,
        backdropFilter: 'blur(12px)',
      }}
      className={`fixed z-40 w-[440px] max-w-[calc(100vw-20px)] h-[580px] max-h-[calc(100vh-92px)] rounded-xl border shadow-2xl flex flex-col overflow-hidden select-none ${
        isDark ? 'border-[#25324B] text-slate-100' : 'border-slate-300 text-slate-900'
      }`}
    >
      {/* Draggable Header */}
      <div
        onPointerDown={handleHeaderPointerDown}
        style={{ backgroundColor: headerBg }}
        className={`flex items-center justify-between gap-2 px-3 py-2.5 border-b cursor-grab active:cursor-grabbing shrink-0 ${
          isDark ? 'border-[#1E293B]' : 'border-slate-200'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal className="w-4 h-4 text-slate-400 shrink-0" />
          <Layers className="w-4 h-4 text-blue-500 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-xs font-bold truncate">
              منوی استراتژی‌ها و اندیکاتورها
            </h3>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
              پنجره با انتخاب بسته نمی‌شود — روی هر مورد کلیک کنید تا روی چارت اعمال شود
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <label
            title="تنظیم شفافیت پنجره"
            className="inline-flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400"
          >
            <Droplets className="w-3 h-3" />
            <input
              type="range"
              min={0.4}
              max={1}
              step={0.05}
              value={bgOpacity}
              onChange={(e) => setBgOpacity(Number(e.target.value))}
              className="w-12 accent-blue-500 cursor-pointer"
            />
          </label>
          <button
            type="button"
            onClick={onClose}
            title="بستن پنجره"
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Category Tabs */}
      <div
        className={`grid grid-cols-4 gap-1 p-2 border-b shrink-0 ${
          isDark ? 'border-[#1E293B] bg-[#0B1120]/60' : 'border-slate-200 bg-slate-50/70'
        }`}
      >
        {(
          [
            { id: 'all', label: 'همه', count: totalAllCount, icon: Sparkles },
            { id: 'strategies', label: 'استراتژی‌ها', count: totalStrategiesCount, icon: TrendingUp },
            { id: 'indicators', label: 'اندیکاتورها', count: totalIndicatorsCount, icon: Activity },
            { id: 'personal', label: 'شخصی من', count: savedScripts.length, icon: BookmarkCheck },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = mainTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setMainTab(t.id)}
              className={`flex items-center justify-center gap-1 px-1.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-blue-600 text-white shadow-xs'
                  : isDark
                    ? 'text-slate-300 hover:bg-slate-800/80'
                    : 'text-slate-600 hover:bg-slate-200/70'
              }`}
            >
              <Icon className="w-3 h-3 shrink-0" />
              <span>{t.label}</span>
              <span
                className={`text-[10px] font-mono-num px-1 rounded ${
                  active ? 'bg-white/20 text-white' : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                }`}
              >
                {t.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Search + Free/VIP Tier Filter */}
      <div
        className={`flex flex-wrap items-center gap-2 px-3 py-2 border-b shrink-0 ${
          isDark ? 'border-[#1E293B]' : 'border-slate-200'
        }`}
      >
        <div className="relative flex-1 min-w-[160px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="جستجو نام، نسخه (v5) یا دسته..."
            className={`w-full pr-8 pl-2.5 py-1.5 rounded-lg border text-xs focus:outline-none focus:border-blue-500 ${
              isDark
                ? 'bg-[#090E1A] border-[#22304A] text-slate-100 placeholder:text-slate-500'
                : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400'
            }`}
          />
        </div>

        {showTierFilter && (
          <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-slate-200 dark:border-[#22304A] bg-slate-100/70 dark:bg-[#090E1A]">
            {(
              [
                { id: 'all', label: 'همه' },
                { id: 'free', label: 'رایگان' },
                { id: 'vip', label: 'VIP' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTierFilter(opt.id)}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                  tierFilter === opt.id
                    ? opt.id === 'vip'
                      ? 'bg-amber-500 text-slate-950'
                      : opt.id === 'free'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Scrollable Catalog Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4 select-text">
        {/* 1. Personal Saved Scripts Section */}
        {showPersonalSection && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                <BookmarkCheck className="w-3.5 h-3.5" />
                استراتژی‌های شخصی من ({filteredPersonal.length})
              </span>
              <button
                type="button"
                disabled={isGuestLocked}
                onClick={onNewBlankScript}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 dark:border-[#22304A] text-[10.5px] font-medium text-slate-600 dark:text-slate-300 hover:border-blue-500/60 disabled:opacity-50 cursor-pointer"
              >
                <FilePlus2 className="w-3 h-3" />
                کد جدید
              </button>
            </div>

            {filteredPersonal.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 px-2 py-2 rounded-lg border border-dashed border-slate-300 dark:border-[#22304A]">
                {savedScripts.length === 0
                  ? 'هنوز استراتژی شخصی ذخیره نکرده‌اید. کد خود را بنویسید و روی «ذخیره کد» بزنید.'
                  : 'موردی در استراتژی‌های شخصی با این جستجو پیدا نشد.'}
              </p>
            ) : (
              <div className="space-y-1.5">
                {filteredPersonal.map((saved) => {
                  const isActive = activeSavedScriptId === saved.id;
                  const isRenaming = renamingId === saved.id;
                  const isDeleting = confirmDeleteId === saved.id;

                  if (isRenaming) {
                    return (
                      <div
                        key={saved.id}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-blue-500 bg-slate-50 dark:bg-[#0B0F17]"
                      >
                        <input
                          type="text"
                          value={renameValue}
                          maxLength={MAX_SCRIPT_NAME_LEN}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleCommitRename(saved.id);
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                          autoFocus
                          className="flex-1 bg-transparent text-xs focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void handleCommitRename(saved.id)}
                          className="p-1 text-emerald-500 hover:text-emerald-400 cursor-pointer"
                          title="تأیید نام جدید"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingId(null)}
                          className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                          title="انصراف"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={saved.id}
                      className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border transition-colors ${
                        isActive
                          ? 'border-emerald-500/70 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                          : isDark
                            ? 'border-[#1E293B] bg-[#0F172A]/65 hover:border-slate-600 text-slate-100'
                            : 'border-slate-200 bg-white/80 hover:border-slate-300 text-slate-800'
                      }`}
                    >
                      <button
                        type="button"
                        disabled={isGuestLocked}
                        onClick={() => {
                          setConfirmDeleteId(null);
                          onSelectSavedScript(saved);
                        }}
                        className="flex-1 min-w-0 text-right flex items-center gap-1.5 text-xs font-medium disabled:opacity-55 cursor-pointer"
                      >
                        <span className="truncate">{saved.name}</span>
                        {isActive && (
                          <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                            فعال ✓
                          </span>
                        )}
                        {isGuestLocked && <VipBadge compact />}
                      </button>

                      {isDeleting && !isGuestLocked ? (
                        <div className="inline-flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              void onDeleteSavedScript(saved.id);
                            }}
                            className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-semibold cursor-pointer"
                          >
                            حذف؟
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="p-0.5 text-slate-400 hover:text-slate-200 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            disabled={isGuestLocked}
                            onClick={() => {
                              setConfirmDeleteId(null);
                              setRenamingId(saved.id);
                              setRenameValue(saved.name);
                            }}
                            className="p-1 text-slate-400 hover:text-blue-500 disabled:opacity-45 cursor-pointer"
                            title="تغییر نام"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={isGuestLocked}
                            onClick={() => setConfirmDeleteId(saved.id)}
                            className="p-1 text-slate-400 hover:text-rose-500 disabled:opacity-45 cursor-pointer"
                            title="حذف"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 2. Strategies Section (Published Free/VIP + Built-in Presets) */}
        {showStrategiesSection && (
          <div className="space-y-2.5">
            {publishedStrategies.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-blue-600 dark:text-blue-400">
                  <span className="inline-flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5" />
                    استراتژی‌های منتشرشده سایت ({publishedStrategies.length})
                  </span>
                </div>
                <div className="space-y-1.5">{publishedStrategies.map(renderCatalogCard)}</div>
              </div>
            )}

            {filteredPresets.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  استراتژی‌های آماده پایه ({filteredPresets.length})
                </div>
                <div className="space-y-1.5">
                  {filteredPresets.map((preset) => {
                    const isActive =
                      !activeSavedScriptId && !activeCatalogScriptId && activePresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        disabled={isGuestLocked}
                        onClick={() => onSelectPreset(preset)}
                        className={`w-full text-right flex items-center justify-between gap-2 px-3 py-2 rounded-lg border transition-colors disabled:opacity-55 cursor-pointer ${
                          isActive
                            ? 'border-blue-500/70 bg-blue-600/15 text-blue-700 dark:text-blue-300'
                            : isDark
                              ? 'border-[#1E293B] bg-[#0F172A]/65 hover:border-slate-600 text-slate-100'
                              : 'border-slate-200 bg-white/80 hover:border-slate-300 text-slate-800'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold truncate">{preset.name}</div>
                          {preset.description && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                              {preset.description}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                            رایگان
                          </span>
                          {isActive && (
                            <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                              فعال ✓
                            </span>
                          )}
                          {isGuestLocked && <VipBadge compact />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {publishedStrategies.length === 0 && filteredPresets.length === 0 && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 px-2 py-2 rounded-lg border border-dashed border-slate-300 dark:border-[#22304A]">
                استراتژی‌ای با این فیلتر پیدا نشد.
              </p>
            )}
          </div>
        )}

        {/* 3. Indicators Section (Published Pine Indicators + Built-in Chart Indicators) */}
        {showIndicatorsSection && (
          <div className="space-y-2.5">
            {publishedIndicators.length > 0 && (
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-cyan-600 dark:text-cyan-400">
                  <Activity className="w-3.5 h-3.5" />
                  اندیکاتورهای پاین منتشرشده ({publishedIndicators.length})
                </div>
                <div className="space-y-1.5">{publishedIndicators.map(renderCatalogCard)}</div>
              </div>
            )}

            {onToggleIndicator && filteredChartIndicators.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  <span>اندیکاتورهای آماده روی چارت ({filteredChartIndicators.length})</span>
                  <span className="text-[10px] font-normal">کلیک برای فعال/غیرفعال</span>
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  {filteredChartIndicators.map((ind) => {
                    const isOn = activeIndicatorSet.has(ind.id);
                    return (
                      <button
                        key={ind.id}
                        type="button"
                        onClick={() => onToggleIndicator(ind.id)}
                        className={`w-full text-right flex items-center justify-between gap-2 px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                          isOn
                            ? 'border-cyan-500/70 bg-cyan-500/15 text-cyan-800 dark:text-cyan-300'
                            : isDark
                              ? 'border-[#1E293B] bg-[#0F172A]/65 hover:border-cyan-500/40 text-slate-100'
                              : 'border-slate-200 bg-white/80 hover:border-cyan-400 text-slate-800'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold truncate">{ind.nameFa}</span>
                            <span
                              dir="ltr"
                              className="font-mono text-[10px] px-1 py-0.5 rounded bg-slate-500/15 text-slate-500 dark:text-slate-400"
                            >
                              {ind.shortName}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                            رایگان
                          </span>
                          <span
                            className={`text-[10px] font-semibold ${
                              isOn ? 'text-cyan-600 dark:text-cyan-300' : 'text-slate-400'
                            }`}
                          >
                            {isOn ? 'روی چارت ✓' : '+ افزودن'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {publishedIndicators.length === 0 &&
              (!onToggleIndicator || filteredChartIndicators.length === 0) && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 px-2 py-2 rounded-lg border border-dashed border-slate-300 dark:border-[#22304A]">
                  اندیکاتوری با این فیلتر پیدا نشد.
                </p>
              )}
          </div>
        )}
      </div>

      {/* Bottom Sticky Stepper + Live Result Preview */}
      <div
        style={{ backgroundColor: headerBg }}
        className={`flex items-center justify-between gap-2 px-3 py-2 border-t shrink-0 ${
          isDark ? 'border-[#1E293B]' : 'border-slate-200'
        }`}
      >
        <div className="min-w-0 flex-1">
          {metrics ? (
            <div className="flex items-center gap-2 text-[11px] flex-wrap">
              <span
                dir="ltr"
                className={`font-mono-num font-bold ${
                  metrics.netProfit >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {metrics.netProfit >= 0 ? '+' : ''}
                {metrics.netProfitPct.toFixed(1)}%
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                وین‌ریت: <strong className="font-mono-num">{metrics.winRate.toFixed(0)}%</strong>
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                معاملات: <strong className="font-mono-num">{metrics.totalTrades}</strong>
              </span>
            </div>
          ) : (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              آماده جابجایی بین استراتژی‌ها
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={steppableItems.length === 0}
            onClick={() => handleStep(-1)}
            title="استراتژی قبلی در لیست"
            className={`inline-flex items-center gap-0.5 px-2 py-1 rounded-md border text-[11px] font-semibold transition-colors disabled:opacity-40 cursor-pointer ${
              isDark
                ? 'border-[#25324B] bg-[#0F172A] hover:border-blue-500 text-slate-200'
                : 'border-slate-300 bg-white hover:border-blue-500 text-slate-700'
            }`}
          >
            <ChevronRight className="w-3.5 h-3.5" />
            قبلی
          </button>
          <button
            type="button"
            disabled={steppableItems.length === 0}
            onClick={() => handleStep(1)}
            title="استراتژی بعدی در لیست"
            className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold transition-colors disabled:opacity-40 cursor-pointer"
          >
            بعدی
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
