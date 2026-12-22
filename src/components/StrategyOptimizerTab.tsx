import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowUpDown,
  Check,
  Clock,
  Cpu,
  Crown,
  Download,
  Gauge,
  Infinity as InfinityIcon,
  Lock,
  Play,
  RefreshCw,
  Send,
  Server,
  Shield,
  Sparkles,
  Square,
  Trophy,
} from 'lucide-react';
import type { BacktestSettings, MarketPair, Timeframe } from '../types/market';
import type {
  OptimizerJobStatus,
  OptimizerObjective,
  OptimizerParamInput,
  OptimizerServerHardwareInfo,
  OptimizerTrialResult,
} from '../types/access';
import type { AlertChannelsConfig } from '../lib/priceAlerts';
import {
  applyPineParametersInCode,
  type DetectedPineParam,
  type PineParamKind,
  type PineParamValue,
} from '../lib/pineParams';
import {
  apiCancelOptimizer,
  apiDownloadOptimizerExcel,
  apiGetLatestOptimizerJob,
  apiGetOptimizerHardware,
  apiGetOptimizerStatus,
  apiStartStrategyOptimizer,
} from '../lib/accessApi';

const FREE_MAX_CANDLES = 5_000;
const VIP_MAX_CANDLES = 3_000_000;
const MAX_DOMAIN_PER_PARAM = 5_000;
const AUTO_APPLIED_STORAGE_KEY = 'ethlab_optimizer_auto_applied_v1';
const OPTIMIZER_DEFAULTS_STORAGE_KEY = 'ethlab_optimizer_defaults_v1';

const OPTIMIZER_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];
const CANDLE_PRESETS: Array<{ value: number; label: string; vipOnly?: boolean }> = [
  { value: 500, label: '500' },
  { value: 1000, label: '1K' },
  { value: 2000, label: '2K' },
  { value: 5000, label: '5K' },
  { value: 25000, label: '25K', vipOnly: true },
  { value: 100000, label: '100K', vipOnly: true },
  { value: 500000, label: '500K', vipOnly: true },
  { value: 1000000, label: '1M', vipOnly: true },
  { value: 3000000, label: '3M', vipOnly: true },
];
const TRIAL_PRESETS = [100, 500, 2000, 10000];

const OBJECTIVES: Array<{ id: OptimizerObjective; label: string; hint: string }> = [
  { id: 'netProfit', label: 'بیشترین سود خالص ($)', hint: 'بالاترین سود دلاری کل' },
  { id: 'winRate', label: 'بیشترین وین‌ریت (%)', hint: 'بالاترین درصد معاملات برد' },
  { id: 'profitFactor', label: 'بیشترین ضریب سود (PF)', hint: 'سود ناخالص ÷ زیان ناخالص' },
  { id: 'payoffRatio', label: 'بیشترین نسبت سود به زیان', hint: 'میانگین سود ÷ میانگین زیان' },
  { id: 'recoveryFactor', label: 'بهترین سود نسبت به دراوداون', hint: 'سود خالص ÷ حداکثر دراوداون' },
];

type ResultSortKey = 'score' | 'netProfit' | 'winRate' | 'profitFactor' | 'payoffRatio' | 'maxDrawdownPct';

interface ParamConfigRow {
  enabled: boolean;
  min: number;
  max: number;
  step: number;
}

interface RiskOptionDef {
  id: string;
  label: string;
  varName: string;
  kind: 'float' | 'bool';
  defaultMin: number;
  defaultMax: number;
  defaultStep: number;
  formatCurrent: (s: BacktestSettings) => string;
}

const RISK_OPTIMIZER_OPTIONS: RiskOptionDef[] = [
  {
    id: 'risk:stopLossPct',
    label: 'استاپ ثابت (%)',
    varName: 'stopLossPct',
    kind: 'float',
    defaultMin: 0.5,
    defaultMax: 10,
    defaultStep: 0.5,
    formatCurrent: (s) => (s.stopLossEnabled && s.stopLossPct > 0 ? `${s.stopLossPct}%` : 'غیرفعال'),
  },
  {
    id: 'risk:takeProfitPct',
    label: 'حد سود ثابت (%)',
    varName: 'takeProfitPct',
    kind: 'float',
    defaultMin: 1,
    defaultMax: 20,
    defaultStep: 0.5,
    formatCurrent: (s) => (s.takeProfitEnabled && s.takeProfitPct > 0 ? `${s.takeProfitPct}%` : 'غیرفعال'),
  },
  {
    id: 'risk:trailingStopPct',
    label: 'استاپ متحرک (%)',
    varName: 'trailingStopPct',
    kind: 'float',
    defaultMin: 0.5,
    defaultMax: 8,
    defaultStep: 0.5,
    formatCurrent: (s) =>
      s.trailingStopEnabled && (s.trailingStopPct ?? 0) > 0 ? `${s.trailingStopPct}%` : 'غیرفعال',
  },
  {
    id: 'risk:trailingActivationPct',
    label: 'فعال‌سازی استاپ متحرک (%)',
    varName: 'trailingActivationPct',
    kind: 'float',
    defaultMin: 0,
    defaultMax: 5,
    defaultStep: 0.5,
    formatCurrent: (s) => `${s.trailingActivationPct ?? 0}%`,
  },
  {
    id: 'risk:reverseSignals',
    label: 'برعکس کردن معاملات (Long ↔ Short)',
    varName: 'reverseSignals',
    kind: 'bool',
    defaultMin: 0,
    defaultMax: 1,
    defaultStep: 1,
    formatCurrent: (s) => (s.reverseSignals ? 'معکوس' : 'عادی'),
  },
];

function roundDecimal(v: number, digits = 4): number {
  if (!Number.isFinite(v)) return 0;
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
}

/**
 * Mirrors the server's buildDiscreteDomain count exactly so the live combination
 * badge beside/on the Start button matches what the server will actually test.
 */
function countDiscreteDomain(
  kind: PineParamKind,
  minRaw: number,
  maxRaw: number,
  stepRaw: number,
  options?: string[]
): number {
  if (kind === 'bool') return 2;
  if (Array.isArray(options) && options.length > 0) return options.length;
  if (kind === 'string' || kind === 'source' || kind === 'color') return 0;
  const minVal = Number(minRaw);
  const maxVal = Number(maxRaw);
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) return 0;
  const lo = Math.min(minVal, maxVal);
  const hi = Math.max(minVal, maxVal);
  let step = Math.abs(Number(stepRaw));
  if (!Number.isFinite(step) || step <= 0) {
    step = kind === 'int' ? 1 : 0.1;
  }
  if (kind === 'int') {
    step = Math.max(1, Math.round(step));
  }

  const span = hi - lo;
  const rawCount = Math.floor(span / step) + 1;
  if (rawCount > MAX_DOMAIN_PER_PARAM) {
    step = span / (MAX_DOMAIN_PER_PARAM - 1);
    if (kind === 'int') {
      step = Math.max(1, Math.ceil(step));
    }
  }

  const seen = new Set<string>();
  for (let i = 0; i < MAX_DOMAIN_PER_PARAM; i++) {
    const raw = lo + i * step;
    if (raw > hi + 1e-9) break;
    const val = kind === 'int' ? Math.round(raw) : roundDecimal(raw, 4);
    if (val > hi + 1e-9) break;
    seen.add(String(val));
  }
  const hiClean = kind === 'int' ? Math.round(hi) : roundDecimal(hi, 4);
  if (!seen.has(String(hiClean)) && seen.size < MAX_DOMAIN_PER_PARAM) {
    seen.add(String(hiClean));
  }
  return seen.size;
}

function formatBigCount(n: bigint): string {
  if (n <= 0n) return '0';
  if (n > 999_999_999_999n) return '> ۱ تریلیون';
  if (n > 999_999_999n) {
    const billions = Number(n / 1_000_000n) / 1000;
    return `${billions.toLocaleString('en-US', { maximumFractionDigits: 2 })} میلیارد`;
  }
  return Number(n).toLocaleString('en-US');
}

