// Extensions 1 and 3 (owner, 30.12): recordings and videos of any site inside the conversation itself, exactly
// like YouTube - found, named, "תשמיע לי את זה", 1 = play, 2 = save (Yemot / his Drive; sound, video, video with
// Hebrew subtitles), and the talk goes on. No move to extension 2. The search itself runs in the extension 2 service.
import { webSearchIntent } from './web-media-intent.js';
import { isCapabilityQuestion } from './caller-intent.js';

const norm = t => String(t || '').normalize('NFKC').replace(/[.,!?״"]/g, ' ').replace(/\s+/g, ' ').trim();
const YT = /(?:יוטיוב|יויוטב|יוטוב|יו טיוב|youtube)/iu;
const LIVE = /(?:ה?שידור ה?חי|ה?שידורים ה?חיים|בלייב|לייב)/u;
// The sites and stations he calls by name.
export const SITE_NAME = /(?:^|\s)(?:ש?[בומלה]{0,2}[-־]?)(?:אתר\s+)?(?:מאקו|mako|ערוץ\s*(?:11|12|13|14|16)|כאן\s*(?:11|חדשות|רשת ב|ב)|רשת\s*(?:ב|12|13)|קשת(?:\s*12)?|חדשות\s*(?:12|13|14|16)|עכשיו\s*14|i\s?24|אי\s*24|24\s*ניוז|קול ברמה|קול חי|קול פליי|גלי ישראל|גלי צהל|רדיו\s*103|103\s*(?:fm|אף אם)|103fm|הידברות|קול הלשון|כיכר השבת|בחדרי חרדים|ערוץ מאיר|תאגיד השידור|ynet|וואלה|פרוג)(?=\s|$)/iu;
const SITES_WORD = /(?:באתרים|מהאתרים|בכל\s+(?:ה)?אתרים|מכל\s+(?:ה)?אתרים|באתר(?:ים)?\s+(?:אחרים|אחר)|מאתר(?:ים)?\s+(?:אחרים|אחר))/u;
const MEDIA = /(?:פרק|פרקים|תוכנית|תכנית|תוכניות|מהדורה|המהדורה|מהדורת|עונה|סרטון|סרטונים|סירטון|ראיון|קטע|קטעים|הקלטה|הקלטות|פודקאסט|סדרה|אולפן|ארץ נהדרת|פגוש את העיתונות|שש עם|וידאו|וידיאו|קליפ|שיעור|הרצאה|שיר|שידור|תשמיע|תשמיעי|תנגן|תנגני|לשמוע|להאזין)/u;
const NEW = /(?:ה?חדש(?:ה)?|ה?אחרו(?:ן|נה)|שיצא(?:ה)?|שעל(?:ה|תה)|שפורסמ?(?:ה)?|של היום|מהיום|של אתמול|מאתמול|הערב)(?=\s|$)/u;
const ASK = /(?:תחפש|תחפשי|חפש|חפשי|לחפש|תמצא|תמצאי|למצוא|תביא|תביאי|תשמיע|תשמיעי|להשמיע|תוריד|תורידי|להוריד|תשמור|תשמרי|תמליץ|תמליצי|רוצה לשמוע|רוצה את)/u;
// Questions about news, times or people are answered in words, not with a recording.
const INFO = /(?:מה קרה|מה קורה|מה חדש|מה אמרו|מה נאמר|על מה|(?:^|\s)מי (?!ב)|למה|מדוע|איפה|באיזו שעה|באיזה שעה|מתי|טלפון|כתובת|תקריא|תקראי|להקריא|כתבה|לוח שידורים|כמה עולה)/u;
const LEAD = /^(?:(?:נו|אז|כן|טוב|אוקיי|הלו|תשמע|תשמעי|בבקשה|אני|רוצה|ש|אפשר|תוכל|תוכלי|לך|עכשיו|מה דעתך על|מה אתה אומר על|מה את אומרת על|שמעת על|ראית את|דיברנו על|מה עם|יש לך|יש)\s+)*(?:(?:לשמוע|להאזין ל?|לחפש|תחפש|תחפשי|חפש|חפשי|תמצא|תמצאי|מצא|מצאי|למצוא|תביא|תביאי|תוריד|תורידי|להוריד|תשמור|תשמרי|לשמור|תשמיע|תשמיעי|להשמיע|תנגן|תנגני|תמליץ|תמליצי)\s+)?(?:לי\s+)?(?:על\s+)?(?:את\s+)?/u;

/** The words to search in the sites, or null when this is not a request for a recording from a site. */
export function siteRequest(text) {
  const t = norm(text);
  if (!t || /^בחרתי באפשרות/u.test(t) || LIVE.test(t) || isCapabilityQuestion(t)) return null;
  const sites = SITES_WORD.test(t);
  if (YT.test(t) && !sites) return null;
  let q = null;
  if (SITE_NAME.test(t) && !INFO.test(t) && (MEDIA.test(t) || NEW.test(t) || ASK.test(t))) q = t;
  else if (sites && ASK.test(t)) q = t;
  else q = webSearchIntent(t);
  if (!q) return null;
  q = q.replace(new RegExp('\\s*' + SITES_WORD.source + '(?=\\s|$)', 'gu'), ' ').replace(/\s+/g, ' ').trim()
    .replace(LEAD, '').replace(/(?:^|\s)(?:בבקשה|עכשיו)(?=\s|$)/gu, ' ').replace(/(?:^|\s)ש(?:יצא|יצאה|עלה|עלתה|פורסם|פורסמה)(?=\s|$)/gu, ' ').replace(/\s+/g, ' ').trim();
  return q.replace(SITE_NAME, ' ').trim().length >= 2 || (SITE_NAME.test(q) && (NEW.test(q) || MEDIA.test(q))) ? q.slice(0, 160) : null;
}
export const asksNewest = t => NEW.test(norm(t));

/** One result of the site search as the conversation keeps it (the same shape as a YouTube video). */
export function siteRef(x) {
  const d = String(x.uploadDate || '');
  const publishedAt = /^\d{8}/.test(d) ? d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8) + 'T12:00:00Z' : /^\d{4}-\d\d-\d\d/.test(d) ? d : null;
  return { type: 'video', videoId: x.videoId, title: String(x.title || '').slice(0, 200), channelTitle: x.siteName || '', durationSec: Number(x.durationSec) || 0, viewCount: null, publishedAt, language: 'he', web: true, hasVideo: x.hasVideo !== false };
}

const short = t => { const s = String(t || '').replace(/[\s|,-]*(?<!\d)\d{1,2}[./ ]\d{1,2}[./ ]\d{2,4}\s*$/, '').replace(/[|,.:;!?#*_"~]+/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > 90 ? s.slice(0, 90).replace(/\s+\S*$/, '') : s; };
const source = v => v.web ? (v.channelTitle ? ', ' + (/^(?:ה|אתר|ערוץ|רדיו)/u.test(v.channelTitle) ? 'מ' : 'מאתר ') + v.channelTitle : '') : (v.channelTitle ? ', בערוץ ' + v.channelTitle : '');
export { short as shortTitle, source as sourceText };

// What pressing 2 offers. key -> how and where.
const SAVE = {
  1: { dest: 'yemot', mode: 'audio', subs: false }, 2: { dest: 'yemot', mode: 'video', subs: false }, 3: { dest: 'yemot', mode: 'video', subs: true },
  4: { dest: 'drive', mode: 'audio', subs: false }, 5: { dest: 'drive', mode: 'video', subs: false }, 6: { dest: 'drive', mode: 'video', subs: true },
};
export const saveLabel = s => (s.mode === 'audio' ? 'קובץ שמע' : 'וידאו ' + (s.subs ? 'עם כתובית בעברית' : 'בלי כתובית')) + (s.dest === 'drive' ? ' לדרייב הפרטי' : ' לימות');
export function saveMenu(targets) {
  const list = [].concat(targets), video = list.some(v => v.hasVideo !== false), choices = {};
  for (const [k, s] of Object.entries(SAVE)) if (video || s.mode === 'audio') choices[k] = { type: 'save', label: saveLabel(s), targets: list, ...s };
  choices['7'] = { type: 'back', label: 'ביטול' };
  return { choices, reply: (list.length > 1 ? 'שמירת ' + list.length + ' קבצים. ' : 'שמירת ' + short(list[0].title) + '. ')
    + (video ? 'לימות: קובץ שמע הקש 1, וידאו בלי כתובית הקש 2, וידאו עם כתובית בעברית הקש 3. לדרייב הפרטי: קובץ שמע הקש 4, וידאו בלי כתובית הקש 5, וידאו עם כתובית בעברית הקש 6. '
      : 'לימות, קובץ שמע הקש 1. לדרייב הפרטי, קובץ שמע הקש 4. ') + 'לביטול ולהמשך השיחה הקש 7.' };
}
/** "וידאו עם כתובית לדרייב" said aloud -> { dest, mode, subs }, only what was really said. */
export function saveSpec(text) {
  const t = norm(text), out = {};
  if (/(?:דרייב|drive)/iu.test(t)) out.dest = 'drive'; else if (/(?:לימות|בימות|שלוחה\s*(?:11|אחת עשרה)|לתיקיי?ה|במערכת)/u.test(t)) out.dest = 'yemot';
  if (/(?:ו?וידי?או|סי?רטון)/u.test(t)) out.mode = 'video'; else if (/(?:שמע|אודיו|אודי|סאונד)(?=\s|$)/u.test(t)) out.mode = 'audio';
  if (/(?:בלי|ללא)\s+(?:ה)?כתובי/u.test(t)) { out.subs = false; out.mode = 'video'; } else if (/כתובי(?:ת|ות)/u.test(t)) { out.subs = true; out.mode = 'video'; }
  if (out.mode === 'audio') out.subs = false;
  return out;
}
/** He asks to keep what is talked about now ("תשמור לי את זה", "תוריד אותו לדרייב"). */
export function asksToSave(text) {
  const t = norm(text);
  return t.split(' ').length <= 12 && /(?:תשמור|תשמרי|לשמור|שמור|שמרי|תוריד|תורידי|להוריד|תעביר|תעבירי)(?=\s|$)/u.test(t) && (/(?:^|\s)(?:אותו|אותה|זה|הזה|הזאת)(?=\s|$)/u.test(t) || (saveSpec(t).dest && t.split(' ').length <= 7)) && !/שוב|מחדש|את כולם/u.test(t);
}
export const specFull = s => !!(s?.dest && s.mode && typeof s.subs === 'boolean');
export function specKey(s) { return Object.keys(SAVE).find(k => SAVE[k].dest === s.dest && SAVE[k].mode === s.mode && SAVE[k].subs === s.subs) || ''; }

/** The answer to "1 = play, 2 = save, 3 = cancel": a key, the number or the words. null = he moved on. */
export function confirmAnswer(text) {
  const t = norm(text), key = (t.match(/^בחרתי באפשרות\s*([123])/u) || [])[1];
  if (key) return { act: { 1: 'play', 2: 'save', 3: 'cancel' }[key], spec: {} };
  const n = t.split(' ').length;
  if (n <= 3 && /^(?:3|שלוש|שלושה|ביטול|לבטל|תבטלי?|לא|לא תודה|לא צריך|עזבי?|עזוב)(?=\s|$)/u.test(t)) return { act: 'cancel', spec: {} };
  if (n <= 12 && /(?:תשמור|תשמרי|לשמור|לשמירה|שמירה|תוריד|תורידי|להוריד|להורדה|הורדה|לדרייב|לימות|^(?:ה?ו?וידי?או))(?=\s|$)/u.test(t) && !SITE_NAME.test(t)) return { act: 'save', spec: saveSpec(t) };
  if (n <= 4 && /^(?:2|שתיים|שתים|שניים)(?=\s|$)/u.test(t)) return { act: 'save', spec: {} };
  if (n <= 6 && /^(?:(?:אז|כן|נו)\s+)*(?:1|אחת|אחד|כן|בטח|אישור|מאשר|לאשר|יאללה|תשמיעי?|תפעילי?|תנגני?|להשמיע|לשמוע)(?=\s|$)/u.test(t) && !/(?:תשמיעי?|לשמוע|להשמיע)\s+(?:לי\s+)?את\s+(?!(?:זה|הזה|ה?סי?רטון|ה?שיר|ה?קטע|ההקלטה)(?:\s+(?:הזה|הזאת|עכשיו))?$)/u.test(t)) return { act: 'play', spec: {} };
  return null;
}
export function confirmText(v, duration = '') {
  return (v.web ? 'זו ההקלטה: ' : 'זה הסרטון: ') + short(v.title) + source(v) + (duration ? ', אורך ' + duration : '') + '. '
    + 'לאישור ולהשמעה הקש 1. לשמירה לימות או לדרייב הקש 2. לביטול ולהמשך השיחה הקש 3.';
}

/** The best of the results for his words: with a site named they come newest first and stay so. */
export function siteReply(found, { play = false, duration = () => '', published = () => '', female = true } = {}) {
  const list = (found.items || []).filter(x => !x.live && /^[A-Za-z0-9_-]{11}$/.test(String(x.videoId || ''))).slice(0, 6).map(siteRef);
  if (!list.length) return null;
  const v = list[0], ref = { ...v, ...(list.length > 1 ? { options: list } : {}) };
  const note = String(found.note || '').trim();
  if (play) return { ref, confirm: v, reply: (note ? note + ' ' : '') + confirmText(v, duration(v.durationSec)) };
  const when = published(v.publishedAt), len = duration(v.durationSec);
  const choices = {}; if (list.length > 1) list.forEach((x, i) => { choices[String(i + 1)] = { type: 'video', video: x }; });
  return { ref, ...(list.length > 1 ? { choices } : {}), reply: (note ? note + ' ' : '') + 'מצאתי את ' + short(v.title) + source(v) + (len ? ', אורך ' + len : '') + (when ? ', פורסם ב' + when : '')
    + '. לשמיעה או לשמירה אמור תשמיע' + (female ? 'י' : '') + ' לי את זה.'
    + (list.length > 1 ? ' ואלה התוצאות לבחירה במקשים: ' + list.map((x, i) => short(x.title).slice(0, 70) + (duration(x.durationSec) ? ', ' + duration(x.durationSec) : '') + ', הקש ' + (i + 1)).join('. ') + '.' : '') };
}
