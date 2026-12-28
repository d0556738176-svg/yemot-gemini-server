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

test('10.12 links behind pictures in a newsletter, through a click-counting address, are found', async () => {
  const { mailLinks } = await import('../gmail-client.js');
  const html = '<p>שיר חדש</p><a href="https://click.news.example/c?u=1&amp;url=https%3A%2F%2Fdrive.google.com%2Ffile%2Fd%2F1AbCdEfGhIjKlMnOpQrStUvWxYz123%2Fview"><img src="x.jpg" alt="מכל הלב - שיר חדש"></a>'
    + '<a href="https://www.example.org/song">לשמיעה באתר</a><a href="https://news.example/unsubscribe?x=1">הסרה</a>';
  const L = mailLinks('', html);
  assert.equal(L.length, 2);
  assert.deepEqual([L[0].kind, L[0].driveId, L[0].image, L[0].label], ['drive', '1AbCdEfGhIjKlMnOpQrStUvWxYz123', true, 'מכל הלב - שיר חדש']);
  assert.deepEqual([L[1].kind, L[1].label, L[1].host], ['web', 'לשמיעה באתר', 'example.org']);
  // The real "music from the heart" mail: a Drive folder of another account (u/2) and JUMBOmail shares.
  const M = mailLinks('', '<a href="https://drive.google.com/drive/u/2/folders/11rmSok_0HbAM2AfX9UOFQ-FEOd-nXCr6">להורדה דרך גוגל-דרייב לחצו כאן</a><a href="https://www.jumbomail.me/j/PCc6jO1-NUmsajU">השירים של היום דרך גמבומייל לחצו כאן</a><a href="mailto:a@b.c">x</a>');
  assert.deepEqual(M.map(l => [l.kind, l.driveId, l.host]), [['drive', '11rmSok_0HbAM2AfX9UOFQ-FEOd-nXCr6', 'drive.google.com'], ['web', null, 'jumbomail.me']]);
});

test('10.12 links inside a PDF are found', async () => {
  const { pdfLinks } = await import('../mail-attachments.js');
  assert.deepEqual(pdfLinks(Buffer.from('<< /A << /S /URI /URI (https://drive.google.com/file/d/abc) >> >> /URI (mailto:x)')), ['https://drive.google.com/file/d/abc']);
});

test('10.12 a sound file plays at once in parts; 5 pauses and 5 goes on from the same place', async () => {
  const { execFileSync } = await import('node:child_process');
  const ffmpegPath = (await import('../ffmpeg-path.js')).default;
  const mp3 = join(dir, 'a.mp3');
  execFileSync(ffmpegPath, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=300', '-ac', '1', mp3]);
  const { readFileSync } = await import('node:fs');
  const data = readFileSync(mp3).toString('base64');
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, o) => {
    const b = JSON.parse(o.body);
    const reply = b.op === 'dlist' ? { name: '', folders: [], files: [{ id: 'aud1', name: 'שיעור.mp3', mime: 'audio/mpeg', size: 1, t: 1 }] }
      : b.op === 'dfile' ? { name: 'שיעור.mp3', mime: 'audio/mpeg', data } : b.op === 'count' ? { n: 0 } : { error: 'op' };
    return { ok: true, status: 200, json: async () => reply };
  };
  (await import('../gmail-client.js')).clearDriveCache();
  const ups = [];
  const h = createMailHandler({ ownerPhone: '1', getCallerNumber: () => '1', sanitize: s => s, speechItems: t => [{ type: 'text', data: t }], isHangup: () => false, ExitError: Exit,
    geminiKeys: () => [], geminiModels: () => [], ffmpegPath, trimMedia: async () => {}, // the resolved ffmpeg path above, not a bare 'ffmpeg' (not always on PATH)
    uploadToYemot: async (file, remote) => { const { statSync } = await import('node:fs'); ups.push([remote, statSync(file).size]); } });
  const keys = ['8', '2', '1'];
  const said = [];
  let playReads = 0;
  const c = { id_list_message() {}, go_to_folder() { throw new Exit(); }, read: async msg => {
    said.push(msg.map(m => m.type === 'file' ? '[' + m.data + ']' : m.data).join(' '));
    if (msg[0]?.type === 'file') { playReads++; if (playReads === 1) { await new Promise(r => setTimeout(r, 6000)); return '5'; } if (playReads === 2) return '0'; }
    if (/מושהית/.test(said.at(-1))) return '5';
    if (/^(רגע|עוד רגע)/.test(said.at(-1))) return 'None'; // a long step keeps the call alive
    if (!keys.length) throw new Exit();
    return keys.shift();
  } };
  await assert.rejects(h(c), Exit);
  globalThis.fetch = prev;
  const plays = said.filter(s => s.startsWith('['));
  if (process.env.DBG) console.log(said, ups);
  assert.match(plays[0], /^\[\/13\/media\/m[0-9a-z]+_0\]/);           // first part straight away
  assert.match(said.join('\n'), /השמעה מושהית/);
  assert.match(plays[1], /^\[\/13\/media\/m[0-9a-z]+_r1\]/);          // went on from the middle
  assert.ok(ups[0][1] > 1.9e6 && ups[0][1] < 1.93e6, 'a part is 2 minutes at 8000 per second: ' + ups[0][1]);
  const r1 = ups.find(u => /_r1\.wav$/.test(u[0]));
  assert.ok(r1 && r1[1] > 1.8e6 && r1[1] < 1.9e6, 'went on about 2 seconds in: ' + (r1 && r1[1]));
});

