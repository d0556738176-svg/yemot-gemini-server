// 30.12 (owner): key 9 then 2 in a playing file - the WHOLE video in writing, word for word, in Hebrew, as one
// document in his private Drive. Any other language is translated in full; the document says from which language,
// where each passage is in the video, and which passages of a mostly-Hebrew video were translated.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { transcribeMedia, transcribeTimed, buildCues, translateCues, DEEPGRAM_SETUPS } from './youtube-subtitles.js';

const FULL = 'אתה מתרגם תמליל מלא של סרטון לעברית. תקבל מערך JSON של שורות, לפי סדר הדיבור. תרגם כל שורה לעברית במלואה, מילה במילה ככל שהשפה מאפשרת: אסור לקצר, לסכם, לדלג או להוסיף. מה שכבר בעברית השאר כמו שהוא. כתוב בשפה נקייה, ושמות אנשים ומקומות באותיות עבריות. החזר רק מערך JSON של מחרוזות באותו אורך ובאותו סדר בדיוק, בלי הסברים.';
const PROOF = 'אתה מגיה תמליל בעברית שנוצר מזיהוי דיבור. תקבל מערך JSON של שורות. תקן רק שגיאות זיהוי, כתיב ופיסוק לפי ההקשר. אסור לקצר, להשמיט, להוסיף או לנסח מחדש: כל מילה שנאמרה נשארת. החזר רק מערך JSON של מחרוזות באותו אורך ובאותו סדר בדיוק.';
const LANGS = { he: 'עברית', iw: 'עברית', en: 'אנגלית', ar: 'ערבית', ru: 'רוסית', fr: 'צרפתית', es: 'ספרדית', de: 'גרמנית', it: 'איטלקית', yi: 'יידיש', uk: 'אוקראינית', pt: 'פורטוגזית', tr: 'טורקית', fa: 'פרסית', pl: 'פולנית', ro: 'רומנית', nl: 'הולנדית', hi: 'הינדי', ja: 'יפנית', zh: 'סינית', ko: 'קוריאנית' };
export const langName = c => LANGS[String(c || '').toLowerCase().slice(0, 2)] || '';
const words = t => String(t || '').split(/\s+/).filter(Boolean).length;
const heb = t => (String(t).match(/[א-ת]/g) || []).length, foreign = t => (String(t).match(/[A-Za-z\u00C0-\u024F\u0400-\u04FF\u0600-\u06FF\u3040-\u30FF\u4E00-\u9FFF]/g) || []).length;
export const needsHebrew = t => foreign(t) >= 6 && foreign(t) > heb(t);
export function clock(sec) { const s = Math.max(0, Math.floor(sec)), p = n => String(n).padStart(2, '0'); return p(Math.floor(s / 3600)) + ':' + p(Math.floor(s / 60) % 60) + ':' + p(s % 60); }

// Stretches with no word written: checked once more, so nothing that was said is missing.
export function gapsOf(list, seconds, min = 20) {
  const out = []; let at = 0;
  for (const w of list) { if (w.start - at >= min) out.push({ from: at, to: w.start }); at = Math.max(at, w.end); }
  if (seconds && seconds - at >= min) out.push({ from: at, to: seconds });
  return out;
}
// Lines -> paragraphs of about half a minute, each with its place in the video.
export function paragraphs(lines, maxSec = 40) {
  const out = []; let cur = null;
  for (const l of lines) {
    if (cur && (l.translated !== cur.translated || l.start - cur.end > 4 || (l.end - cur.start > maxSec && /[.?!…]$/.test(cur.text)) || l.end - cur.start > maxSec * 2)) { out.push(cur); cur = null; }
    if (!cur) cur = { ...l }; else { cur.text += ' ' + l.text; cur.end = l.end; }
  }
  if (cur) out.push(cur);
  return out;
}
const cut = (ffmpegPath, src, from, sec, out) => new Promise((res, rej) => { const p = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(from), '-t', String(sec), '-i', src, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '48k', out], { stdio: 'ignore' }); p.on('error', rej); p.on('close', c => c ? rej(new Error('ffmpeg ' + c)) : res()); });
const secondsOf = (ffmpegPath, f) => new Promise(res => { const c = spawn(ffmpegPath, ['-hide_banner', '-i', f]); let e = ''; c.stderr.on('data', d => { e += d; }); c.on('error', () => res(0)); c.on('close', () => { const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(e); res(m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0); }); });

