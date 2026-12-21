// Extension 2, keys 5 / 6 / 3 (owner, 18.11): a search across the whole web,
// not only YouTube. Text pieces the call reads; the call itself is in server.js.

const SITES = {
  'hidabroot.org': 'הידברות', 'prog.co.il': 'פרוג', 'yutorah.org': 'יו תורה', 'kan.org.il': 'כאן', 'soundcloud.com': 'סאונדקלאוד',
  'dailymotion.com': 'דיילימושן', 'vimeo.com': 'וימאו', 'archive.org': 'ארכיון האינטרנט', 'facebook.com': 'פייסבוק',
  'instagram.com': 'אינסטגרם', 'youtube.com': 'יוטיוב', 'youtu.be': 'יוטיוב', 'music.youtube.com': 'יוטיוב מיוזיק',
  'kol-halashon.com': 'קול הלשון', 'kolhalashon.com': 'קול הלשון', 'meirtv.com': 'מאיר', 'meirtv.co.il': 'מאיר',
  'torahanytime.com': 'תורה אניטיים', 'jewishmusic.fm': 'ג\'ואיש מיוזיק', 'kikar.co.il': 'כיכר השבת', 'bhol.co.il': 'בחדרי חרדים',
  'mako.co.il': 'מאקו', '13tv.co.il': 'רשת 13', 'c14.co.il': 'ערוץ 14', 'ynet.co.il': 'ynet', 'walla.co.il': 'וואלה', 'i24news.tv': 'i24NEWS',
  't.me': 'טלגרם', 'telegram.me': 'טלגרם', 'rumble.com': 'ראמבל', 'kick.com': 'קיק', 'twitch.tv': 'טוויץ\'',
  'jdn.co.il': 'ג\'י די אן', 'behadrey.co.il': 'בחדרי חרדים', 'tiktok.com': 'טיקטוק', 'twitter.com': 'טוויטר', 'x.com': 'אקס',
};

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
  const out = (found?.items || []).map(x => ({
    videoId: x.id,
    title: cleanTitle(x.title),
    site: x.site,
    durationSeconds: x.durationSec || null,
    hasVideo: !!x.hasVideo,
    web: true,
    live: !!x.live,
  }));

  const seen = new Set(out.map(x => x.videoId));
  // Owner (192/194/200): YouTube results are a fallback only - they are read
  // only when the sites gave nothing. When other sites have results, the
  // YouTube list (search-engine links and the direct YouTube search) is not
  // added at all. A live YouTube broadcast already inside items stays.
  const hasSiteResults = out.some(x => !isYt(x.site));
  for (const c of hasSiteResults ? [] : (found?.youtube || [])) {
    const id = youtubeIdOf(c.url);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      videoId: id,
      title: cleanTitle(c.title).replace(/\s*-\s*YouTube\s*$/i, '').trim() || 'סרטון ביוטיוב',
      site: 'youtube.com',
      durationSeconds: null,
      hasVideo: true,
      web: false,
      live: false,
    });
  }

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

// "1, <title>, מאתר הידברות, אורך 12 דקות, שמע בלבד."
export function resultsPageText(items, start, size, { spoken = x => x } = {}) {
  return items.slice(start, start + size).map((x, i) =>
    (start + i + 1) + ', ' + spoken(x.title) + ', מאתר ' + siteName(x.site) + (x.live ? ', שידור חי עכשיו' : (lengthText(x.durationSeconds) ? ', ' + lengthText(x.durationSeconds) : '') + (x.hasVideo ? '' : ', שמע בלבד')) + '.'
  ).join(' ');
}

// What is said while the search runs. Pressing 1 no longer stops the site
// search early (owner 200): that cut the slow site checking short and read
// only the fast YouTube results. The caller waits for the sites to finish.
export function searchProgressText(p, q, first) {
  if (first) return 'מחפש עכשיו בכל האתרים את ' + q + '. זה לוקח עד דקה. קודם יושמעו התוצאות מהאתרים השונים, ורק אם לא יימצאו תוצאות מהאתרים יושמעו תוצאות מיוטיוב. לחזרה לתפריט הקש כוכבית.';
  if (p?.stage === 'checking' && p.total) return 'נבדקו ' + p.done + ' מתוך ' + p.total + ' קישורים. נמצאו עד עכשיו ' + (p.found || 0) + ' תוצאות מהאתרים. נא להמתין לסיום החיפוש באתרים.';
  return 'מחפש באתרים, נא להמתין.';
}

export function noResultsText(found, q) {
  const failures = found?.unavailable || [];
  if (failures.some(x => x.reason === 'access_denied')) return 'נמצאו קישורים עבור ' + q + ', אבל האתר חסם את הגישה למדיה בבדיקה. כרגע אי אפשר להציע אותם להורדה. אפשר לנסות קישור אחר או לחפש שוב מאוחר יותר.';
  if (failures.some(x => x.reason === 'timeout')) return 'החיפוש עבור ' + q + ' מצא קישורים, אבל בדיקת המדיה לא הסתיימה בזמן. אפשר לנסות שוב.';
  return 'לא מצאתי באתרים הקלטה או סרטון שאפשר להוריד עבור ' + q + '. אפשר לנסות במילים אחרות.';
}

// 10.12 (owner: "it doesn't find on Hidabroot"): a site named in the request
// ("... הידברות" / "בהידברות" / "מהידברות") -> its address.
export function namedSiteOf(q) {
  const words = String(q || '').split(/\s+/);
  for (const [host, name] of Object.entries(SITES)) {
    if (name.length < 3 || /^(?:יוטיוב|כאן|מאיר)$/.test(name)) continue;
    if (words.some(w => w.replace(/^[בממו]/, '') === name || w === name)) return host;
  }
  return null;
}
// When the named site had nothing open to hear, the caller is told so before
// the results from the other sites and YouTube.
export function namedSiteNote(results, q, unavailable = []) {
  const host = namedSiteOf(q);
  if (!host || (results || []).some(x => String(x.site || '').toLowerCase().replace(/^www\./, '').endsWith(host))) return '';
  const locked = (unavailable || []).some(x => x?.reason === 'subscribers' && String(x.site || '').toLowerCase().endsWith(host));
  return locked
    ? 'באתר ' + siteName(host) + ' הסרטונים שנמצאו בנושא הזה נעולים, כנראה פתוחים רק למנויים בתשלום, ולכן אי אפשר להשמיע אותם. '
    : 'באתר ' + siteName(host) + ' לא נמצא קובץ פתוח לשמיעה בנושא הזה. ייתכן שהוא נעול למנויים בלבד. ';
}
