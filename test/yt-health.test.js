import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, checkArgs, checkOnce, CANARY } from '../yt-health.js';

test('what a check means for the way', () => {
  assert.equal(classify(0, ''), 'ok');
  assert.equal(classify(1, 'ERROR: [youtube] x: Sign in to confirm you’re not a bot.'), 'blocked');
  assert.equal(classify(1, 'ERROR: unable to download video data: HTTP Error 403: Forbidden'), 'blocked');
  assert.equal(classify(1, 'ERROR: HTTP Error 429: Too Many Requests'), 'blocked');
  assert.equal(classify(-1, 'timeout'), 'unknown');
});

test('a few kilobytes of one public video, through the way asked', () => {
  const a = checkArgs({ proxy: 'socks5://127.0.0.1:40000' });
  assert.ok(a.includes('--test') && a.includes(CANARY) && a.includes('socks5://127.0.0.1:40000'));
  assert.ok(!checkArgs().includes('--proxy'));
});

test('a refused way is rested, a working way reopened, nothing while he downloads', async () => {
  const noted = [];
  const run = async (bin, args) => args.includes('--proxy') ? { code: 1, err: 'ERROR: unable to download video data: HTTP Error 403: Forbidden' } : { code: 0, err: '' };
  const st = await checkOnce({ bin: 'yt-dlp', run, note: (...a) => noted.push(a), proxyOf: () => 'socks5://w', log: {} });
  assert.deepEqual(noted.map(n => [n[0], n[1]]), [['direct', true], ['warp', false]]);
  assert.equal(st.ways.warp.verdict, 'blocked');
  const n2 = [];
  await checkOnce({ bin: 'yt-dlp', run, note: (...a) => n2.push(a), proxyOf: () => null, busy: () => true, log: {} });
  assert.equal(n2.length, 0);
});
