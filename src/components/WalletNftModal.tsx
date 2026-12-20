import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Unplug,
  Wallet,
  X,
} from 'lucide-react';
import {
  EVM_ADDRESS_RE,
  connectReadOnlyWallet,
  discoverEvmWallets,
  formatWalletConnectError,
  safeHttpsUrl,
  type DetectedEvmWallet,
  type Eip1193Provider,
  type WalletBrand,
} from '../lib/evmWallet';
import type { WalletNftItem, WalletNftsResponse } from '../types/nft';

export interface ConnectedReadOnlyWallet {
  address: string;
  walletName: string;
  brand: WalletBrand | 'manual';
  provider: Eip1193Provider | null;
}

interface WalletNftModalProps {
  isOpen: boolean;
  onClose: () => void;
  connectedWallet: ConnectedReadOnlyWallet | null;
  onWalletConnected: (wallet: ConnectedReadOnlyWallet) => void;
  onWalletDisconnected: () => void;
}

const CHAIN_TABS: { id: string; label: string }[] = [
  { id: 'all', label: 'همه شبکه‌ها' },
  { id: 'ethereum', label: 'Ethereum' },
  { id: 'optimism', label: 'Optimism' },
  { id: 'base', label: 'Base' },
  { id: 'arbitrum', label: 'Arbitrum' },
  { id: 'polygon', label: 'Polygon' },
  { id: 'zksync', label: 'zkSync' },
  { id: 'scroll', label: 'Scroll' },
  { id: 'avalanche', label: 'Avalanche' },
  { id: 'blast', label: 'Blast' },
  { id: 'mantle', label: 'Mantle' },
  { id: 'celo', label: 'Celo' },
  { id: 'unichain', label: 'Unichain' },
  { id: 'ink', label: 'Ink' },
];

