// YouTube health check (owner, 16.12: "the engine must never be blocked").
// About once an hour (with a random spread, never two at once, never while one
// of the owner's downloads runs) each way out - the server's own address and
// WARP - fetches the first few kilobytes of one short, stable public video.
// A way YouTube refuses ("not a bot", or 403 on the media data) is rested at
// once, BEFORE a request of his meets it; a way that works again is reopened.
// Two tiny requests an hour - far below anything that looks like a bot.
// Result: /var/lib/yemot-data/yt-health.json (read by /deploy-status).
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { noteResult, warpProxy, BOT_RE, FORBIDDEN_RE } from './yt-route.js';

export const CANARY = 'jNQXAC9IVRw'; // "Me at the zoo": 19 s, public since 2005
const DATA = process.env.YEMOT_DATA_DIR || '/var/lib/yemot-data';

// What one check means for the way: ok, blocked (rest it) or unknown (no change).
export function classify(code, text) {
  const t = String(text || '');
  if (code === 0) return 'ok';
  if (BOT_RE.test(t) || FORBIDDEN_RE.test(t) || /HTTP Error 403/i.test(t) || /HTTP Error 429/i.test(t)) return 'blocked';
  return 'unknown';
}

export function checkArgs({ proxy = null, pluginDir = null, out = '/tmp/yt-health.part' } = {}) {
  return ['--no-warnings', '--no-playlist', '--no-part', '--test', '-f', 'worstaudio/worst', '-o', out, '--force-overwrites',
    '--socket-timeout', '20', ...(pluginDir && existsSync(pluginDir) ? ['--plugin-dirs', pluginDir] : []), ...(proxy ? ['--proxy', proxy] : []), '--', CANARY];
}

export function runCheck(bin, args, { timeoutMs = 90000, spawnImpl = spawn } = {}) {
  return new Promise(resolve => {
    let err = '';
    const p = spawnImpl(bin, args, { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, PATH: (process.env.PATH || '') + ':/usr/local/bin:/usr/bin' } });
    p.stderr?.on('data', d => { err = (err + d).slice(-800); });
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} resolve({ code: -1, err: 'timeout' }); }, timeoutMs);
    p.on('error', e => { clearTimeout(t); resolve({ code: -1, err: String(e?.message || e) }); });
    p.on('close', code => { clearTimeout(t); resolve({ code, err }); });
  });
}

let state = { at: null, ways: {} };
export async function checkOnce({ bin, pluginDir, run = runCheck, note = noteResult, proxyOf = warpProxy, log = console, busy = () => false } = {}) {
  const ways = [{ via: 'direct', proxy: null }];
  const wp = proxyOf(); if (wp) ways.push({ via: 'warp', proxy: wp });
  for (const w of ways) {
    if (busy()) { log.info?.('[YT_HEALTH] skipped: a download of the owner runs'); break; }
    const t0 = Date.now();
    const r = await run(bin, checkArgs({ proxy: w.proxy, pluginDir }));
    const verdict = classify(r.code, r.err);
    if (verdict === 'ok') note(w.via, true);
    else if (verdict === 'blocked') note(w.via, false, r.err.includes('403') ? 'unable to download video data: HTTP Error 403' : r.err);
    state.ways[w.via] = { verdict, ms: Date.now() - t0, at: new Date().toISOString(), detail: verdict === 'ok' ? '' : String(r.err || '').replace(/\s+/g, ' ').slice(-200) };
    log.info?.('[YT_HEALTH] ' + w.via + ': ' + verdict, { ms: Date.now() - t0 });
  }
  state.at = new Date().toISOString();
  try { mkdirSync(DATA, { recursive: true }); writeFileSync(DATA + '/yt-health.json', JSON.stringify(state)); } catch {}
  return state;
}

let started = false;
export function startYtHealth({ bin, pluginDir, busy, log = console, everyMin = 60, firstMin = 7 } = {}) {
  if (started || String(process.env.YT_HEALTH || 'on').toLowerCase() === 'off') return;
  started = true;
  let running = false;
  const next = ms => setTimeout(tick, ms).unref?.();
  const tick = async () => {
    if (!running) { running = true; try { await checkOnce({ bin, pluginDir, busy, log }); } catch (e) { log.warn?.('[YT_HEALTH] failed', String(e?.message || e).slice(0, 120)); } running = false; }
    next((everyMin * 0.8 + Math.random() * everyMin * 0.4) * 60e3); // 48-72 minutes, never a fixed beat
  };
  next(firstMin * 60e3);
}
