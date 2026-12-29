import test from 'node:test';
import assert from 'node:assert/strict';
import { removeTitles } from '../ext-titles.js';
test('29.12: only the title line goes; Yemot folders and data are not opened; a bad write is put back', async () => {
  const dirs = { '/': ['1', '11', 'Hash', 'Log', 'ai_memory'], '/11': ['אודיו יוטיוב'], '/1': ['abcdef12'] };
  const ini = { '/1': 'type=api\r\ntitle=עוזר\r\napi_link=x', '/11': 'title=הורדה\ntype=api\nplaylist_title=keep\n', '/Hash': 'type=system_sharing\n', '/11/אודיו יוטיוב': 'title=אודיו\next_folder=yes\n' };
  const opened = [], titles = {}; const p = x => x.slice(5).replace(/\/ext\.ini$/, '');
  const io = { dir: async x => { opened.push(p(x)); return { responseStatus: 'OK', dirs: (dirs[p(x)] || []).map(name => ({ name })) }; }, read: async w => ini[p(w)] ?? null, write: async (w, c) => { ini[p(w)] = c; }, backup: async t => Object.assign(titles, t) };
  const r = await removeTitles(io, {});
  assert.deepEqual(r.removed.sort(), ['/1', '/11', '/11/אודיו יוטיוב']); assert.equal(r.failed.length, 0);
  assert.equal(ini['/1'], 'type=api\r\napi_link=x'); assert.equal(ini['/11'], 'type=api\nplaylist_title=keep\n'); assert.equal(titles['/1'], 'עוזר');
  assert.ok(!opened.some(x => /Log|ai_memory|abcdef/.test(x)));
  ini['/1'] = 'type=api\ntitle=ב\n'; const w = io.write; let first = true;
  io.write = async (a, c) => { if (first) { first = false; return w(a, 'broken=1'); } return w(a, c); };
  const r2 = await removeTitles(io, {}); assert.equal(r2.failed.length, 1); assert.equal(ini['/1'], 'type=api\ntitle=ב\n');
});
