import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  GripVertical,
  PanelBottom,
  PanelLeft,
  PanelRight,
  PanelTop,
  PictureInPicture2,
  RotateCcw,
} from 'lucide-react';
import type { SiteLayoutId } from '../lib/siteTheme';

export type WorkspaceModuleId = 'chart' | 'risk' | 'saved_scripts' | 'pine_editor';
export type DockZone = 'left' | 'right' | 'top' | 'bottom' | 'floating';

export interface WorkspaceModuleDescriptor {
  id: WorkspaceModuleId;
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  content: ReactNode;
}

export interface ModulePlacement {
  zone: DockZone;
  order: number;
  collapsed: boolean;
  dockHeight: number | null; // optional custom height when stacked vertically
  floatX: number;
  floatY: number;
  floatW: number;
  floatH: number;
  zIndex: number;
}

export interface ModularDockState {
  layoutBasis: SiteLayoutId;
  leftColumnPct: number; // width % of the LEFT column when both left & right columns have docked panels
  modules: Record<WorkspaceModuleId, ModulePlacement>;
}

const STORAGE_KEY = 'ethlab_modular_dock_v2';

const DEFAULT_FLOATING_GEOMETRY: Record<
  WorkspaceModuleId,
  { x: number; y: number; w: number; h: number }
> = {
  chart: { x: 40, y: 96, w: 780, h: 520 },
  risk: { x: 80, y: 120, w: 420, h: 480 },
  saved_scripts: { x: 120, y: 150, w: 500, h: 360 },
  pine_editor: { x: 160, y: 130, w: 720, h: 500 },
};

export function buildPresetDockState(layout: SiteLayoutId): ModularDockState {
  const mk = (
    id: WorkspaceModuleId,
    zone: DockZone,
    order: number,
    zIndex: number,
    dockHeight: number | null = null,
    collapsed: boolean = false
  ): ModulePlacement => ({
    zone,
    order,
    collapsed,
    dockHeight,
    floatX: DEFAULT_FLOATING_GEOMETRY[id].x,
    floatY: DEFAULT_FLOATING_GEOMETRY[id].y,
    floatW: DEFAULT_FLOATING_GEOMETRY[id].w,
    floatH: DEFAULT_FLOATING_GEOMETRY[id].h,
    zIndex,
  });

  if (layout === 'split_right') {
    return {
      layoutBasis: layout,
      leftColumnPct: 40,
      modules: {
        chart: mk('chart', 'right', 0, 10, null, false),
        pine_editor: mk('pine_editor', 'left', 0, 11, null, false),
        risk: mk('risk', 'left', 1, 12, null, true),
        saved_scripts: mk('saved_scripts', 'left', 2, 13, 230, true),
      },
    };
  }

  if (layout === 'classic' || layout === 'compact_focus') {
    return {
      layoutBasis: layout,
      leftColumnPct: 62,
      modules: {
        chart: mk('chart', 'top', 0, 10, null, false),
        pine_editor: mk('pine_editor', 'left', 0, 11, null, false),
        saved_scripts: mk('saved_scripts', 'left', 1, 12, 230, true),
        risk: mk('risk', 'right', 0, 13, null, true),
      },
    };
  }

  // Default: split_left (Chart on Left; Pine Editor / Stats / Trades first & open beside Chart; Risk & Saved Scripts collapsed)
  return {
    layoutBasis: 'split_left',
    leftColumnPct: 58,
    modules: {
      chart: mk('chart', 'left', 0, 10, null, false),
      pine_editor: mk('pine_editor', 'right', 0, 11, null, false),
      risk: mk('risk', 'right', 1, 12, null, true),
      saved_scripts: mk('saved_scripts', 'right', 2, 13, 230, true),
    },
  };
}

function loadDockState(layout: SiteLayoutId, storageKey: string): ModularDockState {
  const fallback = buildPresetDockState(layout);
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ModularDockState>;
    if (!parsed || typeof parsed !== 'object' || !parsed.modules) return fallback;
    // If the user explicitly changed siteLayout from Theme Modal, adapt preset cleanly
    if (parsed.layoutBasis && parsed.layoutBasis !== layout) {
      return fallback;
    }
    const validZones: DockZone[] = ['left', 'right', 'top', 'bottom', 'floating'];
    const mergedModules = { ...fallback.modules };
    for (const id of ['chart', 'risk', 'saved_scripts', 'pine_editor'] as WorkspaceModuleId[]) {
      const m = parsed.modules[id];
      if (!m || typeof m !== 'object') continue;
      mergedModules[id] = {
        zone: validZones.includes(m.zone) ? m.zone : fallback.modules[id].zone,
        order: typeof m.order === 'number' && Number.isFinite(m.order) ? m.order : fallback.modules[id].order,
        collapsed: Boolean(m.collapsed),
        dockHeight:
          typeof m.dockHeight === 'number' && m.dockHeight >= 90 && m.dockHeight <= 1100
            ? m.dockHeight
            : null,
        floatX:
          typeof m.floatX === 'number' && Number.isFinite(m.floatX)
            ? m.floatX
            : fallback.modules[id].floatX,
        floatY:
          typeof m.floatY === 'number' && Number.isFinite(m.floatY)
            ? m.floatY
            : fallback.modules[id].floatY,
        floatW:
          typeof m.floatW === 'number' && m.floatW >= 260 && m.floatW <= 1800
            ? m.floatW
            : fallback.modules[id].floatW,
        floatH:
          typeof m.floatH === 'number' && m.floatH >= 140 && m.floatH <= 1200
            ? m.floatH
            : fallback.modules[id].floatH,
        zIndex: typeof m.zIndex === 'number' && Number.isFinite(m.zIndex) ? m.zIndex : fallback.modules[id].zIndex,
      };
    }
    const leftColumnPct =
      typeof parsed.leftColumnPct === 'number' &&
      parsed.leftColumnPct >= 24 &&
      parsed.leftColumnPct <= 78
        ? parsed.leftColumnPct
        : fallback.leftColumnPct;
    return {
      layoutBasis: layout,
      leftColumnPct,
      modules: mergedModules,
    };
  } catch {
    return fallback;
  }
}

