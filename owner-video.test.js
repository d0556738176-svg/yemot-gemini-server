import test from 'node:test';
import assert from 'node:assert/strict';
import { ownerTokenOk } from './owner-video.js';
test('owner video link needs the owner token', () => {
  assert.equal(ownerTokenOk(''), false);
  assert.equal(ownerTokenOk('abc'), false);
});
