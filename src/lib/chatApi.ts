import { auth } from './firebase';
import type {
  SiteFeatureId,
  UserFeatureOverrideInput,
  UserFeatureOverridesMap,
} from '../types/access';
import type {
  ChatBootstrapPayload,
  ChatDirectoryUser,
  ChatDmThread,
  ChatFileMeta,
  ChatGuestSupportThread,
  ChatHistoryEntry,
  ChatMessage,
  ChatModerationState,
  ChatOnlineUser,
  ChatRole,
  ChatRoom,
  ChatRoomAccess,
} from '../types/chat';

export interface AnimatedEmojiDef {
  id: string;
  symbol: string;
  label: string;
  animClass: string;
}

export const ANIMATED_EMOJIS: AnimatedEmojiDef[] = [
  { id: 'fire', symbol: '🔥', label: 'آتش', animClass: 'chat-emoji-pulse' },
  { id: 'rocket', symbol: '🚀', label: 'موشک', animClass: 'chat-emoji-rocket' },
  { id: 'diamond', symbol: '💎', label: 'الماس', animClass: 'chat-emoji-float' },
  { id: 'crown', symbol: '👑', label: 'تاج', animClass: 'chat-emoji-wiggle' },
  { id: 'bull', symbol: '📈', label: 'صعودی', animClass: 'chat-emoji-bounce' },
  { id: 'bear', symbol: '📉', label: 'نزولی', animClass: 'chat-emoji-wiggle' },
  { id: 'bolt', symbol: '⚡', label: 'رعدوبرق', animClass: 'chat-emoji-pulse' },
  { id: 'target', symbol: '🎯', label: 'هدف', animClass: 'chat-emoji-bounce' },
  { id: 'money', symbol: '💰', label: 'سود', animClass: 'chat-emoji-bounce' },
  { id: 'party', symbol: '🎉', label: 'جشن', animClass: 'chat-emoji-wiggle' },
  { id: 'mindblown', symbol: '🤯', label: 'شگفت‌زده', animClass: 'chat-emoji-pulse' },
  { id: 'sparkle', symbol: '✨', label: 'درخشش', animClass: 'chat-emoji-spin' },
];

export const ANIMATED_EMOJI_MAP = new Map(ANIMATED_EMOJIS.map((e) => [e.id, e]));

export interface AnimatedGiftDef {
  id: string;
  title: string;
  subtitle: string;
  symbol: string;
  accentSymbol: string;
  gradientClass: string;
  borderClass: string;
  badgeText: string;
}

