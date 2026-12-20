import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Pause,
  Pin,
  PinOff,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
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

interface SearchPagination {
  hasMore: boolean;
  nextCursor: string | null;
  network: string;
  tokenAddress?: string;
}

interface SearchResponse {
  query: string;
  normalizedQuery?: string;
  isContractQuery: boolean;
  cexCount: number;
  mexcFuturesCount?: number;
  tabdealFuturesCount?: number;
  hyperliquidFuturesCount?: number;
  dexCount: number;
  forexCount?: number;
  updatedAt?: number;
  pagination?: SearchPagination | null;
  pairs: MarketPair[];
}

interface LoadMoreResponse {
  dexCount: number;
  updatedAt?: number;
  pagination?: SearchPagination | null;
  pairs: MarketPair[];
}

interface SymbolSearchModalProps {
  isOpen: boolean;
  activePair: MarketPair;
  onClose: () => void;
  onSelectPair: (pair: MarketPair) => void;
  dexOnly?: boolean;
}

type MarketFilter =
  | 'all'
  | 'hyperliquid_futures'
  | 'mexc_futures'
  | 'tabdeal_futures'
  | 'dex'
  | 'cex'
  | 'forex';
type ExchangeFilter = 'all' | 'hyperliquid' | 'mexc' | 'tabdeal' | 'binance' | 'dex' | 'forex';
type SortField =
  | 'default'
  | 'priceUsd'
  | 'priceChange24h'
  | 'liquidityUsd'
  | 'volume24hUsd'
  | 'volume5mUsd'
  | 'feeTierPct'
  | 'fees5mUsd'
  | 'feeChange10mPct'
  | 'feeChange30mPct'
  | 'feeChange1hPct'
  | 'pairCreatedAt';
type SortDirection = 'desc' | 'asc';

const AUTO_REFRESH_SECONDS = 60;

const SORT_LABELS: Record<SortField, string> = {
  default: 'پیش‌فرض (محبوبیت و نقدینگی)',
  priceUsd: 'قیمت',
  priceChange24h: 'تغییر ۲۴ ساعته',
  liquidityUsd: 'نقدینگی استخر',
  volume24hUsd: 'حجم ۲۴ ساعته (Volume)',
  volume5mUsd: 'حجم ۵ دقیقه قبل',
  feeTierPct: 'فی تایر (Fee Tier)',
  fees5mUsd: 'فی ۵ دقیقه قبل',
  feeChange10mPct: 'تغییر فی ۱۰ دقیقه گذشته',
  feeChange30mPct: 'تغییر فی ۳۰ دقیقه گذشته',
  feeChange1hPct: 'تغییر فی ۱ ساعت گذشته',
  pairCreatedAt: 'زمان ساخت استخر',
};

const NETWORK_SHORTCUTS: { id: string; label: string; query: string }[] = [
  { id: 'ethereum', label: 'Ethereum', query: 'ethereum' },
  { id: 'solana', label: 'Solana', query: 'solana' },
  { id: 'base', label: 'Base', query: 'base' },
  { id: 'bsc', label: 'BNB Chain', query: 'bsc' },
  { id: 'arbitrum', label: 'Arbitrum', query: 'arbitrum' },
  { id: 'polygon', label: 'Polygon', query: 'polygon' },
  { id: 'optimism', label: 'Optimism', query: 'optimism' },
  { id: 'avalanche', label: 'Avalanche', query: 'avalanche' },
  { id: 'sui', label: 'Sui', query: 'sui' },
  { id: 'ton', label: 'TON', query: 'ton' },
  { id: 'sonic', label: 'Sonic', query: 'sonic' },
  { id: 'linea', label: 'Linea', query: 'linea' },
  { id: 'zksync', label: 'zkSync', query: 'zksync' },
  { id: 'mantle', label: 'Mantle', query: 'mantle' },
  { id: 'berachain', label: 'Berachain', query: 'berachain' },
  { id: 'hyperevm', label: 'HyperEVM', query: 'hyperevm' },
  { id: 'tron', label: 'Tron', query: 'tron' },
  { id: 'aptos', label: 'Aptos', query: 'aptos' },
  { id: 'cronos', label: 'Cronos', query: 'cronos' },
  { id: 'fantom', label: 'Fantom', query: 'fantom' },
  { id: 'scroll', label: 'Scroll', query: 'scroll' },
  { id: 'sei', label: 'Sei', query: 'sei' },
  { id: 'celo', label: 'Celo', query: 'celo' },
  { id: 'robinhood', label: 'Robinhood', query: 'robinhood' },
  { id: 'elysium', label: 'Elysium', query: 'elysium' },
];

const QUICK_EXAMPLES: { label: string; query: string }[] = [
  { label: 'XAU/USD (طلا)', query: 'XAUUSD' },
  { label: 'EUR/USD', query: 'EURUSD' },
  { label: 'GBP/USD', query: 'GBPUSD' },
  { label: 'ETH (اتریوم)', query: 'ETH' },
  { label: 'SOL (سولانا)', query: 'SOL' },
  { label: 'PEPE', query: 'PEPE' },
];

const DEX_QUICK_EXAMPLES: { label: string; query: string }[] = [
  { label: 'WETH / ETH', query: 'ETH' },
  { label: 'SOL (سولانا)', query: 'SOL' },
  { label: 'PEPE', query: 'PEPE' },
  { label: 'AERO (Base)', query: 'AERO' },
  { label: 'VIRTUAL', query: 'VIRTUAL' },
  { label: 'CAKE (BNB)', query: 'CAKE' },
];

