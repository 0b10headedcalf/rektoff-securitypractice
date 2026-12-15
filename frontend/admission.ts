// Per socket peer, per web process. Never trust anonymous forwarding headers.
const WINDOW = 60_000;
const COOLDOWN = 15_000;
const MAX_PEERS = 16_384;
type Peer = { start: number; requests: number; nextSubmit: number };
const peers = new Map<string, Peer>();

setInterval(() => {
  const now = performance.now();
  for (const [ip, peer] of peers) {
    if (now >= Math.max(peer.start + WINDOW, peer.nextSubmit)) peers.delete(ip);
  }
}, WINDOW).unref();

export function retryAfter(ip: string, submit: boolean, now = performance.now()): number {
  let peer = peers.get(ip);
  if (!peer) {
    if (peers.size >= MAX_PEERS) return 60;
    peer = { start: now, requests: 0, nextSubmit: 0 };
    peers.set(ip, peer);
  }
  if (now >= peer.start + WINDOW) {
    peer.start = now;
    peer.requests = 0;
  }
  if (peer.requests >= 120) return Math.ceil((peer.start + WINDOW - now) / 1000);
  peer.requests++;
  if (submit) {
    if (now < peer.nextSubmit) return Math.ceil((peer.nextSubmit - now) / 1000);
    peer.nextSubmit = now + COOLDOWN;
  }
  return 0;
}
