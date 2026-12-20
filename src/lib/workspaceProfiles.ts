import type { ActiveIndicatorConfig } from './technicalIndicators';
import type { BacktestSettings, MarketPair, Timeframe } from '../types/market';
import {
  extractStrategyNameFromPine,
  sanitizeActivePair,
  sanitizeScriptCode,
  sanitizeSettings,
  sanitizeTimeframe,
} from './userStorage';

export const MAX_PROFILE_NAME_LEN = 80;

export interface WorkspaceProfileStrategySnapshot {
  script: string;
  activeScriptId: string;
  strategyName: string;
  settings: BacktestSettings;
}

export interface WorkspaceProfileChartSnapshot {
  activePair: MarketPair;
  timeframe: Timeframe;
  historyLimit: number;
  showVolume: boolean;
  showIndicators: boolean;
  showMarkers: boolean;
  showForexSessions: boolean;
  selectedTimezone: string;
  activeIndicators: ActiveIndicatorConfig[];
}

export interface WorkspaceProfile {
  id: string;
  name: string;
  createdAtMs: number;
  updatedAtMs: number;
  strategy: WorkspaceProfileStrategySnapshot;
  chart: WorkspaceProfileChartSnapshot;
}

export interface WorkspaceProfilesBackupFile {
  format: 'ethlab_profiles_backup_v1';
  exportedAtMs: number;
  accountScope: string;
  profiles: WorkspaceProfile[];
}

const VALID_PROFILE_ID_RE = /^[a-zA-Z0-9_\-]{3,128}$/;

function getProfileScopePrefix(scopeKey: string): string {
  const safe = scopeKey.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128) || 'guest';
  return safe === 'guest' ? 'ethlab_guest' : `ethlab_acct_${safe}`;
}

export function generateProfileId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 14);
  return `prof_${Date.now().toString(36)}_${rand}`;
}

export function sanitizeProfileName(raw: unknown): string {
  const cleaned = String(raw ?? '').trim().slice(0, MAX_PROFILE_NAME_LEN);
  return cleaned.length > 0 ? cleaned : 'پروفایل بدون نام';
}

function sanitizeIndicatorsArray(raw: unknown): ActiveIndicatorConfig[] {
  if (!Array.isArray(raw)) return [];
  const out: ActiveIndicatorConfig[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<ActiveIndicatorConfig>;
    if (typeof obj.id !== 'string' || !obj.id.trim()) continue;
    const cleanId = obj.id.trim().slice(0, 80);
    if (seen.has(cleanId)) continue;
    seen.add(cleanId);
    const params: Record<string, number> = {};
    if (obj.params && typeof obj.params === 'object') {
      for (const [k, v] of Object.entries(obj.params)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        const num = Number(v);
        if (Number.isFinite(num)) params[k.slice(0, 40)] = num;
      }
    }
    const cleanItem: ActiveIndicatorConfig = {
      id: cleanId,
      visible: obj.visible !== false,
      params,
    };
    if (typeof obj.color === 'string' && obj.color.trim()) {
      cleanItem.color = obj.color.trim().slice(0, 32);
    }
    if (obj.lineWidth === 1 || obj.lineWidth === 2 || obj.lineWidth === 3 || obj.lineWidth === 4) {
      cleanItem.lineWidth = obj.lineWidth;
    }
    if (obj.lineStyle === 'solid' || obj.lineStyle === 'dashed' || obj.lineStyle === 'dotted') {
      cleanItem.lineStyle = obj.lineStyle;
    }
    if (typeof obj.customPineCode === 'string' && obj.customPineCode.length > 0) {
      cleanItem.customPineCode = obj.customPineCode.slice(0, 100_000);
    }
    out.push(cleanItem);
  }
  return out;
}

