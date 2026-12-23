import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  BookmarkCheck,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudCheck,
  Code2,
  CopyPlus,
  FilePlus2,
  HardDrive,
  Layers,
  Loader2,
  Pencil,
  PictureInPicture2,
  Play,
  RotateCcw,
  Save,
  Shield,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  BacktestResult,
  BacktestSettings,
  MarketPair,
  StrategyPreset,
  Timeframe,
  TradeRecord,
} from '../types/market';
import { STRATEGY_PRESETS } from '../lib/presets';
import { formatAssetPrice } from '../lib/format';
import {
  extractStrategyNameFromPine,
  MAX_SCRIPT_NAME_LEN,
  type SavedPineScript,
} from '../lib/userStorage';
import { EntryCandleFilterControl } from './EntryCandleFilterControl';
import { EntryFiltersSuite } from './EntryFiltersSuite';
import { EquityChart } from './EquityChart';
import { CompoundPctInput } from './CompoundPctInput';
import { BacktestSummaryTab } from './BacktestSummaryTab';
import { VipBadge } from './VipBadge';
import type { PineCatalogScript } from '../types/access';
import { PineCodeEditor } from './PineCodeEditor';

export type PanelTab = 'editor' | 'metrics' | 'trades' | 'summary';
export type BacktestMode = 'chart' | 'range';

export interface RangeBacktestConfig {
  interval: Timeframe;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
}

export interface RangeProgress {
  stage: 'downloading' | 'running';
  completedMonths?: number;
  totalMonths?: number;
  currentMonth?: string;
  candlesLoaded: number;
  pct: number;
  unit?: 'month' | 'page';
}

const TRADES_PER_PAGE = 50;
const RANGE_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];

export interface LivePineIndicatorSession {
  id: string;
  shortName: string;
  nameFa: string;
  code: string;
  error?: string | null;
  isCustomized: boolean;
}

interface StrategyPanelProps {
  storageScopeKey?: string;
  activePair: MarketPair;
  activeTab: PanelTab;
  onTabChange: (tab: PanelTab) => void;
  backtestMode: BacktestMode;
  onBacktestModeChange: (mode: BacktestMode) => void;
  rangeConfig: RangeBacktestConfig;
  onRangeConfigChange: (cfg: RangeBacktestConfig) => void;
  isRangeRunning: boolean;
  rangeProgress: RangeProgress | null;
  rangeError: string | null;
  onRunRangeBacktest: () => void;
  onCancelRangeBacktest: () => void;
  script: string;
  onScriptChange: (code: string) => void;
  activePresetId: string;
  onSelectPreset: (preset: StrategyPreset) => void;
  settings: BacktestSettings;
  onSettingsChange: (next: BacktestSettings) => void;
  result: BacktestResult | null;
  onRunBacktest: () => void;
  onFocusTrade: (entryTime: number) => void;
  testedCandleCount: number;
  testedTimeframe: Timeframe;
  dateSpanLabel: string | null;
  isDark: boolean;
  // Saved Pine Scripts & Per-Gmail Persistence
  savedScripts: SavedPineScript[];
  activeSavedScriptId: string | null;
  onSelectSavedScript: (saved: SavedPineScript) => void;
  onSaveScript: (options: { name: string; saveAsNew?: boolean; description?: string }) => Promise<void>;
  onRenameSavedScript: (scriptId: string, newName: string) => Promise<void>;
  onDeleteSavedScript: (scriptId: string) => Promise<void>;
  onNewBlankScript: () => void;
  isSavingScript: boolean;
  saveStatus: 'saved' | 'unsaved' | 'saving' | 'just_saved';
  saveError: string | null;
  userEmail: string | null;
  onSignInGoogle: () => void;
  guestImportCount: number;
  onImportGuestScripts: () => Promise<void>;
  isGuestLocked?: boolean;
  // Live Pine Indicator Editing Mode
  editingIndicator?: LivePineIndicatorSession | null;
  onChangeIndicatorPineCode?: (code: string) => void;
  onResetIndicatorPineCode?: () => void;
  onExitIndicatorPineEdit?: () => void;
  // Live Strategy Editing & Floating Pine Window
  isLiveBacktestMode?: boolean;
  isDeepBacktestRunning?: boolean;
  activeCandleCount?: number;
  hasPendingBacktest?: boolean;
  liveStrategyError?: string | null;
  onOpenFloatingPine?: () => void;
  onOpenStrategySettings?: () => void;
  onOpenScriptCatalog?: () => void;
  // Published Free & VIP Site Scripts Catalog
  catalogScripts?: PineCatalogScript[];
  activeCatalogScriptId?: string | null;
  onSelectCatalogScript?: (script: PineCatalogScript) => void;
  // Modular rendering mode ('all' renders full panel; 'risk' | 'saved_scripts' | 'editor_main' renders isolated widget)
  renderSection?: 'all' | 'risk' | 'saved_scripts' | 'editor_main';
}

function formatUsd(v: number, signed = false): string {
  const abs = Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (signed) {
    return `${v >= 0 ? '+' : '-'}$${abs}`;
  }
  return `$${abs}`;
}

