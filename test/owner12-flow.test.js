import test from 'node:test';
import assert from 'node:assert/strict';
import { owner12Flow, welcomeText, channelItems, unheard, answerKey, isNew, statusText, stepText, MENU_TEXT } from '../owner12-flow.js';

// A fake phone call: each read gets the next scripted answer; what was said is kept.
function fakeCall(answers) {
  const said = [];
  return { said, read: async (items, mode, opts) => {
    said.push({ text: items.map(i => i.data).join(' '), mode, opts });
    if (opts?.sec_wait === 1) return 'None'; // a message only (no key expected)
    if (!answers.length) { const e = new Error('hangup'); e.hangup = true; throw e; }
    const a = answers.shift(); if (a instanceof Error) throw a; return a;
  } };
}
function deps(store = [], extra = {}) {
  const added = [], heard = [];
  return { added, heard, items: t => [{ type: 'text', data: t }], isHangup: e => !!e?.hangup, log: () => {},
    requests: async () => store, addRequest: async (t, ch) => { added.push({ t, ch }); return 200 + added.length; },
    markHeard: async (id, k) => { heard.push(id); const r = store.find(x => x.id === id); if (r) r.heardKey = k; },
    transcribe: async () => 'תשלח לי מדריך לתכנות משחק מכוניות', ...extra };
}

test('the menu: nine keys and the star', () => {
  for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'כוכבית']) assert.match(MENU_TEXT, new RegExp('הקש ' + k));
});

test('on entering: how many new answers in each chat', () => {
  const rs = [{ id: 1, channel: 'claude', answer: 'a', answerAt: 't1' }, { id: 2, channel: 'claude', answer: 'b', answerAt: 't2' },
    { id: 3, channel: 'free', answer: 'c', answerAt: 't3' }, { id: 4, channel: 'sched' }];
  rs[1].heardKey = answerKey(rs[1]);
  assert.equal(unheard(rs, 'claude'), 1);
  assert.equal(welcomeText(rs), 'שלום דוד. יש לך תשובה חדשה אחת מצ׳אט קלוד, ותשובה חדשה אחת מהצ׳אט החינמי. ');
  assert.equal(welcomeText([]), 'שלום דוד. אין תשובות חדשות. ');
});

test('an answer is new again only when it reaches a later stage (17.12)', () => {
  const r = { id: 1, channel: 'claude', answer: 'so far', answerAt: 't1', status: 'in_progress' }; r.heardKey = answerKey(r);
  assert.equal(unheard([r], 'claude'), 0);
  r.answer = 'so far, more'; r.answerAt = 't2';
  assert.equal(unheard([r], 'claude'), 0, 'a progress update he already heard is not new');
  r.answer = 'finished'; r.status = 'done'; r.answerAt = 't3';
  assert.equal(unheard([r], 'claude'), 1, 'the finished answer is new');
  r.heardKey = answerKey(r);
  r.answer = 'finished again by a re-run'; r.answerAt = 't4';
  assert.equal(unheard([r], 'claude'), 0, 'a re-run of a finished answer is not new');
});

test('an older answer is not new after he heard a newer request, or the answer to his reply (17.12)', () => {
  const old = { id: 5, at: '2026-12-17T10:00:00Z', channel: 'free', text: 'a', answer: 'x', answerAt: '2026-12-17T10:05:00Z', status: 'in_progress', heardKey: 'v2:1' };
  const newer = { id: 6, at: '2026-12-17T11:00:00Z', channel: 'free', text: 'b', answer: 'y', answerAt: '2026-12-17T11:05:00Z', status: 'done', heardKey: 'v2:3', heardAt: '2026-12-17T12:00:00Z' };
  old.status = 'done'; old.answerAt = '2026-12-17T11:30:00Z';
  assert.equal(isNew(old, [old, newer]), false);
  old.answerAt = '2026-12-17T12:30:00Z';
  assert.equal(isNew(old, [old, newer]), true, 'finished after he last listened: new');
  const never = { id: 7, at: '2026-12-17T09:00:00Z', channel: 'free', text: 'c', answer: 'z', answerAt: '2026-12-17T09:10:00Z', status: 'done' };
  assert.equal(isNew(never, [never, newer]), true, 'an answer he never heard stays new');
  const reply = { id: 8, at: '2026-12-17T13:00:00Z', channel: 'free', text: 'תגובה לבקשה מספר 7 (ביקשתי...)', answer: 'r', answerAt: '2026-12-17T13:05:00Z', status: 'done', heardKey: 'v2:3', heardAt: '2026-12-17T13:10:00Z' };
  assert.equal(isNew(never, [never, reply]), false, 'he replied to it and heard the reply');
  const legacy = { id: 9, at: 'x', channel: 'claude', answer: 'q', answerAt: 't9', status: 'done', heardKey: 't1|5' };
  assert.equal(isNew(legacy, [legacy]), false, 'an answer heard in the old format is not new');
});

