import test from 'node:test';
import assert from 'node:assert/strict';
import { siteName, lengthText, youtubeIdOf, mergeResults, resultsPageText, WEB_PAGE_SIZE } from './branch2-web-flow.js';
import { webIdFor, registerWebItem, webItem, webFacts, isWebId } from './web-items.js';
import { searchWebMedia } from './web-media.js';
import { argsFor } from './youtube-direct.js';
import { downloadMetadata } from './youtube-cover-art.js';
import { fetchVideoFacts } from './youtube-video-facts.js';
import { historyPath } from './branch2-search-history.js';

test('web ids are 11 characters and pass the YouTube id check', () => {
  const id = webIdFor('https://www.hidabroot.org/video/12345');
  assert.match(id, /^w[A-Za-z0-9]{10}$/);
  assert.match(id, /^[A-Za-z0-9_-]{11}$/);
  assert.equal(id, webIdFor('https://www.hidabroot.org/video/12345'));
});

test('a registered web item gives its link, facts and metadata', async () => {
  const id = registerWebItem({ url: 'https://soundcloud.com/a/b', title: 'שיר', site: 'soundcloud.com', uploader: 'זמר', durationSec: 200, uploadDate: '20250102', hasAudio: true, hasVideo: false, thumbnail: 'https://x/y.jpg' });
  assert.ok(isWebId(id));
  const w = await webItem(id);
  assert.equal(w.url, 'https://soundcloud.com/a/b');
  const f = await fetchVideoFacts(id, {});
  assert.equal(f.title, 'שיר'); assert.equal(f.durationSeconds, 200); assert.equal(f.publishedAt, '2025-01-02T00:00:00Z');
  const m = downloadMetadata(id, f);
  assert.equal(m.website, 'https://soundcloud.com/a/b');
  assert.equal(m.publisher, 'סאונדקלאוד');
  assert.equal(webFacts(null), null);
});

test('the downloader is given the site link instead of a YouTube id', () => {
  const a = argsFor('wABCDEFGHIJ', '/tmp/x.m4a', { target: 'https://site/x', impersonate: true });
  assert.equal(a.at(-1), 'https://site/x');
  assert.ok(a.includes('--impersonate'));
  const y = argsFor('dQw4w9WgXcQ', '/tmp/x.m4a', {});
  assert.equal(y.at(-1), 'dQw4w9WgXcQ');
  assert.ok(!y.includes('--impersonate'));
});

