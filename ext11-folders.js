// 29.12 (owner): every download folder is inside extension 11 and none is in the main menu:
// אודיו יוטיוב, וידאו יוטיוב, אודיו אתרים, וידאו אתרים, חדשים אודיו / וידאו (key 8), קבצים שונים אודיו / וידאו (key 9), שירי AI.
// They exist from the start, and the files of the older folders - and of the folders left in the main menu - move
// into them. No file is overwritten or deleted: a name that is already taken gets a number. An older folder is
// removed only when Yemot itself says it is completely empty.
import { EXT11_FOLDERS, EXT11_OLD, EXT11_AI, FOLDER_LIMIT, folderName } from './download-folders.js';

const nameOf = f => String(f?.name || f?.fileName || '');
const isVideo = n => /\.(mp4|mkv|webm|mov|srt)$/i.test(n);
const F = EXT11_FOLDERS;
// old folder -> where a file of it belongs
export const MOVES = [
  ...Object.entries(EXT11_OLD).map(([kind, base]) => [base, () => F[kind]]),
  ['ivr2:/אודיו', n => /^שיר AI - /.test(n) ? EXT11_AI : isVideo(n) ? F.video : F.audio],
  ['ivr2:/וידאו', () => F.video],
  ['ivr2:/שירי AI', () => EXT11_AI],
  ['ivr2:/חדשים', n => isVideo(n) ? F['news-video'] : F.news],
  ['ivr2:/כל האתרים אודיו', () => F.web], ['ivr2:/כל האתרים וידאו', () => F['web-video']],
  ['ivr2:/הנבחרים', n => isVideo(n) ? F.video : F.audio], ['ivr2:/הנבחרים אודיו', () => F.audio], ['ivr2:/הנבחרים וידאו', () => F.video],
];

// io: dir(path) -> Yemot's GetIVR2Dir answer, create(path, title), move(from, to), remove(path)
export async function setupExt11Folders(io, log = console) {
  const report = { created: [], moved: 0, kept: 0, removed: [] };
  for (const path of [...Object.values(F), EXT11_AI]) {
    try { await io.create(path, path.split('/').pop()); report.created.push(path); }
    catch (e) { log.warn?.('[EXT11] folder not created now; it is created with the first file', { path, message: String(e?.message || e).slice(0, 120) }); }
  }
  const read = async p => { const d = await io.dir(p).catch(() => null); return d?.responseStatus === 'OK' ? d : null; };
  const removeIfEmpty = async p => {
    const d = await read(p);
    if (!d || !Array.isArray(d.files) || !Array.isArray(d.dirs) || d.files.length || d.dirs.length) return;
    if ((d.ini || []).some(x => nameOf(x) !== 'ext.ini')) return;
    await io.remove(p).then(() => report.removed.push(p)).catch(() => {});
  };
  // The folder of a base that still has room, with the names in it.
  const targets = new Map();
  const roomIn = async base => {
    let t = targets.get(base);
    while (!t || t.names.size >= FOLDER_LIMIT) {
      const n = (t?.n || 0) + 1, dir = folderName(base, n);
      t = { n, dir, names: new Set(((await read(dir))?.files || []).map(nameOf)) };
      targets.set(base, t);
    }
    return t;
  };
  for (const [base, where] of MOVES) {
    for (let n = 1; n <= 30; n++) {
      let from = n === 1 ? base : base + ' ' + n, old = await read(from);
      if (n > 1 && !old) { from = base + '_' + n; old = await read(from); }
      if (!old) { if (n === 1) continue; break; }
      for (const name of (old.files || []).map(nameOf).filter(Boolean)) {
        const t = await roomIn(where(name));
        let as = name;
        for (let k = 2; t.names.has(as) && k < 50; k++) { const dot = name.lastIndexOf('.'); as = dot > 0 ? name.slice(0, dot) + ' ' + k + name.slice(dot) : name + ' ' + k; }
        try { await io.move(from + '/' + name, t.dir + '/' + as); t.names.add(as); report.moved++; }
        catch (e) { report.kept++; log.warn?.('[EXT11] file not moved', { name: name.slice(0, 80), message: String(e?.message || e).slice(0, 120) }); }
      }
      await removeIfEmpty(from);
    }
  }
  for (const parent of new Set(Object.values(EXT11_OLD).map(p => p.slice(0, p.lastIndexOf('/'))))) await removeIfEmpty(parent);
  log.info?.('[EXT11] download folders ready', JSON.stringify(report));
  return report;
}
