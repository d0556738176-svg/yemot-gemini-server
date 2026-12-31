// Direct YouTube download on our own server (owner, 15.11: "first download
// straight from YouTube through the server's command line; only if that fails,
// our engine and its backup keys"). The server is in Israel (Empire), so
// videos YouTube allows only in Israel also come straight. yt-dlp is tried
// with several YouTube player types in turn; a try that stops making progress
// for a minute is stopped and the next one starts. Any failure is thrown and
// the caller goes on to the paid engines exactly as before.
// YOUTUBE_DIRECT=off turns this off.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { webItem } from './web-items.js';
import { mediaHeaderArgs, mediaRequestHeaders } from './media-request-headers.js';
import { refreshMakoItem as refreshMako } from './mako-public-media.js';
import { refreshChannelItem } from './channel-catalog.js';
// 29.12: a programme of a channel's site is resolved again right before its download, like Mako's.
const refreshMakoItem = async (item, opts) => item?.channelPage ? refreshChannelItem(item, opts) : refreshMako(item, opts);
import { downloadStreamMedia, streamDownloaderPath, smallPicture } from './stream-media-download.js';
import { sniffPage, browserAvailable } from './browser-media.js';
import { streamlinkResolve, streamlinkPath } from './streamlink-media.js';
import { youtubeRoutes, noteResult, noteStall, BOT_RE, isBlock, restingError, background, userDownloadStarted, backgroundPace, isBg, ytGate, cachedInfo, rememberInfo, forgetInfo } from './yt-route.js';

const require = createRequire(import.meta.url);
// /usr/local/bin/yt-dlp is the up-to-date standalone build the server
// refreshes every night (the copy inside node_modules can be months old).
export function ytdlpPath(env = process.env) {
  if (env.YTDLP_PATH) return env.YTDLP_PATH;
  if (existsSync('/usr/local/bin/yt-dlp')) return '/usr/local/bin/yt-dlp';
  try { return path.join(path.dirname(require.resolve('youtube-dl-exec/package.json')), 'bin', 'yt-dlp'); }
  catch { return 'yt-dlp'; }
}

// Player types tried in order ('' = yt-dlp's own default choice).
export const CLIENTS = ['', 'tv,web_safari', 'android_vr', 'web_embedded,mweb'];

// 2.12 (owner): YouTube asks a "proof of origin" (PO token) from the web
// player types; without it the media stream stalls or answers 403 - the
// stalls of 1.12 evening. A local token maker (bgutil, installed by
// deploy/vps/potoken-setup.sh, listening on 127.0.0.1:4416 only) gives yt-dlp
// the token through its plugin. While the maker answers, the first try is
// the mweb player WITH a token (yt-dlp's own recommended setup); the old
// player types stay after it, so nothing is lost when it is down.
export const POT_PLUGIN_DIR = process.env.YTDLP_PLUGIN_DIR || '/opt/yemot/ytdlp-plugins';
const POT_URL = process.env.POT_PROVIDER_URL || 'http://127.0.0.1:4416';
let potCache = { at: 0, ok: false };
export async function potReady(now = Date.now(), fetchImpl = globalThis.fetch) {
  if (String(process.env.YT_POT || 'on').toLowerCase() === 'off' || !existsSync(POT_PLUGIN_DIR)) return false;
  if (now - potCache.at < 60000) return potCache.ok;
  let ok = false;
  try { const r = await fetchImpl(POT_URL + '/ping', { signal: AbortSignal.timeout(3000) }); ok = r.ok; } catch {}
  potCache = { at: now, ok };
  return ok;
}
export async function clientsNow(base = CLIENTS) { return (await potReady()) ? ['mweb', ...base] : base; }

export function directEnabled(env = process.env) {
  return String(env.YOUTUBE_DIRECT || 'on').toLowerCase() !== 'off';
}

// 31.12: an upright video (1080x1920) is 1920 high, so "height up to 1080" gave only its 480x854 picture. YouTube's
// videos are chosen by the short side of the picture ("res" in yt-dlp); in the same size H.264 first (plays everywhere).
export const videoPick = height => ['-f', 'bestvideo+bestaudio[ext=m4a]/bestvideo+bestaudio/best', '-S', 'res:' + (Number(height) || 720) + ',vcodec:h264'];
export function formatFor(mode, height) {
  // Owner, 15.11: the best sound YouTube has (usually Opus ~160k, else AAC).
  // 7.12: a player type with no sound-only file gives the smallest picture with
  // it, not the biggest (a 10-minute talk came down as 26 MB instead of ~11).
  if (mode !== 'video') return 'bestaudio/best[height<=360]/best';
  const h = Number(height) || 720;
  return `bestvideo[height<=${h}][vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[height<=${h}]+bestaudio/best[height<=${h}]/best`;
}

// 24.12 (owner request 233: "as fast as possible from the server, and not
// blocked"): the media file straight from the server came as ONE long request,
// which YouTube slows to about playing speed. Measured live 24.12 (the split
// way): songs of 2-5 MB took 8-19 s at 1.4-4 Mbit/s in one piece, while a
// 50 MB file ran at 38 Mbit/s - the throttle bites after the first bytes.
// Fetched in 2M ranges (--http-chunk-size, the cases the 15.12 diag probe
// measured on this server) every range is a fresh request at full speed.
// Owner downloads only, and only where the media comes straight (the split
// way and the direct way): the background news keep their gentle single-piece
// way through WARP, and the WARP way itself is the bottleneck there, not the
// request shape. BRANCH2_DIRECT_CHUNK=off turns it off.
export function directChunk(env = process.env) {
  const v = String(env.BRANCH2_DIRECT_CHUNK ?? '2M').trim();
  return /^\d+[KM]$/.test(v) ? v : null;
}

