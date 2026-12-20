import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import zlib from 'node:zlib';

export interface AdminIranProxyStatus {
  enabled: boolean;
  configured: boolean;
  proxyMasked: string;
  proxyHost: string;
  proxyPort: number | null;
  hasAuth: boolean;
  note: string;
  updatedAtMs: number | null;
  lastTest: {
    ok: boolean;
    statusCode: number | null;
    latencyMs: number | null;
    usedProxy: boolean;
    testedAtMs: number;
    message: string;
  } | null;
}

export interface AdminIranProxyUpdateInput {
  enabled?: boolean;
  proxyUrl?: string;
  clearProxy?: boolean;
  note?: string;
}

export interface AdminIranProxyTestResult {
  ok: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  usedProxy: boolean;
  testedAtMs: number;
  message: string;
}

interface PersistedProxyFile {
  version: 1;
  enabled: boolean;
  proxyUrlEnc: string;
  proxyMasked: string;
  proxyHost: string;
  proxyPort: number | null;
  hasAuth: boolean;
  note: string;
  updatedAtMs: number | null;
  lastTest: AdminIranProxyStatus['lastTest'];
}

const DEFAULT_PERSISTED: PersistedProxyFile = {
  version: 1,
  enabled: false,
  proxyUrlEnc: '',
  proxyMasked: '',
  proxyHost: '',
  proxyPort: null,
  hasAuth: false,
  note: '',
  updatedAtMs: null,
  lastTest: null,
};

let activeCacheDir = path.resolve(process.cwd(), '.cache');
let cachedFile: PersistedProxyFile | null = null;
let cachedEncKey: Buffer | null = null;
let cachedEncKeyDir = '';

function getStorePath(cacheDir: string): string {
  return path.resolve(cacheDir, 'iran-proxy.enc.json');
}

function getKeyPath(cacheDir: string): string {
  return path.resolve(cacheDir, '.api-registry-key');
}

function getOrCreateEncryptionKey(cacheDir: string): Buffer {
  if (cachedEncKey && cachedEncKeyDir === cacheDir) {
    return cachedEncKey;
  }
  const envKey = (process.env.ALERT_ENCRYPTION_KEY || '').trim();
  if (envKey) {
    cachedEncKey = crypto.createHash('sha256').update(envKey).digest();
    cachedEncKeyDir = cacheDir;
    return cachedEncKey;
  }
  fs.mkdirSync(cacheDir, { recursive: true });
  const keyPath = getKeyPath(cacheDir);
  try {
    if (fs.existsSync(keyPath)) {
      const hex = fs.readFileSync(keyPath, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        cachedEncKey = Buffer.from(hex, 'hex');
        cachedEncKeyDir = cacheDir;
        return cachedEncKey;
      }
    }
  } catch {
    // regenerate below
  }
  const fresh = crypto.randomBytes(32);
  const tmpPath = `${keyPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, fresh.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, keyPath);
  cachedEncKey = fresh;
  cachedEncKeyDir = cacheDir;
  return fresh;
}

function encryptSecret(plain: string, cacheDir: string): string {
  const key = getOrCreateEncryptionKey(cacheDir);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function decryptSecret(encoded: string | undefined, cacheDir: string): string {
  if (!encoded || typeof encoded !== 'string') return '';
  if (!encoded.startsWith('v1:')) return '';
  const parts = encoded.split(':');
  if (parts.length !== 4) return '';
  try {
    const key = getOrCreateEncryptionKey(cacheDir);
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const data = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIPv4(clean)) return isPrivateOrReservedIpv4(clean);
  if (net.isIPv6(clean)) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true;
    if (
      clean.startsWith('fe8') ||
      clean.startsWith('fe9') ||
      clean.startsWith('fea') ||
      clean.startsWith('feb')
    ) {
      return true;
    }
    if (clean.startsWith('::ffff:')) {
      const mapped = clean.slice('::ffff:'.length);
      if (net.isIPv4(mapped)) return isPrivateOrReservedIpv4(mapped);
    }
    return false;
  }
  return true;
}

function maskHttpProxyUrl(parsed: URL): string {
  const port = parsed.port || '80';
  const host = parsed.hostname;
  if (parsed.username || parsed.password) {
    const userLabel = parsed.username ? decodeURIComponent(parsed.username) : 'user';
    return `http://${userLabel}:••••@${host}:${port}`;
  }
  return `http://${host}:${port}`;
}

