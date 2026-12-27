// Owner, 12.12: what extension 12's Claude run may do in his system directly,
// besides changing the code (which deploys by itself):
//   - any Yemot API action on his system (settings, files, menus, who may call,
//     public/private extensions, new extensions...) - EXCEPT anything that
//     touches extension 12, which stays his alone (0556738176);
//   - mail to him or anyone: text, HTML, pictures and files;
//   - files saved to his Google Drive.
// The run reaches these only with GitHub's signed proof that it is that very
// workflow on main (server.js, /owner12/tool/*).

export const OWNER_PHONE = '0556738176';

// Extension 12 (and the files under it) - never changed by a tool: any
// parameter holding a Yemot path whose first folder is 12.
export function touchesExt12(params = {}) {
  for (const [k, v] of Object.entries(params || {})) {
    const s = String(v ?? '');
    if (/^(path|what|folder|target|dir|from|to)\d*$/i.test(k) && /^\s*12(?:\/|$|\.)/.test(s)) return true;
    if (/^\s*(?:ivr2:)?\/?12(?:\/|$|\.)/i.test(s) && (/ivr2:/i.test(s) || s.trim().startsWith('/'))) return true;
    for (const m of s.matchAll(/ivr2:\/?([^,\s"'&]*)/gi)) if (/^12(?:\/|$|\.)/.test(m[1])) return true;
  }
  return false;
}

// Yemot commands that only read; the rest change something.
const READ_ONLY = /^(Get|Check|Download|Render|ViewCampaign|Validation)/;
// Changing the account's password or sessions would lock the system out of
// its own Yemot access (every extension stops) - not a tool action.
const LOCKOUT = /^(SetPassword|Logout|KillSession|KillAllSessions|DoubleAuth|ValidationToken)$/;

export async function yemotTool({ cmd, params = {}, file = null }, { token, fetchImpl = globalThis.__yemotRawFetch || fetch } = {}) {
  cmd = String(cmd || '');
  if (!/^[A-Za-z][A-Za-z0-9]{1,40}$/.test(cmd)) throw Object.assign(new Error('bad command'), { status: 400 });
  if (LOCKOUT.test(cmd)) throw Object.assign(new Error('this command would lock the system out of Yemot'), { status: 403 });
  if (!READ_ONLY.test(cmd) && touchesExt12(params)) throw Object.assign(new Error('extension 12 stays only for the owner; it is never changed by a tool'), { status: 403 });
  if (!token) throw Object.assign(new Error('no Yemot access on the server'), { status: 500 });
  const url = new URL('https://www.call2all.co.il/ym/api/' + cmd);
  const body = new URLSearchParams({ token });
  for (const [k, v] of Object.entries(params || {})) if (k !== 'token') body.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  let r;
  if (file?.data) {
    const form = new FormData();
    for (const [k, v] of body) form.append(k, v);
    form.append('file', new Blob([Buffer.from(String(file.data), 'base64')], { type: file.mime || 'application/octet-stream' }), file.name || 'file');
    r = await fetchImpl(url, { method: 'POST', body: form, signal: AbortSignal.timeout(10 * 60e3) });
  } else r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(120e3) });
  const type = String(r.headers.get('content-type') || '');
  if (/json/.test(type)) return await r.json();
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, contentType: type, base64: buf.toString('base64').slice(0, 30e6) };
}

// Files for a mail or for Drive: {name, mime, data (base64)} or {name, url}.
export async function loadFiles(files = [], fetchImpl = fetch) {
  const out = [];
  for (const f of (files || []).slice(0, 20)) {
    if (f?.data) { out.push({ name: String(f.name || 'file'), mime: String(f.mime || 'application/octet-stream'), data: String(f.data) }); continue; }
    if (!f?.url) continue;
    const u = new URL(f.url);
    if (!/^https?:$/.test(u.protocol) || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(u.hostname)) throw new Error('not a public address: ' + u.hostname);
    const r = await fetchImpl(u, { redirect: 'follow', signal: AbortSignal.timeout(120e3), headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36' } });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' for ' + u.hostname);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 24e6) throw new Error('file too big: ' + (f.name || u.pathname));
    out.push({ name: String(f.name || decodeURIComponent(u.pathname.split('/').pop() || 'file')), mime: String(r.headers.get('content-type') || 'application/octet-stream').split(';')[0], data: buf.toString('base64') });
  }
  return out;
}

// The Apps Script (google-extras.gs) the owner adds once in his own Google
// account: rich mail (HTML, pictures, files) and saving to his Drive.
export const EXTRAS_FILE = '/var/lib/yemot-data/google-extras.json';
export async function extrasConfig(readFile) { try { return JSON.parse(await readFile(EXTRAS_FILE, 'utf8')); } catch { return null; } }
export async function extrasCall(cfg, body, fetchImpl = fetch) {
  if (!cfg?.url) throw Object.assign(new Error('the Google extras script is not connected yet (/owner12/google-setup)'), { status: 409 });
  const r = await fetchImpl(cfg.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: cfg.key, ...body }), redirect: 'follow', signal: AbortSignal.timeout(5 * 60e3) });
  const j = await r.json().catch(() => null);
  if (!j) throw new Error('script answered ' + r.status);
  if (j.error) throw new Error('script: ' + String(j.error).slice(0, 200));
  return j;
}

