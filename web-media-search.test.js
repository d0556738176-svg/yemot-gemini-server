import test from 'node:test';
import assert from 'node:assert/strict';
import { mediaInHtml, inspectLink, searchWebMedia, isJunkCandidate, interleaveHosts, kidsHidabrootCandidates, relevanceOrder } from './web-media.js';
import { noResultsText } from './branch2-web-flow.js';

test('nested episode VideoObject prefers exact contentUrl over player', () => {
  const html = `<meta property="og:video" content="https://example.com/player"><script type="application/ld+json">${JSON.stringify({ '@type': 'TVEpisode', video: { '@type': 'VideoObject', contentUrl: 'https://cdn.example.com/master.m3u8?token=a&b=c' } })}</script>`;
  assert.equal(mediaInHtml(html, 'https://example.com/episode').media, 'https://cdn.example.com/master.m3u8?token=a&b=c');
});

test('graph and malformed JSON leave ordinary media extraction intact', () => {
  assert.equal(mediaInHtml('<script type="application/ld+json">bad</script><audio src="/clip.mp3">', 'https://example.com/').media, 'https://example.com/clip.mp3');
  const html = `<script type="application/ld+json">{"@graph":[{"@type":["VideoObject"],"contentUrl":"/master.m3u8"}]}</script>`;
  assert.equal(mediaInHtml(html, 'https://example.com/').media, 'https://example.com/master.m3u8');
});

test('scanned manifest is probed with episode referer and registered only on success', async () => {
  const calls = [];
  const item = await inspectLink({ url: 'https://example.com/episode', title: 'Episode' }, {
    probe: async (url, opts) => { calls.push([url, opts.referer]); return calls.length === 1 ? { ok: false, err: 'unsupported' } : { ok: true, info: { url, ext: 'mp4', duration: 3000, formats: [{ vcodec: 'h264', acodec: 'aac' }] } }; },
    scan: async () => ({ media: 'https://cdn.example.com/master.m3u8', title: 'Episode' })
  });
  assert.equal(calls[1][1], 'https://example.com/episode');
  assert.equal(item.url, 'https://cdn.example.com/master.m3u8');
  assert.ok(item.hasVideo && item.hasAudio);
});

test('403 is reported as blocked, never as a playable result', async () => {
  const result = await searchWebMedia('episode', { candidates: [{ url: 'https://example.com/episode', title: 'Episode' }],
    inspect: (c, opts) => inspectLink(c, { ...opts, probe: async () => ({ ok: false, err: 'HTTP Error 403: Forbidden' }), scan: async () => ({ media: 'https://cdn.example.com/master.m3u8' }) }) });
  assert.equal(result.items.length, 0);
  assert.equal(result.unavailable[0].reason, 'access_denied');
  assert.match(noResultsText(result, 'episode'), /חסם/);
  assert.doesNotMatch(noResultsText(result, 'episode'), /לא מצאתי/);
});

test('empty search retains empty result wording and YouTube candidates are preserved', async () => {
  assert.match(noResultsText({}, 'episode'), /לא מצאתי/);
  const result = await searchWebMedia('episode', { candidates: [{ url: 'https://www.youtube.com/watch?v=abcdefghijk', title: 'Clip' }], inspect: async () => { throw Error('must not probe YouTube'); } });
  assert.equal(result.youtube.length, 1);
});

test('DASH manifests and multiple media alternatives are retained', () => {
  const r = mediaInHtml('<video src="https://cdn.example.com/ad.mp4"></video><script>const source="https://cdn.example.com/main.mpd?token=abc";</script>', 'https://example.com/episode');
  assert.deepEqual(r.mediaUrls, ['https://cdn.example.com/ad.mp4', 'https://cdn.example.com/main.mpd?token=abc']);
});

