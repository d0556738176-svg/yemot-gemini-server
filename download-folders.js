// Where downloadable files go: top-level folders outside every extension
// (owner's choice 04.11): ivr2:/אודיו and ivr2:/וידאו. Yemot allows at most
// 3,000 files in one folder (their storage rules), so after 2,900 files the
// next file goes to "אודיו_2", then "אודיו_3", and so on, automatically.
export const AUDIO_BASE = 'ivr2:/אודיו';
export const VIDEO_BASE = 'ivr2:/וידאו';
// Owner, 6.12: what is downloaded from extension 11 (sound or video) goes to
// its own top-level folder, beside אודיו and וידאו.
export const NEWS_BASE = 'ivr2:/חדשים';
// Owner, 9.12: extension 2 keys 7-9 download to their own top-level folder
// "הנבחרים" (sound and video), beside אודיו.
export const CHOSEN_BASE = 'ivr2:/הנבחרים';
// Owner, 24.12: each place downloads to its own folder for sound and for video -
//   YouTube (extension 2 keys 1-3): אודיו / וידאו (as before)
//   all the sites (keys 4-6):        כל האתרים אודיו / כל האתרים וידאו
//   the chosen (keys 7-9):           הנבחרים אודיו / הנבחרים וידאו
// with the same best sound / video and details as the YouTube downloads.
export const WEB_AUDIO_BASE = 'ivr2:/כל האתרים אודיו';
export const WEB_VIDEO_BASE = 'ivr2:/כל האתרים וידאו';
export const CHOSEN_AUDIO_BASE = 'ivr2:/הנבחרים אודיו';
export const CHOSEN_VIDEO_BASE = 'ivr2:/הנבחרים וידאו';
const INDEX = 'ivr2:/2/youtubeaudio/download_folders.json';
// Owner, 24.12: Yemot holds at most 3,000 files in a folder; at 2,500 the next file opens the next
// folder ("אודיו 2", "אודיו 3"...), in every download folder.
export const FOLDER_LIMIT = 2500;
const BASES = { audio: AUDIO_BASE, video: VIDEO_BASE, news: NEWS_BASE, chosen: CHOSEN_AUDIO_BASE, 'chosen-video': CHOSEN_VIDEO_BASE, web: WEB_AUDIO_BASE, 'web-video': WEB_VIDEO_BASE };
// 27.12 (owner, new system): every download to Yemot goes into extension 11 (code number 15, yemot-layout.js),
// in short folder names: news (online updates) "חדשים א" / "חדשים ו", YouTube "יוטיוב א" / "יוטיוב ו",
// the other sites "אתרים א" / "אתרים ו" (א = audio, ו = video).
const V2 = 'ivr2:/15/';
// 27.12 evening (owner): a folder for every source, with א / ו inside: יוטיוב, אתרים, חדשים (online updates),
// רשימות השמעה (downloads from what plays in extensions 7 and 8).
// 29.12 (owner): four folders straight inside extension 11, sound and video apart, YouTube and the sites apart.
const N = V2 + 'חדשים/', L = V2 + 'רשימות השמעה/';
export const EXT11_FOLDERS = { audio: V2 + 'אודיו יוטיוב', video: V2 + 'וידאו יוטיוב', web: V2 + 'אודיו אתרים', 'web-video': V2 + 'וידאו אתרים' };
// Where the same files were 27-29.12 (ext11-folders.js moves them).
export const EXT11_OLD = { audio: V2 + 'יוטיוב/יוטיוב א', video: V2 + 'יוטיוב/יוטיוב ו', web: V2 + 'אתרים/אתרים א', 'web-video': V2 + 'אתרים/אתרים ו' };
export function movedRemote(remote) {
  for (const k of Object.keys(EXT11_OLD)) if (String(remote).startsWith(EXT11_OLD[k])) return EXT11_FOLDERS[k] + String(remote).slice(EXT11_OLD[k].length);
  return null;
}
const BASES_V2 = { ...EXT11_FOLDERS, chosen: EXT11_FOLDERS.audio, 'chosen-video': EXT11_FOLDERS.video, news: N + 'חדשים א', 'news-video': N + 'חדשים ו', lists: L + 'רשימות השמעה א', 'lists-video': L + 'רשימות השמעה ו' };
const v2On = () => String(process.env.YEMOT_LAYOUT || '').trim() === 'v2';
export const baseOf = kind => v2On() ? (BASES_V2[kind] || BASES_V2.audio) : (BASES[kind] || (kind === 'news-video' ? NEWS_BASE : AUDIO_BASE));

