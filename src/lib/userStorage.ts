import type { User } from 'firebase/auth';
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { AdminSavedScriptRecord } from '../types/access';
import {
  DEFAULT_MARKET_PAIR,
  type BacktestSettings,
  type MarketPair,
  type Timeframe,
} from '../types/market';
import { auth, checkFirestoreReachable, db, handleFirestoreError, OperationType } from './firebase';
import {
  normalizeEntryCandleFilterLogic,
  sanitizeEntryCandleFilterRules,
} from './entryCandleFilter';
import { normalizeEntryFilters } from './entryFilters';
import { isValidLanguageCode, sanitizeLanguage, type LanguageCode } from './i18n/languages';

// Blueprint-synchronized validation constants (verbatim from firebase-blueprint.json)
export const MAX_UID_LEN = 128;
export const MAX_EMAIL_LEN = 254;
export const MAX_DISPLAY_NAME_LEN = 120;
export const MAX_PHOTO_URL_LEN = 500;
export const MAX_SCRIPT_NAME_LEN = 80;
export const MAX_SCRIPT_DESC_LEN = 300;
export const MAX_SCRIPT_CODE_LEN = 100000;
export const VALID_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;
export const VALID_TIMEFRAMES: readonly Timeframe[] = [
  '1s',
  '5s',
  '10s',
  '15s',
  '30s',
  '45s',
  '1m',
  '5m',
  '15m',
  '30m',
  '1h',
  '4h',
  '1d',
  '1w',
];

export interface SavedPineScript {
  id: string;
  name: string;
  description: string;
  code: string;
  createdAtMs: number;
  updatedAtMs: number;
  source: 'cloud' | 'local';
}

export interface PersistedWorkspace {
  activeScriptId: string;
  draftScript: string;
  timeframe: Timeframe;
  settings: BacktestSettings;
  activePair: MarketPair;
  language?: LanguageCode;
  updatedAtMs: number;
}

const LEGACY_SCRIPT_KEY = 'ethlab_pine_script_v1';
const LEGACY_SETTINGS_KEY = 'ethlab_bt_settings_v1';
const LEGACY_PAIR_KEY = 'ethlab_active_pair_v1';

function getScopePrefix(scopeKey: string): string {
  const safe = scopeKey.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 160) || 'guest';
  return safe === 'guest' ? 'ethlab_guest' : `ethlab_acct_${safe}`;
}

export function generateSafeScriptId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14);
  return `ps_${Date.now().toString(36)}_${rand}`;
}

