// Owner, 6.12: every song saved for downloading is an MP3 laid out exactly like
// the owner's sample file ("מקהלת רננו - כדי להודות.mp3"): ID3v2.3 tags at the
// front (UTF-16, read by every player and phone) and an ID3v1 tag at the end in
// Windows-1255, so even old players show the Hebrew. The frames are written
// here directly, so each detail lands in the frame players actually read
// (COMM for the comment, USLT for the words) - ffmpeg 6 writes those as TXXX.

const utf16 = s => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(String(s), 'utf16le')]);
const Z16 = Buffer.from([0, 0]);

function frame(id, body) {
  const h = Buffer.alloc(10);
  h.write(id, 0, 'latin1');
  h.writeUInt32BE(body.length, 4); // ID3v2.3: a plain 32-bit size (not syncsafe)
  return Buffer.concat([h, body]);
}
const textFrame = (id, v) => frame(id, Buffer.concat([Buffer.from([1]), utf16(v)]));
// COMM / USLT: encoding, language, a short description, then the text.
const langFrame = (id, text, desc = '') => frame(id, Buffer.concat([Buffer.from([1]), Buffer.from('heb', 'latin1'), utf16(desc), Z16, utf16(text)]));
const userUrlFrame = (desc, url) => frame('WXXX', Buffer.concat([Buffer.from([1]), utf16(desc), Z16, Buffer.from(String(url), 'latin1'), Buffer.from([0])]));
const userTextFrame = (desc, v) => frame('TXXX', Buffer.concat([Buffer.from([1]), utf16(desc), Z16, utf16(v)]));
const pictureFrame = jpeg => frame('APIC', Buffer.concat([Buffer.from([0]), Buffer.from('image/jpeg\0', 'latin1'), Buffer.from([3]), Buffer.from('Cover (front)\0', 'latin1'), jpeg]));

const syncsafe = n => Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);

// tags: { title, artist, albumArtist, album, composer, lyricist, year, genre,
//         comment, lyrics, url, publisher, lengthMs, extra: {name: value} }, jpeg
export function id3v23(tags = {}, jpeg = null) {
  const t = tags, frames = [];
  const add = (id, v) => { if (v != null && String(v).trim()) frames.push(textFrame(id, String(v).trim())); };
  add('TIT2', t.title); add('TPE1', t.artist); add('TPE2', t.albumArtist); add('TALB', t.album);
  add('TCOM', t.composer); add('TEXT', t.lyricist); add('TYER', t.year); add('TCON', t.genre);
  if (/^\d{4}-\d\d-\d\d/.test(String(t.date || ''))) add('TDAT', t.date.slice(8, 10) + t.date.slice(5, 7)); // day and month (v2.3)
  if (/^\d\d:\d\d$/.test(String(t.time || ''))) add('TIME', t.time.replace(':', ''));
  add('TPUB', t.publisher); add('TLEN', t.lengthMs ? String(Math.round(t.lengthMs)) : null);
  if (t.comment && String(t.comment).trim()) frames.push(langFrame('COMM', String(t.comment).trim()));
  if (t.lyrics && String(t.lyrics).trim()) frames.push(langFrame('USLT', String(t.lyrics).trim()));
  if (t.url) frames.push(userUrlFrame('', t.url));
  for (const [k, v] of Object.entries(t.extra || {})) if (v != null && String(v).trim()) frames.push(userTextFrame(k, String(v).trim()));
  if (jpeg?.length) frames.push(pictureFrame(jpeg));
  const body = Buffer.concat(frames);
  return Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([3, 0, 0]), syncsafe(body.length), body]);
}

