import QRCode from 'qrcode';
import { useEffect, useMemo, useState } from 'react';
import type { ServerInfo } from '../../shared/model';

export function QrCard() {
  const [info, setInfo] = useState<ServerInfo | null>(null);
  useEffect(() => {
    let live = true;
    // Refreshed so the code stays right after the Mac changes network.
    const load = () => fetch('/api/info').then((r) => r.json()).then((i: ServerInfo) => { if (live) setInfo(i); }, () => {});
    void load();
    const timer = setInterval(load, 10_000);
    return () => { live = false; clearInterval(timer); };
  }, []);
  const code = useMemo(() => {
    if (!info) return null;
    const { modules } = QRCode.create(info.remoteUrl, { errorCorrectionLevel: 'M' });
    let path = '';
    for (let y = 0; y < modules.size; y++) {
      for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) path += `M${x} ${y}h1v1h-1z`;
    }
    return { path, size: modules.size };
  }, [info]);
  if (!info || !code) return null;
  return (
    <div className="qr">
      {/* Scanners need a quiet border of 4 modules. */}
      <svg viewBox={`-4 -4 ${code.size + 8} ${code.size + 8}`} shapeRendering="crispEdges" role="img" aria-label={`QR code for ${info.remoteUrl}`}>
        <rect x="-4" y="-4" width={code.size + 8} height={code.size + 8} fill="#fff" />
        <path d={code.path} fill="#000" />
      </svg>
      <div>
        <b>Phone remote</b>
        <span>{info.lanIp ? 'Scan on the same Wi-Fi' : 'No network found on this Mac'}</span>
        <code>{info.lanIp ?? 'localhost'}:{info.port}<wbr />/remote</code>
      </div>
    </div>
  );
}
