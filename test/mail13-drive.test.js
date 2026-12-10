// 10.12: extension 13 key 8 (Drive) run as a whole call against a fake script,
// so a menu that breaks before it speaks is caught here and not on the phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'm13-'));
process.env.GMAIL_CONFIG_FILE = join(dir, 'gmail.json');
writeFileSync(process.env.GMAIL_CONFIG_FILE, JSON.stringify({ scriptUrl: 'https://script.test/exec', scriptKey: 'k' }));
const ops = [];
globalThis.fetch = async (url, o) => {
  const b = JSON.parse(o.body); ops.push(b.op);
  const reply = {
    count: { n: 3 },
    drecent: { files: [{ id: 'f1', name: 'חוזה_דירה.pdf', mime: 'application/pdf', size: 10, t: 2 }, { id: 'f2', name: 'שיעור.mp3', mime: 'audio/mpeg', size: 10, t: 1 }] },
    dlist: b.fid ? { name: 'מסמכים', folders: [], files: [{ id: 'f3', name: 'סיכום', mime: 'application/vnd.google-apps.document', t: 1 }] }
      : { name: '', folders: [{ id: 'd1', name: 'מסמכים', t: 5 }], files: [] },
  }[b.op] || { error: 'op' };
  return { ok: true, status: 200, json: async () => reply };
};
const { createMailHandler } = await import('../mail-ext13.js');
class Exit extends Error {}
function fakeCall(keys) {
  const said = [];
  return { said, read: async (msg) => { said.push(msg.map(m => m.data).join(' ')); if (!keys.length) throw new Exit(); return keys.shift(); },
    id_list_message() {}, go_to_folder() { throw new Exit(); } };
}
const handler = createMailHandler({ ownerPhone: '0556738176', getCallerNumber: () => '0556738176', sanitize: s => s,
  speechItems: t => [{ type: 'text', data: t }], isHangup: () => false, ExitError: Exit, geminiKeys: () => [], geminiModels: () => [] });

test('10.12 extension 13 key 8: recent Drive files and folders are read out', async () => {
  const c = fakeCall(['8', '1', '0', '2', '1']);
  await assert.rejects(handler(c), Exit);
  const all = c.said.join('\n');
  assert.match(all, /לגוגל דרייב שלך הקש 8/);
  assert.match(all, /הקבצים האחרונים 2 פריטים 1, מסמך פי די אף חוזה דירה 2, קובץ שמע שיעור/);
  assert.match(all, /הדרייב שלך פריט אחד 1, תיקייה מסמכים/);
  assert.match(all, /התיקייה מסמכים פריט אחד 1, מסמך גוגל סיכום/);
  assert.ok(ops.includes('drecent') && ops.filter(o => o === 'dlist').length === 2);
});