test('10.12 key 9: search in all the mails by typing', async () => {
  const qs = [];
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, o) => { const b = JSON.parse(o.body); if (b.op === 'list') qs.push(b.q);
    return { ok: true, status: 200, json: async () => (b.op === 'count' ? { n: 0 } : b.op === 'list' ? { ids: [], more: false } : { error: 'op' }) }; };
  const c = fakeCall(['9', '2', 'מכל הלב']);
  await assert.rejects(handler(c), Exit);
  globalThis.fetch = prev;
  assert.match(qs[0], /^מכל הלב -in:trash -in:drafts$/); assert.match(qs[1], /^\{מכל הלב\} -in:trash -in:drafts$/);
  assert.match(c.said.join('\n'), /חיפשתי מכל הלב לא נמצאו מיילים/);
});

// 10.12: twice a helper written as "const x = ..." after the main menu was
// called before its line ran ("Cannot access ... before initialization").
// Helpers after the start of the call must be function declarations.
test('10.12 no "const" helpers after the call starts in extension 13', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../mail-ext13.js', import.meta.url), 'utf8').split('\n');
  const start = src.findIndex(l => /^ {4}try \{/.test(l));
  const bad = src.map((l, i) => [i + 1, l]).filter(([i, l]) => i > start && /^ {4}(const|let) [A-Za-z_$]+\s*=/.test(l));
  assert.deepEqual(bad, []);
});

test('10.12 in a mail, key 8 says its links, Drive files by their names', async () => {
  (await import('../gmail-client.js')).clearDriveCache();
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, o) => { const b = JSON.parse(o.body);
    const reply = b.op === 'count' ? { n: 1 } : b.op === 'list' ? { ids: ['m1'], more: false }
      : b.op === 'get' ? { id: 'm1', threadId: 't1', from: 'מוזיקה <x@y.z>', subject: 'שירים', date: Date.now(), text: 'שלום', atts: [],
          html: '<a href="https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWx/view"><img alt="סאפרין.jpg"></a><a href="https://www.example.org/a">לאתר</a>' }
      : b.op === 'dmeta' ? { files: [{ id: '1AbCdEfGhIjKlMnOpQrStUvWx', name: 'לעכטיגע נחת.mp3', mime: 'audio/mpeg' }] }
      : b.op === 'read' ? { ok: 1 } : { error: 'op' };
    return { ok: true, status: 200, json: async () => reply }; };
  const c = fakeCall(['2', '8']);
  await assert.rejects(handler(c), Exit);
  globalThis.fetch = prev;
  const all = c.said.join('\n');
  assert.match(all, /יש 2 קישורים 1, קובץ שמע בדרייב, לעכטיגע נחת, סאפרין 2, קישור לאתר example נקודה org, לאתר/);
});

test('10.12 a Drive search with a word too many still finds the file (each word on its own)', async () => {
  const G = await import('../gmail-client.js'); G.clearDriveCache();
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, o) => { const b = JSON.parse(o.body);
    const files = b.q === 'סאפרין' ? [{ id: 'a', name: 'שמוליק סאפרין - לעכטיגע נחת.mp3', t: 2 }] : b.q === 'נחת' ? [{ id: 'a', name: 'שמוליק סאפרין - לעכטיגע נחת.mp3', t: 2 }, { id: 'b', name: 'נחת.mp3', t: 1 }] : [];
    return { ok: true, status: 200, json: async () => ({ folders: [], files }) }; };
  const got = await G.driveSearch('השיר של סאפרין נחת');
  globalThis.fetch = prev;
  assert.deepEqual(got.map(f => f.id), ['a', 'b']);
});
