import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Bell,
  BellRing,
  Check,
  Clock,
  Code2,
  Droplets,
  Eye,
  EyeOff,
  Globe,
  GripHorizontal,
  Layers,
  Lock,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Save,
  Send,
  Server,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TrendingUp,
  Volume2,
  Webhook,
  X,
  Zap,
} from 'lucide-react';
import type {
  BacktestResult,
  BacktestSettings,
  MarketPair,
  StrategyPreset,
  Timeframe,
  TrailingStopType,
} from '../types/market';
import type { SavedPineScript } from '../lib/userStorage';
import type { PineCatalogScript } from '../types/access';
import { STRATEGY_PRESETS } from '../lib/presets';
import { EntryCandleFilterControl } from './EntryCandleFilterControl';
import { EntryFiltersSuite } from './EntryFiltersSuite';
import {
  formatEntryCandleRuleFa,
  getActiveEntryCandleRules,
  normalizeEntryCandleFilterLogic,
} from '../lib/entryCandleFilter';
import { formatEntryFiltersSummaryFa } from '../lib/entryFilters';
import {
  extractPineParameters,
  updatePineParameterInCode,
  type DetectedPineParam,
  type PineParamValue,
} from '../lib/pineParams';
import {
  EXCHANGE_WEBHOOK_PRESETS,
  getExchangeWebhookPreset,
  isDeprecatedExchangeDefaultUrl,
  renderExchangeWebhookPayload,
  type ExchangeOrderType,
  type ExchangeWebhookConfig,
  type ExchangeWebhookPresetId,
} from '../lib/exchangeWebhooks';
import { ExchangeOrderTypesSection } from './ExchangeOrderTypesSection';
import { CompoundPctInput } from './CompoundPctInput';
import {
  dispatchRemoteAlertChannels,
  requestBrowserNotificationPermission,
  syncTestFireServerAlert,
  type AlertChannelsConfig,
  type AlertFrequency,
  type PriceAlert,
} from '../lib/priceAlerts';
import { getPineSignalLabelFa, type PineSignalFilter } from '../lib/alertEvaluators';
import type { CreateAlertInput } from './FloatingPriceAlertModal';
import { formatAssetPrice } from '../lib/format';
import { fetchLBankStatus } from '../lib/lbankClient';
import { LBankDirectApiPanel } from './LBankDirectApiPanel';
import { fetchMexcStatus, type MexcStatusResponse } from '../lib/mexcClient';
import { MexcDirectApiPanel } from './MexcDirectApiPanel';
import { fetchTabdealStatus, type TabdealStatusResponse } from '../lib/tabdealClient';
import { TabdealDirectApiPanel } from './TabdealDirectApiPanel';
import { fetchBingxStatus, type BingxStatusResponse } from '../lib/bingxClient';
import { BingxDirectApiPanel } from './BingxDirectApiPanel';
import { fetchHyperliquidStatus, type HyperliquidStatusResponse } from '../lib/hyperliquidClient';
import { HyperliquidDirectApiPanel } from './HyperliquidDirectApiPanel';
import { StrategyOptimizerTab } from './StrategyOptimizerTab';

const OPACITY_KEY = 'ethlab_floating_pine_settings_opacity_v1';
const ALERT_TIMEFRAMES: Timeframe[] = ['1s', '5s', '10s', '15s', '30s', '45s', '1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

type StrategyFloatTab = 'params' | 'optimizer' | 'alerts';

interface FloatingPineStrategyModalProps {
  open: boolean;
  onClose: () => void;
  isDark: boolean;
  isGuestLocked: boolean;
  activePair: MarketPair;
  activeTimeframe: Timeframe;
  currentPrice: number | null;
  // Pine strategy code & library
  script: string;
  onScriptChange: (nextCode: string) => void;
  strategyName: string;
  activePresetId: string;
  onSelectPreset: (preset: StrategyPreset) => void;
  savedScripts: SavedPineScript[];
  activeSavedScriptId: string | null;
  onSelectSavedScript: (saved: SavedPineScript) => void;
  catalogScripts?: PineCatalogScript[];
  activeCatalogScriptId?: string | null;
  onSelectCatalogScript?: (script: PineCatalogScript) => void;
  onSavePermanent: () => Promise<void> | void;
  isSavingScript: boolean;
  saveStatus: 'saved' | 'unsaved' | 'saving' | 'just_saved';
  onOpenCodeEditor: () => void;
  // Live backtest state & settings
  settings: BacktestSettings;
  onSettingsChange: (next: BacktestSettings) => void;
  result: BacktestResult | null;
  isLiveBacktestMode: boolean;
  hasPendingBacktest: boolean;
  isRangeRunning: boolean;
  liveStrategyError: string | null;
  onRunBacktest: () => void;
  // Alerts & Exchange channels
  alerts?: PriceAlert[];
  channels: AlertChannelsConfig;
  alertOwnerKey: string;
  serverTelegramConfigured: boolean;
  onUpdateChannels: (next: AlertChannelsConfig) => void;
  onAddAlert: (input: CreateAlertInput) => Promise<{ ok: boolean; error?: string }>;
  onToggleAlert?: (alertId: string) => void;
  onToggleAlertExchange?: (alertId: string, nextEnabled: boolean) => Promise<{ ok: boolean; error?: string }>;
  onResetAlertCompound?: (alertId: string) => Promise<{ ok: boolean; error?: string }>;
  onDeleteAlert?: (alertId: string) => void;
  onTestBrowserAlert: () => void;
  onOpenFullAlertChannels: () => void;
  // Server-side Strategy Optimizer access control
  walletAddress?: string | null;
  hasPremium?: boolean;
  isOptimizerVipLocked?: boolean;
  onRequireOptimizerAccess?: () => boolean;
  onRequireVipForCandles?: () => void;
  onOpenProfiles?: () => void;
  profilesCount?: number;
  tabScopeId?: string;
  tabBadgeLabel?: string;
}

function readOpacity(): number {
  try {
    const raw = window.localStorage.getItem(OPACITY_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= 0.35 && n <= 1) return n;
  } catch {
    // ignore storage errors
  }
  return 0.94;
}

function FineDecimalInput({
  value,
  min,
  max,
  step,
  onCommit,
  className,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit: (next: number) => void;
  className: string;
}) {
  const [draft, setDraft] = useState<string>(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(String(value));
    }
  }, [value, focused]);

  return (
    <input
      type="number"
      dir="ltr"
      min={min}
      max={max}
      step={step}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (raw.trim() === '') return;
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
          onCommit(Math.round(parsed * 100) / 100);
        }
      }}
      onBlur={() => {
        setFocused(false);
        const parsed = Number(draft);
        if (!Number.isFinite(parsed) || draft.trim() === '') {
          setDraft(String(value));
          return;
        }
        const clamped = Math.round(Math.min(max, Math.max(min, parsed)) * 100) / 100;
        setDraft(String(clamped));
        if (clamped !== value) {
          onCommit(clamped);
        }
      }}
      className={className}
    />
  );
}

