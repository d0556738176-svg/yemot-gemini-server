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
export const siteItemId = (key, link) => 'site:' + key + ':' + new URL(link).pathname.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90);
// One round of a channel's site. Returns {ok, items:[{id,title,published,url,channel}]}; throws if the list cannot be read.
export async function readSite(ch, st, deps, now, { maxPages = 12, limit = 25 } = {}) {
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36';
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
    items.push({ id, title: p.title, published: p.published, url, channel: ch.title });
  }
  return { ok: true, posts: posts.length, items };
}
