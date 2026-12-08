import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeTitle } from '../music-sources.js';
test('hamenagen titles lose numeric entities', () => {
  assert.equal(decodeTitle('אברהם פריד &#8211; יהי רצון &#124; Avraham &amp; co'), 'אברהם פריד – יהי רצון | Avraham & co');
});
