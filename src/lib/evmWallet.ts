export interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
  isMetaMask?: boolean;
  isRabby?: boolean;
  isCoinbaseWallet?: boolean;
  isBraveWallet?: boolean;
  isOkxWallet?: boolean;
  isTrust?: boolean;
  providers?: Eip1193Provider[];
}

export type WalletBrand = 'rabby' | 'metamask' | 'other';

export interface DetectedEvmWallet {
  id: string;
  name: string;
  rdns: string;
  brand: WalletBrand;
  provider: Eip1193Provider;
}

interface Eip6963ProviderInfo {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
}

interface Eip6963AnnounceEvent extends Event {
  detail: {
    info: Eip6963ProviderInfo;
    provider: Eip1193Provider;
  };
}

export const EVM_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

function classifyBrand(name: string, rdns: string, provider: Eip1193Provider): WalletBrand {
  const lower = `${name} ${rdns}`.toLowerCase();
  if (lower.includes('rabby') || provider.isRabby) return 'rabby';
  if (lower.includes('metamask') || (provider.isMetaMask && !provider.isRabby)) return 'metamask';
  return 'other';
}

function walletSortScore(w: DetectedEvmWallet): number {
  if (w.brand === 'rabby') return 0;
  if (w.brand === 'metamask') return 1;
  return 2;
}

/**
 * Discovers installed EVM browser wallets via EIP-6963 (supports Rabby + MetaMask side-by-side)
 * with graceful fallback to legacy window.ethereum / window.ethereum.providers.
 */
export function discoverEvmWallets(onChange: (wallets: DetectedEvmWallet[]) => void): () => void {
  const map = new Map<string, DetectedEvmWallet>();

  const emit = () => {
    const list = Array.from(map.values()).sort((a, b) => {
      const diff = walletSortScore(a) - walletSortScore(b);
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    });
    onChange(list);
  };

  const addWallet = (wallet: DetectedEvmWallet) => {
    // Avoid duplicating the exact same underlying provider object
    for (const existing of map.values()) {
      if (existing.provider === wallet.provider) return;
    }
    map.set(wallet.id, wallet);
    emit();
  };

  const onAnnounce = (ev: Event) => {
    const detail = (ev as Eip6963AnnounceEvent).detail;
    if (!detail?.provider || typeof detail.provider.request !== 'function') return;
    const name = String(detail.info?.name || 'EVM Wallet').slice(0, 60);
    const rdns = String(detail.info?.rdns || '').slice(0, 100);
    const id = String(detail.info?.uuid || rdns || name);
    addWallet({
      id,
      name,
      rdns,
      brand: classifyBrand(name, rdns, detail.provider),
      provider: detail.provider,
    });
  };

  window.addEventListener('eip6963:announceProvider', onAnnounce);
  try {
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  } catch {
    // Ignore synchronous errors thrown by conflicting wallet browser extensions
  }

  // Legacy window.ethereum fallback after EIP-6963 microtask window
  const fallbackTimer = window.setTimeout(() => {
    let eth: Eip1193Provider | undefined;
    try {
      eth = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
    } catch {
      return;
    }
    if (!eth) return;

    let candidates: Eip1193Provider[] = [];
    try {
      candidates = Array.isArray(eth.providers) && eth.providers.length > 0 ? eth.providers : [eth];
    } catch {
      candidates = [eth];
    }

    candidates.forEach((prov, idx) => {
      try {
        if (!prov || typeof prov.request !== 'function') return;
        let name = 'ولت مرورگر (EVM)';
        let rdns = `legacy.evm.${idx}`;
        if (prov.isRabby) {
          name = 'Rabby Wallet';
          rdns = 'io.rabby';
        } else if (prov.isMetaMask) {
          name = 'MetaMask';
          rdns = 'io.metamask';
        } else if (prov.isCoinbaseWallet) {
          name = 'Coinbase Wallet';
          rdns = 'com.coinbase.wallet';
        } else if (prov.isOkxWallet) {
          name = 'OKX Wallet';
          rdns = 'com.okex.wallet';
        } else if (prov.isTrust) {
          name = 'Trust Wallet';
          rdns = 'com.trustwallet.app';
        } else if (prov.isBraveWallet) {
          name = 'Brave Wallet';
          rdns = 'com.brave.wallet';
        }
        addWallet({
          id: `${rdns}:${idx}`,
          name,
          rdns,
          brand: classifyBrand(name, rdns, prov),
          provider: prov,
        });
      } catch {
        // Ignore broken provider proxies from conflicting wallet extensions
      }
    });
  }, 180);

  return () => {
    window.clearTimeout(fallbackTimer);
    window.removeEventListener('eip6963:announceProvider', onAnnounce);
  };
}

/**
 * Strictly READ-ONLY connection:
 * ONLY calls eth_requestAccounts (to read the public 0x address) and optionally eth_chainId.
 * NEVER requests message signing, transactions, token approvals, or network switches.
 */
export async function connectReadOnlyWallet(provider: Eip1193Provider): Promise<{
  address: string;
  chainIdHex: string | null;
}> {
  const accounts = (await provider.request({
    method: 'eth_requestAccounts',
  })) as unknown;

  if (!Array.isArray(accounts) || typeof accounts[0] !== 'string' || !EVM_ADDRESS_RE.test(accounts[0])) {
    throw new Error('آدرس معتبری از ولت دریافت نشد.');
  }

  let chainIdHex: string | null = null;
  try {
    const cid = await provider.request({ method: 'eth_chainId' });
    if (typeof cid === 'string' && /^0x[0-9a-fA-F]+$/.test(cid)) {
      chainIdHex = cid;
    }
  } catch {
    // chainId is purely informational; ignore if unavailable
  }

  return { address: accounts[0], chainIdHex };
}

/**
 * Used EXCLUSIVELY when a wallet already listed in the site's Admin Wallets list
 * clicks "تایید ورود مدیر با ولت" to prove cryptographic ownership via off-chain personal_sign.
 * Regular users connecting for NFTs / Token-Gate NEVER invoke this function.
 */
export async function signAdminLoginChallenge(
  provider: Eip1193Provider,
  address: string,
  message: string
): Promise<string> {
  const sig = await provider.request({
    method: 'personal_sign',
    params: [message, address],
  });
  if (typeof sig !== 'string' || !/^0x[a-fA-F0-9]{130}$/.test(sig)) {
    throw new Error('امضای معتبری از ولت دریافت نشد.');
  }
  return sig;
}

export function formatWalletConnectError(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? Number((err as { code?: unknown }).code)
      : NaN;
  if (code === 4001) {
    return 'درخواست اتصال توسط شما در ولت لغو شد.';
  }
  if (code === -32002) {
    return 'یک پنجره تایید در افزونه ولت شما باز است. لطفاً افزونه Rabby یا MetaMask را باز و تایید کنید.';
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'اتصال به ولت انجام نشد. لطفاً مطمئن شوید افزونه ولت باز و آنلاک است.';
}

export function chainHexToNftChainId(chainIdHex: string | null): string {
  if (!chainIdHex) return 'all';
  const num = parseInt(chainIdHex, 16);
  const map: Record<number, string> = {
    1: 'ethereum',
    8453: 'base',
    42161: 'arbitrum',
    10: 'optimism',
    137: 'polygon',
    324: 'zksync',
    534352: 'scroll',
    43114: 'avalanche',
    81457: 'blast',
    5000: 'mantle',
    42220: 'celo',
    130: 'unichain',
    57073: 'ink',
    1868: 'soneium',
  };
  return map[num] || 'all';
}

export function safeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}
