import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path';
const dir = mkdtempSync(path.join(os.tmpdir(), 'ns-'));
process.env.NEWS_STATE_DIR = dir;
const N = await import('./news-ext11.js');
test('state survives a corrupted state.json (power cut)', () => {
  N.saveState({ a: 1 });
  N.saveState({ a: 2 });
  writeFileSync(path.join(dir, 'state.json'), '{"a":');
  assert.equal(N.loadState().a, 1);
  writeFileSync(path.join(dir, 'state.json'), '');
  assert.equal(N.loadState().a, 1);
});
