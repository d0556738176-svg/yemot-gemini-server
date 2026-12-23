// Owner, 19.11: replays of the live channels by hour, around the clock (5/9).
// Every channel is recorded all the time into 10-minute files named by the
// Israel-time minute they start (YYYYMMDD-HHMMSS.mp3, mono 16 kHz, 64 kbps:
// ~29 MB an hour a channel; the phone file is made from it at the owner's
// spec when played). The last 26 hours are kept; older files are
// deleted, and the oldest go first if the disk runs low. A recording that
// stops (stream ended, address expired, stuck) is restarted with a fresh
// address from the channel's page.
import { spawn, execFile } from 'node:child_process';
import { promises as fs, existsSync, statfsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveStreamInfo, ffmpegHeaderArgs, SYSTEM_FFMPEG } from './live-relay.js';
import { tokenAgeMs, TOKEN_FRESH_MS } from './branch2-tv.js';

export const REC_DIR = process.env.TV_REC_DIR || path.join(os.homedir(), 'yemot-tv-rec');
// Owner request 80: channel 12's hour kept coming out 49-50 minutes: its stream stalls again and again, and each stall cost 60 s of waiting plus the restart (66-141 s holes). Output is now flushed packet by packet (the file time moves every few seconds, not every 30-40 s), so a stall is seen after 25 s, checked every 5 s; ffmpeg also gives up a dead connection after 15 s on its own.
// Owner request 82: 25 s was inside the normal gap between two file-time updates (the segment muxer still wrote every ~30-40 s in spite of -flush_packets), so all eight healthy recorders were killed 'stuck' again and again (~180 restarts an hour, every hour 10-13 min short). Back to 60 s; a dead connection is still dropped by ffmpeg itself after 15 s (rw_timeout).
export const STUCK_MS = 60000;
const KEEP_MS = 48 * 3600 * 1000; // a safety margin: every hour is in Yemot (for good) minutes after it ends
const MIN_FREE = 2 * 1024 ** 3, WANT_FREE = 3 * 1024 ** 3;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

export const recStatus = {};
export function diskInfo() { try { const s = statfsSync(REC_DIR); return { freeGB: Math.round(s.bavail * s.bsize / 1e8) / 10, totalGB: Math.round(s.blocks * s.bsize / 1e8) / 10 }; } catch { return null; } } // key -> { title, state, since, restarts, error, lastFile }

// Israel date and hour of a moment.
export function israelParts(d = new Date()) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false });
  const p = Object.fromEntries(f.formatToParts(d).map(x => [x.type, x.value]));
  return { ymd: p.year + p.month + p.day, hour: Number(p.hour) % 24 };
}

// The most recent occurrence of `hour` (00-23): today when it has begun,
// otherwise yesterday.
export function targetDay(hour, now = new Date()) {
  const t = israelParts(now);
  return hour <= t.hour ? t.ymd : israelParts(new Date(now.getTime() - 24 * 3600 * 1000)).ymd;
}

// The recorded files of one channel for that hour, in order.
export async function filesForHour(key, hour, now = new Date(), dir = REC_DIR) {
  const day = targetDay(hour, now), hh = String(hour).padStart(2, '0');
  const names = await fs.readdir(path.join(dir, key)).catch(() => []);
  return names.filter(n => n.startsWith(day + '-' + hh) && n.endsWith('.mp3')).sort().map(n => path.join(dir, key, n));
}

// The hours (of the last 24) that have something recorded for a channel.
export async function hoursAvailable(key, now = new Date(), dir = REC_DIR) {
  const names = await fs.readdir(path.join(dir, key)).catch(() => []);
  const out = [];
  for (let h = 0; h < 24; h++) {
    const day = targetDay(h, now), hh = String(h).padStart(2, '0');
    if (names.some(n => n.startsWith(day + '-' + hh))) out.push(h);
  }
  return out;
}

