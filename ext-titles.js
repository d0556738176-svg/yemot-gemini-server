// 29.12 (owner): the text in brackets next to each extension in Yemot's site ("11 (הורדת שירים וסרטונים) api")
// is the "title" line of its ext.ini. This takes that one line out, keeps every other line as it is, checks the
// result, and keeps the old titles on the server (they can be put back). New titles are not written (yemot-layout.js).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const API = 'https://www.call2all.co.il/ym/api/';
const BACKUP = '/var/lib/yemot-data/ext-titles-backup.json';
export const titlesStatus = { at: null };

const TITLE = /^[ \t]*title[ \t]*=(.*)(?:\r?\n|$)/gim;
export const withoutTitle = ini => String(ini).replace(TITLE, '');
const lines = t => String(t).replace(/\r/g, '').split('\n').map(x => x.trim()).filter(Boolean).join('\n');
// Extensions only: numbers, # and *; inside extension 11 its download folders too. Not Yemot's own folders, nor the server's data.
const isExtension = (parent, name) => /^(\d{1,3}|Hash|Star)$/i.test(name) || (parent === '/11' && !/^\./.test(name));

// The real numbers of Yemot are used here (raw), with no number mapping on the way.
function yemotIo() {
  const env = process.env, token = String(env.YEMOT_TOKEN || '').trim() || (env.YEMOT_API_USERNAME + ':' + env.YEMOT_API_PASSWORD);
  const f = (u, init = {}) => (globalThis.__yemotRawFetch || fetch)(u, { ...init, signal: AbortSignal.timeout(20000) }).then(r => r.json());
  return {
    dir: path => f(API + 'GetIVR2Dir?' + new URLSearchParams({ token, path })),
    read: async what => { const j = await f(API + 'GetTextFile?' + new URLSearchParams({ token, what })); return j?.responseStatus === 'OK' ? String(j.contents ?? '') : null; },
    write: async (what, contents) => { const j = await f(API + 'UploadTextFile', { method: 'POST', body: new URLSearchParams({ token, what, contents }) }); if (j?.responseStatus !== 'OK') throw new Error(String(j?.message || 'not written').slice(0, 80)); },
    backup: async titles => { let old = {}; try { old = JSON.parse(readFileSync(BACKUP, 'utf8')); } catch {} mkdirSync('/var/lib/yemot-data', { recursive: true }); writeFileSync(BACKUP, JSON.stringify({ ...old, ...titles }, null, 1)); },
  };
}

export async function removeTitles(io = yemotIo(), log = console, { maxFolders = 200, maxDepth = 3 } = {}) {
  const st = { at: new Date().toISOString(), checked: 0, removed: [], failed: [] };
  const queue = [['', 0]];
  while (queue.length && st.checked < maxFolders) {
    const [path, depth] = queue.shift();
    const d = await io.dir('ivr2:' + (path || '/')).catch(() => null);
    if (d?.responseStatus !== 'OK') continue;
    if (depth < maxDepth) for (const x of d.dirs || []) { const n = String(x?.name ?? x?.fileName ?? ''); if (n && isExtension(path, n)) queue.push([path + '/' + n, depth + 1]); }
    if (!path) continue; // the main menu's own settings are not touched
    st.checked++;
    const what = 'ivr2:' + path + '/ext.ini';
    try {
      const before = await io.read(what);
      if (!before) continue;
      const want = withoutTitle(before);
      if (want === before) continue;
      if (!lines(want)) { st.failed.push(path + ': title is the only line'); continue; }
      await io.backup({ [path]: [...before.matchAll(TITLE)].map(m => m[1].trim()).join(' | ') });
      await io.write(what, want);
      const after = await io.read(what);
      if (after !== null && lines(after) === lines(want)) { st.removed.push(path); continue; }
      if (after !== null) { await io.write(what, before); st.failed.push(path + ': changed otherwise, put back'); } else st.failed.push(path + ': not checked');
    } catch (e) { st.failed.push(path + ': ' + String(e?.message || e).slice(0, 80)); }
  }
  Object.assign(titlesStatus, st);
  log.info?.('[TITLES] descriptions in brackets removed', JSON.stringify(st));
  return st;
}
