/**
 * On-Chain DEX Concentrated Liquidity (CLMM / Uniswap V3 & Algebra) Profile Reader
 *
 * Fetches real tick-by-tick active liquidity curves directly from EVM pool contracts
 * via public JSON-RPC batch eth_call (slot0 / globalState, liquidity, tickSpacing, fee,
 * token0, token1, decimals, tickBitmap, ticks), and falls back to a transparent
 * depth/candle-derived profile on V2 or non-EVM chains (Solana, Sui, TON, etc.).
 */

export interface LiquidityBucket {
  priceLow: number;
  priceHigh: number;
  priceMid: number;
  /** USD-normalized virtual liquidity L_usd on this price band (so ΔV = L_usd * (2√P - √Pa - P/√Pb)) */
  liquidityUsd: number;
  /** Normalized 0..1 intensity for rendering the faint horizontal liquidity mountain */
  intensity: number;
  isCurrent: boolean;
}

export interface DexLiquidityProfileResponse {
  ok: boolean;
  source: 'onchain_v3' | 'estimated';
  protocolLabel: string;
  chainId: string;
  pairAddress: string;
  currentPriceUsd: number;
  feeTierPct: number;
  feeTierSource: 'onchain' | 'metadata' | 'default';
  tvlUsd: number;
  /** USD-normalized virtual liquidity L_usd at the current active tick */
  activeLiquidityUsd: number;
  tickSpacing?: number;
  currentTick?: number;
  token0?: string;
  token1?: string;
  token0Decimals?: number;
  token1Decimals?: number;
  baseIsToken0?: boolean;
  /** Live 5m / 1h / 6h / 24h pool USD volume snapshots from DexScreener / GeckoTerminal */
  volumeWindowsUsd?: {
    m5?: number;
    h1?: number;
    h6?: number;
    h24?: number;
  };
  buckets: LiquidityBucket[];
  updatedAt: number;
}

const EVM_ADDR_40_REGEX = /^0x[a-fA-F0-9]{40}$/;

const CACHE_TTL_MS = 45_000;
const MAX_CACHE_SIZE = 400;
const profileCache = new Map<string, DexLiquidityProfileResponse>();

function decodeSignedInt256(hexWord: string): bigint {
  const clean = hexWord.replace(/^0x/i, '').padStart(64, '0').slice(-64);
  const val = BigInt('0x' + clean);
  const signBit = 1n << 255n;
  if (val >= signBit) {
    return val - (1n << 256n);
  }
  return val;
}

function decodeUint256(hexWord: string): bigint {
  const clean = hexWord.replace(/^0x/i, '').padStart(64, '0').slice(-64);
  return BigInt('0x' + clean);
}

function decodeAddress(hexWord: string): string | null {
  const clean = hexWord.replace(/^0x/i, '').padStart(64, '0').slice(-64);
  const addr = '0x' + clean.slice(24).toLowerCase();
  if (!EVM_ADDR_40_REGEX.test(addr) || addr === '0x0000000000000000000000000000000000000000') {
    return null;
  }
  return addr;
}

function encodeSignedIntWord(value: number): string {
  let v = BigInt(Math.trunc(value));
  if (v < 0n) {
    v = (1n << 256n) + v;
  }
  return v.toString(16).padStart(64, '0');
}

function extractWord(resultHex: string, wordIndex: number): string | null {
  if (typeof resultHex !== 'string' || !resultHex.startsWith('0x')) return null;
  const raw = resultHex.slice(2);
  const start = wordIndex * 64;
  if (raw.length < start + 64) return null;
  return raw.slice(start, start + 64);
}

interface JsonRpcBatchItem {
  id: number;
  to: string;
  data: string;
}

async function rpcBatchCall(
  rpcUrl: string,
  calls: JsonRpcBatchItem[],
  timeoutMs = 5500
): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (calls.length === 0) return out;

  const CHUNK_SIZE = 70;
  for (let i = 0; i < calls.length; i += CHUNK_SIZE) {
    const chunk = calls.slice(i, i + CHUNK_SIZE);
    const body = chunk.map((c) => ({
      jsonrpc: '2.0',
      id: c.id,
      method: 'eth_call',
      params: [{ to: c.to, data: c.data }, 'latest'],
    }));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json = (await res.json()) as Array<{ id?: number; result?: string; error?: unknown }>;
      if (!Array.isArray(json)) continue;
      for (const item of json) {
        if (typeof item.id === 'number' && typeof item.result === 'string' && item.result.startsWith('0x') && item.result.length >= 66) {
          out.set(item.id, item.result);
        }
      }
    } catch {
      clearTimeout(timer);
    }
  }
  return out;
}

