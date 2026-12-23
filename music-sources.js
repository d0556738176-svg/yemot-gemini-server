// Owner, 29.11: extension 11/3 "music updates" - every new song from
//  (1) the public Google Drive folder of new singles ("סינגלים וקליפים"):
//      its own mp3 files, downloaded straight from Drive (no YouTube at all);
//  (2) hamenagen.net "שירים חדשים" (its public RSS list): each post's
//      YouTube video, taken through the usual YouTube way (yt-route.js).
// A song that came from the Drive folder is not taken a second time from
// hamenagen (same singer and song in the post title).
import { parseRss } from './news-site-source.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36';
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
// Numeric entities too (hamenagen titles carry &#124; and &#8211;).
export const decodeTitle = s => String(s || '').replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const unent = s => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();

// Drive's "Last modified" column: "12:30 PM" (today), "Nov 26" (this year)
// or "Nov 26, 2025". Returns an ISO time (noon UTC for a day).
export function driveDate(text, now = Date.now()) {
  const t = String(text || '').trim();
  if (/^\d{1,2}:\d{2}/.test(t)) return new Date(now).toISOString();
  const m = /^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,\s*(\d{4}))?$/.exec(t);
  if (!m || MONTHS[m[1].toLowerCase()] == null) return null;
  const year = m[3] ? Number(m[3]) : new Date(now).getUTCFullYear();
  let d = Date.UTC(year, MONTHS[m[1].toLowerCase()], Number(m[2]), 12);
  if (!m[3] && d > now + 36 * 3600e3) d = Date.UTC(year - 1, MONTHS[m[1].toLowerCase()], Number(m[2]), 12);
  return new Date(d).toISOString();
}

// The folder's public listing page -> [{ id, name, title, ext, published }],
// newest first; an mp3 wins over a clip (mp4) of the same song.
export function parseDriveFolder(html, now = Date.now()) {
  const out = new Map();
  const re = /id="entry-([A-Za-z0-9_-]{20,})"[\s\S]*?class="flip-entry-title">([^<]+)<[\s\S]*?class="flip-entry-last-modified"><div>([^<]*)</g;
  for (const m of String(html || '').matchAll(re)) {
    const name = unent(m[2]);
    const ext = (/\.([A-Za-z0-9]{2,4})$/.exec(name) || [])[1]?.toLowerCase();
    if (!['mp3', 'm4a', 'wav', 'mp4'].includes(ext)) continue; // folders and other files
    const title = name.replace(/\.[A-Za-z0-9]{2,4}$/, '').trim();
    const have = out.get(title);
    if (have && have.ext !== 'mp4') continue;
    if (have && ext === 'mp4') continue;
    out.set(title, { id: m[1], name, title, ext, published: driveDate(m[3], now) });
  }
  return [...out.values()].filter(x => x.published).sort((a, b) => Date.parse(b.published) - Date.parse(a.published) || a.title.localeCompare(b.title));
}
export const driveFileUrl = id => 'https://drive.usercontent.google.com/download?id=' + encodeURIComponent(id) + '&export=download&confirm=t';

