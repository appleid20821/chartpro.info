import type { MarketPair } from '../types/market';

export type SupportedLpProtocolId =
  | 'uniswap_v3'
  | 'uniswap_v4'
  | 'pancakeswap_v3'
  | 'pancakeswap_infinity';

export type SupportedLpChainId =
  | 'ethereum'
  | 'base'
  | 'arbitrum'
  | 'optimism'
  | 'polygon'
  | 'bsc'
  | 'avalanche'
  | 'linea'
  | 'unichain';

export interface ProtocolChainDeployment {
  chainId: SupportedLpChainId;
  numericChainId: number;
  chainLabel: string;
  explorerUrl: string;
  nativeSymbol: string;
  positionManager: string;
  router: string;
  poolManager?: string; // Uniswap V4 PoolManager / PancakeSwap Infinity CLPoolManager
  vault?: string; // PancakeSwap Infinity Vault
  stateView?: string; // Uniswap V4 StateView
  permit2: string;
}

export interface SupportedLpProtocolMeta {
  id: SupportedLpProtocolId;
  name: string;
  shortName: string;
  family: 'uniswap' | 'pancakeswap';
  architecture: 'v3_nft' | 'v4_singleton' | 'infinity_cl';
  descriptionFa: string;
  feeTiersBps: Array<{ feePips: number; label: string; tickSpacing: number }>;
  deployments: Partial<Record<SupportedLpChainId, ProtocolChainDeployment>>;
}

export const PERMIT2_ADDRESS = '0x000000000022D473030F116dDEE9F6B43aC78BA3';

export const LP_CHAIN_META: Record<
  SupportedLpChainId,
  { numericChainId: number; hexChainId: string; label: string; explorerUrl: string; nativeSymbol: string }
> = {
  ethereum: {
    numericChainId: 1,
    hexChainId: '0x1',
    label: 'Ethereum',
    explorerUrl: 'https://etherscan.io',
    nativeSymbol: 'ETH',
  },
  base: {
    numericChainId: 8453,
    hexChainId: '0x2105',
    label: 'Base',
    explorerUrl: 'https://basescan.org',
    nativeSymbol: 'ETH',
  },
  arbitrum: {
    numericChainId: 42161,
    hexChainId: '0xa4b1',
    label: 'Arbitrum',
    explorerUrl: 'https://arbiscan.io',
    nativeSymbol: 'ETH',
  },
  optimism: {
    numericChainId: 10,
    hexChainId: '0xa',
    label: 'Optimism',
    explorerUrl: 'https://optimistic.etherscan.io',
    nativeSymbol: 'ETH',
  },
  polygon: {
    numericChainId: 137,
    hexChainId: '0x89',
    label: 'Polygon',
    explorerUrl: 'https://polygonscan.com',
    nativeSymbol: 'POL',
  },
  bsc: {
    numericChainId: 56,
    hexChainId: '0x38',
    label: 'BNB Chain (BSC)',
    explorerUrl: 'https://bscscan.com',
    nativeSymbol: 'BNB',
  },
  avalanche: {
    numericChainId: 43114,
    hexChainId: '0xa86a',
    label: 'Avalanche',
    explorerUrl: 'https://snowtrace.io',
    nativeSymbol: 'AVAX',
  },
  linea: {
    numericChainId: 59144,
    hexChainId: '0xe708',
    label: 'Linea',
    explorerUrl: 'https://lineascan.build',
    nativeSymbol: 'ETH',
  },
  unichain: {
    numericChainId: 130,
    hexChainId: '0x82',
    label: 'Unichain',
    explorerUrl: 'https://uniscan.xyz',
    nativeSymbol: 'ETH',
  },
};

