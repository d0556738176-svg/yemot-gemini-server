// Owner, 19.11: every hour of every channel is uploaded to Yemot by itself
// when the hour ends, and kept for good (never deleted). The newest
// broadcast of an hour plays first, then the days before it.
//   folder: ivr2:/5/9/<channel>/<HH>   one file per day: 000.wav (first day),
//   001.wav (next day)... ; start=max = the newest first, going back in days.
// Keys exactly like extension 7: 1 +10s, 3 -10s, 4 = the day before,
// 6 = the day after, 7 +3 min, 5 pause; 0 = back to the hours, # = main menu.
// Each hour is one file mastered like the downloads (WAV 16 kHz mono 16-bit,
// low cut 100 Hz, gentle noise reduction, peak -2 dB); Yemot joins a big
// file sent in parts. One hour is published at a time, to keep the server light.
import { spawn } from 'node:child_process';
import { promises as fs, existsSync, readFileSync, writeFileSync, renameSync, openSync, writeSync, fsyncSync, closeSync, copyFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PLAY_KEYS } from './branch2-ext7.js';
import { REC_DIR, masterSpeech, israelParts } from './tv-recorder.js';
import { SYSTEM_FFMPEG } from './live-relay.js';

const STATE_FILE = path.join(REC_DIR, 'published.json');
// Owner request 63: a power cut must not wipe the list of published hours
// (it would upload the last 24 hours again). Written to disk before the
// rename, with a .bak copy that is read when the main file is damaged.
const loadState = () => {
  for (const f of [STATE_FILE, STATE_FILE + '.bak']) {
    try { const o = JSON.parse(readFileSync(f, 'utf8')); if (o && typeof o === 'object') return o; } catch {}
  }
  return {};
};
const saveState = s => {
  try {
    const data = JSON.stringify(s);
    const fd = openSync(STATE_FILE + '.tmp', 'w');
    try { writeSync(fd, data); fsyncSync(fd); } finally { closeSync(fd); }
    try { copyFileSync(STATE_FILE, STATE_FILE + '.bak'); } catch {}
    renameSync(STATE_FILE + '.tmp', STATE_FILE);
  } catch {}
};

export const replayLog = []; // last publications (ok / error), for the status page
const note = x => { replayLog.unshift({ at: new Date().toISOString(), ...x }); replayLog.length = Math.min(replayLog.length, 40); };

export const hourFolder = (key, hour) => 'ivr2:/5/9/' + key + '/' + String(hour).padStart(2, '0');

