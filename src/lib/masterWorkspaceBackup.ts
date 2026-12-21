import { auth } from './firebase';
import type { SiteAppearanceConfig } from './siteTheme';
import type { ModularDockState } from '../components/ModularWorkspace';
import type { ChartStyleConfig } from './chartStylePrefs';
import type { BacktestSettings, MarketPair, Timeframe } from '../types/market';
import type { ActiveIndicatorConfig } from './technicalIndicators';
import type { PageMultiChartLayout, PagePanelTab } from './pageLayoutProfiles';
import type { ChartPaneConfig } from './multiChartWorkspace';

export interface OpenWindowsSnapshot {
  isFloatingPineOpen: boolean;
  isFloatingStrategySettingsOpen: boolean;
  isFloatingScriptCatalogOpen: boolean;
  isPriceAlertModalOpen: boolean;
  isChartStyleModalOpen: boolean;
  isIndicatorsModalOpen: boolean;
  floatingSettingsId: string | null;
  isTrendingOpen: boolean;
  isDexPlusOpen: boolean;
  isChatModalOpen: boolean;
  isProfilesModalOpen: boolean;
}

export interface TabFullLiveSnapshot {
  activePair: MarketPair;
  timeframe: Timeframe;
  historyLimit: number;
  script: string;
  appliedScript: string;
  activePresetId: string;
  activeSavedScriptId: string | null;
  activeCatalogScriptId: string | null;
  settings: BacktestSettings;
  backtestMode: 'chart' | 'range';
  activePanelTab: PagePanelTab;
  activeIndicators: ActiveIndicatorConfig[];
  chartStyle: ChartStyleConfig;
  multiChartLayout: PageMultiChartLayout;
  multiTileHeights: Record<number, number>;
  multiPanes?: ChartPaneConfig[];
  activePaneIndex?: number;
  dockState: ModularDockState;
  openWindows: OpenWindowsSnapshot;
}

export interface MasterBackupTabEntry {
  id: string;
  tabScopeId?: string;
  orderNumber: number;
  customTitle: string | null;
  isSleeping: boolean;
  appearanceOverride: SiteAppearanceConfig | null;
  activeProfileId: string | null;
  pairLabel: string;
  timeframe: string;
  liveSnapshot: TabFullLiveSnapshot | null;
}

export interface MasterBackupSummary {
  tabsCount: number;
  drawingsCount: number;
  alertsCount: number;
  scriptsCount: number;
  openWindowsCount: number;
}

export interface MasterWorkspaceBackup {
  id: string;
  version: 1;
  name: string;
  createdAt: number;
  updatedAt: number;
  activeTabId: string;
  nextOrder: number;
  globalAppearance: SiteAppearanceConfig;
  tabs: MasterBackupTabEntry[];
  storageEntries: Record<string, string>;
  summary: MasterBackupSummary;
}

export const MASTER_BACKUPS_STORAGE_KEY = 'ethlab_master_backups_v1';
export const MASTER_BACKUPS_OWNER_STORAGE_KEY = 'ethlab_master_backups_owner_v1';

// Never capture or overwrite master backup archive itself or user auth/wallet session credentials
const EXCLUDED_STORAGE_KEYS = new Set<string>([
  MASTER_BACKUPS_STORAGE_KEY,
  MASTER_BACKUPS_OWNER_STORAGE_KEY,
  'ethlab_wallet_address',
  'ethlab_wallet_token',
  'ethlab_wallet_signature',
  'ethlab_session_token',
]);

function isBackupManagedStorageKey(key: string): boolean {
  if (!key.startsWith('ethlab_')) return false;
  if (EXCLUDED_STORAGE_KEYS.has(key)) return false;
  if (key.startsWith('ethlab_wallet_session') || key.startsWith('ethlab_auth_')) return false;
  return true;
}

export function captureAllWorkspaceStorageEntries(): Record<string, string> {
  const entries: Record<string, string> = {};
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key || !isBackupManagedStorageKey(key)) continue;
      const val = window.localStorage.getItem(key);
      if (typeof val === 'string') {
        entries[key] = val;
      }
    }
  } catch {
    // ignore storage access errors
  }
  return entries;
}