export function extractStrategyNameFromPine(code: string): string {
  const match = code.match(/\b(?:strategy|indicator)\s*\(\s*["']([^"']+)["']/);
  if (match && match[1]?.trim()) {
    return match[1].trim().slice(0, MAX_SCRIPT_NAME_LEN);
  }
  return 'استراتژی سفارشی من';
}

export function sanitizeScriptName(name: string): string {
  const cleaned = name.trim().slice(0, MAX_SCRIPT_NAME_LEN);
  return cleaned.length > 0 ? cleaned : 'استراتژی بدون نام';
}

export function sanitizeScriptDescription(description: string): string {
  return (description || '').trim().slice(0, MAX_SCRIPT_DESC_LEN);
}

export function sanitizeScriptCode(code: string): string {
  const sliced = (code || '').slice(0, MAX_SCRIPT_CODE_LEN);
  return sliced.length > 0 ? sliced : '//@version=5\nstrategy("My Strategy", overlay=true)\n';
}

export function sanitizeTimeframe(tf: unknown): Timeframe {
  if (typeof tf === 'string' && (VALID_TIMEFRAMES as readonly string[]).includes(tf)) {
    return tf as Timeframe;
  }
  return '15m';
}

const VALID_TRAILING_TYPES = new Set(['percent', 'atr', 'swing', 'step', 'parabolic']);

export function sanitizeSettings(raw: Partial<BacktestSettings> | null | undefined, fallback: BacktestSettings): BacktestSettings {
  const clamp = (val: unknown, def: number, min: number, max: number) => {
    const n = typeof val === 'number' && Number.isFinite(val) ? val : def;
    return Math.min(max, Math.max(min, n));
  };
  const stopLossPct = clamp(raw?.stopLossPct, fallback.stopLossPct, 0, 100);
  const takeProfitPct = clamp(raw?.takeProfitPct, fallback.takeProfitPct, 0, 1000);
  const rawTrailType = typeof raw?.trailingStopType === 'string' && VALID_TRAILING_TYPES.has(raw.trailingStopType)
    ? (raw.trailingStopType as BacktestSettings['trailingStopType'])
    : (fallback.trailingStopType ?? 'percent');

  return {
    initialCapital: clamp(raw?.initialCapital, fallback.initialCapital, 0, 1_000_000_000),
    positionSizePct: clamp(raw?.positionSizePct, fallback.positionSizePct, 1, 100),
    positionSizeMode:
      raw?.positionSizeMode === 'fixed_usd' || raw?.positionSizeMode === 'percent'
        ? raw.positionSizeMode
        : (fallback.positionSizeMode ?? 'percent'),
    positionSizeUsd: clamp(raw?.positionSizeUsd, fallback.positionSizeUsd ?? 1000, 1, 1_000_000_000),
    compoundProfit:
      typeof raw?.compoundProfit === 'boolean'
        ? raw.compoundProfit
        : (fallback.compoundProfit ?? false),
    compoundProfitPct: Math.round(clamp(raw?.compoundProfitPct, fallback.compoundProfitPct ?? 100, 1, 100)),
    commissionPct: clamp(raw?.commissionPct, fallback.commissionPct, 0, 10),
    stopLossPct,
    takeProfitPct,
    allowShort:
      raw?.tradeDirection === 'long_only'
        ? false
        : raw?.tradeDirection === 'short_only' || raw?.tradeDirection === 'both'
          ? true
          : typeof raw?.allowShort === 'boolean'
            ? raw.allowShort
            : fallback.allowShort,
    tradeDirection:
      raw?.tradeDirection === 'long_only' ||
      raw?.tradeDirection === 'short_only' ||
      raw?.tradeDirection === 'both'
        ? raw.tradeDirection
        : typeof raw?.allowShort === 'boolean'
          ? raw.allowShort
            ? 'both'
            : 'long_only'
          : (fallback.tradeDirection ?? (fallback.allowShort ? 'both' : 'long_only')),
    ignoreOppositeSignalExit:
      typeof raw?.ignoreOppositeSignalExit === 'boolean'
        ? raw.ignoreOppositeSignalExit
        : (fallback.ignoreOppositeSignalExit ?? false),
    reverseSignals:
      typeof raw?.reverseSignals === 'boolean'
        ? raw.reverseSignals
        : (fallback.reverseSignals ?? false),
    stopLossEnabled:
      typeof raw?.stopLossEnabled === 'boolean'
        ? raw.stopLossEnabled
        : (fallback.stopLossEnabled ?? stopLossPct > 0),
    takeProfitEnabled:
      typeof raw?.takeProfitEnabled === 'boolean'
        ? raw.takeProfitEnabled
        : (fallback.takeProfitEnabled ?? takeProfitPct > 0),
    trailingStopEnabled:
      typeof raw?.trailingStopEnabled === 'boolean'
        ? raw.trailingStopEnabled
        : (fallback.trailingStopEnabled ?? false),
    trailingStopType: rawTrailType,
    trailingStopPct: clamp(raw?.trailingStopPct, fallback.trailingStopPct ?? 2.0, 0.01, 50),
    trailingActivationPct: clamp(raw?.trailingActivationPct, fallback.trailingActivationPct ?? 0, 0, 200),
    trailingAtrPeriod: Math.round(clamp(raw?.trailingAtrPeriod, fallback.trailingAtrPeriod ?? 14, 2, 200)),
    trailingAtrMult: clamp(raw?.trailingAtrMult, fallback.trailingAtrMult ?? 2.5, 0.2, 20),
    trailingSwingLookback: Math.round(clamp(raw?.trailingSwingLookback, fallback.trailingSwingLookback ?? 10, 2, 200)),
    trailingStepPct: clamp(raw?.trailingStepPct, fallback.trailingStepPct ?? 1.0, 0.01, 50),
    trailingSarStep: clamp(raw?.trailingSarStep, fallback.trailingSarStep ?? 0.02, 0.002, 0.2),
    trailingSarMax: clamp(raw?.trailingSarMax, fallback.trailingSarMax ?? 0.2, 0.02, 0.5),
    showRiskLevelsOnChart:
      typeof raw?.showRiskLevelsOnChart === 'boolean'
        ? raw.showRiskLevelsOnChart
        : (fallback.showRiskLevelsOnChart ?? false),
    liquidationEnabled:
      typeof raw?.liquidationEnabled === 'boolean'
        ? raw.liquidationEnabled
        : (fallback.liquidationEnabled ?? false),
    leverage: Math.round(clamp(raw?.leverage, fallback.leverage ?? 10, 1, 125)),
    marginMode:
      raw?.marginMode === 'cross' || raw?.marginMode === 'isolated'
        ? raw.marginMode
        : (fallback.marginMode ?? 'isolated'),
    entryPreCloseMs: Math.round(clamp(raw?.entryPreCloseMs, fallback.entryPreCloseMs ?? 0, 0, 15000)),
    maxEntryCandleSizeEnabled:
      typeof raw?.maxEntryCandleSizeEnabled === 'boolean'
        ? raw.maxEntryCandleSizeEnabled
        : (fallback.maxEntryCandleSizeEnabled ?? false),
    maxEntryCandleSizePct: clamp(
      raw?.maxEntryCandleSizePct,
      fallback.maxEntryCandleSizePct ?? 2.0,
      0.01,
      100
    ),
    maxEntryCandleSizeMode:
      raw?.maxEntryCandleSizeMode === 'body' ||
      raw?.maxEntryCandleSizeMode === 'range' ||
      raw?.maxEntryCandleSizeMode === 'shadow' ||
      raw?.maxEntryCandleSizeMode === 'upper_shadow' ||
      raw?.maxEntryCandleSizeMode === 'lower_shadow'
        ? raw.maxEntryCandleSizeMode
        : (fallback.maxEntryCandleSizeMode ?? 'range'),
    maxEntryCandleDirection:
      raw?.maxEntryCandleDirection === 'bullish' ||
      raw?.maxEntryCandleDirection === 'bearish' ||
      raw?.maxEntryCandleDirection === 'any'
        ? raw.maxEntryCandleDirection
        : (fallback.maxEntryCandleDirection ?? 'any'),
    entryCandleFilterRules: sanitizeEntryCandleFilterRules(
      Array.isArray(raw?.entryCandleFilterRules) && raw.entryCandleFilterRules.length > 0
        ? raw.entryCandleFilterRules
        : fallback.entryCandleFilterRules,
      {
        maxEntryCandleSizePct: raw?.maxEntryCandleSizePct ?? fallback.maxEntryCandleSizePct ?? 2.0,
        maxEntryCandleSizeMode: raw?.maxEntryCandleSizeMode ?? fallback.maxEntryCandleSizeMode ?? 'range',
        maxEntryCandleDirection: raw?.maxEntryCandleDirection ?? fallback.maxEntryCandleDirection ?? 'any',
      }
    ),
    entryCandleFilterLogic: normalizeEntryCandleFilterLogic(
      raw?.entryCandleFilterLogic ?? fallback.entryCandleFilterLogic
    ),
    entryFilters: normalizeEntryFilters(raw?.entryFilters, fallback.entryFilters),
  };
}

function toCloudBacktestSettings(s: BacktestSettings): Pick<
  BacktestSettings,
  'initialCapital' | 'positionSizePct' | 'commissionPct' | 'stopLossPct' | 'takeProfitPct' | 'allowShort'
> {
  return {
    initialCapital: s.initialCapital,
    positionSizePct: s.positionSizePct,
    commissionPct: s.commissionPct,
    stopLossPct: s.stopLossPct,
    takeProfitPct: s.takeProfitPct,
    allowShort: s.allowShort,
  };
}

export function sanitizeActivePair(pair: Partial<MarketPair> | null | undefined): MarketPair {
  const isForexById = typeof pair?.id === 'string' && pair.id.startsWith('forex:');
  const isMexcFuturesById = typeof pair?.id === 'string' && pair.id.startsWith('mexc_futures:');
  const isTabdealFuturesById = typeof pair?.id === 'string' && pair.id.startsWith('tabdeal_futures:');
  const isHyperliquidFuturesById = typeof pair?.id === 'string' && pair.id.startsWith('hyperliquid_futures:');
  const resolvedType =
    pair?.marketType === 'forex' || isForexById
      ? 'forex'
      : pair?.marketType === 'mexc_futures' || isMexcFuturesById
        ? 'mexc_futures'
        : pair?.marketType === 'tabdeal_futures' || isTabdealFuturesById
          ? 'tabdeal_futures'
          : pair?.marketType === 'hyperliquid_futures' || isHyperliquidFuturesById
            ? 'hyperliquid_futures'
            : pair?.marketType === 'dex'
              ? 'dex'
              : pair?.marketType === 'cex'
                ? 'cex'
                : null;

  if (!pair || !pair.id || !pair.displayPair || !resolvedType) {
    return {
      id: DEFAULT_MARKET_PAIR.id,
      marketType: DEFAULT_MARKET_PAIR.marketType,
      symbol: DEFAULT_MARKET_PAIR.symbol || 'ETHUSDT',
      displayPair: DEFAULT_MARKET_PAIR.displayPair,
      baseSymbol: DEFAULT_MARKET_PAIR.baseSymbol,
      quoteSymbol: DEFAULT_MARKET_PAIR.quoteSymbol,
    };
  }

  const out: MarketPair = {
    id: String(pair.id).slice(0, 180) || DEFAULT_MARKET_PAIR.id,
    marketType: resolvedType,
    symbol: String(pair.symbol || pair.baseSymbol || 'ETHUSDT').slice(0, 64),
    displayPair: String(pair.displayPair).slice(0, 80),
    baseSymbol: String(pair.baseSymbol || 'ETH').slice(0, 40),
    quoteSymbol: String(pair.quoteSymbol || 'USDT').slice(0, 40),
  };

  if (pair.chainId) out.chainId = String(pair.chainId).slice(0, 40);
  if (pair.chainLabel) out.chainLabel = String(pair.chainLabel).slice(0, 60);
  if (pair.dexLabel) out.dexLabel = String(pair.dexLabel).slice(0, 60);
  if (pair.pairAddress) out.pairAddress = String(pair.pairAddress).slice(0, 128);
  if (pair.baseAddress) out.baseAddress = String(pair.baseAddress).slice(0, 128);
  if (pair.quoteAddress) out.quoteAddress = String(pair.quoteAddress).slice(0, 128);
  if (pair.forexCategory) out.forexCategory = pair.forexCategory;
  if (pair.forexSource) out.forexSource = String(pair.forexSource).slice(0, 60);
  if (typeof pair.priceDecimals === 'number' && Number.isFinite(pair.priceDecimals)) {
    out.priceDecimals = pair.priceDecimals;
  }

  return out;
}

function toCloudActivePair(pair: MarketPair): Record<string, string> {
  const clean = sanitizeActivePair(pair);
  const out: Record<string, string> = {
    id: clean.id,
    // Keep Firestore rules compliant while preserving 'forex:' prefix in id for full round-trip restore
    marketType: clean.marketType === 'dex' ? 'dex' : 'cex',
    symbol: clean.symbol || clean.baseSymbol || 'ETHUSDT',
    displayPair: clean.displayPair,
    baseSymbol: clean.baseSymbol,
    quoteSymbol: clean.quoteSymbol,
  };
  if (clean.chainId) out.chainId = clean.chainId;
  if (clean.chainLabel) out.chainLabel = clean.chainLabel;
  if (clean.dexLabel) out.dexLabel = clean.dexLabel;
  if (clean.pairAddress) out.pairAddress = clean.pairAddress;
  if (clean.baseAddress) out.baseAddress = clean.baseAddress;
  if (clean.quoteAddress) out.quoteAddress = clean.quoteAddress;
  return out;
}

// ---------------------------------------------------------------------------
// Per-Account LocalStorage Helpers (isolated per Gmail UID or 'guest')
// ---------------------------------------------------------------------------

export function readLocalScripts(scopeKey: string): SavedPineScript[] {
  try {
    const key = `${getScopePrefix(scopeKey)}_scripts_v1`;
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is SavedPineScript => Boolean(item && typeof item.id === 'string' && typeof item.code === 'string'))
      .map((item) => ({
        id: VALID_ID_REGEX.test(item.id) ? item.id.slice(0, MAX_UID_LEN) : generateSafeScriptId(),
        name: sanitizeScriptName(String(item.name || '')),
        description: sanitizeScriptDescription(String(item.description || '')),
        code: sanitizeScriptCode(String(item.code || '')),
        createdAtMs: typeof item.createdAtMs === 'number' ? item.createdAtMs : Date.now(),
        updatedAtMs: typeof item.updatedAtMs === 'number' ? item.updatedAtMs : Date.now(),
        source: item.source === 'cloud' ? ('cloud' as const) : ('local' as const),
      }))
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } catch {
    return [];
  }
}

