import test from 'node:test';
import assert from 'node:assert/strict';
import { cardsInHtml, cardToItem, audioRss, matches, channelSearch, resolveChannelPage, refreshChannelItem, sameChannel, dateIn, CHANNELS, _reset } from './channel-catalog.js';
import { searchWebMedia, scanPage, mediaInHtml, sitePageCandidates } from './web-media.js';
import { mergeResults, newestFirst, namedSiteOf } from './branch2-web-flow.js';

const ID = n => String(n).padStart(24, 'a');
test('i24: title, date and length from its video page', () => {
  const html = '<a href="/videos/watch/' + ID(1) + '"><div><span>1:32:08</span><h3>המהדורה המרכזית 28-12-26</h3></div></a><a href="/live">שידור חי</a>';
  assert.deepEqual(cardsInHtml(html, 'https://www.i24news.co.il/videos', CHANNELS.i24.link), [{ url: 'https://www.i24news.co.il/videos/watch/' + ID(1), title: 'המהדורה המרכזית 28-12-26', uploadDate: '20261228', durationSec: 5528 }]);
});
test('16 and 14: cards read from the rendered page', () => {
  const a = cardToItem('https://www.ch16.co.il/vod/' + ID(2), 'המהדורה המרכזית\n28/12/2026');
  assert.equal(a.title, 'המהדורה המרכזית 28.12.26'); assert.equal(a.uploadDate, '20261228');
  const b = cardToItem('https://tv.c14.co.il/live,14251/ch14,935227/2026-12-28/hdw,2276736', '0\nCatch up\nהחדשות עם מגי טביבי\nהחדשות עם מגי טביבי, פרק 20\n28 דצמ 19:50');
  assert.equal(b.title, 'החדשות עם מגי טביבי, פרק 20 28.12.26'); assert.equal(b.uploadDate, '20261228');
  assert.ok(matches('המהדורה המרכזית', b, CHANNELS.ch14)); assert.ok(!matches('הפטריוטים', b, CHANNELS.ch14));
});
test('one channel, two addresses', () => { assert.ok(sameChannel('tv.c14.co.il', 'now14.co.il')); assert.ok(sameChannel('www.i24news.co.il', 'i24news.tv')); assert.ok(!sameChannel('ynet.co.il', 'mako.co.il')); assert.equal(dateIn('פרק 7'), null); });
test('radio 103: the station feed gives the recording itself', () => {
  const x = audioRss('<rss><channel><title>חמש בערב</title><item><title>ריאיון</title><link>https://103fm.maariv.co.il/programs/Media.aspx?Z=1&amp;c=EF</link><pubDate>Mon, 28 Dec 2026 00:00:00 GMT</pubDate><enclosure url="https://103files.streamgates.net/103files/a.mp3" type="audio/mpeg"/></item></channel></rss>');
  assert.equal(x[0].media, 'https://103files.streamgates.net/103files/a.mp3'); assert.equal(x[0].uploadDate, '20261228'); assert.ok(matches('חמש בערב', x[0]));
});
test('the live channel a programme page also loads is never taken for the programme', async () => {
  _reset(); const page = 'https://13tv.co.il/allshows/series/278/season/1/4781748/';
  const web = { hlsQuickInfo: async u => u.includes('live') ? { duration: 60, live: true } : { duration: 4200, hasVideo: true } };
  const sniff = async (u, o) => { assert.ok(o.play.test('נגן, title: x')); const media = [{ url: 'https://x/live.m3u8', headers: {} }, { url: 'https://x/vod.m3u8', headers: { Referer: page } }]; for (const m of media) await o.accept(m); return { media, title: 't' }; };
  const r = await resolveChannelPage(page, { deps: { web, sniff } });
  assert.equal(r.url, 'https://x/vod.m3u8'); assert.equal(r.duration, 4200);
  const it = await refreshChannelItem({ channelPage: page, url: page }, { deps: { web, sniff } }); assert.equal(it.url, 'https://x/vod.m3u8');
  const only = 'https://13tv.co.il/allshows/series/278/season/1/1/';
  assert.equal(await resolveChannelPage(only, { deps: { web, sniff: async () => ({ media: [{ url: 'https://x/live.m3u8' }] }) } }), null);
});
test('Channel 14: a finished hour cut from the channel (no end mark) is accepted by its length', async () => {
  _reset(); const page = 'https://tv.c14.co.il/live,14251/ch14,935227/2026-12-28/x,1';
  const r = await resolveChannelPage(page, { deps: { web: { hlsQuickInfo: async u => u.includes('startTime=1&stopTime=2') ? { duration: 4200, live: true } : { duration: 30, live: true } }, sniff: async () => ({ media: [{ url: 'https://x/livedash/oil/ch14/live.livx' }, { url: 'https://x/livedash/oil/ch14/live.livx?startTime=1&stopTime=2' }] }) } });
  assert.equal(r.url, 'https://x/livehls/oil/ch14/live.livx/playlist.m3u8?startTime=1&stopTime=2'); assert.ok(r.asVod);
  assert.equal(await resolveChannelPage(page.replace(',1', ',9'), { deps: { web: { hlsQuickInfo: async () => ({ duration: 9000, live: true }) }, sniff: async () => ({ media: [{ url: 'https://x/live.m3u8' }] }) } }), null); // a long live window is still the live channel
});
const now = () => Date.now();
const kept = key => ({ ok: now(), fails: 0, ytAt: now(), lists: Object.fromEntries(CHANNELS[key].lists.map(l => [l.url, { at: now(), n: 1 }])), yt: [], items: [] });
test('a named channel is answered from its list, newest first, 0 gives the older ones', async () => {
  const s = kept('ch16'); s.items = Array.from({ length: 20 }, (_, i) => ({ url: 'https://www.ch16.co.il/vod/' + ID(i + 1), title: 'המהדורה המרכזית ' + (i + 1) + '.12.26', uploadDate: '202612' + String(i + 1).padStart(2, '0') }));
  _reset({ ch16: s });
  assert.equal(namedSiteOf('המהדורה המרכזית בערוץ 16'), 'ch16.co.il');
  const r = await searchWebMedia('המהדורה המרכזית בערוץ 16', { onlySite: 'ch16.co.il' });
  const list = newestFirst(mergeResults(r));
  assert.equal(list.length, 20); assert.match(list[0].title, /20\.12\.26/); assert.match(list[8].title, /12\.12\.26/); assert.ok(list.every(x => x.web));
});
test('Kan refuses this server: its official YouTube uploads are offered, the regular YouTube way', async () => {
  const s = kept('kan'); s.yt = Array.from({ length: 12 }, (_, i) => ({ videoId: 'abcdefgh' + String(100 + i), title: i % 2 ? 'קטע קצר' : 'מהדורת כאן חדשות | ' + (i + 1) + '.12.26', uploadDate: '202612' + String(i + 1).padStart(2, '0') }));
  _reset({ kan: s });
  const c = await channelSearch('המהדורה המרכזית', 'kan.org.il'); assert.equal(c.official.length, 6); assert.ok(c.officialFirst);
  const r = await searchWebMedia('המהדורה המרכזית בכאן 11', { onlySite: 'kan.org.il', enough: 5 });
  const list = mergeResults(r); assert.equal(list.length, 6); assert.ok(list.every(x => !x.web && /הערוץ הרשמי/.test(x.siteLabel)));
});
test('words go to a station site whole, a demo song is not a programme, a player in a frame is read', async () => {
  const asked = []; await sitePageCandidates('שיעור בקול ברמה', 'kol-barama.co.il', { fetchImpl: async u => { asked.push(decodeURIComponent(u)); return { ok: false }; } });
  assert.ok(asked.some(u => u.endsWith('?s=שיעור')));
  assert.equal(mediaInHtml('<audio src="https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3">', 'https://www.gly.co.il/'), null);
  const page = { 'https://103fm.maariv.co.il/programs/media.aspx?a=1': '<meta property="og:title" content="ריאיון"><iframe src="https://103embed.maariv.co.il/?a=1"></iframe>', 'https://103embed.maariv.co.il/?a=1': '<audio src="https://f.example/a.mp3"></audio>' };
  const m = await scanPage('https://103fm.maariv.co.il/programs/media.aspx?a=1', { fetchImpl: async u => ({ ok: true, url: u, headers: { get: () => 'text/html' }, text: async () => page[u] || '' }) });
  assert.equal(m.media, 'https://f.example/a.mp3'); assert.equal(m.title, 'ריאיון');
});
test('Kan has no full edition on YouTube: the edition reports are offered and the caller is told', async () => {
  const s = kept('kan'); s.yt = [{ videoId: 'aaaaaaaaaa1', title: 'כתבה', uploadDate: '20261228', edition: true }, { videoId: 'aaaaaaaaaa2', title: 'שורט', uploadDate: '20261229' }];
  _reset({ kan: s });
  const r = await searchWebMedia('המהדורה המרכזית בכאן 11', { onlySite: 'kan.org.il' });
  assert.deepEqual(r.items.map(x => x.id), ['aaaaaaaaaa1']); assert.match(r.note, /מהדורת הטלוויזיה המלאה/);
});
test('an advert with a future date is not the newest programme', () => { assert.equal(dateIn('זמן ריפוי,27.03.99'), null); });
test('stations: a programme page read by its name, articles are checked, a demo song never plays, 103 full programmes', async () => {
  const s = kept('kolbarama'); s.shows = [{ url: 'https://kol-barama.co.il/show/main/', title: 'המהדורה המרכזית יעקב גרודקה' }]; _reset({ kolbarama: s });
  const html = '<a href="https://kol-barama.co.il/item/abc/"><span>המהדורה המרכזית</span><h2>ריאיון חדש 28.12.26</h2></a>';
  const c = await channelSearch('המהדורה המרכזית', 'kol-barama.co.il', { deps: { fetchImpl: async u => { assert.equal(u, 'https://kol-barama.co.il/show/main/'); return { ok: true, text: async () => html }; } } });
  assert.equal(c.ready.length, 0); assert.equal(c.check[0].url, 'https://kol-barama.co.il/item/abc/');
  const web = { hlsQuickInfo: async () => null, scanPage: async () => ({ mediaUrls: ['https://www.soundhelix.com/examples/a.mp3', 'https://f.example/b.mp3'] }), probeMediaStreams: async () => ({ format: { duration: 900 }, streams: [{ codec_type: 'audio' }] }) };
  const r = await resolveChannelPage('https://103fm.maariv.co.il/programs/media.aspx?ZrqvnVq=KIEEMJ&c41t4nzVQ=EF', { deps: { web, mp3: async () => null } });
  assert.equal(r.url, 'https://f.example/b.mp3'); assert.equal(r.duration, 900);
  const k = cardsInHtml('<a href="/programs/media.aspx?ZrqvnVq=KIEEMJ&amp;c41t4nzVQ=EF"><p>חמש בערב</p><p>התוכנית המלאה 29.12.26</p></a>', 'https://103fm.maariv.co.il/', CHANNELS.fm103.link, CHANNELS.fm103);
  assert.equal(k[0].url, 'https://103fm.maariv.co.il/programs/media.aspx?ZrqvnVq=KIEEMJ&c41t4nzVQ=EF'); assert.equal(k[0].uploadDate, dateIn('29.12.26'));
});
test('29.12: "ב-i24" is the channel; channel 14 hours are no length; pages an older reader failed on are tried again', async () => {
  const { namedSiteOf } = await import('./branch2-web-flow.js'), { withoutSiteName } = await import('./web-media.js');
  assert.equal(namedSiteOf('המהדורה המרכזית ב-i24'), 'i24news.tv'); assert.equal(namedSiteOf('המהדורה המרכזית בi24'), 'i24news.tv');
  assert.equal(withoutSiteName('המהדורה המרכזית ב-i24', 'i24news.tv'), 'המהדורה המרכזית');
  const s = kept('ch13'); s.items = [{ url: 'https://13tv.co.il/allshows/series/278/season/1/1/', title: 'המהדורה המרכזית 28.12.26', uploadDate: '20261228', bad: 5, badAt: Date.now() - 7 * 3600e3 }]; s.ok = Date.now();
  _reset({ ch13: s }); const c = await channelSearch('המהדורה המרכזית', '13tv.co.il', { deps: { fetchImpl: async () => { throw new Error('x'); } } });
  assert.equal(c.ready.length, 1);
});
test('29.12: a few opened recordings do not hide the station\'s other ones', async () => {
  const { searchWebMedia } = await import('./web-media.js');
  const channels = async () => ({ ready: [{ url: 'https://f.example/a.mp3', page: 'https://kol-barama.co.il/item/a/', title: 'המהדורה א', site: 'kol-barama.co.il', durationSec: 700, hasAudio: true }], official: [], check: [{ url: 'https://kol-barama.co.il/item/b/', title: 'המהדורה ב', site: 'kol-barama.co.il', source: 'channel' }] });
  const seen = []; const r = await searchWebMedia('המהדורה בקול ברמה', { onlySite: 'kol-barama.co.il', channels, budgetMs: 10000, maxBudgetMs: 10000, inspect: async c => { seen.push(c.url); return { id: 'b', url: 'https://f.example/b.mp3', title: 'המהדורה ב', site: 'kol-barama.co.il', durationSec: 600, hasAudio: true }; } });
  assert.equal(seen.length, 1); assert.equal(r.items.length, 2);
});
test('29.12 Kol Chai: a programme page of open files, measured when asked for', async () => {
  const { filesInHtml } = await import('./channel-catalog.js');
  const page = '<div>הפרק האחרון</div><div>מהדורת הבוקר – י"ט טבת תשפ"ז – 29.12.26</div><div>בצלאל קאהן</div><a class="d" href="/wp-content/uploads/2026/12/a.mp3"><i></i></a><button></button><div>מהדורת הבוקר – 28.12.26</div><div>בצלאל קאהן ודוד חכם</div><a href="/wp-content/uploads/2026/12/b.mp3"></a>';
  const f = filesInHtml(page, 'https://www.emess.co.il/audio/program/421');
  assert.deepEqual(f.map(x => [x.url.slice(-5), x.uploadDate]), [['a.mp3', '20261229'], ['b.mp3', '20261228']]); assert.match(f[0].title, /^מהדורת הבוקר/);
  const s = kept('kolchai'); s.items = []; s.shows = [{ url: 'https://www.emess.co.il/audio/program/421', title: 'מהדורת הבוקר' }]; _reset({ kolchai: s });
  const c = await channelSearch('מהדורת הבוקר', '93fm.co.il', { deps: { fetchImpl: async u => ({ ok: true, text: async () => u.endsWith('/421') ? page : '' }), mp3: async () => null, web: { probeMediaStreams: async () => ({ format: { duration: 3600 }, streams: [] }) } } });
  assert.equal(c.ready.length, 2); assert.equal(c.ready[0].durationSec, 3600); assert.equal(c.ready[0].url, 'https://www.emess.co.il/wp-content/uploads/2026/12/a.mp3');
});
test('29.12: an mp3 is measured from its beginning; a long recording for the phone takes the smallest picture', async () => {
  const { mp3Seconds, mp3Rate } = await import('./channel-catalog.js'), { streamDownloadArgs } = await import('./stream-media-download.js');
  const frame = Buffer.alloc(417); frame.set([0xff, 0xfb, 0x90, 0x00]); const head = Buffer.from([73, 68, 51, 3, 0, 0, 0, 0, 0, 20, ...Array(20).fill(0)]);
  const buf = Buffer.concat([head, ...Array(600).fill(frame)]); assert.equal(mp3Rate(buf), 128000);
  const sec = await mp3Seconds('https://x/a.mp3', { fetchImpl: async () => new Response(buf, { headers: { 'content-length': String(16000 * 3600) } }) }); assert.equal(sec, 3600);
  const v = w => { const a = streamDownloadArgs({ url: 'https://x/a.m3u8', ...w }, '/tmp/d', 'ffmpeg', {}); return a[a.indexOf('--select-video') + 1]; };
  assert.equal(v({ channelPage: 'https://13tv.co.il/a' }), 'for=worst'); assert.equal(v({ durationSec: 300 }), 'for=best');
});
test('29.12: channel 14 pages read in the browser engine keep no hour of broadcast as a length', async () => {
  const { readList } = await import('./channel-catalog.js'); _reset({});
  await readList('ch14', { url: 'https://tv.c14.co.il/catch_up', render: true }, { render: async () => [{ href: 'https://tv.c14.co.il/live,14251/ch14,935227/2026-12-29/hdw,1', text: '19:50\nהחדשות עם מגי טביבי' }] });
  const c = await channelSearch('המהדורה המרכזית', 'now14.co.il', { waitMs: 50, deps: { fetchImpl: async () => { throw new Error('x'); }, render: async () => [], uploads: async () => ({}) } });
  assert.equal([...c.ready, ...c.check].length, 1); assert.ok(![...c.ready, ...c.check][0].durationSec);
});
test('29.12: a photo credit is not a programme name', () => {
  const k = cardsInHtml('<a href="/programs/media.aspx?ZrqvnVq=KIEEMJ&amp;c41t4nzVQ=EF"><p>צילומים: 103fm</p><p>חמש בערב</p><p>התוכנית המלאה 29.12.26</p></a>', 'https://103fm.maariv.co.il/', CHANNELS.fm103.link, CHANNELS.fm103);
  assert.match(k[0].title, /^חמש בערב/);
});
test('29.12: "רדיו 103" is a station, not a request for its live broadcast', async () => {
  const { searchWebMedia } = await import('./web-media.js'); let asked = 0;
  const channels = async () => { asked++; return { ready: Array.from({ length: 9 }, (_, i) => ({ url: 'https://f.example/' + i + '.mp3', page: 'https://103fm.maariv.co.il/p' + i, title: 'חמש בערב, התוכנית המלאה', site: '103fm.maariv.co.il', hasAudio: true })), official: [], check: [] }; };
  const r = await searchWebMedia('חמש בערב ברדיו 103', { onlySite: '103fm.maariv.co.il', channels }); assert.equal(asked, 1); assert.equal(r.items.length, 9);
});
test('298 Mako: every edition by its day, newest first, opened by the public way; another Mako programme is not taken over', async () => {
  const page = { root: { channelName: 'המהדורה המרכזית', a: [{ title: 'יונית לוי', subtitle: 'אירועי היום', extraInfo: '@28.12.26', pageUrl: '/mako-vod-channel2-news/main-newscast-2026/3dd/VOD-e7.htm' }, { title: 'עמית סגל', extraInfo: '@29.12.26', pageUrl: '/mako-vod-channel2-news/main-newscast-2026/3dd/VOD-e8.htm' }, { title: 'קטע', extraInfo: '@29.12.26', pageUrl: '/mako-vod-channel2-news/main-newscast-2026/shorts/Video-1.htm' }] } };
  _reset({}); const deps = { fetchImpl: async u => ({ ok: true, text: async () => JSON.stringify(/main-newscast/.test(u) ? page : { root: {} }) }), web: { hlsQuickInfo: async () => ({ duration: 3900, live: false }) }, mako: async () => ({ mediaUrls: ['https://x.akamaized.net/a.m3u8'], httpHeaders: {} }) };
  const c = await channelSearch('המהדורה המרכזית בערוץ 12', 'mako.co.il', { words: 'המהדורה המרכזית', deps });
  assert.deepEqual([...c.ready, ...c.check].map(x => x.title), ['המהדורה המרכזית 29.12.26', 'המהדורה המרכזית 28.12.26']);
  const r = await resolveChannelPage('https://www.mako.co.il/mako-vod-channel2-news/main-newscast-2026/3dd/VOD-e8.htm', { deps }); assert.equal(r.duration, 3900);
  const other = await channelSearch('ארץ נהדרת במאקו', 'mako.co.il', { words: 'ארץ נהדרת', deps }); assert.equal(other.ready.length + other.check.length, 0);
});
test('30.12 Mako: any programme by its name as heard, newest first, only its own episodes, subscribers-only not offered', async () => {
  const { findProgram, makoProg, makoIndex } = await import('./channel-catalog.js');
  assert.equal(makoProg('/mako-vod-channel2-news/meet_the_press-2026/db35c76808c02a10/VOD-1.htm'), 'mako-vod-channel2-news/meet_the_press');
  assert.equal(makoProg('/mako-vod-keshet/eretz_nehederet-s24/VOD-1.htm'), 'mako-vod-keshet/eretz_nehederet');
  const index = { root: { a: [{ title: 'פגוש את העיתונות', pageUrl: '/mako-vod-channel2-news/meet_the_press' }, { title: 'ארץ נהדרת', pageUrl: '/mako-vod-keshet/eretz_nehederet-s24' }, { title: 'עובדה', pageUrl: '/mako-vod-keshet/uvda-s33' }, { title: 'המהדורה המרכזית כ. סמויות', pageUrl: '/mako-vod-channel2-news/main-newscast-sign' }] } };
  const progs = makoIndex(index); assert.equal(progs.length, 4);
  for (const said of ['פגוש את העיתונות', 'את פגוש את העתוניאות', 'פגוש את העתונות', 'תוכנית פגוש את העיתונאות']) assert.equal(findProgram(said, progs)?.name, 'פגוש את העיתונות', said);
  assert.equal(findProgram('ארץ נהדרת עונה 24 פרק 10', progs)?.name, 'ארץ נהדרת'); assert.equal(findProgram('המהדורה המרכזית', progs), null); assert.equal(findProgram('ראש הממשלה', progs), null);
  const press = { root: { channelName: 'פגוש את העיתונות', x: [['12.12.26', 'a'], ['26.12.26', 'b'], ['19.12.26', 'c']].map(([d, id]) => ({ title: d, extraInfo: '@' + d, pageUrl: '/mako-vod-channel2-news/meet_the_press-2026/db/VOD-' + id + '.htm' })).concat({ title: 'אחר', extraInfo: '@28.12.26', pageUrl: '/mako-vod-keshet/other-s1/VOD-z.htm' }) } };
  const eretz = { root: { channelName: 'ארץ נהדרת', x: [{ title: 'מה באמת קרה?', extraInfo: 'פרק 10@23.12.26', pageUrl: '/mako-vod-keshet/eretz_nehederet-s24/VOD-e10.htm' }, { title: 'פתיחה', extraInfo: 'פרק 9@16.12.26', pageUrl: '/mako-vod-keshet/eretz_nehederet-s24/VOD-e9.htm' }] } };
  _reset({}); const calls = [];
  const deps = { fetchImpl: async u => { calls.push(u); const j = /vod-index/.test(u) ? index : /meet_the_press/.test(u) ? press : /eretz/.test(u) ? eretz : { root: {} }; return { ok: true, text: async () => JSON.stringify(j) }; }, web: { hlsQuickInfo: async () => ({ duration: 5205, live: false }) }, mako: async u => /VOD-c/.test(u) ? { mediaUrls: [], reason: 'access_denied' } : { mediaUrls: ['https://x.akamaized.net/a.m3u8'], httpHeaders: {} } };
  const c = await channelSearch('את פגוש את העתוניאות במאקו', 'mako.co.il', { words: 'את פגוש את העתוניאות', deps });
  assert.deepEqual(c.ready.map(x => x.title), ['פגוש את העיתונות 26.12.26', 'פגוש את העיתונות 12.12.26']); assert.equal(c.ready[0].durationSec, 5205);
  const e = await channelSearch('ארץ נהדרת עונה 24 פרק 9', 'mako.co.il', { words: 'ארץ נהדרת עונה 24 פרק 9', deps });
  assert.deepEqual(e.ready.map(x => x.title), ['ארץ נהדרת פרק 9, פתיחה, 16.12.26']);
});

