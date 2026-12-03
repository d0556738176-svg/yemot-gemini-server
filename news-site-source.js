// Owner, 29.11: news channels whose own official site has the videos are read
// from the site (public RSS list -> each article page -> its public video file),
// so YouTube blocking the server does not stop them. Public pages only.
const decode = s => String(s || '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\\u002F/gi, '/').replace(/\\\//g, '/');
const unCdata = s => String(s || '').replace(/^<!\[CDATA\[|\]\]>$/g, '').trim();
export function parseRss(xml) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const pick = tag => unCdata((new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>').exec(m[1]) || [])[1]);
    const link = pick('link'), pub = pick('pubDate');
    if (/^https:\/\//.test(link)) out.push({ link, title: pick('title').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'"), published: pub ? new Date(pub).toISOString() : null });
  }
  return out.filter(x => x.published && !Number.isNaN(Date.parse(x.published)));
}
// The article's own video: a plain mp4 first, else an HLS playlist. Only https.
export function findVideo(html) {
  const text = decode(html);
  const urls = [...new Set([...text.matchAll(/https:\/\/[^"'\s<>\\)]+?\.(?:mp4|m3u8)(?:\?[^"'\s<>\\)]*)?/gi)].map(m => m[0]))];
  const mp4 = urls.filter(u => /\.mp4(\?|$)/i.test(u));
  // The best-looking one: a 480p/720p rendition is plenty for a phone.
  return mp4.find(u => /480|720/.test(u)) || mp4[0] || urls[0] || null;
}
// Owner, 3.12: the video SAVED from a site file (key 8 in extension 11) in the
// best picture the article gives: every mp4 by its size (1080 > 720 > 480 ...),
// then the HLS list (the downloader takes its best), plus the page's details.
export function bestVideoFromPage(html) {
  const text = decode(html);
  const urls = [...new Set([...text.matchAll(/https:\/\/[^"'\s<>\\)]+?\.(?:mp4|m3u8)(?:\?[^"'\s<>\\)]*)?/gi)].map(m => m[0]))];
  const res = u => Math.max(0, ...[...u.matchAll(/(\d{3,4})p?(?=[^\d]|$)/g)].map(m => Number(m[1])).filter(n => [240, 360, 480, 540, 576, 720, 1080, 1440, 2160].includes(n)));
  const mp4 = urls.filter(u => /\.mp4(\?|$)/i.test(u)).sort((a, b) => res(b) - res(a));
  const hls = urls.filter(u => /\.m3u8(\?|$)/i.test(u));
  const og = p => ((String(html || '').match(new RegExp('<meta[^>]+property="og:' + p + '"[^>]+content="([^"]+)"')) || [])[1] || '').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
  return { urls: [...mp4, ...hls], description: og('description'), thumbnail: og('image'), ...pageMeta(html) };
}
export const siteItemId = (key, link) => 'site:' + key + ':' + new URL(link).pathname.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90);
// One round of a channel's site. Returns {ok, items:[{id,title,published,url,channel}]}; throws if the list cannot be read.
// 2.12 (owner): a site whose videos are listed on a page (Kikar HaShabbat's
// /videos), not in RSS: the page's video links, newest first as listed; each
// video page gives its date (uploadDate) and title.
export function parseListPage(html, base, linkRe) {
  const re = new RegExp('href="(' + linkRe + ')"', 'g');
  return [...new Set([...String(html || '').matchAll(re)].map(m => m[1]))].map(l => new URL(l, base).href);
}
export function pageMeta(html) {
  const t = decode(html);
  const up = (t.match(/"uploadDate"\s*:\s*"([^"]+)"/) || t.match(/"datePublished"\s*:\s*"([^"]+)"/) || [])[1];
  const title = (String(html || '').match(/<meta property="og:title" content="([^"]+)"/) || [])[1] || '';
  const dur = (t.match(/"duration"\s*:\s*"PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?"/) || []);
  const sec = dur.length ? (+dur[1] || 0) * 3600 + (+dur[2] || 0) * 60 + (+dur[3] || 0) : null;
  return { published: up && !Number.isNaN(Date.parse(up)) ? new Date(up).toISOString() : null, title: title.replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&'), durationSec: sec };
}
export async function readSite(ch, st, deps, now, { maxPages = 12, limit = 25 } = {}) {
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36';
  if (ch.site.list) return readListSite(ch, st, deps, { maxPages, UA });
  const r = await deps.fetch(ch.site.rss, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('site list HTTP ' + r.status);
  const posts = parseRss(await r.text()).sort((a, b) => Date.parse(b.published) - Date.parse(a.published)).slice(0, limit);
  const items = []; let pages = 0;
  for (const p of posts) {
    const id = siteItemId(ch.key, p.link);
    if (st.seen[id] || st.queue[id]) continue;
    if (pages++ >= maxPages) break;
    let page;
    try { page = await deps.fetch(p.link, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) }); } catch { continue; }
    if (!page.ok) continue;
    const url = findVideo(await page.text());
    if (!url) { st.seen[id] = 'no-video'; continue; }
    items.push({ id, title: p.title, published: p.published, url, channel: ch.title, page: p.link });
  }
  return { ok: true, posts: posts.length, items };
}

async function readListSite(ch, st, deps, { maxPages, UA }) {
  const r = await deps.fetch(ch.site.list, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('site list HTTP ' + r.status);
  const links = parseListPage(await r.text(), ch.site.list, ch.site.linkRe);
  if (!links.length) throw new Error('site list has no videos');
  const items = []; let pages = 0;
  for (const link of links) {
    const id = siteItemId(ch.key, link);
    if (st.seen[id] || st.queue[id]) continue;
    if (pages++ >= maxPages) break;
    let page;
    try { page = await deps.fetch(link, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) }); } catch { continue; }
    if (!page.ok) continue;
    const html = await page.text();
    const url = findVideo(html), meta = pageMeta(html);
    if (!url) { st.seen[id] = 'no-video'; continue; }
    if (!meta.published) continue;
    items.push({ id, title: meta.title || ch.title, published: meta.published, url, channel: ch.title, durationSec: meta.durationSec, page: link });
  }
  items.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
  return { ok: true, posts: links.length, items };
}
// Same story on the site and on YouTube: the YouTube copy is skipped.
export const titleKey = t => String(t || '').replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 28);
