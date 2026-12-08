// Owner, 1.12: Channel 12's news from its own site (N12 / mako). The site's
// pages block automatic readers, but N12 publishes official RSS lists of its
// news (rcs.mako.co.il), made for readers and apps. Each new update there
// (headline + its short summary) is read aloud in Hebrew and published.
// Only the news sections; items on unsuitable topics are skipped.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36';
export const MAKO_FEEDS = ['news-israel', 'news-military', 'news-world'].map(s => 'https://rcs.mako.co.il/rss/' + s + '.xml');
const unCdata = s => String(s || '').replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '').trim();
const unEntity = s => String(s || '').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const clean = s => unEntity(unCdata(s)).replace(/<[^>]*>/g, ' ').replace(/\s*•\s*/g, '. ').replace(/\s+/g, ' ').trim();
// Topics not fit for the owner's listeners are never read out.
export const SKIP = /פורנו|מיני(ת|ות|ים)?\b|סקס|אונס|זנות|הומו|להט"?ב|גאווה|חשפנ|עירום|רומן|בגד(ה|ו)? ב|הפלה|הריון|לידה|יולדת|אירוויזיון|הכוכב הבא|ריאליטי/;
export function parseMakoRss(xml) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const pick = tag => (new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>').exec(m[1]) || [])[1];
    const title = clean(pick('title')), sum = clean(pick('shortDescription') || pick('description'));
    const guid = clean(pick('guid')) || clean(pick('link'));
    const pub = clean(pick('pubDate'));
    const published = pub && !Number.isNaN(Date.parse(pub)) ? new Date(pub).toISOString() : null;
    if (!title || !guid || !published) continue;
    out.push({ guid, title, summary: sum, published, link: clean(pick('link')) });
  }
  return out;
}
export const makoId = guid => 'mako:' + String(guid).replace(/[^A-Za-z0-9]/g, '').slice(0, 40);
export function spokenText(it) {
  const t = it.title.replace(/[.!?]?$/, '.');
  // Owner, 8.12: no opening words - the item itself is read at once.
  return t + (it.summary ? ' ' + it.summary : '');
}
export async function readMako(ch, st, deps, now, { limit = 15 } = {}) {
  const items = []; let read = 0;
  for (const u of ch.feeds || MAKO_FEEDS) {
    let r;
    try { r = await deps.fetch(u, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) }); } catch { continue; }
    if (!r.ok) continue;
    read++;
    for (const it of parseMakoRss(await r.text()).slice(0, limit)) {
      const id = makoId(it.guid);
      if (st.seen[id] || st.queue[id] || items.some(x => x.id === id)) continue;
      if (SKIP.test(it.title + ' ' + it.summary)) { st.seen[id] = 'unsuitable'; continue; }
      items.push({ id, title: it.title, published: it.published, text: spokenText(it), channel: ch.title });
    }
  }
  if (!read) throw new Error('N12 news list could not be read');
  items.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
  return { ok: true, items };
}
