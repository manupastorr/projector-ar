import { useRef, useState, type PointerEvent } from 'react';
import type { Layout, Surface } from '../../shared/model';
import type { StudioClient } from '../client';
import { GRID, handlesOf, movePart, partPosition, quadPixels, snapPoint, surfaceCenter, type Part, type Size } from './geometry';

export interface Selection { id: string; part: Part }
interface Drag { id: string; part: Part; original: Surface; x: number; y: number; moved: boolean }

export const replaceSurface = (layout: Layout, next: Surface): Layout =>
  layout.surfaces.some((s) => s === next) ? layout : { ...layout, surfaces: layout.surfaces.map((s) => (s.id === next.id ? next : s)) };

export function Overlay({ client, layout, size, selection, onSelect }: {
  client: StudioClient; layout: Layout; size: Size; selection: Selection | null; onSelect: (s: Selection | null) => void;
}) {
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);

  const start = (e: PointerEvent<SVGElement>, surface: Surface, part: Part) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget.ownerSVGElement ?? e.currentTarget).setPointerCapture(e.pointerId);
    drag.current = { id: surface.id, part, original: surface, x: e.clientX, y: e.clientY, moved: false };
    onSelect({ id: surface.id, part });
    setDragging(true);
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    let dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 2) return;
      d.moved = true;
      client.checkpoint();
    }
    // Hold Alt for free movement. Radius handles and whole quads always move freely.
    const canSnap = typeof d.part === 'number' || (d.part === 'all' && d.original.kind === 'spot');
    if (layout.snap && !e.altKey && canSnap) {
      const from = partPosition(d.original, d.part, size);
      const others = layout.surfaces.filter((s) => s.id !== d.id && s.visible).flatMap((s) =>
        s.kind === 'quad' ? [...quadPixels(s, size)] : [surfaceCenter(s, size)]);
      const to = snapPoint({ x: from.x + dx, y: from.y + dy }, others);
      dx = to.x - from.x;
      dy = to.y - from.y;
    }
    const next = movePart(d.original, d.part, dx, dy, size);
    // An unchanged object means the shape would fold over: stay at the last good position.
    if (next !== d.original) client.editLayout((l) => replaceSurface(l, next));
  };
  const end = () => {
    drag.current = null;
    setDragging(false);
  };

  // The selected surface goes last, so its handles win where corners overlap.
  const ordered = layout.surfaces.filter((s) => s.visible)
    .sort((a, b) => Number(a.id === selection?.id) - Number(b.id === selection?.id));

  return (
    <svg className="overlay" width={size.w} height={size.h} data-dragging={dragging || undefined}
      onPointerDown={() => onSelect(null)} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      {layout.showGrid && (
        <>
          <defs>
            <pattern id="grid" width={GRID} height={GRID} patternUnits="userSpaceOnUse">
              <path d={`M${GRID} 0H0V${GRID}`} fill="none" stroke="#fff" strokeOpacity=".16" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#grid)" />
          <path d={`M${size.w / 2} 0V${size.h}M0 ${size.h / 2}H${size.w}`} stroke="#22e6ff" strokeOpacity=".5" />
        </>
      )}
      {ordered.map((s) => {
        const active = s.id === selection?.id;
        const c = surfaceCenter(s, size);
        return (
          <g key={s.id} className="surface" data-active={active || undefined}>
            {s.kind === 'quad'
              ? <polygon className="body" points={quadPixels(s, size).map((p) => `${p.x},${p.y}`).join(' ')} onPointerDown={(e) => start(e, s, 'all')} />
              : <ellipse className="body" cx={c.x} cy={c.y} rx={s.rx * size.h} ry={s.ry * size.h} onPointerDown={(e) => start(e, s, 'all')} />}
            {layout.showLabels && (
              <text x={c.x} y={c.y + (s.kind === 'spot' ? -22 : 0)}>{s.name}</text>
            )}
          </g>
        );
      })}
      {ordered.flatMap((s) => handlesOf(s, size).map(({ part, at }) => (
        <g key={`${s.id}-${part}`} className="handle" transform={`translate(${at.x},${at.y})`}
          data-owner={s.id === selection?.id || undefined}
          data-active={(s.id === selection?.id && part === selection.part) || undefined}
          onPointerDown={(e) => start(e, s, part)}>
          <circle className="hit" r="17" />
          <circle className="dot" r="7" />
          <path d="M-13 0H-3M3 0H13M0-13V-3M0 3V13" />
        </g>
      )))}
    </svg>
  );
}
