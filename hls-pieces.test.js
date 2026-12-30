import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createCipheriv } from 'node:crypto';
import { chooseTracks, downloadPieces, parseMaster, parseMedia } from './hls-pieces.js';

const N = 12, body = i => Buffer.alloc(4000 + i, 65 + i), whole = Buffer.concat([...Array(N).keys()].map(body));
async function site(answer) {
  const s = http.createServer((q, r) => { const u = new URL(q.url, 'http://x'); if (u.pathname === '/a.m3u8') return r.end('#EXTM3U\n' + [...Array(N).keys()].map(i => '#EXTINF:6,\n' + i + '.ts?t=' + (u.searchParams.get('t') || 0)).join('\n') + '\n#EXT-X-ENDLIST'); answer(q, r, Number(u.pathname.slice(1, -3)), u); });
  await new Promise(r => s.listen(0, '127.0.0.1', r)); return { url: 'http://127.0.0.1:' + s.address().port + '/a.m3u8', close: () => { s.closeAllConnections(); s.close(); } };
}
async function bring(url, o = {}) { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pc-')), pct = []; try { const r = await downloadPieces({ url }, dir, { onProgress: p => pct.push(p.percent), ...o }); return { ...r, data: await fs.readFile(r.files[0]), pct }; } finally { await fs.rm(dir, { recursive: true, force: true }); } }

test('a line that stops in the middle goes on from its byte, and the file is whole', async () => {
  const seen = {}, s = await site((q, r, i) => { const b = body(i), at = Number(/bytes=(\d+)-/.exec(q.headers.range || '')?.[1] || 0); seen[i] = (seen[i] || 0) + 1; r.writeHead(at ? 206 : 200, { 'content-length': b.length - at }); if (i % 4 === 1 && seen[i] === 1) return r.write(b.subarray(0, 1500)); r.end(b.subarray(at)); });
  try { const r = await bring(s.url, { idleMs: 200 }); assert.ok(r.data.equals(whole)); assert.equal(r.stats.stopped, 3); assert.deepEqual(r.pct, [...r.pct].sort((a, b) => a - b)); assert.equal(r.pct.at(-1), 99); } finally { s.close(); }
});
test('a ticket that ended is replaced and only what is missing is brought', async () => {
  let served = 0, t = 0; const s = await site((q, r, i, u) => { if (u.searchParams.get('t') === '0' && served >= 5) { r.statusCode = 403; return r.end('no'); } served++; r.end(body(i)); });
  try { const r = await bring(s.url, { threads: 2, refresh: async () => ({ url: s.url + '?t=' + (++t) }) }); assert.ok(r.data.equals(whole)); assert.ok(r.stats.renewed >= 1); assert.equal(served, N); } finally { s.close(); }
});
test('protected and live streams are left to the stream tool; what the site does not have fails plainly', async () => {
  assert.throws(() => parseMedia('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="k"\n#EXTINF:6,\na.ts\n#EXT-X-ENDLIST', 'https://x.example/a.m3u8'), { code: 'hls_unsupported' });
  assert.throws(() => parseMedia('#EXTM3U\n#EXTINF:6,\na.ts', 'https://x.example/a.m3u8'), { code: 'hls_unsupported' });
  assert.equal(parseMedia('#EXTM3U\n#EXTINF:6,\na.ts', 'https://x.example/a.m3u8', { asVod: true }).pieces.length, 1);
  const s = await site((q, r) => { r.statusCode = 404; r.end(); }); try { await assert.rejects(bring(s.url), /missing at the site/); } finally { s.close(); }
});
test('for the ear the separate sound track is taken; without one, the smallest or the best picture', () => {
  const m = parseMaster('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",DEFAULT=YES,URI="s.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=9,RESOLUTION=1x1080,AUDIO="a"\nh.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=3,RESOLUTION=1x480,AUDIO="a"\nl.m3u8', 'https://x.example/v/m.m3u8');
  assert.deepEqual(chooseTracks(m), ['https://x.example/v/s.m3u8']);
  assert.deepEqual(chooseTracks(m, { mode: 'video', height: 720 }), ['https://x.example/v/l.m3u8', 'https://x.example/v/s.m3u8']);
  m.audio = []; assert.match(chooseTracks(m, { small: true })[0], /l\.m3u8/); assert.match(chooseTracks(m)[0], /h\.m3u8/);
});
test('AES-128 pieces are opened with the key and the piece number', async () => {
  const key = Buffer.alloc(16, 7), iv = Buffer.alloc(16); iv[15] = 5; const c = createCipheriv('aes-128-cbc', key, iv), enc = Buffer.concat([c.update('hello'), c.final()]);
  const f = async u => new Response(String(u).endsWith('m3u8') ? '#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:5\n#EXT-X-KEY:METHOD=AES-128,URI="k"\n#EXTINF:6,\na.ts\n#EXT-X-ENDLIST' : String(u).endsWith('/k') ? key : enc);
  assert.equal((await bring('https://x.example/a.m3u8', { fetchImpl: f })).data.toString(), 'hello');
});
test('a site that has had enough is waited for quietly, and half the pace is kept from then on', async () => {
  const { siteLimits } = await import('./hls-pieces.js'); let t0 = 0, n = 0, knocks = 0; const M = 90;
  const s = http.createServer((q, r) => { if (q.url === '/a.m3u8') return r.end('#EXTM3U\n' + [...Array(M).keys()].map(i => '#EXTINF:6,\n' + i + '.ts').join('\n') + '\n#EXT-X-ENDLIST'); if (n >= 70 && !t0) t0 = Date.now(); if (t0 && Date.now() - t0 < 500) { knocks++; r.statusCode = 403; return r.end('no'); } n++; r.end('x'); });
  await new Promise(r => s.listen(0, '127.0.0.1', r)); const host = '127.0.0.1:' + s.address().port;
  try { const r = await bring('http://' + host + '/a.m3u8', { probeMs: 150 }); assert.equal(r.data.length, M); assert.ok(knocks <= 14, 'knocks ' + knocks); assert.ok(siteLimits()[host].requests >= 30 && siteLimits()[host].requests <= 45); } finally { s.closeAllConnections(); s.close(); }
});
test('a set pace is kept evenly', async () => {
  const at = [], s = await site((q, r, i) => { at.push(Date.now()); r.end(body(i)); });
  try { const r = await bring(s.url, { pace: { n: 20, ms: 1000 } }); assert.ok(r.data.equals(whole)); assert.ok(at.at(-1) - at[0] >= 480, String(at.at(-1) - at[0])); } finally { s.close(); }
});
