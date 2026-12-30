import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureInExt7, publishToExt7 } from '../branch2-ext7.js';
test('a file heard from the system copy that is missing in extension 7 is put there once', async () => {
  let index = { version: 1, next: 5, items: {} }; const up = [];
  const io = { readJson: async () => index, writeJson: async (p, d) => { index = d; }, tempDir: async () => '/tmp/x', downloadTo: async () => {}, joinWavs: async () => {}, upload: async (f, r) => { up.push(r); }, retryWaits: [0] };
  const [a, b] = await Promise.all([ensureInExt7('wAAAAAAAAA1', ['/2/a/1', '/2/a/2'], 'שם', io), ensureInExt7('wAAAAAAAAA1', ['/2/a/1'], 'שם', io)]);
  assert.equal(a.file, '005'); assert.equal(b.file, '005'); assert.deepEqual(up, ['ivr2:/7/005.wav']);
  assert.equal((await ensureInExt7('wAAAAAAAAA1', ['/2/a/1'], 'שם', io)).already, true); assert.equal(up.length, 1);
});
test('a list that cannot be read for a moment never restarts the numbering over older files', async () => {
  let n = 0; const up = [], w = [];
  const io = { readJson: async () => { if (n++ < 2) throw new Error('busy'); return { version: 1, next: 46, items: {} }; }, writeJson: async (p, d) => { w.push(d.next); }, upload: async (f, r) => { up.push(r); }, retryWaits: [0], indexWaits: [0, 1, 1] };
  assert.equal((await publishToExt7('wAAAAAAAAA2', 'f', 'שם', io)).file, '046');
  await assert.rejects(publishToExt7('wAAAAAAAAA3', 'f', 'שם', { ...io, readJson: async () => { throw new Error('down'); } }), /down/);
  assert.deepEqual(up, ['ivr2:/7/046.wav']); assert.ok(!w.includes(1));
});
