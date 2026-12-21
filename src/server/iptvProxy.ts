import dns from 'dns/promises';
import net from 'net';
import { Readable } from 'stream';
import type { Express, Request, Response } from 'express';

const MAX_REDIRECTS = 5;
const MAX_PLAYLIST_BYTES = 15 * 1024 * 1024; // 15 MB for big IPTV .m3u files
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024; // 4 MB for HLS .m3u8 manifest rewrite
const UPSTREAM_TIMEOUT_MS = 20_000;
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const BLOCKED_PORTS = new Set([
  22, 23, 25, 53, 110, 111, 135, 137, 138, 139, 143, 445, 465, 587, 993, 995,
  1433, 1521, 2049, 2375, 2376, 3306, 3389, 5432, 5900, 6379, 9200, 11211, 27017,
]);

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && parts[2] === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && parts[2] === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  const ver = net.isIP(ip);
  if (ver === 4) {
    return isPrivateOrReservedIpv4(ip);
  }
  if (ver === 6) {
    if (ip === '::' || ip === '::1') return true;
    // IPv4-mapped IPv6 (e.g., ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (ip.startsWith('::ffff:')) {
      const tail = ip.slice('::ffff:'.length);
      if (net.isIPv4(tail)) {
        return isPrivateOrReservedIpv4(tail);
      }
      const hexParts = tail.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
          return isPrivateOrReservedIpv4(v4);
        }
      }
      return true;
    }
    // Unique local fc00::/7, link-local fe80::/10, multicast ff00::/8
    const firstHextet = parseInt(ip.split(':')[0] || '0', 16);
    if (!Number.isFinite(firstHextet)) return true;
    if ((firstHextet & 0xfe00) === 0xfc00) return true;
    if ((firstHextet & 0xffc0) === 0xfe80) return true;
    if ((firstHextet & 0xff00) === 0xff00) return true;
    return false;
  }
  return true;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > 4096) {
    throw new Error('آدرس نامعتبر است.');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('فرمت آدرس URL معتبر نیست.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('فقط آدرس‌های http و https پشتیبانی می‌شوند.');
  }
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata' ||
    hostname === 'metadata.google.internal'
  ) {
    throw new Error('دسترسی به آدرس‌های داخلی مجاز نیست.');
  }

  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535 || BLOCKED_PORTS.has(portNum)) {
      throw new Error('پورت درخواست‌شده مجاز نیست.');
    }
  }

  const strippedHost = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (net.isIP(strippedHost)) {
    if (isPrivateOrReservedIp(strippedHost)) {
      throw new Error('دسترسی به IP داخلی یا خصوصی مجاز نیست.');
    }
    return parsed;
  }

  const records = await dns.lookup(strippedHost, { all: true }).catch(() => []);
  if (!records || records.length === 0) {
    throw new Error('دامنه سرور استریم پیدا نشد.');
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('آدرس هدف به شبکه داخلی اشاره می‌کند و مسدود شد.');
    }
  }
  return parsed;
}

export function sanitizeHeaderValue(raw: unknown, maxLen = 300): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(/[\r\n\0]/g, '').trim();
  if (!cleaned || cleaned.length > maxLen) return undefined;
  return cleaned;
}

function sanitizeRangeHeader(raw: unknown): string | undefined {
  const val = sanitizeHeaderValue(raw, 120);
  if (!val) return undefined;
  return /^bytes=\d*-\d*(,\s*\d*-\d*)*$/i.test(val) ? val : undefined;
}

export function sanitizeMediaContentType(raw: string, fallback = 'application/octet-stream'): string {
  const base = raw.split(';')[0].trim().toLowerCase();
  if (
    base.startsWith('video/') ||
    base.startsWith('audio/') ||
    base === 'application/vnd.apple.mpegurl' ||
    base === 'application/x-mpegurl' ||
    base === 'application/mpegurl' ||
    base === 'application/octet-stream' ||
    base === 'binary/octet-stream' ||
    base === 'application/dash+xml'
  ) {
    return base;
  }
  return fallback;
}

export async function fetchWithSafeRedirects(
  initialUrl: string,
  options: {
    signal: AbortSignal;
    range?: string;
    referer?: string;
    userAgent?: string;
  }
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = (await assertSafePublicUrl(initialUrl)).toString();

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const headers: Record<string, string> = {
      'User-Agent': options.userAgent || DEFAULT_UA,
      Accept: '*/*',
      'Accept-Encoding': 'identity',
    };
    if (options.range) {
      headers.Range = options.range;
    }
    if (options.referer) {
      headers.Referer = options.referer;
    }

    const res = await fetch(currentUrl, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: options.signal,
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) {
        return { response: res, finalUrl: currentUrl };
      }
      // Cancel unread redirect body
      res.body?.cancel().catch(() => {});
      const resolvedNext = new URL(loc, currentUrl).toString();
      currentUrl = (await assertSafePublicUrl(resolvedNext)).toString();
      continue;
    }

    return { response: res, finalUrl: currentUrl };
  }

  throw new Error('تعداد ریدایرکت‌های استریم بیش از حد مجاز است.');
}

