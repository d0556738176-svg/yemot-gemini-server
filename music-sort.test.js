import test from 'node:test';
import assert from 'node:assert/strict';
import { sortMusicByDate, TOPICS } from './news-ext11.js';

test('music folder is renumbered oldest=lowest, newest=highest, once', async () => {
  const files = { '/11/3/1/000.wav': 'new', '/11/3/1/001.wav': 'old', '/11/3/1/002.wav': 'mid' };
  const store = {};
  const io = {
    list: async d => Object.keys(files).filter(f => f.startsWith(d.replace('ivr2:', '') + '/')).map(f => f.split('/').pop()),
    move: async (a, b) => { a = a.replace('ivr2:', ''); b = b.replace('ivr2:', ''); if (!(a in files)) throw new Error('missing ' + a); files[b] = files[a]; delete files[a]; },
    readJson: async () => store.idx ? JSON.parse(JSON.stringify(store.idx)) : null,
    writeJson: async (_p, v) => { store.idx = JSON.parse(JSON.stringify(v)); },
  };
  store.idx = { next: 3, items: {
    a: { dir: '/11/3/1', file: '000', published: '2026-12-08T10:00:00Z' },
    b: { dir: '/11/3/1', file: '001', published: '2026-12-01T10:00:00Z' },
    c: { dir: '/11/3/1', file: '002', published: '2026-12-05T10:00:00Z' } } };
  const n = await sortMusicByDate(io, '3');
  assert.equal(n, 3);
  assert.deepEqual(Object.entries(files).sort().map(([k, v]) => k.split('/').pop() + ':' + v), ['000.wav:old', '001.wav:mid', '002.wav:new']);
  assert.equal(store.idx.items.a.file, '002'); assert.equal(store.idx.items.b.file, '000');
  assert.equal(store.idx.next, 3);
  assert.equal(await sortMusicByDate(io, '3'), 0);
});
