// Owner, 10.12: extension 12 key 6 - the morning report.
import test from 'node:test';
import assert from 'node:assert/strict';
import { composeReport, dueToday, israelDay } from '../morning-report.js';

const now = new Date('2026-12-10T04:05:00Z'); // 06:05 Israel
const ch = (key, title, o = {}) => ({ key, title, expected: 24, published: 24, short: [], missing: [], publishErrors: 0, filled: 0, filledSec: 0, recorder: 'recording', restarts: 0, ...o });
const news = { topics: [{ topic: '1', title: 'חדשות', files: 300, newToday: 40, minutesSinceNewest: 20 }, { topic: '2', title: 'תורה', files: 90, newToday: 0, minutesSinceNewest: 3000 }], queued: 2, failed: 0, gaveUp: 0 };

test('all good: one short report, nothing for the chat', () => {
  const r = composeReport({ ext2: { replays: [ch('1', 'ערוץ 12'), ch('2', 'ערוץ 13')], news, disk: { freeGB: 50, totalGB: 100 } }, ext1Ok: true, units: 400, owner12: { open: 0, unheard: 0 } }, now);
  assert.match(r.text, /דוח המערכת מהשעה 6 ו 5 דקות/);
  assert.match(r.text, /כל השרתים עובדים/);
  assert.match(r.text, /כל השעות של כל 2 הערוצים יצאו מלאות/);
  assert.match(r.text, /בחדשות 40 קבצים/);
  assert.match(r.text, /400 יחידות/);
  assert.match(r.text, /לא נמצאו תקלות/);
  assert.deepEqual(r.problems, []);
});

test('fixes made by itself are told; problems go to the chat', () => {
  const r = composeReport({ ext2: { replays: [ch('1', 'ערוץ 12', { filled: 5, filledSec: 420, restarts: 2, short: [{ id: '20261210-02', minutes: 52 }] }), ch('2', 'ערוץ 13', { missing: ['20261209-23'] })], news: { ...news, topics: [{ topic: '1', title: 'חדשות', newToday: 0, minutesSinceNewest: 500 }] }, youtubeRoute: { ways: [] } },
    ext1Ok: false, units: 12, rollbacks: [{ name: 'השרת הראשי', at: 'x', commit: 'abc' }], fixes: ['הגדרות כל השלוחות נכתבו מחדש'], owner12: { open: 1, unheard: 2 }, escalated: true }, now);
  for (const re of [/שרת שלוחה 1 לא עונה/, /חזרה לבד לגרסה התקינה/, /בערוץ 12: שעה אחת קצרה, בשעה 2, 52 דקות/, /בערוץ 13: שעה אחת לא עלתה, בשעה 23/, /5 חורים בהקלטות.*הושלמו.*7 דקות/, /הופעלו מחדש 2 פעמים/,
    /לא נכנס קובץ חדש כבר 8 שעות/, /יוטיוב חוסם/, /רק 12 יחידות/, /2 תשובות שלא שמעת/, /בקשה אחת שלך/, /הועבר לטיפול מלא של הצאט/]) assert.match(r.text, re);
  assert.ok(r.problems.length >= 5, r.problems.join('\n'));
  assert.ok(!r.problems.some(p => /short hours/.test(p)), 'one hour 52 minutes is reported, not escalated');
  assert.ok(r.problems.some(p => /hours not published 20261209-23/.test(p)));
});

test('extension 2 down: said, and given to the chat', () => {
  const r = composeReport({ ext2: null, ext1Ok: true }, now);
  assert.match(r.text, /שרת שלוחה 2.*לא עונה/);
  assert.equal(r.problems.length, 1);
});

test('once a day from 06:00 Israel, also after a power cut later in the day', () => {
  assert.equal(israelDay(now).day, '2026-12-10');
  assert.equal(dueToday(null, new Date('2026-12-10T03:50:00Z')), false); // 05:50
  assert.equal(dueToday(null, now), true);
  assert.equal(dueToday('2026-12-10T04:01:00Z', now), false);
  assert.equal(dueToday('2026-12-09T04:01:00Z', new Date('2026-12-10T10:00:00Z')), true);
});

test('extension 2 busy but alive: not called down, nothing given to the chat', () => {
  const r = composeReport({ ext2: { busy: true }, ext1Ok: true }, now);
  assert.doesNotMatch(r.text, /לא עונה/);
  assert.match(r.text, /עמוס/);
  assert.equal(r.problems.length, 0);
});
