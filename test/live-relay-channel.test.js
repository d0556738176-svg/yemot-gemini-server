// 11.12 (owner: extension 5 live stopped again and again).
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextPiece, LAG_MAX, liveIdFor } from '../live-relay.js';

test('a caller far behind (after a Yemot backlog) is moved up near live, never to deleted pieces', () => {
  const r = { pieces: Array.from({ length: 40 }, (_, i) => ({ no: i + 10 })) }; // 10..49 (24.12: LAG_MAX 30)
  assert.equal(nextPiece(r, 45).no, 46, 'close to live: the next piece in order');
  assert.equal(nextPiece(r, 49 - LAG_MAX).no, 50 - LAG_MAX);
  assert.equal(nextPiece(r, 12).no, 47, 'far behind: two pieces behind the newest');
});

test('a TV channel has one relay id whatever its (token-signed) address is', async () => {
  const { startRelay, _relays } = await import('../live-relay.js');
  const deps = { ffmpegPath: '/bin/false', upload: async () => {}, del: async () => {}, log: { info() {}, warn() {} } };
  const a = startRelay({ url: 'https://x.example/live.m3u8?token=AAA', title: 'ערוץ 12', liveKey: 'tv1' }, deps);
  const b = startRelay({ url: 'https://x.example/live.m3u8?token=BBB', title: 'ערוץ 12', liveKey: 'tv1' }, deps);
  assert.equal(a, b, 'the second join with a new address joins the same relay');
  assert.equal(a.id, liveIdFor('channel:tv1'));
  const c = startRelay({ url: 'https://x.example/live.m3u8?token=BBB', title: 'רדיו', liveKey: 'radio1' }, deps);
  assert.notEqual(c.id, a.id);
  for (const r of [a, c]) { r.stop('test'); clearInterval(r.timer); _relays.delete(r.id); }
});
