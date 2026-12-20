import type { Express, Request, Response } from 'express';
import type {
  NftTrait,
  WalletNftChainStatus,
  WalletNftItem,
  WalletNftsResponse,
} from '../types/nft.ts';

const EVM_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const SAFE_TOKEN_ID_RE = /^[a-zA-Z0-9_\-]{1,128}$/;

interface ChainNftConfig {
  id: string;
  label: string;
  evmChainId: number;
  blockscoutBase?: string;
  routescanChainId?: number;
  explorerBase: string;
  includeInAll: boolean;
}

const NFT_CHAINS: ChainNftConfig[] = [
  {
    id: 'ethereum',
    label: 'Ethereum',
    evmChainId: 1,
    blockscoutBase: 'https://eth.blockscout.com',
    routescanChainId: 1,
    explorerBase: 'https://etherscan.io',
    includeInAll: true,
  },
  {
    id: 'base',
    label: 'Base',
    evmChainId: 8453,
    blockscoutBase: 'https://base.blockscout.com',
    explorerBase: 'https://basescan.org',
    includeInAll: false,
  },
  {
    id: 'arbitrum',
    label: 'Arbitrum',
    evmChainId: 42161,
    blockscoutBase: 'https://arbitrum.blockscout.com',
    explorerBase: 'https://arbiscan.io',
    includeInAll: false,
  },
  {
    id: 'optimism',
    label: 'Optimism',
    evmChainId: 10,
    blockscoutBase: 'https://optimism.blockscout.com',
    explorerBase: 'https://optimistic.etherscan.io',
    includeInAll: true,
  },
  {
    id: 'polygon',
    label: 'Polygon',
    evmChainId: 137,
    blockscoutBase: 'https://polygon.blockscout.com',
    explorerBase: 'https://polygonscan.com',
    includeInAll: false,
  },
  {
    id: 'zksync',
    label: 'zkSync',
    evmChainId: 324,
    blockscoutBase: 'https://zksync.blockscout.com',
    explorerBase: 'https://explorer.zksync.io',
    includeInAll: true,
  },
  {
    id: 'scroll',
    label: 'Scroll',
    evmChainId: 534352,
    blockscoutBase: 'https://scroll.blockscout.com',
    explorerBase: 'https://scrollscan.com',
    includeInAll: true,
  },
  {
    id: 'avalanche',
    label: 'Avalanche',
    evmChainId: 43114,
    routescanChainId: 43114,
    explorerBase: 'https://snowtrace.io',
    includeInAll: true,
  },
  {
    id: 'blast',
    label: 'Blast',
    evmChainId: 81457,
    routescanChainId: 81457,
    explorerBase: 'https://blastscan.io',
    includeInAll: true,
  },
  {
    id: 'mantle',
    label: 'Mantle',
    evmChainId: 5000,
    routescanChainId: 5000,
    explorerBase: 'https://mantlescan.xyz',
    includeInAll: true,
  },
  {
    id: 'celo',
    label: 'Celo',
    evmChainId: 42220,
    blockscoutBase: 'https://celo.blockscout.com',
    explorerBase: 'https://celoscan.io',
    includeInAll: true,
  },
  {
    id: 'unichain',
    label: 'Unichain',
    evmChainId: 130,
    blockscoutBase: 'https://unichain.blockscout.com',
    explorerBase: 'https://unichain.blockscout.com',
    includeInAll: true,
  },
  {
    id: 'ink',
    label: 'Ink',
    evmChainId: 57073,
    blockscoutBase: 'https://explorer.inkonchain.com',
    explorerBase: 'https://explorer.inkonchain.com',
    includeInAll: true,
  },
  {
    id: 'soneium',
    label: 'Soneium',
    evmChainId: 1868,
    blockscoutBase: 'https://soneium.blockscout.com',
    explorerBase: 'https://soneium.blockscout.com',
    includeInAll: false,
  },
];

const CHAIN_BY_ID = new Map(NFT_CHAINS.map((c) => [c.id, c]));

const BLOCKED_HOSTS_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[::1\])$/i;

function sanitizeImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;

  if (trimmed.startsWith('ipfs://')) {
    const rest = trimmed.slice(7).replace(/^ipfs\//i, '').replace(/^\/+/, '');
    if (!rest || rest.includes('..')) return null;
    trimmed = `https://ipfs.io/ipfs/${rest}`;
  } else if (trimmed.startsWith('ar://')) {
    const rest = trimmed.slice(5).replace(/^\/+/, '');
    if (!rest || rest.includes('..')) return null;
    trimmed = `https://arweave.net/${rest}`;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (BLOCKED_HOSTS_RE.test(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maxLen);
}

function sanitizeAttributes(raw: unknown): NftTrait[] {
  if (!Array.isArray(raw)) return [];
  const out: NftTrait[] = [];
  for (const item of raw.slice(0, 24)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as { trait_type?: unknown; value?: unknown };
    const traitType = sanitizeText(String(obj.trait_type ?? ''), 48);
    const val = sanitizeText(String(obj.value ?? ''), 64);
    if (traitType && val) {
      out.push({ traitType, value: val });
    }
  }
  return out;
}

function buildExplorerNftUrl(explorerBase: string, contractAddress: string, tokenId: string): string {
  const safeContract = EVM_ADDRESS_RE.test(contractAddress) ? contractAddress : '';
  const safeToken = SAFE_TOKEN_ID_RE.test(tokenId) ? tokenId : '';
  if (!safeContract) return explorerBase;
  if (safeToken) {
    return `${explorerBase}/token/${safeContract}?a=${encodeURIComponent(safeToken)}`;
  }
  return `${explorerBase}/token/${safeContract}`;
}

async function fetchBlockscoutChainNfts(
  cfg: ChainNftConfig,
  address: string
): Promise<{ items: WalletNftItem[]; ok: boolean }> {
  if (!cfg.blockscoutBase) return { items: [], ok: false };
  const url = `${cfg.blockscoutBase}/api/v2/addresses/${address}/nft?type=ERC-721%2CERC-1155`;
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'ETHLab-NFT-Reader/1.0' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { items: [], ok: false };
    const data = (await res.json()) as { items?: unknown[] };
    const rawItems = Array.isArray(data.items) ? data.items : [];
    const mapped: WalletNftItem[] = [];

    for (const entry of rawItems.slice(0, 60)) {
      if (!entry || typeof entry !== 'object') continue;
      const item = entry as {
        id?: unknown;
        token_type?: unknown;
        value?: unknown;
        image_url?: unknown;
        media_url?: unknown;
        metadata?: {
          name?: unknown;
          description?: unknown;
          image?: unknown;
          image_url?: unknown;
          attributes?: unknown;
        } | null;
        token?: {
          address_hash?: unknown;
          name?: unknown;
          symbol?: unknown;
          type?: unknown;
          icon_url?: unknown;
        } | null;
      };

      const contractAddress = sanitizeText(item.token?.address_hash ?? '', 64);
      if (!EVM_ADDRESS_RE.test(contractAddress)) continue;
      const tokenId = sanitizeText(String(item.id ?? ''), 128) || '0';
      const standard: 'ERC-721' | 'ERC-1155' =
        String(item.token_type || item.token?.type || '').toUpperCase().includes('1155')
          ? 'ERC-1155'
          : 'ERC-721';
      const balance = sanitizeText(String(item.value ?? '1'), 32) || '1';
      const collectionName =
        sanitizeText(item.token?.name ?? '', 90) ||
        sanitizeText(item.token?.symbol ?? '', 30) ||
        'Unknown Collection';
      const symbol = sanitizeText(item.token?.symbol ?? '', 24);
      const shortTokenLabel = tokenId.length > 10 ? `#${tokenId.slice(0, 8)}…` : `#${tokenId}`;
      const name = sanitizeText(item.metadata?.name ?? '', 120) || `${collectionName} ${shortTokenLabel}`;
      const description = sanitizeText(item.metadata?.description ?? '', 400);
      const imageUrl =
        sanitizeImageUrl(item.image_url) ||
        sanitizeImageUrl(item.media_url) ||
        sanitizeImageUrl(item.metadata?.image) ||
        sanitizeImageUrl(item.metadata?.image_url) ||
        sanitizeImageUrl(item.token?.icon_url);

      mapped.push({
        uid: `${cfg.id}:${contractAddress.toLowerCase()}:${tokenId}`,
        chainId: cfg.id,
        chainLabel: cfg.label,
        contractAddress,
        tokenId,
        standard,
        balance,
        name,
        collectionName,
        symbol,
        description,
        imageUrl,
        explorerUrl: buildExplorerNftUrl(cfg.explorerBase, contractAddress, tokenId),
        attributes: sanitizeAttributes(item.metadata?.attributes),
      });
    }
    return { items: mapped, ok: true };
  } catch {
    return { items: [], ok: false };
  }
}

async function fetchRoutescanChainNfts(
  cfg: ChainNftConfig,
  address: string
): Promise<{ items: WalletNftItem[]; ok: boolean }> {
  if (!cfg.routescanChainId) return { items: [], ok: false };
  const endpoints: Array<{ standard: 'ERC-721' | 'ERC-1155'; url: string }> = [
    {
      standard: 'ERC-721',
      url: `https://cdn.routescan.io/api/evm/${cfg.routescanChainId}/address/${address}/erc721-holdings?limit=40`,
    },
    {
      standard: 'ERC-1155',
      url: `https://cdn.routescan.io/api/evm/${cfg.routescanChainId}/address/${address}/erc1155-holdings?limit=25`,
    },
  ];

  const mapped: WalletNftItem[] = [];
  let anyOk = false;

  await Promise.all(
    endpoints.map(async ({ standard, url }) => {
      try {
        const res = await fetch(url, {
          headers: { Accept: 'application/json', 'User-Agent': 'ETHLab-NFT-Reader/1.0' },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return;
        anyOk = true;
        const data = (await res.json()) as { items?: unknown[] };
        const rawItems = Array.isArray(data.items) ? data.items : [];

        for (const entry of rawItems.slice(0, 40)) {
          if (!entry || typeof entry !== 'object') continue;
          const item = entry as {
            tokenAddress?: unknown;
            tokenId?: unknown;
            quantity?: unknown;
            uri256?: unknown;
            uri1024?: unknown;
            uriExternal?: unknown;
            collection?: { name?: unknown; symbol?: unknown } | null;
          };

          const contractAddress = sanitizeText(item.tokenAddress ?? '', 64);
          if (!EVM_ADDRESS_RE.test(contractAddress)) continue;
          const tokenId = sanitizeText(String(item.tokenId ?? ''), 128) || '0';
          const collectionName =
            sanitizeText(item.collection?.name ?? '', 90) ||
            sanitizeText(item.collection?.symbol ?? '', 30) ||
            `${contractAddress.slice(0, 6)}…${contractAddress.slice(-4)}`;
          const symbol = sanitizeText(item.collection?.symbol ?? '', 24);
          const shortTokenLabel = tokenId.length > 10 ? `#${tokenId.slice(0, 8)}…` : `#${tokenId}`;
          const imageUrl =
            sanitizeImageUrl(item.uri256) ||
            sanitizeImageUrl(item.uri1024) ||
            sanitizeImageUrl(item.uriExternal);

          mapped.push({
            uid: `${cfg.id}:${contractAddress.toLowerCase()}:${tokenId}`,
            chainId: cfg.id,
            chainLabel: cfg.label,
            contractAddress,
            tokenId,
            standard,
            balance: sanitizeText(String(item.quantity ?? '1'), 32) || '1',
            name: `${collectionName} ${shortTokenLabel}`,
            collectionName,
            symbol,
            description: '',
            imageUrl,
            explorerUrl: buildExplorerNftUrl(cfg.explorerBase, contractAddress, tokenId),
            attributes: [],
          });
        }
      } catch {
        // individual standard query failed
      }
    })
  );

  return { items: mapped, ok: anyOk };
}

async function fetchChainNfts(
  cfg: ChainNftConfig,
  address: string
): Promise<{ items: WalletNftItem[]; ok: boolean }> {
  if (cfg.blockscoutBase) {
    const primary = await fetchBlockscoutChainNfts(cfg, address);
    if (primary.ok) return primary;
  }
  if (cfg.routescanChainId) {
    return fetchRoutescanChainNfts(cfg, address);
  }
  return { items: [], ok: false };
}

export function registerNftRoutes(app: Express): void {
  const responseCache = new Map<string, { expiresAtMs: number; payload: WalletNftsResponse }>();
  const ipRateBuckets = new Map<string, number[]>();

  const checkRateLimit = (req: Request): boolean => {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
      .split(',')[0]
      .trim();
    const now = Date.now();
    const recent = (ipRateBuckets.get(ip) || []).filter((ts) => now - ts < 60_000);
    if (recent.length >= 40) {
      ipRateBuckets.set(ip, recent);
      return false;
    }
    recent.push(now);
    ipRateBuckets.set(ip, recent);
    return true;
  };

  // GET /api/wallet/nfts?address=0x...&chain=all|ethereum|...
  app.get('/api/wallet/nfts', async (req: Request, res: Response) => {
    if (!checkRateLimit(req)) {
      res.status(429).json({ error: 'تعداد درخواست‌ها زیاد است. کمی صبر کنید و دوباره امتحان کنید.' });
      return;
    }

    const rawAddress = typeof req.query.address === 'string' ? req.query.address.trim() : '';
    const rawChain =
      typeof req.query.chain === 'string' ? req.query.chain.trim().toLowerCase() : 'all';
    const forceRefresh = req.query.refresh === '1';

    if (!EVM_ADDRESS_RE.test(rawAddress)) {
      res.status(400).json({ error: 'آدرس ولت EVM نامعتبر است (باید با 0x شروع شود و ۴۲ کاراکتر باشد).' });
      return;
    }

    if (rawChain !== 'all' && !CHAIN_BY_ID.has(rawChain)) {
      res.status(400).json({ error: 'شبکه انتخاب‌شده پشتیبانی نمی‌شود.' });
      return;
    }

    const normalizedAddress = rawAddress.toLowerCase();
    const cacheKey = `${normalizedAddress}:${rawChain}`;
    const now = Date.now();

    if (!forceRefresh) {
      const cached = responseCache.get(cacheKey);
      if (cached && cached.expiresAtMs > now) {
        res.json(cached.payload);
        return;
      }
    }

    const targetChains =
      rawChain === 'all'
        ? NFT_CHAINS.filter((c) => c.includeInAll)
        : [CHAIN_BY_ID.get(rawChain)!];

    const results = await Promise.all(
      targetChains.map(async (cfg) => {
        const fetched = await fetchChainNfts(cfg, rawAddress);
        return { cfg, ...fetched };
      })
    );

    const seenUids = new Set<string>();
    const allNfts: WalletNftItem[] = [];
    const chainStatuses: WalletNftChainStatus[] = [];

    for (const r of results) {
      let addedCount = 0;
      for (const nft of r.items) {
        if (seenUids.has(nft.uid)) continue;
        seenUids.add(nft.uid);
        allNfts.push(nft);
        addedCount++;
      }
      chainStatuses.push({
        id: r.cfg.id,
        label: r.cfg.label,
        count: addedCount,
        ok: r.ok,
      });
    }

    // Prioritize NFTs that have a verified HTTPS artwork preview
    allNfts.sort((a, b) => {
      const imgDiff = Number(Boolean(b.imageUrl)) - Number(Boolean(a.imageUrl));
      if (imgDiff !== 0) return imgDiff;
      return a.collectionName.localeCompare(b.collectionName);
    });

    const payload: WalletNftsResponse = {
      address: rawAddress,
      chain: rawChain,
      total: allNfts.length,
      nfts: allNfts.slice(0, 200),
      chains: chainStatuses,
      supportedChains: NFT_CHAINS.map((c) => ({ id: c.id, label: c.label })),
      fetchedAtMs: now,
    };

    if (responseCache.size > 120) {
      const firstKey = responseCache.keys().next().value;
      if (firstKey) responseCache.delete(firstKey);
    }
    responseCache.set(cacheKey, { expiresAtMs: now + 60_000, payload });

    res.json(payload);
  });
}