export async function validateHttpProxyUrl(rawInput: string): Promise<{
  normalizedUrl: string;
  masked: string;
  host: string;
  port: number;
  hasAuth: boolean;
}> {
  let trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 400) {
    throw new Error('آدرس پراکسی HTTP نامعتبر است.');
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `http://${trimmed}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('فرمت آدرس پراکسی نامعتبر است (نمونه: http://ip:port یا http://user:pass@ip:port).');
  }
  if (parsed.protocol !== 'http:') {
    throw new Error('فقط پراکسی با پروتکل http:// پشتیبانی می‌شود.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('آدرس‌های محلی یا داخلی (Localhost/Internal) برای پراکسی مجاز نیستند.');
  }
  const portNum = parsed.port ? Number(parsed.port) : 80;
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    throw new Error('پورت پراکسی باید بین ۱ تا ۶۵۵۳۵ باشد.');
  }
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('IP خصوصی یا رزروشده برای پراکسی مجاز نیست.');
    }
  } else {
    let resolved: Array<{ address: string }>;
    try {
      resolved = await dns.lookup(host, { all: true });
    } catch {
      throw new Error(`دامنه پراکسی «${host}» قابل شناسایی نیست.`);
    }
    if (!resolved || resolved.length === 0) {
      throw new Error(`دامنه پراکسی «${host}» به آدرس معتبری اشاره نمی‌کند.`);
    }
    for (const r of resolved) {
      if (isPrivateOrReservedIp(r.address)) {
        throw new Error('دامنه پراکسی به شبکه داخلی اشاره دارد و مسدود شد.');
      }
    }
  }

  const hasAuth = Boolean(parsed.username || parsed.password);
  const authPart = hasAuth
    ? `${parsed.username}${parsed.password ? `:${parsed.password}` : ''}@`
    : '';
  const normalizedUrl = `http://${authPart}${host}:${portNum}`;
  return {
    normalizedUrl,
    masked: maskHttpProxyUrl(parsed),
    host,
    port: portNum,
    hasAuth,
  };
}

function loadState(cacheDir = activeCacheDir): PersistedProxyFile {
  if (cachedFile && activeCacheDir === cacheDir) return cachedFile;
  activeCacheDir = cacheDir;
  const filePath = getStorePath(cacheDir);
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<PersistedProxyFile>;
      cachedFile = {
        ...DEFAULT_PERSISTED,
        ...parsed,
        version: 1,
      };
      return cachedFile;
    }
  } catch {
    // ignore corrupted file
  }
  cachedFile = { ...DEFAULT_PERSISTED };
  return cachedFile;
}

function saveState(next: PersistedProxyFile, cacheDir = activeCacheDir): void {
  activeCacheDir = cacheDir;
  cachedFile = next;
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    const filePath = getStorePath(cacheDir);
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } catch {
    // ignore disk error
  }
}

export function initIranProxyStore(cacheDir: string): void {
  activeCacheDir = cacheDir;
  loadState(cacheDir);
}

export function getAdminIranProxyStatus(): AdminIranProxyStatus {
  const s = loadState();
  return {
    enabled: Boolean(s.enabled),
    configured: Boolean(s.proxyUrlEnc),
    proxyMasked: s.proxyMasked || '',
    proxyHost: s.proxyHost || '',
    proxyPort: s.proxyPort ?? null,
    hasAuth: Boolean(s.hasAuth),
    note: s.note || '',
    updatedAtMs: s.updatedAtMs ?? null,
    lastTest: s.lastTest ?? null,
  };
}

