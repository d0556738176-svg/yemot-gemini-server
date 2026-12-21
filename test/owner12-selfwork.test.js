import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseResponse, unreadable, iniValue } from '../tools/owner12-call.mjs';
import { extensionsIn, verifyReadBack, requestWeight } from '../owner12-backup.js';

test('21.12: the simulated call hears what the phone hears and the problems Yemot hits', () => {
  const ok = parseResponse('read=t-ליצירת שיר הקש 1, לשמיעת שירים הקש 2=Choice,no,1,1,7,No,yes,no');
  assert.deepEqual(ok.said, ['ליצירת שיר הקש 1, לשמיעת שירים הקש 2']);
  assert.equal(ok.read.name, 'Choice'); assert.equal(ok.problems.length, 0);
  // request 188: the sentence marker made every prompt "שגיאה בהקראה"
  const bad = parseResponse('id_list_message=t-ברוכים הבאים ¶ ליצירת שיר הקש 1');
  assert.ok(bad.problems.some(p => /can NOT read/.test(p) && p.includes('¶')));
  assert.ok(parseResponse('').problems.length > 0);
  assert.ok(parseResponse('id_list_message=t-.go_to_folder=/').problems.length >= 0);
  assert.deepEqual(unreadable('שלום, מה שלומך? 1-2'), []); assert.deepEqual(unreadable('א ¶ ב'), ['¶']);
  assert.equal(iniValue('type=api\napi_link=https://x/y\n', 'api_link'), 'https://x/y');
});

test('21.12: extensions named in a request, in digits or in words', () => {
  assert.deepEqual(extensionsIn('בשלוחה 4 יש שגיאה בהקראה').sort(), ['4']);
  assert.deepEqual(extensionsIn('בדקתי את שלוחה ארבע'), ['4']);
  assert.deepEqual(extensionsIn('תשנה את הקריינות של התפריט ראשי'), ['/']);
  assert.deepEqual(extensionsIn('בשלוחה 12 בצאט'), []);
  assert.deepEqual(extensionsIn('שלוחה 2/1 החיפוש'), ['2/1']);
});

test('21.12: "done" about an extension needs a simulated call after the change; "deployed" needs a change', () => {
  const req = { requests: [{ id: 188, text: 'בשלוחה 4 אני שומע רק שגיאה בהקראה תתקן' }, { id: 192, text: 'בשלוחה 2 בחיפוש מכל האתרים' }] };
  const after = { answers: { 188: { status: 'done', text: 'מצאתי את התקלה ותיקנתי אותה, השלוחה עונה תקין' }, 192: { status: 'done', text: 'תיקנתי, הבדיקות האוטומטיות עברו והשינוי עלה לשרת החי' } } };
  // nothing done at all (requests 188/192 yesterday)
  let r = verifyReadBack({ answers: {} }, after, '', req, false);
  assert.deepEqual(r.downgraded.sort(), ['188', '192']);
  assert.match(r.answers.answers[188].text, /לא האזנתי לשלוחה 4/);
  assert.match(r.answers.answers[192].text, /לא נמצא שום שינוי/);
  // a Yemot change, read back, and a simulated call afterwards: done stays done
  r = verifyReadBack({ answers: {} }, { answers: { 188: after.answers[188] } }, '1 UploadTextFile\n2 GetTextFile\n3 CALL 4', req, false);
  assert.deepEqual(r.downgraded, []);
  // a call only BEFORE the change does not count
  r = verifyReadBack({ answers: {} }, { answers: { 188: after.answers[188] } }, '1 CALL 4\n2 UploadTextFile\n3 GetTextFile', req, false);
  assert.deepEqual(r.downgraded, ['188']);
  // code pushed (a branch moved) and the extension called: done
  r = verifyReadBack({ answers: {} }, { answers: { 192: after.answers[192] } }, '1 CALL 2 keys:5|שיר|1', req, true);
  assert.deepEqual(r.downgraded, []);
});

test('21.12: a request to change something in his system is never a "light" quick question (request 180)', () => {
  assert.equal(requestWeight(['תשנה את הקריינות של התפריט ראשי']), 'heavy');
  assert.equal(requestWeight(['למה לא עשית את מה שביקשתי']), 'heavy');
  assert.equal(requestWeight(['מה מזג האוויר מחר']), 'light');
});

test('21.12: the engine keeps its guards - its self-fixes may not remove them', () => {
  const tool = readFileSync('tools/owner12-tool.sh', 'utf8'), run = readFileSync('tools/owner12-backup-run.sh', 'utf8');
  const rules = readFileSync('.github/owner12-selfwork.md', 'utf8'), main = readFileSync('.github/owner12-prompt.md', 'utf8');
  assert.match(tool, /is not written in any of his requests/);        // the mail-address guard
  assert.match(run, /owner12-backup\.js" verify/);                     // the "done" checks
  assert.match(run, /::add-mask::/);                                    // keys hidden
  assert.match(rules, /NEVER weaken, delete or work around/);
  assert.match(main, /extension 12 stays open ONLY to his own number 0556738176/);
});

test('21.12: a search inside an extension needs a call that went in, not only the opening menu (request 198)', () => {
  const req = { requests: [{ id: 192, text: 'בשלוחה 2 בחיפוש מכל האתרים שיביא קודם תוצאות מהאתרים' }] };
  const after = { answers: { 192: { status: 'done', text: 'בדקתי, תוצאות האתרים מוצגות ראשונות' } } };
  assert.deepEqual(verifyReadBack({ answers: {} }, after, '1 CALL 2', req, false).downgraded, ['192']);
  assert.deepEqual(verifyReadBack({ answers: {} }, after, '1 CALL 2 keys:5|שיר|wait:40|1', req, false).downgraded, []);
});

test('21.12: the check touches only this run\'s own requests (answer 199 of the Claude chat was marked)', () => {
  const req = { requests: [{ id: 199, text: 'בשלוחה 4 ובתפריט הראשי' }, { id: 200, text: 'בשלוחה 2 חיפוש' }] };
  const after = { answers: { 199: { status: 'done', text: 'עדכון: תיקנתי ובדקתי' }, 200: { status: 'done', text: 'תיקנתי' } } };
  const r = verifyReadBack({ answers: {} }, after, '', req, false, ['200']);
  assert.deepEqual(r.downgraded, ['200']); assert.equal(r.answers.answers[199].status, 'done');
  assert.match(verifyReadBack({ answers: {} }, { answers: { 199: after.answers[199] } }, '', req).answers.answers[199].text, /לשלוחה 4 ולתפריט הראשי/);
});
