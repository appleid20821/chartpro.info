import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Express, NextFunction, Request, Response } from 'express';
import {
  getAuthPolicy,
  sendAdminResetPasswordEmail,
  sendPasswordResetOtpEmail,
  sendRegistrationOtpEmail,
} from './mailAndSupportStore.ts';

const SESSION_COOKIE_NAME = 'ethlab_sid';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_AUTH_ATTEMPTS_PER_WINDOW = 25;
const AUTH_RATE_WINDOW_MS = 15 * 60 * 1000;
const REGISTER_OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const RESET_OTP_TTL_MS = 15 * 60 * 1000; // 15 minutes
const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_MAX_ATTEMPTS = 5;

const SAFE_ID_RE = /^[a-zA-Z0-9_\-]{1,128}$/;
const SAFE_PAIR_KEY_RE = /^[a-zA-Z0-9_:\-]{1,180}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const GMAIL_RE = /^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@gmail\.com$/;
const OTP_CODE_RE = /^\d{6}$/;
const VALID_TIMEFRAMES = new Set(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w']);
const VALID_LANGUAGES = new Set(['en', 'fa', 'ar', 'tr', 'ru', 'zh']);

function isStrictGmail(email: string): boolean {
  const norm = email.trim().toLowerCase();
  if (!GMAIL_RE.test(norm)) return false;
  const local = norm.split('@')[0] || '';
  if (local.includes('..')) return false;
  return true;
}

interface StoredUser {
  id: string;
  email: string;
  displayName: string;
  language?: string;
  salt: string;
  passwordHash: string;
  emailVerified?: boolean;
  passwordUpdatedAtMs?: number;
  createdAtMs: number;
  updatedAtMs: number;
}

interface StoredOtpChallenge {
  purpose: 'register' | 'reset';
  email: string;
  otpSalt: string;
  otpHash: string;
  expiresAtMs: number;
  lastSentAtMs: number;
  attempts: number;
  // Pending registration fields (password is already scrypt-hashed, never plaintext!)
  pendingDisplayName?: string;
  pendingLanguage?: string;
  pendingPasswordSalt?: string;
  pendingPasswordHash?: string;
}

interface StoredSession {
  tokenHash: string;
  userId: string;
  expiresAtMs: number;
}

export interface ServerPineScript {
  id: string;
  name: string;
  description: string;
  code: string;
  createdAtMs: number;
  updatedAtMs: number;
}

interface UserDataBundle {
  scripts: ServerPineScript[];
  workspace: Record<string, unknown> | null;
  drawings: Record<string, unknown[]>;
  profiles?: unknown[];
}

export interface PublicAccountUser {
  id: string;
  email: string;
  displayName: string;
  language: string;
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyPassword(password: string, salt: string, expectedHex: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function writeJsonAtomic(targetPath: string, data: unknown): void {
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

function isRequestHttps(req: Request): boolean {
  const fwdProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || fwdProto === 'https';
}

function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
  ];
  if (isRequestHttps(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'Max-Age=0', 'HttpOnly'];
  if (isRequestHttps(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function verifyMutationCsrf(req: Request): boolean {
  // Require custom header on state-changing cookie-authenticated requests
  if (req.headers['x-requested-with'] !== 'ETHLab') {
    return false;
  }
  const origin = req.headers.origin;
  if (origin) {
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    try {
      const parsedOrigin = new URL(origin);
      if (expectedHost && parsedOrigin.host.toLowerCase() !== expectedHost) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

export function resolveServerSessionUser(
  req: Request,
  cacheDir: string
): PublicAccountUser | null {
  try {
    const accountsDir = path.resolve(cacheDir, 'accounts');
    const usersFile = path.resolve(accountsDir, 'users.json');
    const sessionsFile = path.resolve(accountsDir, 'sessions.json');
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[SESSION_COOKIE_NAME];
    if (!rawToken || rawToken.length < 32) return null;
    if (!fs.existsSync(sessionsFile) || !fs.existsSync(usersFile)) return null;

    const tokenHash = hashToken(rawToken);
    const now = Date.now();
    const rawSessions = JSON.parse(fs.readFileSync(sessionsFile, 'utf8'));
    if (!Array.isArray(rawSessions)) return null;
    const session = (rawSessions as StoredSession[]).find(
      (s) => s && s.tokenHash === tokenHash && typeof s.expiresAtMs === 'number' && s.expiresAtMs > now
    );
    if (!session) return null;

    const rawUsers = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
    if (!Array.isArray(rawUsers)) return null;
    const user = (rawUsers as StoredUser[]).find((u) => u && u.id === session.userId);
    if (!user) return null;
    const language = typeof user.language === 'string' && VALID_LANGUAGES.has(user.language) ? user.language : 'en';
    return { id: user.id, email: user.email, displayName: user.displayName, language };
  } catch {
    return null;
  }
}

export function listRegisteredServerUsers(
  cacheDir: string
): Array<{
  id: string;
  email: string;
  displayName: string;
  createdAtMs: number;
  emailVerified: boolean;
  passwordUpdatedAtMs: number;
}> {
  try {
    const usersFile = path.resolve(cacheDir, 'accounts', 'users.json');
    if (!fs.existsSync(usersFile)) return [];
    const raw = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
    if (!Array.isArray(raw)) return [];
    return (raw as StoredUser[]).map((u) => ({
      id: u.id,
      email: u.email,
      displayName: u.displayName,
      createdAtMs: u.createdAtMs || Date.now(),
      emailVerified: Boolean(u.emailVerified),
      passwordUpdatedAtMs: u.passwordUpdatedAtMs || u.updatedAtMs || u.createdAtMs || Date.now(),
    }));
  } catch {
    return [];
  }
}

function hashOtpCode(code: string, salt: string): string {
  return crypto.createHash('sha256').update(`${salt}:${code}`).digest('hex');
}

function verifyOtpCode(code: string, salt: string, expectedHex: string): boolean {
  try {
    const derived = Buffer.from(hashOtpCode(code, salt), 'hex');
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function loadOtpChallengesFile(cacheDir: string): StoredOtpChallenge[] {
  const otpFile = path.resolve(cacheDir, 'accounts', 'auth-otps.json');
  try {
    if (!fs.existsSync(otpFile)) return [];
    const raw = JSON.parse(fs.readFileSync(otpFile, 'utf8'));
    const now = Date.now();
    return Array.isArray(raw)
      ? (raw as StoredOtpChallenge[]).filter((c) => c && typeof c.expiresAtMs === 'number' && c.expiresAtMs > now)
      : [];
  } catch {
    return [];
  }
}

function saveOtpChallengesFile(cacheDir: string, list: StoredOtpChallenge[]): void {
  const accountsDir = path.resolve(cacheDir, 'accounts');
  if (!fs.existsSync(accountsDir)) fs.mkdirSync(accountsDir, { recursive: true });
  const otpFile = path.resolve(accountsDir, 'auth-otps.json');
  const now = Date.now();
  const active = list.filter((c) => c.expiresAtMs > now).slice(-250);
  const tmpPath = `${otpFile}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(active, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, otpFile);
}

function generateStrongTempPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  const bytes = crypto.randomBytes(12);
  let out = '';
  for (let i = 0; i < 12; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

/**
 * Admin-triggered secure password reset:
 * Generates (or applies) a new temporary password, stores ONLY its scrypt hash,
 * revokes all active sessions for that account, and emails the temporary password to the user.
 */
export async function adminResetServerUserPassword(
  cacheDir: string,
  email: string,
  customPassword?: string,
  sendEmail = true
): Promise<{
  email: string;
  displayName: string;
  tempPassword: string;
  emailed: boolean;
  emailError: string | null;
}> {
  const normEmail = email.trim().toLowerCase();
  if (!EMAIL_RE.test(normEmail)) {
    throw new Error('آدرس ایمیل کاربر نامعتبر است.');
  }

  const nextPass =
    typeof customPassword === 'string' && customPassword.trim()
      ? customPassword.trim()
      : generateStrongTempPassword();
  if (nextPass.length < 6 || nextPass.length > 128) {
    throw new Error('رمز عبور جدید باید بین ۶ تا ۱۲۸ کاراکتر باشد.');
  }

  const accountsDir = path.resolve(cacheDir, 'accounts');
  const usersFile = path.resolve(accountsDir, 'users.json');
  const sessionsFile = path.resolve(accountsDir, 'sessions.json');
  fs.mkdirSync(accountsDir, { recursive: true });

  let users: StoredUser[] = [];
  if (fs.existsSync(usersFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
      if (Array.isArray(parsed)) users = parsed as StoredUser[];
    } catch {
      users = [];
    }
  }

  const now = Date.now();
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPassword(nextPass, salt);
  let idx = users.findIndex((u) => u && u.email.toLowerCase() === normEmail);
  let targetUser: StoredUser;

  if (idx >= 0) {
    targetUser = {
      ...users[idx],
      salt,
      passwordHash,
      passwordUpdatedAtMs: now,
      updatedAtMs: now,
    };
    users[idx] = targetUser;
  } else {
    // Allow resetting password for a Google-only user so they can also sign in with email+password
    targetUser = {
      id: `usr_${crypto.randomBytes(12).toString('hex')}`,
      email: normEmail,
      displayName: normEmail.split('@')[0] || 'User',
      language: 'fa',
      salt,
      passwordHash,
      emailVerified: true,
      passwordUpdatedAtMs: now,
      createdAtMs: now,
      updatedAtMs: now,
    };
    users.push(targetUser);
  }

  writeJsonAtomic(usersFile, users);

  // Revoke all active sessions for this user
  if (fs.existsSync(sessionsFile)) {
    try {
      const rawSessions = JSON.parse(fs.readFileSync(sessionsFile, 'utf8'));
      if (Array.isArray(rawSessions)) {
        const filtered = (rawSessions as StoredSession[]).filter((s) => s && s.userId !== targetUser.id);
        writeJsonAtomic(sessionsFile, filtered);
      }
    } catch {
      // ignore
    }
  }

  let emailed = false;
  let emailError: string | null = null;
  if (sendEmail) {
    try {
      await sendAdminResetPasswordEmail(cacheDir, {
        to: targetUser.email,
        displayName: targetUser.displayName,
        tempPassword: nextPass,
      });
      emailed = true;
    } catch (err) {
      emailError = err instanceof Error ? err.message : 'ارسال ایمیل به کاربر ناموفق بود.';
    }
  }

  return {
    email: targetUser.email,
    displayName: targetUser.displayName,
    tempPassword: nextPass,
    emailed,
    emailError,
  };
}

export async function adminSendUserPasswordResetCode(
  cacheDir: string,
  email: string
): Promise<{ email: string; expiresInSec: number }> {
  const normEmail = email.trim().toLowerCase();
  if (!EMAIL_RE.test(normEmail)) {
    throw new Error('آدرس ایمیل کاربر نامعتبر است.');
  }

  const usersFile = path.resolve(cacheDir, 'accounts', 'users.json');
  let displayName = normEmail.split('@')[0] || 'کاربر';
  if (fs.existsSync(usersFile)) {
    try {
      const raw = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
      if (Array.isArray(raw)) {
        const found = (raw as StoredUser[]).find((u) => u && u.email.toLowerCase() === normEmail);
        if (found?.displayName) displayName = found.displayName;
      }
    } catch {
      // ignore
    }
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const otpSalt = crypto.randomBytes(16).toString('hex');
  const now = Date.now();
  const challenges = loadOtpChallengesFile(cacheDir).filter(
    (c) => !(c.purpose === 'reset' && c.email === normEmail)
  );
  challenges.push({
    purpose: 'reset',
    email: normEmail,
    otpSalt,
    otpHash: hashOtpCode(code, otpSalt),
    expiresAtMs: now + RESET_OTP_TTL_MS,
    lastSentAtMs: now,
    attempts: 0,
  });
  saveOtpChallengesFile(cacheDir, challenges);

  await sendPasswordResetOtpEmail(cacheDir, {
    to: normEmail,
    displayName,
    code,
  });

  return { email: normEmail, expiresInSec: Math.floor(RESET_OTP_TTL_MS / 1000) };
}

export function deleteRegisteredServerUserByEmail(cacheDir: string, email: string): boolean {
  const normEmail = email.trim().toLowerCase();
  if (!normEmail) return false;

  const accountsDir = path.resolve(cacheDir, 'accounts');
  const dataDir = path.resolve(accountsDir, 'data');
  const usersFile = path.resolve(accountsDir, 'users.json');
  const sessionsFile = path.resolve(accountsDir, 'sessions.json');

  try {
    if (!fs.existsSync(usersFile)) return false;
    const rawUsers = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
    if (!Array.isArray(rawUsers)) return false;

    const users = rawUsers as StoredUser[];
    const removedUsers = users.filter((u) => u && u.email.toLowerCase() === normEmail);
    if (removedUsers.length === 0) return false;

    const removedIds = new Set(removedUsers.map((u) => u.id));
    const remainingUsers = users.filter((u) => u && u.email.toLowerCase() !== normEmail);
    writeJsonAtomic(usersFile, remainingUsers);

    // Revoke all active sessions for the deleted user
    if (fs.existsSync(sessionsFile)) {
      try {
        const rawSessions = JSON.parse(fs.readFileSync(sessionsFile, 'utf8'));
        if (Array.isArray(rawSessions)) {
          const filtered = (rawSessions as StoredSession[]).filter((s) => s && !removedIds.has(s.userId));
          writeJsonAtomic(sessionsFile, filtered);
        }
      } catch {
        // ignore session cleanup errors
      }
    }

    // Remove the user's persisted data file safely within dataDir
    for (const userId of removedIds) {
      if (!SAFE_ID_RE.test(userId)) continue;
      const target = path.resolve(dataDir, `${userId}.json`);
      if (target.startsWith(dataDir + path.sep) && fs.existsSync(target)) {
        try {
          fs.unlinkSync(target);
        } catch {
          // ignore unlink error
        }
      }
    }

    return true;
  } catch {
    return false;
  }
}

export interface AdminServerScriptSummary {
  id: string;
  name: string;
  description: string;
  code: string;
  ownerId: string;
  ownerEmail: string;
  ownerName: string;
  source: 'server';
  createdAtMs: number;
  updatedAtMs: number;
}

export function listAllSavedServerScripts(cacheDir: string): AdminServerScriptSummary[] {
  const accountsDir = path.resolve(cacheDir, 'accounts');
  const dataDir = path.resolve(accountsDir, 'data');
  const usersFile = path.resolve(accountsDir, 'users.json');
  const out: AdminServerScriptSummary[] = [];

  try {
    const userById = new Map<string, { email: string; displayName: string }>();
    if (fs.existsSync(usersFile)) {
      const rawUsers = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
      if (Array.isArray(rawUsers)) {
        for (const u of rawUsers as StoredUser[]) {
          if (u && u.id) {
            userById.set(u.id, { email: u.email, displayName: u.displayName || u.email });
          }
        }
      }
    }

    if (!fs.existsSync(dataDir)) return out;
    const files = fs.readdirSync(dataDir);
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      const ownerId = file.slice(0, -5);
      if (!SAFE_ID_RE.test(ownerId)) continue;
      const fullPath = path.resolve(dataDir, file);
      if (!fullPath.startsWith(dataDir + path.sep)) continue;

      try {
        const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as Partial<UserDataBundle>;
        const scripts = Array.isArray(parsed.scripts) ? parsed.scripts : [];
        const ownerMeta = userById.get(ownerId);
        for (const s of scripts) {
          if (!s || typeof s.id !== 'string' || typeof s.code !== 'string') continue;
          out.push({
            id: s.id,
            name: String(s.name || 'Untitled Strategy').slice(0, 80),
            description: String(s.description || '').slice(0, 300),
            code: s.code.slice(0, 100000),
            ownerId,
            ownerEmail: ownerMeta?.email || ownerId,
            ownerName: ownerMeta?.displayName || ownerMeta?.email || ownerId,
            source: 'server',
            createdAtMs: typeof s.createdAtMs === 'number' ? s.createdAtMs : Date.now(),
            updatedAtMs: typeof s.updatedAtMs === 'number' ? s.updatedAtMs : Date.now(),
          });
        }
      } catch {
        // skip unreadable file
      }
    }
  } catch {
    return out;
  }

  out.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  return out;
}

export function deleteServerScriptByAdmin(cacheDir: string, ownerId: string, scriptId: string): boolean {
  if (!SAFE_ID_RE.test(ownerId) || !SAFE_ID_RE.test(scriptId)) return false;
  const dataDir = path.resolve(cacheDir, 'accounts', 'data');
  const filePath = path.resolve(dataDir, `${ownerId}.json`);
  if (!filePath.startsWith(dataDir + path.sep) || !fs.existsSync(filePath)) return false;

  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<UserDataBundle>;
    const scripts = Array.isArray(parsed.scripts) ? parsed.scripts : [];
    const nextScripts = scripts.filter((s) => s && s.id !== scriptId);
    if (nextScripts.length === scripts.length) return false;
    const bundle: UserDataBundle = {
      scripts: nextScripts,
      workspace: parsed.workspace && typeof parsed.workspace === 'object' ? parsed.workspace : null,
      drawings: parsed.drawings && typeof parsed.drawings === 'object' ? parsed.drawings : {},
      profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
    };
    writeJsonAtomic(filePath, bundle);
    return true;
  } catch {
    return false;
  }
}

export function registerAccountRoutes(app: Express, cacheDir: string): void {
  const accountsDir = path.resolve(cacheDir, 'accounts');
  const dataDir = path.resolve(accountsDir, 'data');
  const usersFile = path.resolve(accountsDir, 'users.json');
  const sessionsFile = path.resolve(accountsDir, 'sessions.json');

  fs.mkdirSync(dataDir, { recursive: true });

  const loadUsers = (): StoredUser[] => {
    try {
      if (!fs.existsSync(usersFile)) return [];
      const raw = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
      return Array.isArray(raw) ? (raw as StoredUser[]) : [];
    } catch {
      return [];
    }
  };

  const saveUsers = (users: StoredUser[]): void => {
    writeJsonAtomic(usersFile, users);
  };

  const loadSessions = (): StoredSession[] => {
    try {
      if (!fs.existsSync(sessionsFile)) return [];
      const raw = JSON.parse(fs.readFileSync(sessionsFile, 'utf8'));
      const now = Date.now();
      return Array.isArray(raw)
        ? (raw as StoredSession[]).filter((s) => s && typeof s.expiresAtMs === 'number' && s.expiresAtMs > now)
        : [];
    } catch {
      return [];
    }
  };

  const saveSessions = (sessions: StoredSession[]): void => {
    const now = Date.now();
    const active = sessions.filter((s) => s.expiresAtMs > now).slice(-500);
    writeJsonAtomic(sessionsFile, active);
  };

  const getUserDataPath = (userId: string): string | null => {
    if (!SAFE_ID_RE.test(userId)) return null;
    const resolved = path.resolve(dataDir, `${userId}.json`);
    if (!resolved.startsWith(dataDir + path.sep)) return null;
    return resolved;
  };

  const loadUserData = (userId: string): UserDataBundle => {
    const filePath = getUserDataPath(userId);
    if (!filePath || !fs.existsSync(filePath)) {
      return { scripts: [], workspace: null, drawings: {}, profiles: [] };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<UserDataBundle>;
      return {
        scripts: Array.isArray(parsed.scripts) ? parsed.scripts : [],
        workspace: parsed.workspace && typeof parsed.workspace === 'object' ? parsed.workspace : null,
        drawings: parsed.drawings && typeof parsed.drawings === 'object' ? parsed.drawings : {},
        profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
      };
    } catch {
      return { scripts: [], workspace: null, drawings: {}, profiles: [] };
    }
  };

  const saveUserData = (userId: string, bundle: UserDataBundle): void => {
    const filePath = getUserDataPath(userId);
    if (!filePath) throw new Error('Invalid user storage path');
    writeJsonAtomic(filePath, bundle);
  };

  // In-memory rate limiter for auth endpoints
  const authAttempts = new Map<string, number[]>();
  const checkAuthRateLimit = (req: Request): boolean => {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
      .split(',')[0]
      .trim();
    const now = Date.now();
    const recent = (authAttempts.get(ip) || []).filter((ts) => now - ts < AUTH_RATE_WINDOW_MS);
    if (recent.length >= MAX_AUTH_ATTEMPTS_PER_WINDOW) {
      authAttempts.set(ip, recent);
      return false;
    }
    recent.push(now);
    authAttempts.set(ip, recent);
    return true;
  };

  const resolveAuthenticatedUser = (req: Request): { user: StoredUser; tokenHash: string } | null => {
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[SESSION_COOKIE_NAME];
    if (!rawToken || rawToken.length < 32) return null;

    const tokenHash = hashToken(rawToken);
    const sessions = loadSessions();
    const session = sessions.find((s) => s.tokenHash === tokenHash && s.expiresAtMs > Date.now());
    if (!session) return null;

    const users = loadUsers();
    const user = users.find((u) => u.id === session.userId);
    if (!user) return null;

    return { user, tokenHash };
  };

  const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
    if (req.method !== 'GET' && !verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است (CSRF check failed).' });
      return;
    }
    const resolved = resolveAuthenticatedUser(req);
    if (!resolved) {
      res.status(401).json({ error: 'ابتدا وارد حساب کاربری خود شوید.' });
      return;
    }
    (req as Request & { authUser?: StoredUser; sessionTokenHash?: string }).authUser = resolved.user;
    (req as Request & { authUser?: StoredUser; sessionTokenHash?: string }).sessionTokenHash =
      resolved.tokenHash;
    next();
  };

  const toPublicUser = (u: StoredUser): PublicAccountUser => ({
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    language: typeof u.language === 'string' && VALID_LANGUAGES.has(u.language) ? u.language : 'en',
  });

  // GET /api/auth/policy (public auth policy flags for Login/Register UI)
  app.get('/api/auth/policy', (_req: Request, res: Response) => {
    res.json(getAuthPolicy(cacheDir));
  });

  // POST /api/auth/register/request-code (Step 1 of 2FA Gmail registration)
  app.post('/api/auth/register/request-code', async (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    if (!checkAuthRateLimit(req)) {
      res.status(429).json({ error: 'تعداد تلاش‌ها زیاد است. چند دقیقه بعد دوباره امتحان کنید.' });
      return;
    }

    const policy = getAuthPolicy(cacheDir);
    if (!policy.registrationEnabled) {
      res.status(403).json({
        code: 'REGISTRATION_DISABLED',
        error: policy.registrationClosedMessage || 'ثبت‌نام کاربر جدید در حال حاضر غیرفعال است.',
      });
      return;
    }
    const body = req.body as { email?: unknown; password?: unknown; displayName?: unknown; language?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const rawName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
    const language = typeof body.language === 'string' && VALID_LANGUAGES.has(body.language) ? body.language : 'fa';

    if (!EMAIL_RE.test(email) || email.length > 254) {
      res.status(400).json({ error: 'لطفاً یک آدرس ایمیل معتبر وارد کنید.' });
      return;
    }
    if (policy.gmailOnlyRegistration && !isStrictGmail(email)) {
      res.status(400).json({ error: 'ثبت‌نام فقط با آدرس جیمیل (@gmail.com) مجاز است.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'رمز عبور باید بین ۶ تا ۱۲۸ کاراکتر باشد.' });
      return;
    }

    const users = loadUsers();
    if (users.some((u) => u.email === email)) {
      res.status(409).json({ error: 'این جیمیل قبلاً ثبت شده است. لطفاً از تب «ورود» وارد شوید.' });
      return;
    }

    const now = Date.now();
    const challenges = loadOtpChallengesFile(cacheDir);
    const existingChallenge = challenges.find((c) => c.purpose === 'register' && c.email === email);
    if (existingChallenge && now - existingChallenge.lastSentAtMs < OTP_RESEND_COOLDOWN_MS) {
      const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - existingChallenge.lastSentAtMs)) / 1000);
      res.status(429).json({
        error: `کد تایید به‌تازگی ارسال شده است. لطفاً ${waitSec} ثانیه صبر کنید.`,
        retryAfterSec: waitSec,
      });
      return;
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const otpSalt = crypto.randomBytes(16).toString('hex');
    const pwSalt = crypto.randomBytes(16).toString('hex');
    const displayName = (rawName || email.split('@')[0] || 'User').slice(0, 80);

    try {
      await sendRegistrationOtpEmail(cacheDir, {
        to: email,
        displayName,
        code,
      });
    } catch (err) {
      res.status(503).json({
        error:
          err instanceof Error
            ? err.message
            : 'ارسال ایمیل کد تایید ناموفق بود. لطفاً با مدیر سایت تماس بگیرید.',
      });
      return;
    }

    const filtered = challenges.filter((c) => !(c.purpose === 'register' && c.email === email));
    filtered.push({
      purpose: 'register',
      email,
      otpSalt,
      otpHash: hashOtpCode(code, otpSalt),
      expiresAtMs: now + REGISTER_OTP_TTL_MS,
      lastSentAtMs: now,
      attempts: 0,
      pendingDisplayName: displayName,
      pendingLanguage: language,
      pendingPasswordSalt: pwSalt,
      pendingPasswordHash: hashPassword(password, pwSalt),
    });
    saveOtpChallengesFile(cacheDir, filtered);

    res.json({
      ok: true,
      email,
      expiresInSec: Math.floor(REGISTER_OTP_TTL_MS / 1000),
      cooldownSec: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
    });
  });

  // POST /api/auth/register/verify-code (Step 2 of 2FA Gmail registration)
  app.post('/api/auth/register/verify-code', (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    if (!checkAuthRateLimit(req)) {
      res.status(429).json({ error: 'تعداد تلاش‌ها زیاد است. چند دقیقه بعد دوباره امتحان کنید.' });
      return;
    }

    const policy = getAuthPolicy(cacheDir);
    if (!policy.registrationEnabled) {
      res.status(403).json({
        code: 'REGISTRATION_DISABLED',
        error: policy.registrationClosedMessage || 'ثبت‌نام کاربر جدید در حال حاضر غیرفعال است.',
      });
      return;
    }

    const body = req.body as { email?: unknown; code?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const code = typeof body.code === 'string' ? body.code.trim() : '';

    if (!EMAIL_RE.test(email) || !OTP_CODE_RE.test(code)) {
      res.status(400).json({ error: 'لطفاً کد تایید ۶ رقمی ارسال‌شده به جیمیل را به‌درستی وارد کنید.' });
      return;
    }

    const challenges = loadOtpChallengesFile(cacheDir);
    const idx = challenges.findIndex((c) => c.purpose === 'register' && c.email === email);
    if (idx === -1) {
      res.status(400).json({ error: 'کد تایید منقضی شده یا یافت نشد. لطفاً دوباره درخواست کد دهید.' });
      return;
    }

    const ch = challenges[idx];
    if (ch.attempts >= OTP_MAX_ATTEMPTS) {
      challenges.splice(idx, 1);
      saveOtpChallengesFile(cacheDir, challenges);
      res.status(429).json({ error: 'تعداد تلاش‌های اشتباه بیش از حد مجاز بود. لطفاً کد جدید درخواست کنید.' });
      return;
    }

    if (!verifyOtpCode(code, ch.otpSalt, ch.otpHash)) {
      ch.attempts += 1;
      saveOtpChallengesFile(cacheDir, challenges);
      const left = Math.max(0, OTP_MAX_ATTEMPTS - ch.attempts);
      res.status(400).json({
        error: left > 0
          ? `کد تایید اشتباه است (${left} تلاش باقی‌مانده).`
          : 'کد تایید اشتباه است. لطفاً کد جدید درخواست کنید.',
      });
      return;
    }

    if (!ch.pendingPasswordSalt || !ch.pendingPasswordHash) {
      challenges.splice(idx, 1);
      saveOtpChallengesFile(cacheDir, challenges);
      res.status(400).json({ error: 'اطلاعات ثبت‌نام ناقص است. لطفاً دوباره تلاش کنید.' });
      return;
    }

    const users = loadUsers();
    if (users.some((u) => u.email === email)) {
      challenges.splice(idx, 1);
      saveOtpChallengesFile(cacheDir, challenges);
      res.status(409).json({ error: 'این جیمیل قبلاً ثبت شده است. لطفاً وارد شوید.' });
      return;
    }

    const now = Date.now();
    const newUser: StoredUser = {
      id: `usr_${crypto.randomBytes(12).toString('hex')}`,
      email,
      displayName: (ch.pendingDisplayName || email.split('@')[0] || 'User').slice(0, 80),
      language: ch.pendingLanguage && VALID_LANGUAGES.has(ch.pendingLanguage) ? ch.pendingLanguage : 'fa',
      salt: ch.pendingPasswordSalt,
      passwordHash: ch.pendingPasswordHash,
      emailVerified: true,
      passwordUpdatedAtMs: now,
      createdAtMs: now,
      updatedAtMs: now,
    };

    users.push(newUser);
    saveUsers(users);

    challenges.splice(idx, 1);
    saveOtpChallengesFile(cacheDir, challenges);

    const rawToken = crypto.randomBytes(32).toString('hex');
    const sessions = loadSessions();
    sessions.push({
      tokenHash: hashToken(rawToken),
      userId: newUser.id,
      expiresAtMs: now + SESSION_TTL_MS,
    });
    saveSessions(sessions);
    setSessionCookie(req, res, rawToken);

    res.status(201).json({ user: toPublicUser(newUser) });
  });

  // POST /api/auth/password-reset/request-code
  app.post('/api/auth/password-reset/request-code', async (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    if (!checkAuthRateLimit(req)) {
      res.status(429).json({ error: 'تعداد تلاش‌ها زیاد است. چند دقیقه بعد دوباره امتحان کنید.' });
      return;
    }

    const body = req.body as { email?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!EMAIL_RE.test(email) || email.length > 254) {
      res.status(400).json({ error: 'لطفاً آدرس جیمیل حساب خود را به‌درستی وارد کنید.' });
      return;
    }

    const policy = getAuthPolicy(cacheDir);
    if (!policy.smtpConfigured) {
      res.status(503).json({
        error: 'سرویس ارسال ایمیل هنوز فعال نشده است. لطفاً از دکمه «پیام به مدیر» برای بازیابی رمز کمک بگیرید.',
      });
      return;
    }

    const users = loadUsers();
    const user = users.find((u) => u.email === email);
    const now = Date.now();

    if (user) {
      const challenges = loadOtpChallengesFile(cacheDir);
      const existing = challenges.find((c) => c.purpose === 'reset' && c.email === email);
      if (existing && now - existing.lastSentAtMs < OTP_RESEND_COOLDOWN_MS) {
        const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - existing.lastSentAtMs)) / 1000);
        res.status(429).json({
          error: `کد بازیابی به‌تازگی ارسال شده است. لطفاً ${waitSec} ثانیه صبر کنید.`,
          retryAfterSec: waitSec,
        });
        return;
      }

      const code = String(crypto.randomInt(100000, 1000000));
      const otpSalt = crypto.randomBytes(16).toString('hex');
      try {
        await sendPasswordResetOtpEmail(cacheDir, {
          to: user.email,
          displayName: user.displayName,
          code,
        });
      } catch (err) {
        res.status(503).json({
          error: err instanceof Error ? err.message : 'ارسال ایمیل بازیابی ناموفق بود.',
        });
        return;
      }

      const filtered = challenges.filter((c) => !(c.purpose === 'reset' && c.email === email));
      filtered.push({
        purpose: 'reset',
        email,
        otpSalt,
        otpHash: hashOtpCode(code, otpSalt),
        expiresAtMs: now + RESET_OTP_TTL_MS,
        lastSentAtMs: now,
        attempts: 0,
      });
      saveOtpChallengesFile(cacheDir, filtered);
    }

    // Uniform response to prevent account enumeration
    res.json({
      ok: true,
      message: 'اگر این جیمیل در سیستم ثبت شده باشد، کد بازیابی ۶ رقمی به آن ارسال شد.',
      cooldownSec: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
    });
  });

  // POST /api/auth/password-reset/confirm
  app.post('/api/auth/password-reset/confirm', (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    if (!checkAuthRateLimit(req)) {
      res.status(429).json({ error: 'تعداد تلاش‌ها زیاد است. چند دقیقه بعد دوباره امتحان کنید.' });
      return;
    }

    const body = req.body as { email?: unknown; code?: unknown; newPassword?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (!EMAIL_RE.test(email) || !OTP_CODE_RE.test(code)) {
      res.status(400).json({ error: 'لطفاً جیمیل و کد تایید ۶ رقمی را به‌درستی وارد کنید.' });
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ error: 'رمز عبور جدید باید بین ۶ تا ۱۲۸ کاراکتر باشد.' });
      return;
    }

    const challenges = loadOtpChallengesFile(cacheDir);
    const idx = challenges.findIndex((c) => c.purpose === 'reset' && c.email === email);
    if (idx === -1) {
      res.status(400).json({ error: 'کد بازیابی نامعتبر یا منقضی شده است.' });
      return;
    }

    const ch = challenges[idx];
    if (ch.attempts >= OTP_MAX_ATTEMPTS) {
      challenges.splice(idx, 1);
      saveOtpChallengesFile(cacheDir, challenges);
      res.status(429).json({ error: 'تعداد تلاش‌های اشتباه زیاد بود. لطفاً کد بازیابی جدید دریافت کنید.' });
      return;
    }

    if (!verifyOtpCode(code, ch.otpSalt, ch.otpHash)) {
      ch.attempts += 1;
      saveOtpChallengesFile(cacheDir, challenges);
      res.status(400).json({ error: 'کد بازیابی واردشده اشتباه است.' });
      return;
    }

    const users = loadUsers();
    const userIdx = users.findIndex((u) => u.email === email);
    const now = Date.now();
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPassword(newPassword, salt);

    let updatedUser: StoredUser;
    if (userIdx >= 0) {
      updatedUser = {
        ...users[userIdx],
        salt,
        passwordHash,
        emailVerified: true,
        passwordUpdatedAtMs: now,
        updatedAtMs: now,
      };
      users[userIdx] = updatedUser;
    } else {
      updatedUser = {
        id: `usr_${crypto.randomBytes(12).toString('hex')}`,
        email,
        displayName: email.split('@')[0] || 'User',
        language: 'fa',
        salt,
        passwordHash,
        emailVerified: true,
        passwordUpdatedAtMs: now,
        createdAtMs: now,
        updatedAtMs: now,
      };
      users.push(updatedUser);
    }

    saveUsers(users);
    challenges.splice(idx, 1);
    saveOtpChallengesFile(cacheDir, challenges);

    // Revoke old sessions and issue a fresh session
    const rawToken = crypto.randomBytes(32).toString('hex');
    const sessions = loadSessions().filter((s) => s.userId !== updatedUser.id);
    sessions.push({
      tokenHash: hashToken(rawToken),
      userId: updatedUser.id,
      expiresAtMs: now + SESSION_TTL_MS,
    });
    saveSessions(sessions);
    setSessionCookie(req, res, rawToken);

    res.json({ ok: true, user: toPublicUser(updatedUser) });
  });

  // POST /api/auth/register (direct registration when 2FA email verification is disabled by admin)
  app.post('/api/auth/register', (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    if (!checkAuthRateLimit(req)) {
      res.status(429).json({ error: 'تعداد تلاش‌ها زیاد است. چند دقیقه بعد دوباره امتحان کنید.' });
      return;
    }

    const policy = getAuthPolicy(cacheDir);
    if (!policy.registrationEnabled) {
      res.status(403).json({
        code: 'REGISTRATION_DISABLED',
        error: policy.registrationClosedMessage || 'ثبت‌نام کاربر جدید در حال حاضر غیرفعال است.',
      });
      return;
    }
    if (policy.requireEmailVerification) {
      res.status(400).json({
        code: 'EMAIL_VERIFICATION_REQUIRED',
        error: 'تایید ۲ مرحله‌ای ایمیل فعال است. لطفاً ابتدا کد تایید ۶ رقمی را به جیمیل خود ارسال و تایید کنید.',
      });
      return;
    }

    const body = req.body as { email?: unknown; password?: unknown; displayName?: unknown; language?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const rawName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
    const language = typeof body.language === 'string' && VALID_LANGUAGES.has(body.language) ? body.language : 'en';

    if (!EMAIL_RE.test(email) || email.length > 254) {
      res.status(400).json({ error: 'لطفاً یک آدرس جیمیل معتبر وارد کنید.' });
      return;
    }
    if (policy.gmailOnlyRegistration && !isStrictGmail(email)) {
      res.status(400).json({ error: 'ثبت‌نام فقط با آدرس جیمیل (@gmail.com) مجاز است.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'رمز عبور باید بین ۶ تا ۱۲۸ کاراکتر باشد.' });
      return;
    }

    const users = loadUsers();
    if (users.some((u) => u.email === email)) {
      res.status(409).json({ error: 'این جیمیل قبلاً ثبت شده است. لطفاً از تب «ورود» وارد شوید.' });
      return;
    }

    const now = Date.now();
    const salt = crypto.randomBytes(16).toString('hex');
    const newUser: StoredUser = {
      id: `usr_${crypto.randomBytes(12).toString('hex')}`,
      email,
      displayName: (rawName || email.split('@')[0] || 'User').slice(0, 80),
      language,
      salt,
      passwordHash: hashPassword(password, salt),
      emailVerified: false,
      passwordUpdatedAtMs: now,
      createdAtMs: now,
      updatedAtMs: now,
    };

    users.push(newUser);
    saveUsers(users);

    const rawToken = crypto.randomBytes(32).toString('hex');
    const sessions = loadSessions();
    sessions.push({
      tokenHash: hashToken(rawToken),
      userId: newUser.id,
      expiresAtMs: now + SESSION_TTL_MS,
    });
    saveSessions(sessions);
    setSessionCookie(req, res, rawToken);

    res.status(201).json({ user: toPublicUser(newUser) });
  });

  // POST /api/auth/login
  app.post('/api/auth/login', (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    if (!checkAuthRateLimit(req)) {
      res.status(429).json({ error: 'تعداد تلاش‌ها زیاد است. چند دقیقه بعد دوباره امتحان کنید.' });
      return;
    }

    const body = req.body as { email?: unknown; password?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!EMAIL_RE.test(email) || password.length < 1 || password.length > 128) {
      res.status(400).json({ error: 'جیمیل یا رمز عبور وارد نشده است.' });
      return;
    }

    const users = loadUsers();
    const user = users.find((u) => u.email === email);
    if (!user || !verifyPassword(password, user.salt, user.passwordHash)) {
      res.status(401).json({ error: 'جیمیل یا رمز عبور اشتباه است.' });
      return;
    }

    const now = Date.now();
    const rawToken = crypto.randomBytes(32).toString('hex');
    const sessions = loadSessions();
    sessions.push({
      tokenHash: hashToken(rawToken),
      userId: user.id,
      expiresAtMs: now + SESSION_TTL_MS,
    });
    saveSessions(sessions);
    setSessionCookie(req, res, rawToken);

    res.json({ user: toPublicUser(user) });
  });

  // POST /api/auth/logout
  app.post('/api/auth/logout', (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const resolved = resolveAuthenticatedUser(req);
    if (resolved) {
      const sessions = loadSessions().filter((s) => s.tokenHash !== resolved.tokenHash);
      saveSessions(sessions);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // GET /api/auth/me
  app.get('/api/auth/me', (req: Request, res: Response) => {
    const resolved = resolveAuthenticatedUser(req);
    if (!resolved) {
      res.json({ user: null });
      return;
    }
    res.json({ user: toPublicUser(resolved.user) });
  });

  // GET /api/user/data
  app.get('/api/user/data', requireAuth, (req: Request, res: Response) => {
    const authUser = (req as Request & { authUser?: StoredUser }).authUser!;
    const bundle = loadUserData(authUser.id);
    res.json(bundle);
  });

  // POST /api/user/scripts (create or update a Pine Script)
  app.post('/api/user/scripts', requireAuth, (req: Request, res: Response) => {
    const authUser = (req as Request & { authUser?: StoredUser }).authUser!;
    const body = req.body as {
      id?: unknown;
      name?: unknown;
      description?: unknown;
      code?: unknown;
    };

    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 300) : '';
    const code = typeof body.code === 'string' ? body.code.slice(0, 100000) : '';
    const reqId = typeof body.id === 'string' && SAFE_ID_RE.test(body.id) ? body.id : '';

    if (!name || !code) {
      res.status(400).json({ error: 'نام و کد پاین اسکریپت الزامی است.' });
      return;
    }

    const bundle = loadUserData(authUser.id);
    const now = Date.now();
    const existingIdx = reqId ? bundle.scripts.findIndex((s) => s.id === reqId) : -1;

    let saved: ServerPineScript;
    if (existingIdx >= 0) {
      saved = {
        ...bundle.scripts[existingIdx],
        name,
        description,
        code,
        updatedAtMs: now,
      };
      bundle.scripts[existingIdx] = saved;
    } else {
      if (bundle.scripts.length >= 100) {
        res.status(400).json({ error: 'حداکثر ۱۰۰ استراتژی در هر حساب قابل ذخیره است.' });
        return;
      }
      saved = {
        id: reqId || `ps_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`,
        name,
        description,
        code,
        createdAtMs: now,
        updatedAtMs: now,
      };
      bundle.scripts.unshift(saved);
    }

    bundle.scripts.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    saveUserData(authUser.id, bundle);
    res.json({ script: saved, scripts: bundle.scripts });
  });

  // DELETE /api/user/scripts/:scriptId
  app.delete('/api/user/scripts/:scriptId', requireAuth, (req: Request, res: Response) => {
    const authUser = (req as Request & { authUser?: StoredUser }).authUser!;
    const scriptId = String(req.params.scriptId || '');
    if (!SAFE_ID_RE.test(scriptId)) {
      res.status(400).json({ error: 'شناسه استراتژی نامعتبر است.' });
      return;
    }
    const bundle = loadUserData(authUser.id);
    bundle.scripts = bundle.scripts.filter((s) => s.id !== scriptId);
    saveUserData(authUser.id, bundle);
    res.json({ ok: true, scripts: bundle.scripts });
  });

  // PUT /api/user/language (instant per-account language persistence)
  app.put('/api/user/language', requireAuth, (req: Request, res: Response) => {
    const authUser = (req as Request & { authUser?: StoredUser }).authUser!;
    const body = req.body as { language?: unknown };
    const nextLang = typeof body.language === 'string' ? body.language.trim() : '';
    if (!VALID_LANGUAGES.has(nextLang)) {
      res.status(400).json({ error: 'Invalid language code.' });
      return;
    }

    const users = loadUsers();
    const idx = users.findIndex((u) => u.id === authUser.id);
    if (idx >= 0) {
      users[idx] = { ...users[idx], language: nextLang, updatedAtMs: Date.now() };
      saveUsers(users);
    }

    const bundle = loadUserData(authUser.id);
    if (bundle.workspace && typeof bundle.workspace === 'object') {
      bundle.workspace = { ...bundle.workspace, language: nextLang, updatedAtMs: Date.now() };
      saveUserData(authUser.id, bundle);
    }

    res.json({ ok: true, language: nextLang });
  });

  // PUT /api/user/workspace
  app.put('/api/user/workspace', requireAuth, (req: Request, res: Response) => {
    const authUser = (req as Request & { authUser?: StoredUser }).authUser!;
    const body = req.body as {
      activeScriptId?: unknown;
      draftScript?: unknown;
      timeframe?: unknown;
      settings?: unknown;
      activePair?: unknown;
      language?: unknown;
    };

    const timeframe =
      typeof body.timeframe === 'string' && VALID_TIMEFRAMES.has(body.timeframe)
        ? body.timeframe
        : '15m';
    const existingBundle = loadUserData(authUser.id);
    const existingWsLang =
      existingBundle.workspace &&
      typeof existingBundle.workspace.language === 'string' &&
      VALID_LANGUAGES.has(existingBundle.workspace.language)
        ? existingBundle.workspace.language
        : authUser.language && VALID_LANGUAGES.has(authUser.language)
        ? authUser.language
        : 'en';
    const language =
      typeof body.language === 'string' && VALID_LANGUAGES.has(body.language)
        ? body.language
        : existingWsLang;

    const workspace = {
      activeScriptId:
        typeof body.activeScriptId === 'string' ? body.activeScriptId.slice(0, 128) : '',
      draftScript:
        typeof body.draftScript === 'string' ? body.draftScript.slice(0, 100000) : '',
      timeframe,
      settings: body.settings && typeof body.settings === 'object' ? body.settings : {},
      activePair: body.activePair && typeof body.activePair === 'object' ? body.activePair : {},
      language,
      updatedAtMs: Date.now(),
    };

    existingBundle.workspace = workspace;
    saveUserData(authUser.id, existingBundle);
    res.json({ ok: true, workspace });
  });

  // PUT /api/user/drawings/:pairKey
  app.put('/api/user/drawings/:pairKey', requireAuth, (req: Request, res: Response) => {
    const authUser = (req as Request & { authUser?: StoredUser }).authUser!;
    const pairKey = String(req.params.pairKey || '');
    if (!SAFE_PAIR_KEY_RE.test(pairKey)) {
      res.status(400).json({ error: 'شناسه جفت‌ارز نامعتبر است.' });
      return;
    }
    const body = req.body as { drawings?: unknown };
    if (!Array.isArray(body.drawings)) {
      res.status(400).json({ error: 'فرمت ترسیم‌ها نامعتبر است.' });
      return;
    }

    const bundle = loadUserData(authUser.id);
    // Keep at most 100 pairs & 200 drawings per pair
    const existingKeys = Object.keys(bundle.drawings);
    if (!bundle.drawings[pairKey] && existingKeys.length >= 100) {
      delete bundle.drawings[existingKeys[0]];
    }
    bundle.drawings[pairKey] = body.drawings.slice(-200);
    saveUserData(authUser.id, bundle);
    res.json({ ok: true });
  });

  // PUT /api/user/profiles (backup per-account strategy & chart profiles inside user's data bundle)
  app.put('/api/user/profiles', requireAuth, (req: Request, res: Response) => {
    const authUser = (req as Request & { authUser?: StoredUser }).authUser!;
    const body = req.body as { profiles?: unknown };
    if (!Array.isArray(body.profiles)) {
      res.status(400).json({ error: 'فرمت لیست پروفایل‌ها نامعتبر است.' });
      return;
    }

    const sanitized = body.profiles.filter((item): item is Record<string, unknown> => {
      if (!item || typeof item !== 'object') return false;
      const obj = item as Record<string, unknown>;
      return typeof obj.id === 'string' && SAFE_ID_RE.test(obj.id) && typeof obj.name === 'string';
    });

    const bundle = loadUserData(authUser.id);
    bundle.profiles = sanitized;
    saveUserData(authUser.id, bundle);
    res.json({ ok: true, count: sanitized.length });
  });
}
