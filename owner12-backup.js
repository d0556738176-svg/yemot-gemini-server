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
  /^gemini-3-flash(?!-lite)/, /^gemini-2\.5-flash(?!-lite)/,
  // 16.12: Flash-Lite last - weaker, but ~500 requests a day per project instead of ~20.
  /^gemini-3\.5-flash-lite/, /^gemini-3\.1-flash-lite/];
export const GEMINI_DEFAULT = ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-2.5-flash'];
export function pickGeminiModels(list = []) {
  const names = [...new Set(list.map(m => String(m?.name ?? m).replace(/^models\//, ''))
    .filter(n => /^gemini-/.test(n) && !/(tts|image|audio|live|embedding|transcribe)/i.test(n)))];
  const out = [];
  for (const re of GEMINI_ORDER) {
    const hit = names.filter(n => re.test(n)).sort((a, b) => (/preview|exp/.test(a) - /preview|exp/.test(b)) || a.length - b.length || a.localeCompare(b));
    if (hit[0]) out.push(hit[0]);
  }
  // 16.12: the four best plus ONE Flash-Lite (~500 a day per project) - it used to fall off the end.
  const lite = out.filter(n => /flash-lite/.test(n)), full = out.filter(n => !/flash-lite/.test(n));
  const pick = [...full.slice(0, 4), ...lite.slice(0, 1)];
  return pick.length ? pick : [...GEMINI_DEFAULT];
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
// NVIDIA Build (build.nvidia.com): free endpoints, ~40 requests a minute, no daily cap
// reported (Dec 2026). Strongest first: Kimi K3.1 Pro, Kimi K3, GLM 5.3, DeepSeek V4.1.
export function pickNvidiaModels(list = []) {
  const ids = list.map(m => String(m?.id ?? m));
  const order = [/kimi-k3\.1-pro/, /kimi-k3(?!\.)/, /glm-5\.3(?!-flash)/, /deepseek-v4\.1/, /glm-5\.3-flash/, /nemotron-3-(ultra|super)/];
  const out = [];
  for (const re of order) { const hit = ids.filter(i => re.test(i)).sort((a, b) => a.length - b.length)[0]; if (hit && !out.includes(hit)) out.push(hit); }
  return out.slice(0, 3);
}
// Mistral (free mode keys): its strongest agent models first.
export function pickMistralModels(list = []) {
  const ids = list.map(m => String(m?.id ?? m));
  const order = [/^mistral-medium-latest$/, /^devstral-latest$/, /^mistral-large-latest$/, /^devstral-medium/, /^mistral-medium/, /^mistral-small-latest$/];
  const out = [];
  for (const re of order) { const hit = ids.find(i => re.test(i)); if (hit && !out.includes(hit)) out.push(hit); }
  return out.slice(0, 2);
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

// 19.12 (owner, request 176: "key 0 said Gemini was NOT used up, the live steps said it was"):
// the reason an engine stopped was read from its WHOLE log - the work itself (web pages, code with
// "rateLimit", "quota" in a file) made a stuck engine look like "quota". The reason now comes from
// how the run ended (the watchdog's own marks), and otherwise only from the error lines the agent
// printed. A message too big for the provider's free tier (Groq: 7000 tokens a minute) is its own kind.
const ANSI = /\x1b\[[0-9;]*m/g;
export function errorLines(text = '') {
  // OpenCode prints its OWN errors in red ("Error: ..."); the work's output (ffmpeg, curl, web pages)
  // is plain text and must not decide the reason (19.12: a successful run was labelled "other").
  const lines = String(text).split('\n'), out = [];
  lines.forEach((l, i) => {
    if (/\x1b\[91m(\x1b\[1m)?Error:/.test(l)) out.push(lines.slice(i, i + 4).join(' ').replace(ANSI, ''));
    else if (/Request too large for model|please reduce your message size/i.test(l)) out.push(l.replace(ANSI, ''));
  });
  return out.slice(-6).join('\n');
}
export function classifyRun(text = '', rc = 1) {
  const t = String(text).replace(ANSI, '');
  if (/^no progress for \d+ s - stopped \(stuck\)/m.test(t)) return 'stuck';
  if (/^Gemini: every key is used up for today/m.test(t)) return 'exhausted';
  const e = errorLines(text);
  if (/too large|reduce your message size|context.{0,20}(length|window|limit)|maximum context|too many tokens/i.test(e)) return 'toobig';
  if (e) return classifyFailure(e);
  return Number(rc) === 124 ? 'time' : Number(rc) === 0 ? 'ended' : 'other';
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
    // 18.12: an answer the engine left "in_progress" is not the end - the next engine continues
    // it now (with the work diary), instead of a full new run two hours later (request 164 ran 4 times).
    // 19.12 (request 178): an answer that waits for HIM ("needs_confirmation" - a key to add, a yes to
    // give) is not work for the engines: his reply comes as a new request. Re-running it made Gemini
    // start session after session with nothing to do, and one drifted into unrelated work.
    .filter(id => !done(B[id]) && A[id]?.status !== 'needs_confirmation' && (same(A[id], B[id]) || A[id]?.status === 'in_progress'));
}
// The answers this engine wrote get its name, so the phone says who answered.
export function markEngine(before, after, engine) {
  const B = before?.answers || {}, A = JSON.parse(JSON.stringify(after || { answers: {} }));
  A.answers = A.answers || {};
  const marked = [];
  for (const [id, a] of Object.entries(A.answers)) if (!same(a, B[id]) && a && !a.engine) { a.engine = engine; marked.push(id); }
  return { answers: A, marked };
}
// 20.12 (owner, request 193): the engine said "done" without reading its Yemot change back (requests
// 186-190). toolLog = lines "<epoch> <Yemot command>" written by tools/owner12-tool.sh. When a "done"
// answer has a Yemot write that no read (Get...) followed, it becomes "in_progress" and says so.
const YEMOT_WRITE = /^(UploadTextFile|UploadFile|UpdateExtension|FileAction|CreateExtension|DeleteExtension|SetExtension|RenameExtension|MoveExtension|CopyExtension)/i;
const YEMOT_READ = /^(GetTextFile|GetIVR2Dir|GetExtension|GetExt|GetFile|DownloadFile|GetIVR2|GetSession|GetFiles)/i;
export function unreadYemotWrite(toolLog) {
  let lastWrite = -1, lastRead = -1;
  String(toolLog || '').split('\n').map(l => l.trim().match(/^(\d+)\s+(\S+)/)).filter(Boolean).forEach((m, i) => {
    if (YEMOT_WRITE.test(m[2])) lastWrite = i; else if (YEMOT_READ.test(m[2])) lastRead = i;
  });
  return lastWrite >= 0 && lastRead < lastWrite;
}
// 21.12 (owner: requests 180-194 "were not done as they should be"): the engine also said
// "fixed / checked / it works" about extensions it never listened to (extension 4 said "error in
// reading" on every call; the main menu greeting was not there), and "tested, pushed, live on the
// server" when it had pushed nothing (requests 192, 194). So a "done" answer is now also downgraded
// to "in_progress" when (1) the request names an extension (or the main menu) and the run made no
// simulated call to it (tools/owner12-call.mjs) after its last change, or (2) the answer says it
// changed / deployed something while the run changed nothing (no Yemot write, no branch moved).
const NUM_WORDS = { אחת: 1, אחד: 1, שתיים: 2, שניים: 2, שתים: 2, שלוש: 3, שלושה: 3, ארבע: 4, ארבעה: 4, חמש: 5, חמישה: 5, שש: 6, שישה: 6, שבע: 7, שבעה: 7, שמונה: 8, תשע: 9, תשעה: 9, עשר: 10, עשרה: 10, 'אחת עשרה': 11, 'אחד עשר': 11, 'שתים עשרה': 12, 'שתיים עשרה': 12, 'שלוש עשרה': 13 };
export function extensionsIn(text = '') {
  const t = String(text), out = new Set();
  for (const m of t.matchAll(/שלוח(?:ה|ות)\s*(\d+(?:\s*\/\s*\d+)*)/g)) out.add(m[1].replace(/\s+/g, ''));
  for (const m of t.matchAll(/שלוח(?:ה|ות)\s+((?:אחת|אחד|שתיים|שתים|שלוש|ארבע|חמש|שש|שבע|שמונה|תשע|עשר)(?:\s+עשרה?)?)/g)) {
    const n = NUM_WORDS[m[1]] ?? NUM_WORDS[m[1].split(/\s+/)[0]]; if (n) out.add(String(n));
  }
  // 23.12 (requests 219-222 were reopened 57 times: "שלוחה 6" there is 11/6, read as extension 6):
  // "שלוחה 11 ... (בתוכה / תת) שלוחה 6" is the sub-extension 11/6.
  for (const m of t.matchAll(/שלוח(?:ה|ות)\s*(\d+)[^.?!¶\n]{0,40}?(?:בתוכה|ובתוכה|ובה|בה|תת[-\s]?|תת\s+)\s*שלוח(?:ה|ות)\s*(\d+)/g)) { out.delete(m[2]); out.add(m[1] + '/' + m[2]); }
  for (const m of t.matchAll(/(?:^|[^\d\/])(\d+)\s*\/\s*(\d+)(?:\s*\/\s*(\d+))?/g)) if (out.has(m[2]) && out.has(m[1])) out.delete(m[2]);
  if (/תפריט\s*(?:ה)?ראשי|הפתיח (?:של|הראשי)|פתיח של המערכת|ברכת הפתיחה/.test(t)) out.add('/');
  out.delete('12');
  return [...out];
}
const CLAIMS_CHANGE = /הפרדתי|שיפרתי|הגדלתי|הקטנתי|סיננתי|פיצלתי|חיברתי|הפעלתי|כיביתי|שילבתי|יצרתי|בניתי|תיקנתי|שיניתי|עדכנתי|הגדרתי|הוספתי|הסרתי|מחקתי|העליתי|הועלה|עלה ל|נפרס|פרסתי|הותקן|התקנתי|דחפתי|בשרת החי|השינוי נשמר|נשמר במערכת|הבדיקות האוטומטיות עברו/;
const CLAIMS_CHECK = /תיקנתי|שיניתי|עדכנתי|הגדרתי|הוספתי|הסרתי|בדקתי|אימתתי|תקין|תקינה|עובד|עובדת|פועל|פועלת|נבדק/;
// 23.12 (requests 215-218: asked to fix / add / change, answered "checked, everything is fine" with no
// change at all): a request that asks to change something, ended with nothing changed, is "done" only
// when the answer says so plainly ("לא שיניתי כלום כי ...").
export const ASKS_CHANGE = /(?:^|\s)[וש]?(?:ת?תקנ?[ןי]|תתקל|תקן|תוסיף|הוסף|תשנה|שנה|תסיר|הסר|תמחק|תגדיר|תעדכן|תבנה|תפצל|תחבר|תעביר|תעשה ש|שיביא|שיוריד|שיהיה|שלא יהיה|שלא יהא|שיתעדכן)/;
export const SAYS_NO_CHANGE = /כבר (?:היה|היו|עובד|עובדת|עובדים|מוגדר|מוגדרת|קיים|קיימת|ככה|כך)|לא שיניתי|לא ביצעתי שינוי|לא נדרש שינוי|אין צורך בשינוי|לא היה צורך|לא נגעתי|לא תיקנתי|לא הספקתי/;
// what the owner says he HEARS ("הוא אומר לי בדיקת המדיה לא הסתיימה בזמן"), to compare with the call
export function complaintsIn(text = '') {
  const out = new Set(['שגיאה בהקראה'].filter(x => String(text).includes(x)));
  for (const m of String(text).matchAll(/(?:אומר(?:ת)?(?:\s+לי)?|אני שומע(?:\s+רק)?|שומעים|מוקרא|נאמר)\s+([^,.?!¶\n"]{8,60})/g)) {
    const w = m[1].trim().split(/\s+/).slice(0, 4).join(' '); if (w.split(' ').length >= 2) out.add(w);
  }
  return [...out];
}
export function verifyReadBack(before, after, toolLog, requests = null, moved = false, only = null) {
  const B = before?.answers || {}, A = JSON.parse(JSON.stringify(after || { answers: {} }));
  A.answers = A.answers || {};
  const downgraded = [];
  const lines = String(toolLog || '').split('\n').map(l => l.trim().match(/^(\d+)\s+(\S+)(?:\s+(\S+))?/)).filter(Boolean);
  let lastWrite = -1; lines.forEach((m, i) => { if (YEMOT_WRITE.test(m[2])) lastWrite = i; });
  const wrote = lastWrite >= 0;
  const raw = String(toolLog || '').split('\n').map(l => l.trim()).filter(l => /^\d+\s+\S+/.test(l));
  const callsAfter = ext => raw.filter((l, i) => i > lastWrite && /^\d+\s+CALL\s/.test(l)).filter(l => {
    const e = String(l.split(/\s+/)[2] || ''); if (e === ext) return true; if (ext === '/' || e === '/') return false;
    // 23.12: a call to 11/6 also checks 11 and the sub-extension 6; a call to 11 checks 11/6 only with key presses
    return ext.includes('/') ? (e.startsWith(ext + '/') || (e === ext.split('/')[0] && / keys:/.test(l))) : e.split('/').includes(ext) || e.split('/')[0] === ext.split('/')[0]; });
  const calledAfter = ext => callsAfter(ext).length > 0;
  // 21.12 (request 198 checked extension 2's search by hearing only its opening menu): a request about
  // something INSIDE an extension (a search, results, a key) needs a call that went in (key presses).
  const wentIn = ext => callsAfter(ext).some(l => / keys:/.test(l));
  const textOf = id => ((requests?.requests || []).find(r => String(r.id) === String(id))?.text) || '';
  for (const [id, a] of Object.entries(A.answers)) {
    if (!a || a.status !== 'done' || same(a, B[id]) || a.verified) continue;
    // (21.12: only this run's own requests - another run, e.g. the Claude chat, may write its answers meanwhile)
    if (only && !only.includes(String(id))) continue;
    const said = String(a.text || ''), why = [];
    if (unreadYemotWrite(toolLog)) why.push('המערכת לא מצאה שקראתי בחזרה מימות המשיח את השינוי האחרון');
    if (requests) {
      const asked = textOf(id).replace(/\(ביקשתי:[\s\S]*?התשובה הייתה:[\s\S]*?\)\.?/g, ' ');
      if (ASKS_CHANGE.test(asked) && !wrote && !moved && !SAYS_NO_CHANGE.test(said)) why.push('ביקשת לשנות או לתקן, ובריצה הזו לא שיניתי כלום, לא בקוד ולא בימות המשיח. אם באמת אין מה לשנות, צריך לכתוב לך את זה במפורש ולמה');
      // the last thing the simulated call heard (HEARD lines of tools/owner12-call.mjs) still has his complaint
      const heard = raw.filter((l, i) => i > lastWrite && /^\d+\s+HEARD\s/.test(l)).map(l => l.replace(/^\d+\s+HEARD\s+\S+\s*/, '')).join(' ');
      const still = complaintsIn(asked).filter(c => heard.includes(c));
      if (still.length) why.push('בשיחה המדומה האחרונה עדיין נשמע: ' + still.join(', '));
      const missing = extensionsIn(textOf(id)).filter(e => !calledAfter(e));
      if (missing.length && CLAIMS_CHECK.test(said)) why.push('לא האזנתי ' + missing.map((e, i) => (i ? 'ו' : '') + (e === '/' ? 'לתפריט הראשי' : 'לשלוחה ' + e)).join(' ') + ' כמו שהטלפון שומע אחרי השינוי');
      const inside = /חיפוש|תוצאות|מקיש|הקש|מקש|אפשרות|שידור|הורד|תפריט של|בתוך/.test(textOf(id));
      const shallow = extensionsIn(textOf(id)).filter(e => e !== '/' && calledAfter(e) && !wentIn(e));
      if (inside && shallow.length && CLAIMS_CHECK.test(said)) why.push('בשלוחה ' + shallow.join(' ובשלוחה ') + ' שמעתי רק את התפריט הפותח, בלי להיכנס ולעשות את מה שתיארת');
      if (CLAIMS_CHANGE.test(said.replace(/לא\s+\S+/g, ' ')) && !wrote && !moved) why.push('לא נמצא שום שינוי שנשמר בריצה הזו, לא בימות המשיח ולא בקוד');
      // 23.12 (request 224 answered "7 apps uploaded whole to your Drive" - 3 different files were there):
      // the files that REALLY reached his Drive (DRIVE lines of the tools, this run and the earlier ones).
      const drive = new Set(raw.filter(l => /^\d+\s+DRIVE\s/.test(l)).map(l => l.replace(/^\d+\s+DRIVE\s+/, '').trim().toLowerCase()));
      if (/דרייב|drive/i.test(said) && /הועל|נשמר|שמרתי|העליתי|נמצאים|מחכים/.test(said)) {
        const nums = [...said.matchAll(/(\d+)\s+(?:ה)?(?:קבצי|קבצים|אפליקציות|משחקים|סרטונים|תמונות|הקלטות|שירים|מסמכים)/g)].map(m => Number(m[1])).filter(n => n > 0 && n < 500);
        const hebNum = { 'שתי': 2, 'שני': 2, 'שלוש': 3, 'שלושה': 3, 'ארבע': 4, 'ארבעה': 4, 'חמש': 5, 'חמישה': 5, 'שש': 6, 'שישה': 6, 'שבע': 7, 'שבעה': 7, 'שמונה': 8, 'תשע': 9, 'תשעה': 9, 'עשר': 10, 'עשרה': 10 };
        for (const m of said.matchAll(/(שתי|שני|שלושה?|ארבעה?|חמישה|חמש|שישה|שש|שבעה?|שמונה|תשעה?|עשרה?)\s+(?:קבצי|קבצים|אפליקציות|משחקים|סרטונים|תמונות|הקלטות|שירים)/g)) nums.push(hebNum[m[1]]);
        const claimed = nums.length ? Math.max(...nums) : 0;
        if (!drive.size) why.push('לא נמצא שום קובץ שבאמת נשמר בדרייב שלך');
        else if (claimed > drive.size) why.push('בדרייב נשמרו בפועל רק ' + drive.size + ' קבצים שונים, ולא ' + claimed + ' כמו שכתבתי');
      }
    }
    if (why.length) {
      a.status = 'in_progress';
      a.text = said + ' שימו לב: ' + why.join(', וגם ') + '. לכן הבקשה לא מסומנת כגמורה, והמנוע הבא ממשיך ובודק.';
      downgraded.push(id);
    }
  }
  return { answers: A, downgraded };
}
// What the phone says before an answer from a backup engine.
export function engineNote(engine) {
  if (!engine || /^claude/.test(engine)) return '';
  if (/^claude-api/.test(engine)) return 'את התשובה הזאת כתב קלוד דרך מפתח הגיבוי, כי המכסה של המנוי נגמרה זמנית. ';
  const who = /^gemini/.test(engine) ? 'ג׳מיני' : /^deepseek/.test(engine) ? 'דיפסיק' : /^groq/.test(engine) ? 'גרוק' : /^nvidia/.test(engine) ? 'קימי' : /^mistral/.test(engine) ? 'מיסטרל' : 'החינמי';
  return 'את התשובה הזאת כתב המנוע החלופי ' + who + ', כי המכסה של קלוד נגמרה זמנית. ';
}

// CLI for the run: node owner12-backup.js pending <requests> <before> <after> [id]
//                  node owner12-backup.js mark <before> <after> <engine>   (writes the marked file to stdout)
//                  node owner12-backup.js classify <file>
// 16.12 (owner: "no more keys - make the quota never run out"). The best model
// (Hydrogen) has only ~20 requests a day per project, and one agent request uses
// many of them. A light request (a short question - no mail, files, apps, code or
// system work) therefore starts on the next models, whose daily quota is much
// larger, and keeps Hydrogen for the heavy work.
const HEAVY_RE = /מייל|דרייב|drive|mail|אפליקצי|משחק|קובץ|קבצים|תוריד|הורד|תתקן|תקן|תבנה|בנה|קוד|שרת|שלוח|מדריך|תמונ|מצגת|מסמך|pdf|apk|תכנ|פרויקט|תתקין|github|גיטהאב/i;
// 21.12 (request 180 "תשנה את הקריינות של התפריט ראשי": counted as a light question, answered by ONE call
// with no tools - "I have no access to your system"): anything that asks to DO or CHANGE something in his
// system is heavy work for the full engine.
const ACTION_RE = /(?:^|\s)(?:ת?שנ[הי]|שינוי|תעשה|עשה|תוסיף|הוסף|תסיר|הסר|תמחק|מחק|תגדיר|הגדר|הגדרה|הגדרות|תעדכן|עדכן|תפעיל|הפעל|תכבה|כבה|תחליף|החלף|תסדר|סדר|תשלח|שלח|תבדוק|בדוק|תחקור|חקור|תאמת)|קריינ|תפריט|פתיח|הקש|שגיאה|תקלה|ימות|הקראה|הודעה|הקלטה|מוזיק|מנגינה|לא עובד|לא עשית|לא ביצעת|למה לא/;
export function requestWeight(texts = []) {
  const t = texts.map(x => String(x || '')).join(' \n ');
  return (!t.trim() || HEAVY_RE.test(t) || ACTION_RE.test(t) || t.length > 220) ? 'heavy' : 'light';
}
// 17.12 (owner: "as good and as fast as possible, without limits"; request 158: an agent job on
// Hydrogen made 31 calls in 17 minutes - each call thinks ~30 s - and burnt its ~20-a-day quota).
// An agent job makes many short tool calls, so a heavy request now starts on the newest full
// Flash model (fast, strong at tools, a much larger daily quota); Hydrogen comes right after it.
export function orderForWeight(models = [], weight = 'heavy') {
  const best = models.filter(m => /hydrogen/.test(m)), lite = models.filter(m => /lite/.test(m) && !/hydrogen/.test(m));
  const flash = models.filter(m => !best.includes(m) && !lite.includes(m));
  return weight === 'light' ? [...flash, ...lite, ...best] : [...flash.slice(0, 1), ...best, ...flash.slice(1), ...lite];
}
if (import.meta.url === 'file://' + process.argv[1]) {
  const [cmd, ...a] = process.argv.slice(2);
  const j = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return {}; } };
  if (cmd === 'pending') console.log(pendingIds(j(a[0]), j(a[1]), j(a[2]), a[3] || '').join(' '));
  else if (cmd === 'verify') { let t = ''; try { t = readFileSync(a[2], 'utf8'); } catch {} let q = null; try { q = a[3] ? j(a[3]) : null; } catch {} const r = verifyReadBack(j(a[0]), j(a[1]), t, q, a[4] === '1', a[5] ? String(a[5]).split(/[\s,]+/).filter(Boolean) : null); process.stderr.write('unread ' + r.downgraded.join(',') + '\n'); console.log(JSON.stringify(r.answers, null, 1)); }
  else if (cmd === 'mark') { const r = markEngine(j(a[0]), j(a[1]), a[2]); process.stderr.write('marked ' + r.marked.join(',') + '\n'); console.log(JSON.stringify(r.answers, null, 1)); }
  else if (['openrouter', 'groq', 'nvidia', 'mistral'].includes(cmd)) { const d = j(a[0]); const list = d.data || d.models || [];
    const f = { openrouter: pickOpenrouterModels, groq: pickGroqModels, nvidia: pickNvidiaModels, mistral: pickMistralModels }[cmd]; console.log(f(list).join(' ')); }
  else if (cmd === 'zen') { let t = ''; try { t = readFileSync(a[0], 'utf8'); } catch {} console.log(pickZenModels(t).join(' ')); }
  else if (cmd === 'weight') { const r = j(a[0]); const ids = new Set(String(a[1] || '').split(/\s+/).filter(Boolean));
    const list = (r.requests || []).filter(x => ids.has(String(x.id))); console.log(requestWeight(list.map(x => x.text))); }
  else if (cmd === 'order') console.log(orderForWeight(a.slice(1), a[0]).join('\n'));
  else if (cmd === 'classify') { let t = ''; try { t = readFileSync(a[0], 'utf8'); } catch {} console.log(classifyFailure(t)); }
  else if (cmd === 'why') { let t = ''; try { t = readFileSync(a[0], 'utf8'); } catch {} console.log(classifyRun(t, a[1])); }
  else { console.error('usage: pending|mark|classify|why'); process.exit(2); }
}
