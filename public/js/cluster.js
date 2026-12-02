// AION multi-device cluster client: master hand-off, failover reconnect, and the cluster panel.
// Runs on every node. Followers serve this app shell but answer API calls with 421 + the master URL.
const LS_TOKEN = 'aion_token';
const LS_NODES = 'aion_nodes';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---- 1. Arriving from another node: trade the handed-over device token for a cookie here -------
async function consumeResumeHash() {
  const m = location.hash.match(/resume=([A-Za-z0-9_-]+)/);
  if (!m) return;
  const token = m[1];
  history.replaceState(null, '', location.pathname + location.search); // never leave the token in the URL
  try {
    const r = await fetch('/api/auth/resume', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
    if (r.ok) { localStorage.setItem(LS_TOKEN, token); location.replace('/'); }
  } catch { /* offline: pairing screen will ask for a PIN */ }
}

// ---- 2. Follow the master --------------------------------------------------------------------
function goTo(url) {
  const token = localStorage.getItem(LS_TOKEN);
  location.href = url.replace(/\/$/, '') + '/' + (token ? `#resume=${token}` : '');
}

let redirecting = false;
async function findMasterAmongKnown() {
  const nodes = JSON.parse(localStorage.getItem(LS_NODES) || '[]');
  for (const n of nodes) {
    if (!n.url || n.url === location.origin) continue;
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 2500);
      await fetch(n.url + '/api/capabilities', { mode: 'no-cors', signal: ctl.signal, cache: 'no-store' }); // opaque, but resolves only if reachable
      clearTimeout(t);
      return n.url; // that node will itself bounce us on to the master if it is only a standby
    } catch { /* try next */ }
  }
  return null;
}

const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url;
  const isApi = /^\/api\//.test(url) || url.startsWith(location.origin + '/api/');
  if (!isApi || /\/api\/(cluster|auth)\//.test(url)) return realFetch(input, init);
  try {
    const res = await realFetch(input, init);
    if (res.status === 421 && !redirecting) {
      const body = await res.clone().json().catch(() => ({}));
      if (body.masterUrl && body.masterUrl !== location.origin) { redirecting = true; banner(`Switching to the master device…`); goTo(body.masterUrl); }
    }
    return res;
  } catch (err) {
    if (!redirecting && navigator.onLine !== false) {
      const next = await findMasterAmongKnown();
      if (next) { redirecting = true; banner('Host went offline. Reconnecting to another device…'); goTo(next); }
    }
    throw err;
  }
};

function banner(text) {
  let b = $('#aionClusterBanner');
  if (!b) { b = document.createElement('div'); b.id = 'aionClusterBanner'; b.style.cssText = 'position:fixed;top:env(safe-area-inset-top,0);left:0;right:0;z-index:99999;padding:10px 14px;background:#b45309;color:#fff;font:600 13px system-ui;text-align:center'; document.body.appendChild(b); }
  b.textContent = text;
}

// ---- 3. Cluster panel ------------------------------------------------------------------------
async function api(path, opts = {}) {
  const r = await realFetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}

function css() {
  if ($('#aionClusterCss')) return;
  const s = document.createElement('style'); s.id = 'aionClusterCss';
  s.textContent = `
  #aionClusterBtn{position:fixed;right:14px;bottom:calc(92px + env(safe-area-inset-bottom,0));z-index:9000;border:0;border-radius:999px;padding:10px 14px;font:600 13px system-ui;background:var(--accent,#0a84ff);color:#fff;box-shadow:0 4px 16px rgba(0,0,0,.35)}
  #aionClusterPanel{position:fixed;inset:auto 0 0 0;max-height:80vh;overflow:auto;z-index:9500;background:var(--bg-elevated,#1c1c1e);color:var(--text-primary,#f5f5f7);border-radius:18px 18px 0 0;padding:18px 18px calc(18px + env(safe-area-inset-bottom,0));box-shadow:0 -8px 32px rgba(0,0,0,.5);font:14px system-ui}
  @media(min-width:700px){#aionClusterPanel{inset:auto 14px 64px auto;width:380px;border-radius:18px}}
  #aionClusterPanel h3{margin:0 0 10px;font-size:16px} #aionClusterPanel .row{display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid rgba(128,128,128,.2)}
  #aionClusterPanel .dot{width:9px;height:9px;border-radius:50%;background:#666} #aionClusterPanel .dot.on{background:#30d158}
  #aionClusterPanel .tag{font-size:11px;padding:2px 7px;border-radius:99px;background:rgba(10,132,255,.2)}
  #aionClusterPanel button.b{margin:6px 6px 0 0;border:0;border-radius:10px;padding:9px 12px;font:600 13px system-ui;background:rgba(128,128,128,.25);color:inherit}
  #aionClusterPanel button.b.p{background:var(--accent,#0a84ff);color:#fff} #aionClusterPanel textarea{width:100%;min-height:70px;border-radius:10px;border:1px solid rgba(128,128,128,.4);background:transparent;color:inherit;padding:8px;box-sizing:border-box;font:12px ui-monospace,monospace}
  #aionClusterPanel .err{color:#ff453a;margin-top:6px}`;
  document.head.appendChild(s);
}