// Windows-1255: Hebrew letters 0xE0-0xFA, printable ASCII as is; vowel points
// and anything else are left out (an ID3v1 field is only 30 bytes anyway).
export function cp1255(s, max) {
  const out = [];
  for (const ch of String(s || '')) {
    const c = ch.codePointAt(0);
    if (c >= 0x20 && c < 0x7f) out.push(c);
    else if (c >= 0x5d0 && c <= 0x5ea) out.push(0xe0 + (c - 0x5d0));
    else if (c === 0x5be) out.push(0x2d); // maqaf
    else if (/\s/.test(ch)) out.push(0x20);
    if (out.length >= max) break;
  }
  const b = Buffer.alloc(max); Buffer.from(out).copy(b); return b;
}
export function id3v1({ title, artist, album, year, comment } = {}) {
  return Buffer.concat([Buffer.from('TAG', 'latin1'), cp1255(title, 30), cp1255(artist, 30), cp1255(album, 30),
    cp1255(year, 4), cp1255(comment, 30), Buffer.from([255])]); // genre: none
}

// A plain MP3 (no tags) -> the same audio with both tags.
export function tagMp3(mp3, tags, jpeg) {
  let start = 0;
  if (mp3.slice(0, 3).toString('latin1') === 'ID3') { // drop a tag the encoder left
    const s = mp3.slice(6, 10); start = 10 + ((s[0] << 21) | (s[1] << 14) | (s[2] << 7) | s[3]);
  }
  let end = mp3.length;
  if (end >= 128 && mp3.slice(end - 128, end - 125).toString('latin1') === 'TAG') end -= 128;
  return Buffer.concat([id3v23(tags, jpeg), mp3.slice(start, end), id3v1(tags)]);
}

// The same for a file of any length, without holding it in memory.
export async function tagMp3File(raw, out, tags, jpeg) {
  const { open } = await import('node:fs/promises'), { createReadStream, createWriteStream } = await import('node:fs'), { pipeline } = await import('node:stream/promises');
  const fh = await open(raw, 'r'); let start = 0, end;
  try {
    end = (await fh.stat()).size;
    const h = Buffer.alloc(10); await fh.read(h, 0, 10, 0);
    if (h.toString('latin1', 0, 3) === 'ID3') start = 10 + ((h[6] << 21) | (h[7] << 14) | (h[8] << 7) | h[9]);
    if (end >= 128) { const t = Buffer.alloc(3); await fh.read(t, 0, 3, end - 128); if (t.toString('latin1') === 'TAG') end -= 128; }
  } finally { await fh.close(); }
  await pipeline(async function* () { yield id3v23(tags, jpeg); for await (const b of createReadStream(raw, { start, end: end - 1 })) yield b; yield id3v1(tags); }, createWriteStream(out));
}

// Reads back the frames of an ID3v2.3 tag (for the check after saving).
export function readId3v23(buf) {
  if (buf.slice(0, 3).toString('latin1') !== 'ID3') return null;
  const s = buf.slice(6, 10), size = (s[0] << 21) | (s[1] << 14) | (s[2] << 7) | s[3];
  const out = { version: buf[3], frames: {} };
  let p = 10;
  const dec = (b) => {
    const enc = b[0]; const r = b.slice(1);
    if (enc === 1) return r.slice(2).toString('utf16le').replace(/\0+$/, '');
    return r.toString('latin1').replace(/\0+$/, '');
  };
  while (p + 10 <= 10 + size) {
    const id = buf.slice(p, p + 4).toString('latin1'); const n = buf.readUInt32BE(p + 4);
    if (!/^[A-Z0-9]{4}$/.test(id) || n <= 0) break;
    const body = buf.slice(p + 10, p + 10 + n);
    let v;
    if (id === 'APIC') v = { bytes: n };
    else if (id === 'COMM' || id === 'USLT') { const r = body.slice(4); const i = r.indexOf(Buffer.from([0, 0]), 2); const j = i % 2 ? r.indexOf(Buffer.from([0, 0]), i + 1) : i; v = r.slice(j + 2 + 2).toString('utf16le'); }
    else if (id[0] === 'T' && id !== 'TXXX') v = dec(body);
    else v = n;
    (out.frames[id] ||= []).push(v);
    p += 10 + n;
  }
  const v1 = buf.length >= 128 && buf.slice(buf.length - 128, buf.length - 125).toString('latin1') === 'TAG';
  out.id3v1 = v1;
  return out;
}
