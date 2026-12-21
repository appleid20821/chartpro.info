import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  Copy,
  Download,
  Film,
  FolderOpen,
  HardDrive,
  Link2,
  ListVideo,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Search,
  Square,
  Star,
  Trash2,
  Tv,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  buildIptvProxyStreamUrl,
  isDirectHlsStreamManifest,
  parseM3uPlaylist,
  type IptvChannel,
} from '../lib/m3uParser';
import {
  apiDeleteIptvRecording,
  apiGetMyIptvLibrary,
  apiGetMyIptvRecordings,
  apiSaveMyIptvLibrary,
  apiStartIptvRecording,
  apiStopIptvRecording,
  formatBytesShort,
  formatDurationClock,
  type ClientIptvRecording,
  type ClientIptvRecordingsPayload,
} from '../lib/iptvRecordingsApi';

interface CornerIptvPlayerProps {
  isOpen: boolean;
  onClose: () => void;
  isDark: boolean;
}

type PlayerSize = 'sm' | 'md' | 'lg';
type DrawerTab = 'channels' | 'favorites' | 'recordings' | 'import';

interface SavedIptvState {
  playlistUrl: string;
  channels: IptvChannel[];
  activeChannel: IptvChannel | null;
  activeChannelUrl?: string | null;
  favoriteChannels: IptvChannel[];
  favoriteUrls?: string[];
  size: PlayerSize;
  volume: number;
  muted: boolean;
  updatedAtMs: number;
}

const STORAGE_KEY = 'ethlab_corner_iptv_v1';
const MAX_STORED_CHANNELS = 2000;

const SIZE_WIDTHS: Record<PlayerSize, number> = {
  sm: 320,
  md: 430,
  lg: 550,
};

function sanitizeClientChannel(raw: unknown, fallbackIdx = 0): IptvChannel | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<IptvChannel>;
  const url = typeof obj.url === 'string' ? obj.url.trim() : '';
  if (!url || !/^https?:\/\//i.test(url)) return null;
  const name =
    typeof obj.name === 'string' && obj.name.trim()
      ? obj.name.trim()
      : deriveNameFromStreamUrl(url);
  const group = typeof obj.group === 'string' && obj.group.trim() ? obj.group.trim() : 'عمومی';
  const id =
    typeof obj.id === 'string' && obj.id.trim()
      ? obj.id.trim()
      : `ch_${fallbackIdx}_${url.slice(-12)}`;
  const out: IptvChannel = { id, name, url, group };
  if (typeof obj.logo === 'string' && /^https?:\/\//i.test(obj.logo.trim())) {
    out.logo = obj.logo.trim();
  }
  if (typeof obj.referer === 'string' && /^https?:\/\//i.test(obj.referer.trim())) {
    out.referer = obj.referer.trim();
  }
  if (typeof obj.userAgent === 'string' && obj.userAgent.trim()) {
    out.userAgent = obj.userAgent.trim();
  }
  return out;
}

function deriveNameFromStreamUrl(url: string): string {
  try {
    const u = new URL(url);
    const seg = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
    return decodeURIComponent(seg).replace(/\.(m3u8?|ts|mp4|webm)$/i, '') || u.hostname || 'شبکه';
  } catch {
    return 'شبکه';
  }
}

function mergeChannelListsByUrl(primary: IptvChannel[], secondary: IptvChannel[]): IptvChannel[] {
  const seen = new Set<string>();
  const out: IptvChannel[] = [];
  for (const list of [primary, secondary]) {
    for (let i = 0; i < list.length; i++) {
      const ch = sanitizeClientChannel(list[i], i);
      if (!ch || seen.has(ch.url)) continue;
      seen.add(ch.url);
      out.push(ch);
    }
  }
  return out;
}

function loadSavedState(): Partial<SavedIptvState> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<SavedIptvState>;
    if (!parsed || typeof parsed !== 'object') return {};

    const channels: IptvChannel[] = Array.isArray(parsed.channels)
      ? parsed.channels
          .map((c, idx) => sanitizeClientChannel(c, idx))
          .filter((c): c is IptvChannel => c !== null)
      : [];

    const channelByUrl = new Map<string, IptvChannel>();
    for (const c of channels) channelByUrl.set(c.url, c);

    // Load full favoriteChannels and seamlessly migrate any legacy favoriteUrls
    const directFavorites: IptvChannel[] = Array.isArray(parsed.favoriteChannels)
      ? parsed.favoriteChannels
          .map((c, idx) => sanitizeClientChannel(c, idx))
          .filter((c): c is IptvChannel => c !== null)
      : [];

    const migratedLegacyFavorites: IptvChannel[] = [];
    if (Array.isArray(parsed.favoriteUrls)) {
      for (let i = 0; i < parsed.favoriteUrls.length; i++) {
        const u = typeof parsed.favoriteUrls[i] === 'string' ? parsed.favoriteUrls[i].trim() : '';
        if (!u || !/^https?:\/\//i.test(u)) continue;
        const matched = channelByUrl.get(u);
        if (matched) {
          migratedLegacyFavorites.push({ ...matched });
        } else {
          migratedLegacyFavorites.push({
            id: `fav_legacy_${i}_${Date.now()}`,
            name: deriveNameFromStreamUrl(u),
            url: u,
            group: 'علاقه‌مندی‌ها',
          });
        }
      }
    }

    const favoriteChannels = mergeChannelListsByUrl(directFavorites, migratedLegacyFavorites);
    const favByUrl = new Map<string, IptvChannel>();
    for (const f of favoriteChannels) favByUrl.set(f.url, f);

    let activeChannel: IptvChannel | null = sanitizeClientChannel(parsed.activeChannel, 0);
    if (!activeChannel && typeof parsed.activeChannelUrl === 'string' && parsed.activeChannelUrl) {
      activeChannel =
        channelByUrl.get(parsed.activeChannelUrl) ||
        favByUrl.get(parsed.activeChannelUrl) ||
        null;
    }

    return {
      playlistUrl: typeof parsed.playlistUrl === 'string' ? parsed.playlistUrl : '',
      channels,
      favoriteChannels,
      activeChannel,
      size: parsed.size,
      volume: parsed.volume,
      muted: parsed.muted,
      updatedAtMs:
        typeof parsed.updatedAtMs === 'number' && Number.isFinite(parsed.updatedAtMs)
          ? parsed.updatedAtMs
          : 0,
    };
  } catch {
    return {};
  }
}

function saveState(state: SavedIptvState): void {
  try {
    const trimmed: SavedIptvState = {
      ...state,
      channels: state.channels.slice(0, MAX_STORED_CHANNELS),
      // Never truncate favoriteChannels
      favoriteChannels: state.favoriteChannels,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          ...state,
          channels: state.channels.slice(0, 250),
          // Still preserve all favoriteChannels even under quota pressure
          favoriteChannels: state.favoriteChannels,
        })
      );
    } catch {
      // ignore storage errors
    }
  }
}

function formatShortDate(ms: number): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(5, 16).replace('T', ' ');
  }
}

