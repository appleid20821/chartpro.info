import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { Express, Request } from 'express';
import type { BacktestSettings } from '../types/market.ts';
import type {
  OptimizerJobStatus,
  OptimizerObjective,
  OptimizerParamInput,
  OptimizerTrialResult,
} from '../types/access.ts';
import {
  applyPineParametersInCode,
  extractPineParameters,
  type DetectedPineParam,
} from '../lib/pineParams.ts';
import {
  runPineBacktestFromBuffer,
  runPineBacktestFromColumns,
  type SeriesColumns,
} from '../lib/pineEngine.ts';
import { getRuntimePineLibrarySnapshots } from '../lib/pineLibraryRegistry.ts';
import { TELEGRAM_CHAT_ID_REGEX, TELEGRAM_TOKEN_REGEX } from './alertDispatch.ts';
import { getApiBaseUrl, getApiSecret } from './apiRegistry.ts';
import { buildXlsxWorkbook, type XlsxCell } from './xlsxBuilder.ts';
import {
  detectServerOptimizerHardware,
  resolveJobWorkerCount,
} from './optimizerHardware.ts';
import type {
  OptimizerWorkerBatchItem,
  OptimizerWorkerInitData,
  OptimizerWorkerOutgoingMsg,
  WorkerMatchedParam,
} from './optimizerWorker.ts';

export interface OptimizerMarketInput {
  marketType: 'cex' | 'mexc_futures' | 'tabdeal_futures' | 'hyperliquid_futures' | 'dex' | 'forex';
  symbol?: string;
  chainId?: string;
  pairAddress?: string;
}

export interface LoadedOptimizerCandles {
  symbol: string;
  interval: string;
  candleCount: number;
  buffer?: Float64Array;
  columns?: SeriesColumns;
}

export interface StrategyOptimizerDeps {
  cacheDir: string;
  checkFeatureAccess: (req: Request, featureId: 'strategy_optimizer' | 'deep_history_3m') => Promise<boolean>;
  checkHasPremium: (req: Request) => Promise<boolean>;
  resolveOwnerKey: (req: Request) => Promise<string>;
  sanitizeSettings: (raw?: Partial<BacktestSettings>) => BacktestSettings;
  isValidInterval: (interval: string) => boolean;
  loadCandles: (
    market: OptimizerMarketInput,
    interval: string,
    candleCount: number,
    allowDeepHistory: boolean
  ) => Promise<LoadedOptimizerCandles>;
}

export const FREE_MAX_OPTIMIZER_CANDLES = 5_000;
export const VIP_MAX_OPTIMIZER_CANDLES = 3_000_000;

const VALID_OBJECTIVES = new Set<OptimizerObjective>([
  'netProfit',
  'winRate',
  'profitFactor',
  'payoffRatio',
  'recoveryFactor',
]);

const RISK_PARAM_SPECS: Record<
  string,
  { label: string; varName: string; kind: 'float' | 'bool'; min: number; max: number; step: number }
> = {
  'risk:stopLossPct': {
    label: 'استاپ ثابت (%)',
    varName: 'stopLossPct',
    kind: 'float',
    min: 0.5,
    max: 15,
    step: 0.5,
  },
  'risk:takeProfitPct': {
    label: 'حد سود ثابت (%)',
    varName: 'takeProfitPct',
    kind: 'float',
    min: 1,
    max: 30,
    step: 0.5,
  },
  'risk:trailingStopPct': {
    label: 'استاپ متحرک (%)',
    varName: 'trailingStopPct',
    kind: 'float',
    min: 0.5,
    max: 10,
    step: 0.5,
  },
  'risk:trailingActivationPct': {
    label: 'فعال‌سازی استاپ متحرک (%)',
    varName: 'trailingActivationPct',
    kind: 'float',
    min: 0,
    max: 10,
    step: 0.5,
  },
  'risk:reverseSignals': {
    label: 'برعکس کردن معاملات',
    varName: 'reverseSignals',
    kind: 'bool',
    min: 0,
    max: 1,
    step: 1,
  },
};

const JOB_ID_RE = /^[a-f0-9-]{8,64}$/i;
const MIN_TRIALS = 1;
const MAX_SELECTED_PARAMS = 20;
const MAX_DOMAIN_PER_PARAM = 5_000;
const MAX_STORED_JOBS = 30;
const MAX_STORED_EXCEL_RESULTS = 25_000;
const COMPACT_EXCEL_TARGET = 20_000;
const JOB_TTL_MS = 2 * 60 * 60 * 1000; // keep completed/cancelled jobs 2 hours for reconnect & Excel download
const MAX_GLOBAL_RUNNING_JOBS = 4;

interface TelegramJobConfig {
  enabled: boolean;
  botToken: string;
  chatId: string;
}

interface InternalOptimizerJob {
  jobId: string;
  ownerKey: string;
  strategyName: string;
  status: OptimizerJobStatus['status'];
  cancelled: boolean;
  symbol: string;
  interval: string;
  candleCount: number;
  requestedCandles: number;
  objective: OptimizerObjective;
  minTrades: number;
  unlimited: boolean;
  totalPlannedTrials: number;
  completedTrials: number;
  uniqueSpaceSize: number;
  startedAtMs: number;
  runStartedAtMs: number | null;
  finishedAtMs: number | null;
  error: string | null;
  selectedParamMeta: OptimizerJobStatus['selectedParamMeta'];
  fixedParamMeta: Array<{ label: string; value: number | boolean | string }>;
  allResults: OptimizerTrialResult[];
  bestResult: OptimizerTrialResult | null;
  bestCode: string | null;
  workerThreadsUsed: number;
  detectedCpuCores: number;
  executionMode: 'multi_core' | 'single_core';
  abortWorkers?: () => void;
  telegramStatus: NonNullable<OptimizerJobStatus['telegramStatus']>;
}

function packCandlesIntoSharedArrayBuffer(
  loaded: LoadedOptimizerCandles
): { sab: SharedArrayBuffer; candleCount: number } | null {
  if (typeof SharedArrayBuffer !== 'function') return null;
  const n = loaded.candleCount;
  if (!Number.isFinite(n) || n < 30) return null;

  const totalBytes = n * 6 * Float64Array.BYTES_PER_ELEMENT;
  try {
    const sab = new SharedArrayBuffer(totalBytes);
    const strideBytes = n * Float64Array.BYTES_PER_ELEMENT;
    const times = new Float64Array(sab, 0, n);
    const open = new Float64Array(sab, strideBytes * 1, n);
    const high = new Float64Array(sab, strideBytes * 2, n);
    const low = new Float64Array(sab, strideBytes * 3, n);
    const close = new Float64Array(sab, strideBytes * 4, n);
    const volume = new Float64Array(sab, strideBytes * 5, n);

    if (loaded.columns) {
      times.set(loaded.columns.times.subarray(0, n));
      open.set(loaded.columns.open.subarray(0, n));
      high.set(loaded.columns.high.subarray(0, n));
      low.set(loaded.columns.low.subarray(0, n));
      close.set(loaded.columns.close.subarray(0, n));
      volume.set(loaded.columns.volume.subarray(0, n));
      return { sab, candleCount: n };
    }

    if (loaded.buffer && loaded.buffer.length >= n * 6) {
      const buf = loaded.buffer;
      for (let i = 0; i < n; i++) {
        const off = i * 6;
        times[i] = buf[off];
        open[i] = buf[off + 1];
        high[i] = buf[off + 2];
        low[i] = buf[off + 3];
        close[i] = buf[off + 4];
        volume[i] = buf[off + 5];
      }
      return { sab, candleCount: n };
    }
    return null;
  } catch {
    return null;
  }
}

