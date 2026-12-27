#!/usr/bin/env node
// 21.12 (owner: "the requests I gave the free engine yesterday were not done as they should be").
// Requests 180-194: the engine said "done / checked / works" for the main menu greeting, extension 4's
// "error in reading" and extension 2's search, while on the phone nothing had changed - it never
// listened to the extension the way the phone does. This tool makes a simulated call to ANY extension
// (not 12) of his live system, exactly as Yemot calls it, and prints what the caller would HEAR, with
// the problems Yemot itself would hit (text its voice can not read, empty prompts, errors).
//
//   node tools/owner12-call.mjs <extension path, e.g. 4 or 2/1, "/" = the main menu> [key presses...]
//   e.g. node tools/owner12-call.mjs 4 1        (open extension 4, then press 1)
//        node tools/owner12-call.mjs /          (what the main menu plays)
// Each key press answers the next question the extension asks. Use "rec" for a recording question
// (it can not be simulated - the call stops there and says so). A TYPED question (Yemot's Hebrew
// keyboard) gets the text itself: node tools/owner12-call.mjs 2 5 "שיר לחנוכה" 1 - Yemot sends the
// typed Hebrew as the value. "wait:30" waits 30 seconds before the next answer (a search that runs).
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const OWNER_PHONE = '0556738176';
let LINE = '0772297781'; // 27.12: the NEW Yemot system's number (the old 0772296638 is refused by the server on purpose); read live below
const here = dirname(fileURLToPath(import.meta.url));

