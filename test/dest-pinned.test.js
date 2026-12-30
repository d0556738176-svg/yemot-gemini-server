import test from 'node:test';
import assert from 'node:assert/strict';
import * as DEST from '../download-dest.js';
test('one file to the Drive and to Yemot at the same time: each save keeps its own place', async () => {
  const seen = [], id = 'wAAAAAAAAA9', wait = ms => new Promise(r => setTimeout(r, ms));
  await Promise.all([
    DEST.runPinned('drive', async () => { DEST.mark(id, 'drive'); await wait(20); seen.push(['drive', DEST.toDrive(id)]); }),
    DEST.runPinned('yemot', async () => { await wait(5); DEST.mark(id, 'yemot'); await wait(20); seen.push(['yemot', DEST.toDrive(id)]); }),
  ]);
  assert.deepEqual(Object.fromEntries(seen), { drive: true, yemot: false });
});