function formatPersianEta(etaSec: number | null | undefined): string {
  if (etaSec === null || etaSec === undefined || !Number.isFinite(etaSec)) {
    return 'در حال محاسبه...';
  }
  if (etaSec <= 0) return 'کمتر از ۱ ثانیه';
  if (etaSec < 60) return `${Math.ceil(etaSec)} ثانیه`;
  const totalMin = Math.floor(etaSec / 60);
  const remSec = Math.floor(etaSec % 60);
  if (totalMin < 60) {
    return remSec > 0 ? `${totalMin} دقیقه و ${remSec} ثانیه` : `${totalMin} دقیقه`;
  }
  const hours = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  if (hours < 24) {
    return remMin > 0 ? `${hours} ساعت و ${remMin} دقیقه` : `${hours} ساعت`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days} روز و ${remHours} ساعت` : `${days} روز`;
}

function buildAutoAppliedKey(tabScopeId?: string): string {
  if (!tabScopeId || tabScopeId === 'legacy') return AUTO_APPLIED_STORAGE_KEY;
  return `${AUTO_APPLIED_STORAGE_KEY}_${tabScopeId.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 64)}`;
}

function readLastAutoAppliedKey(tabScopeId?: string): string | null {
  try {
    return window.localStorage.getItem(buildAutoAppliedKey(tabScopeId));
  } catch {
    return null;
  }
}

function writeLastAutoAppliedKey(key: string, tabScopeId?: string): void {
  try {
    window.localStorage.setItem(buildAutoAppliedKey(tabScopeId), key);
  } catch {
    // ignore storage quota errors
  }
}

interface SavedOptimizerDefaults {
  objective?: OptimizerObjective;
  candleCount?: number;
  unlimitedTrials?: boolean;
  trials?: number;
  minTrades?: number;
  riskConfigs?: Record<string, ParamConfigRow>;
  pineParams?: Record<string, ParamConfigRow>;
}

const VALID_OBJECTIVES = new Set<OptimizerObjective>([
  'netProfit',
  'winRate',
  'profitFactor',
  'payoffRatio',
  'recoveryFactor',
]);

function isValidParamRow(raw: unknown): raw is ParamConfigRow {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Record<string, unknown>;
  return (
    typeof r.enabled === 'boolean' &&
    typeof r.min === 'number' &&
    Number.isFinite(r.min) &&
    typeof r.max === 'number' &&
    Number.isFinite(r.max) &&
    typeof r.step === 'number' &&
    Number.isFinite(r.step)
  );
}

function buildOptimizerDefaultsKey(tabScopeId?: string): string {
  if (!tabScopeId || tabScopeId === 'legacy') return OPTIMIZER_DEFAULTS_STORAGE_KEY;
  return `${OPTIMIZER_DEFAULTS_STORAGE_KEY}_${tabScopeId.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 64)}`;
}

function buildStableParamKey(p: Pick<DetectedPineParam, 'source' | 'varName' | 'label'>): string {
  return `${p.source}:${p.varName}:${p.label}`;
}

function buildStrategyParamKey(
  strategyName: string,
  p: Pick<DetectedPineParam, 'source' | 'varName' | 'label'>
): string {
  return `${strategyName.trim().toLowerCase()}::${buildStableParamKey(p)}`;
}

function readSavedOptimizerDefaults(storageKey: string): SavedOptimizerDefaults {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as SavedOptimizerDefaults;
  } catch {
    return {};
  }
}

function writeSavedOptimizerDefaults(storageKey: string, next: SavedOptimizerDefaults): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

function resolveSavedParamRow(
  p: DetectedPineParam,
  strategyName: string,
  scopedSaved: SavedOptimizerDefaults,
  globalSaved: SavedOptimizerDefaults
): ParamConfigRow | null {
  const stratKey = buildStrategyParamKey(strategyName, p);
  const stableKey = buildStableParamKey(p);
  const candidates: unknown[] = [
    scopedSaved.pineParams?.[stratKey],
    scopedSaved.pineParams?.[p.id],
    scopedSaved.pineParams?.[stableKey],
    globalSaved.pineParams?.[stratKey],
    globalSaved.pineParams?.[p.id],
    globalSaved.pineParams?.[stableKey],
  ];
  for (const c of candidates) {
    if (isValidParamRow(c)) {
      return { enabled: c.enabled, min: c.min, max: c.max, step: c.step };
    }
  }
  return null;
}

function buildDefaultRiskConfigs(saved?: Record<string, ParamConfigRow>): Record<string, ParamConfigRow> {
  const init: Record<string, ParamConfigRow> = {};
  for (const r of RISK_OPTIMIZER_OPTIONS) {
    const savedRow = saved?.[r.id];
    if (isValidParamRow(savedRow)) {
      init[r.id] = {
        enabled: savedRow.enabled,
        min: savedRow.min,
        max: savedRow.max,
        step: savedRow.step,
      };
    } else {
      init[r.id] = {
        enabled: false,
        min: r.defaultMin,
        max: r.defaultMax,
        step: r.defaultStep,
      };
    }
  }
  return init;
}

export interface StrategyOptimizerTabProps {
  isDark: boolean;
  activePair: MarketPair;
  activeTimeframe: Timeframe;
  strategyName: string;
  script: string;
  detectedParams: DetectedPineParam[];
  settings: BacktestSettings;
  onSettingsChange: (next: BacktestSettings) => void;
  channels: AlertChannelsConfig;
  serverTelegramConfigured: boolean;
  onOpenTelegramSettings: () => void;
  walletAddress?: string | null;
  hasPremium: boolean;
  isVipLocked: boolean;
  onRequireAccess: () => boolean;
  onRequireVipForCandles: () => void;
  onApplyOptimizedCode: (nextCode: string, summaryLabel: string) => void;
  tabScopeId?: string;
}

export function StrategyOptimizerTab({
  isDark,
  activePair,
  activeTimeframe,
  strategyName,
  script,
  detectedParams,
  settings,
  onSettingsChange,
  channels,
  serverTelegramConfigured,
  onOpenTelegramSettings,
  walletAddress,
  hasPremium,
  isVipLocked,
  onRequireAccess,
  onRequireVipForCandles,
  onApplyOptimizedCode,
  tabScopeId,
}: StrategyOptimizerTabProps) {
  const scopedStorageKey = buildOptimizerDefaultsKey(tabScopeId);

  const initialSavedDefaults = useMemo(() => {
    const scoped = readSavedOptimizerDefaults(scopedStorageKey);
    const global =
      scopedStorageKey === OPTIMIZER_DEFAULTS_STORAGE_KEY
        ? scoped
        : readSavedOptimizerDefaults(OPTIMIZER_DEFAULTS_STORAGE_KEY);
    return { scoped, global };
  }, [scopedStorageKey]);

  const [objective, setObjective] = useState<OptimizerObjective>(() => {
    const raw = initialSavedDefaults.scoped.objective ?? initialSavedDefaults.global.objective;
    return raw && VALID_OBJECTIVES.has(raw) ? raw : 'netProfit';
  });
  const [interval, setInterval] = useState<Timeframe>(activeTimeframe);
  const [candleCount, setCandleCount] = useState<number>(() => {
    const raw = initialSavedDefaults.scoped.candleCount ?? initialSavedDefaults.global.candleCount;
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= 100 ? Math.floor(raw) : 2000;
  });
  const [unlimitedTrials, setUnlimitedTrials] = useState<boolean>(() => {
    const raw =
      initialSavedDefaults.scoped.unlimitedTrials ?? initialSavedDefaults.global.unlimitedTrials;
    return typeof raw === 'boolean' ? raw : true;
  });
  const [trials, setTrials] = useState<number>(() => {
    const raw = initialSavedDefaults.scoped.trials ?? initialSavedDefaults.global.trials;
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 500;
  });
  const [minTrades, setMinTrades] = useState<number>(() => {
    const raw = initialSavedDefaults.scoped.minTrades ?? initialSavedDefaults.global.minTrades;
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 3;
  });
  const [paramConfigs, setParamConfigs] = useState<Record<string, ParamConfigRow>>({});
  const [riskConfigs, setRiskConfigs] = useState<Record<string, ParamConfigRow>>(() =>
    buildDefaultRiskConfigs(
      initialSavedDefaults.scoped.riskConfigs ?? initialSavedDefaults.global.riskConfigs
    )
  );

  // Telegram completion alert config (auto-initialized from saved Alert Channels)
  const [notifyTelegram, setNotifyTelegram] = useState<boolean>(
    () => Boolean(channels.telegramChatId?.trim() && (channels.telegramBotToken?.trim() || serverTelegramConfigured))
  );
  const [customTelegramChatId, setCustomTelegramChatId] = useState<string>(
    () => channels.telegramChatId || ''
  );

  const [job, setJob] = useState<OptimizerJobStatus | null>(null);
  const [reconnectedFromServer, setReconnectedFromServer] = useState(false);
  const [starting, setStarting] = useState(false);
  const [downloadingExcel, setDownloadingExcel] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [appliedTrialIdx, setAppliedTrialIdx] = useState<number | null>(null);
  const [autoAppliedNotice, setAutoAppliedNotice] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<ResultSortKey>('score');

  const pollTimerRef = useRef<number | null>(null);
  const snapshotScriptRef = useRef<string>(script);
  const snapshotParamsRef = useRef<DetectedPineParam[]>(detectedParams);
  const latestSettingsRef = useRef<BacktestSettings>(settings);
  const onSettingsChangeRef = useRef(onSettingsChange);
  const onApplyOptimizedCodeRef = useRef(onApplyOptimizedCode);
  const lastAutoAppliedKeyRef = useRef<string | null>(readLastAutoAppliedKey(tabScopeId));

  // Always keep latest saved settings & callbacks fresh so unselected stops stay strictly locked
  latestSettingsRef.current = settings;
  onSettingsChangeRef.current = onSettingsChange;
  onApplyOptimizedCodeRef.current = onApplyOptimizedCode;

  const maxAllowedCandles = hasPremium ? VIP_MAX_CANDLES : FREE_MAX_CANDLES;

  // Keep candleCount within free cap if user loses VIP status
  useEffect(() => {
    if (!hasPremium && candleCount > FREE_MAX_CANDLES) {
      setCandleCount(FREE_MAX_CANDLES);
    }
  }, [hasPremium, candleCount]);

  // Sync saved Telegram Chat ID if user configures it in Alerts tab
  useEffect(() => {
    if (channels.telegramChatId && !customTelegramChatId) {
      setCustomTelegramChatId(channels.telegramChatId);
    }
  }, [channels.telegramChatId, customTelegramChatId]);

  useEffect(() => {
    if (!job || (job.status !== 'fetching' && job.status !== 'running')) {
      if (OPTIMIZER_TIMEFRAMES.includes(activeTimeframe)) {
        setInterval(activeTimeframe);
      }
    }
  }, [activeTimeframe, job]);

  const optimizableParams = useMemo(
    () =>
      detectedParams.filter(
        (p) =>
          p.kind === 'int' ||
          p.kind === 'float' ||
          p.kind === 'bool' ||
          ((p.kind === 'string' || p.kind === 'source') && Array.isArray(p.options) && p.options.length >= 2)
      ),
    [detectedParams]
  );

  const loadedScopeRef = useRef<string>(scopedStorageKey);

  // When switching workspace tabs (tabScopeId changes), reload that scope's saved defaults
  useEffect(() => {
    if (loadedScopeRef.current === scopedStorageKey) return;
    loadedScopeRef.current = scopedStorageKey;
    const scoped = readSavedOptimizerDefaults(scopedStorageKey);
    const global =
      scopedStorageKey === OPTIMIZER_DEFAULTS_STORAGE_KEY
        ? scoped
        : readSavedOptimizerDefaults(OPTIMIZER_DEFAULTS_STORAGE_KEY);

    const savedObj = scoped.objective ?? global.objective;
    if (savedObj && VALID_OBJECTIVES.has(savedObj)) setObjective(savedObj);
    const savedCandles = scoped.candleCount ?? global.candleCount;
    if (typeof savedCandles === 'number' && Number.isFinite(savedCandles) && savedCandles >= 100) {
      setCandleCount(Math.min(maxAllowedCandles, Math.floor(savedCandles)));
    }
    const savedUnlimited = scoped.unlimitedTrials ?? global.unlimitedTrials;
    if (typeof savedUnlimited === 'boolean') setUnlimitedTrials(savedUnlimited);
    const savedTrials = scoped.trials ?? global.trials;
    if (typeof savedTrials === 'number' && Number.isFinite(savedTrials) && savedTrials >= 1) {
      setTrials(Math.floor(savedTrials));
    }
    const savedMinTrades = scoped.minTrades ?? global.minTrades;
    if (typeof savedMinTrades === 'number' && Number.isFinite(savedMinTrades) && savedMinTrades >= 0) {
      setMinTrades(Math.floor(savedMinTrades));
    }
    setRiskConfigs(buildDefaultRiskConfigs(scoped.riskConfigs ?? global.riskConfigs));

    const nextParams: Record<string, ParamConfigRow> = {};
    optimizableParams.forEach((p, idx) => {
      const restored = resolveSavedParamRow(p, strategyName, scoped, global);
      nextParams[p.id] = restored ?? {
        enabled: idx < 4,
        min: p.min,
        max: p.max,
        step: p.step,
      };
    });
    setParamConfigs(nextParams);
  }, [scopedStorageKey, maxAllowedCandles, optimizableParams, strategyName]);

  // Restore saved Pine parameter defaults whenever detected parameters load or update
  useEffect(() => {
    const scoped = readSavedOptimizerDefaults(scopedStorageKey);
    const global =
      scopedStorageKey === OPTIMIZER_DEFAULTS_STORAGE_KEY
        ? scoped
        : readSavedOptimizerDefaults(OPTIMIZER_DEFAULTS_STORAGE_KEY);

    setParamConfigs((prev) => {
      const next: Record<string, ParamConfigRow> = {};
      optimizableParams.forEach((p, idx) => {
        if (prev[p.id]) {
          next[p.id] = prev[p.id];
          return;
        }
        const restored = resolveSavedParamRow(p, strategyName, scoped, global);
        if (restored) {
          next[p.id] = restored;
        } else {
          next[p.id] = {
            enabled: idx < 4,
            min: p.min,
            max: p.max,
            step: p.step,
          };
        }
      });
      return next;
    });
  }, [optimizableParams, scopedStorageKey, strategyName]);

  // Persist general optimizer settings & risk ranges whenever changed
  useEffect(() => {
    const persistInto = (key: string) => {
      const existing = readSavedOptimizerDefaults(key);
      writeSavedOptimizerDefaults(key, {
        ...existing,
        objective,
        candleCount,
        unlimitedTrials,
        trials,
        minTrades,
        riskConfigs,
      });
    };
    persistInto(scopedStorageKey);
    if (scopedStorageKey !== OPTIMIZER_DEFAULTS_STORAGE_KEY) {
      persistInto(OPTIMIZER_DEFAULTS_STORAGE_KEY);
    }
  }, [scopedStorageKey, objective, candleCount, unlimitedTrials, trials, minTrades, riskConfigs]);

  const persistPineParamConfigs = useCallback(
    (rows: Record<string, ParamConfigRow>) => {
      const updates: Record<string, ParamConfigRow> = {};
      for (const p of optimizableParams) {
        const row = rows[p.id];
        if (!isValidParamRow(row)) continue;
        const clean: ParamConfigRow = {
          enabled: row.enabled,
          min: row.min,
          max: row.max,
          step: row.step,
        };
        updates[p.id] = clean;
        updates[buildStableParamKey(p)] = clean;
        updates[buildStrategyParamKey(strategyName, p)] = clean;
      }
      if (Object.keys(updates).length === 0) return;

      const mergeSave = (key: string) => {
        const existing = readSavedOptimizerDefaults(key);
        writeSavedOptimizerDefaults(key, {
          ...existing,
          pineParams: {
            ...(existing.pineParams ?? {}),
            ...updates,
          },
        });
      };
      mergeSave(scopedStorageKey);
      if (scopedStorageKey !== OPTIMIZER_DEFAULTS_STORAGE_KEY) {
        mergeSave(OPTIMIZER_DEFAULTS_STORAGE_KEY);
      }
    },
    [optimizableParams, scopedStorageKey, strategyName]
  );

  const [serverHardware, setServerHardware] = useState<OptimizerServerHardwareInfo | null>(null);
  const [workerThreadsMode, setWorkerThreadsMode] = useState<'auto' | number>('auto');

  // Auto-reconnect on mount to any running or latest finished server job + read server CPU cores
  useEffect(() => {
    let cancelled = false;
    const reconnect = async () => {
      try {
        const [latest, hw] = await Promise.all([
          apiGetLatestOptimizerJob(walletAddress, tabScopeId),
          apiGetOptimizerHardware(walletAddress, tabScopeId),
        ]);
        if (cancelled) return;
        if (hw) setServerHardware(hw);
        if (!latest) return;
        setJob((prev) => {
          if (prev && prev.jobId === latest.jobId && prev.completedTrials >= latest.completedTrials && prev.status === latest.status) {
            return prev;
          }
          return latest;
        });
        setReconnectedFromServer(true);
      } catch {
        // ignore reconnect errors silently
      }
    };
    void reconnect();
    return () => {
      cancelled = true;
    };
  }, [walletAddress, tabScopeId]);

  // Poll server job status while active (and briefly while Telegram report is finishing)
  const shouldPoll =
    job !== null &&
    (job.status === 'fetching' ||
      job.status === 'running' ||
      (job.telegramStatus?.enabled &&
        !job.telegramStatus.sent &&
        (job.status === 'completed' || job.status === 'cancelled' || job.status === 'failed')));

  useEffect(() => {
    if (!shouldPoll || !job) {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      return;
    }

    const activeJobId = job.jobId;
    const poll = async () => {
      try {
        const updated = await apiGetOptimizerStatus(activeJobId, walletAddress, tabScopeId);
        setJob(updated);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'خطا در ارتباط با سرور بهینه‌ساز.');
      }
    };

    pollTimerRef.current = window.setInterval(() => {
      void poll();
    }, 700);

    return () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [shouldPoll, job?.jobId, walletAddress, tabScopeId]);

  const applyTrialToStrategy = useCallback(
    (trial: OptimizerTrialResult, serverBestCode?: string | null, reasonLabel?: string) => {
      // Merge ONLY optimized risk keys onto the user's LATEST saved settings so unchecked stops stay locked!
      const nextSettings: BacktestSettings = { ...latestSettingsRef.current };
      const pineUpdates: Array<{ param: DetectedPineParam; value: PineParamValue }> = [];
      const byId = new Map(snapshotParamsRef.current.map((p) => [p.id, p]));
      let settingsChanged = false;

      for (const [paramId, val] of Object.entries(trial.params)) {
        if (paramId === 'risk:stopLossPct') {
          const pct = Math.max(0, Number(val) || 0);
          nextSettings.stopLossPct = pct;
          nextSettings.stopLossEnabled = pct > 0;
          settingsChanged = true;
        } else if (paramId === 'risk:takeProfitPct') {
          const pct = Math.max(0, Number(val) || 0);
          nextSettings.takeProfitPct = pct;
          nextSettings.takeProfitEnabled = pct > 0;
          settingsChanged = true;
        } else if (paramId === 'risk:trailingStopPct') {
          const pct = Math.max(0, Number(val) || 0);
          nextSettings.trailingStopPct = pct;
          nextSettings.trailingStopEnabled = pct > 0;
          if (pct > 0 && !nextSettings.trailingStopType) {
            nextSettings.trailingStopType = 'percent';
          }
          settingsChanged = true;
        } else if (paramId === 'risk:trailingActivationPct') {
          nextSettings.trailingActivationPct = Math.max(0, Number(val) || 0);
          nextSettings.trailingStopEnabled = true;
          settingsChanged = true;
        } else if (paramId === 'risk:reverseSignals') {
          nextSettings.reverseSignals = Boolean(val);
          settingsChanged = true;
        } else {
          const found = byId.get(paramId);
          if (found) pineUpdates.push({ param: found, value: val });
        }
      }

      if (settingsChanged) {
        onSettingsChangeRef.current(nextSettings);
      }

      const baseScript = snapshotScriptRef.current;
      const nextCode =
        serverBestCode && serverBestCode.trim().length > 0
          ? serverBestCode
          : pineUpdates.length > 0
            ? applyPineParametersInCode(baseScript, pineUpdates)
            : baseScript;

      const summary = `${reasonLabel ? `${reasonLabel} · ` : ''}تست #${trial.trialIndex} (سود ${trial.netProfit >= 0 ? '+' : ''}$${trial.netProfit.toFixed(2)} | وین‌ریت ${trial.winRate.toFixed(1)}%)`;
      onApplyOptimizedCodeRef.current(nextCode, summary);
      setAppliedTrialIdx(trial.trialIndex);
    },
    []
  );

  // Auto-apply the best result found up to that moment whenever the job completes, stops, or interrupts
  useEffect(() => {
    if (!job || !job.bestResult) return;
    const isTerminal = job.status === 'completed' || job.status === 'cancelled' || job.status === 'failed';
    if (!isTerminal) return;

    const applyKey = `${job.jobId}:${job.status}:${job.bestResult.trialIndex}`;
    if (lastAutoAppliedKeyRef.current === applyKey) return;

    lastAutoAppliedKeyRef.current = applyKey;
    writeLastAutoAppliedKey(applyKey, tabScopeId);

    const statusReason =
      job.status === 'completed'
        ? 'اعمال خودکار پس از پایان'
        : job.status === 'cancelled'
          ? 'اعمال خودکار بهترین حالت تا لحظه توقف'
          : 'اعمال خودکار بهترین حالت قبل از خطا';

    applyTrialToStrategy(job.bestResult, job.bestCode, statusReason);
    setAutoAppliedNotice(
      `${statusReason} (تست #${job.bestResult.trialIndex} — سود ${job.bestResult.netProfit >= 0 ? '+' : ''}$${job.bestResult.netProfit.toFixed(2)} | وین‌ریت ${job.bestResult.winRate.toFixed(1)}%). تنظیمات استاپ انتخاب‌نشده روی آخرین ذخیره قفل باقی ماندند.`
    );
  }, [job, applyTrialToStrategy]);

  const isRunning = job?.status === 'fetching' || job?.status === 'running';

  const selectedPineCount = useMemo(
    () => optimizableParams.filter((p) => paramConfigs[p.id]?.enabled).length,
    [optimizableParams, paramConfigs]
  );
  const selectedRiskCount = useMemo(
    () => RISK_OPTIMIZER_OPTIONS.filter((r) => riskConfigs[r.id]?.enabled).length,
    [riskConfigs]
  );
  const totalSelectedCount = selectedPineCount + selectedRiskCount;

  // Live calculation of total unique combinations & planned tests whenever user adjusts any parameter
  const combinationStats = useMemo(() => {
    let totalBig = 1n;
    let activeCount = 0;

    for (const p of optimizableParams) {
      const cfg = paramConfigs[p.id];
      if (!cfg?.enabled) continue;
      const cnt = countDiscreteDomain(p.kind, cfg.min, cfg.max, cfg.step > 0 ? cfg.step : p.step, p.options);
      if (cnt <= 0) return { totalBig: 0n, plannedBig: 0n, hasInvalid: true };
      totalBig *= BigInt(cnt);
      activeCount++;
    }

    for (const r of RISK_OPTIMIZER_OPTIONS) {
      const cfg = riskConfigs[r.id];
      if (!cfg?.enabled) continue;
      const cnt = countDiscreteDomain(r.kind, cfg.min, cfg.max, cfg.step > 0 ? cfg.step : r.defaultStep);
      if (cnt <= 0) return { totalBig: 0n, plannedBig: 0n, hasInvalid: true };
      totalBig *= BigInt(cnt);
      activeCount++;
    }

    if (activeCount === 0) {
      return { totalBig: 0n, plannedBig: 0n, hasInvalid: false };
    }

    const customLimit = BigInt(Math.max(1, Math.floor(Number(trials) || 1)));
    const plannedBig = unlimitedTrials ? totalBig : totalBig < customLimit ? totalBig : customLimit;

    return { totalBig, plannedBig, hasInvalid: false };
  }, [optimizableParams, paramConfigs, riskConfigs, unlimitedTrials, trials]);

  const toggleAllPineParams = (checked: boolean) => {
    setParamConfigs((prev) => {
      const next: Record<string, ParamConfigRow> = {};
      for (const p of optimizableParams) {
        const cur = prev[p.id] ?? { enabled: checked, min: p.min, max: p.max, step: p.step };
        next[p.id] = { ...cur, enabled: checked };
      }
      persistPineParamConfigs(next);
      return next;
    });
  };

  const resetPineParamDefaults = () => {
    const next: Record<string, ParamConfigRow> = {};
    const keysToDelete = new Set<string>();
    optimizableParams.forEach((p, idx) => {
      next[p.id] = {
        enabled: idx < 4,
        min: p.min,
        max: p.max,
        step: p.step,
      };
      keysToDelete.add(p.id);
      keysToDelete.add(buildStableParamKey(p));
      keysToDelete.add(buildStrategyParamKey(strategyName, p));
    });
    const pruneSaved = (key: string) => {
      const existing = readSavedOptimizerDefaults(key);
      if (!existing.pineParams) return;
      const cleaned: Record<string, ParamConfigRow> = { ...existing.pineParams };
      for (const k of keysToDelete) {
        delete cleaned[k];
      }
      writeSavedOptimizerDefaults(key, { ...existing, pineParams: cleaned });
    };
    pruneSaved(scopedStorageKey);
    if (scopedStorageKey !== OPTIMIZER_DEFAULTS_STORAGE_KEY) {
      pruneSaved(OPTIMIZER_DEFAULTS_STORAGE_KEY);
    }
    setParamConfigs(next);
  };

  const updateParamRow = (id: string, patch: Partial<ParamConfigRow>) => {
    setParamConfigs((prev) => {
      const cur = prev[id];
      if (!cur) return prev;
      const next = { ...prev, [id]: { ...cur, ...patch } };
      persistPineParamConfigs(next);
      return next;
    });
  };

  const updateRiskRow = (id: string, patch: Partial<ParamConfigRow>) => {
    setRiskConfigs((prev) => {
      const cur = prev[id];
      if (!cur) return prev;
      return { ...prev, [id]: { ...cur, ...patch } };
    });
  };

  const handleSelectCandleCount = (nextVal: number, isVipPreset?: boolean) => {
    if ((isVipPreset || nextVal > FREE_MAX_CANDLES) && !hasPremium) {
      onRequireVipForCandles();
      return;
    }
    setCandleCount(Math.min(maxAllowedCandles, Math.max(100, Math.floor(nextVal) || 500)));
  };

  const handleStart = async () => {
    setErrorMsg(null);
    setAppliedTrialIdx(null);
    setAutoAppliedNotice(null);
    setReconnectedFromServer(false);

    if (!onRequireAccess()) return;

    if (candleCount > FREE_MAX_CANDLES && !hasPremium) {
      onRequireVipForCandles();
      return;
    }

    const selectedSpecs: OptimizerParamInput[] = [];
    for (const p of optimizableParams) {
      const cfg = paramConfigs[p.id];
      if (!cfg?.enabled) continue;
      selectedSpecs.push({
        id: p.id,
        label: p.label,
        varName: p.varName,
        kind: p.kind,
        options: p.options,
        min: cfg.min,
        max: cfg.max,
        step: cfg.step > 0 ? cfg.step : p.step,
      });
    }
    for (const r of RISK_OPTIMIZER_OPTIONS) {
      const cfg = riskConfigs[r.id];
      if (!cfg?.enabled) continue;
      selectedSpecs.push({
        id: r.id,
        label: r.label,
        varName: r.varName,
        kind: r.kind,
        min: cfg.min,
        max: cfg.max,
        step: cfg.step > 0 ? cfg.step : r.defaultStep,
      });
    }

    if (selectedSpecs.length === 0) {
      setErrorMsg('حداقل یک پارامتر (از کد استراتژی یا بخش استاپ/برعکس کردن معاملات) را انتخاب کنید.');
      return;
    }

    const effectiveChatId = customTelegramChatId.trim() || channels.telegramChatId?.trim() || '';
    const effectiveBotToken = channels.telegramBotToken?.trim() || '';
    if (notifyTelegram && !effectiveChatId) {
      setErrorMsg('برای ارسال گزارش به تلگرام، شناسه چت (Chat ID) را وارد کنید یا تیک تلگرام را بردارید.');
      return;
    }
    if (notifyTelegram && !effectiveBotToken && !serverTelegramConfigured) {
      setErrorMsg('توکن ربات تلگرام تنظیم نشده است. از تب «آلارم و صرافی» توکن ربات را ذخیره کنید.');
      return;
    }

    setStarting(true);
    snapshotScriptRef.current = script;
    snapshotParamsRef.current = detectedParams;

    try {
      const created = await apiStartStrategyOptimizer(
        {
          marketType: activePair.marketType,
          symbol: activePair.symbol,
          chainId: activePair.chainId,
          pairAddress: activePair.pairAddress,
          interval,
          candleCount: Math.max(100, Math.min(maxAllowedCandles, Math.floor(candleCount) || 2000)),
          script,
          strategyName,
          settings,
          objective,
          unlimited: unlimitedTrials,
          trials: unlimitedTrials ? 0 : Math.max(1, Math.floor(trials) || 100),
          minTrades: Math.max(0, Math.min(500, Math.floor(minTrades) || 0)),
          workerThreads: workerThreadsMode,
          selectedParams: selectedSpecs,
          telegram: notifyTelegram
            ? {
                enabled: true,
                botToken: effectiveBotToken,
                chatId: effectiveChatId,
              }
            : { enabled: false },
        },
        walletAddress,
        tabScopeId
      );
      setJob(created);
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e.code === 'PREMIUM_REQUIRED') {
        onRequireAccess();
      }
      setErrorMsg(e.message || 'خطا در شروع بهینه‌سازی روی سرور.');
    } finally {
      setStarting(false);
    }
  };

  const handleCancel = async () => {
    if (!job) return;
    try {
      const updated = await apiCancelOptimizer(job.jobId, walletAddress, tabScopeId);
      setJob(updated);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطا در توقف عملیات.');
    }
  };

  const handleDownloadExcel = async () => {
    if (!job || job.totalStoredResults === 0) return;
    setDownloadingExcel(true);
    setErrorMsg(null);
    try {
      const { blob, filename } = await apiDownloadOptimizerExcel(job.jobId, walletAddress, tabScopeId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطا در دانلود فایل اکسل.');
    } finally {
      setDownloadingExcel(false);
    }
  };

  const sortedTopResults = useMemo(() => {
    if (!job?.topResults) return [];
    const copy = [...job.topResults];
    copy.sort((a, b) => {
      switch (sortKey) {
        case 'netProfit':
          return b.netProfit - a.netProfit;
        case 'winRate':
          return b.winRate - a.winRate;
        case 'profitFactor':
          return b.profitFactor - a.profitFactor;
        case 'payoffRatio':
          return b.payoffRatio - a.payoffRatio;
        case 'maxDrawdownPct':
          return a.maxDrawdownPct - b.maxDrawdownPct;
        case 'score':
        default:
          return b.score - a.score;
      }
    });
    return copy;
  }, [job?.topResults, sortKey]);

  const cardClass = isDark
    ? 'border-slate-800 bg-slate-900/60'
    : 'border-slate-200 bg-slate-50/80';
  const inputClass = isDark
    ? 'border-slate-700 bg-slate-950 text-slate-100 focus:border-blue-500'
    : 'border-slate-300 bg-white text-slate-900 focus:border-blue-500';

  const progressPct =
    job && job.totalPlannedTrials > 0
      ? Math.min(100, Math.round((job.completedTrials / job.totalPlannedTrials) * 100))
      : 0;

  const formatParamValue = (v: PineParamValue | undefined) => {
    if (typeof v === 'boolean') return v ? 'فعال' : 'غیرفعال';
    return String(v ?? '—');
  };

  const totalUniqueDisplay = formatBigCount(combinationStats.totalBig);
  const plannedTestsDisplay = formatBigCount(combinationStats.plannedBig);

  return (
    <div className="space-y-3">
      {/* Header Banner */}
      <div className={`rounded-lg border p-2.5 flex items-start justify-between gap-2 ${cardClass}`}>
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-1.5 text-[11.5px] font-bold">
            <Server className="w-3.5 h-3.5 text-blue-500 shrink-0" />
            <span>بهینه‌ساز تصادفی یکتا و نامحدود روی سرور</span>
            {isVipLocked && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300 text-[10px] font-bold">
                <Lock className="w-2.5 h-2.5" />
                VIP
              </span>
            )}
          </div>
          <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
            با بستن مرورگر به کارش روی سرور ادامه می‌دهد و در هر لحظه توقف یا پایان، بهترین حالت تا همان لحظه را خودکار روی استراتژی اعمال می‌کند.
          </p>
        </div>
      </div>

      {/* Goal + Timeframe + Candles + Unlimited Trials Configuration */}
      <div className={`rounded-lg border p-2.5 space-y-2.5 ${cardClass}`}>
        {/* Objective Selector */}
        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block">
            هدف بهینه‌سازی (پیدا کردن بیشترین):
          </label>
          <select
            value={objective}
            disabled={isRunning}
            onChange={(e) => setObjective(e.target.value as OptimizerObjective)}
            className={`w-full px-2.5 py-1.5 rounded-md border text-[11.5px] font-semibold outline-none ${inputClass}`}
          >
            {OBJECTIVES.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label} — {o.hint}
              </option>
            ))}
          </select>
        </div>

        {/* Timeframe Selector */}
        <div className="space-y-1">
          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block">
            تایم‌فریم تست ({activePair.displayPair}):
          </span>
          <div className="grid grid-cols-7 gap-1" dir="ltr">
            {OPTIMIZER_TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                disabled={isRunning}
                onClick={() => setInterval(tf)}
                className={`py-1 rounded text-[11px] font-mono-num font-semibold border transition-colors cursor-pointer disabled:opacity-50 ${
                  interval === tf
                    ? 'bg-blue-600 border-blue-500 text-white'
                    : isDark
                      ? 'bg-slate-950 border-slate-700 text-slate-300 hover:border-blue-500/60'
                      : 'bg-white border-slate-300 text-slate-700 hover:border-blue-500/60'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>
        </div>

        {/* Candle Count with Free (5,000) / VIP (3,000,000) Tier Limits */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[10.5px] font-semibold text-slate-600 dark:text-slate-300">
              تعداد کندل تست:
            </label>
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              رایگان: تا ۵٬۰۰۰ |{' '}
              <span className="text-amber-600 dark:text-amber-400 font-semibold">
                VIP: تا ۳٬۰۰۰٬۰۰۰ کندل
              </span>
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={100}
              max={maxAllowedCandles}
              step={500}
              disabled={isRunning}
              value={candleCount}
              onChange={(e) => {
                const raw = Number(e.target.value);
                if (raw > FREE_MAX_CANDLES && !hasPremium) {
                  setCandleCount(FREE_MAX_CANDLES);
                  onRequireVipForCandles();
                  return;
                }
                setCandleCount(Math.min(maxAllowedCandles, Math.max(0, raw)));
              }}
              dir="ltr"
              className={`w-32 px-2 py-1 rounded border text-xs font-mono-num outline-none shrink-0 ${inputClass}`}
            />
            <div className="flex flex-wrap gap-1 flex-1" dir="ltr">
              {CANDLE_PRESETS.map((p) => {
                const locked = Boolean(p.vipOnly && !hasPremium);
                const selected = candleCount === p.value;
                return (
                  <button
                    key={p.value}
                    type="button"
                    disabled={isRunning}
                    onClick={() => handleSelectCandleCount(p.value, p.vipOnly)}
                    title={locked ? 'بیش از ۵٬۰۰۰ کندل مخصوص پلن VIP است' : `${p.value.toLocaleString('en-US')} کندل`}
                    className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono-num font-semibold border transition-colors cursor-pointer disabled:opacity-50 ${
                      selected
                        ? 'bg-blue-600 border-blue-500 text-white'
                        : p.vipOnly
                          ? locked
                            ? 'border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                            : 'border-amber-500/45 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:border-amber-400'
                          : 'border-slate-300/70 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-500/60'
                    }`}
                  >
                    {p.vipOnly && (locked ? <Lock className="w-2.5 h-2.5" /> : <Crown className="w-2.5 h-2.5" />)}
                    <span>{p.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Unlimited Unique Trials + Min Trades */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div className="sm:col-span-2 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[10.5px] font-semibold text-slate-600 dark:text-slate-300">
                تعداد تست تصادفی یکتا (نامحدود):
              </label>
              <button
                type="button"
                disabled={isRunning}
                onClick={() => setUnlimitedTrials((prev) => !prev)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                  unlimitedTrials
                    ? 'bg-blue-600 border-blue-500 text-white'
                    : 'border-slate-300/70 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-500/60'
                }`}
              >
                <InfinityIcon className="w-3 h-3" />
                <span>نامحدود (کل حالات یکتا)</span>
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={1}
                step={50}
                disabled={isRunning || unlimitedTrials}
                value={unlimitedTrials ? '' : trials}
                placeholder={unlimitedTrials ? 'نامحدود (همه حالات)' : 'مثلاً 1000'}
                onChange={(e) => {
                  setUnlimitedTrials(false);
                  setTrials(Math.max(1, Math.floor(Number(e.target.value) || 1)));
                }}
                dir="ltr"
                className={`w-36 px-2 py-1 rounded border text-xs font-mono-num outline-none disabled:opacity-65 ${inputClass}`}
              />
              <div className="flex flex-wrap gap-1" dir="ltr">
                {TRIAL_PRESETS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    disabled={isRunning}
                    onClick={() => {
                      setUnlimitedTrials(false);
                      setTrials(n);
                    }}
                    className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono-num border cursor-pointer disabled:opacity-50 ${
                      !unlimitedTrials && trials === n
                        ? 'bg-blue-600/20 border-blue-500 text-blue-600 dark:text-blue-300 font-bold'
                        : 'border-slate-300/60 dark:border-slate-700 text-slate-500 hover:border-blue-500/50'
                    }`}
                  >
                    {n.toLocaleString('en-US')}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 block">
              حداقل معامله معتبر
            </label>
            <input
              type="number"
              min={0}
              max={500}
              step={1}
              disabled={isRunning}
              value={minTrades}
              onChange={(e) => setMinTrades(Number(e.target.value))}
              dir="ltr"
              className={`w-full px-2 py-1 rounded border text-xs font-mono-num outline-none ${inputClass}`}
            />
          </div>
        </div>
      </div>

      {/* Risk & Direction Optimization (Fixed SL/TP, Trailing Stop, Reverse Trades) */}
      <div className={`rounded-lg border p-2.5 space-y-2 ${cardClass}`}>
        <div className="space-y-0.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
              <Shield className="w-3.5 h-3.5" />
              بهینه‌سازی استاپ ثابت، استاپ متحرک و برعکس کردن معاملات ({selectedRiskCount})
            </span>
          </div>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">
            گزینه‌های انتخاب‌شده برای پیدا کردن بهترین مقدار تست می‌شوند؛ گزینه‌های انتخاب‌نشده روی آخرین تنظیمات ذخیره‌شده قفل می‌مانند.
          </p>
        </div>

        <div className="space-y-1.5">
          {RISK_OPTIMIZER_OPTIONS.map((r) => {
            const cfg = riskConfigs[r.id];
            const isReverse = r.id === 'risk:reverseSignals';
            const isEnabled = Boolean(cfg?.enabled);
            return (
              <div
                key={r.id}
                className={`rounded-md border px-2 py-1.5 transition-colors ${
                  isEnabled
                    ? isDark
                      ? 'border-emerald-500/45 bg-emerald-500/10'
                      : 'border-emerald-400/70 bg-emerald-50/70'
                    : isDark
                      ? 'border-slate-800 bg-slate-950/50'
                      : 'border-slate-200 bg-white/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 min-w-0 cursor-pointer flex-1">
                    <input
                      type="checkbox"
                      disabled={isRunning}
                      checked={isEnabled}
                      onChange={(e) => updateRiskRow(r.id, { enabled: e.target.checked })}
                      className="accent-emerald-600 w-3.5 h-3.5 shrink-0"
                    />
                    {isReverse && <ArrowLeftRight className="w-3 h-3 text-amber-500 shrink-0" />}
                    <span className="text-[11px] font-semibold truncate">{r.label}</span>
                  </label>
                  {isEnabled ? (
                    <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold shrink-0">
                      {isReverse ? 'تست عادی و معکوس' : `بهینه‌سازی · فعلی: ${r.formatCurrent(settings)}`}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/12 border border-amber-500/25 text-amber-700 dark:text-amber-300 shrink-0">
                      <Lock className="w-2.5 h-2.5 shrink-0" />
                      <span>قفل روی ذخیره: {r.formatCurrent(settings)}</span>
                    </span>
                  )}
                </div>

                {isEnabled && r.kind !== 'bool' && (
                  <div className="grid grid-cols-3 gap-1.5 mt-1.5" dir="ltr">
                    <label className="flex items-center gap-1 text-[10px] text-slate-500">
                      <span>Min%</span>
                      <input
                        type="number"
                        disabled={isRunning}
                        min={0}
                        max={200}
                        step={0.1}
                        value={cfg.min}
                        onChange={(e) => updateRiskRow(r.id, { min: Number(e.target.value) })}
                        className={`w-full px-1.5 py-0.5 rounded border text-[11px] font-mono-num outline-none ${inputClass}`}
                      />
                    </label>
                    <label className="flex items-center gap-1 text-[10px] text-slate-500">
                      <span>Max%</span>
                      <input
                        type="number"
                        disabled={isRunning}
                        min={0}
                        max={500}
                        step={0.1}
                        value={cfg.max}
                        onChange={(e) => updateRiskRow(r.id, { max: Number(e.target.value) })}
                        className={`w-full px-1.5 py-0.5 rounded border text-[11px] font-mono-num outline-none ${inputClass}`}
                      />
                    </label>
                    <label className="flex items-center gap-1 text-[10px] text-slate-500">
                      <span>Step</span>
                      <input
                        type="number"
                        disabled={isRunning}
                        min={0.05}
                        step={0.1}
                        value={cfg.step}
                        onChange={(e) => updateRiskRow(r.id, { step: Number(e.target.value) })}
                        className={`w-full px-1.5 py-0.5 rounded border text-[11px] font-mono-num outline-none ${inputClass}`}
                      />
                    </label>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Pine Script Parameter Selection & Bounds */}
      <div className={`rounded-lg border p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
            پارامترهای کد پاین‌اسکریپت ({selectedPineCount} از {optimizableParams.length})
          </span>
          {optimizableParams.length > 0 && (
            <div className="flex items-center gap-1.5 text-[10.5px]">
              <button
                type="button"
                disabled={isRunning}
                onClick={() => toggleAllPineParams(true)}
                className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                انتخاب همه
              </button>
              <span className="text-slate-400">|</span>
              <button
                type="button"
                disabled={isRunning}
                onClick={() => toggleAllPineParams(false)}
                className="text-slate-500 hover:underline cursor-pointer"
              >
                لغو همه
              </button>
              <span className="text-slate-400">|</span>
              <button
                type="button"
                disabled={isRunning}
                onClick={resetPineParamDefaults}
                title="بازگرداندن بازه Min/Max/Step پارامترها به پیش‌فرض اولیه کد"
                className="text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
              >
                بازنشانی
              </button>
            </div>
          )}
        </div>

        {optimizableParams.length === 0 ? (
          <p className="text-[11px] text-slate-500 dark:text-slate-400 py-1">
            پارامتر عددی یا انتخابی در کد یافت نشد (می‌توانید از بخش استاپ ثابت/متحرک و برعکس کردن معاملات بالا استفاده کنید).
          </p>
        ) : (
          <div className="space-y-1.5 max-h-[170px] overflow-y-auto pl-0.5">
            {optimizableParams.map((p) => {
              const cfg = paramConfigs[p.id] ?? {
                enabled: false,
                min: p.min,
                max: p.max,
                step: p.step,
              };
              const hasOptions = Array.isArray(p.options) && p.options.length > 0;
              const domainCnt = cfg.enabled
                ? countDiscreteDomain(p.kind, cfg.min, cfg.max, cfg.step > 0 ? cfg.step : p.step, p.options)
                : 0;
              return (
                <div
                  key={p.id}
                  className={`rounded-md border px-2 py-1.5 transition-colors ${
                    cfg.enabled
                      ? isDark
                        ? 'border-blue-500/45 bg-blue-500/10'
                        : 'border-blue-400/70 bg-blue-50/70'
                      : isDark
                        ? 'border-slate-800 bg-slate-950/50 opacity-75'
                        : 'border-slate-200 bg-white/60 opacity-80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 min-w-0 cursor-pointer flex-1">
                      <input
                        type="checkbox"
                        disabled={isRunning}
                        checked={cfg.enabled}
                        onChange={(e) => updateParamRow(p.id, { enabled: e.target.checked })}
                        className="accent-blue-600 w-3.5 h-3.5 shrink-0"
                      />
                      <span className="text-[11px] font-semibold truncate">{p.label}</span>
                    </label>
                    <span
                      dir="ltr"
                      className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-slate-500/15 text-slate-600 dark:text-slate-300 shrink-0"
                    >
                      {cfg.enabled
                        ? `${domainCnt.toLocaleString('en-US')} مقدار · فعلی: ${String(p.value)}`
                        : `ثابت: ${String(p.value)}`}
                    </span>
                  </div>

                  {cfg.enabled && hasOptions && (
                    <div className="mt-1.5 text-[10px] font-mono-num text-slate-500 dark:text-slate-400 truncate" dir="ltr">
                      گزینه‌ها: {p.options!.join(' · ')}
                    </div>
                  )}

                  {cfg.enabled && p.kind !== 'bool' && !hasOptions && (
                    <div className="grid grid-cols-3 gap-1.5 mt-1.5" dir="ltr">
                      <label className="flex items-center gap-1 text-[10px] text-slate-500">
                        <span>Min</span>
                        <input
                          type="number"
                          disabled={isRunning}
                          step={p.kind === 'int' ? 1 : 0.1}
                          value={cfg.min}
                          onChange={(e) => updateParamRow(p.id, { min: Number(e.target.value) })}
                          className={`w-full px-1.5 py-0.5 rounded border text-[11px] font-mono-num outline-none ${inputClass}`}
                        />
                      </label>
                      <label className="flex items-center gap-1 text-[10px] text-slate-500">
                        <span>Max</span>
                        <input
                          type="number"
                          disabled={isRunning}
                          step={p.kind === 'int' ? 1 : 0.1}
                          value={cfg.max}
                          onChange={(e) => updateParamRow(p.id, { max: Number(e.target.value) })}
                          className={`w-full px-1.5 py-0.5 rounded border text-[11px] font-mono-num outline-none ${inputClass}`}
                        />
                      </label>
                      <label className="flex items-center gap-1 text-[10px] text-slate-500">
                        <span>Step</span>
                        <input
                          type="number"
                          disabled={isRunning}
                          min={p.kind === 'int' ? 1 : 0.01}
                          step={p.kind === 'int' ? 1 : 0.05}
                          value={cfg.step}
                          onChange={(e) => updateParamRow(p.id, { step: Number(e.target.value) })}
                          className={`w-full px-1.5 py-0.5 rounded border text-[11px] font-mono-num outline-none ${inputClass}`}
                        />
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Telegram Completion Notification Toggle */}
      <div className={`rounded-lg border p-2.5 space-y-2 ${cardClass}`}>
        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
            <input
              type="checkbox"
              disabled={isRunning}
              checked={notifyTelegram}
              onChange={(e) => setNotifyTelegram(e.target.checked)}
              className="accent-sky-500 w-3.5 h-3.5 shrink-0"
            />
            <Send className="w-3.5 h-3.5 text-sky-500 shrink-0" />
            <span className="text-[11px] font-bold truncate">
              ارسال آلارم و گزارش بهترین نتیجه به تلگرام پس از اتمام یا توقف
            </span>
          </label>
          <button
            type="button"
            onClick={onOpenTelegramSettings}
            className="text-[10px] text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap cursor-pointer"
          >
            تنظیمات ربات
          </button>
        </div>

        {notifyTelegram && (
          <div className="flex items-center gap-2">
            <input
              type="text"
              dir="ltr"
              disabled={isRunning}
              value={customTelegramChatId}
              onChange={(e) => setCustomTelegramChatId(e.target.value)}
              placeholder="Telegram Chat ID (مثلاً 123456789 یا @channel)"
              className={`flex-1 px-2.5 py-1 rounded border text-[11px] font-mono-num outline-none ${inputClass}`}
            />
            <span className="text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
              {channels.telegramBotToken?.trim()
                ? 'ربات شخصی ✓'
                : serverTelegramConfigured
                  ? 'ربات سرور ✓'
                  : 'نیاز به توکن ربات'}
            </span>
          </div>
        )}
      </div>

      {/* Server Multi-Core Auto-Tuning Bar */}
      {serverHardware && (
        <div className={`rounded-lg border px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 ${cardClass}`}>
          <div className="flex items-center gap-2 min-w-0">
            <Cpu className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <div className="min-w-0">
              <div className="text-[11px] font-bold flex items-center gap-1.5 flex-wrap">
                <span>پردازش موازی سرور (چندهسته‌ای)</span>
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 text-[9.5px] font-semibold">
                  {serverHardware.effectiveCores} هسته CPU · {(serverHardware.totalMemoryMb / 1024).toFixed(1)} GB رم
                </span>
              </div>
              <div className="text-[9.5px] text-slate-500 dark:text-slate-400 truncate">
                {serverHardware.recommendedWorkers > 1
                  ? `تنظیم خودکار: ${serverHardware.recommendedWorkers} هسته هم‌زمان با حافظه اشتراکی`
                  : 'این سرور ۱ هسته فعال دارد (حالت تک‌هسته‌ای خودکار)'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[10px] text-slate-500 dark:text-slate-400">هسته‌ها:</span>
            <select
              disabled={isRunning}
              value={workerThreadsMode === 'auto' ? 'auto' : String(workerThreadsMode)}
              onChange={(e) => {
                const v = e.target.value;
                setWorkerThreadsMode(v === 'auto' ? 'auto' : Math.max(1, Number(v) || 1));
              }}
              className={`px-2 py-1 rounded border text-[10.5px] font-semibold outline-none ${inputClass}`}
            >
              <option value="auto">
                خودکار ({serverHardware.recommendedWorkers} هسته)
              </option>
              {Array.from({ length: serverHardware.maxWorkers }, (_, idx) => idx + 1).map((n) => (
                <option key={n} value={String(n)}>
                  {n} هسته{n === serverHardware.recommendedWorkers ? ' (پیشنهادی)' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* Action Buttons + Live Total Combinations Counter */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {!isRunning ? (
            <>
              <button
                type="button"
                disabled={starting || totalSelectedCount === 0 || combinationStats.totalBig === 0n}
                onClick={() => void handleStart()}
                className="flex-1 min-w-[200px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                {isVipLocked ? <Lock className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                <span>
                  {starting
                    ? 'در حال ارسال به سرور...'
                    : `شروع بهینه‌سازی (${plannedTestsDisplay} حالت یکتا)`}
                </span>
              </button>

              <div
                className={`px-2.5 py-1.5 rounded-lg border text-[10.5px] flex flex-col justify-center shrink-0 ${
                  isDark
                    ? 'border-blue-500/35 bg-blue-500/10 text-blue-200'
                    : 'border-blue-300 bg-blue-50 text-blue-800'
                }`}
              >
                <div className="flex items-center gap-1.5 font-bold">
                  <span>کل حالات برای تست:</span>
                  <span dir="ltr" className="font-mono-num text-[11.5px]">
                    {totalUniqueDisplay}
                  </span>
                </div>
                <div className="text-[9.5px] opacity-80">
                  {totalSelectedCount === 0
                    ? 'پارامتری انتخاب نشده'
                    : unlimitedTrials
                      ? `${totalSelectedCount} پارامتر · تست همه حالات بدون تکرار`
                      : `${totalSelectedCount} پارامتر · سقف انتخابی: ${plannedTestsDisplay} تست`}
                </div>
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={() => void handleCancel()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition-colors cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>توقف و اعمال بهترین حالت تا الان</span>
            </button>
          )}

          {job && job.totalStoredResults > 0 && (
            <button
              type="button"
              disabled={downloadingExcel}
              onClick={() => void handleDownloadExcel()}
              title="دانلود فایل اکسل (.xlsx) شامل تمام تست‌ها با قابلیت سورت روی سود، دراوداون، وین‌ریت، ضریب سود و نسبت سود به زیان"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {downloadingExcel
                  ? 'ساخت اکسل...'
                  : `اکسل (${job.totalStoredResults.toLocaleString('en-US')})`}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Auto-applied confirmation banner */}
      {autoAppliedNotice && (
        <div className="flex items-start gap-2 px-3 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium">
          <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{autoAppliedNotice}</span>
        </div>
      )}

      {/* Error Message */}
      {(errorMsg || job?.error) && (
        <div className="flex items-start gap-2 px-3 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[11px]">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{errorMsg || job?.error}</span>
        </div>
      )}

      {/* Live Progress Strip */}
      {job && (
        <div className={`rounded-lg border p-2.5 space-y-2 ${cardClass}`}>
          {reconnectedFromServer && (
            <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-blue-500/10 border border-blue-500/25 text-blue-700 dark:text-blue-300 text-[10px] font-medium">
              <RefreshCw className="w-3 h-3 shrink-0" />
              <span>
                اتصال خودکار به آخرین بهینه‌سازی ذخیره‌شده روی سرور ({job.symbol} · {job.interval}) برقرار شد.
              </span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold">
              {job.status === 'fetching'
                ? `در حال دریافت ${job.requestedCandles.toLocaleString('en-US')} کندل (${job.interval}) روی سرور...`
                : job.status === 'running'
                  ? `در حال تست ترکیبات یکتا روی سرور (${job.completedTrials.toLocaleString('en-US')} از ${job.totalPlannedTrials.toLocaleString('en-US')})`
                  : job.status === 'completed'
                    ? `پایان بهینه‌سازی — ${job.completedTrials.toLocaleString('en-US')} تست یکتا روی ${job.candleCount.toLocaleString('en-US')} کندل`
                    : job.status === 'cancelled'
                      ? `متوقف شد (${job.completedTrials.toLocaleString('en-US')} تست انجام شد — بهترین حالت اعمال شد)`
                      : 'خطا در بهینه‌سازی'}
            </span>
            <span dir="ltr" className="font-mono-num text-[10.5px] text-slate-500">
              {progressPct}% · {(job.durationMs / 1000).toFixed(1)}s
            </span>
          </div>

          <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-200 ${
                job.status === 'failed'
                  ? 'bg-rose-500'
                  : job.status === 'completed'
                    ? 'bg-emerald-500'
                    : 'bg-blue-500'
              }`}
              style={{ width: `${Math.max(job.status === 'fetching' ? 12 : 4, progressPct)}%` }}
            />
          </div>

          {/* Live Remaining Count, ETA, and Server Speed */}
          {(job.status === 'running' || job.status === 'fetching') && (
            <div className="grid grid-cols-3 gap-1.5 text-[10.5px]">
              <div
                className={`rounded-md border px-2 py-1 flex items-center justify-between gap-1 ${
                  isDark ? 'border-slate-800 bg-slate-950/70' : 'border-slate-200 bg-white/80'
                }`}
              >
                <span className="text-slate-500 dark:text-slate-400">مانده:</span>
                <span dir="ltr" className="font-mono-num font-bold text-blue-600 dark:text-blue-400">
                  {job.remainingTrials.toLocaleString('en-US')}
                </span>
              </div>
              <div
                className={`rounded-md border px-2 py-1 flex items-center justify-between gap-1 ${
                  isDark ? 'border-slate-800 bg-slate-950/70' : 'border-slate-200 bg-white/80'
                }`}
              >
                <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                  <Clock className="w-3 h-3 shrink-0" />
                  <span>باقی‌مانده:</span>
                </span>
                <span className="font-bold text-emerald-600 dark:text-emerald-400 truncate">
                  {formatPersianEta(job.etaSec)}
                </span>
              </div>
              <div
                className={`rounded-md border px-2 py-1 flex items-center justify-between gap-1 ${
                  isDark ? 'border-slate-800 bg-slate-950/70' : 'border-slate-200 bg-white/80'
                }`}
              >
                <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                  <Gauge className="w-3 h-3 shrink-0" />
                  <span>سرعت:</span>
                </span>
                <span dir="ltr" className="font-mono-num font-bold">
                  {job.trialsPerSec > 0 ? `${job.trialsPerSec.toFixed(1)}/s` : '...'}
                  {job.workerThreadsUsed && job.workerThreadsUsed > 1 ? ` · ${job.workerThreadsUsed}c` : ''}
                </span>
              </div>
            </div>
          )}

          {isRunning && (
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              {job.workerThreadsUsed && job.workerThreadsUsed > 1
                ? `در حال پردازش موازی روی ${job.workerThreadsUsed} هسته از ${job.detectedCpuCores ?? job.workerThreadsUsed} هسته سرور — حتی اگر مرورگر را ببندید، بهینه‌سازی ادامه می‌یابد.`
                : 'حتی اگر مرورگر را ببندید، بهینه‌سازی روی سرور ادامه می‌یابد و در بازگشت بعدی یا هنگام توقف، بهترین حالت خودکار اعمال می‌شود.'}
            </p>
          )}

          {/* Telegram Delivery Status */}
          {job.telegramStatus?.enabled && job.telegramStatus.sent && (
            <div
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[10.5px] font-medium ${
                job.telegramStatus.ok
                  ? 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                  : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
              }`}
            >
              <Send className="w-3 h-3 shrink-0" />
              <span>
                {job.telegramStatus.ok
                  ? 'گزارش بهینه‌سازی با موفقیت به تلگرام ارسال شد ✓'
                  : `ارسال تلگرام ناموفق بود: ${job.telegramStatus.error || 'خطای نامشخص'}`}
              </span>
            </div>
          )}

          {/* Best Result Highlight Card */}
          {job.bestResult && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-bold text-emerald-700 dark:text-emerald-300">
                  <Trophy className="w-3.5 h-3.5 text-amber-500" />
                  بهترین نتیجه پیدا شده (تست #{job.bestResult.trialIndex})
                </span>
                <button
                  type="button"
                  onClick={() => applyTrialToStrategy(job.bestResult!, job.bestCode)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[10.5px] font-bold transition-colors cursor-pointer"
                >
                  {appliedTrialIdx === job.bestResult.trialIndex ? (
                    <>
                      <Check className="w-3 h-3" />
                      اعمال شد
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3 h-3" />
                      اعمال روی استراتژی
                    </>
                  )}
                </button>
              </div>

              <div className="grid grid-cols-5 gap-1.5 text-center" dir="ltr">
                <div className="rounded bg-white/70 dark:bg-slate-950/60 p-1">
                  <div className="text-[9px] text-slate-500">سود خالص</div>
                  <div
                    className={`text-[11px] font-mono-num font-bold ${
                      job.bestResult.netProfit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                    }`}
                  >
                    {job.bestResult.netProfit >= 0 ? '+' : ''}${job.bestResult.netProfit.toFixed(0)}
                  </div>
                </div>
                <div className="rounded bg-white/70 dark:bg-slate-950/60 p-1">
                  <div className="text-[9px] text-slate-500">وین‌ریت</div>
                  <div className="text-[11px] font-mono-num font-bold text-blue-600 dark:text-blue-400">
                    {job.bestResult.winRate.toFixed(1)}%
                  </div>
                </div>
                <div className="rounded bg-white/70 dark:bg-slate-950/60 p-1">
                  <div className="text-[9px] text-slate-500">ضریب سود</div>
                  <div className="text-[11px] font-mono-num font-bold">
                    {job.bestResult.profitFactor >= 999 ? '∞' : job.bestResult.profitFactor.toFixed(2)}
                  </div>
                </div>
                <div className="rounded bg-white/70 dark:bg-slate-950/60 p-1">
                  <div className="text-[9px] text-slate-500">دراوداون</div>
                  <div className="text-[11px] font-mono-num font-bold text-rose-500">
                    {job.bestResult.maxDrawdownPct.toFixed(1)}%
                  </div>
                </div>
                <div className="rounded bg-white/70 dark:bg-slate-950/60 p-1">
                  <div className="text-[9px] text-slate-500">R/R · معاملات</div>
                  <div className="text-[11px] font-mono-num font-bold">
                    {job.bestResult.payoffRatio.toFixed(2)} ({job.bestResult.totalTrades})
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-1 pt-0.5">
                {job.selectedParamMeta.map((pm) => (
                  <span
                    key={pm.id}
                    className="px-1.5 py-0.5 rounded bg-white/75 dark:bg-slate-950/75 border border-emerald-500/25 text-[10px] font-mono-num"
                  >
                    {pm.label}: <strong>{formatParamValue(job.bestResult?.params[pm.id])}</strong>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Top Results Sortable Table */}
          {sortedTopResults.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-bold text-slate-600 dark:text-slate-300">
                  نتایج برتر ({sortedTopResults.length} مورد از {job.totalStoredResults.toLocaleString('en-US')} تست)
                </span>
                <label className="inline-flex items-center gap-1 text-[10px] text-slate-500">
                  <ArrowUpDown className="w-3 h-3" />
                  <select
                    value={sortKey}
                    onChange={(e) => setSortKey(e.target.value as ResultSortKey)}
                    className={`px-1.5 py-0.5 rounded border text-[10px] outline-none ${inputClass}`}
                  >
                    <option value="score">رتبه هدف</option>
                    <option value="netProfit">سود خالص</option>
                    <option value="winRate">وین‌ریت</option>
                    <option value="profitFactor">ضریب سود</option>
                    <option value="payoffRatio">نسبت سود به زیان</option>
                    <option value="maxDrawdownPct">کمترین دراوداون</option>
                  </select>
                </label>
              </div>

              <div className="max-h-[190px] overflow-y-auto space-y-1">
                {sortedTopResults.slice(0, 15).map((r, i) => (
                  <div
                    key={r.trialIndex}
                    className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-md border text-[10.5px] ${
                      isDark
                        ? 'border-slate-800 bg-slate-950/60 hover:border-blue-500/45'
                        : 'border-slate-200 bg-white hover:border-blue-400'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2 font-mono-num" dir="ltr">
                        <span className="text-[10px] text-slate-400">#{i + 1}</span>
                        <span
                          className={`font-bold ${
                            r.netProfit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                          }`}
                        >
                          {r.netProfit >= 0 ? '+' : ''}${r.netProfit.toFixed(0)} ({r.netProfitPct.toFixed(1)}%)
                        </span>
                        <span className="text-blue-600 dark:text-blue-400">WR {r.winRate.toFixed(0)}%</span>
                        <span>PF {r.profitFactor >= 999 ? '∞' : r.profitFactor.toFixed(2)}</span>
                        <span className="text-rose-500">DD {r.maxDrawdownPct.toFixed(1)}%</span>
                        <span className="text-slate-400">({r.totalTrades})</span>
                      </div>
                      <div className="text-[9.5px] text-slate-500 dark:text-slate-400 truncate">
                        {job.selectedParamMeta
                          .map((pm) => `${pm.label}=${formatParamValue(r.params[pm.id])}`)
                          .join(' · ')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => applyTrialToStrategy(r, r.trialIndex === job.bestResult?.trialIndex ? job.bestCode : null)}
                      className="px-2 py-1 rounded bg-blue-600/15 hover:bg-blue-600 text-blue-600 dark:text-blue-300 hover:text-white text-[10px] font-bold transition-colors shrink-0 cursor-pointer"
                    >
                      {appliedTrialIdx === r.trialIndex ? '✓' : 'اعمال'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
