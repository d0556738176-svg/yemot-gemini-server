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

test('a cut in the middle is finished by the next try, no file stays in the side folder', async () => {
  const files = {};
  for (let i = 0; i < 4; i++) files['/11/3/2/00' + i + '.wav'] = 'f' + i;
  const store = {}; let moves = 0, cutAt = 2;
  const io = {
    list: async d => { const p = d.replace('ivr2:', '') + '/'; return Object.keys(files).filter(f => f.startsWith(p)).map(f => f.slice(p.length)); },
    move: async (a, b) => { a = a.replace('ivr2:', ''); b = b.replace('ivr2:', ''); if (++moves === cutAt) throw new Error('fetch failed'); if (!(a in files)) throw new Error('missing ' + a); files[b] = files[a]; delete files[a]; },
    readJson: async () => store.idx ? JSON.parse(JSON.stringify(store.idx)) : null,
    writeJson: async (_p, v) => { store.idx = JSON.parse(JSON.stringify(v)); },
  };
  store.idx = { next: 4, items: {} };
  for (let i = 0; i < 4; i++) store.idx.items['v' + i] = { dir: '/11/3/2', file: '00' + i, published: '2026-12-0' + (4 - i) + 'T10:00:00Z' };
  await assert.rejects(sortMusicByDate(io, 'T3'));
  cutAt = -1;
  await sortMusicByDate(io, 'T3');
  assert.deepEqual(Object.keys(files).sort(), ['/11/3/2/000.wav', '/11/3/2/001.wav', '/11/3/2/002.wav', '/11/3/2/003.wav']);
  assert.deepEqual(Object.keys(files).sort().map(k => files[k]), ['f3', 'f2', 'f1', 'f0']);
});

test('9.12: a song that arrives late takes its place by date; only the files that change are moved', async () => {
  const files = { '/11/3/1/000.wav': 'd1', '/11/3/1/001.wav': 'd3', '/11/3/1/002.wav': 'd4', '/11/3/1/003.wav': 'd2-late' };
  const store = {}; let moves = 0;
  const io = {
    list: async d => { const p = d.replace('ivr2:', '') + '/'; return Object.keys(files).filter(f => f.startsWith(p)).map(f => f.slice(p.length)); },
    move: async (a, b) => { moves++; a = a.replace('ivr2:', ''); b = b.replace('ivr2:', ''); files[b] = files[a]; delete files[a]; },
    readJson: async () => store.idx ? JSON.parse(JSON.stringify(store.idx)) : null,
    writeJson: async (_p, v) => { store.idx = JSON.parse(JSON.stringify(v)); },
  };
  store.idx = { next: 4, moves: ['by-date-8.12'], items: {
    a: { dir: '/11/3/1', file: '000', published: '2026-12-01T10:00:00Z' },
    c: { dir: '/11/3/1', file: '001', published: '2026-12-03T10:00:00Z' },
    d: { dir: '/11/3/1', file: '002', published: '2026-12-04T10:00:00Z' },
    b: { dir: '/11/3/1', file: '003', published: '2026-12-02T10:00:00Z' } } };
  await sortMusicByDate(io, '3');
  assert.deepEqual(Object.entries(files).sort().map(([k, v]) => k.split('/').pop() + ':' + v), ['000.wav:d1', '001.wav:d2-late', '002.wav:d3', '003.wav:d4']);
  assert.equal(moves, 6); // 3 files out to the side folder and back; 000 untouched
  assert.equal(store.idx.next, 4);
  moves = 0; assert.equal(await sortMusicByDate(io, '3'), 0); assert.equal(moves, 0);
});
