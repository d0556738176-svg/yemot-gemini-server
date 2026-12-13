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
import * as G from './gmail-client.js';
import { readAttachment, kindOf, KIND_WORD, mediaSource, mediaPart, PART } from './mail-attachments.js';
import { stat, rm } from 'node:fs/promises';
import path from 'node:path';

// Sound files made ready for the phone stay ready for a while (last 3), so
// opening the same file again plays at once.
const media = new Map();
function rememberMedia(key, M) {
  if (!key) return;
  media.set(key, M);
  while (media.size > 3) { const [k, old] = media.entries().next().value; media.delete(k); void old.src.cleanup().catch(() => {}); }
}

const log = (...a) => console.info('[MAIL13]', ...a);
const LINES = 9;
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
      const pg = pages(text);
      if (!pg.length) pg.push('אין כאן טקסט.');
      let i = Math.min(firstPage, pg.length - 1), first = true;
      for (;;) {
        const last = i >= pg.length - 1;
        pos.i = i;
        const k = await tap((first ? head : '') + pg[i] + (last ? ' ' + endText : ''), ['1', '3', ...(jump ? ['4', '6'] : []), ...keys], { wait: last ? 8 : 1 });
        first = false;
        if (jump && k === '6') { if (last) await say('זה סוף הטקסט.'); i = Math.min(pg.length - 1, i + 5); continue; }
        if (jump && k === '4') { i = Math.max(0, i - 5); continue; }
        if (k === '1') { if (!last) i++; else await say('זה סוף הטקסט.'); continue; }
        if (k === '3') { i = Math.max(0, i - 1); continue; }
        if (k === 'None') { if (!last) { i++; continue; } return 'end'; }
        return k;
      }
    }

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
          const u = await G.countUnread().catch(() => null);
          said = u ? (u.n === 0 ? 'אין מיילים חדשים. ' : u.n === 1 ? 'יש לך מייל חדש אחד. ' : 'יש לך ' + (u.more ? 'יותר מ ' : '') + u.n + ' מיילים חדשים. ') : '';
          first = false;
        }
        const c = await tap(said + 'לשמיעת המיילים החדשים הקש 1. לכל המיילים מהחדש לישן הקש 2. לתיקיית הספאם הקש 3. לשליחת מייל חדש הקש 4. למיילים ששלחת הקש 5. לאנשי הקשר שלך הקש 6. לתיקיות ולתוויות של גימייל הקש 7. לגוגל דרייב שלך הקש 8. לחיפוש במיילים הקש 9. לתפריט הראשי הקש כוכבית.',
          ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*'], { wait: 8 });
        if (c === '*') return call.go_to_folder('/');
        if (c === 'None') continue;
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

    async function browse(kind) {
      let { ids, next } = await G.listIds(kind);
      if (!ids.length) { await say(typeof kind === 'object' ? 'אין מיילים ב' + kind.name + '.' : { unread: 'אין מיילים חדשים.', spam: 'תיקיית הספאם ריקה.', sent: 'אין מיילים ששלחת.', all: 'אין מיילים.' }[kind], 2); return; }
      let i = 0;
      for (;;) {
        const m = await G.getMessage(ids[i]);
        if (m.unread && !isSent(kind)) void G.markRead(m.id).catch(() => {});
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
            const x = await tap('לתרגום המייל הקש 1. להעברת המייל לאדם אחר הקש 2. ' + (isSent(kind) ? '' : m.spam ? 'להוצאה מהספאם הקש 3. ' : 'להעברה לספאם הקש 3. ') + 'לסימון כלא נקרא הקש 4. לשמיעה מההתחלה הקש 5. לשמיעת כל המקשים הקש 6. לחזרה למייל הקש 0.', ['0', '1', '2', '3', '4', '5', '6'], { wait: 8 });
            if (x === '1') await translate(m);
            else if (x === '2') await forwardMail(m);
            else if (x === '3' && !isSent(kind)) { await G.setSpam(m.id, !m.spam); ids.splice(i, 1); await say(m.spam ? 'המייל הוצא מהספאם.' : 'המייל הועבר לספאם.'); move = 'removed'; }
            else if (x === '4') { await G.markUnread(m.id); await say('המייל סומן כלא נקרא.'); }
            else if (x === '5') withHead = true;
            else if (x === '6') { await say(keysText(m, kind), 3); }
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
    // Six items per page reserve 7 for previous and 9 for next; item selection is 1-6.
    async function pick(list, sayItem, { title = '', back = 'למייל' } = {}) {
      const pageSize = 6;
      let i = 0;
      for (;;) {
        const part = list.slice(i, i + pageSize);
        const k = await tap((i === 0 && title ? title + '. ' : '') + part.map((x, j) => (j + 1) + ', ' + sayItem(x) + '.').join(' ')
          + (i + pageSize < list.length ? ' לעוד הקש 9.' : '') + (i ? ' לקודמים הקש 7.' : ' אתה בעמוד הראשון.') + ' לחזרה ' + back + ' הקש 0.',
          ['0', '7', '9', ...part.map((_, j) => String(j + 1))], { wait: 8 });
        if (k === '0') return null;
        if (k === 'None') { if (i + pageSize < list.length) { i += pageSize; continue; } return null; }
        if (k === '9') { if (i + pageSize < list.length) i += pageSize; else await say('זה סוף הרשימה.'); continue; }
        if (k === '7') { if (i > 0) i = Math.max(0, i - pageSize); else await say('אתה כבר בעמוד הראשון.'); continue; }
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
    async function openBytes(getBytes, a) {
      const kind = kindOf(a.name, a.mime);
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
        got = await waitFor(readAttachment(bytes, a.name, a.mime, { ffmpegPath: d.ffmpegPath, geminiKeys: d.geminiKeys(), geminiModels: d.geminiModels(), describeImage: d.describeImage }),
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
        const k = await tap(files.map(f => ({ type: 'file', data: f })), ['0', '1', '3', '4', '5', '6'], { wait: 1, timeout: (end - pos) * 1000 + 10 * 60e3 });
        const now = Math.min(end, pos + Math.max(0, (Date.now() - sent) / 1000 - 1));
        if (k === 'None') { pos = end; continue; }
        if (k === '0') return 'back';
        if (k === '3') return 'other';
        if (k === '1') { pos = 0; continue; }
        if (k === '4') { pos = Math.max(0, now - 30); continue; }
        if (k === '6') { pos = M.dur ? Math.min(M.dur - 1, now + 30) : now + 30; continue; }
        if (k === '5') {
          let w = 0, k5;
          do { k5 = await tap(w++ ? 'מושהה.' : 'השמעה מושהית. להמשך הקש 5. לחזרה הקש 0.', ['5', '0', '1', '3', '4', '6'], { wait: 60 }); } while (k5 === 'None' && w < 30);
          if (k5 === '0' || k5 === 'None') return 'back';
          if (k5 === '3') return 'other';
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
          const list = await waitFor(G.contacts(), 'רגע, אני מחפש באנשי הקשר.').catch(() => []);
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
    // 8 a page: 1-8 open, 9 more, 7 the page before, 0 back, * main.
    async function driveItems(list, title) {
      let i = 0;
      for (;;) {
        const part = list.slice(i, i + 8);
        const head = i === 0 ? title + ': ' + (list.length === 1 ? 'פריט אחד. ' : list.length + ' פריטים. ') : '';
        const k = await tap(head + part.map((f, j) => (j + 1) + ', ' + fileWord(f) + ' ' + fileName(f) + '.').join(' ')
          + (i + 8 < list.length ? ' לעוד הקש 9.' : '') + (i ? ' לקודמים הקש 7.' : '') + ' לחזרה הקש 0.',
          ['0', '7', '9', '*', ...part.map((_, j) => String(j + 1))], { wait: 8 });
        if (k === '*') return 'main';
        if (k === '0') return;
        if (k === 'None') { if (i + 8 < list.length) i += 8; else return; continue; }
        if (k === '9') { if (i + 8 < list.length) i += 8; else await say('זה סוף הרשימה.'); continue; }
        if (k === '7') { i = Math.max(0, i - 8); continue; }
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
      try { list = await waitFor(G.contacts(), 'רגע, אני מביא את אנשי הקשר.'); }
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
