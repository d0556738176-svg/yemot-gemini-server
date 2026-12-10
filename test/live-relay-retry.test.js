import test from 'node:test';
import assert from 'node:assert/strict';
import { UPLOAD_TRIES, UPLOAD_GIVE_UP_MS } from '../live-relay.js';
test('a refused piece is retried several times before it is dropped', () => {
  assert.ok(UPLOAD_TRIES >= 3);
});
test('a piece is kept for minutes while Yemot refuses, not dropped after 30 seconds', () => {
  assert.ok(UPLOAD_GIVE_UP_MS >= 5 * 60 * 1000);
});
