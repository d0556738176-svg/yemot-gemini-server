// 31.12 (owner, with a sample file "יוסף אזולאי - לא יכול לקום.mp3"): what he saves to his private Drive carries
// a clean Hebrew name with spaces, and inside the file every detail there is about it: singer / channel, exact
// publish time, length, views, the description, and all the words of the song or the video, in Hebrew.
import fs from 'node:fs/promises';
import path from 'node:path';
import { groqChat } from './groq-chat.js';

const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u200d\ufe0f\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;
const HEB = /[א-ת]/;
const EXTRA = /\s*[([{][^)\]}]*(?:official|video|clip|audio|lyrics?|prod\.?|hd|4k|קליפ|וידאו|רשמי|הרשמי|מילים)[^)\]}]*[)\]}]/giu;

// "עברית | English", emoji, hashtags, "(Official Video)" -> only the Hebrew name. '' when it has no Hebrew.
export function hebrewName(title) {
  const t = String(title || '').normalize('NFC').replace(/[֑-ׇ]/g, '').replace(EMOJI, ' ').replace(EXTRA, ' ').replace(/(?:^|\s)#[^\s#]+/gu, ' ');
  const segs = t.split(/\s*[|｜•]\s*/).map(x => x.trim()).filter(x => HEB.test(x)).map(x => {
    const last = Math.max(...[...x].map((c, i) => HEB.test(c) ? i : -1)), chars = [...x], tail = chars.slice(last + 1).join('');
    return (tail.match(/[A-Za-z]{2,}/g) || []).length >= 2 ? chars.slice(0, last + 1).join('') + tail.replace(/^([^A-Za-z]*?)[\s_\-–:]*[A-Za-z][\s\S]*$/, '$1') : x;
  });
  return [...new Set(segs)].join(' - ').replace(/_/g, ' ').replace(/\s*[–—]\s*/g, ' - ').replace(/\s+/g, ' ').replace(/(?: - )+/g, ' - ').replace(/^[\s\-,.:]+|[\s\-,:]+$/g, '').trim();
}
// The name shown in the file and on it: "singer - song", in Hebrew always (another language is translated).
export async function cleanTitle(title, { singer = '', env = process.env, chat = groqChat } = {}) {
  let t = hebrewName(title);
  if (!t) {
    const src = String(title || '').replace(EMOJI, ' ').replace(EXTRA, ' ').replace(/(?:^|\s)#[^\s#]+/gu, ' ').replace(/\s+/g, ' ').trim();
    const tr = src ? String(await Promise.resolve(chat([
      { role: 'system', content: 'Translate this video title into short, natural Hebrew (Hebrew letters). Write names of people, bands and products in Hebrew letters too. Output only the Hebrew title.' },
      { role: 'user', content: src }], { env, maxTokens: 120, timeoutMs: 12000 })).catch(() => '') || '').split('\n')[0].replace(/^["'״]+|["'״]+$/g, '').trim() : '';
    t = HEB.test(tr) ? (hebrewName(tr) || tr) : src;
  }
  // "song - singer" -> "singer - song", when the second part is the channel's own name.
  const p = t.split(' - '), s = hebrewName(singer);
  if (s && p.length === 2 && p[1].trim() === s && p[0].trim() !== s) t = p[1].trim() + ' - ' + p[0].trim();
  return t || String(title || '').trim();
}
export function driveFileName(title, ext = '', max = 120) {
  let s = String(title || '').normalize('NFC').replace(EMOJI, ' ').replace(/"/g, '״').replace(/\s*:\s*/g, ' - ').replace(/[\\/]+/g, '-').replace(/[?*<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  if ([...s].length > max) s = [...s].slice(0, max).join('').replace(/\s+\S*$/, '');
  s = s.replace(/^[\s.\-]+|[\s.\-]+$/g, '');
  return (s || 'קובץ') + (ext ? '.' + ext : '');
}

const share = t => { const h = (String(t).match(/[א-ת]/g) || []).length, a = (String(t).match(/\p{L}/gu) || []).length; return a ? h / a : 0; };
export const isHebrewText = t => share(t) >= 0.3;
export const srtText = s => { const out = []; for (const l of String(s || '').split(/\r?\n/)) { const t = l.replace(/<[^>]+>/g, '').replace(/[\u200e\u200f\u202a-\u202e]/g, '').trim(); if (t && !/^\d+$/.test(t) && !/-->/.test(t) && t !== out.at(-1)) out.push(t); } return out.join('\n'); };

// All the words of the song / the video, in Hebrew: what the uploader or the captions gave, else written from the
// sound; words in another language are translated in full and the source stays under them. null = nothing is said.
const INVENTED = /DimaTorzok|Amara\.org|Субтитры|subtitles by/i;
export const tidyWords = t => String(t || '').split('\n').filter(l => !INVENTED.test(l)).join('\n').replace(/^[ \t]*(?:>>|&gt;&gt;|-)[ \t]*/gm, '').replace(/\[(?:מוזיקה|שירה|מחיאות כפיים|צחוק|music|singing|applause|laughter)\]/gi, ' ').replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
// Sound and video of the same recording asked together: its words are written once, for both.
const wordsOf = new Map();
export async function fullWords(source, opts = {}) {
  const k = opts.id && opts.whole !== false ? String(opts.id) : '';
  if (!k) return writeWords(source, opts);
  if (!wordsOf.has(k)) { wordsOf.set(k, writeWords(source, opts)); while (wordsOf.size > 12) wordsOf.delete(wordsOf.keys().next().value); }
  const p = wordsOf.get(k), w = await p.catch(() => null);
  if (!w && wordsOf.get(k) === p) wordsOf.delete(k);
  return w;
}
// How long each step of writing the words took (seen on the check page).
async function event(id, stages, t0, heard) { if (!id) return; try { (await import('./download-events.js')).downloadEvent('words', id, { ok: heard, seconds: Math.round((Date.now() - t0) / 1000), stages }); } catch {} }
async function writeWords(source, opts = {}) {
  let { existing = '', durationSec = null, ffmpegPath, temp, whole = true, maxMs = 0, log = console, deps = {} } = opts;
  // Captions in two languages: the Hebrew ones are the words.
  let w = tidyWords(/^\[עברית\]\n/.test(String(existing || '').trim()) ? String(existing).trim().replace(/^\[עברית\]\n/, '').split(/\n\n\[[^\]\n]{2,20}\]\n/)[0] : existing); // the captions / the uploader's own words first
  if (w && isHebrewText(w)) return w;
  const short = !(Number(durationSec) > 15 * 60);
  if (!w && short) {
    const lyr = deps.lyrics || (await import('./lyrics-transcribe.js')).transcribedLyrics;
    w = String(await lyr(source, { durationSec, ffmpegPath, log }).catch(() => '') || '').trim();
    if (w && isHebrewText(w)) return w;
  }
  if (!whole) return w || null; // the full writing / translation only for what he asked to save himself
  try {
    const F = await import('./full-transcript.js');
    // 31.12: a busy service does not hold the file back: past the time, the words go in as they were heard.
    const t0 = Date.now(), stages = {}; let heard = null, timer;
    const limit = maxMs || Math.max(8 * 60000, Math.min(20 * 60000, (Number(durationSec) || 0) * 1000 / 5));
    const work = (deps.full || F.fullHebrewText)(source, temp || path.dirname(source), { ffmpegPath, log, proofWithinMs: 4 * 60000, onStage: (s, d) => { stages[s] = Math.round((Date.now() - t0) / 1000); if (d.lines) heard = { ...(heard || {}), ...d }; } });
    work.catch(() => {});
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('the words took too long')), limit); });
    const r = await Promise.race([work, late]).catch(e => { if (heard?.hebrew && heard.lines?.length) return { ...heard, early: true }; throw Object.assign(e, { stages }); }).finally(() => { clearTimeout(timer); void event(opts.id, stages, t0, !!heard); });
    const text = F.paragraphs(r.lines).map(p => '[' + F.clock(p.start) + '] ' + p.text).join('\n');
    const head = r.hebrew ? 'תמלול אוטומטי מלא:' : 'תורגם לעברית' + (F.langName(r.language) ? ' מ' + F.langName(r.language) : '') + ', תמלול אוטומטי מלא:';
    return head + '\n' + text + (w ? '\n\nהמילים בשפת המקור:\n' + w : '');
  } catch (e) { log.warn?.('[DETAILS] the words were not written from the sound', { message: String(e?.message || e).slice(0, 160) }); return w || null; }
}

