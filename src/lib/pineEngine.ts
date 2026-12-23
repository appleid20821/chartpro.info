import type {
  BacktestResult,
  BacktestSettings,
  Candle,
  ChartMarker,
  LiquidationEvent,
  LockedRiskExit,
  MarginMode,
  PlotLine,
  TradeRecord,
} from '../types/market.ts';
import type { PineScriptKind, PineScriptVersion } from '../types/access.ts';
import {
  extractPineFunctions,
  resolveRuntimePineLibrary,
  splitTopLevelCommaStatements,
  type ParsedPineFunctionDef,
} from './pineLibraryRegistry.ts';
import {
  getActiveEntryCandleRules,
  normalizeEntryCandleFilterLogic,
} from './entryCandleFilter.ts';
import { normalizeEntryFilters } from './entryFilters.ts';

type SeriesVal = Float64Array; // length === candles.length, NaN for unavailable
type BoolSeries = Uint8Array; // 0 or 1 for compact memory & speed at 300k bars

interface StrategyAction {
  type: 'entry_long' | 'entry_short' | 'close' | 'close_all';
  condition: BoolSeries;
  label: string;
}

const COLOR_MAP: Record<string, string> = {
  'color.blue': '#3B82F6',
  'color.aqua': '#06B6D4',
  'color.teal': '#14B8A6',
  'color.green': '#10B981',
  'color.lime': '#84CC16',
  'color.yellow': '#EAB308',
  'color.orange': '#F59E0B',
  'color.red': '#F43F5E',
  'color.purple': '#A855F7',
  'color.fuchsia': '#D946EF',
  'color.gray': '#94A3B8',
  'color.silver': '#CBD5E1',
  'color.white': '#F8FAFC',
  'color.black': '#0F172A',
  'color.maroon': '#9F1239',
  'color.navy': '#1E3A8A',
  'color.olive': '#65A30D',
  // Legacy Pine Script v2/v3 bare color names
  blue: '#3B82F6',
  aqua: '#06B6D4',
  teal: '#14B8A6',
  green: '#10B981',
  lime: '#84CC16',
  yellow: '#EAB308',
  orange: '#F59E0B',
  red: '#F43F5E',
  purple: '#A855F7',
  fuchsia: '#D946EF',
  gray: '#94A3B8',
  silver: '#CBD5E1',
  white: '#F8FAFC',
  black: '#0F172A',
  maroon: '#9F1239',
  navy: '#1E3A8A',
  olive: '#65A30D',
};

const MAX_PINE_CALL_DEPTH = 16;

// ---------------- High-Speed Float64 Technical Indicators (300k+ bars) ----------------

function calcSMA(src: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const out = new Float64Array(n);
  out.fill(NaN);
  const len = Math.max(1, Math.round(length));

  // Exact direct sum for small windows (e.g. BB 20) prevents floating-point drift across different history depths
  if (len <= 64) {
    for (let i = len - 1; i < n; i++) {
      let sum = 0;
      let valid = true;
      for (let j = i - len + 1; j <= i; j++) {
        const v = src[j];
        if (v !== v) {
          valid = false;
          break;
        }
        sum += v;
      }
      if (valid) out[i] = sum / len;
    }
    return out;
  }

  let sum = 0;
  let validCount = 0;

  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (v === v) {
      sum += v;
      validCount++;
    }
    if (i >= len) {
      const old = src[i - len];
      if (old === old) {
        sum -= old;
        validCount--;
      }
    }
    // Periodically re-center sliding sum to prevent cumulative floating-point drift on long histories
    if (i >= len - 1 && (i & 255) === 0) {
      sum = 0;
      validCount = 0;
      for (let j = i - len + 1; j <= i; j++) {
        const x = src[j];
        if (x === x) {
          sum += x;
          validCount++;
        }
      }
    }
    if (i >= len - 1 && validCount === len) {
      out[i] = sum / len;
    }
  }
  return out;
}

function calcEMA(src: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const out = new Float64Array(n);
  out.fill(NaN);
  const len = Math.max(1, Math.round(length));
  const k = 2 / (len + 1);
  const oneMinusK = 1 - k;

  let startIdx = -1;
  let seedSum = 0;
  let count = 0;

  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (v !== v) {
      seedSum = 0;
      count = 0;
      continue;
    }
    seedSum += v;
    count++;
    if (count === len) {
      startIdx = i;
      out[i] = seedSum / len;
      break;
    }
  }

  if (startIdx === -1) return out;
  for (let i = startIdx + 1; i < n; i++) {
    const v = src[i];
    out[i] = v !== v ? out[i - 1] : v * k + out[i - 1] * oneMinusK;
  }
  return out;
}

function calcRMA(src: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const out = new Float64Array(n);
  out.fill(NaN);
  const len = Math.max(1, Math.round(length));
  const alpha = 1 / len;
  const oneMinusA = 1 - alpha;

  let startIdx = -1;
  let seedSum = 0;
  let count = 0;

  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (v !== v) continue;
    seedSum += v;
    count++;
    if (count === len) {
      startIdx = i;
      out[i] = seedSum / len;
      break;
    }
  }

  if (startIdx === -1) return out;
  for (let i = startIdx + 1; i < n; i++) {
    const v = src[i];
    out[i] = alpha * (v !== v ? 0 : v) + oneMinusA * out[i - 1];
  }
  return out;
}

function calcRSI(src: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const gains = new Float64Array(n);
  const losses = new Float64Array(n);
  gains.fill(NaN);
  losses.fill(NaN);

  for (let i = 1; i < n; i++) {
    const diff = src[i] - src[i - 1];
    if (diff !== diff) continue;
    gains[i] = diff > 0 ? diff : 0;
    losses[i] = diff < 0 ? -diff : 0;
  }

  const avgGain = calcRMA(gains, length);
  const avgLoss = calcRMA(losses, length);
  const out = new Float64Array(n);
  out.fill(NaN);

  for (let i = 0; i < n; i++) {
    const g = avgGain[i];
    const l = avgLoss[i];
    if (g !== g || l !== l) continue;
    if (l === 0) out[i] = g === 0 ? 50 : 100;
    else out[i] = 100 - 100 / (1 + g / l);
  }
  return out;
}

function calcATR(high: SeriesVal, low: SeriesVal, close: SeriesVal, length: number): SeriesVal {
  const n = close.length;
  const tr = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const h = high[i];
    const l = low[i];
    if (i === 0) {
      tr[i] = h - l;
    } else {
      const prevClose = close[i - 1];
      const a = h - l;
      const b = Math.abs(h - prevClose);
      const d = Math.abs(l - prevClose);
      tr[i] = a >= b ? (a >= d ? a : d) : b >= d ? b : d;
    }
  }
  return calcRMA(tr, length);
}

// Wilder's ADX matching TradingView ta.dmi(length, length)
function calcADX(high: SeriesVal, low: SeriesVal, close: SeriesVal, length: number): SeriesVal {
  const n = close.length;
  const len = Math.max(2, Math.round(length));
  const tr = new Float64Array(n);
  const plusDM = new Float64Array(n);
  const minusDM = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const h = high[i];
    const l = low[i];
    if (i === 0) {
      tr[i] = h - l;
      plusDM[i] = 0;
      minusDM[i] = 0;
    } else {
      const prevClose = close[i - 1];
      const a = h - l;
      const b = Math.abs(h - prevClose);
      const d = Math.abs(l - prevClose);
      tr[i] = a >= b ? (a >= d ? a : d) : b >= d ? b : d;
      const upMove = h - high[i - 1];
      const downMove = low[i - 1] - l;
      plusDM[i] = upMove > downMove && upMove > 0 ? upMove : 0;
      minusDM[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    }
  }
  const rmaTr = calcRMA(tr, len);
  const rmaPlus = calcRMA(plusDM, len);
  const rmaMinus = calcRMA(minusDM, len);
  const dx = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const t = rmaTr[i];
    if (!Number.isFinite(t)) continue;
    if (t <= 0) {
      dx[i] = 0;
      continue;
    }
    const pdi = (100 * rmaPlus[i]) / t;
    const mdi = (100 * rmaMinus[i]) / t;
    const sum = pdi + mdi;
    dx[i] = sum > 0 ? (100 * Math.abs(pdi - mdi)) / sum : 0;
  }
  return calcRMA(dx, len);
}

// O(n) rolling variance for 300k bars
function calcStdev(src: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const out = new Float64Array(n);
  out.fill(NaN);
  const len = Math.max(1, Math.round(length));

  // Exact two-pass variance for len <= 100 guarantees zero catastrophic cancellation / zero history-depth drift
  if (len <= 100) {
    for (let i = len - 1; i < n; i++) {
      let sum = 0;
      let valid = true;
      for (let j = i - len + 1; j <= i; j++) {
        const v = src[j];
        if (v !== v) {
          valid = false;
          break;
        }
        sum += v;
      }
      if (!valid) continue;
      const mean = sum / len;
      let sqSum = 0;
      for (let j = i - len + 1; j <= i; j++) {
        const d = src[j] - mean;
        sqSum += d * d;
      }
      out[i] = Math.sqrt(sqSum / len);
    }
    return out;
  }

  let sum = 0;
  let sumSq = 0;
  let validCount = 0;
  let ref = 0;
  let hasRef = false;
  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (!hasRef && v === v) {
      ref = v;
      hasRef = true;
    }
    if (v === v) {
      const d = v - ref;
      sum += d;
      sumSq += d * d;
      validCount++;
    }
    if (i >= len) {
      const old = src[i - len];
      if (old === old) {
        const d = old - ref;
        sum -= d;
        sumSq -= d * d;
        validCount--;
      }
    }
    if (i >= len - 1 && (i & 255) === 0 && v === v) {
      ref = v;
      sum = 0;
      sumSq = 0;
      validCount = 0;
      for (let j = i - len + 1; j <= i; j++) {
        const x = src[j];
        if (x === x) {
          const d = x - ref;
          sum += d;
          sumSq += d * d;
          validCount++;
        }
      }
    }
    if (i >= len - 1 && validCount === len) {
      const mean = sum / len;
      const variance = Math.max(0, sumSq / len - mean * mean);
      out[i] = Math.sqrt(variance);
    }
  }
  return out;
}

// O(n) monotonic deque rolling max for 300k bars
function calcHighest(src: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const out = new Float64Array(n);
  out.fill(NaN);
  const len = Math.max(1, Math.round(length));
  const deque = new Int32Array(n);
  let head = 0;
  let tail = 0;

  for (let i = 0; i < n; i++) {
    const v = src[i];
    while (head < tail && deque[head] <= i - len) head++;
    if (v === v) {
      while (head < tail && src[deque[tail - 1]] <= v) tail--;
      deque[tail++] = i;
    }
    if (i >= len - 1 && head < tail) {
      out[i] = src[deque[head]];
    }
  }
  return out;
}

// O(n) monotonic deque rolling min for 300k bars
function calcLowest(src: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const out = new Float64Array(n);
  out.fill(NaN);
  const len = Math.max(1, Math.round(length));
  const deque = new Int32Array(n);
  let head = 0;
  let tail = 0;

  for (let i = 0; i < n; i++) {
    const v = src[i];
    while (head < tail && deque[head] <= i - len) head++;
    if (v === v) {
      while (head < tail && src[deque[tail - 1]] >= v) tail--;
      deque[tail++] = i;
    }
    if (i >= len - 1 && head < tail) {
      out[i] = src[deque[head]];
    }
  }
  return out;
}

function calcCrossover(a: SeriesVal, b: SeriesVal): BoolSeries {
  const n = a.length;
  const out = new Uint8Array(n);
  for (let i = 1; i < n; i++) {
    const a0 = a[i - 1];
    const b0 = b[i - 1];
    const a1 = a[i];
    const b1 = b[i];
    if (a0 === a0 && b0 === b0 && a1 === a1 && b1 === b1 && a0 <= b0 && a1 > b1) {
      out[i] = 1;
    }
  }
  return out;
}

function calcCrossunder(a: SeriesVal, b: SeriesVal): BoolSeries {
  const n = a.length;
  const out = new Uint8Array(n);
  for (let i = 1; i < n; i++) {
    const a0 = a[i - 1];
    const b0 = b[i - 1];
    const a1 = a[i];
    const b1 = b[i];
    if (a0 === a0 && b0 === b0 && a1 === a1 && b1 === b1 && a0 >= b0 && a1 < b1) {
      out[i] = 1;
    }
  }
  return out;
}

function shiftSeries(src: SeriesVal, offset: number): SeriesVal {
  const n = src.length;
  const out = new Float64Array(n);
  out.fill(NaN);
  const k = Math.max(0, Math.round(offset));
  if (k < n) {
    out.set(src.subarray(0, n - k), k);
  }
  return out;
}

function calcWMA(src: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const out = new Float64Array(n).fill(NaN);
  const len = Math.max(1, Math.round(length));
  const denom = (len * (len + 1)) / 2;
  for (let i = len - 1; i < n; i++) {
    let weighted = 0;
    let ok = true;
    for (let j = 0; j < len; j++) {
      const v = src[i - len + 1 + j];
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
      weighted += v * (j + 1);
    }
    if (ok) out[i] = weighted / denom;
  }
  return out;
}

function calcHMA(src: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const len = Math.max(4, Math.round(length));
  const halfLen = Math.max(2, Math.floor(len / 2));
  const sqrtLen = Math.max(2, Math.round(Math.sqrt(len)));
  const wmaHalf = calcWMA(src, halfLen);
  const wmaFull = calcWMA(src, len);
  const diff = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(wmaHalf[i]) && Number.isFinite(wmaFull[i])) {
      diff[i] = 2 * wmaHalf[i] - wmaFull[i];
    }
  }
  return calcWMA(diff, sqrtLen);
}

function calcVWAP(
  times: Float64Array,
  high: SeriesVal,
  low: SeriesVal,
  close: SeriesVal,
  volume: SeriesVal
): SeriesVal {
  const n = close.length;
  const out = new Float64Array(n).fill(NaN);
  let curDay = -1;
  let cumPV = 0;
  let cumV = 0;
  for (let i = 0; i < n; i++) {
    const day = Math.floor(times[i] / 86400);
    if (day !== curDay) {
      curDay = day;
      cumPV = 0;
      cumV = 0;
    }
    const tp = (high[i] + low[i] + close[i]) / 3;
    const v = Number.isFinite(volume[i]) ? volume[i] : 0;
    cumPV += tp * v;
    cumV += v;
    out[i] = cumV > 0 ? cumPV / cumV : tp;
  }
  return out;
}

function calcSuperTrend(
  high: SeriesVal,
  low: SeriesVal,
  close: SeriesVal,
  factor: number,
  atrPeriod: number
): [SeriesVal, SeriesVal] {
  const n = close.length;
  const atr = calcATR(high, low, close, atrPeriod);
  const finalUpper = new Float64Array(n).fill(NaN);
  const finalLower = new Float64Array(n).fill(NaN);
  const st = new Float64Array(n).fill(NaN);
  const dirArr = new Float64Array(n).fill(1);
  let dir = 1;
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(atr[i])) continue;
    const hl2 = (high[i] + low[i]) * 0.5;
    const basicUpper = hl2 + factor * atr[i];
    const basicLower = hl2 - factor * atr[i];
    if (i === 0 || !Number.isFinite(finalUpper[i - 1])) {
      finalUpper[i] = basicUpper;
      finalLower[i] = basicLower;
      dir = close[i] >= hl2 ? 1 : -1;
    } else {
      finalUpper[i] =
        basicUpper < finalUpper[i - 1] || close[i - 1] > finalUpper[i - 1]
          ? basicUpper
          : finalUpper[i - 1];
      finalLower[i] =
        basicLower > finalLower[i - 1] || close[i - 1] < finalLower[i - 1]
          ? basicLower
          : finalLower[i - 1];
      if (dir === 1 && close[i] < finalLower[i]) dir = -1;
      else if (dir === -1 && close[i] > finalUpper[i]) dir = 1;
    }
    st[i] = dir === 1 ? finalLower[i] : finalUpper[i];
    dirArr[i] = dir;
  }
  return [st, dirArr];
}

function calcPSAR(
  high: SeriesVal,
  low: SeriesVal,
  close: SeriesVal,
  start: number,
  inc: number,
  maxStep: number
): SeriesVal {
  const n = close.length;
  const sar = new Float64Array(n).fill(NaN);
  if (n < 2) return sar;
  let isUp = close[1] >= close[0];
  let af = start;
  let ep = isUp ? high[0] : low[0];
  let currSar = isUp ? low[0] : high[0];
  for (let i = 1; i < n; i++) {
    currSar = currSar + af * (ep - currSar);
    if (isUp) {
      currSar = i >= 2 ? Math.min(currSar, low[i - 1], low[i - 2]) : Math.min(currSar, low[i - 1]);
      if (low[i] < currSar) {
        isUp = false;
        currSar = ep;
        ep = low[i];
        af = start;
      } else if (high[i] > ep) {
        ep = high[i];
        af = Math.min(maxStep, af + inc);
      }
    } else {
      currSar = i >= 2 ? Math.max(currSar, high[i - 1], high[i - 2]) : Math.max(currSar, high[i - 1]);
      if (high[i] > currSar) {
        isUp = true;
        currSar = ep;
        ep = high[i];
        af = start;
      } else if (low[i] < ep) {
        ep = low[i];
        af = Math.min(maxStep, af + inc);
      }
    }
    sar[i] = currSar;
  }
  return sar;
}

function calcStoch(src: SeriesVal, high: SeriesVal, low: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const out = new Float64Array(n).fill(NaN);
  const hi = calcHighest(high, length);
  const lo = calcLowest(low, length);
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(hi[i]) && Number.isFinite(lo[i]) && Number.isFinite(src[i])) {
      const span = hi[i] - lo[i];
      out[i] = span > 0 ? ((src[i] - lo[i]) / span) * 100 : 50;
    }
  }
  return out;
}

function calcCCI(src: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const len = Math.max(2, Math.round(length));
  const mean = calcSMA(src, len);
  const out = new Float64Array(n).fill(NaN);
  for (let i = len - 1; i < n; i++) {
    const m = mean[i];
    if (!Number.isFinite(m)) continue;
    let mad = 0;
    for (let j = i - len + 1; j <= i; j++) mad += Math.abs(src[j] - m);
    mad /= len;
    out[i] = mad > 0 ? (src[i] - m) / (0.015 * mad) : 0;
  }
  return out;
}

function calcWPR(high: SeriesVal, low: SeriesVal, close: SeriesVal, length: number): SeriesVal {
  const n = close.length;
  const out = new Float64Array(n).fill(NaN);
  const hi = calcHighest(high, length);
  const lo = calcLowest(low, length);
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(hi[i]) && Number.isFinite(lo[i])) {
      const span = hi[i] - lo[i];
      out[i] = span > 0 ? ((hi[i] - close[i]) / span) * -100 : -50;
    }
  }
  return out;
}

function calcDMI(
  high: SeriesVal,
  low: SeriesVal,
  close: SeriesVal,
  diLen: number,
  adxSmooth: number
): [SeriesVal, SeriesVal, SeriesVal] {
  const n = close.length;
  const len = Math.max(2, Math.round(diLen));
  const sm = Math.max(2, Math.round(adxSmooth));
  const atr = calcATR(high, low, close, len);
  const plusDm = new Float64Array(n);
  const minusDm = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const up = high[i] - high[i - 1];
    const down = low[i - 1] - low[i];
    plusDm[i] = up > down && up > 0 ? up : 0;
    minusDm[i] = down > up && down > 0 ? down : 0;
  }
  const smPlus = calcRMA(plusDm, len);
  const smMinus = calcRMA(minusDm, len);
  const plusDi = new Float64Array(n).fill(NaN);
  const minusDi = new Float64Array(n).fill(NaN);
  const dx = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(atr[i]) && atr[i] > 0 && Number.isFinite(smPlus[i]) && Number.isFinite(smMinus[i])) {
      plusDi[i] = (100 * smPlus[i]) / atr[i];
      minusDi[i] = (100 * smMinus[i]) / atr[i];
      const denom = plusDi[i] + minusDi[i];
      dx[i] = denom > 0 ? (100 * Math.abs(plusDi[i] - minusDi[i])) / denom : 0;
    }
  }
  return [plusDi, minusDi, calcRMA(dx, sm)];
}

function calcOBV(close: SeriesVal, volume: SeriesVal): SeriesVal {
  const n = close.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  out[0] = Number.isFinite(volume[0]) ? volume[0] : 0;
  for (let i = 1; i < n; i++) {
    const v = Number.isFinite(volume[i]) ? volume[i] : 0;
    if (close[i] > close[i - 1]) out[i] = out[i - 1] + v;
    else if (close[i] < close[i - 1]) out[i] = out[i - 1] - v;
    else out[i] = out[i - 1];
  }
  return out;
}

function calcMFI(src: SeriesVal, volume: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const len = Math.max(2, Math.round(length));
  const pos = new Float64Array(n);
  const neg = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const mf = src[i] * (Number.isFinite(volume[i]) ? volume[i] : 0);
    if (src[i] > src[i - 1]) pos[i] = mf;
    else if (src[i] < src[i - 1]) neg[i] = mf;
  }
  const out = new Float64Array(n).fill(NaN);
  let sumPos = 0;
  let sumNeg = 0;
  for (let i = 1; i < n; i++) {
    sumPos += pos[i];
    sumNeg += neg[i];
    if (i > len) {
      sumPos -= pos[i - len];
      sumNeg -= neg[i - len];
    }
    if (i >= len) {
      out[i] = sumNeg === 0 ? 100 : 100 - 100 / (1 + sumPos / sumNeg);
    }
  }
  return out;
}

function calcCMF(
  high: SeriesVal,
  low: SeriesVal,
  close: SeriesVal,
  volume: SeriesVal,
  length: number
): SeriesVal {
  const n = close.length;
  const len = Math.max(2, Math.round(length));
  const mfv = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const span = high[i] - low[i];
    const mult = span > 0 ? (close[i] - low[i] - (high[i] - close[i])) / span : 0;
    mfv[i] = mult * (Number.isFinite(volume[i]) ? volume[i] : 0);
  }
  const out = new Float64Array(n).fill(NaN);
  let sumMfv = 0;
  let sumVol = 0;
  for (let i = 0; i < n; i++) {
    sumMfv += mfv[i];
    sumVol += Number.isFinite(volume[i]) ? volume[i] : 0;
    if (i >= len) {
      sumMfv -= mfv[i - len];
      sumVol -= Number.isFinite(volume[i - len]) ? volume[i - len] : 0;
    }
    if (i >= len - 1) {
      out[i] = sumVol > 0 ? sumMfv / sumVol : 0;
    }
  }
  return out;
}

function calcPivots(
  times: Float64Array,
  high: SeriesVal,
  low: SeriesVal,
  close: SeriesVal
): [SeriesVal, SeriesVal, SeriesVal] {
  const n = close.length;
  const pArr = new Float64Array(n).fill(NaN);
  const r1Arr = new Float64Array(n).fill(NaN);
  const s1Arr = new Float64Array(n).fill(NaN);
  let curDay = -1;
  let dayH = -Infinity;
  let dayL = Infinity;
  let dayC = NaN;
  let prevP = NaN;
  let prevR1 = NaN;
  let prevS1 = NaN;
  for (let i = 0; i < n; i++) {
    const day = Math.floor(times[i] / 86400);
    if (day !== curDay) {
      if (curDay !== -1 && Number.isFinite(dayH) && Number.isFinite(dayL) && Number.isFinite(dayC)) {
        prevP = (dayH + dayL + dayC) / 3;
        prevR1 = 2 * prevP - dayL;
        prevS1 = 2 * prevP - dayH;
      }
      curDay = day;
      dayH = high[i];
      dayL = low[i];
      dayC = close[i];
    } else {
      if (high[i] > dayH) dayH = high[i];
      if (low[i] < dayL) dayL = low[i];
      dayC = close[i];
    }
    if (Number.isFinite(prevP)) {
      pArr[i] = prevP;
      r1Arr[i] = prevR1;
      s1Arr[i] = prevS1;
    }
  }
  return [pArr, r1Arr, s1Arr];
}

// ---------------- Extended Pine v2–v6 Technical & Math Helpers ----------------

function calcTrueRange(high: SeriesVal, low: SeriesVal, close: SeriesVal, handleNa = false): SeriesVal {
  const n = close.length;
  const tr = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const h = high[i];
    const l = low[i];
    if (i === 0) {
      tr[i] = handleNa ? h - l : NaN;
    } else {
      const pc = close[i - 1];
      const a = h - l;
      const b = Math.abs(h - pc);
      const d = Math.abs(l - pc);
      tr[i] = a >= b ? (a >= d ? a : d) : b >= d ? b : d;
    }
  }
  return tr;
}

function calcVWMA(src: SeriesVal, vol: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const pv = new Float64Array(n);
  for (let i = 0; i < n; i++) pv[i] = src[i] * vol[i];
  const sumPv = calcSMA(pv, length);
  const sumVol = calcSMA(vol, length);
  const out = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    out[i] = sumVol[i] > 0 ? sumPv[i] / sumVol[i] : NaN;
  }
  return out;
}

function calcSWMA(src: SeriesVal): SeriesVal {
  const n = src.length;
  const out = new Float64Array(n).fill(NaN);
  for (let i = 3; i < n; i++) {
    out[i] = src[i - 3] * (1 / 6) + src[i - 2] * (2 / 6) + src[i - 1] * (2 / 6) + src[i] * (1 / 6);
  }
  return out;
}

function calcALMA(src: SeriesVal, length: number, offset = 0.85, sigma = 6): SeriesVal {
  const n = src.length;
  const len = Math.max(1, Math.round(length));
  const out = new Float64Array(n).fill(NaN);
  const m = offset * (len - 1);
  const s = len / Math.max(0.0001, sigma);
  const weights = new Float64Array(len);
  let norm = 0;
  for (let j = 0; j < len; j++) {
    const w = Math.exp(-((j - m) * (j - m)) / (2 * s * s));
    weights[j] = w;
    norm += w;
  }
  for (let i = len - 1; i < n; i++) {
    let acc = 0;
    for (let j = 0; j < len; j++) {
      acc += src[i - len + 1 + j] * weights[j];
    }
    out[i] = norm > 0 ? acc / norm : NaN;
  }
  return out;
}

function calcSum(src: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const len = Math.max(1, Math.round(length));
  const out = new Float64Array(n).fill(NaN);
  let sum = 0;
  let valid = 0;
  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (v === v) {
      sum += v;
      valid++;
    }
    if (i >= len) {
      const old = src[i - len];
      if (old === old) {
        sum -= old;
        valid--;
      }
    }
    if (i >= len - 1 && valid === len) out[i] = sum;
  }
  return out;
}

function calcChange(src: SeriesVal, length = 1): SeriesVal {
  const n = src.length;
  const len = Math.max(1, Math.round(length));
  const out = new Float64Array(n).fill(NaN);
  for (let i = len; i < n; i++) out[i] = src[i] - src[i - len];
  return out;
}

function calcROC(src: SeriesVal, length = 1): SeriesVal {
  const n = src.length;
  const len = Math.max(1, Math.round(length));
  const out = new Float64Array(n).fill(NaN);
  for (let i = len; i < n; i++) {
    const prev = src[i - len];
    out[i] = prev !== 0 ? ((src[i] - prev) / prev) * 100 : NaN;
  }
  return out;
}

function calcCum(src: SeriesVal): SeriesVal {
  const n = src.length;
  const out = new Float64Array(n);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    if (src[i] === src[i]) acc += src[i];
    out[i] = acc;
  }
  return out;
}

function calcRising(src: SeriesVal, length: number): BoolSeries {
  const n = src.length;
  const len = Math.max(1, Math.round(length));
  const out = new Uint8Array(n);
  for (let i = len; i < n; i++) {
    const cur = src[i];
    if (cur !== cur) continue;
    let ok = 1;
    for (let k = 1; k <= len; k++) {
      if (!(cur > src[i - k])) {
        ok = 0;
        break;
      }
    }
    out[i] = ok;
  }
  return out;
}

