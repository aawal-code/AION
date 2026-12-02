import { STANDALONE } from './bootstrap-env.js';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { handleRequest } from './routes/router.js';
import { logEvent, closeAllSseClients } from './services/sse.js';
import { issueOwnerLoginCode } from './services/auth.js';
import { resolveBindHosts } from './services/bind.js';
import { startCluster, stopCluster } from './services/cluster.js';

const PORT = parseInt(process.env.PORT, 10) || 5050;
const HOSTS = resolveBindHosts();

const servers = HOSTS.map(() => http.createServer(handleRequest));
const server = servers[0];

process.on('uncaughtException', (err) => {
  logEvent('FATAL', `Uncaught exception: ${err.stack || err.message}`);
});
process.on('unhandledRejection', (reason) => {
  logEvent('FATAL', `Unhandled rejection: ${reason instanceof Error ? (reason.stack || reason.message) : reason}`);
});

function shutdown(signal) {
  logEvent('SYSTEM', `Received ${signal}, initiating graceful shutdown...`);
  stopCluster();
  closeAllSseClients();
  let open = servers.length;
  for (const s of servers) s.close(() => {
    if (--open === 0) { logEvent('SYSTEM', 'AION Daemon stopped cleanly'); process.exit(0); }
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

let listening = 0;
servers.forEach((s, i) => {
  s.on('error', (err) => logEvent('ERROR', `Listen failed on ${HOSTS[i]}:${PORT}: ${err.message}`));
  s.listen(PORT, HOSTS[i], () => {
    logEvent('SYSTEM', `AION Daemon online on ${HOSTS[i]}:${PORT}`);
    console.log(`>>> AION CORE ONLINE: http://${HOSTS[i]}:${PORT}`);
    if (++listening === HOSTS.length) onReady();
  });
});

function onReady() {
  if (STANDALONE) {
    // Standalone first-run login: single-use link, works only from this machine.
    const code = issueOwnerLoginCode();
    const link = `http://127.0.0.1:${PORT}/api/auth/open?code=${code}`;
    console.log(`\n>>> OWNER LOGIN (single use, 10 min, this machine only):\n    ${link}\n`);
    try {
      const dir = path.resolve('data');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'owner-login-url.txt'), link + '\n', { mode: 0o600 });
    } catch {}
  }
  startCluster({ port: PORT });
}

const app = server;
export { server, app };
