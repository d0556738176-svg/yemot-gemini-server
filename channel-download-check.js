// 29.12 (owner): does the newest programme of each channel really come down? Same search list and same downloader as the
// phone, one after another in the background; each file is measured and erased.
import { promises as fs, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CHANNELS, channelSearch } from './channel-catalog.js';
import { siteLimits } from './hls-pieces.js';
import { registerWebItem } from './web-items.js';

const WORDS = { fm103: 'התוכנית המלאה', kolbarama: 'המהדורה המרכזית', kolchai: 'מהדורת הבוקר', kan: 'הבוקר הזה' };
let running = false, startedAt = 0, report = {};
export const downloadReport = () => ({ running, startedAt: startedAt ? new Date(startedAt).toISOString() : null, channels: report, siteLimits: siteLimits() });

export async function checkOne(key, { search = channelSearch, download = null, seconds = null, q = '', nth = 0, live = null } = {}) {
  const c = CHANNELS[key], t = Date.now(), done = () => Math.round((Date.now() - t) / 1000);
  let words = q || WORDS[key] || (c.main ? 'המהדורה המרכזית' : '');
  let found = await search(words, c.hosts[0], { words });
  const searchSec = done();
  if (!found?.ready?.length && !q) found = await search('', c.hosts[0], { words: '' });
  const item = found?.ready?.[nth], up = found?.official?.[0];
  if (!item && !up) return { ok: false, why: 'nothing to play in the list', inList: found?.ready?.length || 0, toCheck: found?.check?.length || 0, searchSec, took: done() };
  const told = [], onProgress = p => { const n = Math.floor(100 * p.done / p.total); if (Number.isFinite(n) && (!told.length || n >= told.at(-1)[1] + 8 || n < told.at(-1)[1])) told.push([done(), n]); live?.({ ok: null, why: 'now', percents: told.slice(-40), took: done() }); }; // [second, percent] as told on the phone
  const id = item ? registerWebItem(item) : up.id, title = (item || up).title;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ivr-chk-')), out = path.join(dir, 'a.mka');
  try {
    const D = download ? null : await import('./youtube-direct.js');
    const ffmpegPath = ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(b => existsSync(b)) || 'ffmpeg';
    const r = await (download || D.directDownload)(id, out, { mode: 'audio', maxBytes: 4096 * 1024 * 1024, ffmpegPath, onProgress, signal: AbortSignal.timeout(25 * 60000) });
    const sec = Math.round((await (seconds || D.fileSeconds)(out)) || 0);
    return { ok: sec >= 60, title, listedSec: item?.durationSec || null, fileSec: sec || null, mb: Math.round((r?.bytes || 0) / 1e5) / 10, by: r?.client || null, lines: r?.stats || undefined, searchSec, percents: told.slice(0, 40), took: done() };
  } catch (e) { return { ok: false, title, why: String(e?.message || e).replace(/https?:\/\/\S+/g, '(address)').slice(0, 1100), searchSec, percents: told.slice(0, 40), took: done() }; }
  finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}
export function startDownloadCheck(only = '', q = '', nth = 0) {
  if (running || Date.now() - startedAt < (q ? 2 : 20) * 60000) return false;
  running = true; startedAt = Date.now(); const keys = Object.keys(CHANNELS).filter(k => !only || only.split(',').includes(k)); report = {};
  (async () => {
    const { waitForRoom } = await import('./resource-guard.js');
    for (const k of keys) { await waitForRoom({ maxWaitMs: 5 * 60000, label: 'channel download check' }).catch(() => {}); report[k] = { ok: null, why: 'now' }; report[k] = await checkOne(k, { live: x => { report[k] = x; }, q: String(q).slice(0, 80), nth: Math.min(8, Math.max(0, Number(nth) || 0)) }).catch(e => ({ ok: false, why: String(e?.message || e).slice(0, 160) })); try { console.info('[CHANNEL_CHECK]', k, report[k]); } catch {} }
  })().finally(() => { running = false; });
  return true;
}