export async function fullHebrewText(src, temp, { ffmpegPath, log = console, deps = {}, proofWithinMs = 0, onStage = () => {} } = {}) {
  const { transcribe = transcribeMedia, timed = transcribeTimed, translate = translateCues, clip = cut, length = secondsOf } = deps;
  const seconds = await length(ffmpegPath, src);
  const tr = await transcribe(src, temp, { ffmpegPath, log });
  if (!tr) throw new Error('the speech services did not answer');
  let list = [...(tr.words || [])];
  if (list.length < 5) throw Object.assign(new Error('no speech in the file'), { final: true });
  onStage('heard', { words: list.length, language: tr.language, hebrew: !!tr.hebrew, lines: buildCues(list) });
  let filled = 0;
  for (const g of gapsOf(list, seconds).slice(0, 40)) {
    const f = path.join(temp, 'gap.mp3');
    try {
      await clip(ffmpegPath, src, g.from, Math.min(1200, g.to - g.from), f);
      const r = await timed(f, { log, mime: 'audio/mpeg', setups: [{ model: 'nova-3', language: 'multi' }, ...(tr.hebrew ? [{ model: 'nova-3', language: 'he' }] : DEEPGRAM_SETUPS.slice(0, 1))], all: true });
      const best = (r?.tried || []).filter(x => x.words.length >= 4 && x.conf >= 0.6).sort((a, b) => b.words.length * b.conf - a.words.length * a.conf)[0];
      if (best) { list.push(...best.words.map(w => ({ ...w, start: w.start + g.from, end: w.end + g.from }))); filled += best.words.length; }
    } catch (e) { log.warn?.('[FULLTEXT] a silent stretch was not checked', { from: Math.round(g.from), message: String(e?.message || e).slice(0, 100) }); }
  }
  list.sort((a, b) => a.start - b.start);
  const cues = buildCues(list), isForeign = cues.map(c => !tr.hebrew || needsHebrew(c.text));
  onStage('gaps', { words: list.length, lines: cues });
  const pick = b => cues.map((c, i) => ({ ...c, i })).filter(c => isForeign[c.i] === b);
  const out = new Array(cues.length);
  const own = pick(false), other = pick(true);
  if (own.length) { const r = await translate(own, { log, system: PROOF, ...(proofWithinMs ? { withinMs: proofWithinMs, maxWaitMs: 60000 } : {}) }); r.cues.forEach((c, k) => { const o = own[k], a = words(o.text), b = words(c.text); out[o.i] = { ...o, text: b >= a * 0.75 && b <= a * 1.35 + 1 ? c.text : o.text, translated: false }; }); }
  if (own.length) onStage('proofread', { of: own.length });
  if (other.length) {
    const r = await translate(other, { log, system: FULL }); r.cues.forEach((c, k) => { out[other[k].i] = { ...other[k], text: c.text, original: other[k].text, translated: true }; });
    // A line that came back in the other language is asked for again, in small groups.
    const left = out.filter(c => c.translated && needsHebrew(c.text));
    if (left.length) { const again = await translate(left.map(c => ({ ...c, text: c.original })), { log, system: FULL, batch: 5 }); again.cues.forEach((c, k) => { if (!needsHebrew(c.text)) out[left[k].i].text = c.text; }); }
  }
  const missing = out.filter(c => c.translated && needsHebrew(c.text)).length;
  if (missing > Math.max(2, out.length * 0.02)) throw new Error('translation not complete: ' + missing + ' of ' + out.length + ' lines');
  const last = out.at(-1).end;
  log.info?.('[FULLTEXT] ready', { language: tr.language, seconds: Math.round(seconds), until: Math.round(last), words: list.length, filled, lines: out.length, missing });
  return { lines: out.map(({ start, end, text, translated }) => ({ start, end, text, translated })), hebrew: !!tr.hebrew, language: tr.language, seconds, last, words: list.length, filled, missing, silent: gapsOf(list, seconds, 60) };
}

