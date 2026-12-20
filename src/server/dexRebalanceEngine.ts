import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Express, Request, Response } from 'express';
import { verifyMutationCsrf } from './accountStore.ts';
import {
  LP_CHAIN_META,
  PERMIT2_ADDRESS,
  SUPPORTED_LP_PROTOCOLS,
  computeAlignedTicksFromSpot,
  decimalToWei,
  encodeErc20Approve,
  encodePermit2Approve,
  encodeV3CollectCalldata,
  encodeV3DecreaseLiquidityCalldata,
  encodeV3MintCalldata,
  feePctToFeePips,
  getProtocolDeployment,
  isSupportedLpChainId,
  isSupportedLpProtocolId,
  type SupportedLpChainId,
  type SupportedLpProtocolId,
} from '../lib/dexProtocols.ts';

const EVM_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const TX_HASH_RE = /^0x[a-fA-F0-9]{64}$/;
const TOKEN_ID_RE = /^[0-9]{1,36}$/;

export type RebalanceExecutionMode = 'wallet_one_click' | 'custom_vault';
export type PositionRangeHealth = 'in_range' | 'near_edge' | 'out_of_range_low' | 'out_of_range_high' | 'unknown';

export interface AdminLpPositionRecord {
  id: string;
  createdAtMs: number;
  updatedAtMs: number;
  createdBy: string;

  protocol: SupportedLpProtocolId;
  chainId: SupportedLpChainId;
  poolAddress: string; // V3 pool address or V4/Infinity PoolId
  displayPair: string;
  baseSymbol: string;
  quoteSymbol: string;
  token0Address: string;
  token1Address: string;
  token0Decimals: number;
  token1Decimals: number;
  feePips: number;
  tickSpacing: number;
  hooksAddress: string; // 0x000...000 for V3 or V4/Infinity hookless pools

  ownerWallet: string;
  nftTokenId: string; // Optional on-chain NFT tokenId
  onChainLiquidity: string; // uint128 as string if read on-chain
  depositUsd: number;

  // Current active bounds
  minPrice: number;
  maxPrice: number;
  tickLower: number;
  tickUpper: number;
  lastSpotPrice: number;
  lastCurrentTick: number | null;

  // Auto-Rebalance Policy
  autoRebalanceEnabled: boolean;
  executionMode: RebalanceExecutionMode;
  rangeWidthPct: number; // Symmetric ±% width for newly rebalanced range
  triggerBufferPct: number; // Trigger near_edge when within X% of boundary (0 = only when out of range)
  cooldownMinutes: number;
  maxSlippageBps: number; // e.g., 50 = 0.50%
  autoCompoundFees: boolean;

