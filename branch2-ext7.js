// Extension 7: listen to the songs extension 2 downloaded, newest first.
//
// Yemot's playfile extension plays the highest-numbered file first and then
// goes down (documented default: with 000 and 001 it plays 001, then 000). So
// every newly prepared song is copied to /7 under the NEXT number and the
// order is automatically newest -> oldest, to the end.
//
// Keys (owner's layout 04.11; Yemot playfile control values, documented):
//   5 = wait                  -> pause; press 5 again to continue
//   1 = seconds_plus          -> 10 seconds forward
//   3 = seconds_minus         -> 10 seconds back
//   4 = minus                 -> the file uploaded before (older)
//   6 = plus                  -> the newer file
//   7 = minut_plus_amount1    -> 3 minutes forward (minut_plus_amount1=180000 ms)
//   0 = go_to_folder          -> back to the main menu (playfile_control_play_0_goto=/)
//   * = Yemot's own star menu (playlist settings), as before (owner, 12.11)
//   8 = send_api              -> the file's details, spoken (owner, 07.11)
//   9 = send_api              -> Hebrew dubbing of the file, after 1 = yes / 2 = no
export const PLAY_KEYS = {
  control_play1: 'seconds_plus',
  control_play3: 'seconds_minus',
  // Owner, 15.12 (replaces 7.12's jumps of 10 on 44 / 66): 4 = the older file,
  // 6 = the newer one, one file a press, always - Yemot's own keys, so they
  // work with the server down too (start=max: newest = highest number).
  control_play4: 'minus',
  control_play5: 'wait',
  control_play6: 'plus',
  control_play7: 'minut_plus_amount1',
  minut_plus_amount1: '180000',
  control_play0: 'go_to_folder',
  playfile_control_play_0_goto: '/',
  // 8 = the file's details spoken; 9 = Hebrew dubbing (asks 1/2 first).
  // Yemot sends the playing file (what) and position (PlayStop) to api_link
  // (set at start to <server>/yemot-media); playback then resumes there.
  control_play8: 'send_api',
  control_play9: 'send_api',
  api_hangup_send: 'no',
};
export const EXT7_PATH = 'ivr2:/7';
export const EXT7_SETTINGS = {
  type: 'playfile',
  title: 'השירים החדשים',
  start: 'max',
  ...PLAY_KEYS,
  // Owner, 27.11: 2 = delete this file from the whole system (asks 1 / 2).
  control_play2: 'send_api',
  // Remember where the caller stopped, so extension 8 can return there.
  save_last_play: 'yes',
};