export async function updateAdminIranProxy(
  input: AdminIranProxyUpdateInput
): Promise<AdminIranProxyStatus> {
  const current = loadState();
  let next: PersistedProxyFile = { ...current };

  if (input.clearProxy) {
    next.enabled = false;
    next.proxyUrlEnc = '';
    next.proxyMasked = '';
    next.proxyHost = '';
    next.proxyPort = null;
    next.hasAuth = false;
    next.lastTest = null;
  } else if (typeof input.proxyUrl === 'string' && input.proxyUrl.trim()) {
    const validated = await validateHttpProxyUrl(input.proxyUrl);
    next.proxyUrlEnc = encryptSecret(validated.normalizedUrl, activeCacheDir);
    next.proxyMasked = validated.masked;
    next.proxyHost = validated.host;
    next.proxyPort = validated.port;
    next.hasAuth = validated.hasAuth;
  }

  if (typeof input.enabled === 'boolean') {
    if (input.enabled && !next.proxyUrlEnc) {
      throw new Error('ابتدا آدرس پراکسی HTTP معتبر وارد و ذخیره کنید.');
    }
    next.enabled = input.enabled;
  }

  if (typeof input.note === 'string') {
    next.note = input.note.trim().slice(0, 200);
  }

  next.updatedAtMs = Date.now();
  saveState(next);
  return getAdminIranProxyStatus();
}

function getActiveProxyPlainUrl(): string | null {
  const s = loadState();
  if (!s.enabled || !s.proxyUrlEnc) return null;
  const plain = decryptSecret(s.proxyUrlEnc, activeCacheDir);
  return plain || null;
}

function decodeChunkedBody(buf: Buffer): Buffer {
  const chunks: Buffer[] = [];
  let offset = 0;
  while (offset < buf.length) {
    const lineEnd = buf.indexOf('\r\n', offset);
    if (lineEnd === -1) break;
    const sizeHex = buf.subarray(offset, lineEnd).toString('ascii').split(';')[0].trim();
    const chunkLen = parseInt(sizeHex, 16);
    if (!Number.isFinite(chunkLen) || chunkLen < 0) break;
    offset = lineEnd + 2;
    if (chunkLen === 0) break;
    if (offset + chunkLen > buf.length) {
      chunks.push(buf.subarray(offset));
      break;
    }
    chunks.push(buf.subarray(offset, offset + chunkLen));
    offset += chunkLen + 2;
  }
  return Buffer.concat(chunks);
}