export function sanitizeWorkspaceProfile(
  raw: unknown,
  fallbackScript: string,
  fallbackSettings: BacktestSettings
): WorkspaceProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawStrategy = (obj.strategy && typeof obj.strategy === 'object'
    ? obj.strategy
    : {}) as Record<string, unknown>;
  const rawChart = (obj.chart && typeof obj.chart === 'object'
    ? obj.chart
    : {}) as Record<string, unknown>;

  const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
  const id = VALID_PROFILE_ID_RE.test(rawId) ? rawId : generateProfileId();
  const name = sanitizeProfileName(obj.name);
  const now = Date.now();
  const createdAtMs =
    typeof obj.createdAtMs === 'number' && Number.isFinite(obj.createdAtMs)
      ? obj.createdAtMs
      : now;
  const updatedAtMs =
    typeof obj.updatedAtMs === 'number' && Number.isFinite(obj.updatedAtMs)
      ? obj.updatedAtMs
      : createdAtMs;

  const script =
    typeof rawStrategy.script === 'string' && rawStrategy.script.trim().length > 0
      ? sanitizeScriptCode(rawStrategy.script)
      : fallbackScript;
  const activeScriptId =
    typeof rawStrategy.activeScriptId === 'string' ? rawStrategy.activeScriptId.slice(0, 128) : '';
  const strategyName =
    typeof rawStrategy.strategyName === 'string' && rawStrategy.strategyName.trim().length > 0
      ? rawStrategy.strategyName.trim().slice(0, 80)
      : extractStrategyNameFromPine(script);
  const settings = sanitizeSettings(
    rawStrategy.settings as Partial<BacktestSettings> | undefined,
    fallbackSettings
  );

  const historyLimitRaw = Number(rawChart.historyLimit);
  const historyLimit =
    Number.isFinite(historyLimitRaw) && historyLimitRaw >= 100 && historyLimitRaw <= 3_000_000
      ? Math.round(historyLimitRaw)
      : 1000;

  return {
    id,
    name,
    createdAtMs,
    updatedAtMs,
    strategy: {
      script,
      activeScriptId,
      strategyName,
      settings,
    },
    chart: {
      activePair: sanitizeActivePair(rawChart.activePair as Partial<MarketPair> | undefined),
      timeframe: sanitizeTimeframe(rawChart.timeframe),
      historyLimit,
      showVolume: Boolean(rawChart.showVolume),
      showIndicators: Boolean(rawChart.showIndicators),
      showMarkers: rawChart.showMarkers !== false,
      showForexSessions: Boolean(rawChart.showForexSessions),
      selectedTimezone:
        typeof rawChart.selectedTimezone === 'string' && rawChart.selectedTimezone.trim()
          ? rawChart.selectedTimezone.trim().slice(0, 48)
          : 'local',
      activeIndicators: sanitizeIndicatorsArray(rawChart.activeIndicators),
    },
  };
}

export function sanitizeWorkspaceProfilesList(
  rawList: unknown,
  fallbackScript: string,
  fallbackSettings: BacktestSettings
): WorkspaceProfile[] {
  if (!Array.isArray(rawList)) return [];
  const out: WorkspaceProfile[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    const clean = sanitizeWorkspaceProfile(item, fallbackScript, fallbackSettings);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    out.push(clean);
  }
  out.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  return out;
}

/**
 * Per-account unlimited local profiles storage (isolated by scopeKey: account ID, Gmail UID, wallet, or guest).
 */
export function readLocalProfiles(
  scopeKey: string,
  fallbackScript: string,
  fallbackSettings: BacktestSettings
): WorkspaceProfile[] {
  try {
    const key = `${getProfileScopePrefix(scopeKey)}_profiles_v1`;
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return sanitizeWorkspaceProfilesList(parsed, fallbackScript, fallbackSettings);
  } catch {
    return [];
  }
}

export function writeLocalProfiles(scopeKey: string, profiles: WorkspaceProfile[]): boolean {
  try {
    const key = `${getProfileScopePrefix(scopeKey)}_profiles_v1`;
    window.localStorage.setItem(key, JSON.stringify(profiles));
    return true;
  } catch {
    return false;
  }
}

