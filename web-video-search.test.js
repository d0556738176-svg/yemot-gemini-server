import test from 'node:test';
import assert from 'node:assert/strict';
import { searchWebVideos } from './web-video-search.js';

test('23.12: the first search asks 7 Google searches (words, videos, 5 site lists) and our own engine the same, free; Tavily only when Google gave nothing', async () => {
  let count = 0, tav = 0, ours = 0;
  const r = await searchWebVideos('episode', { env: { SERPER_API_KEY: 'test', TAVILY_API_KEY: 'test' },
    fetchImpl: async (url) => {
      const n = ++count; if (url.includes('tavily')) tav++; const our = url.includes('127.0.0.1:8888'); if (our) ours++;
      return { ok: true, json: async () => url.includes('tavily') ? { results: [{ url: 'https://tv.example/vod/tavily', title: 'Tavily' }] }
        : our ? { results: [{ url: 'https://ours.example/vod/' + n, title: 'Ours ' + n }] } : { organic: [{ link: 'https://tv.example/vod/' + n, title: 'Episode ' + n }], videos: [] } };
    } });
  assert.equal(count - ours, 7); assert.equal(ours, 7); assert.equal(tav, 0);
  assert.equal(r.items.length, 13); // Google: the words + 5 site lists; ours: 7 answers
  count = 0;
  const r2 = await searchWebVideos('episode', { env: { SERPER_API_KEY: 'test', TAVILY_API_KEY: 'test' },
    fetchImpl: async (url) => { count++; return { ok: true, json: async () => url.includes('tavily') ? { results: [{ url: 'https://tv.example/vod/tavily', title: 'Tavily' }] } : { organic: [], videos: [] } }; } });
  assert.ok(r2.items.some(x => x.from === 'tavily')); assert.equal(r2.engines.tavily, true);
});

test('distinct video query IDs survive while tracking duplicates collapse', async () => {
  const r = await searchWebVideos('episode', { env: { SERPER_API_KEY: 'test' }, fetchImpl: async () => ({ ok: true, json: async () => ({ videos: [
    { link: 'https://www.youtube.com/watch?v=abcdefghijk', title: 'A' },
    { link: 'https://www.youtube.com/watch?v=lmnopqrstuv', title: 'B' },
    { link: 'https://www.youtube.com/watch?utm_source=test&v=abcdefghijk', title: 'Duplicate' },
    { link: 'https://[broken', title: 'Malformed' }
  ] }) }) });
  assert.equal(r.items.length, 2);
});

test('engine failures and missing keys remain safe empty results', async () => {
  const r = await searchWebVideos('episode', { env: {}, fetchImpl: async () => { throw Error('should not call'); } });
  assert.deepEqual(r.items, []);
});

test('a Serper key with no credits is skipped and the backup engines answer at once', async () => {
  const { searchWebVideos } = await import('./web-video-search.js');
  let serperCalls = 0, lang = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes('serper.dev')) { serperCalls++; return new Response('{"message":"Not enough credits"}', { status: 400 }); }
    if (String(url).includes('langsearch')) { lang++; return new Response(JSON.stringify({ data: { webPages: { value: [{ url: 'https://example.org/shiur/1', name: 'שיעור' }] } } }), { status: 200 }); }
    return new Response('{}', { status: 500 });
  };
  const env = { SERPER_API_KEY: 'k-test-spent', LANGSEARCH_API_KEY: 'l' };
  const a = await searchWebVideos('שיעור בדיקה', { env, fetchImpl });
  assert.ok(a.items.length >= 1);
  assert.ok(lang > 0);
  const first = serperCalls;
  const b = await searchWebVideos('שיעור בדיקה שני', { env, fetchImpl });
  assert.equal(serperCalls, first, 'the spent key is not called again');
  assert.ok(b.items.length >= 1);
});

test('request 203: Mako, Hidabroot and social sites are searched even when Serper answered', async () => {
  const fetchImpl = async (url, opts) => {
    const u = String(url);
    if (u.includes('langsearch')) {
      const body = JSON.parse(opts.body);
      if (body.query.includes('site:mako.co.il')) return new Response(JSON.stringify({ data: { webPages: { value: [{ url: 'https://www.mako.co.il/mako-vod-keshet/show/VOD-1.htm', name: 'פרק במאקו' }] } } }), { status: 200 });
      if (body.query.includes('site:facebook.com')) return new Response(JSON.stringify({ data: { webPages: { value: [
        { url: 'https://www.facebook.com/Show/videos/42/', name: 'סרטון פייסבוק' },
        { url: 'https://www.facebook.com/Show/wall/', name: 'קיר (זבל)' },
      ] } } }), { status: 200 });
      if (body.query.includes('site:hidabroot.org')) return new Response(JSON.stringify({ data: { webPages: { value: [{ url: 'https://www.hidabroot.org/video/7', name: 'שיעור הידברות' }] } } }), { status: 200 });
      return new Response(JSON.stringify({ data: { webPages: { value: [] } } }), { status: 200 });
    }
    // Serper answered with a general page: targeted sites must still be merged.
    return new Response(JSON.stringify({ organic: [{ link: 'https://example.org/general', title: 'כללי' }], videos: [] }), { status: 200 });
  };
  const r = await searchWebVideos('ארץ נהדרת', { env: { SERPER_API_KEY: 's1', LANGSEARCH_API_KEY: 'l1' }, fetchImpl });
  const urls = r.items.map(x => x.url);
  assert.ok(urls.includes('https://www.mako.co.il/mako-vod-keshet/show/VOD-1.htm'), 'Mako episode is a candidate without being named');
  assert.ok(urls.includes('https://www.hidabroot.org/video/7'), 'Hidabroot is a candidate without being named');
  assert.ok(urls.includes('https://www.facebook.com/Show/videos/42/'), 'a Facebook video is a candidate');
  assert.ok(!urls.some(u => u.includes('facebook.com/Show/wall')), 'a Facebook wall page is dropped');
  assert.ok(r.engines.targeted >= 3);
});

test('request 203: a Serper key refused with 400 does not block the next key', async () => {
  const fetchImpl = async (url, opts) => {
    if (String(url).includes('serper.dev')) {
      if (opts.headers['X-API-KEY'] === 'bad-key') return new Response('bad request', { status: 400 });
      return new Response(JSON.stringify({ organic: [{ link: 'https://example.org/good', title: 'Good' }], videos: [] }), { status: 200 });
    }
    return new Response('{}', { status: 500 });
  };
  const r = await searchWebVideos('בדיקה', { env: { SERPER_API_KEY: 'bad-key', SERPER_API_KEY_2: 'good-key' }, fetchImpl });
  assert.ok(r.items.some(x => x.url === 'https://example.org/good'), 'the second Serper key answered');
});

test('Google forwarding links become their page; other Google pages are left out', async () => {
  const { searchWebVideos } = await import('./web-video-search.js');
  const fetchImpl = async (url) => {
    if (String(url).includes('langsearch')) return new Response(JSON.stringify({ data: { webPages: { value: [
      { url: 'https://www.google.com/url?q=https://example.org/shiur/7&sa=U', name: 'שיעור 7' },
      { url: 'https://www.google.com/search?q=x', name: 'חיפוש' },
      { url: 'https://books.google.co.il/books?id=1', name: 'ספר' },
    ] } } }), { status: 200 });
    return new Response('{}', { status: 500 });
  };
  const r = await searchWebVideos('שיעור דף יומי', { env: { LANGSEARCH_API_KEY: 'l' }, fetchImpl });
  assert.deepEqual(r.items.map(x => x.url), ['https://example.org/shiur/7']);
});
