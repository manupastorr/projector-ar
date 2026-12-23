import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { ROLES, SCENES, createDefaultLayout, newId, type Point, type QuadSurface, type Role, type Surface } from '../../shared/model';
import { MARKER_CENTERS } from '../../shared/scan';
import type { Snapshot, StudioClient } from '../client';
import { handlesOf, isConvex, movePart, quadPixels, surfaceBounds, type Part, type Quad, type Size } from '../projector/geometry';
import { fromPoints, inFront, invert, project, type Mat3 } from '../scan/homography';
import { arrangeMarkers, detectMarkers } from '../scan/markers';
import { findObjects, objectsAt, topSuggestions, type Candidate, type Shape } from '../scan/objects';
import { orderCorners, type Photo } from '../scan/raster';
import { Segmented, Switch } from '../ui';

const ROLE_NAMES: Record<Role, string> = { wall: 'Wall', drawer: 'Drawer', furniture: 'Furniture', spotlight: 'Spotlight' };
interface Picture extends Photo { url: string }

/** Reads the photo on the phone itself. It is never sent anywhere, not even to the Mac. */
async function readPhoto(file: File): Promise<Picture> {
  const source = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = source;
    await img.decode();
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * k);
    canvas.height = Math.round(img.naturalHeight * k);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => { canvas.toBlob(done, 'image/jpeg', 0.9); });
    if (!blob) throw new Error('no picture');
    return { width: canvas.width, height: canvas.height, data, url: URL.createObjectURL(blob) };
  } finally {
    URL.revokeObjectURL(source);
  }
}

const toSurface = (shape: Shape, v: Size, role: Role, count: number): Surface => {
  const common = { id: newId(), name: `${ROLE_NAMES[role]} ${count + 1}`, role, index: count, effect: 'auto', visible: true } as const;
  if (shape.kind === 'spot') {
    return { ...common, kind: 'spot', center: { x: shape.center.x / v.w, y: shape.center.y / v.h }, rx: shape.rx / v.h, ry: shape.ry / v.h };
  }
  return { ...common, kind: 'quad', corners: shape.corners.map((p) => ({ x: p.x / v.w, y: p.y / v.h })) as QuadSurface['corners'] };
};
function guessRole(shape: Shape, v: Size): Role {
  if (shape.kind === 'spot') return 'spotlight';
  const b = surfaceBounds(toSurface(shape, v, 'wall', 0), v);
  if (b.w * b.h > v.w * v.h * 0.22) return 'wall';
  return b.w > b.h * 1.5 ? 'drawer' : 'furniture';
}
/** Shape outline as photo points. */
function outlineOf(shape: Shape, toPhoto: Mat3): string {
  const points = shape.kind === 'quad' ? shape.corners : Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * Math.PI * 2;
    return { x: shape.center.x + Math.cos(a) * shape.rx, y: shape.center.y + Math.sin(a) * shape.ry };
  });
  return points.map((p) => project(toPhoto, p)).map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
}
const shapeOf = (s: Surface, v: Size): Shape => {
  if (s.kind === 'spot') return { kind: 'spot', center: { x: s.center.x * v.w, y: s.center.y * v.h }, rx: s.rx * v.h, ry: s.ry * v.h };
  const [a, b, c, d] = quadPixels(s, v);
  return { kind: 'quad', corners: [a, b, c, d] };
};

/** Same place in the photo, new place on the stage. */
function remap(s: Surface, from: { toPhoto: Mat3; stage: Size }, to: { toStage: Mat3; stage: Size }): Surface {
  const shape = shapeOf(s, from.stage), move = (p: Point) => project(to.toStage, project(from.toPhoto, p));
  let next: Shape;
  if (shape.kind === 'quad') {
    const [a, b, c, d] = shape.corners;
    next = { kind: 'quad', corners: [move(a), move(b), move(c), move(d)] };
  } else {
    const { center: c, rx, ry } = shape;
    const l = move({ x: c.x - rx, y: c.y }), r = move({ x: c.x + rx, y: c.y }), t = move({ x: c.x, y: c.y - ry }), b = move({ x: c.x, y: c.y + ry });
    next = { kind: 'spot', center: move(c), rx: Math.hypot(r.x - l.x, r.y - l.y) / 2, ry: Math.hypot(b.x - t.x, b.y - t.y) / 2 };
  }
  return { ...toSurface(next, to.stage, s.role, s.index), id: s.id, name: s.name };
}

