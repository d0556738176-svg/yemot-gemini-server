// Extension 12, rebuilt (owner, 15.12): his own line to the system, three
// chats with three keys each:
//   1 Claude chat, speaking     2 Claude chat, typing     3 Claude's answers
//   4 free chat, speaking       5 free chat, typing       6 the free chat's answers
//   7 scheduled chat, speaking  8 scheduled chat, typing  9 the scheduled chat's answers
//   * back to the main menu
// On entering he hears how many answers he has not heard yet, per chat.
// Answers play newest first; each one: 1 next, 2 again, 4 reply (spoken or
// typed, goes to the same chat), 3 or * back to this menu.
// Everything the server owns is passed in (deps), so this file is tested
// with a fake call (test/owner12-flow.test.js).

export const CHANNELS = {
  claude: { name: 'צ׳אט קלוד', to: 'לצ׳אט קלוד', keys: ['1', '2', '3'] },
  free: { name: 'הצ׳אט החינמי', to: 'לצ׳אט החינמי', keys: ['4', '5', '6'] },
  sched: { name: 'הצ׳אט המתוזמן', to: 'לצ׳אט המתוזמן', keys: ['7', '8', '9'] },
};
export const KEY_ACTION = {
  1: ['claude', 'speak'], 2: ['claude', 'type'], 3: ['claude', 'answers'],
  4: ['free', 'speak'], 5: ['free', 'type'], 6: ['free', 'answers'],
  7: ['sched', 'speak'], 8: ['sched', 'type'], 9: ['sched', 'answers'],
};
export const MENU_TEXT = 'לצ׳אט קלוד בדיבור הקש 1. בהקלדה הקש 2. לתשובות של קלוד הקש 3. ' +
  'לצ׳אט החינמי בדיבור הקש 4. בהקלדה הקש 5. לתשובות שלו הקש 6. ' +
  'לצ׳אט המתוזמן בדיבור הקש 7. בהקלדה הקש 8. לתשובות שלו הקש 9. ' +
  'למצב הבקשות שבטיפול, מה נעשה בהן עד עכשיו, ומצב המכסה של המפתחות, הקש 0. לתפריט הראשי הקש כוכבית.';

