// Owner, 9.12: the "Kinor David" line.
//  1. The main menu greeting (ivr2:/M1000.wav) is the opening he chose
//     ("שמח ומזמין", assets/kinor-david-menu.wav). Whatever greeting was there
//     before is kept once as M1000_before.<ext>, so going back is one move.
//  2. The whole line is open only to his own phone: Yemot's own white list on
//     the main menu (white_list=yes + ivr2:/WhiteList.ini), so it holds even
//     when this server is down. Any other caller is hung up on.
//     OWNER_ONLY_LINE=off takes the two lines out again (the list file stays).
// Every other line of the main menu settings is kept as it is.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const API = 'https://www.call2all.co.il/ym/api';
const log = (...a) => console.info('[OWNER_LINE]', ...a);
export const OWNER_PHONE = String(process.env.OWNER_PHONE || '0556738176').replace(/[^0-9]/g, '');
const GREETING = new URL('./assets/kinor-david-menu.wav', import.meta.url);
const MARK = 'ivr2:/kinor-david-menu.txt';

function token() {
  const t = String(process.env.YEMOT_TOKEN || '').trim();
  if (t) return t;
  const u = String(process.env.YEMOT_API_USERNAME || '').trim(), p = String(process.env.YEMOT_API_PASSWORD || '').trim();
  return u && p ? u + ':' + p : '';
}
async function api(name, params, method = 'GET') {
  const body = new URLSearchParams({ token: token(), ...params });
  const r = method === 'GET'
    ? await fetch(API + '/' + name + '?' + body, { signal: AbortSignal.timeout(30000) })
    : await fetch(API + '/' + name, { method, body, signal: AbortSignal.timeout(30000) });
  return r.json().catch(() => null);
}
const getText = async what => { const j = await api('GetTextFile', { what }); return j?.responseStatus === 'OK' ? String(j.contents ?? '') : null; };
async function putText(what, contents) {
  const j = await api('UploadTextFile', { what, contents }, 'POST');
  if (j?.responseStatus !== 'OK') throw new Error('UploadTextFile ' + what + ': ' + (j?.message || 'failed'));
}
const norm = t => String(t || '').replace(/\r/g, '').split('\n').map(l => l.trim()).filter(Boolean).join('\n');

// The main menu settings with (on) or without (off) the white list lines;
// every other line is kept as it is.
export function withWhiteList(ini, on = true) {
  const rest = String(ini || '').replace(/\r/g, '').split('\n').filter(l => l.trim() && !/^\s*white_list(?:_error_goto|_type)?\s*=/.test(l));
  return [...rest, ...(on ? ['white_list=yes', 'white_list_error_goto=hangup'] : [])].join('\n') + '\n';
}
// The owner's number in the two forms a caller id can come in.
export const whiteListText = phone => [phone, phone.replace(/^0/, '972')].join('\n') + '\n';

export const ownerLineStatus = { at: null };

async function rootFiles() {
  const j = await api('GetIVR2Dir', { path: 'ivr2:/' });
  return j?.responseStatus === 'OK' ? (j.files || []).map(f => String(f?.name || f?.fileName || '')).filter(Boolean) : null;
}

async function setGreeting(st) {
  const wav = readFileSync(GREETING);
  const hash = createHash('sha1').update(wav).digest('hex').slice(0, 16);
  if ((await getText(MARK))?.trim() === hash) { st.greeting = 'already set'; return; }
  const files = await rootFiles();
  if (!files) throw new Error('main menu folder not readable');
  // The greeting that was there is kept once (never overwritten later).
  for (const f of files.filter(n => /^M1000\.[a-z0-9]+$/i.test(n))) {
    const ext = f.split('.').pop();
    if (files.includes('M1000_before.' + ext)) continue;
    const j = await api('FileAction', { action: 'move', what: 'ivr2:/' + f, target: 'ivr2:/M1000_before.' + ext });
    st.keptOld = (st.keptOld || []).concat(f + (j?.responseStatus === 'OK' ? ' -> M1000_before.' + ext : ' (not kept: ' + String(j?.message || '').slice(0, 60) + ')'));
  }
  // Another greeting form (mp3 etc.) would play instead of the new wav: moved aside too.
  for (const f of (await rootFiles() || []).filter(n => /^M1000\.(?!wav$)[a-z0-9]+$/i.test(n)))
    await api('FileAction', { action: 'delete', what: 'ivr2:/' + f });
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'M1000.wav');
  const u = new URL(API + '/UploadFile');
  for (const [k, v] of Object.entries({ token: token(), path: 'ivr2:/M1000.wav', convertAudio: '1', autoNumbering: 'false' })) u.searchParams.set(k, v);
  const r = await fetch(u, { method: 'POST', body: form, signal: AbortSignal.timeout(120000) });
  const j = await r.json().catch(() => null);
  if (j?.responseStatus !== 'OK') throw new Error('greeting upload: ' + String(j?.message || r.status).slice(0, 100));
  await putText(MARK, hash);
  st.greeting = 'uploaded';
}

async function setWhiteList(st) {
  const on = String(process.env.OWNER_ONLY_LINE || 'on').toLowerCase() !== 'off';
  if (on) {
    const want = whiteListText(OWNER_PHONE);
    if (norm(await getText('ivr2:/WhiteList.ini')) !== norm(want)) await putText('ivr2:/WhiteList.ini', want);
    // The list must be in place before the menu points at it.
    if (norm(await getText('ivr2:/WhiteList.ini')) !== norm(want)) throw new Error('white list not kept in Yemot');
  }
  const cur = await getText('ivr2:/ext.ini');
  if (cur === null) throw new Error('main menu settings not readable');
  if (!/^\s*type=menu\s*$/m.test(cur)) { st.whiteList = 'skipped: main menu is not type=menu'; return; }
  const want = withWhiteList(cur, on);
  if (norm(cur) !== norm(want)) {
    if (!(await getText('ivr2:/ext_before_owner_line.ini'))) await putText('ivr2:/ext_before_owner_line.ini', cur);
    await putText('ivr2:/ext.ini', want);
  }
  const now = await getText('ivr2:/ext.ini');
  st.whiteList = on ? (/^white_list=yes$/m.test(norm(now)) ? 'on' : 'NOT SET') : 'off';
}

export async function setupOwnerLine() {
  const st = { at: new Date().toISOString() };
  if (!token()) { st.error = 'no Yemot credentials'; Object.assign(ownerLineStatus, st); return st; }
  try { await setGreeting(st); } catch (e) { st.greetingError = String(e?.message || e).slice(0, 160); }
  try { await setWhiteList(st); } catch (e) { st.whiteListError = String(e?.message || e).slice(0, 160); }
  // What Yemot really holds now (read back).
  try {
    st.mainMenu = norm(await getText('ivr2:/ext.ini')).split('\n');
    st.list = norm(await getText('ivr2:/WhiteList.ini')).split('\n').map(x => x.replace(/\d(?=\d{4})/g, '*'));
    st.rootGreeting = (await rootFiles() || []).filter(n => /^M1000/i.test(n));
    st.ext0 = norm(await getText('ivr2:/0/ext.ini')).split('\n').filter(l => /^(type|title|api_link)=/.test(l)).map(l => l.replace(/api_link=.*/, 'api_link=(set)'));
  } catch (e) { st.readError = String(e?.message || e).slice(0, 120); }
  Object.assign(ownerLineStatus, st);
  log(JSON.stringify(st));
  return st;
}
