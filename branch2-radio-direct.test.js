// Owner, 19.12: extension 10 keys 5-8 (Kan Bet, 103FM, Galei Israel, Galei
// Tzahal) said "not available". The stations now play from their own direct
// stream first (like extension 5's TV channels), radiomood is the fallback,
// and bare stream mounts (icecast.audio, .../glz_mp3) count as direct
// streams instead of going through yt-dlp (which answers "unsupported").
import test from 'node:test';
import assert from 'node:assert/strict';
import { RADIO_CHANNELS, findChannelSource, forget, rmPick } from './branch2-tv.js';
import { isDirectStreamUrl, resolveStreamInfo } from './live-relay.js';

const deps = (over = {}) => ({
  resolveStream: async u => u,
  youtubeLiveNow: async () => [],
  inspect: async () => null,
  fetchText: async () => '',
  ...over,
});

test('ext10 keys 5-8 carry the station own direct stream', () => {
  const byDigit = d => RADIO_CHANNELS.find(c => c.digit === d);
  assert.match(byDigit('5').streams[0], /kan_reshet_bet\/live\.livx\/playlist\.m3u8\?renditions/);
  assert.equal(byDigit('5').streams[1], 'https://playerservices.streamtheworld.com/api/livestream-redirect/KAN_BET_SC');
  assert.equal(byDigit('6').streams[0], 'https://cdn.cybercdn.live/103FM/Live/icecast.audio');
  assert.equal(byDigit('7').streams[0], 'https://cdn.cybercdn.live/Galei_Israel/Live/icecast.audio');
  assert.equal(byDigit('8').streams[0], 'https://glzwizzlv.bynetcdn.com/glz_mp3');
});

test('a working direct stream wins over radiomood and the station page', async () => {
  for (const d of ['5', '6', '7', '8']) {
    const ch = RADIO_CHANNELS.find(c => c.digit === d);
    forget(ch.key);
    const seen = [];
    const r = await findChannelSource(ch, deps({ resolveStream: async (u, o) => { seen.push([u, o]); return u; } }));
    assert.equal(r.page, ch.streams[0], 'digit ' + d);
    assert.equal(r.how, 'stream');
    assert.deepEqual(seen, [[ch.streams[0], { direct: true }]]);
    forget(ch.key);
  }
});

test('radiomood list falls back to the home page when the slug page is empty', async () => {
  const ch = RADIO_CHANNELS.find(c => c.digit === '5');
  forget(ch.key);
  const pages = [];
  const r = await findChannelSource(ch, deps({
    fetchText: async u => { pages.push(u); return u === 'https://radiomood.co.il/' ? '"id":"station003","name":"כאן ב׳","imagePath":"x" "id":"station011","name":"103FM","imagePath":"x"' : ''; },
    resolveStream: async (u, o) => o?.direct ? null : u,
  }));
  assert.equal(r.how, 'radiomood');
  assert.ok(pages.includes('https://radiomood.co.il/'));
  forget(ch.key);
});

test('when the direct stream does not answer, radiomood is tried next', async () => {
  const ch = RADIO_CHANNELS.find(c => c.digit === '6');
  forget(ch.key);
  const html = '[{"id":"station011","name":"103FM","imagePath":"x"}]';
  const r = await findChannelSource(ch, deps({
    fetchText: async () => html,
    resolveStream: async (u, o) => o?.direct ? null : u,
  }));
  assert.equal(r.how, 'radiomood');
  assert.match(r.station, /^station011/);
  forget(ch.key);
});

test('radiomood station names as they are today still pick the right station', () => {
  const list = [
    { id: 'station003', name: 'כאן ב׳' },
    { id: 'station011', name: '103FM' },
    { id: 'station028', name: 'רדיו גלי ישראל' },
    { id: 'station002', name: 'גלי צה"ל (גל"צ)' },
  ];
  assert.equal(rmPick(list, 'כאן ב').id, 'station003');
  assert.equal(rmPick(list, '103').id, 'station011');
  assert.equal(rmPick(list, 'גלי ישראל').id, 'station028');
  assert.equal(rmPick(list, 'גלי צהל').id, 'station002');
});

test('bare station mounts are direct streams (no yt-dlp)', async () => {
  for (const u of [
    'https://cdn.cybercdn.live/103FM/Live/icecast.audio',
    'https://cdn.cybercdn.live/Galei_Israel/Live/icecast.audio',
    'https://glzwizzlv.bynetcdn.com/glz_mp3',
    'https://radiomood.co.il/api/radio-stream?stationId=station003&sourceIndex=0',
    'https://r.il.cdn-redge.media/livehls/oil/kancdn-live/live/radio/kan_reshet_bet/live.livx/playlist.m3u8?renditions',
  ]) {
    assert.equal(isDirectStreamUrl(u), true, u);
    const info = await resolveStreamInfo(u);
    assert.equal(info.url, u);
  }
  assert.equal(isDirectStreamUrl('https://www.kan.org.il/content/kan/kan-b/'), false);
  assert.equal(isDirectStreamUrl('https://kol-barama.co.il/live/'), false);
});