function triggerChartResizeSoon() {
  window.requestAnimationFrame(() => {
    window.dispatchEvent(new Event('resize'));
  });
  window.setTimeout(() => {
    window.dispatchEvent(new Event('resize'));
  }, 60);
}

interface ModularWorkspaceProps {
  siteLayout: SiteLayoutId;
  modules: WorkspaceModuleDescriptor[];
  storageNamespace?: string;
  externalDockCommand?: { nonce: number; state: ModularDockState } | null;
  onDockStateChange?: (state: ModularDockState) => void;
  mobileActiveSection?: 'chart' | 'metrics' | 'trades' | 'editor' | 'risk' | null;
}

export const ModularWorkspace: React.FC<ModularWorkspaceProps> = ({
  siteLayout,
  modules,
  storageNamespace = 'main',
  externalDockCommand = null,
  onDockStateChange,
  mobileActiveSection = null,
}) => {
  const storageKey = `${STORAGE_KEY}_${storageNamespace}`;
  const [dockState, setDockState] = useState<ModularDockState>(() =>
    loadDockState(siteLayout, storageKey)
  );
  const prevLayoutRef = useRef<SiteLayoutId>(siteLayout);
  const lastCommandNonceRef = useRef<number>(0);

  // Unified sync: external full-profile restore takes priority over layout preset reset
  useEffect(() => {
    if (externalDockCommand && externalDockCommand.nonce !== lastCommandNonceRef.current) {
      lastCommandNonceRef.current = externalDockCommand.nonce;
      prevLayoutRef.current = siteLayout;
      try {
        const cloned = JSON.parse(JSON.stringify(externalDockCommand.state)) as ModularDockState;
        cloned.layoutBasis = siteLayout;
        setDockState(cloned);
      } catch {
        setDockState({ ...externalDockCommand.state, layoutBasis: siteLayout });
      }
      triggerChartResizeSoon();
      return;
    }

    if (prevLayoutRef.current !== siteLayout) {
      prevLayoutRef.current = siteLayout;
      setDockState(buildPresetDockState(siteLayout));
      triggerChartResizeSoon();
    }
  }, [siteLayout, externalDockCommand]);

  // Notify parent controller of latest dock state for instant profile snapshots
  useEffect(() => {
    onDockStateChange?.(dockState);
  }, [dockState, onDockStateChange]);

  // Refit chart canvas immediately whenever mobile user switches back to Chart tab
  useEffect(() => {
    if (mobileActiveSection === 'chart') {
      triggerChartResizeSoon();
    }
  }, [mobileActiveSection]);

  // Persist dock state to localStorage
  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(dockState));
      } catch {
        // ignore storage quota errors
      }
    }, 180);
    return () => window.clearTimeout(t);
  }, [dockState, storageKey]);

  const moduleMap = useMemo(() => {
    const map = new Map<WorkspaceModuleId, WorkspaceModuleDescriptor>();
    for (const m of modules) map.set(m.id, m);
    return map;
  }, [modules]);

  // Open dock-target popover on a specific module header
  const [openDockMenuId, setOpenDockMenuId] = useState<WorkspaceModuleId | null>(null);
  useEffect(() => {
    if (!openDockMenuId) return;
    const onClick = () => setOpenDockMenuId(null);
    window.addEventListener('click', onClick);
    return () => window.removeEventListener('click', onClick);
  }, [openDockMenuId]);

  // Dragging state (tear off docked panel OR move floating panel + drop onto any zone!)
  const [dragState, setDragState] = useState<{
    id: WorkspaceModuleId;
    originZone: DockZone;
    pointerX: number;
    pointerY: number;
    offsetX: number;
    offsetY: number;
    hasMovedEnough: boolean;
    hoverZone: DockZone | null;
  } | null>(null);

  // Floating window corner resize state
  const [floatResizeState, setFloatResizeState] = useState<{
    id: WorkspaceModuleId;
    startX: number;
    startY: number;
    startW: number;
    startH: number;
    startFloatX: number;
    edge: 'se' | 'sw';
  } | null>(null);

  // Left <-> Right column vertical splitter
  const columnsContainerRef = useRef<HTMLDivElement | null>(null);
  const [isDraggingColSplit, setIsDraggingColSplit] = useState(false);

  // Stacked module horizontal height splitter
  const [heightDrag, setHeightDrag] = useState<{
    id: WorkspaceModuleId;
    startY: number;
    startH: number;
  } | null>(null);

  const bringToFront = useCallback((id: WorkspaceModuleId) => {
    setDockState((prev) => {
      const maxZ = Math.max(
        35,
        ...Object.values(prev.modules).map((m) => m.zIndex)
      );
      if (prev.modules[id].zIndex === maxZ) return prev;
      return {
        ...prev,
        modules: {
          ...prev.modules,
          [id]: { ...prev.modules[id], zIndex: maxZ + 1 },
        },
      };
    });
  }, []);

  const moveModuleToZone = useCallback(
    (id: WorkspaceModuleId, zone: DockZone, floatingCoords?: { x: number; y: number }) => {
      setDockState((prev) => {
        const sameZoneCount = Object.entries(prev.modules).filter(
          ([k, m]) => k !== id && m.zone === zone
        ).length;
        const maxZ = Math.max(35, ...Object.values(prev.modules).map((m) => m.zIndex));
        const cur = prev.modules[id];
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
        const nextFloatX = floatingCoords
          ? Math.max(12, Math.min(vw - 260, floatingCoords.x))
          : Math.max(12, Math.min(vw - cur.floatW - 12, cur.floatX));
        const nextFloatY = floatingCoords
          ? Math.max(44, Math.min(vh - 72, floatingCoords.y))
          : Math.max(48, Math.min(vh - 120, cur.floatY));

        return {
          ...prev,
          modules: {
            ...prev.modules,
            [id]: {
              ...cur,
              zone,
              order: sameZoneCount,
              floatX: nextFloatX,
              floatY: nextFloatY,
              zIndex: zone === 'floating' ? maxZ + 1 : cur.zIndex,
            },
          },
        };
      });
      setOpenDockMenuId(null);
      triggerChartResizeSoon();
    },
    []
  );

  const toggleCollapseModule = useCallback((id: WorkspaceModuleId) => {
    setDockState((prev) => ({
      ...prev,
      modules: {
        ...prev.modules,
        [id]: { ...prev.modules[id], collapsed: !prev.modules[id].collapsed },
      },
    }));
    triggerChartResizeSoon();
  }, []);

  const reorderModuleInZone = useCallback((id: WorkspaceModuleId, delta: -1 | 1) => {
    setDockState((prev) => {
      const targetZone = prev.modules[id].zone;
      const inZone = (Object.keys(prev.modules) as WorkspaceModuleId[])
        .filter((k) => prev.modules[k].zone === targetZone)
        .sort((a, b) => prev.modules[a].order - prev.modules[b].order);
      const idx = inZone.indexOf(id);
      const swapIdx = idx + delta;
      if (idx === -1 || swapIdx < 0 || swapIdx >= inZone.length) return prev;
      const nextOrder = [...inZone];
      [nextOrder[idx], nextOrder[swapIdx]] = [nextOrder[swapIdx], nextOrder[idx]];
      const nextModules = { ...prev.modules };
      nextOrder.forEach((modId, i) => {
        nextModules[modId] = { ...nextModules[modId], order: i };
      });
      return { ...prev, modules: nextModules };
    });
  }, []);

  const handleResetLayout = useCallback(() => {
    setDockState(buildPresetDockState(siteLayout));
    triggerChartResizeSoon();
  }, [siteLayout]);

  // Detect which screen edge drop zone the pointer is currently over while dragging
  const detectHoverDockZone = useCallback((clientX: number, clientY: number): DockZone | null => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const edgeBandX = Math.min(130, vw * 0.14);
    const edgeBandTop = 108;
    const edgeBandBottom = vh - 88;

    if (clientY >= 40 && clientY <= edgeBandTop && clientX > edgeBandX && clientX < vw - edgeBandX) {
      return 'top';
    }
    if (clientY >= edgeBandBottom && clientX > edgeBandX && clientX < vw - edgeBandX) {
      return 'bottom';
    }
    if (clientX <= edgeBandX) {
      return 'left';
    }
    if (clientX >= vw - edgeBandX) {
      return 'right';
    }
    return null;
  }, []);

  // Global pointer handlers for tearing off / dragging modules
  useEffect(() => {
    if (!dragState) return;
    const onPointerMove = (e: PointerEvent) => {
      const dx = Math.abs(e.clientX - dragState.pointerX);
      const dy = Math.abs(e.clientY - dragState.pointerY);
      const moved = dragState.hasMovedEnough || dx > 6 || dy > 6;
      const hoverZone = moved ? detectHoverDockZone(e.clientX, e.clientY) : null;

      if (moved && dragState.originZone === 'floating') {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const nextX = Math.max(8, Math.min(vw - 180, e.clientX - dragState.offsetX));
        const nextY = Math.max(40, Math.min(vh - 52, e.clientY - dragState.offsetY));
        setDockState((prev) => ({
          ...prev,
          modules: {
            ...prev.modules,
            [dragState.id]: {
              ...prev.modules[dragState.id],
              floatX: nextX,
              floatY: nextY,
            },
          },
        }));
      }

      setDragState((prev) =>
        prev
          ? {
              ...prev,
              pointerX: moved ? e.clientX : prev.pointerX,
              pointerY: moved ? e.clientY : prev.pointerY,
              hasMovedEnough: moved,
              hoverZone,
            }
          : null
      );
    };

    const onPointerUp = (e: PointerEvent) => {
      if (dragState.hasMovedEnough) {
        const dropZone = detectHoverDockZone(e.clientX, e.clientY);
        if (dropZone) {
          moveModuleToZone(dragState.id, dropZone);
        } else if (dragState.originZone !== 'floating') {
          // Dropped outside dock edges -> tear off into floating window right at cursor!
          moveModuleToZone(dragState.id, 'floating', {
            x: e.clientX - 180,
            y: Math.max(48, e.clientY - 18),
          });
        }
      }
      setDragState(null);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [dragState, detectHoverDockZone, moveModuleToZone]);

  // Global pointer handlers for floating window resize
  useEffect(() => {
    if (!floatResizeState) return;
    const onPointerMove = (e: PointerEvent) => {
      const dx = e.clientX - floatResizeState.startX;
      const dy = e.clientY - floatResizeState.startY;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setDockState((prev) => {
        const cur = prev.modules[floatResizeState.id];
        if (!cur) return prev;
        if (floatResizeState.edge === 'se') {
          const nextW = Math.round(Math.max(280, Math.min(vw - 24, floatResizeState.startW + dx)));
          const nextH = Math.round(Math.max(160, Math.min(vh - 64, floatResizeState.startH + dy)));
          return {
            ...prev,
            modules: {
              ...prev.modules,
              [floatResizeState.id]: { ...cur, floatW: nextW, floatH: nextH },
            },
          };
        } else {
          // Bottom-left handle (natural for RTL!)
          const nextW = Math.round(Math.max(280, Math.min(vw - 24, floatResizeState.startW - dx)));
          const widthDiff = nextW - floatResizeState.startW;
          const nextX = Math.max(8, floatResizeState.startFloatX - widthDiff);
          const nextH = Math.round(Math.max(160, Math.min(vh - 64, floatResizeState.startH + dy)));
          return {
            ...prev,
            modules: {
              ...prev.modules,
              [floatResizeState.id]: {
                ...cur,
                floatX: nextX,
                floatW: nextW,
                floatH: nextH,
              },
            },
          };
        }
      });
      triggerChartResizeSoon();
    };
    const onPointerUp = () => {
      setFloatResizeState(null);
      triggerChartResizeSoon();
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [floatResizeState]);

  // Global pointer handlers for stacked module vertical height resize
  useEffect(() => {
    if (!heightDrag) return;
    const onPointerMove = (e: PointerEvent) => {
      const nextH = Math.round(
        Math.max(110, Math.min(1000, heightDrag.startH + (e.clientY - heightDrag.startY)))
      );
      setDockState((prev) => ({
        ...prev,
        modules: {
          ...prev.modules,
          [heightDrag.id]: { ...prev.modules[heightDrag.id], dockHeight: nextH },
        },
      }));
      triggerChartResizeSoon();
    };
    const onPointerUp = () => {
      setHeightDrag(null);
      triggerChartResizeSoon();
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [heightDrag]);

  // Left <-> Right column vertical splitter drag
  const handleColSplitPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingColSplit(true);
  }, []);

  const handleColSplitPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!isDraggingColSplit) return;
      const el = columnsContainerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      // Left column starts at rect.left, so its width is e.clientX - rect.left
      const rawPct = ((e.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.round(Math.max(24, Math.min(78, rawPct)) * 10) / 10;
      setDockState((prev) => ({ ...prev, leftColumnPct: clamped }));
      triggerChartResizeSoon();
    },
    [isDraggingColSplit]
  );

  const handleColSplitPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!isDraggingColSplit) return;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      setIsDraggingColSplit(false);
      triggerChartResizeSoon();
    },
    [isDraggingColSplit]
  );

  const handleColSplitReset = useCallback(() => {
    const preset = buildPresetDockState(siteLayout);
    setDockState((prev) => ({ ...prev, leftColumnPct: preset.leftColumnPct }));
    triggerChartResizeSoon();
  }, [siteLayout]);

  // Group modules by zone
  const grouped = useMemo(() => {
    const out: Record<DockZone, WorkspaceModuleId[]> = {
      top: [],
      left: [],
      right: [],
      bottom: [],
      floating: [],
    };
    for (const m of modules) {
      const placement = dockState.modules[m.id];
      if (placement) out[placement.zone].push(m.id);
    }
    (Object.keys(out) as DockZone[]).forEach((z) => {
      out[z].sort((a, b) => dockState.modules[a].order - dockState.modules[b].order);
    });
    return out;
  }, [modules, dockState.modules]);

  const startHeaderDrag = useCallback(
    (id: WorkspaceModuleId, e: ReactPointerEvent<HTMLDivElement>) => {
      // Ignore drags starting on interactive buttons inside header
      if ((e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      const placement = dockState.modules[id];
      if (placement.zone === 'floating') {
        bringToFront(id);
      }
      setDragState({
        id,
        originZone: placement.zone,
        pointerX: e.clientX,
        pointerY: e.clientY,
        offsetX: e.clientX - placement.floatX,
        offsetY: e.clientY - placement.floatY,
        hasMovedEnough: false,
        hoverZone: null,
      });
    },
    [dockState.modules, bringToFront]
  );

  const renderModuleCard = (
    id: WorkspaceModuleId,
    zone: DockZone,
    indexInZone: number,
    totalInZone: number
  ) => {
    const desc = moduleMap.get(id);
    const placement = dockState.modules[id];
    if (!desc || !placement) return null;

    const isFloating = zone === 'floating';
    const isCollapsed = placement.collapsed;
    const isMenuOpen = openDockMenuId === id;
    const bodyElRef = { current: null as HTMLDivElement | null };

    const headerBar = (
      <div
        dir="rtl"
        onPointerDown={(e) => startHeaderDrag(id, e)}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          toggleCollapseModule(id);
        }}
        title="برای جابه‌جایی یا کندن ماژول، این نوار را بکشید (دوبار کلیک: جمع/باز کردن)"
        className={`h-8 px-2.5 flex items-center justify-between gap-2 select-none border-b border-slate-200/90 dark:border-[#1E2636] bg-slate-100/90 dark:bg-[#0D1320] text-slate-700 dark:text-slate-200 cursor-grab active:cursor-grabbing shrink-0 ${
          isFloating ? (isCollapsed ? 'rounded-xl border-b-0' : 'rounded-t-xl') : isCollapsed ? 'border-b-0' : ''
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <GripVertical className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
          {desc.icon && <span className="shrink-0 text-blue-500">{desc.icon}</span>}
          <span className="text-[11.5px] font-bold truncate">{desc.title}</span>
          {desc.subtitle && !isCollapsed && (
            <span className="hidden sm:inline text-[10.5px] text-slate-400 dark:text-slate-500 truncate">
              · {desc.subtitle}
            </span>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0 relative">
          {/* Move Up / Down within same docked zone */}
          {!isFloating && totalInZone > 1 && (
            <>
              <button
                type="button"
                disabled={indexInZone === 0}
                onClick={() => reorderModuleInZone(id, -1)}
                title="انتقال به بالا"
                aria-label="انتقال به بالا"
                className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/80 dark:hover:bg-[#1A2233] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                disabled={indexInZone === totalInZone - 1}
                onClick={() => reorderModuleInZone(id, 1)}
                title="انتقال به پایین"
                aria-label="انتقال به پایین"
                className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/80 dark:hover:bg-[#1A2233] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <ArrowDown className="w-3 h-3" />
              </button>
            </>
          )}

          {/* Quick Dock-Anywhere Popover Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOpenDockMenuId((cur) => (cur === id ? null : id));
              }}
              title="چسباندن به بخش دیگر صفحه (چپ / راست / بالا / پایین / شناور)"
              aria-label="تغییر جایگاه ماژول"
              className={`p-1 rounded transition-colors cursor-pointer ${
                isMenuOpen
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/80 dark:hover:bg-[#1A2233]'
              }`}
            >
              {zone === 'left' ? (
                <PanelLeft className="w-3 h-3" />
              ) : zone === 'right' ? (
                <PanelRight className="w-3 h-3" />
              ) : zone === 'top' ? (
                <PanelTop className="w-3 h-3" />
              ) : zone === 'bottom' ? (
                <PanelBottom className="w-3 h-3" />
              ) : (
                <PictureInPicture2 className="w-3 h-3" />
              )}
            </button>

            {isMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute left-0 top-full mt-1 z-50 w-40 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] shadow-xl p-1 flex flex-col gap-0.5 text-[11px]"
              >
                <div className="px-2 py-1 text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                  چسباندن ماژول به:
                </div>
                {(
                  [
                    { z: 'left' as DockZone, label: 'ستون چپ', Icon: PanelLeft },
                    { z: 'right' as DockZone, label: 'ستون راست', Icon: PanelRight },
                    { z: 'top' as DockZone, label: 'بالای صفحه', Icon: PanelTop },
                    { z: 'bottom' as DockZone, label: 'پایین صفحه', Icon: PanelBottom },
                    { z: 'floating' as DockZone, label: 'شناور روی صفحه', Icon: PictureInPicture2 },
                  ] as const
                ).map(({ z, label, Icon }) => {
                  const active = zone === z;
                  return (
                    <button
                      key={z}
                      type="button"
                      onClick={() => moveModuleToZone(id, z)}
                      className={`w-full px-2 py-1.5 rounded-md flex items-center gap-2 text-right transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400 font-semibold'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#151D2E]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Direct Detach / Dock Shortcut Button */}
          {!isFloating ? (
            <button
              type="button"
              onClick={() => moveModuleToZone(id, 'floating')}
              title="کندن و شناور کردن این ماژول"
              aria-label="شناور کردن"
              className="p-1 rounded text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-200/80 dark:hover:bg-[#1A2233] transition-colors cursor-pointer"
            >
              <PictureInPicture2 className="w-3 h-3" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => moveModuleToZone(id, id === 'chart' ? 'left' : 'right')}
              title="چسباندن دوباره داخل صفحه"
              aria-label="چسباندن دوباره"
              className="px-1.5 py-0.5 rounded text-[10px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-500/15 transition-colors cursor-pointer whitespace-nowrap"
            >
              چسباندن
            </button>
          )}

          {/* Collapse / Expand Button */}
          <button
            type="button"
            onClick={() => toggleCollapseModule(id)}
            title={isCollapsed ? 'باز کردن ماژول' : 'جمع کردن ماژول'}
            aria-label={isCollapsed ? 'باز کردن ماژول' : 'جمع کردن ماژول'}
            className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/80 dark:hover:bg-[#1A2233] transition-colors cursor-pointer"
          >
            {isCollapsed ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>
    );

    if (isFloating) {
      return (
        <div
          key={id}
          onPointerDown={() => bringToFront(id)}
          style={{
            left: `${placement.floatX}px`,
            top: `${placement.floatY}px`,
            width: isCollapsed ? '260px' : `${placement.floatW}px`,
            height: isCollapsed ? 'auto' : `${placement.floatH}px`,
            zIndex: placement.zIndex,
          }}
          className="fixed flex flex-col rounded-xl border border-slate-300 dark:border-[#26324A] bg-white dark:bg-[#0B0F17] shadow-2xl overflow-visible"
        >
          {headerBar}
          {!isCollapsed && (
            <div className="flex-1 min-h-0 overflow-auto relative rounded-b-xl">
              {desc.content}
            </div>
          )}

          {/* Bottom-left & Bottom-right Resize Handles for Floating Window */}
          {!isCollapsed && (
            <>
              <div
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  bringToFront(id);
                  setFloatResizeState({
                    id,
                    startX: e.clientX,
                    startY: e.clientY,
                    startW: placement.floatW,
                    startH: placement.floatH,
                    startFloatX: placement.floatX,
                    edge: 'sw',
                  });
                }}
                title="برای تغییر اندازه بکشید"
                className="absolute bottom-0 left-0 w-4 h-4 cursor-nesw-resize z-20 flex items-end justify-start p-0.5 text-slate-400 hover:text-blue-500"
              >
                <span className="w-2.5 h-2.5 border-b-2 border-l-2 border-current rounded-bl-[2px]" />
              </div>
              <div
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  bringToFront(id);
                  setFloatResizeState({
                    id,
                    startX: e.clientX,
                    startY: e.clientY,
                    startW: placement.floatW,
                    startH: placement.floatH,
                    startFloatX: placement.floatX,
                    edge: 'se',
                  });
                }}
                title="برای تغییر اندازه بکشید"
                className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize z-20 flex items-end justify-end p-0.5 text-slate-400 hover:text-blue-500"
              >
                <span className="w-2.5 h-2.5 border-b-2 border-r-2 border-current rounded-br-[2px]" />
              </div>
            </>
          )}
        </div>
      );
    }

    // Docked Module Card + Bottom Horizontal Resizer Line when stacked with another module
    const showBottomResizer = !isCollapsed && (indexInZone < totalInZone - 1 || zone === 'top');

    return (
      <div
        key={id}
        className="w-full min-w-0 flex flex-col bg-white dark:bg-[#0B0F17] border-b border-slate-200 dark:border-[#1E2636]"
      >
        {headerBar}
        {!isCollapsed && (
          <div
            ref={(el) => {
              bodyElRef.current = el;
            }}
            style={
              placement.dockHeight !== null
                ? { height: `${placement.dockHeight}px` }
                : undefined
            }
            className={`w-full min-w-0 ${
              placement.dockHeight !== null ? 'overflow-y-auto' : ''
            }`}
          >
            {desc.content}
          </div>
        )}

        {showBottomResizer && (
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label={`تغییر ارتفاع ${desc.title}`}
            title="برای تغییر ارتفاع این بخش به بالا یا پایین بکشید (دوبار کلیک: اندازه خودکار)"
            onPointerDown={(e) => {
              e.preventDefault();
              const measuredH =
                placement.dockHeight ??
                bodyElRef.current?.getBoundingClientRect().height ??
                280;
              setHeightDrag({
                id,
                startY: e.clientY,
                startH: Math.round(measuredH),
              });
            }}
            onDoubleClick={() => {
              setDockState((prev) => ({
                ...prev,
                modules: {
                  ...prev.modules,
                  [id]: { ...prev.modules[id], dockHeight: null },
                },
              }));
              triggerChartResizeSoon();
            }}
            className={`group h-2.5 w-full cursor-row-resize select-none touch-none flex items-center justify-center border-t transition-colors ${
              heightDrag?.id === id
                ? 'bg-blue-500/20 border-blue-500'
                : 'bg-slate-100/80 dark:bg-[#0D121D] border-slate-200 dark:border-[#1E2636] hover:bg-blue-500/12 hover:border-blue-500/50'
            }`}
          >
            <span
              className={`h-1 w-14 rounded-full transition-colors ${
                heightDrag?.id === id
                  ? 'bg-blue-500'
                  : 'bg-slate-300 dark:bg-slate-600 group-hover:bg-blue-500'
              }`}
            />
          </div>
        )}
      </div>
    );
  };

  const hasLeft = grouped.left.length > 0;
  const hasRight = grouped.right.length > 0;
  const hasBothColumns = hasLeft && hasRight;
  const allFloating =
    grouped.top.length === 0 &&
    grouped.left.length === 0 &&
    grouped.right.length === 0 &&
    grouped.bottom.length === 0;

  if (mobileActiveSection) {
    const chartDesc = moduleMap.get('chart');
    const editorDesc = moduleMap.get('pine_editor');
    const riskDesc = moduleMap.get('risk');
    const savedDesc = moduleMap.get('saved_scripts');

    return (
      <div className="relative flex-1 w-full min-w-0 flex flex-col pb-[74px]">
        {/* Keep live chart mounted so returning to Chart tab is instantaneous */}
        {chartDesc && (
          <div
            className={
              mobileActiveSection === 'chart'
                ? 'w-full min-w-0 flex flex-col'
                : 'hidden'
            }
          >
            {chartDesc.content}
          </div>
        )}

        {/* Strategy Metrics / Trades / Pine Editor */}
        {(mobileActiveSection === 'metrics' ||
          mobileActiveSection === 'trades' ||
          mobileActiveSection === 'editor') &&
          editorDesc && (
            <div className="w-full min-w-0 flex-1 flex flex-col">
              {editorDesc.content}
            </div>
          )}

        {/* Risk Management & Saved Strategies stacked cleanly */}
        {mobileActiveSection === 'risk' && (
          <div className="w-full min-w-0 flex flex-col gap-3 p-2.5">
            {riskDesc && (
              <section className="rounded-2xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0F1420] overflow-hidden shadow-xs">
                <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-[#1E2636] bg-slate-50/90 dark:bg-[#131926] flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100">
                  <span className="text-blue-600 dark:text-blue-400">{riskDesc.icon}</span>
                  <span>{riskDesc.title}</span>
                </div>
                <div className="w-full min-w-0">{riskDesc.content}</div>
              </section>
            )}
            {savedDesc && (
              <section className="rounded-2xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0F1420] overflow-hidden shadow-xs">
                <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-[#1E2636] bg-slate-50/90 dark:bg-[#131926] flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100">
                  <span className="text-blue-600 dark:text-blue-400">{savedDesc.icon}</span>
                  <span>{savedDesc.title}</span>
                </div>
                <div className="w-full min-w-0">{savedDesc.content}</div>
              </section>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative flex-1 w-full min-w-0 flex flex-col">
      {/* TOP FULL-WIDTH DOCK ZONE */}
      {grouped.top.length > 0 && (
        <div className="w-full min-w-0 flex flex-col">
          {grouped.top.map((id, idx) =>
            renderModuleCard(id, 'top', idx, grouped.top.length)
          )}
        </div>
      )}

      {/* MIDDLE SPLIT ZONE: LEFT COLUMN | VERTICAL SPLITTER | RIGHT COLUMN */}
      {(hasLeft || hasRight) && (
        <div
          ref={columnsContainerRef}
          dir="ltr"
          style={
            hasBothColumns
              ? ({ '--ws-left-pct': `${dockState.leftColumnPct}%` } as React.CSSProperties)
              : undefined
          }
          className={
            hasBothColumns
              ? 'w-full min-w-0 grid grid-cols-1 xl:grid-cols-[minmax(300px,var(--ws-left-pct))_10px_minmax(300px,1fr)] xl:items-stretch'
              : 'w-full min-w-0 flex flex-col'
          }
        >
          {/* LEFT COLUMN */}
          {hasLeft && (
            <div
              dir="rtl"
              className={`min-w-0 w-full flex flex-col ${
                hasBothColumns && !grouped.left.includes('chart')
                  ? 'xl:max-h-[calc(100vh-7.5rem)] xl:overflow-y-auto'
                  : ''
              }`}
            >
              {grouped.left.map((id, idx) =>
                renderModuleCard(id, 'left', idx, grouped.left.length)
              )}
            </div>
          )}

          {/* VERTICAL DRAGGABLE SPLITTER LINE BETWEEN LEFT & RIGHT COLUMNS */}
          {hasBothColumns && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="تغییر عرض ستون چپ و راست"
              title="برای تغییر اندازه عرض ستون چپ و راست بکشید (دوبار کلیک: اندازه پیش‌فرض)"
              onPointerDown={handleColSplitPointerDown}
              onPointerMove={handleColSplitPointerMove}
              onPointerUp={handleColSplitPointerUp}
              onPointerCancel={handleColSplitPointerUp}
              onDoubleClick={handleColSplitReset}
              className={`hidden xl:flex relative cursor-col-resize select-none touch-none items-center justify-center border-x transition-colors group ${
                isDraggingColSplit
                  ? 'bg-blue-500/20 border-blue-500'
                  : 'bg-slate-100/80 dark:bg-[#0D121D] border-slate-200 dark:border-[#1E2636] hover:bg-blue-500/12 hover:border-blue-500/50'
              }`}
            >
              <span
                className={`w-1 h-20 rounded-full transition-colors ${
                  isDraggingColSplit
                    ? 'bg-blue-500'
                    : 'bg-slate-300 dark:bg-slate-600 group-hover:bg-blue-500'
                }`}
              />
            </div>
          )}

          {/* RIGHT COLUMN */}
          {hasRight && (
            <div
              dir="rtl"
              className={`min-w-0 w-full flex flex-col ${
                hasBothColumns && !grouped.right.includes('chart')
                  ? 'xl:max-h-[calc(100vh-7.5rem)] xl:overflow-y-auto'
                  : ''
              }`}
            >
              {grouped.right.map((id, idx) =>
                renderModuleCard(id, 'right', idx, grouped.right.length)
              )}
            </div>
          )}
        </div>
      )}

      {/* BOTTOM FULL-WIDTH DOCK ZONE */}
      {grouped.bottom.length > 0 && (
        <div className="w-full min-w-0 flex flex-col">
          {grouped.bottom.map((id, idx) =>
            renderModuleCard(id, 'bottom', idx, grouped.bottom.length)
          )}
        </div>
      )}

      {/* EMPTY CANVAS SAFETY RECOVERY (if user floated all 4 modules) */}
      {allFloating && (
        <div
          dir="rtl"
          className="flex-1 min-h-[55vh] flex flex-col items-center justify-center gap-3 p-6 text-center text-slate-500 dark:text-slate-400"
        >
          <p className="text-xs">
            همه ماژول‌ها در حالت شناور هستند. برای چسباندن، هر ماژول را به لبه‌های صفحه بکشید یا چیدمان را بازنشانی کنید.
          </p>
          <button
            type="button"
            onClick={handleResetLayout}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            بازنشانی چیدمان ماژول‌ها
          </button>
        </div>
      )}

      {/* FLOATING MODULES LAYER */}
      {grouped.floating.map((id, idx) =>
        renderModuleCard(id, 'floating', idx, grouped.floating.length)
      )}

      {/* LIVE EDGE DROP-ZONE GUIDES WHILE DRAGGING A MODULE */}
      {dragState?.hasMovedEnough && (
        <div className="fixed inset-0 z-[999] pointer-events-none">
          {/* Top Drop Zone */}
          <div
            className={`fixed top-11 left-[14%] right-[14%] h-14 rounded-xl border-2 border-dashed flex items-center justify-center text-xs font-bold transition-all ${
              dragState.hoverZone === 'top'
                ? 'bg-blue-500/25 border-blue-500 text-blue-700 dark:text-blue-200 scale-[1.01]'
                : 'bg-slate-900/10 dark:bg-white/5 border-slate-400/50 text-slate-600 dark:text-slate-300'
            }`}
          >
            چسباندن به بالای صفحه
          </div>

          {/* Bottom Drop Zone */}
          <div
            className={`fixed bottom-3 left-[14%] right-[14%] h-14 rounded-xl border-2 border-dashed flex items-center justify-center text-xs font-bold transition-all ${
              dragState.hoverZone === 'bottom'
                ? 'bg-blue-500/25 border-blue-500 text-blue-700 dark:text-blue-200 scale-[1.01]'
                : 'bg-slate-900/10 dark:bg-white/5 border-slate-400/50 text-slate-600 dark:text-slate-300'
            }`}
          >
            چسباندن به پایین صفحه
          </div>

          {/* Left Drop Zone */}
          <div
            className={`fixed top-20 bottom-20 left-3 w-28 rounded-xl border-2 border-dashed flex items-center justify-center text-xs font-bold text-center px-2 transition-all ${
              dragState.hoverZone === 'left'
                ? 'bg-blue-500/25 border-blue-500 text-blue-700 dark:text-blue-200 scale-[1.01]'
                : 'bg-slate-900/10 dark:bg-white/5 border-slate-400/50 text-slate-600 dark:text-slate-300'
            }`}
          >
            چسباندن به چپ
          </div>

          {/* Right Drop Zone */}
          <div
            className={`fixed top-20 bottom-20 right-3 w-28 rounded-xl border-2 border-dashed flex items-center justify-center text-xs font-bold text-center px-2 transition-all ${
              dragState.hoverZone === 'right'
                ? 'bg-blue-500/25 border-blue-500 text-blue-700 dark:text-blue-200 scale-[1.01]'
                : 'bg-slate-900/10 dark:bg-white/5 border-slate-400/50 text-slate-600 dark:text-slate-300'
            }`}
          >
            چسباندن به راست
          </div>

          {/* Floating drag ghost pill following cursor when detaching a docked panel */}
          {dragState.originZone !== 'floating' && (
            <div
              style={{
                left: `${dragState.pointerX + 14}px`,
                top: `${dragState.pointerY + 14}px`,
              }}
              className="fixed px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-bold shadow-lg whitespace-nowrap"
            >
              {moduleMap.get(dragState.id)?.title} ·{' '}
              {dragState.hoverZone === 'left'
                ? 'رها کنید: ستون چپ'
                : dragState.hoverZone === 'right'
                  ? 'رها کنید: ستون راست'
                  : dragState.hoverZone === 'top'
                    ? 'رها کنید: بالا'
                    : dragState.hoverZone === 'bottom'
                      ? 'رها کنید: پایین'
                      : 'رها کنید: پنجره شناور'}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
