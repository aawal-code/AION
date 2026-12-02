// child_process wrappers that force windowsHide on every call.
// The host runs as a GUI-subsystem app on Windows: any exec()/spawn() without
// windowsHide flashes a console window. Polled endpoints (processes, telemetry)
// made that a constant stream of flashing CMD windows. One wrapper fixes all of it.
import { exec as _exec, execFile as _execFile, spawn as _spawn } from 'child_process';

export function exec(command, options, callback) {
  if (typeof options === 'function') { callback = options; options = {}; }
  return _exec(command, { windowsHide: true, ...(options || {}) }, callback);
}

export function execFile(file, args, options, callback) {
  if (typeof options === 'function') { callback = options; options = {}; }
  return _execFile(file, args, { windowsHide: true, ...(options || {}) }, callback);
}

export function spawn(command, args, options) {
  return _spawn(command, args, { windowsHide: true, ...(options || {}) });
}

export { execFileSync, spawnSync } from 'child_process';
