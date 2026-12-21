import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpDown,
  ArrowUpRight,
  BarChart2,
  Bell,
  BellRing,
  Check,
  Code2,
  Droplets,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  GripHorizontal,
  History,
  KeyRound,
  Pause,
  Play,
  RotateCcw,
  Send,
  Server,
  Trash2,
  TrendingUp,
  Volume2,
  Webhook,
  X,
  Zap,
} from 'lucide-react';
import type { BacktestSettings, Candle, MarketPair, Timeframe } from '../types/market';
import type { SavedPineScript } from '../lib/userStorage';
import {
  ALERT_OSCILLATORS,
  computeVolumeMaSeries,
  formatCompactVolume,
  getAlertOscillatorSpec,
  getOscillatorConditionLabelFa,
  getPineSignalLabelFa,
  getVolumeConditionLabelFa,
  type OscillatorAlertCondition,
  type PineSignalFilter,
  type VolumeAlertCondition,
  type VolumeMaType,
} from '../lib/alertEvaluators';
import { formatEntryCandleRulesSummaryEn } from '../lib/entryCandleFilter';
import { countActiveEntryFilters, formatEntryFiltersSummaryEn } from '../lib/entryFilters';
import {
  buildDefaultAlertMessage,
  dispatchRemoteAlertChannels,
  getConditionLabelFa,
  requestBrowserNotificationPermission,
  type AlertChannelsConfig,
  type AlertCondition,
  type AlertFrequency,
  type AlertKind,
  type PriceAlert,
} from '../lib/priceAlerts';
import {
  createDefaultIndicatorConfig,
  getIndicatorDefinition,
  type ActiveIndicatorConfig,
} from '../lib/technicalIndicators';
import { STRATEGY_PRESETS } from '../lib/presets';
import {
  EXCHANGE_WEBHOOK_PRESETS,
  TEMPLATE_PLACEHOLDER_CHIPS,
  getExchangeWebhookPreset,
  isDeprecatedExchangeDefaultUrl,
  renderExchangeWebhookPayload,
  type ExchangeWebhookConfig,
  type ExchangeWebhookPresetId,
} from '../lib/exchangeWebhooks';
import { ExchangeOrderTypesSection } from './ExchangeOrderTypesSection';
import { CompoundPctInput } from './CompoundPctInput';
import { formatAssetPrice } from '../lib/format';
import { fetchLBankStatus } from '../lib/lbankClient';
import { LBankDirectApiPanel } from './LBankDirectApiPanel';
import { fetchMexcStatus } from '../lib/mexcClient';
import { MexcDirectApiPanel } from './MexcDirectApiPanel';
import { fetchTabdealStatus } from '../lib/tabdealClient';
import { TabdealDirectApiPanel } from './TabdealDirectApiPanel';
import { fetchBingxStatus } from '../lib/bingxClient';
import { BingxDirectApiPanel } from './BingxDirectApiPanel';
import { fetchHyperliquidStatus } from '../lib/hyperliquidClient';
import { HyperliquidDirectApiPanel } from './HyperliquidDirectApiPanel';
import { ExchangeApiProfilesManager } from './ExchangeApiProfilesManager';
import { AlertIsolatedHistoryPanel } from './AlertIsolatedHistoryPanel';
import {
  fetchExchangeProfiles,
  getDirectExchangeMeta,
  type AlertExchangeTarget,
  type PublicExchangeProfile,
} from '../lib/exchangeProfilesClient';

