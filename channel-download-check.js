// 29.12 (owner): does the newest programme of each channel really come down? Same search list and same downloader as the
// phone, one after another in the background; each file is measured and erased.
import { promises as fs, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CHANNELS, channelSearch } from './channel-catalog.js';
import { registerWebItem } from './web-items.js';

const WORDS = { fm103: 'התוכנית המלאה', kolbarama: 'המהדורה המרכזית', kolchai: 'מהדורת הבוקר' };
let running = false, startedAt = 0, report = {};
export const downloadReport = () => ({ running, startedAt: startedAt ? new Date(startedAt).toISOString() : null, channels: report });

export async function checkOne(key, { search = channelSearch, download = null, seconds = null } = {}) {
  const c = CHANNELS[key], t = Date.now(), done = () => Math.round((Date.now() - t) / 1000);
  let words = WORDS[key] || (c.main ? 'המהדורה המרכזית' : '');
  let found = await search(words, c.hosts[0], { words });
  if (!found?.ready?.length) found = await search('', c.hosts[0], { words: '' });
  const item = found?.ready?.[0], up = found?.official?.[0];
  if (!item && !up) return { ok: false, why: 'nothing to play in the list', took: done() };
  const id = item ? registerWebItem(item) : up.id, title = (item || up).title;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ivr-chk-')), out = path.join(dir, 'a.mka');
  try {
    const D = download ? null : await import('./youtube-direct.js');
    const ffmpegPath = ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(b => existsSync(b)) || 'ffmpeg';
    const r = await (download || D.directDownload)(id, out, { mode: 'audio', maxBytes: 4096 * 1024 * 1024, ffmpegPath, signal: AbortSignal.timeout(12 * 60000) });
    const sec = Math.round((await (seconds || D.fileSeconds)(out)) || 0);
    return { ok: sec >= 60, title, listedSec: item?.durationSec || null, fileSec: sec || null, mb: Math.round((r?.bytes || 0) / 1e5) / 10, by: r?.client || null, took: done() };
  } catch (e) { return { ok: false, title, why: String(e?.message || e).replace(/https?:\/\/\S+/g, '(address)').slice(0, 200), took: done() }; }
  finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}
export function startDownloadCheck(only = '') {
  if (running || Date.now() - startedAt < 20 * 60000) return false;
  running = true; startedAt = Date.now(); const keys = Object.keys(CHANNELS).filter(k => !only || only.split(',').includes(k)); report = {};
  (async () => {
    const { waitForRoom } = await import('./resource-guard.js');
    for (const k of keys) { await waitForRoom({ maxWaitMs: 5 * 60000, label: 'channel download check' }).catch(() => {}); report[k] = { ok: null, why: 'now' }; report[k] = await checkOne(k).catch(e => ({ ok: false, why: String(e?.message || e).slice(0, 160) })); try { console.info('[CHANNEL_CHECK]', k, report[k]); } catch {} }
  })().finally(() => { running = false; });
  return true;
}
