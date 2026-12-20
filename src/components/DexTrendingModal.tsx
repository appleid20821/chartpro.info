import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Calendar,
  Check,
  Flame,
  Pause,
  Play,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type { MarketPair } from '../types/market';
import {
  formatAssetPrice,
  formatCompactUsd,
  formatFeeTierPct,
  formatFeeUsd,
  formatIsoDate,
  formatPoolAgeFa,
  truncateAddress,
} from '../lib/format';

interface DexTrendingResponse {
  network: string;
  days: number;
  updatedAt: number;
  dexCount: number;
  chainCounts?: Record<string, number>;
  pairs: MarketPair[];
}

interface DexTrendingModalProps {
  isOpen: boolean;
  activePair: MarketPair;
  onClose: () => void;
  onSelectPair: (pair: MarketPair) => void;
  onOpenSearch?: () => void;
}

type SortField =
  | 'default'
  | 'priceUsd'
  | 'priceChange24h'
  | 'liquidityUsd'
  | 'volume24hUsd'
  | 'volumeWindowUsd'
  | 'volume5mUsd'
  | 'feeTierPct'
  | 'fees5mUsd'
  | 'feeChange10mPct'
  | 'feeChange30mPct'
  | 'feeChange1hPct'
  | 'pairCreatedAt';

type SortDirection = 'desc' | 'asc';
type TrendScope = 'all' | 'new_in_window';

const AUTO_REFRESH_SECONDS = 60;

const TRENDING_NETWORKS: { id: string; label: string }[] = [
  { id: 'all', label: 'همه شبکه‌ها' },
  { id: 'ethereum', label: 'Ethereum' },
  { id: 'base', label: 'Base (بیس)' },
  { id: 'robinhood', label: 'Robinhood (رابینهود)' },
  { id: 'elysium', label: 'Elysium (الیسیوم)' },
  { id: 'solana', label: 'Solana' },
  { id: 'bsc', label: 'BNB Chain' },
  { id: 'arbitrum', label: 'Arbitrum' },
  { id: 'polygon', label: 'Polygon' },
  { id: 'optimism', label: 'Optimism' },
  { id: 'avalanche', label: 'Avalanche' },
];

const TIMEFRAME_PRESETS: { days: number; label: string }[] = [
  { days: 1, label: 'روز گذشته (1D)' },
  { days: 3, label: '۳ روز گذشته (3D)' },
  { days: 7, label: 'هفته گذشته (7D)' },
  { days: 14, label: '۲ هفته گذشته (14D)' },
  { days: 30, label: 'ماه گذشته (30D)' },
];

function formatWindowLabelFa(days: number): string {
  if (days === 1) return 'روز گذشته (۲۴ ساعت)';
  if (days === 7) return 'هفته گذشته (۷ روز)';
  if (days === 14) return '۲ هفته گذشته (۱۴ روز)';
  if (days === 30) return 'ماه گذشته (۳۰ روز)';
  return `${days} روز گذشته`;
}

function getWindowVolume(pair: MarketPair, days: number): number | null {
  if (days <= 2) {
    return typeof pair.volume24hUsd === 'number' && Number.isFinite(pair.volume24hUsd)
      ? pair.volume24hUsd
      : null;
  }
  if (days <= 14) {
    return typeof pair.volume7dUsd === 'number' && Number.isFinite(pair.volume7dUsd)
      ? pair.volume7dUsd
      : null;
  }
  return typeof pair.volume30dUsd === 'number' && Number.isFinite(pair.volume30dUsd)
    ? pair.volume30dUsd
    : null;
}

