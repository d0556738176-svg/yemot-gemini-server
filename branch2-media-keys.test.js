import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMediaKey, parseWhat, backTo } from './branch2-media-keys.js';
import { groupSentences } from './youtube-dub.js';

const deps = (over = {}) => ({
  lookup: async (dir, file) => (file === '005' ? { videoId: 'abcdefghijk', title: 'How it works', dub: false } : file === '006' ? { videoId: 'abcdefghijk', title: 'x', dub: true } : null),
  details: async () => ['שם הקובץ: איך זה עובד', 'אורך: 3 דקות'],
  dubStatus: async () => null,
  startDub: () => ({ status: 'running' }),
  language: async () => ({ code: 'en', name: 'אנגלית' }),
  ...over,
});

test('the playing file and position are parsed and playback resumes there', () => {
  assert.deepEqual(parseWhat('ivr2:/7/005.wav'), { dir: '/7', file: '005' });
  assert.equal(backTo('ivr2:/7/005.wav', '83250'), 'go_to_folder_and_play=/7,005,83250');
});

test('key 8 speaks the details and returns to the same place', async () => {
  const r = await handleMediaKey({ what: 'ivr2:/7/005.wav', PlayStop: '1000', PressKey: '8' }, deps(), {});
  // Owner, 25.11: read as a question that takes any key, so a press stops it.
  assert.match(r, /^read=t-שם הקובץ: איך זה עובד\.t-אורך: 3 דקות\.t-ממשיכים בהשמעה=skip8,no,1,1,1,No,no,no,,,1,Ok,None,$/);
  // The answer (any key, or none) returns to the same place, even though
  // Yemot sends PressKey=8 again with it.
  for (const skip8 of ['5', '*', 'None']) {
    const back = await handleMediaKey({ what: 'ivr2:/7/005.wav', PlayStop: '1000', PressKey: '8', skip8 }, deps(), {});
    assert.equal(back, 'go_to_folder_and_play=/7,005,1000');
  }
});

test('key 9 asks 1/2 first; 1 starts the dubbing, 2 cancels', async () => {
  const ask = await handleMediaKey({ what: 'ivr2:/7/005.wav', PressKey: '9' }, deps(), {});
  assert.match(ask, /^read=t-הקובץ הזה באנגלית\.t-האם לתרגם את הקובץ לדיבוב בעברית\.t-לאישור הקש 1\.t-לביטול הקש 2=dub_ok,no,1,1,10,No,yes,no,,1\.2,1,Ok,2,$/);
  let started = 0;
  const yes = await handleMediaKey({ what: 'ivr2:/7/005.wav', PressKey: '9', dub_ok: '1', PlayStop: '5' }, deps({ startDub: () => { started++; return { status: 'running' }; } }), {});
  assert.equal(started, 1);
  assert.match(yes, /הדיבוב לעברית התחיל.*&go_to_folder_and_play=\/7,005,5$/);
  const no = await handleMediaKey({ what: 'ivr2:/7/005.wav', PressKey: '9', dub_ok: '2' }, deps({ startDub: () => { throw new Error('must not start'); } }), {});
  assert.match(no, /בוטל/);
});

test('a dubbed file is not dubbed again; an existing dub is pointed to', async () => {
  assert.match(await handleMediaKey({ what: 'ivr2:/7/006.wav', PressKey: '9' }, deps(), {}), /כבר מדובב/);
  assert.match(await handleMediaKey({ what: 'ivr2:/7/005.wav', PressKey: '9' }, deps({ dubStatus: async () => ({ state: 'done', file: '012' }) }), {}), /בקובץ מספר 12/);
});

test('sentences are grouped by pauses and sentence ends', () => {
  const g = groupSentences([{ start: 0, end: 1, text: 'Hello' }, { start: 1.1, end: 2.5, text: 'world.' }, { start: 2.6, end: 3, text: 'Next' }, { start: 5, end: 6, text: 'after pause' }]);
  assert.deepEqual(g.map(x => x.text), ['Hello world.', 'Next', 'after pause']);
});