test('key 0: open requests, the steps so far and the keys quota', async () => {
  const now = Date.parse('2026-12-17T18:40:00Z');
  const rs = [{ id: 160, at: '2026-12-17T18:30:00Z', channel: 'free', text: 'בדיקה' }, { id: 150, at: '2026-12-17T10:00:00Z', channel: 'claude', text: 'x', answer: 'y', status: 'done' }];
  const runs = [{ ids: ['160'], at: '2026-12-17T18:39:30Z', min: 9, steps: ['20:31|start||3', '20:32|result|gemini:pool|exhausted', '20:33|engine|zen:muse|'], cmds: 7 }];
  const t = statusText(rs, runs, { at: '2026-12-17T18:39:00Z', keys: 14, allUsed: 5, partlyUsed: 3 }, now);
  assert.match(t, /יש בקשה אחת שבטיפול/); assert.match(t, /בקשה מספר 160 בצ׳אט החינמי/);
  assert.match(t, /הטיפול רץ עכשיו, 9 דקות/); assert.match(t, /נגמרה המכסה של כל המפתחות להיום/);
  assert.match(t, /התחיל לעבוד המנוע החינמי זן/); assert.match(t, /7 פקודות, ועוד לא נעשתה פעולה/);
  // 23.12: what really happened is read from the tools' own success lines
  assert.match(statusText(rs, [{ ...runs[0], did: ['20:35 נשמר בדרייב שלך: a.apk (3 מגה)'] }], null, now), /מה נעשה בפועל: בשעה 20:35, נשמר בדרייב שלך: a.apk/);
  assert.match(t, /יש 14 מפתחות/); assert.match(t, /עוד 9 מפתחות עובדים/);
  assert.ok(!/מספר 150/.test(t));
  assert.equal(stepText('21:00|done|gemini:pool|'), 'בשעה 21:00, התשובה נכתבה, על ידי ג׳מיני');
  // (the phone part runs on today's clock: the open request must be recent - it was dated 17.12 and the
  // test failed from the next day on)
  const recent = new Date(Date.now() - 10 * 60e3).toISOString();
  const rsNow = rs.map(r => r.id === 160 ? { ...r, at: recent } : r), runsNow = runs.map(r => ({ ...r, at: new Date(Date.now() - 30e3).toISOString() }));
  const d = deps(rsNow, { progress: async () => ({ runs: runsNow, quota: null }) }); const call = fakeCall(['0', '1', '3', '*']);
  await owner12Flow(call, d);
  assert.ok(call.said.some(s => /בקשה מספר 160/.test(s.text) && /להמשך הקש 1/.test(s.text)));
  assert.ok(call.said.some(s => /עוד אין מידע על המכסה/.test(s.text) && s.text.length < 800));
});

test('key 1: spoken request, read back, 1 sends it to the Claude chat', async () => {
  const d = deps(); const call = fakeCall(['1', 'rec.wav', '1', '*']);
  const r = await owner12Flow(call, d);
  assert.deepEqual(r, { exit: true });
  assert.deepEqual(d.added, [{ t: 'תשלח לי מדריך לתכנות משחק מכוניות', ch: 'claude' }]);
  assert.ok(call.said.some(s => /רשמתי: תשלח לי מדריך/.test(s.text)));
  assert.ok(call.said.some(s => /הבקשה מספר 201 עברה לצ׳אט קלוד/.test(s.text) && /במקש 3/.test(s.text)));
});