async function readTextWithLimit(
  response: globalThis.Response,
  maxBytes: number
): Promise<string> {
  const contentLen = Number(response.headers.get('content-length') || '0');
  if (Number.isFinite(contentLen) && contentLen > maxBytes) {
    response.body?.cancel().catch(() => {});
    throw new Error('حجم فایل پلی‌لیست بیش از حد مجاز است.');
  }
  if (!response.body) {
    return '';
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      reader.cancel().catch(() => {});
      throw new Error('حجم فایل پلی‌لیست بیش از حد مجاز است.');
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

function buildProxyStreamPath(
  targetUrl: string,
  baseUrl: string,
  extraQuery: { referer?: string; ua?: string }
): string {
  try {
    const abs = new URL(targetUrl.trim(), baseUrl).toString();
    const params = new URLSearchParams({ url: abs });
    if (extraQuery.referer) params.set('ref', extraQuery.referer);
    if (extraQuery.ua) params.set('ua', extraQuery.ua);
    return `/api/iptv/stream?${params.toString()}`;
  } catch {
    return targetUrl;
  }
}

function rewriteHlsManifest(
  manifestText: string,
  baseUrl: string,
  extraQuery: { referer?: string; ua?: string }
): string {
  const lines = manifestText.split(/\r?\n/);
  const out: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      out.push(rawLine);
      continue;
    }

    if (trimmed.startsWith('#')) {
      // Rewrite URI="..." inside HLS tags (#EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA, #EXT-X-I-FRAME-STREAM-INF, etc.)
      if (/\bURI="/i.test(trimmed)) {
        const rewritten = rawLine.replace(/\bURI="([^"]+)"/gi, (_m, uriVal: string) => {
          const proxied = buildProxyStreamPath(uriVal, baseUrl, extraQuery);
          return `URI="${proxied}"`;
        });
        out.push(rewritten);
      } else {
        out.push(rawLine);
      }
      continue;
    }

    // Media segment or variant playlist URI line
    out.push(buildProxyStreamPath(trimmed, baseUrl, extraQuery));
  }

  return out.join('\n');
}