/**
 * Compute exact USD-normalized virtual liquidity L_usd from raw V3 liquidity L_raw.
 *
 * In Uniswap V3:
 *   rawPrice1Per0 = 1.0001^tick * 10^(dec0 - dec1)
 * If baseToken is token0:
 *   quotePriceUsd = currentPriceUsd / rawPrice1Per0
 *   L_usd = L_raw * sqrt(quotePriceUsd) / 10^((dec0 + dec1) / 2)
 * If baseToken is token1:
 *   quotePriceUsd = currentPriceUsd * rawPrice1Per0
 *   L_usd = L_raw * sqrt(quotePriceUsd) / 10^((dec0 + dec1) / 2)
 *
 * With this definition, for ANY user deposit in USD across [Pa, Pb] (USD prices):
 *   L_user_usd = depositUsd / (2*sqrt(P) - sqrt(Pa) - P/sqrt(Pb))
 * and the user's exact share of active fees is:
 *   L_user_usd / (L_usd + L_user_usd)
 */
function computeLiquidityUsdScale(params: {
  currentTick: number;
  currentPriceUsd: number;
  dec0: number;
  dec1: number;
  baseIsToken0: boolean;
  tvlUsd: number;
  activeLiquidityRaw: bigint;
}): number {
  const { currentTick, currentPriceUsd, dec0, dec1, baseIsToken0, tvlUsd, activeLiquidityRaw } = params;
  const fallbackScale = () => {
    const activeRawNum = Number(activeLiquidityRaw);
    if (!Number.isFinite(activeRawNum) || activeRawNum <= 0 || currentPriceUsd <= 0) return 0;
    // Reasonable fallback: active V3 virtual liquidity is typically ~1.5x to 4x TVL / (2*sqrt(P))
    const approxVirtualUsd = Math.max(1000, tvlUsd) / (0.32 * Math.sqrt(currentPriceUsd));
    return approxVirtualUsd / activeRawNum;
  };

  if (currentPriceUsd <= 0 || !Number.isFinite(currentTick)) return fallbackScale();

  // log10(rawPrice1Per0) = currentTick * log10(1.0001) + (dec0 - dec1)
  const log10RawPrice = currentTick * Math.log10(1.0001) + (dec0 - dec1);
  if (!Number.isFinite(log10RawPrice) || Math.abs(log10RawPrice) > 40) {
    return fallbackScale();
  }
  const rawPrice1Per0 = Math.pow(10, log10RawPrice);
  if (!Number.isFinite(rawPrice1Per0) || rawPrice1Per0 <= 0) return fallbackScale();

  const quotePriceUsd = baseIsToken0 ? currentPriceUsd / rawPrice1Per0 : currentPriceUsd * rawPrice1Per0;
  if (!Number.isFinite(quotePriceUsd) || quotePriceUsd <= 0) return fallbackScale();

  const halfDecExp = (dec0 + dec1) / 2;
  const scale = Math.sqrt(quotePriceUsd) / Math.pow(10, halfDecExp);
  if (!Number.isFinite(scale) || scale <= 0) return fallbackScale();

  // Sanity guard: ensure activeLiquidityUsd isn't wildly disconnected (>1000x or <0.001x) from TVL due to mis-oriented base/quote
  const testActiveUsd = Number(activeLiquidityRaw) * scale;
  const expectedActiveAt20PctRange = tvlUsd > 0 ? tvlUsd / (0.2 * Math.sqrt(currentPriceUsd)) : 0;
  if (
    expectedActiveAt20PctRange > 0 &&
    (testActiveUsd > expectedActiveAt20PctRange * 200 || testActiveUsd < expectedActiveAt20PctRange / 500)
  ) {
    // Try flipped orientation before falling back
    const altQuoteUsd = baseIsToken0 ? currentPriceUsd * rawPrice1Per0 : currentPriceUsd / rawPrice1Per0;
    if (Number.isFinite(altQuoteUsd) && altQuoteUsd > 0) {
      const altScale = Math.sqrt(altQuoteUsd) / Math.pow(10, halfDecExp);
      const altActive = Number(activeLiquidityRaw) * altScale;
      if (altActive <= expectedActiveAt20PctRange * 200 && altActive >= expectedActiveAt20PctRange / 500) {
        return altScale;
      }
    }
    return fallbackScale();
  }

  return scale;
}