async function cleanup(log) {
  const all = [];
  for (const key of await fs.readdir(REC_DIR).catch(() => [])) {
    for (const n of await fs.readdir(path.join(REC_DIR, key)).catch(() => [])) {
      const f = path.join(REC_DIR, key, n);
      const st = await fs.stat(f).catch(() => null);
      if (st) all.push({ f, t: st.mtimeMs });
    }
  }
  let removed = 0;
  for (const x of all) if (Date.now() - x.t > KEEP_MS) { await fs.unlink(x.f).catch(() => {}); removed++; }
  // Low disk: the oldest recordings go first, so the server never fills up.
  const free = () => { try { const s = statfsSync(REC_DIR); return s.bavail * s.bsize; } catch { return Infinity; } };
  if (free() < MIN_FREE) {
    for (const x of all.filter(x => existsSync(x.f)).sort((a, b) => a.t - b.t)) {
      if (free() >= WANT_FREE) break;
      await fs.unlink(x.f).catch(() => {}); removed++;
    }
  }
  if (removed) log.info?.('[TV REC] old recordings removed', { removed });
  return free();
}

const runCmd = (cmd, args) => new Promise(res => execFile(cmd, args, { timeout: 15000 }, (e, so, se) => res({ ok: !e, out: String(so || se || e?.message || '').trim() })));
const sysctl = args => runCmd('systemctl', args);
// Own systemd unit only on the VPS (root, systemd running); anywhere else (tests, a laptop) a child process.
export const canDetach = () => process.platform === 'linux' && existsSync('/run/systemd/system') && process.getuid?.() === 0 && String(process.env.TV_REC_DETACH || 'on').toLowerCase() !== 'off';

function newestFile(dir) {
  return fs.readdir(dir).then(async ns => {
    let best = null;
    // 9.12: the recorder's own file is the newest by name - a hole filled from
    // the stream window (tv-fill.js) is an older name written just now, and
    // must not look like fresh audio from the recorder.
    const n = ns.filter(x => /^\d{8}-\d{6}\.mp3$/.test(x)).sort().pop();
    if (n) { const st = await fs.stat(path.join(dir, n)).catch(() => null); if (st) best = { n, t: st.mtimeMs, size: st.size }; }
    return best;
  }).catch(() => null);
}

