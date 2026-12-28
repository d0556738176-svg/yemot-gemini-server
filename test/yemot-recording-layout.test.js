import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downloadPhoneRecording } from '../yemot-recording.js';
import { mapRequest } from '../yemot-layout.js';

// Request 271: in the new system the mail folder is 6 (code 13). A recording
// path arrives in code numbers, but the raw DownloadFile call must ask Yemot
// for the system's numbers - otherwise 404 and the recording is lost.
const wav = () => {
  const b = Buffer.alloc(64, 0);
  b.write('RIFF', 0, 'ascii'); b.write('WAVE', 8, 'ascii');
  return b;
};
// 28.12: what Yemot finally gets = after the Yemot layer (globalThis.fetch maps code -> system once).
const fakeFetch = seen => async url => {
  const { input } = mapRequest(String(url), {});
  seen.push(new URL(input).searchParams.get('path'));
  return { ok: true, status: 200, arrayBuffer: async () => wav().buffer };
};
const env = { YEMOT_API_USERNAME: 'u', YEMOT_API_PASSWORD: 'p' };

test('code path 13 downloads from system folder 6 under layout v2', async () => {
  const prev = process.env.YEMOT_LAYOUT;
  process.env.YEMOT_LAYOUT = 'v2';
  try {
    const seen = [];
    const r = await downloadPhoneRecording('ivr2:/13/000.wav', { fetchImpl: fakeFetch(seen), env });
    assert.equal(r.data.length, 64);
    assert.deepEqual(seen, ['ivr2:/6/000.wav']);
    const seen1 = [];
    await downloadPhoneRecording('ivr2:/1/000.wav', { fetchImpl: fakeFetch(seen1), env });
    assert.deepEqual(seen1, ['ivr2:/1/000.wav']); // unchanged number stays
  } finally {
    if (prev === undefined) delete process.env.YEMOT_LAYOUT; else process.env.YEMOT_LAYOUT = prev;
  }
});

test('without a layout the path is used as given', async () => {
  const prev = process.env.YEMOT_LAYOUT;
  delete process.env.YEMOT_LAYOUT;
  try {
    const seen = [];
    await downloadPhoneRecording('6/001.wav', { fetchImpl: fakeFetch(seen), env });
    assert.deepEqual(seen, ['ivr2:/6/001.wav']);
  } finally {
    if (prev !== undefined) process.env.YEMOT_LAYOUT = prev;
  }
});