// A video YouTube no longer gives anyone (removed, private, unavailable).
export const BG_AUDIO_FORMAT = 'bestaudio[abr<=80][abr>=40]/worstaudio[abr>=40]/bestaudio/best[height<=360]/best';
export const SOFT_RE = /Requested format is not available/i;
export const GONE_RE = /Video unavailable|Private video|This video has been removed|This video is no longer available|account associated with this video has been terminated/i;
export function argsFor(videoId, output, { chunk = null, mode = 'audio', height, client = '', ffmpegPath, target = null, impersonate = false, referer = null, httpHeaders = null, cookie = null, proxy = null, parallel = 1, infoFile = null, small = false } = {}) {
  // 7.12 (owner): through WARP one connection gave ~1.5 Mbit/s; YouTube's file
  // is fetched as DASH pieces (formats=dashy), `parallel` of them at once.
  const par = !target && Number(parallel) > 1 ? Math.min(16, Math.floor(Number(parallel))) : 0;
  const a = ['--no-warnings', '--no-playlist', '--newline', '--no-part', '--force-overwrites', '--no-cache-dir',
    // 2.12: YouTube one piece at a time (4 parallel pieces looked like a bot); other sites as before.
    '--retries', '3', '--fragment-retries', '5', '--socket-timeout', '30', '--concurrent-fragments', target ? '4' : String(par || 1),
    // 7.12 (owner): WARP gives ~1 Mbit/s. Extension 11's background downloads
    // only become 8/16 kHz phone files, so they take YouTube's small sound
    // file (opus ~50-70 kbit/s or m4a 48k) - 2-3 times fewer bytes, the same
    // phone sound, and no extra requests. The owner's downloads keep the best.
    ...(!target && mode === 'video' ? videoPick(height) : ['-f', target && mode !== 'video' ? (small ? 'bestaudio/worst[height>=140]/worst/best*' : 'bestaudio/best/best*') : (mode === 'audio' && isBg() ? BG_AUDIO_FORMAT : formatFor(mode, height))]), '-o', output,
    '--print', 'after_move:TITLE:%(title)s', '--print', 'after_move:FMT:%(format_id)s|%(height)s|%(abr)s', '--no-simulate', '--progress'];
  if (mode === 'video') a.push('--merge-output-format', 'mp4');
  if (ffmpegPath) a.push('--ffmpeg-location', ffmpegPath);
  const ytArgs = infoFile ? [] : [client ? 'player_client=' + client : '', par ? 'formats=dashy' : ''].filter(Boolean);
  if (ytArgs.length) a.push('--extractor-args', 'youtube:' + ytArgs.join(';'));
  if (!infoFile && !target && existsSync(POT_PLUGIN_DIR)) a.push('--plugin-dirs', POT_PLUGIN_DIR);
  if (impersonate) a.push('--impersonate', 'chrome');
  if (target) a.push('--abort-on-unavailable-fragments');
  // Phone audio is decoded/remuxed by our shared conversion stage. A second
  // yt-dlp container-fixup pass can fail after all HLS bytes were downloaded.
  if (target && mode !== 'video') a.push('--fixup', 'never');
  a.push(...mediaHeaderArgs(httpHeaders));
  if (cookie && !/[\r\n]/.test(cookie)) a.push('--add-headers', 'Cookie:' + cookie); // browser engine, this download only
  // A player found inside another page (e.g. Vimeo) plays only for that page.
  if (referer) a.push('--referer', referer);
  if (proxy) a.push('--proxy', proxy); // 29.11: YouTube through WARP (yt-route.js)
  // 15.12: YouTube's file asked in ranges (each range at full speed; one long
  // request is slowed down to about the playing speed).
  if (chunk && /^\d+[KM]$/.test(String(chunk))) a.push('--http-chunk-size', String(chunk));
  if (infoFile) a.push('--load-info-json', infoFile);
  else a.push('--', target || videoId);
  return a;
}

// 10.12 (owner: "Tatte Tetaher" to הנבחרים came out in low quality): YouTube
// now hands some player types (mweb first of all) only its old 360p file
// (format 18: small picture, ~96k sound) for both video and sound. yt-dlp then
// falls back to it without any error, so the download "succeeded" at 360p.
// Every download now tells what it got; a low one is kept aside, the next
// player type is tried, and the best one wins.
export function parseFormat(t) {
  const [id = '', h = '', abr = ''] = String(t || '').trim().split('|');
  const num = x => (/^\d+(\.\d+)?$/.test(x) ? Number(x) : null);
  return { id, height: num(h), abr: num(abr) };
}
// 0 = as good as asked; otherwise how good (to keep the best of the low ones).
export function lowScore(fmt, mode, height) {
  if (!fmt) return 0; // unknown: trusted as before
  const ids = String(fmt.id).split('+');
  if (mode === 'video') {
    const want = Math.min(Number(height) || 720, 720);
    if (fmt.height != null && fmt.height >= want) return 0;
    if (fmt.height == null && !ids.includes('18')) return 0;
    return 1 + (fmt.height || 0);
  }
  if (isBg()) return 0; // extension 11 asks for the small sound on purpose
  // 23.12 (live log): YouTube's own sound file 251 of a song came at 99 kbit/s
  // and was called "low" (the bar was 100) - the same song was downloaded a
  // second time for nothing. Low now means YouTube's old 360p file or sound
  // under 64 kbit/s.
  if (ids.includes('18') || (fmt.abr != null && fmt.abr < 64)) return 1 + (fmt.abr || 0);
  return 0;
}

// "[download]  42.0% of   10.05MiB at ..." -> { done, total } in bytes
export function parseProgress(line) {
  const m = /\[download\]\s+([\d.]+)% of\s+~?\s*([\d.]+)\s*(KiB|MiB|GiB|B)\b/.exec(line);
  if (!m) return null;
  const mult = { B: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3 }[m[3]];
  const total = Math.round(Number(m[2]) * mult);
  return { done: Math.round(total * Number(m[1]) / 100), total };
}

