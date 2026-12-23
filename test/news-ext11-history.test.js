import test from 'node:test';
import assert from 'node:assert/strict';
import * as N from '../news-ext11.js';

// Owner, 21.12 (request 202): 11/6 "עושים היסטוריה" (Ran Levi): every new
// video, plus a backlog of older ones. Owner, 22.12 (request 219): the backlog
// from his site's own podcast feed (direct MP3 addresses), always different
// ones, never today's new ones. Owner, 22.12 (request 221): split in two -
// 11/6/1 the new episodes without a limit, 11/6/2 the old ones, 1 file every
// 3 hours (Israel time).
const topic = N.TOPICS['6'];
const oldTopic = N.TOPICS['H6'];
const NIGHT = Date.parse('2026-12-21T02:00:00Z'); // 04:00 in Israel (03 window)
const MORNING = Date.parse('2026-12-21T08:00:00Z'); // 10:00 in Israel (09 window)
const NOON = Date.parse('2026-12-21T14:00:00Z'); // 16:00 in Israel (15 window)
const EVENING = Date.parse('2026-12-21T20:00:00Z'); // 22:00 in Israel (21 window)
const BEFORE = Date.parse('2026-12-21T00:30:00Z'); // 02:30 in Israel (00 window)

test('history topics: split into new (11/6/1, no limit) and old (11/6/2, backlog)', () => {
  assert.equal(topic.dir, '/11/6/1');
  assert.equal(topic.title, 'עושים היסטוריה חדשים');
  assert.equal(topic.menuTitle, 'עושים היסטוריה');
  assert.equal(topic.channels[0].key, 'ranlevi');
  assert.equal(topic.channels[0].handle, 'RanLevi');
  assert.equal(topic.backlogTarget, 'H6');
  assert.equal(oldTopic.dir, '/11/6/2');
  assert.equal(oldTopic.title, 'עושים היסטוריה ישנים');
  assert.equal(oldTopic.parent, '6');
  assert.deepEqual(oldTopic.backlog, { every3h: 1 });
  assert.deepEqual(oldTopic.channels, []);
  assert.equal(N.topicOff('6'), false);
  assert.equal(N.topicOff('H6'), false);
  assert.deepEqual(N.childTopics('6'), ['6', 'H6']);
  assert.ok(N.menuTopics().includes('6') && !N.menuTopics().includes('H6'));
  assert.deepEqual(N.topicOfDir('/11/6/1'), { t: '6', a: 0 });
  assert.deepEqual(N.topicOfDir('/11/6/2'), { t: 'H6', a: 0 });
  const menu = N.nativeMenuLayout().find(x => x.dir === '/11/6');
  assert.ok(menu, 'the 11/6 folder is the split menu');
  assert.match(menu.text, /חדשים/);
  assert.match(menu.text, /ישנים/);
});

