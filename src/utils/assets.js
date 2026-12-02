import fs from 'fs';
import path from 'path';

// Reads a bundled asset. Inside the single-file exe the files live in the binary
// (node:sea); from a source checkout they are read from disk, relative to cwd.
let sea = null;
try { sea = process.getBuiltinModule('node:sea'); if (!sea.isSea()) sea = null; } catch { sea = null; }

export const IS_SEA = !!sea;

export function readAsset(key) {
  if (sea) {
    try { return Buffer.from(sea.getAsset(key)); } catch { return null; }
  }
  try {
    const p = path.resolve(key);
    return fs.statSync(p).isFile() ? fs.readFileSync(p) : null;
  } catch { return null; }
}
