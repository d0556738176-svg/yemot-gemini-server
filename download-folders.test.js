import test from 'node:test';
import assert from 'node:assert/strict';
import { nextFolder, countSaved, FOLDER_LIMIT } from './download-folders.js';
test('a full folder continues in the next numbered folder', async () => {
  let data = null; const io = { readJson: async () => data, writeJson: async (_, d) => { data = d; } };
  assert.equal(await nextFolder('audio', io), 'ivr2:/אודיו');
  data = { audio: { n: 1, count: FOLDER_LIMIT } };
  assert.equal(await nextFolder('audio', io), 'ivr2:/אודיו 2'); // 24.12: "אודיו 2" (an existing "אודיו_2" keeps its name)
  await countSaved('audio', io);
  assert.deepEqual({ n: data.audio.n, count: data.audio.count }, { n: 2, count: 1 });
  assert.equal(await nextFolder('video', io), 'ivr2:/וידאו');
});

test('the real file count in Yemot decides when a new folder opens', async () => {
  const { nextFolder } = await import('./download-folders.js');
  let saved = { audio: { n: 1, count: 30 } };
  const io = { readJson: async () => saved, writeJson: async (_, d) => { saved = d; } };
  const real = { 'ivr2:/אודיו': 2900, 'ivr2:/אודיו_2': 12 };
  assert.equal(await nextFolder('audio', { ...io, countFiles: async p => real[p] ?? 0 }), 'ivr2:/אודיו_2');
  assert.deepEqual({ n: saved.audio.n, count: saved.audio.count }, { n: 2, count: 12 });
  assert.equal(await nextFolder('audio', { ...io, countFiles: async () => null }), 'ivr2:/אודיו_2', 'Yemot not answering: the saved counter');
});

test('6.12: extension 11 downloads have their own top-level folder ivr2:/חדשים', async () => {
  const { nextFolder } = await import('./download-folders.js');
  const mem = {}; const io = { readJson: async k => mem[k] || null, writeJson: async (k, v) => { mem[k] = v; } };
  assert.equal(await nextFolder('news', io), 'ivr2:/חדשים');
  assert.equal(await nextFolder('news', { ...io, countFiles: async p => (p === 'ivr2:/חדשים' ? 2500 : 0) }), 'ivr2:/חדשים 2');
});

test('24.12: own folders for all the sites and the chosen, sound and video; at 2,500 files the next one opens; an old "_2" folder keeps its name', async () => {
  const { nextFolder } = await import('./download-folders.js');
  const mem = {}; const io = { readJson: async k => mem[k] || null, writeJson: async (k, v) => { mem[k] = v; } };
  assert.equal(await nextFolder('web', io), 'ivr2:/כל האתרים אודיו');
  assert.equal(await nextFolder('web-video', io), 'ivr2:/כל האתרים וידאו');
  assert.equal(await nextFolder('chosen', io), 'ivr2:/הנבחרים אודיו');
  assert.equal(await nextFolder('chosen-video', io), 'ivr2:/הנבחרים וידאו');
  assert.equal(await nextFolder('web', { ...io, countFiles: async p => (p === 'ivr2:/כל האתרים אודיו' ? 2500 : 0) }), 'ivr2:/כל האתרים אודיו 2');
  const counts = { 'ivr2:/וידאו': 2950, 'ivr2:/וידאו_2': 40 };
  assert.equal(await nextFolder('video', { ...io, countFiles: async p => counts[p] ?? 0 }), 'ivr2:/וידאו_2');
});
