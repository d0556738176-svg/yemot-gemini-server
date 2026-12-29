// Extension 2, keys 5 / 6 / 3 (owner, 18.11): a search across the whole web,
// not only YouTube. Text pieces the call reads; the call itself is in server.js.

import { sameChannel } from './channel-catalog.js';

const SITES = {
  'hidabroot.org': 'הידברות', 'prog.co.il': 'פרוג', 'yutorah.org': 'יו תורה', 'kan.org.il': 'כאן', 'soundcloud.com': 'סאונדקלאוד',
  'dailymotion.com': 'דיילימושן', 'vimeo.com': 'וימאו', 'archive.org': 'ארכיון האינטרנט', 'facebook.com': 'פייסבוק',
  'instagram.com': 'אינסטגרם', 'youtube.com': 'יוטיוב', 'youtu.be': 'יוטיוב', 'music.youtube.com': 'יוטיוב מיוזיק',
  'kol-halashon.com': 'קול הלשון', 'kolhalashon.com': 'קול הלשון', 'meirtv.com': 'מאיר', 'meirtv.co.il': 'מאיר',
  'torahanytime.com': 'תורה אניטיים', 'jewishmusic.fm': 'ג\'ואיש מיוזיק', 'kikar.co.il': 'כיכר השבת', 'bhol.co.il': 'בחדרי חרדים',
  'mako.co.il': 'מאקו', '13tv.co.il': 'רשת 13', 'c14.co.il': 'ערוץ 14', 'ynet.co.il': 'ynet', 'walla.co.il': 'וואלה', 'i24news.tv': 'i24NEWS',
  't.me': 'טלגרם', 'telegram.me': 'טלגרם', 'rumble.com': 'ראמבל', 'kick.com': 'קיק', 'twitch.tv': 'טוויץ\'',
  'jdn.co.il': 'ג\'י די אן', 'behadrey.co.il': 'בחדרי חרדים', 'tiktok.com': 'טיקטוק', 'twitter.com': 'טוויטר', 'x.com': 'אקס',
  // 23.12 (owner): Ran Levi's network, Doron Fishler, Historia Gdola BaKtana, the podcast sites, Drive.
  'ranlevi.com': 'עושים היסטוריה', 'osimhistoria.com': 'עושים היסטוריה', 'doronfishler.com': 'דורון פישלר', 'historia.co.il': 'היסטוריה גדולה בקטנה',
  'player.fm': 'פלייר אף אם', 'podbean.com': 'פודבין', 'omny.fm': 'אומני', 'buzzsprout.com': 'באזספראוט', 'spreaker.com': 'ספריקר', 'castbox.fm': 'קאסטבוקס',
  'podcasts.apple.com': 'הפודקאסטים של אפל', 'drive.google.com': 'גוגל דרייב', '103fm.maariv.co.il': 'רדיו 103',
  'now14.co.il': 'ערוץ 14', 'i24news.co.il': 'i24NEWS', 'ch16.co.il': 'ערוץ 16', 'kol-play.co.il': 'קול פליי', '93fm.co.il': 'קול חי', 'emess.co.il': 'קול חי',
  'glz.co.il': 'גלי צה"ל', 'gly.co.il': 'גלי ישראל', 'kol-barama.co.il': 'קול ברמה',
};
// Other names a caller may say for a site (23.12: "בעושים היסטוריה", "ברן לוי").
const ALIASES = [['דרייב', 'drive.google.com'], ['קולהלשון', 'kolhalashon.com'],
  // 29.12 (owner): the TV channels and radio stations by the names he says.
  ['כאן 11', 'kan.org.il'], ['כאן חדשות', 'kan.org.il'], ['תאגיד השידור', 'kan.org.il'], ['רשת ב', 'kan.org.il'], ['כאן ב', 'kan.org.il'], ['כאן רשת ב', 'kan.org.il'],
  ['ערוץ 12', 'mako.co.il'], ['חדשות 12', 'mako.co.il'], ['קשת 12', 'mako.co.il'], ['רשת 12', 'mako.co.il'],
  ['ערוץ 13', '13tv.co.il'], ['חדשות 13', '13tv.co.il'], ['רשת 13', '13tv.co.il'],
  ['ערוץ 14', 'now14.co.il'], ['עכשיו 14', 'now14.co.il'], ['חדשות 14', 'now14.co.il'],
  ['ערוץ 16', 'ch16.co.il'], ['חדשות 16', 'ch16.co.il'], ['קול פליי', 'kol-play.co.il'], ['רדיו קול חי', '93fm.co.il'], ['קול חי', '93fm.co.il'],
  ['i24', 'i24news.tv'], ['אי 24', 'i24news.tv'], ['24 ניוז', 'i24news.tv'], ['אי 24 ניוז', 'i24news.tv'],
  ['גלי צהל', 'glz.co.il'], ['גלי צה"ל', 'glz.co.il'], ['גלצ', 'glz.co.il'],
  ['גלי ישראל', 'gly.co.il'], ['רדיו גלי ישראל', 'gly.co.il'],
  ['רדיו 103', '103fm.maariv.co.il'], ['103 אף אם', '103fm.maariv.co.il'], ['103fm', '103fm.maariv.co.il'],
  ['קול ברמה', 'kol-barama.co.il'], ['רדיו קול ברמה', 'kol-barama.co.il']];