function runOnce(bin, args, { signal, stallMs, onProgress, onFormat }) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PATH: (process.env.PATH || '') + ':/usr/local/bin:/usr/bin' } });
    let title = null, err = '', timer;
    const stall = () => { clearTimeout(timer); timer = setTimeout(() => { p.kill('SIGKILL'); reject(Object.assign(new Error('direct download stalled'), { code: 'direct_stalled' })); }, stallMs); };
    const onAbort = () => { p.kill('SIGKILL'); reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); };
    signal?.addEventListener('abort', onAbort, { once: true });
    stall();
    p.stdout.on('data', d => {
      stall();
      for (const line of String(d).split('\n')) {
        if (line.startsWith('TITLE:')) title = line.slice(6).trim();
        if (line.startsWith('FMT:')) onFormat?.(parseFormat(line.slice(4)));
        const pr = parseProgress(line);
        if (pr) onProgress?.(pr);
      }
    });
    p.stderr.on('data', d => { stall(); err = (err + d).slice(-2000); });
    p.on('error', e => { clearTimeout(timer); reject(e); });
    p.on('close', code => {
      clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
      if (code === 0) resolve(title);
      else reject(Object.assign(new Error((err.trim().split('\n').filter(Boolean).pop() || 'yt-dlp exit ' + code).slice(0, 300)), { code: 'direct_failed' }));
    });
  });
}

// Get YouTube's info and file addresses through one way (16.12: WARP), without
// downloading the media. Used so the player request can go through WARP while
// the fast media data still comes straight from the server's own address.
function captureInfo(bin, args, { signal, timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PATH: (process.env.PATH || '') + ':/usr/local/bin:/usr/bin' } });
    let out = '', err = '', done = false, timer = null;
    const finish = (fn, v) => { if (done) return; done = true; if (timer) clearTimeout(timer); signal?.removeEventListener('abort', onAbort); fn(v); };
    const onAbort = () => { p.kill('SIGKILL'); finish(reject, Object.assign(new Error('aborted'), { name: 'AbortError' })); };
    timer = setTimeout(() => { p.kill('SIGKILL'); finish(reject, Object.assign(new Error('yt-dlp info timed out'), { code: 'direct_failed' })); }, timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    p.stdout.on('data', d => { out += d; if (out.length > 64 * 1024 * 1024) { p.kill('SIGKILL'); finish(reject, Object.assign(new Error('yt-dlp info too large'), { code: 'direct_failed' })); } });
    p.stderr.on('data', d => { err = (err + d).slice(-2000); });
    p.on('error', e => finish(reject, e));
    p.on('close', code => {
      if (code === 0) finish(resolve, out);
      else finish(reject, Object.assign(new Error((err.trim().split('\n').filter(Boolean).pop() || 'yt-dlp exit ' + code).slice(0, 300)), { code: 'direct_failed' }));
    });
  });
}

// 16.12 (owner request 131, measured live): YouTube blocked the server's own
// player request with "not a bot", but a file address obtained through WARP
// downloaded straight from the server at 8-15 Mbit/s (vs ~1 Mbit/s through
// WARP itself). So on the WARP way, ask WARP only for the info JSON, then try
// the media directly first; if the media refuses, use the same info via WARP.
export async function tryWarpSplit({ videoId, output, mode, height, ffmpegPath, signal, onProgress, log, proxy, maxBytes, stallMs, bin, withCaptions, deferCaptions }) {
  const infoFile = output + '.warp-info.json';
  try {
    let raw = cachedInfo(videoId), fromCache = !!raw;
    try {
      const extArgs = ['--no-warnings', '--no-playlist', '--skip-download', '-J',
        ...(existsSync(POT_PLUGIN_DIR) ? ['--plugin-dirs', POT_PLUGIN_DIR] : []),
        '--proxy', proxy, '--', videoId];
      if (!raw) raw = await ytGate(() => captureInfo(bin, extArgs, { signal, timeoutMs: 120000 }), { signal });
      else log.info?.('[DIRECT] YouTube info reused (no new request to YouTube)', { videoId });
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      log.warn?.('[DIRECT] WARP info failed; trying the usual WARP download', { videoId, message: String(e?.message || e).slice(0, 200) });
      return isBlock('warp', e?.message) ? { blocked: e.message } : null;
    }
    let info = null;
    try { info = JSON.parse(raw); } catch {}
    if (!info || !Array.isArray(info.formats)) {
      if (fromCache) forgetInfo(videoId);
      log.warn?.('[DIRECT] WARP info was not readable; trying the usual WARP download', { videoId });
      return null;
    }
    if (!fromCache) rememberInfo(videoId, raw);
    await fs.writeFile(infoFile, raw);
    let directErr = null;
    try {
      await fs.rm(output, { force: true });
      let fmt = null;
      const t0 = Date.now();
      const chunk = directChunk();
      const title = await runOnce(bin, argsFor(videoId, output, { mode, height, ffmpegPath, proxy: null, infoFile, chunk }), { signal, stallMs, onProgress, onFormat: f => { fmt = f; } });
      const { size } = await fs.stat(output);
      if (!size) throw Object.assign(new Error('empty file'), { code: 'direct_failed' });
      if (size > maxBytes) { await fs.rm(output, { force: true }); throw Object.assign(new Error('Source exceeds supported size'), { code: 'too_large' }); }
      const secs = Math.max(1, (Date.now() - t0) / 1000);
      log.info?.('[DIRECT] split download: WARP got the address, the media came straight from the server', { videoId, mode, via: 'warp+direct', bytes: size, seconds: Math.round(secs), mbit: Math.round(size * 8 / secs / 1e5) / 10, chunk, format: fmt?.id || null, height: fmt?.height ?? null, abr: fmt?.abr ?? null });
      noteResult('warp', true);
      return { result: await finishDirect({ videoId, output, mode, client: '', title: title || String(info.title || ''), withCaptions, bin, log, proxy, target: undefined, web: null, ffmpegPath, deferCaptions }) };
    } catch (e) {
      if (e?.name === 'AbortError' || e?.code === 'too_large') throw e;
      directErr = e;
      log.warn?.('[DIRECT] split: direct media failed; trying WARP for the media', { videoId, message: String(e?.message || e).slice(0, 200) });
    }
    try {
      await fs.rm(output, { force: true });
      let fmt = null;
      const t0 = Date.now();
      const title = await runOnce(bin, argsFor(videoId, output, { mode, height, ffmpegPath, proxy, infoFile }), { signal, stallMs, onProgress, onFormat: f => { fmt = f; } });
      const { size } = await fs.stat(output);
      if (!size) throw Object.assign(new Error('empty file'), { code: 'direct_failed' });
      if (size > maxBytes) { await fs.rm(output, { force: true }); throw Object.assign(new Error('Source exceeds supported size'), { code: 'too_large' }); }
      const secs = Math.max(1, (Date.now() - t0) / 1000);
      log.info?.('[DIRECT] split download: WARP got the address and the media', { videoId, mode, via: 'warp+load', bytes: size, seconds: Math.round(secs), mbit: Math.round(size * 8 / secs / 1e5) / 10, format: fmt?.id || null, height: fmt?.height ?? null, abr: fmt?.abr ?? null });
      noteResult('warp', true);
      return { result: await finishDirect({ videoId, output, mode, client: '', title: title || String(info.title || ''), withCaptions, bin, log, proxy, target: undefined, web: null, ffmpegPath, deferCaptions }) };
    } catch (e) {
      if (e?.name === 'AbortError' || e?.code === 'too_large') throw e;
      log.warn?.('[DIRECT] split: WARP media from the fetched address failed', { videoId, message: String(e?.message || directErr?.message || e).slice(0, 200) });
      forgetInfo(videoId); // its addresses were refused: the next try asks afresh
      return null;
    }
  } finally {
    await fs.rm(infoFile, { force: true }).catch(() => {});
  }
}

