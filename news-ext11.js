// Owner, 25.11: extension 11 = online channels by topic, every new video the
// moment it can be downloaded, newest first, each topic in its own extension:
//   /11      menu (api): 1 news, 2 Torah lessons, 3 music, 4 technology
//   /11/N    playfile, start=max: the newest file first. Keys like extension 7
//            (1 +10s, 3 -10s, 4 older, 6 newer, 7 +3 min, 5 pause, * star menu,
//            8 details, 9 Hebrew dubbing saved to extension 7) plus
//            2 = delete this file (1 = confirm, 2 = cancel); 0 = back to /11,
//            # = main menu.
//   /11/N/A  archive A of topic N (when /11/N fills up), inside its own topic.
// Every file: downloaded on our server (free path only, never the paid
// engine), mastered at the owner's phone spec (WAV 16 kHz mono 16-bit; speech:
// low cut 100 Hz, gentle noise reduction, peak -2 dB; music -3 dB), uploaded
// to Yemot and deleted from the server at once. Kept until the owner deletes.
// A Yemot playfile folder numbers files 000-999: when one is full, its older
// half moves to the topic's next archive folder and the newer half moves down.
import { spawn } from 'node:child_process';
import { promises as fs, readFileSync, writeFileSync, mkdirSync, renameSync, openSync, writeSync, fsyncSync, closeSync, copyFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PLAY_KEYS } from './branch2-ext7.js';
import { readSite, titleKey } from './news-site-source.js';
import { readMako } from './mako-source.js';
import { readDrive, readHamenagen, readRanLevi, extractEpisodeAudio } from './music-sources.js';

// id: the channel id when known (checked: 25.11); handle: resolved on the
// server; query: found by YouTube's own channel search (checked in
// /news-status: the channel title found is shown next to each one).
// Owner, 27.11: 11/1 has two parts. 11/1/1: the main news channels;
// 11/1/2: news from many other channels. Channels found by their YouTube
// search are checked by name (names), so a wrong channel is never taken.
// dub: the channel speaks English; each video is turned into spoken Hebrew.
const q = (key, title, query, names, extra = {}) => ({ key, title, query, names, ...extra });
export const NEWS_CHANNELS = [
  // 2.12 (owner): Kikar HaShabbat puts its shows on its own site (none on YouTube for a day):
  // the site first, YouTube too; the same story twice is taken once.
  { key: 'kikar', title: 'כיכר השבת', handle: 'kikarhashabat', alsoYoutube: true, site: { list: 'https://www.kikar.co.il/videos', linkRe: '/videos/[^"/#?]+/[^"/#?]+' } },
  { key: '14', title: 'עכשיו 14', id: 'UCKEImtWikw9usC1pl_9m1nQ', handle: 'c14news' },
  q('arutz7', 'ערוץ 7', 'ערוץ 7 חדשות', ['ערוץ 7', 'Arutz Sheva', 'Arutz 7']),
  // Owner, 1.12 (18:38): 11/1 keeps only the YouTube channels, Channel 12's included; its site updates are in 11/4.
  { key: '12', title: 'חדשות 12', handle: 'israelnews' },
  { key: 'i24', title: 'i24NEWS בעברית', id: 'UCisowXt5wZkp2sR3rFh9lnQ' },
  { key: 'kan', title: 'כאן חדשות', id: 'UC_HwfTAcjBESKZRJq6BTCpg', handle: 'KAN11NEWS' },
  { key: '13', title: 'חדשות 13', id: 'UCvQmPpU20hw1Trss_CVwaew' },
  q('ch16', 'ערוץ 16', 'ערוץ 16', ['ערוץ 16', 'Channel 16', 'ch16']),
];
export const OTHER_NEWS_CHANNELS = [
  // Owner, 27.11: from the main channels (11/1/1) to here, with their files.
  q('ch24', 'ערוץ 24', 'ערוץ 24 חדשות', ['ערוץ 24', 'Channel 24']),
  q('reshet13', 'רשת 13', 'רשת 13', ['רשת 13', 'Reshet 13']),
  q('kandigital', 'כאן דיגיטל', 'כאן דיגיטל תאגיד השידור הישראלי', ['כאן | דיגיטל', 'כאן דיגיטל']),
  { key: 'knesset', title: 'ערוץ כנסת', handle: 'KnessetTV' },
  q('leumanut', 'ערוץ לאומנות', 'ערוץ לאומנות', ['לאומנות']),
  q('mechadesh', 'חדשות המחדש', 'חדשות המחדש', ['המחדש']),
  q('israelhayom', 'ישראל היום', 'ישראל היום', ['ישראל היום', 'Israel Hayom']),
  q('yediot', 'ידיעות אחרונות', 'ידיעות אחרונות ynet', ['ידיעות אחרונות', 'ynet']),
  q('police', 'משטרת ישראל', 'משטרת ישראל', ['משטרת ישראל', 'Israel Police']),
  q('mabat', 'מבט מהשטח', 'מבט מהשטח', ['מבט מהשטח']),
  q('charedi', 'מה שמעניין בציבור החרדי', 'מה שמעניין בציבור החרדי', ['מה שמעניין בציבור החרדי']),
  q('derech', 'דרך המלך', 'דרך המלך חדשות', ['דרך המלך', 'Derech Hamelech'], { handles: ['derechhamelech', 'DerechHamelechNews'] }),
  q('idf', 'צה"ל', 'צה"ל - צבא ההגנה לישראל', ['צבא ההגנה לישראל', 'צה"ל', 'IDF']),
  q('yehezkeli', 'צבי יחזקאלי', 'צבי יחזקאלי', ['יחזקאלי', 'Yehezkeli']),
  q('kolbarama', 'רדיו קול ברמה', 'רדיו קול ברמה', ['קול ברמה']),
  q('aitelly', 'AiTelly', 'AiTelly', ['AiTelly'], { dub: true }),
  q('ihud', 'איחוד הצלה', 'איחוד הצלה ישראל', ['איחוד הצלה', 'United Hatzalah']),
  q('haaretz', 'הארץ', 'Haaretz הארץ', ['Haaretz', 'הארץ']),
  q('neiess', 'נייעס חמים', 'נייעס חמים', ['נייעס']),
  q('mod', 'משרד הביטחון', 'משרד הביטחון', ['משרד הביטחון', 'Ministry of Defense']),
  q('segal', 'עמית סגל', 'Amit Segal עמית סגל', ['עמית סגל', 'Amit Segal']),
  q('magal', 'ינון מגל', 'ינון מגל', ['ינון מגל', 'Yinon Magal', 'מגל'], { handles: ['yinonmagal', 'YinonMagal1', 'magalyinon'] }),
  q('shibolet', 'סלע מאיר - ספריית שיבולת', 'סלע מאיר - ספריית שיבולת', ['שיבולת', 'סלע מאיר']),
  q('kolchai', 'קול חי', 'קול חי', ['קול חי']),
  q('srugim', 'סרוגים', 'סרוגים', ['סרוגים', 'Srugim']),
  q('kolyehudi', 'הקול היהודי', 'הקול היהודי', ['הקול היהודי']),
  q('bennett', 'נפתלי בנט', 'Naftali Bennett נפתלי בנט', ['נפתלי בנט', 'Naftali Bennett']),
  q('united24', 'UNITED24', 'UNITED24', ['UNITED24'], { dub: true }),
  q('calcalist', 'כלכליסט', 'Calcalist כלכליסט', ['Calcalist', 'כלכליסט']),
  q('updates', 'חדשות ועדכונים', 'חדשות ועדכונים', ['חדשות ועדכונים', 'חדשות ועידכונים']),
  // The channel speaks Yiddish (checked 27.11): dubbed to Hebrew as well.
  { key: 'onedge', title: 'On Edge News', handle: 'OnEdgeNews', dub: true },
  q('taub', 'גדי טאוב: שומר סף', 'גדי טאוב שומר סף', ['שומר סף', 'גדי טאוב', 'Gadi Taub'], { handles: ['gaditaub', 'GadiTaub1', 'shomersaf'] }),
  q('kolmashekore', 'כל מה שקורה בציבור', 'כל מה שקורה בציבור החרדי', ['כל מה שקורה בציבור', 'כל מה שקורה']),
  q('shabak', 'שירות הביטחון הכללי', 'שב"כ שירות הביטחון הכללי', ['שירות הביטחון הכללי', 'Israeli Security Agency', 'שב"כ', 'Shin Bet'], { handles: ['shinbet', 'ISA_ShinBet', 'shabak'] }),
  q('privatenews', 'ThePrivatenews', 'ThePrivatenews', ['privatenews', 'private news'], { handles: ['ThePrivatenews', 'theprivatenews'] }),
  q('pikud', 'פיקוד העורף', 'פיקוד העורף', ['פיקוד העורף', 'Home Front Command'], { handles: ['pikudhaoref', 'PikudHaOref', 'IDFHomeFrontCommand'] }),
  q('gpo', 'לשכת העיתונות הממשלתית', 'Government Press Office Israel', ['Government Press Office', 'לשכת העיתונות', 'GPO'], { handles: ['GPOIsrael', 'israelgpo', 'GovernmentPressOffice'] }),
  q('crux', 'CRUX', 'CRUX news', ['CRUX'], { dub: true, handles: ['CRUX', 'cruxnews', 'CRUXnews'] }),
  q('bluepaw', 'Blue Paw Print', 'Blue Paw Print', ['Blue Paw Print', 'BluePawPrint'], { dub: true, handles: ['BluePawPrint', 'bluepawprint'] }),
  q('keshet12', 'קשת 12', 'קשת 12', ['קשת 12', 'Keshet 12', 'mako'], { handles: ['keshet12', 'Keshet12Official', 'mako'] }),
];
// 27.12 (owner, new system): no channels that speak only English (the dubbed ones) in the online updates.
if (String(process.env.YEMOT_LAYOUT || '').trim() === 'v2') for (let k = OTHER_NEWS_CHANNELS.length - 1; k >= 0; k--) if (OTHER_NEWS_CHANNELS[k].dub) OTHER_NEWS_CHANNELS.splice(k, 1);
// Owner, 25.11: Torah lessons. Yedid Nefesh is not on YouTube: its own
// channel site (chatfree) lists the posts publicly, each video a plain file.
export const TORAH_CHANNELS = [
  { key: 'yedid', title: 'ידיד נפש', type: 'chatfree', base: 'https://yedid-nefesh.chatfree.app' },
  { key: 'hidabroot', title: 'הידברות', handle: 'hidabroot', query: 'הידברות' },
  { key: 'ch2000', title: 'ערוץ 2000', query: 'ערוץ 2000' },
  { key: 'gozal', title: 'הרב אילן גוזל', query: 'הרב אילן גוזל העמוד הרשמי' },
];
// Owner, 21.12 (request 202, 219): extension 11/6 = "עושים היסטוריה" with Ran Levi.
// Primary source: his official podcast RSS feed at ranlevi.com (direct MP3 audio files);
// YouTube (@RanLevi) is kept as fallback/channel definition.
export const HISTORY_CHANNELS = [
  { key: 'ranlevi', title: 'רן לוי', type: 'ranlevi', rss: 'https://www.ranlevi.com/feed/podcast/', archiveApi: 'https://osimhistoria.com/wp-json/wp/v2/podcast', archiveTitleRe: 'עושים היסטוריה', handle: 'RanLevi', query: 'רן לוי עושים היסטוריה', names: ['רן לוי', 'Ran Levi'] },
];
export const MUSIC_CHANNELS = [
  { key: 'ribo', title: 'ישי ריבו', query: 'ישי ריבו' },
  { key: 'shwekey', title: 'יעקב שוויקי', query: 'Yaakov Shwekey' },
  { key: 'steinmetz', title: 'מוטי שטיינמץ', query: 'מוטי שטיינמץ' },
  { key: 'fried', title: 'אברהם פריד', query: 'Avraham Fried' },
  { key: 'benari', title: 'חנן בן ארי', query: 'חנן בן ארי' },
  { key: 'turgeman', title: "עקיבא תורג'מן", query: "עקיבא תורג'מן", names: ["תורג'מן", 'Turgeman', 'עקיבא', 'Akiva'] },
  { key: 'herzlich', title: 'אלי הרצליך', query: 'אלי הרצליך' },
  { key: 'weber', title: 'בערי וובר', query: 'Beri Weber' },
  { key: 'shapiro', title: 'מרדכי שפירא', query: 'Mordechai Shapiro' },
  { key: 'dadya', title: 'איציק דדיה', query: 'איציק דדיה' },
  { key: 'ziongolan', title: 'ציון גולן', query: 'ציון גולן' },
];
// Owner, 29.11: 11/3 is "music updates" - every new song of the public Google
// Drive folder of new singles (its own mp3 files, no YouTube) and of
// hamenagen.net's new songs (their YouTube video). Drive first, so a song
// found there is not taken again from hamenagen.
export const MUSIC_UPDATE_CHANNELS = [
  { key: 'gdrive_singles', title: 'סינגלים חדשים', type: 'gdrive', folder: '1rSmPFwZcFsobxBuS4aT1_ysYtiVnvBiG', firstPerChannel: 10, maxAgeDays: 30 },
  { key: 'hamenagen', title: 'המנגן', type: 'hamenagen', rss: 'https://hamenagen.net/category/music-news/feed/', firstPerChannel: 10, maxAgeDays: 14 },
];
export const TECH_CHANNELS = [
  // 27.11: Y4PC has no findable YouTube channel any more (the search gave an
  // unrelated English one), so it is left out.
  { key: 'gadgety', title: "גאדג'טי", query: "גאדג'טי gadgety", names: ["גאדג'טי", 'Gadgety'] },
  { key: 'hwzone', title: 'HWzone', query: 'HWzone', names: ['HWzone'] },
  { key: 'geektime', title: 'גיקטיים', query: 'Geektime גיקטיים', names: ['Geektime', 'גיקטיים'] },
];