function getNumericSortValue(pair: MarketPair, field: SortField, days: number): number | null {
  switch (field) {
    case 'priceUsd':
      return typeof pair.priceUsd === 'number' && Number.isFinite(pair.priceUsd) ? pair.priceUsd : null;
    case 'priceChange24h':
      return typeof pair.priceChange24h === 'number' && Number.isFinite(pair.priceChange24h)
        ? pair.priceChange24h
        : null;
    case 'liquidityUsd':
      return typeof pair.liquidityUsd === 'number' && Number.isFinite(pair.liquidityUsd)
        ? pair.liquidityUsd
        : null;
    case 'volume24hUsd':
      return typeof pair.volume24hUsd === 'number' && Number.isFinite(pair.volume24hUsd)
        ? pair.volume24hUsd
        : null;
    case 'volumeWindowUsd':
      return getWindowVolume(pair, days);
    case 'volume5mUsd':
      return typeof pair.volume5mUsd === 'number' && Number.isFinite(pair.volume5mUsd)
        ? pair.volume5mUsd
        : null;
    case 'feeTierPct':
      return typeof pair.feeTierPct === 'number' && Number.isFinite(pair.feeTierPct)
        ? pair.feeTierPct
        : null;
    case 'fees5mUsd':
      return typeof pair.fees5mUsd === 'number' && Number.isFinite(pair.fees5mUsd)
        ? pair.fees5mUsd
        : null;
    case 'feeChange10mPct':
      return typeof pair.feeChange10mPct === 'number' && Number.isFinite(pair.feeChange10mPct)
        ? pair.feeChange10mPct
        : null;
    case 'feeChange30mPct':
      return typeof pair.feeChange30mPct === 'number' && Number.isFinite(pair.feeChange30mPct)
        ? pair.feeChange30mPct
        : null;
    case 'feeChange1hPct':
      return typeof pair.feeChange1hPct === 'number' && Number.isFinite(pair.feeChange1hPct)
        ? pair.feeChange1hPct
        : null;
    case 'pairCreatedAt':
      return typeof pair.pairCreatedAt === 'number' && pair.pairCreatedAt > 0
        ? pair.pairCreatedAt
        : null;
    default:
      return null;
  }
}

function formatFeeChangePct(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '—';
  if (pct >= 999) return '>+999%';
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
}

function feeChangeColorClass(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) {
    return 'text-slate-400 dark:text-slate-500';
  }
  if (pct > 0) return 'font-semibold text-emerald-600 dark:text-emerald-400';
  if (pct < 0) return 'font-semibold text-rose-600 dark:text-rose-400';
  return 'text-slate-500 dark:text-slate-400';
}

