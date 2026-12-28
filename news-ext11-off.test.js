import test from 'node:test';
import assert from 'node:assert/strict';
import * as N from './news-ext11.js';
// Owner: 11/1 (with the frozen 11/1/2), 11/2, 11/3 music and 11/4 Channel 12's site updates work; 11/5 (other news) is off since 28.12 (owner, request 283); the rest are off.
test('extension 11: topics 1-6 work (6 = Owsim Historia, owner 202); the rest are off', () => {
  assert.deepEqual(N.menuTopics(), ['1', '2', '3', '4', '6']);
  for (const t of ['T2', 'L6']) assert.ok(N.topicOff(t));
  assert.ok(!N.topicOff('1') && !N.topicOff('2') && !N.topicOff('3') && !N.topicOff('6'));
  assert.deepEqual(N.childTopics('2'), ['2']);
});
