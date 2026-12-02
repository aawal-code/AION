/**
 * AION cluster: one master hosts the data, every other node is a warm standby.
 *
 * - Nodes are machines running the AION host, linked over Tailscale (WireGuard encrypted).
 * - Peers talk with HMAC-signed HTTP using a shared cluster key (handed over once in a join token).
 * - Master election is deterministic: the claim with the highest (term, master priority, lowest id)
 *   among nodes that are alive wins. If the master stops answering for `failMs`, the alive node with
 *   the highest priority claims a new term. When the old master returns it sees the higher term and
 *   becomes a follower (no flapping back unless the owner promotes it).
 * - Followers pull a snapshot of the master's replicated state whenever its fingerprint changes, so a
 *   promoted follower resumes with the same config, paired devices and conversations.
 * - Network partitions: with 2 nodes, each side may elect itself. On heal the higher term/priority
 *   claim wins and the loser overwrites its state from the winner (last master wins).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { logEvent } from './sse.js';

const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const unb64 = (s) => JSON.parse(Buffer.from(String(s), 'base64url').toString('utf8'));

export function compareClaims(a, b) {
  // positive when claim a beats claim b
  if (a.term !== b.term) return a.term - b.term;
  if ((a.priority ?? 0) !== (b.priority ?? 0)) return (a.priority ?? 0) - (b.priority ?? 0);
  return a.masterId < b.masterId ? 1 : a.masterId > b.masterId ? -1 : 0;
}

export class ClusterNode {
  constructor({ dir, port, name, url, priority = 50, hbMs = 3000, failMs = 9000, now = () => Date.now(),
    snapshotProvider = async () => ({ files: {} }), snapshotApplier = async () => {}, fingerprint = () => '', onRole = () => {} } = {}) {
    this.dir = dir; this.port = port; this.hbMs = hbMs; this.failMs = failMs; this.now = now;
    this.snapshotProvider = snapshotProvider; this.snapshotApplier = snapshotApplier; this.fingerprint = fingerprint; this.onRole = onRole;
    this.file = path.join(dir, 'cluster.json');
    this.views = new Map(); // peerId -> { view, lastSeen }
    this.startedAt = now();
    this.timer = null; this.busy = false; this.lastRole = null; this.appliedFingerprint = null;
    this.st = this._load() || null;
    this.defaults = { name, url, priority };
    if (this.st) { // refresh mutable self attributes from env defaults if unset
      this.st.url = url || this.st.url; this.st.name = this.st.name || name;
    }
  }

  _load() { try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return null; } }
  _save() { fs.mkdirSync(this.dir, { recursive: true }); const t = `${this.file}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(this.st, null, 2), { mode: 0o600 }); fs.renameSync(t, this.file); }

  get enabled() { return Boolean(this.st?.key); }
  get nodeId() { return this.st?.nodeId; }
  role() { if (!this.enabled) return 'standalone'; return this.st.masterId === this.st.nodeId ? 'master' : 'follower'; }
  masterUrl() {
    if (!this.enabled || !this.st.masterId) return null;
    if (this.st.masterId === this.st.nodeId) return this.st.url || null;
    return this.st.peers[this.st.masterId]?.url || null;
  }

  selfView() {
    return { clusterId: this.st.clusterId, nodeId: this.st.nodeId, name: this.st.name, url: this.st.url, priority: this.st.priority,
      term: this.st.term, masterId: this.st.masterId, fingerprint: this.fingerprint() };
  }

  // ---- membership -------------------------------------------------------
  init() {
    if (this.enabled) throw new Error('This node is already in a cluster');
    const nodeId = crypto.randomUUID();
    this.st = { clusterId: crypto.randomUUID(), key: crypto.randomBytes(32).toString('hex'), nodeId,
      name: this.defaults.name, url: this.defaults.url, priority: this.defaults.priority, term: 1, masterId: nodeId, peers: {} };
    this._save(); this._notify();
    return this.joinToken();
  }

  joinToken() {
    if (!this.enabled) throw new Error('Not in a cluster');
    return b64({ v: 1, clusterId: this.st.clusterId, key: this.st.key, seed: { id: this.st.nodeId, url: this.st.url, name: this.st.name, priority: this.st.priority } });
  }

  join(token) {
    if (this.enabled) throw new Error('This node is already in a cluster. Leave it first.');
    let t; try { t = unb64(token); } catch { throw new Error('Invalid join token'); }
    if (!t?.key || !t?.clusterId || !t?.seed?.id || !t?.seed?.url) throw new Error('Invalid join token');
    const nodeId = crypto.randomUUID();
    this.st = { clusterId: t.clusterId, key: t.key, nodeId, name: this.defaults.name, url: this.defaults.url, priority: this.defaults.priority,
      term: 0, masterId: null, peers: { [t.seed.id]: { url: t.seed.url, name: t.seed.name, priority: t.seed.priority ?? 50 } } };
    this.startedAt = this.now();
    this._save(); this._notify();
    return { nodeId };
  }

  leave() { if (!this.enabled) return; try { fs.unlinkSync(this.file); } catch {} this.st = null; this.views.clear(); this._notify(); }

  setSettings({ name, priority }) {
    if (!this.enabled) throw new Error('Not in a cluster');
    if (typeof name === 'string' && name.trim()) this.st.name = name.trim().slice(0, 80);
    if (Number.isFinite(priority)) this.st.priority = Math.max(0, Math.min(100, Math.round(priority)));
    this._save();
  }

  promote() {
    if (!this.enabled) throw new Error('Not in a cluster');
    this.st.term = this._maxTerm() + 1; this.st.masterId = this.st.nodeId; this._save(); this._notify();
    logEvent('CLUSTER', `This node was promoted to master (term ${this.st.term})`);
  }

  // ---- signing ---------------------------------------------------------
  sign(method, urlPath, body = '', ts = this.now()) {
    const mac = crypto.createHmac('sha256', this.st.key).update(`${this.st.nodeId}.${ts}.${method}.${urlPath}.${sha(body)}`).digest('hex');
    return { 'x-aion-node': this.st.nodeId, 'x-aion-ts': String(ts), 'x-aion-sig': mac };
  }
  verify(req, body = '') {
    if (!this.enabled) return null;
    const id = req.headers['x-aion-node'], ts = Number(req.headers['x-aion-ts']), sig = String(req.headers['x-aion-sig'] || '');
    if (!id || !Number.isFinite(ts) || Math.abs(this.now() - ts) > 60000) return null;
    const urlPath = new URL(req.url, 'http://x').pathname;
    const want = crypto.createHmac('sha256', this.st.key).update(`${id}.${ts}.${req.method}.${urlPath}.${sha(body)}`).digest('hex');
    const a = Buffer.from(sig), b = Buffer.from(want);
    return a.length === b.length && crypto.timingSafeEqual(a, b) ? id : null;
  }

  // ---- peer protocol -----------------------------------------------------
  recordView(view) {
    if (!view?.nodeId || view.nodeId === this.st.nodeId || view.clusterId !== this.st.clusterId) return;
    const known = this.st.peers[view.nodeId];
    if (!known || known.url !== view.url || known.name !== view.name || known.priority !== view.priority) {
      this.st.peers[view.nodeId] = { url: view.url, name: view.name, priority: view.priority };
      this._save();
    }
    this.views.set(view.nodeId, { view, lastSeen: this.now() });
  }

  async _call(peer, method, urlPath, bodyObj) {
    const body = bodyObj ? JSON.stringify(bodyObj) : '';
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), Math.min(this.hbMs, 4000));
    try {
      const res = await fetch(peer.url + urlPath, { method, headers: { 'content-type': 'application/json', ...this.sign(method, urlPath, body) }, body: body || undefined, signal: ctl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally { clearTimeout(to); }
  }

  _alive(id) {
    if (id === this.st.nodeId) return true;
    const v = this.views.get(id);
    return Boolean(v && this.now() - v.lastSeen < this.failMs);
  }
  _maxTerm() { let t = this.st.term; for (const { view } of this.views.values()) t = Math.max(t, view.term || 0); return t; }

  async tick() {
    if (!this.enabled || this.busy) return; this.busy = true;
    try {
      await Promise.all(Object.entries(this.st.peers).map(async ([id, p]) => {
        try {
          const r = await this._call(p, 'POST', '/api/cluster/heartbeat', { view: this.selfView(), peers: this.st.peers });
          this.recordView(r.view);
          for (const [pid, pp] of Object.entries(r.peers || {})) if (pid !== this.st.nodeId && !this.st.peers[pid] && pp?.url) { this.st.peers[pid] = pp; this._save(); }
        } catch { /* unreachable: lastSeen simply ages */ }
      }));
      this.evaluate();
      await this.replicate();
    } finally { this.busy = false; }
  }

  evaluate() {
    const me = this.st.nodeId;
    // Every alive node's current claim (including mine)
    const claims = [];
    const pushClaim = (view) => {
      if (!view.masterId || !this._alive(view.masterId)) return;
      const masterView = view.masterId === me ? this.selfView() : this.views.get(view.masterId)?.view;
      const priority = view.masterId === me ? this.st.priority : (masterView?.priority ?? this.st.peers[view.masterId]?.priority ?? 0);
      claims.push({ term: view.term || 0, masterId: view.masterId, priority });
    };
    pushClaim(this.selfView());
    for (const [id, { view }] of this.views) if (this._alive(id)) pushClaim(view);

    if (claims.length) {
      claims.sort((a, b) => compareClaims(b, a));
      const best = claims[0];
      if (best.masterId !== this.st.masterId || best.term !== this.st.term) {
        this.st.masterId = best.masterId; this.st.term = best.term; this._save();
        logEvent('CLUSTER', `Master is now ${best.masterId === me ? 'this node' : best.masterId} (term ${best.term})`);
      }
    } else if (this.now() - this.startedAt >= this.hbMs * 1.5) {
      // No alive master. Highest priority alive node claims a new term.
      const candidates = [{ id: me, priority: this.st.priority }];
      for (const [id, { view }] of this.views) if (this._alive(id)) candidates.push({ id, priority: view.priority ?? 0 });
      candidates.sort((a, b) => b.priority - a.priority || (a.id < b.id ? -1 : 1));
      if (candidates[0].id === me) {
        this.st.term = this._maxTerm() + 1; this.st.masterId = me; this._save();
        logEvent('CLUSTER', `Master unreachable. This node took over as master (term ${this.st.term})`);
      }
    }
    this._notify();
  }

  async replicate() {
    if (this.role() !== 'follower') return;
    const mv = this.views.get(this.st.masterId);
    if (!mv || !this._alive(this.st.masterId)) return;
    const fp = mv.view.fingerprint || '';
    if (!fp || fp === this.appliedFingerprint) return;
    try {
      const snap = await this._call(this.st.peers[this.st.masterId], 'GET', '/api/cluster/snapshot');
      await this.snapshotApplier(snap);
      this.appliedFingerprint = fp;
      logEvent('CLUSTER', `Replicated state from master (${Object.keys(snap.files || {}).length} files)`);
    } catch (err) { logEvent('WARN', `Replication failed: ${err.message}`); }
  }

  _notify() {
    const r = this.role();
    if (r !== this.lastRole) { const prev = this.lastRole; this.lastRole = r; try { this.onRole(r, prev); } catch {} }
  }

  start() { if (this.timer) return; this.timer = setInterval(() => this.tick().catch(() => {}), this.hbMs); this.timer.unref?.(); this.tick().catch(() => {}); this._notify(); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  status() {
    if (!this.enabled) return { enabled: false, role: 'standalone' };
    const nodes = [{ id: this.st.nodeId, name: this.st.name, url: this.st.url, priority: this.st.priority, self: true, online: true, master: this.st.masterId === this.st.nodeId }];
    for (const [id, p] of Object.entries(this.st.peers)) nodes.push({ id, name: p.name, url: p.url, priority: p.priority, self: false, online: this._alive(id), master: this.st.masterId === id });
    return { enabled: true, role: this.role(), clusterId: this.st.clusterId, nodeId: this.st.nodeId, term: this.st.term, masterId: this.st.masterId, masterUrl: this.masterUrl(), nodes };
  }

  // ---- HTTP surface ------------------------------------------------------
  /** Peer endpoints only. Returns true when handled. */
  async handlePeer(req, res, urlPath, readBody, send) {
    if (urlPath === '/api/cluster/heartbeat' && req.method === 'POST') {
      const raw = await readBody(req);
      const from = this.verify(req, raw);
      if (!from) return send(res, 401, { status: 'error', error: 'Bad cluster signature' }), true;
      let body = {}; try { body = JSON.parse(raw || '{}'); } catch {}
      this.recordView(body.view);
      for (const [pid, pp] of Object.entries(body.peers || {})) if (pid !== this.st.nodeId && !this.st.peers[pid] && pp?.url) { this.st.peers[pid] = pp; this._save(); }
      this.evaluate();
      return send(res, 200, { status: 'ok', view: this.selfView(), peers: this.st.peers }), true;
    }
    if (urlPath === '/api/cluster/snapshot' && req.method === 'GET') {
      if (!this.verify(req, '')) return send(res, 401, { status: 'error', error: 'Bad cluster signature' }), true;
      if (this.role() !== 'master') return send(res, 409, { status: 'error', error: 'Not the master' }), true;
      return send(res, 200, { status: 'ok', ...(await this.snapshotProvider()) }), true;
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// Application singleton: replicated files, HTTP wiring and lifecycle.
// ---------------------------------------------------------------------------
const DATA_DIR = path.resolve('data');
const REPLICATED = ['config.json', 'push-subscriptions.json', 'vapid.json', 'trusted-devices.json'];
const REPLICATED_SQLITE = ['security.sqlite', 'assistant.sqlite'];
// vault.enc is NOT replicated: its key is derived from this machine's hostname.

let node = null;
export const getCluster = () => node;
export const clusterRole = () => (node ? node.role() : 'standalone');

export function appFingerprint(dir = DATA_DIR) {
  const parts = [];
  for (const f of [...REPLICATED, ...REPLICATED_SQLITE]) {
    try { const s = fs.statSync(path.join(dir, f)); parts.push(`${f}:${s.size}:${Math.floor(s.mtimeMs)}`); } catch {}
    try { const s = fs.statSync(path.join(dir, f + '-wal')); parts.push(`${f}-wal:${s.size}:${Math.floor(s.mtimeMs)}`); } catch {}
  }
  return sha(parts.join('|'));
}

export async function appSnapshot(dir = DATA_DIR) {
  const files = {};
  for (const f of REPLICATED) { try { files[f] = fs.readFileSync(path.join(dir, f)).toString('base64'); } catch {} }
  for (const f of REPLICATED_SQLITE) {
    const src = path.join(dir, f); if (!fs.existsSync(src)) continue;
    const tmp = path.join(dir, `.snap-${process.pid}-${f}`);
    try {
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(src); try { fs.rmSync(tmp, { force: true }); db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`); } finally { db.close(); }
      files[f] = fs.readFileSync(tmp).toString('base64');
    } catch (err) { logEvent('WARN', `Snapshot of ${f} skipped: ${err.message}`); } finally { fs.rmSync(tmp, { force: true }); }
  }
  return { files };
}

export async function appApply(snap, dir = DATA_DIR) {
  const allowed = new Set([...REPLICATED, ...REPLICATED_SQLITE]);
  const { closeIdentityStore } = await import('./identity-store.js');
  const { closeDb } = await import('./assistant-db.js');
  for (const [f, b] of Object.entries(snap.files || {})) {
    if (!allowed.has(f) || typeof b !== 'string') continue; // never write outside the allow-list
    const dest = path.join(dir, f);
    if (REPLICATED_SQLITE.includes(f)) {
      if (f === 'security.sqlite') await closeIdentityStore(); else closeDb();
      for (const ext of ['-wal', '-shm']) fs.rmSync(dest + ext, { force: true });
    }
    const tmp = `${dest}.${process.pid}.repl`;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmp, Buffer.from(b, 'base64'), { mode: 0o600 });
    fs.renameSync(tmp, dest);
  }
}

export function startCluster({ port }) {
  if (node) return node;
  const url = process.env.AION_PUBLIC_URL || guessUrl(port);
  node = new ClusterNode({
    dir: DATA_DIR, port, url,
    name: process.env.AION_NODE_NAME || (process.env.COMPUTERNAME || process.env.HOSTNAME || 'AION node'),
    priority: Number(process.env.AION_NODE_PRIORITY) || 50,
    snapshotProvider: () => appSnapshot(), snapshotApplier: (s) => appApply(s), fingerprint: () => appFingerprint(),
    onRole: (role, prev) => logEvent('CLUSTER', `Role: ${prev || 'start'} -> ${role}`),
  });
  if (node.enabled) node.start();
  return node;
}
export function stopCluster() { node?.stop(); }

function guessUrl(port) {
  try {
    for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) {
      if (!a.internal && a.family === 'IPv4' && /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a.address)) return `http://${a.address}:${port}`;
    }
  } catch {}
  return `http://127.0.0.1:${port}`;
}
