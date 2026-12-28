// 23.12 (owner: "שגיאה בהקראה" in extensions 1, 3 and others): one gate for
// every text item that reaches Yemot from this server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { yemotSpeakableText, yemotSafeItems, guardYemotCalls } from '../yemot-speakable.js';
import { unreadable } from '../tools/owner12-call.mjs';

const quiet = { log: { warn() {} } };
const samples = [
  'מצאתי לך את הפרק 🎵 עושים היסטוריה ¶ מהערוץ של Ran Levi ✔ ★',
  'הטמפרטורה 25° • מחיר €10 ₪5 $3 × 2 = 6 ~ ^ ` @ # * _ [ ] { } < > \\',
  'שָׁלוֹם עֲלֵיכֶם, מָה שְׁלוֹמְךָ? ה־4 בפברואר – 2027 — «מבזק» „ציטוט“',
  'цена 100, 中文测试, عربى, café naïve, Ελληνικά',
  'י״ג בטבת תשפ״ז, ר׳ משה: 15:20, 50% ו-12.5 +3 1/2',
  '', '   ', '¶ ¶', '🔥🔥🔥', '...',
];

test('every text item is readable by the voice, never empty', () => {
  for (const s of samples) {
    const items = yemotSafeItems([{ type: 'text', data: s }], quiet);
    assert.ok(items.length >= 1, s);
    for (const it of items) {
      assert.equal(it.type, 'text');
      assert.ok(it.data.trim(), 'empty item for ' + JSON.stringify(s));
      assert.deepEqual(unreadable(it.data.replace(/[.,]/g, ' ')), [], it.data);
      assert.ok(!it.data.includes('¶'));
      assert.ok(it.data.length <= 400);
    }
  }
});

test('Hebrew, numbers and the words stay as they were', () => {
  assert.equal(yemotSpeakableText('השעה בישראל עכשיו 15:20').text, 'השעה בישראל עכשיו 15:20');
  assert.equal(yemotSpeakableText('שָׁלוֹם עֲלֵיכֶם').text, 'שלום עליכם');
  assert.equal(yemotSpeakableText('25° חם').text, '25 מעלות חם');
  assert.match(yemotSpeakableText('מהערוץ של Ran Levi 🎵').text, /^מהערוץ של Ran Levi$/);
  assert.equal(yemotSpeakableText('לשיחה בדיבור הקש 1, להקלדה הקש 2').text, 'לשיחה בדיבור הקש 1, להקלדה הקש 2');
});

test('files, numbers and other items pass untouched; a long text is split', () => {
  const items = yemotSafeItems([{ type: 'file', data: 'ivr2:/3/media/x' }, { type: 'number', data: 5 }, { type: 'text', data: 'מילה '.repeat(300) }], quiet);
  assert.deepEqual(items[0], { type: 'file', data: 'ivr2:/3/media/x' });
  assert.deepEqual(items[1], { type: 'number', data: 5 });
  assert.ok(items.length >= 5);
});

test('the gate sits on yemot-router2\'s own Call: what Yemot receives is clean', async () => {
  const { YemotRouter } = await import('yemot-router2');
  const express = (await import('express')).default;
  const app = express();
  const router = YemotRouter({ printLog: false, defaults: { removeInvalidChars: true } });
  let sent = '';
  router.get('/t', call => { guardYemotCalls(call, quiet); return call.id_list_message([{ type: 'text', data: 'שלום 🎵 עולם ¶ Ran Levi = ✔' }, { type: 'text', data: '🔥' }]); });
  app.use(router);
  const srv = app.listen(0); const port = srv.address().port;
  try {
    const r = await fetch(`http://127.0.0.1:${port}/t?ApiPhone=1&ApiDID=2&ApiExtension=1&ApiCallId=abc`);
    sent = await r.text();
  } finally { srv.close(); }
  assert.match(sent, /id_list_message=t-שלום עולם, Ran Levi/);
  assert.ok(!/[🎵✔🔥¶=]/u.test(sent.replace(/^id_list_message=/, '')), sent);
});

test('every Yemot route of the server goes through the gate', () => {
  const s = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const routes = [...s.matchAll(/^router\.get\('([^']+)',\s*(.*)$/gm)];
  assert.ok(routes.length >= 8);
  for (const [, path, rest] of routes) {
    const body = s.slice(s.indexOf("router.get('" + path + "'"), s.indexOf("router.get('" + path + "'") + 200);
    assert.ok(/^speakable\(/.test(rest) || /guardYemotCalls\(call\)/.test(body), path + ' has no gate');
  }
});

test('28.12: no character the router throws on reaches Yemot (period, quotes, & |)', async () => {
  const { yemotSpeakableText } = await import('../yemot-speakable.js');
  const { text } = yemotSpeakableText('אירעה תקלה זמנית בחיפוש ביוטיוב. נא לנסות שוב "כן" & דני\'s | 3.5');
  assert.doesNotMatch(text, /[.\-"'&|]/);
  assert.match(text, /ביוטיוב, נא לנסות שוב/);
});