// 23.12 (owner: "in Doron Fishler, will it find what he has on Facebook too?"): a PERSON's name is
// words to search everywhere (his site, his podcasts, his Facebook...), never "only one site".
// When the words name a person AND a site ("דורון פישלר בפייסבוק"), the site decides.
const PERSON_NAMES = /^(?:דורון פישלר|רן לוי)$/;

// Owner (request 203): 9 results on every page; pressing 0 (and #) brings
// the next 9 (server.js advances the start by this size).
export const WEB_PAGE_SIZE = 9;

// "hidabroot.org" -> "הידברות"; an unknown site by its name without the ending.
export function siteName(host) {
  const h = String(host || '').toLowerCase().replace(/^(?:www|m|he|il)\./, '');
  if (SITES[h]) return SITES[h];
  const k = Object.keys(SITES).find(x => h.endsWith('.' + x));
  if (k) return SITES[k];
  return h.replace(/\.(?:co|org|net|gov|ac)\.il$|\.(?:com|org|net|il|fm|tv|info|co|io|me)$/, '').replace(/[.-]+/g, ' ') || 'אתר';
}

export function lengthText(sec) {
  const s = Math.round(Number(sec) || 0);
  if (!s) return '';
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  if (h) return 'אורך ' + (h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : h + ' שעות') + (m ? ' ו ' + (m === 1 ? 'דקה' : m + ' דקות') : '');
  if (s < 60) return 'אורך ' + s + ' שניות';
  const mm = Math.round(s / 60);
  return 'אורך ' + (mm === 1 ? 'דקה' : mm + ' דקות');
}

