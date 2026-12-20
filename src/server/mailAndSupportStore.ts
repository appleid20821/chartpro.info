import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import nodemailer from 'nodemailer';

export interface AuthMailSupportSettingsView {
  registrationEnabled: boolean;
  registrationClosedMessage: string;
  requireEmailVerification: boolean;
  gmailOnlyRegistration: boolean;
  smtpConfigured: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpFrom: string;
  hasSmtpPassword: boolean;
  smtpFromEnv: boolean;
  supportBotEnabled: boolean;
  supportBotConfigured: boolean;
  supportBotChatId: string;
  supportBotFromEnv: boolean;
  lastSupportNotifyAtMs: number | null;
  lastSupportNotifyError: string | null;
  updatedAtMs: number | null;
}

export interface AuthMailSupportPatch {
  registrationEnabled?: boolean;
  registrationClosedMessage?: string;
  requireEmailVerification?: boolean;
  gmailOnlyRegistration?: boolean;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string;
  smtpPassword?: string;
  clearSmtpPassword?: boolean;
  smtpFrom?: string;
  supportBotEnabled?: boolean;
  supportBotToken?: string;
  clearSupportBotToken?: boolean;
  supportBotChatId?: string;
}

interface StoredAuthMailSupportConfig {
  version: 1;
  registrationEnabled: boolean;
  registrationClosedMessage: string;
  requireEmailVerification: boolean;
  gmailOnlyRegistration: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPassEnc?: string;
  smtpFrom: string;
  supportBotEnabled: boolean;
  supportBotTokenEnc?: string;
  supportBotChatId: string;
  lastSupportNotifyAtMs: number | null;
  lastSupportNotifyError: string | null;
  updatedAtMs: number;
}

const DEFAULT_REGISTRATION_CLOSED_MESSAGE =
  'ثبت‌نام کاربر جدید در حال حاضر موقتاً غیرفعال است. در صورت نیاز می‌توانید از بخش پشتیبانی بدون ورود با مدیر سایت در ارتباط باشید.';

const TELEGRAM_TOKEN_RE = /^\d{6,14}:[A-Za-z0-9_-]{20,80}$/;
const TELEGRAM_CHAT_ID_RE = /^-?\d{4,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) return isPrivateOrReservedIpv4(ip);
  if (v === 6) {
    const low = ip.toLowerCase();
    if (low === '::1' || low === '::' || low.startsWith('fe80:') || low.startsWith('fc') || low.startsWith('fd')) {
      return true;
    }
    if (low.startsWith('::ffff:')) {
      return isPrivateOrReservedIpv4(low.slice(7));
    }
    return false;
  }
  return true;
}