const channelOf = r => (r && CHANNELS[r.channel]) ? r.channel : 'claude';
// The requests of one chat, newest first.
export function channelItems(requests, channel) {
  return (requests || []).filter(r => channelOf(r) === channel).slice().sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0) || b.id - a.id);
}
// "Not heard" (17.12, owner: "it says I have new answers, but I already heard a newer one"):
// an answer is new only when it reached a later stage than the one he heard (in handling ->
// waiting for him -> finished). A re-run that rewrites a finished answer, or a progress
// update he already heard, is not new again. An answer he heard once is not new again
// either after he has heard a newer request of the same chat, and a request he replied to
// (key 4) counts as heard once he heard the answer to his reply.
const STAGE = r => r.status === 'in_progress' ? 1 : r.status === 'needs_confirmation' ? 2 : 3;
export const answerKey = r => r.answer ? 'v2:' + STAGE(r) : '';
const heardStage = r => { const k = String(r.heardKey || ''); if (!k) return 0; const m = /^v2:(\d)$/.exec(k); return m ? Number(m[1]) : 3; };
const t = x => Date.parse(x) || 0;
export function isNew(r, all = []) {
  if (!r || !r.answer) return false;
  if (STAGE(r) <= heardStage(r)) return false;
  const ch = channelOf(r);
  for (const x of all) {
    if (!x || x === r || x.id === r.id || channelOf(x) !== ch || !x.heardKey) continue;
    const reply = new RegExp('^תגובה לבקשה מספר ' + r.id + '\\D').test(String(x.text || x.said || ''));
    const heardAt = t(x.heardAt) || t(x.answerAt);
    if (reply && heardAt >= t(r.answerAt)) return false;
    if (heardStage(r) > 0 && t(x.at) > t(r.at) && heardAt >= t(r.answerAt)) return false;
  }
  return true;
}
export function unheard(requests, channel) {
  const all = requests || [];
  return channelItems(all, channel).filter(r => isNew(r, all)).length;
}
const count = (n, one, many) => n === 1 ? one : n + ' ' + many;
export function welcomeText(requests) {
  const parts = Object.keys(CHANNELS).map(c => [c, unheard(requests, c)]).filter(([, n]) => n > 0)
    .map(([c, n]) => count(n, 'תשובה חדשה אחת', 'תשובות חדשות') + ' מ' + CHANNELS[c].name);
  return parts.length ? 'שלום דוד. יש לך ' + parts.join(', ו') + '. ' : 'שלום דוד. אין תשובות חדשות. ';
}
// 29.12 (owner): the updates written to him from the Claude chat itself (chat.json) are heard with Claude's
// answers (key 3). Since the three chats were built (15.12) nothing played them. heardIds = the ones he heard.
export function chatNotes(items, heardIds = [], since = '2026-12-27T00:00:00Z') {
  return (items || []).filter(x => x?.id && x?.text && t(x.at) >= t(since))
    .map(x => ({ id: String(x.id), at: x.at, answerAt: x.at, text: 'עדכון מהצ׳אט', answer: String(x.text), status: 'done', channel: 'claude', note: true, heardKey: heardIds.map(String).includes(String(x.id)) ? 'v2:3' : '' }));
}
function when(at) {
  try { return new Date(at).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
}
export function answerText(r, i, n) {
  if (r.note) return (i + 1) + ' מתוך ' + n + '. עדכון מהצ׳אט' + (r.at ? ', מ ' + when(r.at) : '') + '. ' + r.answer;
  const head = 'בקשה ' + (i + 1) + ' מתוך ' + n + ', מספר ' + r.id + (r.at ? ', מ ' + when(r.at) : '') + '. ביקשת: ' + String(r.said || r.text || '').slice(0, 260) + '. ';
  if (!r.answer) return head + 'עדיין בטיפול, התשובה תגיע לכאן.';
  const st = r.status === 'in_progress' ? 'עדיין בטיפול. עד עכשיו: ' : r.status === 'needs_confirmation' ? 'מחכה לאישור שלך: ' : 'התשובה: ';
  return head + st + r.answer;
}

// Key 0 (owner, 17.12): where each open request stands, the steps done so far (from the run's
// own reports), and how many Gemini keys still have quota today.
const ENGINE_HE = e => {
  const [k, m] = String(e || '').split(':');
  const n = { quick: 'תשובה מהירה של ג׳מיני', gemini: 'ג׳מיני', nvidia: 'אנבידיה', zen: 'המנוע החינמי זן', groq: 'גרוק', mistral: 'מיסטרל',
    openrouter: 'אופן ראוטר', deepseek: 'דיפסיק', 'claude-api': 'קלוד בתשלום', keyfree: 'המנועים בלי מפתח של ג׳מיני' }[k];
  return n || (k ? 'מנוע ' + k : 'המנוע');
};
// 19.12 (owner, request 176: "key 0 said Gemini was not used up, the live steps said it was"): the
// steps now say the real reason (the run reads it from how the engine ended, not from words in its
// work), "Gemini with all the keys" is just "Gemini", and a stuck Gemini says that it still has
// quota and starts again from where it stopped.
const RESULT_HE = { ok: 'ענה', exhausted: 'נגמרה המכסה של כל המפתחות להיום', stopped: 'נעצר כי נתקע או שנגמר הזמן', failed: 'לא הצליח',
  notdone: 'כתב שסיים, אבל הבדיקה האוטומטית מצאה שזה לא באמת בוצע', continued: 'לא סיים בזמן שהוקצב, ולכן התחילה מיד ריצה נוספת שממשיכה מאותו מקום', stuck: 'נתקע באמצע העבודה', time: 'נגמר לו הזמן שהוקצב', ended: 'סיים בלי לכתוב תשובה', toobig: 'הבקשה גדולה מדי בשביל המסלול החינמי שלו',
  quota: 'נגמרה לו המכסה', auth: 'המפתח שלו נדחה', model: 'המודל לא זמין', other: 'לא הצליח' };
const GEMINI_GOES_ON = new Set(['stuck', 'time', 'ended', 'stopped', 'other', 'failed', 'notdone']);
export function stepText(line) {
  const [time, ev, eng, det] = String(line || '').split('|');
  const at = time ? 'בשעה ' + time + ', ' : '';
  if (ev === 'start') return at + 'הריצה התחילה';
  if (ev === 'engine') return at + 'התחיל לעבוד ' + ENGINE_HE(eng);
  if (ev === 'result') return at + ENGINE_HE(eng) + ' ' + (RESULT_HE[det] || 'סיים')
    + (/^gemini:/.test(eng) && GEMINI_GOES_ON.has(det) ? ', ועוד נשארה לו מכסה. העבודה ממשיכה מהמקום שבו עצר' : ', והעבודה עוברת למנוע הבא וממשיכה מהמקום שבו עצר');
  if (ev === 'done') return at + 'התשובה נכתבה, על ידי ' + ENGINE_HE(eng);
  if (ev === 'fail') return at + 'אף מנוע לא הצליח לענות. המערכת תנסה שוב מאוחר יותר';
  return '';
}
function ago(at, now) { const m = Math.round((now - (Date.parse(at) || now)) / 60000); return m < 1 ? 'עכשיו' : m === 1 ? 'לפני דקה' : m < 60 ? 'לפני ' + m + ' דקות' : (h => h === 1 ? 'לפני שעה' : h === 2 ? 'לפני שעתיים' : 'לפני ' + h + ' שעות')(Math.round(m / 60)); }
export function statusText(requests = [], runs = [], quota = null, now = Date.now()) { return statusParts(requests, runs, quota, now).join(' '); }
// Key 0 is heard in short parts (17.12, owner: "key 0 is silent" - one long reading of ~2,000 letters
// played nothing on the phone): the summary, one part per request, then the keys.
export function statusParts(requests = [], runs = [], quota = null, now = Date.now()) {
  // Short on the phone (17.12): open requests of the last day (or still without any answer, 3 days), at most 4.
  const age = r => now - (Date.parse(r.at) || 0);
  const open = (requests || []).filter(r => (!r.answer && age(r) < 3 * 24 * 3600e3) || ((r.status === 'in_progress' || r.status === 'needs_confirmation') && age(r) < 24 * 3600e3))
    .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0)).slice(0, 4);
  const parts = [];
  if (!open.length) parts.push('אין כרגע בקשות שבטיפול.');
  else parts.push(open.length === 1 ? 'יש בקשה אחת שבטיפול.' : 'יש ' + open.length + ' בקשות שבטיפול.');
  for (const r of open) {
    const ch = CHANNELS[channelOf(r)];
    let t = 'בקשה מספר ' + r.id + ' ב' + ch.name.replace(/^ה/, '') + ', נשלחה ' + ago(r.at, now) + ': ' + String(r.said || r.text || '').replace(/^תגובה לבקשה מספר (\d+)[\s\S]*התגובה שלי:\s*/, 'תגובה לבקשה $1: ').slice(0, 90) + '. ';
    const run = (runs || []).filter(x => (x.ids || []).map(String).includes(String(r.id))).sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))[0];
    if (r.status === 'needs_confirmation') t += 'היא מחכה לאישור שלך, שמע אותה במקש ' + ch.keys[2] + '. ';
    if (run) {
      const live = now - (Date.parse(run.at) || 0) < 3 * 60000;
      t += (live ? 'הטיפול רץ עכשיו, ' + (run.min || 0) + ' דקות מתחילתו. ' : 'הדיווח האחרון מהטיפול היה ' + ago(run.at, now) + '. ');
      const st = (run.steps || []).map(stepText).filter(Boolean);
      if (st.length) t += 'מה נעשה עד עכשיו: ' + st.join('. ') + '. ';
      // 23.12 19:48: what REALLY happened (from the tools' own success answers), not what it says it did.
      const did = (runs || []).filter(x => (x.ids || []).map(String).includes(String(r.id))).flatMap(x => x.did || []);
      if (did.length) t += 'מה נעשה בפועל: ' + [...new Set(did)].slice(-8).map(x => String(x).replace(/^(\d\d):(\d\d) /, 'בשעה $1:$2, ')).join('. ') + '. ';
      else if (run.cmds) t += 'המנוע הריץ עד עכשיו ' + run.cmds + ' פקודות, ועוד לא נעשתה פעולה בדרייב, במייל או בימות. ';
    } else if (r.status === 'in_progress' && r.answer) t += 'עדכון אחרון: ' + String(r.answer).slice(0, 220) + '. ';
    else if (!r.answer) t += channelOf(r) === 'sched' ? 'הצ׳אט המתוזמן מטפל בבקשות פעם בשעה. ' : 'עוד לא הגיע דיווח מהטיפול. ';
    parts.push(t);
  }
  if (quota && quota.keys) {
    const left = quota.keys - quota.allUsed;
    let q = 'מצב המפתחות של ג׳מיני, לפי הבדיקה ' + ago(quota.at, now) + ': יש ' + quota.keys + ' מפתחות. ';
    q += quota.allUsed ? 'ב' + (quota.allUsed === 1 ? 'מפתח אחד' : '־' + quota.allUsed + ' מפתחות') + ' נגמרה היום המכסה של כל המודלים. ' : 'באף מפתח לא נגמרה כל המכסה. ';
    if (quota.partlyUsed) q += 'ב' + (quota.partlyUsed === 1 ? 'מפתח אחד' : '־' + quota.partlyUsed + ' מפתחות') + ' נגמרה המכסה של חלק מהמודלים. ';
    q += left > 0 ? 'עוד ' + left + ' מפתחות עובדים. ' : 'כרגע אין מפתח עם מכסה, והמנוע עובר למנועים החינמיים האחרים. ';
    q += 'המכסה של ג׳מיני מתחדשת כל יום בעשר בבוקר, שעון ישראל.';
    parts.push(q);
  } else parts.push('עוד אין מידע על המכסה של המפתחות. הוא יגיע אחרי הבקשה הבאה לצ׳אט החינמי.');
  if (open.length) parts.splice(0, 2, parts[0] + ' ' + parts[1]);
  return parts.map(x => x.length > 1100 ? x.slice(0, 1100).replace(/\s+\S*$/, '') + '.' : x);
}