test('backlog slots: 1 in every 3-hour window, only the current window', () => {
  const st = { backlog: {} };
  assert.deepEqual(N.backlogSlots(oldTopic, st, BEFORE), [{ slot: 'h00', need: 1 }]);
  assert.deepEqual(N.backlogSlots(oldTopic, st, NIGHT), [{ slot: 'h03', need: 1 }]);
  assert.deepEqual(N.backlogSlots(oldTopic, st, MORNING), [{ slot: 'h09', need: 1 }]);
  assert.deepEqual(N.backlogSlots(oldTopic, st, NOON), [{ slot: 'h15', need: 1 }]);
  assert.deepEqual(N.backlogSlots(oldTopic, st, EVENING), [{ slot: 'h21', need: 1 }]);
  // A window already filled today asks for nothing more.
  st.backlog['2026-12-21:h15'] = 1;
  assert.deepEqual(N.backlogSlots(oldTopic, st, NOON), []);
  assert.deepEqual(N.backlogSlots(topic, st, NOON), []); // the new folder has no backlog of its own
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
  const queued = await N.fillBacklog(st, 'H6', oldTopic, pool, {}, NIGHT);
  assert.equal(queued, 1);
  assert.equal(st.queue.f.topic, 'H6');
  // A site episode keeps its direct MP3 address (downloaded as a file, not via YouTube).
  assert.equal(st.queue.f.src, 'url');
  assert.equal(st.queue.f.url, 'https://www.ranlevi.com/wp-content/uploads/f.mp3');
  assert.equal(st.backlog['2026-12-21:h03'], 1);
  // A second round for the same slot queues nothing more.
  assert.equal(await N.fillBacklog(st, 'H6', oldTopic, pool, {}, NIGHT), 0);
  // The next batch takes the next different one.
  const more = [
    { id: 'h', title: 'morning one', published: '2018-01-01T00:00:00Z' },
    { id: 'i', title: 'morning two', published: '2018-02-01T00:00:00Z' },
  ];
  assert.equal(await N.fillBacklog(st, 'H6', oldTopic, [...pool, ...more], {}, MORNING), 1);
  assert.equal(st.queue.b.backlog, 'h09');
  assert.equal(st.backlog['2026-12-21:h09'], 1);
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
  assert.equal(await N.fillBacklog(st, 'H6', oldTopic, pool, deps, NIGHT), 1);
  assert.deepEqual(Object.keys(st.queue).sort(), ['rl:ep11']);
  assert.equal(st.queue['rl:ep11'].src, 'url');
  assert.equal(st.queue['rl:ep11'].url, 'https://cdn.test/ep11.mp3');
  assert.equal(st.queue['rl:ep11'].backlog, 'h03');
  assert.deepEqual(fetched, ['https://site.test/ep11']);
  // Already downloaded via the RSS id: the archive copy is skipped.
  const st2 = { seen: { 'rl:ep11': 'done' }, queue: {}, gaveUp: {}, backlog: {} };
  const pool2 = [
    { id: 'rlwp:11', title: 'אחר', published: '2019-01-01T00:00:00Z', page: 'https://site.test/ep11' },
    { id: 'rlwp:12', title: 'עוד אחר', published: '2018-01-01T00:00:00Z', page: 'https://site.test/ep12' },
    { id: 'rlwp:13', title: 'שלישי', published: '2017-01-01T00:00:00Z', page: 'https://site.test/ep13' },
  ];
  assert.equal(await N.fillBacklog(st2, 'H6', oldTopic, pool2, deps, NIGHT), 1);
  assert.deepEqual(Object.keys(st2.queue).sort(), ['rl:ep12']);
});

test('site archive: readRanLevi returns the RSS items and the whole site list', async () => {
  M._resetRanLeviArchiveCache();
  const rss = `<rss><channel><item><title>חדש</title><pubDate>Mon, 21 Dec 2026 06:00:00 GMT</pubDate><enclosure url="https://cdn.test/new.mp3"/></item></channel></rss>`;
  const list = [{ id: 1, date: '2020-01-01T00:00:00', title: { rendered: 'ישן [עושים היסטוריה]' }, link: 'https://osimhistoria.com/podcast/old/' }, { id: 2, date: '2020-01-02T00:00:00', title: { rendered: 'כסף [עושים חשבון]' }, link: 'https://osimhistoria.com/podcast/money/' }];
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
  assert.equal(got.archive[0].title, 'ישן [עושים היסטוריה]'); // other shows of the site are left out (request 226)
  assert.equal(got.archive[0].url, undefined);
  assert.equal(calls, 2);
});

test('split (request 221): existing files move to 11/6/1, site backlog files to 11/6/2, once', async () => {
  const files = new Map(), json = new Map();
  const io = { files, json, publicUrl: 'https://ext2.example', indexRetryWaits: [0],
    readJson: async x => (json.has(x) ? structuredClone(json.get(x)) : null),
    writeJson: async (x, d) => { json.set(x, structuredClone(d)); },
    move: async (a, b) => { if (!files.has(a)) throw new Error('missing ' + a); files.set(b, files.get(a)); files.delete(a); } };
  await io.writeJson(topic.index, { next: 3, items: {
    new1: { dir: '/11/6', file: '000', title: 'new one' },
    'rl:old1': { dir: '/11/6', file: '001', title: 'old one' },
    new2: { dir: '/11/6', file: '002', title: 'new two' } } });
  await io.writeJson(oldTopic.index, { next: 0, items: {} });
  for (const f of ['000', '001', '002']) files.set('ivr2:/11/6/' + f + '.wav', 'x');
  const st = { queue: { 'rl:queued': { topic: '6', backlog: 'h00' }, plain1: { topic: '6' } } };
  assert.equal(await N.splitHistory(io, st), 3);
  assert.ok(files.has('ivr2:/11/6/1/000.wav') && files.has('ivr2:/11/6/1/002.wav'));
  assert.ok(files.has('ivr2:/11/6/2/000.wav'));
  const idx6 = await io.readJson(topic.index), idxH = await io.readJson(oldTopic.index);
  assert.equal(idx6.items.new1.dir, '/11/6/1');
  assert.equal(idx6.items.new2.file, '002');
  assert.equal(idx6.items['rl:old1'], undefined);
  assert.equal(idxH.items['rl:old1'].dir, '/11/6/2');
  assert.equal(idxH.items['rl:old1'].file, '000');
  assert.equal(st.queue['rl:queued'].topic, 'H6');
  assert.equal(st.queue.plain1.topic, '6');
  assert.equal(await N.splitHistory(io, st), 0); // once only
});

