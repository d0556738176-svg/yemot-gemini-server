import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMakoRss, readMako, makoId } from '../mako-source.js';
const RSS = `<rss><channel><item><title>טראמפ על השיחה עם איזנקוט</title><description>הנשיא התייחס • השיחה נמשכה 27 דקות<p><img src='x.jpg'/></p></description><link>https://www.mako.co.il/news-world/a.htm</link><pubDate>Tue, 01 Dec 2026 16:00:00 +0200</pubDate><guid>de32VgnVCM1</guid><shortDescription>הנשיא התייחס • השיחה נמשכה 27 דקות</shortDescription></item>
<item><title>צ׳יצ׳ולינה: כוכבת הפורנו לשעבר</title><pubDate>Tue, 01 Dec 2026 15:00:00 +0200</pubDate><guid>bad1</guid><shortDescription>x</shortDescription></item></channel></rss>`;
test('N12 site news: headline and summary read aloud, unsuitable items skipped (owner, 1.12)', async () => {
  const e = parseMakoRss(RSS);
  assert.equal(e[0].summary, 'הנשיא התייחס. השיחה נמשכה 27 דקות');
  const st = { seen: {}, queue: {} };
  const got = await readMako({ key: '12', title: 'חדשות 12', feeds: ['https://rcs.mako.co.il/rss/news-world.xml'] }, st, { fetch: async () => ({ ok: true, text: async () => RSS }) }, Date.now());
  assert.equal(got.items.length, 1);
  assert.match(got.items[0].text, /^חדשות שתים עשרה\. טראמפ על השיחה עם איזנקוט\. הנשיא/);
  assert.equal(st.seen[makoId('bad1')], 'unsuitable');
});