async function assertPublicSmtpHost(host: string): Promise<void> {
  const clean = host.trim().toLowerCase();
  if (!clean || clean.length > 253 || /[\s/\\:@]/.test(clean)) {
    throw new Error('آدرس سرور ایمیل (SMTP Host) نامعتبر است.');
  }
  if (BLOCKED_HOSTS.has(clean) || clean.endsWith('.local') || clean.endsWith('.internal')) {
    throw new Error('آدرس‌های محلی و داخلی برای SMTP مجاز نیستند.');
  }
  const ipVer = net.isIP(clean);
  if (ipVer !== 0) {
    if (isPrivateOrReservedIp(clean)) {
      throw new Error('آی‌پی خصوصی یا محلی برای SMTP مجاز نیست.');
    }
    return;
  }
  try {
    const records = await dns.lookup(clean, { all: true });
    if (records.length === 0) {
      throw new Error('دامنه سرور ایمیل (SMTP Host) قابل شناسایی نیست.');
    }
    for (const r of records) {
      if (isPrivateOrReservedIp(r.address)) {
        throw new Error('آدرس سرور ایمیل به یک شبکه داخلی اشاره دارد و مجاز نیست.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('مجاز')) throw err;
    throw new Error('امکان شناسایی آدرس سرور SMTP وجود ندارد. لطفاً آدرس را بررسی کنید.');
  }
}

function getKeyPath(cacheDir: string): string {
  return path.resolve(cacheDir, '.mail-support-key');
}

function getConfigPath(cacheDir: string): string {
  return path.resolve(cacheDir, 'auth-mail-support-config.json');
}

function getOrCreateEncKey(cacheDir: string): Buffer {
  const envKey = (process.env.ALERT_ENCRYPTION_KEY || process.env.MAIL_CONFIG_ENC_KEY || '').trim();
  if (envKey) {
    return crypto.createHash('sha256').update(`mail-support:${envKey}`).digest();
  }
  if (!fs.existsSync(cacheDir)) {
    fs.mkdirSync(cacheDir, { recursive: true });
  }
  const keyPath = getKeyPath(cacheDir);
  try {
    if (fs.existsSync(keyPath)) {
      const hex = fs.readFileSync(keyPath, 'utf8').trim();
      if (/^[a-f0-9]{64}$/i.test(hex)) {
        return Buffer.from(hex, 'hex');
      }
    }
  } catch {
    // regenerate below
  }
  const key = crypto.randomBytes(32);
  try {
    fs.writeFileSync(keyPath, key.toString('hex'), { mode: 0o600 });
  } catch {
    // fallback in-memory
  }
  return key;
}

function encryptSecret(cacheDir: string, plain: string): string {
  if (!plain) return '';
  const key = getOrCreateEncKey(cacheDir);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptSecret(cacheDir: string, payload: string | undefined): string {
  if (!payload) return '';
  const parts = payload.split(':');
  if (parts.length !== 3) return '';
  try {
    const key = getOrCreateEncKey(cacheDir);
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const data = Buffer.from(parts[2], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function defaultStoredConfig(): StoredAuthMailSupportConfig {
  return {
    version: 1,
    registrationEnabled: true,
    registrationClosedMessage: DEFAULT_REGISTRATION_CLOSED_MESSAGE,
    requireEmailVerification: false,
    gmailOnlyRegistration: true,
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    smtpSecure: true,
    smtpUser: '',
    smtpFrom: '',
    supportBotEnabled: false,
    supportBotChatId: '',
    lastSupportNotifyAtMs: null,
    lastSupportNotifyError: null,
    updatedAtMs: 0,
  };
}

function readStoredConfig(cacheDir: string): StoredAuthMailSupportConfig {
  const cfgPath = getConfigPath(cacheDir);
  const def = defaultStoredConfig();
  try {
    if (!fs.existsSync(cfgPath)) return def;
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Partial<StoredAuthMailSupportConfig>;
    return {
      version: 1,
      registrationEnabled: parsed.registrationEnabled !== false,
      registrationClosedMessage:
        typeof parsed.registrationClosedMessage === 'string' && parsed.registrationClosedMessage.trim()
          ? parsed.registrationClosedMessage.trim().slice(0, 600)
          : def.registrationClosedMessage,
      requireEmailVerification: parsed.requireEmailVerification === true,
      gmailOnlyRegistration: parsed.gmailOnlyRegistration !== false,
      smtpHost: typeof parsed.smtpHost === 'string' && parsed.smtpHost.trim() ? parsed.smtpHost.trim() : def.smtpHost,
      smtpPort: Number.isInteger(parsed.smtpPort) && (parsed.smtpPort as number) > 0 ? (parsed.smtpPort as number) : 465,
      smtpSecure: parsed.smtpSecure !== false,
      smtpUser: typeof parsed.smtpUser === 'string' ? parsed.smtpUser.trim() : '',
      smtpPassEnc: typeof parsed.smtpPassEnc === 'string' ? parsed.smtpPassEnc : undefined,
      smtpFrom: typeof parsed.smtpFrom === 'string' ? parsed.smtpFrom.trim() : '',
      supportBotEnabled: parsed.supportBotEnabled === true,
      supportBotTokenEnc: typeof parsed.supportBotTokenEnc === 'string' ? parsed.supportBotTokenEnc : undefined,
      supportBotChatId: typeof parsed.supportBotChatId === 'string' ? parsed.supportBotChatId.trim() : '',
      lastSupportNotifyAtMs: typeof parsed.lastSupportNotifyAtMs === 'number' ? parsed.lastSupportNotifyAtMs : null,
      lastSupportNotifyError: typeof parsed.lastSupportNotifyError === 'string' ? parsed.lastSupportNotifyError : null,
      updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : 0,
    };
  } catch {
    return def;
  }
}

function writeStoredConfig(cacheDir: string, cfg: StoredAuthMailSupportConfig): void {
  if (!fs.existsSync(cacheDir)) {
    fs.mkdirSync(cacheDir, { recursive: true });
  }
  const cfgPath = getConfigPath(cacheDir);
  const tmpPath = `${cfgPath}.tmp.${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmpPath, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, cfgPath);
}

interface ResolvedSmtpRuntime {
  configured: boolean;
  fromEnv: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

function resolveSmtpRuntime(cacheDir: string): ResolvedSmtpRuntime {
  const cfg = readStoredConfig(cacheDir);
  const storedPass = decryptSecret(cacheDir, cfg.smtpPassEnc);
  if (cfg.smtpHost && cfg.smtpUser && storedPass) {
    return {
      configured: true,
      fromEnv: false,
      host: cfg.smtpHost,
      port: cfg.smtpPort,
      secure: cfg.smtpSecure,
      user: cfg.smtpUser,
      pass: storedPass,
      from: cfg.smtpFrom || cfg.smtpUser,
    };
  }
  const envHost = (process.env.SMTP_HOST || '').trim();
  const envUser = (process.env.SMTP_USER || '').trim();
  const envPass = (process.env.SMTP_PASS || '').trim();
  const envPort = Number(process.env.SMTP_PORT || 465) || 465;
  const envSecure =
    process.env.SMTP_SECURE !== undefined
      ? process.env.SMTP_SECURE !== 'false' && process.env.SMTP_SECURE !== '0'
      : envPort === 465;
  const envFrom = (process.env.SMTP_FROM || envUser).trim();
  if (envHost && envUser && envPass) {
    return {
      configured: true,
      fromEnv: true,
      host: envHost,
      port: envPort,
      secure: envSecure,
      user: envUser,
      pass: envPass,
      from: envFrom || envUser,
    };
  }
  return {
    configured: false,
    fromEnv: false,
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpSecure,
    user: cfg.smtpUser,
    pass: '',
    from: cfg.smtpFrom || cfg.smtpUser,
  };
}

function resolveSupportBotRuntime(cacheDir: string): {
  enabled: boolean;
  configured: boolean;
  fromEnv: boolean;
  token: string;
  chatId: string;
} {
  const cfg = readStoredConfig(cacheDir);
  const storedToken = decryptSecret(cacheDir, cfg.supportBotTokenEnc);
  if (storedToken && cfg.supportBotChatId) {
    return {
      enabled: cfg.supportBotEnabled,
      configured: true,
      fromEnv: false,
      token: storedToken,
      chatId: cfg.supportBotChatId,
    };
  }
  const envToken = (process.env.SUPPORT_TELEGRAM_BOT_TOKEN || '').trim();
  const envChatId = (process.env.SUPPORT_TELEGRAM_CHAT_ID || '').trim();
  if (envToken && envChatId) {
    return {
      enabled: cfg.supportBotEnabled || true,
      configured: true,
      fromEnv: true,
      token: envToken,
      chatId: envChatId,
    };
  }
  return {
    enabled: cfg.supportBotEnabled,
    configured: false,
    fromEnv: false,
    token: storedToken,
    chatId: cfg.supportBotChatId,
  };
}

export function getAuthPolicy(cacheDir: string): {
  registrationEnabled: boolean;
  registrationClosedMessage: string;
  requireEmailVerification: boolean;
  gmailOnlyRegistration: boolean;
  smtpConfigured: boolean;
} {
  const cfg = readStoredConfig(cacheDir);
  const smtp = resolveSmtpRuntime(cacheDir);
  return {
    registrationEnabled: cfg.registrationEnabled,
    registrationClosedMessage: cfg.registrationClosedMessage,
    requireEmailVerification: cfg.requireEmailVerification,
    gmailOnlyRegistration: cfg.gmailOnlyRegistration,
    smtpConfigured: smtp.configured,
  };
}

export function getAuthMailSupportSettingsView(cacheDir: string): AuthMailSupportSettingsView {
  const cfg = readStoredConfig(cacheDir);
  const smtp = resolveSmtpRuntime(cacheDir);
  const bot = resolveSupportBotRuntime(cacheDir);
  return {
    registrationEnabled: cfg.registrationEnabled,
    registrationClosedMessage: cfg.registrationClosedMessage,
    requireEmailVerification: cfg.requireEmailVerification,
    gmailOnlyRegistration: cfg.gmailOnlyRegistration,
    smtpConfigured: smtp.configured,
    smtpHost: smtp.host || cfg.smtpHost,
    smtpPort: smtp.port || cfg.smtpPort,
    smtpSecure: smtp.secure,
    smtpUser: smtp.user || cfg.smtpUser,
    smtpFrom: smtp.from || cfg.smtpFrom,
    hasSmtpPassword: Boolean(decryptSecret(cacheDir, cfg.smtpPassEnc)),
    smtpFromEnv: smtp.fromEnv,
    supportBotEnabled: cfg.supportBotEnabled,
    supportBotConfigured: bot.configured,
    supportBotChatId: bot.chatId || cfg.supportBotChatId,
    supportBotFromEnv: bot.fromEnv,
    lastSupportNotifyAtMs: cfg.lastSupportNotifyAtMs,
    lastSupportNotifyError: cfg.lastSupportNotifyError,
    updatedAtMs: cfg.updatedAtMs || null,
  };
}

export async function updateAuthMailSupportSettings(
  cacheDir: string,
  patch: AuthMailSupportPatch
): Promise<AuthMailSupportSettingsView> {
  const current = readStoredConfig(cacheDir);

  if (typeof patch.registrationEnabled === 'boolean') {
    current.registrationEnabled = patch.registrationEnabled;
  }
  if (typeof patch.registrationClosedMessage === 'string') {
    const cleanMsg = patch.registrationClosedMessage.trim();
    if (cleanMsg.length > 600) {
      throw new Error('متن پیام غیرفعال بودن ثبت‌نام نباید بیشتر از ۶۰۰ کاراکتر باشد.');
    }
    current.registrationClosedMessage = cleanMsg || DEFAULT_REGISTRATION_CLOSED_MESSAGE;
  }
  if (typeof patch.requireEmailVerification === 'boolean') {
    current.requireEmailVerification = patch.requireEmailVerification;
  }
  if (typeof patch.gmailOnlyRegistration === 'boolean') {
    current.gmailOnlyRegistration = patch.gmailOnlyRegistration;
  }

  if (typeof patch.smtpHost === 'string') {
    const cleanHost = patch.smtpHost.trim();
    if (cleanHost) {
      await assertPublicSmtpHost(cleanHost);
      current.smtpHost = cleanHost;
    }
  }
  if (patch.smtpPort !== undefined) {
    const p = Number(patch.smtpPort);
    if (!Number.isInteger(p) || p < 1 || p > 65535) {
      throw new Error('پورت SMTP باید عددی بین ۱ تا ۶۵۵۳۵ باشد.');
    }
    current.smtpPort = p;
  }
  if (typeof patch.smtpSecure === 'boolean') {
    current.smtpSecure = patch.smtpSecure;
  }
  if (typeof patch.smtpUser === 'string') {
    const u = patch.smtpUser.trim();
    if (u.length > 254) throw new Error('نام کاربری SMTP بیش از حد طولانی است.');
    current.smtpUser = u;
  }
  if (typeof patch.smtpFrom === 'string') {
    const f = patch.smtpFrom.trim();
    if (f.length > 254) throw new Error('آدرس فرستنده ایمیل (From) بیش از حد طولانی است.');
    current.smtpFrom = f;
  }
  if (patch.clearSmtpPassword === true) {
    delete current.smtpPassEnc;
  } else if (typeof patch.smtpPassword === 'string' && patch.smtpPassword.trim()) {
    const pass = patch.smtpPassword.trim();
    if (pass.length > 256) throw new Error('طول رمز SMTP بیش از حد مجاز است.');
    current.smtpPassEnc = encryptSecret(cacheDir, pass);
  }

  if (typeof patch.supportBotEnabled === 'boolean') {
    current.supportBotEnabled = patch.supportBotEnabled;
  }
  if (typeof patch.supportBotChatId === 'string') {
    const cid = patch.supportBotChatId.trim();
    if (cid && !TELEGRAM_CHAT_ID_RE.test(cid)) {
      throw new Error('شناسه چت تلگرام (Chat ID) نامعتبر است (باید عددی باشد، مثلاً 123456789 یا -1001234567890).');
    }
    current.supportBotChatId = cid;
  }
  if (patch.clearSupportBotToken === true) {
    delete current.supportBotTokenEnc;
  } else if (typeof patch.supportBotToken === 'string' && patch.supportBotToken.trim()) {
    const tok = patch.supportBotToken.trim();
    if (!TELEGRAM_TOKEN_RE.test(tok)) {
      throw new Error('فرمت توکن ربات تلگرام پشتیبانی نامعتبر است (مثال: 123456789:AAH...).');
    }
    current.supportBotTokenEnc = encryptSecret(cacheDir, tok);
  }

  current.updatedAtMs = Date.now();
  writeStoredConfig(cacheDir, current);
  return getAuthMailSupportSettingsView(cacheDir);
}

export async function sendAppEmail(
  cacheDir: string,
  params: { to: string; subject: string; html: string; text: string }
): Promise<void> {
  const to = params.to.trim().toLowerCase();
  if (!EMAIL_RE.test(to)) {
    throw new Error('آدرس ایمیل مقصد نامعتبر است.');
  }
  const smtp = resolveSmtpRuntime(cacheDir);
  if (!smtp.configured) {
    throw new Error(
      'سرویس ارسال ایمیل (SMTP) هنوز در پنل مدیریت تنظیم نشده است. مدیر سایت باید در بخش «تنظیمات ایمیل و ربات پشتیبانی» اطلاعات جیمیل SMTP (App Password) را وارد کند.'
    );
  }
  await assertPublicSmtpHost(smtp.host);

  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: {
      user: smtp.user,
      pass: smtp.pass,
    },
    connectionTimeout: 12_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });

  await transporter.sendMail({
    from: smtp.from || smtp.user,
    to,
    subject: params.subject,
    text: params.text,
    html: params.html,
  });
}

function buildRtlEmailShell(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:24px;background:#0b1020;font-family:Tahoma,Arial,sans-serif;color:#e2e8f0;direction:rtl;text-align:right;">
  <div style="max-width:520px;margin:0 auto;background:#111827;border:1px solid #1f2937;border-radius:16px;overflow:hidden;">
    <div style="padding:18px 22px;background:linear-gradient(135deg,#1d4ed8,#0ea5e9);color:#ffffff;">
      <h2 style="margin:0;font-size:16px;">${escapeHtml(title)}</h2>
    </div>
    <div style="padding:22px;font-size:13px;line-height:1.9;color:#e2e8f0;">
      ${bodyHtml}
    </div>
    <div style="padding:14px 22px;background:#0f172a;border-top:1px solid #1f2937;font-size:11px;color:#94a3b8;">
      این ایمیل به‌صورت خودکار ارسال شده است. اگر این درخواست از طرف شما نبوده، این پیام را نادیده بگیرید.
    </div>
  </div>
</body>
</html>`;
}

export async function sendRegistrationOtpEmail(
  cacheDir: string,
  params: { to: string; displayName: string; code: string }
): Promise<void> {
  const safeName = escapeHtml(params.displayName || 'کاربر گرامی');
  const safeCode = escapeHtml(params.code);
  const html = buildRtlEmailShell(
    'کد تایید ۲ مرحله‌ای ثبت‌نام',
    `<p>سلام <strong>${safeName}</strong>،</p>
     <p>برای تکمیل ثبت‌نام حساب کاربری خود، کد ۶ رقمی زیر را در پنجره ثبت‌نام وارد کنید:</p>
     <div style="margin:18px 0;padding:14px;background:#0b1222;border:1px dashed #38bdf8;border-radius:12px;text-align:center;font-size:28px;font-weight:bold;letter-spacing:8px;color:#38bdf8;direction:ltr;">
       ${safeCode}
     </div>
     <p style="font-size:12px;color:#94a3b8;">این کد تا ۱۰ دقیقه معتبر است و هرگز آن را در اختیار دیگران قرار ندهید.</p>`
  );
  await sendAppEmail(cacheDir, {
    to: params.to,
    subject: `کد تایید ثبت‌نام: ${params.code}`,
    text: `کد تایید ثبت‌نام شما: ${params.code} (اعتبار ۱۰ دقیقه)`,
    html,
  });
}

export async function sendPasswordResetOtpEmail(
  cacheDir: string,
  params: { to: string; displayName: string; code: string }
): Promise<void> {
  const safeName = escapeHtml(params.displayName || 'کاربر گرامی');
  const safeCode = escapeHtml(params.code);
  const html = buildRtlEmailShell(
    'کد بازیابی رمز عبور',
    `<p>سلام <strong>${safeName}</strong>،</p>
     <p>درخواست بازیابی رمز عبور برای حساب شما ثبت شده است. برای تعیین رمز جدید، کد ۶ رقمی زیر را وارد کنید:</p>
     <div style="margin:18px 0;padding:14px;background:#0b1222;border:1px dashed #f59e0b;border-radius:12px;text-align:center;font-size:28px;font-weight:bold;letter-spacing:8px;color:#fbbf24;direction:ltr;">
       ${safeCode}
     </div>
     <p style="font-size:12px;color:#94a3b8;">این کد تا ۱۵ دقیقه معتبر است.</p>`
  );
  await sendAppEmail(cacheDir, {
    to: params.to,
    subject: `کد بازیابی رمز عبور: ${params.code}`,
    text: `کد بازیابی رمز عبور شما: ${params.code} (اعتبار ۱۵ دقیقه)`,
    html,
  });
}

export async function sendAdminResetPasswordEmail(
  cacheDir: string,
  params: { to: string; displayName: string; tempPassword: string }
): Promise<void> {
  const safeName = escapeHtml(params.displayName || 'کاربر گرامی');
  const safePass = escapeHtml(params.tempPassword);
  const html = buildRtlEmailShell(
    'بازنشانی رمز عبور حساب کاربری توسط مدیر سایت',
    `<p>سلام <strong>${safeName}</strong>،</p>
     <p>رمز عبور حساب کاربری شما توسط مدیر سایت بازنشانی شد. رمز عبور جدید موقت شما:</p>
     <div style="margin:18px 0;padding:14px;background:#0b1222;border:1px solid #10b981;border-radius:12px;text-align:center;font-size:20px;font-weight:bold;letter-spacing:2px;color:#34d399;direction:ltr;">
       ${safePass}
     </div>
     <p style="font-size:12px;color:#94a3b8;">پیشنهاد می‌شود پس از ورود، از بخش بازیابی رمز عبور، رمز شخصی خود را انتخاب کنید.</p>`
  );
  await sendAppEmail(cacheDir, {
    to: params.to,
    subject: 'رمز عبور جدید حساب کاربری شما',
    text: `رمز عبور جدید حساب کاربری شما توسط مدیر سایت تنظیم شد: ${params.tempPassword}`,
    html,
  });
}

export async function sendTestSmtpEmail(cacheDir: string, toEmail: string): Promise<void> {
  const html = buildRtlEmailShell(
    'تست موفق اتصال سرویس ایمیل (SMTP)',
    `<p>اتصال سرور به سرویس ایمیل با موفقیت انجام شد.</p>
     <p>از این پس کدهای تایید ۲ مرحله‌ای ثبت‌نام و بازیابی رمز عبور به‌صورت خودکار به جیمیل کاربران ارسال خواهند شد.</p>`
  );
  await sendAppEmail(cacheDir, {
    to: toEmail,
    subject: 'تست اتصال سرویس ایمیل (SMTP) موفق بود',
    text: 'تست اتصال سرویس ایمیل (SMTP) با موفقیت انجام شد.',
    html,
  });
}

async function dispatchTelegramRaw(botToken: string, chatId: string, text: string): Promise<void> {
  if (!TELEGRAM_TOKEN_RE.test(botToken)) {
    throw new Error('فرمت توکن ربات تلگرام پشتیبانی نامعتبر است.');
  }
  if (!TELEGRAM_CHAT_ID_RE.test(chatId)) {
    throw new Error('شناسه چت تلگرام پشتیبانی نامعتبر است.');
  }
  const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: text.slice(0, 3900),
        disable_web_page_preview: true,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
    if (!res.ok || !json.ok) {
      throw new Error(json.description || `Telegram HTTP ${res.status}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function sendSupportTelegramTest(
  cacheDir: string,
  override?: { botToken?: string; chatId?: string }
): Promise<void> {
  const runtime = resolveSupportBotRuntime(cacheDir);
  const token = (override?.botToken || '').trim() || runtime.token;
  const chatId = (override?.chatId || '').trim() || runtime.chatId;
  if (!token || !chatId) {
    throw new Error('ابتدا توکن ربات پشتیبانی و Chat ID تلگرام را وارد کنید.');
  }
  const nowStr = new Date().toLocaleString('fa-IR');
  await dispatchTelegramRaw(
    token,
    chatId,
    `✅ تست اتصال ربات پشتیبانی موفق بود!\n\nاز این پس هر زمان کاربری بدون ورود به شما پیام پشتیبانی بدهد، اعلان آن فوری به این ربات ارسال می‌شود.\n🕒 ${nowStr}`
  );
}

export async function notifyAdminSupportTelegram(
  cacheDir: string,
  params: { guestName: string; guestId: string; text: string; createdAtMs: number }
): Promise<void> {
  const runtime = resolveSupportBotRuntime(cacheDir);
  if (!runtime.enabled || !runtime.configured) return;
  const timeStr = new Date(params.createdAtMs).toLocaleString('fa-IR');
  const shortId = params.guestId.slice(-6);
  const message =
    `💬 پیام جدید پشتیبانی (کاربر بدون ورود)\n` +
    `👤 فرستنده: ${params.guestName} (#${shortId})\n` +
    `🕒 زمان: ${timeStr}\n\n` +
    `✉️ متن پیام:\n${params.text.slice(0, 1500)}\n\n` +
    `📌 برای پاسخ مستقیم، وارد «چت روم ← اتاق پشتیبانی مهمان‌ها» شوید.`;

  const cfg = readStoredConfig(cacheDir);
  try {
    await dispatchTelegramRaw(runtime.token, runtime.chatId, message);
    cfg.lastSupportNotifyAtMs = Date.now();
    cfg.lastSupportNotifyError = null;
    writeStoredConfig(cacheDir, cfg);
  } catch (err) {
    cfg.lastSupportNotifyError = err instanceof Error ? err.message.slice(0, 220) : 'خطا در ارسال اعلان تلگرام';
    writeStoredConfig(cacheDir, cfg);
  }
}
