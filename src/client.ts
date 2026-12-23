import { useSyncExternalStore } from 'react';
import {
  DEFAULT_STATE, createDefaultLayout, parseLayout, reduce,
  type Action, type AudioFrame, type ClientMessage, type Layout, type MicStatus, type Peers, type ServerMessage, type StudioState, type Surface,
} from '../shared/model';
import { mergeScan, type Scan } from '../shared/scan';

export interface Snapshot {
  state: StudioState;
  layout: Layout;
  connected: boolean;
  peers: Peers;
  scan: Scan | null;
  save: 'saved' | 'saving' | 'offline';
}
/** What belongs on the wall now: the saved room, or the unsaved one from a running scan. */
export const shownSurfaces = ({ layout, scan }: Snapshot): Surface[] =>
  scan?.phase === 'edit' ? mergeScan(layout, scan.surfaces, scan.keepOld) : layout.surfaces;
const STORAGE_KEY = 'projector-ar.layout';
const SILENCE_LIMIT_MS = 9000;

function readStoredLayout(): Layout | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? parseLayout(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** Live link to the server. Keeps working on local data while the server is away. */
export class StudioClient {
  snapshot: Snapshot;
  private listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private lastMessage = 0;
  private retry = 0;
  private retryTimer = 0;
  private mic: MicStatus = 'off';
  private liveTimer = 0;
  private saveTimer = 0;
  private undoStack: Layout[] = [];
  /** The scan this phone is running, sent again after a lost connection. */
  private myScan: Scan | null = null;
  /** Our scan ended while the server could not hear it. */
  private endOwed = false;
  private scanTimer = 0;

  constructor(private readonly role: 'projector' | 'remote') {
    this.snapshot = {
      state: DEFAULT_STATE,
      layout: (role === 'projector' && readStoredLayout()) || createDefaultLayout(),
      connected: false, peers: { projectors: 0, remotes: 0, views: [] }, scan: null, save: 'saved',
    };
    this.connect();
    setInterval(() => this.checkAlive(), 3000);
    // A sleeping phone keeps a dead socket; test it the moment the screen is back.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.wake();
    });
    addEventListener('pageshow', () => this.wake());
    addEventListener('online', () => this.wake());
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  private set(part: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...part };
    this.listeners.forEach((fn) => fn());
  }

  private connect() {
    clearTimeout(this.retryTimer);
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    this.ws = ws;
    this.lastMessage = Date.now();
    ws.onopen = () => this.send({ type: 'hello', role: this.role });
    ws.onmessage = (e) => {
      this.lastMessage = Date.now();
      this.receive(JSON.parse(String(e.data)) as ServerMessage);
    };
    ws.onclose = () => { if (ws === this.ws) this.lost(); };
  }
  private lost() {
    this.ws = null;
    if (this.snapshot.connected) this.set({ connected: false });
    clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(() => this.connect(), Math.min(5000, 400 * 1.6 ** this.retry++));
  }
  private drop() {
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
  private wake() {
    if (this.ws?.readyState === WebSocket.CONNECTING) return;
    if (this.ws?.readyState !== WebSocket.OPEN) {
      this.retry = 0;
      this.drop();
      this.connect();
      return;
    }
    const asked = Date.now();
    this.send({ type: 'ping' });
    setTimeout(() => {
      if (this.lastMessage >= asked) return;
      this.retry = 0;
      this.drop();
      this.set({ connected: false });
      this.connect();
    }, 1500);
  }
  private checkAlive() {
    if (!this.ws) return;
    if (Date.now() - this.lastMessage > SILENCE_LIMIT_MS) {
      this.drop();
      this.lost();
    } else {
      this.send({ type: 'ping' });
    }
  }
  private send(msg: ClientMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private receive(msg: ServerMessage) {
    switch (msg.type) {
      case 'init': {
        this.retry = 0;
        const mine = this.snapshot.layout;
        // Edits made while the server was away are newer than its copy: keep and upload them.
        const keepMine = this.role === 'projector' && mine.updatedAt > msg.layout.updatedAt;
        this.set({ connected: true, state: msg.state, peers: msg.peers, layout: keepMine ? mine : msg.layout, scan: this.endOwed ? null : this.myScan ?? msg.scan });
        if (this.endOwed && msg.scan) this.send({ type: 'scan', scan: null });
        this.endOwed = false;
        if (this.myScan) this.send({ type: 'scan', scan: this.myScan });
        if (keepMine) this.persist();
        else this.store();
        if (this.role === 'projector') {
          this.send({ type: 'mic', status: this.mic });
          this.reportView();
        }
        break;
      }
      case 'state': this.set({ state: msg.state }); break;
      case 'scan':
        // Someone else ending the scan ends ours too.
        this.myScan = null;
        this.set({ scan: msg.scan });
        break;
      case 'peers': this.set({ peers: msg.peers }); break;
      case 'layout':
        if (msg.layout.updatedAt > this.snapshot.layout.updatedAt) {
          this.set({ layout: msg.layout });
          this.store();
        }
        break;
      case 'audio': this.onAudio?.(msg.frame); break;
      case 'pong': break;
    }
  }

  dispatch(action: Action) {
    if (this.snapshot.connected) this.send({ type: 'action', action });
    else if (this.role === 'projector') this.set({ state: reduce(this.snapshot.state, action) });
  }
  reportMic(status: MicStatus) {
    this.mic = status;
    this.send({ type: 'mic', status });
    if (!this.snapshot.connected) this.set({ state: { ...this.snapshot.state, micStatus: status } });
  }

  /** Music heard by another page's mic. */
  onAudio?: (frame: AudioFrame) => void;
  shareAudio(frame: AudioFrame) {
    this.send({ type: 'audio', frame });
  }

  soundBlocked = false;
  reportView() {
    this.send({ type: 'view', w: innerWidth, h: innerHeight, soundBlocked: this.soundBlocked });
  }

  /** Shows a scan step on the projector; null ends the scan and brings the saved room back. */
  setScan(scan: Scan | null) {
    this.myScan = scan;
    this.set({ scan });
    this.endOwed = scan === null && !this.snapshot.connected;
    if (scan === null) {
      clearTimeout(this.scanTimer);
      this.scanTimer = 0;
      this.send({ type: 'scan', scan: null });
      return;
    }
    this.scanTimer ||= window.setTimeout(() => {
      this.scanTimer = 0;
      if (this.myScan) this.send({ type: 'scan', scan: this.myScan });
    }, 40);
  }
  /** Returns an error text, or null when saved. */
  async saveScan(surfaces: Surface[], keepOld: boolean): Promise<string | null> {
    try {
      const res = await fetch('/api/scan/save', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ surfaces, keepOld }),
      });
      if (!res.ok) return ((await res.json()) as { error?: string }).error ?? 'The Mac refused to save';
    } catch {
      return 'The Mac did not answer. Your shapes are still here, try again.';
    }
    clearTimeout(this.scanTimer);
    this.scanTimer = 0;
    this.myScan = null;
    this.set({ scan: null });
    return null;
  }

  /** Call once before an edit or drag so it can be undone as one step. */
  checkpoint() {
    this.undoStack.push(this.snapshot.layout);
    if (this.undoStack.length > 60) this.undoStack.shift();
  }
  undo() {
    const previous = this.undoStack.pop();
    if (previous) this.editLayout(() => previous);
  }
  editLayout(edit: (layout: Layout) => Layout) {
    const current = this.snapshot.layout;
    const next = edit(current);
    if (next === current) return;
    this.set({ layout: { ...next, updatedAt: Math.max(Date.now(), current.updatedAt + 1) }, save: 'saving' });
    // Other windows follow a drag live; the disk copy waits until it settles.
    this.liveTimer ||= window.setTimeout(() => {
      this.liveTimer = 0;
      this.send({ type: 'layout', layout: this.snapshot.layout });
    }, 40);
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.persist(), 350);
  }
  private store() {
    if (this.role !== 'projector') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.snapshot.layout));
    } catch (err) {
      console.warn('Browser storage is unavailable:', err);
    }
  }
  private async persist() {
    this.store();
    const layout = this.snapshot.layout;
    let save: Snapshot['save'] = 'offline';
    try {
      const res = await fetch('/api/layout', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(layout),
      });
      if (res.ok) save = 'saved';
    } catch { /* Reported as "offline"; the next connect uploads it. */ }
    if (this.snapshot.layout.updatedAt === layout.updatedAt) this.set({ save });
  }
}

export const useSnapshot = (client: StudioClient) => useSyncExternalStore(client.subscribe, () => client.snapshot);
