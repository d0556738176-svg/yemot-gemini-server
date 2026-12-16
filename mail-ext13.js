// Extension 13 (owner, 9.12): his Gmail by phone. Only his own number.
// Menu:  1 new (unread)   2 all, newest first   3 spam   4 a new mail
//        5 mails he sent   6 his contacts   7 Gmail folders/labels
//        8 his Google Drive (recent, folders, search; files heard/read)
//        9 search in all the mails (speech or typing)   * main
// Inside a mail (read 9 lines at a time, going on by itself):
//   1 nine lines on        3 nine lines back      4 the older mail  6 the newer
//   9 the attachments (heard / read / described)  8 the links in it (Drive,
//   Gmail, any site)       7 answer by speech     2 delete (after 1)
//   5 more: 1 translate (Hebrew <-> English), 2 forward, 3 spam / not spam,
//           4 mark as unread, 5 from the start, 6 all the keys
//   0 back to the mail menu.  Sending always waits for 1.
// 15.12 (owner): 0 in the main menu = inbox / outbox; the opening says how many
// mails came since his last visit (old unread ones he passed are not counted);
// 5 then 7 = the mail's details (sent when, from which address, to whom),
// 5 then 8 = save the sender in his contacts. Lists say 6 items a page
// (7 = the page before, 9 = more), so 7 and 8 are never both an item and a key.
// Documents (PDF and others): read page after page to the end; 6 next page,
// 4 page before, 2 from the start, 1 / 3 nine lines on / back.
import * as G from './gmail-client.js';
import { readAttachment, kindOf, KIND_WORD, mediaSource, mediaPart, PART } from './mail-attachments.js';
import { stat, rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

// Sound files made ready for the phone stay ready for a while (last 3), so
// opening the same file again plays at once.
const media = new Map();
// 16.12 (owner: a PDF as fast as possible): a document's reading is kept for
// 30 minutes (opening it again is at once), and the PDF / document of a mail
// is read in the background as soon as the mail is heard, before he asks.
const docs = new Map();
export function readOnce(key, make) {
  const hit = docs.get(key);
  if (hit && Date.now() - hit.at < 30 * 60e3) return hit.p;
  const p = make();
  docs.set(key, { at: Date.now(), p });
  p.catch(() => docs.delete(key));
  while (docs.size > 8) docs.delete(docs.keys().next().value);
  return p;
}
function rememberMedia(key, M) {
  if (!key) return;
  media.set(key, M);
  while (media.size > 3) { const [k, old] = media.entries().next().value; media.delete(k); void old.src.cleanup().catch(() => {}); }
}

const log = (...a) => console.info('[MAIL13]', ...a);
const LINES = 9;
const PAGE = 6; // items said per list page (15.12)
const isSent = k => k === 'sent' || !!(k && typeof k === 'object' && k.sent);
// Text as phone "lines": the mail's own lines, long ones cut at a sentence (about 160 letters).
export function toLines(text) {
  const out = [];
  for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
    let l = raw.replace(/\s+/g, ' ').trim();
    if (!l) continue;
    while (l.length > 180) {
      let cut = Math.max(l.lastIndexOf('. ', 160), l.lastIndexOf('? ', 160), l.lastIndexOf('! ', 160), l.lastIndexOf(', ', 160));
      if (cut < 60) cut = l.lastIndexOf(' ', 160);
      if (cut < 20) cut = 160;
      out.push(l.slice(0, cut + 1).trim()); l = l.slice(cut + 1).trim();
    }
    if (l) out.push(l);
  }
  return out;
}
export function pages(text) { const l = toLines(text), out = []; for (let i = 0; i < l.length; i += LINES) out.push(l.slice(i, i + LINES).join('\n')); return out; }
// 15.12: a document with page marks ("עמוד 3." on its own line, PDF): every
// page starts a new screen, and the screens where pages start are known.
export const PAGE_MARK = /^עמוד \d+\.$/;
export function pagedScreens(text) {
  const l = toLines(text), screens = [], starts = [];
  let cur = [];
  const flush = () => { if (cur.length) { screens.push(cur.join('\n')); cur = []; } };
  for (const line of l) {
    if (PAGE_MARK.test(line)) { flush(); starts.push(screens.length); }
    cur.push(line);
    if (cur.length >= LINES) flush();
  }
  flush();
  return { screens, starts };
}
export function spokenWhen(ms, now = Date.now()) {
  const tz = 'Asia/Jerusalem';
  const day = d => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
  const [h, mi] = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(ms).split(':').map(Number);
  const hm = h + (mi ? ' ו ' + mi + (mi === 1 ? ' דקה' : ' דקות') : ' בדיוק');
  if (day(ms) === day(now)) return 'היום בשעה ' + hm;
  if (day(ms) === day(now - 864e5)) return 'אתמול בשעה ' + hm;
  return 'ב' + new Intl.DateTimeFormat('he-IL', { timeZone: tz, day: 'numeric', month: 'long', ...(new Date(ms).getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) }).format(ms) + ' בשעה ' + hm;
}
// Mail text for the phone: links and addresses said shortly.
export function forSpeech(t) {
  return String(t || '')
    .replace(/https?:\/\/\S+/gi, ' קישור ')
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, m => ' ' + m.replace('@', ' שטרודל ').replace(/\./g, ' נקודה ') + ' ')
    .replace(/(?:\s*קישור\s*){2,}/g, ' קישורים ');
}
// 9.12 ("error in reading"): Yemot's own response format breaks on '=' and
// other marks inside the text (a mail full of them made Yemot say "error").
// Only letters, digits, spaces and a few pauses go to the phone.
export function phoneSafe(t) {
  return String(t || '').normalize('NFC').replace(/[^\p{L}\p{N}\s,?!¶־׳״]/gu, ' ').replace(/[׳״]/g, ' ').replace(/\s+/g, ' ').trim();
}
// 15.12: what he has already been told about (the newest mail he heard), and
// the senders he saved from the phone (also kept here, so they are his
// contacts in extension 13 at once even before Google has them).
const STATE = process.env.MAIL13_STATE_FILE || '/var/lib/yemot-data/mail13-state.json';
async function loadState() { try { return JSON.parse(await readFile(STATE, 'utf8')); } catch { return {}; } }
async function saveState(st) { try { await mkdir(path.dirname(STATE), { recursive: true }); await writeFile(STATE + '.tmp', JSON.stringify(st)); await (await import('node:fs/promises')).rename(STATE + '.tmp', STATE); } catch {} }
export async function noteHeard(dateMs) {
  const st = await loadState();
  if (!(Number(dateMs) > (Number(st.mark) || 0))) return;
  st.mark = Number(dateMs); await saveState(st);
}
export async function savedContacts() { return ((await loadState()).contacts || []).filter(c => c && c.emails?.length); }
export async function saveContact(name, address) {
  const st = await loadState();
  const a = String(address || '').toLowerCase().trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a)) throw new Error('no address');
  st.contacts = (st.contacts || []).filter(c => !c.emails.includes(a));
  st.contacts.push({ name: String(name || a).trim().slice(0, 80), emails: [a], phones: [], at: Date.now() });
  await saveState(st);
}
// His Google contacts with the ones saved from the phone (no doubles).
export async function allContacts(gContacts) {
  const mine = await savedContacts();
  let list = [];
  try { list = await gContacts(); } catch (e) { if (!mine.length) throw e; }
  const have = new Set(list.flatMap(c => c.emails.map(e => e.toLowerCase())));
  return [...list, ...mine.filter(c => !c.emails.some(e => have.has(e)))].sort((a, b) => a.name.localeCompare(b.name, 'he'));
}
const spell = a => String(a || '').split('').map(c => c === '@' ? ' שטרודל ' : c === '.' ? ' נקודה ' : c === '_' ? ' קו תחתון ' : c === '-' ? ' מקף ' : ' ' + c + ' ').join('').replace(/\s+/g, ' ');