export const NEWS_ROOT = '/11';
export const NEWS_DIR = '/11/1';
export const INDEX = 'ivr2:/2/youtubeaudio/news11_index.json';
export const MAX_FILES = 1000; // 000-999 in one playfile folder
export const FIRST_ARCHIVE = 1, LAST_ARCHIVE = 9;
export const NEWS_MARK = 'news11=yes';
// first: what the very first round of a topic takes (news: the last 2 hours;
// the others: the newest few of each channel, so the topic starts with content).
// news: the short/long download lanes, and a full folder drops its oldest
// files (owner, 27.11: the other topics keep every file until he deletes it).
// Owner, 1.12 (18:38): extension 11/4 = Channel 12's site updates (N12's
// official RSS lists, each headline and summary read aloud in Hebrew).
export const N12_SITE_CHANNELS = [{ key: 'n12site', title: 'חדשות 12', type: 'mako', firstPerChannel: 5, maxAgeDays: 1 }];
export const TOPICS = {
  '1': { title: 'חדשות מהערוצים המרכזיים', menuTitle: 'חדשות אונליין', dir: '/11/1/1', news: true, kind: 'lesson', index: INDEX, priority: 0, firstHours: 2, maxAgeDays: 7, everyMin: 2, channels: NEWS_CHANNELS },
  // 29.11 (owner, chat): the other news is extension 11/5 (its files moved
  // there from 11/1/2), frozen: not polled and not downloaded until he asks.
  '5': { title: 'חדשות שונות', dir: '/11/5', menuTitle: 'חדשות שונות', news: true, kind: 'lesson', index: 'ivr2:/2/youtubeaudio/news11_t5_index.json', priority: 0.5, firstHours: 2, maxAgeDays: 7, everyMin: 6, frozen: true, channels: OTHER_NEWS_CHANNELS },
  // Owner, 27.11: 11/2 in two parts - 11/2/1 the channels he chose,
  // 11/2/2 every Torah channel of LobbyTube.
  // Owner, 27.11: the chosen channels without a limit - every new lesson,
  // however old it is when found, checked every 5 minutes, its own lane.
  '2': { title: 'הערוצים הנבחרים', menuTitle: 'שיעורי תורה', dir: '/11/2/1', kind: 'lesson', index: 'ivr2:/2/youtubeaudio/news11_t2_index.json', priority: 1, firstPerChannel: 3, maxAgeDays: 3650, everyMin: 5, ownLane: true, channels: TORAH_CHANNELS },
  'T2': { title: 'כל ערוצי שיעורי התורה', dir: '/11/2/2', parent: '2', kind: 'lesson', index: 'ivr2:/2/youtubeaudio/news11_T2_index.json', priority: 1, maxAgeDays: 3, everyMin: 10, perDay: 15, channels: [] },
  // 26.11: singers upload seldom, so a 14-day limit left most of them empty;
  // the newest songs of each are taken even if months old (firstKey: their
  // first round is made again once with the new limit).
  // 29.11 (owner): 11/3 = music updates (see MUSIC_UPDATE_CHANNELS).
  // Owner, 8.12 (request 60): 11/3 in two parts - 11/3/1 all the rest (hamenagen.net),
  // 11/3/2 the singles and clips (the Google Drive folder).
  '3': { title: 'חדשות המוזיקה מאתר המנגן', menuTitle: 'עדכוני מוזיקה', dir: '/11/3/1', kind: 'song', index: 'ivr2:/2/youtubeaudio/news11_t3_index.json', priority: 1.5, firstPerChannel: 10, maxAgeDays: 30, firstKey: 'v3', everyMin: 10, channels: MUSIC_UPDATE_CHANNELS.filter(c => c.type !== 'gdrive') },
  'T3': { title: 'סינגלים וקליפים פרוג', dir: '/11/3/2', parent: '3', kind: 'song', index: 'ivr2:/2/youtubeaudio/news11_T3_index.json', priority: 1.5, firstPerChannel: 10, maxAgeDays: 30, firstKey: 'v3', everyMin: 10, channels: MUSIC_UPDATE_CHANNELS.filter(c => c.type === 'gdrive') },
  '4': { title: 'עדכוני חדשות 12', menuTitle: 'עדכוני חדשות 12', dir: '/11/4', news: true, kind: 'lesson', index: 'ivr2:/2/youtubeaudio/news11_t4n12_index.json', priority: 0.2, firstKey: 'n12', maxAgeDays: 1, everyMin: 2, channels: N12_SITE_CHANNELS },
  // Owner, 21.12 (request 202): 11/6 "עושים היסטוריה" (Ran Levi): every new
  // video at once (the feed), plus a backlog of older videos.
  // Owner, 22.12 (request 221): split in two - 11/6/1 the new episodes, every
  // new upload without a limit; 11/6/2 the old ones, one file every 3 hours
  // (the site's archive backlog, see backlogTarget below) - what he has not
  // heard yet, since an old episode reaches the phone only through that
  // backlog. The feed itself is polled once, by topic 6.
  '6': { title: 'עושים היסטוריה חדשים', menuTitle: 'עושים היסטוריה', dir: '/11/6/1', kind: 'lesson', index: 'ivr2:/2/youtubeaudio/news11_t6_index.json', priority: 1.2, firstKey: 'hist202', firstPerChannel: 3, maxAgeDays: 3650, everyMin: 5, ownLane: true, backlogTarget: 'H6', channels: HISTORY_CHANNELS },
  'H6': { title: 'עושים היסטוריה ישנים', menuTitle: 'עושים היסטוריה ישנים', dir: '/11/6/2', parent: '6', kind: 'lesson', index: 'ivr2:/2/youtubeaudio/news11_h6_index.json', priority: 1.21, firstKey: 'hist202', maxAgeDays: 3650, everyMin: 5, ownLane: true, backlog: { every3h: 1 }, channels: [] },
  // The technology topic (off) keeps its files, set aside in 11/4_old.
  'T4': { title: 'טכנולוגיה', dir: '/11/4_old', kind: 'lesson', index: 'ivr2:/2/youtubeaudio/news11_t4_index.json', priority: 2, firstPerChannel: 2, maxAgeDays: 14, everyMin: 15, channels: TECH_CHANNELS },
};
const STATE_DIR = process.env.NEWS_STATE_DIR || path.join(os.homedir(), 'yemot-news');

// ---- LobbyTube topics (owner, 27.11) ----
// The owner opened lobbytube.co.il in his own browser; the channel lists of
// its topics (every channel each topic shows) came from there into
// lobby.json. Each topic of the site is a folder of 11 (11/5 on), except
// its news topic; Torah lessons, music and technology join 11/2, 11/3, 11/4.
// Thousands of channels: each round looks at a slice of them (the feeds are
// spread over hours), a channel's first round takes only its newest video
// of the last 3 days, and each topic gets at most LOBBY_PER_DAY files a day.
export const LOBBY_FILE = path.join(STATE_DIR, 'lobby.json');
// 29.11: LobbyTube's music is left out too (11/3 is now the music updates);
// skipping it keeps every other LobbyTube folder number as it was.
export const LOBBY_SKIP = ['חדשות ואקטואליה', 'מוזיקה', 'חדשות מוזיקה'];
const LOBBY_JOIN = { 'שיעורי תורה': 'T2', "טכנולוגיה וגאדג'טים": 'T4' };
const LOBBY_SONGS = ['מוזיקה', 'חדשות מוזיקה'];
export const LOBBY_PER_DAY = Number(process.env.LOBBY_PER_DAY || 15);
const LOBBY_SLICE = Number(process.env.LOBBY_SLICE || 15);
export function applyLobby(data) {
  const cats = data?.cats || {};
  // A topic keeps its folder once it has one (found by its name); a new one
  // takes the next free folder.
  let folder = Math.max(4, ...Object.values(TOPICS).filter(x => x.lobby).map(x => Number(x.dir.split('/')[2]) || 0)) + 1, added = 0;
  // 29.11: a folder of a fixed topic (11/5 = other news) is never taken.
  const fixedFolders = new Set(Object.values(TOPICS).filter(x => !x.lobby).map(x => Number(String(x.dir || '').split('/')[2]) || 0));
  const nextFree = () => { while (fixedFolders.has(folder)) folder++; return folder; };
  for (const name of data?.order || Object.keys(cats)) {
    if (LOBBY_SKIP.includes(name) || !Array.isArray(cats[name])) continue;
    const ids = [...new Set(cats[name].filter(id => /^UC[A-Za-z0-9_-]{22}$/.test(id)))];
    let t = LOBBY_JOIN[name] || Object.keys(TOPICS).find(k => TOPICS[k].lobby && TOPICS[k].title === name);
    if (!t) {
      nextFree();
      t = 'L' + folder;
      TOPICS[t] ||= { title: name, dir: NEWS_ROOT + '/' + folder, lobby: true, kind: LOBBY_SONGS.includes(name) ? 'song' : 'lesson',
        index: 'ivr2:/2/youtubeaudio/news11_' + t + '_index.json', priority: 3, maxAgeDays: 3, everyMin: 30, perDay: LOBBY_PER_DAY, channels: [] };
      folder++;
    }
    const topic = TOPICS[t];
    const have = new Set(topic.channels.map(c => c.id).filter(Boolean));
    topic.channels = topic.channels.filter(c => !c.lobby);
    for (const id of ids) {
      if (have.has(id)) continue;
      topic.channels.push({ key: 'lb_' + id, title: '', id, lobby: true, firstPerChannel: 1, maxAgeDays: 3 });
      added++;
    }
  }
  return added;
}
// The lists the owner brought from LobbyTube (27.11) ship with the code;
// a newer import on this server goes before them.
const LOBBY_SHIPPED = new URL('./lobby-channels.json', import.meta.url);
export function loadLobby() {
  // The shipped lists first (they fix the folder numbers), then what was
  // imported on this server, topic by topic.
  let n = 0;
  for (const f of [LOBBY_SHIPPED, LOBBY_FILE]) { try { n += applyLobby(JSON.parse(readFileSync(f, 'utf8'))); } catch {} }
  return n;
}
export function importLobby(data) {
  const clean = { at: new Date().toISOString(), order: [], cats: {} };
  for (const [name, ids] of Object.entries(data?.cats || {})) {
    if (typeof name !== 'string' || name.length > 60 || !Array.isArray(ids)) continue;
    clean.order.push(name);
    clean.cats[name] = ids.filter(id => /^UC[A-Za-z0-9_-]{22}$/.test(String(id))).slice(0, 3000);
  }
  if (Array.isArray(data?.order)) clean.order = data.order.filter(n => clean.cats[n]);
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(LOBBY_FILE, JSON.stringify(clean));
  return { topics: clean.order.length, channels: Object.values(clean.cats).reduce((a, b) => a + b.length, 0), added: applyLobby(clean) };
}
const STATE_FILE = path.join(STATE_DIR, 'state.json');

