import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

const PATHS = {
  prev: 'M7 5v14M19 5.5v13L9.5 12z', next: 'M17 5v14M5 5.5v13l9.5-6.5z', play: 'M7 4.5v15L19.5 12z', pause: 'M8 5v14M16 5v14',
  blackout: 'M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z', splash: 'M12 3s6.5 7 6.5 11.2a6.5 6.5 0 0 1-13 0C5.5 10 12 3 12 3z',
  calibrate: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M12 9v6M9 12h6', full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z',
  hidden: 'M4 4l16 16M9.5 6A9 9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.7M6 8a17 17 0 0 0-3.5 4S6 18.5 12 18.5a9 9 0 0 0 3.5-.7',
  dock: 'M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4', undo: 'M8 5L4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11h-4',
} as const;
export function Icon({ name, size = 20 }: { name: keyof typeof PATHS; size?: number }) {
  const solid = name === 'play' || name === 'prev' || name === 'next';
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={solid ? 'currentColor' : 'none'} stroke="currentColor"
      strokeWidth={name === 'pause' ? 3.5 : 1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  );
}

/** Slider that owns its value while touched, so network echoes never pull the thumb back. */
export function Slider(props: {
  label: string; value: number; min: number; max: number; unit?: string; disabled?: boolean; onChange: (v: number) => void;
}) {
  const { label, value, min, max, unit = '', disabled, onChange } = props;
  const [local, setLocal] = useState<number | null>(null);
  const send = useRef(0);
  const release = useRef(0);
  const latest = useRef({ value, onChange });
  latest.current.onChange = onChange;
  useEffect(() => () => { clearTimeout(send.current); clearTimeout(release.current); }, []);
  const shown = Math.round(local ?? value);
  return (
    <label className="slider" data-disabled={disabled || undefined}>
      <span>{label}<b>{shown}{unit}</b></span>
      <input type="range" aria-label={label} aria-valuetext={`${shown}${unit}`} min={min} max={max} step={1} value={shown} disabled={disabled}
        style={{ '--fill': `${((shown - min) / (max - min)) * 100}%` } as CSSProperties}
        onChange={(e) => {
          const v = Number(e.target.value);
          setLocal(v);
          latest.current.value = v;
          send.current ||= window.setTimeout(() => {
            send.current = 0;
            latest.current.onChange(latest.current.value);
          }, 40);
          clearTimeout(release.current);
          release.current = window.setTimeout(() => setLocal(null), 700);
        }} />
    </label>
  );
}

export function Switch({ label, hint, checked, disabled, onChange }: {
  label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void;
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} className="switch" disabled={disabled} onClick={() => onChange(!checked)}>
      <span>{label}{hint && <small>{hint}</small>}</span>
      <i />
    </button>
  );
}

export function Segmented<T extends string>({ value, options, disabled, label, onChange }: {
  value: T; options: { id: T; label: ReactNode }[]; disabled?: boolean; label: string; onChange: (v: T) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={o.id === value} disabled={disabled} onClick={() => onChange(o.id)}>{o.label}</button>
      ))}
    </div>
  );
}
