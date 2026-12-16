import test from 'node:test';
import assert from 'node:assert/strict';
import { noteResult, youtubeRoutes } from '../yt-route.js';
test('first block right after a success rests only 8 minutes', () => {
  const t = Date.now();
  noteResult('direct', true, '', t);
  noteResult('direct', false, "Sign in to confirm you're not a bot", t + 1000);
  assert.ok(!youtubeRoutes(t + 5 * 60e3, {}).some(r => r.via === 'direct'));
  assert.ok(youtubeRoutes(t + 9 * 60e3, {}).some(r => r.via === 'direct'));
});