async function httpsViaHttpProxy(params: {
  targetUrl: string;
  proxyUrl: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
}): Promise<{ ok: boolean; status: number; text: string }> {
  const target = new URL(params.targetUrl);
  const proxy = new URL(params.proxyUrl);
  const proxyHost = proxy.hostname;
  const proxyPort = proxy.port ? Number(proxy.port) : 80;
  const targetPort = target.port
    ? Number(target.port)
    : target.protocol === 'http:'
      ? 80
      : 443;

  const proxyHeaders: Record<string, string> = {
    Host: `${target.hostname}:${targetPort}`,
  };
  if (proxy.username || proxy.password) {
    const creds = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
    proxyHeaders['Proxy-Authorization'] = `Basic ${Buffer.from(creds).toString('base64')}`;
  }

  return await new Promise((resolve, reject) => {
    let settled = false;
    let activeSocket: net.Socket | tls.TLSSocket | null = null;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        activeSocket?.destroy();
      } catch {
        // ignore
      }
      reject(new Error('تایم‌اوت در اتصال از طریق پراکسی HTTP ایران'));
    }, params.timeoutMs);

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        activeSocket?.destroy();
      } catch {
        // ignore
      }
      reject(err);
    };

    const connectReq = http.request({
      host: proxyHost,
      port: proxyPort,
      method: 'CONNECT',
      path: `${target.hostname}:${targetPort}`,
      headers: proxyHeaders,
      timeout: params.timeoutMs,
    });

    connectReq.on('error', (err) => fail(new Error(`خطای اتصال به پراکسی: ${err.message}`)));
    connectReq.on('timeout', () => {
      connectReq.destroy();
      fail(new Error('تایم‌اوت در دست‌دهی با پراکسی HTTP'));
    });

    connectReq.on('connect', (connectRes, socket) => {
      activeSocket = socket;
      if (connectRes.statusCode !== 200) {
        if (connectRes.statusCode === 407) {
          fail(new Error('احراز هویت پراکسی ناموفق بود (نام کاربری/رمز عبور پراکسی اشتباه است - HTTP 407)'));
          return;
        }
        fail(new Error(`پراکسی اتصال CONNECT را رد کرد (HTTP ${connectRes.statusCode})`));
        return;
      }

      const ioSocket: net.Socket | tls.TLSSocket =
        target.protocol === 'http:'
          ? socket
          : tls.connect({
              socket,
              servername: target.hostname,
            });
      activeSocket = ioSocket;

      const method = (params.method || 'GET').toUpperCase();
      const bodyStr = params.body || '';
      const reqHeaders: Record<string, string> = {
        Host: target.host,
        'Accept-Encoding': 'gzip, deflate',
        Connection: 'close',
        'User-Agent': 'ETHLab-Tabdeal/1.0',
        ...(params.headers || {}),
      };
      if (bodyStr && !reqHeaders['Content-Length']) {
        reqHeaders['Content-Length'] = String(Buffer.byteLength(bodyStr, 'utf8'));
      }

      const headerLines = [`${method} ${target.pathname}${target.search} HTTP/1.1`];
      for (const [k, v] of Object.entries(reqHeaders)) {
        headerLines.push(`${k}: ${v}`);
      }
      const rawHttpReq = `${headerLines.join('\r\n')}\r\n\r\n${bodyStr}`;

      const chunks: Buffer[] = [];
      ioSocket.on('data', (chunk: Buffer) => chunks.push(chunk));
      ioSocket.on('error', (err) => fail(new Error(`خطا در تونل پراکسی: ${err.message}`)));
      ioSocket.on('end', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          const full = Buffer.concat(chunks);
          const sep = full.indexOf('\r\n\r\n');
          if (sep === -1) {
            reject(new Error('پاسخ نامعتبر از سرور مقصد از طریق پراکسی'));
            return;
          }
          const headStr = full.subarray(0, sep).toString('latin1');
          const lines = headStr.split('\r\n');
          const statusMatch = lines[0]?.match(/^HTTP\/\d\.\d\s+(\d{3})/);
          const status = statusMatch ? Number(statusMatch[1]) : 502;

          const resHeaders: Record<string, string> = {};
          for (let i = 1; i < lines.length; i++) {
            const idx = lines[i].indexOf(':');
            if (idx > 0) {
              const hk = lines[i].slice(0, idx).trim().toLowerCase();
              const hv = lines[i].slice(idx + 1).trim();
              resHeaders[hk] = hv;
            }
          }

          let bodyBuf: Buffer = full.subarray(sep + 4);
          if (resHeaders['transfer-encoding']?.toLowerCase().includes('chunked')) {
            bodyBuf = decodeChunkedBody(bodyBuf);
          }
          const enc = (resHeaders['content-encoding'] || '').toLowerCase();
          if (enc.includes('gzip')) {
            bodyBuf = zlib.gunzipSync(bodyBuf);
          } else if (enc.includes('deflate')) {
            bodyBuf = zlib.inflateSync(bodyBuf);
          } else if (enc.includes('br')) {
            bodyBuf = zlib.brotliDecompressSync(bodyBuf);
          }
          resolve({
            ok: status >= 200 && status < 300,
            status,
            text: bodyBuf.toString('utf8'),
          });
        } catch (err) {
          reject(err instanceof Error ? err : new Error('خطا در خواندن پاسخ پراکسی'));
        }
      });

      if (target.protocol === 'http:') {
        ioSocket.write(rawHttpReq);
      } else {
        ioSocket.once('secureConnect', () => {
          ioSocket.write(rawHttpReq);
        });
      }
    });

    connectReq.end();
  });
}