// Downloads to `output`; returns { bytes, title, client }. Throws when every
// player type failed (the caller then uses the engines).
// The last downloads from other websites, for /branch2-diag (no tokens:
// site and path only).
export const webEvents = [];
function webEvent(web, ok, engine, message) {
  if (!web) return;
  let where = ''; try { const u = new URL(web.page || web.url); where = u.hostname + u.pathname.slice(0, 80); } catch {}
  webEvents.push({ at: new Date().toISOString(), where, title: String(web.title || '').slice(0, 60), ok, engine, ...(message ? { message: String(message).replace(/\*?~hmac=[0-9a-f]+/gi, '[ticket]').slice(0, 500) } : {}) });
  if (webEvents.length > 100) webEvents.shift();
}

// Real length of a downloaded file (ffprobe), or null.
export function fileSeconds(file) {
  return new Promise(resolve => {
    const bin = ['/usr/bin/ffprobe', '/usr/local/bin/ffprobe'].find(b => existsSync(b)) || 'ffprobe';
    const p = spawn(bin, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = ''; p.stdout.on('data', d => { out += d; });
    const t = setTimeout(() => p.kill('SIGKILL'), 30000);
    p.on('error', () => { clearTimeout(t); resolve(null); });
    p.on('close', () => { clearTimeout(t); const n = Number(out.trim()); resolve(Number.isFinite(n) && n > 0 ? n : null); });
  });
}

export async function directDownload(videoId, output, opts = {}) {
  const log = opts.log || console;
  const web = await webItem(videoId).catch(() => null);
  // 19.11: a website file is named after the title the site shows (search
  // result), not the downloader's guess ("2289_ab2dbe52695dfda").
  const fix = r => (web?.title && r ? { ...r, title: web.title } : r);
  let first = null, firstErr = null, firstSec = null;
  try { first = await directDownloadPlain(videoId, output, opts); }
  catch (e) {
    if (e?.name === 'AbortError' || e?.code === 'too_large' || opts.signal?.aborted || !web) throw e;
    firstErr = e;
  }
  if (first) {
    // 19.11: a site page can hold an advert or a preview beside the real
    // recording (mako: a 20-second file for a 5-minute item). A file much
    // shorter than the site's own length is replaced by what the page's
    // player really plays (browser engine), when that is longer.
    const want = Number(web?.durationSec) || 0;
    if (!web || web.live || want < 60) { if (web) webEvent(web, true, first.client || 'yt-dlp', first.stats?.offered ? 'picture sizes the site offers: ' + first.stats.offered : ''); return fix(first); }
    firstSec = await fileSeconds(output);
    if (!firstSec || firstSec >= want * 0.6) { webEvent(web, true, first.client || 'yt-dlp', first.stats?.offered ? 'picture sizes the site offers: ' + first.stats.offered : ''); return fix(first); }
    log.warn?.('[DIRECT] the site gave a much shorter file than the recording; trying the page player', { videoId, gotSec: Math.round(firstSec), wantSec: want });
  }
  if (!(browserAvailable() || streamlinkPath())) {
    if (first) { webEvent(web, true, (first.client || 'yt-dlp') + ' (short)', 'only ' + Math.round(firstSec) + 's of ' + web.durationSec + 's'); return fix(first); }
    webEvent(web, false, 'plain', firstErr?.message || firstErr); throw firstErr;
  }
  // Owner, 18.11: every site we can. The page is opened again in the
  // browser engine (fresh addresses and cookies, which expire) and what its
  // player plays is downloaded with the same tools.
  const pageUrl = web.page || web.url;
  const sl = await streamlinkResolve(pageUrl).catch(() => null);
  const s = await sniffPage(pageUrl, { timeoutMs: 30000, log }).catch(() => null);
  const target = first ? output + '.player' : output;
  for (const m of [...(sl ? [{ url: sl.url, headers: sl.headers, cookie: null }] : []), ...(s?.media || [])]) {
    try {
      const fresh = { ...web, url: m.url, alternateUrls: [], referer: m.headers?.Referer || web.page || web.url, httpHeaders: mediaRequestHeaders(m.headers), cookie: m.cookie || null, impersonate: false };
      const r = await directDownloadPlain(videoId, target, { ...opts, webOverride: fresh });
      if (first) {
        const sec = await fileSeconds(target);
        if (!sec || sec <= firstSec * 1.2) { await fs.rm(target, { force: true }).catch(() => {}); continue; }
        await fs.rename(target, output);
        log.info?.('[DIRECT] the full recording came from the page player', { videoId, sec: Math.round(sec) });
      }
      log.info?.('[DIRECT] downloaded through the browser engine', { videoId, bytes: r.bytes });
      webEvent(web, true, 'browser/streamlink');
      return fix(r);
    } catch (e2) {
      if (e2?.name === 'AbortError' || e2?.code === 'too_large') throw e2;
      log.warn?.('[DIRECT] browser engine address failed', { videoId, message: String(e2?.message || e2).slice(0, 160) });
    }
  }
  if (first) { webEvent(web, true, (first.client || 'yt-dlp') + ' (short)', 'only ' + Math.round(firstSec) + 's of ' + web.durationSec + 's; the page player gave nothing longer'); return fix(first); }
  webEvent(web, false, 'all', (firstErr?.message || firstErr) + (s ? ' | browser found ' + (s.media?.length || 0) + ' media' : ' | browser not run'));
  throw firstErr;
}

// 21.11: joining the picture and sound of a download (yt-dlp, N_m3u8DL-RE)
// is done with the server's own ffmpeg: the bundled one crashed on a mako
// episode ("Postprocessing: libpostproc ...") and the video never came.
const SERVER_FFMPEG = ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(b => existsSync(b)) || null;
async function directDownloadPlain(videoId, output, opts = {}) {
  // 2.12: the owner's own downloads are counted, so the news wait for them.
  const release = background.getStore() ? () => {} : userDownloadStarted();
  try { return await directDownloadInner(videoId, output, opts); } finally { release(); }
}
// Captions (owner, 15.11): fetched separately, never able to fail the download.
async function finishDirect({ videoId, output, mode, client, title, withCaptions, bin, log, proxy, target, web, ffmpegPath, deferCaptions = false }) {
  let captions = [];
  // 15.12 (measured): fetching the captions for the downloadable copy's
  // lyrics took 12-33 s on the live server and held up the phone playback
  // of every new song. For a phone-audio download the caller can ask for
  // the captions in the background instead: they run while the sound is
  // mastered and uploaded, and the download returns at once. Video keeps
  // the old awaited way (the captions are burned/embedded into the file).
  if (withCaptions && mode !== 'video' && deferCaptions) {
    const captionsPromise = (async () => {
      const caps = await directCaptions(videoId, output, { bin, client, log, proxy, target, impersonate: !!web?.impersonate, referer: web?.referer, httpHeaders: web?.httpHeaders }).catch(() => []);
      if (caps.length) await fs.writeFile(output + '.lyrics.txt', lyricsText(caps)).catch(() => {});
      return caps;
    })();
    captionsPromise.catch(() => {});
    return { bytes: (await fs.stat(output)).size, title, client, captions: [], captionsPromise };
  }
  if (withCaptions) {
    captions = await directCaptions(videoId, output, { bin, client, log, proxy, target, impersonate: !!web?.impersonate, referer: web?.referer, httpHeaders: web?.httpHeaders }).catch(() => []);
    if (captions.length && mode === 'video' && ffmpegPath) await embedCaptions(output, captions, ffmpegPath).catch(e => log.warn?.('[DIRECT] captions not embedded', { videoId, message: String(e?.message || e).slice(0, 120) }));
    if (captions.length) await fs.writeFile(output + '.lyrics.txt', lyricsText(captions)).catch(() => {});
  }
  return { bytes: (await fs.stat(output)).size, title, client, captions: captions.map(c => c.lang) };
}

async function directDownloadInner(videoId, output, { mode = 'audio', height, ffmpegPath: ffmpegGiven, signal, onProgress, log = console, maxBytes = Infinity, stallMs = 60000, clients = null, bin = ytdlpPath(), withCaptions = true, webOverride = null, deferCaptions = false } = {}) {
  clients ||= await clientsNow();
  const ffmpegPath = (process.env.DOWNLOAD_FFMPEG_PATH && existsSync(process.env.DOWNLOAD_FFMPEG_PATH) ? process.env.DOWNLOAD_FFMPEG_PATH : null) || SERVER_FFMPEG || ffmpegGiven;
  if (!/^[A-Za-z0-9_-]{11}$/.test(String(videoId || ''))) throw Object.assign(new Error('invalid video id'), { code: 'invalid_video' });
  // A video from another website (web-items.js): its own link, no YouTube player types.
  const web = webOverride || await refreshMakoItem(await webItem(videoId));
  const targets = web ? [web.url, ...(web.alternateUrls || [])] : [];
  if (web) clients = targets.map(() => '');
  // Use the separately installed, free streaming tool for public web media.
  // YouTube keeps its existing player/download path.
  let streamFail = null;
  if (web && streamDownloaderPath()) {
    for (const [ti, target] of targets.entries()) {
      // A new address of the same recording at the same server, for a try that goes on from where the last one stopped.
      const refresh = webOverride || !(web.channelPage || /(?:^|\.)mako\.co\.il$/i.test((() => { try { return new URL(web.page).hostname; } catch { return ''; } })())) ? null : async () => {
        const w = await refreshMakoItem(await webItem(videoId), { fresh: true }), u = [w.url, ...(w.alternateUrls || [])], host = new URL(target).hostname;
        const url = u.find(x => new URL(x).hostname === host) || (ti === 0 && u.length === 1 ? u[0] : null);
        return url && new URL(url).pathname === new URL(target).pathname ? { url, httpHeaders: w.httpHeaders, referer: w.referer } : null;
      };
      try { return await downloadStreamMedia({ ...web, url: target }, output, { mode, height, ffmpegPath, signal, maxBytes, stallMs, refresh, log, onProgress: p => onProgress?.({ done: p.percent, total: 100 }) }); }
      catch (e) {
        if (e?.name === 'AbortError' || e?.code === 'too_large') throw e;
        streamFail = (streamFail ? streamFail + ' // ' : '') + String(e?.message || e).replace(/[?&~](?:hdnea|hmac|token|sig|exp)[^ ]*/gi, '[ticket]').slice(0, 700);
        log.warn?.('[DIRECT] stream tool failed; trying next free path', { videoId, code: e?.code || 'direct_failed', message: streamFail });
      }
    }
  }
  let last = null;
  let kept = null; // the best low-quality result so far (10.12)
  const keptPath = output + '.low';
  // 29.11 (owner): YouTube is reached by the way yt-route.js picks (the
  // server's own address, else the WARP proxy); a "not a bot" answer stops
  // that way at once - the other player types would only knock again.
  const routes = web ? [{ via: 'site', args: [] }] : youtubeRoutes();
  if (!routes.length) { log.warn?.('[DIRECT] YouTube is resting this server; not knocking now', { videoId }); throw restingError(); }
  // 23.12 (owner: as fast as possible, never blocked; measured over 72 h of
  // the live log): YouTube refused the server's OWN address the player
  // request ("not a bot") on nearly every first try, and each such try cost
  // 20-60 s before the way that works - the player asked through WARP, the
  // file itself straight from the server at 3-38 Mbit/s - even began. Every
  // refused try also deepened the server's bad name. So for the owner's
  // downloads that way now comes FIRST; the server's own address is asked
  // only if it fails. BRANCH2_SPLIT_FIRST=off restores the old order.
  let splitTried = false, splitBlocked = false;
  const warpRoute = routes.find(r => r.via === 'warp');
  if (!web && !isBg() && warpRoute && String(process.env.BRANCH2_SPLIT_FIRST || 'on').toLowerCase() !== 'off') {
    splitTried = true;
    const split = await tryWarpSplit({ videoId, output, mode, height, ffmpegPath, signal, onProgress, log, proxy: warpRoute.args[1], maxBytes, stallMs, bin, withCaptions, deferCaptions });
    if (split?.result) { await fs.rm(keptPath, { force: true }).catch(() => {}); return split.result; }
    if (split?.blocked) { splitBlocked = true; noteResult('warp', false, split.blocked); last = Object.assign(new Error(split.blocked), { code: 'direct_failed' }); }
    log.warn?.('[DIRECT] the WARP+direct way did not give the file; trying the other ways', { videoId, blocked: !!split?.blocked });
  }
  for (const [routeIndex, route] of routes.entries()) {
  if (splitBlocked && route.via === 'warp') continue; // WARP just refused: not knocked again now
  let stalls = 0, secondChance = false, gone = 0, soft = 0;
  const proxy = route.via === 'warp' ? route.args[1] : null;
  if (!web && route.via === 'warp' && !isBg() && !splitTried) {
    const split = await tryWarpSplit({ videoId, output, mode, height, ffmpegPath, signal, onProgress, log, proxy, maxBytes, stallMs, bin, withCaptions, deferCaptions });
    if (split?.blocked) { noteResult('warp', false, split.blocked); last = Object.assign(new Error(split.blocked), { code: 'direct_failed' }); break; }
    if (split?.result) { await fs.rm(keptPath, { force: true }).catch(() => {}); return split.result; }
  }
  // 7.12 (owner), measured on the server: through WARP 8 parallel pieces were no
  // faster (the WARP line itself gives ~1 Mbit/s in all) and broke mweb, so they
  // are off (BRANCH2_WARP_PARALLEL=8 turns them on). What helped: the default
  // player gives the sound-only file - 7.9 MB in 55 s - where mweb gave 28.1 MB
  // in 184 s for the same talk. So through WARP the default player goes first.
  const parallel = !web && route.via === 'warp' && !isBg() ? Math.max(1, Number(process.env.BRANCH2_WARP_PARALLEL ?? 1) || 1) : 1;
  // 10.12: for a video the default player goes first everywhere - mweb now gets
  // only YouTube's old 360p file, so starting with it cost a whole download.
  // 15.12 (measured on the live server): the mweb player now hands this
  // server only YouTube's old 360p file (format 18) for sound too - three
  // songs that day each wasted a whole 15-31 s download on it before the
  // default player downloaded the real sound file. So the default player
  // goes first for sound as well (as it already did for video and through
  // WARP); a low result from it is kept aside and the other players,
  // mweb last, are still tried for a better one.
  const order = web ? clients
    : [...clients.filter(c => c !== 'mweb'), ...clients.filter(c => c === 'mweb')].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : 0));
  for (const [attempt, client] of order.entries()) {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    const t0 = Date.now();
    try {
      await fs.rm(output, { force: true });
      if (!web) await backgroundPace();
      let fmt = null;
      const title = await (web ? (f => f()) : (f => ytGate(f, { signal })))(() => runOnce(bin, argsFor(videoId, output, { mode, height, client, ffmpegPath, target: targets[attempt], small: smallPicture(web, mode), impersonate: !!web?.impersonate, referer: web?.referer || null, httpHeaders: web?.httpHeaders, cookie: web?.cookie || null, proxy, parallel, chunk: (!web && route.via === 'direct' && !isBg()) ? directChunk() : null }), { signal, stallMs, onProgress, onFormat: f => { fmt = f; } }));
      const { size } = await fs.stat(output);
      if (!size) throw Object.assign(new Error('empty file'), { code: 'direct_failed' });
      if (size > maxBytes) { await fs.rm(output, { force: true }); throw Object.assign(new Error('Source exceeds supported size'), { code: 'too_large' }); }
      if (!web) noteResult(route.via, true);
      const secs = Math.max(1, (Date.now() - t0) / 1000);
      log.info?.('[DIRECT] downloaded straight from YouTube', { videoId, mode, client: client || 'default', via: route.via, parallel, bytes: size, seconds: Math.round(secs), mbit: Math.round(size * 8 / secs / 1e5) / 10, format: fmt?.id || null, height: fmt?.height ?? null, abr: fmt?.abr ?? null });
      const low = web ? 0 : lowScore(fmt, mode, height);
      if (low) {
        log.warn?.('[DIRECT] lower quality than asked; trying the next player type', { videoId, mode, client: client || 'default', format: fmt?.id, height: fmt?.height ?? null, abr: fmt?.abr ?? null });
        if (!kept || low > kept.low) { await fs.rename(output, keptPath); kept = { low, title, client, fmt }; } else await fs.rm(output, { force: true });
        // 16.12 (owner request 131): a low file from the server's own address
        // is YouTube starting to distrust that address. Asking its other
        // player types there is what turned a soft answer into "not a bot"
        // this morning, so leave that way alone and let WARP try for better.
        if (route.via === 'direct' && routes.slice(routeIndex + 1).some(r => r.via === 'warp')) {
          log.warn?.('[DIRECT] low quality on direct; leaving that address alone for WARP', { videoId, mode, client: client || 'default', format: fmt?.id, height: fmt?.height ?? null, abr: fmt?.abr ?? null });
          break;
        }
        continue;
      }
      await fs.rm(keptPath, { force: true }).catch(() => {});
      return await finishDirect({ videoId, output, mode, client, title, withCaptions, bin, log, proxy, target: targets[attempt], web, ffmpegPath, deferCaptions });
    } catch (e) {
      if (e?.name === 'AbortError' || e?.code === 'too_large') throw e;
      last = e;
      log.warn?.('[DIRECT] try failed', { videoId, mode, client: client || 'default', via: route.via, message: String(e?.message || e).slice(0, 200) });
      if (!web && isBlock(route.via, e?.message)) {
        // 7.12 (owner): the mweb player refused on the server's own address is
        // not the address refused - the default player got full speed (79 Mbit/s)
        // the same day. One more try with it there before the slower WARP.
        if (route.via === 'direct' && client === 'mweb' && !secondChance && order.includes('') && !isBg()) { secondChance = true; const i = order.indexOf(''); if (i > attempt) continue; }
        noteResult(route.via, false, e.message); break;
      }
      // 7.12 (owner check): a removed/private video answered "Video unavailable"
      // to all 5 player types, again and again - two player types saying so is
      // enough; the other ways are not knocked (fewer requests = less bot risk).
      if (!web && GONE_RE.test(String(e?.message || '')) && ++gone >= 2) { e.code = 'video_unavailable'; throw e; }
      // 23.12 (live log): through WARP YouTube gave extension 11 NO media at
      // all ("Requested format is not available" - our formats always end in
      // "best", so nothing at all was offered) to all 5 player types, for the
      // same videos every few minutes: hundreds of knocks an hour from the
      // address extension 2 also uses. Twice on one way is a quiet refusal:
      // the way is left at once; for the background lanes it counts as a
      // "not a bot" (they rest), the owner's download goes to the next way.
      if (!web && SOFT_RE.test(String(e?.message || '')) && ++soft >= 2) {
        if (isBg()) { noteResult(route.via, false, 'Sign in to confirm you’re not a bot (quiet refusal: no media offered)'); last = Object.assign(new Error('Sign in to confirm you’re not a bot (YouTube offered no media through ' + route.via + ')'), { code: 'direct_failed' }); }
        break;
      }
      // No data at all is about the way, not the player type: stop this way
      // after the second stall instead of waiting out all four.
      if (!web && e?.code === 'direct_stalled') { noteStall(route.via); if (++stalls >= 2) break; }
    }
  }
  }
  // No player type gave better: the best of what came is used (the video may simply have no more).
  if (kept) {
    await fs.rename(keptPath, output);
    log.info?.('[DIRECT] kept the best quality YouTube gave', { videoId, mode, client: kept.client || 'default', format: kept.fmt?.id, height: kept.fmt?.height ?? null, abr: kept.fmt?.abr ?? null });
    return await finishDirect({ videoId, output, mode, client: kept.client, title: kept.title, withCaptions, bin, log, proxy: null, target: undefined, web, ffmpegPath, deferCaptions });
  }
  await fs.rm(output, { force: true }).catch(() => {});
  // 19.11: the reason of the stream tool too, so a failed site can be fixed.
  if (last && streamFail) last.message = 'stream tool: ' + streamFail + ' | yt-dlp: ' + String(last.message || '').replace(/\*?~hmac=[0-9a-f]+/gi, '[ticket]');
  throw last || Object.assign(new Error('direct download failed'), { code: 'direct_failed' });
}