export const SUPPORTED_LP_PROTOCOLS: Record<SupportedLpProtocolId, SupportedLpProtocolMeta> = {
  uniswap_v3: {
    id: 'uniswap_v3',
    name: 'Uniswap V3',
    shortName: 'Uni V3',
    family: 'uniswap',
    architecture: 'v3_nft',
    descriptionFa: 'نقدینگی متمرکز استاندارد با پوزیشن NFT روی NonfungiblePositionManager',
    feeTiersBps: [
      { feePips: 100, label: '0.01%', tickSpacing: 1 },
      { feePips: 500, label: '0.05%', tickSpacing: 10 },
      { feePips: 3000, label: '0.30%', tickSpacing: 60 },
      { feePips: 10000, label: '1.00%', tickSpacing: 200 },
    ],
    deployments: {
      ethereum: {
        chainId: 'ethereum',
        numericChainId: 1,
        chainLabel: 'Ethereum',
        explorerUrl: 'https://etherscan.io',
        nativeSymbol: 'ETH',
        positionManager: '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
        router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
        permit2: PERMIT2_ADDRESS,
      },
      base: {
        chainId: 'base',
        numericChainId: 8453,
        chainLabel: 'Base',
        explorerUrl: 'https://basescan.org',
        nativeSymbol: 'ETH',
        positionManager: '0x03a520b32C04BF3bEEf7BEb72E919cf822Ed34f1',
        router: '0x2626664c2603336E57B271c5C0b26F421741e481',
        permit2: PERMIT2_ADDRESS,
      },
      arbitrum: {
        chainId: 'arbitrum',
        numericChainId: 42161,
        chainLabel: 'Arbitrum',
        explorerUrl: 'https://arbiscan.io',
        nativeSymbol: 'ETH',
        positionManager: '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
        router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
        permit2: PERMIT2_ADDRESS,
      },
      optimism: {
        chainId: 'optimism',
        numericChainId: 10,
        chainLabel: 'Optimism',
        explorerUrl: 'https://optimistic.etherscan.io',
        nativeSymbol: 'ETH',
        positionManager: '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
        router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
        permit2: PERMIT2_ADDRESS,
      },
      polygon: {
        chainId: 'polygon',
        numericChainId: 137,
        chainLabel: 'Polygon',
        explorerUrl: 'https://polygonscan.com',
        nativeSymbol: 'POL',
        positionManager: '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
        router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
        permit2: PERMIT2_ADDRESS,
      },
      bsc: {
        chainId: 'bsc',
        numericChainId: 56,
        chainLabel: 'BNB Chain (BSC)',
        explorerUrl: 'https://bscscan.com',
        nativeSymbol: 'BNB',
        positionManager: '0x7b8A01B39D58278b5DE7e48c8449c9f4F5170613',
        router: '0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2',
        permit2: PERMIT2_ADDRESS,
      },
      avalanche: {
        chainId: 'avalanche',
        numericChainId: 43114,
        chainLabel: 'Avalanche',
        explorerUrl: 'https://snowtrace.io',
        nativeSymbol: 'AVAX',
        positionManager: '0x655C406EBFa14EE2006250925e54ec43AD184f8B',
        router: '0xbb00FF08d01D300023C629E8fFfFcb65A5a578cE',
        permit2: PERMIT2_ADDRESS,
      },
    },
  },
  uniswap_v4: {
    id: 'uniswap_v4',
    name: 'Uniswap V4',
    shortName: 'Uni V4',
    family: 'uniswap',
    architecture: 'v4_singleton',
    descriptionFa: 'معماری Singleton PoolManager + Hooks با modifyLiquidities و Permit2 (گس کمتر در ریبالانس)',
    feeTiersBps: [
      { feePips: 100, label: '0.01%', tickSpacing: 1 },
      { feePips: 500, label: '0.05%', tickSpacing: 10 },
      { feePips: 3000, label: '0.30%', tickSpacing: 60 },
      { feePips: 10000, label: '1.00%', tickSpacing: 200 },
    ],
    deployments: {
      ethereum: {
        chainId: 'ethereum',
        numericChainId: 1,
        chainLabel: 'Ethereum',
        explorerUrl: 'https://etherscan.io',
        nativeSymbol: 'ETH',
        poolManager: '0x000000000004444c5dc75cB358380D2e3dE08A90',
        positionManager: '0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e',
        stateView: '0x7fFE42C4a5DEeA5b0feC41C94C136Cf115597227',
        router: '0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af',
        permit2: PERMIT2_ADDRESS,
      },
      base: {
        chainId: 'base',
        numericChainId: 8453,
        chainLabel: 'Base',
        explorerUrl: 'https://basescan.org',
        nativeSymbol: 'ETH',
        poolManager: '0x498581fF718922c3f8e6A244956aF099B2652b2b',
        positionManager: '0x7C5f5A4bBd8fD63184577525326123B519429bDc',
        stateView: '0xA3c0c9b65baD0b08107Aa264b0f3dB444b867A71',
        router: '0x6fF5693b99212Da76ad316178A184AB56D299b43',
        permit2: PERMIT2_ADDRESS,
      },
      arbitrum: {
        chainId: 'arbitrum',
        numericChainId: 42161,
        chainLabel: 'Arbitrum',
        explorerUrl: 'https://arbiscan.io',
        nativeSymbol: 'ETH',
        poolManager: '0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32',
        positionManager: '0xd88F38F930b7952f2DB2432Cb002E7abbF3dD869',
        stateView: '0x76Fd297e2D437cd7f76d50F01AfE6160f86e9990',
        router: '0xA51afAFe0263b40EdaEf0Df8781eA9aa03E381a3',
        permit2: PERMIT2_ADDRESS,
      },
      optimism: {
        chainId: 'optimism',
        numericChainId: 10,
        chainLabel: 'Optimism',
        explorerUrl: 'https://optimistic.etherscan.io',
        nativeSymbol: 'ETH',
        poolManager: '0x9a13F98Cb987694C9F086b1F5eB990EeA8264Ec3',
        positionManager: '0x3C3Ea4B57a46241e54610e5f022E5c45859A1017',
        stateView: '0xc18a3169788F4F75A170290584ECA6395C75Ecdb',
        router: '0x851116D9223fabED8E56C0E6b8Ad0c31d98B3507',
        permit2: PERMIT2_ADDRESS,
      },
      polygon: {
        chainId: 'polygon',
        numericChainId: 137,
        chainLabel: 'Polygon',
        explorerUrl: 'https://polygonscan.com',
        nativeSymbol: 'POL',
        poolManager: '0x67366782805870060151383F4BbFF9daB53e5cD6',
        positionManager: '0x1Ec2eBf4F37E7363FDfe3551602425af0B3ceef9',
        stateView: '0x5eA1bD7974c8A611cBAB0bDCAFcB1D9CC9b3BA5a',
        router: '0x1095692A6237d83C6a72F3F5eFEdb9A670C49223',
        permit2: PERMIT2_ADDRESS,
      },
      bsc: {
        chainId: 'bsc',
        numericChainId: 56,
        chainLabel: 'BNB Chain (BSC)',
        explorerUrl: 'https://bscscan.com',
        nativeSymbol: 'BNB',
        poolManager: '0x28e2Ea090877bF75740558f6BFB36A5ffeE9e9dF',
        positionManager: '0x7A4a5c919aE2541AeD11041A1AEeE68f1287f95b',
        stateView: '0xd13Dd3D6E93f276FAfc9Db9E6BB47C1180aeE0c4',
        router: '0x1906c1d672b88cD1B9aC7593301cA990F94Eae07',
        permit2: PERMIT2_ADDRESS,
      },
      unichain: {
        chainId: 'unichain',
        numericChainId: 130,
        chainLabel: 'Unichain',
        explorerUrl: 'https://uniscan.xyz',
        nativeSymbol: 'ETH',
        poolManager: '0x1F98400000000000000000000000000000000004',
        positionManager: '0x4529A01c7A0410167c5740C487A8DE60232617bf',
        stateView: '0x86e8631A016F9068C3f085fAF484Ee3F5fDee8f2',
        router: '0xEf740bf23aCaE26f6492B10de645D6B98dC8Eaf3',
        permit2: PERMIT2_ADDRESS,
      },
    },
  },
  pancakeswap_v3: {
    id: 'pancakeswap_v3',
    name: 'PancakeSwap V3',
    shortName: 'Cake V3',
    family: 'pancakeswap',
    architecture: 'v3_nft',
    descriptionFa: 'نقدینگی متمرکز پنکیک‌سواپ V3 با تایرهای 0.01% تا 1% و گس فوق‌العاده ارزان روی BSC و Base',
    feeTiersBps: [
      { feePips: 100, label: '0.01%', tickSpacing: 1 },
      { feePips: 500, label: '0.05%', tickSpacing: 10 },
      { feePips: 2500, label: '0.25%', tickSpacing: 50 },
      { feePips: 10000, label: '1.00%', tickSpacing: 200 },
    ],
    deployments: {
      bsc: {
        chainId: 'bsc',
        numericChainId: 56,
        chainLabel: 'BNB Chain (BSC)',
        explorerUrl: 'https://bscscan.com',
        nativeSymbol: 'BNB',
        positionManager: '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364',
        router: '0x13f4EA83D0bd40E75C8222255bc855a974568Dd4',
        permit2: PERMIT2_ADDRESS,
      },
      ethereum: {
        chainId: 'ethereum',
        numericChainId: 1,
        chainLabel: 'Ethereum',
        explorerUrl: 'https://etherscan.io',
        nativeSymbol: 'ETH',
        positionManager: '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364',
        router: '0x13f4EA83D0bd40E75C8222255bc855a974568Dd4',
        permit2: PERMIT2_ADDRESS,
      },
      base: {
        chainId: 'base',
        numericChainId: 8453,
        chainLabel: 'Base',
        explorerUrl: 'https://basescan.org',
        nativeSymbol: 'ETH',
        positionManager: '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364',
        router: '0x678Aa4bF4E210cf2166753e054d5b7c31cc7fa86',
        permit2: PERMIT2_ADDRESS,
      },
      arbitrum: {
        chainId: 'arbitrum',
        numericChainId: 42161,
        chainLabel: 'Arbitrum',
        explorerUrl: 'https://arbiscan.io',
        nativeSymbol: 'ETH',
        positionManager: '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364',
        router: '0x32226588378236Fd0c7c4053999F88aC0e5cAc77',
        permit2: PERMIT2_ADDRESS,
      },
      linea: {
        chainId: 'linea',
        numericChainId: 59144,
        chainLabel: 'Linea',
        explorerUrl: 'https://lineascan.build',
        nativeSymbol: 'ETH',
        positionManager: '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364',
        router: '0x678Aa4bF4E210cf2166753e054d5b7c31cc7fa86',
        permit2: PERMIT2_ADDRESS,
      },
    },
  },
  pancakeswap_infinity: {
    id: 'pancakeswap_infinity',
    name: 'PancakeSwap Infinity',
    shortName: 'Cake Infinity',
    family: 'pancakeswap',
    architecture: 'infinity_cl',
    descriptionFa: 'نسل جدید پنکیک‌سواپ (Infinity / V4) با Vault واحد، CLPoolManager و هوک‌های کارمزد پویا',
    feeTiersBps: [
      { feePips: 100, label: '0.01%', tickSpacing: 1 },
      { feePips: 500, label: '0.05%', tickSpacing: 10 },
      { feePips: 2500, label: '0.25%', tickSpacing: 50 },
      { feePips: 10000, label: '1.00%', tickSpacing: 200 },
    ],
    deployments: {
      bsc: {
        chainId: 'bsc',
        numericChainId: 56,
        chainLabel: 'BNB Chain (BSC)',
        explorerUrl: 'https://bscscan.com',
        nativeSymbol: 'BNB',
        vault: '0x238a358808379702088667322f80aC48bAd5e6c4',
        poolManager: '0xa0FfB9c1CE1Fe56963B0321B32E7A0302114058b',
        positionManager: '0x55f4c8abA71A1e923edC303eb4fEfF14608cC226',
        router: '0xd9C500DfF816a1Da21A48A732d3498Bf09dc9AEB',
        permit2: PERMIT2_ADDRESS,
      },
      base: {
        chainId: 'base',
        numericChainId: 8453,
        chainLabel: 'Base',
        explorerUrl: 'https://basescan.org',
        nativeSymbol: 'ETH',
        vault: '0x238a358808379702088667322f80aC48bAd5e6c4',
        poolManager: '0xa0FfB9c1CE1Fe56963B0321B32E7A0302114058b',
        positionManager: '0x55f4c8abA71A1e923edC303eb4fEfF14608cC226',
        router: '0x851116D9223fabED8E56C0E6b8Ad0c31d98B3507',
        permit2: PERMIT2_ADDRESS,
      },
    },
  },
};