// ---- the document (.docx, right to left) ----
const x = t => String(t ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const run = (t, { b = false, size = 24, color = '' } = {}) => '<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>' + (b ? '<w:b/><w:bCs/>' : '') + (color ? '<w:color w:val="' + color + '"/>' : '') + '<w:sz w:val="' + size + '"/><w:szCs w:val="' + size + '"/><w:rtl/><w:lang w:bidi="he-IL"/></w:rPr><w:t xml:space="preserve">' + x(t) + '</w:t></w:r>';
const par = (runs, after = 160) => '<w:p><w:pPr><w:bidi/><w:spacing w:after="' + after + '" w:line="300" w:lineRule="auto"/></w:pPr>' + runs + '</w:p>';
export function docxOf(t, { title = '', source = '', channel = '' } = {}) {
  const from = langName(t.language) || 'שפה אחרת', some = t.hebrew && t.lines.some(l => l.translated);
  const facts = [['מקור', source], ['ערוץ או אתר', channel], ['אורך הסרטון', t.seconds ? clock(t.seconds) : ''],
    ['שפת הסרטון', t.hebrew ? 'עברית' : from],
    ['תרגום', !t.hebrew ? 'כל הטקסט תורגם מ' + from + ' לעברית' : some ? 'הסרטון בעברית. קטעים שנאמרו בשפה אחרת תורגמו, ולידם כתוב "תורגם לעברית"' : 'הסרטון בעברית, ולא היה צורך בתרגום'],
    ['היקף', 'מתחילת הסרטון ועד ' + clock(t.last) + ', ' + t.words + ' מילים שנאמרו. הטקסט נכתב מזיהוי דיבור' + (t.hebrew ? '' : ' ותרגום') + ' ממוחשב, ולכן ייתכנו טעויות בודדות'],
    ['ללא דיבור', t.silent?.length ? t.silent.slice(0, 12).map(g => clock(g.from) + ' עד ' + clock(g.to)).join(', ') + ' (לא זוהה דיבור, למשל מוזיקה)' : '']].filter(f => f[1]);
  const body = [par(run(title, { b: true, size: 34 })), ...facts.map(([k, v]) => par(run(k + ': ', { b: true, size: 22 }) + run(v, { size: 22 }), 40)), par(run('התמלול המלא', { b: true, size: 28 }), 160),
    ...paragraphs(t.lines).map(p => par(run('[' + clock(p.start) + '] ', { b: true, size: 20, color: '4A5568' }) + (some && p.translated ? run('(תורגם לעברית) ', { size: 20, color: '4A5568' }) : '') + run(p.text)))].join('');
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  return zip([
    ['[Content_Types].xml', H + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
    ['_rels/.rels', H + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ['word/document.xml', H + '<w:document ' + W + '><w:body>' + body + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/><w:bidi/></w:sectPr></w:body></w:document>'],
  ]);
}
const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc(buf) { let c = 0xFFFFFFFF; for (const b of buf) c = TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zip(files) {
  const parts = [], dir = []; let at = 0;
  for (const [name, text] of files) {
    const n = Buffer.from(name), d = Buffer.from(text, 'utf8'), h = Buffer.alloc(30), c = Buffer.alloc(46), sum = crc(d);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(0x21, 12); h.writeUInt32LE(sum, 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x800, 8); c.writeUInt16LE(0x21, 14); c.writeUInt32LE(sum, 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, d); dir.push(c, n); at += 30 + n.length + d.length;
  }
  const size = dir.reduce((a, b) => a + b.length, 0), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(size, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...dir, e]);
}
