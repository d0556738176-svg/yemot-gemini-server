// Owner, 18.12: every SMS that reaches his Yemot system (main number and any
// secondary number) is sent to his Gmail. Yemot has no push for incoming SMS,
// so the server asks Yemot's GetIncomingSms every half minute and mails only the
// ones it has not mailed before. Free: no paid "SMS to mail" service needed.
//
// Safe by design:
//  - first run only records what is already there (no flood of old messages);
//  - every message is claimed with an exclusive file before mailing, so the
//    two app services (main, ext2) can never mail the same SMS twice;
//  - nothing secret is logged; message text is never written to the log.
import { readFile, writeFile, mkdir, open } from 'node:fs/promises';
import crypto from 'node:crypto';

const API = 'https://www.call2all.co.il/ym/api/GetIncomingSms';
const DIR = '/var/lib/yemot-data';
const STATE = DIR + '/sms-mail.json';
const CLAIMS = DIR + '/sms-mail-sent';
const log = (...a) => console.info('[SMS_MAIL]', ...a);
export const smsMailStatus = { at: null, mailed: 0, lastError: null, started: false, inYemot: null, newestReceived: null, selfTest: null };

function token() {
  const t = String(process.env.YEMOT_TOKEN || '').trim();
  if (t) return t;
  const u = String(process.env.YEMOT_API_USERNAME || '').trim(), p = String(process.env.YEMOT_API_PASSWORD || '').trim();
  return u && p ? u + ':' + p : '';
}

// Yemot answers { responseStatus, rows:[{source,destination,message,receive_date}] };
// other array names are accepted too so a small change on their side doesn't break it.
export function rowsOf(j) {
  if (!j || typeof j !== 'object') return [];
  for (const k of ['rows', 'data', 'messages', 'sms', 'list', 'items']) if (Array.isArray(j[k])) return j[k];
  return [];
}
export function norm(r) {
  const src = String(r.source ?? r.from ?? r.phone ?? r.sender ?? '').trim();
  const dst = String(r.destination ?? r.to ?? r.did ?? '').trim();
  const msg = String(r.message ?? r.text ?? r.body ?? r.content ?? '');
  const when = String(r.receive_date ?? r.receiveDate ?? r.date ?? r.time ?? '').trim();
  return { src, dst, msg, when };
}
export function keyOf(m) {
  return crypto.createHash('sha256').update([m.src, m.dst, m.when, m.msg].join('\u0001')).digest('hex').slice(0, 32);
}
// 972501234567 -> 050-1234567, for reading
export function localNumber(n) {
  const d = String(n || '').replace(/\D/g, '');
  if (!d) return String(n || 'לא ידוע');
  const l = d.startsWith('972') ? '0' + d.slice(3) : d;
  return /^0\d{9}$/.test(l) ? l.slice(0, 3) + '-' + l.slice(3) : /^0\d{8}$/.test(l) ? l.slice(0, 2) + '-' + l.slice(2) : (/^\d+$/.test(String(n).trim()) ? l : String(n).trim());
}
export function mailOf(m) {
  const first = m.msg.replace(/\s+/g, ' ').trim().slice(0, 60);
  const code = (m.msg.match(/(?<!\d)\d{4,8}(?!\d)/) || [])[0];
  const subject = 'SMS מ-' + localNumber(m.src) + (code ? ' | קוד ' + code : '') + ' | ' + first;
  const text = [
    'הודעת SMS חדשה הגיעה למערכת הטלפונית.',
    '',
    'מאת: ' + localNumber(m.src),
    'אל: ' + localNumber(m.dst),
    'התקבלה: ' + (m.when || 'לא ידוע'),
    code ? 'קוד שזוהה בהודעה: ' + code : '',
    '',
    'תוכן ההודעה:',
    m.msg,
  ].filter((x, i, a) => x !== '' || a[i - 1] !== '').join('\n');
  return { subject, text };
}

async function readState() { try { return JSON.parse(await readFile(STATE, 'utf8')); } catch { return null; } }
async function writeState(s) { await writeFile(STATE, JSON.stringify(s), { mode: 0o600 }); }
async function claim(k) {
  try { const f = await open(CLAIMS + '/' + k, 'wx', 0o600); await f.close(); return true; }
  catch (e) { if (e?.code === 'EEXIST') return false; throw e; }
}

