/**
 * WebSocket Monitor (GUI + CLI)
 *
 * Usage:
 *   GUI mode (default):
 *     bun run monitor:ws
 *     bun run backend/scripts/ws_monitor.ts --port 3001 --target http://localhost:3000
 *
 *   CLI mode:
 *     bun run monitor:ws:cli -- --token <JWT>
 *     bun run backend/scripts/ws_monitor.ts --cli --username admin --password <PASS> [--topic items]
 */

import { serve, type ServerWebSocket } from "bun";

interface CliArgs {
    cli: boolean;
    port: number;
    target: string;
    token?: string;
    username?: string;
    password?: string;
    topic?: string;
}

function parseArgs(argv: string[]): CliArgs {
    const args: CliArgs = {
        cli: false,
        port: Number(process.env.WS_MONITOR_PORT || 3001),
        target: process.env.WS_MONITOR_TARGET || "http://localhost:3000",
        token: process.env.WS_MONITOR_TOKEN,
        username: process.env.WS_MONITOR_USERNAME,
        password: process.env.WS_MONITOR_PASSWORD,
        topic: process.env.WS_MONITOR_TOPIC,
    };

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--cli") {
            args.cli = true;
        } else if (arg === "--port" && argv[i + 1]) {
            args.port = Number(argv[++i]);
        } else if (arg === "--target" && argv[i + 1]) {
            args.target = argv[++i]!;
        } else if (arg === "--token" && argv[i + 1]) {
            args.token = argv[++i];
        } else if ((arg === "--username" || arg === "-u") && argv[i + 1]) {
            args.username = argv[++i];
        } else if ((arg === "--password" || arg === "-p") && argv[i + 1]) {
            args.password = argv[++i];
        } else if ((arg === "--topic" || arg === "-t") && argv[i + 1]) {
            args.topic = argv[++i];
        } else if (arg === "--help" || arg === "-h") {
            console.log(`WebSocket Monitor (GUI + CLI)

Options:
  --cli                 Run in terminal mode instead of launching the web GUI
  --port <num>          GUI server port (default: 3001)
  --target <url>        Backend HTTP URL (default: http://localhost:3000)
  --token <jwt>         Existing Bearer JWT (CLI mode)
  -u, --username <str>  Username to sign in with (CLI mode)
  -p, --password <str>  Password to sign in with (CLI mode)
  -t, --topic <name>    Filter events by Kafka topic (CLI mode)
`);
            process.exit(0);
        }
    }

    return args;
}

function httpToWsUrl(httpUrl: string): string {
    const trimmed = httpUrl.trim().replace(/\/+$/, "");
    if (trimmed.startsWith("ws://") || trimmed.startsWith("wss://")) {
        return trimmed;
    }
    if (trimmed.startsWith("https://")) {
        return "wss://" + trimmed.slice("https://".length);
    }
    if (trimmed.startsWith("http://")) {
        return "ws://" + trimmed.slice("http://".length);
    }
    return "ws://" + trimmed;
}

