// Owner, 12.12: extension 12's backup chain. When the Claude subscription
// reaches its limit (or Claude cannot run), the same run hands the owner's
// requests to the next engine, so a request never waits unanswered:
//   1. Claude (the subscription)                - full power, deploys code
//   2. Gemini (free keys from Google AI Studio) - best free model, keys rotated
//   3. the strongest free models on OpenRouter, 4. Groq (free)
//   5. DeepSeek V4 Pro (paid, only if a key was added at /owner12/deepseek-setup)
// The backup engines answer, check and act through tools/owner12-tool.sh, but
// do not deploy code: what needs a code change is left "in_progress" and the
// follow-up of the server gives it back to Claude when its quota returns.
// Pure helpers here (tested); the run calls them through the CLI at the end.
import { readFileSync } from 'node:fs';

// Best free Gemini model first. Stable names before preview/experimental.
const GEMINI_ORDER = [/^gemini-4-hydrogen/, /^gemini-3\.8-flash(?!-lite)/, /^gemini-3\.7-flash(?!-lite)/, /^gemini-3\.6-flash(?!-lite)/,
  /^gemini-3-flash(?!-lite)/, /^gemini-2\.5-flash(?!-lite)/];
export const GEMINI_DEFAULT = ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-2.5-flash'];
export function pickGeminiModels(list = []) {
  const names = [...new Set(list.map(m => String(m?.name ?? m).replace(/^models\//, ''))
    .filter(n => /^gemini-/.test(n) && !/(tts|image|audio|live|embedding|transcribe|lite)/i.test(n)))];
  const out = [];
  for (const re of GEMINI_ORDER) {
    const hit = names.filter(n => re.test(n)).sort((a, b) => (/preview|exp/.test(a) - /preview|exp/.test(b)) || a.length - b.length || a.localeCompare(b));
    if (hit[0]) out.push(hit[0]);
  }
  return out.length ? out.slice(0, 4) : [...GEMINI_DEFAULT];
}
export function pickDeepseekModel(list = []) {
  const ids = list.map(m => String(m?.id ?? m));
  return ids.find(i => i === 'deepseek-v4-pro') || ids.find(i => /v4.*pro|pro/.test(i)) || ids.find(i => /flash|chat/.test(i)) || 'deepseek-v4-pro';
}

// Free agent models on OpenRouter (":free", tool calling) and Groq: the
// strongest first. Names change often, so they are chosen from the live lists.
// Order from independent rankings (Dec 2026): Muse Ember 1.1, Kimi, GLM 5.x, then Nemotron 3 Ultra.
const STRONG = [/muse-ember/, /kimi|moonshot/, /glm-5/, /nemotron-3-ultra|nemotron.*ultra/, /deepseek/, /qwen3?.*(coder|235|480|max)|qwen/, /glm/, /gpt-oss-120b|gpt-oss/, /llama-4|maverick/, /llama-3\.3-70b|70b/, /gemma-4|gemma/];
function rankByStrength(ids) {
  const score = id => { const i = STRONG.findIndex(re => re.test(id)); return i < 0 ? STRONG.length : i; };
  return [...new Set(ids)].sort((a, b) => score(a) - score(b) || a.localeCompare(b));
}
export function pickOpenrouterModels(list = []) {
  const ids = list.filter(m => String(m?.id || '').endsWith(':free') && (!m.supported_parameters || m.supported_parameters.includes('tools'))
    && Number(m.context_length || 0) >= 64000 && !/lyria|music|image|vl:free$/i.test(m.id)).map(m => m.id);
  return rankByStrength(ids).slice(0, 3);
}
// OpenCode Zen: free models that need no key at all (so the free chat works
// even when no key can be had from the server). From `opencode models opencode`.
export function pickZenModels(lines = []) {
  const ids = String(Array.isArray(lines) ? lines.join('\n') : lines).split(/\s+/).filter(l => /^opencode\//.test(l) && /free/i.test(l)).map(l => l.replace(/^opencode\//, ''));
  return rankByStrength(ids).slice(0, 3);
}
export function pickGroqModels(list = []) {
  const ids = list.map(m => String(m?.id ?? m)).filter(id => !/whisper|tts|guard|playai|orpheus|distil|prompt-guard|compound|8b|instant/i.test(id));
  return rankByStrength(ids).slice(0, 2);
}

// Why an engine stopped: quota/limit (try the next key or engine), a bad or
// refused key, a model this key may not use, or anything else.
export function classifyFailure(text = '') {
  const t = String(text);
  if (/usage limit|rate.?limit|RESOURCE_EXHAUSTED|\b429\b|quota|limit: ?0|insufficient.?balance|\b402\b|overloaded|credit/i.test(t)) return 'quota';
  if (/API key not valid|API_KEY_INVALID|PERMISSION_DENIED|\b401\b|\b403\b|unauthori[sz]ed|invalid.*(token|key)|authentication|OAuth token|expired/i.test(t)) return 'auth';
  if (/not found for API version|model.*(not found|not supported|does not exist)|\b404\b/i.test(t)) return 'model';
  return 'other';
}

const done = a => a && a.status === 'done';
const same = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null);
// Requests still without a (new) answer after an engine ran. Only the ones
// this run handles: not finished before it, and not answered during it.
export function pendingIds(requests, before, after, onlyId = '', now = Date.now()) {
  const B = before?.answers || {}, A = after?.answers || {};
  // "recent": requests of the last 3 days (old open ones wait for Claude).
  return (requests?.requests || []).filter(r => onlyId !== 'recent' || (now - (Date.parse(r.at) || 0) < 3 * 24 * 3600e3 && (r.channel || 'claude') === 'claude')).map(r => String(r.id))
    .filter(id => !onlyId || onlyId === 'recent' || id === String(onlyId))
    .filter(id => !done(B[id]) && same(A[id], B[id]));
}
// The answers this engine wrote get its name, so the phone says who answered.
export function markEngine(before, after, engine) {
  const B = before?.answers || {}, A = JSON.parse(JSON.stringify(after || { answers: {} }));
  A.answers = A.answers || {};
  const marked = [];
  for (const [id, a] of Object.entries(A.answers)) if (!same(a, B[id]) && a && !a.engine) { a.engine = engine; marked.push(id); }
  return { answers: A, marked };
}
// What the phone says before an answer from a backup engine.
export function engineNote(engine) {
  if (!engine || /^claude/.test(engine)) return '';
  const who = /^gemini/.test(engine) ? 'ג׳מיני' : /^deepseek/.test(engine) ? 'דיפסיק' : /^groq/.test(engine) ? 'גרוק' : 'החינמי של אופן ראוטר';
  return 'את התשובה הזאת כתב המנוע החלופי ' + who + ', כי המכסה של קלוד נגמרה זמנית. ';
}

// CLI for the run: node owner12-backup.js pending <requests> <before> <after> [id]
//                  node owner12-backup.js mark <before> <after> <engine>   (writes the marked file to stdout)
//                  node owner12-backup.js classify <file>
if (import.meta.url === 'file://' + process.argv[1]) {
  const [cmd, ...a] = process.argv.slice(2);
  const j = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return {}; } };
  if (cmd === 'pending') console.log(pendingIds(j(a[0]), j(a[1]), j(a[2]), a[3] || '').join(' '));
  else if (cmd === 'mark') { const r = markEngine(j(a[0]), j(a[1]), a[2]); process.stderr.write('marked ' + r.marked.join(',') + '\n'); console.log(JSON.stringify(r.answers, null, 1)); }
  else if (cmd === 'zen') { let t = ''; try { t = readFileSync(a[0], 'utf8'); } catch {} console.log(pickZenModels(t).join(' ')); }
  else if (cmd === 'classify') { let t = ''; try { t = readFileSync(a[0], 'utf8'); } catch {} console.log(classifyFailure(t)); }
  else { console.error('usage: pending|mark|classify'); process.exit(2); }
}
