// Owner, 16.12: "no more keys - make the free chat's quota never run out".
// Request 134 showed the real waste: every Gemini key started the whole job
// again from the beginning, used up its ~20 requests of the day half-way, and
// the next key began from zero - the keys of the day were burnt and nothing was
// delivered. This small local relay gives ONE agent session (OpenCode) all keys
// and models at once: every single model call goes to a key+model pair that
// still has quota; a pair whose minute is full rests a minute, a pair whose day
// is used up is skipped for the day (same day list as before, gemini-day.json),
// and the session itself never restarts. It speaks the OpenAI chat format that
// Gemini offers itself (/v1beta/openai), so tools and streaming pass through.
//
//   node gemini-pool.mjs <port> <keys-file> <models comma list> <used-file> <used-new-file>
import http from 'node:http';
import { readFileSync, appendFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const UPSTREAM = process.env.GEMINI_POOL_UPSTREAM || 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
export const pairId = (model, key) => createHash('sha256').update(model + '|' + key).digest('hex').slice(0, 12);

// What a refusal means for the pair: the day is used up, the minute is full, or Google is busy.
export function refusalKind(status, text) {
  const t = String(text || '');
  if (status === 429) return /per\s*day|PerDay|requests_per_day/i.test(t) ? 'day' : 'minute';
  if (status === 503 || status === 500 || status === 502 || status === 504) return 'busy';
  if (status === 400 && /model.*(not found|not supported)|is not found/i.test(t)) return 'model';
  if (status === 401 || status === 403 || status === 404) return 'key';
  return 'other';
}

export class Pool {
  constructor({ keys, models, used = new Set(), onDayUsed = () => {}, now = () => Date.now() }) {
    this.keys = keys; this.models = models; this.used = used; this.onDayUsed = onDayUsed; this.now = now;
    this.rest = new Map(); this.modelRest = new Map(); this.busyRun = new Map(); this.badKey = new Set(); this.badModel = new Set(); this.next = 0;
    this.stats = { calls: 0, ok: 0, day: 0, minute: 0, busy: 0 };
  }
  // Best model first; within a model the keys take turns, so the minute limits are spread.
  candidates() {
    const out = [];
    for (const m of this.models) {
      if (this.badModel.has(m)) continue;
      const n = this.keys.length;
      for (let j = 0; j < n; j++) {
        const k = this.keys[(this.next + j) % n];
        if (this.badKey.has(k) || this.used.has(pairId(m, k))) continue;
        out.push({ m, k, restUntil: Math.max(this.rest.get(m + '|' + k) || 0, this.modelRest.get(m) || 0) });
      }
    }
    return out;
  }
  pick() {
    const c = this.candidates(); if (!c.length) return { done: true };
    const now = this.now(), ready = c.find(x => x.restUntil <= now);
    if (ready) { this.next = (this.keys.indexOf(ready.k) + 1) % this.keys.length; return { pair: ready }; }
    return { waitMs: Math.min(...c.map(x => x.restUntil)) - now };
  }
  note(pair, kind) {
    const id = pair.m + '|' + pair.k;
    if (kind === 'day') { this.used.add(pairId(pair.m, pair.k)); this.onDayUsed(pairId(pair.m, pair.k)); this.stats.day++; }
    else if (kind === 'minute') { this.rest.set(id, this.now() + 62000); this.stats.minute++; }
    // 18.12 (request 164: 49 of 96 calls were "503 busy", key after key on the same model):
    // "busy" is Google's model being overloaded, not the key - another key of the same model
    // is busy too. Two busy answers in a row rest the whole model 90 s and the next model works.
    else if (kind === 'busy') { this.rest.set(id, this.now() + 20000); this.stats.busy++;
      const b = (this.busyRun.get(pair.m) || 0) + 1; this.busyRun.set(pair.m, b);
      if (b >= 2) { this.modelRest.set(pair.m, this.now() + 90000); this.busyRun.set(pair.m, 0); } }
    else if (kind === 'key') this.badKey.add(pair.k);
    if (kind !== 'busy') this.busyRun.set(pair.m, 0);
    else if (kind === 'model') this.badModel.add(pair.m);
    else this.rest.set(id, this.now() + 10000);
  }
}

// Gemini 3 needs each tool call's "thought signature" sent back with the history; OpenCode
// (like most OpenAI clients) drops it, and Gemini then refuses the next step (400). The relay
// keeps the signatures it saw and puts them back; a call it never saw (another key or model
// answered it) gets Google's documented placeholder that skips the check.
const SIGS = new Map();
export const SKIP_SIG = 'skip_thought_signature_validator';
export function withSignatures(body, sigs = SIGS) {
  const messages = (body.messages || []).map(m => {
    if (m?.role !== 'assistant' || !Array.isArray(m.tool_calls) || !m.tool_calls.length) return m;
    return { ...m, tool_calls: m.tool_calls.map(tc => tc?.extra_content?.google?.thought_signature ? tc
      : { ...tc, extra_content: { ...(tc.extra_content || {}), google: { ...(tc.extra_content?.google || {}), thought_signature: sigs.get(tc.id) || SKIP_SIG } } }) };
  });
  return { ...body, messages };
}
export function keepSignatures(text, sigs = SIGS) {
  for (const line of String(text).split('\n')) {
    const j = line.startsWith('data:') ? line.slice(5).trim() : line.trim();
    if (!j.startsWith('{')) continue;
    let o; try { o = JSON.parse(j); } catch { continue; }
    for (const c of o.choices || []) for (const tc of (c.delta?.tool_calls || c.message?.tool_calls || [])) {
      const sg = tc?.extra_content?.google?.thought_signature; if (tc?.id && sg) sigs.set(tc.id, sg);
    }
  }
  if (sigs.size > 5000) sigs.delete(sigs.keys().next().value);
}

async function relay(pool, body, res, log) {
  const t0 = Date.now();
  for (let tries = 0; tries < 200 && Date.now() - t0 < 8 * 60e3; tries++) {
    const p = pool.pick();
    if (p.done) { log('pool: exhausted - every key and model is used up for today'); break; }
    if (p.waitMs) { await new Promise(r => setTimeout(r, Math.min(Math.max(p.waitMs, 500), 65000))); continue; }
    const { m, k } = p.pair; pool.stats.calls++;
    let up;
    try {
      up = await fetch(UPSTREAM, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + k },
        body: JSON.stringify({ ...withSignatures(body), model: m }), signal: AbortSignal.timeout(240000) });
    } catch (e) { pool.note(p.pair, 'busy'); continue; }
    if (up.ok) {
      pool.stats.ok++;
      res.writeHead(200, { 'content-type': up.headers.get('content-type') || 'application/json', 'x-pool-model': m });
      let tail = '';
      for await (const chunk of up.body) { res.write(chunk); tail += Buffer.from(chunk).toString(); const cut = tail.lastIndexOf('\n'); if (cut >= 0) { keepSignatures(tail.slice(0, cut)); tail = tail.slice(cut + 1); } }
      keepSignatures(tail);
      return res.end();
    }
    const text = await up.text().catch(() => '');
    const kind = refusalKind(up.status, text); pool.note(p.pair, kind);
    log(`pool: ${m} key ${pool.keys.indexOf(k) + 1}/${pool.keys.length} -> ${up.status} ${kind}`);
    if (kind === 'other' && up.status === 400) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(text); } // a real bad request: say it
  }
  res.writeHead(429, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: { message: 'All Gemini keys and models are used up for today (pool)', type: 'rate_limit', code: 429 } }));
}