// Quick check (no download) that YouTube gives this server the file: used
// before a video job, so the caller is asked about the paid engine at once
// when the free way cannot work (15.11). Same player types as the download.
export async function directProbe(videoId, { mode = 'audio', height, timeoutMs = 45000, clients = null, bin = ytdlpPath(), log = console } = {}) {
  clients ||= await clientsNow();
  if (!/^[A-Za-z0-9_-]{11}$/.test(String(videoId || ''))) return false;
  let web;
  try { web = await refreshMakoItem(await webItem(videoId), { timeoutMs: Math.min(15000, timeoutMs) }); } catch { return false; }
  const targets = web ? [web.url, ...(web.alternateUrls || [])] : [];
  if (web) clients = targets.map(() => '');
  const until = Date.now() + timeoutMs;
  // 29.11: same way as the download (yt-route.js); stop a way at "not a bot".
  const routes = web ? [{ via: 'site', args: [] }] : youtubeRoutes();
  // 23.12: the check asks the player the same way the download does first
  // (through WARP) and keeps the answer, so the download right after it
  // needs no request of its own - one knock for check + download, not two,
  // and none from the server's own address.
  const warpRoute = routes.find(r => r.via === 'warp');
  if (!web && !isBg() && warpRoute && String(process.env.BRANCH2_SPLIT_FIRST || 'on').toLowerCase() !== 'off') {
    try {
      let raw = cachedInfo(videoId);
      if (!raw) {
        raw = await ytGate(() => captureInfo(bin, ['--no-warnings', '--no-playlist', '--skip-download', '-J',
          ...(existsSync(POT_PLUGIN_DIR) ? ['--plugin-dirs', POT_PLUGIN_DIR] : []), '--proxy', warpRoute.args[1], '--', videoId], { timeoutMs: Math.min(60000, timeoutMs) }));
        const info = JSON.parse(raw);
        if (!Array.isArray(info?.formats) || !info.formats.some(f => f?.url)) throw Object.assign(new Error('no media offered'), { code: 'direct_failed' });
        rememberInfo(videoId, raw);
      }
      noteResult('warp', true);
      return true;
    } catch (e) {
      if (isBlock('warp', e?.message)) noteResult('warp', false, e.message);
      log.warn?.('[DIRECT] probe through WARP did not answer; asking the other ways', { videoId, message: String(e?.message || e).slice(0, 160) });
    }
  }
  for (const route of routes) {
  for (const [attempt, client] of clients.entries()) {
    const left = until - Date.now();
    if (left < 3000) break;
    const args = ['--no-warnings', '--no-playlist', '--simulate', '-f', web && mode !== 'video' ? 'bestaudio/best/best*' : formatFor(mode, height), ...(client ? ['--extractor-args', 'youtube:player_client=' + client] : []), ...(!web && existsSync(POT_PLUGIN_DIR) ? ['--plugin-dirs', POT_PLUGIN_DIR] : []), ...(web?.impersonate ? ['--impersonate', 'chrome'] : []), ...mediaHeaderArgs(web?.httpHeaders), ...(web?.referer ? ['--referer', web.referer] : []), ...route.args, '--', targets[attempt] || videoId];
    let errText = '';
    const ok = await new Promise(resolve => {
      const p = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, PATH: (process.env.PATH || '') + ':/usr/local/bin:/usr/bin' } });
      p.stderr.on('data', d => { errText = (errText + d).slice(-600); });
      const t = setTimeout(() => { p.kill('SIGKILL'); resolve(false); }, left);
      p.on('error', () => { clearTimeout(t); resolve(false); });
      p.on('close', c => { clearTimeout(t); resolve(c === 0); });
    });
    if (ok) { if (!web) noteResult(route.via, true); return true; }
    if (!web && isBlock(route.via, errText)) { noteResult(route.via, false, errText); break; }
  }
  }
  log.warn?.('[DIRECT] probe: YouTube does not give this file to the server', { videoId, mode });
  return false;
}

