// 10.12 (owner: extension 2, search in all the sites "searches and finds nothing
// in time"): the search stops once enough is found, and when the caller asks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { searchWebMedia } from '../web-media.js';
import { searchProgressText, mergeResults } from '../branch2-web-flow.js';

const cands = Array.from({ length: 30 }, (_, i) => ({ url: 'https://site' + i + '.example/v' + i, title: 't' + i }));
const slowFind = ms => async c => { await new Promise(r => setTimeout(r, ms)); return { id: c.url, title: c.title, site: 'x' }; };

test('stops by itself once enough recordings are found', async () => {
  const t = Date.now();
  const r = await searchWebMedia('q', { candidates: cands, inspect: slowFind(40), enough: 8, enoughAfterMs: 50, budgetMs: 60000 });
  assert.ok(r.items.length >= 8 && r.items.length < 30, String(r.items.length));
  assert.ok(Date.now() - t < 2000);
});

test('stops when the caller asks for what was found so far', async () => {
  let stop = false; setTimeout(() => { stop = true; }, 120);
  const r = await searchWebMedia('q', { candidates: cands, inspect: slowFind(50), enough: 99, shouldStop: () => stop });
  assert.ok(r.items.length > 0 && r.items.length < 30);
});

test('progress counts only site results and says the search is not stopped early (owner 200)', () => {
  assert.match(searchProgressText({}, 'חבורת תריג', true), /יושמעו תוצאות מהאתרים השונים בלבד, בלי יוטיוב/);
  assert.match(searchProgressText({ stage: 'checking', total: 29, done: 10, found: 1, yt: 6 }, 'q', false), /נמצאו עד עכשיו 1 תוצאות מהאתרים/);
});

test('YouTube results are never part of the all-sites search (owner 206)', () => {
  const m = mergeResults({ items: [{ id: 'w1', title: 'מהאתר', site: 'hidabroot.org' }], youtube: [{ url: 'https://www.youtube.com/watch?v=abcdefghijk', title: 'חבורת תרי"ג - פרק 1' }] });
  assert.deepEqual(m.map(x => x.site), ['hidabroot.org']);
  const fb = mergeResults({ items: [], youtube: [{ url: 'https://www.youtube.com/watch?v=abcdefghijk', title: 'חבורת תרי"ג - פרק 1' }] });
  assert.deepEqual(fb, []);
});

import { relevanceOrder, isJunkCandidate } from '../web-media.js';
test('request 206: links that mention the programme are checked first; guide pages are junk', () => {
  const l = relevanceOrder([{ url: 'https://vimeo.com/1', title: 'משהו אחר' }, { url: 'https://www.mako.co.il/x', title: 'ארץ נהדרת עונה 24 פרק 5' }], 'ארץ נהדרת עונה 24 פרק 5');
  assert.equal(l[0].url, 'https://www.mako.co.il/x');
  assert.equal(isJunkCandidate('https://mytvcalendar.com/shows/show-10/season/5'), true);
  assert.equal(isJunkCandidate('https://www.mako.co.il/mako-vod-keshet/eretz_nehederet-s24/VOD-1.htm'), false);
});

import { hlsQuickInfo } from '../web-media.js';
test('request 206: an HLS playlist is read with plain HTTP (length from the segments)', async () => {
  const pages = { 'https://c.x/a/index.m3u8': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=640x360\n550/i.m3u8\n', 'https://c.x/a/550/i.m3u8': '#EXTM3U\n#EXTINF:10.0,\ns1.ts\n#EXTINF:5.5,\ns2.ts\n#EXT-X-ENDLIST\n' };
  const fetchImpl = async u => ({ ok: u in pages, status: 404, text: async () => pages[u] });
  const r = await hlsQuickInfo('https://c.x/a/index.m3u8', { fetchImpl });
  assert.deepEqual(r, { duration: 16, hasVideo: true });
  const livePages = { 'https://c.x/live/index.m3u8': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=640x360\n550/i.m3u8\n', 'https://c.x/live/550/i.m3u8': '#EXTM3U\n#EXTINF:6.0,\ns1.ts\n#EXTINF:6.0,\ns2.ts\n' };
  const liveFetch = async u => ({ ok: u in livePages, status: 404, text: async () => livePages[u] });
  assert.deepEqual(await hlsQuickInfo('https://c.x/live/index.m3u8', { fetchImpl: liveFetch }), { duration: 12, hasVideo: true, live: true });
  assert.equal(await hlsQuickInfo('https://c.x/none.m3u8', { fetchImpl }), null);
});

import { isMakoEpisode } from '../mako-public-media.js';
test('request 206: Mako clip pages (Video-...) are resolved like episodes; season pages are junk', () => {
  assert.equal(isMakoEpisode('https://www.mako.co.il/mako-vod-keshet/eretz_nehederet-s24/shorts/Video-7606602ea2cc1a1027.htm'), true);
  assert.equal(isJunkCandidate('https://www.mako.co.il/mako-vod-keshet/eretz_nehederet-s24/specials'), true);
  assert.equal(isJunkCandidate('https://www.mako.co.il/mako-vod-keshet/eretz_nehederet-s24/shorts/Video-7606602ea2cc1a1027.htm'), false);
});

import { makoEpisodes } from '../web-media.js';
test('request 206: Mako season page gives the episodes with number and date; the asked episode comes first', async () => {
  const page = { channelName: 'עונה 24', menu: [{ vods: [{ title: 'א', pageUrl: '/mako-vod-keshet/eretz_nehederet-s24/VOD-aaa1.htm', extraInfo: 'פרק 9@16.12.26' }, { title: 'ב', pageUrl: '/mako-vod-keshet/eretz_nehederet-s24/VOD-bbb2.htm', extraInfo: 'פרק 5@11.11.26' }] }] };
  const urls = [];
  const fetchImpl = async u => { urls.push(u); return { ok: true, json: async () => ({ root: page }) }; };
  const r = await makoEpisodes('ארץ נהדרת עונה 24 פרק 5', [], { fetchImpl });
  assert.match(urls[0], /eretz_nehederet-s24\?platform=mobileApp$/);
  assert.equal(r[0].url, 'https://www.mako.co.il/mako-vod-keshet/eretz_nehederet-s24/VOD-bbb2.htm');
  assert.equal(r[0].uploadDate, '20261111');
  assert.equal(r.length, 2);
});

test('request 298: the central edition of channel 12 is found through Mako\'s news page', async () => {
  const urls = [];
  const fetchImpl = async u => { urls.push(u); if (/channel2-news\?/.test(u)) return { ok: true, json: async () => ({ root: { menu: [{ title: 'חדשות 12 - המהדורה המרכזית', pageUrl: '/mako-vod-channel2-news/n12-main-edition' }] } }) };
    return { ok: true, json: async () => ({ root: { channelName: 'המהדורה המרכזית', menu: [{ title: 'מהדורה', pageUrl: '/mako-vod-channel2-news/n12-main-edition/VOD-abc1.htm', extraInfo: '@27.12.26' }] } }) }; };
  const r = await makoEpisodes('המהדורה המרכזית ערוץ 12', [], { fetchImpl });
  assert.equal(r[0].url, 'https://www.mako.co.il/mako-vod-channel2-news/n12-main-edition/VOD-abc1.htm');
  assert.equal(r[0].uploadDate, '20261227');
});
