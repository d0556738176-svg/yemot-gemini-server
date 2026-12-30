import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fullHebrewText, docxOf, gapsOf, paragraphs, needsHebrew, clock } from './full-transcript.js';

const say = (text, from) => text.split(' ').map((w, i) => ({ word: w, punctuated_word: w, start: from + i * 0.5, end: from + i * 0.5 + 0.4 }));
const quiet = { info() {}, warn() {} };

test('a foreign video: all of it, also a stretch the first pass missed, comes out in Hebrew', async () => {
  const translate = async cues => ({ cues: cues.map(c => ({ ...c, text: 'תרגום של ' + c.text.split(' ').length + ' מילים.' })) });
  const r = await fullHebrewText('a', '/tmp', { log: quiet, deps: { length: async () => 100, clip: async () => {}, translate,
    transcribe: async () => ({ hebrew: false, language: 'en', words: [...say('hello there my good friends today.', 0), ...say('this is the end of the talk.', 90)] }),
    timed: async () => ({ tried: [{ words: say('the middle was missed the first time.', 5), conf: 0.9 }] }) } });
  assert.equal(r.filled, 7); assert.equal(r.missing, 0);
  assert.ok(r.lines.every(l => l.translated && /[א-ת]/.test(l.text)));
  assert.ok(r.lines.some(l => l.start > 5 && l.start < 20));
});
test('Hebrew speech keeps every word: a "correction" that shortens a line is refused; English inside it is translated', async () => {
  const translate = async (cues, { system }) => ({ cues: cues.map(c => ({ ...c, text: /מגיה/.test(system) ? 'קיצור' : 'שלום לכולם מהאולפן שלנו' })) });
  const r = await fullHebrewText('a', '/tmp', { log: quiet, deps: { length: async () => 12, clip: async () => {}, translate, timed: async () => null,
    transcribe: async () => ({ hebrew: true, language: 'he', words: [...say('ערב טוב לכל הצופים שלנו בבית.', 0), ...say('Hello everybody from our studio.', 6)] }) } });
  assert.equal(r.lines[0].text, 'ערב טוב לכל הצופים שלנו בבית.'); assert.equal(r.lines[0].translated, false);
  assert.equal(r.lines.at(-1).translated, true); assert.ok(!needsHebrew(r.lines.at(-1).text));
});
test('a translation that did not come is a failure to try again, never a file in English', async () => {
  await assert.rejects(fullHebrewText('a', '/tmp', { log: quiet, deps: { length: async () => 60, clip: async () => {}, timed: async () => null, translate: async cues => ({ cues }),
    transcribe: async () => ({ hebrew: false, language: 'en', words: Array.from({ length: 12 }, (_, i) => say('one more long line here now.', i * 5)).flat() }) } }), /not complete/);
});
test('gaps, times, paragraphs and the document', () => {
  assert.deepEqual(gapsOf([{ start: 30, end: 40 }], 70), [{ from: 0, to: 30 }, { from: 40, to: 70 }]);
  assert.equal(clock(3725), '01:02:05');
  assert.equal(paragraphs([{ start: 0, end: 2, text: 'א', translated: false }, { start: 2, end: 4, text: 'ב', translated: false }, { start: 4, end: 6, text: 'ג', translated: true }]).length, 2);
  const d = docxOf({ lines: [{ start: 0, end: 2, text: 'שלום <עולם> & עוד', translated: true }], hebrew: false, language: 'en', seconds: 2, last: 2, words: 3 }, { title: 'בדיקה' });
  assert.equal(d.readUInt32LE(0), 0x04034b50);
  const s = d.toString('utf8'); assert.match(s, /תורגם מאנגלית לעברית/); assert.match(s, /שלום &lt;עולם&gt; &amp; עוד/);
  if (process.env.DOCX_OUT) fs.writeFileSync(process.env.DOCX_OUT, d);
});