interface PhotoBoxProps {
  picture: Picture; view?: string; finger: Point | null; loupe: ReactNode; children: ReactNode;
  onDown?: (p: Point, e: PointerEvent<SVGSVGElement>) => void; onMove?: (p: Point) => void; onUp?: () => void;
}
/** The photo with things drawn on it, and a magnifier next to the finger. */
function PhotoBox({ picture, view, finger, loupe, children, onDown, onMove, onUp }: PhotoBoxProps) {
  const svg = useRef<SVGSVGElement>(null);
  const at = (e: PointerEvent) => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return { x: p.x, y: p.y };
  };
  const whole = `0 0 ${picture.width} ${picture.height}`;
  const [vx, , vw] = (view ?? whole).split(' ').map(Number);
  const r = vw * 0.055;
  return (
    <div className="photo" style={{ aspectRatio: `${picture.width} / ${picture.height}` }}>
      <svg ref={svg} viewBox={view ?? whole} data-testid="photo"
        onPointerDown={(e) => { if (e.isPrimary) { svg.current!.setPointerCapture(e.pointerId); onDown?.(at(e), e); } }}
        onPointerMove={(e) => { if (e.isPrimary) onMove?.(at(e)); }}
        onPointerUp={(e) => { if (e.isPrimary) onUp?.(); }} onPointerCancel={(e) => { if (e.isPrimary) onUp?.(); }}>
        <image href={picture.url} width={picture.width} height={picture.height} />
        {children}
      </svg>
      {finger && (
        <svg className="loupe" data-side={finger.x < vx + vw / 2 ? 'right' : 'left'} viewBox={`${finger.x - r} ${finger.y - r} ${r * 2} ${r * 2}`} aria-hidden>
          <image href={picture.url} width={picture.width} height={picture.height} />
          {loupe}
          <path d={`M${finger.x - r} ${finger.y}h${r * 2}M${finger.x} ${finger.y - r}v${r * 2}`} />
        </svg>
      )}
    </div>
  );
}

