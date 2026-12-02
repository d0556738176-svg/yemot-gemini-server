import test from 'node:test';
import assert from 'node:assert/strict';
import { videoTimeWindow, NEWS_CHANNEL, VIDEO_INFO, vttText, uploadDateFilter, ytdlpSearch, heuristicPlan } from '../ext3-brain.js';

test('time he said becomes a search window', () => {
  assert.equal(videoTimeWindow('איזה סרטון עלה לפני יומיים ביוטיוב'), 3);
  assert.equal(videoTimeWindow('מה עלה היום ביוטיוב'), 2);
  assert.equal(videoTimeWindow('סרטון מאתמול'), 0);
  assert.equal(videoTimeWindow('סרטון שעלה אתמול'), 2);
  assert.equal(videoTimeWindow('לפני 5 ימים'), 6);
  assert.equal(videoTimeWindow('לפני שלושה ימים'), 4);
  assert.equal(videoTimeWindow('השבוע'), 8);
  assert.equal(videoTimeWindow('לפני שבועיים'), 16);
  assert.equal(videoTimeWindow('החודש'), 32);
  assert.equal(videoTimeWindow('סרטון על רחפנים'), 0);
});

test('news channels and info questions are recognized', () => {
  for (const c of ['חדשות 12', 'כאן חדשות', 'i24NEWS עברית', 'ערוץ 14', 'ynet', 'כיכר השבת', 'N12']) assert.ok(NEWS_CHANNEL.test(c), c);
  assert.ok(!NEWS_CHANNEL.test('שירים מזרחיים'));
  assert.ok(VIDEO_INFO.test('מה הפתרון שהציגו'));
  assert.ok(VIDEO_INFO.test('איזה סרטון עלה לפני יומיים'));
});

test('captions to plain text without repeats', () => {
  const vtt = 'WEBVTT\nKind: captions\n\n00:00:01.000 --> 00:00:02.000\nשלום <c>לכולם</c>\n\n00:00:02.000 --> 00:00:03.000\nשלום לכולם\n\n00:00:03.000 --> 00:00:04.000\nהיום נדבר על רחפנים\n';
  assert.equal(vttText(vtt), 'שלום לכולם היום נדבר על רחפנים');
});

test('yt-dlp search uses YouTube upload-date filter and fills real dates', async () => {
  assert.equal(uploadDateFilter(3), 'EgIIAw%3D%3D');
  assert.equal(uploadDateFilter(32), 'EgIIBQ%3D%3D');
  const calls = [];
  const execImpl = async args => {
    calls.push(args);
    const t = args[args.length - 1];
    if (t.includes('/results?')) return JSON.stringify({ entries: [{ id: 'abcdefghijk', title: 'פתרון לרחפני סיב אופטי', channel: 'חדשות 12', duration: 300 }] });
    return JSON.stringify({ upload_date: '20261130', description: 'כתבה על רשת נגד רחפנים' });
  };
  const out = await ytdlpSearch(['רחפני נפץ סיב אופטי'], { recentDays: 3, execImpl });
  assert.ok(calls[0].some(a => a.includes('sp=EgIIAw%3D%3D')));
  assert.equal(out[0].publishedAt.slice(0, 10), '2026-11-30');
  assert.match(out[0].description, /רשת/);
});

test('"which video went up two days ago" is a video search with a window', () => {
  const p = heuristicPlan('איזה סרטון עלה לפני יומיים ביוטיוב בערוצי החדשות על הפתרון לאיום רחפני הנפץ של הסיב האופטי');
  assert.equal(p.intent, 'video_find');
  assert.equal(p.recentDays, 3);
});

import { ext3Turn } from '../ext3-brain.js';
const deps0 = (answers, extra) => { const prompts = []; return { prompts, deps: { env: {}, retryPauseMs: 0, log: { info() {}, warn() {} }, llm: async p => { prompts.push(p); return answers.shift(); }, webSearch: async () => [], ...extra } }; };

