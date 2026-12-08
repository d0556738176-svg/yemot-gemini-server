import test from 'node:test';
import assert from 'node:assert/strict';
import { canDetach } from './tv-recorder.js';
test('recorders run as their own unit only when allowed (off switch honoured)', () => {
  const old = process.env.TV_REC_DETACH; process.env.TV_REC_DETACH = 'off';
  assert.equal(canDetach(), false);
  if (old === undefined) delete process.env.TV_REC_DETACH; else process.env.TV_REC_DETACH = old;
});
