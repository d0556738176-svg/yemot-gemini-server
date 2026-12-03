import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRss, findVideo, readSite, siteItemId } from './news-site-source.js';
const rss = `<rss><channel><item><title>א &amp; ב</title><link>https://s.example/a/b-1</link><pubDate>Sun, 29 Nov 2026 14:00:00 GMT</pubDate></item><item><title>x</title><link>https://s.example/c</link></item></channel></rss>`;
test('rss items need a date', () => { const r = parseRss(rss); assert.equal(r.length, 1); assert.equal(r[0].title, 'א & ב'); });
test('finds the mp4 first, decoded', () => {
  assert.equal(findVideo('x &quot;https://v.example/480p/a.mp4&quot; https://v.example/p.m3u8'), 'https://v.example/480p/a.mp4');
  assert.equal(findVideo('<a href="https://v.example/p.m3u8">'), 'https://v.example/p.m3u8');
  assert.equal(findVideo('nothing'), null);
});
test('a round reads the list, then only pages it has not seen', async () => {
  const fetched = [];
  const deps = { fetch: async u => { fetched.push(u); return u.endsWith('/feed') ? new Response(rss) : new Response('<video src="https://v.example/z.mp4">'); } };
  const st = { seen: {}, queue: {} };
  const ch = { key: 'k', title: 'K', site: { rss: 'https://s.example/feed' } };
  const a = await readSite(ch, st, deps, Date.now());
  assert.equal(a.items.length, 1); assert.equal(a.items[0].url, 'https://v.example/z.mp4');
  st.queue[a.items[0].id] = {};
  const b = await readSite(ch, st, deps, Date.now());
  assert.equal(b.items.length, 0); assert.equal(fetched.length, 3);
  assert.equal(siteItemId('k', 'https://s.example/a/b-1'), 'site:k:a-b-1');
});
test('an unreadable list throws, so YouTube is the fallback', async () => {
  await assert.rejects(readSite({ key: 'k', site: { rss: 'https://s/feed' } }, { seen: {}, queue: {} }, { fetch: async () => new Response('', { status: 403 }) }, 0), /403/);
});

test('2.12: a list page (Kikar /videos): links, date, title, length; same story once', async () => {
  const { parseListPage, pageMeta, titleKey } = await import('./news-site-source.js');
  const links = parseListPage('<a href="/videos/davar-rishon/a-b">x</a><a href="/videos/davar-rishon/a-b">y</a><a href="/videos/shows">z</a>', 'https://www.kikar.co.il/videos', '/videos/[^"/#?]+/[^"/#?]+');
  assert.deepEqual(links, ['https://www.kikar.co.il/videos/davar-rishon/a-b']);
  const m = pageMeta('<meta property="og:title" content="סער מזהיר: &quot;זהירות&quot;">{"uploadDate":"2026-12-02T11:19:52.000Z","duration":"PT1H2M3S"}');
  assert.equal(m.published, '2026-12-02T11:19:52.000Z'); assert.equal(m.title, 'סער מזהיר: "זהירות"'); assert.equal(m.durationSec, 3723);
  assert.equal(titleKey('סער מזהיר: "זהירות" | כיכר'), titleKey('סער מזהיר - זהירות כיכר'));
});

import { bestVideoFromPage } from './news-site-source.js';
test('saved site video takes the biggest picture first, then the HLS list, with the page details', () => {
  const html = '<meta property="og:title" content="כותרת"><meta property="og:image" content="https://x/i.jpg"><meta property="og:description" content="תיאור">"https://cdn.x/v_480p.mp4" "https://cdn.x/v_1080p.mp4" "https://cdn.x/v_720p.mp4" "https://cdn.x/master.m3u8"';
  const b = bestVideoFromPage(html);
  assert.deepEqual(b.urls, ['https://cdn.x/v_1080p.mp4', 'https://cdn.x/v_720p.mp4', 'https://cdn.x/v_480p.mp4', 'https://cdn.x/master.m3u8']);
  assert.equal(b.thumbnail, 'https://x/i.jpg');
  assert.equal(b.description, 'תיאור');
  assert.equal(b.title, 'כותרת');
});
