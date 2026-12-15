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
  'לצ׳אט המתוזמן בדיבור הקש 7. בהקלדה הקש 8. לתשובות שלו הקש 9. לתפריט הראשי הקש כוכבית.';

const channelOf = r => (r && CHANNELS[r.channel]) ? r.channel : 'claude';
// The requests of one chat, newest first.
export function channelItems(requests, channel) {
  return (requests || []).filter(r => channelOf(r) === channel).slice().sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0) || b.id - a.id);
}
// "Not heard": an answer (or a newer version of it) he has not listened to.
export const answerKey = r => r.answer ? String(r.answerAt || '') + '|' + String(r.answer).length : '';
export function unheard(requests, channel) {
  return channelItems(requests, channel).filter(r => r.answer && r.heardKey !== answerKey(r)).length;
}
const count = (n, one, many) => n === 1 ? one : n + ' ' + many;
export function welcomeText(requests) {
  const parts = Object.keys(CHANNELS).map(c => [c, unheard(requests, c)]).filter(([, n]) => n > 0)
    .map(([c, n]) => count(n, 'תשובה חדשה אחת', 'תשובות חדשות') + ' מ' + CHANNELS[c].name);
  return parts.length ? 'שלום דוד. יש לך ' + parts.join(', ו') + '. ' : 'שלום דוד. אין תשובות חדשות. ';
}
function when(at) {
  try { return new Date(at).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
}
export function answerText(r, i, n) {
  const head = 'בקשה ' + (i + 1) + ' מתוך ' + n + ', מספר ' + r.id + (r.at ? ', מ ' + when(r.at) : '') + '. ביקשת: ' + String(r.said || r.text || '').slice(0, 260) + '. ';
  if (!r.answer) return head + 'עדיין בטיפול, התשובה תגיע לכאן.';
  const st = r.status === 'in_progress' ? 'עדיין בטיפול. עד עכשיו: ' : r.status === 'needs_confirmation' ? 'מחכה לאישור שלך: ' : 'התשובה: ';
  return head + st + r.answer;
}

export async function owner12Flow(call, d) {
  const key = async (text, allowed, wait = 8) => String(await call.read(d.items(text), 'tap',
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
    const list = channelItems(await d.requests(), channel);
    if (!list.length) { await say('אין עדיין בקשות ב' + CHANNELS[channel].name + '.'); return; }
    const fresh = list.filter(r => r.answer && r.heardKey !== answerKey(r)).length;
    let intro = (fresh ? 'יש ' + count(fresh, 'תשובה חדשה אחת', 'תשובות חדשות') + '. ' : '') + 'מהחדשה לישנה. ';
    for (let i = 0; i < list.length;) {
      const r = list[i];
      if (r.answer && r.heardKey !== answerKey(r)) await d.markHeard(r.id, answerKey(r)).catch(() => {});
      const k = await key(intro + answerText(r, i, list.length) + ' לבקשה הבאה הקש 1. לשמיעה חוזרת הקש 2. ' +
        (r.answer ? 'להגיב על התשובה הזאת הקש 4. ' : '') + 'לתפריט הקש 3.', ['1', '2', '3', '4', '*'], 10);
      intro = '';
      if (k === '3' || k === '*') return;
      if (k === '2') continue;
      if (k === '4' && r.answer) {
        const how = await key('להגיב בדיבור הקש 1. בהקלדה הקש 2.', ['1', '2', '*'], 8);
        const prefix = 'תגובה לבקשה מספר ' + r.id + ' (ביקשתי: "' + String(r.said || r.text || '').slice(0, 300) + '"; התשובה הייתה: "' + String(r.answer).slice(0, 600) + '"). התגובה שלי: ';
        if (how === '2') await type(channel, prefix); else if (how !== '*') await speak(channel, prefix);
        return;
      }
      i++;
    }
    await say('אלה כל הבקשות. חוזרים לתפריט.');
  }

  try {
    let first = true, empty = 0;
    while (true) {
      const k = await key((first ? welcomeText(await d.requests()) : '') + MENU_TEXT, ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*'], 8);
      first = false;
      if (k === '*') return { exit: true };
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
