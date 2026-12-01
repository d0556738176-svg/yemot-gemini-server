import test from 'node:test';
import assert from 'node:assert/strict';
import { noteStall, noteResult, youtubeRoutes, _reset, _setWarp } from './yt-route.js';

test('3 stalls in a row rest the way for 10 minutes; a success resets the count', () => {
  _reset(); _setWarp('socks5://127.0.0.1:40000');
  const now = Date.now();
  assert.equal(noteStall('warp', now), false);
  assert.equal(noteStall('warp', now), false);
  noteResult('warp', true, '', now);
  assert.equal(noteStall('warp', now), false);
  assert.equal(noteStall('warp', now), false);
  assert.equal(noteStall('warp', now), true);
  assert.ok(!youtubeRoutes(now + 1000).some(r => r.via === 'warp'));
  assert.ok(youtubeRoutes(now + 11 * 60e3).some(r => r.via === 'warp'));
  _reset();
});
