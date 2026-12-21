import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  Clock,
  Crown,
  Download,
  Eye,
  EyeOff,
  FileText,
  FolderArchive,
  Gift,
  Hash,
  Headphones,
  History,
  Infinity as InfinityIcon,
  Lock,
  Mail,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Smile,
  Trash2,
  Unlock,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  ANIMATED_EMOJI_MAP,
  ANIMATED_EMOJIS,
  ANIMATED_GIFT_MAP,
  ANIMATED_GIFTS,
  apiChatAdminCreateRoom,
  apiChatAdminDeleteRoom,
  apiChatAdminDeleteSupportThread,
  apiChatAdminHistory,
  apiChatAdminKick,
  apiChatAdminMarkSupportRead,
  apiChatAdminSetTier,
  apiChatAdminSetUserFeatures,
  apiChatAdminUnkick,
  apiChatBootstrap,
  apiChatDeleteMessage,
  apiChatDownloadAdminFile,
  apiChatGetMessages,
  apiChatOpenDm,
  apiChatSendMessage,
  apiChatUploadAdminFile,
  ChatApiError,
  connectChatWebSocket,
  type ChatWsController,
} from '../lib/chatApi';
import { GuestSupportChatView } from './GuestSupportChatView';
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
  ChatHistoryEntry,
  ChatMessage,
  ChatModerationState,
  ChatOnlineUser,
  ChatRole,
  ChatRoomAccess,
} from '../types/chat';

interface ChatRoomModalProps {
  isOpen: boolean;
  onClose: () => void;
  walletAddress?: string | null;
  guestSupportMode?: boolean;
  onAccessUpdated?: () => void;
  onRequestSignIn: () => void;
}

type AdminSection = 'chat' | 'users' | 'history' | 'files';

const EMOJI_TOKEN_RE = /\[\[emoji:([a-z0-9_]+)\]\]/g;
const MAX_CLIENT_FILE_BYTES = 10 * 1024 * 1024;