async function loginToBackend(
    targetHttpUrl: string,
    username: string,
    password: string
): Promise<{
    ok: boolean;
    status: number;
    data: Record<string, unknown>;
}> {
    const base = targetHttpUrl.trim().replace(/\/+$/, "");
    const res = await fetch(`${base}/users/auth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, data };
}

function createAuthenticatedWebSocket(wsUrl: string, token?: string): WebSocket {
    if (!token) {
        return new WebSocket(wsUrl);
    }
    // Bun's WebSocket constructor accepts `{ headers }` as the 2nd argument at runtime
    const options = { headers: { Authorization: `Bearer ${token}` } };
    return new WebSocket(wsUrl, options as unknown as string[]);
}

// ==================== CLI Mode ====================

async function runCliMonitor(args: CliArgs): Promise<void> {
    let token = args.token;

    if (!token && args.username && args.password) {
        console.log(`[WS Monitor] Signing in as '${args.username}' at ${args.target}...`);
        const login = await loginToBackend(args.target, args.username, args.password);
        if (!login.ok || typeof login.data.token !== "string") {
            console.error(
                `[WS Monitor] Login failed (${login.status}): ${String(login.data.error ?? "Unknown error")}`
            );
            process.exit(1);
        }
        token = login.data.token;
        console.log(`[WS Monitor] Authenticated successfully.`);
    }

    if (!token) {
        console.error(
            "[WS Monitor] Provide --token <JWT> or --username <user> --password <pass> (or set WS_MONITOR_TOKEN)."
        );
        process.exit(1);
    }

    const wsUrl = httpToWsUrl(args.target);
    let reconnectDelay = 1000;

    const connect = () => {
        console.log(`[WS Monitor] Connecting to ${wsUrl}...`);
        const ws = createAuthenticatedWebSocket(wsUrl, token);

        ws.addEventListener("open", () => {
            reconnectDelay = 1000;
            console.log(`[WS Monitor] Connected${args.topic ? ` (filtering topic: ${args.topic})` : ""}. Press Ctrl+C to exit.`);
        });

        ws.addEventListener("message", (event) => {
            const raw = typeof event.data === "string" ? event.data : String(event.data);
            const now = new Date().toISOString();
            try {
                const parsed = JSON.parse(raw) as Record<string, unknown>;
                const topic = typeof parsed.topic === "string" ? parsed.topic : "ws";
                if (args.topic && topic !== args.topic) {
                    return;
                }
                const key = typeof parsed.key === "string" ? parsed.key : "-";
                let payload: unknown = parsed.message ?? parsed;
                if (typeof payload === "string") {
                    try {
                        payload = JSON.parse(payload);
                    } catch {
                        // Keep raw string
                    }
                }
                console.log(
                    `\x1b[90m${now}\x1b[0m \x1b[36m[${topic}]\x1b[0m \x1b[33m${key}\x1b[0m`,
                    typeof payload === "string" ? payload : JSON.stringify(payload)
                );
            } catch {
                if (!args.topic) {
                    console.log(`\x1b[90m${now}\x1b[0m \x1b[35m[raw]\x1b[0m ${raw}`);
                }
            }
        });

        ws.addEventListener("error", () => {
            console.error("[WS Monitor] Connection error (check server status, token validity, or ws:connect permission).");
        });

        ws.addEventListener("close", (ev) => {
            console.log(`[WS Monitor] Disconnected (code=${ev.code}). Reconnecting in ${reconnectDelay / 1000}s...`);
            setTimeout(() => {
                reconnectDelay = Math.min(reconnectDelay * 2, 15000);
                connect();
            }, reconnectDelay);
        });
    };

    connect();
}

// ==================== GUI Mode ====================

interface ProxyClientState {
    upstream: WebSocket | null;
}

function buildMonitorHtml(defaultTarget: string): string {
    const safeTarget = defaultTarget.replace(/"/g, "&quot;");
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>POS WebSocket Monitor</title>
  <style>
    :root {
      --bg: #0f172a;
      --panel: #1e293b;
      --panel-alt: #162033;
      --border: #334155;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --green: #22c55e;
      --red: #ef4444;
      --amber: #f59e0b;
      --purple: #a78bfa;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      display: flex;
      flex-direction: column;
      height: 100vh;
    }
    header {
      background: var(--panel);
      border-bottom: 1px solid var(--border);
      padding: 12px 18px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 16px; }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--red); display: inline-block; }
    .dot.connected { background: var(--green); box-shadow: 0 0 8px var(--green); }
    .dot.connecting { background: var(--amber); }
    .status-pill {
      display: inline-flex; align-items: center; gap: 6px;
      background: var(--panel-alt); border: 1px solid var(--border);
      padding: 4px 10px; border-radius: 999px; font-size: 12px; color: var(--muted);
    }
    .stats { display: flex; gap: 14px; font-size: 12px; color: var(--muted); }
    .stats strong { color: var(--text); }
    .layout {
      display: grid;
      grid-template-columns: 320px 1fr;
      flex: 1;
      min-height: 0;
    }
    @media (max-width: 900px) {
      .layout { grid-template-columns: 1fr; }
    }
    aside {
      background: var(--panel-alt);
      border-right: 1px solid var(--border);
      padding: 14px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .card h3 {
      margin: 0 0 4px 0;
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--muted);
    }
    label { font-size: 12px; color: var(--muted); display: flex; flex-direction: column; gap: 4px; }
    input, textarea {
      background: var(--bg);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 7px 9px;
      font-size: 13px;
      font-family: inherit;
    }
    textarea { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; resize: vertical; }
    .row { display: flex; gap: 8px; }
    button {
      border: 1px solid var(--border);
      background: var(--panel-alt);
      color: var(--text);
      border-radius: 6px;
      padding: 7px 11px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { border-color: var(--accent); }
    button.primary { background: #0284c7; border-color: #0284c7; color: #fff; }
    button.primary:hover { background: #0369a1; }
    button.danger { background: #b91c1c; border-color: #b91c1c; color: #fff; }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .hint { font-size: 11px; color: var(--muted); }
    .error-msg { font-size: 12px; color: #fca5a5; }
    .ok-msg { font-size: 12px; color: #86efac; }
    main {
      display: flex;
      flex-direction: column;
      min-height: 0;
    }
    .toolbar {
      padding: 10px 14px;
      border-bottom: 1px solid var(--border);
      background: var(--panel);
      display: flex;
      gap: 8px;
      align-items: center;
      flex-wrap: wrap;
    }
    .toolbar input { flex: 1; min-width: 180px; }
    .topic-pills {
      padding: 8px 14px;
      border-bottom: 1px solid var(--border);
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
      align-items: center;
      font-size: 12px;
      background: var(--panel-alt);
    }
    .pill {
      padding: 3px 9px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--bg);
      color: var(--muted);
      cursor: pointer;
      user-select: none;
    }
    .pill.active { border-color: var(--accent); color: var(--accent); background: rgba(56, 189, 248, 0.12); }
    .feed {
      flex: 1;
      overflow-y: auto;
      padding: 10px 14px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .event {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 7px;
      padding: 9px 12px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12px;
    }
    .event-head {
      display: flex;
      gap: 8px;
      align-items: center;
      flex-wrap: wrap;
      margin-bottom: 6px;
    }
    .badge {
      padding: 2px 7px;
      border-radius: 4px;
      font-weight: 700;
      font-size: 11px;
      background: rgba(56, 189, 248, 0.18);
      color: var(--accent);
    }
    .badge.system { background: rgba(148, 163, 184, 0.2); color: var(--muted); }
    .badge.error { background: rgba(239, 68, 68, 0.2); color: #fca5a5; }
    .badge.ws { background: rgba(167, 139, 250, 0.2); color: var(--purple); }
    .key { color: var(--amber); font-weight: 600; }
    .ts { color: var(--muted); margin-left: auto; font-size: 11px; }
    pre {
      margin: 0;
      white-space: pre-wrap;
      word-break: break-word;
      color: #cbd5e1;
      background: var(--bg);
      padding: 8px;
      border-radius: 5px;
      max-height: 260px;
      overflow: auto;
    }
    .empty {
      color: var(--muted);
      text-align: center;
      margin: auto;
      padding: 40px 20px;
      font-size: 14px;
    }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <span id="statusDot" class="dot"></span>
      <span>POS WebSocket Monitor</span>
      <span class="status-pill"><span id="statusText">Disconnected</span></span>
    </div>
    <div class="stats">
      <span>Events: <strong id="countTotal">0</strong></span>
      <span>Shown: <strong id="countShown">0</strong></span>
      <span>User: <strong id="activeUser">—</strong></span>
    </div>
  </header>

  <div class="layout">
    <aside>
      <div class="card">
        <h3>Backend Target</h3>
        <label>
          Server URL
          <input id="targetUrl" type="text" value="${safeTarget}" />
        </label>
      </div>

      <div class="card">
        <h3>Sign In (RBAC Auth)</h3>
        <label>
          Username
          <input id="username" type="text" placeholder="admin" autocomplete="username" />
        </label>
        <label>
          Password
          <input id="password" type="password" placeholder="••••••••" autocomplete="current-password" />
        </label>
        <button id="loginBtn" class="primary" type="button">Sign In &amp; Connect</button>
        <div id="authMsg" class="hint">Requires a user with <code>ws:connect</code> permission.</div>
      </div>

      <div class="card">
        <h3>Connection &amp; Token</h3>
        <label>
          Bearer JWT
          <textarea id="tokenInput" rows="3" placeholder="Paste JWT or sign in above..."></textarea>
        </label>
        <div class="row">
          <button id="connectBtn" class="primary" type="button" style="flex:1">Connect</button>
          <button id="disconnectBtn" class="danger" type="button" disabled>Disconnect</button>
        </div>
        <label style="flex-direction:row;align-items:center;gap:6px;cursor:pointer;">
          <input id="autoReconnect" type="checkbox" checked />
          Auto-reconnect on disconnect
        </label>
      </div>

      <div class="card">
        <h3>Send Broadcast Message</h3>
        <textarea id="sendPayload" rows="3" placeholder='{"type":"ping","text":"hello"}'></textarea>
        <button id="sendBtn" type="button" disabled>Send to WebSocket</button>
        <div class="hint">Requires <code>ws:broadcast</code> permission.</div>
      </div>
    </aside>

    <main>
      <div class="toolbar">
        <input id="searchInput" type="text" placeholder="Filter by key, topic, or payload text..." />
        <button id="pauseBtn" type="button">Pause</button>
        <button id="clearBtn" type="button">Clear</button>
        <button id="exportBtn" type="button">Export JSON</button>
      </div>
      <div id="topicPills" class="topic-pills">
        <span style="color:var(--muted)">Topics:</span>
        <span class="pill active" data-topic="__all__">All</span>
      </div>
      <div id="feed" class="feed">
        <div class="empty">Sign in or paste a Bearer token, then click <strong>Connect</strong> to monitor live WebSocket events.</div>
      </div>
    </main>
  </div>

  <script>
    const state = {
      proxyWs: null,
      connected: false,
      paused: false,
      selectedTopic: '__all__',
      topics: new Set(),
      events: [],
      reconnectTimer: null,
      manualDisconnect: false,
    };

    const $ = (id) => document.getElementById(id);

    function setStatus(status, label) {
      const dot = $('statusDot');
      dot.className = 'dot' + (status ? ' ' + status : '');
      $('statusText').textContent = label;
      state.connected = status === 'connected';
      $('disconnectBtn').disabled = !state.connected && status !== 'connecting';
      $('sendBtn').disabled = !state.connected;
    }

    function escapeHtml(str) {
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function addTopicPill(topic) {
      if (!topic || state.topics.has(topic)) return;
      state.topics.add(topic);
      const pill = document.createElement('span');
      pill.className = 'pill';
      pill.dataset.topic = topic;
      pill.textContent = topic;
      pill.addEventListener('click', () => selectTopic(topic));
      $('topicPills').appendChild(pill);
    }

    function selectTopic(topic) {
      state.selectedTopic = topic;
      document.querySelectorAll('#topicPills .pill').forEach((el) => {
        el.classList.toggle('active', el.dataset.topic === topic);
      });
      renderFeed();
    }

    document.querySelector('#topicPills .pill[data-topic="__all__"]')
      .addEventListener('click', () => selectTopic('__all__'));

    function pushEvent(evt) {
      state.events.unshift(evt);
      if (state.events.length > 500) state.events.pop();
      addTopicPill(evt.topic);
      $('countTotal').textContent = String(state.events.length);
      if (!state.paused) {
        renderFeed();
      }
    }

    function matchesFilter(evt) {
      if (state.selectedTopic !== '__all__' && evt.topic !== state.selectedTopic) return false;
      const q = $('searchInput').value.trim().toLowerCase();
      if (!q) return true;
      return (
        evt.topic.toLowerCase().includes(q) ||
        evt.key.toLowerCase().includes(q) ||
        evt.displayPayload.toLowerCase().includes(q)
      );
    }

    function renderFeed() {
      const feed = $('feed');
      const filtered = state.events.filter(matchesFilter);
      $('countShown').textContent = String(filtered.length);

      if (filtered.length === 0) {
        feed.innerHTML = '<div class="empty">No matching events yet.</div>';
        return;
      }

      feed.innerHTML = filtered.map((evt) => {
        const badgeClass =
          evt.topic === 'system' ? 'badge system' :
          evt.topic === 'error' ? 'badge error' :
          evt.topic === 'ws' ? 'badge ws' : 'badge';
        const partition = evt.partition !== undefined ? '<span>p' + escapeHtml(evt.partition) + '</span>' : '';
        return (
          '<div class="event">' +
            '<div class="event-head">' +
              '<span class="' + badgeClass + '">' + escapeHtml(evt.topic) + '</span>' +
              '<span class="key">' + escapeHtml(evt.key) + '</span>' +
              partition +
              '<span class="ts">' + escapeHtml(evt.receivedAt) + '</span>' +
            '</div>' +
            '<pre>' + escapeHtml(evt.displayPayload) + '</pre>' +
          '</div>'
        );
      }).join('');
    }

    function parseIncomingMessage(raw) {
      const receivedAt = new Date().toLocaleTimeString();
      try {
        const obj = JSON.parse(raw);
        const topic = typeof obj.topic === 'string' ? obj.topic : (obj.error ? 'error' : 'ws');
        const key = typeof obj.key === 'string' ? obj.key : (obj.from ? 'from:' + obj.from : 'message');
        let payload = obj.message !== undefined ? obj.message : obj;
        if (typeof payload === 'string') {
          try { payload = JSON.parse(payload); } catch {}
        }
        const displayPayload = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
        return { topic, key, partition: obj.partition, receivedAt, displayPayload, raw: obj };
      } catch {
        return { topic: 'ws', key: 'raw', receivedAt, displayPayload: String(raw), raw };
      }
    }

    function connect() {
      clearTimeout(state.reconnectTimer);
      state.manualDisconnect = false;
      const token = $('tokenInput').value.trim();
      const target = $('targetUrl').value.trim();
      if (!token) {
        $('authMsg').className = 'error-msg';
        $('authMsg').textContent = 'Please sign in or provide a Bearer token first.';
        return;
      }

      if (state.proxyWs) {
        try { state.proxyWs.close(); } catch {}
      }

      setStatus('connecting', 'Connecting...');
      const proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
      const proxyWs = new WebSocket(proto + location.host + '/stream');
      state.proxyWs = proxyWs;

      proxyWs.addEventListener('open', () => {
        proxyWs.send(JSON.stringify({ type: 'connect', target, token }));
      });

      proxyWs.addEventListener('message', (event) => {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }

        if (msg.type === 'status') {
          setStatus(msg.status, msg.label);
          if (msg.detail) {
            pushEvent({
              topic: msg.status === 'error' ? 'error' : 'system',
              key: msg.label,
              receivedAt: new Date().toLocaleTimeString(),
              displayPayload: msg.detail,
            });
          }
          if (msg.status === 'disconnected' && !state.manualDisconnect && $('autoReconnect').checked) {
            state.reconnectTimer = setTimeout(connect, 3000);
          }
        } else if (msg.type === 'message') {
          pushEvent(parseIncomingMessage(msg.data));
        }
      });

      proxyWs.addEventListener('close', () => {
        setStatus('', 'Disconnected');
      });
    }

    function disconnect() {
      state.manualDisconnect = true;
      clearTimeout(state.reconnectTimer);
      if (state.proxyWs) {
        try {
          state.proxyWs.send(JSON.stringify({ type: 'disconnect' }));
          state.proxyWs.close();
        } catch {}
        state.proxyWs = null;
      }
      setStatus('', 'Disconnected');
    }

    $('loginBtn').addEventListener('click', async () => {
      const target = $('targetUrl').value.trim();
      const username = $('username').value.trim();
      const password = $('password').value;
      const authMsg = $('authMsg');

      if (!username || !password) {
        authMsg.className = 'error-msg';
        authMsg.textContent = 'Enter both username and password.';
        return;
      }

      authMsg.className = 'hint';
      authMsg.textContent = 'Signing in...';

      try {
        const res = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target, username, password }),
        });
        const data = await res.json();
        if (!res.ok || !data.token) {
          authMsg.className = 'error-msg';
          authMsg.textContent = data.error || ('Login failed (' + res.status + ')');
          return;
        }

        $('tokenInput').value = data.token;
        $('activeUser').textContent = (data.user?.username || username) +
          (Array.isArray(data.user?.roles) ? ' (' + data.user.roles.join(', ') + ')' : '');
        authMsg.className = 'ok-msg';
        authMsg.textContent = 'Authenticated! Expires ' + new Date(data.expiresAt).toLocaleTimeString();
        connect();
      } catch (err) {
        authMsg.className = 'error-msg';
        authMsg.textContent = 'Could not reach backend: ' + err;
      }
    });

    $('connectBtn').addEventListener('click', connect);
    $('disconnectBtn').addEventListener('click', disconnect);

    $('sendBtn').addEventListener('click', () => {
      const payload = $('sendPayload').value;
      if (!payload || !state.proxyWs || !state.connected) return;
      state.proxyWs.send(JSON.stringify({ type: 'send', data: payload }));
      pushEvent({
        topic: 'ws',
        key: 'outbound',
        receivedAt: new Date().toLocaleTimeString(),
        displayPayload: payload,
      });
    });

    $('searchInput').addEventListener('input', renderFeed);

    $('pauseBtn').addEventListener('click', () => {
      state.paused = !state.paused;
      $('pauseBtn').textContent = state.paused ? 'Resume' : 'Pause';
      if (!state.paused) renderFeed();
    });

    $('clearBtn').addEventListener('click', () => {
      state.events = [];
      $('countTotal').textContent = '0';
      renderFeed();
    });

    $('exportBtn').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state.events, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ws-events-' + Date.now() + '.json';
      a.click();
      URL.revokeObjectURL(url);
    });
  </script>
</body>
</html>`;
}

function runGuiMonitor(args: CliArgs): void {
    const html = buildMonitorHtml(args.target);

    const server = serve<ProxyClientState>({
        port: args.port,
        hostname: "127.0.0.1",

        async fetch(req, server) {
            const url = new URL(req.url);

            if (url.pathname === "/stream") {
                if (server.upgrade(req, { data: { upstream: null } })) {
                    return;
                }
                return new Response("Upgrade failed", { status: 400 });
            }

            if (url.pathname === "/api/login" && req.method === "POST") {
                try {
                    const body = (await req.json()) as {
                        target?: string;
                        username?: string;
                        password?: string;
                    };
                    const target = body.target || args.target;
                    const login = await loginToBackend(target, body.username ?? "", body.password ?? "");
                    return Response.json(login.data, { status: login.status });
                } catch (err) {
                    return Response.json(
                        { error: `Failed to reach backend: ${err instanceof Error ? err.message : String(err)}` },
                        { status: 502 }
                    );
                }
            }

            if (url.pathname === "/" || url.pathname === "/index.html") {
                return new Response(html, {
                    headers: { "Content-Type": "text/html; charset=utf-8" },
                });
            }

            return new Response("Not Found", { status: 404 });
        },

        websocket: {
            open(_ws) {
                // Waits for client "connect" message containing target + token
            },
            message(ws: ServerWebSocket<ProxyClientState>, raw) {
                let cmd: { type?: string; target?: string; token?: string; data?: string };
                try {
                    cmd = JSON.parse(typeof raw === "string" ? raw : raw.toString("utf8"));
                } catch {
                    return;
                }

                if (cmd.type === "disconnect") {
                    if (ws.data.upstream) {
                        try { ws.data.upstream.close(); } catch {}
                        ws.data.upstream = null;
                    }
                    ws.send(JSON.stringify({ type: "status", status: "disconnected", label: "Disconnected" }));
                    return;
                }

                if (cmd.type === "send") {
                    if (ws.data.upstream && ws.data.upstream.readyState === WebSocket.OPEN && cmd.data !== undefined) {
                        ws.data.upstream.send(cmd.data);
                    }
                    return;
                }

                if (cmd.type === "connect") {
                    if (ws.data.upstream) {
                        try { ws.data.upstream.close(); } catch {}
                        ws.data.upstream = null;
                    }

                    const wsUrl = httpToWsUrl(cmd.target || args.target);
                    const token = cmd.token || "";

                    const upstream = createAuthenticatedWebSocket(wsUrl, token || undefined);
                    ws.data.upstream = upstream;

                    upstream.addEventListener("open", () => {
                        ws.send(JSON.stringify({
                            type: "status",
                            status: "connected",
                            label: "Connected",
                            detail: `Connected to ${wsUrl}`,
                        }));
                    });

                    upstream.addEventListener("message", (event) => {
                        const data = typeof event.data === "string" ? event.data : String(event.data);
                        ws.send(JSON.stringify({ type: "message", data }));
                    });

                    upstream.addEventListener("error", () => {
                        ws.send(JSON.stringify({
                            type: "status",
                            status: "error",
                            label: "Connection Error",
                            detail: `Failed to connect to ${wsUrl}. Verify backend is running, JWT is valid, and user has 'ws:connect' permission.`,
                        }));
                    });

                    upstream.addEventListener("close", (ev) => {
                        if (ws.data.upstream === upstream) {
                            ws.data.upstream = null;
                        }
                        ws.send(JSON.stringify({
                            type: "status",
                            status: "disconnected",
                            label: "Disconnected",
                            detail: `Closed (code=${ev.code}${ev.reason ? `, reason=${ev.reason}` : ""})`,
                        }));
                    });
                }
            },
            close(ws: ServerWebSocket<ProxyClientState>) {
                if (ws.data.upstream) {
                    try { ws.data.upstream.close(); } catch {}
                    ws.data.upstream = null;
                }
            },
        },
    });

    console.log(`WebSocket Monitor GUI running at http://${server.hostname}:${server.port}`);
    console.log(`Default backend target: ${args.target}`);
    console.log(`Tip: pass --cli for terminal-only monitoring.`);
}

const args = parseArgs(process.argv.slice(2));
if (args.cli) {
    void runCliMonitor(args);
} else {
    runGuiMonitor(args);
}
