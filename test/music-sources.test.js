import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDriveFolder, driveDate, youtubeIdIn, sameSong, driveFileUrl, readDrive } from '../music-sources.js';

const entry = (id, name, date) => `<div class="flip-entry" id="entry-${id}" tabindex="0" role="link"><div class="flip-entry-info"><a href="https://drive.google.com/file/d/${id}/view?usp=drive_web" target="_blank"><div class="flip-entry-list-icon"><img src="x"></div><div class="flip-entry-title">${name}</div></a></div><div class="flip-entry-last-modified"><div>${date}</div></div></div>`;
const NOW = Date.UTC(2026, 10, 29, 17);
const HTML = entry('1m0P5msqkG2JehWMq1x8BRMxj4o8iM5He', 'סוכות אויפן סטייג&#39;', 'Sep 24')
  + entry('1RzAqUF51xLNnm_93slsiqMt9XksnJ3X7', 'אברהם פריד &amp; ארי שטרן - Be Happy.mp3', 'Nov 26')
  + entry('1JEXZgmIak7MDt6E3XG8m5vYjbqivsthx', 'Mendy Worch - Spicy - תורה תבלין.mp4', 'Oct 24')
  + entry('1mWxJOdikYXoY3cjuJD2Eem0mcCM1Fmev', 'Mendy Worch - Spicy - תורה תבלין.mp3', 'Oct 24')
  + entry('1F8dAhUatKUiF4Y4ko3HX7zUi3vkHMh6W', 'DJ new.mp3', '3:15 PM');

test('Drive folder: songs only, mp3 over the clip, newest first', () => {
  const f = parseDriveFolder(HTML, NOW);
  assert.deepEqual(f.map(x => x.title), ['DJ new', 'אברהם פריד & ארי שטרן - Be Happy', 'Mendy Worch - Spicy - תורה תבלין']);
  assert.equal(f[2].ext, 'mp3'); assert.equal(f[2].id, '1mWxJOdikYXoY3cjuJD2Eem0mcCM1Fmev');
  assert.match(driveFileUrl(f[1].id), /^https:\/\/drive\.usercontent\.google\.com\/download\?id=1RzA.*confirm=t$/);
});
test('Drive dates: this year, last year, with a year, today', () => {
  assert.equal(driveDate('Nov 26', NOW).slice(0, 10), '2026-11-26');
  assert.equal(driveDate('Dec 20', NOW).slice(0, 10), '2025-12-20');
  assert.equal(driveDate('Mar 3, 2024', NOW).slice(0, 10), '2024-03-03');
  assert.equal(driveDate('3:15 PM', NOW), new Date(NOW).toISOString());
  assert.equal(driveDate('yesterday', NOW), null);
});
test('YouTube id in a hamenagen post', () => {
  assert.equal(youtubeIdIn('<iframe src="https://www.youtube.com/embed/HWEc26YGG4s?rel=0">'), 'HWEc26YGG4s');
  assert.equal(youtubeIdIn('<img src="/wp-content/uploads/HWEc26YGG4s-maxresdefault.jpg">'), 'HWEc26YGG4s');
  assert.equal(youtubeIdIn('"https:\\/\\/i.ytimg.com\\/vi\\/abcDEF12345\\/hq.jpg"'), 'abcDEF12345');
  assert.equal(youtubeIdIn('<p>no video</p>'), null);
});
test('a Drive song is recognised in a post title', () => {
  assert.ok(sameSong('אברהם פריד & ארי שטרן - Be Happy', 'אברהם פריד וארי שטרן בסינגל | Be Happy | צפו'));
  assert.ok(!sameSong('אברהם פריד & ארי שטרן - Be Happy', 'להקת זושא בסינגל לחנוכה | ניסים'));
});
test('readDrive gives url items (no YouTube)', async () => {
  const st = {};
  const r = await readDrive({ folder: 'F', title: 'סינגלים חדשים' }, st, { fetch: async () => ({ ok: true, text: async () => HTML }) }, NOW);
  assert.equal(r.items.length, 3); assert.ok(r.items.every(i => i.url && i.id.startsWith('gd:')));
  assert.equal(st.driveTitles.length, 3);
});