export function restoreAllWorkspaceStorageEntries(entries: Record<string, string>): void {
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && isBackupManagedStorageKey(key) && !(key in entries)) {
        keysToRemove.push(key);
      }
    }
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
    for (const [k, v] of Object.entries(entries)) {
      if (!isBackupManagedStorageKey(k) || typeof v !== 'string') continue;
      window.localStorage.setItem(k, v);
    }
  } catch {
    // ignore storage quota errors
  }
}

export function computeMasterBackupSummary(
  tabs: MasterBackupTabEntry[],
  storageEntries: Record<string, string>
): MasterBackupSummary {
  let drawingsCount = 0;
  let alertsCount = 0;
  let scriptsCount = 0;
  let openWindowsCount = 0;

  for (const [key, raw] of Object.entries(storageEntries)) {
    try {
      if (key.startsWith('ethlab_drawings_v1_')) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) drawingsCount += arr.length;
      } else if (key.startsWith('ethlab_price_alerts_v1_')) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) alertsCount += arr.length;
      } else if (key.includes('_scripts')) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) scriptsCount += arr.length;
      }
    } catch {
      // ignore malformed json
    }
  }

  for (const tab of tabs) {
    const w = tab.liveSnapshot?.openWindows;
    if (!w) continue;
    if (w.isFloatingPineOpen) openWindowsCount++;
    if (w.isFloatingStrategySettingsOpen) openWindowsCount++;
    if (w.isFloatingScriptCatalogOpen) openWindowsCount++;
    if (w.isPriceAlertModalOpen) openWindowsCount++;
    if (w.isChartStyleModalOpen) openWindowsCount++;
    if (w.isIndicatorsModalOpen) openWindowsCount++;
    if (w.floatingSettingsId) openWindowsCount++;
    if (w.isTrendingOpen) openWindowsCount++;
    if (w.isDexPlusOpen) openWindowsCount++;
    if (w.isChatModalOpen) openWindowsCount++;
    if (w.isProfilesModalOpen) openWindowsCount++;
  }

  return {
    tabsCount: tabs.length,
    drawingsCount,
    alertsCount,
    scriptsCount,
    openWindowsCount,
  };
}

export function loadMasterWorkspaceBackups(): MasterWorkspaceBackup[] {
  try {
    const raw = window.localStorage.getItem(MASTER_BACKUPS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (b): b is MasterWorkspaceBackup =>
          Boolean(b) &&
          typeof b === 'object' &&
          typeof b.id === 'string' &&
          typeof b.name === 'string' &&
          Array.isArray(b.tabs) &&
          Boolean(b.storageEntries)
      )
      .slice(0, 20);
  } catch {
    return [];
  }
}

export function saveMasterWorkspaceBackups(backups: MasterWorkspaceBackup[]): boolean {
  try {
    window.localStorage.setItem(
      MASTER_BACKUPS_STORAGE_KEY,
      JSON.stringify(backups.slice(0, 20))
    );
    return true;
  } catch {
    // If quota exceeded due to many large backups, try keeping the most recent ones
    try {
      window.localStorage.setItem(
        MASTER_BACKUPS_STORAGE_KEY,
        JSON.stringify(backups.slice(0, 6))
      );
      return true;
    } catch {
      return false;
    }
  }
}

