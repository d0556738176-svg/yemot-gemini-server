import test from 'node:test';
import assert from 'node:assert/strict';
import { pickGeminiModels, pickDeepseekModel, classifyFailure, pendingIds, markEngine, engineNote, GEMINI_DEFAULT } from '../owner12-backup.js';
import { composeReport } from '../morning-report.js';

test('the best free Gemini model comes first, stable before preview, Flash-Lite last, no tts/image', () => {
  const list = ['models/gemini-3.8-flash', 'models/gemini-4-hydrogen-preview-11-2026', 'models/gemini-4-hydrogen', 'models/gemini-3.5-flash-lite',
    'models/gemini-2.5-flash-preview-tts', 'models/gemini-2.5-flash', 'models/gemini-4-carbon', 'models/text-embedding-005'];
  assert.deepEqual(pickGeminiModels(list), ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-3.5-flash-lite']);
  assert.deepEqual(pickGeminiModels([{ name: 'models/gemini-3.6-flash' }]), ['gemini-3.6-flash']);
  assert.deepEqual(pickGeminiModels([]), GEMINI_DEFAULT);
});

test('DeepSeek: V4 Pro when it is offered', () => {
  assert.equal(pickDeepseekModel([{ id: 'deepseek-flash' }, { id: 'deepseek-v4-pro' }]), 'deepseek-v4-pro');
  assert.equal(pickDeepseekModel([{ id: 'deepseek-flash' }]), 'deepseek-flash');
});

test('why an engine stopped', () => {
  assert.equal(classifyFailure('Claude AI usage limit reached|1765560000'), 'quota');
  assert.equal(classifyFailure('[API Error: {"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}]'), 'quota');
  assert.equal(classifyFailure('Insufficient Balance (402)'), 'quota');
  assert.equal(classifyFailure('API key not valid. Please pass a valid API key.'), 'auth');
  assert.equal(classifyFailure('models/gemini-9 is not found for API version v1beta'), 'model');
  assert.equal(classifyFailure('Segmentation fault'), 'other');
});

test('pending: only requests not finished before and not answered during the run', () => {
  const req = { requests: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }] };
  const before = { answers: { 1: { text: 'x', status: 'done' }, 3: { text: 'a', status: 'in_progress' } } };
  const after = { answers: { 1: { text: 'x', status: 'done' }, 2: { text: 'new', status: 'done' }, 3: { text: 'a', status: 'in_progress' } } };
  assert.deepEqual(pendingIds(req, before, after), ['3', '4']);
  assert.deepEqual(pendingIds(req, before, after, '2'), []);
  assert.deepEqual(pendingIds(req, before, after, '4'), ['4']);
});

test('only the answers this engine wrote get its name', () => {
  const start = { answers: { 1: { text: 'old', status: 'done' }, 2: { text: 'by claude', status: 'done' } } };
  const after = { answers: { 1: { text: 'old', status: 'done' }, 2: { text: 'by claude', status: 'done' }, 3: { text: 'g', status: 'done' }, 4: { text: 'm', status: 'done', engine: 'deepseek:x' } } };
  const r = markEngine(start, after, 'gemini:gemini-4-hydrogen');
  assert.deepEqual(r.marked, ['3']);
  assert.equal(r.answers.answers[3].engine, 'gemini:gemini-4-hydrogen');
  assert.equal(r.answers.answers[2].engine, undefined);
  assert.equal(r.answers.answers[4].engine, 'deepseek:x');
});

test('the phone says when a backup engine answered', () => {
  assert.equal(engineNote(''), '');
  assert.equal(engineNote('claude'), '');
  assert.match(engineNote('gemini:gemini-4-hydrogen'), /ג׳מיני/);
  assert.match(engineNote('deepseek:deepseek-v4-pro'), /דיפסיק/);
});

test('morning report: backup used, and a day when no engine could answer is a problem', () => {
  const a = composeReport({ backup: { used: 2, failed: 0, engines: ['gemini'] } });
  assert.match(a.text, /ג׳מיני ענה על 2 בקשות/);
  const base = composeReport({}).problems.length;
  assert.equal(a.problems.length, base);
  const b = composeReport({ backup: { used: 0, failed: 1, engines: [] } });
  assert.match(b.text, /אף מנוע לא יכול היה לענות/);
  assert.equal(b.problems.length, base + 1);
});