const ALERT_PANEL_OPACITY_KEY = 'ethlab_floating_alert_opacity_v1';
const ALERT_TIMEFRAMES: Timeframe[] = ['1s', '5s', '10s', '15s', '30s', '45s', '1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

export type FloatingAlertTab = 'create' | 'list' | 'history' | 'channels';

export interface CreateAlertInput {
  kind: AlertKind;
  timeframe: Timeframe;
  targetPrice: number;
  condition: AlertCondition;
  oscillatorId?: string;
  oscillatorParams?: Record<string, number>;
  oscillatorCondition?: OscillatorAlertCondition;
  oscillatorThreshold?: number;
  pineSignal?: PineSignalFilter;
  pineScript?: string;
  pineName?: string;
  pineAllowShort?: boolean;
  pineBacktestSettings?: Partial<BacktestSettings>;
  volumeMaType?: VolumeMaType;
  volumeMaLength?: number;
  volumeCondition?: VolumeAlertCondition;
  volumeThreshold?: number;
  volumeMaMultiplier?: number;
  confirmOnClose: boolean;
  frequency: AlertFrequency;
  message: string;
  serverEnabled: boolean;
  channels: PriceAlert['channels'];
  compoundEnabled?: boolean;
  compoundInitialSize?: number;
  compoundReinvestPct?: number;
  exchangeTargets?: AlertExchangeTarget[];
}

interface FloatingPriceAlertModalProps {
  open: boolean;
  onClose: () => void;
  isDark: boolean;
  activePair: MarketPair;
  activeTimeframe: Timeframe;
  currentPrice: number | null;
  candles?: Candle[];
  draftPrice: number | null;
  draftNonce: number;
  initialTab: FloatingAlertTab;
  initialKind?: AlertKind;
  alerts: PriceAlert[];
  channels: AlertChannelsConfig;
  alertOwnerKey: string;
  serverTelegramConfigured: boolean;
  serverWorkerActive: boolean;
  activeIndicators: ActiveIndicatorConfig[];
  activePineScript: string;
  activePineName: string;
  activePineAllowShort: boolean;
  activePineBacktestSettings?: BacktestSettings;
  savedScripts: SavedPineScript[];
  onAddAlert: (input: CreateAlertInput) => Promise<{ ok: boolean; error?: string }>;
  onToggleAlert: (alertId: string) => void;
  onToggleAlertExchange?: (alertId: string, nextEnabled: boolean) => Promise<{ ok: boolean; error?: string }>;
  onResetAlertCompound?: (alertId: string) => Promise<{ ok: boolean; error?: string }>;
  onRearmAlert: (alertId: string) => void;
  onDeleteAlert: (alertId: string) => void;
  onUpdateChannels: (next: AlertChannelsConfig) => void;
  onTestBrowserAlert: () => void;
  onOpenAlertInNewTab?: (alert: PriceAlert) => void;
  tabBadgeLabel?: string;
}

function readSavedOpacity(): number {
  try {
    const raw = window.localStorage.getItem(ALERT_PANEL_OPACITY_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= 0.35 && parsed <= 1) {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return 0.93;
}

function formatEditablePrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '';
  const abs = Math.abs(price);
  if (abs >= 1000) return price.toFixed(2);
  if (abs >= 1) return price.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  if (abs >= 0.1) return price.toFixed(5).replace(/0+$/, '').replace(/\.$/, '');
  if (abs >= 0.0001) return price.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  return price.toFixed(9).replace(/0+$/, '').replace(/\.$/, '');
}

function readNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission;
}

export function FloatingPriceAlertModal({
  open,
  onClose,
  isDark,
  activePair,
  activeTimeframe,
  currentPrice,
  candles = [],
  draftPrice,
  draftNonce,
  initialTab,
  initialKind = 'price',
  alerts,
  channels,
  alertOwnerKey,
  serverTelegramConfigured,
  serverWorkerActive,
  activeIndicators,
  activePineScript,
  activePineName,
  activePineAllowShort,
  activePineBacktestSettings,
  savedScripts,
  onAddAlert,
  onToggleAlert,
  onToggleAlertExchange,
  onResetAlertCompound,
  onRearmAlert,
  onDeleteAlert,
  onUpdateChannels,
  onTestBrowserAlert,
  onOpenAlertInNewTab,
  tabBadgeLabel,
}: FloatingPriceAlertModalProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [tab, setTab] = useState<FloatingAlertTab>(initialTab);
  const [bgOpacity, setBgOpacity] = useState<number>(() => readSavedOpacity());
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  // Create-alert form state
  const [alertKind, setAlertKind] = useState<AlertKind>(initialKind);
  const [alertTimeframe, setAlertTimeframe] = useState<Timeframe>(activeTimeframe);
  const [priceInput, setPriceInput] = useState<string>('');
  const [condition, setCondition] = useState<AlertCondition>('crossing');
  const [frequency, setFrequency] = useState<AlertFrequency>('once');
  const [confirmOnClose, setConfirmOnClose] = useState<boolean>(true);
  const [serverEnabled, setServerEnabled] = useState<boolean>(true);
  const [messageInput, setMessageInput] = useState<string>('');
  const [useBrowser, setUseBrowser] = useState<boolean>(channels.browserEnabled);
  const [useSound, setUseSound] = useState<boolean>(channels.soundEnabled);
  const [useTelegram, setUseTelegram] = useState<boolean>(channels.telegramEnabled);
  const [useWebhook, setUseWebhook] = useState<boolean>(channels.webhookEnabled);
  const [useExchange, setUseExchange] = useState<boolean>(channels.exchangeWebhook.enabled);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [createdNotice, setCreatedNotice] = useState<string | null>(null);

  // Oscillator form state
  const [oscillatorId, setOscillatorId] = useState<string>('rsi');
  const [oscParams, setOscParams] = useState<Record<string, number>>({ length: 14 });
  const [oscCondition, setOscCondition] = useState<OscillatorAlertCondition>('crossing_down');
  const [oscThresholdInput, setOscThresholdInput] = useState<string>('30');

  // Pine Script / Buy-Sell form state
  const [pineSourceId, setPineSourceId] = useState<string>('active_chart');
  const [pineSignal, setPineSignal] = useState<PineSignalFilter>('buy_or_sell');
  const [pineAllowShort, setPineAllowShort] = useState<boolean>(activePineAllowShort);
  const [pineCodeDraft, setPineCodeDraft] = useState<string>(activePineScript);
  const [pineNameDraft, setPineNameDraft] = useState<string>(activePineName);
  const [showPineCodeEditor, setShowPineCodeEditor] = useState<boolean>(false);

  // Volume & Volume Moving Average form state
  const [volumeMaType, setVolumeMaType] = useState<VolumeMaType>('sma');
  const [volumeMaLength, setVolumeMaLength] = useState<number>(20);
  const [volumeCondition, setVolumeCondition] = useState<VolumeAlertCondition>('vol_ma_below_value');
  const [volumeThresholdInput, setVolumeThresholdInput] = useState<string>('');
  const [volumeMaMultInput, setVolumeMaMultInput] = useState<string>('1');

  // List filter & per-alert history state
  const [showAllPairs, setShowAllPairs] = useState<boolean>(false);
  const [listFeedback, setListFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const userTouchedExchangeRef = useRef(false);
  const [selectedHistoryAlertId, setSelectedHistoryAlertId] = useState<string | null>(null);

  // Named multi-API profiles state
  const [exchangeProfiles, setExchangeProfiles] = useState<PublicExchangeProfile[]>([]);
  const [profilesOutboundIp, setProfilesOutboundIp] = useState<string | null>(null);
  const [profilesLoading, setProfilesLoading] = useState<boolean>(false);
  const [selectedProfileIds, setSelectedProfileIds] = useState<string[]>([]);
  const [targetOrderSizes, setTargetOrderSizes] = useState<Record<string, string>>({});

  // Channels tab UI state
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    readNotificationPermission()
  );
  const [showBotToken, setShowBotToken] = useState<boolean>(false);
  const [showWebhookSecret, setShowWebhookSecret] = useState<boolean>(false);
  const [showExchangeToken, setShowExchangeToken] = useState<boolean>(false);
  const [showExchangePreview, setShowExchangePreview] = useState<boolean>(false);
  const [exchangePreviewAction, setExchangePreviewAction] = useState<'buy' | 'sell'>('buy');
  const [testingTelegram, setTestingTelegram] = useState<boolean>(false);
  const [telegramTestFeedback, setTelegramTestFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingWebhook, setTestingWebhook] = useState<boolean>(false);
  const [webhookTestFeedback, setWebhookTestFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingExchange, setTestingExchange] = useState<'buy' | 'sell' | null>(null);
  const [executeRealTestOrder, setExecuteRealTestOrder] = useState<boolean>(false);
  const [exchangeTestFeedback, setExchangeTestFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const exchangeTemplateRef = useRef<HTMLTextAreaElement | null>(null);

  const dragRef = useRef<{
    startMouseX: number;
    startMouseY: number;
    startX: number;
    startY: number;
  } | null>(null);

  // Position cleanly near center on first open so right price axis stays clear
  useEffect(() => {
    if (!open) return;
    setNotifPermission(readNotificationPermission());
    setPos((prev) => {
      if (prev) return prev;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const panelW = Math.min(460, Math.max(330, vw - 24));
      return {
        x: Math.max(14, Math.round((vw - panelW) / 2)),
        y: 74,
      };
    });
  }, [open]);

  // Sync tab & kind when opened externally
  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setAlertKind(initialKind);
    setAlertTimeframe(activeTimeframe);
    if (initialKind !== 'price') {
      setFrequency('every_time');
      setServerEnabled(true);
    }
  }, [open, initialTab, initialKind, draftNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pre-fill target price & defaults whenever opened or chart hover clicked
  useEffect(() => {
    if (!open) return;
    const seedPrice =
      draftPrice && Number.isFinite(draftPrice) && draftPrice > 0
        ? draftPrice
        : currentPrice && Number.isFinite(currentPrice) && currentPrice > 0
          ? currentPrice
          : null;

    if (seedPrice !== null) {
      setPriceInput(formatEditablePrice(seedPrice));
      if (currentPrice && Number.isFinite(currentPrice) && currentPrice > 0) {
        const diffRatio = (seedPrice - currentPrice) / currentPrice;
        if (diffRatio > 0.0002) setCondition('crossing_up');
        else if (diffRatio < -0.0002) setCondition('crossing_down');
        else setCondition('crossing');
      }
    }

    if (pineSourceId === 'active_chart') {
      setPineCodeDraft(activePineScript);
      setPineNameDraft(activePineName);
      setPineAllowShort(activePineAllowShort);
    }

    setFormError(null);
    setCreatedNotice(null);
    setListFeedback(null);
    setMessageInput('');
    userTouchedExchangeRef.current = false;
    setUseBrowser(channels.browserEnabled);
    setUseSound(channels.soundEnabled);
    setUseTelegram(channels.telegramEnabled);
    setUseWebhook(channels.webhookEnabled);
    setUseExchange(channels.exchangeWebhook.enabled);
  }, [open, draftPrice, draftNonce, activePair.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep Create-tab exchange toggle synced if enabled/disabled inside the Channels tab
  useEffect(() => {
    if (!open) return;
    setUseExchange(channels.exchangeWebhook.enabled);
  }, [open, channels.exchangeWebhook.enabled]);

  useEffect(() => {
    try {
      window.localStorage.setItem(ALERT_PANEL_OPACITY_KEY, String(bgOpacity));
    } catch {
      // ignore storage errors
    }
  }, [bgOpacity]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      const d = dragRef.current;
      const panelW = panelRef.current?.offsetWidth ?? 460;
      const maxX = Math.max(12, window.innerWidth - Math.min(panelW, window.innerWidth - 24) - 12);
      const maxY = Math.max(12, window.innerHeight - 90);
      const nextX = Math.min(maxX, Math.max(12, d.startX + (e.clientX - d.startMouseX)));
      const nextY = Math.min(maxY, Math.max(12, d.startY + (e.clientY - d.startMouseY)));
      setPos({ x: nextX, y: nextY });
    };
    const onPointerUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const activePairAlerts = useMemo(
    () => alerts.filter((a) => a.pairId === activePair.id),
    [alerts, activePair.id]
  );

  const activePairActiveCount = useMemo(
    () => activePairAlerts.filter((a) => a.active).length,
    [activePairAlerts]
  );

  const visibleAlerts = useMemo(
    () => (showAllPairs ? alerts : activePairAlerts),
    [showAllPairs, alerts, activePairAlerts]
  );

  const activeChartOscillators = useMemo(
    () => activeIndicators.filter((ind) => ALERT_OSCILLATORS.some((o) => o.id === ind.id)),
    [activeIndicators]
  );

  const selectedOscSpec = useMemo(() => getAlertOscillatorSpec(oscillatorId), [oscillatorId]);
  const selectedOscDef = useMemo(() => getIndicatorDefinition(oscillatorId), [oscillatorId]);

  const [lbankConfigured, setLbankConfigured] = useState(false);
  const [mexcConfigured, setMexcConfigured] = useState(false);
  const [tabdealConfigured, setTabdealConfigured] = useState(false);
  const [bingxConfigured, setBingxConfigured] = useState(false);
  const [hyperliquidConfigured, setHyperliquidConfigured] = useState(false);

  useEffect(() => {
    if (!open || !alertOwnerKey) return;
    let mounted = true;
    void Promise.all([
      fetchMexcStatus(alertOwnerKey),
      fetchLBankStatus(alertOwnerKey),
      fetchTabdealStatus(alertOwnerKey),
      fetchBingxStatus(alertOwnerKey),
      fetchHyperliquidStatus(alertOwnerKey),
    ]).then(
      ([mexcSt, lbankSt, tabdealSt, bingxSt, hlSt]) => {
        if (!mounted) return;
        const hasMexc = Boolean(mexcSt?.configured);
        const hasLbank = Boolean(lbankSt?.configured);
        const hasTabdeal = Boolean(tabdealSt?.configured);
        const hasBingx = Boolean(bingxSt?.configured);
        const hasHl = Boolean(hlSt?.configured);
        setMexcConfigured(hasMexc);
        setLbankConfigured(hasLbank);
        setTabdealConfigured(hasTabdeal);
        setBingxConfigured(hasBingx);
        setHyperliquidConfigured(hasHl);

        if (userTouchedExchangeRef.current) return;

        const curPreset = channels.exchangeWebhook.presetId;
        const curReady =
          curPreset === 'mexc'
            ? hasMexc
            : curPreset === 'tabdeal'
              ? hasTabdeal
              : curPreset === 'bingx'
                ? hasBingx
                : curPreset === 'hyperliquid'
                  ? hasHl
                  : curPreset === 'lbank'
                    ? hasLbank
                    : Boolean(channels.exchangeWebhook.webhookUrl.trim());

        if (
          curReady &&
          (curPreset === 'mexc' ||
            curPreset === 'tabdeal' ||
            curPreset === 'bingx' ||
            curPreset === 'hyperliquid' ||
            curPreset === 'lbank')
        ) {
          setUseExchange(true);
          if (!channels.exchangeWebhook.enabled) {
            onUpdateChannels({
              ...channels,
              exchangeWebhook: { ...channels.exchangeWebhook, enabled: true },
            });
          }
        } else if (!curReady && (hasMexc || hasTabdeal || hasBingx || hasHl || hasLbank)) {
          const autoPreset: ExchangeWebhookPresetId = hasMexc
            ? 'mexc'
            : hasTabdeal
              ? 'tabdeal'
              : hasBingx
                ? 'bingx'
                : hasHl
                  ? 'hyperliquid'
                  : 'lbank';
          setUseExchange(true);
          onUpdateChannels({
            ...channels,
            exchangeWebhook: {
              ...channels.exchangeWebhook,
              presetId: autoPreset,
              enabled: true,
              webhookUrl: '',
            },
          });
        }
      }
    );
    return () => {
      mounted = false;
    };
  }, [open, alertOwnerKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const telegramReady = Boolean(
    channels.telegramChatId.trim() && (channels.telegramBotToken.trim() || serverTelegramConfigured)
  );
  const webhookReady = Boolean(channels.webhookUrl.trim());
  const selectedExchangePreset = useMemo(
    () => getExchangeWebhookPreset(channels.exchangeWebhook.presetId),
    [channels.exchangeWebhook.presetId]
  );
  const isDirectLBank = channels.exchangeWebhook.presetId === 'lbank';
  const isDirectMexc = channels.exchangeWebhook.presetId === 'mexc';
  const isDirectTabdeal = channels.exchangeWebhook.presetId === 'tabdeal';
  const isDirectBingx = channels.exchangeWebhook.presetId === 'bingx';
  const isDirectHyperliquid = channels.exchangeWebhook.presetId === 'hyperliquid';
  const isDirectExchange = isDirectLBank || isDirectMexc || isDirectTabdeal || isDirectBingx || isDirectHyperliquid;
  const directExchangeName = isDirectMexc
    ? 'MEXC'
    : isDirectTabdeal
      ? 'تبدیل'
      : isDirectBingx
        ? 'BingX'
        : isDirectHyperliquid
          ? 'Hyperliquid'
          : 'LBank';
  const refreshExchangeProfiles = async () => {
    if (!alertOwnerKey) return;
    setProfilesLoading(true);
    const res = await fetchExchangeProfiles(alertOwnerKey);
    setProfilesLoading(false);
    if (res.ok) {
      setExchangeProfiles(res.profiles);
      if (res.outboundIp !== undefined) setProfilesOutboundIp(res.outboundIp ?? null);
      setSelectedProfileIds((prev) => prev.filter((id) => res.profiles.some((p) => p.id === id)));
    }
  };

  useEffect(() => {
    if (!open || !alertOwnerKey) return;
    void refreshExchangeProfiles();
  }, [open, alertOwnerKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const resolvedExchangeTargets = useMemo<AlertExchangeTarget[]>(() => {
    if (selectedProfileIds.length === 0) return [];
    const list: AlertExchangeTarget[] = [];
    for (const id of selectedProfileIds) {
      const p = exchangeProfiles.find((x) => x.id === id);
      if (!p) continue;
      const customSize = (targetOrderSizes[id] || '').trim();
      list.push({
        profileId: p.id,
        exchange: p.exchange,
        label: p.label,
        orderSize: customSize || undefined,
      });
    }
    return list;
  }, [selectedProfileIds, exchangeProfiles, targetOrderSizes]);

  const exchangeReady = isDirectLBank
    ? lbankConfigured
    : isDirectMexc
      ? mexcConfigured
      : isDirectTabdeal
        ? tabdealConfigured
        : isDirectBingx
          ? bingxConfigured
          : isDirectHyperliquid
            ? hyperliquidConfigured
            : Boolean(channels.exchangeWebhook.webhookUrl.trim());
  const effectiveExchangeReady = resolvedExchangeTargets.length > 0 || exchangeReady;

  const parsedTargetPrice = useMemo(() => {
    const cleaned = priceInput.replace(/,/g, '').trim();
    const n = Number(cleaned);
    return Number.isFinite(n) && n > 0 ? n : null;
  }, [priceInput]);

  const liveVolumeStats = useMemo(() => {
    if (!candles || candles.length === 0) return { currentVol: null as number | null, currentMa: null as number | null };
    const maArr = computeVolumeMaSeries(candles, volumeMaType, volumeMaLength);
    const lastIdx = candles.length - 1;
    const currentVol = Number.isFinite(candles[lastIdx]?.volume) ? candles[lastIdx].volume : null;
    const currentMa = Number.isFinite(maArr[lastIdx]) ? maArr[lastIdx] : null;
    return { currentVol, currentMa };
  }, [candles, volumeMaType, volumeMaLength]);

  useEffect(() => {
    if (!open || alertKind !== 'volume') return;
    if (volumeThresholdInput.trim() !== '') return;
    const refVal = liveVolumeStats.currentMa ?? liveVolumeStats.currentVol;
    if (refVal !== null && refVal > 0) {
      const suggested = refVal * 0.8;
      setVolumeThresholdInput(suggested >= 10 ? String(Math.round(suggested)) : suggested.toFixed(2));
    }
  }, [open, alertKind, liveVolumeStats.currentMa, liveVolumeStats.currentVol, volumeThresholdInput]);

  const exchangeTemplatePreview = useMemo(() => {
    const samplePrice = parsedTargetPrice ?? currentPrice ?? 2500;
    const stratLabel =
      alertKind === 'pine'
        ? pineNameDraft.trim() || activePineName || 'ETHLab Pine'
        : alertKind === 'oscillator'
          ? selectedOscSpec?.shortName || oscillatorId.toUpperCase()
          : alertKind === 'volume'
            ? `Volume ${volumeMaType.toUpperCase()}(${volumeMaLength})`
            : 'ETHLab Price Alert';
    return renderExchangeWebhookPayload(
      channels.exchangeWebhook.presetId,
      channels.exchangeWebhook.customTemplate,
      {
        action: exchangePreviewAction,
        pairLabel: activePair.displayPair,
        symbol: activePair.symbol,
        symbolOverride: channels.exchangeWebhook.symbolOverride,
        price: samplePrice,
        timeframe: alertTimeframe,
        strategyName: stratLabel,
        signalToken: channels.exchangeWebhook.signalToken || 'YOUR_SIGNAL_TOKEN',
        botId: channels.exchangeWebhook.botId || '123456',
        orderSize: channels.exchangeWebhook.orderSize || '10',
        buyOrderType: channels.exchangeWebhook.buyOrderType,
        sellOrderType: channels.exchangeWebhook.sellOrderType,
        tslBuyOrderType: channels.exchangeWebhook.tslBuyOrderType,
        tslSellOrderType: channels.exchangeWebhook.tslSellOrderType,
        limitOffsetMode: channels.exchangeWebhook.limitOffsetMode,
        entryBuyLimitOffset: channels.exchangeWebhook.entryBuyLimitOffset,
        entrySellLimitOffset: channels.exchangeWebhook.entrySellLimitOffset,
        tslBuyLimitOffset: channels.exchangeWebhook.tslBuyLimitOffset,
        tslSellLimitOffset: channels.exchangeWebhook.tslSellLimitOffset,
        limitOffsetPct: channels.exchangeWebhook.limitOffsetPct,
        message: messageInput.trim() || `سیگنال ${exchangePreviewAction.toUpperCase()} روی ${activePair.displayPair}`,
      }
    );
  }, [
    channels.exchangeWebhook.presetId,
    channels.exchangeWebhook.customTemplate,
    channels.exchangeWebhook.symbolOverride,
    channels.exchangeWebhook.signalToken,
    channels.exchangeWebhook.botId,
    channels.exchangeWebhook.orderSize,
    channels.exchangeWebhook.buyOrderType,
    channels.exchangeWebhook.sellOrderType,
    channels.exchangeWebhook.tslBuyOrderType,
    channels.exchangeWebhook.tslSellOrderType,
    channels.exchangeWebhook.limitOffsetMode,
    channels.exchangeWebhook.entryBuyLimitOffset,
    channels.exchangeWebhook.entrySellLimitOffset,
    channels.exchangeWebhook.tslBuyLimitOffset,
    channels.exchangeWebhook.tslSellLimitOffset,
    channels.exchangeWebhook.limitOffsetPct,
    exchangePreviewAction,
    activePair.displayPair,
    activePair.symbol,
    parsedTargetPrice,
    currentPrice,
    alertTimeframe,
    alertKind,
    pineNameDraft,
    activePineName,
    selectedOscSpec?.shortName,
    oscillatorId,
    messageInput,
  ]);

  const distancePct = useMemo(() => {
    if (!parsedTargetPrice || !currentPrice || currentPrice <= 0) return null;
    return ((parsedTargetPrice - currentPrice) / currentPrice) * 100;
  }, [parsedTargetPrice, currentPrice]);

  if (!open) return null;

  const leftPx = pos?.x ?? 24;
  const topPx = pos?.y ?? 74;
  const opacityPct = Math.round(bgOpacity * 100);

  const surfaceBg = isDark
    ? `rgba(11, 15, 25, ${bgOpacity})`
    : `rgba(255, 255, 255, ${Math.min(0.99, bgOpacity + 0.04)})`;

  const applyPriceNudge = (factor: number) => {
    const base = currentPrice && currentPrice > 0 ? currentPrice : parsedTargetPrice;
    if (!base || base <= 0) return;
    const next = base * factor;
    setPriceInput(formatEditablePrice(next));
    if (factor > 1) setCondition('crossing_up');
    else if (factor < 1) setCondition('crossing_down');
    else setCondition('crossing');
    setFormError(null);
  };

  const handleSelectOscillator = (nextId: string, overrideParams?: Record<string, number>) => {
    setOscillatorId(nextId);
    const spec = getAlertOscillatorSpec(nextId);
    const defCfg = createDefaultIndicatorConfig(nextId);
    setOscParams(overrideParams ? { ...defCfg?.params, ...overrideParams } : defCfg?.params ?? {});
    if (spec) {
      setOscThresholdInput(String(spec.defaultThreshold));
      if (spec.hasSignalLine && nextId === 'macd') {
        setOscCondition('signal_cross_up');
      } else {
        setOscCondition('crossing_down');
      }
    }
    setFormError(null);
  };

  const handleSelectPineSource = (srcId: string) => {
    setPineSourceId(srcId);
    setFormError(null);
    if (srcId === 'active_chart') {
      setPineCodeDraft(activePineScript);
      setPineNameDraft(activePineName);
      setPineAllowShort(activePineAllowShort);
      return;
    }
    if (srcId === 'custom') {
      setShowPineCodeEditor(true);
      setPineNameDraft('استراتژی سفارشی');
      return;
    }
    const saved = savedScripts.find((s) => `saved:${s.id}` === srcId);
    if (saved) {
      setPineCodeDraft(saved.code);
      setPineNameDraft(saved.name);
      return;
    }
    const preset = STRATEGY_PRESETS.find((p) => `preset:${p.id}` === srcId);
    if (preset) {
      setPineCodeDraft(preset.code);
      setPineNameDraft(preset.name);
    }
  };

  const updateExchangeConfig = (patch: Partial<ExchangeWebhookConfig>) => {
    onUpdateChannels({
      ...channels,
      exchangeWebhook: {
        ...channels.exchangeWebhook,
        ...patch,
      },
    });
  };

  const handleSelectExchangePreset = (nextPresetId: ExchangeWebhookPresetId) => {
    const nextPreset = getExchangeWebhookPreset(nextPresetId);
    const currentUrl = channels.exchangeWebhook.webhookUrl.trim();
    const matchesAnyDefault =
      !currentUrl ||
      isDeprecatedExchangeDefaultUrl(currentUrl) ||
      EXCHANGE_WEBHOOK_PRESETS.some((p) => p.defaultUrl && p.defaultUrl === currentUrl);
    const shouldAutoEnable =
      (nextPresetId === 'mexc' && mexcConfigured) ||
      (nextPresetId === 'tabdeal' && tabdealConfigured) ||
      (nextPresetId === 'bingx' && bingxConfigured) ||
      (nextPresetId === 'hyperliquid' && hyperliquidConfigured) ||
      (nextPresetId === 'lbank' && lbankConfigured);
    if (shouldAutoEnable) {
      setUseExchange(true);
    }
    updateExchangeConfig({
      presetId: nextPresetId,
      webhookUrl: matchesAnyDefault ? nextPreset.defaultUrl : channels.exchangeWebhook.webhookUrl,
      customTemplate: '',
      ...(shouldAutoEnable ? { enabled: true } : {}),
    });
    setExchangeTestFeedback(null);
  };

  const handleInsertExchangePlaceholder = (chip: string) => {
    const currentVal = channels.exchangeWebhook.customTemplate || selectedExchangePreset.template;
    const el = exchangeTemplateRef.current;
    if (el) {
      const start = el.selectionStart ?? currentVal.length;
      const end = el.selectionEnd ?? currentVal.length;
      const nextVal = currentVal.slice(0, start) + chip + currentVal.slice(end);
      updateExchangeConfig({ customTemplate: nextVal });
      window.requestAnimationFrame(() => {
        el.focus();
        const caret = start + chip.length;
        el.setSelectionRange(caret, caret);
      });
    } else {
      updateExchangeConfig({ customTemplate: `${currentVal}${chip}` });
    }
  };

  const handleSubmitAlert = async () => {
    setFormError(null);
    setCreatedNotice(null);

    if (!useBrowser && !useSound && !useTelegram && !useWebhook && !useExchange) {
      setFormError('حداقل یک کانال هشدار (مرورگر، صدا، تلگرام، وبهوک یا صرافی) را انتخاب کنید.');
      return;
    }

    if (useTelegram && !telegramReady) {
      setFormError('برای ارسال در تلگرام، ابتدا Chat ID و توکن ربات را در تب «تنظیمات کانال‌ها» وارد کنید.');
      return;
    }

    if (useWebhook && !webhookReady) {
      setFormError('برای ارسال وبهوک، ابتدا آدرس URL وبهوک را در تب «تنظیمات کانال‌ها» وارد کنید.');
      return;
    }

    if (useExchange) {
      if (!effectiveExchangeReady) {
        setFormError(
          isDirectExchange
            ? `برای ارسال به صرافی، حداقل یک API نام‌گذاری‌شده انتخاب کنید یا کلید ${directExchangeName} را در تب «تنظیمات کانال‌ها» ثبت کنید.`
            : `برای ارسال سیگنال به صرافی ${selectedExchangePreset.shortName}، ابتدا آدرس Webhook API یا یک پروفایل API در تب «تنظیمات کانال‌ها» ثبت کنید.`
        );
        return;
      }
      if (resolvedExchangeTargets.length === 0 && !isDirectExchange && !exchangeTemplatePreview.ok) {
        setFormError(exchangeTemplatePreview.error);
        return;
      }
    }

    let finalPrice = parsedTargetPrice ?? currentPrice ?? 0;
    let finalMessage = messageInput.trim();
    let oscThresholdNum: number | undefined;
    let volThresholdNum: number | undefined;
    let volMultNum: number | undefined;

    if (alertKind === 'price') {
      if (!parsedTargetPrice) {
        setFormError('لطفاً یک قیمت هدف معتبر و بزرگ‌تر از صفر وارد کنید.');
        return;
      }
      finalPrice = parsedTargetPrice;
      if (!finalMessage) {
        finalMessage = buildDefaultAlertMessage(activePair.displayPair, parsedTargetPrice, condition);
      }
    } else if (alertKind === 'oscillator') {
      const isSignalCross = oscCondition === 'signal_cross_up' || oscCondition === 'signal_cross_down';
      const parsedThr = Number(oscThresholdInput.trim());
      if (!isSignalCross && !Number.isFinite(parsedThr)) {
        setFormError('لطفاً عدد سطح اسیلاتور (مثلاً 30 یا 70) را معتبر وارد کنید.');
        return;
      }
      oscThresholdNum = Number.isFinite(parsedThr) ? parsedThr : 0;
      if (!finalMessage) {
        finalMessage = `${selectedOscSpec?.shortName ?? oscillatorId.toUpperCase()} (${alertTimeframe}) — ${getOscillatorConditionLabelFa(oscCondition, oscThresholdNum, oscillatorId)}`;
      }
    } else if (alertKind === 'pine') {
      const trimmedCode = pineCodeDraft.trim();
      if (!trimmedCode) {
        setFormError('کد پاین‌اسکریپت خالی است. یک استراتژی انتخاب یا کد را وارد کنید.');
        return;
      }
      if (!finalMessage) {
        finalMessage = `${pineNameDraft || 'استراتژی پاین'} (${alertTimeframe}) — ${getPineSignalLabelFa(pineSignal)}`;
      }
    } else if (alertKind === 'volume') {
      const usesFixedNumber =
        volumeCondition === 'vol_ma_below_value' ||
        volumeCondition === 'vol_ma_above_value' ||
        volumeCondition === 'vol_below_value' ||
        volumeCondition === 'vol_above_value';
      const parsedVolThr = Number(volumeThresholdInput.replace(/,/g, '').trim());
      const parsedMult = Number(volumeMaMultInput.trim());
      if (usesFixedNumber && (!Number.isFinite(parsedVolThr) || parsedVolThr < 0)) {
        setFormError('لطفاً عدد حد حجم معتبر (بزرگ‌تر یا مساوی صفر) وارد کنید.');
        return;
      }
      if (!usesFixedNumber && (!Number.isFinite(parsedMult) || parsedMult <= 0)) {
        setFormError('لطفاً ضریب میانگین متحرک حجم (مثلاً 1 یا 0.8) را معتبر وارد کنید.');
        return;
      }
      volThresholdNum = Number.isFinite(parsedVolThr) && parsedVolThr >= 0 ? parsedVolThr : 0;
      volMultNum = Number.isFinite(parsedMult) && parsedMult > 0 ? parsedMult : 1;
      if (!finalMessage) {
        finalMessage = `${activePair.displayPair} (${alertTimeframe}) — ${getVolumeConditionLabelFa(
          volumeCondition,
          volumeMaType,
          volumeMaLength,
          volThresholdNum,
          volMultNum
        )}`;
      }
    }

    if (useBrowser && notifPermission === 'default') {
      const nextPerm = await requestBrowserNotificationPermission();
      setNotifPermission(nextPerm);
    }

    const parsedCompoundStart = (() => {
      const cleaned = String(channels.exchangeWebhook.orderSize || '')
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
        .replace(/,/g, '')
        .replace(/[^\d.]/g, '')
        .trim();
      const n = Number(cleaned);
      return Number.isFinite(n) && n > 0 ? Math.max(0.1, Math.min(1_000_000, n)) : 2;
    })();
    const isPineCompound = alertKind === 'pine' && Boolean(channels.exchangeWebhook.compoundEnabled);

    setSubmitting(true);
    const res = await onAddAlert({
      kind: alertKind,
      timeframe: alertTimeframe,
      targetPrice: finalPrice,
      condition,
      oscillatorId: alertKind === 'oscillator' ? oscillatorId : undefined,
      oscillatorParams: alertKind === 'oscillator' ? oscParams : undefined,
      oscillatorCondition: alertKind === 'oscillator' ? oscCondition : undefined,
      oscillatorThreshold: alertKind === 'oscillator' ? oscThresholdNum : undefined,
      pineSignal: alertKind === 'pine' ? pineSignal : undefined,
      pineScript: alertKind === 'pine' ? pineCodeDraft.trim() : undefined,
      pineName: alertKind === 'pine' ? pineNameDraft.trim() || 'پاین‌اسکریپت' : undefined,
      pineAllowShort: alertKind === 'pine' ? pineAllowShort : undefined,
      pineBacktestSettings:
        alertKind === 'pine' && activePineBacktestSettings
          ? {
              ...activePineBacktestSettings,
              allowShort: pineAllowShort,
              tradeDirection: !pineAllowShort
                ? 'long_only'
                : activePineBacktestSettings.tradeDirection === 'long_only'
                  ? 'both'
                  : activePineBacktestSettings.tradeDirection,
            }
          : undefined,
      volumeMaType: alertKind === 'volume' ? volumeMaType : undefined,
      volumeMaLength: alertKind === 'volume' ? volumeMaLength : undefined,
      volumeCondition: alertKind === 'volume' ? volumeCondition : undefined,
      volumeThreshold: alertKind === 'volume' ? volThresholdNum : undefined,
      volumeMaMultiplier: alertKind === 'volume' ? volMultNum : undefined,
      confirmOnClose,
      frequency,
      message: finalMessage,
      serverEnabled: alertKind === 'price' ? serverEnabled : true,
      channels: {
        browser: useBrowser,
        sound: useSound,
        telegram: useTelegram,
        webhook: useWebhook,
        exchange: useExchange,
      },
      compoundEnabled: isPineCompound,
      compoundInitialSize: isPineCompound ? parsedCompoundStart : undefined,
      compoundReinvestPct: isPineCompound ? channels.exchangeWebhook.compoundReinvestPct ?? 100 : undefined,
      exchangeTargets:
        useExchange && resolvedExchangeTargets.length > 0 ? resolvedExchangeTargets : undefined,
    });
    setSubmitting(false);

    if (!res.ok) {
      setFormError(res.error || 'ثبت هشدار ناموفق بود.');
      return;
    }

    const exSuffix = useExchange
      ? resolvedExchangeTargets.length > 0
        ? ` + ارسال هم‌زمان به ${resolvedExchangeTargets.length} API (${resolvedExchangeTargets.map((t) => t.label).join('، ')})`
        : ` + ارسال خودکار به ${selectedExchangePreset.shortName}`
      : '';
    if (alertKind === 'price') {
      setCreatedNotice(
        `هشدار قیمت روی $${formatAssetPrice(finalPrice)} ثبت شد${serverEnabled ? ' (سرور ۲۴/۷)' : ''}${exSuffix}.`
      );
    } else if (alertKind === 'oscillator') {
      setCreatedNotice(
        `هشدار اسیلاتور ${selectedOscSpec?.shortName ?? oscillatorId} (${alertTimeframe}) روی سرور ۲۴/۷${exSuffix} فعال شد.`
      );
    } else if (alertKind === 'volume') {
      setCreatedNotice(
        `هشدار حجم ${volumeMaType.toUpperCase()}(${volumeMaLength}) روی تایم‌فریم ${alertTimeframe} در سرور ۲۴/۷${exSuffix} فعال شد.`
      );
    } else {
      setCreatedNotice(`هشدار بای/سل پاین‌اسکریپت (${alertTimeframe}) روی سرور ۲۴/۷${exSuffix} فعال شد.`);
    }
    setMessageInput('');
  };

  const handleRequestBrowserPermission = async () => {
    const result = await requestBrowserNotificationPermission();
    setNotifPermission(result);
  };

  const handleTestTelegram = async () => {
    setTelegramTestFeedback(null);
    if (!channels.telegramChatId.trim()) {
      setTelegramTestFeedback({ ok: false, text: 'ابتدا Chat ID تلگرام را وارد کنید.' });
      return;
    }
    if (!channels.telegramBotToken.trim() && !serverTelegramConfigured) {
      setTelegramTestFeedback({ ok: false, text: 'توکن ربات تلگرام را وارد کنید.' });
      return;
    }

    setTestingTelegram(true);
    const samplePrice = parsedTargetPrice ?? currentPrice ?? 2500;
    const result = await dispatchRemoteAlertChannels({
      isTest: true,
      kind: alertKind,
      pairLabel: activePair.displayPair,
      pairId: activePair.id,
      marketType: activePair.marketType,
      chainId: activePair.chainId,
      pairAddress: activePair.pairAddress,
      timeframe: alertTimeframe,
      condition: 'crossing',
      targetPrice: samplePrice,
      triggeredPrice: currentPrice ?? samplePrice,
      signalSummary: 'تست اتصال سرور ۲۴/۷ هشدار ETHLab',
      message: `تست اتصال هشدار ETHLab برای ${activePair.displayPair}`,
      channels,
      sendTelegram: true,
      sendWebhook: false,
    });
    setTestingTelegram(false);

    if (result.error) {
      setTelegramTestFeedback({ ok: false, text: result.error });
    } else if (result.telegram?.ok) {
      setTelegramTestFeedback({ ok: true, text: 'پیام تست با موفقیت به تلگرام ارسال شد.' });
    } else {
      setTelegramTestFeedback({ ok: false, text: result.telegram?.error || 'ارسال پیام تلگرام ناموفق بود.' });
    }
  };

  const handleTestWebhook = async () => {
    setWebhookTestFeedback(null);
    if (!channels.webhookUrl.trim()) {
      setWebhookTestFeedback({ ok: false, text: 'ابتدا آدرس Webhook URL را وارد کنید.' });
      return;
    }

    setTestingWebhook(true);
    const samplePrice = parsedTargetPrice ?? currentPrice ?? 2500;
    const result = await dispatchRemoteAlertChannels({
      isTest: true,
      kind: alertKind,
      pairLabel: activePair.displayPair,
      pairId: activePair.id,
      marketType: activePair.marketType,
      chainId: activePair.chainId,
      pairAddress: activePair.pairAddress,
      timeframe: alertTimeframe,
      condition: 'crossing',
      targetPrice: samplePrice,
      triggeredPrice: currentPrice ?? samplePrice,
      signalSummary: 'تست وبهوک سرور ۲۴/۷ هشدار ETHLab',
      message: `تست وبهوک هشدار ETHLab برای ${activePair.displayPair}`,
      channels,
      sendTelegram: false,
      sendWebhook: true,
    });
    setTestingWebhook(false);

    if (result.error) {
      setWebhookTestFeedback({ ok: false, text: result.error });
    } else if (result.webhook?.ok) {
      setWebhookTestFeedback({
        ok: true,
        text: `درخواست تست با موفقیت تحویل داده شد (HTTP ${result.webhook.status ?? 200}).`,
      });
    } else {
      setWebhookTestFeedback({ ok: false, text: result.webhook?.error || 'ارسال تست وبهوک ناموفق بود.' });
    }
  };

  const handleTestExchange = async (testAction: 'buy' | 'sell') => {
    setExchangeTestFeedback(null);
    if (isDirectExchange) {
      const configured = isDirectMexc
        ? mexcConfigured
        : isDirectTabdeal
          ? tabdealConfigured
          : isDirectBingx
            ? bingxConfigured
            : isDirectHyperliquid
              ? hyperliquidConfigured
              : lbankConfigured;
      if (!configured) {
        setExchangeTestFeedback({
          ok: false,
          text: `ابتدا API Key و API Secret صرافی ${directExchangeName} را با دکمه «ذخیره امن روی سرور» ثبت کنید.`,
        });
        return;
      }
    } else {
      if (!channels.exchangeWebhook.webhookUrl.trim()) {
        setExchangeTestFeedback({ ok: false, text: 'ابتدا آدرس Webhook API صرافی را وارد کنید.' });
        return;
      }
      if (!exchangeTemplatePreview.ok) {
        setExchangeTestFeedback({ ok: false, text: exchangeTemplatePreview.error });
        return;
      }
    }

    setTestingExchange(testAction);
    const samplePrice = parsedTargetPrice ?? currentPrice ?? 2500;
    const stratLabel =
      alertKind === 'pine'
        ? pineNameDraft.trim() || activePineName || 'ETHLab Pine'
        : activePineName || 'ETHLab Strategy';
    const result = await dispatchRemoteAlertChannels({
      ownerKey: alertOwnerKey,
      isTest: !(isDirectExchange && executeRealTestOrder),
      kind: alertKind,
      signalAction: testAction,
      pairLabel: activePair.displayPair,
      symbol: activePair.symbol,
      pairId: activePair.id,
      marketType: activePair.marketType,
      chainId: activePair.chainId,
      pairAddress: activePair.pairAddress,
      timeframe: alertTimeframe,
      condition: testAction === 'buy' ? 'crossing_up' : 'crossing_down',
      targetPrice: samplePrice,
      triggeredPrice: currentPrice ?? samplePrice,
      strategyName: stratLabel,
      signalSummary: `تست سیگنال ${testAction === 'buy' ? 'خرید (BUY)' : 'فروش (SELL)'} برای ${selectedExchangePreset.shortName}`,
      message: `تست سیگنال ${testAction.toUpperCase()} از ETHLab روی ${activePair.displayPair}`,
      channels,
      sendTelegram: false,
      sendWebhook: false,
      sendExchange: true,
    });
    setTestingExchange(null);

    if (result.error) {
      setExchangeTestFeedback({ ok: false, text: result.error });
    } else if (result.exchange?.ok) {
      setExchangeTestFeedback({
        ok: true,
        text:
          result.exchange.summaryFa ||
          `سیگنال تست ${testAction.toUpperCase()} با موفقیت به ${selectedExchangePreset.shortName} ارسال شد (HTTP ${result.exchange.status ?? 200}).`,
      });
    } else {
      setExchangeTestFeedback({
        ok: false,
        text: result.exchange?.error || `ارسال سیگنال تست به ${selectedExchangePreset.shortName} ناموفق بود.`,
      });
    }
  };

  const inputBaseClass = isDark
    ? 'bg-slate-950/85 border-slate-700/80 text-slate-100 placeholder:text-slate-500 focus:border-amber-400/80'
    : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-amber-500';

  const subtleCardClass = isDark
    ? 'bg-slate-900/65 border-slate-800/90'
    : 'bg-slate-50/90 border-slate-200';

  const isOscSignalCross = oscCondition === 'signal_cross_up' || oscCondition === 'signal_cross_down';

  return (
    <div
      ref={panelRef}
      dir="rtl"
      style={{
        left: `${leftPx}px`,
        top: `${topPx}px`,
        width: 'min(464px, calc(100vw - 24px))',
        maxHeight: 'min(85vh, 690px)',
        backgroundColor: surfaceBg,
      }}
      className={`fixed z-50 flex flex-col rounded-xl border backdrop-blur-md shadow-2xl overflow-hidden select-none transition-colors ${
        isDark ? 'border-slate-700/80 text-slate-100' : 'border-slate-300 text-slate-900'
      }`}
    >
      {/* Draggable Title Bar */}
      <div
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button, input')) return;
          dragRef.current = {
            startMouseX: e.clientX,
            startMouseY: e.clientY,
            startX: leftPx,
            startY: topPx,
          };
        }}
        className={`flex items-center justify-between gap-2 px-3 py-2 border-b cursor-grab active:cursor-grabbing shrink-0 ${
          isDark ? 'border-slate-800/90 bg-slate-900/60' : 'border-slate-200 bg-slate-100/80'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal className={`w-4 h-4 shrink-0 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
          <BellRing className={`w-4 h-4 shrink-0 ${isDark ? 'text-amber-400' : 'text-amber-600'}`} />
          <span className="text-[12.5px] font-bold truncate">مرکز هشدار ۲۴/۷</span>
          <span
            dir="ltr"
            className={`text-[11px] font-mono-num font-semibold truncate ${
              isDark ? 'text-slate-400' : 'text-slate-500'
            }`}
          >
            {activePair.displayPair}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label
            title={`شفافیت پنجره: ${opacityPct}%`}
            className={`hidden sm:flex items-center gap-1 text-[10px] ${
              isDark ? 'text-slate-400' : 'text-slate-500'
            }`}
          >
            <Droplets className="w-3 h-3" />
            <input
              type="range"
              min={0.35}
              max={1}
              step={0.05}
              value={bgOpacity}
              onChange={(e) => setBgOpacity(Number(e.target.value))}
              className="w-12 accent-amber-500 cursor-pointer"
            />
          </label>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن پنجره هشدار"
            className={`p-1 rounded-md transition-colors cursor-pointer ${
              isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-100' : 'text-slate-500 hover:bg-slate-200 hover:text-slate-900'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div
        className={`grid grid-cols-4 border-b shrink-0 text-[11px] font-semibold ${
          isDark ? 'border-slate-800/90 bg-slate-950/40' : 'border-slate-200 bg-slate-50/80'
        }`}
      >
        <button
          type="button"
          onClick={() => setTab('create')}
          className={`py-2 px-1.5 flex items-center justify-center gap-1 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'create'
              ? isDark
                ? 'border-amber-400 text-amber-300 bg-amber-500/5'
                : 'border-amber-600 text-amber-700 bg-amber-50/70'
              : isDark
                ? 'border-transparent text-slate-400 hover:text-slate-200'
                : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Bell className="w-3.5 h-3.5 shrink-0" />
          هشدار جدید
        </button>

        <button
          type="button"
          onClick={() => setTab('list')}
          className={`py-2 px-1.5 flex items-center justify-center gap-1 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'list'
              ? isDark
                ? 'border-amber-400 text-amber-300 bg-amber-500/5'
                : 'border-amber-600 text-amber-700 bg-amber-50/70'
              : isDark
                ? 'border-transparent text-slate-400 hover:text-slate-200'
                : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <span>هشدارها</span>
          <span
            className={`font-mono-num tabular-nums text-[10px] ${
              activePairActiveCount > 0
                ? isDark
                  ? 'text-amber-400'
                  : 'text-amber-700'
                : isDark
                  ? 'text-slate-500'
                  : 'text-slate-400'
            }`}
          >
            ({activePairActiveCount})
          </span>
        </button>

        <button
          type="button"
          onClick={() => setTab('history')}
          className={`py-2 px-1.5 flex items-center justify-center gap-1 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'history'
              ? isDark
                ? 'border-amber-400 text-amber-300 bg-amber-500/5'
                : 'border-amber-600 text-amber-700 bg-amber-50/70'
              : isDark
                ? 'border-transparent text-slate-400 hover:text-slate-200'
                : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <History className="w-3.5 h-3.5 shrink-0" />
          تاریخچه هر الرت
        </button>

        <button
          type="button"
          onClick={() => setTab('channels')}
          className={`py-2 px-1.5 flex items-center justify-center gap-1 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'channels'
              ? isDark
                ? 'border-amber-400 text-amber-300 bg-amber-500/5'
                : 'border-amber-600 text-amber-700 bg-amber-50/70'
              : isDark
                ? 'border-transparent text-slate-400 hover:text-slate-200'
                : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Send className="w-3.5 h-3.5 shrink-0" />
          کانال‌ها و API
        </button>
      </div>

      {/* Scrollable Content */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 select-text">
        {tab === 'create' && (
          <>
            {/* Alert Kind Switcher: Price / Volume MA / Oscillator / Pine Buy-Sell */}
            <div className="grid grid-cols-4 gap-1">
              {(
                [
                  { id: 'price', label: 'قیمت', Icon: TrendingUp },
                  { id: 'volume', label: 'حجم (Vol)', Icon: BarChart2 },
                  { id: 'oscillator', label: 'اسیلاتور', Icon: Activity },
                  { id: 'pine', label: 'پاین اسکریپت', Icon: Code2 },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = alertKind === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setAlertKind(id);
                      setFormError(null);
                      setCreatedNotice(null);
                      if (id !== 'price') {
                        setFrequency('every_time');
                        setServerEnabled(true);
                      }
                    }}
                    className={`flex items-center justify-center gap-1 py-2 px-1.5 rounded-lg border text-[10.5px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? isDark
                          ? 'border-amber-400/80 bg-amber-500/15 text-amber-300'
                          : 'border-amber-500 bg-amber-50 text-amber-800'
                        : isDark
                          ? 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                          : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    {label}
                  </button>
                );
              })}
            </div>

            {/* ================= KIND 1: PRICE ALERT ================= */}
            {alertKind === 'price' && (
              <>
                <div className={`rounded-lg border p-2.5 space-y-2 ${subtleCardClass}`}>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className={isDark ? 'text-slate-300 font-semibold' : 'text-slate-700 font-semibold'}>
                      قیمت هدف هشدار (USD)
                    </span>
                    {currentPrice !== null && currentPrice > 0 && (
                      <span className={`font-mono-num tabular-nums ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                        قیمت فعلی:{' '}
                        <strong className={isDark ? 'text-slate-200' : 'text-slate-800'}>
                          ${formatAssetPrice(currentPrice)}
                        </strong>
                      </span>
                    )}
                  </div>

                  <div className="relative flex items-center">
                    <span
                      className={`absolute left-3 text-[12px] font-mono-num font-bold pointer-events-none ${
                        isDark ? 'text-amber-400' : 'text-amber-600'
                      }`}
                    >
                      $
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      value={priceInput}
                      onChange={(e) => {
                        setPriceInput(e.target.value);
                        setFormError(null);
                      }}
                      placeholder="0.00"
                      className={`w-full pl-7 pr-3 py-2 rounded-lg border text-[14px] font-mono-num tabular-nums font-bold outline-none transition-colors ${inputBaseClass}`}
                    />
                    {distancePct !== null && (
                      <span
                        dir="ltr"
                        className={`absolute right-2.5 text-[10.5px] font-mono-num tabular-nums font-semibold pointer-events-none ${
                          distancePct > 0
                            ? isDark
                              ? 'text-emerald-400'
                              : 'text-emerald-600'
                            : distancePct < 0
                              ? isDark
                                ? 'text-rose-400'
                                : 'text-rose-600'
                              : isDark
                                ? 'text-slate-400'
                                : 'text-slate-500'
                        }`}
                      >
                        {distancePct > 0 ? '+' : ''}
                        {distancePct.toFixed(2)}%
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-5 gap-1">
                    {[
                      { label: '-2%', factor: 0.98 },
                      { label: '-0.5%', factor: 0.995 },
                      { label: 'قیمت فعلی', factor: 1 },
                      { label: '+0.5%', factor: 1.005 },
                      { label: '+2%', factor: 1.02 },
                    ].map((btn) => (
                      <button
                        key={btn.label}
                        type="button"
                        onClick={() => applyPriceNudge(btn.factor)}
                        className={`py-1 px-1 rounded border text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          btn.factor === 1
                            ? isDark
                              ? 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                            : isDark
                              ? 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700 hover:text-white font-mono-num tabular-nums'
                              : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900 font-mono-num tabular-nums'
                        }`}
                      >
                        {btn.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className={`block text-[11px] font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                    شرط فعال‌سازی قیمت
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'crossing_up', label: 'عبور به بالا', Icon: ArrowUpRight },
                        { id: 'crossing_down', label: 'عبور به پایین', Icon: ArrowDownRight },
                        { id: 'crossing', label: 'هر دو جهت', Icon: ArrowUpDown },
                      ] as const
                    ).map(({ id, label, Icon }) => {
                      const active = condition === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setCondition(id)}
                          className={`flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? isDark
                                ? 'border-amber-400/80 bg-amber-500/15 text-amber-300'
                                : 'border-amber-500 bg-amber-50 text-amber-800'
                              : isDark
                                ? 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                                : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {/* ================= KIND 2: OSCILLATOR ALERT ================= */}
            {alertKind === 'oscillator' && (
              <div className={`rounded-lg border p-2.5 space-y-2.5 ${subtleCardClass}`}>
                {/* Quick pick from oscillators currently on chart */}
                {activeChartOscillators.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap text-[10.5px]">
                    <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>فعال روی چارت:</span>
                    {activeChartOscillators.map((ind) => {
                      const spec = getAlertOscillatorSpec(ind.id);
                      if (!spec) return null;
                      return (
                        <button
                          key={ind.id}
                          type="button"
                          onClick={() => handleSelectOscillator(ind.id, ind.params)}
                          className={`px-2 py-0.5 rounded border font-semibold cursor-pointer ${
                            oscillatorId === ind.id
                              ? isDark
                                ? 'border-amber-400/70 bg-amber-500/15 text-amber-300'
                                : 'border-amber-500 bg-amber-50 text-amber-800'
                              : isDark
                                ? 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                                : 'border-slate-300 bg-white text-slate-700 hover:text-slate-900'
                          }`}
                        >
                          {spec.shortName}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2 space-y-1">
                    <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      انتخاب اسیلاتور
                    </label>
                    <select
                      value={oscillatorId}
                      onChange={(e) => handleSelectOscillator(e.target.value)}
                      className={`w-full px-2.5 py-1.5 rounded-lg border text-[11.5px] font-semibold outline-none ${inputBaseClass}`}
                    >
                      {ALERT_OSCILLATORS.map((osc) => (
                        <option key={osc.id} value={osc.id}>
                          {osc.shortName} — {osc.nameFa}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      تایم‌فریم
                    </label>
                    <select
                      dir="ltr"
                      value={alertTimeframe}
                      onChange={(e) => setAlertTimeframe(e.target.value as Timeframe)}
                      className={`w-full px-2 py-1.5 rounded-lg border text-[11.5px] font-mono-num font-bold outline-none ${inputBaseClass}`}
                    >
                      {ALERT_TIMEFRAMES.map((tf) => (
                        <option key={tf} value={tf}>
                          {tf}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Oscillator Parameter Inputs */}
                {selectedOscDef && selectedOscDef.params.length > 0 && (
                  <div className="grid grid-cols-3 gap-1.5">
                    {selectedOscDef.params.map((p) => (
                      <div key={p.key} className="space-y-0.5">
                        <label className={`block text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                          {p.label}
                        </label>
                        <input
                          type="number"
                          dir="ltr"
                          min={p.min}
                          max={p.max}
                          step={p.step}
                          value={oscParams[p.key] ?? p.defaultValue}
                          onChange={(e) =>
                            setOscParams((prev) => ({
                              ...prev,
                              [p.key]: Number(e.target.value) || p.defaultValue,
                            }))
                          }
                          className={`w-full px-2 py-1 rounded border text-[11.5px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                        />
                      </div>
                    ))}
                  </div>
                )}

                {/* Oscillator Condition Selector */}
                <div className="space-y-1">
                  <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                    شرط آلارم اسیلاتور
                  </label>
                  <select
                    value={oscCondition}
                    onChange={(e) => setOscCondition(e.target.value as OscillatorAlertCondition)}
                    className={`w-full px-2.5 py-1.5 rounded-lg border text-[11.5px] font-semibold outline-none ${inputBaseClass}`}
                  >
                    <option value="crossing_up">عبور از سطح به بالا (▲)</option>
                    <option value="crossing_down">عبور از سطح به پایین (▼)</option>
                    <option value="crossing">برخورد با سطح (هر دو جهت)</option>
                    {selectedOscSpec?.hasSignalLine && (
                      <>
                        <option value="signal_cross_up">
                          {selectedOscSpec.signalCrossLabels?.up ?? 'تقاطع صعودی خط سیگنال (خرید)'}
                        </option>
                        <option value="signal_cross_down">
                          {selectedOscSpec.signalCrossLabels?.down ?? 'تقاطع نزولی خط سیگنال (فروش)'}
                        </option>
                      </>
                    )}
                  </select>
                </div>

                {/* Threshold input + quick levels */}
                {!isOscSignalCross && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className={`text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                        سطح هدف اسیلاتور
                      </label>
                      <div className="flex items-center gap-1">
                        {(selectedOscSpec?.quickThresholds ?? [30, 50, 70]).map((lvl) => (
                          <button
                            key={lvl}
                            type="button"
                            onClick={() => setOscThresholdInput(String(lvl))}
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-num tabular-nums cursor-pointer ${
                              oscThresholdInput === String(lvl)
                                ? isDark
                                  ? 'border-amber-400 bg-amber-500/15 text-amber-300'
                                  : 'border-amber-500 bg-amber-50 text-amber-800'
                                : isDark
                                  ? 'border-slate-700 text-slate-400 hover:text-white'
                                  : 'border-slate-300 text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {lvl}
                          </button>
                        ))}
                      </div>
                    </div>
                    <input
                      type="number"
                      step="any"
                      dir="ltr"
                      value={oscThresholdInput}
                      onChange={(e) => setOscThresholdInput(e.target.value)}
                      className={`w-full px-2.5 py-1.5 rounded-lg border text-[12.5px] font-mono-num tabular-nums font-bold outline-none ${inputBaseClass}`}
                    />
                  </div>
                )}

                <label className="flex items-center gap-2 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmOnClose}
                    onChange={(e) => setConfirmOnClose(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <span>اعلام پس از بسته شدن کندل (جلوگیری از سیگنال فیک)</span>
                </label>
              </div>
            )}

            {/* ================= KIND 3: PINE SCRIPT BUY/SELL ALERT ================= */}
            {alertKind === 'pine' && (
              <div className={`rounded-lg border p-2.5 space-y-2.5 ${subtleCardClass}`}>
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2 space-y-1">
                    <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      منبع استراتژی پاین‌اسکریپت
                    </label>
                    <select
                      value={pineSourceId}
                      onChange={(e) => handleSelectPineSource(e.target.value)}
                      className={`w-full px-2.5 py-1.5 rounded-lg border text-[11.5px] font-semibold outline-none ${inputBaseClass}`}
                    >
                      <option value="active_chart">استراتژی فعال چارت ({activePineName})</option>
                      {savedScripts.length > 0 && (
                        <optgroup label="اسکریپت‌های ذخیره‌شده شما">
                          {savedScripts.map((s) => (
                            <option key={s.id} value={`saved:${s.id}`}>
                              {s.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <optgroup label="استراتژی‌های آماده ETHLab">
                        {STRATEGY_PRESETS.map((p) => (
                          <option key={p.id} value={`preset:${p.id}`}>
                            {p.name}
                          </option>
                        ))}
                      </optgroup>
                      <option value="custom">نوشتن / ویرایش کد سفارشی</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      تایم‌فریم
                    </label>
                    <select
                      dir="ltr"
                      value={alertTimeframe}
                      onChange={(e) => setAlertTimeframe(e.target.value as Timeframe)}
                      className={`w-full px-2 py-1.5 rounded-lg border text-[11.5px] font-mono-num font-bold outline-none ${inputBaseClass}`}
                    >
                      {ALERT_TIMEFRAMES.map((tf) => (
                        <option key={tf} value={tf}>
                          {tf}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Buy / Sell Signal Filter */}
                <div className="space-y-1">
                  <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                    نوع سیگنال برای آلارم
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'buy_or_sell', label: 'خرید و فروش' },
                        { id: 'buy', label: 'فقط Buy (خرید)' },
                        { id: 'sell', label: 'فقط Sell (فروش)' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPineSignal(opt.id)}
                        className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                          pineSignal === opt.id
                            ? opt.id === 'buy'
                              ? isDark
                                ? 'border-emerald-400/80 bg-emerald-500/15 text-emerald-300'
                                : 'border-emerald-500 bg-emerald-50 text-emerald-800'
                              : opt.id === 'sell'
                                ? isDark
                                  ? 'border-rose-400/80 bg-rose-500/15 text-rose-300'
                                  : 'border-rose-500 bg-rose-50 text-rose-800'
                                : isDark
                                  ? 'border-amber-400/80 bg-amber-500/15 text-amber-300'
                                  : 'border-amber-500 bg-amber-50 text-amber-800'
                            : isDark
                              ? 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                              : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap text-[11px]">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmOnClose}
                      onChange={(e) => setConfirmOnClose(e.target.checked)}
                      className="accent-amber-500"
                    />
                    <span>تایید در بسته شدن کندل</span>
                  </label>

                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pineAllowShort}
                      onChange={(e) => setPineAllowShort(e.target.checked)}
                      className="accent-amber-500"
                    />
                    <span>سیگنال Short</span>
                  </label>

                  <button
                    type="button"
                    onClick={() => setShowPineCodeEditor((v) => !v)}
                    className={`text-[10.5px] font-semibold underline underline-offset-2 cursor-pointer ${
                      isDark ? 'text-sky-400 hover:text-sky-300' : 'text-sky-700 hover:text-sky-800'
                    }`}
                  >
                    {showPineCodeEditor ? 'بستن کد پاین' : 'مشاهده / ویرایش کد'}
                  </button>
                </div>

                {showPineCodeEditor && (
                  <textarea
                    dir="ltr"
                    rows={5}
                    value={pineCodeDraft}
                    onChange={(e) => {
                      setPineCodeDraft(e.target.value);
                      setPineSourceId('custom');
                    }}
                    placeholder="//@version=5 ..."
                    className={`w-full p-2 rounded-lg border text-[11px] font-mono-num leading-relaxed outline-none resize-y ${inputBaseClass}`}
                  />
                )}

                {activePineBacktestSettings && (
                  <div
                    className={`flex items-center justify-between gap-2 flex-wrap rounded-lg border px-2 py-1 text-[10px] ${
                      activePineBacktestSettings.trailingStopEnabled ||
                      (activePineBacktestSettings.stopLossEnabled ?? activePineBacktestSettings.stopLossPct > 0) ||
                      (activePineBacktestSettings.takeProfitEnabled ?? activePineBacktestSettings.takeProfitPct > 0) ||
                      (activePineBacktestSettings.entryPreCloseMs ?? 0) > 0 ||
                      Boolean(activePineBacktestSettings.maxEntryCandleSizeEnabled) ||
                      countActiveEntryFilters(activePineBacktestSettings) > 0
                        ? isDark
                          ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                          : 'border-amber-300 bg-amber-50 text-amber-900'
                        : isDark
                          ? 'border-slate-800 bg-slate-950/50 text-slate-400'
                          : 'border-slate-200 bg-white/80 text-slate-600'
                    }`}
                  >
                    <span className="font-semibold">مدیریت ریسک متصل به آلارم:</span>
                    <span dir="ltr" className="font-mono-num font-bold">
                      {[
                        activePineBacktestSettings.trailingStopEnabled
                          ? `TSL(${activePineBacktestSettings.trailingStopType ?? 'percent'} ${activePineBacktestSettings.trailingStopPct ?? 2}%)`
                          : null,
                        (activePineBacktestSettings.stopLossEnabled ?? activePineBacktestSettings.stopLossPct > 0) &&
                        activePineBacktestSettings.stopLossPct > 0
                          ? `SL ${activePineBacktestSettings.stopLossPct}%`
                          : null,
                        (activePineBacktestSettings.takeProfitEnabled ?? activePineBacktestSettings.takeProfitPct > 0) &&
                        activePineBacktestSettings.takeProfitPct > 0
                          ? `TP ${activePineBacktestSettings.takeProfitPct}%`
                          : null,
                        (activePineBacktestSettings.entryPreCloseMs ?? 0) > 0
                          ? `Entry -${Math.round(activePineBacktestSettings.entryPreCloseMs ?? 0)}ms`
                          : null,
                        formatEntryCandleRulesSummaryEn(activePineBacktestSettings),
                        ...formatEntryFiltersSummaryEn(activePineBacktestSettings),
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'فقط سیگنال استراتژی (بدون SL/TP/TSL)'}
                    </span>
                  </div>
                )}

                {/* Compound Profit (سود مرکب) option from the moment this strategy alert is set */}
                <div
                  className={`rounded-lg border p-2 space-y-2 ${
                    channels.exchangeWebhook.compoundEnabled
                      ? isDark
                        ? 'border-emerald-500/45 bg-emerald-500/10'
                        : 'border-emerald-300 bg-emerald-50/70'
                      : isDark
                        ? 'border-slate-800 bg-slate-950/50'
                        : 'border-slate-200 bg-white/80'
                  }`}
                >
                  <label className="flex items-center justify-between gap-2 cursor-pointer text-[11px]">
                    <span className="flex items-center gap-1.5 font-bold">
                      <input
                        type="checkbox"
                        checked={Boolean(channels.exchangeWebhook.compoundEnabled)}
                        onChange={(e) => updateExchangeConfig({ compoundEnabled: e.target.checked })}
                        className="accent-emerald-500"
                      />
                      <TrendingUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>سود مرکب (Compound) از لحظه ثبت آلارم</span>
                    </span>
                    <span
                      className={`text-[10px] font-semibold ${
                        channels.exchangeWebhook.compoundEnabled
                          ? isDark
                            ? 'text-emerald-300'
                            : 'text-emerald-700'
                          : isDark
                            ? 'text-slate-500'
                            : 'text-slate-400'
                      }`}
                    >
                      {channels.exchangeWebhook.compoundEnabled ? 'فعال' : 'خاموش'}
                    </span>
                  </label>

                  {channels.exchangeWebhook.compoundEnabled && (
                    <div className="space-y-2 pt-1">
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className={`block text-[10px] font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                            سرمایه شروع (دلار USDT)
                          </label>
                          <input
                            type="text"
                            dir="ltr"
                            value={channels.exchangeWebhook.orderSize}
                            onChange={(e) => updateExchangeConfig({ orderSize: e.target.value })}
                            placeholder="2"
                            className={`w-full px-2 py-1 rounded-md border text-[11px] font-mono-num outline-none ${inputBaseClass}`}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className={`block text-[10px] font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                            درصد برگشت سود به معامله بعدی (۱ تا ۱۰۰٪)
                          </label>
                          <div className="flex items-center gap-1 flex-wrap">
                            <CompoundPctInput
                              value={channels.exchangeWebhook.compoundReinvestPct ?? 100}
                              onChange={(pct) => updateExchangeConfig({ compoundReinvestPct: pct })}
                              isDark={isDark}
                              size="sm"
                            />
                            <div className="flex-1 grid grid-cols-4 gap-1 min-w-[130px]">
                              {([25, 50, 75, 100] as const).map((pct) => {
                                const active = (channels.exchangeWebhook.compoundReinvestPct ?? 100) === pct;
                                return (
                                  <button
                                    key={pct}
                                    type="button"
                                    onClick={() => updateExchangeConfig({ compoundReinvestPct: pct })}
                                    className={`py-1 rounded border text-[10px] font-mono-num font-bold cursor-pointer transition-colors ${
                                      active
                                        ? isDark
                                          ? 'border-emerald-400/80 bg-emerald-500/20 text-emerald-200'
                                          : 'border-emerald-500 bg-emerald-100 text-emerald-800'
                                        : isDark
                                          ? 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                                          : 'border-slate-200 bg-white text-slate-600'
                                    }`}
                                  >
                                    {pct}%
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 flex-wrap">
                        <span className={`text-[9.5px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>شروع سریع:</span>
                        {['2', '5', '10', '25', '50'].map((amt) => (
                          <button
                            key={amt}
                            type="button"
                            onClick={() => updateExchangeConfig({ orderSize: amt })}
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-num cursor-pointer ${
                              channels.exchangeWebhook.orderSize === amt
                                ? isDark
                                  ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200 font-bold'
                                  : 'border-emerald-500 bg-emerald-100 text-emerald-800 font-bold'
                                : isDark
                                  ? 'border-slate-800 text-slate-400 hover:text-slate-200'
                                  : 'border-slate-200 text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            ${amt}
                          </button>
                        ))}
                      </div>
                      <p className={`text-[10px] leading-relaxed ${isDark ? 'text-emerald-200/85' : 'text-emerald-900/85'}`}>
                        از لحظه ثبت این آلارم، سود و زیان هر معامله روی سرمایه اولیه اعمال می‌شود و سفارش بعدی به‌طور خودکار با سرمایه جدید ثبت می‌گردد.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ================= KIND 4: VOLUME & VOLUME MA ALERT ================= */}
            {alertKind === 'volume' && (
              <div className={`rounded-lg border p-2.5 space-y-2.5 ${subtleCardClass}`}>
                {/* Live Volume + Volume MA Reference */}
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className={isDark ? 'text-slate-300 font-semibold' : 'text-slate-700 font-semibold'}>
                    هشدار حجم و میانگین متحرک حجم
                  </span>
                  <div className="flex items-center gap-2 font-mono-num tabular-nums text-[10.5px]" dir="ltr">
                    {liveVolumeStats.currentVol !== null && (
                      <span className={isDark ? 'text-slate-400' : 'text-slate-600'}>
                        Vol:{' '}
                        <strong className={isDark ? 'text-slate-100' : 'text-slate-900'}>
                          {formatCompactVolume(liveVolumeStats.currentVol)}
                        </strong>
                      </span>
                    )}
                    {liveVolumeStats.currentMa !== null && (
                      <span className={isDark ? 'text-amber-300' : 'text-amber-700'}>
                        {volumeMaType.toUpperCase()}({volumeMaLength}):{' '}
                        <strong>{formatCompactVolume(liveVolumeStats.currentMa)}</strong>
                      </span>
                    )}
                  </div>
                </div>

                {/* Timeframe + MA Type + Configurable MA Length */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      تایم‌فریم
                    </label>
                    <select
                      value={alertTimeframe}
                      onChange={(e) => setAlertTimeframe(e.target.value as Timeframe)}
                      className={`w-full px-2 py-1.5 rounded-lg border text-[11.5px] font-mono-num outline-none ${inputBaseClass}`}
                    >
                      {ALERT_TIMEFRAMES.map((tf) => (
                        <option key={tf} value={tf}>
                          {tf}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      نوع میانگین متحرک
                    </label>
                    <select
                      value={volumeMaType}
                      onChange={(e) => setVolumeMaType(e.target.value as VolumeMaType)}
                      className={`w-full px-2 py-1.5 rounded-lg border text-[11.5px] font-mono-num outline-none ${inputBaseClass}`}
                    >
                      <option value="sma">SMA (ساده)</option>
                      <option value="ema">EMA (نمایی)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      دوره میانگین (MA)
                    </label>
                    <input
                      type="number"
                      dir="ltr"
                      min={1}
                      max={500}
                      step={1}
                      value={volumeMaLength}
                      onChange={(e) => {
                        const v = Math.round(Number(e.target.value));
                        if (Number.isFinite(v) && v >= 1 && v <= 500) {
                          setVolumeMaLength(v);
                        }
                      }}
                      className={`w-full px-2 py-1.5 rounded-lg border text-[11.5px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                    />
                  </div>
                </div>

                {/* Volume Condition */}
                <div className="space-y-1">
                  <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                    شرط ارسال هشدار حجم
                  </label>
                  <select
                    value={volumeCondition}
                    onChange={(e) => setVolumeCondition(e.target.value as VolumeAlertCondition)}
                    className={`w-full px-2.5 py-1.5 rounded-lg border text-[11.5px] font-semibold outline-none ${inputBaseClass}`}
                  >
                    <option value="vol_ma_below_value">
                      میانگین متحرک حجم ({volumeMaType.toUpperCase()} {volumeMaLength}) کمتر از عدد دلخواه شود
                    </option>
                    <option value="vol_below_ma">
                      حجم کندل کمتر از میانگین متحرک حجم ({volumeMaType.toUpperCase()} {volumeMaLength}) شود
                    </option>
                    <option value="vol_below_value">حجم کندل کمتر از عدد دلخواه شود</option>
                    <option value="vol_ma_above_value">
                      میانگین متحرک حجم ({volumeMaType.toUpperCase()} {volumeMaLength}) بیشتر از عدد دلخواه شود
                    </option>
                    <option value="vol_above_ma">
                      حجم کندل بیشتر از میانگین متحرک حجم ({volumeMaType.toUpperCase()} {volumeMaLength}) شود
                    </option>
                    <option value="vol_above_value">حجم کندل بیشتر از عدد دلخواه شود</option>
                  </select>
                </div>

                {/* Numeric Threshold OR MA Multiplier */}
                {volumeCondition === 'vol_below_ma' || volumeCondition === 'vol_above_ma' ? (
                  <div className="space-y-1">
                    <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      ضریب میانگین متحرک حجم (مثلاً 1 = برابر میانگین، 0.7 = ۷۰٪ میانگین، 1.5 = ۱.۵ برابر)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        dir="ltr"
                        min={0.05}
                        max={50}
                        step={0.1}
                        value={volumeMaMultInput}
                        onChange={(e) => setVolumeMaMultInput(e.target.value)}
                        className={`flex-1 px-2.5 py-1.5 rounded-lg border text-[12px] font-mono-num tabular-nums font-bold outline-none ${inputBaseClass}`}
                      />
                      {[0.5, 0.8, 1, 1.5, 2].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setVolumeMaMultInput(String(preset))}
                          className={`px-2 py-1.5 rounded-md border text-[10.5px] font-mono-num font-semibold cursor-pointer ${
                            isDark
                              ? 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {preset}×
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      عدد آستانه حجم ({activePair.marketType === 'dex' ? 'USD' : activePair.baseSymbol})
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      value={volumeThresholdInput}
                      onChange={(e) => {
                        setVolumeThresholdInput(e.target.value);
                        setFormError(null);
                      }}
                      placeholder="مثلاً 50000"
                      className={`w-full px-3 py-1.5 rounded-lg border text-[13px] font-mono-num tabular-nums font-bold outline-none ${inputBaseClass}`}
                    />
                    {liveVolumeStats.currentMa !== null && liveVolumeStats.currentMa > 0 && (
                      <div className="grid grid-cols-4 gap-1">
                        {[
                          { label: '۵۰٪ MA', factor: 0.5 },
                          { label: '۷۵٪ MA', factor: 0.75 },
                          { label: '۱۰۰٪ MA', factor: 1.0 },
                          { label: '۱۵۰٪ MA', factor: 1.5 },
                        ].map((btn) => (
                          <button
                            key={btn.label}
                            type="button"
                            onClick={() => {
                              const next = liveVolumeStats.currentMa! * btn.factor;
                              setVolumeThresholdInput(next >= 10 ? String(Math.round(next)) : next.toFixed(2));
                              setFormError(null);
                            }}
                            className={`py-1 px-1 rounded border text-[10px] font-semibold cursor-pointer transition-colors ${
                              isDark
                                ? 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700 hover:text-white'
                                : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                            }`}
                          >
                            {btn.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <label className="flex items-center gap-2 text-[11px] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={confirmOnClose}
                    onChange={(e) => setConfirmOnClose(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <span>تایید پس از بسته شدن کندل (جلوگیری از سیگنال فیک در طول کندل)</span>
                </label>
              </div>
            )}

            {/* Frequency + 24/7 Server Toggle */}
            <div className={`rounded-lg border p-2.5 space-y-2 ${subtleCardClass}`}>
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[11px] font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                  تکرار هشدار
                </span>
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: 'once', label: 'فقط یک‌بار' },
                      { id: 'every_time', label: 'هر بار سیگنال' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setFrequency(opt.id)}
                      className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        frequency === opt.id
                          ? isDark
                            ? 'border-sky-400/70 bg-sky-500/15 text-sky-300'
                            : 'border-sky-500 bg-sky-50 text-sky-700'
                          : isDark
                            ? 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                            : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-start gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-800/80 cursor-pointer">
                <input
                  type="checkbox"
                  checked={alertKind === 'price' ? serverEnabled : true}
                  disabled={alertKind !== 'price'}
                  onChange={(e) => setServerEnabled(e.target.checked)}
                  className="mt-0.5 accent-emerald-500"
                />
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold">
                    <Server className={`w-3.5 h-3.5 ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`} />
                    <span>فعال ماندن ۲۴ ساعته روی سرور (حتی با بسته بودن مرورگر)</span>
                  </div>
                  <p className={`text-[10px] leading-relaxed ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    پایش مستمر روی سرور انجام می‌شود و هنگام بسته بودن مرورگر، هشدار از طریق تلگرام و وبهوک ارسال می‌گردد.
                  </p>
                </div>
              </label>
            </div>

            {/* Delivery Channels Selector */}
            <div className={`rounded-lg border p-2.5 space-y-2 ${subtleCardClass}`}>
              <div className="flex items-center justify-between">
                <span className={`text-[11px] font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                  کانال‌های ارسال این هشدار
                </span>
                <button
                  type="button"
                  onClick={() => setTab('channels')}
                  className={`text-[10.5px] font-semibold underline underline-offset-2 cursor-pointer ${
                    isDark ? 'text-amber-400 hover:text-amber-300' : 'text-amber-700 hover:text-amber-800'
                  }`}
                >
                  پیکربندی صرافی / تلگرام / وبهوک
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <label
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                    useBrowser
                      ? isDark
                        ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200'
                        : 'border-emerald-400 bg-emerald-50/80 text-emerald-800'
                      : isDark
                        ? 'border-slate-800 bg-slate-950/50 text-slate-400'
                        : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={useBrowser}
                    onChange={(e) => setUseBrowser(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">اعلان مرورگر</span>
                </label>

                <label
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                    useSound
                      ? isDark
                        ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200'
                        : 'border-emerald-400 bg-emerald-50/80 text-emerald-800'
                      : isDark
                        ? 'border-slate-800 bg-slate-950/50 text-slate-400'
                        : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={useSound}
                    onChange={(e) => setUseSound(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <Volume2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">زنگ صوتی آلارم</span>
                </label>

                <label
                  className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                    useTelegram
                      ? isDark
                        ? 'border-sky-500/50 bg-sky-500/10 text-sky-200'
                        : 'border-sky-400 bg-sky-50/80 text-sky-800'
                      : isDark
                        ? 'border-slate-800 bg-slate-950/50 text-slate-400'
                        : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={useTelegram}
                      onChange={(e) => setUseTelegram(e.target.checked)}
                      className="accent-sky-500"
                    />
                    <Send className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">تلگرام</span>
                  </span>
                  <span
                    className={`text-[9.5px] shrink-0 ${
                      telegramReady
                        ? isDark
                          ? 'text-emerald-400'
                          : 'text-emerald-600'
                        : isDark
                          ? 'text-amber-400'
                          : 'text-amber-600'
                    }`}
                  >
                    {telegramReady ? 'آماده' : 'تنظیم‌نشده'}
                  </span>
                </label>

                <label
                  className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                    useWebhook
                      ? isDark
                        ? 'border-violet-500/50 bg-violet-500/10 text-violet-200'
                        : 'border-violet-400 bg-violet-50/80 text-violet-800'
                      : isDark
                        ? 'border-slate-800 bg-slate-950/50 text-slate-400'
                        : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={useWebhook}
                      onChange={(e) => setUseWebhook(e.target.checked)}
                      className="accent-violet-500"
                    />
                    <Webhook className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">وبهوک</span>
                  </span>
                  <span
                    className={`text-[9.5px] shrink-0 ${
                      webhookReady
                        ? isDark
                          ? 'text-emerald-400'
                          : 'text-emerald-600'
                        : isDark
                          ? 'text-amber-400'
                          : 'text-amber-600'
                    }`}
                  >
                    {webhookReady ? 'آماده' : 'تنظیم‌نشده'}
                  </span>
                </label>

                <label
                  className={`col-span-2 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                    useExchange
                      ? isDark
                        ? 'border-amber-500/60 bg-amber-500/12 text-amber-200'
                        : 'border-amber-500 bg-amber-50/90 text-amber-900'
                      : isDark
                        ? 'border-slate-800 bg-slate-950/50 text-slate-400'
                        : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={useExchange}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        userTouchedExchangeRef.current = true;
                        setUseExchange(checked);
                        updateExchangeConfig({ enabled: checked });
                      }}
                      className="accent-amber-500"
                    />
                    <Zap className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                    <span className="truncate font-semibold">
                      ارسال خودکار به صرافی ({selectedExchangePreset.shortName})
                    </span>
                  </span>
                  <span
                    className={`text-[9.5px] shrink-0 font-semibold ${
                      effectiveExchangeReady
                        ? isDark
                          ? 'text-emerald-400'
                          : 'text-emerald-600'
                        : isDark
                          ? 'text-amber-400'
                          : 'text-amber-600'
                    }`}
                  >
                    {resolvedExchangeTargets.length > 0
                      ? `${resolvedExchangeTargets.length} API انتخاب‌شده`
                      : exchangeReady
                        ? `${selectedExchangePreset.shortName} آماده`
                        : 'تنظیم‌نشده'}
                  </span>
                </label>

                {/* Simultaneous Multi-API / Multi-Exchange Target Picker */}
                {useExchange && (
                  <div
                    className={`col-span-2 rounded-lg border p-2 space-y-1.5 ${
                      isDark
                        ? 'border-indigo-500/35 bg-indigo-500/[0.06]'
                        : 'border-indigo-200 bg-indigo-50/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-bold flex items-center gap-1 text-indigo-600 dark:text-indigo-300">
                        <KeyRound className="w-3 h-3 shrink-0" />
                        <span>ارسال هم‌زمان به چند API / صرافی (اختیاری):</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setTab('channels')}
                        className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-300 hover:underline cursor-pointer"
                      >
                        + مدیریت / افزودن API
                      </button>
                    </div>

                    {exchangeProfiles.length === 0 ? (
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        هنوز API نام‌گذاری‌شده‌ای ثبت نشده؛ می‌توانید در تب «کانال‌ها و API» چندین API با نام دلخواه برای هر صرافی بسازید و اینجا چندتایی انتخاب کنید.
                      </p>
                    ) : (
                      <div className="space-y-1 max-h-32 overflow-y-auto pr-0.5">
                        {exchangeProfiles.map((prof) => {
                          const checked = selectedProfileIds.includes(prof.id);
                          const meta = getDirectExchangeMeta(prof.exchange);
                          return (
                            <div
                              key={prof.id}
                              className={`flex items-center justify-between gap-2 px-2 py-1 rounded-md border text-[10.5px] transition-colors ${
                                checked
                                  ? isDark
                                    ? 'border-indigo-400/70 bg-indigo-500/15 text-slate-100'
                                    : 'border-indigo-400 bg-white text-slate-900'
                                  : isDark
                                    ? 'border-slate-800 bg-slate-950/50 text-slate-400'
                                    : 'border-slate-200 bg-white/70 text-slate-600'
                              }`}
                            >
                              <label className="flex items-center gap-1.5 min-w-0 flex-1 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const nextChecked = e.target.checked;
                                    setSelectedProfileIds((prev) =>
                                      nextChecked
                                        ? prev.includes(prof.id)
                                          ? prev
                                          : [...prev, prof.id]
                                        : prev.filter((x) => x !== prof.id)
                                    );
                                  }}
                                  className="accent-indigo-500 shrink-0"
                                />
                                <span
                                  className={`px-1 py-0.5 rounded border text-[9px] font-bold shrink-0 ${meta.badgeClass}`}
                                >
                                  {meta.shortName}
                                </span>
                                <span className="font-semibold truncate">{prof.label}</span>
                                <span dir="ltr" className="text-[9px] font-mono text-slate-400 shrink-0">
                                  {prof.leverage}x
                                </span>
                              </label>

                              {checked && (
                                <input
                                  type="text"
                                  dir="ltr"
                                  value={targetOrderSizes[prof.id] ?? ''}
                                  onChange={(e) =>
                                    setTargetOrderSizes((prev) => ({
                                      ...prev,
                                      [prof.id]: e.target.value,
                                    }))
                                  }
                                  placeholder={`حجم (${channels.exchangeWebhook.orderSize || '10'})`}
                                  title="حجم اختصاصی این API (خالی = حجم پیش‌فرض)"
                                  className={`w-20 px-1.5 py-0.5 rounded border text-[9.5px] font-mono outline-none ${
                                    isDark
                                      ? 'bg-slate-950 border-slate-700 text-slate-100'
                                      : 'bg-slate-50 border-slate-300 text-slate-900'
                                  }`}
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {resolvedExchangeTargets.length > 0 && (
                      <p className="text-[9.5px] text-emerald-600 dark:text-emerald-400 font-medium">
                        با فعال شدن این الرت، سفارش به‌صورت هم‌زمان برای هر {resolvedExchangeTargets.length} API انتخاب‌شده ارسال می‌شود.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Custom Message */}
            <div className="space-y-1">
              <label className={`block text-[11px] font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                متن پیام هشدار (اختیاری)
              </label>
              <input
                type="text"
                value={messageInput}
                onChange={(e) => setMessageInput(e.target.value)}
                maxLength={240}
                placeholder={
                  alertKind === 'price'
                    ? parsedTargetPrice
                      ? buildDefaultAlertMessage(activePair.displayPair, parsedTargetPrice, condition)
                      : `برخورد قیمت ${activePair.displayPair}`
                    : alertKind === 'oscillator'
                      ? `${selectedOscSpec?.shortName ?? 'RSI'} (${alertTimeframe}) — ${activePair.displayPair}`
                      : alertKind === 'volume'
                        ? `هشدار حجم ${volumeMaType.toUpperCase()}(${volumeMaLength}) — ${activePair.displayPair}`
                        : `سیگنال ${pineNameDraft || 'پاین'} (${alertTimeframe}) — ${activePair.displayPair}`
                }
                className={`w-full px-3 py-1.5 rounded-lg border text-[12px] outline-none transition-colors ${inputBaseClass}`}
              />
            </div>

            {formError && (
              <p className={`text-[11px] font-medium ${isDark ? 'text-rose-400' : 'text-rose-600'}`}>{formError}</p>
            )}

            {createdNotice && (
              <div
                className={`flex items-center gap-1.5 text-[11px] font-medium ${
                  isDark ? 'text-emerald-400' : 'text-emerald-700'
                }`}
              >
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>{createdNotice}</span>
              </div>
            )}

            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSubmitAlert()}
              className={`w-full py-2.5 px-4 rounded-lg text-[12.5px] font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 ${
                isDark
                  ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                  : 'bg-amber-600 hover:bg-amber-700 text-white'
              }`}
            >
              <BellRing className="w-4 h-4" />
              {submitting
                ? 'در حال ثبت روی سرور...'
                : alertKind === 'price'
                  ? 'ثبت هشدار قیمت'
                  : alertKind === 'volume'
                    ? 'ثبت هشدار حجم / میانگین حجم (سرور ۲۴/۷)'
                    : alertKind === 'oscillator'
                      ? 'ثبت هشدار اسیلاتور (سرور ۲۴/۷)'
                      : 'ثبت هشدار بای/سل پاین (سرور ۲۴/۷)'}
            </button>
          </>
        )}

        {tab === 'list' && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowAllPairs(false)}
                  className={`px-2 py-1 rounded border font-semibold cursor-pointer ${
                    !showAllPairs
                      ? isDark
                        ? 'border-amber-400/70 bg-amber-500/15 text-amber-300'
                        : 'border-amber-500 bg-amber-50 text-amber-800'
                      : isDark
                        ? 'border-slate-800 text-slate-400 hover:text-slate-200'
                        : 'border-slate-200 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  همین چارت ({activePairAlerts.length})
                </button>
                <button
                  type="button"
                  onClick={() => setShowAllPairs(true)}
                  className={`px-2 py-1 rounded border font-semibold cursor-pointer ${
                    showAllPairs
                      ? isDark
                        ? 'border-amber-400/70 bg-amber-500/15 text-amber-300'
                        : 'border-amber-500 bg-amber-50 text-amber-800'
                      : isDark
                        ? 'border-slate-800 text-slate-400 hover:text-slate-200'
                        : 'border-slate-200 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  همه ارزها ({alerts.length})
                </button>
              </div>

              <span
                className={`text-[10.5px] font-semibold flex items-center gap-1 ${
                  serverWorkerActive
                    ? isDark
                      ? 'text-emerald-400'
                      : 'text-emerald-700'
                    : isDark
                      ? 'text-slate-500'
                      : 'text-slate-500'
                }`}
              >
                <Server className="w-3 h-3" />
                {serverWorkerActive ? 'موتور سرور ۲۴/۷ فعال' : 'در حال همگام‌سازی'}
              </span>
            </div>

            {visibleAlerts.length === 0 ? (
              <div className={`rounded-lg border p-5 text-center space-y-1.5 ${subtleCardClass}`}>
                <Bell className={`w-6 h-6 mx-auto ${isDark ? 'text-slate-600' : 'text-slate-400'}`} />
                <p className={`text-[12px] font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                  هنوز هشداری ثبت نشده است
                </p>
                <p className={`text-[11px] ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
                  روی خط قیمت چارت کلیک کنید یا از تب «هشدار جدید» برای قیمت، اسیلاتور یا پاین‌اسکریپت آلارم بسازید.
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                {visibleAlerts.map((item) => {
                  const statusText = item.active
                    ? 'فعال'
                    : item.triggerCount > 0
                      ? `اجرا شد (${item.triggerCount}×)`
                      : 'متوقف';
                  const statusColor = item.active
                    ? isDark
                      ? 'text-emerald-400'
                      : 'text-emerald-700'
                    : item.triggerCount > 0
                      ? isDark
                        ? 'text-amber-400'
                        : 'text-amber-700'
                      : isDark
                        ? 'text-slate-500'
                        : 'text-slate-500';

                  const headline =
                    item.kind === 'price'
                      ? `$${formatAssetPrice(item.targetPrice)}`
                      : item.kind === 'volume'
                        ? `حجم ${(item.volumeMaType ?? 'sma').toUpperCase()}(${item.volumeMaLength ?? 20}) (${item.timeframe || '15m'})`
                        : item.kind === 'oscillator'
                          ? `${getAlertOscillatorSpec(item.oscillatorId || '')?.shortName ?? item.oscillatorId?.toUpperCase()} (${item.timeframe || '15m'})`
                          : `${item.pineName || 'پاین‌اسکریپت'} (${item.timeframe || '15m'})`;

                  const subtitle =
                    item.kind === 'price'
                      ? getConditionLabelFa(item.condition)
                      : item.kind === 'volume'
                        ? getVolumeConditionLabelFa(
                            item.volumeCondition ?? 'vol_ma_below_value',
                            item.volumeMaType ?? 'sma',
                            item.volumeMaLength ?? 20,
                            item.volumeThreshold ?? 0,
                            item.volumeMaMultiplier ?? 1
                          )
                        : item.kind === 'oscillator'
                          ? getOscillatorConditionLabelFa(
                              item.oscillatorCondition ?? 'crossing',
                              item.oscillatorThreshold,
                              item.oscillatorId
                            )
                          : getPineSignalLabelFa(item.pineSignal ?? 'buy_or_sell');

                  return (
                    <div
                      key={item.id}
                      className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 transition-colors ${subtleCardClass} ${
                        onOpenAlertInNewTab
                          ? isDark
                            ? 'hover:border-indigo-500/50'
                            : 'hover:border-indigo-400'
                          : ''
                      }`}
                    >
                      <div
                        className={`min-w-0 flex-1 space-y-0.5 ${onOpenAlertInNewTab ? 'cursor-pointer' : ''}`}
                        onClick={() => onOpenAlertInNewTab?.(item)}
                        title={
                          onOpenAlertInNewTab
                            ? 'کلیک کنید تا چارت و کل تنظیمات استراتژی این آلارم در یک تب جدید باز شود'
                            : undefined
                        }
                      >
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            dir={item.kind === 'price' ? 'ltr' : 'rtl'}
                            className="text-[12.5px] font-mono-num tabular-nums font-bold truncate"
                          >
                            {headline}
                          </span>
                          <span className={`text-[10.5px] font-semibold ${statusColor}`}>{statusText}</span>
                          {item.serverEnabled && (
                            <span
                              className={`text-[10px] font-semibold inline-flex items-center gap-0.5 ${
                                isDark ? 'text-sky-400' : 'text-sky-700'
                              }`}
                            >
                              <Server className="w-2.5 h-2.5" />
                              ۲۴/۷
                            </span>
                          )}
                          {(item.hasChartSnapshot || item.chartSnapshot) && (
                            <span
                              className={`text-[9.5px] font-semibold inline-flex items-center gap-0.5 ${
                                isDark ? 'text-indigo-300' : 'text-indigo-700'
                              }`}
                            >
                              <ExternalLink className="w-2.5 h-2.5" />
                              چارت ذخیره شده
                            </span>
                          )}
                          {showAllPairs && (
                            <span
                              dir="ltr"
                              className={`text-[10.5px] font-mono-num ${isDark ? 'text-slate-400' : 'text-slate-500'}`}
                            >
                              {item.pairLabel}
                            </span>
                          )}
                        </div>
                        <div className={`text-[10.5px] flex items-center gap-1.5 flex-wrap ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                          <span className="truncate">{subtitle}</span>
                          <span>•</span>
                          <span>{item.frequency === 'once' ? 'یک‌بار' : 'تکرارشونده'}</span>
                          <span className="inline-flex items-center gap-1 mr-1 flex-wrap">
                            {item.channels.browser && (
                              <span title="مرورگر">
                                <Globe className="w-3 h-3" />
                              </span>
                            )}
                            {item.channels.sound && (
                              <span title="صدا">
                                <Volume2 className="w-3 h-3" />
                              </span>
                            )}
                            {item.channels.telegram && (
                              <span title="تلگرام">
                                <Send className="w-3 h-3 text-sky-400" />
                              </span>
                            )}
                            {item.channels.webhook && (
                              <span title="وبهوک">
                                <Webhook className="w-3 h-3 text-violet-400" />
                              </span>
                            )}
                            {item.channels.exchange &&
                              (item.exchangeTargets && item.exchangeTargets.length > 0 ? (
                                item.exchangeTargets.map((t) => {
                                  const meta = getDirectExchangeMeta(t.exchange);
                                  return (
                                    <span
                                      key={t.profileId}
                                      title={`ارسال همزمان به ${t.label} (${meta.shortName})`}
                                      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[9px] font-bold ${meta.badgeClass}`}
                                    >
                                      <Zap className="w-2.5 h-2.5" />
                                      {t.label}
                                      <span className="opacity-75">({meta.shortName})</span>
                                    </span>
                                  );
                                })
                              ) : (
                                <span
                                  title={`ارسال خودکار به صرافی (${(item.exchangePresetId || selectedExchangePreset.shortName).toUpperCase()})`}
                                  className={`inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[9px] font-bold ${
                                    isDark
                                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                      : 'bg-amber-100 text-amber-800 border border-amber-300'
                                  }`}
                                >
                                  <Zap className="w-2.5 h-2.5" />
                                  {(item.exchangePresetId || selectedExchangePreset.shortName).toUpperCase()}
                                </span>
                              ))}
                          </span>
                        </div>
                        {item.lastEvalError && (
                          <p className={`text-[10px] break-words ${isDark ? 'text-rose-400' : 'text-rose-600'}`}>
                            خطای ارزیابی سرور: {item.lastEvalError}
                          </p>
                        )}
                        {item.lastSignalSummary && (
                          <p className={`text-[10px] truncate ${isDark ? 'text-amber-300/90' : 'text-amber-700'}`}>
                            آخرین سیگنال: {item.lastSignalSummary}
                          </p>
                        )}
                        {item.compoundEnabled && typeof item.compoundInitialSize === 'number' && (
                          <div
                            className={`mt-1 rounded-md border px-2 py-1 text-[10px] flex items-center justify-between gap-2 flex-wrap ${
                              isDark
                                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                                : 'border-emerald-300 bg-emerald-50 text-emerald-900'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <TrendingUp className="w-3 h-3 text-emerald-400 shrink-0" />
                              <span className="font-bold">سود مرکب:</span>
                              <span dir="ltr" className="font-mono-num font-bold">
                                ${item.compoundInitialSize.toFixed(2).replace(/\.?0+$/, '')} → $
                                {(item.compoundCurrentSize ?? item.compoundInitialSize).toFixed(2).replace(/\.?0+$/, '')}
                              </span>
                              {(() => {
                                const init = item.compoundInitialSize || 1;
                                const curr = item.compoundCurrentSize ?? init;
                                const pct = ((curr - init) / init) * 100;
                                const trades = item.compoundTradesCount ?? 0;
                                return trades > 0 ? (
                                  <span
                                    dir="ltr"
                                    className={`font-mono-num font-bold ${
                                      pct >= 0
                                        ? isDark
                                          ? 'text-emerald-300'
                                          : 'text-emerald-700'
                                        : isDark
                                          ? 'text-rose-400'
                                          : 'text-rose-600'
                                    }`}
                                  >
                                    ({pct >= 0 ? '+' : ''}
                                    {pct.toFixed(1)}% · {trades} معامله)
                                  </span>
                                ) : (
                                  <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>
                                    (فعال از لحظه ثبت · {item.compoundReinvestPct ?? 100}%)
                                  </span>
                                );
                              })()}
                              {item.compoundOpenPosition && (
                                <span
                                  dir="ltr"
                                  className={`px-1 py-0.5 rounded text-[9px] font-mono-num font-bold ${
                                    item.compoundOpenPosition.direction === 'long'
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : 'bg-rose-500/20 text-rose-300'
                                  }`}
                                >
                                  {item.compoundOpenPosition.direction === 'long' ? 'Long' : 'Short'} @ $
                                  {formatAssetPrice(item.compoundOpenPosition.entryPrice)}
                                  {item.compoundOpenPosition.leverage > 1 ? ` ${item.compoundOpenPosition.leverage}x` : ''}
                                </span>
                              )}
                            </div>
                            {onResetAlertCompound &&
                              ((item.compoundTradesCount ?? 0) > 0 || Boolean(item.compoundOpenPosition)) && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const res = await onResetAlertCompound(item.id);
                                    if (res.ok) {
                                      setListFeedback({ ok: true, text: 'سرمایه سود مرکب به مقدار اولیه ریست شد.' });
                                    }
                                  }}
                                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[9.5px] font-semibold cursor-pointer ${
                                    isDark
                                      ? 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/20'
                                      : 'border-emerald-400 text-emerald-800 hover:bg-emerald-100'
                                  }`}
                                >
                                  <RotateCcw className="w-2.5 h-2.5" />
                                  ریست
                                </button>
                              )}
                          </div>
                        )}
                        {item.lastDeliverySummary && (
                          <p
                            className={`text-[10px] break-words ${
                              item.lastDeliverySummary.includes('✕') || item.lastDeliverySummary.includes('خطا')
                                ? isDark
                                  ? 'text-rose-400'
                                  : 'text-rose-600'
                                : isDark
                                  ? 'text-emerald-400/90'
                                  : 'text-emerald-700'
                            }`}
                          >
                            نتیجه ارسال: {item.lastDeliverySummary}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {onOpenAlertInNewTab && (
                          <button
                            type="button"
                            onClick={() => onOpenAlertInNewTab(item)}
                            title="باز کردن چارت و استراتژی این آلارم در یک تب جدید"
                            className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
                              isDark
                                ? 'border-indigo-500/40 text-indigo-300 hover:bg-indigo-500/15'
                                : 'border-indigo-300 text-indigo-700 hover:bg-indigo-50'
                            }`}
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedHistoryAlertId(item.id);
                            setTab('history');
                          }}
                          title="مشاهده تاریخچه مجزای این آلارم"
                          className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
                            isDark
                              ? 'border-slate-700 text-sky-300 hover:bg-sky-500/15'
                              : 'border-slate-300 text-sky-700 hover:bg-sky-50'
                          }`}
                        >
                          <History className="w-3.5 h-3.5" />
                        </button>
                        {onToggleAlertExchange && (
                          <button
                            type="button"
                            onClick={async () => {
                              setListFeedback(null);
                              const nextEnabled = !Boolean(item.channels.exchange);
                              const res = await onToggleAlertExchange(item.id, nextEnabled);
                              if (!res.ok) {
                                setListFeedback({
                                  ok: false,
                                  text: res.error || 'تغییر وضعیت اتصال به صرافی ناموفق بود.',
                                });
                              } else {
                                setListFeedback({
                                  ok: true,
                                  text: nextEnabled
                                    ? `ارسال خودکار به ${selectedExchangePreset.shortName} برای این هشدار فعال شد.`
                                    : 'ارسال خودکار به صرافی برای این هشدار غیرفعال شد.',
                                });
                              }
                            }}
                            title={
                              item.channels.exchange
                                ? `غیرفعال کردن ارسال خودکار به ${(item.exchangePresetId || selectedExchangePreset.shortName).toUpperCase()}`
                                : `فعال کردن ارسال خودکار سفارش به ${selectedExchangePreset.shortName}`
                            }
                            className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
                              item.channels.exchange
                                ? isDark
                                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                                  : 'border-amber-500 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                : isDark
                                  ? 'border-slate-700 text-slate-500 hover:text-amber-300 hover:border-amber-500/50'
                                  : 'border-slate-300 text-slate-400 hover:text-amber-700 hover:border-amber-400'
                            }`}
                          >
                            <Zap className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {!item.active && item.triggerCount > 0 ? (
                          <button
                            type="button"
                            onClick={() => onRearmAlert(item.id)}
                            title="فعال‌سازی مجدد هشدار"
                            className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
                              isDark
                                ? 'border-slate-700 text-amber-300 hover:bg-slate-800'
                                : 'border-slate-300 text-amber-700 hover:bg-slate-100'
                            }`}
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onToggleAlert(item.id)}
                            title={item.active ? 'توقف موقت' : 'فعال کردن'}
                            className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
                              isDark
                                ? 'border-slate-700 text-slate-300 hover:bg-slate-800'
                                : 'border-slate-300 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {item.active ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteAlert(item.id)}
                          title="حذف هشدار"
                          className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
                            isDark
                              ? 'border-slate-700 text-rose-400 hover:bg-rose-500/10'
                              : 'border-slate-300 text-rose-600 hover:bg-rose-50'
                          }`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {listFeedback && (
              <p
                className={`text-[10.5px] font-medium ${
                  listFeedback.ok
                    ? isDark
                      ? 'text-emerald-400'
                      : 'text-emerald-700'
                    : isDark
                      ? 'text-rose-400'
                      : 'text-rose-600'
                }`}
              >
                {listFeedback.text}
              </p>
            )}
          </div>
        )}

        {tab === 'history' && (
          <AlertIsolatedHistoryPanel
            isDark={isDark}
            ownerKey={alertOwnerKey}
            alerts={alerts}
            selectedAlertId={selectedHistoryAlertId}
            onSelectAlertId={setSelectedHistoryAlertId}
            onOpenAlertInNewTab={onOpenAlertInNewTab}
          />
        )}

        {tab === 'channels' && (
          <div className="space-y-3">
            {/* Multi-API Named Profiles Manager */}
            <ExchangeApiProfilesManager
              ownerKey={alertOwnerKey}
              profiles={exchangeProfiles}
              outboundIp={profilesOutboundIp}
              loading={profilesLoading}
              onRefresh={() => void refreshExchangeProfiles()}
              onProfilesChanged={(next) => {
                setExchangeProfiles(next);
                setSelectedProfileIds((prev) => prev.filter((id) => next.some((p) => p.id === id)));
              }}
            />

            {/* Exchange Signal Bot Webhook Section */}
            <div className={`rounded-lg border p-2.5 space-y-2.5 ${subtleCardClass}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Zap className={`w-4 h-4 shrink-0 ${isDark ? 'text-amber-400' : 'text-amber-600'}`} />
                  <span className="text-[12px] font-bold truncate">وبهوک صرافی‌های معروف (Signal Bot)</span>
                </div>
                <label className="flex items-center gap-1.5 text-[11px] cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={channels.exchangeWebhook.enabled}
                    onChange={(e) => updateExchangeConfig({ enabled: e.target.checked })}
                    className="accent-amber-500"
                  />
                  <span>فعال پیش‌فرض</span>
                </label>
              </div>
              {tabBadgeLabel && (
                <div
                  className={`rounded-md border px-2 py-1 text-[10px] leading-relaxed ${
                    isDark
                      ? 'border-sky-500/30 bg-sky-500/10 text-sky-200'
                      : 'border-sky-300 bg-sky-50 text-sky-800'
                  }`}
                >
                  تنظیمات صرافی، کلیدهای API و کانال‌های هشدار این پنجره اختصاصی <strong className="font-bold">{tabBadgeLabel}</strong> هستند و به سایر تب‌ها سرایت نمی‌کنند.
                </div>
              )}

              {/* Exchange Preset Selector */}
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-1">
                {EXCHANGE_WEBHOOK_PRESETS.map((preset) => {
                  const active = channels.exchangeWebhook.presetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectExchangePreset(preset.id)}
                      className={`py-1.5 px-1.5 rounded-md border text-[10.5px] font-bold transition-colors cursor-pointer truncate ${
                        active
                          ? isDark
                            ? 'border-amber-400/80 bg-amber-500/15 text-amber-300'
                            : 'border-amber-500 bg-amber-50 text-amber-800'
                          : isDark
                            ? 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                            : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {preset.shortName}
                    </button>
                  );
                })}
              </div>

              <p className={`text-[10px] leading-relaxed ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                {selectedExchangePreset.guideFa}
              </p>

              {isDirectLBank ? (
                <LBankDirectApiPanel
                  ownerKey={alertOwnerKey}
                  isDark={isDark}
                  onConfiguredChange={setLbankConfigured}
                  onSavedCredentials={() => {
                    setUseExchange(true);
                    updateExchangeConfig({ enabled: true });
                  }}
                />
              ) : isDirectMexc ? (
                <MexcDirectApiPanel
                  ownerKey={alertOwnerKey}
                  isDark={isDark}
                  onConfiguredChange={setMexcConfigured}
                  onSavedCredentials={() => {
                    setUseExchange(true);
                    updateExchangeConfig({ enabled: true });
                  }}
                />
              ) : isDirectTabdeal ? (
                <TabdealDirectApiPanel
                  ownerKey={alertOwnerKey}
                  isDark={isDark}
                  onConfiguredChange={setTabdealConfigured}
                  onSavedCredentials={() => {
                    setUseExchange(true);
                    updateExchangeConfig({ enabled: true });
                  }}
                />
              ) : isDirectBingx ? (
                <BingxDirectApiPanel
                  ownerKey={alertOwnerKey}
                  isDark={isDark}
                  onConfiguredChange={setBingxConfigured}
                  onSavedCredentials={() => {
                    setUseExchange(true);
                    updateExchangeConfig({ enabled: true });
                  }}
                />
              ) : isDirectHyperliquid ? (
                <HyperliquidDirectApiPanel
                  ownerKey={alertOwnerKey}
                  isDark={isDark}
                  onConfiguredChange={setHyperliquidConfigured}
                  onSavedCredentials={() => {
                    setUseExchange(true);
                    updateExchangeConfig({ enabled: true });
                  }}
                />
              ) : (
                <>
                  {/* Webhook API URL */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className={`text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                        آدرس Webhook API صرافی ({selectedExchangePreset.shortName})
                      </label>
                      {selectedExchangePreset.defaultUrl && (
                        <button
                          type="button"
                          onClick={() => updateExchangeConfig({ webhookUrl: selectedExchangePreset.defaultUrl })}
                          className={`text-[10px] font-semibold underline underline-offset-2 cursor-pointer ${
                            isDark ? 'text-amber-400 hover:text-amber-300' : 'text-amber-700 hover:text-amber-800'
                          }`}
                        >
                          پرکردن آدرس رسمی
                        </button>
                      )}
                    </div>
                    <input
                      type="url"
                      dir="ltr"
                      value={channels.exchangeWebhook.webhookUrl}
                      onChange={(e) => updateExchangeConfig({ webhookUrl: e.target.value })}
                      placeholder={selectedExchangePreset.urlPlaceholder}
                      className={`w-full px-2.5 py-1.5 rounded-lg border text-[11.5px] font-mono-num outline-none ${inputBaseClass}`}
                    />
                  </div>

                  {/* Signal Token / Passphrase */}
                  <div className="space-y-1">
                    <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      {selectedExchangePreset.tokenLabel}
                    </label>
                    <div className="relative">
                      <input
                        type={showExchangeToken ? 'text' : 'password'}
                        dir="ltr"
                        value={channels.exchangeWebhook.signalToken}
                        onChange={(e) => updateExchangeConfig({ signalToken: e.target.value })}
                        placeholder={selectedExchangePreset.tokenPlaceholder}
                        className={`w-full pl-8 pr-2.5 py-1.5 rounded-lg border text-[11.5px] font-mono-num outline-none ${inputBaseClass}`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowExchangeToken((v) => !v)}
                        aria-label="نمایش یا مخفی کردن توکن صرافی"
                        className={`absolute left-2 top-1/2 -translate-y-1/2 p-0.5 cursor-pointer ${
                          isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        {showExchangeToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  {/* Optional Bot ID (3Commas / Custom) */}
                  {(selectedExchangePreset.needsBotId || selectedExchangePreset.id === 'custom') && (
                    <div className="space-y-1">
                      <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                        شناسه ربات (Bot ID — متغیر {'{{bot_id}}'})
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={channels.exchangeWebhook.botId}
                        onChange={(e) => updateExchangeConfig({ botId: e.target.value })}
                        placeholder="مثلاً 12345678"
                        className={`w-full px-2.5 py-1.5 rounded-lg border text-[11.5px] font-mono-num outline-none ${inputBaseClass}`}
                      />
                    </div>
                  )}
                </>
              )}

              {/* Order Size + Symbol Override */}
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                    {isDirectExchange ? 'حجم سفارش (دلار یا مقدار ارز)' : `حجم / درصد سفارش ({{order_size}})`}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={channels.exchangeWebhook.orderSize}
                    onChange={(e) => updateExchangeConfig({ orderSize: e.target.value })}
                    placeholder="10"
                    className={`w-full px-2.5 py-1.5 rounded-lg border text-[11.5px] font-mono-num outline-none ${inputBaseClass}`}
                  />
                </div>
                <div className="space-y-1">
                  <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                    نماد اختصاصی صرافی (اختیاری)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={channels.exchangeWebhook.symbolOverride}
                    onChange={(e) => updateExchangeConfig({ symbolOverride: e.target.value })}
                    placeholder={
                      selectedExchangePreset.id === 'lbank'
                        ? 'خودکار: eth_usdt'
                        : selectedExchangePreset.id === 'okx'
                          ? 'خودکار: ETH-USDT-SWAP'
                          : selectedExchangePreset.id === 'mexc'
                            ? 'خودکار: ETH_USDT'
                            : selectedExchangePreset.id === 'tabdeal'
                              ? 'خودکار: BTCUSDT'
                              : selectedExchangePreset.id === 'bingx'
                                ? 'خودکار: BTC-USDT'
                                : selectedExchangePreset.id === 'hyperliquid'
                                  ? 'خودکار: BTC (یا SOL / ETH)'
                                  : 'خودکار: ETHUSDT'
                    }
                    className={`w-full px-2.5 py-1.5 rounded-lg border text-[11.5px] font-mono-num outline-none ${inputBaseClass}`}
                  />
                </div>
              </div>

              {/* Compound Profit toggle inside Alert Channels Settings */}
              <div
                className={`rounded-lg border p-2 space-y-1.5 ${
                  channels.exchangeWebhook.compoundEnabled
                    ? isDark
                      ? 'border-emerald-500/45 bg-emerald-500/10'
                      : 'border-emerald-300 bg-emerald-50/70'
                    : isDark
                      ? 'border-slate-800 bg-slate-950/50'
                      : 'border-slate-200 bg-slate-50/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="flex items-center gap-1.5 cursor-pointer text-[11px] font-bold">
                    <input
                      type="checkbox"
                      checked={Boolean(channels.exchangeWebhook.compoundEnabled)}
                      onChange={(e) => updateExchangeConfig({ compoundEnabled: e.target.checked })}
                      className="accent-emerald-500"
                    />
                    <TrendingUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>محاسبه سود مرکب (Compound) برای آلارم‌های استراتژی</span>
                  </label>
                  {channels.exchangeWebhook.compoundEnabled && (
                    <div className="flex items-center gap-1 flex-wrap">
                      <CompoundPctInput
                        value={channels.exchangeWebhook.compoundReinvestPct ?? 100}
                        onChange={(pct) => updateExchangeConfig({ compoundReinvestPct: pct })}
                        isDark={isDark}
                        size="xs"
                      />
                      {([25, 50, 75, 100] as const).map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => updateExchangeConfig({ compoundReinvestPct: pct })}
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-num font-bold cursor-pointer ${
                            (channels.exchangeWebhook.compoundReinvestPct ?? 100) === pct
                              ? isDark
                                ? 'border-emerald-400/80 bg-emerald-500/20 text-emerald-200'
                                : 'border-emerald-500 bg-emerald-100 text-emerald-800'
                              : isDark
                                ? 'border-slate-800 text-slate-400 hover:text-slate-200'
                                : 'border-slate-200 text-slate-600'
                          }`}
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <p className={`text-[10px] leading-relaxed ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                  وقتی فعال باشد، هر آلارم استراتژی جدید از همان لحظه با «حجم سفارش» فعلی (مثلاً ۲ دلار) شروع به محاسبه سود مرکب می‌کند و حجم معامله بعدی را خودکار به‌روزرسانی می‌کند.
                </p>
              </div>

              {/* Separate Entry & Trailing Stop Order Types + Per-Side Signed Limit Offsets */}
              <ExchangeOrderTypesSection
                config={channels.exchangeWebhook}
                samplePrice={parsedTargetPrice ?? currentPrice ?? 2500}
                isDark={isDark}
                inputBaseClass={inputBaseClass}
                onChange={updateExchangeConfig}
              />

              {/* Editable Strategy JSON Template (for webhook-based exchanges only) */}
              {!isDirectExchange && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className={`text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                    فرمت JSON پیام استراتژی (قابل ویرایش)
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowExchangePreview((v) => !v)}
                      className={`text-[10px] font-semibold underline underline-offset-2 cursor-pointer ${
                        isDark ? 'text-sky-400 hover:text-sky-300' : 'text-sky-700 hover:text-sky-800'
                      }`}
                    >
                      {showExchangePreview ? 'بستن پیش‌نمایش' : 'پیش‌نمایش خروجی'}
                    </button>
                    {channels.exchangeWebhook.customTemplate.trim().length > 0 && (
                      <button
                        type="button"
                        onClick={() => updateExchangeConfig({ customTemplate: '' })}
                        className={`text-[10px] font-semibold underline underline-offset-2 cursor-pointer ${
                          isDark ? 'text-amber-400 hover:text-amber-300' : 'text-amber-700 hover:text-amber-800'
                        }`}
                      >
                        قالب استاندارد
                      </button>
                    )}
                  </div>
                </div>

                <textarea
                  ref={exchangeTemplateRef}
                  dir="ltr"
                  rows={6}
                  value={channels.exchangeWebhook.customTemplate || selectedExchangePreset.template}
                  onChange={(e) => updateExchangeConfig({ customTemplate: e.target.value })}
                  spellCheck={false}
                  className={`w-full p-2 rounded-lg border text-[11px] font-mono-num leading-relaxed outline-none resize-y ${inputBaseClass}`}
                />

                {/* Clickable Placeholder Chips */}
                <div className="flex items-center gap-1 flex-wrap" dir="ltr">
                  {TEMPLATE_PLACEHOLDER_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => handleInsertExchangePlaceholder(chip)}
                      title={`درج متغیر ${chip}`}
                      className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono-num transition-colors cursor-pointer ${
                        isDark
                          ? 'border-slate-700/80 bg-slate-900/90 text-slate-300 hover:border-amber-400/70 hover:text-amber-300'
                          : 'border-slate-300 bg-white text-slate-700 hover:border-amber-500 hover:text-amber-800'
                      }`}
                    >
                      {chip}
                    </button>
                  ))}
                </div>

                {!exchangeTemplatePreview.ok && (
                  <p className={`text-[10.5px] font-medium ${isDark ? 'text-rose-400' : 'text-rose-600'}`}>
                    {exchangeTemplatePreview.error}
                  </p>
                )}

                {showExchangePreview && exchangeTemplatePreview.ok && (
                  <div
                    className={`rounded-lg border p-2 space-y-1.5 ${
                      isDark ? 'border-slate-800 bg-slate-950/80' : 'border-slate-200 bg-slate-100/80'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px]">
                      <span className={isDark ? 'text-slate-400 font-semibold' : 'text-slate-600 font-semibold'}>
                        خروجی نهایی ارسال‌شده به صرافی:
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setExchangePreviewAction('buy')}
                          className={`px-1.5 py-0.5 rounded border font-bold cursor-pointer ${
                            exchangePreviewAction === 'buy'
                              ? 'border-emerald-500 bg-emerald-500/15 text-emerald-400'
                              : isDark
                                ? 'border-slate-700 text-slate-400'
                                : 'border-slate-300 text-slate-600'
                          }`}
                        >
                          Buy
                        </button>
                        <button
                          type="button"
                          onClick={() => setExchangePreviewAction('sell')}
                          className={`px-1.5 py-0.5 rounded border font-bold cursor-pointer ${
                            exchangePreviewAction === 'sell'
                              ? 'border-rose-500 bg-rose-500/15 text-rose-400'
                              : isDark
                                ? 'border-slate-700 text-slate-400'
                                : 'border-slate-300 text-slate-600'
                          }`}
                        >
                          Sell
                        </button>
                      </div>
                    </div>
                    <pre
                      dir="ltr"
                      className={`text-[10px] font-mono-num overflow-x-auto leading-relaxed whitespace-pre-wrap break-all ${
                        isDark ? 'text-emerald-300/90' : 'text-slate-800'
                      }`}
                    >
                      {JSON.stringify(exchangeTemplatePreview.payloadObj, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
              )}

              <p className={`text-[10px] leading-relaxed ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
                توکن سیگنال شما روی سرور به‌صورت رمزنگاری‌شده ذخیره می‌شود و در سیگنال‌های Buy/Sell پاین‌اسکریپت، اسیلاتورها و قیمت به‌صورت ۲۴ ساعته ارسال می‌گردد.
              </p>

              {/* Real Order Toggle for Direct API Exchanges (MEXC / Tabdeal / LBank) */}
              {isDirectExchange && (
                <label
                  className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-[10.5px] cursor-pointer select-none ${
                    executeRealTestOrder
                      ? isDark
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                        : 'border-amber-400 bg-amber-50 text-amber-900'
                      : isDark
                        ? 'border-slate-800 bg-slate-950/60 text-slate-400'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={executeRealTestOrder}
                    onChange={(e) => setExecuteRealTestOrder(e.target.checked)}
                    className="rounded accent-amber-500 cursor-pointer"
                  />
                  <span>
                    <strong>اجرای واقعی سفارش روی {directExchangeName}</strong> (در صورت فعال بودن، دکمه‌های زیر سفارش واقعی با موجودی حساب ثبت می‌کنند؛ در غیر این صورت فقط موجودی و پیش‌نمایش تست می‌شود)
                  </span>
                </label>
              )}

              {/* Live Buy / Sell Test Buttons */}
              <div className="flex items-center gap-2 pt-0.5 flex-wrap">
                <button
                  type="button"
                  disabled={testingExchange !== null}
                  onClick={() => void handleTestExchange('buy')}
                  className={`px-3 py-1.5 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                    isDark
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                      : 'border-emerald-500 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                  }`}
                >
                  {testingExchange === 'buy'
                    ? 'در حال ارسال...'
                    : `${isDirectExchange && executeRealTestOrder ? 'اجرای واقعی Buy' : 'ارسال تست Buy'} (${channels.exchangeWebhook.buyOrderType === 'limit' ? 'لیمیت' : 'مارکت'})`}
                </button>
                <button
                  type="button"
                  disabled={testingExchange !== null}
                  onClick={() => void handleTestExchange('sell')}
                  className={`px-3 py-1.5 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                    isDark
                      ? 'border-rose-500/50 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                      : 'border-rose-500 bg-rose-50 text-rose-700 hover:bg-rose-100'
                  }`}
                >
                  {testingExchange === 'sell'
                    ? 'در حال ارسال...'
                    : `${isDirectExchange && executeRealTestOrder ? 'اجرای واقعی Sell' : 'ارسال تست Sell'} (${channels.exchangeWebhook.sellOrderType === 'limit' ? 'لیمیت' : 'مارکت'})`}
                </button>
              </div>

              {exchangeTestFeedback && (
                <p
                  className={`text-[11px] font-medium ${
                    exchangeTestFeedback.ok
                      ? isDark
                        ? 'text-emerald-400'
                        : 'text-emerald-700'
                      : isDark
                        ? 'text-rose-400'
                        : 'text-rose-600'
                  }`}
                >
                  {exchangeTestFeedback.text}
                </p>
              )}
            </div>

            {/* Browser + Audio Section */}
            <div className={`rounded-lg border p-2.5 space-y-2 ${subtleCardClass}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Globe className={`w-4 h-4 ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`} />
                  <span className="text-[12px] font-bold">اعلان مرورگر و زنگ آلارم</span>
                </div>
                <span
                  className={`text-[10.5px] font-semibold ${
                    notifPermission === 'granted'
                      ? isDark
                        ? 'text-emerald-400'
                        : 'text-emerald-700'
                      : notifPermission === 'denied'
                        ? isDark
                          ? 'text-rose-400'
                          : 'text-rose-600'
                        : isDark
                          ? 'text-amber-400'
                          : 'text-amber-700'
                  }`}
                >
                  {notifPermission === 'granted'
                    ? 'مجوز فعال است'
                    : notifPermission === 'denied'
                      ? 'مسدود در مرورگر'
                      : notifPermission === 'unsupported'
                        ? 'پشتیبانی نمی‌شود'
                        : 'نیاز به مجوز'}
                </span>
              </div>

              <div className="flex items-center gap-4 text-[11.5px]">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={channels.browserEnabled}
                    onChange={(e) => onUpdateChannels({ ...channels, browserEnabled: e.target.checked })}
                    className="accent-emerald-500"
                  />
                  <span>پیش‌فرض مرورگر</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={channels.soundEnabled}
                    onChange={(e) => onUpdateChannels({ ...channels, soundEnabled: e.target.checked })}
                    className="accent-emerald-500"
                  />
                  <span>زنگ صوتی آلارم</span>
                </label>
              </div>

              <div className="flex items-center gap-2 pt-0.5">
                {notifPermission !== 'granted' && notifPermission !== 'unsupported' && (
                  <button
                    type="button"
                    onClick={() => void handleRequestBrowserPermission()}
                    className={`px-2.5 py-1.5 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer ${
                      isDark
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                        : 'border-emerald-500 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    }`}
                  >
                    فعال‌سازی مجوز مرورگر
                  </button>
                )}
                <button
                  type="button"
                  onClick={onTestBrowserAlert}
                  className={`px-2.5 py-1.5 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                    isDark
                      ? 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  تست صدا و اعلان مرورگر
                </button>
              </div>
            </div>

            {/* Telegram Section */}
            <div className={`rounded-lg border p-2.5 space-y-2 ${subtleCardClass}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Send className={`w-4 h-4 ${isDark ? 'text-sky-400' : 'text-sky-600'}`} />
                  <span className="text-[12px] font-bold">تلگرام (فعال حتی با مرورگر بسته)</span>
                </div>
                <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={channels.telegramEnabled}
                    onChange={(e) => onUpdateChannels({ ...channels, telegramEnabled: e.target.checked })}
                    className="accent-sky-500"
                  />
                  <span>فعال پیش‌فرض</span>
                </label>
              </div>

              <div className="space-y-1.5">
                <div className="space-y-1">
                  <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                    توکن ربات تلگرام (Bot Token)
                  </label>
                  <div className="relative">
                    <input
                      type={showBotToken ? 'text' : 'password'}
                      dir="ltr"
                      value={channels.telegramBotToken}
                      onChange={(e) => onUpdateChannels({ ...channels, telegramBotToken: e.target.value })}
                      placeholder={
                        serverTelegramConfigured
                          ? 'اختیاری (ربات پیش‌فرض سرور فعال است)'
                          : '123456789:AAHxxxxxxxxxxxxxxxxxxxxxxxx'
                      }
                      className={`w-full pl-8 pr-2.5 py-1.5 rounded-lg border text-[11.5px] font-mono-num outline-none ${inputBaseClass}`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowBotToken((v) => !v)}
                      aria-label="نمایش یا مخفی کردن توکن"
                      className={`absolute left-2 top-1/2 -translate-y-1/2 p-0.5 cursor-pointer ${
                        isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      {showBotToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                    شناسه چت یا کانال (Chat ID)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={channels.telegramChatId}
                    onChange={(e) => onUpdateChannels({ ...channels, telegramChatId: e.target.value })}
                    placeholder="123456789 یا -1001234567890 یا @channel_id"
                    className={`w-full px-2.5 py-1.5 rounded-lg border text-[11.5px] font-mono-num outline-none ${inputBaseClass}`}
                  />
                </div>

                <p className={`text-[10px] leading-relaxed ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
                  ساخت ربات با @BotFather و دریافت آیدی عددی از @userinfobot (توکن شما روی سرور به‌صورت رمزنگاری‌شده ذخیره می‌شود).
                </p>
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={testingTelegram}
                  onClick={() => void handleTestTelegram()}
                  className={`px-3 py-1.5 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                    isDark
                      ? 'border-sky-500/50 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
                      : 'border-sky-500 bg-sky-50 text-sky-700 hover:bg-sky-100'
                  }`}
                >
                  {testingTelegram ? 'در حال ارسال...' : 'ارسال پیام تست تلگرام'}
                </button>
              </div>

              {telegramTestFeedback && (
                <p
                  className={`text-[11px] font-medium ${
                    telegramTestFeedback.ok
                      ? isDark
                        ? 'text-emerald-400'
                        : 'text-emerald-700'
                      : isDark
                        ? 'text-rose-400'
                        : 'text-rose-600'
                  }`}
                >
                  {telegramTestFeedback.text}
                </p>
              )}
            </div>

            {/* Webhook Section */}
            <div className={`rounded-lg border p-2.5 space-y-2 ${subtleCardClass}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Webhook className={`w-4 h-4 ${isDark ? 'text-violet-400' : 'text-violet-600'}`} />
                  <span className="text-[12px] font-bold">وبهوک (فعال حتی با مرورگر بسته)</span>
                </div>
                <label className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={channels.webhookEnabled}
                    onChange={(e) => onUpdateChannels({ ...channels, webhookEnabled: e.target.checked })}
                    className="accent-violet-500"
                  />
                  <span>فعال پیش‌فرض</span>
                </label>
              </div>

              <div className="space-y-1.5">
                <div className="space-y-1">
                  <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                    آدرس Webhook URL
                  </label>
                  <input
                    type="url"
                    dir="ltr"
                    value={channels.webhookUrl}
                    onChange={(e) => onUpdateChannels({ ...channels, webhookUrl: e.target.value })}
                    placeholder="https://discord.com/api/webhooks/... یا آدرس ربات شما"
                    className={`w-full px-2.5 py-1.5 rounded-lg border text-[11.5px] font-mono-num outline-none ${inputBaseClass}`}
                  />
                </div>

                <div className="space-y-1">
                  <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                    کلید امضای HMAC (اختیاری — هدر X-ETHLab-Signature)
                  </label>
                  <div className="relative">
                    <input
                      type={showWebhookSecret ? 'text' : 'password'}
                      dir="ltr"
                      value={channels.webhookSecret}
                      onChange={(e) => onUpdateChannels({ ...channels, webhookSecret: e.target.value })}
                      placeholder="اختیاری برای تایید اعتبار درخواست"
                      className={`w-full pl-8 pr-2.5 py-1.5 rounded-lg border text-[11.5px] font-mono-num outline-none ${inputBaseClass}`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowWebhookSecret((v) => !v)}
                      aria-label="نمایش یا مخفی کردن کلید امضا"
                      className={`absolute left-2 top-1/2 -translate-y-1/2 p-0.5 cursor-pointer ${
                        isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      {showWebhookSecret ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <p className={`text-[10px] leading-relaxed ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
                  سازگار با Discord، Slack، n8n، Make و سرورهای ترید خودکار (ارسال JSON با kind، signalSummary، pair و triggeredPrice).
                </p>
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <button
                  type="button"
                  disabled={testingWebhook}
                  onClick={() => void handleTestWebhook()}
                  className={`px-3 py-1.5 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                    isDark
                      ? 'border-violet-500/50 bg-violet-500/15 text-violet-300 hover:bg-violet-500/25'
                      : 'border-violet-500 bg-violet-50 text-violet-700 hover:bg-violet-100'
                  }`}
                >
                  {testingWebhook ? 'در حال ارسال...' : 'ارسال تست وبهوک'}
                </button>
              </div>

              {webhookTestFeedback && (
                <p
                  className={`text-[11px] font-medium ${
                    webhookTestFeedback.ok
                      ? isDark
                        ? 'text-emerald-400'
                        : 'text-emerald-700'
                      : isDark
                        ? 'text-rose-400'
                        : 'text-rose-600'
                  }`}
                >
                  {webhookTestFeedback.text}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