test('Ran Levi backlog reads only the site: no YouTube channel listing is asked', async () => {
  const st = { seen: {}, queue: {}, gaveUp: {}, backlog: {} };
  let yt = 0;
  const pool = [
    { id: 'rl:site1', title: 'פרק מהאתר', published: '2020-01-01T00:00:00Z', url: 'https://cdn.test/site1.mp3' },
  ];
  const deps = { listChannelVideos: async () => { yt++; return [{ id: 'yt1', title: 'מערוץ היוטיוב', published: '2019-01-01T00:00:00Z' }]; } };
  assert.equal(await N.fillBacklog(st, 'H6', oldTopic, pool, deps, NIGHT), 1);
  assert.equal(yt, 0);
  assert.equal(st.queue['rl:site1'].src, 'url');
  assert.equal(st.queue.yt1, undefined);
});

test('site-only fix (request 222): YouTube files set aside out of 11/6/1, site feed files moved from 11/6/2 to 11/6/1', async () => {
  const files = new Map(), json = new Map();
  const io = { files, json, publicUrl: 'https://ext2.example', indexRetryWaits: [0],
    readJson: async x => (json.has(x) ? structuredClone(json.get(x)) : null),
    writeJson: async (x, d) => { json.set(x, structuredClone(d)); },
    move: async (a, b) => { if (!files.has(a)) throw new Error('missing ' + a); files.set(b, files.get(a)); files.delete(a); } };
  await io.writeJson(topic.index, { next: 2, items: {
    ytA: { dir: '/11/6/1', file: '000', title: 'YouTube one' },
    ytB: { dir: '/11/6/1', file: '001', title: 'YouTube two' } } });
  await io.writeJson(oldTopic.index, { next: 2, items: {
    'rl:a': { dir: '/11/6/2', file: '000', title: 'site a', src: 'url', url: 'https://cdn.test/a.mp3' },
    'rl:b': { dir: '/11/6/2', file: '001', title: 'site b', src: 'url', url: 'https://cdn.test/b.mp3' } } });
  for (const f of ['000', '001']) { files.set('ivr2:/11/6/1/' + f + '.wav', 'yt'); files.set('ivr2:/11/6/2/' + f + '.wav', 'site'); }
  assert.equal(await N.fixHistorySources(io), 4);
  assert.equal(files.get('ivr2:/11/6_yt-old/000.wav'), 'yt');
  assert.equal(files.get('ivr2:/11/6_yt-old/001.wav'), 'yt');
  assert.equal(files.get('ivr2:/11/6/1/000.wav'), 'site');
  assert.equal(files.get('ivr2:/11/6/1/001.wav'), 'site');
  assert.equal(files.has('ivr2:/11/6/2/000.wav'), false);
  assert.equal(files.has('ivr2:/11/6/2/001.wav'), false);
  const idx6 = await io.readJson(topic.index), idxH = await io.readJson(oldTopic.index);
  assert.deepEqual(Object.keys(idx6.items).sort(), ['rl:a', 'rl:b']);
  assert.equal(idx6.items['rl:a'].dir, '/11/6/1');
  assert.equal(idx6.items['rl:a'].file, '000');
  assert.equal(idx6.items['rl:b'].file, '001');
  assert.deepEqual(Object.keys(idxH.items), []);
  assert.equal(idxH.next, 0);
  assert.equal(await N.fixHistorySources(io), 0);
});