// deps: { channels, findSource(ch, {fresh}), ffmpegPath, log }
export function startRecorders(deps) {
  const log = deps.log || console;
  if (String(process.env.TV_RECORD || 'on').toLowerCase() === 'off') { log.info?.('[TV REC] off (TV_RECORD=off)'); return; }
  try { mkdirSync(REC_DIR, { recursive: true }); } catch (e) { log.warn?.('[TV REC] no folder for recordings', { message: String(e?.message || e) }); return; }
  const bin = [...SYSTEM_FFMPEG.filter(b => existsSync(b)), deps.ffmpegPath].filter(Boolean)[0];
  let lowDisk = false;
  const tidy = async () => { const free = await cleanup(log).catch(() => Infinity); lowDisk = free < MIN_FREE; };
  tidy(); setInterval(tidy, 10 * 60 * 1000).unref?.();

  deps.channels.forEach((ch, i) => {
    const st = recStatus[ch.key] = { title: ch.title, state: 'starting', since: null, restarts: 0, error: null, lastFile: null };
    const dir = path.join(REC_DIR, ch.key);
    mkdirSync(dir, { recursive: true });
    const argsFile = path.join(REC_DIR, '.args-' + String(ch.key).replace(/[^a-zA-Z0-9]/g, '-') + '.json'); // last working recorder command (holds the stream address: never logged)
    let lastMt = 0, fails = 0, lastArgs = null, freshNext = false, useCacheOnce = false, pendingArgs = null; st.holes = []; // owner request 73: a recorder that fell over after a healthy run restarts at once on the same address
    const useUnit = canDetach(), unit = 'yemot-rec-' + String(ch.key).replace(/[^a-zA-Z0-9]/g, '-');
    // Owner request 208 (22.12): the exact recorder command for a resolved
    // source, built in one place (normal start and token renewal alike).
    const buildArgs = (src, info) => {
      const hdr = ffmpegHeaderArgs({ 'User-Agent': UA, ...(src.referer ? { Referer: src.referer } : {}), ...(info.headers || {}) });
      return ['-hide_banner', '-loglevel', 'error', '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '10', '-rw_timeout', '15000000', ...hdr,
        '-i', info.url, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '64k',
        '-flush_packets', '1', '-f', 'segment', '-segment_time', '600', '-segment_atclocktime', '1', '-strftime', '1', '-reset_timestamps', '1',
        path.join(dir, '%Y%m%d-%H%M%S.mp3')];
    };
    const run = async () => {
      if (lowDisk) { st.state = 'paused: disk low'; return setTimeout(run, 10 * 60 * 1000).unref?.(); }
      const running = useUnit && (await sysctl(['is-active', unit])).out === 'active';
      let args = null;
      // Owner request 208: a token renewal already resolved the fresh address
      // to its exact command while the old recorder was still running; restart
      // on that command at once instead of looking the address up again (the
      // look-up could hand back an older token address, and channel 12's
      // recorder then stalled again minutes later, leaving holes in the replay).
      if (!running && pendingArgs) {
        const pa = tokenAgeMs(pendingArgs[pendingArgs.indexOf('-i') + 1]);
        if (pa === null || pa <= TOKEN_FRESH_MS) args = pendingArgs;
        pendingArgs = null;
      }
      // Owner request 76: a stall of one channel at 22:26 and 22:53 cost 3 minutes each (the
      // address was looked up again through a browser page, ~100 s). Now the first restart
      // reuses the last working address (also one kept in a file when the recorder was picked
      // up after a server restart); a fresh address only after a short run that failed again.
      if (!running && !args && !lastArgs && !freshNext) { try { const a = JSON.parse(readFileSync(argsFile, 'utf8')); if (Array.isArray(a) && a.length > 4 && a.includes('-flush_packets')) lastArgs = a; } catch {} }
      // 9.12: an address whose signed token is old is not reused (it expires ~45 min after it is given).
      const lastAge = lastArgs ? tokenAgeMs(lastArgs[lastArgs.indexOf('-i') + 1]) : null;
      if (lastAge !== null && lastAge > TOKEN_FRESH_MS && !useCacheOnce) freshNext = true;
      if (useCacheOnce) lastArgs = null;
      if (!running && args) { lastArgs = args; }
      else if (!running && lastArgs && !freshNext) { args = lastArgs; }
      else if (!running) {
      const src = await deps.findSource(ch, { fresh: !useCacheOnce && (st.restarts > 0 || freshNext) }).catch(() => ({ page: null }));
      useCacheOnce = false;
      const info = src?.page ? await resolveStreamInfo(src.page, { impersonate: !!src.impersonate, referer: src.referer || null }).catch(() => null) : null;
      if (!info?.url) {
        st.state = 'no source'; st.error = info?.error || null;
        if (fails % 5 === 0) log.warn?.('[TV REC] no source for the recorder (will retry)', { key: ch.key, fails: fails + 1, err: String(st.error || (src?.page ? 'stream address not resolved' : 'no page found')).slice(0, 120) }); // 23.12 (request 223): channel 12 sat silently on 'no source' for hours on 22.12 and nothing in the log said so
        fails++; return setTimeout(run, Math.min(30, 2 * fails) * 60 * 1000).unref?.();
      }
      args = buildArgs(src, info);
      lastArgs = args;
      }
      if (!running && args) { try { writeFileSync(argsFile, JSON.stringify(args), { mode: 0o600 }); } catch {} }
      // Owner request 71: an hour came out 56 minutes. Measured: every version change of
      // this server killed the 8 recorders with it and they came back 3-4 minutes later,
      // so the hour that held the restart was short. The recorder now runs as its own
      // systemd unit (yemot-rec-<channel>): a restart of this server leaves it recording,
      // and the new process picks the running recorder up instead of starting another.
      const exited = { done: false, code: null, sig: null }; let err = '';
      let stop = () => {}; const t0 = Date.now(); let adopted = false;
      const exitWaiters = []; const markExit = (code, sig) => { if (exited.done) return; exited.done = true; exited.code = code; exited.sig = sig; exitWaiters.forEach(f => f()); };
      if (running) {
        adopted = true; log.info?.('[TV REC] recorder already running (kept through a restart)', { key: ch.key });
      } else if (useUnit) {
        // Owner request 75: after a "stuck" stop the old unit may still be shutting down, and
        // systemd-run then says "already loaded". The old code fell back to a child process,
        // which the next deploy killed (a hole in the hour). Now: wait until the unit is gone, retry.
        let r = { ok: false, out: '' };
        for (let attempt = 0; attempt < 6 && !r.ok; attempt++) {
          if (attempt > 0) {
            await sysctl(['stop', unit]);
            await new Promise(res => setTimeout(res, 3000 * attempt));
          }
          await sysctl(['reset-failed', unit]);
          r = await runCmd('systemd-run', ['--quiet', '--collect', '--unit=' + unit, '--property=Nice=-5', '--property=TimeoutStopSec=3', '--setenv=TZ=Asia/Jerusalem', bin, ...args]);
          if (!r.ok && !/already loaded|fragment file|already exists/i.test(r.out)) break;
        }
        if (!r.ok) { log.warn?.('[TV REC] systemd-run failed; recording as a child process', { key: ch.key, err: r.out.slice(0, 160) }); }
        else adopted = true;
      }
      if (adopted) {
        // Owner request 79: a stuck ffmpeg ignores the polite stop and systemd waited ~95 s (its default) before killing it: with the 60 s detection that was a 199 s hole. Kill at once.
        stop = () => { sysctl(['kill', '--signal=SIGKILL', unit]).then(() => sysctl(['stop', unit])); };
        const poll = setInterval(async () => { if ((await sysctl(['is-active', unit])).out !== 'active') { clearInterval(poll); markExit(null, 'unit'); } }, 5000);
        poll.unref?.();
      } else {
        const p = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, TZ: 'Asia/Jerusalem' } });
        // Owner request 70: the hourly build of the replays (mastering + uploads, 8 channels
        // at once on 4 cores) starved the recorders. A recorder gets a better priority than that work.
        try { if (p.pid) os.setPriority(p.pid, -5); } catch {}
        p.stderr.on('data', d => { err = (err + d).slice(-300); });
        p.on('error', e => { st.error = String(e?.message || e).slice(0, 160); });
        p.on('close', (code, sig) => markExit(code, sig));
        stop = () => p.kill('SIGKILL');
      }
      st.state = 'recording'; st.since = new Date().toISOString(); st.error = null;
      // Stuck stream: no new audio for 60 seconds (checked every 10). Owner request 78: the file time moves only when ffmpeg flushes (every ~30 s, sometimes 40), so 45 s sometimes restarted a healthy recorder and 30 s 'holes' were logged all the time -> restart (was 75 / 20).
      const watch = setInterval(async () => {
        const nf = await newestFile(dir);
        if (nf) st.lastFile = nf.n;
        // Owner request 77: every hole in the recording is measured and logged (when audio is back), and kept
        // in the status (last 20), so a short hour can be traced to its cause without digging in the log.
        // Owner request 79: a hole = the file time jumping by more than 55 s between two flushes (the old 'not fresh for 50 s' test also fired at every start and in normal flush gaps).
        if (nf && nf.t !== lastMt) {
          if (lastMt && nf.t - lastMt > 55000) { const sec = Math.round((nf.t - lastMt) / 1000); st.holes.push({ at: new Date(lastMt).toISOString(), sec }); st.holes = st.holes.slice(-20); log.warn?.('[TV REC] hole in the recording, audio is back', { key: ch.key, sec }); }
          lastMt = nf.t;
        }
        // 9.12: the running address's token is about to run out: restart now on a fresh
        // one (a few seconds, filled from the stream window) instead of a stall later.
        // The new address is looked up first (up to ~100 s through the channel's page)
        // while the old one still records; then the switch takes only seconds.
        let runArgs = args || lastArgs; if (!runArgs) { try { runArgs = JSON.parse(readFileSync(argsFile, 'utf8')); } catch {} }
        const age = Array.isArray(runArgs) ? tokenAgeMs(runArgs[runArgs.indexOf('-i') + 1]) : null;
        if (age !== null && age > 22 * 60000 && !st.renewing) { // 9.12 measured: stuck ~30 min after the token was given
          st.renewing = true; log.info?.('[TV REC] address token is 22 min old; renewing', { key: ch.key });
          deps.findSource(ch, { fresh: true }).then(async src => {
            if (!src?.page) { st.renewing = false; return; }
            // Resolve the fresh address to its exact recorder command now,
            // while the old recorder still records; the restart then switches
            // straight onto it (request 208, see pendingArgs above).
            const info = await resolveStreamInfo(src.page, { impersonate: !!src.impersonate, referer: src.referer || null }).catch(() => null);
            if (!info?.url) { st.renewing = false; return; }
            pendingArgs = buildArgs(src, info); useCacheOnce = true; lastArgs = null; st.error = 'token renewal'; stop();
          }).catch(() => { st.renewing = false; });
        }
        if (Date.now() - t0 > STUCK_MS && (!nf || Date.now() - nf.t > STUCK_MS)) { st.error = 'stuck'; stop(); }
        else fails = 0;
      }, 5000);
      watch.unref?.();
      const onClose = () => {
        clearInterval(watch);
        freshNext = !useCacheOnce && Date.now() - t0 < 120000; // a short run: the address is probably bad, find a fresh one
        st.renewing = false;
        st.restarts++; st.state = 'restarting'; st.error = st.error || (err.trim().split('\n').pop() || ('exit ' + (exited.sig || exited.code))).slice(0, 200);
        log.warn?.('[TV REC] recording stopped; restarting', { key: ch.key, code: exited.code, signal: exited.sig, err: st.error });
        fails++; setTimeout(run, fails <= 1 ? 3000 : Math.min(10, fails) * 15000).unref?.();
      };
      if (exited.done) onClose(); else exitWaiters.push(onClose);
    };
    // Staggered, after the app has settled.
    setTimeout(run, 20000 + i * 4000).unref?.(); // 20 s (was 2 min): a deploy restart cuts the recording as briefly as possible
  });
  log.info?.('[TV REC] recorders starting', { channels: deps.channels.length, dir: REC_DIR, engine: bin });
}