// Hebrew, English and the original-language captions YouTube has for the
// video (written by the uploader first, else automatic), as SRT files next to
// `output`. Returns [{ lang, file }]. At most a minute; failures give [].
export const CAPTION_LANGS = 'he,iw,en,.*-orig';
export async function directCaptions(videoId, output, { bin = ytdlpPath(), client = '', log = console, timeoutMs = 60000, target = null, impersonate = false, referer = null, httpHeaders = null, proxy = null } = {}) {
  const dir = path.dirname(output), base = path.basename(output) + '.cap';
  const args = ['--no-warnings', '--no-playlist', '--skip-download', '--write-subs', '--write-auto-subs', '--sub-langs', CAPTION_LANGS,
    '--sub-format', 'srt/vtt/best', '--convert-subs', 'srt', '--sleep-subtitles', '1', '-o', path.join(dir, base + '.%(ext)s'),
    ...(client ? ['--extractor-args', 'youtube:player_client=' + client] : []), ...(impersonate ? ['--impersonate', 'chrome'] : []), ...mediaHeaderArgs(httpHeaders), ...(referer ? ['--referer', referer] : []), ...(proxy ? ['--proxy', proxy] : []), '--', target || videoId];
  await new Promise(resolve => {
    const p = spawn(bin, args, { stdio: 'ignore', env: { ...process.env, PATH: (process.env.PATH || '') + ':/usr/local/bin:/usr/bin' } });
    const t = setTimeout(() => { p.kill('SIGKILL'); resolve(); }, timeoutMs);
    p.on('error', () => { clearTimeout(t); resolve(); });
    p.on('close', () => { clearTimeout(t); resolve(); });
  });
  const names = (await fs.readdir(dir).catch(() => [])).filter(n => n.startsWith(base + '.') && n.endsWith('.srt'));
  const out = [];
  for (const n of names) {
    const lang = n.slice(base.length + 1, -4).replace(/-orig$/, '');
    const file = path.join(dir, n);
    if ((await fs.stat(file)).size > 20) out.push({ lang: lang === 'iw' ? 'he' : lang, file });
  }
  // Hebrew first, then English, then the rest; one file per language.
  const order = l => (l.startsWith('he') ? 0 : l.startsWith('en') ? 1 : 2);
  const seen = new Set();
  const list = out.sort((a, b) => order(a.lang) - order(b.lang)).filter(c => { const k = c.lang.slice(0, 2); if (seen.has(k)) return false; seen.add(k); return true; });
  if (list.length) log.info?.('[DIRECT] captions', { videoId, languages: list.map(c => c.lang) });
  return list;
}

