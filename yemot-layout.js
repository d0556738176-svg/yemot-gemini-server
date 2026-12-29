// 27.12 (owner, new Yemot system): the new system has its own extension numbers. The code keeps
// its old numbers; this one layer turns them into the new system's numbers on the way to Yemot
// (API calls, ext.ini contents, the answers to Yemot's calls) and back on the way in.
//
//   YEMOT_LAYOUT=v2 (code -> new system):
//     /11 online updates      -> /5
//     /15 download to Yemot / Drive (new) -> /11
//     /13 mail                -> /6
//     /0  dialing any number  -> /10
//   Not in the new system (the owner: no live broadcasts, no radio): /5 live, /10 radio,
//   /6 learning, /14 ext 11 without ads. Nothing is written for them (a write is refused here).
//   The main menu's narration: the male-voice recording of the new menu (owner-line.js OPENING_V2), no text menu.
//   1, 2, 3, 4, 7, 8, 12 keep their numbers.

export const LAYOUTS = {
  v2: { map: { '11': '5', '15': '11', '13': '6', '0': '10', '5': '95', '10': '96', '6': '97', '14': '98' }, hidden: ['95', '96', '97', '98'] },
};

export function layout() { return LAYOUTS[String(process.env.YEMOT_LAYOUT || '').trim()] || null; }
export const layoutOn = () => !!layout();

function rev(m) { return Object.fromEntries(Object.entries(m).map(([a, b]) => [b, a])); }

// "ivr2:/11/1", "ivr2:11/1", "/11/1", "11/1" (only with a prefix) -> mapped first segment.
const PATH_RE = /^(ivr2:)?(\/?)(\d+)(?=\/|$)/;
function mapWith(m, p) {
  const s = String(p);
  const x = s.match(PATH_RE);
  if (!x || (!x[1] && !x[2])) return s;
  const to = m[x[3]];
  return to === undefined ? s : (x[1] || '') + x[2] + to + s.slice(x[0].length);
}
export function toSys(p) { const L = layout(); return L ? mapWith(L.map, p) : String(p); }
export function toCode(p) { const L = layout(); return L ? mapWith(rev(L.map), p) : String(p); }
export function isHidden(sysPath) {
  const L = layout(); if (!L) return false;
  const x = String(sysPath).match(PATH_RE);
  return !!(x && (x[1] || x[2]) && L.hidden.includes(x[3]));
}

const PATH_KEYS = /^(what|path|target|folder|dir|directory|source|destination|from|to|newpath|src|dst)$/i;
const FOLDER_KEY = /(folder|goto|go_to)/i;
const looksPath = v => /^(ivr2:)?\/?\d+(\/|$)/.test(v) && (/^ivr2:/.test(v) || /^\//.test(v));

// ext.ini text: lines whose key is a folder/goto setting and whose value is a folder.
export function mapIni(text, dir = 'sys') {
  const f = dir === 'sys' ? toSys : toCode;
  return String(text).replace(/^([^=\n]*(?:folder|goto|go_to)[^=\n]*=)(\/\d[^\n]*)$/gim, (_, k, v) => k + f(v));
}

// 29.12 (owner): no description in brackets next to an extension in Yemot's site. It is the "title" line of
// ext.ini, a label only. In the new system no title is written, wherever in the code it comes from.
export const noTitle = text => layoutOn() ? String(text).replace(/^[ \t]*title[ \t]*=.*(?:\r?\n|$)/gim, '') : String(text);
function dropTitle(P) {
  if (!P.has('title')) return;
  P.delete('title');
  // a folder that was made with a title only still needs one setting
  if (![...P.keys()].some(k => !/^(token|path)$/i.test(k))) P.set('ext_folder', 'yes');
}

function mapParam(k, v, dir) {
  if (typeof v !== 'string') return v;
  const f = dir === 'sys' ? toSys : toCode;
  if ((PATH_KEYS.test(k) || FOLDER_KEY.test(k)) && looksPath(v)) return f(v);
  return v;
}

// Main menu narration (the owner: Yemot's default, as the system came) - never written.
export function isMenuNarration(sysWhat) {
  return /^ivr2:\/?(M\d+\.[a-z0-9]+|M\d+_[^/]*\.[a-z0-9]+|[^/]*opening[^/]*|[^/]*\.tts)$/i.test(String(sysWhat || ''));
}

const WRITE_RE = /\/ym\/api\/(?:Upload|Update|FileAction|Create|Delete|Set|Move|Copy|Run|Send|Make)/i;

// -> { input, init } mapped for the new system, or throws for a write that the layout refuses.
export function mapRequest(input, init) {
  if (!layoutOn() || typeof input !== 'string') return { input, init };
  const U = new URL(input);
  const write = WRITE_RE.test(U.pathname);
  const seen = [];
  const upd = /\/UpdateExtension\b/i.test(U.pathname);
  if (upd) dropTitle(U.searchParams);
  const what = U.searchParams.get('what') || '';
  const isIni = p => /ext\.ini$/i.test(p);
  for (const [k, v] of [...U.searchParams]) {
    let nv = mapParam(k, v, 'sys');
    if (k === 'contents' && isIni(toSys(what))) nv = noTitle(mapIni(v, 'sys'));
    if (nv !== v) U.searchParams.set(k, nv);
    if (PATH_KEYS.test(k)) seen.push(nv);
  }
  let body = init?.body;
  if (body instanceof URLSearchParams || (typeof body === 'string' && /^[^{<\s][^\s]*=/.test(body))) {
    const P = new URLSearchParams(body); if (upd && P.has('title')) dropTitle(P); const bw = P.get('what') || what;
    for (const [k, v] of [...P]) {
      let nv = mapParam(k, v, 'sys');
      if (k === 'contents' && isIni(toSys(bw))) nv = noTitle(mapIni(v, 'sys'));
      if (nv !== v) P.set(k, nv);
      if (PATH_KEYS.test(k)) seen.push(nv);
    }
    body = typeof init.body === 'string' ? P.toString() : P;
  } else if (typeof FormData !== 'undefined' && body instanceof FormData) {
    const F = new FormData();
    for (const [k, v] of body.entries()) { const nv = mapParam(k, v, 'sys'); if (PATH_KEYS.test(k) && typeof nv === 'string') seen.push(nv); if (typeof nv === 'string') F.append(k, nv); else F.append(k, nv, v?.name); }
    body = F;
  }
  if (write) {
    for (const p of seen) {
      if (isHidden(p)) throw new Error('layout ' + process.env.YEMOT_LAYOUT + ': this extension is not in the new system (' + p + ')');
    }
  }
  return { input: U.href, init: body === init?.body ? init : { ...init, body } };
}

function deepToCode(x, key = '') {
  if (typeof x === 'string') return /^ivr2:/.test(x) || (PATH_KEYS.test(key) && looksPath(x)) ? toCode(x) : x;
  if (Array.isArray(x)) return x.map(v => deepToCode(v, key));
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, deepToCode(v, k)]));
  return x;
}

