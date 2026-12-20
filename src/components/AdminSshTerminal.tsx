import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import {
  Maximize2,
  Minimize2,
  Plug,
  Power,
  Terminal,
  Trash2,
  CornerDownLeft,
} from 'lucide-react';
import { auth } from '../lib/firebase';

interface AdminSshTerminalProps {
  host: string;
  port: string;
  username: string;
  password: string;
  hasSavedPassword?: boolean;
  installDir?: string;
  domain?: string;
  autoConnectTrigger?: number;
  onError?: (msg: string | null) => void;
}

type TermStatus = 'disconnected' | 'connecting' | 'connected';

export function AdminSshTerminal({
  host,
  port,
  username,
  password,
  hasSavedPassword = false,
  installDir,
  domain,
  autoConnectTrigger,
  onError,
}: AdminSshTerminalProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const [status, setStatus] = useState<TermStatus>('disconnected');
  const [statusText, setStatusText] = useState('آماده اتصال به ترمینال تعاملی SSH');
  const [connectedLabel, setConnectedLabel] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [cmdDraft, setCmdDraft] = useState('');

  // Initialize xterm instance once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new XTerm({
      cursorBlink: true,
      cursorStyle: 'block',
      fontSize: 13,
      lineHeight: 1.25,
      fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      scrollback: 3000,
      convertEol: false,
      theme: {
        background: '#070B12',
        foreground: '#E2E8F0',
        cursor: '#38BDF8',
        cursorAccent: '#070B12',
        selectionBackground: 'rgba(56, 189, 248, 0.30)',
        black: '#0F172A',
        red: '#F87171',
        green: '#4ADE80',
        yellow: '#FACC15',
        blue: '#60A5FA',
        magenta: '#C084FC',
        cyan: '#22D3EE',
        white: '#F1F5F9',
        brightBlack: '#475569',
        brightRed: '#FCA5A5',
        brightGreen: '#86EFAC',
        brightYellow: '#FDE047',
        brightBlue: '#93C5FD',
        brightMagenta: '#D8B4FE',
        brightCyan: '#67E8F9',
        brightWhite: '#FFFFFF',
      },
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    try {
      fit.fit();
    } catch {
      // container may not be sized yet
    }

    term.writeln('\x1b[36m============================================================\x1b[0m');
    term.writeln('\x1b[1;37m  Interactive Linux SSH Terminal (xterm-256color)\x1b[0m');
    term.writeln('\x1b[90m  Enter IP, Port, Username, Password above and click Connect\x1b[0m');
    term.writeln('\x1b[36m============================================================\x1b[0m');

    const dataDisposable = term.onData((data) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }));
      }
    });

    const resizeDisposable = term.onResize(({ cols, rows }) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'resize', cols, rows }));
      }
    });

    termRef.current = term;
    fitRef.current = fit;

    const ro = new ResizeObserver(() => {
      try {
        fit.fit();
      } catch {
        // ignore
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      dataDisposable.dispose();
      resizeDisposable.dispose();
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, []);

  // Re-fit when expanding/collapsing fullscreen
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        fitRef.current?.fit();
        termRef.current?.focus();
      } catch {
        // ignore
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [expanded]);

  const handleDisconnect = useCallback(() => {
    const ws = wsRef.current;
    if (ws) {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'disconnect' }));
        } catch {
          // ignore
        }
      }
      try {
        ws.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    setStatus('disconnected');
    setConnectedLabel('');
    setStatusText('اتصال ترمینال قطع شد.');
  }, []);

  const handleConnect = useCallback(async () => {
    onError?.(null);
    const cleanHost = host.trim();
    const cleanUser = username.trim();
    const numPort = Number(port) || 22;

    if (!cleanHost || !cleanUser || (!password && !hasSavedPassword)) {
      const msg = 'برای اتصال به ترمینال SSH، ابتدا آی‌پی، نام کاربری و رمز عبور سرور را در فرم بالا وارد کنید.';
      onError?.(msg);
      termRef.current?.writeln(`\r\n\x1b[31m[Error] ${msg}\x1b[0m`);
      return;
    }

    // Close existing socket if any
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }

    setStatus('connecting');
    setStatusText(`در حال برقراری اتصال SSH به ${cleanUser}@${cleanHost}:${numPort}...`);
    termRef.current?.writeln(`\r\n\x1b[33mConnecting to ${cleanUser}@${cleanHost}:${numPort}...\x1b[0m`);

    let firebaseToken: string | undefined;
    try {
      if (auth.currentUser) {
        firebaseToken = await auth.currentUser.getIdToken();
      }
    } catch {
      // cookie/wallet admin session fallback
    }

    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${wsProto}//${window.location.host}/ws/admin-ssh-terminal`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      try {
        fitRef.current?.fit();
      } catch {
        // ignore
      }
      const cols = termRef.current?.cols || 100;
      const rows = termRef.current?.rows || 28;
      ws.send(
        JSON.stringify({
          type: 'connect',
          token: firebaseToken,
          host: cleanHost,
          port: numPort,
          username: cleanUser,
          password,
          useSavedPassword: !password && hasSavedPassword,
          cols,
          rows,
        })
      );
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as {
          type?: string;
          data?: string;
          message?: string;
          status?: string;
          host?: string;
          port?: number;
          username?: string;
        };

        if (msg.type === 'output' && typeof msg.data === 'string') {
          termRef.current?.write(msg.data);
          return;
        }
        if (msg.type === 'ready') {
          setStatus('connected');
          const label = `${msg.username || cleanUser}@${msg.host || cleanHost}:${msg.port || numPort}`;
          setConnectedLabel(label);
          setStatusText(`متصل به ${label}`);
          termRef.current?.writeln(`\x1b[32mConnected! Interactive shell ready (${label})\x1b[0m\r\n`);
          termRef.current?.focus();
          try {
            fitRef.current?.fit();
          } catch {
            // ignore
          }
          return;
        }
        if (msg.type === 'status') {
          if (msg.status === 'disconnected') {
            setStatus('disconnected');
            setConnectedLabel('');
            setStatusText(msg.message || 'اتصال SSH بسته شد.');
            termRef.current?.writeln(`\r\n\x1b[33m[Disconnected] ${msg.message || 'SSH session closed.'}\x1b[0m`);
          } else if (msg.message) {
            setStatusText(msg.message);
          }
          return;
        }
        if (msg.type === 'error') {
          const errMsg = msg.message || 'خطا در اتصال ترمینال SSH';
          setStatus('disconnected');
          setConnectedLabel('');
          setStatusText(errMsg);
          onError?.(errMsg);
          termRef.current?.writeln(`\r\n\x1b[31m[SSH Error] ${errMsg}\x1b[0m`);
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onerror = () => {
      setStatus('disconnected');
      setConnectedLabel('');
      setStatusText('خطا در اتصال WebSocket به ترمینال.');
      termRef.current?.writeln('\r\n\x1b[31m[WebSocket Error] Could not connect to terminal bridge.\x1b[0m');
    };

    ws.onclose = () => {
      if (wsRef.current === ws) {
        wsRef.current = null;
        setStatus((prev) => (prev === 'disconnected' ? prev : 'disconnected'));
        setConnectedLabel('');
      }
    };
  }, [host, port, username, password, onError]);

  // Trigger connect when parent clicks "Open SSH Terminal" shortcut
  useEffect(() => {
    if (autoConnectTrigger && autoConnectTrigger > 0) {
      void handleConnect();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoConnectTrigger]);

  const sendRawInput = (raw: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || status !== 'connected') {
      return;
    }
    ws.send(JSON.stringify({ type: 'input', data: raw }));
    termRef.current?.focus();
  };

  const handleSendCommandLine = () => {
    if (!cmdDraft.trim()) return;
    sendRawInput(`${cmdDraft}\r`);
    setCmdDraft('');
  };

  const rawTargetDir =
    installDir?.trim() ||
    (domain?.trim()
      ? `/var/www/${domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')}`
      : '/var/www');
  const targetDir = rawTargetDir.replace(/[^a-zA-Z0-9/._-]/g, '') || '/var/www';

  const quickCommands: { label: string; cmd: string }[] = [
    { label: 'وضعیت PM2', cmd: 'pm2 status\r' },
    { label: 'لاگ خطاهای سایت', cmd: 'pm2 logs --lines 50 --nostream\r' },
    { label: 'تست Nginx', cmd: 'nginx -t && systemctl status nginx --no-pager | head -n 15\r' },
    { label: 'نسخه Node', cmd: 'node -v && npm -v\r' },
    { label: 'رم و دیسک', cmd: 'free -h && df -h /\r' },
    { label: 'پوشه سایت', cmd: `cd ${targetDir} && ls -la\r` },
    { label: 'Ctrl+C', cmd: '\x03' },
    { label: 'پاک کردن', cmd: 'clear\r' },
  ];

  const shellWrapperClass = expanded
    ? 'fixed inset-3 z-[70] flex flex-col rounded-2xl border border-cyan-500/40 bg-[#0B101B] shadow-2xl overflow-hidden'
    : 'rounded-xl border border-slate-200 dark:border-[#243047] bg-[#0B101B] overflow-hidden flex flex-col';

  return (
    <div className={shellWrapperClass}>
      {/* Terminal Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-[#101726] border-b border-[#1E293B]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              status === 'connected'
                ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
                : status === 'connecting'
                  ? 'bg-amber-400 animate-pulse'
                  : 'bg-slate-500'
            }`}
          />
          <Terminal className="w-4 h-4 text-cyan-400 shrink-0" />
          <div className="min-w-0">
            <h4 className="text-xs font-bold text-white truncate">
              ترمینال زنده و تعاملی SSH (Interactive Shell)
            </h4>
            <p className="text-[10px] text-slate-400 truncate">
              {connectedLabel ? (
                <span dir="ltr" className="font-mono text-emerald-400">
                  {connectedLabel}
                </span>
              ) : (
                statusText
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {status !== 'connected' ? (
            <button
              type="button"
              disabled={status === 'connecting'}
              onClick={() => void handleConnect()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold transition-colors disabled:opacity-60 cursor-pointer"
            >
              <Plug className="w-3.5 h-3.5" />
              <span>{status === 'connecting' ? 'در حال اتصال...' : 'اتصال به ترمینال SSH'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleDisconnect}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition-colors cursor-pointer"
            >
              <Power className="w-3.5 h-3.5" />
              <span>قطع اتصال</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => termRef.current?.clear()}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            title="پاک کردن صفحه ترمینال"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            title={expanded ? 'خروج از تمام‌صفحه' : 'بزرگنمایی ترمینال'}
          >
            {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Quick Linux Commands Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 bg-[#0D1320] border-b border-[#1E293B]">
        <span className="text-[10px] font-semibold text-slate-400 ml-1">دستورات سریع:</span>
        {quickCommands.map((qc) => (
          <button
            key={qc.label}
            type="button"
            disabled={status !== 'connected'}
            onClick={() => sendRawInput(qc.cmd)}
            className="px-2 py-1 rounded-md border border-slate-700/80 bg-slate-800/70 hover:bg-cyan-600/25 hover:border-cyan-500/50 text-[10px] font-medium text-slate-200 transition-colors disabled:opacity-40 cursor-pointer"
          >
            {qc.label}
          </button>
        ))}
      </div>

      {/* xterm.js Canvas */}
      <div
        dir="ltr"
        onClick={() => termRef.current?.focus()}
        className={`w-full bg-[#070B12] p-2 text-left cursor-text ${
          expanded ? 'flex-1 min-h-0' : 'h-80'
        }`}
      >
        <div ref={containerRef} className="w-full h-full" />
      </div>

      {/* Mobile / Persian-friendly Command Input Bar (in addition to direct typing in xterm) */}
      <div className="flex items-center gap-2 px-3 py-2 bg-[#0D1320] border-t border-[#1E293B]">
        <input
          type="text"
          dir="ltr"
          value={cmdDraft}
          onChange={(e) => setCmdDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleSendCommandLine();
            }
          }}
          disabled={status !== 'connected'}
          placeholder={
            status === 'connected'
              ? 'مستقیماً داخل ترمینال تایپ کنید یا دستور را اینجا بنویسید و Enter بزنید...'
              : 'ابتدا روی دکمه «اتصال به ترمینال SSH» کلیک کنید...'
          }
          className="flex-1 px-3 py-1.5 rounded-lg border border-slate-700 bg-[#070B12] text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500 disabled:opacity-50"
        />
        <button
          type="button"
          disabled={status !== 'connected' || !cmdDraft.trim()}
          onClick={handleSendCommandLine}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer"
        >
          <CornerDownLeft className="w-3.5 h-3.5" />
          <span>ارسال</span>
        </button>
      </div>
    </div>
  );
}
