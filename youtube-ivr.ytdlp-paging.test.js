import test from 'node:test';
import assert from 'node:assert/strict';
import { ytdlpSearchVideos, searchYouTubeVideos } from './youtube-ivr.js';

const page = (from, n) => JSON.stringify({ entries: Array.from({ length: n }, (_, i) => ({ id: ('v' + String(from + i).padStart(10, '0')).slice(0, 11), title: 't' + (from + i), channel: 'c' })) });

test('30.12 owner: the server search pages on with key 0 (ytdlp:offset), no limit', async () => {
  const calls = [];
  const execImpl = async (bin, a) => { calls.push(a); const items = a[a.indexOf('--playlist-items') + 1]; const from = Number(items.split(':')[0]); return page(from, 40); };
  const r1 = await ytdlpSearchVideos('שיר', { execImpl, routes: [{ via: 'direct', args: [] }] });
  assert.equal(r1.length, 40); assert.equal(r1.nextPageToken, 'ytdlp:40');
  const r2 = await searchYouTubeVideos('שיר', { pageToken: r1.nextPageToken, execImpl, routes: [{ via: 'direct', args: [] }] });
  assert.equal(r2.nextPageToken, 'ytdlp:80');
  assert.deepEqual(calls[1].slice(-2), ['41:80', 'ytsearch80:שיר']);
});

test('30.12 owner: a "not a bot" on the server address goes on through WARP', async () => {
  const used = [];
  const execImpl = async (bin, a) => { if (a[0] === '--proxy') { used.push('warp'); return page(1, 5); } used.push('direct'); throw Object.assign(new Error('x'), { stderr: 'Sign in to confirm you’re not a bot' }); };
  const r = await ytdlpSearchVideos('שיר', { execImpl, sleep: async () => {}, routes: [{ via: 'direct', args: [] }, { via: 'warp', args: ['--proxy', 'socks5://127.0.0.1:40000'] }] });
  assert.deepEqual(used, ['direct', 'warp']); assert.equal(r.length, 5); assert.equal(r.nextPageToken, null);
});