function shortAddr(addr: string): string {
  if (addr.length < 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function WalletBrandBadge({ brand }: { brand: WalletBrand | 'manual' }) {
  if (brand === 'rabby') {
    return (
      <span className="w-8 h-8 rounded-xl bg-indigo-600/15 border border-indigo-500/35 flex items-center justify-center shrink-0">
        <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M18.8 11.4c-.5-2.6-2.9-4.5-6-4.5-2.1 0-3.9.9-5 2.3-.9-1.9-2.2-3.5-3.4-3.7-.7-.1-1.1.5-.8 1.5.3 1.1 1.1 2.4 1.9 3.4-.5.9-.8 1.9-.8 3 0 2.7 2.2 4.6 5.8 4.6h6.1c1.7 0 2.9-1.1 2.9-2.6 0-1.2-.8-2.2-1.8-2.5.8-.3 1.3-.9 1.1-1.5Z"
            fill="#8697FF"
          />
          <circle cx="15.3" cy="12.2" r="1.1" fill="#101521" />
        </svg>
      </span>
    );
  }
  if (brand === 'metamask') {
    return (
      <span className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center shrink-0">
        <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M20.5 3.5L13.3 8.9l1.3-3.2L20.5 3.5Z" fill="#E17726" />
          <path d="M3.5 3.5l7.1 5.5-1.2-3.3L3.5 3.5Z" fill="#E27625" />
          <path d="M17.9 15.8l-1.9 2.9 4.1 1.1 1.2-3.9-3.4-.1Z" fill="#E27625" />
          <path d="M2.7 15.9l1.2 3.9 4.1-1.1-1.9-2.9-3.4.1Z" fill="#E27625" />
          <path d="M7.8 10.9l-1.1 1.7 4 .2-.1-4.3-2.8 2.4Z" fill="#E27625" />
          <path d="M16.2 10.9l-2.9-2.5-.1 4.4 4.1-.2-1.1-1.7Z" fill="#E27625" />
          <path d="M8 18.7l2.4-1.2-2.1-1.6-.3 2.8Z" fill="#D5BFB2" />
          <path d="M13.6 17.5l2.4 1.2-.3-2.8-2.1 1.6Z" fill="#D5BFB2" />
        </svg>
      </span>
    );
  }
  return (
    <span className="w-8 h-8 rounded-xl bg-blue-600/15 border border-blue-500/30 flex items-center justify-center text-blue-500 shrink-0">
      <Wallet className="w-4 h-4" />
    </span>
  );
}

function NftCardImage({ nft }: { nft: WalletNftItem }) {
  const [failed, setFailed] = useState(false);
  const safeSrc = safeHttpsUrl(nft.imageUrl);

  if (!safeSrc || failed) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-slate-100 to-slate-200 dark:from-[#131B2C] dark:to-[#0C111C] p-3 text-center">
        <ImageIcon className="w-7 h-7 text-slate-400 dark:text-slate-600" />
        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 truncate max-w-full">
          {nft.symbol || nft.collectionName}
        </span>
        <span dir="ltr" className="text-[10px] font-mono-num text-slate-400 truncate max-w-full">
          #{nft.tokenId.length > 10 ? `${nft.tokenId.slice(0, 8)}…` : nft.tokenId}
        </span>
      </div>
    );
  }

  return (
    <img
      src={safeSrc}
      alt={nft.name}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
    />
  );
}

export function WalletNftModal({
  isOpen,
  onClose,
  connectedWallet,
  onWalletConnected,
  onWalletDisconnected,
}: WalletNftModalProps) {
  const [detectedWallets, setDetectedWallets] = useState<DetectedEvmWallet[]>([]);
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [manualAddress, setManualAddress] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);

  const [selectedChain, setSelectedChain] = useState<string>('all');
  const [standardFilter, setStandardFilter] = useState<'all' | 'ERC-721' | 'ERC-1155'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [nftData, setNftData] = useState<WalletNftsResponse | null>(null);
  const [isLoadingNfts, setIsLoadingNfts] = useState(false);
  const [nftError, setNftError] = useState<string | null>(null);
  const [selectedNft, setSelectedNft] = useState<WalletNftItem | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Discover Rabby, MetaMask & other EIP-6963 wallets while modal is open
  useEffect(() => {
    if (!isOpen) return;
    const stop = discoverEvmWallets((list) => setDetectedWallets(list));
    return stop;
  }, [isOpen]);

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedNft) setSelectedNft(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [isOpen, onClose, selectedNft]);

  // Fetch NFTs via read-only backend endpoint whenever wallet address or chain filter changes
  const fetchWalletNfts = useCallback(
    async (address: string, chain: string, forceRefresh = false) => {
      setIsLoadingNfts(true);
      setNftError(null);
      try {
        const qs = new URLSearchParams({
          address,
          chain,
          ...(forceRefresh ? { refresh: '1' } : {}),
        });
        const res = await fetch(`/api/wallet/nfts?${qs.toString()}`);
        const json = (await res.json().catch(() => ({}))) as WalletNftsResponse & {
          error?: string;
        };
        if (!res.ok) {
          throw new Error(json.error || `خطا در دریافت NFTها (HTTP ${res.status})`);
        }
        setNftData(json);
      } catch (err) {
        setNftError(err instanceof Error ? err.message : 'خطا در دریافت لیست NFTها');
      } finally {
        setIsLoadingNfts(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!isOpen || !connectedWallet?.address) return;
    void fetchWalletNfts(connectedWallet.address, selectedChain, false);
  }, [isOpen, connectedWallet?.address, selectedChain, fetchWalletNfts]);

  const handleConnectWallet = async (wallet: DetectedEvmWallet) => {
    setConnectingId(wallet.id);
    setConnectError(null);
    try {
      const { address } = await connectReadOnlyWallet(wallet.provider);
      setSelectedNft(null);
      setSelectedChain('all');
      onWalletConnected({
        address,
        walletName: wallet.name,
        brand: wallet.brand,
        provider: wallet.provider,
      });
    } catch (err) {
      setConnectError(formatWalletConnectError(err));
    } finally {
      setConnectingId(null);
    }
  };

  const handleInspectManualAddress = () => {
    const trimmed = manualAddress.trim();
    if (!EVM_ADDRESS_RE.test(trimmed)) {
      setManualError('آدرس نامعتبر است. آدرس EVM باید با 0x شروع شود و ۴۲ کاراکتر باشد.');
      return;
    }
    setManualError(null);
    setConnectError(null);
    setSelectedNft(null);
    setSelectedChain('all');
    onWalletConnected({
      address: trimmed,
      walletName: 'نمایش فقط‌خواندنی با آدرس',
      brand: 'manual',
      provider: null,
    });
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    } catch {
      // ignore clipboard restriction
    }
  };

  const filteredNfts = useMemo(() => {
    const items = nftData?.nfts ?? [];
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (standardFilter !== 'all' && item.standard !== standardFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.collectionName.toLowerCase().includes(q) ||
        item.contractAddress.toLowerCase().includes(q) ||
        item.tokenId.toLowerCase().includes(q) ||
        item.chainLabel.toLowerCase().includes(q)
      );
    });
  }, [nftData?.nfts, standardFilter, searchQuery]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/75 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="wallet-nft-modal-title"
        className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#0E131E] shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-200 dark:border-[#1E2636] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-indigo-600/15 border border-indigo-500/30 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
              <Wallet className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  id="wallet-nft-modal-title"
                  className="text-sm font-bold text-slate-900 dark:text-white"
                >
                  اتصال ولت دکس و نمایش NFTها
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/12 border border-emerald-500/25 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="w-3 h-3" />
                  فقط خواندنی (Read-Only)
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                پشتیبانی از Rabby Wallet، MetaMask و سایر ولت‌های EVM — بدون نیاز به امضا یا دسترسی تراکنش
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="بستن پنجره ولت"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#192234] transition-colors shrink-0"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Read-Only Security Guarantee Strip */}
        <div className="px-5 py-2.5 bg-emerald-500/8 border-b border-emerald-500/15 flex items-center gap-2 text-[11px] text-emerald-800 dark:text-emerald-200 shrink-0">
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>
            این اتصال <strong>صرفاً آدرس عمومی ولت (0x)</strong> را می‌خواند تا لیست NFTهای شما را نمایش دهد. هیچ درخواست امضای پیام (Sign)، تایید خرج‌کرد (Approve) یا ارسال تراکنش ایجاد نمی‌شود.
          </span>
        </div>

        {/* Body */}
        {!connectedWallet ? (
          <div className="p-5 sm:p-6 overflow-y-auto space-y-5">
            {connectError && (
              <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/12 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-200">
                {connectError}
              </div>
            )}

            {/* Detected Browser Wallets */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                  ولت‌های نصب‌شده روی مرورگر شما
                </h3>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {detectedWallets.length > 0
                    ? `${detectedWallets.length} ولت شناسایی شد`
                    : 'افزونه‌ای شناسایی نشد'}
                </span>
              </div>

              {detectedWallets.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {detectedWallets.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      disabled={connectingId !== null}
                      onClick={() => void handleConnectWallet(w)}
                      className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#131A29] hover:border-blue-500/60 hover:bg-blue-500/5 transition-all text-right disabled:opacity-60"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <WalletBrandBadge brand={w.brand} />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {w.name}
                          </p>
                          <p className="text-[10px] text-emerald-600 dark:text-emerald-400">
                            فقط خواندن آدرس و NFTها
                          </p>
                        </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-medium shrink-0">
                        {connectingId === w.id ? 'در حال اتصال...' : 'اتصال'}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#243047] bg-slate-50/70 dark:bg-[#111726] p-4 space-y-3">
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    افزونه <strong>Rabby Wallet</strong> یا <strong>MetaMask</strong> در این پنجره شناسایی نشد. اگر افزونه روی مرورگر شما نصب است، مطمئن شوید صفحه را خارج از پیش‌نمایش داخلی (یا روی دامنه اصلی) باز کرده‌اید و افزونه فعال است.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="flex items-center gap-2.5 p-2.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0D121D]">
                      <WalletBrandBadge brand="rabby" />
                      <div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          Rabby Wallet
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          افزونه Chrome / Brave / Edge
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5 p-2.5 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0D121D]">
                      <WalletBrandBadge brand="metamask" />
                      <div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          MetaMask
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                          افزونه Chrome / Firefox / Brave
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Divider */}
            <div className="relative flex items-center">
              <div className="flex-1 border-t border-slate-200 dark:border-[#1E2636]" />
              <span className="px-3 text-[11px] text-slate-400">
                یا مشاهده مستقیم بدون اتصال افزونه
              </span>
              <div className="flex-1 border-t border-slate-200 dark:border-[#1E2636]" />
            </div>

            {/* Read-Only Manual 0x Address Input */}
            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                وارد کردن آدرس عمومی ولت (0x...) برای مشاهده NFTها
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={manualAddress}
                  onChange={(e) => {
                    setManualAddress(e.target.value);
                    setManualError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleInspectManualAddress();
                  }}
                  placeholder="0x..."
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-xs font-mono-num text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={handleInspectManualAddress}
                  className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap transition-colors"
                >
                  مشاهده NFTها
                </button>
              </div>
              {manualError && <p className="text-[11px] text-rose-500">{manualError}</p>}
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {/* Connected Wallet Bar */}
            <div className="px-5 py-3 bg-slate-50 dark:bg-[#111726] border-b border-slate-200 dark:border-[#1E2636] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <WalletBrandBadge brand={connectedWallet.brand} />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      {connectedWallet.walletName}
                    </span>
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      dir="ltr"
                      className="text-[11px] font-mono-num text-slate-600 dark:text-slate-300"
                    >
                      {shortAddr(connectedWallet.address)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('wallet', connectedWallet.address)}
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-white transition-colors"
                      title="کپی آدرس کامل"
                    >
                      {copiedKey === 'wallet' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isLoadingNfts}
                  onClick={() => void fetchWalletNfts(connectedWallet.address, selectedChain, true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#151D2E] hover:border-blue-500/50 text-xs text-slate-700 dark:text-slate-200 transition-colors disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingNfts ? 'animate-spin' : ''}`} />
                  بروزرسانی
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedNft(null);
                    setNftData(null);
                    setNftError(null);
                    onWalletDisconnected();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-xs text-rose-600 dark:text-rose-300 transition-colors"
                >
                  <Unplug className="w-3.5 h-3.5" />
                  قطع اتصال
                </button>
              </div>
            </div>

            {/* Chain Filter + Search Bar */}
            <div className="px-5 py-3 border-b border-slate-200 dark:border-[#1E2636] space-y-2.5 shrink-0">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {CHAIN_TABS.map((ch) => {
                  const status = nftData?.chains.find((c) => c.id === ch.id);
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => {
                        setSelectedChain(ch.id);
                        setSelectedNft(null);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 border transition-colors ${
                        selectedChain === ch.id
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'bg-slate-50 dark:bg-[#131A29] border-slate-200 dark:border-[#243047] text-slate-600 dark:text-slate-300 hover:border-blue-500/40'
                      }`}
                    >
                      <span>{ch.label}</span>
                      {status && status.count > 0 && (
                        <span
                          className={`px-1.5 py-0.2 rounded text-[10px] font-mono-num ${
                            selectedChain === ch.id
                              ? 'bg-white/20 text-white'
                              : 'bg-slate-200 dark:bg-[#1E293B] text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {status.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="جستجو در نام NFT، کالکشن، کانترکت یا Token ID..."
                    className="w-full pr-8 pl-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#243047] bg-slate-50 dark:bg-[#0B0F17] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div
                  dir="ltr"
                  className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-[#1E2636]"
                >
                  {(['all', 'ERC-721', 'ERC-1155'] as const).map((std) => (
                    <button
                      key={std}
                      type="button"
                      onClick={() => setStandardFilter(std)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                        standardFilter === std
                          ? 'bg-white dark:bg-[#1E293B] text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {std === 'all' ? 'All' : std}
                    </button>
                  ))}
                </div>

                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                  {filteredNfts.length} NFT
                </span>
              </div>
            </div>

            {/* NFT Gallery & Detail Split */}
            <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto p-5">
                {isLoadingNfts ? (
                  <div className="h-56 flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-slate-400">
                    <Loader2 className="w-7 h-7 animate-spin text-blue-500" />
                    <p className="text-xs">در حال خواندن NFTهای ولت از شبکه‌های بلاکچین...</p>
                  </div>
                ) : nftError ? (
                  <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-200 flex items-center justify-between gap-3">
                    <span>{nftError}</span>
                    <button
                      type="button"
                      onClick={() =>
                        void fetchWalletNfts(connectedWallet.address, selectedChain, true)
                      }
                      className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-[11px] font-medium shrink-0"
                    >
                      تلاش مجدد
                    </button>
                  </div>
                ) : filteredNfts.length === 0 ? (
                  <div className="h-56 flex flex-col items-center justify-center gap-2 text-center text-slate-500 dark:text-slate-400">
                    <Layers className="w-8 h-8 text-slate-400 dark:text-slate-600" />
                    <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      در این شبکه / فیلتر هیچ NFT یافت نشد.
                    </p>
                    <p className="text-[11px] max-w-sm">
                      اگر NFTهای شما روی شبکه دیگری (مثل Ethereum، Optimism، zkSync، Scroll یا Avalanche) قرار دارند، شبکه را از نوار بالا انتخاب کنید.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                    {filteredNfts.map((nft) => {
                      const isSelected = selectedNft?.uid === nft.uid;
                      return (
                        <button
                          key={nft.uid}
                          type="button"
                          onClick={() => setSelectedNft(nft)}
                          className={`group text-right rounded-xl border overflow-hidden transition-all flex flex-col bg-white dark:bg-[#131A29] ${
                            isSelected
                              ? 'border-blue-500 ring-2 ring-blue-500/30'
                              : 'border-slate-200 dark:border-[#1E2636] hover:border-blue-500/50'
                          }`}
                        >
                          <div className="relative aspect-square w-full overflow-hidden bg-slate-100 dark:bg-[#0B0F17]">
                            <NftCardImage nft={nft} />
                            <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded-md bg-slate-950/75 text-[10px] font-medium text-white backdrop-blur-xs">
                              {nft.chainLabel}
                            </span>
                            {nft.standard === 'ERC-1155' && Number(nft.balance) > 1 && (
                              <span
                                dir="ltr"
                                className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded-md bg-blue-600/90 text-[10px] font-mono-num font-semibold text-white"
                              >
                                ×{nft.balance}
                              </span>
                            )}
                          </div>
                          <div className="p-2.5 space-y-1 flex-1 flex flex-col justify-between">
                            <div className="space-y-0.5">
                              <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                {nft.collectionName}
                              </p>
                              <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                {nft.name}
                              </p>
                            </div>
                            <div className="flex items-center justify-between pt-1 text-[10px] text-slate-400 font-mono-num">
                              <span>{nft.standard}</span>
                              <span dir="ltr" className="truncate max-w-[85px]">
                                #{nft.tokenId}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Selected NFT Inspector Side Panel */}
              {selectedNft && (
                <div className="w-full lg:w-80 border-t lg:border-t-0 lg:border-r border-slate-200 dark:border-[#1E2636] bg-slate-50 dark:bg-[#111726] p-4 overflow-y-auto shrink-0 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      جزئیات NFT
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedNft(null)}
                      className="p-1 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-white"
                      aria-label="بستن جزئیات"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="aspect-square w-full rounded-xl overflow-hidden border border-slate-200 dark:border-[#243047] bg-slate-100 dark:bg-[#0B0F17]">
                    <NftCardImage nft={selectedNft} />
                  </div>

                  <div className="space-y-1">
                    <p className="text-[11px] font-medium text-blue-600 dark:text-blue-400">
                      {selectedNft.collectionName}
                    </p>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white break-words">
                      {selectedNft.name}
                    </h3>
                    {selectedNft.description && (
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed break-words">
                        {selectedNft.description}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5 rounded-xl border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0D121D] p-3 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">شبکه</span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {selectedNft.chainLabel}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">استاندارد</span>
                      <span dir="ltr" className="font-mono-num text-slate-900 dark:text-white">
                        {selectedNft.standard}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">تعداد</span>
                      <span dir="ltr" className="font-mono-num text-slate-900 dark:text-white">
                        {selectedNft.balance}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Token ID</span>
                      <span
                        dir="ltr"
                        className="font-mono-num text-slate-900 dark:text-white truncate max-w-[140px]"
                        title={selectedNft.tokenId}
                      >
                        {selectedNft.tokenId}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-[#1B2334]">
                      <span className="text-slate-500">کانترکت</span>
                      <button
                        type="button"
                        onClick={() => void handleCopy('contract', selectedNft.contractAddress)}
                        className="inline-flex items-center gap-1 font-mono-num text-blue-600 dark:text-blue-400 hover:underline"
                        dir="ltr"
                      >
                        {shortAddr(selectedNft.contractAddress)}
                        {copiedKey === 'contract' ? (
                          <Check className="w-3 h-3 text-emerald-500" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    </div>
                  </div>

                  {selectedNft.attributes.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                        ویژگی‌ها (Traits)
                      </p>
                      <div className="grid grid-cols-2 gap-1.5">
                        {selectedNft.attributes.slice(0, 12).map((attr, idx) => (
                          <div
                            key={`${attr.traitType}-${idx}`}
                            className="p-2 rounded-lg border border-slate-200 dark:border-[#1E2636] bg-white dark:bg-[#0D121D]"
                          >
                            <p className="text-[10px] text-slate-400 truncate">{attr.traitType}</p>
                            <p className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {attr.value}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {safeHttpsUrl(selectedNft.explorerUrl) && (
                    <a
                      href={safeHttpsUrl(selectedNft.explorerUrl)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-[#243047] bg-white dark:bg-[#151D2E] hover:border-blue-500/50 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      مشاهده در اکسپلورر بلاکچین
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