export const ANIMATED_GIFTS: AnimatedGiftDef[] = [
  {
    id: 'crown_gold',
    title: 'تاج طلایی VIP',
    subtitle: 'نشانه احترام ویژه به تحلیل‌گر',
    symbol: '👑',
    accentSymbol: '✨',
    gradientClass: 'from-amber-500/20 via-yellow-400/20 to-amber-600/20',
    borderClass: 'border-amber-400/50',
    badgeText: 'VIP GOLD',
  },
  {
    id: 'rocket_moon',
    title: 'موشک ماه',
    subtitle: 'پامپ و هدف قیمتی بالا',
    symbol: '🚀',
    accentSymbol: '🌙',
    gradientClass: 'from-indigo-500/20 via-sky-400/20 to-violet-500/20',
    borderClass: 'border-indigo-400/50',
    badgeText: 'TO THE MOON',
  },
  {
    id: 'diamond_bull',
    title: 'دست‌های الماسی',
    subtitle: 'هولد و اعتماد کامل به تحلیل',
    symbol: '💎',
    accentSymbol: '🐂',
    gradientClass: 'from-cyan-500/20 via-sky-400/20 to-blue-500/20',
    borderClass: 'border-cyan-400/50',
    badgeText: 'DIAMOND',
  },
  {
    id: 'whale_splash',
    title: 'ورود نهنگ',
    subtitle: 'قدرت نقدینگی و حرکت بزرگ',
    symbol: '🐋',
    accentSymbol: '🌊',
    gradientClass: 'from-blue-600/20 via-teal-400/20 to-cyan-500/20',
    borderClass: 'border-teal-400/50',
    badgeText: 'WHALE ALERT',
  },
  {
    id: 'trophy_vip',
    title: 'جام قهرمان بازار',
    subtitle: 'تحلیل دقیق و معامله برنده',
    symbol: '🏆',
    accentSymbol: '🔥',
    gradientClass: 'from-orange-500/20 via-amber-400/20 to-yellow-500/20',
    borderClass: 'border-orange-400/50',
    badgeText: 'CHAMPION',
  },
  {
    id: 'coin_rain',
    title: 'باران سود',
    subtitle: 'تیک‌پروفیت و سود شیرین',
    symbol: '🪙',
    accentSymbol: '💰',
    gradientClass: 'from-emerald-500/20 via-lime-400/20 to-emerald-600/20',
    borderClass: 'border-emerald-400/50',
    badgeText: 'PROFIT RAIN',
  },
  {
    id: 'emerald_gem',
    title: 'زمرد کمیاب',
    subtitle: 'سیگنال ناب و باکیفیت',
    symbol: '❇️',
    accentSymbol: '💫',
    gradientClass: 'from-emerald-600/20 via-teal-400/20 to-green-500/20',
    borderClass: 'border-emerald-400/50',
    badgeText: 'RARE GEM',
  },
  {
    id: 'starburst_pro',
    title: 'ستاره حرفه‌ای',
    subtitle: 'قدردانی ویژه از اعضای برتر',
    symbol: '🌟',
    accentSymbol: '⚡',
    gradientClass: 'from-fuchsia-500/20 via-purple-400/20 to-indigo-500/20',
    borderClass: 'border-fuchsia-400/50',
    badgeText: 'PRO STAR',
  },
];

export const ANIMATED_GIFT_MAP = new Map(ANIMATED_GIFTS.map((g) => [g.id, g]));

export class ChatApiError extends Error {
  status: number;
  code?: string;
  strike?: number;
  moderation?: ChatModerationState;

  constructor(
    message: string,
    status: number,
    extra?: { code?: string; strike?: number; moderation?: ChatModerationState }
  ) {
    super(message);
    this.name = 'ChatApiError';
    this.status = status;
    this.code = extra?.code;
    this.strike = extra?.strike;
    this.moderation = extra?.moderation;
  }
}

async function getFirebaseIdTokenSafe(): Promise<string | undefined> {
  try {
    const fbUser = auth.currentUser;
    if (fbUser) {
      const token = await fbUser.getIdToken();
      if (token) return token;
    }
  } catch {
    // fallback to server session cookie
  }
  return undefined;
}

async function buildChatHeaders(
  isMutation: boolean,
  walletAddress?: string | null
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (isMutation) {
    headers['Content-Type'] = 'application/json';
    headers['X-Requested-With'] = 'ETHLab';
  }
  if (walletAddress) {
    headers['X-Wallet-Address'] = walletAddress;
  }
  const idToken = await getFirebaseIdTokenSafe();
  if (idToken) {
    headers['Authorization'] = `Bearer ${idToken}`;
  }
  return headers;
}

async function parseJsonSafe<T>(res: Response): Promise<
  T & {
    error?: string;
    code?: string;
    strike?: number;
    moderation?: ChatModerationState;
  }
> {
  try {
    return (await res.json()) as T & {
      error?: string;
      code?: string;
      strike?: number;
      moderation?: ChatModerationState;
    };
  } catch {
    return {} as T & {
      error?: string;
      code?: string;
      strike?: number;
      moderation?: ChatModerationState;
    };
  }
}

export async function apiChatBootstrap(walletAddress?: string | null): Promise<ChatBootstrapPayload> {
  const headers = await buildChatHeaders(false, walletAddress);
  const res = await fetch('/api/chat/bootstrap', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<ChatBootstrapPayload>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در بارگذاری چت روم', res.status, data);
  }
  return data;
}

