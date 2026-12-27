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
const MARK = 'ivr2:/kinor-david-pure-speech.txt';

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
  // Owner, 19.12: remove the opening greeting file (M1000.wav) so the main menu
  // does not play a melody/greeting file, and relies purely on TTS/speech.
  const files = await rootFiles();
  if (!files) throw new Error('main menu folder not readable');
  // Owner, 20.12: the spoken opening is the text file M1000.tts (his key-by-key list): it stays.
  // Owner, 24.12: the opening is now a RECORDED male voice (M1000.wav, made by setMenuVoice) - a recorded
  // opening is kept; only a recording that is not ours (no voice marker) is taken away as before.
  if (String(process.env.YEMOT_LAYOUT || '').trim() === 'v2') { st.greeting = 'new system: the male-voice recording replaces the opening'; return; }
  if (await getText(VOICE_MARK)) { st.greeting = 'recorded male-voice opening kept'; return; }
  const melody = files.filter(n => /^M1000\./i.test(n) && !/\.tts$/i.test(n));
  if (melody.length) {
    for (const f of melody) {
      await api('FileAction', { action: 'delete', what: 'ivr2:/' + f });
    }
    st.greeting = 'removed M1000 for pure speech menu';
  } else {
    st.greeting = 'already clean (no M1000)';
  }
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

// 23.12 (owner: "narrate our new FULL main menu, the first thing heard when entering the system"):
// the spoken opening is the text file M1000.tts (19.12/20.12: speech only, no recorded file). It is
// written once, from the real extensions of the system and their titles, with 14 (listening with no ads)
// in it; the text that was there is kept once as M1000_before_claude.tts. Written only once (version
// file), so his own later changes to the text are never overwritten.
const MENU_DONE = '/var/lib/yemot-data/main-menu-text-v2.json'; // v2: "לה..." -> "ל..."
const KNOWN = { 0: 'לחיוג לכל מספר', 1: 'לעוזר החכם', 2: 'לשירים, סרטונים וחיפוש בכל האתרים', 3: 'לעוזרת החכמה', 4: 'ליוצר השירים', 5: 'לשידורים חיים', 7: 'לקבצים שלך', 11: 'לחדשות ולתוכניות', 12: 'לקו של בעל המערכת', 13: 'למיילים', 14: 'לשמיעת קבצים ללא פרסומות' };
const spokenKey = n => String(n).split('').join(' ');
export function menuText(exts) {
  const lines = exts.filter(e => e.n !== 'M').map(e => {
    let t = String(e.title || '').replace(/[<>\n\r]/g, ' ').trim();
    t = t ? (/^ל/.test(t) ? t : 'ל' + t.replace(/^ה(?=[\u05D0-\u05EA]{2})/, '')) : (KNOWN[e.n] || 'לשלוחה ' + e.n);
    return t + ' הקש ' + spokenKey(e.n) + '.';
  });
  return 'שלום וברכה, הגעתם למערכת. ' + lines.join(' ');
}
// Owner, 24.12: "a male-voice narration for the main menu - you make the sound file and upload it to
// Yemot as the opening", with his exact words. Edge's Hebrew male voice (Avri), uploaded as M1000.wav
// (Yemot converts it); the text opening M1000.tts is moved aside (kept as M1000_text.tts) so the
// recording is what plays. A marker file holds the text: when the text here changes, it is made again.
export const OPENING = 'שלום וברוכים הבאים לכינור דוד. לניתוב לכל מספר הקש 0. לעוזר האישי הקש 1. לחיפוש שירים וסרטונים הקש 2. לעוזרת האישית הקש 3. ליוצר השירים הקש 4. לשידורים חיים וחוזרים הקש 5. ללימוד הקש 6. לקבצים שהורדתי הקש 7. לחזרה למקום האחרון שהאזנתי הקש 8. לשידורי רדיו הקש 10. לעדכוני אונליין הקש 11. לבינה יוצרת ועושה הכל הקש 12. למייל הקש 13. להאזנה לשלוחה 11 ללא פרסומות הקש 14.';
// 27.12 (owner, new system): the narration of the NEW main menu, same male voice.
export const OPENING_V2 = 'שלום וברוכים הבאים לכינור דוד. לעוזר האישי הקש 1. לחיפוש שירים וסרטונים הקש 2. לעוזרת האישית הקש 3. ליוצר השירים הקש 4. לעדכונים אונליין, חדשות, שיעורי תורה ומוזיקה, הקש 5. למיילים הקש 6. להורדות שלי הקש 7. לחזרה למקום האחרון ששמעתי הקש 8. לניתוב לכל מספר הקש 10. להורדת שירים וסרטונים לימות או לדרייב הקש 11. לבינה המלאכותית שעושה הכל הקש 12.';
const openingText = () => String(process.env.YEMOT_LAYOUT || '').trim() === 'v2' ? OPENING_V2 : OPENING;
const VOICE_MARK = 'ivr2:/kinor-david-opening-voice.txt';
async function setMenuVoice(st) {
  if (String(process.env.MENU_VOICE || 'on').toLowerCase() === 'off') { st.menuVoice = 'off'; return; }
  if (String(await getText(VOICE_MARK) || '').trim() === openingText()) {
    const files = await rootFiles() || [];
    if (files.some(n => /^M1000\.(?:wav|mp3)$/i.test(n))) { st.menuVoice = 'recorded opening in place'; return; }
  }
  const { synthesize } = await import('./edge-tts.js');
  let mp3;
  for (let a = 0; a < 3 && !mp3; a++) { try { mp3 = await synthesize(openingText(), { voice: process.env.MENU_VOICE_NAME || 'he-IL-AvriNeural', rate: '-3%', timeoutMs: 120000 }); } catch (e) { if (a === 2) {
    // 27.12: the voice service did not answer - the same words as Yemot's own spoken text meanwhile, so the menu is never silent.
    if (String(process.env.YEMOT_LAYOUT || '').trim() === 'v2' && norm(await getText('ivr2:/M1000.tts')) !== norm(openingText())) await putText('ivr2:/M1000.tts', openingText());
    throw e; } await new Promise(r => setTimeout(r, 5000)); } }
  const u = new URL(API + '/UploadFile');
  u.searchParams.set('token', token()); u.searchParams.set('path', 'ivr2:/M1000.wav');
  u.searchParams.set('convertAudio', '1'); u.searchParams.set('autoNumbering', 'false');
  const form = new FormData();
  form.append('file', new Blob([mp3], { type: 'audio/mpeg' }), 'M1000.mp3');
  const j = await (await fetch(u, { method: 'POST', body: form, signal: AbortSignal.timeout(90000) })).json().catch(() => null);
  if (j?.responseStatus !== 'OK') throw new Error('opening upload: ' + JSON.stringify(j).slice(0, 160));
  const files = await rootFiles() || [];
  if (!files.some(n => /^M1000\.wav$/i.test(n))) throw new Error('the recorded opening is not in Yemot after the upload');
  // The text opening moves aside, so Yemot plays the recording.
  const tts = await getText('ivr2:/M1000.tts');
  if (tts !== null) { await putText('ivr2:/M1000_text.tts', tts); await api('FileAction', { action: 'delete', what: 'ivr2:/M1000.tts' }); }
  await putText(VOICE_MARK, openingText());
  st.menuVoice = 'recorded male-voice opening uploaded (' + Math.round(mp3.length / 1024) + ' KB)';
}

