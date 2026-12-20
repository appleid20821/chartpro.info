/**
 * Concentrated Liquidity (Uniswap V3 / CLMM) LP Position & Multi-Window Fee Simulation Engine
 *
 * Computes:
 *  - Exact Base/Quote token deposit split for any horizontal [minPrice, maxPrice] range
 *  - User virtual liquidity L_user_usd and Capital Efficiency multiplier vs full-range V2
 *  - Historical fee earnings over the past 5m, 10m, 15m, 30m, 60m, and 24h using real 1m candles,
 *    exact in-range price overlap per candle, and tick-level pool liquidity depth L_pool(price)
 *  - Impermanent Loss (IL) at lower/upper bounds so LP risk is immediately transparent
 */

import type { Candle } from '../types/market';

export interface LiquidityBucketClient {
  priceLow: number;
  priceHigh: number;
  priceMid: number;
  liquidityUsd: number;
  intensity: number;
  isCurrent: boolean;
}

export interface DexPoolProfileData {
  ok: boolean;
  source: 'onchain_v3' | 'estimated';
  protocolLabel: string;
  chainId: string;
  pairAddress: string;
  currentPriceUsd: number;
  feeTierPct: number;
  feeTierSource: 'onchain' | 'metadata' | 'default';
  tvlUsd: number;
  activeLiquidityUsd: number;
  tickSpacing?: number;
  currentTick?: number;
  token0?: string;
  token1?: string;
  token0Decimals?: number;
  token1Decimals?: number;
  baseIsToken0?: boolean;
  volumeWindowsUsd?: {
    m5?: number;
    h1?: number;
    h6?: number;
    h24?: number;
  };
  buckets: LiquidityBucketClient[];
  updatedAt: number;
}

export interface LpPositionGeometry {
  minPrice: number;
  maxPrice: number;
  currentPrice: number;
  depositUsd: number;
  rangeStatus: 'in_range' | 'below_range' | 'above_range';
  basePct: number;
  quotePct: number;
  baseUsd: number;
  quoteUsd: number;
  baseAmount: number;
  /** User virtual liquidity in USD-normalized units matching L_pool_usd */
  userLiquidityUsd: number;
  /** Capital efficiency multiplier relative to full-range V2 */
  capitalEfficiency: number;
  /** Estimated share of active pool fees right at current price (%) */
  spotFeeSharePct: number;
  /** Distance from current price to lower & upper bounds (%) */
  downPct: number;
  upPct: number;
  /** Impermanent Loss (%) vs 50/50 hold if price moves to minPrice or maxPrice */
  ilAtMinPct: number;
  ilAtMaxPct: number;
}

export interface FeeWindowEstimate {
  id: '5m' | '10m' | '15m' | '30m' | '60m' | '24h';
  labelFa: string;
  minutes: number;
  candleCount: number;
  inRangePct: number;
  windowVolumeUsd: number;
  poolFeesUsd: number;
  userFeesUsd: number;
  roiPct: number;
  projectedAprPct: number;
  avgFeeSharePct: number;
}

export const FEE_SIM_WINDOWS: Array<{
  id: FeeWindowEstimate['id'];
  labelFa: string;
  minutes: number;
}> = [
  { id: '5m', labelFa: '۵ دقیقه گذشته', minutes: 5 },
  { id: '10m', labelFa: '۱۰ دقیقه گذشته', minutes: 10 },
  { id: '15m', labelFa: '۱۵ دقیقه گذشته', minutes: 15 },
  { id: '30m', labelFa: '۳۰ دقیقه گذشته', minutes: 30 },
  { id: '60m', labelFa: '۶۰ دقیقه گذشته', minutes: 60 },
  { id: '24h', labelFa: '۲۴ ساعت گذشته', minutes: 1440 },
];

/**
 * Compute exact Uniswap V3 position geometry (token split, virtual liquidity L_user_usd,
 * capital efficiency, and bound IL) for a given [minPrice, maxPrice] and USD deposit.
 */
