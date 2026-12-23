import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BellRing,
  CheckCircle2,
  Copy,
  Crown,
  Loader2,
  Moon,
  Palette,
  Play,
  Plus,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import App, {
  type WorkspaceTabAccessInfo,
  type WorkspaceTabMeta,
  type WorkspaceTabSeed,
} from '../App';
import {
  applySiteAppearanceToDocument,
  getSiteThemeById,
  loadSiteAppearance,
  saveSiteAppearance,
  type SiteAppearanceConfig,
} from '../lib/siteTheme';
import { SiteThemeModal } from './SiteThemeModal';
import { MasterBackupModal } from './MasterBackupModal';
import { MobileTabsSheet } from './MobileSheets';
import { CornerIptvPlayer } from './CornerIptvPlayer';
import { useViewportMode } from '../lib/mobileDetect';
import {
  cloneProfileSnapshot,
  createPageLayoutProfile,
  loadPageLayoutProfiles,
  savePageLayoutProfiles,
  type PageLayoutProfile,
  type TabPageController,
} from '../lib/pageLayoutProfiles';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../lib/firebase';
import {
  apiDeleteServerMasterBackup,
  apiGetServerMasterBackups,
  apiRenameServerMasterBackup,
  apiSaveServerMasterBackup,
  captureAllWorkspaceStorageEntries,
  computeMasterBackupSummary,
  loadMasterBackupsOwnerEmail,
  loadMasterWorkspaceBackups,
  parseImportedMasterBackup,
  restoreAllWorkspaceStorageEntries,
  saveMasterBackupsOwnerEmail,
  saveMasterWorkspaceBackups,
  type MasterBackupTabEntry,
  type MasterWorkspaceBackup,
  type TabFullLiveSnapshot,
} from '../lib/masterWorkspaceBackup';
import type { PriceAlert } from '../lib/priceAlerts';

type TabUnreadNotice = 'completed' | 'alert' | null;

interface WorkspaceTabItem {
  id: string;
  tabScopeId: string;
  orderNumber: number;
  customTitle: string | null;
  alertId?: string | null;
  isSleeping: boolean;
  unreadNotice: TabUnreadNotice;
  seed: WorkspaceTabSeed | null;
  appearanceOverride: SiteAppearanceConfig | null;
  activeProfileId: string | null;
  meta: WorkspaceTabMeta;
}

interface PersistedTabsPayload {
  activeTabId: string;
  nextOrder: number;
  tabs: Array<{
    id: string;
    tabScopeId?: string;
    orderNumber: number;
    customTitle: string | null;
    alertId?: string | null;
    isSleeping: boolean;
    seed: WorkspaceTabSeed | null;
    appearanceOverride?: SiteAppearanceConfig | null;
    activeProfileId?: string | null;
    meta: {
      pairLabel: string;
      timeframe: string;
      exchangeShortName?: string | null;
      exchangeLiveConnected?: boolean;
    };
  }>;
}

const TABS_STORAGE_KEY = 'ethlab_workspace_tabs_v1';
const DEFAULT_FREE_TAB_LIMIT = 2;
const DEFAULT_VIP_TAB_LIMIT = 5;