export function CornerIptvPlayer({ isOpen, onClose, isDark }: CornerIptvPlayerProps) {
  const initial = useMemo(() => loadSavedState(), []);

  const [channels, setChannels] = useState<IptvChannel[]>(() =>
    Array.isArray(initial.channels) ? initial.channels : []
  );
  const [playlistUrl, setPlaylistUrl] = useState<string>(() => initial.playlistUrl || '');
  const [pasteText, setPasteText] = useState<string>('');
  const [showPasteBox, setShowPasteBox] = useState(false);

  const [activeChannel, setActiveChannel] = useState<IptvChannel | null>(
    () => initial.activeChannel ?? null
  );

  // When playing a saved server recording instead of a live channel
  const [playingRecording, setPlayingRecording] = useState<ClientIptvRecording | null>(null);

  // Favorites store complete channel objects (with full stream URL) completely independent of the playlist
  const [favoriteChannels, setFavoriteChannels] = useState<IptvChannel[]>(() =>
    Array.isArray(initial.favoriteChannels) ? initial.favoriteChannels : []
  );
  const [favoriteSearchQuery, setFavoriteSearchQuery] = useState('');
  const [copiedFavUrl, setCopiedFavUrl] = useState<string | null>(null);

  const [size, setSize] = useState<PlayerSize>(() =>
    initial.size === 'md' || initial.size === 'lg' ? initial.size : 'sm'
  );
  const [volume, setVolume] = useState<number>(() =>
    typeof initial.volume === 'number' && Number.isFinite(initial.volume) && initial.volume > 0.02
      ? Math.max(0.05, Math.min(1, initial.volume))
      : 0.85
  );
  // Always start unmuted on fresh open so a prior browser autoplay block never sticks across reloads
  const [muted, setMuted] = useState<boolean>(false);
  const [autoMutedByBrowser, setAutoMutedByBrowser] = useState<boolean>(false);

  const [minimized, setMinimized] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(
    () => channels.length === 0 && favoriteChannels.length === 0
  );
  const [drawerTab, setDrawerTab] = useState<DrawerTab>(() =>
    channels.length > 0 ? 'channels' : favoriteChannels.length > 0 ? 'favorites' : 'import'
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedGroup, setSelectedGroup] = useState<string>('ALL');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(100);

  const [isLoadingPlaylist, setIsLoadingPlaylist] = useState(false);
  const [playlistError, setPlaylistError] = useState<string | null>(null);
  const [playlistNotice, setPlaylistNotice] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Server-side per-client recordings state
  const [recData, setRecData] = useState<ClientIptvRecordingsPayload | null>(null);
  const [recBusy, setRecBusy] = useState(false);
  const [recFeedback, setRecFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Server-side per-user IPTV library sync refs
  const libraryAuthRef = useRef<boolean>(false);
  const libraryHydratedRef = useRef<boolean>(false);
  const libraryUpdatedAtRef = useRef<number>(initial.updatedAtMs || 0);
  const libraryMountDoneRef = useRef<boolean>(false);
  const suppressTimestampBumpRef = useRef<boolean>(false);
  const lastServerPayloadSigRef = useRef<string>('');
  const channelsRef = useRef<IptvChannel[]>(channels);
  const favoriteChannelsRef = useRef<IptvChannel[]>(favoriteChannels);
  const playlistUrlRef = useRef<string>(playlistUrl);
  const activeChannelRef = useRef<IptvChannel | null>(activeChannel);

  useEffect(() => {
    channelsRef.current = channels;
  }, [channels]);
  useEffect(() => {
    favoriteChannelsRef.current = favoriteChannels;
  }, [favoriteChannels]);
  useEffect(() => {
    playlistUrlRef.current = playlistUrl;
  }, [playlistUrl]);
  useEffect(() => {
    activeChannelRef.current = activeChannel;
  }, [activeChannel]);

  // Corner position (bottom-left default; user can drag anywhere)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const volumeRef = useRef<number>(volume);
  const mutedRef = useRef<boolean>(muted);
  const autoMutedRef = useRef<boolean>(autoMutedByBrowser);

  useEffect(() => {
    volumeRef.current = volume;
  }, [volume]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    autoMutedRef.current = autoMutedByBrowser;
  }, [autoMutedByBrowser]);

  const activeLiveRecording = useMemo(
    () => recData?.recordings.find((r) => r.status === 'recording') ?? null,
    [recData]
  );

  const fetchRecordings = useCallback(async () => {
    try {
      const data = await apiGetMyIptvRecordings();
      setRecData(data);
    } catch {
      // ignore transient network errors
    }
  }, []);

  const syncLibraryFromServer = useCallback(async () => {
    try {
      const res = await apiGetMyIptvLibrary();
      libraryAuthRef.current = res.authenticated;
      if (!res.authenticated) {
        libraryHydratedRef.current = true;
        return;
      }

      const srv = res.library;
      const localChannels = channelsRef.current;
      const localFavs = favoriteChannelsRef.current;
      const localUrl = playlistUrlRef.current;
      const localActive = activeChannelRef.current;
      const localUpdatedAt = libraryUpdatedAtRef.current;

      if (srv) {
        const serverIsNewer = srv.updatedAtMs > localUpdatedAt;
        const localIsEmpty = localChannels.length === 0 && !localUrl.trim() && localFavs.length === 0;

        // If local had legacy/unsynced favorites (updatedAt === 0), merge so nothing is lost;
        // otherwise respect the newer side so explicit user deletions sync cleanly.
        const mergedFavs =
          localFavs.length === 0
            ? srv.favoriteChannels
            : localUpdatedAt === 0
              ? mergeChannelListsByUrl(localFavs, srv.favoriteChannels)
              : serverIsNewer
                ? srv.favoriteChannels
                : localFavs;

        const nextChannels =
          localIsEmpty || serverIsNewer || (localChannels.length === 0 && srv.channels.length > 0 && localUpdatedAt === 0)
            ? srv.channels
            : localChannels;
        const nextPlaylistUrl =
          localIsEmpty || serverIsNewer || (!localUrl.trim() && Boolean(srv.playlistUrl) && localUpdatedAt === 0)
            ? srv.playlistUrl
            : localUrl;
        const nextActive =
          localActive ||
          (localIsEmpty || serverIsNewer ? srv.activeChannel : null);

        libraryUpdatedAtRef.current = Math.max(localUpdatedAt, srv.updatedAtMs);
        lastServerPayloadSigRef.current = JSON.stringify({
          playlistUrl: srv.playlistUrl,
          channels: srv.channels,
          favoriteChannels: srv.favoriteChannels,
          activeChannel: srv.activeChannel,
        });

        suppressTimestampBumpRef.current = true;
        setFavoriteChannels(mergedFavs);
        setChannels(nextChannels);
        setPlaylistUrl(nextPlaylistUrl);
        if (!localActive && nextActive) {
          setActiveChannel(nextActive);
        }
        if (nextChannels.length > 0 || mergedFavs.length > 0) {
          setDrawerOpen((prev) => (prev && localIsEmpty ? false : prev));
          setDrawerTab((prev) =>
            prev === 'import'
              ? nextChannels.length > 0
                ? 'channels'
                : mergedFavs.length > 0
                  ? 'favorites'
                  : 'import'
              : prev
          );
        }
      } else if (localChannels.length > 0 || localFavs.length > 0 || localUrl.trim()) {
        // First time syncing existing local playlist/favorites to user's server account
        const saved = await apiSaveMyIptvLibrary({
          playlistUrl: localUrl,
          channels: localChannels,
          favoriteChannels: localFavs,
          activeChannel: localActive,
        });
        libraryUpdatedAtRef.current = saved.updatedAtMs;
        lastServerPayloadSigRef.current = JSON.stringify({
          playlistUrl: localUrl,
          channels: localChannels,
          favoriteChannels: localFavs,
          activeChannel: localActive,
        });
      }
      libraryHydratedRef.current = true;
    } catch {
      libraryHydratedRef.current = true;
    }
  }, []);

  // Load user recordings & saved server IPTV library whenever player opens
  useEffect(() => {
    if (!isOpen) return;
    void fetchRecordings();
    if (!libraryHydratedRef.current || !libraryAuthRef.current) {
      void syncLibraryFromServer();
    }
  }, [isOpen, fetchRecordings, syncLibraryFromServer]);

  // Poll every 3 seconds while a server recording is running so duration & size update live
  useEffect(() => {
    if (!isOpen || !activeLiveRecording) return;
    const t = window.setInterval(() => {
      void fetchRecordings();
    }, 3000);
    return () => window.clearInterval(t);
  }, [isOpen, activeLiveRecording, fetchRecordings]);

  // Auto-clear recording toast
  useEffect(() => {
    if (!recFeedback) return;
    const t = window.setTimeout(() => setRecFeedback(null), 5000);
    return () => window.clearTimeout(t);
  }, [recFeedback]);

  // Persist playlist, full-URL favorites & preferences to localStorage (never persist temporary browser autoplay mute)
  useEffect(() => {
    if (suppressTimestampBumpRef.current) {
      suppressTimestampBumpRef.current = false;
    } else if (libraryMountDoneRef.current) {
      libraryUpdatedAtRef.current = Date.now();
    } else {
      libraryMountDoneRef.current = true;
    }
    saveState({
      playlistUrl,
      channels,
      activeChannel,
      activeChannelUrl: activeChannel?.url ?? null,
      favoriteChannels,
      size,
      volume,
      muted: false,
      updatedAtMs: libraryUpdatedAtRef.current,
    });
  }, [playlistUrl, channels, activeChannel, favoriteChannels, size, volume]);

  // Debounced sync of playlist & favorites to user's server account when signed in
  useEffect(() => {
    if (!libraryAuthRef.current || !libraryHydratedRef.current) return;
    const payload = {
      playlistUrl,
      channels,
      favoriteChannels,
      activeChannel,
    };
    const sig = JSON.stringify(payload);
    if (sig === lastServerPayloadSigRef.current) return;

    const timer = window.setTimeout(() => {
      void apiSaveMyIptvLibrary(payload)
        .then((res) => {
          lastServerPayloadSigRef.current = sig;
          libraryUpdatedAtRef.current = res.updatedAtMs;
        })
        .catch(() => {
          // local copy is already safely stored in localStorage
        });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [playlistUrl, channels, favoriteChannels, activeChannel]);

  // Keep video volume/mute synced
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = volume;
    v.muted = muted || autoMutedByBrowser;
  }, [volume, muted, autoMutedByBrowser, isOpen]);

  const handleUnmuteFromGesture = useCallback(() => {
    setAutoMutedByBrowser(false);
    setMuted(false);
    const nextVol = volumeRef.current > 0.05 ? volumeRef.current : 0.85;
    if (volumeRef.current <= 0.05) {
      setVolume(nextVol);
    }
    const v = videoRef.current;
    if (v) {
      v.muted = false;
      v.volume = nextVol;
      if (v.paused) {
        v.play().catch(() => {});
      }
    }
  }, []);

  const handleToggleMute = useCallback(() => {
    if (autoMutedRef.current || mutedRef.current || volumeRef.current === 0) {
      handleUnmuteFromGesture();
    } else {
      setMuted(true);
      const v = videoRef.current;
      if (v) v.muted = true;
    }
  }, [handleUnmuteFromGesture]);

  const effectiveSource = useMemo(() => {
    if (playingRecording) {
      return {
        url: playingRecording.playUrl,
        useHls: playingRecording.isHlsTs,
        label: playingRecording.channelName,
      };
    }
    if (activeChannel) {
      const lowerUrl = activeChannel.url.toLowerCase();
      const looksDirectFile = /\.(mp4|webm|ogg|mov)(\?|$)/i.test(lowerUrl);
      return {
        url: buildIptvProxyStreamUrl(activeChannel),
        useHls: !looksDirectFile,
        label: activeChannel.name,
      };
    }
    return null;
  }, [playingRecording, activeChannel]);

  const streamInstanceKey = effectiveSource
    ? `${effectiveSource.url}::${reloadNonce}`
    : 'idle';

  // Attach HLS / proxied video stream whenever source or reloadNonce changes while open
  useEffect(() => {
    const video = videoRef.current;
    if (!isOpen || !effectiveSource || !video) {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (video) {
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
      setIsPlaying(false);
      setIsBuffering(false);
      setAutoMutedByBrowser(false);
      return;
    }

    setStreamError(null);
    setIsBuffering(true);
    setAutoMutedByBrowser(false);

    const streamUrl = effectiveSource.url;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    let cancelled = false;

    const applyAudioAndPlay = () => {
      if (cancelled || !video) return;
      const desiredVol = volumeRef.current > 0 ? volumeRef.current : 0.85;
      const desiredMuted = mutedRef.current;
      video.volume = desiredVol;
      video.muted = desiredMuted;
      const playPromise = video.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err: unknown) => {
          if (cancelled) return;
          const errName = err instanceof DOMException || err instanceof Error ? err.name : '';
          // AbortError happens normally during channel switch/load — NEVER mute on AbortError!
          if (errName === 'AbortError') return;
          // Only fall back to temporary muted autoplay on explicit browser NotAllowedError
          if (errName === 'NotAllowedError' && !video.muted) {
            video.muted = true;
            setAutoMutedByBrowser(true);
            video.play().catch(() => {});
          }
        });
      }
    };

    const tryNativePlay = () => {
      if (cancelled || !video) return;
      video.src = streamUrl;
      video.load();
      applyAudioAndPlay();
    };

    if (effectiveSource.useHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 20,
        maxMaxBufferLength: 40,
        backBufferLength: 10,
        maxAudioFramesDrift: 4,
        nudgeOffset: 0.2,
        nudgeMaxRetry: 8,
        appendErrorMaxRetry: 5,
        manifestLoadingTimeOut: 18000,
        levelLoadingTimeOut: 18000,
        fragLoadingTimeOut: 20000,
        manifestLoadingMaxRetry: 2,
        levelLoadingMaxRetry: 2,
        fragLoadingMaxRetry: 4,
      });
      hlsRef.current = hls;

      hls.attachMedia(video);
      hls.on(Hls.Events.MEDIA_ATTACHED, () => {
        if (cancelled) return;
        hls.loadSource(streamUrl);
      });

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (cancelled) return;
        setIsBuffering(false);
        if (hls.audioTracks && hls.audioTracks.length > 0 && hls.audioTrack < 0) {
          hls.audioTrack = 0;
        }
        applyAudioAndPlay();
      });

      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_e, data) => {
        if (cancelled) return;
        if (data.audioTracks && data.audioTracks.length > 0 && hls.audioTrack < 0) {
          hls.audioTrack = 0;
        }
      });

      let networkRecoveryCount = 0;
      let lastMediaRecoveryAt = 0;
      let lastAudioSwapAt = 0;
      let mediaErrorCount = 0;

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (cancelled) return;
        // Recover from non-fatal audio track load failures by retrying load
        if (
          !data.fatal &&
          data.details === Hls.ErrorDetails.AUDIO_TRACK_LOAD_ERROR &&
          hls.audioTracks &&
          hls.audioTracks.length > 0
        ) {
          hls.startLoad();
          return;
        }
        if (!data.fatal) return;

        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveryCount < 2) {
          networkRecoveryCount++;
          if (
            data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR ||
            data.details === Hls.ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR
          ) {
            hls.destroy();
            hlsRef.current = null;
            tryNativePlay();
            return;
          }
          hls.startLoad();
          return;
        }

        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          const now = Date.now();
          mediaErrorCount++;
          // Progressive recovery: 1) recoverMediaError, 2) swapAudioCodec + recoverMediaError (fixes AAC/HE-AAC silent audio)
          if (mediaErrorCount <= 4) {
            if (!lastMediaRecoveryAt || now - lastMediaRecoveryAt > 3000) {
              lastMediaRecoveryAt = now;
              hls.recoverMediaError();
              return;
            }
            if (!lastAudioSwapAt || now - lastAudioSwapAt > 3000) {
              lastAudioSwapAt = now;
              hls.swapAudioCodec();
              hls.recoverMediaError();
              return;
            }
          }
        }

        setIsBuffering(false);
        setIsPlaying(false);
        setStreamError('پخش این استریم ممکن نشد (لینک آفلاین است یا فرمت آن پشتیبانی نمی‌شود).');
        hls.destroy();
        hlsRef.current = null;
      });
    } else {
      tryNativePlay();
    }

    return () => {
      cancelled = true;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore cleanup errors
      }
    };
  }, [isOpen, effectiveSource, reloadNonce]);

  // Dragging handlers
  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, input, select')) return;
    const rect = boxRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left,
      origY: rect.top,
    };
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || !boxRef.current) return;
    const rect = boxRef.current.getBoundingClientRect();
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    const maxX = Math.max(8, window.innerWidth - rect.width - 8);
    const maxY = Math.max(8, window.innerHeight - Math.min(rect.height, 80) - 8);
    const nextX = Math.max(8, Math.min(maxX, dragRef.current.origX + dx));
    const nextY = Math.max(8, Math.min(maxY, dragRef.current.origY + dy));
    setPos({ x: nextX, y: nextY });
  };

  const handleHeaderPointerUp = () => {
    dragRef.current = null;
  };

  useEffect(() => {
    const onResize = () => {
      setPos((prev) => {
        if (!prev || !boxRef.current) return prev;
        const rect = boxRef.current.getBoundingClientRect();
        return {
          x: Math.max(8, Math.min(Math.max(8, window.innerWidth - rect.width - 8), prev.x)),
          y: Math.max(8, Math.min(Math.max(8, window.innerHeight - 80), prev.y)),
        };
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const handleToggleRecord = async () => {
    if (recBusy) return;
    setRecFeedback(null);

    if (activeLiveRecording) {
      setRecBusy(true);
      try {
        await apiStopIptvRecording(activeLiveRecording.id);
        await fetchRecordings();
        setRecFeedback({ ok: true, text: 'ضبط متوقف شد و روی سرور ذخیره گردید.' });
      } catch (err) {
        setRecFeedback({
          ok: false,
          text: err instanceof Error ? err.message : 'توقف ضبط ناموفق بود.',
        });
      } finally {
        setRecBusy(false);
      }
      return;
    }

    if (!activeChannel) {
      setRecFeedback({ ok: false, text: 'ابتدا یک شبکه زنده را برای ضبط انتخاب کنید.' });
      return;
    }

    setRecBusy(true);
    try {
      await apiStartIptvRecording({
        streamUrl: activeChannel.url,
        channelName: activeChannel.name,
        referer: activeChannel.referer,
        userAgent: activeChannel.userAgent,
      });
      await fetchRecordings();
      setRecFeedback({ ok: true, text: `ضبط «${activeChannel.name}» روی سرور شروع شد.` });
    } catch (err) {
      setRecFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'شروع ضبط ناموفق بود.',
      });
      setDrawerOpen(true);
      setDrawerTab('recordings');
    } finally {
      setRecBusy(false);
    }
  };

  const handleStopSpecificRecording = async (id: string) => {
    setRecBusy(true);
    try {
      await apiStopIptvRecording(id);
      await fetchRecordings();
      setRecFeedback({ ok: true, text: 'ضبط متوقف و ذخیره شد.' });
    } catch (err) {
      setRecFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'توقف ضبط ناموفق بود.',
      });
    } finally {
      setRecBusy(false);
    }
  };

  const handleDeleteRecording = async (id: string) => {
    setRecBusy(true);
    try {
      await apiDeleteIptvRecording(id);
      if (playingRecording?.id === id) {
        setPlayingRecording(null);
      }
      await fetchRecordings();
      setRecFeedback({ ok: true, text: 'فایل ضبط از سرور حذف شد.' });
    } catch (err) {
      setRecFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'حذف فایل ناموفق بود.',
      });
    } finally {
      setRecBusy(false);
    }
  };

  const applyPlaylistText = useCallback((rawText: string, sourceUrl?: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) {
      setPlaylistError('محتوای پلی‌لیست خالی است.');
      return;
    }

    if (sourceUrl && isDirectHlsStreamManifest(trimmed)) {
      const single: IptvChannel = {
        id: `direct-${Date.now()}`,
        name: (() => {
          try {
            const u = new URL(sourceUrl);
            const seg = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
            return decodeURIComponent(seg).replace(/\.m3u8?$/i, '') || 'استریم زنده';
          } catch {
            return 'استریم زنده';
          }
        })(),
        url: sourceUrl,
        group: 'لینک مستقیم',
      };
      setChannels((prev) => [single, ...prev.filter((c) => c.url !== single.url)]);
      setPlayingRecording(null);
      setActiveChannel(single);
      setPlaylistError(null);
      setPlaylistNotice('استریم مستقیم بارگذاری شد و از طریق پراکسی سرور در حال پخش است.');
      setDrawerTab('channels');
      return;
    }

    const parsed = parseM3uPlaylist(trimmed, sourceUrl);
    if (parsed.length === 0) {
      if (sourceUrl && /^https?:\/\//i.test(sourceUrl)) {
        const single: IptvChannel = {
          id: `direct-${Date.now()}`,
          name: 'استریم مستقیم',
          url: sourceUrl,
          group: 'لینک مستقیم',
        };
        setChannels((prev) => [single, ...prev.filter((c) => c.url !== single.url)]);
        setPlayingRecording(null);
        setActiveChannel(single);
        setPlaylistError(null);
        setPlaylistNotice('به‌عنوان لینک استریم مستقیم اضافه شد.');
        setDrawerTab('channels');
        return;
      }
      setPlaylistError('هیچ شبکه معتبری در این پلی‌لیست پیدا نشد.');
      return;
    }

    setChannels(parsed);
    setSelectedGroup('ALL');
    setSearchQuery('');
    setVisibleLimit(100);
    setPlayingRecording(null);
    setActiveChannel(parsed[0]);
    setPlaylistError(null);
    setPlaylistNotice(`${parsed.length.toLocaleString('fa-IR')} شبکه بارگذاری شد.`);
    setDrawerTab('channels');
  }, []);

  const handleLoadFromUrl = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const url = playlistUrl.trim();
    if (!url) {
      setPlaylistError('لطفاً لینک پلی‌لیست M3U یا لینک مستقیم استریم را وارد کنید.');
      return;
    }
    if (!/^https?:\/\//i.test(url)) {
      setPlaylistError('لینک باید با http:// یا https:// شروع شود.');
      return;
    }

    if (/\.(mp4|webm|ogg|ts)(\?|$)/i.test(url)) {
      const single: IptvChannel = {
        id: `direct-${Date.now()}`,
        name: (() => {
          try {
            const u = new URL(url);
            return decodeURIComponent(u.pathname.split('/').pop() || u.hostname);
          } catch {
            return 'استریم زنده';
          }
        })(),
        url,
        group: 'لینک مستقیم',
      };
      setChannels((prev) => [single, ...prev.filter((c) => c.url !== single.url)]);
      setPlayingRecording(null);
      setActiveChannel(single);
      setPlaylistError(null);
      setPlaylistNotice('پخش از طریق پراکسی سرور آغاز شد.');
      setDrawerTab('channels');
      return;
    }

    setIsLoadingPlaylist(true);
    setPlaylistError(null);
    setPlaylistNotice(null);
    try {
      const res = await fetch(`/api/iptv/playlist?url=${encodeURIComponent(url)}`);
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        content?: string;
        finalUrl?: string;
        error?: string;
      } | null;

      if (!res.ok || !data?.ok || typeof data.content !== 'string') {
        setPlaylistError(data?.error || 'دریافت پلی‌لیست از سرور ناموفق بود.');
        return;
      }

      applyPlaylistText(data.content, data.finalUrl || url);
    } catch {
      setPlaylistError('خطا در ارتباط با پراکسی سرور.');
    } finally {
      setIsLoadingPlaylist(false);
    }
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setPlaylistError('حجم فایل نباید بیشتر از ۱۵ مگابایت باشد.');
      return;
    }
    try {
      const text = await file.text();
      applyPlaylistText(text);
    } catch {
      setPlaylistError('خواندن فایل پلی‌لیست ناموفق بود.');
    }
  };

  const toggleFavorite = (ch: IptvChannel) => {
    setFavoriteChannels((prev) => {
      const exists = prev.some((f) => f.url === ch.url);
      if (exists) {
        return prev.filter((f) => f.url !== ch.url);
      }
      const clean: IptvChannel = {
        id: ch.id || `fav_${Date.now()}`,
        name: ch.name,
        url: ch.url,
        group: ch.group || 'عمومی',
        ...(ch.logo ? { logo: ch.logo } : {}),
        ...(ch.referer ? { referer: ch.referer } : {}),
        ...(ch.userAgent ? { userAgent: ch.userAgent } : {}),
      };
      return [...prev, clean];
    });
  };

  const removeFavorite = (url: string) => {
    setFavoriteChannels((prev) => prev.filter((f) => f.url !== url));
  };

  const handleCopyFavoriteUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedFavUrl(url);
      window.setTimeout(() => {
        setCopiedFavUrl((curr) => (curr === url ? null : curr));
      }, 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const groups = useMemo(() => {
    const map = new Map<string, number>();
    for (const ch of channels) {
      map.set(ch.group, (map.get(ch.group) || 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [channels]);

  const favoriteSet = useMemo(
    () => new Set(favoriteChannels.map((f) => f.url)),
    [favoriteChannels]
  );

  const filteredFavorites = useMemo(() => {
    const q = favoriteSearchQuery.trim().toLowerCase();
    if (!q) return favoriteChannels;
    return favoriteChannels.filter(
      (ch) =>
        ch.name.toLowerCase().includes(q) ||
        ch.group.toLowerCase().includes(q) ||
        ch.url.toLowerCase().includes(q)
    );
  }, [favoriteChannels, favoriteSearchQuery]);

  const filteredChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    // When star filter is active, source directly from saved favoriteChannels so it still works even if playlist was cleared
    const baseList = onlyFavorites ? favoriteChannels : channels;
    return baseList.filter((ch) => {
      if (!onlyFavorites && selectedGroup !== 'ALL' && ch.group !== selectedGroup) return false;
      if (
        q &&
        !ch.name.toLowerCase().includes(q) &&
        !ch.group.toLowerCase().includes(q) &&
        !(onlyFavorites && ch.url.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [channels, favoriteChannels, searchQuery, selectedGroup, onlyFavorites]);

  const stepChannel = (delta: -1 | 1) => {
    const list =
      drawerTab === 'favorites' || (channels.length === 0 && favoriteChannels.length > 0)
        ? favoriteChannels
        : filteredChannels.length > 0
          ? filteredChannels
          : channels;
    if (list.length === 0) return;
    const idx = activeChannel ? list.findIndex((c) => c.url === activeChannel.url) : -1;
    const nextIdx = idx < 0 ? 0 : (idx + delta + list.length) % list.length;
    setPlayingRecording(null);
    setActiveChannel(list[nextIdx]);
  };

  const togglePlayPause = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const handleTogglePiP = async () => {
    const v = videoRef.current;
    if (!v || !('pictureInPictureEnabled' in document)) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await v.requestPictureInPicture();
      }
    } catch {
      // ignore PiP errors
    }
  };

  const handleFullscreen = () => {
    const v = videoRef.current;
    if (!v) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      v.requestFullscreen?.().catch(() => {});
    }
  };

  const cycleSize = () => {
    setSize((prev) => (prev === 'sm' ? 'md' : prev === 'md' ? 'lg' : 'sm'));
  };

  if (!isOpen) return null;

  const widthPx = minimized ? 270 : SIZE_WIDTHS[size];
  const positionStyle: React.CSSProperties = pos
    ? { left: `${pos.x}px`, top: `${pos.y}px`, width: `${widthPx}px` }
    : { left: '16px', bottom: '16px', width: `${widthPx}px` };

  const quotaPct =
    recData && recData.quotaBytes > 0
      ? Math.min(100, Math.round((recData.usedBytes / recData.quotaBytes) * 100))
      : 0;

  return (
    <div
      ref={boxRef}
      style={positionStyle}
      className={`fixed z-[75] max-w-[calc(100vw-24px)] rounded-xl border shadow-2xl overflow-hidden select-none transition-[width] duration-150 ${
        isDark
          ? 'bg-[#0B0F17]/95 border-[#1E293B] text-slate-100 shadow-black/70'
          : 'bg-white/95 border-slate-300 text-slate-900 shadow-slate-900/20'
      } backdrop-blur-md`}
    >
      {/* Draggable Header Bar */}
      <div
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={handleHeaderPointerUp}
        className={`flex items-center justify-between gap-1.5 px-2.5 h-8 cursor-grab active:cursor-grabbing border-b ${
          isDark ? 'bg-[#0F1624] border-[#1E293B]' : 'bg-slate-100 border-slate-200'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              activeLiveRecording
                ? 'bg-rose-500 animate-pulse shadow-[0_0_8px_rgba(244,63,94,0.9)]'
                : isPlaying
                  ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.85)]'
                  : isBuffering
                    ? 'bg-amber-400 animate-pulse'
                    : 'bg-slate-500'
            }`}
          />
          {playingRecording ? (
            <Film className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          ) : (
            <Tv className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          )}
          <span
            className="text-[11px] font-bold truncate"
            title={effectiveSource?.label || 'IPTV Player'}
          >
            {effectiveSource ? effectiveSource.label : 'پلیر IPTV'}
          </span>
          {activeLiveRecording && (
            <span
              dir="ltr"
              className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 text-[9px] font-mono-num font-bold text-rose-400 shrink-0"
            >
              REC {formatDurationClock(activeLiveRecording.durationSec)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {/* Quick Record / Stop Button */}
          <button
            type="button"
            disabled={recBusy || (!activeLiveRecording && !activeChannel)}
            onClick={() => void handleToggleRecord()}
            title={
              activeLiveRecording
                ? 'توقف ضبط روی سرور'
                : 'شروع ضبط استریم روی سرور'
            }
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              activeLiveRecording
                ? 'bg-rose-600 hover:bg-rose-500 text-white'
                : 'hover:bg-rose-500/20 text-rose-400'
            }`}
          >
            {activeLiveRecording ? (
              <Square className="w-2.5 h-2.5 fill-current" />
            ) : (
              <Circle className="w-2.5 h-2.5 fill-current" />
            )}
            {!minimized && <span>{activeLiveRecording ? 'توقف' : 'ضبط'}</span>}
          </button>

          {minimized ? (
            <>
              <button
                type="button"
                onClick={togglePlayPause}
                title={isPlaying ? 'توقف' : 'پخش'}
                className="p-1 rounded hover:bg-slate-500/20 transition-colors cursor-pointer"
              >
                {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              </button>
              <button
                type="button"
                onClick={handleToggleMute}
                title={muted || autoMutedByBrowser ? 'وصل صدا' : 'بی‌صدا'}
                className="p-1 rounded hover:bg-slate-500/20 transition-colors cursor-pointer"
              >
                {muted || autoMutedByBrowser ? (
                  <VolumeX className="w-3 h-3 text-rose-400" />
                ) : (
                  <Volume2 className="w-3 h-3" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setMinimized(false)}
                title="باز کردن پلیر"
                className="p-1 rounded hover:bg-slate-500/20 transition-colors cursor-pointer"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
            </>
          ) : (
            <>
              {effectiveSource && (
                <button
                  type="button"
                  onClick={handleToggleMute}
                  title={muted || autoMutedByBrowser ? 'وصل صدا' : 'بی‌صدا'}
                  className={`p-1 rounded transition-colors cursor-pointer ${
                    muted || autoMutedByBrowser
                      ? 'bg-rose-500/20 text-rose-400'
                      : 'hover:bg-slate-500/20 text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {muted || autoMutedByBrowser || volume === 0 ? (
                    <VolumeX className="w-3.5 h-3.5" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                title="پلی‌لیست، شبکه‌ها و ضبط‌ها"
                className={`p-1 rounded transition-colors cursor-pointer ${
                  drawerOpen
                    ? 'bg-sky-500/20 text-sky-400'
                    : 'hover:bg-slate-500/20 text-slate-400 hover:text-slate-100'
                }`}
              >
                <ListVideo className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={cycleSize}
                title="تغییر اندازه پلیر"
                className="px-1.5 py-0.5 rounded text-[9.5px] font-mono-num font-bold hover:bg-slate-500/20 text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
              >
                {size === 'sm' ? 'S' : size === 'md' ? 'M' : 'L'}
              </button>
              {typeof document !== 'undefined' && 'pictureInPictureEnabled' in document && (
                <button
                  type="button"
                  onClick={() => void handleTogglePiP()}
                  title="تصویر در تصویر (PiP)"
                  className="p-1 rounded hover:bg-slate-500/20 text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
                >
                  <PictureInPicture2 className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setMinimized(true)}
                title="کوچک کردن (ادامه پخش)"
                className="p-1 rounded hover:bg-slate-500/20 text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            title="بستن پلیر"
            className="p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Inline recording feedback banner */}
      {!minimized && recFeedback && (
        <div
          className={`px-2.5 py-1 text-[10.5px] flex items-center justify-between gap-2 border-b ${
            recFeedback.ok
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
          }`}
        >
          <span className="truncate">{recFeedback.text}</span>
          <button
            type="button"
            onClick={() => setRecFeedback(null)}
            className="p-0.5 hover:opacity-80 cursor-pointer shrink-0"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Video Container */}
      <div className={minimized ? 'hidden' : 'block'}>
        <div className="relative aspect-video bg-black group">
          <video
            key={streamInstanceKey}
            ref={videoRef}
            playsInline
            controls={Boolean(playingRecording)}
            onPlay={() => {
              setIsPlaying(true);
              setIsBuffering(false);
            }}
            onPause={() => setIsPlaying(false)}
            onWaiting={() => setIsBuffering(true)}
            onPlaying={() => {
              setIsBuffering(false);
              setIsPlaying(true);
              setStreamError(null);
            }}
            onVolumeChange={(e) => {
              const v = e.currentTarget;
              if (!autoMutedRef.current) {
                if (v.muted !== mutedRef.current) setMuted(v.muted);
                if (Math.abs(v.volume - volumeRef.current) > 0.02) setVolume(v.volume);
              }
            }}
            onError={() => {
              if (!effectiveSource) return;
              setIsBuffering(false);
              setIsPlaying(false);
              setStreamError('پخش این استریم با خطا مواجه شد.');
            }}
            onClick={() => {
              if (autoMutedByBrowser) {
                handleUnmuteFromGesture();
                return;
              }
              if (!playingRecording) togglePlayPause();
            }}
            className="w-full h-full object-contain bg-black cursor-pointer"
          />

          {/* Clear one-click unmute overlay when browser autoplay policy temporarily muted audio */}
          {effectiveSource && autoMutedByBrowser && !streamError && (
            <button
              type="button"
              onClick={handleUnmuteFromGesture}
              className="absolute top-2 right-2 z-10 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-600/95 hover:bg-rose-500 text-white text-[10.5px] font-bold shadow-lg cursor-pointer"
            >
              <VolumeX className="w-3.5 h-3.5" />
              <span>صدا قطع است · کلیک برای وصل صدا</span>
            </button>
          )}

          {/* Top-left playback badge when watching a server recording */}
          {playingRecording && (
            <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-1.5 pointer-events-none">
              <span className="px-2 py-0.5 rounded bg-amber-500/85 text-black text-[10px] font-bold">
                پخش فایل ضبط‌شده ({formatBytesShort(playingRecording.sizeBytes)})
              </span>
              {activeChannel && (
                <button
                  type="button"
                  onClick={() => setPlayingRecording(null)}
                  className="pointer-events-auto px-2 py-0.5 rounded bg-black/80 hover:bg-black text-white border border-white/20 text-[10px] font-semibold cursor-pointer"
                >
                  بازگشت به زنده
                </button>
              )}
            </div>
          )}

          {/* Live Recording floating pill on video */}
          {activeLiveRecording && !playingRecording && (
            <div className="absolute top-2 left-2 flex items-center gap-1.5 px-2 py-0.5 rounded bg-black/75 border border-rose-500/50 text-[10px] text-rose-300 font-mono-num pointer-events-none">
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
              <span dir="ltr">
                REC {formatDurationClock(activeLiveRecording.durationSec)} ·{' '}
                {formatBytesShort(activeLiveRecording.sizeBytes)}
              </span>
            </div>
          )}

          {/* Empty state when no source */}
          {!effectiveSource && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center bg-slate-950/90">
              <Tv className="w-7 h-7 text-sky-400/80" />
              <p className="text-[11px] text-slate-300 leading-relaxed">
                {favoriteChannels.length > 0
                  ? 'پلی‌لیست وارد کنید یا یکی از شبکه‌های علاقه‌مندی ذخیره‌شده را پخش کنید'
                  : 'لینک پلی‌لیست M3U یا لینک مستقیم شبکه را وارد کنید'}
              </p>
              <div className="flex items-center gap-1.5 flex-wrap justify-center">
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(true);
                    setDrawerTab('import');
                  }}
                  className="px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold cursor-pointer"
                >
                  افزودن پلی‌لیست
                </button>
                {favoriteChannels.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen(true);
                      setDrawerTab('favorites');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-300 text-[11px] font-semibold cursor-pointer"
                  >
                    <Star className="w-3 h-3 fill-current" />
                    <span>علاقه‌مندی‌ها ({favoriteChannels.length.toLocaleString('fa-IR')})</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Buffering overlay */}
          {effectiveSource && isBuffering && !streamError && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/45 pointer-events-none">
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-black/75 text-[11px] text-slate-100">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                <span>{playingRecording ? 'بارگذاری فایل ضبط‌شده...' : 'اتصال از پراکسی سرور...'}</span>
              </div>
            </div>
          )}

          {/* Error overlay */}
          {effectiveSource && streamError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center bg-black/80">
              <p className="text-[11px] text-rose-300 leading-relaxed">{streamError}</p>
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[10.5px] font-semibold cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>تلاش مجدد</span>
              </button>
            </div>
          )}

          {/* Hover Video Controls Bar (live channels) */}
          {effectiveSource && !playingRecording && (
            <div className="absolute inset-x-0 bottom-0 px-2 py-1.5 bg-gradient-to-t from-black/90 via-black/55 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={togglePlayPause}
                  title={isPlaying ? 'توقف' : 'پخش'}
                  className="p-1 rounded bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                </button>
                {(channels.length > 1 || favoriteChannels.length > 1) && (
                  <>
                    <button
                      type="button"
                      onClick={() => stepChannel(-1)}
                      title="شبکه قبلی"
                      className="p-1 rounded bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                    >
                      <ChevronRight className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => stepChannel(1)}
                      title="شبکه بعدی"
                      className="p-1 rounded bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                    >
                      <ChevronLeft className="w-3 h-3" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  title="بارگذاری مجدد استریم"
                  className="p-1 rounded bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
                {activeChannel && (
                  <button
                    type="button"
                    onClick={() => toggleFavorite(activeChannel)}
                    title={
                      favoriteSet.has(activeChannel.url)
                        ? 'حذف از علاقه‌مندی‌ها'
                        : 'ذخیره در علاقه‌مندی‌ها (با آدرس کامل استریم)'
                    }
                    className={`p-1 rounded cursor-pointer ${
                      favoriteSet.has(activeChannel.url)
                        ? 'bg-amber-500/30 text-amber-300'
                        : 'bg-white/10 hover:bg-amber-500/30 text-slate-200'
                    }`}
                  >
                    <Star
                      className="w-3 h-3"
                      fill={favoriteSet.has(activeChannel.url) ? 'currentColor' : 'none'}
                    />
                  </button>
                )}
                <button
                  type="button"
                  disabled={recBusy}
                  onClick={() => void handleToggleRecord()}
                  title={activeLiveRecording ? 'توقف ضبط' : 'ضبط روی سرور'}
                  className={`p-1 rounded cursor-pointer ${
                    activeLiveRecording
                      ? 'bg-rose-600 text-white'
                      : 'bg-white/10 hover:bg-rose-500/40 text-rose-400'
                  }`}
                >
                  {activeLiveRecording ? (
                    <Square className="w-3 h-3 fill-current" />
                  ) : (
                    <Circle className="w-3 h-3 fill-current" />
                  )}
                </button>
              </div>

              <div className="flex items-center gap-1.5" dir="ltr">
                <button
                  type="button"
                  onClick={handleToggleMute}
                  title={muted || autoMutedByBrowser ? 'وصل صدا' : 'بی‌صدا'}
                  className="p-1 rounded bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  {muted || autoMutedByBrowser || volume === 0 ? (
                    <VolumeX className="w-3 h-3 text-rose-400" />
                  ) : (
                    <Volume2 className="w-3 h-3" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted || autoMutedByBrowser ? 0 : volume}
                  onChange={(e) => {
                    const nextVol = Number(e.target.value);
                    setVolume(nextVol);
                    if (nextVol > 0) {
                      setAutoMutedByBrowser(false);
                      if (muted) setMuted(false);
                    }
                  }}
                  className="w-14 h-1 accent-sky-400 cursor-pointer"
                />
                <button
                  type="button"
                  onClick={handleFullscreen}
                  title="تمام‌صفحه"
                  className="p-1 rounded bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <Maximize2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Collapsible Playlist / Recordings / Channels Drawer */}
        {drawerOpen && (
          <div
            className={`border-t ${
              isDark ? 'border-[#1E293B] bg-[#0B0F17]' : 'border-slate-200 bg-slate-50'
            }`}
          >
            {/* Mini Tabs */}
            <div
              className={`flex items-center justify-between px-2 py-1 border-b ${
                isDark ? 'border-[#1E293B]' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center gap-1 flex-wrap">
                <button
                  type="button"
                  onClick={() => setDrawerTab('channels')}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                    drawerTab === 'channels'
                      ? 'bg-sky-500/20 text-sky-400'
                      : isDark
                        ? 'text-slate-400 hover:text-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  شبکه‌ها ({channels.length.toLocaleString('fa-IR')})
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab('favorites')}
                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                    drawerTab === 'favorites'
                      ? 'bg-amber-500/20 text-amber-400'
                      : isDark
                        ? 'text-slate-400 hover:text-amber-300'
                        : 'text-slate-600 hover:text-amber-600'
                  }`}
                >
                  <Star className="w-2.5 h-2.5" fill={drawerTab === 'favorites' ? 'currentColor' : 'none'} />
                  <span>علاقه‌مندی‌ها ({favoriteChannels.length.toLocaleString('fa-IR')})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDrawerTab('recordings');
                    void fetchRecordings();
                  }}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                    drawerTab === 'recordings'
                      ? 'bg-rose-500/20 text-rose-400'
                      : isDark
                        ? 'text-slate-400 hover:text-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>ضبط‌ها ({(recData?.recordings.length ?? 0).toLocaleString('fa-IR')})</span>
                  {activeLiveRecording && (
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab('import')}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                    drawerTab === 'import'
                      ? 'bg-sky-500/20 text-sky-400'
                      : isDark
                        ? 'text-slate-400 hover:text-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  پلی‌لیست
                </button>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                title="بستن لیست"
                className="p-0.5 rounded text-slate-400 hover:text-slate-200 cursor-pointer shrink-0"
              >
                <Minimize2 className="w-3 h-3" />
              </button>
            </div>

            {drawerTab === 'favorites' ? (
              <div className="p-2 space-y-1.5">
                <div className="relative">
                  <Search className="w-3 h-3 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={favoriteSearchQuery}
                    onChange={(e) => setFavoriteSearchQuery(e.target.value)}
                    placeholder="جستجو در نام شبکه یا آدرس استریم..."
                    className={`w-full pr-6 pl-2 py-1 rounded border text-[10.5px] outline-none ${
                      isDark
                        ? 'bg-[#0F1624] border-[#1E293B] text-slate-100 focus:border-amber-500'
                        : 'bg-white border-slate-300 text-slate-900 focus:border-amber-500'
                    }`}
                  />
                </div>

                <p className="text-[9.5px] text-amber-400/90 leading-relaxed">
                  آدرس کامل استریم هر شبکه ذخیره شده است و با حذف یا تغییر پلی‌لیست پاک نمی‌شود.
                </p>

                <div className="max-h-[210px] overflow-y-auto space-y-1 pr-0.5">
                  {filteredFavorites.length === 0 ? (
                    <div className="py-5 text-center text-[10.5px] text-slate-400">
                      {favoriteChannels.length === 0
                        ? 'هنوز شبکه‌ای به علاقه‌مندی‌ها اضافه نشده است. روی آیکون ستاره هر شبکه بزنید.'
                        : 'شبکه‌ای با این جستجو در علاقه‌مندی‌ها پیدا نشد.'}
                    </div>
                  ) : (
                    filteredFavorites.map((ch) => {
                      const isActive = !playingRecording && activeChannel?.url === ch.url;
                      const isCopied = copiedFavUrl === ch.url;
                      return (
                        <div
                          key={ch.url}
                          className={`p-1.5 rounded-lg border text-[11px] space-y-1 transition-colors ${
                            isActive
                              ? 'bg-amber-500/15 text-amber-200 border-amber-500/45'
                              : isDark
                                ? 'bg-[#0F1624] border-[#1E293B] hover:border-amber-500/35 text-slate-200'
                                : 'bg-white border-slate-200 hover:border-amber-400 text-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setPlayingRecording(null);
                                setActiveChannel(ch);
                              }}
                              className="flex items-center gap-1.5 min-w-0 flex-1 text-right cursor-pointer"
                            >
                              {ch.logo ? (
                                <img
                                  src={ch.logo}
                                  alt=""
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  onError={(e) => {
                                    (e.currentTarget as HTMLImageElement).style.display = 'none';
                                  }}
                                  className="w-4 h-4 rounded object-contain bg-black/30 shrink-0"
                                />
                              ) : (
                                <Star className="w-3 h-3 text-amber-400 fill-current shrink-0" />
                              )}
                              <span className="truncate font-semibold">{ch.name}</span>
                              {ch.group && ch.group !== 'عمومی' && (
                                <span className="text-[9px] text-slate-400 truncate max-w-[65px] shrink-0">
                                  {ch.group}
                                </span>
                              )}
                            </button>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => void handleCopyFavoriteUrl(ch.url)}
                                title={isCopied ? 'آدرس کپی شد' : 'کپی آدرس کامل استریم'}
                                className={`p-1 rounded cursor-pointer ${
                                  isCopied
                                    ? 'text-emerald-400 bg-emerald-500/15'
                                    : 'text-slate-400 hover:text-sky-300 hover:bg-slate-800/70'
                                }`}
                              >
                                {isCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => removeFavorite(ch.url)}
                                title="حذف دائمی از علاقه‌مندی‌ها"
                                className="p-1 rounded text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                          <div
                            dir="ltr"
                            title={ch.url}
                            className={`text-[9.5px] font-mono truncate px-1.5 py-0.5 rounded select-text ${
                              isDark ? 'bg-black/35 text-slate-400' : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {ch.url}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            ) : drawerTab === 'recordings' ? (
              <div className="p-2.5 space-y-2">
                {!recData?.authenticated ? (
                  <p className="text-[11px] text-amber-400 text-center py-4 leading-relaxed">
                    برای ضبط استریم روی سرور و مشاهده آرشیو اختصاصی خود، ابتدا وارد حساب کاربری شوید.
                  </p>
                ) : (
                  <>
                    {/* User server quota bar */}
                    <div
                      className={`p-2 rounded-lg border space-y-1 ${
                        isDark ? 'border-[#1E293B] bg-[#0F1624]' : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="inline-flex items-center gap-1 text-slate-400">
                          <HardDrive className="w-3 h-3 text-sky-400" />
                          <span>فضای ضبط اختصاصی شما</span>
                        </span>
                        <span dir="ltr" className="font-mono-num font-bold text-slate-200">
                          {formatBytesShort(recData.usedBytes)} / {formatBytesShort(recData.quotaBytes)}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            quotaPct >= 90
                              ? 'bg-rose-500'
                              : quotaPct >= 70
                                ? 'bg-amber-500'
                                : 'bg-emerald-500'
                          }`}
                          style={{ width: `${quotaPct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[9.5px] text-slate-400">
                        <span>سقف هر فایل: {recData.maxPerFileMb} MB</span>
                        <span>حداکثر مدت: {recData.maxDurationMinutes} دقیقه</span>
                      </div>
                    </div>

                    {!recData.canRecord && recData.denyReason && (
                      <p className="text-[10.5px] text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-md px-2 py-1.5 leading-relaxed">
                        {recData.denyReason}
                      </p>
                    )}

                    {/* Recordings list */}
                    <div className="max-h-[190px] overflow-y-auto space-y-1 pr-0.5">
                      {recData.recordings.length === 0 ? (
                        <div className="py-5 text-center text-[10.5px] text-slate-400">
                          هنوز ضبطی روی سرور ذخیره نشده است. با دکمه قرمز «ضبط» شروع کنید.
                        </div>
                      ) : (
                        recData.recordings.map((rec) => {
                          const isLive = rec.status === 'recording';
                          const isWatching = playingRecording?.id === rec.id;
                          return (
                            <div
                              key={rec.id}
                              className={`p-2 rounded-lg border text-[10.5px] space-y-1 ${
                                isWatching
                                  ? 'border-amber-500/50 bg-amber-500/10'
                                  : isLive
                                    ? 'border-rose-500/45 bg-rose-500/10'
                                    : isDark
                                      ? 'border-[#1E293B] bg-[#0F1624]'
                                      : 'border-slate-200 bg-white'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  {isLive && (
                                    <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
                                  )}
                                  <span className="font-bold truncate">{rec.channelName}</span>
                                </div>
                                <span
                                  dir="ltr"
                                  className="text-[9.5px] font-mono-num text-slate-400 shrink-0"
                                >
                                  {formatDurationClock(rec.durationSec)} · {formatBytesShort(rec.sizeBytes)}
                                </span>
                              </div>

                              <div className="flex items-center justify-between gap-1.5">
                                <span className="text-[9.5px] text-slate-400 truncate">
                                  {isLive
                                    ? 'در حال ضبط روی سرور...'
                                    : rec.stopReason || formatShortDate(rec.startedAtMs)}
                                </span>
                                <div className="flex items-center gap-1 shrink-0">
                                  {isLive ? (
                                    <button
                                      type="button"
                                      disabled={recBusy}
                                      onClick={() => void handleStopSpecificRecording(rec.id)}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[9.5px] font-bold cursor-pointer"
                                    >
                                      <Square className="w-2.5 h-2.5 fill-current" />
                                      <span>توقف</span>
                                    </button>
                                  ) : (
                                    <>
                                      {rec.sizeBytes > 0 && (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => setPlayingRecording(rec)}
                                            title="پخش داخل پلیر"
                                            className="p-1 rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-400 cursor-pointer"
                                          >
                                            <Play className="w-3 h-3" />
                                          </button>
                                          <a
                                            href={rec.downloadUrl}
                                            download
                                            title="دانلود فایل"
                                            className="p-1 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400"
                                          >
                                            <Download className="w-3 h-3" />
                                          </a>
                                        </>
                                      )}
                                      <button
                                        type="button"
                                        disabled={recBusy}
                                        onClick={() => void handleDeleteRecording(rec.id)}
                                        title="حذف از سرور"
                                        className="p-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 cursor-pointer"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </>
                )}
              </div>
            ) : drawerTab === 'import' ? (
              <div className="p-2.5 space-y-2">
                <form onSubmit={(e) => void handleLoadFromUrl(e)} className="flex items-center gap-1">
                  <div className="relative flex-1 min-w-0">
                    <Link2 className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="url"
                      dir="ltr"
                      value={playlistUrl}
                      onChange={(e) => setPlaylistUrl(e.target.value)}
                      placeholder="https://.../playlist.m3u8"
                      className={`w-full pl-6 pr-2 py-1 rounded border text-[11px] outline-none ${
                        isDark
                          ? 'bg-[#0F1624] border-[#1E293B] text-slate-100 focus:border-sky-500'
                          : 'bg-white border-slate-300 text-slate-900 focus:border-sky-500'
                      }`}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={isLoadingPlaylist}
                    className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-[10.5px] font-semibold shrink-0 cursor-pointer"
                  >
                    {isLoadingPlaylist ? '...' : 'بارگذاری'}
                  </button>
                </form>

                <div className="flex items-center justify-between gap-1.5 flex-wrap">
                  <div className="flex items-center gap-1">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".m3u,.m3u8,.txt"
                      onChange={(e) => void handleUploadFile(e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[10.5px] font-medium cursor-pointer ${
                        isDark
                          ? 'border-[#1E293B] bg-[#0F1624] text-slate-200 hover:border-sky-500/50'
                          : 'border-slate-300 bg-white text-slate-700 hover:border-sky-500'
                      }`}
                    >
                      <FolderOpen className="w-3 h-3 text-sky-400" />
                      <span>فایل M3U</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowPasteBox((v) => !v)}
                      className={`px-2 py-1 rounded border text-[10.5px] font-medium cursor-pointer ${
                        isDark
                          ? 'border-[#1E293B] bg-[#0F1624] text-slate-300 hover:border-sky-500/50'
                          : 'border-slate-300 bg-white text-slate-700 hover:border-sky-500'
                      }`}
                    >
                      {showPasteBox ? 'بستن متن' : 'چسباندن متن M3U'}
                    </button>
                  </div>
                  {(channels.length > 0 || playlistUrl.trim().length > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setChannels([]);
                        setPlaylistUrl('');
                        setPlayingRecording(null);
                        // Keep playing if current channel is saved in favorites; never delete favorites
                        setActiveChannel((prev) =>
                          prev && favoriteSet.has(prev.url) ? prev : null
                        );
                        setPlaylistError(null);
                        setPlaylistNotice(
                          favoriteChannels.length > 0
                            ? `پلی‌لیست پاک شد. ${favoriteChannels.length.toLocaleString('fa-IR')} شبکه علاقه‌مندی شما بدون تغییر حفظ شدند.`
                            : 'پلی‌لیست پاک شد.'
                        );
                      }}
                      title="پاک کردن پلی‌لیست فعلی (علاقه‌مندی‌ها حفظ می‌شوند)"
                      className="inline-flex items-center gap-1 px-1.5 py-1 rounded text-[10px] text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>پاک کردن پلی‌لیست</span>
                    </button>
                  )}
                </div>

                {showPasteBox && (
                  <div className="space-y-1.5">
                    <textarea
                      dir="ltr"
                      rows={4}
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                      placeholder={'#EXTM3U\n#EXTINF:-1,Channel Name\nhttps://example.com/live.m3u8'}
                      className={`w-full p-2 rounded border text-[10.5px] font-mono outline-none resize-none ${
                        isDark
                          ? 'bg-[#0F1624] border-[#1E293B] text-slate-200 focus:border-sky-500'
                          : 'bg-white border-slate-300 text-slate-900 focus:border-sky-500'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        applyPlaylistText(pasteText);
                        setPasteText('');
                        setShowPasteBox(false);
                      }}
                      className="w-full py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[10.5px] font-semibold cursor-pointer"
                    >
                      ثبت و پخش
                    </button>
                  </div>
                )}

                {playlistError && (
                  <p className="text-[10.5px] text-rose-400 leading-relaxed">{playlistError}</p>
                )}
                {playlistNotice && (
                  <p className="text-[10.5px] text-emerald-400 leading-relaxed">{playlistNotice}</p>
                )}

                <p className="text-[9.5px] text-slate-400 leading-relaxed">
                  پلی‌لیست و علاقه‌مندی‌ها به‌صورت خودکار ذخیره می‌شوند؛ حذف پلی‌لیست هیچ تأثیری روی لیست علاقه‌مندی‌ها ندارد.
                </p>
              </div>
            ) : (
              <div className="p-2 space-y-1.5">
                <div className="flex items-center gap-1">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-3 h-3 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setVisibleLimit(100);
                      }}
                      placeholder="جستجوی شبکه..."
                      className={`w-full pr-6 pl-2 py-1 rounded border text-[10.5px] outline-none ${
                        isDark
                          ? 'bg-[#0F1624] border-[#1E293B] text-slate-100 focus:border-sky-500'
                          : 'bg-white border-slate-300 text-slate-900 focus:border-sky-500'
                      }`}
                    />
                  </div>
                  {groups.length > 1 && (
                    <select
                      value={selectedGroup}
                      onChange={(e) => {
                        setSelectedGroup(e.target.value);
                        setVisibleLimit(100);
                      }}
                      className={`max-w-[110px] px-1.5 py-1 rounded border text-[10px] outline-none ${
                        isDark
                          ? 'bg-[#0F1624] border-[#1E293B] text-slate-200'
                          : 'bg-white border-slate-300 text-slate-800'
                      }`}
                    >
                      <option value="ALL">همه ({channels.length})</option>
                      {groups.slice(0, 80).map(([g, count]) => (
                        <option key={g} value={g}>
                          {g} ({count})
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => setOnlyFavorites((v) => !v)}
                    title="فقط علاقه‌مندی‌ها"
                    className={`p-1 rounded border cursor-pointer ${
                      onlyFavorites
                        ? 'border-amber-400/60 bg-amber-500/15 text-amber-400'
                        : isDark
                          ? 'border-[#1E293B] text-slate-400 hover:text-amber-300'
                          : 'border-slate-300 text-slate-500 hover:text-amber-500'
                    }`}
                  >
                    <Star className="w-3.5 h-3.5" fill={onlyFavorites ? 'currentColor' : 'none'} />
                  </button>
                </div>

                <div className="max-h-[210px] overflow-y-auto space-y-0.5 pr-0.5">
                  {filteredChannels.length === 0 ? (
                    <div className="py-5 text-center text-[10.5px] text-slate-400">
                      {onlyFavorites
                        ? favoriteChannels.length === 0
                          ? 'هنوز شبکه‌ای در علاقه‌مندی‌ها ذخیره نشده است.'
                          : 'شبکه‌ای با این جستجو در علاقه‌مندی‌ها پیدا نشد.'
                        : channels.length === 0
                          ? 'پلی‌لیستی بارگذاری نشده است.'
                          : 'شبکه‌ای با این فیلتر پیدا نشد.'}
                    </div>
                  ) : (
                    <>
                      {filteredChannels.slice(0, visibleLimit).map((ch) => {
                        const isActive = !playingRecording && activeChannel?.url === ch.url;
                        const isFav = favoriteSet.has(ch.url);
                        return (
                          <div
                            key={ch.id}
                            className={`flex items-center justify-between gap-1.5 px-2 py-1 rounded-md text-[11px] transition-colors ${
                              isActive
                                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                                : isDark
                                  ? 'hover:bg-slate-800/80 text-slate-200 border border-transparent'
                                  : 'hover:bg-slate-200/70 text-slate-800 border border-transparent'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setPlayingRecording(null);
                                setActiveChannel(ch);
                              }}
                              className="flex items-center gap-1.5 min-w-0 flex-1 text-right cursor-pointer"
                            >
                              {ch.logo ? (
                                <img
                                  src={ch.logo}
                                  alt=""
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  onError={(e) => {
                                    (e.currentTarget as HTMLImageElement).style.display = 'none';
                                  }}
                                  className="w-4 h-4 rounded object-contain bg-black/30 shrink-0"
                                />
                              ) : (
                                <Tv className="w-3 h-3 text-slate-500 shrink-0" />
                              )}
                              <span className="truncate font-medium">{ch.name}</span>
                              {selectedGroup === 'ALL' && ch.group && ch.group !== 'عمومی' && (
                                <span className="text-[9px] text-slate-400 truncate max-w-[70px] shrink-0">
                                  {ch.group}
                                </span>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleFavorite(ch)}
                              title={isFav ? 'حذف از علاقه‌مندی‌ها' : 'ذخیره در علاقه‌مندی‌ها (با آدرس کامل استریم)'}
                              className={`p-0.5 rounded shrink-0 cursor-pointer ${
                                isFav ? 'text-amber-400' : 'text-slate-500 hover:text-amber-300'
                              }`}
                            >
                              <Star className="w-3 h-3" fill={isFav ? 'currentColor' : 'none'} />
                            </button>
                          </div>
                        );
                      })}
                      {filteredChannels.length > visibleLimit && (
                        <button
                          type="button"
                          onClick={() => setVisibleLimit((n) => n + 150)}
                          className="w-full py-1 text-[10.5px] text-sky-400 hover:text-sky-300 font-semibold cursor-pointer"
                        >
                          نمایش بیشتر ({(filteredChannels.length - visibleLimit).toLocaleString('fa-IR')} شبکه دیگر)
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
