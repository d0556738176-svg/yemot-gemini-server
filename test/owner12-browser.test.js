import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { owner12Flow, browserAsk, browserAnswer } from '../owner12-flow.js';
const id = 'a'.repeat(64);
function run(answers, ask = { id, code: '4821' }) {
  const said = [], given = [];
  const call = { read: async (items, m, o) => { said.push(items[0].data); if (o?.sec_wait === 1) return 'None'; if (!answers.length) { const e = new Error('h'); e.hangup = true; throw e; } return answers.shift(); } };
  return owner12Flow(call, { items: t => [{ type: 'text', data: t }], isHangup: e => !!e?.hangup, log() {}, requests: async () => [], browserAsk: async () => ask, browserAnswer: async (i, ok) => { given.push([i, ok]); return true; } }).then(r => ({ r, said, given }));
}
test('he hears the number and only a 1 approves', async () => {
  const a = await run(['1', '*']); assert.match(a.said[0], /4, 8, 2, 1/); assert.deepEqual(a.given, [[id, true]]); assert.deepEqual(a.r, { exit: true });
  assert.deepEqual((await run(['2', '*'])).given, [[id, false]]);
  for (const k of [['*', '*'], ['None', 'None', 'None', '*'], []]) assert.deepEqual((await run(k)).given, []);
  assert.match((await run(['*'], null)).said[0], /שלום דוד/);
});
test('the answer file: only for the request that was heard, in time', async () => {
  const d = mkdtempSync('/tmp/oa-'); assert.equal(await browserAsk(d), null);
  writeFileSync(d + '/browser-ask.json', JSON.stringify({ id, code: '4821', at: 1000 }));
  assert.equal((await browserAsk(d, 2000)).code, '4821'); assert.equal(await browserAsk(d, 1e6), null);
  assert.equal(await browserAnswer('b'.repeat(64), true, d, 2000), false);
  assert.equal(await browserAnswer(id, true, d, 2000), true);
  assert.deepEqual(JSON.parse(readFileSync(d + '/browser-ok.json', 'utf8')), { id, ok: true, at: 2000 });
});
