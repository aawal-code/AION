// Must be imported before anything that reads AION_LOCAL_AUTH_SECRET.
// Standalone hosts (npm start, systemd, launchd) have no native shell to inject the
// session secret, so create one for this process. The native Windows shell still
// wins when it passes its own secret.
import crypto from 'node:crypto';
export const STANDALONE = !process.env.AION_LOCAL_AUTH_SECRET;
if (STANDALONE) process.env.AION_LOCAL_AUTH_SECRET = crypto.randomBytes(32).toString('hex');
