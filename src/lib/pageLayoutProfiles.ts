import type { SiteAppearanceConfig } from './siteTheme';
import type { ModularDockState } from '../components/ModularWorkspace';
import type { ChartStyleConfig } from './chartStylePrefs';
import type { TabFullLiveSnapshot } from './masterWorkspaceBackup';

export type PagePanelTab = 'editor' | 'metrics' | 'trades' | 'summary';
export type PageMultiChartLayout = 1 | 2 | 4 | 8 | 16;

export interface PageProfileSnapshot {
  appearance: SiteAppearanceConfig;
  dockState: ModularDockState;
  activePanelTab: PagePanelTab;
  multiChartLayout: PageMultiChartLayout;
  multiTileHeights: Record<number, number>;
  chartStyle: ChartStyleConfig;
  isFloatingPineOpen: boolean;
  isFloatingStrategySettingsOpen: boolean;
}

export interface PageLayoutProfile {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  snapshot: PageProfileSnapshot;
}

export interface TabPageController {
  captureSnapshot: () => Omit<PageProfileSnapshot, 'appearance'>;
  applySnapshot: (snapshot: PageProfileSnapshot) => void;
  captureFullLiveSnapshot: () => TabFullLiveSnapshot;
}

const PROFILES_STORAGE_KEY = 'ethlab_page_layout_profiles_v1';

function cloneDeep<T>(val: T): T {
  try {
    return JSON.parse(JSON.stringify(val)) as T;
  } catch {
    return val;
  }
}

export function loadPageLayoutProfiles(): PageLayoutProfile[] {
  try {
    const raw = window.localStorage.getItem(PROFILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is PageLayoutProfile =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof item.id === 'string' &&
          typeof item.name === 'string' &&
          Boolean(item.snapshot) &&
          Boolean(item.snapshot.appearance) &&
          Boolean(item.snapshot.dockState)
      )
      .slice(0, 40);
  } catch {
    return [];
  }
}

export function savePageLayoutProfiles(profiles: PageLayoutProfile[]): void {
  try {
    window.localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles.slice(0, 40)));
  } catch {
    // ignore storage quota overflow
  }
}

export function createPageLayoutProfile(
  name: string,
  snapshot: PageProfileSnapshot
): PageLayoutProfile {
  const now = Date.now();
  return {
    id: `plp_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    name: name.trim().slice(0, 50) || 'چیدمان سفارشی',
    createdAt: now,
    updatedAt: now,
    snapshot: cloneDeep(snapshot),
  };
}

export function cloneProfileSnapshot(snapshot: PageProfileSnapshot): PageProfileSnapshot {
  return cloneDeep(snapshot);
}
