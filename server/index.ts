import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  DEFAULT_STATE, parseAudio, parseLayout, parseSurfaces, reduce,
  type ClientMessage, type MicStatus, type Peers, type ServerInfo, type ServerMessage, type StudioState, type View,
} from '../shared/model.js';
import { mergeScan, parseScan, type Scan } from '../shared/scan.js';
import { getLanIp } from './net.js';
import { LayoutStore } from './store.js';

const isDev = process.env.NODE_ENV === 'development';
// npm runs every script from the project root.
const root = process.cwd();
const clientDir = path.join(root, 'dist/client');
const port = Number(process.env.PORT || 3333);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`PORT must be a number from 1 to 65535, got "${process.env.PORT}".`);
  process.exit(1);
}
if (!isDev && !existsSync(path.join(clientDir, 'index.html'))) {
  console.error('No build found. Run "npm run build" first.');
  process.exit(1);
}

const store = new LayoutStore(process.env.ROOM_LAYOUT_PATH || path.join(root, 'room-layout.json'));
let state: StudioState = DEFAULT_STATE;
/** Room scan in progress. Lives in memory only, so dropping it brings the saved room straight back. */
let scan: Scan | null = null;
let scanOwner: WebSocket | null = null;
let scanSeen = 0;
const SCAN_TIMEOUT_MS = 10 * 60_000;

const info = (): ServerInfo => {
  const lanIp = getLanIp();
  return {
    port, lanIp,
    projectorUrl: `http://localhost:${port}/projector`,
    remoteUrl: `http://${lanIp ?? 'localhost'}:${port}/remote`,
  };
};