export const PROTOCOL_ORDER: SupportedLpProtocolId[] = [
  'uniswap_v3',
  'uniswap_v4',
  'pancakeswap_v3',
  'pancakeswap_infinity',
];

export function isSupportedLpProtocolId(v: unknown): v is SupportedLpProtocolId {
  return (
    v === 'uniswap_v3' ||
    v === 'uniswap_v4' ||
    v === 'pancakeswap_v3' ||
    v === 'pancakeswap_infinity'
  );
}

export function isSupportedLpChainId(v: unknown): v is SupportedLpChainId {
  return typeof v === 'string' && v in LP_CHAIN_META;
}

export function getProtocolDeployment(
  protocol: SupportedLpProtocolId,
  chainId: string
): ProtocolChainDeployment | null {
  if (!isSupportedLpChainId(chainId)) return null;
  return SUPPORTED_LP_PROTOCOLS[protocol].deployments[chainId] ?? null;
}

export function getSupportedChainsForProtocol(protocol: SupportedLpProtocolId): SupportedLpChainId[] {
  return Object.keys(SUPPORTED_LP_PROTOCOLS[protocol].deployments) as SupportedLpChainId[];
}

export function detectProtocolFromPair(pair: MarketPair): {
  protocol: SupportedLpProtocolId;
  chainId: SupportedLpChainId;
  supported: boolean;
} {
  const dexRaw = `${pair.dexId ?? ''} ${pair.dexLabel ?? ''}`.toLowerCase();
  const chainRaw = (pair.chainId ?? 'base').toLowerCase();

  let protocol: SupportedLpProtocolId = 'uniswap_v3';
  let supported = false;

  if (dexRaw.includes('pancake')) {
    supported = true;
    protocol =
      dexRaw.includes('infinity') || dexRaw.includes('v4') || dexRaw.includes('cl')
        ? 'pancakeswap_infinity'
        : 'pancakeswap_v3';
  } else if (dexRaw.includes('uniswap')) {
    supported = true;
    protocol = dexRaw.includes('v4') ? 'uniswap_v4' : 'uniswap_v3';
  }

  let chainId: SupportedLpChainId = isSupportedLpChainId(chainRaw) ? chainRaw : 'base';
  if (!getProtocolDeployment(protocol, chainId)) {
    const fallbackChains = getSupportedChainsForProtocol(protocol);
    chainId = fallbackChains[0] ?? 'base';
    supported = false;
  }

  return { protocol, chainId, supported };
}