test('site names, lengths and YouTube links', () => {
  assert.equal(siteName('www.hidabroot.org'), 'הידברות');
  assert.equal(siteName('media.soundcloud.com'), 'סאונדקלאוד');
  assert.equal(siteName('example.co.il'), 'example');
  assert.equal(lengthText(3700), 'אורך שעה ו 2 דקות');
  assert.equal(lengthText(125), 'אורך 2 דקות');
  assert.equal(lengthText(0), '');
  assert.equal(youtubeIdOf('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1'), 'dQw4w9WgXcQ');
  assert.equal(youtubeIdOf('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
});

test('results: site results only when sites gave results; YouTube is a fallback only (owner 192/200)', () => {
  const r = mergeResults({ items: [{ id: 'wAAAAAAAAAA', title: 'שיעור', site: 'hidabroot.org', durationSec: 600, hasVideo: false }],
    youtube: [{ url: 'https://youtu.be/dQw4w9WgXcQ', title: 'סרטון - YouTube' }, { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'שוב' }] });
  assert.equal(r.length, 1);
  assert.equal(r[0].title, 'שיעור');
  const t = resultsPageText(r, 0, 20);
  assert.match(t, /^1, שיעור, מאתר הידברות, אורך 10 דקות, שמע בלבד\.$/);
  // Owner 206: never YouTube, not even as a fallback.
  const fallback = mergeResults({ items: [], youtube: [{ url: 'https://youtu.be/dQw4w9WgXcQ', title: 'סרטון - YouTube' }] });
  assert.equal(fallback.length, 0);
});

test('results: sites only when sites gave results, YouTube fallback when no other sites (owner 192/194/200)', () => {
  // Both sites and YouTube present: only the sites are read.
  const both = mergeResults({
    items: [
      { id: 'w1', title: 'שיעור הידברות', site: 'hidabroot.org', durationSec: 300 },
      { id: 'w2', title: 'כתבה מאקו', site: 'mako.co.il', durationSec: 120 }
    ],
    youtube: [{ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'קליפ ביוטיוב' }]
  });
  assert.equal(both.length, 2);
  assert.equal(both[0].site, 'hidabroot.org');
  assert.equal(both[1].site, 'mako.co.il');

  // No sites found, only YouTube
  const ytOnly = mergeResults({
    items: [],
    youtube: [{ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'קליפ ביוטיוב' }]
  });
  assert.equal(ytOnly.length, 0);
});

test('request 203: a page holds 9 results; pressing 0 brings the next 9 with their real numbers', () => {
  assert.equal(WEB_PAGE_SIZE, 9);
  const items = Array.from({ length: 12 }, (_, i) => ({ id: 'w' + i, title: 'תוצאה ' + (i + 1), site: i % 2 ? 'mako.co.il' : 'hidabroot.org', hasVideo: true }));
  const first = resultsPageText(items, 0, WEB_PAGE_SIZE);
  assert.match(first, /^1, תוצאה 1,/);
  assert.match(first, /9, תוצאה 9,/);
  assert.doesNotMatch(first, /10, תוצאה 10,/);
  const second = resultsPageText(items, WEB_PAGE_SIZE, WEB_PAGE_SIZE);
  assert.match(second, /^10, תוצאה 10,/);
  assert.match(second, /12, תוצאה 12, מאתר מאקו\.$/);
});

test('the whole-web search keeps only links that really hold media', async () => {
  const progress = [];
  const r = await searchWebMedia('x', {
    candidates: [{ url: 'https://a.com/1' }, { url: 'https://youtu.be/dQw4w9WgXcQ' }, { url: 'https://b.com/2' }],
    inspect: async c => c.url.includes('a.com') ? { id: 'wBBBBBBBBBB', title: 'a' } : null,
    onProgress: p => progress.push(p),
  });
  assert.equal(r.items.length, 1);
  assert.equal(r.youtube.length, 1);
  assert.equal(r.checked, 3);
  assert.ok(progress.length >= 1);
});

test('the web searches have their own history list', () => {
  assert.equal(historyPath('0501234567'), 'ivr2:/2/youtubejobs/history/0501234567.json');
  assert.equal(historyPath('0501234567', 'web'), 'ivr2:/2/youtubejobs/history/web-0501234567.json');
});

test('a page the downloader does not know is read for the media it plays', async () => {
  const { mediaInHtml } = await import('./web-media.js');
  const a = mediaInHtml('<html><head><meta property="og:title" content="שיעור בגמרא"><meta property="og:image" content="/p.jpg"></head><body><audio src="/files/a.mp3?x=1"></audio></body></html>', 'https://kol.example/s/1');
  assert.equal(a.media, 'https://kol.example/files/a.mp3?x=1');
  assert.equal(a.title, 'שיעור בגמרא');
  assert.equal(a.image, 'https://kol.example/p.jpg');
  const b = mediaInHtml('<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ"></iframe>', 'https://x.example/');
  assert.equal(b.youtube, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(mediaInHtml('<img src="a.jpg">', 'https://x.example/'), null);
});

test('links that turn out to be YouTube go to the YouTube list', async () => {
  const r = await searchWebMedia('x', { candidates: [{ url: 'https://blog.example/p' }], inspect: async () => ({ youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 't' }) });
  assert.equal(r.items.length, 0);
  assert.equal(r.youtube.length, 1);
});

test('live: a new caller starts two pieces behind, then follows in order', async () => {
  const { nextPiece } = await import('./live-relay.js');
  const r = { pieces: [] };
  assert.equal(nextPiece(r, null), null);
  r.pieces = [{ no: 0 }, { no: 1 }];
  assert.equal(nextPiece(r, null), null);
  r.pieces.push({ no: 2 }, { no: 3 });
  assert.equal(nextPiece(r, null).no, 1);
  assert.equal(nextPiece(r, 1).no, 2);
  assert.equal(nextPiece(r, 3), null);
});

test('live results are read first and marked as live', () => {
  const r = mergeResults({ items: [{ id: 'wAAAAAAAAAA', title: 'שיעור', site: 'a.com', durationSec: 60, hasVideo: false }, { id: 'wCCCCCCCCCC', title: 'כותל', site: 'youtube.com', live: true, hasVideo: false }], youtube: [] });
  assert.equal(r[0].live, true);
  assert.match(resultsPageText(r, 0, 5), /^1, כותל, מאתר יוטיוב, שידור חי עכשיו\./);
});

test('10.12 a named site with nothing open to hear is said before the other results', async () => {
  const { namedSiteOf, namedSiteNote } = await import('./branch2-web-flow.js');
  assert.equal(namedSiteOf('חבורת תריג הידברות'), 'hidabroot.org');
  assert.equal(namedSiteOf('חבורת תריג בהידברות'), 'hidabroot.org');
  assert.equal(namedSiteOf('שיר חנוכה'), null);
  assert.match(namedSiteNote([{ site: 'youtube.com' }], 'חבורת תריג הידברות'), /^באתר הידברות לא נמצא קובץ פתוח לשמיעה/);
  assert.equal(namedSiteNote([{ site: 'www.hidabroot.org' }], 'חבורת תריג הידברות'), '');
});

test('result titles: HTML codes are decoded, never read aloud as "quot" or "39"', () => {
  const r = mergeResults({ items: [{ id: 'a', title: 'חבורת תרי&quot;ג &#39;תריגניק&#39; &amp; עוד', site: 'x.org' }], youtube: [{ url: 'https://www.youtube.com/watch?v=abcdefghijk', title: 'מופע &quot;בין הזמנים&quot; - YouTube' }] });
  assert.equal(r.length, 1);
  assert.equal(r[0].title, "חבורת תרי\"ג 'תריגניק' & עוד");
});

test('request 214: subscribers-only is reported even when another link timed out', async () => {
  const { noResultsText } = await import('./branch2-web-flow.js');
  const t = noResultsText({ unavailable: [{ reason: 'timeout' }, { reason: 'subscribers', site: 'kids.hidabroot.org' }] }, 'חבורת תריג מופע בין הזמנים');
  assert.match(t, /למנויים בתשלום/);
  assert.doesNotMatch(t, /לא הסתיימה בזמן/);
});

test('Hidabroot kids films: free ones are opened as usual, a locked one is reported as for subscribers', async () => {
  const { namedSiteNote } = await import('./branch2-web-flow.js');
  assert.match(namedSiteNote([], 'חבורת תריג הידברות', [{ site: 'kids.hidabroot.org', reason: 'subscribers' }]), /למנויים בתשלום/);
  const r = await searchWebMedia('חבורת תריג', { candidates: [{ url: 'https://kids.hidabroot.org/movies/item/27798', title: 'x' }, { url: 'https://kids.hidabroot.org/movie/27439', title: 'free' }],
    inspect: async c => c.url.endsWith('27439') ? { id: 'F', title: 'קאקאפו' } : null });
  assert.deepEqual(r.items.map(x => x.id), ['F']);
  assert.equal(r.unavailable.length, 1);
  assert.equal(r.unavailable[0].reason, 'subscribers');
});

test("a site's own live channel is not the answer to a search that did not ask for live", async () => {
  const r = await searchWebMedia('הרב זמיר כהן', { live: false, candidates: [{ url: 'https://www.hidabroot.org/article/1', title: 'a' }, { url: 'https://example.org/b', title: 'b' }],
    inspect: async c => c.url.includes('hidabroot') ? { id: 'L', live: true, title: 'ערוץ' } : { id: 'R', live: false, title: 'שיעור' } });
  assert.deepEqual(r.items.map(x => x.id), ['R']);
});

test('a list page (a rabbi on Hidabroot) is not opened: its matching lecture pages are checked first', async () => {
  const html = `<div><a href="https://www.hidabroot.org/video/227705"><h3>הרה"ג זמיר כהן בשיעורו השבועי: "האור שבפנים מול הסערה שבחוץ"</h3></a>
    <a href="/video/111"><h3>שיעור במנהיגות מספר משלי</h3></a><a href="vod/lecturer/56998">מרן</a></div>`;
  const opened = [];
  const r = await searchWebMedia('האור שבפנים מול הסערה שבחוץ זמיר כהן', { expand: true,
    candidates: [{ url: 'https://example.org/x', title: 'x' }, { url: 'https://www.hidabroot.org/vod/lecturer/10', title: 'הרב זמיר כהן' }],
    expandFetch: async () => ({ ok: true, url: 'https://www.hidabroot.org/vod/lecturer/10', text: async () => html }),
    inspect: async c => { opened.push(c.url); return c.url.endsWith('227705') ? { id: 'L1', title: 'האור שבפנים' } : null; } });
  assert.equal(opened[0], 'https://www.hidabroot.org/video/227705');
  assert.ok(!opened.includes('https://www.hidabroot.org/vod/lecturer/10'));
  assert.ok(!opened.includes('https://www.hidabroot.org/video/111'));
  assert.deepEqual(r.items.map(x => x.id), ['L1']);
});

test('a page that plays a short clip before the lecture: the longest recording is the item', async () => {
  const { viaBrowser } = await import('./web-media.js');
  const it = await viaBrowser({ url: 'https://www.hidabroot.org/video/227705', title: 'האור שבפנים' }, { streamlinkOn: false, browserOn: true,
    sniff: async () => ({ title: 'שיעור', media: [{ url: 'https://x.stream/preroll.m3u8', headers: {} }, { url: 'https://go2.shidur.net/2017/lesson.mp4', headers: {} }] }),
    probeStreams: async u => ({ streams: [{ codec_type: 'audio' }, { codec_type: 'video' }], format: { duration: u.includes('preroll') ? 38 : 2830 } }),
    isLive: async () => false });
  assert.equal(it.durationSec, 2830);
  assert.match(it.url, /lesson\.mp4/);
});

test('the same lecture as a big mp4 and as a playlist: the playlist is taken', async () => {
  const { viaBrowser } = await import('./web-media.js');
  const it = await viaBrowser({ url: 'https://www.hidabroot.org/video/1', title: 'x' }, { streamlinkOn: false, browserOn: true,
    sniff: async () => ({ title: 'שיעור', media: [{ url: 'https://go2.shidur.net/a.mp4', headers: {} }, { url: 'https://hidabroot.wizzo.stream/s/master.m3u8', headers: {} }] }),
    probeStreams: async () => ({ streams: [{ codec_type: 'audio' }, { codec_type: 'video' }], format: { duration: 2830 } }), isLive: async () => false });
  assert.match(it.url, /master\.m3u8/);
});

test('23.12: a podcast episode is an item at once (no slow check); unrelated Telegram posts are dropped', async () => {
  const { inspectLink } = await import('./web-media.js');
  const it = await inspectLink({ url: 'https://traffic.example.com/ep465.mp3', page: 'https://podcasts.apple.com/x', title: 'נפוליאון - עושים היסטוריה', source: 'podcast', siteLabel: 'הפודקאסט עושים היסטוריה', durationSec: 3600 }, { followRedirect: async u => u });
  assert.equal(it.url, 'https://traffic.example.com/ep465.mp3'); assert.equal(it.hasVideo, false); assert.equal(it.durationSec, 3600); assert.ok(it.id);
  const r = await searchWebMedia('שיר אמונה בטלגרם', { onlySite: 't.me', candidates: [{ url: 'https://t.me/a/1', title: 'a' }, { url: 'https://t.me/b/2', title: 'b' }],
    inspect: async c => c.url.includes('/a/') ? { id: 'A', title: 'موزیک قلبم', site: 't.me' } : { id: 'B', title: 'אמונה - שיר חדש', site: 't.me' } });
  assert.deepEqual(r.items.map(x => x.id), ['B']);
});
