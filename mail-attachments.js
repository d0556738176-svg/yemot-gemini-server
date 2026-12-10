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

function run(bin, args, timeoutMs = 300000) {
  return new Promise((ok, bad) => {
    const c = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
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
async function pdfToText(bytes) {
  const dir = await mkdtemp(path.join(tmpdir(), 'mailpdf-'));
  try {
    await writeFile(path.join(dir, 'a.pdf'), bytes);
    await run('pdftotext', ['-layout', '-enc', 'UTF-8', path.join(dir, 'a.pdf'), path.join(dir, 'a.txt')], 60000);
    return (await readFile(path.join(dir, 'a.txt'), 'utf8')).trim();
  } catch { return ''; } finally { await rm(dir, { recursive: true, force: true }); }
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
    try { const text = await g('application/pdf', READ_DOC); return { text, links: [...raw, ...urlsIn(text)] }; }
    catch { const t = await pdfToText(bytes); if (t) return { text: t, links: [...raw, ...urlsIn(t)] }; throw new Error('pdf not read'); }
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
