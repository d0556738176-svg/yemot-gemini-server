// Owner, 9.12: every replay hour must be a full 60 minutes - also when a
// channel's stream stalls (channel 12: holes of 60-100 s, hours of 49-56 min)
// and after a power cut of our server. The live recorder cannot get back what
// it missed, but most channels keep the last hours on their CDN (measured 9.12
// with /tv-dvr-info: channel 12 four hours, i24 three, channel 13 one hour plus
// an older range on request; with the wall-clock time of every segment).
//
// fillHour() finds the parts of an hour that no recording covers and cuts them
// out of the channel's stream window into their own MP3 files, named by the
// time they start, in the channel's recordings folder - so the hour's pieces,
// joined in name order as before, make the full hour.
//
// Mapping the CDN's segment times to our recordings' wall-clock names: the
// recorder (ffmpeg, live HLS) plays about 3 segments behind the newest one;
// so audio our recorder wrote at wall time W has CDN time ~ W - lag, with
// lag = now - (newest segment end) + 3 segments. A fill is taken MARGIN_S
// wider on each side, so an error of a few seconds repeats a few seconds
// instead of leaving a hole.

import { spawn } from 'node:child_process';
import { promises as fs, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { streamOf, mediaPlaylist, bestStream } from './tv-dvr.js';

export const MARGIN_S = 2;
// 9.12: the recorder names a piece by the clock when it starts writing it, a
// few seconds after its sound starts (pieces of 600 s named 16:00:04): gaps
// under 8 s are naming, not missing sound.
export const MIN_GAP_S = 8;
const CBR_BYTES_PER_SEC = 64000 / 8; // the recorder writes MP3 at a constant 64 kbit/s

// Asia/Jerusalem wall time <-> epoch ms.
function tzOffsetMs(ms) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}
export function nameToMs(name) {
  const m = /^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)/.exec(name); if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  let ms = guess - tzOffsetMs(guess);
  ms = guess - tzOffsetMs(ms); // twice: right also around the clock change
  return ms;
}
export function msToName(ms) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return p.year + p.month + p.day + '-' + p.hour + p.minute + p.second;
}
// An hour id "YYYYMMDD-HH" -> [start, end) in epoch ms.
export function hourRange(id) { const s = nameToMs(id.slice(0, 8) + '-' + id.slice(9, 11) + '0000'); return [s, s + 3600000]; }

// The parts of [from, to) that the pieces do not cover. pieces: [{ start, end }].
export function missingRanges(pieces, from, to, minGapMs = MIN_GAP_S * 1000) {
  const ps = pieces.filter(p => p.end > from && p.start < to).sort((a, b) => a.start - b.start);
  const out = []; let at = from;
  for (const p of ps) {
    if (p.start - at >= minGapMs) out.push([at, Math.min(p.start, to)]);
    at = Math.max(at, p.end);
    if (at >= to) break;
  }
  if (to - at >= minGapMs) out.push([at, to]);
  return out;
}

// The recorded pieces of a channel around a time range, with start and end.
export async function piecesOf(dir, from, to, { now = Date.now() } = {}) {
  const names = (await fs.readdir(dir).catch(() => [])).filter(n => /^\d{8}-\d{6}\.mp3$/.test(n));
  const out = [];
  for (const n of names) {
    const start = nameToMs(n); if (start === null || start > to || start < from - 3 * 3600000) continue;
    const st = await fs.stat(path.join(dir, n)).catch(() => null); if (!st) continue;
    const sec = st.size / CBR_BYTES_PER_SEC;
    // A piece being written right now ends at least where its audio ends; it
    // also never ends after "now".
    out.push({ name: n, start, end: Math.min(start + sec * 1000, now) });
  }
  return out.sort((a, b) => a.start - b.start);
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

function runFfmpeg(bin, args, ms = 180000) {
  return new Promise(res => {
    const p = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] }); let e = '';
    const t = setTimeout(() => p.kill('SIGKILL'), ms);
    p.stderr.on('data', d => { e = (e + d).slice(-400); });
    p.on('error', err => { clearTimeout(t); res({ ok: false, err: String(err?.message || err) }); });
    p.on('close', c => { clearTimeout(t); res({ ok: c === 0, err: e.trim().slice(-200) }); });
  });
}

