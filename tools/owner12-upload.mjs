// node tools/owner12-upload.mjs <local file> "<Drive folder>" [name] [mime]
// Uploads a file of any size to the owner's private Drive in 8 MB pieces.
import { open, stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
const [file, folder = '', name = '', mime = 'application/octet-stream'] = process.argv.slice(2);
if (!file) { console.error('usage: owner12-upload.mjs <file> <folder> [name] [mime]'); process.exit(2); }
const tool = new URL('./owner12-tool.sh', import.meta.url).pathname;
const call = body => {
  const r = spawnSync('bash', [tool, 'drive', JSON.stringify(body)], { encoding: 'utf8', maxBuffer: 1e8 });
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { error: 'bad answer: ' + String(r.stdout).slice(0, 200) }; }
};
const size = (await stat(file)).size, fname = name || path.basename(file), CH = 8 * 1024 * 1024;
const s = call({ upload: 'start', name: fname, mime, folder });
if (!s.session) { console.error(JSON.stringify(s)); process.exit(1); }
const fh = await open(file, 'r'); let pos = 0, res;
while (pos < size) {
  const len = Math.min(CH, size - pos), buf = Buffer.alloc(len); await fh.read(buf, 0, len, pos);
  const last = pos + len >= size;
  for (let a = 0; ; a++) {
    res = call({ upload: 'chunk', session: s.session, mime, start: pos, total: last ? size : null, data: buf.toString('base64') });
    if (!res.error) break; if (a >= 3) { console.error(JSON.stringify(res)); process.exit(1); }
  }
  pos += len;
}
console.log(JSON.stringify({ ...res, bytes: size }));