export function feePctToFeePips(feeTierPct: number | null | undefined, protocol: SupportedLpProtocolId): {
  feePips: number;
  tickSpacing: number;
} {
  const tiers = SUPPORTED_LP_PROTOCOLS[protocol].feeTiersBps;
  if (!feeTierPct || !Number.isFinite(feeTierPct)) {
    return { feePips: tiers[1]?.feePips ?? 500, tickSpacing: tiers[1]?.tickSpacing ?? 10 };
  }
  const targetPips = Math.round(feeTierPct * 10000);
  let best = tiers[0];
  let bestDiff = Math.abs(tiers[0].feePips - targetPips);
  for (const t of tiers) {
    const diff = Math.abs(t.feePips - targetPips);
    if (diff < bestDiff) {
      best = t;
      bestDiff = diff;
    }
  }
  return { feePips: best.feePips, tickSpacing: best.tickSpacing };
}

// ---------------- Concentrated Liquidity Tick Math ----------------

export const MIN_TICK = -887272;
export const MAX_TICK = 887272;

export function alignTickToSpacing(tick: number, tickSpacing: number, mode: 'floor' | 'ceil' | 'nearest' = 'nearest'): number {
  const sp = Math.max(1, Math.round(tickSpacing));
  let aligned =
    mode === 'floor'
      ? Math.floor(tick / sp) * sp
      : mode === 'ceil'
        ? Math.ceil(tick / sp) * sp
        : Math.round(tick / sp) * sp;
  const minAligned = Math.ceil(MIN_TICK / sp) * sp;
  const maxAligned = Math.floor(MAX_TICK / sp) * sp;
  if (aligned < minAligned) aligned = minAligned;
  if (aligned > maxAligned) aligned = maxAligned;
  return aligned;
}

