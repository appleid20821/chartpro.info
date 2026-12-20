import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  createChart,
  type CandlestickData,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  ChevronDown,
  Droplets,
  Eye,
  EyeOff,
  GripHorizontal,
  Layers,
  RefreshCw,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { Candle, MarketPair, Timeframe } from '../types/market';
import { fetchMultiChartCandles } from '../lib/multiChartDataCache';
import {
  simulateLpFeesMultiWindow,
  type DexPoolProfileData,
} from '../lib/dexLiquidityMath';
import {
  formatAssetPrice,
  formatCompactUsd,
  formatFeeTierPct,
  getChartPriceFormat,
} from '../lib/format';
import { SymbolSearchModal } from './SymbolSearchModal';
import { AdminDexRebalanceModal } from './AdminDexRebalanceModal';
import type { ConnectedReadOnlyWallet } from './WalletNftModal';

interface DexPlusWorkspaceProps {
  isOpen: boolean;
  isDark: boolean;
  isAdmin?: boolean;
  connectedWallet?: ConnectedReadOnlyWallet | null;
  onOpenWalletModal?: () => void;
  activePair: MarketPair;
  onClose: () => void;
  onOpenOnMainChart?: (pair: MarketPair) => void;
}

const DEFAULT_DEX_PLUS_PAIR: MarketPair = {
  id: 'dex:base:0xd0b53d9277642d899df5c87a3966a349a798f224',
  marketType: 'dex',
  displayPair: 'WETH / USDC',
  baseSymbol: 'WETH',
  quoteSymbol: 'USDC',
  baseName: 'Wrapped Ether',
  chainId: 'base',
  chainLabel: 'Base',
  dexId: 'uniswap',
  dexLabel: 'Uniswap V3',
  pairAddress: '0xd0b53d9277642d899df5c87a3966a349a798f224',
  baseAddress: '0x4200000000000000000000000000000000000006',
  quoteAddress: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
  feeTierPct: 0.05,
  feeTierSource: 'exact',
};

const DEX_PLUS_TIMEFRAMES: Array<{ id: Timeframe; label: string }> = [
  { id: '1m', label: '1m' },
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '1h', label: '1h' },
  { id: '4h', label: '4h' },
];

const DEPOSIT_PRESETS = [250, 500, 1000, 2500, 5000, 10000];

const RANGE_WIDTH_PRESETS: Array<{ label: string; pct: number }> = [
  { label: '±0.5%', pct: 0.5 },
  { label: '±1%', pct: 1 },
  { label: '±2%', pct: 2 },
  { label: '±5%', pct: 5 },
  { label: '±10%', pct: 10 },
  { label: '±25%', pct: 25 },
  { label: '±50%', pct: 50 },
];