function formatTimeShort(ms: number): string {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleTimeString('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatDateTime(ms: number): string {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleString('fa-IR', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatRemaining(untilMs: number | null, nowMs: number): string {
  if (!untilMs) return '';
  const diffSec = Math.max(0, Math.ceil((untilMs - nowMs) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (hrs > 0) return `${hrs} ساعت و ${mins} دقیقه`;
  if (mins > 0) return `${mins} دقیقه و ${secs} ثانیه`;
  return `${secs} ثانیه`;
}

function roleLabelFa(role: ChatRole): string {
  if (role === 'admin') return 'مدیر';
  if (role === 'vip') return 'VIP';
  if (role === 'member') return 'عضو';
  return 'مهمان';
}

function renderMessageTextWithEmojis(text: string): React.ReactNode {
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  EMOJI_TOKEN_RE.lastIndex = 0;

  while ((match = EMOJI_TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const emojiDef = ANIMATED_EMOJI_MAP.get(match[1]);
    if (emojiDef) {
      nodes.push(
        <span
          key={`${match.index}-${emojiDef.id}`}
          title={emojiDef.label}
          className={`${emojiDef.animClass} text-lg align-middle mx-0.5 select-none`}
        >
          {emojiDef.symbol}
        </span>
      );
    } else {
      nodes.push(match[0]);
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export const ChatRoomModal: React.FC<ChatRoomModalProps> = ({
  isOpen,
  onClose,
  walletAddress,
  guestSupportMode = false,
  onAccessUpdated,
  onRequestSignIn,
}) => {
  const [bootstrap, setBootstrap] = useState<ChatBootstrapPayload | null>(null);
  const [wantGuestSupport, setWantGuestSupport] = useState(false);
  const [deletingSupportGuestId, setDeletingSupportGuestId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [noticeBanner, setNoticeBanner] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);

  const [activeSection, setActiveSection] = useState<AdminSection>('chat');
  const [activeChannelId, setActiveChannelId] = useState<string>('public-general');
  const [messagesByChannel, setMessagesByChannel] = useState<Record<string, ChatMessage[]>>({});
  const [loadingChannel, setLoadingChannel] = useState(false);

  const [onlineUsers, setOnlineUsers] = useState<ChatOnlineUser[]>([]);
  const [stealthMode, setStealthMode] = useState<boolean>(true);
  const [myModeration, setMyModeration] = useState<ChatModerationState | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  // Composer state
  const [draftText, setDraftText] = useState('');
  const [sending, setSending] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [giftPickerOpen, setGiftPickerOpen] = useState(false);
  const [giftCaption, setGiftCaption] = useState('');
  const [uploadingFile, setUploadingFile] = useState(false);
  const [showOnlinePopover, setShowOnlinePopover] = useState(false);
  const [showNewDmModal, setShowNewDmModal] = useState(false);
  const [dmSearch, setDmSearch] = useState('');

  // Admin: inline quick-kick target
  const [kickDialogTarget, setKickDialogTarget] = useState<{
    email: string;
    displayName: string;
  } | null>(null);
  const [kickMinutes, setKickMinutes] = useState<number>(60);
  const [kickPermanent, setKickPermanent] = useState<boolean>(false);
  const [kickReason, setKickReason] = useState<string>('');
  const [kickSubmitting, setKickSubmitting] = useState<boolean>(false);

  // Admin: Users management tab
  const [userSearch, setUserSearch] = useState('');
  const [tierDraftDays, setTierDraftDays] = useState<Record<string, number>>({});
  const [busyUserEmail, setBusyUserEmail] = useState<string | null>(null);

  // Admin: Per-user feature overrides dialog
  const [featureDialogUser, setFeatureDialogUser] = useState<ChatDirectoryUser | null>(null);
  const [featureDraft, setFeatureDraft] = useState<UserFeatureOverridesMap>({});
  const [featureSaving, setFeatureSaving] = useState(false);

  // Admin: History tab
  const [historyItems, setHistoryItems] = useState<ChatHistoryEntry[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyType, setHistoryType] = useState<string>('all');

  // Admin: Room create & delete
  const [showCreateRoomModal, setShowCreateRoomModal] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomDesc, setNewRoomDesc] = useState('');
  const [newRoomAccess, setNewRoomAccess] = useState<ChatRoomAccess>('public');
  const [newRoomPermanent, setNewRoomPermanent] = useState(false);
  const [roomSubmitting, setRoomSubmitting] = useState(false);
  const [confirmDeleteRoomId, setConfirmDeleteRoomId] = useState<string | null>(null);
  const [deletingRoomId, setDeletingRoomId] = useState<string | null>(null);

  const [unreadByChannel, setUnreadByChannel] = useState<Record<string, number>>({});

  const wsRef = useRef<ChatWsController | null>(null);
  const activeChannelRef = useRef<string>(activeChannelId);
  const wsTicketRef = useRef<string | null>(null);
  const stealthModeRef = useRef<boolean>(stealthMode);
  const meEmailRef = useRef<string>('');
  const onAccessUpdatedRef = useRef(onAccessUpdated);
  const loadBootstrapRef = useRef<(preserveChannel?: boolean) => Promise<void>>(async () => {});
  const loadChannelMessagesRef = useRef<(channelId: string) => Promise<void>>(async () => {});
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    activeChannelRef.current = activeChannelId;
  }, [activeChannelId]);

  useEffect(() => {
    stealthModeRef.current = stealthMode;
  }, [stealthMode]);

  useEffect(() => {
    onAccessUpdatedRef.current = onAccessUpdated;
  }, [onAccessUpdated]);

  useEffect(() => {
    if (isOpen) {
      setWantGuestSupport(Boolean(guestSupportMode));
    } else {
      setWantGuestSupport(false);
    }
  }, [isOpen, guestSupportMode]);

  const me = bootstrap?.me;
  const isAuthenticated = Boolean(me?.authenticated);
  const isAdmin = Boolean(me?.isAdmin);
  const isVipOrAdmin = Boolean(isAdmin || me?.role === 'vip');

  useEffect(() => {
    meEmailRef.current = (me?.email || '').toLowerCase();
  }, [me?.email]);

  // Tick every second when user has an active timed kick
  const isCurrentlyKicked = useMemo(() => {
    if (isAdmin || !myModeration) return false;
    if (myModeration.permanentKick) return true;
    return Boolean(myModeration.kickedUntilMs && myModeration.kickedUntilMs > nowTick);
  }, [isAdmin, myModeration, nowTick]);

  useEffect(() => {
    if (!isOpen || !myModeration?.kickedUntilMs || myModeration.permanentKick) return;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isOpen, myModeration]);

  const loadChannelMessages = useCallback(
    async (channelId: string) => {
      if (!channelId) return;
      setLoadingChannel(true);
      try {
        const res = await apiChatGetMessages(channelId, walletAddress);
        setMessagesByChannel((prev) => ({ ...prev, [channelId]: res.messages }));
      } catch (err) {
        if (err instanceof ChatApiError && err.moderation) {
          setMyModeration(err.moderation);
        }
        setErrorBanner(err instanceof Error ? err.message : 'خطا در دریافت پیام‌های اتاق');
      } finally {
        setLoadingChannel(false);
      }
    },
    [walletAddress]
  );

  const loadBootstrap = useCallback(
    async (preserveChannel = true) => {
      setLoading(true);
      setErrorBanner(null);
      try {
        const data = await apiChatBootstrap(walletAddress);
        if (data.wsTicket) {
          wsTicketRef.current = data.wsTicket;
        }
        setBootstrap(data);
        setOnlineUsers(data.onlineUsers);
        setMyModeration(data.me.moderation);
        setStealthMode(data.me.isAdmin ? data.me.stealth : false);

        if (data.me.authenticated) {
          const validRoomIds = new Set(data.rooms.map((r) => r.id));
          const validDmIds = new Set([
            ...data.dms.map((d) => d.id),
            ...data.adminObservedDms.map((d) => d.id),
          ]);
          const validSupportIds = new Set((data.supportThreads || []).map((s) => s.id));
          const current = activeChannelRef.current;
          const nextChannel =
            preserveChannel &&
            (validRoomIds.has(current) || validDmIds.has(current) || validSupportIds.has(current))
              ? current
              : data.rooms[0]?.id || 'public-general';
          setActiveChannelId(nextChannel);
          setUnreadByChannel((prev) => {
            if (!prev[nextChannel]) return prev;
            const copy = { ...prev };
            delete copy[nextChannel];
            return copy;
          });
          await loadChannelMessages(nextChannel);
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'خطا در بارگذاری چت روم');
      } finally {
        setLoading(false);
      }
    },
    [walletAddress, loadChannelMessages]
  );

  useEffect(() => {
    loadBootstrapRef.current = loadBootstrap;
  }, [loadBootstrap]);

  useEffect(() => {
    loadChannelMessagesRef.current = loadChannelMessages;
  }, [loadChannelMessages]);

  const silentSyncActiveChannel = useCallback(async () => {
    const channelId = activeChannelRef.current;
    if (!channelId) return;
    try {
      const res = await apiChatGetMessages(channelId, walletAddress);
      setMessagesByChannel((prev) => {
        const current = prev[channelId] || [];
        if (
          current.length === res.messages.length &&
          current[current.length - 1]?.id === res.messages[res.messages.length - 1]?.id &&
          current[0]?.id === res.messages[0]?.id
        ) {
          return prev;
        }
        return { ...prev, [channelId]: res.messages };
      });
    } catch {
      // ignore transient background poll errors
    }
  }, [walletAddress]);

  const silentSyncBootstrap = useCallback(async () => {
    try {
      const fresh = await apiChatBootstrap(walletAddress);
      if (fresh.wsTicket) {
        wsTicketRef.current = fresh.wsTicket;
      }
      setBootstrap(fresh);
      setOnlineUsers(fresh.onlineUsers);
      setMyModeration(fresh.me.moderation);
    } catch {
      // ignore transient background poll errors
    }
  }, [walletAddress]);

  const loadAdminHistory = useCallback(
    async (q: string, type: string) => {
      setHistoryLoading(true);
      try {
        const res = await apiChatAdminHistory({ q, type }, walletAddress);
        setHistoryItems(res.history);
        setHistoryTotal(res.total);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'خطا در بارگذاری تاریخچه چت');
      } finally {
        setHistoryLoading(false);
      }
    },
    [walletAddress]
  );

  // Initial load on modal open
  useEffect(() => {
    if (!isOpen) {
      wsRef.current?.close();
      wsRef.current = null;
      setWsConnected(false);
      return;
    }
    void loadBootstrap(true);
  }, [isOpen, loadBootstrap]);

  // Connect WebSocket once authenticated (stable deps — never tears down on parent ticker re-renders!)
  useEffect(() => {
    if (!isOpen || !isAuthenticated) return;
    wsRef.current?.close();
    const ctrl = connectChatWebSocket({
      walletAddress,
      initialWsTicket: wsTicketRef.current,
      initialStealth: isAdmin ? stealthModeRef.current : false,
      onConnectionChange: (connected) => setWsConnected(connected),
      onReady: (info) => {
        setOnlineUsers(info.onlineUsers);
        if (isAdmin) setStealthMode(info.stealth);
        // Catch up on any messages sent while connecting/reconnecting
        void silentSyncActiveChannel();
        void silentSyncBootstrap();
      },
      onPresence: (users) => setOnlineUsers(users),
      onStealthUpdated: (s) => setStealthMode(s),
      onMessage: (msg) => {
        let wasNew = false;
        setMessagesByChannel((prev) => {
          const existing = prev[msg.channelId] || [];
          if (existing.some((m) => m.id === msg.id)) return prev;
          wasNew = true;
          return { ...prev, [msg.channelId]: [...existing, msg] };
        });

        const isFromMe = msg.senderEmail.toLowerCase() === meEmailRef.current;
        if (!isFromMe && msg.channelId !== activeChannelRef.current) {
          setUnreadByChannel((prev) => ({
            ...prev,
            [msg.channelId]: (prev[msg.channelId] || 0) + 1,
          }));
        }

        // Update DM sidebar preview or refresh bootstrap when a brand-new DM arrives
        if (msg.channelType === 'dm') {
          let needsBootstrapRefresh = false;
          setBootstrap((prev) => {
            if (!prev) {
              needsBootstrapRefresh = true;
              return prev;
            }
            const inMine = prev.dms.some((d) => d.id === msg.channelId);
            const inObs = prev.adminObservedDms.some((d) => d.id === msg.channelId);
            const preview =
              msg.kind === 'file'
                ? `📎 فایل: ${msg.file?.originalName || 'فایل'}`
                : msg.kind === 'gift'
                ? '🎁 گیفت متحرک'
                : msg.text.slice(0, 70);
            if (inMine) {
              return {
                ...prev,
                dms: prev.dms
                  .map((d) =>
                    d.id === msg.channelId
                      ? {
                          ...d,
                          lastMessagePreview: preview,
                          lastMessageAtMs: msg.createdAtMs,
                          messageCount: wasNew ? d.messageCount + 1 : d.messageCount,
                        }
                      : d
                  )
                  .sort((a, b) => b.lastMessageAtMs - a.lastMessageAtMs),
              };
            }
            if (inObs) {
              return {
                ...prev,
                adminObservedDms: prev.adminObservedDms
                  .map((d) =>
                    d.id === msg.channelId
                      ? {
                          ...d,
                          lastMessagePreview: preview,
                          lastMessageAtMs: msg.createdAtMs,
                          messageCount: wasNew ? d.messageCount + 1 : d.messageCount,
                        }
                      : d
                  )
                  .sort((a, b) => b.lastMessageAtMs - a.lastMessageAtMs),
              };
            }
            needsBootstrapRefresh = true;
            return prev;
          });
          if (needsBootstrapRefresh) {
            void silentSyncBootstrap();
          }
        }
      },
      onMessageDeleted: (messageId, channelId) => {
        setMessagesByChannel((prev) => ({
          ...prev,
          [channelId]: (prev[channelId] || []).filter((m) => m.id !== messageId),
        }));
      },
      onRoomsUpdated: (rooms, deletedRoomId) => {
        setBootstrap((prev) => (prev ? { ...prev, rooms } : prev));
        if (deletedRoomId) {
          setMessagesByChannel((prev) => {
            if (!(deletedRoomId in prev)) return prev;
            const copy = { ...prev };
            delete copy[deletedRoomId];
            return copy;
          });
          if (activeChannelRef.current === deletedRoomId && rooms.length > 0) {
            const fallbackId = rooms[0].id;
            setActiveChannelId(fallbackId);
            void loadChannelMessagesRef.current(fallbackId);
          }
        }
      },
      onChatDisabled: (msg) => {
        setBootstrap((prev) => (prev ? { ...prev, chatEnabled: false } : prev));
        setErrorBanner(msg);
      },
      onKicked: (mod) => {
        setMyModeration(mod);
        setNowTick(Date.now());
        setErrorBanner(
          mod.permanentKick
            ? `دسترسی شما به چت به صورت دائمی مسدود شد (${mod.kickReason}).`
            : `شما موقتاً از چت کیک شدید (${mod.kickReason}).`
        );
      },
      onUnkicked: (mod) => {
        setMyModeration(mod);
        setErrorBanner(null);
        setNoticeBanner('دسترسی چت شما توسط مدیر بازگشایی شد.');
        void loadChannelMessagesRef.current(activeChannelRef.current);
      },
      onRoleUpdated: () => {
        setNoticeBanner('سطح دسترسی شما در چت به‌روزرسانی شد.');
        void loadBootstrapRef.current(true);
        onAccessUpdatedRef.current?.();
      },
      onFeaturesUpdated: () => {
        setNoticeBanner('دسترسی امکانات سایت شما توسط مدیر به‌روزرسانی شد.');
        void loadBootstrapRef.current(true);
        onAccessUpdatedRef.current?.();
      },
      onModerationUpdated: (mod) => {
        setBootstrap((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            directory: prev.directory.map((u) =>
              u.email.toLowerCase() === mod.email.toLowerCase()
                ? {
                    ...u,
                    linkViolations: mod.linkViolations,
                    kickedUntilMs: mod.kickedUntilMs,
                    permanentKick: mod.permanentKick,
                    kickReason: mod.kickReason,
                  }
                : u
            ),
          };
        });
      },
      onFileShared: (file) => {
        setBootstrap((prev) => {
          if (!prev) return prev;
          if (prev.adminFiles.some((f) => f.fileId === file.fileId)) return prev;
          return { ...prev, adminFiles: [file, ...prev.adminFiles] };
        });
      },
      onSupportThreadsUpdated: (threads) => {
        setBootstrap((prev) => (prev ? { ...prev, supportThreads: threads } : prev));
      },
    });
    wsRef.current = ctrl;
    return () => {
      ctrl.close();
      wsRef.current = null;
    };
  }, [isOpen, isAuthenticated, isAdmin, walletAddress, silentSyncActiveChannel, silentSyncBootstrap]);

  // Resilient HTTP fallback & background catch-up sync so messages always arrive even if WS is blocked/flaky
  useEffect(() => {
    if (!isOpen || !isAuthenticated) return;
    const msgIntervalMs = wsConnected ? 12_000 : 3_000;
    const metaIntervalMs = wsConnected ? 20_000 : 6_000;

    const msgTimer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void silentSyncActiveChannel();
    }, msgIntervalMs);

    const metaTimer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void silentSyncBootstrap();
    }, metaIntervalMs);

    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'hidden') return;
      void silentSyncActiveChannel();
      void silentSyncBootstrap();
    };
    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);

    return () => {
      clearInterval(msgTimer);
      clearInterval(metaTimer);
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [isOpen, isAuthenticated, wsConnected, silentSyncActiveChannel, silentSyncBootstrap]);

  // Auto-scroll to newest message
  const activeMessages = messagesByChannel[activeChannelId] || [];
  useEffect(() => {
    if (activeSection === 'chat') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeMessages.length, activeChannelId, activeSection]);

  // Load history when admin switches to history tab
  useEffect(() => {
    if (isOpen && isAdmin && activeSection === 'history') {
      void loadAdminHistory(historyQuery, historyType);
    }
  }, [isOpen, isAdmin, activeSection, historyType, loadAdminHistory]);

  // Active channel metadata
  const activeChannelMeta = useMemo(() => {
    if (!bootstrap) {
      return {
        title: 'چت روم',
        subtitle: '',
        isPermanent: false,
        canUploadAdminFile: false,
        isSilentObservation: false,
        isDm: false,
        isSupport: false,
        dmPeerUser: null as ChatDirectoryUser | null,
      };
    }
    const room = bootstrap.rooms.find((r) => r.id === activeChannelId);
    if (room) {
      return {
        title: room.name,
        subtitle: room.description,
        isPermanent: room.permanent,
        canUploadAdminFile: isAdmin,
        isSilentObservation: false,
        isDm: false,
        isSupport: false,
        dmPeerUser: null as ChatDirectoryUser | null,
      };
    }
    const supportThread = (bootstrap.supportThreads || []).find((s) => s.id === activeChannelId);
    if (supportThread) {
      return {
        title: `پشتیبانی مهمان: ${supportThread.guestName}`,
        subtitle: `گفت‌وگوی مستقیم با کاربر بدون ورود (#${supportThread.guestId.slice(-6)}) — امکان ارسال پیام و فایل برای کاربر`,
        isPermanent: false,
        canUploadAdminFile: isAdmin,
        isSilentObservation: false,
        isDm: false,
        isSupport: true,
        dmPeerUser: null as ChatDirectoryUser | null,
      };
    }
    const myDm = bootstrap.dms.find((d) => d.id === activeChannelId);
    if (myDm) {
      const other = myDm.participants.find(
        (p) => p.email.toLowerCase() !== (me?.email || '').toLowerCase()
      );
      const otherIsAdmin = other?.role === 'admin';
      const dmPeerUser =
        isAdmin && other && !otherIsAdmin
          ? bootstrap.directory.find(
              (u) => u.email.toLowerCase() === other.email.toLowerCase()
            ) || null
          : null;
      return {
        title: other ? `پیام خصوصی با ${other.displayName}` : 'پیام خصوصی',
        subtitle: myDm.isAdminToAdmin
          ? 'چت خصوصی مدیران — دائمی (بدون انقضا) با قابلیت ارسال و ذخیره فایل روی سرور'
          : isAdmin
          ? 'گفت‌وگوی خصوصی با کاربر · امکان ارسال پیام، فایل و مدیریت امکانات کاربر (نگهداری ۷ روزه)'
          : 'گفت‌وگوی خصوصی با مدیر سایت · امکان ارسال پیام و فایل به مدیر (نگهداری ۷ روزه)',
        isPermanent: myDm.isAdminToAdmin,
        canUploadAdminFile: isAdmin || otherIsAdmin,
        isSilentObservation: false,
        isDm: true,
        isSupport: false,
        dmPeerUser,
      };
    }
    const obsDm = bootstrap.adminObservedDms.find((d) => d.id === activeChannelId);
    if (obsDm) {
      const names = obsDm.participants.map((p) => p.displayName).join(' ↔ ');
      return {
        title: `نظارت نامحسوس: ${names}`,
        subtitle: obsDm.isAdminToAdmin
          ? 'گفت‌وگوی خصوصی بین مدیران (دائمی)'
          : 'مشاهده نامحسوس گفت‌وگوی خصوصی (فقط مشاهده — ارسال پیام غیرفعال)',
        isPermanent: obsDm.isAdminToAdmin,
        canUploadAdminFile: false,
        isSilentObservation: true,
        isDm: true,
        isSupport: false,
        dmPeerUser: null as ChatDirectoryUser | null,
      };
    }
    return {
      title: 'چت روم',
      subtitle: '',
      isPermanent: false,
      canUploadAdminFile: false,
      isSilentObservation: false,
      isDm: false,
      isSupport: false,
      dmPeerUser: null as ChatDirectoryUser | null,
    };
  }, [bootstrap, activeChannelId, isAdmin, me?.email]);

  const totalSupportUnread = useMemo(
    () => (bootstrap?.supportThreads || []).reduce((acc, item) => acc + (item.unreadForAdmin || 0), 0),
    [bootstrap?.supportThreads]
  );

  const handleSelectChannel = async (channelId: string) => {
    setActiveSection('chat');
    setActiveChannelId(channelId);
    setUnreadByChannel((prev) => {
      if (!prev[channelId]) return prev;
      const copy = { ...prev };
      delete copy[channelId];
      return copy;
    });
    setErrorBanner(null);
    setEmojiPickerOpen(false);
    setGiftPickerOpen(false);
    await loadChannelMessages(channelId);
    if (isAdmin && channelId.startsWith('support:')) {
      const guestId = channelId.slice('support:'.length);
      void apiChatAdminMarkSupportRead(guestId, walletAddress)
        .then((res) => {
          setBootstrap((prev) => (prev ? { ...prev, supportThreads: res.supportThreads } : prev));
        })
        .catch(() => {});
    }
  };

  const handleDeleteSupportThread = async (guestId: string) => {
    if (!isAdmin || deletingSupportGuestId) return;
    setDeletingSupportGuestId(guestId);
    setErrorBanner(null);
    try {
      const res = await apiChatAdminDeleteSupportThread(guestId, walletAddress);
      const channelId = `support:${guestId}`;
      setBootstrap((prev) => (prev ? { ...prev, supportThreads: res.supportThreads } : prev));
      setMessagesByChannel((prev) => {
        if (!(channelId in prev)) return prev;
        const copy = { ...prev };
        delete copy[channelId];
        return copy;
      });
      if (activeChannelRef.current === channelId) {
        const fallback = bootstrap?.rooms[0]?.id || 'public-general';
        setActiveChannelId(fallback);
        void loadChannelMessages(fallback);
      }
      setNoticeBanner('گفت‌وگوی پشتیبانی مهمان حذف شد.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در حذف گفت‌وگوی پشتیبانی');
    } finally {
      setDeletingSupportGuestId(null);
    }
  };

  const handleToggleStealth = () => {
    if (!isAdmin) return;
    const next = !stealthMode;
    setStealthMode(next);
    wsRef.current?.setStealth(next);
    setNoticeBanner(
      next
        ? 'حالت نامحسوس فعال شد: نام شما در لیست کاربران آنلاین نمایش داده نمی‌شود.'
        : 'حالت نامحسوس غیرفعال شد: اکنون در لیست کاربران آنلاین قابل مشاهده هستید.'
    );
  };

  const handleSendText = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = draftText.trim();
    if (!trimmed || sending || activeChannelMeta.isSilentObservation || isCurrentlyKicked) return;
    setSending(true);
    setErrorBanner(null);
    setNoticeBanner(null);
    try {
      const res = await apiChatSendMessage(
        { channelId: activeChannelId, kind: 'text', text: trimmed },
        walletAddress
      );
      setDraftText('');
      setEmojiPickerOpen(false);
      setMessagesByChannel((prev) => {
        const list = prev[activeChannelId] || [];
        if (list.some((m) => m.id === res.message.id)) return prev;
        return { ...prev, [activeChannelId]: [...list, res.message] };
      });
    } catch (err) {
      if (err instanceof ChatApiError) {
        if (err.moderation) {
          setMyModeration(err.moderation);
          setNowTick(Date.now());
        }
        setErrorBanner(err.message);
      } else {
        setErrorBanner('خطا در ارسال پیام');
      }
    } finally {
      setSending(false);
    }
  };

  const handleSendGift = async (giftId: string) => {
    if (!isVipOrAdmin || sending || activeChannelMeta.isSilentObservation || isCurrentlyKicked) return;
    setSending(true);
    setErrorBanner(null);
    try {
      const res = await apiChatSendMessage(
        {
          channelId: activeChannelId,
          kind: 'gift',
          giftId,
          text: giftCaption.trim(),
        },
        walletAddress
      );
      setGiftCaption('');
      setGiftPickerOpen(false);
      setMessagesByChannel((prev) => {
        const list = prev[activeChannelId] || [];
        if (list.some((m) => m.id === res.message.id)) return prev;
        return { ...prev, [activeChannelId]: [...list, res.message] };
      });
    } catch (err) {
      if (err instanceof ChatApiError && err.moderation) {
        setMyModeration(err.moderation);
        setNowTick(Date.now());
      }
      setErrorBanner(err instanceof Error ? err.message : 'خطا در ارسال گیفت');
    } finally {
      setSending(false);
    }
  };

  const handleUploadAdminFile = async (file: File | null) => {
    if (!file || !activeChannelMeta.canUploadAdminFile || uploadingFile) return;
    if (file.size > MAX_CLIENT_FILE_BYTES) {
      setErrorBanner('حداکثر حجم مجاز برای ارسال فایل ۱۰ مگابایت است.');
      return;
    }
    setUploadingFile(true);
    setErrorBanner(null);
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('خواندن فایل ناموفق بود.'));
        reader.readAsDataURL(file);
      });
      const res = await apiChatUploadAdminFile(
        {
          channelId: activeChannelId,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          dataBase64,
          caption: draftText.trim() || undefined,
        },
        walletAddress
      );
      setDraftText('');
      setNoticeBanner(
        activeChannelMeta.isPermanent
          ? `فایل «${res.file.originalName}» به صورت دائمی روی سرور ذخیره و ارسال شد.`
          : `فایل «${res.file.originalName}» با موفقیت ارسال شد.`
      );
      setMessagesByChannel((prev) => {
        const list = prev[activeChannelId] || [];
        if (list.some((m) => m.id === res.message.id)) return prev;
        return { ...prev, [activeChannelId]: [...list, res.message] };
      });
      if (isAdmin) {
        setBootstrap((prev) =>
          prev
            ? {
                ...prev,
                adminFiles: prev.adminFiles.some((f) => f.fileId === res.file.fileId)
                  ? prev.adminFiles
                  : [res.file, ...prev.adminFiles],
              }
            : prev
        );
      }
    } catch (err) {
      if (err instanceof ChatApiError && err.moderation) {
        setMyModeration(err.moderation);
        setNowTick(Date.now());
      }
      setErrorBanner(err instanceof Error ? err.message : 'خطا در آپلود فایل روی سرور');
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleOpenDmWith = async (targetEmail: string) => {
    setErrorBanner(null);
    try {
      const res = await apiChatOpenDm(targetEmail, walletAddress);
      setShowNewDmModal(false);
      setDmSearch('');
      setBootstrap((prev) => {
        if (!prev || !res.thread) return prev;
        const exists = prev.dms.some((d) => d.id === res.thread!.id);
        return {
          ...prev,
          dms: exists ? prev.dms : [res.thread, ...prev.dms],
        };
      });
      await handleSelectChannel(res.channelId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در شروع پیام خصوصی');
    }
  };

  const handleDeleteMessage = async (messageId: string) => {
    if (!isAdmin) return;
    try {
      await apiChatDeleteMessage(messageId, walletAddress);
      setMessagesByChannel((prev) => ({
        ...prev,
        [activeChannelId]: (prev[activeChannelId] || []).filter((m) => m.id !== messageId),
      }));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در حذف پیام');
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || roomSubmitting) return;
    const trimmedName = newRoomName.trim();
    if (trimmedName.length < 2) {
      setErrorBanner('نام اتاق باید حداقل ۲ کاراکتر باشد.');
      return;
    }
    setRoomSubmitting(true);
    setErrorBanner(null);
    try {
      const res = await apiChatAdminCreateRoom(
        {
          name: trimmedName,
          description: newRoomDesc.trim(),
          access: newRoomAccess,
          permanent: newRoomAccess === 'admin' ? true : newRoomPermanent,
        },
        walletAddress
      );
      setBootstrap((prev) => (prev ? { ...prev, rooms: res.rooms } : prev));
      setShowCreateRoomModal(false);
      setNewRoomName('');
      setNewRoomDesc('');
      setNewRoomAccess('public');
      setNewRoomPermanent(false);
      setNoticeBanner(`اتاق جدید «${res.room.name}» با موفقیت ساخته شد.`);
      await handleSelectChannel(res.room.id);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در ساخت اتاق جدید');
    } finally {
      setRoomSubmitting(false);
    }
  };

  const handleDeleteRoom = async (roomId: string) => {
    if (!isAdmin || deletingRoomId) return;
    setDeletingRoomId(roomId);
    setErrorBanner(null);
    try {
      const res = await apiChatAdminDeleteRoom(roomId, walletAddress);
      setBootstrap((prev) => (prev ? { ...prev, rooms: res.rooms } : prev));
      setConfirmDeleteRoomId(null);
      setMessagesByChannel((prev) => {
        const copy = { ...prev };
        delete copy[roomId];
        return copy;
      });
      if (activeChannelId === roomId && res.rooms.length > 0) {
        await handleSelectChannel(res.rooms[0].id);
      }
      setNoticeBanner('اتاق مورد نظر و پیام‌های آن با موفقیت حذف شد.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در حذف اتاق');
    } finally {
      setDeletingRoomId(null);
    }
  };

  const handleConfirmKick = async () => {
    if (!kickDialogTarget || kickSubmitting) return;
    setKickSubmitting(true);
    setErrorBanner(null);
    try {
      const res = await apiChatAdminKick(
        {
          email: kickDialogTarget.email,
          durationMinutes: kickPermanent ? undefined : kickMinutes,
          permanent: kickPermanent,
          reason: kickReason.trim() || undefined,
        },
        walletAddress
      );
      setBootstrap((prev) => (prev ? { ...prev, directory: res.directory } : prev));
      setNoticeBanner(
        kickPermanent
          ? `کاربر ${kickDialogTarget.displayName} به صورت دائمی از چت کیک شد.`
          : `کاربر ${kickDialogTarget.displayName} به مدت ${kickMinutes} دقیقه از چت کیک شد.`
      );
      setKickDialogTarget(null);
      setKickReason('');
      setKickPermanent(false);
      setKickMinutes(60);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در کیک کردن کاربر');
    } finally {
      setKickSubmitting(false);
    }
  };

  const handleUnkickUser = async (email: string) => {
    setBusyUserEmail(email);
    setErrorBanner(null);
    try {
      const res = await apiChatAdminUnkick({ email, resetStrikes: true }, walletAddress);
      setBootstrap((prev) => (prev ? { ...prev, directory: res.directory } : prev));
      setNoticeBanner(`کیک کاربر ${email} برداشته شد و اخطارهای لینک صفر شد.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در رفع کیک');
    } finally {
      setBusyUserEmail(null);
    }
  };

  const handleSetUserTier = async (
    email: string,
    tier: 'premium' | 'free' | 'auto',
    permanent = false
  ) => {
    setBusyUserEmail(email);
    setErrorBanner(null);
    try {
      const durationDays = tierDraftDays[email] ?? 30;
      const res = await apiChatAdminSetTier(
        { email, tier, durationDays, permanent },
        walletAddress
      );
      setBootstrap((prev) => (prev ? { ...prev, directory: res.directory } : prev));
      setNoticeBanner(
        `سطح دسترسی ${email} با موفقیت به ${
          tier === 'premium' ? 'VIP' : tier === 'free' ? 'عضو عادی' : 'خودکار'
        } تغییر یافت.`
      );
      onAccessUpdated?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در ویرایش سطح دسترسی');
    } finally {
      setBusyUserEmail(null);
    }
  };

  const handleOpenUserFeatures = (u: ChatDirectoryUser) => {
    setFeatureDialogUser(u);
    setFeatureDraft({ ...(u.featureOverrides || {}) });
    setErrorBanner(null);
  };

  const handleSaveUserFeatures = async (
    overrideMap?: Partial<Record<SiteFeatureId, UserFeatureOverrideInput>>,
    replaceAll = true
  ) => {
    if (!featureDialogUser || featureSaving) return;
    setFeatureSaving(true);
    setErrorBanner(null);
    try {
      const payloadMap = overrideMap ?? featureDraft;
      const res = await apiChatAdminSetUserFeatures(
        {
          email: featureDialogUser.email,
          overrides: payloadMap,
          replaceAll,
        },
        walletAddress
      );
      setBootstrap((prev) => (prev ? { ...prev, directory: res.directory } : prev));
      setFeatureDraft({ ...res.featureOverrides });
      const updatedUser = res.directory.find(
        (u) => u.email.toLowerCase() === featureDialogUser.email.toLowerCase()
      );
      if (updatedUser) setFeatureDialogUser(updatedUser);
      setNoticeBanner(`امکانات اختصاصی ${featureDialogUser.displayName} ذخیره و بلافاصله اعمال شد.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در ذخیره امکانات کاربر');
    } finally {
      setFeatureSaving(false);
    }
  };

  const handleDownloadFile = async (file: ChatFileMeta) => {
    try {
      await apiChatDownloadAdminFile(file.fileId, file.originalName, walletAddress);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'خطا در دانلود فایل');
    }
  };

  // Directory candidates for opening new DM
  const dmCandidates = useMemo(() => {
    if (!bootstrap || !me) return [];
    const meLower = me.email.toLowerCase();
    const q = dmSearch.trim().toLowerCase();
    return bootstrap.directory.filter((u) => {
      if (u.email.toLowerCase() === meLower) return false;
      // Non-admin users (VIP & Free) can start DMs with Admins; Admins can DM ANYONE (Admin, VIP, Free)
      if (!isAdmin && u.role !== 'admin') return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q)
      );
    });
  }, [bootstrap, me, isAdmin, dmSearch]);

  // Filtered directory for Admin Users Management tab
  const filteredDirectory = useMemo(() => {
    if (!bootstrap) return [];
    const q = userSearch.trim().toLowerCase();
    if (!q) return bootstrap.directory;
    return bootstrap.directory.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
    );
  }, [bootstrap, userSearch]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="چت روم معامله‌گران"
    >
      <div className="relative flex flex-col w-full max-w-7xl h-[90vh] max-h-[860px] rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden">
        {/* Top Modal Header */}
        <header className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/90">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <MessageSquare className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-bold tracking-tight truncate">
                  چت روم زنده معامله‌گران
                </h2>
                {me?.authenticated && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                      me.role === 'admin'
                        ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30'
                        : me.role === 'vip'
                        ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30'
                        : 'bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {me.role === 'admin' && <Shield className="w-3 h-3" />}
                    {me.role === 'vip' && <Crown className="w-3 h-3" />}
                    {roleLabelFa(me.role)}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {isAuthenticated
                  ? `${me?.displayName} (${me?.email}) · پیام‌های عادی ۷ روزه و چت مدیران دائمی`
                  : 'برای ارسال پیام و عضویت در اتاق‌ها وارد حساب کاربری شوید'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isAuthenticated && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowOnlinePopover((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  title="کاربران آنلاین"
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      wsConnected ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                  <Users className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span className="font-mono-num">{onlineUsers.length}</span>
                  <span className="hidden sm:inline text-slate-500 dark:text-slate-400">آنلاین</span>
                </button>
                {showOnlinePopover && (
                  <div className="absolute left-0 mt-1.5 w-60 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-2.5 z-30">
                    <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100 dark:border-slate-800">
                      <span className="text-xs font-bold">کاربران آنلاین ({onlineUsers.length})</span>
                      <button
                        type="button"
                        onClick={() => setShowOnlinePopover(false)}
                        className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {onlineUsers.length === 0 ? (
                      <p className="text-[11px] text-slate-500 text-center py-3">
                        کاربر عمومی دیگری آنلاین نیست.
                      </p>
                    ) : (
                      <div className="max-h-48 overflow-y-auto space-y-1">
                        {onlineUsers.map((u) => (
                          <div
                            key={u.email}
                            className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-800/70 text-xs"
                          >
                            <span className="truncate font-medium">{u.displayName}</span>
                            <span
                              className={`text-[10px] font-bold shrink-0 ${
                                u.role === 'admin'
                                  ? 'text-rose-500'
                                  : u.role === 'vip'
                                  ? 'text-amber-500'
                                  : 'text-slate-400'
                              }`}
                            >
                              {roleLabelFa(u.role)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => void loadBootstrap(true)}
              disabled={loading}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
              title="به‌روزرسانی"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
              title="بستن چت روم"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Disabled / VIP-Only / Guest Gates */}
        {!isAuthenticated && (wantGuestSupport || guestSupportMode) ? (
          <GuestSupportChatView onRequestSignIn={onRequestSignIn} />
        ) : !loading && bootstrap && bootstrap.chatEnabled === false && !isAdmin ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <div className="w-16 h-16 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center mb-4">
              <Lock className="w-8 h-8 text-rose-500" />
            </div>
            <h3 className="text-lg font-bold mb-2">چت روم در حال حاضر غیرفعال است</h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md leading-relaxed">
              منوی چت روم توسط مدیر سایت خاموش شده است. پس از فعال‌سازی مجدد می‌توانید به اتاق‌ها دسترسی داشته باشید.
            </p>
            {!isAuthenticated && (
              <button
                type="button"
                onClick={() => setWantGuestSupport(true)}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
              >
                <Headphones className="w-4 h-4" />
                پیام مستقیم به مدیر / پشتیبانی (بدون ورود)
              </button>
            )}
          </div>
        ) : !loading && !isAuthenticated ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <div className="w-16 h-16 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center mb-4">
              <MessageSquare className="w-8 h-8 text-indigo-500" />
            </div>
            <h3 className="text-lg font-bold mb-2">برای ورود به چت روم، وارد حساب کاربری شوید</h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mb-6 leading-relaxed">
              اعضای ثبت‌نام‌شده به اتاق‌های عمومی دسترسی دارند. کاربران VIP علاوه بر اتاق‌های VIP به
              صندوق پیام خصوصی مدیران و گیفت‌های متحرک نیز دسترسی خواهند داشت.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={onRequestSignIn}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold shadow-sm transition-colors cursor-pointer"
              >
                ورود / ثبت‌نام در سایت
              </button>
              <button
                type="button"
                onClick={() => setWantGuestSupport(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-sm font-bold transition-colors cursor-pointer"
              >
                <Headphones className="w-4 h-4" />
                پیام به مدیر (بدون ورود)
              </button>
            </div>
          </div>
        ) : !loading &&
          (bootstrap?.chatAllowed === false ||
            (bootstrap?.chatAllowed === undefined && bootstrap?.chatVipOnly && !isVipOrAdmin)) ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <div className="w-16 h-16 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center mb-4">
              <Crown className="w-8 h-8 text-amber-500" />
            </div>
            <h3 className="text-lg font-bold mb-2">
              {bootstrap?.chatVipOnly && !isVipOrAdmin
                ? 'چت روم در حال حاضر ویژه کاربران VIP است'
                : 'دسترسی شما به چت روم محدود شده است'}
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md leading-relaxed">
              {bootstrap?.chatVipOnly && !isVipOrAdmin
                ? 'دسترسی به چت روم توسط مدیر سایت روی حالت VIP تنظیم شده است. با فعال‌سازی اشتراک VIP دسترسی شما بلافاصله باز می‌شود.'
                : 'دسترسی حساب شما به چت روم توسط مدیر سایت بسته شده است.'}
            </p>
          </div>
        ) : (
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* Sidebar: Rooms, DMs, Admin Stealth & Tools */}
            <aside className="w-64 sm:w-72 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 flex flex-col min-h-0 overflow-y-auto">
              {/* Admin Stealth Mode & Admin Views */}
              {isAdmin && (
                <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
                  <button
                    type="button"
                    onClick={handleToggleStealth}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                      stealthMode
                        ? 'bg-slate-900 dark:bg-indigo-950/60 text-indigo-200 border-indigo-500/40'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      {stealthMode ? <EyeOff className="w-3.5 h-3.5 text-indigo-400" /> : <Eye className="w-3.5 h-3.5 text-emerald-500" />}
                      {stealthMode ? 'حضور نامحسوس فعال' : 'حضور علنی در چت'}
                    </span>
                    <span className="text-[10px] opacity-80">{stealthMode ? 'مخفی' : 'آشکار'}</span>
                  </button>

                  <div className="grid grid-cols-3 gap-1">
                    <button
                      type="button"
                      onClick={() => setActiveSection('users')}
                      className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer ${
                        activeSection === 'users'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" />
                      <span>کاربران و کیک</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveSection('history')}
                      className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer ${
                        activeSection === 'history'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <History className="w-3.5 h-3.5" />
                      <span>تاریخچه</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveSection('files')}
                      className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer ${
                        activeSection === 'files'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <FolderArchive className="w-3.5 h-3.5" />
                      <span>فایل سرور ({bootstrap?.adminFiles.length || 0})</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Admin-Only Guest Support Inbox (No-Login Messages) */}
              {isAdmin && (
                <div className="p-3 border-b border-emerald-500/25 bg-emerald-500/5 space-y-1.5">
                  <div className="px-2 pt-0.5 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                      <Headphones className="w-3.5 h-3.5" />
                      پشتیبانی مهمان‌ها (بدون ورود)
                    </span>
                    {totalSupportUnread > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold font-mono-num">
                        {totalSupportUnread}
                      </span>
                    )}
                  </div>

                  {(bootstrap?.supportThreads || []).length === 0 ? (
                    <p className="px-2 py-1.5 text-[10.5px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      پیام‌های کاربرانی که بدون ورود از صفحه لاگین پیام می‌دهند، به‌صورت زنده اینجا می‌آید و به ربات پشتیبانی تلگرام هم اطلاع داده می‌شود.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {(bootstrap?.supportThreads || []).map((st) => {
                        const isActive = activeSection === 'chat' && activeChannelId === st.id;
                        return (
                          <div key={st.id} className="group flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleSelectChannel(st.id)}
                              className={`flex-1 min-w-0 text-right px-2.5 py-2 rounded-xl transition-colors cursor-pointer ${
                                isActive
                                  ? 'bg-emerald-600 text-white shadow-sm'
                                  : 'bg-white/70 dark:bg-slate-900/70 hover:bg-emerald-500/15 text-slate-700 dark:text-slate-200 border border-emerald-500/20'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className={`w-2 h-2 rounded-full shrink-0 ${
                                      st.guestOnline
                                        ? isActive
                                          ? 'bg-white'
                                          : 'bg-emerald-500'
                                        : 'bg-slate-400/60'
                                    }`}
                                    title={st.guestOnline ? 'کاربر آنلاین است' : 'آفلاین'}
                                  />
                                  <span className="text-xs font-bold truncate">{st.guestName}</span>
                                </span>
                                {st.unreadForAdmin > 0 ? (
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold font-mono-num shrink-0 ${
                                      isActive
                                        ? 'bg-white/25 text-white'
                                        : 'bg-emerald-600 text-white'
                                    }`}
                                  >
                                    {st.unreadForAdmin}
                                  </span>
                                ) : (
                                  <span
                                    className={`text-[9px] font-mono-num shrink-0 ${
                                      isActive ? 'text-emerald-100' : 'text-slate-400'
                                    }`}
                                  >
                                    #{st.guestId.slice(-4)}
                                  </span>
                                )}
                              </div>
                              <p
                                className={`text-[10px] truncate mt-0.5 ${
                                  isActive ? 'text-emerald-50' : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {st.lastMessagePreview || 'در انتظار پیام...'}
                              </p>
                            </button>
                            <button
                              type="button"
                              disabled={deletingSupportGuestId === st.guestId}
                              onClick={() => void handleDeleteSupportThread(st.guestId)}
                              title="حذف گفت‌وگوی مهمان"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-500/10 opacity-70 group-hover:opacity-100 transition-colors cursor-pointer shrink-0 disabled:opacity-40"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Rooms List */}
              <div className="p-3 space-y-1">
                <div className="px-2 pb-1 text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
                  <span>اتاق‌های گفتگو</span>
                  {isAdmin ? (
                    <button
                      type="button"
                      onClick={() => setShowCreateRoomModal(true)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-600/10 hover:bg-indigo-600/20 text-indigo-600 dark:text-indigo-400 text-[10px] font-bold transition-colors cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      اتاق جدید
                    </button>
                  ) : (
                    <span className="text-[10px] font-normal">حذف ۷ روزه</span>
                  )}
                </div>

                {(bootstrap?.rooms || []).map((room) => {
                  const isActive = activeSection === 'chat' && activeChannelId === room.id;
                  const canDelete = isAdmin && (bootstrap?.rooms.length || 0) > 1;
                  const isConfirmingDelete = confirmDeleteRoomId === room.id;
                  return (
                    <div key={room.id} className="group space-y-1">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleSelectChannel(room.id)}
                          className={`flex-1 min-w-0 flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-right text-xs transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-indigo-600 text-white font-bold shadow-sm'
                              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800/80 font-medium'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            {room.access === 'admin' ? (
                              <Shield className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-white' : 'text-rose-500'}`} />
                            ) : room.access === 'vip' ? (
                              <Crown className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-amber-200' : 'text-amber-500'}`} />
                            ) : (
                              <Hash className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-indigo-200' : 'text-slate-400'}`} />
                            )}
                            <span className="truncate">{room.name}</span>
                          </span>
                          <span className="flex items-center gap-1 shrink-0">
                            {(unreadByChannel[room.id] || 0) > 0 && !isActive && (
                              <span className="px-1.5 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-bold font-mono-num">
                                {unreadByChannel[room.id]}
                              </span>
                            )}
                            {room.permanent && (
                              <span
                                className={`text-[9px] px-1.5 py-0.5 rounded font-bold shrink-0 ${
                                  isActive
                                    ? 'bg-white/20 text-white'
                                    : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                دائمی
                              </span>
                            )}
                          </span>
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDeleteRoomId(isConfirmingDelete ? null : room.id)
                            }
                            title={`حذف اتاق «${room.name}»`}
                            className={`p-1.5 rounded-lg transition-colors cursor-pointer shrink-0 ${
                              isConfirmingDelete
                                ? 'bg-rose-600 text-white'
                                : 'text-slate-400 hover:text-rose-600 hover:bg-rose-500/10 opacity-70 group-hover:opacity-100'
                            }`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {isConfirmingDelete && (
                        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-[10px]">
                          <span className="text-rose-700 dark:text-rose-300 font-semibold truncate">
                            حذف اتاق و پیام‌ها؟
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={deletingRoomId === room.id}
                              onClick={() => void handleDeleteRoom(room.id)}
                              className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer disabled:opacity-50"
                            >
                              {deletingRoomId === room.id ? '...' : 'حذف'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRoomId(null)}
                              className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
                            >
                              لغو
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Show locked VIP rooms teaser for regular members */}
                {me?.role === 'member' && (
                  <div className="mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-1">
                    <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs text-slate-400 dark:text-slate-500 bg-slate-100/70 dark:bg-slate-900/60 select-none">
                      <span className="flex items-center gap-2 truncate">
                        <Lock className="w-3.5 h-3.5 text-amber-500/70 shrink-0" />
                        <span className="truncate">اتاق‌های VIP و گیفت‌ها</span>
                      </span>
                      <span className="text-[10px] font-bold text-amber-500">VIP</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Private DM Inbox (All Authenticated Users -> Admins; Admins -> Everyone) */}
              {isAuthenticated && (
                <div className="p-3 pt-1 border-t border-slate-200/70 dark:border-slate-800 space-y-1.5">
                  <div className="px-2 pt-1 flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5" />
                      {isAdmin ? 'صندوق پیام خصوصی' : 'پیام و فایل به مدیر'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowNewDmModal(true)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-600/10 hover:bg-indigo-600/20 text-indigo-600 dark:text-indigo-400 text-[10px] font-bold transition-colors cursor-pointer"
                    >
                      <UserPlus className="w-3 h-3" />
                      جدید
                    </button>
                  </div>

                  {(bootstrap?.dms || []).length === 0 ? (
                    <p className="px-2 py-2 text-[11px] text-slate-400 dark:text-slate-500">
                      {isAdmin
                        ? 'هنوز پیام خصوصی ندارید. برای شروع با هر کاربر دکمه «جدید» را بزنید.'
                        : 'برای ارسال پیام خصوصی یا فایل به مدیران سایت، دکمه «جدید» را بزنید.'}
                    </p>
                  ) : (
                    (bootstrap?.dms || []).map((dm) => {
                      const other = dm.participants.find(
                        (p) => p.email.toLowerCase() !== (me?.email || '').toLowerCase()
                      );
                      const isActive = activeSection === 'chat' && activeChannelId === dm.id;
                      return (
                        <button
                          key={dm.id}
                          type="button"
                          onClick={() => void handleSelectChannel(dm.id)}
                          className={`w-full text-right px-2.5 py-2 rounded-xl transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-indigo-600 text-white shadow-sm'
                              : 'hover:bg-slate-200/70 dark:hover:bg-slate-800/80 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-xs font-bold truncate">
                              {other?.displayName || 'کاربر'}
                            </span>
                            <span className="flex items-center gap-1 shrink-0">
                              {(unreadByChannel[dm.id] || 0) > 0 && !isActive && (
                                <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold font-mono-num">
                                  {unreadByChannel[dm.id]}
                                </span>
                              )}
                              {dm.isAdminToAdmin ? (
                                <span
                                  className={`text-[9px] px-1.5 py-0.5 rounded font-bold shrink-0 ${
                                    isActive
                                      ? 'bg-white/20 text-white'
                                      : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  دائمی · فایل
                                </span>
                              ) : (
                                <span
                                  className={`text-[9px] font-semibold shrink-0 ${
                                    isActive
                                      ? 'text-indigo-100'
                                      : other?.role === 'admin'
                                      ? 'text-rose-500'
                                      : other?.role === 'vip'
                                      ? 'text-amber-500'
                                      : 'text-slate-500'
                                  }`}
                                >
                                  {other?.role === 'admin'
                                    ? 'مدیر · فایل'
                                    : other?.role === 'vip'
                                    ? 'VIP'
                                    : 'رایگان'}
                                </span>
                              )}
                            </span>
                          </div>
                          <p
                            className={`text-[10px] truncate mt-0.5 ${
                              isActive ? 'text-indigo-100' : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {dm.lastMessagePreview}
                          </p>
                        </button>
                      );
                    })
                  )}
                </div>
              )}

              {/* Admin Silent Surveillance of ALL Private DMs */}
              {isAdmin && (bootstrap?.adminObservedDms.length || 0) > 0 && (
                <div className="p-3 pt-1 border-t border-slate-200/70 dark:border-slate-800 space-y-1.5">
                  <div className="px-2 pt-1 text-[11px] font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                    <EyeOff className="w-3.5 h-3.5" />
                    نظارت نامحسوس چت‌های خصوصی
                  </div>
                  {(bootstrap?.adminObservedDms || []).map((dm) => {
                    const names = dm.participants.map((p) => p.displayName).join(' ↔ ');
                    const isActive = activeSection === 'chat' && activeChannelId === dm.id;
                    return (
                      <button
                        key={dm.id}
                        type="button"
                        onClick={() => void handleSelectChannel(dm.id)}
                        className={`w-full text-right px-2.5 py-2 rounded-xl transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-rose-600 text-white shadow-sm'
                            : 'hover:bg-rose-500/10 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <div className="text-[11px] font-bold truncate">{names}</div>
                        <p
                          className={`text-[10px] truncate mt-0.5 ${
                            isActive ? 'text-rose-100' : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {dm.lastMessagePreview}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </aside>

            {/* Right / Main Workspace Panel */}
            <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-white dark:bg-slate-950">
              {/* Alerts / Notices */}
              {errorBanner && (
                <div className="shrink-0 mx-4 mt-3 px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-medium">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    {errorBanner}
                  </span>
                  <button
                    type="button"
                    onClick={() => setErrorBanner(null)}
                    className="p-1 hover:bg-rose-500/20 rounded cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {noticeBanner && (
                <div className="shrink-0 mx-4 mt-3 px-3.5 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-medium">
                    <Check className="w-4 h-4 shrink-0" />
                    {noticeBanner}
                  </span>
                  <button
                    type="button"
                    onClick={() => setNoticeBanner(null)}
                    className="p-1 hover:bg-emerald-500/20 rounded cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* ---------------- VIEW 1: LIVE CHAT STREAM ---------------- */}
              {activeSection === 'chat' && (
                <>
                  {/* Channel Header */}
                  <div className="shrink-0 px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold truncate flex items-center gap-2">
                        <span>{activeChannelMeta.title}</span>
                        {activeChannelMeta.isSilentObservation && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-rose-500/10 text-rose-600 dark:text-rose-400">
                            حالت مشاهده نامحسوس
                          </span>
                        )}
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {activeChannelMeta.subtitle}
                      </p>
                    </div>
                    <div className="shrink-0 flex items-center gap-1.5 text-[11px] font-semibold">
                      {isAdmin && activeChannelMeta.dmPeerUser && (
                        <button
                          type="button"
                          onClick={() => handleOpenUserFeatures(activeChannelMeta.dmPeerUser!)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold transition-colors cursor-pointer"
                          title="باز و بسته کردن تک‌تک امکانات سایت برای این کاربر"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          <span>امکانات کاربر</span>
                          {Object.keys(activeChannelMeta.dmPeerUser.featureOverrides || {}).length > 0 && (
                            <span className="px-1 py-0.2 rounded bg-white/20 text-[10px] font-mono-num">
                              {Object.keys(activeChannelMeta.dmPeerUser.featureOverrides || {}).length}
                            </span>
                          )}
                        </button>
                      )}
                      {activeChannelMeta.isPermanent ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                          <InfinityIcon className="w-3.5 h-3.5" />
                          دائمی (بدون انقضا)
                        </span>
                      ) : activeChannelMeta.isSupport ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                          <Headphones className="w-3.5 h-3.5" />
                          پشتیبانی مهمان (۳۰ روزه)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800">
                          <Clock className="w-3.5 h-3.5" />
                          حذف خودکار ۷ روزه
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Message Feed */}
                  <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
                    {loadingChannel && activeMessages.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-xs text-slate-400">
                        در حال دریافت پیام‌ها...
                      </div>
                    ) : activeMessages.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-center text-slate-400 dark:text-slate-500 py-10">
                        <MessageSquare className="w-10 h-10 mb-2 opacity-30" />
                        <p className="text-xs font-medium">هنوز پیامی در این بخش ارسال نشده است.</p>
                        <p className="text-[11px] mt-1 opacity-80">
                          اولین پیام را بنویسید یا از ایموجی‌های متحرک استفاده کنید.
                        </p>
                      </div>
                    ) : (
                      activeMessages.map((msg) => {
                        const isMine =
                          me?.email && msg.senderEmail.toLowerCase() === me.email.toLowerCase();
                        const giftDef = msg.giftId ? ANIMATED_GIFT_MAP.get(msg.giftId) : undefined;
                        return (
                          <div
                            key={msg.id}
                            className={`group flex flex-col ${isMine ? 'items-start' : 'items-end'}`}
                          >
                            <div
                              className={`max-w-[85%] sm:max-w-[74%] rounded-2xl px-3.5 py-2.5 border transition-colors ${
                                msg.kind === 'gift' && giftDef
                                  ? `bg-gradient-to-br ${giftDef.gradientClass} ${giftDef.borderClass} chat-gift-shimmer`
                                  : isMine
                                  ? 'bg-indigo-600/10 dark:bg-indigo-500/15 border-indigo-500/25'
                                  : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                              }`}
                            >
                              {/* Sender Row */}
                              <div className="flex items-center justify-between gap-3 mb-1">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="text-xs font-bold truncate">
                                    {msg.senderName}
                                  </span>
                                  <span
                                    className={`text-[10px] font-bold px-1.5 py-0.2 rounded ${
                                      msg.senderRole === 'admin'
                                        ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                                        : msg.senderRole === 'vip'
                                        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                        : 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                                    }`}
                                  >
                                    {roleLabelFa(msg.senderRole)}
                                  </span>
                                  <span className="text-[10px] text-slate-400 font-mono-num">
                                    {formatTimeShort(msg.createdAtMs)}
                                  </span>
                                </div>

                                {/* Admin Quick Hover Controls */}
                                {isAdmin && (
                                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                    {msg.senderRole !== 'admin' && msg.senderRole !== 'guest' && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setKickDialogTarget({
                                            email: msg.senderEmail,
                                            displayName: msg.senderName,
                                          });
                                          setKickPermanent(false);
                                          setKickMinutes(60);
                                          setKickReason('');
                                        }}
                                        className="p-1 rounded hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 cursor-pointer"
                                        title="کیک کردن کاربر"
                                      >
                                        <Ban className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteMessage(msg.id)}
                                      className="p-1 rounded hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 cursor-pointer"
                                      title="حذف پیام"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}
                              </div>

                              {/* Body by Kind */}
                              {msg.kind === 'gift' && giftDef ? (
                                <div className="flex items-center gap-3 py-1">
                                  <div className="w-12 h-12 rounded-xl bg-white/70 dark:bg-slate-950/60 border border-white/50 dark:border-slate-700/70 flex items-center justify-center relative shrink-0 shadow-sm">
                                    <span className="text-2xl chat-gift-float select-none">
                                      {giftDef.symbol}
                                    </span>
                                    <span className="absolute -top-1 -right-1 text-xs chat-emoji-pulse select-none">
                                      {giftDef.accentSymbol}
                                    </span>
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span className="text-xs font-extrabold">{giftDef.title}</span>
                                      <span className="text-[9px] font-mono-num font-bold tracking-wider px-1.5 py-0.5 rounded bg-slate-900/10 dark:bg-white/10">
                                        {giftDef.badgeText}
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                                      {msg.text
                                        ? renderMessageTextWithEmojis(msg.text)
                                        : giftDef.subtitle}
                                    </p>
                                  </div>
                                </div>
                              ) : msg.kind === 'file' && msg.file ? (
                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <div className="w-9 h-9 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                                        <FileText className="w-4.5 h-4.5" />
                                      </div>
                                      <div className="min-w-0">
                                        <div className="text-xs font-bold truncate">
                                          {msg.file.originalName}
                                        </div>
                                        <div className="text-[10px] text-slate-500 font-mono-num">
                                          {formatBytes(msg.file.sizeBytes)}
                                          {msg.expiresAtMs === null ? ' · ذخیره دائمی روی سرور' : ' · فایل ضمیمه'}
                                        </div>
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => void handleDownloadFile(msg.file!)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold shrink-0 transition-colors cursor-pointer"
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                      دانلود
                                    </button>
                                  </div>
                                  {msg.text && !msg.text.startsWith('فایل ارسال شد:') && (
                                    <p className="text-xs leading-relaxed whitespace-pre-wrap break-words">
                                      {renderMessageTextWithEmojis(msg.text)}
                                    </p>
                                  )}
                                </div>
                              ) : (
                                <p className="text-xs sm:text-[13px] leading-relaxed whitespace-pre-wrap break-words">
                                  {renderMessageTextWithEmojis(msg.text)}
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={messagesEndRef} />
                  </div>

                  {/* Composer Area */}
                  <div className="shrink-0 border-t border-slate-200 dark:border-slate-800 p-3 bg-slate-50/70 dark:bg-slate-900/70">
                    {isCurrentlyKicked ? (
                      <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">
                        <div className="flex items-center gap-2.5">
                          <ShieldAlert className="w-5 h-5 shrink-0" />
                          <div>
                            <div className="font-bold">
                              {myModeration?.permanentKick
                                ? 'دسترسی شما به چت به صورت دائمی مسدود شده است.'
                                : `شما به مدت ${formatRemaining(
                                    myModeration?.kickedUntilMs ?? null,
                                    nowTick
                                  )} دیگر از چت کیک هستید.`}
                            </div>
                            {myModeration?.kickReason && (
                              <div className="text-[11px] opacity-85 mt-0.5">
                                دلیل: {myModeration.kickReason}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : activeChannelMeta.isSilentObservation ? (
                      <div className="px-4 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                        <EyeOff className="w-4 h-4 shrink-0" />
                        <span>
                          در حال نظارت نامحسوس بر گفت‌وگوی خصوصی دیگر کاربران هستید؛ ارسال پیام در
                          این حالت غیرفعال است تا حضور شما مخفی بماند.
                        </span>
                      </div>
                    ) : (
                      <div className="relative space-y-2">
                        {/* Animated Emoji Popover */}
                        {emojiPickerOpen && (
                          <div className="absolute bottom-full mb-2 right-0 w-72 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-3 z-20">
                            <div className="flex items-center justify-between mb-2">
                              <span className="text-xs font-bold">ایموجی‌های متحرک</span>
                              <button
                                type="button"
                                onClick={() => setEmojiPickerOpen(false)}
                                className="text-slate-400 hover:text-slate-600 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <div className="grid grid-cols-4 gap-1.5">
                              {ANIMATED_EMOJIS.map((em) => (
                                <button
                                  key={em.id}
                                  type="button"
                                  onClick={() => {
                                    setDraftText((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}[[emoji:${em.id}]] `);
                                  }}
                                  className="flex flex-col items-center justify-center gap-1 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                                >
                                  <span className={`text-xl ${em.animClass}`}>{em.symbol}</span>
                                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                                    {em.label}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* VIP / Admin Animated Gifts Popover */}
                        {giftPickerOpen && (
                          <div className="absolute bottom-full mb-2 right-0 sm:right-10 w-80 sm:w-96 rounded-xl border border-amber-400/40 bg-white dark:bg-slate-900 shadow-2xl p-3 z-20">
                            <div className="flex items-center justify-between mb-2">
                              <span className="text-xs font-bold flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                                <Gift className="w-4 h-4" />
                                گیفت‌های متحرک ویژه VIP و مدیران
                              </span>
                              <button
                                type="button"
                                onClick={() => setGiftPickerOpen(false)}
                                className="text-slate-400 hover:text-slate-600 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            {!isVipOrAdmin ? (
                              <div className="py-5 px-3 text-center space-y-2">
                                <Lock className="w-7 h-7 mx-auto text-amber-500" />
                                <p className="text-xs font-bold">
                                  گیفت‌های متحرک فقط برای کاربران VIP و مدیران فعال است.
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  با فعال‌سازی اشتراک VIP، این بخش به صورت خودکار برای شما باز می‌شود.
                                </p>
                              </div>
                            ) : (
                              <>
                                <input
                                  type="text"
                                  value={giftCaption}
                                  onChange={(e) => setGiftCaption(e.target.value)}
                                  maxLength={120}
                                  placeholder="متن کوتاه همراه گیفت (اختیاری)..."
                                  className="w-full mb-2.5 px-2.5 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:border-amber-500"
                                />
                                <div className="grid grid-cols-2 gap-2 max-h-60 overflow-y-auto">
                                  {ANIMATED_GIFTS.map((gift) => (
                                    <button
                                      key={gift.id}
                                      type="button"
                                      disabled={sending}
                                      onClick={() => void handleSendGift(gift.id)}
                                      className={`flex items-center gap-2 p-2 rounded-xl border text-right bg-gradient-to-br ${gift.gradientClass} ${gift.borderClass} hover:scale-[1.02] transition-transform cursor-pointer disabled:opacity-50`}
                                    >
                                      <span className="text-2xl chat-gift-float shrink-0">
                                        {gift.symbol}
                                      </span>
                                      <div className="min-w-0">
                                        <div className="text-[11px] font-bold truncate">
                                          {gift.title}
                                        </div>
                                        <div className="text-[9px] text-slate-600 dark:text-slate-300 truncate">
                                          {gift.subtitle}
                                        </div>
                                      </div>
                                    </button>
                                  ))}
                                </div>
                              </>
                            )}
                          </div>
                        )}

                        {/* Policy hint */}
                        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400 px-1">
                          <span>
                            {activeChannelMeta.canUploadAdminFile
                              ? isAdmin
                                ? 'دسترسی مدیر · امکان ارسال متن، ایموجی، گیفت و فایل (حداکثر ۱۰ مگابایت)'
                                : 'گفت‌وگو با مدیر سایت · امکان ارسال متن و فایل به مدیر (حداکثر ۱۰ مگابایت)'
                              : 'فقط متن مجاز است (ارسال فایل فقط در پیام خصوصی با مدیر) · ارسال لینک ممنوع'}
                          </span>
                          {!isAdmin && (myModeration?.linkViolations ?? 0) > 0 && (
                            <span className="text-amber-600 dark:text-amber-400 font-bold shrink-0">
                              اخطار لینک: {myModeration?.linkViolations}/3
                            </span>
                          )}
                        </div>

                        {/* Input Form */}
                        <form onSubmit={handleSendText} className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEmojiPickerOpen((v) => !v);
                              setGiftPickerOpen(false);
                            }}
                            className={`p-2.5 rounded-xl border transition-colors cursor-pointer shrink-0 ${
                              emojiPickerOpen
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                            title="ایموجی متحرک"
                          >
                            <Smile className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setGiftPickerOpen((v) => !v);
                              setEmojiPickerOpen(false);
                            }}
                            className={`p-2.5 rounded-xl border transition-colors cursor-pointer shrink-0 ${
                              giftPickerOpen
                                ? 'bg-amber-500 text-white border-amber-500'
                                : isVipOrAdmin
                                ? 'bg-white dark:bg-slate-950 border-amber-400/50 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10'
                                : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-400'
                            }`}
                            title={
                              isVipOrAdmin
                                ? 'گیفت‌های متحرک VIP'
                                : 'گیفت‌های متحرک (مخصوص VIP و مدیران)'
                            }
                          >
                            <Gift className="w-4 h-4" />
                          </button>

                          {activeChannelMeta.canUploadAdminFile && (
                            <>
                              <input
                                ref={fileInputRef}
                                type="file"
                                className="hidden"
                                onChange={(e) =>
                                  void handleUploadAdminFile(e.target.files?.[0] || null)
                                }
                              />
                              <button
                                type="button"
                                disabled={uploadingFile}
                                onClick={() => fileInputRef.current?.click()}
                                className={`p-2.5 rounded-xl border transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
                                  isAdmin
                                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20'
                                    : 'border-indigo-500/40 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/20'
                                }`}
                                title={
                                  isAdmin
                                    ? 'ارسال فایل (حداکثر ۱۰ مگابایت)'
                                    : 'ارسال فایل به مدیر سایت (حداکثر ۱۰ مگابایت)'
                                }
                              >
                                <Paperclip className="w-4 h-4" />
                              </button>
                            </>
                          )}

                          <input
                            type="text"
                            value={draftText}
                            onChange={(e) => setDraftText(e.target.value)}
                            maxLength={1200}
                            placeholder={
                              uploadingFile
                                ? 'در حال آپلود فایل روی سرور...'
                                : 'پیام متنی خود را بنویسید...'
                            }
                            className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:border-indigo-500"
                          />

                          <button
                            type="submit"
                            disabled={sending || !draftText.trim()}
                            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow-sm transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">ارسال</span>
                          </button>
                        </form>
                      </div>
                    )}
                  </div>
                </>
              )}

              {/* ---------------- VIEW 2: ADMIN USERS, KICK & TIER EDITOR ---------------- */}
              {activeSection === 'users' && isAdmin && (
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="shrink-0 px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold">مدیریت کاربران، کیک و ویرایش سطح دسترسی</h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        تغییر سطح دسترسی VIP/عادی بلافاصله در کل سایت و چت روم همگام‌سازی می‌شود.
                      </p>
                    </div>
                    <div className="relative w-full sm:w-64">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={userSearch}
                        onChange={(e) => setUserSearch(e.target.value)}
                        placeholder="جستجوی نام یا ایمیل..."
                        className="w-full pr-8 pl-3 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                    {filteredDirectory.map((u: ChatDirectoryUser) => {
                      const kickedActive =
                        u.permanentKick || Boolean(u.kickedUntilMs && u.kickedUntilMs > nowTick);
                      const isBusy = busyUserEmail === u.email;
                      return (
                        <div
                          key={u.email}
                          className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-bold">{u.displayName}</span>
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                  u.role === 'admin'
                                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                                    : u.role === 'vip'
                                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                    : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {roleLabelFa(u.role)}
                              </span>
                              {u.linkViolations > 0 && (
                                <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                                  تخلف لینک: {u.linkViolations}/3
                                </span>
                              )}
                              {kickedActive && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-600 text-white">
                                  {u.permanentKick
                                    ? 'کیک دائمی'
                                    : `کیک تا ${formatDateTime(u.kickedUntilMs || 0)}`}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono-num truncate">
                              {u.email}
                            </div>
                          </div>

                          {/* Actions */}
                          {u.role === 'admin' ? (
                            <div className="flex items-center gap-2 shrink-0">
                              {u.email.toLowerCase() !== (me?.email || '').toLowerCase() && (
                                <button
                                  type="button"
                                  onClick={() => void handleOpenDmWith(u.email)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold cursor-pointer"
                                >
                                  <Mail className="w-3.5 h-3.5" />
                                  چت دائمی مدیران
                                </button>
                              )}
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <input
                                type="number"
                                min={1}
                                max={3650}
                                value={tierDraftDays[u.email] ?? 30}
                                onChange={(e) =>
                                  setTierDraftDays((prev) => ({
                                    ...prev,
                                    [u.email]: Math.max(1, Number(e.target.value) || 30),
                                  }))
                                }
                                title="مدت اشتراک VIP (روز)"
                                className="w-16 px-2 py-1 rounded-lg text-[11px] font-mono-num border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                              />
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleSetUserTier(u.email, 'premium', false)}
                                className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                ارتقا به VIP
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleSetUserTier(u.email, 'free', false)}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-200/80 dark:bg-slate-800 hover:bg-slate-300/70 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                عضو عادی
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleSetUserTier(u.email, 'auto', false)}
                                className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                              >
                                خودکار
                              </button>

                              <button
                                type="button"
                                onClick={() => handleOpenUserFeatures(u)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-purple-600/12 hover:bg-purple-600/20 text-purple-700 dark:text-purple-300 border border-purple-500/30 text-[11px] font-bold cursor-pointer"
                                title="باز و بسته کردن جداگانه امکانات سایت برای این کاربر"
                              >
                                <SlidersHorizontal className="w-3.5 h-3.5" />
                                <span>امکانات</span>
                                {Object.keys(u.featureOverrides || {}).length > 0 && (
                                  <span className="px-1 rounded bg-purple-600 text-white text-[10px] font-mono-num">
                                    {Object.keys(u.featureOverrides || {}).length}
                                  </span>
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={() => void handleOpenDmWith(u.email)}
                                className="px-2.5 py-1.5 rounded-lg bg-indigo-600/10 hover:bg-indigo-600/20 text-indigo-600 dark:text-indigo-400 text-[11px] font-bold cursor-pointer"
                              >
                                پیام خصوصی
                              </button>

                              {kickedActive ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleUnkickUser(u.email)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                >
                                  <UserCheck className="w-3.5 h-3.5" />
                                  رفع کیک
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setKickDialogTarget({
                                      email: u.email,
                                      displayName: u.displayName,
                                    });
                                    setKickPermanent(false);
                                    setKickMinutes(60);
                                    setKickReason('');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600/10 hover:bg-rose-600/20 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-[11px] font-bold cursor-pointer"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                  کیک
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* ---------------- VIEW 3: ADMIN CHAT HISTORY & AUDIT LOG ---------------- */}
              {activeSection === 'history' && isAdmin && (
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="shrink-0 px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold">
                        تاریخچه کامل چت و رویدادها ({historyTotal})
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        ثبت کامل پیام‌ها، اخطارهای لینک، کیک‌ها، تغییرات سطح دسترسی و فایل‌های مدیران
                      </p>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <select
                        value={historyType}
                        onChange={(e) => setHistoryType(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                      >
                        <option value="all">همه رویدادها</option>
                        <option value="message">پیام‌ها</option>
                        <option value="link_warning">اخطار لینک</option>
                        <option value="kick">کیک</option>
                        <option value="unkick">رفع کیک</option>
                        <option value="tier_change">تغییر سطح دسترسی</option>
                        <option value="feature_override">امکانات اختصاصی کاربر</option>
                        <option value="file_upload">آپلود فایل</option>
                        <option value="message_deleted">حذف پیام</option>
                        <option value="room_created">ساخت اتاق</option>
                        <option value="room_deleted">حذف اتاق</option>
                      </select>
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={historyQuery}
                          onChange={(e) => setHistoryQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void loadAdminHistory(historyQuery, historyType);
                          }}
                          placeholder="جستجو در تاریخچه..."
                          className="w-44 px-2.5 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => void loadAdminHistory(historyQuery, historyType)}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer"
                        >
                          جستجو
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto p-4 space-y-2">
                    {historyLoading ? (
                      <div className="text-center py-10 text-xs text-slate-400">
                        در حال بارگذاری تاریخچه...
                      </div>
                    ) : historyItems.length === 0 ? (
                      <div className="text-center py-10 text-xs text-slate-400">
                        موردی یافت نشد.
                      </div>
                    ) : (
                      historyItems.map((h) => (
                        <div
                          key={h.id}
                          className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                  h.eventType === 'kick' || h.eventType === 'link_warning'
                                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                                    : h.eventType === 'tier_change'
                                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                    : h.eventType === 'feature_override'
                                    ? 'bg-purple-500/15 text-purple-600 dark:text-purple-400'
                                    : h.eventType === 'file_upload'
                                    ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400'
                                    : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {h.eventType}
                              </span>
                              <span className="font-bold">{h.actorName}</span>
                              <span className="text-[10px] text-slate-400 font-mono-num">
                                ({h.actorEmail})
                              </span>
                              <span className="text-[10px] text-indigo-500 font-semibold">
                                {h.channelLabel}
                              </span>
                            </div>
                            <p className="text-slate-700 dark:text-slate-300 break-words">
                              {h.summary}
                            </p>
                          </div>
                          <span className="text-[10px] text-slate-400 font-mono-num shrink-0">
                            {formatDateTime(h.createdAtMs)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* ---------------- VIEW 4: ADMIN PERMANENT SERVER FILES VAULT ---------------- */}
              {activeSection === 'files' && isAdmin && (
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="shrink-0 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-sm font-bold">مخزن دائمی فایل‌های مدیران روی سرور</h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      فایل‌های ارسال‌شده در اتاق مدیران و چت خصوصی بین مدیران بدون محدودیت زمانی
                      روی سرور نگهداری می‌شوند.
                    </p>
                  </div>
                  <div className="flex-1 overflow-y-auto p-4 space-y-2">
                    {(bootstrap?.adminFiles || []).length === 0 ? (
                      <div className="text-center py-12 text-xs text-slate-400">
                        هنوز فایلی بین مدیران ارسال نشده است. در اتاق مدیران یا چت خصوصی مدیران
                        دکمه سنجاق (پیوست) را بزنید.
                      </div>
                    ) : (
                      (bootstrap?.adminFiles || []).map((f) => (
                        <div
                          key={f.fileId}
                          className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                              <FileText className="w-5 h-5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-bold truncate">{f.originalName}</div>
                              <div className="text-[11px] text-slate-500 flex items-center gap-2 flex-wrap">
                                <span className="font-mono-num">{formatBytes(f.sizeBytes)}</span>
                                <span>·</span>
                                <span>ارسال توسط {f.uploadedByName}</span>
                                <span>·</span>
                                <span className="font-mono-num">
                                  {formatDateTime(f.uploadedAtMs)}
                                </span>
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleDownloadFile(f)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shrink-0 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            دانلود
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </main>
          </div>
        )}

        {/* Sub-Modal: Start New Private DM */}
        {showNewDmModal && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/60 p-4">
            <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-2xl space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold">
                  {isAdmin ? 'شروع پیام خصوصی (همه کاربران و مدیران)' : 'شروع پیام خصوصی و ارسال فایل به مدیر سایت'}
                </h4>
                <button
                  type="button"
                  onClick={() => setShowNewDmModal(false)}
                  className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <input
                type="text"
                value={dmSearch}
                onChange={(e) => setDmSearch(e.target.value)}
                placeholder="جستجوی نام یا ایمیل..."
                className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:border-indigo-500"
              />
              <div className="max-h-64 overflow-y-auto space-y-1.5">
                {dmCandidates.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-6">
                    کاربر واجد شرایطی برای پیام خصوصی یافت نشد.
                  </p>
                ) : (
                  dmCandidates.map((u) => (
                    <button
                      key={u.email}
                      type="button"
                      onClick={() => void handleOpenDmWith(u.email)}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-indigo-500/10 text-right transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold truncate">{u.displayName}</div>
                        <div className="text-[10px] text-slate-500 font-mono-num truncate">
                          {u.email}
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded shrink-0 ${
                          u.role === 'admin'
                            ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                            : u.role === 'vip'
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {u.role === 'admin'
                          ? isAdmin
                            ? 'مدیر · دائمی'
                            : 'مدیر · فایل'
                          : u.role === 'vip'
                          ? 'VIP'
                          : 'رایگان'}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* Sub-Modal: Admin Kick / Timed Kick Dialog */}
        {kickDialogTarget && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/60 p-4">
            <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-2xl space-y-3.5">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold flex items-center gap-1.5 text-rose-600 dark:text-rose-400">
                  <Ban className="w-4 h-4" />
                  کیک کاربر: {kickDialogTarget.displayName}
                </h4>
                <button
                  type="button"
                  onClick={() => setKickDialogTarget(null)}
                  className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setKickPermanent(false)}
                  className={`py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                    !kickPermanent
                      ? 'bg-amber-500 text-white border-amber-500'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  کیک زمان‌دار
                </button>
                <button
                  type="button"
                  onClick={() => setKickPermanent(true)}
                  className={`py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                    kickPermanent
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  کیک دائمی
                </button>
              </div>

              {!kickPermanent && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {[
                      { label: '۱۵ دقیقه', mins: 15 },
                      { label: '۱ ساعت', mins: 60 },
                      { label: '۲۴ ساعت', mins: 1440 },
                      { label: '۷ روز', mins: 10080 },
                    ].map((preset) => (
                      <button
                        key={preset.mins}
                        type="button"
                        onClick={() => setKickMinutes(preset.mins)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                          kickMinutes === preset.mins
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-slate-500 shrink-0">مدت دلخواه (دقیقه):</label>
                    <input
                      type="number"
                      min={1}
                      max={525600}
                      value={kickMinutes}
                      onChange={(e) => setKickMinutes(Math.max(1, Number(e.target.value) || 60))}
                      className="flex-1 px-2.5 py-1.5 rounded-lg text-xs font-mono-num border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs text-slate-500 mb-1">دلیل کیک (اختیاری):</label>
                <input
                  type="text"
                  value={kickReason}
                  onChange={(e) => setKickReason(e.target.value)}
                  maxLength={150}
                  placeholder="مثلاً: رعایت نکردن قوانین چت"
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setKickDialogTarget(null)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="button"
                  disabled={kickSubmitting}
                  onClick={() => void handleConfirmKick()}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {kickSubmitting ? 'در حال ثبت...' : kickPermanent ? 'تایید کیک دائمی' : 'تایید کیک زمان‌دار'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Sub-Modal: Admin Create New Chat Room */}
        {showCreateRoomModal && isAdmin && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/60 p-4">
            <form
              onSubmit={handleCreateRoom}
              className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-2xl space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-indigo-500" />
                  ساخت اتاق جدید در چت روم
                </h4>
                <button
                  type="button"
                  onClick={() => setShowCreateRoomModal(false)}
                  className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">نام اتاق:</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={60}
                  value={newRoomName}
                  onChange={(e) => setNewRoomName(e.target.value)}
                  placeholder="مثلاً: سیگنال طلا و فارکس"
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">توضیحات کوتاه (اختیاری):</label>
                <input
                  type="text"
                  maxLength={200}
                  value={newRoomDesc}
                  onChange={(e) => setNewRoomDesc(e.target.value)}
                  placeholder="موضوع گفت‌وگو در این اتاق..."
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1.5">سطح دسترسی اتاق:</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'public', label: 'عمومی (همه اعضا)' },
                      { id: 'vip', label: 'VIP و مدیران' },
                      { id: 'admin', label: 'فقط مدیران' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setNewRoomAccess(opt.id);
                        if (opt.id === 'admin') setNewRoomPermanent(true);
                      }}
                      className={`py-2 px-2 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer ${
                        newRoomAccess === opt.id
                          ? opt.id === 'admin'
                            ? 'bg-rose-600 text-white border-rose-600'
                            : opt.id === 'vip'
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-indigo-600 text-white border-indigo-600'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 cursor-pointer">
                <div className="text-xs">
                  <div className="font-bold">نگهداری دائمی پیام‌ها (بدون حذف ۷ روزه)</div>
                  <div className="text-[10px] text-slate-500">
                    در صورت غیرفعال بودن، پیام‌ها پس از ۷ روز خودکار پاک می‌شوند.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={newRoomAccess === 'admin' ? true : newRoomPermanent}
                  disabled={newRoomAccess === 'admin'}
                  onChange={(e) => setNewRoomPermanent(e.target.checked)}
                  className="w-4 h-4 accent-indigo-600"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreateRoomModal(false)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  disabled={roomSubmitting || newRoomName.trim().length < 2}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {roomSubmitting ? 'در حال ساخت...' : 'ساخت اتاق'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Sub-Modal: Admin Per-User Feature Access Control */}
        {featureDialogUser && isAdmin && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/65 p-3 sm:p-4">
            <div className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
              <div className="shrink-0 px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/80 dark:bg-slate-950/60">
                <div className="min-w-0">
                  <h4 className="text-sm font-bold flex items-center gap-1.5 text-purple-700 dark:text-purple-300">
                    <SlidersHorizontal className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      مدیریت امکانات اختصاصی: {featureDialogUser.displayName}
                    </span>
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num truncate">
                    {featureDialogUser.email} · نقش فعلی: {roleLabelFa(featureDialogUser.role)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setFeatureDialogUser(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Bulk Quick Controls */}
              <div className="shrink-0 px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 bg-slate-50/40 dark:bg-slate-900/40">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  تنظیمات اختصاصی این کاربر بر سطح VIP/رایگان اولویت دارد.
                </span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    disabled={featureSaving}
                    onClick={() => {
                      const next: UserFeatureOverridesMap = {};
                      for (const item of bootstrap?.featureCatalog || []) {
                        next[item.id] = 'allow';
                      }
                      setFeatureDraft(next);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600/12 hover:bg-emerald-600/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                  >
                    <Unlock className="w-3 h-3" />
                    باز کردن همه
                  </button>
                  <button
                    type="button"
                    disabled={featureSaving}
                    onClick={() => {
                      const next: UserFeatureOverridesMap = {};
                      for (const item of bootstrap?.featureCatalog || []) {
                        next[item.id] = 'deny';
                      }
                      setFeatureDraft(next);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600/12 hover:bg-rose-600/20 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                  >
                    <Lock className="w-3 h-3" />
                    بستن همه
                  </button>
                  <button
                    type="button"
                    disabled={featureSaving}
                    onClick={() => setFeatureDraft({})}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                  >
                    همه پیش‌فرض
                  </button>
                </div>
              </div>

              {/* Feature List */}
              <div className="flex-1 overflow-y-auto p-4 space-y-2">
                {(bootstrap?.featureCatalog || []).map((feat) => {
                  const currentVal: UserFeatureOverrideInput = featureDraft[feat.id] ?? 'inherit';
                  const defaultEffectiveOpen =
                    feat.globalAccess === 'free' || featureDialogUser.role === 'vip';
                  const effectiveOpen =
                    currentVal === 'allow'
                      ? true
                      : currentVal === 'deny'
                      ? false
                      : defaultEffectiveOpen;

                  return (
                    <div
                      key={feat.id}
                      className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                            {feat.label}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                              feat.globalAccess === 'vip'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            سراسری: {feat.globalAccess === 'vip' ? 'VIP' : 'رایگان'}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                              effectiveOpen
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            }`}
                          >
                            نتیجه: {effectiveOpen ? 'باز' : 'بسته'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {feat.description}
                        </p>
                      </div>

                      <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 shrink-0">
                        {(
                          [
                            { id: 'allow', label: 'باز', activeCls: 'bg-emerald-600 text-white' },
                            { id: 'inherit', label: 'پیش‌فرض', activeCls: 'bg-indigo-600 text-white' },
                            { id: 'deny', label: 'بسته', activeCls: 'bg-rose-600 text-white' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={featureSaving}
                            onClick={() => {
                              setFeatureDraft((prev) => {
                                const next = { ...prev };
                                if (opt.id === 'inherit') {
                                  delete next[feat.id];
                                } else {
                                  next[feat.id] = opt.id;
                                }
                                return next;
                              });
                            }}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                              currentVal === opt.id
                                ? opt.activeCls
                                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Footer Save Actions */}
              <div className="shrink-0 px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  تغییرات اختصاصی انتخاب‌شده: {Object.keys(featureDraft).length} مورد
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFeatureDialogUser(null)}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 cursor-pointer"
                  >
                    بستن
                  </button>
                  <button
                    type="button"
                    disabled={featureSaving}
                    onClick={() => void handleSaveUserFeatures(featureDraft, true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" />
                    {featureSaving ? 'در حال ذخیره...' : 'ذخیره و اعمال آنی'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