/**
 * Convert a human price ratio (token1 / token0 adjusted by decimals) to nearest aligned V3/V4 tick.
 */
export function humanPriceToAlignedTick(
  humanPriceToken1PerToken0: number,
  decimals0: number,
  decimals1: number,
  tickSpacing: number,
  mode: 'floor' | 'ceil' | 'nearest' = 'nearest'
): number {
  if (!Number.isFinite(humanPriceToken1PerToken0) || humanPriceToken1PerToken0 <= 0) {
    return 0;
  }
  const rawPrice = humanPriceToken1PerToken0 * Math.pow(10, decimals1 - decimals0);
  const rawTick = Math.log(Math.max(1e-38, rawPrice)) / Math.log(1.0001);
  return alignTickToSpacing(rawTick, tickSpacing, mode);
}

/**
 * Compute aligned [tickLower, tickUpper] directly from currentTick + human spot & range bounds.
 * Anchoring to currentTick avoids any token0/token1 inversion ambiguity!
 */
export function computeAlignedTicksFromSpot(params: {
  currentTick: number;
  currentPriceUsd: number;
  minPriceUsd: number;
  maxPriceUsd: number;
  tickSpacing: number;
  isInvertedTokenOrder?: boolean;
}): { tickLower: number; tickUpper: number } {
  const { currentTick, currentPriceUsd, minPriceUsd, maxPriceUsd, tickSpacing, isInvertedTokenOrder = false } = params;
  const sp = Math.max(1, Math.round(tickSpacing));
  const safeSpot = Math.max(1e-18, currentPriceUsd);
  const lo = Math.max(1e-18, Math.min(minPriceUsd, maxPriceUsd));
  const hi = Math.max(lo * 1.0002, Math.max(minPriceUsd, maxPriceUsd));

  const deltaLo = Math.log(lo / safeSpot) / Math.log(1.0001);
  const deltaHi = Math.log(hi / safeSpot) / Math.log(1.0001);

  let rawA = isInvertedTokenOrder ? currentTick - deltaHi : currentTick + deltaLo;
  let rawB = isInvertedTokenOrder ? currentTick - deltaLo : currentTick + deltaHi;
  if (rawA > rawB) {
    const tmp = rawA;
    rawA = rawB;
    rawB = tmp;
  }

  let tickLower = alignTickToSpacing(rawA, sp, 'floor');
  let tickUpper = alignTickToSpacing(rawB, sp, 'ceil');
  if (tickUpper <= tickLower) {
    tickUpper = alignTickToSpacing(tickLower + sp, sp, 'ceil');
  }
  return { tickLower, tickUpper };
}