export function parseImportedMasterBackup(jsonText: string): MasterWorkspaceBackup | null {
  try {
    const parsed = JSON.parse(jsonText) as Partial<MasterWorkspaceBackup>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !Array.isArray(parsed.tabs) ||
      parsed.tabs.length === 0 ||
      !parsed.storageEntries ||
      typeof parsed.storageEntries !== 'object'
    ) {
      return null;
    }
    const now = Date.now();
    const tabs = parsed.tabs as MasterBackupTabEntry[];
    const storageEntries = parsed.storageEntries as Record<string, string>;
    return {
      id: `mbk_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      version: 1,
      name:
        typeof parsed.name === 'string' && parsed.name.trim()
          ? parsed.name.trim().slice(0, 60)
          : 'بکاپ واردشده',
      createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : now,
      updatedAt: now,
      activeTabId:
        typeof parsed.activeTabId === 'string' ? parsed.activeTabId : tabs[0].id,
      nextOrder:
        typeof parsed.nextOrder === 'number' && parsed.nextOrder > tabs.length
          ? parsed.nextOrder
          : tabs.length + 1,
      globalAppearance: parsed.globalAppearance ?? {
        themeId: 'midnight',
        layoutId: 'split_left',
      },
      tabs,
      storageEntries,
      summary: computeMasterBackupSummary(tabs, storageEntries),
    };
  } catch {
    return null;
  }
}

export function loadMasterBackupsOwnerEmail(): string | null {
  try {
    const raw = window.localStorage.getItem(MASTER_BACKUPS_OWNER_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

export function saveMasterBackupsOwnerEmail(email: string | null): void {
  try {
    if (!email || !email.trim()) {
      window.localStorage.removeItem(MASTER_BACKUPS_OWNER_STORAGE_KEY);
    } else {
      window.localStorage.setItem(MASTER_BACKUPS_OWNER_STORAGE_KEY, email.trim().toLowerCase());
    }
  } catch {
    // ignore storage errors
  }
}

export interface ServerMasterBackupsListResponse {
  ok: boolean;
  authenticated: boolean;
  email: string | null;
  backups: MasterWorkspaceBackup[];
}

async function buildMasterBackupAuthHeaders(isMutation: boolean): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (isMutation) {
    headers['Content-Type'] = 'application/json';
    headers['X-Requested-With'] = 'ETHLab';
  }
  try {
    const fbUser = auth.currentUser;
    if (fbUser) {
      const idToken = await fbUser.getIdToken();
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }
    }
  } catch {
    // fallback to server session cookie
  }
  return headers;
}

async function parseJsonResponse<T>(res: Response): Promise<T & { error?: string }> {
  try {
    return (await res.json()) as T & { error?: string };
  } catch {
    return {} as T & { error?: string };
  }
}

export async function apiGetServerMasterBackups(): Promise<ServerMasterBackupsListResponse> {
  const headers = await buildMasterBackupAuthHeaders(false);
  const res = await fetch('/api/workspace/master-backups', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonResponse<ServerMasterBackupsListResponse>(res);
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'خطا در دریافت بکاپ‌های ذخیره کلی از سرور.');
  }
  return {
    ok: true,
    authenticated: Boolean(data.authenticated),
    email: typeof data.email === 'string' && data.email ? data.email : null,
    backups: Array.isArray(data.backups) ? data.backups : [],
  };
}

export async function apiSaveServerMasterBackup(
  backup: MasterWorkspaceBackup
): Promise<{ ok: boolean; backup?: MasterWorkspaceBackup; error?: string }> {
  try {
    const headers = await buildMasterBackupAuthHeaders(true);
    const res = await fetch(`/api/workspace/master-backups/${encodeURIComponent(backup.id)}`, {
      method: 'PUT',
      credentials: 'include',
      headers,
      body: JSON.stringify(backup),
    });
    const data = await parseJsonResponse<{ ok?: boolean; backup?: MasterWorkspaceBackup }>(res);
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'ذخیره بکاپ کلی روی سرور ناموفق بود.' };
    }
    return { ok: true, backup: data.backup || backup };
  } catch {
    return { ok: false, error: 'ارتباط با سرور برای ذخیره بکاپ کلی برقرار نشد.' };
  }
}

export async function apiRenameServerMasterBackup(
  backupId: string,
  name: string
): Promise<{ ok: boolean; updatedAt?: number; error?: string }> {
  try {
    const headers = await buildMasterBackupAuthHeaders(true);
    const res = await fetch(`/api/workspace/master-backups/${encodeURIComponent(backupId)}`, {
      method: 'PATCH',
      credentials: 'include',
      headers,
      body: JSON.stringify({ name }),
    });
    const data = await parseJsonResponse<{ ok?: boolean; updatedAt?: number }>(res);
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'تغییر نام بکاپ روی سرور ناموفق بود.' };
    }
    return { ok: true, updatedAt: data.updatedAt };
  } catch {
    return { ok: false, error: 'ارتباط با سرور برقرار نشد.' };
  }
}

export async function apiDeleteServerMasterBackup(
  backupId: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const headers = await buildMasterBackupAuthHeaders(true);
    const res = await fetch(`/api/workspace/master-backups/${encodeURIComponent(backupId)}`, {
      method: 'DELETE',
      credentials: 'include',
      headers,
    });
    const data = await parseJsonResponse<{ ok?: boolean }>(res);
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'حذف بکاپ از سرور ناموفق بود.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'ارتباط با سرور برقرار نشد.' };
  }
}
