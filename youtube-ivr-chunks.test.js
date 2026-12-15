import test from 'node:test';
import assert from 'node:assert/strict';
import { chunkTtsPieces, splitLongTtsPiece } from './youtube-ivr.js';

test('short result list stays in a single read group', () => {
  const groups = chunkTtsPieces(['1, שיר אחד, ערוץ א,', '2, שיר שני,', 'לבחירה הקש את מספר התוצאה.']);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0], ['1, שיר אחד, ערוץ א,', '2, שיר שני,', 'לבחירה הקש את מספר התוצאה.']);
});

test('long result page is split so each read stays under the char budget', () => {
  const pieces = Array.from({ length: 20 }, (_, i) => (i + 1) + ', כותרת ארוכה למדי לשיר מספר ' + (i + 1) + ', ערוץ לדוגמה,');
  const groups = chunkTtsPieces(pieces, { maxChars: 300, maxItems: 8 });
  assert.ok(groups.length > 1);
  for (const group of groups) {
    assert.ok(group.length <= 8);
    assert.ok(group.join(' ').length <= 300);
  }
  assert.deepEqual(groups.flat(), pieces);
});

test('maxItems caps the number of pieces per read even when they are short', () => {
  const pieces = Array.from({ length: 10 }, (_, i) => String(i + 1));
  const groups = chunkTtsPieces(pieces, { maxChars: 600, maxItems: 3 });
  assert.deepEqual(groups.map(g => g.length), [3, 3, 3, 1]);
});

test('empty pieces are dropped and empty input yields no reads', () => {
  assert.deepEqual(chunkTtsPieces([]), []);
  assert.deepEqual(chunkTtsPieces(['', '   ', null, 'טקסט']), [['טקסט']]);
});

test('a single over-long piece is split on word boundaries without breaking words', () => {
  const words = Array.from({ length: 40 }, (_, i) => 'מילה' + i);
  const text = words.join(' ');
  const parts = splitLongTtsPiece(text, 50);
  assert.ok(parts.length > 1);
  for (const part of parts) assert.ok(part.length <= 50);
  assert.deepEqual(parts.join(' ').split(' '), words);
});
