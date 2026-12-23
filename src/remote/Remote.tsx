import { useState } from 'react';
import { SCENES } from '../../shared/model';
import { StudioClient, useSnapshot } from '../client';
import { Icon, Segmented, Slider, Switch } from '../ui';
import { ScanRoom } from './ScanRoom';
import { ScenePreview } from './ScenePreview';

const client = new StudioClient('remote');

export default function Remote() {
  const snap = useSnapshot(client);
  const { state, layout, connected, peers } = snap;
  const [scanning, setScanning] = useState(false);
  const [note, setNote] = useState('');
  const scene = SCENES[state.scene];
  const status = state.blackout ? 'Blackout' : state.playing ? 'Playing' : 'Paused';
  const link = !connected ? 'Reconnecting…' : peers.projectors ? 'Connected' : 'No projector open';
  const patch = (p: Extract<Parameters<typeof client.dispatch>[0], { type: 'patch' }>['patch']) => client.dispatch({ type: 'patch', patch: p });
  const micHint = {
    live: 'Listening on the Mac', pending: 'On the Mac: allow the microphone, or click once on the projector page.', off: 'Open the projector page on the Mac',
    absent: `Demo beat is playing. For live music, open localhost:${location.port || 80}/projector on the Mac.`,
    error: 'Demo beat is playing: the Mac blocks the microphone. Allow it next to the address bar there.',
  }[state.micStatus];

  const soundBlocked = peers.views.length > 0 && peers.views.every((v) => v.soundBlocked);

  if (scanning) return <ScanRoom client={client} snap={snap} onClose={(text = '') => { setNote(text); setScanning(false); scrollTo(0, 0); }} />;

  return (
    <main className="remote">
      <header className="top">
        <h1>Projector AR</h1>
        <span className="link" role="status" data-link={!connected ? 'bad' : peers.projectors ? 'ok' : 'warn'}>{link}</span>
      </header>

      <section className="now" aria-label="Current scene">
        <div className="screen" data-black={state.blackout || undefined}>
          <div style={{ opacity: state.brightness / 100 }}>
            <ScenePreview width={720} fps={24} input={{ ...state, layout }} />
          </div>
        </div>
        <div className="title">
          <h2>{scene.name}</h2>
          <span className="badge" data-status={status}>{status}</span>
        </div>
        <div className="transport">
          <button type="button" aria-label="Previous scene" disabled={!connected} onClick={() => client.dispatch({ type: 'step', dir: -1 })}><Icon name="prev" size={26} /></button>
          <button type="button" className="main" aria-label={state.playing ? 'Pause' : 'Play'} disabled={!connected} onClick={() => client.dispatch({ type: 'toggle', key: 'playing' })}><Icon name={state.playing ? 'pause' : 'play'} size={30} /></button>
          <button type="button" aria-label="Next scene" disabled={!connected} onClick={() => client.dispatch({ type: 'step', dir: 1 })}><Icon name="next" size={26} /></button>
        </div>
        <div className="quick">
          <button type="button" className="splash" disabled={!connected} onClick={() => client.dispatch({ type: 'splash' })}><Icon name="splash" size={22} />Trigger Splash</button>
          <button type="button" aria-pressed={state.blackout} disabled={!connected} onClick={() => client.dispatch({ type: 'toggle', key: 'blackout' })}><Icon name="blackout" size={22} />Blackout</button>
        </div>
      </section>

      <section aria-label="Room">
        {snap.scan ? (
          <div className="card">
            <p>A room scan is still open. The projector is waiting for it.</p>
            <button type="button" className="big" disabled={!connected} onClick={() => client.setScan(null)}>Stop the scan</button>
          </div>
        ) : (
          <button type="button" className="scan-start" disabled={!connected} onClick={() => { setNote(''); scrollTo(0, 0); setScanning(true); }}>
            <Icon name="calibrate" size={26} />
            <span><b>Scan room</b><small>One photo finds your drawers, lamps and walls</small></span>
          </button>
        )}
        {note && <p className="hint" role="status">{note}</p>}
      </section>

      <section aria-labelledby="scenes">
        <h2 id="scenes">Scenes</h2>
        <ul className="scenes">
          {SCENES.map((s, i) => (
            <li key={s.id}>
              <button type="button" aria-pressed={i === state.scene} disabled={!connected} onClick={() => patch({ scene: i })}>
                <ScenePreview width={256} fps={8} input={{ scene: i, playing: true, vortex: true, bpm: 100, sensitivity: 50, splashId: 0 }} />
                <span><b>{s.name}</b><small>{s.blurb}</small></span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="controls">
        <h2 id="controls">Controls</h2>
        <div className="card">
          <Slider label="Brightness" unit="%" min={0} max={100} value={state.brightness} disabled={!connected} onChange={(brightness) => patch({ brightness })} />
          <Slider label="Sound" unit="%" min={0} max={100} value={state.volume} disabled={!connected} onChange={(volume) => patch({ volume })} />
          <p className="hint" data-bad={soundBlocked || undefined}>{soundBlocked
            ? 'The browser holds the sound back. Click once on the projector page.'
            : 'Nubes only. Also turn up the projector or speaker itself.'}</p>
        </div>
        <div className="card">
          <Segmented label="Audio mode" value={state.audioMode} disabled={!connected} options={[{ id: 'demo', label: 'Demo beat' }, { id: 'mic', label: 'Live mic' }]} onChange={(audioMode) => patch({ audioMode })} />
          {state.audioMode === 'demo'
            ? <Slider label="Tempo" unit=" BPM" min={60} max={180} value={state.bpm} disabled={!connected} onChange={(bpm) => patch({ bpm })} />
            : <p className="hint" data-bad={state.micStatus === 'error' || undefined}>{micHint}</p>}
          <Slider label="Audio sensitivity" unit="%" min={0} max={100} value={state.sensitivity} disabled={!connected} onChange={(sensitivity) => patch({ sensitivity })} />
        </div>
        <div className="card">
          <Switch label="Vortex tunnel" hint="Used in Analog Studio" checked={state.vortex} disabled={!connected} onChange={(vortex) => patch({ vortex })} />
          <Switch label="Calibration mode" hint="Shows corners and grid on the projector" checked={state.calibration} disabled={!connected} onChange={(calibration) => patch({ calibration })} />
        </div>
      </section>
    </main>
  );
}
