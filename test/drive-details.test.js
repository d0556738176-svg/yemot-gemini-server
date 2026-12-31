import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import * as D from '../download-details.js';
import { songTags, makeDownloadCopy } from '../youtube-cover-art.js';
import { readId3v23 } from '../id3-tags.js';
import { argsFor } from '../youtube-direct.js';
import ffmpegPath from 'ffmpeg-static';
const FF = [ffmpegPath, '/usr/bin/ffmpeg'].find(p => p && spawnSync(p, ['-version']).status === 0);

test('31.12: clean Hebrew names like the owner\'s sample', async () => {
  const none = async () => '';
  assert.equal(await D.cleanTitle('יוסף אזולאי - לא יכול לקום | Yosef Azulay - Lo Yachol Lakum (Official Video)', { chat: none }), 'יוסף אזולאי - לא יכול לקום');
  assert.equal(await D.cleanTitle('למה אתה שמח 😂🔥 #אדיר #shorts', { chat: none }), 'למה אתה שמח');
  assert.equal(await D.cleanTitle('לא יכול לקום - יוסף אזולאי', { singer: 'יוסף אזולאי', chat: none }), 'יוסף אזולאי - לא יכול לקום');
  assert.equal(await D.cleanTitle('How magnets work', { chat: async () => '"איך מגנטים עובדים"' }), 'איך מגנטים עובדים');
  assert.equal(await D.cleanTitle('How magnets work', { chat: async () => { throw new Error('x'); } }), 'How magnets work');
  assert.equal(D.driveFileName('שש עם עודד: "מהדורה" 1/2?', 'mp4'), 'שש עם עודד - ״מהדורה״ 1-2.mp4');
  assert.ok([...D.driveFileName('מילה '.repeat(60))].length <= 120);
});
test('31.12: all the words, of any length, in Hebrew', async () => {
  const full = async () => ({ lines: [{ start: 0, end: 5, text: 'שלום לכולם', translated: false }], hebrew: true, language: 'he' });
  assert.equal(await D.fullWords('x', { existing: 'מילים בעברית' }), 'מילים בעברית');
  assert.match(await D.fullWords('x', { durationSec: 5000, deps: { full, lyrics: () => { throw new Error('not for long'); } } }), /\[00:00:00\] שלום לכולם/);
  const en = await D.fullWords('x', { existing: 'hello everyone here', durationSec: 60, deps: { full: async () => ({ ...(await full()), hebrew: false, language: 'en' }) } });
  assert.match(en, /^תורגם לעברית מאנגלית/); assert.match(en, /hello everyone here$/);
  assert.equal(await D.fullWords('x', { existing: '[עברית]\nשלום לכם\n\n[English]\nhello' }), 'שלום לכם');
  let n = 0; const once = { id: 'zzzzzzzzzzz', durationSec: 5000, deps: { full: async () => { n++; return full(); } } };
  const [a, b] = await Promise.all([D.fullWords('x', once), D.fullWords('y', once)]); assert.equal(a, b); assert.equal(n, 1);
  assert.equal(await D.fullWords('x', { durationSec: 5000, whole: false, deps: { full } }), null);
  // too slow: the words go in as they were heard
  const slow = await D.fullWords('x', { durationSec: 5000, maxMs: 50, log: {}, deps: { full: (s, t, { onStage }) => { onStage('heard', { hebrew: true, language: 'he', lines: [{ start: 1, end: 2, text: 'כמו שנשמע' }] }); return new Promise(() => {}); } } });
  assert.match(slow, /כמו שנשמע/);
  assert.equal(await D.fullWords('x', { existing: 'only english', deps: { full: async () => { throw new Error('down'); } }, log: {} }), 'only english');
});
test('31.12: a site page fills what the search did not give; another day is not taken', async () => {
  const run = async (uploadDate) => { let saved = null;
    await D.enrichWebItem('wabcdefghij', { fetchImpl: async () => ({ ok: true, text: async () => '' }), W: { webItem: async () => ({ page: 'https://a.co.il/x', url: 'u', uploadDate }), registerWebItem: x => { saved = x; } }, S: { bestVideoFromPage: () => ({ description: 'תיאור', thumbnail: 'https://a/i.jpg', published: '2026-12-30T18:00:00.000Z', durationSec: 90 }) } }); return saved; };
  assert.deepEqual([(await run('20261230')).uploadDate, (await run('20261201')).uploadDate, (await run(null)).description], ['2026-12-30T18:00:00.000Z', '20261201', 'תיאור']);
});
test('31.12: invented lines over music are dropped; an upright video keeps its size with Hebrew lines', { skip: !FF }, async () => {
  const S = await import('../youtube-subtitles.js');
  assert.deepEqual(S.buildCues([{ start: 0, end: 1, word: 'שלום' }, { start: 5, end: 6, word: 'נוצר על ידי DimaTorzok' }]).map(c => c.text), ['שלום']);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'up-')), src = path.join(dir, 'a.mp4');
  execFileSync(FF, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=blue:s=1080x1920:d=1', '-c:v', 'libx264', '-preset', 'ultrafast', src]);
  const out = await S.burnSubtitles(src, '1\n00:00:00,000 --> 00:00:01,000\nשלום לכולם וברוכים הבאים\n', dir, { ffmpegPath: FF, height: 1080, log: {} });
  assert.match((await D.inspectFile(out, FF)).video, /1080x1920/);
  if (process.env.KEEP_UP) await fs.copyFile(out, process.env.KEEP_UP);
  await fs.rm(dir, { recursive: true, force: true });
});
test('31.12: an audio save cut by a restart goes on right after it', async () => {
  const C = await import('../chosen-copies.js'), done = [], old = new Date(Date.now() - 3600e3).toISOString();
  let mem = { items: { 'aaaaaaaaaaa|news|drive': { kind: 'news', dest: 'drive', tries: 0, at: old, nextAt: Date.now() + 1e6 }, 'bbbbbbbbbbb|news': { kind: 'news', dest: 'yemot', tries: 0, at: new Date(Date.now() + 1000).toISOString(), nextAt: Date.now() + 1e6 } } };
  C.useChosenCopies({ store: { read: async () => JSON.parse(JSON.stringify(mem)), write: async (k, d) => { mem = d; } }, saveNow: async (id, kind) => { done.push(id + kind); return { saved: ['x'] }; } });
  await C.runDue();
  assert.deepEqual(done, ['aaaaaaaaaaanews']); assert.deepEqual(Object.keys(mem.items), ['bbbbbbbbbbb|news']);
});
test('31.12: a file goes straight to Google and goes on after a cut line', async () => {
  const { putStraight } = await import('../download-dest.js'), dir = await fs.mkdtemp(path.join(os.tmpdir(), 'st-')), f = path.join(dir, 'x');
  const data = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251)); await fs.writeFile(f, data);
  let have = Buffer.alloc(0), n = 0;
  const fetchImpl = async (u, { headers, body }) => {
    const m = /bytes (\d+)-(\d+)\/1000/.exec(headers['content-range']);
    if (m) { if (++n === 3) { have = Buffer.concat([have, body.subarray(0, 100)]); throw new Error('line cut'); } assert.equal(+m[1], have.length); have = Buffer.concat([have, body]); if (have.length === 1000) return new Response('{"id":"F"}', { status: 200 }); }
    return { status: 308, headers: new Headers(have.length ? { range: 'bytes=0-' + (have.length - 1) } : {}) };
  };
  assert.equal(await putStraight('https://www.googleapis.com/upload/drive/v3/files?upload_id=1', f, 1000, 'audio/mpeg', { fetchImpl, piece: 256, waits: [1, 1] }), 'F');
  assert.ok(have.equals(data));
  await assert.rejects(putStraight('https://evil.example/x', f, 1000, 'a/b', { fetchImpl }), /not a Google/);
  await fs.rm(dir, { recursive: true, force: true });
});
test('31.12: a busy proof-reading service does not hold a long recording back', async () => {
  const { translateCues } = await import('../youtube-subtitles.js');
  const t = Date.now(), r = await translateCues(Array.from({ length: 60 }, (_, i) => ({ start: i, end: i + 1, text: 'שורה ' + i })), { env: {}, log: {}, withinMs: 1, maxWaitMs: 0, fetchImpl: async () => { await new Promise(x => setTimeout(x, 20)); return new Response('{}', { status: 429 }); } });
  assert.equal(r.cues.length, 60); assert.equal(r.cues[59].text, 'שורה 59'); assert.ok(Date.now() - t < 3000);
});
test('31.12: a Drive save that goes on after a restart stays a Drive save', async () => {
  const DEST = await import('../download-dest.js');
  DEST.mark('wresumed001|files', 'drive'); DEST.mark('wresumed001');
  assert.equal(DEST.toDrive('wresumed001'), true); assert.equal(DEST.toDrive('wresumed001|files'), true);
});
test('31.12: the singer and the album are written in Hebrew; the channel\'s full name stays in the details', () => {
  const s = songTags('abcdefghijk', { title: 'x', channel: 'שיר דוד גדסי | Shir David Gadasi' }, {}, {});
  assert.deepEqual([s.artist, s.album], ['שיר דוד גדסי', 'יוטיוב - שיר דוד גדסי']); assert.match(s.comment, /ערוץ: שיר דוד גדסי \| Shir David Gadasi/);
  assert.equal(D.tidyWords('מהודות [מוזיקה][שירה]\nכמו גשם'), 'מהודות\nכמו גשם');
});
test('31.12: best picture for Drive', () => {
  assert.equal(D.driveHeight(200), 2160); assert.equal(D.driveHeight(800), 1440); assert.equal(D.driveHeight(7200), 1080); assert.equal(D.driveHeight(null), 1080);
  const a = argsFor('abcdefghijk', 'o', { mode: 'video', height: 2160 }); assert.equal(a[a.indexOf('-S') + 1], 'res:2160,vcodec:h264');
  assert.ok(!argsFor('abcdefghijk', 'o', { mode: 'audio' }).includes('-S')); assert.match(argsFor('w', 'o', { mode: 'video', height: 1080, target: 'https://a/b' }).join(' '), /height<=1080/);
});
test('31.12: MP3 and MP4 carry exact date, views, keywords, description and the words', { skip: !FF }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dd-')), f = n => path.join(dir, n);
  const words = 'שורה = אחת; #שתיים \\ סוף\n' + 'מילה '.repeat(9000);
  const s = songTags('abcdefghijk', { title: 'יוסף - שיר', channel: 'ערוץ', publishedAt: '2026-12-30T22:30:00Z', viewCount: 12345, categoryId: '10', tags: ['א', 'ב'], description: 'תיאור' }, { lyrics: words }, { durationSec: 3 });
  assert.deepEqual([s.date, s.time, s.year], ['2026-12-31', '00:30', '2026']);
  for (const re of [/צפיות: 12,345/, /סוג: מוזיקה/, /תגיות: א, ב/, /תיאור:\nתיאור/, /המילים:\nשורה/]) assert.match(s.comment, re);
  execFileSync(FF, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=d=3', '-f', 'lavfi', '-i', 'color=red:s=320x180:d=3', '-c:a', 'aac', '-c:v', 'libx264', f('a.mp4')]);
  await makeDownloadCopy(f('a.mp4'), f('o.mp3'), { format: 'mp3', ffmpegPath: FF, songTags: s });
  const r = readId3v23(await fs.readFile(f('o.mp3')));
  assert.equal(r.frames.TDAT[0], '3112'); assert.equal(r.frames.TIME[0], '0030'); assert.ok(r.frames.USLT[0].length > 40000);
  await fs.writeFile(f('m.txt'), D.ffmetadata(D.videoTags(s)));
  execFileSync(FF, ['-loglevel', 'error', '-i', f('a.mp4'), '-f', 'ffmetadata', '-i', f('m.txt'), '-map', '0', '-c', 'copy', '-map_metadata:g', '1:g', f('b.mp4')]);
  const back = execFileSync(FF, ['-loglevel', 'error', '-i', f('b.mp4'), '-f', 'ffmetadata', '-']).toString().replace(/\\([=;#\\\n])/g, '$1');
  assert.ok(back.includes('lyrics=' + words.trim().slice(0, 40000)), 'the words are whole in the mp4'); assert.match(back, /date=2026-12-31/);
  const chk = await D.inspectFile(f('b.mp4'), FF);
  assert.match(chk.video, /320x180/); assert.equal(chk.tags.title, 'יוסף - שיר'); assert.ok(chk.tags.lyrics.length > 40000); assert.equal(chk.tags.genre, 'מוזיקה');
  assert.equal((await D.inspectFile(f('o.mp3'), FF)).audio, 'mp3 44100 Hz 320 kb/s');
  assert.equal(D.tidyWords('>> שלום\n[מוזיקה]\n>> כן'), 'שלום\n\nכן');
  await fs.rm(dir, { recursive: true, force: true });
});