export async function apiChatRefreshWsTicket(
  walletAddress?: string | null
): Promise<string | null> {
  try {
    const headers = await buildChatHeaders(true, walletAddress);
    const res = await fetch('/api/chat/ws-ticket', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({}),
    });
    if (!res.ok) return null;
    const data = await parseJsonSafe<{ ok?: boolean; wsTicket?: string }>(res);
    return typeof data.wsTicket === 'string' && data.wsTicket.trim() ? data.wsTicket.trim() : null;
  } catch {
    return null;
  }
}

export async function apiChatGetMessages(
  channelId: string,
  walletAddress?: string | null
): Promise<{ channelId: string; messages: ChatMessage[] }> {
  const headers = await buildChatHeaders(false, walletAddress);
  const res = await fetch(`/api/chat/channels/${encodeURIComponent(channelId)}/messages`, {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ channelId: string; messages: ChatMessage[] }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در دریافت پیام‌ها', res.status, data);
  }
  return data;
}

export async function apiChatOpenDm(
  targetEmail: string,
  walletAddress?: string | null
): Promise<{ ok: true; channelId: string; thread: ChatDmThread | null }> {
  const headers = await buildChatHeaders(true, walletAddress);
  const res = await fetch('/api/chat/dm/open', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ targetEmail }),
  });
  const data = await parseJsonSafe<{ ok: true; channelId: string; thread: ChatDmThread | null }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در باز کردن پیام خصوصی', res.status, data);
  }
  return data;
}

export async function apiChatSendMessage(
  payload: {
    channelId: string;
    kind?: 'text' | 'gift';
    text?: string;
    giftId?: string;
  },
  walletAddress?: string | null
): Promise<{ ok: true; message: ChatMessage }> {
  const headers = await buildChatHeaders(true, walletAddress);
  const res = await fetch('/api/chat/messages', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<{ ok: true; message: ChatMessage }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در ارسال پیام', res.status, data);
  }
  return data;
}

export async function apiChatUploadAdminFile(
  payload: {
    channelId: string;
    fileName: string;
    mimeType: string;
    dataBase64: string;
    caption?: string;
  },
  walletAddress?: string | null
): Promise<{ ok: true; file: ChatFileMeta; message: ChatMessage }> {
  const headers = await buildChatHeaders(true, walletAddress);
  const res = await fetch('/api/chat/admin-files', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<{ ok: true; file: ChatFileMeta; message: ChatMessage }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در آپلود فایل روی سرور', res.status, data);
  }
  return data;
}

