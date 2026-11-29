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
