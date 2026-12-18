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
const s = await call({ upload: 'start', name: fname, mime, folder });
if (!s.session) { console.error(JSON.stringify(s)); process.exit(1); }
const fh = await open(file, 'r'); let pos = 0, res;
while (pos < size) {
  const len = Math.min(CH, size - pos), buf = Buffer.alloc(len); await fh.read(buf, 0, len, pos);
  const last = pos + len >= size;
  for (let a = 0; ; a++) {
    res = await call({ upload: 'chunk', session: s.session, mime, start: pos, total: last ? size : null, data: buf.toString('base64') });
    if (!res.error) break; if (a >= 3) { console.error(JSON.stringify(res)); process.exit(1); }
  }
  pos += len;
}
console.log(JSON.stringify({ ...res, bytes: size }));
