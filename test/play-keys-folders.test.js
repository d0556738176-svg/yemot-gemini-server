// 29.12 (owner): key 8 -> חדשים, key 9 -> קבצים שונים, sound and video apart; Drive only when he chose it; 9 then 2 = subtitles to Drive.
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.YEMOT_LAYOUT = 'v2';
const DEST = await import('../download-dest.js');
const { handleMediaKey } = await import('../branch2-media-keys.js');
const seen = [];
const note = what => { seen.push({ what, source: DEST.source(), dest: DEST.current() }); return { status: 'running' }; };
const deps = { lookup: async () => ({ videoId: 'abcdefghijk', title: 'שיר' }), canVideo: () => true, videoGate: async () => null, startVideo: () => note('video'), startAudioCopy: async () => note('audio'), subtitlesToDrive: async () => note('subs') };
const press = q => handleMediaKey({ what: 'ivr2:/7/005.wav', PlayStop: '9', ...q }, deps, { info() {}, warn() {} });
const last = () => seen[seen.length - 1];

test('key 8, 8', async () => {
  const ask = await press({ PressKey: '8', skip8: '8' });
  assert.match(ask, /לתיקיית חדשים וידאו.*לתיקיית חדשים אודיו.*=vid_sub,/);
  assert.match(await press({ PressKey: '8', skip8: '8', vid_sub: '3' }), /לתיקיית חדשים אודיו/);
  assert.deepEqual(last(), { what: 'audio', source: 'news', dest: 'yemot' });
  assert.match(await press({ PressKey: '8', skip8: '8', vid_sub: '2' }), /בתיקיית חדשים וידאו/);
  const d = await press({ PressKey: '8', skip8: '8', vid_sub: '5' });
  assert.match(d, /בדרייב הפרטי/); assert.doesNotMatch(d, /תיקיית/); assert.deepEqual(last(), { what: 'video', source: 'news', dest: 'drive' });
});
test('key 9, 3 - its own folders, and an earlier Drive choice does not stick', async () => {
  const ask = await press({ PressKey: '9', k9: '3' });
  assert.match(ask, /לתיקיית קבצים שונים וידאו.*לתיקיית קבצים שונים אודיו.*=vid9,/); assert.doesNotMatch(ask, /=vid_sub,/);
  assert.match(await press({ PressKey: '9', k9: '3', vid9: '6' }), /לדרייב הפרטי/); assert.deepEqual(last(), { what: 'audio', source: 'files', dest: 'drive' });
  assert.match(await press({ PressKey: '9', k9: '3', vid9: '1' }), /בתיקיית קבצים שונים וידאו/); assert.deepEqual(last(), { what: 'video', source: 'files', dest: 'yemot' });
  await press({ PressKey: '8', skip8: '8', vid_sub: '3' }); assert.deepEqual(last(), { what: 'audio', source: 'news', dest: 'yemot' });
});
test('key 9, 2 - the subtitles, also for a file of a channel site', async () => {
  assert.match(await press({ PressKey: '9' }), /כל הסרטון כתוב בעברית מילה במילה לדרייב הפרטי הקש 2/);
  assert.match(await press({ PressKey: '9', k9: '2' }), /הכנת הקובץ הכתוב התחילה/); assert.equal(last().what, 'subs');
  const site = await handleMediaKey({ what: 'ivr2:/11/4/005.wav', PressKey: '9', k9: '2' }, { ...deps, lookup: async () => ({ url: 'https://a.b/x.mp4', title: 'א' }), startSiteVideo: () => {} }, { info() {}, warn() {} });
  assert.match(site, /הכנת הקובץ הכתוב/);
});
test('the choice of one file is not changed by another call', () => {
  DEST.enter('drive'); DEST.runWith('yemot', () => { DEST.mark('aaaaaaaaaaa'); assert.equal(DEST.toDrive('aaaaaaaaaaa'), false); });
  DEST.runWith(null, () => { DEST.mark('aaaaaaaaaaa'); assert.equal(DEST.destOf('aaaaaaaaaaa'), 'yemot'); });
});