test('failed first media does not discard a valid second source', async () => {
  const calls = [];
  const item = await inspectLink({ url: 'https://example.com/multi', title: 'Multi' }, {
    probe: async (url, opts) => { calls.push([url, opts.timeoutMs]); return url.endsWith('main.mpd') ? { ok: true, info: { url, ext: 'mp4', duration: 120, formats: [{ vcodec: 'h264', acodec: 'aac' }], http_headers: { Origin: 'https://example.com', Authorization: 'secret' } } } : { ok: false, err: 'not supported' }; },
    scan: async () => ({ media: 'https://cdn.example.com/ad', mediaUrls: ['https://cdn.example.com/ad', 'https://cdn.example.com/main.mpd'] })
  });
  assert.equal(item.url, 'https://cdn.example.com/main.mpd');
  assert.deepEqual(item.httpHeaders, { Origin: 'https://example.com' });
  assert.equal(calls.length, 3);
  assert.ok(calls.every(x => x[1] <= 30000));
});

test('extractor retries and scan share a single deadline', async () => {
  let calls = 0, scans = 0;
  const item = await inspectLink({ url: 'https://example.com/slow' }, { timeoutMs: 5,
    probe: async () => { calls++; await new Promise(r => setTimeout(r, 15)); return { ok: false, err: '403' }; },
    scan: async () => { scans++; return null; }
  });
  assert.equal(item, null);
  assert.equal(calls, 1);
  assert.equal(scans, 0);
});

test('playlists without codec metadata are verified using stream inspection', async () => {
  const item = await inspectLink({ url: 'https://example.com/stream' }, {
    probe: async () => ({ ok: true, info: { url: 'https://cdn.example.com/stream.m3u8', ext: 'mp4', formats: [{ url: 'https://cdn.example.com/stream.m3u8' }] } }),
    probeStreams: async () => ({ streams: [{ codec_type: 'audio' }, { codec_type: 'video' }], format: { duration: '30' } })
  });
  assert.ok(item.hasAudio && item.hasVideo);
  assert.equal(item.durationSec, 30);
});

test('unknown codecs are never assumed playable when stream verification fails', async () => {
  const item = await inspectLink({ url: 'https://example.com/unknown' }, {
    probe: async () => ({ ok: true, info: { url: 'https://cdn.example.com/stream.m3u8', ext: 'mp4' } }),
    probeStreams: async () => null
  });
  assert.equal(item, null);
});

test('Mako resolved source uses the authorized UA and referer through registration', async () => {
  const url = 'https://www.mako.co.il/mako-vod-keshet/show/VOD-abc.htm';
  const calls = [];
  const item = await inspectLink({ url, title: 'Episode' }, {
    resolveMako: async () => ({ media: 'https://cdn.akamaized.net/master.m3u8?token=temporary', mediaUrls: ['https://cdn.akamaized.net/master.m3u8?token=temporary'], httpHeaders: { 'User-Agent': 'Ticket-UA', Referer: 'https://www.mako.co.il/' } }),
    probe: async (u, opts) => { calls.push([u, opts]); return { ok: true, info: { url: u, ext: 'mp4', duration: 3000, formats: [{ vcodec: 'h264', acodec: 'aac' }] } }; }
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1].httpHeaders['User-Agent'], 'Ticket-UA');
  assert.equal(item.httpHeaders['User-Agent'], 'Ticket-UA');
  assert.equal(item.referer, 'https://www.mako.co.il/');
  assert.equal(item.page, url);
});