function formatUsdPrecise(val: number): string {
  if (!Number.isFinite(val)) return '$0.00';
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1000) return `${sign}$${abs.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  if (abs >= 1) return `${sign}$${abs.toFixed(2)}`;
  if (abs >= 0.01) return `${sign}$${abs.toFixed(3)}`;
  if (abs >= 0.0001) return `${sign}$${abs.toFixed(4)}`;
  return `${sign}$0.00`;
}

function formatAprPct(apr: number): string {
  if (!Number.isFinite(apr) || apr <= 0) return '0%';
  if (apr >= 100_000) return '>100,000%';
  if (apr >= 1000) return `${Math.round(apr).toLocaleString('en-US')}%`;
  if (apr >= 100) return `${apr.toFixed(0)}%`;
  return `${apr.toFixed(1)}%`;
}

export function DexPlusWorkspace({
  isOpen,
  isDark,
  isAdmin = false,
  connectedWallet = null,
  onOpenWalletModal,
  activePair,
  onClose,
  onOpenOnMainChart,
}: DexPlusWorkspaceProps) {
  const [selectedPair, setSelectedPair] = useState<MarketPair>(() =>
    activePair.marketType === 'dex' && activePair.chainId && activePair.pairAddress
      ? activePair
      : DEFAULT_DEX_PLUS_PAIR
  );
  const [chartTf, setChartTf] = useState<Timeframe>('5m');
  const [chartCandles, setChartCandles] = useState<Candle[]>([]);
  const [candles1m, setCandles1m] = useState<Candle[]>([]);
  const [poolProfile, setPoolProfile] = useState<DexPoolProfileData | null>(null);
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // LP Simulator state
  const [depositInput, setDepositInput] = useState('1000');
  const [minPrice, setMinPrice] = useState<number>(0);
  const [maxPrice, setMaxPrice] = useState<number>(0);
  const [showLiquidityMountain, setShowLiquidityMountain] = useState(true);
  const [mountainOpacity, setMountainOpacity] = useState(0.75);
  const [activeDragMode, setActiveDragMode] = useState<'none' | 'min' | 'max' | 'band'>('none');

  // Full-screen DEX-only SymbolSearchModal picker state
  const [pickerOpen, setPickerOpen] = useState(false);

  // Strictly Admin-Only LP Liquidity & Auto-Rebalance Modal state
  const [adminRebalanceOpen, setAdminRebalanceOpen] = useState(false);

  // Chart & overlay refs
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const chartApiRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maxHandleRef = useRef<HTMLDivElement | null>(null);
  const minHandleRef = useRef<HTMLDivElement | null>(null);
  const bandHandleRef = useRef<HTMLButtonElement | null>(null);
  const rangeInitializedForPairRef = useRef<string>('');
  const dragStateRef = useRef<{
    mode: 'none' | 'min' | 'max' | 'band';
    startY: number;
    startMin: number;
    startMax: number;
  }>({ mode: 'none', startY: 0, startMin: 0, startMax: 0 });

  // Sync with main chart's DEX pair when opening DEX Plus
  useEffect(() => {
    if (!isOpen) return;
    if (activePair.marketType === 'dex' && activePair.chainId && activePair.pairAddress) {
      setSelectedPair(activePair);
    }
  }, [isOpen, activePair]);

  // Lock background body scroll & handle Escape
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (adminRebalanceOpen) {
          setAdminRebalanceOpen(false);
        } else if (pickerOpen) {
          setPickerOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, pickerOpen, adminRebalanceOpen, onClose]);

  const currentSpotPrice = useMemo(() => {
    const last1m = candles1m.length > 0 ? candles1m[candles1m.length - 1].close : 0;
    const lastChart = chartCandles.length > 0 ? chartCandles[chartCandles.length - 1].close : 0;
    const profPrice = poolProfile?.currentPriceUsd ?? 0;
    if (last1m > 0) return last1m;
    if (lastChart > 0) return lastChart;
    if (profPrice > 0) return profPrice;
    return selectedPair.priceUsd ?? 1;
  }, [candles1m, chartCandles, poolProfile, selectedPair.priceUsd]);

  const depositUsd = useMemo(() => {
    const num = Number(depositInput.replace(/,/g, ''));
    return Number.isFinite(num) && num >= 0 ? num : 0;
  }, [depositInput]);

  // Fetch pool profile + 1m 24h candles + display chart candles
  const loadPoolData = useCallback(
    async (pair: MarketPair, tf: Timeframe, forceFresh = false) => {
      if (!pair.chainId || !pair.pairAddress) return;
      setIsLoadingData(true);
      setLoadError(null);
      try {
        const qs = new URLSearchParams({
          chainId: pair.chainId,
          pairAddress: pair.pairAddress,
        });
        if (pair.baseAddress) qs.set('baseAddress', pair.baseAddress);
        if (pair.quoteAddress) qs.set('quoteAddress', pair.quoteAddress);
        if (pair.priceUsd && pair.priceUsd > 0) qs.set('priceUsd', String(pair.priceUsd));
        if (pair.liquidityUsd && pair.liquidityUsd > 0) qs.set('liquidityUsd', String(pair.liquidityUsd));
        if (pair.feeTierPct && pair.feeTierPct > 0) qs.set('feeTierPct', String(pair.feeTierPct));
        if (forceFresh) qs.set('fresh', '1');

        const profileReq = fetch(`/api/dex-plus/pool-profile?${qs.toString()}`)
          .then((r) => (r.ok ? (r.json() as Promise<DexPoolProfileData>) : null))
          .catch(() => null);

        const candles1mReq = fetchMultiChartCandles(pair, '1m', 1000, forceFresh)
          .then((r) => r.candles)
          .catch(() => [] as Candle[]);

        const displayReq =
          tf === '1m'
            ? candles1mReq
            : fetchMultiChartCandles(pair, tf, 500, forceFresh)
                .then((r) => r.candles)
                .catch(() => [] as Candle[]);

        const [profile, bars1m, barsDisplay] = await Promise.all([profileReq, candles1mReq, displayReq]);

        if (profile && profile.ok) {
          setPoolProfile(profile);
        } else {
          setPoolProfile(null);
        }
        setCandles1m(bars1m);
        setChartCandles(barsDisplay.length > 0 ? barsDisplay : bars1m);

        const spot =
          (bars1m.length > 0 ? bars1m[bars1m.length - 1].close : 0) ||
          (barsDisplay.length > 0 ? barsDisplay[barsDisplay.length - 1].close : 0) ||
          profile?.currentPriceUsd ||
          pair.priceUsd ||
          0;

        if (spot > 0 && rangeInitializedForPairRef.current !== pair.id) {
          rangeInitializedForPairRef.current = pair.id;
          // Initialize clean ±5% horizontal liquidity band around current price
          setMinPrice(spot * 0.95);
          setMaxPrice(spot * 1.05);
        }

        if (bars1m.length === 0 && barsDisplay.length === 0) {
          setLoadError('کندل‌های این استخر در حال حاضر از منبع دکس دریافت نشد.');
        }
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'خطا در دریافت اطلاعات استخر دکس');
      } finally {
        setIsLoadingData(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!isOpen) return;
    void loadPoolData(selectedPair, chartTf, false);
  }, [isOpen, selectedPair, chartTf, loadPoolData]);

  // Run multi-window LP fee simulation (5m, 10m, 15m, 30m, 60m, 24h)
  const simulation = useMemo(() => {
    const safeMin = minPrice > 0 ? minPrice : currentSpotPrice * 0.95;
    const safeMax = maxPrice > safeMin ? maxPrice : currentSpotPrice * 1.05;
    const feeTierPct = poolProfile?.feeTierPct ?? selectedPair.feeTierPct ?? 0.3;
    const activePoolLiquidityUsd =
      poolProfile?.activeLiquidityUsd ??
      Math.max(1000, (selectedPair.liquidityUsd ?? 50_000) / (0.35 * Math.sqrt(Math.max(1e-12, currentSpotPrice))));

    return simulateLpFeesMultiWindow({
      candles1m: candles1m.length > 0 ? candles1m : chartCandles,
      minPrice: safeMin,
      maxPrice: safeMax,
      currentPrice: currentSpotPrice,
      depositUsd,
      feeTierPct,
      activePoolLiquidityUsd,
      buckets: poolProfile?.buckets ?? [],
      volumeWindowsUsd: poolProfile?.volumeWindowsUsd,
      poolVolume24hUsd: selectedPair.volume24hUsd,
    });
  }, [
    minPrice,
    maxPrice,
    currentSpotPrice,
    depositUsd,
    poolProfile,
    selectedPair.feeTierPct,
    selectedPair.liquidityUsd,
    selectedPair.volume24hUsd,
    candles1m,
    chartCandles,
  ]);

  // Refs for latest overlay state so canvas draw callback stays lightweight & synchronized at 60fps
  const overlayStateRef = useRef({
    minPrice,
    maxPrice,
    currentSpotPrice,
    showLiquidityMountain,
    mountainOpacity,
    isDark,
    buckets: poolProfile?.buckets ?? [],
  });
  overlayStateRef.current = {
    minPrice,
    maxPrice,
    currentSpotPrice,
    showLiquidityMountain,
    mountainOpacity,
    isDark,
    buckets: poolProfile?.buckets ?? [],
  };

  // Draw horizontal Liquidity Mountain + translucent LP range band + horizontal lines + update drag handle coordinates
  const drawOverlay = useCallback(() => {
    const canvas = overlayCanvasRef.current;
    const container = chartContainerRef.current;
    const series = candleSeriesRef.current;
    if (!canvas || !container || !series) return;

    const rect = container.getBoundingClientRect();
    const cssW = Math.max(1, Math.floor(rect.width));
    const cssH = Math.max(1, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (canvas.width !== Math.floor(cssW * dpr) || canvas.height !== Math.floor(cssH * dpr)) {
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    // Reserve right price scale width (~72px) and bottom time axis (~28px)
    const priceScaleW = 72;
    const plotW = Math.max(40, cssW - priceScaleW);
    const plotH = Math.max(40, cssH - 28);

    ctx.beginPath();
    ctx.rect(0, 0, plotW, plotH);
    ctx.clip();

    const st = overlayStateRef.current;
    const pa = Math.min(st.minPrice, st.maxPrice);
    const pb = Math.max(st.minPrice, st.maxPrice);

    // 1. Faint Horizontal Liquidity Mountain (anchored on right side of plot, extending leftward)
    if (st.showLiquidityMountain && st.buckets.length > 0) {
      const maxBarW = Math.min(plotW * 0.42, 340);
      const opacityScale = Math.max(0.15, Math.min(1, st.mountainOpacity));

      for (const b of st.buckets) {
        const yHigh = series.priceToCoordinate(b.priceHigh);
        const yLow = series.priceToCoordinate(b.priceLow);
        if (yHigh === null || yLow === null) continue;
        const top = Math.min(yHigh, yLow);
        const bottom = Math.max(yHigh, yLow);
        if (bottom < 0 || top > plotH) continue;

        const barH = Math.max(1.5, bottom - top - 0.8);
        const barW = Math.max(2, b.intensity * maxBarW);
        const inSelectedRange = b.priceMid >= pa && b.priceMid <= pb;

        if (b.isCurrent) {
          ctx.fillStyle = st.isDark
            ? `rgba(250, 204, 21, ${(0.28 * opacityScale).toFixed(3)})`
            : `rgba(217, 119, 6, ${(0.25 * opacityScale).toFixed(3)})`;
        } else if (inSelectedRange) {
          ctx.fillStyle = st.isDark
            ? `rgba(16, 185, 129, ${(0.22 * opacityScale).toFixed(3)})`
            : `rgba(5, 150, 105, ${(0.18 * opacityScale).toFixed(3)})`;
        } else {
          ctx.fillStyle = st.isDark
            ? `rgba(56, 189, 248, ${(0.14 * opacityScale).toFixed(3)})`
            : `rgba(37, 99, 235, ${(0.11 * opacityScale).toFixed(3)})`;
        }

        ctx.fillRect(plotW - barW, top, barW, barH);

        // Subtle vertical ridge accent on the inner tip of the liquidity mountain
        if (b.intensity > 0.08) {
          ctx.fillStyle = inSelectedRange
            ? `rgba(16, 185, 129, ${(0.35 * opacityScale).toFixed(3)})`
            : `rgba(56, 189, 248, ${(0.24 * opacityScale).toFixed(3)})`;
          ctx.fillRect(plotW - barW, top, 1.5, barH);
        }
      }
    }

    // 2. Horizontal LP Range Shaded Band + Floor / Ceiling Lines
    const yMax = pb > 0 ? series.priceToCoordinate(pb) : null;
    const yMin = pa > 0 ? series.priceToCoordinate(pa) : null;

    if (yMax !== null && yMin !== null) {
      const bandTop = Math.min(yMax, yMin);
      const bandBottom = Math.max(yMax, yMin);
      const bandH = Math.max(1, bandBottom - bandTop);

      // Soft translucent horizontal channel fill
      ctx.fillStyle = st.isDark ? 'rgba(16, 185, 129, 0.09)' : 'rgba(16, 185, 129, 0.08)';
      ctx.fillRect(0, bandTop, plotW, bandH);

      // Upper Horizontal Line (Max Price)
      ctx.strokeStyle = st.isDark ? '#34D399' : '#059669';
      ctx.lineWidth = 1.75;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(0, yMax);
      ctx.lineTo(plotW, yMax);
      ctx.stroke();

      // Lower Horizontal Line (Min Price)
      ctx.strokeStyle = st.isDark ? '#F59E0B' : '#D97706';
      ctx.lineWidth = 1.75;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(0, yMin);
      ctx.lineTo(plotW, yMin);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.restore();

    // 3. Synchronize interactive drag handles directly via DOM transforms (zero React re-renders!)
    if (maxHandleRef.current) {
      if (yMax !== null && yMax >= -8 && yMax <= plotH + 8) {
        maxHandleRef.current.style.display = 'flex';
        maxHandleRef.current.style.transform = `translate3d(0, ${Math.round(yMax - 12)}px, 0)`;
        maxHandleRef.current.style.width = `${plotW}px`;
      } else {
        maxHandleRef.current.style.display = 'none';
      }
    }
    if (minHandleRef.current) {
      if (yMin !== null && yMin >= -8 && yMin <= plotH + 8) {
        minHandleRef.current.style.display = 'flex';
        minHandleRef.current.style.transform = `translate3d(0, ${Math.round(yMin - 12)}px, 0)`;
        minHandleRef.current.style.width = `${plotW}px`;
      } else {
        minHandleRef.current.style.display = 'none';
      }
    }
    if (bandHandleRef.current) {
      if (yMax !== null && yMin !== null) {
        const midY = (yMax + yMin) / 2;
        if (Math.abs(yMin - yMax) >= 34 && midY >= 14 && midY <= plotH - 14) {
          bandHandleRef.current.style.display = 'inline-flex';
          bandHandleRef.current.style.transform = `translate3d(12px, ${Math.round(midY - 12)}px, 0)`;
        } else {
          bandHandleRef.current.style.display = 'none';
        }
      } else {
        bandHandleRef.current.style.display = 'none';
      }
    }
  }, []);

  // Initialize Lightweight Charts instance
  useEffect(() => {
    if (!isOpen || !chartContainerRef.current) return;
    const container = chartContainerRef.current;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#0B0F17' : '#FFFFFF' },
        textColor: isDark ? '#94A3B8' : '#475569',
        fontFamily: 'Vazirmatn, system-ui, sans-serif',
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(30, 38, 54, 0.55)' : 'rgba(226, 232, 240, 0.7)' },
        horzLines: { color: isDark ? 'rgba(30, 38, 54, 0.55)' : 'rgba(226, 232, 240, 0.7)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
      },
      rightPriceScale: {
        borderColor: isDark ? '#1E2636' : '#E2E8F0',
        scaleMargins: { top: 0.12, bottom: 0.12 },
      },
      timeScale: {
        borderColor: isDark ? '#1E2636' : '#E2E8F0',
        timeVisible: true,
        secondsVisible: false,
      },
      width: container.clientWidth,
      height: container.clientHeight,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10B981',
      downColor: '#EF4444',
      borderVisible: false,
      wickUpColor: '#10B981',
      wickDownColor: '#EF4444',
    });

    chartApiRef.current = chart;
    candleSeriesRef.current = candleSeries;

    const handleVisibleChange = () => {
      requestAnimationFrame(drawOverlay);
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleVisibleChange);
    chart.subscribeCrosshairMove(handleVisibleChange);

    // Also listen to pointer/wheel events on container so Y-axis drags keep the horizontal mountain glued in real time
    const onInteract = () => requestAnimationFrame(drawOverlay);
    container.addEventListener('wheel', onInteract, { passive: true });
    container.addEventListener('pointermove', onInteract, { passive: true });
    container.addEventListener('pointerup', onInteract, { passive: true });

    const ro = new ResizeObserver(() => {
      if (!chartContainerRef.current || !chartApiRef.current) return;
      chartApiRef.current.applyOptions({
        width: chartContainerRef.current.clientWidth,
        height: chartContainerRef.current.clientHeight,
      });
      requestAnimationFrame(drawOverlay);
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      container.removeEventListener('wheel', onInteract);
      container.removeEventListener('pointermove', onInteract);
      container.removeEventListener('pointerup', onInteract);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleVisibleChange);
      chart.unsubscribeCrosshairMove(handleVisibleChange);
      chart.remove();
      chartApiRef.current = null;
      candleSeriesRef.current = null;
    };
  }, [isOpen, isDark, drawOverlay]);

  // Feed candles to Lightweight Charts whenever pool or timeframe updates
  useEffect(() => {
    const series = candleSeriesRef.current;
    const chart = chartApiRef.current;
    if (!series || !chart || chartCandles.length === 0) return;

    const samplePrice = chartCandles[chartCandles.length - 1]?.close ?? currentSpotPrice;
    const priceFmt = getChartPriceFormat(samplePrice);
    series.applyOptions({ priceFormat: priceFmt });

    const data: CandlestickData[] = [];
    let lastTime = -1;
    for (const c of chartCandles) {
      if (c.time <= lastTime) continue;
      lastTime = c.time;
      data.push({
        time: c.time as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      });
    }
    series.setData(data);
    chart.timeScale().fitContent();
    requestAnimationFrame(drawOverlay);
  }, [chartCandles, currentSpotPrice, drawOverlay]);

  // Redraw overlay whenever range bounds, liquidity mountain, or theme changes
  useEffect(() => {
    requestAnimationFrame(drawOverlay);
  }, [minPrice, maxPrice, poolProfile, showLiquidityMountain, mountainOpacity, isDark, drawOverlay]);

  // Direct pointer drag handlers for horizontal Min / Max / Whole-Band lines on the chart
  const startDrag = useCallback(
    (mode: 'min' | 'max' | 'band', clientY: number) => {
      dragStateRef.current = {
        mode,
        startY: clientY,
        startMin: minPrice,
        startMax: maxPrice,
      };
      setActiveDragMode(mode);

      const onMove = (e: PointerEvent) => {
        const container = chartContainerRef.current;
        const series = candleSeriesRef.current;
        const ds = dragStateRef.current;
        if (!container || !series || ds.mode === 'none') return;

        const rect = container.getBoundingClientRect();
        const localY = Math.max(4, Math.min(rect.height - 32, e.clientY - rect.top));
        const priceAtY = series.coordinateToPrice(localY);
        if (priceAtY === null || !Number.isFinite(priceAtY) || priceAtY <= 0) return;

        if (ds.mode === 'max') {
          const floor = Math.max(1e-18, ds.startMin * 1.0005);
          setMaxPrice(Math.max(floor, priceAtY));
        } else if (ds.mode === 'min') {
          const ceil = Math.max(1e-18, ds.startMax * 0.9995);
          setMinPrice(Math.max(1e-18, Math.min(ceil, priceAtY)));
        } else if (ds.mode === 'band') {
          const startLocalY = ds.startY - rect.top;
          const startPrice = series.coordinateToPrice(startLocalY);
          if (startPrice === null || !Number.isFinite(startPrice) || startPrice <= 0) return;
          const ratio = priceAtY / startPrice;
          if (!Number.isFinite(ratio) || ratio <= 0) return;
          const nextMin = Math.max(1e-18, ds.startMin * ratio);
          const nextMax = Math.max(nextMin * 1.0005, ds.startMax * ratio);
          setMinPrice(nextMin);
          setMaxPrice(nextMax);
        }
      };

      const onUp = () => {
        dragStateRef.current.mode = 'none';
        setActiveDragMode('none');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [minPrice, maxPrice]
  );

  const applySymmetricRangePct = useCallback(
    (pct: number) => {
      if (currentSpotPrice <= 0) return;
      const frac = pct / 100;
      setMinPrice(currentSpotPrice * (1 - frac));
      setMaxPrice(currentSpotPrice * (1 + frac));
    },
    [currentSpotPrice]
  );

  if (!isOpen) return null;

  const { geometry, windows } = simulation;
  const effectiveFeeTier = poolProfile?.feeTierPct ?? selectedPair.feeTierPct ?? 0.3;
  const effectiveTvl = poolProfile?.tvlUsd ?? selectedPair.liquidityUsd ?? 0;
  const effectiveVol24h = poolProfile?.volumeWindowsUsd?.h24 ?? selectedPair.volume24hUsd ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="فضای اختصاصی دکس پلاس - شبیه‌ساز لیکوییدیتی و کوه نقدینگی"
    >
      {/* Compact Top Workspace Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-white dark:bg-[#111622] border-b border-slate-200 dark:border-[#1E2636] shrink-0">
        {/* Right (RTL start): Brand + Pool Selector + Pool Stats */}
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <Droplets className="w-4 h-4 text-emerald-500" />
            <h1 className="text-sm font-bold text-slate-900 dark:text-white whitespace-nowrap">
              دکس پلاس
            </h1>
          </div>

          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/15 text-xs font-semibold text-slate-900 dark:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <span dir="ltr" className="font-mono-num">
              {selectedPair.displayPair}
            </span>
            <span className="text-[11px] font-normal text-emerald-700 dark:text-emerald-400">
              {selectedPair.chainLabel ?? selectedPair.chainId}
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
          </button>

          {/* Quiet Unboxed Pool Metadata */}
          <div className="hidden xl:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
            <span>
              قیمت:{' '}
              <strong dir="ltr" className="font-mono-num tabular-nums text-slate-900 dark:text-white">
                ${formatAssetPrice(currentSpotPrice)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              فی تایر:{' '}
              <strong dir="ltr" className="font-mono-num tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatFeeTierPct(effectiveFeeTier)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              TVL:{' '}
              <strong dir="ltr" className="font-mono-num tabular-nums text-slate-800 dark:text-slate-200">
                {formatCompactUsd(effectiveTvl)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              حجم ۲۴س:{' '}
              <strong dir="ltr" className="font-mono-num tabular-nums text-slate-800 dark:text-slate-200">
                {formatCompactUsd(effectiveVol24h)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={
                poolProfile?.source === 'onchain_v3'
                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                  : 'text-amber-600 dark:text-amber-400 font-medium'
              }
            >
              {poolProfile?.source === 'onchain_v3' ? 'داده واقعی آنچین V3' : 'عمق تخمینی'}
            </span>
          </div>
        </div>

        {/* Left (RTL end): Chart Timeframes + Mountain Toggle + Refresh + Close */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Chart Timeframe Switcher */}
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-[#1E2636]">
            {DEX_PLUS_TIMEFRAMES.map((tf) => (
              <button
                key={tf.id}
                type="button"
                onClick={() => setChartTf(tf.id)}
                className={`px-2 py-1 text-[11px] font-mono-num font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartTf === tf.id
                    ? 'bg-white dark:bg-[#1A2233] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowLiquidityMountain((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showLiquidityMountain
                ? 'border-sky-500/45 bg-sky-500/10 text-sky-700 dark:text-sky-400'
                : 'border-slate-200 dark:border-[#1E2636] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
            title="نمایش یا مخفی کردن کوه نقدینگی افقی در پس‌زمینه چارت"
          >
            {showLiquidityMountain ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>کوه نقدینگی</span>
          </button>

          <button
            type="button"
            onClick={() => void loadPoolData(selectedPair, chartTf, true)}
            disabled={isLoadingData}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingData ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">بروزرسانی</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setAdminRebalanceOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/50 bg-amber-500/15 hover:bg-amber-500/25 text-xs font-semibold text-amber-700 dark:text-amber-300 transition-colors whitespace-nowrap shrink-0"
              title="مدیریت نقدینگی و اتو ریبالانس یونی‌سواپ V3/V4 و پنکیک‌سواپ V3/Infinity (فقط مدیران)"
            >
              <Shield className="w-3.5 h-3.5" />
              <span>نقدینگی و اتو ریبالانس</span>
            </button>
          )}

          {onOpenOnMainChart && (
            <button
              type="button"
              onClick={() => {
                onOpenOnMainChart(selectedPair);
                onClose();
              }}
              className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-blue-500/50 hover:text-blue-600 dark:hover:text-blue-400 transition-colors whitespace-nowrap shrink-0"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>باز کردن در چارت اصلی</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-500/40 transition-colors whitespace-nowrap shrink-0"
          >
            <X className="w-4 h-4" />
            <span>بستن</span>
          </button>
        </div>
      </header>

      {/* Main Split Workspace: Interactive DEX Chart (Left/Center) + LP Fee Simulator Panel (Right) */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden relative">
        {/* Right-Side LP Control & Multi-Window Fee Calculator Panel (First in RTL flex = Right side) */}
        <aside className="w-full lg:w-[390px] xl:w-[410px] shrink-0 bg-white dark:bg-[#111622] border-b lg:border-b-0 lg:border-l border-slate-200 dark:border-[#1E2636] overflow-y-auto divide-y divide-slate-200/80 dark:divide-[#1E2636]">
          {/* Section 1: Deposit Amount */}
          <div className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                مبلغ لیکوییدیتی پول (USDT / USD)
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                فی استخر:{' '}
                <strong dir="ltr" className="font-mono-num text-emerald-600 dark:text-emerald-400">
                  {formatFeeTierPct(effectiveFeeTier)}
                </strong>
              </span>
            </div>

            <div className="relative">
              <span
                dir="ltr"
                className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono-num font-semibold text-slate-400"
              >
                USD
              </span>
              <input
                type="number"
                min={1}
                step="any"
                dir="ltr"
                value={depositInput}
                onChange={(e) => setDepositInput(e.target.value)}
                className="w-full pl-12 pr-3 py-2 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-sm font-mono-num font-bold text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                placeholder="1000"
              />
            </div>

            <div className="grid grid-cols-6 gap-1">
              {DEPOSIT_PRESETS.map((amt) => {
                const active = Math.abs(depositUsd - amt) < 0.01;
                return (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setDepositInput(String(amt))}
                    className={`py-1.5 text-[11px] font-mono-num font-medium rounded-md border transition-colors whitespace-nowrap ${
                      active
                        ? 'border-emerald-500 bg-emerald-600 text-white'
                        : 'border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300 hover:border-emerald-500/40'
                    }`}
                  >
                    ${amt >= 1000 ? `${amt / 1000}k` : amt}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section 2: Horizontal Price Range Controls */}
          <div className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                بازه افقی لیکوییدیتی (قابل کشیدن روی چارت)
              </span>
              <button
                type="button"
                onClick={() => applySymmetricRangePct(5)}
                className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                بازنشانی ±5%
              </button>
            </div>

            {/* Quick Width Presets */}
            <div className="flex flex-wrap gap-1">
              {RANGE_WIDTH_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => applySymmetricRangePct(preset.pct)}
                  className="px-2 py-1 text-[11px] font-mono-num font-medium rounded-md border border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-emerald-500/50 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors whitespace-nowrap"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {/* Min / Max Exact Inputs */}
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-amber-600 dark:text-amber-400 font-medium">کف بازه (Min)</span>
                  <span dir="ltr" className="font-mono-num text-slate-500 dark:text-slate-400">
                    {geometry.downPct >= 0 ? '+' : ''}
                    {geometry.downPct.toFixed(1)}%
                  </span>
                </div>
                <input
                  type="number"
                  step="any"
                  dir="ltr"
                  value={Number.isFinite(minPrice) && minPrice > 0 ? Number(minPrice.toPrecision(6)) : ''}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v > 0) setMinPrice(v);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-amber-500/40 bg-slate-50 dark:bg-[#0B0F17] text-xs font-mono-num font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
                />
              </label>

              <label className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-emerald-600 dark:text-emerald-400 font-medium">سقف بازه (Max)</span>
                  <span dir="ltr" className="font-mono-num text-slate-500 dark:text-slate-400">
                    {geometry.upPct >= 0 ? '+' : ''}
                    {geometry.upPct.toFixed(1)}%
                  </span>
                </div>
                <input
                  type="number"
                  step="any"
                  dir="ltr"
                  value={Number.isFinite(maxPrice) && maxPrice > 0 ? Number(maxPrice.toPrecision(6)) : ''}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v > 0) setMaxPrice(v);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-emerald-500/40 bg-slate-50 dark:bg-[#0B0F17] text-xs font-mono-num font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                />
              </label>
            </div>

            {/* Position Status + Capital Efficiency + Token Composition */}
            <div className="space-y-2 pt-1 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">وضعیت فعلی قیمت</span>
                <span
                  className={
                    geometry.rangeStatus === 'in_range'
                      ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                      : 'font-semibold text-rose-600 dark:text-rose-400'
                  }
                >
                  {geometry.rangeStatus === 'in_range'
                    ? 'داخل بازه · در حال کسب فی'
                    : geometry.rangeStatus === 'below_range'
                      ? 'زیر بازه (۱۰۰٪ توکن پایه · فی صفر)'
                      : 'بالای بازه (۱۰۰٪ توکن دوم · فی صفر)'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <div className="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200/80 dark:border-[#1E2636]">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">بهره‌وری سرمایه (V3)</div>
                  <div dir="ltr" className="text-sm font-mono-num font-bold text-slate-900 dark:text-white mt-0.5 text-right">
                    {geometry.capitalEfficiency.toFixed(1)}x
                  </div>
                </div>
                <div className="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200/80 dark:border-[#1E2636]">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">سهم لحظه‌ای از فی</div>
                  <div dir="ltr" className="text-sm font-mono-num font-bold text-emerald-600 dark:text-emerald-400 mt-0.5 text-right">
                    {geometry.spotFeeSharePct >= 0.01
                      ? `${geometry.spotFeeSharePct.toFixed(3)}%`
                      : `${geometry.spotFeeSharePct.toFixed(5)}%`}
                  </div>
                </div>
              </div>

              {/* Base / Quote Deposit Split Bar */}
              <div className="space-y-1 pt-0.5">
                <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                  <span>
                    {selectedPair.baseSymbol}:{' '}
                    <strong dir="ltr" className="font-mono-num">
                      {geometry.basePct.toFixed(0)}% ({formatUsdPrecise(geometry.baseUsd)})
                    </strong>
                  </span>
                  <span>
                    {selectedPair.quoteSymbol}:{' '}
                    <strong dir="ltr" className="font-mono-num">
                      {geometry.quotePct.toFixed(0)}% ({formatUsdPrecise(geometry.quoteUsd)})
                    </strong>
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full overflow-hidden bg-slate-200 dark:bg-[#1E2636] flex">
                  <div
                    className="h-full bg-emerald-500"
                    style={{ width: `${Math.max(0, Math.min(100, geometry.basePct))}%` }}
                  />
                  <div
                    className="h-full bg-sky-500"
                    style={{ width: `${Math.max(0, Math.min(100, geometry.quotePct))}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Multi-Window Estimated Fee Earnings (5m, 10m, 15m, 30m, 60m, 24h) */}
          <div className="p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold text-slate-900 dark:text-white">
                سود فی تخمینی روی {formatUsdPrecise(depositUsd)} لیکوییدیتی
              </h2>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                بر اساس کندل ۱دقیقه و کوه نقدینگی
              </span>
            </div>

            <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-[#1E2636]">
              <table className="w-full text-[11px] text-right border-collapse">
                <thead className="bg-slate-100/90 dark:bg-[#0B0F17] border-b border-slate-200 dark:border-[#1E2636] text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-2 px-2.5 font-medium">بازه زمانی</th>
                    <th className="py-2 px-2 text-left font-medium">سود فی ($)</th>
                    <th className="py-2 px-2 text-left font-medium">بازده / APR</th>
                    <th className="py-2 px-2.5 text-left font-medium">داخل بازه</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-[#1E2636]">
                  {windows.map((w) => (
                    <tr
                      key={w.id}
                      className="hover:bg-slate-50 dark:hover:bg-[#141B29] transition-colors"
                    >
                      <td className="py-2.5 px-2.5">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          {w.labelFa}
                        </div>
                        <div dir="ltr" className="text-[10px] font-mono-num text-slate-400 text-right">
                          Vol: {formatCompactUsd(w.windowVolumeUsd)}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-left font-mono-num tabular-nums" dir="ltr">
                        <div
                          className={`text-xs font-bold ${
                            w.userFeesUsd > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          +{formatUsdPrecise(w.userFeesUsd)}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-left font-mono-num tabular-nums" dir="ltr">
                        <div className="text-slate-800 dark:text-slate-200 font-medium">
                          {w.roiPct >= 0.01 ? `${w.roiPct.toFixed(2)}%` : `${w.roiPct.toFixed(4)}%`}
                        </div>
                        <div className="text-[10px] text-emerald-600/90 dark:text-emerald-400/90">
                          APR {formatAprPct(w.projectedAprPct)}
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 text-left font-mono-num tabular-nums" dir="ltr">
                        <span
                          className={
                            w.inRangePct >= 75
                              ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                              : w.inRangePct > 0
                                ? 'font-semibold text-amber-600 dark:text-amber-400'
                                : 'text-rose-500'
                          }
                        >
                          {w.inRangePct.toFixed(0)}%
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Section 4: Background Mountain Opacity + IL Risk Summary */}
          <div className="p-4 space-y-3 text-xs">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  شفافیت کوه نقدینگی پس‌زمینه
                </span>
                <span dir="ltr" className="font-mono-num">
                  {Math.round(mountainOpacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.2}
                max={1}
                step={0.05}
                value={mountainOpacity}
                onChange={(e) => setMountainOpacity(Number(e.target.value))}
                className="w-full accent-sky-500 cursor-pointer"
              />
            </div>

            <div className="pt-2 border-t border-slate-200/70 dark:border-[#1E2636] space-y-1 text-[11px] text-slate-500 dark:text-slate-400">
              <div className="flex items-center justify-between">
                <span>ضرر ناپایدار (IL) در کف بازه:</span>
                <span dir="ltr" className="font-mono-num font-medium text-rose-500">
                  {geometry.ilAtMinPct.toFixed(2)}%
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>ضرر ناپایدار (IL) در سقف بازه:</span>
                <span dir="ltr" className="font-mono-num font-medium text-rose-500">
                  {geometry.ilAtMaxPct.toFixed(2)}%
                </span>
              </div>
              <p className="pt-1.5 text-[10px] leading-relaxed text-slate-400 dark:text-slate-500">
                {poolProfile?.source === 'onchain_v3'
                  ? `کوه نقدینگی از تیک‌های واقعی قرارداد استخر (${poolProfile.protocolLabel}) روی شبکه ${selectedPair.chainLabel ?? selectedPair.chainId} خوانده شده است.`
                  : 'این استخر تیک V3 آنلاین ندارد؛ کوه نقدینگی و سهم فی بر اساس TVL و حجم واقعی استخر تخمین زده شده‌اند.'}
              </p>
            </div>
          </div>
        </aside>

        {/* Interactive Full-Height DEX Chart + Faint Horizontal Liquidity Mountain + Draggable Horizontal Range */}
        <main className="flex-1 min-w-0 min-h-[380px] relative bg-white dark:bg-[#0B0F17] overflow-hidden">
          <div ref={chartContainerRef} className="w-full h-full" />

          {/* Faint Horizontal Liquidity Mountain + Shaded Band Canvas Overlay */}
          <canvas
            ref={overlayCanvasRef}
            className="absolute inset-0 w-full h-full pointer-events-none z-10"
          />

          {/* Interactive Draggable Upper Horizontal Line (Max Price) */}
          <div
            ref={maxHandleRef}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              startDrag('max', e.clientY);
            }}
            className={`absolute top-0 left-0 z-20 h-[24px] hidden items-center justify-start pl-3 cursor-ns-resize select-none ${
              activeDragMode === 'max' ? 'opacity-100' : 'opacity-95 hover:opacity-100'
            }`}
            title="بکشید تا سقف بازه لیکوییدیتی جابه‌جا شود"
          >
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-emerald-600 text-white text-[11px] font-medium shadow-sm whitespace-nowrap">
              <span>سقف بازه</span>
              <span dir="ltr" className="font-mono-num font-bold">
                ${formatAssetPrice(Math.max(minPrice, maxPrice))}
              </span>
              <span dir="ltr" className="font-mono-num text-[10px] opacity-90">
                ({geometry.upPct >= 0 ? '+' : ''}
                {geometry.upPct.toFixed(1)}%)
              </span>
            </span>
          </div>

          {/* Interactive Draggable Lower Horizontal Line (Min Price) */}
          <div
            ref={minHandleRef}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              startDrag('min', e.clientY);
            }}
            className={`absolute top-0 left-0 z-20 h-[24px] hidden items-center justify-start pl-3 cursor-ns-resize select-none ${
              activeDragMode === 'min' ? 'opacity-100' : 'opacity-95 hover:opacity-100'
            }`}
            title="بکشید تا کف بازه لیکوییدیتی جابه‌جا شود"
          >
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-amber-600 text-white text-[11px] font-medium shadow-sm whitespace-nowrap">
              <span>کف بازه</span>
              <span dir="ltr" className="font-mono-num font-bold">
                ${formatAssetPrice(Math.min(minPrice, maxPrice))}
              </span>
              <span dir="ltr" className="font-mono-num text-[10px] opacity-90">
                ({geometry.downPct >= 0 ? '+' : ''}
                {geometry.downPct.toFixed(1)}%)
              </span>
            </span>
          </div>

          {/* Interactive Center-Band Grip to Shift Entire Horizontal Range Up/Down */}
          <button
            ref={bandHandleRef}
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              startDrag('band', e.clientY);
            }}
            className="absolute top-0 left-0 z-20 hidden items-center gap-1 px-2 py-0.5 rounded border border-emerald-500/40 bg-white/90 dark:bg-[#111622]/90 text-[10px] font-medium text-emerald-700 dark:text-emerald-300 shadow-xs cursor-grab active:cursor-grabbing select-none backdrop-blur-xs"
            title="جابه‌جایی کل بازه لیکوییدیتی به بالا یا پایین"
          >
            <GripHorizontal className="w-3 h-3" />
            <span>جابه‌جایی بازه</span>
          </button>

          {/* Subtle Loading / Error Notice */}
          {isLoadingData && chartCandles.length === 0 && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-white/70 dark:bg-[#0B0F17]/75 backdrop-blur-xs">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                <RefreshCw className="w-4 h-4 animate-spin text-emerald-500" />
                <span>در حال بارگذاری چارت و کوه نقدینگی آنچین استخر...</span>
              </div>
            </div>
          )}

          {loadError && !isLoadingData && (
            <div className="absolute bottom-10 left-4 z-30 px-3 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-600 dark:text-rose-400">
              {loadError}
            </div>
          )}
        </main>

        {/* Full-Screen DEX-Only Coin Selector (Identical to Main SymbolSearchModal, Strictly DEX) */}
        <SymbolSearchModal
          isOpen={pickerOpen}
          activePair={selectedPair}
          onClose={() => setPickerOpen(false)}
          onSelectPair={(pair) => {
            rangeInitializedForPairRef.current = '';
            setSelectedPair(pair);
            setPickerOpen(false);
          }}
          dexOnly
        />

        {/* Strictly Admin-Only LP Liquidity & Auto-Rebalance Modal (Uniswap V3/V4 + PancakeSwap V3/Infinity) */}
        {isAdmin && (
          <AdminDexRebalanceModal
            isOpen={adminRebalanceOpen}
            isAdmin={isAdmin}
            onClose={() => setAdminRebalanceOpen(false)}
            selectedPair={selectedPair}
            poolProfile={poolProfile}
            currentSpotPrice={currentSpotPrice}
            minPrice={minPrice}
            maxPrice={maxPrice}
            depositUsd={depositUsd}
            baseUsd={geometry.baseUsd}
            quoteUsd={geometry.quoteUsd}
            connectedWallet={connectedWallet}
            onOpenWalletModal={onOpenWalletModal}
          />
        )}
      </div>
    </div>
  );
}