function calcFalling(src: SeriesVal, length: number): BoolSeries {
  const n = src.length;
  const len = Math.max(1, Math.round(length));
  const out = new Uint8Array(n);
  for (let i = len; i < n; i++) {
    const cur = src[i];
    if (cur !== cur) continue;
    let ok = 1;
    for (let k = 1; k <= len; k++) {
      if (!(cur < src[i - k])) {
        ok = 0;
        break;
      }
    }
    out[i] = ok;
  }
  return out;
}

function calcBarsSince(cond: BoolSeries): SeriesVal {
  const n = cond.length;
  const out = new Float64Array(n).fill(NaN);
  let count = -1;
  for (let i = 0; i < n; i++) {
    if (cond[i]) {
      count = 0;
    } else if (count >= 0) {
      count++;
    }
    if (count >= 0) out[i] = count;
  }
  return out;
}

function calcValueWhen(cond: BoolSeries, src: SeriesVal, occurrence = 0): SeriesVal {
  const n = src.length;
  const occ = Math.max(0, Math.round(occurrence));
  const out = new Float64Array(n).fill(NaN);
  const ring: number[] = [];
  for (let i = 0; i < n; i++) {
    if (cond[i]) {
      ring.push(src[i]);
      if (ring.length > occ + 2) ring.shift();
    }
    const idx = ring.length - 1 - occ;
    if (idx >= 0) out[i] = ring[idx];
  }
  return out;
}

function calcPivotHigh(src: SeriesVal, leftBars: number, rightBars: number): SeriesVal {
  const n = src.length;
  const lb = Math.max(1, Math.round(leftBars));
  const rb = Math.max(1, Math.round(rightBars));
  const out = new Float64Array(n).fill(NaN);
  for (let i = lb + rb; i < n; i++) {
    const pivotIdx = i - rb;
    const pivotVal = src[pivotIdx];
    if (pivotVal !== pivotVal) continue;
    let isPivot = true;
    for (let j = pivotIdx - lb; j <= i; j++) {
      if (j === pivotIdx) continue;
      if (src[j] >= pivotVal) {
        isPivot = false;
        break;
      }
    }
    if (isPivot) out[i] = pivotVal;
  }
  return out;
}

function calcPivotLow(src: SeriesVal, leftBars: number, rightBars: number): SeriesVal {
  const n = src.length;
  const lb = Math.max(1, Math.round(leftBars));
  const rb = Math.max(1, Math.round(rightBars));
  const out = new Float64Array(n).fill(NaN);
  for (let i = lb + rb; i < n; i++) {
    const pivotIdx = i - rb;
    const pivotVal = src[pivotIdx];
    if (pivotVal !== pivotVal) continue;
    let isPivot = true;
    for (let j = pivotIdx - lb; j <= i; j++) {
      if (j === pivotIdx) continue;
      if (src[j] <= pivotVal) {
        isPivot = false;
        break;
      }
    }
    if (isPivot) out[i] = pivotVal;
  }
  return out;
}

function calcLinReg(src: SeriesVal, length: number, offset = 0): SeriesVal {
  const n = src.length;
  const len = Math.max(2, Math.round(length));
  const off = Math.round(offset);
  const out = new Float64Array(n).fill(NaN);
  const xMean = (len - 1) / 2;
  let denom = 0;
  for (let j = 0; j < len; j++) {
    const dx = j - xMean;
    denom += dx * dx;
  }
  for (let i = len - 1; i < n; i++) {
    let sumY = 0;
    let valid = true;
    for (let j = 0; j < len; j++) {
      const v = src[i - len + 1 + j];
      if (v !== v) {
        valid = false;
        break;
      }
      sumY += v;
    }
    if (!valid) continue;
    const yMean = sumY / len;
    let num = 0;
    for (let j = 0; j < len; j++) {
      num += (j - xMean) * (src[i - len + 1 + j] - yMean);
    }
    const slope = denom > 0 ? num / denom : 0;
    const intercept = yMean - slope * xMean;
    out[i] = intercept + slope * (len - 1 - off);
  }
  return out;
}

function calcCMO(src: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const up = new Float64Array(n);
  const down = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const d = src[i] - src[i - 1];
    if (d > 0) up[i] = d;
    else if (d < 0) down[i] = -d;
  }
  const sUp = calcSum(up, length);
  const sDown = calcSum(down, length);
  const out = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const denom = sUp[i] + sDown[i];
    out[i] = denom > 0 ? ((sUp[i] - sDown[i]) / denom) * 100 : 0;
  }
  return out;
}

function calcTSI(src: SeriesVal, shortLen: number, longLen: number): SeriesVal {
  const pc = calcChange(src, 1);
  const absPc = new Float64Array(src.length);
  for (let i = 0; i < src.length; i++) absPc[i] = Math.abs(pc[i]);
  const dsPc = calcEMA(calcEMA(pc, longLen), shortLen);
  const dsAbs = calcEMA(calcEMA(absPc, longLen), shortLen);
  const out = new Float64Array(src.length).fill(NaN);
  for (let i = 0; i < src.length; i++) {
    out[i] = dsAbs[i] !== 0 ? (dsPc[i] / dsAbs[i]) * 100 : 0;
  }
  return out;
}

function calcHighestBars(src: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const len = Math.max(1, Math.round(length));
  const out = new Float64Array(n).fill(NaN);
  for (let i = len - 1; i < n; i++) {
    let bestVal = -Infinity;
    let bestOffset = 0;
    for (let k = 0; k < len; k++) {
      const v = src[i - k];
      if (v > bestVal) {
        bestVal = v;
        bestOffset = -k;
      }
    }
    out[i] = bestOffset;
  }
  return out;
}

function calcLowestBars(src: SeriesVal, length: number): SeriesVal {
  const n = src.length;
  const len = Math.max(1, Math.round(length));
  const out = new Float64Array(n).fill(NaN);
  for (let i = len - 1; i < n; i++) {
    let bestVal = Infinity;
    let bestOffset = 0;
    for (let k = 0; k < len; k++) {
      const v = src[i - k];
      if (v < bestVal) {
        bestVal = v;
        bestOffset = -k;
      }
    }
    out[i] = bestOffset;
  }
  return out;
}

// ---------------- Expression Tokenizer & Parser ----------------

type TokenType =
  | 'num'
  | 'str'
  | 'ident'
  | 'op'
  | 'lparen'
  | 'rparen'
  | 'lbracket'
  | 'rbracket'
  | 'comma'
  | 'qmark'
  | 'colon'
  | 'eof';

interface Token {
  type: TokenType;
  value: string;
}

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const quote = ch;
      let str = '';
      i++;
      while (i < expr.length && expr[i] !== quote) {
        if (expr[i] === '\\' && i + 1 < expr.length) {
          const next = expr[i + 1];
          if (next === 'n') str += '\n';
          else if (next === 't') str += '\t';
          else if (next === 'r') str += '\r';
          else str += next;
          i += 2;
          continue;
        }
        str += expr[i++];
      }
      i++;
      tokens.push({ type: 'str', value: str });
      continue;
    }

    // Bare hex color literal e.g. #26A69A or #26A69A80
    if (ch === '#') {
      const hexMatch = expr.slice(i).match(/^#[0-9a-fA-F]{6,8}\b/);
      if (hexMatch) {
        tokens.push({ type: 'str', value: hexMatch[0] });
        i += hexMatch[0].length;
        continue;
      }
    }

    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(expr[i + 1] ?? ''))) {
      let num = '';
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        num += expr[i++];
      }
      tokens.push({ type: 'num', value: num });
      continue;
    }

    if (/[a-zA-Z_]/.test(ch)) {
      let ident = '';
      while (i < expr.length && /[a-zA-Z0-9_.]/.test(expr[i])) {
        ident += expr[i++];
      }
      if (ident === 'and' || ident === 'or' || ident === 'not') {
        tokens.push({ type: 'op', value: ident });
      } else {
        tokens.push({ type: 'ident', value: ident });
      }
      continue;
    }

    // Unicode comparison ligatures (e.g. pasted from formatted editors/blogs)
    if (ch === '≠' || ch === '≤' || ch === '≥') {
      tokens.push({ type: 'op', value: ch === '≠' ? '!=' : ch === '≤' ? '<=' : '>=' });
      i++;
      continue;
    }

    const two = expr.slice(i, i + 2);
    if (['>=', '<=', '==', '!=', '&&', '||'].includes(two)) {
      const normalized = two === '&&' ? 'and' : two === '||' ? 'or' : two;
      tokens.push({ type: 'op', value: normalized });
      i += 2;
      continue;
    }

    if ('+-*/%><='.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === '!') {
      tokens.push({ type: 'op', value: 'not' });
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen', value: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', value: ')' });
      i++;
      continue;
    }
    if (ch === '[') {
      tokens.push({ type: 'lbracket', value: '[' });
      i++;
      continue;
    }
    if (ch === ']') {
      tokens.push({ type: 'rbracket', value: ']' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma', value: ',' });
      i++;
      continue;
    }
    if (ch === '?') {
      tokens.push({ type: 'qmark', value: '?' });
      i++;
      continue;
    }
    if (ch === ':') {
      tokens.push({ type: 'colon', value: ':' });
      i++;
      continue;
    }

    throw new Error(`کاراکتر غیرمنتظره "${ch}"`);
  }

  tokens.push({ type: 'eof', value: '' });
  return tokens;
}

type EvalValue =
  | { kind: 'series'; data: SeriesVal }
  | { kind: 'bool'; data: BoolSeries }
  | { kind: 'scalar'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'tuple'; items: SeriesVal[] }
  | { kind: 'array'; items: EvalValue[] };

class ExprEvaluator {
  private tokens: Token[];
  private pos = 0;
  private env: Map<string, EvalValue>;
  private n: number;
  private funcs: Map<string, ParsedPineFunctionDef>;
  private depth: number;

  constructor(
    expr: string,
    env: Map<string, EvalValue>,
    n: number,
    funcs?: Map<string, ParsedPineFunctionDef>,
    depth = 0
  ) {
    this.tokens = tokenize(expr);
    this.env = env;
    this.n = n;
    this.funcs = funcs ?? new Map();
    this.depth = depth;
  }

  private peek(): Token {
    return this.tokens[this.pos] ?? { type: 'eof', value: '' };
  }

  private consume(): Token {
    return this.tokens[this.pos++] ?? { type: 'eof', value: '' };
  }

  private toStringVal(v: EvalValue): string {
    if (v.kind === 'string') return v.value;
    if (v.kind === 'scalar') return Number.isNaN(v.value) ? '' : String(v.value);
    if (v.kind === 'series') {
      const last = v.data[v.data.length - 1];
      return Number.isNaN(last) ? '' : String(last);
    }
    if (v.kind === 'bool') {
      return v.data[v.data.length - 1] ? 'true' : 'false';
    }
    return '';
  }

