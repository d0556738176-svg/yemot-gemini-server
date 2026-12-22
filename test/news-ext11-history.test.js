import test from 'node:test';
import assert from 'node:assert/strict';
import * as N from '../news-ext11.js';

// Owner, 21.12 (request 202): 11/6 "עושים היסטוריה" (Ran Levi): every new
// video, plus a backlog of older ones. Owner, 22.12 (request 219): 2 files
// every 3 hours (Israel time), from his site's own podcast feed (direct MP3
// addresses), always different ones, never today's new ones.
const topic = N.TOPICS['6'];
const NIGHT = Date.parse('2026-12-21T02:00:00Z'); // 04:00 in Israel (03 window)
const MORNING = Date.parse('2026-12-21T08:00:00Z'); // 10:00 in Israel (09 window)
const NOON = Date.parse('2026-12-21T14:00:00Z'); // 16:00 in Israel (15 window)
const EVENING = Date.parse('2026-12-21T20:00:00Z'); // 22:00 in Israel (21 window)
const BEFORE = Date.parse('2026-12-21T00:30:00Z'); // 02:30 in Israel (00 window)

test('history topic: folder, menu name and channel', () => {
  assert.equal(topic.dir, '/11/6');
  assert.equal(topic.menuTitle, 'עושים היסטוריה');
  assert.equal(topic.channels[0].key, 'ranlevi');
  assert.equal(topic.channels[0].handle, 'RanLevi');
  assert.deepEqual(topic.backlog, { every3h: 2 });
});

test('backlog slots: 2 in every 3-hour window, only the current window', () => {
  const st = { backlog: {} };
  assert.deepEqual(N.backlogSlots(topic, st, BEFORE), [{ slot: 'h00', need: 2 }]);
  assert.deepEqual(N.backlogSlots(topic, st, NIGHT), [{ slot: 'h03', need: 2 }]);
  assert.deepEqual(N.backlogSlots(topic, st, MORNING), [{ slot: 'h09', need: 2 }]);
  assert.deepEqual(N.backlogSlots(topic, st, NOON), [{ slot: 'h15', need: 2 }]);
  assert.deepEqual(N.backlogSlots(topic, st, EVENING), [{ slot: 'h21', need: 2 }]);
  // A window already filled today asks for nothing more.
  st.backlog['2026-12-21:h15'] = 2;
  assert.deepEqual(N.backlogSlots(topic, st, NOON), []);
  st.backlog['2026-12-21:h15'] = 1;
  assert.deepEqual(N.backlogSlots(topic, st, NOON), [{ slot: 'h15', need: 1 }]);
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
    { id: 'f', title: 'older one', published: '2021-07-01T00:00:00Z', url: 'https://www.ranlevi.com/wp-content/uploads/f.mp3' },
    { id: 'g', title: 'another older', published: '2022-08-01T00:00:00Z' },
  ];
  const queued = await N.fillBacklog(st, '6', topic, pool, {}, NIGHT);
  assert.equal(queued, 2);
  assert.deepEqual(Object.keys(st.queue).sort(), ['b', 'c', 'f']);
  assert.equal(st.queue.b.backlog, 'h03');
  // A site episode keeps its direct MP3 address (downloaded as a file, not via YouTube).
  assert.equal(st.queue.f.src, 'url');
  assert.equal(st.queue.f.url, 'https://www.ranlevi.com/wp-content/uploads/f.mp3');
  assert.equal(st.backlog['2026-12-21:h03'], 2);
  // A second round for the same slot queues nothing more.
  assert.equal(await N.fillBacklog(st, '6', topic, pool, {}, NIGHT), 0);
  // The next batch takes the next different ones.
  const more = [
    { id: 'h', title: 'morning one', published: '2018-01-01T00:00:00Z' },
    { id: 'i', title: 'morning two', published: '2018-02-01T00:00:00Z' },
  ];
  assert.equal(await N.fillBacklog(st, '6', topic, [...pool, ...more], {}, MORNING), 2);
  assert.equal(st.queue.h.backlog, 'h09');
  assert.equal(st.backlog['2026-12-21:h09'], 2);
});

import * as M from '../music-sources.js';