function looksLikeHlsManifest(contentType: string, urlStr: string): boolean {
  const ct = contentType.toLowerCase();
  if (
    ct.includes('mpegurl') ||
    ct.includes('vnd.apple.mpegurl') ||
    ct.includes('x-mpegurl')
  ) {
    return true;
  }
  try {
    const pathname = new URL(urlStr).pathname.toLowerCase();
    if (pathname.endsWith('.m3u8') || pathname.endsWith('.m3u')) {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export function registerIptvProxyRoutes(app: Express): void {
  // Fetch remote M3U / M3U8 playlist text via server proxy
  app.get('/api/iptv/playlist', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    if (!rawUrl.trim()) {
      res.status(400).json({ ok: false, error: 'آدرس پلی‌لیست وارد نشده است.' });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    req.on('close', () => controller.abort());

    try {
      const referer = sanitizeHeaderValue(req.query.ref);
      const userAgent = sanitizeHeaderValue(req.query.ua);
      const { response, finalUrl } = await fetchWithSafeRedirects(rawUrl, {
        signal: controller.signal,
        referer,
        userAgent,
      });

      if (!response.ok) {
        response.body?.cancel().catch(() => {});
        res.status(response.status === 404 ? 404 : 502).json({
          ok: false,
          error: `سرور پلی‌لیست پاسخ خطا داد (HTTP ${response.status}).`,
        });
        return;
      }

      const content = await readTextWithLimit(response, MAX_PLAYLIST_BYTES);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, content, finalUrl });
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'AbortError'
          ? 'زمان دریافت پلی‌لیست به پایان رسید.'
          : err instanceof Error
            ? err.message
            : 'دریافت پلی‌لیست ناموفق بود.';
      if (!res.headersSent) {
        res.status(400).json({ ok: false, error: message });
      }
    } finally {
      clearTimeout(timeout);
    }
  });

  // Stream video / HLS manifest / TS segments through the server as a clean proxy
  app.get('/api/iptv/stream', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    if (!rawUrl.trim()) {
      res.status(400).json({ ok: false, error: 'آدرس استریم مشخص نشده است.' });
      return;
    }

    const controller = new AbortController();
    // Connect timeout (cleared once headers arrive so live continuous streams can stay open)
    const connectTimeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    let clientClosed = false;
    req.on('close', () => {
      clientClosed = true;
      controller.abort();
    });

    const referer = sanitizeHeaderValue(req.query.ref);
    const userAgent = sanitizeHeaderValue(req.query.ua);
    const range = sanitizeRangeHeader(req.headers.range);

    try {
      const { response, finalUrl } = await fetchWithSafeRedirects(rawUrl, {
        signal: controller.signal,
        range,
        referer,
        userAgent,
      });

      clearTimeout(connectTimeout);

      if (clientClosed) {
        response.body?.cancel().catch(() => {});
        return;
      }

      if (!response.ok && response.status !== 206) {
        response.body?.cancel().catch(() => {});
        res.status(response.status === 404 ? 404 : 502).send(`Upstream HTTP ${response.status}`);
        return;
      }

      const contentType = response.headers.get('content-type') || '';
      const isManifestByMeta = looksLikeHlsManifest(contentType, finalUrl);

      // Handle HLS manifest (.m3u8) with URL rewriting so all sub-playlists & segments stay proxied
      if (isManifestByMeta) {
        const text = await readTextWithLimit(response, MAX_MANIFEST_BYTES);
        if (text.trimStart().startsWith('#EXTM3U')) {
          const rewritten = rewriteHlsManifest(text, finalUrl, { referer, ua: userAgent });
          res.status(200);
          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.send(rewritten);
          return;
        }
        // Not actually an M3U8 manifest — serve strictly as plain text with nosniff/sandbox
        res.status(200);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', 'sandbox');
        res.setHeader('Cache-Control', 'no-store');
        res.send(text);
        return;
      }

      // Some IPTV servers serve HLS manifests as text/plain or application/octet-stream without .m3u8 extension.
      // Peek the very first chunk only when content-type is ambiguous text/octet-stream and no Range header.
      const isAmbiguousType =
        !range &&
        (!contentType ||
          contentType.toLowerCase().includes('text/plain') ||
          contentType.toLowerCase().includes('octet-stream'));

      if (isAmbiguousType && response.body) {
        const reader = response.body.getReader();
        const firstRead = await reader.read();
        if (firstRead.done || !firstRead.value) {
          res.status(response.status).end();
          return;
        }
        const firstChunk = firstRead.value;
        const headStr = new TextDecoder('utf-8', { fatal: false }).decode(
          firstChunk.subarray(0, Math.min(32, firstChunk.byteLength))
        );
        if (headStr.trimStart().startsWith('#EXTM3U')) {
          // Collect rest of manifest (capped at MAX_MANIFEST_BYTES) and rewrite
          const chunks: Uint8Array[] = [firstChunk];
          let total = firstChunk.byteLength;
          while (true) {
            const next = await reader.read();
            if (next.done) break;
            if (!next.value) continue;
            total += next.value.byteLength;
            if (total > MAX_MANIFEST_BYTES) {
              reader.cancel().catch(() => {});
              res.status(413).send('Manifest too large');
              return;
            }
            chunks.push(next.value);
          }
          const merged = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) {
            merged.set(c, off);
            off += c.byteLength;
          }
          const manifestText = new TextDecoder('utf-8', { fatal: false }).decode(merged);
          const rewritten = rewriteHlsManifest(manifestText, finalUrl, { referer, ua: userAgent });
          res.status(200);
          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.send(rewritten);
          return;
        }

        // Binary video stream (e.g. MPEG-TS): flush first chunk then pipe the rest directly
        res.status(response.status);
        res.setHeader('Content-Type', sanitizeMediaContentType(contentType, 'video/mp2t'));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', 'sandbox');
        res.setHeader('Cache-Control', 'no-store');
        const contentLength = response.headers.get('content-length');
        if (contentLength) res.setHeader('Content-Length', contentLength);
        const acceptRanges = response.headers.get('accept-ranges');
        if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);

        res.write(Buffer.from(firstChunk));
        try {
          while (!clientClosed) {
            const next = await reader.read();
            if (next.done) break;
            if (!next.value) continue;
            if (!res.write(Buffer.from(next.value))) {
              await new Promise<void>((resolve) => {
                const onDrain = () => {
                  res.off('close', onClose);
                  resolve();
                };
                const onClose = () => {
                  res.off('drain', onDrain);
                  resolve();
                };
                res.once('drain', onDrain);
                res.once('close', onClose);
              });
            }
          }
        } finally {
          reader.cancel().catch(() => {});
          if (!res.writableEnded) res.end();
        }
        return;
      }

      // Direct binary stream pass-through (segments, MP4, WebM, keys, etc.)
      res.status(response.status);
      res.setHeader('Content-Type', sanitizeMediaContentType(contentType, 'application/octet-stream'));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', 'sandbox');
      res.setHeader('Cache-Control', 'no-store');
      const passthroughHeaders = ['content-length', 'content-range', 'accept-ranges'];
      for (const h of passthroughHeaders) {
        const val = response.headers.get(h);
        if (val) res.setHeader(h, val);
      }

      if (!response.body) {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(response.body as unknown as import('stream/web').ReadableStream);
      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).end();
        } else if (!res.writableEnded) {
          res.end();
        }
      });
      res.on('close', () => {
        nodeStream.destroy();
      });
      nodeStream.pipe(res);
    } catch (err) {
      clearTimeout(connectTimeout);
      if (clientClosed) return;
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'Upstream stream timeout'
          : err instanceof Error
            ? err.message
            : 'Stream proxy error';
      if (!res.headersSent) {
        res.status(502).send(msg);
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });
}
