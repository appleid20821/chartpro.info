import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Pause,
  Play,
  RefreshCw,
  Send,
  Shield,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import type { MarketPair } from '../types/market';
import type { DexPoolProfileData } from '../lib/dexLiquidityMath';
import type { ConnectedReadOnlyWallet } from './WalletNftModal';
import { buildPremiumFetchHeaders } from '../lib/accessApi';
import { formatAssetPrice, formatCompactUsd, truncateAddress } from '../lib/format';
import {
  LP_CHAIN_META,
  PROTOCOL_ORDER,
  SUPPORTED_LP_PROTOCOLS,
  detectProtocolFromPair,
  getProtocolDeployment,
  getSupportedChainsForProtocol,
  type SupportedLpChainId,
  type SupportedLpProtocolId,
} from '../lib/dexProtocols';
import { DEX_PLUS_REBALANCER_SOLIDITY } from '../lib/dexRebalanceContractTemplate';

interface PreparedTxStep {
  stepNumber: number;
  title: string;
  description: string;
  to: string;
  data: string;
  valueHex: string;
  chainIdHex: string;
  numericChainId: number;
  executableViaWallet: boolean;
}

interface AdminLpPositionRecord {
  id: string;
  createdAtMs: number;
  updatedAtMs: number;
  createdBy: string;
  protocol: SupportedLpProtocolId;
  chainId: SupportedLpChainId;
  poolAddress: string;
  displayPair: string;
  baseSymbol: string;
  quoteSymbol: string;
  token0Address: string;
  token1Address: string;
  token0Decimals: number;
  token1Decimals: number;
  feePips: number;
  tickSpacing: number;
  hooksAddress: string;
  ownerWallet: string;
  nftTokenId: string;
  onChainLiquidity: string;
  depositUsd: number;
  minPrice: number;
  maxPrice: number;
  tickLower: number;
  tickUpper: number;
  lastSpotPrice: number;
  lastCurrentTick: number | null;
  autoRebalanceEnabled: boolean;
  executionMode: 'wallet_one_click' | 'custom_vault';
  rangeWidthPct: number;
  triggerBufferPct: number;
  cooldownMinutes: number;
  maxSlippageBps: number;
  autoCompoundFees: boolean;
  health: 'in_range' | 'near_edge' | 'out_of_range_low' | 'out_of_range_high' | 'unknown';
  rebalanceReady: boolean;
  rebalanceReason: string;
  suggestedMinPrice: number | null;
  suggestedMaxPrice: number | null;
  suggestedTickLower: number | null;
  suggestedTickUpper: number | null;
  lastCheckedAtMs: number | null;
  lastRebalancedAtMs: number | null;
  rebalanceCount: number;
  lastTxHash: string | null;
}

interface RebalanceEventLog {
  id: string;
  ts: number;
  positionId: string;
  protocol: SupportedLpProtocolId;
  chainId: SupportedLpChainId;
  displayPair: string;
  kind: string;
  message: string;
  txHash?: string;
}

interface AdminDexRebalanceModalProps {
  isOpen: boolean;
  isAdmin: boolean;
  onClose: () => void;
  selectedPair: MarketPair;
  poolProfile: DexPoolProfileData | null;
  currentSpotPrice: number;
  minPrice: number;
  maxPrice: number;
  depositUsd: number;
  baseUsd: number;
  quoteUsd: number;
  connectedWallet: ConnectedReadOnlyWallet | null;
  onOpenWalletModal?: () => void;
}

type ModalTab = 'open' | 'positions' | 'vault';