// Yemot's answer, back in the code's numbers (paths in lists, folder lines of a read ext.ini).
export async function mapResponse(url, res) {
  if (!layoutOn()) return res;
  const ct = res.headers.get('content-type') || '';
  if (!/json/i.test(ct)) return res;
  let t; try { t = await res.clone().text(); } catch { return res; }
  let j; try { j = JSON.parse(t); } catch { return res; }
  let out = deepToCode(j);
  try {
    const U = new URL(url);
    const w = U.searchParams.get('what') || '';
    if (/GetTextFile/i.test(U.pathname) && /ext\.ini$/i.test(w) && typeof out?.contents === 'string') out = { ...out, contents: mapIni(out.contents, 'code') };
  } catch {}
  const headers = new Headers(res.headers); headers.delete('content-length'); headers.delete('content-encoding');
  return new Response(JSON.stringify(out), { status: res.status, statusText: res.statusText, headers });
}

// The text this server answers to Yemot's call ("go_to_folder=/11/1/1", "f-/11/...").
export function mapCallText(text) {
  if (!layoutOn() || typeof text !== 'string') return text;
  return text
    .replace(/((?:^|[&\n.,])[a-z_]*(?:folder|goto|go_to)[a-z_]*=)(\/\d+(?:\/[^&\n.,]*)?)/gi, (_, k, v) => k + toSys(v))
    .replace(/(f-)(\/\d+)(?=\/)/g, (_, k, v) => k + toSys(v));
}