export async function apiChatDownloadAdminFile(
  fileId: string,
  fallbackName: string,
  walletAddress?: string | null
): Promise<void> {
  const headers = await buildChatHeaders(false, walletAddress);
  const res = await fetch(`/api/chat/admin-files/${encodeURIComponent(fileId)}`, {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    const data = await parseJsonSafe<{ error?: string }>(res);
    throw new ChatApiError(data.error || 'خطا در دانلود فایل از سرور', res.status);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = fallbackName || 'file';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }
}

export async function apiChatDeleteMessage(
  messageId: string,
  walletAddress?: string | null
): Promise<{ ok: true }> {
  const headers = await buildChatHeaders(true, walletAddress);
  const res = await fetch(`/api/chat/messages/${encodeURIComponent(messageId)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ ok: true }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در حذف پیام', res.status, data);
  }
  return data;
}

export async function apiChatAdminKick(
  payload: {
    email: string;
    durationMinutes?: number;
    permanent?: boolean;
    reason?: string;
  },
  walletAddress?: string | null
): Promise<{ ok: true; moderation: ChatModerationState; directory: ChatDirectoryUser[] }> {
  const headers = await buildChatHeaders(true, walletAddress);
  const res = await fetch('/api/chat/admin/kick', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<{
    ok: true;
    moderation: ChatModerationState;
    directory: ChatDirectoryUser[];
  }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در کیک کردن کاربر', res.status, data);
  }
  return data;
}

export async function apiChatAdminUnkick(
  payload: { email: string; resetStrikes?: boolean },
  walletAddress?: string | null
): Promise<{ ok: true; moderation: ChatModerationState; directory: ChatDirectoryUser[] }> {
  const headers = await buildChatHeaders(true, walletAddress);
  const res = await fetch('/api/chat/admin/unkick', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<{
    ok: true;
    moderation: ChatModerationState;
    directory: ChatDirectoryUser[];
  }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در رفع کیک کاربر', res.status, data);
  }
  return data;
}

export async function apiChatAdminSetTier(
  payload: {
    email: string;
    tier: 'premium' | 'free' | 'auto';
    durationDays?: number;
    permanent?: boolean;
  },
  walletAddress?: string | null
): Promise<{ ok: true; newRole: ChatRole; directory: ChatDirectoryUser[] }> {
  const headers = await buildChatHeaders(true, walletAddress);
  const res = await fetch('/api/chat/admin/user-tier', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<{
    ok: true;
    newRole: ChatRole;
    directory: ChatDirectoryUser[];
  }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در ویرایش سطح دسترسی کاربر', res.status, data);
  }
  return data;
}

export async function apiChatAdminSetUserFeatures(
  payload: {
    email: string;
    overrides: Partial<Record<SiteFeatureId, UserFeatureOverrideInput>>;
    replaceAll?: boolean;
  },
  walletAddress?: string | null
): Promise<{
  ok: true;
  email: string;
  featureOverrides: UserFeatureOverridesMap;
  directory: ChatDirectoryUser[];
}> {
  const headers = await buildChatHeaders(true, walletAddress);
  const res = await fetch('/api/chat/admin/user-features', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<{
    ok: true;
    email: string;
    featureOverrides: UserFeatureOverridesMap;
    directory: ChatDirectoryUser[];
  }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در ویرایش امکانات کاربر', res.status, data);
  }
  return data;
}

export async function apiChatAdminHistory(
  params: { q?: string; type?: string },
  walletAddress?: string | null
): Promise<{ total: number; history: ChatHistoryEntry[] }> {
  const headers = await buildChatHeaders(false, walletAddress);
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.type && params.type !== 'all') qs.set('type', params.type);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await fetch(`/api/chat/admin/history${suffix}`, {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ total: number; history: ChatHistoryEntry[] }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در دریافت تاریخچه چت', res.status, data);
  }
  return data;
}

export async function apiChatAdminCreateRoom(
  payload: {
    name: string;
    description?: string;
    access: ChatRoomAccess;
    permanent?: boolean;
  },
  walletAddress?: string | null
): Promise<{ ok: true; room: ChatRoom; rooms: ChatRoom[] }> {
  const headers = await buildChatHeaders(true, walletAddress);
  const res = await fetch('/api/chat/admin/rooms', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<{ ok: true; room: ChatRoom; rooms: ChatRoom[] }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در ساخت اتاق جدید', res.status, data);
  }
  return data;
}

export async function apiChatAdminDeleteRoom(
  roomId: string,
  walletAddress?: string | null
): Promise<{ ok: true; deletedRoomId: string; rooms: ChatRoom[] }> {
  const headers = await buildChatHeaders(true, walletAddress);
  const res = await fetch(`/api/chat/admin/rooms/${encodeURIComponent(roomId)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ ok: true; deletedRoomId: string; rooms: ChatRoom[] }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در حذف اتاق', res.status, data);
  }
  return data;
}

export async function apiChatGuestInitSupport(guestName?: string): Promise<{
  ok: true;
  channelId: string;
  guestId: string;
  guestName: string;
  wsTicket: string;
  messages: ChatMessage[];
}> {
  const res = await fetch('/api/chat/support/session', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'ETHLab',
    },
    body: JSON.stringify({ guestName }),
  });
  const data = await parseJsonSafe<{
    ok: true;
    channelId: string;
    guestId: string;
    guestName: string;
    wsTicket: string;
    messages: ChatMessage[];
  }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در شروع گفت‌وگوی پشتیبانی', res.status, data);
  }
  return data;
}

export async function apiChatGuestGetMessages(): Promise<{
  ok: true;
  hasSession: boolean;
  channelId: string | null;
  guestId: string | null;
  guestName: string;
  messages: ChatMessage[];
}> {
  const res = await fetch('/api/chat/support/messages', {
    method: 'GET',
    credentials: 'include',
  });
  const data = await parseJsonSafe<{
    ok: true;
    hasSession: boolean;
    channelId: string | null;
    guestId: string | null;
    guestName: string;
    messages: ChatMessage[];
  }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در دریافت پیام‌های پشتیبانی', res.status, data);
  }
  return data;
}

