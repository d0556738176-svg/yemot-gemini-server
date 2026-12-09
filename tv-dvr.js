// Owner, 9.12: replays must be full 60-minute hours, also after a stall of a
// channel's stream or a power cut of our server. Many channels' live streams
// keep the last minutes/hours on the CDN (an HLS "DVR window"): what the live
// recorder missed can be fetched back from there by time.
//
// This module reads a channel's HLS playlist (the address and headers of the
// last working recorder command, kept in REC_DIR/.args-<key>.json - never
// logged) and returns its segments with their wall-clock times
// (EXT-X-PROGRAM-DATE-TIME), so a hole [from, to) can be cut out of it.

import { readFileSync } from 'node:fs';
import path from 'node:path';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

// The stream address and headers of a channel's last working recorder.
export function streamOf(key, recDir) {
  try {
    const a = JSON.parse(readFileSync(path.join(recDir, '.args-' + String(key).replace(/[^a-zA-Z0-9]/g, '-') + '.json'), 'utf8'));
    const i = a.indexOf('-i'); const url = i >= 0 ? a[i + 1] : null;
    const h = a.indexOf('-headers'); const headers = { 'User-Agent': UA };
    if (h >= 0) for (const line of String(a[h + 1] || '').split('\r\n')) { const m = /^([^:]+):\s*(.*)$/.exec(line); if (m) headers[m[1]] = m[2]; }
    return url ? { url, headers } : null;
  } catch { return null; }
}

const attr = (line, name) => { const m = new RegExp('(?:^|[:,])' + name + '=("([^"]*)"|[^,]*)').exec(line); return m ? (m[2] ?? m[1]) : null; };

export function parseMaster(text, base) {
  const lines = String(text).split(/\r?\n/);
  const variants = [], audios = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (l.startsWith('#EXT-X-STREAM-INF')) {
      let u = ''; for (let j = i + 1; j < lines.length; j++) { const x = lines[j].trim(); if (x && !x.startsWith('#')) { u = x; break; } }
      if (u) variants.push({ url: new URL(u, base).href, bw: Number(attr(l, 'BANDWIDTH')) || 0, audio: attr(l, 'AUDIO') });
    } else if (l.startsWith('#EXT-X-MEDIA') && attr(l, 'TYPE') === 'AUDIO' && attr(l, 'URI')) {
      audios.push({ url: new URL(attr(l, 'URI'), base).href, group: attr(l, 'GROUP-ID'), def: attr(l, 'DEFAULT') === 'YES' });
    }
  }
  return { variants, audios };
}

export function parseMedia(text, base) {
  const lines = String(text).split(/\r?\n/);
  let target = 0, seq = 0, pdt = null, dur = 0, endlist = false, type = null, key = null, map = null;
  const segs = [];
  for (const raw of lines) {
    const l = raw.trim(); if (!l) continue;
    if (l.startsWith('#EXT-X-TARGETDURATION:')) target = Number(l.split(':')[1]) || 0;
    else if (l.startsWith('#EXT-X-MEDIA-SEQUENCE:')) seq = Number(l.split(':')[1]) || 0;
    else if (l.startsWith('#EXT-X-PLAYLIST-TYPE:')) type = l.split(':')[1];
    else if (l.startsWith('#EXT-X-ENDLIST')) endlist = true;
    else if (l.startsWith('#EXT-X-KEY')) key = attr(l, 'METHOD');
    else if (l.startsWith('#EXT-X-MAP')) { const u = attr(l, 'URI'); map = u ? new URL(u, base).href : null; }
    else if (l.startsWith('#EXT-X-PROGRAM-DATE-TIME:')) { const t = Date.parse(l.slice(l.indexOf(':') + 1)); if (Number.isFinite(t)) pdt = t; }
    else if (l.startsWith('#EXTINF:')) dur = parseFloat(l.slice(8)) || 0;
    else if (!l.startsWith('#')) {
      const prev = segs[segs.length - 1];
      const at = pdt !== null ? pdt : (prev && prev.at !== null ? prev.at + prev.dur * 1000 : null);
      segs.push({ url: new URL(l, base).href, dur, at, seq: seq + segs.length, ...(map ? { map } : {}) });
      pdt = null; dur = 0;
    }
  }
  const window = segs.reduce((s, x) => s + x.dur, 0);
  return { segs, target, seq, endlist, type, key, windowSec: Math.round(window), from: segs[0]?.at ?? null, to: segs.length && segs[segs.length - 1].at !== null ? segs[segs.length - 1].at + segs[segs.length - 1].dur * 1000 : null };
}

