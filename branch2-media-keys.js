import * as DEST from './download-dest.js';
import * as YL from './yemot-layout.js';
// Keys 8 and 9 while listening in extensions 7/8 (owner, 07.11).
// Yemot's playfile "send_api" sends: what (the playing file, e.g.
// ivr2:/7/005.wav), PlayStop (where the caller stopped), PressKey; and on the
// next request also our own value (dub_ok). Every answer ends by returning the
// caller to the SAME file at the SAME place (go_to_folder_and_play).
//   8 -> the file's details, spoken in Hebrew.
//   9 -> "translate to Hebrew dubbing? 1 = yes, 2 = cancel"; 1 starts the job.
// Emoji and symbols are removed (the speech engine reads them as noise or names).
const clean = t => String(t || '').replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u200d\ufe0f\u25c4\u25ba\u2022]/gu, ' ').replace(/https?:\/\/\S+/gi, ' ').replace(/[|=&.,"“”‘’'\\*_#<>\[\]{}\-–—]/g, ' ').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();

export function parseWhat(what) {
  const m = /^ivr2:\/?(.*?)\/?([^/]+?)(?:\.[A-Za-z0-9]{2,4})?$/.exec(String(what || ''));
  if (!m) return null;
  return { dir: '/' + m[1].replace(/^\/+|\/+$/g, ''), file: m[2] };
}

export function backTo(what, playStop) {
  const p = parseWhat(what);
  if (!p) return 'go_to_folder=/7';
  const pos = Number(playStop) > 0 ? Math.floor(Number(playStop)) : 0;
  return 'go_to_folder_and_play=' + p.dir + ',' + p.file + ',' + pos;
}

// Owner, 25.11: the details are read as a question that takes ANY key, so a
// press in the middle stops them and playback goes on; with no press, playback
// goes on one second after the last word. (read: 1 digit, 1 s wait, every key
// incl. * and #, one try, empty allowed.)
export const skippable = lines => 'read=' + [...lines, 'ממשיכים בהשמעה'].filter(Boolean).map(t => 't-' + clean(t)).join('.') + '=skip8,no,1,1,1,No,no,no,,,1,Ok,None,';
const say = (...parts) => 'id_list_message=' + parts.filter(Boolean).map(t => 't-' + clean(t)).join('.');
// Owner, 10.12: after he picks the download type (8, 8, then 1/2/3), the
// message about the download is read as a question that takes ANY key, like
// the details: a press stops it and playback goes on at once from where it
// stopped; with no press, playback goes on one second after the last word.
export const sayThenPlay = (...parts) => 'read=' + parts.filter(Boolean).map(t => 't-' + clean(t)).join('.') + '=after88,no,1,1,1,No,no,no,,,1,Ok,None,';

// deps: lookup(dir, file) -> { videoId, title, dub } | null;
//       details(videoId, title) -> [sentences]; dubStatus(videoId) -> {state, file}
//       startDub(videoId, title); language(title) -> { name, code } | null
// 29.12 (owner): key 8 -> חדשים אודיו / חדשים וידאו, key 9 -> קבצים שונים אודיו / קבצים שונים וידאו (all inside extension 11).
const folderWord = kind => !YL.layoutOn() ? 'חדשים' : (DEST.source() === 'files' ? 'קבצים שונים ' : 'חדשים ') + kind;
const fA = () => folderWord('אודיו'), fV = () => folderWord('וידאו');
function startVideoSay(v, deps, log) {
  const st = deps.startVideo(v);
  log.info?.('[VIDEO88] requested from a playing file', { videoId: v.videoId, subtitles: v.subtitles, status: st?.status || null });
  if (st?.status === 'ready') return sayThenPlay('הסרטון הזה כבר שמור בתיקיית ' + fV() + '', 'ממשיכים בהשמעה');
  return sayThenPlay('הורדת הסרטון התחילה' + (v.subtitles ? ', עם כתובית בעברית' : ', בלי כתובית'), 'הוא יישמר בתיקיית ' + fV() + ' באיכות הטובה ביותר, גם אם הוא ארוך', 'אין צורך להמתין', 'ממשיכים בהשמעה');
}

async function handleMediaKeyInner(q, deps, log = console) {
  if (q.hangup === 'yes') return 'noop';
  const what = String(q.what || '');
  const back = backTo(what, q.PlayStop);
  const key = String(q.PressKey || '').split('-').pop();
  const p = parseWhat(what);
  // Owner, 7.12: 4 / 6 - one file back / forward; pressed again in a row,
  // 10, 20, 30 ... files (play-skip.js). Answered before any lookup (fast).
  if (p && (key === '4' || key === '6')) {
    const { skipAnswer } = await import('./play-skip.js');
    const a = await skipAnswer({ callId: q.ApiCallId || q.ApiPhone || '', dir: p.dir, file: p.file, key, listNumbers: deps.listNumbers, log }).catch(() => null);
    if (a?.play) return a.play;
    if (a?.stay) return say(a.spoken, 'ממשיכים בהשמעה') + '&' + back;
  }
  // Owner request 69: key 8 in the TV replays (/5/9/<channel>/<hour>).
  // The answer of that read comes back here with skip8 set (and PressKey still 8):
  // it must only go back to the file, or the details repeat again and again (request 70).
  if (p && /^\/5\/9\//.test(p.dir) && q.skip8 !== undefined) return back;
  if (p && key === '8' && /^\/5\/9\//.test(p.dir) && deps.replayDetails) {
    const lines = await Promise.resolve(deps.replayDetails(p.dir, p.file)).catch(() => null);
    return skippable(lines?.length ? lines : ['אין לי פרטים על השידור הזה']);
  }
  // The answer of the download message (any key, or none): back to the file.
  if (q.after88 !== undefined) return back;
  const item = p ? await deps.lookup(p.dir, p.file).catch(() => null) : null;

  // Owner, 27.11 (extension 11, every folder in it): 8 and 8 again = save the
  // video from YouTube to the video folder, asking first with or without
  // Hebrew subtitles. The second 8 is the key that cuts the details short.
  const videoOk = p && item?.videoId && deps.canVideo?.(p.dir) && deps.startVideo;
  // Owner, 3.12: a file from a channel's own site (Kikar HaShabbat, Yedid
  // Nefesh ...) is saved as a video the same way, from the site itself.
  const siteOk = p && !item?.videoId && item?.url && deps.canVideo?.(p.dir) && deps.startSiteVideo;
  // The subtitles answer: 1 = with, 2 = without. The free download first;
  // a second download (redo) or the paid engine only after another 1.
  if (q.vid_sub !== undefined && q.vid_sub !== '' && q.vid_ok === undefined) {
    if (String(q.vid_sub) === '3' && (videoOk || siteOk) && deps.startAudioCopy) {
      const st = await deps.startAudioCopy(item).catch(e => { log.warn?.('[AUDIO88] audio copy not started', { what, message: String(e?.message || e).slice(0, 120) }); return null; });
      if (!st) return sayThenPlay('לא הצלחתי להתחיל את ההורדה לתיקיית ' + fA() + '. ממשיכים בהשמעה');
      log.info?.('[AUDIO88] audio copy requested', { what, videoId: item.videoId || null, page: item.page || null, status: st.status || null });
      if (st.status === 'ready') return sayThenPlay('הקובץ הזה כבר שמור בתיקיית ' + fA() + '', 'ממשיכים בהשמעה');
      return sayThenPlay('ההורדה לתיקיית ' + fA() + ' התחילה', 'הקובץ יישמר באיכות השמע הטובה ביותר, עם התמונה וכל הפרטים, כמו בשלוחה 2', 'אין צורך להמתין', 'ממשיכים בהשמעה');
    }
    if (['1', '2'].includes(String(q.vid_sub)) && siteOk) {
      const st = await deps.startSiteVideo({ ...item, subtitles: String(q.vid_sub) === '1' }).catch(e => { log.warn?.('[VIDEO88] site video not started', { what, message: String(e?.message || e).slice(0, 120) }); return null; });
      if (!st) return sayThenPlay('לא הצלחתי להתחיל את הורדת הסרטון מהאתר. ממשיכים בהשמעה');
      log.info?.('[VIDEO88] site video requested', { what, page: item.page || null, subtitles: String(q.vid_sub) === '1', status: st.status || null });
      if (st.status === 'ready') return sayThenPlay('הסרטון הזה כבר שמור בתיקיית ' + fV() + '', 'ממשיכים בהשמעה');
      return sayThenPlay('הורדת הסרטון מהאתר התחילה' + (String(q.vid_sub) === '1' ? ', עם כתובית בעברית' : ', בלי כתובית'), 'הוא יישמר בתיקיית ' + fV() + ' באיכות הטובה ביותר שהאתר נותן, עם כל הפרטים והתמונה', 'אין צורך להמתין', 'ממשיכים בהשמעה');
    }
    if (!['1', '2'].includes(String(q.vid_sub)) || !videoOk) return sayThenPlay('בוטל. ממשיכים בהשמעה');
    const v = { videoId: item.videoId, title: item.title, channelTitle: item.channel || '', subtitles: String(q.vid_sub) === '1' };
    const gate = deps.videoGate ? await deps.videoGate(v).catch(() => null) : null;
    if (gate) return 'read=' + 't-' + clean(gate.prompt) + '=vid_ok,no,1,1,10,No,no,no,,1.2,1,Ok,2,';
    return startVideoSay(v, deps, log);
  }
  if (q.vid_ok !== undefined && q.vid_ok !== '') {
    if (String(q.vid_ok) !== '1' || !videoOk || !['1', '2'].includes(String(q.vid_sub))) return sayThenPlay('בוטל. ממשיכים בהשמעה');
    const v = { videoId: item.videoId, title: item.title, channelTitle: item.channel || '', subtitles: String(q.vid_sub) === '1', paidConsent: true, redoConsent: true };
    return startVideoSay(v, deps, log);
  }
  if (q.skip8 !== undefined) {
    if (String(q.skip8) === '8' && p && deps.canVideo?.(p.dir)) {
      if (!item?.videoId && !(item?.url && deps.startSiteVideo)) return say(item?.text ? 'הקובץ הזה הוא עדכון כתוב שהוקרא בקול, ואין מאחוריו סרטון' : 'לקובץ הזה אין סרטון שאפשר להוריד') + '&' + back;
      const audio = !!deps.startAudioCopy;
      // 27.12 (owner, new system): the same three, also to his private Drive (4, 5, 6).
      const drive = YL.layoutOn();
      const question = ['להורדת הקובץ כסרטון לתיקיית ' + fV() + '', 'עם כתובית בעברית הקש 1', 'בלי כתובית הקש 2', audio ? 'להורדה כקובץ שמע לתיקיית ' + fA() + ' הקש 3' : '',
        ...(drive ? ['להורדה לדרייב הפרטי', 'כסרטון עם כתובית הקש 4', 'כסרטון בלי כתובית הקש 5', audio ? 'כקובץ שמע הקש 6' : ''] : [])].filter(Boolean).map(t => 't-' + clean(t)).join('.');
      // one key, 1 / 2 (/ 3), 10 seconds; no answer = cancel (0).
      return 'read=' + question + '=vid_sub,no,1,1,10,No,yes,no,,' + (audio ? '1.2.3' : '1.2') + (drive ? (audio ? '.4.5.6' : '.4.5') : '') + ',1,Ok,0,';
    }
    return back;
  }

  // Key 2 in extension 11 (owner, 25.11): delete this file, after 1 = yes.
  if (q.del_ok !== undefined && q.del_ok !== '') {
    if (String(q.del_ok) !== '1' || !p || !deps.canDelete?.(p.dir)) return say('בוטל. ממשיכים בהשמעה') + '&' + back;
    try {
      const r = await deps.deleteFile(p.dir, p.file);
      log.info?.('[NEWS11] file deleted by caller', { dir: p.dir, file: p.file, videoId: r?.videoId || null });
      return say(r?.spoken || 'הקובץ נמחק') + '&' + (r?.next ? 'go_to_folder_and_play=' + p.dir + ',' + r.next + ',0' : 'go_to_folder=' + p.dir.replace(/\/[^/]+$/, '') );
    } catch (e) {
      log.warn?.('[NEWS11] delete failed', { what, message: String(e?.message || e).slice(0, 120) });
      return say('המחיקה לא הצליחה כרגע. ממשיכים בהשמעה') + '&' + back;
    }
  }
  if (key === '2' && p && deps.canDelete?.(p.dir)) {
    const question = [...(deps.deleteQuestion?.(p.dir) || ['האם למחוק את הקובץ']), 'למחיקה הקש 1', 'לביטול הקש 2'].map(t => 't-' + clean(t)).join('.');
    return 'read=' + question + '=del_ok,no,1,1,10,No,yes,no,,1.2,1,Ok,2,';
  }

  // The answer to the dubbing question.
  if (q.dub_ok !== undefined && q.dub_ok !== '') {
    if (String(q.dub_ok) !== '1') return say('בוטל. ממשיכים בהשמעה') + '&' + back;
    if (!item?.videoId) return say('לא מצאתי מאיזה סרטון הקובץ הזה, ולכן אי אפשר לדבב אותו') + '&' + back;
    const st = deps.startDub(item.videoId, item.title);
    log.info?.('[DUB] requested by caller', { videoId: item.videoId, file: p?.file, status: st?.status });
    return say('הדיבוב לעברית התחיל', 'כשהוא יסתיים הקובץ המדובב יופיע ראשון ברשימת הקבצים בשלוחה 7', 'בדרך כלל זה לוקח כמה דקות', 'ממשיכים בהשמעה') + '&' + back;
  }

  if (key === '8') {
    // 25.11: a file from a channel site (not YouTube) has its title and channel.
    // 28.11: a file saved before its details were kept says so (and how to remove it).
    if (!item?.videoId && item?.url && deps.canVideo?.(p.dir) && deps.startSiteVideo) {
      const lines = deps.siteDetails ? await Promise.resolve().then(() => deps.siteDetails(item)).catch(() => null) : null;
      return skippable([...(lines?.length ? lines : ['שם הקובץ: ' + item.title, item.channel ? 'מהאתר של ' + item.channel : '']), deps.startAudioCopy ? 'להורדת הקובץ כסרטון או כקובץ שמע הקש 8' : 'להורדת הקובץ כסרטון לתיקיית ' + fV() + ' הקש 8']);
    }
    if (!item?.videoId) return say(...(item?.title ? ['זה ' + item.title + (item.channel ? ', מהערוץ ' + item.channel : '') + (item.text ? '. זה עדכון כתוב שהוקרא בקול, ואין מאחוריו סרטון' : '')] : p && deps.canDelete?.(p.dir) ? ['הקובץ הזה נשמר לפני שהמערכת התחילה לשמור את הפרטים של הקבצים, ולכן אין לי פרטים עליו', 'למחיקת הקובץ הקש 2'] : ['אין לי פרטים על הקובץ הזה'])) + '&' + back;
    const lines = await deps.details(item.videoId, item.title, item.dub, { channel: item.channel || '' }).catch(() => null);
    const more = deps.canVideo?.(p.dir) ? [deps.startAudioCopy ? 'להורדת הקובץ כסרטון או כקובץ שמע הקש 8' : 'להורדת הקובץ כסרטון לתיקיית ' + fV() + ' הקש 8'] : [];
    return skippable([...(lines?.length ? lines : ['אין לי פרטים נוספים על הקובץ הזה']), ...more]);
  }

  // 27.12 (owner, new system): key 9 in every played file - 1 Hebrew dubbing, 2 Hebrew subtitles to his Drive,
  // 3 download (video / audio, with or without subtitles, to Yemot or to his Drive - the 8-8 question).
  if (key === '9' && YL.layoutOn() && (q.k9 === undefined || q.k9 === '')) {
    if (!item?.videoId && !(item?.url && deps.startSiteVideo)) return say('לקובץ הזה אין סרטון מקור, ולכן אין לו אפשרויות תרגום והורדה') + '&' + back;
    const question = ['לתרגום הקובץ לדיבוב בעברית הקש 1', (item?.videoId || item?.url) && deps.subtitlesToDrive ? 'לכתובית המלאה, כל הסרטון כתוב בעברית מילה במילה, לדרייב הפרטי הקש 2' : '', p && deps.canVideo?.(p.dir) ? 'להורדת הקובץ כסרטון או כקובץ שמע, לימות או לדרייב, הקש 3' : '', 'לביטול הקש 0'].filter(Boolean).map(t => 't-' + clean(t)).join('.');
    return 'read=' + question + '=k9,no,1,1,10,No,yes,no,,0.1.2.3,1,Ok,0,';
  }
  if (key === '9' && YL.layoutOn() && String(q.k9) === '2') {
    if (!(item?.videoId || item?.url) || !deps.subtitlesToDrive) return say('אי אפשר להכין כתובית לקובץ הזה') + '&' + back;
    const st = await Promise.resolve(deps.subtitlesToDrive(item)).catch(() => null);
    if (!st) return say('לא הצלחתי להתחיל את הכנת הכתובית. ממשיכים בהשמעה') + '&' + back;
    if (st.status === 'ready') return say('הקובץ הזה כבר שמור כתוב בעברית בדרייב הפרטי שלך', 'ממשיכים בהשמעה') + '&' + back;
    if (st.again) return say('הקובץ הכתוב כבר בהכנה, והוא יישמר בדרייב הפרטי שלך', 'ממשיכים בהשמעה') + '&' + back;
    return say('הכנת הקובץ הכתוב התחילה', 'כל הסרטון ייכתב מילה במילה בעברית, ואם הוא בשפה אחרת הוא יתורגם', 'הקובץ יישמר בדרייב הפרטי שלך', 'אין צורך להמתין', 'ממשיכים בהשמעה') + '&' + back;
  }
  if (key === '9' && YL.layoutOn() && String(q.k9) === '3') return handleMediaKeyInner({ ...q, PressKey: '8', skip8: '8', k9: '' }, deps, log);
  // 27.12 (request 256): 9 then 1 starts the Hebrew dubbing at once (no second question); the dubbed file lands in extension 7.
  if (key === '9' && YL.layoutOn() && String(q.k9) === '1') {
    if (item?.dub) return say('הקובץ הזה כבר מדובב לעברית') + '&' + back;
    const st0 = item?.videoId ? await deps.dubStatus(item.videoId).catch(() => null) : null;
    if (st0?.state === 'running') return say('הדיבוב לעברית של הקובץ הזה כבר בתהליך, והוא יופיע בשלוחה 7 בסיומו') + '&' + back;
    if (st0?.state === 'done' && st0.file) return say('לקובץ הזה כבר יש דיבוב לעברית, בקובץ מספר ' + Number(st0.file) + ' בשלוחה 7') + '&' + back;
    return handleMediaKeyInner({ ...q, k9: '', dub_ok: '1' }, deps, log);
  }
  if (key === '9' && YL.layoutOn() && String(q.k9) !== '1') return say('בוטל. ממשיכים בהשמעה') + '&' + back;
  if (key === '9') {
    if (!item?.videoId) return say('לא מצאתי מאיזה סרטון הקובץ הזה, ולכן אי אפשר לדבב אותו') + '&' + back;
    if (item.dub) return say('הקובץ הזה כבר מדובב לעברית') + '&' + back;
    const st = await deps.dubStatus(item.videoId).catch(() => null);
    if (st?.state === 'running') return say('הדיבוב לעברית של הקובץ הזה כבר בתהליך') + '&' + back;
    if (st?.state === 'done' && st.file) return say('לקובץ הזה כבר יש דיבוב לעברית, בקובץ מספר ' + Number(st.file) + ' ברשימה') + '&' + back;
    const lang = deps.language ? await deps.language(item.videoId, item.title).catch(() => null) : null;
    const intro = lang?.code === 'he' ? 'נראה שהקובץ הזה כבר בעברית' : lang?.name ? 'הקובץ הזה ב' + lang.name : '';
    const question = [intro, 'האם לתרגם את הקובץ לדיבוב בעברית', 'לאישור הקש 1', 'לביטול הקש 2'].filter(Boolean).map(t => 't-' + clean(t)).join('.');
    // read: one key, 1 or 2 only, 10 seconds; no answer counts as cancel.
    return 'read=' + question + '=dub_ok,no,1,1,10,No,yes,no,,1.2,1,Ok,2,';
  }
  return back;
}

// 27.12: 4/5/6 after 8 and 8 = 1/2/3 to his private Drive instead of the folder חדשים.
export async function handleMediaKey(q = {}, deps = {}, log = console) {
  // 29.12: a question asked through key 9 has its own name (vid9), so its answer is never taken for key 8's.
  const nine = YL.layoutOn() && (q?.vid9 !== undefined || (String(q?.PressKey || '').split('-').pop() === '9' && String(q?.k9 ?? '') === '3'));
  DEST.enterSource(nine ? 'files' : 'news');
  if (nine && q.vid9 !== undefined) q = { ...q, vid_sub: q.vid9 };
  const vs = String(q?.vid_sub ?? '');
  // The destination is always said outright: an earlier "to Drive" call never decides for this file.
  if (YL.layoutOn() && vs) DEST.enterOnly(['4', '5', '6'].includes(vs) ? 'drive' : 'yemot');
  const drive = ['4', '5', '6'].includes(vs);
  const out = await handleMediaKeyInner(drive ? { ...q, vid_sub: { '4': '1', '5': '2', '6': '3' }[vs] } : q, deps, log);
  if (typeof out !== 'string') return out;
  const named = nine ? out.replace(/=vid_sub,/g, '=vid9,') : out;
  return drive ? named.replace(/([לב])תיקיית (?:חדשים|קבצים שונים)(?: אודיו| וידאו)?/g, '$1דרייב הפרטי') : named;
}
