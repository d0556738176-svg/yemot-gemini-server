// 15.12 (owner): extension 13 - new mails counted since his last visit, inbox /
// outbox, 6 links a page (7 = the page before, never an item), the mail's
// details, saving the sender, and a document read page by page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'm13d-'));
process.env.GMAIL_CONFIG_FILE = join(dir, 'gmail.json');
process.env.MAIL13_STATE_FILE = join(dir, 'state.json');
writeFileSync(process.env.GMAIL_CONFIG_FILE, JSON.stringify({ scriptUrl: 'https://script.test/exec', scriptKey: 'k' }));
writeFileSync(process.env.MAIL13_STATE_FILE, JSON.stringify({ mark: 1700000000000 }));
const ops = [];
const links = Array.from({ length: 8 }, (_, i) => '<a href="https://site' + (i + 1) + '.example/page">קישור מספר ' + (i + 1) + '</a>').join('');
globalThis.fetch = async (url, o) => {
  const b = JSON.parse(o.body); ops.push(b);
  const reply = {
    count: { n: 2 },
    list: { ids: ['m1'], more: false },
    get: { id: 'm1', threadId: 't1', from: 'דני כהן <dani@example.com>', to: 'd0556738176@gmail.com', replyTo: '', subject: 'שלום', date: 1797333768000, unread: false, spam: false, text: 'גוף המייל', html: links, atts: [] },
    contacts: { contacts: [] },
  }[b.op] || { ok: 1 };
  return { ok: true, status: 200, json: async () => reply };
};
const { createMailHandler, pagedScreens } = await import('../mail-ext13.js');
class Exit extends Error {}
function fakeCall(keys) {
  const said = [];
  return { said, read: async (msg) => { said.push(msg.map(m => m.data).join(' ')); if (!keys.length) throw new Exit(); return keys.shift(); },
    id_list_message() {}, go_to_folder() { throw new Exit(); } };
}
const opened = [];
const handler = createMailHandler({ ownerPhone: '1', getCallerNumber: () => '1', sanitize: s => s,
  speechItems: t => [{ type: 'text', data: t }], isHangup: () => false, ExitError: Exit, geminiKeys: () => [], geminiModels: () => [],
  fetchLink: async u => { opened.push(u); return { title: 'דף', text: 'טקסט הדף' }; } });

test('15.12 opening: new mails since the newest one heard; key 0 = inbox', async () => {
  const c = fakeCall(['0', '1', '0']);
  await assert.rejects(handler(c), Exit);
  assert.match(c.said[0], /הגיעו לך 2 מיילים חדשים/);
  assert.match(c.said[0], /לדואר נכנס ולדואר יוצא הקש 0/);
  assert.ok(ops.find(o => o.op === 'count' && /after:1700000000\b/.test(o.q)));
  assert.ok(ops.find(o => o.op === 'list' && o.q === 'in:inbox'));
  // the mail heard moves the mark to its own time
  assert.equal(JSON.parse(readFileSync(process.env.MAIL13_STATE_FILE, 'utf8')).mark, 1797333768000);
});

test('15.12 links: 6 a page; on page 2 key 1 is the 7th link; 7 goes back a page', async () => {
  opened.length = 0;
  const c = fakeCall(['2', '8', '9', '7', '9', '1']);
  await assert.rejects(handler(c), Exit);
  const lists = c.said.filter(t => /קישור מספר/.test(t));
  assert.match(lists[0], /6, קישור לאתר site6 נקודה example, קישור מספר 6 לעוד הקש 9/);
  assert.doesNotMatch(lists[0], /קישור מספר 7/);
  assert.match(lists[1], /^1, קישור לאתר site7/);
  assert.match(lists[2], /יש 8 קישורים 1, קישור לאתר site1/); // 7 = the page before
  assert.deepEqual(opened, ['https://site7.example/page']);
});

test('15.12 details (5 then 7) and saving the sender (5 then 8)', async () => {
  const c = fakeCall(['2', '5', '7', 'None', '5', '8', '1']);
  await assert.rejects(handler(c), Exit);
  const all = c.said.join('\n');
  assert.match(all, /פרטי המייל מאת דני כהן, מהכתובת/);
  assert.match(all, /נשלח יום/);
  assert.match(all, /לשמור את דני כהן/);
  assert.match(all, /דני כהן נשמר באנשי הקשר שלך/);
  assert.equal(JSON.parse(readFileSync(process.env.MAIL13_STATE_FILE, 'utf8')).contacts[0].emails[0], 'dani@example.com');
});

test('15.12 a paged document: every page starts a screen', () => {
  const { screens, starts } = pagedScreens('עמוד 1.\nא\nב\nעמוד 2.\n' + Array.from({ length: 12 }, (_, i) => 'שורה ' + i).join('\n') + '\nעמוד 3.\nסוף');
  assert.deepEqual(starts, [0, 1, 3]);
  assert.match(screens[3], /^עמוד 3\./);
});

test('newspaper page: column lines joined, pointed text marked for re-reading', async () => {
  const { cleanPdfPage, badPdfText } = await import('../mail-attachments.js');
  const t = cleanPdfPage('כותרת קצרה\nראש הממשלה איזנקוט מוכיח יותר ויותר\nשהוא תואם, רק בלי הטעויות. עוד לפני\nשחלף שבוע.');
  assert.equal(t, 'כותרת קצרה\nראש הממשלה איזנקוט מוכיח יותר ויותר שהוא תואם, רק בלי הטעויות. עוד לפני שחלף שבוע.');
  assert.equal(badPdfText('smo|v ~iophr ix mmr '.repeat(60)), true);
  assert.equal(badPdfText('ֵמ ַה ִנ ְּבזֶה '.repeat(40)), true);
  assert.equal(badPdfText('טקסט רגיל לגמרי '.repeat(40)), false);
});