// Characters Yemot's voice reads. Anything else in a "t-" text can make it say "שגיאה בהקראה":
// the '¶' sentence marker of request 188 was such a character; '.' separates items, '=' '&' ','
// are command syntax inside a read.
export function unreadable(text) {
  const bad = new Set();
  for (const ch of String(text)) if (!/[\p{Script=Hebrew}A-Za-z0-9 ,\-'"?!:;()\u05be\u05f3\u05f4%+/]/u.test(ch)) bad.add(ch);
  return [...bad];
}

// One Yemot answer "id_list_message=t-..&read=t-...=NAME,..&go_to_folder=.." -> what is heard.
export function parseResponse(body) {
  const out = { said: [], files: [], read: null, goTo: null, hangup: false, problems: [], raw: String(body || '').trim() };
  if (!out.raw) { out.problems.push('the extension answered NOTHING (Yemot plays an error / hangs up)'); return out; }
  for (const part of out.raw.split('&')) {
    const eq = part.indexOf('='); if (eq < 0) { if (/hangup/i.test(part)) out.hangup = true; continue; }
    const key = part.slice(0, eq).trim(), val = part.slice(eq + 1);
    const items = s => s.split('.').filter(Boolean).map(x => x.trim());
    if (/^id_list_message$/i.test(key)) for (const it of items(val)) take(it);
    else if (/^read$/i.test(key)) {
      const [prompt, ...rest] = val.split('=');
      for (const it of items(prompt)) take(it);
      const spec = (rest.join('=') || '').split(',');
      const all = rest.join('=');
      out.read = { name: spec[0], kind: /record/i.test(all) ? 'record' : /HebrewKeyboard|EnglishKeyboard|Keyboard/i.test(all) ? 'typed text' : /voice|stt/i.test(spec[2] || '') ? 'speech' : 'digits' };
    } else if (/^go_to_folder$/i.test(key)) out.goTo = val;
    else if (/^hangup$/i.test(key)) out.hangup = true;
  }
  function take(it) {
    const m = it.match(/^([a-z]+)-(.*)$/i);
    if (!m) { out.said.push(it); return; }
    const [, type, v] = m;
    if (/^t$/i.test(type)) {
      if (!v.trim()) out.problems.push('an EMPTY text item (Yemot says "שגיאה בהקראה")');
      const bad = unreadable(v); if (bad.length) out.problems.push(`text Yemot's voice can NOT read (${bad.map(c => JSON.stringify(c)).join(' ')}) in: "${v.slice(0, 80)}"`);
      out.said.push(v);
    } else if (/^[fs]$/i.test(type)) out.files.push(v);
    else if (/^[dn]$/i.test(type)) out.said.push(v);
    else out.said.push(it);
  }
  if (/error|שגיאה/i.test(out.raw) && !out.said.length) out.problems.push('the answer looks like an error: ' + out.raw.slice(0, 120));
  return out;
}

export function iniValue(ini, key) {
  const m = String(ini || '').match(new RegExp('^\\s*' + key + '\\s*=\\s*(.*)$', 'mi'));
  return m ? m[1].trim() : '';
}

function yemot(cmd, params) {
  const out = execFileSync('bash', [join(here, 'owner12-tool.sh'), 'yemot', JSON.stringify({ cmd, params })], { encoding: 'utf8', maxBuffer: 20 << 20, env: { ...process.env, OWNER12_SHORT: '' } });
  try { return JSON.parse(out.trim().split('\n').pop()); } catch { return { raw: out }; }
}
const textOf = r => r?.contents ?? r?.data?.contents ?? r?.result?.contents ?? r?.text ?? '';

async function main() {
  const [pathArg = '', ...keys] = process.argv.slice(2);
  const path = pathArg.replace(/^\/+|\/+$/g, '');
  if (path === '12' || path.startsWith('12/')) { console.log('Extension 12 is his private line - never simulated.'); process.exit(2); }
  try { appendFileSync('/tmp/owner12-toollog', `${Math.floor(Date.now() / 1000)} CALL ${path || '/'}${keys.length ? ' keys:' + keys.join('|').replace(/\s+/g, '_').slice(0, 80) : ''}\n`); } catch {}
  try { const u = String(yemot('GetSession', {}).username || '').replace(/\D/g, ''); if (u.length >= 9) LINE = u; } catch {}
  const where = path ? `ivr2:/${path}/` : 'ivr2:/';
  const ini = textOf(yemot('GetTextFile', { what: where + 'ext.ini' }));
  console.log(`=== simulated call to ${path ? 'extension ' + path : 'the MAIN MENU'} (as the phone hears it)`);
  console.log(`ext.ini: ${String(ini).replace(/\s*\n\s*/g, ' | ').slice(0, 400) || '(none)'}`);
  const type = iniValue(ini, 'type');
  let problems = 0;
  if (type !== 'api') {
    // a menu / playfile extension: what Yemot plays are its message files (M1000 = the opening message)
    const dir = yemot('GetIVR2Dir', { path: path ? `ivr2:/${path}` : 'ivr2:/' });
    const files = (dir.files || dir.data?.files || []).map(f => f.name || f.fileName || f).filter(Boolean);
    console.log(`type: ${type || '(not set - a menu)'}; files: ${files.join(', ') || '(none)'}`);
    const msgs = files.filter(n => /^M\d+\.(tts|wav|mp3|ogg)$/i.test(n)).sort();
    if (!msgs.length) { console.log('PROBLEM: no message file (M1000.tts / .wav) - the caller hears no opening message'); problems++; }
    for (const n of msgs) {
      if (/\.tts$/i.test(n)) {
        const t = textOf(yemot('GetTextFile', { what: where + n }));
        console.log(`${n} (spoken text): "${String(t).trim()}"`);
        if (!String(t).trim()) { console.log(`PROBLEM: ${n} is empty`); problems++; }
        const bad = unreadable(String(t).replace(/[.,]/g, ' ')); if (bad.length) { console.log(`PROBLEM: ${n} has characters the voice can not read: ${bad.join(' ')}`); problems++; }
      } else console.log(`${n}: a recorded sound file (played as is)`);
    }
    const tts = msgs.find(n => /^M1000\.tts$/i.test(n)), snd = msgs.find(n => /^M1000\.(wav|mp3|ogg)$/i.test(n));
    if (tts && snd) console.log('NOTE: both M1000.tts and a M1000 sound file exist - Yemot plays the sound file, not the text.');
    console.log(problems ? `RESULT: ${problems} problem(s) found` : 'RESULT: no problem found');
    process.exit(problems ? 1 : 0);
  }
  let link = iniValue(ini, 'api_link');
  if (!link) { console.log('PROBLEM: type=api without api_link'); process.exit(1); }
  const id = 'sim' + Date.now().toString(36);
  const vals = { ApiCallId: id, ApiYFCallId: id, ApiDID: LINE, ApiRealDID: LINE, ApiPhone: OWNER_PHONE, ApiEnterID: OWNER_PHONE, ApiExtension: path, ApiTime: String(Math.floor(Date.now() / 1000)) };
  for (let i = 0; i < 20; i++) { const add = iniValue(ini, `api_add_${i}`); if (add.includes('=')) { const [k, ...v] = add.split('='); vals[k.trim()] = v.join('=').trim(); } }
  let step = 0, pending = null;
  for (;;) {
    const url = new URL(link); for (const [k, v] of Object.entries(vals)) url.searchParams.set(k, v);
    let body = '', status = 0;
    try { const r = await fetch(url, { signal: AbortSignal.timeout(90000) }); status = r.status; body = await r.text(); }
    catch (e) { console.log(`PROBLEM: the server did not answer (${String(e?.message || e).slice(0, 100)})`); process.exit(1); }
    const p = parseResponse(body);
    console.log(`--- step ${step}${pending ? ` (after pressing ${pending})` : ''}: HTTP ${status}`);
    if (p.said.length) console.log('heard: ' + p.said.join(' / '));
    if (p.files.length) console.log('sound files: ' + p.files.join(', '));
    if (p.goTo) console.log('goes to: ' + p.goTo);
    if (p.hangup) console.log('hangs up');
    for (const x of p.problems) { console.log('PROBLEM: ' + x); problems++; }
    // 23.12: what was heard goes into the run's tool log, so the "done" check can see it
    try { appendFileSync('/tmp/owner12-toollog', `${Math.floor(Date.now() / 1000)} HEARD ${path || '/'} ${[...p.said, ...p.problems].join(' / ').replace(/\s+/g, ' ').slice(0, 300)}\n`); } catch {}
    if (status >= 400) { console.log(`PROBLEM: HTTP ${status}`); problems++; }
    if (!p.read || step >= keys.length) {
      if (p.read) console.log(`waits for: ${p.read.kind === 'record' ? 'a recording' : p.read.kind === 'speech' ? 'speech' : p.read.kind === 'typed text' ? 'TYPED TEXT (give the Hebrew text itself as the next answer)' : 'a key press'} (${p.read.name})`);
      break;
    }
    let k = keys[step++];
    while (/^wait:\d+$/i.test(k || '')) { const sec = Math.min(300, Number(k.split(':')[1])); console.log(`(waiting ${sec} seconds)`); await new Promise(r => setTimeout(r, sec * 1000)); k = keys[step++]; }
    if (k === undefined) break;
    if (/^rec/i.test(k) || p.read.kind === 'record') { console.log('a recording is asked here - a simulated call can not record; stop.'); break; }
    vals[p.read.name] = k; pending = k;
  }
  console.log(problems ? `RESULT: ${problems} problem(s) found` : 'RESULT: no problem found');
  process.exit(problems ? 1 : 0);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