export function hourIni(key, title, hour) {
  const keys = { ...PLAY_KEYS };
  delete keys.control_play9; delete keys.api_hangup_send; // dubbing: not for TV
  // Owner request 69: 8 = when this broadcast was recorded and when it went up
  // (answered by this server, api_link below); without an address no key 8.
  delete keys.control_play8;
  keys.control_play0 = 'go_to_folder';
  keys.playfile_control_play_0_goto = '/5/9/' + key;
  keys['control_play#'] = 'go_to_folder';
  keys['playfile_control_play_#_goto'] = '/';
  // start=max: the newest day of this hour first, then back day by day
  // (the same order extension 7 uses for the newest songs).
  // Owner, 7.12: 4 / 6 jump 1 file, or 10, 20, 30 ... pressed again in a row -
  // answered by this server (api_link); without an address the keys stay Yemot's own.
  const base = String(process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
  // 15.12 (owner): 4 / 6 are always Yemot's own one-day steps (no jumps of 10,
  // and they work with the server down); only key 8 asks the server.
  keys.control_play4 = 'minus'; keys.control_play6 = 'plus';
  if (base) { keys.api_link = base + '/yemot-media'; keys.control_play8 = 'send_api'; keys.api_hangup_send = 'no'; }
  return ['type=playfile', 'title=' + title + ' שעה ' + hour, 'start=max', ...Object.entries(keys).map(([k, v]) => k + '=' + v), 'ext5_tv=yes'].join('\n') + '\n';
}

const HEB_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const HEB_DAYS = ['יום ראשון', 'יום שני', 'יום שלישי', 'יום רביעי', 'יום חמישי', 'יום שישי', 'שבת'];
// Key 8 in the replays (owner request 69): sentences telling which broadcast
// this file is and when it went up, so he knows he hears something current.
// dir = /5/9/<channel>/<HH>, file = 000 / 001 ...; null when unknown.
export function replayDetails(dir, file, channels, now = new Date(), st = loadState()) {
  const m = String(dir).match(/^\/5\/9\/(\d)\/(\d\d)\/?$/); if (!m) return null;
  const ch = channels.find(c => c.key === m[1]);
  const id = st.folders?.[m[1] + '/' + Number(m[2])]?.days?.[String(file).padStart(3, '0')];
  if (!ch || !id) return null;
  const d = st.done?.[m[1] + '/' + id];
  const y = Number(id.slice(0, 4)), mo = Number(id.slice(4, 6)), da = Number(id.slice(6, 8)), h = Number(id.slice(9, 11));
  const dow = HEB_DAYS[new Date(Date.UTC(y, mo - 1, da, 12)).getUTCDay()];
  const out = ['השידור של ' + ch.title + ', ' + dow + ' ' + da + ' ב' + HEB_MONTHS[mo - 1] + ', משעה ' + h + ' עד ' + ((h + 1) % 24) + (d?.minutes ? ', באורך ' + d.minutes + ' דקות' : '')];
  if (d?.at) {
    const at = new Date(d.at), t = israelParts(at), tn = israelParts(now);
    const clock = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hour12: false }).format(at);
    const [hh, mm] = clock.split(':').map(Number);
    const whenDay = t.ymd === tn.ymd ? 'היום' : t.ymd === israelParts(new Date(now.getTime() - 86400000)).ymd ? 'אתמול' : 'ב' + Number(t.ymd.slice(6, 8)) + ' ל' + HEB_MONTHS[Number(t.ymd.slice(4, 6)) - 1];
    out.push('הוא עלה לימות ' + whenDay + ' בשעה ' + hh + ' ו' + (mm === 0 ? 'אפס אפס' : mm) + ' דקות');
  }
  const newest = Math.max(...Object.keys(st.folders[m[1] + '/' + Number(m[2])].days).map(Number));
  if (Number(file) === newest) out.push('זה השידור האחרון שעלה בשעה הזאת');
  else out.push('זה שידור ישן יותר, ויש מאותה שעה שידור חדש ממנו');
  return out;
}

// The hours of a channel that already have something in Yemot.
// 9.12: an hour already made (its recordings may be gone - never fill it again).
export function hourDone(key, id) { return !!(loadState().done || {})[key + '/' + id]; }

// 10.12: the published hours with their length, for the owner's morning report.
export function doneHours() { return loadState().done || {}; }

export function publishedHours(key) {
  const st = loadState();
  const out = new Set();
  for (const id of Object.keys(st.done || {})) { const m = id.match(/^(\d)\/\d{8}-(\d\d)$/); if (m && m[1] === key) out.add(Number(m[2])); }
  return [...out].sort((a, b) => a - b);
}

