import { getCluster, startCluster } from '../services/cluster.js';
import { isDesktopSession, extractToken } from '../services/auth.js';
import { authorize } from '../services/identity-store.js';
import { readJsonBody, sendJson } from './auth.js';

function readRaw(req, max = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('error', reject);
    req.on('data', (c) => { body += c; if (body.length > max) { req.destroy(); reject(new Error('Payload too large')); } });
    req.on('end', () => resolve(body));
  });
}

async function actor(req, capability) {
  if (isDesktopSession(req)) return { role: 'owner', type: 'desktop' };
  return authorize(extractToken(req), capability);
}

/** /api/cluster/*  Peer calls (signed) and owner/device calls (session). Returns false if not a cluster route. */
export async function handleClusterRoutes(req, res, urlPath) {
  if (!urlPath.startsWith('/api/cluster')) return false;
  const node = getCluster();
  if (!node) return sendJson(res, 503, { status: 'error', error: 'Cluster service not started' });

  // Peer protocol (HMAC signed by the shared cluster key)
  if (urlPath === '/api/cluster/heartbeat' || urlPath === '/api/cluster/snapshot') {
    if (!node.enabled) return sendJson(res, 404, { status: 'error', error: 'Not in a cluster' });
    return node.handlePeer(req, res, urlPath, readRaw, sendJson);
  }

  if (urlPath === '/api/cluster/status' && req.method === 'GET') {
    if (!(await actor(req, 'cluster:read'))) return sendJson(res, 401, { status: 'error', error: 'Authentication required' });
    return sendJson(res, 200, { status: 'ok', ...node.status() });
  }
  // Lightweight, unauthenticated hint so a phone that lost its master can find the new one.
  // Reveals only node URLs and who is master. Reachable only over the tailnet or loopback.
  if (urlPath === '/api/cluster/where' && req.method === 'GET') {
    const st = node.status();
    return sendJson(res, 200, { status: 'ok', role: st.role, masterUrl: st.masterUrl || null, nodes: (st.nodes || []).map((n) => ({ url: n.url, online: n.online, master: n.master })) });
  }

  // Everything below changes the cluster: owner only.
  const who = await actor(req, 'cluster:manage');
  if (!who || who.role !== 'owner') return sendJson(res, 401, { status: 'error', error: 'Owner authorization required' });
  try {
    const body = await readJsonBody(req, 64 * 1024);
    if (urlPath === '/api/cluster/init' && req.method === 'POST') {
      const joinToken = node.init(); node.start();
      return sendJson(res, 201, { status: 'ok', joinToken, ...node.status() });
    }
    if (urlPath === '/api/cluster/join-token' && req.method === 'GET') return sendJson(res, 200, { status: 'ok', joinToken: node.joinToken() });
    if (urlPath === '/api/cluster/join' && req.method === 'POST') {
      node.join(body.joinToken); node.start();
      return sendJson(res, 200, { status: 'ok', ...node.status() });
    }
    if (urlPath === '/api/cluster/promote' && req.method === 'POST') { node.promote(); return sendJson(res, 200, { status: 'ok', ...node.status() }); }
    if (urlPath === '/api/cluster/settings' && req.method === 'POST') { node.setSettings(body); return sendJson(res, 200, { status: 'ok', ...node.status() }); }
    if (urlPath === '/api/cluster/leave' && req.method === 'POST') { node.leave(); return sendJson(res, 200, { status: 'ok', ...node.status() }); }
  } catch (err) { return sendJson(res, 400, { status: 'error', error: err.message }); }
  return sendJson(res, 404, { status: 'error', error: 'Unknown cluster endpoint' });
}
