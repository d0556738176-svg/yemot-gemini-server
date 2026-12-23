import test from 'node:test';
import assert from 'node:assert/strict';
import { searchWebVideos } from '../web-video-search.js';

test('merges video and web results from every site, videos first, no duplicates or documents', async () => {
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body || '{}');
    if (url.endsWith('/videos')) return { ok: true, status: 200, json: async () => ({ videos: [
      { link: 'https://www.hidabroot.org/video/1', title: 'שיעור - הידברות', duration: '1:36:49' },
      { link: 'https://www.youtube.com/watch?v=abcdefghijk', title: 'שיעור - YouTube' }] }) };
    if (url.endsWith('/search')) return { ok: true, status: 200, json: async () => ({ organic: [
      { link: 'https://www.hidabroot.org/video/1?utm_source=test', title: 'כפול' },
      { link: 'https://example.org/file.pdf', title: 'מסמך' },
      { link: 'https://torah.example/shiur/5', title: 'שיעור ' + (body.q.includes('וידאו') ? 'וידאו' : 'רגיל') }] }) };
    return { ok: false, status: 404 };
  };
  const r = await searchWebVideos('שיעור בפרשה', { env: { SERPER_API_KEY: 'k' }, fetchImpl });
  assert.equal(r.items[0].site, 'hidabroot.org');
  assert.equal(r.items[1].title, 'שיעור');
  assert.ok(!r.items.some(x => x.url.endsWith('.pdf')));
  assert.equal(r.items.filter(x => x.site === 'hidabroot.org').length, 1);
  assert.ok(r.items.some(x => x.site === 'torah.example'));
});

test('no keys -> empty list, never throws', async () => {
  const r = await searchWebVideos('x', { env: {}, fetchImpl: async () => { throw new Error('no'); } });
  assert.deepEqual(r.items, []);
});