export function createMailHandler(d) {
  return async function mailHandler(call) {
    let n = 0, helpSaid = false;
    const items = t => d.speechItems(phoneSafe(d.sanitize(forSpeech(t))));
    const tap = async (text, digits, o = {}) => String(await call.read(Array.isArray(text) ? text : items(text), 'tap', {
      max_digits: o.max ?? 1, min_digits: 1, sec_wait: o.wait ?? 7, typing_playback_mode: o.mode || 'No', allow_empty: true, empty_val: 'None',
      ...(digits ? { digits_allowed: digits } : {}), val_name: 'm' + (++n), timeout: o.timeout || 30 * 60 * 1000 }) || 'None').trim();
    const say = (t, wait = 1) => tap(t, ['0'], { wait });
    // A long step (reading a PDF, opening a page) keeps the call alive.
    const waitFor = async (p, text = 'רגע, אני מכין את זה.') => {
      let done = false, value, error;
      p.then(v => { done = true; value = v; }, e => { done = true; error = e; });
      for (let i = 0; i < 60 && !done; i++) {
        await new Promise(ok => setTimeout(ok, 2500));
        if (done) break;
        await tap(i ? 'עוד רגע.' : text, ['0'], { wait: 4 });
      }
      while (!done) await new Promise(ok => setTimeout(ok, 1000));
      if (error) throw error;
      return value;
    };
    const record = async text => {
      const p = await call.read(items(text), 'record', { min_length: 1, max_length: 180, no_confirm_menu: true, val_name: 'r' + (++n), timeout: 30 * 60 * 1000 });
      if (!p || p === 'None') return '';
      const { data } = await d.downloadRecording(p);
      return String(await d.transcribe(data) || '').trim();
    };
    const typeHebrew = async text => (await tap(text, null, { max: '', wait: 60, mode: 'HebrewKeyboard' })).replace(/^None$/, '');
    const typeEmail = async text => (await tap(text, null, { max: '', wait: 60, mode: 'EmailKeyboard' })).replace(/^None$/, '').trim().toLowerCase();

    // Reads text 9 lines at a time; 1 / 3 move 9 lines; with no key it goes
    // on. Returns the key that ends the reading (or 'end' after the last part).
    async function reader(text, { head = '', endText = '', keys = [], firstPage = 0, pos = {}, jump = false } = {}) {
      // 15.12: a document with page marks moves page by page on 6 / 4 (and 2 =
      // from the start); other texts five screens on 6 / 4.
      const ps = jump ? pagedScreens(text) : null;
      const pg = ps && ps.starts.length > 1 ? ps.screens : pages(text);
      const starts = ps && ps.starts.length > 1 ? ps.starts : null;
      if (!pg.length) pg.push('אין כאן טקסט.');
      let i = Math.min(firstPage, pg.length - 1), first = true;
      for (;;) {
        const last = i >= pg.length - 1;
        pos.i = i;
        const k = await tap((first ? head : '') + pg[i] + (last ? ' ' + endText : ''), ['1', '3', ...(jump ? ['2', '4', '6'] : []), ...keys], { wait: last ? 8 : 1 });
        first = false;
        if (jump && k === '2') { i = 0; continue; }
        if (jump && k === '6' && starts) { const n = starts.find(x => x > i); if (n === undefined) await say('זה העמוד האחרון.'); else i = n; continue; }
        if (jump && k === '4' && starts) { const cur = [...starts].reverse().find(x => x <= i) ?? 0; const prev = [...starts].reverse().find(x => x < cur); i = i > cur ? cur : prev ?? 0; continue; }
        if (jump && k === '6') { if (last) await say('זה סוף הטקסט.'); i = Math.min(pg.length - 1, i + 5); continue; }
        if (jump && k === '4') { i = Math.max(0, i - 5); continue; }
        if (k === '1') { if (!last) i++; else await say('זה סוף הטקסט.'); continue; }
        if (k === '3') { i = Math.max(0, i - 1); continue; }
        if (k === 'None') { if (!last) { i++; continue; } return 'end'; }
        return k;
      }
    }

    // The newest mail he already heard (first time: the last two days).
    const freshSince = async () => Number((await loadState()).mark) || Date.now() - 2 * 864e5;
    try {
      if (d.getCallerNumber(call) !== d.ownerPhone) {
        call.id_list_message(items('שלוחה זו פתוחה רק לבעל המערכת.'), { prependToNextAction: true });
        return call.go_to_folder('/');
      }
      if (!(await G.isConnected())) {
        call.id_list_message(items('תיבת המייל עוד לא חוברה.'), { prependToNextAction: true });
        return call.go_to_folder('/');
      }
      let first = true;
      for (;;) {
        let said = '';
        if (first) {
          // 15.12 (owner): only mails that came after the newest one he already
          // heard (unread old ones he passed by are not counted again).
          const u = await G.countUnread(await freshSince()).catch(() => null);
          said = u ? (u.n === 0 ? 'אין מיילים חדשים. ' : u.n === 1 ? 'הגיע לך מייל חדש אחד. ' : 'הגיעו לך ' + (u.more ? 'יותר מ ' : '') + u.n + ' מיילים חדשים. ') : '';
          first = false;
        }
        const c = await tap(said + 'לשמיעת המיילים החדשים הקש 1. לכל המיילים מהחדש לישן הקש 2. לתיקיית הספאם הקש 3. לשליחת מייל חדש הקש 4. למיילים ששלחת הקש 5. לאנשי הקשר שלך הקש 6. לתיקיות ולתוויות של גימייל הקש 7. לגוגל דרייב שלך הקש 8. לחיפוש במיילים הקש 9. לדואר נכנס ולדואר יוצא הקש 0. לתפריט הראשי הקש כוכבית.',
          ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '*'], { wait: 8 });
        if (c === '*') return call.go_to_folder('/');
        if (c === 'None') continue;
        if (c === '0') {
          const b = await tap('לדואר הנכנס הקש 1. לדואר היוצא, המיילים ששלחת, הקש 2. לחזרה הקש 0.', ['0', '1', '2'], { wait: 8 });
          if (b !== '1' && b !== '2') continue;
          const r = await browse(b === '1' ? { name: 'הדואר הנכנס', q: 'in:inbox' } : 'sent');
          if (r === 'main') return call.go_to_folder('/');
          continue;
        }
        if (c === '1') {
          const since = await freshSince();
          const fresh = { name: 'המיילים החדשים', q: G.unreadQuery() + ' after:' + Math.floor(since / 1000), fresh: true };
          const r = await browse(fresh, true);
          if (r === 'main') return call.go_to_folder('/');
          continue;
        }
        if (c === '4') { await compose(); continue; }
        if (c === '6') { await contactsMenu(); continue; }
        if (c === '8') { if ((await driveMenu()) === 'main') return call.go_to_folder('/'); continue; }
        if (c === '9') { const f = await searchAsk(); if (!f) continue; const r = await browse(f); if (r === 'main') return call.go_to_folder('/'); continue; }
        if (c === '7') { const f = await foldersMenu(); if (!f) continue; const r = await browse(f); if (r === 'main') return call.go_to_folder('/'); continue; }
        const r = await browse({ 1: 'unread', 2: 'all', 3: 'spam', 5: 'sent' }[c]);
        if (r === 'main') return call.go_to_folder('/');
      }
    } catch (e) {
      if (d.isHangup(e) || e instanceof d.ExitError) throw e;
      console.warn('[MAIL13] failed', { message: String(e?.message || e).slice(0, 200) });
      call.id_list_message(items('יש תקלה זמנית בקריאת המיילים. נסה שוב בעוד כמה דקות.'), { prependToNextAction: true });
      return call.go_to_folder('/');
    }

    function keysText(m, kind) {
      return 'לתשע שורות קדימה הקש 1, אחורה הקש 3. למייל הישן יותר הקש 4, לחדש יותר הקש 6. '
        + (m.attachments.length ? 'לקבצים המצורפים הקש 9. ' : '') + (m.links.length ? 'לקישורים שבמייל הקש 8. ' : '')
        + (isSent(kind) ? '' : 'לתשובה בדיבור הקש 7. ') + 'למחיקה הקש 2. לתרגום, להעברה ולעוד אפשרויות הקש 5. לחזרה לתפריט המיילים הקש 0.';
    }

    // 15.12: the mail's details, said in full.
    function mailDetails(m, kind) {
      const when = new Date(m.date);
      const day = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(when);
      const tos = String(m.to || '').split(',').map(x => G.senderName(x.trim())).filter(x => x.address);
      return 'פרטי המייל. ' + (isSent(kind) ? 'נשלח על ידך' : 'מאת ' + m.from.name + ', מהכתובת ' + spell(m.from.address)) + '. '
        + (tos.length ? 'אל ' + tos.slice(0, 5).map(t => t.name === t.address.split('@')[0] ? spell(t.address) : t.name).join(', ') + (tos.length > 5 ? ' ועוד ' + (tos.length - 5) : '') + '. ' : '')
        + (m.replyTo && G.senderName(m.replyTo).address.toLowerCase() !== m.from.address.toLowerCase() ? 'תשובות נשלחות אל ' + spell(G.senderName(m.replyTo).address) + '. ' : '')
        + 'נשלח ' + day + ', ' + spokenWhen(m.date).replace(/^ב[^ ]* .* בשעה/, 'בשעה') + '. הנושא: ' + (m.subject || 'בלי נושא') + '. '
        + (m.attachments.length ? 'קבצים מצורפים: ' + m.attachments.map(a => spokenName(a.name)).join(', ') + '. ' : 'אין קבצים מצורפים. ')
        + (m.links.length ? 'יש בו ' + m.links.length + ' קישורים. ' : '') + (m.spam ? 'המייל נמצא בספאם. ' : '');
    }
    async function saveSender(from) {
      const list = await allContacts(G.contacts).catch(() => []);
      const a = String(from.address || '').toLowerCase();
      const had = list.find(c => c.emails.some(e => e.toLowerCase() === a));
      if (had) { await say(had.name + ' כבר שמור באנשי הקשר שלך.', 2); return; }
      const y = await tap('לשמור את ' + from.name + ', הכתובת ' + spell(a) + ', באנשי הקשר? לשמירה הקש 1. לביטול הקש 2.', ['1', '2'], { wait: 10 });
      if (y !== '1') return;
      try {
        await saveContact(from.name, a);
        const google = await d.saveGoogleContact?.(from.name, a).then(() => true, () => false);
        log('contact saved', { google: !!google });
        await say(from.name + ' נשמר באנשי הקשר שלך' + (google ? ', גם בגוגל.' : '.'), 2);
      } catch (e) { log('contact failed', { message: String(e?.message || e).slice(0, 120) }); await say('השמירה לא הצליחה.', 2); }
    }
    async function browse(kind, freshFirst = false) {
      let { ids, next } = await G.listIds(kind);
      if (!ids.length && freshFirst) {
        // Nothing new since his last visit: the unread mails he has not opened yet.
        const r = await G.listIds('unread');
        if (r.ids.length) { await say('אין מיילים חדשים מאז הפעם הקודמת. אלה המיילים שעוד לא נקראו.'); kind = 'unread'; ids = r.ids; next = r.next; }
        else { await say('אין מיילים חדשים.', 2); return; }
      }
      if (!ids.length) { await say(typeof kind === 'object' ? 'אין מיילים ב' + kind.name + '.' : { unread: 'אין מיילים חדשים.', spam: 'תיקיית הספאם ריקה.', sent: 'אין מיילים ששלחת.', all: 'אין מיילים.' }[kind], 2); return; }
      let i = 0;
      for (;;) {
        const m = await G.getMessage(ids[i]);
        if (m.unread && !isSent(kind)) void G.markRead(m.id).catch(() => {});
        if (!isSent(kind)) await noteHeard(m.date).catch(() => {});
        for (const a of m.attachments.slice(0, 3)) {
          if (!['pdf', 'office', 'text'].includes(kindOf(a.name, a.mime)) || a.size > 30e6) continue;
          const key = 'att:' + m.id + ':' + a.index;
          void readOnce(key, async () => readAttachment(await G.attachmentBytes(m.id, a), a.name, a.mime, readOpts())).catch(() => {});
        }
        const head = 'מייל ' + (i + 1) + '. ' + (m.spam ? 'בספאם. ' : '') + (isSent(kind) ? 'אל ' + G.senderName(m.to).name : 'מאת ' + m.from.name) + '. ' + spokenWhen(m.date) + '. הנושא: ' + (m.subject || 'בלי נושא') + '. '
          + (m.attachments.length ? (m.attachments.length === 1 ? 'יש בו קובץ מצורף אחד. ' : 'יש בו ' + m.attachments.length + ' קבצים מצורפים. ') : '')
          + (m.links.length ? (m.links.length === 1 ? 'יש בו קישור אחד. ' : 'יש בו ' + m.links.length + ' קישורים. ') : '');
        let page = 0, withHead = true, move = null;
        while (!move) {
          const endText = 'סוף המייל. ' + (helpSaid ? 'לכל המקשים הקש 5 ואז 6.' : keysText(m, kind));
          helpSaid = true;
          const k = await reader(m.text || m.snippet, { head: withHead ? head : '', endText, keys: ['0', '2', '4', '5', '6', '7', '8', '9', '*'], firstPage: page });
          withHead = false; page = 0;
          if (k === '*') return 'main';
          if (k === '0') return;
          if (k === '9') { await attachments(m); continue; }
          if (k === '8') { if ((await linksMenu(m.links)) === 'main') return 'main'; continue; }
          if (k === '7' && !isSent(kind)) { await reply(m); continue; }
          if (k === '2') {
            const y = await tap('למחיקת המייל הזה הקש 1. לביטול הקש 2.', ['1', '2'], { wait: 8 });
            if (y === '1') { await G.trash(m.id); ids.splice(i, 1); await say('המייל נמחק ועבר לאשפה.'); move = 'removed'; }
            continue;
          }
          if (k === '5') {
            const x = await tap('לתרגום המייל הקש 1. להעברת המייל לאדם אחר הקש 2. ' + (isSent(kind) ? '' : m.spam ? 'להוצאה מהספאם הקש 3. ' : 'להעברה לספאם הקש 3. ') + 'לסימון כלא נקרא הקש 4. לשמיעה מההתחלה הקש 5. לשמיעת כל המקשים הקש 6. לפרטי המייל, מתי נשלח וממי, הקש 7. ' + (isSent(kind) ? '' : 'לשמירת השולח באנשי הקשר הקש 8. ') + 'לחזרה למייל הקש 0.', ['0', '1', '2', '3', '4', '5', '6', '7', '8'], { wait: 8 });
            if (x === '7') { await say(mailDetails(m, kind), 2); continue; }
            if (x === '8' && !isSent(kind)) { await saveSender(m.from); continue; }
            if (x === '1') await translate(m);
            else if (x === '2') await forwardMail(m);
            else if (x === '3' && !isSent(kind)) { await G.setSpam(m.id, !m.spam); ids.splice(i, 1); await say(m.spam ? 'המייל הוצא מהספאם.' : 'המייל הועבר לספאם.'); move = 'removed'; }
            else if (x === '4') { await G.markUnread(m.id); await say('המייל סומן כלא נקרא.'); }
            else if (x === '5') withHead = true;
            else if (x === '6') { await say(keysText(m, kind) + ' בתפריט של מקש 5: פרטי המייל 7, שמירת השולח באנשי הקשר 8.', 3); }
            continue;
          }
          if (k === '6') { if (i > 0) { i--; move = 'moved'; } else await say('זה המייל החדש ביותר.'); continue; }
          // 4, or the mail ended with no key: the older one
          if (k === '4' || k === 'end') {
            if (i + 1 >= ids.length && next) { const r = await G.listIds(kind, next); ids = ids.concat(r.ids); next = r.next; }
            if (i + 1 < ids.length) { i++; move = 'moved'; continue; }
            const e = await tap('זה המייל הישן ביותר. לחזרה לתפריט המיילים הקש 0, לשמיעה חוזרת הקש 1.', ['0', '1'], { wait: 10 });
            if (e === '1') { withHead = true; continue; }
            return;
          }
        }
        if (move === 'removed') { if (!ids.length) return; if (i >= ids.length) i = ids.length - 1; }
      }
    }

    // ---- attachments and links ----
    // 15.12 (owner: in the links he pressed 7 for the 7th link and got the
    // list again - 7 was also "the page before"): 6 items a page, keys 1-6;
    // 7 the page before, 9 more, 0 back. The first item of the next page is 1.
    async function pick(list, sayItem, { title = '', back = 'למייל' } = {}) {
      let i = 0;
      for (;;) {
        const part = list.slice(i, i + PAGE);
        const k = await tap((i === 0 && title ? title + '. ' : '') + part.map((x, j) => (j + 1) + ', ' + sayItem(x) + '.').join(' ')
          + (i + PAGE < list.length ? ' לעוד הקש 9.' : '') + (i ? ' לקודמים הקש 7.' : '') + ' לחזרה ' + back + ' הקש 0.',
          ['0', '7', '9', ...part.map((_, j) => String(j + 1))], { wait: 8 });
        if (k === '0') return null;
        if (k === 'None') { if (i + PAGE < list.length) { i += PAGE; continue; } return null; }
        if (k === '9') { if (i + PAGE < list.length) i += PAGE; else await say('זה סוף הרשימה.'); continue; }
        if (k === '7') { if (i) i = Math.max(0, i - PAGE); else await say('זה תחילת הרשימה.'); continue; }
        const x = part[Number(k) - 1]; if (x) return x;
      }
    }
    async function attachments(m) {
      if (!m.attachments.length) { await say('אין במייל קבצים מצורפים.'); return; }
      for (;;) {
        const a = m.attachments.length === 1 ? m.attachments[0]
          : await pick(m.attachments, x => KIND_WORD[kindOf(x.name, x.mime)] + ' ' + spokenName(x.name), { title: 'יש ' + m.attachments.length + ' קבצים מצורפים' });
        if (!a) return;
        const r = await openBytes(() => G.attachmentBytes(m.id, a), { ...a, key: 'att:' + m.id + ':' + a.index });
        if (r !== 'other' || m.attachments.length === 1) return;
      }
    }
    function theWord(k) { return { audio: 'קובץ השמע', video: 'הסרטון', image: 'התמונה', pdf: 'המסמך', office: 'המסמך', html: 'הדף', text: 'קובץ הטקסט' }[k] || 'הקובץ'; }
    function spokenName(n) { return String(n || '').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_.]+/g, ' ').trim() || 'ללא שם'; }
    function linkWord(l) {
      if (l.kind === 'drive') return (l.meta ? (/google-apps\.(document|spreadsheet|presentation)/.test(l.meta.mime) ? 'מסמך בדרייב' : /folder/.test(l.meta.mime) ? 'תיקייה בדרייב' : KIND_WORD[kindOf(l.meta.name, l.meta.mime)] + ' בדרייב') : 'קובץ בגוגל דרייב')
        + (l.meta ? ', ' + spokenName(l.meta.name) : '');
      if (l.kind === 'gmail') return 'מייל בגימייל';
      return (l.image ? 'תמונה עם קישור' : 'קישור') + (l.host ? ' לאתר ' + l.host.replace(/\./g, ' נקודה ') : '');
    }
    // Links of a mail or of a document. Drive files get their names first.
    async function linksMenu(links, back = 'למייל') {
      if (!links.length) { await say('אין כאן קישורים.'); return; }
      const ids = links.filter(l => l.driveId).map(l => l.driveId);
      if (ids.length) { const meta = await Promise.race([G.driveMeta(ids), new Promise(ok => setTimeout(() => ok({}), 6000))]); for (const l of links) if (l.driveId) l.meta = meta[l.driveId] || l.meta || null; }
      for (;;) {
        const L = links.length === 1 ? links[0]
          : await pick(links, l => linkWord(l) + (l.label && !(l.meta && l.label === l.meta.name) ? ', ' + l.label : ''), { title: 'יש ' + links.length + ' קישורים', back });
        if (!L) return;
        const r = await openLink(L);
        if (r === 'main') return 'main';
        if (r !== 'other' || links.length === 1) return;
      }
    }
    async function openLink(L) {
      // A click-counting address: where it really leads (a Drive file is opened with his own access).
      if (L.kind === 'web') {
        const to = await waitFor(G.resolveLink(L.url), 'רגע, אני פותח את הקישור.').catch(() => L.url);
        const id = G.driveIdOf(to);
        if (id) L = { ...L, kind: 'drive', driveId: id };
        else if (to !== L.url) L = { ...L, url: to };
      }
      // 15.12 (owner): a JumboMail share link - its files listed by name and
      // kind, each one heard (sound, the sound of a video) or read.
      if (L.kind === 'web' && /(^|\.)jumbomail\.me$/i.test(hostOfUrl(L.url)) && d.jumboFiles) return jumboMenu(L.url);
      if (L.kind === 'drive') {
        if (/folder/.test(L.meta?.mime || '') || /drive\/(u\/\d+\/)?folders\//.test(L.url)) { const r = await driveFolder(L.driveId, 'התיקייה ' + spokenName(L.meta?.name || '')); return r === 'main' ? 'main' : 'other'; }
        const a = { name: L.meta?.name || 'קובץ מגוגל דרייב', mime: L.meta?.mime || '', driveId: L.driveId, key: 'drive:' + L.driveId, back: 'לקישורים' };
        if (/google-apps/.test(a.mime)) a.mime = 'application/pdf';
        return openBytes(() => G.attachmentBytes(null, a), a);
      }
      if (L.kind === 'gmail') {
        try { const id = await waitFor(G.threadMessage(L.threadId), 'רגע, אני פותח את המייל.'); const x = await G.getMessage(id);
          const k = await reader(x.text, { head: 'מאת ' + x.from.name + '. הנושא: ' + x.subject + '. ', endText: 'סוף המייל המקושר. לקישור אחר הקש 9, לחזרה הקש 0.', keys: ['0', '9'] }); return k === '9' ? 'other' : 'back'; }
        catch { await say('לא הצלחתי לפתוח את המייל המקושר.', 2); return 'back'; }
      }
      return openWeb(L);
    }
    // 16.12 (owner): a JumboMail share - its folders and every file in them,
    // each one heard (songs, the sound of videos), read (documents) or
    // described (pictures). While a file plays: 9 next file, 7 the one before
    // (and 5 pause, 4 / 6 thirty seconds, 1 from the start, 3 the list, 0 back);
    // a file that ends goes on to the next by itself. After a document or a
    // picture: 6 next, 4 before, 5 again, 1 the list, 2 the folders, 0 back.
    async function jumboMenu(url) {
      let j;
      try { j = await waitFor(d.jumboFiles(url), 'רגע, אני פותח את הקבצים בג׳מבו מייל.'); }
      catch (e) { log('jumbo failed', { message: String(e?.message || e).slice(0, 160) }); await say('לא הצלחתי לקרוא את רשימת הקבצים בג׳מבו מייל. ייתכן שהקישור כבר פג.', 2); return 'back'; }
      const all = (j.files || []).filter(f => f && f.id != null);
      if (!all.length) { await say('לא מצאתי קבצים בקישור של ג׳מבו מייל.', 2); return 'back'; }
      const folders = (j.folders || []).filter(f => f.count > 0 && all.some(x => x.folderId === f.id));
      const mb = b => b > 1048576 ? Math.round(b / 1048576) + ' מגה' : b > 1024 ? Math.round(b / 1024) + ' קילו' : '';
      const len = s => s >= 60 ? Math.floor(s / 60) + ' דקות' + (s % 60 >= 30 ? ' וחצי' : '') : s ? Math.round(s) + ' שניות' : '';
      const nf = n => n === 1 ? 'קובץ אחד' : n + ' קבצים';
      const sayFile = x => KIND_WORD[kindOf(x.name, x.mime)] + ' ' + spokenName(x.name) + (x.seconds ? ', ' + len(x.seconds) : x.size ? ', ' + mb(x.size) : '');
      const intro = 'ג׳מבו מייל' + (j.title ? ', ' + j.title : '') + (j.sender && j.sender !== j.title ? ', מאת ' + j.sender : '') + '. יש ' + nf(all.length)
        + (folders.length > 1 ? ' ב ' + folders.length + ' תיקיות' : '') + '. ';
      // Files fetched ahead (the next one while this one plays), at most two kept.
      const pre = new Map();
      const bytesOf = f => {
        if (!pre.has(f.id)) { pre.set(f.id, d.jumboFile(j.page || url, f).catch(e => { pre.delete(f.id); throw e; })); while (pre.size > 2) pre.delete(pre.keys().next().value); }
        return pre.get(f.id);
      };
      let list = all, fname = '', first = true;
      const chooseFolder = async () => {
        if (folders.length < 2) return all;
        const f = await pick([{ all: true, count: all.length }, ...folders], x => (x.all ? 'כל הקבצים' : 'התיקייה ' + spokenName(x.name)) + ', ' + nf(x.count),
          { title: (first ? intro : '') + 'לבחירת תיקייה', back: 'לקישורים' });
        first = false;
        if (!f) return null;
        fname = f.all ? '' : f.name;
        return f.all ? all : all.filter(x => x.folderId === f.id);
      };
      list = await chooseFolder();
      if (!list) return 'back';
      let i = null;
      for (;;) {
        if (i == null) {
          const f = list.length === 1 ? list[0] : await pick(list, sayFile,
            { title: (first ? intro : '') + (fname ? 'בתיקייה ' + spokenName(fname) + ' ' : '') + 'יש ' + nf(list.length), back: folders.length > 1 ? 'לתיקיות' : 'לקישורים' });
          first = false;
          if (!f) { if (folders.length > 1) { list = await chooseFolder(); if (list) continue; } return 'back'; }
          i = list.indexOf(f);
        }
        const f = list[i];
        if (list[i + 1] && list[i + 1].size < 120e6) void bytesOf(list[i + 1]).catch(() => {});
        const r = await openBytes(() => bytesOf(f), { name: f.name, mime: f.mime || '', key: 'jumbo:' + (j.id || url) + ':' + f.id, back: 'לקבצים', nav: true });
        if (r === 'main') return 'main';
        if (r === 'next' || r === 'prev') {
          const to = i + (r === 'next' ? 1 : -1);
          if (to >= 0 && to < list.length) { i = to; await say((r === 'next' ? 'הקובץ הבא, ' : 'הקובץ הקודם, ') + sayFile(list[i]) + '.'); continue; }
          await say(r === 'next' ? 'זה היה הקובץ האחרון ברשימה.' : 'זה הקובץ הראשון ברשימה.');
        }
        if (r === 'other' && list.length > 1) { i = null; continue; }
        const k = await tap('לקובץ הבא הקש 6. לקובץ הקודם הקש 4. לפתיחה חוזרת הקש 5. לרשימת הקבצים הקש 1.' + (folders.length > 1 ? ' לתיקיות הקש 2.' : '') + ' לחזרה לקישורים הקש 0.',
          ['0', '1', '2', '4', '5', '6'], { wait: 8 });
        if (k === '0' || (k === 'None' && list.length === 1)) return 'back';
        if (k === '5') continue;
        if (k === '6' || k === 'None') { if (i + 1 < list.length) i++; else { await say('זה היה הקובץ האחרון ברשימה.'); i = null; } continue; }
        if (k === '4') { if (i > 0) i--; else await say('זה הקובץ הראשון ברשימה.'); continue; }
        if (k === '2' && folders.length > 1) { const l2 = await chooseFolder(); if (!l2) return 'back'; list = l2; i = null; continue; }
        i = null;
      }
    }
    function hostOfUrl(u) { try { return new URL(u).hostname; } catch { return ''; } }
    async function openWeb(L) {
      let got;
      try { got = await waitFor(d.fetchLink(L.url), 'רגע, אני פותח את ' + L.host.replace(/\./g, ' נקודה ') + '.'); }
      catch (e) { log('link failed', { host: L.host, message: String(e?.message || e).slice(0, 120) }); await say('לא הצלחתי לפתוח את הקישור הזה.', 2); return 'back'; }
      if (got.bytes) return openBytes(async () => got.bytes, { name: got.name, mime: got.mime, key: 'url:' + L.url, back: 'לקישורים' });
      return readDoc(got.text, { head: got.title ? got.title + '. ' : '', links: G.linksOf((got.links || []).join('\n')), back: 'לקישורים' });
    }
    // A document read out: 1 / 3 nine lines on / back, 6 / 4 five screens on / back,
    // 8 the links in it, 9 another file, 0 back.
    async function readDoc(text, { head = '', links = [], back = 'למייל' } = {}) {
      let at = 0, first = true;
      const paged = pagedScreens(text).starts.length > 1;
      const pagesN = paged ? pagedScreens(text).starts.length : 0;
      head = head + (paged ? 'במסמך ' + pagesN + ' עמודים. הוא נקרא מההתחלה ועד הסוף. לעמוד הבא הקש 6, לעמוד הקודם 4, להתחלה 2. ' : '');
      for (;;) {
        const pos = {};
        const k = await reader(text, { head: first ? head : '', firstPage: at, pos, jump: true,
          endText: 'סוף הקובץ. ' + (links.length ? 'לקישורים שבו הקש 8. ' : '') + 'לקובץ אחר הקש 9. לחזרה ' + back + ' הקש 0.', keys: ['0', '9', '8'] });
        first = false; at = pos.i || 0;
        if (k === '8') { if ((await linksMenu(links, 'לקובץ')) === 'main') return 'back'; continue; }
        return k === '9' ? 'other' : 'back';
      }
    }
    // A file of any kind: sound and video are played, the rest read or described.
    function readOpts() { return { ffmpegPath: d.ffmpegPath, geminiKeys: d.geminiKeys(), geminiModels: d.geminiModels(), describeImage: d.describeImage }; }
    async function openBytes(getBytes, a) {
      const kind = kindOf(a.name, a.mime);
      // Already being read (or read) in the background: no need to fetch it again.
      const ready = a.key && !['audio', 'video'].includes(kind) && docs.get(a.key);
      if (ready && Date.now() - ready.at < 30 * 60e3) {
        try { const got = await waitFor(ready.p, kind === 'image' ? 'רגע, אני מתאר את התמונה.' : 'רגע, אני קורא את ' + theWord(kind) + '.');
          return readDoc(got.text, { links: G.linksOf((got.links || []).join('\n')), back: a.back || 'למייל' }); }
        catch { /* read it again below */ }
      }
      let bytes;
      try { bytes = await waitFor(getBytes(), 'רגע, אני מביא את ' + theWord(kind) + '.'); }
      catch (e) {
        log('file failed', { kind, drive: !!a.driveId, message: String(e?.message || e).slice(0, 160) });
        await say(/big/.test(String(e?.message)) ? 'הקובץ גדול מדי לפתיחה בטלפון.' : a.driveId ? 'לא הצלחתי לפתוח את הקובץ בגוגל דרייב.' : 'לא הצלחתי לפתוח את הקובץ הזה.', 2);
        return 'back';
      }
      const k2 = kindOf(a.name, a.mime); // the real name and kind come with the file (Drive)
      if (k2 === 'audio' || k2 === 'video') return playMedia(bytes, a);
      let got;
      try {
        got = await waitFor(readOnce(a.key || ('x:' + bytes.length + ':' + a.name), () => readAttachment(bytes, a.name, a.mime, readOpts())),
          k2 === 'image' ? 'רגע, אני מתאר את התמונה.' : 'רגע, אני קורא את ' + theWord(k2) + '.');
      } catch (e) {
        log('file failed', { kind: k2, drive: !!a.driveId, message: String(e?.message || e).slice(0, 160) });
        await say('לא הצלחתי לקרוא את הקובץ הזה.', 2);
        return 'back';
      }
      return readDoc(got.text, { links: G.linksOf((got.links || []).join('\n')), back: a.back || 'למייל' });
    }

    // ---- 10.12: the player. Starts as soon as the first 2 minutes are up;
    // 5 pause / go on, 4 / 6 thirty seconds back / on, 1 from the start,
    // 3 another file, 0 back. The rest goes up while he listens.
    async function playMedia(bytes, a) {
      let M = media.get(a.key);
      if (!M) {
        let src;
        try { src = await waitFor(mediaSource(bytes, a.name, d.ffmpegPath), 'רגע, אני מכין את הקובץ.'); }
        catch (e) { log('media failed', { message: String(e?.message || e).slice(0, 160) }); await say('לא הצלחתי להשמיע את הקובץ הזה.', 2); return 'back'; }
        M = { id: 'm' + Date.now().toString(36), src, dur: src.duration || 0, parts: new Map(), done: new Set(), n: 0 };
        M.count = M.dur ? Math.ceil(M.dur / PART) : 999;
        rememberMedia(a.key, M);
        void d.trimMedia(M.id).catch(() => {});
      }
      const part = idx => {
        if (!M.parts.has(idx)) M.parts.set(idx, (async () => {
          const out = path.join(M.src.dir, 'p' + idx + '.wav');
          await mediaPart(d.ffmpegPath, M.src, idx * PART, PART, out);
          const sz = (await stat(out)).size;
          if (sz < 2000) { await rm(out, { force: true }); M.count = Math.min(M.count, idx); if (!M.dur) M.dur = idx * PART; return null; }
          if (!M.dur && sz < PART * 16000) { M.count = idx + 1; M.dur = idx * PART + (sz - 44) / 16000; }
          await d.uploadToYemot(out, 'ivr2:/13/media/' + M.id + '_' + idx + '.wav');
          await rm(out, { force: true });
          M.done.add(idx);
          return '/13/media/' + M.id + '_' + idx;
        })().catch(e => { M.parts.delete(idx); throw e; }));
        return M.parts.get(idx);
      };
      // Everything after the start goes up in the background, two at a time.
      const ahead = from => { if (M.pump) return; M.pump = (async () => { for (let i = from; i < M.count; i++) { try { await part(i); } catch { break; } } M.pump = null; })(); };
      let pos = 0, paused = false;
      for (;;) {
        if (M.dur && pos >= M.dur - 1) {
          if (a.nav) return 'next'; // 16.12 JumboMail: the next file follows by itself
          const k = await tap('הקובץ הסתיים. לשמיעה חוזרת הקש 1. לחזרה של 30 שניות הקש 4. לקובץ אחר הקש 3. לחזרה ' + (a.back || 'למייל') + ' הקש 0.', ['0', '1', '3', '4'], { wait: 10 });
          if (k === '1') { pos = 0; continue; }
          if (k === '4') { pos = Math.max(0, M.dur - 30); continue; }
          return k === '3' ? 'other' : 'back';
        }
        const idx = Math.floor(pos / PART), off = pos - idx * PART;
        const files = [];
        let end;
        try {
          if (off > 1.5) {
            // From the middle of a part (after a pause or a jump): only that piece is made and sent.
            const out = path.join(M.src.dir, 'r' + (++M.n) + '.wav');
            await waitFor(mediaPart(d.ffmpegPath, M.src, pos, (idx + 1) * PART - pos, out).then(() => d.uploadToYemot(out, 'ivr2:/13/media/' + M.id + '_r' + M.n + '.wav')).finally(() => rm(out, { force: true })), 'רגע.');
            files.push('/13/media/' + M.id + '_r' + M.n);
          } else {
            const f = await waitFor(part(idx), 'רגע, הקובץ עולה.');
            if (!f) { pos = M.dur || pos; continue; }
            files.push(f);
          }
          end = Math.min((idx + 1) * PART, M.dur || Infinity);
          for (let j = idx + 1; j < M.count && M.done.has(j) && files.length < 30; j++) { files.push('/13/media/' + M.id + '_' + j); end = Math.min((j + 1) * PART, M.dur || Infinity); }
          ahead(idx + 1);
        } catch (e) { log('media failed', { message: String(e?.message || e).slice(0, 160) }); await say('לא הצלחתי להשמיע את הקובץ הזה.', 2); return 'back'; }
        if (end === Infinity) end = pos + PART * files.length;
        const sent = Date.now();
        const k = await tap(files.map(f => ({ type: 'file', data: f })), ['0', '1', '3', '4', '5', '6', ...(a.nav ? ['7', '9'] : [])], { wait: 1, timeout: (end - pos) * 1000 + 10 * 60e3 });
        const now = Math.min(end, pos + Math.max(0, (Date.now() - sent) / 1000 - 1));
        if (k === 'None') { pos = end; continue; }
        if (k === '0') return 'back';
        if (k === '3') return 'other';
        if (a.nav && k === '9') return 'next';
        if (a.nav && k === '7') return 'prev';
        if (k === '1') { pos = 0; continue; }
        if (k === '4') { pos = Math.max(0, now - 30); continue; }
        if (k === '6') { pos = M.dur ? Math.min(M.dur - 1, now + 30) : now + 30; continue; }
        if (k === '5') {
          let w = 0, k5;
          do { k5 = await tap(w++ ? 'מושהה.' : 'השמעה מושהית. להמשך הקש 5. לחזרה הקש 0.', ['5', '0', '1', '3', '4', '6', ...(a.nav ? ['7', '9'] : [])], { wait: 60 }); } while (k5 === 'None' && w < 30);
          if (k5 === '0' || k5 === 'None') return 'back';
          if (k5 === '3') return 'other';
          if (a.nav && k5 === '9') return 'next';
          if (a.nav && k5 === '7') return 'prev';
          pos = k5 === '1' ? 0 : k5 === '4' ? Math.max(0, now - 30) : k5 === '6' ? now + 30 : Math.max(0, now - 2);
        }
      }
    }

    // ---- translate, forward, answer, send ----
    async function translate(m) {
      const he = /[֐-׿]/.test(m.subject + m.text);
      let t;
      try { t = await waitFor(d.translate((m.subject ? m.subject + '\n' : '') + (m.text || m.snippet).slice(0, 8000), he ? 'English' : 'Hebrew'), 'רגע, אני מתרגם.'); }
      catch { await say('התרגום לא הצליח כרגע.', 2); return; }
      await reader(t, { head: he ? 'התרגום לאנגלית. ' : 'התרגום לעברית. ', endText: 'סוף התרגום. לחזרה למייל הקש 0.', keys: ['0'] });
    }
    async function chooseRecipient() {
      for (;;) {
        const k = await tap('לבחירת איש קשר בדיבור הקש 1. לבחירת איש קשר בהקלדת שמו הקש 2. להקלדת כתובת מייל הקש 3. לאמירת כתובת מייל בדיבור הקש 4. מהאנשים שכתבו לך לאחרונה הקש 5. לביטול הקש 0.', ['0', '1', '2', '3', '4', '5'], { wait: 10 });
        if (k === '0' || k === 'None') return null;
        if (k === '1' || k === '2') {
          const q = k === '1' ? await record('אמור את שם איש הקשר אחרי הצליל.') : await typeHebrew('הקלד את שם איש הקשר במקלדת העברית, והקש סולמית אחרי כל אות.');
          if (!q) continue;
          const list = await waitFor(allContacts(G.contacts), 'רגע, אני מחפש באנשי הקשר.').catch(() => []);
          const got = G.matchContacts(list.filter(c => c.emails.length), q);
          if (!got.length) { await say('לא מצאתי איש קשר עם מייל בשם ' + q + '.', 2); continue; }
          const c = await pickContact(got);
          if (c) return { name: c.name, address: c.emails[0] };
          continue;
        }
        if (k === '3' || k === '4') {
          const raw = k === '3' ? await typeEmail('הקלד את כתובת המייל במקלדת האנגלית, והקש סולמית בסוף.') : await record('אמור את כתובת המייל אחרי הצליל. למשל: דוד שטרודל ג׳ימייל נקודה קום.');
          const addr = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(raw) ? raw.toLowerCase() : G.spokenEmail(raw);
          if (!addr) { await say('זו לא כתובת מייל תקינה. ננסה שוב.', 2); continue; }
          const y = await tap('הכתובת היא: ' + spell(addr) + '. אם נכון הקש 1, לניסיון נוסף הקש 2.', ['1', '2'], { wait: 10 });
          if (y === '1') return { name: addr, address: addr };
          continue;
        }
        if (k === '5') {
          const people = await waitFor(G.recentSenders(9), 'רגע, אני מביא את האנשים שכתבו לך.');
          if (!people.length) { await say('אין עדיין אנשים שכתבו לך.', 2); continue; }
          const c = await pickContact(people.map(p => ({ name: p.name, emails: [p.address] })));
          if (c) return { name: c.name, address: c.emails[0] };
        }
      }
    }
    async function pickContact(list) {
      if (list.length === 1) { const y = await tap(list[0].name + '. אם זה נכון הקש 1, לחזרה הקש 2.', ['1', '2'], { wait: 8 }); return y === '1' ? list[0] : null; }
      const k = await tap(list.slice(0, 9).map((c, j) => 'ל' + c.name + ' הקש ' + (j + 1) + '.').join(' ') + ' לחזרה הקש 0.', ['0', ...list.slice(0, 9).map((_, j) => String(j + 1))], { wait: 10 });
      return k === '0' || k === 'None' ? null : list[Number(k) - 1];
    }
    async function forwardMail(m) {
      const to = await chooseRecipient();
      if (!to) return;
      const y = await tap('להעביר את המייל ' + (m.subject || '') + ' אל ' + to.name + '? לשליחה הקש 1, לביטול הקש 2.', ['1', '2'], { wait: 10 });
      if (y !== '1') return;
      await G.forward(m.id, to.address);
      log('forwarded'); await say('המייל הועבר.');
    }
    async function confirmSend(to, subject, text, replyTo) {
      const k = await tap('המייל אל ' + to.name + '. הנושא: ' + subject + '. התוכן: ' + text + '. לשליחה הקש 1. להקלטה מחדש הקש 2. לביטול הקש 3.', ['1', '2', '3'], { wait: 10 });
      if (k === '1') { await G.send({ to: to.address, subject, text, reply: replyTo }); log('sent', { reply: !!replyTo }); await say('המייל נשלח.'); return 'sent'; }
      return k === '2' ? 'again' : 'cancel';
    }
    async function reply(m) {
      const to = m.replyTo ? G.senderName(m.replyTo) : m.from;
      const subject = /^(re|תשובה)\s*:/i.test(m.subject) ? m.subject : 'Re: ' + m.subject;
      for (;;) {
        const text = await record('אמור את התשובה שלך אחרי הצליל. בסוף, שתוק כמה שניות.');
        if (!text) { const k = await tap('לא שמעתי תשובה. לניסיון נוסף הקש 1, לביטול הקש 0.', ['0', '1'], { wait: 8 }); if (k === '1') continue; return; }
        if (await confirmSend(to, subject, text, m) !== 'again') return;
      }
    }
    async function compose(fixed = null) {
      const to = fixed || await chooseRecipient();
      if (!to) return;
      const subject = (await record('אמור את נושא המייל אחרי הצליל.')) || 'הודעה';
      for (;;) {
        const text = await record('אמור עכשיו את תוכן המייל אחרי הצליל. בסוף, שתוק כמה שניות.');
        if (!text) { const z = await tap('לא שמעתי. לניסיון נוסף הקש 1, לביטול הקש 0.', ['0', '1'], { wait: 8 }); if (z === '1') continue; return; }
        if (await confirmSend(to, subject, text, null) !== 'again') return;
      }
    }

    // ---- Gmail folders and labels (key 7) ----
    async function foldersMenu() {
      const own = await waitFor(G.labels(), 'רגע, אני מביא את התוויות שלך.').catch(() => []);
      const all = [...G.FOLDERS, ...own.map(name => ({ name: 'התווית ' + name, q: 'label:"' + name.replace(/"/g, '') + '"' }))];
      for (let i = 0; i < all.length; i += 9) {
        const part = all.slice(i, i + 9);
        const k = await tap(part.map((f, j) => 'ל' + f.name + ' הקש ' + (j + 1) + '.').join(' ') + (i + 9 < all.length ? ' לעוד תיקיות הקש 0.' : ' לחזרה הקש 0.'), ['0', ...part.map((_, j) => String(j + 1))], { wait: 8 });
        if (k !== '0' && k !== 'None') return part[Number(k) - 1];
        if (k === 'None') return null;
      }
      return null;
    }

    // ---- 10.12: search in all the mails (key 9) ----
    async function searchAsk() {
      for (;;) {
        const k = await tap('חיפוש במיילים. לחיפוש בדיבור הקש 1. לחיפוש בהקלדה הקש 2. לחזרה הקש 0.', ['0', '1', '2'], { wait: 8 });
        if (k !== '1' && k !== '2') return null;
        const q = (k === '1' ? await record('אמור מה לחפש: שם, מילה מהמייל או נושא, אחרי הצליל.') : await typeHebrew('הקלד מה לחפש במקלדת העברית, והקש סולמית אחרי כל אות.')).trim();
        if (!q) { await say('לא שמעתי מה לחפש.'); continue; }
        const r = await waitFor(G.searchMails(q), 'רגע, אני מחפש.');
        log('search', { by: k === '1' ? 'voice' : 'typed', heard: q.slice(0, 120), words: q.split(/\s+/).length, found: r.ids.length, any: r.any }); // 10.12 (owner: words were skipped): what was heard is kept, to see exactly which words came through
        if (!r.ids.length) {
          const y = await tap('חיפשתי: ' + q + '. לא נמצאו מיילים. לחיפוש אחר הקש 1. לחזרה הקש 0.', ['0', '1'], { wait: 8 });
          if (y === '1') continue;
          return null;
        }
        const n = r.ids.length >= 30 ? 'יותר מ 30 מיילים' : r.ids.length === 1 ? 'מייל אחד' : r.ids.length + ' מיילים';
        await say('חיפשתי: ' + q + '. נמצאו ' + n + (r.any ? ', שיש בהם חלק מהמילים' : '') + '.', 1);
        return { name: 'תוצאות החיפוש ' + q, q: r.q };
      }
    }

    // ---- his Google Drive (key 8): recent files, folders, search ----
    function fileWord(f) {
      const GDOC = { document: 'מסמך גוגל', spreadsheet: 'גיליון גוגל', presentation: 'מצגת גוגל', form: 'טופס גוגל', drawing: 'ציור גוגל' };
      return f.folder ? 'תיקייה' : GDOC[(/google-apps\.(\w+)/.exec(f.mime) || [])[1]] || KIND_WORD[kindOf(f.name, f.mime)] || 'קובץ';
    }
    function fileName(f) { return String(f.name).replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_.]+/g, ' ').trim() || 'ללא שם'; }
    async function driveMenu() {
      for (;;) {
        const k = await tap('גוגל דרייב. לקבצים האחרונים הקש 1. לתיקיות ולקבצים בדרייב שלך הקש 2. לחיפוש קובץ בדיבור הקש 3. לחיפוש בהקלדה הקש 4. לחזרה הקש 0. לתפריט הראשי הקש כוכבית.', ['0', '1', '2', '3', '4', '*'], { wait: 8 });
        if (k === '*') return 'main';
        if (k === '0' || k === 'None') return;
        let r;
        try {
          if (k === '1') r = await driveItems(await waitFor(G.driveRecent(), 'רגע, אני מביא את הקבצים האחרונים.'), 'הקבצים האחרונים');
          else if (k === '2') r = await driveFolder('', 'הדרייב שלך');
          else {
            const q = k === '3' ? await record('אמור את שם הקובץ או מילה מתוכו, אחרי הצליל.') : await typeHebrew('הקלד את שם הקובץ במקלדת העברית, והקש סולמית אחרי כל אות.');
            if (!q) continue;
            const got = await waitFor(G.driveSearch(q), 'רגע, אני מחפש ' + q + '.');
            log('drive search', { words: q.split(/\s+/).length, found: got.length });
            r = got.length ? await driveItems(got, 'חיפשתי: ' + q + '. תוצאות') : (await say('חיפשתי: ' + q + '. לא מצאתי בדרייב קובץ כזה.', 2), null);
          }
        } catch (e) {
          if (d.isHangup(e) || e instanceof d.ExitError) throw e;
          log('drive failed', { message: String(e?.message || e).slice(0, 160) });
          await say(/op'?|Drive|permission|אין לך הרשאה|authoriz/i.test(String(e?.message)) ? 'הגישה לדרייב עוד לא הופעלה. ננסה שוב אחרי העדכון.' : 'לא הצלחתי להגיע לדרייב כרגע.', 2);
          continue;
        }
        if (r === 'main') return 'main';
      }
    }
    async function driveFolder(id, title) {
      const f = await waitFor(G.driveList(id), 'רגע, אני פותח את ה' + (id ? 'תיקייה' : 'דרייב') + '.');
      if (!f.items.length) { await say('התיקייה ' + title + ' ריקה.', 2); return; }
      return driveItems(f.items, title);
    }
    // 6 a page (15.12, as the other lists): 1-6 open, 9 more, 7 the page before, 0 back, * main.
    async function driveItems(list, title) {
      let i = 0;
      for (;;) {
        const part = list.slice(i, i + PAGE);
        const head = i === 0 ? title + ': ' + (list.length === 1 ? 'פריט אחד. ' : list.length + ' פריטים. ') : '';
        const k = await tap(head + part.map((f, j) => (j + 1) + ', ' + fileWord(f) + ' ' + fileName(f) + '.').join(' ')
          + (i + PAGE < list.length ? ' לעוד הקש 9.' : '') + (i ? ' לקודמים הקש 7.' : '') + ' לחזרה הקש 0.',
          ['0', '7', '9', '*', ...part.map((_, j) => String(j + 1))], { wait: 8 });
        if (k === '*') return 'main';
        if (k === '0') return;
        if (k === 'None') { if (i + PAGE < list.length) i += PAGE; else return; continue; }
        if (k === '9') { if (i + PAGE < list.length) i += PAGE; else await say('זה סוף הרשימה.'); continue; }
        if (k === '7') { if (i) i = Math.max(0, i - PAGE); else await say('זה תחילת הרשימה.'); continue; }
        const f = part[Number(k) - 1]; if (!f) continue;
        if (f.folder) { const r = await driveFolder(f.id, 'התיקייה ' + fileName(f)); if (r === 'main') return 'main'; continue; }
        const a = { name: f.name, mime: /google-apps/.test(f.mime) ? 'application/pdf' : f.mime, driveId: f.id, back: 'לרשימה', key: 'drive:' + f.id };
        log('drive open', { kind: kindOf(a.name, a.mime), size: f.size });
        const r = await openBytes(() => G.attachmentBytes(null, a), a);
        if (r === 'main') return 'main';
      }
    }

    // ---- contacts (key 6) ----
    async function contactsMenu() {
      let list;
      try { list = await waitFor(allContacts(G.contacts), 'רגע, אני מביא את אנשי הקשר.'); }
      catch (e) { log('contacts failed', { message: String(e?.message || e).slice(0, 140) }); await say('לא הצלחתי לקרוא את אנשי הקשר כרגע.', 2); return; }
      if (!list.length) { await say('אין אנשי קשר שמורים בחשבון שלך.', 2); return; }
      for (;;) {
        const k = await tap('יש לך ' + list.length + ' אנשי קשר. לחיפוש בדיבור הקש 1. לחיפוש בהקלדה הקש 2. לכל הרשימה לפי הסדר הקש 3. לחזרה הקש 0.', ['0', '1', '2', '3'], { wait: 10 });
        if (k === '0' || k === 'None') return;
        let chosen = null;
        if (k === '1' || k === '2') {
          const q = k === '1' ? await record('אמור את השם אחרי הצליל.') : await typeHebrew('הקלד את השם במקלדת העברית, והקש סולמית אחרי כל אות.');
          if (!q) continue;
          const got = G.matchContacts(list, q);
          if (!got.length) { await say('לא מצאתי את ' + q + '.', 2); continue; }
          chosen = await pickContact(got);
        } else {
          for (let i = 0; i < list.length && !chosen; i += 9) {
            const part = list.slice(i, i + 9);
            const x = await tap(part.map((c, j) => 'ל' + c.name + ' הקש ' + (j + 1) + '.').join(' ') + (i + 9 < list.length ? ' להמשך הרשימה הקש 0.' : ' לחזרה הקש 0.'), ['0', ...part.map((_, j) => String(j + 1))], { wait: 8 });
            if (x !== '0' && x !== 'None') chosen = part[Number(x) - 1];
            else if (x === 'None' || i + 9 >= list.length) break;
          }
        }
        if (!chosen) continue;
        const info = chosen.name + '. ' + (chosen.emails.length ? 'מייל: ' + chosen.emails.map(spell).join(', ') + '. ' : 'אין לו מייל שמור. ') + (chosen.phones.length ? 'טלפון: ' + chosen.phones.map(p => p.replace(/[^0-9+]/g, '').split('').join(' ')).join(', ') + '. ' : '');
        const y = await tap(info + (chosen.emails.length ? 'לשליחת מייל אליו הקש 1. ' : '') + 'לחזרה לאנשי הקשר הקש 0.', ['0', '1'], { wait: 10 });
        if (y === '1' && chosen.emails.length) await compose({ name: chosen.name, address: chosen.emails[0] });
      }
    }
  };
}