  private toSeries(v: EvalValue | undefined): SeriesVal {
    if (!v) {
      const arr = new Float64Array(this.n);
      arr.fill(NaN);
      return arr;
    }
    if (v.kind === 'series') return v.data;
    if (v.kind === 'scalar') {
      const arr = new Float64Array(this.n);
      arr.fill(v.value);
      return arr;
    }
    if (v.kind === 'bool') {
      const arr = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) arr[i] = v.data[i];
      return arr;
    }
    throw new Error('مقدار عددی یا سری مورد انتظار بود');
  }

  private toScalar(v: EvalValue | undefined): number {
    if (!v) return NaN;
    if (v.kind === 'scalar') return v.value;
    if (v.kind === 'series') {
      const last = v.data[v.data.length - 1];
      if (!Number.isNaN(last)) return last;
      return NaN;
    }
    if (v.kind === 'bool') {
      return v.data[v.data.length - 1] ?? 0;
    }
    throw new Error('عدد ثابت مورد انتظار بود');
  }

  private toBool(v: EvalValue | undefined): BoolSeries {
    const out = new Uint8Array(this.n);
    if (!v) return out;
    if (v.kind === 'bool') return v.data;
    if (v.kind === 'scalar') {
      if (v.value === v.value && v.value !== 0) out.fill(1);
      return out;
    }
    if (v.kind === 'series') {
      for (let i = 0; i < this.n; i++) {
        const x = v.data[i];
        out[i] = x === x && x !== 0 ? 1 : 0;
      }
      return out;
    }
    if (v.kind === 'string') {
      if (v.value.length > 0) out.fill(1);
      return out;
    }
    throw new Error('شرط منطقی مورد انتظار بود');
  }

  private evalConditional(cond: EvalValue, thenExpr: EvalValue, elseExpr: EvalValue): EvalValue {
    const c = this.toBool(cond);
    if (
      thenExpr.kind === 'string' ||
      elseExpr.kind === 'string' ||
      thenExpr.kind === 'array' ||
      elseExpr.kind === 'array'
    ) {
      const lastFlag = c[this.n - 1] === 1;
      const chosen = lastFlag ? thenExpr : elseExpr;
      if (chosen.kind === 'string' || chosen.kind === 'array') return chosen;
      return { kind: 'string', value: this.toStringVal(chosen) };
    }
    if (thenExpr.kind === 'tuple' && elseExpr.kind === 'tuple') {
      const count = Math.min(thenExpr.items.length, elseExpr.items.length);
      const items: SeriesVal[] = [];
      for (let k = 0; k < count; k++) {
        const out = new Float64Array(this.n);
        for (let i = 0; i < this.n; i++) out[i] = c[i] ? thenExpr.items[k][i] : elseExpr.items[k][i];
        items.push(out);
      }
      return { kind: 'tuple', items };
    }
    if (thenExpr.kind === 'bool' && elseExpr.kind === 'bool') {
      const out = new Uint8Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = c[i] ? thenExpr.data[i] : elseExpr.data[i];
      return { kind: 'bool', data: out };
    }
    const a = this.toSeries(thenExpr);
    const b = this.toSeries(elseExpr);
    const out = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) out[i] = c[i] ? a[i] : b[i];
    return { kind: 'series', data: out };
  }

  public parse(): EvalValue {
    return this.parseTernary();
  }

  private parseTernary(): EvalValue {
    const cond = this.parseOr();
    if (this.peek().type === 'qmark') {
      this.consume();
      const thenExpr = this.parseTernary();
      if (this.peek().type !== 'colon') {
        throw new Error('در عملگر شرطی (?:) علامت ":" یافت نشد');
      }
      this.consume();
      const elseExpr = this.parseTernary();
      return this.evalConditional(cond, thenExpr, elseExpr);
    }
    return cond;
  }

  private parseOr(): EvalValue {
    let left = this.parseAnd();
    while (this.peek().type === 'op' && this.peek().value === 'or') {
      this.consume();
      const right = this.parseAnd();
      const l = this.toBool(left);
      const r = this.toBool(right);
      const out = new Uint8Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = l[i] | r[i];
      left = { kind: 'bool', data: out };
    }
    return left;
  }

  private parseAnd(): EvalValue {
    let left = this.parseComparison();
    while (this.peek().type === 'op' && this.peek().value === 'and') {
      this.consume();
      const right = this.parseComparison();
      const l = this.toBool(left);
      const r = this.toBool(right);
      const out = new Uint8Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = l[i] & r[i];
      left = { kind: 'bool', data: out };
    }
    return left;
  }

  private parseComparison(): EvalValue {
    let left = this.parseAddSub();
    while (
      this.peek().type === 'op' &&
      ['>', '<', '>=', '<=', '==', '!='].includes(this.peek().value)
    ) {
      const op = this.consume().value;
      const right = this.parseAddSub();

      // String comparison (e.g. `mav == "EMA"`, `syminfo.ticker != "BTCUSDT"`)
      if (left.kind === 'string' || right.kind === 'string') {
        const lIsNa = left.kind === 'scalar' && Number.isNaN(left.value);
        const rIsNa = right.kind === 'scalar' && Number.isNaN(right.value);
        let matched = false;
        if (lIsNa || rIsNa) {
          matched = op === '!=' ? lIsNa !== rIsNa : op === '==' ? lIsNa && rIsNa : false;
        } else {
          const ls = this.toStringVal(left);
          const rs = this.toStringVal(right);
          if (op === '==') matched = ls === rs;
          else if (op === '!=') matched = ls !== rs;
          else if (op === '>') matched = ls > rs;
          else if (op === '<') matched = ls < rs;
          else if (op === '>=') matched = ls >= rs;
          else if (op === '<=') matched = ls <= rs;
        }
        const out = new Uint8Array(this.n);
        if (matched) out.fill(1);
        left = { kind: 'bool', data: out };
        continue;
      }

      const l = this.toSeries(left);
      const r = this.toSeries(right);
      const out = new Uint8Array(this.n);
      for (let i = 0; i < this.n; i++) {
        const lv = l[i];
        const rv = r[i];
        if (lv !== lv || rv !== rv) continue;
        if (op === '>') out[i] = lv > rv ? 1 : 0;
        else if (op === '<') out[i] = lv < rv ? 1 : 0;
        else if (op === '>=') out[i] = lv >= rv ? 1 : 0;
        else if (op === '<=') out[i] = lv <= rv ? 1 : 0;
        else if (op === '==') out[i] = lv === rv ? 1 : 0;
        else if (op === '!=') out[i] = lv !== rv ? 1 : 0;
      }
      left = { kind: 'bool', data: out };
    }
    return left;
  }

  private parseAddSub(): EvalValue {
    let left = this.parseMulDiv();
    while (this.peek().type === 'op' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      const right = this.parseMulDiv();
      if (op === '+' && (left.kind === 'string' || right.kind === 'string')) {
        left = { kind: 'string', value: this.toStringVal(left) + this.toStringVal(right) };
      } else if (left.kind === 'scalar' && right.kind === 'scalar') {
        left = { kind: 'scalar', value: op === '+' ? left.value + right.value : left.value - right.value };
      } else {
        const l = this.toSeries(left);
        const r = this.toSeries(right);
        const out = new Float64Array(this.n);
        if (op === '+') {
          for (let i = 0; i < this.n; i++) out[i] = l[i] + r[i];
        } else {
          for (let i = 0; i < this.n; i++) out[i] = l[i] - r[i];
        }
        left = { kind: 'series', data: out };
      }
    }
    return left;
  }

  private parseMulDiv(): EvalValue {
    let left = this.parseUnary();
    while (
      this.peek().type === 'op' &&
      (this.peek().value === '*' || this.peek().value === '/' || this.peek().value === '%')
    ) {
      const op = this.consume().value;
      const right = this.parseUnary();
      if (left.kind === 'scalar' && right.kind === 'scalar') {
        left = {
          kind: 'scalar',
          value:
            op === '*'
              ? left.value * right.value
              : op === '%'
                ? right.value === 0
                  ? NaN
                  : left.value % right.value
                : right.value === 0
                  ? NaN
                  : left.value / right.value,
        };
      } else {
        const l = this.toSeries(left);
        const r = this.toSeries(right);
        const out = new Float64Array(this.n);
        if (op === '*') {
          for (let i = 0; i < this.n; i++) out[i] = l[i] * r[i];
        } else if (op === '%') {
          for (let i = 0; i < this.n; i++) out[i] = r[i] === 0 ? NaN : l[i] % r[i];
        } else {
          for (let i = 0; i < this.n; i++) out[i] = r[i] === 0 ? NaN : l[i] / r[i];
        }
        left = { kind: 'series', data: out };
      }
    }
    return left;
  }

  private parseUnary(): EvalValue {
    if (this.peek().type === 'op' && this.peek().value === 'not') {
      this.consume();
      const val = this.toBool(this.parseUnary());
      const out = new Uint8Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = val[i] ? 0 : 1;
      return { kind: 'bool', data: out };
    }
    if (this.peek().type === 'op' && this.peek().value === '+') {
      this.consume();
      return this.parseUnary();
    }
    if (this.peek().type === 'op' && this.peek().value === '-') {
      this.consume();
      const val = this.parseUnary();
      if (val.kind === 'scalar') return { kind: 'scalar', value: -val.value };
      const s = this.toSeries(val);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = -s[i];
      return { kind: 'series', data: out };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): EvalValue {
    let val = this.parsePrimary();
    while (this.peek().type === 'lbracket') {
      this.consume();
      const idxExpr = this.parseTernary();
      if (this.peek().type !== 'rbracket') {
        throw new Error('بسته شدن براکت "]" فراموش شده است');
      }
      this.consume();
      const offset = this.toScalar(idxExpr);
      if (val.kind === 'string') {
        continue;
      }
      if (val.kind === 'array') {
        const idx = Math.trunc(offset);
        val = val.items[idx] ?? { kind: 'scalar', value: NaN };
        continue;
      }
      if (val.kind === 'bool') {
        const shifted = shiftSeries(this.toSeries(val), offset);
        const out = new Uint8Array(this.n);
        for (let i = 0; i < this.n; i++) out[i] = shifted[i] === 1 ? 1 : 0;
        val = { kind: 'bool', data: out };
        continue;
      }
      val = { kind: 'series', data: shiftSeries(this.toSeries(val), offset) };
    }
    return val;
  }

  private parsePrimary(): EvalValue {
    const tok = this.peek();

    if (tok.type === 'num') {
      this.consume();
      return { kind: 'scalar', value: Number(tok.value) };
    }

    if (tok.type === 'str') {
      this.consume();
      return { kind: 'string', value: tok.value };
    }

    if (tok.type === 'lparen') {
      this.consume();
      const inner = this.parseTernary();
      if (this.peek().type !== 'rparen') {
        throw new Error('پرانتز بسته ")" یافت نشد');
      }
      this.consume();
      return inner;
    }

    // Array / tuple literal e.g. `options=["SMA", "EMA", ...]` or `security(sym, tf, [a, b])`
    if (tok.type === 'lbracket') {
      this.consume();
      const items: EvalValue[] = [];
      while (this.peek().type !== 'rbracket' && this.peek().type !== 'eof') {
        items.push(this.parseTernary());
        if (this.peek().type === 'comma') {
          this.consume();
        } else {
          break;
        }
      }
      if (this.peek().type !== 'rbracket') {
        throw new Error('براکت بسته "]" یافت نشد');
      }
      this.consume();
      if (
        items.length > 0 &&
        items.every((it) => it.kind === 'series' || it.kind === 'scalar' || it.kind === 'bool')
      ) {
        return { kind: 'tuple', items: items.map((it) => this.toSeries(it)) };
      }
      return { kind: 'array', items };
    }

    if (tok.type === 'ident') {
      this.consume();
      const name = tok.value;

      if (name === 'true') {
        const arr = new Uint8Array(this.n);
        arr.fill(1);
        return { kind: 'bool', data: arr };
      }
      if (name === 'false') return { kind: 'bool', data: new Uint8Array(this.n) };
      if (name === 'na') return { kind: 'scalar', value: NaN };

      if (this.peek().type === 'lparen') {
        this.consume();
        const positional: EvalValue[] = [];
        const named: Record<string, EvalValue> = {};

        while (this.peek().type !== 'rparen' && this.peek().type !== 'eof') {
          if (
            this.peek().type === 'ident' &&
            this.tokens[this.pos + 1]?.type === 'op' &&
            this.tokens[this.pos + 1]?.value === '='
          ) {
            const argName = this.consume().value;
            this.consume();
            named[argName] = this.parseTernary();
          } else {
            positional.push(this.parseTernary());
          }
          if (this.peek().type === 'comma') {
            this.consume();
          } else {
            break;
          }
        }
        if (this.peek().type !== 'rparen') {
          throw new Error(`پرانتز بسته برای تابع ${name} یافت نشد`);
        }
        this.consume();
        return this.evalFunction(name, positional, named);
      }

      if (name.startsWith('color.') || COLOR_MAP[name]) {
        return { kind: 'string', value: COLOR_MAP[name] ?? '#3B82F6' };
      }

      // Built-in numeric & boolean constants
      if (name === 'math.pi') return { kind: 'scalar', value: Math.PI };
      if (name === 'math.e') return { kind: 'scalar', value: Math.E };
      if (name === 'math.phi') return { kind: 'scalar', value: 1.618033988749895 };
      if (name === 'math.rphi') return { kind: 'scalar', value: 0.618033988749895 };
      if (name === 'timenow') return { kind: 'scalar', value: Date.now() };
      if (name === 'last_bar_index') return { kind: 'scalar', value: Math.max(0, this.n - 1) };
      if (name === 'barstate.islast' || name === 'barstate.isrealtime') {
        const arr = new Uint8Array(this.n);
        if (this.n > 0) arr[this.n - 1] = 1;
        return { kind: 'bool', data: arr };
      }
      if (name === 'barstate.isfirst') {
        const arr = new Uint8Array(this.n);
        if (this.n > 0) arr[0] = 1;
        return { kind: 'bool', data: arr };
      }
      if (name === 'barstate.isconfirmed' || name === 'barstate.isnew') {
        const arr = new Uint8Array(this.n);
        arr.fill(1);
        return { kind: 'bool', data: arr };
      }
      if (name === 'barstate.ishistory' || name === 'barstate.islastconfirmedhistory') {
        const arr = new Uint8Array(this.n);
        for (let i = 0; i < Math.max(0, this.n - 1); i++) arr[i] = 1;
        return { kind: 'bool', data: arr };
      }
      if (name === 'timeframe.multiplier') return { kind: 'scalar', value: 1 };
      if (
        name === 'timeframe.isintraday' ||
        name === 'timeframe.isminutes' ||
        name === 'timeframe.isdaily' ||
        name === 'timeframe.isweekly' ||
        name === 'timeframe.ismonthly' ||
        name === 'timeframe.isseconds' ||
        name === 'timeframe.isdwm'
      ) {
        const arr = new Uint8Array(this.n);
        if (name === 'timeframe.isintraday' || name === 'timeframe.isminutes') arr.fill(1);
        return { kind: 'bool', data: arr };
      }

      if (
        name.startsWith('plot.style_') ||
        name.startsWith('shape.') ||
        name.startsWith('location.') ||
        name.startsWith('size.') ||
        name.startsWith('hline.style_') ||
        name.startsWith('strategy.') ||
        name.startsWith('input.') ||
        name.startsWith('timeframe.') ||
        name.startsWith('syminfo.') ||
        name.startsWith('xloc.') ||
        name.startsWith('yloc.') ||
        name.startsWith('label.') ||
        name.startsWith('line.') ||
        name.startsWith('box.') ||
        name.startsWith('table.') ||
        name.startsWith('extend.') ||
        name.startsWith('position.') ||
        name.startsWith('text.') ||
        name.startsWith('font.') ||
        name.startsWith('scale.') ||
        name.startsWith('display.') ||
        name.startsWith('format.') ||
        name.startsWith('currency.') ||
        name.startsWith('session.') ||
        name.startsWith('dayofweek.') ||
        name.startsWith('barmerge.') ||
        name.startsWith('adjustment.') ||
        name.startsWith('dividends.') ||
        name.startsWith('splits.') ||
        name.startsWith('alert.') ||
        name.startsWith('order.') ||
        name.startsWith('chart.')
      ) {
        if (name === 'syminfo.mintick') return { kind: 'scalar', value: 0.01 };
        if (name === 'syminfo.pointvalue') return { kind: 'scalar', value: 1 };
        if (name === 'dayofweek.sunday') return { kind: 'scalar', value: 1 };
        if (name === 'dayofweek.monday') return { kind: 'scalar', value: 2 };
        if (name === 'dayofweek.tuesday') return { kind: 'scalar', value: 3 };
        if (name === 'dayofweek.wednesday') return { kind: 'scalar', value: 4 };
        if (name === 'dayofweek.thursday') return { kind: 'scalar', value: 5 };
        if (name === 'dayofweek.friday') return { kind: 'scalar', value: 6 };
        if (name === 'dayofweek.saturday') return { kind: 'scalar', value: 7 };
        if (
          name === 'strategy.position_size' ||
          name === 'strategy.position_avg_price' ||
          name === 'strategy.equity' ||
          name === 'strategy.netprofit' ||
          name === 'strategy.opentrades' ||
          name === 'strategy.closedtrades' ||
          name === 'strategy.wintrades' ||
          name === 'strategy.losstrades' ||
          name === 'strategy.eventrades' ||
          name === 'strategy.grossprofit' ||
          name === 'strategy.grossloss' ||
          name === 'strategy.max_drawdown' ||
          name === 'strategy.initial_capital' ||
          name === 'strategy.openprofit' ||
          name === 'strategy.max_runup'
        ) {
          return { kind: 'scalar', value: 0 };
        }
        return { kind: 'string', value: name };
      }

      const found = this.env.get(name);
      if (!found) {
        throw new Error(`متغیر یا شناسه ناشناخته: "${name}"`);
      }
      return found;
    }

    throw new Error(`عبارت نامعتبر در "${tok.value || 'انتهای خط'}"`);
  }

  private evalUserFunction(
    fn: ParsedPineFunctionDef,
    args: EvalValue[],
    named: Record<string, EvalValue>
  ): EvalValue {
    if (this.depth >= MAX_PINE_CALL_DEPTH) {
      throw new Error(`عمق فراخوانی تابع "${fn.name}" از حد مجاز فراتر رفت`);
    }
    const localEnv = new Map<string, EvalValue>(this.env);
    for (let i = 0; i < fn.params.length; i++) {
      const p = fn.params[i];
      if (named[p.name] !== undefined) {
        localEnv.set(p.name, named[p.name]);
      } else if (args[i] !== undefined) {
        localEnv.set(p.name, args[i]);
      } else if (p.defaultExpr) {
        localEnv.set(
          p.name,
          new ExprEvaluator(p.defaultExpr, localEnv, this.n, this.funcs, this.depth + 1).parse()
        );
      } else {
        localEnv.set(p.name, { kind: 'scalar', value: NaN });
      }
    }

    let lastVal: EvalValue = { kind: 'scalar', value: NaN };
    const condStack: Array<{ indent: number; cond: BoolSeries }> = [];
    let lastIfCond: BoolSeries | null = null;
    let lastIfIndent = -1;

    const getEffectiveCond = (): BoolSeries | null =>
      condStack.length > 0 ? condStack[condStack.length - 1].cond : null;

    for (let bodyIdx = 0; bodyIdx < fn.bodyLines.length; bodyIdx++) {
      const rawBodyLine = fn.bodyLines[bodyIdx];
      const trimmed = rawBodyLine.trim();
      if (!trimmed) continue;
      const indent = rawBodyLine.length - rawBodyLine.trimStart().length;

      while (condStack.length > 0 && indent <= condStack[condStack.length - 1].indent) {
        condStack.pop();
      }
      const activeCond = getEffectiveCond();

      // Support `if ...` / `else if ...` inside user functions (e.g. Kivanc's `getMA`)
      const ifMatch = trimmed.match(/^(else\s+)?if\s+(.+)$/);
      if (ifMatch) {
        const isElseIf = Boolean(ifMatch[1]);
        const condEv = new ExprEvaluator(ifMatch[2].trim(), localEnv, this.n, this.funcs, this.depth + 1).parse();
        const condBool = this.toBool(condEv);
        let effCond = condBool;
        if (isElseIf && lastIfCond && lastIfIndent === indent) {
          const combined = new Uint8Array(this.n);
          const nextCumulative = new Uint8Array(this.n);
          for (let k = 0; k < this.n; k++) {
            combined[k] = lastIfCond[k] ? 0 : condBool[k];
            nextCumulative[k] = lastIfCond[k] | condBool[k];
          }
          effCond = combined;
          lastIfCond = nextCumulative;
        } else {
          lastIfCond = condBool;
          lastIfIndent = indent;
        }
        if (activeCond) {
          const nested = new Uint8Array(this.n);
          for (let k = 0; k < this.n; k++) nested[k] = activeCond[k] & effCond[k];
          effCond = nested;
        }
        condStack.push({ indent, cond: effCond });
        continue;
      }

      if (/^else\b/.test(trimmed)) {
        const prev = lastIfIndent === indent ? lastIfCond : null;
        if (prev) {
          const inv = new Uint8Array(this.n);
          for (let k = 0; k < this.n; k++) inv[k] = prev[k] ? 0 : 1;
          let effCond = inv;
          if (activeCond) {
            const nested = new Uint8Array(this.n);
            for (let k = 0; k < this.n; k++) nested[k] = activeCond[k] & inv[k];
            effCond = nested;
          }
          condStack.push({ indent, cond: effCond });
        }
        continue;
      }

      const tupleRet = trimmed.match(/^\[([^\]]+)\]\s*$/);
      if (tupleRet) {
        const items: SeriesVal[] = [];
        const parts = splitTopLevelArgs(tupleRet[1]);
        for (const part of parts) {
          const ev = new ExprEvaluator(part, localEnv, this.n, this.funcs, this.depth + 1).parse();
          items.push(this.toSeries(ev));
        }
        lastVal = { kind: 'tuple', items };
        continue;
      }

      const tupleAssign = trimmed.match(/^\[([^\]]+)\]\s*=(?!=)\s*(.+)$/);
      if (tupleAssign) {
        const vars = tupleAssign[1].split(',').map((v) => v.trim());
        const ev = new ExprEvaluator(tupleAssign[2].trim(), localEnv, this.n, this.funcs, this.depth + 1).parse();
        if (ev.kind === 'tuple') {
          vars.forEach((vn, vi) => {
            if (vn && vn !== '_' && ev.items[vi]) {
              localEnv.set(vn, { kind: 'series', data: ev.items[vi] });
            }
          });
        }
        lastVal = ev;
        continue;
      }

      if (!activeCond) {
        const nextRaw = fn.bodyLines[bodyIdx + 1];
        const nextIndent = nextRaw ? nextRaw.length - nextRaw.trimStart().length : -1;
        const nextText = nextRaw && nextIndent === indent ? nextRaw.trim() : null;
        const rec = tryRunStatefulRecurrence(trimmed, nextText, localEnv, this.n);
        if (rec) {
          lastVal = rec.result;
          if (rec.consumed === 2) bodyIdx++;
          continue;
        }
      }

      const assign = trimmed.match(
        /^(?:(?:varip|var|const|simple|series)\s+)*(?:(?:int|float|bool|string|color|label|line|box|table|linefill|polyline|array<[^>]+>|matrix<[^>]+>|map<[^>]+>)(?:\[\])?\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*:?=(?!=)\s*(.+)$/
      );
      if (assign) {
        const varName = assign[1];
        const exprStr = assign[2].trim();
        if (!localEnv.has(varName) && new RegExp(`\\b${varName}\\s*\\[`).test(exprStr)) {
          localEnv.set(varName, { kind: 'scalar', value: NaN });
        }
        const val = new ExprEvaluator(exprStr, localEnv, this.n, this.funcs, this.depth + 1).parse();
        if (activeCond && localEnv.has(varName) && val.kind !== 'tuple' && val.kind !== 'array') {
          const prevVal = localEnv.get(varName)!;
          if (val.kind === 'string' || prevVal.kind === 'string') {
            const mergedVal = activeCond[this.n - 1] ? val : prevVal;
            localEnv.set(varName, mergedVal);
            lastVal = mergedVal;
            continue;
          }
          if (prevVal.kind === 'series' || prevVal.kind === 'scalar' || prevVal.kind === 'bool') {
            const prevSeries = this.toSeries(prevVal);
            const nextSeries = this.toSeries(val);
            const merged = new Float64Array(this.n);
            for (let k = 0; k < this.n; k++) merged[k] = activeCond[k] ? nextSeries[k] : prevSeries[k];
            const mergedVal: EvalValue = { kind: 'series', data: merged };
            localEnv.set(varName, mergedVal);
            lastVal = mergedVal;
            continue;
          }
        }
        localEnv.set(varName, val);
        lastVal = val;
        continue;
      }

      lastVal = new ExprEvaluator(trimmed, localEnv, this.n, this.funcs, this.depth + 1).parse();
    }

    return lastVal;
  }

  private evalFunction(
    name: string,
    args: EvalValue[],
    named: Record<string, EvalValue>
  ): EvalValue {
    const userFn = this.funcs.get(name);
    if (userFn) {
      return this.evalUserFunction(userFn, args, named);
    }

    if (
      name === 'input' ||
      name === 'input.int' ||
      name === 'input.integer' ||
      name === 'input.float' ||
      name === 'input.source' ||
      name === 'input.bool' ||
      name === 'input.string' ||
      name === 'input.color' ||
      name === 'input.timeframe' ||
      name === 'input.resolution' ||
      name === 'input.session' ||
      name === 'input.symbol' ||
      name === 'input.price' ||
      name === 'input.time' ||
      name === 'input.text_area'
    ) {
      const def = named.defval ?? args[0];
      if (!def) {
        const typeStr = named.type?.kind === 'string' ? named.type.value : name;
        if (typeStr === 'input.bool') return { kind: 'bool', data: new Uint8Array(this.n) };
        if (typeStr === 'input.source') {
          return this.env.get('close') ?? { kind: 'scalar', value: 0 };
        }
        if (typeStr === 'input.color') return { kind: 'string', value: '#3B82F6' };
        if (
          typeStr === 'input.string' ||
          typeStr === 'input.timeframe' ||
          typeStr === 'input.resolution' ||
          typeStr === 'input.session' ||
          typeStr === 'input.symbol' ||
          typeStr === 'input.text_area'
        ) {
          return { kind: 'string', value: '' };
        }
        return { kind: 'scalar', value: 0 };
      }
      return def;
    }

    // Resolve named arguments cleanly for built-in functions (e.g. `valuewhen(condition=..., source=..., occurrence=0)`, `sma(source=close, length=14)`)
    const namedValues = Object.values(named);
    if (namedValues.length > 0 && name !== 'security' && name !== 'request.security') {
      args = [...args, ...namedValues];
    }

    if (name === 'iff') {
      return this.evalConditional(
        args[0] ?? { kind: 'scalar', value: 0 },
        args[1] ?? { kind: 'scalar', value: NaN },
        args[2] ?? { kind: 'scalar', value: NaN }
      );
    }

    if (name === 'nz') {
      if (!args[0]) return { kind: 'scalar', value: 0 };
      if (args[0].kind === 'string') return args[0];
      const s = this.toSeries(args[0]);
      const repl = args[1] ? this.toSeries(args[1]) : null;
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) {
        out[i] = s[i] === s[i] ? s[i] : repl ? repl[i] : 0;
      }
      return { kind: 'series', data: out };
    }

    if (name === 'na') {
      if (args.length === 0) return { kind: 'scalar', value: NaN };
      if (args[0].kind === 'string') {
        const out = new Uint8Array(this.n);
        if (args[0].value === '') out.fill(1);
        return { kind: 'bool', data: out };
      }
      const s = this.toSeries(args[0]);
      const out = new Uint8Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = s[i] !== s[i] ? 1 : 0;
      return { kind: 'bool', data: out };
    }

    if (name === 'fixnan') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      let last = NaN;
      for (let i = 0; i < this.n; i++) {
        if (s[i] === s[i]) last = s[i];
        out[i] = last;
      }
      return { kind: 'series', data: out };
    }

    if (name === 'int' || name === 'float') {
      if (!args[0]) return { kind: 'scalar', value: NaN };
      if (args[0].kind === 'scalar') {
        return { kind: 'scalar', value: name === 'int' ? Math.trunc(args[0].value) : args[0].value };
      }
      const s = this.toSeries(args[0]);
      if (name === 'float') return { kind: 'series', data: s };
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = Math.trunc(s[i]);
      return { kind: 'series', data: out };
    }

    if (name === 'bool') {
      return { kind: 'bool', data: this.toBool(args[0] ?? { kind: 'scalar', value: 0 }) };
    }

    if (name === 'string') {
      return { kind: 'string', value: args[0] ? this.toStringVal(args[0]) : '' };
    }

    if (name === 'color') {
      return args[0]?.kind === 'string' ? args[0] : { kind: 'string', value: '#3B82F6' };
    }

    if (
      name === 'label' ||
      name === 'line' ||
      name === 'box' ||
      name === 'table' ||
      name === 'linefill' ||
      name === 'polyline'
    ) {
      return args[0] ?? { kind: 'scalar', value: NaN };
    }

    if (
      name === 'request.security' ||
      name === 'request.security_lower_tf' ||
      name === 'security'
    ) {
      // Single-timeframe graceful compatibility passthrough (evaluates expression on active series)
      const exprArg = args[2] ?? named.expression ?? args[0];
      return exprArg ?? { kind: 'series', data: this.toSeries(this.env.get('close')!) };
    }

    if (name.startsWith('request.')) {
      return { kind: 'scalar', value: NaN };
    }

    if (name === 'ta.ema' || name === 'ema') {
      return { kind: 'series', data: calcEMA(this.toSeries(args[0]), this.toScalar(args[1])) };
    }

    if (name === 'ta.sma' || name === 'sma') {
      return { kind: 'series', data: calcSMA(this.toSeries(args[0]), this.toScalar(args[1])) };
    }

    if (name === 'ta.rma' || name === 'rma') {
      return { kind: 'series', data: calcRMA(this.toSeries(args[0]), this.toScalar(args[1])) };
    }

    if (name === 'ta.rsi' || name === 'rsi') {
      return { kind: 'series', data: calcRSI(this.toSeries(args[0]), this.toScalar(args[1])) };
    }

    if (name === 'ta.atr' || name === 'atr') {
      const h = this.toSeries(this.env.get('high')!);
      const l = this.toSeries(this.env.get('low')!);
      const c = this.toSeries(this.env.get('close')!);
      return { kind: 'series', data: calcATR(h, l, c, this.toScalar(args[0])) };
    }

    if (name === 'ta.stdev' || name === 'stdev') {
      return { kind: 'series', data: calcStdev(this.toSeries(args[0]), this.toScalar(args[1])) };
    }

    if (name === 'ta.highest' || name === 'highest') {
      const src = args.length >= 2 ? this.toSeries(args[0]) : this.toSeries(this.env.get('high')!);
      const len = this.toScalar(args.length >= 2 ? args[1] : args[0]);
      return { kind: 'series', data: calcHighest(src, len) };
    }

    if (name === 'ta.lowest' || name === 'lowest') {
      const src = args.length >= 2 ? this.toSeries(args[0]) : this.toSeries(this.env.get('low')!);
      const len = this.toScalar(args.length >= 2 ? args[1] : args[0]);
      return { kind: 'series', data: calcLowest(src, len) };
    }

    if (name === 'ta.crossover' || name === 'crossover') {
      return { kind: 'bool', data: calcCrossover(this.toSeries(args[0]), this.toSeries(args[1])) };
    }

    if (name === 'ta.crossunder' || name === 'crossunder') {
      return { kind: 'bool', data: calcCrossunder(this.toSeries(args[0]), this.toSeries(args[1])) };
    }

    if (name === 'ta.macd' || name === 'macd') {
      const src = this.toSeries(args[0]);
      const fast = calcEMA(src, this.toScalar(args[1]));
      const slow = calcEMA(src, this.toScalar(args[2]));
      const macdLine = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) macdLine[i] = fast[i] - slow[i];
      const signalLine = calcEMA(macdLine, this.toScalar(args[3]));
      const histLine = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) histLine[i] = macdLine[i] - signalLine[i];
      return { kind: 'tuple', items: [macdLine, signalLine, histLine] };
    }

    if (name === 'ta.bb' || name === 'bb') {
      const src = this.toSeries(args[0]);
      const len = this.toScalar(args[1]);
      const mult = this.toScalar(args[2]);
      const basis = calcSMA(src, len);
      const dev = calcStdev(src, len);
      const upper = new Float64Array(this.n);
      const lower = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) {
        upper[i] = basis[i] + mult * dev[i];
        lower[i] = basis[i] - mult * dev[i];
      }
      return { kind: 'tuple', items: [basis, upper, lower] };
    }

    if (name === 'ta.wma' || name === 'wma') {
      return { kind: 'series', data: calcWMA(this.toSeries(args[0]), this.toScalar(args[1])) };
    }

    if (name === 'ta.hma' || name === 'hma') {
      return { kind: 'series', data: calcHMA(this.toSeries(args[0]), this.toScalar(args[1])) };
    }

    if (name === 'ta.vwap' || name === 'vwap') {
      const existing = this.env.get('ta.vwap');
      if (existing && existing.kind === 'series') return existing;
      throw new Error('داده VWAP در دسترس نیست');
    }

    if (name === 'ta.supertrend' || name === 'supertrend') {
      const factor = this.toScalar(args[0]);
      const atrPeriod = this.toScalar(args[1]);
      const h = this.toSeries(this.env.get('high')!);
      const l = this.toSeries(this.env.get('low')!);
      const c = this.toSeries(this.env.get('close')!);
      const [st, dir] = calcSuperTrend(h, l, c, factor, atrPeriod);
      return { kind: 'tuple', items: [st, dir] };
    }

    if (name === 'ta.sar' || name === 'sar') {
      const start = this.toScalar(args[0]);
      const inc = this.toScalar(args[1]);
      const maxS = this.toScalar(args[2]);
      const h = this.toSeries(this.env.get('high')!);
      const l = this.toSeries(this.env.get('low')!);
      const c = this.toSeries(this.env.get('close')!);
      return { kind: 'series', data: calcPSAR(h, l, c, start, inc, maxS) };
    }

    if (name === 'ta.stoch' || name === 'stoch') {
      const src = this.toSeries(args[0]);
      const h = this.toSeries(args[1]);
      const l = this.toSeries(args[2]);
      const len = this.toScalar(args[3]);
      return { kind: 'series', data: calcStoch(src, h, l, len) };
    }

    if (name === 'ta.cci' || name === 'cci') {
      return { kind: 'series', data: calcCCI(this.toSeries(args[0]), this.toScalar(args[1])) };
    }

    if (name === 'ta.wpr' || name === 'wpr') {
      const h = this.toSeries(this.env.get('high')!);
      const l = this.toSeries(this.env.get('low')!);
      const c = this.toSeries(this.env.get('close')!);
      return { kind: 'series', data: calcWPR(h, l, c, this.toScalar(args[0])) };
    }

    if (name === 'ta.dmi' || name === 'dmi') {
      const diLen = this.toScalar(args[0]);
      const adxSmooth = args[1] ? this.toScalar(args[1]) : diLen;
      const h = this.toSeries(this.env.get('high')!);
      const l = this.toSeries(this.env.get('low')!);
      const c = this.toSeries(this.env.get('close')!);
      const [pdi, mdi, adx] = calcDMI(h, l, c, diLen, adxSmooth);
      return { kind: 'tuple', items: [pdi, mdi, adx] };
    }

    if (name === 'ta.mfi' || name === 'mfi') {
      const src = this.toSeries(args[0]);
      const len = this.toScalar(args[1]);
      const vol = this.toSeries(this.env.get('volume')!);
      return { kind: 'series', data: calcMFI(src, vol, len) };
    }

    if (name === 'ta.cmf' || name === 'cmf') {
      const len = this.toScalar(args[0]);
      const h = this.toSeries(this.env.get('high')!);
      const l = this.toSeries(this.env.get('low')!);
      const c = this.toSeries(this.env.get('close')!);
      const vol = this.toSeries(this.env.get('volume')!);
      return { kind: 'series', data: calcCMF(h, l, c, vol, len) };
    }

    if (name === 'ta.kc' || name === 'kc') {
      const src = this.toSeries(args[0]);
      const len = this.toScalar(args[1]);
      const mult = this.toScalar(args[2]);
      const h = this.toSeries(this.env.get('high')!);
      const l = this.toSeries(this.env.get('low')!);
      const c = this.toSeries(this.env.get('close')!);
      const mid = calcEMA(src, len);
      const atr = calcATR(h, l, c, len);
      const upper = new Float64Array(this.n);
      const lower = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) {
        upper[i] = mid[i] + mult * atr[i];
        lower[i] = mid[i] - mult * atr[i];
      }
      return { kind: 'tuple', items: [mid, upper, lower] };
    }

    if (name === 'ta.pivots' || name === 'pivots') {
      const tVal = this.env.get('__times');
      const times = tVal && tVal.kind === 'series' ? tVal.data : new Float64Array(this.n);
      const h = this.toSeries(this.env.get('high')!);
      const l = this.toSeries(this.env.get('low')!);
      const c = this.toSeries(this.env.get('close')!);
      const [p, r1, s1] = calcPivots(times, h, l, c);
      return { kind: 'tuple', items: [p, r1, s1] };
    }

    if (name === 'ta.tr' || name === 'tr') {
      const h = this.toSeries(this.env.get('high')!);
      const l = this.toSeries(this.env.get('low')!);
      const c = this.toSeries(this.env.get('close')!);
      const handleNa = args[0] ? this.toBool(args[0])[0] === 1 : false;
      return { kind: 'series', data: calcTrueRange(h, l, c, handleNa) };
    }

    if (name === 'ta.vwma' || name === 'vwma') {
      const vol = this.toSeries(this.env.get('volume')!);
      return { kind: 'series', data: calcVWMA(this.toSeries(args[0]), vol, this.toScalar(args[1])) };
    }

    if (name === 'ta.swma' || name === 'swma') {
      return { kind: 'series', data: calcSWMA(this.toSeries(args[0])) };
    }

    if (name === 'ta.alma' || name === 'alma') {
      const off = args[2] ? this.toScalar(args[2]) : 0.85;
      const sig = args[3] ? this.toScalar(args[3]) : 6;
      return { kind: 'series', data: calcALMA(this.toSeries(args[0]), this.toScalar(args[1]), off, sig) };
    }

    if (name === 'ta.change' || name === 'change' || name === 'ta.mom' || name === 'mom') {
      const len = args[1] ? this.toScalar(args[1]) : 1;
      return { kind: 'series', data: calcChange(this.toSeries(args[0]), len) };
    }

    if (name === 'ta.roc' || name === 'roc') {
      const len = args[1] ? this.toScalar(args[1]) : 1;
      return { kind: 'series', data: calcROC(this.toSeries(args[0]), len) };
    }

    if (name === 'ta.cum' || name === 'cum') {
      return { kind: 'series', data: calcCum(this.toSeries(args[0])) };
    }

    if (name === 'ta.rising' || name === 'rising') {
      return { kind: 'bool', data: calcRising(this.toSeries(args[0]), this.toScalar(args[1])) };
    }

    if (name === 'ta.falling' || name === 'falling') {
      return { kind: 'bool', data: calcFalling(this.toSeries(args[0]), this.toScalar(args[1])) };
    }

    if (name === 'ta.cross' || name === 'cross') {
      const a = this.toSeries(args[0]);
      const b = this.toSeries(args[1]);
      const up = calcCrossover(a, b);
      const dn = calcCrossunder(a, b);
      const out = new Uint8Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = up[i] | dn[i];
      return { kind: 'bool', data: out };
    }

    if (name === 'ta.barssince' || name === 'barssince') {
      const condArg = named.condition ?? args[0];
      return { kind: 'series', data: calcBarsSince(this.toBool(condArg)) };
    }

    if (name === 'ta.valuewhen' || name === 'valuewhen') {
      const condArg = named.condition ?? args[0];
      const srcArg = named.source ?? args[1];
      const occArg = named.occurrence ?? args[2];
      const occ = occArg ? this.toScalar(occArg) : 0;
      return { kind: 'series', data: calcValueWhen(this.toBool(condArg), this.toSeries(srcArg), occ) };
    }

    if (name === 'ta.pivothigh' || name === 'pivothigh') {
      const hasNamedSrc = named.source !== undefined;
      const hasSrc = hasNamedSrc || args.length >= 3;
      const src = hasSrc
        ? this.toSeries(named.source ?? args[0])
        : this.toSeries(this.env.get('high')!);
      const lb = this.toScalar(named.leftbars ?? (hasSrc ? args[1] : args[0]));
      const rb = this.toScalar(named.rightbars ?? (hasSrc ? args[2] : args[1]));
      return { kind: 'series', data: calcPivotHigh(src, lb, rb) };
    }

    if (name === 'ta.pivotlow' || name === 'pivotlow') {
      const hasNamedSrc = named.source !== undefined;
      const hasSrc = hasNamedSrc || args.length >= 3;
      const src = hasSrc
        ? this.toSeries(named.source ?? args[0])
        : this.toSeries(this.env.get('low')!);
      const lb = this.toScalar(named.leftbars ?? (hasSrc ? args[1] : args[0]));
      const rb = this.toScalar(named.rightbars ?? (hasSrc ? args[2] : args[1]));
      return { kind: 'series', data: calcPivotLow(src, lb, rb) };
    }

    if (name === 'ta.linreg' || name === 'linreg') {
      const off = args[2] ? this.toScalar(args[2]) : 0;
      return { kind: 'series', data: calcLinReg(this.toSeries(args[0]), this.toScalar(args[1]), off) };
    }

    if (name === 'ta.cmo' || name === 'cmo') {
      return { kind: 'series', data: calcCMO(this.toSeries(args[0]), this.toScalar(args[1])) };
    }

    if (name === 'ta.tsi' || name === 'tsi') {
      return { kind: 'series', data: calcTSI(this.toSeries(args[0]), this.toScalar(args[1]), this.toScalar(args[2])) };
    }

    if (name === 'ta.highestbars' || name === 'highestbars') {
      const src = args.length >= 2 ? this.toSeries(args[0]) : this.toSeries(this.env.get('high')!);
      const len = this.toScalar(args.length >= 2 ? args[1] : args[0]);
      return { kind: 'series', data: calcHighestBars(src, len) };
    }

    if (name === 'ta.lowestbars' || name === 'lowestbars') {
      const src = args.length >= 2 ? this.toSeries(args[0]) : this.toSeries(this.env.get('low')!);
      const len = this.toScalar(args.length >= 2 ? args[1] : args[0]);
      return { kind: 'series', data: calcLowestBars(src, len) };
    }

    if (name === 'ta.bbw' || name === 'bbw') {
      const src = this.toSeries(args[0]);
      const len = this.toScalar(args[1]);
      const mult = this.toScalar(args[2]);
      const basis = calcSMA(src, len);
      const dev = calcStdev(src, len);
      const out = new Float64Array(this.n).fill(NaN);
      for (let i = 0; i < this.n; i++) {
        out[i] = basis[i] !== 0 ? (2 * mult * dev[i]) / basis[i] : NaN;
      }
      return { kind: 'series', data: out };
    }

    if (name === 'ta.kcw' || name === 'kcw') {
      const src = this.toSeries(args[0]);
      const len = this.toScalar(args[1]);
      const mult = this.toScalar(args[2]);
      const mid = calcEMA(src, len);
      const atr = calcATR(
        this.toSeries(this.env.get('high')!),
        this.toSeries(this.env.get('low')!),
        this.toSeries(this.env.get('close')!),
        len
      );
      const out = new Float64Array(this.n).fill(NaN);
      for (let i = 0; i < this.n; i++) {
        out[i] = mid[i] !== 0 ? (2 * mult * atr[i]) / mid[i] : NaN;
      }
      return { kind: 'series', data: out };
    }

    if (name === 'ta.variance' || name === 'variance') {
      const sd = calcStdev(this.toSeries(args[0]), this.toScalar(args[1]));
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = sd[i] * sd[i];
      return { kind: 'series', data: out };
    }

    if (name === 'ta.dev' || name === 'dev') {
      const src = this.toSeries(args[0]);
      const len = Math.max(1, Math.round(this.toScalar(args[1])));
      const mean = calcSMA(src, len);
      const out = new Float64Array(this.n).fill(NaN);
      for (let i = len - 1; i < this.n; i++) {
        let sum = 0;
        for (let j = 0; j < len; j++) sum += Math.abs(src[i - j] - mean[i]);
        out[i] = sum / len;
      }
      return { kind: 'series', data: out };
    }

    if (name === 'math.sum' || name === 'sum') {
      return { kind: 'series', data: calcSum(this.toSeries(args[0]), this.toScalar(args[1])) };
    }

    if (name === 'math.avg' || name === 'avg') {
      if (args.length === 0) return { kind: 'scalar', value: NaN };
      const seriesList = args.map((a) => this.toSeries(a));
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) {
        let s = 0;
        for (let k = 0; k < seriesList.length; k++) s += seriesList[k][i];
        out[i] = s / seriesList.length;
      }
      return { kind: 'series', data: out };
    }

    if (name === 'math.round' || name === 'round') {
      const s = this.toSeries(args[0]);
      const prec = args[1] ? Math.pow(10, Math.round(this.toScalar(args[1]))) : 1;
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = Math.round(s[i] * prec) / prec;
      return { kind: 'series', data: out };
    }

    if (name === 'math.floor' || name === 'floor') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = Math.floor(s[i]);
      return { kind: 'series', data: out };
    }

    if (name === 'math.ceil' || name === 'ceil') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = Math.ceil(s[i]);
      return { kind: 'series', data: out };
    }

    if (name === 'math.pow' || name === 'pow') {
      const a = this.toSeries(args[0]);
      const b = this.toSeries(args[1]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = Math.pow(a[i], b[i]);
      return { kind: 'series', data: out };
    }

    if (name === 'math.log' || name === 'log') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = s[i] > 0 ? Math.log(s[i]) : NaN;
      return { kind: 'series', data: out };
    }

    if (name === 'math.log10' || name === 'log10') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = s[i] > 0 ? Math.log10(s[i]) : NaN;
      return { kind: 'series', data: out };
    }

    if (name === 'math.exp' || name === 'exp') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = Math.exp(s[i]);
      return { kind: 'series', data: out };
    }

    if (name === 'math.sign' || name === 'sign') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = Math.sign(s[i]);
      return { kind: 'series', data: out };
    }

    if (name === 'math.clamp') {
      const s = this.toSeries(args[0]);
      const lo = this.toSeries(args[1]);
      const hi = this.toSeries(args[2]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = Math.min(hi[i], Math.max(lo[i], s[i]));
      return { kind: 'series', data: out };
    }

    if (name === 'math.sqrt' || name === 'sqrt') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = Math.sqrt(Math.max(0, s[i]));
      return { kind: 'series', data: out };
    }

    if (name === 'math.abs' || name === 'abs') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = Math.abs(s[i]);
      return { kind: 'series', data: out };
    }

    if (name === 'math.max' || name === 'max') {
      if (args.length <= 2) {
        const a = this.toSeries(args[0]);
        const b = this.toSeries(args[1]);
        const out = new Float64Array(this.n);
        for (let i = 0; i < this.n; i++) out[i] = a[i] >= b[i] ? a[i] : b[i];
        return { kind: 'series', data: out };
      }
      const list = args.map((x) => this.toSeries(x));
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) {
        let m = list[0][i];
        for (let k = 1; k < list.length; k++) if (list[k][i] > m) m = list[k][i];
        out[i] = m;
      }
      return { kind: 'series', data: out };
    }

    if (name === 'math.min' || name === 'min') {
      if (args.length <= 2) {
        const a = this.toSeries(args[0]);
        const b = this.toSeries(args[1]);
        const out = new Float64Array(this.n);
        for (let i = 0; i < this.n; i++) out[i] = a[i] <= b[i] ? a[i] : b[i];
        return { kind: 'series', data: out };
      }
      const list = args.map((x) => this.toSeries(x));
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) {
        let m = list[0][i];
        for (let k = 1; k < list.length; k++) if (list[k][i] < m) m = list[k][i];
        out[i] = m;
      }
      return { kind: 'series', data: out };
    }

    if (name === 'color.new' || name === 'color.from_gradient') {
      return args[0] ?? { kind: 'string', value: '#3B82F6' };
    }

    if (name === 'color.rgb') {
      const r = Math.max(0, Math.min(255, Math.round(args[0] ? this.toScalar(args[0]) : 59)));
      const g = Math.max(0, Math.min(255, Math.round(args[1] ? this.toScalar(args[1]) : 130)));
      const b = Math.max(0, Math.min(255, Math.round(args[2] ? this.toScalar(args[2]) : 246)));
      const hex = `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
      return { kind: 'string', value: hex };
    }

    if (name === 'color.r' || name === 'color.g' || name === 'color.b' || name === 'color.t') {
      return { kind: 'scalar', value: 0 };
    }

    // --- Additional Math functions ---
    if (name === 'math.sin' || name === 'sin') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = Math.sin(s[i]);
      return { kind: 'series', data: out };
    }
    if (name === 'math.cos' || name === 'cos') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = Math.cos(s[i]);
      return { kind: 'series', data: out };
    }
    if (name === 'math.tan' || name === 'tan') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = Math.tan(s[i]);
      return { kind: 'series', data: out };
    }
    if (name === 'math.asin' || name === 'asin') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = Math.asin(Math.max(-1, Math.min(1, s[i])));
      return { kind: 'series', data: out };
    }
    if (name === 'math.acos' || name === 'acos') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = Math.acos(Math.max(-1, Math.min(1, s[i])));
      return { kind: 'series', data: out };
    }
    if (name === 'math.atan' || name === 'atan') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = Math.atan(s[i]);
      return { kind: 'series', data: out };
    }
    if (name === 'math.todegrees' || name === 'todegrees') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = (s[i] * 180) / Math.PI;
      return { kind: 'series', data: out };
    }
    if (name === 'math.toradians' || name === 'toradians') {
      const s = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = (s[i] * Math.PI) / 180;
      return { kind: 'series', data: out };
    }
    if (name === 'math.round_to_mintick') {
      return args[0] ?? { kind: 'scalar', value: NaN };
    }
    if (name === 'math.random') {
      const lo = args[0] ? this.toScalar(args[0]) : 0;
      const hi = args[1] ? this.toScalar(args[1]) : 1;
      return { kind: 'scalar', value: lo + Math.random() * (hi - lo) };
    }

    // --- Additional Technical Analysis functions ---
    if (name === 'ta.dema' || name === 'dema') {
      const src = this.toSeries(args[0]);
      const len = this.toScalar(args[1]);
      const e1 = calcEMA(src, len);
      const e2 = calcEMA(e1, len);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = 2 * e1[i] - e2[i];
      return { kind: 'series', data: out };
    }
    if (name === 'ta.tema' || name === 'tema') {
      const src = this.toSeries(args[0]);
      const len = this.toScalar(args[1]);
      const e1 = calcEMA(src, len);
      const e2 = calcEMA(e1, len);
      const e3 = calcEMA(e2, len);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = 3 * e1[i] - 3 * e2[i] + e3[i];
      return { kind: 'series', data: out };
    }
    if (name === 'ta.tma' || name === 'tma') {
      const src = this.toSeries(args[0]);
      const len = Math.max(1, Math.round(this.toScalar(args[1])));
      const s1 = calcSMA(src, Math.ceil(len / 2));
      return { kind: 'series', data: calcSMA(s1, Math.floor(len / 2) + 1) };
    }
    if (name === 'ta.adx') {
      const diLen = this.toScalar(args[0]);
      const adxSmooth = args[1] ? this.toScalar(args[1]) : diLen;
      const h = this.toSeries(this.env.get('high')!);
      const l = this.toSeries(this.env.get('low')!);
      const c = this.toSeries(this.env.get('close')!);
      const [, , adx] = calcDMI(h, l, c, diLen, adxSmooth);
      return { kind: 'series', data: adx };
    }
    if (name === 'ta.dc') {
      const len = this.toScalar(args[0]);
      const hi = calcHighest(this.toSeries(this.env.get('high')!), len);
      const lo = calcLowest(this.toSeries(this.env.get('low')!), len);
      const mid = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) mid[i] = (hi[i] + lo[i]) * 0.5;
      return { kind: 'tuple', items: [hi, mid, lo] };
    }
    if (name === 'ta.keltner') {
      const src = this.toSeries(args[0]);
      const len = this.toScalar(args[1]);
      const mult = this.toScalar(args[2]);
      const mid = calcEMA(src, len);
      const atr = calcATR(
        this.toSeries(this.env.get('high')!),
        this.toSeries(this.env.get('low')!),
        this.toSeries(this.env.get('close')!),
        len
      );
      const upper = new Float64Array(this.n);
      const lower = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) {
        upper[i] = mid[i] + mult * atr[i];
        lower[i] = mid[i] - mult * atr[i];
      }
      return { kind: 'tuple', items: [mid, upper, lower] };
    }
    if (name === 'ta.range') {
      const src = this.toSeries(args[0]);
      const len = this.toScalar(args[1]);
      const hi = calcHighest(src, len);
      const lo = calcLowest(src, len);
      const out = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = hi[i] - lo[i];
      return { kind: 'series', data: out };
    }
    if (name === 'ta.max') {
      const src = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      let m = -Infinity;
      for (let i = 0; i < this.n; i++) {
        if (src[i] === src[i] && src[i] > m) m = src[i];
        out[i] = m === -Infinity ? NaN : m;
      }
      return { kind: 'series', data: out };
    }
    if (name === 'ta.min') {
      const src = this.toSeries(args[0]);
      const out = new Float64Array(this.n);
      let m = Infinity;
      for (let i = 0; i < this.n; i++) {
        if (src[i] === src[i] && src[i] < m) m = src[i];
        out[i] = m === Infinity ? NaN : m;
      }
      return { kind: 'series', data: out };
    }
    if (name === 'ta.percentrank' || name === 'percentrank') {
      const src = this.toSeries(args[0]);
      const len = Math.max(1, Math.round(this.toScalar(args[1])));
      const out = new Float64Array(this.n).fill(NaN);
      for (let i = len; i < this.n; i++) {
        let count = 0;
        for (let j = 1; j <= len; j++) if (src[i - j] <= src[i]) count++;
        out[i] = (count * 100) / len;
      }
      return { kind: 'series', data: out };
    }
    if (name === 'ta.median' || name === 'median') {
      const src = this.toSeries(args[0]);
      const len = Math.max(1, Math.round(this.toScalar(args[1])));
      const out = new Float64Array(this.n).fill(NaN);
      const win: number[] = [];
      for (let i = len - 1; i < this.n; i++) {
        win.length = 0;
        for (let j = 0; j < len; j++) win.push(src[i - j]);
        win.sort((a, b) => a - b);
        const mid = Math.floor(len / 2);
        out[i] = len % 2 === 1 ? win[mid] : (win[mid - 1] + win[mid]) * 0.5;
      }
      return { kind: 'series', data: out };
    }
    if (name === 'ta.correlation' || name === 'correlation') {
      const s1 = this.toSeries(args[0]);
      const s2 = this.toSeries(args[1]);
      const len = Math.max(2, Math.round(this.toScalar(args[2])));
      const out = new Float64Array(this.n).fill(NaN);
      for (let i = len - 1; i < this.n; i++) {
        let mx = 0;
        let my = 0;
        for (let j = 0; j < len; j++) {
          mx += s1[i - j];
          my += s2[i - j];
        }
        mx /= len;
        my /= len;
        let num = 0;
        let dx = 0;
        let dy = 0;
        for (let j = 0; j < len; j++) {
          const a = s1[i - j] - mx;
          const b = s2[i - j] - my;
          num += a * b;
          dx += a * a;
          dy += b * b;
        }
        const denom = Math.sqrt(dx * dy);
        out[i] = denom === 0 ? 0 : num / denom;
      }
      return { kind: 'series', data: out };
    }
    if (name === 'ta.cog' || name === 'cog') {
      const src = this.toSeries(args[0]);
      const len = Math.max(1, Math.round(this.toScalar(args[1])));
      const out = new Float64Array(this.n).fill(NaN);
      for (let i = len - 1; i < this.n; i++) {
        let num = 0;
        let den = 0;
        for (let j = 0; j < len; j++) {
          num += src[i - j] * (j + 1);
          den += src[i - j];
        }
        out[i] = den === 0 ? NaN : -num / den;
      }
      return { kind: 'series', data: out };
    }

    // --- String functions (v4 & v5) ---
    if (name === 'tostring' || name === 'str.tostring') {
      return { kind: 'string', value: args[0] ? this.toStringVal(args[0]) : '' };
    }
    if (name === 'tonumber' || name === 'str.tonumber') {
      const raw = args[0] ? this.toStringVal(args[0]) : '';
      const parsed = Number(raw);
      return { kind: 'scalar', value: Number.isFinite(parsed) ? parsed : NaN };
    }
    if (name === 'str.format') {
      let tpl = args[0] ? this.toStringVal(args[0]) : '';
      for (let k = 1; k < args.length; k++) {
        const valStr = this.toStringVal(args[k]);
        tpl = tpl.replace(new RegExp(`\\{${k - 1}(?:,[^}]*)?\\}`, 'g'), valStr);
      }
      return { kind: 'string', value: tpl };
    }
    if (name === 'str.length') {
      return { kind: 'scalar', value: args[0] ? this.toStringVal(args[0]).length : 0 };
    }
    if (name === 'str.contains') {
      const haystack = args[0] ? this.toStringVal(args[0]) : '';
      const needle = args[1] ? this.toStringVal(args[1]) : '';
      const out = new Uint8Array(this.n);
      if (haystack.includes(needle)) out.fill(1);
      return { kind: 'bool', data: out };
    }
    if (name === 'str.replace' || name === 'str.replace_all') {
      const s = args[0] ? this.toStringVal(args[0]) : '';
      const target = args[1] ? this.toStringVal(args[1]) : '';
      const repl = args[2] ? this.toStringVal(args[2]) : '';
      return {
        kind: 'string',
        value: name === 'str.replace_all' ? s.split(target).join(repl) : s.replace(target, repl),
      };
    }
    if (name === 'str.lower') {
      return { kind: 'string', value: (args[0] ? this.toStringVal(args[0]) : '').toLowerCase() };
    }
    if (name === 'str.upper') {
      return { kind: 'string', value: (args[0] ? this.toStringVal(args[0]) : '').toUpperCase() };
    }
    if (name === 'str.substring') {
      const s = args[0] ? this.toStringVal(args[0]) : '';
      const start = args[1] ? Math.trunc(this.toScalar(args[1])) : 0;
      const end = args[2] ? Math.trunc(this.toScalar(args[2])) : undefined;
      return { kind: 'string', value: s.slice(start, end) };
    }
    if (name === 'str.startswith' || name === 'str.endswith') {
      const s = args[0] ? this.toStringVal(args[0]) : '';
      const sub = args[1] ? this.toStringVal(args[1]) : '';
      const out = new Uint8Array(this.n);
      if (name === 'str.startswith' ? s.startsWith(sub) : s.endsWith(sub)) out.fill(1);
      return { kind: 'bool', data: out };
    }
    if (name === 'str.split') {
      const s = args[0] ? this.toStringVal(args[0]) : '';
      const sep = args[1] ? this.toStringVal(args[1]) : ',';
      return { kind: 'array', items: s.split(sep).map((p) => ({ kind: 'string', value: p })) };
    }
    if (name === 'str.pos') {
      const s = args[0] ? this.toStringVal(args[0]) : '';
      const sub = args[1] ? this.toStringVal(args[1]) : '';
      return { kind: 'scalar', value: s.indexOf(sub) };
    }

    // --- Time & Ticker helpers ---
    if (name === 'timestamp') {
      if (args.length === 1 && args[0].kind === 'string') {
        const ms = Date.parse(args[0].value);
        return { kind: 'scalar', value: Number.isFinite(ms) ? ms : 0 };
      }
      const yr = args[0] ? Math.trunc(this.toScalar(args[0])) : 2025;
      const mo = args[1] ? Math.trunc(this.toScalar(args[1])) - 1 : 0;
      const da = args[2] ? Math.trunc(this.toScalar(args[2])) : 1;
      const hr = args[3] ? Math.trunc(this.toScalar(args[3])) : 0;
      const mi = args[4] ? Math.trunc(this.toScalar(args[4])) : 0;
      const sc = args[5] ? Math.trunc(this.toScalar(args[5])) : 0;
      return { kind: 'scalar', value: Date.UTC(yr, mo, da, hr, mi, sc) };
    }
    if (name === 'time' || name === 'time_close') {
      return this.env.get(name) ?? { kind: 'scalar', value: Date.now() };
    }
    if (
      name === 'year' ||
      name === 'month' ||
      name === 'weekofyear' ||
      name === 'dayofmonth' ||
      name === 'dayofweek' ||
      name === 'hour' ||
      name === 'minute' ||
      name === 'second'
    ) {
      return this.env.get(name) ?? { kind: 'scalar', value: 0 };
    }
    if (name === 'transp') {
      return args[0] ?? { kind: 'string', value: '#3B82F6' };
    }
    if (name.startsWith('ticker.')) {
      return args[0]?.kind === 'string' ? args[0] : { kind: 'string', value: name };
    }
    if (name === 'timeframe.in_seconds') {
      return { kind: 'scalar', value: 60 };
    }
    if (name === 'timeframe.from_seconds') {
      return { kind: 'string', value: '1' };
    }
    if (name === 'timeframe.change') {
      return { kind: 'bool', data: new Uint8Array(this.n) };
    }

    // --- Array functions ---
    if (name.startsWith('array.')) {
      if (name === 'array.new' || name.startsWith('array.new_')) {
        const sz = args[0] ? Math.max(0, Math.min(10000, Math.trunc(this.toScalar(args[0])))) : 0;
        const initVal: EvalValue = args[1] ?? { kind: 'scalar', value: NaN };
        return { kind: 'array', items: new Array<EvalValue>(sz).fill(initVal) };
      }
      if (name === 'array.from') {
        return { kind: 'array', items: [...args] };
      }
      const arrArg = args[0];
      const items = arrArg?.kind === 'array' ? arrArg.items : [];
      if (name === 'array.size') return { kind: 'scalar', value: items.length };
      if (name === 'array.push') {
        if (args[1] !== undefined) items.push(args[1]);
        return { kind: 'scalar', value: items.length };
      }
      if (name === 'array.unshift') {
        if (args[1] !== undefined) items.unshift(args[1]);
        return { kind: 'scalar', value: items.length };
      }
      if (name === 'array.pop') return items.pop() ?? { kind: 'scalar', value: NaN };
      if (name === 'array.shift') return items.shift() ?? { kind: 'scalar', value: NaN };
      if (name === 'array.clear') {
        items.length = 0;
        return { kind: 'scalar', value: 0 };
      }
      if (name === 'array.get') {
        const idx = args[1] ? Math.trunc(this.toScalar(args[1])) : 0;
        return items[idx] ?? { kind: 'scalar', value: NaN };
      }
      if (name === 'array.set') {
        const idx = args[1] ? Math.trunc(this.toScalar(args[1])) : 0;
        if (idx >= 0 && idx < items.length && args[2] !== undefined) items[idx] = args[2];
        return args[2] ?? { kind: 'scalar', value: NaN };
      }
      if (name === 'array.first') return items[0] ?? { kind: 'scalar', value: NaN };
      if (name === 'array.last') return items[items.length - 1] ?? { kind: 'scalar', value: NaN };
      if (name === 'array.copy') return { kind: 'array', items: [...items] };
      if (name === 'array.reverse') {
        items.reverse();
        return { kind: 'scalar', value: items.length };
      }
      if (name === 'array.sum' || name === 'array.avg' || name === 'array.min' || name === 'array.max') {
        const nums = items
          .map((it) => (it.kind === 'scalar' ? it.value : it.kind === 'series' ? it.data[this.n - 1] : NaN))
          .filter((v) => Number.isFinite(v));
        if (nums.length === 0) return { kind: 'scalar', value: NaN };
        if (name === 'array.sum') return { kind: 'scalar', value: nums.reduce((a, b) => a + b, 0) };
        if (name === 'array.avg') return { kind: 'scalar', value: nums.reduce((a, b) => a + b, 0) / nums.length };
        if (name === 'array.min') return { kind: 'scalar', value: Math.min(...nums) };
        return { kind: 'scalar', value: Math.max(...nums) };
      }
      return { kind: 'scalar', value: NaN };
    }

    // --- Safe visual / drawing / logging / chart side-effect stubs ---
    if (
      name.startsWith('label.') ||
      name.startsWith('line.') ||
      name.startsWith('box.') ||
      name.startsWith('table.') ||
      name.startsWith('linefill.') ||
      name.startsWith('polyline.') ||
      name.startsWith('matrix.') ||
      name.startsWith('map.') ||
      name.startsWith('chart.') ||
      name.startsWith('runtime.') ||
      name.startsWith('log.') ||
      name.startsWith('strategy.risk.') ||
      name.startsWith('strategy.closedtrades.') ||
      name.startsWith('strategy.opentrades.') ||
      name === 'plot' ||
      name === 'hline' ||
      name === 'fill' ||
      name === 'plotshape' ||
      name === 'plotchar' ||
      name === 'plotbar' ||
      name === 'plotcandle' ||
      name === 'plotarrow' ||
      name === 'bgcolor' ||
      name === 'barcolor' ||
      name === 'alert' ||
      name === 'alertcondition' ||
      name === 'max_bars_back'
    ) {
      return args[0] ?? { kind: 'scalar', value: NaN };
    }

    throw new Error(`تابع "${name}" در این نسخه پشتیبانی نمی‌شود`);
  }
}

// ---------------- Fast Bar-by-Bar Stateful Recurrence Solver ----------------
// Accurately executes Pine Script recursive series such as PMax/SuperTrend ratcheting stops
// (`longStopPrev = nz(longStop[1], longStop)` + `longStop := ...`), stateful trend direction
// (`dir := nz(dir[1], dir)` + `dir := ...`), and recursive MAs (`VAR := ... * nz(VAR[1])`).

type BarNode =
  | { op: 'const'; val: number }
  | { op: 'series'; data: Float64Array; offset: number }
  | { op: 'boolSeries'; data: Uint8Array; offset: number }
  | { op: 'unary'; fn: '-' | 'not'; arg: BarNode }
  | { op: 'bin'; fn: string; left: BarNode; right: BarNode }
  | { op: 'ternary'; cond: BarNode; a: BarNode; b: BarNode }
  | { op: 'call'; fn: string; args: BarNode[] };

function compileBarExpr(
  expr: string,
  env: Map<string, EvalValue>,
  overrides: Map<string, { curr: Float64Array; hist: Float64Array }>
): BarNode | null {
  let tokens: Token[];
  try {
    tokens = tokenize(expr);
  } catch {
    return null;
  }
  let pos = 0;
  let failed = false;
  const peek = () => tokens[pos] ?? { type: 'eof' as TokenType, value: '' };
  const consume = () => tokens[pos++] ?? { type: 'eof' as TokenType, value: '' };

  const parseTernary = (): BarNode => {
    const cond = parseOr();
    if (failed) return cond;
    if (peek().type === 'qmark') {
      consume();
      const a = parseTernary();
      if (peek().type !== 'colon') {
        failed = true;
        return cond;
      }
      consume();
      const b = parseTernary();
      return { op: 'ternary', cond, a, b };
    }
    return cond;
  };

  const parseOr = (): BarNode => {
    let left = parseAnd();
    while (!failed && peek().type === 'op' && peek().value === 'or') {
      consume();
      left = { op: 'bin', fn: 'or', left, right: parseAnd() };
    }
    return left;
  };

  const parseAnd = (): BarNode => {
    let left = parseCmp();
    while (!failed && peek().type === 'op' && peek().value === 'and') {
      consume();
      left = { op: 'bin', fn: 'and', left, right: parseCmp() };
    }
    return left;
  };

  const parseCmp = (): BarNode => {
    let left = parseAdd();
    while (
      !failed &&
      peek().type === 'op' &&
      ['>', '<', '>=', '<=', '==', '!='].includes(peek().value)
    ) {
      const fn = consume().value;
      left = { op: 'bin', fn, left, right: parseAdd() };
    }
    return left;
  };

  const parseAdd = (): BarNode => {
    let left = parseMul();
    while (!failed && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const fn = consume().value;
      left = { op: 'bin', fn, left, right: parseMul() };
    }
    return left;
  };

  const parseMul = (): BarNode => {
    let left = parseUnary();
    while (
      !failed &&
      peek().type === 'op' &&
      (peek().value === '*' || peek().value === '/' || peek().value === '%')
    ) {
      const fn = consume().value;
      left = { op: 'bin', fn, left, right: parseUnary() };
    }
    return left;
  };

  const parseUnary = (): BarNode => {
    if (peek().type === 'op' && peek().value === 'not') {
      consume();
      return { op: 'unary', fn: 'not', arg: parseUnary() };
    }
    if (peek().type === 'op' && peek().value === '+') {
      consume();
      return parseUnary();
    }
    if (peek().type === 'op' && peek().value === '-') {
      consume();
      return { op: 'unary', fn: '-', arg: parseUnary() };
    }
    return parsePrimary();
  };

  const ALLOWED_BAR_CALLS = new Set([
    'nz', 'na', 'iff', 'max', 'math.max', 'min', 'math.min', 'abs', 'math.abs',
    'round', 'math.round', 'floor', 'math.floor', 'ceil', 'math.ceil',
    'sqrt', 'math.sqrt', 'pow', 'math.pow', 'sign', 'math.sign', 'avg', 'math.avg',
  ]);

  const parsePrimary = (): BarNode => {
    const tok = peek();
    if (tok.type === 'num') {
      consume();
      return { op: 'const', val: Number(tok.value) };
    }
    if (tok.type === 'lparen') {
      consume();
      const inner = parseTernary();
      if (peek().type !== 'rparen') {
        failed = true;
        return inner;
      }
      consume();
      return inner;
    }
    if (tok.type === 'ident') {
      consume();
      const name = tok.value;
      if (name === 'true') return { op: 'const', val: 1 };
      if (name === 'false') return { op: 'const', val: 0 };
      if (name === 'na') return { op: 'const', val: NaN };

      if (peek().type === 'lparen') {
        if (!ALLOWED_BAR_CALLS.has(name)) {
          failed = true;
          return { op: 'const', val: NaN };
        }
        consume();
        const args: BarNode[] = [];
        while (!failed && peek().type !== 'rparen' && peek().type !== 'eof') {
          args.push(parseTernary());
          if (peek().type === 'comma') consume();
          else break;
        }
        if (peek().type !== 'rparen') {
          failed = true;
          return { op: 'const', val: NaN };
        }
        consume();
        return { op: 'call', fn: name.replace(/^math\./, ''), args };
      }

      let offset = 0;
      if (peek().type === 'lbracket') {
        consume();
        if (peek().type !== 'num') {
          failed = true;
          return { op: 'const', val: NaN };
        }
        offset = Math.max(0, Math.trunc(Number(consume().value)));
        if (peek().type !== 'rbracket') {
          failed = true;
          return { op: 'const', val: NaN };
        }
        consume();
      }

      const ov = overrides.get(name);
      if (ov) {
        return { op: 'series', data: offset > 0 ? ov.hist : ov.curr, offset };
      }
      const ev = env.get(name);
      if (!ev) {
        failed = true;
        return { op: 'const', val: NaN };
      }
      if (ev.kind === 'scalar') return { op: 'const', val: ev.value };
      if (ev.kind === 'series') return { op: 'series', data: ev.data, offset };
      if (ev.kind === 'bool') return { op: 'boolSeries', data: ev.data, offset };
      failed = true;
      return { op: 'const', val: NaN };
    }
    failed = true;
    return { op: 'const', val: NaN };
  };

  const root = parseTernary();
  if (failed || peek().type !== 'eof') return null;
  return root;
}

function evalBarNode(node: BarNode, i: number): number {
  switch (node.op) {
    case 'const':
      return node.val;
    case 'series': {
      const idx = i - node.offset;
      return idx >= 0 ? node.data[idx] : NaN;
    }
    case 'boolSeries': {
      const idx = i - node.offset;
      return idx >= 0 ? node.data[idx] : 0;
    }
    case 'unary': {
      const v = evalBarNode(node.arg, i);
      return node.fn === '-' ? -v : v === v && v !== 0 ? 0 : 1;
    }
    case 'ternary': {
      const c = evalBarNode(node.cond, i);
      return c === c && c !== 0 ? evalBarNode(node.a, i) : evalBarNode(node.b, i);
    }
    case 'bin': {
      const l = evalBarNode(node.left, i);
      const r = evalBarNode(node.right, i);
      switch (node.fn) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/': return r === 0 ? NaN : l / r;
        case '%': return r === 0 ? NaN : l % r;
        case '>': return l === l && r === r && l > r ? 1 : 0;
        case '<': return l === l && r === r && l < r ? 1 : 0;
        case '>=': return l === l && r === r && l >= r ? 1 : 0;
        case '<=': return l === l && r === r && l <= r ? 1 : 0;
        case '==': return l === l && r === r && l === r ? 1 : 0;
        case '!=': return l === l && r === r && l !== r ? 1 : 0;
        case 'and': return l === l && l !== 0 && r === r && r !== 0 ? 1 : 0;
        case 'or': return (l === l && l !== 0) || (r === r && r !== 0) ? 1 : 0;
        default: return NaN;
      }
    }
    case 'call': {
      const fn = node.fn;
      if (fn === 'nz') {
        const v = node.args[0] ? evalBarNode(node.args[0], i) : NaN;
        if (v === v) return v;
        return node.args[1] ? evalBarNode(node.args[1], i) : 0;
      }
      if (fn === 'na') {
        if (!node.args[0]) return NaN;
        const v = evalBarNode(node.args[0], i);
        return v !== v ? 1 : 0;
      }
      if (fn === 'iff') {
        const c = node.args[0] ? evalBarNode(node.args[0], i) : 0;
        return c === c && c !== 0
          ? node.args[1] ? evalBarNode(node.args[1], i) : NaN
          : node.args[2] ? evalBarNode(node.args[2], i) : NaN;
      }
      if (fn === 'max') {
        let m = -Infinity;
        for (let k = 0; k < node.args.length; k++) {
          const v = evalBarNode(node.args[k], i);
          if (v !== v) return NaN;
          if (v > m) m = v;
        }
        return m === -Infinity ? NaN : m;
      }
      if (fn === 'min') {
        let m = Infinity;
        for (let k = 0; k < node.args.length; k++) {
          const v = evalBarNode(node.args[k], i);
          if (v !== v) return NaN;
          if (v < m) m = v;
        }
        return m === Infinity ? NaN : m;
      }
      if (fn === 'abs') return Math.abs(evalBarNode(node.args[0], i));
      if (fn === 'round') return Math.round(evalBarNode(node.args[0], i));
      if (fn === 'floor') return Math.floor(evalBarNode(node.args[0], i));
      if (fn === 'ceil') return Math.ceil(evalBarNode(node.args[0], i));
      if (fn === 'sqrt') return Math.sqrt(Math.max(0, evalBarNode(node.args[0], i)));
      if (fn === 'pow') return Math.pow(evalBarNode(node.args[0], i), evalBarNode(node.args[1], i));
      if (fn === 'sign') return Math.sign(evalBarNode(node.args[0], i));
      if (fn === 'avg') {
        let sum = 0;
        for (let k = 0; k < node.args.length; k++) sum += evalBarNode(node.args[k], i);
        return node.args.length > 0 ? sum / node.args.length : NaN;
      }
      return NaN;
    }
  }
}

function tryRunStatefulRecurrence(
  currText: string,
  nextText: string | null,
  env: Map<string, EvalValue>,
  n: number
): { consumed: 1 | 2; result: EvalValue } | null {
  // Case A: `xPrev = nz(x[1], fallback)` (or `xPrev = x[1]`) followed by `x := updateExpr`
  if (nextText) {
    const prevMatch = currText.match(
      /^(?:(?:varip|var|float|int)\s+)*([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(?:nz\s*\(\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\[\s*1\s*\](?:\s*,\s*([^)]+))?\s*\)|([a-zA-Z_][a-zA-Z0-9_]*)\s*\[\s*1\s*\])$/
    );
    if (prevMatch) {
      const prevVar = prevMatch[1];
      const stateVar = prevMatch[2] || prevMatch[4];
      const fallbackStr = prevMatch[3]?.trim();
      const nextReassign = nextText.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*:=\s*(.+)$/);
      if (nextReassign && nextReassign[1] === stateVar && env.has(stateVar)) {
        const rawVal = env.get(stateVar)!;
        if (rawVal.kind === 'series' || rawVal.kind === 'scalar' || rawVal.kind === 'bool') {
          const rawSeries = toFloatSeries(rawVal, n);
          const outState = new Float64Array(n).fill(NaN);
          const outPrev = new Float64Array(n).fill(NaN);
          const overrides = new Map<string, { curr: Float64Array; hist: Float64Array }>([
            [stateVar, { curr: rawSeries, hist: outState }],
            [prevVar, { curr: outPrev, hist: outPrev }],
          ]);
          const fallbackNode = fallbackStr ? compileBarExpr(fallbackStr, env, overrides) : null;
          const updateNode = compileBarExpr(nextReassign[2].trim(), env, overrides);
          if (updateNode && (!fallbackStr || fallbackNode)) {
            for (let i = 0; i < n; i++) {
              const prevState = i > 0 ? outState[i - 1] : NaN;
              const fb = fallbackNode
                ? evalBarNode(fallbackNode, i)
                : prevMatch[2]
                  ? 0
                  : NaN;
              outPrev[i] = prevState === prevState ? prevState : fb;
              outState[i] = evalBarNode(updateNode, i);
            }
            const res: EvalValue = { kind: 'series', data: outState };
            env.set(prevVar, { kind: 'series', data: outPrev });
            env.set(stateVar, res);
            return { consumed: 2, result: res };
          }
        }
      }
    }

    // Case B: `dir := nz(dir[1], dir)` followed by `dir := updateExpr`
    const carryMatch = currText.match(
      /^([a-zA-Z_][a-zA-Z0-9_]*)\s*:=\s*nz\s*\(\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\[\s*1\s*\](?:\s*,\s*([^)]+))?\s*\)$/
    );
    if (carryMatch && carryMatch[1] === carryMatch[2] && env.has(carryMatch[1])) {
      const stateVar = carryMatch[1];
      const fallbackStr = carryMatch[3]?.trim();
      const nextReassign = nextText.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*:=\s*(.+)$/);
      if (nextReassign && nextReassign[1] === stateVar) {
        const initVal = env.get(stateVar)!;
        if (initVal.kind === 'series' || initVal.kind === 'scalar' || initVal.kind === 'bool') {
          const initSeries = toFloatSeries(initVal, n);
          const outState = new Float64Array(n).fill(NaN);
          const overrides = new Map<string, { curr: Float64Array; hist: Float64Array }>([
            [stateVar, { curr: outState, hist: outState }],
          ]);
          const fallbackOverrides = new Map<string, { curr: Float64Array; hist: Float64Array }>([
            [stateVar, { curr: initSeries, hist: outState }],
          ]);
          const fallbackNode = fallbackStr ? compileBarExpr(fallbackStr, env, fallbackOverrides) : null;
          const updateNode = compileBarExpr(nextReassign[2].trim(), env, overrides);
          if (updateNode && (!fallbackStr || fallbackNode)) {
            for (let i = 0; i < n; i++) {
              const prevState = i > 0 ? outState[i - 1] : NaN;
              const fb = fallbackNode ? evalBarNode(fallbackNode, i) : 0;
              outState[i] = prevState === prevState ? prevState : fb;
              outState[i] = evalBarNode(updateNode, i);
            }
            const res: EvalValue = { kind: 'series', data: outState };
            env.set(stateVar, res);
            return { consumed: 2, result: res };
          }
        }
      }
    }
  }

  // Case C: Single-line direct recurrence `VAR := ... VAR[1] ...`
  const directMatch = currText.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*:=\s*(.+)$/);
  if (directMatch) {
    const stateVar = directMatch[1];
    const rhs = directMatch[2].trim();
    if (new RegExp(`\\b${stateVar}\\s*\\[\\s*\\d+\\s*\\]`).test(rhs)) {
      const existing = env.get(stateVar);
      const initSeries =
        existing && (existing.kind === 'series' || existing.kind === 'scalar' || existing.kind === 'bool')
          ? toFloatSeries(existing, n)
          : new Float64Array(n).fill(NaN);
      const outState = new Float64Array(n).fill(NaN);
      const overrides = new Map<string, { curr: Float64Array; hist: Float64Array }>([
        [stateVar, { curr: initSeries, hist: outState }],
      ]);
      const node = compileBarExpr(rhs, env, overrides);
      if (node) {
        for (let i = 0; i < n; i++) {
          outState[i] = evalBarNode(node, i);
        }
        const res: EvalValue = { kind: 'series', data: outState };
        env.set(stateVar, res);
        return { consumed: 1, result: res };
      }
    }
  }

  return null;
}

// ---------------- Pine Script Runner & High-Speed Backtester ----------------

function stripComment(line: string): string {
  let inStr: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inStr) {
      if (ch === '\\' && i + 1 < line.length) {
        i++;
        continue;
      }
      if (ch === inStr) inStr = null;
    } else {
      if (ch === '"' || ch === "'") inStr = ch;
      else if (ch === '/' && line[i + 1] === '/') return line.slice(0, i);
    }
  }
  return line;
}

function splitTopLevelArgs(argStr: string): string[] {
  const result: string[] = [];
  let depth = 0;
  let inStr: string | null = null;
  let current = '';

  for (let i = 0; i < argStr.length; i++) {
    const ch = argStr[i];
    if (inStr) {
      current += ch;
      if (ch === '\\' && i + 1 < argStr.length) {
        current += argStr[++i];
        continue;
      }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      current += ch;
      continue;
    }
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;

    if (ch === ',' && depth === 0) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) result.push(current.trim());
  return result;
}

function emptyResult(strategyName: string, error?: string): BacktestResult {
  return {
    strategyName,
    metrics: {
      netProfit: 0,
      netProfitPct: 0,
      finalEquity: 0,
      totalTrades: 0,
      winningTrades: 0,
      losingTrades: 0,
      winRate: 0,
      profitFactor: 0,
      grossProfit: 0,
      grossLoss: 0,
      maxDrawdown: 0,
      maxDrawdownPct: 0,
      avgWin: 0,
      avgLoss: 0,
      payoffRatio: 0,
      buyAndHoldPct: 0,
      liquidationCount: 0,
      totalLiquidatedLoss: 0,
    },
    trades: [],
    equityCurve: [],
    plots: [],
    markers: [],
    liquidations: [],
    error,
  };
}

/**
 * Downsamples equity curve to <= maxPoints while preserving start, end,
 * liquidation timestamps, and local peaks/troughs so drawdown visual accuracy stays exact.
 */
function downsampleEquityCurve(
  times: Float64Array,
  values: Float64Array,
  maxPoints = 2000,
  mustKeepTimes?: Set<number>
): { time: number; value: number }[] {
  const n = values.length;
  if (n <= maxPoints) {
    const out = new Array<{ time: number; value: number }>(n);
    for (let i = 0; i < n; i++) {
      out[i] = { time: times[i], value: Math.round(values[i] * 100) / 100 };
    }
    return out;
  }

  const bucketCount = Math.floor(maxPoints / 2);
  const bucketSize = n / bucketCount;
  const out: { time: number; value: number }[] = [];
  let lastTime = -1;

  for (let b = 0; b < bucketCount; b++) {
    const start = Math.floor(b * bucketSize);
    const end = Math.min(n, Math.floor((b + 1) * bucketSize));
    if (start >= end) continue;

    let minIdx = start;
    let maxIdx = start;
    let minVal = values[start];
    let maxVal = values[start];
    const extraIdxs: number[] = [];

    for (let i = start; i < end; i++) {
      const v = values[i];
      if (v < minVal) {
        minVal = v;
        minIdx = i;
      }
      if (v > maxVal) {
        maxVal = v;
        maxIdx = i;
      }
      if (mustKeepTimes && mustKeepTimes.size > 0 && mustKeepTimes.has(times[i])) {
        extraIdxs.push(i);
      }
    }

    const picked = new Set<number>([minIdx, maxIdx, ...extraIdxs]);
    const sortedPicked = Array.from(picked).sort((a, c) => a - c);
    for (let p = 0; p < sortedPicked.length; p++) {
      const idx = sortedPicked[p];
      if (times[idx] > lastTime) {
        out.push({ time: times[idx], value: Math.round(values[idx] * 100) / 100 });
        lastTime = times[idx];
      }
    }
  }

  if (times[n - 1] > lastTime) {
    out.push({ time: times[n - 1], value: Math.round(values[n - 1] * 100) / 100 });
  }
  return out;
}

export interface BacktestRunOptions {
  includePlots?: boolean;
  includeMarkers?: boolean;
  maxTrades?: number;
  skipSignalsOnLastBar?: boolean;
  /** @deprecated No longer defers forming-bar TSL; kept for signature compatibility */
  ignoreSameBarTrailPullbackOnLastBar?: boolean;
  /**
   * Permanent live intrabar risk exits already executed in real time (e.g. TSL/SL/TP/LIQ).
   * Once price hits TSL live on a candle, locking it guarantees the position stays closed at that
   * exact price and the trailing stop NEVER resurrects or keeps moving even if the bar later closes green.
   */
  lockedRiskExits?: LockedRiskExit[];
}

export interface SeriesColumns {
  times: Float64Array;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
}

export function runPineBacktest(
  script: string,
  candles: Candle[],
  settings: BacktestSettings,
  options?: BacktestRunOptions
): BacktestResult {
  if (!candles || candles.length < 30) {
    return emptyResult('استراتژی', 'دیتای کافی برای اجرای بکتست موجود نیست.');
  }

  const n = candles.length;
  const times = new Float64Array(n);
  const open = new Float64Array(n);
  const high = new Float64Array(n);
  const low = new Float64Array(n);
  const close = new Float64Array(n);
  const volume = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const c = candles[i];
    times[i] = c.time;
    open[i] = c.open;
    high[i] = c.high;
    low[i] = c.low;
    close[i] = c.close;
    volume[i] = c.volume;
  }

  return runPineBacktestCore(script, { times, open, high, low, close, volume }, settings, options);
}

/**
 * Zero-object-allocation backtester directly on a packed Float64Array
 * ([timeSec, open, high, low, close, volume] per bar). Handles 4M+ 1m bars smoothly.
 */
export function runPineBacktestFromBuffer(
  script: string,
  buffer: Float64Array,
  settings: BacktestSettings,
  options?: BacktestRunOptions
): BacktestResult {
  const n = Math.floor(buffer.length / 6);
  if (n < 30) {
    return emptyResult('استراتژی', 'در بازه تاریخی انتخاب‌شده کندل کافی برای بکتست وجود ندارد.');
  }

  const times = new Float64Array(n);
  const open = new Float64Array(n);
  const high = new Float64Array(n);
  const low = new Float64Array(n);
  const close = new Float64Array(n);
  const volume = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const off = i * 6;
    times[i] = buffer[off];
    open[i] = buffer[off + 1];
    high[i] = buffer[off + 2];
    low[i] = buffer[off + 3];
    close[i] = buffer[off + 4];
    volume[i] = buffer[off + 5];
  }

  return runPineBacktestCore(script, { times, open, high, low, close, volume }, settings, options);
}

/**
 * Direct column-oriented backtester avoiding intermediate packed-buffer duplication on 3M+ bars.
 */
export function runPineBacktestFromColumns(
  script: string,
  cols: SeriesColumns,
  settings: BacktestSettings,
  options?: BacktestRunOptions
): BacktestResult {
  if (!cols || cols.close.length < 30) {
    return emptyResult('استراتژی', 'در بازه تاریخی انتخاب‌شده کندل کافی برای بکتست وجود ندارد.');
  }
  return runPineBacktestCore(script, cols, settings, options);
}

function runPineBacktestCore(
  script: string,
  cols: SeriesColumns,
  settings: BacktestSettings,
  options?: BacktestRunOptions
): BacktestResult {
  const includePlots = options?.includePlots ?? true;
  const includeMarkers = options?.includeMarkers ?? true;
  const maxTrades = options?.maxTrades ?? Infinity;

  const { times, open, high, low, close, volume } = cols;
  const n = close.length;

  const hl2 = new Float64Array(n);
  const hlc3 = new Float64Array(n);
  const ohlc4 = new Float64Array(n);

  let priceSum = 0;
  for (let i = 0; i < n; i++) {
    const h = high[i];
    const l = low[i];
    const cl = close[i];
    hl2[i] = (h + l) * 0.5;
    hlc3[i] = (h + l + cl) / 3;
    ohlc4[i] = (open[i] + h + l + cl) * 0.25;
    priceSum += cl;
  }

  const { env } = buildBasePineEnv(times, open, high, low, close, volume, hl2, hlc3, ohlc4);

  let strategyName = 'استراتژی سفارشی';
  const plots: PlotLine[] = [];
  const actions: StrategyAction[] = [];
  let scriptAllowedDirection: 'both' | 'long_only' | 'short_only' | null = null;

  const condStack: Array<{ indent: number; cond: BoolSeries }> = [];
  let lastIfCondition: BoolSeries | null = null;
  let lastIfIndent = -1;

  const avgPrice = priceSum / n;

  try {
    const prepared = preparePineScript(script);
    if (prepared.missingImports.length > 0) {
      throw new Error(
        `کتابخانه پاین‌اسکریپت یافت نشد: "${prepared.missingImports[0]}". لطفاً آن را در بخش «کتابخانه‌های پاین‌اسکریپت» پنل ادمین اضافه و فعال کنید.`
      );
    }
    const funcs = prepared.functions;

    for (let idx = 0; idx < prepared.lines.length; idx++) {
      const { lineNumber, indent, text: trimmed } = prepared.lines[idx];
      if (!trimmed) continue;

      try {
      while (condStack.length > 0 && indent <= condStack[condStack.length - 1].indent) {
        condStack.pop();
      }
      const activeCondition = condStack.length > 0 ? condStack[condStack.length - 1].cond : null;

      if (/^(strategy|indicator|study|library)\s*\(/.test(trimmed)) {
        const titleMatch = trimmed.match(/\(\s*(?:title\s*=\s*)?["']([^"']+)["']/);
        if (titleMatch) strategyName = titleMatch[1];
        continue;
      }

      if (/^import\s+/.test(trimmed)) {
        continue;
      }

      // Support both `plot(...)` and variable-assigned `p1 = plot(...)`
      const plotMatch = trimmed.match(
        /^(?:(?:varip|var)\s+)?(?:([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*)?plot\s*\((.*)\)$/
      );
      if (plotMatch) {
        const assignedVar = plotMatch[1];
        const argParts = splitTopLevelArgs(plotMatch[2]);
        let seriesData: Float64Array | null = null;
        if (argParts.length > 0) {
          const seriesExpr = argParts[0].replace(/^series\s*=\s*/, '');
          const evaluated = new ExprEvaluator(seriesExpr, env, n, funcs).parse();
          if (evaluated.kind === 'series') {
            seriesData = evaluated.data;
          } else if (evaluated.kind === 'scalar') {
            seriesData = new Float64Array(n);
            seriesData.fill(evaluated.value);
          } else if (evaluated.kind === 'bool') {
            seriesData = new Float64Array(n);
            for (let k = 0; k < n; k++) seriesData[k] = evaluated.data[k];
          }
        }
        if (assignedVar) {
          env.set(
            assignedVar,
            seriesData ? { kind: 'series', data: seriesData } : { kind: 'scalar', value: NaN }
          );
        }

        const isHiddenPlot =
          argParts.some((p) => /^display\s*=\s*display\.none\b/.test(p)) ||
          argParts.some((p) => /^linewidth\s*=\s*0\b/.test(p));

        if (includePlots && seriesData && !isHiddenPlot) {
          let title = `Line ${plots.length + 1}`;
          let color = '#3B82F6';

          for (let p = 1; p < argParts.length; p++) {
            const part = argParts[p];
            const titleNamed = part.match(/^title\s*=\s*["']([^"']+)["']$/);
            if (titleNamed) {
              title = titleNamed[1];
              continue;
            }
            const plainStr = part.match(/^["']([^"']+)["']$/);
            if (plainStr && p === 1) {
              title = plainStr[1];
              continue;
            }
            const colorNamed = part.match(/^color\s*=\s*(.+)$/);
            if (colorNamed) {
              const cVal = colorNamed[1].trim();
              const resolved = resolveColorLiteral(cVal);
              if (resolved) color = resolved;
              else {
                const innerColor = cVal.match(/color\.[a-z]+/);
                if (innerColor && COLOR_MAP[innerColor[0]]) color = COLOR_MAP[innerColor[0]];
              }
            }
          }

          const step = Math.max(1, Math.floor(n / 500));
          let sumVals = 0;
          let cnt = 0;
          for (let k = 0; k < n; k += step) {
            const v = seriesData[k];
            if (v === v && Number.isFinite(v)) {
              sumVals += v;
              cnt++;
            }
          }
          const meanVal = cnt > 0 ? sumVals / cnt : 0;
          const isOverlay = meanVal > avgPrice * 0.25 && meanVal < avgPrice * 4;

          plots.push({
            title,
            color,
            isOverlay,
            values: seriesData,
          });
        }
        continue;
      }

      // Support variable-assigned `h1 = hline(...)` as well as standalone visual calls
      const hlineAssign = trimmed.match(
        /^(?:(?:varip|var)\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*hline\s*\((.*)\)$/
      );
      if (hlineAssign) {
        env.set(hlineAssign[1], { kind: 'scalar', value: NaN });
        continue;
      }

      if (
        /^(hline|fill|bgcolor|barcolor|plotshape|plotchar|plotbar|plotcandle|plotarrow|alert|alertcondition|max_bars_back|label\.|line\.|box\.|table\.|linefill\.|polyline\.|log\.|runtime\.)\s*[(a-zA-Z_]/.test(
          trimmed
        )
      ) {
        continue;
      }

      const ifMatch = trimmed.match(/^(else\s+)?if\s+(.+)$/);
      if (ifMatch) {
        const isElseIf = Boolean(ifMatch[1]);
        const rest = ifMatch[2].trim();
        const inlineStratIdx = rest.search(
          /\bstrategy\.(?:entry|order|close_all|close|exit|cancel_all|cancel|risk\.[a-zA-Z_]+)\s*\(/
        );
        if (inlineStratIdx > 0) {
          const condStr = rest.slice(0, inlineStratIdx).trim();
          const actionStr = rest.slice(inlineStratIdx).trim();
          const condVal = new ExprEvaluator(condStr, env, n, funcs).parse();
          let condBool = toBoolArray(condVal, n);
          if (activeCondition) {
            const nested = new Uint8Array(n);
            for (let k = 0; k < n; k++) nested[k] = activeCondition[k] & condBool[k];
            condBool = nested;
          }
          parseStrategyAction(actionStr, condBool, actions, lineNumber, env, n, funcs);
        } else {
          const condVal = new ExprEvaluator(rest, env, n, funcs).parse();
          const condBool = toBoolArray(condVal, n);
          let effCond = condBool;
          if (isElseIf && lastIfCondition && lastIfIndent === indent) {
            const combined = new Uint8Array(n);
            const nextCumulative = new Uint8Array(n);
            for (let k = 0; k < n; k++) {
              combined[k] = lastIfCondition[k] ? 0 : condBool[k];
              nextCumulative[k] = lastIfCondition[k] | condBool[k];
            }
            effCond = combined;
            lastIfCondition = nextCumulative;
          } else {
            lastIfCondition = condBool;
            lastIfIndent = indent;
          }
          if (activeCondition) {
            const nested = new Uint8Array(n);
            for (let k = 0; k < n; k++) nested[k] = activeCondition[k] & effCond[k];
            effCond = nested;
          }
          condStack.push({ indent, cond: effCond });
        }
        continue;
      }

      if (/^else\b/.test(trimmed)) {
        const prev = lastIfIndent === indent ? lastIfCondition : null;
        if (prev) {
          const inv = new Uint8Array(n);
          for (let k = 0; k < n; k++) inv[k] = prev[k] ? 0 : 1;
          let effCond = inv;
          if (activeCondition) {
            const nested = new Uint8Array(n);
            for (let k = 0; k < n; k++) nested[k] = activeCondition[k] & inv[k];
            effCond = nested;
          }
          condStack.push({ indent, cond: effCond });
        }
        continue;
      }

      if (/^(for|while|switch)\b/.test(trimmed)) {
        continue;
      }

      if (trimmed.startsWith('strategy.')) {
        const allowDirMatch = trimmed.match(/^strategy\.risk\.allow_entry_in\s*\((.*)\)$/);
        if (allowDirMatch) {
          const argExpr = allowDirMatch[1].trim().replace(/^value\s*=\s*/, '');
          if (argExpr) {
            const dirVal = new ExprEvaluator(argExpr, env, n, funcs).parse();
            if (dirVal.kind === 'string') {
              if (dirVal.value === 'strategy.direction.long' || dirVal.value === 'long') {
                scriptAllowedDirection = 'long_only';
              } else if (dirVal.value === 'strategy.direction.short' || dirVal.value === 'short') {
                scriptAllowedDirection = 'short_only';
              } else if (dirVal.value === 'strategy.direction.all' || dirVal.value === 'all') {
                scriptAllowedDirection = 'both';
              }
            }
          }
          continue;
        }
        const cond = activeCondition ?? new Uint8Array(n);
        parseStrategyAction(trimmed, cond, actions, lineNumber, env, n, funcs);
        continue;
      }

      const tupleMatch = trimmed.match(/^\[([^\]]+)\]\s*=(?!=)\s*(.+)$/);
      if (tupleMatch) {
        const vars = tupleMatch[1].split(',').map((v) => v.trim());
        const exprVal = new ExprEvaluator(tupleMatch[2].trim(), env, n, funcs).parse();
        if (exprVal.kind !== 'tuple') {
          throw new Error(`خط ${lineNumber}: خروجی عبارت چندمقداری (Tuple) نیست`);
        }
        vars.forEach((varName, vi) => {
          if (varName && varName !== '_' && exprVal.items[vi]) {
            env.set(varName, { kind: 'series', data: exprVal.items[vi] });
          }
        });
        continue;
      }

      if (!activeCondition) {
        const nextPrepared = prepared.lines[idx + 1];
        const nextText = nextPrepared && nextPrepared.indent === indent ? nextPrepared.text : null;
        const rec = tryRunStatefulRecurrence(trimmed, nextText, env, n);
        if (rec) {
          if (rec.consumed === 2) idx++;
          continue;
        }
      }

      const assignedIfMatch = trimmed.match(
        /^(?:(?:export|varip|var|const|simple|series)\s+)*(?:(?:int|float|bool|string|color)\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*:?=(?!=)\s*if\s+(.+)$/
      );
      if (assignedIfMatch) {
        const varName = assignedIfMatch[1];
        const firstCondExpr = assignedIfMatch[2].trim();
        if (!env.has(varName)) {
          env.set(varName, { kind: 'scalar', value: NaN });
        }
        const res = evalIfExprLines(
          prepared.lines,
          idx,
          indent,
          firstCondExpr,
          env,
          n,
          funcs,
          activeCondition
        );
        env.set(varName, res.value);
        idx = res.endIdx;
        continue;
      }

      const assignMatch = trimmed.match(
        /^(?:(?:export|varip|var|const|simple|series)\s+)*(?:(?:int|float|bool|string|color|label|line|box|table|linefill|polyline|plot|hline|array<[^>]+>|matrix<[^>]+>|map<[^>]+>)(?:\[\])?\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*:?=(?!=)\s*(.+)$/
      );
      if (assignMatch) {
        const varName = assignMatch[1];
        const exprStr = assignMatch[2].trim();
        if (!env.has(varName) && new RegExp(`\\b${varName}\\s*\\[`).test(exprStr)) {
          env.set(varName, { kind: 'scalar', value: NaN });
        }
        const val = new ExprEvaluator(exprStr, env, n, funcs).parse();
        if (activeCondition && env.has(varName) && val.kind !== 'tuple' && val.kind !== 'array') {
          const prevVal = env.get(varName)!;
          if (val.kind === 'string' || prevVal.kind === 'string') {
            env.set(varName, activeCondition[n - 1] ? val : prevVal);
            continue;
          }
          if (prevVal.kind === 'series' || prevVal.kind === 'scalar' || prevVal.kind === 'bool') {
            const prevSeries = toFloatSeries(prevVal, n);
            const nextSeries = toFloatSeries(val, n);
            const merged = new Float64Array(n);
            for (let k = 0; k < n; k++) merged[k] = activeCondition[k] ? nextSeries[k] : prevSeries[k];
            env.set(varName, { kind: 'series', data: merged });
            continue;
          }
        }
        env.set(varName, val);
        continue;
      }

      // Standalone function call statement (e.g. `f_printscr(...)`, `array.push(...)`, user helpers)
      if (/^[a-zA-Z_][a-zA-Z0-9_.]*\s*\(.*\)$/.test(trimmed)) {
        new ExprEvaluator(trimmed, env, n, funcs).parse();
        continue;
      }

      throw new Error(`خط ${lineNumber}: دستور ناشناخته یا پشتیبانی‌نشده: "${trimmed.slice(0, 48)}"`);
      } catch (lineErr) {
        const lMsg = lineErr instanceof Error ? lineErr.message : String(lineErr);
        throw new Error(/^خط\s*\d+/.test(lMsg) ? lMsg : `خط ${lineNumber}: ${lMsg}`);
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'خطا در تفسیر کد Pine Script';
    return emptyResult(strategyName, msg);
  }

  // ---------------- Bar-by-Bar Portfolio Simulation (4M+ bar tuned) ----------------

  const trades: TradeRecord[] = [];
  const markers: ChartMarker[] = [];
  const liquidations: LiquidationEvent[] = [];
  const liquidationTimeSet = new Set<number>();
  const rawEquity = new Float64Array(n);

  let equity = settings.initialCapital;
  let cumulativeRealizedPnl = 0;
  let peakEquity = settings.initialCapital;
  let maxDrawdown = 0;
  let maxDrawdownPct = 0;
  let totalTradesCount = 0;
  let tradeRecordSeq = 0;
  let winningTrades = 0;
  let losingTrades = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let liquidationCount = 0;
  let totalLiquidatedLoss = 0;

  interface OpenPosition {
    direction: 'long' | 'short';
    entryPrice: number;
    entryTime: number;
    entryBar: number;
    quantity: number;
    marginUsed: number;
    liquidationPrice: number | null;
    entryCommission: number;
    highestPrice: number;
    lowestPrice: number;
    fixedStopPrice: number | null;
    takeProfitPrice: number | null;
    trailingStopPrice: number | null;
    trailingActivated: boolean;
    sarAf: number;
    sarEp: number;
    stepLevel: number;
    alertSkipped?: boolean;
  }

  const portfolio: { position: OpenPosition | null } = { position: null };

  const commRate = Math.max(0, settings.commissionPct) / 100;
  const liqEnabled = Boolean(settings.liquidationEnabled);
  const leverage = liqEnabled
    ? Math.max(1, Math.min(125, Math.round(Number.isFinite(Number(settings.leverage)) ? Number(settings.leverage) : 10)))
    : 1;
  const marginMode: MarginMode = settings.marginMode === 'cross' ? 'cross' : 'isolated';
  // Standard perpetual tier-1 Maintenance Margin Rate (0.5%, scaled safely at >80x)
  const mmr = liqEnabled ? Math.min(0.005, 0.4 / leverage) : 0;

  const fixedSlEnabled =
    settings.stopLossEnabled !== undefined ? settings.stopLossEnabled : settings.stopLossPct > 0;
  const tpEnabled =
    settings.takeProfitEnabled !== undefined ? settings.takeProfitEnabled : settings.takeProfitPct > 0;
  const slRate = fixedSlEnabled ? Math.max(0, settings.stopLossPct) / 100 : 0;
  const tpRate = tpEnabled ? Math.max(0, settings.takeProfitPct) / 100 : 0;
  const posSizeFraction = Math.min(1, Math.max(0.01, settings.positionSizePct / 100));
  const posSizeMode = settings.positionSizeMode === 'fixed_usd' ? 'fixed_usd' : 'percent';
  const posSizeUsd = Math.max(1, Number(settings.positionSizeUsd ?? settings.initialCapital * posSizeFraction));
  const compoundProfit = Boolean(settings.compoundProfit);
  const compoundProfitRatio =
    Math.max(1, Math.min(100, Number(settings.compoundProfitPct ?? 100) || 100)) / 100;

  const trailEnabled = Boolean(settings.trailingStopEnabled);
  const trailType = settings.trailingStopType ?? 'percent';
  const trailPctRate = Math.max(0.01, Number(settings.trailingStopPct ?? 2.0)) / 100;
  const trailActRate = Math.max(0, Number(settings.trailingActivationPct ?? 0)) / 100;
  const trailAtrPeriod = Math.max(2, Math.min(200, Math.round(Number(settings.trailingAtrPeriod ?? 14))));
  const trailAtrMult = Math.max(0.2, Math.min(20, Number(settings.trailingAtrMult ?? 2.5)));
  const trailSwingLookback = Math.max(2, Math.min(200, Math.round(Number(settings.trailingSwingLookback ?? 10))));
  const trailStepRate = Math.max(0.01, Number(settings.trailingStepPct ?? 1.0)) / 100;
  const trailSarStep = Math.max(0.002, Math.min(0.2, Number(settings.trailingSarStep ?? 0.02)));
  const trailSarMax = Math.max(trailSarStep, Math.min(0.5, Number(settings.trailingSarMax ?? 0.2)));
  const shouldEmitRiskPlots =
    includePlots &&
    settings.showRiskLevelsOnChart === true &&
    (slRate > 0 || tpRate > 0 || trailEnabled);
  const reverseSignals = Boolean(settings.reverseSignals);
  const ignoreOppositeSignalExit = Boolean(settings.ignoreOppositeSignalExit);
  const tradeDirection: 'both' | 'long_only' | 'short_only' =
    settings.tradeDirection === 'long_only' ||
    settings.tradeDirection === 'short_only' ||
    settings.tradeDirection === 'both'
      ? settings.tradeDirection
      : settings.allowShort === false
        ? 'long_only'
        : 'both';
  const canOpenLong =
    (tradeDirection === 'both' || tradeDirection === 'long_only') &&
    (scriptAllowedDirection === null ||
      scriptAllowedDirection === 'both' ||
      scriptAllowedDirection === 'long_only');
  const canOpenShort =
    (tradeDirection === 'both' || tradeDirection === 'short_only') &&
    (scriptAllowedDirection === null ||
      scriptAllowedDirection === 'both' ||
      scriptAllowedDirection === 'short_only');

  const activeCandleRules = getActiveEntryCandleRules(settings);
  const candleFilterLogic = normalizeEntryCandleFilterLogic(settings.entryCandleFilterLogic);
  const proFilters = normalizeEntryFilters(settings.entryFilters);
  const cooldownCfg = proFilters.postSlCooldown;
  const winAlertSkipCfg = proFilters.postWinAlertSkip;
  const atrVolCfg = proFilters.atrVolatility;
  const volRatioCfg = proFilters.volumeRatio;
  const sessCfg = proFilters.sessionTime;
  const trendCfg = proFilters.trendAdx;

  const atrVolActive = atrVolCfg.enabled && (atrVolCfg.minAtrPct > 0 || atrVolCfg.maxAtrPct > 0);
  const volRatioActive = volRatioCfg.enabled && (volRatioCfg.minRatio > 0 || volRatioCfg.maxRatio > 0);
  const sessActive = sessCfg.enabled && (sessCfg.hoursUtc.length > 0 || sessCfg.daysUtc.length > 0);
  const trendEmaActive = trendCfg.enabled && trendCfg.emaEnabled;
  const trendAdxActive =
    trendCfg.enabled && trendCfg.adxEnabled && (trendCfg.minAdx > 0 || trendCfg.maxAdx > 0);

  const filterAtrSeries = atrVolActive ? calcATR(high, low, close, atrVolCfg.period) : null;
  const filterVolSmaSeries = volRatioActive ? calcSMA(volume, volRatioCfg.maPeriod) : null;
  const filterEmaSeries = trendEmaActive ? calcEMA(close, trendCfg.emaPeriod) : null;
  const filterAdxSeries = trendAdxActive ? calcADX(high, low, close, trendCfg.adxPeriod) : null;

  const sessHasHours = sessActive && sessCfg.hoursUtc.length > 0;
  const sessHasDays = sessActive && sessCfg.daysUtc.length > 0;
  const sessHourFlags = sessHasHours ? new Uint8Array(24) : null;
  const sessDayFlags = sessHasDays ? new Uint8Array(7) : null;
  if (sessHourFlags) {
    for (const h of sessCfg.hoursUtc) {
      if (h >= 0 && h < 24) sessHourFlags[h] = 1;
    }
  }
  if (sessDayFlags) {
    for (const d of sessCfg.daysUtc) {
      if (d >= 0 && d < 7) sessDayFlags[d] = 1;
    }
  }

  let consecutiveSlStreak = 0;
  let cooldownUntilBar = -1;
  let winAlertSkipRemaining = 0;

  let filteredEntryCount = 0;
  const filteredBreakdown = {
    candleSize: 0,
    postSlCooldown: 0,
    postWinAlertSkip: 0,
    atrVolatility: 0,
    volumeRatio: 0,
    sessionTime: 0,
    trendAdx: 0,
  };

  const isEntryCandleTooLarge = (
    cOpen: number,
    cHigh: number,
    cLow: number,
    cClose: number
  ): boolean => {
    if (activeCandleRules.length === 0) return false;
    const base = cOpen > 0 ? cOpen : cLow > 0 ? cLow : cClose;
    if (!Number.isFinite(base) || base <= 0) return false;

    const bodyTop = cOpen >= cClose ? cOpen : cClose;
    const bodyBottom = cOpen <= cClose ? cOpen : cClose;
    const isBull = cClose > cOpen;
    const isBear = cClose < cOpen;

    for (let r = 0; r < activeCandleRules.length; r++) {
      const rule = activeCandleRules[r];
      let matched = true;
      if (rule.direction === 'bullish' && !isBull) {
        matched = false;
      } else if (rule.direction === 'bearish' && !isBear) {
        matched = false;
      } else {
        let span = 0;
        if (rule.mode === 'body') {
          span = Math.abs(cClose - cOpen);
        } else if (rule.mode === 'shadow') {
          span = Math.max(0, cHigh - bodyTop) + Math.max(0, bodyBottom - cLow);
        } else if (rule.mode === 'upper_shadow') {
          span = Math.max(0, cHigh - bodyTop);
        } else if (rule.mode === 'lower_shadow') {
          span = Math.max(0, bodyBottom - cLow);
        } else {
          span = Math.max(0, cHigh - cLow);
        }
        const pct = (span / base) * 100;
        matched = Number.isFinite(pct) && pct > rule.maxPct;
      }

      if (candleFilterLogic === 'all') {
        if (!matched) return false;
      } else {
        if (matched) return true;
      }
    }

    return candleFilterLogic === 'all';
  };

  const isEntryBlockedByFilters = (
    dir: 'long' | 'short',
    barIdx: number,
    barTimeSec: number,
    cOpen: number,
    cHigh: number,
    cLow: number,
    cClose: number
  ): boolean => {
    // 1. Multi-rule Entry Candle Size filter
    if (isEntryCandleTooLarge(cOpen, cHigh, cLow, cClose)) {
      filteredEntryCount++;
      filteredBreakdown.candleSize++;
      return true;
    }

    // 2. Post-SL Cooldown filter
    if (cooldownCfg.enabled && barIdx <= cooldownUntilBar) {
      filteredEntryCount++;
      filteredBreakdown.postSlCooldown++;
      return true;
    }

    // 3. Session / Time-of-Day & Weekday filter (UTC)
    if (sessActive) {
      const dt = new Date(barTimeSec * 1000);
      const hourMatch = sessHourFlags ? sessHourFlags[dt.getUTCHours()] === 1 : false;
      const dayMatch = sessDayFlags ? sessDayFlags[dt.getUTCDay()] === 1 : false;
      if (sessCfg.mode === 'block') {
        if ((sessHasHours && hourMatch) || (sessHasDays && dayMatch)) {
          filteredEntryCount++;
          filteredBreakdown.sessionTime++;
          return true;
        }
      } else {
        // 'allow': must match selected hours (if any) AND selected days (if any)
        if ((sessHasHours && !hourMatch) || (sessHasDays && !dayMatch)) {
          filteredEntryCount++;
          filteredBreakdown.sessionTime++;
          return true;
        }
      }
    }

    // 4. ATR% Volatility filter
    if (filterAtrSeries) {
      const atrVal = filterAtrSeries[barIdx];
      const refPrice = cClose > 0 ? cClose : cOpen;
      if (Number.isFinite(atrVal) && refPrice > 0) {
        const atrPct = (atrVal / refPrice) * 100;
        if (
          (atrVolCfg.minAtrPct > 0 && atrPct < atrVolCfg.minAtrPct) ||
          (atrVolCfg.maxAtrPct > 0 && atrPct > atrVolCfg.maxAtrPct)
        ) {
          filteredEntryCount++;
          filteredBreakdown.atrVolatility++;
          return true;
        }
      }
    }

    // 5. Relative Volume Ratio filter
    if (filterVolSmaSeries) {
      const volSma = filterVolSmaSeries[barIdx];
      const barVol = volume[barIdx];
      if (Number.isFinite(volSma) && volSma > 0 && Number.isFinite(barVol) && barVol >= 0) {
        const ratio = barVol / volSma;
        if (
          (volRatioCfg.minRatio > 0 && ratio < volRatioCfg.minRatio) ||
          (volRatioCfg.maxRatio > 0 && ratio > volRatioCfg.maxRatio)
        ) {
          filteredEntryCount++;
          filteredBreakdown.volumeRatio++;
          return true;
        }
      }
    }

    // 6. EMA Trend & ADX Strength filter
    if (filterEmaSeries) {
      const emaVal = filterEmaSeries[barIdx];
      if (Number.isFinite(emaVal)) {
        const allowByEma =
          trendCfg.emaMode === 'with_trend'
            ? dir === 'long'
              ? cClose >= emaVal
              : cClose <= emaVal
            : dir === 'long'
              ? cClose <= emaVal
              : cClose >= emaVal;
        if (!allowByEma) {
          filteredEntryCount++;
          filteredBreakdown.trendAdx++;
          return true;
        }
      }
    }
    if (filterAdxSeries) {
      const adxVal = filterAdxSeries[barIdx];
      if (Number.isFinite(adxVal)) {
        if (
          (trendCfg.minAdx > 0 && adxVal < trendCfg.minAdx) ||
          (trendCfg.maxAdx > 0 && adxVal > trendCfg.maxAdx)
        ) {
          filteredEntryCount++;
          filteredBreakdown.trendAdx++;
          return true;
        }
      }
    }

    return false;
  };

  // Precompute ATR series only when ATR/Chandelier trailing stop is active
  let atrSeries: Float64Array | null = null;
  if (trailEnabled && trailType === 'atr') {
    atrSeries = new Float64Array(n);
    let rma = 0;
    for (let i = 0; i < n; i++) {
      const tr =
        i === 0
          ? high[i] - low[i]
          : Math.max(
              high[i] - low[i],
              Math.abs(high[i] - close[i - 1]),
              Math.abs(low[i] - close[i - 1])
            );
      if (i < trailAtrPeriod) {
        rma += tr;
        atrSeries[i] = rma / (i + 1);
      } else if (i === trailAtrPeriod) {
        rma = (rma + tr) / (trailAtrPeriod + 1);
        atrSeries[i] = rma;
      } else {
        rma = (rma * (trailAtrPeriod - 1) + tr) / trailAtrPeriod;
        atrSeries[i] = rma;
      }
    }
  }

  const fixedSlPlot = shouldEmitRiskPlots && slRate > 0 ? new Float64Array(n).fill(NaN) : null;
  const trailPlot = shouldEmitRiskPlots && trailEnabled ? new Float64Array(n).fill(NaN) : null;
  const tpPlot = shouldEmitRiskPlots && tpRate > 0 ? new Float64Array(n).fill(NaN) : null;

  const computeSwingLevel = (dir: 'long' | 'short', barIdx: number): number => {
    const start = Math.max(0, barIdx - trailSwingLookback + 1);
    if (dir === 'long') {
      let minL = low[start];
      for (let k = start + 1; k <= barIdx; k++) {
        if (low[k] < minL) minL = low[k];
      }
      return minL;
    } else {
      let maxH = high[start];
      for (let k = start + 1; k <= barIdx; k++) {
        if (high[k] > maxH) maxH = high[k];
      }
      return maxH;
    }
  };

  const closePosition = (
    exitPrice: number,
    exitTime: number,
    exitBar: number,
    reason: TradeRecord['exitReason'],
    riskLevelPrice?: number
  ) => {
    const pos = portfolio.position;
    if (!pos) return;
    const exitNotional = pos.quantity * exitPrice;
    const exitCommission = exitNotional * commRate;
    const grossPnl =
      pos.direction === 'long'
        ? (exitPrice - pos.entryPrice) * pos.quantity
        : (pos.entryPrice - exitPrice) * pos.quantity;

    const totalCommission = pos.entryCommission + exitCommission;
    let netPnl = grossPnl - totalCommission;
    let pnlPct = 0;

    const isSkipped = Boolean(pos.alertSkipped);

    if (reason === 'لیکویید') {
      const lossUsd =
        marginMode === 'cross'
          ? Math.max(0, equity)
          : Math.min(Math.max(0, equity), pos.marginUsed);
      netPnl = -lossUsd;
      pnlPct = pos.marginUsed > 0 ? -(lossUsd / pos.marginUsed) * 100 : -100;
      if (!isSkipped) {
        equity = Math.max(0, equity - lossUsd);
        liquidationCount++;
        totalLiquidatedLoss += lossUsd;
        liquidationTimeSet.add(exitTime);
      }
    } else {
      if (liqEnabled) {
        const maxLossCap = marginMode === 'cross' ? Math.max(0, equity) : pos.marginUsed;
        if (netPnl < -maxLossCap) {
          netPnl = -maxLossCap;
        }
        pnlPct = pos.marginUsed > 0 ? (netPnl / pos.marginUsed) * 100 : 0;
        if (!isSkipped) {
          equity = Math.max(0, equity + netPnl);
        }
      } else {
        const entryNotional = pos.entryPrice * pos.quantity;
        pnlPct = entryNotional > 0 ? (netPnl / entryNotional) * 100 : 0;
        if (!isSkipped) {
          equity += netPnl;
        }
      }
    }

    tradeRecordSeq++;

    if (!isSkipped) {
      cumulativeRealizedPnl += netPnl;
      totalTradesCount++;

      if (netPnl >= 0) {
        grossProfit += netPnl;
        winningTrades++;
      } else {
        grossLoss += Math.abs(netPnl);
        losingTrades++;
      }

      // Track Post-SL Cooldown streak (real trades only)
      if (reason === 'حد ضرر' || reason === 'لیکویید') {
        consecutiveSlStreak++;
        if (cooldownCfg.enabled && consecutiveSlStreak >= cooldownCfg.consecutiveSlCount) {
          const nextUntil = exitBar + cooldownCfg.cooldownBars;
          if (nextUntil > cooldownUntilBar) cooldownUntilBar = nextUntil;
          consecutiveSlStreak = 0;
        }
      } else if (reason === 'حد سود' || reason === 'استاپ تریل' || (reason === 'سیگنال' && netPnl >= 0)) {
        consecutiveSlStreak = 0;
      }

      // Arm Post-Win Alert Skip when a real (non-skipped) closed trade meets the minimum profit % threshold
      if (
        winAlertSkipCfg.enabled &&
        reason !== 'بسته در پایان' &&
        netPnl > 0 &&
        pnlPct >= winAlertSkipCfg.minProfitPct
      ) {
        winAlertSkipRemaining = winAlertSkipCfg.skipTradesCount;
      }

      if (reason === 'لیکویید') {
        liquidations.push({
          tradeId: tradeRecordSeq,
          direction: pos.direction,
          entryTime: pos.entryTime,
          time: exitTime,
          entryPrice: pos.entryPrice,
          liquidationPrice: exitPrice,
          leverage,
          marginMode,
          lossUsd: Math.abs(netPnl),
          marginUsed: pos.marginUsed,
        });
      }
    }

    trades.push({
      id: tradeRecordSeq,
      direction: pos.direction,
      entryTime: pos.entryTime,
      exitTime,
      entryPrice: pos.entryPrice,
      exitPrice,
      quantity: pos.quantity,
      pnl: netPnl,
      pnlPct,
      commission: totalCommission,
      barsHeld: Math.max(1, exitBar - pos.entryBar),
      exitReason: reason,
      ...(typeof riskLevelPrice === 'number' && Number.isFinite(riskLevelPrice) && riskLevelPrice > 0
        ? { riskLevelPrice }
        : {}),
      ...(pos.alertSkipped ? { alertSkipped: true } : {}),
      ...(liqEnabled
        ? {
            liquidationPrice: pos.liquidationPrice ?? undefined,
            leverage,
            marginMode,
            marginUsed: pos.marginUsed,
          }
        : {}),
    });

    if (
      includeMarkers &&
      (reason === 'حد سود' ||
        reason === 'حد ضرر' ||
        reason === 'استاپ تریل' ||
        reason === 'سیگنال' ||
        reason === 'لیکویید')
    ) {
      const baseExitText =
        reason === 'لیکویید'
          ? `LIQ ${leverage}x`
          : reason === 'حد سود'
            ? 'TP'
            : reason === 'استاپ تریل'
              ? 'TSL'
              : reason === 'سیگنال'
                ? 'Exit'
                : 'SL';
      const baseExitKind: ChartMarker['kind'] =
        reason === 'لیکویید'
          ? 'liquidation'
          : reason === 'حد سود'
            ? 'takeProfit'
            : reason === 'استاپ تریل'
              ? 'trailingStop'
              : reason === 'سیگنال'
                ? 'signalExit'
                : 'stopLoss';
      markers.push({
        time: exitTime,
        position: pos.direction === 'long' ? 'aboveBar' : 'belowBar',
        color: pos.alertSkipped
          ? '#A78BFA'
          : reason === 'لیکویید'
            ? '#EF4444'
            : reason === 'حد سود'
              ? '#10B981'
              : reason === 'استاپ تریل'
                ? '#F59E0B'
                : reason === 'سیگنال'
                  ? '#38BDF8'
                  : '#F43F5E',
        shape: reason === 'لیکویید' ? 'square' : 'circle',
        text: pos.alertSkipped ? `${baseExitText} · Skip` : baseExitText,
        kind: pos.alertSkipped ? 'alertSkipped' : baseExitKind,
        ...(pos.alertSkipped ? { alertSkipped: true } : {}),
      });
    }

    portfolio.position = null;
  };

  const skipSignalsOnLastBar = Boolean(options?.skipSignalsOnLastBar);
  const minViableEquity = Math.min(0.05, Math.max(0.001, settings.initialCapital * 0.005));

  const openPosition = (direction: 'long' | 'short', price: number, time: number, barIdx: number) => {
    if (price <= 0) return;
    // When liquidation simulation is active and a previous liquidation wiped account equity to 0,
    // re-seed working margin from initialCapital so subsequent trades still get tested for all liquidation points
    // while cumulativeRealizedPnl preserves the full true historical losses.
    if (equity <= minViableEquity) {
      if (liqEnabled && settings.initialCapital > 0) {
        equity = settings.initialCapital;
      } else {
        return;
      }
    }

    let marginToUse: number;
    if (posSizeMode === 'fixed_usd') {
      const baseStake = compoundProfit
        ? posSizeUsd + Math.max(0, equity - settings.initialCapital) * compoundProfitRatio
        : posSizeUsd;
      marginToUse = Math.min(equity, Math.max(minViableEquity, baseStake));
    } else {
      marginToUse = Math.min(equity, Math.max(minViableEquity, settings.initialCapital * posSizeFraction));
    }

    const notional = liqEnabled ? marginToUse * leverage : marginToUse;
    const quantity = notional / price;
    const entryCommission = notional * commRate;

    let liquidationPrice: number | null = null;
    if (liqEnabled) {
      const backingMargin =
        marginMode === 'cross'
          ? Math.max(marginToUse * 0.05, equity - entryCommission)
          : Math.max(marginToUse * 0.05, marginToUse - entryCommission);
      const liqDistFraction = Math.max(0.0005, backingMargin / notional - mmr);
      liquidationPrice =
        direction === 'long'
          ? Math.max(price * 0.0001, price * (1 - liqDistFraction))
          : price * (1 + liqDistFraction);
    }

    const fixedStopPrice =
      slRate > 0 ? (direction === 'long' ? price * (1 - slRate) : price * (1 + slRate)) : null;
    const takeProfitPrice =
      tpRate > 0 ? (direction === 'long' ? price * (1 + tpRate) : price * (1 - tpRate)) : null;

    let trailingStopPrice: number | null = null;
    let trailingActivated = false;

    if (trailEnabled && trailActRate <= 0) {
      trailingActivated = true;
      if (trailType === 'percent') {
        trailingStopPrice = direction === 'long' ? price * (1 - trailPctRate) : price * (1 + trailPctRate);
      } else if (trailType === 'atr') {
        const atrVal = atrSeries ? atrSeries[barIdx] : price * 0.015;
        const dist = Math.max(atrVal * trailAtrMult, price * 0.0005);
        trailingStopPrice = direction === 'long' ? price - dist : price + dist;
      } else if (trailType === 'swing') {
        const sw = computeSwingLevel(direction, barIdx);
        trailingStopPrice =
          direction === 'long' ? Math.min(sw, price * 0.999) : Math.max(sw, price * 1.001);
      } else if (trailType === 'step') {
        trailingStopPrice = direction === 'long' ? price * (1 - trailPctRate) : price * (1 + trailPctRate);
      } else if (trailType === 'parabolic') {
        const initDist = Math.max(high[barIdx] - low[barIdx], price * 0.01);
        trailingStopPrice =
          direction === 'long'
            ? Math.min(low[barIdx], price - initDist)
            : Math.max(high[barIdx], price + initDist);
      }
    }

    let isAlertSkipped = false;
    if (winAlertSkipCfg.enabled && winAlertSkipRemaining > 0) {
      isAlertSkipped = true;
      winAlertSkipRemaining--;
      filteredEntryCount++;
      filteredBreakdown.postWinAlertSkip++;
    }

    portfolio.position = {
      direction,
      entryPrice: price,
      entryTime: time,
      entryBar: barIdx,
      quantity,
      marginUsed: marginToUse,
      liquidationPrice,
      entryCommission,
      highestPrice: price,
      lowestPrice: price,
      fixedStopPrice,
      takeProfitPrice,
      trailingStopPrice,
      trailingActivated,
      sarAf: trailSarStep,
      sarEp: price,
      stepLevel: 0,
      alertSkipped: isAlertSkipped,
    };

    if (includeMarkers) {
      markers.push({
        time,
        position: direction === 'long' ? 'belowBar' : 'aboveBar',
        color: isAlertSkipped ? '#A78BFA' : direction === 'long' ? '#10B981' : '#F43F5E',
        shape: direction === 'long' ? 'arrowUp' : 'arrowDown',
        text: isAlertSkipped
          ? direction === 'long'
            ? 'Long · Skip Alert'
            : 'Short · Skip Alert'
          : direction === 'long'
            ? 'Long'
            : 'Short',
        ...(isAlertSkipped ? { kind: 'alertSkipped' as const, alertSkipped: true } : {}),
      });
    }
  };

  const advanceTrailingStop = (pos: OpenPosition, barIdx: number, barHigh: number, barLow: number) => {
    if (!trailEnabled) return;

    if (barHigh > pos.highestPrice) pos.highestPrice = barHigh;
    if (barLow < pos.lowestPrice) pos.lowestPrice = barLow;

    const favGainPct =
      pos.direction === 'long'
        ? (pos.highestPrice - pos.entryPrice) / pos.entryPrice
        : (pos.entryPrice - pos.lowestPrice) / pos.entryPrice;

    if (!pos.trailingActivated) {
      if (favGainPct >= trailActRate) {
        pos.trailingActivated = true;
      } else {
        return;
      }
    }

    let candidate: number | null = null;
    if (trailType === 'percent') {
      candidate =
        pos.direction === 'long'
          ? pos.highestPrice * (1 - trailPctRate)
          : pos.lowestPrice * (1 + trailPctRate);
    } else if (trailType === 'atr') {
      const atrVal = atrSeries ? atrSeries[barIdx] : pos.entryPrice * 0.015;
      const dist = Math.max(atrVal * trailAtrMult, pos.entryPrice * 0.0005);
      candidate =
        pos.direction === 'long' ? pos.highestPrice - dist : pos.lowestPrice + dist;
    } else if (trailType === 'swing') {
      candidate = computeSwingLevel(pos.direction, barIdx);
    } else if (trailType === 'step') {
      const stepsAboveAct = Math.floor(Math.max(0, favGainPct - trailActRate) / trailStepRate);
      if (stepsAboveAct > pos.stepLevel || pos.trailingStopPrice === null) {
        pos.stepLevel = Math.max(pos.stepLevel, stepsAboveAct);
        const lockedGain = trailActRate + pos.stepLevel * trailStepRate - trailPctRate;
        // Once activation > 0 is hit, never worse than breakeven when step >= 0 and trailPctRate <= activation
        const effectiveOffset =
          trailActRate > 0 ? Math.max(0, lockedGain) : lockedGain;
        candidate =
          pos.direction === 'long'
            ? pos.entryPrice * (1 + effectiveOffset)
            : pos.entryPrice * (1 - effectiveOffset);
      }
    } else if (trailType === 'parabolic') {
      if (pos.trailingStopPrice === null) {
        const initDist = Math.max(barHigh - barLow, pos.entryPrice * 0.01);
        pos.sarEp = pos.direction === 'long' ? pos.highestPrice : pos.lowestPrice;
        pos.sarAf = trailSarStep;
        candidate =
          pos.direction === 'long'
            ? Math.min(barLow, pos.entryPrice - initDist)
            : Math.max(barHigh, pos.entryPrice + initDist);
      } else {
        let nextSar = pos.trailingStopPrice + pos.sarAf * (pos.sarEp - pos.trailingStopPrice);
        if (pos.direction === 'long') {
          if (barHigh > pos.sarEp) {
            pos.sarEp = barHigh;
            pos.sarAf = Math.min(trailSarMax, pos.sarAf + trailSarStep);
          }
          // Classic SAR rule: cannot rise above prior 2 lows
          const prevLow1 = barIdx > 0 ? low[barIdx - 1] : barLow;
          nextSar = Math.min(nextSar, barLow, prevLow1);
        } else {
          if (barLow < pos.sarEp) {
            pos.sarEp = barLow;
            pos.sarAf = Math.min(trailSarMax, pos.sarAf + trailSarStep);
          }
          const prevHigh1 = barIdx > 0 ? high[barIdx - 1] : barHigh;
          nextSar = Math.max(nextSar, barHigh, prevHigh1);
        }
        candidate = nextSar;
      }
    }

    if (candidate !== null && Number.isFinite(candidate) && candidate > 0) {
      if (pos.trailingStopPrice === null) {
        pos.trailingStopPrice = candidate;
      } else if (pos.direction === 'long') {
        pos.trailingStopPrice = Math.max(pos.trailingStopPrice, candidate);
      } else {
        pos.trailingStopPrice = Math.min(pos.trailingStopPrice, candidate);
      }
    }
  };

  const actionCount = actions.length;

  // Map of permanently locked live intrabar exits keyed by `${entryTime}:${direction}`
  const lockedExitMap = new Map<string, LockedRiskExit>();
  if (options?.lockedRiskExits && options.lockedRiskExits.length > 0) {
    for (let k = 0; k < options.lockedRiskExits.length; k++) {
      const lx = options.lockedRiskExits[k];
      if (!lx || !Number.isFinite(lx.entryTime) || !Number.isFinite(lx.exitTime) || !Number.isFinite(lx.exitPrice) || lx.exitPrice <= 0) {
        continue;
      }
      lockedExitMap.set(`${lx.entryTime}:${lx.direction}`, lx);
    }
  }

  for (let i = 0; i < n; i++) {
    const barTime = times[i];
    const barOpen = open[i];
    const barHigh = high[i];
    const barLow = low[i];
    const barClose = close[i];

    // 1. Intrabar Liquidation, Fixed SL, Trailing Stop & Take Profit evaluation
    let closedByRiskThisBar = false;
    const activePos = portfolio.position;
    if (activePos && i > activePos.entryBar) {
      const lockedExit =
        lockedExitMap.size > 0
          ? lockedExitMap.get(`${activePos.entryTime}:${activePos.direction}`)
          : undefined;
      if (lockedExit && barTime >= lockedExit.exitTime) {
        closePosition(lockedExit.exitPrice, barTime, i, lockedExit.exitReason, lockedExit.exitPrice);
        closedByRiskThisBar = true;
      } else {
      const fSl = activePos.fixedStopPrice;
      const tSl = activePos.trailingStopPrice;
      const tp = activePos.takeProfitPrice;
      const liqP = activePos.liquidationPrice;

      if (activePos.direction === 'long') {
        let effectiveStop: number | null = null;
        let stopReason: 'حد ضرر' | 'استاپ تریل' = 'حد ضرر';
        if (fSl !== null && tSl !== null) {
          if (tSl >= fSl) {
            effectiveStop = tSl;
            stopReason = 'استاپ تریل';
          } else {
            effectiveStop = fSl;
            stopReason = 'حد ضرر';
          }
        } else if (tSl !== null) {
          effectiveStop = tSl;
          stopReason = 'استاپ تریل';
        } else if (fSl !== null) {
          effectiveStop = fSl;
          stopReason = 'حد ضرر';
        }

        const hitStop = effectiveStop !== null && barLow <= effectiveStop;
        const hitLiq = liqP !== null && barLow <= liqP;

        if (hitLiq && (!hitStop || (effectiveStop !== null && liqP >= effectiveStop))) {
          closePosition(liqP, barTime, i, 'لیکویید', liqP);
          closedByRiskThisBar = true;
        } else if (hitStop && effectiveStop !== null) {
          const fillPrice = Math.min(barOpen, effectiveStop);
          closePosition(fillPrice, barTime, i, stopReason, effectiveStop);
          closedByRiskThisBar = true;
        } else if (tp !== null && barHigh >= tp) {
          const fillPrice = Math.max(barOpen, tp);
          closePosition(fillPrice, barTime, i, 'حد سود', tp);
          closedByRiskThisBar = true;
        }
      } else {
        let effectiveStop: number | null = null;
        let stopReason: 'حد ضرر' | 'استاپ تریل' = 'حد ضرر';
        if (fSl !== null && tSl !== null) {
          if (tSl <= fSl) {
            effectiveStop = tSl;
            stopReason = 'استاپ تریل';
          } else {
            effectiveStop = fSl;
            stopReason = 'حد ضرر';
          }
        } else if (tSl !== null) {
          effectiveStop = tSl;
          stopReason = 'استاپ تریل';
        } else if (fSl !== null) {
          effectiveStop = fSl;
          stopReason = 'حد ضرر';
        }

        const hitStop = effectiveStop !== null && barHigh >= effectiveStop;
        const hitLiq = liqP !== null && barHigh >= liqP;

        if (hitLiq && (!hitStop || (effectiveStop !== null && liqP <= effectiveStop))) {
          closePosition(liqP, barTime, i, 'لیکویید', liqP);
          closedByRiskThisBar = true;
        } else if (hitStop && effectiveStop !== null) {
          const fillPrice = Math.max(barOpen, effectiveStop);
          closePosition(fillPrice, barTime, i, stopReason, effectiveStop);
          closedByRiskThisBar = true;
        } else if (tp !== null && barLow <= tp) {
          const fillPrice = Math.min(barOpen, tp);
          closePosition(fillPrice, barTime, i, 'حد سود', tp);
          closedByRiskThisBar = true;
        }
      }

      // Advance trailing stop live based on current bar's favorable excursion, then check intrabar pullback immediately
      if (portfolio.position) {
        const pos = portfolio.position;
        advanceTrailingStop(pos, i, barHigh, barLow);

        const newTSl = pos.trailingStopPrice;
        if (
          trailEnabled &&
          newTSl !== null &&
          trailType !== 'swing' &&
          trailType !== 'parabolic'
        ) {
          if (pos.direction === 'long') {
            // barClose always occurs after barHigh; on bearish bars (Open -> High -> Low -> Close), barLow also follows barHigh
            const hitAfterPeak =
              barClose <= newTSl || (barClose < barOpen && barLow <= newTSl);
            if (hitAfterPeak) {
              const fillPrice = Math.min(barHigh, Math.max(barLow, newTSl));
              closePosition(fillPrice, barTime, i, 'استاپ تریل', newTSl);
              closedByRiskThisBar = true;
            }
          } else {
            // barClose always occurs after barLow; on bullish bars (Open -> Low -> High -> Close), barHigh also follows barLow
            const hitAfterTrough =
              barClose >= newTSl || (barClose > barOpen && barHigh >= newTSl);
            if (hitAfterTrough) {
              const fillPrice = Math.min(barHigh, Math.max(barLow, newTSl));
              closePosition(fillPrice, barTime, i, 'استاپ تریل', newTSl);
              closedByRiskThisBar = true;
            }
          }
        }
      }
      }
    }

    // 2. Strategy signals (skip same-bar re-entry if SL/TP/TSL just closed a position on this bar,
    //    and skip unconfirmed forming-bar signals when evaluating confirmOnClose alerts)
    if (!closedByRiskThisBar && !(skipSignalsOnLastBar && i === n - 1)) {
      for (let a = 0; a < actionCount; a++) {
        const act = actions[a];
        if (!act.condition[i]) continue;

        let effectiveType = act.type;
        if (reverseSignals) {
          if (act.type === 'entry_long') effectiveType = 'entry_short';
          else if (act.type === 'entry_short') effectiveType = 'entry_long';
        }

        if (effectiveType === 'close' || effectiveType === 'close_all') {
          if (portfolio.position) {
            closePosition(barClose, barTime, i, 'سیگنال');
          }
        } else if (effectiveType === 'entry_long') {
          if (portfolio.position?.direction === 'short' && !(ignoreOppositeSignalExit && !canOpenLong)) {
            closePosition(barClose, barTime, i, 'سیگنال');
          }
          if (canOpenLong && !portfolio.position) {
            if (!isEntryBlockedByFilters('long', i, barTime, barOpen, barHigh, barLow, barClose)) {
              openPosition('long', barClose, barTime, i);
            }
          }
        } else if (effectiveType === 'entry_short') {
          if (portfolio.position?.direction === 'long' && !(ignoreOppositeSignalExit && !canOpenShort)) {
            closePosition(barClose, barTime, i, 'سیگنال');
          }
          if (canOpenShort && !portfolio.position) {
            if (!isEntryBlockedByFilters('short', i, barTime, barOpen, barHigh, barLow, barClose)) {
              openPosition('short', barClose, barTime, i);
            }
          }
        }
      }
    }

    // Record active SL / Trailing Stop / TP levels for chart overlays
    const curPos = portfolio.position;
    if (curPos) {
      if (fixedSlPlot && curPos.fixedStopPrice !== null) fixedSlPlot[i] = curPos.fixedStopPrice;
      if (trailPlot && curPos.trailingStopPrice !== null) trailPlot[i] = curPos.trailingStopPrice;
      if (tpPlot && curPos.takeProfitPrice !== null) tpPlot[i] = curPos.takeProfitPrice;
    }

    // 3. Mark-to-market equity (exclude alert-skipped virtual trades)
    let unrealized = 0;
    const mtmPos = portfolio.position;
    if (mtmPos && !mtmPos.alertSkipped) {
      unrealized =
        mtmPos.direction === 'long'
          ? (barClose - mtmPos.entryPrice) * mtmPos.quantity
          : (mtmPos.entryPrice - barClose) * mtmPos.quantity;
    }
    const markEquity = equity + unrealized > 0 ? equity + unrealized : 0;
    if (markEquity > peakEquity) peakEquity = markEquity;
    const dd = peakEquity - markEquity;
    const ddPct = peakEquity > 0 ? (dd / peakEquity) * 100 : 0;
    if (dd > maxDrawdown) maxDrawdown = dd;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    rawEquity[i] = markEquity;
  }

  // Capture live open-position SL/TP/Trailing levels before end-of-history force-close
  let liveRiskLevels: BacktestResult['liveRiskLevels'] = null;
  if (portfolio.position) {
    const p = portfolio.position;
    let effectiveStopPrice: number | null = null;
    if (p.fixedStopPrice !== null && p.trailingStopPrice !== null) {
      effectiveStopPrice =
        p.direction === 'long'
          ? Math.max(p.fixedStopPrice, p.trailingStopPrice)
          : Math.min(p.fixedStopPrice, p.trailingStopPrice);
    } else {
      effectiveStopPrice = p.trailingStopPrice ?? p.fixedStopPrice;
    }
    liveRiskLevels = {
      direction: p.direction,
      entryPrice: p.entryPrice,
      entryTime: p.entryTime,
      fixedStopPrice: p.fixedStopPrice,
      trailingStopPrice: p.trailingStopPrice,
      effectiveStopPrice,
      takeProfitPrice: p.takeProfitPrice,
      trailingType: trailEnabled ? trailType : undefined,
      trailingActivated: p.trailingActivated,
      ...(p.alertSkipped ? { alertSkipped: true } : {}),
    };
    closePosition(close[n - 1], times[n - 1], n - 1, 'بسته در پایان');
    rawEquity[n - 1] = equity;
  }

  // Append risk overlay series so EthChart renders Fixed SL, Trailing Stop & TP live on the chart
  if (fixedSlPlot) {
    plots.push({
      title: 'Fixed SL',
      color: '#F43F5E',
      isOverlay: true,
      values: fixedSlPlot,
      lineStyle: 'dashed',
      lineWidth: 1,
    });
  }
  if (trailPlot) {
    plots.push({
      title: 'Trailing Stop',
      color: '#F59E0B',
      isOverlay: true,
      values: trailPlot,
      lineStyle: 'solid',
      lineWidth: 2,
    });
  }
  if (tpPlot) {
    plots.push({
      title: 'Take Profit',
      color: '#10B981',
      isOverlay: true,
      values: tpPlot,
      lineStyle: 'dashed',
      lineWidth: 1,
    });
  }

  const netProfit = cumulativeRealizedPnl;
  const netProfitPct = settings.initialCapital > 0 ? (netProfit / settings.initialCapital) * 100 : 0;
  const winRate = totalTradesCount > 0 ? (winningTrades / totalTradesCount) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99.9 : 0;
  const avgWin = winningTrades > 0 ? grossProfit / winningTrades : 0;
  const avgLoss = losingTrades > 0 ? grossLoss / losingTrades : 0;
  const payoffRatio = avgLoss > 0 ? avgWin / avgLoss : avgWin > 0 ? 99.9 : 0;
  const buyAndHoldPct = close[0] > 0 ? ((close[n - 1] - close[0]) / close[0]) * 100 : 0;

  let sortedMarkers: ChartMarker[] = [];
  if (includeMarkers && markers.length > 0) {
    const getMarkerPriority = (m: ChartMarker): number => {
      if (m.kind === 'liquidation') return 4;
      if (m.shape === 'arrowUp' || m.shape === 'arrowDown') return 3;
      if (m.kind === 'stopLoss' || m.kind === 'trailingStop' || m.kind === 'takeProfit') return 2;
      return 1; // signalExit
    };
    const markerByTime = new Map<number, ChartMarker>();
    for (let i = 0; i < markers.length; i++) {
      const m = markers[i];
      const existing = markerByTime.get(m.time);
      if (!existing || getMarkerPriority(m) >= getMarkerPriority(existing)) {
        markerByTime.set(m.time, m);
      }
    }
    sortedMarkers = Array.from(markerByTime.values()).sort((a, b) => a.time - b.time);
  }

  const reversedTrades = trades.reverse();
  const cappedTrades =
    Number.isFinite(maxTrades) && reversedTrades.length > maxTrades
      ? reversedTrades.slice(0, maxTrades)
      : reversedTrades;

  return {
    strategyName,
    metrics: {
      netProfit,
      netProfitPct,
      finalEquity: equity,
      totalTrades: totalTradesCount,
      winningTrades,
      losingTrades,
      winRate,
      profitFactor,
      grossProfit,
      grossLoss,
      maxDrawdown,
      maxDrawdownPct,
      avgWin,
      avgLoss,
      payoffRatio,
      buyAndHoldPct,
      liquidationCount,
      totalLiquidatedLoss,
      filteredEntryCount,
      filteredEntryBreakdown: filteredBreakdown,
    },
    trades: cappedTrades,
    equityCurve: downsampleEquityCurve(
      times,
      rawEquity,
      2000,
      liquidationTimeSet.size > 0 ? liquidationTimeSet : undefined
    ),
    plots,
    markers: sortedMarkers,
    liquidations,
    liveRiskLevels,
  };
}

function toBoolArray(val: EvalValue, n: number): BoolSeries {
  if (val.kind === 'bool') return val.data;
  const out = new Uint8Array(n);
  if (val.kind === 'series') {
    for (let i = 0; i < n; i++) {
      const x = val.data[i];
      out[i] = x === x && x !== 0 ? 1 : 0;
    }
  } else if (val.kind === 'scalar' && val.value !== 0) {
    out.fill(1);
  }
  return out;
}

function toFloatSeries(val: EvalValue, n: number): Float64Array {
  if (val.kind === 'series') return val.data;
  const out = new Float64Array(n);
  if (val.kind === 'scalar') {
    out.fill(val.value);
    return out;
  }
  if (val.kind === 'bool') {
    for (let i = 0; i < n; i++) out[i] = val.data[i];
    return out;
  }
  out.fill(NaN);
  return out;
}

function buildBasePineEnv(
  times: Float64Array,
  open: Float64Array,
  high: Float64Array,
  low: Float64Array,
  close: Float64Array,
  volume: Float64Array,
  hl2: Float64Array,
  hlc3: Float64Array,
  ohlc4: Float64Array
): { env: Map<string, EvalValue> } {
  const n = close.length;
  const barIndex = new Float64Array(n);
  const timeMs = new Float64Array(n);
  const timeCloseMs = new Float64Array(n);
  const hlcc4 = new Float64Array(n);
  const yearArr = new Float64Array(n);
  const monthArr = new Float64Array(n);
  const dayOfMonthArr = new Float64Array(n);
  const dayOfWeekArr = new Float64Array(n);
  const hourArr = new Float64Array(n);
  const minuteArr = new Float64Array(n);
  const secondArr = new Float64Array(n);
  const barStepMs = n >= 2 ? Math.max(1000, (times[1] - times[0]) * 1000) : 60000;

  for (let i = 0; i < n; i++) {
    barIndex[i] = i;
    const ms = times[i] * 1000;
    timeMs[i] = ms;
    timeCloseMs[i] = ms + barStepMs;
    hlcc4[i] = (high[i] + low[i] + close[i] + close[i]) * 0.25;
    const d = new Date(ms);
    yearArr[i] = d.getUTCFullYear();
    monthArr[i] = d.getUTCMonth() + 1;
    dayOfMonthArr[i] = d.getUTCDate();
    dayOfWeekArr[i] = d.getUTCDay() + 1;
    hourArr[i] = d.getUTCHours();
    minuteArr[i] = d.getUTCMinutes();
    secondArr[i] = d.getUTCSeconds();
  }
  const trSeries = calcTrueRange(high, low, close, true);
  const vwapSeries = calcVWAP(times, high, low, close, volume);
  const obvSeries = calcOBV(close, volume);

  const env = new Map<string, EvalValue>([
    ['__times', { kind: 'series', data: times }],
    ['time', { kind: 'series', data: timeMs }],
    ['time_close', { kind: 'series', data: timeCloseMs }],
    ['time_tradingday', { kind: 'series', data: timeMs }],
    ['bar_index', { kind: 'series', data: barIndex }],
    ['last_bar_index', { kind: 'scalar', value: Math.max(0, n - 1) }],
    ['year', { kind: 'series', data: yearArr }],
    ['month', { kind: 'series', data: monthArr }],
    ['dayofmonth', { kind: 'series', data: dayOfMonthArr }],
    ['dayofweek', { kind: 'series', data: dayOfWeekArr }],
    ['hour', { kind: 'series', data: hourArr }],
    ['minute', { kind: 'series', data: minuteArr }],
    ['second', { kind: 'series', data: secondArr }],
    ['open', { kind: 'series', data: open }],
    ['high', { kind: 'series', data: high }],
    ['low', { kind: 'series', data: low }],
    ['close', { kind: 'series', data: close }],
    ['volume', { kind: 'series', data: volume }],
    ['hl2', { kind: 'series', data: hl2 }],
    ['hlc3', { kind: 'series', data: hlc3 }],
    ['ohlc4', { kind: 'series', data: ohlc4 }],
    ['hlcc4', { kind: 'series', data: hlcc4 }],
    ['tr', { kind: 'series', data: trSeries }],
    ['ta.tr', { kind: 'series', data: trSeries }],
    ['vwap', { kind: 'series', data: vwapSeries }],
    ['ta.vwap', { kind: 'series', data: vwapSeries }],
    ['obv', { kind: 'series', data: obvSeries }],
    ['ta.obv', { kind: 'series', data: obvSeries }],
  ]);
  return { env };
}

interface PreparedPineLine {
  lineNumber: number;
  indent: number;
  text: string;
}

interface PreparedPineScript {
  version: PineScriptVersion;
  lines: PreparedPineLine[];
  functions: Map<string, ParsedPineFunctionDef>;
  imports: { path: string; alias: string; resolved: boolean }[];
  missingImports: string[];
}

export function detectPineVersion(script: string): PineScriptVersion {
  const m = script.match(/\/\/@version\s*=\s*([2-6])/);
  if (m) {
    const v = Number(m[1]);
    if (v >= 2 && v <= 6) return v as PineScriptVersion;
  }
  if (/\bstudy\s*\(/.test(script)) return 4;
  return 5;
}

export function detectPineKind(script: string): PineScriptKind {
  if (/\bstrategy\s*\(/.test(script) || /\bstrategy\.(entry|order|close)\s*\(/.test(script)) {
    return 'strategy';
  }
  return 'indicator';
}

function countOpenDelimiters(text: string): number {
  let depth = 0;
  let inStr: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (ch === '\\' && i + 1 < text.length) {
        i++;
        continue;
      }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      continue;
    }
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
  }
  return depth;
}

function isLeadingContinuationLine(nextTrimmed: string): boolean {
  return /^(?:\?|:|(?:and|or)\b|\*|\/|==|!=|>=|<=|>|<|\+(?!=))/.test(nextTrimmed);
}

function isControlHeaderLine(text: string): boolean {
  return /^(?:(?:else\s+)?if\b|else\b|for\b|while\b|switch\b)/.test(text);
}

function joinMultilineStatements(rawLines: string[]): PreparedPineLine[] {
  const out: PreparedPineLine[] = [];
  let i = 0;
  while (i < rawLines.length) {
    const startLineNumber = i + 1;
    const noComment = stripComment(rawLines[i]);
    if (!noComment.trim()) {
      i++;
      continue;
    }
    const indent = noComment.length - noComment.trimStart().length;
    let combined = noComment.trim();
    let depth = countOpenDelimiters(combined);

    while (i + 1 < rawLines.length) {
      const endsWithCont =
        depth > 0 || /(?:\?|:|\band|\bor|\+|-|\*|\/|==|!=|>=|<=|>|<)$/.test(combined);
      let nextStartsCont = false;
      if (!endsWithCont && !isControlHeaderLine(combined)) {
        let peekIdx = i + 1;
        while (peekIdx < rawLines.length && !stripComment(rawLines[peekIdx]).trim()) {
          peekIdx++;
        }
        if (peekIdx < rawLines.length) {
          const peekClean = stripComment(rawLines[peekIdx]);
          const peekIndent = peekClean.length - peekClean.trimStart().length;
          const peekTrimmed = peekClean.trim();
          if (peekIndent > indent && isLeadingContinuationLine(peekTrimmed)) {
            nextStartsCont = true;
          }
        }
      }
      if (!endsWithCont && !nextStartsCont) break;
      i++;
      const nextNoComment = stripComment(rawLines[i]).trim();
      if (!nextNoComment) continue;
      combined = `${combined} ${nextNoComment}`;
      depth += countOpenDelimiters(nextNoComment);
    }

    // Split top-level comma-separated statements (e.g. `tr01 = ..., up01 = ..., dn01 = ...`)
    const splitStmts = splitTopLevelCommaStatements(combined);
    for (const stmt of splitStmts) {
      out.push({ lineNumber: startLineNumber, indent, text: stmt });
    }
    i++;
  }
  return out;
}

/**
 * Evaluates Pine Script expression-valued `if / else if / else` blocks (e.g. `x := if cond ... else ...`),
 * including nested `if/else` blocks and local assignments inside branches.
 */
function evalIfExprLines(
  lines: PreparedPineLine[],
  startIdx: number,
  baseIndent: number,
  firstCondExpr: string,
  env: Map<string, EvalValue>,
  n: number,
  funcs: Map<string, ParsedPineFunctionDef>,
  outerMask: BoolSeries | null,
  depth = 0
): { value: EvalValue; endIdx: number } {
  if (depth > 16) {
    return { value: { kind: 'scalar', value: NaN }, endIdx: startIdx };
  }

  const branches: Array<{ condExpr: string | null; body: PreparedPineLine[] }> = [
    { condExpr: firstCondExpr, body: [] },
  ];

  let j = startIdx + 1;
  while (j < lines.length) {
    const ln = lines[j];
    if (ln.indent > baseIndent) {
      branches[branches.length - 1].body.push(ln);
      j++;
      continue;
    }
    if (ln.indent === baseIndent) {
      const elseIfM = ln.text.match(/^else\s+if\s+(.+)$/);
      if (elseIfM) {
        branches.push({ condExpr: elseIfM[1].trim(), body: [] });
        j++;
        continue;
      }
      const elseM = ln.text.match(/^else(?:\s+(.*))?$/);
      if (elseM) {
        const inlineExpr = elseM[1]?.trim();
        const body: PreparedPineLine[] = inlineExpr
          ? [{ lineNumber: ln.lineNumber, indent: baseIndent + 4, text: inlineExpr }]
          : [];
        branches.push({ condExpr: null, body });
        j++;
        continue;
      }
    }
    break;
  }

  const endIdx = j - 1;
  const remaining = new Uint8Array(n);
  if (outerMask) {
    remaining.set(outerMask);
  } else {
    remaining.fill(1);
  }

  const branchResults: Array<{ mask: BoolSeries; val: EvalValue }> = [];

  for (const br of branches) {
    const mask = new Uint8Array(n);
    if (br.condExpr !== null) {
      const condVal = new ExprEvaluator(br.condExpr, env, n, funcs).parse();
      const condBool = toBoolArray(condVal, n);
      for (let k = 0; k < n; k++) {
        const hit = remaining[k] & condBool[k];
        mask[k] = hit;
        if (hit) remaining[k] = 0;
      }
    } else {
      mask.set(remaining);
      remaining.fill(0);
    }

    const subEnv = new Map(env);
    let lastVal: EvalValue = { kind: 'scalar', value: NaN };
    for (let bi = 0; bi < br.body.length; bi++) {
      const bLine = br.body[bi];
      const bText = bLine.text;

      const nestedIf = bText.match(/^if\s+(.+)$/);
      if (nestedIf) {
        const nestedRes = evalIfExprLines(
          br.body,
          bi,
          bLine.indent,
          nestedIf[1].trim(),
          subEnv,
          n,
          funcs,
          mask,
          depth + 1
        );
        lastVal = nestedRes.value;
        bi = nestedRes.endIdx;
        continue;
      }

      const nestedAssignedIf = bText.match(
        /^(?:(?:varip|var|const|simple|series)\s+)*(?:(?:int|float|bool|string|color)\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*:?=(?!=)\s*if\s+(.+)$/
      );
      if (nestedAssignedIf) {
        const subVar = nestedAssignedIf[1];
        if (!subEnv.has(subVar)) subEnv.set(subVar, { kind: 'scalar', value: NaN });
        const nestedRes = evalIfExprLines(
          br.body,
          bi,
          bLine.indent,
          nestedAssignedIf[2].trim(),
          subEnv,
          n,
          funcs,
          mask,
          depth + 1
        );
        subEnv.set(subVar, nestedRes.value);
        lastVal = nestedRes.value;
        bi = nestedRes.endIdx;
        continue;
      }

      const assignM = bText.match(
        /^(?:(?:varip|var|const|simple|series)\s+)*(?:(?:int|float|bool|string|color)\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*:?=(?!=)\s*(.+)$/
      );
      if (assignM) {
        const subVar = assignM[1];
        const exprStr = assignM[2].trim();
        if (!subEnv.has(subVar) && new RegExp(`\\b${subVar}\\s*\\[`).test(exprStr)) {
          subEnv.set(subVar, { kind: 'scalar', value: NaN });
        }
        const v = new ExprEvaluator(exprStr, subEnv, n, funcs).parse();
        subEnv.set(subVar, v);
        lastVal = v;
        continue;
      }

      lastVal = new ExprEvaluator(bText, subEnv, n, funcs).parse();
    }

    branchResults.push({ mask, val: lastVal });
  }

  const hasString = branchResults.some((r) => r.val.kind === 'string');
  if (hasString) {
    for (const r of branchResults) {
      if (r.mask[n - 1] === 1) return { value: r.val, endIdx };
    }
    return { value: { kind: 'string', value: '' }, endIdx };
  }

  const allBool = branchResults.length > 0 && branchResults.every((r) => r.val.kind === 'bool');
  if (allBool) {
    const out = new Uint8Array(n);
    for (const r of branchResults) {
      const bArr = toBoolArray(r.val, n);
      for (let k = 0; k < n; k++) {
        if (r.mask[k]) out[k] = bArr[k];
      }
    }
    return { value: { kind: 'bool', data: out }, endIdx };
  }

  const out = new Float64Array(n);
  out.fill(NaN);
  for (const r of branchResults) {
    const s = toFloatSeries(r.val, n);
    for (let k = 0; k < n; k++) {
      if (r.mask[k]) out[k] = s[k];
    }
  }
  return { value: { kind: 'series', data: out }, endIdx };
}

function preparePineScript(script: string): PreparedPineScript {
  const version = detectPineVersion(script);
  const { functions: userFuncs, remainingLines } = extractPineFunctions(script, false);
  const lines = joinMultilineStatements(remainingLines);
  const functions = new Map<string, ParsedPineFunctionDef>(userFuncs);
  const imports: { path: string; alias: string; resolved: boolean }[] = [];
  const missingImports: string[] = [];

  for (const line of lines) {
    const impMatch = line.text.match(/^import\s+([^\s]+)(?:\s+as\s+([a-zA-Z_][a-zA-Z0-9_]*))?$/);
    if (!impMatch) continue;
    const rawPath = impMatch[1].trim();
    const pathParts = rawPath.split('/');
    const fallbackAlias = pathParts.length >= 2 ? pathParts[1] : pathParts[0];
    const alias = (impMatch[2] || fallbackAlias).trim();
    const lib = resolveRuntimePineLibrary(rawPath);
    if (!lib) {
      imports.push({ path: rawPath, alias, resolved: false });
      missingImports.push(rawPath);
      continue;
    }
    imports.push({ path: rawPath, alias, resolved: true });
    for (const [fnName, fnDef] of lib.functions.entries()) {
      functions.set(`${alias}.${fnName}`, fnDef);
    }
  }

  return { version, lines, functions, imports, missingImports };
}

function parseStrategyAction(
  stmt: string,
  condition: BoolSeries,
  actions: StrategyAction[],
  lineNumber: number,
  env?: Map<string, EvalValue>,
  n?: number,
  funcs?: Map<string, ParsedPineFunctionDef>
) {
  if (/^strategy\.(entry|order)\s*\(/.test(stmt)) {
    const isShort = /strategy\.short/.test(stmt);
    const labelMatch = stmt.match(/\(\s*["']([^"']+)["']/);
    let effectiveCond = condition;
    // Support inline Pine v2-v4 `when = cond` parameter inside strategy.entry(...)
    const parenIdx = stmt.indexOf('(');
    if (parenIdx >= 0 && stmt.endsWith(')') && env && n) {
      const inner = stmt.slice(parenIdx + 1, -1);
      const args = splitTopLevelArgs(inner);
      for (const a of args) {
        const whenMatch = a.match(/^when\s*=\s*(.+)$/);
        if (whenMatch) {
          const whenVal = new ExprEvaluator(whenMatch[1].trim(), env, n, funcs).parse();
          const whenBool = toBoolArray(whenVal, n);
          const combined = new Uint8Array(n);
          const hasOuter = condition.some((v) => v === 1);
          for (let i = 0; i < n; i++) {
            combined[i] = hasOuter ? condition[i] & whenBool[i] : whenBool[i];
          }
          effectiveCond = combined;
        }
      }
    }
    actions.push({
      type: isShort ? 'entry_short' : 'entry_long',
      condition: effectiveCond,
      label: labelMatch?.[1] ?? (isShort ? 'Short' : 'Long'),
    });
    return;
  }

  if (/^strategy\.close_all\s*\(/.test(stmt)) {
    actions.push({ type: 'close_all', condition, label: 'Close All' });
    return;
  }

  if (/^strategy\.close\s*\(/.test(stmt)) {
    let effectiveCond = condition;
    const parenIdx = stmt.indexOf('(');
    if (parenIdx >= 0 && stmt.endsWith(')') && env && n) {
      const args = splitTopLevelArgs(stmt.slice(parenIdx + 1, -1));
      for (const a of args) {
        const whenMatch = a.match(/^when\s*=\s*(.+)$/);
        if (whenMatch) {
          const whenVal = new ExprEvaluator(whenMatch[1].trim(), env, n, funcs).parse();
          effectiveCond = toBoolArray(whenVal, n);
        }
      }
    }
    actions.push({ type: 'close', condition: effectiveCond, label: 'Close' });
    return;
  }

  if (/^strategy\.(exit|cancel|cancel_all|risk\.)/.test(stmt)) {
    return;
  }

  throw new Error(`خط ${lineNumber}: دستور استراتژی ناشناخته: "${stmt}"`);
}

// ---------------- Live Pine Script v5 Indicator Evaluator ----------------

export interface PineIndicatorSeriesOutput {
  key: string;
  label: string;
  color: string;
  seriesType: 'line' | 'histogram' | 'dots';
  lineWidth?: 1 | 2 | 3 | 4;
  lineStyle?: 'solid' | 'dashed' | 'dotted';
  values: Float64Array;
  barColors?: (string | undefined)[];
}

export interface PineIndicatorEvalOutput {
  title: string | null;
  isOverlay: boolean | null;
  series: PineIndicatorSeriesOutput[];
  referenceLines: { value: number; color: string; label?: string }[];
  error?: string;
}

function resolveColorLiteral(expr: string): string | null {
  const trimmed = expr.trim();
  if (COLOR_MAP[trimmed]) return COLOR_MAP[trimmed];
  if (/^["']#[0-9a-fA-F]{3,8}["']$/.test(trimmed)) return trimmed.slice(1, -1);
  if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) return trimmed;
  const colorNewMatch = trimmed.match(/^color\.new\s*\(\s*([^,)]+)/);
  if (colorNewMatch) {
    return resolveColorLiteral(colorNewMatch[1]);
  }
  return null;
}

/**
 * Evaluates a Pine Script v5 indicator snippet in real time against chart candles,
 * returning plot series (line / histogram / dots), optional per-bar ternary colors,
 * and hline reference levels without running portfolio trade simulation.
 */
export function evaluatePineIndicatorScript(
  script: string,
  candles: Candle[]
): PineIndicatorEvalOutput {
  const n = candles.length;
  if (n === 0) {
    return { title: null, isOverlay: null, series: [], referenceLines: [] };
  }

  const times = new Float64Array(n);
  const open = new Float64Array(n);
  const high = new Float64Array(n);
  const low = new Float64Array(n);
  const close = new Float64Array(n);
  const volume = new Float64Array(n);
  const hl2 = new Float64Array(n);
  const hlc3 = new Float64Array(n);
  const ohlc4 = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const c = candles[i];
    times[i] = c.time;
    open[i] = c.open;
    high[i] = c.high;
    low[i] = c.low;
    close[i] = c.close;
    volume[i] = Number.isFinite(c.volume) ? c.volume : 0;
    hl2[i] = (c.high + c.low) * 0.5;
    hlc3[i] = (c.high + c.low + c.close) / 3;
    ohlc4[i] = (c.open + c.high + c.low + c.close) * 0.25;
  }

  const { env } = buildBasePineEnv(times, open, high, low, close, volume, hl2, hlc3, ohlc4);

  let title: string | null = null;
  let isOverlay: boolean | null = null;
  const series: PineIndicatorSeriesOutput[] = [];
  const referenceLines: { value: number; color: string; label?: string }[] = [];

  try {
    const prepared = preparePineScript(script);
    if (prepared.missingImports.length > 0) {
      throw new Error(
        `کتابخانه پاین‌اسکریپت یافت نشد: "${prepared.missingImports[0]}". لطفاً آن را در بخش کتابخانه‌های پنل ادمین اضافه کنید.`
      );
    }
    const funcs = prepared.functions;

    let activeCond: BoolSeries | null = null;
    let activeIndent = 0;
    let lastIfCond: BoolSeries | null = null;
    let lastIfIndent = -1;

    for (let idx = 0; idx < prepared.lines.length; idx++) {
      const { lineNumber, indent, text: trimmed } = prepared.lines[idx];
      if (!trimmed) continue;

      if (activeCond && indent <= activeIndent) {
        activeCond = null;
      }

      if (/^(indicator|strategy|study|library)\s*\(/.test(trimmed)) {
        const titleMatch = trimmed.match(/\(\s*(?:title\s*=\s*)?["']([^"']+)["']/);
        if (titleMatch) title = titleMatch[1];
        const overlayMatch = trimmed.match(/overlay\s*=\s*(true|false)/);
        if (overlayMatch) isOverlay = overlayMatch[1] === 'true';
        continue;
      }

      if (/^import\s+/.test(trimmed)) {
        continue;
      }

      const hlineMatch = trimmed.match(
        /^(?:(?:varip|var)\s+)?(?:([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*)?hline\s*\((.*)\)$/
      );
      if (hlineMatch) {
        const assignedVar = hlineMatch[1];
        const argParts = splitTopLevelArgs(hlineMatch[2]);
        let numVal = NaN;
        if (argParts.length > 0) {
          const valExpr = argParts[0].replace(/^price\s*=\s*/, '');
          const ev = new ExprEvaluator(valExpr, env, n, funcs).parse();
          numVal = ev.kind === 'scalar' ? ev.value : NaN;
          if (Number.isFinite(numVal)) {
            let color = 'rgba(148, 163, 184, 0.4)';
            let label: string | undefined;
            for (let p = 1; p < argParts.length; p++) {
              const part = argParts[p];
              const titleNamed = part.match(/^title\s*=\s*["']([^"']+)["']$/);
              if (titleNamed) {
                label = titleNamed[1];
                continue;
              }
              const plainStr = part.match(/^["']([^"']+)["']$/);
              if (plainStr && p === 1) {
                label = plainStr[1];
                continue;
              }
              const colorNamed = part.match(/^color\s*=\s*(.+)$/);
              if (colorNamed) {
                const resolved = resolveColorLiteral(colorNamed[1]);
                if (resolved) color = resolved;
              }
            }
            referenceLines.push({ value: numVal, color, label });
          }
        }
        if (assignedVar) {
          env.set(assignedVar, { kind: 'scalar', value: numVal });
        }
        continue;
      }

      const plotMatch = trimmed.match(
        /^(?:(?:varip|var)\s+)?(?:([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*)?plot\s*\((.*)\)$/
      );
      if (plotMatch) {
        const assignedVar = plotMatch[1];
        const argParts = splitTopLevelArgs(plotMatch[2]);
        let seriesData: Float64Array | null = null;
        if (argParts.length > 0) {
          const seriesExpr = argParts[0].replace(/^series\s*=\s*/, '');
          const evaluated = new ExprEvaluator(seriesExpr, env, n, funcs).parse();
          if (evaluated.kind === 'series') {
            seriesData = evaluated.data;
          } else if (evaluated.kind === 'scalar') {
            seriesData = new Float64Array(n).fill(evaluated.value);
          } else if (evaluated.kind === 'bool') {
            seriesData = new Float64Array(n);
            for (let k = 0; k < n; k++) seriesData[k] = evaluated.data[k];
          }
        }

        if (assignedVar) {
          env.set(
            assignedVar,
            seriesData ? { kind: 'series', data: seriesData } : { kind: 'scalar', value: NaN }
          );
        }

        const isHiddenPlot =
          argParts.some((p) => /^display\s*=\s*display\.none\b/.test(p)) ||
          argParts.some((p) => /^linewidth\s*=\s*0\b/.test(p));

        if (seriesData && !isHiddenPlot) {
          let label = `Line ${series.length + 1}`;
          let color = '#3B82F6';
          let lineWidth: 1 | 2 | 3 | 4 = 2;
          let seriesType: 'line' | 'histogram' | 'dots' = 'line';
          let lineStyle: 'solid' | 'dashed' | 'dotted' | undefined;
          let barColors: (string | undefined)[] | undefined;

          for (let p = 1; p < argParts.length; p++) {
            const part = argParts[p];
            const titleNamed = part.match(/^title\s*=\s*["']([^"']+)["']$/);
            if (titleNamed) {
              label = titleNamed[1];
              continue;
            }
            const plainStr = part.match(/^["']([^"']+)["']$/);
            if (plainStr && p === 1) {
              label = plainStr[1];
              continue;
            }
            const lwNamed = part.match(/^linewidth\s*=\s*(\d+)$/);
            if (lwNamed) {
              const w = Number(lwNamed[1]);
              if (w >= 1 && w <= 4) lineWidth = w as 1 | 2 | 3 | 4;
              continue;
            }
            const styleNamed = part.match(/^style\s*=\s*(.+)$/);
            if (styleNamed) {
              const sv = styleNamed[1].trim();
              if (sv.includes('histogram') || sv.includes('columns')) seriesType = 'histogram';
              else if (sv.includes('circles') || sv.includes('cross')) seriesType = 'dots';
              else if (sv.includes('dashed')) lineStyle = 'dashed';
              else if (sv.includes('dotted')) lineStyle = 'dotted';
              continue;
            }
            const colorNamed = part.match(/^color\s*=\s*(.+)$/);
            if (colorNamed) {
              const cExpr = colorNamed[1].trim();
              const direct = resolveColorLiteral(cExpr);
              if (direct) {
                color = direct;
              } else {
                const ternMatch = cExpr.match(/^(.+?)\s*\?\s*([^:]+?)\s*:\s*(.+)$/);
                if (ternMatch) {
                  const colA = resolveColorLiteral(ternMatch[2]);
                  const colB = resolveColorLiteral(ternMatch[3]);
                  if (colA && colB) {
                    const condVal = new ExprEvaluator(ternMatch[1].trim(), env, n, funcs).parse();
                    const condBool = toBoolArray(condVal, n);
                    barColors = new Array(n);
                    for (let k = 0; k < n; k++) {
                      barColors[k] = condBool[k] ? colA : colB;
                    }
                    color = colA;
                  }
                } else {
                  const innerColor = cExpr.match(/color\.[a-z]+/);
                  if (innerColor && COLOR_MAP[innerColor[0]]) color = COLOR_MAP[innerColor[0]];
                }
              }
            }
          }

          series.push({
            key: `pine_plot_${series.length}`,
            label,
            color,
            seriesType,
            lineWidth,
            lineStyle,
            values: seriesData,
            barColors,
          });
        }
        continue;
      }

      const ifMatch = trimmed.match(/^(else\s+)?if\s+(.+)$/);
      if (ifMatch) {
        const isElseIf = Boolean(ifMatch[1]);
        const rest = ifMatch[2].trim();
        const inlineStratIdx = rest.search(
          /\bstrategy\.(?:entry|order|close_all|close|exit|cancel_all|cancel|risk\.[a-zA-Z_]+)\s*\(/
        );
        const condStr = inlineStratIdx > 0 ? rest.slice(0, inlineStratIdx).trim() : rest;
        const condVal = new ExprEvaluator(condStr, env, n, funcs).parse();
        const condBool = toBoolArray(condVal, n);
        if (inlineStratIdx <= 0) {
          let effCond = condBool;
          if (isElseIf && lastIfCond && lastIfIndent === indent) {
            const combined = new Uint8Array(n);
            const nextCumulative = new Uint8Array(n);
            for (let k = 0; k < n; k++) {
              combined[k] = lastIfCond[k] ? 0 : condBool[k];
              nextCumulative[k] = lastIfCond[k] | condBool[k];
            }
            effCond = combined;
            lastIfCond = nextCumulative;
          } else {
            lastIfCond = condBool;
            lastIfIndent = indent;
          }
          activeCond = effCond;
          activeIndent = indent;
        }
        continue;
      }

      if (/^else\b/.test(trimmed)) {
        const prev = activeCond ?? (lastIfIndent === indent ? lastIfCond : null);
        if (prev) {
          const inv = new Uint8Array(n);
          for (let k = 0; k < n; k++) inv[k] = prev[k] ? 0 : 1;
          activeCond = inv;
          activeIndent = indent;
        }
        continue;
      }

      if (/^(for|while|switch)\b/.test(trimmed)) {
        continue;
      }

      if (
        /^(fill|bgcolor|barcolor|plotshape|plotchar|plotbar|plotcandle|plotarrow|alert|alertcondition|max_bars_back|label\.|line\.|box\.|table\.|linefill\.|polyline\.|log\.|runtime\.|strategy\.)/.test(
          trimmed
        )
      ) {
        continue;
      }

      const tupleMatch = trimmed.match(/^\[([^\]]+)\]\s*=(?!=)\s*(.+)$/);
      if (tupleMatch) {
        const vars = tupleMatch[1].split(',').map((v) => v.trim());
        const exprVal = new ExprEvaluator(tupleMatch[2].trim(), env, n, funcs).parse();
        if (exprVal.kind !== 'tuple') {
          throw new Error(`خط ${lineNumber}: خروجی عبارت چندمقداری (Tuple) نیست`);
        }
        vars.forEach((varName, vi) => {
          if (varName && varName !== '_' && exprVal.items[vi]) {
            env.set(varName, { kind: 'series', data: exprVal.items[vi] });
          }
        });
        continue;
      }

      if (!activeCond) {
        const nextPrepared = prepared.lines[idx + 1];
        const nextText = nextPrepared && nextPrepared.indent === indent ? nextPrepared.text : null;
        const rec = tryRunStatefulRecurrence(trimmed, nextText, env, n);
        if (rec) {
          if (rec.consumed === 2) idx++;
          continue;
        }
      }

      const assignedIfMatch = trimmed.match(
        /^(?:(?:export|varip|var|const|simple|series)\s+)*(?:(?:int|float|bool|string|color)\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*:?=(?!=)\s*if\s+(.+)$/
      );
      if (assignedIfMatch) {
        const varName = assignedIfMatch[1];
        const firstCondExpr = assignedIfMatch[2].trim();
        if (!env.has(varName)) {
          env.set(varName, { kind: 'scalar', value: NaN });
        }
        const res = evalIfExprLines(
          prepared.lines,
          idx,
          indent,
          firstCondExpr,
          env,
          n,
          funcs,
          activeCond
        );
        env.set(varName, res.value);
        idx = res.endIdx;
        continue;
      }

      const assignMatch = trimmed.match(
        /^(?:(?:export|varip|var|const|simple|series)\s+)*(?:(?:int|float|bool|string|color|label|line|box|table|linefill|polyline|plot|hline|array<[^>]+>|matrix<[^>]+>|map<[^>]+>)(?:\[\])?\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*:?=(?!=)\s*(.+)$/
      );
      if (assignMatch) {
        const varName = assignMatch[1];
        const exprStr = assignMatch[2].trim();
        if (!env.has(varName) && new RegExp(`\\b${varName}\\s*\\[`).test(exprStr)) {
          env.set(varName, { kind: 'scalar', value: NaN });
        }
        const val = new ExprEvaluator(exprStr, env, n, funcs).parse();
        if (activeCond && env.has(varName) && val.kind !== 'tuple' && val.kind !== 'array') {
          const prevVal = env.get(varName)!;
          if (val.kind === 'string' || prevVal.kind === 'string') {
            env.set(varName, activeCond[n - 1] ? val : prevVal);
            continue;
          }
          if (prevVal.kind === 'series' || prevVal.kind === 'scalar' || prevVal.kind === 'bool') {
            const prevSeries = toFloatSeries(prevVal, n);
            const nextSeries = toFloatSeries(val, n);
            const merged = new Float64Array(n);
            for (let k = 0; k < n; k++) merged[k] = activeCond[k] ? nextSeries[k] : prevSeries[k];
            env.set(varName, { kind: 'series', data: merged });
            continue;
          }
        }
        env.set(varName, val);
        continue;
      }

      // Standalone function call statement (e.g. `f_printscr(...)`, user helpers)
      if (/^[a-zA-Z_][a-zA-Z0-9_.]*\s*\(.*\)$/.test(trimmed)) {
        new ExprEvaluator(trimmed, env, n, funcs).parse();
        continue;
      }

      throw new Error(`خط ${lineNumber}: دستور ناشناخته: "${trimmed.slice(0, 48)}"`);
    }
  } catch (err) {
    return {
      title,
      isOverlay,
      series: [],
      referenceLines: [],
      error: err instanceof Error ? err.message : 'خطا در اجرای کد Pine Script',
    };
  }

  return { title, isOverlay, series, referenceLines };
}

// ---------------- Admin Pine Script Validator & Live Tester ----------------

export interface PineValidationReport {
  ok: boolean;
  version: PineScriptVersion;
  kind: PineScriptKind;
  title: string | null;
  imports: { path: string; alias: string; resolved: boolean }[];
  missingImports: string[];
  plotCount: number;
  totalTrades: number;
  winRate: number;
  netProfitPct: number;
  summary: string;
  error: string | null;
}

function generateSyntheticTestCandles(count = 400): Candle[] {
  const out: Candle[] = [];
  const startSec = Math.floor(Date.now() / 1000) - count * 3600;
  let price = 2500;
  for (let i = 0; i < count; i++) {
    // Deterministic multi-wave price movement so trend, breakout, and mean-reversion strategies all fire signals
    const wave =
      Math.sin(i * 0.08) * 35 +
      Math.cos(i * 0.23) * 18 +
      Math.sin(i * 0.025) * 90;
    const target = 2500 + wave + (i % 17 === 0 ? 22 : i % 19 === 0 ? -24 : 0);
    const open = price;
    const close = Math.max(100, target);
    const high = Math.max(open, close) + 12 + (i % 7) * 3;
    const low = Math.max(50, Math.min(open, close) - 12 - (i % 5) * 3);
    const volume = 1200 + ((i * 197) % 1800) + (i % 11 === 0 ? 2600 : 0);
    out.push({
      time: startSec + i * 3600,
      open,
      high,
      low,
      close,
      volume,
    });
    price = close;
  }
  return out;
}

const VALIDATION_SETTINGS: BacktestSettings = {
  initialCapital: 10000,
  commissionPct: 0.05,
  positionSizePct: 100,
  allowShort: true,
  stopLossEnabled: false,
  stopLossPct: 0,
  takeProfitEnabled: false,
  takeProfitPct: 0,
};

export function validatePineScript(
  script: string,
  candles?: Candle[]
): PineValidationReport {
  const testCandles = candles && candles.length >= 60 ? candles : generateSyntheticTestCandles(420);
  const prepared = preparePineScript(script);
  const kind = detectPineKind(script);

  if (prepared.missingImports.length > 0) {
    return {
      ok: false,
      version: prepared.version,
      kind,
      title: null,
      imports: prepared.imports,
      missingImports: prepared.missingImports,
      plotCount: 0,
      totalTrades: 0,
      winRate: 0,
      netProfitPct: 0,
      summary: `کتابخانه ناموجود: ${prepared.missingImports.join(', ')}`,
      error: `کتابخانه پاین‌اسکریپت "${prepared.missingImports[0]}" پیدا نشد. آن را در تب «کتابخانه‌ها» اضافه و فعال کنید.`,
    };
  }

  if (kind === 'strategy') {
    const res = runPineBacktest(script, testCandles, VALIDATION_SETTINGS, {
      includePlots: true,
      includeMarkers: false,
    });
    if (res.error) {
      return {
        ok: false,
        version: prepared.version,
        kind,
        title: res.strategyName || null,
        imports: prepared.imports,
        missingImports: [],
        plotCount: 0,
        totalTrades: 0,
        winRate: 0,
        netProfitPct: 0,
        summary: 'دارای خطا در اجرا',
        error: res.error,
      };
    }
    const summary = `تأیید شد (v${prepared.version}) • ${res.metrics.totalTrades} معامله تستی • ${res.plots.length} خط چارت`;
    return {
      ok: true,
      version: prepared.version,
      kind,
      title: res.strategyName || null,
      imports: prepared.imports,
      missingImports: [],
      plotCount: res.plots.length,
      totalTrades: res.metrics.totalTrades,
      winRate: res.metrics.winRate,
      netProfitPct: res.metrics.netProfitPct,
      summary,
      error: null,
    };
  }

  const indRes = evaluatePineIndicatorScript(script, testCandles);
  if (indRes.error) {
    return {
      ok: false,
      version: prepared.version,
      kind,
      title: indRes.title,
      imports: prepared.imports,
      missingImports: [],
      plotCount: 0,
      totalTrades: 0,
      winRate: 0,
      netProfitPct: 0,
      summary: 'دارای خطا در اجرا',
      error: indRes.error,
    };
  }

  return {
    ok: true,
    version: prepared.version,
    kind,
    title: indRes.title,
    imports: prepared.imports,
    missingImports: [],
    plotCount: indRes.series.length,
    totalTrades: 0,
    winRate: 0,
    netProfitPct: 0,
    summary: `تأیید شد (v${prepared.version}) • ${indRes.series.length} سری رسم روی چارت`,
    error: null,
  };
}

