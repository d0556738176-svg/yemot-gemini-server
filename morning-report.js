// Owner, 10.12: extension 12, key 6 - the daily morning report.
// Every morning at 06:00 (Israel) the server checks the whole system, fixes
// what it can by itself, and keeps a short spoken report:
//   - the servers (main, extension 1, extension 2 with 2, 5, 7, 11),
//   - the replays of the last 24 hours (8 channels): full hours, short or
//     missing hours, holes filled from the channel's stored stream, recorder
//     restarts,
//   - extension 11: new files per topic, failures, the YouTube download ways,
//   - Yemot units, disk space, automatic rollbacks of a bad update,
//   - his extension 12 requests still open and answers not heard yet.
// What the system cannot fix by itself is handed, once a day, to the Claude
// run of extension 12 (a request like a key 8 message), which fixes the root
// cause and answers on key 5.
// This file only composes the report from what the checks collected
// (composeReport is pure, so it is tested without a server).

const n = x => String(x);
// 'ערוץ אחד' / '3 ערוצים' (one / many, with the right word).
const cnt = (x, one, many) => (x === 1 ? one : x + ' ' + many);
const hourOf = id => Number(String(id).slice(9, 11));
const hoursText = ids => 'בשעות ' + ids.slice(0, 4).map(hourOf).join(', ') + (ids.length > 4 ? ' ועוד ' + (ids.length - 4) : '');