  // Live Monitor Status
  health: PositionRangeHealth;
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

export interface RebalanceEventLog {
  id: string;
  ts: number;
  positionId: string;
  protocol: SupportedLpProtocolId;
  chainId: SupportedLpChainId;
  displayPair: string;
  kind: 'created' | 'check' | 'trigger' | 'tx_prepared' | 'tx_confirmed' | 'policy_updated' | 'vault_updated';
  message: string;
  txHash?: string;
}

interface PersistedDexRebalanceState {
  version: 1;
  vaultContracts: Partial<Record<SupportedLpChainId, string>>;
  positions: AdminLpPositionRecord[];
  logs: RebalanceEventLog[];
}

export interface PreparedTxStep {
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

interface RpcCallItem {
  to: string;
  data: string;
}

const DEFAULT_FALLBACK_RPCS: Partial<Record<SupportedLpChainId, string>> = {
  ethereum: 'https://ethereum-rpc.publicnode.com',
  base: 'https://base-rpc.publicnode.com',
  arbitrum: 'https://arbitrum-one-rpc.publicnode.com',
  optimism: 'https://optimism-rpc.publicnode.com',
  polygon: 'https://polygon-bor-rpc.publicnode.com',
  bsc: 'https://bsc-rpc.publicnode.com',
  avalanche: 'https://avalanche-c-chain-rpc.publicnode.com',
  linea: 'https://linea-rpc.publicnode.com',
  unichain: 'https://mainnet.unichain.org',
};

function decodeSignedInt24(wordHex: string): number {
  const clean = wordHex.replace(/^0x/, '').padStart(64, '0').slice(-64);
  const raw = BigInt('0x' + clean);
  const signed = raw >= 1n << 255n ? raw - (1n << 256n) : raw;
  return Number(signed);
}

function decodeUintWord(wordHex: string): bigint {
  const clean = wordHex.replace(/^0x/, '').padStart(64, '0').slice(-64);
  return BigInt('0x' + clean);
}

function decodeAddressFromWord(wordHex: string): string {
  const clean = wordHex.replace(/^0x/, '').padStart(64, '0').slice(-40);
  return '0x' + clean.toLowerCase();
}

async function rpcBatchEthCall(rpcUrl: string, calls: RpcCallItem[]): Promise<(string | null)[]> {
  if (calls.length === 0) return [];
  const body = calls.map((c, idx) => ({
    jsonrpc: '2.0',
    id: idx + 1,
    method: 'eth_call',
    params: [{ to: c.to, data: c.data }, 'latest'],
  }));
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) return calls.map(() => null);
  const json = (await res.json()) as Array<{ id?: number; result?: string }> | { result?: string };
  if (!Array.isArray(json)) return calls.map(() => null);
  const byId = new Map<number, string | null>();
  for (const item of json) {
    if (typeof item.id === 'number') {
      byId.set(item.id, typeof item.result === 'string' && item.result.startsWith('0x') ? item.result : null);
    }
  }
  return calls.map((_, idx) => byId.get(idx + 1) ?? null);
}

async function fetchDexScreenerSpotPrice(chainId: string, pairAddress: string): Promise<number | null> {
  if (!pairAddress || pairAddress.length < 16) return null;
  try {
    const res = await fetch(
      `https://api.dexscreener.com/latest/dex/pairs/${encodeURIComponent(chainId)}/${encodeURIComponent(pairAddress)}`,
      { signal: AbortSignal.timeout(5500) }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { pair?: { priceUsd?: string }; pairs?: Array<{ priceUsd?: string }> };
    const p = data.pair ?? data.pairs?.[0];
    const num = p?.priceUsd ? Number(p.priceUsd) : NaN;
    return Number.isFinite(num) && num > 0 ? num : null;
  } catch {
    return null;
  }
}

export interface AccessControlAuthResolver {
  resolveRequestChatAuth: (req: { headers: Record<string, string | string[] | undefined> }) => Promise<{
    authenticated: boolean;
    email: string;
    displayName: string;
    isAdmin: boolean;
    isOwnerAdmin: boolean;
  }>;
}

export function registerAdminDexRebalanceRoutes(
  app: Express,
  cacheDir: string,
  accessControl: AccessControlAuthResolver,
  rpcMap: Record<string, string>
): void {
  const safeBaseDir = path.resolve(cacheDir);
  const storePath = path.resolve(safeBaseDir, 'dex-admin-rebalance.json');
  if (!storePath.startsWith(safeBaseDir + path.sep)) {
    throw new Error('Invalid cacheDir path for dex-admin-rebalance store');
  }

  let state: PersistedDexRebalanceState = {
    version: 1,
    vaultContracts: {},
    positions: [],
    logs: [],
  };

  try {
    if (fs.existsSync(storePath)) {
      const raw = JSON.parse(fs.readFileSync(storePath, 'utf8')) as Partial<PersistedDexRebalanceState>;
      if (raw && typeof raw === 'object') {
        state = {
          version: 1,
          vaultContracts: raw.vaultContracts && typeof raw.vaultContracts === 'object' ? raw.vaultContracts : {},
          positions: Array.isArray(raw.positions) ? raw.positions : [],
          logs: Array.isArray(raw.logs) ? raw.logs.slice(0, 120) : [],
        };
      }
    }
  } catch {
    // start with clean empty state on corrupted file
  }

  const persist = () => {
    try {
      fs.mkdirSync(safeBaseDir, { recursive: true });
      const tmp = `${storePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
      fs.renameSync(tmp, storePath);
    } catch {
      // ignore non-fatal disk errors
    }
  };

  const pushLog = (entry: Omit<RebalanceEventLog, 'id' | 'ts'>) => {
    state.logs.unshift({
      id: crypto.randomBytes(6).toString('hex'),
      ts: Date.now(),
      ...entry,
    });
    if (state.logs.length > 100) {
      state.logs = state.logs.slice(0, 100);
    }
  };

  const getRpcUrl = (chainId: SupportedLpChainId): string | null => {
    return rpcMap[chainId] ?? DEFAULT_FALLBACK_RPCS[chainId] ?? null;
  };

  // Strict server-side admin verification helper
  const requireAdmin = async (req: Request, res: Response, isMutation: boolean): Promise<{ email: string } | null> => {
    if (isMutation && !verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است (بررسی امنیتی Origin/CSRF).' });
      return null;
    }
    const auth = await accessControl.resolveRequestChatAuth(req);
    if (!auth.isAdmin) {
      res.status(403).json({ error: 'دسترسی به سیستم نقدینگی و اتو ریبالانس فقط برای مدیران سایت مجاز است.' });
      return null;
    }
    return { email: auth.email || 'admin' };
  };

  // Live on-chain & DexScreener position health check + rebalance target calculator
  const evaluatePositionHealth = async (pos: AdminLpPositionRecord, emitLog = false): Promise<AdminLpPositionRecord> => {
    const rpcUrl = getRpcUrl(pos.chainId);
    const dep = getProtocolDeployment(pos.protocol, pos.chainId);

    // 1. Read live spot price + optional on-chain slot0 & V3 NFT positions(tokenId)
    let liveSpot = pos.lastSpotPrice;
    let liveTick = pos.lastCurrentTick;

    const calls: RpcCallItem[] = [];
    const callTags: string[] = [];

    const isV3Architecture = pos.protocol === 'uniswap_v3' || pos.protocol === 'pancakeswap_v3';

    if (rpcUrl && isV3Architecture && EVM_ADDRESS_RE.test(pos.poolAddress)) {
      calls.push({ to: pos.poolAddress, data: '0x3850c7bd' }); // slot0()
      callTags.push('slot0');
    }

    if (rpcUrl && isV3Architecture && dep && TOKEN_ID_RE.test(pos.nftTokenId)) {
      const tokenIdHex = BigInt(pos.nftTokenId).toString(16).padStart(64, '0');
      calls.push({ to: dep.positionManager, data: '0x99fbab88' + tokenIdHex }); // positions(uint256)
      callTags.push('nft_pos');
    }

    const [rpcResults, dsSpot] = await Promise.all([
      rpcUrl && calls.length > 0 ? rpcBatchEthCall(rpcUrl, calls).catch(() => []) : Promise.resolve([]),
      fetchDexScreenerSpotPrice(pos.chainId, pos.poolAddress),
    ]);

    if (dsSpot && dsSpot > 0) {
      liveSpot = dsSpot;
    }

    for (let i = 0; i < callTags.length; i++) {
      const tag = callTags[i];
      const hex = rpcResults[i];
      if (!hex || hex.length < 66) continue;
      const body = hex.slice(2);
      if (tag === 'slot0' && body.length >= 128) {
        liveTick = decodeSignedInt24(body.slice(64, 128));
      } else if (tag === 'nft_pos' && body.length >= 64 * 8) {
        const nftToken0 = decodeAddressFromWord(body.slice(64 * 2, 64 * 3));
        const nftToken1 = decodeAddressFromWord(body.slice(64 * 3, 64 * 4));
        const nftTickLower = decodeSignedInt24(body.slice(64 * 5, 64 * 6));
        const nftTickUpper = decodeSignedInt24(body.slice(64 * 6, 64 * 7));
        const nftLiquidity = decodeUintWord(body.slice(64 * 7, 64 * 8));
        if (EVM_ADDRESS_RE.test(nftToken0) && EVM_ADDRESS_RE.test(nftToken1)) {
          pos.token0Address = nftToken0;
          pos.token1Address = nftToken1;
        }
        if (nftTickUpper > nftTickLower) {
          pos.tickLower = nftTickLower;
          pos.tickUpper = nftTickUpper;
        }
        pos.onChainLiquidity = nftLiquidity.toString();
      }
    }

    pos.lastSpotPrice = liveSpot;
    pos.lastCurrentTick = liveTick;
    pos.lastCheckedAtMs = Date.now();

    // 2. Evaluate range health (using tick bounds if on-chain V3 slot0 + ticks exist, or human spot price bounds)
    let health: PositionRangeHealth = 'unknown';
    let reason = 'در انتظار داده قیمت لحظه‌ای استخر';

    const span = Math.max(1e-18, pos.maxPrice - pos.minPrice);
    const bufferAbs = span * (Math.max(0, Math.min(25, pos.triggerBufferPct)) / 100);

    if (liveSpot > 0 && pos.minPrice > 0 && pos.maxPrice > pos.minPrice) {
      if (liveSpot < pos.minPrice) {
        health = 'out_of_range_low';
        reason = 'قیمت زیر کف بازه رفته است (۱۰۰٪ توکن پایه · کسب فی متوقف)';
      } else if (liveSpot > pos.maxPrice) {
        health = 'out_of_range_high';
        reason = 'قیمت از سقف بازه عبور کرده است (۱۰۰٪ توکن دوم · کسب فی متوقف)';
      } else if (bufferAbs > 0 && (liveSpot <= pos.minPrice + bufferAbs || liveSpot >= pos.maxPrice - bufferAbs)) {
        health = 'near_edge';
        reason = `قیمت به حاشیه ${pos.triggerBufferPct}% مرز بازه نزدیک شده است`;
      } else {
        health = 'in_range';
        reason = 'داخل بازه فعال · در حال کسب کارمزد';
      }
    }

    const prevHealth = pos.health;
    pos.health = health;
    pos.rebalanceReason = reason;

    // 3. Calculate centered target rebalance range & cooldown gate
    const cooldownMs = Math.max(0, pos.cooldownMinutes) * 60 * 1000;
    const cooldownElapsed = !pos.lastRebalancedAtMs || Date.now() - pos.lastRebalancedAtMs >= cooldownMs;
    const needsRebalance =
      health === 'out_of_range_low' || health === 'out_of_range_high' || health === 'near_edge';

    if (liveSpot > 0) {
      const halfFrac = Math.max(0.1, Math.min(90, pos.rangeWidthPct)) / 100;
      const newMin = liveSpot * (1 - halfFrac);
      const newMax = liveSpot * (1 + halfFrac);
      pos.suggestedMinPrice = newMin;
      pos.suggestedMaxPrice = newMax;
      const { tickLower, tickUpper } = computeAlignedTicksFromSpot({
        currentTick: liveTick ?? Math.round((pos.tickLower + pos.tickUpper) / 2),
        currentPriceUsd: liveSpot,
        minPriceUsd: newMin,
        maxPriceUsd: newMax,
        tickSpacing: pos.tickSpacing,
      });
      pos.suggestedTickLower = tickLower;
      pos.suggestedTickUpper = tickUpper;
    }

    pos.rebalanceReady = Boolean(pos.autoRebalanceEnabled && needsRebalance && cooldownElapsed);
    pos.updatedAtMs = Date.now();

    if (emitLog || (prevHealth !== health && needsRebalance)) {
      pushLog({
        positionId: pos.id,
        protocol: pos.protocol,
        chainId: pos.chainId,
        displayPair: pos.displayPair,
        kind: needsRebalance ? 'trigger' : 'check',
        message: `${reason}${pos.rebalanceReady ? ' — آماده اجرای ریبالانس' : ''}`,
      });
    }

    return pos;
  };

  // Background monitor: every 45s check active positions with autoRebalanceEnabled
  let monitorBusy = false;
  const monitorInterval = setInterval(() => {
    if (monitorBusy) return;
    const activePositions = state.positions.filter((p) => p.autoRebalanceEnabled);
    if (activePositions.length === 0) return;
    monitorBusy = true;
    void (async () => {
      try {
        for (const pos of activePositions.slice(0, 15)) {
          await evaluatePositionHealth(pos, false);
        }
        persist();
      } catch {
        // ignore transient RPC errors
      } finally {
        monitorBusy = false;
      }
    })();
  }, 45_000);
  monitorInterval.unref?.();

  // ---------------- Admin-Only REST Routes ----------------

  // 1. GET full admin DEX LP & Auto-Rebalance state
  app.get('/api/admin/dex-rebalance/state', async (req, res) => {
    const admin = await requireAdmin(req, res, false);
    if (!admin) return;

    res.json({
      ok: true,
      operatorEnvConfigured: Boolean(process.env.DEX_REBALANCE_OPERATOR_KEY?.trim()),
      vaultContracts: state.vaultContracts,
      positions: state.positions,
      logs: state.logs.slice(0, 40),
      supportedProtocols: Object.values(SUPPORTED_LP_PROTOCOLS).map((p) => ({
        id: p.id,
        name: p.name,
        family: p.family,
        architecture: p.architecture,
        chains: Object.keys(p.deployments),
      })),
    });
  });

  // 2. POST prepare unsigned EVM transactions to OPEN a new LP position (Uniswap V3/V4, PancakeSwap V3/Infinity)
  app.post('/api/admin/dex-rebalance/prepare-open', async (req, res) => {
    const admin = await requireAdmin(req, res, true);
    if (!admin) return;

    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const protocol = body.protocol;
      const chainId = body.chainId;
      if (!isSupportedLpProtocolId(protocol)) {
        res.status(400).json({ error: 'پروتکل انتخابی مجاز نیست. فقط Uniswap V3/V4 و PancakeSwap V3/Infinity پشتیبانی می‌شوند.' });
        return;
      }
      if (!isSupportedLpChainId(chainId)) {
        res.status(400).json({ error: 'شبکه انتخابی معتبر نیست.' });
        return;
      }
      const deployment = getProtocolDeployment(protocol, chainId);
      if (!deployment) {
        res.status(400).json({ error: `${SUPPORTED_LP_PROTOCOLS[protocol].name} روی شبکه ${LP_CHAIN_META[chainId].label} فعال نیست.` });
        return;
      }

      const recipient = String(body.recipient ?? '').trim();
      const tokenA = String(body.token0Address ?? '').trim();
      const tokenB = String(body.token1Address ?? '').trim();
      if (!EVM_ADDRESS_RE.test(recipient)) {
        res.status(400).json({ error: 'آدرس کیف‌پول مدیر معتبر نیست. ابتدا متامسک یا ربی را متصل کنید.' });
        return;
      }
      if (!EVM_ADDRESS_RE.test(tokenA) || !EVM_ADDRESS_RE.test(tokenB) || tokenA.toLowerCase() === tokenB.toLowerCase()) {
        res.status(400).json({ error: 'آدرس قرارداد هر دو توکن استخر (Token0 و Token1) باید آدرس معتبر EVM باشد.' });
        return;
      }

      const amount0Human = Math.max(0, Number(body.amount0Human ?? 0));
      const amount1Human = Math.max(0, Number(body.amount1Human ?? 0));
      const decimals0 = Math.max(0, Math.min(18, Math.round(Number(body.token0Decimals ?? 18))));
      const decimals1 = Math.max(0, Math.min(18, Math.round(Number(body.token1Decimals ?? 6))));
      const minPrice = Number(body.minPrice ?? 0);
      const maxPrice = Number(body.maxPrice ?? 0);
      const spotPrice = Number(body.spotPrice ?? 0);
      const currentTick = Number.isFinite(Number(body.currentTick)) ? Math.round(Number(body.currentTick)) : 0;
      const maxSlippageBps = Math.max(5, Math.min(1500, Math.round(Number(body.maxSlippageBps ?? 50))));
      const feeTierPct = Number(body.feeTierPct ?? 0.05);
      const { feePips, tickSpacing } = feePctToFeePips(feeTierPct, protocol);

      if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice) || minPrice <= 0 || maxPrice <= minPrice) {
        res.status(400).json({ error: 'بازه قیمتی کف و سقف (Min/Max) نامعتبر است.' });
        return;
      }

      // Canonical EVM token sorting (token0 < token1)
      const isSwapped = tokenA.toLowerCase() > tokenB.toLowerCase();
      const sortedToken0 = isSwapped ? tokenB : tokenA;
      const sortedToken1 = isSwapped ? tokenA : tokenB;
      const sortedDec0 = isSwapped ? decimals1 : decimals0;
      const sortedDec1 = isSwapped ? decimals0 : decimals1;
      const sortedAmt0 = decimalToWei(isSwapped ? amount1Human : amount0Human, sortedDec0);
      const sortedAmt1 = decimalToWei(isSwapped ? amount0Human : amount1Human, sortedDec1);

      if (sortedAmt0 === 0n && sortedAmt1 === 0n) {
        res.status(400).json({ error: 'مقدار حداقل یکی از دو توکن برای باز کردن نقدینگی باید بزرگتر از صفر باشد.' });
        return;
      }

      const { tickLower, tickUpper } = computeAlignedTicksFromSpot({
        currentTick,
        currentPriceUsd: spotPrice > 0 ? spotPrice : (minPrice + maxPrice) / 2,
        minPriceUsd: minPrice,
        maxPriceUsd: maxPrice,
        tickSpacing,
      });

      const slippageFactor = BigInt(Math.max(1, 10000 - maxSlippageBps));
      const amount0Min = (sortedAmt0 * slippageFactor) / 10000n;
      const amount1Min = (sortedAmt1 * slippageFactor) / 10000n;
      const deadlineSec = Math.floor(Date.now() / 1000) + 20 * 60;
      const chainHex = LP_CHAIN_META[chainId].hexChainId;

      const steps: PreparedTxStep[] = [];

      if (protocol === 'uniswap_v3' || protocol === 'pancakeswap_v3') {
        if (sortedAmt0 > 0n) {
          steps.push({
            stepNumber: steps.length + 1,
            title: 'تایید دسترسی Token0 (Approve)',
            description: `اجازه برداشت Token0 به قرارداد ${SUPPORTED_LP_PROTOCOLS[protocol].name} PositionManager`,
            to: sortedToken0,
            data: encodeErc20Approve(deployment.positionManager, sortedAmt0),
            valueHex: '0x0',
            chainIdHex: chainHex,
            numericChainId: deployment.numericChainId,
            executableViaWallet: true,
          });
        }
        if (sortedAmt1 > 0n) {
          steps.push({
            stepNumber: steps.length + 1,
            title: 'تایید دسترسی Token1 (Approve)',
            description: `اجازه برداشت Token1 به قرارداد ${SUPPORTED_LP_PROTOCOLS[protocol].name} PositionManager`,
            to: sortedToken1,
            data: encodeErc20Approve(deployment.positionManager, sortedAmt1),
            valueHex: '0x0',
            chainIdHex: chainHex,
            numericChainId: deployment.numericChainId,
            executableViaWallet: true,
          });
        }
        steps.push({
          stepNumber: steps.length + 1,
          title: `باز کردن نقدینگی روی ${SUPPORTED_LP_PROTOCOLS[protocol].name} (Mint NFT)`,
          description: `بازه تیک [${tickLower} تا ${tickUpper}] · فی ${(feePips / 10000).toFixed(2)}% · اسلیپیج مجاز ${(maxSlippageBps / 100).toFixed(2)}%`,
          to: deployment.positionManager,
          data: encodeV3MintCalldata({
            token0: sortedToken0,
            token1: sortedToken1,
            fee: feePips,
            tickLower,
            tickUpper,
            amount0Desired: sortedAmt0,
            amount1Desired: sortedAmt1,
            amount0Min,
            amount1Min,
            recipient,
            deadlineSec,
          }),
          valueHex: '0x0',
          chainIdHex: chainHex,
          numericChainId: deployment.numericChainId,
          executableViaWallet: true,
        });
      } else {
        // Uniswap V4 & PancakeSwap Infinity use Permit2 -> PositionManager / CLPositionManager
        const permitExp = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
        if (sortedAmt0 > 0n) {
          steps.push({
            stepNumber: steps.length + 1,
            title: 'مرحله ۱: تایید Token0 روی Permit2',
            description: `تایید استاندارد Permit2 برای ${SUPPORTED_LP_PROTOCOLS[protocol].name}`,
            to: sortedToken0,
            data: encodeErc20Approve(PERMIT2_ADDRESS, sortedAmt0),
            valueHex: '0x0',
            chainIdHex: chainHex,
            numericChainId: deployment.numericChainId,
            executableViaWallet: true,
          });
          steps.push({
            stepNumber: steps.length + 1,
            title: `مرحله ۲: مجوز Permit2 به ${protocol === 'pancakeswap_infinity' ? 'CLPositionManager' : 'V4 PositionManager'}`,
            description: `ثبت سقف مجوز Token0 روی ${deployment.positionManager}`,
            to: PERMIT2_ADDRESS,
            data: encodePermit2Approve(sortedToken0, deployment.positionManager, sortedAmt0, permitExp),
            valueHex: '0x0',
            chainIdHex: chainHex,
            numericChainId: deployment.numericChainId,
            executableViaWallet: true,
          });
        }
        if (sortedAmt1 > 0n) {
          steps.push({
            stepNumber: steps.length + 1,
            title: 'مرحله ۳: تایید Token1 روی Permit2',
            description: `تایید استاندارد Permit2 برای ${SUPPORTED_LP_PROTOCOLS[protocol].name}`,
            to: sortedToken1,
            data: encodeErc20Approve(PERMIT2_ADDRESS, sortedAmt1),
            valueHex: '0x0',
            chainIdHex: chainHex,
            numericChainId: deployment.numericChainId,
            executableViaWallet: true,
          });
          steps.push({
            stepNumber: steps.length + 1,
            title: `مرحله ۴: مجوز Permit2 Token1 به ${protocol === 'pancakeswap_infinity' ? 'CLPositionManager' : 'V4 PositionManager'}`,
            description: `ثبت سقف مجوز Token1 روی ${deployment.positionManager}`,
            to: PERMIT2_ADDRESS,
            data: encodePermit2Approve(sortedToken1, deployment.positionManager, sortedAmt1, permitExp),
            valueHex: '0x0',
            chainIdHex: chainHex,
            numericChainId: deployment.numericChainId,
            executableViaWallet: true,
          });
        }
      }

      res.json({
        ok: true,
        protocol,
        chainId,
        deployment,
        sortedToken0,
        sortedToken1,
        tickLower,
        tickUpper,
        feePips,
        tickSpacing,
        deadlineSec,
        singletonNote:
          protocol === 'uniswap_v4' || protocol === 'pancakeswap_infinity'
            ? `مجوزهای Permit2 برای ${SUPPORTED_LP_PROTOCOLS[protocol].name} آماده امضا هستند؛ برای اجرای modifyLiquidities روی استخرهای دارای Hook، قرارداد اختصاصی DexPlusAutoRebalancer یا PoolKey دقیق استخر استفاده می‌شود.`
            : null,
        steps,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در آماده‌سازی تراکنش نقدینگی' });
    }
  });

  // 3. POST register / save a tracked LP position + Auto-Rebalance policy
  app.post('/api/admin/dex-rebalance/positions', async (req, res) => {
    const admin = await requireAdmin(req, res, true);
    if (!admin) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    const protocol = body.protocol;
    const chainId = body.chainId;
    if (!isSupportedLpProtocolId(protocol)) {
      res.status(400).json({ error: 'فقط پروتکل‌های Uniswap V3/V4 و PancakeSwap V3/Infinity مجاز هستند.' });
      return;
    }
    if (!isSupportedLpChainId(chainId) || !getProtocolDeployment(protocol, chainId)) {
      res.status(400).json({ error: 'شبکه انتخاب‌شده برای این پروتکل پشتیبانی نمی‌شود.' });
      return;
    }

    const poolAddress = String(body.poolAddress ?? '').trim();
    const token0Address = String(body.token0Address ?? '').trim();
    const token1Address = String(body.token1Address ?? '').trim();
    const ownerWallet = String(body.ownerWallet ?? '').trim();
    const hooksRaw = String(body.hooksAddress ?? '').trim();
    const hooksAddress = EVM_ADDRESS_RE.test(hooksRaw) ? hooksRaw : '0x0000000000000000000000000000000000000000';
    const nftTokenIdRaw = String(body.nftTokenId ?? '').trim();
    const nftTokenId = TOKEN_ID_RE.test(nftTokenIdRaw) ? nftTokenIdRaw : '';

    if (ownerWallet && !EVM_ADDRESS_RE.test(ownerWallet)) {
      res.status(400).json({ error: 'آدرس کیف‌پول مالک نامعتبر است.' });
      return;
    }

    const minPrice = Number(body.minPrice ?? 0);
    const maxPrice = Number(body.maxPrice ?? 0);
    const spotPrice = Number(body.spotPrice ?? 0);
    const depositUsd = Math.max(0, Number(body.depositUsd ?? 0));

    if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice) || minPrice <= 0 || maxPrice <= minPrice) {
      res.status(400).json({ error: 'بازه کف و سقف قیمتی معتبر وارد کنید.' });
      return;
    }

    const feeTierPct = Number(body.feeTierPct ?? 0.05);
    const { feePips, tickSpacing } = feePctToFeePips(feeTierPct, protocol);
    const currentTick = Number.isFinite(Number(body.currentTick)) ? Math.round(Number(body.currentTick)) : 0;
    const { tickLower, tickUpper } = computeAlignedTicksFromSpot({
      currentTick,
      currentPriceUsd: spotPrice > 0 ? spotPrice : (minPrice + maxPrice) / 2,
      minPriceUsd: minPrice,
      maxPriceUsd: maxPrice,
      tickSpacing,
    });

    const now = Date.now();
    const pos: AdminLpPositionRecord = {
      id: `lp_${crypto.randomBytes(6).toString('hex')}`,
      createdAtMs: now,
      updatedAtMs: now,
      createdBy: admin.email,
      protocol,
      chainId,
      poolAddress: poolAddress.slice(0, 80),
      displayPair: String(body.displayPair ?? 'TOKEN0 / TOKEN1').slice(0, 48),
      baseSymbol: String(body.baseSymbol ?? 'TOKEN0').slice(0, 20),
      quoteSymbol: String(body.quoteSymbol ?? 'TOKEN1').slice(0, 20),
      token0Address: EVM_ADDRESS_RE.test(token0Address) ? token0Address : '0x0000000000000000000000000000000000000000',
      token1Address: EVM_ADDRESS_RE.test(token1Address) ? token1Address : '0x0000000000000000000000000000000000000000',
      token0Decimals: Math.max(0, Math.min(18, Math.round(Number(body.token0Decimals ?? 18)))),
      token1Decimals: Math.max(0, Math.min(18, Math.round(Number(body.token1Decimals ?? 6)))),
      feePips,
      tickSpacing,
      hooksAddress,
      ownerWallet: EVM_ADDRESS_RE.test(ownerWallet) ? ownerWallet : '',
      nftTokenId,
      onChainLiquidity: '0',
      depositUsd,
      minPrice,
      maxPrice,
      tickLower,
      tickUpper,
      lastSpotPrice: spotPrice > 0 ? spotPrice : (minPrice + maxPrice) / 2,
      lastCurrentTick: Number.isFinite(Number(body.currentTick)) ? currentTick : null,
      autoRebalanceEnabled: body.autoRebalanceEnabled !== false,
      executionMode: body.executionMode === 'custom_vault' ? 'custom_vault' : 'wallet_one_click',
      rangeWidthPct: Math.max(0.2, Math.min(80, Number(body.rangeWidthPct ?? 5))),
      triggerBufferPct: Math.max(0, Math.min(25, Number(body.triggerBufferPct ?? 5))),
      cooldownMinutes: Math.max(1, Math.min(1440, Math.round(Number(body.cooldownMinutes ?? 15)))),
      maxSlippageBps: Math.max(5, Math.min(1500, Math.round(Number(body.maxSlippageBps ?? 50)))),
      autoCompoundFees: body.autoCompoundFees !== false,
      health: 'in_range',
      rebalanceReady: false,
      rebalanceReason: 'پوزیشن ثبت شد · در حال بررسی اولیه',
      suggestedMinPrice: null,
      suggestedMaxPrice: null,
      suggestedTickLower: null,
      suggestedTickUpper: null,
      lastCheckedAtMs: null,
      lastRebalancedAtMs: null,
      rebalanceCount: 0,
      lastTxHash: TX_HASH_RE.test(String(body.txHash ?? '')) ? String(body.txHash) : null,
    };

    await evaluatePositionHealth(pos, false);
    state.positions.unshift(pos);
    if (state.positions.length > 60) {
      state.positions = state.positions.slice(0, 60);
    }

    pushLog({
      positionId: pos.id,
      protocol: pos.protocol,
      chainId: pos.chainId,
      displayPair: pos.displayPair,
      kind: 'created',
      message: `پوزیشن جدید روی ${SUPPORTED_LP_PROTOCOLS[pos.protocol].name} (${LP_CHAIN_META[pos.chainId].label}) با اتو ریبالانس ±${pos.rangeWidthPct}% ثبت شد.`,
      txHash: pos.lastTxHash ?? undefined,
    });
    persist();

    res.json({ ok: true, position: pos });
  });

  // 4. PATCH update auto-rebalance rule / pause / NFT tokenId
  app.patch('/api/admin/dex-rebalance/positions/:id', async (req, res) => {
    const admin = await requireAdmin(req, res, true);
    if (!admin) return;

    const pos = state.positions.find((p) => p.id === req.params.id);
    if (!pos) {
      res.status(404).json({ error: 'پوزیشن پیدا نشد.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.autoRebalanceEnabled === 'boolean') pos.autoRebalanceEnabled = body.autoRebalanceEnabled;
    if (body.executionMode === 'wallet_one_click' || body.executionMode === 'custom_vault') {
      pos.executionMode = body.executionMode;
    }
    if (body.rangeWidthPct !== undefined) {
      const v = Number(body.rangeWidthPct);
      if (Number.isFinite(v)) pos.rangeWidthPct = Math.max(0.2, Math.min(80, v));
    }
    if (body.triggerBufferPct !== undefined) {
      const v = Number(body.triggerBufferPct);
      if (Number.isFinite(v)) pos.triggerBufferPct = Math.max(0, Math.min(25, v));
    }
    if (body.cooldownMinutes !== undefined) {
      const v = Number(body.cooldownMinutes);
      if (Number.isFinite(v)) pos.cooldownMinutes = Math.max(1, Math.min(1440, Math.round(v)));
    }
    if (body.maxSlippageBps !== undefined) {
      const v = Number(body.maxSlippageBps);
      if (Number.isFinite(v)) pos.maxSlippageBps = Math.max(5, Math.min(1500, Math.round(v)));
    }
    if (typeof body.autoCompoundFees === 'boolean') pos.autoCompoundFees = body.autoCompoundFees;
    if (typeof body.nftTokenId === 'string') {
      const cleanId = body.nftTokenId.trim();
      if (cleanId === '' || TOKEN_ID_RE.test(cleanId)) {
        pos.nftTokenId = cleanId;
      }
    }

    await evaluatePositionHealth(pos, false);
    pushLog({
      positionId: pos.id,
      protocol: pos.protocol,
      chainId: pos.chainId,
      displayPair: pos.displayPair,
      kind: 'policy_updated',
      message: `تنظیمات اتو ریبالانس بروزرسانی شد (${pos.autoRebalanceEnabled ? 'فعال' : 'متوقف'} · ±${pos.rangeWidthPct}%).`,
    });
    persist();
    res.json({ ok: true, position: pos });
  });

  // 5. DELETE remove tracked position
  app.delete('/api/admin/dex-rebalance/positions/:id', async (req, res) => {
    const admin = await requireAdmin(req, res, true);
    if (!admin) return;

    const before = state.positions.length;
    state.positions = state.positions.filter((p) => p.id !== req.params.id);
    if (state.positions.length === before) {
      res.status(404).json({ error: 'پوزیشن پیدا نشد.' });
      return;
    }
    persist();
    res.json({ ok: true });
  });

  // 6. POST immediate on-chain check for a tracked position
  app.post('/api/admin/dex-rebalance/positions/:id/check', async (req, res) => {
    const admin = await requireAdmin(req, res, true);
    if (!admin) return;

    const pos = state.positions.find((p) => p.id === req.params.id);
    if (!pos) {
      res.status(404).json({ error: 'پوزیشن پیدا نشد.' });
      return;
    }
    await evaluatePositionHealth(pos, true);
    persist();
    res.json({ ok: true, position: pos });
  });

  // 7. POST build ready-to-sign rebalance transactions for a tracked position
  app.post('/api/admin/dex-rebalance/positions/:id/prepare-rebalance', async (req, res) => {
    const admin = await requireAdmin(req, res, true);
    if (!admin) return;

    const pos = state.positions.find((p) => p.id === req.params.id);
    if (!pos) {
      res.status(404).json({ error: 'پوزیشن پیدا نشد.' });
      return;
    }

    await evaluatePositionHealth(pos, false);
    const deployment = getProtocolDeployment(pos.protocol, pos.chainId);
    if (!deployment) {
      res.status(400).json({ error: 'تنظیمات قرارداد این شبکه یافت نشد.' });
      return;
    }

    const recipient = EVM_ADDRESS_RE.test(String(req.body?.recipient ?? ''))
      ? String(req.body.recipient)
      : pos.ownerWallet;
    if (!EVM_ADDRESS_RE.test(recipient)) {
      res.status(400).json({ error: 'برای ساخت تراکنش ریبالانس، ابتدا کیف‌پول مدیر را متصل کنید.' });
      return;
    }

    const deadlineSec = Math.floor(Date.now() / 1000) + 15 * 60;
    const chainHex = LP_CHAIN_META[pos.chainId].hexChainId;
    const steps: PreparedTxStep[] = [];
    const isV3 = pos.protocol === 'uniswap_v3' || pos.protocol === 'pancakeswap_v3';

    if (isV3 && TOKEN_ID_RE.test(pos.nftTokenId)) {
      const tokenIdBig = BigInt(pos.nftTokenId);
      const liqBig = /^\d+$/.test(pos.onChainLiquidity) ? BigInt(pos.onChainLiquidity) : 0n;
      if (liqBig > 0n) {
        steps.push({
          stepNumber: steps.length + 1,
          title: `برداشت نقدینگی از پوزیشن #${pos.nftTokenId}`,
          description: 'تخلیه ۱۰۰٪ نقدینگی بازه قبلی (decreaseLiquidity)',
          to: deployment.positionManager,
          data: encodeV3DecreaseLiquidityCalldata({
            tokenId: tokenIdBig,
            liquidity: liqBig,
            amount0Min: 0n,
            amount1Min: 0n,
            deadlineSec,
          }),
          valueHex: '0x0',
          chainIdHex: chainHex,
          numericChainId: deployment.numericChainId,
          executableViaWallet: true,
        });
      }
      steps.push({
        stepNumber: steps.length + 1,
        title: `جمع‌آوری اصل سرمایه و کارمزدها (#${pos.nftTokenId})`,
        description: 'دریافت کامل توکن‌ها و فی‌های جمع‌شده در کیف‌پول (collect)',
        to: deployment.positionManager,
        data: encodeV3CollectCalldata({
          tokenId: tokenIdBig,
          recipient,
        }),
        valueHex: '0x0',
        chainIdHex: chainHex,
        numericChainId: deployment.numericChainId,
        executableViaWallet: true,
      });
    }

