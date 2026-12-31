// 27.12 (owner, new system): where a call's downloads go.
//  - extension 11 (code /15, "dl15=menu"): 1 = Yemot (folders הנבחרים אודיו / וידאו), 2 = his private Google Drive.
//  - extension 2 in the new system: play only, nothing saved (no audio or video copy).
// The choice is kept for the call (AsyncLocalStorage), so the downloads it starts carry it too.
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import * as YL from './yemot-layout.js';

const als = new AsyncLocalStorage();
const byId = new Map(); // videoId -> { dest, at } (a download that runs after the caller hung up)

// 28.12: the call's choice is also kept for the line itself (the line is the owner's alone), because the
// download of the picked file can run outside the call's own async chain - then the choice was lost and an
// extension 11 download was treated like extension 2 ("no copy"). A plain extension 2 call clears it.
let lineDest = null;
export function enter(dest) { als.enterWith({ ...(als.getStore() || {}), dest }); lineDest = { dest, at: Date.now() }; }
// 29.12: for this request only (a key on a playing file, one item of a queue) - never kept for the line.
export function enterOnly(dest) { als.enterWith({ ...(als.getStore() || {}), dest }); }
export function runWith(dest, fn) { return als.run({ ...(als.getStore() || {}), dest }, fn); }
// 30.12: one file saved to Yemot AND to his Drive, one after the other: each save keeps its own destination to its end.
export function runPinned(dest, fn) { return als.run({ ...(als.getStore() || {}), dest, pinned: dest }, fn); }
export function plainCall() { lineDest = null; }
export function current() { return als.getStore()?.dest || (lineDest && Date.now() - lineDest.at < 45 * 60e3 ? lineDest.dest : null); }
// Which key of a playing file asked: 'files' = key 9 (folders קבצים שונים), else key 8 (folders חדשים).
export function enterSource(source) { als.enterWith({ ...(als.getStore() || {}), source }); }
export function source() { return als.getStore()?.source || null; }
const srcById = new Map();
export function markSource(id, src = source()) { if (id && src) srcById.set(String(id), src); }
export function sourceOf(id) { return srcById.get(String(id || '').replace(/\|.*$/, '')) || source(); }
export function mark(id, given) {
  // 31.12: "id|files" is the same recording as "id": a Drive save that went on after a restart lost its place and went to Yemot.
  id = id ? String(id).replace(/\|.*$/, '') : id;
  const k = byId.get(String(id));
  // What was asked for this very file goes before the line's last choice.
  const dest = given || als.getStore()?.dest || (k && Date.now() - k.at < 24 * 3600e3 ? k.dest : current());
  // 'none' = prepared ahead for listening only: nothing is saved until he chooses; it never replaces a real choice.
  if (dest === 'none' && k && k.dest !== 'none' && Date.now() - k.at < 24 * 3600e3) return;
  if (id && dest) byId.set(String(id), { dest, at: Date.now() });
}
export function destOf(id) {
  const pinned = als.getStore()?.pinned; if (pinned) return pinned;
  const k = String(id || '').replace(/\|.*$/, '').replace(/-he$/, '');
  const m = byId.get(k);
  if (m && Date.now() - m.at < 24 * 3600e3) return m.dest;
  return current();
}
// The new system's extension 2 saves nothing; news (extension 5) and extension 11 do.
export function copyAllowed(id, kind) {
  if (!YL.layoutOn()) return true;
  if (kind === 'news') return true;
  const d = destOf(id);
  return !!d && d !== 'none';
}
export const toDrive = id => destOf(id) === 'drive';

