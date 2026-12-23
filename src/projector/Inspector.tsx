import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ROLES, createDefaultLayout, newId, parseLayout, type EffectId, type Layout, type Role, type Surface } from '../../shared/model';
import type { Snapshot, StudioClient } from '../client';
import { EFFECT_GROUPS } from '../effects';
import { Icon, Segmented, Slider, Switch } from '../ui';
import { movePart, partPosition, type Part, type Size } from './geometry';
import { replaceSurface, type Selection } from './Overlay';
import { QrCard } from './QrCard';

const ROLE_NAMES: Record<Role, string> = { wall: 'Wall', drawer: 'Drawer', furniture: 'Furniture', spotlight: 'Spotlight' };
const PART_NAMES: Record<string, string> = {
  all: 'Whole surface', 0: 'Top-left corner', 1: 'Top-right corner', 2: 'Bottom-right corner', 3: 'Bottom-left corner',
  rx: 'Width handle', ry: 'Height handle', size: 'Size handle',
};

function newSurface(kind: Surface['kind'], size: Size, count: number): Surface {
  const common = { id: newId(), index: 0, effect: 'auto', visible: true } as const;
  if (kind === 'spot') {
    return { ...common, kind, name: `Spotlight ${count + 1}`, role: 'spotlight', center: { x: 0.5, y: 0.5 }, rx: 0.12, ry: 0.12 };
  }
  const w = (0.3 * size.h) / size.w, h = 0.15;
  return {
    ...common, kind, name: `Quad ${count + 1}`, role: 'furniture',
    corners: [{ x: 0.5 - w, y: 0.5 - h }, { x: 0.5 + w, y: 0.5 - h }, { x: 0.5 + w, y: 0.5 + h }, { x: 0.5 - w, y: 0.5 + h }],
  };
}

export function duplicateSurface(s: Surface): Surface {
  const move = (p: { x: number; y: number }) => ({ x: p.x + 0.02, y: p.y + 0.03 });
  const copy = { id: newId(), name: `${s.name} copy`.slice(0, 60) };
  if (s.kind === 'spot') return { ...s, ...copy, center: move(s.center) };
  const [a, b, c, d] = s.corners;
  return { ...s, ...copy, corners: [move(a), move(b), move(c), move(d)] };
}

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <section><header><h2>{title}</h2>{action}</header>{children}</section>;
}
const IconButton = ({ icon, label, onClick, disabled }: { icon: Parameters<typeof Icon>[0]['name']; label: string; onClick: () => void; disabled?: boolean }) => (
  <button type="button" className="icon" title={label} aria-label={label} disabled={disabled} onClick={onClick}><Icon name={icon} size={16} /></button>
);

/** Number box that applies on Enter or when leaving it. */
function PixelInput({ label, value, onCommit }: { label: string; value: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft.trim() !== '' && Number.isFinite(Number(draft))) onCommit(Number(draft));
    setDraft(null);
  };
  return (
    <label className="field"><span>{label}</span>
      <input type="number" value={draft ?? Math.round(value)} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
    </label>
  );
}

function AudioDevices({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media) return;
    const load = () => media.enumerateDevices().then((all) => setDevices(all.filter((d) => d.kind === 'audioinput' && d.deviceId)), () => {});
    void load();
    media.addEventListener('devicechange', load);
    return () => media.removeEventListener('devicechange', load);
  }, []);
  if (!devices.length) return null;
  return (
    <label className="field"><span>Input</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">System default</option>
        {devices.filter((d) => d.deviceId !== 'default').map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Audio input'}</option>)}
      </select>
    </label>
  );
}

