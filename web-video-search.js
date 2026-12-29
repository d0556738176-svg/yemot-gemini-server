// Search the whole web for a video or recording to hear or watch (owner,
// 18.11: "search deep, every page on the internet"). Several searches run
// together: Google's video results (every site, not only YouTube) and normal
// web results for the same words and for "words + video / lesson / listen",
// so pages that only embed a player are found too. Every key is optional;
// what answers is merged, duplicates removed. The extension 2 server then
// checks each link really holds media it can download. Never throws.
const MEDIA_HINT = /(video|watch|vod|player|play|media|embed|shiur|lecture|audio|podcast|episode|mp3|mp4|m3u8|וידאו|שיעור|הרצאה|האזנה|צפייה)/i;
const SKIP = /(?:wikipedia\.org|wikimedia\.org|google\.[a-z.]+\/(?:search|maps)|spotify\.com)|\.(pdf|docx?|xlsx?|pptx?|zip|rar|exe|apk)(\?|$)|\/(search|tag|tags|category|login|signin|account)\b|facebook\.com\/(?:[^/]+\/(?:wall|photos|posts|public|groups|pages|profile|saved|events)\/|(?:groups|pages|public|profile)\/)|accountscenter\.instagram\.com|instagram\.com\/(?!p\/|reel\/|tv\/)/i;

const GOOGLE_PAGE = /^https?:\/\/(?:www\.|books\.|news\.|accounts\.|support\.|play\.)?google\.[a-z.]+\//i; // not drive/docs/podcasts
const clean = t => String(t || '').replace(/\s*[-|–]\s*(YouTube|Vimeo)\s*$/i, '').replace(/\s+/g, ' ').trim();
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

