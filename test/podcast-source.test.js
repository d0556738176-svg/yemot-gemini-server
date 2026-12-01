import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePodcastRss, durationSecOf, readPodcasts, episodeId } from '../podcast-source.js';

const RSS = `<rss><channel><title>אחד ביום</title>
<item><title><![CDATA[הדור הבא של מלחמות הסייבר]]></title><pubDate>Tue, 01 Dec 2026 03:00:00 GMT</pubDate><guid isPermaLink="false">abc-1</guid><enclosure url="https://traffic.omny.fm/d/clips/x/y/z/audio.mp3?a=1&amp;b=2" type="audio/mpeg" length="1"/><itunes:duration>00:29:10</itunes:duration></item>
<item><title>לא היה כלום?</title><pubDate>Mon, 30 Nov 2026 03:00:00 GMT</pubDate><guid>abc-0</guid><enclosure url="https://traffic.omny.fm/old.mp3" type="audio/mpeg"/><itunes:duration>1800</itunes:duration></item>
<item><title>no audio</title><pubDate>Mon, 30 Nov 2026 03:00:00 GMT</pubDate></item>
</channel></rss>`;

test('podcast feed: episodes with their audio file, newest first (N12, owner 1.12)', () => {
  const e = parsePodcastRss(RSS);
  assert.equal(e.length, 2);
  assert.equal(e[0].title, 'הדור הבא של מלחמות הסייבר');
  assert.equal(e[0].url, 'https://traffic.omny.fm/d/clips/x/y/z/audio.mp3?a=1&b=2');
  assert.equal(e[0].durationSec, 1750);
  assert.equal(e[1].durationSec, 1800);
  assert.equal(durationSecOf('1:02:03'), 3723);
});

test('podcast feed: the address is asked from Apple, and an episode taken once is not taken again', async () => {
  const fetch = async u => u.startsWith('https://itunes.apple.com/lookup')
    ? { ok: true, json: async () => ({ results: [{ feedUrl: 'http://www.omnycontent.com/d/playlist/a/b/c/podcast.rss' }] }) }
    : (assert.equal(u, 'https://www.omnycontent.com/d/playlist/a/b/c/podcast.rss'), { ok: true, text: async () => RSS });
  const st = { seen: { [episodeId('12', 'abc-0')]: 'done' }, queue: {} };
  const got = await readPodcasts({ key: '12', title: 'חדשות 12', appleIds: ['1553686409'] }, st, { fetch }, Date.now());
  assert.equal(got.items.length, 1);
  assert.equal(got.items[0].title, 'הדור הבא של מלחמות הסייבר');
  await assert.rejects(readPodcasts({ key: '12', appleIds: [] }, st, { fetch }, Date.now()), /not found/);
});