const EXTRAS_FILE = '/var/lib/yemot-data/google-extras.json';
const CHUNK = 8 * 1024 * 1024;
async function call(cfg, body) {
  const r = await fetch(cfg.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: cfg.key, ...body }), redirect: 'follow', signal: AbortSignal.timeout(5 * 60e3) });
  const j = await r.json().catch(() => null);
  if (!j) throw new Error('Google script answered ' + r.status);
  if (j.error) throw new Error('Google script: ' + String(j.error).slice(0, 200));
  return j;
}
// The pieces of an upload that is already open, straight to Google. A cut line goes on from the byte Google has.
export async function putStraight(session, file, total, mime, { fetchImpl = fetch, piece = 32 * 1024 * 1024, waits = [2000, 5000, 15000, 30000] } = {}) {
  const u = new URL(session);
  if (u.protocol !== 'https:' || !/(?:^|\.)googleapis\.com$/.test(u.hostname)) throw new Error('not a Google upload address');
  const fh = await fs.open(file, 'r');
  const from = r => { const m = /bytes=0-(\d+)/.exec(r.headers.get('range') || ''); return m ? Number(m[1]) + 1 : 0; };
  const put = (range, body) => fetchImpl(session, { method: 'PUT', headers: { 'content-type': mime, 'content-range': range }, body, redirect: 'manual', signal: AbortSignal.timeout(10 * 60e3) });
  try {
    let at = 0, bad = 0;
    for (;;) {
      let r;
      try {
        const n = Math.min(piece, total - at), buf = Buffer.alloc(n);
        if (n > 0) { const got = await fh.read(buf, 0, n, at); if (got.bytesRead !== n) throw new Error('file changed while it was sent'); }
        r = n > 0 ? await put('bytes ' + at + '-' + (at + n - 1) + '/' + total, buf) : await put('bytes */' + total, '');
        if (r.status === 200 || r.status === 201) { const j = await r.json(); if (!j?.id) throw new Error('no file id'); return j.id; }
        if (r.status === 308) { const next = from(r); if (next > at) { at = next; bad = 0; continue; } throw new Error('nothing was taken'); }
        throw Object.assign(new Error('Google answered ' + r.status), { status: r.status });
      } catch (e) {
        if ([400, 401, 403, 404, 410].includes(e.status) || bad >= waits.length) throw e;
        await new Promise(x => setTimeout(x, waits[bad++]));
        const s = await put('bytes */' + total, '').catch(() => null); // how much does Google have?
        if (s?.status === 200 || s?.status === 201) { const j = await s.json(); if (j?.id) return j.id; }
        if (s?.status === 308) at = from(s);
      }
    }
  } finally { await fh.close(); }
}
// A finished local file into his private Drive (the same Google script as extensions 12/13), any size, in pieces.
export async function saveFileToDrive(file, name, mime = 'application/octet-stream') {
  const cfg = JSON.parse(await fs.readFile(EXTRAS_FILE, 'utf8').catch(() => 'null'));
  if (!cfg?.url) throw new Error('Google Drive is not connected (the Google script of extension 12)');
  const total = (await fs.stat(file)).size;
  if (!total) throw new Error('empty file');
  const t0 = Date.now();
  // 31.12: the script opens the upload in his account, and the file then goes straight to Google at the line's full
  // speed. Through the script (8 MB at a time) a 96 MB recording took many minutes; that way stays as the backup.
  if (String(process.env.DRIVE_STRAIGHT || 'on') !== 'off') try {
    const open = await call(cfg, { op: 'drive_start', name, mime, folder: '' });
    const id = await putStraight(open.session, file, total, mime);
    console.info('[DRIVE] saved to his Drive', { name, bytes: total, straight: true, seconds: Math.round((Date.now() - t0) / 1000) });
    return { id, bytes: total, seconds: Math.round((Date.now() - t0) / 1000), way: 'straight' };
  } catch (e) { console.warn('[DRIVE] straight upload did not go through; sending through the script', { message: String(e?.message || e).slice(0, 160) }); }
  const { session } = await call(cfg, { op: 'drive_start', name, mime, folder: '' });
  let sent = 0, done = null;
  for await (const part of createReadStream(file, { highWaterMark: CHUNK })) {
    const last = sent + part.length >= total;
    for (let a = 0; ; a++) {
      try { done = await call(cfg, { op: 'drive_chunk', session, mime, start: sent, total: last ? total : null, share: false, data: Buffer.from(part).toString('base64') }); break; }
      catch (e) { if (a >= 3) throw e; await new Promise(r => setTimeout(r, 2000 * (a + 1))); }
    }
    sent += part.length;
  }
  if (!done?.id) throw new Error('Drive upload did not finish');
  console.info('[DRIVE] saved to his Drive', { name, bytes: total });
  return { id: done.id, bytes: total, seconds: Math.round((Date.now() - t0) / 1000), way: 'script' };
}
export const mimeOf = f => /\.mp3$/i.test(f) ? 'audio/mpeg' : /\.m4a$/i.test(f) ? 'audio/mp4' : /\.flac$/i.test(f) ? 'audio/flac' : /\.mp4$/i.test(f) ? 'video/mp4' : /\.wav$/i.test(f) ? 'audio/wav' : 'application/octet-stream';

// 28.12: one song goes to his Drive once (the playback copy and the copy queue both ran -> two files).
const SAVED_FILE = '/var/lib/yemot-data/drive-saved.json';
let savedMap = null;
function loadSaved() { if (savedMap) return savedMap; try { savedMap = JSON.parse(rfs(SAVED_FILE, 'utf8')) || {}; } catch { savedMap = {}; } return savedMap; }
import { readFileSync as rfs, writeFileSync as wfs } from 'node:fs';
export function noteDriveSaved(id) { const m = loadSaved(); m[String(id)] = Date.now(); try { wfs(SAVED_FILE, JSON.stringify(m)); } catch {} }
export function driveSaved(id) { const t = loadSaved()[String(id)]; return !!t && Date.now() - t < 3600e3; } // 31.12: only guards one request against itself; asked again later, it is saved again
