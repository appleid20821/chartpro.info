import type {
  BacktestSettings,
  EntryCandleDirection,
  EntryCandleFilterLogic,
  EntryCandleFilterRule,
  EntryCandleSizeMode,
} from '../types/market.ts';

export const ENTRY_CANDLE_MODE_OPTIONS: ReadonlyArray<{
  id: EntryCandleSizeMode;
  labelFa: string;
  shortEn: string;
}> = [
  { id: 'range', labelFa: 'کل کندل', shortEn: 'Range' },
  { id: 'body', labelFa: 'فقط بدنه', shortEn: 'Body' },
  { id: 'shadow', labelFa: 'کل شدو', shortEn: 'Shadow' },
  { id: 'upper_shadow', labelFa: 'شدو بالا', shortEn: 'UpWick' },
  { id: 'lower_shadow', labelFa: 'شدو پایین', shortEn: 'LoWick' },
];

export const ENTRY_CANDLE_DIR_OPTIONS: ReadonlyArray<{
  id: EntryCandleDirection;
  labelFa: string;
  shortEn: string;
}> = [
  { id: 'any', labelFa: 'همه', shortEn: '' },
  { id: 'bullish', labelFa: 'صعودی', shortEn: 'Bull' },
  { id: 'bearish', labelFa: 'نزولی', shortEn: 'Bear' },
];

export function normalizeEntryCandleMode(raw: unknown): EntryCandleSizeMode {
  if (
    raw === 'body' ||
    raw === 'shadow' ||
    raw === 'upper_shadow' ||
    raw === 'lower_shadow' ||
    raw === 'range'
  ) {
    return raw;
  }
  return 'range';
}

export function normalizeEntryCandleDirection(raw: unknown): EntryCandleDirection {
  if (raw === 'bullish' || raw === 'bearish' || raw === 'any') {
    return raw;
  }
  return 'any';
}

export function normalizeEntryCandleFilterLogic(raw: unknown): EntryCandleFilterLogic {
  return raw === 'all' ? 'all' : 'any';
}

function clampPct(raw: unknown, fallback = 2): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0.01, Math.min(100, n));
}

export function sanitizeEntryCandleFilterRules(
  rawRules: unknown,
  legacy?: {
    maxEntryCandleSizePct?: unknown;
    maxEntryCandleSizeMode?: unknown;
    maxEntryCandleDirection?: unknown;
  }
): EntryCandleFilterRule[] {
  if (Array.isArray(rawRules) && rawRules.length > 0) {
    const out: EntryCandleFilterRule[] = [];
    for (let i = 0; i < Math.min(rawRules.length, 10); i++) {
      const item = rawRules[i] as Record<string, unknown> | null | undefined;
      if (!item || typeof item !== 'object') continue;
      const id =
        typeof item.id === 'string' && item.id.trim().length > 0
          ? item.id.trim().slice(0, 40)
          : `rule-${i + 1}`;
      out.push({
        id,
        enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
        mode: normalizeEntryCandleMode(item.mode),
        maxPct: clampPct(item.maxPct, 2),
        direction: normalizeEntryCandleDirection(item.direction),
      });
    }
    if (out.length > 0) return out;
  }

  return [
    {
      id: 'rule-1',
      enabled: true,
      mode: normalizeEntryCandleMode(legacy?.maxEntryCandleSizeMode),
      maxPct: clampPct(legacy?.maxEntryCandleSizePct, 2),
      direction: normalizeEntryCandleDirection(legacy?.maxEntryCandleDirection),
    },
  ];
}

export function getEffectiveEntryCandleRules(
  settings: Partial<BacktestSettings> | null | undefined
): EntryCandleFilterRule[] {
  if (!settings) {
    return [
      {
        id: 'rule-1',
        enabled: true,
        mode: 'range',
        maxPct: 2,
        direction: 'any',
      },
    ];
  }
  return sanitizeEntryCandleFilterRules(settings.entryCandleFilterRules, {
    maxEntryCandleSizePct: settings.maxEntryCandleSizePct,
    maxEntryCandleSizeMode: settings.maxEntryCandleSizeMode,
    maxEntryCandleDirection: settings.maxEntryCandleDirection,
  });
}

