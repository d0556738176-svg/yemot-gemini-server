import test from 'node:test';
import assert from 'node:assert/strict';
import { chatNotes, unheard, answerText, channelItems, welcomeText } from '../owner12-flow.js';
test("29.12: an update from the Claude chat is heard with Claude's answers, once as new, newest first", () => {
  const items = [{ id: 'c13', at: '2026-12-09T18:05:00Z', text: 'ישן' }, { id: 'c14', at: '2026-12-29T19:00:00Z', text: 'התיקיות מוכנות' }];
  const req = [{ id: 5, at: '2026-12-29T10:00:00Z', text: 'x', answer: 'y', status: 'done', channel: 'claude', heardKey: 'v2:3', heardAt: '2026-12-29T11:00:00Z' }];
  const all = [...req, ...chatNotes(items)];
  assert.equal(all.length, 2); assert.equal(unheard(all, 'claude'), 1); assert.match(welcomeText(all), /תשובה חדשה אחת/);
  const first = channelItems(all, 'claude')[0]; assert.equal(first.id, 'c14');
  assert.match(answerText(first, 0, 2), /עדכון מהצ׳אט.*התיקיות מוכנות/);
  assert.equal(unheard([...req, ...chatNotes(items, ['c14'])], 'claude'), 0);
});
