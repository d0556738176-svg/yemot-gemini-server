// Owner, 29.11 (approved): which way a YouTube download leaves the server.
//
// What happened: YouTube started answering the server's own address with
// "Sign in to confirm you're not a bot". Every blocked video was then tried
// 4 more times (one per player type), up to 3 videos at once - each try one
// more knock from an address YouTube already distrusted, so the block only
// deepened. A "not a bot" answer is about the ADDRESS, not the player type.
//
// So now:
//  - the first "not a bot" on a route stops that route at once (no more
//    player types on it) and rests it: 30 min, then 1 h, 2 h, 4 h if it
//    repeats; a success resets it;
//  - while the server's own address rests, YouTube is reached through the
//    Cloudflare WARP proxy (deploy/vps/warp-setup.sh, proxy mode only);
//  - when both rest, nothing knocks at all: the caller gets a "not a bot"
//    error at once (extension 11 then waits; extension 2 offers the paid
//    engine to the caller, as before).
// State for /deploy-status: /var/lib/yemot-data/yt-route.json
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';

// 2.12 (owner: extension 2 must never suffer from extension 11): the
// background news downloads keep their OWN rest state. A "not a bot" or a
// stall met by the news rests the way only for the news; the owner's
// downloads in extension 2 go on (and while one of his runs, the news wait).
export const background = new AsyncLocalStorage();
export const isBg = () => !!background.getStore();
let userActive = 0;
export const userBusy = () => userActive > 0;
export function userDownloadStarted() { userActive++; let done = false; return () => { if (!done) { done = true; userActive = Math.max(0, userActive - 1); } }; }
export async function waitForUserDownloads(maxMs = 10 * 60e3, stepMs = 5000) {
  const until = Date.now() + maxMs;
  while (userActive > 0 && Date.now() < until) await new Promise(r => setTimeout(r, stepMs));
}

export const BOT_RE = /confirm you.?re not a bot|sign in to confirm/i;
// 6.12 (owner): the server's own address is now refused with "HTTP Error 403"
// on the media data itself (every player type, every video) - the answer came
// after ~40 s of knocking with 5 player types before WARP was tried, which made
// every download slow. A 403 on the data is about the address, like "not a bot".
export const FORBIDDEN_RE = /unable to download video data: HTTP Error 403/i;
export const isBlock = (via, message) => BOT_RE.test(String(message || '')) || (via === 'direct' && FORBIDDEN_RE.test(String(message || '')));
const DATA = process.env.YEMOT_DATA_DIR || (process.env.NODE_TEST_CONTEXT ? '/tmp/yt-route-test' : '/var/lib/yemot-data');
const WARP_STATUS = DATA + '/warp-status.json';
const ROUTE_FILE = DATA + '/yt-route.json';
const REST_MIN = [0, 30, 60, 120, 240];
export const FIRST_BLOCK_AFTER_OK_MIN = 8;

const fresh = () => ({
  direct: { until: 0, step: 0, ok: 0, bot: 0, lastOk: null, lastBot: null, stalls: 0 },
  warp: { until: 0, step: 0, ok: 0, bot: 0, lastOk: null, lastBot: null, stalls: 0 }
});
const stUser = fresh(), stNews = fresh();
const cur = () => (isBg() ? stNews : stUser);

let warpCache = { at: 0, url: null };
export function warpProxy(env = process.env, now = Date.now()) {
  if (String(env.YT_WARP || 'on').toLowerCase() === 'off') return null;
  if (now - warpCache.at < 30000) return warpCache.url;
  let url = null;
  try {
    const s = JSON.parse(readFileSync(WARP_STATUS, 'utf8'));
    // The keeper runs every 15 minutes; an old "ok" is not trusted.
    if (s.state === 'ok' && now - Date.parse(s.at) < 40 * 60e3) url = env.YT_WARP_PROXY || 'socks5://127.0.0.1:40000';
  } catch {}
  warpCache = { at: now, url };
  return url;
}

// The ways to try, in order: [{ via, args }]. Empty = every way is resting.
export function youtubeRoutes(now = Date.now(), env = process.env) {
  watchAddress(now);
  const st = cur(), out = [];
  // 6.12 (owner): extension 11 (every background download: news, lessons,
  // music, LobbyTube) NEVER leaves from the server's own address - only through
  // WARP. Its bulk downloads were what got the address flagged; the address
  // stays clean and fast for the owner's downloads in extension 2. When WARP is
  // down or resting, extension 11 waits (or takes the channel's own site).
  if (!(isBg() && !backgroundMayGoDirect(env)) && now >= st.direct.until) out.push({ via: 'direct', args: [] });
  const w = warpProxy(env, now);
  // 6.12 (owner): extension 11 also asks gently - a short pause between
  // yt-dlp's own requests (the owner's downloads in extension 2 stay full speed).
  if (w && now >= st.warp.until) out.push({ via: 'warp', args: ['--proxy', w, ...(isBg() ? ['--sleep-requests', '1'] : [])] });
  return out;
}