export function startPool(port, pool, log = console.log) {
  const srv = http.createServer(async (req, res) => {
    if (req.method === 'GET' && /\/models$/.test(req.url)) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ object: 'list', data: [{ id: 'auto', object: 'model' }] })); }
    if (req.method === 'GET' && req.url === '/stats') { res.writeHead(200); return res.end(JSON.stringify(pool.stats)); }
    if (req.method !== 'POST' || !/chat\/completions$/.test(req.url)) { res.writeHead(404); return res.end(); }
    let raw = ''; for await (const c of req) raw += c;
    let body; try { body = JSON.parse(raw); } catch { res.writeHead(400); return res.end('{}'); }
    try { await relay(pool, body, res, log); } catch (e) { try { res.writeHead(502); res.end(JSON.stringify({ error: { message: String(e?.message || e).slice(0, 200) } })); } catch {} }
  });
  srv.listen(port, '127.0.0.1');
  return srv;
}

if (import.meta.url === 'file://' + process.argv[1]) {
  const [port, keysFile, models, usedFile, usedNewFile] = process.argv.slice(2);
  const keys = readFileSync(keysFile, 'utf8').split('\n').map(s => s.trim()).filter(Boolean);
  let used = new Set(); try { used = new Set(readFileSync(usedFile, 'utf8').split('\n').filter(Boolean)); } catch {}
  const pool = new Pool({ keys, models: models.split(',').filter(Boolean), used, onDayUsed: id => { try { appendFileSync(usedNewFile, id + '\n'); } catch {} } });
  startPool(Number(port), pool, s => process.stderr.write(s + '\n'));
  process.stderr.write(`gemini pool on ${port}: ${keys.length} keys, models ${models}, ${pool.candidates().length} pairs with quota\n`);
}
