import { useCallback, useEffect, useRef, useState } from 'react';
import { SCENES } from '../../shared/model';
import { AudioEngine } from '../audio/engine';
import { NubesSound } from '../audio/nubesSound';
import { StudioClient, useSnapshot } from '../client';
import { Icon } from '../ui';
import { handlesOf, movePart, type Size } from './geometry';
import { Inspector, duplicateSurface } from './Inspector';
import { Overlay, replaceSurface, type Selection } from './Overlay';
import { QrCard } from './QrCard';
import { ScanLayer } from './ScanLayer';
import { Stage } from './Stage';

const client = new StudioClient('projector');
const engine = new AudioEngine();
engine.onMicStatus = (status) => client.reportMic(status);
client.onAudio = (frame) => engine.receive(frame);
const sound = new NubesSound();
sound.onBlocked = (blocked) => { client.soundBlocked = blocked; client.reportView(); };
document.addEventListener('visibilitychange', () => { if (document.hidden) sound.hush(); });
const INPUT_KEY = 'projector-ar.audio-input';

const SHARE_MS = 33;
/** Passes what this page's mic hears on to the other screens. A worker keeps time, because hidden tabs slow their own timers down. */
function useSharedMic(live: boolean) {
  useEffect(() => {
    if (!live) return;
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${SHARE_MS})`], { type: 'text/javascript' }));
    const timer = new Worker(url);
    let last = performance.now();
    timer.onmessage = () => {
      const now = performance.now();
      engine.keepUp((now - last) / 1000, client.snapshot.state);
      last = now;
      if (engine.micStatus === 'live') client.shareAudio(engine.frame);
    };
    return () => { timer.terminate(); URL.revokeObjectURL(url); };
  }, [live]);
}

const viewport = (): Size => ({ w: innerWidth, h: innerHeight });
function toggleFullscreen() {
  const change = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  change.catch((err: unknown) => console.warn('Fullscreen refused:', err));
}

/** Stops the display from sleeping during a show. */
function useWakeLock() {
  useEffect(() => {
    const lock = () => { if (!document.hidden) navigator.wakeLock?.request('screen').catch(() => {}); };
    lock();
    document.addEventListener('visibilitychange', lock);
    return () => document.removeEventListener('visibilitychange', lock);
  }, []);
}

/** True while the mouse has moved recently. */
function useActivity(ms: number) {
  const [active, setActive] = useState(true);
  useEffect(() => {
    let timer = 0;
    const poke = () => {
      setActive(true);
      clearTimeout(timer);
      timer = window.setTimeout(() => setActive(false), ms);
    };
    poke();
    addEventListener('pointermove', poke);
    addEventListener('pointerdown', poke);
    return () => {
      clearTimeout(timer);
      removeEventListener('pointermove', poke);
      removeEventListener('pointerdown', poke);
    };
  }, [ms]);
  return active;
}

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export default function Projector() {
  const snap = useSnapshot(client);
  const { state, layout } = snap;
  const [size, setSize] = useState(viewport);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [panel, setPanel] = useState(true);
  const [pinned, setPinned] = useState(false);
  const [overHud, setOverHud] = useState(false);
  const [inputId, setInputId] = useState(() => localStorage.getItem(INPUT_KEY) ?? '');
  const active = useActivity(4000);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  useWakeLock();
  useSharedMic(state.audioMode === 'mic');

  useEffect(() => {
    const onResize = () => { setSize(viewport()); client.reportView(); };
    addEventListener('resize', onResize);
    return () => removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (state.audioMode !== 'mic') return;
    void engine.startMic(inputId || undefined);
    return () => engine.stopMic();
  }, [state.audioMode, inputId]);

  useEffect(() => {
    if (state.calibration) setPanel(true);
    else setSelection(null);
  }, [state.calibration]);

  const calibrationKey = useCallback((e: KeyboardEvent): boolean => {
    const sel = selectionRef.current;
    const { layout: l } = client.snapshot;
    const surface = l.surfaces.find((s) => s.id === sel?.id);
    const v = viewport();
    if (!sel || !surface) return false;
    const arrow = ARROWS[e.key];
    if (arrow) {
      const step = e.shiftKey ? 10 : 1;
      if (!e.repeat) client.checkpoint();
      client.editLayout((x) => replaceSurface(x, movePart(surface, sel.part, arrow[0] * step, arrow[1] * step, v)));
      return true;
    }
    switch (e.key) {
      case 'Tab': {
        const parts = ['all' as const, ...handlesOf(surface, v).map((h) => h.part).filter((p) => p !== 'all')];
        const at = parts.indexOf(sel.part);
        setSelection({ id: sel.id, part: parts[(at + (e.shiftKey ? parts.length - 1 : 1)) % parts.length] });
        return true;
      }
      case 'Escape': setSelection(null); return true;
      case 'Delete':
      case 'Backspace':
        client.checkpoint();
        client.editLayout((x) => ({ ...x, surfaces: x.surfaces.filter((s) => s.id !== sel.id) }));
        setSelection(null);
        return true;
      case 'd':
      case 'D': {
        const copy = duplicateSurface(surface);
        client.checkpoint();
        client.editLayout((x) => ({ ...x, surfaces: [...x.surfaces, copy] }));
        setSelection({ id: copy.id, part: 'all' });
        return true;
      }
      default: return false;
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      engine.resume();
      sound.resume();
      const el = e.target instanceof HTMLElement ? e.target : null;
      const isRange = el instanceof HTMLInputElement && el.type === 'range';
      if (el?.matches('input, select, textarea') && !isRange) return;
      if (isRange && (e.key in ARROWS || e.key === 'Tab')) return;
      const { blackout } = client.snapshot.state;
      // During a phone scan the panel is hidden, so its keys must not change the saved room.
      const calibration = client.snapshot.state.calibration && !client.snapshot.scan;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && calibration) {
        e.preventDefault();
        client.undo();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (calibration && !blackout && calibrationKey(e)) {
        e.preventDefault();
        return;
      }
      if (e.repeat) return;
      const actions: Record<string, () => void> = {
        ' ': () => client.dispatch({ type: 'toggle', key: 'playing' }),
        ArrowRight: () => client.dispatch({ type: 'step', dir: 1 }),
        ArrowLeft: () => client.dispatch({ type: 'step', dir: -1 }),
        b: () => client.dispatch({ type: 'toggle', key: 'blackout' }),
        s: () => client.dispatch({ type: 'splash' }),
        c: () => { if (!client.snapshot.scan) client.dispatch({ type: 'toggle', key: 'calibration' }); },
        h: () => (calibration ? setPanel((v) => !v) : setPinned((v) => !v)),
        f: toggleFullscreen,
      };
      const run = actions[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!run) return;
      e.preventDefault();
      // A focused button would otherwise also react to Space.
      if (el instanceof HTMLButtonElement) el.blur();
      run();
    };
    const onPointer = () => { engine.resume(); sound.resume(); };
    addEventListener('keydown', onKey);
    addEventListener('pointerdown', onPointer);
    return () => {
      removeEventListener('keydown', onKey);
      removeEventListener('pointerdown', onPointer);
    };
  }, [calibrationKey]);

  // While calibrating, the bar would cover corners; the side panel takes over.
  const calibrating = state.calibration && !snap.scan;
  const hud = !state.blackout && !snap.scan && !state.calibration && (pinned || active || overHud);
  return (
    <main className="projector" data-idle={(!calibrating && !hud) || state.blackout || undefined}>
      <Stage client={client} engine={engine} sound={sound} size={size} />
      {calibrating && <Overlay client={client} layout={layout} size={size} selection={selection} onSelect={setSelection} />}
      {calibrating && panel && (
        <Inspector client={client} snap={snap} size={size} selection={selection} onSelect={setSelection} inputId={inputId}
          onInput={(id) => { localStorage.setItem(INPUT_KEY, id); setInputId(id); }} onHide={() => setPanel(false)} />
      )}
      {calibrating && !panel && <button type="button" className="show-panel" onClick={() => setPanel(true)}>Show panel<kbd>H</kbd></button>}
      <div className="hud" data-open={hud || undefined} inert={!hud} onPointerEnter={() => setOverHud(true)} onPointerLeave={() => setOverHud(false)}>
        {hud && <QrCard />}
        <nav aria-label="Show controls">
          <span className="scene"><b>{SCENES[state.scene].name}</b><small data-bad={!snap.connected || undefined}>{snap.connected ? `${snap.peers.remotes} phone${snap.peers.remotes === 1 ? '' : 's'} connected` : 'Server offline'}</small></span>
          <button type="button" title="Previous scene (←)" aria-label="Previous scene" onClick={() => client.dispatch({ type: 'step', dir: -1 })}><Icon name="prev" /></button>
          <button type="button" title="Play / pause (Space)" aria-label={state.playing ? 'Pause' : 'Play'} onClick={() => client.dispatch({ type: 'toggle', key: 'playing' })}><Icon name={state.playing ? 'pause' : 'play'} /></button>
          <button type="button" title="Next scene (→)" aria-label="Next scene" onClick={() => client.dispatch({ type: 'step', dir: 1 })}><Icon name="next" /></button>
          <button type="button" onClick={() => client.dispatch({ type: 'splash' })}><Icon name="splash" />Splash<kbd>S</kbd></button>
          <button type="button" onClick={() => client.dispatch({ type: 'toggle', key: 'blackout' })}><Icon name="blackout" />Blackout<kbd>B</kbd></button>
          <button type="button" onClick={() => client.dispatch({ type: 'toggle', key: 'calibration' })}><Icon name="calibrate" />Calibrate<kbd>C</kbd></button>
          <button type="button" onClick={toggleFullscreen}><Icon name="full" />Fullscreen<kbd>F</kbd></button>
        </nav>
      </div>
      {snap.scan && <ScanLayer scan={snap.scan} size={size} />}
      {/* Covers everything, controls included, so the projector emits no light at all. */}
      <div className="blackout" data-on={state.blackout || undefined} onClick={() => client.dispatch({ type: 'patch', patch: { blackout: false } })} />
    </main>
  );
}
