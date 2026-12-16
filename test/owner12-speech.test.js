// 9.12 (owner): extension 12 keys 4, 5 and 9 said "error in reading" -
// Claude's answers hold marks Yemot cannot read. Only letters, digits,
// spaces and pauses may reach the phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { branch1SpeechItems } from '../branch1-reliability.js';

const src = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
const grab = n => { const i = src.indexOf('function ' + n + '('); let d = 0; for (let k = src.indexOf('{', i); ; k++) { if (src[k] === '{') d++; if (src[k] === '}' && !--d) return src.slice(i, k + 1); } };
const f = new Function('branch1SpeechItems', grab('sanitizeForYemot') + grab('owner12Safe') + grab('owner12Items') + grab('owner12Said') + ';return {owner12Items,owner12Said};')(branch1SpeechItems);

test('extension 12 text reaches the phone with letters, digits and pauses only', () => {
  const t = "בקשה מספר 81: התרעה (11/1/1), ו-ffmpeg \"תקוע\"; 9:00-19:00 = 50% & <x> [y] {z} | a.b מהצ'אט.";
  const said = f.owner12Items(t).map(x => x.data).join(' ');
  assert.equal(said.match(/[^\p{L}\p{N}\s,?!]/gu), null, said);
  assert.match(said, /9 עד 19/);
  assert.match(said, /צאט/);
});

test('the note the server adds before a message is not read back', () => {
  assert.equal(f.owner12Said("הודעה לצ'אט המתוזמן (מקש 8, התשובה נשמעת במקש 5; דוד מבקש טיפול מלא כמו בצ'אט: לבדוק, לתקן במערכת, לאמת בשרת החי ולדווח): תבדוק את שלוחה 5"), 'תבדוק את שלוחה 5');
  assert.equal(f.owner12Said("הודעה לצ'אט (מקש 7, דוד מבקש טיפול מלא): שלום"), 'שלום');
  assert.equal(f.owner12Said('בקשה רגילה'), 'בקשה רגילה');
});

test('Gemini keeps its sound and sentences are not cut in the middle', () => {
  assert.match(f.owner12Items("מכסת ג׳מיני נגמרה").map(x => x.data).join(' '), /גימיני/);
  const long = Array.from({ length: 12 }, (_, i) => 'זה משפט מספר ' + i + ' והוא די ארוך כדי למלא את הפריט').join('. ') + '.';
  const items = f.owner12Items(long).map(x => x.data);
  assert.ok(items.length > 1);
  for (const it of items) assert.ok(it.length <= 400 && !/\s(?:ו|ש)?$/.test(it) && /הפריט$/.test(it), it);
});
