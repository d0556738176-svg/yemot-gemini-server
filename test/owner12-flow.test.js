import test from 'node:test';
import assert from 'node:assert/strict';
import { owner12Flow, welcomeText, channelItems, unheard, answerKey, MENU_TEXT } from '../owner12-flow.js';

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

test('an updated answer counts as new again', () => {
  const r = { id: 1, channel: 'claude', answer: 'first', answerAt: 't1' }; r.heardKey = answerKey(r);
  assert.equal(unheard([r], 'claude'), 0);
  r.answer = 'first, and now finished'; r.answerAt = 't2';
  assert.equal(unheard([r], 'claude'), 1);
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