async function fetchRows() {
  const t = token();
  if (!t) throw new Error('no Yemot token');
  const r = await fetch(API + '?' + new URLSearchParams({ token: t, limit: '300' }), { signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => null);
  if (!j) throw new Error('GetIncomingSms HTTP ' + r.status);
  if (j.responseStatus && j.responseStatus !== 'OK') throw new Error('GetIncomingSms: ' + String(j.message || j.responseStatus).slice(0, 120));
  return rowsOf(j).map(norm).filter(m => m.src || m.msg);
}

// Owner, 18.12: "verify it really mails". One test mail, once only (claimed
// by file, so a restart or the second service never sends it again), built by
// the same code a real SMS goes through.
const SELFTEST = '2026-12-18a';
async function selfTest() {
  if (smsMailStatus.selfTest && !String(smsMailStatus.selfTest).startsWith('failed')) return;
  const G = await import('./gmail-client.js');
  if (!(await G.isConnected())) throw new Error('Gmail not connected');
  if (!(await claim('selftest-' + SELFTEST))) { smsMailStatus.selfTest = 'sent before'; return; }
  try {
    const { subject, text } = mailOf({ src: 'בדיקת מערכת', dst: '972772296638', when: new Date().toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' }), msg: 'בדיקה: העברת SMS למייל פועלת. קוד לדוגמה 123456' });
    await G.send({ to: G.OWNER_GMAIL, subject: 'בדיקה - ' + subject, text });
    smsMailStatus.selfTest = 'sent ' + new Date().toISOString();
    log('self-test mail sent');
  } catch (e) {
    await import('node:fs/promises').then(f => f.unlink(CLAIMS + '/selftest-' + SELFTEST)).catch(() => {});
    throw e;
  }
}

export async function smsMailTick() {
  await mkdir(CLAIMS, { recursive: true });
  const rows = await fetchRows();
  // state only (no content): how many SMS Yemot holds and when the newest arrived
  smsMailStatus.inYemot = rows.length;
  smsMailStatus.newestReceived = rows.map(m => m.when).filter(Boolean).sort().pop() || null;
  // which of his own numbers the SMS came in on (no senders, no content)
  smsMailStatus.toNumbers = [...new Set(rows.map(m => localNumber(m.dst)).filter(Boolean))].slice(0, 20);
  await selfTest().catch(e => { smsMailStatus.selfTest = 'failed: ' + String(e?.message || e).slice(0, 100); });
  const st = await readState();
  if (!st) {
    // First run: what is already there is history, not new.
    for (const m of rows) await claim(keyOf(m)).catch(() => {});
    await writeState({ startedAt: new Date().toISOString(), seeded: rows.length });
    log('started: recorded existing messages without mailing', { count: rows.length });
    smsMailStatus.at = new Date().toISOString(); smsMailStatus.lastError = null;
    return 0;
  }
  const G = await import('./gmail-client.js');
  if (!(await G.isConnected())) throw new Error('Gmail not connected');
  let sent = 0;
  for (const m of rows.slice().reverse()) { // oldest first
    const k = keyOf(m);
    if (!(await claim(k))) continue;
    try {
      const { subject, text } = mailOf(m);
      await G.send({ to: G.OWNER_GMAIL, subject, text });
      sent++;
    } catch (e) {
      // free the claim so the next check tries again
      await import('node:fs/promises').then(f => f.unlink(CLAIMS + '/' + k)).catch(() => {});
      throw e;
    }
  }
  if (sent) { smsMailStatus.mailed += sent; log('mailed new SMS', { count: sent }); }
  smsMailStatus.at = new Date().toISOString(); smsMailStatus.lastError = null;
  return sent;
}

export function startSmsToMail() {
  if (smsMailStatus.started) return;
  if (String(process.env.SMS_TO_MAIL || 'on').trim() === 'off') { log('off (SMS_TO_MAIL=off)'); return; }
  smsMailStatus.started = true;
  let busy = false;
  const run = async () => {
    if (busy) return; busy = true;
    try { await smsMailTick(); }
    catch (e) { smsMailStatus.lastError = { at: new Date().toISOString(), error: String(e?.message || e).slice(0, 140) }; console.warn('[SMS_MAIL] tick failed', smsMailStatus.lastError.error); }
    finally { busy = false; }
  };
  run(); setInterval(run, 30 * 1000).unref?.(); // owner, 18.12: every half minute
}