// Big files (owner, 17.12: any size, even over a gigabyte): the file is streamed
// from its public address in 8 MB pieces through the Google script's
// "drive_start"/"drive_chunk" ops (Drive resumable upload). Nothing is kept whole in memory.
export const CHUNK = 8 * 1024 * 1024;
export function checkPublicUrl(raw) {
  const u = new URL(raw);
  if (!/^https?:$/.test(u.protocol) || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(u.hostname)) throw new Error('not a public address: ' + u.hostname);
  return u;
}
export async function driveUploadStream(cfg, { url, name, mime, folder = '', share = false }, fetchImpl = fetch, chunk = CHUNK) {
  const u = checkPublicUrl(url);
  const r = await fetchImpl(u, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36' } });
  if (!r.ok || !r.body) throw new Error('HTTP ' + r.status + ' for ' + u.hostname);
  const type = mime || String(r.headers.get('content-type') || 'application/octet-stream').split(';')[0];
  const fname = String(name || decodeURIComponent(u.pathname.split('/').pop() || 'file'));
  let started;
  try { started = await extrasCall(cfg, { op: 'drive_start', name: fname, mime: type, folder }, fetchImpl); }
  catch (e) { if (/unknown op/.test(String(e?.message))) throw new Error('the Google script is old: update it once at /owner12/google-update'); throw e; }
  const session = started.session;
  const send = async (buf, start, total) => {
    for (let attempt = 0; ; attempt++) {
      try { return await extrasCall(cfg, { op: 'drive_chunk', session, mime: type, start, total, share, data: buf.toString('base64') }, fetchImpl); }
      catch (e) { if (attempt >= 3) throw e; await new Promise(r => setTimeout(r, 2000 * (attempt + 1))); }
    }
  };
  let pending = Buffer.alloc(0), sent = 0, done;
  const flushFull = async () => {
    while (pending.length > chunk) {   // keep at least one byte back: the last piece carries the total
      const piece = pending.subarray(0, chunk); pending = pending.subarray(chunk);
      await send(piece, sent, null); sent += piece.length;
    }
  };
  for await (const part of r.body) { pending = Buffer.concat([pending, Buffer.from(part)]); await flushFull(); }
  if (!pending.length && sent === 0) throw new Error('empty file');
  done = await send(pending, sent, sent + pending.length);
  if (!done?.id) throw new Error('upload did not finish');
  return { ...done, bytes: sent + pending.length };
}

// Owner, 17.12: full access to his Google account for every engine of extension 12,
// through the Google script's "api" op (any *.googleapis.com address, his own sign-in).
// Two things stay off: mail forwarding/delegation to others, and making a Drive file public.
export function googleApiCheck({ method = 'GET', url = '', body = null } = {}) {
  const m = String(method).toUpperCase();
  if (!/^(GET|POST|PUT|PATCH|DELETE)$/.test(m)) throw Object.assign(new Error('bad method'), { status: 400 });
  let u; try { u = new URL(String(url)); } catch { throw Object.assign(new Error('bad url'), { status: 400 }); }
  if (u.protocol !== 'https:' || !/(^|\.)googleapis\.com$/.test(u.hostname)) throw Object.assign(new Error('only https://*.googleapis.com/'), { status: 400 });
  if (m !== 'GET' && /\/settings\/(forwardingAddresses|delegates|autoForwarding|sendAs)/.test(u.pathname)) throw Object.assign(new Error('mail forwarding and delegation stay off'), { status: 403 });
  if (m !== 'GET' && /\/permissions/.test(u.pathname) && /"type"\s*:\s*"anyone"/.test(typeof body === 'string' ? body : JSON.stringify(body ?? ''))) throw Object.assign(new Error('his Drive stays private: no "anyone" permission'), { status: 403 });
  return { method: m, url: u.toString() };
}
