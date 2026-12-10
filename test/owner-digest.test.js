// Owner, 10.12: the morning report's summary of the replays and extension 11.
import test from 'node:test';
import assert from 'node:assert/strict';
import { expectedHourIds, replaySummary, newsSummary } from '../owner-digest.js';

const now = Date.parse('2026-12-10T04:10:00Z'); // 06:10 Israel

test('the 24 full hours that should be published (the hour that just ended is not counted yet)', () => {
  const ids = expectedHourIds(now);
  assert.equal(ids.length, 24);
  assert.equal(ids[0], '20261210-04'); // 04:00-05:00 Israel ended 70 min ago; 05:00-06:00 ended 10 min ago - not yet
  assert.equal(ids[23], '20261209-05');
});

test('per channel: published, short, missing, fills and recorder restarts', () => {
  const ids = expectedHourIds(now);
  const done = {};
  for (const id of ids) done['1/' + id] = { minutes: 60 };
  for (const id of ids.slice(1)) done['2/' + id] = { minutes: id.endsWith('-02') ? 51 : 60 };
  const fills = [{ at: new Date(now - 3600e3).toISOString(), key: '2', sec: 80 }, { at: new Date(now - 30 * 3600e3).toISOString(), key: '2', sec: 99 }];
  const s = replaySummary([{ key: '1', title: 'א' }, { key: '2', title: 'ב' }], done, [{ at: new Date(now - 60000).toISOString(), key: '2', ok: false }], { 2: { state: 'recording', restarts: 3 } }, fills, now);
  assert.deepEqual([s[0].published, s[0].short.length, s[0].missing.length], [24, 0, 0]);
  assert.deepEqual([s[1].published, s[1].short, s[1].missing], [23, [{ id: '20261210-02', minutes: 51 }], ['20261210-04']]);
  assert.deepEqual([s[1].publishErrors, s[1].filled, s[1].filledSec, s[1].restarts], [1, 1, 80, 3]);
});

test('extension 11: new files of the day and how fresh the newest is', () => {
  const items = { 1: [{ at: new Date(now - 600000).toISOString() }, { at: new Date(now - 30 * 3600e3).toISOString() }], 2: [] };
  const n = newsSummary({ 1: { title: 'חדשות' }, 2: { title: 'תורה' } }, items, { queue: [1, 2], log: [{ at: new Date(now).toISOString(), failed: true }, { at: new Date(now).toISOString(), done: true }] }, now);
  assert.deepEqual(n.topics[0], { topic: '1', title: 'חדשות', files: 2, newToday: 1, minutesSinceNewest: 10 });
  assert.equal(n.topics[1].minutesSinceNewest, null);
  assert.deepEqual([n.queued, n.failed, n.done], [2, 1, 1]);
});
