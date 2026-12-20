import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Headphones,
  Loader2,
  LogIn,
  RefreshCw,
  Send,
  Shield,
  User as UserIcon,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  apiChatGuestInitSupport,
  apiChatGuestSendMessage,
  connectGuestSupportWebSocket,
} from '../lib/chatApi';
import type { ChatMessage } from '../types/chat';

interface GuestSupportChatViewProps {
  onRequestSignIn: () => void;
}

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

export const GuestSupportChatView: React.FC<GuestSupportChatViewProps> = ({
  onRequestSignIn,
}) => {
  const [loading, setLoading] = useState(true);
  const [wsConnected, setWsConnected] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [guestId, setGuestId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [closedNotice, setClosedNotice] = useState<string | null>(null);

  const wsRef = useRef<{ close: () => void } | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const initSession = async (preferredName?: string) => {
    setLoading(true);
    setError(null);
    setClosedNotice(null);
    wsRef.current?.close();
    wsRef.current = null;

    try {
      const res = await apiChatGuestInitSupport(preferredName);
      setGuestId(res.guestId);
      setGuestName(res.guestName);
      setMessages(res.messages);

      const ctrl = connectGuestSupportWebSocket({
        wsTicket: res.wsTicket,
        onConnectionChange: (connected) => setWsConnected(connected),
        onMessage: (msg) => {
          setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
        },
        onMessageDeleted: (messageId) => {
          setMessages((prev) => prev.filter((m) => m.id !== messageId));
        },
        onSupportClosed: () => {
          setClosedNotice('این گفت‌وگوی پشتیبانی توسط مدیر بسته شد. با ارسال پیام جدید گفت‌وگوی تازه‌ای باز می‌شود.');
          setMessages([]);
        },
      });
      wsRef.current = ctrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در اتصال به پشتیبانی زنده.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void initSession();
    return () => {
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanText = draft.trim();
    if (!cleanText || sending) return;
    setSending(true);
    setError(null);
    setClosedNotice(null);
    try {
      const res = await apiChatGuestSendMessage(cleanText, guestName.trim() || undefined);
      setDraft('');
      setGuestId(res.guestId);
      setGuestName(res.guestName);
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      if (!wsConnected) {
        // Re-sync WS if thread was recreated after admin cleared it
        void initSession(res.guestName);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ارسال پیام ناموفق بود.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white dark:bg-slate-950">
      {/* Support Subheader */}
      <div className="shrink-0 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-emerald-500/5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-emerald-600/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <Headphones className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                پشتیبانی و پیام مستقیم به مدیران (بدون ورود)
              </h3>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                  wsConnected
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                }`}
              >
                {wsConnected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                {wsConnected ? 'اتصال زنده برقرار' : 'در حال اتصال...'}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              پیام شما مستقیم برای مدیران سایت (و تلگرام مدیر) ارسال می‌شود و پاسخ مدیر به صورت زنده در همین صفحه نمایش داده می‌شود.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void initSession(guestName.trim() || undefined)}
            disabled={loading}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            title="به‌روزرسانی پیام‌ها"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onRequestSignIn}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <LogIn className="w-3.5 h-3.5" />
            ورود / ثبت‌نام
          </button>
        </div>
      </div>

      {/* Optional Guest Name Bar */}
      <div className="shrink-0 px-4 py-2 border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/40 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-400">
          <UserIcon className="w-3.5 h-3.5" />
          <span>نام شما (اختیاری):</span>
        </div>
        <input
          type="text"
          value={guestName}
          onChange={(e) => setGuestName(e.target.value)}
          maxLength={40}
          placeholder="مثلاً علی یا نام کاربری شما..."
          className="flex-1 min-w-[180px] max-w-xs px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
        />
        {guestId && (
          <span className="text-[10px] font-mono-num text-slate-400 ms-auto" dir="ltr">
            ID: #{guestId.slice(-6)}
          </span>
        )}
      </div>

      {error && (
        <div className="shrink-0 mx-4 mt-3 px-3 py-2 rounded-xl bg-rose-500/12 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {closedNotice && (
        <div className="shrink-0 mx-4 mt-3 px-3 py-2 rounded-xl bg-amber-500/12 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-200">
          {closedNotice}
        </div>
      )}

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
        {loading && messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-500" />
            <span>در حال برقراری ارتباط زنده با پشتیبانی...</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-slate-400 dark:text-slate-500 py-10 max-w-md mx-auto">
            <Headphones className="w-11 h-11 mb-3 text-emerald-500/40" />
            <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
              سلام! سوال یا پیامی برای مدیر سایت دارید؟
            </p>
            <p className="text-xs mt-1.5 leading-relaxed">
              پیام خود را در کادر پایین بنویسید و ارسال کنید. اعلان پیام بلافاصله برای مدیر ارسال می‌شود و پاسخ مدیر به صورت زنده همینجا ظاهر خواهد شد.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isFromAdmin = msg.senderRole === 'admin';
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isFromAdmin ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] sm:max-w-[74%] rounded-2xl px-3.5 py-2.5 border ${
                    isFromAdmin
                      ? 'bg-rose-500/10 dark:bg-rose-500/15 border-rose-500/30'
                      : 'bg-emerald-600/10 dark:bg-emerald-500/15 border-emerald-500/30'
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1">
                      {isFromAdmin && <Shield className="w-3 h-3 text-rose-500" />}
                      {msg.senderName}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.2 rounded ${
                        isFromAdmin
                          ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                          : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {isFromAdmin ? 'مدیر سایت' : 'شما'}
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono-num">
                      {formatTimeShort(msg.createdAtMs)}
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm leading-relaxed whitespace-pre-wrap break-words text-slate-800 dark:text-slate-100">
                    {msg.text}
                  </p>
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => void handleSend(e)}
        className="shrink-0 p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 flex items-center gap-2"
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={1200}
          placeholder="پیام خود را برای مدیر سایت بنویسید..."
          className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
        />
        <button
          type="submit"
          disabled={sending || !draft.trim()}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer shrink-0"
        >
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          <span>ارسال</span>
        </button>
      </form>
    </div>
  );
};