const REC_RE = /^(ivr2:)?\/?\d+(\/[^/?#]+)*\/[^/?#]+\.(wav|mp3|ogg|webm|m4a)$/i;
export function recToCode(v) {
  const L = layout(); if (!L) return v;
  const m = String(v).match(/^(ivr2:)?(\/?)(\d+)(?=\/)/); if (!m) return v;
  const to = rev(L.map)[m[3]];
  return to === undefined ? v : (m[1] || '') + m[2] + to + String(v).slice(m[0].length);
}
// Express: Yemot's call comes in with the new system's folders; the code sees its own numbers.
// 27.12 (owner: "the old system must not reach us"): a call that comes from the old Yemot system
// (its number in YEMOT_BLOCK_DIDS, set when the old details are dropped) gets nothing at all.
//
// 28.12 (requests 260 and 261: on his phone extensions 2 and 11 said "no answer from the API server",
// while simulated calls passed): only ApiDID identifies WHICH Yemot system the call comes from
// (the system's main number). ApiRealDID is merely the number the caller dialed - the owner
// dials his old known number into the NEW system, so matching it refused his real calls with an
// empty 403 (Yemot then says there is no answer from the server). ApiEnterID is the caller's
// personal login id, never a system number. Both were wrongly treated as a system identity.
const last9 = v => String(v || '').replace(/\D/g, '').slice(-9);
// 28.12 (request 267): an empty 403 made Yemot say "no answer from the API server" to the owner who dialed the OLD number.
// The old system still reaches nothing, but the caller now hears where to dial.
export const OLD_SYSTEM_MESSAGE = 'id_list_message=t-המספר הזה עבר. יש להתקשר למספר 077 22 97 781&go_to_folder=hangup';
export function fromBlockedSystem(q = {}) {
  const block = String(process.env.YEMOT_BLOCK_DIDS || '').split(/[,\s]+/).map(last9).filter(x => x.length === 9);
  if (!block.length) return false;
  return !!q.ApiDID && block.includes(last9(q.ApiDID));
}
const seenCalls = new Set();
export function expressLayout(req, res, next) {
  let oldSystemOwner = false;
  // 28.12 (requests 271/272): a real call that never reaches the server left no trace. One line per call and extension.
  try {
    const q0 = req.query || {};
    if (q0.ApiCallId && /^\/yemot/.test(req.path || '')) {
      const key = String(q0.ApiCallId) + '|' + String(q0.ApiExtension || '');
      if (!seenCalls.has(key)) {
        if (seenCalls.size > 500) seenCalls.clear();
        seenCalls.add(key);
        console.log('[CALL_IN] ' + (req.path || '') + ' { ext: ' + String(q0.ApiExtension || '').slice(0, 20) + ', did: ' + last9(q0.ApiDID).slice(-4) + ', phone: ' + last9(q0.ApiPhone).slice(-4) + ' }');
      }
    }
  } catch {}
  try {
    const bq = { ...(req.query || {}) };
    if (fromBlockedSystem(bq)) {
      // 28.12 (request 268): the owner still could not get in. The line is open to his number only (white list),
      // so his own call is never refused, whatever number it says it was dialed on; everyone else from the old system is.
      const mine = last9(bq.ApiPhone) === '556738176' || last9(String(bq.ApiEnterID || '').split(',').pop()) === '556738176';
      console.warn('[OLD SYSTEM] ' + (mine ? 'owner call let in' : 'call refused') + ' { did: ' + last9(bq.ApiDID).slice(-4) + ', real: ' + last9(bq.ApiRealDID).slice(-4) + ', ext: ' + String(bq.ApiExtension || '').slice(0, 20) + ', phone: ' + last9(bq.ApiPhone).slice(-4) + ' }');
      if (!mine) return res.status(200).type('text/plain').send(OLD_SYSTEM_MESSAGE);
      oldSystemOwner = true;
    }
  } catch {}
  // 28.12 (request 266): the old system still has the code's own folder numbers (its extension 11 is the
  // news menu, not download). Mapping its calls with the new system's layout sent the owner to the wrong
  // extensions and folders, so his real calls from the old number still failed. No layout mapping for it.
  if (oldSystemOwner) return next();
  if (!layoutOn()) return next();
  try {
    // Express 5 builds req.query anew on every read: the mapped copy is put in its place.
    const q = { ...(req.query || {}) }; Object.defineProperty(req, 'query', { value: q, writable: true, configurable: true, enumerable: true });
    for (const src of [q, req.body]) {
      if (!src || typeof src !== 'object') continue;
      for (const k of Object.keys(src)) {
        const v = src[k]; if (typeof v !== 'string') continue;
        if (/^ivr2:/.test(v) || (/^Api(Extension|Folder|Dir)/i.test(k) && /^\/\d/.test(v))) src[k] = toCode(v);
        // 28.12: a recording the caller made ("6/012.wav", "/11/rec/a.wav") is in the new system's folder -
        // in the code's number, so the download goes back to the same place (extension 6 mail, 11 voice search).
        else if (REC_RE.test(v)) src[k] = recToCode(v);
      }
    }
  } catch {}
  const send = res.send.bind(res);
  res.send = body => send(typeof body === 'string' ? mapCallText(body) : body);
  next();
}

// Engines of extensions that are not in the new system are switched off (no ffmpeg, no uploads).
export function applyLayoutEnv() {
  if (!layoutOn()) return;
  const d = (k, v) => { process.env[k] = v; }; // forced: these extensions are not in the new system
  d('TV_RECORD', 'off'); d('BRANCH2_EXT5_TV', 'off'); d('BRANCH2_TV_WARM', 'off'); d('EXT14_NEWS', 'off');
  d('BRANCH5_ENABLED', 'false'); d('BRANCH5_LIVE_AUTO_CONFIGURE', 'false'); d('ENGLISH_LESSONS', 'off'); d('MENU_VOICE', 'off'); // the main menu narration is made by the ext2 server (msedge voice)
  d('BRANCH14_AUTO_CONFIGURE', 'off'); d('MAIN_MENU_TEXT', 'off');
}
