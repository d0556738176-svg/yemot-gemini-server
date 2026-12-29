// 29.12 (owner: "I search for דוד גדסי and it finds another name"). The phone's speech recognition wrote
// "דוד אגדסי" (the end of "דוד" runs into the next word), the web spelling hints did not come in time, and the
// language model "corrected" it to another person, "דוד אגסי". The one who knows which names are really on
// YouTube is YouTube: its own search box completes "דוד גדסי" ten ways, "דוד אגדסי" not at all.
// So a name nobody on YouTube searches for is compared with the ways it is usually misheard, and the closest one
// that people do search for is taken. A name YouTube knows is never touched. Free, no key, never throws.
const URL_ = 'https://suggestqueries.google.com/complete/search';
const STEER = /^(?:חדש|חדשה|החדש|החדשה|אחרון|האחרון|שיר|השיר|שירים|שירי|של|את|עם|לי|תחפש|חפש|תשמיע|השמע|סרטון|הסרטון|קליפ|ערוץ|הערוץ|הרב|הזמר|מתוך)$/;
const HEB = /^[א-ת"'׳״]+$/;
const norm = s => String(s || '').normalize('NFKC').replace(/["'׳״.,!?\-–]/g, ' ').replace(/\s+/g, ' ').trim();

export async function suggestions(q, { fetchImpl = fetch, timeoutMs = 900 } = {}) {
  const u = new URL(URL_);
  for (const [k, v] of Object.entries({ client: 'firefox', ds: 'yt', hl: 'iw', gl: 'il', oe: 'utf-8', q })) u.searchParams.set(k, v);
  const r = await fetchImpl(u, { signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error('suggest ' + r.status);
  const j = JSON.parse(Buffer.from(await r.arrayBuffer()).toString('utf8'));
  return Array.isArray(j?.[1]) ? j[1].map(String) : [];
}
// How many of YouTube's completions really hold these words, in this order.
export function support(q, list) { const n = ' ' + norm(q) + ' '; return (list || []).filter(s => (' ' + norm(s) + ' ').includes(n)).length; }

// The usual mishearings of one Hebrew word on the phone, with how far each is from what was heard.
const CONFUSED = [['ט', 'ת'], ['כ', 'ק'], ['ח', 'כ'], ['ס', 'ש'], ['ס', 'צ'], ['ז', 'ס'], ['ד', 'ט'], ['ג', 'ק'], ['ב', 'פ'], ['ב', 'ו'], ['א', 'ע'], ['א', 'ה'], ['מ', 'נ']];
export function mishearings(word) {
  const out = new Map(), add = (w, c) => { if (w !== word && w.length >= 2 && !(out.get(w) <= c)) out.set(w, c); };
  if (!HEB.test(word) || word.length < 3) return out;
  if (/^[אעה]/.test(word) && word.length >= 4) add(word.slice(1), 1);           // אגדסי -> גדסי
  else add('א' + word, 1.5);
  for (let i = 1; i < word.length; i++) if (/[אעהוי]/.test(word[i])) add(word.slice(0, i) + word.slice(i + 1), 1.2);
  for (let i = 1; i < word.length; i++) for (const v of ['י', 'ו']) add(word.slice(0, i) + v + word.slice(i), 1.4);
  const fin = { 'כ': 'ך', 'מ': 'ם', 'נ': 'ן', 'פ': 'ף', 'צ': 'ץ' }, unfin = Object.fromEntries(Object.entries(fin).map(([a, b]) => [b, a]));
  for (let i = 0; i < word.length; i++) {
    const c = unfin[word[i]] || word[i], last = i === word.length - 1;
    for (const [a, b] of CONFUSED) { const o = c === a ? b : c === b ? a : null; if (o) add(word.slice(0, i) + (last ? fin[o] || o : o) + word.slice(i + 1), 2); }
  }
  return out;
}

const KNOWN = 3; // completions that make a name one that people search for
// -> { query, from, to } when a name in the words was misheard, else null.
export async function correctNames(text, { fetchImpl = fetch, budgetMs = 1500, maxLookups = 36, lookup = null } = {}) {
  const until = Date.now() + budgetMs;
  const ask = lookup || (q => suggestions(q, { fetchImpl, timeoutMs: Math.max(150, Math.min(900, until - Date.now())) }));
  const seen = new Map();
  const count = async q => { if (!seen.has(q)) seen.set(q, ask(q).then(l => support(q, l), () => null)); return seen.get(q); };
  try {
    const words = norm(text).split(' ').filter(Boolean);
    if (words.length < 2 || words.length > 8 || !words.some(w => HEB.test(w))) return null;
    if ((await count(words.join(' '))) >= KNOWN) return null; // everything said is known as it is
    const pairs = [];
    for (let i = 0; i + 1 < words.length; i++) if (HEB.test(words[i]) && HEB.test(words[i + 1]) && !STEER.test(words[i]) && !STEER.test(words[i + 1])) pairs.push(i);
    const own = await Promise.all(pairs.map(i => count(words[i] + ' ' + words[i + 1])));
    const good = new Set();
    pairs.forEach((i, k) => { if (own[k] >= KNOWN) { good.add(i); good.add(i + 1); } });
    let best = null, used = 0;
    for (const [k, i] of pairs.entries()) {
      if (own[k] === null || own[k] >= KNOWN || (good.has(i) && good.has(i + 1)) || Date.now() > until - 150) continue;
      const cands = [];
      if (!good.has(i + 1)) for (const [w, c] of mishearings(words[i + 1])) cands.push({ i: i + 1, w, c, q: words[i] + ' ' + w });
      if (!good.has(i)) for (const [w, c] of mishearings(words[i])) cands.push({ i, w, c: c + 0.3, q: w + ' ' + words[i + 1] });
      cands.sort((a, b) => a.c - b.c);
      const list = cands.slice(0, Math.max(0, Math.min(24, maxLookups - used))); used += list.length;
      const n = await Promise.all(list.map(x => count(x.q)));
      list.forEach((x, m) => {
        if (!(n[m] >= KNOWN)) return;
        const score = x.c - Math.min(10, n[m]) * 0.1; // the closest sound, and the better known among close ones
        if (!best || score < best.score) best = { ...x, score, n: n[m] };
      });
    }
    if (!best) return null;
    const fixed = [...words]; fixed[best.i] = best.w;
    return { query: fixed.join(' '), from: words[best.i], to: best.w, name: best.q, known: best.n };
  } catch { return null; }
}