const ISO3 = { he: 'heb', en: 'eng', ar: 'ara', ru: 'rus', fr: 'fre', es: 'spa', de: 'ger', yi: 'yid' };
const NAMES = { he: 'עברית', en: 'English', yi: 'יידיש' };
// Every caption language becomes its own subtitle track in the mp4 (streams
// copied, nothing re-encoded); Hebrew is the default track.
export async function embedCaptions(file, captions, ffmpegPath) {
  const tmp = file + '.subs.mp4';
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', file];
  for (const c of captions) args.push('-i', c.file);
  args.push('-map', '0:v', '-map', '0:a?');
  captions.forEach((c, i) => args.push('-map', String(i + 1) + ':0'));
  args.push('-c', 'copy', '-c:s', 'mov_text');
  captions.forEach((c, i) => {
    const l = c.lang.slice(0, 2);
    args.push('-metadata:s:s:' + i, 'language=' + (ISO3[l] || l), '-metadata:s:s:' + i, 'title=' + (NAMES[l] || c.lang), '-disposition:s:' + i, i === 0 ? 'default' : '0');
  });
  args.push(tmp);
  await new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let e = ''; p.stderr.on('data', d => { e = (e + d).slice(-300); });
    p.on('error', reject); p.on('close', c => (c === 0 ? resolve() : reject(new Error('ffmpeg ' + c + ': ' + e))));
  });
  await fs.rename(tmp, file);
}

// Captions as plain text (the song's words) for the audio file's lyrics tag.
export function lyricsText(captions) {
  return captions.map(c => {
    const lines = []; let last = '';
    for (const raw of require('node:fs').readFileSync(c.file, 'utf8').split(/\r?\n/)) {
      const t = raw.trim();
      if (!t || /^\d+$/.test(t) || /-->/.test(t)) continue;
      const clean = t.replace(/<[^>]+>/g, '').trim();
      if (clean && clean !== last) lines.push(clean);
      last = clean;
    }
    return (captions.length > 1 ? '[' + (NAMES[c.lang.slice(0, 2)] || c.lang) + ']\n' : '') + lines.join('\n');
  }).join('\n\n').slice(0, 300000);
}
