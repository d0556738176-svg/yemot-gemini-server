import test from 'node:test';
import assert from 'node:assert/strict';
import * as N from '../news-ext11.js';
import { nextFolder } from '../download-folders.js';
import { historyPath } from '../branch2-search-history.js';
import { backoffMs } from '../chosen-copies.js';

test('9.12: extension 11 menus are Yemot menus; 11/3 says the two music parts; 0 goes back', () => {
  const m = Object.fromEntries(N.nativeMenuLayout().map(x => [x.dir, x]));
  assert.match(m['/11'].ini, /^type=menu$/m);
  assert.match(m['/11/0'].ini, /go_to_folder=\/$/m);
  assert.match(m['/11/3'].ini, /^type=menu$/m);
  assert.match(m['/11/3'].text, /לחדשות המוזיקה מאתר המנגן הקישו 1\. לסינגלים וקליפים פרוג הקישו 2/);
  assert.match(m['/11/3/0'].ini, /go_to_folder=\/11$/m);
  assert.match(m['/11/1'].ini, /go_to_folder=\/11\/1\/1$/m);
  for (const x of N.nativeMenuLayout()) assert.doesNotMatch(x.ini, /type=api/);
});
test('9.12: extension 2 keys 7-9 go to the folder הנבחרים, with their own search list', async () => {
  assert.equal(await nextFolder('chosen', { readJson: async () => null }), 'ivr2:/הנבחרים אודיו'); // 24.12: sound and video apart
  assert.equal(historyPath('0501234567', 'chosen'), 'ivr2:/2/youtubejobs/history/chosen-0501234567.json');
  assert.equal(historyPath('0501234567'), 'ivr2:/2/youtubejobs/history/0501234567.json');
  assert.equal(backoffMs(1), 15 * 60e3); assert.equal(backoffMs(20), 6 * 3600e3);
});
