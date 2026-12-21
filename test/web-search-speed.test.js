// 10.12 (owner: extension 2, search in all the sites "searches and finds nothing
// in time"): the search stops once enough is found, and when the caller asks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { searchWebMedia } from '../web-media.js';
import { searchProgressText, mergeResults } from '../branch2-web-flow.js';

const cands = Array.from({ length: 30 }, (_, i) => ({ url: 'https://site' + i + '.example/v' + i, title: 't' + i }));
const slowFind = ms => async c => { await new Promise(r => setTimeout(r, ms)); return { id: c.url, title: c.title, site: 'x' }; };

test('stops by itself once enough recordings are found', async () => {
  const t = Date.now();
  const r = await searchWebMedia('q', { candidates: cands, inspect: slowFind(40), enough: 8, enoughAfterMs: 50, budgetMs: 60000 });
  assert.ok(r.items.length >= 8 && r.items.length < 30, String(r.items.length));
  assert.ok(Date.now() - t < 2000);
});

test('stops when the caller asks for what was found so far', async () => {
  let stop = false; setTimeout(() => { stop = true; }, 120);
  const r = await searchWebMedia('q', { candidates: cands, inspect: slowFind(50), enough: 99, shouldStop: () => stop });
  assert.ok(r.items.length > 0 && r.items.length < 30);
});

test('progress counts only site results and says the search is not stopped early (owner 200)', () => {
  assert.match(searchProgressText({}, 'חבורת תריג', true), /קודם יושמעו התוצאות מהאתרים השונים, ורק אם לא יימצאו תוצאות מהאתרים יושמעו תוצאות מיוטיוב/);
  assert.match(searchProgressText({ stage: 'checking', total: 29, done: 10, found: 1, yt: 6 }, 'q', false), /נמצאו עד עכשיו 1 תוצאות מהאתרים/);
});

test('YouTube results are a fallback only, read when the sites gave nothing (owner 192/200)', () => {
  const m = mergeResults({ items: [{ id: 'w1', title: 'מהאתר', site: 'hidabroot.org' }], youtube: [{ url: 'https://www.youtube.com/watch?v=abcdefghijk', title: 'חבורת תרי"ג - פרק 1' }] });
  assert.deepEqual(m.map(x => x.site), ['hidabroot.org']);
  const fb = mergeResults({ items: [], youtube: [{ url: 'https://www.youtube.com/watch?v=abcdefghijk', title: 'חבורת תרי"ג - פרק 1' }] });
  assert.deepEqual(fb.map(x => x.site), ['youtube.com']);
});
