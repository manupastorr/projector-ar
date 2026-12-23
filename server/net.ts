import { networkInterfaces } from 'node:os';

const isPrivate = (ip: string) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
// VPN tunnels and virtual bridges have addresses a phone on the Wi-Fi cannot reach.
const isVirtual = (name: string) => /^(utun|bridge|awdl|llw|vmnet|vnic|docker|veth|tailscale|feth|ap\d)/.test(name);

/** The Mac's Wi-Fi or Ethernet IPv4 address, or null when offline. */
export function getLanIp(): string | null {
  const found = Object.entries(networkInterfaces()).flatMap(([name, addrs]) =>
    (addrs ?? [])
      .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
      .map((a) => ({
        address: a.address,
        score: (isVirtual(name) ? 0 : 4) + (isPrivate(a.address) ? 2 : 0) + (/^en\d/.test(name) ? 1 : 0),
      })),
  );
  found.sort((a, b) => b.score - a.score);
  return found[0]?.address ?? null;
}