test('request 203: junk social pages are dropped, real post pages are kept, hosts are checked in turn', async () => {
  assert.equal(isJunkCandidate('https://www.facebook.com/Show/videos/123/'), false);
  assert.equal(isJunkCandidate('https://www.facebook.com/Show/wall/'), true);
  assert.equal(isJunkCandidate('https://www.facebook.com/Show/photos/a.1/2/'), true);
  assert.equal(isJunkCandidate('https://www.facebook.com/public/Show/'), true);
  assert.equal(isJunkCandidate('https://www.instagram.com/reel/Cabc/'), false);
  assert.equal(isJunkCandidate('https://www.instagram.com/p/Cabc/'), false);
  assert.equal(isJunkCandidate('https://www.instagram.com/saved/all-posts/'), true);
  assert.equal(isJunkCandidate('https://accountscenter.instagram.com/profiles/1/'), true);
  assert.equal(isJunkCandidate('https://x.com/user'), true);
  assert.equal(isJunkCandidate('https://x.com/user/status/123'), false);
  assert.equal(isJunkCandidate('https://www.tiktok.com/@u/video/123'), false);
  assert.equal(isJunkCandidate('https://www.mako.co.il/mako-vod-keshet/show/VOD-x.htm'), false);

  const mixed = interleaveHosts([
    { url: 'https://www.dailymotion.com/video/x1' }, { url: 'https://www.dailymotion.com/video/x2' },
    { url: 'https://www.dailymotion.com/video/x3' }, { url: 'https://www.mako.co.il/mako-vod-keshet/show/VOD-x.htm' },
    { url: 'https://www.facebook.com/Show/videos/9/' },
  ]);
  assert.deepEqual(mixed.map(c => new URL(c.url).hostname.replace('www.', '')), ['dailymotion.com', 'mako.co.il', 'facebook.com', 'dailymotion.com', 'dailymotion.com']);

  const checked = [];
  const r = await searchWebMedia('ארץ נהדרת', { candidates: [
    { url: 'https://www.facebook.com/Show/wall/', title: 'קיר' },
    { url: 'https://www.dailymotion.com/video/x1', title: 'א' },
    { url: 'https://www.dailymotion.com/video/x2', title: 'ב' },
    { url: 'https://www.mako.co.il/mako-vod-keshet/show/VOD-x.htm', title: 'מאקו' },
  ], inspect: async c => { checked.push(c.url); return c.url.includes('mako') ? { id: 'M1', title: 'פרק', site: 'mako.co.il' } : null; } });
  assert.ok(!checked.some(u => u.includes('facebook.com/Show/wall')), 'the wall page is never checked');
  assert.equal(checked[1], 'https://www.mako.co.il/mako-vod-keshet/show/VOD-x.htm', 'Mako is checked in the first round, not after a flood of one host');
  assert.deepEqual(r.items.map(x => x.id), ['M1']);
});

test('request 203: every stage of one link shares the same deadline', async () => {
  let sniffMs = null;
  const item = await inspectLink({ url: 'https://example.com/episode', title: 'Episode' }, {
    timeoutMs: 12000, browserOn: true, streamlinkOn: false, followRedirect: async u => u,
    probe: async () => ({ ok: false, err: 'unsupported' }),
    scan: async () => null,
    sniff: async (url, o) => { sniffMs = o.timeoutMs; return null; },
  });
  assert.equal(item, null);
  assert.ok(sniffMs !== null && sniffMs <= 12000 && sniffMs > 1000, 'browser rescue got only the time left of this link, got ' + sniffMs);
});

test('request 214: Hidabroot kids own search supplies the film the engines missed', async () => {
  const asks = [];
  const fetchImpl = async (url, opts) => {
    const q = new URLSearchParams(String(opts.body)).get('q'); asks.push(q);
    const items = q === 'בין הזמנים' ? [
      { link: 'https://kids.hidabroot.org/movie/27067', title: 'חבורת תרי"ג | מופע בין הזמנים 4', content: 'המופע המלא' },
      { link: 'https://kids.hidabroot.org/movie/13080', title: 'חבורת תרי"ג | מופע בין הזמנים 2', content: '' },
    ] : q === 'חבורת' ? [
      { link: 'https://kids.hidabroot.org/movie/27435', title: 'חבורת הזהב | הזהירות בדרכים', content: '' },
    ] : [];
    return { ok: true, json: async () => ({ data: { items } }) };
  };
  const c = await kidsHidabrootCandidates('חבורת תריג מופע בין הזמנים', { fetchImpl });
  assert.ok(asks.includes('בין הזמנים'), 'the word pair their search answers is asked');
  assert.deepEqual(c.map(x => x.url), ['https://kids.hidabroot.org/movie/27067', 'https://kids.hidabroot.org/movie/13080']);
  assert.equal(c[0].source, 'hidabroot-kids');
  assert.equal(c[0].boost, 1);
});

