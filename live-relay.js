// Live broadcasts from YouTube and other websites over the phone (owner, 18.11).
// Yemot cannot play an internet stream by itself, so this server listens to
// the stream and cuts it into short pieces (WAV, the phone format), uploads
// each piece to Yemot as soon as it is done, and the call plays the pieces one
// after another: the caller hears the broadcast about half a minute behind.
// One relay per broadcast, shared by every caller on it; it stops by itself a
// few minutes after the last caller leaves, and after a hard limit.
import { spawn } from 'node:child_process';
import { promises as fs, existsSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ytdlpPath } from './youtube-direct.js';
import ffmpegStaticPath from 'ffmpeg-static';
import { tokenAgeMs, TOKEN_FRESH_MS } from './branch2-tv.js';

export const SEG_SEC = 20;
// Owner, 19.11: no time limit on a live broadcast (it still stops a few
// minutes after the last caller leaves). LIVE_MAX_HOURS can set one again.
export const UPLOAD_TRIES = 5;
// 11.12 (owner: the live broadcast stopped again): Yemot refused every upload
// for several minutes ("Invalid WS request" after a timeout) and five quick
// tries were over in 30 seconds, so pieces were dropped and the caller heard
// gaps. A piece is now kept and retried (backoff, in order) for this long;
// when Yemot answers again the backlog goes up in seconds.
export const UPLOAD_GIVE_UP_MS = 8 * 60 * 1000;
// KEEP: pieces kept in Yemot behind the newest. 11.12: after Yemot refused
// uploads for minutes, the backlog went up in seconds and the pieces a caller
// still had to hear were deleted under him (the playback came back at once
// and was taken as '#'); 30 pieces = 10 minutes, and a caller is moved up to
// near-live when he falls more than LAG_MAX pieces behind.
const IDLE_MS = 3 * 60 * 1000, MAX_MS = (Number(process.env.LIVE_MAX_HOURS) || 0) * 3600 * 1000, KEEP = 60; // 24.12: 20 minutes, so a batch of up to 20 pieces is never cut under the caller
// 24.12: 15 (5 minutes) - the caller now sits a few pieces behind on purpose (no gaps); he is moved
// up only when something really held him back.
export const LAG_MAX = 30; // 24.12: above a full batch (20) + the cushion, so nobody is moved up for nothing
// 11.12 (owner: at the end of every ~hour channel 12's live stopped and he had
// to connect again): the stream address carries a signed token that stops
// working ~45 min after it was given. ffmpeg then hangs or ends, the caller
// waited, and a restart on the same old address failed again. Now (1) the
// address is looked up again before it is used when its token is older than
// TOKEN_FRESH_MS, (2) the relay itself switches to a fresh address BEFORE the
// token dies (the caller's two-piece buffer covers the few seconds), and
// (3) a recorder that gives no new sound for STALL_MS is restarted at once.
export const SWITCH_AT_MS = 32 * 60 * 1000;
export const STALL_MS = 60 * 1000;
const relays = new Map();
// Server ffmpeg first, then the bundled ffmpeg-static binary, then PATH:
// callers that only have this list (tv-replay-folder.js) must still find a
// working ffmpeg on a machine with no system ffmpeg (pre-push test check).
export const SYSTEM_FFMPEG = ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', ffmpegStaticPath].filter(Boolean);
// The last relays that stopped, for the status page. Kept in a file too, so
// an app restart (an update) does not wipe what happened in the last calls.
const HISTORY_FILE = path.join(os.tmpdir(), 'yemot-live-history.json');
const history = (() => { try { const j = JSON.parse(readFileSync(HISTORY_FILE, 'utf8')); return Array.isArray(j) ? j.slice(0, 20) : []; } catch { return []; } })();
function saveHistory() { try { writeFileSync(HISTORY_FILE, JSON.stringify(history.slice(0, 20))); } catch {} }
export const relayHistory = () => history;
// Call-side events of the TV menu (channel chosen, what the caller was told).
export function noteCall(event) { history.unshift({ at: new Date().toISOString(), call: true, ...event }); history.length = Math.min(history.length, 20); saveHistory(); }
export const liveIdFor = url => 'l' + createHash('sha1').update(String(url)).digest('hex').slice(0, 10);

