// 29.12 (owner): extension 11 has four download folders - אודיו יוטיוב, וידאו יוטיוב, אודיו אתרים, וידאו אתרים.
// They exist from the start, and files saved 27-29.12 in the older folders ("יוטיוב/יוטיוב א"...) move into them.
// Nothing is overwritten: a file whose name is already in the new folder stays where it is.
// An older folder is removed only when Yemot itself says it is completely empty.
import { EXT11_FOLDERS, EXT11_OLD, FOLDER_LIMIT } from './download-folders.js';

const nameOf = f => String(f?.name || f?.fileName || '');
// io: dir(path) -> Yemot's GetIVR2Dir answer, create(path, title), move(from, to), remove(path)
export async function setupExt11Folders(io, log = console) {
  const report = { created: [], moved: 0, kept: 0, removed: [] };
  for (const path of Object.values(EXT11_FOLDERS)) {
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
  for (const [kind, base] of Object.entries(EXT11_OLD)) {
    for (let n = 1; n <= 30; n++) {
      const from = n === 1 ? base : base + ' ' + n, to = n === 1 ? EXT11_FOLDERS[kind] : EXT11_FOLDERS[kind] + ' ' + n;
      const old = await read(from);
      if (!old) break;
      const files = (old.files || []).map(nameOf).filter(Boolean);
      if (files.length) {
        const target = await read(to);
        const there = new Set((target?.files || []).map(nameOf));
        for (const name of files) {
          if (there.has(name) || there.size >= FOLDER_LIMIT) { report.kept++; continue; }
          try { await io.move(from + '/' + name, to + '/' + name); there.add(name); report.moved++; }
          catch (e) { report.kept++; log.warn?.('[EXT11] file not moved', { name: name.slice(0, 80), message: String(e?.message || e).slice(0, 120) }); }
        }
      }
      await removeIfEmpty(from);
    }
  }
  for (const parent of new Set(Object.values(EXT11_OLD).map(p => p.slice(0, p.lastIndexOf('/'))))) await removeIfEmpty(parent);
  log.info?.('[EXT11] download folders ready', report);
  return report;
}
