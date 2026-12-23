import test from 'node:test';
import assert from 'node:assert/strict';

// 23.12 (live log: the same item published twice, minutes apart)
test('23.12: a channel round keeps what the download lanes wrote meanwhile', async () => {
  const { mergeState } = await import('./news-ext11.js');
  const before = { queue: { a: { tries: 0 }, b: { tries: 0 } }, seen: { x: 'done' }, turn: { 1: 5 } };
  const mine = { queue: { a: { tries: 0 }, b: { tries: 0 }, c: { tries: 0 } }, seen: { x: 'done', c0: 'backlog' }, turn: { 1: 5 }, lastRound: 9 };
  const disk = { queue: { b: { tries: 3, wait: 'bot check' } }, seen: { x: 'done', a: 'done' }, turn: { 1: 7 } };
  const m = mergeState(before, mine, disk);
  assert.deepEqual(Object.keys(m.queue).sort(), ['b', 'c'], 'published a stays off the list; new c is added');
  assert.deepEqual(m.queue.b, { tries: 3, wait: 'bot check' }, 'the lane\'s retry count is kept');
  assert.equal(m.seen.a, 'done'); assert.equal(m.seen.c0, 'backlog');
  assert.equal(m.turn[1], 7); assert.equal(m.lastRound, 9);
});