export function FloatingPineStrategyModal({
  open,
  onClose,
  isDark,
  isGuestLocked,
  activePair,
  activeTimeframe,
  currentPrice,
  script,
  onScriptChange,
  strategyName,
  activePresetId,
  onSelectPreset,
  savedScripts,
  activeSavedScriptId,
  onSelectSavedScript,
  catalogScripts = [],
  activeCatalogScriptId = null,
  onSelectCatalogScript,
  onSavePermanent,
  isSavingScript,
  saveStatus,
  onOpenCodeEditor,
  settings,
  onSettingsChange,
  result,
  isLiveBacktestMode,
  hasPendingBacktest,
  isRangeRunning,
  liveStrategyError,
  onRunBacktest,
  alerts = [],
  channels,
  alertOwnerKey,
  serverTelegramConfigured,
  onUpdateChannels,
  onAddAlert,
  onToggleAlert,
  onToggleAlertExchange,
  onResetAlertCompound,
  onDeleteAlert,
  onTestBrowserAlert,
  onOpenFullAlertChannels,
  walletAddress = null,
  hasPremium = false,
  isOptimizerVipLocked = false,
  onRequireOptimizerAccess,
  onRequireVipForCandles,
  onOpenProfiles,
  profilesCount = 0,
  tabScopeId,
  tabBadgeLabel,
}: FloatingPineStrategyModalProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [tab, setTab] = useState<StrategyFloatTab>('params');
  const [bgOpacity, setBgOpacity] = useState<number>(() => readOpacity());
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  // Snapshot captured on modal open or after save for Revert / Temporary Save UX
  const [baselineScript, setBaselineScript] = useState<string>(script);
  const [tempSavedNotice, setTempSavedNotice] = useState<string | null>(null);
  const [permSavedNotice, setPermSavedNotice] = useState<string | null>(null);

  // Alert tab state
  const [alertTf, setAlertTf] = useState<Timeframe>(activeTimeframe);
  const [pineSignal, setPineSignal] = useState<PineSignalFilter>('buy_or_sell');
  const [confirmOnClose, setConfirmOnClose] = useState<boolean>(true);
  const [frequency, setFrequency] = useState<AlertFrequency>('every_time');
  const [useBrowser, setUseBrowser] = useState<boolean>(channels.browserEnabled);
  const [useSound, setUseSound] = useState<boolean>(channels.soundEnabled);
  const [useTelegram, setUseTelegram] = useState<boolean>(channels.telegramEnabled);
  const [useWebhook, setUseWebhook] = useState<boolean>(channels.webhookEnabled);
  const [useExchange, setUseExchange] = useState<boolean>(channels.exchangeWebhook.enabled);
  const [alertMessage, setAlertMessage] = useState<string>('');
  const [submittingAlert, setSubmittingAlert] = useState<boolean>(false);
  const [alertFeedback, setAlertFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Quick exchange & test state
  const [showExToken, setShowExToken] = useState<boolean>(false);
  const [testingMode, setTestingMode] = useState<'telegram' | 'buy' | 'sell' | null>(null);
  const [executeRealTestOrder, setExecuteRealTestOrder] = useState<boolean>(false);
  const [testFeedback, setTestFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const dragRef = useRef<{
    startMouseX: number;
    startMouseY: number;
    startX: number;
    startY: number;
  } | null>(null);

  const userTouchedExchangeRef = useRef(false);

  // Position cleanly near left/center-left so right price axis stays open
  useEffect(() => {
    if (!open) return;
    userTouchedExchangeRef.current = false;
    setBaselineScript(script);
    setTempSavedNotice(null);
    setPermSavedNotice(null);
    setAlertFeedback(null);
    setTestFeedback(null);
    setAlertTf(ALERT_TIMEFRAMES.includes(activeTimeframe) ? activeTimeframe : '15m');
    setUseBrowser(channels.browserEnabled);
    setUseSound(channels.soundEnabled);
    setUseTelegram(channels.telegramEnabled);
    setUseWebhook(channels.webhookEnabled);
    setUseExchange(channels.exchangeWebhook.enabled);

    setPos((prev) => {
      if (prev) return prev;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const panelW = Math.min(500, Math.max(340, vw - 24));
      return {
        x: Math.max(16, Math.round((vw - panelW) / 2) - 40),
        y: 72,
      };
    });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    try {
      window.localStorage.setItem(OPACITY_KEY, String(bgOpacity));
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
      const panelW = panelRef.current?.offsetWidth ?? 500;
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

  const detectedParams = useMemo(() => extractPineParameters(script), [script]);
  const inputAndVarParams = useMemo(
    () => detectedParams.filter((p) => p.source === 'input' || p.source === 'variable'),
    [detectedParams]
  );
  const indicatorLiteralParams = useMemo(
    () => detectedParams.filter((p) => p.source === 'indicator'),
    [detectedParams]
  );

  const [lbankConfigured, setLbankConfigured] = useState(false);
  const [mexcConfigured, setMexcConfigured] = useState(false);
  const [mexcStatus, setMexcStatus] = useState<MexcStatusResponse | null>(null);
  const [tabdealConfigured, setTabdealConfigured] = useState(false);
  const [tabdealStatus, setTabdealStatus] = useState<TabdealStatusResponse | null>(null);
  const [bingxConfigured, setBingxConfigured] = useState(false);
  const [bingxStatus, setBingxStatus] = useState<BingxStatusResponse | null>(null);
  const [hyperliquidConfigured, setHyperliquidConfigured] = useState(false);
  const [hyperliquidStatus, setHyperliquidStatus] = useState<HyperliquidStatusResponse | null>(null);
  const [testingStoredAlertId, setTestingStoredAlertId] = useState<string | null>(null);
  const [storedAlertFeedback, setStoredAlertFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const strategyAlerts = useMemo(
    () => alerts.filter((a) => a.kind === 'pine'),
    [alerts]
  );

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
        setMexcStatus(mexcSt ?? null);
        setLbankConfigured(hasLbank);
        setTabdealConfigured(hasTabdeal);
        setTabdealStatus(tabdealSt ?? null);
        setBingxConfigured(hasBingx);
        setBingxStatus(bingxSt ?? null);
        setHyperliquidConfigured(hasHl);
        setHyperliquidStatus(hlSt ?? null);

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

  const selectedExchangePreset = useMemo(
    () => getExchangeWebhookPreset(channels.exchangeWebhook.presetId),
    [channels.exchangeWebhook.presetId]
  );

  const telegramReady = Boolean(
    channels.telegramChatId.trim() && (channels.telegramBotToken.trim() || serverTelegramConfigured)
  );
  const webhookReady = Boolean(channels.webhookUrl.trim());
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
  const hasUnsavedDraftChanges = script !== baselineScript;

  const samplePrice = currentPrice && currentPrice > 0 ? currentPrice : 2500;

  if (!open) return null;

  const leftPx = pos?.x ?? 24;
  const topPx = pos?.y ?? 72;
  const opacityPct = Math.round(bgOpacity * 100);

  const surfaceBg = isDark
    ? `rgba(11, 15, 25, ${bgOpacity})`
    : `rgba(255, 255, 255, ${Math.min(0.99, bgOpacity + 0.04)})`;

  const inputBaseClass = isDark
    ? 'bg-slate-950/85 border-slate-700/80 text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/80'
    : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-emerald-500';

  const subtleCardClass = isDark
    ? 'bg-slate-900/65 border-slate-800/90'
    : 'bg-slate-50/90 border-slate-200';

  const handleParamChange = (param: DetectedPineParam, nextVal: PineParamValue) => {
    const nextCode = updatePineParameterInCode(script, param, nextVal);
    if (nextCode !== script) {
      onScriptChange(nextCode);
      setTempSavedNotice(null);
      setPermSavedNotice(null);
    }
  };

  const handleRevertToBaseline = () => {
    onScriptChange(baselineScript);
    setTempSavedNotice('تغییرات به حالت اولیه بازگردانده شد.');
    setPermSavedNotice(null);
  };

  const handleTemporarySave = () => {
    setBaselineScript(script);
    if (hasPendingBacktest) {
      onRunBacktest();
    }
    setPermSavedNotice(null);
    setTempSavedNotice('ذخیره موقت انجام شد — پارامترهای جدید روی چارت و بکتست فعال ماندند.');
  };

  const handlePermanentSave = async () => {
    setTempSavedNotice(null);
    setBaselineScript(script);
    if (hasPendingBacktest) {
      onRunBacktest();
    }
    await onSavePermanent();
    setPermSavedNotice('استراتژی با پارامترهای جدید به‌صورت دائمی ذخیره شد.');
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
    setTestFeedback(null);
  };

  const handleRegisterStrategyAlert = async () => {
    setAlertFeedback(null);

    if (!useBrowser && !useSound && !useTelegram && !useWebhook && !useExchange) {
      setAlertFeedback({ ok: false, text: 'حداقل یک کانال ارسال هشدار را انتخاب کنید.' });
      return;
    }
    if (useTelegram && !telegramReady) {
      setAlertFeedback({ ok: false, text: 'برای تلگرام، ابتدا Chat ID و توکن را در تنظیمات کانال‌ها وارد کنید.' });
      return;
    }
    if (useWebhook && !webhookReady) {
      setAlertFeedback({ ok: false, text: 'برای وبهوک عمومی، ابتدا آدرس URL را در تنظیمات کانال‌ها وارد کنید.' });
      return;
    }
    if (useExchange) {
      if (!exchangeReady) {
        setAlertFeedback({
          ok: false,
          text: isDirectExchange
            ? `ابتدا API Key و API Secret صرافی ${directExchangeName} را در بخش پایین روی سرور ذخیره کنید.`
            : `ابتدا آدرس Webhook API صرافی ${selectedExchangePreset.shortName} را وارد کنید.`,
        });
        return;
      }
      if (!isDirectExchange) {
        const dryRun = renderExchangeWebhookPayload(
          channels.exchangeWebhook.presetId,
          channels.exchangeWebhook.customTemplate,
          {
            action: 'buy',
            pairLabel: activePair.displayPair,
            symbol: activePair.symbol,
            symbolOverride: channels.exchangeWebhook.symbolOverride,
            price: samplePrice,
            timeframe: alertTf,
            strategyName,
            signalToken: channels.exchangeWebhook.signalToken || 'tok',
            botId: channels.exchangeWebhook.botId,
            orderSize: channels.exchangeWebhook.orderSize,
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
          }
        );
        if (!dryRun.ok) {
          setAlertFeedback({ ok: false, text: dryRun.error });
          return;
        }
      }
    }

    if (useBrowser && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      await requestBrowserNotificationPermission();
    }

    const finalMsg =
      alertMessage.trim() || `${strategyName} (${alertTf}) — ${getPineSignalLabelFa(pineSignal)}`;

    const isCompoundOn = Boolean(channels.exchangeWebhook.compoundEnabled);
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

    setSubmittingAlert(true);
    const res = await onAddAlert({
      kind: 'pine',
      timeframe: alertTf,
      targetPrice: samplePrice,
      condition: 'crossing',
      pineSignal,
      pineScript: script.trim(),
      pineName: strategyName,
      pineAllowShort: settings.allowShort,
      pineBacktestSettings: { ...settings },
      confirmOnClose,
      frequency,
      message: finalMsg,
      serverEnabled: true,
      channels: {
        browser: useBrowser,
        sound: useSound,
        telegram: useTelegram,
        webhook: useWebhook,
        exchange: useExchange,
      },
      compoundEnabled: isCompoundOn,
      compoundInitialSize: isCompoundOn ? parsedCompoundStart : undefined,
      compoundReinvestPct: isCompoundOn ? channels.exchangeWebhook.compoundReinvestPct ?? 100 : undefined,
    });
    setSubmittingAlert(false);

    if (!res.ok) {
      setAlertFeedback({ ok: false, text: res.error || 'ثبت آلارم استراتژی ناموفق بود.' });
      return;
    }

    const compoundNote = isCompoundOn ? ` · سود مرکب از $${parsedCompoundStart}` : '';
    setAlertFeedback({
      ok: true,
      text: useExchange
        ? `آلارم ۲۴/۷ استراتژی «${strategyName}» (${alertTf}) + ارسال خودکار سفارش به ${selectedExchangePreset.shortName}${compoundNote} فعال شد.`
        : `آلارم ۲۴/۷ استراتژی «${strategyName}» (${alertTf})${compoundNote} فعال شد (بدون ارسال به صرافی — برای باز کردن خودکار پوزیشن تیک «ارسال خودکار به صرافی» را بزنید).`,
    });
    setAlertMessage('');
  };

  const handleTestRemote = async (mode: 'telegram' | 'buy' | 'sell') => {
    setTestFeedback(null);

    if (mode === 'telegram' && !telegramReady) {
      setTestFeedback({ ok: false, text: 'ابتدا Chat ID و توکن ربات تلگرام را در تنظیمات کانال‌ها وارد کنید.' });
      return;
    }
    if ((mode === 'buy' || mode === 'sell') && !exchangeReady) {
      setTestFeedback({
        ok: false,
        text: isDirectExchange
          ? `ابتدا API Key و API Secret صرافی ${directExchangeName} را روی سرور ذخیره کنید.`
          : `ابتدا آدرس Webhook API صرافی ${selectedExchangePreset.shortName} را وارد کنید.`,
      });
      return;
    }

    setTestingMode(mode);
    const action: 'buy' | 'sell' = mode === 'sell' ? 'sell' : 'buy';
    const activeOrderType: ExchangeOrderType =
      action === 'sell' ? channels.exchangeWebhook.sellOrderType : channels.exchangeWebhook.buyOrderType;

    const res = await dispatchRemoteAlertChannels({
      ownerKey: alertOwnerKey,
      isTest: !(mode !== 'telegram' && isDirectExchange && executeRealTestOrder),
      kind: 'pine',
      signalAction: action,
      pairLabel: activePair.displayPair,
      symbol: activePair.symbol,
      pairId: activePair.id,
      marketType: activePair.marketType,
      chainId: activePair.chainId,
      pairAddress: activePair.pairAddress,
      timeframe: alertTf,
      condition: action === 'buy' ? 'crossing_up' : 'crossing_down',
      targetPrice: samplePrice,
      triggeredPrice: samplePrice,
      strategyName,
      signalSummary:
        mode === 'telegram'
          ? `تست آلارم استراتژی ${strategyName} (${alertTf})`
          : `تست سیگنال ${action.toUpperCase()} (${activeOrderType.toUpperCase()}) از ${strategyName}`,
      message: `تست سیگنال ${action.toUpperCase()} استراتژی ${strategyName} روی ${activePair.displayPair}`,
      channels,
      sendTelegram: mode === 'telegram',
      sendWebhook: false,
      sendExchange: mode === 'buy' || mode === 'sell',
    });
    setTestingMode(null);

    if (res.error) {
      setTestFeedback({ ok: false, text: res.error });
    } else if (mode === 'telegram') {
      setTestFeedback(
        res.telegram?.ok
          ? { ok: true, text: 'پیام تست استراتژی با موفقیت به تلگرام ارسال شد.' }
          : { ok: false, text: res.telegram?.error || 'ارسال تست تلگرام ناموفق بود.' }
      );
    } else {
      const typeFa = activeOrderType === 'limit' ? 'لیمیت' : 'مارکت';
      setTestFeedback(
        res.exchange?.ok
          ? {
              ok: true,
              text:
                res.exchange.summaryFa ||
                `سیگنال تست ${action.toUpperCase()} (${typeFa}) با موفقیت به ${selectedExchangePreset.shortName} ارسال شد (HTTP ${res.exchange.status ?? 200}).`,
            }
          : {
              ok: false,
              text:
                res.exchange?.error ||
                `ارسال تست ${action.toUpperCase()} به ${selectedExchangePreset.shortName} ناموفق بود.`,
            }
      );
    }
  };

  const renderParamRow = (param: DetectedPineParam) => {
    if (param.kind === 'bool') {
      return (
        <label
          key={param.id}
          className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border cursor-pointer ${subtleCardClass}`}
        >
          <div className="min-w-0">
            <div className="text-[12px] font-semibold truncate">{param.label}</div>
            <div className={`text-[10px] ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
              خط {param.lineNumber} · {param.varName}
            </div>
          </div>
          <input
            type="checkbox"
            checked={Boolean(param.value)}
            onChange={(e) => handleParamChange(param, e.target.checked)}
            className="w-4 h-4 accent-emerald-500 cursor-pointer shrink-0"
          />
        </label>
      );
    }

    if (
      (param.kind === 'source' || param.kind === 'string' || param.kind === 'int' || param.kind === 'float') &&
      Array.isArray(param.options) &&
      param.options.length > 0
    ) {
      const currentStr = String(param.value);
      return (
        <div
          key={param.id}
          className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border ${subtleCardClass}`}
        >
          <div className="min-w-0 flex-1">
            <div className="text-[11.5px] font-bold truncate">{param.label}</div>
            <div className={`text-[9.5px] ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
              خط {param.lineNumber} · {param.varName}
            </div>
          </div>
          <select
            dir="ltr"
            value={currentStr}
            onChange={(e) => {
              const raw = e.target.value;
              if (param.kind === 'int' || param.kind === 'float') {
                const parsed = Number(raw);
                if (Number.isFinite(parsed)) {
                  handleParamChange(param, param.kind === 'int' ? Math.round(parsed) : parsed);
                }
              } else {
                handleParamChange(param, raw);
              }
            }}
            className={`min-w-[108px] max-w-[160px] px-2 py-1 rounded border text-[11.5px] font-mono-num font-semibold outline-none cursor-pointer shrink-0 ${inputBaseClass}`}
          >
            {param.options.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>
      );
    }

    if (param.kind === 'string') {
      return (
        <div
          key={param.id}
          className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border ${subtleCardClass}`}
        >
          <div className="min-w-0 flex-1">
            <div className="text-[11.5px] font-bold truncate">{param.label}</div>
            <div className={`text-[9.5px] ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
              خط {param.lineNumber} · {param.varName}
            </div>
          </div>
          <input
            type="text"
            dir="ltr"
            value={String(param.value ?? '')}
            onChange={(e) => handleParamChange(param, e.target.value)}
            className={`w-32 px-2 py-1 rounded border text-[11.5px] font-mono-num outline-none shrink-0 ${inputBaseClass}`}
          />
        </div>
      );
    }

    if (param.kind === 'color') {
      const PINE_COLOR_HEX: Record<string, string> = {
        'color.red': '#ef4444',
        'color.green': '#22c55e',
        'color.blue': '#3b82f6',
        'color.yellow': '#eab308',
        'color.orange': '#f97316',
        'color.purple': '#a855f7',
        'color.aqua': '#06b6d4',
        'color.teal': '#14b8a6',
        'color.lime': '#84cc16',
        'color.fuchsia': '#d946ef',
        'color.white': '#ffffff',
        'color.black': '#000000',
        'color.gray': '#94a3b8',
        'color.silver': '#cbd5e1',
        'color.maroon': '#991b1b',
        'color.navy': '#1e3a8a',
        'color.olive': '#65a30d',
      };
      const rawColor = String(param.value ?? '#22c55e').trim();
      const swatchHex = /^#[0-9a-fA-F]{6}/.test(rawColor)
        ? rawColor.slice(0, 7)
        : PINE_COLOR_HEX[rawColor] ?? '#22c55e';
      return (
        <div
          key={param.id}
          className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border ${subtleCardClass}`}
        >
          <div className="min-w-0 flex-1">
            <div className="text-[11.5px] font-bold truncate">{param.label}</div>
            <div className={`text-[9.5px] ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
              خط {param.lineNumber} · {param.varName}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0" dir="ltr">
            <input
              type="color"
              value={swatchHex}
              onChange={(e) => handleParamChange(param, e.target.value)}
              className="w-7 h-7 rounded border border-slate-600/60 bg-transparent cursor-pointer p-0.5"
            />
            <span className="text-[10.5px] font-mono-num text-slate-400">{rawColor}</span>
          </div>
        </div>
      );
    }

    const numVal = Number(param.value);
    const dec = param.kind === 'float' ? 2 : 0;

    const applyStep = (delta: number) => {
      const next = Number((numVal + delta).toFixed(4));
      if (param.kind === 'int' && next < 1 && param.min >= 1) return;
      handleParamChange(param, param.kind === 'int' ? Math.round(next) : next);
    };

    return (
      <div key={param.id} className={`rounded-lg border px-2.5 py-2 space-y-1.5 ${subtleCardClass}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="text-[11.5px] font-bold truncate block">{param.label}</span>
            <span className={`text-[9.5px] ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
              خط {param.lineNumber} · {param.source === 'indicator' ? 'اینتروال اندیکاتور' : param.varName}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0" dir="ltr">
            <button
              type="button"
              onClick={() => applyStep(-param.step)}
              aria-label={`کاهش ${param.label}`}
              className={`w-6 h-6 rounded border flex items-center justify-center transition-colors cursor-pointer ${
                isDark
                  ? 'border-slate-700 bg-slate-950/80 text-slate-300 hover:bg-slate-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Minus className="w-3 h-3" />
            </button>
            <input
              type="number"
              dir="ltr"
              step={param.step}
              value={Number.isFinite(numVal) ? numVal : 0}
              onChange={(e) => {
                const parsed = Number(e.target.value);
                if (!Number.isFinite(parsed)) return;
                handleParamChange(param, param.kind === 'int' ? Math.round(parsed) : parsed);
              }}
              className={`w-16 px-1.5 py-1 rounded border text-center text-[12px] font-mono-num tabular-nums font-bold outline-none ${inputBaseClass}`}
            />
            <button
              type="button"
              onClick={() => applyStep(param.step)}
              aria-label={`افزایش ${param.label}`}
              className={`w-6 h-6 rounded border flex items-center justify-center transition-colors cursor-pointer ${
                isDark
                  ? 'border-slate-700 bg-slate-950/80 text-slate-300 hover:bg-slate-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2" dir="ltr">
          <span className={`text-[9.5px] font-mono-num tabular-nums w-7 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {param.min}
          </span>
          <input
            type="range"
            min={param.min}
            max={param.max}
            step={param.step}
            value={Math.min(param.max, Math.max(param.min, numVal))}
            onChange={(e) => {
              const parsed = Number(e.target.value);
              if (!Number.isFinite(parsed)) return;
              handleParamChange(param, param.kind === 'int' ? Math.round(parsed) : parsed);
            }}
            className="flex-1 h-1.5 accent-emerald-500 cursor-pointer"
          />
          <span
            className={`text-[9.5px] font-mono-num tabular-nums w-9 text-right ${
              isDark ? 'text-slate-500' : 'text-slate-400'
            }`}
          >
            {dec > 0 ? param.max.toFixed(1) : param.max}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div
      ref={panelRef}
      dir="rtl"
      style={{
        left: `${leftPx}px`,
        top: `${topPx}px`,
        width: 'min(504px, calc(100vw - 24px))',
        maxHeight: 'min(87vh, 720px)',
        backgroundColor: surfaceBg,
      }}
      className={`fixed z-50 flex flex-col rounded-xl border backdrop-blur-md shadow-2xl overflow-hidden select-none transition-colors ${
        isDark ? 'border-slate-700/80 text-slate-100' : 'border-slate-300 text-slate-900'
      }`}
    >
      {/* Draggable Header */}
      <div
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button, input, select')) return;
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
          <SlidersHorizontal className={`w-4 h-4 shrink-0 ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`} />
          <span className="text-[12.5px] font-bold truncate">تنظیمات استراتژی پاین</span>
          <span className={`text-[11px] truncate ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            · {strategyName}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onOpenProfiles && (
            <button
              type="button"
              onClick={onOpenProfiles}
              title="مدیریت پروفایل‌های استراتژی و چارت"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[10.5px] font-bold transition-colors cursor-pointer ${
                isDark
                  ? 'border-blue-500/40 bg-blue-500/12 text-blue-300 hover:bg-blue-500/20'
                  : 'border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100'
              }`}
            >
              <Layers className="w-3 h-3" />
              <span>پروفایل‌ها{profilesCount > 0 ? ` (${profilesCount})` : ''}</span>
            </button>
          )}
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
              className="w-12 accent-emerald-500 cursor-pointer"
            />
          </label>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن پنجره تنظیمات استراتژی"
            className={`p-1 rounded-md transition-colors cursor-pointer ${
              isDark
                ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                : 'text-slate-500 hover:bg-slate-200 hover:text-slate-900'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Live Backtest KPI Strip (Updates immediately while sliding intervals) */}
      <div
        className={`px-3 py-2 border-b shrink-0 ${
          isDark ? 'border-slate-800/90 bg-slate-950/60' : 'border-slate-200 bg-slate-50/90'
        }`}
      >
        {liveStrategyError ? (
          <div className="flex items-center gap-1.5 text-[11px] text-rose-400 font-medium">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{liveStrategyError}</span>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div className="grid grid-cols-4 gap-2 flex-1 min-w-0">
              <div className="min-w-0">
                <div className={`text-[9.5px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>سود خالص</div>
                <div
                  dir="ltr"
                  className={`text-[12px] font-mono-num tabular-nums font-bold truncate ${
                    (result?.metrics.netProfitPct ?? 0) >= 0
                      ? isDark
                        ? 'text-emerald-400'
                        : 'text-emerald-600'
                      : isDark
                        ? 'text-rose-400'
                        : 'text-rose-600'
                  }`}
                >
                  {result
                    ? `${result.metrics.netProfitPct >= 0 ? '+' : ''}${result.metrics.netProfitPct.toFixed(2)}%`
                    : '—'}
                </div>
              </div>

              <div className="min-w-0">
                <div className={`text-[9.5px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>نرخ برد</div>
                <div dir="ltr" className="text-[12px] font-mono-num tabular-nums font-bold truncate">
                  {result ? `${result.metrics.winRate.toFixed(1)}%` : '—'}
                </div>
              </div>

              <div className="min-w-0">
                <div className={`text-[9.5px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>معاملات</div>
                <div dir="ltr" className="text-[12px] font-mono-num tabular-nums font-bold truncate">
                  {result ? result.metrics.totalTrades : '—'}
                </div>
              </div>

              <div className="min-w-0">
                <div className={`text-[9.5px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>افت / PF</div>
                <div dir="ltr" className="text-[11.5px] font-mono-num tabular-nums font-semibold truncate">
                  {result
                    ? `${result.metrics.maxDrawdownPct.toFixed(1)}% / ${
                        Number.isFinite(result.metrics.profitFactor)
                          ? result.metrics.profitFactor.toFixed(2)
                          : '∞'
                      }`
                    : '—'}
                </div>
              </div>
            </div>

            {(!isLiveBacktestMode || hasPendingBacktest) && (
              <button
                type="button"
                disabled={isRangeRunning}
                onClick={onRunBacktest}
                className={`px-2.5 py-1.5 rounded-md text-[10.5px] font-bold flex items-center gap-1 shrink-0 cursor-pointer transition-colors disabled:opacity-50 ${
                  isDark
                    ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
              >
                <Play className="w-3 h-3" />
                {isRangeRunning ? 'اجرا...' : 'بکتست'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Tabs */}
      <div
        className={`grid grid-cols-3 border-b shrink-0 text-[11px] font-semibold ${
          isDark ? 'border-slate-800/90 bg-slate-950/35' : 'border-slate-200 bg-slate-50/80'
        }`}
      >
        <button
          type="button"
          onClick={() => setTab('params')}
          className={`py-2 px-1.5 flex items-center justify-center gap-1 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'params'
              ? isDark
                ? 'border-emerald-400 text-emerald-300 bg-emerald-500/5'
                : 'border-emerald-600 text-emerald-700 bg-emerald-50/70'
              : isDark
                ? 'border-transparent text-slate-400 hover:text-slate-200'
                : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
          <span>تنظیمات ({detectedParams.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setTab('optimizer')}
          className={`py-2 px-1.5 flex items-center justify-center gap-1 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'optimizer'
              ? isDark
                ? 'border-blue-400 text-blue-300 bg-blue-500/10'
                : 'border-blue-600 text-blue-700 bg-blue-50/80'
              : isDark
                ? 'border-transparent text-slate-400 hover:text-slate-200'
                : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span>بهینه‌ساز خودکار</span>
          {isOptimizerVipLocked && <Lock className="w-3 h-3 text-amber-500 shrink-0" />}
        </button>

        <button
          type="button"
          onClick={() => setTab('alerts')}
          className={`py-2 px-1.5 flex items-center justify-center gap-1 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'alerts'
              ? isDark
                ? 'border-amber-400 text-amber-300 bg-amber-500/5'
                : 'border-amber-600 text-amber-700 bg-amber-50/70'
              : isDark
                ? 'border-transparent text-slate-400 hover:text-slate-200'
                : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <BellRing className="w-3.5 h-3.5 shrink-0" />
          <span>آلارم و صرافی</span>
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 select-text">
        {tab === 'params' && (
          <>
            {/* Quick Strategy Selector + Open Code Editor */}
            <div className="flex items-center gap-2">
              <select
                value={
                  activeSavedScriptId
                    ? `saved:${activeSavedScriptId}`
                    : activeCatalogScriptId
                      ? `catalog:${activeCatalogScriptId}`
                      : `preset:${activePresetId}`
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val.startsWith('saved:')) {
                    const found = savedScripts.find((s) => `saved:${s.id}` === val);
                    if (found) {
                      onSelectSavedScript(found);
                      setBaselineScript(found.code);
                    }
                  } else if (val.startsWith('catalog:')) {
                    const found = catalogScripts.find((s) => `catalog:${s.id}` === val);
                    if (found && onSelectCatalogScript) {
                      onSelectCatalogScript(found);
                      if (!found.locked && found.code.trim()) {
                        setBaselineScript(found.code);
                      }
                    }
                  } else if (val.startsWith('preset:')) {
                    const found = STRATEGY_PRESETS.find((p) => `preset:${p.id}` === val);
                    if (found) {
                      onSelectPreset(found);
                      setBaselineScript(found.code);
                    }
                  }
                }}
                className={`flex-1 px-2.5 py-1.5 rounded-lg border text-[11.5px] font-semibold outline-none ${inputBaseClass}`}
              >
                {catalogScripts.some((s) => s.accessTier === 'free') && (
                  <optgroup label="استراتژی‌ها و اسکریپت‌های منتشرشده (رایگان)">
                    {catalogScripts
                      .filter((s) => s.accessTier === 'free')
                      .map((sc) => (
                        <option key={sc.id} value={`catalog:${sc.id}`}>
                          {`[v${sc.pineVersion}] ${sc.name} (رایگان)`}
                        </option>
                      ))}
                  </optgroup>
                )}
                {catalogScripts.some((s) => s.accessTier === 'vip') && (
                  <optgroup label="استراتژی‌ها و اسکریپت‌های منتشرشده (VIP)">
                    {catalogScripts
                      .filter((s) => s.accessTier === 'vip')
                      .map((sc) => (
                        <option key={sc.id} value={`catalog:${sc.id}`}>
                          {`[v${sc.pineVersion}] ${sc.locked ? '🔒 ' : '👑 '}${sc.name} (VIP)`}
                        </option>
                      ))}
                  </optgroup>
                )}
                {savedScripts.length > 0 && (
                  <optgroup label="استراتژی‌های ذخیره‌شده شما">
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
              </select>

              <button
                type="button"
                onClick={onOpenCodeEditor}
                title="باز کردن ویرایشگر کد پاین‌اسکریپت"
                className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer transition-colors whitespace-nowrap ${
                  isDark
                    ? 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                کد پاین
              </button>
            </div>

            {/* Auto-Detected Parameters */}
            {detectedParams.length === 0 ? (
              <div className={`rounded-lg border p-5 text-center space-y-2 ${subtleCardClass}`}>
                <SlidersHorizontal className={`w-6 h-6 mx-auto ${isDark ? 'text-slate-600' : 'text-slate-400'}`} />
                <p className={`text-[12px] font-semibold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                  پارامتر عددی یا ورودی قابل تغییر در این کد پیدا نشد
                </p>
                <p className={`text-[11px] leading-relaxed ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
                  از <span dir="ltr" className="font-mono-num">input.int()</span>،{' '}
                  <span dir="ltr" className="font-mono-num">input.float()</span> یا اعداد دوره در{' '}
                  <span dir="ltr" className="font-mono-num">ta.ema / ta.rsi / ta.macd</span> استفاده کنید تا خودکار اینجا ظاهر شوند.
                </p>
                <button
                  type="button"
                  onClick={onOpenCodeEditor}
                  className={`px-3 py-1.5 rounded-md border text-[11px] font-semibold cursor-pointer ${
                    isDark
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                      : 'border-emerald-500 bg-emerald-50 text-emerald-700'
                  }`}
                >
                  باز کردن ویرایشگر کد
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {inputAndVarParams.length > 0 && (
                  <div className="space-y-2">
                    <div className={`text-[10.5px] font-bold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      ورودی‌ها و پارامترهای استراتژی (تغییر زنده روی چارت و بکتست)
                    </div>
                    <div className="space-y-2">{inputAndVarParams.map(renderParamRow)}</div>
                  </div>
                )}

                {indicatorLiteralParams.length > 0 && (
                  <div className="space-y-2">
                    <div className={`text-[10.5px] font-bold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      اینتروال‌های اندیکاتور تشخیص‌داده‌شده در کد
                    </div>
                    <div className="space-y-2">{indicatorLiteralParams.map(renderParamRow)}</div>
                  </div>
                )}
              </div>
            )}

            {/* Stop Loss, Take Profit & Multi-Type Trailing Stop (Live Chart + Live Backtest) */}
            {(() => {
              const fixedSlOn =
                settings.stopLossEnabled !== undefined
                  ? settings.stopLossEnabled
                  : settings.stopLossPct > 0;
              const tpOn =
                settings.takeProfitEnabled !== undefined
                  ? settings.takeProfitEnabled
                  : settings.takeProfitPct > 0;
              const trailOn = Boolean(settings.trailingStopEnabled);
              const trailType: TrailingStopType = settings.trailingStopType ?? 'percent';
              const showRiskOnChart = settings.showRiskLevelsOnChart === true;
              const liveRisk = result?.liveRiskLevels ?? null;

              const trailTypeOptions: { id: TrailingStopType; label: string; hint: string }[] = [
                { id: 'percent', label: 'درصدی (%)', hint: 'فاصله ثابت درصدی از سقف/کف جدید' },
                { id: 'atr', label: 'ATR (چندلیر)', hint: 'متحرک بر اساس نوسان واقعی بازار (ATR)' },
                { id: 'swing', label: 'سویینگ (Swing)', hint: 'دنبال‌کننده کف/سقف N کندل اخیر' },
                { id: 'step', label: 'پله‌ای / سربه‌سر', hint: 'قفل سود مرحله‌ای پس از رسیدن به حد فعال‌سازی' },
                { id: 'parabolic', label: 'پارابولیک (SAR)', hint: 'استاپ شتاب‌دار مطابق روند قیمت' },
              ];

              const activeTrailHint =
                trailTypeOptions.find((t) => t.id === trailType)?.hint ?? '';

              return (
                <div className={`rounded-lg border p-2.5 space-y-2.5 ${subtleCardClass}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Shield className={`w-3.5 h-3.5 ${isDark ? 'text-amber-400' : 'text-amber-600'}`} />
                      <span className={`text-[11px] font-bold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                        حد ضرر، حد سود و استاپ تریل (زنده روی چارت و بکتست)
                      </span>
                    </div>

                    <label className="flex items-center gap-1 text-[10px] font-semibold cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={showRiskOnChart}
                        onChange={(e) =>
                          onSettingsChange({ ...settings, showRiskLevelsOnChart: e.target.checked })
                        }
                        className="accent-amber-500"
                      />
                      <span className={isDark ? 'text-slate-400' : 'text-slate-600'}>نمایش روی چارت</span>
                    </label>
                  </div>

                  {/* Quick Stop Mode Selector: Fixed Only / Trailing Only / Both */}
                  <div className="grid grid-cols-3 gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        onSettingsChange({
                          ...settings,
                          stopLossEnabled: true,
                          stopLossPct: settings.stopLossPct > 0 ? settings.stopLossPct : 2.5,
                          trailingStopEnabled: false,
                        })
                      }
                      className={`py-1 px-1.5 rounded-md border text-[10.5px] font-semibold transition-colors cursor-pointer ${
                        fixedSlOn && !trailOn
                          ? isDark
                            ? 'border-rose-500/60 bg-rose-500/15 text-rose-300'
                            : 'border-rose-500 bg-rose-50 text-rose-700'
                          : isDark
                            ? 'border-slate-700/80 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                            : 'border-slate-300 bg-white text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      فقط استاپ ثابت
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onSettingsChange({
                          ...settings,
                          stopLossEnabled: false,
                          trailingStopEnabled: true,
                          trailingStopPct: settings.trailingStopPct ?? 2.0,
                        })
                      }
                      className={`py-1 px-1.5 rounded-md border text-[10.5px] font-semibold transition-colors cursor-pointer ${
                        !fixedSlOn && trailOn
                          ? isDark
                            ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                            : 'border-amber-500 bg-amber-50 text-amber-700'
                          : isDark
                            ? 'border-slate-700/80 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                            : 'border-slate-300 bg-white text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      فقط استاپ تریل
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onSettingsChange({
                          ...settings,
                          stopLossEnabled: true,
                          stopLossPct: settings.stopLossPct > 0 ? settings.stopLossPct : 3.0,
                          trailingStopEnabled: true,
                          trailingStopPct: settings.trailingStopPct ?? 2.0,
                        })
                      }
                      className={`py-1 px-1.5 rounded-md border text-[10.5px] font-semibold transition-colors cursor-pointer ${
                        fixedSlOn && trailOn
                          ? isDark
                            ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                            : 'border-emerald-500 bg-emerald-50 text-emerald-700'
                          : isDark
                            ? 'border-slate-700/80 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                            : 'border-slate-300 bg-white text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      ثابت + تریل همزمان
                    </button>
                  </div>

                  {/* Fixed Stop Loss & Take Profit */}
                  <div className="grid grid-cols-2 gap-2">
                    <div
                      className={`rounded-md border p-2 space-y-1.5 ${
                        fixedSlOn
                          ? isDark
                            ? 'border-rose-500/35 bg-rose-500/5'
                            : 'border-rose-300 bg-rose-50/50'
                          : isDark
                            ? 'border-slate-800 bg-slate-950/40 opacity-70'
                            : 'border-slate-200 bg-slate-100/60 opacity-75'
                      }`}
                    >
                      <label className="flex items-center justify-between gap-1.5 cursor-pointer">
                        <span className="flex items-center gap-1.5 text-[10.5px] font-bold">
                          <input
                            type="checkbox"
                            checked={fixedSlOn}
                            onChange={(e) =>
                              onSettingsChange({
                                ...settings,
                                stopLossEnabled: e.target.checked,
                                stopLossPct:
                                  e.target.checked && settings.stopLossPct <= 0
                                    ? 2.5
                                    : settings.stopLossPct,
                              })
                            }
                            className="accent-rose-500"
                          />
                          <span>حد ضرر ثابت (SL)</span>
                        </span>
                        <span dir="ltr" className="text-[10.5px] font-mono-num tabular-nums font-bold text-rose-400">
                          {fixedSlOn ? `${settings.stopLossPct.toFixed(1)}%` : 'خاموش'}
                        </span>
                      </label>
                      {fixedSlOn && (
                        <div className="flex items-center gap-1.5" dir="ltr">
                          <input
                            type="range"
                            min={0.2}
                            max={20}
                            step={0.1}
                            value={Math.min(20, Math.max(0.2, settings.stopLossPct || 2.5))}
                            onChange={(e) =>
                              onSettingsChange({
                                ...settings,
                                stopLossEnabled: true,
                                stopLossPct: Number(e.target.value),
                              })
                            }
                            className="flex-1 h-1.5 accent-rose-500 cursor-pointer"
                          />
                          <input
                            type="number"
                            min={0.1}
                            max={90}
                            step={0.1}
                            value={settings.stopLossPct}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v) && v >= 0 && v <= 90) {
                                onSettingsChange({
                                  ...settings,
                                  stopLossEnabled: v > 0,
                                  stopLossPct: v,
                                });
                              }
                            }}
                            className={`w-14 px-1 py-0.5 rounded border text-center text-[11px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                          />
                        </div>
                      )}
                    </div>

                    <div
                      className={`rounded-md border p-2 space-y-1.5 ${
                        tpOn
                          ? isDark
                            ? 'border-emerald-500/35 bg-emerald-500/5'
                            : 'border-emerald-300 bg-emerald-50/50'
                          : isDark
                            ? 'border-slate-800 bg-slate-950/40 opacity-70'
                            : 'border-slate-200 bg-slate-100/60 opacity-75'
                      }`}
                    >
                      <label className="flex items-center justify-between gap-1.5 cursor-pointer">
                        <span className="flex items-center gap-1.5 text-[10.5px] font-bold">
                          <input
                            type="checkbox"
                            checked={tpOn}
                            onChange={(e) =>
                              onSettingsChange({
                                ...settings,
                                takeProfitEnabled: e.target.checked,
                                takeProfitPct:
                                  e.target.checked && settings.takeProfitPct <= 0
                                    ? 5.0
                                    : settings.takeProfitPct,
                              })
                            }
                            className="accent-emerald-500"
                          />
                          <span>حد سود (TP)</span>
                        </span>
                        <span dir="ltr" className="text-[10.5px] font-mono-num tabular-nums font-bold text-emerald-400">
                          {tpOn ? `${settings.takeProfitPct.toFixed(1)}%` : 'خاموش'}
                        </span>
                      </label>
                      {tpOn && (
                        <div className="flex items-center gap-1.5" dir="ltr">
                          <input
                            type="range"
                            min={0.3}
                            max={40}
                            step={0.1}
                            value={Math.min(40, Math.max(0.3, settings.takeProfitPct || 5.0))}
                            onChange={(e) =>
                              onSettingsChange({
                                ...settings,
                                takeProfitEnabled: true,
                                takeProfitPct: Number(e.target.value),
                              })
                            }
                            className="flex-1 h-1.5 accent-emerald-500 cursor-pointer"
                          />
                          <input
                            type="number"
                            min={0.1}
                            max={500}
                            step={0.1}
                            value={settings.takeProfitPct}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v) && v >= 0 && v <= 500) {
                                onSettingsChange({
                                  ...settings,
                                  takeProfitEnabled: v > 0,
                                  takeProfitPct: v,
                                });
                              }
                            }}
                            className={`w-14 px-1 py-0.5 rounded border text-center text-[11px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Trailing Stop Toggle & Multi-Type Settings */}
                  <div
                    className={`rounded-md border p-2 space-y-2 ${
                      trailOn
                        ? isDark
                          ? 'border-amber-500/40 bg-amber-500/5'
                          : 'border-amber-300 bg-amber-50/50'
                        : isDark
                          ? 'border-slate-800 bg-slate-950/40'
                          : 'border-slate-200 bg-slate-100/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-[11px] font-bold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={trailOn}
                          onChange={(e) =>
                            onSettingsChange({
                              ...settings,
                              trailingStopEnabled: e.target.checked,
                              trailingStopType: settings.trailingStopType ?? 'percent',
                              trailingStopPct: settings.trailingStopPct ?? 2.0,
                            })
                          }
                          className="accent-amber-500"
                        />
                        <TrendingUp className="w-3.5 h-3.5 text-amber-400" />
                        <span>استاپ تریل / متحرک (Trailing Stop)</span>
                      </label>
                      <span className={`text-[10px] font-semibold ${trailOn ? 'text-amber-400' : 'text-slate-500'}`}>
                        {trailOn ? (fixedSlOn ? 'فعال + استاپ ثابت' : 'فعال') : 'غیرفعال'}
                      </span>
                    </div>

                    {trailOn && (
                      <div className="space-y-2 pt-0.5">
                        {/* Trailing Stop Type Selector */}
                        <div className="grid grid-cols-5 gap-1">
                          {trailTypeOptions.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                onSettingsChange({
                                  ...settings,
                                  trailingStopType: opt.id,
                                })
                              }
                              className={`py-1 px-1 rounded border text-[9.5px] font-bold transition-colors cursor-pointer truncate ${
                                trailType === opt.id
                                  ? isDark
                                    ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                                    : 'border-amber-500 bg-amber-100 text-amber-900'
                                  : isDark
                                    ? 'border-slate-700/80 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                                    : 'border-slate-300 bg-white text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>

                        <div className={`text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                          {activeTrailHint}
                        </div>

                        {/* Contextual Parameters per Trailing Type */}
                        {trailType === 'percent' && (
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[10px]">
                                <span className={isDark ? 'text-slate-400' : 'text-slate-600'}>فاصله تریل (%)</span>
                                <span dir="ltr" className="font-mono-num font-bold text-amber-400">
                                  {(settings.trailingStopPct ?? 2.0).toFixed(1)}%
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5" dir="ltr">
                                <input
                                  type="range"
                                  min={0.2}
                                  max={20}
                                  step={0.1}
                                  value={Math.min(20, Math.max(0.2, settings.trailingStopPct ?? 2.0))}
                                  onChange={(e) =>
                                    onSettingsChange({ ...settings, trailingStopPct: Number(e.target.value) })
                                  }
                                  className="flex-1 h-1.5 accent-amber-500 cursor-pointer"
                                />
                                <input
                                  type="number"
                                  min={0.1}
                                  max={50}
                                  step={0.1}
                                  value={settings.trailingStopPct ?? 2.0}
                                  onChange={(e) => {
                                    const v = Number(e.target.value);
                                    if (Number.isFinite(v) && v >= 0.05 && v <= 50) {
                                      onSettingsChange({ ...settings, trailingStopPct: v });
                                    }
                                  }}
                                  className={`w-14 px-1 py-0.5 rounded border text-center text-[11px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                                />
                              </div>
                            </div>

                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[10px]">
                                <span className={isDark ? 'text-slate-400' : 'text-slate-600'}>شروع از سود (%)</span>
                                <span dir="ltr" className="font-mono-num font-semibold">
                                  {(settings.trailingActivationPct ?? 0).toFixed(1)}%
                                </span>
                              </div>
                              <input
                                type="number"
                                dir="ltr"
                                min={0}
                                max={100}
                                step={0.1}
                                value={settings.trailingActivationPct ?? 0}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  if (Number.isFinite(v) && v >= 0 && v <= 100) {
                                    onSettingsChange({ ...settings, trailingActivationPct: v });
                                  }
                                }}
                                className={`w-full px-2 py-0.5 rounded border text-[11px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                              />
                            </div>
                          </div>
                        )}

                        {trailType === 'atr' && (
                          <div className="grid grid-cols-3 gap-2">
                            <div className="space-y-0.5">
                              <label className={`block text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                                دوره ATR
                              </label>
                              <input
                                type="number"
                                dir="ltr"
                                min={2}
                                max={100}
                                step={1}
                                value={settings.trailingAtrPeriod ?? 14}
                                onChange={(e) => {
                                  const v = Math.round(Number(e.target.value));
                                  if (Number.isFinite(v) && v >= 2 && v <= 100) {
                                    onSettingsChange({ ...settings, trailingAtrPeriod: v });
                                  }
                                }}
                                className={`w-full px-2 py-1 rounded border text-[11px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                              />
                            </div>
                            <div className="space-y-0.5">
                              <label className={`block text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                                ضریب ATR (×)
                              </label>
                              <input
                                type="number"
                                dir="ltr"
                                min={0.3}
                                max={15}
                                step={0.1}
                                value={settings.trailingAtrMult ?? 2.5}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  if (Number.isFinite(v) && v >= 0.2 && v <= 15) {
                                    onSettingsChange({ ...settings, trailingAtrMult: v });
                                  }
                                }}
                                className={`w-full px-2 py-1 rounded border text-[11px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                              />
                            </div>
                            <div className="space-y-0.5">
                              <label className={`block text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                                شروع از سود (%)
                              </label>
                              <input
                                type="number"
                                dir="ltr"
                                min={0}
                                max={100}
                                step={0.1}
                                value={settings.trailingActivationPct ?? 0}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  if (Number.isFinite(v) && v >= 0 && v <= 100) {
                                    onSettingsChange({ ...settings, trailingActivationPct: v });
                                  }
                                }}
                                className={`w-full px-2 py-1 rounded border text-[11px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                              />
                            </div>
                          </div>
                        )}

                        {trailType === 'swing' && (
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-0.5">
                              <label className={`block text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                                تعداد کندل سویینگ (Lookback)
                              </label>
                              <input
                                type="number"
                                dir="ltr"
                                min={2}
                                max={120}
                                step={1}
                                value={settings.trailingSwingLookback ?? 10}
                                onChange={(e) => {
                                  const v = Math.round(Number(e.target.value));
                                  if (Number.isFinite(v) && v >= 2 && v <= 120) {
                                    onSettingsChange({ ...settings, trailingSwingLookback: v });
                                  }
                                }}
                                className={`w-full px-2 py-1 rounded border text-[11px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                              />
                            </div>
                            <div className="space-y-0.5">
                              <label className={`block text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                                شروع از سود (%)
                              </label>
                              <input
                                type="number"
                                dir="ltr"
                                min={0}
                                max={100}
                                step={0.1}
                                value={settings.trailingActivationPct ?? 0}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  if (Number.isFinite(v) && v >= 0 && v <= 100) {
                                    onSettingsChange({ ...settings, trailingActivationPct: v });
                                  }
                                }}
                                className={`w-full px-2 py-1 rounded border text-[11px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                              />
                            </div>
                          </div>
                        )}

                        {trailType === 'step' && (
                          <div className="grid grid-cols-3 gap-2">
                            <div className="space-y-0.5">
                              <label className={`block text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                                فعال‌سازی (%)
                              </label>
                              <input
                                type="number"
                                dir="ltr"
                                min={0}
                                max={100}
                                step={0.1}
                                value={settings.trailingActivationPct ?? 1.5}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  if (Number.isFinite(v) && v >= 0 && v <= 100) {
                                    onSettingsChange({ ...settings, trailingActivationPct: v });
                                  }
                                }}
                                className={`w-full px-2 py-1 rounded border text-[11px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                              />
                            </div>
                            <div className="space-y-0.5">
                              <label className={`block text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                                گام پله (%)
                              </label>
                              <FineDecimalInput
                                min={0.01}
                                max={30}
                                step={0.01}
                                value={settings.trailingStepPct ?? 1.0}
                                onCommit={(v) => onSettingsChange({ ...settings, trailingStepPct: v })}
                                className={`w-full px-2 py-1 rounded border text-[11px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                              />
                            </div>
                            <div className="space-y-0.5">
                              <label className={`block text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                                فاصله قفل (%)
                              </label>
                              <FineDecimalInput
                                min={0.01}
                                max={30}
                                step={0.01}
                                value={settings.trailingStopPct ?? 1.5}
                                onCommit={(v) => onSettingsChange({ ...settings, trailingStopPct: v })}
                                className={`w-full px-2 py-1 rounded border text-[11px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                              />
                            </div>
                          </div>
                        )}

                        {trailType === 'parabolic' && (
                          <div className="grid grid-cols-3 gap-2">
                            <div className="space-y-0.5">
                              <label className={`block text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                                گام SAR
                              </label>
                              <input
                                type="number"
                                dir="ltr"
                                min={0.002}
                                max={0.2}
                                step={0.005}
                                value={settings.trailingSarStep ?? 0.02}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  if (Number.isFinite(v) && v >= 0.002 && v <= 0.2) {
                                    onSettingsChange({ ...settings, trailingSarStep: v });
                                  }
                                }}
                                className={`w-full px-2 py-1 rounded border text-[11px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                              />
                            </div>
                            <div className="space-y-0.5">
                              <label className={`block text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                                حداکثر SAR
                              </label>
                              <input
                                type="number"
                                dir="ltr"
                                min={0.02}
                                max={0.5}
                                step={0.02}
                                value={settings.trailingSarMax ?? 0.2}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  if (Number.isFinite(v) && v >= 0.02 && v <= 0.5) {
                                    onSettingsChange({ ...settings, trailingSarMax: v });
                                  }
                                }}
                                className={`w-full px-2 py-1 rounded border text-[11px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                              />
                            </div>
                            <div className="space-y-0.5">
                              <label className={`block text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                                شروع از سود (%)
                              </label>
                              <input
                                type="number"
                                dir="ltr"
                                min={0}
                                max={100}
                                step={0.1}
                                value={settings.trailingActivationPct ?? 0}
                                onChange={(e) => {
                                  const v = Number(e.target.value);
                                  if (Number.isFinite(v) && v >= 0 && v <= 100) {
                                    onSettingsChange({ ...settings, trailingActivationPct: v });
                                  }
                                }}
                                className={`w-full px-2 py-1 rounded border text-[11px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Active Open Position Live Levels Summary */}
                  {liveRisk && (
                    <div
                      className={`rounded-md border px-2 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[10.5px] ${
                        isDark
                          ? 'border-slate-700/80 bg-slate-950/75'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <span
                        className={`font-bold ${
                          liveRisk.direction === 'long' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        پوزیشن باز ({liveRisk.direction === 'long' ? 'Long' : 'Short'})
                      </span>
                      <div className="flex flex-wrap items-center gap-2 font-mono-num tabular-nums" dir="ltr">
                        <span className={isDark ? 'text-slate-300' : 'text-slate-700'}>
                          Entry: {formatAssetPrice(liveRisk.entryPrice)}
                        </span>
                        {liveRisk.fixedStopPrice !== null && (
                          <span className="text-rose-400">
                            SL: {formatAssetPrice(liveRisk.fixedStopPrice)}
                          </span>
                        )}
                        {liveRisk.trailingStopPrice !== null && (
                          <span className="text-amber-400 font-bold">
                            Trail: {formatAssetPrice(liveRisk.trailingStopPrice)}
                          </span>
                        )}
                        {liveRisk.takeProfitPrice !== null && (
                          <span className="text-emerald-400">
                            TP: {formatAssetPrice(liveRisk.takeProfitPrice)}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Quick Backtest Execution Settings */}
            <div className={`rounded-lg border p-2.5 space-y-2 ${subtleCardClass}`}>
              <div className={`text-[10.5px] font-bold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                تنظیمات سریع بکتست زنده
              </div>
              <div className="grid grid-cols-2 gap-2 items-end">
                <div className="space-y-0.5">
                  <label className={`block text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    سرمایه ($)
                  </label>
                  <input
                    type="number"
                    dir="ltr"
                    min={100}
                    step={500}
                    value={settings.initialCapital}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v >= 10) {
                        onSettingsChange({ ...settings, initialCapital: v });
                      }
                    }}
                    className={`w-full px-2 py-1 rounded border text-[11.5px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                  />
                </div>

                <div className="space-y-0.5">
                  <label className={`block text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    کارمزد (%)
                  </label>
                  <input
                    type="number"
                    dir="ltr"
                    min={0}
                    max={5}
                    step={0.01}
                    value={settings.commissionPct}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v >= 0 && v <= 5) {
                        onSettingsChange({ ...settings, commissionPct: v });
                      }
                    }}
                    className={`w-full px-2 py-1 rounded border text-[11.5px] font-mono-num tabular-nums outline-none ${inputBaseClass}`}
                  />
                </div>
              </div>

              {/* Trade Direction Selector: Both / Long Only / Short Only */}
              <div className="space-y-1 pt-1.5 border-t border-slate-200/70 dark:border-slate-800/80">
                <div className={`text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                  جهت معاملات مجاز
                </div>
                {(() => {
                  const activeDir =
                    settings.tradeDirection ?? (settings.allowShort === false ? 'long_only' : 'both');
                  const options: Array<{ id: 'both' | 'long_only' | 'short_only'; label: string }> = [
                    { id: 'both', label: 'هر دو (Long & Short)' },
                    { id: 'long_only', label: 'فقط لانگ (Long)' },
                    { id: 'short_only', label: 'فقط شورت (Short)' },
                  ];
                  const isSingleDir = activeDir === 'long_only' || activeDir === 'short_only';
                  const ignoreOpp = Boolean(settings.ignoreOppositeSignalExit);
                  return (
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-3 gap-1">
                        {options.map((opt) => {
                          const selected = activeDir === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                onSettingsChange({
                                  ...settings,
                                  tradeDirection: opt.id,
                                  allowShort: opt.id !== 'long_only',
                                })
                              }
                              className={`py-1.5 px-1.5 rounded-md border text-[10.5px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                                selected
                                  ? opt.id === 'long_only'
                                    ? isDark
                                      ? 'border-emerald-400/80 bg-emerald-500/15 text-emerald-300'
                                      : 'border-emerald-500 bg-emerald-50 text-emerald-800'
                                    : opt.id === 'short_only'
                                      ? isDark
                                        ? 'border-rose-400/80 bg-rose-500/15 text-rose-300'
                                        : 'border-rose-500 bg-rose-50 text-rose-800'
                                      : isDark
                                        ? 'border-blue-400/80 bg-blue-500/15 text-blue-300'
                                        : 'border-blue-500 bg-blue-50 text-blue-800'
                                  : isDark
                                    ? 'border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-slate-600'
                                    : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          onSettingsChange({
                            ...settings,
                            ignoreOppositeSignalExit: !ignoreOpp,
                          })
                        }
                        title="وقتی روی «فقط لانگ» یا «فقط شورت» هستید، با آمدن سیگنال خلاف جهت پوزیشن بسته نشود و فقط با استاپ/تریل/حد سود خارج شود"
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[10.5px] font-semibold transition-colors cursor-pointer ${
                          ignoreOpp
                            ? isSingleDir
                              ? isDark
                                ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-300'
                                : 'border-cyan-500 bg-cyan-50 text-cyan-800'
                              : isDark
                                ? 'border-cyan-500/35 bg-cyan-500/5 text-cyan-300/80'
                                : 'border-cyan-400/60 bg-cyan-50/60 text-cyan-700'
                            : isDark
                              ? 'border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-cyan-500/40'
                              : 'border-slate-300 bg-white text-slate-700 hover:border-cyan-500/40'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 text-right">
                          <Shield className="w-3.5 h-3.5 shrink-0" />
                          <span>عدم خروج با سیگنال برعکس (فقط لانگ/شورت)</span>
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                            ignoreOpp
                              ? 'bg-cyan-500 text-slate-950'
                              : isDark
                                ? 'bg-slate-800 text-slate-400'
                                : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {ignoreOpp ? 'فعال' : 'خاموش'}
                        </span>
                      </button>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        {ignoreOpp
                          ? activeDir === 'long_only'
                            ? 'فعال: در حالت فقط لانگ، سیگنال شورت پوزیشن باز را نمی‌بندد (خروج فقط با استاپ، تریل یا حد سود).'
                            : activeDir === 'short_only'
                              ? 'فعال: در حالت فقط شورت، سیگنال لانگ پوزیشن باز را نمی‌بندد (خروج فقط با استاپ، تریل یا حد سود).'
                              : 'فعال شده است؛ به محض انتخاب «فقط لانگ» یا «فقط شورت» اعمال می‌شود.'
                          : 'خاموش: در حالت فقط لانگ/شورت، سیگنال برعکس باعث خروج (Exit) از پوزیشن می‌شود.'}
                      </p>
                    </div>
                  );
                })()}
              </div>

              <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800/80">
                <button
                  type="button"
                  onClick={() => {
                    const nextReverse = !settings.reverseSignals;
                    onSettingsChange({
                      ...settings,
                      reverseSignals: nextReverse,
                    });
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                    settings.reverseSignals
                      ? isDark
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                        : 'border-amber-500 bg-amber-50 text-amber-700'
                      : isDark
                        ? 'border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-amber-500/40'
                        : 'border-slate-300 bg-white text-slate-700 hover:border-amber-500/40'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                    <span>برعکس کردن معاملات (Long ↔ Short)</span>
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      settings.reverseSignals
                        ? 'bg-amber-500 text-slate-950'
                        : isDark
                          ? 'bg-slate-800 text-slate-400'
                          : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {settings.reverseSignals ? 'فعال' : 'خاموش'}
                  </span>
                </button>
              </div>

              {/* Pre-close Entry Alert Timing (Entries ONLY — exits & TSL untouched) */}
              {(() => {
                const preMs = Math.max(0, Math.round(settings.entryPreCloseMs ?? 0));
                const preEnabled = preMs > 0;
                return (
                  <div className="pt-2 border-t border-slate-500/15 space-y-2">
                    <button
                      type="button"
                      onClick={() =>
                        onSettingsChange({
                          ...settings,
                          entryPreCloseMs: preEnabled ? 0 : 500,
                        })
                      }
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                        preEnabled
                          ? isDark
                            ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                            : 'border-sky-500 bg-sky-50 text-sky-700'
                          : isDark
                            ? 'border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-sky-500/40'
                            : 'border-slate-300 bg-white text-slate-700 hover:border-sky-500/40'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        <span>آلارم ورود قبل از بسته شدن کندل</span>
                      </span>
                      <span
                        dir="ltr"
                        className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono-num ${
                          preEnabled
                            ? 'bg-sky-500 text-slate-950'
                            : isDark
                              ? 'bg-slate-800 text-slate-400'
                              : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {preEnabled ? `-${preMs}ms` : 'خاموش'}
                      </span>
                    </button>

                    {preEnabled && (
                      <div className="space-y-1.5 px-0.5">
                        <div className="flex items-center gap-2">
                          <input
                            dir="ltr"
                            type="number"
                            min={50}
                            max={15000}
                            step={50}
                            value={preMs}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (!Number.isFinite(v)) return;
                              onSettingsChange({
                                ...settings,
                                entryPreCloseMs: Math.max(0, Math.min(15000, Math.round(v))),
                              });
                            }}
                            className={`w-28 px-2 py-1 rounded-md border text-[11px] font-mono-num font-bold outline-none ${inputBaseClass}`}
                          />
                          <span className={`text-[10.5px] font-mono-num ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                            ms قبل از کلوز کندل
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {[200, 500, 1000, 2000, 3000].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() =>
                                onSettingsChange({
                                  ...settings,
                                  entryPreCloseMs: preset,
                                })
                              }
                              dir="ltr"
                              className={`px-2 py-0.5 rounded border text-[10px] font-mono-num font-bold cursor-pointer transition-colors ${
                                preMs === preset
                                  ? isDark
                                    ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                                    : 'border-sky-500 bg-sky-100 text-sky-800'
                                  : isDark
                                    ? 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                                    : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {preset}ms
                            </button>
                          ))}
                        </div>
                        <p className={`text-[10px] leading-relaxed ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                          فقط برای آلارم باز کردن پوزیشن (ورود) عمل می‌کند؛ زمان‌بندی خروج و استاپ تریل بدون تغییر می‌ماند.
                        </p>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Max Entry Candle Size Multi-Rule Filter (Blocks matching entries in backtest & live exchange alerts) */}
              <EntryCandleFilterControl
                settings={settings}
                onSettingsChange={onSettingsChange}
                filteredCount={
                  result?.metrics.filteredEntryBreakdown?.candleSize ??
                  result?.metrics.filteredEntryCount ??
                  0
                }
                showFilteredCount={Boolean(result && !result.error)}
                compact
                isDark={isDark}
              />

              {/* 5 Pro Entry Filters Suite (Post-SL Cooldown, ATR%, Volume Ratio, Session/Time, EMA & ADX) */}
              <EntryFiltersSuite
                settings={settings}
                onSettingsChange={onSettingsChange}
                breakdown={result?.metrics.filteredEntryBreakdown}
                showFilteredCount={Boolean(result && !result.error)}
                compact
                isDark={isDark}
              />
            </div>

            {(tempSavedNotice || permSavedNotice) && (
              <div
                className={`flex items-center gap-1.5 text-[11px] font-medium ${
                  isDark ? 'text-emerald-400' : 'text-emerald-700'
                }`}
              >
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>{permSavedNotice || tempSavedNotice}</span>
              </div>
            )}
          </>
        )}

        {tab === 'alerts' && (
          <div className="space-y-3">
            {/* Strategy Alert Conditions */}
            <div className={`rounded-lg border p-2.5 space-y-2.5 ${subtleCardClass}`}>
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2 space-y-1">
                  <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                    نوع سیگنال استراتژی
                  </label>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'buy_or_sell', label: 'خرید و فروش' },
                        { id: 'buy', label: 'فقط Buy' },
                        { id: 'sell', label: 'فقط Sell' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPineSignal(opt.id)}
                        className={`py-1.5 px-1.5 rounded-md border text-[10.5px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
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

                <div className="space-y-1">
                  <label className={`block text-[10.5px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                    تایم‌فریم
                  </label>
                  <select
                    dir="ltr"
                    value={alertTf}
                    onChange={(e) => setAlertTf(e.target.value as Timeframe)}
                    className={`w-full px-2 py-1.5 rounded-md border text-[11.5px] font-mono-num font-bold outline-none ${inputBaseClass}`}
                  >
                    {ALERT_TIMEFRAMES.map((tf) => (
                      <option key={tf} value={tf}>
                        {tf}
                      </option>
                    ))}
                  </select>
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

                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: 'every_time', label: 'هر بار سیگنال' },
                      { id: 'once', label: 'فقط یک‌بار' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setFrequency(opt.id)}
                      className={`px-2 py-0.5 rounded border text-[10.5px] font-semibold cursor-pointer ${
                        frequency === opt.id
                          ? isDark
                            ? 'border-sky-400/70 bg-sky-500/15 text-sky-300'
                            : 'border-sky-500 bg-sky-50 text-sky-700'
                          : isDark
                            ? 'border-slate-800 text-slate-400'
                            : 'border-slate-200 text-slate-600'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className={`flex items-center gap-1.5 text-[10px] ${isDark ? 'text-emerald-400/90' : 'text-emerald-700'}`}>
                <Server className="w-3 h-3 shrink-0" />
                <span>با ثبت آلارم، این استراتژی با پارامترهای فعلی به‌صورت ۲۴ ساعته روی سرور اجرا می‌شود.</span>
              </div>

              {confirmOnClose && (settings.entryPreCloseMs ?? 0) > 0 && (
                <div
                  className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-[10px] font-semibold ${
                    isDark
                      ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                      : 'border-sky-300 bg-sky-50 text-sky-800'
                  }`}
                >
                  <Clock className="w-3 h-3 shrink-0" />
                  <span>
                    آلارم باز کردن پوزیشن {Math.round(settings.entryPreCloseMs ?? 0)} میلی‌ثانیه قبل از بسته شدن کندل ارسال می‌شود (خروج و استاپ تریل بدون تغییر).
                  </span>
                </div>
              )}

              {(() => {
                const activeCandleRules = getActiveEntryCandleRules(settings);
                const activeProFiltersFa = formatEntryFiltersSummaryFa(settings);
                if (activeCandleRules.length === 0 && activeProFiltersFa.length === 0) return null;
                const logic = normalizeEntryCandleFilterLogic(settings.entryCandleFilterLogic);
                return (
                  <div
                    className={`flex items-start gap-1.5 rounded-md border px-2 py-1 text-[10px] font-semibold ${
                      isDark
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                        : 'border-amber-300 bg-amber-50 text-amber-800'
                    }`}
                  >
                    <SlidersHorizontal className="w-3 h-3 shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      {activeCandleRules.length > 0 && (
                        <div>
                          فیلتر کندل ورود: اگر{' '}
                          {activeCandleRules
                            .map((r) => `(${formatEntryCandleRuleFa(r)})`)
                            .join(logic === 'all' ? ' و همزمان ' : ' یا ')}{' '}
                          باشد، ورود لغو می‌شود.
                        </div>
                      )}
                      {activeProFiltersFa.length > 0 && (
                        <div>
                          فیلترهای هوشمند فعال: {activeProFiltersFa.join(' · ')}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Channel Toggles */}
            <div className={`rounded-lg border p-2.5 space-y-2 ${subtleCardClass}`}>
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[11px] font-bold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                  کانال‌های ارسال آلارم
                </span>
                <button
                  type="button"
                  onClick={onOpenFullAlertChannels}
                  className={`text-[10.5px] font-semibold underline underline-offset-2 cursor-pointer ${
                    isDark ? 'text-amber-400 hover:text-amber-300' : 'text-amber-700 hover:text-amber-800'
                  }`}
                >
                  قالب JSON و تنظیمات کامل
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <label className={`flex items-center gap-2 px-2 py-1.5 rounded-lg border cursor-pointer ${
                  useBrowser
                    ? isDark ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200' : 'border-emerald-400 bg-emerald-50 text-emerald-800'
                    : isDark ? 'border-slate-800 bg-slate-950/50 text-slate-400' : 'border-slate-200 bg-white text-slate-600'
                }`}>
                  <input type="checkbox" checked={useBrowser} onChange={(e) => setUseBrowser(e.target.checked)} className="accent-emerald-500" />
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                  <span>مرورگر</span>
                </label>

                <label className={`flex items-center gap-2 px-2 py-1.5 rounded-lg border cursor-pointer ${
                  useSound
                    ? isDark ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200' : 'border-emerald-400 bg-emerald-50 text-emerald-800'
                    : isDark ? 'border-slate-800 bg-slate-950/50 text-slate-400' : 'border-slate-200 bg-white text-slate-600'
                }`}>
                  <input type="checkbox" checked={useSound} onChange={(e) => setUseSound(e.target.checked)} className="accent-emerald-500" />
                  <Volume2 className="w-3.5 h-3.5 shrink-0" />
                  <span>زنگ آلارم</span>
                </label>

                <label className={`flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg border cursor-pointer ${
                  useTelegram
                    ? isDark ? 'border-sky-500/50 bg-sky-500/10 text-sky-200' : 'border-sky-400 bg-sky-50 text-sky-800'
                    : isDark ? 'border-slate-800 bg-slate-950/50 text-slate-400' : 'border-slate-200 bg-white text-slate-600'
                }`}>
                  <span className="flex items-center gap-1.5">
                    <input type="checkbox" checked={useTelegram} onChange={(e) => setUseTelegram(e.target.checked)} className="accent-sky-500" />
                    <Send className="w-3.5 h-3.5 shrink-0" />
                    <span>تلگرام</span>
                  </span>
                  <span className={`text-[9.5px] ${telegramReady ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {telegramReady ? 'آماده' : 'تنظیم‌نشده'}
                  </span>
                </label>

                <label className={`flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg border cursor-pointer ${
                  useWebhook
                    ? isDark ? 'border-violet-500/50 bg-violet-500/10 text-violet-200' : 'border-violet-400 bg-violet-50 text-violet-800'
                    : isDark ? 'border-slate-800 bg-slate-950/50 text-slate-400' : 'border-slate-200 bg-white text-slate-600'
                }`}>
                  <span className="flex items-center gap-1.5">
                    <input type="checkbox" checked={useWebhook} onChange={(e) => setUseWebhook(e.target.checked)} className="accent-violet-500" />
                    <Webhook className="w-3.5 h-3.5 shrink-0" />
                    <span>وبهوک</span>
                  </span>
                  <span className={`text-[9.5px] ${webhookReady ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {webhookReady ? 'آماده' : 'تنظیم‌نشده'}
                  </span>
                </label>

                <label className={`col-span-2 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                  useExchange
                    ? isDark ? 'border-amber-500/60 bg-amber-500/12 text-amber-200' : 'border-amber-500 bg-amber-50 text-amber-900'
                    : isDark ? 'border-slate-800 bg-slate-950/50 text-slate-400' : 'border-slate-200 bg-white text-slate-600'
                }`}>
                  <span className="flex items-center gap-2">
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
                    <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="font-semibold">ارسال خودکار به صرافی ({selectedExchangePreset.shortName})</span>
                  </span>
                  <span className={`text-[9.5px] font-semibold ${exchangeReady ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {exchangeReady ? `${selectedExchangePreset.shortName} آماده` : 'تنظیم‌نشده'}
                  </span>
                </label>
              </div>
            </div>

            {/* Exchange Signal Bot + Buy/Sell Market & Limit Order Controls */}
            <div className={`rounded-lg border p-2.5 space-y-2.5 ${subtleCardClass}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-bold flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-amber-400" />
                  صرافی و نوع سفارش (Market / Limit)
                </span>
                <span className={`text-[10px] font-mono-num ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  {selectedExchangePreset.shortName}
                </span>
              </div>
              {tabBadgeLabel && (
                <div
                  className={`rounded-md border px-2 py-1 text-[10px] leading-relaxed ${
                    isDark
                      ? 'border-sky-500/30 bg-sky-500/10 text-sky-200'
                      : 'border-sky-300 bg-sky-50 text-sky-800'
                  }`}
                >
                  تنظیمات صرافی و کلیدهای API این بخش کاملاً مستقل برای <strong className="font-bold">{tabBadgeLabel}</strong> ذخیره می‌شوند.
                </div>
              )}

              {/* Exchange Preset Grid (includes MEXC & Tabdeal) */}
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-1">
                {EXCHANGE_WEBHOOK_PRESETS.map((preset) => {
                  const active = channels.exchangeWebhook.presetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectExchangePreset(preset.id)}
                      className={`py-1 px-1 rounded-md border text-[10px] font-bold transition-colors cursor-pointer truncate ${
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

              {/* Separate Entry & Trailing Stop Order Types + Per-Side Signed Limit Offsets */}
              <ExchangeOrderTypesSection
                config={channels.exchangeWebhook}
                samplePrice={samplePrice}
                isDark={isDark}
                inputBaseClass={inputBaseClass}
                onChange={updateExchangeConfig}
              />

              {/* Direct API Setup (LBank / MEXC / Tabdeal) vs Standard Webhook URL + Token + Size */}
              {isDirectExchange ? (
                <div className="space-y-2">
                  {isDirectMexc ? (
                    <MexcDirectApiPanel
                      ownerKey={alertOwnerKey}
                      isDark={isDark}
                      compact
                      onConfiguredChange={setMexcConfigured}
                      onStatusChange={setMexcStatus}
                      onSavedCredentials={() => {
                        setUseExchange(true);
                        updateExchangeConfig({ enabled: true, presetId: 'mexc' });
                      }}
                    />
                  ) : isDirectTabdeal ? (
                    <TabdealDirectApiPanel
                      ownerKey={alertOwnerKey}
                      isDark={isDark}
                      compact
                      onConfiguredChange={setTabdealConfigured}
                      onStatusChange={setTabdealStatus}
                      onSavedCredentials={() => {
                        setUseExchange(true);
                        updateExchangeConfig({ enabled: true, presetId: 'tabdeal' });
                      }}
                    />
                  ) : isDirectBingx ? (
                    <BingxDirectApiPanel
                      ownerKey={alertOwnerKey}
                      isDark={isDark}
                      compact
                      onConfiguredChange={setBingxConfigured}
                      onStatusChange={setBingxStatus}
                      onSavedCredentials={() => {
                        setUseExchange(true);
                        updateExchangeConfig({ enabled: true, presetId: 'bingx' });
                      }}
                    />
                  ) : isDirectHyperliquid ? (
                    <HyperliquidDirectApiPanel
                      ownerKey={alertOwnerKey}
                      isDark={isDark}
                      compact
                      onConfiguredChange={setHyperliquidConfigured}
                      onStatusChange={setHyperliquidStatus}
                      onSavedCredentials={() => {
                        setUseExchange(true);
                        updateExchangeConfig({ enabled: true, presetId: 'hyperliquid' });
                      }}
                    />
                  ) : (
                    <LBankDirectApiPanel
                      ownerKey={alertOwnerKey}
                      isDark={isDark}
                      compact
                      onConfiguredChange={setLbankConfigured}
                      onSavedCredentials={() => {
                        setUseExchange(true);
                        updateExchangeConfig({ enabled: true });
                      }}
                    />
                  )}
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      dir="ltr"
                      value={channels.exchangeWebhook.orderSize}
                      onChange={(e) => updateExchangeConfig({ orderSize: e.target.value })}
                      placeholder="حجم سفارش: 10"
                      title={`حجم سفارش (دلار USDT/USDC یا تعداد ارز مطابق تنظیم ${directExchangeName})`}
                      className={`w-full px-2 py-1.5 rounded-md border text-[11px] font-mono-num outline-none ${inputBaseClass}`}
                    />
                    <input
                      type="text"
                      dir="ltr"
                      value={channels.exchangeWebhook.symbolOverride}
                      onChange={(e) => updateExchangeConfig({ symbolOverride: e.target.value })}
                      placeholder={
                        isDirectMexc
                          ? 'نماد (اختیاری: ETHUSDT)'
                          : isDirectTabdeal
                            ? 'نماد (اختیاری: BTCUSDT)'
                            : isDirectBingx
                              ? 'نماد (اختیاری: BTC-USDT)'
                              : isDirectHyperliquid
                                ? 'نماد (اختیاری: BTC / SOL)'
                                : 'نماد (اختیاری: eth_usdt)'
                      }
                      title={`نماد اختصاصی در ${directExchangeName} (اگر خالی بماند خودکار تشخیص داده می‌شود)`}
                      className={`w-full px-2 py-1.5 rounded-md border text-[11px] font-mono-num outline-none ${inputBaseClass}`}
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className={`text-[10px] font-semibold ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                      آدرس Webhook API ({selectedExchangePreset.shortName})
                    </label>
                    {selectedExchangePreset.defaultUrl && (
                      <button
                        type="button"
                        onClick={() => updateExchangeConfig({ webhookUrl: selectedExchangePreset.defaultUrl })}
                        className={`text-[10px] font-semibold underline underline-offset-2 cursor-pointer ${
                          isDark ? 'text-amber-400 hover:text-amber-300' : 'text-amber-700 hover:text-amber-800'
                        }`}
                      >
                        آدرس رسمی
                      </button>
                    )}
                  </div>
                  <input
                    type="url"
                    dir="ltr"
                    value={channels.exchangeWebhook.webhookUrl}
                    onChange={(e) => updateExchangeConfig({ webhookUrl: e.target.value })}
                    placeholder={selectedExchangePreset.urlPlaceholder}
                    className={`w-full px-2.5 py-1.5 rounded-md border text-[11px] font-mono-num outline-none ${inputBaseClass}`}
                  />

                  <div className="grid grid-cols-3 gap-1.5">
                    <div className="col-span-2 relative">
                      <input
                        type={showExToken ? 'text' : 'password'}
                        dir="ltr"
                        value={channels.exchangeWebhook.signalToken}
                        onChange={(e) => updateExchangeConfig({ signalToken: e.target.value })}
                        placeholder={selectedExchangePreset.tokenPlaceholder}
                        className={`w-full pl-7 pr-2 py-1.5 rounded-md border text-[11px] font-mono-num outline-none ${inputBaseClass}`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowExToken((v) => !v)}
                        aria-label="نمایش یا مخفی کردن توکن"
                        className={`absolute left-1.5 top-1/2 -translate-y-1/2 p-0.5 cursor-pointer ${
                          isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        {showExToken ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      </button>
                    </div>
                    <input
                      type="text"
                      dir="ltr"
                      value={channels.exchangeWebhook.orderSize}
                      onChange={(e) => updateExchangeConfig({ orderSize: e.target.value })}
                      placeholder="حجم: 10"
                      title="حجم / درصد سفارش"
                      className={`w-full px-2 py-1.5 rounded-md border text-[11px] font-mono-num outline-none ${inputBaseClass}`}
                    />
                  </div>
                </div>
              )}

              {/* Compound Profit (سود مرکب) Control from the exact moment strategy alert is set */}
              <div
                className={`rounded-lg border p-2 space-y-1.5 ${
                  channels.exchangeWebhook.compoundEnabled
                    ? isDark
                      ? 'border-emerald-500/45 bg-emerald-500/10'
                      : 'border-emerald-300 bg-emerald-50/75'
                    : isDark
                      ? 'border-slate-800 bg-slate-950/50'
                      : 'border-slate-200 bg-white/80'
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
                    <span>سود مرکب (Compound) از لحظه ثبت آلارم</span>
                  </label>
                  <span
                    className={`text-[9.5px] font-semibold ${
                      channels.exchangeWebhook.compoundEnabled
                        ? isDark
                          ? 'text-emerald-300'
                          : 'text-emerald-700'
                        : isDark
                          ? 'text-slate-500'
                          : 'text-slate-400'
                    }`}
                  >
                    {channels.exchangeWebhook.compoundEnabled ? 'فعال ✓' : 'خاموش'}
                  </span>
                </div>

                {channels.exchangeWebhook.compoundEnabled && (
                  <div className="space-y-1.5 pt-0.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1 flex-wrap">
                        <span className={`text-[9.5px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>سرمایه شروع:</span>
                        {['2', '5', '10', '25', '50'].map((amt) => (
                          <button
                            key={amt}
                            type="button"
                            onClick={() => updateExchangeConfig({ orderSize: amt })}
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-mono-num cursor-pointer ${
                              channels.exchangeWebhook.orderSize === amt
                                ? isDark
                                  ? 'border-emerald-400/75 bg-emerald-500/20 text-emerald-200 font-bold'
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
                      <div className="flex items-center gap-1 flex-wrap">
                        <span className={`text-[9.5px] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>برگشت سود (۱-۱۰۰٪):</span>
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
                            className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono-num font-bold cursor-pointer ${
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
                    </div>
                    <p className={`text-[9.5px] leading-relaxed ${isDark ? 'text-emerald-200/85' : 'text-emerald-900/85'}`}>
                      شروع با <strong dir="ltr" className="font-mono-num">${channels.exchangeWebhook.orderSize || '2'}</strong> — سود/زیان هر معامله استراتژی به سرمایه اضافه می‌شود و معامله بعدی با سرمایه جدید باز خواهد شد.
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Optional Custom Message */}
            <input
              type="text"
              value={alertMessage}
              onChange={(e) => setAlertMessage(e.target.value)}
              maxLength={240}
              placeholder={`متن پیام اختیاری — پیش‌فرض: ${strategyName} (${alertTf})`}
              className={`w-full px-2.5 py-1.5 rounded-lg border text-[11.5px] outline-none ${inputBaseClass}`}
            />

            {alertFeedback && (
              <p
                className={`text-[11px] font-medium ${
                  alertFeedback.ok
                    ? isDark
                      ? 'text-emerald-400'
                      : 'text-emerald-700'
                    : isDark
                      ? 'text-rose-400'
                      : 'text-rose-600'
                }`}
              >
                {alertFeedback.text}
              </p>
            )}

            {/* Live Pre-Registration Execution Summary */}
            <div
              className={`rounded-lg border px-2.5 py-1.5 text-[10.5px] leading-relaxed ${
                useExchange && exchangeReady
                  ? isDark
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                    : 'border-emerald-300 bg-emerald-50 text-emerald-900'
                  : isDark
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                    : 'border-amber-300 bg-amber-50 text-amber-900'
              }`}
            >
              {useExchange && exchangeReady ? (
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-bold inline-flex items-center gap-1">
                    <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    اجرای خودکار روی {selectedExchangePreset.shortName}:
                  </span>
                  <span dir="ltr" className="font-mono-num font-bold">
                    {isDirectMexc && mexcStatus
                      ? `${mexcStatus.marketMode === 'futures' ? `Futures ${mexcStatus.leverage}x ${mexcStatus.marginMode === 'cross' ? 'Cross' : 'Iso'}` : 'Spot V3'} · ${channels.exchangeWebhook.orderSize || '10'} ${mexcStatus.orderSizeUnit === 'usdt' ? 'USDT' : 'Base'}${channels.exchangeWebhook.compoundEnabled ? ` · Compound ${channels.exchangeWebhook.compoundReinvestPct ?? 100}%` : ''} · Entry:${channels.exchangeWebhook.buyOrderType}/${channels.exchangeWebhook.sellOrderType} · TSL:${channels.exchangeWebhook.tslBuyOrderType ?? channels.exchangeWebhook.buyOrderType}/${channels.exchangeWebhook.tslSellOrderType ?? channels.exchangeWebhook.sellOrderType}`
                      : isDirectTabdeal && tabdealStatus
                        ? `Tabdeal Futures ${tabdealStatus.leverage}x ${tabdealStatus.marginMode === 'cross' ? 'Cross' : 'Iso'} · ${channels.exchangeWebhook.orderSize || '10'} ${tabdealStatus.orderSizeUnit === 'usdt' ? 'USDT' : 'Base'}${channels.exchangeWebhook.compoundEnabled ? ` · Compound ${channels.exchangeWebhook.compoundReinvestPct ?? 100}%` : ''} · Entry:${channels.exchangeWebhook.buyOrderType}/${channels.exchangeWebhook.sellOrderType} · TSL:${channels.exchangeWebhook.tslBuyOrderType ?? channels.exchangeWebhook.buyOrderType}/${channels.exchangeWebhook.tslSellOrderType ?? channels.exchangeWebhook.sellOrderType}`
                        : isDirectBingx && bingxStatus
                          ? `BingX Perp ${bingxStatus.leverage}x ${bingxStatus.marginMode === 'cross' ? 'Cross' : 'Iso'} · ${channels.exchangeWebhook.orderSize || '10'} ${bingxStatus.orderSizeUnit === 'usdt' ? 'USDT' : 'Base'}${channels.exchangeWebhook.compoundEnabled ? ` · Compound ${channels.exchangeWebhook.compoundReinvestPct ?? 100}%` : ''} · Entry:${channels.exchangeWebhook.buyOrderType}/${channels.exchangeWebhook.sellOrderType} · TSL:${channels.exchangeWebhook.tslBuyOrderType ?? channels.exchangeWebhook.buyOrderType}/${channels.exchangeWebhook.tslSellOrderType ?? channels.exchangeWebhook.sellOrderType}`
                          : isDirectHyperliquid && hyperliquidStatus
                            ? `Hyperliquid Perp ${hyperliquidStatus.leverage}x ${hyperliquidStatus.marginMode === 'cross' ? 'Cross' : 'Iso'} · ${channels.exchangeWebhook.orderSize || '10'} ${hyperliquidStatus.orderSizeUnit === 'usdt' ? 'USDC' : 'Base'}${channels.exchangeWebhook.compoundEnabled ? ` · Compound ${channels.exchangeWebhook.compoundReinvestPct ?? 100}%` : ''} · Entry:${channels.exchangeWebhook.buyOrderType}/${channels.exchangeWebhook.sellOrderType} · TSL:${channels.exchangeWebhook.tslBuyOrderType ?? channels.exchangeWebhook.buyOrderType}/${channels.exchangeWebhook.tslSellOrderType ?? channels.exchangeWebhook.sellOrderType}`
                            : `${channels.exchangeWebhook.orderSize || '10'}${channels.exchangeWebhook.compoundEnabled ? ` · Compound ${channels.exchangeWebhook.compoundReinvestPct ?? 100}%` : ''} · Entry:${channels.exchangeWebhook.buyOrderType}/${channels.exchangeWebhook.sellOrderType} · TSL:${channels.exchangeWebhook.tslBuyOrderType ?? channels.exchangeWebhook.buyOrderType}/${channels.exchangeWebhook.tslSellOrderType ?? channels.exchangeWebhook.sellOrderType}`}
                  </span>
                </div>
              ) : (
                <span>
                  توجه: ارسال خودکار به صرافی در این آلارم{' '}
                  <strong>{!useExchange ? 'خاموش است' : 'هنوز کلید/آدرس ندارد'}</strong> — در صورت ثبت، فقط اعلان ارسال می‌شود و پوزیشن باز نخواهد شد.
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={submittingAlert}
              onClick={() => void handleRegisterStrategyAlert()}
              className={`w-full py-2.5 px-4 rounded-lg text-[12px] font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 ${
                isDark
                  ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                  : 'bg-amber-600 hover:bg-amber-700 text-white'
              }`}
            >
              <Bell className="w-4 h-4" />
              {submittingAlert ? 'در حال ثبت روی سرور...' : 'ثبت آلارم ۲۴/۷ این استراتژی'}
            </button>

            {/* Live Alert Test Section */}
            <div className={`rounded-lg border p-2.5 space-y-2 ${subtleCardClass}`}>
              <div className={`text-[10.5px] font-bold ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                تست زنده آلارم و سفارش صرافی
              </div>
              {isDirectExchange && (
                <label
                  className={`flex items-center gap-2 rounded-md border px-2 py-1 text-[10px] cursor-pointer select-none ${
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
                    <strong>اجرای واقعی سفارش روی {directExchangeName}</strong> (تیک نخورده = فقط چک موجودی و پیش‌نمایش)
                  </span>
                </label>
              )}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={onTestBrowserAlert}
                  className={`py-1.5 px-2 rounded-md border text-[10.5px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                    isDark
                      ? 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  تست مرورگر و صدا
                </button>
                <button
                  type="button"
                  disabled={testingMode !== null}
                  onClick={() => void handleTestRemote('telegram')}
                  className={`py-1.5 px-2 rounded-md border text-[10.5px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors disabled:opacity-50 ${
                    isDark
                      ? 'border-sky-500/50 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
                      : 'border-sky-500 bg-sky-50 text-sky-700 hover:bg-sky-100'
                  }`}
                >
                  <Send className="w-3.5 h-3.5" />
                  {testingMode === 'telegram' ? 'ارسال...' : 'تست تلگرام'}
                </button>
                <button
                  type="button"
                  disabled={testingMode !== null}
                  onClick={() => void handleTestRemote('buy')}
                  className={`py-1.5 px-2 rounded-md border text-[10.5px] font-semibold cursor-pointer transition-colors disabled:opacity-50 ${
                    isDark
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                      : 'border-emerald-500 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                  }`}
                >
                  {testingMode === 'buy'
                    ? 'در حال ارسال...'
                    : `${isDirectExchange && executeRealTestOrder ? 'اجرای واقعی Buy' : 'تست Buy'} (${channels.exchangeWebhook.buyOrderType === 'limit' ? 'لیمیت' : 'مارکت'})`}
                </button>
                <button
                  type="button"
                  disabled={testingMode !== null}
                  onClick={() => void handleTestRemote('sell')}
                  className={`py-1.5 px-2 rounded-md border text-[10.5px] font-semibold cursor-pointer transition-colors disabled:opacity-50 ${
                    isDark
                      ? 'border-rose-500/50 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                      : 'border-rose-500 bg-rose-50 text-rose-700 hover:bg-rose-100'
                  }`}
                >
                  {testingMode === 'sell'
                    ? 'در حال ارسال...'
                    : `${isDirectExchange && executeRealTestOrder ? 'اجرای واقعی Sell' : 'تست Sell'} (${channels.exchangeWebhook.sellOrderType === 'limit' ? 'لیمیت' : 'مارکت'})`}
                </button>
              </div>
              {testFeedback && (
                <p
                  className={`text-[10.5px] font-medium ${
                    testFeedback.ok
                      ? isDark
                        ? 'text-emerald-400'
                        : 'text-emerald-700'
                      : isDark
                        ? 'text-rose-400'
                        : 'text-rose-600'
                  }`}
                >
                  {testFeedback.text}
                </p>
              )}
            </div>

            {/* Live Active Strategy Alerts & Server Execution Diagnostics */}
            <div className={`rounded-lg border p-2.5 space-y-2 ${subtleCardClass}`}>
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[11px] font-bold flex items-center gap-1.5 ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                  <Server className="w-3.5 h-3.5 text-sky-400" />
                  آلارم‌های استراتژی ثبت‌شده روی سرور ({strategyAlerts.length})
                </span>
                <button
                  type="button"
                  onClick={onOpenFullAlertChannels}
                  className={`text-[10px] font-semibold underline underline-offset-2 cursor-pointer ${
                    isDark ? 'text-sky-400 hover:text-sky-300' : 'text-sky-700 hover:text-sky-800'
                  }`}
                >
                  مدیریت همه
                </button>
              </div>

              {storedAlertFeedback && (
                <p
                  className={`text-[10.5px] font-medium ${
                    storedAlertFeedback.ok
                      ? isDark ? 'text-emerald-400' : 'text-emerald-700'
                      : isDark ? 'text-rose-400' : 'text-rose-600'
                  }`}
                >
                  {storedAlertFeedback.text}
                </p>
              )}

              {strategyAlerts.length === 0 ? (
                <p className={`text-[10.5px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  هنوز آلارم استراتژی ثبت نشده است. با دکمه زرد بالا آلارم ۲۴/۷ را ثبت کنید تا وضعیت پایش و نتیجه سفارش MEXC اینجا نمایش داده شود.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                  {strategyAlerts.map((item) => {
                    const hasEx = Boolean(item.channels.exchange);
                    const exTag = (item.exchangePresetId || selectedExchangePreset.shortName).toUpperCase();
                    const hasDeliveryErr = Boolean(item.lastDeliverySummary && (item.lastDeliverySummary.includes('✕') || item.lastDeliverySummary.includes('خطا')));
                    return (
                      <div
                        key={item.id}
                        className={`rounded-md border px-2 py-1.5 space-y-1 ${
                          isDark ? 'border-slate-800 bg-slate-950/70' : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                            <span className="text-[11px] font-bold truncate">
                              {item.pineName || 'استراتژی'}
                            </span>
                            <span dir="ltr" className={`text-[10px] font-mono-num ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
                              {item.pairLabel} ({item.timeframe || '15m'})
                            </span>
                            <span
                              className={`text-[9.5px] font-bold ${
                                item.active ? 'text-emerald-400' : 'text-slate-400'
                              }`}
                            >
                              {item.active ? '● فعال' : '○ متوقف'}
                            </span>
                            {item.triggerCount > 0 && (
                              <span className={`text-[9.5px] font-mono-num ${isDark ? 'text-amber-300' : 'text-amber-700'}`}>
                                ({item.triggerCount} اجرا)
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {onToggleAlertExchange && (
                              <button
                                type="button"
                                onClick={async () => {
                                  setStoredAlertFeedback(null);
                                  const next = !hasEx;
                                  const res = await onToggleAlertExchange(item.id, next);
                                  setStoredAlertFeedback(
                                    res.ok
                                      ? {
                                          ok: true,
                                          text: next
                                            ? `ارسال خودکار به ${selectedExchangePreset.shortName} برای این آلارم روشن شد.`
                                            : 'ارسال خودکار به صرافی برای این آلارم خاموش شد.',
                                        }
                                      : { ok: false, text: res.error || 'تغییر وضعیت صرافی ناموفق بود.' }
                                  );
                                }}
                                title={hasEx ? `ارسال خودکار به ${exTag} روشن است (کلیک برای خاموش)` : 'روشن کردن ارسال خودکار به صرافی'}
                                className={`px-1.5 py-0.5 rounded border text-[9.5px] font-bold inline-flex items-center gap-0.5 cursor-pointer ${
                                  hasEx
                                    ? isDark
                                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                                      : 'border-amber-500 bg-amber-50 text-amber-800'
                                    : isDark
                                      ? 'border-slate-700 text-slate-500 hover:text-amber-300'
                                      : 'border-slate-300 text-slate-500 hover:text-amber-700'
                                }`}
                              >
                                <Zap className="w-2.5 h-2.5" />
                                {hasEx ? exTag : 'صرافی خاموش'}
                              </button>
                            )}
                            {hasEx && item.serverEnabled && (
                              <button
                                type="button"
                                disabled={testingStoredAlertId === item.id}
                                onClick={async () => {
                                  setStoredAlertFeedback(null);
                                  setTestingStoredAlertId(item.id);
                                  const res = await syncTestFireServerAlert({
                                    ownerKey: alertOwnerKey,
                                    alertId: item.id,
                                    action: item.pineSignal === 'sell' ? 'sell' : 'buy',
                                    executeLive: executeRealTestOrder,
                                  });
                                  setTestingStoredAlertId(null);
                                  setStoredAlertFeedback(
                                    res.ok
                                      ? { ok: true, text: res.summaryFa || res.deliverySummary || 'تست این آلارم موفق بود.' }
                                      : { ok: false, text: res.error || res.deliverySummary || 'تست این آلارم ناموفق بود.' }
                                  );
                                }}
                                title={
                                  executeRealTestOrder
                                    ? 'ارسال یک سفارش واقعی تست دقیقاً با تنظیمات همین آلارم ذخیره‌شده روی سرور'
                                    : 'تست آزمایشی بدون معامله روی همین آلارم (برای اجرای واقعی تیک بالا را بزنید)'
                                }
                                className={`px-1.5 py-0.5 rounded border text-[9.5px] font-bold cursor-pointer disabled:opacity-50 ${
                                  isDark
                                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
                                    : 'border-sky-400 bg-sky-50 text-sky-700 hover:bg-sky-100'
                                }`}
                              >
                                {testingStoredAlertId === item.id ? '...' : executeRealTestOrder ? 'اجرای تست' : 'تست'}
                              </button>
                            )}
                            {onToggleAlert && (
                              <button
                                type="button"
                                onClick={() => onToggleAlert(item.id)}
                                className={`px-1.5 py-0.5 rounded border text-[9.5px] cursor-pointer ${
                                  isDark
                                    ? 'border-slate-700 text-slate-300 hover:bg-slate-800'
                                    : 'border-slate-300 text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                {item.active ? 'توقف' : 'شروع'}
                              </button>
                            )}
                            {onDeleteAlert && (
                              <button
                                type="button"
                                onClick={() => onDeleteAlert(item.id)}
                                aria-label="حذف آلارم"
                                className={`p-1 rounded border cursor-pointer ${
                                  isDark
                                    ? 'border-slate-700 text-slate-400 hover:text-rose-400 hover:border-rose-500/50'
                                    : 'border-slate-300 text-slate-500 hover:text-rose-600'
                                }`}
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className={`text-[9.5px] flex items-center gap-2 flex-wrap ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                          <span>{item.confirmOnClose !== false ? 'در بسته شدن کندل' : 'لحظه‌ای روی کندل جاری'}</span>
                          {item.exchangeOrderSize && hasEx && (
                            <span dir="ltr" className="font-mono-num">
                              حجم: {item.exchangeOrderSize} · ورود:{item.exchangeBuyOrderType || 'market'}/{item.exchangeSellOrderType || 'market'} · تریل:{item.exchangeTslBuyOrderType || item.exchangeBuyOrderType || 'market'}/{item.exchangeTslSellOrderType || item.exchangeSellOrderType || 'market'}
                            </span>
                          )}
                          {item.lastCheckedAt && item.active && (
                            <span className="text-sky-400">پایش سرور فعال ✓</span>
                          )}
                        </div>

                        {item.compoundEnabled && typeof item.compoundInitialSize === 'number' && (
                          <div
                            className={`rounded-md border px-2 py-1 text-[9.5px] flex items-center justify-between gap-2 flex-wrap ${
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
                                    (از لحظه ثبت · {item.compoundReinvestPct ?? 100}%)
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
                                      setAlertFeedback({ ok: true, text: 'سرمایه سود مرکب این آلارم به مقدار اولیه ریست شد.' });
                                    }
                                  }}
                                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[9px] font-semibold cursor-pointer ${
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

                        {item.lastEvalError && (
                          <p className={`text-[10px] break-words ${isDark ? 'text-rose-400' : 'text-rose-600'}`}>
                            خطای اجرای استراتژی روی سرور: {item.lastEvalError}
                          </p>
                        )}
                        {item.lastSignalSummary && (
                          <p className={`text-[10px] truncate ${isDark ? 'text-amber-300/90' : 'text-amber-700'}`}>
                            آخرین سیگنال: {item.lastSignalSummary}
                          </p>
                        )}
                        {item.lastDeliverySummary && (
                          <p
                            className={`text-[10px] break-words font-medium ${
                              hasDeliveryErr
                                ? isDark ? 'text-rose-400' : 'text-rose-600'
                                : isDark ? 'text-emerald-400' : 'text-emerald-700'
                            }`}
                          >
                            نتیجه ارسال: {item.lastDeliverySummary}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'optimizer' && (
          <StrategyOptimizerTab
            isDark={isDark}
            activePair={activePair}
            activeTimeframe={activeTimeframe}
            strategyName={strategyName}
            script={script}
            detectedParams={detectedParams}
            settings={settings}
            onSettingsChange={onSettingsChange}
            channels={channels}
            serverTelegramConfigured={serverTelegramConfigured}
            onOpenTelegramSettings={() => setTab('alerts')}
            walletAddress={walletAddress}
            hasPremium={hasPremium}
            isVipLocked={isOptimizerVipLocked}
            tabScopeId={tabScopeId}
            onRequireAccess={() =>
              onRequireOptimizerAccess ? onRequireOptimizerAccess() : true
            }
            onRequireVipForCandles={() => {
              if (onRequireVipForCandles) onRequireVipForCandles();
            }}
            onApplyOptimizedCode={(nextCode, summaryLabel) => {
              onScriptChange(nextCode);
              setTempSavedNotice(`پارامترهای بهینه اعمال شد: ${summaryLabel}`);
              window.setTimeout(() => setTempSavedNotice(null), 4000);
            }}
          />
        )}
      </div>

      {/* Persistent Action Footer: Revert, Temporary Save, Save, Close */}
      <div
        className={`px-3 py-2.5 border-t shrink-0 flex items-center justify-between gap-2 flex-wrap ${
          isDark ? 'border-slate-800/90 bg-slate-900/70' : 'border-slate-200 bg-slate-100/90'
        }`}
      >
        <div className="flex items-center gap-1.5">
          {hasUnsavedDraftChanges && (
            <button
              type="button"
              onClick={handleRevertToBaseline}
              title="بازگردانی تغییرات به حالت قبل از ویرایش"
              className={`px-2 py-1.5 rounded-md border text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                isDark
                  ? 'border-slate-700 text-slate-300 hover:bg-slate-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              بازگردانی
            </button>
          )}
          <span className={`text-[10px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {isSavingScript
              ? 'در حال ذخیره...'
              : saveStatus === 'saved' || saveStatus === 'just_saved'
                ? 'ذخیره‌شده'
                : 'تغییرات زنده فعال'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleTemporarySave}
            className={`px-2.5 py-1.5 rounded-md border text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
              isDark
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
                : 'border-sky-500 bg-sky-50 text-sky-700 hover:bg-sky-100'
            }`}
          >
            ذخیره موقت
          </button>

          <button
            type="button"
            disabled={isSavingScript || isGuestLocked}
            title={isGuestLocked ? 'برای ذخیره دائمی ابتدا وارد حساب شوید' : 'ذخیره دائمی استراتژی'}
            onClick={() => void handlePermanentSave()}
            className={`px-3 py-1.5 rounded-md text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap disabled:opacity-50 ${
              isDark
                ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
            }`}
          >
            <Save className="w-3.5 h-3.5" />
            ذخیره
          </button>

          <button
            type="button"
            onClick={onClose}
            className={`px-2.5 py-1.5 rounded-md border text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
              isDark
                ? 'border-slate-700 bg-slate-950/60 text-slate-300 hover:bg-slate-800'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            بستن
          </button>
        </div>
      </div>
    </div>
  );
}
