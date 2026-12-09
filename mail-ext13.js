// Extension 13 (owner, 9.12): his Gmail by phone. Only his own number.
//   1 new (unread) mails   2 all mails, newest first   3 spam
//   4 a new mail            5 mails he sent           * main menu
// Inside a mail: 1 again, 5 continue, 4 the older mail, 6 the newer one,
// 3 attachments (heard, read or described), 7 answer by speech (read back,
// sent only after 1), 2 delete (to the trash, after 1), 9 spam / not spam,
// 8 all the keys, 0 back. With no key the next (older) mail starts.
import * as G from './gmail-client.js';
import { readAttachment, kindOf, KIND_WORD } from './mail-attachments.js';
import { stat } from 'node:fs/promises';

const log = (...a) => console.info('[MAIL13]', ...a);
const PAGE = 1800;
export function pages(text) {
  const t = String(text || '').replace(/\s+\n/g, '\n').trim();
  if (!t) return [];
  const out = [];
  let rest = t;
  while (rest.length > PAGE) {
    let cut = Math.max(rest.lastIndexOf('.', PAGE), rest.lastIndexOf('\n', PAGE), rest.lastIndexOf('?', PAGE));
    if (cut < PAGE * 0.5) cut = rest.lastIndexOf(' ', PAGE);
    if (cut < 1) cut = PAGE;
    out.push(rest.slice(0, cut + 1)); rest = rest.slice(cut + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}
export function spokenWhen(ms, now = Date.now()) {
  const tz = 'Asia/Jerusalem';
  const day = d => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
  const hm = new Intl.DateTimeFormat('he-IL', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(ms);
  if (day(ms) === day(now)) return 'היום בשעה ' + hm;
  if (day(ms) === day(now - 864e5)) return 'אתמול בשעה ' + hm;
  return 'ב' + new Intl.DateTimeFormat('he-IL', { timeZone: tz, day: 'numeric', month: 'long', ...(new Date(ms).getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) }).format(ms) + ' בשעה ' + hm;
}
// Mail text for the phone: addresses and links said shortly.
export function forSpeech(t) {
  return String(t || '')
    .replace(/https?:\/\/\S+/gi, ' קישור ')
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, m => ' ' + m.replace('@', ' שטרודל ').replace(/\./g, ' נקודה ') + ' ')
    .replace(/(?:\s*קישור\s*){2,}/g, ' קישורים ')
    .replace(/[=_~^]{3,}/g, ' ');
}

export function createMailHandler(d) {
  return async function mailHandler(call) {
    let n = 0;
    const items = t => d.speechItems(d.sanitize(forSpeech(t)));
    const tap = async (text, digits, o = {}) => String(await call.read(Array.isArray(text) ? text : items(text), 'tap', {
      max_digits: o.max || 1, min_digits: 1, sec_wait: o.wait || 7, typing_playback_mode: 'No', allow_empty: true, empty_val: 'None',
      digits_allowed: digits, val_name: 'm' + (++n), timeout: o.timeout || 30 * 60 * 1000 }) || 'None').trim();
    // A long step (reading a PDF, describing a picture) keeps the call alive.
    const waitFor = async (p, text = 'רגע, אני מכין את זה.') => {
      let done = false, value, error;
      p.then(v => { done = true; value = v; }, e => { done = true; error = e; });
      for (let i = 0; i < 40 && !done; i++) {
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
    try {
      if (d.getCallerNumber(call) !== d.ownerPhone) {
        call.id_list_message(items('שלוחה זו פתוחה רק לבעל המערכת.'), { prependToNextAction: true });
        return call.go_to_folder('/');
      }
      if (!(await G.isConnected())) {
        call.id_list_message(items('תיבת המייל עוד לא חוברה. אחרי האישור שלך בגוגל השלוחה תיפתח.'), { prependToNextAction: true });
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
        const c = await tap(said + 'לשמיעת המיילים החדשים הקש 1. לכל המיילים מהחדש לישן הקש 2. לתיקיית הספאם הקש 3. לשליחת מייל חדש הקש 4. למיילים ששלחת הקש 5. לתפריט הראשי הקש כוכבית.',
          ['1', '2', '3', '4', '5', '*'], { wait: 8 });
        if (c === '*' ) return call.go_to_folder('/');
        if (c === 'None') continue;
        if (c === '4') { await compose(); continue; }
        const r = await browse({ 1: 'unread', 2: 'all', 3: 'spam', 5: 'sent' }[c]);
        if (r === 'main') return call.go_to_folder('/');
      }
    } catch (e) {
      if (d.isHangup(e) || e instanceof d.ExitError) throw e;
      console.warn('[MAIL13] failed', { message: String(e?.message || e).slice(0, 200) });
      call.id_list_message(items(e?.revoked ? 'החיבור לתיבת המייל בוטל בגוגל, וצריך לאשר אותו מחדש.' : 'יש תקלה זמנית בקריאת המיילים. נסה שוב בעוד כמה דקות.'), { prependToNextAction: true });
      return call.go_to_folder('/');
    }

    async function browse(kind) {
      let { ids, next } = await G.listIds(kind);
      if (!ids.length) { await tap({ unread: 'אין מיילים חדשים.', spam: 'תיקיית הספאם ריקה.', sent: 'אין מיילים ששלחת.', all: 'אין מיילים.' }[kind] + ' לחזרה הקש 0.', ['0'], { wait: 2 }); return; }
      let i = 0, helpSaid = false;
      for (;;) {
        const m = await G.getMessage(ids[i]);
        const pg = pages(m.text || m.snippet);
        let page = 0, intro = true;
        if (m.unread && kind !== 'sent') void G.markRead(m.id).catch(() => {});
        for (;;) {
          const head = intro ? 'מייל ' + (i + 1) + '. ' + (m.spam ? 'בספאם. ' : '') + (kind === 'sent' ? 'אל ' + G.senderName(m.to).name : 'מאת ' + m.from.name) + '. ' + spokenWhen(m.date) + '. הנושא: ' + (m.subject || 'בלי נושא') + '. '
            + (m.attachments.length ? (m.attachments.length === 1 ? 'יש בו קובץ מצורף אחד. ' : 'יש בו ' + m.attachments.length + ' קבצים מצורפים. ') : '') : '';
          const body = pg.length ? pg[page] : 'אין במייל טקסט.';
          const more = page < pg.length - 1;
          const keys = !helpSaid
            ? ' ' + (more ? 'להמשך המייל הקש 5. ' : '') + 'לשמיעה חוזרת הקש 1. למייל הישן יותר הקש 4, לחדש יותר הקש 6. ' + (m.attachments.length ? 'לקבצים המצורפים הקש 3. ' : '') + (kind === 'sent' ? '' : 'לתשובה בדיבור הקש 7. ') + 'למחיקה הקש 2. ' + (kind === 'sent' ? '' : m.spam ? 'להוצאה מהספאם הקש 9. ' : 'להעברה לספאם הקש 9. ') + 'לחזרה לתפריט המיילים הקש 0.'
            : ' ' + (more ? 'להמשך הקש 5. ' : '') + 'לכל האפשרויות הקש 8.';
          helpSaid = true; intro = false;
          const k = await tap(head + body + (more ? '' : ' סוף המייל.') + keys, ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '*'], { wait: 8 });
          if (k === '*') return 'main';
          if (k === '0') return;
          if (k === '1') { page = 0; intro = true; continue; }
          if (k === '5') { if (more) page++; continue; }
          if (k === '8') { helpSaid = false; continue; }
          if (k === '3') { await attachments(m); continue; }
          if (k === '7' && kind !== 'sent') { await reply(m); continue; }
          if (k === '2') {
            const y = await tap('למחיקת המייל הזה הקש 1. לביטול הקש 2.', ['1', '2'], { wait: 8 });
            if (y === '1') { await G.trash(m.id); ids.splice(i, 1); await tap('המייל נמחק ועבר לאשפה.', ['0'], { wait: 1 }); if (!ids.length) return; if (i >= ids.length) i = ids.length - 1; break; }
            continue;
          }
          if (k === '9' && kind !== 'sent') {
            await G.setSpam(m.id, !m.spam); ids.splice(i, 1);
            await tap(m.spam ? 'המייל הוצא מהספאם ועבר לדואר הנכנס.' : 'המייל הועבר לספאם.', ['0'], { wait: 1 });
            if (!ids.length) return; if (i >= ids.length) i = ids.length - 1; break;
          }
          if (k === '6') { if (i > 0) { i--; break; } await tap('זה המייל החדש ביותר.', ['0'], { wait: 1 }); continue; }
          // 4 or no key: the older mail
          if (k === '4' || k === 'None') {
            if (k === 'None' && more) { page++; continue; }
            if (i + 1 >= ids.length && next) { const r = await G.listIds(kind, next); ids = ids.concat(r.ids); next = r.next; }
            if (i + 1 < ids.length) { i++; break; }
            const e = await tap('זה המייל הישן ביותר. לחזרה לתפריט המיילים הקש 0, לשמיעה חוזרת הקש 1.', ['0', '1'], { wait: 10 });
            if (e === '1') { page = 0; intro = true; continue; }
            return;
          }
        }
      }
    }

    async function attachments(m) {
      if (!m.attachments.length) { await tap('אין במייל קבצים מצורפים.', ['0'], { wait: 1 }); return; }
      for (;;) {
        let a = m.attachments[0];
        if (m.attachments.length > 1) {
          const list = m.attachments.slice(0, 9).map((x, j) => 'לקובץ ' + (j + 1) + ', ' + KIND_WORD[kindOf(x.name, x.mime)] + ' בשם ' + x.name.replace(/\.[a-z0-9]{1,5}$/i, '') + ', הקש ' + (j + 1) + '.').join(' ');
          const k = await tap(list + ' לחזרה למייל הקש 0.', ['0', ...m.attachments.slice(0, 9).map((_, j) => String(j + 1))], { wait: 10 });
          if (k === '0' || k === 'None') return;
          a = m.attachments[Number(k) - 1];
        }
        const r = await openAttachment(m, a);
        if (r === 'back' || m.attachments.length === 1) return;
      }
    }

    async function openAttachment(m, a) {
      let got;
      try {
        got = await waitFor((async () => readAttachment(await G.attachmentBytes(m.id, a), a.name, a.mime,
          { ffmpegPath: d.ffmpegPath, geminiKeys: d.geminiKeys(), geminiModels: d.geminiModels(), describeImage: d.describeImage }))(),
          'רגע, אני פותח את ה' + KIND_WORD[kindOf(a.name, a.mime)] + '.');
      } catch (e) {
        log('attachment failed', { kind: kindOf(a.name, a.mime), message: String(e?.message || e).slice(0, 160) });
        await tap('לא הצלחתי לפתוח את הקובץ הזה. לחזרה הקש 0.', ['0'], { wait: 3 });
        return 'back';
      }
      if (got.play) {
        const name = 'm' + Date.now().toString(36);
        let secs = 600;
        try {
          secs = Math.ceil((await stat(got.play.file)).size / 32000) + 30;
          await waitFor(d.uploadToYemot(got.play.file, 'ivr2:/13/media/' + name + '.wav'), 'עוד רגע, הקובץ עולה.');
        } finally { await got.play.cleanup(); }
        void d.trimMedia(name).catch(() => {});
        for (;;) {
          const k = await tap([{ type: 'file', data: '/13/media/' + name }, ...items('הקובץ הסתיים. לשמיעה חוזרת הקש 1. לקובץ אחר הקש 3. לחזרה למייל הקש 0.')], ['0', '1', '3'], { wait: 8, timeout: secs * 1000 + 30 * 60e3 });
          if (k === '1') continue;
          return k === '3' ? 'other' : 'back';
        }
      }
      const pg = pages(got.text);
      if (!pg.length) { await tap('הקובץ ריק. לחזרה הקש 0.', ['0'], { wait: 2 }); return 'back'; }
      let page = 0;
      for (;;) {
        const more = page < pg.length - 1;
        const k = await tap(pg[page] + (more ? ' להמשך הקש 5.' : ' סוף הקובץ.') + ' לשמיעה מההתחלה הקש 1. לקובץ אחר הקש 3. לחזרה למייל הקש 0.', ['0', '1', '3', '5'], { wait: 8 });
        if (k === '5' || (k === 'None' && more)) { if (more) page++; continue; }
        if (k === '1') { page = 0; continue; }
        if (k === '3') return 'other';
        return 'back';
      }
    }

    async function confirmSend(to, subject, text, replyTo) {
      for (;;) {
        const k = await tap('המייל אל ' + to.name + '. הנושא: ' + subject + '. התוכן: ' + text + '. לשליחה הקש 1. להקלטה מחדש הקש 2. לביטול הקש 3.', ['1', '2', '3'], { wait: 10 });
        if (k === '1') {
          await G.send({ to: to.address, subject, text, reply: replyTo });
          log('sent', { reply: !!replyTo });
          await tap('המייל נשלח.', ['0'], { wait: 1 });
          return 'sent';
        }
        if (k === '2') return 'again';
        return 'cancel';
      }
    }

    async function reply(m) {
      const to = m.replyTo ? G.senderName(m.replyTo) : m.from;
      const subject = /^(re|תשובה)\s*:/i.test(m.subject) ? m.subject : 'Re: ' + m.subject;
      for (;;) {
        const text = await record('אמור את התשובה שלך אחרי הצליל. בסוף, שתוק כמה שניות.');
        if (!text) { const k = await tap('לא שמעתי תשובה. לניסיון נוסף הקש 1, לביטול הקש 0.', ['0', '1'], { wait: 8 }); if (k === '1') continue; return; }
        const r = await confirmSend(to, subject, text, m);
        if (r !== 'again') return;
      }
    }

    async function compose() {
      const people = await waitFor(G.recentSenders(9), 'רגע, אני מביא את האנשים שכתבו לך.');
      if (!people.length) { await tap('עוד אין אנשים שכתבו לך, ולכן אין למי לשלוח. לחזרה הקש 0.', ['0'], { wait: 2 }); return; }
      const k = await tap('למי לשלוח? ' + people.map((p, j) => 'ל' + p.name + ' הקש ' + (j + 1) + '.').join(' ') + ' לחזרה הקש 0.', ['0', ...people.map((_, j) => String(j + 1))], { wait: 10 });
      if (k === '0' || k === 'None') return;
      const to = people[Number(k) - 1];
      const subject = (await record('אמור את נושא המייל אחרי הצליל.')) || 'הודעה';
      for (;;) {
        const text = await record('אמור עכשיו את תוכן המייל אחרי הצליל. בסוף, שתוק כמה שניות.');
        if (!text) { const z = await tap('לא שמעתי. לניסיון נוסף הקש 1, לביטול הקש 0.', ['0', '1'], { wait: 8 }); if (z === '1') continue; return; }
        const r = await confirmSend(to, subject, text, null);
        if (r !== 'again') return;
      }
    }
  };
}