export function getActiveEntryCandleRules(
  settings: Partial<BacktestSettings> | null | undefined
): EntryCandleFilterRule[] {
  if (!settings?.maxEntryCandleSizeEnabled) return [];
  return getEffectiveEntryCandleRules(settings).filter((r) => r.enabled && r.maxPct > 0);
}

export function createNextEntryCandleRule(existing: EntryCandleFilterRule[]): EntryCandleFilterRule {
  const usedModes = new Set(existing.map((r) => r.mode));
  let mode: EntryCandleSizeMode = 'shadow';
  let maxPct = 1;
  if (!usedModes.has('shadow')) {
    mode = 'shadow';
    maxPct = 1;
  } else if (!usedModes.has('body')) {
    mode = 'body';
    maxPct = 2;
  } else if (!usedModes.has('upper_shadow')) {
    mode = 'upper_shadow';
    maxPct = 1;
  } else if (!usedModes.has('lower_shadow')) {
    mode = 'lower_shadow';
    maxPct = 1;
  } else {
    mode = 'range';
    maxPct = 2;
  }

  const id = `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    enabled: true,
    mode,
    maxPct,
    direction: 'any',
  };
}

export function buildSettingsPatchWithCandleRules(
  settings: BacktestSettings,
  rules: EntryCandleFilterRule[],
  extra?: {
    enabled?: boolean;
    logic?: EntryCandleFilterLogic;
  }
): BacktestSettings {
  const normalized = rules.length > 0 ? rules : sanitizeEntryCandleFilterRules([], settings);
  const firstActive = normalized.find((r) => r.enabled) ?? normalized[0];
  return {
    ...settings,
    maxEntryCandleSizeEnabled:
      typeof extra?.enabled === 'boolean' ? extra.enabled : settings.maxEntryCandleSizeEnabled,
    entryCandleFilterRules: normalized,
    entryCandleFilterLogic:
      extra?.logic ?? normalizeEntryCandleFilterLogic(settings.entryCandleFilterLogic),
    maxEntryCandleSizeMode: firstActive.mode,
    maxEntryCandleSizePct: firstActive.maxPct,
    maxEntryCandleDirection: firstActive.direction,
  };
}

export function formatEntryCandleRuleFa(rule: EntryCandleFilterRule): string {
  const modeLabel =
    rule.mode === 'body'
      ? 'بدنه'
      : rule.mode === 'shadow'
        ? 'کل شدو'
        : rule.mode === 'upper_shadow'
          ? 'شدو بالا'
          : rule.mode === 'lower_shadow'
            ? 'شدو پایین'
            : 'کل کندل';
  const dirLabel =
    rule.direction === 'bullish'
      ? ' صعودی'
      : rule.direction === 'bearish'
        ? ' نزولی'
        : '';
  return `${modeLabel}${dirLabel} > ${rule.maxPct}%`;
}

export function formatEntryCandleRulesSummaryEn(
  settings: Partial<BacktestSettings> | null | undefined
): string | null {
  const active = getActiveEntryCandleRules(settings);
  if (active.length === 0) return null;
  const logic = normalizeEntryCandleFilterLogic(settings?.entryCandleFilterLogic);
  const parts = active.map((r) => {
    const modeTag =
      r.mode === 'body'
        ? 'Body'
        : r.mode === 'shadow'
          ? 'Shadow'
          : r.mode === 'upper_shadow'
            ? 'UpWick'
            : r.mode === 'lower_shadow'
              ? 'LoWick'
              : 'Range';
    const dirTag = r.direction === 'bullish' ? '[Bull]' : r.direction === 'bearish' ? '[Bear]' : '';
    return `${modeTag}${dirTag}≤${r.maxPct}%`;
  });
  return `Candle(${parts.join(logic === 'all' ? ' & ' : ' | ')})`;
}

export function serializeEntryCandleFilterSig(
  settings: Partial<BacktestSettings> | null | undefined
): string {
  const active = getActiveEntryCandleRules(settings);
  if (active.length === 0) return 'off';
  const logic = normalizeEntryCandleFilterLogic(settings?.entryCandleFilterLogic);
  return `${logic}:${active.map((r) => `${r.mode}/${r.maxPct}/${r.direction}`).join(',')}`;
}