function createTabItem(
  orderNumber: number,
  seed: WorkspaceTabSeed | null = null,
  customTitle: string | null = null,
  appearanceOverride: SiteAppearanceConfig | null = null,
  activeProfileId: string | null = null,
  explicitTabScopeId?: string
): WorkspaceTabItem {
  const id = `ws_tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const tabScopeId =
    explicitTabScopeId && explicitTabScopeId.trim() ? explicitTabScopeId.trim() : id;
  return {
    id,
    tabScopeId,
    orderNumber,
    customTitle,
    isSleeping: false,
    unreadNotice: null,
    seed,
    appearanceOverride,
    activeProfileId,
    meta: {
      pairLabel: seed?.activePair?.displayPair || 'ETH / USDT',
      timeframe: seed?.timeframe || '15m',
      isBusy: false,
      activityLabel: null,
      latestAlertToastId: null,
      exchangeShortName: null,
      exchangeLiveConnected: false,
    },
  };
}

function loadInitialTabsState(): {
  tabs: WorkspaceTabItem[];
  activeTabId: string;
  nextOrder: number;
} {
  const baseAppearance = loadSiteAppearance();
  try {
    const raw = window.localStorage.getItem(TABS_STORAGE_KEY);
    if (!raw) {
      const first = createTabItem(1, null, null, { ...baseAppearance }, null, 'legacy');
      return { tabs: [first], activeTabId: first.id, nextOrder: 2 };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedTabsPayload>;
    if (!Array.isArray(parsed.tabs) || parsed.tabs.length === 0) {
      const first = createTabItem(1, null, null, { ...baseAppearance }, null, 'legacy');
      return { tabs: [first], activeTabId: first.id, nextOrder: 2 };
    }
    const restored: WorkspaceTabItem[] = parsed.tabs
      .slice(0, 30)
      .filter((t) => t && typeof t.id === 'string')
      .map((t, idx) => ({
        id: t.id,
        tabScopeId:
          typeof t.tabScopeId === 'string' && t.tabScopeId.trim()
            ? t.tabScopeId.trim().slice(0, 64)
            : idx === 0
              ? 'legacy'
              : t.id,
        orderNumber: typeof t.orderNumber === 'number' && t.orderNumber > 0 ? t.orderNumber : idx + 1,
        customTitle: typeof t.customTitle === 'string' && t.customTitle.trim() ? t.customTitle.slice(0, 40) : null,
        alertId: typeof t.alertId === 'string' && t.alertId.trim() ? t.alertId.trim().slice(0, 80) : null,
        isSleeping: Boolean(t.isSleeping),
        unreadNotice: null,
        seed: t.seed && typeof t.seed === 'object' ? t.seed : null,
        appearanceOverride:
          t.appearanceOverride &&
          typeof t.appearanceOverride === 'object' &&
          typeof t.appearanceOverride.themeId === 'string' &&
          typeof t.appearanceOverride.layoutId === 'string'
            ? t.appearanceOverride
            : { ...baseAppearance },
        activeProfileId: typeof t.activeProfileId === 'string' ? t.activeProfileId : null,
        meta: {
          pairLabel: t.meta?.pairLabel || t.seed?.activePair?.displayPair || 'ETH / USDT',
          timeframe: t.meta?.timeframe || t.seed?.timeframe || '15m',
          isBusy: false,
          activityLabel: null,
          latestAlertToastId: null,
          exchangeShortName: typeof t.meta?.exchangeShortName === 'string' ? t.meta.exchangeShortName : null,
          exchangeLiveConnected: Boolean(t.meta?.exchangeLiveConnected),
        },
      }));

    if (restored.length === 0) {
      const first = createTabItem(1, null, null, { ...baseAppearance }, null, 'legacy');
      return { tabs: [first], activeTabId: first.id, nextOrder: 2 };
    }

    const activeId =
      typeof parsed.activeTabId === 'string' && restored.some((t) => t.id === parsed.activeTabId)
        ? parsed.activeTabId
        : restored[0].id;

    // Ensure the restored active tab wakes up immediately
    const finalTabs = restored.map((t) => (t.id === activeId ? { ...t, isSleeping: false } : t));
    const maxOrder = Math.max(...finalTabs.map((t) => t.orderNumber), finalTabs.length);
    const nextOrder =
      typeof parsed.nextOrder === 'number' && parsed.nextOrder > maxOrder
        ? parsed.nextOrder
        : maxOrder + 1;

    return { tabs: finalTabs, activeTabId: activeId, nextOrder };
  } catch {
    const first = createTabItem(1, null, null, { ...baseAppearance }, null, 'legacy');
    return { tabs: [first], activeTabId: first.id, nextOrder: 2 };
  }
}

export const WorkspaceTabsShell: React.FC = () => {
  const initialState = useMemo(() => loadInitialTabsState(), []);
  const nextOrderRef = useRef(initialState.nextOrder);
  const [tabs, setTabs] = useState<WorkspaceTabItem[]>(initialState.tabs);
  const [activeTabId, setActiveTabId] = useState<string>(initialState.activeTabId);

  const { isMobileView, isMobileBrowserDetected, setPreference: setViewportPreference } =
    useViewportMode();
  const [isMobileTabsSheetOpen, setIsMobileTabsSheetOpen] = useState(false);

  // Site-wide default appearance + saved full-page layout profiles (loadable per tab)
  const [appearance, setAppearance] = useState<SiteAppearanceConfig>(() => loadSiteAppearance());
  const [isThemeModalOpen, setIsThemeModalOpen] = useState(false);
  const [isMasterBackupModalOpen, setIsMasterBackupModalOpen] = useState(false);
  const [isIptvOpen, setIsIptvOpen] = useState(false);
  const [masterBackups, setMasterBackups] = useState<MasterWorkspaceBackup[]>(() =>
    loadMasterWorkspaceBackups()
  );
  const [masterCloudState, setMasterCloudState] = useState<{
    authenticated: boolean;
    email: string | null;
    loading: boolean;
  }>({
    authenticated: false,
    email: null,
    loading: false,
  });
  const masterCloudAuthRef = useRef<{ authenticated: boolean; email: string | null }>({
    authenticated: false,
    email: null,
  });
  const masterBackupsRef = useRef<MasterWorkspaceBackup[]>(masterBackups);
  useEffect(() => {
    masterBackupsRef.current = masterBackups;
  }, [masterBackups]);
  const legacyMigratedOwnerRef = useRef<string | null>(null);
  const [restoreEpoch, setRestoreEpoch] = useState(0);
  const [pendingLiveRestores, setPendingLiveRestores] = useState<
    Record<string, TabFullLiveSnapshot>
  >({});
  const [masterBanner, setMasterBanner] = useState<string | null>(null);
  const [pageProfiles, setPageProfiles] = useState<PageLayoutProfile[]>(() =>
    loadPageLayoutProfiles()
  );
  const tabControllersRef = useRef<Map<string, TabPageController>>(new Map());
  const registerTabPageController = useCallback(
    (tabId: string, controller: TabPageController | null) => {
      if (controller) {
        tabControllersRef.current.set(tabId, controller);
      } else {
        tabControllersRef.current.delete(tabId);
      }
    },
    []
  );

  useEffect(() => {
    if (!masterBanner) return;
    const t = window.setTimeout(() => setMasterBanner(null), 3600);
    return () => window.clearTimeout(t);
  }, [masterBanner]);

  const [accessInfo, setAccessInfo] = useState<WorkspaceTabAccessInfo>({
    isAdmin: false,
    hasPremium: false,
    isGuest: true,
    freeMaxTabs: DEFAULT_FREE_TAB_LIMIT,
    vipMaxTabs: DEFAULT_VIP_TAB_LIMIT,
  });

  // Sync user's Global Save (Master Backups) with the server so logging in from any device restores them immediately
  const syncMasterBackupsFromServer = useCallback(async () => {
    setMasterCloudState((prev) => ({ ...prev, loading: true }));
    try {
      const res = await apiGetServerMasterBackups();
      masterCloudAuthRef.current = { authenticated: res.authenticated, email: res.email };
      setMasterCloudState({
        authenticated: res.authenticated,
        email: res.email,
        loading: false,
      });

      if (!res.authenticated || !res.email) {
        return;
      }

      const serverEmail = res.email.toLowerCase();
      const storedOwner = loadMasterBackupsOwnerEmail();
      const localList = masterBackupsRef.current;
      const serverList = res.backups;

      // Auto-migrate legacy pre-cloud local backups to the server the first time this account syncs on this browser
      if (!storedOwner && localList.length > 0 && legacyMigratedOwnerRef.current !== serverEmail) {
        legacyMigratedOwnerRef.current = serverEmail;
        const byId = new Map<string, MasterWorkspaceBackup>();
        for (const sb of serverList) byId.set(sb.id, sb);

        const toUpload: MasterWorkspaceBackup[] = [];
        for (const lb of localList) {
          const existing = byId.get(lb.id);
          if (!existing || lb.updatedAt > existing.updatedAt) {
            byId.set(lb.id, lb);
            toUpload.push(lb);
          }
        }

        const merged = Array.from(byId.values())
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 20);
        setMasterBackups(merged);
        saveMasterWorkspaceBackups(merged);
        saveMasterBackupsOwnerEmail(serverEmail);

        for (const item of toUpload.slice(0, 20)) {
          await apiSaveServerMasterBackup(item);
        }
        return;
      }

      // Server list is authoritative for this account across all devices
      saveMasterBackupsOwnerEmail(serverEmail);
      setMasterBackups(serverList);
      saveMasterWorkspaceBackups(serverList);
    } catch {
      setMasterCloudState((prev) => ({ ...prev, loading: false }));
    }
  }, []);

  // Re-sync whenever Firebase Auth state changes (login/logout) or on initial mount
  useEffect(() => {
    void syncMasterBackupsFromServer();
    const unsub = onAuthStateChanged(auth, () => {
      void syncMasterBackupsFromServer();
    });
    return () => unsub();
  }, [syncMasterBackupsFromServer]);

  // Re-sync when server-session / admin login status changes
  useEffect(() => {
    void syncMasterBackupsFromServer();
  }, [accessInfo.isGuest, accessInfo.isAdmin, accessInfo.hasPremium, syncMasterBackupsFromServer]);

  // Refresh from server whenever the user opens the Global Save modal
  useEffect(() => {
    if (isMasterBackupModalOpen) {
      void syncMasterBackupsFromServer();
    }
  }, [isMasterBackupModalOpen, syncMasterBackupsFromServer]);
  const [limitNotice, setLimitNotice] = useState<{
    message: string;
    canUpgrade: boolean;
  } | null>(null);
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState<string>('');
  const [externalUpgradeTrigger, setExternalUpgradeTrigger] = useState<{
    nonce: number;
    featureName: string;
  } | null>(null);

  const resolvedActiveTabId = useMemo(() => {
    if (activeTabId && tabs.some((t) => t.id === activeTabId)) return activeTabId;
    return tabs[0]?.id ?? '';
  }, [activeTabId, tabs]);

  const activeTabItem = useMemo(
    () => tabs.find((t) => t.id === resolvedActiveTabId) ?? tabs[0] ?? null,
    [tabs, resolvedActiveTabId]
  );

  const activeAppearance: SiteAppearanceConfig = activeTabItem?.appearanceOverride ?? appearance;

  const activeTabIdRef = useRef(resolvedActiveTabId);
  useEffect(() => {
    activeTabIdRef.current = resolvedActiveTabId;
  }, [resolvedActiveTabId]);

  // Apply active tab's theme & layout to <html> and persist base appearance
  const isDark = useMemo(
    () => getSiteThemeById(activeAppearance.themeId).mode === 'dark',
    [activeAppearance.themeId]
  );
  useEffect(() => {
    applySiteAppearanceToDocument(activeAppearance);
    const raf = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeAppearance]);

  useEffect(() => {
    saveSiteAppearance(appearance);
  }, [appearance]);

  useEffect(() => {
    savePageLayoutProfiles(pageProfiles);
  }, [pageProfiles]);

  // Persist workspace tabs session so refreshing restores all open tabs, titles, per-tab profiles, seeds & sleep states
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const payload: PersistedTabsPayload = {
          activeTabId: resolvedActiveTabId,
          nextOrder: nextOrderRef.current,
          tabs: tabs.map((t) => ({
            id: t.id,
            tabScopeId: t.tabScopeId,
            orderNumber: t.orderNumber,
            customTitle: t.customTitle,
            alertId: t.alertId ?? null,
            isSleeping: t.isSleeping,
            seed: t.seed,
            appearanceOverride: t.appearanceOverride,
            activeProfileId: t.activeProfileId,
            meta: {
              pairLabel: t.meta.pairLabel,
              timeframe: t.meta.timeframe,
              exchangeShortName: t.meta.exchangeShortName ?? null,
              exchangeLiveConnected: Boolean(t.meta.exchangeLiveConnected),
            },
          })),
        };
        window.localStorage.setItem(TABS_STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // ignore storage quota overflow (e.g., if a very large script exceeds quota)
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [tabs, resolvedActiveTabId]);

  // Trigger chart canvas resize smoothly whenever active tab changes
  useEffect(() => {
    if (!resolvedActiveTabId) return;
    const raf1 = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
    });
    const timer = window.setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 80);
    return () => {
      window.cancelAnimationFrame(raf1);
      window.clearTimeout(timer);
    };
  }, [resolvedActiveTabId]);

  const freeLimit = Math.max(1, accessInfo.freeMaxTabs || DEFAULT_FREE_TAB_LIMIT);
  const vipLimit = Math.max(1, accessInfo.vipMaxTabs || DEFAULT_VIP_TAB_LIMIT);
  const maxTabs = accessInfo.isAdmin ? Infinity : accessInfo.hasPremium ? vipLimit : freeLimit;
  const isAtLimit = Number.isFinite(maxTabs) && tabs.length >= maxTabs;

  useEffect(() => {
    if (!isAtLimit && limitNotice) {
      setLimitNotice(null);
    }
  }, [isAtLimit, limitNotice]);

  // Quick Dark/Light toggle inside App toolbar switches cleanly between dark & light themes
  const lastDarkThemeRef = useRef<SiteAppearanceConfig['themeId']>(
    isDark ? activeAppearance.themeId : 'midnight'
  );
  useEffect(() => {
    if (isDark) {
      lastDarkThemeRef.current = activeAppearance.themeId;
    }
  }, [isDark, activeAppearance.themeId]);

  const handleAppearanceChangeFromModal = useCallback(
    (next: SiteAppearanceConfig) => {
      // Apply theme/layout independently ONLY to the currently active tab; keep base appearance as default template for new tabs
      setTabs((prev) => {
        if (prev.length <= 1) {
          setAppearance(next);
        }
        return prev.map((t) =>
          t.id === activeTabIdRef.current
            ? { ...t, appearanceOverride: { ...next } }
            : t
        );
      });
    },
    []
  );

  const handleSaveNewPageProfile = useCallback(
    (name: string) => {
      const targetTabId = activeTabIdRef.current;
      const controller = tabControllersRef.current.get(targetTabId);
      if (!controller) return;
      const partial = controller.captureSnapshot();
      const created = createPageLayoutProfile(name, {
        ...partial,
        appearance: { ...activeAppearance },
      });
      setPageProfiles((prev) => [created, ...prev]);
      setTabs((prev) =>
        prev.map((t) =>
          t.id === targetTabId
            ? {
                ...t,
                appearanceOverride: { ...activeAppearance },
                activeProfileId: created.id,
              }
            : t
        )
      );
    },
    [activeAppearance]
  );

  const handleOverwritePageProfile = useCallback(
    (profileId: string) => {
      const targetTabId = activeTabIdRef.current;
      const controller = tabControllersRef.current.get(targetTabId);
      if (!controller) return;
      const partial = controller.captureSnapshot();
      const snapshot = cloneProfileSnapshot({
        ...partial,
        appearance: { ...activeAppearance },
      });
      setPageProfiles((prev) =>
        prev.map((p) =>
          p.id === profileId ? { ...p, updatedAt: Date.now(), snapshot } : p
        )
      );
      setTabs((prev) =>
        prev.map((t) =>
          t.id === targetTabId
            ? {
                ...t,
                appearanceOverride: { ...activeAppearance },
                activeProfileId: profileId,
              }
            : t
        )
      );
    },
    [activeAppearance]
  );

  const handleLoadPageProfileInActiveTab = useCallback(
    (profileId: string) => {
      const profile = pageProfiles.find((p) => p.id === profileId);
      if (!profile) return;
      const targetTabId = activeTabIdRef.current;
      const snapshot = cloneProfileSnapshot(profile.snapshot);
      // Apply independently ONLY to the currently active tab!
      setTabs((prev) =>
        prev.map((t) =>
          t.id === targetTabId
            ? {
                ...t,
                appearanceOverride: { ...snapshot.appearance },
                activeProfileId: profile.id,
              }
            : t
        )
      );
      const controller = tabControllersRef.current.get(targetTabId);
      controller?.applySnapshot(snapshot);
    },
    [pageProfiles]
  );

  const handleRenamePageProfile = useCallback((profileId: string, nextName: string) => {
    const cleaned = nextName.trim().slice(0, 50);
    if (!cleaned) return;
    setPageProfiles((prev) =>
      prev.map((p) => (p.id === profileId ? { ...p, name: cleaned, updatedAt: Date.now() } : p))
    );
  }, []);

  const handleDeletePageProfile = useCallback((profileId: string) => {
    setPageProfiles((prev) => prev.filter((p) => p.id !== profileId));
    setTabs((prev) =>
      prev.map((t) => (t.activeProfileId === profileId ? { ...t, activeProfileId: null } : t))
    );
  }, []);

  // Build full master snapshot of ALL tabs, all 16 multi-chart panes, modular layouts, strategies, drawings, alerts & open windows
  const buildMasterBackupRecord = useCallback(
    (id: string, name: string, createdAt: number): MasterWorkspaceBackup => {
      const tabEntries: MasterBackupTabEntry[] = tabs.map((t) => {
        const ctrl = tabControllersRef.current.get(t.id);
        const liveSnapshot = ctrl ? ctrl.captureFullLiveSnapshot() : null;
        return {
          id: t.id,
          tabScopeId: t.tabScopeId,
          orderNumber: t.orderNumber,
          customTitle: t.customTitle,
          isSleeping: t.isSleeping,
          appearanceOverride: t.appearanceOverride ? { ...t.appearanceOverride } : null,
          activeProfileId: t.activeProfileId,
          pairLabel: liveSnapshot?.activePair?.displayPair || t.meta.pairLabel,
          timeframe: liveSnapshot?.timeframe || t.meta.timeframe,
          liveSnapshot,
        };
      });
      // Capture localStorage AFTER tabs flush their latest 16-chart panes & tile heights
      const storageEntries = captureAllWorkspaceStorageEntries();
      return {
        id,
        version: 1,
        name,
        createdAt,
        updatedAt: Date.now(),
        activeTabId: resolvedActiveTabId,
        nextOrder: nextOrderRef.current,
        globalAppearance: { ...appearance },
        tabs: tabEntries,
        storageEntries,
        summary: computeMasterBackupSummary(tabEntries, storageEntries),
      };
    },
    [tabs, resolvedActiveTabId, appearance]
  );

  const handleSaveNewMasterBackup = useCallback(
    async (
      rawName: string
    ): Promise<{ ok: boolean; name: string; savedToServer?: boolean; error?: string }> => {
      const now = Date.now();
      let defaultName = `بکاپ کامل ${masterBackups.length + 1}`;
      try {
        defaultName = `بکاپ ${new Intl.DateTimeFormat('fa-IR', {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(now))}`;
      } catch {
        // fallback name already set
      }
      const finalName = rawName.trim().slice(0, 60) || defaultName;
      const id = `mbk_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const record = buildMasterBackupRecord(id, finalName, now);
      const next = [record, ...masterBackups].slice(0, 20);
      const localOk = saveMasterWorkspaceBackups(next);

      let savedToServer = false;
      let serverError: string | undefined;
      if (masterCloudAuthRef.current.authenticated || !accessInfo.isGuest || Boolean(auth.currentUser)) {
        const srv = await apiSaveServerMasterBackup(record);
        savedToServer = srv.ok;
        serverError = srv.error;
        if (srv.ok) {
          masterCloudAuthRef.current.authenticated = true;
          if (masterCloudAuthRef.current.email) {
            saveMasterBackupsOwnerEmail(masterCloudAuthRef.current.email);
          }
        }
      }

      const ok = savedToServer || localOk;
      if (ok) {
        setMasterBackups(next);
      }
      return { ok, name: finalName, savedToServer, error: !ok ? serverError : undefined };
    },
    [buildMasterBackupRecord, masterBackups, accessInfo.isGuest]
  );

  const handleOverwriteMasterBackup = useCallback(
    async (
      backupId: string
    ): Promise<{ ok: boolean; savedToServer?: boolean; error?: string }> => {
      const existing = masterBackups.find((b) => b.id === backupId);
      if (!existing) return { ok: false, error: 'بکاپ مورد نظر پیدا نشد.' };
      const updated = buildMasterBackupRecord(existing.id, existing.name, existing.createdAt);
      const next = masterBackups.map((b) => (b.id === backupId ? updated : b));
      const localOk = saveMasterWorkspaceBackups(next);

      let savedToServer = false;
      let serverError: string | undefined;
      if (masterCloudAuthRef.current.authenticated || !accessInfo.isGuest || Boolean(auth.currentUser)) {
        const srv = await apiSaveServerMasterBackup(updated);
        savedToServer = srv.ok;
        serverError = srv.error;
      }

      const ok = savedToServer || localOk;
      if (ok) setMasterBackups(next);
      return { ok, savedToServer, error: !ok ? serverError : undefined };
    },
    [buildMasterBackupRecord, masterBackups, accessInfo.isGuest]
  );

  const applyMasterBackupRecord = useCallback((backup: MasterWorkspaceBackup): boolean => {
    try {
      restoreAllWorkspaceStorageEntries(backup.storageEntries);
      setPageProfiles(loadPageLayoutProfiles());
      setAppearance({ ...backup.globalAppearance });

      const liveMap: Record<string, TabFullLiveSnapshot> = {};
      const rebuiltTabs: WorkspaceTabItem[] = backup.tabs.map((entry, idx) => {
        if (entry.liveSnapshot) {
          liveMap[entry.id] = entry.liveSnapshot;
        }
        const seed: WorkspaceTabSeed | null = entry.liveSnapshot
          ? {
              activePair: { ...entry.liveSnapshot.activePair },
              timeframe: entry.liveSnapshot.timeframe,
              historyLimit: entry.liveSnapshot.historyLimit,
              script: entry.liveSnapshot.script,
              settings: { ...entry.liveSnapshot.settings },
            }
          : null;
        return {
          id: entry.id,
          tabScopeId:
            typeof entry.tabScopeId === 'string' && entry.tabScopeId.trim()
              ? entry.tabScopeId.trim()
              : idx === 0
                ? 'legacy'
                : entry.id,
          orderNumber: entry.orderNumber || idx + 1,
          customTitle: entry.customTitle,
          isSleeping: Boolean(entry.isSleeping),
          unreadNotice: null,
          seed,
          appearanceOverride: entry.appearanceOverride
            ? { ...entry.appearanceOverride }
            : { ...backup.globalAppearance },
          activeProfileId: entry.activeProfileId ?? null,
          meta: {
            pairLabel: entry.pairLabel || 'ETH / USDT',
            timeframe: entry.timeframe || '15m',
            isBusy: false,
            activityLabel: null,
            latestAlertToastId: null,
            exchangeShortName: null,
            exchangeLiveConnected: false,
          },
        };
      });

      if (rebuiltTabs.length === 0) return false;
      const nextActiveId = rebuiltTabs.some((t) => t.id === backup.activeTabId)
        ? backup.activeTabId
        : rebuiltTabs[0].id;

      nextOrderRef.current = Math.max(
        backup.nextOrder || rebuiltTabs.length + 1,
        rebuiltTabs.length + 1
      );
      tabControllersRef.current.clear();
      setPendingLiveRestores(liveMap);
      setTabs(rebuiltTabs.map((t) => (t.id === nextActiveId ? { ...t, isSleeping: false } : t)));
      setActiveTabId(nextActiveId);
      setRestoreEpoch((e) => e + 1);
      setIsMasterBackupModalOpen(false);
      setMasterBanner(`بکاپ کامل «${backup.name}» با تمام تب‌ها، چیدمان‌ها، خطوط، آلارم‌ها و پنجره‌های باز بازیابی شد.`);
      return true;
    } catch {
      return false;
    }
  }, []);

  const handleRestoreMasterBackup = useCallback(
    (backupId: string): boolean => {
      const target = masterBackups.find((b) => b.id === backupId);
      if (!target) return false;
      return applyMasterBackupRecord(target);
    },
    [masterBackups, applyMasterBackupRecord]
  );

  const handleRenameMasterBackup = useCallback(
    async (backupId: string, nextName: string) => {
      const cleaned = nextName.trim().slice(0, 60);
      if (!cleaned) return;
      const now = Date.now();
      setMasterBackups((prev) => {
        const next = prev.map((b) =>
          b.id === backupId ? { ...b, name: cleaned, updatedAt: now } : b
        );
        saveMasterWorkspaceBackups(next);
        return next;
      });
      if (masterCloudAuthRef.current.authenticated || !accessInfo.isGuest || Boolean(auth.currentUser)) {
        await apiRenameServerMasterBackup(backupId, cleaned);
      }
    },
    [accessInfo.isGuest]
  );

  const handleDeleteMasterBackup = useCallback(
    async (backupId: string) => {
      setMasterBackups((prev) => {
        const next = prev.filter((b) => b.id !== backupId);
        saveMasterWorkspaceBackups(next);
        return next;
      });
      if (masterCloudAuthRef.current.authenticated || !accessInfo.isGuest || Boolean(auth.currentUser)) {
        await apiDeleteServerMasterBackup(backupId);
      }
    },
    [accessInfo.isGuest]
  );

  const handleImportMasterBackupFile = useCallback(
    async (jsonText: string): Promise<{ ok: boolean; message: string }> => {
      const parsed = parseImportedMasterBackup(jsonText);
      if (!parsed) {
        return { ok: false, message: 'فایل انتخاب‌شده یک بکاپ معتبر نیست.' };
      }
      const next = [parsed, ...masterBackups].slice(0, 20);
      saveMasterWorkspaceBackups(next);
      setMasterBackups(next);

      let savedToServer = false;
      if (masterCloudAuthRef.current.authenticated || !accessInfo.isGuest || Boolean(auth.currentUser)) {
        const srv = await apiSaveServerMasterBackup(parsed);
        savedToServer = srv.ok;
      }

      return {
        ok: true,
        message: savedToServer
          ? `بکاپ «${parsed.name}» وارد شد و روی سرور ذخیره گردید. برای اعمال کامل، روی «بازیابی کامل» کلیک کنید.`
          : `بکاپ «${parsed.name}» وارد شد. برای اعمال کامل، روی «بازیابی کامل» کلیک کنید.`,
      };
    },
    [masterBackups, accessInfo.isGuest]
  );

  const handleToggleDark = useCallback(() => {
    const currentMode = getSiteThemeById(activeAppearance.themeId).mode;
    const nextThemeId =
      currentMode === 'dark' ? 'nordic_light' : lastDarkThemeRef.current || 'midnight';
    handleAppearanceChangeFromModal({ ...activeAppearance, themeId: nextThemeId });
  }, [activeAppearance, handleAppearanceChangeFromModal]);

  const handleTabMetaChange = useCallback((tabId: string, meta: WorkspaceTabMeta) => {
    setTabs((prev) => {
      let changed = false;
      const isCurrentlyActive = activeTabIdRef.current === tabId;
      const next = prev.map((t) => {
        if (t.id !== tabId) return t;
        const prevBusy = t.meta.isBusy;
        const prevAlertId = t.meta.latestAlertToastId;

        let nextUnread = t.unreadNotice;
        if (isCurrentlyActive) {
          nextUnread = null;
        } else {
          if (meta.latestAlertToastId && meta.latestAlertToastId !== prevAlertId) {
            nextUnread = 'alert';
          } else if (prevBusy && !meta.isBusy && nextUnread !== 'alert') {
            nextUnread = 'completed';
          }
        }

        if (
          t.meta.pairLabel === meta.pairLabel &&
          t.meta.timeframe === meta.timeframe &&
          t.meta.isBusy === meta.isBusy &&
          t.meta.activityLabel === meta.activityLabel &&
          t.meta.latestAlertToastId === meta.latestAlertToastId &&
          t.meta.exchangeShortName === meta.exchangeShortName &&
          t.meta.exchangeLiveConnected === meta.exchangeLiveConnected &&
          t.unreadNotice === nextUnread
        ) {
          return t;
        }
        changed = true;
        return { ...t, meta, unreadNotice: nextUnread };
      });
      return changed ? next : prev;
    });
  }, []);

  const handleTabSnapshotChange = useCallback((tabId: string, seed: WorkspaceTabSeed) => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tabId);
      if (idx === -1) return prev;
      const next = [...prev];
      next[idx] = { ...next[idx], seed };
      return next;
    });
  }, []);

  const handleAccessStatusChange = useCallback((next: WorkspaceTabAccessInfo) => {
    setAccessInfo((prev) => {
      if (
        prev.isAdmin === next.isAdmin &&
        prev.hasPremium === next.hasPremium &&
        prev.isGuest === next.isGuest &&
        prev.freeMaxTabs === next.freeMaxTabs &&
        prev.vipMaxTabs === next.vipMaxTabs
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const showLimitExceededNotice = useCallback(() => {
    if (accessInfo.hasPremium) {
      setLimitNotice({
        message: `سقف تب‌های هم‌زمان حساب VIP (${vipLimit} تب) تکمیل شده است. برای باز کردن تب جدید، یکی از تب‌های قبلی را ببندید.`,
        canUpgrade: false,
      });
    } else {
      setLimitNotice({
        message: `سقف تب‌های هم‌زمان حساب رایگان (${freeLimit} تب) تکمیل شده است. با ارتقا به VIP می‌توانید هم‌زمان تا ${vipLimit} تب باز داشته باشید.`,
        canUpgrade: true,
      });
    }
  }, [accessInfo.hasPremium, freeLimit, vipLimit]);

  const handleAddTab = useCallback(() => {
    if (Number.isFinite(maxTabs) && tabs.length >= maxTabs) {
      showLimitExceededNotice();
      return;
    }
    setLimitNotice(null);
    const created = createTabItem(
      nextOrderRef.current++,
      null,
      null,
      { ...appearance },
      null
    );
    setTabs((prev) => [...prev, created]);
    setActiveTabId(created.id);
  }, [maxTabs, tabs.length, showLimitExceededNotice, appearance]);

  const handleDuplicateTab = useCallback(
    (sourceTab: WorkspaceTabItem) => {
      if (Number.isFinite(maxTabs) && tabs.length >= maxTabs) {
        showLimitExceededNotice();
        return;
      }
      setLimitNotice(null);
      const clonedSeed: WorkspaceTabSeed | null = sourceTab.seed
        ? {
            ...sourceTab.seed,
            activePair: { ...sourceTab.seed.activePair },
            settings: sourceTab.seed.settings ? { ...sourceTab.seed.settings } : undefined,
          }
        : null;
      const clonedTitle = sourceTab.customTitle ? `${sourceTab.customTitle} (کپی)` : null;
      const clonedAppearance = sourceTab.appearanceOverride
        ? { ...sourceTab.appearanceOverride }
        : { ...appearance };
      const created = createTabItem(
        nextOrderRef.current++,
        clonedSeed,
        clonedTitle,
        clonedAppearance,
        sourceTab.activeProfileId
      );
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === sourceTab.id);
        if (idx === -1) return [...prev, created];
        const next = [...prev];
        next.splice(idx + 1, 0, created);
        return next;
      });
      setActiveTabId(created.id);
    },
    [maxTabs, tabs.length, showLimitExceededNotice, appearance]
  );

  const handleOpenAlertInNewTab = useCallback(
    (alert: PriceAlert, resolvedSnapshot?: TabFullLiveSnapshot | null) => {
      // If a tab for this alert is already open, focus & wake it immediately
      const existing = tabs.find((t) => t.alertId === alert.id);
      if (existing) {
        setActiveTabId(existing.id);
        setTabs((prev) =>
          prev.map((t) =>
            t.id === existing.id ? { ...t, isSleeping: false, unreadNotice: null } : t
          )
        );
        return;
      }

      if (Number.isFinite(maxTabs) && tabs.length >= maxTabs) {
        showLimitExceededNotice();
        return;
      }
      setLimitNotice(null);

      const cleanLiveSnapshot: TabFullLiveSnapshot | null = resolvedSnapshot
        ? {
            ...resolvedSnapshot,
            activePair: { ...resolvedSnapshot.activePair },
            settings: { ...resolvedSnapshot.settings },
            activeIndicators: Array.isArray(resolvedSnapshot.activeIndicators)
              ? resolvedSnapshot.activeIndicators.map((ind) => ({
                  ...ind,
                  params: { ...ind.params },
                }))
              : [],
            openWindows: {
              isFloatingPineOpen: false,
              isFloatingStrategySettingsOpen: false,
              isFloatingScriptCatalogOpen: false,
              isPriceAlertModalOpen: false,
              isChartStyleModalOpen: false,
              isIndicatorsModalOpen: false,
              floatingSettingsId: null,
              isTrendingOpen: false,
              isDexPlusOpen: false,
              isChatModalOpen: false,
              isProfilesModalOpen: false,
            },
          }
        : null;

      const pairParts = (alert.pairLabel || 'ETH / USDT').split('/').map((s) => s.trim());
      const fallbackBase = pairParts[0] || alert.symbol || 'ETH';
      const fallbackQuote = pairParts[1] || 'USDT';

      const seed: WorkspaceTabSeed = cleanLiveSnapshot
        ? {
            activePair: { ...cleanLiveSnapshot.activePair },
            timeframe: cleanLiveSnapshot.timeframe,
            historyLimit: cleanLiveSnapshot.historyLimit,
            script: cleanLiveSnapshot.script,
            settings: { ...cleanLiveSnapshot.settings },
          }
        : {
            activePair: {
              id: alert.pairId,
              displayPair: alert.pairLabel,
              baseSymbol: fallbackBase,
              quoteSymbol: fallbackQuote,
              marketType: alert.marketType,
              symbol: alert.symbol,
              chainId: alert.chainId,
              pairAddress: alert.pairAddress,
            },
            timeframe: alert.timeframe || '15m',
            historyLimit: 1000,
            script: alert.pineScript,
            settings: alert.pineBacktestSettings,
          };

      const titleBase = (alert.pineName || alert.pairLabel || 'آلارم').trim();
      const customTitle = `🔔 ${titleBase}`.slice(0, 40);
      const created = createTabItem(
        nextOrderRef.current++,
        seed,
        customTitle,
        { ...appearance },
        null
      );
      created.alertId = alert.id;

      if (cleanLiveSnapshot) {
        setPendingLiveRestores((prev) => ({
          ...prev,
          [created.id]: cleanLiveSnapshot,
        }));
      }
      setTabs((prev) => [...prev, created]);
      setActiveTabId(created.id);
    },
    [tabs, maxTabs, showLimitExceededNotice, appearance]
  );

  const handleSelectTab = useCallback((tabId: string) => {
    setActiveTabId(tabId);
    setTabs((prev) =>
      prev.map((t) =>
        t.id === tabId ? { ...t, isSleeping: false, unreadNotice: null } : t
      )
    );
  }, []);

  const handleToggleSleepTab = useCallback(
    (tabId: string) => {
      setTabs((prev) => {
        const target = prev.find((t) => t.id === tabId);
        if (!target) return prev;
        const willSleep = !target.isSleeping;
        const next = prev.map((t) =>
          t.id === tabId
            ? {
                ...t,
                isSleeping: willSleep,
                unreadNotice: willSleep ? null : t.unreadNotice,
                meta: willSleep
                  ? { ...t.meta, isBusy: false, activityLabel: null }
                  : t.meta,
              }
            : t
        );
        if (willSleep && resolvedActiveTabId === tabId) {
          const awakeFallback = next.find((t) => t.id !== tabId && !t.isSleeping);
          if (awakeFallback) {
            setActiveTabId(awakeFallback.id);
          }
        } else if (!willSleep) {
          setActiveTabId(tabId);
        }
        return next;
      });
    },
    [resolvedActiveTabId]
  );

  const handleCloseTab = useCallback(
    (tabId: string) => {
      setTabs((prev) => {
        if (prev.length <= 1) return prev;
        const idx = prev.findIndex((t) => t.id === tabId);
        if (idx === -1) return prev;
        const next = prev.filter((t) => t.id !== tabId);
        if (resolvedActiveTabId === tabId) {
          const fallback = next[Math.max(0, idx - 1)] ?? next[0];
          if (fallback) {
            setActiveTabId(fallback.id);
            return next.map((t) =>
              t.id === fallback.id ? { ...t, isSleeping: false, unreadNotice: null } : t
            );
          }
        }
        return next;
      });
      if (editingTabId === tabId) {
        setEditingTabId(null);
        setEditingDraft('');
      }
    },
    [resolvedActiveTabId, editingTabId]
  );

  const handleStartRename = useCallback((tab: WorkspaceTabItem) => {
    setEditingTabId(tab.id);
    setEditingDraft(tab.customTitle || `${tab.meta.pairLabel} · ${tab.meta.timeframe}`);
  }, []);

  const handleCommitRename = useCallback(
    (tabId: string) => {
      const cleaned = editingDraft.trim().slice(0, 40);
      setTabs((prev) =>
        prev.map((t) => (t.id === tabId ? { ...t, customTitle: cleaned || null } : t))
      );
      setEditingTabId(null);
      setEditingDraft('');
    },
    [editingDraft]
  );

  const handleOpenUpgradeFromNotice = useCallback(() => {
    setLimitNotice(null);
    setExternalUpgradeTrigger({
      nonce: Date.now(),
      featureName: `باز کردن هم‌زمان تا ${vipLimit} تب کاری (VIP)`,
    });
  }, [vipLimit]);

  const awakeCount = tabs.filter((t) => !t.isSleeping).length;
  const mobileQuotaSummary = accessInfo.isAdmin
    ? `${tabs.length} تب · مدیر (نامحدود)`
    : accessInfo.hasPremium
      ? `${tabs.length} از ${vipLimit} تب · حساب VIP`
      : `${tabs.length} از ${freeLimit} تب · حساب رایگان`;

  return (
    <div className="ws-themed-canvas min-h-screen w-full max-w-full flex flex-col bg-slate-100 dark:bg-[#070A10] text-slate-900 dark:text-slate-100">
      {/* Top Browser-Style Workspace Tab Strip (Desktop only — Mobile uses native top bar + slide-up Tabs Sheet) */}
      {!isMobileView && (
      <div
        dir="rtl"
        role="tablist"
        aria-label="تب‌های فضای کاری"
        className="ws-themed-canvas sticky top-0 z-40 h-9 w-full max-w-full flex items-center justify-between gap-2 px-2 sm:px-3 bg-slate-100/95 dark:bg-[#070A10]/95 backdrop-blur-xs border-b border-slate-200 dark:border-[#1E2636] select-none"
      >
        {/* Scrollable Tabs + New Tab Button */}
        <div className="flex items-end gap-1 min-w-0 flex-1 h-full overflow-x-auto no-scrollbar pt-1">
          {tabs.map((tab, index) => {
            const isActive = tab.id === resolvedActiveTabId;
            const isEditing = editingTabId === tab.id;
            const displayLabel = tab.customTitle
              ? tab.customTitle
              : tab.meta.pairLabel
                ? `${tab.meta.pairLabel} · ${tab.meta.timeframe}`
                : `تب ${tab.orderNumber}`;

            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                tabIndex={0}
                onClick={() => handleSelectTab(tab.id)}
                onDoubleClick={() => handleStartRename(tab)}
                onMouseDown={(e) => {
                  if (e.button === 1 && tabs.length > 1) {
                    e.preventDefault();
                    handleCloseTab(tab.id);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isEditing) {
                    handleSelectTab(tab.id);
                  }
                }}
                title={
                  tab.isSleeping
                    ? `${displayLabel} — در حالت خواب (حافظه آزاد شده). برای بیدار کردن کلیک کنید.`
                    : `${displayLabel}${tab.meta.exchangeShortName ? ` · صرافی: ${tab.meta.exchangeShortName}${tab.meta.exchangeLiveConnected ? ' (متصل)' : ''}` : ''}${tab.meta.activityLabel ? ` (${tab.meta.activityLabel})` : ''} — مستقل · برای تغییر نام دوبار کلیک کنید`
                }
                className={`group relative h-8 max-w-[300px] min-w-[126px] px-2 rounded-t-lg flex items-center gap-1.5 text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'ws-tab-active bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-white font-semibold border-t-2 border-t-blue-500 border-x border-slate-200 dark:border-[#1E2636] -mb-px z-10'
                    : tab.isSleeping
                      ? 'bg-transparent hover:bg-slate-200/60 dark:hover:bg-[#131926]/80 text-slate-400 dark:text-slate-500 border border-transparent'
                      : 'bg-transparent hover:bg-slate-200/70 dark:hover:bg-[#131926] text-slate-600 dark:text-slate-400 border border-transparent'
                }`}
              >
                {/* Live Status / Sleep / Unread Notice Indicator */}
                {tab.isSleeping ? (
                  <Moon className="w-3 h-3 text-slate-400 dark:text-slate-500 shrink-0" />
                ) : tab.unreadNotice === 'alert' ? (
                  <BellRing className="w-3 h-3 text-amber-500 shrink-0" />
                ) : tab.unreadNotice === 'completed' ? (
                  <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                ) : tab.meta.isBusy ? (
                  <Loader2 className="w-3 h-3 text-blue-500 animate-spin shrink-0" />
                ) : (
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      isActive
                        ? 'bg-blue-500'
                        : tab.meta.activityLabel
                          ? 'bg-emerald-500'
                          : 'bg-slate-400/50 dark:bg-slate-600'
                    }`}
                  />
                )}

                {isEditing ? (
                  <input
                    type="text"
                    value={editingDraft}
                    autoFocus
                    onChange={(e) => setEditingDraft(e.target.value)}
                    onBlur={() => handleCommitRename(tab.id)}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.stopPropagation();
                        handleCommitRename(tab.id);
                      } else if (e.key === 'Escape') {
                        e.stopPropagation();
                        setEditingTabId(null);
                        setEditingDraft('');
                      }
                    }}
                    className="w-28 px-1 py-0.5 text-[11px] rounded bg-slate-100 dark:bg-[#131926] text-slate-900 dark:text-white border border-blue-500/70 outline-none"
                  />
                ) : (
                  <span className="truncate flex items-center gap-1 min-w-0">
                    <span className="text-[10px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                      {index + 1}
                    </span>
                    <span dir="ltr" className={`truncate ${tab.isSleeping ? 'italic opacity-80' : ''}`}>
                      {displayLabel}
                    </span>
                    {!tab.isSleeping && tab.meta.exchangeShortName && tabs.length > 1 && (
                      <span
                        className={`text-[9px] font-medium shrink-0 ${
                          tab.meta.exchangeLiveConnected
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        · {tab.meta.exchangeShortName}
                      </span>
                    )}
                    {tab.isSleeping ? (
                      <span className="text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
                        · خواب
                      </span>
                    ) : tab.unreadNotice === 'alert' ? (
                      <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                        · آلارم
                      </span>
                    ) : tab.unreadNotice === 'completed' ? (
                      <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                        · آماده
                      </span>
                    ) : tab.meta.activityLabel ? (
                      <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium shrink-0">
                        · {tab.meta.activityLabel}
                      </span>
                    ) : null}
                  </span>
                )}

                {/* Per-Tab Quick Actions: Duplicate, Sleep/Wake, Close */}
                {!isEditing && (
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDuplicateTab(tab);
                      }}
                      aria-label="کپی کردن تب"
                      title="کپی تب (با همین ارز، تایم‌فریم و استراتژی)"
                      className={`p-0.5 rounded hover:bg-slate-200 dark:hover:bg-[#1E2636] transition-colors ${
                        isActive
                          ? 'text-slate-500 dark:text-slate-400 hover:text-blue-500 dark:hover:text-blue-400'
                          : 'text-slate-400/70 opacity-0 group-hover:opacity-100 hover:text-blue-500 dark:hover:text-blue-400'
                      }`}
                    >
                      <Copy className="w-2.5 h-2.5" />
                    </button>

                    {tabs.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleSleepTab(tab.id);
                        }}
                        aria-label={tab.isSleeping ? 'بیدار کردن تب' : 'خواباندن تب (آزادسازی حافظه)'}
                        title={
                          tab.isSleeping
                            ? 'بیدار کردن تب'
                            : 'خواباندن تب برای کاهش مصرف رم مرورگر (تنظیمات حفظ می‌شود)'
                        }
                        className={`p-0.5 rounded hover:bg-slate-200 dark:hover:bg-[#1E2636] transition-colors ${
                          tab.isSleeping
                            ? 'text-blue-500 hover:text-blue-600 dark:text-blue-400'
                            : isActive
                              ? 'text-slate-500 dark:text-slate-400 hover:text-amber-500 dark:hover:text-amber-400'
                              : 'text-slate-400/70 opacity-0 group-hover:opacity-100 hover:text-amber-500 dark:hover:text-amber-400'
                        }`}
                      >
                        {tab.isSleeping ? (
                          <Play className="w-2.5 h-2.5" />
                        ) : (
                          <Moon className="w-2.5 h-2.5" />
                        )}
                      </button>
                    )}

                    {tabs.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCloseTab(tab.id);
                        }}
                        aria-label="بستن تب"
                        title="بستن تب"
                        className={`p-0.5 rounded hover:bg-slate-200 dark:hover:bg-[#1E2636] transition-colors ${
                          isActive
                            ? 'text-slate-500 dark:text-slate-400 hover:text-rose-500 dark:hover:text-rose-400'
                            : 'text-slate-400/70 opacity-70 group-hover:opacity-100 hover:text-rose-500 dark:hover:text-rose-400'
                        }`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Add New Tab Button */}
          <button
            type="button"
            onClick={handleAddTab}
            title={
              accessInfo.isAdmin
                ? 'باز کردن تب جدید (مدیر: نامحدود)'
                : isAtLimit
                  ? accessInfo.hasPremium
                    ? `سقف تب‌های VIP (${vipLimit} تب) پر شده است`
                    : `سقف تب‌های رایگان (${freeLimit} تب) پر شده است — ارتقا به VIP تا ${vipLimit} تب`
                  : `باز کردن تب جدید (${tabs.length}/${maxTabs})`
            }
            className={`h-7 mb-0.5 px-2 rounded-md inline-flex items-center gap-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isAtLimit
                ? 'text-amber-600 dark:text-amber-400 hover:bg-amber-500/10'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/80 dark:hover:bg-[#131926]'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">تب جدید</span>
          </button>
        </div>

        {/* End Zone: Quiet Quota Metadata + Site Theme & Layout Picker */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="hidden lg:flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
            {accessInfo.isAdmin ? (
              <>
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>
                  {tabs.length} تب{awakeCount < tabs.length ? ` (${awakeCount} فعال)` : ''}
                </span>
                <span className="opacity-50">·</span>
                <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                  مدیر (نامحدود)
                </span>
              </>
            ) : accessInfo.hasPremium ? (
              <>
                <Crown className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>
                  {tabs.length} / {vipLimit} تب
                </span>
                <span className="opacity-50">·</span>
                <span className="text-amber-600 dark:text-amber-400 font-medium">VIP</span>
              </>
            ) : (
              <>
                <span>
                  {tabs.length} / {freeLimit} تب
                </span>
                <span className="opacity-50">·</span>
                <span>رایگان</span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setIsMasterBackupModalOpen(true)}
            title="ذخیره و بازیابی کلی همه تب‌ها، چیدمان‌ها، استراتژی‌ها، خطوط چارت، آلارم‌ها و پنجره‌های باز"
            className="h-7 px-2 rounded-md inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/12 border border-emerald-500/30 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span className="hidden sm:inline">ذخیره کلی</span>
          </button>

          <button
            type="button"
            onClick={() => setIsThemeModalOpen(true)}
            title="انتخاب تم رنگی و چیدمان کل سایت"
            className="h-7 px-2 rounded-md inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/80 dark:hover:bg-[#131926] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Palette className="w-3.5 h-3.5 text-blue-500 shrink-0" />
            <span className="hidden sm:inline">تم و چیدمان</span>
          </button>

          <button
            type="button"
            onClick={() => setViewportPreference('mobile')}
            title={
              isMobileBrowserDetected
                ? 'بازگشت به نسخه بهینه موبایل'
                : 'پیش‌نمایش و استفاده از نسخه اختصاصی موبایل'
            }
            className="h-7 px-2 rounded-md inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/80 dark:hover:bg-[#131926] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Smartphone className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
            <span className="hidden xl:inline">نسخه موبایل</span>
          </button>
        </div>
      </div>
      )}

      {/* Master Backup Restored Confirmation Banner */}
      {masterBanner && (
        <div
          dir="rtl"
          className={`sticky ${isMobileView ? 'top-[52px]' : 'top-9'} z-40 w-full px-3 sm:px-5 py-2 bg-emerald-50 dark:bg-[#0A1C16] border-b border-emerald-300/80 dark:border-emerald-500/35 flex items-center justify-between gap-2 text-xs text-emerald-900 dark:text-emerald-200`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
            <span className="leading-snug">{masterBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setMasterBanner(null)}
            aria-label="بستن پیام"
            className="p-1 rounded hover:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Inline Limit Notice Banner */}
      {limitNotice && (
        <div
          dir="rtl"
          className="sticky top-9 z-40 w-full px-3 sm:px-5 py-2 bg-amber-50 dark:bg-[#1C160B] border-b border-amber-300/80 dark:border-amber-500/35 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Crown className="w-4 h-4 text-amber-500 shrink-0" />
            <span className="leading-snug">{limitNotice.message}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {limitNotice.canUpgrade && (
              <button
                type="button"
                onClick={handleOpenUpgradeFromNotice}
                className="px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-600 text-white font-semibold text-[11px] transition-colors whitespace-nowrap cursor-pointer"
              >
                ارتقا به VIP
              </button>
            )}
            <button
              type="button"
              onClick={() => setLimitNotice(null)}
              aria-label="بستن پیام"
              className="p-1 rounded hover:bg-amber-500/15 text-amber-700 dark:text-amber-300 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Mounted Workspace Tab Panels (awake inactive tabs stay mounted; sleeping tabs unmount cleanly to free RAM) */}
      <div className="flex-1 min-h-0 flex flex-col w-full">
        {tabs.map((tab) => {
          const isActive = tab.id === resolvedActiveTabId;
          if (tab.isSleeping) {
            if (!isActive) return null;
            return (
              <div
                key={tab.id}
                dir="rtl"
                className="flex-1 min-h-[60vh] flex flex-col items-center justify-center p-6 text-center gap-3"
              >
                <div className="w-12 h-12 rounded-2xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] flex items-center justify-center text-slate-400">
                  <Moon className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    این تب در حالت خواب است (حافظه آزاد شده)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    ارز، تایم‌فریم و استراتژی این تب محفوظ است. برای ادامه کار، تب را بیدار کنید.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleToggleSleepTab(tab.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  بیدار کردن تب
                </button>
              </div>
            );
          }

          return (
            <div
              key={`${restoreEpoch}_${tab.id}`}
              role="tabpanel"
              aria-hidden={!isActive}
              className={isActive ? 'flex-1 min-h-0 flex flex-col w-full' : 'hidden'}
            >
              <App
                tabId={tab.id}
                tabScopeId={tab.tabScopeId}
                tabOrderNumber={tab.orderNumber}
                tabDisplayTitle={
                  tab.customTitle || `تب ${tab.orderNumber}`
                }
                isPrimaryTab={tab.tabScopeId === 'legacy'}
                isTabActive={isActive}
                hasWorkspaceTabBar={!isMobileView}
                isMobileView={isMobileView}
                mobileTabsCount={tabs.length}
                onOpenMobileTabs={() => setIsMobileTabsSheetOpen(true)}
                onOpenMobileTheme={() => setIsThemeModalOpen(true)}
                onOpenMobileMasterBackup={() => setIsMasterBackupModalOpen(true)}
                onSwitchToDesktop={() => setViewportPreference('desktop')}
                siteLayout={(tab.appearanceOverride ?? appearance).layoutId}
                signalBorderAlert={(tab.appearanceOverride ?? appearance).multiChartSignalBorderAlert ?? true}
                signalBorderColor={(tab.appearanceOverride ?? appearance).multiChartSignalBorderColor ?? '#FDE68A'}
                signalBorderSpeed={(tab.appearanceOverride ?? appearance).multiChartSignalBorderSpeed ?? 'normal'}
                initialTabSeed={tab.seed}
                initialLiveRestore={pendingLiveRestores[tab.id] ?? null}
                sharedIsDark={getSiteThemeById((tab.appearanceOverride ?? appearance).themeId).mode === 'dark'}
                onToggleSharedDark={handleToggleDark}
                onTabMetaChange={handleTabMetaChange}
                onTabSnapshotChange={handleTabSnapshotChange}
                onAccessStatusChange={handleAccessStatusChange}
                externalUpgradeTrigger={externalUpgradeTrigger}
                registerTabPageController={registerTabPageController}
                isIptvOpen={isIptvOpen}
                onToggleIptv={() => setIsIptvOpen((v) => !v)}
                onOpenAlertInNewTab={handleOpenAlertInNewTab}
              />
            </div>
          );
        })}
      </div>

      {/* Site-Wide Theme, Layout & Full Page Profiles Modal */}
      <SiteThemeModal
        isOpen={isThemeModalOpen}
        config={activeAppearance}
        onChange={handleAppearanceChangeFromModal}
        onClose={() => setIsThemeModalOpen(false)}
        activeTabLabel={
          activeTabItem?.customTitle ||
          (activeTabItem?.meta.pairLabel
            ? `${activeTabItem.meta.pairLabel} · ${activeTabItem.meta.timeframe}`
            : 'تب فعال')
        }
        activeProfileId={activeTabItem?.activeProfileId ?? null}
        profiles={pageProfiles}
        onSaveNewProfile={handleSaveNewPageProfile}
        onOverwriteProfile={handleOverwritePageProfile}
        onLoadProfileInActiveTab={handleLoadPageProfileInActiveTab}
        onRenameProfile={handleRenamePageProfile}
        onDeleteProfile={handleDeletePageProfile}
      />

      {/* Full Master Workspace Backup & Restore Modal */}
      <MasterBackupModal
        isOpen={isMasterBackupModalOpen}
        onClose={() => setIsMasterBackupModalOpen(false)}
        backups={masterBackups}
        activeTabsCount={tabs.length}
        cloudAuthenticated={masterCloudState.authenticated}
        cloudEmail={masterCloudState.email}
        isSyncingCloud={masterCloudState.loading}
        onRefreshCloud={() => void syncMasterBackupsFromServer()}
        onSaveNewBackup={handleSaveNewMasterBackup}
        onOverwriteBackup={handleOverwriteMasterBackup}
        onRestoreBackup={handleRestoreMasterBackup}
        onRenameBackup={handleRenameMasterBackup}
        onDeleteBackup={handleDeleteMasterBackup}
        onImportBackupFile={handleImportMasterBackupFile}
      />

      {/* Mobile Native Slide-Up Tabs Manager Sheet */}
      <MobileTabsSheet
        isOpen={isMobileTabsSheetOpen}
        onClose={() => setIsMobileTabsSheetOpen(false)}
        tabs={tabs.map((t) => ({
          id: t.id,
          orderNumber: t.orderNumber,
          label:
            t.customTitle ||
            (t.meta.pairLabel ? `${t.meta.pairLabel} · ${t.meta.timeframe}` : `تب ${t.orderNumber}`),
          isActive: t.id === resolvedActiveTabId,
          isSleeping: t.isSleeping,
          isBusy: t.meta.isBusy,
          activityLabel: t.meta.activityLabel,
          unreadNotice: t.unreadNotice,
        }))}
        quotaSummary={mobileQuotaSummary}
        isAdmin={accessInfo.isAdmin}
        hasPremium={accessInfo.hasPremium}
        canAddMore={!isAtLimit}
        onSelectTab={handleSelectTab}
        onAddTab={handleAddTab}
        onDuplicateTab={(id) => {
          const found = tabs.find((x) => x.id === id);
          if (found) handleDuplicateTab(found);
        }}
        onToggleSleepTab={handleToggleSleepTab}
        onCloseTab={handleCloseTab}
      />

      {/* Lightweight Corner IPTV Web Player (server-proxied streams, persists across tabs) */}
      <CornerIptvPlayer
        isOpen={isIptvOpen}
        onClose={() => setIsIptvOpen(false)}
        isDark={getSiteThemeById(activeAppearance.themeId).mode === 'dark'}
      />
    </div>
  );
};
