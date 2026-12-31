import test from 'node:test';
import assert from 'node:assert/strict';
import { rawOn, audioRoot, enterRaw } from './raw-audio.js';
import { audioCachePaths } from './youtube-audio-cache.js';
import { preparePhoneAudio } from './youtube-phone-audio.js';
import { AsyncLocalStorage } from 'node:async_hooks';

test('extension 2 keeps its folder; raw call uses its own', async () => {
  assert.equal(rawOn(), false);
  assert.match(audioCachePaths('abcdefghijk', 1)[0], /^\/2\/youtubeaudio\//);
  await new Promise(res => setImmediate(async () => {
    enterRaw();
    assert.equal(rawOn(), true);
    assert.match(audioCachePaths('abcdefghijk', 1)[0], /^\/2\/youtuberaw\//);
    res();
  }));
});

test('raw conversion is one plain ffmpeg pass with no filters', async () => {
  const calls = [];
  const fs = await import('node:fs/promises'); const os = await import('node:os'); const path = await import('node:path');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'raw-'));
  const out = path.join(dir, 'o.wav');
  const run = async args => { calls.push(args); await fs.writeFile(out, Buffer.alloc(44 + 32000)); return ''; };
  const r = await preparePhoneAudio('in.mp3', out, { raw: true, run, sampleRate: 16000 });
  assert.equal(calls.length, 1);
  assert.ok(!calls[0].includes('-af'));
  assert.equal(r.durationSec, 1);
});