test('key 2 again: record again (2) then cancel (3) sends nothing', async () => {
  const d = deps(); const call = fakeCall(['4', 'a.wav', '2', 'b.wav', '3', '*']);
  await owner12Flow(call, d);
  assert.equal(d.added.length, 0);
  assert.ok(call.said.some(s => /ההודעה בוטלה/.test(s.text)));
});

test('key 5: typed request goes to the free chat; key 8 to the scheduled chat', async () => {
  const d = deps(); const call = fakeCall(['5', 'שלום עולם', '1', '8', 'בקשה מתוזמנת', '1', '*']);
  await owner12Flow(call, d);
  assert.deepEqual(d.added.map(a => a.ch), ['free', 'sched']);
  assert.equal(call.said.find(s => s.opts?.typing_playback_mode === 'HebrewKeyboard') ? 'ok' : 'no', 'ok');
  assert.ok(call.said.some(s => /פעם בשעה/.test(s.text)));
});

test('key 3: answers of the Claude chat only, newest first, marked heard; 4 replies in the same chat', async () => {
  const store = [{ id: 10, at: '2026-12-15T10:00:00Z', channel: 'claude', text: 'ישנה', answer: 'תשובה ישנה', answerAt: 'a', status: 'done' },
    { id: 11, at: '2026-12-15T11:00:00Z', channel: 'claude', text: 'חדשה', answer: 'תשובה חדשה', answerAt: 'b', status: 'done' },
    { id: 12, at: '2026-12-15T12:00:00Z', channel: 'free', text: 'חינם', answer: 'x', answerAt: 'c' }];
  const d = deps(store); const call = fakeCall(['3', '1', '4', '1', 'r.wav', '1', '*']);
  await owner12Flow(call, d);
  const first = call.said.find(s => /בקשה 1 מתוך 2/.test(s.text));
  assert.match(first.text, /מספר 11/); assert.match(first.text, /יש 2 תשובות חדשות/);
  assert.ok(!call.said.some(s => /מספר 12/.test(s.text)));
  assert.deepEqual(d.heard, [11, 10]);
  assert.equal(d.added[0].ch, 'claude');
  assert.match(d.added[0].t, /^תגובה לבקשה מספר 10 /);
});

test('hanging up anywhere ends quietly', async () => {
  const d = deps(); const call = fakeCall(['1']);
  assert.deepEqual(await owner12Flow(call, d), { hangup: true });
});

test('no key three times: back to the main menu', async () => {
  const d = deps(); const call = fakeCall(['None', 'None', 'None']);
  assert.deepEqual(await owner12Flow(call, d), { exit: true });
});

test('channelItems: old requests without a chat count as the Claude chat', () => {
  assert.deepEqual(channelItems([{ id: 1, at: '2026-01-01' }, { id: 2, channel: 'free', at: '2026-01-02' }], 'claude').map(r => r.id), [1]);
});

test('a long reading goes to the phone in pieces of at most ~1,200 letters (17.12)', async () => {
  const long = Array.from({ length: 60 }, (_, i) => 'משפט ארוך מספר ' + i + ' עם עוד כמה מילים').join('. ');
  const store = [{ id: 1, at: '2026-12-17T10:00:00Z', channel: 'claude', text: 'x', answer: long, answerAt: 'a', status: 'done' }];
  const d = deps(store); const call = fakeCall(['3', '3', '*']);
  await owner12Flow(call, d);
  const reads = call.said.filter(s => /משפט ארוך/.test(s.text));
  assert.ok(reads.length >= 2);
  assert.ok(reads.every(s => s.text.length <= 1250));
});

test('19.12: a stuck Gemini says it still has quota and that the work goes on from where it stopped', () => {
  assert.equal(stepText('19:00|result|gemini:pool|stuck'), 'בשעה 19:00, ג׳מיני נתקע באמצע העבודה, ועוד נשארה לו מכסה. העבודה ממשיכה מהמקום שבו עצר');
  assert.equal(stepText('19:00|result|gemini:pool|exhausted'), 'בשעה 19:00, ג׳מיני נגמרה המכסה של כל המפתחות להיום, והעבודה עוברת למנוע הבא וממשיכה מהמקום שבו עצר');
  assert.match(stepText('19:30|result|groq:x|toobig'), /גדולה מדי/);
});
