import test from 'node:test';
import assert from 'node:assert/strict';
process.env.YEMOT_LAYOUT = 'v2';
const { mapRequest, noTitle } = await import('../yemot-layout.js');
const API = 'https://www.call2all.co.il/ym/api/';
test('29.12: no title reaches Yemot, everything else does', () => {
  const u = new URL(mapRequest(API + 'UpdateExtension?' + new URLSearchParams({ token: 'x', path: 'ivr2:/15', type: 'api', title: 'הורדה' })).input);
  assert.equal(u.searchParams.get('title'), null); assert.equal(u.searchParams.get('type'), 'api'); assert.equal(u.searchParams.get('path'), 'ivr2:/11');
  const f = new URL(mapRequest(API + 'UpdateExtension?' + new URLSearchParams({ token: 'x', path: 'ivr2:/15/a', title: 'a' })).input);
  assert.equal(f.searchParams.get('ext_folder'), 'yes');
  const b = mapRequest(API + 'UploadTextFile', { method: 'POST', body: new URLSearchParams({ token: 'x', what: 'ivr2:/11/ext.ini', contents: 'type=menu\ntitle=ערוצים\ngo_to_folder=/11/1\n' }) }).init.body;
  assert.equal(b.get('contents'), 'type=menu\ngo_to_folder=/5/1\n');
  const other = mapRequest(API + 'UploadTextFile', { method: 'POST', body: new URLSearchParams({ token: 'x', what: 'ivr2:/2/a.txt', contents: 'title=שיר' }) }).init.body;
  assert.equal(other.get('contents'), 'title=שיר');
  assert.equal(noTitle('title=א\r\ntype=api'), 'type=api');
});