test('request 214: a Hidabroot kids film page is answered from its own player file, without probing the page', async () => {
  const probed = [];
  const item = await inspectLink({ url: 'https://kids.hidabroot.org/movie/27067', title: 'חבורת תריג מופע בין הזמנים' }, {
    timeoutMs: 20000, browserOn: false, streamlinkOn: false, followRedirect: async u => u,
    scan: async () => ({ media: 'https://kids.hidabroot.org/movies/item/27067?nd_pv=1', title: 'חבורת תרי"ג | מופע בין הזמנים 4' }),
    probeStreams: async () => ({ streams: [{ codec_type: 'video' }, { codec_type: 'audio' }], format: { duration: '6420' } }),
    probe: async url => { probed.push(url); return { ok: false, err: 'must not be needed' }; },
  });
  assert.deepEqual(probed, [], 'the page is never probed for 15 s');
  assert.equal(item.url, 'https://kids.hidabroot.org/movies/item/27067?nd_pv=1');
  assert.equal(item.page, 'https://kids.hidabroot.org/movie/27067');
  assert.equal(item.site, 'kids.hidabroot.org');
  assert.ok(item.hasVideo && item.hasAudio);
  assert.equal(item.durationSec, 6420);
});

test('request 214: a direct mp4 found in a page is verified by ffprobe instead of probing the file', async () => {
  const probed = [];
  const item = await inspectLink({ url: 'https://example.com/watch', title: 'Episode' }, {
    timeoutMs: 20000, browserOn: false, streamlinkOn: false, followRedirect: async u => u,
    probe: async url => { probed.push(url); return { ok: false, err: 'unsupported' }; },
    scan: async () => ({ media: 'https://cdn.example.com/episode.mp4', title: 'Episode' }),
    probeStreams: async () => ({ streams: [{ codec_type: 'audio' }], format: { duration: '300' } }),
  });
  assert.deepEqual(probed, ['https://example.com/watch'], 'only the page is probed, never the file');
  assert.equal(item.url, 'https://cdn.example.com/episode.mp4');
  assert.ok(item.hasAudio && !item.hasVideo);
  assert.equal(item.durationSec, 300);
});

test('request 214: relevance matching ignores the quotes in תרי"ג, and a home page is junk unless live was asked', () => {
  const r = relevanceOrder([
    { url: 'https://blog.example.com/post', title: 'מופע בין הזמנים עם להקה אחרת', snippet: 'מופע בין הזמנים' },
    { url: 'https://kids.hidabroot.org/movie/27067', title: 'חבורת תרי"ג | מופע בין הזמנים 4', snippet: '', source: 'hidabroot-kids', boost: 1 },
  ], 'חבורת תריג מופע בין הזמנים');
  assert.equal(r[0].url, 'https://kids.hidabroot.org/movie/27067');
  assert.equal(isJunkCandidate('https://www.iccjer.co.il'), true);
  assert.equal(isJunkCandidate('https://kids.hidabroot.org'), true);
  assert.equal(isJunkCandidate('https://radio.example.com/', 'שידור חי ברדיו'), false);
});

test('a block page, "index" or a bare file name gives way to the search title', async () => {
  const { pickTitle } = await import('./web-media.js');
  assert.equal(pickTitle('Radware Block Page', 'תוכנית מאקו'), 'תוכנית מאקו');
  assert.equal(pickTitle('index 2026-11-23 17:08', 'הישרדות פרק 11'), 'הישרדות פרק 11');
  assert.equal(pickTitle('master.m3u8', 'פרק 3'), 'פרק 3');
  assert.equal(pickTitle('שיעור הרב', 'אחר'), 'שיעור הרב');
});
