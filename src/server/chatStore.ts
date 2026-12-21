import crypto from 'crypto';
import express, { type Express, type Request, type Response } from 'express';
import fs from 'fs';
import type { IncomingMessage, Server as HttpServer } from 'http';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { notifyAdminSupportTelegram } from './mailAndSupportStore.ts';
import type {
  SiteFeatureId,
  UserFeatureOverrideInput,
  UserFeatureOverridesMap,
} from '../types/access.ts';
import type {
  ChatBootstrapPayload,
  ChatDirectoryUser,
  ChatDmThread,
  ChatFeatureCatalogItem,
  ChatFileMeta,
  ChatGuestSupportThread,
  ChatHistoryEntry,
  ChatMessage,
  ChatModerationState,
  ChatOnlineUser,
  ChatRole,
  ChatRoom,
} from '../types/chat.ts';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;
const MAX_MESSAGE_LEN = 1200;
const MAX_HISTORY_ENTRIES = 5000;
const MAX_MESSAGES_PER_CHANNEL = 600;
const MAX_ADMIN_FILE_BYTES = 10 * 1024 * 1024; // 10 MB max per admin file
const SAFE_FILE_ID_RE = /^cf_[a-f0-9]{24}$/;
const SAFE_GUEST_ID_RE = /^g_[a-f0-9]{16}$/;
const GUEST_SUPPORT_COOKIE_NAME = 'ethlab_guest_sid';
const GUEST_WS_TICKET_TTL_MS = 5 * 60 * 1000;
const MEMBER_WS_TICKET_TTL_MS = 15 * 60 * 1000;

const VALID_GIFT_IDS = new Set([
  'crown_gold',
  'rocket_moon',
  'diamond_bull',
  'whale_splash',
  'trophy_vip',
  'coin_rain',
  'emerald_gem',
  'starburst_pro',
]);

export const DEFAULT_CHAT_ROOMS: ChatRoom[] = [
  {
    id: 'public-general',
    name: 'اتاق عمومی معامله‌گران',
    description: 'گفت‌وگوی عمومی همه اعضای سایت درباره بازار و معاملات (حذف خودکار پس از ۷ روز)',
    access: 'public',
    permanent: false,
  },
  {
    id: 'public-analysis',
    name: 'تحلیل چارت و استراتژی',
    description: 'تبادل نظر درباره استراتژی‌های Pine Script و تحلیل تکنیکال (حذف خودکار پس از ۷ روز)',
    access: 'public',
    permanent: false,
  },
  {
    id: 'vip-signals',
    name: 'اتاق VIP سیگنال و استراتژی',
    description: 'مخصوص کاربران VIP و مدیران — تحلیل‌های ویژه و سیگنال‌های حرفه‌ای (۷ روزه)',
    access: 'vip',
    permanent: false,
  },
  {
    id: 'vip-whales',
    name: 'تالار اختصاصی VIP',
    description: 'گفت‌وگوی تخصصی اعضای VIP و مدیران درباره فرصت‌های فارکس، طلا و کریپتو (۷ روزه)',
    access: 'vip',
    permanent: false,
  },
  {
    id: 'admin-lounge',
    name: 'اتاق اختصاصی مدیران',
    description: 'مخصوص مدیران سایت — دائمی (بدون انقضا) با امکان ارسال و نگهداری فایل روی سرور',
    access: 'admin',
    permanent: true,
  },
];

export interface ChatAccessBridge {
  isChatMenuEnabled: () => boolean;
  isFeatureVip: (featureId: 'chat_room') => boolean;
  canUserUseFeature: (
    email: string | null,
    hasPremium: boolean,
    isAdmin: boolean,
    featureId: SiteFeatureId
  ) => boolean;
  getChatFeatureCatalog: () => ChatFeatureCatalogItem[];
  onChatMenuEnabledChange: (listener: (enabled: boolean) => void) => () => void;
  resolveRequestChatAuth: (
    req: { headers: Record<string, string | string[] | undefined> },
    optionalBearerToken?: string,
    optionalWalletAddress?: string
  ) => Promise<{
    authenticated: boolean;
    email: string;
    displayName: string;
    isAdmin: boolean;
    isOwnerAdmin: boolean;
    hasPremium: boolean;
    role: ChatRole;
  }>;
  listUsersForChat: () => {
    email: string;
    displayName: string;
    role: 'admin' | 'vip' | 'member';
    effectiveTier: 'free' | 'trial' | 'premium';
    manualTier: 'auto' | 'free' | 'premium';
    isOwnerAdmin: boolean;
    featureOverrides: UserFeatureOverridesMap;
  }[];
  adminSetUserTierDirect: (
    email: string,
    tier: 'premium' | 'free' | 'auto',
    durationDays?: number,
    permanent?: boolean
  ) => { ok: true; newRole: 'admin' | 'vip' | 'member' } | { ok: false; error: string };
  adminSetUserFeatureOverridesDirect: (
    email: string,
    overrides: Partial<Record<SiteFeatureId, UserFeatureOverrideInput>>,
    replaceAll?: boolean
  ) => { ok: true; featureOverrides: UserFeatureOverridesMap } | { ok: false; error: string };
  isEmailOrWalletAdmin: (identifier: string) => boolean;
}

interface StoredGuestSupportThread {
  id: string; // support:<guestId>
  guestId: string;
  guestName: string;
  tokenHash: string;
  createdAtMs: number;
  updatedAtMs: number;
  unreadForAdmin: number;
}

interface PersistedChatState {
  version: 1;
  rooms: ChatRoom[];
  messages: ChatMessage[];
  dmThreads: Record<string, { id: string; participants: string[]; isAdminToAdmin: boolean; createdAtMs: number }>;
  guestSupportThreads: Record<string, StoredGuestSupportThread>;
  moderation: Record<string, ChatModerationState>;
  adminFiles: Record<string, ChatFileMeta>;
  history: ChatHistoryEntry[];
}

interface ConnectedChatSocket {
  ws: WebSocket;
  email: string;
  displayName: string;
  role: ChatRole;
  isAdmin: boolean;
  stealth: boolean;
  guestSupportId?: string;
  connectedAtMs: number;
}

function hashGuestToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function parseCookiesHeader(header: string | undefined): Record<string, string> {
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

function isRequestHttpsChat(req: Request): boolean {
  const fwdProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return req.secure || fwdProto === 'https';
}

function setGuestSupportCookie(req: Request, res: Response, rawToken: string): void {
  const maxAgeSec = Math.floor(THIRTY_DAYS_MS / 1000);
  const parts = [
    `${GUEST_SUPPORT_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
  ];
  if (isRequestHttpsChat(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function parseSupportGuestId(channelId: string): string | null {
  if (!channelId.startsWith('support:')) return null;
  const gid = channelId.slice('support:'.length).trim();
  return SAFE_GUEST_ID_RE.test(gid) ? gid : null;
}

function sanitizeGuestName(raw: unknown, fallbackSuffix: string): string {
  const clean = typeof raw === 'string'
    ? raw.replace(/[\r\n\t\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40)
    : '';
  return clean || `کاربر مهمان #${fallbackSuffix}`;
}

function verifyMutationCsrf(req: Request): boolean {
  const xrw = req.headers['x-requested-with'];
  if (typeof xrw === 'string' && xrw.toLowerCase() === 'ethlab') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
  if (typeof origin === 'string' && typeof host === 'string') {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost === host.split(',')[0].trim().toLowerCase()) return true;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Strict server-side link detection for non-admin messages:
 * blocks http/https URLs, www.*, Telegram/Discord/WhatsApp invites,
 * bare domains (.com/.ir/.io/.org/.net/etc.), and obfuscated [dot] links.
 */
export function containsForbiddenLink(rawText: string): boolean {
  // Strip safe internal animated emoji tokens like [[emoji:fire]] before checking links
  const cleaned = rawText.replace(/\[\[emoji:[a-z0-9_]+\]\]/gi, ' ');
  if (/https?:\/\/|ftp:\/\/|www\./i.test(cleaned)) return true;
  if (/(?:t\.me|telegram\.me|telegram\.dog|discord\.gg|discord\.com\/invite|wa\.me|bit\.ly|tinyurl\.com|goo\.gl|youtu\.be|instagram\.com|x\.com|twitter\.com)\b/i.test(cleaned)) {
    return true;
  }
  if (/\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|net|org|io|ir|co|xyz|me|gg|app|dev|ai|tv|info|biz|ru|cn|uk|de|fr|trade|finance|exchange|crypto|pro|shop|online|site|link|top|vip|cc|ly|to|us|ca|eu|in|tr|ae)\b/i.test(cleaned)) {
    return true;
  }
  if (/\b[a-z0-9-]{2,}\s*(?:\[dot\]|\(dot\)|\sdot\s|\[\.\])\s*(?:com|net|org|io|ir|co|xyz|me|gg|app|dev|ai|tv)\b/i.test(cleaned)) {
    return true;
  }
  return false;
}

function makeDmChannelId(emailA: string, emailB: string): string {
  const pair = [emailA.trim().toLowerCase(), emailB.trim().toLowerCase()].sort();
  return `dm:${pair[0]}|${pair[1]}`;
}

function parseDmParticipants(channelId: string): [string, string] | null {
  if (!channelId.startsWith('dm:')) return null;
  const parts = channelId.slice(3).split('|');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return [parts[0].toLowerCase(), parts[1].toLowerCase()];
}

function sanitizeDownloadFilename(name: string): string {
  const base = path.basename(name || 'file.bin')
    .replace(/[\r\n"\\/:*?<>|\x00-\x1f]/g, '_')
    .trim()
    .slice(0, 120);
  return base || 'admin-file.bin';
}

export function registerChatSystem(
  app: Express,
  httpServer: HttpServer,
  cacheDir: string,
  accessBridge: ChatAccessBridge
) {
  const storePath = path.resolve(cacheDir, 'chat-store.json');
  const filesDir = path.resolve(cacheDir, 'chat-files');
  if (!fs.existsSync(filesDir)) {
    fs.mkdirSync(filesDir, { recursive: true });
  }

  const state: PersistedChatState = (() => {
    try {
      if (fs.existsSync(storePath)) {
        const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8')) as Partial<PersistedChatState>;
        const parsedRooms =
          Array.isArray(parsed.rooms) && parsed.rooms.length > 0
            ? parsed.rooms.filter(
                (r): r is ChatRoom =>
                  Boolean(r && typeof r.id === 'string' && typeof r.name === 'string')
              )
            : DEFAULT_CHAT_ROOMS.map((r) => ({ ...r }));
        return {
          version: 1,
          rooms: parsedRooms.length > 0 ? parsedRooms : DEFAULT_CHAT_ROOMS.map((r) => ({ ...r })),
          messages: Array.isArray(parsed.messages) ? parsed.messages : [],
          dmThreads: parsed.dmThreads && typeof parsed.dmThreads === 'object' ? parsed.dmThreads : {},
          guestSupportThreads:
            parsed.guestSupportThreads && typeof parsed.guestSupportThreads === 'object'
              ? parsed.guestSupportThreads
              : {},
          moderation: parsed.moderation && typeof parsed.moderation === 'object' ? parsed.moderation : {},
          adminFiles: parsed.adminFiles && typeof parsed.adminFiles === 'object' ? parsed.adminFiles : {},
          history: Array.isArray(parsed.history) ? parsed.history : [],
        };
      }
    } catch {
      // fallback to fresh state
    }
    return {
      version: 1,
      rooms: DEFAULT_CHAT_ROOMS.map((r) => ({ ...r })),
      messages: [],
      dmThreads: {},
      guestSupportThreads: {},
      moderation: {},
      adminFiles: {},
      history: [],
    };
  })();

  const persistState = () => {
    try {
      const dir = path.dirname(storePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmp = `${storePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state), 'utf8');
      fs.renameSync(tmp, storePath);
    } catch {
      // ignore write errors
    }
  };

  const pushHistory = (entry: Omit<ChatHistoryEntry, 'id'>) => {
    state.history.push({
      id: `ch_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      ...entry,
    });
    if (state.history.length > MAX_HISTORY_ENTRIES) {
      state.history.splice(0, state.history.length - MAX_HISTORY_ENTRIES);
    }
  };

  // Sweep expired 7-day messages (NEVER deletes Admin-to-Admin DMs or Admin Lounge where expiresAtMs === null)
  const pruneExpiredMessages = (): boolean => {
    const now = Date.now();
    const before = state.messages.length;
    state.messages = state.messages.filter((m) => m.expiresAtMs === null || m.expiresAtMs > now);
    if (state.messages.length !== before) {
      persistState();
      return true;
    }
    return false;
  };

  pruneExpiredMessages();
  setInterval(() => {
    pruneExpiredMessages();
  }, 15 * 60 * 1000);

  const getActiveKick = (email: string): ChatModerationState | null => {
    const rec = state.moderation[email.toLowerCase()];
    if (!rec) return null;
    if (rec.permanentKick) return rec;
    if (rec.kickedUntilMs && rec.kickedUntilMs > Date.now()) return rec;
    return null;
  };

  const isUserKicked = (email: string): boolean => Boolean(getActiveKick(email));

  const getRoomById = (roomId: string): ChatRoom | undefined =>
    state.rooms.find((r) => r.id === roomId);

  const getVisibleRoomsForRole = (isAdmin: boolean, role: ChatRole): ChatRoom[] =>
    state.rooms.filter((r) => {
      if (isAdmin) return true;
      if (r.access === 'public') return true;
      if (r.access === 'vip') return role === 'vip';
      return false;
    });

  const getChannelLabel = (channelId: string): string => {
    const room = getRoomById(channelId);
    if (room) return room.name;
    const dmPair = parseDmParticipants(channelId);
    if (dmPair) return `پیام خصوصی (${dmPair[0]} ↔ ${dmPair[1]})`;
    const supportGid = parseSupportGuestId(channelId);
    if (supportGid) {
      const th = state.guestSupportThreads[supportGid];
      return `پشتیبانی مهمان (${th?.guestName || supportGid})`;
    }
    return channelId;
  };

  const canUserReadChannel = (
    user: { authenticated: boolean; email: string; role: ChatRole; isAdmin: boolean },
    channelId: string
  ): boolean => {
    if (!user.authenticated) return false;
    if (!accessBridge.isChatMenuEnabled() && !user.isAdmin) return false;
    if (
      !user.isAdmin &&
      !accessBridge.canUserUseFeature(user.email, user.role === 'vip', user.isAdmin, 'chat_room')
    ) {
      return false;
    }
    if (user.isAdmin) return true; // Admins silently access ALL rooms, DMs & guest support threads
    if (isUserKicked(user.email)) return false;

    const room = getRoomById(channelId);
    if (room) {
      if (room.access === 'public') return true;
      if (room.access === 'vip') return user.role === 'vip';
      return false;
    }

    const dmPair = parseDmParticipants(channelId);
    if (dmPair) {
      const meLower = user.email.toLowerCase();
      if (!dmPair.includes(meLower)) return false;
      const otherEmail = dmPair[0] === meLower ? dmPair[1] : dmPair[0];
      // Any authenticated user (VIP or Free) can read private DMs with an Admin
      return accessBridge.isEmailOrWalletAdmin(otherEmail);
    }
    return false;
  };

  const canUserWriteChannel = (
    user: { authenticated: boolean; email: string; role: ChatRole; isAdmin: boolean },
    channelId: string
  ):
    | {
        ok: true;
        isPermanent: boolean;
        isAdminToAdmin: boolean;
        otherIsAdmin: boolean;
        channelType: 'room' | 'dm' | 'support';
      }
    | { ok: false; error: string; status: number } => {
    if (!user.authenticated) {
      return { ok: false, error: 'برای ارسال پیام ابتدا وارد حساب کاربری خود شوید.', status: 401 };
    }
    if (!accessBridge.isChatMenuEnabled() && !user.isAdmin) {
      return { ok: false, error: 'چت روم توسط مدیر سایت غیرفعال شده است.', status: 503 };
    }
    if (
      !user.isAdmin &&
      !accessBridge.canUserUseFeature(user.email, user.role === 'vip', user.isAdmin, 'chat_room')
    ) {
      return { ok: false, error: 'دسترسی شما به چت روم فعال نیست.', status: 403 };
    }
    if (!user.isAdmin) {
      const kick = getActiveKick(user.email);
      if (kick) {
        const msg = kick.permanentKick
          ? `دسترسی شما به چت به صورت دائمی مسدود شده است. دلیل: ${kick.kickReason || 'تصمیم مدیر'}`
          : `شما تا ${new Date(kick.kickedUntilMs!).toLocaleString('fa-IR')} از چت کیک شده‌اید. دلیل: ${kick.kickReason || 'تصمیم مدیر'}`;
        return { ok: false, error: msg, status: 403 };
      }
    }

    const room = getRoomById(channelId);
    if (room) {
      if (room.access === 'admin' && !user.isAdmin) {
        return { ok: false, error: 'فقط مدیران سایت به اتاق مدیران دسترسی دارند.', status: 403 };
      }
      if (room.access === 'vip' && !user.isAdmin && user.role !== 'vip') {
        return { ok: false, error: 'این اتاق مخصوص کاربران VIP و مدیران است.', status: 403 };
      }
      return {
        ok: true,
        isPermanent: room.permanent,
        isAdminToAdmin: room.access === 'admin',
        otherIsAdmin: room.access === 'admin',
        channelType: 'room',
      };
    }

    const dmPair = parseDmParticipants(channelId);
    if (dmPair) {
      const meLower = user.email.toLowerCase();
      if (!dmPair.includes(meLower)) {
        return { ok: false, error: 'برای ارسال پیام در این گفت‌وگوی خصوصی باید یکی از طرفین باشید.', status: 403 };
      }
      const otherEmail = dmPair[0] === meLower ? dmPair[1] : dmPair[0];
      const otherIsAdmin = accessBridge.isEmailOrWalletAdmin(otherEmail);
      const bothAdmin = user.isAdmin && otherIsAdmin;

      if (!user.isAdmin && !otherIsAdmin) {
        return { ok: false, error: 'کاربران فقط می‌توانند با مدیران سایت پیام خصوصی داشته باشند.', status: 403 };
      }

      // Ensure DM thread metadata exists
      if (!state.dmThreads[channelId]) {
        state.dmThreads[channelId] = {
          id: channelId,
          participants: [...dmPair],
          isAdminToAdmin: bothAdmin,
          createdAtMs: Date.now(),
        };
      } else {
        state.dmThreads[channelId].isAdminToAdmin = bothAdmin;
      }

      return {
        ok: true,
        isPermanent: bothAdmin, // Admin-to-Admin DMs NEVER expire!
        isAdminToAdmin: bothAdmin,
        otherIsAdmin,
        channelType: 'dm',
      };
    }

    const supportGuestId = parseSupportGuestId(channelId);
    if (supportGuestId) {
      if (!user.isAdmin) {
        return { ok: false, error: 'فقط مدیران سایت مجاز به پاسخ در اتاق پشتیبانی مهمان‌ها هستند.', status: 403 };
      }
      if (!state.guestSupportThreads[supportGuestId]) {
        return { ok: false, error: 'گفت‌وگوی پشتیبانی مورد نظر یافت نشد.', status: 404 };
      }
      return {
        ok: true,
        isPermanent: false,
        isAdminToAdmin: false,
        otherIsAdmin: false,
        channelType: 'support',
      };
    }

    return { ok: false, error: 'کانال یا اتاق چت مورد نظر یافت نشد.', status: 404 };
  };

  // ---------------- WebSocket Real-Time Hub ----------------
  const clients = new Set<ConnectedChatSocket>();
  const guestWsTickets = new Map<string, { guestId: string; expiresAtMs: number }>();
  const memberWsTickets = new Map<
    string,
    {
      email: string;
      displayName: string;
      isAdmin: boolean;
      isOwnerAdmin: boolean;
      hasPremium: boolean;
      role: ChatRole;
      expiresAtMs: number;
    }
  >();
  const guestRateBuckets = new Map<string, { count: number; resetAtMs: number }>();
  const wss = new WebSocketServer({ noServer: true });

  const issueMemberWsTicket = (auth: {
    email: string;
    displayName: string;
    isAdmin: boolean;
    isOwnerAdmin: boolean;
    hasPremium: boolean;
    role: ChatRole;
  }): string => {
    const now = Date.now();
    if (memberWsTickets.size > 1500) {
      for (const [k, v] of memberWsTickets.entries()) {
        if (v.expiresAtMs <= now) memberWsTickets.delete(k);
      }
    }
    const ticket = crypto.randomBytes(24).toString('hex');
    memberWsTickets.set(ticket, {
      email: auth.email.toLowerCase(),
      displayName: auth.displayName,
      isAdmin: auth.isAdmin,
      isOwnerAdmin: auth.isOwnerAdmin,
      hasPremium: auth.hasPremium,
      role: auth.role,
      expiresAtMs: now + MEMBER_WS_TICKET_TTL_MS,
    });
    return ticket;
  };

  const checkGuestRateLimit = (bucketKey: string, maxRequests: number, windowMs: number): boolean => {
    const now = Date.now();
    if (guestRateBuckets.size > 2000) {
      for (const [k, v] of guestRateBuckets.entries()) {
        if (v.resetAtMs <= now) guestRateBuckets.delete(k);
      }
    }
    const existing = guestRateBuckets.get(bucketKey);
    if (!existing || existing.resetAtMs <= now) {
      guestRateBuckets.set(bucketKey, { count: 1, resetAtMs: now + windowMs });
      return true;
    }
    if (existing.count >= maxRequests) return false;
    existing.count += 1;
    return true;
  };

  const issueGuestWsTicket = (guestId: string): string => {
    const now = Date.now();
    if (guestWsTickets.size > 1000) {
      for (const [k, v] of guestWsTickets.entries()) {
        if (v.expiresAtMs <= now) guestWsTickets.delete(k);
      }
    }
    const ticket = crypto.randomBytes(24).toString('hex');
    guestWsTickets.set(ticket, { guestId, expiresAtMs: now + GUEST_WS_TICKET_TTL_MS });
    return ticket;
  };

  const resolveGuestThreadFromCookieHeader = (cookieHeader: string | undefined): StoredGuestSupportThread | null => {
    const cookies = parseCookiesHeader(cookieHeader);
    const rawToken = cookies[GUEST_SUPPORT_COOKIE_NAME];
    if (!rawToken || rawToken.length < 32) return null;
    const tokenHash = hashGuestToken(rawToken);
    for (const th of Object.values(state.guestSupportThreads)) {
      if (th && th.tokenHash === tokenHash) {
        return th;
      }
    }
    return null;
  };

  const isGuestSupportOnline = (guestId: string): boolean => {
    for (const c of clients) {
      if (c.ws.readyState === WebSocket.OPEN && c.guestSupportId === guestId) {
        return true;
      }
    }
    return false;
  };

  const buildSupportThreadsList = (): ChatGuestSupportThread[] => {
    pruneExpiredMessages();
    const list: ChatGuestSupportThread[] = [];
    for (const th of Object.values(state.guestSupportThreads)) {
      const msgs = state.messages.filter((m) => m.channelId === th.id);
      const last = msgs[msgs.length - 1];
      list.push({
        id: th.id,
        guestId: th.guestId,
        guestName: th.guestName,
        createdAtMs: th.createdAtMs,
        lastMessageAtMs: last?.createdAtMs || th.updatedAtMs || th.createdAtMs,
        lastMessagePreview: last ? last.text.slice(0, 80) : 'گفت‌وگوی جدید پشتیبانی',
        messageCount: msgs.length,
        unreadForAdmin: th.unreadForAdmin || 0,
        guestOnline: isGuestSupportOnline(th.guestId),
      });
    }
    list.sort((a, b) => b.lastMessageAtMs - a.lastMessageAtMs);
    return list;
  };

  const buildPublicOnlineList = (): ChatOnlineUser[] => {
    const byEmail = new Map<string, ChatOnlineUser>();
    for (const c of clients) {
      if (c.ws.readyState !== WebSocket.OPEN) continue;
      if (c.guestSupportId) continue; // Guests do not appear in public member online list
      // Admins in stealth mode NEVER appear in public online list!
      if (c.isAdmin && c.stealth) continue;
      byEmail.set(c.email, {
        email: c.email,
        displayName: c.displayName,
        role: c.role,
      });
    }
    return Array.from(byEmail.values());
  };

  const broadcastPresence = () => {
    const onlineUsers = buildPublicOnlineList();
    const payload = JSON.stringify({ type: 'chat:presence', onlineUsers });
    for (const c of clients) {
      if (c.ws.readyState === WebSocket.OPEN && !c.guestSupportId) {
        c.ws.send(payload);
      }
    }
  };

  const broadcastMessage = (msg: ChatMessage) => {
    const payload = JSON.stringify({ type: 'chat:message', message: msg });
    const supportGuestId = parseSupportGuestId(msg.channelId);
    if (supportGuestId) {
      // Strictly isolated: only Admins and the exact owning Guest receive this support message
      for (const c of clients) {
        if (c.ws.readyState !== WebSocket.OPEN) continue;
        if (c.isAdmin || c.guestSupportId === supportGuestId) {
          c.ws.send(payload);
        }
      }
      return;
    }

    for (const c of clients) {
      if (c.ws.readyState !== WebSocket.OPEN || c.guestSupportId) continue;
      if (
        canUserReadChannel(
          { authenticated: true, email: c.email, role: c.role, isAdmin: c.isAdmin },
          msg.channelId
        )
      ) {
        c.ws.send(payload);
      }
    }
  };

  const broadcastToAdmins = (event: Record<string, unknown>) => {
    const payload = JSON.stringify(event);
    for (const c of clients) {
      if (c.ws.readyState === WebSocket.OPEN && c.isAdmin) {
        c.ws.send(payload);
      }
    }
  };

  const broadcastSupportThreadsUpdated = () => {
    broadcastToAdmins({
      type: 'chat:support_threads_updated',
      supportThreads: buildSupportThreadsList(),
    });
  };

  const notifyUserSockets = (targetEmail: string, event: Record<string, unknown>) => {
    const norm = targetEmail.toLowerCase();
    const payload = JSON.stringify(event);
    for (const c of clients) {
      if (c.ws.readyState === WebSocket.OPEN && !c.guestSupportId && c.email === norm) {
        c.ws.send(payload);
      }
    }
  };

  const broadcastRoomsUpdated = (deletedRoomId?: string) => {
    for (const c of clients) {
      if (c.ws.readyState !== WebSocket.OPEN || c.guestSupportId) continue;
      c.ws.send(
        JSON.stringify({
          type: 'chat:rooms_updated',
          rooms: getVisibleRoomsForRole(c.isAdmin, c.role),
          deletedRoomId: deletedRoomId || null,
        })
      );
    }
  };

  // Disconnect non-admin member chat sockets immediately if Admin switches Chat Room OFF
  // (Guest support sockets stay connected so users can always contact Admin)
  accessBridge.onChatMenuEnabledChange((enabled) => {
    if (!enabled) {
      const payload = JSON.stringify({
        type: 'chat:disabled',
        error: 'چت روم توسط مدیر سایت غیرفعال شد.',
      });
      for (const c of Array.from(clients)) {
        if (c.guestSupportId) continue;
        if (c.ws.readyState === WebSocket.OPEN) {
          c.ws.send(payload);
          if (!c.isAdmin) {
            c.ws.close(4008, 'Chat disabled');
          }
        }
      }
    }
  });

  httpServer.on('upgrade', (req: IncomingMessage, socket, head) => {
    const rawUrl = req.url || '';
    const pathname = rawUrl.split('?')[0];
    if (pathname !== '/ws/chat') {
      return; // Let other handlers (if any) handle non-chat upgrades
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    let clientRec: ConnectedChatSocket | null = null;
    let alive = true;

    const authTimeout = setTimeout(() => {
      if (!clientRec && ws.readyState === WebSocket.OPEN) {
        ws.close(4001, 'Auth timeout');
      }
    }, 10_000);

    ws.on('pong', () => {
      alive = true;
    });

    ws.on('message', async (raw) => {
      try {
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        if (text.length > 16_384) return;
        const data = JSON.parse(text) as {
          type?: string;
          token?: string;
          wsTicket?: string;
          walletAddress?: string;
          stealth?: boolean;
        };

        if (data.type === 'auth') {
          let auth = await accessBridge.resolveRequestChatAuth(
            { headers: req.headers },
            typeof data.token === 'string' ? data.token : undefined,
            typeof data.walletAddress === 'string' ? data.walletAddress : undefined
          );
          // Fallback to short-lived server-issued WS ticket when cookies are not forwarded on WS upgrade (e.g., cross-site iframe/proxy)
          if (!auth.authenticated && typeof data.wsTicket === 'string' && data.wsTicket.trim()) {
            const ticketRec = memberWsTickets.get(data.wsTicket.trim());
            if (ticketRec && ticketRec.expiresAtMs > Date.now()) {
              const liveAdmin = accessBridge.isEmailOrWalletAdmin(ticketRec.email);
              const liveUser = accessBridge
                .listUsersForChat()
                .find((u) => u.email.toLowerCase() === ticketRec.email);
              const isAdminLive = liveAdmin;
              const hasPremiumLive = isAdminLive || (liveUser ? liveUser.role !== 'member' : ticketRec.hasPremium);
              const roleLive: ChatRole = isAdminLive
                ? 'admin'
                : liveUser
                ? liveUser.role
                : ticketRec.role;
              auth = {
                authenticated: true,
                email: ticketRec.email,
                displayName: liveUser?.displayName || ticketRec.displayName,
                isAdmin: isAdminLive,
                isOwnerAdmin: isAdminLive && ticketRec.isOwnerAdmin,
                hasPremium: hasPremiumLive,
                role: roleLive,
              };
            }
          }
          clearTimeout(authTimeout);
          if (!auth.authenticated) {
            ws.send(JSON.stringify({ type: 'chat:auth_error', error: 'ابتدا وارد حساب کاربری خود شوید.' }));
            ws.close(4003, 'Unauthorized');
            return;
          }
          if (!accessBridge.isChatMenuEnabled() && !auth.isAdmin) {
            ws.send(JSON.stringify({ type: 'chat:disabled', error: 'چت روم توسط مدیر سایت غیرفعال شده است.' }));
            ws.close(4008, 'Chat disabled');
            return;
          }
          if (
            !auth.isAdmin &&
            !accessBridge.canUserUseFeature(auth.email, auth.hasPremium, auth.isAdmin, 'chat_room')
          ) {
            ws.send(JSON.stringify({ type: 'chat:auth_error', error: 'دسترسی شما به چت روم فعال نیست.' }));
            ws.close(4003, 'Chat access denied');
            return;
          }
          if (clientRec) {
            clients.delete(clientRec);
          }
          clientRec = {
            ws,
            email: auth.email.toLowerCase(),
            displayName: auth.displayName,
            role: auth.role,
            isAdmin: auth.isAdmin,
            // Admins default to Stealth Mode so they silently observe without appearing in online list
            stealth: auth.isAdmin ? data.stealth !== false : false,
            connectedAtMs: Date.now(),
          };
          clients.add(clientRec);
          ws.send(
            JSON.stringify({
              type: 'chat:ready',
              role: auth.role,
              stealth: clientRec.stealth,
              onlineUsers: buildPublicOnlineList(),
            })
          );
          broadcastPresence();
        } else if (data.type === 'auth_guest') {
          clearTimeout(authTimeout);
          let thread: StoredGuestSupportThread | null = null;
          if (typeof data.wsTicket === 'string' && data.wsTicket.trim()) {
            const rec = guestWsTickets.get(data.wsTicket.trim());
            if (rec && rec.expiresAtMs > Date.now()) {
              thread = state.guestSupportThreads[rec.guestId] || null;
            }
          }
          if (!thread) {
            thread = resolveGuestThreadFromCookieHeader(req.headers.cookie);
          }
          if (!thread) {
            ws.send(JSON.stringify({ type: 'chat:auth_error', error: 'نشست گفت‌وگوی پشتیبانی یافت نشد.' }));
            ws.close(4003, 'Guest session not found');
            return;
          }
          if (clientRec) {
            clients.delete(clientRec);
          }
          clientRec = {
            ws,
            email: `guest:${thread.guestId}`,
            displayName: thread.guestName,
            role: 'guest',
            isAdmin: false,
            stealth: true,
            guestSupportId: thread.guestId,
            connectedAtMs: Date.now(),
          };
          clients.add(clientRec);
          ws.send(
            JSON.stringify({
              type: 'chat:guest_ready',
              channelId: thread.id,
              guestId: thread.guestId,
              guestName: thread.guestName,
            })
          );
          broadcastSupportThreadsUpdated();
        } else if (data.type === 'set_stealth' && clientRec && clientRec.isAdmin) {
          clientRec.stealth = Boolean(data.stealth);
          ws.send(JSON.stringify({ type: 'chat:stealth_updated', stealth: clientRec.stealth }));
          broadcastPresence();
        } else if (data.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong' }));
        }
      } catch {
        // ignore malformed WS frames
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (clientRec) {
        const wasGuest = Boolean(clientRec.guestSupportId);
        clients.delete(clientRec);
        if (wasGuest) {
          broadcastSupportThreadsUpdated();
        } else {
          broadcastPresence();
        }
      }
    });

    ws.on('error', () => {
      clearTimeout(authTimeout);
      if (clientRec) {
        const wasGuest = Boolean(clientRec.guestSupportId);
        clients.delete(clientRec);
        if (wasGuest) {
          broadcastSupportThreadsUpdated();
        } else {
          broadcastPresence();
        }
      }
    });

    const heartbeat = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) {
        clearInterval(heartbeat);
        return;
      }
      if (!alive) {
        clearInterval(heartbeat);
        ws.terminate();
        return;
      }
      alive = false;
      ws.ping();
    }, 30_000);

    ws.once('close', () => clearInterval(heartbeat));
  });

  // ---------------- Helper DTO Builders ----------------
  const buildDirectory = (forAdmin: boolean): ChatDirectoryUser[] => {
    const users = accessBridge.listUsersForChat();
    return users
      .filter((u) => (forAdmin ? true : u.role === 'admin')) // Regular/VIP users see Admins to DM & send files; Admins see everyone
      .map((u) => {
        const mod = state.moderation[u.email.toLowerCase()];
        const activeKick = getActiveKick(u.email);
        return {
          email: u.email,
          displayName: u.displayName,
          role: u.role,
          effectiveTier: u.effectiveTier,
          manualTier: u.manualTier,
          isOwnerAdmin: u.isOwnerAdmin,
          linkViolations: mod?.linkViolations ?? 0,
          kickedUntilMs: activeKick?.kickedUntilMs ?? null,
          permanentKick: Boolean(activeKick?.permanentKick),
          kickReason: activeKick?.kickReason ?? '',
          featureOverrides: forAdmin ? u.featureOverrides : undefined,
        };
      });
  };

  const buildDmList = (
    meEmail: string,
    isAdmin: boolean
  ): { myDms: ChatDmThread[]; observedDms: ChatDmThread[] } => {
    pruneExpiredMessages();
    const allUsers = accessBridge.listUsersForChat();
    const userByEmail = new Map(allUsers.map((u) => [u.email.toLowerCase(), u]));
    const meLower = meEmail.toLowerCase();

    // Collect all DM IDs from both dmThreads and existing DM messages
    const threadIds = new Set<string>(Object.keys(state.dmThreads));
    for (const m of state.messages) {
      if (m.channelType === 'dm') threadIds.add(m.channelId);
    }

    const myDms: ChatDmThread[] = [];
    const observedDms: ChatDmThread[] = [];

    for (const tid of threadIds) {
      const pair = parseDmParticipants(tid);
      if (!pair) continue;
      const isParticipant = pair.includes(meLower);
      if (!isParticipant && !isAdmin) continue;

      const msgs = state.messages.filter((m) => m.channelId === tid);
      const last = msgs[msgs.length - 1];
      const bothAdmin =
        accessBridge.isEmailOrWalletAdmin(pair[0]) && accessBridge.isEmailOrWalletAdmin(pair[1]);

      const dto: ChatDmThread = {
        id: tid,
        participants: pair.map((em) => {
          const found = userByEmail.get(em);
          return {
            email: em,
            displayName: found?.displayName || em.split('@')[0] || 'کاربر',
            role: found?.role || (accessBridge.isEmailOrWalletAdmin(em) ? 'admin' : 'member'),
          };
        }),
        isAdminToAdmin: bothAdmin,
        lastMessagePreview: last
          ? last.kind === 'file'
            ? `📎 فایل: ${last.file?.originalName || 'فایل'}`
            : last.kind === 'gift'
            ? `🎁 گیفت متحرک`
            : last.text.slice(0, 70)
          : 'شروع گفت‌وگو',
        lastMessageAtMs: last?.createdAtMs || state.dmThreads[tid]?.createdAtMs || 0,
        messageCount: msgs.length,
      };

      if (isParticipant) {
        myDms.push(dto);
      } else if (isAdmin) {
        observedDms.push(dto);
      }
    }

    myDms.sort((a, b) => b.lastMessageAtMs - a.lastMessageAtMs);
    observedDms.sort((a, b) => b.lastMessageAtMs - a.lastMessageAtMs);
    return { myDms, observedDms };
  };

  // ---------------- REST Endpoints ----------------

  // GET /api/chat/bootstrap
  app.get('/api/chat/bootstrap', async (req: Request, res: Response) => {
    pruneExpiredMessages();
    const chatEnabled = accessBridge.isChatMenuEnabled();
    const chatVipOnly = accessBridge.isFeatureVip('chat_room');
    const auth = await accessBridge.resolveRequestChatAuth(req);
    if (!auth.authenticated) {
      res.json({
        chatEnabled,
        chatVipOnly,
        me: {
          authenticated: false,
          email: '',
          displayName: 'مهمان',
          role: 'guest',
          isAdmin: false,
          isOwnerAdmin: false,
          hasPremium: false,
          stealth: false,
          moderation: null,
        },
        rooms: state.rooms.filter((r) => r.access === 'public'),
        dms: [],
        adminObservedDms: [],
        directory: [],
        onlineUsers: [],
        adminFiles: [],
        retentionDays: 7,
      } satisfies ChatBootstrapPayload);
      return;
    }

    if (!chatEnabled && !auth.isAdmin) {
      res.json({
        chatEnabled: false,
        chatVipOnly,
        me: {
          authenticated: true,
          email: auth.email,
          displayName: auth.displayName,
          role: auth.role,
          isAdmin: false,
          isOwnerAdmin: false,
          hasPremium: auth.hasPremium,
          stealth: false,
          moderation: null,
        },
        rooms: [],
        dms: [],
        adminObservedDms: [],
        directory: [],
        onlineUsers: [],
        adminFiles: [],
        retentionDays: 7,
      } satisfies ChatBootstrapPayload);
      return;
    }

    const chatAllowed =
      auth.isAdmin || accessBridge.canUserUseFeature(auth.email, auth.hasPremium, auth.isAdmin, 'chat_room');
    const visibleRooms = chatAllowed ? getVisibleRoomsForRole(auth.isAdmin, auth.role) : [];

    const { myDms, observedDms } = chatAllowed
      ? buildDmList(auth.email, auth.isAdmin)
      : { myDms: [], observedDms: [] };

    const adminFiles = auth.isAdmin
      ? Object.values(state.adminFiles).sort((a, b) => b.uploadedAtMs - a.uploadedAtMs)
      : [];

    const activeMod = state.moderation[auth.email.toLowerCase()] ?? null;

    res.json({
      chatEnabled,
      chatVipOnly,
      chatAllowed,
      me: {
        authenticated: true,
        email: auth.email,
        displayName: auth.displayName,
        role: auth.role,
        isAdmin: auth.isAdmin,
        isOwnerAdmin: auth.isOwnerAdmin,
        hasPremium: auth.hasPremium,
        stealth: auth.isAdmin,
        moderation: activeMod,
      },
      rooms: visibleRooms,
      dms: myDms,
      adminObservedDms: observedDms,
      directory: chatAllowed ? buildDirectory(auth.isAdmin) : [],
      onlineUsers: buildPublicOnlineList(),
      adminFiles,
      supportThreads: auth.isAdmin ? buildSupportThreadsList() : [],
      featureCatalog: auth.isAdmin ? accessBridge.getChatFeatureCatalog() : undefined,
      wsTicket: chatAllowed ? issueMemberWsTicket(auth) : undefined,
      retentionDays: 7,
    } satisfies ChatBootstrapPayload);
  });

  // POST /api/chat/ws-ticket (Issues a fresh short-lived WS auth ticket for authenticated chat users)
  app.post('/api/chat/ws-ticket', async (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const auth = await accessBridge.resolveRequestChatAuth(req);
    if (!auth.authenticated) {
      res.status(401).json({ error: 'ابتدا وارد حساب کاربری خود شوید.' });
      return;
    }
    if (!accessBridge.isChatMenuEnabled() && !auth.isAdmin) {
      res.status(503).json({ error: 'چت روم توسط مدیر سایت غیرفعال شده است.' });
      return;
    }
    if (
      !auth.isAdmin &&
      !accessBridge.canUserUseFeature(auth.email, auth.hasPremium, auth.isAdmin, 'chat_room')
    ) {
      res.status(403).json({ error: 'دسترسی شما به چت روم فعال نیست.' });
      return;
    }
    res.json({ ok: true, wsTicket: issueMemberWsTicket(auth) });
  });

  // GET /api/chat/channels/:channelId/messages
  app.get('/api/chat/channels/:channelId/messages', async (req: Request, res: Response) => {
    pruneExpiredMessages();
    const auth = await accessBridge.resolveRequestChatAuth(req);
    const channelId = decodeURIComponent(String(req.params.channelId || '')).trim();
    if (!auth.authenticated) {
      res.status(401).json({ error: 'برای مشاهده چت ابتدا وارد حساب کاربری شوید.' });
      return;
    }
    if (!auth.isAdmin && isUserKicked(auth.email)) {
      const kick = getActiveKick(auth.email)!;
      res.status(403).json({
        error: kick.permanentKick
          ? 'دسترسی شما به چت به صورت دائمی مسدود شده است.'
          : 'شما موقتاً از چت کیک شده‌اید.',
        moderation: kick,
      });
      return;
    }
    if (!canUserReadChannel(auth, channelId)) {
      res.status(403).json({ error: 'شما مجوز مشاهده این اتاق یا گفت‌وگو را ندارید.' });
      return;
    }

    const supportGid = parseSupportGuestId(channelId);
    if (supportGid && auth.isAdmin && state.guestSupportThreads[supportGid]?.unreadForAdmin) {
      state.guestSupportThreads[supportGid].unreadForAdmin = 0;
      persistState();
      broadcastSupportThreadsUpdated();
    }

    const messages = state.messages
      .filter((m) => m.channelId === channelId)
      .slice(-250);
    res.json({ channelId, messages });
  });

  // POST /api/chat/dm/open
  app.post('/api/chat/dm/open', async (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const auth = await accessBridge.resolveRequestChatAuth(req);
    if (!auth.authenticated) {
      res.status(401).json({ error: 'ابتدا وارد حساب کاربری شوید.' });
      return;
    }
    if (!accessBridge.isChatMenuEnabled() && !auth.isAdmin) {
      res.status(503).json({ error: 'چت روم توسط مدیر سایت غیرفعال شده است.' });
      return;
    }
    if (
      !auth.isAdmin &&
      !accessBridge.canUserUseFeature(auth.email, auth.hasPremium, auth.isAdmin, 'chat_room')
    ) {
      res.status(403).json({ error: 'دسترسی شما به چت روم فعال نیست.' });
      return;
    }
    if (!auth.isAdmin && isUserKicked(auth.email)) {
      res.status(403).json({ error: 'دسترسی شما به چت مسدود شده است.' });
      return;
    }

    const body = req.body as { targetEmail?: unknown };
    const targetEmail = typeof body.targetEmail === 'string' ? body.targetEmail.trim().toLowerCase() : '';
    if (!targetEmail || targetEmail === auth.email.toLowerCase()) {
      res.status(400).json({ error: 'کاربر مقصد نامعتبر است.' });
      return;
    }

    const targetIsAdmin = accessBridge.isEmailOrWalletAdmin(targetEmail);
    if (!auth.isAdmin && !targetIsAdmin) {
      res.status(403).json({ error: 'کاربران فقط می‌توانند به مدیران سایت پیام خصوصی و فایل ارسال کنند.' });
      return;
    }

    const channelId = makeDmChannelId(auth.email, targetEmail);
    const bothAdmin = auth.isAdmin && targetIsAdmin;
    if (!state.dmThreads[channelId]) {
      state.dmThreads[channelId] = {
        id: channelId,
        participants: [auth.email.toLowerCase(), targetEmail].sort(),
        isAdminToAdmin: bothAdmin,
        createdAtMs: Date.now(),
      };
      persistState();
    }

    const { myDms } = buildDmList(auth.email, auth.isAdmin);
    const thread = myDms.find((d) => d.id === channelId) || null;
    res.json({ ok: true, channelId, thread });
  });

  // POST /api/chat/messages (Text, Animated Emojis, or VIP/Admin Animated Gifts)
  app.post('/api/chat/messages', async (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    pruneExpiredMessages();
    const auth = await accessBridge.resolveRequestChatAuth(req);
    const body = req.body as {
      channelId?: unknown;
      kind?: unknown;
      text?: unknown;
      giftId?: unknown;
    };

    const channelId = typeof body.channelId === 'string' ? body.channelId.trim() : '';
    const check = canUserWriteChannel(auth, channelId);
    if (!check.ok) {
      res.status(check.status).json({ error: check.error });
      return;
    }

    const kind = body.kind === 'gift' ? 'gift' : 'text';
    const rawText = typeof body.text === 'string' ? body.text.trim() : '';

    if (kind === 'gift') {
      // Animated gifts strictly restricted to VIP & Admins
      if (!auth.isAdmin && auth.role !== 'vip') {
        res.status(403).json({ error: 'ارسال گیفت‌های متحرک فقط برای کاربران VIP و مدیران فعال است.' });
        return;
      }
      const giftId = typeof body.giftId === 'string' ? body.giftId.trim() : '';
      if (!VALID_GIFT_IDS.has(giftId)) {
        res.status(400).json({ error: 'گیفت انتخاب‌شده معتبر نیست.' });
        return;
      }
      const noteText = rawText.slice(0, 140);
      if (!auth.isAdmin && noteText && containsForbiddenLink(noteText)) {
        // Still apply anti-link check on gift caption!
        const strikeResult = applyLinkStrike(auth.email, auth.displayName, auth.role, channelId);
        res.status(strikeResult.httpStatus).json(strikeResult.payload);
        return;
      }

      const now = Date.now();
      const msg: ChatMessage = {
        id: `m_${now.toString(36)}_${crypto.randomBytes(5).toString('hex')}`,
        channelId,
        channelType: check.channelType,
        senderEmail: auth.email.toLowerCase(),
        senderName: auth.displayName,
        senderRole: auth.role,
        kind: 'gift',
        text: noteText,
        giftId,
        createdAtMs: now,
        expiresAtMs: check.isPermanent ? null : now + SEVEN_DAYS_MS,
      };
      appendMessageAndBroadcast(msg);
      res.status(201).json({ ok: true, message: msg });
      return;
    }

    // Text message validation
    if (!rawText) {
      res.status(400).json({ error: 'متن پیام نمی‌تواند خالی باشد.' });
      return;
    }
    if (rawText.length > MAX_MESSAGE_LEN) {
      res.status(400).json({ error: `حداکثر طول هر پیام ${MAX_MESSAGE_LEN} کاراکتر است.` });
      return;
    }

    // 3-Strike Anti-Link Protection for non-admins
    if (!auth.isAdmin && containsForbiddenLink(rawText)) {
      const strikeResult = applyLinkStrike(auth.email, auth.displayName, auth.role, channelId);
      res.status(strikeResult.httpStatus).json(strikeResult.payload);
      return;
    }

    const now = Date.now();
    const isSupportChannel = check.channelType === 'support';
    const msg: ChatMessage = {
      id: `m_${now.toString(36)}_${crypto.randomBytes(5).toString('hex')}`,
      channelId,
      channelType: check.channelType,
      senderEmail: auth.email.toLowerCase(),
      senderName: auth.displayName,
      senderRole: auth.role,
      kind: 'text',
      text: rawText,
      createdAtMs: now,
      expiresAtMs: check.isPermanent
        ? null
        : now + (isSupportChannel ? THIRTY_DAYS_MS : SEVEN_DAYS_MS),
    };

    if (isSupportChannel) {
      const gid = parseSupportGuestId(channelId);
      if (gid && state.guestSupportThreads[gid]) {
        state.guestSupportThreads[gid].unreadForAdmin = 0;
        state.guestSupportThreads[gid].updatedAtMs = now;
      }
    }

    appendMessageAndBroadcast(msg);
    if (isSupportChannel) {
      broadcastSupportThreadsUpdated();
    }
    res.status(201).json({ ok: true, message: msg });
  });

  const applyLinkStrike = (
    email: string,
    displayName: string,
    role: ChatRole,
    channelId: string
  ): { httpStatus: number; payload: Record<string, unknown> } => {
    const key = email.toLowerCase();
    const now = Date.now();
    const prev = state.moderation[key] ?? {
      email: key,
      displayName,
      linkViolations: 0,
      kickedUntilMs: null,
      permanentKick: false,
      kickReason: '',
      kickedBy: 'سیستم ضدلینک خودکار',
      updatedAtMs: now,
    };

    const nextCount = prev.linkViolations + 1;
    prev.displayName = displayName;
    prev.linkViolations = nextCount;
    prev.updatedAtMs = now;
    prev.kickedBy = 'سیستم ضدلینک خودکار';

    let errorText: string;
    let code: string;
    let httpStatus = 400;

    if (nextCount === 1) {
      code = 'LINK_WARNING';
      errorText =
        'اخطار اول (۱ از ۳): ارسال لینک در چت مجاز نیست (فقط متن). در صورت تکرار، ۱ ساعت کیک خواهید شد.';
      pushHistory({
        eventType: 'link_warning',
        channelId,
        channelLabel: getChannelLabel(channelId),
        actorEmail: key,
        actorName: displayName,
        actorRole: role,
        summary: 'اخطار اول به دلیل تلاش برای ارسال لینک',
        createdAtMs: now,
      });
    } else if (nextCount === 2) {
      code = 'LINK_KICK_1H';
      httpStatus = 403;
      prev.kickedUntilMs = now + ONE_HOUR_MS;
      prev.kickReason = 'ارسال لینک (دفعه دوم — کیک ۱ ساعته)';
      errorText =
        'تخلف دوم (۲ از ۳): به دلیل ارسال مجدد لینک به مدت ۱ ساعت از چت کیک شدید. تکرار سوم باعث کیک دائمی می‌شود.';
      pushHistory({
        eventType: 'kick',
        channelId,
        channelLabel: getChannelLabel(channelId),
        actorEmail: 'system',
        actorName: 'سیستم ضدلینک',
        actorRole: 'admin',
        targetEmail: key,
        summary: `کیک خودکار ۱ ساعته برای ${key} (تخلف دوم لینک)`,
        createdAtMs: now,
      });
    } else {
      code = 'LINK_KICK_PERMANENT';
      httpStatus = 403;
      prev.permanentKick = true;
      prev.kickedUntilMs = null;
      prev.kickReason = 'ارسال مکرر لینک (دفعه سوم — کیک دائمی)';
      errorText =
        'تخلف سوم (۳ از ۳): به دلیل تکرار ارسال لینک، دسترسی شما به چت به صورت دائمی مسدود شد.';
      pushHistory({
        eventType: 'kick',
        channelId,
        channelLabel: getChannelLabel(channelId),
        actorEmail: 'system',
        actorName: 'سیستم ضدلینک',
        actorRole: 'admin',
        targetEmail: key,
        summary: `کیک دائمی خودکار برای ${key} (تخلف سوم لینک)`,
        createdAtMs: now,
      });
    }

    state.moderation[key] = prev;
    persistState();

    if (nextCount >= 2) {
      notifyUserSockets(key, { type: 'chat:kicked', moderation: prev });
    }
    broadcastToAdmins({ type: 'chat:moderation_updated', moderation: prev });

    return {
      httpStatus,
      payload: {
        error: errorText,
        code,
        strike: nextCount,
        moderation: prev,
      },
    };
  };

  const appendMessageAndBroadcast = (msg: ChatMessage) => {
    state.messages.push(msg);

    // Keep channel bounded to avoid unbounded memory/disk growth
    const channelMsgs = state.messages.filter((m) => m.channelId === msg.channelId);
    if (channelMsgs.length > MAX_MESSAGES_PER_CHANNEL) {
      const oldestId = channelMsgs[0].id;
      const idx = state.messages.findIndex((m) => m.id === oldestId);
      if (idx !== -1) state.messages.splice(idx, 1);
    }

    pushHistory({
      eventType: msg.kind === 'file' ? 'file_upload' : 'message',
      channelId: msg.channelId,
      channelLabel: getChannelLabel(msg.channelId),
      actorEmail: msg.senderEmail,
      actorName: msg.senderName,
      actorRole: msg.senderRole,
      summary:
        msg.kind === 'file'
          ? `ارسال فایل: ${msg.file?.originalName || 'فایل'}`
          : msg.kind === 'gift'
          ? `ارسال گیفت متحرک (${msg.giftId})${msg.text ? `: ${msg.text}` : ''}`
          : msg.text.slice(0, 220),
      createdAtMs: msg.createdAtMs,
    });

    persistState();
    broadcastMessage(msg);
  };

  // POST /api/chat/admin-files (Admins -> anyone/any channel; VIP & Free users -> strictly DM with Admin)
  app.post(
    '/api/chat/admin-files',
    express.json({ limit: '16mb' }),
    async (req: Request, res: Response) => {
      if (!verifyMutationCsrf(req)) {
        res.status(403).json({ error: 'درخواست نامعتبر است.' });
        return;
      }
      const auth = await accessBridge.resolveRequestChatAuth(req);
      if (!auth.authenticated) {
        res.status(401).json({ error: 'برای ارسال فایل ابتدا وارد حساب کاربری خود شوید.' });
        return;
      }

      const body = req.body as {
        channelId?: unknown;
        fileName?: unknown;
        mimeType?: unknown;
        dataBase64?: unknown;
        caption?: unknown;
      };

      const channelId = typeof body.channelId === 'string' ? body.channelId.trim() : '';
      const check = canUserWriteChannel(auth, channelId);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }

      // Admins can send files in any writable channel (rooms, DMs with anyone, support threads).
      // Non-admin users (both VIP and Free) can ONLY send files in a private DM with an Admin.
      if (!auth.isAdmin && !(check.channelType === 'dm' && check.otherIsAdmin)) {
        res.status(403).json({
          error: 'ارسال فایل برای کاربران فقط در چت خصوصی با مدیر سایت مجاز است.',
        });
        return;
      }

      const caption = typeof body.caption === 'string' ? body.caption.trim().slice(0, 300) : '';
      if (!auth.isAdmin && caption && containsForbiddenLink(caption)) {
        const strikeResult = applyLinkStrike(auth.email, auth.displayName, auth.role, channelId);
        res.status(strikeResult.httpStatus).json(strikeResult.payload);
        return;
      }

      const rawB64 = typeof body.dataBase64 === 'string' ? body.dataBase64.trim() : '';
      const cleanB64 = rawB64.includes(',') ? rawB64.split(',').pop() || '' : rawB64;
      if (!cleanB64) {
        res.status(400).json({ error: 'محتوای فایل خالی است.' });
        return;
      }

      const fileBuffer = Buffer.from(cleanB64, 'base64');
      if (fileBuffer.length === 0 || fileBuffer.length > MAX_ADMIN_FILE_BYTES) {
        res.status(400).json({ error: 'حجم فایل باید بین ۱ بایت تا حداکثر ۱۰ مگابایت باشد.' });
        return;
      }

      const fileId = `cf_${crypto.randomBytes(12).toString('hex')}`;
      const targetPath = path.resolve(filesDir, fileId);
      if (!targetPath.startsWith(filesDir + path.sep)) {
        res.status(400).json({ error: 'مسیر ذخیره فایل نامعتبر است.' });
        return;
      }

      fs.writeFileSync(targetPath, fileBuffer);

      const now = Date.now();
      const safeName = sanitizeDownloadFilename(
        typeof body.fileName === 'string' ? body.fileName : 'file.bin'
      );
      const mimeType =
        typeof body.mimeType === 'string' && body.mimeType.length <= 120
          ? body.mimeType
          : 'application/octet-stream';

      const fileMeta: ChatFileMeta = {
        fileId,
        originalName: safeName,
        sizeBytes: fileBuffer.length,
        mimeType,
        uploadedBy: auth.email.toLowerCase(),
        uploadedByName: auth.displayName,
        uploadedAtMs: now,
        channelId,
      };
      state.adminFiles[fileId] = fileMeta;

      const msg: ChatMessage = {
        id: `m_${now.toString(36)}_${crypto.randomBytes(5).toString('hex')}`,
        channelId,
        channelType: check.channelType,
        senderEmail: auth.email.toLowerCase(),
        senderName: auth.displayName,
        senderRole: auth.role,
        kind: 'file',
        text: caption || `فایل ارسال شد: ${safeName}`,
        file: fileMeta,
        createdAtMs: now,
        expiresAtMs: check.isPermanent
          ? null
          : check.channelType === 'support'
          ? now + THIRTY_DAYS_MS
          : now + SEVEN_DAYS_MS,
      };

      const supportGid = parseSupportGuestId(channelId);
      if (supportGid && state.guestSupportThreads[supportGid]) {
        state.guestSupportThreads[supportGid].updatedAtMs = now;
        state.guestSupportThreads[supportGid].unreadForAdmin = 0;
      }

      appendMessageAndBroadcast(msg);
      if (supportGid) {
        broadcastSupportThreadsUpdated();
      }
      broadcastToAdmins({ type: 'chat:file_shared', file: fileMeta });
      res.status(201).json({ ok: true, file: fileMeta, message: msg });
    }
  );

  // GET /api/chat/admin-files/:fileId (Authorized participants, uploader, admins, or matching guest support owner)
  app.get('/api/chat/admin-files/:fileId', async (req: Request, res: Response) => {
    const fileId = String(req.params.fileId || '').trim();
    if (!SAFE_FILE_ID_RE.test(fileId)) {
      res.status(400).json({ error: 'شناسه فایل نامعتبر است.' });
      return;
    }
    const meta = state.adminFiles[fileId];
    if (!meta) {
      res.status(404).json({ error: 'فایل مورد نظر یافت نشد.' });
      return;
    }

    const auth = await accessBridge.resolveRequestChatAuth(req);
    let canDownload = false;
    if (auth.authenticated) {
      if (
        auth.isAdmin ||
        meta.uploadedBy === auth.email.toLowerCase() ||
        canUserReadChannel(auth, meta.channelId)
      ) {
        canDownload = true;
      }
    }
    if (!canDownload && parseSupportGuestId(meta.channelId)) {
      const guestThread = resolveGuestThreadFromCookieHeader(req.headers.cookie);
      if (guestThread && guestThread.id === meta.channelId) {
        canDownload = true;
      }
    }
    if (!canDownload) {
      res.status(403).json({ error: 'شما مجوز دانلود این فایل را ندارید.' });
      return;
    }

    const resolved = path.resolve(filesDir, fileId);
    if (!resolved.startsWith(filesDir + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'فایل روی سرور موجود نیست.' });
      return;
    }
    const safeName = sanitizeDownloadFilename(meta.originalName);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeName.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
    );
    res.sendFile(resolved);
  });

  // DELETE /api/chat/messages/:messageId (Admin removes any message)
  app.delete('/api/chat/messages/:messageId', async (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const auth = await accessBridge.resolveRequestChatAuth(req);
    if (!auth.authenticated || !auth.isAdmin) {
      res.status(403).json({ error: 'فقط مدیران سایت مجاز به حذف پیام‌ها هستند.' });
      return;
    }
    const messageId = String(req.params.messageId || '').trim();
    const idx = state.messages.findIndex((m) => m.id === messageId);
    if (idx === -1) {
      res.status(404).json({ error: 'پیام یافت نشد.' });
      return;
    }
    const [removed] = state.messages.splice(idx, 1);
    pushHistory({
      eventType: 'message_deleted',
      channelId: removed.channelId,
      channelLabel: getChannelLabel(removed.channelId),
      actorEmail: auth.email.toLowerCase(),
      actorName: auth.displayName,
      actorRole: 'admin',
      targetEmail: removed.senderEmail,
      summary: `حذف پیام از ${removed.senderEmail}: ${removed.text.slice(0, 120)}`,
      createdAtMs: Date.now(),
    });
    persistState();

    const payload = JSON.stringify({
      type: 'chat:message_deleted',
      messageId: removed.id,
      channelId: removed.channelId,
    });
    const supportGuestId = parseSupportGuestId(removed.channelId);
    for (const c of clients) {
      if (c.ws.readyState !== WebSocket.OPEN) continue;
      if (supportGuestId) {
        if (c.isAdmin || c.guestSupportId === supportGuestId) c.ws.send(payload);
      } else if (
        !c.guestSupportId &&
        canUserReadChannel(
          { authenticated: true, email: c.email, role: c.role, isAdmin: c.isAdmin },
          removed.channelId
        )
      ) {
        c.ws.send(payload);
      }
    }
    res.json({ ok: true });
  });

  // POST /api/chat/admin/kick (Admin timed or permanent kick)
  app.post('/api/chat/admin/kick', async (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const auth = await accessBridge.resolveRequestChatAuth(req);
    if (!auth.authenticated || !auth.isAdmin) {
      res.status(403).json({ error: 'فقط مدیران سایت مجاز به کیک کاربران هستند.' });
      return;
    }

    const body = req.body as {
      email?: unknown;
      durationMinutes?: unknown;
      permanent?: unknown;
      reason?: unknown;
    };
    const targetEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!targetEmail) {
      res.status(400).json({ error: 'ایمیل کاربر نامعتبر است.' });
      return;
    }
    if (accessBridge.isEmailOrWalletAdmin(targetEmail)) {
      res.status(400).json({ error: 'مدیران سایت قابل کیک شدن نیستند.' });
      return;
    }

    const now = Date.now();
    const permanent = body.permanent === true;
    const durationMinutes = Math.max(1, Math.min(525_600, Math.round(Number(body.durationMinutes) || 60)));
    const reason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 160)
        : permanent
        ? 'کیک دائمی توسط مدیر'
        : `کیک زمان‌دار (${durationMinutes} دقیقه) توسط مدیر`;

    const prev = state.moderation[targetEmail];
    const mod: ChatModerationState = {
      email: targetEmail,
      displayName: prev?.displayName || targetEmail.split('@')[0] || 'کاربر',
      linkViolations: prev?.linkViolations ?? 0,
      kickedUntilMs: permanent ? null : now + durationMinutes * 60 * 1000,
      permanentKick: permanent,
      kickReason: reason,
      kickedBy: auth.email.toLowerCase(),
      updatedAtMs: now,
    };
    state.moderation[targetEmail] = mod;

    pushHistory({
      eventType: 'kick',
      channelId: 'moderation',
      channelLabel: 'مدیریت چت',
      actorEmail: auth.email.toLowerCase(),
      actorName: auth.displayName,
      actorRole: 'admin',
      targetEmail,
      summary: permanent
        ? `کیک دائمی ${targetEmail} — ${reason}`
        : `کیک ${durationMinutes} دقیقه‌ای ${targetEmail} — ${reason}`,
      createdAtMs: now,
    });
    persistState();

    notifyUserSockets(targetEmail, { type: 'chat:kicked', moderation: mod });
    broadcastToAdmins({ type: 'chat:moderation_updated', moderation: mod });
    res.json({ ok: true, moderation: mod, directory: buildDirectory(true) });
  });

  // POST /api/chat/admin/unkick
  app.post('/api/chat/admin/unkick', async (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const auth = await accessBridge.resolveRequestChatAuth(req);
    if (!auth.authenticated || !auth.isAdmin) {
      res.status(403).json({ error: 'فقط مدیران سایت مجاز به رفع کیک هستند.' });
      return;
    }
    const body = req.body as { email?: unknown; resetStrikes?: unknown };
    const targetEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!targetEmail) {
      res.status(400).json({ error: 'ایمیل کاربر نامعتبر است.' });
      return;
    }

    const now = Date.now();
    const prev = state.moderation[targetEmail];
    const mod: ChatModerationState = {
      email: targetEmail,
      displayName: prev?.displayName || targetEmail.split('@')[0] || 'کاربر',
      linkViolations: body.resetStrikes !== false ? 0 : prev?.linkViolations ?? 0,
      kickedUntilMs: null,
      permanentKick: false,
      kickReason: '',
      kickedBy: auth.email.toLowerCase(),
      updatedAtMs: now,
    };
    state.moderation[targetEmail] = mod;

    pushHistory({
      eventType: 'unkick',
      channelId: 'moderation',
      channelLabel: 'مدیریت چت',
      actorEmail: auth.email.toLowerCase(),
      actorName: auth.displayName,
      actorRole: 'admin',
      targetEmail,
      summary: `رفع کیک و بازگشایی دسترسی چت برای ${targetEmail}`,
      createdAtMs: now,
    });
    persistState();

    notifyUserSockets(targetEmail, { type: 'chat:unkicked', moderation: mod });
    broadcastToAdmins({ type: 'chat:moderation_updated', moderation: mod });
    res.json({ ok: true, moderation: mod, directory: buildDirectory(true) });
  });

  // POST /api/chat/admin/user-tier (Admin edits user's VIP/Free/Auto level right inside Chat Room)
  app.post('/api/chat/admin/user-tier', async (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const auth = await accessBridge.resolveRequestChatAuth(req);
    if (!auth.authenticated || !auth.isAdmin) {
      res.status(403).json({ error: 'فقط مدیران سایت مجاز به ویرایش سطح دسترسی کاربران هستند.' });
      return;
    }

    const body = req.body as {
      email?: unknown;
      tier?: unknown;
      durationDays?: unknown;
      permanent?: unknown;
    };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const tier =
      body.tier === 'premium' || body.tier === 'free' || body.tier === 'auto' ? body.tier : null;
    if (!email || !tier) {
      res.status(400).json({ error: 'پارامترهای تغییر سطح دسترسی نامعتبر است.' });
      return;
    }

    const result = accessBridge.adminSetUserTierDirect(
      email,
      tier,
      typeof body.durationDays === 'number' ? body.durationDays : 30,
      body.permanent === true
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }

    // Update live WebSocket sockets for that user immediately
    for (const c of clients) {
      if (c.email === email) {
        c.role = result.newRole;
      }
    }

    pushHistory({
      eventType: 'tier_change',
      channelId: 'moderation',
      channelLabel: 'سطح دسترسی',
      actorEmail: auth.email.toLowerCase(),
      actorName: auth.displayName,
      actorRole: 'admin',
      targetEmail: email,
      summary: `تغییر سطح دسترسی ${email} به ${tier === 'premium' ? 'VIP' : tier === 'free' ? 'عضو عادی (رایگان)' : 'خودکار'}`,
      createdAtMs: Date.now(),
    });
    persistState();

    notifyUserSockets(email, { type: 'chat:role_updated', role: result.newRole });
    broadcastPresence();
    res.json({ ok: true, newRole: result.newRole, directory: buildDirectory(true) });
  });

  // POST /api/chat/admin/user-features (Admin opens/closes individual site features per user right inside Chat)
  app.post('/api/chat/admin/user-features', async (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const auth = await accessBridge.resolveRequestChatAuth(req);
    if (!auth.authenticated || !auth.isAdmin) {
      res.status(403).json({ error: 'فقط مدیران سایت مجاز به ویرایش امکانات کاربران هستند.' });
      return;
    }

    const body = req.body as {
      email?: unknown;
      overrides?: unknown;
      replaceAll?: unknown;
    };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!email) {
      res.status(400).json({ error: 'ایمیل کاربر نامعتبر است.' });
      return;
    }
    const rawOverrides =
      body.overrides && typeof body.overrides === 'object'
        ? (body.overrides as Partial<Record<SiteFeatureId, UserFeatureOverrideInput>>)
        : {};
    const replaceAll = body.replaceAll === true;

    const result = accessBridge.adminSetUserFeatureOverridesDirect(email, rawOverrides, replaceAll);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }

    const overrideKeys = Object.entries(result.featureOverrides);
    const allowCount = overrideKeys.filter(([, v]) => v === 'allow').length;
    const denyCount = overrideKeys.filter(([, v]) => v === 'deny').length;
    pushHistory({
      eventType: 'feature_override',
      channelId: 'moderation',
      channelLabel: 'امکانات اختصاصی کاربر',
      actorEmail: auth.email.toLowerCase(),
      actorName: auth.displayName,
      actorRole: 'admin',
      targetEmail: email,
      summary:
        overrideKeys.length === 0
          ? `بازگشت امکانات اختصاصی ${email} به حالت پیش‌فرض سایت`
          : `ویرایش امکانات ${email} (${allowCount} باز اختصاصی، ${denyCount} بسته اختصاصی)`,
      createdAtMs: Date.now(),
    });
    persistState();

    notifyUserSockets(email, {
      type: 'chat:features_updated',
      featureOverrides: result.featureOverrides,
    });
    res.json({
      ok: true,
      email,
      featureOverrides: result.featureOverrides,
      directory: buildDirectory(true),
    });
  });

  // GET /api/chat/admin/history (Admin full searchable chat & moderation history)
  app.get('/api/chat/admin/history', async (req: Request, res: Response) => {
    const auth = await accessBridge.resolveRequestChatAuth(req);
    if (!auth.authenticated || !auth.isAdmin) {
      res.status(403).json({ error: 'مشاهده تاریخچه کامل چت فقط برای مدیران سایت مجاز است.' });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const typeFilter = typeof req.query.type === 'string' ? req.query.type.trim() : 'all';

    let items = [...state.history].reverse();
    if (typeFilter && typeFilter !== 'all') {
      items = items.filter((h) => h.eventType === typeFilter);
    }
    if (q) {
      items = items.filter(
        (h) =>
          h.actorEmail.toLowerCase().includes(q) ||
          h.actorName.toLowerCase().includes(q) ||
          (h.targetEmail && h.targetEmail.toLowerCase().includes(q)) ||
          h.channelLabel.toLowerCase().includes(q) ||
          h.summary.toLowerCase().includes(q)
      );
    }
    res.json({ total: items.length, history: items.slice(0, 400) });
  });

  // POST /api/chat/admin/rooms (Admin creates a new chat room dynamically)
  app.post('/api/chat/admin/rooms', async (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const auth = await accessBridge.resolveRequestChatAuth(req);
    if (!auth.authenticated || !auth.isAdmin) {
      res.status(403).json({ error: 'فقط مدیران سایت مجاز به ساخت اتاق چت هستند.' });
      return;
    }

    const body = req.body as {
      name?: unknown;
      description?: unknown;
      access?: unknown;
      permanent?: unknown;
    };
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : '';
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 200) : '';
    const access =
      body.access === 'public' || body.access === 'vip' || body.access === 'admin'
        ? body.access
        : null;

    if (name.length < 2) {
      res.status(400).json({ error: 'نام اتاق باید حداقل ۲ کاراکتر باشد.' });
      return;
    }
    if (!access) {
      res.status(400).json({ error: 'سطح دسترسی اتاق نامعتبر است.' });
      return;
    }
    if (state.rooms.length >= 40) {
      res.status(400).json({ error: 'حداکثر ۴۰ اتاق همزمان قابل ساخت است.' });
      return;
    }

    const permanent = access === 'admin' ? body.permanent !== false : body.permanent === true;
    const newRoom: ChatRoom = {
      id: `room_${crypto.randomBytes(6).toString('hex')}`,
      name,
      description:
        description ||
        (access === 'admin'
          ? 'اتاق اختصاصی مدیران سایت'
          : access === 'vip'
          ? 'اتاق ویژه کاربران VIP و مدیران'
          : 'اتاق عمومی اعضای سایت'),
      access,
      permanent,
    };

    state.rooms.push(newRoom);
    pushHistory({
      eventType: 'room_created',
      channelId: newRoom.id,
      channelLabel: newRoom.name,
      actorEmail: auth.email.toLowerCase(),
      actorName: auth.displayName,
      actorRole: 'admin',
      summary: `ساخت اتاق جدید «${newRoom.name}» (${access === 'admin' ? 'مدیران' : access === 'vip' ? 'VIP' : 'عمومی'}${permanent ? ' · دائمی' : ' · ۷ روزه'})`,
      createdAtMs: Date.now(),
    });
    persistState();
    broadcastRoomsUpdated();
    res.status(201).json({ ok: true, room: newRoom, rooms: state.rooms });
  });

  // DELETE /api/chat/admin/rooms/:roomId (Admin deletes a chat room)
  app.delete('/api/chat/admin/rooms/:roomId', async (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const auth = await accessBridge.resolveRequestChatAuth(req);
    if (!auth.authenticated || !auth.isAdmin) {
      res.status(403).json({ error: 'فقط مدیران سایت مجاز به حذف اتاق چت هستند.' });
      return;
    }

    const roomId = decodeURIComponent(String(req.params.roomId || '')).trim();
    const idx = state.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      res.status(404).json({ error: 'اتاق مورد نظر یافت نشد.' });
      return;
    }
    if (state.rooms.length <= 1) {
      res.status(400).json({ error: 'حداقل یک اتاق چت باید باقی بماند.' });
      return;
    }

    const [removed] = state.rooms.splice(idx, 1);
    state.messages = state.messages.filter((m) => m.channelId !== removed.id);

    pushHistory({
      eventType: 'room_deleted',
      channelId: removed.id,
      channelLabel: removed.name,
      actorEmail: auth.email.toLowerCase(),
      actorName: auth.displayName,
      actorRole: 'admin',
      summary: `حذف اتاق «${removed.name}» و پیام‌های آن`,
      createdAtMs: Date.now(),
    });
    persistState();
    broadcastRoomsUpdated(removed.id);
    res.json({ ok: true, deletedRoomId: removed.id, rooms: state.rooms });
  });

  // ---------------- Guest Support Chat (No-Login Live Messaging with Admins + Telegram Bot Alert) ----------------

  const ensureOrCreateGuestSupportThread = (
    req: Request,
    res: Response,
    requestedName?: unknown
  ): StoredGuestSupportThread => {
    const existing = resolveGuestThreadFromCookieHeader(req.headers.cookie);
    const now = Date.now();
    if (existing) {
      if (typeof requestedName === 'string' && requestedName.trim()) {
        const nextName = sanitizeGuestName(requestedName, existing.guestId.slice(-4));
        if (nextName !== existing.guestName) {
          existing.guestName = nextName;
          existing.updatedAtMs = now;
          persistState();
          broadcastSupportThreadsUpdated();
        }
      }
      return existing;
    }

    // Bound total stored guest threads to 300 (evict oldest if exceeded)
    const keys = Object.keys(state.guestSupportThreads);
    if (keys.length >= 300) {
      const oldest = Object.values(state.guestSupportThreads).sort((a, b) => a.updatedAtMs - b.updatedAtMs)[0];
      if (oldest) {
        delete state.guestSupportThreads[oldest.guestId];
        state.messages = state.messages.filter((m) => m.channelId !== oldest.id);
      }
    }

    const guestId = `g_${crypto.randomBytes(8).toString('hex')}`;
    const rawToken = crypto.randomBytes(32).toString('hex');
    const thread: StoredGuestSupportThread = {
      id: `support:${guestId}`,
      guestId,
      guestName: sanitizeGuestName(requestedName, guestId.slice(-4)),
      tokenHash: hashGuestToken(rawToken),
      createdAtMs: now,
      updatedAtMs: now,
      unreadForAdmin: 0,
    };
    state.guestSupportThreads[guestId] = thread;
    persistState();
    setGuestSupportCookie(req, res, rawToken);
    return thread;
  };

  // POST /api/chat/support/session (Initialize or resume isolated guest support thread without login)
  app.post('/api/chat/support/session', (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkGuestRateLimit(`gsess:${clientIp}`, 30, 10 * 60 * 1000)) {
      res.status(429).json({ error: 'تعداد درخواست‌ها زیاد است. لطفاً چند دقیقه دیگر تلاش کنید.' });
      return;
    }
    pruneExpiredMessages();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { guestName?: unknown };
    const thread = ensureOrCreateGuestSupportThread(req, res, body.guestName);
    const wsTicket = issueGuestWsTicket(thread.guestId);
    const messages = state.messages.filter((m) => m.channelId === thread.id).slice(-200);
    res.json({
      ok: true,
      channelId: thread.id,
      guestId: thread.guestId,
      guestName: thread.guestName,
      wsTicket,
      messages,
    });
  });

  // GET /api/chat/support/messages (Returns messages strictly for caller's own guest cookie)
  app.get('/api/chat/support/messages', (req: Request, res: Response) => {
    pruneExpiredMessages();
    const thread = resolveGuestThreadFromCookieHeader(req.headers.cookie);
    if (!thread) {
      res.json({
        ok: true,
        hasSession: false,
        channelId: null,
        guestId: null,
        guestName: '',
        messages: [],
      });
      return;
    }
    const messages = state.messages.filter((m) => m.channelId === thread.id).slice(-200);
    res.json({
      ok: true,
      hasSession: true,
      channelId: thread.id,
      guestId: thread.guestId,
      guestName: thread.guestName,
      messages,
    });
  });

  // POST /api/chat/support/messages (Guest sends real-time message to Admins + fires dedicated Support Telegram Bot)
  app.post('/api/chat/support/messages', (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkGuestRateLimit(`gmsg:${clientIp}`, 25, 2 * 60 * 1000)) {
      res.status(429).json({ error: 'تعداد پیام‌های ارسالی زیاد است. لطفاً کمی صبر کنید.' });
      return;
    }
    pruneExpiredMessages();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      text?: unknown;
      guestName?: unknown;
    };
    const rawText = typeof body.text === 'string' ? body.text.trim() : '';
    if (!rawText) {
      res.status(400).json({ error: 'متن پیام نمی‌تواند خالی باشد.' });
      return;
    }
    if (rawText.length > MAX_MESSAGE_LEN) {
      res.status(400).json({ error: `حداکثر طول هر پیام ${MAX_MESSAGE_LEN} کاراکتر است.` });
      return;
    }

    const thread = ensureOrCreateGuestSupportThread(req, res, body.guestName);
    const now = Date.now();
    thread.unreadForAdmin = (thread.unreadForAdmin || 0) + 1;
    thread.updatedAtMs = now;

    const msg: ChatMessage = {
      id: `m_${now.toString(36)}_${crypto.randomBytes(5).toString('hex')}`,
      channelId: thread.id,
      channelType: 'support',
      senderEmail: `guest:${thread.guestId}`,
      senderName: thread.guestName,
      senderRole: 'guest',
      kind: 'text',
      text: rawText,
      createdAtMs: now,
      expiresAtMs: now + THIRTY_DAYS_MS,
    };

    appendMessageAndBroadcast(msg);
    broadcastSupportThreadsUpdated();

    // Notify Admin via dedicated Support Telegram Bot (non-blocking)
    void notifyAdminSupportTelegram(cacheDir, {
      guestName: thread.guestName,
      guestId: thread.guestId,
      text: rawText,
      createdAtMs: now,
    });

    res.status(201).json({
      ok: true,
      channelId: thread.id,
      guestId: thread.guestId,
      guestName: thread.guestName,
      message: msg,
    });
  });

  // POST /api/chat/support/files (Guest uploads a file directly to Admins in their isolated support thread)
  app.post(
    '/api/chat/support/files',
    express.json({ limit: '16mb' }),
    (req: Request, res: Response) => {
      if (!verifyMutationCsrf(req)) {
        res.status(403).json({ error: 'درخواست نامعتبر است.' });
        return;
      }
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      if (!checkGuestRateLimit(`gfile:${clientIp}`, 10, 10 * 60 * 1000)) {
        res.status(429).json({ error: 'تعداد فایل‌های ارسالی زیاد است. لطفاً کمی صبر کنید.' });
        return;
      }
      pruneExpiredMessages();

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
        fileName?: unknown;
        mimeType?: unknown;
        dataBase64?: unknown;
        caption?: unknown;
        guestName?: unknown;
      };

      const rawB64 = typeof body.dataBase64 === 'string' ? body.dataBase64.trim() : '';
      const cleanB64 = rawB64.includes(',') ? rawB64.split(',').pop() || '' : rawB64;
      if (!cleanB64) {
        res.status(400).json({ error: 'محتوای فایل خالی است.' });
        return;
      }

      const fileBuffer = Buffer.from(cleanB64, 'base64');
      if (fileBuffer.length === 0 || fileBuffer.length > MAX_ADMIN_FILE_BYTES) {
        res.status(400).json({ error: 'حجم فایل باید بین ۱ بایت تا حداکثر ۱۰ مگابایت باشد.' });
        return;
      }

      const thread = ensureOrCreateGuestSupportThread(req, res, body.guestName);
      const fileId = `cf_${crypto.randomBytes(12).toString('hex')}`;
      const targetPath = path.resolve(filesDir, fileId);
      if (!targetPath.startsWith(filesDir + path.sep)) {
        res.status(400).json({ error: 'مسیر ذخیره فایل نامعتبر است.' });
        return;
      }
      fs.writeFileSync(targetPath, fileBuffer);

      const now = Date.now();
      const safeName = sanitizeDownloadFilename(
        typeof body.fileName === 'string' ? body.fileName : 'file.bin'
      );
      const mimeType =
        typeof body.mimeType === 'string' && body.mimeType.length <= 120
          ? body.mimeType
          : 'application/octet-stream';
      const caption = typeof body.caption === 'string' ? body.caption.trim().slice(0, 300) : '';

      const fileMeta: ChatFileMeta = {
        fileId,
        originalName: safeName,
        sizeBytes: fileBuffer.length,
        mimeType,
        uploadedBy: `guest:${thread.guestId}`,
        uploadedByName: thread.guestName,
        uploadedAtMs: now,
        channelId: thread.id,
      };
      state.adminFiles[fileId] = fileMeta;

      thread.unreadForAdmin = (thread.unreadForAdmin || 0) + 1;
      thread.updatedAtMs = now;

      const msg: ChatMessage = {
        id: `m_${now.toString(36)}_${crypto.randomBytes(5).toString('hex')}`,
        channelId: thread.id,
        channelType: 'support',
        senderEmail: `guest:${thread.guestId}`,
        senderName: thread.guestName,
        senderRole: 'guest',
        kind: 'file',
        text: caption || `فایل ارسال شد: ${safeName}`,
        file: fileMeta,
        createdAtMs: now,
        expiresAtMs: now + THIRTY_DAYS_MS,
      };

      appendMessageAndBroadcast(msg);
      broadcastSupportThreadsUpdated();
      broadcastToAdmins({ type: 'chat:file_shared', file: fileMeta });

      void notifyAdminSupportTelegram(cacheDir, {
        guestName: thread.guestName,
        guestId: thread.guestId,
        text: `📎 فایل ارسال شد: ${safeName}${caption ? ` — ${caption}` : ''}`,
        createdAtMs: now,
      });

      res.status(201).json({
        ok: true,
        channelId: thread.id,
        guestId: thread.guestId,
        guestName: thread.guestName,
        file: fileMeta,
        message: msg,
      });
    }
  );

  // POST /api/chat/admin/support/:guestId/read (Admin marks guest support thread as read)
  app.post('/api/chat/admin/support/:guestId/read', async (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const auth = await accessBridge.resolveRequestChatAuth(req);
    if (!auth.authenticated || !auth.isAdmin) {
      res.status(403).json({ error: 'فقط مدیران سایت به این بخش دسترسی دارند.' });
      return;
    }
    const guestId = String(req.params.guestId || '').trim();
    if (!SAFE_GUEST_ID_RE.test(guestId) || !state.guestSupportThreads[guestId]) {
      res.status(404).json({ error: 'گفت‌وگوی پشتیبانی یافت نشد.' });
      return;
    }
    state.guestSupportThreads[guestId].unreadForAdmin = 0;
    persistState();
    broadcastSupportThreadsUpdated();
    res.json({ ok: true, supportThreads: buildSupportThreadsList() });
  });

  // DELETE /api/chat/admin/support/:guestId (Admin deletes a guest support thread)
  app.delete('/api/chat/admin/support/:guestId', async (req: Request, res: Response) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است.' });
      return;
    }
    const auth = await accessBridge.resolveRequestChatAuth(req);
    if (!auth.authenticated || !auth.isAdmin) {
      res.status(403).json({ error: 'فقط مدیران سایت مجاز به حذف گفت‌وگوی پشتیبانی هستند.' });
      return;
    }
    const guestId = String(req.params.guestId || '').trim();
    const thread = SAFE_GUEST_ID_RE.test(guestId) ? state.guestSupportThreads[guestId] : undefined;
    if (!thread) {
      res.status(404).json({ error: 'گفت‌وگوی پشتیبانی یافت نشد.' });
      return;
    }
    delete state.guestSupportThreads[guestId];
    state.messages = state.messages.filter((m) => m.channelId !== thread.id);
    persistState();

    // Notify connected guest socket if online
    const closedPayload = JSON.stringify({ type: 'chat:support_closed' });
    for (const c of clients) {
      if (c.ws.readyState === WebSocket.OPEN && c.guestSupportId === guestId) {
        c.ws.send(closedPayload);
      }
    }
    broadcastSupportThreadsUpdated();
    res.json({ ok: true, supportThreads: buildSupportThreadsList() });
  });
}
