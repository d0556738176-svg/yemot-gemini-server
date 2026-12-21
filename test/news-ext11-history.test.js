import test from 'node:test';
import assert from 'node:assert/strict';
import * as N from '../news-ext11.js';

// Owner, 21.12 (request 202): 11/6 "עושים היסטוריה" (Ran Levi): every new
// video, plus a daily backlog of older ones - 3 at noon and 3 in the evening
// (Israel time), always different ones, never today's new ones.
const topic = N.TOPICS['6'];
const NOON = Date.parse('2026-12-21T10:30:00Z'); // 12:30 in Israel (winter, UTC+2)
const EVENING = Date.parse('2026-12-21T17:30:00Z'); // 19:30 in Israel
const BEFORE = Date.parse('2026-12-21T09:00:00Z'); // 11:00 in Israel

test('history topic: folder, menu name and channel', () => {
  assert.equal(topic.dir, '/11/6');
  assert.equal(topic.menuTitle, 'עושים היסטוריה');
  assert.equal(topic.channels[0].key, 'ranlevi');
  assert.equal(topic.channels[0].handle, 'RanLevi');
  assert.deepEqual(topic.backlog, { noon: 3, evening: 3 });
});

test('backlog slots: nothing before noon, noon at 12:00, evening at 19:00 (Israel)', () => {
  const st = { backlog: {} };
  assert.deepEqual(N.backlogSlots(topic, st, BEFORE), []);
  assert.deepEqual(N.backlogSlots(topic, st, NOON), [{ slot: 'noon', need: 3 }]);
  assert.deepEqual(N.backlogSlots(topic, st, EVENING), [{ slot: 'noon', need: 3 }, { slot: 'evening', need: 3 }]);
  const il = N.israelNow(NOON);
  assert.equal(il.day, '2026-12-21');
  assert.equal(il.hour, 12);
});

test('backlog fills with different older videos only (not done, not queued, not today, not shorts)', async () => {
  const st = {
    seen: { a: 'done', b: 'before-fresh2' },
    queue: { c: { topic: '6' } },
    gaveUp: { z: { q: {}, at: 0 } },
    backlog: {},
  };
  const pool = [
    { id: 'a', title: 'already downloaded', published: '2020-01-01T00:00:00Z' },
    { id: 'b', title: 'old catalogue', published: '2019-05-01T00:00:00Z' },
    { id: 'c', title: 'already queued', published: '2019-06-01T00:00:00Z' },
    { id: 'd', title: 'published today', published: '2026-12-21T08:00:00Z' },
    { id: 'e', title: 'a short', published: '2020-03-01T00:00:00Z', short: true },
    { id: 'z', title: 'given up', published: '2020-04-01T00:00:00Z' },
    { id: 'f', title: 'older one', published: '2021-07-01T00:00:00Z' },
    { id: 'g', title: 'another older', published: '2022-08-01T00:00:00Z' },
  ];
  const queued = await N.fillBacklog(st, '6', topic, pool, {}, NOON);
  assert.equal(queued, 3);
  assert.deepEqual(Object.keys(st.queue).sort(), ['b', 'c', 'f', 'g']);
  assert.equal(st.queue.b.backlog, 'noon');
  assert.equal(st.backlog['2026-12-21:noon'], 3);
  // A second noon round queues nothing more (the day's noon quota is full).
  assert.equal(await N.fillBacklog(st, '6', topic, pool, {}, NOON), 0);
  // The evening batch takes the next different ones.
  const more = [
    { id: 'h', title: 'evening one', published: '2018-01-01T00:00:00Z' },
    { id: 'i', title: 'evening two', published: '2018-02-01T00:00:00Z' },
    { id: 'j', title: 'evening three', published: '2018-03-01T00:00:00Z' },
  ];
  assert.equal(await N.fillBacklog(st, '6', topic, [...pool, ...more], {}, EVENING), 3);
  assert.equal(st.queue.h.backlog, 'evening');
  assert.equal(st.backlog['2026-12-21:evening'], 3);
});