    pushLog({
      positionId: pos.id,
      protocol: pos.protocol,
      chainId: pos.chainId,
      displayPair: pos.displayPair,
      kind: 'tx_prepared',
      message: `بسته ریبالانس به بازه جدید [${pos.suggestedTickLower ?? pos.tickLower} تا ${pos.suggestedTickUpper ?? pos.tickUpper}] آماده شد.`,
    });
    persist();

    res.json({
      ok: true,
      position: pos,
      deployment,
      vaultContract: state.vaultContracts[pos.chainId] ?? null,
      steps,
    });
  });

  // 8. POST record confirmed rebalance transaction hash & update position bounds
  app.post('/api/admin/dex-rebalance/positions/:id/record-tx', async (req, res) => {
    const admin = await requireAdmin(req, res, true);
    if (!admin) return;

    const pos = state.positions.find((p) => p.id === req.params.id);
    if (!pos) {
      res.status(404).json({ error: 'پوزیشن پیدا نشد.' });
      return;
    }

    const txHash = String(req.body?.txHash ?? '').trim();
    if (!TX_HASH_RE.test(txHash)) {
      res.status(400).json({ error: 'هش تراکنش معتبر نیست.' });
      return;
    }

    if (pos.suggestedMinPrice && pos.suggestedMaxPrice && pos.suggestedMaxPrice > pos.suggestedMinPrice) {
      pos.minPrice = pos.suggestedMinPrice;
      pos.maxPrice = pos.suggestedMaxPrice;
    }
    if (pos.suggestedTickLower !== null && pos.suggestedTickUpper !== null) {
      pos.tickLower = pos.suggestedTickLower;
      pos.tickUpper = pos.suggestedTickUpper;
    }
    const newNft = String(req.body?.newNftTokenId ?? '').trim();
    if (TOKEN_ID_RE.test(newNft)) {
      pos.nftTokenId = newNft;
    }

    pos.lastTxHash = txHash;
    pos.lastRebalancedAtMs = Date.now();
    pos.rebalanceCount += 1;
    pos.health = 'in_range';
    pos.rebalanceReady = false;
    pos.rebalanceReason = 'ریبالانس انجام شد · بازه جدید فعال است';
    pos.updatedAtMs = Date.now();

    pushLog({
      positionId: pos.id,
      protocol: pos.protocol,
      chainId: pos.chainId,
      displayPair: pos.displayPair,
      kind: 'tx_confirmed',
      message: `تراکنش ریبالانس با موفقیت ثبت شد (${txHash.slice(0, 12)}...).`,
      txHash,
    });
    persist();
    res.json({ ok: true, position: pos });
  });

  // 9. POST save custom deployed DexPlusAutoRebalancer Vault contract address for a chain
  app.post('/api/admin/dex-rebalance/vault-config', async (req, res) => {
    const admin = await requireAdmin(req, res, true);
    if (!admin) return;

    const chainId = req.body?.chainId;
    const vaultAddress = String(req.body?.vaultAddress ?? '').trim();
    if (!isSupportedLpChainId(chainId)) {
      res.status(400).json({ error: 'شبکه انتخاب‌شده معتبر نیست.' });
      return;
    }
    if (vaultAddress !== '' && !EVM_ADDRESS_RE.test(vaultAddress)) {
      res.status(400).json({ error: 'آدرس قرارداد اختصاصی Vault باید یک آدرس معتبر 0x باشد.' });
      return;
    }

    if (vaultAddress === '') {
      delete state.vaultContracts[chainId];
    } else {
      state.vaultContracts[chainId] = vaultAddress;
    }

    pushLog({
      positionId: 'vault',
      protocol: 'uniswap_v3',
      chainId,
      displayPair: LP_CHAIN_META[chainId].label,
      kind: 'vault_updated',
      message: vaultAddress
        ? `آدرس قرارداد اختصاصی Vault برای شبکه ${LP_CHAIN_META[chainId].label} ذخیره شد.`
        : `آدرس قرارداد اختصاصی Vault شبکه ${LP_CHAIN_META[chainId].label} پاک شد.`,
    });
    persist();
    res.json({ ok: true, vaultContracts: state.vaultContracts });
  });
}