export function youtubeIdOf(url) {
  const m = String(url || '').match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

// The results of one search as one list: the downloadable recordings found on
// other sites first, then YouTube links the search found (not repeated).
// Titles from search engines often carry HTML codes (&quot; &#39; &amp;);
// left as they are, the phone reads "quot" and "39" aloud.
export function cleanTitle(t) {
  return String(t || '')
    .replace(/&(?:quot|#34|#x22);/gi, '"').replace(/&(?:#39|#x27|apos|rsquo|lsquo);/gi, "'")
    .replace(/&(?:amp|#38);/gi, '&').replace(/&nbsp;|&#160;/gi, ' ').replace(/&(?:lt|gt);/gi, ' ')
    .replace(/&#(\d{2,5});/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]{2,5});/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/\s+/g, ' ').trim();
}
export function mergeResults(found) {
  const isYt = site => /(?:youtube\.com|youtu\.be)/i.test(site || '');
  const out = (found?.items || []).filter(x => !isYt(x.site) || x.live || x.official).map(x => ({
    videoId: x.id,
    title: cleanTitle(x.title),
    site: x.site,
    durationSeconds: x.durationSec || null,
    hasVideo: !!x.hasVideo,
    web: !x.official, // 29.12: a channel's official YouTube upload goes the regular YouTube way
    live: !!x.live,
    siteLabel: x.siteLabel || null,
    uploadDate: x.uploadDate || null,
  }));

  // Owner (206): the search in all the sites gives results from the sites
  // only - never YouTube search results. Only a live YouTube broadcast found
  // among the items (when the caller asked for a live one) stays.
  // Live broadcasts first when the caller asked for one.
  // Then non-YouTube website items first, and YouTube items at the end.
  out.sort((a, b) => {
    if (Number(b.live) !== Number(a.live)) return Number(b.live) - Number(a.live);
    const aYt = isYt(a.site) ? 1 : 0;
    const bYt = isYt(b.site) ? 1 : 0;
    return aYt - bYt;
  });

  return out;
}

// 29.12 (owner): a search that names a site gives its results from the newest to the oldest.
// The date is the file's own (upload_date) or the date in its title ("| 24.12.26", "24/12/2026").
export function dateKey(x) {
  const u = String(x?.uploadDate || '').replace(/^(\d{4})-(\d\d)-(\d\d).*$/, '$1$2$3'); if (/^\d{8}$/.test(u)) return Number(u);
  const m = String(x?.title || '').match(/(?:^|[^\d])(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/);
  if (!m) return 0;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]), mo = Number(m[2]), d = Number(m[1]);
  return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? y * 10000 + mo * 100 + d : 0;
}
export function newestFirst(list) { return list.map((x, i) => ({ x, i, k: dateKey(x) })).sort((a, b) => (b.k - a.k) || (a.i - b.i)).map(o => o.x); }
// "1, <title>, מאתר הידברות, אורך 12 דקות, שמע בלבד."
export function resultsPageText(items, start, size, { spoken = x => x } = {}) {
  return items.slice(start, start + size).map((x, i) =>
    (start + i + 1) + ', ' + spoken(x.title) + ', ' + (x.siteLabel ? 'מ' + x.siteLabel : 'מאתר ' + siteName(x.site)) + (x.live ? ', שידור חי עכשיו' : (lengthText(x.durationSeconds) ? ', ' + lengthText(x.durationSeconds) : '') + (x.hasVideo ? '' : ', שמע בלבד')) + '.'
  ).join(' ');
}

// What is said while the search runs. Pressing 1 no longer stops the site
// search early (owner 200): that cut the slow site checking short and read
// only the fast YouTube results. The caller waits for the sites to finish.
export function searchProgressText(p, q, first) {
  if (first) return 'מחפש עכשיו בכל האתרים את ' + q + '. זה לוקח עד שתי דקות. יושמעו תוצאות מהאתרים השונים בלבד, בלי יוטיוב. לחזרה לתפריט הקש כוכבית.';
  if (p?.stage === 'checking' && p.total) return 'נבדקו ' + p.done + ' מתוך ' + p.total + ' קישורים. נמצאו עד עכשיו ' + (p.found || 0) + ' תוצאות מהאתרים. נא להמתין לסיום החיפוש באתרים.';
  return 'מחפש באתרים, נא להמתין.';
}

export function noResultsText(found, q) {
  const failures = found?.unavailable || [];
  if (failures.some(x => x.reason === 'access_denied')) return 'נמצאו קישורים עבור ' + q + ', אבל האתר חסם את הגישה למדיה בבדיקה. כרגע אי אפשר להציע אותם להורדה. אפשר לנסות קישור אחר או לחפש שוב מאוחר יותר.';
  // Request 214: a timeout on some other junk link used to mask the real
  // reason - the matching film is for paying subscribers only.
  if (failures.some(x => x.reason === 'subscribers')) return 'החיפוש עבור ' + q + ' מצא קישורים, אבל הסרטונים שנמצאו בנושא הזה הם למנויים בתשלום בלבד, ואי אפשר להשמיע אותם בלי מנוי. אפשר לנסות קישור אחר או לחפש שוב מאוחר יותר.';
  // 23.12 (owner: "never say 'the media check did not finish'"): the caller
  // is offered to go on searching more links and more sites instead.
  if (found?.rest?.length || failures.some(x => x.reason === 'timeout')) return 'עדיין לא מצאתי הקלטה או סרטון פתוחים לשמיעה עבור ' + q + '. אני ממשיך לחפש באתרים נוספים.';
  return 'לא מצאתי באתרים הקלטה או סרטון שאפשר להוריד עבור ' + q + '. אפשר לנסות במילים אחרות.';
}

// 10.12 (owner: "it doesn't find on Hidabroot"): a site named in the request
// ("... הידברות" / "בהידברות" / "מהידברות") -> its address.
export function namedSiteOf(q) {
  // 23.12: whole names of several words too ("עושים היסטוריה", "קול הלשון"),
  // with or without ב / מ / ו before them.
  const text = ' ' + String(q || '').replace(/(^|\s)([בומלה]{1,2})[-־](?=\S)/g, '$1$2').replace(/I24/g, 'i24').replace(/\s+/g, ' ').trim() + ' '; // "ב-i24" too
  if (/קול חי מיוזיק/.test(text)) return null; // another station, with no recordings site of its own
  const has = name => [' ', ' ב', ' מ', ' ו', ' וב', ' ומ'].some(p => text.includes(p + name + ' '));
  const pairs = [...ALIASES, ...Object.entries(SITES).map(([host, name]) => [name, host])];
  for (const [name, host] of pairs.sort((a, b) => b[0].length - a[0].length)) {
    if (name.length < 3 || PERSON_NAMES.test(name) || /^(?:יוטיוב|כאן|מאיר|אקס|ynet|וואלה|מאקו ספורט)$/.test(name)) continue;
    if (has(name)) return host;
  }
  return null;
}
// When the named site had nothing open to hear, the caller is told so before
// the results from the other sites and YouTube.
export function namedSiteNote(results, q, unavailable = []) {
  const host = namedSiteOf(q);
  if (!host || (results || []).some(x => x.official || sameChannel(x.site, host) || String(x.site || '').toLowerCase().replace(/^www\./, '').endsWith(host))) return '';
  const locked = (unavailable || []).some(x => x?.reason === 'subscribers' && String(x.site || '').toLowerCase().endsWith(host));
  return locked
    ? 'באתר ' + siteName(host) + ' הסרטונים שנמצאו בנושא הזה נעולים, כנראה פתוחים רק למנויים בתשלום, ולכן אי אפשר להשמיע אותם. '
    : 'באתר ' + siteName(host) + ' לא נמצא קובץ פתוח לשמיעה בנושא הזה. ייתכן שהוא נעול למנויים בלבד. ';
}