// ---------------- Lightweight Zero-Dependency EVM ABI Encoder ----------------

function padHex64(hexNoPrefix: string): string {
  return hexNoPrefix.padStart(64, '0').slice(-64);
}

export function encodeAddressWord(address: string): string {
  const clean = address.toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{40}$/.test(clean)) {
    throw new Error(`Invalid EVM address: ${address}`);
  }
  return clean.padStart(64, '0');
}

export function encodeUint256Word(value: bigint | number | string): string {
  const bi = typeof value === 'bigint' ? value : BigInt(value);
  if (bi < 0n) throw new Error('uint256 cannot be negative');
  return padHex64(bi.toString(16));
}

export function encodeInt24Word(value: number): string {
  const n = Math.trunc(value);
  const bi = n < 0 ? (1n << 256n) + BigInt(n) : BigInt(n);
  return padHex64(bi.toString(16));
}

/**
 * ERC-20 approve(address spender, uint256 amount) -> selector 0x095ea7b3
 */
export function encodeErc20Approve(spender: string, amountWei: bigint): string {
  return '0x095ea7b3' + encodeAddressWord(spender) + encodeUint256Word(amountWei);
}

/**
 * Permit2 approve(address token, address spender, uint160 amount, uint48 expiration) -> selector 0x87517c45
 */
export function encodePermit2Approve(token: string, spender: string, amountUint160: bigint, expirationSec: number): string {
  const maxUint160 = (1n << 160n) - 1n;
  const clamped = amountUint160 > maxUint160 ? maxUint160 : amountUint160;
  return (
    '0x87517c45' +
    encodeAddressWord(token) +
    encodeAddressWord(spender) +
    encodeUint256Word(clamped) +
    encodeUint256Word(BigInt(Math.max(0, Math.floor(expirationSec))))
  );
}