// 6.12 (owner, from the field reports: a block comes in steps - slower, then
// "not a bot", then a ban - and rate limits with jitter keep an address clean):
// extension 11's YouTube calls are spaced by a random 5-15 seconds, one after
// another. Extension 2 (the owner) never waits. NEWS11_GAP_SEC=min-max changes it.
let bgNext = 0;
export function backgroundGap(env = process.env, rnd = Math.random) {
  const m = /^(\d+)-(\d+)$/.exec(String(env.NEWS11_GAP_SEC || '5-15').trim());
  const lo = m ? +m[1] : 5, hi = m ? Math.max(+m[2], lo) : 15;
  return Math.round((lo + (hi - lo) * rnd()) * 1000);
}
export async function backgroundPace({ env = process.env, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  if (!isBg()) return 0;
  const t = now(), start = Math.max(t, bgNext);
  bgNext = start + backgroundGap(env);
  const wait = start - t;
  if (wait > 0) await sleep(wait);
  return wait;
}
export function _resetPace() { bgNext = 0; }

// 6.12 (owner changed the server's address): a rest earned by the OLD address
// must not outlive it. The public address is looked up (at most once a minute,
// never in tests); when it differs from the previous one, the direct rests
// (the owner's and the news') are cleared at once, so the first and fastest
// way - yt-dlp straight from the server - is tried again. An address change
// never needs a manual fix.
let knownIp = null, lastIpCheck = 0, ipBusy = false;
export function addressChanged(newIp, now = Date.now()) {
  const ip = String(newIp || '').trim();
  if (!/^[0-9a-f.:]{7,45}$/i.test(ip)) return false;
  const was = knownIp; knownIp = ip;
  if (!was || was === ip) return false;
  for (const st of [stUser, stNews]) Object.assign(st.direct, { until: 0, step: 0, stalls: 0 });
  save(now); return true;
}
export function watchAddress(now = Date.now(), env = process.env) {
  if (process.env.NODE_TEST_CONTEXT || String(env.YT_IP_WATCH || 'on').toLowerCase() === 'off') return;
  if (ipBusy || now - lastIpCheck < 60e3) return;
  lastIpCheck = now; ipBusy = true;
  fetch('https://api.ipify.org', { signal: AbortSignal.timeout(8000) })
    .then(r => r.text()).then(t => { if (addressChanged(t)) console.info('[YT-ROUTE] server address changed - direct YouTube way tried again'); })
    .catch(() => {}).finally(() => { ipBusy = false; });
}
export const backgroundMayGoDirect = (env = process.env) => String(env.NEWS11_DIRECT || 'off').toLowerCase() === 'on';
// The free way for a background check that is not a download (yt-dlp args).
export function backgroundArgs(now = Date.now(), env = process.env) {
  return background.run(true, () => youtubeRoutes(now, env))[0]?.args || null;
}

export function noteResult(via, ok, message = '', now = Date.now()) {
  const r = cur()[via]; if (!r) return;
  if (ok) { r.ok++; r.stalls = 0; r.step = 0; r.until = 0; r.lastOk = new Date(now).toISOString(); }
  else if (isBlock(via, message)) {
    r.bot++; r.step = Math.min(r.step + 1, REST_MIN.length - 1);
    // 16.12 (owner request 129): one "not a bot" right after a success is a
    // passing hiccup, not a ban - the first rest is then short (8 min), so the
    // fast direct way returns quickly. A repeat still rests 1 h, 2 h, 4 h.
    const recentOk = r.lastOk && now - Date.parse(r.lastOk) < 60 * 60e3;
    const mins = (r.step === 1 && recentOk && !isBg()) ? FIRST_BLOCK_AFTER_OK_MIN : REST_MIN[r.step];
    r.until = now + mins * 60e3; r.lastBot = new Date(now).toISOString();
    // 23.12 (owner: never blocked): a "not a bot" on WARP asks the WARP keeper
    // to reconnect at its next run (every 15 min; a new free registration -
    // a fresh Cloudflare address - by its own limits), so the way heals itself.
    if (via === 'warp') { try { mkdirSync(DATA, { recursive: true }); writeFileSync(DATA + '/warp-heal-request', new Date(now).toISOString()); } catch {} }
  } else return;
  save(now);
}

// 23.12 (owner: "must not be blocked, must hold up under load"): every
// request that asks YouTube's player for a video (the "knock" YouTube counts)
// goes through a small gate: at most YT_USER_PARALLEL (3) at once for the
// owner's downloads, YT_BG_PARALLEL (1) for extension 11's background lanes,
// the rest wait their turn. Ten callers at once no longer mean ten knocks
// from one address in the same second.
const gates = { user: { active: 0, q: [] }, bg: { active: 0, q: [] } };
export function gateLimit(kind, env = process.env) {
  const v = Number(kind === 'bg' ? env.YT_BG_PARALLEL ?? 1 : env.YT_USER_PARALLEL ?? 3);
  return Number.isFinite(v) && v >= 1 ? Math.floor(v) : 1;
}
export async function ytGate(fn, { signal, env = process.env } = {}) {
  const g = gates[isBg() ? 'bg' : 'user'], max = gateLimit(isBg() ? 'bg' : 'user', env);
  if (g.active >= max) await new Promise((resolve, reject) => {
    const item = { resolve, reject };
    g.q.push(item);
    signal?.addEventListener('abort', () => { const i = g.q.indexOf(item); if (i >= 0) g.q.splice(i, 1); reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); }, { once: true });
  });
  g.active++;
  try { return await fn(); }
  finally { g.active--; const next = g.q.shift(); if (next) next.resolve(); }
}
export const gateState = () => ({ user: { active: gates.user.active, waiting: gates.user.q.length }, bg: { active: gates.bg.active, waiting: gates.bg.q.length } });

