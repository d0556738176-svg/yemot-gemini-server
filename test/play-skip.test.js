import test from 'node:test';
import assert from 'node:assert/strict';
import { skipTarget, snapTarget, skipAnswer, stepFor, _reset } from '../play-skip.js';

test('4 / 6: once 1 file, twice in a row 10, three times 20, four times 30', () => {
  _reset();
  assert.deepEqual([1, 2, 3, 4, 5].map(stepFor), [1, 10, 20, 30, 40]);
  const t0 = 1000;
  assert.equal(skipTarget({ callId: 'c', dir: '/11/1/1', file: '500', key: '4', now: t0 }).target, 499);
  // The second press comes from the file the first press moved to (499).
  assert.equal(skipTarget({ callId: 'c', dir: '/11/1/1', file: '499', key: '4', now: t0 + 1200 }).target, 490);
  assert.equal(skipTarget({ callId: 'c', dir: '/11/1/1', file: '490', key: '4', now: t0 + 2400 }).target, 480);
  assert.equal(skipTarget({ callId: 'c', dir: '/11/1/1', file: '480', key: '4', now: t0 + 3600 }).target, 470);
  // A pause ends the row: one file again, counted from where he is now.
  assert.equal(skipTarget({ callId: 'c', dir: '/11/1/1', file: '470', key: '4', now: t0 + 20000 }).target, 469);
  // 6 the other way; a different key starts a new row.
  assert.equal(skipTarget({ callId: 'c', dir: '/11/1/1', file: '469', key: '6', now: t0 + 20500 }).target, 470);
  assert.equal(skipTarget({ callId: 'c', dir: '/11/1/1', file: '470', key: '6', now: t0 + 21500 }).target, 479);
  // Another call has its own count.
  assert.equal(skipTarget({ callId: 'd', dir: '/11/1/1', file: '470', key: '6', now: t0 + 21600 }).target, 471);
});

test('a missing number takes the nearest file that way; past the end, the last one there', () => {
  const nums = [0, 1, 2, 5, 9, 12];
  assert.equal(snapTarget(4, '4', nums, 9), 2);
  assert.equal(snapTarget(-8, '4', nums, 9), 0);
  assert.equal(snapTarget(-8, '4', nums, 0), null);
  assert.equal(snapTarget(10, '6', nums, 5), 12);
  assert.equal(snapTarget(30, '6', nums, 5), 12);
  assert.equal(snapTarget(30, '6', nums, 12), null);
});

test('the folder list failing still moves one file', async () => {
  _reset();
  const a = await skipAnswer({ callId: 'q', dir: '/7', file: '010', key: '6', listNumbers: async () => { throw new Error('down'); }, log: {} });
  assert.equal(a.play, 'go_to_folder_and_play=/7,011,0');
});