function buildEstimatedBuckets(
  currentPriceUsd: number,
  tvlUsd: number
): { buckets: LiquidityBucket[]; activeLiquidityUsd: number } {
  const safePrice = currentPriceUsd > 0 ? currentPriceUsd : 1;
  const safeTvl = tvlUsd > 0 ? tvlUsd : 50_000;
  // Approximate active V3/V2 virtual liquidity so fee estimation remains realistic
  const activeLiquidityUsd = safeTvl / (0.35 * Math.sqrt(safePrice));

  // Generate 72 logarithmic price buckets from -55% to +120% around current price
  const count = 72;
  const minLog = Math.log(safePrice * 0.45);
  const maxLog = Math.log(safePrice * 2.2);
  const step = (maxLog - minLog) / count;

  const rawBuckets: Array<{ low: number; high: number; mid: number; liq: number; isCurrent: boolean }> = [];
  let maxLiq = 0;

  for (let i = 0; i < count; i++) {
    const low = Math.exp(minLog + i * step);
    const high = Math.exp(minLog + (i + 1) * step);
    const mid = Math.sqrt(low * high);
    const dist = Math.abs(Math.log(mid / safePrice));
    // Realistic bell-shaped CLMM depth concentrated around spot price with fat tails
    const weight = 0.14 + 0.86 * Math.exp(-(dist * dist) / (2 * 0.14 * 0.14));
    const liq = activeLiquidityUsd * weight;
    if (liq > maxLiq) maxLiq = liq;
    rawBuckets.push({
      low,
      high,
      mid,
      liq,
      isCurrent: safePrice >= low && safePrice <= high,
    });
  }

  const buckets: LiquidityBucket[] = rawBuckets.map((b) => ({
    priceLow: b.low,
    priceHigh: b.high,
    priceMid: b.mid,
    liquidityUsd: b.liq,
    intensity: maxLiq > 0 ? Math.min(1, b.liq / maxLiq) : 0,
    isCurrent: b.isCurrent,
  }));

  return { buckets, activeLiquidityUsd };
}

/**
 * Re-bin arbitrary variable-width on-chain V3 tick intervals into ~84 crisp, visually
 * uniform log-price buckets spanning [currentPrice * 0.45, currentPrice * 2.15] so the
 * horizontal liquidity mountain renders smoothly on the chart and lookups are O(1).
 */
function rebinTickSegmentsToBuckets(
  segments: Array<{ priceLow: number; priceHigh: number; liquidityUsd: number }>,
  currentPriceUsd: number,
  activeLiquidityUsd: number
): LiquidityBucket[] {
  const safePrice = currentPriceUsd > 0 ? currentPriceUsd : 1;
  const minPrice = safePrice * 0.42;
  const maxPrice = safePrice * 2.35;
  const count = 96;
  const minLog = Math.log(minPrice);
  const maxLog = Math.log(maxPrice);
  const step = (maxLog - minLog) / count;

  const rawBuckets: Array<{ low: number; high: number; mid: number; liq: number; isCurrent: boolean }> = [];
  let maxLiq = 0;

  for (let i = 0; i < count; i++) {
    const low = Math.exp(minLog + i * step);
    const high = Math.exp(minLog + (i + 1) * step);
    const mid = Math.sqrt(low * high);
    const width = high - low;

    // Weighted average active liquidity across all V3 tick intervals overlapping [low, high]
    let weightedSum = 0;
    let covered = 0;
    for (const seg of segments) {
      const ovLow = Math.max(low, seg.priceLow);
      const ovHigh = Math.min(high, seg.priceHigh);
      if (ovHigh > ovLow) {
        const w = ovHigh - ovLow;
        weightedSum += seg.liquidityUsd * w;
        covered += w;
      }
    }

    const isCurrent = safePrice >= low && safePrice <= high;
    const liq = covered > 0 ? weightedSum / covered : isCurrent ? activeLiquidityUsd : 0;
    if (liq > maxLiq) maxLiq = liq;
    rawBuckets.push({ low, high, mid, liq, isCurrent });
  }

  return rawBuckets.map((b) => ({
    priceLow: b.low,
    priceHigh: b.high,
    priceMid: b.mid,
    liquidityUsd: b.liq,
    intensity: maxLiq > 0 ? Math.min(1, b.liq / maxLiq) : 0,
    isCurrent: b.isCurrent,
  }));
}

