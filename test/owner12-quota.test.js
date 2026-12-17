import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { geminiQuota } from '../tools/owner12-quota.mjs';

const id = (m, k) => createHash('sha256').update(m + '|' + k).digest('hex').slice(0, 12);
test('quota: keys fully used, partly used and fresh (counts only)', () => {
  const used = new Set([id('a', 'k1'), id('b', 'k1'), id('a', 'k2')]);
  const q = geminiQuota(['k1', 'k2', 'k3'], ['a', 'b'], used);
  assert.deepEqual({ ...q, perModel: undefined }, { keys: 3, models: 2, allUsed: 1, partlyUsed: 1, fresh: 1, perModel: undefined });
  assert.ok(!JSON.stringify(q).includes('k1'));
});
