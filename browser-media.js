import os from 'node:os';
// Browser engine for extension 2 (owner, 18.11: "the most advanced engine,
// downloading from as many sites as possible"). A page the downloader cannot
// read is opened in a real (headless) Chromium, the way a person's browser
// opens it: its scripts run, its player is started, and the media addresses
// the page itself requests (HLS/DASH playlists, mp4/mp3 files) are collected.
// The download is then done by the usual tools (N_m3u8DL-RE / yt-dlp).
// Only what the public page plays for any visitor: no login, no paywall, and
// encrypted (DRM) media is not decrypted. Cookies the page set stay in memory
// for that one download and are never saved.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

export const BROWSER_DIR = process.env.PLAYWRIGHT_BROWSERS_PATH || '/opt/yemot/browser';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const MEDIA_EXT = /\.(?:m3u8|mpd|livx|isml?\/manifest|mp4|m4a|m4v|mp3|aac|ogg|opus|webm|flac|wav)(?:[?#]|$)/i;
const SEGMENT = /(?:\.(?:ts|m4s)(?:[?#]|$))|(?:[/_-](?:seg|segment|chunk|frag)[-_]?\d+)|(?:\binit\.mp4)|(?:\/range\/\d)/i;
const MEDIA_TYPE = /^(?:video\/|audio\/|application\/(?:vnd\.apple\.mpegurl|x-mpegurl|dash\+xml))/i;
const ADS = /doubleclick|googlesyndication|googleads|imasdk|adservice|adnxs|taboola|outbrain|spotx|springserve|teads|innovid|moatads|vidazoo|aniview|connatix|primis|\/ads?\//i;

// The browser that is used: an explicit path, else Playwright's own download.
export function browserPath(env = process.env) {
  if (env.BROWSER_PATH && existsSync(env.BROWSER_PATH)) return env.BROWSER_PATH;
  try {
    for (const d of readdirSync(BROWSER_DIR).sort().reverse()) {
      for (const rel of ['chrome-linux/headless_shell', 'chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/chrome', 'chrome-linux64/chrome']) {
        const p = path.join(BROWSER_DIR, d, rel);
        if (existsSync(p)) return p;
      }
    }
  } catch { /* not installed */ }
  return null;
}
export const browserAvailable = (env = process.env) => String(env.BROWSER_ENGINE || 'on') !== 'off' && !!browserPath(env);

// Which of the requests is the media itself: a whole playlist first (it holds
// every quality), then the biggest file; pieces of a playlist and adverts never.
export function rankMedia(found) {
  const score = m => {
    if (ADS.test(m.url)) return -1;
    if (SEGMENT.test(m.url) && !/\.(?:m3u8|mpd)/i.test(m.url)) return -1;
    if (/\.m3u8|mpegurl/i.test(m.url + ' ' + (m.type || ''))) return /master|index|playlist|manifest/i.test(m.url) ? 100 : 90;
    if (/\.mpd|\.livx|\/manifest|dash\+xml/i.test(m.url + ' ' + (m.type || ''))) return 85;
    const len = Number(m.length) || 0;
    if (len && len < 300 * 1024) return -1; // a short sound / preview, not the recording
    return 50 + Math.min(30, Math.floor(len / (20 * 1024 * 1024)));
  };
  return found.map(m => ({ ...m, score: score(m) })).filter(m => m.score >= 0).sort((a, b) => b.score - a.score);
}

// One browser (the server is small), at most two pages at once; it closes
// itself when idle.
let browser = null, closing = null, idleTimer = null, launching = null;
async function getBrowser(env) {
  clearTimeout(idleTimer);
  if (closing) await closing.catch(() => {});
  if (browser?.isConnected()) return browser;
  if (launching) return launching;
  const { chromium } = await import('playwright-core');
  launching = chromium.launch({ executablePath: browserPath(env), headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--disable-gpu', '--no-zygote', '--js-flags=--max-old-space-size=256'] })
    .then(b => { browser = b; return b; }).finally(() => { launching = null; });
  return launching;
}
export const browserEvents = [];
let busy = 0;
const waiting = [];
function idleClose() {
  clearTimeout(idleTimer);
  if (busy) return;
  idleTimer = setTimeout(() => { const b = browser; browser = null; closing = b?.close().catch(() => {}) || null; }, 90000);
  idleTimer.unref?.();
}
async function slot(fn, first = false) {
  // 23.11: one page at a time on a 2-core server (each page is a whole browser tab).
  // 10.12: a page a caller is waiting for (a search) goes before the
  // background ones (TV channel checks), which otherwise held the browser.
  const max = Math.max(1, Number(process.env.BROWSER_PAGES) || (os.cpus().length <= 2 ? 1 : 2));
  if (busy >= max) await new Promise(r => first ? waiting.unshift(r) : waiting.push(r));
  busy++;
  try { return await fn(); } finally { busy--; waiting.shift()?.(); idleClose(); }
}

// Opens the page, starts its player and returns what it played:
// { media: [{url, type, length, headers}], title, image, durationSec }.
// `deadline` (a time) stops a page that waited for its turn too long.
export function sniffPage(pageUrl, { timeoutMs = 25000, deadline = Infinity, env = process.env, log = console, first = false, play = null, accept = null } = {}) {
  if (!/^https?:\/\//i.test(String(pageUrl || '')) || !browserAvailable(env)) return Promise.resolve(null);
  return slot(() => {
    const t0 = Date.now(), limit = Math.min(timeoutMs, deadline - t0);
    if (limit < 6000) return null;
    // A hard limit: a page full of advert frames can hang a call inside the
    // browser (c14.co.il took 3 minutes); the page is closed when it is up.
    let kill;
    const hard = new Promise(r => { kill = setTimeout(() => r('timeout'), limit + 4000); });
    const work = sniffOnce(pageUrl, limit, env, log, ctxOut => { work.ctx = ctxOut; }, { play, accept });
    return Promise.race([work, hard]).then(async r => {
      clearTimeout(kill);
      if (r === 'timeout') { log.warn?.('[BROWSER] page hard timeout', { ms: Date.now() - t0 }); await work.ctx?.close().catch(() => {}); return work.partial?.() || null; }
      return r;
    });
  }, first);
}

async function sniffOnce(pageUrl, timeoutMs, env, log, onCtx, { play = null, accept = null } = {}) {
  {
    const started = Date.now();
    const b = await getBrowser(env);
    const ctx = await b.newContext({ userAgent: UA, locale: 'he-IL', viewport: { width: 1280, height: 720 }, ignoreHTTPSErrors: true });
    onCtx(ctx);
    const found = new Map();
    const note = async (req, res) => {
      try {
        const url = req.url();
        if (!/^https?:/i.test(url) || found.has(url)) return;
        const type = res ? (res.headers()['content-type'] || '') : '';
        if (!MEDIA_EXT.test(url) && !MEDIA_TYPE.test(type)) return;
        const h = await req.allHeaders().catch(() => req.headers());
        found.set(url, { url, type, length: res ? Number(res.headers()['content-length']) || 0 : 0,
          headers: { 'User-Agent': h['user-agent'] || UA, ...(h.referer ? { Referer: h.referer } : {}), ...(h.origin ? { Origin: h.origin } : {}) } });
      } catch { /* a closed page */ }
    };
    try {
      // Pictures and fonts are not needed: less memory, faster pages.
      await ctx.route('**/*', r => ['image', 'font'].includes(r.request().resourceType()) ? r.abort() : r.continue());
      ctx.on('request', r => { void note(r, null); });
      ctx.on('response', r => { void note(r.request(), r); });
      const page = await ctx.newPage();
      const left = () => timeoutMs - (Date.now() - started);
      await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: Math.max(5000, left() - 3000) }).catch(() => {});
      // 29.12: accept - the caller says which stream is the programme itself (a channel's page also loads its live channel).
      const verdict = new Map(); let clicked = 0;
      const wantMore = async () => {
        const list = rankMedia([...found.values()]).filter(m => m.score >= (accept ? 50 : 85));
        if (!accept) return !list.length;
        for (const m of list) { if (!verdict.has(m.url)) verdict.set(m.url, await accept(m).catch(() => false)); if (verdict.get(m.url)) return false; }
        return true;
      };
      // Start the player the way a person would: play every video/audio in
      // every frame, then click the usual play buttons.
      for (let round = 0; round < (play ? 14 : 6) && left() > 1500 && await wantMore(); round++) {
        // 29.12: a player that starts only from its own button ("צפייה", "נגן").
        // The page may show the button long before its scripts are ready, so it is pressed again while it still says "play".
        if (play) {
          const b1 = typeof play === 'string' ? page.locator(play).first() : page.getByRole('button', { name: play }).first(); // by its place or its name
          if ((typeof play !== 'string' || clicked < 2) && await b1.isVisible().catch(() => false)) { if (await b1.click({ timeout: 3000 }).then(() => true, () => false)) clicked++; }
          await page.waitForTimeout(Math.min(3000, Math.max(0, left() - 1000)));
          if (round < 5) continue; // starting every <video> of the page would start the channel's live player instead
        }
        for (const f of page.frames()) {
          await Promise.race([f.evaluate(() => { for (const m of document.querySelectorAll('video,audio')) { try { m.muted = true; const p = m.play(); p?.catch?.(() => {}); } catch {} } }).catch(() => {}), new Promise(r => setTimeout(r, 1500))]);
          if (left() < 1500) break;
        }
        if (round === 1 || round === 3) {
          for (const sel of ['button[aria-label*="play" i]', '[class*="play" i]:not(a[href])', '.vjs-big-play-button', '.jw-icon-playback', '.plyr__control--overlaid', '[data-testid*="play" i]', 'video']) {
            for (const f of page.frames()) {
              const el = await Promise.race([f.$(sel).catch(() => null), new Promise(r => setTimeout(() => r(null), 1000))]);
              if (el) { await el.click({ timeout: 1500, force: true }).catch(() => {}); break; }
            }
          }
        }
        await page.waitForTimeout(Math.min(2500, Math.max(0, left() - 1000)));
      }
      const info = await Promise.race([new Promise(r => setTimeout(() => r({}), 2000)), page.evaluate(() => {
        const meta = n => document.querySelector('meta[property="' + n + '"],meta[name="' + n + '"]')?.content || null;
        const v = document.querySelector('video,audio');
        return { title: meta('og:title') || document.title || null, image: meta('og:image'), durationSec: v && Number.isFinite(v.duration) ? Math.round(v.duration) : null };
      }).catch(() => ({}))]);
      // Cookies the page set, for this one download only (never stored).
      const cookies = await ctx.cookies().catch(() => []);
      const media = rankMedia([...found.values()]).sort((a, b) => (verdict.get(b.url) ? 1 : 0) - (verdict.get(a.url) ? 1 : 0)).slice(0, 6).map(m => {
        let host = ''; try { host = new URL(m.url).hostname; } catch {}
        const c = cookies.filter(k => host === k.domain.replace(/^\./, '') || host.endsWith(k.domain.startsWith('.') ? k.domain : '.' + k.domain)).map(k => k.name + '=' + k.value).join('; ');
        return { url: m.url, type: m.type, length: m.length, headers: m.headers, cookie: c || null };
      });
      browserEvents.push({ at: new Date().toISOString(), page: (() => { try { const u = new URL(pageUrl); return u.hostname + u.pathname.slice(0, 60); } catch { return ''; } })(), requests: found.size, ...(play ? { clicked } : {}), media: media.map(m => m.url.replace(/\?.*/, '').slice(-70)), ms: Date.now() - started });
      if (browserEvents.length > 60) browserEvents.shift();
      log.info?.('[BROWSER] page opened', { host: (() => { try { return new URL(pageUrl).hostname; } catch { return ''; } })(), media: media.length, first: media[0]?.url.replace(/\?.*/, '').slice(0, 120) || null, ms: Date.now() - started });
      return { media, title: String(info.title || '').replace(/\s+/g, ' ').trim().slice(0, 200) || null, image: info.image || null, durationSec: info.durationSec || null };
    } catch (e) {
      // The hard time limit above closes the page; its own error is not a new failure.
      if (/has been closed/i.test(String(e?.message || e))) { log.info?.('[BROWSER] page closed at its time limit'); return null; }
      log.warn?.('[BROWSER] page failed', { message: String(e?.message || e).slice(0, 160) });
      return null;
    } finally {
      await ctx.close().catch(() => {});
    }
  }
}

// 29.12: the links of a page whose list exists only after its scripts ran (channels 14 and 16):
// every link that fits linkRe, with the text of its card.
export function renderLinks(pageUrl, { linkRe, timeoutMs = 22000, first = false, env = process.env, log = console } = {}) {
  if (!/^https:\/\//i.test(String(pageUrl || '')) || !browserAvailable(env)) return Promise.resolve(null);
  return slot(async () => {
    const started = Date.now(), left = () => timeoutMs - (Date.now() - started);
    const ctx = await (await getBrowser(env)).newContext({ userAgent: UA, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true });
    const guard = setTimeout(() => ctx.close().catch(() => {}), timeoutMs + 4000);
    try {
      await ctx.route('**/*', r => ['image', 'font', 'media'].includes(r.request().resourceType()) ? r.abort() : r.continue());
      const page = await ctx.newPage();
      await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: Math.max(5000, left() - 2000) }).catch(() => {});
      let last = [], same = 0;
      while (left() > 1000) {
        const now = await page.evaluate(src => { const re = new RegExp(src); return [...document.querySelectorAll('a[href]')].filter(a => re.test(a.href)).slice(0, 200).map(a => {
          let el = a, text = a.innerText || ''; for (let i = 0; i < 4 && el.parentElement; i++) { el = el.parentElement; const t = el.innerText || ''; if (t.length > 170) break; if (el.querySelectorAll('a[href]').length > 2) break; if (t.length > text.length) text = t; }
          return { href: a.href, text }; }); }, linkRe).catch(() => []);
        same = now.length && now.length === last.length ? same + 1 : 0; last = now;
        if (same >= 2) break;
        await page.mouse.wheel(0, 1500).catch(() => {});
        await page.waitForTimeout(1000);
      }
      log.info?.('[BROWSER] list page read', { host: new URL(pageUrl).hostname, links: last.length, ms: Date.now() - started });
      return last;
    } catch (e) { log.warn?.('[BROWSER] list page failed', { message: String(e?.message || e).slice(0, 120) }); return null; }
    finally { clearTimeout(guard); await ctx.close().catch(() => {}); }
  }, first);
}

// 29.12: a page of cards that each have a play button and no address (Kol Play): each new card is played once and the
// recording it asks for is returned with the card's text.
export function playCards(pageUrl, { cardRe, known = [], max = 8, timeoutMs = 70000, first = false, env = process.env, log = console } = {}) {
  if (!/^https:\/\//i.test(String(pageUrl || '')) || !browserAvailable(env)) return Promise.resolve(null);
  return slot(async () => {
    const started = Date.now(), left = () => timeoutMs - (Date.now() - started), out = [];
    const ctx = await (await getBrowser(env)).newContext({ userAgent: UA, locale: 'he-IL', timezoneId: 'Asia/Jerusalem', viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true });
    const guard = setTimeout(() => ctx.close().catch(() => {}), timeoutMs + 4000);
    try {
      await ctx.route('**/*', r => ['image', 'font'].includes(r.request().resourceType()) ? r.abort() : r.continue());
      const page = await ctx.newPage(), asked = [];
      ctx.on('request', r => { const u = r.url(); if (MEDIA_EXT.test(u) && !SEGMENT.test(u) && !ADS.test(u)) asked.push(u); });
      await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
      const mark = () => page.evaluate(src => { const re = new RegExp(src, 'm'); let n = 0; const list = [];
        for (const b of document.querySelectorAll('button')) { if (!/^(?:נגן|השהה|עצור)$/.test((b.getAttribute('aria-label') || b.title || b.innerText || '').trim())) continue;
          let el = b, t = ''; for (let i = 0; i < 5 && el.parentElement; i++) { el = el.parentElement; t = (el.innerText || '').trim(); if (t.length > 160) { t = ''; break; } if (re.test(t)) break; }
          if (t && re.test(t)) { b.setAttribute('data-card', String(n)); list.push({ n: n++, text: t }); } }
        return list; }, cardRe).catch(() => []);
      let cards = [];
      while (!cards.length && left() > 40000) { await page.waitForTimeout(1500); cards = await mark(); }
      const fresh = cards.filter(c => !known.some(k => c.text.replace(/\s+/g, ' ').includes(k))).slice(0, max);
      for (const c of fresh) {
        if (left() < 8000) break;
        const had = asked.length;
        await page.locator('[data-card="' + c.n + '"]').first().evaluate(b => b.click()).catch(() => {});
        for (let i = 0; i < 16 && asked.length === had; i++) await page.waitForTimeout(500);
        const url = asked.slice(had).find(u => !out.some(o => o.url === u)); if (url) out.push({ text: c.text, url });
      }
      log.info?.('[BROWSER] cards played', { host: new URL(pageUrl).hostname, cards: cards.length, fresh: fresh.length, opened: out.length, ms: Date.now() - started });
      return out;
    } catch (e) { log.warn?.('[BROWSER] cards failed', { message: String(e?.message || e).slice(0, 120) }); return out; }
    finally { clearTimeout(guard); await ctx.close().catch(() => {}); }
  }, first);
}

// Installs Chromium for this engine once (owner, 18.11), in the background at
// startup; nothing else waits for it. Re-run only when it is missing.
export async function ensureBrowserInstalled({ log = console, env = process.env } = {}) {
  if (String(env.BROWSER_ENGINE || 'on') === 'off' || browserPath(env)) return true;
  const { spawn } = await import('node:child_process');
  const { createRequire } = await import('node:module');
  let cli;
  try { cli = path.join(path.dirname(createRequire(import.meta.url).resolve('playwright-core/package.json')), 'cli.js'); } catch { log.warn?.('[BROWSER] playwright-core missing'); return false; }
  log.info?.('[BROWSER] installing Chromium for the browser engine', { dir: BROWSER_DIR });
  const ok = await new Promise(resolve => {
    const p = spawn(process.execPath, [cli, 'install', '--with-deps', '--only-shell', 'chromium'], { env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: BROWSER_DIR, DEBIAN_FRONTEND: 'noninteractive' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    p.stdout.on('data', d => { tail = (tail + d).slice(-600); });
    p.stderr.on('data', d => { tail = (tail + d).slice(-600); });
    const t = setTimeout(() => p.kill('SIGKILL'), 20 * 60000);
    p.on('close', code => { clearTimeout(t); if (code) log.warn?.('[BROWSER] install failed', { code, tail: tail.replace(/\s+/g, ' ').slice(-300) }); resolve(code === 0); });
    p.on('error', () => { clearTimeout(t); resolve(false); });
  });
  log.info?.('[BROWSER] install finished', { ok, path: browserPath(env) });
  return ok && !!browserPath(env);
}

// 15.12 (owner: a JumboMail link in a mail "has text" and never offered its
// files): JumboMail's gallery is a script page; its file list comes from its
// own API (api.jumbomail.me) as the page loads. The page is opened like any
// visitor's and those API answers are collected (JSON only, at most 40),
// with the request each answered. Only public share links (no sign-in).
export function pageApiCalls(pageUrl, { apiHost = /(^|\.)jumbomail\.me$/i, timeoutMs = 30000, clickText = ['הצג קבצים', 'Show files'], env = process.env, log = console } = {}) {
  if (!/^https:\/\//i.test(String(pageUrl || '')) || !browserAvailable(env)) return Promise.resolve(null);
  return slot(async () => {
    const started = Date.now();
    const b = await getBrowser(env);
    const ctx = await b.newContext({ userAgent: UA, locale: 'he-IL', viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true });
    const calls = [];
    const pend = [];
    try {
      await ctx.route('**/*', r => ['image', 'font', 'media'].includes(r.request().resourceType()) ? r.abort() : r.continue());
      ctx.on('response', res => {
        pend.push((async () => {
          try {
            const req = res.request(), u = new URL(req.url());
            const rt = req.resourceType();
            if (!['xhr', 'fetch'].includes(rt) || calls.length >= 40 || /google|doubleclick|facebook|clarity|hotjar|cloudflareinsights|analytics|adservice|taboola/i.test(u.hostname)) return;
            if (/\/(Translations|AssetsManagement|Banners|Contents|Utils|IPBlocks|Users)\//i.test(u.pathname)) return;
            const body = await res.text().catch(() => '');
            calls.push({ method: req.method(), url: req.url().slice(0, 400), post: String(req.postData() || '').slice(0, 2000), status: res.status(), body: body.slice(0, 30000) });
          } catch { /* closed */ }
        })());
      });
      const page = await ctx.newPage();
      const left = () => timeoutMs - (Date.now() - started);
      await page.goto(pageUrl, { waitUntil: 'networkidle', timeout: Math.max(5000, left() - 4000) }).catch(() => {});
      for (const t of clickText) {
        const el = await page.getByText(t, { exact: false }).first().elementHandle({ timeout: 1500 }).catch(() => null);
        if (el) { await el.click({ timeout: 2000, force: true }).catch(() => {}); await page.waitForTimeout(Math.min(4000, Math.max(0, left() - 1000))); break; }
      }
      await page.waitForLoadState('networkidle', { timeout: Math.max(1000, Math.min(6000, left() - 500)) }).catch(() => {});
      await Promise.race([Promise.all(pend), new Promise(r => setTimeout(r, 3000))]);
      log.info?.('[BROWSER] api calls collected', { host: (() => { try { return new URL(pageUrl).hostname; } catch { return ''; } })(), calls: calls.length, ms: Date.now() - started });
      return { calls, title: await page.title().catch(() => '') };
    } catch (e) {
      log.warn?.('[BROWSER] api page failed', { message: String(e?.message || e).slice(0, 160) });
      return { calls, error: String(e?.message || e).slice(0, 160) };
    } finally { await ctx.close().catch(() => {}); }
  }, true);
}

// 16.12 (owner, extension 13): a JumboMail share page read like a visitor's
// browser does: its own gallery API answers (mail, folders, files in every
// folder), called from inside the page so its cookies / csrf go along.
export function jumboGallery(pageUrl, { timeoutMs = 40000, debug = false, env = process.env, log = console } = {}) {
  if (!/^https:\/\//i.test(String(pageUrl || '')) || !browserAvailable(env)) return Promise.resolve(null);
  return slot(async () => {
    const started = Date.now();
    const b = await getBrowser(env);
    const ctx = await b.newContext({ userAgent: UA, locale: 'he-IL', viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true });
    const seen = {}; const extra = [];
    try {
      await ctx.route('**/*', r => ['image', 'font', 'media'].includes(r.request().resourceType()) ? r.abort() : r.continue());
      ctx.on('request', req => {
        try {
          const u = new URL(req.url());
          if (!/(^|\.)jumbomail\.me$/i.test(u.hostname) || !/^\/(Mails|Files|Download)/i.test(u.pathname)) return;
          const k = u.pathname.split('/').pop();
          if (!seen[k]) seen[k] = { url: req.url(), method: req.method(), post: req.postData() || '', headers: req.headers() };
          if (debug && extra.length < 30) extra.push({ k, url: req.url().slice(0, 300), post: String(req.postData() || '').slice(0, 600) });
        } catch { /* ignore */ }
      });
      const page = await ctx.newPage();
      const left = () => timeoutMs - (Date.now() - started);
      const filesResp = page.waitForResponse(r => /ReactGetGalleryFiles/i.test(r.url()), { timeout: Math.max(5000, left() - 5000) }).catch(() => null);
      await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: Math.max(5000, left() - 4000) }).catch(() => {});
      let fr = await Promise.race([filesResp, new Promise(r => setTimeout(() => r(null), 9000))]);
      if (!fr) {
        const el = await page.getByText('הצג קבצים', { exact: false }).first().elementHandle({ timeout: 2000 }).catch(() => null);
        if (el) await el.click({ timeout: 2000, force: true }).catch(() => {});
        fr = await filesResp;
      }
      const call = async (name, body) => {
        const s = seen[name] || seen.ReactGetGalleryFiles;
        if (!s) return null;
        const url = s.url.replace(/[^/]+$/, name);
        const h = { ...s.headers }; for (const k of Object.keys(h)) if (/^(host|content-length|cookie|origin|referer|sec-|accept-encoding|connection|user-agent)/i.test(k)) delete h[k];
        return page.evaluate(async ([u, hh, bd]) => {
          const r = await fetch(u, { method: 'POST', headers: hh, body: JSON.stringify(bd), credentials: 'include' });
          const t = await r.text(); try { return JSON.parse(t); } catch { return { status: r.status, text: t.slice(0, 2000) }; }
        }, [url, h, body]).catch(e => ({ error: String(e?.message || e).slice(0, 200) }));
      };
      const base = (() => { try { return JSON.parse(seen.ReactGetGalleryFiles?.post || '{}'); } catch { return {}; } })();
      const id = base.encryptedMailId || (String(pageUrl).match(/([0-9A-F]{20,})/i) || [])[1];
      const boot = await call('ReactGetGalleryBootstrap', { encryptedMailId: id, isCollection: false });
      const folders = await call('ReactGetGalleryFolders', { encryptedMailId: id, isCollection: false });
      let root = null; try { root = fr ? await fr.json() : null; } catch { root = null; }
      if (!root) root = await call('ReactGetGalleryFiles', { encryptedMailId: id, isCollection: false, folderId: 0, page: 1, perPage: 100, sortBy: 'name', sortAsc: true });
      const folderList = (() => { const f = folders?.folders || folders?.items || folders?.data || folders; return Array.isArray(f) ? f : []; })();
      const byFolder = [];
      for (const f of folderList.slice(0, 30)) {
        const fid = f.id ?? f.folderId ?? f.Id;
        if (fid == null || left() < 3000) continue;
        byFolder.push({ folder: f, files: await call('ReactGetGalleryFiles', { encryptedMailId: id, isCollection: false, folderId: fid, page: 1, perPage: 100, sortBy: 'name', sortAsc: true }) });
      }
      let dl = null, tries = null;
      if (debug) {
        const first = byFolder.map(x => x.files?.items || []).flat()[0];
        if (first) {
          tries = {};
          const fid = first.id ?? first.fileId;
          for (const [name, body] of [
            ['single', { downloadType: 'single', fileList: [fid] }], ['file', { downloadType: 'file', fileList: [fid] }],
            ['zipList', { downloadType: 'zip', fileList: [fid] }], ['ids', { downloadType: 'single', fileIds: [fid] }]]) {
            tries[name] = await call('ReactGetDownloadLink', { encryptedMailId: id, isCollection: false, folderPathId: null, culture: 'he', isProxySuccess: true, ...body });
          }
        }
        const btn = await page.getByText('הורדה', { exact: true }).first().elementHandle({ timeout: 1500 }).catch(() => null);
        if (btn) { await btn.click({ timeout: 2000, force: true }).catch(() => {}); await page.waitForTimeout(3000); }
        dl = Object.keys(seen);
      }
      log.info?.('[BROWSER] jumbo gallery', { folders: folderList.length, ms: Date.now() - started });
      return { id, boot, root, folders, byFolder, seen: debug ? Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, { url: v.url.slice(0, 300), post: v.post.slice(0, 500), headers: Object.keys(v.headers) }])) : undefined, extra: debug ? extra : undefined, dl, tries, ms: Date.now() - started };
    } catch (e) {
      log.warn?.('[BROWSER] jumbo gallery failed', { message: String(e?.message || e).slice(0, 160) });
      return { error: String(e?.message || e).slice(0, 160) };
    } finally { await ctx.close().catch(() => {}); }
  }, true);
}
// 16.12: JumboMail files downloaded through the page (jumbomail.js).
export function browserTools(env = process.env) {
  if (!browserAvailable(env)) return {};
  return { getBrowser: () => getBrowser(env), slot };
}