export async function apiChatGuestSendMessage(
  text: string,
  guestName?: string
): Promise<{
  ok: true;
  channelId: string;
  guestId: string;
  guestName: string;
  message: ChatMessage;
}> {
  const res = await fetch('/api/chat/support/messages', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'ETHLab',
    },
    body: JSON.stringify({ text, guestName }),
  });
  const data = await parseJsonSafe<{
    ok: true;
    channelId: string;
    guestId: string;
    guestName: string;
    message: ChatMessage;
  }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در ارسال پیام به مدیر', res.status, data);
  }
  return data;
}

export async function apiChatGuestUploadFile(payload: {
  fileName: string;
  mimeType: string;
  dataBase64: string;
  caption?: string;
  guestName?: string;
}): Promise<{
  ok: true;
  channelId: string;
  guestId: string;
  guestName: string;
  file: ChatFileMeta;
  message: ChatMessage;
}> {
  const res = await fetch('/api/chat/support/files', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'ETHLab',
    },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonSafe<{
    ok: true;
    channelId: string;
    guestId: string;
    guestName: string;
    file: ChatFileMeta;
    message: ChatMessage;
  }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در ارسال فایل به مدیر', res.status, data);
  }
  return data;
}

export async function apiChatAdminMarkSupportRead(
  guestId: string,
  walletAddress?: string | null
): Promise<{ ok: true; supportThreads: ChatGuestSupportThread[] }> {
  const headers = await buildChatHeaders(true, walletAddress);
  const res = await fetch(`/api/chat/admin/support/${encodeURIComponent(guestId)}/read`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({}),
  });
  const data = await parseJsonSafe<{ ok: true; supportThreads: ChatGuestSupportThread[] }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در به‌روزرسانی وضعیت پیام پشتیبانی', res.status, data);
  }
  return data;
}