// The YouTube video of a hamenagen post (embed, watch link or its picture).
export function youtubeIdIn(html) {
  const s = String(html || '').replace(/\\\//g, '/');
  const m = /(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?v=|shorts\/|v\/)|youtu\.be\/|ytimg\.com\/vi(?:_webp)?\/)([A-Za-z0-9_-]{11})/.exec(s)
    || /["'\/]([A-Za-z0-9_-]{11})-maxresdefault/.exec(s)
    || /data-(?:video-?id|yt-?id|youtube-?id)=["']([A-Za-z0-9_-]{11})["']/i.exec(s);
  return m ? m[1] : null;
}

const norm = s => String(s || '').toLowerCase().replace(/[֑-ׇ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// "Singer & Other - Song" (a Drive file) is in a post title?
export function sameSong(driveTitle, postTitle) {
  const [artist, ...rest] = String(driveTitle || '').split(' - ');
  const song = norm(rest.join(' - ')), who = norm(artist).split(' ')[0] || '';
  const p = norm(postTitle);
  return song.length >= 2 && who.length >= 2 && p.includes(song) && p.includes(who);
}

// One round of the Drive folder: {posts, items:[{id,title,published,url,channel}]}
export async function readDrive(ch, st, deps, now) {
  const r = await deps.fetch('https://drive.google.com/embeddedfolderview?id=' + encodeURIComponent(ch.folder), { headers: { 'user-agent': UA, 'accept-language': 'en-US' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error('drive folder HTTP ' + r.status);
  const files = parseDriveFolder(await r.text(), now);
  if (!files.length) throw new Error('drive folder: no files read');
  st.driveTitles = files.slice(0, 400).map(f => f.title);
  return { posts: files.length, items: files.map(f => ({ id: 'gd:' + f.id, title: f.title, published: f.published, url: driveFileUrl(f.id), channel: ch.title })) };
}

// One round of hamenagen's new songs: the YouTube video of each new post.
export async function readHamenagen(ch, st, deps, now, { maxPages = 10 } = {}) {
  const r = await deps.fetch(ch.rss, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('hamenagen list HTTP ' + r.status);
  const posts = parseRss(await r.text()).map(p => ({ ...p, title: decodeTitle(p.title) })).sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
  const items = []; let pages = 0;
  st.hmPosts ||= {};
  for (const p of posts) {
    const key = 'hm:' + p.link;
    if (st.hmPosts[key]) { if (st.hmPosts[key] !== 'none' && st.hmPosts[key] !== 'drive') items.push({ id: st.hmPosts[key], title: p.title, published: p.published, channel: ch.title }); continue; }
    if ((st.driveTitles || []).some(t => sameSong(t, p.title))) { st.hmPosts[key] = 'drive'; continue; }
    if (pages++ >= maxPages) break;
    let page;
    try { page = await deps.fetch(p.link, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) }); } catch { continue; }
    if (!page.ok) continue;
    const vid = youtubeIdIn(await page.text());
    st.hmPosts[key] = vid || 'none';
    if (vid) items.push({ id: vid, title: p.title, published: p.published, channel: ch.title });
  }
  // keep the memory small
  const keys = Object.keys(st.hmPosts); if (keys.length > 600) for (const k of keys.slice(0, keys.length - 600)) delete st.hmPosts[k];
  return { posts: posts.length, items };
}

// Owner, 22.12 (request 219): the whole archive of his site (all the shows
// and podcasts there), not only the latest items of the RSS feed. Read from
// the site's own public list (WordPress REST API, 100 per page), cached a few
// hours so every round does not read thousands of posts again. Each item has
// the episode's page; the MP3 itself is taken from that page only when the
// episode is actually chosen for download (2 files every 3 hours).
const AR_UA = UA;
const RANLEVI_ARCHIVE_TTL = 6 * 3600e3;
let ranLeviArchiveCache = { key: '', at: 0, items: [] };
export function _resetRanLeviArchiveCache() { ranLeviArchiveCache = { key: '', at: 0, items: [] }; }
export function parseRanLeviArchive(json) {
  if (!Array.isArray(json)) return [];
  const out = [];
  for (const p of json) {
    if (!p || !p.id || !p.link || !p.title) continue;
    const title = decodeTitle(String(p.title.rendered || p.title || ''));
    const ms = Date.parse(p.date || '');
    if (!title || !ms) continue;
    const published = new Date(ms).toISOString();
    const decodedLink = String(p.link).replace(/\\\//g, '/');
    out.push({ id: 'rlwp:' + p.id, title, published, page: decodedLink, channel: 'רן לוי' });
  }
  return out;
}
// The audio file of an episode page (the site's own player: <audio src=...mp3>).
export function extractEpisodeAudio(html) {
  const h = String(html || '');
  const m = /<audio[^>]+src=["']([^"']+\.(?:mp3|m4a)[^"']*)["']/i.exec(h)
    || /https?:\/\/[^"'\s<>]+\.(?:mp3|m4a)(?:\?[^"'\s<>]*)?/i.exec(h);
  return m ? (m[1] || m[0]).replace(/&amp;/g, '&') : null;
}
export async function readRanLeviArchive(ch, deps, now = Date.now()) {
  const api = ch.archiveApi;
  if (!api) return [];
  if (ranLeviArchiveCache.key === api && now - ranLeviArchiveCache.at < RANLEVI_ARCHIVE_TTL) return ranLeviArchiveCache.items;
  const fields = 'id,date,title,link';
  const one = async page => {
    const r = await deps.fetch(api + '?per_page=100&page=' + page + '&_fields=' + fields, { headers: { 'user-agent': AR_UA, accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error('archive HTTP ' + r.status);
    const body = await r.text();
    const data = JSON.parse(body);
    if (!Array.isArray(data)) throw new Error('archive: not a list');
    return { data, pages: Number(r.headers?.get?.('x-wp-totalpages') || 0) || 0 };
  };
  const first = await one(1);
  const totalPages = Math.max(1, Math.min(200, first.pages || 1));
  const all = [...first.data];
  let complete = true;
  const pages = Array.from({ length: totalPages - 1 }, (_, i) => i + 2);
  for (let i = 0; i < pages.length; i += 6) {
    const chunk = pages.slice(i, i + 6);
    const got = await Promise.all(chunk.map(p => one(p).then(x => x.data).catch(() => { complete = false; return []; })));
    for (const g of got) all.push(...g);
  }
  const items = parseRanLeviArchive(all);
  if (items.length) ranLeviArchiveCache = { key: api, at: complete ? now : now - RANLEVI_ARCHIVE_TTL + 10 * 60000, items };
  return items;
}
export async function readRanLevi(ch, st, deps, now, { maxPages = 10 } = {}) {
  const r = await deps.fetch(ch.rss, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('ranlevi rss HTTP ' + r.status);
  const xml = await r.text();
  const items = [];
  const itemBlocks = xml.split('<item>');
  for (let i = 1; i < itemBlocks.length; i++) {
    const block = itemBlocks[i];
    const titleMatch = block.match(/<title>(.*?)<\/title>/s);
    const title = titleMatch ? decodeTitle(titleMatch[1].replace(/<!\[CDATA\[(.*?)\]\]>/g, '$1')) : '';
    const encMatch = block.match(/url="([^"]+\.mp3[^"]*)"/);
    const audioUrl = encMatch ? encMatch[1] : '';
    const pubMatch = block.match(/<pubDate>(.*?)<\/pubDate>/);
    const published = pubMatch ? new Date(pubMatch[1]).toISOString() : null;
    if (!audioUrl || !published) continue;
    // id based on audio filename or url
    const id = 'rl:' + audioUrl.split('/').pop().replace(/\.[^.]+$/, '');
    items.push({ id, title: title || ch.title, published, url: audioUrl, channel: ch.title });
  }
  let archive = [];
  if (ch.archiveApi) { try { archive = await readRanLeviArchive(ch, deps, now); } catch { archive = []; } }
  // Owner, 23.12 (request 226): the site's archive holds ALL its shows (finance, Tanakh, software...); this topic is history only.
  if (ch.archiveTitleRe) archive = archive.filter(x => new RegExp(ch.archiveTitleRe).test(x.title));
  return { posts: items.length, items, archive };
}
