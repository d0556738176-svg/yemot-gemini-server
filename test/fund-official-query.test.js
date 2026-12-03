import test from 'node:test';
import assert from 'node:assert/strict';
import { fundOfficialQuery } from '../ext3-brain.js';
test('fund official-site query', () => {
  assert.match(fundOfficialQuery('מרפאה כללית', 'רמות דוד', 'קרית גת'), /^site:clalit\.co\.il מרפאה רמות דוד קרית גת/);
  assert.equal(fundOfficialQuery('רמי לוי', '', 'בית שמש'), '');
  assert.equal(fundOfficialQuery('בית מרקחת כללית', '', 'אשדוד', 'בית מרקחת כללית'), '');
});