test('news channels only, with the real window, and what the video says', async () => {
  const d = new Date(Date.now() - 86400000).toISOString();
  const vids = [
    { videoId: 'aaaaaaaaaaa', title: 'רחפן סיב אופטי - הסבר', channelTitle: 'ערוץ טכנולוגיה', durationSec: 400, viewCount: 9000, publishedAt: d, description: '' },
    { videoId: 'bbbbbbbbbbb', title: 'הפתרון לאיום רחפני הנפץ', channelTitle: 'חדשות 12', durationSec: 240, viewCount: 500, publishedAt: d, description: 'כתבה' },
  ];
  const calls = [];
  const { deps, prompts } = deps0(['{"intent":"video_find","yt_he":"פתרון רחפני נפץ סיב אופטי","recent_days":30}', '{"pick":0,"answer":"מצאתי בחדשות 12 את הפתרון לאיום רחפני הנפץ, שעלה אתמול."}'],
    { findVideos: async (q, o) => { calls.push(o); return vids; }, videoTranscript: async id => id === 'bbbbbbbbbbb' ? 'בכתבה מוצגת רשת מתכתית שנפרסת מעל הכוחות ותופסת את הרחפן לפני הפגיעה וגם מערכת לייזר' : '' });
  const r = await ext3Turn({ utterance: 'איזה סרטון עלה לפני יומיים ביוטיוב בערוצי החדשות על הפתרון לאיום רחפני הנפץ של הסיב האופטי', now: 'יום שני' }, deps);
  assert.equal(r.intent, 'video_find');
  assert.equal(calls[0].recentDays, 3);
  assert.equal(r.ref.videoId, 'bbbbbbbbbbb');
  assert.match(prompts[1], /רשת מתכתית/);
  assert.match(prompts[1], /בהרחבה ובפירוט מלא/);
});

test('no news channel found: said honestly', async () => {
  const vids = [{ videoId: 'aaaaaaaaaaa', title: 'רחפן סיב אופטי', channelTitle: 'ערוץ טכנולוגיה', durationSec: 400, viewCount: 9000, publishedAt: new Date().toISOString(), description: '' }];
  const { deps, prompts } = deps0(['{"intent":"video_find","yt_he":"רחפן סיב אופטי"}', '{"pick":0,"answer":"מערוץ חדשות לא מצאתי. מצאתי את רחפן סיב אופטי."}'], { findVideos: async () => vids, videoTranscript: async () => '' });
  await ext3Turn({ utterance: 'איזה סרטון עלה השבוע בערוצי החדשות על רחפן סיב אופטי', now: 'x' }, deps);
  assert.match(prompts[1], /לא נמצא סרטון כזה מערוץ חדשות/);
});

import { ytSubject } from '../ext3-brain.js';
test('time and news words are not searched for', () => {
  assert.equal(ytSubject('איזה סרטון עלה לפני יומיים ביוטיוב בערוצי החדשות על הפתרון לאיום רחפני הנפץ של הסיב האופטי'), 'הפתרון לאיום רחפני הנפץ הסיב האופטי');
});

import { aboutSubject, spokenPublished } from '../ext3-brain.js';
test('a new lesson is not "about" fibre-optic drones', () => {
  const s = 'הפתרון לאיום רחפני הנפץ הסיב האופטי';
  assert.ok(aboutSubject({ title: 'התשובה של ישראל לרחפנים מבוססי סיבים אופטיים' }, s));
  assert.ok(!aboutSubject({ title: 'סוד חנוכה', description: 'מה הסיבה לנס? באופן מרתק' }, s));
});
test('upload date said as in Israel with the relative day', () => {
  assert.equal(spokenPublished('2026-12-01T00:30:00Z', new Date('2026-12-02T16:00:00Z')), 'יום שלישי, 1 בדצמבר 2026 (אתמול)');
});
