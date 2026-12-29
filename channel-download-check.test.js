import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { checkOne } from './channel-download-check.js';
test('channel download check: measured and erased; a failure is told without the address', async () => {
  const search = async () => ({ ready: [{ url: 'https://f.example/a.mp3', page: 'https://www.ch16.co.il/vod/1', title: 'המהדורה המרכזית', site: 'ch16.co.il', durationSec: 700, hasAudio: true }], official: [] });
  let file; const ok = await checkOne('ch16', { search, download: async (id, out) => { file = out; await fs.writeFile(out, 'x'); return { bytes: 5e6, client: 't' }; }, seconds: async () => 701 });
  assert.equal(ok.ok, true); assert.equal(ok.fileSec, 701); await assert.rejects(fs.stat(file));
  const bad = await checkOne('ch16', { search, download: async () => { throw new Error('failed https://f.example/a?token=1'); } });
  assert.equal(bad.ok, false); assert.ok(!bad.why.includes('token'));
});