// Lines of an ext.ini that set a key this layout does not use (e.g. an older
// "control_play2=seconds_minus") are removed so no stale key stays active.
export function stripUnusedKeys(iniText, settings) {
  return String(iniText || '').split(/\r?\n/).filter(line => {
    const m = /^\s*(control_play[0-9*#])\s*=/.exec(line);
    if (m) return m[1] in settings;
    const g = /^\s*playfile_control_play_([0-9*#])_goto\s*=/.exec(line);
    return !g || ('control_play' + g[1]) in settings;
  }).join('\n');
}

// Extension 8: return to the exact place the caller last stopped listening
// (Yemot's built-in "last_play" module; positions are saved by extension 7).
export const EXT8_PATH = 'ivr2:/8';
export const EXT8_SETTINGS = {
  type: 'last_play',
  ...PLAY_KEYS,
  title: 'חזרה למקום האחרון',
  // 27.12 (request 256): 2 = delete the playing file from the whole system, like extension 7.
  control_play2: 'send_api',
};

// Which video got which number; kept beside the extension 2 audio, not in /7,
// so the playfile extension holds audio only.
const INDEX = 'ivr2:/2/youtubeaudio/ext7_index.json';
let chain = Promise.resolve();

// 30.12: a list that could not be read for a moment was taken for an empty one - the numbering would start again at
// 000 over his first files. Only a list that really does not exist starts at 0; otherwise it is asked again.
async function readIndex(io) {
  let err = null;
  for (const w of io.indexWaits || [0, 3000, 10000, 30000]) {
    if (w) await new Promise(r => setTimeout(r, w));
    try { return await io.readJson(INDEX); } catch (e) { err = e; }
  }
  throw err;
}

export function ext7FileName(n) {
  return String(n).padStart(3, '0');
}

// Adds one prepared song to extension 7 exactly once (by video id). Calls are
// serialized so two songs finishing together never get the same number.
export function publishToExt7(videoId, localWav, title, io) {
  const job = chain.then(async () => {
    const index = (await readIndex(io)) || { version: 1, next: 0, items: {} };
    if (index.items?.[videoId]) {
      io.log?.info?.('[EXT7] already listed', { videoId, file: index.items[videoId].file });
      return index.items[videoId];
    }
    const n = Number.isInteger(index.next) && index.next >= 0 ? index.next : 0;
    if (n > 999) throw Object.assign(new Error('Extension 7 is full (1000 files)'), { code: 'ext7_full' });
    const file = ext7FileName(n);
    const entry = { file, title: String(title || '').slice(0, 120), at: new Date().toISOString() };
    // Reserve the number BEFORE uploading: a failure can leave a harmless gap,
    // never two songs on one number.
    const items = { ...(index.items || {}) };
    await io.writeJson(INDEX, { version: 1, next: n + 1, items });
    // 19.11: numbers 145-147 were reserved but their upload failed once and
    // the songs never reached 7. Yemot busy or the line dropped: tried again
    // after 15 s, 45 s and 2 minutes before giving up.
    let lastErr = null;
    for (const w of io.retryWaits || [0, 15000, 45000, 120000]) {
      if (w) await new Promise(r => setTimeout(r, w));
      try { await io.upload(localWav, EXT7_PATH + '/' + file + '.wav'); lastErr = null; break; }
      catch (e) { lastErr = e; io.log?.warn?.('[EXT7] upload did not go through; trying again', { videoId, file, message: String(e?.message || e).slice(0, 140) }); }
    }
    if (lastErr) throw lastErr;
    await io.writeJson(INDEX, { version: 1, next: n + 1, items: { ...items, [videoId]: entry } });
    io.log?.info?.('[EXT7] song added', { videoId, file });
    return entry;
  });
  chain = job.catch(() => {});
  return job;
}

// One-time fill: every song already saved by extension 2 (including older
// ones stored in 2-minute pieces, which are joined into ONE file) is added in
// the order it was saved, so the newest still gets the highest number.
// io: listSongDirs() -> [dirName], readJson(path), downloadTo(remote, localFile),
//     joinWavs([local...], outFile), upload(local, remote), tempDir(), log
export async function backfillExt7(io, { mark = 'ivr2:/2/youtubeaudio/ext7_backfill_v1.json', sinceMs = 0 } = {}) {
  const MARK = mark;
  if (await io.readJson(MARK).catch(() => null)) return { skipped: true };
  const songs = [];
  const dirs = await io.listSongDirs();
  // Nothing listed most likely means the listing failed: retry next start
  // instead of marking the fill as done.
  if (!dirs.length) { io.log?.warn?.('[EXT7] backfill found no saved song folders; will retry on next start'); return { added: [] }; }
  for (const dir of dirs) {
    if (!/^[0-9a-f]{22}$/.test(dir)) continue; // hex of an 11-char video id
    const manifest = await io.readJson('ivr2:/2/youtubeaudio/' + dir + '/complete.json').catch(() => null);
    if (manifest?.complete !== true || !Array.isArray(manifest.playbackPaths) || !manifest.playbackPaths.length) continue;
    const at = Date.parse(manifest.createdAt) || 0;
    if (sinceMs && at < sinceMs) continue;
    songs.push({ videoId: manifest.videoId, paths: manifest.playbackPaths, at });
  }
  songs.sort((a, b) => a.at - b.at);
  const added = [];
  for (const song of songs) {
    const dir = await io.tempDir();
    try {
      const parts = [];
      for (let i = 0; i < song.paths.length; i++) {
        const local = dir + '/part' + String(i).padStart(4, '0') + '.wav';
        await io.downloadTo('ivr2:' + song.paths[i] + '.wav', local);
        parts.push(local);
      }
      let file = parts[0];
      if (parts.length > 1) { file = dir + '/joined.wav'; await io.joinWavs(parts, file); }
      const title = decodeURIComponent(String(song.paths[0].split('/').pop()).replace(/_/g, ' '));
      await publishToExt7(song.videoId, file, /^(?:q\d_)?\d{3}$|^q\dfull$/.test(song.paths[0].split('/').pop()) ? '' : title, io);
      added.push(song.videoId);
    } catch (e) {
      io.log?.warn?.('[EXT7] backfill skipped a song', { videoId: song.videoId, message: String(e?.message || e).slice(0, 200) });
    } finally { await io.removeDir?.(dir); }
  }
  await io.writeJson(MARK, { at: new Date().toISOString(), added });
  io.log?.info?.('[EXT7] backfill done', { songs: songs.length, added: added.length });
  return { added };
}

// 30.12 (owner): whatever he hears from the conversation of extensions 1 and 3 is also in extension 7. A file played
// from the system's own copy whose place in 7 is missing (an upload that failed once) is put there now.
// It answers with the entry; io as in backfillExt7.
const ensuring = new Map();
export function ensureInExt7(videoId, paths, title, io) {
  if (ensuring.has(videoId)) return ensuring.get(videoId);
  const job = (async () => {
    const index = await readIndex(io);
    if (index?.items?.[videoId]) return { ...index.items[videoId], already: true };
    const dir = await io.tempDir();
    try {
      const parts = [];
      for (let i = 0; i < paths.length; i++) { const f = dir + '/part' + String(i).padStart(4, '0') + '.wav'; await io.downloadTo('ivr2:' + paths[i] + '.wav', f); parts.push(f); }
      let file = parts[0];
      if (parts.length > 1) { file = dir + '/joined.wav'; await io.joinWavs(parts, file); }
      return await publishToExt7(videoId, file, title, io);
    } finally { await io.removeDir?.(dir); }
  })().finally(() => ensuring.delete(videoId));
  ensuring.set(videoId, job);
  return job;
}