interface PersistedOptimizerSnapshot {
  byOwner: Record<string, OptimizerJobStatus>;
}

function roundDecimal(v: number, digits = 4): number {
  if (!Number.isFinite(v)) return 0;
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
}

function buildDiscreteDomain(spec: OptimizerParamInput): Array<number | boolean | string> {
  if (spec.kind === 'bool') {
    return [false, true];
  }
  if (Array.isArray(spec.options) && spec.options.length > 0) {
    if (spec.kind === 'int' || spec.kind === 'float') {
      return spec.options
        .map((v) => Number(v))
        .filter((v) => Number.isFinite(v))
        .map((v) => (spec.kind === 'int' ? Math.round(v) : roundDecimal(v, 4)));
    }
    return spec.options.map((v) => String(v));
  }
  if (spec.kind === 'string' || spec.kind === 'source' || spec.kind === 'color') {
    return [];
  }
  const minVal = Number(spec.min);
  const maxVal = Number(spec.max);
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) return [];
  const lo = Math.min(minVal, maxVal);
  const hi = Math.max(minVal, maxVal);
  let step = Math.abs(Number(spec.step));
  if (!Number.isFinite(step) || step <= 0) {
    step = spec.kind === 'int' ? 1 : 0.1;
  }
  if (spec.kind === 'int') {
    step = Math.max(1, Math.round(step));
  }

  const span = hi - lo;
  const rawCount = Math.floor(span / step) + 1;
  if (rawCount > MAX_DOMAIN_PER_PARAM) {
    step = span / (MAX_DOMAIN_PER_PARAM - 1);
    if (spec.kind === 'int') {
      step = Math.max(1, Math.ceil(step));
    }
  }

  const out: number[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < MAX_DOMAIN_PER_PARAM; i++) {
    const raw = lo + i * step;
    if (raw > hi + 1e-9) break;
    const val = spec.kind === 'int' ? Math.round(raw) : roundDecimal(raw, 4);
    if (val > hi + 1e-9) break;
    const k = String(val);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(val);
    }
  }
  const hiClean = spec.kind === 'int' ? Math.round(hi) : roundDecimal(hi, 4);
  if (!seen.has(String(hiClean)) && out.length < MAX_DOMAIN_PER_PARAM) {
    out.push(hiClean);
  }
  return out;
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function randomBigIntBelow(limit: bigint): bigint {
  if (limit <= 1n) return 0n;
  const bytes = crypto.randomBytes(16);
  let val = 0n;
  for (let i = 0; i < bytes.length; i++) {
    val = (val << 8n) | BigInt(bytes[i]);
  }
  return val % limit;
}

/**
 * O(1)-memory non-repeating pseudo-random combination generator across arbitrary-size
 * discrete parameter spaces using a coprime modular bijection over mixed-radix indices.
 * Guarantees 0 duplicates across up to the entire space size without storing seen sets.
 */
function createUniqueCombinationSampler(domains: Array<Array<number | boolean | string>>) {
  let spaceBig = 1n;
  for (const d of domains) {
    if (d.length === 0) {
      return {
        spaceSizeNum: 0,
        nextCombo: () => null as Array<number | boolean | string> | null,
      };
    }
    spaceBig *= BigInt(d.length);
  }

  const spaceSizeNum =
    spaceBig > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(spaceBig);

  // For small spaces (<= 20,000), use an exact Fisher-Yates shuffled index permutation
  if (spaceBig <= 20_000n) {
    const n = Number(spaceBig);
    const indices = new Uint32Array(n);
    for (let i = 0; i < n; i++) indices[i] = i;
    for (let i = n - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      const tmp = indices[i];
      indices[i] = indices[j];
      indices[j] = tmp;
    }
    let cursor = 0;
    return {
      spaceSizeNum: n,
      nextCombo: (): Array<number | boolean | string> | null => {
        if (cursor >= n) return null;
        let rem = indices[cursor++];
        const combo: Array<number | boolean | string> = new Array(domains.length);
        for (let dIdx = domains.length - 1; dIdx >= 0; dIdx--) {
          const dom = domains[dIdx];
          const len = dom.length;
          combo[dIdx] = dom[rem % len];
          rem = Math.floor(rem / len);
        }
        return combo;
      },
    };
  }

  // For large/unlimited spaces: pick random offset and random stride coprime to spaceBig
  const startOffset = randomBigIntBelow(spaceBig);
  let stride = randomBigIntBelow(spaceBig);
  if (stride < 2n) stride = 3n;
  // Advance until gcd(stride, spaceBig) === 1 (typically takes 1-3 iterations)
  let guard = 0;
  while (gcdBigInt(stride, spaceBig) !== 1n && guard < 10_000) {
    stride = (stride + 1n) % spaceBig;
    if (stride === 0n) stride = 1n;
    guard++;
  }
  if (gcdBigInt(stride, spaceBig) !== 1n) stride = 1n;

  let step = 0n;
  return {
    spaceSizeNum,
    nextCombo: (): Array<number | boolean | string> | null => {
      if (step >= spaceBig) return null;
      let rem = (startOffset + step * stride) % spaceBig;
      step += 1n;
      const combo: Array<number | boolean | string> = new Array(domains.length);
      for (let dIdx = domains.length - 1; dIdx >= 0; dIdx--) {
        const dom = domains[dIdx];
        const lenBig = BigInt(dom.length);
        const pick = Number(rem % lenBig);
        combo[dIdx] = dom[pick];
        rem = rem / lenBig;
      }
      return combo;
    },
  };
}

function applyRiskOverrideToSettings(
  base: BacktestSettings,
  riskId: string,
  val: number | boolean | string
): void {
  switch (riskId) {
    case 'risk:stopLossPct': {
      const pct = Math.max(0, Math.min(95, Number(val) || 0));
      base.stopLossPct = pct;
      base.stopLossEnabled = pct > 0;
      break;
    }
    case 'risk:takeProfitPct': {
      const pct = Math.max(0, Math.min(500, Number(val) || 0));
      base.takeProfitPct = pct;
      base.takeProfitEnabled = pct > 0;
      break;
    }
    case 'risk:trailingStopPct': {
      const pct = Math.max(0, Math.min(95, Number(val) || 0));
      base.trailingStopPct = pct;
      base.trailingStopEnabled = pct > 0;
      if (pct > 0 && !base.trailingStopType) {
        base.trailingStopType = 'percent';
      }
      break;
    }
    case 'risk:trailingActivationPct': {
      const pct = Math.max(0, Math.min(200, Number(val) || 0));
      base.trailingActivationPct = pct;
      base.trailingStopEnabled = true;
      if (!base.trailingStopPct || base.trailingStopPct <= 0) {
        base.trailingStopPct = 1.5;
      }
      break;
    }
    case 'risk:reverseSignals': {
      base.reverseSignals = Boolean(val);
      break;
    }
    default:
      break;
  }
}

function computeTrialScore(
  trial: Omit<OptimizerTrialResult, 'score'>,
  objective: OptimizerObjective,
  minTrades: number
): number {
  const meetsMin = trial.totalTrades >= minTrades;
  let primary = 0;
  switch (objective) {
    case 'winRate':
      primary = trial.winRate;
      break;
    case 'profitFactor':
      primary = Math.min(999, trial.profitFactor);
      break;
    case 'payoffRatio':
      primary = Math.min(999, trial.payoffRatio);
      break;
    case 'recoveryFactor':
      primary = Math.min(999, trial.recoveryFactor);
      break;
    case 'netProfit':
    default:
      primary = trial.netProfit;
      break;
  }
  if (!Number.isFinite(primary)) primary = -1e9;
  return meetsMin ? primary : primary - 1e12;
}

