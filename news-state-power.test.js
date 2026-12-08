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
test('given-up files are revived after a cut (request 59)', () => {
  const now = Date.now();
  const st = { queue: { a: { title: 'x', published: new Date(now - 3600e3).toISOString(), tries: 8 } }, seen: {} };
  N.giveUpRevivable(st, 'a', 'failed');
  assert.equal(st.seen.a, 'failed'); assert.equal(st.queue.a, undefined);
  assert.equal(N.reviveGivenUp(st, now + 3600e3), 0);
  assert.equal(N.reviveGivenUp(st, now + 4 * 3600e3), 1);
  assert.equal(st.queue.a.tries, 0); assert.equal(st.seen.a, undefined);
});
test('network errors are recognised', () => {
  assert.ok(N.isNetworkError('getaddrinfo ENOTFOUND www.youtube.com'));
  assert.ok(!N.isNetworkError('Sign in to confirm'));
});