export async function apiChatAdminDeleteSupportThread(
  guestId: string,
  walletAddress?: string | null
): Promise<{ ok: true; supportThreads: ChatGuestSupportThread[] }> {
  const headers = await buildChatHeaders(true, walletAddress);
  const res = await fetch(`/api/chat/admin/support/${encodeURIComponent(guestId)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers,
  });
  const data = await parseJsonSafe<{ ok: true; supportThreads: ChatGuestSupportThread[] }>(res);
  if (!res.ok) {
    throw new ChatApiError(data.error || 'خطا در حذف گفت‌وگوی پشتیبانی', res.status, data);
  }
  return data;
}

export interface ChatWsCallbacks {
  walletAddress?: string | null;
  initialWsTicket?: string | null;
  initialStealth: boolean;
  onReady?: (payload: { role: ChatRole; stealth: boolean; onlineUsers: ChatOnlineUser[] }) => void;
  onPresence?: (onlineUsers: ChatOnlineUser[]) => void;
  onMessage?: (msg: ChatMessage) => void;
  onMessageDeleted?: (messageId: string, channelId: string) => void;
  onRoomsUpdated?: (rooms: ChatRoom[], deletedRoomId: string | null) => void;
  onSupportThreadsUpdated?: (threads: ChatGuestSupportThread[]) => void;
  onChatDisabled?: (error: string) => void;
  onKicked?: (moderation: ChatModerationState) => void;
  onUnkicked?: (moderation: ChatModerationState) => void;
  onRoleUpdated?: (role: ChatRole) => void;
  onFeaturesUpdated?: (featureOverrides: UserFeatureOverridesMap) => void;
  onModerationUpdated?: (moderation: ChatModerationState) => void;
  onFileShared?: (file: ChatFileMeta) => void;
  onStealthUpdated?: (stealth: boolean) => void;
  onConnectionChange?: (connected: boolean) => void;
}

export interface ChatWsController {
  setStealth: (stealth: boolean) => void;
  close: () => void;
}

export function connectChatWebSocket(callbacks: ChatWsCallbacks): ChatWsController {
  let ws: WebSocket | null = null;
  let closedByClient = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let stealthDesired = callbacks.initialStealth;
  let cachedWsTicket: string | null = callbacks.initialWsTicket || null;
  let authErrorRetries = 0;
  let attempt = 0;

  const cleanupTimers = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  };

  const openSocket = () => {
    if (closedByClient) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/chat`;

    try {
      ws = new WebSocket(wsUrl);
    } catch {
      scheduleReconnect();
      return;
    }

    ws.onopen = async () => {
      attempt = 0;
      const token = await getFirebaseIdTokenSafe();
      if (!cachedWsTicket) {
        cachedWsTicket = await apiChatRefreshWsTicket(callbacks.walletAddress);
      }
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'auth',
            token,
            wsTicket: cachedWsTicket || undefined,
            walletAddress: callbacks.walletAddress || undefined,
            stealth: stealthDesired,
          })
        );
      }
      pingTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 25_000);
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(String(event.data || '{}')) as Record<string, unknown>;
        switch (data.type) {
          case 'chat:ready':
            callbacks.onConnectionChange?.(true);
            callbacks.onReady?.({
              role: (data.role as ChatRole) || 'member',
              stealth: Boolean(data.stealth),
              onlineUsers: Array.isArray(data.onlineUsers)
                ? (data.onlineUsers as ChatOnlineUser[])
                : [],
            });
            break;
          case 'chat:presence':
            if (Array.isArray(data.onlineUsers)) {
              callbacks.onPresence?.(data.onlineUsers as ChatOnlineUser[]);
            }
            break;
          case 'chat:message':
            if (data.message && typeof data.message === 'object') {
              callbacks.onMessage?.(data.message as ChatMessage);
            }
            break;
          case 'chat:message_deleted':
            if (typeof data.messageId === 'string' && typeof data.channelId === 'string') {
              callbacks.onMessageDeleted?.(data.messageId, data.channelId);
            }
            break;
          case 'chat:rooms_updated':
            if (Array.isArray(data.rooms)) {
              callbacks.onRoomsUpdated?.(
                data.rooms as ChatRoom[],
                typeof data.deletedRoomId === 'string' ? data.deletedRoomId : null
              );
            }
            break;
          case 'chat:support_threads_updated':
            if (Array.isArray(data.supportThreads)) {
              callbacks.onSupportThreadsUpdated?.(data.supportThreads as ChatGuestSupportThread[]);
            }
            break;
          case 'chat:disabled':
            callbacks.onChatDisabled?.(
              typeof data.error === 'string' ? data.error : 'چت روم توسط مدیر سایت غیرفعال شد.'
            );
            break;
          case 'chat:kicked':
            if (data.moderation && typeof data.moderation === 'object') {
              callbacks.onKicked?.(data.moderation as ChatModerationState);
            }
            break;
          case 'chat:unkicked':
            if (data.moderation && typeof data.moderation === 'object') {
              callbacks.onUnkicked?.(data.moderation as ChatModerationState);
            }
            break;
          case 'chat:role_updated':
            if (typeof data.role === 'string') {
              callbacks.onRoleUpdated?.(data.role as ChatRole);
            }
            break;
          case 'chat:features_updated':
            callbacks.onFeaturesUpdated?.(
              data.featureOverrides && typeof data.featureOverrides === 'object'
                ? (data.featureOverrides as UserFeatureOverridesMap)
                : {}
            );
            break;
          case 'chat:moderation_updated':
            if (data.moderation && typeof data.moderation === 'object') {
              callbacks.onModerationUpdated?.(data.moderation as ChatModerationState);
            }
            break;
          case 'chat:file_shared':
            if (data.file && typeof data.file === 'object') {
              callbacks.onFileShared?.(data.file as ChatFileMeta);
            }
            break;
          case 'chat:stealth_updated':
            callbacks.onStealthUpdated?.(Boolean(data.stealth));
            break;
          default:
            break;
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onclose = (ev) => {
      cleanupTimers();
      callbacks.onConnectionChange?.(false);
      // Stop immediately if explicitly disabled by admin
      if (ev.code === 4008) return;
      // On 4003 (e.g. expired WS ticket), clear cached ticket and retry up to 2 times with a freshly fetched ticket
      if (ev.code === 4003) {
        cachedWsTicket = null;
        if (authErrorRetries >= 2) return;
        authErrorRetries += 1;
      }
      scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose will trigger reconnect cleanly
    };
  };

  const scheduleReconnect = () => {
    if (closedByClient) return;
    attempt = Math.min(attempt + 1, 5);
    const delayMs = Math.min(12_000, 1200 * attempt);
    reconnectTimer = setTimeout(() => {
      openSocket();
    }, delayMs);
  };

  openSocket();

  return {
    setStealth: (stealth: boolean) => {
      stealthDesired = stealth;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'set_stealth', stealth }));
      }
    },
    close: () => {
      closedByClient = true;
      cleanupTimers();
      if (ws) {
        try {
          ws.close(1000, 'Client closed');
        } catch {
          // ignore
        }
        ws = null;
      }
    },
  };
}