// A site's recording often comes from the search with a name only: the page itself gives the description, the
// exact publish time and the picture.
export async function enrichWebItem(id, { fetchImpl = fetch, log = console, W = null, S = null } = {}) {
  W ||= await import('./web-items.js'); S ||= await import('./news-site-source.js');
  const w = await W.webItem(id).catch(() => null);
  if (!w || !/^https:\/\//.test(String(w.page || ''))) return null;
  const exact = /T\d\d:\d\d/.test(String(w.uploadDate || ''));
  if (w.description && w.thumbnail && exact) return null;
  // Mako: the details come with the same answer that gives the recording (its page is not asked again).
  try {
    const M = await import('./mako-public-media.js');
    if (M.isMakoEpisode(w.page)) {
      const r = await M.resolveMakoPublic(w.page, { fetchImpl }), add = {};
      if (!w.description && r?.description) add.description = r.description;
      if (!w.thumbnail && /^https:\/\//.test(r?.image || '')) add.thumbnail = r.image;
      if (Object.keys(add).length) W.registerWebItem({ ...w, ...add });
      if (r?.detailKeys) void import('./download-events.js').then(m => m.downloadEvent('site-details', id, { ok: true, keys: r.detailKeys.slice(0, 230) })).catch(() => {});
      return add;
    }
  } catch { return null; }
  try {
    const r = await fetchImpl(w.page, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return null;
    const m = S.bestVideoFromPage(await r.text()), add = {};
    if (!w.description && m.description) add.description = m.description;
    if (!w.thumbnail && /^https:\/\//.test(m.thumbnail || '')) add.thumbnail = m.thumbnail;
    const day = String(w.uploadDate || '').replace(/-/g, '').slice(0, 8);
    if (!exact && m.published && (!day || Math.abs(Date.parse(m.published) - Date.parse(day.slice(0, 4) + '-' + day.slice(4, 6) + '-' + day.slice(6, 8))) < 36 * 3600e3)) add.uploadDate = m.published;
    if (!w.durationSec && m.durationSec) add.durationSec = m.durationSec;
    if (Object.keys(add).length) W.registerWebItem({ ...w, ...add });
    return add;
  } catch (e) { log.warn?.('[DETAILS] page not read', { id, message: String(e?.message || e).slice(0, 100) }); return null; }
}

// The same details in a video file (mp4 has its own field names), through a file: they can be longer than a command.
export function videoTags(song) {
  return Object.fromEntries(Object.entries({ title: song.title, artist: song.artist, album_artist: song.albumArtist, album: song.album, composer: song.composer, date: song.date || song.year, genre: song.genre,
    comment: song.comment, description: song.comment, synopsis: song.comment, lyrics: song.lyrics, copyright: song.albumArtist ? '© ' + song.albumArtist : null, publisher: song.publisher }).filter(([, v]) => v != null && String(v).trim()));
}
export const ffmetadata = tags => ';FFMETADATA1\n' + Object.entries(tags).map(([k, v]) => k + '=' + String(v).replace(/\r/g, '').replace(/\u0000/g, '').replace(/([=;#\\\n])/g, '\\$1')).join('\n') + '\n';
// The best picture for the Drive: 4K for a song or a short video, 2K up to a quarter of an hour, full HD for longer ones.
// (Measured 31.12: when YouTube rests this server's own address the other way gives about 1-2 Mbit/s; a long video in 2K took hours.)
export const driveHeight = sec => { const m = Number(sec) / 60; return m > 0 && m <= 6 ? 2160 : m > 0 && m <= 15 ? 1440 : 1080; };

// What is really inside the finished file (sent to Drive): length, picture, sound, and how much text each detail holds.
export async function inspectFile(file, ffmpegPath) {
  const { spawn } = await import('node:child_process');
  const run = args => new Promise(res => { const p = spawn(ffmpegPath, ['-hide_banner', ...args], { stdio: ['ignore', 'pipe', 'pipe'] }); let o = '', e = ''; p.stdout.on('data', d => { o += d; }); p.stderr.on('data', d => { e += d; }); p.on('error', () => res({ o, e })); p.on('close', () => res({ o, e })); });
  const { e } = await run(['-i', file]), { o } = await run(['-v', 'error', '-i', file, '-f', 'ffmetadata', '-']);
  const tags = {}; for (const m of (o.split(/\n\[(?:STREAM|CHAPTER)\]/)[0]).matchAll(/^([^=;\n\\]+)=((?:\\[\s\S]|[^\\\n])*)/gm)) { const v = m[2].replace(/\\([=;#\\\n])/g, '$1'); tags[m[1]] = v.length > 160 ? { length: v.length, start: v.slice(0, 160), end: v.slice(-60) } : v; }
  const v = /Video: (\w+)(?!.*attached).*?(\d{3,5}x\d{3,5})/.exec(e), a = /Audio: (\w+).*?(\d+ Hz).*?(?:(\d+ kb\/s)|$)/m.exec(e);
  return { bytes: (await fs.stat(file)).size, duration: (/Duration: ([\d:.]+)/.exec(e) || [])[1] || null, video: v ? v[1] + ' ' + v[2] : null, audio: a ? [a[1], a[2], a[3]].filter(Boolean).join(' ') : null, picture: /attached pic/.test(e), tags };
}
