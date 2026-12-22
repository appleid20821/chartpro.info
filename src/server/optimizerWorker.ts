import { parentPort, workerData } from 'node:worker_threads';
import type { BacktestSettings } from '../types/market.ts';
import type {
  OptimizerObjective,
  OptimizerTrialResult,
  PineLibraryRecord,
} from '../types/access.ts';
import {
  applyPineParametersInCode,
  type DetectedPineParam,
} from '../lib/pineParams.ts';
import {
  runPineBacktestFromColumns,
  type SeriesColumns,
} from '../lib/pineEngine.ts';
import { setRuntimePineLibraries } from '../lib/pineLibraryRegistry.ts';

export interface WorkerMatchedParam {
  id: string;
  isRisk: boolean;
  detected?: DetectedPineParam;
}

export interface OptimizerWorkerInitData {
  workerId: number;
  candleSab: SharedArrayBuffer;
  candleCount: number;
  script: string;
  baseSettings: BacktestSettings;
  matchedParams: WorkerMatchedParam[];
  objective: OptimizerObjective;
  minTrades: number;
  pineLibraries: PineLibraryRecord[];
}

export interface OptimizerWorkerBatchItem {
  trialIndex: number;
  combo: Array<number | boolean | string>;
}

export interface OptimizerWorkerBatchMsg {
  type: 'batch';
  items: OptimizerWorkerBatchItem[];
}

export interface OptimizerWorkerStopMsg {
  type: 'stop';
}

export type OptimizerWorkerIncomingMsg = OptimizerWorkerBatchMsg | OptimizerWorkerStopMsg;

export interface OptimizerWorkerTrialOutcome {
  trialIndex: number;
  result: OptimizerTrialResult | null;
  patchedCode?: string;
}

export interface OptimizerWorkerReadyMsg {
  type: 'ready';
  workerId: number;
}

export interface OptimizerWorkerBatchDoneMsg {
  type: 'batch_done';
  workerId: number;
  outcomes: OptimizerWorkerTrialOutcome[];
}

export type OptimizerWorkerOutgoingMsg = OptimizerWorkerReadyMsg | OptimizerWorkerBatchDoneMsg;

function roundDecimal(v: number, digits = 4): number {
  if (!Number.isFinite(v)) return 0;
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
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
  }
}

function computeTrialScore(
  trial: Omit<OptimizerTrialResult, 'score'>,
  objective: OptimizerObjective,
  minTrades: number
): number {
  const meetsMin = trial.totalTrades >= minTrades;
  let primary = 0;
  if (objective === 'netProfit') primary = trial.netProfit;
  else if (objective === 'winRate') primary = trial.winRate;
  else if (objective === 'profitFactor') primary = Math.min(99, trial.profitFactor);
  else if (objective === 'payoffRatio') primary = Math.min(99, trial.payoffRatio);
  else if (objective === 'recoveryFactor') primary = Math.min(999, trial.recoveryFactor);
  if (!meetsMin) {
    return -1e9 + trial.totalTrades * 1000 + Math.max(-500, Math.min(500, primary));
  }
  return roundDecimal(primary, 4);
}

function isBetterTrial(a: OptimizerTrialResult, b: OptimizerTrialResult): boolean {
  if (a.score !== b.score) return a.score > b.score;
  if (a.netProfit !== b.netProfit) return a.netProfit > b.netProfit;
  if (a.profitFactor !== b.profitFactor) return a.profitFactor > b.profitFactor;
  if (a.maxDrawdownPct !== b.maxDrawdownPct) return a.maxDrawdownPct < b.maxDrawdownPct;
  return a.trialIndex < b.trialIndex;
}

if (parentPort && workerData) {
  const init = workerData as OptimizerWorkerInitData;
  if (Array.isArray(init.pineLibraries) && init.pineLibraries.length > 0) {
    setRuntimePineLibraries(init.pineLibraries);
  }

  // Zero-copy views directly over the shared candle buffer
  const n = init.candleCount;
  const strideBytes = n * Float64Array.BYTES_PER_ELEMENT;
  const columns: SeriesColumns = {
    times: new Float64Array(init.candleSab, 0, n),
    open: new Float64Array(init.candleSab, strideBytes * 1, n),
    high: new Float64Array(init.candleSab, strideBytes * 2, n),
    low: new Float64Array(init.candleSab, strideBytes * 3, n),
    close: new Float64Array(init.candleSab, strideBytes * 4, n),
    volume: new Float64Array(init.candleSab, strideBytes * 5, n),
  };

  let localBest: OptimizerTrialResult | null = null;

  parentPort.on('message', (msg: OptimizerWorkerIncomingMsg) => {
    if (!msg || msg.type === 'stop') {
      process.exit(0);
    }
    if (msg.type !== 'batch' || !Array.isArray(msg.items)) return;

    const outcomes: OptimizerWorkerTrialOutcome[] = [];
    for (const item of msg.items) {
      const pineUpdates: Array<{ param: DetectedPineParam; value: number | boolean | string }> = [];
      const trialSettings: BacktestSettings = { ...init.baseSettings };

      for (let pIdx = 0; pIdx < init.matchedParams.length; pIdx++) {
        const mp = init.matchedParams[pIdx];
        const val = item.combo[pIdx];
        if (mp.isRisk) {
          applyRiskOverrideToSettings(trialSettings, mp.id, val);
        } else if (mp.detected) {
          pineUpdates.push({ param: mp.detected, value: val });
        }
      }

      const patchedCode =
        pineUpdates.length > 0 ? applyPineParametersInCode(init.script, pineUpdates) : init.script;

      const bt = runPineBacktestFromColumns(patchedCode, columns, trialSettings, {
        includePlots: false,
        includeMarkers: false,
        maxTrades: 0,
      });

      if (bt.error) {
        outcomes.push({ trialIndex: item.trialIndex, result: null });
        continue;
      }

      const m = bt.metrics;
      const paramMap: Record<string, number | boolean | string> = {};
      for (let pIdx = 0; pIdx < init.matchedParams.length; pIdx++) {
        paramMap[init.matchedParams[pIdx].id] = item.combo[pIdx];
      }
      const recoveryFactor =
        m.maxDrawdown > 0
          ? roundDecimal(m.netProfit / m.maxDrawdown, 4)
          : m.netProfit > 0
            ? roundDecimal(m.netProfit / Math.max(1, trialSettings.initialCapital * 0.01), 4)
            : 0;

      const baseTrial: Omit<OptimizerTrialResult, 'score'> = {
        trialIndex: item.trialIndex,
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
        score: computeTrialScore(baseTrial, init.objective, init.minTrades),
      };

      // Only send patchedCode over IPC when this trial beats the worker's local best (saves 99% IPC traffic)
      let includeCode = false;
      if (!localBest || isBetterTrial(trialResult, localBest)) {
        localBest = trialResult;
        includeCode = true;
      }

      outcomes.push({
        trialIndex: item.trialIndex,
        result: trialResult,
        patchedCode: includeCode ? patchedCode : undefined,
      });
    }

    const reply: OptimizerWorkerBatchDoneMsg = {
      type: 'batch_done',
      workerId: init.workerId,
      outcomes,
    };
    parentPort?.postMessage(reply);
  });

  parentPort.postMessage({ type: 'ready', workerId: init.workerId });
}
