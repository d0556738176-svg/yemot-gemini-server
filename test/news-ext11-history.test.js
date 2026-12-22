import test from 'node:test';
import assert from 'node:assert/strict';
import * as N from '../news-ext11.js';

// Owner, 21.12 (request 202): 11/6 "עושים היסטוריה" (Ran Levi): every new
// video, plus a daily backlog of older ones - 3 at noon and 3 in the evening
// (Israel time), always different ones, never today's new ones.
const topic = N.TOPICS['6'];
const NIGHT = Date.parse('2026-12-21T02:00:00Z'); // 04:00 in Israel
const MORNING = Date.parse('2026-12-21T08:00:00Z'); // 10:00 in Israel
const NOON = Date.parse('2026-12-21T14:00:00Z'); // 16:00 in Israel
const EVENING = Date.parse('2026-12-21T20:00:00Z'); // 22:00 in Israel
const BEFORE = Date.parse('2026-12-21T00:30:00Z'); // 02:30 in Israel

test('history topic: folder, menu name and channel', () => {
  assert.equal(topic.dir, '/11/6');
  assert.equal(topic.menuTitle, 'עושים היסטוריה');
  assert.equal(topic.channels[0].key, 'ranlevi');
  assert.equal(topic.channels[0].handle, 'RanLevi');
  assert.deepEqual(topic.backlog, { morning: 2, noon: 2, evening: 2, night: 2 });
});

test('backlog slots: nothing before night, and each slot opens on time', () => {
  const st = { backlog: {} };
  assert.deepEqual(N.backlogSlots(topic, st, BEFORE), []);
  assert.deepEqual(N.backlogSlots(topic, st, NIGHT), [{ slot: 'night', need: 2 }]);
  assert.deepEqual(N.backlogSlots(topic, st, MORNING), [{ slot: 'night', need: 2 }, { slot: 'morning', need: 2 }]);
  assert.deepEqual(N.backlogSlots(topic, st, NOON), [{ slot: 'night', need: 2 }, { slot: 'morning', need: 2 }, { slot: 'noon', need: 2 }]);
  const il = N.israelNow(NOON);
  assert.equal(il.day, '2026-12-21');
  assert.equal(il.hour, 16);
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
  const queued = await N.fillBacklog(st, '6', topic, pool, {}, NIGHT);
  assert.equal(queued, 2);
  assert.deepEqual(Object.keys(st.queue).sort(), ['b', 'c', 'f']);
  assert.equal(st.queue.b.backlog, 'night');
  assert.equal(st.backlog['2026-12-21:night'], 2);
  // A second round for the same slot queues nothing more.
  assert.equal(await N.fillBacklog(st, '6', topic, pool, {}, NIGHT), 0);
  // The next batch takes the next different ones.
  const more = [
    { id: 'h', title: 'morning one', published: '2018-01-01T00:00:00Z' },
    { id: 'i', title: 'morning two', published: '2018-02-01T00:00:00Z' },
  ];
  assert.equal(await N.fillBacklog(st, '6', topic, [...pool, ...more], {}, MORNING), 2);
  assert.equal(st.queue.h.backlog, 'morning');
  assert.equal(st.backlog['2026-12-21:morning'], 2);
});