export function Inspector(props: {
  client: StudioClient; snap: Snapshot; size: Size; selection: Selection | null; onSelect: (s: Selection | null) => void;
  inputId: string; onInput: (id: string) => void; onHide: () => void;
}) {
  const { client, snap, size, selection, onSelect, inputId, onInput, onHide } = props;
  const { layout, state } = snap;
  const [side, setSide] = useState<'left' | 'right'>('right');
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [presetName, setPresetName] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const selected = layout.surfaces.find((s) => s.id === selection?.id);

  const edit = (fn: (l: Layout) => Layout) => { client.checkpoint(); client.editLayout(fn); };
  const update = (part: Partial<Pick<Surface, 'name' | 'role' | 'effect' | 'index' | 'visible'>>, id = selected?.id) =>
    edit((l) => ({ ...l, surfaces: l.surfaces.map((s) => (s.id === id ? { ...s, ...part } : s)) }));
  const add = (s: Surface) => {
    edit((l) => ({ ...l, surfaces: [...l.surfaces, s] }));
    onSelect({ id: s.id, part: 'all' });
  };
  const reorder = (id: string, by: 1 | -1) => edit((l) => {
    const from = l.surfaces.findIndex((s) => s.id === id), to = from + by;
    if (to < 0 || to >= l.surfaces.length) return l;
    const surfaces = [...l.surfaces];
    [surfaces[from], surfaces[to]] = [surfaces[to], surfaces[from]];
    return { ...l, surfaces };
  });
  const exportJson = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(layout, null, 2)], { type: 'application/json' }));
    a.download = 'room-layout.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const importJson = async (f: File) => {
    try {
      const next = parseLayout(JSON.parse(await f.text()));
      edit(() => next);
      onSelect(null);
      setMessage({ text: `Imported ${next.surfaces.length} surfaces` });
    } catch (err) {
      setMessage({ text: `Import failed: ${(err as Error).message}`, bad: true });
    }
  };
  const savePreset = () => {
    const name = presetName.trim();
    if (!name) return;
    const others = layout.presets.filter((p) => p.name !== name);
    if (others.length >= 30) {
      setMessage({ text: 'You can keep 30 presets. Delete one first.', bad: true });
      return;
    }
    edit((l) => ({ ...l, presets: [...others, { name, surfaces: l.surfaces }] }));
    setPresetName('');
    setMessage({ text: `Saved preset "${name}"` });
  };

  const part: Part = selection?.part ?? 'all';
  const at = selected && partPosition(selected, part, size);
  const moveTo = (x: number, y: number) => {
    if (selected && at) edit((l) => replaceSurface(l, movePart(selected, part, x - at.x, y - at.y, size)));
  };
  const flags = { showGrid: 'Grid', showLabels: 'Labels', snap: 'Snap' } as const;

  return (
    <aside className="inspector" data-side={side}>
      <div className="bar">
        <h1>Calibration</h1>
        <span className="save" data-save={snap.save}>{{ saved: 'Saved', saving: 'Saving…', offline: 'Saved in browser only' }[snap.save]}</span>
        <IconButton icon="undo" label="Undo (Cmd+Z)" onClick={() => client.undo()} />
        <IconButton icon="dock" label="Move panel to the other side" onClick={() => setSide(side === 'left' ? 'right' : 'left')} />
        <IconButton icon="hidden" label="Hide panel (H)" onClick={onHide} />
        <button type="button" onClick={() => client.dispatch({ type: 'patch', patch: { calibration: false } })}>Done</button>
      </div>
      <QrCard />

      <Section title="Surfaces" action={<>
        <button type="button" onClick={() => add(newSurface('quad', size, layout.surfaces.length))}>+ Quad</button>
        <button type="button" onClick={() => add(newSurface('spot', size, layout.surfaces.length))}>+ Spotlight</button>
      </>}>
        <ul className="surfaces">
          {/* Shown top layer first, like any drawing app. */}
          {[...layout.surfaces].reverse().map((s, i, all) => (
            <li key={s.id} data-active={s.id === selected?.id || undefined} data-off={!s.visible || undefined}>
              <button type="button" className="name" onClick={() => onSelect({ id: s.id, part: 'all' })}>{s.name}</button>
              <IconButton icon={s.visible ? 'eye' : 'hidden'} label={s.visible ? `Hide ${s.name}` : `Show ${s.name}`} onClick={() => update({ visible: !s.visible }, s.id)} />
              <IconButton icon="up" label={`Bring ${s.name} forward`} disabled={i === 0} onClick={() => reorder(s.id, 1)} />
              <IconButton icon="down" label={`Send ${s.name} back`} disabled={i === all.length - 1} onClick={() => reorder(s.id, -1)} />
            </li>
          ))}
        </ul>
      </Section>

      {selected && at ? (
        <Section title="Selected" action={<>
          <IconButton icon="copy" label="Duplicate (D)" onClick={() => add(duplicateSurface(selected))} />
          <IconButton icon="trash" label="Delete (Del)" onClick={() => {
            edit((l) => ({ ...l, surfaces: l.surfaces.filter((s) => s.id !== selected.id) }));
            onSelect(null);
          }} />
        </>}>
          <label className="field"><span>Name</span>
            <input key={selected.id + selected.name} defaultValue={selected.name} maxLength={60}
              onBlur={(e) => {
                const name = e.target.value.trim();
                if (name && name !== selected.name) update({ name });
                else e.target.value = selected.name;
              }}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
          </label>
          <label className="field"><span>Role</span>
            <select value={selected.role} onChange={(e) => update({ role: e.target.value as Role })}>
              {ROLES.map((r) => <option key={r} value={r}>{ROLE_NAMES[r]}</option>)}
            </select>
          </label>
          <label className="field"><span>Effect</span>
            <select value={selected.effect} onChange={(e) => update({ effect: e.target.value as EffectId | 'auto' })}>
              <option value="auto">Follow scene</option>
              {EFFECT_GROUPS.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          <PixelInput label="Index" value={selected.index} onCommit={(v) => update({ index: Math.min(99, Math.max(0, Math.round(v))) })} />
          <p className="hint">{PART_NAMES[part]} · Tab picks the next one</p>
          <div className="pair">
            <PixelInput label="X px" value={at.x} onCommit={(x) => moveTo(x, at.y)} />
            <PixelInput label="Y px" value={at.y} onCommit={(y) => moveTo(at.x, y)} />
          </div>
        </Section>
      ) : <p className="hint pad">Click a surface or a corner. Arrow keys move it 1 px, Shift + arrow 10 px.</p>}

      <Section title="View">
        <div className="chips">
          {(Object.keys(flags) as (keyof typeof flags)[]).map((k) => (
            <button key={k} type="button" aria-pressed={layout[k]} onClick={() => client.editLayout((l) => ({ ...l, [k]: !l[k] }))}>{flags[k]}</button>
          ))}
        </div>
      </Section>

      <Section title="Sound">
        <Segmented label="Audio mode" value={state.audioMode} options={[{ id: 'demo', label: 'Demo beat' }, { id: 'mic', label: 'Live mic' }]}
          onChange={(audioMode) => client.dispatch({ type: 'patch', patch: { audioMode } })} />
        {state.audioMode === 'demo'
          ? <Slider label="Tempo" unit=" BPM" min={60} max={180} value={state.bpm} onChange={(bpm) => client.dispatch({ type: 'patch', patch: { bpm } })} />
          : <>
            <p className="hint" data-bad={state.micStatus === 'error' || undefined}>{{
              live: 'Listening', pending: 'Allow the microphone in the browser prompt, or click once on this page',
              absent: `This page may not use a mic. Open localhost:${location.port || 80}/projector on the Mac. Demo beat is playing instead.`, off: 'Starting…',
              error: 'No microphone access. Demo beat is playing instead.',
            }[state.micStatus]}</p>
            <AudioDevices key={state.micStatus} value={inputId} onChange={onInput} />
          </>}
        <Slider label="Sensitivity" unit="%" min={0} max={100} value={state.sensitivity} onChange={(sensitivity) => client.dispatch({ type: 'patch', patch: { sensitivity } })} />
        <Slider label="Brightness" unit="%" min={0} max={100} value={state.brightness} onChange={(brightness) => client.dispatch({ type: 'patch', patch: { brightness } })} />
        <Slider label="Sound" unit="%" min={0} max={100} value={state.volume} onChange={(volume) => client.dispatch({ type: 'patch', patch: { volume } })} />
        <Switch label="Vortex tunnel" checked={state.vortex} onChange={(vortex) => client.dispatch({ type: 'patch', patch: { vortex } })} />
      </Section>

      <Section title="Room presets">
        <form className="pair" onSubmit={(e) => { e.preventDefault(); savePreset(); }}>
          <input aria-label="Preset name" placeholder="Preset name" maxLength={60} value={presetName} onChange={(e) => setPresetName(e.target.value)} />
          <button type="submit" disabled={!presetName.trim()}>Save</button>
        </form>
        {layout.presets.length > 0 && (
          <ul className="surfaces">
            {layout.presets.map((p) => (
              <li key={p.name}>
                <button type="button" className="name" title="Load this preset" onClick={() => { edit((l) => ({ ...l, surfaces: p.surfaces })); onSelect(null); }}>{p.name}</button>
                <IconButton icon="trash" label={`Delete preset ${p.name}`} onClick={() => edit((l) => ({ ...l, presets: l.presets.filter((x) => x.name !== p.name) }))} />
              </li>
            ))}
          </ul>
        )}
        <div className="chips">
          <button type="button" onClick={exportJson}>Export JSON</button>
          <button type="button" onClick={() => file.current?.click()}>Import JSON</button>
          <button type="button" onClick={() => { edit((l) => ({ ...l, surfaces: createDefaultLayout().surfaces })); onSelect(null); setMessage({ text: 'Starter room restored. Cmd+Z brings yours back.' }); }}>Reset room</button>
        </div>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void importJson(f);
        }} />
        {message && <p className="hint" role="status" data-bad={message.bad || undefined}>{message.text}</p>}
      </Section>
    </aside>
  );
}