async function setMenuText(st) {
  if (String(process.env.MAIN_MENU_TEXT || 'on').toLowerCase() === 'off') { st.menuText = 'off: the main menu narration stays the system default (27.12)'; return; }
  if (await getText(VOICE_MARK)) { st.menuText = 'not used: the opening is the recorded male voice (24.12)'; return; }
  try { if (JSON.parse(readFileSync(MENU_DONE, 'utf8'))?.done) { st.menuText = 'already written'; return; } } catch {}
  const j = await api('GetIVR2Dir', { path: 'ivr2:/' });
  if (j?.responseStatus !== 'OK') throw new Error('main menu folder not readable');
  const nums = (j.dirs || j.folders || []).map(d => String(d?.name ?? d?.fileName ?? '')).filter(n => /^\d{1,2}$/.test(n)).map(Number).sort((a, b) => a - b);
  if (!nums.includes(14)) { st.menuText = 'waiting: no extension 14 yet'; return; }
  const exts = [];
  for (const n of nums) {
    const ini = norm(await getText('ivr2:/' + n + '/ext.ini'));
    if (/^white_list=yes$/m.test(ini) && n !== 12 && n !== 13 && n !== 0) { /* a closed one still appears */ }
    exts.push({ n, title: (ini.match(/^title=(.*)$/m) || [])[1] || '' });
  }
  const text = menuText(exts);
  const cur = await getText('ivr2:/M1000.tts');
  if (cur && !(await getText('ivr2:/M1000_before_claude.tts'))) await putText('ivr2:/M1000_before_claude.tts', cur);
  await putText('ivr2:/M1000.tts', text);
  if (norm(await getText('ivr2:/M1000.tts')) !== norm(text)) throw new Error('menu text not kept in Yemot');
  const { writeFileSync, mkdirSync } = await import('node:fs');
  mkdirSync('/var/lib/yemot-data', { recursive: true }); writeFileSync(MENU_DONE, JSON.stringify({ done: true, at: new Date().toISOString(), text }));
  st.menuText = 'written: ' + text.slice(0, 300);
}

let voiceRetries = 0;
export async function setupOwnerLine() {
  const st = { at: new Date().toISOString() };
  if (!token()) { st.error = 'no Yemot credentials'; Object.assign(ownerLineStatus, st); return st; }
  try { await setGreeting(st); } catch (e) { st.greetingError = String(e?.message || e).slice(0, 160); }
  try { await setWhiteList(st); } catch (e) { st.whiteListError = String(e?.message || e).slice(0, 160); }
  try { await setMenuVoice(st); } catch (e) { st.menuVoiceError = String(e?.message || e).slice(0, 160); }
  // 27.12: a failed recording is tried again in 5 minutes (a few times), not only after 6 hours.
  if (st.menuVoiceError && voiceRetries++ < 6) setTimeout(() => setupOwnerLine().catch(() => {}), 5 * 60e3).unref?.(); else if (!st.menuVoiceError) voiceRetries = 0;
  try { await setMenuText(st); } catch (e) { st.menuTextError = String(e?.message || e).slice(0, 160); }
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