export const file3 = n => String(n).padStart(3, '0');
// Owner, 29.11: only 11/1 (main news, with the frozen other news) and 11/2 (the chosen channels)
// work; every other topic is off: not polled, not downloaded, not on the menu, not set up.
// Nothing is deleted - NEWS11_ACTIVE (comma list) switches topics back on.
const ACTIVE_TOPICS = new Set(String(process.env.NEWS11_ACTIVE || '1,5,2,3,T3,4,6,H6').split(',').map(x => x.trim()).filter(Boolean));
export const topicOff = t => !ACTIVE_TOPICS.has(String(t));
export const topicDir = t => TOPICS[t]?.dir || NEWS_ROOT + '/' + t;
export const archiveDir = (t, a) => topicDir(t) + '/' + a;
// The topics on the first menu (11/1 holds two, 11/1/1 and 11/1/2).
export const menuTopics = () => Object.keys(TOPICS).filter(k => !TOPICS[k].parent && !topicOff(k));
export const childTopics = k => [k, ...Object.keys(TOPICS).filter(c => TOPICS[c].parent === k && !topicOff(c))];
// "/11/2" -> { t: '2', a: 0 }; "/11/2/3" -> { t: '2', a: 3 }; "/11/1/2/4" -> { t: '5', a: 4 }.
export function topicOfDir(dir) {
  const d = String(dir || '').replace(/\/+$/, '');
  for (const t of Object.keys(TOPICS)) {
    const base = topicDir(t);
    if (d === base) return { t, a: 0 };
    const m = new RegExp('^' + base.replace(/\//g, '\\/') + '\\/([1-9])$').exec(d);
    if (m) return { t, a: Number(m[1]) };
  }
  return null;
}
const topicOf = q => TOPICS[q?.topic] ? String(q.topic) : '1';

// ---- Yemot settings ----
export function playIni(publicUrl, dir, title) {
  const keys = { ...PLAY_KEYS };
  // Owner, 9.12: extension 11 plays with this server down too - 4 / 6 are
  // Yemot's own keys (4 = the older file before it, 6 = the newer one), not
  // the server's jump. Highest number = newest = played first (start=max).
  keys.control_play4 = 'minus';
  keys.control_play6 = 'plus';
  keys.control_play2 = 'send_api'; // delete this file (asks 1 / 2 first)
  keys.control_play0 = 'go_to_folder';
  keys.playfile_control_play_0_goto = NEWS_ROOT;
  keys['control_play#'] = 'go_to_folder';
  keys['playfile_control_play_#_goto'] = '/';
  return ['type=playfile', 'title=' + title, 'start=max', 'save_last_play=yes',
    'api_link=' + String(publicUrl || '').replace(/\/$/, '') + '/yemot-media',
    ...Object.entries(keys).map(([k, v]) => k + '=' + v), NEWS_MARK].join('\n') + '\n';
}
// Owner, 9.12: the menus of extension 11 are Yemot's own menus (type=menu, the
// spoken menu as M1000.wav in the folder), so the whole of extension 11 opens
// and plays with this server down; only the files are added by the server.
// A topic with one part opens straight into its folder; 0 goes back (a folder
// "0" that leads one level up, to the main menu from 11 itself).
// Returns [{ dir, ini, text }] - text is the spoken menu (null: no menu).
export function nativeMenuLayout() {
  const digitOf = k => topicDir(k).split('/')[2];
  const top = menuTopics().filter(k => /^[1-9]$/.test(digitOf(k))).sort((a, b) => digitOf(a) - digitOf(b));
  const out = [];
  const sayTop = 'ערוצים אונליין. ' + top.map(k => 'ל' + (TOPICS[k].menuTitle || TOPICS[k].title) + ' הקישו ' + digitOf(k)).join('. ') + '. לתפריט הראשי הקישו אפס.';
  out.push({ dir: NEWS_ROOT, ini: ['type=menu', 'title=ערוצים אונליין', NEWS_MARK].join('\n') + '\n', text: sayTop });
  out.push({ dir: NEWS_ROOT + '/0', ini: ['type=go_to_folder', 'go_to_folder=/', 'title=לתפריט הראשי', NEWS_MARK].join('\n') + '\n', text: null });
  for (const k of top) {
    const d = NEWS_ROOT + '/' + digitOf(k);
    const kids = childTopics(k);
    if (kids.length > 1) {
      const nums = kids.map(c => topicDir(c).slice(d.length + 1));
      if (!nums.every(n => /^[1-9]$/.test(n))) continue;
      const say = (TOPICS[k].menuTitle || TOPICS[k].title) + '. ' + kids.map((c, i) => 'ל' + TOPICS[c].title + ' הקישו ' + nums[i]).join('. ') + '. לחזרה הקישו אפס.';
      out.push({ dir: d, ini: ['type=menu', 'title=' + (TOPICS[k].menuTitle || TOPICS[k].title), NEWS_MARK].join('\n') + '\n', text: say });
      out.push({ dir: d + '/0', ini: ['type=go_to_folder', 'go_to_folder=' + NEWS_ROOT, 'title=חזרה', NEWS_MARK].join('\n') + '\n', text: null });
    } else if (topicDir(k) !== d) {
      out.push({ dir: d, ini: ['type=go_to_folder', 'go_to_folder=' + topicDir(k), 'title=' + (TOPICS[k].menuTitle || TOPICS[k].title), NEWS_MARK].join('\n') + '\n', text: null });
    }
  }
  return out;
}
// 11/1: asks which part (1 main channels, 2 other channels).
export function partMenuIni(publicUrl, parent) {
  return ['type=api', 'api_link=' + String(publicUrl || '').replace(/\/$/, '') + '/yemot-youtube', 'api_add_0=news=menu', 'api_add_1=news_parent=' + parent, 'title=' + TOPICS[parent].menuTitle, NEWS_MARK].join('\n') + '\n';
}
export function menuIni(publicUrl) {
  return ['type=api', 'api_link=' + String(publicUrl || '').replace(/\/$/, '') + '/yemot-youtube', 'api_add_0=news=menu', 'title=ערוצים אונליין', NEWS_MARK].join('\n') + '\n';
}

// ---- Feeds ----
const ent = s => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&').trim();
export function parseFeed(xml) {
  const out = [];
  const channelTitle = ent((/<feed[\s\S]*?<title>([\s\S]*?)<\/title>/.exec(String(xml || '')) || [])[1]);
  for (const m of String(xml || '').matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const videoId = (/<yt:videoId>([A-Za-z0-9_-]{11})<\/yt:videoId>/.exec(e) || [])[1];
    if (!videoId) continue;
    out.push({ videoId, title: ent((/<title>([\s\S]*?)<\/title>/.exec(e) || [])[1]),
      published: (/<published>([^<]+)<\/published>/.exec(e) || [])[1] || null,
      short: /\/shorts\//.test((/<link[^>]*href="([^"]+)"/.exec(e) || [])[1] || '') });
  }
  return { channelTitle, items: out };
}
export const feedUrl = id => 'https://www.youtube.com/feeds/videos.xml?channel_id=' + id;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

// The channel id behind a handle (the channel page names it).
export async function resolveHandle(handle, fetchImpl = fetch) {
  const r = await fetchImpl('https://www.youtube.com/@' + encodeURIComponent(handle), { headers: { 'user-agent': UA, 'accept-language': 'he,en;q=0.8', cookie: 'CONSENT=YES+1' }, signal: AbortSignal.timeout(20000) });
  const html = await r.text();
  const id = (/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})"/.exec(html) || /"externalId":"(UC[A-Za-z0-9_-]{22})"/.exec(html) || /"channelId":"(UC[A-Za-z0-9_-]{22})"/.exec(html) || [])[1];
  return id || null;
}

// The channel YouTube's own channel search puts first for a name. 26.11: an
// automatic "- Topic" channel is never taken (עקיבא תורג'מן came out as
// "Zusha - Topic"), and a channel whose title carries one of the singer's
// names goes before the others.
export const searchSeen = {};
export function pickChannel(html, names = [], seenKey = '') {
  const found = [...String(html || '').matchAll(/"channelRenderer":\{"channelId":"(UC[A-Za-z0-9_-]{22})","title":\{"simpleText":"((?:[^"\\]|\\.)*)"/g)]
    .map(m => ({ id: m[1], title: m[2] }));
  // What the search showed (status), to see why a channel was not taken.
  if (seenKey) searchSeen[seenKey] = { at: new Date().toISOString(), htmlLen: String(html || '').length, titles: found.slice(0, 5).map(c => c.title) };
  if (!found.length) return (/"channelRenderer":\{"channelId":"(UC[A-Za-z0-9_-]{22})"/.exec(String(html || '')) || [])[1] || null;
  const ok = found.filter(c => !/\s[-–]\s*Topic$|\s[-–]\s*נושא$/i.test(c.title));
  const low = names.map(n => String(n).toLowerCase()).filter(n => n.length >= 3);
  const named = ok.find(c => low.some(n => c.title.toLowerCase().includes(n)));
  if (named || low.length) return named?.id || null;
  return ok[0]?.id || (/"channelRenderer":\{"channelId":"(UC[A-Za-z0-9_-]{22})"/.exec(String(html || '')) || [])[1] || null;
}
export async function resolveQuery(q, fetchImpl = fetch, names = [], seenKey = '') {
  const r = await fetchImpl('https://www.youtube.com/results?search_query=' + encodeURIComponent(q) + '&sp=EgIQAg%253D%253D', { headers: { 'user-agent': UA, 'accept-language': 'he,en;q=0.8', cookie: 'CONSENT=YES+1' }, signal: AbortSignal.timeout(20000) });
  return pickChannel(await r.text(), names, seenKey);
}
// A channel's own page: its id and its name (27.11: a handle is taken only
// when the name matches, like a search).
export async function handleInfo(handle, fetchImpl = fetch) {
  const r = await fetchImpl('https://www.youtube.com/@' + encodeURIComponent(handle), { headers: { 'user-agent': UA, 'accept-language': 'he,en;q=0.8', cookie: 'CONSENT=YES+1' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) return null;
  const html = await r.text();
  const id = (/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})"/.exec(html) || /"externalId":"(UC[A-Za-z0-9_-]{22})"/.exec(html) || [])[1];
  const title = (/<meta property="og:title" content="([^"]*)"/.exec(html) || [])[1] || '';
  return id ? { id, title } : null;
}

// ---- A channel site (chatfree, e.g. Yedid Nefesh): its public post list
// (sitemap) and each post's public page, where the video is a plain file. ----
export function parseSitemapPosts(xml) {
  return [...new Set([...String(xml || '').matchAll(/\/post\/(\d+)</g)].map(m => Number(m[1])))].sort((a, b) => b - a);
}
export function parsePostPage(html) {
  const h = String(html || '');
  const video = (/video-embedded#?\]\((https:\/\/[^)\s"<>]+)\)/.exec(h) || /<meta property="og:video(?::url)?" content="([^"]+)"/.exec(h) || [])[1] || null;
  const raw = ent((/<meta property="og:title" content="([^"]*)"/.exec(h) || /<title>([\s\S]*?)<\/title>/.exec(h) || [])[1] || '');
  const title = raw.replace(/\s*\|[^|]*$/, '').replace(/\[(?:video|image)-embedded[^\]]*\]\([^)]*\)?/g, ' ').replace(/(?:video|image)-embedd\S*/g, ' ').replace(/[#*_`>]+/g, ' ').replace(/…/g, ' ').replace(/\s+/g, ' ').trim().replace(/[\s\[\]()|]+$/, '').slice(0, 160);
  const published = (/<time datetime="([^"]+)"/.exec(h) || /"datePublished":"([^"]+)"/.exec(h) || /article:published_time" content="([^"]+)"/.exec(h) || [])[1] || null;
  return { video, title, published };
}

// ---- Local state (a small list, never media) ----
// A power cut can leave state.json empty or half written: fall back to the
// last good copy (state.json.bak) instead of starting from nothing (which
// would renumber the files and download everything again).
export function loadState() {
  for (const f of [STATE_FILE, STATE_FILE + '.bak']) {
    try { const o = JSON.parse(readFileSync(f, 'utf8')); if (o && typeof o === 'object') return o; } catch {}
  }
  return {};
}
export function saveState(s) {
  try {
    mkdirSync(STATE_DIR, { recursive: true });
    const data = JSON.stringify(s);
    const fd = openSync(STATE_FILE + '.tmp', 'w'); // on disk before the rename, so a power cut cannot leave it empty
    try { writeSync(fd, data); fsyncSync(fd); } finally { closeSync(fd); }
    try { copyFileSync(STATE_FILE, STATE_FILE + '.bak'); } catch {}
    renameSync(STATE_FILE + '.tmp', STATE_FILE);
  } catch {}
}

export const status = { started: null, lastPoll: null, channels: {}, queue: [], working: {}, log: [], rotation: null, first: null };
const note = x => { status.log.unshift({ at: new Date().toISOString(), ...x }); status.log.length = Math.min(status.log.length, 60); };

// One round over the channels of every topic that is due. New videos are
// queued; a topic's first round ever takes only the last 2 hours (news) or the
// newest few of each channel (the other topics), never a channel's history.
const searchBudget = { left: 0 };
async function channelIds(ch, st, row, deps, now) {
  let ids = st.ids[ch.key];
  const sig = JSON.stringify([ch.id || '', ch.handle || '', ch.query || '', ch.names || [], ch.handles || []]);
  if (!ids || !ids.length || (st.idsAt?.[ch.key] || 0) < now - 24 * 3600e3 || (st.idsSig?.[ch.key] || '') !== sig) {
    const set = new Set(ch.id ? [ch.id] : []);
    if (ch.handle) { const r = await resolveHandle(ch.handle, deps.fetch).catch(e => { row.resolveError = String(e?.message || e).slice(0, 100); return null; }); if (r) set.add(r); }
    // 27.11: YouTube's search answers nothing when asked many times at once,
    // so a few searches per round, spaced, and a failed one waits 20 minutes.
    st.searchTried ||= {};
    if (!set.size && ch.query && (searchBudget.left <= 0 || (st.searchTried[ch.key] || 0) > now - 20 * 60000)) return ids || [];
    if (!set.size && ch.query) { searchBudget.left--; st.searchTried[ch.key] = now; if (deps.searchGapMs !== 0) await new Promise(r => setTimeout(r, deps.searchGapMs || 2500)); }
    // Possible handles, each taken only when its name matches.
    for (const h of ch.handles || []) {
      if (set.size) break;
      const info = await handleInfo(h, deps.fetch).catch(() => null);
      const low = (ch.names || []).map(n => n.toLowerCase());
      if (info && (!low.length || low.some(n => info.title.toLowerCase().includes(n)))) set.add(info.id);
      else searchSeen[ch.key + '@' + h] = { title: info?.title || null };
    }
    if (!set.size && ch.query) { const r = await resolveQuery(ch.query, deps.fetch, ch.names || [], ch.key).catch(e => { row.resolveError = String(e?.message || e).slice(0, 100); return null; }); if (r) set.add(r); }
    if (set.size) { ids = [...set]; st.ids[ch.key] = ids; (st.idsAt ||= {})[ch.key] = now; (st.idsSig ||= {})[ch.key] = sig; }
  }
  return ids || [];
}
function consider(st, t, topic, ch, it, now, firstRun, rank) {
  // A channel's first round made again (new limits): what it skipped before
  // as too old or before the start is looked at once more.
  if (firstRun === 'again' && (st.seen[it.id] === 'old' || st.seen[it.id] === 'before-start')) delete st.seen[it.id];
  if (st.seen[it.id] || st.queue[it.id]) return;
  // 29.11: only what is published after the fresh start.
  if (st.fresh?.at && it.published && Date.parse(it.published) < Date.parse(st.fresh.at)) { st.seen[it.id] = 'before-fresh'; return; }
  // 15.12: every topic but music - only what is published from the second fresh start on.
  if (st.fresh2?.at && !MUSIC_TOPICS.has(String(t)) && it.published && Date.parse(it.published) < Date.parse(st.fresh2.at)) { st.seen[it.id] = 'before-fresh2'; return; }
  const age = now - (Date.parse(it.published) || now);
  if (firstRun && topic.firstHours && age > topic.firstHours * 3600e3) { st.seen[it.id] = 'before-start'; return; }
  const perChannel = ch.firstPerChannel ?? topic.firstPerChannel;
  if (firstRun && perChannel != null && rank >= perChannel) { st.seen[it.id] = 'before-start'; return; }
  const maxAgeDays = ch.maxAgeDays || topic.maxAgeDays || 7;
  if (age > maxAgeDays * 86400e3) { st.seen[it.id] = 'old'; return; }
  st.queue[it.id] = { topic: t, ch: ch.key, chTitle: ch.title, ...(ch.dub ? { dub: true } : {}), ...(ch.lobby ? { lobby: true, maxAgeDays } : {}), ytChannel: it.channel || null, title: it.title, published: it.published, short: !!it.short, src: it.text ? 'tts' : it.url ? 'url' : 'yt', url: it.url || null, ...(it.page ? { page: it.page } : {}), ...(it.durationSec ? { durationSec: it.durationSec } : {}), ...(it.text ? { text: it.text } : {}), tries: 0, nextAt: 0, added: new Date(now).toISOString() };
  note({ queued: it.id, topic: t, ch: ch.key, title: String(it.title || '').slice(0, 80) });
}
// 27.11: 11/1 became two parts; the files that were in 11/1 move to 11/1/1
// (same numbers), once.
export function moveNewsToMainPart(io, t = '1', oldDir = NEWS_DIR) {
  return serial(async () => {
    const idx = await readIndex(io, t);
    if (idx.layout === 'main-part') return 0;
    const to = topicDir(t);
    let moved = 0;
    for (const e of Object.values(idx.items || {})) {
      if (e.dir !== oldDir) continue;
      await io.move('ivr2:' + oldDir + '/' + e.file + '.wav', 'ivr2:' + to + '/' + e.file + '.wav').then(() => moved++).catch(() => {});
      e.dir = to;
    }
    idx.layout = 'main-part';
    await io.writeJson(indexOf(t), idx); rememberIndex(t, idx);
    note({ movedToMainPart: moved, topic: t });
    return moved;
  });
}
// Owner, 29.11 (chat): a topic whose folder changed takes all its files with
// it (same numbers), once. Whatever already sat in the new folder (the old
// LobbyTube "music news" file in 11/5) is put aside in <folder>_old first,
// never deleted.
export function moveTopicFolder(io, t, fromDir, id) {
  return serial(async () => {
    const idx = await readIndex(io, t);
    if ((idx.moves || []).includes(id) || !io.list) return 0;
    const toDir = topicDir(t);
    const from = await io.list('ivr2:' + fromDir);
    if (!from) return 0; // not read: tried again at the next start
    const there = (await io.list('ivr2:' + toDir)) || [];
    for (const n of there.filter(n => /^\d{3}\.wav$/i.test(n))) await io.move('ivr2:' + toDir + '/' + n, 'ivr2:' + toDir + '_old/' + n).catch(() => {});
    let moved = 0;
    for (const n of from.filter(n => /^\d{3}\.wav$/i.test(n))) {
      try { await io.move('ivr2:' + fromDir + '/' + n, 'ivr2:' + toDir + '/' + n); moved++; } catch {}
    }
    for (const e of Object.values(idx.items || {})) if (e.dir === fromDir) e.dir = toDir;
    idx.moves = [...(idx.moves || []), id];
    await io.writeJson(indexOf(t), idx); rememberIndex(t, idx);
    note({ topicFolderMoved: t, from: fromDir, to: toDir, moved, setAside: there.length });
    return moved;
  });
}
// Owner, 29.11 (chat): "delete everything waiting to download and start
// again from now": the queue is emptied once, and from then on only what
// is published after that moment is taken.
export const FRESH_START_ID = 'fresh-29.11';
export function freshStart(st, now) {
  if (st.fresh?.id === FRESH_START_ID) return 0;
  const n = Object.keys(st.queue || {}).length;
  for (const id of Object.keys(st.queue || {})) st.seen[id] = 'reset';
  st.queue = {};
  st.fresh = { id: FRESH_START_ID, at: new Date(now).toISOString(), dropped: n };
  note({ freshStart: n });
  return n;
}
// Owner, 15.12: extension 11 stood still from 14.12 (WARP off after a power
// cut at the provider). Once it moves again, what waited meanwhile is NOT
// downloaded - except the music updates (11/3/1, 11/3/2), which are. From this
// moment each topic but music takes only what is published from now on.
export const MUSIC_TOPICS = new Set(['3', 'T3']);
export const FRESH_15_12 = 'fresh-15.12';
export function freshStartExceptMusic(st, now) {
  st.fresh2 ||= {};
  if (st.fresh2.id === FRESH_15_12) return 0;
  let n = 0;
  for (const [id, q] of Object.entries(st.queue || {})) {
    if (MUSIC_TOPICS.has(topicOf(q)) || status.working[id]) continue;
    delete st.queue[id]; st.seen[id] = 'reset-15.12'; n++;
  }
  for (const [id, g] of Object.entries(st.gaveUp || {})) if (!MUSIC_TOPICS.has(topicOf(g.q))) { delete st.gaveUp[id]; st.seen[id] ||= 'reset-15.12'; }
  st.fresh2 = { id: FRESH_15_12, at: new Date(now).toISOString(), dropped: n };
  note({ freshStartExceptMusic: n });
  return n;
}
// ---- Owner, 21.12 (request 202): the daily backlog of 11/6 ----
// Every new video of the channel comes through the feed as usual. On top of
// that, older videos are queued in two daily batches (Israel time): 3 at noon
// and 3 in the evening, always different ones (a downloaded, queued or given-up
// video is never taken again) and never today's new ones (candidates are
// published before today; the fresh-start guards of the feed path are bypassed
// on purpose, so the catalogue from before 15.12 can be taken).
export function israelNow(now = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now));
  const o = {};
  for (const p of parts) o[p.type] = p.value;
  return { day: o.year + '-' + o.month + '-' + o.day, hour: Number(o.hour) % 24, minute: Number(o.minute) };
}
export function backlogSlots(topic, st, now = Date.now()) {
  if (!topic?.backlog) return [];
  const il = israelNow(now);
  const have = slot => (st.backlog || {})[il.day + ':' + slot] || 0;
  // Owner, 22.12 (request 219): 2 files every 3 hours (Israel time) - the
  // current 3-hour window (00, 03, 06, ... 21) is topped up to its 2, never
  // a whole day of missed windows at once.
  const per3h = Number(topic.backlog.every3h || 0);
  if (per3h > 0) {
    const slot = 'h' + String(Math.floor(il.hour / 3) * 3).padStart(2, '0');
    return have(slot) < per3h ? [{ slot, need: per3h - have(slot) }] : [];
  }
  const thresholds = { night: 3, morning: 9, noon: 15, evening: 21 };
  const out = [];
  for (const [slot, th] of Object.entries(thresholds)) {
    const per = Number(topic.backlog[slot] || 0);
    if (per > 0 && il.hour >= th && have(slot) < per) out.push({ slot, need: per - have(slot) });
  }
  return out;
}
function queueBacklogItem(st, t, ch, it, now, slot) {
  if (!it?.id || st.queue[it.id] || st.seen[it.id] === 'done' || st.gaveUp?.[it.id]) return false;
  delete st.seen[it.id];
  // A direct episode file (the Ran Levi site's MP3, request 219) keeps its
  // address: src 'url' downloads the file itself; only address-less items
  // (the YouTube listing) go as 'yt'.
  st.queue[it.id] = { topic: t, ch: ch.key, chTitle: ch.title, ytChannel: it.channel || ch.title, title: it.title, published: it.published || null, short: !!it.short, src: it.url ? 'url' : 'yt', url: it.url || null, ...(it.page ? { page: it.page } : {}), backlog: slot, tries: 0, nextAt: 0, added: new Date(now).toISOString() };
  note({ queuedBacklog: it.id, topic: t, ch: ch.key, slot, title: String(it.title || '').slice(0, 80) });
  return true;
}
export async function fillBacklog(st, t, topic, pool, deps, now = Date.now()) {
  const slots = backlogSlots(topic, st, now);
  if (!slots.length) return 0;
  // The old folder (H6) has no channels of its own - the feed is read by
  // topic 6 - so the channel of the pool items (or the Ran Levi channel)
  // stands in for it here.
  const ch = topic.channels?.[0] || (pool || []).find(x => x?.ch)?.ch || HISTORY_CHANNELS[0];
  // The channel's older catalogue: a flat listing (cached an hour), with this
  // round's feed items as the fallback when the listing is unavailable.
  let listed = [];
  if (deps.listChannelVideos && ch && ch.type !== 'ranlevi') {
    st.backlogList ||= {};
    const c = st.backlogList[ch.key];
    if (!c || now - c.at > 3600e3) {
      const items = await deps.listChannelVideos(ch).catch(() => []);
      st.backlogList[ch.key] = { at: now, items: Array.isArray(items) ? items : [] };
    }
    listed = st.backlogList[ch.key].items;
  }
  const { day } = israelNow(now);
  // Titles already on the phone / waiting in the queue: the site archive and
  // the RSS feed hold the same episode (two site posts), so the same episode
  // is never taken twice (request 219).
  const knownTitles = new Set();
  for (const q of Object.values(st.queue || {})) if (q?.title) knownTitles.add(titleKey(q.title));
  if (deps.io) {
    try {
      const idx = await readIndex(deps.io, t);
      for (const e of Object.values(idx?.items || {})) if (e?.title) knownTitles.add(titleKey(e.title));
    } catch {}
    // Owner, 22.12 (request 221): the old folder never repeats an episode
    // that is already in the new folder (the same episode can arrive by
    // YouTube in one and by the site's MP3 in the other).
    if (t === 'H6') {
      try {
        const idx6 = await readIndex(deps.io, '6');
        for (const e of Object.values(idx6?.items || {})) if (e?.title) knownTitles.add(titleKey(e.title));
      } catch {}
    }
  }
  const ids = new Set(), candidates = [];
  // Direct file addresses first (the site's RSS feed: MP3 links), then the
  // site's whole archive (episode pages, whose MP3 is read when chosen), and
  // the YouTube listing only as the older fallback behind them.
  const withUrl = (pool || []).filter(x => x && x.url);
  const withoutUrl = [...(pool || []).filter(x => x && !x.url), ...listed.map(x => ({ ...x, ch }))];
  for (const it of withUrl) {
    if (!it?.id || ids.has(it.id)) continue;
    ids.add(it.id);
    const tk = titleKey(it.title);
    if (tk) knownTitles.add(tk);
    if (it.short || (it.durationSec && it.durationSec < 120)) continue;
    const pub = Date.parse(it.published || '');
    if (pub && israelNow(pub).day >= day) continue; // today's new videos are the feed's job, not the backlog's
    if (tk && [...(Object.values(st.queue || {}))].some(q => titleKey(q?.title) === tk)) continue;
    candidates.push(it);
  }
  for (const it of withoutUrl) {
    if (!it?.id || ids.has(it.id)) continue;
    ids.add(it.id);
    const tk = titleKey(it.title);
    if (tk && knownTitles.has(tk)) continue; // already downloaded, queued or in the direct feed pool
    if (tk) knownTitles.add(tk);
    if (it.short || (it.durationSec && it.durationSec < 120)) continue;
    const pub = Date.parse(it.published || '');
    if (pub && israelNow(pub).day >= day) continue; // today's new videos are the feed's job, not the backlog's
    candidates.push(it);
  }
  let queued = 0;
  for (const { slot, need } of slots) {
    let n = 0;
    for (const it of candidates) {
      if (n >= need) break;
      let item = it;
      // A site archive episode (request 219): read its page and take the MP3
      // address; the queue id is the audio file's name, the same id the RSS
      // path uses, so an episode already downloaded is never downloaded again.
      if (!item.url && item.page) {
        let audio = null;
        try {
          const r = await deps.fetch(item.page, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
          if (r.ok) audio = extractEpisodeAudio(await r.text());
        } catch {}
        if (!audio) continue;
        const fname = audio.split('/').pop().split('?')[0];
        const id2 = 'rl:' + fname.replace(/\.[^.]+$/, '');
        if (st.seen?.[id2] || st.queue?.[id2] || st.gaveUp?.[id2]) continue;
        item = { ...item, id: id2, url: audio };
      }
      if (queueBacklogItem(st, t, item.ch || ch, item, now, slot)) n++;
    }
    if (n) { st.backlog ||= {}; const k = day + ':' + slot; st.backlog[k] = (st.backlog[k] || 0) + n; queued += n; }
  }
  if (st.backlog) {
    const oldDay = new Date(Date.parse(day + 'T00:00:00Z') - 2 * 86400e3).toISOString().slice(0, 10);
    for (const k of Object.keys(st.backlog)) if (k.slice(0, 10) < oldDay) delete st.backlog[k];
  }
  (status.backlog ||= {})[t] = { day, slots: Object.fromEntries(Object.entries(st.backlog || {}).filter(([k]) => k.startsWith(day + ':')).map(([k, v]) => [k.slice(day.length + 1), v])) };
  return queued;
}
// Owner, 21.12 (request 202): folder 11/6 held an old LobbyTube playfile
// ("מעניין", one file from 29.11). It becomes "עושים היסטוריה": the old files
// are put aside in 11/6_old (same numbers), once, never deleted.
export const HISTORY_ASIDE_ID = 'hist6-aside-21.12';
export function setAsideHistory(io) {
  return serial(async () => {
    const idx = await readIndex(io, '6');
    if ((idx.moves || []).includes(HISTORY_ASIDE_ID) || !io.list) return 0;
    const there = await io.list('ivr2:/11/6');
    if (!there) return 0;
    let n = 0;
    for (const f of there.filter(x => /^\d{3}\.wav$/i.test(x))) { try { await io.move('ivr2:/11/6/' + f, 'ivr2:/11/6_old/' + f); n++; } catch {} }
    for (const e of Object.values(idx.items || {})) if (e.dir === '/11/6') e.dir = '/11/6_old';
    idx.moves = [...(idx.moves || []), HISTORY_ASIDE_ID];
    await io.writeJson(indexOf('6'), idx); rememberIndex('6', idx);
    note({ historyFolderSetAside: n });
    return n;
  });
}
// Owner, 22.12 (request 221): 11/6 split into 11/6/1 (new) and 11/6/2 (old).
// Once: the files already in /11/6 go to /11/6/1 under the same numbers, and
// the old site-archive episodes (the rl: backlog downloads) go to /11/6/2
// with fresh numbers there. Queued backlog items are retargeted to H6. Each
// file is moved and both lists are written before the next, so a cut in the
// middle is finished by the next run; nothing is deleted.
export const HISTORY_SPLIT_ID = 'hist-split-221';
export function splitHistory(io, st) {
  return serial(async () => {
    const idx = await readIndex(io, '6');
    if ((idx.moves || []).includes(HISTORY_SPLIT_ID)) return 0;
    const old = await readIndex(io, 'H6');
    let moved = 0, failed = 0;
    const pending = Object.entries(idx.items || {}).sort((a, b) => String(a[1].file).localeCompare(String(b[1].file)));
    for (const [v, e] of pending) {
      const isOld = String(v).startsWith('rl:') || String(v).startsWith('rlwp:');
      if (isOld) {
        if (old.items?.[v]) { delete idx.items[v]; continue; }
        const file = file3(old.next || 0);
        try { await io.move('ivr2:' + e.dir + '/' + e.file + '.wav', 'ivr2:' + topicDir('H6') + '/' + file + '.wav'); }
        catch { failed++; continue; }
        old.items = { ...(old.items || {}), [v]: { ...e, dir: topicDir('H6'), file } };
        old.next = (old.next || 0) + 1;
        delete idx.items[v];
      } else {
        if (e.dir === topicDir('6')) continue;
        try { await io.move('ivr2:' + e.dir + '/' + e.file + '.wav', 'ivr2:' + topicDir('6') + '/' + e.file + '.wav'); }
        catch { failed++; continue; }
        e.dir = topicDir('6');
      }
      moved++;
      await io.writeJson(indexOf('H6'), old); rememberIndex('H6', old);
      await io.writeJson(indexOf('6'), idx); rememberIndex('6', idx);
    }
    for (const [qv, q] of Object.entries(st?.queue || {})) {
      if (q?.topic === '6' && (q.backlog || String(qv).startsWith('rl:') || String(qv).startsWith('rlwp:'))) q.topic = 'H6';
    }
    await io.writeJson(indexOf('H6'), old); rememberIndex('H6', old);
    if (!failed) idx.moves = [...(idx.moves || []), HISTORY_SPLIT_ID];
    await io.writeJson(indexOf('6'), idx); rememberIndex('6', idx);
    if (moved) note({ historySplit: moved, failed });
    return moved;
  });
}
// Owner, 23.12 (request 222): 11/6 downloads only from his site (the Ran Levi
// RSS feed and osimhistoria.com), never from YouTube. The 221 split had put
// the site files in 11/6/2 and the YouTube downloads in 11/6/1: set the
// YouTube-sourced files aside out of the menu (never deleted) and move the
// site feed files into 11/6/1 (new). The old folder then fills from the site
// one every 3 hours.
export const HISTORY_SITE_FIX_ID = 'hist-site-fix-222';
export function fixHistorySources(io) {
  return serial(async () => {
    const idx6 = await readIndex(io, '6');
    if ((idx6.moves || []).includes(HISTORY_SITE_FIX_ID)) return 0;
    const old = await readIndex(io, 'H6');
    let aside = 0, moved = 0, failed = 0;
    const isSite = v => String(v).startsWith('rl:') || String(v).startsWith('rlwp:');
    // 1) YouTube-sourced items out of the new folder, into a set-aside folder.
    for (const [v, e] of Object.entries(idx6.items || {})) {
      if (isSite(v)) continue;
      try { await io.move('ivr2:' + e.dir + '/' + e.file + '.wav', 'ivr2:/11/6_yt-old/' + e.file + '.wav'); }
      catch { failed++; continue; }
      delete idx6.items[v];
      aside++;
    }
    // 2) site feed files that the split put in the old folder -> new folder.
    const used = new Set(Object.values(idx6.items || {}).map(e => String(e.file)));
    let n = 0;
    const nextFile = () => { while (used.has(file3(n))) n++; const f = file3(n); used.add(f); n++; return f; };
    for (const [v, e] of Object.entries(old.items || {})) {
      if (!isSite(v)) continue;
      const file = nextFile();
      try { await io.move('ivr2:' + e.dir + '/' + e.file + '.wav', 'ivr2:' + topicDir('6') + '/' + file + '.wav'); }
      catch { failed++; continue; }
      idx6.items = { ...(idx6.items || {}), [v]: { ...e, dir: topicDir('6'), file } };
      delete old.items[v];
      moved++;
    }
    idx6.next = Math.max(n, ...Object.values(idx6.items || {}).map(e => Number(e.file) + 1 || 0), 0);
    old.next = Object.values(old.items || {}).reduce((m, e) => Math.max(m, Number(e.file) + 1 || 0), 0);
    if (!failed) idx6.moves = [...(idx6.moves || []), HISTORY_SITE_FIX_ID];
    await io.writeJson(indexOf('H6'), old); rememberIndex('H6', old);
    await io.writeJson(indexOf('6'), idx6); rememberIndex('6', idx6);
    if (moved || aside) note({ historySourceFix: { moved, aside, failed } });
    return moved + aside;
  });
}
// Owner, 27.11: channels moved from one news part to the other take their
// files with them (the next free numbers there), once per move.
export const CHANNEL_MOVES = [
  { id: 'main-to-other-27.11', from: '1', to: '5', ch: ['ch24', 'reshet13', 'kandigital'] },
  // The LobbyTube Torah channels' files: from 11/2/1 to 11/2/2.
  { id: 'torah-lobby-27.11', from: '2', to: 'T2', ch: c => String(c || '').startsWith('lb_') },
  // Owner, 1.12 (18:38): Channel 12's site updates already in 11/1/1 go to 11/4.
  // Owner, 8.12: the singles/clips of the Drive folder go from 11/3/1 to 11/3/2.
  { id: 'singles-to-11-3-2', from: '3', to: 'T3', ch: ['gdrive_singles'] },
  { id: 'n12-site-to-11-4', from: '1', to: '4', ch: (c, v) => String(v).startsWith('mako:') },
];
const movesChannel = (mv, c, v = '') => typeof mv.ch === 'function' ? mv.ch(c, v) : mv.ch.includes(c);
// Owner, 1.12: 11/4 becomes Channel 12's site updates; the old technology
// files there are put aside in 11/4_old (same numbers), once, never deleted.
export function setAsideTech(io) {
  return serial(async () => {
    const tech = await readIndex(io, 'T4');
    if ((tech.moves || []).includes('aside-1.12') || !io.list) return 0;
    const there = await io.list('ivr2:/11/4');
    if (!there) return 0;
    let n = 0;
    for (const f of there.filter(x => /^\d{3}\.wav$/i.test(x))) { try { await io.move('ivr2:/11/4/' + f, 'ivr2:/11/4_old/' + f); n++; } catch {} }
    for (const e of Object.values(tech.items || {})) if (e.dir === '/11/4') e.dir = '/11/4_old';
    tech.moves = [...(tech.moves || []), 'aside-1.12'];
    await io.writeJson(indexOf('T4'), tech); rememberIndex('T4', tech);
    note({ techSetAside: n });
    return n;
  });
}
// Owner, 8.12 (request 66) and 9.12 ("exactly as on the site, always"): a music folder (11/3/1, 11/3/2) is kept in
// the site's order: older post = lower number, newest = highest (played first; 4 = the older one, 6 = the newer one).
// Checked every round, not once: a song that arrives late (a retry, a post dated earlier) is put in its place.
// Only the files whose place changes are moved, and they keep the numbers the folder already uses (no renumbering of
// the rest). Files are moved, never deleted: first into <folder>_sort under their new number (the plan is saved
// first), then back; a start after a cut finishes it. Files without a known post date are left where they are.
export const MUSIC_SORT_ID = 'by-date-8.12';
export function siteOrderPlan(items) {
  const dated = items.filter(([, e]) => Number.isFinite(Date.parse(e.published)));
  const byDate = [...dated].sort((a, b) => (Date.parse(a[1].published) - Date.parse(b[1].published)) || (Number(a[1].file) - Number(b[1].file)));
  const slots = dated.map(([, e]) => Number(e.file)).sort((a, b) => a - b);
  return byDate.map(([v, e], i) => ({ v, from: e.file, to: file3(slots[i]) })).filter(x => x.from !== x.to);
}
export function sortMusicByDate(io, t) {
  return serial(async () => {
    const idx = await readIndex(io, t);
    if (!io.list) return 0;
    const dir = topicDir(t), tmp = dir + '_sort';
    if (!idx.sorting) {
      const items = Object.entries(idx.items || {}).filter(([, e]) => e.dir === dir && /^\d{3}$/.test(String(e.file)));
      const plan = siteOrderPlan(items);
      if (!plan.length) { (status.musicOrder ||= {})[t] = { at: new Date().toISOString(), inOrder: true, files: items.length }; return 0; }
      idx.sorting = plan;
      await io.writeJson(indexOf(t), idx); rememberIndex(t, idx);
    }
    let n = 0;
    // A cut in the middle (network error) leaves some files already in <folder>_sort: the folders themselves say what
    // is done, so a retry never mistakes a moved file for a missing one.
    const low = a => new Set((a || []).map(f => String(f).toLowerCase()));
    const have = low(await io.list('ivr2:' + dir)), inTmp = low(await io.list('ivr2:' + tmp));
    for (const x of idx.sorting) {
      if (inTmp.has(x.to + '.wav')) continue;
      if (x.v && !have.has((x.from + '.wav').toLowerCase())) { x.missing = true; continue; }
      await io.move('ivr2:' + dir + '/' + x.from + '.wav', 'ivr2:' + tmp + '/' + x.to + '.wav');
      n++;
    }
    // Back from the side folder; whatever is found there goes back (also after an earlier cut).
    const back = low(await io.list('ivr2:' + tmp));
    for (const x of idx.sorting) if (back.has(x.to + '.wav')) await io.move('ivr2:' + tmp + '/' + x.to + '.wav', 'ivr2:' + dir + '/' + x.to + '.wav');
    for (const x of idx.sorting) if (x.v && idx.items[x.v] && !x.missing) idx.items[x.v].file = x.to;
    delete idx.sorting;
    if (!(idx.moves || []).includes(MUSIC_SORT_ID)) idx.moves = [...(idx.moves || []), MUSIC_SORT_ID];
    await io.writeJson(indexOf(t), idx); rememberIndex(t, idx);
    (status.musicOrder ||= {})[t] = { at: new Date().toISOString(), moved: n };
    note({ musicSorted: dir, files: n });
    return n;
  });
}
export function moveChannelFiles(io, st) {
  return serial(async () => {
    let moved = 0;
    for (const mv of CHANNEL_MOVES) {
      const from = await readIndex(io, mv.from);
      if ((from.moves || []).includes(mv.id)) continue;
      const to = await readIndex(io, mv.to);
      const toDir = topicDir(mv.to);
      for (const [v, e] of Object.entries(from.items || {})) {
        if (!movesChannel(mv, e.ch, v)) continue;
        if ((to.next || 0) >= MAX_FILES) break;
        const file = file3(to.next || 0);
        try { await io.move('ivr2:' + e.dir + '/' + e.file + '.wav', 'ivr2:' + toDir + '/' + file + '.wav'); }
        catch { continue; }
        to.next = (to.next || 0) + 1;
        to.items = { ...(to.items || {}), [v]: { ...e, dir: toDir, file } };
        delete from.items[v];
        moved++;
      }
      from.moves = [...(from.moves || []), mv.id];
      await io.writeJson(indexOf(mv.to), to); rememberIndex(mv.to, to);
      await io.writeJson(indexOf(mv.from), from); rememberIndex(mv.from, from);
      for (const [qv, q] of Object.entries(st?.queue || {})) if ((q.topic || '1') === mv.from && movesChannel(mv, q.ch, qv)) { q.topic = mv.to; q.ch = mv.to === '4' ? 'n12site' : q.ch; }
    }
    if (moved) note({ channelFilesMoved: moved });
    return moved;
  });
}
// 27.11: a channel taken out of a topic's list (it came out as the wrong
// channel) has its files and queued videos removed, once per start.
let droppedChecked = false;
export async function removeDroppedChannels(io, st) {
  let removed = 0;
  for (const t of Object.keys(TOPICS)) {
    if (TOPICS[t].news) continue;
    // Only a channel that is in no topic at all (a channel moved to another
    // topic keeps its files there).
    const keys = new Set(Object.values(TOPICS).flatMap(x => x.channels.map(c => c.key)));
    for (const [v, q] of Object.entries(st.queue || {})) if (topicOf(q) === t && q.ch && !keys.has(q.ch)) { delete st.queue[v]; st.seen[v] = 'dropped-channel'; }
    const idx = await readIndex(io, t);
    for (const e of Object.values(idx.items || {})) {
      if (!e.ch || keys.has(e.ch)) continue;
      await deleteNews(e.dir, e.file, io).then(() => removed++).catch(() => {});
    }
  }
  if (removed) note({ droppedChannelFiles: removed });
  return removed;
}
// The owner's own channels every round; the LobbyTube channels a slice at a
// time (the next slice each round), so their feeds are spread out.
function channelsThisRound(t, topic, st) {
  const fixed = topic.channels.filter(c => !c.lobby), lobby = topic.channels.filter(c => c.lobby);
  if (!lobby.length) return fixed;
  st.lobbyCursor ||= {};
  const from = (st.lobbyCursor[t] || 0) % lobby.length;
  const part = lobby.slice(from, from + LOBBY_SLICE);
  st.lobbyCursor[t] = from + part.length >= lobby.length ? 0 : from + part.length;
  return [...fixed, ...part];
}
// 23.12 (live log: the same news item was downloaded and published twice,
// minutes apart - Z8a8Rbe-k7E, -5VysuTQgok, wVnET_ZjWyA, dZlmqCg_fBs... - each
// time one more request to YouTube): a channel round reads the state, then
// spends minutes on the network, then wrote its whole copy back - undoing
// what the download lanes had written meanwhile (a published item taken off
// the waiting list came back; tries and "not a bot" counts were reset).
// The round now writes back only what IT changed, on top of the state as it
// is on disk at that moment (a three-way merge, key by key).
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function mergeState(before, mine, disk) {
  const out = {};
  for (const k of new Set([...Object.keys(before || {}), ...Object.keys(mine || {}), ...Object.keys(disk || {})])) {
    const b = before?.[k], m = mine?.[k], d = disk?.[k];
    const obj = x => x && typeof x === 'object' && !Array.isArray(x);
    if (obj(m) && obj(d) && (obj(b) || b === undefined)) {
      const o = {};
      for (const kk of new Set([...Object.keys(b || {}), ...Object.keys(m), ...Object.keys(d)])) {
        const bb = b?.[kk], mm = m[kk], dd = d[kk];
        const pick = same(mm, bb) ? dd : same(dd, bb) ? mm : dd; // both changed: the lanes' (disk) version wins - it is what really happened
        if (pick !== undefined) o[kk] = pick;
      }
      out[k] = o;
    } else {
      const pick = same(m, b) ? d : m;
      if (pick !== undefined) out[k] = pick;
    }
  }
  // A published item never comes back to the waiting list.
  for (const id of Object.keys(out.queue || {})) if (out.seen?.[id] === 'done') delete out.queue[id];
  return out;
}
export async function pollOnce(deps, now = Date.now()) {
  const st = loadState();
  const before = JSON.parse(JSON.stringify(st));
  searchBudget.left = deps.searchesPerRound ?? 6;
  if (deps.io && !droppedChecked) { droppedChecked = true; st.seen ||= {}; await moveNewsToMainPart(deps.io).catch(() => 0); await moveNewsToMainPart(deps.io, '2', NEWS_ROOT + '/2').catch(() => 0); await moveNewsToMainPart(deps.io, '3', NEWS_ROOT + '/3').catch(() => 0); await setAsideTech(deps.io).catch(() => 0); await setAsideHistory(deps.io).catch(() => 0); await splitHistory(deps.io, st).catch(() => 0); await fixHistorySources(deps.io).catch(() => 0); await moveChannelFiles(deps.io, st).catch(() => 0); await removeDroppedChannels(deps.io, st).catch(() => 0); await moveTopicFolder(deps.io, '5', NEWS_ROOT + '/1/2', 'to-11-5-29.11').catch(() => 0); }
  // The music sort is tried again at every round until both folders are done (a network error must not leave it half-way for good).
  // 9.12: every round (cheap when in order: the list is compared, nothing is moved).
  if (deps.io) for (const mt of ['3', 'T3']) if (!topicOff(mt)) await sortMusicByDate(deps.io, mt).catch(e => note({ musicSortError: String(e?.message || e).slice(0, 120) }));
  st.seen ||= {}; st.queue ||= {}; st.ids ||= {}; st.topicStarted ||= {}; st.topicPolled ||= {};
  { const n = reviveGivenUp(st, now); if (n) note({ revived: n }); }
  if (!process.env.NODE_TEST_CONTEXT || deps.freshStart) { freshStart(st, now); freshStartExceptMusic(st, now); }
  if (!st.started) st.started = new Date(now).toISOString();
  // The news ran alone before topics existed: its first round was then.
  if (!st.topicStarted['1'] && Object.keys(st.seen).length) st.topicStarted['1'] = st.started;
  const topics = deps.topics || Object.keys(TOPICS);
  for (const t of topics) {
    const topic = TOPICS[t];
    // Owner, 29.11: the other news is frozen (kept as it is) until he asks to switch it on.
    if (topicOff(t) || (topic.frozen && !deps.unfreeze)) continue;
    if (!deps.force && (st.topicPolled[t] || 0) > now - (topic.everyMin || 2) * 60000 + 20000) continue;
    st.topicPolled[t] = now;
    const firstRun = !st.topicStarted[t];
    const backlogPool = [];
    // Owner, 22.12 (request 221): the backlog is filled into another topic
    // (11/6's old episodes go to 11/6/2) - the feed is still read once here.
    const backlogKey = topic.backlogTarget || (topic.backlog && topic.channels?.length ? t : null);
    for (const ch of channelsThisRound(t, topic, st)) {
      const row = status.channels[ch.key] ||= { title: ch.title, topic: t };
      // A channel new to its topic, or one whose search changed (it came out
      // as the wrong channel before), gets its own first round.
      const chMark = t + ':' + ch.key + ':' + (topic.firstKey || '') + ':' + (ch.names ? 'n' : '');
      st.chStarted ||= {};
      const chFirst = ch.lobby ? !st.chStarted[chMark] : firstRun || ((st.topicStarted[t] && !st.chStarted[chMark] && (topic.firstKey || ch.names)) ? 'again' : false);
      try {
        // 29.11: the music updates of 11/3 (Drive folder, hamenagen.net).
        if (ch.type === 'gdrive' || ch.type === 'hamenagen' || ch.type === 'ranlevi') {
          const got = ch.type === 'gdrive' ? await readDrive(ch, st, deps, now) : ch.type === 'hamenagen' ? await readHamenagen(ch, st, deps, now) : await readRanLevi(ch, st, deps, now);
          got.items.forEach((it, rank) => consider(st, t, topic, ch, it, now, chFirst, rank));
          // Requests 219/221: the site's older episodes (direct MP3 addresses) are
          // the backlog pool too - 1 every 3 hours into 11/6/2, always different
          // ones; new site uploads still arrive through consider() above.
          if (backlogKey) {
            for (const it of got.items) backlogPool.push({ id: it.id, title: it.title, published: it.published, url: it.url, channel: it.channel, ch });
            for (const it of (got.archive || [])) backlogPool.push({ id: it.id, title: it.title, published: it.published, page: it.page, channel: it.channel, ch });
          }
          row.lastOk = new Date(now).toISOString(); row.error = null; row.latest = got.items[0]?.title || null;
          st.chStarted[chMark] = row.lastOk;
          continue;
        }
        if (ch.type === 'mako') {
          const got = await readMako(ch, st, deps, now);
          got.items.forEach((it, rank) => consider(st, t, topic, ch, it, now, chFirst, rank));
          row.lastOk = new Date(now).toISOString(); row.error = null; row.latest = got.items[0]?.title || row.latest || null;
          st.chStarted[chMark] = row.lastOk;
          continue;
        }
        if (ch.type === 'chatfree') {
          const sm = await deps.fetch(ch.base + '/sitemap.xml', { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
          if (!sm.ok) throw new Error('site list HTTP ' + sm.status);
          const posts = parseSitemapPosts(await sm.text()).slice(0, firstRun ? 12 : 25);
          let rank = 0;
          for (const p of posts) {
            const id = ch.key + p;
            if (st.seen[id] || st.queue[id]) { rank++; continue; }
            const r = await deps.fetch(ch.base + '/post/' + p, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
            if (!r.ok) continue;
            const post = parsePostPage(await r.text());
            if (!post.video) { st.seen[id] = 'no-video'; continue; }
            consider(st, t, topic, ch, { id, title: post.title || ch.title, published: post.published, url: post.video, channel: ch.title, page: ch.base + '/post/' + p }, now, chFirst, rank++);
          }
          row.lastOk = new Date(now).toISOString(); row.error = null; row.latest = posts.length ? 'post ' + posts[0] : null;
          continue;
        }
        // Owner, 29.11: a channel with an official site is read from the site first
        // (its own video file); YouTube only when the site cannot be read.
        // Owner, 6.12: a channel's own site is also the way round when YouTube is
        // closed to extension 11 (WARP blocked or down): fallbackSite is read only then;
        // when YouTube opens again the channel goes back to YouTube by itself.
        const site = ch.site || (ch.fallbackSite && deps.youtubeClosed?.() ? ch.fallbackSite : null);
        if (site) {
          try {
            const got = await readSite({ ...ch, site }, st, deps, now);
            got.items.forEach((it, rank) => consider(st, t, topic, ch, it, now, chFirst, rank));
            { const keys = (st.siteTitles ||= {})[ch.key] ||= []; for (const it of got.items) { const k = titleKey(it.title); if (k && !keys.includes(k)) keys.unshift(k); } keys.splice(200); }
            row.site = { ok: true, at: new Date(now).toISOString(), posts: got.posts, videos: got.items.length };
            row.lastOk = row.site.at; row.error = null;
            if (got.items.length) row.latest = got.items[0].title;
            st.chStarted ||= {}; st.chStarted[chMark] = row.site.at;
            // Owner, 1.12: Kikar HaShabbat and i24 now come from their official YouTube channels (no site).
            if (ch.site && !ch.alsoYoutube) continue;
          } catch (e) { row.site = { ok: false, at: new Date(now).toISOString(), error: String(e?.message || e).slice(0, 100) }; }
        }
        const ids = await channelIds(ch, st, row, deps, now);
        row.ids = ids;
        if (!ids.length) { row.error = 'channel not found'; continue; }
        for (const id of ids) {
          const r = await deps.fetch(feedUrl(id), { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
          if (!r.ok) throw new Error('feed HTTP ' + r.status);
          const feed = parseFeed(await r.text());
          (row.feedTitles ||= {})[id] = feed.channelTitle;
          row.lastOk = new Date(now).toISOString(); row.error = null; row.latest = feed.items[0]?.title || null;
          const items = [...feed.items].sort((x, y) => (Date.parse(y.published) || 0) - (Date.parse(x.published) || 0));
          const siteKeys = ch.site || ch.fallbackSite ? (st.siteTitles?.[ch.key] || []) : [];
          items.forEach((it, rank) => { if (siteKeys.length && siteKeys.includes(titleKey(it.title)) && !st.seen[it.videoId] && !st.queue[it.videoId]) { st.seen[it.videoId] = 'on-site'; return; } consider(st, t, topic, ch, { id: it.videoId, title: it.title, published: it.published, short: it.short, channel: feed.channelTitle }, now, chFirst, rank); if (backlogKey) backlogPool.push({ id: it.videoId, title: it.title, published: it.published, short: it.short, channel: feed.channelTitle, ch }); });
        }
        if (ids.length) st.chStarted[chMark] = new Date(now).toISOString();
      } catch (e) { row.error = String(e?.message || e).slice(0, 120); }
    }
    if (backlogKey) { try { await fillBacklog(st, backlogKey, TOPICS[backlogKey], backlogPool, deps, now); } catch (e) { note({ backlogError: String(e?.message || e).slice(0, 120) }); } }
    if (firstRun) st.topicStarted[t] = new Date(now).toISOString();
  }
  // Keep the seen list bounded.
  const seen = Object.entries(st.seen);
  if (seen.length > 8000) st.seen = Object.fromEntries(seen.slice(-6000));
  const merged = mergeState(before, st, loadState());
  saveState(merged);
  for (const k of Object.keys(st)) delete st[k];
  Object.assign(st, merged);
  status.lastPoll = new Date(now).toISOString();
  status.queue = Object.entries(st.queue).map(([v, q]) => ({ id: v, topic: topicOf(q), ch: q.ch, title: q.title?.slice(0, 80), tries: q.tries, wait: q.wait || null }));
  return Object.keys(st.queue).length;
}

// ---- The index of what is in Yemot (one per topic) ----
const indexOf = t => (TOPICS[t] || TOPICS['1']).index;
// Owner, 28.11 ("8 says there are no details"): reading a list from Yemot can
// fail for a moment when the system is busy. That used to count as "no list"
// - an empty list - so the key 8 lookup found nothing (and a write after such
// a read could have lost the list). Now: a missing list is new and empty; a
// failed read is tried again, and if it still fails it is an error, never an
// empty list. The last good copy of each list is kept for key 8.
const lastGood = new Map();
export async function readIndex(io, t = '1') {
  let last = null;
  for (const w of io.indexRetryWaits || [0, 700, 2000, 5000]) {
    if (w) await new Promise(r => setTimeout(r, w));
    try {
      const j = await io.readJson(indexOf(t));
      const idx = j || { version: 1, next: 0, items: {}, archives: 0 };
      if (j) lastGood.set(t, { at: Date.now(), idx });
      return j ? structuredClone(idx) : idx;
    } catch (e) { last = e; }
  }
  throw Object.assign(new Error('list of ' + t + ' not readable: ' + String(last?.message || last).slice(0, 80)), { code: 'index_unreadable' });
}
// For key 8 and the menus only (never for a write): the list, or its last good copy.
export async function readIndexForLookup(io, t = '1') {
  try { return await readIndex(io, t); }
  catch (e) { const g = lastGood.get(t); if (g) return structuredClone(g.idx); throw e; }
}
const rememberIndex = (t, idx) => lastGood.set(t, { at: Date.now(), idx: structuredClone(idx) });
let chain = Promise.resolve();
const serial = fn => { const j = chain.then(fn); chain = j.catch(() => {}); return j; };

// Lookup for keys 8/9/2: which video a file in /11 is.
export async function lookupNews(dir, file, io) {
  dir = String(dir || '').replace(/\/$/, '');
  const where = topicOfDir(dir);
  if (!where) return null;
  const idx = await readIndexForLookup(io, where.t);
  for (const [id, e] of Object.entries(idx.items || {})) if (e.dir === dir && e.file === String(file)) {
    const base = { title: e.title || '', dub: false, channel: e.ytChannel || e.chTitle || '', published: e.published || null, minutes: e.minutes || null };
    if (e.src === 'url') return { ...base, videoId: null, url: e.url || null, page: e.page || null, site: true };
    // A headline read aloud (Channel 12's site updates): no video behind it.
    if (e.src === 'tts' || !/^[A-Za-z0-9_-]{11}$/.test(id)) return { ...base, videoId: null, text: true };
    return { ...base, videoId: id };
  }
  return null;
}

// Key 2 (confirmed): the file is deleted from Yemot and from the index. The
// answer is where to play next: the next older file, else the next newer one.
export function deleteNews(dir, file, io) {
  return serial(async () => {
    dir = String(dir || '').replace(/\/$/, '');
    const where = topicOfDir(dir);
    if (!where || !/^\d{3}$/.test(String(file))) throw new Error('not a news file');
    await io.del('ivr2:' + dir + '/' + file + '.wav');
    const idx = await readIndex(io, where.t);
    let videoId = null;
    for (const [v, e] of Object.entries(idx.items || {})) if (e.dir === dir && e.file === String(file)) videoId = v;
    if (videoId) { delete idx.items[videoId]; await io.writeJson(indexOf(where.t), idx); rememberIndex(where.t, idx); }
    const nums = Object.values(idx.items || {}).filter(e => e.dir === dir).map(e => Number(e.file)).sort((a, b) => a - b);
    const n = Number(file);
    const older = nums.filter(x => x < n).pop();
    const newer = nums.find(x => x > n);
    note({ deleted: dir + '/' + file, videoId });
    return { next: older !== undefined ? file3(older) : newer !== undefined ? file3(newer) : null, videoId };
  });
}

// A topic folder full: files 000-499 go to its next archive folder (same
// numbers, inside the topic), and 500-999 move down to 000-499.
export async function rotate(io, idx, t = '1') {
  // News (owner, 27.11): the oldest half is deleted, nothing is archived.
  if (TOPICS[t]?.news) {
    const dir = topicDir(t), half = MAX_FILES / 2;
    status.rotation = { at: new Date().toISOString(), to: 'deleted', state: 'running' };
    for (let n = 0; n < half; n++) await io.del('ivr2:' + dir + '/' + file3(n) + '.wav').catch(() => {});
    for (let n = half; n < MAX_FILES; n++) await io.move('ivr2:' + dir + '/' + file3(n) + '.wav', 'ivr2:' + dir + '/' + file3(n - half) + '.wav').catch(() => {});
    for (const [v, e] of Object.entries(idx.items || {})) {
      if (e.dir !== dir) continue;
      const n = Number(e.file);
      if (n < half) delete idx.items[v]; else e.file = file3(n - half);
    }
    idx.next = Math.max(0, (idx.next || MAX_FILES) - half);
    await io.writeJson(indexOf(t), idx); rememberIndex(t, idx);
    status.rotation.state = 'done';
    note({ rotated: dir, dropped: half });
    return idx;
  }
  const a = (idx.archives || 0) + FIRST_ARCHIVE;
  if (a > LAST_ARCHIVE) throw Object.assign(new Error('all archive folders are full'), { code: 'news_full' });
  const dir = topicDir(t), target = archiveDir(t, a);
  status.rotation = { at: new Date().toISOString(), to: target, state: 'running' };
  await io.saveSettings(target, playIni(io.publicUrl, target, 'ארכיון ' + TOPICS[t].title + ' ' + a));
  const half = MAX_FILES / 2;
  for (let n = 0; n < half; n++) await io.move('ivr2:' + dir + '/' + file3(n) + '.wav', 'ivr2:' + target + '/' + file3(n) + '.wav').catch(() => {});
  for (let n = half; n < MAX_FILES; n++) await io.move('ivr2:' + dir + '/' + file3(n) + '.wav', 'ivr2:' + dir + '/' + file3(n - half) + '.wav').catch(() => {});
  for (const e of Object.values(idx.items || {})) {
    if (e.dir !== dir) continue;
    const n = Number(e.file);
    if (n < half) e.dir = target; else e.file = file3(n - half);
  }
  idx.archives = a - FIRST_ARCHIVE + 1;
  idx.next = Math.max(0, (idx.next || MAX_FILES) - half);
  await io.writeJson(indexOf(t), idx); rememberIndex(t, idx);
  status.rotation.state = 'done';
  note({ rotated: target });
  return idx;
}

// Uploads one prepared phone file under the next number of its topic folder.
// Owner, 28.11 ("8 says no details", seen on 11/1/1/266): the folder held
// files the folder's list did not know - left from before the folders were
// split and the list renumbered. Yemot plays the highest number first, so an
// old unknown file (266) played before the newest news (162), and key 8 had
// nothing to say on it. The list is now checked against the folder itself,
// and the numbering always continues above the highest file in the folder,
// so the newest is really played first. Nothing in the folder is deleted.
export function reconcileTopic(t, io) {
  return serial(async () => {
    const dir = topicDir(t);
    if (!io.list) return null;
    const names = await io.list('ivr2:' + dir);
    if (!names) return null;
    const nums = names.map(n => /^(\d{3})\.wav$/i.exec(n)?.[1]).filter(Boolean).map(Number);
    const idx = await readIndex(io, t);
    const known = new Set(Object.values(idx.items || {}).filter(e => e.dir === dir).map(e => Number(e.file)));
    const unknown = nums.filter(n => !known.has(n));
    const top = nums.length ? Math.max(...nums) + 1 : 0;
    let moved = false;
    if (top > (idx.next || 0) && top < MAX_FILES) { idx.next = top; await io.writeJson(indexOf(t), idx); rememberIndex(t, idx); moved = true; }
    const r = { t, dir, files: nums.length, unknown: unknown.length, unknownFiles: unknown.slice(-20).map(file3), next: idx.next || 0, moved };
    (status.reconcile ||= {})[t] = { ...r, at: new Date().toISOString() };
    if (moved) note({ reconciled: dir, unknown: unknown.length, next: idx.next || 0 });
    return r;
  });
}

export function publishNews(videoId, wav, meta, io) {
  const t = TOPICS[meta?.topic] ? String(meta.topic) : '1';
  const dir = topicDir(t);
  return serial(async () => {
    let idx = await readIndex(io, t);
    if (idx.items?.[videoId]) return idx.items[videoId];
    if ((idx.next || 0) >= MAX_FILES) idx = await rotate(io, idx, t);
    const n = idx.next || 0;
    const file = file3(n);
    // The number is reserved first: a failure leaves a gap, never two on one.
    idx.next = n + 1;
    await io.writeJson(indexOf(t), idx); rememberIndex(t, idx);
    await io.saveSettings(dir, playIni(io.publicUrl, dir, TOPICS[t].title));
    let last = null;
    for (const w of io.retryWaits || [0, 15000, 45000, 120000]) {
      if (w) await new Promise(r => setTimeout(r, w));
      try { await io.upload(wav, 'ivr2:' + dir + '/' + file + '.wav'); last = null; break; }
      catch (e) { last = e; }
    }
    if (last) throw last;
    const fresh = await readIndex(io, t);
    fresh.next = Math.max(fresh.next || 0, n + 1);
    fresh.items = { ...(fresh.items || {}), [videoId]: { dir, file, title: String(meta.title || '').slice(0, 160), ch: meta.ch, chTitle: meta.chTitle, ytChannel: meta.ytChannel || null, published: meta.published, at: new Date().toISOString(), minutes: meta.minutes, ...(meta.url ? { src: 'url', url: meta.url } : {}), ...(meta.page ? { page: meta.page } : {}), ...(meta.text ? { src: 'tts' } : {}) } };
    await io.writeJson(indexOf(t), fresh); rememberIndex(t, fresh);
    return fresh.items[videoId];
  });
}

// ---- Live check (yt-dlp, no download) ----
export function parseProbe(out) {
  const line = String(out || '').trim().split('\n').filter(Boolean).pop() || '';
  const [live, dur] = line.split('|');
  return { live: live || 'unknown', durationSec: Number(dur) > 0 ? Number(dur) : null };
}
// Owner, 28.11 (downloads checked): every video used to be checked with
// yt-dlp before its download - two visits to YouTube per video - and YouTube
// answered more and more often "sign in to confirm you're not a bot", so
// files waited for hours. The check now asks the YouTube Data API (the keys
// already in the system; no visit to the YouTube site): live or not, and the
// length. yt-dlp is only the fallback when no key answers.
const isoDur = d => { const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(d || '')); return m ? ((+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0)) || null : null; };
export function liveFromApi(item) {
  if (!item) return { live: 'error', error: 'video not found (removed or private)', gone: true };
  const lbc = item.snippet?.liveBroadcastContent;
  const lsd = item.liveStreamingDetails;
  if (lbc === 'live') return { live: 'is_live', durationSec: null };
  if (lbc === 'upcoming') return { live: 'is_upcoming', durationSec: null };
  const dur = isoDur(item.contentDetails?.duration);
  // Just ended: YouTube is still preparing the recording (no length yet).
  if (lsd?.actualEndTime && !dur) return { live: 'post_live', durationSec: null };
  return { live: lsd ? 'was_live' : 'not_live', durationSec: dur };
}
const apiRest = new Map();
export async function probeViaApi(videoId, keys, fetchImpl = fetch) {
  for (const k of keys) {
    if ((apiRest.get(k) || 0) > Date.now()) continue;
    try {
      const u = 'https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,liveStreamingDetails&id=' + encodeURIComponent(videoId) + '&key=' + encodeURIComponent(k);
      const r = await fetchImpl(u, { signal: AbortSignal.timeout(8000) });
      if (r.status === 403 || r.status === 429) { apiRest.set(k, Date.now() + 3600e3); continue; }
      if (!r.ok) continue;
      const j = await r.json();
      return liveFromApi((j.items || [])[0]);
    } catch {}
  }
  return null;
}
// 6.12 (owner): the check goes the same free way as the download (WARP), never
// from the server's own address; with no free way open it does not knock at all.
export function probeVideo(videoId, bin, timeoutMs = 60000, wayArgs = []) {
  if (wayArgs === null) return Promise.resolve({ live: 'error', error: 'Sign in to confirm you’re not a bot (no free way open now: WARP resting; waiting)' });
  return new Promise(resolve => {
    const p = spawn(bin, [...wayArgs, '--skip-download', '--no-warnings', '--no-playlist', '--print', '%(live_status)s|%(duration)s', 'https://www.youtube.com/watch?v=' + videoId], { stdio: ['ignore', 'pipe', 'pipe'] });
    let o = '', e = '';
    const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stdout.on('data', d => { o += d; }); p.stderr.on('data', d => { e = (e + d).slice(-400); });
    p.on('error', () => { clearTimeout(t); resolve({ live: 'error', error: 'yt-dlp not runnable' }); });
    // A broadcast that has not started yet is an error for yt-dlp ("This live
    // event will begin in a few moments", "Premieres in 10 minutes"): it waits.
    p.on('close', c => { clearTimeout(t); const err = e.trim().split('\n').pop()?.slice(0, 160) || 'exit ' + c;
      resolve(c === 0 ? parseProbe(o) : /live event will begin|premieres? in|will begin in|is_upcoming|scheduled to start/i.test(e) ? { live: 'is_upcoming', error: err } : { live: 'error', error: err }); });
  });
}

// ---- The worker: the news has two lanes of its own (a 4-hour Knesset
// session never holds up a one-minute news item); the other topics share one
// more lane, and wait while the server is busy, so news and calls come first.
const LONG_SEC = 20 * 60;
export const MAX_NEWS_SEC = Number(process.env.NEWS11_MAX_NEWS_SEC || 2 * 3600);
// Owner, 4.12: nothing from Arutz 7's YouTube longer than 30 minutes (server load).
export const CHANNEL_MAX_SEC = { arutz7: 30 * 60 };
export const maxSecFor = ch => CHANNEL_MAX_SEC[ch] || null;
const busy = { short: false, long: false, long2: false, other: false, other2: false };
// (lanes of the owner's chosen channels are added to it as they start)
// Owner, 1.12 (Kikar HaShabbat waited 4 hours behind one stuck broadcast): a
// download has a time limit by its length; past it, the lane is freed and
// the video tries again later (twice, then it is let go).
export function jobLimitMs(lane, durationSec) {
  if (lane === 'long' || lane === 'long2') return Math.min(3 * 3600e3, 30 * 60e3 + (durationSec || 4 * 3600) * 250);
  return 25 * 60e3;
}
// Owner, 28.11: when YouTube says "confirm you're not a bot", the server
// slows down for a while (news only; the other folders wait), longer each
// time it repeats, so the address is not blocked for everything.
export const BOT = /confirm you.?re not a bot|sign in to confirm/i;
const bot = { until: 0, step: 0 };
export function botPause(now = Date.now()) { bot.step = now - bot.until < 3600e3 ? Math.min(bot.step + 1, 4) : 1; bot.until = now + [0, 10, 20, 40, 60][bot.step] * 60000; status.botPauseUntil = new Date(bot.until).toISOString(); }
// Owner, 28.11 (every folder updated): the shared lane goes round the
// folders in turn - before, the folders came by a fixed order, so music,
// technology and the other news (hundreds waiting) took every turn and the
// LobbyTube folders (11/5 on) never got a single file. A folder's waiting
// list is also kept short: only its newest videos wait.
const QUEUE_CAP = t => TOPICS[t]?.news ? 120 : TOPICS[t]?.ownLane ? 200 : 25;
export function trimQueue(st) {
  const by = {};
  for (const [v, q] of Object.entries(st.queue || {})) (by[topicOf(q)] ||= []).push([v, q]);
  let dropped = 0;
  for (const [t, list] of Object.entries(by)) {
    if (list.length <= QUEUE_CAP(t)) continue;
    list.sort((a, b) => (Date.parse(b[1].published) || 0) - (Date.parse(a[1].published) || 0));
    for (const [v] of list.slice(QUEUE_CAP(t))) { if (status.working[v]) continue; delete st.queue[v]; st.seen[v] = 'backlog'; dropped++; }
  }
  return dropped;
}
// Owner, 1.12 (extension 11 fell under load): downloads run one after the
// other, never two or three together. NEWS11_MAX_PARALLEL raises it (default 1).
export const maxParallel = () => Math.max(1, Number(process.env.NEWS11_MAX_PARALLEL) || 1);
// 2.12: the short news lane is not counted: a one-hour lesson holding the single
// slot kept every fresh news item waiting for an hour (Kikar HaShabbat, Kan, 13 went stale).
const running = () => Object.keys(busy).filter(k => busy[k] && k !== 'short').length;
export function serverBusy(load = os.loadavg()[0], freeMB = os.freemem() / 1048576) { return load > Number(process.env.NEWS11_MAX_LOAD || 3) || freeMB < Number(process.env.NEWS11_MIN_FREE_MB || 450); }
export async function workOnce(deps, now = Date.now()) {
  const st = loadState(); st.queue ||= {}; st.seen ||= {};
  if (trimQueue(st)) saveState(st);
  const due = Object.entries(st.queue).filter(([, q]) => (q.nextAt || 0) <= now && !TOPICS[topicOf(q)].frozen && !topicOff(topicOf(q)))
    // 27.11 (owner: the news always up to date): the newest video first.
    // Before, the oldest went first, so a week-old backlog of a newly added
    // channel held back the fresh news for hours.
    .sort((a, b) => (TOPICS[topicOf(a[1])].priority - TOPICS[topicOf(b[1])].priority) || (((a[1].durationSec || 0) > LONG_SEC) - ((b[1].durationSec || 0) > LONG_SEC)) || ((Date.parse(b[1].published) || 0) - (Date.parse(a[1].published) || 0)));
  const started = [];
  const tooBusy = (deps.busy || serverBusy)();
  const botWait = bot.until > now;
  const day = new Date(now).toISOString().slice(0, 10);
  // The shared lane: one video from the folder whose turn came longest ago.
  st.turn ||= {};
  const firstOf = {};
  for (const [v, q] of due) { const t = topicOf(q); if (!TOPICS[t].news && !TOPICS[t].ownLane || q.dub) { if (!status.working[v] && !(q.lobby && ((st.perDay || {})[day + ':' + t] || 0) >= (TOPICS[t].perDay || LOBBY_PER_DAY))) {
    // Owner, 8.12 (request 66): songs are played highest number first, so a song folder is filled oldest-first
    // (the newest post gets the highest number, as on the site); the other folders keep newest-first.
    if (!firstOf[t]) firstOf[t] = v;
    else if (TOPICS[t].kind === 'song' && (Date.parse(q.published) || Infinity) < (Date.parse(st.queue[firstOf[t]]?.published) || Infinity)) firstOf[t] = v;
  } } }
  const turnOrder = Object.keys(firstOf).sort((a, b) => (st.turn[a] || 0) - (st.turn[b] || 0) || (TOPICS[a].priority - TOPICS[b].priority));
  for (const [videoId, q] of due) {
    if (status.working[videoId]) continue;
    // 6.12: the same story already came from the channel's own site (while YouTube was closed): not taken twice.
    if (q.src === 'yt' && (st.siteTitles?.[q.ch] || []).includes(titleKey(q.title))) { update(videoId, s2 => { delete s2.queue[videoId]; s2.seen[videoId] = 'on-site'; }); continue; }
    const t = topicOf(q);
    // LobbyTube: a video still waiting after its age limit is let go, and a
    // topic takes at most its daily number of files.
    if (q.lobby && now - (Date.parse(q.published) || now) > (q.maxAgeDays || 3) * 2 * 86400e3) { update(videoId, s2 => { delete s2.queue[videoId]; s2.seen[videoId] = 'old'; }); continue; }
    if (q.lobby && ((st.perDay || {})[day + ':' + t] || 0) >= (TOPICS[t].perDay || LOBBY_PER_DAY)) continue;
    // The owner's chosen Torah channels (11/2/1) have a lane of their own, so
    // they never wait behind the LobbyTube topics or a dubbing.
    let lane = TOPICS[t].ownLane ? 'own' + t : !TOPICS[t].news || q.dub ? 'other' : q.durationSec && q.durationSec > LONG_SEC ? 'long' : 'short';
    if (lane === 'other') continue; // the shared lanes are filled below, folder by folder
    // 1.12: two long lanes, so one long broadcast never holds up the others.
    if (lane === 'long' && busy.long && !busy.long2 && !tooBusy) lane = 'long2';
    if (busy[lane]) continue;
    if (lane !== 'short' && running() >= maxParallel()) continue;
    if (botWait && q.src !== 'url' && q.src !== 'tts') continue; // 29.11 (a video from the channel's own site does not knock on YouTube, so it never waits): while YouTube asks 'not a bot', nothing knocks again (every try makes the block longer)
    busy[lane] = true; status.working[videoId] = { lane, topic: t, since: new Date().toISOString(), title: q.title?.slice(0, 80) };
    started.push(runOne(videoId, q, lane, deps).finally(() => { busy[lane] = false; delete status.working[videoId]; }));
  }
  // The shared lanes (two when the server is not busy): the next folder in turn.
  if (!tooBusy && !botWait) for (const t of turnOrder) {
    const lane = !busy.other ? 'other' : !busy.other2 ? 'other2' : null;
    if (!lane || running() >= maxParallel()) break;
    const videoId = firstOf[t], q = st.queue[videoId];
    if (!q || status.working[videoId]) continue;
    st.turn[t] = now; update(videoId, s2 => { s2.turn ||= {}; s2.turn[t] = now; });
    busy[lane] = true; status.working[videoId] = { lane, topic: t, since: new Date().toISOString(), title: q.title?.slice(0, 80) };
    started.push(runOne(videoId, q, lane, deps).finally(() => { busy[lane] = false; delete status.working[videoId]; }));
  }
  // Not awaited by the timer: a long job never stops new short ones starting.
  return { count: started.length, done: Promise.all(started) };
}

// Owner request 59: a file that was given up (failed 8 times, too slow, check failed 12 times) is
// remembered with its details, and put back in the queue later (after a power/network cut every
// attempt fails, so giving up then must not be final). Up to 3 revivals, items under 3 days old.
const NETWORK_ERR = /ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|EPIPE|fetch failed|network|socket hang up|Temporary failure in name resolution|Could not resolve host|Connection timed out|Network is unreachable/i;
export const isNetworkError = m => NETWORK_ERR.test(String(m || ''));
export function giveUpRevivable(st, videoId, reason) {
  const q = st.queue?.[videoId];
  st.gaveUp ||= {};
  if (q) st.gaveUp[videoId] = { q: { ...q, tries: 0, timeouts: 0, gone: 0, wait: null, nextAt: 0 }, reason, at: Date.now(), revived: st.gaveUp[videoId]?.revived || 0 };
  delete st.queue[videoId]; st.seen[videoId] = reason;
}
export function reviveGivenUp(st, now = Date.now(), { afterMs = 3 * 3600e3, maxAgeMs = 3 * 86400e3, maxRevivals = 3 } = {}) {
  let n = 0;
  for (const [id, g] of Object.entries(st.gaveUp || {})) {
    const pub = Date.parse(g.q?.published) || Date.parse(g.q?.added) || g.at;
    if (now - g.at > 5 * 86400e3 || now - pub > maxAgeMs + 86400e3 || g.revived >= maxRevivals) { delete st.gaveUp[id]; continue; }
    if (now - g.at < afterMs || st.queue?.[id] || st.seen?.[id] === 'done') continue;
    st.queue ||= {}; st.queue[id] = { ...g.q, tries: 0, nextAt: 0 }; delete st.seen[id];
    g.revived++; g.at = now; n++;
  }
  return n;
}
function update(videoId, fn) { const st = loadState(); st.queue ||= {}; st.seen ||= {}; fn(st); saveState(st); }
const retryLater = (videoId, mins, why, extra = {}) => update(videoId, st => { const q = st.queue[videoId]; if (!q) return; const keep = extra.keepTries; delete extra.keepTries; Object.assign(q, extra); if (!keep) q.tries = (q.tries || 0) + 1; q.wait = why; q.nextAt = Date.now() + mins * 60000; });

async function runOne(videoId, q, lane, deps) {
  const log = deps.log || console;
  const t = topicOf(q);
  const fromSite = q.src === 'url' && q.url;
  const fromText = q.src === 'tts' && q.text;
  // 1. Is it a broadcast still on the air (or not started)? Then later.
  const pr = fromSite || fromText ? { live: 'not_live', durationSec: null } : await deps.probe(videoId);
  if (pr.durationSec) update(videoId, st => { if (st.queue[videoId]) st.queue[videoId].durationSec = pr.durationSec; });
  // 2.12 (owner): no whole-broadcast recordings in the news (i24 puts up two
  // 12-hour recordings a day; each held a download lane for hours and they
  // were already heard live). Live news broadcasts are not waited for either.
  // 7.12 (owner): the same in every topic - the chosen channels (11/2) too: a
  // Hanukkah live broadcast held the single download slot and stalled.
  if (!fromSite && !fromText && (pr.live === 'is_live' || (pr.durationSec && pr.durationSec > MAX_NEWS_SEC))) {
    update(videoId, st => { delete st.queue[videoId]; st.seen[videoId] = pr.live === 'is_live' ? 'live-broadcast' : 'broadcast-too-long'; });
    note({ skipped: videoId, topic: t, ch: q.ch, why: pr.live === 'is_live' ? 'live broadcast' : 'longer than 2 hours', title: String(q.title || '').slice(0, 60) });
    return;
  }
  const chMax = fromSite || fromText ? null : maxSecFor(q.ch);
  if (chMax && pr.live !== 'error' && (pr.live === 'is_live' || (pr.durationSec && pr.durationSec > chMax))) {
    update(videoId, st => { delete st.queue[videoId]; st.seen[videoId] = 'channel-too-long'; });
    note({ skipped: videoId, topic: t, ch: q.ch, why: 'longer than ' + chMax / 60 + ' minutes (channel limit)', title: String(q.title || '').slice(0, 60) });
    return;
  }
  if (chMax && !pr.durationSec && pr.live !== 'error' && !['is_upcoming', 'post_live'].includes(pr.live)) { if ((q.tries || 0) >= 6) update(videoId, st => { delete st.queue[videoId]; st.seen[videoId] = 'channel-length-unknown'; }); else retryLater(videoId, 10, 'length unknown (channel limit)'); return; }
  if (['is_live', 'is_upcoming', 'post_live'].includes(pr.live)) {
    const age = Date.now() - (Date.parse(q.published) || Date.now());
    if (age > 3 * 86400e3) { update(videoId, st => { delete st.queue[videoId]; st.seen[videoId] = 'live-too-long'; }); return; }
    retryLater(videoId, 10, pr.live); return;
  }
  if (pr.live === 'error') {
    if (pr.gone || (q.tries || 0) >= 12) { update(videoId, st => pr.gone ? (delete st.queue[videoId], st.seen[videoId] = 'unavailable') : giveUpRevivable(st, videoId, 'unavailable')); note({ gaveUp: videoId, why: pr.error }); return; }
    if (BOT.test(pr.error || '')) botPause();
    if (isNetworkError(pr.error)) { retryLater(videoId, 5, 'network down: ' + String(pr.error).slice(0, 60), { keepTries: true }); return; }
    retryLater(videoId, Math.min(60, 5 * 2 ** Math.min(4, q.tries || 0)), 'check failed: ' + (pr.error || '')); return;
  }
  // A long news item that came to the short lane goes to the long lane (next round).
  if (lane === 'short' && pr.durationSec > LONG_SEC) { update(videoId, st => { if (st.queue[videoId]) st.queue[videoId].nextAt = 0; }); return; }
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'news11-'));
  const t0 = Date.now();
  const ac = new AbortController();
  const limit = (deps.jobLimitMs || jobLimitMs)(lane, pr.durationSec || q.durationSec);
  let timer;
  const overtime = new Promise((_, bad) => { timer = setTimeout(() => { ac.abort(); bad(Object.assign(new Error('took too long'), { code: 'job_timeout' })); }, limit); timer.unref?.(); });
  const within = p => Promise.race([p, overtime]);
  try {
    const src = path.join(tmp, 'source');
    if (fromText) await within(deps.speak(q.text, src)); else if (fromSite) await within(deps.downloadUrl(q.url, src)); else await within(deps.download(videoId, src, ac.signal));
    let title = q.title, sound = src;
    // Owner, 27.11: an English channel is heard in spoken Hebrew (the
    // original sound stays low underneath). Already Hebrew: as it is.
    if (q.dub && deps.dub) {
      const d = await within(deps.dub(src, path.join(tmp, 'dub.m4a'), q.title));
      if (d?.file) { sound = d.file; title = q.title + ' - מתורגם לעברית'; }
      else if (d?.state !== 'already_hebrew' && d?.state !== 'no_speech') throw new Error('dubbing failed: ' + (d?.state || 'unknown'));
    }
    const wav = path.join(tmp, 'phone.wav');
    const m = await within(deps.master(sound, wav, title, TOPICS[t].kind));
    await fs.rm(src, { force: true }).catch(() => {});
    const entry = await deps.publish(videoId, wav, { topic: t, title, ch: q.ch, chTitle: q.chTitle, ytChannel: q.ytChannel, published: q.published, url: fromSite ? q.url : null, page: fromSite ? q.page || null : null, text: !!fromText, minutes: Math.round((m?.durationSec || pr.durationSec || 0) / 60) });
    update(videoId, st => { delete st.queue[videoId]; st.seen[videoId] = 'done'; if (q.lobby) { st.perDay ||= {}; const k = new Date().toISOString().slice(0, 10) + ':' + t; st.perDay[k] = (st.perDay[k] || 0) + 1; for (const d of Object.keys(st.perDay)) if (d < new Date(Date.now() - 3 * 86400e3).toISOString().slice(0, 10)) delete st.perDay[d]; } });
    note({ done: videoId, topic: t, ch: q.ch, file: entry?.file, title: q.title?.slice(0, 80), seconds: Math.round((Date.now() - t0) / 1000), lateMin: Math.round((Date.now() - (Date.parse(q.published) || Date.now())) / 60000) });
    log.info?.('[NEWS11] published', { videoId, topic: t, ch: q.ch, file: entry?.file });
  } catch (e) {
    const msg = String(e?.message || e).slice(0, 200);
    note({ failed: videoId, topic: t, ch: q.ch, error: msg });
    if (BOT.test(msg)) {
      // 29.11: YouTube blocking this server is not the video's fault: it waits for the pause to end, and never counts toward giving up (before, 8 such failures dropped a news item for good).
      // 17.12 (alert 145): ONE video refused through WARP (others went through) was tried every hour and each refusal
      // paused every download - 7 hours without a main-news file. After 3 refusals the same video is set aside
      // (revived later by reviveGivenUp) and no longer pauses the others.
      const bf = (q.botFails || 0) + 1;
      if (bf >= 3) {
        update(videoId, st => giveUpRevivable(st, videoId, 'bot-stuck'));
        log.warn?.('[NEWS11] video refused 3 times by the bot check; set aside, the others go on', { videoId, topic: t });
        return;
      }
      botPause();
      log.warn?.('[NEWS11] not published: YouTube asks to confirm not a bot; waiting', { videoId, topic: t, botFails: bf });
      update(videoId, st => { const x = st.queue[videoId]; if (x) { x.wait = 'bot check'; x.botFails = bf; x.nextAt = bot.until; } });
      return;
    }
    if (e?.code === 'job_timeout') {
      log.warn?.('[NEWS11] took too long; the lane is freed', { videoId, topic: t, lane, minutes: Math.round(limit / 60000) });
      const n = (q.timeouts || 0) + 1;
      if (n >= 3) update(videoId, st => giveUpRevivable(st, videoId, 'too-slow'));
      else retryLater(videoId, 60, 'took too long', { timeouts: n });
      return;
    }
    // 7.12 (owner check): a removed/private video was tried 8 times over hours (5 player
    // types each time, all through WARP). Unavailable twice, an hour apart = dropped.
    if (e?.code === 'video_unavailable' || /video unavailable on YouTube/i.test(msg)) {
      const g = (q.gone || 0) + 1;
      log.warn?.('[NEWS11] video unavailable on YouTube', { videoId, topic: t, times: g });
      if (g >= 2) update(videoId, st => { delete st.queue[videoId]; st.seen[videoId] = 'unavailable'; });
      else retryLater(videoId, 60, 'video unavailable', { gone: g });
      return;
    }
    log.warn?.('[NEWS11] not published; tried again later', { videoId, topic: t, message: msg });
    if (isNetworkError(msg)) { retryLater(videoId, 5, 'network down: ' + msg.slice(0, 60), { keepTries: true }); return; }
    if ((q.tries || 0) >= 8) update(videoId, st => giveUpRevivable(st, videoId, 'failed'));
    else retryLater(videoId, Math.min(120, 5 * 2 ** Math.min(5, q.tries || 0)), 'failed: ' + msg.slice(0, 80));
  } finally { clearTimeout(timer); overtime.catch(() => {}); await fs.rm(tmp, { recursive: true, force: true }).catch(() => {}); }
}

export function _resetForTests() { bot.until = 0; bot.step = 0; busy.other2 = false; busy.short = busy.long = busy.long2 = busy.other = false; status.working = {}; status.log.length = 0; chain = Promise.resolve(); }

// The LobbyTube topics, as saved last time.
loadLobby();
