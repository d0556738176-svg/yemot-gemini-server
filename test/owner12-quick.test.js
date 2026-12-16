import test from 'node:test';
import assert from 'node:assert/strict';
import { quickAnswer, answerText } from '../tools/owner12-quick.mjs';
import { pairId } from '../tools/gemini-pool.mjs';

test('quick answer: a used-up key is skipped, a full minute moves on, the first answer wins', async () => {
  const calls = [], dayUsed = [];
  const fetchImpl = async (url, o) => {
    const k = o.headers['x-goog-api-key']; calls.push(k + '@' + url.split('/').pop());
    if (k === 'kA') return new Response('requests per day limit exceeded', { status: 429 });
    if (k === 'kB') return new Response('per minute', { status: 429 });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'חשבתי', thought: true }, { text: 'פריז היא בירת צרפת.' }] } }] }), { status: 200 });
  };
  const r = await quickAnswer({ keys: ['kA', 'kB', 'kC'], models: ['m1'], question: 'מה בירת צרפת?', fetchImpl, onDayUsed: id => dayUsed.push(id) });
  assert.equal(r.text, 'פריז היא בירת צרפת.'); assert.equal(r.model, 'm1');
  assert.deepEqual(dayUsed, [pairId('m1', 'kA')]);
  const again = await quickAnswer({ keys: ['kA'], models: ['m1'], used: new Set([pairId('m1', 'kA')]), question: 'x', fetchImpl });
  assert.equal(again, null);
  assert.equal(answerText({}), '');
});