test('when Serper answers nothing, the backup engines find the pages (19.11)', async () => {
  const fetchImpl = async (url) => {
    if (/serper/.test(url)) return { ok: false, status: 400, json: async () => ({}) };
    if (/langsearch/.test(url)) return { ok: true, json: async () => ({ code: 200, data: { webPages: { value: [{ url: 'https://www.hidabroot.org/video/1', name: 'שיעור', snippet: 'וידאו' }] } } }) };
    if (/jina/.test(url)) return { ok: true, json: async () => ({ data: [{ url: 'https://kan.org.il/ep/2', title: 'פרק', description: '' }] }) };
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const r = await searchWebVideos('שיעור', { env: { SERPER_API_KEY: 'k', LANGSEARCH_API_KEY: 'l', JINA_API_KEY: 'j' }, fetchImpl });
  assert.deepEqual(r.items.map(x => x.url).sort(), ['https://kan.org.il/ep/2', 'https://www.hidabroot.org/video/1']);
  assert.equal(r.engines.backups.langsearch, true);
});

test('the backup search also looks inside the social networks (21.11)', async () => {
  const asked = [];
  const fetchImpl = async (url, o) => {
    if (/serper/.test(url)) return { ok: false, status: 400, json: async () => ({}) };
    if (/langsearch/.test(url)) {
      const q = JSON.parse(o.body).query; asked.push(q);
      const v = /site:tiktok\.com/.test(q) ? [{ url: 'https://www.tiktok.com/@a/video/1', name: 'סרטון', snippet: '' }] : [];
      return { ok: true, json: async () => ({ data: { webPages: { value: v } } }) };
    }
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const r = await searchWebVideos('ניגון', { env: { SERPER_API_KEY: 'k', LANGSEARCH_API_KEY: 'l' }, fetchImpl });
  assert.ok(asked.some(q => /site:facebook\.com/.test(q)) && asked.some(q => /site:t\.me/.test(q)));
  assert.deepEqual(r.items.map(x => x.url), ['https://www.tiktok.com/@a/video/1']);
  assert.equal(r.engines.backups.social, 1);
});

test('a site named in the request is the ONLY site searched (owner 23.12: "דוד גדסי בפרוג" -> Prog only)', async () => {
  const { namedSite } = await import('../web-video-search.js');
  assert.deepEqual(namedSite('שיר אמונה פייסבוק'), { site: 'facebook.com', words: 'שיר אמונה' });
  assert.deepEqual(namedSite('ניגון בטיקטוק'), { site: 'tiktok.com', words: 'ניגון' });
  assert.equal(namedSite('שיר אמונה'), null);
  const asked = [];
  const fetchImpl = async (url, o) => {
    if (/serper/.test(url)) return { ok: false, status: 400, json: async () => ({}) };
    if (/langsearch/.test(url)) { const q = JSON.parse(o.body).query; asked.push(q);
      return { ok: true, json: async () => ({ data: { webPages: { value: [{ url: 'https://www.facebook.com/watch/?v=1', name: 'שיר', snippet: '' }, { url: 'https://naijagospel.org/x', name: 'x', snippet: '' }] } } }) }; }
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const r = await searchWebVideos('שיר אמונה פייסבוק', { env: { SERPER_API_KEY: 'k', LANGSEARCH_API_KEY: 'l' }, fetchImpl });
  assert.ok(asked.some(q => /site:facebook\.com/.test(q)) && asked.every(q => /site:/.test(q)) && asked.every(q => !/פייסבוק/.test(q)));
  assert.deepEqual(r.items.map(x => x.url), ['https://www.facebook.com/watch/?v=1']);
  assert.deepEqual(namedSite('דוד גדסי בפרוג'), { site: 'prog.co.il', words: 'דוד גדסי' });
  assert.deepEqual(namedSite('נפוליאון בעושים היסטוריה'), { site: 'ranlevi.com', words: 'נפוליאון' });
  assert.deepEqual([r.engines.onlySite, r.engines.siteItems], ['facebook.com', 1]);
});

test('10.12 Google video search gets the words without "site:" (it answered 400 to it)', async () => {
  const sent = [];
  const fetchImpl = async (url, o) => { if (/serper\.dev\/videos/.test(url)) sent.push(JSON.parse(o.body).q); return { ok: true, status: 200, json: async () => ({}) }; };
  await searchWebVideos('חבורת תריג הידברות', { env: { SERPER_API_KEY: 'k' }, fetchImpl });
  assert.ok(sent.length && sent.every(q => !/site:/.test(q) && /חבורת תריג/.test(q)), JSON.stringify(sent));
});

test('23.12: every whole-web search also asks the many named sites in a few grouped Google searches, with paging', async () => {
  const { MORE_SITES } = await import('../web-video-search.js');
  const bodies = [];
  const fetchImpl = async (url, o) => { if (/serper\.dev\/search/.test(url)) { const b = JSON.parse(o.body); bodies.push(b);
    return { ok: true, status: 200, json: async () => ({ organic: /site:prog\.co\.il/.test(b.q) ? [{ link: 'https://www.prog.co.il/threads/x.1/', title: 'דוד גדסי' }] : [] }) }; }
    return { ok: true, status: 200, json: async () => ({}) }; };
  const r = await searchWebVideos('דוד גדסי', { env: { SERPER_API_KEY: 'k' }, fetchImpl, page: 2 });
  const grouped = bodies.filter(b => / OR site:/.test(b.q));
  assert.equal(grouped.length, MORE_SITES.length);
  assert.ok(grouped.every(b => b.page === 2)); // page 2: the site lists' page 2 and the other wordings
  assert.ok(bodies.some(b => / הקלטה$/.test(b.q)) && !bodies.some(b => b.q === 'דוד גדסי'));
  bodies.length = 0; await searchWebVideos('דוד גדסי', { env: { SERPER_API_KEY: 'k' }, fetchImpl });
  assert.equal(bodies.filter(b => / OR site:/.test(b.q)).length, MORE_SITES.length); // the first search asks every site too
  for (const d of ['prog.co.il', 'ranlevi.com', 'doronfishler.com', 'kolhalashon.com', 't.me', 'drive.google.com']) assert.ok(grouped.some(b => b.q.includes('site:' + d)), d);
  assert.ok(r.items.some(x => x.url.includes('prog.co.il')));
});
