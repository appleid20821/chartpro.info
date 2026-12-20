import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { IChartApi, ISeriesApi, Logical, Time } from 'lightweight-charts';
import { Check, Copy, Divide, Trash2, X } from 'lucide-react';
import type { Candle } from '../types/market';
import {
  DRAWING_COLORS,
  FIB_LEVELS,
  TOOL_LABELS,
  type ChartDrawing,
  type DrawingPoint,
  type DrawingTool,
} from '../types/drawings';
import { formatAssetPrice } from '../lib/format';

interface ChartDrawingOverlayProps {
  chart: IChartApi | null;
  candleSeries: ISeriesApi<'Candlestick', Time> | null;
  candles: Candle[];
  activeTool: DrawingTool;
  onSelectTool: (tool: DrawingTool) => void;
  activeColor: string;
  onSelectColor: (hex: string) => void;
  magnetEnabled: boolean;
  stayInDrawingMode: boolean;
  drawingsHidden: boolean;
  drawings: ChartDrawing[];
  selectedId: string | null;
  onSelectId: (id: string | null) => void;
  onAddDrawing: (drawing: ChartDrawing) => void;
  onUpdateDrawing: (id: string, updater: (prev: ChartDrawing) => ChartDrawing, commitHistory?: boolean) => void;
  onDeleteDrawing: (id: string) => void;
  onDuplicateDrawing: (id: string) => void;
  isDark: boolean;
  viewportTick: number;
}

interface ScreenPt {
  x: number;
  y: number;
}

interface DragState {
  mode: 'handle' | 'move';
  drawingId: string;
  handleIndex: number;
  startScreen: ScreenPt;
  startPoint: DrawingPoint;
  initialPoints: DrawingPoint[];
}

interface TextEditorState {
  mode: 'create' | 'edit';
  drawingId?: string;
  point: DrawingPoint;
  screen: ScreenPt;
  value: string;
}

function createId(): string {
  return `drw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function getBarStepSec(candles: Candle[]): number {
  if (candles.length < 2) return 900;
  const sampleCount = Math.min(20, candles.length - 1);
  const diffs: number[] = [];
  for (let i = candles.length - sampleCount; i < candles.length; i++) {
    const d = candles[i].time - candles[i - 1].time;
    if (d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return 900;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)] || 900;
}

function timeToLogical(time: number, candles: Candle[], stepSec: number): number {
  const n = candles.length;
  if (n === 0) return 0;
  if (time <= candles[0].time) {
    return (time - candles[0].time) / stepSec;
  }
  if (time >= candles[n - 1].time) {
    return n - 1 + (time - candles[n - 1].time) / stepSec;
  }
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time <= time) lo = mid;
    else hi = mid;
  }
  const t0 = candles[lo].time;
  const t1 = candles[hi].time;
  const span = t1 - t0;
  return span > 0 ? lo + (time - t0) / span : lo;
}

function logicalToTime(logical: number, candles: Candle[], stepSec: number): number {
  const n = candles.length;
  if (n === 0) return Math.floor(Date.now() / 1000);
  if (logical <= 0) {
    return candles[0].time + logical * stepSec;
  }
  if (logical >= n - 1) {
    return candles[n - 1].time + (logical - (n - 1)) * stepSec;
  }
  const lo = Math.floor(logical);
  const hi = Math.min(n - 1, lo + 1);
  const frac = logical - lo;
  return candles[lo].time + frac * (candles[hi].time - candles[lo].time);
}

function formatDuration(sec: number): string {
  const abs = Math.abs(Math.round(sec));
  if (abs < 60) return `${abs}s`;
  const mins = Math.floor(abs / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remM = mins % 60;
  if (hours < 24) return remM > 0 ? `${hours}h ${remM}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return remH > 0 ? `${days}d ${remH}h` : `${days}d`;
}

