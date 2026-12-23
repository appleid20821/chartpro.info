import type {
  AtrVolatilityFilter,
  BacktestSettings,
  EntryFiltersConfig,
  PostSlCooldownFilter,
  PostWinAlertSkipFilter,
  SessionTimeFilter,
  TrendAdxFilter,
  VolumeRatioFilter,
} from '../types/market.ts';

export interface NormalizedEntryFiltersConfig {
  postSlCooldown: PostSlCooldownFilter;
  postWinAlertSkip: PostWinAlertSkipFilter;
  atrVolatility: AtrVolatilityFilter;
  volumeRatio: VolumeRatioFilter;
  sessionTime: SessionTimeFilter;
  trendAdx: TrendAdxFilter;
}

export const DEFAULT_ENTRY_FILTERS: NormalizedEntryFiltersConfig = {
  postSlCooldown: {
    enabled: false,
    consecutiveSlCount: 1,
    cooldownBars: 4,
  },
  postWinAlertSkip: {
    enabled: false,
    minProfitPct: 2,
    skipTradesCount: 1,
  },
  atrVolatility: {
    enabled: false,
    period: 14,
    minAtrPct: 0,
    maxAtrPct: 2.5,
  },
  volumeRatio: {
    enabled: false,
    maPeriod: 20,
    minRatio: 0.4,
    maxRatio: 2.5,
  },
  sessionTime: {
    enabled: false,
    mode: 'block',
    hoursUtc: [],
    daysUtc: [],
  },
  trendAdx: {
    enabled: false,
    emaEnabled: true,
    emaPeriod: 200,
    emaMode: 'with_trend',
    adxEnabled: true,
    adxPeriod: 14,
    minAdx: 0,
    maxAdx: 30,
  },
};

