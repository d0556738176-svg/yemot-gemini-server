// Owner, 9.12: what is downloaded from extension 2 keys 7-9 also goes to the
// top-level folder "הנבחרים" - the same MP3 as the אודיו copy (best sound,
// picture, all the details), saved by saveAudioCopyNow(..., { kind: 'chosen' }).
// The list waits on Yemot (not in memory), so a power cut or a restart only
// delays a copy: each one is tried again (15 min, 30, 1 h ... up to 6 h apart,
// 12 tries) until it is in the folder. A song already in the folder is not
// saved twice.
import * as DEST from './download-dest.js';
const LIST = 'ivr2:/2/youtubejobs/chosen_pending.json';
export const chosenStatus = { at: null, pending: 0, last: [] };
const STARTED = Date.now();
let store = null, saveNow = null, timer = null;

export function useChosenCopies(deps) {
  store = deps.store; saveNow = deps.saveNow;
  if (!timer) { timer = setInterval(() => { void runDue(); }, 2 * 60 * 1000); timer.unref?.(); }
  setTimeout(() => { void runDue(); }, 60 * 1000).unref?.();
}
async function readList() { return (await store.read(LIST).catch(() => null)) || { items: {} }; }
// 29.12: kind 'news' / 'files' = a sound asked with key 8 / 9 on a playing file whose first try failed.
export async function addChosenCopy(videoId, title = '', { kind = '', dest: askedDest = null, waitMs = 0 } = {}) {
  const id = String(videoId || '').trim();
  if (!store || !/^[A-Za-z0-9_-]{11}$/.test(id)) return false;
  // 28.12: the destination of extension 11 (Yemot / Drive) is kept with the song, through restarts too.
  const dest = askedDest || DEST.destOf(id), key = kind ? id + '|' + kind + (dest === 'drive' ? '|drive' : '') : id;
  await update(l => { if (!l.items[key] || (dest && l.items[key].dest !== dest)) l.items[key] = { ...(kind ? { kind } : {}), title: String(title || '').slice(0, 120), at: new Date().toISOString(), tries: 0, nextAt: waitMs ? Date.now() + waitMs : 0, ...(dest ? { dest } : {}) }; });
  setTimeout(() => { void runDue(); }, 3000).unref?.();
  return true;
}
export function backoffMs(tries) { return Math.min(6 * 3600e3, 15 * 60e3 * 2 ** Math.max(0, tries - 1)); }
// 31.12: the list is changed by one writer at a time, and two saves run side by side: a recording of two hours no
// longer holds back the song asked after it.
// Yemot busy for a moment is not an empty list: asked again, and if it still does not answer nothing is written over it.
export async function sureRead(read, waits = [0, 1500, 5000, 15000]) { let last; for (const w of waits) { if (w) await new Promise(x => setTimeout(x, w)); try { return await read(); } catch (e) { if (e?.code === 'cache_invalid') return null; last = e; } } throw last; }
let turn = Promise.resolve();
function update(fn) { const run = async () => { const l = (await sureRead(() => store.read(LIST))) || {}; l.items ||= {}; await fn(l); await store.write(LIST, l); return l; }; const p = turn.then(run, run); turn = p.catch(() => {}); return p; }
const inWork = new Set();
async function one(id, it) {
  let r = null, err = null;
  const vid = id.split('|')[0];
  if (it.dest) DEST.mark(vid, it.dest);
  try { r = await (it.dest ? DEST.runPinned : DEST.runWith)(it.dest || null, () => saveNow(vid, it.kind || 'chosen')); } catch (e) { err = e; }
  await update(fresh => {
    if (!fresh.items[id]) return;
    if (r && (r.already || r.saved || r.running)) {
      if (!r.running) delete fresh.items[id];
      else { fresh.items[id].nextAt = Date.now() + 5 * 60e3; fresh.items[id].at = new Date().toISOString(); }
      chosenStatus.last.unshift({ id, at: new Date().toISOString(), ok: !r.running, saved: r.saved ? (Array.isArray(r.saved) ? r.saved.map(x => x.remote || x).join(' | ') : String(r.saved)) : r.already ? 'already' : 'running' });
    } else {
      const x = fresh.items[id]; x.tries = (x.tries || 0) + 1; x.error = String(err?.message || err || 'failed').slice(0, 120);
      if (x.tries >= 12) { delete fresh.items[id]; console.warn('[CHOSEN] copy given up after 12 tries', { videoId: id, error: x.error }); }
      else x.nextAt = Date.now() + backoffMs(x.tries);
      chosenStatus.last.unshift({ id, at: new Date().toISOString(), ok: false, error: x.error, tries: x.tries });
    }
    chosenStatus.last.splice(20);
  });
}
export async function runDue(now = Date.now()) {
  if (!store || !saveNow) return;
  try {
    const l = await readList(); l.items ||= {};
    chosenStatus.at = new Date(now).toISOString(); chosenStatus.pending = Object.keys(l.items).length; chosenStatus.inWork = [...inWork];
    const mine = [];
    for (const [id, it] of Object.entries(l.items)) {
      if (inWork.size >= 2) break;
      if (inWork.has(id)) continue;
      // A save cut by a restart goes on right after it; its waiting time was only for the run that was cut.
      const cut = !it.tries && Date.parse(it.at || '') < STARTED;
      if (!cut && (it.nextAt || 0) > Date.now()) continue;
      inWork.add(id);
      mine.push(one(id, it).catch(e => console.warn('[CHOSEN] round skipped', { message: String(e?.message || e).slice(0, 120) })).finally(() => { inWork.delete(id); setTimeout(() => { void runDue(); }, 5000).unref?.(); }));
    }
    await Promise.all(mine);
    chosenStatus.pending = Object.keys((await readList()).items || {}).length;
  } catch (e) { console.warn('[CHOSEN] round skipped', { message: String(e?.message || e).slice(0, 120) }); }
}
