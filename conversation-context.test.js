import test from 'node:test';
import assert from 'node:assert/strict';
import { selectRelevantHistoryForTurn, resolvePendingLookupQuestion } from './conversation-context.js';

const lookup = q => /דיסקונט|סופר.?פארם|חנויות|שעות פתיחה|מספר טלפון/i.test(q);

test('short status follow-up reruns previous unanswered lookup', () => {
  const history = [
    { user: 'מה המספר של דיסקונט?', assistant: 'אני מיד בודק מה מספר הטלפון של דיסקונט ומביא לך אותו.' }
  ];
  assert.equal(resolvePendingLookupQuestion('נו, מצאת?', history, lookup), 'מה המספר של דיסקונט?');
});

test('follow-up keeps context from the current call', () => {
  const history = [
    { user: 'מה המספר של דיסקונט?', assistant: 'אני בודק.' },
    { user: 'נו, מצאת?', assistant: 'לא מצאתי עדיין.' }
  ];
  const text = selectRelevantHistoryForTurn('תמשיך', '', history);
  assert.match(text, /מה המספר של דיסקונט/);
  assert.match(text, /נו, מצאת/);
});

test('does not attach an unrelated new question to an old lookup', () => {
  const history = [{ user: 'מה המספר של דיסקונט?', assistant: 'אני בודק.' }];
  assert.equal(resolvePendingLookupQuestion('מה מזג האוויר מחר?', history, lookup), '');
});
// 7.12: the two tests that expected old calls' memory in every new turn were removed -
// the shared conversation-context.js now matches the main server (test/conversation-context.test.js):
// old calls only for real follow-ups or questions about earlier calls.