async function getText(url, headers, fetchImpl = fetch, ms = 15000) {
  const r = await fetchImpl(url, { headers, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return { text: await r.text(), url: r.url || url };
}

// The media playlist to cut from: an audio rendition if the master has one,
// else the lowest-bandwidth variant (the same audio, the fewest bytes).
export async function mediaPlaylist(stream, { fetchImpl = fetch } = {}) {
  const m = await getText(stream.url, stream.headers, fetchImpl);
  if (!/#EXTM3U/.test(m.text)) return { kind: 'not-hls' };
  if (!/#EXT-X-STREAM-INF/.test(m.text)) return { kind: 'media', url: m.url, ...parseMedia(m.text, m.url) };
  const ms = parseMaster(m.text, m.url);
  const audio = ms.audios.find(a => a.def) || ms.audios[0];
  const pick = audio ? audio.url : [...ms.variants].sort((a, b) => a.bw - b.bw)[0]?.url;
  if (!pick) return { kind: 'empty-master' };
  const p = await getText(pick, stream.headers, fetchImpl);
  return { kind: audio ? 'audio-rendition' : 'variant', url: p.url, ...parseMedia(p.text, p.url) };
}

// Read-only summary for the status page: how far back each channel can be fetched.
export async function dvrInfo(key, recDir, opts = {}) {
  const s = streamOf(key, recDir);
  if (!s) return { key, ok: false, why: 'no recorder address yet' };
  try {
    const p = await mediaPlaylist(s, opts);
    if (!p.segs) return { key, ok: false, why: p.kind, host: new URL(s.url).host, path: new URL(s.url).pathname.split('/').slice(0, 3).join('/') };
    return { key, ok: true, kind: p.kind, host: new URL(s.url).host, segments: p.segs.length, segSec: p.target, windowSec: p.windowSec,
      times: p.segs.some(x => x.at !== null), from: p.from ? new Date(p.from).toISOString() : null, to: p.to ? new Date(p.to).toISOString() : null, encrypted: p.key && p.key !== 'NONE' ? p.key : null };
  } catch (e) { return { key, ok: false, host: (() => { try { return new URL(s.url).host; } catch { return null; } })(), why: String(e?.message || e).slice(0, 120) }; }
}

// Some CDNs (AWS MediaPackage "startover") give an older part of the stream
// when asked with start=/end= (epoch seconds). Read-only probe of that.
export async function shiftProbe(key, recDir, agoSec, opts = {}) {
  const s = streamOf(key, recDir); if (!s) return { key, ok: false, why: 'no address' };
  const out = { key };
  for (const [name, val] of [['start', String(Math.floor(Date.now() / 1000) - agoSec)], ['start', new Date(Date.now() - agoSec * 1000).toISOString().replace(/\.\d+Z$/, 'Z')]]) {
    try {
      const u = new URL(s.url); u.searchParams.set(name, val); u.searchParams.set('end', String(Math.floor(Date.now() / 1000) - agoSec + 600));
      const p = await mediaPlaylist({ ...s, url: u.href }, opts);
      out[name + (val.includes('T') ? 'Iso' : 'Epoch')] = p.segs ? { segments: p.segs.length, from: p.from ? new Date(p.from).toISOString() : null, to: p.to ? new Date(p.to).toISOString() : null, endlist: p.endlist } : { why: p.kind };
    } catch (e) { out[name + (val.includes('T') ? 'Iso' : 'Epoch')] = { why: String(e?.message || e).slice(0, 80) }; }
  }
  return out;
}

// The same platform (Redge / medonecdn: Kan 11, channel 14) serves its streams
// as DASH or HLS, with a DVR window on request (dvr=<ms>). Read-only probe.
export function altUrls(url) {
  const out = [];
  try {
    const u = new URL(url);
    if (!/medonecdn|redge/.test(u.host)) return out;
    const base = u.origin + u.pathname.replace('/livedash/', '/livehls/').replace(/live\.livx.*$/, 'live.livx/playlist.m3u8');
    for (const dvr of ['7200000', '3600000']) out.push(base + '?dvr=' + dvr);
  } catch {}
  return out;
}
export async function altProbe(key, recDir, opts = {}, extra = []) {
  const s = streamOf(key, recDir); if (!s) return null;
  const out = [];
  for (const u of [...new Set([...altUrls(s.url), ...extra.flatMap(x => altUrls(x))])]) {
    try { const p = await mediaPlaylist({ ...s, url: u }, opts); out.push({ dvr: new URL(u).searchParams.get('dvr'), path: new URL(u).pathname, segments: p.segs?.length || 0, windowSec: p.windowSec || 0, times: !!p.segs?.some(x => x.at !== null), why: p.segs ? undefined : p.kind }); }
    catch (e) { out.push({ dvr: new URL(u).searchParams.get('dvr'), why: String(e?.message || e).slice(0, 80) }); }
  }
  return out;
}

// Owner, 9.12: the stream to fill holes from - the longest window there is.
// Channel 14's recorder plays the live form (32 s kept); the same stream with
// dvr= keeps 2 hours. Kan 11 records DASH through a Bezeq cache; its HLS form
// on the station's own CDN is tried (extra: the station page addresses).
const bestCache = new Map();
export async function bestStream(key, recDir, extra = [], opts = {}) {
  const rec = streamOf(key, recDir);
  const c = bestCache.get(key); if (c && Date.now() - c.at < 30 * 60000) return c.s || rec;
  const cands = [...new Set([...(rec ? altUrls(rec.url) : []), ...extra.flatMap(u => altUrls(u))])];
  let pick = null;
  for (const u of cands) {
    try { const p = await mediaPlaylist({ url: u, headers: rec?.headers || { 'User-Agent': UA } }, opts); if (p.segs?.length && p.to !== null && p.windowSec >= 600) { pick = { url: u, headers: rec?.headers || { 'User-Agent': UA } }; break; } } catch {}
  }
  bestCache.set(key, { at: Date.now(), s: pick });
  return pick || rec;
}