export interface GuestSupportWsCallbacks {
  wsTicket: string;
  getFreshWsTicket?: () => Promise<string | null>;
  onReady?: (payload: { channelId: string; guestId: string; guestName: string }) => void;
  onMessage?: (msg: ChatMessage) => void;
  onMessageDeleted?: (messageId: string, channelId: string) => void;
  onSupportClosed?: () => void;
  onConnectionChange?: (connected: boolean) => void;
}

export function connectGuestSupportWebSocket(callbacks: GuestSupportWsCallbacks): { close: () => void } {
  let ws: WebSocket | null = null;
  let closedByClient = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let currentTicket: string | null = callbacks.wsTicket || null;
  let authRetries = 0;
  let attempt = 0;

  const cleanupTimers = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  };

  const scheduleReconnect = () => {
    if (closedByClient) return;
    attempt = Math.min(attempt + 1, 5);
    const delayMs = Math.min(12_000, 1500 * attempt);
    reconnectTimer = setTimeout(() => {
      openSocket();
    }, delayMs);
  };

  const openSocket = () => {
    if (closedByClient) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/chat`;

    try {
      ws = new WebSocket(wsUrl);
    } catch {
      scheduleReconnect();
      return;
    }

    ws.onopen = async () => {
      attempt = 0;
      if (!currentTicket && callbacks.getFreshWsTicket) {
        currentTicket = await callbacks.getFreshWsTicket().catch(() => null);
      }
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'auth_guest', wsTicket: currentTicket || undefined }));
      }
      pingTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 25_000);
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(String(event.data || '{}')) as Record<string, unknown>;
        switch (data.type) {
          case 'chat:guest_ready':
            callbacks.onConnectionChange?.(true);
            callbacks.onReady?.({
              channelId: String(data.channelId || ''),
              guestId: String(data.guestId || ''),
              guestName: String(data.guestName || ''),
            });
            break;
          case 'chat:message':
            if (data.message && typeof data.message === 'object') {
              callbacks.onMessage?.(data.message as ChatMessage);
            }
            break;
          case 'chat:message_deleted':
            if (typeof data.messageId === 'string' && typeof data.channelId === 'string') {
              callbacks.onMessageDeleted?.(data.messageId, data.channelId);
            }
            break;
          case 'chat:support_closed':
            callbacks.onSupportClosed?.();
            break;
          default:
            break;
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onclose = (ev) => {
      cleanupTimers();
      callbacks.onConnectionChange?.(false);
      if (ev.code === 4003) {
        currentTicket = null;
        if (!callbacks.getFreshWsTicket || authRetries >= 2) return;
        authRetries += 1;
      }
      scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose handles reconnect
    };
  };

  openSocket();

  return {
    close: () => {
      closedByClient = true;
      cleanupTimers();
      if (ws) {
        try {
          ws.close(1000, 'Guest closed');
        } catch {
          // ignore
        }
        ws = null;
      }
    },
  };
}
