import { DOT_RADIUS, LIT_LEVEL, MARKER_CENTERS, MARKER_DOTS, MARKER_FRAME, MARKER_MARGIN, MARKER_SIZE, type Scan } from '../../shared/scan';
import { quadPixels, type Size } from './geometry';

/** Markers for the photo, then outlines of the shapes being edited on the phone. */
export function ScanLayer({ scan, size }: { scan: Scan; size: Size }) {
  if (scan.phase === 'edit') {
    return (
      <svg className="scan-edit" width={size.w} height={size.h}>
        {scan.surfaces.map((s) => {
          const active = s.id === scan.selectedId || undefined;
          return s.kind === 'quad'
            ? <polygon key={s.id} data-active={active} points={quadPixels(s, size).map((p) => `${p.x},${p.y}`).join(' ')} />
            : <ellipse key={s.id} data-active={active} cx={s.center.x * size.w} cy={s.center.y * size.h} rx={s.rx * size.h} ry={s.ry * size.h} />;
        })}
      </svg>
    );
  }
  const side = MARKER_SIZE * Math.min(size.w, size.h);
  const box = (half: number) => ({ x: -half, y: -half, width: half * 2, height: half * 2 });
  return (
    <svg className="scan-markers" width={size.w} height={size.h} style={{ background: scan.lit ? `rgb(${LIT_LEVEL} ${LIT_LEVEL} ${LIT_LEVEL})` : '#000' }}>
      {MARKER_CENTERS.map((c, n) => (
        <g key={n} transform={`translate(${c.x * size.w},${c.y * size.h}) scale(${side})`}>
          <rect {...box(0.5 + MARKER_MARGIN)} fill="#000" />
          <rect {...box(0.5)} fill="#fff" />
          <rect {...box(0.5 - MARKER_FRAME)} fill="#000" />
          {MARKER_DOTS[n].map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r={DOT_RADIUS} fill="#fff" />)}
        </g>
      ))}
    </svg>
  );
}