test('site archive: WordPress episode list parsed; episode page MP3 found', () => {
  const items = M.parseRanLeviArchive([
    { id: 11, date: '2026-12-14T06:00:02', title: { rendered: 'פרק &amp; כותרת' }, link: 'https://osimhistoria.com/podcast/a/' },
    { id: 12, date: 'bad', title: { rendered: 'x' }, link: 'https://osimhistoria.com/podcast/b/' },
  ]);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'פרק & כותרת');
  assert.equal(items[0].page, 'https://osimhistoria.com/podcast/a/');
  assert.match(M.extractEpisodeAudio('<audio class="x" src="https://api.spreaker.com/download/episode/1/a.mp3"></audio>'), /a\.mp3$/);
  assert.equal(M.extractEpisodeAudio('<html>no audio</html>'), null);
});

test('site archive: backlog reads the chosen episode page, takes its MP3, never the same episode twice', async () => {
  M._resetRanLeviArchiveCache();
  const st = { seen: { 'rl:done1': 'done' }, queue: {}, gaveUp: {}, backlog: {} };
  const pool = [
    { id: 'rl:done1', title: 'כבר הורד', published: '2020-01-01T00:00:00Z', url: 'https://cdn.test/done1.mp3' },
    { id: 'rlwp:10', title: 'כבר הורד', published: '2020-01-01T00:00:00Z', page: 'https://site.test/ep10' },
    { id: 'rlwp:11', title: 'פרק חדש מהאתר', published: '2019-01-01T00:00:00Z', page: 'https://site.test/ep11' },
    { id: 'rlwp:12', title: 'עוד פרק מהאתר', published: '2018-01-01T00:00:00Z', page: 'https://site.test/ep12' },
    { id: 'rlwp:13', title: 'שלישי', published: '2017-01-01T00:00:00Z', page: 'https://site.test/ep13' },
  ];
  const fetched = [];
  const deps = { fetch: async u => { fetched.push(String(u)); const n = String(u).split('ep')[1]; return { ok: true, text: async () => `<audio src="https://cdn.test/ep${n}.mp3"></audio>` }; } };
  assert.equal(await N.fillBacklog(st, '6', topic, pool, deps, NIGHT), 2);
  assert.deepEqual(Object.keys(st.queue).sort(), ['rl:ep11', 'rl:ep12']);
  assert.equal(st.queue['rl:ep11'].src, 'url');
  assert.equal(st.queue['rl:ep11'].url, 'https://cdn.test/ep11.mp3');
  assert.equal(st.queue['rl:ep11'].backlog, 'h03');
  assert.deepEqual(fetched, ['https://site.test/ep11', 'https://site.test/ep12']);
  // Already downloaded via the RSS id: the archive copy is skipped.
  const st2 = { seen: { 'rl:ep11': 'done' }, queue: {}, gaveUp: {}, backlog: {} };
  const pool2 = [
    { id: 'rlwp:11', title: 'אחר', published: '2019-01-01T00:00:00Z', page: 'https://site.test/ep11' },
    { id: 'rlwp:12', title: 'עוד אחר', published: '2018-01-01T00:00:00Z', page: 'https://site.test/ep12' },
    { id: 'rlwp:13', title: 'שלישי', published: '2017-01-01T00:00:00Z', page: 'https://site.test/ep13' },
  ];
  assert.equal(await N.fillBacklog(st2, '6', topic, pool2, deps, NIGHT), 2);
  assert.deepEqual(Object.keys(st2.queue).sort(), ['rl:ep12', 'rl:ep13']);
});

test('site archive: readRanLevi returns the RSS items and the whole site list', async () => {
  M._resetRanLeviArchiveCache();
  const rss = `<rss><channel><item><title>חדש</title><pubDate>Mon, 21 Dec 2026 06:00:00 GMT</pubDate><enclosure url="https://cdn.test/new.mp3"/></item></channel></rss>`;
  const list = [{ id: 1, date: '2020-01-01T00:00:00', title: { rendered: 'ישן' }, link: 'https://osimhistoria.com/podcast/old/' }];
  let calls = 0;
  const fetch = async u => {
    calls++;
    if (String(u).includes('wp-json')) return { ok: true, headers: { get: () => '1' }, text: async () => JSON.stringify(list) };
    return { ok: true, text: async () => rss };
  };
  const got = await M.readRanLevi(topic.channels[0], {}, { fetch }, Date.now());
  assert.equal(got.items.length, 1);
  assert.equal(got.items[0].url, 'https://cdn.test/new.mp3');
  assert.equal(got.archive.length, 1);
  assert.equal(got.archive[0].title, 'ישן');
  assert.equal(got.archive[0].url, undefined);
  assert.equal(calls, 2);
});
