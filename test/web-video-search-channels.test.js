import test from 'node:test';
import assert from 'node:assert/strict';
import { searchWebVideos, namedSite, plainQuery, _resetSerper } from '../web-video-search.js';

const net = (organic, seen) => async (u, o = {}) => {
  u = String(u);
  if (u.includes('serper')) {
    const b = JSON.parse(o.body); seen.push([u.split('/').pop(), b.q, b.num]);
    if (u.endsWith('/search') && (/site:|OR|"/.test(b.q) || b.num > 10)) return { ok: false, status: 400, text: async () => '{"message":"Query pattern not allowed for free accounts."}' };
    return { ok: true, status: 200, json: async () => (u.endsWith('/search') ? { organic } : { videos: [] }) };
  }
  return { ok: true, status: 200, json: async () => ({ results: [] }) };
};
test('29.12: a free Serper key refuses site: - the plain words are asked, and only the named site is kept', async () => {
  _resetSerper(); const seen = [];
  const r = await searchWebVideos('המהדורה המרכזית בערוץ 14', { env: { SERPER_API_KEY: 'k' }, fetchImpl: net([{ link: 'https://tv.c14.co.il/x/1', title: 'a' }, { link: 'https://ynet.co.il/2', title: 'b' }], seen) });
  assert.deepEqual(r.items.map(x => x.url), ['https://tv.c14.co.il/x/1']);
  assert.ok(seen.some(([p, q, n]) => p === 'search' && !/site:/.test(q) && n === 10));
});
test('29.12: lists of sites cost no refused call once the key is known to be a free one', async () => {
  _resetSerper(); const env = { SERPER_API_KEY: 'k' };
  await searchWebVideos('שיעור אמונה', { env, fetchImpl: net([], []) });
  const seen = []; await searchWebVideos('שיעור אמונה', { env, fetchImpl: net([], seen) });
  assert.ok(seen.length && seen.every(([, q]) => !/site:/.test(q)));
});
test('29.12: the new stations by name; Kol Chai Music is not Kol Chai', () => {
  assert.equal(namedSite('המהדורה המרכזית בערוץ 16').site, 'ch16.co.il');
  assert.equal(namedSite('שיעור בקול חי').site, '93fm.co.il');
  assert.equal(namedSite('שירים בקול חי מיוזיק'), null);
  assert.equal(plainQuery('חדשות (site:a.co.il OR site:b.co.il)'), 'חדשות');
});