const app = express();
app.disable('x-powered-by');
app.use('/api', express.json({ limit: '2mb' }), (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.get('/api/info', (_req, res) => { res.json(info()); });
app.get('/api/state', (_req, res) => { res.json(state); });
app.get('/api/layout', (_req, res) => { res.json(store.layout); });
app.put('/api/layout', (req, res) => {
  let layout;
  try {
    layout = parseLayout(req.body);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
    return;
  }
  layout.updatedAt ||= Date.now();
  const isNew = layout.updatedAt !== store.layout.updatedAt;
  if (!store.set(layout)) {
    res.status(409).json({ error: 'A newer layout is already saved' });
    return;
  }
  store.flush();
  if (isNew) broadcast({ type: 'layout', layout });
  res.json({ ok: true, updatedAt: layout.updatedAt });
});
app.post('/api/scan/save', (req, res) => {
  const old = store.layout;
  let layout;
  try {
    const surfaces = parseSurfaces(req.body?.surfaces);
    if (!surfaces.length) throw new Error('There are no shapes to save');
    layout = parseLayout({
      ...old, surfaces: mergeScan(old, surfaces, req.body.keepOld === true), updatedAt: Math.max(Date.now(), old.updatedAt + 1),
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
    return;
  }
  try {
    store.saveScan(layout);
  } catch (err) {
    res.status(500).json({ error: `Could not write the room file: ${(err as Error).message}` });
    return;
  }
  broadcast({ type: 'layout', layout });
  setScan(null);
  res.json({ ok: true });
});
app.use('/api', (_req, res) => { res.status(404).json({ error: 'Not found' }); });

if (isDev) {
  const { createServer: createVite } = await import('vite');
  const vite = await createVite({ server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
} else {
  app.use('/assets', express.static(path.join(clientDir, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  app.get(['/', '/projector', '/remote'], (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(clientDir, 'index.html'));
  });
}

const server = createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
interface Client { role: 'projector' | 'remote' | null; alive: boolean; mic: MicStatus; view: View | null }
const clients = new Map<WebSocket, Client>();

function send(ws: WebSocket, msg: ServerMessage) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
function broadcast(msg: ServerMessage, except?: WebSocket) {
  const data = JSON.stringify(msg);
  for (const ws of clients.keys()) if (ws !== except && ws.readyState === WebSocket.OPEN) ws.send(data);
}
const peers = (): Peers => {
  const roles = [...clients.values()].map((c) => c.role);
  return {
    projectors: roles.filter((r) => r === 'projector').length,
    remotes: roles.filter((r) => r === 'remote').length,
    views: [...clients.values()].flatMap((c) => c.view ?? []),
  };
};
function setState(next: StudioState) {
  if (next === state) return;
  state = next;
  broadcast({ type: 'state', state });
}
function setScan(next: Scan | null, owner: WebSocket | null = null) {
  scanOwner = owner;
  scanSeen = Date.now();
  if (next === scan) return;
  scan = next;
  // The phone doing the scan already has this; everyone hears about the end.
  broadcast({ type: 'scan', scan }, next && owner ? owner : undefined);
}
/** One live projector mic is enough for the room to count as live. */
function refreshMic() {
  const all = [...clients.values()].map((c) => c.mic);
  const micStatus = (['live', 'pending', 'error', 'absent'] as const).find((s) => all.includes(s)) ?? 'off';
  if (micStatus !== state.micStatus) setState({ ...state, micStatus });
}

server.on('upgrade', (req, socket, head) => {
  const { pathname } = new URL(req.url ?? '/', 'http://x');
  // Other websites open in the browser must not be able to drive the projector.
  const { origin, host } = req.headers;
  const sameOrigin = !origin || (URL.canParse(origin) && new URL(origin).host === host);
  if (pathname !== '/ws' || !sameOrigin) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws, req) => {
  const client: Client = { role: null, alive: true, mic: 'off', view: null };
  const from = (req.socket.remoteAddress ?? '').replace('::ffff:', '');
  const where = /^(127\.|::1$)/.test(from) || from === getLanIp() ? 'This Mac' : `Screen at ${from}`;
  clients.set(ws, client);
  ws.on('error', () => ws.terminate());
  ws.on('pong', () => { client.alive = true; });
  ws.on('close', () => {
    clients.delete(ws);
    refreshMic();
    broadcast({ type: 'peers', peers: peers() });
  });
  ws.on('message', (data) => {
    client.alive = true;
    try {
      handle(ws, client, where, JSON.parse(data.toString()) as ClientMessage);
    } catch (err) {
      console.warn(`Ignored a bad message: ${(err as Error).message}`);
    }
  });
});

function handle(ws: WebSocket, client: Client, where: string, msg: ClientMessage) {
  switch (msg.type) {
    case 'hello':
      client.role = msg.role === 'projector' ? 'projector' : 'remote';
      send(ws, { type: 'init', state, layout: store.layout, peers: peers(), scan });
      broadcast({ type: 'peers', peers: peers() }, ws);
      break;
    case 'ping':
      if (ws === scanOwner) scanSeen = Date.now();
      send(ws, { type: 'pong' });
      break;
    case 'action':
      setState(reduce(state, msg.action));
      break;
    case 'mic':
      if (client.role === 'projector' && ['off', 'absent', 'pending', 'live', 'error'].includes(msg.status)) {
        client.mic = msg.status;
        refreshMic();
      }
      break;
    case 'audio': {
      const frame = client.mic === 'live' ? parseAudio(msg.frame) : null;
      if (!frame) break;
      for (const [other, c] of clients) if (c.role === 'projector' && c.mic !== 'live') send(other, { type: 'audio', frame });
      break;
    }
    case 'view':
      if (client.role === 'projector' && msg.w > 0 && msg.h > 0 && msg.w < 20_000 && msg.h < 20_000) {
        client.view = { w: msg.w, h: msg.h, label: where, soundBlocked: msg.soundBlocked === true };
        broadcast({ type: 'peers', peers: peers() });
      }
      break;
    case 'scan':
      setScan(msg.scan === null ? null : parseScan(msg.scan), ws);
      break;
    case 'layout': {
      const layout = parseLayout(msg.layout);
      if (store.set(layout)) broadcast({ type: 'layout', layout }, ws);
      break;
    }
  }
}

const heartbeat = setInterval(() => {
  // A phone that never came back must not leave markers on the wall.
  if (scan && Date.now() - scanSeen > SCAN_TIMEOUT_MS) setScan(null);
  for (const [ws, client] of clients) {
    if (!client.alive) { ws.terminate(); continue; }
    client.alive = false;
    ws.ping();
  }
}, 15_000);

server.on('error', (err: NodeJS.ErrnoException) => {
  console.error(err.code === 'EADDRINUSE'
    ? `Port ${port} is already in use. Try: PORT=${port + 1} npm start`
    : `Server error: ${err.message}`);
  process.exit(1);
});
server.listen(port, '0.0.0.0', () => {
  const { lanIp, projectorUrl, remoteUrl } = info();
  console.log('\n  Projector AR is running\n');
  console.log(`  Local Projector URL:   ${projectorUrl}`);
  console.log(`  LAN Phone Remote URL:  ${remoteUrl}`);
  if (!lanIp) console.log('\n  No Wi-Fi or Ethernet found. Join a network so your phone can connect.');
  console.log('\n  Press Ctrl+C to stop.\n');
});

function shutdown() {
  clearInterval(heartbeat);
  if (store.dirty) store.flush();
  for (const ws of clients.keys()) ws.terminate();
  server.close(() => process.exit(0));
  server.closeAllConnections();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