function formatTimeTag(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${m}/${day} ${hh}:${mm}`;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(59, 130, 246, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function ChartDrawingOverlay({
  chart,
  candleSeries,
  candles,
  activeTool,
  onSelectTool,
  activeColor,
  onSelectColor,
  magnetEnabled,
  stayInDrawingMode,
  drawingsHidden,
  drawings,
  selectedId,
  onSelectId,
  onAddDrawing,
  onUpdateDrawing,
  onDeleteDrawing,
  onDuplicateDrawing,
  isDark,
  viewportTick,
}: ChartDrawingOverlayProps) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [draft, setDraft] = useState<ChartDrawing | null>(null);
  const [textEditor, setTextEditor] = useState<TextEditorState | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const draftStartScreenRef = useRef<ScreenPt | null>(null);
  const isPointerDrawingRef = useRef(false);

  const stepSec = useMemo(() => getBarStepSec(candles), [candles]);

  // Track overlay dimensions accurately
  useEffect(() => {
    const el = overlayRef.current;
    if (!el) return;
    const update = () => {
      setSize({ width: el.clientWidth, height: el.clientHeight });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Cancel draft when tool changes
  useEffect(() => {
    setDraft(null);
    isPointerDrawingRef.current = false;
    draftStartScreenRef.current = null;
  }, [activeTool]);

  // Temporarily disable chart scroll/scale while actively dragging a drawing or brush
  useEffect(() => {
    if (!chart) return;
    const shouldLock = Boolean(dragState) || (activeTool === 'brush' && Boolean(draft));
    chart.applyOptions({
      handleScroll: !shouldLock,
      handleScale: !shouldLock,
    });
    return () => {
      try {
        chart.applyOptions({ handleScroll: true, handleScale: true });
      } catch {
        // chart disposed
      }
    };
  }, [chart, dragState, activeTool, draft]);

  // Project (time, price) -> screen (x, y) using logical index for seamless whitespace & offscreen support
  const projectPoint = useCallback(
    (pt: DrawingPoint): ScreenPt | null => {
      if (!chart || !candleSeries || candles.length === 0) return null;
      const logical = timeToLogical(pt.time, candles, stepSec);
      const x = chart.timeScale().logicalToCoordinate(logical as Logical);
      const y = candleSeries.priceToCoordinate(pt.price);
      if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) return null;
      return { x, y };
    },
    // viewportTick ensures projection re-runs whenever chart pans/zooms
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chart, candleSeries, candles, stepSec, viewportTick]
  );

  // Unproject local (x, y) -> (time, price) with optional OHLC Magnet snap
  const unprojectLocal = useCallback(
    (x: number, y: number, allowMagnet = true): DrawingPoint | null => {
      if (!chart || !candleSeries || candles.length === 0) return null;
      const logical = chart.timeScale().coordinateToLogical(x);
      const price = candleSeries.coordinateToPrice(y);
      if (logical === null || price === null || !Number.isFinite(logical) || !Number.isFinite(price)) {
        return null;
      }

      let snappedTime = logicalToTime(Number(logical), candles, stepSec);
      let snappedPrice: number = Number(price);

      if (allowMagnet && magnetEnabled) {
        const idx = Math.round(Number(logical));
        if (idx >= 0 && idx < candles.length) {
          const c = candles[idx];
          const candidates = [c.high, c.low, c.open, c.close];
          let bestDist = 26; // px threshold for magnet snap
          let bestPrice: number | null = null;
          for (const candPrice of candidates) {
            const cy = candleSeries.priceToCoordinate(candPrice);
            if (cy !== null && Number.isFinite(Number(cy))) {
              const dist = Math.abs(Number(cy) - y);
              if (dist < bestDist) {
                bestDist = dist;
                bestPrice = candPrice;
              }
            }
          }
          if (bestPrice !== null) {
            snappedTime = c.time;
            snappedPrice = bestPrice;
          }
        }
      }

      return { time: snappedTime, price: snappedPrice };
    },
    [chart, candleSeries, candles, stepSec, magnetEnabled]
  );

  const getLocalXY = useCallback((clientX: number, clientY: number): ScreenPt => {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: clientX - rect.left, y: clientY - rect.top };
  }, []);

  // Build smart default Long/Short Risk-Reward box around clicked entry point
  const createPositionDrawing = useCallback(
    (tool: 'long' | 'short', entryPt: DrawingPoint): ChartDrawing => {
      const topPrice = candleSeries?.coordinateToPrice(40);
      const botPrice = candleSeries?.coordinateToPrice(Math.max(80, size.height - 60));
      const visibleSpan =
        topPrice !== null && botPrice !== null && topPrice !== undefined && botPrice !== undefined
          ? Math.abs(topPrice - botPrice)
          : entryPt.price * 0.08;
      const slDist = Math.max(entryPt.price * 0.005, visibleSpan * 0.12);
      const tpDist = slDist * 2; // Default clean 1:2 Risk-Reward
      const endTime = entryPt.time + stepSec * 18;

      const tpPrice = tool === 'long' ? entryPt.price + tpDist : Math.max(0, entryPt.price - tpDist);
      const slPrice = tool === 'long' ? Math.max(0, entryPt.price - slDist) : entryPt.price + slDist;

      return {
        id: createId(),
        tool,
        color: tool === 'long' ? '#10B981' : '#F43F5E',
        points: [
          { time: entryPt.time, price: entryPt.price },
          { time: endTime, price: tpPrice },
          { time: entryPt.time, price: slPrice },
        ],
      };
    },
    [candleSeries, size.height, stepSec]
  );

  const finalizeDraft = useCallback(
    (completed: ChartDrawing) => {
      onAddDrawing(completed);
      onSelectId(completed.id);
      setDraft(null);
      isPointerDrawingRef.current = false;
      draftStartScreenRef.current = null;
      if (!stayInDrawingMode) {
        onSelectTool('select');
      }
    },
    [onAddDrawing, onSelectId, stayInDrawingMode, onSelectTool]
  );

  // Pointer handlers on the capture plane when a drawing tool is active
  const handleDrawPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || activeTool === 'select') return;
    e.preventDefault();
    e.stopPropagation();

    const local = getLocalXY(e.clientX, e.clientY);
    const pt = unprojectLocal(local.x, local.y, activeTool !== 'brush');
    if (!pt) return;

    // 1-click tools
    if (activeTool === 'hline' || activeTool === 'vline') {
      finalizeDraft({
        id: createId(),
        tool: activeTool,
        color: activeColor,
        points: [pt],
      });
      return;
    }

    if (activeTool === 'long' || activeTool === 'short') {
      finalizeDraft(createPositionDrawing(activeTool, pt));
      return;
    }

    if (activeTool === 'text') {
      setTextEditor({
        mode: 'create',
        point: pt,
        screen: local,
        value: '',
      });
      return;
    }

    // Freehand brush starts collecting points on drag
    if (activeTool === 'brush') {
      (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
      isPointerDrawingRef.current = true;
      draftStartScreenRef.current = local;
      setDraft({
        id: createId(),
        tool: 'brush',
        color: activeColor,
        points: [pt],
      });
      return;
    }

    // 2-point tools (ruler, rect, trendline, ray, fib): support BOTH click-move-click AND drag-release!
    if (!draft) {
      (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
      isPointerDrawingRef.current = true;
      draftStartScreenRef.current = local;
      setDraft({
        id: createId(),
        tool: activeTool,
        color: activeColor,
        points: [pt, pt],
        showMidline: activeTool === 'rect' ? true : undefined,
      });
    } else {
      // Second click finishes 2-point drawing
      finalizeDraft({
        ...draft,
        points: [draft.points[0], pt],
      });
    }
  };

  const handleDrawPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draft) return;
    const local = getLocalXY(e.clientX, e.clientY);
    const pt = unprojectLocal(local.x, local.y, draft.tool !== 'brush');
    if (!pt) return;

    if (draft.tool === 'brush') {
      if (!isPointerDrawingRef.current) return;
      const last = draftStartScreenRef.current;
      if (last && Math.hypot(local.x - last.x, local.y - last.y) < 4) return;
      draftStartScreenRef.current = local;
      setDraft((prev) =>
        prev ? { ...prev, points: prev.points.length < 350 ? [...prev.points, pt] : prev.points } : null
      );
      return;
    }

    setDraft((prev) => (prev ? { ...prev, points: [prev.points[0], pt] } : null));
  };

  const handleDrawPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draft || !isPointerDrawingRef.current) return;
    isPointerDrawingRef.current = false;

    const local = getLocalXY(e.clientX, e.clientY);
    const start = draftStartScreenRef.current;
    const dist = start ? Math.hypot(local.x - start.x, local.y - start.y) : 0;

    if (draft.tool === 'brush') {
      if (draft.points.length >= 2) {
        finalizeDraft(draft);
      } else {
        setDraft(null);
      }
      return;
    }

    // If user dragged > 12px, finish immediately; otherwise keep open for 2nd click!
    if (dist > 12) {
      const pt = unprojectLocal(local.x, local.y, true);
      finalizeDraft({
        ...draft,
        points: [draft.points[0], pt ?? draft.points[1]],
      });
    }
  };

  // Dragging handles or bodies of existing drawings in 'select' mode
  useEffect(() => {
    if (!dragState) return;

    const onMove = (e: PointerEvent) => {
      const local = getLocalXY(e.clientX, e.clientY);
      const currentPt = unprojectLocal(local.x, local.y, dragState.mode === 'handle');
      if (!currentPt) return;

      onUpdateDrawing(
        dragState.drawingId,
        (prev) => {
          if (dragState.mode === 'handle') {
            const nextPts = [...prev.points];
            if (prev.tool === 'long' || prev.tool === 'short') {
              // points[0]=entry(t1,entry), points[1]=tp(t2,tp), points[2]=sl(t1,sl)
              if (dragState.handleIndex === 0) {
                const dTime = currentPt.time - prev.points[0].time;
                nextPts[0] = { time: currentPt.time, price: currentPt.price };
                nextPts[1] = { time: prev.points[1].time + dTime, price: prev.points[1].price };
                nextPts[2] = { time: currentPt.time, price: prev.points[2].price };
              } else if (dragState.handleIndex === 1) {
                nextPts[1] = {
                  time: Math.max(prev.points[0].time + stepSec, currentPt.time),
                  price: currentPt.price,
                };
              } else if (dragState.handleIndex === 2) {
                nextPts[2] = { time: prev.points[0].time, price: currentPt.price };
              }
            } else {
              nextPts[dragState.handleIndex] = currentPt;
            }
            return { ...prev, points: nextPts };
          }

          // Body move: translate all points by delta (time, price)
          const dt = currentPt.time - dragState.startPoint.time;
          const dp = currentPt.price - dragState.startPoint.price;
          return {
            ...prev,
            points: dragState.initialPoints.map((p) => ({
              time: p.time + dt,
              price: Math.max(0, p.price + dp),
            })),
          };
        },
        false
      );
    };

    const onUp = () => {
      setDragState(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [dragState, getLocalXY, unprojectLocal, onUpdateDrawing, stepSec]);

  const startHandleDrag = (e: React.PointerEvent, drawing: ChartDrawing, handleIndex: number) => {
    if (activeTool !== 'select' || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const local = getLocalXY(e.clientX, e.clientY);
    const pt = unprojectLocal(local.x, local.y, false);
    if (!pt) return;
    onSelectId(drawing.id);
    setDragState({
      mode: 'handle',
      drawingId: drawing.id,
      handleIndex,
      startScreen: local,
      startPoint: pt,
      initialPoints: drawing.points.map((p) => ({ ...p })),
    });
  };

  const startBodyDrag = (e: React.PointerEvent, drawing: ChartDrawing) => {
    if (activeTool !== 'select' || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const local = getLocalXY(e.clientX, e.clientY);
    const pt = unprojectLocal(local.x, local.y, false);
    if (!pt) return;
    onSelectId(drawing.id);
    setDragState({
      mode: 'move',
      drawingId: drawing.id,
      handleIndex: -1,
      startScreen: local,
      startPoint: pt,
      initialPoints: drawing.points.map((p) => ({ ...p })),
    });
  };

  const commitTextEditor = () => {
    if (!textEditor) return;
    const trimmed = textEditor.value.trim();
    if (!trimmed) {
      setTextEditor(null);
      return;
    }
    if (textEditor.mode === 'create') {
      finalizeDraft({
        id: createId(),
        tool: 'text',
        color: activeColor,
        points: [textEditor.point],
        text: trimmed.slice(0, 120),
      });
    } else if (textEditor.drawingId) {
      onUpdateDrawing(
        textEditor.drawingId,
        (prev) => ({ ...prev, text: trimmed.slice(0, 120) }),
        true
      );
    }
    setTextEditor(null);
  };

  const selectedDrawing = useMemo(
    () => drawings.find((d) => d.id === selectedId) ?? null,
    [drawings, selectedId]
  );

  // Plot area bounds (keep clear of right price axis ~66px and bottom time axis ~26px)
  const plotWidth = Math.max(0, size.width - 64);
  const plotHeight = Math.max(0, size.height - 26);

  const renderDrawing = (d: ChartDrawing, isDraft: boolean) => {
    const isSelected = !isDraft && selectedId === d.id;
    const interactiveClass =
      !isDraft && activeTool === 'select' ? 'pointer-events-auto cursor-move' : 'pointer-events-none';
    const handleClass =
      !isDraft && activeTool === 'select' ? 'pointer-events-auto cursor-grab' : 'pointer-events-none';

    const renderHandle = (pt: ScreenPt, idx: number, color = d.color) => {
      if (!isSelected && !isDraft) return null;
      return (
        <g key={`h-${idx}`}>
          <circle
            cx={pt.x}
            cy={pt.y}
            r={9}
            fill="transparent"
            className={handleClass}
            onPointerDown={(e) => startHandleDrag(e, d, idx)}
          />
          <circle
            cx={pt.x}
            cy={pt.y}
            r={4.5}
            fill={isDark ? '#0D121D' : '#FFFFFF'}
            stroke={color}
            strokeWidth={2}
            className="pointer-events-none"
          />
        </g>
      );
    };

    // 1) HORIZONTAL LINE
    if (d.tool === 'hline' && d.points[0]) {
      const p = projectPoint(d.points[0]);
      if (!p) return null;
      return (
        <g key={d.id}>
          <line
            x1={0}
            y1={p.y}
            x2={plotWidth}
            y2={p.y}
            stroke="transparent"
            strokeWidth={14}
            className={interactiveClass}
            onPointerDown={(e) => startBodyDrag(e, d)}
          />
          <line
            x1={0}
            y1={p.y}
            x2={plotWidth}
            y2={p.y}
            stroke={d.color}
            strokeWidth={isSelected ? 2 : 1.5}
            strokeDasharray={isSelected ? '6 3' : undefined}
            className="pointer-events-none"
          />
          <g className="pointer-events-none" transform={`translate(${Math.max(6, plotWidth - 78)}, ${p.y - 10})`}>
            <rect width={74} height={20} rx={4} fill={d.color} />
            <text
              x={37}
              y={13.5}
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize={10}
              fontFamily="JetBrains Mono, monospace"
              fontWeight={600}
            >
              {formatAssetPrice(d.points[0].price)}
            </text>
          </g>
        </g>
      );
    }

    // 2) VERTICAL LINE
    if (d.tool === 'vline' && d.points[0]) {
      const p = projectPoint(d.points[0]);
      if (!p) return null;
      return (
        <g key={d.id}>
          <line
            x1={p.x}
            y1={0}
            x2={p.x}
            y2={plotHeight}
            stroke="transparent"
            strokeWidth={14}
            className={interactiveClass}
            onPointerDown={(e) => startBodyDrag(e, d)}
          />
          <line
            x1={p.x}
            y1={0}
            x2={p.x}
            y2={plotHeight}
            stroke={d.color}
            strokeWidth={isSelected ? 2 : 1.5}
            strokeDasharray="4 4"
            className="pointer-events-none"
          />
          <g className="pointer-events-none" transform={`translate(${Math.max(4, p.x - 36)}, ${Math.max(4, plotHeight - 22)})`}>
            <rect width={72} height={18} rx={4} fill={d.color} />
            <text
              x={36}
              y={12.5}
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize={9.5}
              fontFamily="JetBrains Mono, monospace"
              fontWeight={600}
            >
              {formatTimeTag(d.points[0].time)}
            </text>
          </g>
        </g>
      );
    }

    // 3) TRENDLINE & RAY
    if ((d.tool === 'trendline' || d.tool === 'ray') && d.points.length >= 2) {
      const p1 = projectPoint(d.points[0]);
      const p2 = projectPoint(d.points[1]);
      if (!p1 || !p2) return null;

      let endX = p2.x;
      let endY = p2.y;
      if (d.tool === 'ray') {
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const len = Math.hypot(dx, dy);
        if (len > 1) {
          const factor = (plotWidth + plotHeight) / len;
          endX = p1.x + dx * factor;
          endY = p1.y + dy * factor;
        }
      }

      return (
        <g key={d.id}>
          <line
            x1={p1.x}
            y1={p1.y}
            x2={endX}
            y2={endY}
            stroke="transparent"
            strokeWidth={14}
            className={interactiveClass}
            onPointerDown={(e) => startBodyDrag(e, d)}
          />
          <line
            x1={p1.x}
            y1={p1.y}
            x2={endX}
            y2={endY}
            stroke={d.color}
            strokeWidth={isSelected ? 2.25 : 1.75}
            className="pointer-events-none"
          />
          {renderHandle(p1, 0)}
          {renderHandle(p2, 1)}
        </g>
      );
    }

    // 4) BOX / RECTANGLE (Order Block / Supply-Demand Zone)
    if (d.tool === 'rect' && d.points.length >= 2) {
      const p1 = projectPoint(d.points[0]);
      const p2 = projectPoint(d.points[1]);
      if (!p1 || !p2) return null;
      const x = Math.min(p1.x, p2.x);
      const y = Math.min(p1.y, p2.y);
      const w = Math.max(2, Math.abs(p2.x - p1.x));
      const h = Math.max(2, Math.abs(p2.y - p1.y));
      const midY = y + h / 2;

      return (
        <g key={d.id}>
          <rect
            x={x}
            y={y}
            width={w}
            height={h}
            fill={hexToRgba(d.color, isSelected ? 0.2 : 0.14)}
            stroke={d.color}
            strokeWidth={isSelected ? 2 : 1.5}
            className={interactiveClass}
            onPointerDown={(e) => startBodyDrag(e, d)}
          />
          {d.showMidline !== false && h > 16 && (
            <line
              x1={x}
              y1={midY}
              x2={x + w}
              y2={midY}
              stroke={d.color}
              strokeWidth={1}
              strokeOpacity={0.65}
              strokeDasharray="4 4"
              className="pointer-events-none"
            />
          )}
          {renderHandle(p1, 0)}
          {renderHandle(p2, 1)}
        </g>
      );
    }

    // 5) RULER / PRICE & DATE RANGE MEASURE TOOL
    if (d.tool === 'ruler' && d.points.length >= 2) {
      const p1 = projectPoint(d.points[0]);
      const p2 = projectPoint(d.points[1]);
      if (!p1 || !p2) return null;
      const x = Math.min(p1.x, p2.x);
      const y = Math.min(p1.y, p2.y);
      const w = Math.max(2, Math.abs(p2.x - p1.x));
      const h = Math.max(2, Math.abs(p2.y - p1.y));

      const priceDiff = d.points[1].price - d.points[0].price;
      const pctDiff = d.points[0].price > 0 ? (priceDiff / d.points[0].price) * 100 : 0;
      const isUp = priceDiff >= 0;
      const tone = isUp ? '#10B981' : '#F43F5E';

      const log1 = timeToLogical(d.points[0].time, candles, stepSec);
      const log2 = timeToLogical(d.points[1].time, candles, stepSec);
      const bars = Math.max(0, Math.round(Math.abs(log2 - log1)));
      const durText = formatDuration(d.points[1].time - d.points[0].time);

      const badgeW = 166;
      const badgeH = 38;
      const badgeX = Math.max(6, Math.min(plotWidth - badgeW - 6, x + w / 2 - badgeW / 2));
      const badgeY = isUp
        ? Math.max(6, y - badgeH - 8)
        : Math.min(plotHeight - badgeH - 6, y + h + 8);

      const midX = x + w / 2;
      const midY = y + h / 2;

      return (
        <g key={d.id}>
          <rect
            x={x}
            y={y}
            width={w}
            height={h}
            fill={hexToRgba(tone, 0.16)}
            stroke={tone}
            strokeWidth={isSelected ? 2 : 1.25}
            className={interactiveClass}
            onPointerDown={(e) => startBodyDrag(e, d)}
          />
          {/* Crosshair Measure Lines inside Ruler Box */}
          <line
            x1={midX}
            y1={p1.y}
            x2={midX}
            y2={p2.y}
            stroke={tone}
            strokeWidth={1.25}
            strokeDasharray="3 3"
            className="pointer-events-none"
          />
          <line
            x1={p1.x}
            y1={midY}
            x2={p2.x}
            y2={midY}
            stroke={tone}
            strokeWidth={1.25}
            strokeDasharray="3 3"
            className="pointer-events-none"
          />
          {/* Floating TradingView Measure Badge */}
          <g className="pointer-events-none" transform={`translate(${badgeX}, ${badgeY})`}>
            <rect width={badgeW} height={badgeH} rx={6} fill={tone} fillOpacity={0.95} />
            <text
              x={badgeW / 2}
              y={15}
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize={10.5}
              fontFamily="JetBrains Mono, monospace"
              fontWeight={700}
            >
              {`${isUp ? '+' : '-'}${formatAssetPrice(Math.abs(priceDiff))} (${isUp ? '+' : ''}${pctDiff.toFixed(2)}%)`}
            </text>
            <text
              x={badgeW / 2}
              y={30}
              textAnchor="middle"
              fill="rgba(255,255,255,0.92)"
              fontSize={9.5}
              fontFamily="JetBrains Mono, monospace"
            >
              {`${bars} bars · ${durText}`}
            </text>
          </g>
          {renderHandle(p1, 0, tone)}
          {renderHandle(p2, 1, tone)}
        </g>
      );
    }

    // 6) FIBONACCI RETRACEMENT
    if (d.tool === 'fib' && d.points.length >= 2) {
      const p1 = projectPoint(d.points[0]);
      const p2 = projectPoint(d.points[1]);
      if (!p1 || !p2) return null;
      const xLeft = Math.min(p1.x, p2.x);
      const xRight = Math.max(p1.x, p2.x);
      const spanW = Math.max(20, xRight - xLeft);
      const priceRange = d.points[0].price - d.points[1].price;

      const levelCoords = FIB_LEVELS.map((lvl) => {
        const price = d.points[1].price + priceRange * lvl.ratio;
        const rawY = candleSeries?.priceToCoordinate(price);
        const numY: number | null =
          rawY !== null && rawY !== undefined && Number.isFinite(Number(rawY))
            ? Number(rawY)
            : null;
        return { ...lvl, price, y: numY };
      }).filter((l): l is (typeof FIB_LEVELS)[number] & { price: number; y: number } => l.y !== null);

      return (
        <g key={d.id}>
          {/* Shaded bands between Fib levels */}
          {levelCoords.slice(0, -1).map((lvl, idx) => {
            const next = levelCoords[idx + 1];
            const bandY = Math.min(lvl.y, next.y);
            const bandH = Math.abs(next.y - lvl.y);
            return (
              <rect
                key={`band-${lvl.label}`}
                x={xLeft}
                y={bandY}
                width={spanW}
                height={bandH}
                fill={hexToRgba(lvl.color, 0.08)}
                className={interactiveClass}
                onPointerDown={(e) => startBodyDrag(e, d)}
              />
            );
          })}

          {/* Diagonal anchor line */}
          <line
            x1={p1.x}
            y1={p1.y}
            x2={p2.x}
            y2={p2.y}
            stroke={isDark ? '#94A3B8' : '#64748B'}
            strokeWidth={1}
            strokeDasharray="4 4"
            className="pointer-events-none"
          />

          {/* Horizontal Fib level lines & price labels */}
          {levelCoords.map((lvl) => (
            <g key={`lvl-${lvl.label}`} className="pointer-events-none">
              <line
                x1={xLeft}
                y1={lvl.y}
                x2={xLeft + spanW}
                y2={lvl.y}
                stroke={lvl.color}
                strokeWidth={lvl.ratio === 0.5 || lvl.ratio === 0.618 ? 1.5 : 1}
              />
              <text
                x={xLeft + 4}
                y={lvl.y - 3}
                fill={lvl.color}
                fontSize={9.5}
                fontFamily="JetBrains Mono, monospace"
                fontWeight={600}
              >
                {`${lvl.label} (${formatAssetPrice(lvl.price)})`}
              </text>
            </g>
          ))}
          {renderHandle(p1, 0, '#3B82F6')}
          {renderHandle(p2, 1, '#3B82F6')}
        </g>
      );
    }

    // 7) LONG / SHORT POSITION RISK-REWARD TOOL
    if ((d.tool === 'long' || d.tool === 'short') && d.points.length >= 3) {
      const pEntry = projectPoint(d.points[0]);
      const pTp = projectPoint(d.points[1]);
      const pSl = projectPoint(d.points[2]);
      if (!pEntry || !pTp || !pSl) return null;

      const xLeft = Math.min(pEntry.x, pTp.x);
      const w = Math.max(48, Math.abs(pTp.x - pEntry.x));

      const tpY = Math.min(pEntry.y, pTp.y);
      const tpH = Math.max(2, Math.abs(pTp.y - pEntry.y));
      const slY = Math.min(pEntry.y, pSl.y);
      const slH = Math.max(2, Math.abs(pSl.y - pEntry.y));

      const entryPrice = d.points[0].price;
      const tpPrice = d.points[1].price;
      const slPrice = d.points[2].price;

      const reward = d.tool === 'long' ? tpPrice - entryPrice : entryPrice - tpPrice;
      const risk = d.tool === 'long' ? entryPrice - slPrice : slPrice - entryPrice;
      const rr = risk > 0 ? reward / risk : 0;
      const tpPct = entryPrice > 0 ? (reward / entryPrice) * 100 : 0;
      const slPct = entryPrice > 0 ? (risk / entryPrice) * 100 : 0;

      return (
        <g key={d.id}>
          {/* Profit Zone */}
          <rect
            x={xLeft}
            y={tpY}
            width={w}
            height={tpH}
            fill="rgba(16, 185, 129, 0.2)"
            stroke="#10B981"
            strokeWidth={isSelected ? 1.75 : 1}
            className={interactiveClass}
            onPointerDown={(e) => startBodyDrag(e, d)}
          />
          {/* Loss Zone */}
          <rect
            x={xLeft}
            y={slY}
            width={w}
            height={slH}
            fill="rgba(244, 63, 94, 0.2)"
            stroke="#F43F5E"
            strokeWidth={isSelected ? 1.75 : 1}
            className={interactiveClass}
            onPointerDown={(e) => startBodyDrag(e, d)}
          />
          {/* Entry Divider Line */}
          <line
            x1={xLeft}
            y1={pEntry.y}
            x2={xLeft + w}
            y2={pEntry.y}
            stroke={isDark ? '#E2E8F0' : '#0F172A'}
            strokeWidth={1.5}
            className="pointer-events-none"
          />

          {/* TP Label */}
          <g className="pointer-events-none">
            <rect
              x={xLeft + 4}
              y={d.tool === 'long' ? tpY + 3 : tpY + tpH - 18}
              width={Math.min(w - 8, 134)}
              height={15}
              rx={3}
              fill="rgba(16, 185, 129, 0.9)"
            />
            <text
              x={xLeft + 8}
              y={(d.tool === 'long' ? tpY + 3 : tpY + tpH - 18) + 10.5}
              fill="#FFFFFF"
              fontSize={9.5}
              fontFamily="JetBrains Mono, monospace"
              fontWeight={600}
            >
              {`TP ${formatAssetPrice(tpPrice)} (+${tpPct.toFixed(2)}%)`}
            </text>
          </g>

          {/* R:R Center Badge */}
          <g className="pointer-events-none">
            <rect
              x={xLeft + w / 2 - 42}
              y={pEntry.y - 9}
              width={84}
              height={18}
              rx={4}
              fill={isDark ? '#1E293B' : '#0F172A'}
              stroke={rr >= 1 ? '#10B981' : '#F43F5E'}
              strokeWidth={1}
            />
            <text
              x={xLeft + w / 2}
              y={pEntry.y + 3.5}
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize={10}
              fontFamily="JetBrains Mono, monospace"
              fontWeight={700}
            >
              {`R:R ${rr > 0 ? rr.toFixed(2) : '—'}`}
            </text>
          </g>

          {/* SL Label */}
          <g className="pointer-events-none">
            <rect
              x={xLeft + 4}
              y={d.tool === 'long' ? slY + slH - 18 : slY + 3}
              width={Math.min(w - 8, 134)}
              height={15}
              rx={3}
              fill="rgba(244, 63, 94, 0.9)"
            />
            <text
              x={xLeft + 8}
              y={(d.tool === 'long' ? slY + slH - 18 : slY + 3) + 10.5}
              fill="#FFFFFF"
              fontSize={9.5}
              fontFamily="JetBrains Mono, monospace"
              fontWeight={600}
            >
              {`SL ${formatAssetPrice(slPrice)} (-${slPct.toFixed(2)}%)`}
            </text>
          </g>

          {/* 3 Independent Handles: Entry, TP/Width, SL */}
          {renderHandle({ x: xLeft, y: pEntry.y }, 0, '#E2E8F0')}
          {renderHandle({ x: xLeft + w, y: pTp.y }, 1, '#10B981')}
          {renderHandle({ x: xLeft, y: pSl.y }, 2, '#F43F5E')}
        </g>
      );
    }

    // 8) FREEHAND BRUSH
    if (d.tool === 'brush' && d.points.length >= 2) {
      const projected = d.points
        .map((pt) => projectPoint(pt))
        .filter((p): p is ScreenPt => p !== null);
      if (projected.length < 2) return null;
      const pathStr = projected
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
        .join(' ');
      return (
        <g key={d.id}>
          <path
            d={pathStr}
            fill="none"
            stroke="transparent"
            strokeWidth={14}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={interactiveClass}
            onPointerDown={(e) => startBodyDrag(e, d)}
          />
          <path
            d={pathStr}
            fill="none"
            stroke={d.color}
            strokeWidth={isSelected ? 3 : 2.25}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="pointer-events-none"
          />
        </g>
      );
    }

    // 9) TEXT CALLOUT
    if (d.tool === 'text' && d.points[0]) {
      const p = projectPoint(d.points[0]);
      if (!p) return null;
      const label = d.text || 'یادداشت';
      const boxW = Math.max(54, Math.min(240, label.length * 7.5 + 18));
      return (
        <g
          key={d.id}
          transform={`translate(${p.x}, ${p.y - 12})`}
          className={interactiveClass}
          onPointerDown={(e) => startBodyDrag(e, d)}
          onDoubleClick={(e) => {
            if (activeTool !== 'select') return;
            e.stopPropagation();
            setTextEditor({
              mode: 'edit',
              drawingId: d.id,
              point: d.points[0],
              screen: p,
              value: label,
            });
          }}
        >
          <rect
            x={0}
            y={0}
            width={boxW}
            height={24}
            rx={5}
            fill={isDark ? 'rgba(17, 22, 34, 0.92)' : 'rgba(255, 255, 255, 0.95)'}
            stroke={d.color}
            strokeWidth={isSelected ? 2 : 1.25}
          />
          <text
            x={boxW / 2}
            y={15.5}
            textAnchor="middle"
            fill={d.color}
            fontSize={11}
            fontWeight={600}
          >
            {label}
          </text>
        </g>
      );
    }

    return null;
  };

  return (
    <div
      ref={overlayRef}
      dir="ltr"
      className="absolute inset-0 z-10 pointer-events-none overflow-hidden"
    >
      {/* Active Drawing Capture Layer (leaves right price scale & bottom time scale interactive!) */}
      {activeTool !== 'select' && (
        <div
          style={{ width: plotWidth, height: plotHeight }}
          className="absolute top-0 left-0 pointer-events-auto cursor-crosshair"
          onPointerDown={handleDrawPointerDown}
          onPointerMove={handleDrawPointerMove}
          onPointerUp={handleDrawPointerUp}
        />
      )}

      {/* Main SVG Render Plane clipped cleanly to plot area */}
      {size.width > 0 && size.height > 0 && (
        <svg
          width={size.width}
          height={size.height}
          className="absolute inset-0 pointer-events-none overflow-visible"
        >
          <defs>
            <clipPath id="ethlab-plot-clip">
              <rect x={0} y={0} width={plotWidth} height={plotHeight} />
            </clipPath>
          </defs>
          <g clipPath="url(#ethlab-plot-clip)">
            {!drawingsHidden && drawings.map((d) => renderDrawing(d, false))}
            {draft && renderDrawing(draft, true)}
          </g>
        </svg>
      )}

      {/* Active Tool Hint Pill when drawing */}
      {activeTool !== 'select' && (
        <div
          dir="rtl"
          className="pointer-events-auto absolute bottom-8 right-20 z-20 inline-flex items-center gap-2 px-3 py-1 rounded-full border border-blue-500/40 bg-white/95 dark:bg-[#111622]/95 text-[11px] text-slate-700 dark:text-slate-200 shadow-md"
        >
          <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
          <span className="font-medium">{TOOL_LABELS[activeTool]}</span>
          <span className="text-slate-400">·</span>
          <button
            type="button"
            onClick={() => {
              setDraft(null);
              onSelectTool('select');
            }}
            className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
          >
            پایان (Esc)
          </button>
        </div>
      )}

      {/* Floating Selection Mini-Toolbar (Recolor / Midline / Duplicate / Delete) */}
      {selectedDrawing && activeTool === 'select' && !drawingsHidden && (
        <div
          dir="rtl"
          className="pointer-events-auto absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white/95 dark:bg-[#111622]/95 backdrop-blur-xs shadow-lg text-xs"
        >
          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
            {TOOL_LABELS[selectedDrawing.tool]}
          </span>

          <div className="w-px h-4 bg-slate-200 dark:bg-[#243047]" />

          <div className="flex items-center gap-1">
            {DRAWING_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                title={c.label}
                onClick={() => {
                  onSelectColor(c.hex);
                  onUpdateDrawing(selectedDrawing.id, (prev) => ({ ...prev, color: c.hex }), true);
                }}
                className={`w-4 h-4 rounded-full border transition-transform hover:scale-110 ${
                  selectedDrawing.color.toLowerCase() === c.hex.toLowerCase()
                    ? 'border-slate-900 dark:border-white scale-110'
                    : 'border-transparent'
                }`}
                style={{ backgroundColor: c.hex }}
              />
            ))}
          </div>

          {selectedDrawing.tool === 'rect' && (
            <>
              <div className="w-px h-4 bg-slate-200 dark:bg-[#243047]" />
              <button
                type="button"
                onClick={() =>
                  onUpdateDrawing(
                    selectedDrawing.id,
                    (prev) => ({ ...prev, showMidline: prev.showMidline === false }),
                    true
                  )
                }
                title="نمایش / مخفی کردن خط ۵۰٪ میانه باکس"
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] transition-colors ${
                  selectedDrawing.showMidline !== false
                    ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Divide className="w-3 h-3" />
                ۵۰٪
              </button>
            </>
          )}

          <div className="w-px h-4 bg-slate-200 dark:bg-[#243047]" />

          <button
            type="button"
            onClick={() => onDuplicateDrawing(selectedDrawing.id)}
            title="تکثیر (کپی)"
            className="p-1 rounded text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1E293B] hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onDeleteDrawing(selectedDrawing.id)}
            title="حذف (Delete)"
            className="p-1 rounded text-rose-500 hover:bg-rose-500/15 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onSelectId(null)}
            title="لغو انتخاب"
            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Inline Text Callout Input (Zero window.prompt!) */}
      {textEditor && (
        <div
          dir="rtl"
          style={{
            left: Math.max(12, Math.min(plotWidth - 230, textEditor.screen.x)),
            top: Math.max(12, Math.min(plotHeight - 48, textEditor.screen.y - 16)),
          }}
          className="pointer-events-auto absolute z-30 flex items-center gap-1.5 p-1.5 rounded-lg border border-blue-500 bg-white dark:bg-[#111622] shadow-xl"
        >
          <input
            type="text"
            value={textEditor.value}
            maxLength={120}
            onChange={(e) => setTextEditor({ ...textEditor, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitTextEditor();
              if (e.key === 'Escape') setTextEditor(null);
            }}
            placeholder="متن یادداشت روی چارت..."
            autoFocus
            className="w-44 px-2 py-1 rounded bg-slate-50 dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
          />
          <button
            type="button"
            onClick={commitTextEditor}
            className="p-1 rounded bg-blue-600 text-white hover:bg-blue-500"
            title="ثبت یادداشت"
          >
            <Check className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setTextEditor(null)}
            className="p-1 rounded text-slate-400 hover:text-slate-200"
            title="انصراف"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