export function writeLocalScripts(scopeKey: string, scripts: SavedPineScript[]): void {
  try {
    const key = `${getScopePrefix(scopeKey)}_scripts_v1`;
    localStorage.setItem(key, JSON.stringify(scripts.slice(0, 100)));
  } catch {
    // ignore storage quota errors
  }
}

export function readLocalWorkspace(
  scopeKey: string,
  defaultScript: string,
  defaultSettings: BacktestSettings
): PersistedWorkspace | null {
  try {
    const key = `${getScopePrefix(scopeKey)}_workspace_v1`;
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedWorkspace>;
      return {
        activeScriptId: typeof parsed.activeScriptId === 'string' ? parsed.activeScriptId.slice(0, MAX_UID_LEN) : '',
        draftScript: typeof parsed.draftScript === 'string' && parsed.draftScript.length > 0
          ? parsed.draftScript.slice(0, MAX_SCRIPT_CODE_LEN)
          : defaultScript,
        timeframe: sanitizeTimeframe(parsed.timeframe),
        settings: sanitizeSettings(parsed.settings, defaultSettings),
        activePair: sanitizeActivePair(parsed.activePair),
        updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : Date.now(),
      };
    }

    // One-time fallback to legacy un-scoped keys ONLY for guest scope
    if (scopeKey === 'guest') {
      const legacyScript = localStorage.getItem(LEGACY_SCRIPT_KEY);
      const legacySettingsRaw = localStorage.getItem(LEGACY_SETTINGS_KEY);
      const legacyPairRaw = localStorage.getItem(LEGACY_PAIR_KEY);
      if (legacyScript || legacySettingsRaw || legacyPairRaw) {
        let parsedSettings: Partial<BacktestSettings> | null = null;
        let parsedPair: Partial<MarketPair> | null = null;
        try {
          if (legacySettingsRaw) parsedSettings = JSON.parse(legacySettingsRaw);
        } catch {
          // ignore
        }
        try {
          if (legacyPairRaw) parsedPair = JSON.parse(legacyPairRaw);
        } catch {
          // ignore
        }
        return {
          activeScriptId: '',
          draftScript: legacyScript ? legacyScript.slice(0, MAX_SCRIPT_CODE_LEN) : defaultScript,
          timeframe: '15m',
          settings: sanitizeSettings(parsedSettings, defaultSettings),
          activePair: sanitizeActivePair(parsedPair),
          updatedAtMs: Date.now(),
        };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

export function writeLocalWorkspace(scopeKey: string, workspace: PersistedWorkspace): void {
  try {
    const key = `${getScopePrefix(scopeKey)}_workspace_v1`;
    localStorage.setItem(key, JSON.stringify(workspace));
  } catch {
    // ignore storage quota errors
  }
}

export function readLocalLanguage(scopeKey: string): LanguageCode | null {
  try {
    const key = `${getScopePrefix(scopeKey)}_language_v1`;
    const raw = localStorage.getItem(key);
    if (isValidLanguageCode(raw)) return raw;
  } catch {
    // ignore storage errors
  }
  return null;
}

export function writeLocalLanguage(scopeKey: string, language: LanguageCode): void {
  try {
    const key = `${getScopePrefix(scopeKey)}_language_v1`;
    localStorage.setItem(key, sanitizeLanguage(language));
  } catch {
    // ignore storage quota errors
  }
}

// ---------------------------------------------------------------------------
// Firestore Per-Gmail Persistence Operations (Strictly Blueprint-Synchronized)
// ---------------------------------------------------------------------------

function tsToMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

export async function ensureUserProfile(user: User): Promise<void> {
  if (!user.uid || !user.email || !VALID_ID_REGEX.test(user.uid)) return;
  if (!(await checkFirestoreReachable())) return;
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const email = user.email.slice(0, MAX_EMAIL_LEN);
  const displayName = (user.displayName || email.split('@')[0] || 'User').slice(0, MAX_DISPLAY_NAME_LEN);
  const photoURL = (user.photoURL || '').slice(0, MAX_PHOTO_URL_LEN);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        email,
        displayName,
        photoURL,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = snap.data();
      // Skip no-op write if profile metadata did not change
      if (
        existingData.email !== email ||
        existingData.displayName !== displayName ||
        existingData.photoURL !== photoURL
      ) {
        await updateDoc(ref, {
          email,
          displayName,
          photoURL,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error: any) {
    const msg = error instanceof Error ? error.message : String(error);
    if (
      msg.includes('offline') ||
      msg.includes('timeout') ||
      msg.includes('unavailable') ||
      msg.includes('backend') ||
      msg.includes('Failed to get document')
    ) {
      console.warn('Firestore offline or unreachable during ensureUserProfile, operating in offline mode:', msg);
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadCloudUserLanguage(uid: string): Promise<LanguageCode | null> {
  if (!uid || !VALID_ID_REGEX.test(uid)) return null;
  if (!(await checkFirestoreReachable())) return null;
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    return isValidLanguageCode(d.language) ? d.language : null;
  } catch (error: any) {
    const msg = error instanceof Error ? error.message : String(error);
    if (
      msg.includes('offline') ||
      msg.includes('timeout') ||
      msg.includes('unavailable') ||
      msg.includes('backend') ||
      msg.includes('Failed to get document')
    ) {
      console.warn('Firestore offline or unreachable during loadCloudUserLanguage:', msg);
      return null;
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveCloudUserLanguage(uid: string, language: LanguageCode): Promise<void> {
  if (!uid || !VALID_ID_REGEX.test(uid)) return;
  if (!(await checkFirestoreReachable())) return;
  const path = `users/${uid}`;
  const cleanLang = sanitizeLanguage(language);
  try {
    await updateDoc(doc(db, 'users', uid), {
      language: cleanLang,
      updatedAt: serverTimestamp(),
    });
  } catch (error: any) {
    const msg = error instanceof Error ? error.message : String(error);
    if (
      msg.includes('offline') ||
      msg.includes('timeout') ||
      msg.includes('unavailable') ||
      msg.includes('backend') ||
      msg.includes('Failed to get document')
    ) {
      console.warn('Firestore offline or unreachable during saveCloudUserLanguage:', msg);
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeCloudPineScripts(
  uid: string,
  onScripts: (scripts: SavedPineScript[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = `users/${uid}/scripts`;
  let cancelled = false;
  let innerUnsub: (() => void) | null = null;

  void checkFirestoreReachable().then((reachable) => {
    if (cancelled || !reachable) return;

    const q = query(
      collection(db, 'users', uid, 'scripts'),
      where('ownerId', '==', uid),
      limit(50)
    );

    innerUnsub = onSnapshot(
      q,
      (snapshot) => {
        const list: SavedPineScript[] = snapshot.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            name: sanitizeScriptName(String(d.name || '')),
            description: sanitizeScriptDescription(String(d.description || '')),
            code: sanitizeScriptCode(String(d.code || '')),
            createdAtMs: tsToMs(d.createdAt),
            updatedAtMs: tsToMs(d.updatedAt),
            source: 'cloud',
          };
        });
        list.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        onScripts(list);
      },
      (error) => {
        const code = error && typeof error === 'object' && 'code' in error ? String((error as { code?: string }).code) : '';
        const msg = error instanceof Error ? error.message : String(error);
        if (code === 'unavailable' || msg.includes('offline') || msg.includes('unavailable')) {
          console.warn('Firestore temporarily unavailable during subscribeCloudPineScripts:', msg);
          return;
        }
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (wrapped) {
          if (onError && wrapped instanceof Error) {
            onError(wrapped);
          } else {
            throw wrapped;
          }
        }
      }
    );
  });

  return () => {
    cancelled = true;
    if (innerUnsub) {
      innerUnsub();
      innerUnsub = null;
    }
  };
}

export async function createCloudPineScript(
  uid: string,
  name: string,
  description: string,
  code: string,
  explicitId?: string
): Promise<SavedPineScript> {
  const scriptId =
    explicitId && VALID_ID_REGEX.test(explicitId) && explicitId.length <= MAX_UID_LEN
      ? explicitId
      : generateSafeScriptId();
  const path = `users/${uid}/scripts/${scriptId}`;
  const cleanName = sanitizeScriptName(name);
  const cleanDesc = sanitizeScriptDescription(description);
  const cleanCode = sanitizeScriptCode(code);

  try {
    await setDoc(doc(db, 'users', uid, 'scripts', scriptId), {
      ownerId: uid,
      name: cleanName,
      description: cleanDesc,
      code: cleanCode,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  const now = Date.now();
  return {
    id: scriptId,
    name: cleanName,
    description: cleanDesc,
    code: cleanCode,
    createdAtMs: now,
    updatedAtMs: now,
    source: 'cloud',
  };
}

export async function updateCloudPineScript(
  uid: string,
  scriptId: string,
  name: string,
  description: string,
  code: string
): Promise<void> {
  if (!VALID_ID_REGEX.test(scriptId)) {
    throw new Error('شناسه استراتژی نامعتبر است.');
  }
  const path = `users/${uid}/scripts/${scriptId}`;
  const cleanName = sanitizeScriptName(name);
  const cleanDesc = sanitizeScriptDescription(description);
  const cleanCode = sanitizeScriptCode(code);

  try {
    await updateDoc(doc(db, 'users', uid, 'scripts', scriptId), {
      name: cleanName,
      description: cleanDesc,
      code: cleanCode,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCloudPineScript(uid: string, scriptId: string): Promise<void> {
  if (!VALID_ID_REGEX.test(scriptId)) return;
  const path = `users/${uid}/scripts/${scriptId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'scripts', scriptId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadCloudWorkspace(
  uid: string,
  defaultScript: string,
  defaultSettings: BacktestSettings
): Promise<{ workspace: PersistedWorkspace | null; exists: boolean }> {
  if (!(await checkFirestoreReachable())) {
    return { workspace: null, exists: false };
  }
  const path = `users/${uid}/workspace/preferences`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'workspace', 'preferences'));
    if (!snap.exists()) {
      return { workspace: null, exists: false };
    }
    const d = snap.data();
    return {
      exists: true,
      workspace: {
        activeScriptId: typeof d.activeScriptId === 'string' ? d.activeScriptId.slice(0, MAX_UID_LEN) : '',
        draftScript: typeof d.draftScript === 'string' && d.draftScript.length > 0
          ? d.draftScript.slice(0, MAX_SCRIPT_CODE_LEN)
          : defaultScript,
        timeframe: sanitizeTimeframe(d.timeframe),
        settings: sanitizeSettings(d.settings, defaultSettings),
        activePair: sanitizeActivePair(d.activePair),
        updatedAtMs: tsToMs(d.updatedAt),
      },
    };
  } catch (error: any) {
    const msg = error instanceof Error ? error.message : String(error);
    if (
      msg.includes('offline') ||
      msg.includes('timeout') ||
      msg.includes('unavailable') ||
      msg.includes('backend') ||
      msg.includes('Failed to get document')
    ) {
      console.warn('Firestore offline or unreachable during loadCloudWorkspace:', msg);
      return { workspace: null, exists: false };
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveCloudWorkspace(
  uid: string,
  workspace: Omit<PersistedWorkspace, 'updatedAtMs'>,
  defaultSettings: BacktestSettings,
  knownExists: boolean
): Promise<boolean> {
  if (!(await checkFirestoreReachable())) {
    return knownExists;
  }
  const path = `users/${uid}/workspace/preferences`;
  const ref = doc(db, 'users', uid, 'workspace', 'preferences');
  const sanitizedFull = sanitizeSettings(workspace.settings, defaultSettings);
  const cleanPayload = {
    activeScriptId: String(workspace.activeScriptId || '').slice(0, MAX_UID_LEN),
    draftScript: String(workspace.draftScript || '').slice(0, MAX_SCRIPT_CODE_LEN),
    timeframe: sanitizeTimeframe(workspace.timeframe),
    settings: toCloudBacktestSettings(sanitizedFull),
    activePair: toCloudActivePair(workspace.activePair),
  };

  try {
    let exists = knownExists;
    if (!exists) {
      const snap = await getDoc(ref);
      exists = snap.exists();
    }

    if (!exists) {
      await setDoc(ref, {
        ownerId: uid,
        ...cleanPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return true;
    } else {
      await updateDoc(ref, {
        ...cleanPayload,
        updatedAt: serverTimestamp(),
      });
      return true;
    }
  } catch (error: any) {
    const msg = error instanceof Error ? error.message : String(error);
    if (
      msg.includes('offline') ||
      msg.includes('timeout') ||
      msg.includes('unavailable') ||
      msg.includes('backend') ||
      msg.includes('Failed to get document')
    ) {
      console.warn('Firestore offline or unreachable during saveCloudWorkspace:', msg);
      return false;
    }
    handleFirestoreError(error, knownExists ? OperationType.UPDATE : OperationType.WRITE, path);
  }
}

// ---------------------------------------------------------------------------
// Owner-Admin Cloud Helpers (Firestore rules strictly restrict to verified owner admin)
// ---------------------------------------------------------------------------

export async function loadAllCloudScriptsForAdmin(): Promise<AdminSavedScriptRecord[]> {
  if (!auth.currentUser) return [];
  if (!(await checkFirestoreReachable())) return [];
  try {
    const [scriptsSnap, usersSnap] = await Promise.all([
      getDocs(query(collectionGroup(db, 'scripts'), limit(200))),
      getDocs(query(collection(db, 'users'), limit(200))).catch(() => null),
    ]);

    const userMap = new Map<string, { email: string; displayName: string }>();
    if (usersSnap) {
      for (const uDoc of usersSnap.docs) {
        const d = uDoc.data();
        userMap.set(uDoc.id, {
          email: typeof d.email === 'string' ? d.email : '',
          displayName: typeof d.displayName === 'string' ? d.displayName : '',
        });
      }
    }

    const out: AdminSavedScriptRecord[] = [];
    for (const sDoc of scriptsSnap.docs) {
      const d = sDoc.data();
      const parentUserId = sDoc.ref.parent.parent?.id || '';
      const ownerId =
        typeof d.ownerId === 'string' && d.ownerId.length > 0 ? d.ownerId : parentUserId;
      const profile = userMap.get(ownerId);
      out.push({
        id: sDoc.id,
        name: sanitizeScriptName(String(d.name || '')),
        description: sanitizeScriptDescription(String(d.description || '')),
        code: sanitizeScriptCode(String(d.code || '')),
        ownerId: ownerId || 'unknown',
        ownerEmail: profile?.email || ownerId || 'Firebase User',
        ownerName: profile?.displayName || profile?.email?.split('@')[0] || 'کاربر ابری',
        source: 'cloud',
        createdAtMs: tsToMs(d.createdAt),
        updatedAtMs: tsToMs(d.updatedAt),
      });
    }

    out.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    return out;
  } catch {
    // Non-owner or wallet-only admins gracefully fall back to server scripts only
    return [];
  }
}

export async function deleteCloudScriptAsAdmin(ownerId: string, scriptId: string): Promise<void> {
  if (!VALID_ID_REGEX.test(ownerId) || !VALID_ID_REGEX.test(scriptId)) {
    throw new Error('شناسه اسکریپت ابری نامعتبر است.');
  }
  const path = `users/${ownerId}/scripts/${scriptId}`;
  try {
    await deleteDoc(doc(db, 'users', ownerId, 'scripts', scriptId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteCloudUserByEmailAsAdmin(email: string): Promise<void> {
  if (!auth.currentUser) return;
  const target = email.trim().toLowerCase();
  if (!target) return;
  try {
    const usersSnap = await getDocs(query(collection(db, 'users'), limit(200)));
    for (const uDoc of usersSnap.docs) {
      const d = uDoc.data();
      const docEmail = typeof d.email === 'string' ? d.email.trim().toLowerCase() : '';
      if (docEmail === target && uDoc.id !== auth.currentUser.uid) {
        await deleteDoc(doc(db, 'users', uDoc.id));
      }
    }
  } catch {
    // Best-effort cleanup for cloud profile; server deletion already succeeded
  }
}