// Recorded hours that are over and not yet published: { ch, id, hour, files }.
export async function hoursToPublish(channels, now = new Date()) {
  const st = loadState(); const done = st.done || {};
  const cur = israelParts(now);
  const curId = cur.ymd + '-' + String(cur.hour).padStart(2, '0');
  const out = [];
  for (const ch of channels) {
    const names = await fs.readdir(path.join(REC_DIR, ch.key)).catch(() => []);
    const groups = {};
    for (const n of names) { const m = n.match(/^(\d{8})-(\d\d)\d{4}\.mp3$/); if (m) (groups[m[1] + '-' + m[2]] ||= []).push(n); }
    for (const [id, files] of Object.entries(groups)) {
      if (id >= curId) continue; // still being recorded
      if (done[ch.key + '/' + id]) continue;
      out.push({ ch, id, hour: Number(id.slice(9)), files: files.sort().map(n => path.join(REC_DIR, ch.key, n)) });
    }
  }
  out.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  // Hours to make again in place (same file number), e.g. after a sound fix.
  for (const [k, number] of Object.entries(st.redo || {})) {
    const m = k.match(/^(\d)\/(\d{8}-(\d\d))$/); if (!m) continue;
    const ch = channels.find(c => c.key === m[1]); if (!ch) continue;
    const names = (await fs.readdir(path.join(REC_DIR, ch.key)).catch(() => [])).filter(n => n.startsWith(m[2]) && /\.mp3$/.test(n)).sort();
    if (!names.length) continue;
    out.push({ ch, id: m[2], hour: Number(m[3]), files: names.map(n => path.join(REC_DIR, ch.key, n)), number });
  }
  return out;
}

// Marks a channel's published hours whose recordings are still here, to be
// made again in place (owner, 21.11: channel 13's hiss). Returns how many.
export async function markRedo(key) {
  const st = loadState(); st.redo ||= {};
  const names = await fs.readdir(path.join(REC_DIR, key)).catch(() => []);
  let n = 0;
  for (const [id, d] of Object.entries(st.done || {})) {
    const m = id.match(/^(\d)\/(\d{8}-\d\d)$/);
    if (!m || m[1] !== key || !d?.file) continue;
    if (!names.some(x => x.startsWith(m[2]) && x.endsWith('.mp3'))) continue;
    st.redo[id] = d.file; n++;
  }
  saveState(st);
  return n;
}

const norm = t => String(t || '').replace(/\r/g, '').trim();
async function saveSettings(folder, want, io) {
  let saved = io.getText ? norm(await io.getText(folder + '/ext.ini').catch(() => '')) === norm(want) : false;
  for (let a = 1; a <= 3 && !saved; a++) {
    try { await io.putText(folder + '/ext.ini', want); } catch {
      if (io.update) { const settings = Object.fromEntries(want.trim().split('\n').map(l => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)]; })); await io.update(folder, settings).catch(() => {}); }
    }
    saved = io.getText ? norm(await io.getText(folder + '/ext.ini').catch(() => '')) === norm(want) : true;
    if (!saved) await new Promise(r => setTimeout(r, 1500 * a));
  }
  if (!saved) throw new Error('playback settings not saved in Yemot');
}

// Owner, request 208 (22.12): each replay hour opens with a spoken message
// ("<channel> hour <H>") as M1000.tts, so the caller hears which hour is
// playing (the phone simulator flagged the replay folders for having no
// opening message). Made once and again only when missing or different.
export async function ensureHourMessage(folder, title, hour, io) {
  const text = title + ' שעה ' + hour;
  try {
    const have = io.getText ? await io.getText(folder + '/M1000.tts').catch(() => null) : null;
    if (have !== null && norm(have) === text) return 'same';
    await io.putText(folder + '/M1000.tts', text);
    return 'made';
  } catch (e) {
    io.log?.warn?.('[TV REPLAY] hour opening message not saved', { folder, message: String(e?.message || e).slice(0, 120) });
    return 'failed';
  }
}

