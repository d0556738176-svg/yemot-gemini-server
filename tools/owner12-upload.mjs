// node tools/owner12-upload.mjs <local file> "<Drive folder>" [name] [mime]
// Uploads a file of any size to the owner's private Drive in 8 MB pieces.
import { open, stat, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
const [file, folder = '', name = '', mime = 'application/octet-stream'] = process.argv.slice(2);
if (!file) { console.error('usage: owner12-upload.mjs <file> <folder> [name] [mime]'); process.exit(2); }
const tool = new URL('./owner12-tool.sh', import.meta.url).pathname;
// 18.12 (request 164: "spawn E2BIG"): an 8 MB piece is ~11 MB of text - far over the size one
// command-line argument may have - so the body goes through a temporary file (@file).
const tmp = path.join(os.tmpdir(), 'owner12-upload-' + process.pid + '.json');
const call = async body => {
  await writeFile(tmp, JSON.stringify(body));
  const r = spawnSync('bash', [tool, 'drive', '@' + tmp], { encoding: 'utf8', maxBuffer: 1e8 });
  await rm(tmp, { force: true });
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { error: 'bad answer: ' + String(r.stdout).slice(0, 200) }; }
};
const size = (await stat(file)).size, fname = name || path.basename(file), CH = 8 * 1024 * 1024;
// 23.12 (request 224): a server restart in the middle answered nothing - each step is tried again
// after a short wait (the server is back within about a minute) instead of failing the whole upload.
const pause = ms => new Promise(r => setTimeout(r, ms));
let s = {};
for (let a = 0; a < 4 && !s.session; a++) { if (a) { console.error('(Drive did not answer - trying again in 30 s)'); await pause(30000); } s = await call({ upload: 'start', name: fname, mime, folder }); }
if (!s.session) { console.error(JSON.stringify(s)); process.exit(1); }
const fh = await open(file, 'r'); let pos = 0, res;
while (pos < size) {
  const len = Math.min(CH, size - pos), buf = Buffer.alloc(len); await fh.read(buf, 0, len, pos);
  const last = pos + len >= size;
  for (let a = 0; ; a++) {
    res = await call({ upload: 'chunk', session: s.session, mime, start: pos, total: last ? size : null, data: buf.toString('base64') });
    if (!res.error) break; if (a >= 3) { console.error(JSON.stringify(res)); process.exit(1); }
    await pause(30000);
  }
  pos += len;
}
console.log(JSON.stringify({ ...res, bytes: size }));
// 23.12: a real upload is a real action for key 0's updates.
if (!process.env.OWNER12_NO_DRIVE_LOG) try { const { appendFileSync } = await import('node:fs'); const t = new Date().toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' });
  appendFileSync('/tmp/owner12-actions', t + ' נשמר בדרייב שלך: ' + fname + ' (' + Math.round(size / 1048576) + ' מגה)\n');
  appendFileSync('/tmp/owner12-toollog', Math.floor(Date.now() / 1000) + ' DRIVE ' + fname + '\n'); } catch {}
