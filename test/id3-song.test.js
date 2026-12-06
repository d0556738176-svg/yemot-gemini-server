import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { id3v1, readId3v23, cp1255 } from '../id3-tags.js';
import { songTags, makeDownloadCopy, squareCover } from '../youtube-cover-art.js';

const FF = ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(p => { try { execFileSync(p, ['-version']); return true; } catch { return false; } });

test('6.12: song tags laid out like the owner\'s sample (singer - song, singer/channel, יוטיוב - channel, link + details + words in the comment)', () => {
  const facts = { title: 'מקהלת רננו - כדי להודות | Official', channel: 'רננו הרשמי', publishedAt: '2026-11-30T18:05:00Z', durationSeconds: 249, categoryId: 10,
    description: 'ביצוע: מקהלת רננו\nשם השיר: כדי להודות\nלחן: ידידיה שניידר\nמילים: מן המקורות\n\nמילות השיר:\nשורה אחת\nשורה שתיים\nשורה שלוש\nשורה ארבע\n' };
  const t = songTags('abcdefghijk', facts, {}, {});
  assert.equal(t.title, 'מקהלת רננו - כדי להודות');
  assert.equal(t.artist, 'מקהלת רננו/רננו הרשמי');
  assert.equal(t.albumArtist, 'מקהלת רננו');
  assert.equal(t.album, 'יוטיוב - רננו הרשמי');
  assert.equal(t.composer, 'ידידיה שניידר');
  assert.equal(t.year, '2026');
  assert.match(t.comment, /קישור ליוטיוב: https:\/\/www\.youtube\.com\/watch\?v=abcdefghijk/);
  assert.match(t.comment, /ערוץ: רננו הרשמי/); assert.match(t.comment, /אורך: 4:09/); assert.match(t.comment, /פורסם ביוטיוב/);
  assert.match(t.comment, /שורה שתיים/, 'the description, with the words, is in the comment');
  assert.match(t.lyrics, /^שורה אחת\nשורה שתיים/);
  assert.equal(t.lengthMs, 249000);
  // no credits in the description: YouTube's own title, the channel as the singer
  const u = songTags('abcdefghijk', { title: 'שיר כלשהו', channel: 'ערוץ' }, {}, {});
  assert.equal(u.title, 'שיר כלשהו'); assert.equal(u.artist, 'ערוץ'); assert.equal(u.album, 'יוטיוב - ערוץ');
  // a website file: its site and page link
  const w = songTags('wabcdefghij', { title: 'כתבה', channel: 'כיכר השבת', site: 'כיכר השבת', webUrl: 'https://www.kikar.co.il/videos/a/b' }, {}, {});
  assert.match(w.comment, /קישור לדף: https:\/\/www\.kikar\.co\.il/); assert.equal(w.album, 'כיכר השבת');
});

test('6.12: ID3v1 in Windows-1255 (Hebrew readable on old players), 128 bytes', () => {
  const b = id3v1({ title: 'מקהלת רננו - כדי להודות', artist: 'מקהלת רננו', year: '2026' });
  assert.equal(b.length, 128); assert.equal(b.slice(0, 3).toString('latin1'), 'TAG');
  assert.equal(b[3], 0xee); // מ
  assert.deepEqual([...cp1255('אב', 4)], [0xe0, 0xe1, 0, 0]);
});

test('6.12: the saved MP3 is 320k / 44.1 kHz stereo with ID3v2.3 (COMM, USLT, APIC) and ID3v1 - like the sample', { skip: !FF }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mp3t-'));
  const src = path.join(dir, 'src.m4a'), jpg = path.join(dir, 'c.jpg'), out = path.join(dir, 'out.mp3');
  execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=d=3:sample_rate=48000', '-ac', '1', '-c:a', 'aac', src]);
  execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=red:s=1280x720', '-frames:v', '1', jpg]);
  const sq = await squareCover(await fs.readFile(jpg), { ffmpegPath: FF });
  const tags = songTags('abcdefghijk', { title: 'שיר', channel: 'ערוץ', publishedAt: '2026-01-02T00:00:00Z', description: 'מילות השיר:\nא\nב\nג\nד' }, {}, { durationSec: 3 });
  await makeDownloadCopy(src, out, { format: 'mp3', jpeg: sq, ffmpegPath: FF, songTags: tags });
  const buf = await fs.readFile(out);
  const r = readId3v23(buf);
  assert.equal(r.version, 3); assert.ok(r.id3v1);
  assert.equal(r.frames.TIT2[0], 'שיר'); assert.equal(r.frames.TALB[0], 'יוטיוב - ערוץ'); assert.equal(r.frames.TYER[0], '2026');
  assert.match(r.frames.COMM[0], /קישור ליוטיוב/); assert.match(r.frames.USLT[0], /^א\nב/); assert.ok(r.frames.APIC);
  const probe = execFileSync(FF, ['-hide_banner', '-i', out, '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  const info = (() => { try { execFileSync(FF, ['-hide_banner', '-i', out]); } catch (e) { return String(e.stderr); } })();
  assert.match(info, /Audio: mp3.*44100 Hz, stereo.*320 kb\/s/);
  assert.match(info, /Video: mjpeg.*720x720.*attached pic/);
  await fs.rm(dir, { recursive: true, force: true });
});
