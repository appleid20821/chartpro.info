import type {
  SiteFeatureAccessMode,
  SiteFeatureCategory,
  SiteFeatureId,
  UserFeatureOverridesMap,
} from './access';

export type ChatRole = 'admin' | 'vip' | 'member' | 'guest';

export type ChatRoomAccess = 'public' | 'vip' | 'admin';

export interface ChatFeatureCatalogItem {
  id: SiteFeatureId;
  label: string;
  description: string;
  category: SiteFeatureCategory;
  globalAccess: SiteFeatureAccessMode;
}

export interface ChatRoom {
  id: string;
  name: string;
  description: string;
  access: ChatRoomAccess;
  permanent: boolean; // true = never expires; false = 7-day auto-delete
}

export interface ChatParticipant {
  email: string;
  displayName: string;
  role: ChatRole;
}

export interface ChatDmThread {
  id: string; // dm:<emailA>|<emailB>
  participants: ChatParticipant[];
  isAdminToAdmin: boolean; // true = permanent (no 7-day expiry) & supports server-stored file sharing
  lastMessagePreview: string;
  lastMessageAtMs: number;
  messageCount: number;
}

export interface ChatGuestSupportThread {
  id: string; // support:<guestId>
  guestId: string;
  guestName: string;
  createdAtMs: number;
  lastMessageAtMs: number;
  lastMessagePreview: string;
  messageCount: number;
  unreadForAdmin: number;
  guestOnline: boolean;
}

export type ChatMessageKind = 'text' | 'gift' | 'file' | 'system';

export interface ChatFileMeta {
  fileId: string;
  originalName: string;
  sizeBytes: number;
  mimeType: string;
  uploadedBy: string;
  uploadedByName: string;
  uploadedAtMs: number;
  channelId: string;
}

export interface ChatMessage {
  id: string;
  channelId: string;
  channelType: 'room' | 'dm' | 'support';
  senderEmail: string;
  senderName: string;
  senderRole: ChatRole;
  kind: ChatMessageKind;
  text: string;
  giftId?: string;
  file?: ChatFileMeta;
  createdAtMs: number;
  expiresAtMs: number | null; // null = permanent (Admin-to-Admin DM / Admin Lounge); otherwise createdAtMs + 7 days
}

export interface ChatModerationState {
  email: string;
  displayName: string;
  linkViolations: number;
  kickedUntilMs: number | null;
  permanentKick: boolean;
  kickReason: string;
  kickedBy: string;
  updatedAtMs: number;
}

export interface ChatDirectoryUser {
  email: string;
  displayName: string;
  role: ChatRole;
  effectiveTier: 'free' | 'trial' | 'premium';
  manualTier: 'auto' | 'free' | 'premium';
  isOwnerAdmin: boolean;
  linkViolations: number;
  kickedUntilMs: number | null;
  permanentKick: boolean;
  kickReason: string;
  featureOverrides?: UserFeatureOverridesMap;
}

export interface ChatOnlineUser {
  email: string;
  displayName: string;
  role: ChatRole;
}

export interface ChatHistoryEntry {
  id: string;
  eventType:
    | 'message'
    | 'link_warning'
    | 'kick'
    | 'unkick'
    | 'tier_change'
    | 'feature_override'
    | 'file_upload'
    | 'message_deleted'
    | 'room_created'
    | 'room_deleted';
  channelId: string;
  channelLabel: string;
  actorEmail: string;
  actorName: string;
  actorRole: ChatRole;
  targetEmail?: string;
  summary: string;
  createdAtMs: number;
}

export interface ChatMeProfile {
  authenticated: boolean;
  email: string;
  displayName: string;
  role: ChatRole;
  isAdmin: boolean;
  isOwnerAdmin: boolean;
  hasPremium: boolean;
  stealth: boolean;
  moderation: ChatModerationState | null;
}

export interface ChatBootstrapPayload {
  chatEnabled: boolean;
  chatVipOnly: boolean;
  chatAllowed?: boolean;
  me: ChatMeProfile;
  rooms: ChatRoom[];
  dms: ChatDmThread[];
  adminObservedDms: ChatDmThread[];
  directory: ChatDirectoryUser[];
  onlineUsers: ChatOnlineUser[];
  adminFiles: ChatFileMeta[];
  supportThreads?: ChatGuestSupportThread[];
  featureCatalog?: ChatFeatureCatalogItem[];
  wsTicket?: string;
  retentionDays: number;
}