// 1.12: a download that gets NO data at all (stalled) is a broken way, not a
// bad video: WARP answered its small health check but carried no YouTube data
// for hours while every video burned 4 x 60 s on it. After 3 stalls in a row
// with no success in between the way rests 10 minutes and the WARP keeper is
// asked (flag file) to heal the proxy at its next run.
export const STALL_LIMIT = 3, STALL_REST_MIN = 10;
export function noteStall(via, now = Date.now()) {
  const r = cur()[via]; if (!r) return false;
  r.stalls = (r.stalls || 0) + 1;
  if (r.stalls < STALL_LIMIT) return false;
  r.stalls = 0; r.until = Math.max(r.until, now + STALL_REST_MIN * 60e3);
  if (via === 'warp') { try { mkdirSync(DATA, { recursive: true }); writeFileSync(DATA + '/warp-heal-request', new Date(now).toISOString()); } catch {} }
  save(now); return true;
}

export function routeState(now = Date.now()) {
  const v = r => ({ resting: now < r.until, restUntil: r.until ? new Date(r.until).toISOString() : null, ok: r.ok, bot: r.bot, lastOk: r.lastOk, lastBot: r.lastBot });
  return { at: new Date(now).toISOString(), warpReady: !!warpProxy(), direct: v(stUser.direct), warp: v(stUser.warp), news: { direct: v(stNews.direct), warp: v(stNews.warp) }, userDownloads: userActive, gate: gateState(), infoCache: infoCacheSize() };
}
function save(now) {
  try { mkdirSync(DATA, { recursive: true }); writeFileSync(ROUTE_FILE, JSON.stringify(routeState(now))); } catch {}
}
export function restingError() {
  return Object.assign(new Error('Sign in to confirm you’re not a bot (YouTube is resting this server; tried again later)'), { code: 'direct_failed', resting: true });
}
// 23.12: YouTube's answer for a video (its info and file addresses, asked
// through WARP) is kept until shortly before its addresses expire (at most
// 3 h). The same video asked again - the audio after the video, a retry, a
// second caller - needs no new knock at all.
const infoCache = new Map();
export function infoCacheSize() { return infoCache.size; }
export function cachedInfo(videoId, now = Date.now()) {
  const e = infoCache.get(videoId);
  if (!e) return null;
  if (now >= e.until) { infoCache.delete(videoId); return null; }
  return e.raw;
}
export function rememberInfo(videoId, raw, now = Date.now()) {
  const exp = [...String(raw).matchAll(/[?&]expire=(\d{9,11})/g)].map(m => Number(m[1]) * 1000).filter(Boolean);
  const until = Math.min(now + 3 * 3600e3, exp.length ? Math.min(...exp) - 20 * 60e3 : now + 3600e3);
  if (until <= now + 60e3) return false;
  infoCache.set(videoId, { raw, until });
  while (infoCache.size > 40) infoCache.delete(infoCache.keys().next().value);
  return true;
}
export function forgetInfo(videoId) { infoCache.delete(videoId); }
// tests
export function _reset() { userActive = 0; knownIp = null; infoCache.clear(); gates.user.active = gates.bg.active = 0; gates.user.q.length = gates.bg.q.length = 0; for (const st of [stUser, stNews]) for (const k of ['direct', 'warp']) Object.assign(st[k], { stalls: 0, until: 0, step: 0, ok: 0, bot: 0, lastOk: null, lastBot: null, stalls: 0 }); warpCache = { at: 0, url: null }; }
export function _setWarp(url) { warpCache = { at: Date.now() + 1e12, url }; }
export function _setIp(ip) { knownIp = ip; }
