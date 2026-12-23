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
  // 23.12: he asked for a change; "checked" alone is not enough - it must say it was already so
  assert.deepEqual(verifyReadBack({ answers: {} }, after, '1 CALL 2 keys:5|שיר|wait:40|1', req, false).downgraded, ['192']);
  const already = { answers: { 192: { status: 'done', text: 'בדקתי, תוצאות האתרים כבר היו מוצגות ראשונות' } } };
  assert.deepEqual(verifyReadBack({ answers: {} }, already, '1 CALL 2 keys:5|שיר|wait:40|1', req, false).downgraded, []);
});

test('21.12: the check touches only this run\'s own requests (answer 199 of the Claude chat was marked)', () => {
  const req = { requests: [{ id: 199, text: 'בשלוחה 4 ובתפריט הראשי' }, { id: 200, text: 'בשלוחה 2 חיפוש' }] };
  const after = { answers: { 199: { status: 'done', text: 'עדכון: תיקנתי ובדקתי' }, 200: { status: 'done', text: 'תיקנתי' } } };
  const r = verifyReadBack({ answers: {} }, after, '', req, false, ['200']);
  assert.deepEqual(r.downgraded, ['200']); assert.equal(r.answers.answers[199].status, 'done');
  assert.match(verifyReadBack({ answers: {} }, { answers: { 199: after.answers[199] } }, '', req).answers.answers[199].text, /לשלוחה 4 ולתפריט הראשי/);
});

test('23.12: "שלוחה 6" inside extension 11 is 11/6, and a call to 11/6 checks it (requests 219-222 reopened 57 times)', async () => {
  const { extensionsIn } = await import('../owner12-backup.js');
  assert.deepEqual(extensionsIn('האם משלוחה 11 בתוכה שלוחה 6 עושים היסטוריה').sort(), ['11', '11/6']);
  assert.deepEqual(extensionsIn('שלום וברכה הגעתם לעושים היסטוריה פתיחים'), []);
  const req = { requests: [{ id: 219, text: 'בשלוחה 11 תוסיף את שלוחה 6 בשם עושים היסטוריה' }] };
  const after = { answers: { 219: { status: 'done', text: 'הוספתי ובדקתי, הכול עובד' } } };
  assert.deepEqual(verifyReadBack({ answers: {} }, after, '1 CALL 11/6 keys:1', req, true).downgraded, []);
});

test('23.12: asked to change, nothing changed, "all fine" -> not done; an honest "I changed nothing because" is done', () => {
  const req = { requests: [{ id: 216, text: 'תתקן בכל הכוח את שלוחה 2 את המנוע שמוריד מיוטיוב' }] };
  const fine = { answers: { 216: { status: 'done', text: 'בדקתי, המנוע מוגדר נכון והכול תקין' } } };
  assert.deepEqual(verifyReadBack({ answers: {} }, fine, '1 CALL 2 keys:5|x|1', req, false).downgraded, ['216']);
  const honest = { answers: { 216: { status: 'done', text: 'בדקתי, לא שיניתי כלום כי ההורדה כבר ישירה מהשרת' } } };
  assert.deepEqual(verifyReadBack({ answers: {} }, honest, '1 CALL 2 keys:5|x|1', req, false).downgraded, []);
});

test('23.12: when the simulated call still says what he complained about, it is not done', () => {
  const req = { requests: [{ id: 215, text: 'בחיפוש מכל האתרים בשלוחה 2 הוא אומר לי בדיקת המדיה לא הסתיימה בזמן תתקן' }] };
  const after = { answers: { 215: { status: 'done', text: 'תיקנתי' } } };
  const log = '1 CALL 2 keys:5|x|wait:60|1\n2 HEARD 2 החיפוש מצא קישורים, אבל בדיקת המדיה לא הסתיימה בזמן';
  const r = verifyReadBack({ answers: {} }, after, log, req, true);
  assert.deepEqual(r.downgraded, ['215']); assert.match(r.answers.answers[215].text, /עדיין נשמע: בדיקת המדיה לא הסתיימה/);
});

test('23.12: "7 apps are in your Drive" with only 3 different files really saved there is not done (request 224)', () => {
  const req = { requests: [{ id: 224, text: 'תחפש 7 אפליקציות ותשלח לי' }] };
  const a = { answers: { 224: { status: 'done', text: 'הורדתי 7 אפליקציות. הקבצים הועלו בשלמותם לדרייב הפרטי שלך' } } };
  const log = '1 DRIVE 2048.apk\n2 DRIVE 2048.apk\n3 DRIVE Firefox.apk\n4 DRIVE Temple Run 2.apk';
  const r = verifyReadBack({ answers: {} }, a, log, req, false);
  assert.deepEqual(r.downgraded, ['224']); assert.match(r.answers.answers[224].text, /רק 3 קבצים שונים, ולא 7/);
  assert.deepEqual(verifyReadBack({ answers: {} }, a, log + '\n5 DRIVE a\n6 DRIVE b\n7 DRIVE c\n8 DRIVE d', req, false).downgraded, []);
});
