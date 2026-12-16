// 16.12 (owner): a JumboMail share in a mail - folders, files, and the next
// file going on by itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'm13j-'));
process.env.GMAIL_CONFIG_FILE = join(dir, 'gmail.json');
process.env.MAIL13_STATE_FILE = join(dir, 'state.json');
writeFileSync(process.env.GMAIL_CONFIG_FILE, JSON.stringify({ scriptUrl: 'https://script.test/exec', scriptKey: 'k' }));
writeFileSync(process.env.MAIL13_STATE_FILE, JSON.stringify({ mark: 1700000000000 }));
globalThis.fetch = async (url, o) => {
  const b = JSON.parse(o.body);
  const reply = {
    count: { n: 1 }, list: { ids: ['m1'], more: false },
    get: { id: 'm1', threadId: 't1', from: 'מייל מיוזיק <m@example.com>', to: 'd@example.com', replyTo: '', subject: 'מהדורה', date: 1797333768000, unread: false, spam: false, text: 'גוף', html: '<a href="https://www.jumbomail.me/he/gallery/726972557A653174506462464B3342347436653838673D3D">השירים</a>', atts: [] },
    contacts: { contacts: [] },
  }[b.op] || { ok: 1 };
  return { ok: true, status: 200, json: async () => reply };
};
const { createMailHandler } = await import('../mail-ext13.js');
class Exit extends Error {}
function fakeCall(keys) {
  const said = [];
  return { said, read: async msg => { said.push(msg.map(m => m.data).join(' ')); if (!keys.length) throw new Exit(); return keys.shift(); }, id_list_message() {}, go_to_folder() { throw new Exit(); } };
}
const asked = [];
const handler = createMailHandler({ ownerPhone: '1', getCallerNumber: () => '1', sanitize: s => s,
  speechItems: t => [{ type: 'text', data: t }], isHangup: () => false, ExitError: Exit, geminiKeys: () => [], geminiModels: () => [],
  fetchLink: async () => { throw new Error('no web page for JumboMail'); },
  jumboFiles: async () => ({ id: 'X', page: 'https://www.jumbomail.me/he/gallery/X', title: 'מהדורה 882', sender: 'מייל מיוזיק',
    folders: [{ id: 2, name: 'חדשות', count: 1 }, { id: 4, name: 'דפים', count: 2 }],
    files: [{ id: 11, name: 'קליפ.mp4', mime: 'video/mp4', folderId: 2, size: 9e6, seconds: 39 },
      { id: 21, name: 'הודעה.txt', mime: 'text/plain', folderId: 4, size: 20 }, { id: 22, name: 'שנייה.txt', mime: 'text/plain', folderId: 4, size: 20 }] }),
  jumboFile: async (page, f) => { asked.push(f.id); return Buffer.from('תוכן הקובץ ' + f.id); } });

test('16.12 JumboMail: folders, then files, the next file fetched ahead', async () => {
  const c = fakeCall(['2', '8', '3', '1']);
  await assert.rejects(handler(c), Exit);
  const all = c.said.join('\n');
  assert.match(all, /מבו מייל, מהדורה 882, מאת מייל מיוזיק יש 3 קבצים ב 2 תיקיות/);
  assert.match(all, /1, כל הקבצים, 3 קבצים 2, התיקייה חדשות, קובץ אחד 3, התיקייה דפים, 2 קבצים/);
  assert.match(all, /בתיקייה דפים יש 2 קבצים/);
  await new Promise(r => setTimeout(r, 50));
  assert.match(all, /תוכן הקובץ 21/);
  assert.ok(asked.includes(21) && asked.includes(22)); // the file opened and the next one fetched ahead
});