function formatTimeShort(ts: number | null): string {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

function healthLabel(health: AdminLpPositionRecord['health']): { text: string; colorClass: string } {
  switch (health) {
    case 'in_range':
      return { text: 'داخل بازه · فعال', colorClass: 'text-emerald-600 dark:text-emerald-400' };
    case 'near_edge':
      return { text: 'نزدیک مرز بازه', colorClass: 'text-amber-600 dark:text-amber-400' };
    case 'out_of_range_low':
      return { text: 'خارج از بازه (زیر کف)', colorClass: 'text-rose-600 dark:text-rose-400' };
    case 'out_of_range_high':
      return { text: 'خارج از بازه (بالای سقف)', colorClass: 'text-rose-600 dark:text-rose-400' };
    default:
      return { text: 'نامشخص', colorClass: 'text-slate-500 dark:text-slate-400' };
  }
}

export function AdminDexRebalanceModal({
  isOpen,
  isAdmin,
  onClose,
  selectedPair,
  poolProfile,
  currentSpotPrice,
  minPrice,
  maxPrice,
  depositUsd,
  baseUsd,
  quoteUsd,
  connectedWallet,
  onOpenWalletModal,
}: AdminDexRebalanceModalProps) {
  const [activeTab, setActiveTab] = useState<ModalTab>('open');
  const [loadingState, setLoadingState] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Server state
  const [operatorEnvConfigured, setOperatorEnvConfigured] = useState(false);
  const [vaultContracts, setVaultContracts] = useState<Partial<Record<SupportedLpChainId, string>>>({});
  const [positions, setPositions] = useState<AdminLpPositionRecord[]>([]);
  const [logs, setLogs] = useState<RebalanceEventLog[]>([]);

  // Open LP + Auto-Rebalance Form State
  const detected = useMemo(() => detectProtocolFromPair(selectedPair), [selectedPair]);
  const [protocol, setProtocol] = useState<SupportedLpProtocolId>(detected.protocol);
  const [chainId, setChainId] = useState<SupportedLpChainId>(detected.chainId);
  const [token0Address, setToken0Address] = useState('');
  const [token1Address, setToken1Address] = useState('');
  const [token0Decimals, setToken0Decimals] = useState('18');
  const [token1Decimals, setToken1Decimals] = useState('6');
  const [hooksAddress, setHooksAddress] = useState('0x0000000000000000000000000000000000000000');
  const [feeTierPct, setFeeTierPct] = useState<number>(0.05);
  const [nftTokenIdInput, setNftTokenIdInput] = useState('');

  // Auto-Rebalance Policy Form State
  const [autoRebalanceEnabled, setAutoRebalanceEnabled] = useState(true);
  const [executionMode, setExecutionMode] = useState<'wallet_one_click' | 'custom_vault'>('wallet_one_click');
  const [rangeWidthPct, setRangeWidthPct] = useState('5');
  const [triggerBufferPct, setTriggerBufferPct] = useState('5');
  const [cooldownMinutes, setCooldownMinutes] = useState('15');
  const [maxSlippageBps, setMaxSlippageBps] = useState('50');
  const [autoCompoundFees, setAutoCompoundFees] = useState(true);

  // Prepared EVM Transaction Steps (Open LP or Rebalance)
  const [preparedSteps, setPreparedSteps] = useState<PreparedTxStep[]>([]);
  const [preparedMeta, setPreparedMeta] = useState<{
    mode: 'open' | 'rebalance';
    positionId?: string;
    note?: string | null;
    tickLower?: number;
    tickUpper?: number;
  } | null>(null);
  const [executingStepIdx, setExecutingStepIdx] = useState<number | null>(null);
  const [stepTxHashes, setStepTxHashes] = useState<Record<number, string>>({});
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Vault Contract Tab State
  const [vaultChainEdit, setVaultChainEdit] = useState<SupportedLpChainId>('base');
  const [vaultAddressEdit, setVaultAddressEdit] = useState('');
  const [copiedSolidity, setCopiedSolidity] = useState(false);

  // Sync defaults from DEX Plus active pool whenever modal opens
  useEffect(() => {
    if (!isOpen || !isAdmin) return;
    setProtocol(detected.protocol);
    setChainId(detected.chainId);
    setToken0Address(poolProfile?.token0 || selectedPair.baseAddress || '');
    setToken1Address(poolProfile?.token1 || selectedPair.quoteAddress || '');
    setToken0Decimals(String(poolProfile?.token0Decimals ?? 18));
    setToken1Decimals(String(poolProfile?.token1Decimals ?? 6));
    setFeeTierPct(poolProfile?.feeTierPct ?? selectedPair.feeTierPct ?? 0.05);
    const halfWidthPct =
      currentSpotPrice > 0 && maxPrice > minPrice
        ? Math.max(0.5, Math.min(50, (((maxPrice - minPrice) / 2) / currentSpotPrice) * 100))
        : 5;
    setRangeWidthPct(halfWidthPct.toFixed(1));
  }, [isOpen, isAdmin, detected, poolProfile, selectedPair, currentSpotPrice, minPrice, maxPrice]);

  // Keep selected chain valid when protocol switches
  const availableChainsForProtocol = useMemo(() => getSupportedChainsForProtocol(protocol), [protocol]);
  useEffect(() => {
    if (!availableChainsForProtocol.includes(chainId)) {
      setChainId(availableChainsForProtocol[0] ?? 'base');
    }
  }, [availableChainsForProtocol, chainId]);

  const deployment = useMemo(() => getProtocolDeployment(protocol, chainId), [protocol, chainId]);

  // Fetch admin DEX rebalance state
  const loadState = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingState(true);
    try {
      const headers = await buildPremiumFetchHeaders(connectedWallet?.address);
      const res = await fetch('/api/admin/dex-rebalance/state', { headers });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      setOperatorEnvConfigured(Boolean(data.operatorEnvConfigured));
      setVaultContracts(data.vaultContracts ?? {});
      setPositions(Array.isArray(data.positions) ? data.positions : []);
      setLogs(Array.isArray(data.logs) ? data.logs : []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطا در دریافت وضعیت اتو ریبالانس مدیر');
    } finally {
      setLoadingState(false);
    }
  }, [isAdmin, connectedWallet?.address]);

  useEffect(() => {
    if (isOpen && isAdmin) {
      setErrorMsg(null);
      setSuccessMsg(null);
      void loadState();
    }
  }, [isOpen, isAdmin, loadState]);

  useEffect(() => {
    setVaultAddressEdit(vaultContracts[vaultChainEdit] ?? '');
  }, [vaultChainEdit, vaultContracts]);

  // Strict admin guard — never render anything for non-admins
  if (!isOpen || !isAdmin) return null;

  const estimatedBaseAmount = currentSpotPrice > 0 ? baseUsd / currentSpotPrice : 0;
  const estimatedQuoteAmount = quoteUsd;

  const handlePrepareOpenTx = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setPreparedSteps([]);
    setStepTxHashes({});
    if (!connectedWallet?.address) {
      setErrorMsg('ابتدا کیف‌پول متامسک یا ربی مدیر را متصل کنید.');
      return;
    }

    setBusyAction('prepare_open');
    try {
      const headers = await buildPremiumFetchHeaders(connectedWallet.address);
      const res = await fetch('/api/admin/dex-rebalance/prepare-open', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          protocol,
          chainId,
          recipient: connectedWallet.address,
          token0Address: token0Address.trim(),
          token1Address: token1Address.trim(),
          token0Decimals: Number(token0Decimals) || 18,
          token1Decimals: Number(token1Decimals) || 6,
          amount0Human: estimatedBaseAmount,
          amount1Human: estimatedQuoteAmount,
          minPrice,
          maxPrice,
          spotPrice: currentSpotPrice,
          currentTick: poolProfile?.currentTick ?? 0,
          feeTierPct,
          maxSlippageBps: Number(maxSlippageBps) || 50,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'خطا در ساخت تراکنش');

      setPreparedSteps(Array.isArray(data.steps) ? data.steps : []);
      setPreparedMeta({
        mode: 'open',
        note: data.singletonNote ?? null,
        tickLower: data.tickLower,
        tickUpper: data.tickUpper,
      });
      setSuccessMsg(
        `تراکنش‌های ${SUPPORTED_LP_PROTOCOLS[protocol].name} روی ${LP_CHAIN_META[chainId].label} آماده امضا در کیف‌پول هستند.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطا در ساخت تراکنش باز کردن نقدینگی');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExecutePreparedStep = async (step: PreparedTxStep, idx: number) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!connectedWallet?.provider || !connectedWallet.address) {
      setErrorMsg('کیف‌پول امضاکننده متصل نیست. لطفاً MetaMask یا Rabby را وصل کنید.');
      return;
    }

    setExecutingStepIdx(idx);
    try {
      // Switch wallet chain automatically to match target protocol chain
      try {
        await connectedWallet.provider.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: step.chainIdHex }],
        });
      } catch (switchErr) {
        const code =
          switchErr && typeof switchErr === 'object' && 'code' in switchErr
            ? Number((switchErr as { code?: unknown }).code)
            : 0;
        if (code === 4001) {
          throw new Error('تغییر شبکه در کیف‌پول لغو شد.');
        }
      }

      const txHash = (await connectedWallet.provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: connectedWallet.address,
            to: step.to,
            data: step.data,
            value: step.valueHex,
          },
        ],
      })) as string;

      if (typeof txHash === 'string' && /^0x[a-fA-F0-9]{64}$/.test(txHash)) {
        setStepTxHashes((prev) => ({ ...prev, [idx]: txHash }));
        setSuccessMsg(`تراکنش مرحله ${step.stepNumber} ارسال شد: ${txHash.slice(0, 14)}...`);

        // If this was the final step of a rebalance, record confirmed txHash on the server
        if (preparedMeta?.mode === 'rebalance' && preparedMeta.positionId && idx === preparedSteps.length - 1) {
          const headers = await buildPremiumFetchHeaders(connectedWallet.address);
          await fetch(`/api/admin/dex-rebalance/positions/${encodeURIComponent(preparedMeta.positionId)}/record-tx`, {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ txHash }),
          });
          await loadState();
        }
      }
    } catch (err) {
      const msg =
        err && typeof err === 'object' && 'code' in err && Number((err as { code?: unknown }).code) === 4001
          ? 'ارسال تراکنش توسط شما در کیف‌پول لغو شد.'
          : err instanceof Error
            ? err.message
            : 'خطا در ارسال تراکنش از کیف‌پول';
      setErrorMsg(msg);
    } finally {
      setExecutingStepIdx(null);
    }
  };

  const handleSavePositionForAutoRebalance = async (txHashOverride?: string) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusyAction('save_position');
    try {
      const headers = await buildPremiumFetchHeaders(connectedWallet?.address);
      const res = await fetch('/api/admin/dex-rebalance/positions', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          protocol,
          chainId,
          poolAddress: selectedPair.pairAddress ?? '',
          displayPair: selectedPair.displayPair,
          baseSymbol: selectedPair.baseSymbol,
          quoteSymbol: selectedPair.quoteSymbol,
          token0Address: token0Address.trim(),
          token1Address: token1Address.trim(),
          token0Decimals: Number(token0Decimals) || 18,
          token1Decimals: Number(token1Decimals) || 6,
          feeTierPct,
          hooksAddress: hooksAddress.trim(),
          ownerWallet: connectedWallet?.address ?? '',
          nftTokenId: nftTokenIdInput.trim(),
          depositUsd,
          minPrice,
          maxPrice,
          spotPrice: currentSpotPrice,
          currentTick: poolProfile?.currentTick ?? 0,
          autoRebalanceEnabled,
          executionMode,
          rangeWidthPct: Number(rangeWidthPct) || 5,
          triggerBufferPct: Number(triggerBufferPct) || 5,
          cooldownMinutes: Number(cooldownMinutes) || 15,
          maxSlippageBps: Number(maxSlippageBps) || 50,
          autoCompoundFees,
          txHash: txHashOverride ?? stepTxHashes[preparedSteps.length - 1] ?? '',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'خطا در ثبت پوزیشن');

      setSuccessMsg('پوزیشن با قانون اتو ریبالانس در مانیتور اختصاصی مدیر ثبت شد.');
      setActiveTab('positions');
      await loadState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطا در ثبت پوزیشن اتو ریبالانس');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCheckPosition = async (posId: string) => {
    setErrorMsg(null);
    setBusyAction(`check_${posId}`);
    try {
      const headers = await buildPremiumFetchHeaders(connectedWallet?.address);
      const res = await fetch(`/api/admin/dex-rebalance/positions/${encodeURIComponent(posId)}/check`, {
        method: 'POST',
        headers,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'خطا در بررسی آن‌چین');
      await loadState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطا در بررسی آن‌چین');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleAutoRebalance = async (pos: AdminLpPositionRecord) => {
    setErrorMsg(null);
    setBusyAction(`toggle_${pos.id}`);
    try {
      const headers = await buildPremiumFetchHeaders(connectedWallet?.address);
      const res = await fetch(`/api/admin/dex-rebalance/positions/${encodeURIComponent(pos.id)}`, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoRebalanceEnabled: !pos.autoRebalanceEnabled }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'خطا در تغییر وضعیت');
      await loadState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطا در بروزرسانی وضعیت');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrepareRebalanceForPosition = async (pos: AdminLpPositionRecord) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusyAction(`rebal_${pos.id}`);
    try {
      const headers = await buildPremiumFetchHeaders(connectedWallet?.address);
      const res = await fetch(`/api/admin/dex-rebalance/positions/${encodeURIComponent(pos.id)}/prepare-rebalance`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient: connectedWallet?.address || pos.ownerWallet }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'خطا در آماده‌سازی ریبالانس');

      setPreparedSteps(Array.isArray(data.steps) ? data.steps : []);
      setStepTxHashes({});
      setPreparedMeta({
        mode: 'rebalance',
        positionId: pos.id,
        tickLower: data.position?.suggestedTickLower ?? pos.tickLower,
        tickUpper: data.position?.suggestedTickUpper ?? pos.tickUpper,
        note:
          (data.steps?.length ?? 0) === 0
            ? 'برای ساخت خودکار تراکنش برداشت NFT روی V3، شماره NFT Token ID پوزیشن را ثبت کنید یا از قرارداد اختصاصی Vault استفاده کنید.'
            : null,
      });
      setSuccessMsg(
        `بسته ریبالانس ${pos.displayPair} به بازه جدید آماده شد. تراکنش‌ها را به ترتیب در کیف‌پول امضا کنید.`
      );
      await loadState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطا در آماده‌سازی ریبالانس');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeletePosition = async (posId: string) => {
    setErrorMsg(null);
    setBusyAction(`del_${posId}`);
    try {
      const headers = await buildPremiumFetchHeaders(connectedWallet?.address);
      const res = await fetch(`/api/admin/dex-rebalance/positions/${encodeURIComponent(posId)}`, {
        method: 'DELETE',
        headers,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'خطا در حذف پوزیشن');
      await loadState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطا در حذف پوزیشن');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveVaultContract = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusyAction('save_vault');
    try {
      const headers = await buildPremiumFetchHeaders(connectedWallet?.address);
      const res = await fetch('/api/admin/dex-rebalance/vault-config', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chainId: vaultChainEdit,
          vaultAddress: vaultAddressEdit.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'خطا در ذخیره آدرس Vault');
      setVaultContracts(data.vaultContracts ?? {});
      setSuccessMsg(`آدرس قرارداد اختصاصی Vault برای شبکه ${LP_CHAIN_META[vaultChainEdit].label} ذخیره شد.`);
      await loadState();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطا در ذخیره قرارداد Vault');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopySolidity = async () => {
    try {
      await navigator.clipboard.writeText(DEX_PLUS_REBALANCER_SOLIDITY);
      setCopiedSolidity(true);
      window.setTimeout(() => setCopiedSolidity(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadSolidity = () => {
    const blob = new Blob([DEX_PLUS_REBALANCER_SOLIDITY], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'DexPlusAutoRebalancer.sol';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const protocolMeta = SUPPORTED_LP_PROTOCOLS[protocol];

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="پنل اختصاصی مدیران — باز کردن نقدینگی و اتو ریبالانس یونی‌سواپ و پنکیک‌سواپ"
    >
      <div className="w-full max-w-6xl max-h-[92vh] flex flex-col rounded-xl bg-white dark:bg-[#0E1420] border border-slate-200 dark:border-[#1E2636] shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100">
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 bg-slate-50 dark:bg-[#111622] border-b border-slate-200 dark:border-[#1E2636] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <Shield className="w-5 h-5 text-amber-500 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                مدیریت نقدینگی و اتو ریبالانس (فقط مدیران)
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Uniswap V3 · Uniswap V4 · PancakeSwap V3 · PancakeSwap Infinity
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {connectedWallet?.address ? (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-[11px] text-emerald-700 dark:text-emerald-400">
                <Wallet className="w-3.5 h-3.5" />
                <span dir="ltr" className="font-mono-num font-medium">
                  {truncateAddress(connectedWallet.address)}
                </span>
              </div>
            ) : (
              onOpenWalletModal && (
                <button
                  type="button"
                  onClick={onOpenWalletModal}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  <Wallet className="w-3.5 h-3.5" />
                  اتصال کیف‌پول مدیر
                </button>
              )
            )}

            <button
              type="button"
              onClick={() => void loadState()}
              disabled={loadingState}
              className="p-2 rounded-lg border border-slate-200 dark:border-[#1E2636] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white disabled:opacity-50"
              title="بروزرسانی وضعیت"
            >
              <RefreshCw className={`w-4 h-4 ${loadingState ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-500/40"
            >
              <X className="w-4 h-4" />
              بستن
            </button>
          </div>
        </header>

        {/* Tabs Navigation */}
        <div className="flex items-center gap-1 px-5 py-2 bg-white dark:bg-[#0B0F17] border-b border-slate-200 dark:border-[#1E2636] shrink-0 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('open')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              activeTab === 'open'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#141B29] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            باز کردن نقدینگی + تنظیم اتو ریبالانس
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('positions')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              activeTab === 'positions'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#141B29] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            پوزیشن‌های فعال و مانیتور ({positions.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('vault')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              activeTab === 'vault'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#141B29] hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            قرارداد اختصاصی Vault (Solidity)
          </button>
        </div>

        {/* Inline Feedback Banners */}
        {(errorMsg || successMsg) && (
          <div className="px-5 pt-3 shrink-0 space-y-2">
            {errorMsg && (
              <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300">
                <span className="inline-flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  {errorMsg}
                </span>
                <button type="button" onClick={() => setErrorMsg(null)} className="p-0.5 hover:opacity-75">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {successMsg && (
              <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300">
                <span className="inline-flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  {successMsg}
                </span>
                <button type="button" onClick={() => setSuccessMsg(null)} className="p-0.5 hover:opacity-75">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Scrollable Tab Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* TAB 1: Open LP + Auto-Rebalance Setup */}
          {activeTab === 'open' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left/Right Main Config Column (7 cols) */}
              <div className="lg:col-span-7 space-y-4">
                {/* 1. Strict 4-Protocol Selector */}
                <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#111622] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      ۱. انتخاب پروتکل دکس (فقط یونی‌سواپ و پنکیک‌سواپ)
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {protocolMeta.architecture === 'v3_nft'
                        ? 'معماری V3 NFT'
                        : protocolMeta.architecture === 'v4_singleton'
                          ? 'معماری V4 Singleton + Hooks'
                          : 'معماری Infinity Vault + CL'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {PROTOCOL_ORDER.map((pid) => {
                      const meta = SUPPORTED_LP_PROTOCOLS[pid];
                      const active = protocol === pid;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => {
                            setProtocol(pid);
                            setPreparedSteps([]);
                          }}
                          className={`px-3 py-2.5 rounded-lg border text-xs font-semibold transition-colors text-center whitespace-nowrap ${
                            active
                              ? meta.family === 'uniswap'
                                ? 'border-pink-500 bg-pink-600 text-white'
                                : 'border-cyan-500 bg-cyan-600 text-white'
                              : 'border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-slate-400'
                          }`}
                        >
                          {meta.name}
                        </button>
                      );
                    })}
                  </div>

                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{protocolMeta.descriptionFa}</p>

                  {/* Chain & Fee Tier */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">شبکه بلاکچین</span>
                      <select
                        value={chainId}
                        onChange={(e) => {
                          setChainId(e.target.value as SupportedLpChainId);
                          setPreparedSteps([]);
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                      >
                        {availableChainsForProtocol.map((cid) => (
                          <option key={cid} value={cid}>
                            {LP_CHAIN_META[cid].label} (Chain #{LP_CHAIN_META[cid].numericChainId})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">تایر کارمزد (Fee Tier)</span>
                      <select
                        value={String(feeTierPct)}
                        onChange={(e) => setFeeTierPct(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs font-mono-num font-medium text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                      >
                        {protocolMeta.feeTiersBps.map((tier) => (
                          <option key={tier.feePips} value={tier.feePips / 10000}>
                            {tier.label} (TickSpacing: {tier.tickSpacing})
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {/* Canonical Contract Addresses for Chosen Protocol + Chain */}
                  {deployment && (
                    <div className="pt-2 border-t border-slate-200/80 dark:border-[#1E2636] grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-white dark:bg-[#0B0F17] border border-slate-200/70 dark:border-[#1E2636]">
                        <span className="text-slate-500">PositionManager</span>
                        <a
                          href={`${deployment.explorerUrl}/address/${deployment.positionManager}`}
                          target="_blank"
                          rel="noreferrer"
                          dir="ltr"
                          className="inline-flex items-center gap-1 font-mono-num text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          {truncateAddress(deployment.positionManager)}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-white dark:bg-[#0B0F17] border border-slate-200/70 dark:border-[#1E2636]">
                        <span className="text-slate-500">
                          {deployment.poolManager ? 'PoolManager' : 'Router'}
                        </span>
                        <a
                          href={`${deployment.explorerUrl}/address/${deployment.poolManager ?? deployment.router}`}
                          target="_blank"
                          rel="noreferrer"
                          dir="ltr"
                          className="inline-flex items-center gap-1 font-mono-num text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          {truncateAddress(deployment.poolManager ?? deployment.router)}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                  )}
                </div>

                {/* 2. Pool Tokens & Synced Range from DEX Plus Chart */}
                <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#111622] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      ۲. مشخصات استخر و بازه انتخاب‌شده از چارت دکس پلاس
                    </span>
                    <span dir="ltr" className="text-xs font-mono-num font-bold text-emerald-600 dark:text-emerald-400">
                      {selectedPair.displayPair} · ${formatAssetPrice(currentSpotPrice)}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="px-3 py-2 rounded-lg bg-white dark:bg-[#0B0F17] border border-slate-200/80 dark:border-[#1E2636]">
                      <div className="text-[10px] text-amber-600 dark:text-amber-400">کف بازه (Min)</div>
                      <div dir="ltr" className="font-mono-num font-bold mt-0.5 text-right">
                        ${formatAssetPrice(minPrice)}
                      </div>
                    </div>
                    <div className="px-3 py-2 rounded-lg bg-white dark:bg-[#0B0F17] border border-slate-200/80 dark:border-[#1E2636]">
                      <div className="text-[10px] text-emerald-600 dark:text-emerald-400">سقف بازه (Max)</div>
                      <div dir="ltr" className="font-mono-num font-bold mt-0.5 text-right">
                        ${formatAssetPrice(maxPrice)}
                      </div>
                    </div>
                    <div className="px-3 py-2 rounded-lg bg-white dark:bg-[#0B0F17] border border-slate-200/80 dark:border-[#1E2636]">
                      <div className="text-[10px] text-slate-500">مبلغ نقدینگی</div>
                      <div dir="ltr" className="font-mono-num font-bold mt-0.5 text-right">
                        {formatCompactUsd(depositUsd)}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-500">
                        آدرس قرارداد {selectedPair.baseSymbol} (Token0 · {estimatedBaseAmount.toFixed(5)})
                      </span>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          dir="ltr"
                          value={token0Address}
                          onChange={(e) => setToken0Address(e.target.value)}
                          placeholder="0x..."
                          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-[11px] font-mono-num focus:outline-none focus:border-emerald-500"
                        />
                        <input
                          type="number"
                          dir="ltr"
                          value={token0Decimals}
                          onChange={(e) => setToken0Decimals(e.target.value)}
                          className="w-14 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-[11px] font-mono-num text-center"
                          title="Decimals"
                        />
                      </div>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-500">
                        آدرس قرارداد {selectedPair.quoteSymbol} (Token1 · ${estimatedQuoteAmount.toFixed(2)})
                      </span>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          dir="ltr"
                          value={token1Address}
                          onChange={(e) => setToken1Address(e.target.value)}
                          placeholder="0x..."
                          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-[11px] font-mono-num focus:outline-none focus:border-emerald-500"
                        />
                        <input
                          type="number"
                          dir="ltr"
                          value={token1Decimals}
                          onChange={(e) => setToken1Decimals(e.target.value)}
                          className="w-14 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-[11px] font-mono-num text-center"
                          title="Decimals"
                        />
                      </div>
                    </label>
                  </div>

                  {(protocol === 'uniswap_v4' || protocol === 'pancakeswap_infinity') && (
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-500">
                        آدرس قرارداد Hook (برای استخرهای بدون هوک روی 0x000...000 بگذارید)
                      </span>
                      <input
                        type="text"
                        dir="ltr"
                        value={hooksAddress}
                        onChange={(e) => setHooksAddress(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-[11px] font-mono-num focus:outline-none focus:border-emerald-500"
                      />
                    </label>
                  )}

                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-500">
                      شماره NFT Token ID (اختیاری — اگر پوزیشن را قبلاً باز کرده‌اید برای اتصال به اتو ریبالانس وارد کنید)
                    </span>
                    <input
                      type="text"
                      dir="ltr"
                      value={nftTokenIdInput}
                      onChange={(e) => setNftTokenIdInput(e.target.value)}
                      placeholder="مثلاً 1849203"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs font-mono-num focus:outline-none focus:border-emerald-500"
                    />
                  </label>
                </div>
              </div>

              {/* Right Column: Auto-Rebalance Rules + Actions (5 cols) */}
              <div className="lg:col-span-5 space-y-4">
                <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#111622] space-y-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      ۳. قوانین اتو ریبالانس (Auto-Rebalance)
                    </span>
                    <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoRebalanceEnabled}
                        onChange={(e) => setAutoRebalanceEnabled(e.target.checked)}
                        className="accent-emerald-500"
                      />
                      <span className="font-medium text-emerald-600 dark:text-emerald-400">فعال</span>
                    </label>
                  </div>

                  {/* Execution Mode */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setExecutionMode('wallet_one_click')}
                      className={`px-2.5 py-2 rounded-lg border text-[11px] font-semibold transition-colors ${
                        executionMode === 'wallet_one_click'
                          ? 'border-emerald-500 bg-emerald-600 text-white'
                          : 'border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      امضای ۱-کلیک کیف‌پول
                    </button>
                    <button
                      type="button"
                      onClick={() => setExecutionMode('custom_vault')}
                      className={`px-2.5 py-2 rounded-lg border text-[11px] font-semibold transition-colors ${
                        executionMode === 'custom_vault'
                          ? 'border-amber-500 bg-amber-500 text-slate-950'
                          : 'border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      قرارداد اختصاصی Vault
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-500">عرض بازه جدید (±%)</span>
                      <input
                        type="number"
                        step="0.5"
                        dir="ltr"
                        value={rangeWidthPct}
                        onChange={(e) => setRangeWidthPct(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs font-mono-num font-semibold"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-500">حاشیه هشدار مرز (%)</span>
                      <input
                        type="number"
                        step="1"
                        dir="ltr"
                        value={triggerBufferPct}
                        onChange={(e) => setTriggerBufferPct(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs font-mono-num font-semibold"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-500">تاخیر Cooldown (دقیقه)</span>
                      <input
                        type="number"
                        min={1}
                        dir="ltr"
                        value={cooldownMinutes}
                        onChange={(e) => setCooldownMinutes(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs font-mono-num font-semibold"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-500">سقف اسلیپیج (bps · 50=0.5%)</span>
                      <input
                        type="number"
                        min={5}
                        max={1500}
                        dir="ltr"
                        value={maxSlippageBps}
                        onChange={(e) => setMaxSlippageBps(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs font-mono-num font-semibold"
                      />
                    </label>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoCompoundFees}
                      onChange={(e) => setAutoCompoundFees(e.target.checked)}
                      className="accent-emerald-500"
                    />
                    <span>ترکیب خودکار کارمزدها (Auto-Compound Fees) هنگام ریبالانس</span>
                  </label>

                  {/* Primary Action Buttons */}
                  <div className="pt-2 space-y-2">
                    <button
                      type="button"
                      onClick={() => void handlePrepareOpenTx()}
                      disabled={busyAction !== null}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold transition-colors"
                    >
                      <Send className="w-4 h-4" />
                      {busyAction === 'prepare_open'
                        ? 'در حال ساخت تراکنش آن‌چین...'
                        : `آماده‌سازی تراکنش باز کردن نقدینگی (${protocolMeta.shortName})`}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleSavePositionForAutoRebalance()}
                      disabled={busyAction !== null}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-[#263147] bg-white dark:bg-[#0B0F17] hover:border-emerald-500/60 text-xs font-semibold text-slate-800 dark:text-slate-200 transition-colors"
                    >
                      <Check className="w-4 h-4 text-emerald-500" />
                      ثبت در مانیتور اتو ریبالانس مدیر
                    </button>
                  </div>
                </div>

                {/* Prepared Transaction Execution Queue */}
                {preparedSteps.length > 0 && (
                  <div className="p-4 rounded-xl border border-emerald-500/40 bg-emerald-500/5 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                        مراحل امضا و ارسال به بلاکچین ({preparedSteps.length} مرحله)
                      </span>
                      {preparedMeta?.tickLower !== undefined && preparedMeta?.tickUpper !== undefined && (
                        <span dir="ltr" className="text-[11px] font-mono-num text-slate-500">
                          Ticks [{preparedMeta.tickLower}, {preparedMeta.tickUpper}]
                        </span>
                      )}
                    </div>

                    {preparedMeta?.note && (
                      <p className="text-[11px] leading-relaxed text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2.5">
                        {preparedMeta.note}
                      </p>
                    )}

                    <div className="space-y-2">
                      {preparedSteps.map((step, idx) => {
                        const txHash = stepTxHashes[idx];
                        return (
                          <div
                            key={`${step.stepNumber}-${step.to}`}
                            className="p-2.5 rounded-lg bg-white dark:bg-[#0B0F17] border border-slate-200 dark:border-[#1E2636] flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                {step.stepNumber}. {step.title}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {step.description}
                              </div>
                              {txHash && (
                                <a
                                  href={`${LP_CHAIN_META[chainId].explorerUrl}/tx/${txHash}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  dir="ltr"
                                  className="inline-flex items-center gap-1 text-[10px] font-mono-num text-emerald-600 dark:text-emerald-400 hover:underline mt-0.5"
                                >
                                  Tx: {truncateAddress(txHash)}
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => void handleExecutePreparedStep(step, idx)}
                              disabled={executingStepIdx !== null}
                              className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                                txHash
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/35'
                                  : 'bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50'
                              }`}
                            >
                              {executingStepIdx === idx
                                ? 'در انتظار امضا...'
                                : txHash
                                  ? 'ارسال شد'
                                  : 'امضا در کیف‌پول'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: Active Tracked Positions & Live Monitor */}
          {activeTab === 'positions' && (
            <div className="space-y-4">
              {preparedSteps.length > 0 && preparedMeta?.mode === 'rebalance' && (
                <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-amber-700 dark:text-amber-300">
                      بسته تراکنش‌های ریبالانس آماده امضا
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreparedSteps([])}
                      className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    >
                      بستن
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {preparedSteps.map((step, idx) => (
                      <div
                        key={step.stepNumber}
                        className="p-2.5 rounded-lg bg-white dark:bg-[#0B0F17] border border-slate-200 dark:border-[#1E2636] flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">{step.title}</div>
                          <div className="text-[11px] text-slate-500 truncate">{step.description}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleExecutePreparedStep(step, idx)}
                          disabled={executingStepIdx !== null}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold whitespace-nowrap shrink-0"
                        >
                          {executingStepIdx === idx ? 'در انتظار امضا...' : 'امضا و اجرا'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {positions.length === 0 ? (
                <div className="py-14 text-center rounded-xl border border-dashed border-slate-300 dark:border-[#263147] space-y-2.5">
                  <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                    هنوز پوزیشن نقدینگی فعالی ثبت نشده است
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    از تب «باز کردن نقدینگی» استخر Uniswap V3/V4 یا PancakeSwap V3/Infinity را باز یا ثبت کنید تا مانیتور ۴۵ ثانیه‌ای فعال شود.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('open')}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                  >
                    ساخت اولین پوزیشن
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-[#1E2636]">
                  <table className="w-full min-w-[920px] text-xs text-right border-collapse">
                    <thead className="bg-slate-100/90 dark:bg-[#111622] border-b border-slate-200 dark:border-[#1E2636] text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="py-2.5 px-3 font-medium">استخر و پروتکل</th>
                        <th className="py-2.5 px-3 font-medium text-left">بازه فعلی / قیمت لحظه‌ای</th>
                        <th className="py-2.5 px-3 font-medium">وضعیت مانیتور</th>
                        <th className="py-2.5 px-3 font-medium">قانون اتو ریبالانس</th>
                        <th className="py-2.5 px-3 font-medium text-left">عملیات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-[#1E2636]">
                      {positions.map((pos) => {
                        const h = healthLabel(pos.health);
                        const pMeta = SUPPORTED_LP_PROTOCOLS[pos.protocol];
                        return (
                          <tr key={pos.id} className="hover:bg-slate-50 dark:hover:bg-[#141B29]">
                            <td className="py-3 px-3">
                              <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                                <span dir="ltr" className="font-mono-num">
                                  {pos.displayPair}
                                </span>
                                {pos.nftTokenId && (
                                  <span dir="ltr" className="text-[10px] font-mono-num text-slate-400">
                                    #{pos.nftTokenId}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                {pMeta.name} · {LP_CHAIN_META[pos.chainId].label} ·{' '}
                                <span dir="ltr" className="font-mono-num">
                                  {(pos.feePips / 10000).toFixed(2)}%
                                </span>
                              </div>
                            </td>

                            <td className="py-3 px-3 text-left font-mono-num tabular-nums" dir="ltr">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                ${formatAssetPrice(pos.lastSpotPrice)}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                [${formatAssetPrice(pos.minPrice)} — ${formatAssetPrice(pos.maxPrice)}]
                              </div>
                            </td>

                            <td className="py-3 px-3">
                              <div className={`font-semibold ${h.colorClass}`}>{h.text}</div>
                              <div className="text-[10px] text-slate-400 mt-0.5">
                                بررسی: {formatTimeShort(pos.lastCheckedAtMs)} · تعداد ریبالانس: {pos.rebalanceCount}
                              </div>
                            </td>

                            <td className="py-3 px-3">
                              <div className="text-slate-800 dark:text-slate-200 font-medium">
                                ±{pos.rangeWidthPct}% · حاشیه {pos.triggerBufferPct}% · تاخیر {pos.cooldownMinutes}m
                              </div>
                              <div className="text-[10px] text-slate-400 mt-0.5">
                                {pos.executionMode === 'custom_vault' ? 'حالت قرارداد Vault' : 'حالت ۱-کلیک کیف‌پول'} · اسلیپیج{' '}
                                {(pos.maxSlippageBps / 100).toFixed(2)}%
                              </div>
                            </td>

                            <td className="py-3 px-3 text-left whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleCheckPosition(pos.id)}
                                  disabled={busyAction !== null}
                                  className="p-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400"
                                  title="بررسی لحظه‌ای آن‌چین"
                                >
                                  <RefreshCw
                                    className={`w-3.5 h-3.5 ${busyAction === `check_${pos.id}` ? 'animate-spin' : ''}`}
                                  />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => void handleToggleAutoRebalance(pos)}
                                  disabled={busyAction !== null}
                                  className={`p-1.5 rounded-lg border ${
                                    pos.autoRebalanceEnabled
                                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                      : 'border-slate-200 dark:border-[#1E2636] text-slate-500'
                                  }`}
                                  title={pos.autoRebalanceEnabled ? 'توقف اتو ریبالانس' : 'فعال‌سازی اتو ریبالانس'}
                                >
                                  {pos.autoRebalanceEnabled ? (
                                    <Pause className="w-3.5 h-3.5" />
                                  ) : (
                                    <Play className="w-3.5 h-3.5" />
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => void handlePrepareRebalanceForPosition(pos)}
                                  disabled={busyAction !== null}
                                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
                                    pos.rebalanceReady
                                      ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                                      : 'border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-400 hover:bg-blue-500/20'
                                  }`}
                                >
                                  ریبالانس
                                </button>

                                <button
                                  type="button"
                                  onClick={() => void handleDeletePosition(pos.id)}
                                  disabled={busyAction !== null}
                                  className="p-1.5 rounded-lg border border-slate-200 dark:border-[#1E2636] text-slate-400 hover:text-rose-600 hover:border-rose-500/40"
                                  title="حذف پوزیشن از لیست"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Activity Logs */}
              {logs.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300">گزارش رویدادهای اخیر</h3>
                  <div className="rounded-xl border border-slate-200 dark:border-[#1E2636] divide-y divide-slate-200/70 dark:divide-[#1E2636] max-h-48 overflow-y-auto bg-slate-50/50 dark:bg-[#0B0F17]">
                    {logs.slice(0, 20).map((log) => (
                      <div key={log.id} className="px-3.5 py-2 flex items-center justify-between gap-3 text-[11px]">
                        <div className="min-w-0 truncate">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {log.displayPair}
                          </span>
                          <span className="mx-1.5 text-slate-400">·</span>
                          <span className="text-slate-600 dark:text-slate-400">{log.message}</span>
                        </div>
                        <span dir="ltr" className="font-mono-num text-[10px] text-slate-400 shrink-0">
                          {formatTimeShort(log.ts)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: Custom Non-Custodial Atomic Rebalance Vault Contract */}
          {activeTab === 'vault' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 space-y-4">
                <div className="p-4 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-slate-50/70 dark:bg-[#111622] space-y-3">
                  <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                    تنظیم آدرس قرارداد اختصاصی DexPlusAutoRebalancer
                  </h3>
                  <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    پس از دیپلوی قرارداد Solidity روی Testnet یا Mainnet، آدرس قرارداد هر شبکه را اینجا ذخیره کنید.
                    در این معماری فقط کیف‌پول مالک (Owner) اجازه برداشت اصل سرمایه را دارد و اپراتور سرور فقط مجاز به ریبالانس داخل همان استخرهای Uniswap V3/V4 و PancakeSwap V3/Infinity است.
                  </p>

                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-500">شبکه</span>
                    <select
                      value={vaultChainEdit}
                      onChange={(e) => setVaultChainEdit(e.target.value as SupportedLpChainId)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs font-medium"
                    >
                      {(Object.keys(LP_CHAIN_META) as SupportedLpChainId[]).map((cid) => (
                        <option key={cid} value={cid}>
                          {LP_CHAIN_META[cid].label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-500">آدرس قرارداد Vault دیپلوی‌شده (0x...)</span>
                    <input
                      type="text"
                      dir="ltr"
                      value={vaultAddressEdit}
                      onChange={(e) => setVaultAddressEdit(e.target.value)}
                      placeholder="0x..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0B0F17] text-xs font-mono-num focus:outline-none focus:border-emerald-500"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => void handleSaveVaultContract()}
                    disabled={busyAction !== null}
                    className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
                  >
                    ذخیره آدرس قرارداد Vault
                  </button>

                  <div className="pt-2 border-t border-slate-200/80 dark:border-[#1E2636] space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">وضعیت کلید اپراتور سرور (.env):</span>
                      <span
                        className={
                          operatorEnvConfigured
                            ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }
                      >
                        {operatorEnvConfigured ? 'تنظیم شده در سرور' : 'تنظیم نشده (حالت دستی/۱-کلیک)'}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-400 leading-relaxed">
                      برای امنیت کامل، هیچ کلید خصوصی در رابط کاربری سایت دریافت یا ذخیره نمی‌شود و صرفاً از متغیر محیطی{' '}
                      <code dir="ltr" className="font-mono-num">
                        DEX_REBALANCE_OPERATOR_KEY
                      </code>{' '}
                      در سرور خوانده می‌شود.
                    </p>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-7 flex flex-col rounded-xl border border-slate-200 dark:border-[#1E2636] bg-[#0B0F17] overflow-hidden">
                <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[#111622] border-b border-[#1E2636]">
                  <span className="inline-flex items-center gap-1.5 text-xs font-mono-num text-slate-200">
                    <Code2 className="w-4 h-4 text-emerald-400" />
                    DexPlusAutoRebalancer.sol
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCopySolidity()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#1A2233] hover:bg-[#243047] text-[11px] text-slate-200"
                    >
                      {copiedSolidity ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedSolidity ? 'کپی شد' : 'کپی کد'}
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadSolidity}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-[11px] text-white"
                    >
                      <Download className="w-3.5 h-3.5" />
                      دانلود .sol
                    </button>
                  </div>
                </div>
                <pre
                  dir="ltr"
                  className="p-4 text-[11px] leading-relaxed font-mono-num text-slate-300 overflow-auto max-h-[460px] text-left"
                >
                  {DEX_PLUS_REBALANCER_SOLIDITY}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