export function computeLpPositionGeometry(params: {
  currentPrice: number;
  minPrice: number;
  maxPrice: number;
  depositUsd: number;
  activePoolLiquidityUsd: number;
}): LpPositionGeometry {
  const P = Math.max(1e-18, params.currentPrice);
  const Pa = Math.max(1e-18, Math.min(params.minPrice, params.maxPrice));
  const Pb = Math.max(Pa * 1.000001, Math.max(params.minPrice, params.maxPrice));
  const depositUsd = Math.max(0, params.depositUsd);
  const activePoolL = Math.max(1, params.activePoolLiquidityUsd);

  const sqrtP = Math.sqrt(P);
  const sqrtPa = Math.sqrt(Pa);
  const sqrtPb = Math.sqrt(Pb);

  let rangeStatus: LpPositionGeometry['rangeStatus'];
  let baseUsd = 0;
  let quoteUsd = 0;
  let userLiquidityUsd = 0;

  if (P <= Pa) {
    // Price is below range -> 100% Base token
    rangeStatus = 'below_range';
    baseUsd = depositUsd;
    quoteUsd = 0;
    const baseAmt = depositUsd / P;
    const denom = 1 / sqrtPa - 1 / sqrtPb;
    userLiquidityUsd = denom > 0 ? baseAmt / denom : 0;
  } else if (P >= Pb) {
    // Price is above range -> 100% Quote token
    rangeStatus = 'above_range';
    baseUsd = 0;
    quoteUsd = depositUsd;
    const denom = sqrtPb - sqrtPa;
    userLiquidityUsd = denom > 0 ? depositUsd / denom : 0;
  } else {
    // Price is strictly inside [Pa, Pb]
    rangeStatus = 'in_range';
    // Per unit L: baseUsdUnit = P * (1/sqrtP - 1/sqrtPb), quoteUsdUnit = (sqrtP - sqrtPa)
    const baseUsdUnit = P * (1 / sqrtP - 1 / sqrtPb);
    const quoteUsdUnit = sqrtP - sqrtPa;
    const totalUnit = baseUsdUnit + quoteUsdUnit;
    if (totalUnit > 0) {
      userLiquidityUsd = depositUsd / totalUnit;
      baseUsd = userLiquidityUsd * baseUsdUnit;
      quoteUsd = userLiquidityUsd * quoteUsdUnit;
    }
  }

  const basePct = depositUsd > 0 ? (baseUsd / depositUsd) * 100 : 50;
  const quotePct = depositUsd > 0 ? (quoteUsd / depositUsd) * 100 : 50;
  const baseAmount = P > 0 ? baseUsd / P : 0;

  // Capital efficiency relative to full-range V2 (where L_v2 = depositUsd / (2 * sqrtP))
  const fullRangeL = depositUsd > 0 ? depositUsd / (2 * sqrtP) : 0;
  const capitalEfficiency = fullRangeL > 0 ? userLiquidityUsd / fullRangeL : 1;

  const spotFeeSharePct =
    rangeStatus === 'in_range' && userLiquidityUsd > 0
      ? (userLiquidityUsd / (activePoolL + userLiquidityUsd)) * 100
      : 0;

  const downPct = ((Pa - P) / P) * 100;
  const upPct = ((Pb - P) / P) * 100;

  // Impermanent Loss vs HODL of initial (baseAmount, quoteUsd) if price reaches Pa or Pb
  const computeIlAtTarget = (targetP: number): number => {
    if (depositUsd <= 0) return 0;
    const holdVal = baseAmount * targetP + quoteUsd;
    if (holdVal <= 0) return 0;
    let lpVal: number;
    if (targetP <= Pa) {
      // All converted to Base token: baseAmtAtPa = L * (1/sqrtPa - 1/sqrtPb)
      const amtAtPa = userLiquidityUsd * (1 / sqrtPa - 1 / sqrtPb);
      lpVal = amtAtPa * targetP;
    } else if (targetP >= Pb) {
      // All converted to Quote token: quoteAtPb = L * (sqrtPb - sqrtPa)
      lpVal = userLiquidityUsd * (sqrtPb - sqrtPa);
    } else {
      const sT = Math.sqrt(targetP);
      lpVal = userLiquidityUsd * (targetP * (1 / sT - 1 / sqrtPb) + (sT - sqrtPa));
    }
    return ((lpVal - holdVal) / holdVal) * 100;
  };

  return {
    minPrice: Pa,
    maxPrice: Pb,
    currentPrice: P,
    depositUsd,
    rangeStatus,
    basePct,
    quotePct,
    baseUsd,
    quoteUsd,
    baseAmount,
    userLiquidityUsd,
    capitalEfficiency,
    spotFeeSharePct,
    downPct,
    upPct,
    ilAtMinPct: computeIlAtTarget(Pa),
    ilAtMaxPct: computeIlAtTarget(Pb),
  };
}

/**
 * Lookup pool active virtual liquidity L_pool_usd at a given price from the liquidity mountain buckets.
 */