export function composeReport(d, now = new Date()) {
  const problems = []; // for the Claude run (what was not fixed by itself)
  const parts = [];
  const fixes = [...(d.fixes || [])];
  const tp = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(now).map(x => [x.type, x.value]));
  const h = Number(tp.hour), m = Number(tp.minute);
  parts.push('דוח המערכת מהשעה ' + h + (m ? ' ו ' + m + ' דקות' : '') + '.');

  // Servers
  const down = [];
  if (d.ext1Ok === false) down.push('שרת שלוחה 1');
  if (!d.ext2) down.push('שרת שלוחה 2, שבו גם שלוחות 5, 7 ו 11');
  if (down.length) { parts.push('תקלה: ' + down.join(' ו') + ' לא עונה.'); problems.push('לא עונה: ' + down.join(', ')); }
  else parts.push('כל השרתים עובדים.');
  for (const rb of d.rollbacks || []) {
    parts.push('עדכון של ' + rb.name + ' לא עלה כראוי, והמערכת חזרה לבד לגרסה התקינה.');
    problems.push('rollback of ' + rb.name + ' at ' + rb.at + ' (commit ' + (rb.commit || '?') + ')');
  }

  // Replays
  const reps = d.ext2?.replays || [];
  if (reps.length) {
    const full = reps.filter(r => !r.short.length && !r.missing.length);
    const filled = reps.reduce((a, r) => a + r.filled, 0), filledMin = Math.round(reps.reduce((a, r) => a + r.filledSec, 0) / 60);
    const restarts = reps.reduce((a, r) => a + r.restarts, 0);
    if (full.length === reps.length) parts.push('שידורים חוזרים: ב 24 השעות האחרונות כל השעות של כל ' + reps.length + ' הערוצים יצאו מלאות.');
    else {
      parts.push('שידורים חוזרים: ' + (full.length ? cnt(full.length, 'ערוץ אחד יצא מלא לגמרי.', 'ערוצים יצאו מלאים לגמרי.') : 'אף ערוץ לא יצא מלא לגמרי.'));
      for (const r of reps.filter(x => x.short.length || x.missing.length)) {
        const bits = [];
        if (r.short.length) bits.push(r.short.length === 1 ? 'שעה אחת קצרה, בשעה ' + hourOf(r.short[0].id) + ', ' + r.short[0].minutes + ' דקות' : r.short.length + ' שעות קצרות, ' + hoursText(r.short.map(x => x.id)));
        if (r.missing.length) bits.push(r.missing.length === 1 ? 'שעה אחת לא עלתה, בשעה ' + hourOf(r.missing[0]) : r.missing.length + ' שעות לא עלו, ' + hoursText(r.missing));
        parts.push('ב' + r.title + ': ' + bits.join(', ו') + '.');
        if (r.missing.length) problems.push('replay channel ' + r.key + ' (' + r.title + '): hours not published ' + r.missing.join(' '));
        // A single hour a few minutes short is mostly the channel's own gap (told at once on key 5);
        // the chat gets it when it repeats or is big.
        if (r.short.length >= 3 || r.short.some(x => x.minutes < 45)) problems.push('replay channel ' + r.key + ' (' + r.title + '): short hours ' + r.short.map(x => x.id + '=' + x.minutes + 'min').join(' '));
      }
    }
    if (filled) fixes.push(cnt(filled, 'חור אחד', 'חורים') + ' בהקלטות השידורים החוזרים הושלמו מהשידור השמור של הערוצים' + (filledMin ? ', בערך ' + cnt(filledMin, 'דקה אחת', 'דקות') : ''));
    if (restarts) fixes.push('הקלטות שנתקעו הופעלו מחדש ' + cnt(restarts, 'פעם אחת', 'פעמים'));
    const notRec = reps.filter(r => /no source|paused/i.test(r.recorder || ''));
    if (notRec.length) { parts.push('שים לב: ההקלטה של ' + notRec.map(r => r.title).join(', ') + ' לא פועלת עכשיו.'); problems.push('recorder not recording: ' + notRec.map(r => r.key + '=' + r.recorder).join(' ')); }
    const errs = reps.reduce((a, r) => a + r.publishErrors, 0);
    if (errs && !reps.some(r => r.missing.length)) fixes.push('העלאה של שעה לימות נכשלה ' + cnt(errs, 'פעם אחת', 'פעמים') + ', ונוסתה שוב בהצלחה');
  }

  // Extension 11
  const news = d.ext2?.news;
  if (news && !news.error) {
    const t = news.topics || [];
    const got = t.filter(x => x.newToday > 0).map(x => 'ב' + x.title + ' ' + cnt(x.newToday, 'קובץ אחד', 'קבצים'));
    parts.push('שלוחה 11: ב 24 השעות האחרונות נכנסו ' + (got.length ? got.join(', ') + '.' : 'אפס קבצים חדשים.'));
    const main = t.find(x => x.topic === '1');
    if (main && (main.minutesSinceNewest == null || main.minutesSinceNewest > 6 * 60)) {
      parts.push('שים לב: בחדשות המרכזיות לא נכנס קובץ חדש כבר ' + (main.minutesSinceNewest == null ? 'הרבה זמן' : Math.round(main.minutesSinceNewest / 60) + ' שעות') + '.');
      problems.push('extension 11 main news: newest file ' + main.minutesSinceNewest + ' minutes old, queue ' + news.queued);
    }
    if (news.failed || news.gaveUp) fixes.push('הורדות בשלוחה 11 שנכשלו נוסו שוב' + (news.gaveUp ? ', ו' + cnt(news.gaveUp, 'סרטון אחד שלא היה זמין דולג', 'סרטונים שלא היו זמינים דולגו') : ''));
    const ways = d.ext2?.youtubeRoute?.ways;
    if (Array.isArray(ways) && !ways.length) { parts.push('יוטיוב חוסם כרגע את כל דרכי ההורדה, וההורדות ממתינות עד שהחסימה תעבור.'); problems.push('youtube: every download way is resting (blocked)'); }
  } else if (d.ext2?.busy) parts.push('שרת שלוחה 2 עובד, אך היה עמוס מכדי למסור את פירוט הלילה.');
  else if (d.ext2) problems.push('extension 11 status unreadable: ' + (news?.error || 'none'));

  // Units, disk
  if (typeof d.units === 'number') {
    if (d.units < 30) { parts.push('שים לב: נשארו במערכת רק ' + Math.floor(d.units) + ' יחידות. כדאי לטעון יחידות בימות המשיח.'); }
    else parts.push('נשארו במערכת ' + Math.floor(d.units) + ' יחידות.');
  }
  const disk = d.disk || d.ext2?.disk;
  if (disk?.totalGB) {
    const pct = Math.round(100 * disk.freeGB / disk.totalGB);
    if (pct < 15) { parts.push('שים לב: בשרת נשאר רק ' + pct + ' אחוז מקום פנוי.'); problems.push('disk: only ' + disk.freeGB + ' GB free of ' + disk.totalGB); }
  }

  if (fixes.length) parts.push('מה המערכת תיקנה לבד: ' + fixes.join('. ') + '.');

  // His requests
  if (d.owner12?.unheard) parts.push(d.owner12.unheard === 1 ? 'יש תשובה אחת שלא שמעת. היא מחכה במקש 5.' : 'יש ' + d.owner12.unheard + ' תשובות שלא שמעת. הן מחכות במקש 5.');
  if (d.owner12?.open) parts.push(d.owner12.open === 1 ? 'יש בקשה אחת שלך שעוד בטיפול.' : 'יש ' + d.owner12.open + ' בקשות שלך שעוד בטיפול.');

  // 12.12: Claude's quota ran out and the backup chain answered (or could not).
  if (d.backup?.used) parts.push('ביממה האחרונה המכסה של קלוד נגמרה, והמנוע החלופי ' + (d.backup.engines || []).map(e => e === 'gemini' ? 'ג׳מיני' : e === 'deepseek' ? 'דיפסיק' : e === 'groq' ? 'גרוק' : 'של אופן ראוטר').join(' ו') + ' ענה על ' + (d.backup.used === 1 ? 'בקשה אחת' : d.backup.used + ' בקשות') + '.');
  if (d.backup?.failed) { parts.push('שים לב: ' + (d.backup.failed === 1 ? 'פעם אחת' : d.backup.failed + ' פעמים') + ' ביממה האחרונה אף מנוע לא יכול היה לענות, והבקשות ממתינות לניסיון הבא.'); problems.push('owner12 backup chain: no engine could answer ' + d.backup.failed + ' times in 24h'); }
  if (problems.length) parts.push(d.escalated ? 'מה שלא תוקן לבד הועבר לטיפול מלא של הצאט, והתשובה תגיע למקש 5.' : 'מה שלא תוקן לבד יועבר לטיפול הצאט.');
  else parts.push('לא נמצאו תקלות שדורשות טיפול.');
  return { text: parts.filter(Boolean).join(' '), problems, fixes };
}

// The Israel date (YYYY-MM-DD) and hour, for "once a day at 06:00".
export function israelDay(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now).map(x => [x.type, x.value]));
  return { day: p.year + '-' + p.month + '-' + p.day, hour: Number(p.hour) };
}
export const dueToday = (last, now = new Date(), atHour = 6) => { const { day, hour } = israelDay(now); return hour >= atHour && (!last || israelDay(new Date(last)).day !== day); };
