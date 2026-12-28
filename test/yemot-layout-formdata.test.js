import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapRequest } from '../yemot-layout.js';

// 28.12 (request 265): a multipart upload to Yemot failed with "parameter 2 is not of type Blob"
// because string fields were appended with an undefined file name.
test('mapRequest keeps a multipart body with string fields and a file part', async () => {
  const F = new FormData();
  F.append('token', 't'); F.append('path', 'ivr2:/11/1/1');
  F.append('qqfile', new Blob(['abc']), 'x.wav');
  const { init } = mapRequest('https://www.call2all.co.il/ym/api/UploadFile', { method: 'POST', body: F });
  const got = [...init.body.entries()];
  assert.equal(got.length, 3);
  assert.equal(got[2][1].name, 'x.wav');
});
