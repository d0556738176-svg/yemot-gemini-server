// Owner, 16.12: a short question must not wait 10-20 minutes. A full agent run
// (reading instructions, many tool steps, writing the answer to git) costs dozens
// of model calls; a short question needs ONE: Gemini with Google Search answers it
// directly in spoken Hebrew. The run then writes the answer itself. Keys and models
// rotate exactly like the pool: a used-up day is skipped (same day list), a full
// minute moves on to the next pair.
//   node owner12-quick.mjs <keys-file> <models comma list> <used-file> <used-new-file> <question-file>
import { readFileSync, appendFileSync } from 'node:fs';
import { pairId, refusalKind } from './gemini-pool.mjs';

const API = process.env.GEMINI_QUICK_API || 'https://generativelanguage.googleapis.com/v1beta/models/';
export const QUICK_RULES = 'אתה עונה לבעל מערכת טלפונית, והתשובה מוקראת לו בטלפון. ענה בעברית מדוברת ופשוטה, במשפטים מלאים, בקצרה (עד חמישה משפטים), בלי רשימות, בלי סימנים ובלי קישורים. ' +
  'למידע עדכני (חדשות, מחירים, מזג אוויר, שעות, תוצאות) השתמש בחיפוש ואל תענה מהזיכרון. אם אינך בטוח, אמור זאת בפשטות.';

export function answerText(j) {
  const parts = j?.candidates?.[0]?.content?.parts || [];
  return parts.filter(p => p.text && !p.thought).map(p => p.text).join('').trim();
}

export async function quickAnswer({ keys, models, used = new Set(), onDayUsed = () => {}, question, fetchImpl = fetch, budgetMs = 180000, log = () => {} }) {
  const t0 = Date.now();
  for (const m of models) for (const k of keys) {
    if (Date.now() - t0 > budgetMs) return null;
    if (used.has(pairId(m, k))) continue;
    let r;
    try {
      r = await fetchImpl(API + m + ':generateContent', { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': k },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: QUICK_RULES }] }, contents: [{ role: 'user', parts: [{ text: question }] }], tools: [{ google_search: {} }] }),
        signal: AbortSignal.timeout(60000) });
    } catch (e) { log(`quick: ${m} -> ${String(e?.message || e).slice(0, 120)}`); continue; }
    if (r.ok) { const t = answerText(await r.json().catch(() => ({}))); if (t.length > 1) return { text: t, model: m }; continue; }
    const body = await r.text().catch(() => ''), kind = refusalKind(r.status, body);
    log(`quick: ${m} key ${keys.indexOf(k) + 1}/${keys.length} -> ${r.status} ${kind} ${body.replace(/\s+/g, ' ').slice(0, 160)}`);
    if (kind === 'day') { used.add(pairId(m, k)); onDayUsed(pairId(m, k)); }
    if (kind === 'model') break; // this model is not offered: next model
  }
  return null;
}

if (import.meta.url === 'file://' + process.argv[1]) {
  const [keysFile, models, usedFile, usedNewFile, qFile] = process.argv.slice(2);
  const keys = readFileSync(keysFile, 'utf8').split('\n').map(s => s.trim()).filter(Boolean);
  let used = new Set(); try { used = new Set(readFileSync(usedFile, 'utf8').split('\n').filter(Boolean)); } catch {}
  const r = await quickAnswer({ keys, models: models.split(',').filter(Boolean), used, question: readFileSync(qFile, 'utf8'),
    onDayUsed: id => { try { appendFileSync(usedNewFile, id + '\n'); } catch {} }, log: t => process.stderr.write(t + '\n') });
  if (!r) process.exit(1);
  process.stderr.write('quick answer by ' + r.model + '\n');
  process.stdout.write(r.text);
}