export async function owner12Flow(call, d) {
  // 17.12: a very long reading is sent to Yemot in pieces of up to ~1,200 letters (one long
  // reading of ~2,000 letters played silence on key 0); only the last piece waits for a key.
  const chunks = text => { const out = []; let rest = String(text || '');
    while (rest.length > 1200) { let cut = rest.lastIndexOf('. ', 1100); if (cut < 400) cut = rest.lastIndexOf(' ', 1100); if (cut < 400) cut = 1100; out.push(rest.slice(0, cut + 1)); rest = rest.slice(cut + 1); }
    out.push(rest); return out; };
  const key = async (text, allowed, wait = 8) => {
    const parts = chunks(text);
    for (const p of parts.slice(0, -1)) await call.read(d.items(p), 'tap', { max_digits: 1, min_digits: 1, sec_wait: 1, typing_playback_mode: 'No', allow_empty: true, empty_val: 'None', digits_allowed: ['1'], timeout: 10 * 60 * 1000 });
    return key1(parts[parts.length - 1], allowed, wait);
  };
  const key1 = async (text, allowed, wait = 8) => String(await call.read(d.items(text), 'tap',
    { max_digits: 1, min_digits: 1, sec_wait: wait, typing_playback_mode: 'No', allow_empty: true, empty_val: 'None', digits_allowed: allowed, timeout: 10 * 60 * 1000 }) || '').trim();
  const say = async text => { await key(text, ['1'], 1).catch(e => { if (d.isHangup(e)) throw e; }); };

  // A spoken message: recorded, written down, read back: 1 send, 2 record again, 3 cancel.
  async function speak(channel, prefix = '') {
    for (let attempt = 0; attempt < 3; attempt++) {
      const p = await call.read(d.items(attempt ? 'אמור שוב את ההודעה, ואחרי שתסיים הקש סולמית.' :
        'אמור עכשיו את ההודעה ' + CHANNELS[channel].to + ', כל מה שתרצה. אחרי שתסיים הקש סולמית.'), 'record',
        { min_length: 1, max_length: 600, no_confirm_menu: true, timeout: 15 * 60 * 1000 });
      if (!p || p === 'None') { await say('לא נקלטה הקלטה.'); continue; }
      let text = '';
      try { text = String(await d.transcribe(p) || '').trim(); } catch (e) { d.log('transcribe failed', String(e?.message || e).slice(0, 120)); }
      if (!text) { await say('לא הצלחתי להבין את ההקלטה.'); continue; }
      const k = await key('רשמתי: ' + text + '. לשליחה הקש 1. להקלטה מחדש הקש 2. לביטול הקש 3.', ['1', '2', '3', '*'], 7);
      if (k === '2') continue;
      if (k === '3' || k === '*') { await say('ההודעה בוטלה.'); return; }
      return send(channel, prefix + text);
    }
  }
  // A typed message (Yemot's Hebrew keyboard).
  async function type(channel, prefix = '') {
    for (let attempt = 0; attempt < 2; attempt++) {
      const t = String(await call.read(d.items('הקלד עכשיו את ההודעה ' + CHANNELS[channel].to + ', בעברית במקשי הטלפון, והקש סולמית אחרי כל אות. בסיום בחר במקש של סיום ההקלדה.'), 'tap',
        { min_digits: 1, max_digits: '', sec_wait: 120, typing_playback_mode: 'HebrewKeyboard', allow_empty: true, empty_val: 'None', timeout: 20 * 60 * 1000 }) || '').trim();
      if (!t || t === 'None' || /^[*#\s]*$/.test(t)) { await say('לא נקלטה הקלדה.'); continue; }
      const k = await key('הקלדת: ' + t + '. לשליחה הקש 1. להקלדה מחדש הקש 2. לביטול הקש 3.', ['1', '2', '3', '*'], 7);
      if (k === '2') { attempt--; continue; }
      if (k === '3' || k === '*') { await say('ההודעה בוטלה.'); return; }
      return send(channel, prefix + t);
    }
  }
  async function send(channel, text) {
    const id = await d.addRequest(text, channel);
    d.log('request', { id, channel });
    await say(id ? 'נשלח. הבקשה מספר ' + id + ' עברה ' + CHANNELS[channel].to + (channel === 'sched' ? ', שמטפל בבקשות פעם בשעה.' : ', והטיפול מתחיל עכשיו.') +
      ' התשובה תחכה לך במקש ' + CHANNELS[channel].keys[2] + '.' : 'לא הצלחתי לשמור את ההודעה. נסה שוב.');
  }
  async function answers(channel) {
    const all = await d.requests(), list = channelItems(all, channel);
    if (!list.length) { await say('אין עדיין בקשות ב' + CHANNELS[channel].name + '.'); return; }
    const fresh = list.filter(r => isNew(r, all)).length;
    let intro = (fresh ? 'יש ' + count(fresh, 'תשובה חדשה אחת', 'תשובות חדשות') + '. ' : '') + 'מהחדשה לישנה. ';
    for (let i = 0; i < list.length;) {
      const r = list[i];
      if (r.answer && STAGE(r) > heardStage(r)) { await d.markHeard(r.id, answerKey(r)).catch(() => {}); r.heardKey = answerKey(r); r.heardAt = new Date().toISOString(); }
      const k = await key(intro + answerText(r, i, list.length) + ' לבקשה הבאה הקש 1. לשמיעה חוזרת הקש 2. ' +
        (r.answer ? 'להגיב על התשובה הזאת הקש 4. ' : '') + 'לתפריט הקש 3.', ['1', '2', '3', '4', '*'], 10);
      intro = '';
      if (k === '3' || k === '*') return;
      if (k === '2') continue;
      if (k === '4' && r.answer) {
        const how = await key('להגיב בדיבור הקש 1. בהקלדה הקש 2.', ['1', '2', '*'], 8);
        const prefix = r.note ? 'תגובה לעדכון מהצ׳אט ("' + String(r.answer).slice(0, 600) + '"). התגובה שלי: ' : 'תגובה לבקשה מספר ' + r.id + ' (ביקשתי: "' + String(r.said || r.text || '').slice(0, 300) + '"; התשובה הייתה: "' + String(r.answer).slice(0, 600) + '"). התגובה שלי: ';
        if (how === '2') await type(channel, prefix); else if (how !== '*') await speak(channel, prefix);
        return;
      }
      i++;
    }
    await say('אלה כל הבקשות. חוזרים לתפריט.');
  }

  try {
    // 30.12 (owner): the server's work browser asks to be opened - he hears the number and presses 1.
    // Only a 1 opens it: silence, a star or a call that ends leave it closed.
    let ask = null; try { ask = await d.browserAsk?.(); } catch {}
    if (ask?.id && ask.code) {
      let k1 = 'None';
      for (let i = 0; i < 3 && !['1', '2', '*'].includes(k1); i++)
        k1 = await key('דפדפן העבודה מבקש אישור כניסה. המספר הוא: ' + String(ask.code).split('').join(', ') + '. אם זה בדיוק המספר שנכתב לך בצ׳אט, הקש 1 לאישור. אם לא ביקשת, או שהמספר שונה, הקש 2 לדחייה.', ['1', '2', '*'], 10);
      if (k1 === '1' || k1 === '2') {
        const done = await d.browserAnswer(ask.id, k1 === '1').catch(() => false);
        d.log('browser approval', { ok: k1 === '1', done });
        await say(!done ? 'הבקשה כבר לא בתוקף. צריך לבקש מספר חדש.' : k1 === '1' ? 'אושר. הדפדפן נפתח.' : 'הכניסה נדחתה.');
      }
    }
    let first = true, empty = 0;
    while (true) {
      const k = await key((first ? welcomeText(await d.requests()) : '') + MENU_TEXT, ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '*'], 8);
      first = false;
      if (k === '*') return { exit: true };
      if (k === '0') {
        let p = {}; try { p = (await d.progress?.()) || {}; } catch {}
        const parts = statusParts(await d.requests(), p.runs || [], p.quota || null);
        for (let i = 0; i < parts.length;) {
          const last = i === parts.length - 1;
          const k0 = await key(parts[i] + (last ? ' לשמיעה חוזרת הקש 2. לתפריט הקש 3.' : ' להמשך הקש 1. לשמיעה חוזרת הקש 2. לתפריט הקש 3.'), ['1', '2', '3', '*'], last ? 8 : 4);
          if (k0 === '3' || k0 === '*') break;
          if (k0 === '2') continue;
          if (last) break;
          i++;
        }
        empty = 0; continue;
      }
      const act = KEY_ACTION[k];
      if (!act) { if (++empty >= 3) return { exit: true }; continue; }
      empty = 0;
      d.log('menu', { key: k });
      if (act[1] === 'speak') await speak(act[0]);
      else if (act[1] === 'type') await type(act[0]);
      else await answers(act[0]);
    }
  } catch (e) {
    if (d.isHangup(e)) return { hangup: true };
    throw e;
  }
}

// 30.12: the request of the work browser (written by the ext2 app on this machine) and his answer.
const BROWSER_DIR = '/var/lib/yemot-data', BROWSER_MS = 5 * 60000;
export async function browserAsk(dir = BROWSER_DIR, now = Date.now()) {
  const { readFile } = await import('node:fs/promises');
  try {
    const a = JSON.parse(await readFile(dir + '/browser-ask.json', 'utf8'));
    return /^[a-f0-9]{64}$/.test(a.id) && /^\d{4}$/.test(a.code) && now - a.at < BROWSER_MS ? a : null;
  } catch { return null; }
}
export async function browserAnswer(id, ok, dir = BROWSER_DIR, now = Date.now()) {
  const a = await browserAsk(dir, now); if (!a || a.id !== id) return false; // replaced or late
  const { writeFile, rename } = await import('node:fs/promises');
  await writeFile(dir + '/browser-ok.json.new', JSON.stringify({ id, ok: ok === true, at: now }), { mode: 0o600 });
  await rename(dir + '/browser-ok.json.new', dir + '/browser-ok.json');
  return true;
}