function clampNum(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeIntArray(raw: unknown, min: number, max: number): number[] {
  if (!Array.isArray(raw)) return [];
  const set = new Set<number>();
  for (const item of raw) {
    const n = Math.round(Number(item));
    if (Number.isFinite(n) && n >= min && n <= max) {
      set.add(n);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

export function normalizeEntryFilters(
  raw: unknown,
  fallback?: EntryFiltersConfig | null
): NormalizedEntryFiltersConfig {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const fb = (fallback && typeof fallback === 'object' ? fallback : {}) as Record<string, unknown>;

  const rawCd = (src.postSlCooldown ?? fb.postSlCooldown ?? {}) as Record<string, unknown>;
  const rawWinSkip = (src.postWinAlertSkip ?? fb.postWinAlertSkip ?? {}) as Record<string, unknown>;
  const rawAtr = (src.atrVolatility ?? fb.atrVolatility ?? {}) as Record<string, unknown>;
  const rawVol = (src.volumeRatio ?? fb.volumeRatio ?? {}) as Record<string, unknown>;
  const rawSess = (src.sessionTime ?? fb.sessionTime ?? {}) as Record<string, unknown>;
  const rawTrend = (src.trendAdx ?? fb.trendAdx ?? {}) as Record<string, unknown>;

  return {
    postSlCooldown: {
      enabled: Boolean(rawCd.enabled),
      consecutiveSlCount: Math.round(
        clampNum(rawCd.consecutiveSlCount, 1, 10, DEFAULT_ENTRY_FILTERS.postSlCooldown.consecutiveSlCount)
      ),
      cooldownBars: Math.round(
        clampNum(rawCd.cooldownBars, 1, 200, DEFAULT_ENTRY_FILTERS.postSlCooldown.cooldownBars)
      ),
    },
    postWinAlertSkip: {
      enabled: Boolean(rawWinSkip.enabled),
      minProfitPct: Math.round(
        clampNum(rawWinSkip.minProfitPct, 0.1, 1000, DEFAULT_ENTRY_FILTERS.postWinAlertSkip.minProfitPct) * 100
      ) / 100,
      skipTradesCount: Math.round(
        clampNum(rawWinSkip.skipTradesCount, 1, 50, DEFAULT_ENTRY_FILTERS.postWinAlertSkip.skipTradesCount)
      ),
    },
    atrVolatility: {
      enabled: Boolean(rawAtr.enabled),
      period: Math.round(clampNum(rawAtr.period, 2, 200, DEFAULT_ENTRY_FILTERS.atrVolatility.period)),
      minAtrPct: clampNum(rawAtr.minAtrPct, 0, 100, DEFAULT_ENTRY_FILTERS.atrVolatility.minAtrPct),
      maxAtrPct: clampNum(rawAtr.maxAtrPct, 0, 100, DEFAULT_ENTRY_FILTERS.atrVolatility.maxAtrPct),
    },
    volumeRatio: {
      enabled: Boolean(rawVol.enabled),
      maPeriod: Math.round(clampNum(rawVol.maPeriod, 2, 200, DEFAULT_ENTRY_FILTERS.volumeRatio.maPeriod)),
      minRatio: clampNum(rawVol.minRatio, 0, 50, DEFAULT_ENTRY_FILTERS.volumeRatio.minRatio),
      maxRatio: clampNum(rawVol.maxRatio, 0, 100, DEFAULT_ENTRY_FILTERS.volumeRatio.maxRatio),
    },
    sessionTime: {
      enabled: Boolean(rawSess.enabled),
      mode: rawSess.mode === 'allow' ? 'allow' : 'block',
      hoursUtc: sanitizeIntArray(rawSess.hoursUtc, 0, 23),
      daysUtc: sanitizeIntArray(rawSess.daysUtc, 0, 6),
    },
    trendAdx: {
      enabled: Boolean(rawTrend.enabled),
      emaEnabled:
        typeof rawTrend.emaEnabled === 'boolean'
          ? rawTrend.emaEnabled
          : DEFAULT_ENTRY_FILTERS.trendAdx.emaEnabled,
      emaPeriod: Math.round(
        clampNum(rawTrend.emaPeriod, 5, 500, DEFAULT_ENTRY_FILTERS.trendAdx.emaPeriod)
      ),
      emaMode: rawTrend.emaMode === 'counter_trend' ? 'counter_trend' : 'with_trend',
      adxEnabled:
        typeof rawTrend.adxEnabled === 'boolean'
          ? rawTrend.adxEnabled
          : DEFAULT_ENTRY_FILTERS.trendAdx.adxEnabled,
      adxPeriod: Math.round(
        clampNum(rawTrend.adxPeriod, 2, 100, DEFAULT_ENTRY_FILTERS.trendAdx.adxPeriod)
      ),
      minAdx: clampNum(rawTrend.minAdx, 0, 100, DEFAULT_ENTRY_FILTERS.trendAdx.minAdx),
      maxAdx: clampNum(rawTrend.maxAdx, 0, 100, DEFAULT_ENTRY_FILTERS.trendAdx.maxAdx),
    },
  };
}

export function countActiveEntryFilters(
  settings: Partial<BacktestSettings> | null | undefined
): number {
  const f = normalizeEntryFilters(settings?.entryFilters);
  let count = 0;
  if (f.postSlCooldown.enabled) count++;
  if (f.postWinAlertSkip.enabled) count++;
  if (f.atrVolatility.enabled && (f.atrVolatility.minAtrPct > 0 || f.atrVolatility.maxAtrPct > 0)) count++;
  if (f.volumeRatio.enabled && (f.volumeRatio.minRatio > 0 || f.volumeRatio.maxRatio > 0)) count++;
  if (f.sessionTime.enabled && (f.sessionTime.hoursUtc.length > 0 || f.sessionTime.daysUtc.length > 0)) count++;
  if (
    f.trendAdx.enabled &&
    (f.trendAdx.emaEnabled || (f.trendAdx.adxEnabled && (f.trendAdx.minAdx > 0 || f.trendAdx.maxAdx > 0)))
  ) {
    count++;
  }
  return count;
}

export function formatEntryFiltersSummaryEn(
  settings: Partial<BacktestSettings> | null | undefined
): string[] {
  const f = normalizeEntryFilters(settings?.entryFilters);
  const tags: string[] = [];

  if (f.postSlCooldown.enabled) {
    tags.push(`Cooldown(${f.postSlCooldown.consecutiveSlCount}SL→${f.postSlCooldown.cooldownBars}b)`);
  }
  if (f.postWinAlertSkip.enabled) {
    tags.push(`WinSkip(≥${f.postWinAlertSkip.minProfitPct}%→${f.postWinAlertSkip.skipTradesCount}t)`);
  }
  if (f.atrVolatility.enabled && (f.atrVolatility.minAtrPct > 0 || f.atrVolatility.maxAtrPct > 0)) {
    const bounds = [
      f.atrVolatility.minAtrPct > 0 ? `≥${f.atrVolatility.minAtrPct}%` : '',
      f.atrVolatility.maxAtrPct > 0 ? `≤${f.atrVolatility.maxAtrPct}%` : '',
    ]
      .filter(Boolean)
      .join('..');
    tags.push(`ATR(${f.atrVolatility.period})${bounds}`);
  }
  if (f.volumeRatio.enabled && (f.volumeRatio.minRatio > 0 || f.volumeRatio.maxRatio > 0)) {
    const bounds = [
      f.volumeRatio.minRatio > 0 ? `≥${f.volumeRatio.minRatio}x` : '',
      f.volumeRatio.maxRatio > 0 ? `≤${f.volumeRatio.maxRatio}x` : '',
    ]
      .filter(Boolean)
      .join('..');
    tags.push(`Vol(${f.volumeRatio.maPeriod})${bounds}`);
  }
  if (f.sessionTime.enabled && (f.sessionTime.hoursUtc.length > 0 || f.sessionTime.daysUtc.length > 0)) {
    const prefix = f.sessionTime.mode === 'allow' ? 'Allow' : 'Block';
    tags.push(`Time(${prefix} ${f.sessionTime.hoursUtc.length}h/${f.sessionTime.daysUtc.length}d)`);
  }
  if (f.trendAdx.enabled) {
    const parts: string[] = [];
    if (f.trendAdx.emaEnabled) {
      parts.push(`EMA${f.trendAdx.emaPeriod}${f.trendAdx.emaMode === 'counter_trend' ? 'Rev' : ''}`);
    }
    if (f.trendAdx.adxEnabled && (f.trendAdx.minAdx > 0 || f.trendAdx.maxAdx > 0)) {
      const b = [
        f.trendAdx.minAdx > 0 ? `≥${f.trendAdx.minAdx}` : '',
        f.trendAdx.maxAdx > 0 ? `≤${f.trendAdx.maxAdx}` : '',
      ]
        .filter(Boolean)
        .join('..');
      parts.push(`ADX(${f.trendAdx.adxPeriod})${b}`);
    }
    if (parts.length > 0) tags.push(parts.join('+'));
  }

  return tags;
}

export function formatEntryFiltersSummaryFa(
  settings: Partial<BacktestSettings> | null | undefined
): string[] {
  const f = normalizeEntryFilters(settings?.entryFilters);
  const items: string[] = [];

  if (f.postSlCooldown.enabled) {
    items.push(
      `کول‌داون ${f.postSlCooldown.cooldownBars} کندل بعد از ${f.postSlCooldown.consecutiveSlCount} استاپ‌لاس`
    );
  }
  if (f.postWinAlertSkip.enabled) {
    items.push(
      `اسکیپ آلارم ${f.postWinAlertSkip.skipTradesCount} معامله بعدی بعد از سود ≥${f.postWinAlertSkip.minProfitPct}%`
    );
  }
  if (f.atrVolatility.enabled && (f.atrVolatility.minAtrPct > 0 || f.atrVolatility.maxAtrPct > 0)) {
    const parts = [
      f.atrVolatility.minAtrPct > 0 ? `حداقل ${f.atrVolatility.minAtrPct}%` : '',
      f.atrVolatility.maxAtrPct > 0 ? `حداکثر ${f.atrVolatility.maxAtrPct}%` : '',
    ].filter(Boolean);
    items.push(`نوسان ATR(${f.atrVolatility.period}): ${parts.join(' تا ')}`);
  }
  if (f.volumeRatio.enabled && (f.volumeRatio.minRatio > 0 || f.volumeRatio.maxRatio > 0)) {
    const parts = [
      f.volumeRatio.minRatio > 0 ? `حداقل ${f.volumeRatio.minRatio}x` : '',
      f.volumeRatio.maxRatio > 0 ? `حداکثر ${f.volumeRatio.maxRatio}x` : '',
    ].filter(Boolean);
    items.push(`حجم نسبت به SMA(${f.volumeRatio.maPeriod}): ${parts.join(' تا ')}`);
  }
  if (f.sessionTime.enabled && (f.sessionTime.hoursUtc.length > 0 || f.sessionTime.daysUtc.length > 0)) {
    const modeFa = f.sessionTime.mode === 'allow' ? 'فقط مجاز در' : 'مسدود در';
    const pieces = [
      f.sessionTime.hoursUtc.length > 0 ? `${f.sessionTime.hoursUtc.length} ساعت UTC` : '',
      f.sessionTime.daysUtc.length > 0 ? `${f.sessionTime.daysUtc.length} روز هفته` : '',
    ].filter(Boolean);
    items.push(`زمان (${modeFa} ${pieces.join(' و ')})`);
  }
  if (f.trendAdx.enabled) {
    const parts: string[] = [];
    if (f.trendAdx.emaEnabled) {
      parts.push(
        `EMA(${f.trendAdx.emaPeriod}) ${f.trendAdx.emaMode === 'counter_trend' ? 'خلاف روند' : 'هم‌جهت روند'}`
      );
    }
    if (f.trendAdx.adxEnabled && (f.trendAdx.minAdx > 0 || f.trendAdx.maxAdx > 0)) {
      const adxParts = [
        f.trendAdx.minAdx > 0 ? `≥${f.trendAdx.minAdx}` : '',
        f.trendAdx.maxAdx > 0 ? `≤${f.trendAdx.maxAdx}` : '',
      ].filter(Boolean);
      parts.push(`ADX(${f.trendAdx.adxPeriod}) ${adxParts.join(' و ')}`);
    }
    if (parts.length > 0) items.push(`روند: ${parts.join(' + ')}`);
  }

  return items;
}

export function serializeEntryFiltersSig(
  settings: Partial<BacktestSettings> | null | undefined
): string {
  const f = normalizeEntryFilters(settings?.entryFilters);
  return [
    f.postSlCooldown.enabled
      ? `cd:${f.postSlCooldown.consecutiveSlCount}/${f.postSlCooldown.cooldownBars}`
      : 'cd:0',
    f.postWinAlertSkip.enabled
      ? `ws:${f.postWinAlertSkip.minProfitPct}/${f.postWinAlertSkip.skipTradesCount}`
      : 'ws:0',
    f.atrVolatility.enabled
      ? `atr:${f.atrVolatility.period}/${f.atrVolatility.minAtrPct}/${f.atrVolatility.maxAtrPct}`
      : 'atr:0',
    f.volumeRatio.enabled
      ? `vol:${f.volumeRatio.maPeriod}/${f.volumeRatio.minRatio}/${f.volumeRatio.maxRatio}`
      : 'vol:0',
    f.sessionTime.enabled
      ? `tm:${f.sessionTime.mode}/${f.sessionTime.hoursUtc.join(',')}/${f.sessionTime.daysUtc.join(',')}`
      : 'tm:0',
    f.trendAdx.enabled
      ? `tr:${f.trendAdx.emaEnabled ? `${f.trendAdx.emaPeriod}${f.trendAdx.emaMode[0]}` : '0'}/${f.trendAdx.adxEnabled ? `${f.trendAdx.adxPeriod}:${f.trendAdx.minAdx}-${f.trendAdx.maxAdx}` : '0'}`
      : 'tr:0',
  ].join(';');
}