// The folders made before 24.12 were "אודיו_2", "אודיו_3": they are kept as they are; new ones are "אודיו 2".
export function folderName(base, n) { return n <= 1 ? base : base + (OLD_STYLE.has(base) && n <= OLD_STYLE.get(base) ? '_' : ' ') + n; }
const OLD_STYLE = new Map(); // base -> the highest "_N" folder that already exists (set by markOldStyle)
export function markOldStyle(base, n) { if (n > (OLD_STYLE.get(base) || 0)) OLD_STYLE.set(base, n); }

// The real number of files in Yemot decides (15.11: the saved counter had
// drifted from the folder by a few files). countFiles(path) -> number|null;
// when Yemot cannot be asked, the saved counter is used as before.
export async function nextFolder(kind, { readJson, writeJson, countFiles } = {}) {
  const idx = (await readJson(INDEX).catch(() => null)) || {};
  let cur = idx[kind] || { n: 1, count: 0 };
  const base = baseOf(kind);
  if (Number.isFinite(idx[kind]?.oldStyle)) markOldStyle(base, idx[kind].oldStyle);
  if (countFiles) {
    for (let guard = 0; guard < 50; guard++) {
      let real = await countFiles(folderName(base, cur.n)).catch(() => null);
      // A folder from before 24.12 ("אודיו_2") is the same folder - it keeps its name.
      if (cur.n > 1 && real === 0 && !OLD_STYLE.has(base)) { const old = await countFiles(base + '_' + cur.n).catch(() => null); if (old > 0) { markOldStyle(base, cur.n); cur = { ...cur, oldStyle: cur.n }; idx[kind] = cur; real = old; } }
      if (!Number.isFinite(real)) break;
      if (real < FOLDER_LIMIT) { if (real !== cur.count || cur.oldStyle !== idx[kind]?.oldStyle) { cur = { ...cur, n: cur.n, count: real }; await writeJson?.(INDEX, { ...idx, [kind]: cur }).catch(() => {}); } break; }
      cur = { ...cur, n: cur.n + 1, count: 0 };
      await writeJson?.(INDEX, { ...idx, [kind]: cur }).catch(() => {});
    }
    return folderName(base, cur.n);
  }
  const n = cur.count >= FOLDER_LIMIT ? cur.n + 1 : cur.n;
  return folderName(base, n);
}
// Counts one saved file (after it is verified in Yemot).
export async function countSaved(kind, { readJson, writeJson }) {
  const idx = (await readJson(INDEX).catch(() => null)) || {};
  const cur = idx[kind] || { n: 1, count: 0 };
  const next = cur.count >= FOLDER_LIMIT ? { ...cur, n: cur.n + 1, count: 1 } : { ...cur, n: cur.n, count: cur.count + 1 };
  await writeJson(INDEX, { ...idx, [kind]: next }).catch(() => {});
}
// Files in one Yemot folder (a folder that does not exist yet has 0).
export async function yemotFileCount(path, { apiBase, token, fetchImpl = fetch }) {
  const u = new URL(apiBase + '/GetIVR2Dir'); u.searchParams.set('token', token); u.searchParams.set('path', path);
  const j = await (await fetchImpl(u, { signal: AbortSignal.timeout(15000) })).json();
  if (j?.responseStatus === 'OK') return (j.files || []).length + (j.ini || []).length;
  if (/not ?found|exist|לא קיים/i.test(String(j?.message || ''))) return 0;
  return null;
}
