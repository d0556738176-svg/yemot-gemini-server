// Owner, 7.12: in every file playback, 4 / 6 pressed again and again jump
// further: 4 once = one file back (older), 4 twice in a row = 10 files back,
// 3 times = 20, 4 times = 30 and so on; 6 the same toward newer files.
// The presses count as "in a row" while each comes within SKIP_WINDOW_MS of
// the one before, in the same folder, with the same key. Every jump is counted
// from the file that played before the first press, so the presses add up the
// way the caller hears them (the first press already moved one file).
// A number with no file (a deleted one) is not played: the nearest existing
// file in the same direction is taken; past the end, the last one there is.
//
// Yemot playfile folders number files 000-999; 4 ("minus") = a lower number,
// 6 ("plus") = a higher number - the same directions Yemot used for one press.

export const SKIP_WINDOW_MS = () => Math.max(800, Number(process.env.PLAY_SKIP_WINDOW_MS) || 3000);
const state = new Map(); // call id -> { dir, key, orig, count, at }

export function stepFor(count) { return count <= 1 ? 1 : (count - 1) * 10; }

export function skipTarget({ callId, dir, file, key, now = Date.now() }) {
  const n = Number(file);
  if (!/^\d{1,4}$/.test(String(file)) || !Number.isFinite(n) || !['4', '6'].includes(String(key))) return null;
  for (const [k, v] of state) if (now - v.at > 10 * 60000) state.delete(k);
  const id = String(callId || '');
  const s = id ? state.get(id) : null;
  let count = 1, orig = n;
  if (s && s.dir === dir && s.key === String(key) && now - s.at <= SKIP_WINDOW_MS()) { count = s.count + 1; orig = s.orig; }
  if (id) state.set(id, { dir, key: String(key), orig, count, at: now });
  const step = stepFor(count);
  return { target: String(key) === '4' ? orig - step : orig + step, count, orig, current: n };
}

// numbers: the file numbers in the folder (any order). Returns the number to
// play, or null when there is no file at all in that direction.
export function snapTarget(target, key, numbers, current) {
  const nums = [...new Set((numbers || []).map(Number).filter(Number.isFinite))].sort((a, b) => a - b);
  if (!nums.length) return target >= 0 ? target : null;
  // Always at least one file in the pressed direction: with gaps in the
  // numbering a jump can land on the file already playing, which must not be
  // taken for "the oldest / newest file" (owner request 65).
  if (Number.isFinite(Number(current))) target = String(key) === '4' ? Math.min(target, Number(current) - 1) : Math.max(target, Number(current) + 1);
  if (String(key) === '4') {
    const below = nums.filter(x => x <= target);
    if (below.length) return below[below.length - 1];
    const older = nums.filter(x => x < current);
    return older.length ? older[0] : null; // past the oldest: the oldest
  }
  const above = nums.filter(x => x >= target);
  if (above.length) return above[0];
  const newer = nums.filter(x => x > current);
  return newer.length ? newer[newer.length - 1] : null; // past the newest: the newest
}

const pad = (n, like) => String(n).padStart(Math.max(3, String(like || '').length), '0');

// The answer to Yemot for a 4 / 6 press: the file to play, from its start.
// listNumbers(dir) -> [numbers] (may be cached); on any failure the plain
// one-file step is used, so a key never goes dead.
export async function skipAnswer({ callId, dir, file, key, listNumbers, log = console, now = Date.now() }) {
  const t = skipTarget({ callId, dir, file, key, now });
  if (!t) return null;
  let nums = null;
  try { nums = listNumbers ? await listNumbers(dir) : null; } catch (e) { log.warn?.('[SKIP] folder list failed', { dir, message: String(e?.message || e).slice(0, 100) }); }
  const to = snapTarget(t.target, key, nums, t.current);
  log.info?.('[SKIP] jump', { dir, key: String(key), presses: t.count, from: t.orig, to });
  if (to === null || to === t.current) {
    // Nothing further that way: say so and go on with the same file.
    return { stay: true, spoken: String(key) === '4' ? 'זה הקובץ הישן ביותר' : 'זה הקובץ החדש ביותר' };
  }
  return { play: 'go_to_folder_and_play=' + dir + ',' + pad(to, file) + ',0' };
}

export function _reset() { state.clear(); }
