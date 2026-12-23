// Extension 14 (owner, 23.12): listening to files with NO advertisements.
// Yemot plays its ads inside its own "playfile" extensions; a file played by
// our server through the API (like the talk with the AI) has none. So 14 is
// an API extension: it lists the folders and recordings inside ivr2:/14 and
// plays them one after another.
//   while a file plays:  3 next, 1 previous, 2 from the start, 0 back to the list, * main menu
//   in a list:            the number and # to choose, 0 more of the list, 00 back, * main menu
const AUDIO = /\.(?:wav|mp3|ogg|m4a|aac|wma|flac|amr)$/i;
export const PAGE = 9;

export function folderItems(listing, here) {
  const dirs = (listing?.dirs || listing?.folders || []).map(d => ({
    kind: 'dir', name: String(d?.name ?? d?.fileName ?? ''),
    title: String(d?.extTitle || d?.title || d?.ExtTitle || '').trim(),
  })).filter(d => /^\d+$/.test(d.name)).sort((a, b) => Number(a.name) - Number(b.name));
  const files = (listing?.files || []).map(f => String(f?.name ?? f?.fileName ?? ''))
    .filter(n => AUDIO.test(n) && !/^(?:M\d{4}|ivr|ext)/i.test(n))
    .sort((a, b) => a.localeCompare(b, 'he', { numeric: true }))
    .map(n => ({ kind: 'file', name: n, path: here.replace(/\/+$/, '') + '/' + n.replace(AUDIO, '') }));
  return [...dirs.map(d => ({ ...d, path: here.replace(/\/+$/, '') + '/' + d.name })), ...files];
}

export function itemTitle(it) {
  if (it.kind === 'dir') return 'תיקייה ' + (it.title || 'מספר ' + it.name);
  const base = it.name.replace(AUDIO, '');
  return /^\d+$/.test(base) ? 'הקלטה מספר ' + Number(base) : base.replace(/[_-]+/g, ' ');
}

export function listText(items, start) {
  return items.slice(start, start + PAGE).map((it, i) => (start + i + 1) + ', ' + itemTitle(it) + '.').join(' ');
}

export function createExt14Handler({ listDir, sanitize = x => x, isHangup = () => false, log = () => {} }) {
  return async function ext14(call) {
    let n = 0;
    const read = async (items, opts = {}) => String(await call.read(items, 'tap', {
      max_digits: 3, min_digits: 1, sec_wait: 8, typing_playback_mode: 'No', allow_empty: true, empty_val: 'None',
      val_name: 'e14_' + (++n), timeout: 6 * 3600 * 1000, ...opts }) || 'None').trim();
    const say = t => [{ type: 'text', data: sanitize(t) }];
    try {
      const stack = ['/14'];
      let first = true;
      while (stack.length) {
        const here = stack[stack.length - 1];
        const items = folderItems(await listDir(here).catch(e => { log('list failed', String(e?.message || e).slice(0, 120)); return null; }) || {}, here);
        if (!items.length) {
          await read(say((first ? 'שלום, כאן שלוחת השמיעה ללא פרסומות. ' : '') + 'אין עדיין קבצים בתיקייה הזו.' + (stack.length > 1 ? ' חוזרים לתיקייה הקודמת.' : '')), { max_digits: 1, sec_wait: 2 });
          first = false;
          if (stack.length > 1) { stack.pop(); continue; }
          return call.go_to_folder('/');
        }
        let start = 0, intro = first ? 'שלום, כאן שלוחת השמיעה ללא פרסומות. ' : '';
        first = false;
        let chosen = null;
        while (!chosen) {
          const more = start + PAGE < items.length;
          const k = await read(say(intro + listText(items, start) + ' לבחירה הקש את המספר וסולמית.' + (more ? ' לעוד הקש 0 וסולמית.' : '') +
            (stack.length > 1 ? ' לתיקייה הקודמת הקש 0 0 וסולמית.' : '') + ' לתפריט הראשי הקש כוכבית.'), { max_digits: Math.max(2, String(items.length).length) });
          intro = '';
          if (k.includes('*')) return call.go_to_folder('/');
          if (k === '00') { if (stack.length > 1) { stack.pop(); chosen = 'up'; } continue; }
          if (k === '0') { start = more ? start + PAGE : 0; continue; }
          const i = Number(k) - 1;
          if (/^\d+$/.test(k) && i >= 0 && i < items.length) chosen = items[i];
        }
        if (chosen === 'up') continue;
        if (chosen.kind === 'dir') { stack.push(chosen.path); continue; }
        // Playing: one after another until the end of the folder.
        const files = items.filter(x => x.kind === 'file');
        let at = files.indexOf(chosen);
        while (at >= 0 && at < files.length) {
          log('play', files[at].path);
          const k = await read([{ type: 'file', data: files[at].path }], { max_digits: 1, sec_wait: 1 });
          if (k.includes('*')) return call.go_to_folder('/');
          if (k === '0') break;
          if (k === '1') { at = Math.max(0, at - 1); continue; }
          if (k === '2') continue;
          at++; // 3, or the file ended
        }
        if (at >= files.length) await read(say('אלה היו כל ההקלטות בתיקייה.'), { max_digits: 1, sec_wait: 1 });
      }
      return call.go_to_folder('/');
    } catch (e) {
      if (isHangup(e)) return;
      throw e;
    }
  };
}