// The playlist that holds [a, b) in CDN time: the live window, or (when it
// starts later) the same address asked for an older range (start=/end=,
// answered by channel 12 and 13's CDN, measured 9.12).
async function playlistFor(stream, a, b, fetchImpl) {
  const live = await mediaPlaylist(stream, { fetchImpl });
  if (!live.segs?.length) return { live, p: null };
  if (live.from !== null && live.from <= a) return { live, p: live };
  try {
    const u = new URL(stream.url); u.searchParams.set('start', String(Math.floor(a / 1000) - 60)); u.searchParams.set('end', String(Math.ceil(b / 1000) + 60));
    const old = await mediaPlaylist({ ...stream, url: u.href }, { fetchImpl });
    if (old.segs?.length && old.from !== null && old.from <= a + 30000) return { live, p: old };
  } catch {}
  return { live, p: live }; // what is still there
}

// Cuts [a, b) (wall-clock ms) out of the channel's stream into out (MP3 64k).
// Returns seconds made, or 0.
async function cutRange({ stream, a, b, lagMs, out, bin, fetchImpl, log, key, live: liveIn }) {
  const A = a - lagMs - MARGIN_S * 1000, B = b - lagMs + MARGIN_S * 1000; // CDN time
  const { p } = await playlistFor(stream, A, B, fetchImpl);
  const segs = (p?.segs || []).filter(s => s.at !== null && s.at + s.dur * 1000 > A && s.at < B);
  if (!segs.length) return { sec: 0, why: 'not in the stream window', window: p ? [p.from, p.to] : null };
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tvfill-'));
  try {
    const files = [], initCache = new Map();
    for (const [i, s] of segs.entries()) {
      let buf = null;
      for (let t = 0; t < 3 && !buf; t++) {
        try { const r = await fetchImpl(s.url, { headers: { 'User-Agent': UA, ...stream.headers }, signal: AbortSignal.timeout(20000) }); if (r.ok) buf = Buffer.from(await r.arrayBuffer()); } catch {}
      }
      if (!buf) { log.warn?.('[TV FILL] a segment did not download', { key, i, of: segs.length }); continue; }
      // fMP4 segments need their init part (EXT-X-MAP) in front to decode.
      if (s.map) { if (!initCache.has(s.map)) { try { const r = await fetchImpl(s.map, { headers: { 'User-Agent': UA, ...stream.headers }, signal: AbortSignal.timeout(20000) }); if (r.ok) initCache.set(s.map, Buffer.from(await r.arrayBuffer())); } catch {} } const init = initCache.get(s.map); if (init) buf = Buffer.concat([init, buf]); }
      const f = path.join(tmp, 's' + String(i).padStart(5, '0') + '.ts'); await fs.writeFile(f, buf); files.push({ f, at: s.at, dur: s.dur });
    }
    if (!files.length) return { sec: 0, why: 'segments did not download' };
    // Each segment decoded on its own (a broken one does not stop the rest),
    // then joined as PCM and cut to [A, B).
    const pcm = [];
    for (const x of files) {
      const w = x.f.replace(/\.ts$/, '.wav');
      const r = await runFfmpeg(bin, ['-hide_banner', '-loglevel', 'error', '-y', '-i', x.f, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', w], 60000);
      if (r.ok && existsSync(w)) pcm.push({ w, at: x.at });
    }
    if (!pcm.length) return { sec: 0, why: 'segments did not decode' };
    const list = path.join(tmp, 'list.txt');
    await fs.writeFile(list, pcm.map(x => "file '" + x.w + "'").join('\n'));
    const offset = Math.max(0, (A - pcm[0].at) / 1000), len = (B - Math.max(A, pcm[0].at)) / 1000;
    const r = await runFfmpeg(bin, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-ss', offset.toFixed(2), '-t', len.toFixed(2),
      '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '64k', out]);
    if (!r.ok) return { sec: 0, why: 'cut failed: ' + r.err.slice(-100) };
    const st = await fs.stat(out).catch(() => null);
    return { sec: st ? Math.round(st.size / CBR_BYTES_PER_SEC) : 0 };
  } finally { await fs.rm(tmp, { recursive: true, force: true }).catch(() => {}); }
}

export const fillLog = []; // last fills, for the status page
// 10.12 (owner's morning report): every successful fill of the last day.
export const fillHistory = [];
const note = x => {
  const at = new Date().toISOString();
  fillLog.unshift({ at, ...x }); fillLog.length = Math.min(fillLog.length, 60);
  if (x.ok) { fillHistory.push({ at, key: x.key, sec: Number(x.gotSec) || 0 }); const cut = Date.now() - 26 * 3600e3; while (fillHistory.length && (Date.parse(fillHistory[0].at) < cut || fillHistory.length > 5000)) fillHistory.shift(); }
};
const busy = new Set();
const noTimes = new Map(); // channels whose stream has no segment times: asked again after 30 min
const triesOf = new Map(); // hole start -> attempts (3 at most)

// Fills what is missing of [from, to) for one channel. Returns the seconds filled.
export async function fillRange({ key, dir, recDir, from, to, bin, fetchImpl = fetch, log = console, now = Date.now(), tries = triesOf, settleMs = 20000, freshStream = null, extraUrls = [] }) {
  if (busy.has(key)) return 0; busy.add(key);
  let filled = 0;
  try {
    const pieces = await piecesOf(dir, from, to, { now });
    // A gap between two pieces is final at once (the next piece exists) - the
    // channels that keep only 30-60 s need it fetched within seconds. After the
    // last piece, settleMs: the recorder may simply not have written it yet.
    const lastEnd = pieces.length ? pieces[pieces.length - 1].end : from;
    const holes = missingRanges(pieces, from, Math.min(to, now)).map(([a, b]) => b >= Math.min(to, now) - 1000 && a >= lastEnd - 1000 ? [a, Math.min(b, now - settleMs)] : [a, b]).filter(([a, b]) => b - a >= MIN_GAP_S * 1000);
    if (!holes.length) return 0;
    for (const [k] of tries) if (Number(k.split('@')[1]) < now - 6 * 3600000) tries.delete(k);
    if ((noTimes.get(key) || 0) > now) return 0;
    let stream = fetchImpl === fetch ? await bestStream(key, recDir, extraUrls).catch(() => streamOf(key, recDir)) : streamOf(key, recDir);
    if (!stream && !freshStream) return 0;
    let live;
    // The recorder's address may hold an expired token (channel 12): a fresh one is looked up.
    try { if (!stream) throw new Error('HTTP 403'); live = await mediaPlaylist(stream, { fetchImpl }); }
    catch (e) {
      if (freshStream && /HTTP 40[13]|HTTP 410/.test(String(e?.message || e))) {
        try { stream = await freshStream(key); live = stream ? await mediaPlaylist(stream, { fetchImpl }) : null; } catch (e2) { e = e2; live = null; }
      }
      if (!live) { note({ key, ok: false, why: 'playlist: ' + String(e?.message || e).slice(0, 80) }); return 0; }
    }
    if (!live.segs?.length || live.to === null) { noTimes.set(key, now + 30 * 60000); note({ key, ok: false, why: 'no times in the stream (' + (live.kind || '?') + ')' }); return 0; }
    const lagMs = Math.max(0, now - live.to) + 3 * (live.target || 6) * 1000;
    for (const [a0, b0] of holes) {
      // An hour boundary inside a hole: one file per hour (each hour joins its own files).
      const cuts = []; let a = a0;
      while (a < b0) { const hourEnd = nameToMs(msToName(a).slice(0, 11) + '0000') + 3600000; const b = Math.min(b0, hourEnd); cuts.push([a, b]); a = b; }
      for (const [a, b] of cuts) {
        const k = key + '@' + a;
        const t = tries?.get(k) || 0; if (t >= 3) continue;
        tries?.set(k, t + 1);
        let name = msToName(a); if (existsSync(path.join(dir, name + '.mp3'))) name = msToName(a + 1000);
        const tmpOut = path.join(dir, '.fill-' + name + '.mp3');
        const r = await cutRange({ stream, a, b, lagMs, out: tmpOut, bin, fetchImpl, log, key });
        if (r.sec > 0) {
          await fs.rename(tmpOut, path.join(dir, name + '.mp3'));
          filled += r.sec;
          note({ key, ok: true, from: name, wantSec: Math.round((b - a) / 1000), gotSec: r.sec });
          log.info?.('[TV FILL] hole filled from the stream window', { key, from: name, wantSec: Math.round((b - a) / 1000), gotSec: r.sec });
        } else {
          await fs.unlink(tmpOut).catch(() => {});
          note({ key, ok: false, from: msToName(a), wantSec: Math.round((b - a) / 1000), why: r.why });
          log.warn?.('[TV FILL] hole not filled', { key, from: msToName(a), wantSec: Math.round((b - a) / 1000), why: r.why });
        }
      }
    }
  } catch (e) { log.warn?.('[TV FILL] failed', { key, message: String(e?.message || e).slice(0, 160) }); }
  finally { busy.delete(key); }
  return filled;
}