async function render(panel, msg = '', token = '') {
  let st;
  try { st = await api('/api/cluster/status'); } catch (e) { panel.innerHTML = `<h3>Devices &amp; Master</h3><div class="err">${esc(e.message)}. Pair this device first.</div>`; return; }
  if (st.nodes) localStorage.setItem(LS_NODES, JSON.stringify(st.nodes.filter((n) => !n.self).map((n) => ({ url: n.url, name: n.name }))));
  const isOwner = (await api('/api/auth/status').catch(() => ({}))).role === 'owner';
  let h = '<h3>Devices &amp; Master</h3>';
  if (!st.enabled) {
    h += '<p>This host is standalone. Create a cluster to link your devices over Tailscale, or join an existing one.</p>';
    if (isOwner) h += '<button class="b p" data-a="init">Create cluster</button><div style="margin-top:10px">Join with a token from another device:</div><textarea id="aionJoinTok" placeholder="Paste join token"></textarea><button class="b" data-a="join">Join</button>';
    else h += '<p>Owner access is needed to change this.</p>';
  } else {
    h += `<p>This device is the <b>${esc(st.role)}</b>. Term ${esc(st.term)}.</p>`;
    for (const n of st.nodes) h += `<div class="row"><span class="dot ${n.online ? 'on' : ''}"></span><span style="flex:1">${esc(n.name || n.url)}${n.self ? ' (this device)' : ''}<br><small>${esc(n.url)} · priority ${esc(n.priority)}</small></span>${n.master ? '<span class="tag">MASTER</span>' : ''}</div>`;
    if (isOwner) h += '<button class="b" data-a="token">Add a device</button><button class="b p" data-a="promote">Make this device master</button><button class="b" data-a="leave">Leave cluster</button>';
    if (token) h += `<div style="margin-top:8px">Paste this on the new device (valid until you leave the cluster, treat it like a password):</div><textarea readonly>${esc(token)}</textarea>`;
  }
  if (msg) h += `<div class="err">${esc(msg)}</div>`;
  h += '<button class="b" data-a="close">Close</button>';
  panel.innerHTML = h;
}

function mount() {
  css();
  const btn = document.createElement('button'); btn.id = 'aionClusterBtn'; btn.textContent = 'Devices'; document.body.appendChild(btn);
  btn.addEventListener('click', async () => {
    let panel = $('#aionClusterPanel');
    if (panel) { panel.remove(); return; }
    panel = document.createElement('div'); panel.id = 'aionClusterPanel'; document.body.appendChild(panel);
    panel.addEventListener('click', async (e) => {
      const a = e.target?.dataset?.a; if (!a) return;
      try {
        if (a === 'close') return panel.remove();
        if (a === 'init') { const r = await api('/api/cluster/init', { method: 'POST', body: {} }); return render(panel, '', r.joinToken); }
        if (a === 'token') { const r = await api('/api/cluster/join-token'); return render(panel, '', r.joinToken); }
        if (a === 'join') { await api('/api/cluster/join', { method: 'POST', body: { joinToken: $('#aionJoinTok', panel).value.trim() } }); return render(panel); }
        if (a === 'promote') { if (!confirm('Make this device the master? The current master becomes a standby.')) return; await api('/api/cluster/promote', { method: 'POST', body: {} }); return render(panel); }
        if (a === 'leave') { if (!confirm('Leave the cluster?')) return; await api('/api/cluster/leave', { method: 'POST', body: {} }); return render(panel); }
      } catch (err) { render(panel, err.message); }
    });
    render(panel);
  });
  // Keep the known-node list fresh for failover, quietly.
  const refresh = () => api('/api/cluster/status').then((st) => { if (st.nodes) localStorage.setItem(LS_NODES, JSON.stringify(st.nodes.filter((n) => !n.self).map((n) => ({ url: n.url, name: n.name })))); }).catch(() => {});
  refresh(); setInterval(refresh, 30000);
}

consumeResumeHash();
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
