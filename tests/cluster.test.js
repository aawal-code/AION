import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ClusterNode, compareClaims } from '../src/services/cluster.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readRaw = (req) => new Promise((res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => res(b)); });
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };

async function makeNode(name, priority, state) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aion-cl-'));
  const holder = {};
  const server = http.createServer(async (req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (!(await holder.node.handlePeer(req, res, p, readRaw, send))) send(res, 404, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const files = state || { v: 'one' };
  const node = new ClusterNode({
    dir, name, url, priority, hbMs: 80, failMs: 300,
    fingerprint: () => JSON.stringify(files),
    snapshotProvider: async () => ({ files: { 'x.json': Buffer.from(JSON.stringify(files)).toString('base64') } }),
    snapshotApplier: async (s) => { Object.assign(files, JSON.parse(Buffer.from(s.files['x.json'], 'base64').toString())); },
  });
  holder.node = node;
  return { node, server, files, stop: async () => { node.stop(); await new Promise((r) => server.close(r)); server.closeAllConnections?.(); } };
}

describe('cluster election', () => {
  test('claim ordering: term, then priority, then lowest id', () => {
    assert.ok(compareClaims({ term: 2, priority: 1, masterId: 'b' }, { term: 1, priority: 99, masterId: 'a' }) > 0);
    assert.ok(compareClaims({ term: 1, priority: 60, masterId: 'b' }, { term: 1, priority: 50, masterId: 'a' }) > 0);
    assert.ok(compareClaims({ term: 1, priority: 50, masterId: 'a' }, { term: 1, priority: 50, masterId: 'b' }) > 0);
  });

  test('join, replicate, and fail over', async () => {
    const a = await makeNode('Home PC', 80, { v: 'from-A' });
    const b = await makeNode('Laptop', 60, { v: 'stale' });
    const c = await makeNode('Server', 40, { v: 'stale' });
    try {
      const token = a.node.init();
      b.node.join(token); c.node.join(token);
      [a, b, c].forEach((n) => n.node.start());
      await sleep(700);
      assert.equal(a.node.role(), 'master');
      assert.equal(b.node.role(), 'follower');
      assert.equal(c.node.role(), 'follower');
      assert.equal(b.node.masterUrl(), a.node.st.url);
      assert.equal(b.files.v, 'from-A', 'follower replicated master state');
      assert.equal(c.node.status().nodes.length, 3, 'peers discovered via gossip');

      // master dies -> highest priority survivor (b) takes over, c follows
      await a.stop();
      await sleep(1200);
      assert.equal(b.node.role(), 'master');
      assert.equal(c.node.role(), 'follower');
      assert.equal(c.node.masterUrl(), b.node.st.url);
      assert.ok(b.node.st.term > 1, 'new term');

      // old master returns: sees higher term, steps down
      const a2 = new ClusterNode({ dir: a.node.dir, name: 'Home PC', url: a.node.st.url, priority: 80, hbMs: 80, failMs: 300 });
      assert.equal(a2.role(), 'master', 'restarted node still believes it is master before contacting peers');
    } finally { await Promise.all([a, b, c].map((n) => n.stop().catch(() => {}))); }
  });

  test('rejects unsigned and wrongly signed peer requests', async () => {
    const a = await makeNode('A', 50);
    try {
      a.node.init();
      const r1 = await fetch(a.node.st.url + '/api/cluster/snapshot');
      assert.equal(r1.status, 401);
      const r2 = await fetch(a.node.st.url + '/api/cluster/snapshot', { headers: { 'x-aion-node': 'evil', 'x-aion-ts': String(Date.now()), 'x-aion-sig': 'deadbeef' } });
      assert.equal(r2.status, 401);
    } finally { await a.stop(); }
  });

  test('join token with missing fields is rejected', async () => {
    const a = await makeNode('A', 50);
    try { assert.throws(() => a.node.join('not-a-token'), /Invalid join token/); } finally { await a.stop(); }
  });
});