function compareTrials(a: OptimizerTrialResult, b: OptimizerTrialResult): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.netProfit !== a.netProfit) return b.netProfit - a.netProfit;
  if (b.profitFactor !== a.profitFactor) return b.profitFactor - a.profitFactor;
  return a.maxDrawdownPct - b.maxDrawdownPct;
}

function objectiveLabelFa(objective: OptimizerObjective): string {
  switch (objective) {
    case 'winRate':
      return 'بیشترین وین‌ریت (درصد برد)';
    case 'profitFactor':
      return 'بیشترین ضریب سود (Profit Factor)';
    case 'payoffRatio':
      return 'بیشترین نسبت سود به زیان (Risk/Reward)';
    case 'recoveryFactor':
      return 'بهترین نسبت سود به دراوداون';
    case 'netProfit':
    default:
      return 'بیشترین سود خالص';
  }
}

async function sendOptimizerTelegramReport(
  tg: TelegramJobConfig,
  job: InternalOptimizerJob
): Promise<{ ok: boolean; error?: string }> {
  const token = tg.botToken || getApiSecret('telegram');
  const chatId = tg.chatId || (process.env.TELEGRAM_CHAT_ID || '').trim();

  if (!token || !TELEGRAM_TOKEN_REGEX.test(token)) {
    return { ok: false, error: 'توکن ربات تلگرام تنظیم یا معتبر نیست.' };
  }
  if (!chatId || !TELEGRAM_CHAT_ID_REGEX.test(chatId)) {
    return { ok: false, error: 'شناسه چت (Chat ID) تلگرام تنظیم یا معتبر نیست.' };
  }

  const durationSec = (((job.finishedAtMs ?? Date.now()) - job.startedAtMs) / 1000).toFixed(1);
  const lines: string[] = [];

  if (job.status === 'failed' && !job.bestResult) {
    lines.push('⚠️ خطا در بهینه‌ساز خودکار استراتژی');
    lines.push(`استراتژی: ${job.strategyName}`);
    lines.push(`نماد: ${job.symbol} (${job.interval})`);
    lines.push(`خطا: ${job.error || 'خطای نامشخص'}`);
  } else {
    const statusEmoji =
      job.status === 'cancelled'
        ? '⏹️ بهینه‌سازی متوقف شد (بهترین نتیجه تا لحظه توقف)'
        : job.status === 'failed'
          ? '⚠️ بهینه‌سازی قطع شد (بهترین نتیجه تا لحظه قطع)'
          : '✅ اتمام بهینه‌سازی خودکار استراتژی';
    lines.push(statusEmoji);
    lines.push(`استراتژی: ${job.strategyName}`);
    lines.push(`نماد: ${job.symbol} · تایم‌فریم: ${job.interval}`);
    lines.push(
      `کندل‌ها: ${job.candleCount.toLocaleString('en-US')} · تست‌های انجام‌شده: ${job.completedTrials.toLocaleString('en-US')} · زمان: ${durationSec}s`
    );
    lines.push(`هدف: ${objectiveLabelFa(job.objective)}`);

    if (job.bestResult) {
      const b = job.bestResult;
      const sign = b.netProfit >= 0 ? '+' : '';
      const pfText = b.profitFactor >= 999 ? '∞' : b.profitFactor.toFixed(2);
      lines.push('');
      lines.push(`🏆 بهترین نتیجه (تست #${b.trialIndex}):`);
      lines.push(`• سود خالص: ${sign}$${b.netProfit.toFixed(2)} (${sign}${b.netProfitPct.toFixed(2)}%)`);
      lines.push(
        `• وین‌ریت: ${b.winRate.toFixed(1)}% (${b.winningTrades} برد / ${b.losingTrades} باخت از ${b.totalTrades} معامله)`
      );
      lines.push(`• ضریب سود (PF): ${pfText} · نسبت R/R: ${b.payoffRatio.toFixed(2)}`);
      lines.push(`• حداکثر دراوداون: $${b.maxDrawdown.toFixed(2)} (${b.maxDrawdownPct.toFixed(2)}%)`);
      lines.push('');
      lines.push('⚙️ بهترین پارامترها:');
      for (const pm of job.selectedParamMeta) {
        const val = b.params[pm.id];
        const formatted = typeof val === 'boolean' ? (val ? 'فعال (بله)' : 'غیرفعال (خیر)') : String(val);
        lines.push(`- ${pm.label}: ${formatted}`);
      }
    }
  }

  const text = lines.join('\n').slice(0, 3900);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const tgBase = getApiBaseUrl('telegram');
    const resp = await fetch(`${tgBase}/bot${encodeURIComponent(token)}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      let detail = `کد وضعیت ${resp.status}`;
      try {
        const errBody = (await resp.json()) as { description?: string };
        if (errBody.description) detail = errBody.description.slice(0, 140);
      } catch {
        // ignore
      }
      return { ok: false, error: `ارسال به تلگرام ناموفق بود (${detail}).` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'خطا در اتصال به سرور تلگرام.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export function registerStrategyOptimizerRoutes(
  app: Express,
  deps: StrategyOptimizerDeps
): void {
  const jobs = new Map<string, InternalOptimizerJob>();
  const latestJobIdByOwner = new Map<string, string>();
  const startingOwners = new Set<string>();
  const persistFile = path.resolve(deps.cacheDir, 'optimizer-last-state.json');

  const cancelAllActiveJobsForOwner = (ownerKey: string, excludeJobId?: string): number => {
    let cancelledCount = 0;
    const now = Date.now();
    for (const j of jobs.values()) {
      if (j.ownerKey !== ownerKey) continue;
      if (excludeJobId && j.jobId === excludeJobId) continue;
      if (j.status === 'fetching' || j.status === 'running') {
        j.cancelled = true;
        j.status = 'cancelled';
        j.finishedAtMs = j.finishedAtMs ?? now;
        try {
          j.abortWorkers?.();
        } catch {
          // ignore worker abort errors
        }
        cancelledCount++;
      }
    }
    return cancelledCount;
  };

  // Load persisted last-best job snapshots (so interrupted jobs across restarts can still auto-apply)
  const persistedByOwner = new Map<string, OptimizerJobStatus>();
  try {
    if (fs.existsSync(persistFile)) {
      const parsed = JSON.parse(fs.readFileSync(persistFile, 'utf8')) as PersistedOptimizerSnapshot;
      if (parsed && parsed.byOwner && typeof parsed.byOwner === 'object') {
        for (const [k, v] of Object.entries(parsed.byOwner)) {
          if (v && typeof v === 'object' && v.jobId) {
            // If server restarted while a job was running, mark it cancelled so UI auto-applies its bestResult!
            if (v.status === 'running' || v.status === 'fetching') {
              v.status = 'cancelled';
              v.finishedAtMs = v.finishedAtMs ?? Date.now();
              v.error = v.bestResult
                ? 'سرور در حین اجرا ری‌استارت شد؛ بهترین حالت تا لحظه قطع ذخیره و اعمال می‌شود.'
                : 'عملیات به دلیل ری‌استارت سرور متوقف شد.';
            }
            persistedByOwner.set(k, v);
          }
        }
      }
    }
  } catch {
    // non-fatal
  }

  let persistTimer: NodeJS.Timeout | null = null;
  const flushPersistedSnapshots = () => {
    try {
      const obj: Record<string, OptimizerJobStatus> = {};
      const entries = [...persistedByOwner.entries()].slice(-40);
      for (const [k, v] of entries) {
        obj[k] = v;
      }
      const tmp = `${persistFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ byOwner: obj }), 'utf8');
      fs.renameSync(tmp, persistFile);
    } catch {
      // non-fatal
    }
  };

  const schedulePersistOwnerSnapshot = (ownerKey: string, status: OptimizerJobStatus) => {
    persistedByOwner.set(ownerKey, status);
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      flushPersistedSnapshots();
    }, 1500);
  };

  const toPublicStatus = (job: InternalOptimizerJob): OptimizerJobStatus => {
    const now = Date.now();
    const sortedTop = [...job.allResults].sort(compareTrials).slice(0, 25);
    const remainingTrials = Math.max(0, job.totalPlannedTrials - job.completedTrials);

    let trialsPerSec = 0;
    let etaSec: number | null = null;
    if (job.runStartedAtMs && job.completedTrials > 0) {
      const runElapsedSec = Math.max(0.05, ((job.finishedAtMs ?? now) - job.runStartedAtMs) / 1000);
      trialsPerSec = roundDecimal(job.completedTrials / runElapsedSec, 2);
      if (job.status === 'running' && trialsPerSec > 0 && remainingTrials > 0) {
        etaSec = Math.ceil(remainingTrials / trialsPerSec);
      } else if (job.status === 'completed' || remainingTrials === 0) {
        etaSec = 0;
      }
    }

    return {
      jobId: job.jobId,
      status: job.status,
      symbol: job.symbol,
      interval: job.interval,
      candleCount: job.candleCount,
      requestedCandles: job.requestedCandles,
      objective: job.objective,
      minTrades: job.minTrades,
      unlimited: job.unlimited,
      totalPlannedTrials: job.totalPlannedTrials,
      completedTrials: job.completedTrials,
      remainingTrials,
      uniqueSpaceSize: job.uniqueSpaceSize,
      trialsPerSec,
      etaSec,
      startedAtMs: job.startedAtMs,
      finishedAtMs: job.finishedAtMs,
      durationMs: (job.finishedAtMs ?? now) - job.startedAtMs,
      error: job.error,
      bestResult: job.bestResult,
      bestCode: job.bestCode,
      topResults: sortedTop,
      selectedParamMeta: job.selectedParamMeta,
      totalStoredResults: job.allResults.length,
      workerThreadsUsed: job.workerThreadsUsed,
      detectedCpuCores: job.detectedCpuCores,
      executionMode: job.executionMode,
      telegramStatus: job.telegramStatus,
    };
  };

  const pruneExpiredJobs = () => {
    const now = Date.now();
    for (const [id, job] of jobs.entries()) {
      const done = job.status === 'completed' || job.status === 'cancelled' || job.status === 'failed';
      if (done && job.finishedAtMs && now - job.finishedAtMs > JOB_TTL_MS) {
        jobs.delete(id);
      }
    }
    if (jobs.size > MAX_STORED_JOBS) {
      const oldest = [...jobs.values()]
        .filter((j) => j.status !== 'running' && j.status !== 'fetching')
        .sort((a, b) => a.startedAtMs - b.startedAtMs);
      while (jobs.size > MAX_STORED_JOBS && oldest.length > 0) {
        const drop = oldest.shift();
        if (drop) jobs.delete(drop.jobId);
      }
    }
  };

  /**
   * GET /api/optimizer/hardware
   * Returns auto-detected server CPU cores, cgroup limits, RAM, and recommended parallel worker count.
   */
  app.get('/api/optimizer/hardware', async (req, res) => {
    const canOptimize = await deps.checkFeatureAccess(req, 'strategy_optimizer');
    if (!canOptimize) {
      res.status(403).json({ error: 'دسترسی به بهینه‌ساز استراتژی مجاز نیست.', code: 'PREMIUM_REQUIRED' });
      return;
    }
    res.json({ ok: true, hardware: detectServerOptimizerHardware() });
  });

  /**
   * GET /api/optimizer/latest
   * Reconnects the user to their running or latest completed/stopped background server job
   * even after closing & reopening the browser.
   */
  app.get('/api/optimizer/latest', async (req, res) => {
    const canOptimize = await deps.checkFeatureAccess(req, 'strategy_optimizer');
    if (!canOptimize) {
      res.status(403).json({ error: 'دسترسی به بهینه‌ساز استراتژی مجاز نیست.', code: 'PREMIUM_REQUIRED' });
      return;
    }

    const hardware = detectServerOptimizerHardware();
    const ownerKey = await deps.resolveOwnerKey(req);
    const latestId = latestJobIdByOwner.get(ownerKey);
    if (latestId) {
      const activeJob = jobs.get(latestId);
      if (activeJob && activeJob.ownerKey === ownerKey) {
        res.json({ ok: true, job: toPublicStatus(activeJob), hardware });
        return;
      }
    }

    const persisted = persistedByOwner.get(ownerKey) ?? null;
    res.json({ ok: true, job: persisted, hardware });
  });

  /**
   * POST /api/optimizer/start
   * Launches an asynchronous server-side unlimited/bounded non-repeating random optimization job.
   */
  app.post('/api/optimizer/start', async (req, res) => {
    const canOptimize = await deps.checkFeatureAccess(req, 'strategy_optimizer');
    if (!canOptimize) {
      res.status(403).json({
        error: 'بهینه‌ساز خودکار پارامترهای استراتژی مخصوص کاربران VIP است.',
        code: 'PREMIUM_REQUIRED',
      });
      return;
    }

    pruneExpiredJobs();
    const ownerKey = await deps.resolveOwnerKey(req);

    if (startingOwners.has(ownerKey)) {
      res.status(429).json({
        error: 'درخواست شروع بهینه‌سازی در حال پردازش است. لطفاً یک لحظه صبر کنید.',
      });
      return;
    }
    startingOwners.add(ownerKey);

    try {
    // Automatically stop any lingering/orphaned active job for this same owner+tab before starting a new run
    cancelAllActiveJobsForOwner(ownerKey);

    let globalActive = 0;
    for (const j of jobs.values()) {
      if (j.status === 'fetching' || j.status === 'running') {
        globalActive++;
      }
    }
    if (globalActive >= MAX_GLOBAL_RUNNING_JOBS) {
      res.status(429).json({
        error: 'سرور در حال اجرای حداکثر تعداد بهینه‌سازی همزمان است. لطفاً چند لحظه دیگر تلاش کنید.',
      });
      return;
    }

    const body = (req.body ?? {}) as {
      marketType?: string;
      symbol?: string;
      chainId?: string;
      pairAddress?: string;
      interval?: string;
      candleCount?: number;
      script?: string;
      strategyName?: string;
      settings?: Partial<BacktestSettings>;
      objective?: string;
      trials?: number;
      unlimited?: boolean;
      minTrades?: number;
      workerThreads?: number | 'auto';
      selectedParams?: OptimizerParamInput[];
      telegram?: {
        enabled?: boolean;
        botToken?: string;
        chatId?: string;
      };
    };

    const script = typeof body.script === 'string' ? body.script : '';
    if (!script.trim() || script.length > 65_536) {
      res.status(400).json({ error: 'کد پاین‌اسکریپت استراتژی نامعتبر یا بیش از حد طولانی است.' });
      return;
    }

    const interval =
      typeof body.interval === 'string' && deps.isValidInterval(body.interval)
        ? body.interval
        : '15m';

    const hasPremium = await deps.checkHasPremium(req);
    const requestedRawCandles = Math.max(100, Math.floor(Number(body.candleCount) || 2000));
    if (requestedRawCandles > FREE_MAX_OPTIMIZER_CANDLES && !hasPremium) {
      res.status(403).json({
        error: `تعداد کندل تست در پلن رایگان حداکثر ${FREE_MAX_OPTIMIZER_CANDLES.toLocaleString('en-US')} کندل است. برای تست تا ۳٬۰۰۰٬۰۰۰ کندل پلن VIP فعال کنید.`,
        code: 'PREMIUM_REQUIRED',
      });
      return;
    }
    const maxAllowedCandles = hasPremium ? VIP_MAX_OPTIMIZER_CANDLES : FREE_MAX_OPTIMIZER_CANDLES;
    const requestedCandles = Math.min(maxAllowedCandles, requestedRawCandles);

    const objective: OptimizerObjective = VALID_OBJECTIVES.has(body.objective as OptimizerObjective)
      ? (body.objective as OptimizerObjective)
      : 'netProfit';

    const unlimited = Boolean(body.unlimited);
    const rawRequestedTrials = Math.max(MIN_TRIALS, Math.floor(Number(body.trials) || 100));
    const minTrades = Math.min(500, Math.max(0, Math.floor(Number(body.minTrades) || 3)));

    const detected = extractPineParameters(script);
    const rawSelected = Array.isArray(body.selectedParams) ? body.selectedParams : [];
    if (rawSelected.length === 0) {
      res.status(400).json({
        error: 'حداقل یک پارامتر (از کد استراتژی یا مدیریت ریسک) را برای تغییر و بهینه‌سازی انتخاب کنید.',
      });
      return;
    }
    if (rawSelected.length > MAX_SELECTED_PARAMS) {
      res.status(400).json({
        error: `حداکثر ${MAX_SELECTED_PARAMS} پارامتر به‌صورت همزمان قابل انتخاب است.`,
      });
      return;
    }

    const detectedById = new Map<string, DetectedPineParam>(detected.map((p) => [p.id, p]));
    const matchedParams: Array<{
      isRisk: boolean;
      id: string;
      detected?: DetectedPineParam;
      spec: OptimizerParamInput;
    }> = [];
    const seenParamIds = new Set<string>();

    for (const item of rawSelected) {
      if (!item || typeof item.id !== 'string' || seenParamIds.has(item.id)) continue;

      if (item.id in RISK_PARAM_SPECS) {
        const meta = RISK_PARAM_SPECS[item.id];
        seenParamIds.add(item.id);
        matchedParams.push({
          isRisk: true,
          id: item.id,
          spec: {
            id: item.id,
            label: meta.label,
            varName: meta.varName,
            kind: meta.kind,
            min:
              meta.kind === 'bool'
                ? 0
                : Math.max(0, Number.isFinite(Number(item.min)) ? Number(item.min) : meta.min),
            max:
              meta.kind === 'bool'
                ? 1
                : Math.min(500, Number.isFinite(Number(item.max)) ? Number(item.max) : meta.max),
            step:
              meta.kind === 'bool'
                ? 1
                : Number.isFinite(Number(item.step)) && Number(item.step) > 0
                  ? Number(item.step)
                  : meta.step,
          },
        });
        continue;
      }

      const found = detectedById.get(item.id);
      if (!found) continue;
      seenParamIds.add(item.id);
      matchedParams.push({
        isRisk: false,
        id: found.id,
        detected: found,
        spec: {
          id: found.id,
          label: found.label,
          varName: found.varName,
          kind: found.kind,
          options: found.options,
          min: Number.isFinite(Number(item.min)) ? Number(item.min) : found.min,
          max: Number.isFinite(Number(item.max)) ? Number(item.max) : found.max,
          step: Number.isFinite(Number(item.step)) && Number(item.step) > 0 ? Number(item.step) : found.step,
        },
      });
    }

    if (matchedParams.length === 0) {
      res.status(400).json({
        error: 'پارامترهای انتخاب‌شده معتبر نیستند یا با کد فعلی مطابقت ندارند.',
      });
      return;
    }

    const domains = matchedParams.map((m) => buildDiscreteDomain(m.spec));
    const sampler = createUniqueCombinationSampler(domains);
    if (sampler.spaceSizeNum === 0) {
      res.status(400).json({
        error: 'بازه انتخابی برای پارامترها نامعتبر است و هیچ ترکیب یکتایی ساخته نشد.',
      });
      return;
    }

    const totalPlannedTrials = unlimited
      ? sampler.spaceSizeNum
      : Math.min(rawRequestedTrials, sampler.spaceSizeNum);

    const baseSettings = deps.sanitizeSettings(body.settings);
    const fixedParamMeta: Array<{ label: string; value: number | boolean | string }> = detected
      .filter((d) => !seenParamIds.has(d.id))
      .map((d) => ({ label: d.label, value: d.value }));

    if (!seenParamIds.has('risk:stopLossPct')) {
      fixedParamMeta.push({
        label: 'استاپ ثابت (%) [قفل‌شده]',
        value: baseSettings.stopLossEnabled && baseSettings.stopLossPct > 0 ? baseSettings.stopLossPct : 'غیرفعال',
      });
    }
    if (!seenParamIds.has('risk:takeProfitPct')) {
      fixedParamMeta.push({
        label: 'حد سود ثابت (%) [قفل‌شده]',
        value: baseSettings.takeProfitEnabled && baseSettings.takeProfitPct > 0 ? baseSettings.takeProfitPct : 'غیرفعال',
      });
    }
    if (!seenParamIds.has('risk:trailingStopPct')) {
      fixedParamMeta.push({
        label: 'استاپ متحرک (%) [قفل‌شده]',
        value:
          baseSettings.trailingStopEnabled && (baseSettings.trailingStopPct ?? 0) > 0
            ? Number(baseSettings.trailingStopPct)
            : 'غیرفعال',
      });
    }
    if (!seenParamIds.has('risk:reverseSignals')) {
      fixedParamMeta.push({
        label: 'برعکس کردن معاملات [قفل‌شده]',
        value: baseSettings.reverseSignals ? 'فعال' : 'غیرفعال',
      });
    }

    const telegramConfig: TelegramJobConfig = {
      enabled: Boolean(body.telegram?.enabled),
      botToken: typeof body.telegram?.botToken === 'string' ? body.telegram.botToken.trim() : '',
      chatId: typeof body.telegram?.chatId === 'string' ? body.telegram.chatId.trim() : '',
    };

    const marketInput: OptimizerMarketInput = {
      marketType:
        body.marketType === 'dex'
          ? 'dex'
          : body.marketType === 'forex'
            ? 'forex'
            : body.marketType === 'mexc_futures'
              ? 'mexc_futures'
              : body.marketType === 'tabdeal_futures'
                ? 'tabdeal_futures'
                : body.marketType === 'hyperliquid_futures'
                  ? 'hyperliquid_futures'
                  : 'cex',
      symbol: typeof body.symbol === 'string' ? body.symbol : undefined,
      chainId: typeof body.chainId === 'string' ? body.chainId : undefined,
      pairAddress: typeof body.pairAddress === 'string' ? body.pairAddress : undefined,
    };

    const strategyName =
      typeof body.strategyName === 'string' && body.strategyName.trim()
        ? body.strategyName.trim().slice(0, 80)
        : 'استراتژی پاین‌اسکریپت';

    const jobId = crypto.randomUUID();
    const job: InternalOptimizerJob = {
      jobId,
      ownerKey,
      strategyName,
      status: 'fetching',
      cancelled: false,
      symbol: (marketInput.symbol || 'MARKET').toUpperCase(),
      interval,
      candleCount: 0,
      requestedCandles,
      objective,
      minTrades,
      unlimited,
      totalPlannedTrials,
      completedTrials: 0,
      uniqueSpaceSize: sampler.spaceSizeNum,
      startedAtMs: Date.now(),
      runStartedAtMs: null,
      finishedAtMs: null,
      error: null,
      selectedParamMeta: matchedParams.map((m) => ({
        id: m.id,
        label: m.spec.label,
        varName: m.spec.varName,
        kind: m.spec.kind,
      })),
      fixedParamMeta,
      allResults: [],
      bestResult: null,
      bestCode: null,
      workerThreadsUsed: 1,
      detectedCpuCores: detectServerOptimizerHardware().effectiveCores,
      executionMode: 'single_core',
      telegramStatus: {
        enabled: telegramConfig.enabled,
        sent: false,
      },
    };

    const requestedWorkerSetting: number | 'auto' =
      body.workerThreads === 'auto' || body.workerThreads === undefined || body.workerThreads === null
        ? 'auto'
        : Number.isFinite(Number(body.workerThreads)) && Number(body.workerThreads) >= 1
          ? Math.floor(Number(body.workerThreads))
          : 'auto';

    // Re-ensure no active sibling job exists for this owner after async checks
    cancelAllActiveJobsForOwner(ownerKey);
    jobs.set(jobId, job);
    latestJobIdByOwner.set(ownerKey, jobId);
    const initialPublic = toPublicStatus(job);
    schedulePersistOwnerSnapshot(ownerKey, initialPublic);
    res.json({ ok: true, job: initialPublic });

    // Background async optimization loop on the server (auto-scaled multi-core worker_threads + graceful single-core fallback)
    void (async () => {
      try {
        const loaded = await deps.loadCandles(marketInput, interval, requestedCandles, hasPremium);
        if (job.cancelled) {
          job.status = 'cancelled';
          job.finishedAtMs = Date.now();
          return;
        }
        job.symbol = loaded.symbol;
        job.candleCount = loaded.candleCount;
        if (loaded.candleCount < 30 || (!loaded.buffer && !loaded.columns)) {
          job.status = 'failed';
          job.error = 'تعداد کندل کافی برای اجرای بهینه‌سازی روی سرور یافت نشد.';
          job.finishedAtMs = Date.now();
          return;
        }

        const recordTrialOutcome = (
          trialResult: OptimizerTrialResult,
          patchedCode?: string
        ) => {
          job.allResults.push(trialResult);
          if (job.allResults.length > MAX_STORED_EXCEL_RESULTS) {
            job.allResults.sort(compareTrials);
            job.allResults.length = COMPACT_EXCEL_TARGET;
          }
          if (!job.bestResult || compareTrials(trialResult, job.bestResult) < 0) {
            job.bestResult = trialResult;
            if (patchedCode) {
              job.bestCode = patchedCode;
            } else {
              // Reconstruct code cleanly if worker didn't send it
              const pineUpdates: Array<{ param: DetectedPineParam; value: number | boolean | string }> = [];
              for (const mp of matchedParams) {
                if (!mp.isRisk && mp.detected && mp.id in trialResult.params) {
                  pineUpdates.push({ param: mp.detected, value: trialResult.params[mp.id] });
                }
              }
              job.bestCode =
                pineUpdates.length > 0 ? applyPineParametersInCode(script, pineUpdates) : script;
            }
            schedulePersistOwnerSnapshot(ownerKey, toPublicStatus(job));
          }
        };

        const hw = detectServerOptimizerHardware();
        job.detectedCpuCores = hw.effectiveCores;
        let activeRunningCount = 0;
        for (const j of jobs.values()) {
          if (j.status === 'running' || j.status === 'fetching') activeRunningCount++;
        }
        const plannedWorkers = resolveJobWorkerCount({
          hardware: hw,
          totalPlannedTrials,
          candleCount: loaded.candleCount,
          activeRunningJobs: activeRunningCount,
          requestedWorkers: requestedWorkerSetting,
        });

        job.status = 'running';
        job.runStartedAtMs = Date.now();

        let ranParallel = false;

        if (plannedWorkers > 1) {
          const packed = packCandlesIntoSharedArrayBuffer(loaded);
          if (packed) {
            const workerMatchedParams: WorkerMatchedParam[] = matchedParams.map((m) => ({
              id: m.id,
              isRisk: m.isRisk,
              detected: m.detected,
            }));
            const pineLibraries = getRuntimePineLibrarySnapshots();
            const batchSize =
              loaded.candleCount >= 100_000 ? 1 : loaded.candleCount >= 20_000 ? 2 : 4;
            const workerUrl = new URL('./optimizerWorker.ts', import.meta.url);

            ranParallel = await new Promise<boolean>((resolve) => {
              const workers: Worker[] = [];
              let settled = false;
              let readyCount = 0;
              let aliveWorkers = 0;
              let dispatchedCount = 0;
              const busyWorkerIds = new Set<number>();
              let startupTimer: NodeJS.Timeout | null = null;

              const cleanupAndResolve = (didRunParallel: boolean) => {
                if (settled) return;
                settled = true;
                if (startupTimer) {
                  clearTimeout(startupTimer);
                  startupTimer = null;
                }
                job.abortWorkers = undefined;
                for (const w of workers) {
                  try {
                    w.removeAllListeners();
                    void w.terminate();
                  } catch {
                    // ignore terminate errors
                  }
                }
                resolve(didRunParallel);
              };

              job.abortWorkers = () => {
                cleanupAndResolve(readyCount > 0);
              };

              const feedWorker = (w: Worker, wId: number) => {
                if (settled || job.cancelled) return;
                if (dispatchedCount >= totalPlannedTrials) {
                  try {
                    w.postMessage({ type: 'stop' });
                  } catch {
                    // ignore
                  }
                  if (busyWorkerIds.size === 0) {
                    cleanupAndResolve(true);
                  }
                  return;
                }

                const items: OptimizerWorkerBatchItem[] = [];
                while (items.length < batchSize && dispatchedCount < totalPlannedTrials) {
                  const combo = sampler.nextCombo();
                  if (!combo) {
                    dispatchedCount = totalPlannedTrials;
                    break;
                  }
                  dispatchedCount++;
                  items.push({ trialIndex: dispatchedCount, combo });
                }

                if (items.length === 0) {
                  try {
                    w.postMessage({ type: 'stop' });
                  } catch {
                    // ignore
                  }
                  if (busyWorkerIds.size === 0) {
                    cleanupAndResolve(true);
                  }
                  return;
                }

                busyWorkerIds.add(wId);
                try {
                  w.postMessage({ type: 'batch', items });
                } catch {
                  busyWorkerIds.delete(wId);
                }
              };

              startupTimer = setTimeout(() => {
                if (!settled && readyCount === 0) {
                  cleanupAndResolve(false);
                }
              }, 4500);

              for (let wIdx = 0; wIdx < plannedWorkers; wIdx++) {
                const initData: OptimizerWorkerInitData = {
                  workerId: wIdx,
                  candleSab: packed.sab,
                  candleCount: packed.candleCount,
                  script,
                  baseSettings,
                  matchedParams: workerMatchedParams,
                  objective,
                  minTrades,
                  pineLibraries,
                };
                try {
                  const w = new Worker(workerUrl, { workerData: initData });
                  workers.push(w);
                  aliveWorkers++;

                  w.on('message', (msg: OptimizerWorkerOutgoingMsg) => {
                    if (settled) return;
                    if (msg?.type === 'ready') {
                      readyCount++;
                      job.workerThreadsUsed = readyCount;
                      job.executionMode = readyCount > 1 ? 'multi_core' : 'single_core';
                      if (readyCount === 1 && startupTimer) {
                        clearTimeout(startupTimer);
                        startupTimer = null;
                      }
                      feedWorker(w, wIdx);
                      return;
                    }
                    if (msg?.type === 'batch_done' && Array.isArray(msg.outcomes)) {
                      busyWorkerIds.delete(wIdx);
                      if (job.cancelled) {
                        cleanupAndResolve(true);
                        return;
                      }
                      for (const outcome of msg.outcomes) {
                        if (outcome.result) {
                          recordTrialOutcome(outcome.result, outcome.patchedCode);
                        }
                        job.completedTrials++;
                      }
                      if (dispatchedCount >= totalPlannedTrials && busyWorkerIds.size === 0) {
                        cleanupAndResolve(true);
                      } else {
                        feedWorker(w, wIdx);
                      }
                    }
                  });

                  const handleWorkerDown = () => {
                    busyWorkerIds.delete(wIdx);
                    aliveWorkers = Math.max(0, aliveWorkers - 1);
                    if (!settled && (aliveWorkers === 0 || (dispatchedCount >= totalPlannedTrials && busyWorkerIds.size === 0))) {
                      cleanupAndResolve(readyCount > 0 && job.completedTrials > 0);
                    }
                  };

                  w.on('error', handleWorkerDown);
                  w.on('exit', handleWorkerDown);
                } catch {
                  // Worker constructor failed in this runtime; continue / fallback
                }
              }

              if (workers.length === 0) {
                cleanupAndResolve(false);
              }
            });
          }
        }

        // Single-core inline execution (used when server has 1 core, tiny jobs, or fallback if worker threads unavailable)
        if (!ranParallel && !job.cancelled) {
          job.workerThreadsUsed = 1;
          job.executionMode = 'single_core';

          for (let idx = job.completedTrials; idx < totalPlannedTrials; idx++) {
            if (job.cancelled) {
              job.status = 'cancelled';
              job.finishedAtMs = Date.now();
              return;
            }

            const combo = sampler.nextCombo();
            if (!combo) break;

            const pineUpdates: Array<{ param: DetectedPineParam; value: number | boolean | string }> = [];
            // Unselected stop/risk settings stay strictly locked to baseSettings (last saved settings)
            const trialSettings: BacktestSettings = { ...baseSettings };

            for (let pIdx = 0; pIdx < matchedParams.length; pIdx++) {
              const m = matchedParams[pIdx];
              if (m.isRisk) {
                applyRiskOverrideToSettings(trialSettings, m.id, combo[pIdx]);
              } else if (m.detected) {
                pineUpdates.push({ param: m.detected, value: combo[pIdx] });
              }
            }

            const patchedCode =
              pineUpdates.length > 0 ? applyPineParametersInCode(script, pineUpdates) : script;

            const bt = loaded.columns
              ? runPineBacktestFromColumns(patchedCode, loaded.columns, trialSettings, {
                  includePlots: false,
                  includeMarkers: false,
                  maxTrades: 0,
                })
              : runPineBacktestFromBuffer(patchedCode, loaded.buffer!, trialSettings, {
                  includePlots: false,
                  includeMarkers: false,
                  maxTrades: 0,
                });

            if (!bt.error) {
              const m = bt.metrics;
              const paramMap: Record<string, number | boolean | string> = {};
              for (let pIdx = 0; pIdx < matchedParams.length; pIdx++) {
                paramMap[matchedParams[pIdx].id] = combo[pIdx];
              }
              const recoveryFactor =
                m.maxDrawdown > 0
                  ? roundDecimal(m.netProfit / m.maxDrawdown, 4)
                  : m.netProfit > 0
                    ? roundDecimal(m.netProfit / Math.max(1, trialSettings.initialCapital * 0.01), 4)
                    : 0;

              const baseTrial: Omit<OptimizerTrialResult, 'score'> = {
                trialIndex: idx + 1,
                params: paramMap,
                netProfit: roundDecimal(m.netProfit, 2),
                netProfitPct: roundDecimal(m.netProfitPct, 2),
                maxDrawdown: roundDecimal(m.maxDrawdown, 2),
                maxDrawdownPct: roundDecimal(m.maxDrawdownPct, 2),
                winRate: roundDecimal(m.winRate, 2),
                profitFactor: Number.isFinite(m.profitFactor) ? roundDecimal(m.profitFactor, 3) : 999,
                payoffRatio: Number.isFinite(m.payoffRatio) ? roundDecimal(m.payoffRatio, 3) : 0,
                recoveryFactor,
                totalTrades: m.totalTrades,
                winningTrades: m.winningTrades,
                losingTrades: m.losingTrades,
                grossProfit: roundDecimal(m.grossProfit, 2),
                grossLoss: roundDecimal(m.grossLoss, 2),
              };
              const trialResult: OptimizerTrialResult = {
                ...baseTrial,
                score: computeTrialScore(baseTrial, objective, minTrades),
              };

              recordTrialOutcome(trialResult, patchedCode);
            }

            job.completedTrials = idx + 1;

            // Yield frequently so server stays responsive for live charts, WS, and HTTP requests
            const yieldEvery = job.candleCount > 100_000 ? 1 : 2;
            if ((idx + 1) % yieldEvery === 0) {
              await new Promise<void>((resolve) => setImmediate(resolve));
            }
          }
        }

        if (job.cancelled) {
          job.status = 'cancelled';
        } else if (job.allResults.length === 0) {
          job.status = 'failed';
          job.error = 'هیچ‌یک از تست‌ها بدون خطا اجرا نشد. لطفاً صحت کد استراتژی را بررسی کنید.';
        } else {
          job.status = 'completed';
        }
        job.finishedAtMs = job.finishedAtMs ?? Date.now();
      } catch (err) {
        if (job.cancelled) {
          job.status = 'cancelled';
        } else {
          job.status = 'failed';
          job.error = err instanceof Error ? err.message : 'خطا در اجرای بهینه‌ساز استراتژی روی سرور.';
        }
        job.finishedAtMs = job.finishedAtMs ?? Date.now();
      } finally {
        if (
          telegramConfig.enabled &&
          (job.status === 'completed' || job.status === 'cancelled' || job.status === 'failed')
        ) {
          const tgRes = await sendOptimizerTelegramReport(telegramConfig, job);
          job.telegramStatus = {
            enabled: true,
            sent: true,
            ok: tgRes.ok,
            error: tgRes.error,
          };
        }
        schedulePersistOwnerSnapshot(ownerKey, toPublicStatus(job));
      }
    })();
    } finally {
      startingOwners.delete(ownerKey);
    }
  });

  /**
   * GET /api/optimizer/status/:jobId
   */
  app.get('/api/optimizer/status/:jobId', async (req, res) => {
    const canOptimize = await deps.checkFeatureAccess(req, 'strategy_optimizer');
    if (!canOptimize) {
      res.status(403).json({ error: 'دسترسی به بهینه‌ساز استراتژی مجاز نیست.', code: 'PREMIUM_REQUIRED' });
      return;
    }

    const jobId = String(req.params.jobId || '');
    if (!JOB_ID_RE.test(jobId)) {
      res.status(400).json({ error: 'شناسه عملیات نامعتبر است.' });
      return;
    }

    const ownerKey = await deps.resolveOwnerKey(req);
    const job = jobs.get(jobId);
    if (!job) {
      const persisted = persistedByOwner.get(ownerKey);
      if (persisted && persisted.jobId === jobId) {
        res.json({ ok: true, job: persisted });
        return;
      }
      res.status(404).json({ error: 'عملیات بهینه‌سازی یافت نشد یا منقضی شده است.' });
      return;
    }

    if (job.ownerKey !== ownerKey) {
      res.status(403).json({ error: 'دسترسی به این عملیات مجاز نیست.' });
      return;
    }

    res.json({ ok: true, job: toPublicStatus(job) });
  });

  /**
   * POST /api/optimizer/cancel/:jobId
   */
  app.post('/api/optimizer/cancel/:jobId', async (req, res) => {
    const canOptimize = await deps.checkFeatureAccess(req, 'strategy_optimizer');
    if (!canOptimize) {
      res.status(403).json({ error: 'دسترسی به بهینه‌ساز استراتژی مجاز نیست.', code: 'PREMIUM_REQUIRED' });
      return;
    }

    const jobId = String(req.params.jobId || '');
    if (!JOB_ID_RE.test(jobId)) {
      res.status(400).json({ error: 'شناسه عملیات نامعتبر است.' });
      return;
    }

    const ownerKey = await deps.resolveOwnerKey(req);
    // Cancel any active jobs belonging to this owner+tab so no ghost job can linger
    cancelAllActiveJobsForOwner(ownerKey);

    const job = jobs.get(jobId);
    if (!job) {
      const persisted = persistedByOwner.get(ownerKey);
      if (persisted && persisted.jobId === jobId) {
        const updatedPersisted: OptimizerJobStatus = {
          ...persisted,
          status: persisted.status === 'fetching' || persisted.status === 'running' ? 'cancelled' : persisted.status,
          finishedAtMs: persisted.finishedAtMs ?? Date.now(),
        };
        schedulePersistOwnerSnapshot(ownerKey, updatedPersisted);
        res.json({ ok: true, job: updatedPersisted });
        return;
      }
      res.status(404).json({ error: 'عملیات یافت نشد.' });
      return;
    }

    if (job.ownerKey !== ownerKey) {
      res.status(403).json({ error: 'دسترسی به این عملیات مجاز نیست.' });
      return;
    }

    job.cancelled = true;
    try {
      job.abortWorkers?.();
    } catch {
      // ignore
    }
    if (job.status === 'fetching' || job.status === 'running') {
      job.status = 'cancelled';
      job.finishedAtMs = Date.now();
    }
    const pub = toPublicStatus(job);
    schedulePersistOwnerSnapshot(ownerKey, pub);
    res.json({ ok: true, job: pub });
  });

  /**
   * GET /api/optimizer/export/:jobId
   */
  app.get('/api/optimizer/export/:jobId', async (req, res) => {
    const canOptimize = await deps.checkFeatureAccess(req, 'strategy_optimizer');
    if (!canOptimize) {
      res.status(403).json({ error: 'دسترسی به خروجی اکسل مجاز نیست.', code: 'PREMIUM_REQUIRED' });
      return;
    }

    const jobId = String(req.params.jobId || '');
    if (!JOB_ID_RE.test(jobId)) {
      res.status(400).json({ error: 'شناسه عملیات نامعتبر است.' });
      return;
    }

    const job = jobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'عملیات یافت نشد یا منقضی شده است.' });
      return;
    }

    const ownerKey = await deps.resolveOwnerKey(req);
    if (job.ownerKey !== ownerKey) {
      res.status(403).json({ error: 'دسترسی به این خروجی مجاز نیست.' });
      return;
    }

    if (job.allResults.length === 0) {
      res.status(400).json({ error: 'هنوز هیچ نتیجه‌ای برای خروجی اکسل ثبت نشده است.' });
      return;
    }

    const sortedAll = [...job.allResults].sort(compareTrials);

    const headers = [
      'رتبه',
      'شماره تست',
      'سود و زیان ($)',
      'درصد سود (%)',
      'حداکثر دراوداون ($)',
      'حداکثر دراوداون (%)',
      'وین‌ریت (%)',
      'ضریب سود (Profit Factor)',
      'نسبت سود به زیان (R/R)',
      'نسبت سود به دراوداون',
      'تعداد کل معاملات',
      'معاملات سودده',
      'معاملات ضررده',
      'سود ناخالص ($)',
      'زیان ناخالص ($)',
      ...job.selectedParamMeta.map((p) => (p.id.startsWith('risk:') ? p.label : `پارامتر: ${p.label}`)),
    ];

    const rows: XlsxCell[][] = sortedAll.map((r, rankIdx) => [
      { value: rankIdx + 1, style: 'integer' },
      { value: r.trialIndex, style: 'integer' },
      { value: r.netProfit, style: 'decimal' },
      { value: r.netProfitPct, style: 'percent' },
      { value: r.maxDrawdown, style: 'decimal' },
      { value: r.maxDrawdownPct, style: 'percent' },
      { value: r.winRate, style: 'percent' },
      { value: r.profitFactor, style: 'ratio' },
      { value: r.payoffRatio, style: 'ratio' },
      { value: r.recoveryFactor, style: 'ratio' },
      { value: r.totalTrades, style: 'integer' },
      { value: r.winningTrades, style: 'integer' },
      { value: r.losingTrades, style: 'integer' },
      { value: r.grossProfit, style: 'decimal' },
      { value: r.grossLoss, style: 'decimal' },
      ...job.selectedParamMeta.map((p): XlsxCell => {
        const v = r.params[p.id];
        if (typeof v === 'boolean') return { value: v ? 'فعال' : 'غیرفعال', style: 'default' };
        return { value: Number(v), style: p.kind === 'int' ? 'integer' : 'decimal' };
      }),
    ]);

    const summaryRows: Array<Array<XlsxCell | string | number>> = [
      ['استراتژی', job.strategyName],
      ['نماد / جفت‌ارز', job.symbol],
      ['تایم‌فریم', job.interval],
      ['تعداد کندل تست‌شده', { value: job.candleCount, style: 'integer' }],
      ['هدف بهینه‌سازی', objectiveLabelFa(job.objective)],
      ['حداقل معاملات معتبر', { value: job.minTrades, style: 'integer' }],
      ['تعداد کل تست‌های انجام‌شده', { value: job.completedTrials, style: 'integer' }],
      ['تعداد ردیف‌های ذخیره در اکسل', { value: sortedAll.length, style: 'integer' }],
      ['فضای کل ترکیبات یکتا', { value: job.uniqueSpaceSize, style: 'integer' }],
      [
        'مدت اجرا (ثانیه)',
        { value: roundDecimal(((job.finishedAtMs ?? Date.now()) - job.startedAtMs) / 1000, 2), style: 'decimal' },
      ],
      ['تاریخ خروجی', new Date().toISOString()],
    ];

    if (job.fixedParamMeta.length > 0) {
      summaryRows.push(['--- پارامترهای قفل‌شده (ثابت) ---', '']);
      for (const fp of job.fixedParamMeta) {
        summaryRows.push([
          fp.label,
          typeof fp.value === 'boolean' ? (fp.value ? 'فعال' : 'غیرفعال') : fp.value,
        ]);
      }
    }

    const xlsxBuffer = buildXlsxWorkbook([
      {
        name: 'نتایج بهینه‌سازی',
        headers,
        rows,
        autoFilter: true,
        rightToLeft: true,
      },
      {
        name: 'خلاصه تنظیمات',
        headers: ['مشخصه', 'مقدار'],
        rows: summaryRows,
        columnWidths: [34, 34],
        autoFilter: false,
        rightToLeft: true,
      },
    ]);

    const safeSym = job.symbol.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || 'strategy';
    const safeTf = job.interval.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6) || '15m';
    const filename = `ethlab-optimizer-${safeSym}-${safeTf}-${Date.now()}.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(xlsxBuffer);
  });
}