// One phone piece of a recording, mastered exactly like the downloads
// (preparePhoneAudio, speech mode - owner's spec 18.11: WAV PCM, mono, 16 kHz,
// 16-bit, low cut 100 Hz, gentle noise reduction, peak at -2 dB). Returns the
// seconds made (0 at the end of the file).
export async function makeReplayPiece(bin, file, offsetSec, seconds, out) {
  const raw = out.replace(/\.wav$/, '') + '.raw.wav';
  await new Promise(res => {
    const p = spawn(bin, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(offsetSec), '-i', file, '-t', String(seconds),
      '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', raw], { stdio: ['ignore', 'ignore', 'ignore'] });
    p.on('error', () => res()); p.on('close', () => res());
  });
  const st = await fs.stat(raw).catch(() => null);
  const secs = st ? Math.max(0, (st.size - 44) / 32000) : 0;
  if (secs < 2) { await fs.unlink(raw).catch(() => {}); return 0; }
  await masterSpeech(raw, out);
  await fs.unlink(raw).catch(() => {});
  return secs;
}
// Owner, 21.11: channel 13 sounded muffled. Measured: its web stream carries
// loud added hiss above 3 kHz (all its variants; the same speech on its
// YouTube live is clean), so the peak level was set by the hiss and the speech
// came out low. Ordinary speech has 10-20 dB less above 3 kHz than below it;
// a piece where the two are close is hiss-laden, and gets a steep cut above
// 3.2 kHz (a phone line carries little above ~3.4 kHz anyway). Clean pieces
// are left exactly as they are.
export const HISS_CUT = 'lowpass=f=3200,lowpass=f=3200,lowpass=f=3200,lowpass=f=3200';
export const HISS_MARGIN_DB = 6;
function bandRms(bin, file, af) {
  return new Promise(res => {
    const p = spawn(bin, ['-hide_banner', '-i', file, '-af', af + ',astats=metadata=0:measure_perchannel=none', '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let e = ''; p.stderr.on('data', d => { e = (e + d).slice(-4000); });
    p.on('error', () => res(null));
    p.on('close', () => { const m = [...e.matchAll(/RMS level dB:\s*(-?[\d.]+|-inf)/g)].pop(); res(m ? (m[1] === '-inf' ? -120 : Number(m[1])) : null); });
  });
}
export async function hissCheck(file, bin = SYSTEM_FFMPEG.find(b => existsSync(b)) || 'ffmpeg') {
  const low = await bandRms(bin, file, 'lowpass=f=3000,lowpass=f=3000');
  const high = await bandRms(bin, file, 'highpass=f=3000,highpass=f=3000');
  if (low == null || high == null) return { hiss: false, low, high };
  return { hiss: high > -90 && high >= low - HISS_MARGIN_DB, low, high };
}
export const hissLog = []; // last pieces that needed the cut, for the status page

export async function masterSpeech(input, out) {
  const { preparePhoneAudio } = await import('./youtube-phone-audio.js');
  // preparePhoneAudio keeps its working files next to its output under fixed
  // names, so every piece is mastered in a folder of its own: pieces made at
  // the same time must never delete each other's working files (19.11).
  const work = await fs.mkdtemp(path.join(path.dirname(out), 'm-'));
  try {
    let src = input;
    const bin = SYSTEM_FFMPEG.find(b => existsSync(b)) || 'ffmpeg';
    const h = await hissCheck(input, bin).catch(() => ({ hiss: false }));
    if (h.hiss) {
      src = path.join(work, 'cut.wav');
      await new Promise((res, rej) => {
        const p = spawn(bin, ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-af', HISS_CUT, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', src], { stdio: ['ignore', 'ignore', 'pipe'] });
        let e = ''; p.stderr.on('data', d => { e = (e + d).slice(-300); });
        p.on('error', rej); p.on('close', c => c === 0 ? res() : rej(new Error('hiss cut failed: ' + e.trim().slice(-120))));
      });
      hissLog.unshift({ at: new Date().toISOString(), file: path.basename(input), lowDb: h.low, highDb: h.high }); hissLog.length = Math.min(hissLog.length, 20);
    }
    const tmpOut = path.join(work, 'out.wav');
    const r = await preparePhoneAudio(src, tmpOut, { kind: 'lesson', sampleRate: 16000 });
    await fs.rename(tmpOut, out);
    return r ? { ...r, hissCut: !!h.hiss } : r;
  } finally { await fs.rm(work, { recursive: true, force: true }).catch(() => {}); }
}

// Quality facts of a WAV piece: format from its header, levels from ffmpeg.
export async function pieceQuality(bin, wav) {
  const fd = await fs.open(wav, 'r'); const h = Buffer.alloc(44); await fd.read(h, 0, 44, 0); await fd.close();
  const fmt = { channels: h.readUInt16LE(22), sampleRate: h.readUInt32LE(24), bits: h.readUInt16LE(34) };
  const levels = await new Promise(res => {
    const p = spawn(bin, ['-hide_banner', '-i', wav, '-af', 'volumedetect', '-f', 'null', '-'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let e = ''; p.stderr.on('data', d => { e += d; }); p.on('error', () => res({}));
    p.on('close', () => res({ maxDb: Number((e.match(/max_volume:\s*(-?[\d.]+)/) || [])[1]), meanDb: Number((e.match(/mean_volume:\s*(-?[\d.]+)/) || [])[1]) }));
  });
  return { ...fmt, ...levels };
}
