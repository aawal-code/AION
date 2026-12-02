// Test preload: gives the test process the same desktop session the native shell
// would have, so legacy endpoint tests run authenticated. Requests that carry their
// own Cookie/Authorization header, or the x-test-anon header, are left untouched
// so 401 behaviour can still be tested.
import http from 'node:http';
import crypto from 'node:crypto';

const secret = process.env.AION_LOCAL_AUTH_SECRET || crypto.randomBytes(32).toString('hex');
process.env.AION_LOCAL_AUTH_SECRET = secret;
globalThis.__AION_TEST_SECRET = secret;

const realFetch = globalThis.fetch;
globalThis.fetch = (input, init = {}) => {
  const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
  if (headers.has('x-test-anon')) { headers.delete('x-test-anon'); }
  else if (!headers.has('cookie') && !headers.has('authorization')) headers.set('cookie', `aion_token=${secret}`);
  return realFetch(input, { ...init, headers });
};

const realRequest = http.request;
http.request = function patched(...args) {
  const opts = args.find((a) => a && typeof a === 'object' && !(a instanceof URL));
  if (opts) {
    opts.headers = { ...(opts.headers || {}) };
    const keys = Object.keys(opts.headers).map((k) => k.toLowerCase());
    if (keys.includes('x-test-anon')) delete opts.headers['x-test-anon'];
    else if (!keys.includes('cookie') && !keys.includes('authorization')) opts.headers.cookie = `aion_token=${secret}`;
  }
  return realRequest.apply(this, args);
};