async function fetchLiveDexScreenerStats(
  chainId: string,
  pairAddress: string
): Promise<{
  priceUsd?: number;
  liquidityUsd?: number;
  baseAddress?: string;
  quoteAddress?: string;
  volumeWindowsUsd?: { m5?: number; h1?: number; h6?: number; h24?: number };
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(
      `https://api.dexscreener.com/latest/dex/pairs/${encodeURIComponent(chainId)}/${encodeURIComponent(pairAddress)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return {};
    const json = (await res.json()) as {
      pair?: {
        priceUsd?: string;
        liquidity?: { usd?: number };
        baseToken?: { address?: string };
        quoteToken?: { address?: string };
        volume?: { m5?: number; h1?: number; h6?: number; h24?: number };
      };
      pairs?: Array<{
        priceUsd?: string;
        liquidity?: { usd?: number };
        baseToken?: { address?: string };
        quoteToken?: { address?: string };
        volume?: { m5?: number; h1?: number; h6?: number; h24?: number };
      }>;
    };
    const p = json.pair ?? (Array.isArray(json.pairs) ? json.pairs[0] : undefined);
    if (!p) return {};
    const priceNum = Number(p.priceUsd);
    const liqNum = Number(p.liquidity?.usd);
    return {
      priceUsd: Number.isFinite(priceNum) && priceNum > 0 ? priceNum : undefined,
      liquidityUsd: Number.isFinite(liqNum) && liqNum > 0 ? liqNum : undefined,
      baseAddress: p.baseToken?.address,
      quoteAddress: p.quoteToken?.address,
      volumeWindowsUsd: p.volume
        ? {
            m5: Number.isFinite(Number(p.volume.m5)) ? Number(p.volume.m5) : undefined,
            h1: Number.isFinite(Number(p.volume.h1)) ? Number(p.volume.h1) : undefined,
            h6: Number.isFinite(Number(p.volume.h6)) ? Number(p.volume.h6) : undefined,
            h24: Number.isFinite(Number(p.volume.h24)) ? Number(p.volume.h24) : undefined,
          }
        : undefined,
    };
  } catch {
    clearTimeout(timer);
    return {};
  }
}

export async function getDexLiquidityProfile(params: {
  chainId: string;
  pairAddress: string;
  rpcUrl?: string;
  baseAddress?: string;
  quoteAddress?: string;
  priceUsdHint?: number;
  liquidityUsdHint?: number;
  feeTierPctHint?: number;
  forceFresh?: boolean;
}): Promise<DexLiquidityProfileResponse> {
  const chainId = params.chainId.toLowerCase();
  const pairAddress = params.pairAddress.trim();
  const cacheKey = `${chainId}:${pairAddress.toLowerCase()}`;

  if (!params.forceFresh) {
    const cached = profileCache.get(cacheKey);
    if (cached && Date.now() - cached.updatedAt < CACHE_TTL_MS) {
      return cached;
    }
  }

  // Pull live DexScreener pair stats in parallel with on-chain RPC inspection
  const dsPromise = fetchLiveDexScreenerStats(chainId, pairAddress);

  let onChainResult: {
    protocolLabel: string;
    currentTick: number;
    tickSpacing: number;
    activeLiquidityRaw: bigint;
    feeTierPct: number | null;
    token0: string;
    token1: string;
    dec0: number;
    dec1: number;
    initializedTicks: Array<{ tick: number; liquidityNet: bigint }>;
  } | null = null;

  if (params.rpcUrl && EVM_ADDR_40_REGEX.test(pairAddress)) {
    try {
      // Round-trip #1: Inspect pool contract metadata (V3 slot0 + Algebra globalState + liquidity + tickSpacing + fee + token0 + token1)
      const r1 = await rpcBatchCall(params.rpcUrl, [
        { id: 1, to: pairAddress, data: '0x3850c7bd' }, // slot0()
        { id: 2, to: pairAddress, data: '0xe76c01e4' }, // globalState() (Algebra V3)
        { id: 3, to: pairAddress, data: '0x1a686502' }, // liquidity()
        { id: 4, to: pairAddress, data: '0xd0c93a7c' }, // tickSpacing()
        { id: 5, to: pairAddress, data: '0xddca3f43' }, // fee()
        { id: 6, to: pairAddress, data: '0x0dfe1681' }, // token0()
        { id: 7, to: pairAddress, data: '0xd21220a7' }, // token1()
      ]);

      const slot0Hex = r1.get(1);
      const globalHex = r1.get(2);
      const liqHex = r1.get(3);
      const spacingHex = r1.get(4);
      const feeHex = r1.get(5);
      const tok0Hex = r1.get(6);
      const tok1Hex = r1.get(7);

      let currentTick: number | null = null;
      let feeTierPct: number | null = null;
      let protocolLabel = 'Uniswap V3 / CLMM';

      if (slot0Hex) {
        const w0 = extractWord(slot0Hex, 0);
        const w1 = extractWord(slot0Hex, 1);
        if (w0 && w1 && decodeUint256(w0) > 0n) {
          currentTick = Number(decodeSignedInt256(w1));
        }
      } else if (globalHex) {
        const w0 = extractWord(globalHex, 0);
        const w1 = extractWord(globalHex, 1);
        const w2 = extractWord(globalHex, 2);
        if (w0 && w1 && decodeUint256(w0) > 0n) {
          currentTick = Number(decodeSignedInt256(w1));
          protocolLabel = 'Algebra V3 / CLMM';
          if (w2) {
            const algFee = Number(decodeUint256(w2));
            if (algFee > 0 && algFee <= 200_000) feeTierPct = algFee / 10_000;
          }
        }
      }

      if (feeTierPct === null && feeHex) {
        const feeWord = extractWord(feeHex, 0);
        if (feeWord) {
          const f = Number(decodeUint256(feeWord));
          if (f > 0 && f <= 200_000) feeTierPct = f / 10_000;
        }
      }

      const activeLiquidityRaw = liqHex && extractWord(liqHex, 0) ? decodeUint256(extractWord(liqHex, 0)!) : 0n;
      const tickSpacing = spacingHex && extractWord(spacingHex, 0) ? Number(decodeSignedInt256(extractWord(spacingHex, 0)!)) : 0;
      const token0 = tok0Hex && extractWord(tok0Hex, 0) ? decodeAddress(extractWord(tok0Hex, 0)!) : null;
      const token1 = tok1Hex && extractWord(tok1Hex, 0) ? decodeAddress(extractWord(tok1Hex, 0)!) : null;

      if (
        currentTick !== null &&
        Number.isFinite(currentTick) &&
        Math.abs(currentTick) <= 887_272 &&
        tickSpacing > 0 &&
        tickSpacing <= 10_000 &&
        activeLiquidityRaw > 0n &&
        token0 &&
        token1
      ) {
        // Determine how many bitmap words cover roughly ±90% price range (|Δtick| ≈ 7000)
        // Each bitmap word covers 256 * tickSpacing ticks.
        const ticksNeeded = 8500;
        const compressedCurrent = Math.floor(currentTick / tickSpacing);
        const currentWord = Math.floor(compressedCurrent / 256);
        const wordRadius = Math.max(1, Math.min(18, Math.ceil(ticksNeeded / (256 * tickSpacing))));

        // Round-trip #2: Fetch token decimals + tickBitmap words around currentWord
        const r2Calls: JsonRpcBatchItem[] = [
          { id: 1, to: token0, data: '0x313ce567' }, // decimals()
          { id: 2, to: token1, data: '0x313ce567' }, // decimals()
        ];
        const wordPositions: number[] = [];
        let nextId = 10;
        for (let wp = currentWord - wordRadius; wp <= currentWord + wordRadius; wp++) {
          if (wp < -32768 || wp > 32767) continue;
          wordPositions.push(wp);
          // tickBitmap(int16) selector: 0x5339c296
          r2Calls.push({
            id: nextId++,
            to: pairAddress,
            data: '0x5339c296' + encodeSignedIntWord(wp),
          });
        }

        const r2 = await rpcBatchCall(params.rpcUrl, r2Calls);
        const dec0Word = r2.get(1) ? extractWord(r2.get(1)!, 0) : null;
        const dec1Word = r2.get(2) ? extractWord(r2.get(2)!, 0) : null;
        const dec0 = dec0Word ? Math.min(36, Math.max(0, Number(decodeUint256(dec0Word)))) : 18;
        const dec1 = dec1Word ? Math.min(36, Math.max(0, Number(decodeUint256(dec1Word)))) : 18;

        const candidateTicks: number[] = [];
        for (let i = 0; i < wordPositions.length; i++) {
          const wp = wordPositions[i];
          const hex = r2.get(10 + i);
          if (!hex) continue;
          const wordHex = extractWord(hex, 0);
          if (!wordHex) continue;
          let bitmap = decodeUint256(wordHex);
          if (bitmap === 0n) continue;
          for (let bit = 0; bit < 256; bit++) {
            if (((bitmap >> BigInt(bit)) & 1n) === 1n) {
              const tick = (wp * 256 + bit) * tickSpacing;
              if (Math.abs(tick - currentTick) <= 12_000) {
                candidateTicks.push(tick);
              }
            }
          }
        }

        // Keep up to 140 initialized ticks closest to currentTick so round-trip #3 stays fast (<400ms)
        candidateTicks.sort((a, b) => Math.abs(a - currentTick!) - Math.abs(b - currentTick!));
        const selectedTicks = candidateTicks.slice(0, 140).sort((a, b) => a - b);

        // Round-trip #3: Fetch ticks(int24) for all selected initialized ticks (selector 0xf30dba93)
        const r3Calls: JsonRpcBatchItem[] = selectedTicks.map((t, idx) => ({
          id: idx + 1,
          to: pairAddress,
          data: '0xf30dba93' + encodeSignedIntWord(t),
        }));
        const r3 = await rpcBatchCall(params.rpcUrl, r3Calls);

        const initializedTicks: Array<{ tick: number; liquidityNet: bigint }> = [];
        for (let i = 0; i < selectedTicks.length; i++) {
          const hex = r3.get(i + 1);
          if (!hex) continue;
          // In V3 & Algebra ticks(int24): word 0 = liquidityGross, word 1 = liquidityNet (int128)
          const liqNetWord = extractWord(hex, 1);
          if (!liqNetWord) continue;
          const liquidityNet = decodeSignedInt256(liqNetWord);
          initializedTicks.push({ tick: selectedTicks[i], liquidityNet });
        }

        onChainResult = {
          protocolLabel,
          currentTick,
          tickSpacing,
          activeLiquidityRaw,
          feeTierPct,
          token0,
          token1,
          dec0,
          dec1,
          initializedTicks,
        };
      }
    } catch {
      onChainResult = null;
    }
  }

  const ds = await dsPromise;
  const currentPriceUsd =
    (ds.priceUsd && ds.priceUsd > 0 ? ds.priceUsd : undefined) ??
    (params.priceUsdHint && params.priceUsdHint > 0 ? params.priceUsdHint : 1);
  const tvlUsd =
    (ds.liquidityUsd && ds.liquidityUsd > 0 ? ds.liquidityUsd : undefined) ??
    (params.liquidityUsdHint && params.liquidityUsdHint > 0 ? params.liquidityUsdHint : 50_000);

  const feeTierPct =
    onChainResult?.feeTierPct ??
    (params.feeTierPctHint && params.feeTierPctHint > 0 ? params.feeTierPctHint : 0.3);
  const feeTierSource: 'onchain' | 'metadata' | 'default' =
    onChainResult?.feeTierPct !== null && onChainResult?.feeTierPct !== undefined
      ? 'onchain'
      : params.feeTierPctHint && params.feeTierPctHint > 0
        ? 'metadata'
        : 'default';

  let response: DexLiquidityProfileResponse;

  if (onChainResult) {
    const baseAddrLower = (params.baseAddress || ds.baseAddress || '').toLowerCase();
    const quoteAddrLower = (params.quoteAddress || ds.quoteAddress || '').toLowerCase();
    let baseIsToken0 = true;
    if (baseAddrLower && baseAddrLower === onChainResult.token1) {
      baseIsToken0 = false;
    } else if (baseAddrLower && baseAddrLower === onChainResult.token0) {
      baseIsToken0 = true;
    } else if (quoteAddrLower && quoteAddrLower === onChainResult.token0) {
      baseIsToken0 = false;
    }

    const liqScale = computeLiquidityUsdScale({
      currentTick: onChainResult.currentTick,
      currentPriceUsd,
      dec0: onChainResult.dec0,
      dec1: onChainResult.dec1,
      baseIsToken0,
      tvlUsd,
      activeLiquidityRaw: onChainResult.activeLiquidityRaw,
    });

    const activeLiquidityUsd = Math.max(100, Number(onChainResult.activeLiquidityRaw) * liqScale);
    const orientation = baseIsToken0 ? 1 : -1;
    const tickToUsd = (t: number) => currentPriceUsd * Math.pow(1.0001, orientation * (t - onChainResult!.currentTick));

    // Reconstruct active liquidity across every interval between initialized ticks
    const ticks = onChainResult.initializedTicks;
    const lowerTicks = ticks.filter((x) => x.tick <= onChainResult!.currentTick).sort((a, b) => b.tick - a.tick);
    const upperTicks = ticks.filter((x) => x.tick > onChainResult!.currentTick).sort((a, b) => a.tick - b.tick);

    const segments: Array<{ priceLow: number; priceHigh: number; liquidityUsd: number }> = [];
    const pushSeg = (tA: number, tB: number, liqRaw: bigint) => {
      const p1 = tickToUsd(tA);
      const p2 = tickToUsd(tB);
      const priceLow = Math.min(p1, p2);
      const priceHigh = Math.max(p1, p2);
      if (!Number.isFinite(priceLow) || !Number.isFinite(priceHigh) || priceHigh <= priceLow) return;
      const liqUsd = Math.max(0, Number(liqRaw) * liqScale);
      segments.push({ priceLow, priceHigh, liquidityUsd: liqUsd });
    };

    const firstLower = lowerTicks.length > 0 ? lowerTicks[0].tick : onChainResult.currentTick - 12_000;
    const firstUpper = upperTicks.length > 0 ? upperTicks[0].tick : onChainResult.currentTick + 12_000;

    // Active center band containing currentTick
    pushSeg(firstLower, firstUpper, onChainResult.activeLiquidityRaw);

    // Walk upward from firstUpper
    let runningUp = onChainResult.activeLiquidityRaw;
    for (let i = 0; i < upperTicks.length; i++) {
      runningUp = runningUp + upperTicks[i].liquidityNet;
      if (runningUp < 0n) runningUp = 0n;
      const nextT = i + 1 < upperTicks.length ? upperTicks[i + 1].tick : upperTicks[i].tick + 4000;
      pushSeg(upperTicks[i].tick, nextT, runningUp);
    }

    // Walk downward from firstLower
    let runningDown = onChainResult.activeLiquidityRaw;
    for (let i = 0; i < lowerTicks.length; i++) {
      runningDown = runningDown - lowerTicks[i].liquidityNet;
      if (runningDown < 0n) runningDown = 0n;
      const prevT = i + 1 < lowerTicks.length ? lowerTicks[i + 1].tick : lowerTicks[i].tick - 4000;
      pushSeg(prevT, lowerTicks[i].tick, runningDown);
    }

    const buckets = rebinTickSegmentsToBuckets(segments, currentPriceUsd, activeLiquidityUsd);

    response = {
      ok: true,
      source: 'onchain_v3',
      protocolLabel: onChainResult.protocolLabel,
      chainId,
      pairAddress,
      currentPriceUsd,
      feeTierPct,
      feeTierSource,
      tvlUsd,
      activeLiquidityUsd,
      tickSpacing: onChainResult.tickSpacing,
      currentTick: onChainResult.currentTick,
      token0: onChainResult.token0,
      token1: onChainResult.token1,
      token0Decimals: onChainResult.dec0,
      token1Decimals: onChainResult.dec1,
      baseIsToken0,
      volumeWindowsUsd: ds.volumeWindowsUsd,
      buckets,
      updatedAt: Date.now(),
    };
  } else {
    const est = buildEstimatedBuckets(currentPriceUsd, tvlUsd);
    response = {
      ok: true,
      source: 'estimated',
      protocolLabel: 'تخمین عمق نقدینگی (V2 / غیر-EVM)',
      chainId,
      pairAddress,
      currentPriceUsd,
      feeTierPct,
      feeTierSource,
      tvlUsd,
      activeLiquidityUsd: est.activeLiquidityUsd,
      volumeWindowsUsd: ds.volumeWindowsUsd,
      buckets: est.buckets,
      updatedAt: Date.now(),
    };
  }

  if (profileCache.size >= MAX_CACHE_SIZE) {
    const oldest = profileCache.keys().next().value;
    if (oldest) profileCache.delete(oldest);
  }
  profileCache.set(cacheKey, response);
  return response;
}