test('every engine gets the extension 12 rule; backup engines may not push code', async () => {
  const { readFileSync } = await import('node:fs');
  const main = readFileSync(new URL('../.github/owner12-prompt.md', import.meta.url), 'utf8');
  const backup = readFileSync(new URL('../.github/owner12-backup-prompt.md', import.meta.url), 'utf8');
  const wf = readFileSync(new URL('../.github/workflows/owner12.yml', import.meta.url), 'utf8');
  const run = readFileSync(new URL('../tools/owner12-backup-run.sh', import.meta.url), 'utf8');
  assert.match(main, /extension 12 stays open ONLY to his own number 0556738176/);
  assert.match(main, /__REQUEST_ID__/);
  assert.match(backup, /goes out only when the repository's tests pass/);
  assert.match(run, /owner12-prepush\.sh/);
  const gate = readFileSync(new URL('../tools/owner12-prepush.sh', import.meta.url), 'utf8');
  assert.match(gate, /refs\/heads\/main\|refs\/heads\/work\/\*/);
  assert.match(gate, /node --test/);
  assert.match(wf, /continue-on-error: true/);
  assert.match(wf, /owner12-backup-run\.sh/);
});

test('free OpenRouter and Groq models: the strongest that can use tools', async () => {
  const { pickOpenrouterModels, pickGroqModels } = await import('../owner12-backup.js');
  const or = [
    { id: 'meta/muse-ember-1.1:free', context_length: 1050000, supported_parameters: ['tools'] },
    { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', context_length: 1000000, supported_parameters: ['tools'] },
    { id: 'google/lyria-3:free', context_length: 100000 },
    { id: 'tiny/model:free', context_length: 8000, supported_parameters: ['tools'] },
    { id: 'qwen/qwen3-coder:free', context_length: 262000, supported_parameters: ['tools'] },
    { id: 'anthropic/claude-x', context_length: 200000, supported_parameters: ['tools'] },
    { id: 'no/tools:free', context_length: 200000, supported_parameters: ['temperature'] }];
  assert.deepEqual(pickOpenrouterModels(or), ['meta/muse-ember-1.1:free', 'nvidia/nemotron-3-ultra-550b-a55b:free', 'qwen/qwen3-coder:free']);
  assert.deepEqual(pickGroqModels([{ id: 'whisper-large-v3' }, { id: 'llama-3.1-8b-instant' }, { id: 'openai/gpt-oss-120b' }, { id: 'moonshotai/kimi-k2-instruct' }]),
    ['moonshotai/kimi-k2-instruct', 'openai/gpt-oss-120b']);
});

test('with no request number, the backup handles only the last 3 days', async () => {
  const { pendingIds } = await import('../owner12-backup.js');
  const now = Date.parse('2026-12-12T19:00:00Z');
  const req = { requests: [{ id: 5, at: '2026-11-30T10:00:00Z' }, { id: 92, at: '2026-12-12T18:30:00Z' }] };
  assert.deepEqual(pendingIds(req, {}, {}, 'recent', now), ['92']);
  assert.deepEqual(pendingIds(req, {}, {}, '', now), ['5', '92']);
});

test('OpenCode Zen: only its free models, strongest first', async () => {
  const { pickZenModels } = await import('../owner12-backup.js');
  assert.deepEqual(pickZenModels('opencode/gpt-6\nopencode/nemotron-3-ultra-free\nopencode/muse-ember-1.1-free\nopenrouter/x-free\nopencode/big-pickle'),
    ['muse-ember-1.1-free', 'nemotron-3-ultra-free']);
});

test('NVIDIA and Mistral: strongest free models first', async () => {
  const { pickNvidiaModels, pickMistralModels } = await import('../owner12-backup.js');
  assert.deepEqual(pickNvidiaModels([{ id: 'z-ai/glm-5.3-flash' }, { id: 'moonshotai/kimi-k3' }, { id: 'moonshotai/kimi-k3.1-pro' }, { id: 'meta/llama-3.1-8b' }]),
    ['moonshotai/kimi-k3.1-pro', 'moonshotai/kimi-k3', 'z-ai/glm-5.3-flash']);
  assert.deepEqual(pickMistralModels([{ id: 'mistral-small-latest' }, { id: 'devstral-latest' }, { id: 'mistral-medium-latest' }]), ['mistral-medium-latest', 'devstral-latest']);
});

import { requestWeight, orderForWeight } from '../owner12-backup.js';
test('a light question keeps the best model for heavy work', () => {
  assert.equal(requestWeight(['מה השעה בניו יורק?']), 'light');
  assert.equal(requestWeight(['תשלח במייל 4 משחקים']), 'heavy');
  assert.equal(requestWeight(['תתקן את שלוחה 2']), 'heavy');
  assert.equal(requestWeight([]), 'heavy');
  assert.deepEqual(orderForWeight(['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'], 'light'), ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen']);
  assert.deepEqual(orderForWeight(['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite'], 'heavy'), ['gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-3.7-flash', 'gemini-3.5-flash-lite']);
});

test('Flash-Lite (large daily quota) is always kept among the Gemini models', () => {
  const m = pickGeminiModels(['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3-flash-preview', 'gemini-3.5-flash-lite'].map(name => ({ name })));
  assert.equal(m.length, 5); assert.equal(m[4], 'gemini-3.5-flash-lite'); assert.equal(m[0], 'gemini-4-hydrogen');
});

test('an answer left in_progress keeps the request open for the next engine (18.12)', () => {
  const req = { requests: [{ id: 7, at: '2026-12-18T00:00:00Z' }] };
  assert.deepEqual(pendingIds(req, { answers: {} }, { answers: { 7: { text: 'half', status: 'in_progress' } } }), ['7']);
  assert.deepEqual(pendingIds(req, { answers: {} }, { answers: { 7: { text: 'all', status: 'done' } } }), []);
  assert.deepEqual(pendingIds(req, { answers: {} }, { answers: { 7: { text: 'ok?', status: 'needs_confirmation' } } }), []);
});

test('19.12: the stop reason comes from how the engine ended, not from words in its work', async () => {
  const { classifyRun } = await import('../owner12-backup.js');
  assert.equal(classifyRun('fetch radiomood... rateLimit(20) quota 429 credit\nno progress for 420 s - stopped (stuck)\n', 124), 'stuck');
  assert.equal(classifyRun('page text: daily quota, rate limit, 429', 124), 'time');
  assert.equal(classifyRun('page text: daily quota, rate limit', 0), 'ended');
  assert.equal(classifyRun('\x1b[91mError: \x1b[0mRequest too large for model q on tokens per minute (TPM): Limit 7000, please reduce your message size', 1), 'toobig');
  assert.equal(classifyRun('\x1b[91m\x1b[1mError: \x1b[0m[Decart] z-ai/glm-5.3:free is temporarily rate-limited upstream.', 1), 'quota');
  assert.equal(classifyRun('\x1b[91m\x1b[1mError: \x1b[0m[Nvidia] DEGRADED function cannot be invoked', 1), 'other');
  // the work's own output (ffmpeg, a web page) never decides the reason
  assert.equal(classifyRun('[hls] Error opening input: 429 Too Many Requests quota', 0), 'ended');
  assert.equal(classifyRun('\x1b[91m\x1b[1mError: \x1b[0mAdd usage credits or subscribe', 1), 'quota');
  assert.equal(classifyRun('Gemini: every key is used up for today - going on to the other engines', 124), 'exhausted');
});

test('19.12: a request waiting for the owner (needs_confirmation) is not re-run by the engines', async () => {
  const { pendingIds } = await import('../owner12-backup.js');
  const req = { requests: [{ id: 178, at: new Date().toISOString(), channel: 'free' }] };
  const wait = { answers: { 178: { status: 'needs_confirmation', text: 'add the key' } } };
  assert.deepEqual(pendingIds(req, wait, wait, '178'), []);
  const prog = { answers: { 178: { status: 'in_progress', text: 'half' } } };
  assert.deepEqual(pendingIds(req, prog, prog, '178'), ['178']);
  assert.deepEqual(pendingIds(req, { answers: {} }, { answers: {} }, '178'), ['178']);
});

import { verifyReadBack, unreadYemotWrite } from '../owner12-backup.js';
test('a done answer after a Yemot write with no read-back becomes in_progress', () => {
  assert.equal(unreadYemotWrite('1 UploadTextFile\n2 GetTextFile'), false);
  assert.equal(unreadYemotWrite('1 UploadTextFile'), true);
  assert.equal(unreadYemotWrite(''), false);
  const after = { answers: { 5: { status: 'done', text: 'x' } } };
  const r = verifyReadBack({ answers: {} }, after, '1 UploadTextFile');
  assert.deepEqual(r.downgraded, ['5']);
  assert.equal(r.answers.answers[5].status, 'in_progress');
  assert.equal(verifyReadBack({ answers: {} }, after, '1 UploadTextFile\n2 GetIVR2Dir').answers.answers[5].status, 'done');
});