test('Kan: a radio programme named by the caller comes whole from the feed Kan publishes, newest first', async () => {
  const C = await import('./channel-catalog.js'); C._reset({});
  const feed = 'https://www.omnycontent.com/d/playlist/o/p1/l1/podcast.rss', P = (Id, Name, Network, x = {}) => ({ Id, Name, Network, Description: 'אריה גולן ראשון - רביעי, 6:00-8:00', DefaultPlaylist: { Visibility: 'Public', NumberOfClips: 5, RssFeedUrl: feed, ModifiedAtUtc: '2026-12-30T05:00:00Z', ...x } });
  const api = { Programs: [P('p1', 'הבוקר הזה This Morning', 'כאן ב'), P('p2', 'Новости חדשות', 'REKA'), P('p3', 'ישן', 'כאן ב', { NumberOfClips: 0 }), P('p4', 'גם כן תרבות', 'כאן תרבות')] };
  assert.deepEqual(C.omnyPrograms(api).map(p => p.name).sort(), ['גם כן תרבות', 'הבוקר הזה']);
  const it = (d, day) => `<item><title>${d}.12.2026 - הבוקר הזה</title><link>https://omny.fm/shows/this-morning/${d}</link><pubDate>${day}, ${d} Dec 2026 06:12:00 +0000</pubDate><itunes:duration>5849</itunes:duration><enclosure url="https://traffic.omny.fm/d/clips/${d}/audio.mp3" type="audio/mpeg"/></item>`;
  const fetchImpl = async u => new Response(String(u).startsWith('https://omny.fm/api') ? JSON.stringify(api) : u === feed ? '<rss><channel><title>x</title>' + it(29, 'Tue') + it(30, 'Wed') + '</channel></rss>' : '', { status: /omny/.test(u) ? 200 : 404 });
  const r = await C.channelSearch('הבוקר הזה בכאן רשת ב', 'kan.org.il', { words: 'הבוקר הזה בכאן רשת ב', deps: { fetchImpl, uploads: async () => [] } });
  assert.deepEqual(r.ready.map(x => x.title), ['30.12.2026 - הבוקר הזה', '29.12.2026 - הבוקר הזה']);
  assert.equal(r.ready[0].durationSec, 5849); assert.equal(r.ready[0].hasVideo, false); assert.match(r.ready[0].url, /30\/audio\.mp3$/); assert.equal(r.officialFirst, false);
});

test('Kan: a programme is found by its short name and by who presents it', async () => {
  const { findProgram } = await import('./channel-catalog.js'), ps = [{ id: 1, name: 'קלמן-ליברמן - קלמן ליבסקינד ואסף ליברמן' }, { id: 2, name: 'בחצי היום - אסתי פרז בן-עמי' }, { id: 3, name: 'הבוקר - בני טיטלבוים' }, { id: 4, name: 'הבוקר הזה' }], f = w => findProgram(w, ps, { loose: true })?.id;
  assert.deepEqual(['קלמן ליברמן', 'אסתי פרז', 'בחצי היום', 'הבוקר הזה', 'משהו אחר לגמרי'].map(f), [1, 2, 2, 4, undefined]);
});
