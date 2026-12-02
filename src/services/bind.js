import os from 'node:os';
import { isTailscaleAddress } from './auth.js';

/** IPv4/IPv6 addresses of local Tailscale interfaces (100.64.0.0/10, fd7a:115c:a1e0::/48). */
export function getTailscaleAddresses(ifaces = os.networkInterfaces()) {
  const out = [];
  for (const list of Object.values(ifaces)) {
    for (const a of list || []) {
      if (!a.internal && isTailscaleAddress(a.address)) out.push(a.address);
    }
  }
  return out;
}

/**
 * Where to listen. Default is loopback only.
 *   AION_BIND_HOST=tailscale  -> loopback + this machine's Tailscale addresses (recommended for multi-device)
 *   AION_BIND_HOST=<ip>       -> that address (plus loopback)
 * Never binds 0.0.0.0 unless explicitly asked with AION_BIND_HOST=0.0.0.0.
 */
export function resolveBindHosts(env = process.env, ifaces = os.networkInterfaces()) {
  const raw = (env.AION_BIND_HOST || '127.0.0.1').trim();
  const hosts = new Set(['127.0.0.1']);
  if (raw === 'tailscale') {
    for (const a of getTailscaleAddresses(ifaces)) if (!a.includes(':')) hosts.add(a);
  } else if (raw === '0.0.0.0') {
    return ['0.0.0.0'];
  } else {
    hosts.add(raw);
  }
  return [...hosts];
}
