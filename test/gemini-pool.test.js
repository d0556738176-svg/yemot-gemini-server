import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

test('pool: a used-up day, a full minute and a working pair', async () => {
  // fake Gemini: key A is used up for the day, key B's minute is full, key C answers
  const seen = [];
  const up = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => {
    const key = req.headers.authorization.split(' ')[1], model = JSON.parse(b).model; seen.push(key + ':' + model);
    if (key === 'kA') { res.writeHead(429); return res.end('Generate content requests per day limit exceeded'); }
    if (key === 'kB') { res.writeHead(429); return res.end('requests per minute limit exceeded'); }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: 'hi ' + model } }] }));
  }); }).listen(0);
  await new Promise(r => up.once('listening', r));
  process.env.GEMINI_POOL_UPSTREAM = 'http://127.0.0.1:' + up.address().port + '/c';
  const { Pool, startPool, pairId, refusalKind } = await import('../tools/gemini-pool.mjs?' + Date.now());
  const dayUsed = [];
  const pool = new Pool({ keys: ['kA', 'kB', 'kC'], models: ['m1'], onDayUsed: id => dayUsed.push(id) });
  const srv = startPool(0, pool, () => {}); await new Promise(r => srv.once('listening', r));
  const r = await fetch('http://127.0.0.1:' + srv.address().port + '/v1/chat/completions', { method: 'POST', body: JSON.stringify({ model: 'auto', messages: [] }) });
  assert.equal(r.status, 200); assert.match(await r.text(), /hi m1/);
  assert.deepEqual(dayUsed, [pairId('m1', 'kA')]);
  assert.ok(pool.rest.get('m1|kB') > Date.now());
  // the next call goes straight to the working key
  seen.length = 0;
  await (await fetch('http://127.0.0.1:' + srv.address().port + '/v1/chat/completions', { method: 'POST', body: '{"messages":[]}' })).text();
  assert.deepEqual(seen, ['kC:m1']);
  assert.equal(refusalKind(503, ''), 'busy'); assert.equal(refusalKind(429, 'PerDay'), 'day');
  srv.close(); up.close();
});

test('pool: when every pair is used up for the day it says so at once', async () => {
  const { Pool, pairId } = await import('../tools/gemini-pool.mjs');
  const pool = new Pool({ keys: ['k'], models: ['m'], used: new Set([pairId('m', 'k')]) });
  assert.deepEqual(pool.pick(), { done: true });
});

test('pool: tool-call thought signatures go back to Gemini', async () => {
  const { withSignatures, keepSignatures, SKIP_SIG } = await import('../tools/gemini-pool.mjs');
  const sigs = new Map();
  keepSignatures('data: {"choices":[{"delta":{"tool_calls":[{"id":"c1","extra_content":{"google":{"thought_signature":"S1"}}}]}}]}\n', sigs);
  const b = withSignatures({ messages: [{ role: 'user', content: 'x' }, { role: 'assistant', tool_calls: [{ id: 'c1' }, { id: 'c2' }] }] }, sigs);
  assert.equal(b.messages[1].tool_calls[0].extra_content.google.thought_signature, 'S1');
  assert.equal(b.messages[1].tool_calls[1].extra_content.google.thought_signature, SKIP_SIG);
  assert.equal(b.messages[0].content, 'x');
});

test('two busy answers rest the whole model, so the next model works (18.12)', async () => {
  const { Pool } = await import('../tools/gemini-pool.mjs');
  let t = 0; const p = new Pool({ keys: ['a', 'b', 'c'], models: ['m1', 'm2'], now: () => t });
  let x = p.pick().pair; assert.equal(x.m, 'm1'); p.note(x, 'busy');
  x = p.pick().pair; assert.equal(x.m, 'm1'); p.note(x, 'busy');
  x = p.pick().pair; assert.equal(x.m, 'm2', 'after two busy answers the next model is used');
  t = 91000; x = p.pick().pair; assert.equal(x.m, 'm1', 'the model is back after 90 s');
});
