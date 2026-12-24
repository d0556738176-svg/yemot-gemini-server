import test from 'node:test';
import assert from 'node:assert/strict';
import { topicFiles, agoText, createNews14 } from '../news14.js';

test('ext 14: the files of an extension 11 topic, newest first, with title/channel/age', () => {
  const idx = { items: { a: { dir: '/11/1/1', file: '001', title: 'ישן' }, b: { dir: '/11/1/1', file: '007', title: 'חדש', chTitle: 'כאן', published: new Date(Date.now() - 3 * 3600e3).toISOString() } } };
  const f = topicFiles(idx, '/11/1/1');
  assert.deepEqual(f.map(x => x.path), ['/11/1/1/007', '/11/1/1/001']);
  assert.equal(agoText(f[0].published), 'לפני 3 שעות');
});

test('ext 14: plays extension 11 files through the API (no ads), one after another', async () => {
  const N = { TOPICS: { '1': { title: 'חדשות', menuTitle: 'חדשות אונליין' } }, menuTopics: () => ['1'], childTopics: () => ['1'], topicDir: () => '/11/1/1',
    readIndexForLookup: async () => ({ items: { a: { dir: '/11/1/1', file: '002', title: 'ב' }, b: { dir: '/11/1/1', file: '003', title: 'ג' } } }) };
  const answers = ['1', '1', 'None', 'None', '*'], plays = []; let folder = null;
  const call = { read: async items => { const f = items.find(x => x.type === 'file'); if (f) plays.push(f.data); return answers.shift() ?? '*'; }, go_to_folder: p => { folder = p; } };
  await createNews14({ N, io: {} })(call);
  assert.deepEqual(plays, ['/11/1/1/003', '/11/1/1/002']); assert.equal(folder, '/');
});