function formatDateTime(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function shiftMonthsAgoIso(months: number): string {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

function shiftDaysAgoIso(days: number): string {
  const d = new Date(Date.now() - days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export function StrategyPanel({
  activePair,
  activeTab,
  onTabChange,
  backtestMode,
  onBacktestModeChange,
  rangeConfig,
  onRangeConfigChange,
  isRangeRunning,
  rangeProgress,
  rangeError,
  onRunRangeBacktest,
  onCancelRangeBacktest,
  script,
  onScriptChange,
  activePresetId,
  onSelectPreset,
  settings,
  onSettingsChange,
  result,
  onRunBacktest,
  onFocusTrade,
  testedCandleCount,
  testedTimeframe,
  dateSpanLabel,
  isDark,
  savedScripts,
  activeSavedScriptId,
  onSelectSavedScript,
  onSaveScript,
  onRenameSavedScript,
  onDeleteSavedScript,
  onNewBlankScript,
  isSavingScript,
  saveStatus,
  saveError,
  userEmail,
  onSignInGoogle,
  guestImportCount,
  onImportGuestScripts,
  isGuestLocked = false,
  editingIndicator = null,
  onChangeIndicatorPineCode,
  onResetIndicatorPineCode,
  onExitIndicatorPineEdit,
  isLiveBacktestMode = true,
  isDeepBacktestRunning = false,
  activeCandleCount = 0,
  hasPendingBacktest = false,
  liveStrategyError = null,
  onOpenFloatingPine,
  onOpenStrategySettings,
  onOpenScriptCatalog,
  catalogScripts = [],
  renderSection = 'all',
  storageScopeKey = 'guest',
}: StrategyPanelProps) {
  const [directionFilter, setDirectionFilter] = useState<'all' | 'long' | 'short' | 'liquidated'>('all');
  const [page, setPage] = useState(1);

  // Save / Save-As / Rename / Delete inline UI state
  const [saveFormMode, setSaveFormMode] = useState<'none' | 'save' | 'saveAs'>('none');
  const [draftName, setDraftName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isImportingGuest, setIsImportingGuest] = useState(false);

  const riskSplitKey = useMemo(() => {
    if (!storageScopeKey || !storageScopeKey.includes('__')) return 'ethlab_strategy_risk_split_pct_v1';
    return `ethlab_strategy_risk_split_pct_v1_${storageScopeKey.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 160)}`;
  }, [storageScopeKey]);
  const vaultHeightKey = useMemo(() => {
    if (!storageScopeKey || !storageScopeKey.includes('__')) return 'ethlab_saved_vault_height_v1';
    return `ethlab_saved_vault_height_v1_${storageScopeKey.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 160)}`;
  }, [storageScopeKey]);

  // Draggable vertical splitter between Risk Management (right) and Saved Strategies + Editor (left)
  const editorSplitRef = useRef<HTMLDivElement | null>(null);
  const [isEditorSplitWide, setIsEditorSplitWide] = useState(true);
  const [riskPanelPct, setRiskPanelPct] = useState<number>(() => {
    try {
      const raw = window.localStorage.getItem(riskSplitKey);
      const n = raw ? Number(raw) : NaN;
      return Number.isFinite(n) && n >= 22 && n <= 62 ? n : 36;
    } catch {
      return 36;
    }
  });
  const [isDraggingRiskSplit, setIsDraggingRiskSplit] = useState(false);

  // Draggable horizontal splitter below "My Saved Strategies" list
  const [savedVaultHeight, setSavedVaultHeight] = useState<number>(() => {
    try {
      const raw = window.localStorage.getItem(vaultHeightKey);
      const n = raw ? Number(raw) : NaN;
      return Number.isFinite(n) && n >= 96 && n <= 540 ? n : 210;
    } catch {
      return 210;
    }
  });
  const [isDraggingVaultHeight, setIsDraggingVaultHeight] = useState(false);
  const vaultDragStartRef = useRef<{ startY: number; startH: number } | null>(null);

  useEffect(() => {
    const el = editorSplitRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width ?? 0;
      if (w > 0) setIsEditorSplitWide(w >= 560);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeTab]);

  const handleRiskSplitPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingRiskSplit(true);
  }, []);

  const handleRiskSplitPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!isDraggingRiskSplit) return;
      const el = editorSplitRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      // RTL: Risk panel is on the RIGHT edge, so its width is rect.right - e.clientX
      const rawPct = ((rect.right - e.clientX) / rect.width) * 100;
      const clamped = Math.round(Math.max(22, Math.min(62, rawPct)) * 10) / 10;
      setRiskPanelPct(clamped);
    },
    [isDraggingRiskSplit]
  );

  const handleRiskSplitPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!isDraggingRiskSplit) return;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      setIsDraggingRiskSplit(false);
      try {
        window.localStorage.setItem(riskSplitKey, String(riskPanelPct));
      } catch {
        // ignore
      }
    },
    [isDraggingRiskSplit, riskPanelPct, riskSplitKey]
  );

  const handleRiskSplitReset = useCallback(() => {
    setRiskPanelPct(36);
    try {
      window.localStorage.setItem(riskSplitKey, '36');
    } catch {
      // ignore
    }
  }, [riskSplitKey]);

  const handleVaultHeightPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      vaultDragStartRef.current = { startY: e.clientY, startH: savedVaultHeight };
      setIsDraggingVaultHeight(true);
    },
    [savedVaultHeight]
  );

  const handleVaultHeightPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!isDraggingVaultHeight || !vaultDragStartRef.current) return;
      const delta = e.clientY - vaultDragStartRef.current.startY;
      const next = Math.round(Math.max(96, Math.min(540, vaultDragStartRef.current.startH + delta)));
      setSavedVaultHeight(next);
    },
    [isDraggingVaultHeight]
  );

  const handleVaultHeightPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!isDraggingVaultHeight) return;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      vaultDragStartRef.current = null;
      setIsDraggingVaultHeight(false);
      try {
        window.localStorage.setItem(vaultHeightKey, String(savedVaultHeight));
      } catch {
        // ignore
      }
    },
    [isDraggingVaultHeight, savedVaultHeight, vaultHeightKey]
  );

  const handleVaultHeightReset = useCallback(() => {
    setSavedVaultHeight(210);
    try {
      window.localStorage.setItem(vaultHeightKey, '210');
    } catch {
      // ignore
    }
  }, [vaultHeightKey]);

  const activeSavedScript = useMemo(
    () => savedScripts.find((s) => s.id === activeSavedScriptId) ?? null,
    [savedScripts, activeSavedScriptId]
  );

  const openSaveForm = (mode: 'save' | 'saveAs') => {
    const baseName =
      mode === 'saveAs' && activeSavedScript
        ? `${activeSavedScript.name} (کپی)`.slice(0, MAX_SCRIPT_NAME_LEN)
        : activeSavedScript?.name || extractStrategyNameFromPine(script);
    setDraftName(baseName);
    setSaveFormMode(mode);
  };

  const handleQuickSave = async () => {
    if (isSavingScript) return;
    if (activeSavedScript) {
      await onSaveScript({ name: activeSavedScript.name, saveAsNew: false });
    } else {
      openSaveForm('save');
    }
  };

  const handleConfirmSaveForm = async () => {
    const trimmed = draftName.trim();
    if (!trimmed || isSavingScript) return;
    await onSaveScript({
      name: trimmed.slice(0, MAX_SCRIPT_NAME_LEN),
      saveAsNew: saveFormMode === 'saveAs' || !activeSavedScript,
    });
    setSaveFormMode('none');
  };

  const handleCommitRename = async (scriptId: string) => {
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenamingId(null);
      return;
    }
    await onRenameSavedScript(scriptId, trimmed.slice(0, MAX_SCRIPT_NAME_LEN));
    setRenamingId(null);
  };

  const handleImportGuest = async () => {
    if (isImportingGuest) return;
    setIsImportingGuest(true);
    try {
      await onImportGuestScripts();
    } finally {
      setIsImportingGuest(false);
    }
  };

  const todayIso = useMemo(() => getTodayIso(), []);
  const editorCode = editingIndicator ? editingIndicator.code : script;

  const filteredTrades = useMemo<TradeRecord[]>(() => {
    if (!result) return [];
    if (directionFilter === 'all') return result.trades;
    if (directionFilter === 'liquidated') {
      return result.trades.filter((t) => !t.alertSkipped && t.exitReason === 'لیکویید');
    }
    return result.trades.filter((t) => t.direction === directionFilter);
  }, [result, directionFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredTrades.length / TRADES_PER_PAGE));

  useEffect(() => {
    setPage(1);
  }, [directionFilter, result]);

  const pagedTrades = useMemo(() => {
    const start = (page - 1) * TRADES_PER_PAGE;
    return filteredTrades.slice(start, start + TRADES_PER_PAGE);
  }, [filteredTrades, page]);

  const updateNumSetting = (key: keyof BacktestSettings, raw: string) => {
    const parsed = Number(raw);
    if (!Number.isNaN(parsed) && parsed >= 0) {
      onSettingsChange({ ...settings, [key]: parsed });
    }
  };

  const applyQuickRange = (startDate: string) => {
    onRangeConfigChange({ ...rangeConfig, startDate, endDate: todayIso });
  };

  const activeError = backtestMode === 'range' && rangeError ? rangeError : result?.error;
  const showHeaderAndTabs = renderSection === 'all' || renderSection === 'editor_main';
  const showSavedScriptsBlock = renderSection === 'all' || renderSection === 'saved_scripts';
  const showEditorBodyBlock = renderSection === 'all' || renderSection === 'editor_main';
  const showRiskBlock = renderSection === 'all' || renderSection === 'risk';
  const isFullEditorSplit = renderSection === 'all' && isEditorSplitWide;

  return (
    <section className="w-full bg-slate-50 dark:bg-[#0B0F17]">
      {/* Docked Panel Header Bar */}
      {showHeaderAndTabs && (
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3 border-b border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622]">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200/80 dark:border-[#1E2636]">
            <button
              type="button"
              disabled={isGuestLocked}
              onClick={() => onTabChange('editor')}
              title={isGuestLocked ? 'برای استفاده با جیمیل یا ولت وارد شوید (VIP)' : undefined}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'editor'
                  ? 'bg-white dark:bg-[#1A2233] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <span>ادیتور Pine Script v5</span>
              {isGuestLocked && <VipBadge />}
            </button>
            <button
              type="button"
              disabled={isGuestLocked}
              onClick={() => onTabChange('metrics')}
              title={isGuestLocked ? 'برای استفاده با جیمیل یا ولت وارد شوید (VIP)' : undefined}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'metrics'
                  ? 'bg-white dark:bg-[#1A2233] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <span>آمار و نمودار سرمایه</span>
              {isGuestLocked && <VipBadge />}
            </button>
            <button
              type="button"
              disabled={isGuestLocked}
              onClick={() => onTabChange('trades')}
              title={isGuestLocked ? 'برای استفاده با جیمیل یا ولت وارد شوید (VIP)' : undefined}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'trades'
                  ? 'bg-white dark:bg-[#1A2233] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <span>لیست معاملات ({(result?.metrics.totalTrades ?? 0).toLocaleString('en-US')})</span>
              {isGuestLocked && <VipBadge />}
            </button>
            <button
              type="button"
              disabled={isGuestLocked}
              onClick={() => onTabChange('summary')}
              title={isGuestLocked ? 'برای استفاده با جیمیل یا ولت وارد شوید (VIP)' : 'خلاصه کامل عملکرد بکتست به تفکیک کل، Long و Short'}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'summary'
                  ? 'bg-white dark:bg-[#1A2233] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <span>خلاصه عملکرد</span>
              {isGuestLocked && <VipBadge />}
            </button>
          </div>

          {/* Always-visible Backtest Scope Toggle (Chart vs Custom Date Range) */}
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200/80 dark:border-[#1E2636]">
            <button
              type="button"
              disabled={isGuestLocked}
              onClick={() => onBacktestModeChange('chart')}
              title={isGuestLocked ? 'برای استفاده با جیمیل یا ولت وارد شوید (VIP)' : undefined}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 ${
                backtestMode === 'chart'
                  ? 'bg-white dark:bg-[#1A2233] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <span>کندل‌های چارت</span>
              {isGuestLocked && <VipBadge />}
            </button>
            <button
              type="button"
              disabled={isGuestLocked}
              onClick={() => onBacktestModeChange('range')}
              title={isGuestLocked ? 'برای استفاده با جیمیل یا ولت وارد شوید (VIP)' : undefined}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 ${
                backtestMode === 'range'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>بازه تاریخ دستی</span>
              {isGuestLocked && <VipBadge />}
            </button>
          </div>
        </div>

        {/* Clean Unboxed Quick Summary Metadata */}
        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
          {result && !result.error && (
            <div className="flex flex-wrap items-center gap-3">
              <span>{result.strategyName}</span>
              <span aria-hidden="true">·</span>
              <span
                dir="ltr"
                className={`font-mono-num font-semibold ${
                  result.metrics.netProfit >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {formatUsd(result.metrics.netProfit, true)} ({result.metrics.netProfitPct >= 0 ? '+' : ''}
                {result.metrics.netProfitPct.toFixed(2)}%)
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-num">برد {result.metrics.winRate.toFixed(1)}%</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-num">
                {testedCandleCount.toLocaleString('en-US')} کندل ({testedTimeframe})
              </span>
              {dateSpanLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span dir="ltr" className="font-mono-num hidden sm:inline">
                    {dateSpanLabel}
                  </span>
                </>
              )}
            </div>
          )}

          {isRangeRunning ? (
            <button
              type="button"
              disabled={isGuestLocked}
              onClick={onCancelRangeBacktest}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-60 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>توقف بکتست</span>
              {isGuestLocked && <VipBadge />}
            </button>
          ) : (
            <button
              type="button"
              disabled={isGuestLocked}
              onClick={backtestMode === 'range' ? onRunRangeBacktest : onRunBacktest}
              title={isGuestLocked ? 'برای اجرای بکتست با جیمیل یا ولت وارد شوید (VIP)' : undefined}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{backtestMode === 'range' ? 'دانلود دیتا و اجرای بکتست' : 'بروزرسانی بکتست'}</span>
              {isGuestLocked && <VipBadge />}
            </button>
          )}
        </div>
      </div>
      )}

      {/* Dedicated Custom Date-Range Bar (visible across all tabs for BOTH CEX and DEX pairs) */}
      {showHeaderAndTabs && backtestMode === 'range' && (() => {
        const isEvmTheGraphDex =
          activePair.marketType === 'dex' &&
          Boolean(
            activePair.chainId &&
              ['ethereum', 'bsc', 'base', 'arbitrum', 'polygon', 'optimism', 'avalanche', 'berachain', 'unichain', 'hyperevm'].includes(
                activePair.chainId
              )
          );
        const minSelectableDate =
          activePair.marketType === 'dex'
            ? isEvmTheGraphDex
              ? '2021-01-01'
              : shiftDaysAgoIso(180)
            : '2017-08-17';

        return (
        <div className="px-5 py-3 border-b border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0E1420] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span>از تاریخ:</span>
                <input
                  type="date"
                  min={minSelectableDate}
                  max={todayIso}
                  value={rangeConfig.startDate}
                  onChange={(e) => onRangeConfigChange({ ...rangeConfig, startDate: e.target.value })}
                  dir="ltr"
                  className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 font-mono-num text-xs focus:outline-none focus:border-blue-500"
                />
              </label>

              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span>تا تاریخ:</span>
                <input
                  type="date"
                  min={minSelectableDate}
                  max={todayIso}
                  value={rangeConfig.endDate}
                  onChange={(e) => onRangeConfigChange({ ...rangeConfig, endDate: e.target.value })}
                  dir="ltr"
                  className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 font-mono-num text-xs focus:outline-none focus:border-blue-500"
                />
              </label>

              <div
                dir="ltr"
                className="flex items-center gap-0.5 p-0.5 rounded-md bg-white dark:bg-[#0B0F17] border border-slate-200 dark:border-[#1E2636]"
                title="تایم‌فریم بکتست بازه دستی"
              >
                {RANGE_TIMEFRAMES.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => onRangeConfigChange({ ...rangeConfig, interval: tf })}
                    className={`px-2 py-1 text-[11px] font-mono-num font-medium rounded transition-colors whitespace-nowrap ${
                      rangeConfig.interval === tf
                        ? 'bg-slate-900 dark:bg-[#1E293B] text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {activePair.marketType === 'dex' && !isEvmTheGraphDex ? (
                <>
                  <button
                    type="button"
                    onClick={() => applyQuickRange(shiftDaysAgoIso(178))}
                    className="px-2.5 py-1 text-[11px] rounded border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] text-slate-700 dark:text-slate-300 hover:border-blue-500/50 transition-colors whitespace-nowrap"
                  >
                    ۶ ماه اخیر (حداکثر DEX)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickRange(shiftMonthsAgoIso(3))}
                    className="px-2.5 py-1 text-[11px] rounded border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] text-slate-700 dark:text-slate-300 hover:border-blue-500/50 transition-colors whitespace-nowrap"
                  >
                    ۳ ماه اخیر
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickRange(shiftMonthsAgoIso(1))}
                    className="px-2.5 py-1 text-[11px] rounded border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] text-slate-700 dark:text-slate-300 hover:border-blue-500/50 transition-colors whitespace-nowrap"
                  >
                    ۱ ماه اخیر
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickRange(shiftDaysAgoIso(7))}
                    className="px-2.5 py-1 text-[11px] rounded border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] text-slate-700 dark:text-slate-300 hover:border-blue-500/50 transition-colors whitespace-nowrap"
                  >
                    ۷ روز اخیر
                  </button>
                </>
              ) : (
                <>
                  {!isEvmTheGraphDex && (
                    <button
                      type="button"
                      onClick={() => applyQuickRange('2019-01-01')}
                      className="px-2.5 py-1 text-[11px] rounded border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] text-slate-700 dark:text-slate-300 hover:border-blue-500/50 transition-colors whitespace-nowrap"
                    >
                      از ۲۰۱۹ تا الان
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => applyQuickRange('2021-01-01')}
                    className="px-2.5 py-1 text-[11px] rounded border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] text-slate-700 dark:text-slate-300 hover:border-blue-500/50 transition-colors whitespace-nowrap"
                  >
                    از ۲۰۲۱ تا الان
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickRange(shiftMonthsAgoIso(12))}
                    className="px-2.5 py-1 text-[11px] rounded border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] text-slate-700 dark:text-slate-300 hover:border-blue-500/50 transition-colors whitespace-nowrap"
                  >
                    ۱ سال اخیر
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickRange(shiftMonthsAgoIso(3))}
                    className="px-2.5 py-1 text-[11px] rounded border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] text-slate-700 dark:text-slate-300 hover:border-blue-500/50 transition-colors whitespace-nowrap"
                  >
                    ۳ ماه اخیر
                  </button>
                  {isEvmTheGraphDex && (
                    <button
                      type="button"
                      onClick={() => applyQuickRange(shiftMonthsAgoIso(1))}
                      className="px-2.5 py-1 text-[11px] rounded border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] text-slate-700 dark:text-slate-300 hover:border-blue-500/50 transition-colors whitespace-nowrap"
                    >
                      ۱ ماه اخیر
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {activePair.marketType === 'dex' && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isEvmTheGraphDex
                ? 'بکتست تاریخی DEX روی شبکه‌های EVM با اولویت TradingStrategy.ai (رایگان و چندساله برای یونی‌سواپ و پنکیک‌سواپ) و در صورت نبود، پشتیبان GeckoTerminal و The Graph اجرا می‌شود.'
                : 'بکتست تاریخی DEX روی سرور اجرا می‌شود (تا ۱۸۰ روز اخیر از GeckoTerminal با کش خودکار روی دیسک).'}
            </p>
          )}
          {activePair.marketType === 'forex' && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              بکتست تاریخی فارکس و طلا روی سرور با کش اشتراکی اجرا می‌شود (با OANDA Demo تاریخچه عمیق ۵٬۰۰۰ کندلی در هر درخواست، و بدون کلید تا ۲ سال برای تایم‌فریم ۱ ساعته و ۲۰ سال برای روزانه).
            </p>
          )}
        </div>
        );
      })()}

      {/* Live Progress Bar for Custom Date-Range Server Backtest */}
      {showHeaderAndTabs && isRangeRunning && rangeProgress && (
        <div className="mx-5 mt-4 p-3.5 rounded-lg border border-blue-500/30 bg-blue-500/8 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-slate-800 dark:text-slate-100">
              {rangeProgress.stage === 'downloading'
                ? rangeProgress.unit === 'page'
                  ? `در حال دریافت تاریخچه آنچین DEX برای بکتست (بسته ${rangeProgress.completedMonths ?? 0} از ${rangeProgress.totalMonths ?? 0}${
                      rangeProgress.currentMonth ? ` · تا ${rangeProgress.currentMonth}` : ''
                    })`
                  : `در حال دریافت آرشیو تاریخی (${rangeProgress.completedMonths ?? 0} از ${rangeProgress.totalMonths ?? 0} ماه${
                      rangeProgress.currentMonth ? ` · ${rangeProgress.currentMonth}` : ''
                    })`
                : `در حال اجرای موتور Pine Script روی ${rangeProgress.candlesLoaded.toLocaleString('en-US')} کندل...`}
            </span>
            <span className="font-mono-num text-slate-600 dark:text-slate-300">
              {rangeProgress.candlesLoaded.toLocaleString('en-US')} کندل · {rangeProgress.pct}%
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-[#1E2636] overflow-hidden">
            <div
              className="h-full bg-blue-500 transition-all duration-200"
              style={{ width: `${Math.max(4, rangeProgress.pct)}%` }}
            />
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            کندل‌های دانلودشده روی دیسک سرور کش می‌شوند تا بکتست‌های بعدی در کسری از ثانیه اجرا شوند.
          </p>
        </div>
      )}

      {/* Error Banner */}
      {showHeaderAndTabs && activeError && (
        <div className="mx-5 mt-4 flex items-start gap-2.5 p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">خطا در اجرای بکتست:</p>
            <p className="mt-0.5 opacity-90">{activeError}</p>
          </div>
        </div>
      )}

      {/* TAB 1: Pine Script v5 Editor, Custom Date Range & Risk Config (Supports modular single-section rendering) */}
      {(renderSection === 'risk' || renderSection === 'saved_scripts' || activeTab === 'editor') && (
        <div
          ref={editorSplitRef}
          dir="rtl"
          style={
            isFullEditorSplit
              ? ({ '--sp-risk-pct': `${riskPanelPct}%` } as React.CSSProperties)
              : undefined
          }
          className={
            isFullEditorSplit
              ? 'grid grid-cols-[minmax(210px,var(--sp-risk-pct))_10px_minmax(260px,1fr)] items-stretch gap-y-4 p-4 sm:p-5'
              : renderSection === 'all'
                ? 'flex flex-col gap-4 p-4 sm:p-5'
                : 'flex flex-col gap-3 p-3'
          }
        >
          {/* Left Column (in RTL: order-3): My Saved Strategies + Code Editor */}
          {(showSavedScriptsBlock || showEditorBodyBlock) && (
          <div className="order-3 min-w-0 flex flex-col gap-3">
            {/* My Saved Pine Scripts Vault (Per-Gmail Cloud + Local) */}
            {showSavedScriptsBlock && (
            <div className="rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] overflow-hidden flex flex-col">
              <div
                style={
                  renderSection === 'all' && savedScripts.length > 0
                    ? { maxHeight: `${savedVaultHeight}px` }
                    : undefined
                }
                className="p-3 space-y-2.5 overflow-y-auto"
              >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                    <BookmarkCheck className="w-3.5 h-3.5 text-blue-500" />
                    استراتژی‌های ذخیره شده من ({savedScripts.length})
                  </span>
                  {userEmail ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-[11px] text-emerald-700 dark:text-emerald-300">
                      <CloudCheck className="w-3 h-3 shrink-0" />
                      <span>جیمیل:</span>
                      <span dir="ltr" className="font-mono-num">{userEmail}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <HardDrive className="w-3 h-3 shrink-0" />
                      <span>ذخیره محلی (مهمان)</span>
                      <button
                        type="button"
                        onClick={onSignInGoogle}
                        className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                      >
                        ورود / ثبت‌نام با جیمیل برای ذخیره دائمی
                      </button>
                    </span>
                  )}
                </div>

                {userEmail && guestImportCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleImportGuest()}
                    disabled={isImportingGuest}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/15 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 transition-colors whitespace-nowrap"
                  >
                    <Upload className="w-3 h-3" />
                    {isImportingGuest
                      ? 'در حال انتقال...'
                      : `انتقال ${guestImportCount} کد مهمان به این جیمیل`}
                  </button>
                )}
              </div>

              {savedScripts.length === 0 ? (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  هنوز استراتژی اختصاصی در این حساب ذخیره نکرده‌اید. کد پاین اسکریپت خود را در کادر پایین بنویسید یا ویرایش کنید و دکمه «ذخیره کد» را بزنید.
                </p>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  {savedScripts.map((saved) => {
                    const isSelected = activeSavedScriptId === saved.id;
                    const isRenaming = renamingId === saved.id;
                    const isDeleting = confirmDeleteId === saved.id;

                    if (isRenaming) {
                      return (
                        <div
                          key={saved.id}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-blue-500 bg-slate-50 dark:bg-[#0B0F17]"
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
                            className="w-36 bg-transparent text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => void handleCommitRename(saved.id)}
                            className="p-0.5 text-emerald-500 hover:text-emerald-400"
                            title="تأیید نام جدید"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingId(null)}
                            className="p-0.5 text-slate-400 hover:text-slate-200"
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
                        className={`inline-flex items-center gap-1 rounded-md border transition-colors ${
                          isSelected
                            ? 'bg-emerald-600/12 border-emerald-500/50 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-50 dark:bg-[#0B0F17] border-slate-200 dark:border-[#1E2636] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <button
                          type="button"
                          disabled={isGuestLocked}
                          onClick={() => {
                            setConfirmDeleteId(null);
                            onSelectSavedScript(saved);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap max-w-[180px] truncate"
                          title={isGuestLocked ? 'برای استفاده با جیمیل یا ولت وارد شوید (VIP)' : saved.name}
                        >
                          <span className="truncate">{saved.name}</span>
                          {isGuestLocked && <VipBadge compact />}
                        </button>

                        {isDeleting && !isGuestLocked ? (
                          <div className="inline-flex items-center gap-1 pl-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                void onDeleteSavedScript(saved.id);
                              }}
                              className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-medium hover:bg-rose-500"
                            >
                              حذف؟
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="p-0.5 text-slate-400 hover:text-slate-200"
                              aria-label="لغو حذف"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center pl-1 border-r border-slate-200/70 dark:border-[#1E2636]">
                            <button
                              type="button"
                              disabled={isGuestLocked}
                              onClick={() => {
                                setConfirmDeleteId(null);
                                setRenamingId(saved.id);
                                setRenameValue(saved.name);
                              }}
                              className="p-1 text-slate-400 hover:text-blue-500 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                              title={isGuestLocked ? 'برای تغییر نام با جیمیل یا ولت وارد شوید (VIP)' : 'تغییر نام'}
                              aria-label={`تغییر نام ${saved.name}`}
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={isGuestLocked}
                              onClick={() => setConfirmDeleteId(saved.id)}
                              className="p-1 text-slate-400 hover:text-rose-500 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                              title={isGuestLocked ? 'برای حذف با جیمیل یا ولت وارد شوید (VIP)' : 'حذف استراتژی'}
                              aria-label={`حذف ${saved.name}`}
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
              {renderSection === 'all' && savedScripts.length > 0 && (
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="تغییر ارتفاع باکس استراتژی‌های ذخیره شده"
                  title="برای تغییر ارتفاع لیست استراتژی‌های ذخیره شده به بالا یا پایین بکشید (دوبار کلیک: اندازه پیش‌فرض)"
                  onPointerDown={handleVaultHeightPointerDown}
                  onPointerMove={handleVaultHeightPointerMove}
                  onPointerUp={handleVaultHeightPointerUp}
                  onPointerCancel={handleVaultHeightPointerUp}
                  onDoubleClick={handleVaultHeightReset}
                  className={`group h-2.5 w-full cursor-row-resize select-none touch-none flex items-center justify-center border-t transition-colors ${
                    isDraggingVaultHeight
                      ? 'bg-blue-500/20 border-blue-500'
                      : 'bg-slate-100/80 dark:bg-[#0D121D] border-slate-200 dark:border-[#1E2636] hover:bg-blue-500/12 hover:border-blue-500/50'
                  }`}
                >
                  <span
                    className={`h-1 w-12 rounded-full transition-colors ${
                      isDraggingVaultHeight
                        ? 'bg-blue-500'
                        : 'bg-slate-300 dark:bg-slate-600 group-hover:bg-blue-500'
                    }`}
                  />
                </div>
              )}
            </div>
            )}

            {showEditorBodyBlock && (
            <>
            {/* Floating Script Catalog Trigger + Editor Save Actions Row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {onOpenScriptCatalog && (
                  <button
                    type="button"
                    onClick={() => {
                      setSaveFormMode('none');
                      onOpenScriptCatalog();
                    }}
                    title="باز کردن منوی شناور استراتژی‌ها، اندیکاتورها (رایگان و VIP) و استراتژی‌های شخصی"
                    className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-500 text-white shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>منوی استراتژی‌ها و اندیکاتورها</span>
                    <span className="px-1.5 py-0.5 rounded bg-white/20 text-[10px] font-mono-num">
                      {STRATEGY_PRESETS.length + catalogScripts.length + savedScripts.length}
                    </span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {/* Live Save Status Indicator */}
                <span
                  className={`text-[11px] font-medium px-2 py-1 rounded-md whitespace-nowrap ${
                    saveStatus === 'saving'
                      ? 'text-blue-600 dark:text-blue-400 bg-blue-500/10'
                      : saveStatus === 'just_saved' || saveStatus === 'saved'
                      ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/10'
                      : 'text-amber-700 dark:text-amber-400 bg-amber-500/10'
                  }`}
                >
                  {saveStatus === 'saving'
                    ? 'در حال ذخیره...'
                    : saveStatus === 'just_saved'
                    ? 'ذخیره شد ✓'
                    : saveStatus === 'saved'
                    ? 'ذخیره شده'
                    : 'تغییرات ذخیره نشده'}
                </span>

                {onOpenStrategySettings && (
                  <button
                    type="button"
                    onClick={onOpenStrategySettings}
                    title="باز کردن پنجره شناور تنظیمات پارامترها، بکتست زنده و آلارم استراتژی"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-emerald-500/45 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition-colors whitespace-nowrap shrink-0"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>تنظیمات شناور</span>
                  </button>
                )}

                {onOpenFloatingPine && (
                  <button
                    type="button"
                    onClick={onOpenFloatingPine}
                    title="باز کردن ادیتور پاین‌اسکریپت در پنجره شناور شفاف روی چارت"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-blue-500/45 bg-blue-500/10 text-blue-700 dark:text-blue-300 hover:bg-blue-500/20 transition-colors whitespace-nowrap shrink-0"
                  >
                    <PictureInPicture2 className="w-3.5 h-3.5" />
                    <span>پنجره شناور</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleQuickSave()}
                  disabled={isGuestLocked || isSavingScript}
                  title={
                    isGuestLocked
                      ? 'برای ذخیره کد با جیمیل یا ولت وارد شوید (VIP)'
                      : 'ذخیره استراتژی فعلی (Ctrl+S)'
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{activeSavedScript ? 'ذخیره تغییرات' : 'ذخیره کد'}</span>
                  {isGuestLocked && <VipBadge />}
                </button>

                <button
                  type="button"
                  onClick={() => openSaveForm('saveAs')}
                  disabled={isGuestLocked || isSavingScript}
                  title={
                    isGuestLocked
                      ? 'برای ذخیره با نام جدید با جیمیل یا ولت وارد شوید (VIP)'
                      : 'ذخیره یک کپی با نام جدید'
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] text-slate-700 dark:text-slate-200 hover:border-blue-500/50 disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                >
                  <CopyPlus className="w-3.5 h-3.5" />
                  <span>ذخیره با نام جدید</span>
                  {isGuestLocked && <VipBadge />}
                </button>

                <button
                  type="button"
                  disabled={isGuestLocked}
                  onClick={() => {
                    setSaveFormMode('none');
                    onNewBlankScript();
                  }}
                  title={
                    isGuestLocked
                      ? 'برای ساخت کد جدید با جیمیل یا ولت وارد شوید (VIP)'
                      : 'ساخت فایل پاین اسکریپت جدید'
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300 rounded-md border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] hover:border-blue-500/50 disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  <span>کد جدید</span>
                  {isGuestLocked && <VipBadge />}
                </button>

                <button
                  type="button"
                  disabled={isGuestLocked}
                  onClick={() => {
                    if (activeSavedScript) {
                      onScriptChange(activeSavedScript.code);
                    } else {
                      const current = STRATEGY_PRESETS.find((p) => p.id === activePresetId) ?? STRATEGY_PRESETS[0];
                      onSelectPreset(current);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-2 py-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                  title={
                    isGuestLocked
                      ? 'برای بازنشانی کد با جیمیل یا ولت وارد شوید (VIP)'
                      : 'بازگردانی به آخرین نسخه ذخیره‌شده'
                  }
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>بازنشانی</span>
                  {isGuestLocked && <VipBadge />}
                </button>
              </div>
            </div>

            {/* Inline Save / Save As Name Prompt */}
            {saveFormMode !== 'none' && (
              <div className="flex flex-wrap items-center gap-2 p-3 rounded-lg border border-emerald-500/40 bg-emerald-500/8">
                <span className="text-xs font-medium text-slate-800 dark:text-slate-100 whitespace-nowrap">
                  {saveFormMode === 'saveAs' ? 'نام استراتژی جدید:' : 'نام برای ذخیره استراتژی:'}
                </span>
                <input
                  type="text"
                  value={draftName}
                  maxLength={MAX_SCRIPT_NAME_LEN}
                  onChange={(e) => setDraftName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleConfirmSaveForm();
                    if (e.key === 'Escape') setSaveFormMode('none');
                  }}
                  placeholder="مثلاً: استراتژی کراس EMA طلایی"
                  autoFocus
                  className="flex-1 min-w-[200px] px-3 py-1.5 rounded-md border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => void handleConfirmSaveForm()}
                  disabled={!draftName.trim() || isSavingScript}
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium disabled:opacity-60 transition-colors"
                >
                  <Check className="w-3.5 h-3.5" />
                  تأیید و ذخیره
                </button>
                <button
                  type="button"
                  onClick={() => setSaveFormMode('none')}
                  className="px-2.5 py-1.5 rounded-md text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  انصراف
                </button>
              </div>
            )}

            {/* Save Error Banner */}
            {saveError && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{saveError}</span>
              </div>
            )}

            {/* Live Built-in Indicator Pine Script Editing Banner */}
            {editingIndicator && (
              <div
                className={`flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-lg border transition-colors ${
                  editingIndicator.error
                    ? 'border-rose-500/45 bg-rose-500/10'
                    : 'border-emerald-500/45 bg-emerald-500/10'
                }`}
              >
                <div className="flex flex-col gap-0.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Code2
                      className={`w-4 h-4 shrink-0 ${
                        editingIndicator.error
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    />
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      ویرایش زنده کد اندیکاتور:
                    </span>
                    <span
                      dir="ltr"
                      className="font-mono-num text-xs font-semibold text-emerald-700 dark:text-emerald-300"
                    >
                      {editingIndicator.shortName}
                    </span>
                    <span className="text-[11px] text-slate-600 dark:text-slate-300">
                      ({editingIndicator.nameFa})
                    </span>
                  </div>
                  {editingIndicator.error ? (
                    <div className="flex items-center gap-1.5 text-[11px] text-rose-700 dark:text-rose-300">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        خطا در کد (آخرین وضعیت سالم روی چارت حفظ شده): {editingIndicator.error}
                      </span>
                    </div>
                  ) : (
                    <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                      اعمال آنی و زنده روی چارت فعال است — هر تغییری بلافاصله رسم می‌شود
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {onResetIndicatorPineCode && (
                    <button
                      type="button"
                      disabled={!editingIndicator.isCustomized}
                      onClick={onResetIndicatorPineCode}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-600 bg-white/80 dark:bg-[#0D121D]/80 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-amber-500/50 hover:text-amber-600 dark:hover:text-amber-400 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>بازگشت به پیش‌فرض</span>
                    </button>
                  )}
                  {onExitIndicatorPineEdit && (
                    <button
                      type="button"
                      onClick={onExitIndicatorPineEdit}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 hover:opacity-90 text-[11px] font-semibold transition-opacity"
                    >
                      <X className="w-3 h-3" />
                      <span>پایان ویرایش</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            <div
              className={`rounded-lg border bg-white dark:bg-[#0D121D] overflow-hidden transition-colors ${
                editingIndicator
                  ? editingIndicator.error
                    ? 'border-rose-500/60 focus-within:border-rose-500'
                    : 'border-emerald-500/55 focus-within:border-emerald-500'
                  : liveStrategyError
                  ? 'border-rose-500/60 focus-within:border-rose-500'
                  : 'border-slate-200 dark:border-[#1E2636] focus-within:border-blue-500/60'
              }`}
            >
              <PineCodeEditor
                value={editorCode}
                onChange={(nextVal) => {
                  if (editingIndicator && onChangeIndicatorPineCode) {
                    onChangeIndicatorPineCode(nextVal);
                  } else if (!isGuestLocked) {
                    onScriptChange(nextVal);
                  }
                }}
                disabled={isGuestLocked && !editingIndicator}
                externalError={editingIndicator ? editingIndicator.error : liveStrategyError}
                minHeightClass="h-[380px]"
                ariaLabel={
                  editingIndicator
                    ? `ویرایشگر زنده Pine Script اندیکاتور ${editingIndicator.shortName}`
                    : 'ویرایشگر کد Pine Script v5'
                }
                onSaveShortcut={
                  !editingIndicator && !isGuestLocked
                    ? () => {
                        void handleQuickSave();
                      }
                    : undefined
                }
              />
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              توابع پشتیبانی‌شده (ذخیره سریع با <span dir="ltr" className="font-mono-num">Ctrl+S</span>):{' '}
              <span dir="ltr" className="font-mono-num text-slate-700 dark:text-slate-300">
                ta.ema, ta.sma, ta.wma, ta.hma, ta.vwap, ta.rsi, ta.atr, ta.bb, ta.kc, ta.macd, ta.supertrend, ta.sar, ta.stoch, ta.cci, ta.wpr, ta.dmi, ta.mfi, ta.cmf, ta.obv, ta.pivots, ta.highest, ta.lowest, ta.crossover, ta.crossunder, plot, hline, strategy.entry, strategy.close
              </span>
            </p>
            </>
            )}
          </div>
          )}

          {/* Draggable Vertical Splitter between Risk Management (Right) and Saved Strategies/Editor (Left) */}
          {isFullEditorSplit && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="تغییر اندازه مدیریت سرمایه و استراتژی‌های ذخیره شده"
              title="برای تغییر اندازه عرض بخش مدیریت سرمایه و استراتژی‌ها بکشید (دوبار کلیک برای اندازه پیش‌فرض)"
              onPointerDown={handleRiskSplitPointerDown}
              onPointerMove={handleRiskSplitPointerMove}
              onPointerUp={handleRiskSplitPointerUp}
              onPointerCancel={handleRiskSplitPointerUp}
              onDoubleClick={handleRiskSplitReset}
              className={`order-2 relative cursor-col-resize select-none touch-none flex items-center justify-center mx-0.5 rounded-full transition-colors group ${
                isDraggingRiskSplit
                  ? 'bg-blue-500/20'
                  : 'hover:bg-blue-500/10'
              }`}
            >
              <span
                className={`w-0.5 h-full rounded-full transition-colors ${
                  isDraggingRiskSplit
                    ? 'bg-blue-500'
                    : 'bg-slate-200 dark:bg-[#1E2636] group-hover:bg-blue-500/70'
                }`}
              />
              <span
                className={`absolute w-1 h-12 rounded-full transition-colors ${
                  isDraggingRiskSplit
                    ? 'bg-blue-500'
                    : 'bg-slate-300 dark:bg-slate-600 group-hover:bg-blue-500'
                }`}
              />
            </div>
          )}

          {/* Right Settings Column (in RTL: order-1): Risk Management */}
          {showRiskBlock && (
          <div className="order-1 min-w-0 flex flex-col gap-4 p-4 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] h-fit">
            <div>
              <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <span>مدیریت سرمایه و ریسک</span>
                {isGuestLocked && <VipBadge />}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {backtestMode === 'range'
                  ? `بکتست سرور روی بازه ${rangeConfig.startDate} تا ${rangeConfig.endDate} (${rangeConfig.interval})`
                  : `بکتست فوری روی ${testedCandleCount.toLocaleString('en-US')} کندل چارت (${testedTimeframe})`}
              </p>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <label className="flex flex-col gap-1 text-xs min-w-0">
                  <span className="text-slate-600 dark:text-slate-400 truncate">سرمایه اولیه (USDT)</span>
                  <input
                    type="number"
                    min={10}
                    step={500}
                    disabled={isGuestLocked}
                    value={settings.initialCapital}
                    onChange={(e) => updateNumSetting('initialCapital', e.target.value)}
                    dir="ltr"
                    className="w-full min-w-0 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 font-mono-num focus:outline-none focus:border-blue-500 disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs min-w-0">
                  <span className="text-slate-600 dark:text-slate-400 truncate">کارمزد صرافی (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    step={0.01}
                    disabled={isGuestLocked}
                    value={settings.commissionPct}
                    onChange={(e) => updateNumSetting('commissionPct', e.target.value)}
                    dir="ltr"
                    className="w-full min-w-0 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 font-mono-num focus:outline-none focus:border-blue-500 disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                </label>
              </div>

              {/* Position Sizing Mode: Percent of Initial Capital vs Fixed USD */}
              <div className="space-y-2 pt-2 border-t border-slate-200/80 dark:border-[#1E2636]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    نحوه تعیین حجم معامله
                  </span>
                  <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-[#1E2636]">
                    <button
                      type="button"
                      disabled={isGuestLocked}
                      onClick={() =>
                        onSettingsChange({ ...settings, positionSizeMode: 'percent' })
                      }
                      className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                        (settings.positionSizeMode ?? 'percent') === 'percent'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      درصدی (%)
                    </button>
                    <button
                      type="button"
                      disabled={isGuestLocked}
                      onClick={() =>
                        onSettingsChange({
                          ...settings,
                          positionSizeMode: 'fixed_usd',
                          positionSizeUsd:
                            settings.positionSizeUsd ??
                            Math.max(10, Math.round((settings.initialCapital * settings.positionSizePct) / 100)),
                        })
                      }
                      className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                        settings.positionSizeMode === 'fixed_usd'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      مقدار ثابت ($)
                    </button>
                  </div>
                </div>

                {(settings.positionSizeMode ?? 'percent') === 'percent' ? (
                  <label className="flex flex-col gap-1 text-xs">
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                      <span>حجم هر معامله (% از کل سرمایه اولیه)</span>
                      <span dir="ltr" className="font-mono-num text-[11px] text-blue-600 dark:text-blue-400">
                        {formatUsd((settings.initialCapital * settings.positionSizePct) / 100)}
                      </span>
                    </div>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      step={5}
                      disabled={isGuestLocked}
                      value={settings.positionSizePct}
                      onChange={(e) => updateNumSetting('positionSizePct', e.target.value)}
                      dir="ltr"
                      className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 font-mono-num focus:outline-none focus:border-blue-500 disabled:opacity-60 disabled:cursor-not-allowed"
                    />
                  </label>
                ) : (
                  <div className="space-y-2.5">
                    <label className="flex flex-col gap-1 text-xs">
                      <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                        <span>مبلغ ثابت هر معامله (USDT)</span>
                        <span dir="ltr" className="font-mono-num text-[11px] text-blue-600 dark:text-blue-400">
                          {settings.initialCapital > 0
                            ? `${(((settings.positionSizeUsd ?? 1000) / settings.initialCapital) * 100).toFixed(1)}%`
                            : '—'}
                        </span>
                      </div>
                      <input
                        type="number"
                        min={1}
                        step={100}
                        disabled={isGuestLocked}
                        value={settings.positionSizeUsd ?? 1000}
                        onChange={(e) => updateNumSetting('positionSizeUsd', e.target.value)}
                        dir="ltr"
                        className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 font-mono-num focus:outline-none focus:border-blue-500 disabled:opacity-60 disabled:cursor-not-allowed"
                      />
                    </label>

                    <div
                      className={`p-2.5 rounded-md border border-emerald-500/25 bg-emerald-500/5 space-y-2 ${
                        isGuestLocked ? 'opacity-60' : ''
                      }`}
                    >
                      <label
                        className={`flex items-start justify-between gap-2 ${
                          isGuestLocked ? 'cursor-not-allowed' : 'cursor-pointer'
                        }`}
                      >
                        <div className="space-y-0.5">
                          <span className="block text-xs font-medium text-slate-800 dark:text-slate-100">
                            سود مرکب (Compound Profit)
                          </span>
                          <span className="block text-[10.5px] text-slate-500 dark:text-slate-400 leading-relaxed">
                            درصد دلخواه (۱ تا ۱۰۰٪) از سود خالص کسب‌شده به‌صورت خودکار به مبلغ ثابت هر معامله اضافه می‌شود
                          </span>
                        </div>
                        <input
                          type="checkbox"
                          disabled={isGuestLocked}
                          checked={Boolean(settings.compoundProfit)}
                          onChange={(e) =>
                            onSettingsChange({
                              ...settings,
                              compoundProfit: e.target.checked,
                              compoundProfitPct: settings.compoundProfitPct ?? 100,
                            })
                          }
                          className="w-4 h-4 mt-0.5 accent-emerald-600 rounded shrink-0 disabled:cursor-not-allowed"
                        />
                      </label>

                      {Boolean(settings.compoundProfit) && (
                        <div className="pt-2 border-t border-emerald-500/20 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-medium text-slate-700 dark:text-emerald-200/90">
                              درصد کامپاند (۱ تا ۱۰۰٪):
                            </span>
                            <CompoundPctInput
                              value={settings.compoundProfitPct ?? 100}
                              onChange={(pct) =>
                                onSettingsChange({ ...settings, compoundProfitPct: pct })
                              }
                              disabled={isGuestLocked}
                              themeMode="tailwind"
                              size="sm"
                            />
                          </div>
                          <div className="flex items-center gap-1 flex-wrap">
                            {([10, 25, 50, 75, 100] as const).map((pct) => {
                              const active = (settings.compoundProfitPct ?? 100) === pct;
                              return (
                                <button
                                  key={pct}
                                  type="button"
                                  disabled={isGuestLocked}
                                  onClick={() =>
                                    onSettingsChange({ ...settings, compoundProfitPct: pct })
                                  }
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-num font-bold transition-colors disabled:cursor-not-allowed ${
                                    active
                                      ? 'border-emerald-500 bg-emerald-500/20 text-emerald-700 dark:text-emerald-200'
                                      : 'border-slate-200 dark:border-[#1E2636] bg-white/80 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-400 hover:border-emerald-500/50 hover:text-slate-900 dark:hover:text-slate-200'
                                  }`}
                                >
                                  {pct}%
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-[#1E2636]">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                جهت معاملات مجاز
              </span>
              {(() => {
                const activeDir =
                  settings.tradeDirection ?? (settings.allowShort === false ? 'long_only' : 'both');
                const options: Array<{ id: 'both' | 'long_only' | 'short_only'; label: string; title: string }> = [
                  { id: 'both', label: 'هر دو (L/S)', title: 'هر دو (Long & Short)' },
                  { id: 'long_only', label: 'فقط لانگ', title: 'فقط لانگ' },
                  { id: 'short_only', label: 'فقط شورت', title: 'فقط شورت' },
                ];
                const isSingleDir = activeDir === 'long_only' || activeDir === 'short_only';
                const ignoreOpp = Boolean(settings.ignoreOppositeSignalExit);
                return (
                  <div className="space-y-1.5">
                    <div className="grid grid-cols-3 gap-1.5">
                      {options.map((opt) => {
                        const selected = activeDir === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={isGuestLocked}
                            title={opt.title}
                            onClick={() =>
                              onSettingsChange({
                                ...settings,
                                tradeDirection: opt.id,
                                allowShort: opt.id !== 'long_only',
                              })
                            }
                            className={`py-1.5 px-1.5 rounded-lg border text-[11px] font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap truncate ${
                              selected
                                ? opt.id === 'long_only'
                                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : opt.id === 'short_only'
                                    ? 'border-rose-500 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                    : 'border-blue-500 bg-blue-500/15 text-blue-700 dark:text-blue-300'
                                : 'border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0D121D] text-slate-600 dark:text-slate-300 hover:border-blue-500/40'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      disabled={isGuestLocked}
                      onClick={() =>
                        onSettingsChange({
                          ...settings,
                          ignoreOppositeSignalExit: !ignoreOpp,
                        })
                      }
                      title="در حالت فقط لانگ یا فقط شورت، با آمدن سیگنال خلاف جهت پوزیشن بسته نشود"
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                        ignoreOpp
                          ? isSingleDir
                            ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                            : 'border-cyan-500/35 bg-cyan-500/5 text-cyan-700/80 dark:text-cyan-300/80'
                          : 'border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0D121D] text-slate-700 dark:text-slate-300 hover:border-cyan-500/40'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5 text-right">
                        <Shield className="w-3.5 h-3.5 shrink-0" />
                        <span>عدم خروج با سیگنال برعکس (فقط لانگ/شورت)</span>
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                          ignoreOpp
                            ? 'bg-cyan-500 text-slate-950'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {ignoreOpp ? 'فعال' : 'خاموش'}
                      </span>
                    </button>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                      {ignoreOpp
                        ? activeDir === 'long_only'
                          ? 'در حالت فقط لانگ، سیگنال شورت پوزیشن را نمی‌بندد (خروج فقط با استاپ/تریل/حد سود).'
                          : activeDir === 'short_only'
                            ? 'در حالت فقط شورت، سیگنال لانگ پوزیشن را نمی‌بندد (خروج فقط با استاپ/تریل/حد سود).'
                            : 'فعال شده است؛ هنگام انتخاب «فقط لانگ» یا «فقط شورت» اعمال می‌شود.'
                        : 'در حالت فقط لانگ/شورت، سیگنال برعکس باعث خروج (Exit) از پوزیشن می‌شود.'}
                    </p>
                  </div>
                );
              })()}
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-[#1E2636]">
              <button
                type="button"
                disabled={isGuestLocked}
                onClick={() => {
                  const nextReverse = !settings.reverseSignals;
                  onSettingsChange({
                    ...settings,
                    reverseSignals: nextReverse,
                  });
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                  settings.reverseSignals
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0D121D] text-slate-700 dark:text-slate-300 hover:border-amber-500/40'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                  <span>برعکس کردن معاملات (Long ↔ Short)</span>
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    settings.reverseSignals
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {settings.reverseSignals ? 'فعال' : 'خاموش'}
                </span>
              </button>
              <p className="mt-1 text-[10.5px] text-slate-500 dark:text-slate-400">
                با فعال‌سازی این دکمه، تمام سیگنال‌های خرید (Long) به فروش (Short) و برعکس تبدیل می‌شوند.
              </p>
            </div>

            {(() => {
              const preMs = Math.max(0, Math.round(settings.entryPreCloseMs ?? 0));
              const preEnabled = preMs > 0;
              return (
                <div className="pt-2 border-t border-slate-200 dark:border-[#1E2636] space-y-2">
                  <button
                    type="button"
                    disabled={isGuestLocked}
                    onClick={() => {
                      onSettingsChange({
                        ...settings,
                        entryPreCloseMs: preEnabled ? 0 : 500,
                      });
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                      preEnabled
                        ? 'border-sky-500/60 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                        : 'border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0D121D] text-slate-700 dark:text-slate-300 hover:border-sky-500/40'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      <span>آلارم ورود قبل از بسته شدن کندل (میلی‌ثانیه)</span>
                    </span>
                    <span
                      dir="ltr"
                      className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono-num ${
                        preEnabled
                          ? 'bg-sky-500 text-slate-950'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {preEnabled ? `-${preMs}ms` : 'خاموش'}
                    </span>
                  </button>

                  {preEnabled && (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <input
                          dir="ltr"
                          type="number"
                          min={50}
                          max={15000}
                          step={50}
                          disabled={isGuestLocked}
                          value={preMs}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (!Number.isFinite(v)) return;
                            onSettingsChange({
                              ...settings,
                              entryPreCloseMs: Math.max(0, Math.min(15000, Math.round(v))),
                            });
                          }}
                          className="w-32 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#243047] bg-white dark:bg-[#0D121D] text-xs font-mono-num font-bold text-slate-900 dark:text-slate-100 outline-none focus:border-sky-500 disabled:opacity-50"
                        />
                        <span className="text-[11px] font-mono-num text-slate-500 dark:text-slate-400">
                          ms قبل از کلوز کندل
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {[200, 500, 1000, 2000, 3000].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            disabled={isGuestLocked}
                            onClick={() =>
                              onSettingsChange({
                                ...settings,
                                entryPreCloseMs: preset,
                              })
                            }
                            dir="ltr"
                            className={`px-2 py-0.5 rounded border text-[10.5px] font-mono-num font-bold transition-colors disabled:opacity-50 cursor-pointer ${
                              preMs === preset
                                ? 'border-sky-500 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                : 'border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0D121D] text-slate-600 dark:text-slate-400 hover:border-sky-500/40'
                            }`}
                          >
                            {preset}ms
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                    فقط برای آلارم باز کردن پوزیشن (ورود) چند میلی‌ثانیه قبل از کلوز کندل عمل می‌کند؛ خروج و استاپ تریل مثل قبل بدون تغییر می‌مانند.
                  </p>
                </div>
              );
            })()}

            <EntryCandleFilterControl
              settings={settings}
              onSettingsChange={onSettingsChange}
              filteredCount={
                result?.metrics.filteredEntryBreakdown?.candleSize ??
                result?.metrics.filteredEntryCount ??
                0
              }
              showFilteredCount={Boolean(result && !result.error)}
              disabled={isGuestLocked}
            />

            <EntryFiltersSuite
              settings={settings}
              onSettingsChange={onSettingsChange}
              breakdown={result?.metrics.filteredEntryBreakdown}
              showFilteredCount={Boolean(result && !result.error)}
              disabled={isGuestLocked}
            />
          </div>
          )}
        </div>
      )}

      {/* TAB 2: Performance Metrics & Equity Curve */}
      {showHeaderAndTabs && activeTab === 'metrics' && (
        <div className="p-5 space-y-6">
          {!result || result.error ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              {backtestMode === 'range'
                ? 'روی «دانلود دیتا و اجرای بکتست» کلیک کنید تا بکتست بازه تاریخی دلخواه شما اجرا شود.'
                : 'ابتدا استراتژی را بدون خطا اجرا کنید تا آمار بکتست محاسبه شود.'}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="p-4 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622]">
                  <p className="text-xs text-slate-500 dark:text-slate-400">سود / زیان خالص</p>
                  <p
                    dir="ltr"
                    className={`mt-1.5 text-xl font-semibold font-mono-num text-right ${
                      result.metrics.netProfit >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {formatUsd(result.metrics.netProfit, true)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                    بازدهی: {result.metrics.netProfitPct >= 0 ? '+' : ''}
                    {result.metrics.netProfitPct.toFixed(2)}%
                  </p>
                </div>

                <div className="p-4 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622]">
                  <p className="text-xs text-slate-500 dark:text-slate-400">درصد برد (Win Rate)</p>
                  <p dir="ltr" className="mt-1.5 text-xl font-semibold font-mono-num text-right text-slate-900 dark:text-slate-100">
                    {result.metrics.winRate.toFixed(1)}%
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                    {result.metrics.winningTrades.toLocaleString('en-US')} برد / {result.metrics.losingTrades.toLocaleString('en-US')} باخت
                  </p>
                </div>

                <div className="p-4 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622]">
                  <p className="text-xs text-slate-500 dark:text-slate-400">ضریب سود (Profit Factor)</p>
                  <p dir="ltr" className="mt-1.5 text-xl font-semibold font-mono-num text-right text-slate-900 dark:text-slate-100">
                    {result.metrics.profitFactor >= 99 ? '∞' : result.metrics.profitFactor.toFixed(2)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                    نسبت سود به زیان: {result.metrics.payoffRatio >= 99 ? '∞' : result.metrics.payoffRatio.toFixed(2)}
                  </p>
                </div>

                <div className="p-4 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622]">
                  <p className="text-xs text-slate-500 dark:text-slate-400">حداکثر افت سرمایه (Max DD)</p>
                  <p dir="ltr" className="mt-1.5 text-xl font-semibold font-mono-num text-right text-rose-600 dark:text-rose-400">
                    -{result.metrics.maxDrawdownPct.toFixed(2)}%
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                    معادل {formatUsd(result.metrics.maxDrawdown)}
                  </p>
                  {settings.liquidationEnabled && (
                    <p
                      className={`mt-1 text-[11px] font-semibold ${
                        (result.metrics.liquidationCount ?? 0) > 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      لیکویید ({settings.leverage ?? 10}x {settings.marginMode === 'cross' ? 'کراس' : 'ایزوله'}):{' '}
                      {(result.metrics.liquidationCount ?? 0) > 0
                        ? `${(result.metrics.liquidationCount ?? 0).toLocaleString('en-US')} بار`
                        : '۰ بار (امن)'}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs py-3 px-4 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622]">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">سرمایه نهایی:</span>
                  <span dir="ltr" className="mr-2 font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                    {formatUsd(result.metrics.finalEquity)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">بازدهی هولد {activePair.baseSymbol}:</span>
                  <span
                    dir="ltr"
                    className={`mr-2 font-mono-num font-semibold ${
                      result.metrics.buyAndHoldPct >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {result.metrics.buyAndHoldPct >= 0 ? '+' : ''}
                    {result.metrics.buyAndHoldPct.toFixed(2)}%
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">میانگین معامله سودده:</span>
                  <span dir="ltr" className="mr-2 font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
                    {formatUsd(result.metrics.avgWin, true)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">میانگین معامله زیان‌ده:</span>
                  <span dir="ltr" className="mr-2 font-mono-num font-semibold text-rose-600 dark:text-rose-400">
                    -{formatUsd(result.metrics.avgLoss)}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      نمودار رشد سرمایه و دراوداون (Equity & Drawdown)
                    </h4>
                    {isDeepBacktestRunning && (
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>در حال محاسبه بکتست کامل...</span>
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {backtestMode === 'range' ? 'بازه دستی · ' : ''}
                    {result.metrics.totalTrades.toLocaleString('en-US')} معامله روی{' '}
                    {testedCandleCount.toLocaleString('en-US')} کندل ({testedTimeframe})
                    {dateSpanLabel ? ` · ${dateSpanLabel}` : ''}
                  </span>
                </div>
                <EquityChart
                  data={result.equityCurve}
                  initialCapital={settings.initialCapital}
                  isDark={isDark}
                  onSelectTime={onFocusTrade}
                  liquidationEnabled={Boolean(settings.liquidationEnabled)}
                  leverage={settings.leverage ?? 10}
                  marginMode={settings.marginMode ?? 'isolated'}
                  liquidations={result.liquidations ?? []}
                  onLiquidationChange={(patch) => {
                    onSettingsChange({
                      ...settings,
                      ...patch,
                    });
                  }}
                  trades={result.trades}
                  totalTradesCount={result.metrics.totalTrades}
                  positionSizePct={settings.positionSizePct}
                  positionSizeMode={settings.positionSizeMode}
                  positionSizeUsd={settings.positionSizeUsd}
                  compoundProfit={settings.compoundProfit}
                  commissionPct={settings.commissionPct}
                />
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: Paginated High-Speed Trade Log Table */}
      {showHeaderAndTabs && activeTab === 'trades' && (
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {result && result.metrics.totalTrades > result.trades.length
                ? `نمایش ${result.trades.length.toLocaleString('en-US')} معامله آخر از مجموع ${result.metrics.totalTrades.toLocaleString('en-US')} معامله`
                : 'برای پرش مستقیم به نقطه ورود هر معامله روی چارت، روی ردیف آن کلیک کنید.'}
            </p>

            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#111622] border border-slate-200 dark:border-[#1E2636]">
              {(['all', 'long', 'short'] as const).map((dir) => (
                <button
                  key={dir}
                  type="button"
                  disabled={isGuestLocked}
                  onClick={() => setDirectionFilter(dir)}
                  className={`inline-flex items-center gap-1 px-3 py-1 text-xs font-medium rounded-md disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 ${
                    directionFilter === dir
                      ? 'bg-white dark:bg-[#1A2233] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <span>{dir === 'all' ? 'همه' : dir === 'long' ? 'فقط Long' : 'فقط Short'}</span>
                  {isGuestLocked && <VipBadge compact />}
                </button>
              ))}
              {(result?.metrics.liquidationCount ?? 0) > 0 && (
                <button
                  type="button"
                  disabled={isGuestLocked}
                  onClick={() => setDirectionFilter('liquidated')}
                  className={`inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold rounded-md disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 ${
                    directionFilter === 'liquidated'
                      ? 'bg-rose-600 text-white shadow-xs'
                      : 'text-rose-600 dark:text-rose-400 hover:bg-rose-500/10'
                  }`}
                >
                  <span>لیکوییدها ({result?.metrics.liquidationCount})</span>
                </button>
              )}
            </div>
          </div>

          {filteredTrades.length === 0 ? (
            <div className="py-12 text-center rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] text-sm text-slate-500 dark:text-slate-400">
              معامله‌ای با این شرط ثبت نشده است.
            </div>
          ) : (
            <>
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622]">
                <table className="w-full text-xs text-right border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#1E2636] text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-[#0D121D]">
                      <th className="py-2.5 px-3 font-medium">#</th>
                      <th className="py-2.5 px-3 font-medium">جهت</th>
                      <th className="py-2.5 px-3 font-medium">زمان ورود</th>
                      <th className="py-2.5 px-3 font-medium">قیمت ورود</th>
                      <th className="py-2.5 px-3 font-medium">زمان خروج</th>
                      <th className="py-2.5 px-3 font-medium">قیمت خروج</th>
                      <th className="py-2.5 px-3 font-medium">دلیل خروج</th>
                      <th className="py-2.5 px-3 font-medium">سود / زیان</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-[#1E2636]">
                    {pagedTrades.map((t) => (
                      <tr
                        key={t.id}
                        onClick={() => {
                          if (!isGuestLocked && backtestMode === 'chart') {
                            onFocusTrade(t.exitReason === 'لیکویید' ? t.exitTime : t.entryTime);
                          }
                        }}
                        className={`${
                          !isGuestLocked && backtestMode === 'chart' ? 'cursor-pointer' : ''
                        } ${
                          t.alertSkipped
                            ? 'bg-violet-500/[0.05] hover:bg-violet-500/[0.1]'
                            : t.exitReason === 'لیکویید'
                              ? 'bg-rose-500/[0.06] hover:bg-rose-500/[0.12]'
                              : 'hover:bg-slate-50 dark:hover:bg-[#161D2C]'
                        } transition-colors`}
                      >
                        <td className="py-2.5 px-3 font-mono-num text-slate-500">{t.id}</td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              t.direction === 'long'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {t.direction === 'long' ? (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowDownRight className="w-3.5 h-3.5" />
                            )}
                            {t.direction === 'long' ? 'Long' : 'Short'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono-num text-slate-600 dark:text-slate-300" dir="ltr">
                          {formatDateTime(t.entryTime)}
                        </td>
                        <td className="py-2.5 px-3 font-mono-num text-slate-900 dark:text-slate-100" dir="ltr">
                          ${formatAssetPrice(t.entryPrice)}
                        </td>
                        <td className="py-2.5 px-3 font-mono-num text-slate-600 dark:text-slate-300" dir="ltr">
                          {formatDateTime(t.exitTime)}
                        </td>
                        <td className="py-2.5 px-3 font-mono-num text-slate-900 dark:text-slate-100" dir="ltr">
                          ${formatAssetPrice(t.exitPrice)}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="inline-flex flex-wrap items-center gap-1.5">
                            <span
                              className={`font-medium ${
                                t.exitReason === 'لیکویید'
                                  ? 'inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-600 text-white font-semibold'
                                  : t.exitReason === 'استاپ تریل'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : t.exitReason === 'حد ضرر'
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : t.exitReason === 'حد سود'
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {t.exitReason === 'لیکویید'
                                ? `لیکویید (${t.leverage ?? settings.leverage ?? 10}x ${
                                    t.marginMode === 'cross' ? 'کراس' : 'ایزوله'
                                  })`
                                : t.exitReason}
                            </span>
                            {t.alertSkipped && (
                              <span
                                title="آلارم این معامله توسط فیلتر اسکیپ بعد از ترید سودده ارسال نشده است"
                                className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-violet-500/15 text-violet-600 dark:text-violet-300 border border-violet-500/35"
                              >
                                الرت اسکیپ
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono-num font-semibold" dir="ltr">
                          <span
                            title={
                              t.alertSkipped
                                ? 'این معامله اسکیپ شده و در سود/زیان و نمودار رشد سرمایه محاسبه نشده است'
                                : undefined
                            }
                            className={
                              t.alertSkipped
                                ? 'text-slate-400 dark:text-slate-500 line-through'
                                : t.pnl >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                            }
                          >
                            {formatUsd(t.pnl, true)} ({t.pnlPct >= 0 ? '+' : ''}
                            {t.pnlPct.toFixed(2)}%)
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    صفحه {page} از {totalPages} · {filteredTrades.length.toLocaleString('en-US')} ردیف
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isGuestLocked || page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50 dark:hover:bg-[#1A2233] transition-colors"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                      <span>قبلی</span>
                      {isGuestLocked && <VipBadge compact />}
                    </button>
                    <button
                      type="button"
                      disabled={isGuestLocked || page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50 dark:hover:bg-[#1A2233] transition-colors"
                    >
                      <span>بعدی</span>
                      <ChevronLeft className="w-3.5 h-3.5" />
                      {isGuestLocked && <VipBadge compact />}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 4: Classic TradingView Performance Summary (All / Long / Short) */}
      {showHeaderAndTabs && activeTab === 'summary' && (
        <BacktestSummaryTab
          result={result}
          settings={settings}
          activePair={activePair}
          testedCandleCount={testedCandleCount}
          testedTimeframe={testedTimeframe}
          dateSpanLabel={dateSpanLabel}
          backtestMode={backtestMode}
        />
      )}
    </section>
  );
}