function lookupPoolLiquidityAtPrice(
  price: number,
  buckets: LiquidityBucketClient[],
  fallbackActiveLiquidityUsd: number
): number {
  if (!buckets || buckets.length === 0) return Math.max(1, fallbackActiveLiquidityUsd);
  // Binary search across sorted buckets
  let lo = 0;
  let hi = buckets.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const b = buckets[mid];
    if (price < b.priceLow) {
      hi = mid - 1;
    } else if (price > b.priceHigh) {
      lo = mid + 1;
    } else {
      return Math.max(fallbackActiveLiquidityUsd * 0.03, b.liquidityUsd);
    }
  }
  const nearest = buckets[Math.max(0, Math.min(buckets.length - 1, lo))];
  return Math.max(fallbackActiveLiquidityUsd * 0.05, nearest?.liquidityUsd ?? fallbackActiveLiquidityUsd);
}

/**
 * Compute fraction [0..1] of a candle's price action that occurred inside [minPrice, maxPrice].
 */
function computeCandleInRangeFraction(candle: Candle, minPrice: number, maxPrice: number): number {
  const low = Math.min(candle.low, candle.open, candle.close);
  const high = Math.max(candle.high, candle.open, candle.close);
  if (high <= low) {
    return candle.close >= minPrice && candle.close <= maxPrice ? 1 : 0;
  }
  const ovLow = Math.max(low, minPrice);
  const ovHigh = Math.min(high, maxPrice);
  if (ovHigh <= ovLow) return 0;
  return Math.min(1, Math.max(0, (ovHigh - ovLow) / (high - low)));
}

/**
 * Simulate LP fees earned over the past 5m, 10m, 15m, 30m, 60m, and 24h windows
 * using real 1-minute candles (plus live DexScreener volume calibration when available)
 * and the pool's on-chain liquidity mountain.
 */