// The stream address the page plays (YouTube live, HLS, Icecast...).
export async function resolveStream(url, opts = {}) {
  const info = await resolveStreamInfo(url, opts);
  return info?.url || null;
}
// The address and the request headers the broadcaster's server expects
// (User-Agent, Referer, Origin, cookies the extractor got). Many live streams
// answer 403 to a request without them, which was a cause of failed relays.
// A stream address that IS the broadcast, no page extraction needed:
// HLS/audio files, the icecast mounts the stations serve (103FM, Galei
// Israel on cdn.cybercdn.live), Galei Tzahal's bynetcdn mount (.../glz_mp3)
// and radiomood's own relay. yt-dlp answers "unsupported" on the bare
// mounts, which left extension 10's stations with no source at all (19.12).
export function isDirectStreamUrl(url) {
  return /\.(?:m3u8|mp3|aac|ogg|opus)(?:\?|$)/i.test(String(url || '')) ||
    /\/icecast\.audio(?:\?|$)/i.test(String(url || '')) ||
    /_mp3(?:\?|$)/i.test(String(url || '')) ||
    /radiomood\.co\.il\/api\/radio-stream/i.test(String(url || ''));
}
export function resolveStreamInfo(url, { bin = ytdlpPath(), timeoutMs = 45000, impersonate = false, referer = null, direct = false, proxy = null } = {}) {
  return new Promise(resolve => {
    if (direct || isDirectStreamUrl(url)) return resolve({ url, headers: referer ? { Referer: referer } : {} });
    const p = spawn(bin, ['--no-warnings', '-j', '-f', 'bestaudio/best[height<=480]/best', '--no-playlist', ...(proxy ? ['--proxy', proxy] : []), ...(impersonate ? ['--impersonate', 'chrome'] : []), ...(referer ? ['--referer', referer] : []), '--', url], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stdout.on('data', d => { out += d; if (out.length > 20e6) p.kill('SIGKILL'); });
    p.stderr.on('data', d => { err = (err + d).slice(-400); });
    p.on('error', e => { clearTimeout(t); resolve({ url: null, error: String(e?.message || e).slice(0, 160) }); });
    p.on('close', c => {
      clearTimeout(t);
      if (c !== 0) return resolve({ url: null, error: err.trim().split('\n').pop()?.slice(0, 200) || 'exit ' + c });
      try {
        const j = JSON.parse(out);
        const u = j.url || (j.requested_formats || [])[0]?.url || null;
        const headers = { ...(j.http_headers || {}), ...((j.requested_formats || [])[0]?.http_headers || {}) };
        if (referer && !headers.Referer) headers.Referer = referer;
        resolve({ url: u, headers, live: !!(j.is_live || j.live_status === 'is_live') });
      } catch { resolve({ url: null, error: 'bad answer' }); }
    });
  });
}
export const ffmpegHeaderArgs = headers => {
  const keep = Object.entries(headers || {}).filter(([k, v]) => /^(user-agent|referer|origin|cookie|accept-language)$/i.test(k) && v && !/[\r\n]/.test(String(v)));
  return keep.length ? ['-headers', keep.map(([k, v]) => k + ': ' + v + '\r\n').join('')] : [];
};

// Yemot folder per channel as it worked up to 23.11 (/2/live/<id>), and in
// it one sub-folder per run named in digits only (like any Yemot extension),
// files 000, 001... as before - so the cleanup of a stopped run never touches
// the next run's files. 23.11: a '-' in the folder name made every
// piece unplayable.
export const runTag = (now = Date.now()) => String(now % 1000000).padStart(6, '0');
export const piecePath = (id, tag, n) => '/2/live/' + String(id).replace(/[^A-Za-z0-9]/g, '') + '/' + tag + '/' + n;
// deps: { ffmpegPath, upload(file, remote), del(remote), log }
export function startRelay(item, deps) {
  // 11.12 (owner: ext 5 live stopped again and again): channel 12's address
  // carries a token that changes every half hour, so every new join made a
  // NEW relay (a minute of "connecting" again), while the old one kept
  // uploading for 3 more minutes - twice the requests to Yemot. A TV channel
  // now has one relay by its key, whatever the address is.
  const id = item.liveKey ? liveIdFor('channel:' + item.liveKey) : liveIdFor(item.url);
  const old = relays.get(id);
  if (old && !old.stopped) { old.touch(); return old; }
  const log = deps.log || console;
  // Every run of a channel has its own folder here and in Yemot (23.11): the
  // cleanup of a run that just stopped (a minute later) once deleted the
  // folder and the Yemot pieces of the next run of the same channel.
  // Letters and digits only: Yemot's play list reads '-' and '.' as separators
  // (23.11: a '-' here made every live piece unplayable).
  const tag = runTag();
  const dir = path.join(os.tmpdir(), 'live-' + id + '-' + tag);
  const r = { id, title: item.title, url: item.url, pieces: [], next: 0, stopped: false, error: null, startedAt: Date.now(), lastSeen: Date.now(), proc: null, events: [] };
  // What happened, kept for the read-only status page (no keys, no tokens).
  r.note = (what, extra = {}) => { r.events.push({ at: new Date().toISOString(), what, ...extra }); if (r.events.length > 25) r.events.shift(); };
  r.touch = () => { r.lastSeen = Date.now(); };
  r.stop = why => {
    if (r.stopped) return;
    r.stopped = true; r.error = r.error || why;
    try { r.proc?.kill('SIGKILL'); } catch {}
    clearInterval(r.timer);
    log.info?.('[LIVE] relay stopped', { id, why, pieces: r.next });
    r.note('stopped', { why });
    history.unshift({ id, title: r.title, url: r.url, startedAt: new Date(r.startedAt).toISOString(), pieces: r.next, why, events: r.events.slice(-12) });
    history.length = Math.min(history.length, 20);
    saveHistory();
    setTimeout(async () => {
      for (const p of r.pieces) await deps.del?.(p.remote).catch?.(() => {});
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      if (relays.get(id) === r) relays.delete(id);
    }, 60000).unref?.();
  };
  relays.set(id, r);
  (async () => {
    await fs.mkdir(dir, { recursive: true });
    let restarts = 0, src0 = item.url, ref0 = item.referer || null;
    // The audio engine: the server's own ffmpeg first (the bundled static one
    // crashes - SIGSEGV - on network streams, 18.11), the bundled one as backup.
    const bins = [...new Set([...SYSTEM_FFMPEG.filter(b => existsSync(b)), deps.ffmpegPath].filter(Boolean))];
    let binIdx = 0;
    let forceRefresh = false;
    while (!r.stopped && restarts < 6) {
      // After a drop, a fresh source address (addresses with a time-limited
      // token stop working; the channel's page gives a new one). Also when the
      // token of the address is already old, or a planned switch/stall asks.
      if ((restarts > 0 || forceRefresh || (tokenAgeMs(src0) ?? 0) > TOKEN_FRESH_MS) && item.refresh) {
        forceRefresh = false;
        const fresh = await item.refresh().catch(() => null);
        if (fresh?.url) { src0 = fresh.url; ref0 = fresh.referer || ref0; r.note('source refreshed'); }
      }
      const info = await resolveStreamInfo(src0, { impersonate: !!item.impersonate, referer: ref0 });
      const src = info?.url;
      if (!src) { r.error = 'no_stream'; r.note('no stream', { reason: info?.error || null }); if (++restarts >= 3) break; await new Promise(x => setTimeout(x, 5000)); continue; }
      let host = ''; try { host = new URL(src).host; } catch {}
      r.note('stream found', { host, live: info.live ?? null, headers: Object.keys(info.headers || {}) });
      const startNo = r.next, t0 = Date.now();
      // The broadcaster's own request headers (its player page, its user agent).
      const hdr = ffmpegHeaderArgs({ 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', ...(item.referer ? { Referer: item.referer } : {}), ...(info.headers || {}) });
      const args = ['-hide_banner', '-loglevel', 'error', '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '10',
        ...hdr, '-i', src, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-af', item.af || 'loudnorm=I=-16:TP=-2',
        '-f', 'segment', '-segment_time', String(SEG_SEC), '-segment_start_number', String(startNo), '-reset_timestamps', '1', path.join(dir, '%03d.wav')];
      log.info?.('[LIVE] relay listening', { id, restart: restarts });
      let planned = false, stalled = false;
      await new Promise(res => {
        const bin = bins[binIdx];
        r.proc = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        // 24.12: the live pieces a caller is hearing are made at the recorders' priority (-5), not at the +10 of other background work.
        try { if (r.proc.pid) os.setPriority(r.proc.pid, -5); } catch {}
        // Watch: a planned switch before the token dies; a stall (no new sound).
        const ageAtStart = tokenAgeMs(src);
        let sig = '', sigAt = Date.now();
        const watch = setInterval(async () => {
          if (r.stopped) return;
          if (ageAtStart !== null && ageAtStart + (Date.now() - t0) > SWITCH_AT_MS) { planned = true; r.note('planned switch to a fresh address', { tokenMin: Math.round((ageAtStart + Date.now() - t0) / 60000) }); clearInterval(watch); try { r.proc.kill('SIGKILL'); } catch {} return; }
          const names = (await fs.readdir(dir).catch(() => [])).filter(n => /^\d{3}\.wav$/.test(n)).sort();
          const last = names[names.length - 1];
          const size = last ? (await fs.stat(path.join(dir, last)).catch(() => null))?.size || 0 : 0;
          const now = names.length + ':' + last + ':' + size;
          if (now !== sig) { sig = now; sigAt = Date.now(); return; }
          if (Date.now() - sigAt > STALL_MS) { stalled = true; r.note('no new sound, restarting', { seconds: Math.round((Date.now() - sigAt) / 1000) }); clearInterval(watch); try { r.proc.kill('SIGKILL'); } catch {} }
        }, 5000);
        r.proc.on('close', () => clearInterval(watch));
        let err = '', crashed = false;
        r.proc.stderr.on('data', d => { err = (err + d).slice(-300); });
        r.proc.on('error', e => { crashed = true; r.note('engine failed to start', { engine: bin, message: String(e?.message || e).slice(0, 120) }); });
        r.proc.on('close', (c, sig) => {
          if (!r.stopped) {
            log.warn?.('[LIVE] stream ended', { id, code: c, signal: sig, engine: bin, err: err.trim().slice(-160) });
            r.note('stream ended', { code: c, signal: sig || null, engine: bin, err: err.trim().slice(-200) });
          }
          if ((sig === 'SIGSEGV' || sig === 'SIGILL' || sig === 'SIGABRT' || sig === 'SIGBUS' || crashed) && binIdx < bins.length - 1) { binIdx++; r.engineSwitched = true; }
          res();
        });
      });
      if (r.engineSwitched) { r.engineSwitched = false; r.note('switched audio engine', { engine: bins[binIdx] }); continue; }
      if (planned) { restarts = 0; forceRefresh = true; continue; }
      if (stalled) forceRefresh = true;
      // A run that held for a minute or more was healthy: the limit of 6 drops
      // counts failures in a row, not drops over a whole evening's broadcast.
      if (Date.now() - t0 > 60000 && r.next > startNo) restarts = 0; else restarts++;
      if (!r.stopped) await new Promise(x => setTimeout(x, 3000));
    }
    r.stop(r.error || 'stream_ended');
  })().catch(e => { r.error = 'relay_failed'; log.warn?.('[LIVE] relay failed', { id, message: String(e?.message || e).slice(0, 160) }); r.stop('relay_failed'); });

  // A piece is finished when the next one has started: then it is uploaded.
  let busy = false, beat = Date.now(), retryAt = 0;
  const tries = new Map(), firstFail = new Map();
  r.timer = setInterval(async () => {
    if (busy || r.stopped) return;
    // A log line every minute while callers listen: the server's updater
    // restarts the app only after 90 quiet seconds, so it never cuts a listener.
    if (Date.now() - beat > 60000) { beat = Date.now(); log.info?.('[LIVE] relay on air', { id, pieces: r.next }); }
    if (Date.now() - r.lastSeen > IDLE_MS) return r.stop('no_listeners');
    if (MAX_MS && Date.now() - r.startedAt > MAX_MS) return r.stop('time_limit');
    if (Date.now() < retryAt) return;
    busy = true;
    try {
      const names = (await fs.readdir(dir).catch(() => [])).filter(n => /^\d{3}\.wav$/.test(n)).sort();
      for (const n of names.slice(0, -1)) {
        const no = Number(n.slice(0, 3)), file = path.join(dir, n);
        const remote = 'ivr2:' + piecePath(id, tag, n);
        // An empty piece (no sound came in that stretch) is not sent: Yemot
        // refuses it ("File upload expected") and it would only be silence.
        const size = (await fs.stat(file).catch(() => null))?.size || 0;
        if (size < 4000) { r.note('empty piece skipped', { no, bytes: size }); r.next = Math.max(r.next, no + 1); await fs.rm(file, { force: true }).catch(() => {}); continue; }
        // 10.12 (owner: the live broadcast stopped several times in two hours):
        // a piece Yemot refused once ("Invalid WS request", a timeout) used to
        // be deleted, so the caller waited for a piece that never came and gave
        // up. Now the same piece is tried again (in order, next round) and only
        // dropped after UPLOAD_TRIES failures, so a short Yemot hiccup is a
        // short delay and not a gap.
        try { await deps.upload(file, remote); r.pieces.push({ no, remote, play: piecePath(id, tag, n).replace(/\.wav$/, '') }); r.next = Math.max(r.next, no + 1); tries.delete(no); firstFail.delete(no); }
        catch (e) {
          const t = (tries.get(no) || 0) + 1; tries.set(no, t);
          log.warn?.('[LIVE] upload failed', { id, no, attempt: t, message: String(e?.message || e).slice(0, 120) }); r.note('upload failed', { no, attempt: t, message: String(e?.message || e).slice(0, 120) });
          if (!firstFail.has(no)) firstFail.set(no, Date.now());
          if (t < UPLOAD_TRIES || Date.now() - firstFail.get(no) < UPLOAD_GIVE_UP_MS) { retryAt = Date.now() + Math.min(1500 * t, 10000); break; }
          tries.delete(no); firstFail.delete(no); r.next = Math.max(r.next, no + 1);
        }
        await fs.rm(file, { force: true }).catch(() => {});
      }
      // While Yemot refuses uploads, no deletes either (fewer requests until it answers again).
      if (!tries.size) while (r.pieces.length > KEEP) { const p = r.pieces.shift(); deps.del?.(p.remote)?.catch?.(() => {}); }
    } finally { busy = false; }
  }, 2000);
  r.timer.unref?.();
  return r;
}

// The next piece after `last` (or the newest one for a caller who just came).
// A caller who just came starts two pieces behind the newest, so the next
// piece is always ready before the one playing ends (no gaps).
export function nextPiece(r, last = null, { buffer = 2 } = {}) {
  if (last === null) return r.pieces.length > buffer ? r.pieces[r.pieces.length - 1 - buffer] : null;
  const newest = r.pieces[r.pieces.length - 1];
  if (newest && newest.no - last > LAG_MAX) return r.pieces[Math.max(0, r.pieces.length - 1 - buffer)];
  return r.pieces.find(p => p.no > last) || null;
}
// The pieces after `first` that are already in Yemot, played together in one
// prompt (no pause between them): up to `max`.
export function followingPieces(r, first, max = 3) {
  const out = [first];
  for (const p of r.pieces) if (p.no > out[out.length - 1].no && p.no === out[out.length - 1].no + 1 && out.length < max) out.push(p);
  return out;
}
// Check only (status page): plays `sec` seconds of a stream through the same
// engine and filter as the relay, to nowhere. Nothing is uploaded or kept.
export async function probeStream(url, { referer = null, impersonate = false, af = 'loudnorm=I=-16:TP=-2', sec = 8, ffmpegPath = null } = {}) {
  const info = await resolveStreamInfo(url, { impersonate, referer });
  if (!info?.url) return { ok: false, step: 'resolve', reason: info?.error || null };
  const bins = [...new Set([...SYSTEM_FFMPEG.filter(b => existsSync(b)), ffmpegPath].filter(Boolean))];
  const hdr = ffmpegHeaderArgs({ 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', ...(referer ? { Referer: referer } : {}), ...(info.headers || {}) });
  const tries = [];
  for (const bin of bins) {
    const t0 = Date.now();
    const out = await new Promise(res => {
      const p = spawn(bin, ['-hide_banner', '-loglevel', 'error', ...hdr, '-i', info.url, '-vn', '-ac', '1', '-ar', '16000', '-af', af, '-t', String(sec), '-f', 's16le', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
      let bytes = 0, err = '';
      const k = setTimeout(() => p.kill('SIGKILL'), (sec + 40) * 1000);
      p.stdout.on('data', d => { bytes += d.length; });
      p.stderr.on('data', d => { err = (err + d).slice(-200); });
      p.on('error', e => { clearTimeout(k); res({ code: null, signal: 'spawn', bytes, err: String(e?.message || e).slice(0, 120) }); });
      p.on('close', (code, signal) => { clearTimeout(k); res({ code, signal, bytes, err: err.trim() }); });
    });
    const audioSec = Math.round(out.bytes / 32000 * 10) / 10;
    tries.push({ engine: bin, ...out, audioSec, tookSec: Math.round((Date.now() - t0) / 1000) });
    if (audioSec >= sec * 0.8) return { ok: true, engine: bin, audioSec, tries };
  }
  return { ok: false, step: 'audio', tries };
}
export const _relays = relays;
export const _exists = existsSync;
