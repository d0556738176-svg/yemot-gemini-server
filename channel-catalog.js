// 29.12 (owner: "the main edition of every channel, newest to oldest, by its name, on our own server with no
// monthly limit"): the channels' own programme lists, read quietly in the background and kept on this server,
// so a search that names a channel is answered at once from the list - no search engine and no quota.
// Only what each channel's public site plays to any visitor: no login, no paywall, nothing decrypted.
// A site that refuses this server (Kan) is not worked around: its official YouTube channel is used instead, and (30.12) the open
// feeds in which Kan itself publishes its recordings for players: every radio programme, whole, and every podcast.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { sniffPage, renderLinks, playCards, browserAvailable } from './browser-media.js';

const FILE = process.env.CHANNEL_CATALOG_FILE || '/var/lib/yemot-data/channel-catalog.json';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const MIN = 60e3, KEEP = 500;

// lists: pages that link to single programmes. render: the links exist only after the page's scripts ran.
// main: the names the channel itself gives its main evening edition. yt: its official YouTube channel.
export const CHANNELS = {
  i24: { label: 'i24NEWS', hosts: ['i24news.tv', 'i24news.co.il'], yt: 'UCisowXt5wZkp2sR3rFh9lnQ', html: true, main: /המהדורה המרכזית/,
    link: /^https:\/\/www\.i24news\.co\.il\/videos\/watch\/[0-9a-f]{24}/, lists: [{ url: 'https://www.i24news.co.il/videos' }] },
  ch16: { label: 'ערוץ 16', hosts: ['ch16.co.il'], main: /המהדורה המרכזית|מהדורה עם יעקב|^מהדורה \d/, link: /^https:\/\/www\.ch16\.co\.il\/vod\/[0-9a-f]{24}/,
    lists: [{ url: 'https://www.ch16.co.il/', render: true }] },
  ch14: { label: 'ערוץ 14', hosts: ['now14.co.il', 'c14.co.il'], yt: 'UCKEImtWikw9usC1pl_9m1nQ', main: /מגי טביבי|המהדורה המרכזית/, timeshift: true, airTime: true, // the cards show the hour of the broadcast, not a length
   
    link: /^https:\/\/tv\.c14\.co\.il\/live,\d+\/ch14,\d+\/\d{4}-\d\d-\d\d\//,
    lists: [{ url: 'https://tv.c14.co.il/series,14683/hdw-m-mgy-tbyby-odcinki,988905', render: true }, { url: 'https://tv.c14.co.il/series,14683/hptrywtym-bhg-ynwn-mgl-odcinki,985753', render: true, names: /פטריוטים|ינון מגל/ },
      { url: 'https://tv.c14.co.il/series,14683/dw-hlylh-odcinki,988825', render: true, names: /לילה/ }, { url: 'https://tv.c14.co.il/catch_up', render: true }] },
  ch13: { label: 'רשת 13', hosts: ['13tv.co.il'], yt: 'UCvQmPpU20hw1Trss_CVwaew', timeshift: true, main: /המהדורה המרכזית|מהדורת השבת/,
    link: /^https:\/\/13tv\.co\.il\/allshows\/series\/\d+\/season\/\d+\/\d+\/?$/, lists: [{ url: 'https://13tv.co.il/' }, { url: 'https://13tv.co.il/allshows/series/278/season/1/' }, { url: 'https://13tv.co.il/vod/news/the-main-edition/' }] },
  // Channel 12 (request 298): Mako's own page of each news programme names every edition with its date.
  mako: { label: 'מאקו', hosts: ['mako.co.il'], mako: true, keep: 1500, main: /^המהדורה המרכזית/, link: /^https:\/\/www\.mako\.co\.il\/mako-vod-[\w-]+\/[^?#]*VOD-[\w-]+\.htm$/, lists: [],
    index: ['/mako-vod-index', '/mako-vod'],
    pages: ['/mako-vod-channel2-news/main-newscast-' + new Date().getFullYear(), '/mako-vod-channel2-news/main-newscast'] },
  kan: { label: 'כאן', hosts: ['kan.org.il'], omny: '23f697a0-7e6a-4e96-a223-a82c00962b12', keep: 4000, yt: 'UC_HwfTAcjBESKZRJq6BTCpg', ytMain: true, note: 'מהדורת הטלוויזיה המלאה של כאן 11 נמצאת רק באתר שלהם, והאתר לא פתוח למערכת. אלו הכתבות האחרונות מהערוץ הרשמי שלהם ביוטיוב, מהחדשה לישנה. ', main: /מהדורת (?:כאן )?חדשות|מהדורת החדשות|המהדורה המרכזית|מהדורת כאן/, lists: [] },
  // mixed: written articles too - only pages whose recording was really opened are offered without a check.
  kolbarama: { label: 'קול ברמה', hosts: ['kol-barama.co.il'], audio: true, scan: true, mixed: true, link: /^https:\/\/kol-barama\.co\.il\/item\/[^/]+\/?$/i,
    shows: /^https:\/\/kol-barama\.co\.il\/show\/[^/]+\/?$/i, lists: [{ url: 'https://kol-barama.co.il/' }] },
  // Kol Chai: every programme's page has its recordings as open files (audio/program/<id>).
  kolchai: { label: 'קול חי', hosts: ['93fm.co.il', 'emess.co.il'], audio: true, scan: true, mixed: true, files: true, keep: 1500, link: /^https:\/\/www\.emess\.co\.il\/radio\/\d+\/?$/i,
    shows: /^https:\/\/www\.emess\.co\.il\/audio\/program\/\d+\/?$/i, lists: [{ url: 'https://www.emess.co.il/audio/program' }, { url: 'https://www.emess.co.il/audio/', recent: true }] },
  gly: { label: 'גלי ישראל', hosts: ['gly.co.il'], audio: true, scan: true, mixed: true, query: true, play: 'main button', link: /^https:\/\/www\.gly\.co\.il\/item\?id=\d+$/i,
    shows: /^https:\/\/www\.gly\.co\.il\/program\?id=\d+$/i, lists: [{ url: 'https://www.gly.co.il/' }] },
  kolplay: { label: 'קול פליי', hosts: ['kol-play.co.il'], audio: true, lists: [], cards: 'https://www.kol-play.co.il/' },
  fm103: { label: 'רדיו 103', hosts: ['103fm.maariv.co.il'], audio: true, scan: true, query: true, lists: [], keep: 2500, link: /^https:\/\/103fm\.maariv\.co\.il\/programs\/media\.aspx\?ZrqvnVq=[A-Z]+&c41t4nzVQ=[A-Z]+$/i, programs: 'https://103fm.maariv.co.il/programs/', rss: { from: 1, to: 120, url: id => 'https://103fm.maariv.co.il/rss/mediarss.aspx?programId=' + id } },
};
const bare = h => String(h || '').toLowerCase().replace(/^(?:www|m)\./, '');
export function channelOf(host) { const h = bare(host); return Object.entries(CHANNELS).find(([, c]) => c.hosts.some(x => h === x || h.endsWith('.' + x)))?.[0] || null; }
// Two addresses of one channel (now14 / c14, i24news.tv / i24news.co.il) are the same site.
export function sameChannel(a, b) { const k = channelOf(a); return !!k && k === channelOf(b); }

const decode = t => String(t || '').replace(/<[^>]+>/g, ' ').replace(/&quot;|&#34;|&#x22;/gi, '"').replace(/&#0?39;|&#x27;/gi, "'").replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#(\d{2,5});/g, (m, n) => String.fromCodePoint(+n)).replace(/&(?:ndash|mdash);/g, '-');
export function dateIn(text, url = '') {
  const u = String(url).match(/\/(20\d\d)-(\d\d)-(\d\d)(?:\/|$)/); if (u) return u[1] + u[2] + u[3];
  const m = String(text || '').match(/(?:^|[^\d])(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/); if (!m) return null;
  const d = +m[1], mo = +m[2], y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
  if (!(d >= 1 && d <= 31 && mo >= 1 && mo <= 12)) return null;
  // A date still to come (an advert's "27.03.27") is not the day the programme went up.
  return Date.UTC(y, mo - 1, d) > Date.now() + 36 * 3600e3 ? null : String(y * 10000 + mo * 100 + d);
}
export function secondsIn(text) { const m = String(text || '').match(/(?:^|\s)(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?=\s|$)/); return m ? (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3] : null; }
// One card's text -> its title, date and length ("1:32:08 המהדורה המרכזית 28-12-26").
export function cardToItem(url, raw, heading = '') {
  const lines = String(raw || '').replace(/[\uE000-\uF8FF]/g, ' ').split('\n').map(l => decode(l).replace(/\s+/g, ' ').trim()).filter(l => l && !/^(?:catch up|\d+|הפעלת וידאו:?|live)$/i.test(l));
  const all = lines.join(' ');
  const uploadDate = dateIn(all, url), durationSec = secondsIn(all);
  const own = l => l.replace(/(?:^|\s)(?:\d{1,2}:)?\d{1,2}:\d{2}(?=\s|$)/g, ' ').replace(/^(?:הפעלת וידאו:|עטיפה)\s*/, '').replace(/\s+/g, ' ').trim();
  const named = lines.map(own).filter(l => /[\u05D0-\u05EA]/.test(l) && !/^\d{1,2} \S{3,8}$/.test(l) && !/^(?:צילומים|צילום|קרדיט)\s*:/.test(l));
  let title = own(decode(heading)) || named.find(l => /פרק \d+/.test(l)) || named[0] || '';
  const half = title.slice(0, Math.floor(title.length / 2)).trim(); if (half.length > 3 && title === half + ' ' + half) title = half;
  if (title.length < 3) return null;
  if (uploadDate && !dateIn(title)) title += ' ' + uploadDate.slice(6) + '.' + uploadDate.slice(4, 6) + '.' + uploadDate.slice(2, 4);
  const sub = named.filter(l => !title.includes(l)).join(' ').slice(0, 120); // the programme's name beside the headline
  return { url: String(url).replace(/#.*$/, ''), title: title.slice(0, 160), uploadDate, durationSec, ...(sub ? { sub } : {}) };
}
export function cardsInHtml(html, base, linkRe, { query = false } = {}) {
  const out = new Map();
  for (const m of String(html || '').matchAll(/<a\b([^>]*)>([\s\S]{0,6000}?)<\/a>/gi)) {
    const href = (m[1].match(/href\s*=\s*["']([^"']+)["']/i) || [])[1]; if (!href) continue;
    let url; try { url = new URL(href.replace(/&amp;/g, '&'), base).href.replace(query ? /#.*$/ : /[?#].*$/, ''); } catch { continue; }
    if (!linkRe.test(url)) continue;
    const body = m[2].replace(/<(?:svg|style|script)\b[\s\S]*?<\/(?:svg|style|script)>/gi, ' ');
    const heading = (body.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i) || [])[1] || '';
    const label = (m[1].match(/(?:aria-label|title)\s*=\s*"([^"]+)"/i) || [])[1] || '';
    const it = cardToItem(url, body.replace(/<\/?(?:div|p|span|h\d|time|li|br)[^>]*>/gi, '\n') + '\n' + label, heading);
    const prev = out.get(url);
    if (it && (!prev || (!prev.durationSec && it.durationSec) || (!prev.uploadDate && it.uploadDate))) out.set(url, it);
  }
  return [...out.values()];
}
// A page whose recordings are links to files: each file with the words written before it.
export function filesInHtml(html, base) {
  const src = String(html || '').replace(/<(?:svg|style|script|head)\b[\s\S]*?<\/(?:svg|style|script|head)>/gi, ' '), out = new Map(); let from = 0;
  for (const m of src.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+\.(?:mp3|m4a)(?:\?[^"']*)?)["'][^>]*>/gi)) {
    const lines = decode(src.slice(Math.max(from, m.index - 6000), m.index).replace(/^[^<]*>/, '').replace(/<\/?(?:div|p|span|h\d|time|li|br|img|a|button)\b[^>]*>/gi, '\u0001')).split('\u0001').map(l => l.replace(/\s+/g, ' ').trim()).filter(l => /[\u05D0-\u05EA]/.test(l)).slice(-4);
    from = m.index + m[0].length;
    const name = [...lines].reverse().find(l => dateIn(l)) || lines[Math.max(0, lines.length - 2)]; if (!name) continue;
    let url; try { url = new URL(m[1].replace(/&amp;/g, '&'), base).href; } catch { continue; }
    if (!out.has(url)) out.set(url, { url, media: url, title: name.slice(0, 160), uploadDate: dateIn(name), sub: lines.filter(l => l !== name && l !== 'הפרק האחרון').slice(-1)[0] || '' });
  }
  return [...out.values()];
}
export function audioRss(xml, label = '') {
  const pick = (t, n) => decode((t.match(new RegExp('<' + n + '\\b[^>]*>([\\s\\S]*?)</' + n + '>', 'i')) || [])[1]?.replace(/<!\[CDATA\[|\]\]>/g, '')).replace(/\s+/g, ' ').trim();
  const show = pick(String(xml).split(/<item\b/i)[0], 'title');
  return [...String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map(m => {
    const media = (m[1].match(/<enclosure\b[^>]*\burl\s*=\s*["']([^"']+)["']/i) || [])[1]?.replace(/&amp;/g, '&');
    const d = new Date(pick(m[1], 'pubDate')), title = pick(m[1], 'title').replace(/''/g, '"');
    if (!/^https?:\/\//.test(media || '') || !title) return null;
    return { url: (pick(m[1], 'link') || media).replace(/#.*$/, ''), media, title, show: show || label, uploadDate: isNaN(d) ? null : d.toISOString().slice(0, 10).replace(/-/g, ''), durationSec: pick(m[1], 'itunes:duration').split(':').reduce((a, b) => a * 60 + (Number(b) || 0), 0) || null };
  }).filter(Boolean);
}

// ---- the kept lists ----
let state = null, saveTimer = null;
const load = () => { if (!state) { try { state = JSON.parse(readFileSync(FILE, 'utf8')); } catch { state = {}; } migrate(state); } return state; };
// Marks made by an earlier reader are not carried on: pages it could not open are tried again, and channel 14's hours of
// broadcast ("19:50") that were kept as lengths go.
const VERSION = 6;
function migrate(st) {
  if (st._v === VERSION) return;
  for (const [k, s] of Object.entries(st)) if (CHANNELS[k]?.files && s?.items && !(st._v >= 3)) { s.items = []; s.shows = []; s.lists = {}; } // articles that were listed as recordings
  for (const [k, s] of Object.entries(st)) for (const x of s?.items || []) { delete x.bad; delete x.badAt; if (CHANNELS[k]?.airTime) { delete x.durationSec; delete x.good; } }
  if (st.fm103) st.fm103.epAt = 0; // its programmes' names are read again
  Object.defineProperty(st, '_v', { value: VERSION, enumerable: true, writable: true });
}
const failed = x => (x.bad || 0) >= 2 && Date.now() - (x.badAt || 0) < 6 * 60 * MIN; // a page that did not open is tried again after 6 hours
const of = key => (load()[key] ||= { items: [], yt: [], lists: {}, ok: null, fail: null });
export function _reset(s = {}) { state = s; }
function save() {
  if (process.env.NODE_TEST_CONTEXT) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { mkdirSync(FILE.replace(/\/[^/]+$/, ''), { recursive: true }); writeFileSync(FILE + '.tmp', JSON.stringify(state)); renameSync(FILE + '.tmp', FILE); } catch {} }, 1500);
  saveTimer.unref?.();
}
const newest = (a, b) => String(b.uploadDate || '').localeCompare(String(a.uploadDate || '')) || (b.season || 0) - (a.season || 0) || (b.epNo || 0) - (a.epNo || 0) || (b.seen || 0) - (a.seen || 0);
function merge(old, add, id = 'url', keep = KEEP) {
  const m = new Map(old.map(x => [x[id], x]));
  for (const x of add) m.set(x[id], { seen: Date.now(), ...m.get(x[id]), ...Object.fromEntries(Object.entries(x).filter(([, v]) => v != null)) });
  const soon = new Date(Date.now() + 36 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
  for (const x of m.values()) if (x.uploadDate > soon) x.uploadDate = null;
  return [...m.values()].sort(newest).slice(0, keep);
}
async function text(url, { fetchImpl = fetch, timeoutMs = 15000, maxBytes = 6e6 } = {}) {
  const r = await fetchImpl(url, { headers: { 'user-agent': UA, 'accept-language': 'he-IL,he;q=0.9' }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  if (!r.body?.getReader) return (await r.text()).slice(0, maxBytes);
  const rd = r.body.getReader(), parts = []; let n = 0;
  while (n < maxBytes) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; }
  rd.cancel().catch(() => {});
  return Buffer.concat(parts.map(x => Buffer.from(x))).toString('utf8');
}
export async function readList(key, list, { fetchImpl = fetch, render = renderLinks, first = false } = {}) {
  const c = CHANNELS[key]; let items = [];
  let html = '';
  if (!list.render) items = cardsInHtml(html = await text(list.url, { fetchImpl }).catch(() => ''), list.url, c.link, c);
  if (c.shows && !list.show) {
    const sh = cardsInHtml(html, list.url, c.shows, c).map(x => ({ url: x.url, title: (x.title + (x.sub ? ' ' + x.sub : '')).replace(/^(.{3,}?) \1$/, '$1') })), st = of(key);
    if (list.recent) st.recent = [...new Set(sh.map(x => x.url))].slice(0, 25); // the programmes that went up last
    else if (sh.length) st.shows = sh.slice(0, 400);
  }
  if (c.files && list.show !== undefined) items = filesInHtml(html, list.url);
  if (list.show) for (const x of items) x.show = list.show;
  if (!items.length && !c.files) items = ((await render(list.url, { linkRe: c.link.source, first }).catch(() => null)) || []).map(x => cardToItem(c.query ? x.href : x.href.replace(/[?#].*$/, ''), x.text)).filter(Boolean);
  if (c.airTime) for (const x of items) x.durationSec = null;
  const s = of(key);
  s.lists[list.url] = { at: Date.now(), n: items.length };
  if (items.length) { s.items = merge(s.items, items, 'url', c.keep); save(); }
  return items.length;
}
async function readYoutube(key, { uploads = null, fetchImpl = fetch } = {}) {
  const c = CHANNELS[key], s = of(key); let got = [];
  try {
    const list = uploads || (await import('./youtube-ivr.js')).moreChannelUploads;
    let token = null;
    for (let i = 0; i < (s.yt.length ? 1 : 4); i++) { const v = await list('UU' + c.yt.slice(2), token); got.push(...v); token = v.nextPageToken; if (!token) break; }
  } catch {
    const xml = await text('https://www.youtube.com/feeds/videos.xml?channel_id=' + c.yt, { fetchImpl }).catch(() => '');
    got = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(m => ({ videoId: (m[1].match(/<yt:videoId>([\w-]{11})</) || [])[1], title: decode((m[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1]), publishedAt: (m[1].match(/<published>([^<]+)</) || [])[1] })).filter(x => x.videoId);
  }
  if (got.length) { s.yt = merge(s.yt, got.map(v => ({ videoId: v.videoId, title: v.title, ...(c.ytMain && /מהדורת כאן חדשות|כאן חדשות/.test(v.description || '') ? { edition: true } : {}), uploadDate: String(v.publishedAt || '').slice(0, 10).replace(/-/g, '') || null })), 'videoId'); save(); }
  s.ytAt = Date.now();
  return got.length;
}
// Kan's own list of its programmes at the service that hands out its recordings, and one programme's feed.
export function omnyPrograms(j) {
  return (j?.Programs || []).filter(p => !p.Hidden && !p.Archived && p.DefaultPlaylist?.Visibility === 'Public' && p.DefaultPlaylist.NumberOfClips > 0 && /^https:\/\/www\.omnycontent\.com\//.test(p.DefaultPlaylist.RssFeedUrl || '') && !/REKA|\p{Script=Arabic}/u.test(p.Network || ''))
    .map(p => ({ id: p.Id, name: decode(p.Name).replace(/podcast/gi, ' ').replace(/[A-Za-z][A-Za-z'’.&,:-]*/g, ' ').replace(/["״|]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-–:]+|[\s\-–:]+$/g, ''), url: p.DefaultPlaylist.RssFeedUrl, net: p.Network || '', at: p.DefaultPlaylist.ModifiedAtUtc || '', n: p.DefaultPlaylist.NumberOfClips, about: decode(p.Description).replace(/\s+/g, ' ').trim().slice(0, 140) }))
    .filter(p => /[\u05D0-\u05EA]{2}/.test(p.name)).sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
async function readOmnyIndex(key, { fetchImpl = fetch } = {}) {
  const s = of(key), list = omnyPrograms(JSON.parse(await text('https://omny.fm/api/orgs/' + CHANNELS[key].omny + '/programs', { fetchImpl, timeoutMs: 40000, maxBytes: 12e6 })));
  if (list.length) { s.programs = list.slice(0, 1500); s.programsAt = Date.now(); save(); }
  return list.length;
}
async function readOmnyProgram(key, p, { fetchImpl = fetch } = {}) {
  const s = of(key), items = audioRss(await text(p.url, { fetchImpl, maxBytes: 2.5e6 }), p.name).map(x => ({ ...x, prog: p.id, show: p.name, aud: true, title: norm(x.title).includes(norm(p.name)) ? x.title : p.name + ' - ' + x.title }));
  if (items.length) { s.items = merge(s.items, items, 'url', CHANNELS[key].keep); s.ok = Date.now(); s.fails = 0; (s.feeds ||= {})[p.id] = Date.now(); save(); }
  return items.length;
}
async function readRss(key, { fetchImpl = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const c = CHANNELS[key], s = of(key), all = !s.rssAll || Date.now() - s.rssAll > 24 * 60 * MIN || !(s.rssIds || []).length;
  const ids = all ? Array.from({ length: c.rss.to - c.rss.from + 1 }, (_, i) => c.rss.from + i) : s.rssIds, live = [];
  for (const id of ids) {
    const items = audioRss(await text(c.rss.url(id), { fetchImpl, maxBytes: 60000 }).catch(() => ''), c.label);
    if (items.length && (Date.now() - Date.parse((items[0].uploadDate || '').replace(/(....)(..)(..)/, '$1-$2-$3'))) < 60 * 24 * 60 * MIN) { live.push(id); s.items = merge(s.items, items, 'url', c.keep); }
    await sleep(1500);
  }
  if (all) { s.rssAll = Date.now(); s.rssIds = live; }
  s.rssAt = Date.now(); save();
  return live.length;
}

// Radio 103: every programme's "full programmes" page (name, code and the last full broadcasts).
async function readEpisodes(key, { fetchImpl = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const c = CHANNELS[key], s = of(key); let n = 0;
  if (!s.progAt || Date.now() - s.progAt > 24 * 60 * MIN || !(s.progs || []).length) {
    const html = await text(c.programs, { fetchImpl }).catch(() => ''), pages = [...new Set([...html.matchAll(/href\s*=\s*["']([^"']*(?:\/program\/[^"']+\.aspx|programs\/program\.aspx\?c41t4nzVQ=[A-Z]+))["']/gi)].map(m => { try { return new URL(m[1].replace(/&amp;/g, '&'), c.programs).href; } catch { return null; } }).filter(Boolean))].slice(0, 70);
    const progs = new Map();
    for (const p of pages) {
      const h = await text(p, { fetchImpl }).catch(() => ''), code = (h.match(/complete_episodes\.aspx\?c41t4nzVQ=([A-Z]+)/i) || [])[1];
      const name = decode((h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1]).replace(/\s+/g, ' ').trim();
      if (code && name) progs.set(code.toUpperCase(), name.slice(0, 60));
      await sleep(1200);
    }
    if (progs.size) { s.progs = [...progs]; s.progAt = Date.now(); }
  }
  for (const [code, name] of s.progs || []) {
    const base = 'https://103fm.maariv.co.il/programs/complete_episodes.aspx?c41t4nzVQ=' + code;
    const items = cardsInHtml(await text(base, { fetchImpl }).catch(() => ''), base, c.link, c).filter(x => x.uploadDate)
      .map(x => !/ה?תו?כנית המלאה/.test(x.title + ' ' + (x.sub || '')) ? { ...x, title: x.title.includes(name) ? x.title : name + ' - ' + x.title, full: false, sub: '' } : ({ ...x, title: ((s.progs || []).some(p => x.title.startsWith(p[1])) ? (s.progs.find(p => x.title.startsWith(p[1]))[1]) : name) + ', התוכנית המלאה ' + x.uploadDate.slice(6) + '.' + x.uploadDate.slice(4, 6) + '.' + x.uploadDate.slice(2, 4), sub: name + ' ' + x.title, full: true }));
    if (items.length) { s.items = merge(s.items, items, 'url', c.keep); n += items.length; }
    await sleep(1200);
  }
  s.epAt = Date.now(); save();
  return n;
}
// ---- Mako: every programme by its name (30.12, owner: "פגוש את העיתונות" came slowly, mixed up and without names).
// Its index names all programmes and each programme's page lists its episodes, both as open data.
const makoPath = v => String(v).replace(/^https?:\/\/www\.mako\.co\.il/, '').replace(/[?#].*$/, '').replace(/\/$/, '');
export const makoProg = p => { const m = String(p).match(/^\/(mako-vod-[\w-]+)\/([\w-]+)/); return m ? m[1] + '/' + m[2].replace(/-(?:s\d{1,3}|\d{4}|(?=[0-9a-f]*\d)[0-9a-f]{12,})$/i, '') : ''; };
const makoSeason = p => { const m = String(p).match(/^\/mako-vod-[\w-]+\/[\w-]+-(?:s(\d{1,3})|(\d{4}))(?:\/|$)/i); return m ? Number(m[1] || m[2]) : 0; };
export function makoIndex(json) {
  const out = new Map();
  const walk = o => {
    if (!o || typeof o !== 'object') return;
    if (!Array.isArray(o)) {
      const strings = Object.entries(o).filter(([, v]) => typeof v === 'string' && v.length < 300);
      const p = strings.map(([, v]) => makoPath(v)).find(v => /^\/mako-vod-[\w-]+\/(?!VOD-|Video-|Article-)[\w-]+$/i.test(v) && !/live-tv|\/shorts$/.test(v));
      const he = ['title', 'name', 'programName', 'channelName', 'alt'].map(k => o[k]).concat(strings.map(([, v]) => v)).find(v => typeof v === 'string' && /[\u05D0-\u05EA]/.test(v) && v.length <= 60);
      const id = p && makoProg(p);
      if (id && he && !out.has(id)) out.set(id, { id, path: p, name: decode(he).replace(/\s+/g, ' ').trim() });
    }
    for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v);
  };
  walk(json?.root || json); return [...out.values()];
}
// A name as it is heard: "העתונאיות" and "העיתונות" are the same word without the letters that speech and typing vary in.
const FINAL = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' };
const bone = w => w.replace(/[ךםןףץ]/g, c => FINAL[c]).replace(/[אהוי]/g, '') || w;
const LINK = new Set(['את', 'עם', 'של', 'על', 'או', 'גם', 'ב', 'ה']);
const nameWords = t => norm(t).split(/[^\p{L}\p{N}]+/u).filter(w => w && !LINK.has(w));
function near(a, b) { // one letter changed, added or left out
  if (a === b) return true; if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false;
  let i = 0, x = a.length - 1, y = b.length - 1; while (i < a.length && a[i] === b[i]) i++; while (x >= i && y >= i && a[x] === b[y]) { x--; y--; }
  return x - i <= 0 && y - i <= 0;
}
const sameWord = (said, name) => { for (const w of [said, /^[והבלמשכ]/.test(said) && said.length > 3 ? said.slice(1) : null]) { if (!w) continue; if (w === name) return 3; const a = bone(w), b = bone(name); if (b.length >= 3 && a === b) return 2; if (near(a, b)) return 1; } return 0; };
export function findProgram(words, progs, { loose = false } = {}) {
  const said = nameWords(words); let best = null;
  for (const p of progs || []) {
    const name = [...new Set(nameWords(p.name))]; if (!name.length) continue;
    const got = name.map(n => Math.max(0, ...said.map(w => sameWord(w, n)))), hit = got.filter(Boolean).length;
    if (hit < name.length && !(name.length >= 3 && hit >= name.length * 0.6 && hit === said.length)
      // A radio programme is also called by its short name or by who presents it: every word that was said is in its name.
      && !(loose && said.length >= 2 && said.every(w => name.some(n => sameWord(w, n))))) continue;
    if (name.length === 1 && got[0] < 3 && bone(name[0]).length < 4) continue;
    const score = got.reduce((a, b) => a + b, 0) * 10 + hit - (name.length - hit) * 8;
    if (!best || score > best.score) best = { ...p, score, rest: said.filter(w => !name.some(n => sameWord(w, n))) };
  }
  return best;
}
// A programme's page as data. Only whole programmes (VOD-...), told by the programme's name, the part and the day.
export function makoItems(json, base = '', progName = '') {
  const d = json?.root || json, out = new Map(), here = progName || String(d?.channelName || '').trim(), prog = makoProg(base);
  // The page's address, day and names are taken by what they look like, not by one key's name (it differs between page kinds).
  const walk = o => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { for (const x of o) walk(x); return; }
    const strings = Object.entries(o).filter(([, v]) => typeof v === 'string' && v.length < 600);
    const near = [...strings, ...Object.values(o).filter(v => v && typeof v === 'object' && !Array.isArray(v)).flatMap(v => Object.entries(v).filter(([, x]) => typeof x === 'string' && x.length < 300))];
    const p = strings.map(([, v]) => makoPath(v)).find(v => /^\/mako-vod-[\w-]+\/.*VOD-[\w-]+\.htm$/.test(v)) || '';
    if (p && !/live-tv/.test(p) && (!prog || makoProg(p) === prog)) { // the page also shows other programmes: not under this name
      const day = near.map(([, v]) => v.match(/(?:^|[^\d])(\d{1,2})[./](\d{1,2})[./](?:20)?(\d{2})(?!\d)/)).find(Boolean) || null;
      const he = strings.filter(([k, v]) => /[\u05D0-\u05EA]/.test(v) && !/^(?:alt|credit|seo)/i.test(k)).map(([, v]) => decode(v).replace(/\s+/g, ' ').trim());
      const news = /\/main-newscast(?:-\w+)?\//.test(p), url = 'https://www.mako.co.il' + p, t = String(o.title || he[0] || '').replace(/\s+/g, ' ').trim();
      const ep = (near.map(([, v]) => v.match(/פרק\s*(\d{1,4})/)).find(Boolean) || [])[1], season = makoSeason(p);
      const name = news ? 'המהדורה המרכזית' : here || t, d1 = day ? day[1] + '.' + day[2] + '.' + day[3] : '';
      const head = !news && /[\u05D0-\u05EA]/.test(t) && !name.includes(t) && !t.includes(name) && t.length <= 70 && !/^פרק\s*\d+$/.test(t) ? t : '';
      if (name && (day || ep) && !out.has(url)) out.set(url, { url, prog: makoProg(p), epNo: ep ? Number(ep) : null, season: season || null, uploadDate: d1 ? dateIn(d1) : null,
        title: (news ? name + ' ' + d1 : [name + (ep ? ' פרק ' + ep : ''), head, d1].filter(Boolean).join(ep || head ? ', ' : ' ')).slice(0, 160),
        sub: [...new Set([season ? 'עונה ' + season : '', ...he.filter(x => x !== name)])].filter(Boolean).join(' ').slice(0, 200) });
    }
    for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v);
  };
  walk(d); return [...out.values()];
}
const makoJson = (p, fetchImpl, timeoutMs = 20000) => fetchImpl('https://www.mako.co.il' + p + '?platform=mobileApp', { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) }).then(async r => r.ok ? JSON.parse(await r.text()) : null).catch(() => null);
async function readMakoIndex(key, { fetchImpl = fetch } = {}) {
  const s = of(key), all = new Map();
  for (const p of CHANNELS[key].index) { const j = await makoJson(p, fetchImpl); for (const x of j ? makoIndex(j) : []) if (!all.has(x.id)) all.set(x.id, x); if (j && !all.size) s.indexKeys = Object.keys(j.root || j).slice(0, 20); }
  if (all.size) { s.programs = [...all.values()].slice(0, 900); s.programsAt = Date.now(); save(); }
  return all.size;
}
// One programme: its page now, and the season asked for (or the one before, when the page has only a few).
async function readMakoProgram(key, prog, { season = 0 } = {}, { fetchImpl = fetch } = {}) {
  const c = CHANNELS[key], s = of(key), seen = new Set(); let n = 0;
  const one = async p => {
    if (!p || seen.has(p)) return null; seen.add(p);
    if (Date.now() - (s.lists[p]?.at || 0) < (s.lists[p]?.n > 60 ? 20 : 8) * MIN && s.lists[p]?.n) { n += s.lists[p].n; return s.lists[p].seasons || []; }
    const j = await makoJson(p, fetchImpl); if (!j) return null;
    const items = makoItems(j, p, prog.name), more = [...new Set([...JSON.stringify(j).matchAll(/\/mako-vod-[\w-]+\/[\w-]+/g)].map(m => m[0]))].filter(x => makoProg(x) === prog.id && makoSeason(x) && x !== p).sort((a, b) => makoSeason(b) - makoSeason(a)).slice(0, 40);
    s.lists[p] = { at: Date.now(), n: items.length, seasons: more }; n += items.length;
    if (items.length) s.items = merge(s.items, items, 'url', c.keep);
    return more;
  };
  const seasons = await one(prog.path) || [];
  const want = season ? seasons.find(x => makoSeason(x) === season) || prog.path.replace(/-(?:s\d+|\d{4})$/, '') + (season > 1900 ? '-' : '-s') + season : null;
  if (want) await one(want); else if (n < 9) for (const x of seasons.slice(0, 2)) await one(x);
  save(); return n;
}
async function readMako(key, { fetchImpl = fetch } = {}) {
  const c = CHANNELS[key], s = of(key); let n = 0;
  for (const p of c.pages) {
    if (Date.now() - (s.lists[p]?.at || 0) < 14 * MIN) continue;
    const raw = await fetchImpl('https://www.mako.co.il' + p + '?platform=mobileApp', { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(30000) }).then(async r => r.ok ? (await r.text()).slice(0, 12e6) : 'HTTP ' + r.status).catch(e => 'ERR ' + String(e?.message).slice(0, 60));
    let j = null; try { j = JSON.parse(raw); } catch { try { console.info('[MAKO_LIST] not json', p, String(raw).slice(0, 120).replace(/\s+/g, ' ')); } catch {} }
    const items = j ? makoItems(j, p) : []; if (j && !items.length) try { console.info('[MAKO_LIST] no items', p, raw.length, Object.keys(j?.root || j).slice(0, 10).join(','), (raw.match(/VOD-[\w-]+\.htm/g) || []).length, (raw.match(/\d\d\.\d\d\.\d\d/g) || []).slice(0, 3).join(' ')); } catch {}
    s.lists[p] = { at: Date.now(), n: items.length }; n += items.length;
    if (!items.length) { // told in /channel-status: what an entry of the page looks like
      let sample = null; const look = (o, path) => { if (sample || !o || typeof o !== 'object') return; for (const [k, v] of Object.entries(o)) { if (typeof v === 'string' && /VOD-[\w-]+/.test(v)) { sample = { path, keys: Object.entries(o).slice(0, 30).map(([a, b]) => a + '=' + (typeof b === 'object' ? (b ? '{' + Object.keys(b).slice(0, 8) + '}' : 'null') : String(b).slice(0, 60))) }; return; } look(v, path + '/' + k); } };
      look(j, ''); s.lists[p].sample = j ? sample || Object.keys(j).slice(0, 30) : 'no data';
    }
    if (items.length) s.items = merge(s.items, items, 'url', c.keep);
  }
  save(); return n;
}
// Kol Play: the full programmes on its page have no address of their own - each one's play button is pressed once and
// the recording it asks for is kept.
async function readCards(key, { cards = playCards, first = false } = {}) {
  const c = CHANNELS[key], s = of(key), known = s.items.map(x => x.title);
  const got = (await cards(c.cards, { cardRe: /\d{1,2}\.\d{1,2}\.\d{2}\s*$/m.source, known, first }).catch(() => null)) || [];
  const items = got.map(x => { const it = cardToItem(c.cards + '#' + encodeURIComponent(x.text.replace(/\s+/g, ' ')), x.text); return it && { ...it, url: c.cards + '?p=' + encodeURIComponent(it.title), media: x.url }; }).filter(Boolean);
  if (items.length) { s.items = merge(s.items, items); s.ok = Date.now(); s.fails = 0; }
  s.cardsAt = Date.now(); s.last = { at: new Date().toISOString(), opened: items.length }; save();
  return items.length;
}

// ---- matching ----
const STOP = new Set(['של', 'את', 'עם', 'על', 'מה', 'זה', 'גם', 'או', 'אני', 'תוכנית', 'תכנית', 'התוכנית', 'התכנית', 'תוכניות', 'האחרונה', 'האחרון', 'החדשה', 'החדש', 'מלאה', 'המלאה', 'פרק', 'סרטון', 'סרטונים', 'הסרטונים', 'חדש', 'חדשים', 'בערוץ', 'מערוץ', 'ערוץ']);
const norm = t => String(t || '').toLowerCase().replace(/["'״׳`]/g, '');
export const queryWords = q => norm(q).split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 1 && !STOP.has(w));
// A word matches as said, or without one joined letter in front (ו ה ב ל מ ש כ) when enough is left of it.
export function wordIn(w, t) { return t.includes(w) || (w.length >= 5 && /^[והבלמשכ]/.test(w) && t.includes(w.slice(1))); }
export function matches(q, item, c = {}) {
  const ws = queryWords(q); if (!ws.length) return true;
  const t = norm([item.title, item.show, item.sub].filter(Boolean).join(' '));
  if (c.main && /מהדורה|מהדורת/.test(q) && /מרכזית|ערב|חדשות/.test(q) && c.main.test(item.title)) return true;
  const n = ws.filter(w => wordIn(w, t)).length;
  return ws.length <= 2 ? n === ws.length : n >= Math.ceil(ws.length * 0.6);
}

// A recording as one mp3 file, known from its beginning: its size and the rate written in its first sound frame. (Radio 103's
// server does not let a file be read from its end, so measuring it the usual way read a whole programme and ran out of time.)
const KBPS = { 3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
export function mp3Rate(buf) {
  let i = buf.length > 10 && buf.toString('latin1', 0, 3) === 'ID3' ? 10 + ((buf[6] & 127) << 21 | (buf[7] & 127) << 14 | (buf[8] & 127) << 7 | (buf[9] & 127)) : 0;
  if (i >= buf.length - 4) i = 0;
  for (; i < buf.length - 4; i++) if (buf[i] === 0xff && (buf[i + 1] & 0xe6) === 0xe2) { // layer 3
    const v = (buf[i + 1] >> 3) & 3, rate = KBPS[v === 3 ? 3 : 2][buf[i + 2] >> 4], hz = [44100, 48000, 32000][(buf[i + 2] >> 2) & 3]; if (v === 1 || !rate || !hz) continue;
    const real = v === 3 ? hz : v === 2 ? hz / 2 : hz / 4, len = Math.floor((v === 3 ? 144 : 72) * rate * 1000 / real) + ((buf[i + 2] >> 1) & 1);
    if (i + len + 1 >= buf.length || (buf[i + len] === 0xff && (buf[i + len + 1] & 0xe6) === 0xe2)) return rate * 1000;
  }
  return null;
}
export async function mp3Seconds(url, { headers = {}, timeoutMs = 12000, fetchImpl = fetch } = {}) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetchImpl(url, { headers: { 'user-agent': UA, ...headers }, redirect: 'follow', signal: ac.signal }); if (!r.ok || !r.body?.getReader) return null;
    const size = Number(r.headers.get('content-length')) || 0, rd = r.body.getReader(), parts = []; let n = 0;
    while (n < 200000) { const { done, value } = await rd.read(); if (done) break; parts.push(Buffer.from(value)); n += value.length; }
    const rate = mp3Rate(Buffer.concat(parts)); return rate && size > n ? Math.round(size * 8 / rate) : null;
  } catch { return null; } finally { clearTimeout(t); ac.abort(); }
}
const resolved = new Map(); // page -> {at, url, headers, duration}
// The recording a channel's programme page plays. The site's own player is started like a visitor does;
// its live channel (which such pages also load) is never taken for the programme.
export async function resolveChannelPage(page, { timeoutMs = 40000, fresh = false, deps = {} } = {}) {
  let host = ''; try { host = new URL(page).hostname; } catch { return null; }
  const key = channelOf(host), c = CHANNELS[key]; if (!c || !c.link?.test(page)) return null;
  const hit = resolved.get(page); if (hit && !fresh && Date.now() - hit.at < (c.mako ? 4 : 45) * MIN) return hit; // Mako's address is good for a short time only
  const W = deps.web || await import('./web-media.js'), until = Date.now() + timeoutMs;
  if (/^https:\/\/(?:www\.)?kol-play/.test(page)) return null;
  const seen = []; // what the page played and why it was not taken (for /channel-status; no values of the address)
  const check = async (url, headers) => {
    if (/soundhelix\.com/i.test(url)) return null; // a player's demo song
    const names = (() => { try { return [...new URL(url).searchParams.keys()].join(','); } catch { return ''; } })();
    // A finished programme cut out of the channel's stream by its hours (13, 14): the address carries the hours,
    // and the playlist may have no end mark. Without hours in the address, no end mark means the live channel.
    const cut = c.timeshift && /(?:^|[?&])(?:start|begin|from|startTime|start_time)=[^&]+/i.test(url) && /(?:^|[?&])(?:end|stop|to|endTime|stopTime|end_time)=[^&]+/i.test(url);
    const tries = /\/livedash\//.test(url) ? [url.replace('/livedash/', '/livehls/').replace(/(\.livx)(?:\/[^?]*)?(\?|$)/, '$1/playlist.m3u8$2')] : [url]; // the same public stream as a playlist
    if (/\.(?:mp4|m4v|mp3|m4a)(?:\?|$)/i.test(url)) { // the recording as one file
      const quick = /\.mp3(?:\?|$)/i.test(url) ? await (deps.mp3 || mp3Seconds)(url, { headers, timeoutMs: Math.max(1500, Math.min(12000, until - Date.now())) }) : null;
      if (quick >= 60) { if (seen.length < 8) seen.push({ at: url.replace(/^https?:\/\/([^/]+).*?([^/?]*)(?:\?.*)?$/, '$1 $2'), params: names, sec: quick, live: false, ok: true }); return { duration: quick, url, live: false }; }
      const p = await W.probeMediaStreams?.(url, { headers, timeoutMs: Math.max(1500, Math.min(25000, until - Date.now())) }), sec = Math.round(Number(p?.format?.duration) || 0);
      const ok = sec >= 60 && !!p?.streams?.some(x => x.codec_type === 'audio');
      if (seen.length < 8) seen.push({ at: url.replace(/^https?:\/\/([^/]+).*?([^/?]*)(?:\?.*)?$/, '$1 $2'), params: names, sec: sec || null, live: false, ok });
      return ok ? { duration: sec, url, live: false } : null;
    }
    for (const u of tries) {
      const i = await W.hlsQuickInfo(u, { headers, timeoutMs: Math.max(1500, Math.min(9000, until - Date.now())) });
      const ok = !!i && i.duration >= (i.live ? 600 : 60) && (!i.live || cut);
      if (seen.length < 8) seen.push({ at: u.replace(/^https?:\/\/([^/]+).*?([^/?]*)(?:\?.*)?$/, '$1 $2'), params: names, sec: i?.duration || null, live: !!i?.live, ok });
      if (ok) return { ...i, url: u, asVod: !!i.live };
    }
    return null;
  };
  let out = null, denied = false;
  if (c.mako) { // the site's own public playback way (mako-public-media.js)
    const m = await (deps.mako || (await import('./mako-public-media.js')).resolveMakoPublic)(page, { timeoutMs: 20000 }).catch(() => null);
    denied = m?.reason === 'access_denied'; // for subscribers only: not offered
    for (const u of m?.mediaUrls || []) { const i = await check(u, m.httpHeaders); if (i) { out = { url: i.url, alternateUrls: m.mediaUrls.filter(x => x !== u), headers: m.httpHeaders, duration: i.duration, title: m.title, image: m.image }; break; } }
  } else if (c.html || c.scan) {
    const m = c.scan ? await W.scanPage(page, { fetchImpl: deps.fetchImpl || fetch, timeoutMs: 12000 }) : W.mediaInHtml(await text(page, { fetchImpl: deps.fetchImpl || fetch }).catch(() => ''), page);
    for (const url of m?.mediaUrls || []) { const headers = { 'User-Agent': UA, Referer: page }, i = await check(url, headers); if (i) { out = { url: i.url, headers, duration: i.duration, asVod: i.asVod, title: m.title, image: m.image }; break; } }
  }
  if (!out && !c.mako && (deps.sniff || browserAvailable())) {
    const infos = new Map();
    const s = await (deps.sniff || sniffPage)(page, { timeoutMs: Math.max(8000, until - Date.now()), first: true, play: c.play || /^(?:צפייה|נגן|האזנה|Play$)/, accept: async m => { const i = await check(m.url, m.headers); if (i) infos.set(m.url, i); return !!i; } }).catch(() => null);
    for (const m of s?.media || []) if (!infos.has(m.url)) { const i = await check(m.url, m.headers); if (i) infos.set(m.url, i); }
    const best = (s?.media || []).filter(m => infos.has(m.url)).sort((a, b) => infos.get(b.url).duration - infos.get(a.url).duration)[0];
    if (best) out = { url: infos.get(best.url).url, asVod: infos.get(best.url).asVod, headers: best.headers, duration: infos.get(best.url).duration, title: s.title, image: s.image };
  }
  const st = of(key); st.last = { page: page.slice(-60), at: new Date().toISOString(), found: !!out, seen }; const row = st.items.find(x => x.url === (c.query ? page.replace(/#.*$/, '') : page.replace(/[?#].*$/, '')));
  if (out) { out.at = Date.now(); resolved.set(page, out); if (resolved.size > 300) resolved.delete(resolved.keys().next().value); st.ok = Date.now(); st.fails = 0; if (row) { row.durationSec = out.duration; row.good = Date.now(); delete row.bad; } }
  else { if (!denied) { st.fail = Date.now(); st.fails = (st.fails || 0) + 1; } if (row) { row.bad = denied ? 2 : (row.bad || 0) + 1; row.badAt = Date.now(); } }
  save();
  return out;
}
// Just before a download: the page's address is replaced by the recording itself (fresh, never an expired link).
export async function refreshChannelItem(item, opts = {}) {
  if (!item?.channelPage) return item;
  const r = await resolveChannelPage(item.channelPage, { fresh: !!opts.fresh, timeoutMs: Math.max(40000, opts.timeoutMs || 0), ...(opts.deps ? { deps: opts.deps } : {}) });
  if (!r) throw Object.assign(new Error('the channel page gave no recording'), { code: 'web_access_unavailable' });
  return { ...item, url: r.url, alternateUrls: r.alternateUrls || [], httpHeaders: r.headers || {}, asVod: !!r.asVod, referer: r.headers?.Referer || item.channelPage, durationSec: item.durationSec || r.duration };
}

// A search that names a channel: its kept list, newest first. ready = known to play (offered at once);
// check = found on the site but its player was not proven yet (opened before it is offered).
export async function channelSearch(q, host, { words = q, waitMs = 14000, deps = {} } = {}) {
  const key = channelOf(host), c = CHANNELS[key]; if (!c) return null;
  const s = of(key), stale = l => Date.now() - (s.lists[l.url]?.at || 0) > 20 * MIN;
  // A programme of the station named in the words: its own page is read now ("המהדורה המרכזית בקול ברמה").
  const show = (s.shows || []).map(x => ({ x, n: queryWords(words).filter(w => wordIn(w, norm(x.title))).length })).filter(o => o.n && o.n >= Math.min(2, queryWords(words).length)).sort((a, b) => b.n - a.n).slice(0, 2).map(o => ({ url: o.x.url, show: o.x.title }));
  const due = [...show, ...c.lists].filter(l => stale(l) && (!l.names || l.names.test(q)));
  const jobs = [...due.slice(0, 2).map(l => readList(key, l, { ...deps, first: true })), ...(c.yt && Date.now() - (s.ytAt || 0) > 20 * MIN ? [readYoutube(key, deps)] : [])];
  if (c.cards && Date.now() - (s.cardsAt || 0) > 20 * MIN) jobs.push(readCards(key, { ...deps, first: true }));
  if (c.mako && c.pages.some(p => Date.now() - (s.lists[p]?.at || 0) > 20 * MIN)) jobs.push(readMako(key, deps));
  // Mako: the programme that was named, by its own page. The rest of the words choose a part, a season or a day of it.
  let prog = null;
  if (c.mako) {
    if (!s.programs?.length) await readMakoIndex(key, deps).catch(() => 0);
    prog = findProgram(words, s.programs);
    if (prog) jobs.push(readMakoProgram(key, prog, { season: Number(String(words).match(/עונה\s*(\d{1,4})/)?.[1]) || 0 }, deps));
  }
  if (c.omny) {
    if (!s.programs?.length) await readOmnyIndex(key, deps).catch(() => 0);
    const said = String(words).replace(/(?:^|\s)[בומ]?(?:כאן(?:\s+(?:11|ב))?|רשת\s+ב|תאגיד(?:\s+השידור)?)(?=\s|$)/g, ' ').trim();
    prog = findProgram(said, s.programs, { loose: true }); // the television edition is not a radio programme with a like name
    if (prog && ((/מהדור/.test(said) && !/מהדור/.test(prog.name)) || (nameWords(prog.name).length === 1 && nameWords(said).length > 2))) prog = null;
    if (prog && Date.now() - (s.feeds?.[prog.id] || 0) > 5 * MIN) jobs.push(readOmnyProgram(key, prog, deps));
  }
  if (jobs.length) await Promise.race([Promise.allSettled(jobs), new Promise(r => setTimeout(r, waitMs).unref?.())]);
  // Files of a programme page have no length written: the newest that fit are measured now.
  const bare = c.files ? s.items.filter(x => x.media && !x.durationSec && !failed(x) && matches(words, x, c)).sort(newest).slice(0, 9) : [];
  if (bare.length) { const W = deps.web || await import('./web-media.js');
    await Promise.race([Promise.all(bare.map(async x => { const sec = await (deps.mp3 || mp3Seconds)(x.media) || Math.round(Number((await W.probeMediaStreams?.(x.media, { timeoutMs: 12000 }).catch(() => null))?.format?.duration) || 0); if (sec) { x.durationSec = sec; s.ok = Date.now(); s.fails = 0; } })), new Promise(r => setTimeout(r, 13000).unref?.())]); save(); }
  let hit = s.items.filter(x => !failed(x) && matches(words, x, c)).sort(newest);
  if (prog) {
    const of1 = s.items.filter(x => x.prog === prog.id && !failed(x)).sort(newest), se = Number(String(words).match(/עונה\s*(\d{1,4})/)?.[1]), ep = Number(String(words).match(/פרק\s*(\d{1,4})/)?.[1]);
    let part = of1.filter(x => (!se || x.season === se) && (!ep || x.epNo === ep));
    const rest = queryWords((prog.rest || []).join(' ')).filter(w => !['עונה', 'במאקו', 'מאקו', 'ערוץ', 'בערוץ', '12', 'כאן', 'בכאן', '11', 'רשת', 'ברשת', 'ב'].includes(w) && w !== String(se) && w !== String(ep));
    if (rest.length) { const by = part.filter(x => rest.every(w => wordIn(w, norm(x.title + ' ' + (x.sub || ''))))); if (by.length) part = by; }
    if (part.length || of1.length) hit = part.length ? part : of1;
    // The first page is opened now, together: its lengths are told, and what is for subscribers only is not offered.
    const open = hit.slice(0, 9).filter(x => !x.durationSec && !x.media);
    if (open.length) await Promise.race([Promise.allSettled(open.map(x => resolveChannelPage(x.url, { timeoutMs: 15000, deps }))), new Promise(r => setTimeout(r, 6000).unref?.())]);
    hit = hit.filter(x => !failed(x));
  }
  const healthy = s.ok && ((s.fails || 0) < 3 || (c.audio && Date.now() - s.ok < 12 * 60 * MIN)) && !c.mixed; // a slow station is not a closed one
  const item = x => ({ url: x.media || x.url, page: x.url, channelPage: x.media ? null : x.url, title: x.show && !x.title.includes(x.show) ? x.title + ' - ' + x.show : x.title, site: c.hosts[0], siteLabel: c.label, uploadDate: x.uploadDate || null, durationSec: x.durationSec || null, hasVideo: !c.audio && !x.aud, hasAudio: true, live: false });
  const ready = hit.filter(x => x.media || x.good || healthy).map(item);
  const check = hit.filter(x => !(x.media || x.good || healthy)).slice(0, 12).map(x => ({ url: x.url, title: x.title, site: c.hosts[0], source: 'channel', uploadDate: x.uploadDate || null, channel: key }));
  // Kan: no full edition on its YouTube - the newest reports of the edition instead, and the caller is told so.
  let up = c.yt ? s.yt.filter(x => matches(words, x, c)) : [], note = '';
  if (c.ytMain && !up.some(x => c.main.test(x.title)) && /מהדור/.test(words)) { const ed = s.yt.filter(x => x.edition); up = ed.length ? ed : s.yt; note = up.length ? c.note : ''; }
  const official = c.yt ? up.sort(newest).map(x => ({ id: x.videoId, title: x.title, site: 'youtube.com', siteLabel: 'הערוץ הרשמי של ' + c.label + ' ביוטיוב', uploadDate: x.uploadDate, durationSec: null, hasVideo: true, hasAudio: true, live: false, official: true })) : [];
  return { key, note, ready, check, official, officialFirst: !!c.ytMain && !prog };
}

export function catalogStatus() {
  return Object.fromEntries(Object.entries(CHANNELS).map(([k, c]) => { const s = of(k); return [k, { label: c.label, items: s.items.length, youtube: s.yt.length, full: s.items.filter(x => x.full).length || undefined, opened: s.items.filter(x => x.good || x.media).length, newest: s.items[0] ? { title: s.items[0].title, date: s.items[0].uploadDate } : null,
    newestMain: (c.main && (s.items.find(x => c.main.test(x.title)) || s.yt.find(x => c.main.test(x.title)))?.title) || null, playedOk: s.ok ? new Date(s.ok).toISOString() : null, failsInARow: s.fails || 0, lastPlayer: s.last || null, editionReports: s.yt.filter(x => x.edition).length || undefined, rssPrograms: s.rssIds?.length, programs: s.progs?.map(p => p[1]) || (CHANNELS[k].omny ? s.programs?.length : s.programs?.map(p => p.name)), indexKeys: s.indexKeys, now: CHANNELS[k].omny ? (s.programs || []).filter(p => Date.now() - Date.parse(p.at) < 8 * 24 * 60 * MIN).slice(0, 120).map(p => [p.name, p.net, p.n, p.about]) : undefined, shows: s.shows?.length,
    lists: Object.fromEntries(Object.entries(s.lists).map(([u, l]) => [u, { n: l.n, at: new Date(l.at).toISOString(), ...(l.sample ? { sample: l.sample } : {}) }])) }]; }));
}
// The quiet background round: one channel after another, only when the server has room. After the lists are read,
// the newest main edition is opened once, so it is known every day that each player still works.
export async function catalogRound({ log = console, room = null, deps = {} } = {}) {
  const wait = room || (async () => (await import('./resource-guard.js')).waitForRoom({ maxWaitMs: 10 * MIN, label: 'channel lists' }));
  for (const [key, c] of Object.entries(CHANNELS)) {
    const s = of(key), n = [];
    try {
      for (const l of c.lists) if (Date.now() - (s.lists[l.url]?.at || 0) > (l.render ? 45 : 14) * MIN) { await wait(); n.push(await readList(key, l, deps)); }
      if (c.yt && Date.now() - (s.ytAt || 0) > 14 * MIN) n.push(await readYoutube(key, deps));
      if (c.rss && Date.now() - (s.rssAt || 0) > 55 * MIN) n.push(await readRss(key, deps));
      if (c.files) for (const u of (s.recent || []).slice(0, 15)) if (Date.now() - (s.lists[u]?.at || 0) > 60 * MIN) { n.push(await readList(key, { url: u, show: (s.shows || []).find(x => x.url === u)?.title || '' }, deps)); await new Promise(r => setTimeout(r, 1000).unref?.()); }
      if (c.omny) {
        if (Date.now() - (s.programsAt || 0) > 60 * MIN) n.push(await readOmnyIndex(key, deps));
        // The programmes that were on the air in the last days, so that a general search has them ready too.
        const due = (s.programs || []).filter(p => /כאן ב|הסכתים/.test(p.net) && Date.now() - Date.parse(p.at) < 3 * 24 * 60 * MIN && !(s.feeds?.[p.id] > Date.parse(p.at))).slice(0, 12);
        for (const p of due) { n.push(await readOmnyProgram(key, p, deps).catch(() => 0)); await new Promise(r => setTimeout(r, 1200).unref?.()); }
      }
      if (c.mako) { n.push(await readMako(key, deps)); if (Date.now() - (s.programsAt || 0) > 6 * 60 * MIN) n.push(await readMakoIndex(key, deps)); }
      if (c.programs && Date.now() - (s.epAt || 0) > 40 * MIN) n.push(await readEpisodes(key, deps));
      if (c.cards && Date.now() - (s.cardsAt || 0) > 40 * MIN) { await wait(); n.push(await readCards(key, deps)); }
      const wantOpen = x => !x.media && !x.good && !failed(x) && (!c.main || c.main.test(x.title)) && (!c.programs || x.full);
      for (const next of c.link ? s.items.filter(wantOpen).slice(0, c.mixed ? 6 : 3) : []) { await wait(); await resolveChannelPage(next.url, { deps }); }
      if (n.length) log.info?.('[CHANNELS] list read', { channel: key, found: n, kept: s.items.length, youtube: s.yt.length, newest: s.items[0]?.title || null, fails: s.fails || 0 });
    } catch (e) { log.warn?.('[CHANNELS] round failed', { channel: key, message: String(e?.message || e).slice(0, 120) }); }
  }
}
let timer = null;
export function startCatalog() {
  if (timer || process.env.NODE_TEST_CONTEXT || String(process.env.CHANNEL_CATALOG || 'on') === 'off') return;
  let running = false;
  const go = async () => { if (running) return; running = true; try { await catalogRound(); } finally { running = false; } };
  setTimeout(go, 60e3).unref?.();
  timer = setInterval(go, 15 * MIN); timer.unref?.();
}
