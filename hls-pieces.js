// 30.12 (owner: Mako recordings must come down fast and never fail). Measured on the live server: the stream tool brought 8% of a
// Mako recording in 5 seconds and then stood still for minutes, and of another 82% in 17 seconds and then got only refusals (403).
// Here every line has its own clock: a line that stops is dropped and the rest of that piece is asked for on a new one, from the
// byte where it stopped. A ticket that ended is replaced; when the site refuses or slows, we wait and go on with fewer lines. The percentage is the real length that came down. Anything unusual is left to the stream tool.
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createDecipheriv } from 'node:crypto';

const other = why => Object.assign(new Error('not for the piece downloader: ' + why), { code: 'hls_unsupported' });
const attrs = s => Object.fromEntries([...String(s).matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)].map(m => [m[1], m[2].replace(/^"|"$/g, '')]));

export function parseMaster(text, base) {
  const lines = String(text).split(/\r?\n/).map(x => x.trim()), variants = [], audio = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('#EXT-X-MEDIA:')) { const a = attrs(lines[i].slice(13)); if (a.TYPE === 'AUDIO') audio.push({ group: a['GROUP-ID'], url: a.URI ? new URL(a.URI, base).href : null, main: a.DEFAULT === 'YES', lang: a.LANGUAGE || '' }); }
    else if (lines[i].startsWith('#EXT-X-STREAM-INF:')) {
      const a = attrs(lines[i].slice(18)), u = lines.slice(i + 1).find(x => x && !x.startsWith('#'));
      if (u) variants.push({ url: new URL(u, base).href, rate: Number(a.BANDWIDTH) || 0, height: Number(String(a.RESOLUTION || '').split('x')[1]) || 0, audio: a.AUDIO || null, soundOnly: !!a.CODECS && !/avc|hvc|hev|vp0?9|av01|dvh/i.test(a.CODECS) });
    }
  }
  return variants.length ? { variants, audio } : null;
}
// What to bring: for the ear only the sound track when the site keeps one apart, else the picture asked for with its sound.
export function chooseTracks(m, { mode = 'audio', height = 720, small = false } = {}) {
  const v = [...m.variants].sort((a, b) => b.rate - a.rate), sound = x => { const g = m.audio.filter(a => a.group === x?.audio && a.url); return g.find(a => a.main) || g[0] || null; };
  if (mode !== 'video') {
    const s = sound(v[0]); if (s) return [s.url];
    const only = v.find(x => x.soundOnly); if (only) return [only.url];
    return [(small ? v.filter(x => !x.soundOnly).at(-1) || v.at(-1) : v[0]).url];
  }
  const pics = v.filter(x => !x.soundOnly), fit = pics.filter(x => !x.height || x.height <= height), p = fit[0] || pics.at(-1) || v[0], s = sound(p);
  return s ? [p.url, s.url] : [p.url];
}
export function parseMedia(text, base, { asVod = false } = {}) {
  if (!/^\s*#EXTM3U/.test(text)) throw other('no playlist');
  if (!asVod && !/#EXT-X-ENDLIST/.test(text) && !/#EXT-X-PLAYLIST-TYPE:\s*VOD/i.test(text)) throw other('live');
  const out = []; let dur = 0, key = null, map = null, range = null, seq = 0, after = 0;
  const br = s => { const [n, o] = String(s).split('@').map(Number); const at = Number.isFinite(o) ? o : after; after = at + n; return [at, at + n - 1]; };
  for (const l of String(text).split(/\r?\n/).map(x => x.trim())) {
    if (l.startsWith('#EXT-X-MEDIA-SEQUENCE:')) seq = Number(l.slice(22)) || 0;
    else if (l.startsWith('#EXTINF:')) dur = parseFloat(l.slice(8)) || 0;
    else if (l.startsWith('#EXT-X-BYTERANGE:')) range = br(l.slice(17));
    else if (l.startsWith('#EXT-X-KEY:')) { const a = attrs(l.slice(11)); if (a.METHOD === 'NONE') key = null; else if (a.METHOD === 'AES-128' && a.URI && (!a.KEYFORMAT || a.KEYFORMAT === 'identity')) key = { url: new URL(a.URI, base).href, iv: a.IV ? Buffer.from(a.IV.replace(/^0x/i, '').padStart(32, '0'), 'hex') : null }; else throw other('protected'); }
    else if (l.startsWith('#EXT-X-MAP:')) { const a = attrs(l.slice(11)), m = { url: new URL(a.URI, base).href, range: a.BYTERANGE ? br(a.BYTERANGE) : null }; if (map && (map.url !== m.url || String(map.range) !== String(m.range))) throw other('several beginnings'); if (key) throw other('protected beginning'); map = m; }
    else if (l && !l.startsWith('#')) { const iv = key && (key.iv || (() => { const b = Buffer.alloc(16); b.writeBigUInt64BE(BigInt(seq), 8); return b; })()); out.push({ url: new URL(l, base).href, dur, range, key: key ? { url: key.url, iv } : null }); seq++; range = null; dur = 0; }
  }
  if (!out.length) throw other('empty');
  return { pieces: out, map, seconds: out.reduce((a, p) => a + p.dur, 0) };
}

// 30.12 (measured): Mako's file server refused everything after 385 pieces asked in 16 seconds (24 a second), new ticket or not; at
// night a whole 62-minute edition came from it with no refusal at a calmer pace. (The site's own player uses another server, now first.) That rule is kept, not gone
// around: what we ask of each server is counted, a refusal makes us go at half that pace from then on, and again half if needed.
// WEB_SITE_QUOTA="host=requests/seconds,..." sets it beforehand.
const PACE_MS = 10000;
const asked = new Map(), learned = new Map();
const quotaOf = host => { if (learned.has(host)) return learned.get(host); for (const x of String(process.env.WEB_SITE_QUOTA || '').split(',')) { const m = /^\s*([^=]+)=(\d+)\/(\d+)\s*$/.exec(x); if (m && (host === m[1] || host.endsWith('.' + m[1]))) return { n: Number(m[2]), ms: Number(m[3]) * 1000 }; } return null; };
export const siteLimits = () => Object.fromEntries([...learned].map(([h, q]) => [h, { requests: q.n, perSeconds: q.ms / 1000 }]));
const recent = (host, ms) => { const t = (asked.get(host) || []).filter(x => x > Date.now() - 900000); asked.set(host, t); return t.filter(x => x > Date.now() - ms); };
const roomIn = (host, pace) => { const q = quotaOf(host) || pace; if (!q) return 0; const t = recent(host, q.ms); const gap = q.ms / q.n; return Math.max(0, (t.length ? t.at(-1) + gap - Date.now() : 0), t.length < q.n ? 0 : t[t.length - q.n] + q.ms - Date.now()); };

const wait = (ms, signal) => new Promise((r, j) => { const t = setTimeout(r, ms); signal?.addEventListener('abort', () => { clearTimeout(t); j(Object.assign(new Error('aborted'), { name: 'AbortError' })); }, { once: true }); });

export async function downloadPieces(web, dir, { mode = 'audio', height, small = false, signal, maxBytes = Infinity, onProgress, refresh = null, log = null, threads = 8, headMs = 12000, idleMs = 6000, giveUpMs = 600000, probeMs = 45000, pace = null, fetchImpl = fetch } = {}) {
  const stop = new AbortController(), off = () => stop.abort(); signal?.addEventListener('abort', off, { once: true }); if (signal?.aborted) off();
  const S = { lines: threads, stopped: 0, refused: 0, renewed: 0, codes: {}, missing: 0, asked: 0, pieces: 0, waited: 0, log: [] }, t0 = Date.now(), jar = new Map(), aborted = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
  const headers = url => { const h = { ...(web.httpHeaders || {}) }; if (web.referer) h.Referer = web.referer; const c = [new URL(url).host === new URL(web.url).host ? web.cookie : null, jar.get(new URL(url).host)].filter(Boolean).join('; '); if (c && !/[\r\n]/.test(c)) h.Cookie = c; return h; };
  // One request; the clock starts again with every part that arrives. What came before a stop is kept in `got`.
  async function ask(url, range, got = [], count = null) {
    const c = new AbortController(), kill = () => c.abort(); stop.signal.addEventListener('abort', kill, { once: true });
    let clock = setTimeout(kill, headMs); const have = got.reduce((a, b) => a + b.length, 0);
    try {
      S.asked++; { const host = new URL(url).host; asked.set(host, [...(asked.get(host) || []), Date.now()]); }
      const h = headers(url); if (range || have) h.Range = 'bytes=' + ((range?.[0] || 0) + have) + '-' + (range ? range[1] : '');
      const r = await fetchImpl(url, { headers: h, signal: c.signal });
      const set = r.headers.getSetCookie?.() || []; if (set.length) { const m = new Map((jar.get(new URL(r.url || url).host) || '').split('; ').filter(Boolean).map(x => [x.split('=')[0], x])); for (const s of set) { const p = s.split(';')[0]; m.set(p.split('=')[0], p); } jar.set(new URL(r.url || url).host, [...m.values()].join('; ')); }
      if (!r.ok) { const said = r.status === 404 ? '' : (await r.text().catch(() => '')).replace(/<[^>]*>/g, ' ').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 140); throw Object.assign(new Error('answer ' + r.status), { status: r.status, said, after: Math.min(60, Number(r.headers.get('retry-after')) || 0) }); }
      if (range && r.status !== 206) throw other('no part of a file');
      if (have && r.status !== 206) got.length = 0;
      const want = Number(r.headers.get('content-encoding') ? 0 : r.headers.get('content-length')) || 0; let n = 0;
      for await (const b of r.body) { clearTimeout(clock); clock = setTimeout(kill, idleMs); got.push(Buffer.from(b)); n += b.length; count?.(b.length); }
      if (want && n < want) throw new Error('cut');
      return { data: Buffer.concat(got), url: r.url || url };
    } catch (e) { if (stop.signal.aborted) throw aborted(); if (c.signal.aborted) throw Object.assign(new Error('the line stopped'), { stopped: true }); throw e; }
    finally { clearTimeout(clock); stop.signal.removeEventListener('abort', kill); }
  }
  async function small4(url, range = null) { for (let i = 0; ; i++) { try { return await ask(url, range); } catch (e) { if (e.name === 'AbortError' || e.code || i >= 3 || [401, 403, 404, 410].includes(e.status)) throw e; await wait(400 * (i + 1), stop.signal); } } }
  async function load(url) {
    const first = await small4(url), m = parseMaster(first.data.toString('utf8'), first.url);
    if (m) S.offered = m.variants.map(v => v.height).filter(Boolean).sort((a, b) => b - a).join(',');
    if (!m) return [parseMedia(first.data.toString('utf8'), first.url, web)];
    return Promise.all(chooseTracks(m, { mode, height, small }).map(async u => { const p = await small4(u); return parseMedia(p.data.toString('utf8'), p.url, web); }));
  }
  try {
    if (!/\.m3u8(?:\?|$)/i.test(web.url)) throw other('not hls');
    let tracks = await load(web.url), turn = 0, renewing = null, renewedAt = Date.now();
    const total = tracks.reduce((a, t) => a + t.seconds, 0) || 1, keys = new Map(), jobs = tracks.flatMap((t, ti) => t.pieces.map((p, i) => ({ ti, i, dur: p.dur, got: [], tries: 0 })));
    // A new ticket for the same recording: the same pieces, new addresses.
    const renew = seen => { if (!refresh || seen !== turn) return Promise.resolve(); return renewing ||= (async () => {
      try { if (Date.now() - renewedAt < 3000) await wait(3000, stop.signal); const f = await refresh(); if (f?.url) { const now = await (Object.assign(web = { ...web, ...f }), load(web.url)); if (now.length === tracks.length && now.every((t, i) => t.pieces.length === tracks[i].pieces.length)) { tracks = now; S.renewed++; } } }
      catch (e) { if (e.name === 'AbortError') throw e; } finally { turn++; renewedAt = Date.now(); renewing = null; } })(); };
    S.pieces = jobs.length; let holdUntil = 0, refusedAt = 0, renewedOnce = false, sec = 0, bytes = 0, lastGain = Date.now(), lastPct = -1, good = 0, busy = 0, dead = null; const queue = [...jobs];
    const file = j => path.join(dir, 'p' + j.ti + '-' + j.i);
    async function one(j) {
      const seen = turn, p = tracks[j.ti].pieces[j.i];
      try {
        if (p.key && !keys.has(p.key.url)) keys.set(p.key.url, (await small4(p.key.url)).data);
        let { data } = await ask(p.url, p.range, j.got, n => { bytes += n; lastGain = Date.now(); if (bytes > maxBytes) { dead = Object.assign(new Error('Source exceeds supported size'), { code: 'too_large' }); off(); } });
        if (p.key) { const d = createDecipheriv('aes-128-cbc', keys.get(p.key.url), p.key.iv); data = Buffer.concat([d.update(data), d.final()]); }
        await fs.writeFile(file(j), data); j.got = []; sec += j.dur; lastGain = Date.now();
        const pct = Math.min(99, Math.floor(100 * sec / total)); if (pct > lastPct) { lastPct = pct; try { onProgress?.({ percent: pct, done: Math.round(sec), total: Math.round(total) }); } catch {} }
        if (refusedAt) { S.log.push([Math.round((Date.now() - t0) / 1000), 'open again after ' + Math.round((Date.now() - refusedAt) / 1000) + 's']); refusedAt = 0; S.lines = threads; } if (++good >= 25) renewedOnce = false; if (good >= 25 && S.lines < threads) { S.lines++; good = 0; }
      } catch (e) {
        if (e.name === 'AbortError') throw dead || e; if (e.code === 'hls_unsupported') throw e;
        good = 0; j.tries++; if (S.log.length < 6) S.log.push([Math.round((Date.now() - t0) / 1000), e.status || (e.stopped ? 'stopped' : String(e.cause?.code || e.message).slice(0, 30)), Math.round(100 * sec / total), S.lines, e.said || ''].filter(x => x !== ''));
        if (e.status) { S.refused++; S.codes[e.status] = (S.codes[e.status] || 0) + 1; } else S.stopped++;
        if (/bad decrypt|wrong final/i.test(e.message)) j.got = [];
        if (e.status === 416) j.got = [];
        // A piece the site itself does not have: a few seconds are left out rather than the whole recording lost.
        if ((e.status === 404 || e.status === 410) && j.tries >= 4) { if (++S.missing > Math.max(1, jobs.length * 0.01)) throw Object.assign(new Error('pieces are missing at the site'), { code: 'direct_failed' }); sec += j.dur; return; }
        if (!e.status && S.stopped % 2 === 0) S.lines = Math.max(2, S.lines - 1);
        queue.unshift(j);
        // Refused: first a new ticket, once. Refused with it too: the site has had enough of us. One quiet question at a time,
        // about another piece each time, until it opens; and what we had asked till then is the limit from now on.
        if ([401, 403, 429].includes(e.status) || e.status >= 500) {
          if (!refusedAt && !renewedOnce && refresh && e.status < 429) { renewedOnce = true; await renew(seen); }
          else if (renewing) await renewing; // another line is already bringing the new ticket
          else if (Date.now() >= holdUntil && seen === turn) {
            const host = new URL(p.url).host;
            if (!refusedAt) { refusedAt = Date.now(); const all = recent(host, 120000), q = quotaOf(host) || pace; let n = 0; for (let i = 0, k = 0; i < all.length; i++) { while (all[i] - all[k] > PACE_MS) k++; n = Math.max(n, i - k + 1); } S.log.push([Math.round((Date.now() - t0) / 1000), 'refused at ' + n + ' requests in 10 s (' + all.length + ' in 2 minutes)']); if (n >= 20) learned.set(host, { n: Math.max(10, Math.floor(Math.min(n, q ? q.n * PACE_MS / q.ms : n) / 2)), ms: PACE_MS }); }
            const ms = Math.max(1000 * (e.after || 0), probeMs); holdUntil = Date.now() + ms; S.waited += Math.round(ms / 1000); S.lines = 1; queue.push(queue.shift());
          }
        } else if (e.status === 410 || j.tries % 4 === 0) await renew(seen);
        await wait(Math.min(3000, 200 * j.tries), stop.signal);
      }
    }
    await new Promise((ok, bad) => {
      let over = false, soon = null; const end = e => { if (over) return; over = true; clearInterval(tick); clearTimeout(soon); if (e) { off(); bad(e); } else ok(); };
      const more = () => { if (over) return; if (!queue.length && !busy) return end(); if (Date.now() < holdUntil) return; while (busy < S.lines && queue.length) { const w = roomIn(new URL(tracks[queue[0].ti].pieces[queue[0].i].url).host, pace); if (w > 0) { clearTimeout(soon); soon = setTimeout(more, w + 1); return; } busy++; one(queue.shift()).then(() => { busy--; more(); }, e => { busy--; end(dead || e); }); } };
      const tick = setInterval(() => { if (stop.signal.aborted) end(dead || aborted()); else if (Date.now() - lastGain > giveUpMs) end(Object.assign(new Error('the site stopped sending at ' + Math.max(0, lastPct) + '%'), { code: refusedAt ? 'site_refused' : 'direct_stalled' })); else more(); }, 500);
      more();
    }).catch(e => { e.stats = S; throw e; });
    const files = [];
    for (const [ti, t] of tracks.entries()) {
      const f = path.join(dir, 'track' + ti + (t.map ? '.mp4' : '.ts')), w = createWriteStream(f), put = b => new Promise((r, j) => w.write(b, e => e ? j(e) : r()));
      if (t.map) await put((await small4(t.map.url, t.map.range)).data);
      for (let i = 0; i < t.pieces.length; i++) { const p = path.join(dir, 'p' + ti + '-' + i), b = await fs.readFile(p).catch(() => null); if (b) await put(b); await fs.rm(p, { force: true }); }
      await new Promise((r, j) => w.end(e => e ? j(e) : r())); files.push(f);
    }
    log?.info?.('[PIECES] all came', { pieces: jobs.length, mb: Math.round(bytes / 1e5) / 10, seconds: Math.round(total), ...S });
    return { files, bytes, seconds: total, stats: S };
  } finally { signal?.removeEventListener('abort', off); }
}