// Owner, 23.11: when a key's credits run out, the search moves on by itself
// (next key, then the backup engines). A key that said "no credits" or
// "refused" is skipped for 30 minutes, so later searches go straight to the
// backups instead of waiting on it; then it is tried again (a new month or a
// top-up brings it back with no manual step).
const serperSpent = new Map();
// 29.12 (live: every "search" answered 400 while "videos" answered 200 on the same key): a free Serper account
// refuses site: / OR / quotes and more than 10 results. Once a key says so, it gets plain words and 10 results.
const serperPlain = new Set();
export const _resetSerper = () => { serperPlain.clear(); serperSpent.clear(); };
export const plainQuery = q => String(q).replace(/\((?:\s*site:\S+\s*(?:OR)?)+\)/gi, ' ').replace(/\bsite:(\S+)/gi, '$1').replace(/["״]/g, '').replace(/\s+/g, ' ').trim();
const isList = q => /site:\S+\s+OR\s/i.test(q); // a list of sites means nothing without site:
const serperCodes = {}; // answer codes since the start (numbers only, for /web-search-status)
export const serperState = () => ({ keys: serperSpent.size, spentNow: [...serperSpent.values()].filter(t => t > Date.now()).length, codes: { ...serperCodes } });
async function serper(path, body, env, fetchImpl, timeoutMs) {
  const keys = Object.keys(env).filter(k => /^SERPER_API_KEY(_\w+)?$/.test(k)).sort().map(k => String(env[k] || '').trim()).filter(Boolean);
  for (const key of keys) {
    if ((serperSpent.get(key) || 0) > Date.now()) continue;
    if (path === 'search' && serperPlain.has(key) && isList(body.q)) continue;
    try {
      const ask = async b => {
        const r = await fetchImpl('https://google.serper.dev/' + path, {
          method: 'POST', signal: AbortSignal.timeout(timeoutMs),
          headers: { 'X-API-KEY': key, 'content-type': 'application/json' }, body: JSON.stringify(b)
        });
        serperCodes[r.status] = (serperCodes[r.status] || 0) + 1;
        return r;
      };
      const plain = { ...body, q: plainQuery(body.q), num: Math.min(10, body.num || 10) };
      let r = await ask(path === 'search' && serperPlain.has(key) ? plain : body);
      if (r.status === 400 && path === 'search' && !serperPlain.has(key)) {
        const t = await r.text().catch(() => '');
        if (/not allowed|free account|pattern/i.test(t)) { serperPlain.add(key); if (isList(body.q)) continue; r = await ask(plain); }
        else { if (/credit|quota|limit|balance/i.test(t)) serperSpent.set(key, Date.now() + 30 * 60000); continue; }
      }
      // 429 = too many at once (a short pause); 401/403 = refused or used up.
      if (r.status === 429) { serperSpent.set(key, Date.now() + 60000); continue; }
      if (r.status === 401 || r.status === 403) { serperSpent.set(key, Date.now() + 30 * 60000); continue; } // next key
      if (!r.ok) {
        const t = await r.text().catch(() => '');
        if (/credit|quota|limit|balance/i.test(t)) { serperSpent.set(key, Date.now() + 30 * 60000); continue; } // used up: next key
        // Request 203 (live: every Serper answer was 400 and videos/web were
        // always false): a refused key must not block the other keys - try
        // the next one instead of giving up on the engine.
        continue;
      }
      serperSpent.delete(key);
      return await r.json();
    } catch { /* next key */ }
  }
  return null;
}

async function tavily(q, env, fetchImpl, timeoutMs) {
  // Both keys, in turn: a used-up or refused key goes to the next (19.11).
  const keys = [env.TAVILY_API_KEY, env.TAVILY_BACKUP_API_KEY].map(k => String(k || '').trim()).filter(Boolean);
  for (const key of keys) {
    try {
      const r = await fetchImpl('https://api.tavily.com/search', {
        method: 'POST', signal: AbortSignal.timeout(timeoutMs),
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
        body: JSON.stringify({ api_key: key, query: q, max_results: 10, search_depth: 'advanced' })
      });
      if (r.ok) { const j = await r.json(); if (j?.results?.length) return j; continue; }
    } catch { /* next key */ }
  }
  return null;
}

// Backup engines (19.11): used only when Serper answered nothing (its free
// credits can run out), so their own free quotas are kept for that case.
// Each returns [{ url, title, snippet }] or null.
async function langsearch(q, env, fetchImpl, timeoutMs) {
  const key = String(env.LANGSEARCH_API_KEY || '').trim();
  if (!key) return null;
  try {
    const r = await fetchImpl('https://api.langsearch.com/v1/web-search', {
      method: 'POST', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify({ query: q, freshness: 'noLimit', summary: false, count: 10 })
    });
    if (!r.ok) return null;
    const j = await r.json();
    const v = j?.data?.webPages?.value || j?.webPages?.value || [];
    return v.map(x => ({ url: x.url, title: x.name, snippet: x.snippet })).filter(x => x.url);
  } catch { return null; }
}
async function jina(q, env, fetchImpl, timeoutMs) {
  const key = String(env.JINA_API_KEY || '').trim();
  if (!key) return null;
  try {
    const r = await fetchImpl('https://s.jina.ai/?q=' + encodeURIComponent(q), {
      signal: AbortSignal.timeout(Math.max(timeoutMs, 15000)),
      headers: { authorization: 'Bearer ' + key, accept: 'application/json', 'x-respond-with': 'no-content' }
    });
    if (!r.ok) return null;
    const j = await r.json();
    return (j?.data || []).map(x => ({ url: x.url, title: x.title, snippet: x.description || x.content })).filter(x => x.url);
  } catch { return null; }
}
async function firecrawl(q, env, fetchImpl, timeoutMs) {
  const key = String(env.FIRECRAWL_API_KEY || '').trim();
  if (!key) return null;
  try {
    const r = await fetchImpl('https://api.firecrawl.dev/v1/search', {
      method: 'POST', signal: AbortSignal.timeout(Math.max(timeoutMs, 15000)),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify({ query: q, limit: 10 })
    });
    if (!r.ok) return null;
    const j = await r.json();
    const d = Array.isArray(j?.data) ? j.data : (j?.data?.web || []);
    return d.map(x => ({ url: x.url, title: x.title, snippet: x.description })).filter(x => x.url);
  } catch { return null; }
}

// 23.12 19:48 (owner: "our own engine as an unlimited backup for the search in all the sites"):
// our SearXNG on the server itself (127.0.0.1, Bing + DuckDuckGo, no quota). It is asked on EVERY
// page - the words, the video results, and the site lists - so the search never depends on credits.
async function searx(q, { page = 1, cat = 'general' } = {}, env, fetchImpl, timeoutMs) {
  const base = String(env.SEARXNG_LOCAL_URL || 'http://127.0.0.1:8888').replace(/\/+$/, '');
  try {
    const u = new URL(base + '/search');
    u.searchParams.set('q', q); u.searchParams.set('format', 'json'); u.searchParams.set('pageno', String(page));
    u.searchParams.set('categories', cat); u.searchParams.set('safesearch', '2');
    u.searchParams.set('language', /[\u0590-\u05FF]/.test(q) ? 'he' : 'auto');
    const r = await fetchImpl(u.href, { signal: AbortSignal.timeout(Math.max(timeoutMs, 10000)), headers: { accept: 'application/json' } });
    if (!r.ok) return null;
    const j = await r.json();
    return (j?.results || []).map(x => ({ url: x.url, title: x.title, snippet: x.content, duration: x.length || null, imageUrl: x.thumbnail || null })).filter(x => x.url);
  } catch { return null; }
}

// Social and video networks searched by name (public posts only).
export const SOCIAL_SITES = ['tiktok.com', 'facebook.com', 'instagram.com', 'x.com', 't.me', 'soundcloud.com', 'vimeo.com', 'dailymotion.com'];

// Request 203 (owner: "bring results from every site the engine supports -
// Mako, Hidabroot, Facebook, Instagram, the social networks"): these sites
// are searched on EVERY whole-web search, not only when Serper answered
// nothing (before, a Serper answer without any of them meant Mako and the
// social networks were never searched at all) and not only when named.
export const TARGET_SITES = [...SOCIAL_SITES, 'mako.co.il', 'hidabroot.org'];

// 23.12 (owner: "from ALL the sites - Prog, Hidabroot, Mako, Ran Levi's site
// with the Osim Historia podcasts, Doron Fishler, Kol HaLashon, the podcast
// sites, Historia Gdola BaKtana, all the social networks, Telegram, Drive
// links, as many sites as possible"). These are asked through Google
// (Serper) in a few grouped "site:a OR site:b" searches - one credit per
// group, not one per site - on every whole-web search.
export const MORE_SITES = [
  ['prog.co.il', 'hidabroot.org', 'mako.co.il', 'kolhalashon.com', 'kol-halashon.com', 'yutorah.org', 'meirtv.com', 'torahanytime.com'],
  ['ranlevi.com', 'osimhistoria.com', 'doronfishler.com', 'historia.co.il', 'player.fm', 'podbean.com', 'omny.fm', 'buzzsprout.com', 'spreaker.com', 'castbox.fm', 'podcasts.apple.com'],
  ['t.me', 'facebook.com', 'instagram.com', 'tiktok.com', 'x.com', 'soundcloud.com', 'vimeo.com', 'dailymotion.com', 'rumble.com', 'archive.org', 'drive.google.com'],
  ['kikar.co.il', 'bhol.co.il', 'jdn.co.il', 'kan.org.il', '103fm.maariv.co.il', 'c14.co.il', '13tv.co.il', 'i24news.tv', 'ynet.co.il', 'walla.co.il'],
  // 23.12 19:48 (owner: "more popular sites"): the news sites and Torah / music sites people use most.
  ['n12.co.il', 'now14.co.il', 'inn.co.il', 'maariv.co.il', 'srugim.co.il', 'hm-news.co.il', 'behadrey.co.il', 'kipa.co.il', 'yeshiva.org.il', 'shofar.tv', 'jewishmusic.fm', 'mixcloud.com'],
];
const siteGroup = list => list.map(d => 'site:' + d).join(' OR ');

// What answered the last searches (booleans only), for /web-search-status.
export const searchStatus = [];

// A network named in the request ("ניגון בטיקטוק", "שיר פייסבוק"): only
// that network is searched, without the name in the words (21.11; the name
// alone brought unrelated pages from abroad).
const NAMED_SITES = [
  [/(?:^|\s)ב?(?:טיקטוק|טיק טוק|tiktok)(?=\s|$)/i, 'tiktok.com'], [/(?:^|\s)ב?(?:פייסבוק|פייס|facebook)(?=\s|$)/i, 'facebook.com'],
  [/(?:^|\s)ב?(?:אינסטגרם|אינסטה|instagram)(?=\s|$)/i, 'instagram.com'], [/(?:^|\s)[בומ]?(?:טלגרם|telegram)(?=\s|$)/i, 't.me'],
  [/(?:^|\s)ב?(?:טוויטר|אקס|twitter)(?=\s|$)/i, 'x.com'], [/(?:^|\s)ב?(?:סאונדקלאוד|סאונד קלאוד|soundcloud)(?=\s|$)/i, 'soundcloud.com'],
  [/(?:^|\s)ב?(?:וימאו|vimeo)(?=\s|$)/i, 'vimeo.com'], [/(?:^|\s)ב?(?:דיילימושן|dailymotion)(?=\s|$)/i, 'dailymotion.com'],
  [/(?:^|\s)[בומ]?(?:מאקו|mako)(?=\s|$)/i, 'mako.co.il'], [/(?:^|\s)[בומ]?(?:הידברות)(?=\s|$)/i, 'hidabroot.org'],
  [/(?:^|\s)[בומ]?(?:פרוג|prog)(?=\s|$)/i, 'prog.co.il'],
  // 23.12 (owner): "דוד גדסי בפרוג" searches Prog only - and so for every site.
  [/(?:^|\s)[בומ]?(?:קול הלשון|קולהלשון)(?=\s|$)/i, 'kolhalashon.com'], [/(?:^|\s)[בומ]?(?:עושים היסטוריה)(?=\s|$)/i, 'ranlevi.com'],
  // (a person's name - "דורון פישלר" - is searched on every site, his Facebook too; not "only one site")
  [/(?:^|\s)[בומ]?(?:היסטוריה גדולה בקטנה|היסטוריה גדולה, בקטנה)(?=\s|$)/i, 'historia.co.il'],
  [/(?:^|\s)[בומ]?(?:כיכר השבת)(?=\s|$)/i, 'kikar.co.il'], [/(?:^|\s)[בומ]?(?:בחדרי חרדים)(?=\s|$)/i, 'bhol.co.il'],
  [/(?:^|\s)[בומ]?(?:יו תורה|yutorah)(?=\s|$)/i, 'yutorah.org'], [/(?:^|\s)[בומ]?(?:ארכיון האינטרנט)(?=\s|$)/i, 'archive.org'],
  // 29.12 (owner): the TV channels and radio stations by name -> their own sites only.
  [/(?:^|\s)[בומ]?(?:כאן 11|כאן חדשות|תאגיד השידור|כאן רשת ב|רשת ב|כאן ב)(?=\s|$)/i, 'kan.org.il'],
  [/(?:^|\s)[בומ]?(?:ערוץ 12|חדשות 12|קשת 12|רשת 12)(?=\s|$)/i, 'mako.co.il'],
  [/(?:^|\s)[בומ]?(?:ערוץ 13|חדשות 13|רשת 13)(?=\s|$)/i, '13tv.co.il'],
  [/(?:^|\s)[בומ]?(?:ערוץ 14|עכשיו 14|חדשות 14)(?=\s|$)/i, 'now14.co.il'],
  [/(?:^|\s)[בומ]?(?:ערוץ 16|חדשות 16)(?=\s|$)/i, 'ch16.co.il'], [/(?:^|\s)[בומ]?(?:קול פליי)(?=\s|$)/i, 'kol-play.co.il'], [/(?:^|\s)[בומ]?(?:רדיו קול חי|קול חי)(?=\s|$)/i, '93fm.co.il'],
  [/(?:^|\s)[בומ]?(?:אי 24 ניוז|אי 24|24 ניוז|i24news|i24)(?=\s|$)/i, 'i24news.tv'],
  [/(?:^|\s)[בומ]?(?:גלי צה"ל|גלי צהל|גלצ)(?=\s|$)/i, 'glz.co.il'],
  [/(?:^|\s)[בומ]?(?:רדיו גלי ישראל|גלי ישראל)(?=\s|$)/i, 'gly.co.il'],
  [/(?:^|\s)[בומ]?(?:רדיו 103|103 אף אם|103fm)(?=\s|$)/i, '103fm.maariv.co.il'],
  [/(?:^|\s)[בומ]?(?:רדיו קול ברמה|קול ברמה)(?=\s|$)/i, 'kol-barama.co.il'],
  [/(?:^|\s)[בומ]?(?:ראמבל|rumble)(?=\s|$)/i, 'rumble.com'], [/(?:^|\s)[בומ]?(?:הדרייב|דרייב|גוגל דרייב)(?=\s|$)/i, 'drive.google.com'],
];
// 29.12: one channel, several addresses.
const SAME_SITE = [['now14.co.il', 'c14.co.il'], ['i24news.tv', 'i24news.co.il'], ['93fm.co.il', 'emess.co.il'], ['kolhalashon.com', 'kol-halashon.com']];
const siteHosts = d => SAME_SITE.find(g => g.includes(d)) || [d];
const onSite = (url, d) => { const h = hostOf(url); return siteHosts(d).some(x => h === x || h.endsWith('.' + x)); };
export function namedSite(query) {
  if (/קול חי מיוזיק/.test(query)) return null;
  for (const [re, d] of NAMED_SITES) if (re.test(query)) {
    // 29.12: the site said with ב / מ ("...בכאן 11") is the one taken out; the program's own words stay
    // ("מהדורת כאן חדשות בכאן 11" -> "מהדורת כאן חדשות").
    const pref = new RegExp(re.source.replace('(?:^|\\s)[בומ]?', '(?:^|\\s)[בומ]').replace('(?:^|\\s)ב?', '(?:^|\\s)ב'), 'i');
    const rest = (pref.test(query) ? query.replace(pref, ' ') : query.replace(re, ' ')).replace(/\s+/g, ' ').trim();
    if (rest) return { site: d, words: rest };
  }
  return null;
}

export async function searchWebVideos(query, { env = process.env, fetchImpl = fetch, timeoutMs = 9000, max = 30, page = 1, siteName = '', budgetMs = 22000 } = {}) {
  const began = Date.now(), left = () => budgetMs - (Date.now() - began); // the ext 2 server waits 26 s
  const q0 = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!q0) return { items: [] };
  const named = namedSite(q0);
  if (named) {
    // 23.12 (owner: "a search I say like 'דוד גדסי בפרוג' searches ONLY the
    // Prog site, and so in every site"): the named site alone - no other site.
    const r = await searchWebVideos(named.words + ' site:' + named.site, { env, fetchImpl, timeoutMs, max: 200, page, siteName: (query.match(NAMED_SITES.find(([, d]) => d === named.site)?.[0]) || [''])[0].trim().replace(/^[בומ](?=\S{3,})/, '') });
    const site = (r.items || []).filter(x => onSite(x.url, named.site));
    return { items: site.slice(0, max), engines: { ...r.engines, onlySite: named.site, siteItems: site.length } };
  }
  const q = q0;
  const base = { gl: 'il', hl: 'iw' };
  // 10.12: Google's video search answers 400 to the "site:" word (every
  // search that named a site lost its video results); it gets the words alone.
  const qv = q.replace(/\s*\bsite:\S+/gi, ' ').replace(/\s+/g, ' ').trim() || q;
  // 23.12 18:38 (owner: "simple, the most saving and the most professional: 9 results, and 0 for more"):
  // each Google (Serper) search costs a credit, so every page asks only what it needs -
  //   page 1: the plain words + Google's video results + the 4 grouped site lists = 6 credits;
  //   page 2 (the first 0 that needs the engines): the "lesson / recording / video / mp3" wordings + the
  //           site lists' page 2 = 8 credits;
  //   page 3 on: the plain words, the videos and the site lists, one page further = 6 credits.
  // (The ext 2 server first goes on with links it found but did not check yet - that costs nothing.)
  // Tavily (about 1,000 a month) is asked only when Google gave nothing.
  const sp = page <= 2 ? 1 : page - 1;
  const want = (cond, f) => cond ? f() : Promise.resolve(null);
  const [vids, vidsEn, web, webVideo, webLesson, webDownload, webRecording, targeted] = await Promise.all([
    want(page !== 2, () => serper('videos', { q: qv, ...base, num: 20, page: sp }, env, fetchImpl, timeoutMs)),
    Promise.resolve(null),
    want(page !== 2, () => serper('search', { q, ...base, num: 20, page: sp }, env, fetchImpl, timeoutMs)),
    want(page === 2, () => serper('search', { q: q + ' וידאו', ...base, num: 10 }, env, fetchImpl, timeoutMs)),
    want(page === 2, () => serper('search', { q: q + ' שיעור להאזנה', ...base, num: 10 }, env, fetchImpl, timeoutMs)),
    want(page === 2, () => serper('search', { q: q + ' mp3 הורדה', ...base, num: 10 }, env, fetchImpl, timeoutMs)),
    want(page === 2, () => serper('search', { q: q + ' הקלטה', ...base, num: 10 }, env, fetchImpl, timeoutMs)),
    // Request 203: Mako, Hidabroot and the social networks (LangSearch, free), on the first search.
    /\bsite:/.test(q) || page > 1 ? Promise.resolve([]) : Promise.all(TARGET_SITES.map(d => langsearch(q + ' site:' + d, env, fetchImpl, timeoutMs).then(x => x || []).catch(() => []))).then(lists => lists.flat()),
  ]);
  // Our own engine, every page (free, no limit): words, videos, and every site list.
  // 29.12: Bing ignores site: in Hebrew, so for one site the words are also asked with the site's name and
  // its address, and only that site's links are kept (searchWebVideos' own filter).
  const one = (q.match(/\bsite:(\S+)/i) || [])[1];
  const [sxWeb, sxVid, ...sxSites] = one ? await Promise.all([searx(q, { page }, env, fetchImpl, timeoutMs), searx(qv + ' ' + siteName, { page, cat: 'videos' }, env, fetchImpl, timeoutMs), searx(qv + ' ' + siteName, { page }, env, fetchImpl, timeoutMs), searx(qv + ' ' + one, { page }, env, fetchImpl, timeoutMs)]) : await Promise.all([
    searx(q, { page }, env, fetchImpl, timeoutMs), searx(qv, { page, cat: 'videos' }, env, fetchImpl, timeoutMs),
    ...MORE_SITES.map(g => searx(q + ' (' + siteGroup(g) + ')', { page }, env, fetchImpl, timeoutMs)),
  ]);
  const tv = (vids?.videos?.length || web?.organic?.length || webVideo?.organic?.length || left() < 4000) ? null : await tavily(q + ' video', env, fetchImpl, Math.min(timeoutMs, left()));
  // 23.12: the many named sites, a few grouped Google searches (see MORE_SITES).
  // 23.12 18:32 (owner: "the first search brings 9 full results from all the sites we set, and 0 brings
  // more from the sites"): the grouped searches run on every search; 0 asks their next page.
  const grouped = /\bsite:/.test(q) ? [] : (await Promise.all(MORE_SITES.map(g => serper('search', { q: q + ' (' + siteGroup(g) + ')', ...base, num: 20, page: page === 2 ? 2 : sp }, env, fetchImpl, timeoutMs)))).flatMap(r => r?.organic || []);
  const out = [], seen = new Set();
  const add = (x, from, weight) => {
    let url = String(x.link || x.url || '').trim();
    // 23.11: a Google forwarding link becomes the page it points to; any other
    // Google page (search, books, a sign-in) holds no recording and is left out.
    try { const g = new URL(url); if (/(^|\.)google\.[a-z.]+$/i.test(g.hostname) && /^\/url$/i.test(g.pathname)) { const t = g.searchParams.get('q') || g.searchParams.get('url'); if (t && /^https?:\/\//i.test(t)) url = t; } } catch {}
    if (!/^https?:\/\//i.test(url) || SKIP.test(url) || GOOGLE_PAGE.test(url)) return;
    // Query strings frequently identify the video. Strip tracking fields only;
    // removing every query collapsed all YouTube watch links into one result.
    let canonical;
    try { canonical = new URL(url); } catch { return; }
    canonical.hash = '';
    for (const k of [...canonical.searchParams.keys()]) if (/^(?:utm_.+|fbclid|gclid)$/i.test(k)) canonical.searchParams.delete(k);
    canonical.searchParams.sort();
    const key = canonical.href.replace(/\/$/, '');
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ url, title: clean(x.title), site: hostOf(url), source: x.source || x.channel || null, date: x.date || null,
      duration: x.duration || null, image: x.imageUrl || x.thumbnailUrl || null, snippet: String(x.snippet || x.content || '').slice(0, 200), from, weight });
  };
  for (const x of vids?.videos || []) add(x, 'video', 3);
  for (const x of vidsEn?.videos || []) add(x, 'video-en', 2);
  for (const r of [web, webVideo, webLesson, webDownload, webRecording]) for (const x of r?.organic || []) add(x, 'web', MEDIA_HINT.test(x.link + ' ' + x.title) ? 2 : 1);
  for (const x of tv?.results || []) add(x, 'tavily', MEDIA_HINT.test(x.url + ' ' + x.title) ? 2 : 1);
  // Request 203: the targeted sites (Mako, Hidabroot, the social networks)
  // are merged on every search; Mako/Hidabroot weigh as much as a video
  // result because the download engine really opens their episode pages.
  const targetedHits = (targeted || []).filter(x => x?.url && TARGET_SITES.some(d => hostOf(x.url).endsWith(d)));
  const socialHits = targetedHits.filter(x => SOCIAL_SITES.some(d => hostOf(x.url).endsWith(d)));
  for (const x of targetedHits) add(x, 'targeted', /(?:^|\.)(?:mako\.co\.il|hidabroot\.org)$/.test(hostOf(x.url)) ? 3 : 2);
  for (const x of grouped) add(x, 'sites', 2);
  for (const x of sxVid || []) add(x, 'our-videos', 2);
  for (const x of sxSites.flat().filter(Boolean)) add(x, 'our-sites', 2);
  for (const x of sxWeb || []) add(x, 'our-web', MEDIA_HINT.test(x.url + ' ' + x.title) ? 2 : 1);
  // Serper gave nothing (credits used up or down): the backup engines.
  let backups = null;
  if (!(vids?.videos?.length || web?.organic?.length || webVideo?.organic?.length || webLesson?.organic?.length || grouped.length)) {
    // 29.12: never past the time the ext 2 server waits - what our own engine found must not be lost with it.
    const inTime = p => Promise.race([p, new Promise(res => { const t = setTimeout(() => res(null), Math.max(0, left())); p.finally(() => clearTimeout(t)); })]);
    const [ls, ls2, jn, fc] = left() < 2000 ? [] : await Promise.all([
      langsearch(q, env, fetchImpl, timeoutMs), langsearch(q + ' וידאו', env, fetchImpl, timeoutMs),
      jina(q, env, fetchImpl, timeoutMs), firecrawl(q, env, fetchImpl, timeoutMs),
    ].map(inTime));
    backups = { langsearch: !!(ls?.length || ls2?.length), jina: !!jn?.length, firecrawl: !!fc?.length, social: socialHits.length, targeted: targetedHits.length };
    for (const x of [...(ls || []), ...(ls2 || []), ...(jn || []), ...(fc || [])]) add(x, 'backup', MEDIA_HINT.test(x.url + ' ' + x.title) ? 2 : 1);
  }
  // Video results first, then pages that look like they hold media; the
  // original order of each engine is kept within the same weight.
  const items = out.map((x, i) => ({ ...x, i })).sort((a, b) => b.weight - a.weight || a.i - b.i).slice(0, max).map(({ i, weight, ...x }) => x);
  const engines = { sites: grouped.length, ours: (sxWeb || []).length + (sxVid || []).length + sxSites.flat().filter(Boolean).length, serperSpent: serperState().spentNow, serperCodes: serperState().codes, videos: !!vids?.videos?.length, web: !!web?.organic?.length, tavily: !!tv?.results?.length, targeted: targetedHits.length, ...(backups ? { backups } : {}) };
  searchStatus.push({ at: new Date().toISOString(), items: items.length, engines });
  if (searchStatus.length > 30) searchStatus.shift();
  return { items, engines };
}
