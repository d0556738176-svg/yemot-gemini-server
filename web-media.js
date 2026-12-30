// Whole-web search for extension 2 (keys 5/6) and extensions 1/3 (owner,
// 18.11). The main server searches the web (it holds the search keys); here
// every link found is opened with the downloader the way a browser would, and
// only links that really hold audio or video this server can download are
// kept, with their real title, site, length and picture. Sites that block
// automated readers (Cloudflare) are tried again posing as a real browser.
import { spawn } from 'node:child_process';
import { ytdlpPath } from './youtube-direct.js';
import { registerWebItem } from './web-items.js';
import { mediaRequestHeaders, mediaHeaderArgs } from './media-request-headers.js';
import { isMakoEpisode, resolveMakoPublic } from './mako-public-media.js';
import { sniffPage, browserAvailable } from './browser-media.js';
import { streamlinkResolve, streamlinkPath } from './streamlink-media.js';
import { channelOf, channelSearch, resolveChannelPage, sameChannel, wordIn } from './channel-catalog.js';
import { telegramResolve, telegramParts } from './telegram-media.js';

const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const YT = /(?:youtube\.com|youtu\.be)\//i;

// 23.12 (owner: "Ran Levi's site with the Osim Historia podcasts, Doron
// Fishler, Historia Gdola BaKtana and the other podcast sites"): the open
// podcast directory (Apple's public search, no key) gives every episode with
// its own direct recording address - the podcasts of every Hebrew network.
export async function podcastCandidates(q, { fetchImpl = fetch, timeoutMs = 9000, limit = 60 } = {}) {
  const words = String(q || '').trim();
  if (!words) return [];
  try {
    const u = 'https://itunes.apple.com/search?' + new URLSearchParams({ term: words, media: 'podcast', entity: 'podcastEpisode', country: 'il', limit: String(limit) });
    const r = await fetchImpl(u, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return [];
    const j = await r.json();
    return (j?.results || []).filter(x => /^https?:\/\//.test(x?.episodeUrl || '')).map(x => ({
      url: x.episodeUrl, page: x.trackViewUrl || null, title: String(x.trackName || '').trim(), // the podcast's name is said once, as its "site"
      snippet: String(x.collectionName || '') + ' ' + String(x.shortDescription || x.description || '').slice(0, 200), site: 'podcast', source: 'podcast',
      siteLabel: 'הפודקאסט ' + String(x.collectionName || '').replace(/^\s*(?:ה?פודקאסט|ה?הסכת)\s+(?:של\s+)?/, '').replace(/\s+(?:with|עם)\s+.*$/i, '').replace(/\s+[A-Za-z][A-Za-z\s&()'’-]*$/, '').trim(), podcast: String(x.collectionName || '') + ' ' + String(x.artistName || ''),
      durationSec: x.trackTimeMillis ? Math.round(x.trackTimeMillis / 1000) : null, image: x.artworkUrl600 || x.artworkUrl160 || null, date: x.releaseDate || null,
    }));
  } catch { return []; }
}

// 23.12: a site named in the request ("דוד גדסי בפרוג") -> only that site is
// searched. Podcast networks named by name keep their podcast episodes.
export const NAMED_PODCASTS = { 'ranlevi.com': /עושים|רן לוי|ran levi|osim/i, 'doronfishler.com': /פישלר|fishler|התשובה/i, 'historia.co.il': /היסטוריה גדולה/i,
  // 29.12: the stations' official podcasts (each episode has its own recording address).
  'glz.co.il': /גלצ|גל"צ|גלי צה|\bglz\b/i, '103fm.maariv.co.il': /103 ?fm/i, 'kan.org.il': /(?:^|\s)כאן(?:\s*\||\s*[-–]|\s+(?:11|חדשות|ב|הסכתים|תאגיד))|תאגיד השידור|\bkan\b/i, 'gly.co.il': /גלי ישראל/, 'kol-barama.co.il': /קול ברמה/, '93fm.co.il': /קול חי(?! מיוזיק)/, 'kol-play.co.il': /קול פליי/ };
// The station's name as its podcasts are signed, asked together with the words.
const PODCAST_SIGN = { 'glz.co.il': 'גלצ', '103fm.maariv.co.il': '103FM', 'kan.org.il': 'כאן', 'gly.co.il': 'גלי ישראל', 'kol-barama.co.il': 'קול ברמה', '93fm.co.il': 'קול חי', 'kol-play.co.il': 'קול פליי' };
const sameHost = (h, host) => { const a = String(h).replace(/-/g, ''), b = String(host).replace(/-/g, ''); return a === b || a.endsWith('.' + b) || sameChannel(h, host); };
const onSite = (c, host) => { const h = hostOf(c.page || c.url) || String(c.site || ''); return sameHost(h, host) || (NAMED_PODCASTS[host]?.test(c.podcast || '') ?? false); };

export const NEWS_SITES_QUERY = '(site:mako.co.il OR site:13tv.co.il OR site:kan.org.il OR site:now14.co.il OR site:c14.co.il OR site:i24news.tv OR site:kikar.co.il OR site:ynet.co.il)';
export async function webCandidates(q, { env = process.env, fetchImpl = fetch, timeoutMs = 26000, native = nativeSearches, kids = kidsHidabrootCandidates, podcasts = podcastCandidates, page = 1, onlySite = null } = {}) {
  // 21.11: the sites yt-dlp can search by itself (SoundCloud) are searched
  // directly too, with no search credits, side by side with the engines.
  // Request 214 (live logs): the engines often returned no Hidabroot kids
  // link at all for "חבורת תריג מופע בין הזמנים", so the show was never even
  // checked. Kid's own search (below) is a candidate source beside them.
  // 23.12: the podcast directory too; and "page" brings the next results
  // of the engines when the caller presses 0 for more.
  const first = page <= 1;
  const words = onlySite ? String(q).replace(new RegExp('(?:^|\\s)[בומ]?[-־]?(?:' + (onlySiteWords(onlySite) || '\\u0000') + ')(?=\\s|$)', 'gi'), ' ').replace(/\s+/g, ' ').trim() || q : q;
  const [fromEngines, fromSites, fromKids, fromPods, fromNews] = await Promise.all([
    enginesCandidates(q, { env, fetchImpl, timeoutMs, page }),
    native && first ? native(words).catch(() => []) : [],
    kids && first ? kids(words, { fetchImpl }).catch(() => []) : [],
    podcasts && first ? Promise.all([podcasts(words, { fetchImpl }).catch(() => []), PODCAST_SIGN[onlySite] ? podcasts(PODCAST_SIGN[onlySite] + ' ' + words, { fetchImpl }).catch(() => []) : []]).then(x => x.flat()) : [],
    // 27.12 (owner): the news channels' own sites are searched too (Channel 12 / mako, 13, Kan, 14, i24, Kikar, ynet).
    !onlySite ? enginesCandidates(q + ' ' + NEWS_SITES_QUERY, { env, fetchImpl, timeoutMs, page }).catch(() => []) : [],
  ]);
  const seen = new Set();
  const all = [...fromEngines, ...(fromNews || []), ...fromPods, ...fromSites, ...fromKids].filter(x => x?.url && !seen.has(x.url) && (seen.add(x.url), true));
  return onlySite ? all.filter(c => onSite(c, onlySite)) : all;
}
// The Hebrew names that point at a site (kept beside branch2-web-flow's list).
const SITE_WORDS = { 'prog.co.il': 'פרוג', 'hidabroot.org': 'הידברות', 'mako.co.il': 'מאקו', 'kolhalashon.com': 'קול הלשון', 'ranlevi.com': 'עושים היסטוריה', 'historia.co.il': 'היסטוריה גדולה בקטנה', 't.me': 'טלגרם', 'soundcloud.com': 'סאונדקלאוד', 'facebook.com': 'פייסבוק', 'instagram.com': 'אינסטגרם', 'tiktok.com': 'טיקטוק', 'drive.google.com': 'גוגל דרייב|דרייב' };
// 29.12: the channels and stations too, so their names are not searched as words of the programme.
Object.assign(SITE_WORDS, { 'kan.org.il': 'כאן 11|כאן חדשות|כאן רשת ב|רשת ב|כאן ב', '13tv.co.il': 'ערוץ 13|חדשות 13|רשת 13', 'now14.co.il': 'ערוץ 14|עכשיו 14|חדשות 14', 'c14.co.il': 'ערוץ 14|עכשיו 14|חדשות 14', 'i24news.tv': 'אי 24 ניוז|אי 24|24 ניוז|i24news|i24', 'ch16.co.il': 'ערוץ 16|חדשות 16',
  'glz.co.il': 'גלי צה"ל|גלי צהל|גלצ', 'gly.co.il': 'רדיו גלי ישראל|גלי ישראל', '103fm.maariv.co.il': 'רדיו 103|103 אף אם|103fm', 'kol-barama.co.il': 'רדיו קול ברמה|קול ברמה', '93fm.co.il': 'רדיו קול חי|קול חי', 'kol-play.co.il': 'קול פליי' });
SITE_WORDS['mako.co.il'] = 'מאקו|ערוץ 12|חדשות 12|קשת 12|רשת 12';
const onlySiteWords = host => SITE_WORDS[host] || null;
export const withoutSiteName = (q, host) => String(q).replace(new RegExp('(?:^|\\s)[בומ]?[-־]?(?:' + (onlySiteWords(host) || '\\u0000') + ')(?=\\s|$)', 'gi'), ' ').replace(/\s+/g, ' ').trim();

const normForMatch = t => String(t || '').toLowerCase().replace(/["'״׳`]/g, '');

// Hidabroot kids ("עולם הילדים") has its own search, POST /api/search/results
// {limit,q,page} -> {data:{items:[{link,title,content,...}]}} (the same call
// its search box makes). Its search answers 0 for the full phrase and for
// "תריג" alone, but answers for word pairs ("בין הזמנים") and single words
// ("חבורת"), so every pair and word is asked and the answers merged; only
// titles that really overlap the words asked for are kept.
export async function kidsHidabrootCandidates(q, { fetchImpl = fetch, timeoutMs = 6000 } = {}) {
  try {
    const wordsAll = [...new Set(String(q || '').split(/\s+/).map(w => w.replace(/["'״׳]/g, '')).filter(w => w.length > 1))];
    if (!wordsAll.length || !/[\u05D0-\u05EA]/.test(String(q || ''))) return [];
    const pairs = wordsAll.slice(0, -1).map((w, i) => w + ' ' + wordsAll[i + 1]);
    const subs = [...new Set([String(q).trim(), ...pairs, ...wordsAll])].slice(0, 12);
    const lists = await Promise.all(subs.map(async sub => {
      try {
        const r = await fetchImpl('https://kids.hidabroot.org/api/search/results', {
          method: 'POST', signal: AbortSignal.timeout(timeoutMs),
          headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': UA, referer: 'https://kids.hidabroot.org/' },
          body: new URLSearchParams({ limit: '20', q: sub, page: '1' }),
        });
        if (!r.ok) return [];
        const items = (await r.json())?.data?.items || [];
        return Array.isArray(items) ? items : [];
      } catch { return []; }
    }));
    // 23.12 (live: "שיעור הרב יגאל כהן" brought Rabbi Zamir Cohen's films - only "הרב" and "כהן" matched):
    // the common words do not count; every distinctive word (up to 3) must be in the title or text.
    const COMMON = /^(?:ה?רב|ה?רבנית|שיעור|שיעורי|סרט|סרטון|פרק|הרצאה|בהידברות|הידברות|ילדים)$/;
    const distinct = wordsAll.filter(w => !COMMON.test(w));
    const need = Math.max(1, Math.min(distinct.length || wordsAll.length, 3));
    const byUrl = new Map();
    for (const it of lists.flat()) {
      const url = String(it?.link || '');
      if (!/^https:\/\/(?:www\.)?kids\.hidabroot\.org\/(?:movie|movies\/item|series\/item)\/\d+/i.test(url)) continue;
      const title = String(it.title || '').trim();
      if (!title) continue;
      const overlap = (distinct.length ? distinct : wordsAll).filter(w => normForMatch(title + ' ' + (it.content || '')).includes(w)).length;
      if (overlap < need || byUrl.has(url)) continue;
      byUrl.set(url, { url, title, snippet: String(it.content || it.seo_description || '').slice(0, 200), site: 'kids.hidabroot.org', source: 'hidabroot-kids', image: it.pic_parsed || null, boost: overlap >= 2 ? 1 : 0, overlap });
    }
    return [...byUrl.values()].sort((a, b) => b.overlap - a.overlap).slice(0, 12).map(({ overlap, ...c }) => c);
  } catch { return []; }
}

// SoundCloud through yt-dlp's own search ("scsearch"): public tracks only.
export function nativeSearches(q, { bin = ytdlpPath(), timeoutMs = 20000, max = 6 } = {}) {
  return new Promise(resolve => {
    const p = spawn(bin, ['--no-warnings', '--ignore-config', '--no-cache-dir', '--flat-playlist', '--dump-single-json', '--socket-timeout', '10', 'scsearch' + max + ':' + q], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    const t = setTimeout(() => { p.kill('SIGKILL'); resolve([]); }, timeoutMs);
    p.stdout.on('data', d => { out += d; if (out.length > 5e6) p.kill('SIGKILL'); });
    p.on('error', () => { clearTimeout(t); resolve([]); });
    p.on('close', () => {
      clearTimeout(t);
      try {
        const j = JSON.parse(out);
        resolve((j.entries || []).map(e => ({ url: e.url || e.webpage_url, title: e.title || '', snippet: e.uploader || '', source: 'soundcloud', site: 'soundcloud.com' })).filter(x => /^https:\/\/(?:www\.|m\.)?soundcloud\.com\//.test(x.url || '')));
      } catch { resolve([]); }
    });
  });
}

async function enginesCandidates(q, { env = process.env, fetchImpl = fetch, timeoutMs = 26000, page = 1 } = {}) {
  const secret = String(env.WEB_HINTS_SECRET || '').trim();
  const base = String(env.WEB_HINTS_URL || 'https://yemot-gemini-server.onrender.com').replace(/\/+$/, '');
  if (!secret || !base) return [];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetchImpl(base + '/internal/web-videos', {
        method: 'POST', signal: AbortSignal.timeout(timeoutMs),
        headers: { 'content-type': 'application/json', 'x-web-hints-secret': secret }, body: JSON.stringify({ q, page })
      });
      if (r.ok) return (await r.json())?.items || [];
      if (![429, 502, 503, 504].includes(r.status)) return [];
    } catch { /* one retry */ }
    await new Promise(res => setTimeout(res, 800));
  }
  return [];
}

// Request 206: the web engines return a different set of Mako links every time
// (sometimes no Mako episode at all). Mako's own public programme page lists the
// episodes with their number and date, so when a programme is known (named by a
// Mako link the engines found, or by the Hebrew name below) its season page is
// read directly: "פרק 5@16.12.26" gives the episode number and the creation date.
const MAKO_PROGRAMS = { 'ארץ נהדרת': ['mako-vod-keshet', 'eretz_nehederet'] };
export async function makoEpisodes(q, list = [], { fetchImpl = fetch, timeoutMs = 7000 } = {}) {
  try {
    const progs = new Map();
    for (const [name, v] of Object.entries(MAKO_PROGRAMS)) if (String(q).includes(name)) progs.set(v[1], v);
    for (const c of list) { const m = String(c.url || '').match(/^https:\/\/(?:www\.)?mako\.co\.il\/(mako-vod-[\w-]+)\/([a-z][a-z0-9_]*?)(?:-s\d+)?(?:\/|\?|$)/i); if (m) progs.set(m[2], [m[1], m[2]]); }
    // The programme page of the central edition is "main-newscast-<year>" (seen in the live log); this year's and last year's.
    if (/המהדורה המרכזית|מהדורה מרכזית|מהדורת החדשות|חדשות 12|ערוץ 12/.test(String(q)) && !/ערוץ (?:13|14|16)|רשת 13|כאן|i24|אי 24/.test(String(q))) {
      const y = new Date().getFullYear(); for (const yy of [y, y - 1]) progs.set('main-newscast-' + yy, ['mako-vod-channel2-news', 'main-newscast-' + yy]);
    }
    // 29.12 (owner 298): the central edition of channel 12 - Mako's own news page names the programme, read live.
    if (/המהדורה המרכזית|מהדורה מרכזית|מהדורת החדשות|חדשות 12|ערוץ 12/.test(String(q)) && !progs.size) {
      for (const page of ['mako-vod-channel2-news', 'news-channel12']) {
        try {
          const r = await fetchImpl('https://www.mako.co.il/' + page + '?platform=mobileApp', { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
          if (!r.ok) continue;
          const j = await r.json(), found = [];
          const w = o => { if (!o || typeof o !== 'object') return; const pu = typeof o.pageUrl === 'string' ? o.pageUrl : (typeof o.url === 'string' ? o.url.replace(/^https:\/\/www\.mako\.co\.il/, '') : '');
            const m = pu.match(/^\/(mako-vod-[\w-]+)\/([a-z][\w-]*?)(?:-s\d+)?(?:\/|\?|$)/i);
            if (m && /מהדורה|חדשות/.test(String(o.title || o.channelName || ''))) found.push([m[1], m[2]]);
            for (const k in o) w(o[k]); };
          w(j?.root || j);
          for (const [a, b] of found) progs.set(b, [a, b]);
          if (progs.size) break;
        } catch { /* next page */ }
      }
    }
    const season = String(q).match(/עונה\s*(\d+)/)?.[1], epNo = String(q).match(/פרק\s*(\d+)/)?.[1];
    const out = [];
    for (const [ch, slug] of [...progs.values()].slice(0, 2)) {
      const url = 'https://www.mako.co.il/' + ch + '/' + slug + (season ? '-s' + season : '') + '?platform=mobileApp';
      const r = await fetchImpl(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) continue;
      const j = await r.json(), d = j?.root || j;
      const prog = String(d?.channelName || '').trim();
      const seen = new Set();
      const walk = o => { if (!o || typeof o !== 'object') return; if (typeof o.pageUrl === 'string' && /\/(?:VOD|Video)-[\w-]+\.htm$/.test(o.pageUrl) && o.title && !seen.has(o.pageUrl)) {
        seen.add(o.pageUrl);
        const [ep, dt] = String(o.extraInfo || '').split('@'), dm = String(dt || '').match(/^(\d\d)\.(\d\d)\.(\d\d)$/);
        out.push({ url: 'https://www.mako.co.il' + o.pageUrl, title: String(o.title).trim() + (ep ? ' - ' + ep : '') + (season ? ' עונה ' + season : ''), snippet: prog + ' ' + slug.replace(/_/g, ' '), site: 'mako.co.il', source: 'mako', image: o.pics?.[0]?.picUrl || null,
          uploadDate: dm ? '20' + dm[3] + dm[2] + dm[1] : null, boost: epNo && new RegExp('^פרק\\s*' + epNo + '$').test(ep || '') ? 1 : 0 }); }
        for (const k in o) walk(o[k]); };
      walk(d);
    }
    return out.sort((a, b) => b.boost - a.boost).slice(0, 14);
  } catch { return []; }
}

// 29.12 (owner: "the main edition of every channel, newest to oldest, by the site's name"): Kan's program
// pages list their episodes ("program-grid-card" links with an aria-label "<name> | 28.12.2026"). The
// program is the one a Kan link of the engines points at (/p-11544/...), or a known name below.
const KAN_PROGRAMS = [[/מהדורת כאן חדשות|המהדורה המרכזית|מהדורה מרכזית|מהדורת החדשות/, 'kan-actual/p-11544']];
export async function kanEpisodes(q, list = [], { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  try {
    const progs = new Set();
    for (const [re, path] of KAN_PROGRAMS) if (re.test(String(q))) progs.add(path);
    for (const c of list) { const m = String(c.url || '').match(/^https:\/\/(?:www\.)?kan\.org\.il\/content\/kan\/([\w-]+\/p-\d+)\//i); if (m) progs.add(m[1]); }
    const out = [];
    for (const path of [...progs].slice(0, 3)) {
      const r = await fetchImpl('https://www.kan.org.il/content/kan/' + path + '/', { headers: { 'user-agent': UA, accept: 'text/html' }, signal: AbortSignal.timeout(timeoutMs) }).catch(() => null);
      if (!r?.ok) continue;
      const html = await r.text(), seen = new Set();
      for (const m of html.matchAll(/href="(\/content\/kan\/[\w-]+\/p-\d+\/\d+\/?)"[^>]*aria-label="([^"]+)"/g)) {
        const url = 'https://www.kan.org.il' + m[1]; if (seen.has(url)) continue; seen.add(url);
        const title = m[2].replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
        const d = title.match(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})/);
        const y = d ? (d[3].length === 2 ? '20' + d[3] : d[3]) : null;
        out.push({ url, title, snippet: title, site: 'kan.org.il', source: 'kan', uploadDate: d ? y + d[2].padStart(2, '0') + d[1].padStart(2, '0') : null });
      }
    }
    return out.sort((a, b) => String(b.uploadDate || '').localeCompare(String(a.uploadDate || ''))).slice(0, 20);
  } catch { return []; }
}

// 29.12 (owner: "search the channels on OUR server, not by paid engines"): when a site is named, its own pages
// are read here on the server - its own search page or its archive / front page - and every link whose text
// has the words is a candidate (newest first by the date in it). Free, no monthly limit, no other engine.
const SITE_PAGES = {
  '103fm.maariv.co.il': ['https://103fm.maariv.co.il/', 'https://103fm.maariv.co.il/archive/archivemedia.aspx'],
  'now14.co.il': ['https://www.c14.co.il/?s={q}'], 'c14.co.il': ['https://www.c14.co.il/?s={q}'],
  'gly.co.il': ['https://www.gly.co.il/programs', 'https://www.gly.co.il/podcasts', 'https://www.gly.co.il/'],
  'kol-barama.co.il': ['https://www.kol-barama.co.il/?s={q}', 'https://www.kol-barama.co.il/'],
  '13tv.co.il': ['https://13tv.co.il/'],
  'i24news.tv': ['https://www.i24news.co.il/videos'],
  'kol-play.co.il': ['https://www.kol-play.co.il/'], '93fm.co.il': ['https://www.93fm.co.il/?s={q}'],
};
const STOP = new Set(['של', 'את', 'עם', 'על', 'מה', 'זה', 'גם', 'או', 'אני', 'תוכנית', 'תכנית', 'האחרונה', 'החדשה', 'מלאה', 'המלאה']);
const sWords = q => String(q).replace(/["'״׳.,:;!?()]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !STOP.has(w)); // 29.12: the word stays whole ("שיעור" was sent to the site as "יעור")
const textOf = h => String(h).replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
export function linksFromPage(html, pageUrl, host, q) {
  const ws = sWords(q), out = new Map();
  for (const m of String(html).matchAll(/<a\b([^>]*)>([\s\S]{0,600}?)<\/a>/gi)) {
    const attrs = m[1], href = (attrs.match(/href\s*=\s*"([^"]+)"/i) || attrs.match(/href\s*=\s*'([^']+)'/i) || [])[1];
    if (!href || /^(?:#|javascript:|mailto:)/i.test(href)) continue;
    let url; try { url = new URL(href.replace(/&amp;/g, '&'), pageUrl).href; } catch { continue; }
    if (!sameHost(hostOf(url), host) && !(host === 'now14.co.il' && /c14\.co\.il$/.test(hostOf(url)))) continue;
    const label = (attrs.match(/(?:aria-label|title)\s*=\s*"([^"]{3,200})"/i) || [])[1] || '';
    const title = textOf(label || m[2]).slice(0, 160);
    if (title.length < 4) continue;
    const t = ' ' + title + ' ', score = ws.length ? ws.filter(w => wordIn(w, t)).length : 1; // only general words ("תוכנית"): every programme
    if (!score || (ws.length >= 3 && score < 2)) continue;
    const d = title.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/);
    const y = d ? (d[3].length === 2 ? '20' + d[3] : d[3]) : null;
    const prev = out.get(url);
    if (!prev || prev.score < score) out.set(url, { url, title, snippet: title, site: host, source: 'sitepage', score, uploadDate: d ? y + d[2].padStart(2, '0') + d[1].padStart(2, '0') : null });
  }
  return [...out.values()];
}
// The words that name the site itself are not search words ("... ברדיו 103" -> the program words only).
const SITE_NAME_RE = /(?:^|\s)[בומ]?[-־]?(?:כאן 11|כאן חדשות|רשת ב|כאן ב|ערוץ 12|חדשות 12|קשת 12|רשת 12|מאקו|ערוץ 13|חדשות 13|רשת 13|ערוץ 14|עכשיו 14|חדשות 14|אי 24 ניוז|אי 24|24 ניוז|i24news|i24|גלי צה"ל|גלי צהל|גלצ|רדיו גלי ישראל|גלי ישראל|רדיו 103|103 אף אם|103fm|רדיו קול ברמה|קול ברמה)(?=\s|$)/gi;
export async function sitePageCandidates(q0, host, { fetchImpl = fetch, timeoutMs = 12000 } = {}) {
  const pages = SITE_PAGES[host]; if (!pages) return [];
  const q = String(q0).replace(SITE_NAME_RE, ' ').replace(/\s+/g, ' ').trim() || q0;
  const ws = sWords(q).join(' ');
  const all = [];
  await Promise.all(pages.map(async tpl => {
    const u = tpl.replace('{q}', encodeURIComponent(ws));
    try {
      const r = await fetchImpl(u, { headers: { 'user-agent': UA, accept: 'text/html', 'accept-language': 'he-IL,he;q=0.9' }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) return;
      all.push(...linksFromPage(await r.text(), r.url || u, host, q));
    } catch {}
  }));
  const seen = new Set();
  return all.filter(c => !seen.has(c.url) && (seen.add(c.url), true))
    .sort((a, b) => (b.score - a.score) || String(b.uploadDate || '').localeCompare(String(a.uploadDate || ''))).slice(0, 25).map(({ score, ...c }) => c);
}

// Request 206 (live log: the Mako link was resolved at once, then the download
// tool spent the other 20 s probing the playlist on a server with load 11 and the
// link was dropped as "timeout"). A plain HLS playlist is read with two quick
// HTTP requests instead: variant list -> first variant -> sum of segment lengths.
export async function hlsQuickInfo(url, { headers = {}, timeoutMs = 8000, fetchImpl = fetch } = {}) {
  try {
    const until = Date.now() + timeoutMs;
    const get = async u => { const r = await fetchImpl(u, { headers, signal: AbortSignal.timeout(Math.max(1, until - Date.now())) }); if (!r.ok) throw Error('HTTP ' + r.status); return r.text(); };
    let text = await get(url), base = url, hasVideo = /RESOLUTION=|avc1|hvc1/i.test(text);
    if (!text.startsWith('#EXTM3U')) return null;
    if (/#EXT-X-STREAM-INF/.test(text)) {
      const lines = text.split(/\r?\n/); const i = lines.findIndex(l => l.startsWith('#EXT-X-STREAM-INF'));
      const next = lines.slice(i + 1).find(l => l && !l.startsWith('#'));
      if (!next) return null;
      base = new URL(next, url).href; text = await get(base);
    }
    const live = /#EXTINF/i.test(text) && !/#EXT-X-ENDLIST/i.test(text) && !/#EXT-X-PLAYLIST-TYPE:\s*VOD/i.test(text);
    const dur = [...text.matchAll(/#EXTINF:([\d.]+)/g)].reduce((a, m) => a + Number(m[1]), 0);
    if (!(dur > 0)) return null;
    return { duration: Math.round(dur), hasVideo, ...(live ? { live: true } : {}) };
  } catch { return null; }
}

function probe(url, { bin = ytdlpPath(), impersonate = false, timeoutMs = 30000, referer = null, httpHeaders = null } = {}) {
  return new Promise(resolve => {
    const args = ['--no-warnings', '--ignore-config', '--no-cache-dir', '--dump-single-json', '--no-playlist', '--playlist-items', '1', '--socket-timeout', '10', '--retries', '0', '--extractor-retries', '0', ...(impersonate ? ['--impersonate', 'chrome'] : []), ...mediaHeaderArgs(httpHeaders), ...(referer ? ['--referer', referer] : []), '--', url];
    const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PATH: (process.env.PATH || '') + ':/usr/local/bin:/usr/bin' } });
    let out = '', err = '';
    const t = setTimeout(() => { p.kill('SIGKILL'); resolve({ ok: false, err: 'timeout' }); }, timeoutMs);
    p.stdout.on('data', d => { out += d; if (out.length > 20e6) p.kill('SIGKILL'); });
    p.stderr.on('data', d => { err = (err + d).slice(-1500); });
    p.on('error', e => { clearTimeout(t); resolve({ ok: false, err: e.message }); });
    p.on('close', code => {
      clearTimeout(t);
      if (code !== 0) return resolve({ ok: false, err: err.trim().split('\n').pop() || 'exit ' + code });
      try { resolve({ ok: true, info: JSON.parse(out) }); } catch { resolve({ ok: false, err: 'bad answer' }); }
    });
  });
}

// A page the downloader does not know: its own HTML is read for the media it
// plays (og:video/og:audio, <audio>/<video>/<source>, direct .mp3/.mp4/.m3u8
// links, a YouTube player inside it). Returns {media, title, image} or {youtube}.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
export function mediaInHtml(html, pageUrl) {
  const abs = u => { try { return new URL(String(u).replace(/&amp;/g, '&').trim(), pageUrl).href; } catch { return null; } };
  const meta = name => (html.match(new RegExp('<meta[^>]+(?:property|name)=["\']' + name + '["\'][^>]+content=["\']([^"\']+)', 'i')) ||
    html.match(new RegExp('<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\']' + name + '["\']', 'i')) || [])[1] || null;
  const title = (meta('og:title') || (html.match(/<title[^>]*>([^<]{2,200})<\/title>/i) || [])[1] || '').replace(/\s+/g, ' ').trim() || null;
  const image = meta('og:image') ? abs(meta('og:image')) : null;
  const found = [];
  // VideoObject is often nested in a TVEpisode or @graph. Parse JSON rather
  // than treating an embedded player URL as the media itself.
  const visit = value => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    const types = [].concat(value['@type'] || []);
    if (types.some(t => /^(?:VideoObject|AudioObject)$/.test(t)) && typeof value.contentUrl === 'string') {
      found.push(abs(value.contentUrl));
    }
    for (const child of Object.values(value)) if (child && typeof child === 'object') visit(child);
  };
  for (const script of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    try { visit(JSON.parse(script[1])); } catch { /* other metadata remains usable */ }
  }
  for (const n of ['og:video:secure_url', 'og:video:url', 'og:video', 'og:audio:secure_url', 'og:audio', 'twitter:player:stream']) { const v = meta(n); if (v) found.push(abs(v)); }
  for (const m of html.matchAll(/<(?:audio|video|source)[^>]+src=["']([^"']+)["']/gi)) found.push(abs(m[1]));
  for (const m of html.matchAll(/["'(=]((?:https?:)?\/\/[^"'()\s<>]+?\.(?:mp3|m4a|aac|ogg|opus|wav|flac|mp4|m4v|webm|m3u8|mpd|ism)(?:\?[^"'()\s<>]*)?)["')\s]/gi)) found.push(abs(m[1]));
  const media = [...new Set(found.filter(u => u && /^https?:/i.test(u) && !/\.(?:jpg|jpeg|png|gif|svg|webp)(?:\?|$)/i.test(u) && !/(?:^|\.|\/\/)(?:www\.)?soundhelix\.com\//i.test(u)))]; // SoundHelix: a player's demo song, never the programme
  if (media.length) return { media: media[0], mediaUrls: media.slice(0, 6), title, image };
  const yt = html.match(/(?:youtube(?:-nocookie)?\.com\/embed\/|youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  if (yt) return { youtube: 'https://www.youtube.com/watch?v=' + yt[1], title };
  return null;
}
export async function scanPage(url, { fetchImpl = fetch, timeoutMs = 12000, depth = 0 } = {}) {
  try {
    const r = await fetchImpl(url, { headers: { 'user-agent': UA, 'accept-language': 'he,en;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok || !/html/i.test(r.headers.get('content-type') || '')) return null;
    const html = (await r.text()).slice(0, 3e6);
    const own = mediaInHtml(html, r.url || url);
    if (own || depth) return own;
    // 29.12 (Radio 103): the player sits in a frame of the same site - the frame's page is read too.
    const base = (h => h.split('.').slice(-3).join('.'))(new URL(r.url || url).hostname);
    const frames = [...html.matchAll(/<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map(m => { try { return new URL(m[1].replace(/&amp;/g, '&'), r.url || url).href; } catch { return null; } }).filter(u => u && new URL(u).hostname.endsWith(base)).slice(0, 2);
    const page = html.match(/property=["']og:title["'][^>]*content=["']([^"']+)/i)?.[1] || null;
    for (const f of frames) { const m = await scanPage(f, { fetchImpl, timeoutMs: Math.min(6000, timeoutMs), depth: 1 }); if (m?.media) return { ...m, title: page || m.title }; }
    return null;
  } catch { return null; }
}

// Some HLS/DASH playlists omit CODECS, so yt-dlp cannot label their tracks.
// Ask ffprobe about the real stream instead of discarding it or guessing.
export function probeMediaStreams(url, { timeoutMs = 8000, headers = {}, cookie = null, bin = process.env.FFPROBE_PATH || 'ffprobe' } = {}) {
  return new Promise(resolve => {
    const context = Object.entries({ ...mediaRequestHeaders(headers), ...(cookie && !/[\r\n]/.test(cookie) ? { Cookie: cookie } : {}) }).map(([k, v]) => k + ': ' + v + '\r\n').join('');
    const p = spawn(bin, ['-v', 'error', '-analyzeduration', '2000000', '-probesize', '1000000', ...(context ? ['-headers', context] : []), '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', url], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    const timer = setTimeout(() => { p.kill('SIGKILL'); resolve(null); }, Math.max(1, timeoutMs));
    p.stdout.on('data', d => { out += d; if (out.length > 100000) p.kill('SIGKILL'); });
    p.on('error', () => { clearTimeout(timer); resolve(null); });
    p.on('close', code => { clearTimeout(timer); try { resolve(code === 0 ? JSON.parse(out) : null); } catch { resolve(null); } });
  });
}

// The browser engine (browser-media.js): the page opened in a real browser
// and its player started; the media it requests becomes the item.
export async function viaBrowser(c, opts = {}) {
  // Owner (request 203, live logs 21.12): one link took 32-43 s of the search
  // budget - plain probe, then streamlink (15 s), then a queued browser page
  // (25 s), then up to 4 stream probes (10 s each) - so the first five links
  // (TikTok/Facebook/Walla) ate the whole minute and Mako was never reached.
  // Every stage now shares the caller's deadline.
  const deadline = Math.min(opts.browserDeadline ?? Infinity, opts.deadline ?? Infinity);
  const left = () => deadline - Date.now();
  // Streamlink's site plugins first (quick), then the page in a real browser.
  const sl = (opts.streamlinkOn ?? !!streamlinkPath()) && left() > 3000
    ? await (opts.streamlink || streamlinkResolve)(c.url, { timeoutMs: Math.max(1000, Math.min(15000, left())) }).catch(() => null) : null;
  const s = sl ? { media: [{ url: sl.url, headers: sl.headers, cookie: null }], title: null, image: null, durationSec: null }
    : (opts.browserOn ?? browserAvailable()) && left() > 3000 ? await (opts.sniff || sniffPage)(c.url, { timeoutMs: Math.min(opts.browserMs ?? 25000, left()), deadline, first: true }) : null;
  // 10.12 (owner: a 47-minute Hidabroot lecture was offered as "38 seconds"):
  // the page also played a short clip (a pre-roll) - every media the page
  // played is measured (up to 4) and the longest recording is the item; a live
  // broadcast is taken as soon as it is found.
  let best = null;
  for (const m of (s?.media || []).slice(0, 4)) {
    if (YT.test(m.url)) continue;
    if (left() <= 1000) break; // the link's time is up (request 203)
    const tracks = await (opts.probeStreams || probeMediaStreams)(m.url, { timeoutMs: Math.min(10000, Math.max(1000, left())), headers: m.headers, cookie: m.cookie });
    const streams = tracks?.streams || [];
    const hasAudio = streams.some(x => x.codec_type === 'audio'), hasVideo = streams.some(x => x.codec_type === 'video');
    if (!hasAudio) continue; // the phone needs sound
    const live = await (opts.isLive || hlsIsLive)(m.url, { headers: m.headers, cookie: m.cookie });
    const dur = live ? null : Number(tracks?.format?.duration) || Number(s.durationSec) || null;
    if (!live && dur && dur < 5) continue;
    if (live) { best = { m, live, dur, hasAudio, hasVideo }; break; }
    // Same recording as a playlist and as one big file: the playlist (its
    // sound alone can be taken - a 47-minute lecture was a 525 MB mp4).
    const same = best && dur && best.dur && Math.abs(dur - best.dur) <= Math.max(5, best.dur * 0.05);
    if (same && /\.m3u8/i.test(m.url) && !/\.m3u8/i.test(best.m.url)) { best = { m, live, dur, hasAudio, hasVideo }; continue; }
    if (!best || (!same && (dur || 0) > (best.dur || 0))) best = { m, live, dur, hasAudio, hasVideo };
  }
  if (!best) return null;
  const { m, live, dur, hasAudio, hasVideo } = best;
  const item = {
    url: m.url, page: c.url, referer: m.headers?.Referer || c.url, browser: true,
    title: pickTitle(s.title, c.title) || hostOf(c.url),
    site: hostOf(c.url) || c.site, siteName: null, uploader: c.source || null, description: String(c.snippet || '').slice(0, 4000),
    thumbnail: s.image || c.image || null, durationSec: live ? null : dur, uploadDate: null, views: null, tags: null,
    hasVideo: live ? false : hasVideo, hasAudio, impersonate: false, live, httpHeaders: mediaRequestHeaders(m.headers),
  };
  return { ...item, id: registerWebItem(item) };
}

// One link -> a playable item, a YouTube link ({youtube}), or null.
// A search result that is a Google redirect ("google.com/url?q=...") is the
// page it points to (the site is then named correctly too).
// 23.11: a page or file "title" that is not a name (a block page, "index",
// a bare file name, a date) gives way to the title the search showed.
const NOT_A_TITLE = /^(?:index(?:\s.*)?|untitled|video|audio|watch|player|embed|stream|playlist|master|default|home|\d[\d\s:./-]*)$|block page|access denied|just a moment|attention required|are you a robot|captcha|403 forbidden|404|not found|error/i;
export function pickTitle(...titles) {
  const ok = titles.map(t => String(t || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  return (ok.find(t => !NOT_A_TITLE.test(t) && !/^[\w.-]+\.(?:m3u8|mpd|mp4|mp3|m4a|ts|aac)$/i.test(t)) || ok[0] || '').slice(0, 200);
}

export function unwrapRedirect(url) {
  try {
    const u = new URL(url);
    if (/(^|\.)google\.[a-z.]+$/i.test(u.hostname) && /^\/url$/i.test(u.pathname)) {
      const t = u.searchParams.get('q') || u.searchParams.get('url');
      if (t && /^https?:\/\//i.test(t)) return t;
    }
  } catch {}
  return url;
}

// Live or recorded: a playlist without #EXT-X-ENDLIST is a live broadcast.
export async function hlsIsLive(url, { headers = {}, cookie = null, fetchImpl = fetch } = {}) {
  const h = { ...mediaRequestHeaders(headers), ...(cookie ? { Cookie: cookie } : {}) };
  // DASH (.mpd, Redge's .livx): a manifest of type "dynamic" is live.
  if (/\.(?:mpd|livx)(?:[?#]|$)|\/manifest/i.test(url)) {
    try { const x = await (await fetchImpl(url, { headers: h, signal: AbortSignal.timeout(8000) })).text(); return /<MPD[^>]*type=["']dynamic/i.test(x) || /IsLive=["']TRUE/i.test(x); } catch { return /\.livx/i.test(url); }
  }
  if (!/\.m3u8/i.test(url)) return false;
  try {
    let text = await (await fetchImpl(url, { headers: h, signal: AbortSignal.timeout(8000) })).text();
    if (/#EXT-X-STREAM-INF/i.test(text)) {
      const line = text.split(/\r?\n/).find((l, i, a) => l && !l.startsWith('#') && /#EXT-X-STREAM-INF/i.test(a[i - 1] || ''));
      if (!line) return false;
      text = await (await fetchImpl(new URL(line.trim(), url).href, { headers: h, signal: AbortSignal.timeout(8000) })).text();
    }
    return /#EXTINF/i.test(text) && !/#EXT-X-ENDLIST/i.test(text) && !/#EXT-X-PLAYLIST-TYPE:\s*VOD/i.test(text);
  } catch { return false; }
}

// Google's own redirect links (e.g. vertexaisearch...grounding-api-redirect):
// the real page address, so the site is named and opened directly.
export async function followGoogleRedirect(url, { fetchImpl = fetch } = {}) {
  try {
    if (!/(^|\.)google(?:apis)?\.com$/i.test(new URL(url).hostname)) return url;
    const r = await fetchImpl(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0' } });
    try { await r.body?.cancel(); } catch {}
    let end = r.url && /^https?:\/\//i.test(r.url) ? r.url : url;
    // A page that forwards by itself in its HTML (no 302).
    if (/(^|\.)google(?:apis)?\.com$/i.test(new URL(end).hostname)) {
      const r2 = await fetchImpl(end, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0' } }).catch(() => null);
      const html = r2 ? (await r2.text().catch(() => '')).slice(0, 20000) : '';
      const m = html.match(/(?:http-equiv=["']?refresh["']?[^>]*url=|window\.location(?:\.href)?\s*=\s*["']|<a [^>]*href=["'])(https?:\/\/[^"'<> ]+)/i);
      if (m && !/google\./i.test(new URL(m[1].replace(/&amp;/g, '&')).hostname)) end = m[1].replace(/&amp;/g, '&');
    }
    return end;
  } catch { return url; }
}

export const BROWSER_FIRST = /^https?:\/\/(?:www\.)?hidabroot\.org\/video\/\d+/i;

// Request 214 (live logs): a Hidabroot kids film page ("חבורת תרי"ג | מופע
// בין הזמנים") was checked like any other page - the download tool spent
// 15 s probing the page, then the rest of the link's time probing the file
// it plays, and the link was dropped as a "timeout" although the page's own
// player gives the file directly (<video src="/movies/item/...">). These
// pages are read from their own HTML first, and a direct file is verified
// with ffprobe (seconds), with the download tool only as a fallback.
export const SCAN_FIRST = /^https?:\/\/(?:www\.)?kids\.hidabroot\.org\/(?:movie|movies\/item|series\/item)\/\d+/i;
const DIRECT_FILE = /\.(?:mp4|m4v|mov|webm|mp3|m4a|aac|ogg|opus|wav|flac)(?:[?#]|$)/i;

export async function inspectLink(c0, opts = {}) {
  // One deadline for the whole link (request 203): the plain probe, the
  // browser rescue and the stream checks share opts.timeoutMs instead of
  // each starting a fresh clock.
  const deadline = Date.now() + Math.max(1, opts.timeoutMs ?? 30000);
  const browserOpts = o => ({ ...o, deadline: Math.min(o.deadline ?? Infinity, o.browserDeadline ?? Infinity, deadline), browserDeadline: Math.min(o.browserDeadline ?? Infinity, deadline) });
  const c = { ...c0, url: await (opts.followRedirect || followGoogleRedirect)(unwrapRedirect(c0.url)) };
  if (c.url !== c0.url) { c.site = hostOf(c.url); c.source = c.source && /google/i.test(c.source) ? null : c.source; }
  // Telegram public posts by their own preview page (21.11).
  if (telegramParts(c.url)) {
    const tg = await (opts.telegram || telegramResolve)(c.url).catch(() => null);
    if (tg?.media) {
      const item = { url: tg.media, page: tg.page, referer: 'https://t.me/', title: tg.title || c.title || 'Telegram', site: 't.me', siteName: 'טלגרם',
        uploader: tg.uploader, description: tg.description || c.snippet || '', thumbnail: tg.thumbnail, durationSec: tg.durationSec, uploadDate: tg.uploadDate,
        views: null, tags: null, hasVideo: tg.hasVideo, hasAudio: true, impersonate: false, live: false, httpHeaders: {} };
      return { ...item, id: registerWebItem(item) };
    }
  }
  // 23.12 (live check: every podcast episode was dropped as "timeout"): an episode from the podcast
  // directory already has its own recording address, length and title - it is an item at once.
  if (c0.source === 'podcast' && /^https?:\/\//.test(c0.url || '')) {
    const item = { url: c0.url, page: c0.page || null, title: c0.title || 'פרק', site: 'podcast', siteName: c0.siteLabel || 'פודקאסט', uploader: c0.podcast || null,
      description: c0.snippet || '', thumbnail: c0.image || null, durationSec: c0.durationSec || null, uploadDate: c0.date || null,
      views: null, tags: null, hasVideo: false, hasAudio: true, impersonate: false, live: false, httpHeaders: {}, siteLabel: c0.siteLabel || null };
    return { ...item, id: registerWebItem(item) };
  }
  // 11.12 (owner, verified on the server): Hidabroot's single video pages are
  // read fastest through the browser (8 s against 18 s by the download tool,
  // which held the search's few workers); they go to the browser first.
  if ((opts.browserOn ?? browserAvailable()) && BROWSER_FIRST.test(c.url)) {
    const b = await viaBrowser(c, browserOpts(opts)).catch(() => null);
    if (b) return b;
  }
  // 29.12: a programme page of a channel (13, 14, 16, i24): its own reader, which never takes the live channel.
  if (channelOf(hostOf(c.url)) && !opts.probe) {
    const ch = await (opts.channelPage || resolveChannelPage)(c.url, { timeoutMs: Math.max(8000, deadline - Date.now() - 500) }).catch(() => null);
    if (ch) {
      const item = { url: ch.url, page: c.url, channelPage: c.url, asVod: !!ch.asVod, referer: ch.headers?.Referer || c.url, title: c.title || ch.title || hostOf(c.url), site: hostOf(c.url), siteName: null, uploader: null, description: c.snippet || '', thumbnail: ch.image || c.image || null,
        durationSec: ch.duration, uploadDate: c.uploadDate || null, views: null, tags: null, hasVideo: true, hasAudio: true, impersonate: false, live: false, httpHeaders: ch.headers || {} };
      return { ...item, id: registerWebItem(item) };
    }
    if (c.source === 'channel') { opts.onFailure?.({ reason: 'unsupported' }); return null; }
  }
  let failure = null;
  // 11.12 (owner, JDN music pages: the download tool used the whole 40 s and
  // the browser, which opens the page in 25 s, got no time): with a browser at
  // hand, the download tool gets at most 22 s, the rest is the browser's.
  const browserOn = opts.browserOn ?? browserAvailable();
  const plainMs = browserOn ? Math.min(opts.timeoutMs ?? 30000, 22000) : opts.timeoutMs;
  const r = await inspectLinkPlain(c, { ...opts, ...(plainMs ? { timeoutMs: plainMs } : {}), onFailure: f => { failure = f; } });
  trace(opts, 'plain done', { found: !!r });
  if (r) return r;
  // Nothing the downloader could read: the page in a real browser (18.11) -
  // only while this link still has time left (request 203).
  const b = Date.now() < deadline - 3000 ? await viaBrowser(c, browserOpts(opts)).catch(() => null) : null;
  trace(opts, 'browser done', { found: !!b });
  if (b) return b;
  if (failure) opts.onFailure?.(failure);
  return null;
}

// 11.12: an optional step log (the /web-inspect check shows where the time went).
const trace = (opts, step, data = {}) => { if (Array.isArray(opts?.trace)) opts.trace.push({ step, at: Date.now() - (opts.traceStart || 0), ...data }); };
async function inspectLinkPlain(c, opts = {}) {
  // One deadline includes extraction, browser-transport retry and page scan.
  // Previously each retry received a fresh 30 seconds, overrunning the call.
  const until = Date.now() + (opts.timeoutMs ?? 30000);
  const remaining = () => Math.max(0, until - Date.now());
  const runProbe = (url, extra = {}) => remaining() > 0
    ? (opts.probe || probe)(url, { ...opts, ...extra, timeoutMs: Math.min(remaining(), extra.capMs ?? Infinity) })
    : Promise.resolve({ ok: false, err: 'timeout' });
  const unavailable = result => {
    opts.onFailure?.({ reason: /403|401|forbidden|access denied|captcha|challenge/i.test(result?.err || '') ? 'access_denied' : /timeout/i.test(result?.err || '') ? 'timeout' : 'unsupported' });
    return null;
  };
  const resolved = isMakoEpisode(c.url) ? await (opts.resolveMako || resolveMakoPublic)(c.url, { timeoutMs: Math.min(15000, remaining()), ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}) }) : null;
  if (resolved) { try { console.info('[WEB_MEDIA] mako resolve', { media: !!resolved.media, reason: resolved.reason || null, ms: Date.now() - (opts.traceStart || Date.now()) }); } catch {} }
  if (resolved?.reason === 'access_denied' && !resolved.media) return unavailable({ err: 'access denied' });
  // 11.12 (owner, verified on the server: a music page on JDN held the whole
  // 45 s in the download tool): the page's own HTML is read at the same time,
  // and the download tool gets at most 15 s on the page itself, so a page with
  // a plain player or a YouTube embed is answered in seconds.
  // Request 214: SCAN_FIRST pages (Hidabroot kids films) are read from their
  // HTML first; when the page itself names the file it plays, the 15 s page
  // probe is skipped and the file is verified directly below.
  const scanFirst = !resolved?.media && SCAN_FIRST.test(c.url);
  const scanned = scanFirst && remaining() > 0 ? await (opts.scan || scanPage)(c.url, { timeoutMs: Math.min(12000, remaining()) }).catch(() => null) : null;
  if (scanned) trace(opts, 'scan first page', { media: scanned.media ? String(scanned.media).replace(/[?#].*/, '').slice(0, 160) : null, youtube: scanned.youtube || null });
  if (scanned?.youtube) return { youtube: scanned.youtube, title: scanned.title || c.title };
  const early = !resolved?.media && !scanFirst && !opts.scan && !opts.probe ? scanPage(c.url, { timeoutMs: Math.min(12000, remaining()) }).catch(() => null) : null;
  let r = resolved?.media ? { ok: false, err: 'resolved public source' } : scanned?.media ? { ok: false, err: 'scan first' } : await runProbe(c.url, { capMs: opts.firstProbeMs ?? 15000 }), impersonate = false;
  trace(opts, 'probe page', { ok: !!r.ok, err: String(r.err || '').slice(0, 160) });
  if (!r.ok && /403|cloudflare|captcha|forbidden|challenge/i.test(r.err || '')) { r = await runProbe(c.url, { ...opts, impersonate: true, capMs: 12000 }); impersonate = true; trace(opts, 'probe page impersonate', { ok: !!r.ok, err: String(r.err || '').slice(0, 160) }); }
  let page = null;
  if (!r.ok || r.info?.extractor_key === 'Generic' && !(Number(r.info?.duration) > 0) && !(r.info?.formats || []).length) {
    // Deeper: the page's own HTML (owner, 18.11: "scan every page").
    const sc = resolved?.media ? resolved : scanFirst ? scanned : early ? await early : remaining() > 0 ? await (opts.scan || scanPage)(c.url, { timeoutMs: Math.min(12000, remaining()) }) : null;
    trace(opts, 'page html', { media: (sc?.mediaUrls || (sc?.media ? [sc.media] : [])).map(u => String(u).replace(/[?#].*/, '').slice(0, 160)), youtube: sc?.youtube || null });
    if (sc?.youtube) return { youtube: sc.youtube, title: sc.title || c.title };
    if (!sc?.media) return unavailable(r);
    page = { url: c.url, title: sc.title, image: sc.image, httpHeaders: sc.httpHeaders };
    // An advert or embedded player may appear before the actual file. Try a
    // small bounded set, retaining the same deadline and page Referer.
    for (const media of (sc.mediaUrls || [sc.media]).slice(0, 6)) {
      const quick = resolved?.media && /\.m3u8/i.test(media) ? await (opts.hlsInfo || hlsQuickInfo)(media, { headers: sc.httpHeaders, timeoutMs: Math.max(1500, Math.min(8000, remaining())), ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}) }) : null;
      if (quick) { r = { ok: true, info: { webpage_url: media, url: media, title: sc.title || '', extractor_key: 'Mako', duration: quick.live ? null : quick.duration, is_live: !!quick.live, upload_date: c.uploadDate || null, ext: 'mp4', formats: [{ url: media, vcodec: quick.hasVideo ? 'avc1' : 'none', acodec: 'mp4a' }], http_headers: sc.httpHeaders } }; trace(opts, 'probe media', { media: 'hls quick', ok: true }); break; }
      // Request 214: a direct file the page itself plays (a .mp4/.mp3/... or
      // a Hidabroot kids "/movies/item/<id>" file) is verified with ffprobe
      // first - seconds, against the download tool's long probe of a
      // multi-GB file, which timed out on the loaded server and dropped
      // good links as "timeout". No sound heard -> the download tool below.
      if ((DIRECT_FILE.test(media) || /\/movies\/item\/\d+/i.test(media)) && remaining() > 1500) {
        const tracks = await (opts.probeStreams || probeMediaStreams)(media, { timeoutMs: Math.max(1500, Math.min(8000, remaining())), headers: { ...(sc.httpHeaders || {}), Referer: sc.httpHeaders?.Referer || c.url } }).catch(() => null);
        const streams = tracks?.streams || [];
        if (streams.some(x => x.codec_type === 'audio')) {
          const hasV = streams.some(x => x.codec_type === 'video');
          r = { ok: true, info: { webpage_url: media, url: media, title: sc.title || '', extractor_key: 'Generic', duration: Number(tracks?.format?.duration) || null, upload_date: c.uploadDate || null, ext: 'mp4', formats: [{ url: media, vcodec: hasV ? 'avc1' : 'none', acodec: 'mp4a' }], http_headers: sc.httpHeaders } };
          trace(opts, 'probe media', { media: 'ffprobe direct', ok: true }); break;
        }
      }
      r = await runProbe(media, { referer: sc.httpHeaders?.Referer || c.url, httpHeaders: sc.httpHeaders }); impersonate = false;
      if (!r.ok && /403|cloudflare|captcha|forbidden|challenge/i.test(r.err || '') && remaining() > 0) {
        r = await runProbe(media, { referer: sc.httpHeaders?.Referer || c.url, httpHeaders: sc.httpHeaders, impersonate: true }); impersonate = r.ok;
      }
      trace(opts, 'probe media', { media: String(media).replace(/[?#].*/, '').slice(0, 160), ok: !!r.ok, err: String(r.err || '').slice(0, 160) });
      if (r.ok || remaining() <= 0) break;
    }
    if (!r.ok) return unavailable(r);
  }
  const isLive = j0 => !!(j0?.is_live || j0?.live_status === 'is_live');
  // A YouTube video goes to extension 2's YouTube path; a YouTube live
  // broadcast stays here (the live relay plays it).
  if (YT.test(r.info?.webpage_url || '') && !isLive(r.info)) return { youtube: r.info.webpage_url, title: r.info.title || c.title };
  let j = r.info;
  if (j?._type === 'playlist') j = (j.entries || [])[0];
  if (!j) return null;
  const f = Array.isArray(j.formats) && j.formats.length ? j.formats : [j];
  let hasVideo = f.some(x => x.vcodec && x.vcodec !== 'none') || (!!j.width && j.vcodec !== 'none');
  let hasAudio = f.some(x => x.acodec && x.acodec !== 'none') || (j.acodec && j.acodec !== 'none') || /^(mp3|m4a|aac|opus|ogg|wav|flac)$/i.test(j.ext || '');
  // 11.12 (owner, JDN: the file was found at 18 s and its sound check got the
  // 4 s left, too little, so a good song was dropped): a file already found
  // gets its full 8 s sound check even past the deadline.
  if (!hasAudio) {
    const streamUrl = j.url || f.find(x => x.url)?.url;
    if (streamUrl && /^https?:\/\//i.test(streamUrl)) {
      const tracks = await (opts.probeStreams || probeMediaStreams)(streamUrl, { timeoutMs: 8000, headers: { ...mediaRequestHeaders(j.http_headers), ...mediaRequestHeaders(page?.httpHeaders), ...(page && !page.httpHeaders?.Referer ? { Referer: page.url } : {}) } });
      hasVideo = hasVideo || !!tracks?.streams?.some(x => x.codec_type === 'video');
      hasAudio = hasAudio || !!tracks?.streams?.some(x => x.codec_type === 'audio');
      if (!Number(j.duration) && Number(tracks?.format?.duration) > 0) j = { ...j, duration: Number(tracks.format.duration) };
    }
  }
  trace(opts, 'sound check', { hasAudio: !!hasAudio, hasVideo: !!hasVideo });
  if (!hasVideo && !hasAudio) return null;
  const live = isLive(j) || isLive(r.info); // owner, 18.11: live broadcasts are played through the relay
  if (j.extractor_key === 'Generic' && !(Number(j.duration) > 0) && !hasAudio && !hasVideo) return null;
  const durationSec = live ? null : (Number(j.duration) || null);
  if (!live && durationSec && durationSec < 5) return null;
  if (live && !hasAudio) return null;
  // From a page scan: the file is what is downloaded, the page is its website.
  const pageUrl = page ? (j.webpage_url || j.url || '') : (j.webpage_url || c.url);
  const shownUrl = page ? page.url : pageUrl;
  const bareTitle = page && (!j.title || /^[\w.-]+$/.test(String(j.title)));
  const item = {
    url: pageUrl, page: page ? page.url : null, referer: page ? page.httpHeaders?.Referer || page.url : null,
    title: (bareTitle ? pickTitle(page.title, c.title, j.title) : pickTitle(j.title, page?.title, c.title)) || hostOf(shownUrl),
    site: hostOf(shownUrl) || c.site, siteName: j.extractor_key && j.extractor_key !== 'Generic' ? j.extractor_key : null,
    uploader: j.uploader || j.channel || j.creator || c.source || null, description: String(j.description || c.snippet || '').slice(0, 4000),
    thumbnail: j.thumbnail || page?.image || c.image || null, durationSec, uploadDate: j.upload_date || null, views: Number.isFinite(j.view_count) ? j.view_count : null,
    tags: Array.isArray(j.tags) ? j.tags.slice(0, 30) : null, hasVideo: live ? false : hasVideo, hasAudio, impersonate, live,
    httpHeaders: { ...mediaRequestHeaders(j.http_headers), ...mediaRequestHeaders(page?.httpHeaders) },
  };
  return { ...item, id: registerWebItem(item) };
}

// The whole search: candidates from the web, then each one checked (4 at a
// time, within a total budget); YouTube links are kept apart (extension 2
// already handles YouTube through its own, richer path).
// Live broadcasts on YouTube right now: YouTube's own search with its
// "live" filter (yt-dlp reads the results page; no key needed).
export function youtubeLiveNow(q, { bin = ytdlpPath(), timeoutMs = 40000, max = 10, proxy = null } = {}) {
  const words = String(q).replace(LIVE_WORDS, ' ').replace(/\s+/g, ' ').trim() || String(q);
  const url = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(words) + '&sp=EgJAAQ%253D%253D';
  return new Promise(resolve => {
    const p = spawn(bin, ['--no-warnings', ...(proxy ? ['--proxy', proxy] : []), '--flat-playlist', '--dump-single-json', '--playlist-items', '1-' + max, '--', url], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stdout.on('data', d => { out += d; });
    p.on('error', () => { clearTimeout(t); resolve([]); });
    p.on('close', () => {
      clearTimeout(t);
      let j = null; try { j = JSON.parse(out); } catch {}
      const list = (j?.entries || []).filter(e => e?.id && /^[A-Za-z0-9_-]{11}$/.test(e.id) && (e.live_status ? e.live_status === 'is_live' : true));
      resolve(list.map(e => {
        const item = { url: 'https://www.youtube.com/watch?v=' + e.id, title: String(e.title || '').slice(0, 200), site: 'youtube.com', uploader: e.channel || e.uploader || null,
          description: '', thumbnail: Array.isArray(e.thumbnails) && e.thumbnails.length ? e.thumbnails[e.thumbnails.length - 1].url : null, durationSec: null, uploadDate: null, views: null, tags: null,
          hasVideo: false, hasAudio: true, impersonate: false, live: true };
        return { ...item, id: registerWebItem(item) };
      }));
    });
  });
}
export const LIVE_WORDS = /(?:שידור חי|שידורים חיים|בשידור חי|בלייב|לייב|\blive\b|ערוץ חי|רדיו)/iu;
// 10.12 (owner: "searches and finds nothing in time"): at most a minute; it
// stops by itself once 9 recordings are found (after 25 seconds; 9 is one
// phone page, request 203), or when the
// caller asks for what was found so far (shouldStop).
// 10.12 (owner, Hidabroot: a free lecture was not found because the engines
// gave the rabbi's list page, which has no player, and the lecture page itself
// was never reached in time). A list page (a lecturer, program, category, tag
// or series page) is not opened in the browser: its own links to single
// video pages are read (one quick fetch) and the ones that match the search
// words are checked instead, before anything else from that site.
const LISTING = /\/(?:vod\/)?(?:lecturer|lecturers|program|programs|category|categories|tag|tags|subject|topics?|series|playlist|section|channel)(?:\/|$)|\/vod\/?$/i;
const DETAIL = /\/(?:video|videos|watch|movie|movies\/item|item|shiur|lesson|clip|episode|audio_stories\/item)\/[\w-]*\d[\w-]*\/?(?:[?#]|$)/i;
const words = t => String(t || '').toLowerCase().replace(/["'״׳]/g, '').split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 1);
export function isListingPage(url) { try { const u = new URL(url); return LISTING.test(u.pathname) && !DETAIL.test(u.pathname); } catch { return false; } }
export function isDetailPage(url) { try { return DETAIL.test(new URL(url).pathname); } catch { return false; } }
export function detailLinksIn(html, base, q, max = 5) {
  const want = new Set(words(q)), out = new Map();
  let host = ''; try { host = new URL(base).hostname.replace(/^www\./, ''); } catch { return []; }
  for (const m of String(html || '').matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{0,1500}?)<\/a>/gi)) {
    let url; try { url = new URL(m[1].replace(/&amp;/g, '&'), base).href; } catch { continue; }
    let h = ''; try { h = new URL(url).hostname.replace(/^www\./, ''); } catch {}
    if (h !== host || !isDetailPage(url) || out.has(url)) continue;
    const title = (m[0].match(/title=["']([^"']{3,300})["']/i)?.[1] || m[2].replace(/<[^>]+>/g, ' ')).replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
    if (!title) continue;
    const score = words(title).filter(w => want.has(w) || [...want].some(x => x.length > 2 && (w.includes(x) || x.includes(w)))).length;
    const prev = out.get(url);
    if (!prev || prev.score < score) out.set(url, { url, title: title.slice(0, 200), score });
  }
  return [...out.values()].filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, max);
}
export async function expandListings(list, q, { fetchImpl = fetch, timeoutMs = 8000, maxPages = 4 } = {}) {
  const pages = list.filter(c => isListingPage(c.url)).slice(0, maxPages);
  if (!pages.length) return list;
  const found = await Promise.all(pages.map(async c => {
    try {
      const r = await fetchImpl(c.url, { headers: { 'user-agent': UA, 'accept-language': 'he,en;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) return [];
      return detailLinksIn((await r.text()).slice(0, 3e6), r.url || c.url, q).map(x => ({ url: x.url, title: x.title, snippet: c.snippet || '', site: c.site || hostOf(x.url), source: c.source || null, fromListing: c.url }));
    } catch { return []; }
  }));
  const seen = new Set(list.map(c => c.url)), extra = [];
  for (const x of found.flat()) if (!seen.has(x.url)) { seen.add(x.url); extra.push(x); }
  const listing = new Set(pages.map(c => c.url));
  // The single pages first (they are what the caller asked for), the list
  // pages that were read are dropped, the rest keep their order.
  const rest = list.filter(c => !listing.has(c.url));
  const details = rest.filter(c => isDetailPage(c.url)), others = rest.filter(c => !isDetailPage(c.url));
  return [...extra, ...details, ...others];
}

export const SUBSCRIBERS_ONLY = /^https?:\/\/kids\.hidabroot\.org\/(?:movies?(?:\/item)?|series(?:\/item)?)\/\d+/i;

// Candidate pages that hold no playable post (owner, request 203, live logs:
// the first links checked were a Facebook wall, photo albums, post lists and
// profile pages - each one burned ~35 s and the search found nothing). Real
// video/post pages are kept: facebook /videos/ and /reel/, instagram /p/ and
// /reel/, x /status/, tiktok /video/.
export function isJunkCandidate(url, q = '') {
  let u; try { u = new URL(url); } catch { return false; }
  const h = u.hostname.replace(/^www\./, '').toLowerCase(), p = u.pathname.toLowerCase();
  // Request 214 (live logs): site home pages ("https://www.iccjer.co.il",
  // "https://bhi.co.il", "https://kids.hidabroot.org") hold no searched
  // recording and each burned a worker for the full link cap. A live/radio
  // search may still legitimately mean a station's home player.
  if ((p === '/' || p === '') && !/(שידור חי|לייב|live|רדיו|radio)/i.test(String(q || ''))) return true;
  // Request 206 (live log, server load 11 on 2 CPUs): guide / calendar / pirate-index pages
  // that never hold a playable file and each held a worker for 25 s.
  if (/(?:^|\.)(?:mytvcalendar\.com|bizportal\.co\.il|sorozatok\.net|podtail\.se|videodivari\.fi|istikana\.com|voirfilm\.plus|wordpress\.com)$/.test(h)) return true;
  // Mako: only an episode / clip page (VOD-... / Video-....htm) holds a file; season, special and programme pages never do.
  if ((h === 'mako.co.il') && /^\/mako-vod-/.test(p) && !/\/(?:vod|video)-[\w-]+\.htm$/.test(p)) return true;
  if (h === 'facebook.com' || h === 'm.facebook.com') return /\/(?:wall|photos|posts|public|groups|pages|profile|login|help|saved|events|marketplace)(?:\/|$)/.test(p);
  if (h === 'instagram.com' || h === 'accountscenter.instagram.com') return !/^\/(?:p|reel|tv)\//.test(p);
  if (h === 'x.com' || h === 'twitter.com') return !/^\/[\w]+\/status\/\d+/.test(p);
  if (h === 'tiktok.com') return !/\/video\/\d+/.test(p) && !/^\/t\/[\w]+/.test(p);
  return false;
}

// Check links from many sites in turn (request 203): the engines returned
// e.g. 10 Dailymotion and 12 Facebook links first, so the five workers all
// started there and never reached Mako. Round-robin by host keeps the order
// inside each host and puts one link of every host in the first round.
// Request 206: links that really mention the words asked for are checked first
// (a Telegram/Vimeo/Dailymotion result that does not mention the programme only
// burns the minute). Words like "season / episode / numbers" do not count.
export function relevanceOrder(list, q) {
  const stop = /^(?:עונה|פרק|עונת|מלא|מלאה|בחינם|סרטון|הקלטה|\d+|season|episode|full)$/i;
  // Request 214: quotes are removed before matching - a title writes the
  // show as תרי"ג while the caller typed תריג, and the link then scored
  // like an unrelated page and was checked (and timed out) late or never.
  const words = String(q || '').split(/\s+/).map(w0 => { const w = w0.replace(/["'״׳`]/g, ''); return w.replace(/^[בהולמש]/, m => (w.length > 4 ? '' : m)); }).filter(w => w.length > 1 && !stop.test(w));
  if (!words.length) return list;
  const score = c => (c.boost ? 10 : 0) + (c.source === 'mako' ? 5 : 0) + (c.source === 'hidabroot-kids' ? 8 : 0) + (() => { let t = (String(c.title || '') + ' ' + String(c.snippet || '') + ' ' + String(c.url || '')).replace(/["'״׳`]/g, ''); try { t = decodeURIComponent(t); } catch {} return words.filter(w => t.includes(w)).length; })();
  return list.map((c, i) => ({ c, i, s: score(c) })).sort((a, b) => b.s - a.s || a.i - b.i).map(x => x.c);
}

export function interleaveHosts(list) {
  const byHost = new Map();
  for (const c of list) {
    const h = hostOf(c.url) || String(c.site || '');
    if (!byHost.has(h)) byHost.set(h, []);
    byHost.get(h).push(c);
  }
  const out = [];
  for (let i = 0; [...byHost.values()].some(q => q.length > i); i++) for (const q of byHost.values()) if (q[i]) out.push(q[i]);
  return out;
}

// Only where unrelated posts were seen: the social networks / Telegram, or a title with no Hebrew
// at all for a search in Hebrew.
const HEB = /[\u05D0-\u05EA]/;
export function looksForeign(q, it, onlySite) {
  const h = String(it?.site || '').replace(/^www\./, '');
  return /^(?:t\.me|telegram\.me|facebook\.com|instagram\.com|tiktok\.com|x\.com|twitter\.com)$/.test(onlySite || h) || (HEB.test(q) && !HEB.test(String(it?.title || '') + ' ' + String(it?.description || '').slice(0, 300)));
}
// The search's own words (without the site named and short joiners) - at least one must appear.
export function sharesWord(q, text, onlySite = null) {
  const siteWords = onlySite && SITE_WORDS[onlySite] ? SITE_WORDS[onlySite].split('|').join(' ').split(/\s+/) : [];
  const norm = t => String(t || '').toLowerCase().replace(/["'״׳`]/g, '');
  const words = norm(q).split(/\s+/).map(w => w.replace(/^[בהולמש](?=[\u05D0-\u05EA]{3,})/, '')).filter(w => w.length > 1 && !siteWords.some(s => s.replace(/^[בהולמש]/, '') === w) && !/^(?:של|את|על|עם|שיר|שירים|סרטון|הקלטה|שיעור|פרק)$/.test(w));
  if (!words.length) return true;
  const t = norm(text);
  return words.some(w => t.includes(w));
}

export async function searchWebMedia(q, { env = process.env, budgetMs = 120000, maxBudgetMs = 360000, limit = 60, onProgress = () => {}, candidates = null, inspect = inspectLink, onlySite = null, live = LIVE_WORDS.test(onlySite ? withoutSiteName(q, onlySite) : String(q)) /* "רדיו" in a station's name (רדיו 103) does not ask for its live broadcast */, shouldStop = () => false, enough = 9, enoughAfterMs = 25000, expand = false, expandFetch = null, page = 1, skip = null, channels = null } = {}) {
  let started = Date.now();
  const liveNow = live && !candidates && page <= 1 ? youtubeLiveNow(q).catch(() => []) : Promise.resolve([]);
  // 23.12: links already checked in this call (an earlier press of 0) are not checked again.
  const skipSet = skip instanceof Set ? skip : new Set(skip || []);
  // 29.12: a channel named in the request is answered first from its own kept list (channel-catalog.js).
  const chan = onlySite && page <= 1 && !(candidates && !expand) && !live ? await (channels || channelSearch)(q, onlySite, { words: withoutSiteName(q, onlySite) }).catch(() => null) : null;
  const known = [...(chan?.ready || []).map(x => ({ ...x, id: registerWebItem(x) })), ...(chan?.officialFirst ? chan.official : [])].filter(x => x.id && !skipSet.has(x.page || x.id)).slice(0, 45);
  // Page 1 comes from the channel's list alone; pressing 0 at its end goes on to the search engines (page 2 -> their page 1).
  // Fewer than a page of them: the station's other recordings that were not opened yet are checked now and join them.
  const more = known.length && known.length < 9 && !chan?.officialFirst ? chan?.check || [] : [];
  if (known.length && !more.length) { try { console.info('[WEB_MEDIA] from the channel list', { q: String(q).slice(0, 60), onlySite, n: known.length }); } catch {} return { note: chan?.note || '', items: known, youtube: [], unavailable: [], checked: 0, candidates: known.length, rest: [], checkedUrls: known.map(x => x.page || x.id), hosts: { [onlySite]: known.length }, seconds: Math.round((Date.now() - started) / 1000) }; }
  let list = (more.length ? more : candidates || await webCandidates(q, { env, page: onlySite && channelOf(onlySite) && page > 1 ? page - 1 : page, onlySite })).map(c => ({ ...c, url: unwrapRedirect(c.url) })).filter(c => !skipSet.has(c.url)).slice(0, 200);
  if (!more.length && (!candidates || expand)) list = await expandListings(list, q, { fetchImpl: expandFetch || fetch }).catch(() => list);
  // Request 203: drop pages with no playable post, then check one link of
  // every host first so a flood of one site cannot eat the whole minute.
  const mako = more.length || (candidates && !expand) || (onlySite && onlySite !== 'mako.co.il') ? [] : (await makoEpisodes(q, list).catch(() => [])).filter(c => !skipSet.has(c.url));
  if (!more.length && !(candidates && !expand) && (!onlySite || onlySite === 'kan.org.il')) mako.push(...(await kanEpisodes(q, list).catch(() => [])).filter(c => !skipSet.has(c.url)));
  if (!more.length && !(candidates && !expand) && onlySite && SITE_PAGES[onlySite]) mako.push(...(await sitePageCandidates(q, onlySite).catch(() => [])).filter(c => !skipSet.has(c.url)));
  const have = new Set(list.map(c => c.url));
  list = relevanceOrder(interleaveHosts([...mako.filter(c => !have.has(c.url)), ...list.filter(c => !isJunkCandidate(c.url, q))]), q);
  // 29.12: with a site named, the newest links are opened first (the first 9 found are really the newest).
  if (onlySite) { const day = c => { const m = String(c.title || '').match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/); return String(c.uploadDate || c.date || '').replace(/\D/g, '').slice(0, 8) || (m ? (m[3].length === 2 ? '20' : '') + m[3] + m[2].padStart(2, '0') + m[1].padStart(2, '0') : ''); };
    list = [...(chan?.check || []), ...list.filter(c => !(chan?.check || []).some(x => x.url === c.url))].map((c, i) => ({ c, i, d: day(c) })).sort((a, b) => b.d.localeCompare(a.d) || a.i - b.i).map(x => x.c); }
  const hosts = {}; for (const c of list) { const h = c.source === 'podcast' ? 'podcast' : hostOf(c.url); hosts[h] = (hosts[h] || 0) + 1; }
  if (!candidates) try { console.info('[WEB_MEDIA] candidates', { n: list.length, hosts, first: list.slice(0, 8).map(c => String(c.url).replace(/[?#].*/, '').slice(0, 100)) }); } catch {}
  // Request 206: the time budget of the checking starts only now - finding and
  // expanding the candidates (up to 20-30 s) used to eat the minute, so the
  // links were reported "no time" without ever being checked.
  started = Date.now();
  onProgress({ stage: 'checking', total: list.length, done: 0, found: 0 });
  const found = [...known], youtube = [], unavailable = [], checkedUrls = known.map(x => x.page || x.id);
  let next = 0, done = 0;
  const worker = async () => {
    // 23.12 (owner: "never say 'links were found but the media check did not
    // finish'"): while nothing playable was found yet and links are left,
    // the checking goes on past the usual two minutes, up to maxBudgetMs.
    const budget = () => (found.length ? budgetMs : Math.max(budgetMs, maxBudgetMs));
    while (next < list.length && found.length < limit && Date.now() - started < budget() && !shouldStop() && !(found.length >= enough && Date.now() - started > enoughAfterMs)) {
      const c = list[next++];
      // Live search: YouTube links are opened too, to find the ones broadcasting now.
      if (YT.test(c.url) && !live) { youtube.push(c); done++; continue; }
      const left = budget() - (Date.now() - started);
      const t0 = Date.now(); let why = null;
      // One link gets at most 20 s of the minute (request 203: live links took
      // 32-43 s each and five of them ate the whole search). The deadline is
      // shared by every stage inside inspectLink, and this race is the hard
      // cap for a stage stuck waiting for the single browser.
      const linkMs = Math.min(25000, left);
      let capTimer = null, capped = false;
      const it = left > 3000 ? await Promise.race([
        inspect(c, { timeoutMs: linkMs, shouldStop, browserDeadline: Math.min(started + budget() - 1000, Date.now() + linkMs), onFailure: failure => { why = failure.reason; unavailable.push({ title: c.title, site: c.site || hostOf(c.url), reason: failure.reason }); } }).catch(e => { why = 'error ' + String(e?.message || e).slice(0, 60); return null; }),
        new Promise(res => { capTimer = setTimeout(() => { capped = true; res(null); }, linkMs + 2000); }),
      ]).finally(() => clearTimeout(capTimer)) : null;
      if (!it && capped && !why) why = 'timeout';
      done++;
      // 10.12 (owner: "check every site one by one"): each link checked is logged
      // (address without its query, found or why not, seconds), to see which sites fail.
      try { console.info('[WEB_MEDIA] checked', { url: String(c.url).replace(/[?#].*/, '').slice(0, 140), ok: !!it, youtube: !!it?.youtube, live: !!it?.live, why: it ? null : (why || (left > 3000 ? 'no media' : 'no time')), sec: Math.round((Date.now() - t0) / 100) / 10 }); } catch {}
      // 10.12 (owner, Hidabroot kids films): some are free, some only for paying
      // subscribers (the player gets no stream). A kids film that gave nothing
      // is counted so the caller hears it is probably for subscribers only.
      if (!it && SUBSCRIBERS_ONLY.test(c.url)) unavailable.push({ title: c.title, site: c.site || hostOf(c.url), reason: 'subscribers' });
      // A site's own live channel, embedded in every article page, is not an
      // answer to a search that did not ask for a live broadcast (10.12: every
      // Hidabroot page gave its live channel as "the result").
      if (it && !it.youtube && it.live && !live) { done++; onProgress({ stage: 'checking', total: list.length, done, found: found.length, items: found, youtube }); continue; }
      // 23.12: a podcast episode is told by its podcast's name, not the file's host.
      if (it && c.siteLabel) { it.siteLabel = c.siteLabel; if (!it.durationSec && c.durationSec) it.durationSec = c.durationSec; }
      checkedUrls.push(c.url);
      // 23.12 (live check: "שיר אמונה בטלגרם" gave posts in Arabic and Russian): a result that shares
      // no word of the search in its title, description or the engine's snippet is not an answer.
      if (it && !it.youtube && !it.live && looksForeign(q, it, onlySite) && !sharesWord(q, [it.title, it.description, c.title, c.snippet, c.podcast].join(' '), onlySite)) { onProgress({ stage: 'checking', total: list.length, done, found: found.length, items: found, youtube }); continue; }
      if (it?.youtube) youtube.push({ url: it.youtube, title: it.title || c.title });
      else if (it && !found.some(x => x.id === it.id)) found.push(it);
      onProgress({ stage: 'checking', total: list.length, done, found: found.length, items: found, youtube });
    }
  };
  await Promise.all(Array.from({ length: 4 }, () => worker()));
  // Nothing on the site itself could be played: the channel's own official YouTube uploads.
  if (!found.length && chan?.official?.length) found.push(...chan.official.slice(0, 45));
  for (const it of await liveNow) if (!found.some(x => x.id === it.id)) found.unshift(it);
  // 23.12: what is left unchecked goes back to the caller, so pressing 0
  // goes on checking it (and then the engines' next page) - no limit.
  return { items: found.slice(0, limit + 10), youtube, unavailable, checked: done, candidates: list.length, rest: list.slice(next), checkedUrls, hosts, seconds: Math.round((Date.now() - started) / 1000) };
}