export function ScanRoom({ client, snap, onClose }: { client: StudioClient; snap: Snapshot; onClose: (note?: string) => void }) {
  const [step, setStep] = useState<'aim' | 'markers' | 'shapes'>('aim');
  const [lit, setLit] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [picture, setPicture] = useState<Picture | null>(null);
  const [pins, setPins] = useState<(Point | null)[]>([null, null, null, null]);
  /** Markers whose dots were read from the photo and that no finger has moved since. */
  const [sure, setSure] = useState([false, false, false, false]);
  const [viewChoice, setViewChoice] = useState<string | null>(null);
  const [maps, setMaps] = useState<{ toStage: Mat3; toPhoto: Mat3; stage: Size } | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [surfaces, setSurfaces] = useState<Surface[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Starter shapes were never placed on real things, so they only stand in the way.
  const [keepOld, setKeepOld] = useState(() => JSON.stringify(snap.layout.surfaces) !== JSON.stringify(createDefaultLayout().surfaces));
  const [mode, setMode] = useState<'pick' | 'corners' | 'circle'>('pick');
  const [taps, setTaps] = useState<Point[]>([]);
  const [zoom, setZoom] = useState<string | undefined>();
  const [finger, setFinger] = useState<Point | null>(null);
  /** Last tap that found something, so "Try another" can go through the other shapes there. */
  const [found, setFound] = useState<{ id: string; list: Candidate[]; at: number } | null>(null);
  const drag = useRef<{ start: Point; part?: Part; pin?: number; original?: Surface; circle?: string; moved: boolean } | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const watching = useRef(false);

  // Circles need the shape of the projected picture, and several screens may be open.
  const views = snap.peers.views.filter((a, i, all) => all.findIndex((b) => b.label === a.label && b.w === a.w && b.h === a.h) === i);
  const key = (v: Size) => `${v.w}x${v.h}`;
  const chosen = views.find((v) => key(v) === viewChoice) ?? views.find((v) => v.label !== 'This Mac') ?? views[0];
  const differ = views.some((v) => Math.abs(v.w / v.h - views[0].w / views[0].h) > 0.01);
  const stage = useMemo((): Size => ({ w: 1000 * (chosen ? chosen.w / chosen.h : 16 / 9), h: 1000 }), [chosen?.w, chosen?.h]);

  useEffect(() => {
    if (step === 'shapes') client.setScan({ phase: 'edit', surfaces, keepOld, selectedId });
    else client.setScan({ phase: 'markers', lit });
  }, [client, step, lit, surfaces, keepOld, selectedId]);
  useEffect(() => {
    // Empty before our first step is sent; empty afterwards means someone ended the scan.
    if (snap.scan) watching.current = true;
    else if (watching.current) onClose('The scan was stopped somewhere else. Your saved room is unchanged.');
  }, [snap.scan]);
  useEffect(() => () => { if (picture) URL.revokeObjectURL(picture.url); }, [picture]);

  const cancel = () => {
    watching.current = false;
    client.setScan(null);
    onClose('Scan cancelled. Your saved room is unchanged.');
  };
  const paint = () => new Promise((done) => { setTimeout(done, 40); });

  const applyMarkers = async (photo: Picture, placed: Point[], known: boolean[]) => {
    const points = arrangeMarkers(placed, known);
    setPins(points);
    setSure(points.map((p, i) => known[i] && p === placed[i]));
    const target = MARKER_CENTERS.map((c) => ({ x: c.x * stage.w, y: c.y * stage.h })) as unknown as Quad;
    const toStage = fromPoints(points as unknown as Quad, target);
    if (!toStage) {
      setMessage('One point lies between the others. Put each one on a different marker.');
      setStep('markers');
      return;
    }
    setBusy(true);
    await paint();
    const all = findObjects(photo, toStage, stage);
    setMaps({ toStage, toPhoto: invert(toStage), stage });
    setCandidates(all);
    // Corrected markers move the wall under the photo, so shapes keep their place in the photo.
    if (maps) setSurfaces((old) => old.map((s) => remap(s, maps, { toStage, stage })));
    setSelectedId(null);
    setZoom(undefined);
    setMessage('');
    setStep('shapes');
    setBusy(false);
  };
  const onPhoto = async (file: File) => {
    setBusy(true);
    setMessage('');
    try {
      const photo = await readPhoto(file);
      setPicture(photo);
      await paint();
      const markers = detectMarkers(photo);
      setPins(markers);
      const known = markers.map(Boolean);
      setSure(known);
      if (markers.every((p) => p !== null)) {
        await applyMarkers(photo, markers, known);
      } else {
        const count = known.filter(Boolean).length;
        setMessage(count ? `I found ${count} of 4 markers.` : 'I could not find the markers.');
        setStep('markers');
      }
    } catch {
      setMessage('This photo could not be opened. Please take it again.');
    }
    setBusy(false);
  };

  const add = (shape: Shape, note = '') => {
    const role = guessRole(shape, maps!.stage);
    const surface = toSurface(shape, maps!.stage, role, surfaces.filter((s) => s.role === role).length);
    setSurfaces((all) => [...all, surface]);
    setSelectedId(surface.id);
    setMessage(note);
    setMode('pick');
    setTaps([]);
    return surface;
  };
  const selected = surfaces.find((s) => s.id === selectedId);
  const replace = (next: Surface) => setSurfaces((all) => all.map((s) => (s.id === next.id ? next : s)));

  const tapPhoto = (p: Point) => {
    if (!maps || !inFront(maps.toStage, p)) return;
    const at = project(maps.toStage, p), v = maps.stage;
    const hit = surfaces.find((s) => objectsAt([{ ...shapeOf(s, v), score: 1, area: 0 } as Candidate], at).length);
    if (hit) {
      setSelectedId(hit.id);
      setFound(null);
      setMessage('');
      return;
    }
    const list = objectsAt(candidates, at);
    if (list.length) {
      setFound({ id: add(list[0]).id, list, at: 0 });
      return;
    }
    const r = 70;
    setFound(null);
    add({ kind: 'quad', corners: [{ x: at.x - r, y: at.y - r }, { x: at.x + r, y: at.y - r }, { x: at.x + r, y: at.y + r }, { x: at.x - r, y: at.y + r }] },
      'I saw no clear edge there. Drag the corners onto it.');
  };
  const another = () => {
    if (!found || !selected || !maps) return;
    const at = (found.at + 1) % found.list.length;
    const next = toSurface(found.list[at], maps.stage, selected.role, 0);
    replace({ ...next, id: selected.id, name: selected.name, index: selected.index });
    setFound({ ...found, at });
  };
  const setRole = (role: Role) => {
    if (!selected) return;
    const count = surfaces.filter((s) => s.role === role && s.id !== selected.id).length;
    replace({ ...selected, role, index: count, name: `${ROLE_NAMES[role]} ${count + 1}` });
  };
  const setKind = (kind: Surface['kind']) => {
    if (!selected || !maps || selected.kind === kind) return;
    const b = surfaceBounds(selected, maps.stage);
    const shape: Shape = kind === 'spot'
      ? { kind, center: { x: b.x + b.w / 2, y: b.y + b.h / 2 }, rx: b.w / 2, ry: b.h / 2 }
      : { kind, corners: [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }] };
    replace({ ...toSurface(shape, maps.stage, selected.role, 0), id: selected.id, name: selected.name, index: selected.index });
  };
  const toggleZoom = () => {
    if (zoom || !selected || !maps || !picture) { setZoom(undefined); return; }
    const pts = outlineOf(shapeOf(selected, maps.stage), maps.toPhoto).split(' ').map((s) => s.split(',').map(Number));
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    const width = Math.min(picture.width, Math.max(w, (h * picture.width) / picture.height) * 1.6), height = (width * picture.height) / picture.width;
    setZoom([(Math.max(...xs) + Math.min(...xs) - width) / 2, (Math.max(...ys) + Math.min(...ys) - height) / 2, width, height].map((n) => n.toFixed(1)).join(' '));
  };
  const save = async () => {
    setBusy(true);
    watching.current = false;
    const error = await client.saveScan(surfaces, keepOld);
    if (error) {
      watching.current = true;
      setMessage(error);
      setBusy(false);
    } else {
      onClose(`Saved ${surfaces.length} shape${surfaces.length === 1 ? '' : 's'}. Fine-tune them on the Mac with C.`);
    }
  };

  const onDown = (p: Point, e: PointerEvent) => {
    const handle = (e.target as Element).closest<SVGElement>('[data-part],[data-pin],[data-body]')?.dataset;
    drag.current = { start: p, moved: false };
    if (step === 'markers') {
      const free = pins.findIndex((x) => !x);
      const pin = handle?.pin ? Number(handle.pin) : free;
      if (pin < 0) return;
      drag.current.pin = pin;
      setPins((all) => all.map((x, i) => (i === pin ? p : x)));
      setSure((all) => all.map((x, i) => x && i !== pin));
      setFinger(p);
    } else if (mode === 'pick' && selected && (handle?.part || handle?.body)) {
      const part = handle.part ?? 'all';
      drag.current.part = (/^\d$/.test(part) ? Number(part) : part) as Part;
      drag.current.original = selected;
      if (handle.part) setFinger(p);
    } else if (mode !== 'pick') {
      setFinger(p);
    }
  };
  const onMove = (p: Point) => {
    const d = drag.current;
    if (!d) return;
    const [, , vw] = (zoom ?? `0 0 ${picture?.width}`).split(' ').map(Number);
    if (!d.moved && Math.hypot(p.x - d.start.x, p.y - d.start.y) < vw * 0.012) return;
    d.moved = true;
    if (finger) setFinger(p);
    if (d.pin !== undefined) {
      const pin = d.pin;
      setPins((all) => all.map((x, i) => (i === pin ? p : x)));
      return;
    }
    if (!maps || !inFront(maps.toStage, p)) return;
    const from = project(maps.toStage, d.start), to = project(maps.toStage, p), v = maps.stage;
    if (d.original && d.part !== undefined) {
      const next = movePart(d.original, d.part, to.x - from.x, to.y - from.y, v);
      if (next !== d.original) replace(next);
    } else if (mode === 'circle') {
      const r = Math.max(15, Math.hypot(to.x - from.x, to.y - from.y));
      if (!d.circle) {
        d.circle = add({ kind: 'spot', center: from, rx: r, ry: r }).id;
        setMode('circle');
      } else {
        const id = d.circle;
        setSurfaces((all) => all.map((s) => (s.id === id && s.kind === 'spot' ? { ...s, rx: r / v.h, ry: r / v.h } : s)));
      }
    }
  };
  const onUp = () => {
    const d = drag.current;
    const last = finger;
    drag.current = null;
    setFinger(null);
    // Only now: hiding the note earlier would move the photo under the finger.
    if (d?.pin !== undefined) setMessage('');
    if (!d || step !== 'shapes' || !maps) return;
    if (mode === 'circle') {
      if (d.circle) setMode('pick');
    } else if (mode === 'corners') {
      const next = [...taps, last ?? d.start].filter((p) => inFront(maps.toStage, p));
      if (next.length < 4) { setTaps(next); return; }
      const [a, b, c, e] = orderCorners(next.map((p) => project(maps.toStage, p)));
      if (isConvex([a, b, c, e])) add({ kind: 'quad', corners: [a, b, c, e] });
      else { setTaps([]); setMessage('Those corners cross over. Tap the 4 corners again.'); }
    } else if (!d.moved && !(d.part !== undefined && d.part !== 'all')) {
      tapPhoto(d.start);
    }
  };

  const [, , shownWidth] = (zoom ?? `0 0 ${picture?.width ?? 1}`).split(' ').map(Number);
  const u = shownWidth / 100;
  const offered = maps ? topSuggestions(candidates).filter((c) => !surfaces.some((s) => {
    const a = surfaceBounds(s, maps.stage), cx = (c.box.x0 + c.box.x1) / 2, cy = (c.box.y0 + c.box.y1) / 2;
    return Math.abs(a.x + a.w / 2 - cx) < a.w * 0.25 && Math.abs(a.y + a.h / 2 - cy) < a.h * 0.25 && c.box.x1 - c.box.x0 < a.w * 1.5 && c.box.x1 - c.box.x0 > a.w * 0.6;
  })) : [];
  const shapes = maps && surfaces.map((s) => (
    <polygon key={s.id} className="shape" data-active={s.id === selectedId || undefined} data-body={s.id === selectedId || undefined} points={outlineOf(shapeOf(s, maps.stage), maps.toPhoto)} />
  ));
  const pinMarks = pins.map((p, i) => p && (
    <g key={i} className="pin" data-pin={i} transform={`translate(${p.x},${p.y})`}>
      <circle className="hit" r={u * 7} /><circle className="ring" r={u * 2.6} />
    </g>
  ));
  const nextPin = pins.findIndex((p) => !p);
  const lightsOn = snap.state.blackout && <button type="button" className="big" onClick={() => client.dispatch({ type: 'patch', patch: { blackout: false } })}>Turn blackout off</button>;
  const retake = <button type="button" className="big" onClick={() => { setStep('aim'); setMessage(''); setPicture(null); setMaps(null); setZoom(undefined); setMode('pick'); setTaps([]); }}>New photo</button>;

  return (
    <main className="remote scan">
      <header className="top">
        <h1>Scan room</h1>
        <button type="button" className="cancel" disabled={busy} onClick={cancel}>Cancel</button>
      </header>
      {!snap.connected && <p className="notice" role="status">Connection lost. Trying again…</p>}
      {busy && <p className="notice" role="status">Working…</p>}

      {step === 'aim' && (
        <>
          <div className="card lead">
            <h2>Hold the phone right beside the projector lens</h2>
            <p>Only from there do shapes fit both near and far things.</p>
          </div>
          <div className="card">
            <Segmented label="Light for the photo" value={lit ? 'lit' : 'dark'} onChange={(v) => setLit(v === 'lit')}
              options={[{ id: 'lit', label: 'Projector light' }, { id: 'dark', label: 'Room light' }]} />
            <p className="hint">{lit ? 'The projector lights the room. Best in the dark.' : 'Only the 4 markers glow. Turn on a lamp so things are visible.'}</p>
          </div>
          {differ && (
            <label className="card">Which screen is the projector?
              <select value={chosen && key(chosen)} onChange={(e) => setViewChoice(e.target.value)}>
                {views.map((v) => <option key={v.label + key(v)} value={key(v)}>{v.label} ({v.w} × {v.h})</option>)}
              </select>
            </label>
          )}
          {!views.length && <p className="notice">No projector page answers. Open or reload it, so you can see the 4 markers.</p>}
          {snap.state.blackout
            ? <><p className="notice">Blackout is on, so the markers are hidden.</p>{lightsOn}</>
            : <p>You should see 4 square markers on the wall. Get all 4 in the photo.</p>}
          <button type="button" className="big primary" disabled={busy} onClick={() => camera.current?.click()}>Take photo</button>
          <p className="hint">The photo stays on this phone.</p>
        </>
      )}
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) void onPhoto(file);
      }} />
      {message && <p className="notice" role="status">{message}</p>}

      {step === 'markers' && picture && (
        <>
          <p>{nextPin >= 0
            ? 'Tap the middle of each marker that has no pink circle yet. Any order is fine.'
            : 'Drag a circle if it is not in the middle of its marker.'}</p>
          <PhotoBox picture={picture} finger={finger} loupe={null} onDown={onDown} onMove={onMove} onUp={onUp}>{pinMarks}</PhotoBox>
          <button type="button" className="big primary" disabled={busy || nextPin >= 0} onClick={() => void applyMarkers(picture, pins as Point[], sure)}>Use these markers</button>
          <div className="row">
            <button type="button" className="big" onClick={() => { setPins([null, null, null, null]); setSure([false, false, false, false]); }}>Start over</button>
            {retake}
          </div>
        </>
      )}

      {step === 'shapes' && picture && maps && (
        <>
          <p>{mode === 'corners' ? `Tap corner ${taps.length + 1} of 4.`
            : mode === 'circle' ? 'Press on the middle and drag outwards.'
              : surfaces.length || offered.length ? 'Tap a dashed shape, or any object.' : 'Tap an object in the photo.'}</p>
          <PhotoBox picture={picture} view={zoom} finger={finger} loupe={shapes} onDown={onDown} onMove={onMove} onUp={onUp}>
            {mode === 'pick' && offered.map((c, i) => <polygon key={i} className="offer" points={outlineOf(c, maps.toPhoto)} />)}
            {shapes}
            {mode === 'pick' && selected && handlesOf(selected, maps.stage).filter((h) => h.part !== 'all').map(({ part, at }) => {
              const p = project(maps.toPhoto, at);
              return (
                <g key={part} className="grip" data-part={part} transform={`translate(${p.x},${p.y})`}>
                  <circle className="hit" r={u * 5.5} /><circle className="dot" r={u * 2} />
                </g>
              );
            })}
            {taps.map((p, i) => <circle key={i} className="tap" cx={p.x} cy={p.y} r={u * 1.6} />)}
          </PhotoBox>
          <div className="row tools">
            {mode === 'pick' ? (
              <>
                <button type="button" onClick={() => { setMode('corners'); setSelectedId(null); setMessage(''); }}>Draw corners</button>
                <button type="button" onClick={() => { setMode('circle'); setSelectedId(null); setMessage(''); }}>Draw circle</button>
                <button type="button" aria-pressed={!!zoom} disabled={!zoom && !selected} onClick={toggleZoom}>{zoom ? 'Zoom out' : 'Zoom in'}</button>
              </>
            ) : <button type="button" onClick={() => { setMode('pick'); setTaps([]); }}>Stop drawing</button>}
          </div>
          {selected && mode === 'pick' && (
            <div className="card">
              <h2>{selected.name}</h2>
              <div className="roles" role="group" aria-label="Role">
                {ROLES.map((r) => <button key={r} type="button" aria-pressed={r === selected.role} onClick={() => setRole(r)}>{ROLE_NAMES[r]}</button>)}
              </div>
              <Segmented label="Shape" value={selected.kind} onChange={setKind} options={[{ id: 'quad', label: '4 corners' }, { id: 'spot', label: 'Round' }]} />
              <div className="row">
                {found?.id === selected.id && found.list.length > 1 && <button type="button" className="big" onClick={another}>Try another</button>}
                <button type="button" className="big" onClick={() => { setSurfaces((all) => all.filter((s) => s.id !== selected.id)); setSelectedId(null); setZoom(undefined); }}>Remove</button>
              </div>
            </div>
          )}
          <div className="card">
            <Switch label="Keep my old shapes" hint={keepOld ? 'New shapes go on top' : 'Saving replaces the old shapes'} checked={keepOld} onChange={setKeepOld} />
            <p className="hint">{snap.state.blackout ? 'Blackout is on, so the wall stays dark.' : `Now on the wall: ${SCENES[snap.state.scene].name}, with thin outlines.`}</p>
            {lightsOn}
          </div>
          <button type="button" className="big primary" disabled={busy || !surfaces.length || !snap.connected} onClick={() => void save()}>Save {surfaces.length || ''} {surfaces.length === 1 ? 'shape' : 'shapes'}</button>
          <div className="row">
            {retake}
            <button type="button" className="big" onClick={() => { setSelectedId(null); setZoom(undefined); setMessage(''); setStep('markers'); }}>Fix markers</button>
          </div>
        </>
      )}
    </main>
  );
}