export async function tabdealHttpRequest(params: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  proxyUrlOverride?: string;
}): Promise<{ ok: boolean; status: number; text: string; usedProxy: boolean }> {
  const timeoutMs = params.timeoutMs ?? 8000;
  const proxyUrl = params.proxyUrlOverride ?? getActiveProxyPlainUrl();

  if (proxyUrl) {
    const out = await httpsViaHttpProxy({
      targetUrl: params.url,
      proxyUrl,
      method: params.method,
      headers: params.headers,
      body: params.body,
      timeoutMs,
    });
    return { ...out, usedProxy: true };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(params.url, {
      method: params.method || 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ETHLab-Tabdeal/1.0',
        ...(params.headers || {}),
      },
      body: params.body,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text, usedProxy: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function tabdealFetchJson<T>(
  url: string,
  options?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    retries?: number;
  }
): Promise<T> {
  const retries = options?.retries ?? 1;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await tabdealHttpRequest({
        url,
        method: options?.method,
        headers: options?.headers,
        body: options?.body,
        timeoutMs: options?.timeoutMs ?? 8000,
      });
      if (!res.ok) {
        let msg = `Tabdeal HTTP ${res.status}`;
        try {
          const j = JSON.parse(res.text) as { msg?: string; message?: string; detail?: string };
          if (j?.msg || j?.message || j?.detail) {
            msg = `${msg}: ${j.msg || j.message || j.detail}`;
          }
        } catch {
          // ignore
        }
        throw new Error(msg);
      }
      return JSON.parse(res.text) as T;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('درخواست به صرافی تبدیل ناموفق بود');
}

export async function testAdminIranProxy(overrideProxyUrl?: string): Promise<AdminIranProxyTestResult> {
  const startedAt = Date.now();
  let testProxyUrl: string | undefined;
  if (typeof overrideProxyUrl === 'string' && overrideProxyUrl.trim()) {
    const validated = await validateHttpProxyUrl(overrideProxyUrl);
    testProxyUrl = validated.normalizedUrl;
  } else {
    const current = loadState();
    if (current.proxyUrlEnc) {
      testProxyUrl = decryptSecret(current.proxyUrlEnc, activeCacheDir) || undefined;
    }
  }

  const probeUrls = [
    'https://api1.tabdeal.org/r/fapi/v1/time',
    'https://api1.tabdeal.org/r/api/v1/time',
  ];

  let lastStatus: number | null = null;
  let lastMessage = '';

  for (const probeUrl of probeUrls) {
    try {
      const res = await tabdealHttpRequest({
        url: probeUrl,
        timeoutMs: 9000,
        proxyUrlOverride: testProxyUrl,
      });
      const latencyMs = Date.now() - startedAt;
      lastStatus = res.status;
      if (res.ok) {
        const result: AdminIranProxyTestResult = {
          ok: true,
          statusCode: res.status,
          latencyMs,
          usedProxy: res.usedProxy,
          testedAtMs: Date.now(),
          message: res.usedProxy
            ? `پراکسی HTTP ایران متصل شد و صرافی تبدیل پاسخ داد (${latencyMs}ms)`
            : `اتصال مستقیم به صرافی تبدیل برقرار شد (${latencyMs}ms)`,
        };
        const current = loadState();
        saveState({ ...current, lastTest: result });
        return result;
      }
      lastMessage = `کد وضعیت ${res.status} از سرور تبدیل دریافت شد`;
    } catch (err) {
      lastMessage = err instanceof Error ? err.message : 'خطا در اتصال';
    }
  }

  const latencyMs = Date.now() - startedAt;
  const failResult: AdminIranProxyTestResult = {
    ok: false,
    statusCode: lastStatus,
    latencyMs,
    usedProxy: Boolean(testProxyUrl),
    testedAtMs: Date.now(),
    message: lastMessage || 'اتصال به صرافی تبدیل ناموفق بود',
  };
  const current = loadState();
  saveState({ ...current, lastTest: failResult });
  return failResult;
}