// Owner, 3.12: a file from a channel's own site, like a YouTube one: 8 = details, 8 again = 1/2, saved as video.
test('site file: details, then 8 and 1 saves the video from the site with subtitles', async () => {
  const started = [];
  const site = { videoId: null, url: 'https://cdn.example/v_480.mp4', page: 'https://www.kikar.co.il/videos/x', site: true, title: 'ראש הישיבה מפתיע', channel: 'כיכר השבת', minutes: 3 };
  const d = { lookup: async () => site, canVideo: () => true, siteDetails: async it => ['שם הקובץ: ' + it.title, 'מהאתר של ' + it.channel], startSiteVideo: async v => { started.push(v); return { status: 'running' }; }, details: async () => [], dubStatus: async () => null };
  const w = { what: 'ivr2:/11/1/1/981.wav', PlayStop: '5000' };
  const r8 = await handleMediaKey({ ...w, PressKey: '8' }, d, {});
  assert.match(r8, /שם הקובץ: ראש הישיבה מפתיע/);
  assert.match(r8, /להורדת הקובץ כסרטון לתיקיית חדשים הקש 8/);
  const q = await handleMediaKey({ ...w, PressKey: '8', skip8: '8' }, d, {});
  assert.match(q, /=vid_sub,/);
  const r1 = await handleMediaKey({ ...w, PressKey: '8', skip8: '8', vid_sub: '1' }, d, {});
  assert.equal(started[0].subtitles, true);
  assert.equal(started[0].page, site.page);
  assert.match(r1, /הורדת הסרטון מהאתר התחילה עם כתובית בעברית/);
  assert.match(r1, /=after88,no,1,1,1,No,no,no,,,1,Ok,None,$/); // 10.12: any key goes back at once
  await handleMediaKey({ ...w, PressKey: '8', skip8: '8', vid_sub: '2' }, d, {});
  assert.equal(started[1].subtitles, false);
});

test('a headline read aloud says it has no video behind it', async () => {
  const d = { lookup: async () => ({ videoId: null, text: true, title: 'מפקד חיל הים', channel: 'חדשות 12' }), canVideo: () => true, startSiteVideo: async () => ({}), details: async () => [] };
  const r = await handleMediaKey({ what: 'ivr2:/11/4/051.wav', PlayStop: '1', PressKey: '8' }, d, {});
  assert.match(r, /עדכון כתוב שהוקרא בקול/);
  assert.doesNotMatch(r, /vid_sub/);
});

test('8, 8 and 3: the sound to the audio folder, for a YouTube file and a site file', async () => {
  const asked = [];
  const yt = { videoId: 'abcdefghijk', title: 'שיר', channel: 'ערוץ' };
  const d = it => ({ lookup: async () => it, canVideo: () => true, startVideo: () => ({}), startSiteVideo: async () => ({}), startAudioCopy: async x => { asked.push(x); return { status: 'running' }; }, details: async () => ['שם הקובץ: שיר'], dubStatus: async () => null });
  const w = { what: 'ivr2:/11/1/1/900.wav', PlayStop: '2000', PressKey: '8' };
  const r8 = await handleMediaKey(w, d(yt), {});
  assert.match(r8, /להורדת הקובץ כסרטון או כקובץ שמע הקש 8/);
  const q = await handleMediaKey({ ...w, skip8: '8' }, d(yt), {});
  assert.match(q, /להורדה כקובץ שמע לתיקיית חדשים הקש 3/);
  assert.match(q, /=vid_sub,no,1,1,10,No,yes,no,,1\.2\.3,1,Ok,0,$/);
  const r3 = await handleMediaKey({ ...w, skip8: '8', vid_sub: '3' }, d(yt), {});
  assert.equal(asked[0].videoId, 'abcdefghijk');
  assert.match(r3, /ההורדה לתיקיית חדשים התחילה/);
  assert.match(r3, /=after88,no,1,1,1,No,no,no,,,1,Ok,None,$/); // 10.12: any key goes back at once
  const site = { videoId: null, url: 'https://cdn.example/v.mp4', page: 'https://www.kikar.co.il/videos/x', site: true, title: 'כתבה', channel: 'כיכר השבת' };
  await handleMediaKey({ ...w, skip8: '8', vid_sub: '3' }, d(site), {});
  assert.equal(asked[1].page, site.page);
  const ready = await handleMediaKey({ ...w, skip8: '8', vid_sub: '3' }, { ...d(yt), startAudioCopy: async () => ({ status: 'ready' }) }, {});
  assert.match(ready, /כבר שמור בתיקיית חדשים/);
});