// One recorded hour -> one phone file in Yemot, under the folder's next number.
export async function publishHour(item, io) {
  const { ch, id, hour, files } = item;
  const folder = hourFolder(ch.key, hour);
  let f0 = (loadState().folders || {})[ch.key + '/' + hour];
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tvpub-'));
  try {
    if (!f0 && !item.number) {
      // First publication into this folder: anything left from the earlier
      // on-demand layout is cleared, so the numbers mean days.
      const dir = await io.list?.(folder).catch(() => null);
      for (const f of dir?.files || []) { const n = String(f.name || ''); if (/^\d{3}\.wav$/i.test(n)) await io.del(folder + '/' + n).catch(() => {}); }
      f0 = { next: 0, days: {} };
    }
    const bin = SYSTEM_FFMPEG.find(b => existsSync(b)) || 'ffmpeg';
    // 4.12 (owner: channel 12's 14:00 hour came out ~2 minutes): the pieces were
    // joined as MP3 files, and pieces cut short by a stalled stream (killed
    // recorder, no header, odd time stamps) made the join stop early. Each
    // piece is now decoded on its own to PCM and the PCM pieces are joined;
    // what each piece gave is logged, so a short hour can be traced.
    const decoded = [], stats = [];
    for (const f of files) {
      const w = path.join(tmp, 'p' + decoded.length + '.wav');
      await new Promise(res => {
        const p = spawn(bin, ['-hide_banner', '-loglevel', 'error', '-y', '-i', f, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', w], { stdio: ['ignore', 'ignore', 'ignore'] });
        p.on('error', () => res()); p.on('close', () => res());
      });
      const st = await fs.stat(w).catch(() => null);
      const sec = st ? Math.max(0, (st.size - 44) / 32000) : 0;
      stats.push({ f: path.basename(f), kb: Math.round(((await fs.stat(f).catch(() => null))?.size || 0) / 1024), sec: Math.round(sec) });
      if (sec >= 1) decoded.push(w);
    }
    io.log?.info?.('[TV REPLAY] pieces of the hour', { key: ch.key, id, pieces: stats.map(x => x.f.slice(9, 15) + ':' + x.kb + 'KB:' + x.sec + 's').join(' ') });
    { const total = stats.reduce((a, x) => a + x.sec, 0); if (total < 3540) io.log?.warn?.('[TV REPLAY] short hour (a hole in the recording)', { key: ch.key, id, seconds: total, missingSec: 3600 - total }); }
    if (!decoded.length) throw new Error('no audio in the recorded pieces of the hour');
    const list = path.join(tmp, 'list.txt');
    await fs.writeFile(list, decoded.map(f => "file '" + f.replace(/'/g, "'\\''") + "'").join('\n'));
    const raw = path.join(tmp, 'hour.raw.wav');
    await new Promise((res, rej) => {
      // At most one hour (23.11: a recorder restart inside an hour gave channel 12
      // two overlapping recordings; the joined hour was too long for Yemot).
      const p = spawn(bin, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-t', '3600', '-c:a', 'pcm_s16le', raw], { stdio: ['ignore', 'ignore', 'pipe'] });
      let e = ''; p.stderr.on('data', d => { e = (e + d).slice(-300); });
      p.on('error', rej); p.on('close', c => c === 0 ? res() : rej(new Error('joining the hour failed: ' + e.trim().slice(-160))));
    });
    const out = path.join(tmp, 'hour.wav');
    const m = await masterSpeech(raw, out);
    await fs.unlink(raw).catch(() => {});
    f0 ||= { next: 0, days: {} };
    const redo = !!item.number;
    const number = redo ? item.number : String(f0.next).padStart(3, '0');
    // Settings first: writing them creates the folder in Yemot (measured 19.11:
    // folders 5/1-5/9 were created that way), and a big file sent in parts is
    // moved into its folder at the end - which fails when the folder is missing.
    await saveSettings(folder, hourIni(ch.key, ch.title, hour), io);
    await ensureHourMessage(folder, ch.title, hour, io);
    // Made again in place: the old file goes first, so the new one takes its
    // number (a big file joined in parts is moved into place at the end).
    if (redo) await io.del(folder + '/' + number + '.wav').catch(() => {});
    for (let a = 1; ; a++) {
      try { await io.upload(out, folder + '/' + number + '.wav'); break; }
      catch (e) { if (a >= 3) throw e; await new Promise(r => setTimeout(r, 5000 * a)); }
    }
    const s2 = loadState(); s2.done ||= {}; s2.folders ||= {};
    if (!redo) { f0.days[number] = id; f0.next++; s2.folders[ch.key + '/' + hour] = f0; }
    if (s2.redo) delete s2.redo[ch.key + '/' + id];
    s2.done[ch.key + '/' + id] = { file: number, minutes: Math.round((m?.durationSec || 0) / 60), at: new Date().toISOString(), ...(m?.hissCut ? { hissCut: true } : {}) };
    saveState(s2);
    // Owner, 28.11: what is saved in Yemot does not stay on the server. Once
    // Yemot confirms the hour's file is there (size > 0), the hour's
    // recordings are deleted from the server at once (they used to stay 48
    // hours - about 10 GB). Not confirmed: they stay, and the 48-hour rule
    // removes them later.
    if (io.exists) {
      const ok = await io.exists(folder + '/' + number + '.wav').catch(() => false);
      if (ok) { let n = 0; for (const f of files) { if (await fs.unlink(f).then(() => true, () => false)) n++; } io.log?.info?.('[TV REPLAY] hour in Yemot; recordings deleted from the server', { key: ch.key, id, files: n }); }
    }
    // Owner, 9.12: an hour shorter than 59 minutes is told to him at once (12 / 5), with what is missing.
    if ((m?.durationSec || 0) < 3540) {
      const min = Math.round((m?.durationSec || 0) / 60), h = Number(id.slice(9, 11)), d = id.slice(6, 8) + '.' + id.slice(4, 6);
      const text = 'התראה מהשידורים החוזרים: השעה ' + h + ' של ' + ch.title + ', מתאריך ' + d + ', יצאה ' + min + ' דקות בלבד ולא שעה מלאה. ההקלטה ' + (stats.length ? 'הייתה חסרה, וההשלמה מהשידור השמור של הערוץ לא הצליחה להשלים הכול' : 'לא הייתה') + '.';
      fetch('http://127.0.0.1:' + (process.env.MAIN_LOCAL_PORT || 3000) + '/owner12-alert', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(5000) }).catch(() => {});
      io.log?.warn?.('[TV REPLAY] short hour told to the owner', { key: ch.key, id, minutes: min });
    }
    note({ key: ch.key, hour: id, ok: true, file: number, minutes: Math.round((m?.durationSec || 0) / 60), ...(redo ? { redo: true } : {}), ...(m?.hissCut ? { hissCut: true } : {}) });
    io.log?.info?.('[TV REPLAY] hour published', { key: ch.key, id, file: number });
    return folder.replace(/^ivr2:/, '');
  } catch (e) {
    note({ key: ch.key, hour: id, ok: false, files: files.length, error: String(e?.message || e).slice(0, 600) });
    throw e;
  } finally { await fs.rm(tmp, { recursive: true, force: true }).catch(() => {}); }
}

// Owner, 28.11: hours published before this rule still have their
// recordings on the server. Each round clears them: an hour already marked
// done whose file Yemot confirms (exists, size > 0) leaves the server. A few
// hours a round, so Yemot is not flooded with checks.
export async function clearPublished(io, max = 40) {
  if (!io.exists) return 0;
  const st = loadState(); let hours = 0;
  for (const [k, d] of Object.entries(st.done || {})) {
    if (hours >= max) break;
    const m = k.match(/^([^/]+)\/((\d{8})-(\d\d))$/); if (!m || !d?.file) continue;
    const names = (await fs.readdir(path.join(REC_DIR, m[1])).catch(() => [])).filter(n => n.startsWith(m[2]) && /\.mp3$/.test(n));
    if (!names.length) continue;
    if (st.redo?.[k]) continue; // waiting to be made again: needs its recordings
    hours++;
    if (!(await io.exists(hourFolder(m[1], Number(m[4])) + '/' + d.file + '.wav').catch(() => false))) continue;
    for (const n of names) await fs.unlink(path.join(REC_DIR, m[1], n)).catch(() => {});
    io.log?.info?.('[TV REPLAY] old recordings of an hour already in Yemot deleted', { hour: k, files: names.length });
  }
  return hours;
}

// Runs every few minutes: publishes every finished hour, oldest first, one
// at a time. A failure stops the round; the next round tries again.
let running = false;
// 9.12 (owner: changes to the system must not hurt the replays): a deploy waits while an hour is being made (/busy).
export const isPublishing = () => running;
export const failedAt = new Map(); // hour -> { at, tries } (this server run)
let inisRefreshed = false;
// Once per server run: the settings of every hour folder already in Yemot are
// brought up to date (a new key, e.g. 8 = details), not only when that hour
// is next published.
export async function refreshInis(channels, io) {
  const st = loadState(); let n = 0;
  for (const k of Object.keys(st.folders || {})) {
    const m = k.match(/^(\d)\/(\d+)$/); const ch = channels.find(c => c.key === m?.[1]); if (!ch) continue;
    const folder = hourFolder(ch.key, Number(m[2]));
    try { await saveSettings(folder, hourIni(ch.key, ch.title, Number(m[2])), io); n++; } catch (e) { io.log?.warn?.('[TV REPLAY] settings not refreshed', { folder, message: String(e?.message || e).slice(0, 120) }); }
  }
  return n;
}
export async function publishPending(channels, io, now = Date.now()) {
  if (running) return 0; running = true;
  if (!inisRefreshed) { inisRefreshed = true; await refreshInis(channels, io).catch(() => {}); }
  let n = 0, failures = 0;
  try {
    // Owner, 9.12: full 60-minute hours. Before an hour is made, what no
    // recording covers is cut out of the channel's stream window (tv-fill.js);
    // hours with nothing recorded at all (a power cut) are filled too, as far
    // back as the window reaches (4 hours). An hour is made once it has been
    // over for 3 minutes, so the recorder has written its end.
    const F = await import('./tv-fill.js');
    const bin = SYSTEM_FFMPEG.find(b => existsSync(b)) || 'ffmpeg';
    const done = loadState().done || {};
    for (const ch of channels) {
      for (let back = 4; back >= 1; back--) {
        const t = now - back * 3600000; const id = israelParts(new Date(t)).ymd + '-' + String(israelParts(new Date(t)).hour).padStart(2, '0');
        if (done[ch.key + '/' + id]) continue;
        const [from, to] = F.hourRange(id);
        if (now < to + 3 * 60000) continue;
        await F.fillRange({ key: ch.key, dir: path.join(REC_DIR, ch.key), recDir: REC_DIR, from, to, bin, log: io.log || console, now, freshStream: globalThis.tvFreshStream || null, extraUrls: (await import('./branch2-tv.js')).knownAddresses(ch.key) }).catch(() => 0);
      }
    }
    for (const item of await hoursToPublish(channels)) {
      if (!item.number && now < F.hourRange(item.id)[1] + 3 * 60000) continue; // not settled yet
      // One hour that fails (23.11: a Yemot error on channel 12's 16:00) must
      // not hold up every other channel: it waits and is tried again later
      // (5 min, then 10, 20... up to an hour); the round goes on to the next.
      const k = item.ch.key + '/' + item.id;
      const f = failedAt.get(k);
      if (f && now - f.at < Math.min(60, 5 * 2 ** (f.tries - 1)) * 60000) continue;
      try { await publishHour(item, io); n++; failedAt.delete(k); }
      catch (e) {
        failedAt.set(k, { at: now, tries: (f?.tries || 0) + 1 });
        io.log?.warn?.('[TV REPLAY] hour not published; tried again later', { key: item.ch.key, id: item.id, message: String(e?.message || e).slice(0, 160) });
        if (++failures >= 3) break; // Yemot itself in trouble: next round
      }
    }
  } finally { running = false; }
  return n;
}
