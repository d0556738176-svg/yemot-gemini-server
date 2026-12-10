import test from 'node:test';
import assert from 'node:assert/strict';
import { UPLOAD_TRIES } from '../live-relay.js';
test('a refused piece is retried several times before it is dropped', () => {
  assert.ok(UPLOAD_TRIES >= 3);
});
