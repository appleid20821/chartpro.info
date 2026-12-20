import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Client as SshClient, ClientChannel } from 'ssh2';
import { WebSocket, WebSocketServer } from 'ws';
import type { AccessControlHandle } from './accessControl.ts';
import { connectSsh, validateSshInput } from './sshDeployer.ts';

interface TerminalClientMessage {
  type?: string;
  token?: string;
  walletAddress?: string;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  cols?: number;
  rows?: number;
  data?: string;
}

const IDLE_TIMEOUT_MS = 20 * 60 * 1000; // 20 minutes idle disconnect

function clampDims(cols?: number, rows?: number): { cols: number; rows: number } {
  const safeCols = Number.isFinite(Number(cols)) ? Math.max(40, Math.min(300, Math.floor(Number(cols)))) : 100;
  const safeRows = Number.isFinite(Number(rows)) ? Math.max(12, Math.min(100, Math.floor(Number(rows)))) : 28;
  return { cols: safeCols, rows: safeRows };
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // ignore closed socket
    }
  }
}

export function registerSshTerminalWs(
  httpServer: HttpServer,
  accessControl: AccessControlHandle
): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  httpServer.on('upgrade', (req: IncomingMessage, socket, head) => {
    const rawUrl = req.url || '';
    const pathname = rawUrl.split('?')[0];
    if (pathname !== '/ws/admin-ssh-terminal') {
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    let sshClient: SshClient | null = null;
    let shellStream: ClientChannel | null = null;
    let connected = false;
    let connecting = false;
    let alive = true;
    let idleTimer: NodeJS.Timeout | null = null;

    const cleanupSsh = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (shellStream) {
        try {
          shellStream.close();
        } catch {
          // ignore
        }
        shellStream = null;
      }
      if (sshClient) {
        try {
          sshClient.end();
        } catch {
          // ignore
        }
        sshClient = null;
      }
      connected = false;
      connecting = false;
    };

    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        sendJson(ws, {
          type: 'status',
          status: 'disconnected',
          message: 'اتصال ترمینال به دلیل عدم فعالیت طولانی بسته شد.',
        });
        cleanupSsh();
        if (ws.readyState === WebSocket.OPEN) ws.close(1000, 'Idle timeout');
      }, IDLE_TIMEOUT_MS);
    };

    // Require authentication + connect handshake within 15 seconds
    const authTimeout = setTimeout(() => {
      if (!connected && !connecting && ws.readyState === WebSocket.OPEN) {
        ws.close(4001, 'Connect timeout');
      }
    }, 15_000);

    const pingInterval = setInterval(() => {
      if (!alive) {
        cleanupSsh();
        ws.terminate();
        return;
      }
      alive = false;
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }, 25_000);

    ws.on('pong', () => {
      alive = true;
    });

    ws.on('message', async (raw) => {
      let msg: TerminalClientMessage;
      try {
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        if (text.length > 32_768) return;
        msg = JSON.parse(text) as TerminalClientMessage;
      } catch {
        return;
      }

      if (msg.type === 'connect') {
        if (connected || connecting) return;
        connecting = true;
        clearTimeout(authTimeout);

        try {
          // 1. Strict server-side admin verification
          const auth = await accessControl.resolveRequestChatAuth(
            { headers: req.headers },
            typeof msg.token === 'string' ? msg.token : undefined,
            typeof msg.walletAddress === 'string' ? msg.walletAddress : undefined
          );
          if (!auth.authenticated || !auth.isAdmin) {
            sendJson(ws, {
              type: 'error',
              message: 'دسترسی غیرمجاز: فقط مدیر سایت اجازه باز کردن ترمینال SSH را دارد.',
            });
            ws.close(4003, 'Admin required');
            return;
          }

          // 2. Validate host (blocks private/loopback/metadata IPs & pins resolved public IP)
          const cfg = await validateSshInput(
            {
              domain: '',
              host: String(msg.host || ''),
              port: Number(msg.port ?? 22),
              username: String(msg.username || ''),
              password: String(msg.password || ''),
              useSavedPassword: Boolean((msg as { useSavedPassword?: boolean }).useSavedPassword),
            },
            false
          );
          // Scrub password from message object ASAP
          msg.password = '';

          sendJson(ws, {
            type: 'status',
            status: 'connecting',
            message: `در حال اتصال به ${cfg.username}@${cfg.host}:${cfg.port}...`,
          });

          const conn = await connectSsh(cfg);
          cfg.password = '';
          sshClient = conn;

          const { cols, rows } = clampDims(msg.cols, msg.rows);

          conn.on('close', () => {
            sendJson(ws, {
              type: 'status',
              status: 'disconnected',
              message: 'اتصال SSH بسته شد.',
            });
            cleanupSsh();
          });

          conn.on('error', (err) => {
            sendJson(ws, {
              type: 'error',
              message: err?.message || 'خطا در ارتباط SSH',
            });
            cleanupSsh();
          });

          conn.shell(
            {
              term: 'xterm-256color',
              cols,
              rows,
            },
            (err, stream) => {
              if (err || !stream) {
                sendJson(ws, {
                  type: 'error',
                  message: err?.message || 'باز کردن شل تعاملی (PTY) روی سرور ناموفق بود.',
                });
                cleanupSsh();
                return;
              }

              shellStream = stream;
              connected = true;
              connecting = false;
              resetIdleTimer();

              sendJson(ws, {
                type: 'ready',
                host: cfg.host,
                port: cfg.port,
                username: cfg.username,
              });

              stream.on('data', (chunk: Buffer) => {
                resetIdleTimer();
                sendJson(ws, { type: 'output', data: chunk.toString('utf8') });
              });

              stream.stderr.on('data', (chunk: Buffer) => {
                resetIdleTimer();
                sendJson(ws, { type: 'output', data: chunk.toString('utf8') });
              });

              stream.on('close', () => {
                sendJson(ws, {
                  type: 'status',
                  status: 'disconnected',
                  message: 'نشست ترمینال SSH پایان یافت.',
                });
                cleanupSsh();
              });
            }
          );
        } catch (err) {
          connecting = false;
          sendJson(ws, {
            type: 'error',
            message: err instanceof Error ? err.message : 'اتصال به ترمینال SSH ناموفق بود.',
          });
          cleanupSsh();
        }
        return;
      }

      if (msg.type === 'input' && shellStream && connected && typeof msg.data === 'string') {
        resetIdleTimer();
        try {
          shellStream.write(msg.data);
        } catch {
          // ignore write error on closing stream
        }
        return;
      }

      if (msg.type === 'resize' && shellStream && connected) {
        const { cols, rows } = clampDims(msg.cols, msg.rows);
        try {
          shellStream.setWindow(rows, cols, 0, 0);
        } catch {
          // ignore
        }
        return;
      }

      if (msg.type === 'disconnect') {
        cleanupSsh();
        sendJson(ws, {
          type: 'status',
          status: 'disconnected',
          message: 'اتصال ترمینال توسط شما قطع شد.',
        });
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      clearInterval(pingInterval);
      cleanupSsh();
    });

    ws.on('error', () => {
      clearTimeout(authTimeout);
      clearInterval(pingInterval);
      cleanupSsh();
    });
  });
}