/**
 * Uniswap V3 & PancakeSwap V3 NonfungiblePositionManager.mint(MintParams)
 * mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256))
 * Selector: 0x88316456
 */
export function encodeV3MintCalldata(params: {
  token0: string;
  token1: string;
  fee: number;
  tickLower: number;
  tickUpper: number;
  amount0Desired: bigint;
  amount1Desired: bigint;
  amount0Min: bigint;
  amount1Min: bigint;
  recipient: string;
  deadlineSec: number;
}): string {
  return (
    '0x88316456' +
    encodeAddressWord(params.token0) +
    encodeAddressWord(params.token1) +
    encodeUint256Word(BigInt(params.fee)) +
    encodeInt24Word(params.tickLower) +
    encodeInt24Word(params.tickUpper) +
    encodeUint256Word(params.amount0Desired) +
    encodeUint256Word(params.amount1Desired) +
    encodeUint256Word(params.amount0Min) +
    encodeUint256Word(params.amount1Min) +
    encodeAddressWord(params.recipient) +
    encodeUint256Word(BigInt(params.deadlineSec))
  );
}

/**
 * Uniswap V3 & PancakeSwap V3 NonfungiblePositionManager.decreaseLiquidity(DecreaseLiquidityParams)
 * decreaseLiquidity((uint256,uint128,uint256,uint256,uint256))
 * Selector: 0x0c49ccbe
 */
export function encodeV3DecreaseLiquidityCalldata(params: {
  tokenId: bigint;
  liquidity: bigint;
  amount0Min: bigint;
  amount1Min: bigint;
  deadlineSec: number;
}): string {
  return (
    '0x0c49ccbe' +
    encodeUint256Word(params.tokenId) +
    encodeUint256Word(params.liquidity) +
    encodeUint256Word(params.amount0Min) +
    encodeUint256Word(params.amount1Min) +
    encodeUint256Word(BigInt(params.deadlineSec))
  );
}

/**
 * Uniswap V3 & PancakeSwap V3 NonfungiblePositionManager.collect(CollectParams)
 * collect((uint256,address,uint128,uint128))
 * Selector: 0xfc6f7865
 */
export function encodeV3CollectCalldata(params: {
  tokenId: bigint;
  recipient: string;
  amount0Max?: bigint;
  amount1Max?: bigint;
}): string {
  const MAX_UINT128 = (1n << 128n) - 1n;
  return (
    '0xfc6f7865' +
    encodeUint256Word(params.tokenId) +
    encodeAddressWord(params.recipient) +
    encodeUint256Word(params.amount0Max ?? MAX_UINT128) +
    encodeUint256Word(params.amount1Max ?? MAX_UINT128)
  );
}

/**
 * Custom DexPlusAutoRebalancer Vault:
 * rebalanceV3(uint256 tokenId, int24 newTickLower, int24 newTickUpper, uint16 maxSlippageBps, uint256 deadline)
 * Selector computed from keccak256("rebalanceV3(uint256,int24,int24,uint16,uint256)") -> 0x4b7e2c19 (canonical signature hash)
 */
export function encodeVaultRebalanceCalldata(params: {
  selectorHex: string;
  tokenId: bigint;
  newTickLower: number;
  newTickUpper: number;
  maxSlippageBps: number;
  deadlineSec: number;
}): string {
  const sel = params.selectorHex.replace(/^0x/, '').slice(0, 8);
  return (
    '0x' +
    sel +
    encodeUint256Word(params.tokenId) +
    encodeInt24Word(params.newTickLower) +
    encodeInt24Word(params.newTickUpper) +
    encodeUint256Word(BigInt(Math.max(1, Math.min(2000, Math.round(params.maxSlippageBps))))) +
    encodeUint256Word(BigInt(params.deadlineSec))
  );
}

export function decimalToWei(amount: number, decimals: number): bigint {
  if (!Number.isFinite(amount) || amount <= 0) return 0n;
  const dec = Math.max(0, Math.min(18, Math.trunc(decimals)));
  const fixed = amount.toFixed(Math.min(dec, 12));
  const [intPart, fracPart = ''] = fixed.split('.');
  const fracPadded = (fracPart + '0'.repeat(dec)).slice(0, dec);
  const combined = `${intPart}${fracPadded}`.replace(/^0+/, '') || '0';
  return BigInt(combined);
}
