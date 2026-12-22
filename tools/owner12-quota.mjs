// Extension 12 (owner, 17.12): "tell me about the keys whose quota ran out".
// How many Gemini keys still have quota today, from the same day list the pool
// uses (a key+model pair is on it once Google said its DAILY quota is used up).
// No key is printed: only counts.
//   node owner12-quota.mjs <keys-file> <models comma list> <used-file>... > quota.json
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const pairId = (model, key) => createHash('sha256').update(model + '|' + key).digest('hex').slice(0, 12);

export function geminiQuota(keys = [], models = [], used = new Set()) {
  let full = 0, some = 0, none = 0; const perModel = {};
  for (const m of models) perModel[m] = 0;
  for (const k of keys) {
    let u = 0;
    for (const m of models) if (used.has(pairId(m, k))) { u++; perModel[m]++; }
    if (u === 0) none++; else if (u === models.length) full++; else some++;
  }
  return { keys: keys.length, models: models.length, allUsed: full, partlyUsed: some, fresh: none, perModel };
}

if (import.meta.url === 'file://' + process.argv[1]) {
  const [keysFile, models, ...usedFiles] = process.argv.slice(2);
  const read = f => { try { return readFileSync(f, 'utf8').split('\n').map(s => s.trim()).filter(Boolean); } catch { return []; } };
  const used = new Set(usedFiles.flatMap(read));
  process.stdout.write(JSON.stringify(geminiQuota(read(keysFile), String(models || '').split(',').filter(Boolean), used)));
}
