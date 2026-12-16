// 16.12 (owner, extension 13): JumboMail share links - every folder and file
// of a share, and each file itself (sound, video, document, picture).
// The list comes from JumboMail's own gallery API (asked straight from the
// server first, through the browser engine if that is refused); a file with
// a direct address (songs) is fetched from it, any other file is downloaded
// the way a visitor does: the page's own "הורדה" button for that file.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'https://api.jumbomail.me/Mails/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
export const isJumbo = u => { try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)jumbomail\.me$/i.test(x.hostname); } catch { return false; } };
export const mailIdOf = u => (String(u).match(/\/(?:gallery|download|d)\/([0-9A-F]{24,})/i) || String(u).match(/([0-9A-F]{40,})/i) || [])[1] || '';

async function api(name, body, { fetchImpl = fetch } = {}) {
  const r = await fetchImpl(API + name, { method: 'POST', signal: AbortSignal.timeout(12000),
    headers: { 'content-type': 'application/json', accept: 'application/json, text/plain, */*', origin: 'https://www.jumbomail.me', referer: 'https://www.jumbomail.me/', 'x-culture': 'he', 'user-agent': UA, 'accept-language': 'he-IL,he;q=0.9' },
    body: JSON.stringify(body) });
  if (!r.ok) throw new Error(name + ' HTTP ' + r.status);
  return r.json();
}
const MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', mov: 'video/quicktime', avi: 'video/x-msvideo', mkv: 'video/x-matroska', webm: 'video/webm',
  pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', txt: 'text/plain' };
