import test from 'node:test';
import assert from 'node:assert/strict';
import * as N from './news-ext11.js';
test('extension 11: only topics 1, 2 and 3 (music updates) work; the rest are off', () => {
  assert.deepEqual(N.menuTopics(), ['1', '2', '3']);
  for (const t of ['T2', '4']) assert.ok(N.topicOff(t));
  assert.ok(!N.topicOff('1') && !N.topicOff('2') && !N.topicOff('3') && !N.topicOff('5'));
  assert.deepEqual(N.childTopics('2'), ['2']);
});
