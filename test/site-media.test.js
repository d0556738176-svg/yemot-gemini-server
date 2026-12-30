import test from 'node:test';
import assert from 'node:assert/strict';
import { siteRequest, siteReply, confirmAnswer, saveMenu, saveSpec, specFull, specKey } from '../site-media.js';
import { ext3Turn } from '../ext3-brain.js';

const item = (id, title, more = {}) => ({ videoId: id, title, siteName: 'מאקו', durationSec: 3060, uploadDate: '20261229', hasVideo: true, ...more });
const quiet = { info() {}, warn() {} };
const deps = more => ({ log: quiet, llm: async () => '{"intent":"chat"}', findVideos: async () => [], siteSearch: async () => ({ items: [item('wAAAAAAAAA1', 'ארץ נהדרת פרק 10'), item('wAAAAAAAAA2', 'ארץ נהדרת פרק 9')] }), ...more });

test('requests for a recording of a site are recognised in free talk', () => {
  assert.equal(siteRequest('ארץ נהדרת החדש שיצא במאקו'), 'ארץ נהדרת החדש במאקו');
  assert.equal(siteRequest('תשמיע לי את המהדורה המרכזית בערוץ 13'), 'המהדורה המרכזית בערוץ 13');
  assert.equal(siteRequest('תחפש לי באתרים שיעור על שבת'), 'שיעור על שבת');
  assert.equal(siteRequest('תחפש באתרים פגוש את העיתונות'), 'פגוש את העיתונות');
  assert.equal(siteRequest('תשמיע לי את חמש בערב מרדיו 103'), 'חמש בערב מרדיו 103');
  for (const t of ['מה קרה היום בחדשות 12', 'תמצא לי ביוטיוב סרטון של חדשות 13', 'תשמיע לי את זה', 'שידור חי של ערוץ 14', 'מי המנחה של ארץ נהדרת במאקו', 'מה מזג האוויר מחר', 'תקריא לי כתבה מהידברות', 'האם אתה מוריד רק מיוטיוב'])
    assert.equal(siteRequest(t), null, t);
});
test('found in the talk, then "play me this": the name and 1 play / 2 save / 3 cancel, never a move to another extension', async () => {
  const r = await ext3Turn({ utterance: 'ארץ נהדרת החדש שיצא במאקו', now: '' }, deps());
  assert.equal(r.intent, 'site_find'); assert.equal(r.ref.videoId, 'wAAAAAAAAA1'); assert.equal(r.ref.web, true);
  assert.match(r.reply, /מצאתי את ארץ נהדרת פרק 10, מאתר מאקו, אורך 51 דקות/); assert.equal(r.choices['2'].video.videoId, 'wAAAAAAAAA2');
  const p = await ext3Turn({ utterance: 'תשמיע לי את זה', now: '', current: [{ user: 'x', assistant: r.reply, ref: r.ref }] }, deps());
  assert.equal(p.confirm.videoId, 'wAAAAAAAAA1'); assert.equal(p.confirm.web, true);
  assert.match(p.reply, /לאישור ולהשמעה הקש 1. לשמירה לימות או לדרייב הקש 2/);
});
test('asked to hear it at once: straight to the confirmation; a slow search is told and goes on', async () => {
  const r = await ext3Turn({ utterance: 'תשמיע לי את ארץ נהדרת במאקו', now: '' }, deps());
  assert.equal(r.confirm.videoId, 'wAAAAAAAAA1');
  const s = await ext3Turn({ utterance: 'תחפש באתרים שיעור על שבת', now: '' }, deps({ siteSearch: async () => ({ items: [], running: true }) }));
  assert.equal(s.siteWait.q, 'שיעור על שבת'); assert.match(s.reply, /אפשר להמשיך לדבר/);
});
test('not on YouTube: looked for in the sites; nothing on the site: said honestly', async () => {
  const r = await ext3Turn({ utterance: 'תשמיע לי את השיר אבגדה הוזחט', now: '' }, deps({ llm: async () => '{"intent":"video_play","yt_he":"אבגדה הוזחט"}' }));
  assert.equal(r.confirm.videoId, 'wAAAAAAAAA1');
  const n = await ext3Turn({ utterance: 'תחפש את זמן אמת במאקו', now: '' }, deps({ siteSearch: async () => ({ items: [] }) }));
  assert.match(n.reply, /לא מצאתי הקלטה פתוחה/);
});
test('a follow-up that names no site goes by the planner', async () => {
  let asked = '';
  const r = await ext3Turn({ utterance: 'ומה עם הפרק הקודם', now: '' }, deps({ llm: async () => '{"intent":"site_find","site_query":"ארץ נהדרת פרק 9 במאקו"}', siteSearch: async q => { asked = q; return { items: [item('wAAAAAAAAA2', 'פרק 9')] }; } }));
  assert.equal(asked, 'ארץ נהדרת פרק 9 במאקו'); assert.equal(r.ref.videoId, 'wAAAAAAAAA2');
});
test('the keys and words of the confirmation and of the save menu', () => {
  assert.equal(confirmAnswer('בחרתי באפשרות 1: אישור והשמעה').act, 'play'); assert.equal(confirmAnswer('כן').act, 'play');
  assert.equal(confirmAnswer('שתיים').act, 'save'); assert.equal(confirmAnswer('לא תודה').act, 'cancel'); assert.equal(confirmAnswer('מה מזג האוויר מחר בירושלים'), null);
  assert.equal(confirmAnswer('תשמיע לי את השיר אדון עולם'), null);
  const s = confirmAnswer('תשמור לי בדרייב וידאו עם כתובית'); assert.equal(s.act, 'save'); assert.ok(specFull(s.spec)); assert.equal(specKey(s.spec), '6');
  assert.deepEqual(saveSpec('קובץ שמע לימות'), { dest: 'yemot', mode: 'audio', subs: false });
  const m = saveMenu({ videoId: 'wAAAAAAAAA1', title: 'ארץ נהדרת' });
  assert.deepEqual(Object.keys(m.choices), ['1', '2', '3', '4', '5', '6', '7']); assert.equal(m.choices['3'].subs, true); assert.equal(m.choices['4'].dest, 'drive');
  assert.deepEqual(Object.keys(saveMenu({ title: 'רדיו', hasVideo: false }).choices), ['1', '4', '7']);
  assert.equal(siteReply({ items: [] }), null);
});
test('talked about and already in extension 7: still the same keys; "save me this" goes to where he said', async () => {
  const ref = { type: 'video', videoId: 'wAAAAAAAAA1', title: 'ארץ נהדרת פרק 10 | 23.12.26', web: true, channelTitle: 'מאקו' }, current = [{ user: 'x', assistant: 'y', ref }];
  const d = deps({ library: async () => [{ videoId: 'wAAAAAAAAA1', title: 'ארץ נהדרת פרק 10', path: '/7/044' }] });
  const r = await ext3Turn({ utterance: 'תשמיע לי את זה', now: '', current }, d);
  assert.equal(r.confirm.videoId, 'wAAAAAAAAA1'); assert.match(r.reply, /כבר אצלך בשלוחה 7.*ארץ נהדרת פרק 10, מאתר מאקו.*לשמירה לימות או לדרייב הקש 2/);
  const m = await ext3Turn({ utterance: 'תשמור לי את זה', now: '', current }, d); assert.equal(m.choices['6'].dest, 'drive');
  const n = await ext3Turn({ utterance: 'תוריד לי אותו לדרייב כווידאו עם כתובית', now: '', current }, d); assert.equal(n.saveNow.mode, 'video'); assert.equal(n.saveNow.subs, true);
});