// The whole share as one list: { id, title, folders:[{id,name,count}], files:[...] }.
export function shapeGallery(id, boot, folders, byFolder) {
  const fl = (folders?.folders || []).filter(f => f && f.directFilesCount > 0);
  const name = new Map((folders?.folders || []).map(f => [f.id, f.name]));
  const files = [];
  for (const { folderId, items } of byFolder) for (const f of items || []) {
    const ext = String(f.extension || path.extname(f.name || '').slice(1)).toLowerCase();
    files.push({ id: f.id, name: f.name, size: f.size || 0, ext, mime: MIME[ext] || '', type: String(f.type || '').toLowerCase(),
      folderId: f.folderId ?? folderId, folder: name.get(f.folderId ?? folderId) || '', seconds: f.durationSeconds || 0,
      direct: f.type === 'Audio' && f.previewSrc ? f.previewSrc : '' });
  }
  return { id, title: boot?.mail?.subject || '', sender: boot?.mail?.sender?.name || '', expires: boot?.mail?.expiration || '',
    folders: fl.map(f => ({ id: f.id, name: f.name, count: f.directFilesCount })), files };
}
const cache = new Map();
export async function jumboList(url, { browser, log = console, fetchImpl = fetch } = {}) {
  let id = mailIdOf(url);
  // A short share link (/j/...) leads to the gallery address with the id.
  if (!id) {
    try {
      const r = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(10000), headers: { 'user-agent': UA, 'accept-language': 'he-IL,he;q=0.9' } });
      id = mailIdOf(r.url) || mailIdOf((await r.text()).match(/gallery\/[0-9A-F]{24,}/i)?.[0] || '');
    } catch { /* the browser engine below */ }
  }
  const hit = cache.get(id || url);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.v;
  let v = null;
  if (id) {
    try {
      const q = { encryptedMailId: id, isCollection: false };
      const [boot, folders] = await Promise.all([api('ReactGetGalleryBootstrap', q, { fetchImpl }), api('ReactGetGalleryFolders', q, { fetchImpl })]);
      const ids = (folders?.folders || []).filter(f => f.directFilesCount > 0).map(f => f.id);
      if (!ids.length) ids.push(0);
      const byFolder = await Promise.all(ids.slice(0, 40).map(async fid => {
        const items = [];
        for (let page = 1; page <= 10; page++) {
          const r = await api('ReactGetGalleryFiles', { ...q, folderId: fid, page, perPage: 100, sortBy: 'name', sortAsc: true }, { fetchImpl });
          items.push(...(r?.items || []));
          if (!r?.items?.length || items.length >= (r.total || 0)) break;
        }
        return { folderId: fid, items };
      }));
      v = shapeGallery(id, boot, folders, byFolder);
    } catch (e) { log.warn?.('[JUMBO] api straight failed', { message: String(e?.message || e).slice(0, 120) }); }
  }
  if ((!v || !v.files.length) && browser) {
    const r = await browser(url);
    if (r && !r.error) {
      const byFolder = (r.byFolder || []).map(x => ({ folderId: x.folder?.id, items: x.files?.items || [] }));
      if (r.root?.items?.length) byFolder.push({ folderId: 0, items: r.root.items });
      v = shapeGallery(r.id || id, r.boot, r.folders, byFolder);
    }
  }
  if (!v) throw new Error('jumbo list unreadable');
  v.page = v.id ? 'https://www.jumbomail.me/he/gallery/' + v.id : url;
  cache.set(id || url, { at: Date.now(), v });
  return v;
}
export const lastDownload = { info: null, straight: null };
// One file as bytes: its direct address, or the page's own download button.
export async function jumboFileBytes(url, file, { getBrowser, slot, fetchImpl = fetch, log = console } = {}) {
  if (file.direct) {
    const r = await fetchImpl(file.direct, { signal: AbortSignal.timeout(120000), headers: { 'user-agent': UA, referer: 'https://www.jumbomail.me/' } });
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    log.warn?.('[JUMBO] direct file refused', { status: r.status });
  }
  // Straight from the server (~1 s): JumboMail's own download link for the
  // file (the same two calls its page makes), the browser only if refused.
  try {
    const t0 = Date.now();
    const r = await fetchImpl(API + 'ReactGetDownloadLink', { method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { 'content-type': 'application/json', accept: 'application/json, text/plain, */*', origin: 'https://www.jumbomail.me', referer: 'https://www.jumbomail.me/', 'x-culture': 'he', 'user-agent': UA },
      body: JSON.stringify({ encryptedMailId: file.mailId || mailIdOf(url), isCollection: false, downloadType: 'multi', fileList: String(file.id), folderPathId: null, culture: 'he', isProxySuccess: true }) });
    const txt = await r.text();
    let j = null; try { j = JSON.parse(txt); } catch { j = txt; }
    const flat = JSON.stringify(j || '');
    let link = (flat.match(/https?:[^"\s]+/) || [])[0]?.replace(/\\u0026/g, '&').replace(/\\\//g, '/');
    const token = !link && (typeof j === 'string' ? j : j?.token || j?.downloadToken || j?.data?.token || (flat.match(/u=[0-9a-f]{32}\^d=\d+/) || [])[0]);
    if (!link && token) link = API + 'DownloadFile?token=' + token + '&type=SingleDownload&downloadProvider=CompressorService&useDownloader=false&inConf=false&culture=he';
    lastDownload.straight = { status: r.status, shape: flat.slice(0, 300), link: link ? link.slice(0, 120) : '' };
    if (r.ok && link) {
      const f = await fetchImpl(link, { redirect: 'follow', signal: AbortSignal.timeout(180000), headers: { 'user-agent': UA, referer: 'https://www.jumbomail.me/' } });
      const ct = String(f.headers.get('content-type') || '');
      if (f.ok && !/text\/html|json/i.test(ct)) { const buf = Buffer.from(await f.arrayBuffer()); lastDownload.straight.ms = Date.now() - t0; if (buf.length > 1000) return buf; }
      lastDownload.straight.file = { status: f.status, ct };
    }
  } catch (e) { lastDownload.straight = { error: String(e?.message || e).slice(0, 120) }; }
  if (!getBrowser) throw new Error('no browser');
  return slot(async () => {
    const t0 = Date.now();
    const b = await getBrowser();
    const ctx = await b.newContext({ userAgent: UA, locale: 'he-IL', viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const dir = await mkdtemp(path.join(tmpdir(), 'jumbo-'));
    try {
      await ctx.route('**/*', r => ['image', 'font', 'media'].includes(r.request().resourceType()) || /google|doubleclick|facebook|userway|clarity|hotjar|taboola|outbrain/i.test(new URL(r.request().url()).hostname) ? r.abort() : r.continue());
      const page = await ctx.newPage();
      const u = new URL(url); u.search = ''; u.searchParams.set('folder', String(file.folderId || ''));
      await page.goto(u.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
      const item = page.getByRole('listitem', { name: file.name, exact: true }).first();
      await item.waitFor({ timeout: 25000 });
      const t1 = Date.now(); const seen = [];
      page.on('request', q => { if (/^https:\/\/api\.jumbomail\.me\//i.test(q.url()) && seen.length < 12) seen.push({ m: q.method(), u: q.url().slice(0, 200), p: String(q.postData() || '').slice(0, 600), at: Date.now() - t1 }); });
      const dl = page.waitForEvent('download', { timeout: 60000 });
      await item.getByRole('button', { name: 'הורדה' }).click({ timeout: 8000 });
      const d = await dl;
      lastDownload.info = { pageMs: t1 - t0, clickToDl: Date.now() - t1, url: d.url().slice(0, 300), seen };
      const out = path.join(dir, 'f');
      await d.saveAs(out);
      return await readFile(out);
    } finally { await ctx.close().catch(() => {}); await rm(dir, { recursive: true, force: true }); }
  }, true);
}
