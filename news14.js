// Extension 14 (owner, 24.12): "listening to extension 11 with no ads, kept up to date from 11".
// The same topics and the same files as extension 11 (its own folders and lists - nothing copied),
// but played by OUR server through the API, like the talk with the AI: Yemot puts its ads only in its
// own playfile extensions (11 is one), never in what an API extension plays.
//   topics: the number and # ; in a topic: newest first, read by title, channel and age
//   while a file plays: 3 the next (older) one, 1 the one before (newer), 2 from the start,
//                        0 back to the list, * main menu; at the end of a file the next starts by itself.
export const PAGE = 9;

export function agoText(iso, now = Date.now()) {
  const t = Date.parse(iso || ''); if (!Number.isFinite(t)) return '';
  const m = Math.max(0, Math.round((now - t) / 60000));
  if (m < 2) return 'עכשיו';
  if (m < 60) return 'לפני ' + m + ' דקות';
  const h = Math.round(m / 60);
  if (h < 24) return h === 1 ? 'לפני שעה' : h === 2 ? 'לפני שעתיים' : 'לפני ' + h + ' שעות';
  const d = Math.round(h / 24);
  return d === 1 ? 'אתמול' : d === 2 ? 'לפני יומיים' : 'לפני ' + d + ' ימים';
}

// The files of a topic, newest first (as extension 11 plays them: highest number first).
export function topicFiles(idx, dirOf) {
  return Object.values(idx?.items || {}).filter(e => e && /^\d{3,}$/.test(String(e.file || '')))
    .map(e => ({ ...e, path: (e.dir || dirOf) + '/' + e.file }))
    .sort((a, b) => Number(b.file) - Number(a.file));
}

export function createNews14({ N, io, sanitize = x => x, isHangup = () => false, log = () => {} }) {
  return async function news14(call) {
    let n = 0;
    const read = async (items, opts = {}) => String(await call.read(items, 'tap', {
      max_digits: 2, min_digits: 1, sec_wait: 8, typing_playback_mode: 'No', allow_empty: true, empty_val: 'None',
      val_name: 'x14_' + (++n), timeout: 6 * 3600 * 1000, ...opts }) || 'None').trim();
    const say = t => [{ type: 'text', data: sanitize(t) }];
    try {
      let intro = 'שמיעה של ערוצים אונליין ללא פרסומות. ';
      while (true) {
        const tops = N.menuTopics().flatMap(k => N.childTopics(k).length > 1 ? N.childTopics(k) : [k]);
        const title = k => N.TOPICS[k].menuTitle || N.TOPICS[k].title;
        const k = await read(say(intro + tops.map((t, i) => 'ל' + title(t) + ' הקישו ' + (i + 1)).join('. ') + '. ' + (tops.length > 9 ? 'ואחר כך סולמית. ' : '') + 'לתפריט הראשי הקישו כוכבית.'),
          { max_digits: tops.length > 9 ? 2 : 1 });
        intro = '';
        if (k.includes('*') || k === 'None') return call.go_to_folder('/');
        const t = tops[Number(k) - 1];
        if (!t) continue;
        const idx = await N.readIndexForLookup(io, t).catch(() => null);
        const files = topicFiles(idx, N.topicDir(t));
        log('topic', { t, files: files.length });
        if (!files.length) { await read(say('אין עדיין קבצים ב' + title(t) + '.'), { max_digits: 1, sec_wait: 1 }); continue; }
        let start = 0, chosen = -1, head = title(t) + ', ' + files.length + ' קבצים, החדש ביותר ראשון. ';
        while (chosen < 0) {
          const page = files.slice(start, start + PAGE);
          const more = start + PAGE < files.length;
          const v = await read(say(head + page.map((f, i) => (start + i + 1) + ', ' + f.title + (f.chTitle ? ', מ' + f.chTitle : '') + (agoText(f.published || f.at) ? ', ' + agoText(f.published || f.at) : '') + '.').join(' ') +
            ' לשמיעה הקש את המספר וסולמית.' + (more ? ' לעוד הקש 0 וסולמית.' : '') + ' לרשימת הנושאים הקש 0 0 וסולמית. לתפריט הראשי כוכבית.'), { max_digits: 3 });
          head = '';
          if (v.includes('*')) return call.go_to_folder('/');
          if (v === '00' || v === 'None') break;
          if (v === '0') { start = more ? start + PAGE : 0; continue; }
          const i = Number(v) - 1;
          if (/^\d+$/.test(v) && i >= 0 && i < files.length) chosen = i;
        }
        if (chosen < 0) continue;
        let at = chosen;
        while (at >= 0 && at < files.length) {
          log('play', files[at].path);
          const key = await read([{ type: 'file', data: files[at].path }], { max_digits: 1, sec_wait: 1 });
          if (key.includes('*')) return call.go_to_folder('/');
          if (key === '0') break;
          if (key === '1') { at = Math.max(0, at - 1); continue; }
          if (key === '2') continue;
          at++;
        }
        if (at >= files.length) await read(say('אלה היו כל הקבצים ב' + title(t) + '.'), { max_digits: 1, sec_wait: 1 });
      }
    } catch (e) {
      if (isHangup(e)) return;
      throw e;
    }
  };
}
