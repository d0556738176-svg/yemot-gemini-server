import test from 'node:test';
import assert from 'node:assert/strict';
import { driveUploadStream } from '../owner12-tools.js';

test('big file is streamed to Drive in pieces with the total on the last one', async () => {
  const data = Buffer.alloc(25, 7);
  const calls = [];
  const fetchImpl = async (url, opts) => {
    if (typeof url !== 'string' && !opts?.body) {
      return { ok: true, status: 200, headers: new Headers({ 'content-type': 'application/zip' }), body: (async function* () { yield data.subarray(0, 10); yield data.subarray(10); })() };
    }
    const b = JSON.parse(opts.body); calls.push(b);
    const j = b.op === 'drive_start' ? { session: 'S' } : (b.total != null ? { id: 'F1', url: 'u' } : { more: true });
    return { status: 200, json: async () => j };
  };
  const out = await driveUploadStream({ url: 'https://x/exec', key: 'k' }, { url: 'https://example.com/a.zip', name: 'a.zip' }, fetchImpl, 10);
  const chunks = calls.filter(c => c.op === 'drive_chunk');
  assert.deepEqual(chunks.map(c => [c.start, c.total]), [[0, null], [10, null], [20, 25]]);
  assert.equal(out.id, 'F1'); assert.equal(out.bytes, 25);
});