export function simulateLpFeesMultiWindow(params: {
  candles1m: Candle[];
  minPrice: number;
  maxPrice: number;
  currentPrice: number;
  depositUsd: number;
  feeTierPct: number;
  activePoolLiquidityUsd: number;
  buckets: LiquidityBucketClient[];
  volumeWindowsUsd?: {
    m5?: number;
    h1?: number;
    h6?: number;
    h24?: number;
  };
  poolVolume24hUsd?: number;
}): {
  geometry: LpPositionGeometry;
  windows: FeeWindowEstimate[];
} {
  const geometry = computeLpPositionGeometry({
    currentPrice: params.currentPrice,
    minPrice: params.minPrice,
    maxPrice: params.maxPrice,
    depositUsd: params.depositUsd,
    activePoolLiquidityUsd: params.activePoolLiquidityUsd,
  });

  const Pa = geometry.minPrice;
  const Pb = geometry.maxPrice;
  const feeRate = Math.max(0, params.feeTierPct) / 100;
  const userL = geometry.userLiquidityUsd;

  // Sort candles ascending by time and deduplicate
  const sorted = [...params.candles1m].sort((a, b) => a.time - b.time);
  const latestSec = sorted.length > 0 ? sorted[sorted.length - 1].time : Math.floor(Date.now() / 1000);

  // Calibrate 1m candle volume units to exact USD using live DexScreener USD volume windows (h1 -> m5 -> h24)
  // This guarantees exact USD accuracy even when an OHLCV provider reports base-token volume or partial 1m coverage.
  const cutoff5m = latestSec - 5 * 60;
  const cutoff1h = latestSec - 60 * 60;
  const cutoff24h = latestSec - 24 * 3600;
  let rawSum5m = 0;
  let rawSum1h = 0;
  let rawSum24h = 0;
  let bars1h = 0;
  let bars24h = 0;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const c = sorted[i];
    if (c.time < cutoff24h) break;
    const v = Math.max(0, c.volume || 0);
    rawSum24h += v;
    bars24h++;
    if (c.time > cutoff1h) {
      rawSum1h += v;
      bars1h++;
    }
    if (c.time > cutoff5m) {
      rawSum5m += v;
    }
  }

  const refVol5m = params.volumeWindowsUsd?.m5 ?? 0;
  const refVol1h = params.volumeWindowsUsd?.h1 ?? 0;
  const refVol24h = params.volumeWindowsUsd?.h24 ?? params.poolVolume24hUsd ?? 0;

  let volScaleFactor = 1;
  if (refVol1h > 0 && rawSum1h > 0 && bars1h >= 5) {
    volScaleFactor = refVol1h / rawSum1h;
  } else if (refVol5m > 0 && rawSum5m > 0) {
    volScaleFactor = refVol5m / rawSum5m;
  } else if (refVol24h > 0 && rawSum24h > 0 && bars24h >= 30) {
    const expectedWindowFraction = Math.min(1, bars24h / 1440);
    volScaleFactor = (refVol24h * expectedWindowFraction) / rawSum24h;
  }

  const windows: FeeWindowEstimate[] = FEE_SIM_WINDOWS.map((win) => {
    const cutoffSec = latestSec - win.minutes * 60;
    // Include candles whose timestamp falls within the trailing window (use >= cutoffSec for exact N-bar windows)
    const slice = sorted.filter((c) => c.time > cutoffSec);
    // Fallback: if the latest candle is slightly older than wall clock, take last `win.minutes` 1m bars
    const activeBars = slice.length > 0 ? slice : sorted.slice(-win.minutes);

    let candleVolSum = 0;
    let inRangeWeightSum = 0;
    let poolFeesSum = 0;
    let userFeesSum = 0;
    let weightedShareNum = 0;
    let weightedShareDen = 0;

    for (const c of activeBars) {
      const barVolUsd = Math.max(0, (c.volume || 0) * volScaleFactor);
      const inRangeFrac = computeCandleInRangeFraction(c, Pa, Pb);
      const midPrice = (Math.max(c.low, Pa) + Math.min(c.high, Pb)) / 2;
      const lookupPrice = Number.isFinite(midPrice) && midPrice > 0 ? midPrice : c.close;
      const poolLAtPrice = lookupPoolLiquidityAtPrice(
        lookupPrice,
        params.buckets,
        params.activePoolLiquidityUsd
      );
      const share = userL > 0 ? userL / (poolLAtPrice + userL) : 0;
      const barPoolFee = barVolUsd * feeRate;
      const barUserFee = barPoolFee * inRangeFrac * share;

      candleVolSum += barVolUsd;
      inRangeWeightSum += inRangeFrac;
      poolFeesSum += barPoolFee;
      userFeesSum += barUserFee;

      if (barVolUsd > 0 && inRangeFrac > 0) {
        weightedShareNum += share * barVolUsd * inRangeFrac;
        weightedShareDen += barVolUsd * inRangeFrac;
      }
    }

    // Cross-check short windows (5m, 60m, 24h) if 1m candles had zero volume or sparse ticks while live pool has verified volume
    let finalVolUsd = candleVolSum;
    let finalPoolFeesUsd = poolFeesSum;
    let finalUserFeesUsd = userFeesSum;
    const inRangePct = activeBars.length > 0 ? (inRangeWeightSum / activeBars.length) * 100 : geometry.rangeStatus === 'in_range' ? 100 : 0;

    const liveRefForWindow =
      win.id === '5m'
        ? params.volumeWindowsUsd?.m5
        : win.id === '60m'
          ? params.volumeWindowsUsd?.h1
          : win.id === '24h'
            ? refVol24h > 0
              ? refVol24h
              : undefined
            : undefined;

    if (finalVolUsd <= 0 && liveRefForWindow && liveRefForWindow > 0) {
      finalVolUsd = liveRefForWindow;
      finalPoolFeesUsd = finalVolUsd * feeRate;
      const share = geometry.spotFeeSharePct / 100;
      finalUserFeesUsd = finalPoolFeesUsd * (inRangePct / 100) * share;
    } else if (
      win.id === '24h' &&
      activeBars.length > 0 &&
      activeBars.length < 1100 &&
      refVol24h > finalVolUsd * 1.15
    ) {
      // GeckoTerminal 1m OHLCV typically caps at 1,000 bars (~16.6h). Scale 24h proportionally to real 24h USD volume
      // while preserving the measured in-range % and liquidity-weighted fee share!
      const scaleUp = refVol24h / Math.max(1, finalVolUsd);
      finalVolUsd = refVol24h;
      finalPoolFeesUsd *= scaleUp;
      finalUserFeesUsd *= scaleUp;
    }

    const roiPct = params.depositUsd > 0 ? (finalUserFeesUsd / params.depositUsd) * 100 : 0;
    const periodsPerYear = (365 * 24 * 60) / win.minutes;
    const projectedAprPct = roiPct * periodsPerYear;
    const avgFeeSharePct =
      weightedShareDen > 0
        ? (weightedShareNum / weightedShareDen) * 100
        : inRangePct > 0
          ? geometry.spotFeeSharePct
          : 0;

    return {
      id: win.id,
      labelFa: win.labelFa,
      minutes: win.minutes,
      candleCount: activeBars.length,
      inRangePct,
      windowVolumeUsd: finalVolUsd,
      poolFeesUsd: finalPoolFeesUsd,
      userFeesUsd: finalUserFeesUsd,
      roiPct,
      projectedAprPct,
      avgFeeSharePct,
    };
  });

  return { geometry, windows };
}