function formatClockTime(ts: number | null): string {
  if (!ts) return '--:--:--';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function DexTrendingModal({
  isOpen,
  activePair,
  onClose,
  onSelectPair,
  onOpenSearch,
}: DexTrendingModalProps) {
  const [selectedNetwork, setSelectedNetwork] = useState<string>('all');
  const [days, setDays] = useState<number>(1);
  const [sliderDays, setSliderDays] = useState<number>(1);
  const [scope, setScope] = useState<TrendScope>('all');
  const [filterText, setFilterText] = useState('');
  const [sortField, setSortField] = useState<SortField>('default');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [results, setResults] = useState<MarketPair[]>([]);
  const [chainCounts, setChainCounts] = useState<Record<string, number>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [visibleCount, setVisibleCount] = useState(150);
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState(true);
  const [secondsLeft, setSecondsLeft] = useState(AUTO_REFRESH_SECONDS);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const sliderTimerRef = useRef<number | null>(null);
  const activeParamsRef = useRef({ network: 'all', days: 1 });

  const fetchTrending = useCallback(
    async (network: string, windowDays: number, options?: { silent?: boolean; fresh?: boolean }) => {
      const silent = Boolean(options?.silent);
      const fresh = Boolean(options?.fresh);

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      activeParamsRef.current = { network, days: windowDays };

      if (silent) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
        setError(null);
      }

      try {
        const params = new URLSearchParams({
          network,
          days: String(windowDays),
        });
        if (fresh) params.set('fresh', '1');

        const res = await fetch(`/api/dex-trending?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errBody.error || `HTTP ${res.status}`);
        }
        const data = (await res.json()) as DexTrendingResponse;
        const list = Array.isArray(data.pairs) ? data.pairs : [];
        setResults(list);
        if (network === 'all' && data.chainCounts) {
          setChainCounts(data.chainCounts);
        }
        setLastUpdatedAt(typeof data.updatedAt === 'number' ? data.updatedAt : Date.now());
        setSecondsLeft(AUTO_REFRESH_SECONDS);
        setError(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!silent) {
          setError(err instanceof Error ? err.message : 'خطا در دریافت لیست دکس ترند');
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    []
  );

  // Lock body scroll & load trending data whenever opened or network/days change
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    void fetchTrending(selectedNetwork, days);
  }, [isOpen, selectedNetwork, days, fetchTrending]);

  // 1-minute silent auto-refresh while open
  useEffect(() => {
    if (!isOpen || !autoRefreshEnabled) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          const { network, days: d } = activeParamsRef.current;
          void fetchTrending(network, d, { silent: true, fresh: true });
          return AUTO_REFRESH_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, autoRefreshEnabled, fetchTrending]);

  // Escape key closes modal
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    setVisibleCount(150);
    if (tableScrollRef.current) {
      tableScrollRef.current.scrollTop = 0;
    }
  }, [selectedNetwork, days, scope, filterText, sortField, sortDir]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (sliderTimerRef.current !== null) {
        window.clearTimeout(sliderTimerRef.current);
      }
    };
  }, []);

  const handleSelectDaysPreset = (nextDays: number) => {
    if (sliderTimerRef.current !== null) {
      window.clearTimeout(sliderTimerRef.current);
      sliderTimerRef.current = null;
    }
    setSliderDays(nextDays);
    setDays(nextDays);
  };

  const handleSliderChange = (nextDays: number) => {
    setSliderDays(nextDays);
    if (sliderTimerRef.current !== null) {
      window.clearTimeout(sliderTimerRef.current);
    }
    sliderTimerRef.current = window.setTimeout(() => {
      setDays(nextDays);
      sliderTimerRef.current = null;
    }, 240);
  };

  const handleHeaderSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  };

  const windowCutoffMs = useMemo(() => {
    const refTs = lastUpdatedAt ?? Date.now();
    return refTs - days * 86_400_000;
  }, [lastUpdatedAt, days]);

  const newInWindowCount = useMemo(
    () => results.filter((p) => typeof p.pairCreatedAt === 'number' && p.pairCreatedAt >= windowCutoffMs).length,
    [results, windowCutoffMs]
  );

  const displayedRows = useMemo(() => {
    let list = results;

    if (scope === 'new_in_window') {
      list = list.filter((p) => typeof p.pairCreatedAt === 'number' && p.pairCreatedAt >= windowCutoffMs);
    }

    const q = filterText.trim().toLowerCase();
    if (q) {
      list = list.filter((p) => {
        const haystack = [
          p.displayPair,
          p.baseSymbol,
          p.quoteSymbol,
          p.baseName ?? '',
          p.dexLabel ?? '',
          p.chainLabel ?? '',
          p.pairAddress ?? '',
          p.baseAddress ?? '',
          p.quoteAddress ?? '',
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      });
    }

    if (sortField === 'default') return list;

    return [...list].sort((a, b) => {
      const va = getNumericSortValue(a, sortField, days);
      const vb = getNumericSortValue(b, sortField, days);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return sortDir === 'desc' ? vb - va : va - vb;
    });
  }, [results, scope, windowCutoffMs, filterText, sortField, sortDir, days]);

  const showWindowVolCol = days > 2;
  const windowVolColLabel = days <= 14 ? 'حجم ۷ روزه' : 'حجم ۳۰ روزه';

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3 h-3 opacity-40 shrink-0" />;
    }
    return sortDir === 'desc' ? (
      <ArrowDown className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
    ) : (
      <ArrowUp className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
    );
  };

  const sortHeaderClass = (field: SortField) =>
    `inline-flex items-center gap-1 font-medium transition-colors whitespace-nowrap select-none cursor-pointer ${
      sortField === field
        ? 'text-blue-600 dark:text-blue-400'
        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
    }`;

  if (!isOpen) return null;

  const activeNetLabel =
    TRENDING_NETWORKS.find((n) => n.id === selectedNetwork)?.label ?? selectedNetwork;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100"
      role="dialog"
      aria-modal="true"
      aria-label="دکس ترند — ارزهای ترند شبکه‌های غیرمتمرکز"
    >
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 bg-white dark:bg-[#111622] border-b border-slate-200 dark:border-[#1E2636] shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 text-sm sm:text-base font-bold text-slate-900 dark:text-white whitespace-nowrap">
            <Flame className="w-4 h-4 text-amber-500" />
            دکس ترند (DEX Trending)
          </span>
          <span aria-hidden="true" className="hidden sm:inline text-slate-300 dark:text-slate-700">
            ·
          </span>
          <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
            جفت‌ارز فعال:{' '}
            <strong dir="ltr" className="font-mono-num text-slate-800 dark:text-slate-200">
              {activePair.displayPair}
            </strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span className="hidden md:inline text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
            آخرین بروزرسانی:{' '}
            <span dir="ltr" className="font-mono-num text-slate-700 dark:text-slate-300">
              {formatClockTime(lastUpdatedAt)}
            </span>
          </span>

          {/* 1-Minute Auto-Refresh Toggle */}
          <button
            type="button"
            onClick={() => {
              setAutoRefreshEnabled((prev) => {
                const next = !prev;
                if (next) setSecondsLeft(AUTO_REFRESH_SECONDS);
                return next;
              });
            }}
            title={autoRefreshEnabled ? 'توقف بروزرسانی خودکار هر ۱ دقیقه' : 'فعال‌سازی بروزرسانی خودکار هر ۱ دقیقه'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              autoRefreshEnabled
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/15'
                : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {autoRefreshEnabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>
              {autoRefreshEnabled ? (
                <>
                  بروزرسانی خودکار{' '}
                  <span dir="ltr" className="font-mono-num">
                    {secondsLeft}s
                  </span>
                </>
              ) : (
                'خودکار متوقف'
              )}
            </span>
          </button>

          {/* Manual Refresh */}
          <button
            type="button"
            onClick={() => void fetchTrending(selectedNetwork, days, { silent: results.length > 0, fresh: true })}
            disabled={isLoading || isRefreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-slate-300 dark:hover:border-slate-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing || isLoading ? 'animate-spin' : ''}`} />
            بروزرسانی
          </button>

          {onOpenSearch && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSearch();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/15 text-blue-700 dark:text-blue-400 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Search className="w-3.5 h-3.5" />
              جستجوی ارز / کانترکت
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-slate-300 dark:hover:border-slate-700 transition-colors whitespace-nowrap shrink-0"
          >
            <X className="w-4 h-4" />
            بستن (Esc)
          </button>
        </div>
      </div>

      {/* Controls: Timeframe (1d–30d), Quick Filter, Scope, Sort & Per-Network Tabs */}
      <div className="px-5 py-3.5 bg-white/80 dark:bg-[#0E1420] border-b border-slate-200 dark:border-[#1E2636] space-y-3 shrink-0">
        {/* Row 1: Timeframe Window Selector (1 Day to 1 Month) + Scope Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
              <Calendar className="w-3.5 h-3.5 text-amber-500" />
              بازه ترند:
            </span>

            {/* Timeframe Presets */}
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-[#1E2636]">
              {TIMEFRAME_PRESETS.map((preset) => (
                <button
                  key={preset.days}
                  type="button"
                  onClick={() => handleSelectDaysPreset(preset.days)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    days === preset.days
                      ? 'bg-amber-500 text-slate-950 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {/* Custom 1–30 Day Slider */}
            <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                بازه دلخواه:
              </span>
              <input
                type="range"
                min={1}
                max={30}
                step={1}
                value={sliderDays}
                onChange={(e) => handleSliderChange(Number(e.target.value))}
                aria-label="تنظیم بازه زمانی ترند از ۱ تا ۳۰ روز"
                className="w-24 sm:w-28 accent-amber-500 cursor-pointer"
              />
              <span className="font-mono-num font-semibold text-amber-600 dark:text-amber-400 whitespace-nowrap min-w-[54px] text-center">
                {sliderDays} روز
              </span>
            </div>
          </div>

          {/* Trend Scope Toggle: All Trending vs Newly Created in Window */}
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-[#1E2636]">
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                scope === 'all'
                  ? 'bg-white dark:bg-[#1A2233] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              همه ترندها ({results.length})
            </button>
            <button
              type="button"
              onClick={() => setScope('new_in_window')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                scope === 'new_in_window'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              استخرهای جدید این بازه ({newInWindowCount})
            </button>
          </div>
        </div>

        {/* Row 2: Local Quick Filter + Same Sort Menu as Search */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="فیلتر سریع در نتایج دکس ترند (نام ارز، صرافی دکس یا آدرس کانترکت)..."
              className="w-full pr-9 pl-8 py-2 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
            />
            {filterText && (
              <button
                type="button"
                onClick={() => setFilterText('')}
                aria-label="پاک کردن فیلتر"
                className="absolute left-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-2 text-slate-500 dark:text-slate-400">
              <span>مرتب‌سازی:</span>
              <select
                value={sortField}
                onChange={(e) => {
                  const next = e.target.value as SortField;
                  setSortField(next);
                  if (next !== 'default') setSortDir('desc');
                }}
                className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:border-blue-500"
              >
                <option value="default">رتبه دکس ترند (پیش‌فرض)</option>
                {showWindowVolCol && <option value="volumeWindowUsd">{windowVolColLabel}</option>}
                <option value="volume24hUsd">حجم ۲۴ ساعته (Volume)</option>
                <option value="volume5mUsd">حجم ۵ دقیقه قبل</option>
                <option value="fees5mUsd">فی ۵ دقیقه قبل</option>
                <option value="feeChange10mPct">تغییر فی ۱۰ دقیقه گذشته</option>
                <option value="feeChange30mPct">تغییر فی ۳۰ دقیقه گذشته</option>
                <option value="feeChange1hPct">تغییر فی ۱ ساعت گذشته</option>
                <option value="feeTierPct">فی تایر (Fee Tier)</option>
                <option value="pairCreatedAt">زمان ساخت استخر</option>
                <option value="liquidityUsd">نقدینگی استخر</option>
                <option value="priceChange24h">تغییر ۲۴ ساعته</option>
                <option value="priceUsd">قیمت</option>
              </select>
            </label>

            {sortField !== 'default' && (
              <button
                type="button"
                onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-400 text-xs font-medium hover:bg-blue-500/15 transition-colors whitespace-nowrap"
              >
                {sortDir === 'desc' ? (
                  <>
                    <ArrowDown className="w-3.5 h-3.5" />
                    {sortField === 'pairCreatedAt' ? 'جدیدترین به قدیمی‌ترین' : 'زیاد به کم'}
                  </>
                ) : (
                  <>
                    <ArrowUp className="w-3.5 h-3.5" />
                    {sortField === 'pairCreatedAt' ? 'قدیمی‌ترین به جدیدترین' : 'کم به زیاد'}
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Row 3: Per-Network Selector Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200/70 dark:border-[#1E2636] text-[11px]">
          <span className="text-slate-500 dark:text-slate-400 ml-1">تفکیک شبکه:</span>
          {TRENDING_NETWORKS.map((net) => {
            const isActive = selectedNetwork === net.id;
            const count = net.id !== 'all' ? chainCounts[net.id] : undefined;
            return (
              <button
                key={net.id}
                type="button"
                onClick={() => setSelectedNetwork(net.id)}
                className={`px-2.5 py-1 rounded-md border transition-colors whitespace-nowrap ${
                  isActive
                    ? 'border-blue-500/60 bg-blue-600 text-white font-medium'
                    : 'border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#111622] text-slate-600 dark:text-slate-300 hover:border-blue-500/50 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {net.label}
                {selectedNetwork === 'all' && count !== undefined && count > 0 ? ` (${count})` : ''}
              </button>
            );
          })}
        </div>
      </div>

      {/* Status Caption Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2 text-[11px] text-slate-500 dark:text-slate-400 bg-white dark:bg-[#111622] border-b border-slate-200 dark:border-[#1E2636] shrink-0">
        <span>
          نمایش{' '}
          <strong dir="ltr" className="font-mono-num text-slate-800 dark:text-slate-200">
            {displayedRows.length}
          </strong>{' '}
          استخر ترند در شبکه <strong className="text-slate-800 dark:text-slate-200">{activeNetLabel}</strong> · بازه{' '}
          <strong className="text-amber-600 dark:text-amber-400">{formatWindowLabelFa(days)}</strong>
        </span>
        <span>
          روی عنوان هر ستون کلیک کنید تا مرتب شود · روی هر ردیف کلیک کنید تا چارت و آدرس کانترکت‌ها باز شود
        </span>
      </div>

      {/* High-Density Screener Table */}
      <div
        ref={tableScrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (visibleCount < displayedRows.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 400) {
            setVisibleCount((prev) => Math.min(displayedRows.length, prev + 150));
          }
        }}
        className="flex-1 overflow-auto bg-white dark:bg-[#0D121D]"
      >
        {isLoading ? (
          <div className="divide-y divide-slate-200/70 dark:divide-[#1E2636]">
            {Array.from({ length: 12 }, (_, i) => (
              <div key={i} className="grid grid-cols-12 gap-4 items-center px-5 py-3.5 animate-pulse">
                <div className="col-span-4 space-y-1.5">
                  <div className="h-3.5 w-40 rounded bg-slate-200 dark:bg-[#1E2636]" />
                  <div className="h-2.5 w-60 rounded bg-slate-100 dark:bg-[#161D2C]" />
                </div>
                <div className="col-span-2 h-3.5 w-20 rounded bg-slate-200 dark:bg-[#1E2636]" />
                <div className="col-span-2 h-3.5 w-20 rounded bg-slate-200 dark:bg-[#1E2636]" />
                <div className="col-span-2 h-3.5 w-20 rounded bg-slate-200 dark:bg-[#1E2636]" />
                <div className="col-span-2 h-3.5 w-24 rounded bg-slate-200 dark:bg-[#1E2636]" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="py-20 px-6 text-center space-y-3">
            <p className="text-sm font-medium text-rose-600 dark:text-rose-400">
              خطا در دریافت لیست دکس ترند
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{error}</p>
            <button
              type="button"
              onClick={() => void fetchTrending(selectedNetwork, days, { fresh: true })}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              تلاش مجدد
            </button>
          </div>
        ) : displayedRows.length === 0 ? (
          <div className="py-20 px-6 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              استخری با این فیلتر پیدا نشد
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              فیلتر جستجو یا حالت «استخرهای جدید این بازه» را تغییر دهید یا بازه زمانی بیشتری انتخاب کنید.
            </p>
          </div>
        ) : (
          <table className="w-full text-xs text-right border-collapse min-w-[1320px]">
            <thead className="sticky top-0 z-10 bg-slate-100/95 dark:bg-[#111622]/95 backdrop-blur-xs border-b border-slate-200 dark:border-[#1E2636]">
              <tr>
                <th className="py-3 px-3 text-center font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap w-10">
                  #
                </th>
                <th className="py-3 px-4 font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap">
                  جفت‌ارز / استخر
                </th>
                <th className="py-3 px-3 text-left whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleHeaderSort('priceUsd')}
                    className={sortHeaderClass('priceUsd')}
                  >
                    قیمت
                    {renderSortIcon('priceUsd')}
                  </button>
                </th>
                <th className="py-3 px-3 text-left whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleHeaderSort('priceChange24h')}
                    className={sortHeaderClass('priceChange24h')}
                  >
                    تغییر ۲۴س
                    {renderSortIcon('priceChange24h')}
                  </button>
                </th>
                <th className="py-3 px-3 text-left whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleHeaderSort('volume24hUsd')}
                    className={sortHeaderClass('volume24hUsd')}
                  >
                    حجم ۲۴س
                    {renderSortIcon('volume24hUsd')}
                  </button>
                </th>
                {showWindowVolCol && (
                  <th className="py-3 px-3 text-left whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleHeaderSort('volumeWindowUsd')}
                      className={sortHeaderClass('volumeWindowUsd')}
                    >
                      {windowVolColLabel}
                      {renderSortIcon('volumeWindowUsd')}
                    </button>
                  </th>
                )}
                <th className="py-3 px-3 text-left whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleHeaderSort('liquidityUsd')}
                    className={sortHeaderClass('liquidityUsd')}
                  >
                    نقدینگی
                    {renderSortIcon('liquidityUsd')}
                  </button>
                </th>
                <th className="py-3 px-3 text-left whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleHeaderSort('volume5mUsd')}
                    className={sortHeaderClass('volume5mUsd')}
                  >
                    حجم ۵دقیقه
                    {renderSortIcon('volume5mUsd')}
                  </button>
                </th>
                <th className="py-3 px-3 text-left whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleHeaderSort('feeTierPct')}
                    className={sortHeaderClass('feeTierPct')}
                  >
                    فی تایر
                    {renderSortIcon('feeTierPct')}
                  </button>
                </th>
                <th className="py-3 px-3 text-left whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleHeaderSort('fees5mUsd')}
                    className={sortHeaderClass('fees5mUsd')}
                  >
                    فی ۵ دقیقه
                    {renderSortIcon('fees5mUsd')}
                  </button>
                </th>
                <th className="py-3 px-3 text-left whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleHeaderSort('feeChange10mPct')}
                    className={sortHeaderClass('feeChange10mPct')}
                    title="درصد تغییر نرخ فی استخر نسبت به ۱۰ دقیقه قبل"
                  >
                    تغییر فی ۱۰دقیقه
                    {renderSortIcon('feeChange10mPct')}
                  </button>
                </th>
                <th className="py-3 px-3 text-left whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleHeaderSort('feeChange30mPct')}
                    className={sortHeaderClass('feeChange30mPct')}
                    title="درصد تغییر فی ۳۰ دقیقه اخیر نسبت به ۳۰ دقیقه قبل‌تر"
                  >
                    تغییر فی ۳۰دقیقه
                    {renderSortIcon('feeChange30mPct')}
                  </button>
                </th>
                <th className="py-3 px-3 text-left whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleHeaderSort('feeChange1hPct')}
                    className={sortHeaderClass('feeChange1hPct')}
                    title="درصد تغییر فی ۱ ساعت اخیر نسبت به میانگین ساعتی ۵ ساعت قبل‌تر"
                  >
                    تغییر فی ۱ساعت
                    {renderSortIcon('feeChange1hPct')}
                  </button>
                </th>
                <th className="py-3 px-3 text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleHeaderSort('pairCreatedAt')}
                    className={sortHeaderClass('pairCreatedAt')}
                  >
                    ساخت استخر
                    {renderSortIcon('pairCreatedAt')}
                  </button>
                </th>
                <th className="py-3 px-4 text-left font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap">
                  انتخاب
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-[#1E2636]">
              {displayedRows.slice(0, visibleCount).map((pair, idx) => {
                const isSelected = pair.id === activePair.id;
                const isFreshInWindow =
                  typeof pair.pairCreatedAt === 'number' && pair.pairCreatedAt >= windowCutoffMs;
                const venueLabel = `${pair.dexLabel ?? 'DEX'} · ${pair.chainLabel ?? pair.chainId ?? ''}`;
                const windowVol = getWindowVolume(pair, days);

                return (
                  <tr
                    key={pair.id}
                    onClick={() => {
                      onSelectPair(pair);
                      onClose();
                    }}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-blue-500/8 dark:bg-blue-500/12'
                        : 'hover:bg-slate-50 dark:hover:bg-[#141B29]'
                    }`}
                  >
                    {/* Trend Rank */}
                    <td className="py-3 px-3 text-center font-mono-num text-[11px] text-slate-400 dark:text-slate-500 whitespace-nowrap">
                      {idx + 1}
                    </td>

                    {/* Pair / Pool Metadata */}
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          dir="ltr"
                          className="text-sm font-semibold font-mono-num text-slate-900 dark:text-white whitespace-nowrap"
                        >
                          {pair.displayPair}
                        </span>
                        {pair.baseName && pair.baseName.toLowerCase() !== pair.baseSymbol.toLowerCase() && (
                          <>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                              ·
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[150px]">
                              {pair.baseName}
                            </span>
                          </>
                        )}
                        {isFreshInWindow && (
                          <span className="text-[10px] font-medium text-amber-600 dark:text-amber-400">
                            جدید
                          </span>
                        )}
                        {isSelected && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                            <Check className="w-3.5 h-3.5" />
                            فعال
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        <span className="text-amber-600 dark:text-amber-400 font-medium">DEX</span>
                        <span aria-hidden="true">·</span>
                        <span>{venueLabel}</span>
                        {pair.pairAddress && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span dir="ltr" className="font-mono-num text-slate-400 dark:text-slate-500">
                              {truncateAddress(pair.pairAddress)}
                            </span>
                          </>
                        )}
                      </div>
                    </td>

                    {/* Price */}
                    <td
                      className="py-3 px-3 text-left font-mono-num font-semibold text-slate-900 dark:text-white whitespace-nowrap"
                      dir="ltr"
                    >
                      {pair.priceUsd !== undefined ? `$${formatAssetPrice(pair.priceUsd)}` : '—'}
                    </td>

                    {/* 24h Change (+ 5m sub-change) */}
                    <td className="py-3 px-3 text-left font-mono-num whitespace-nowrap" dir="ltr">
                      {pair.priceChange24h !== undefined ? (
                        <div
                          className={`font-medium ${
                            pair.priceChange24h >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {pair.priceChange24h >= 0 ? '+' : ''}
                          {pair.priceChange24h.toFixed(2)}%
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                      {pair.priceChange5m !== undefined && (
                        <div
                          className={`text-[10px] ${
                            pair.priceChange5m >= 0
                              ? 'text-emerald-600/80 dark:text-emerald-400/80'
                              : 'text-rose-600/80 dark:text-rose-400/80'
                          }`}
                        >
                          5m: {pair.priceChange5m >= 0 ? '+' : ''}
                          {pair.priceChange5m.toFixed(2)}%
                        </div>
                      )}
                    </td>

                    {/* 24h Volume */}
                    <td
                      className="py-3 px-3 text-left font-mono-num text-slate-800 dark:text-slate-200 whitespace-nowrap"
                      dir="ltr"
                    >
                      {formatCompactUsd(pair.volume24hUsd ?? 0)}
                    </td>

                    {/* 7d / 30d Window Volume */}
                    {showWindowVolCol && (
                      <td
                        className="py-3 px-3 text-left font-mono-num font-medium text-amber-700 dark:text-amber-300 whitespace-nowrap"
                        dir="ltr"
                      >
                        {windowVol !== null ? formatCompactUsd(windowVol) : '—'}
                      </td>
                    )}

                    {/* Liquidity */}
                    <td
                      className="py-3 px-3 text-left font-mono-num text-slate-700 dark:text-slate-300 whitespace-nowrap"
                      dir="ltr"
                    >
                      {formatCompactUsd(pair.liquidityUsd ?? 0)}
                    </td>

                    {/* 5m Volume + 5m Txns */}
                    <td className="py-3 px-3 text-left font-mono-num whitespace-nowrap" dir="ltr">
                      <div
                        className={
                          pair.volume5mUsd !== undefined
                            ? 'text-slate-900 dark:text-slate-100'
                            : 'text-slate-400 dark:text-slate-500'
                        }
                      >
                        {pair.volume5mUsd !== undefined ? formatFeeUsd(pair.volume5mUsd) : '—'}
                      </div>
                      {pair.txns5m !== undefined && (
                        <div className="text-[10px] text-slate-400 dark:text-slate-500">
                          {pair.txns5m} txns
                        </div>
                      )}
                    </td>

                    {/* Fee Tier */}
                    <td className="py-3 px-3 text-left font-mono-num whitespace-nowrap" dir="ltr">
                      <span
                        className={
                          pair.feeTierPct !== null && pair.feeTierPct !== undefined
                            ? 'font-semibold text-slate-900 dark:text-slate-100'
                            : 'text-slate-400 dark:text-slate-500'
                        }
                      >
                        {formatFeeTierPct(pair.feeTierPct)}
                      </span>
                    </td>

                    {/* 5m Fees Generated */}
                    <td className="py-3 px-3 text-left font-mono-num whitespace-nowrap" dir="ltr">
                      <div
                        className={
                          pair.fees5mUsd && pair.fees5mUsd > 0
                            ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {formatFeeUsd(pair.fees5mUsd)}
                      </div>
                      {pair.fees24hUsd !== null && pair.fees24hUsd !== undefined && (
                        <div className="text-[10px] text-slate-400 dark:text-slate-500">
                          24h: {formatFeeUsd(pair.fees24hUsd)}
                        </div>
                      )}
                    </td>

                    {/* 10m Fee Change */}
                    <td className="py-3 px-3 text-left font-mono-num whitespace-nowrap" dir="ltr">
                      <span className={feeChangeColorClass(pair.feeChange10mPct)}>
                        {formatFeeChangePct(pair.feeChange10mPct)}
                      </span>
                    </td>

                    {/* 30m Fee Change */}
                    <td className="py-3 px-3 text-left font-mono-num whitespace-nowrap" dir="ltr">
                      <div className={feeChangeColorClass(pair.feeChange30mPct)}>
                        {formatFeeChangePct(pair.feeChange30mPct)}
                      </div>
                      {pair.fees30mUsd !== null && pair.fees30mUsd !== undefined && (
                        <div className="text-[10px] text-slate-400 dark:text-slate-500">
                          30m: {formatFeeUsd(pair.fees30mUsd)}
                        </div>
                      )}
                    </td>

                    {/* 1h Fee Change */}
                    <td className="py-3 px-3 text-left font-mono-num whitespace-nowrap" dir="ltr">
                      <div className={feeChangeColorClass(pair.feeChange1hPct)}>
                        {formatFeeChangePct(pair.feeChange1hPct)}
                      </div>
                      {pair.fees1hUsd !== null && pair.fees1hUsd !== undefined && (
                        <div className="text-[10px] text-slate-400 dark:text-slate-500">
                          1h: {formatFeeUsd(pair.fees1hUsd)}
                        </div>
                      )}
                    </td>

                    {/* Pool Created Age + Date */}
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div className="text-slate-800 dark:text-slate-200 font-medium">
                        {formatPoolAgeFa(pair.pairCreatedAt)}
                      </div>
                      {pair.pairCreatedAt && (
                        <div
                          dir="ltr"
                          className="text-[10px] font-mono-num text-slate-400 dark:text-slate-500 text-right"
                        >
                          {formatIsoDate(pair.pairCreatedAt)}
                        </div>
                      )}
                    </td>

                    {/* Select Action */}
                    <td className="py-3 px-4 text-left whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400">
                        چارت
                        <ArrowLeft className="w-3.5 h-3.5" />
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {/* Progressive Render Notice */}
        {!isLoading && !error && visibleCount < displayedRows.length && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 bg-slate-50/80 dark:bg-[#111622]/80 border-t border-slate-200 dark:border-[#1E2636]">
            <span className="text-xs text-slate-600 dark:text-slate-400">
              نمایش{' '}
              <strong dir="ltr" className="font-mono-num text-slate-900 dark:text-white">
                {visibleCount}
              </strong>{' '}
              از{' '}
              <strong dir="ltr" className="font-mono-num text-slate-900 dark:text-white">
                {displayedRows.length}
              </strong>{' '}
              مورد (با اسکرول به‌صورت خودکار ادامه باز می‌شود)
            </span>
            <button
              type="button"
              onClick={() => setVisibleCount((prev) => Math.min(displayedRows.length, prev + 150))}
              className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-blue-500/50 transition-colors"
            >
              نمایش بیشتر
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