function getNumericSortValue(pair: MarketPair, field: SortField): number | null {
  switch (field) {
    case 'priceUsd':
      return typeof pair.priceUsd === 'number' && Number.isFinite(pair.priceUsd) ? pair.priceUsd : null;
    case 'priceChange24h':
      return typeof pair.priceChange24h === 'number' && Number.isFinite(pair.priceChange24h)
        ? pair.priceChange24h
        : null;
    case 'liquidityUsd':
      return pair.marketType === 'dex' && typeof pair.liquidityUsd === 'number' && Number.isFinite(pair.liquidityUsd)
        ? pair.liquidityUsd
        : null;
    case 'volume24hUsd':
      return typeof pair.volume24hUsd === 'number' && Number.isFinite(pair.volume24hUsd)
        ? pair.volume24hUsd
        : null;
    case 'volume5mUsd':
      return pair.marketType === 'dex' && typeof pair.volume5mUsd === 'number' && Number.isFinite(pair.volume5mUsd)
        ? pair.volume5mUsd
        : null;
    case 'feeTierPct':
      return pair.marketType === 'dex' && typeof pair.feeTierPct === 'number' && Number.isFinite(pair.feeTierPct)
        ? pair.feeTierPct
        : null;
    case 'fees5mUsd':
      return pair.marketType === 'dex' && typeof pair.fees5mUsd === 'number' && Number.isFinite(pair.fees5mUsd)
        ? pair.fees5mUsd
        : null;
    case 'feeChange10mPct':
      return pair.marketType === 'dex' &&
        typeof pair.feeChange10mPct === 'number' &&
        Number.isFinite(pair.feeChange10mPct)
        ? pair.feeChange10mPct
        : null;
    case 'feeChange30mPct':
      return pair.marketType === 'dex' &&
        typeof pair.feeChange30mPct === 'number' &&
        Number.isFinite(pair.feeChange30mPct)
        ? pair.feeChange30mPct
        : null;
    case 'feeChange1hPct':
      return pair.marketType === 'dex' &&
        typeof pair.feeChange1hPct === 'number' &&
        Number.isFinite(pair.feeChange1hPct)
        ? pair.feeChange1hPct
        : null;
    case 'pairCreatedAt':
      return pair.marketType === 'dex' && typeof pair.pairCreatedAt === 'number' && pair.pairCreatedAt > 0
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

export function SymbolSearchModal({
  isOpen,
  activePair,
  onClose,
  onSelectPair,
  dexOnly = false,
}: SymbolSearchModalProps) {
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [filter, setFilter] = useState<MarketFilter>(dexOnly ? 'dex' : 'all');
  const [exchangeFilter, setExchangeFilter] = useState<ExchangeFilter>(dexOnly ? 'dex' : 'all');
  const [dexProtocolFilter, setDexProtocolFilter] = useState<string>('all');
  const [chainFilter, setChainFilter] = useState<string>('all');
  const [sortField, setSortField] = useState<SortField>('default');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [results, setResults] = useState<MarketPair[]>([]);
  const [isContractQuery, setIsContractQuery] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [pagination, setPagination] = useState<SearchPagination | null>(null);
  const [visibleCount, setVisibleCount] = useState(200);
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState(true);
  const [secondsLeft, setSecondsLeft] = useState(AUTO_REFRESH_SECONDS);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerPinned, setDrawerPinned] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const closeDrawerTimerRef = useRef<number | null>(null);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const submittedQueryRef = useRef('');

  const clearDrawerTimer = useCallback(() => {
    if (closeDrawerTimerRef.current !== null) {
      window.clearTimeout(closeDrawerTimerRef.current);
      closeDrawerTimerRef.current = null;
    }
  }, []);

  const openDrawer = useCallback(() => {
    clearDrawerTimer();
    setDrawerOpen(true);
  }, [clearDrawerTimer]);

  const scheduleDrawerCollapse = useCallback(
    (delayMs = 260) => {
      clearDrawerTimer();
      if (drawerPinned) return;
      closeDrawerTimerRef.current = window.setTimeout(() => {
        const activeEl = document.activeElement;
        if (
          activeEl &&
          drawerRef.current?.contains(activeEl) &&
          (activeEl.tagName === 'INPUT' || activeEl.tagName === 'SELECT')
        ) {
          return;
        }
        setDrawerOpen(false);
      }, delayMs);
    },
    [clearDrawerTimer, drawerPinned]
  );

  const runSearch = useCallback(
    async (q: string, options?: { silent?: boolean; fresh?: boolean }) => {
      const silent = Boolean(options?.silent);
      const fresh = Boolean(options?.fresh);

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const trimmed = q.trim();
      submittedQueryRef.current = trimmed;
      setSubmittedQuery(trimmed);

      if (silent) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
        setError(null);
        setChainFilter('all');
        setDexProtocolFilter('all');
        setPagination(null);
      }

      try {
        const params = new URLSearchParams({ q: trimmed });
        if (fresh) params.set('fresh', '1');
        if (dexOnly) params.set('dexOnly', '1');
        const res = await fetch(`/api/search?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errBody.error || `HTTP ${res.status}`);
        }
        const data = (await res.json()) as SearchResponse;
        const rawList = Array.isArray(data.pairs) ? data.pairs : [];
        const list = dexOnly
          ? rawList.filter((p) => p.marketType === 'dex' && Boolean(p.chainId) && Boolean(p.pairAddress))
          : rawList;

        if (silent) {
          // Update refreshed rows in-place while preserving extra paginated pools loaded by the user
          setResults((prev) => {
            if (prev.length <= list.length) return list;
            const freshById = new Map<string, MarketPair>();
            for (const item of list) freshById.set(item.id.toLowerCase(), item);
            const merged = [...list];
            for (const oldItem of prev) {
              if (!freshById.has(oldItem.id.toLowerCase())) {
                merged.push(oldItem);
              }
            }
            return merged;
          });
        } else {
          setResults(list);
          setPagination(data.pagination ?? null);
        }

        setIsContractQuery(Boolean(data.isContractQuery));
        setLastUpdatedAt(typeof data.updatedAt === 'number' ? data.updatedAt : Date.now());
        setSecondsLeft(AUTO_REFRESH_SECONDS);
        setError(null);

        if (!silent) {
          if (dexOnly) {
            setFilter('dex');
            setExchangeFilter('dex');
          } else {
            const forexCnt = data.forexCount ?? list.filter((p) => p.marketType === 'forex').length;
            const mexcFutCnt =
              data.mexcFuturesCount ?? list.filter((p) => p.marketType === 'mexc_futures').length;
            const tabdealFutCnt =
              data.tabdealFuturesCount ?? list.filter((p) => p.marketType === 'tabdeal_futures').length;
            const hlFutCnt =
              data.hyperliquidFuturesCount ?? list.filter((p) => p.marketType === 'hyperliquid_futures').length;
            const futuresCnt = mexcFutCnt + tabdealFutCnt + hlFutCnt;
            const isHyperliquidQuery = /(hyperliquid|هایپرلیکویید|هایپر\s*لیکویید|^hl$|^هایپر$)/i.test(trimmed);
            const isTabdealQuery = /(تبدیل|tabdeal)/i.test(trimmed);
            const isFuturesQuery = /(\.p$|perp|futures?|فیوچرز|فیوچر)/i.test(trimmed);
            if ((data.isContractQuery || (data.cexCount === 0 && forexCnt === 0 && futuresCnt === 0)) && data.dexCount > 0) {
              setFilter('dex');
              setExchangeFilter('dex');
            } else if (trimmed && isHyperliquidQuery && hlFutCnt > 0) {
              setFilter('hyperliquid_futures');
              setExchangeFilter('hyperliquid');
            } else if (trimmed && isTabdealQuery && tabdealFutCnt > 0) {
              setFilter('tabdeal_futures');
              setExchangeFilter('tabdeal');
            } else if (trimmed && isFuturesQuery && mexcFutCnt > 0) {
              setFilter('mexc_futures');
              setExchangeFilter('mexc');
            } else if (trimmed && hlFutCnt > 0 && mexcFutCnt === 0 && tabdealFutCnt === 0 && data.cexCount === 0 && data.dexCount === 0 && forexCnt === 0) {
              setFilter('hyperliquid_futures');
              setExchangeFilter('hyperliquid');
            } else if (trimmed && tabdealFutCnt > 0 && mexcFutCnt === 0 && hlFutCnt === 0 && data.cexCount === 0 && data.dexCount === 0 && forexCnt === 0) {
              setFilter('tabdeal_futures');
              setExchangeFilter('tabdeal');
            } else if (trimmed && mexcFutCnt > 0 && tabdealFutCnt === 0 && hlFutCnt === 0 && data.cexCount === 0 && data.dexCount === 0 && forexCnt === 0) {
              setFilter('mexc_futures');
              setExchangeFilter('mexc');
            } else if (trimmed && forexCnt > 0 && data.cexCount === 0 && data.dexCount === 0 && futuresCnt === 0) {
              setFilter('forex');
              setExchangeFilter('forex');
            } else if (trimmed) {
              setFilter('all');
              setExchangeFilter('all');
            }
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        // Preserve existing rows during background auto-refresh failures
        if (!silent) {
          setError(err instanceof Error ? err.message : 'خطا در دریافت لیست جفت‌ارزها');
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [dexOnly]
  );

  const handleLoadMore = useCallback(async () => {
    if (!pagination?.hasMore || !pagination.nextCursor || isLoadingMore) return;
    setIsLoadingMore(true);
    try {
      const params = new URLSearchParams({
        network: pagination.network,
        cursor: pagination.nextCursor,
      });
      if (pagination.tokenAddress) {
        params.set('tokenAddress', pagination.tokenAddress);
      }
      const res = await fetch(`/api/search/more?${params.toString()}`);
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as LoadMoreResponse;
      const rawIncoming = Array.isArray(data.pairs) ? data.pairs : [];
      const incoming = dexOnly
        ? rawIncoming.filter((p) => p.marketType === 'dex' && Boolean(p.chainId) && Boolean(p.pairAddress))
        : rawIncoming;
      if (incoming.length > 0) {
        setResults((prev) => {
          const seen = new Set(prev.map((p) => p.id.toLowerCase()));
          const additions = incoming.filter((p) => !seen.has(p.id.toLowerCase()));
          return additions.length > 0 ? [...prev, ...additions] : prev;
        });
      }
      setPagination(data.pagination ?? null);
      if (typeof data.updatedAt === 'number') {
        setLastUpdatedAt(data.updatedAt);
      }
    } catch {
      // keep currently loaded rows intact
    } finally {
      setIsLoadingMore(false);
    }
  }, [pagination, isLoadingMore, dexOnly]);

  // Load initial data & lock background scroll when full-screen screener opens
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    setSecondsLeft(AUTO_REFRESH_SECONDS);
    setDrawerOpen(false);
    void runSearch(query);

    return () => {
      clearDrawerTimer();
      document.body.style.overflow = prevOverflow;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // 1-minute silent auto-refresh countdown while the full-screen screener is open
  useEffect(() => {
    if (!isOpen || !autoRefreshEnabled) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          void runSearch(submittedQueryRef.current, { silent: true, fresh: true });
          return AUTO_REFRESH_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, autoRefreshEnabled, runSearch]);

  // Keyboard shortcuts: Escape closes modal; "/" or Ctrl+K slides open right drawer & focuses search
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if ((e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA') || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        openDrawer();
        window.setTimeout(() => {
          inputRef.current?.focus();
          inputRef.current?.select();
        }, 50);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose, openDrawer]);

  // Reset progressive render window & scroll to top when user changes filter/exchange/protocol/chain/sort/search
  useEffect(() => {
    setVisibleCount(200);
    if (tableScrollRef.current) {
      tableScrollRef.current.scrollTop = 0;
    }
  }, [submittedQuery, query, filter, exchangeFilter, dexProtocolFilter, chainFilter, sortField, sortDir]);

  useEffect(() => {
    return () => {
      clearDrawerTimer();
      abortRef.current?.abort();
    };
  }, [clearDrawerTimer]);

  // Instant local filtering on the loaded full catalog while typing (Enter/Submit triggers deep server/DEX search)
  const searchMatchedResults = useMemo(() => {
    const baseList = dexOnly
      ? results.filter((p) => p.marketType === 'dex' && Boolean(p.chainId) && Boolean(p.pairAddress))
      : results;
    const liveQ = query.trim();
    if (!liveQ || liveQ === submittedQuery.trim()) return baseList;
    const lower = liveQ.toLowerCase();
    const compact = liveQ.toUpperCase().replace(/\.P$/i, '').replace(/[^A-Z0-9]/g, '');
    if (!compact && lower.length < 2) return baseList;
    return baseList.filter((p) => {
      const symCompact = (p.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const base = (p.baseSymbol || '').toUpperCase();
      const quote = (p.quoteSymbol || '').toUpperCase();
      const disp = (p.displayPair || '').toLowerCase();
      const name = (p.baseName || '').toLowerCase();
      const addr = (p.pairAddress || '').toLowerCase();
      const baseAddr = (p.baseAddress || '').toLowerCase();
      const chain = (p.chainLabel || p.chainId || '').toLowerCase();
      const dex = (p.dexLabel || p.dexId || '').toLowerCase();
      if (compact) {
        if (base === compact || symCompact === compact || base.startsWith(compact) || symCompact.includes(compact)) {
          return true;
        }
        if (quote === compact) return true;
      }
      return (
        disp.includes(lower) ||
        (name && name.includes(lower)) ||
        (addr && addr.includes(lower)) ||
        (baseAddr && baseAddr.includes(lower)) ||
        (chain && chain.includes(lower)) ||
        (dex && dex.includes(lower))
      );
    });
  }, [results, query, submittedQuery, dexOnly]);

  // Exchange counts (computed on searchMatchedResults)
  const exchangeCounts = useMemo(() => {
    let hyperliquid = 0;
    let mexc = 0;
    let tabdeal = 0;
    let binance = 0;
    let dex = 0;
    let forex = 0;
    for (const p of searchMatchedResults) {
      if (p.marketType === 'hyperliquid_futures') {
        hyperliquid++;
      } else if (p.marketType === 'mexc_futures') {
        mexc++;
      } else if (p.marketType === 'tabdeal_futures') {
        tabdeal++;
      } else if (p.marketType === 'cex') {
        if (p.cexSources?.includes('mexc')) mexc++;
        if (p.cexSources?.includes('binance')) binance++;
      } else if (p.marketType === 'dex') {
        dex++;
      } else if (p.marketType === 'forex') {
        forex++;
      }
    }
    return { total: searchMatchedResults.length, hyperliquid, mexc, tabdeal, binance, dex, forex };
  }, [searchMatchedResults]);

  // Pre-filter by exchange so Spot/Futures/DEX/Forex counts update dynamically per selected exchange!
  const exchangeFilteredResults = useMemo(() => {
    if (exchangeFilter === 'all') return searchMatchedResults;
    if (exchangeFilter === 'hyperliquid') {
      return searchMatchedResults.filter((p) => p.marketType === 'hyperliquid_futures');
    }
    if (exchangeFilter === 'mexc') {
      return searchMatchedResults.filter(
        (p) => p.marketType === 'mexc_futures' || (p.marketType === 'cex' && p.cexSources?.includes('mexc'))
      );
    }
    if (exchangeFilter === 'tabdeal') {
      return searchMatchedResults.filter((p) => p.marketType === 'tabdeal_futures');
    }
    if (exchangeFilter === 'binance') {
      return searchMatchedResults.filter(
        (p) => p.marketType === 'cex' && p.cexSources?.includes('binance')
      );
    }
    if (exchangeFilter === 'dex') {
      return searchMatchedResults.filter((p) => p.marketType === 'dex');
    }
    return searchMatchedResults.filter((p) => p.marketType === 'forex');
  }, [searchMatchedResults, exchangeFilter]);

  const cexCount = useMemo(
    () => exchangeFilteredResults.filter((p) => p.marketType === 'cex').length,
    [exchangeFilteredResults]
  );
  const hyperliquidFuturesCount = useMemo(
    () => exchangeFilteredResults.filter((p) => p.marketType === 'hyperliquid_futures').length,
    [exchangeFilteredResults]
  );
  const mexcFuturesCount = useMemo(
    () => exchangeFilteredResults.filter((p) => p.marketType === 'mexc_futures').length,
    [exchangeFilteredResults]
  );
  const tabdealFuturesCount = useMemo(
    () => exchangeFilteredResults.filter((p) => p.marketType === 'tabdeal_futures').length,
    [exchangeFilteredResults]
  );
  const dexCount = useMemo(
    () => exchangeFilteredResults.filter((p) => p.marketType === 'dex').length,
    [exchangeFilteredResults]
  );
  const forexCount = useMemo(
    () => exchangeFilteredResults.filter((p) => p.marketType === 'forex').length,
    [exchangeFilteredResults]
  );

  // Available blockchains in current DEX results
  const availableChains = useMemo(() => {
    const map = new Map<string, { id: string; label: string; count: number }>();
    for (const p of exchangeFilteredResults) {
      if (p.marketType !== 'dex' || !p.chainId) continue;
      const existing = map.get(p.chainId);
      if (existing) existing.count++;
      else map.set(p.chainId, { id: p.chainId, label: p.chainLabel ?? p.chainId, count: 1 });
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [exchangeFilteredResults]);

  // Available DEX protocols (Uniswap, Aerodrome, PancakeSwap, Raydium, ...) in current DEX results
  const availableDexProtocols = useMemo(() => {
    const map = new Map<string, { id: string; label: string; count: number }>();
    for (const p of exchangeFilteredResults) {
      if (p.marketType !== 'dex') continue;
      const key = (p.dexId || p.dexLabel || 'dex').toLowerCase();
      const label = p.dexLabel || p.dexId || 'DEX';
      const existing = map.get(key);
      if (existing) existing.count++;
      else map.set(key, { id: key, label, count: 1 });
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [exchangeFilteredResults]);

  const handleHeaderSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  };

  const displayedRows = useMemo(() => {
    let list = exchangeFilteredResults;
    if (dexOnly) {
      list = list.filter((p) => p.marketType === 'dex');
      if (dexProtocolFilter !== 'all') {
        list = list.filter((p) => (p.dexId || p.dexLabel || 'dex').toLowerCase() === dexProtocolFilter);
      }
    } else if (filter !== 'all') {
      list = list.filter((p) => p.marketType === filter);
    }
    if (chainFilter !== 'all') {
      list = list.filter((p) => p.marketType === 'dex' && p.chainId === chainFilter);
    }

    if (sortField === 'default') return list;

    return [...list].sort((a, b) => {
      const va = getNumericSortValue(a, sortField);
      const vb = getNumericSortValue(b, sortField);
      // Always sink missing / null values to the bottom in both asc and desc
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return sortDir === 'desc' ? vb - va : va - vb;
    });
  }, [exchangeFilteredResults, dexOnly, dexProtocolFilter, filter, chainFilter, sortField, sortDir]);

  const showDexColumns =
    dexOnly ||
    exchangeFilter === 'dex' ||
    filter === 'dex' ||
    (exchangeFilter === 'all' &&
      filter === 'all' &&
      dexCount > 0 &&
      cexCount === 0 &&
      mexcFuturesCount === 0 &&
      tabdealFuturesCount === 0 &&
      hyperliquidFuturesCount === 0);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runSearch(query);
  };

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

  const isDrawerExpanded = drawerOpen || drawerPinned;

  const activeScopeSummary = useMemo(() => {
    const parts: string[] = [];
    if (dexOnly) {
      parts.push('فقط دکس DEX');
      if (dexProtocolFilter !== 'all') {
        const match = availableDexProtocols.find((d) => d.id === dexProtocolFilter);
        parts.push(match ? match.label : dexProtocolFilter);
      }
      if (chainFilter !== 'all') parts.push(chainFilter.toUpperCase());
      if (submittedQuery) parts.push(`«${submittedQuery}»`);
      return parts.join(' · ');
    }
    if (exchangeFilter === 'hyperliquid') parts.push('Hyperliquid');
    else if (exchangeFilter === 'mexc') parts.push('MEXC');
    else if (exchangeFilter === 'tabdeal') parts.push('تبدیل');
    else if (exchangeFilter === 'binance') parts.push('Binance');
    else if (exchangeFilter === 'dex') parts.push('DEX');
    else if (exchangeFilter === 'forex') parts.push('فارکس');
    if (filter === 'hyperliquid_futures') parts.push('فیوچرز هایپرلیکویید');
    else if (filter === 'mexc_futures') parts.push('فیوچرز MEXC');
    else if (filter === 'tabdeal_futures') parts.push('فیوچرز تبدیل');
    else if (filter === 'cex') parts.push('اسپات');
    if (chainFilter !== 'all') parts.push(chainFilter.toUpperCase());
    if (submittedQuery) parts.push(`«${submittedQuery}»`);
    return parts.length > 0 ? parts.join(' · ') : 'همه بازارها';
  }, [dexOnly, dexProtocolFilter, availableDexProtocols, exchangeFilter, filter, chainFilter, submittedQuery]);

  if (!isOpen) return null;

  return (
    <div
      className={`fixed inset-0 ${dexOnly ? 'z-[60]' : 'z-50'} overflow-hidden bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100`}
      role="dialog"
      aria-modal="true"
      aria-label="جستجو و اسکرینر تمام‌صفحه ارز، جفت‌ارز و اسمارت کانترکت"
    >
      {/* Full-Viewport Top-to-Bottom Scrollable Coin Table */}
      <div
        ref={tableScrollRef}
        onClick={() => {
          if (drawerOpen && !drawerPinned) {
            clearDrawerTimer();
            setDrawerOpen(false);
          }
        }}
        onScroll={(e) => {
          if (drawerOpen && !drawerPinned) {
            clearDrawerTimer();
            setDrawerOpen(false);
          }
          const el = e.currentTarget;
          const nearBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 450;
          if (nearBottom) {
            if (visibleCount < displayedRows.length) {
              setVisibleCount((prev) => Math.min(displayedRows.length, prev + 200));
            } else if (
              pagination?.hasMore &&
              !isLoadingMore &&
              filter !== 'cex' &&
              filter !== 'mexc_futures' &&
              filter !== 'tabdeal_futures' &&
              filter !== 'hyperliquid_futures' &&
              filter !== 'forex'
            ) {
              void handleLoadMore();
            }
          }
        }}
        className={`h-full w-full overflow-auto bg-white dark:bg-[#0D121D] ${
          drawerPinned ? 'pr-[340px]' : 'pr-[44px]'
        }`}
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
              خطا در جستجوی بازار
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{error}</p>
            <button
              type="button"
              onClick={() => void runSearch(query)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              تلاش مجدد
            </button>
          </div>
        ) : displayedRows.length === 0 ? (
          <div className="py-20 px-6 text-center space-y-3">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              جفت‌ارزی با این فیلتر پیدا نشد
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              نام ارز (مثلاً PEPE یا SOL)، جفت‌ارز یا آدرس کامل اسمارت کانترکت را تایپ کرده و «جستجو» را بزنید.
            </p>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openDrawer();
                window.setTimeout(() => {
                  inputRef.current?.focus();
                  inputRef.current?.select();
                }, 60);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
            >
              <Search className="w-3.5 h-3.5" />
              باز کردن جستجو و فیلترها
            </button>
          </div>
        ) : (
          <table className={`w-full text-xs text-right border-collapse ${showDexColumns ? 'min-w-[1240px]' : 'min-w-[780px]'}`}>
            <thead className="sticky top-0 z-10 bg-slate-100/95 dark:bg-[#111622]/95 backdrop-blur-xs border-b border-slate-200 dark:border-[#1E2636]">
              <tr>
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
                {showDexColumns && (
                  <>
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
                  </>
                )}
                <th className="py-3 px-4 text-left font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap">
                  انتخاب
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-[#1E2636]">
              {displayedRows.slice(0, visibleCount).map((pair) => {
                const isSelected = pair.id === activePair.id;
                const isDex = pair.marketType === 'dex';
                const isForex = pair.marketType === 'forex';
                const isMexcFutures = pair.marketType === 'mexc_futures';
                const isTabdealFutures = pair.marketType === 'tabdeal_futures';
                const isHyperliquidFutures = pair.marketType === 'hyperliquid_futures';
                const isMetal = isForex && pair.forexCategory === 'metal';
                const venueLabel = isDex
                  ? `${pair.dexLabel ?? 'DEX'} · ${pair.chainLabel ?? pair.chainId ?? ''}`
                  : isForex
                  ? pair.forexSource || (isMetal ? 'COMEX · Forex' : 'Forex · Spot')
                  : isHyperliquidFutures
                  ? 'Hyperliquid · Perpetual (USDC)'
                  : isMexcFutures
                  ? 'MEXC Futures · Perpetual'
                  : isTabdealFutures
                  ? 'تبدیل · فیوچرز اهرم پیشرفته'
                  : exchangeFilter === 'mexc'
                  ? 'MEXC Spot'
                  : exchangeFilter === 'binance'
                  ? 'Binance Spot'
                  : pair.cexSources?.includes('binance') && pair.cexSources?.includes('mexc')
                  ? 'Binance · MEXC Spot'
                  : pair.cexSources?.includes('binance')
                  ? 'Binance Spot'
                  : 'MEXC Spot';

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
                            <span className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                              {pair.baseName}
                            </span>
                          </>
                        )}
                        {isSelected && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                            <Check className="w-3.5 h-3.5" />
                            فعال
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        <span
                          className={
                            isDex
                              ? 'text-amber-600 dark:text-amber-400 font-medium'
                              : isMetal
                              ? 'text-amber-600 dark:text-amber-300 font-medium'
                              : isForex
                              ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                              : isHyperliquidFutures
                              ? 'text-cyan-600 dark:text-cyan-400 font-semibold'
                              : isMexcFutures
                              ? 'text-indigo-600 dark:text-indigo-400 font-semibold'
                              : isTabdealFutures
                              ? 'text-teal-600 dark:text-teal-400 font-semibold'
                              : 'text-blue-600 dark:text-blue-400 font-medium'
                          }
                        >
                          {isDex
                            ? 'DEX'
                            : isMetal
                            ? 'GOLD/METAL'
                            : isForex
                            ? 'FOREX'
                            : isHyperliquidFutures
                            ? 'HL PERP'
                            : isMexcFutures
                            ? 'MEXC PERP'
                            : isTabdealFutures
                            ? 'تبدیل PERP'
                            : 'CEX SPOT'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{venueLabel}</span>
                        {isDex && pair.pairAddress && (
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
                    <td className="py-3 px-3 text-left font-mono-num font-semibold text-slate-900 dark:text-white whitespace-nowrap" dir="ltr">
                      {pair.priceUsd !== undefined
                        ? isForex && !isMetal
                          ? formatAssetPrice(pair.priceUsd, pair.priceDecimals)
                          : `$${formatAssetPrice(pair.priceUsd, pair.priceDecimals)}`
                        : '—'}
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
                      {isDex && pair.priceChange5m !== undefined && (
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
                    <td className="py-3 px-3 text-left font-mono-num text-slate-800 dark:text-slate-200 whitespace-nowrap" dir="ltr">
                      {formatCompactUsd(pair.volume24hUsd ?? 0)}
                    </td>

                    {/* DEX Screener Columns */}
                    {showDexColumns && (
                      <>
                        {/* Liquidity */}
                        <td className="py-3 px-3 text-left font-mono-num text-slate-700 dark:text-slate-300 whitespace-nowrap" dir="ltr">
                          {isDex ? formatCompactUsd(pair.liquidityUsd ?? 0) : '—'}
                        </td>

                        {/* 5m Volume + 5m Txns */}
                        <td className="py-3 px-3 text-left font-mono-num whitespace-nowrap" dir="ltr">
                          {isDex ? (
                            <>
                              <div className={pair.volume5mUsd !== undefined ? 'text-slate-900 dark:text-slate-100' : 'text-slate-400 dark:text-slate-500'}>
                                {pair.volume5mUsd !== undefined ? formatFeeUsd(pair.volume5mUsd) : '—'}
                              </div>
                              {pair.txns5m !== undefined && (
                                <div className="text-[10px] text-slate-400 dark:text-slate-500">
                                  {pair.txns5m} txns
                                </div>
                              )}
                            </>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>

                        {/* Fee Tier */}
                        <td className="py-3 px-3 text-left font-mono-num whitespace-nowrap" dir="ltr">
                          {isDex ? (
                            <span
                              className={
                                pair.feeTierPct !== null && pair.feeTierPct !== undefined
                                  ? 'font-semibold text-slate-900 dark:text-slate-100'
                                  : 'text-slate-400 dark:text-slate-500'
                              }
                            >
                              {formatFeeTierPct(pair.feeTierPct)}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>

                        {/* 5m Fees Generated (+ 24h fees subtext) */}
                        <td className="py-3 px-3 text-left font-mono-num whitespace-nowrap" dir="ltr">
                          {isDex ? (
                            <>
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
                            </>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>

                        {/* 10m Fee Change */}
                        <td className="py-3 px-3 text-left font-mono-num whitespace-nowrap" dir="ltr">
                          {isDex ? (
                            <span className={feeChangeColorClass(pair.feeChange10mPct)}>
                              {formatFeeChangePct(pair.feeChange10mPct)}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>

                        {/* 30m Fee Change (+ 30m dollar fees subtext) */}
                        <td className="py-3 px-3 text-left font-mono-num whitespace-nowrap" dir="ltr">
                          {isDex ? (
                            <>
                              <div className={feeChangeColorClass(pair.feeChange30mPct)}>
                                {formatFeeChangePct(pair.feeChange30mPct)}
                              </div>
                              {pair.fees30mUsd !== null && pair.fees30mUsd !== undefined && (
                                <div className="text-[10px] text-slate-400 dark:text-slate-500">
                                  30m: {formatFeeUsd(pair.fees30mUsd)}
                                </div>
                              )}
                            </>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>

                        {/* 1h Fee Change (+ 1h dollar fees subtext) */}
                        <td className="py-3 px-3 text-left font-mono-num whitespace-nowrap" dir="ltr">
                          {isDex ? (
                            <>
                              <div className={feeChangeColorClass(pair.feeChange1hPct)}>
                                {formatFeeChangePct(pair.feeChange1hPct)}
                              </div>
                              {pair.fees1hUsd !== null && pair.fees1hUsd !== undefined && (
                                <div className="text-[10px] text-slate-400 dark:text-slate-500">
                                  1h: {formatFeeUsd(pair.fees1hUsd)}
                                </div>
                              )}
                            </>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>

                        {/* Pool Created Age + Date */}
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          {isDex ? (
                            <>
                              <div className="text-slate-800 dark:text-slate-200 font-medium">
                                {formatPoolAgeFa(pair.pairCreatedAt)}
                              </div>
                              {pair.pairCreatedAt && (
                                <div dir="ltr" className="text-[10px] font-mono-num text-slate-400 dark:text-slate-500 text-right">
                                  {formatIsoDate(pair.pairCreatedAt)}
                                </div>
                              )}
                            </>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </>
                    )}

                    {/* Select Action */}
                    <td className="py-3 px-4 text-left whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400">
                        {dexOnly ? 'دکس پلاس' : 'چارت'}
                        <ArrowLeft className="w-3.5 h-3.5" />
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {/* Progressive Render & Server Load-More Bar */}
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
              مورد مرتب‌شده (با اسکرول به‌صورت خودکار ادامه باز می‌شود)
            </span>
            <button
              type="button"
              onClick={() => setVisibleCount(displayedRows.length)}
              className="px-4 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-blue-500/50 transition-colors whitespace-nowrap"
            >
              نمایش یکجای همه {displayedRows.length} ردیف
            </button>
          </div>
        )}

        {/* Cursor-Paginated Load More Bar for Browsing Beyond Loaded DEX Pools */}
        {!isLoading &&
          !error &&
          pagination?.hasMore &&
          filter !== 'cex' &&
          filter !== 'mexc_futures' &&
          filter !== 'tabdeal_futures' &&
          filter !== 'hyperliquid_futures' &&
          filter !== 'forex' && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 bg-slate-50 dark:bg-[#111622] border-t border-slate-200 dark:border-[#1E2636]">
            <span className="text-xs text-slate-600 dark:text-slate-400">
              تا این لحظه{' '}
              <strong dir="ltr" className="font-mono-num text-slate-900 dark:text-white">
                {dexCount.toLocaleString('en-US')}
              </strong>{' '}
              استخر دکس بارگذاری شده است · استخرهای بیشتری روی شبکه وجود دارد
            </span>
            <button
              type="button"
              onClick={() => void handleLoadMore()}
              disabled={isLoadingMore}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-medium transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingMore ? 'animate-spin' : ''}`} />
              {isLoadingMore ? 'در حال دریافت ۱۰۰ استخر بعدی...' : 'بارگذاری ۱۰۰ استخر بیشتر'}
            </button>
          </div>
        )}
      </div>

      {/* Slim Collapsed Right-Edge Rail (Hover or Click Auto-Expands the Controls Drawer) */}
      <div
        onMouseEnter={openDrawer}
        className={`fixed top-0 right-0 bottom-0 z-20 w-[44px] flex flex-col items-center justify-between py-2.5 bg-white/95 dark:bg-[#111622]/95 border-l border-slate-200 dark:border-[#1E2636] backdrop-blur-xs transition-opacity duration-200 ${
          isDrawerExpanded ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
      >
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            title="بستن (Esc)"
            aria-label="بستن"
            className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1A2233] hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              openDrawer();
              window.setTimeout(() => {
                inputRef.current?.focus();
                inputRef.current?.select();
              }, 60);
            }}
            title="جستجوی ارز (/)"
            aria-label="جستجوی ارز"
            className="w-8 h-8 flex items-center justify-center rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors"
          >
            <Search className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={openDrawer}
            title="باز کردن پنل فیلترها و صرافی‌ها"
            aria-label="باز کردن پنل فیلترها"
            className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2233] hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => void runSearch(submittedQueryRef.current, { silent: results.length > 0, fresh: true })}
            disabled={isLoading || isRefreshing}
            title="بروزرسانی لیست"
            aria-label="بروزرسانی لیست"
            className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1A2233] hover:text-slate-900 dark:hover:text-white disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing || isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Vertical Rail Label + Live Count */}
        <button
          type="button"
          onClick={openDrawer}
          className="flex flex-col items-center gap-2 py-2 text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
          title="باز کردن کشوی فیلترها"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span className="text-[11px] font-medium tracking-wide whitespace-nowrap [writing-mode:vertical-rl]">
            {dexOnly ? 'فیلترها و شبکه‌های دکس' : 'فیلترها و صرافی‌ها'}
          </span>
        </button>

        <div className="flex flex-col items-center gap-1 pb-1">
          <span
            dir="ltr"
            className="font-mono-num text-[10px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums"
            title={`تعداد نمادهای نمایش‌داده‌شده: ${displayedRows.length.toLocaleString('en-US')}`}
          >
            {displayedRows.length >= 1000
              ? `${(displayedRows.length / 1000).toFixed(1)}k`
              : displayedRows.length}
          </span>
        </div>
      </div>

      {/* Right-Side Auto-Collapsible Sliding Controls Drawer */}
      <aside
        ref={drawerRef}
        onMouseEnter={openDrawer}
        onMouseLeave={() => scheduleDrawerCollapse(260)}
        className={`fixed top-0 right-0 bottom-0 z-30 w-[340px] max-w-[92vw] flex flex-col bg-white dark:bg-[#111622] border-l border-slate-200 dark:border-[#1E2636] shadow-2xl transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          isDrawerExpanded ? 'translate-x-0' : 'translate-x-full pointer-events-none'
        }`}
        aria-label={dexOnly ? 'پنل کشویی جستجو، شبکه‌ها و فیلترهای دکس' : 'پنل کشویی جستجو، صرافی‌ها و فیلترهای بازار'}
      >
        {/* Drawer Header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-[#1E2636] shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
              {dexOnly ? 'کنترل و فیلتر بازار دکس' : 'کنترل و فیلتر بازار'}
            </h2>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
              <span>فعال:</span>
              <strong dir="ltr" className="font-mono-num text-slate-800 dark:text-slate-200">
                {activePair.displayPair}
              </strong>
              <span aria-hidden="true">·</span>
              <span className="truncate">{activeScopeSummary}</span>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setDrawerPinned((prev) => {
                  const next = !prev;
                  if (next) openDrawer();
                  return next;
                });
              }}
              title={drawerPinned ? 'لغو سنجاق (جمع‌شدن خودکار)' : 'سنجاق کردن پنل (باز بماند)'}
              aria-label={drawerPinned ? 'لغو سنجاق پنل' : 'سنجاق کردن پنل'}
              className={`w-8 h-8 flex items-center justify-center rounded-lg border transition-colors ${
                drawerPinned
                  ? 'border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                  : 'border-slate-200 dark:border-[#1E2636] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {drawerPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => {
                setDrawerPinned(false);
                clearDrawerTimer();
                setDrawerOpen(false);
              }}
              title="جمع کردن پنل"
              aria-label="جمع کردن پنل"
              className="w-8 h-8 flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#1E2636] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onClose}
              title="بستن لیست ارزها (Esc)"
              aria-label="بستن"
              className="w-8 h-8 flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#1E2636] text-slate-600 dark:text-slate-300 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-500/30 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Drawer Controls */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-200/80 dark:divide-[#1E2636]">
          {/* 1. Search Form */}
          <form onSubmit={handleSubmit} className="p-4 space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onBlur={() => {
                  if (!drawerPinned) {
                    // Only collapse if cursor is outside drawer when input blurs
                    const isHoveringDrawer = drawerRef.current?.matches(':hover');
                    if (!isHoveringDrawer) scheduleDrawerCollapse(260);
                  }
                }}
                placeholder={
                  dexOnly
                    ? 'جستجوی توکن، جفت‌ارز دکس یا آدرس کانترکت (0x... / Solana)...'
                    : 'جستجوی نماد، طلا، فارکس یا آدرس کانترکت...'
                }
                className="w-full pr-9 pl-8 py-2 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    void runSearch('');
                    inputRef.current?.focus();
                  }}
                  aria-label="پاک کردن جستجو"
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={isLoading}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                <Search className="w-3.5 h-3.5" />
                {dexOnly ? 'جستجوی کامل استخرهای DEX' : 'جستجوی کامل سرور و DEX'}
              </button>
              {submittedQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setExchangeFilter(dexOnly ? 'dex' : 'all');
                    setFilter(dexOnly ? 'dex' : 'all');
                    setDexProtocolFilter('all');
                    setChainFilter('all');
                    void runSearch('');
                  }}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#1E2636] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
                >
                  همه
                </button>
              )}
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pt-0.5">
              <span>
                نمایش{' '}
                <strong dir="ltr" className="font-mono-num text-slate-800 dark:text-slate-200">
                  {displayedRows.length.toLocaleString('en-US')}
                </strong>{' '}
                مورد
              </span>
              <span>
                بروزرسانی:{' '}
                <span dir="ltr" className="font-mono-num text-slate-700 dark:text-slate-300">
                  {formatClockTime(lastUpdatedAt)}
                </span>
              </span>
            </div>
          </form>

          {/* 2 & 3. Exchange / Market Type Separation (Full Screener) OR DEX Protocol Separation (DEX-Only Mode) */}
          {dexOnly ? (
            availableDexProtocols.length > 1 && (
              <div className="p-4 space-y-2">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  تفکیک صرافی دکس (پروتکل)
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDexProtocolFilter('all')}
                    className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors whitespace-nowrap ${
                      dexProtocolFilter === 'all'
                        ? 'border-blue-500 bg-blue-600 text-white font-medium'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300 hover:border-blue-500/40'
                    }`}
                  >
                    همه دکس‌ها ({dexCount.toLocaleString('en-US')})
                  </button>
                  {availableDexProtocols.slice(0, 14).map((proto) => (
                    <button
                      key={proto.id}
                      type="button"
                      onClick={() => setDexProtocolFilter(proto.id)}
                      className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors whitespace-nowrap ${
                        dexProtocolFilter === proto.id
                          ? 'border-blue-500 bg-blue-600 text-white font-medium'
                          : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300 hover:border-blue-500/40'
                      }`}
                    >
                      {proto.label} ({proto.count})
                    </button>
                  ))}
                </div>
              </div>
            )
          ) : (
            <>
              {/* 2. Exchange Separation */}
              <div className="p-4 space-y-2">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  تفکیک صرافی
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setExchangeFilter('all');
                      setChainFilter('all');
                    }}
                    className={`col-span-2 flex items-center justify-between px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      exchangeFilter === 'all'
                        ? 'border-blue-500/50 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <span>همه صرافی‌ها</span>
                    <span dir="ltr" className="font-mono-num text-[11px] opacity-85">
                      {exchangeCounts.total.toLocaleString('en-US')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setExchangeFilter('hyperliquid');
                      setChainFilter('all');
                      setFilter('hyperliquid_futures');
                    }}
                    className={`col-span-2 flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      exchangeFilter === 'hyperliquid'
                        ? 'border-cyan-500 bg-cyan-600 text-white'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-cyan-500/40'
                    }`}
                  >
                    <span>Hyperliquid (هایپرلیکویید)</span>
                    <span dir="ltr" className="font-mono-num text-[11px] opacity-85">
                      {exchangeCounts.hyperliquid.toLocaleString('en-US')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setExchangeFilter('mexc');
                      setChainFilter('all');
                      if (
                        filter === 'dex' ||
                        filter === 'forex' ||
                        filter === 'tabdeal_futures' ||
                        filter === 'hyperliquid_futures'
                      ) {
                        setFilter('all');
                      }
                    }}
                    className={`flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      exchangeFilter === 'mexc'
                        ? 'border-indigo-500 bg-indigo-600 text-white'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-indigo-500/40'
                    }`}
                  >
                    <span>MEXC</span>
                    <span dir="ltr" className="font-mono-num text-[11px] opacity-85">
                      {exchangeCounts.mexc.toLocaleString('en-US')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setExchangeFilter('tabdeal');
                      setChainFilter('all');
                      setFilter('tabdeal_futures');
                    }}
                    className={`flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      exchangeFilter === 'tabdeal'
                        ? 'border-teal-500 bg-teal-600 text-white'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-teal-500/40'
                    }`}
                  >
                    <span>تبدیل (Tabdeal)</span>
                    <span dir="ltr" className="font-mono-num text-[11px] opacity-85">
                      {exchangeCounts.tabdeal.toLocaleString('en-US')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setExchangeFilter('binance');
                      setChainFilter('all');
                      setFilter('cex');
                    }}
                    className={`flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      exchangeFilter === 'binance'
                        ? 'border-amber-500 bg-amber-500 text-slate-950'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-amber-500/40'
                    }`}
                  >
                    <span>Binance</span>
                    <span dir="ltr" className="font-mono-num text-[11px] opacity-85">
                      {exchangeCounts.binance.toLocaleString('en-US')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setExchangeFilter('dex');
                      setFilter('dex');
                    }}
                    className={`flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      exchangeFilter === 'dex'
                        ? 'border-blue-500 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-blue-500/40'
                    }`}
                  >
                    <span>دکس DEX</span>
                    <span dir="ltr" className="font-mono-num text-[11px] opacity-85">
                      {exchangeCounts.dex.toLocaleString('en-US')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setExchangeFilter('forex');
                      setChainFilter('all');
                      setFilter('forex');
                    }}
                    className={`col-span-2 flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      exchangeFilter === 'forex'
                        ? 'border-emerald-500 bg-emerald-600 text-white'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-emerald-500/40'
                    }`}
                  >
                    <span>فارکس و طلا</span>
                    <span dir="ltr" className="font-mono-num text-[11px] opacity-85">
                      {exchangeCounts.forex.toLocaleString('en-US')}
                    </span>
                  </button>
                </div>
              </div>

              {/* 3. Market Type Separation (Futures / Spot / DEX / Forex) */}
              <div className="p-4 space-y-2">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  نوع بازار (فیوچرز / اسپات)
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setFilter('all');
                      setChainFilter('all');
                    }}
                    className={`col-span-2 flex items-center justify-between px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      filter === 'all'
                        ? 'border-slate-400 dark:border-slate-600 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <span>همه بازارها</span>
                    <span dir="ltr" className="font-mono-num text-[11px] opacity-85">
                      {exchangeFilteredResults.length.toLocaleString('en-US')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setFilter('hyperliquid_futures');
                      setChainFilter('all');
                      if (
                        exchangeFilter === 'mexc' ||
                        exchangeFilter === 'binance' ||
                        exchangeFilter === 'tabdeal' ||
                        exchangeFilter === 'dex' ||
                        exchangeFilter === 'forex'
                      ) {
                        setExchangeFilter('hyperliquid');
                      }
                      if (
                        sortField === 'liquidityUsd' ||
                        sortField === 'volume5mUsd' ||
                        sortField === 'feeTierPct' ||
                        sortField === 'fees5mUsd' ||
                        sortField === 'feeChange10mPct' ||
                        sortField === 'feeChange30mPct' ||
                        sortField === 'feeChange1hPct' ||
                        sortField === 'pairCreatedAt'
                      ) {
                        setSortField('volume24hUsd');
                      }
                    }}
                    className={`col-span-2 flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      filter === 'hyperliquid_futures'
                        ? 'border-cyan-500 bg-cyan-600 text-white'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-cyan-500/40'
                    }`}
                  >
                    <span>فیوچرز هایپرلیکویید (Hyperliquid)</span>
                    <span dir="ltr" className="font-mono-num text-[11px] opacity-85">
                      {hyperliquidFuturesCount.toLocaleString('en-US')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setFilter('mexc_futures');
                      setChainFilter('all');
                      if (
                        exchangeFilter === 'binance' ||
                        exchangeFilter === 'tabdeal' ||
                        exchangeFilter === 'hyperliquid' ||
                        exchangeFilter === 'dex' ||
                        exchangeFilter === 'forex'
                      ) {
                        setExchangeFilter('mexc');
                      }
                      if (
                        sortField === 'liquidityUsd' ||
                        sortField === 'volume5mUsd' ||
                        sortField === 'feeTierPct' ||
                        sortField === 'fees5mUsd' ||
                        sortField === 'feeChange10mPct' ||
                        sortField === 'feeChange30mPct' ||
                        sortField === 'feeChange1hPct' ||
                        sortField === 'pairCreatedAt'
                      ) {
                        setSortField('volume24hUsd');
                      }
                    }}
                    className={`flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      filter === 'mexc_futures'
                        ? 'border-indigo-500 bg-indigo-600 text-white'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-indigo-500/40'
                    }`}
                  >
                    <span>فیوچرز MEXC</span>
                    <span dir="ltr" className="font-mono-num text-[11px] opacity-85">
                      {mexcFuturesCount.toLocaleString('en-US')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setFilter('tabdeal_futures');
                      setChainFilter('all');
                      if (
                        exchangeFilter === 'mexc' ||
                        exchangeFilter === 'binance' ||
                        exchangeFilter === 'hyperliquid' ||
                        exchangeFilter === 'dex' ||
                        exchangeFilter === 'forex'
                      ) {
                        setExchangeFilter('tabdeal');
                      }
                      if (
                        sortField === 'liquidityUsd' ||
                        sortField === 'volume5mUsd' ||
                        sortField === 'feeTierPct' ||
                        sortField === 'fees5mUsd' ||
                        sortField === 'feeChange10mPct' ||
                        sortField === 'feeChange30mPct' ||
                        sortField === 'feeChange1hPct' ||
                        sortField === 'pairCreatedAt'
                      ) {
                        setSortField('volume24hUsd');
                      }
                    }}
                    className={`flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      filter === 'tabdeal_futures'
                        ? 'border-teal-500 bg-teal-600 text-white'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-teal-500/40'
                    }`}
                  >
                    <span>فیوچرز تبدیل</span>
                    <span dir="ltr" className="font-mono-num text-[11px] opacity-85">
                      {tabdealFuturesCount.toLocaleString('en-US')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setFilter('cex');
                      setChainFilter('all');
                      if (
                        exchangeFilter === 'tabdeal' ||
                        exchangeFilter === 'hyperliquid' ||
                        exchangeFilter === 'dex' ||
                        exchangeFilter === 'forex'
                      ) {
                        setExchangeFilter('all');
                      }
                      if (
                        sortField === 'liquidityUsd' ||
                        sortField === 'volume5mUsd' ||
                        sortField === 'feeTierPct' ||
                        sortField === 'fees5mUsd' ||
                        sortField === 'feeChange10mPct' ||
                        sortField === 'feeChange30mPct' ||
                        sortField === 'feeChange1hPct' ||
                        sortField === 'pairCreatedAt'
                      ) {
                        setSortField('volume24hUsd');
                      }
                    }}
                    className={`flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      filter === 'cex'
                        ? 'border-blue-500 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-blue-500/40'
                    }`}
                  >
                    <span>اسپات</span>
                    <span dir="ltr" className="font-mono-num text-[11px] opacity-85">
                      {cexCount.toLocaleString('en-US')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setFilter('dex');
                      if (exchangeFilter !== 'all' && exchangeFilter !== 'dex') {
                        setExchangeFilter('dex');
                      }
                    }}
                    className={`flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      filter === 'dex'
                        ? 'border-blue-500 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-blue-500/40'
                    }`}
                  >
                    <span>دکس DEX</span>
                    <span dir="ltr" className="font-mono-num text-[11px] opacity-85">
                      {dexCount.toLocaleString('en-US')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setFilter('forex');
                      setChainFilter('all');
                      if (exchangeFilter !== 'all' && exchangeFilter !== 'forex') {
                        setExchangeFilter('forex');
                      }
                      if (
                        sortField === 'liquidityUsd' ||
                        sortField === 'volume5mUsd' ||
                        sortField === 'feeTierPct' ||
                        sortField === 'fees5mUsd' ||
                        sortField === 'feeChange10mPct' ||
                        sortField === 'feeChange30mPct' ||
                        sortField === 'feeChange1hPct' ||
                        sortField === 'pairCreatedAt'
                      ) {
                        setSortField('default');
                      }
                    }}
                    className={`col-span-2 flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      filter === 'forex'
                        ? 'border-emerald-500 bg-emerald-600 text-white'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-emerald-500/40'
                    }`}
                  >
                    <span>فارکس و طلا</span>
                    <span dir="ltr" className="font-mono-num text-[11px] opacity-85">
                      {forexCount.toLocaleString('en-US')}
                    </span>
                  </button>
                </div>
              </div>
            </>
          )}

          {/* 4. Sort & Refresh Controls */}
          <div className="p-4 space-y-2.5">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              مرتب‌سازی و بروزرسانی
            </div>
            <div className="space-y-2">
              <select
                value={sortField}
                onChange={(e) => {
                  const next = e.target.value as SortField;
                  setSortField(next);
                  if (next !== 'default') setSortDir('desc');
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:border-blue-500"
              >
                <option value="default">{SORT_LABELS.default}</option>
                <option value="volume24hUsd">{SORT_LABELS.volume24hUsd}</option>
                <option value="volume5mUsd">{SORT_LABELS.volume5mUsd}</option>
                <option value="fees5mUsd">{SORT_LABELS.fees5mUsd}</option>
                <option value="feeChange10mPct">{SORT_LABELS.feeChange10mPct}</option>
                <option value="feeChange30mPct">{SORT_LABELS.feeChange30mPct}</option>
                <option value="feeChange1hPct">{SORT_LABELS.feeChange1hPct}</option>
                <option value="feeTierPct">{SORT_LABELS.feeTierPct}</option>
                <option value="pairCreatedAt">{SORT_LABELS.pairCreatedAt}</option>
                <option value="liquidityUsd">{SORT_LABELS.liquidityUsd}</option>
                <option value="priceChange24h">{SORT_LABELS.priceChange24h}</option>
                <option value="priceUsd">{SORT_LABELS.priceUsd}</option>
              </select>

              {sortField !== 'default' && (
                <button
                  type="button"
                  onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-400 text-xs font-medium hover:bg-blue-500/15 transition-colors whitespace-nowrap"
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

              <div className="grid grid-cols-2 gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setAutoRefreshEnabled((prev) => {
                      const next = !prev;
                      if (next) setSecondsLeft(AUTO_REFRESH_SECONDS);
                      return next;
                    });
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                    autoRefreshEnabled
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                      : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {autoRefreshEnabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {autoRefreshEnabled ? (
                    <span dir="ltr" className="font-mono-num">
                      {secondsLeft}s
                    </span>
                  ) : (
                    <span>متوقف</span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void runSearch(submittedQueryRef.current, { silent: results.length > 0, fresh: true })}
                  disabled={isLoading || isRefreshing}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing || isLoading ? 'animate-spin' : ''}`} />
                  بروزرسانی
                </button>
              </div>
            </div>
          </div>

          {/* 5. In-List DEX Chain Quick Filter */}
          {availableChains.length > 1 &&
            filter !== 'cex' &&
            filter !== 'mexc_futures' &&
            filter !== 'tabdeal_futures' &&
            filter !== 'hyperliquid_futures' &&
            filter !== 'forex' && (
            <div className="p-4 space-y-2">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                فیلتر سریع شبکه در لیست فعلی
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setChainFilter('all')}
                  className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors whitespace-nowrap ${
                    chainFilter === 'all'
                      ? 'border-blue-500/50 bg-blue-500/10 text-blue-700 dark:text-blue-400 font-medium'
                      : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  همه ({dexCount.toLocaleString('en-US')})
                </button>
                {availableChains.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => {
                      setChainFilter(ch.id);
                      if (filter === 'all') setFilter('dex');
                      if (exchangeFilter === 'all') setExchangeFilter('dex');
                    }}
                    className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors whitespace-nowrap ${
                      chainFilter === ch.id
                        ? 'border-blue-500/50 bg-blue-500/10 text-blue-700 dark:text-blue-400 font-medium'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {ch.label} ({ch.count})
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 6. Deep 1,000-Pool Network Browser (All DEX Blockchains) */}
          <div className="p-4 space-y-2">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              شبکه‌های دکس (تا ۱۰۰۰ استخر در هر شبکه)
            </div>
            <div className="flex flex-wrap gap-1.5">
              {NETWORK_SHORTCUTS.map((net) => {
                const isActiveNet = submittedQuery.trim().toLowerCase() === net.query;
                return (
                  <button
                    key={net.id}
                    type="button"
                    onClick={() => {
                      setQuery(net.query);
                      setFilter('dex');
                      setExchangeFilter('dex');
                      void runSearch(net.query);
                    }}
                    className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors whitespace-nowrap ${
                      isActiveNet
                        ? 'border-blue-500/60 bg-blue-600 text-white font-medium'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300 hover:border-blue-500/50 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {net.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 7. Quick Examples */}
          <div className="p-4 space-y-2">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              جستجوی سریع
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(dexOnly ? DEX_QUICK_EXAMPLES : QUICK_EXAMPLES).map((ex) => (
                <button
                  key={ex.label}
                  type="button"
                  onClick={() => {
                    setQuery(ex.query);
                    void runSearch(ex.query);
                  }}
                  className="px-2.5 py-1 text-[11px] rounded-md border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300 hover:border-blue-500/50 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
                >
                  {ex.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