export function readLocalActiveProfileId(scopeKey: string): string | null {
  try {
    const key = `${getProfileScopePrefix(scopeKey)}_active_profile_v1`;
    const raw = window.localStorage.getItem(key);
    return raw && VALID_PROFILE_ID_RE.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function writeLocalActiveProfileId(scopeKey: string, profileId: string | null): void {
  try {
    const key = `${getProfileScopePrefix(scopeKey)}_active_profile_v1`;
    if (profileId && VALID_PROFILE_ID_RE.test(profileId)) {
      window.localStorage.setItem(key, profileId);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

export function mergeProfilesLists(
  localList: WorkspaceProfile[],
  incomingList: WorkspaceProfile[]
): WorkspaceProfile[] {
  const byId = new Map<string, WorkspaceProfile>();
  for (const p of localList) {
    byId.set(p.id, p);
  }
  for (const p of incomingList) {
    const existing = byId.get(p.id);
    if (!existing || p.updatedAtMs >= existing.updatedAtMs) {
      byId.set(p.id, p);
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}

export interface SingleWorkspaceProfileBackupFile {
  format: 'ethlab_single_profile_backup_v1';
  exportedAtMs: number;
  accountScope: string;
  profile: WorkspaceProfile;
}

export function buildProfilesBackupPayload(
  scopeKey: string,
  profiles: WorkspaceProfile[]
): WorkspaceProfilesBackupFile {
  return {
    format: 'ethlab_profiles_backup_v1',
    exportedAtMs: Date.now(),
    accountScope: scopeKey.slice(0, 128),
    profiles,
  };
}

export function buildSingleProfileBackupPayload(
  scopeKey: string,
  profile: WorkspaceProfile
): SingleWorkspaceProfileBackupFile {
  return {
    format: 'ethlab_single_profile_backup_v1',
    exportedAtMs: Date.now(),
    accountScope: scopeKey.slice(0, 128),
    profile,
  };
}

export function appendSingleImportedProfile(
  localList: WorkspaceProfile[],
  incoming: WorkspaceProfile
): WorkspaceProfile[] {
  const hasIdCollision = localList.some((p) => p.id === incoming.id);
  const nextProfile: WorkspaceProfile = {
    ...incoming,
    id: hasIdCollision ? generateProfileId() : incoming.id,
    updatedAtMs: Date.now(),
  };
  return [nextProfile, ...localList];
}

export function parseProfilesBackupFile(
  rawJson: string,
  fallbackScript: string,
  fallbackSettings: BacktestSettings
): { mode: 'single' | 'all'; profiles: WorkspaceProfile[] } {
  const parsed = JSON.parse(rawJson) as unknown;
  if (Array.isArray(parsed)) {
    return {
      mode: 'all',
      profiles: sanitizeWorkspaceProfilesList(parsed, fallbackScript, fallbackSettings),
    };
  }
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (obj.profile && typeof obj.profile === 'object') {
      const clean = sanitizeWorkspaceProfile(obj.profile, fallbackScript, fallbackSettings);
      if (clean) {
        return { mode: 'single', profiles: [clean] };
      }
    }
    if (Array.isArray(obj.profiles)) {
      return {
        mode: 'all',
        profiles: sanitizeWorkspaceProfilesList(obj.profiles, fallbackScript, fallbackSettings),
      };
    }
    if (obj.strategy && typeof obj.strategy === 'object' && obj.chart && typeof obj.chart === 'object') {
      const clean = sanitizeWorkspaceProfile(obj, fallbackScript, fallbackSettings);
      if (clean) {
        return { mode: 'single', profiles: [clean] };
      }
    }
  }
  throw new Error('فرمت فایل بکاپ پروفایل معتبر نیست.');
}

export function parseProfilesBackupPayload(
  rawJson: string,
  fallbackScript: string,
  fallbackSettings: BacktestSettings
): WorkspaceProfile[] {
  return parseProfilesBackupFile(rawJson, fallbackScript, fallbackSettings).profiles;
}
