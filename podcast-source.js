// Owner, 1.12: Channel 12 (N12) no longer uploads to YouTube, and its site
// (mako/N12) blocks automatic readers. N12's own official podcasts are
// published as open podcast feeds (the way every podcast app reads them),
// so their new episodes are taken from there. The feed address is asked
// from Apple's public podcast directory each round, so a moved feed is
// followed by itself.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36';
const unCdata = s => String(s || '').replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '').trim();
const unEntity = s => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

export function durationSecOf(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s);
  const p = s.split(':').map(Number);
  if (p.some(Number.isNaN)) return null;
  return p.reduce((a, b) => a * 60 + b, 0);
}

export function parsePodcastRss(xml) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<item[\s>]([\s\S]*?)<\/item>/g)) {
    const body = m[1];
    const pick = tag => unCdata((new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>').exec(body) || [])[1]);
    const enc = /<enclosure\b[^>]*\burl="([^"]+)"[^>]*>/i.exec(body);
    const url = enc ? unEntity(enc[1]) : null;
    const pub = pick('pubDate');
    const published = pub && !Number.isNaN(Date.parse(pub)) ? new Date(pub).toISOString() : null;
    if (!url || !/^https:\/\//.test(url) || !published) continue;
    out.push({ title: unEntity(pick('title')), published, url, guid: pick('guid') || url, durationSec: durationSecOf(pick('itunes:duration')) });
  }
  return out.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
}

// A short, stable id for an episode.
export function episodeId(key, guid) {
  let h = 0;
  for (const c of String(guid)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return 'pod:' + key + ':' + h.toString(36);
}

// The feed addresses: from Apple's public directory, by show id.
export async function feedUrls(ch, deps) {
  const urls = new Set(ch.feeds || []);
  for (const id of ch.appleIds || []) {
    try {
      const r = await deps.fetch('https://itunes.apple.com/lookup?id=' + id + '&entity=podcast', { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) continue;
      const j = await r.json();
      for (const x of j.results || []) if (x.feedUrl && /^https?:\/\//.test(x.feedUrl)) urls.add(x.feedUrl.replace(/^http:/, 'https:'));
    } catch {}
  }
  return [...urls];
}

// One round: the newest episodes of every feed of the channel.
export async function readPodcasts(ch, st, deps, now, { limit = 10 } = {}) {
  const urls = await feedUrls(ch, deps);
  if (!urls.length) throw new Error('podcast feed not found');
  const items = [];
  let read = 0;
  for (const u of urls) {
    let r;
    try { r = await deps.fetch(u, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) }); } catch { continue; }
    if (!r.ok) continue;
    read++;
    for (const e of parsePodcastRss(await r.text()).slice(0, limit)) {
      const id = episodeId(ch.key, e.guid);
      if (st.seen[id] || st.queue[id]) continue;
      items.push({ id, title: e.title, published: e.published, url: e.url, durationSec: e.durationSec, channel: ch.title });
    }
  }
  if (!read) throw new Error('podcast feed could not be read');
  items.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
  return { ok: true, feeds: urls.length, items };
}
