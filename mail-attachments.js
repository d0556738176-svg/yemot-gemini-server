// Owner, 9.12: every kind of mail attachment made into something he can hear
// on the phone: sound and video are played (the sound of the video), text,
// PDF, Word / Excel / PowerPoint are read, pictures are described (and any
// text in them read). Unknown kinds are tried with Gemini, which reads many.
import { inflateRawSync } from 'node:zlib';
import { spawn } from 'node:child_process';
import { writeFile, readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ext = name => (/\.([a-z0-9]{1,5})$/i.exec(String(name || ''))?.[1] || '').toLowerCase();
const AUDIO = /^(mp3|wav|m4a|aac|ogg|oga|opus|amr|wma|flac|aif|aiff|3ga)$/;
const VIDEO = /^(mp4|mov|3gp|webm|avi|mkv|wmv|m4v|mpg|mpeg|flv)$/;
const IMAGE = /^(jpg|jpeg|png|gif|webp|bmp|heic|heif|tif|tiff)$/;
const TEXT = /^(txt|csv|tsv|json|xml|md|log|ini|vcf|ics|srt|vtt)$/;
const OFFICE = /^(docx|xlsx|pptx|odt|ods|odp)$/;

export function kindOf(name, mime) {
  const e = ext(name), m = String(mime || '').toLowerCase();
  if (m.startsWith('audio/') || AUDIO.test(e)) return 'audio';
  if (m.startsWith('video/') || VIDEO.test(e)) return 'video';
  if (m.startsWith('image/') || IMAGE.test(e)) return 'image';
  if (m === 'application/pdf' || e === 'pdf') return 'pdf';
  if (OFFICE.test(e) || /officedocument|opendocument/.test(m)) return 'office';
  if (m === 'text/html' || /^html?$/.test(e)) return 'html';
  if (m.startsWith('text/') || TEXT.test(e)) return 'text';
  if (e === 'eml' || m === 'message/rfc822') return 'text';
  return 'other';
}
export const KIND_WORD = { audio: 'קובץ שמע', video: 'סרטון', image: 'תמונה', pdf: 'מסמך פי די אף', office: 'מסמך', html: 'דף', text: 'קובץ טקסט', other: 'קובץ' };

// ---- a small zip reader (Word / Excel / PowerPoint / OpenDocument are zip files) ----
export function unzip(buf) {
  const files = {};
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return files;
  let p = buf.readUInt32LE(eocd + 16);
  const n = buf.readUInt16LE(eocd + 10);
  for (let k = 0; k < n && buf.readUInt32LE(p) === 0x02014b50; k++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
    const lh = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const data = buf.subarray(lh, lh + csize);
    try { files[name] = method === 8 ? inflateRawSync(data) : method === 0 ? Buffer.from(data) : null; } catch { files[name] = null; }
    p += 46 + nlen + xlen + clen;
  }
  return files;
}
const xmlText = x => String(x || '').replace(/<\/(w:p|a:p|text:p|text:h|row)>/g, '\n').replace(/<(w:tab|w:br)[^>]*\/>/g, ' ').replace(/<[^>]+>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
export function officeText(buf) {
  const f = unzip(buf);
  const s = n => f[n] ? f[n].toString('utf8') : '';
  if (f['word/document.xml']) return xmlText(s('word/document.xml'));
  if (f['content.xml']) return xmlText(s('content.xml'));
  const slides = Object.keys(f).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(/(\d+)\.xml/.exec(a)[1]) - Number(/(\d+)\.xml/.exec(b)[1]));
  if (slides.length) return slides.map((n, i) => 'שקופית ' + (i + 1) + ': ' + xmlText(s(n))).join('\n');
  if (f['xl/sharedStrings.xml'] || f['xl/worksheets/sheet1.xml']) {
    const shared = [...s('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => xmlText(m[1]));
    const sheets = Object.keys(f).filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort();
    return sheets.map((n, i) => 'גיליון ' + (i + 1) + ':\n' + [...s(n).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map(r =>
      [...r[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)].map(c => { const v = /<v>([\s\S]*?)<\/v>/.exec(c[2])?.[1] ?? xmlText(c[2]); return /t="s"/.test(c[1]) ? shared[Number(v)] || '' : v; }).filter(Boolean).join(', ')
    ).filter(Boolean).join('\n')).join('\n');
  }
  return '';
}

function run(bin, args, timeoutMs = 300000, env = null) {
  return new Promise((ok, bad) => {
    const c = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], ...(env ? { env: { ...process.env, ...env } } : {}) });
    let out = '', err = '';
    const t = setTimeout(() => c.kill('SIGKILL'), timeoutMs);
    c.stdout.on('data', d => { if (out.length < 4e6) out += d; });
    c.stderr.on('data', d => { if (err.length < 4000) err += d; });
    c.on('error', e => { clearTimeout(t); bad(e); });
    c.on('close', code => { clearTimeout(t); code === 0 ? ok(out) : bad(new Error(path.basename(bin) + ' ' + code + ' ' + (/Duration:[^,]+/.exec(err)?.[0] || '') + ' ' + err.slice(-200))); });
  });
}
// Sound (or the sound of a video) as a phone WAV file, ready to upload.
export async function toPhoneWav(bytes, name, ffmpegPath) {
  const dir = await mkdtemp(path.join(tmpdir(), 'mail-'));
  const src = path.join(dir, 'in.' + (ext(name) || 'bin')), out = path.join(dir, 'out.wav');
  await writeFile(src, bytes);
  try {
    await run(ffmpegPath, ['-v', 'error', '-y', '-i', src, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-af', 'loudnorm=I=-16:TP=-2', out]);
    return { file: out, cleanup: () => rm(dir, { recursive: true, force: true }) };
  } catch (e) { await rm(dir, { recursive: true, force: true }); throw e; }
}
// 15.12 (owner: "a PDF should open as fast as possible, and a document must
// be read from the start to the end, page after page"): the PDF's own text
// first (pdftotext, under a second, every page, nothing cut), each page marked
// so the reader can move page by page. Gemini only for a scanned PDF (pictures
// of pages), in parts of 4 pages read side by side, so a long PDF is not cut
// at Gemini's answer limit (it was: one answer of at most 8192 tokens).
const HE_WORDS = ['של', 'את', 'על', 'זה', 'לא', 'עם', 'הוא', 'כי', 'גם', 'אם', 'היא', 'אני', 'כל', 'או', 'יש', 'אין', 'מה', 'רק'];
const reversedWord = w => [...w].reverse().join('');
// pdftotext gives some Hebrew PDFs in visual order (each line backwards).
export function fixVisualHebrew(text) {
  const words = String(text || '').split(/\s+/);
  let fwd = 0, back = 0;
  for (const w of words) { if (HE_WORDS.includes(w)) fwd++; else if (HE_WORDS.includes(reversedWord(w))) back++; }
  if (back <= fwd * 1.5 || back < 3) return text;
  // Reverse each line, then put Latin letters / numbers back in their order.
  return String(text).split('\n').map(l => reversedWord(l).replace(/[A-Za-z0-9][A-Za-z0-9.,:/%+\-]*[A-Za-z0-9]|[A-Za-z0-9]/g, m => reversedWord(m))
    .replace(/[()[\]{}<>]/g, c => ({ '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<' }[c]))).join('\n');
}
// 16.12 (owner, the newspaper "שחרית"): a newspaper page read aloud well:
// the vowel marks of pointed text come out of pdftotext split from their
// letters (a space before a mark, letters of one word scattered), so the marks
// are dropped and the word put back together; the lines of a column are
// joined into whole sentences (the reader paused in the middle of each one);
// short lines (headlines, captions, the weather) stay lines of their own.
export function cleanPdfPage(text) {
  let t = String(text || '');
  if (/[\u0591-\u05c7]/.test(t)) {
    t = t.replace(/[ \t]*\n[ \t]*(?=[\u0591-\u05c7])/g, '').replace(/[ \t]+(?=[\u0591-\u05c7])/g, '').replace(/[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]/g, '');
  }
  // Direction marks removed leave "עשן ,בהם" / "בגיל 39גילה": spaces put back where they are read.
  t = t.replace(/ ([,.:;!?])(?=[\u05d0-\u05ea"(])/g, '$1 ').replace(/(\d)(?=[\u05d0-\u05ea])/g, '$1 ').replace(/([\u05d0-\u05ea])(?=\d)/g, (m, a, o, str) => /[בלמהוש]/.test(a) && /[\s(]$|^$/.test(str.slice(Math.max(0, o - 1), o)) ? m : a + ' ');
  const lines = t.split('\n').map(l => l.trim()).filter(Boolean);
  const out = [];
  for (const l of lines) {
    const prev = out[out.length - 1];
    if (prev != null && prev.length >= 28 && l.length >= 4 && !/[.:!?;"״'׳)\]>•|]$/.test(prev)) {
      out[out.length - 1] = /-$/.test(prev) && !/ -$/.test(prev) ? prev.slice(0, -1) + l : prev + ' ' + l;
    } else out.push(l);
  }
  return out.join('\n');
}
async function pdfPages(bytes) {
  const dir = await mkdtemp(path.join(tmpdir(), 'mailpdf-'));
  try {
    await writeFile(path.join(dir, 'a.pdf'), bytes);
    let info = ''; try { info = await run('pdfinfo', [path.join(dir, 'a.pdf')], 20000); } catch {}
    const count = Number(/Pages:\s+(\d+)/.exec(info)?.[1]) || 0;
    await run('pdftotext', ['-enc', 'UTF-8', '-q', path.join(dir, 'a.pdf'), path.join(dir, 'a.txt')], 90000);
    const raw = (await readFile(path.join(dir, 'a.txt'), 'utf8')).split('\f');
    const bad = raw.map(badPdfText);
    const pages = raw.map(p => cleanPdfPage(fixVisualHebrew(p.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim())));
    while (pages.length && !pages[pages.length - 1]) pages.pop();
    return { pages, bad: bad.slice(0, pages.length), count: count || pages.length };
  } catch { return { pages: [], count: 0 }; } finally { await rm(dir, { recursive: true, force: true }); }
}
// 16.12: a page whose own text is not readable aloud: letters in an odd
// font come out as Latin gibberish, or pointed text comes out with its
// vowel marks split from their letters ("שחרית", page of the daily Mussar).
export function badPdfText(p) {
  const he = (p.match(/[א-ת]/g) || []).length, la = (p.match(/[A-Za-z]/g) || []).length;
  const nq = (p.match(/[֑-ׇ]/g) || []).length, sp = (p.match(/\s[֑-ׇ]/g) || []).length;
  return (la > 400 && la > he * 0.6) || (nq > 60 && sp > nq * 0.2);
}
// One page read from its picture, on the server (no key needed, ~3 s).
export const pdfTiming = {};
async function ocrPage(bytes, n) {
  const t0 = Date.now();
  const dir = await mkdtemp(path.join(tmpdir(), 'mailocr-'));
  try {
    await writeFile(path.join(dir, 'a.pdf'), bytes);
    await run('pdftoppm', ['-f', String(n), '-l', String(n), '-r', '170', '-gray', '-png', '-singlefile', path.join(dir, 'a.pdf'), path.join(dir, 'p')], 60000);
    pdfTiming.picture = Date.now() - t0;
    await run('tesseract', [path.join(dir, 'p.png'), path.join(dir, 'o'), '-l', 'heb', '--psm', '3', '--oem', '1'], 90000, { OMP_THREAD_LIMIT: '1' });
    pdfTiming.ocr = Date.now() - t0;
    return cleanPdfPage((await readFile(path.join(dir, 'o.txt'), 'utf8')).replace(/[֑-ׇֽֿׁׂׅׄ]/g, '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim().split('\n').filter(l => (l.match(/[\u05d0-\u05ea]/g) || []).length >= 2 || /\d{2,}/.test(l)).join('\n'));
  } finally { await rm(dir, { recursive: true, force: true }); }
}
// A page that is not readable from its text: Gemini reads the page (best),
// the server's own reading of its picture if Gemini is not there in time.
// 16.12 (owner: as fast as possible): the server's reading is ready in ~3 s;
// Gemini's better reading is taken only if it comes at most 5 s after that.
async function rereadPage(bytes, n, g, extraMs = 5000) {
  const gem = g ? pdfPart(bytes, n, n).then(b => g(b, 'application/pdf', READ_DOC)).then(t => String(t || '').replace(/^\s*עמוד\s*\d+\.?\s*/, '').trim()).catch(() => '') : null;
  const ocr = await ocrPage(bytes, n).catch(() => '');
  if (gem) {
    const t = await Promise.race([gem, new Promise(r => setTimeout(() => r(''), ocr ? extraMs : 30000))]);
    pdfTiming.gemini = t ? t.length : 0;
    if (t && t.length > 80) return t;
  }
  return ocr;
}
// A part of a PDF (pages from..to) as its own small PDF file.
async function pdfPart(bytes, from, to) {
  const dir = await mkdtemp(path.join(tmpdir(), 'mailpdfp-'));
  try {
    await writeFile(path.join(dir, 'a.pdf'), bytes);
    await run('qpdf', [path.join(dir, 'a.pdf'), '--pages', '.', from + '-' + to, '--', path.join(dir, 'p.pdf')], 60000).catch(async () => {
      await run('pdfseparate', ['-f', String(from), '-l', String(to), path.join(dir, 'a.pdf'), path.join(dir, 's%d.pdf')], 60000);
      const parts = []; for (let i = from; i <= to; i++) parts.push(path.join(dir, 's' + i + '.pdf'));
      await run('pdfunite', [...parts, path.join(dir, 'p.pdf')], 60000);
    });
    return await readFile(path.join(dir, 'p.pdf'));
  } finally { await rm(dir, { recursive: true, force: true }); }
}
const pageMark = n => 'עמוד ' + n + '.';
// The text of a PDF, every page marked "עמוד N." on a line of its own.
export async function readPdf(bytes, g) {
  const t0 = Date.now();
  const { pages, bad = [], count } = await pdfPages(bytes);
  pdfTiming.text = Date.now() - t0; pdfTiming.bad = bad.map((b, i) => b ? i + 1 : 0).filter(Boolean);
  const letters = pages.join(' ').replace(/[^\p{L}]/gu, '').length;
  if (letters >= Math.max(40, (count || 1) * 25)) {
    // Pages whose text is not readable are read again from their picture, side by side.
    const redo = pages.map((_, i) => i).filter(i => bad[i]).slice(0, 12);
    const t1 = Date.now();
    await Promise.all(redo.map(async i => { const t = await rereadPage(bytes, i + 1, g).catch(() => ''); if (t) pages[i] = t; }));
    pdfTiming.reread = Date.now() - t1;
    return pages.map((t, i) => pageMark(i + 1) + '\n' + (t || 'העמוד ריק.')).join('\n');
  }
  // A scanned PDF: Gemini reads it, 4 pages a part, 3 parts at a time.
  if (!g) throw new Error('pdf has no text');
  const n = count || 1, step = 4, parts = [];
  for (let a = 1; a <= n; a += step) parts.push([a, Math.min(n, a + step - 1)]);
  const out = new Array(parts.length).fill('');
  let next = 0;
  const work = async () => { while (next < parts.length) { const k = next++; const [a, b] = parts[k];
    const piece = parts.length === 1 ? bytes : await pdfPart(bytes, a, b);
    try { out[k] = await g(piece, 'application/pdf', READ_DOC + ' בתחילת כל עמוד כתוב בשורה נפרדת: עמוד ומספר העמוד, החל מ ' + a + '.'); }
    catch { out[k] = pageMark(a) + '\nלא הצלחתי לקרוא את העמודים ' + a + ' עד ' + b + '.'; } } };
  await Promise.all([work(), work(), work()]);
  return out.join('\n');
}
// Hebrew PDF text from pdftotext comes out in visual (reversed) order on
// some files; the reading is still better through Gemini when it is there.
async function gemini(bytes, mime, prompt, { keys = [], models = [] } = {}) {
  if (bytes.length > 18e6) throw new Error('too big for reading');
  let last;
  for (const model of models) for (const key of keys) {
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + encodeURIComponent(key), {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(120000),
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ inline_data: { mime_type: mime, data: bytes.toString('base64') } }, { text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 8192 } }) });
      const j = await r.json().catch(() => ({}));
      const text = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
      if (r.ok && text) return text;
      last = new Error('gemini ' + r.status);
      if (r.status === 400) break; // this model does not take the file - next model
    } catch (e) { last = e; }
  }
  throw last || new Error('no Gemini key');
}
const READ_DOC = 'קרא את כל הטקסט שבקובץ הזה, מההתחלה ועד הסוף, בסדר הקריאה הנכון, כפי שהוא כתוב (בלי לתרגם ובלי לקצר). טבלה: שורה אחרי שורה. אם יש בו תמונות או איורים, תאר כל אחד בקצרה במקום שבו הוא מופיע. כתוב טקסט רגיל להקראה בטלפון, בלי סימני עיצוב.';
const DESCRIBE_IMAGE = 'תאר בעברית את התמונה הזאת בפירוט, כדי שמי שלא רואה אותה יבין בדיוק מה יש בה. אם יש בה כתב, הקרא את כל הכתוב בה מילה במילה. כתוב טקסט רגיל להקראה בטלפון, בלי סימני עיצוב.';
const DESCRIBE_SHORT = 'תאר בעברית בשניים שלושה משפטים מה יש בתמונה הזאת, והקרא כל כתב שיש בה. טקסט רגיל, בלי סימני עיצוב.';
const READ_MEDIA = 'תאר בעברית מה יש בקובץ הזה ומה נאמר בו. אם יש בו דיבור, כתוב את כל מה שנאמר. כתוב טקסט רגיל להקראה בטלפון.';

// -> { play: { file, cleanup } } for sound and video, { text } for the rest.
export async function readAttachment(bytes, name, mime, { ffmpegPath, geminiKeys, geminiModels, describeImage } = {}) {
  const kind = kindOf(name, mime);
  const g = (m, p) => gemini(bytes, m, p, { keys: geminiKeys, models: geminiModels });
  if (kind === 'audio' || kind === 'video') return { play: await toPhoneWav(bytes, name, ffmpegPath) };
  if (kind === 'image') {
    const m = String(mime || '').startsWith('image/') ? mime : 'image/' + (ext(name) === 'jpg' ? 'jpeg' : ext(name) || 'jpeg');
    try { return { text: await g(m, DESCRIBE_IMAGE) }; }
    catch { if (describeImage) return { text: String((await describeImage(bytes, m, DESCRIBE_IMAGE))?.text || '') }; throw new Error('image not described'); }
  }
  if (kind === 'pdf') {
    const raw = pdfLinks(bytes);
    const text = await readPdf(bytes, (b, m, p) => gemini(b, m, p, { keys: geminiKeys, models: geminiModels }));
    return { text, links: [...raw, ...urlsIn(text)], paged: true };
  }
  if (kind === 'office') {
    const t = officeText(bytes);
    const pics = await officeImages(bytes, (m, b) => gemini(b, m, DESCRIBE_SHORT, { keys: geminiKeys, models: geminiModels }));
    const all = [t, pics].filter(Boolean).join('\n');
    if (all) return { text: all, links: [...officeLinks(bytes), ...urlsIn(t)] };
    throw new Error('document empty');
  }
  if (kind === 'html') { const h = bytes.toString('utf8'); return { text: (await import('./gmail-client.js')).htmlToText(h), links: [...h.matchAll(/href\s*=\s*["'](https?:[^"']+)/gi)].map(m => m[1].replace(/&amp;/g, '&')) }; }
  if (kind === 'text') { let t = bytes.toString('utf8'); if (/�/.test(t.slice(0, 2000))) { try { t = new TextDecoder('windows-1255').decode(bytes); } catch {} } return { text: t }; }
  // Anything else: Gemini reads many kinds (rtf, doc, xls...)
  return { text: await g(mime || 'application/octet-stream', READ_MEDIA + ' ' + READ_DOC) };
}


// ---- 10.12: links and pictures inside documents ----
const urlsIn = t => [...String(t || '').matchAll(/https?:\/\/[^\s<>"'\])]+/g)].map(m => m[0].replace(/[.,;:!?]+$/, ''));
export function pdfLinks(bytes) {
  const raw = bytes.toString('latin1'), out = new Set();
  for (const m of raw.matchAll(/\/URI\s*\(((?:\\\)|[^)])+)\)/g)) { const u = m[1].replace(/\\([()\\])/g, '$1'); if (/^https?:\/\//i.test(u)) out.add(u); }
  return [...out].slice(0, 60);
}
export function officeLinks(buf) {
  const f = unzip(buf), out = new Set();
  for (const [n, b] of Object.entries(f)) if (/\.rels$/.test(n) && b)
    for (const m of b.toString('utf8').matchAll(/<Relationship\b[^>]*>/g)) {
      const t = /Target="([^"]+)"/.exec(m[0])?.[1] || '';
      if (/TargetMode="External"/.test(m[0]) && /^https?:\/\//i.test(t)) out.add(t.replace(/&amp;/g, '&'));
    }
  return [...out].slice(0, 60);
}
// The pictures in a Word / PowerPoint / Excel file, each told in a few words (up to 8, at once).
export async function officeImages(buf, describe) {
  const f = unzip(buf);
  const pics = Object.keys(f).filter(n => /^(word|ppt|xl)\/media\/[^/]+\.(png|jpe?g|gif|webp|bmp)$/i.test(n) && f[n] && f[n].length > 3000).sort().slice(0, 8);
  if (!pics.length) return '';
  const said = await Promise.all(pics.map(n => { const e = ext(n); return describe('image/' + (e === 'jpg' ? 'jpeg' : e), f[n]).catch(() => ''); }));
  const lines = said.map((t, i) => t ? 'תמונה ' + (i + 1) + ': ' + t.replace(/\s+/g, ' ').trim() : '').filter(Boolean);
  return lines.length ? 'התמונות שבמסמך:\n' + lines.join('\n') : '';
}

// ---- 10.12: sound for the phone in parts, so playing starts at once ----
// The source is written once; each part (2 minutes) is made from it on its
// own with a fast seek, at the phone's own rate (8000, mono), so the first
// part is ready in a second or two even for an hour-long lesson, and a pause
// can go on from the exact second.
export const PART = 120;
export async function mediaSource(bytes, name, ffmpegPath) {
  const dir = await mkdtemp(path.join(tmpdir(), 'mailmedia-'));
  const src = path.join(dir, 'src.' + (ext(name) || 'bin'));
  await writeFile(src, bytes);
  let duration = 0;
  try { await run(ffmpegPath, ['-hide_banner', '-i', src], 30000); } catch (e) {
    const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(String(e?.message || ''));
    if (m) duration = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  return { dir, src, duration, cleanup: () => rm(dir, { recursive: true, force: true }) };
}
export async function mediaPart(ffmpegPath, srcInfo, from, len, out) {
  await run(ffmpegPath, ['-v', 'error', '-y', '-ss', String(Math.max(0, from)), '-t', String(len), '-i', srcInfo.src, '-vn', '-ac', '1', '-ar', '8000', '-c:a', 'pcm_s16le', '-af', 'dynaudnorm=f=150:g=15', out], 120000);
  return out;
}
