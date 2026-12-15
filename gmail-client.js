// Owner, 9.12: his Gmail (d0556738176@gmail.com) for extension 13 - read every
// mail that reaches him (all inboxes, spam too), the attachments, and send.
// Google's own API with his one-time approval (OAuth); the server keeps only
// the renewal key, on this machine (never in the code, never shown).
// Scope gmail.modify: read, send, move to trash / spam (no permanent delete).
import { readFile, writeFile, mkdir, chmod } from 'node:fs/promises';
import crypto from 'node:crypto';

const FILE = process.env.GMAIL_CONFIG_FILE || '/var/lib/yemot-data/gmail.json';
export const OWNER_GMAIL = String(process.env.OWNER_GMAIL || 'd0556738176@gmail.com').trim().toLowerCase();
const SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
export const mailStatus = { connected: false, at: null, lastError: null };

let cfg = null, access = null;
async function load() {
  if (cfg) return cfg;
  cfg = JSON.parse(await readFile(FILE, 'utf8').catch(() => '{}') || '{}');
  mailStatus.connected = !!cfg.refreshToken;
  return cfg;
}
async function save(next) {
  cfg = next;
  await mkdir('/var/lib/yemot-data', { recursive: true });
  await writeFile(FILE, JSON.stringify(next, null, 1), { mode: 0o600 });
  await chmod(FILE, 0o600).catch(() => {});
  mailStatus.connected = !!next.refreshToken;
}
export async function isConnected() { const c = await load(); return !!(c.refreshToken || c.scriptUrl); }
// 9.12: Google Cloud now asks for two-step verification, which his phone
// cannot do; so the mailbox is reached through a small Apps Script of his
// own account (a web app run as him, answering only with the shared key).
async function script(body) {
  const c = await load();
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(c.scriptUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: c.scriptKey, ...body }), redirect: 'follow', signal: AbortSignal.timeout(90000) });
      const j = await r.json().catch(() => null);
      if (!j) throw new Error('script ' + r.status);
      if (j.error) throw new Error('script: ' + String(j.error).slice(0, 140));
      mailStatus.at = new Date().toISOString(); mailStatus.lastError = null;
      return j;
    } catch (e) {
      mailStatus.lastError = { at: new Date().toISOString(), error: String(e?.message || e).slice(0, 140) };
      if (i === 2 || /script: (?!Exception: Service invoked too many|Exception: .*temporar)/.test(String(e?.message))) throw e;
      await new Promise(ok => setTimeout(ok, 1500 * (i + 1)));
    }
  }
}
const viaScript = async () => !!(await load()).scriptUrl;
export async function saveScript(url, key) {
  const c = await load();
  if (c.refreshToken || c.scriptUrl) throw new Error('already connected');
  const u = String(url || '').trim(), k = String(key || '').trim();
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(u) || k.length < 20) throw new Error('not an Apps Script web app address');
  cfg = { ...c, scriptUrl: u, scriptKey: k };
  try {
    const me = String((await script({ op: 'me' })).email || '').toLowerCase();
    if (me && me !== OWNER_GMAIL) throw new Error('this is not the owner\'s mailbox');
  } catch (e) { cfg = c; throw e; }
  await save({ ...c, scriptUrl: u, scriptKey: k, connectedAt: new Date().toISOString() });
}

// ---------- one-time connection (the owner approves once) ----------
const states = new Map();
export function redirectUri(base) { return String(base).replace(/\/$/, '') + '/gmail/callback'; }
export async function hasClient() { const c = await load(); return !!(c.clientId && c.clientSecret); }
export async function saveClient(clientId, clientSecret) {
  const c = await load();
  if (c.refreshToken) throw new Error('already connected');
  const id = String(clientId || '').trim(), secret = String(clientSecret || '').trim();
  if (!/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(id) || secret.length < 10) throw new Error('not a Google OAuth client');
  await save({ ...c, clientId: id, clientSecret: secret, clientAt: new Date().toISOString() });
}
export async function consentUrl(base) {
  const c = await load();
  if (!c.clientId) throw new Error('no client');
  const state = crypto.randomBytes(16).toString('hex');
  states.set(state, Date.now());
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  for (const [k, v] of Object.entries({ client_id: c.clientId, redirect_uri: redirectUri(base), response_type: 'code', scope: SCOPE,
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', login_hint: OWNER_GMAIL, state })) u.searchParams.set(k, v);
  return u.toString();
}
export async function finishConsent(base, code, state) {
  const t = states.get(String(state || ''));
  if (!t || Date.now() - t > 30 * 60e3) throw new Error('the approval link expired - open it again');
  states.delete(state);
  const c = await load();
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({ code, client_id: c.clientId, client_secret: c.clientSecret, redirect_uri: redirectUri(base), grant_type: 'authorization_code' }) });
  const j = await r.json().catch(() => ({}));
  if (!j.refresh_token) throw new Error('Google gave no renewal key (' + (j.error || r.status) + ')');
  const p = await (await fetch(API + '/profile', { headers: { authorization: 'Bearer ' + j.access_token }, signal: AbortSignal.timeout(20000) })).json().catch(() => ({}));
  const email = String(p.emailAddress || '').toLowerCase();
  if (email !== OWNER_GMAIL) throw new Error('this is not the owner\'s mailbox');
  access = { token: j.access_token, until: Date.now() + (Number(j.expires_in) || 3000) * 1000 - 60e3 };
  await save({ ...c, refreshToken: j.refresh_token, email, connectedAt: new Date().toISOString() });
  return email;
}

// ---------- the API ----------
async function token() {
  if (access && access.until > Date.now()) return access.token;
  const c = await load();
  if (!c.refreshToken) throw Object.assign(new Error('Gmail is not connected'), { notConnected: true });
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, refresh_token: c.refreshToken, grant_type: 'refresh_token' }) });
  const j = await r.json().catch(() => ({}));
  if (!j.access_token) {
    mailStatus.lastError = { at: new Date().toISOString(), error: 'renewal ' + (j.error || r.status) };
    throw Object.assign(new Error('Gmail renewal failed: ' + (j.error || r.status)), { revoked: j.error === 'invalid_grant' });
  }
  access = { token: j.access_token, until: Date.now() + (Number(j.expires_in) || 3000) * 1000 - 60e3 };
  return access.token;
}
async function gm(path, { method = 'GET', body, query } = {}) {
  const u = new URL(API + path);
  for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
  for (let i = 0; i < 3; i++) {
    const r = await fetch(u, { method, headers: { authorization: 'Bearer ' + await token(), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
    if (r.status === 401) { access = null; continue; }
    if (r.status === 429 || r.status >= 500) { await new Promise(ok => setTimeout(ok, 800 * (i + 1))); continue; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('Gmail ' + r.status + ' ' + String(j?.error?.message || '').slice(0, 120));
    mailStatus.at = new Date().toISOString(); mailStatus.lastError = null;
    return j;
  }
  throw new Error('Gmail busy');
}

// Lists (newest first). kind: unread | all | spam | sent
export const QUERIES = {
  unread: { q: 'is:unread -in:trash -in:sent -in:drafts', includeSpamTrash: true },
  all: { q: '-in:trash -in:sent -in:drafts', includeSpamTrash: true },
  spam: { q: 'in:spam', includeSpamTrash: true },
  sent: { q: 'in:sent', includeSpamTrash: false },
};
const SQ = { unread: 'in:anywhere is:unread -in:trash -in:sent -in:drafts -in:chats', all: 'in:anywhere -in:trash -in:sent -in:drafts -in:chats', spam: 'in:spam', sent: 'in:sent' };
// 9.12: Gmail's folders and tabs, and his own labels (key 7 in extension 13).
export const FOLDERS = [
  { name: 'דואר נכנס ראשי', q: 'in:inbox category:primary' }, { name: 'קידומי מכירות', q: 'category:promotions' },
  { name: 'רשתות חברתיות', q: 'category:social' }, { name: 'עדכונים', q: 'category:updates' }, { name: 'פורומים', q: 'category:forums' },
  { name: 'מסומנים בכוכב', q: 'is:starred' }, { name: 'חשובים', q: 'is:important' }, { name: 'טיוטות', q: 'in:drafts', sent: true }, { name: 'אשפה', q: 'in:trash' } ];
export async function labels() { try { return ((await script({ op: 'labels' })).labels || []).filter(Boolean); } catch { return []; } }
export async function listIds(kind, pageToken) {
  if (await viaScript()) {
    const start = Number(pageToken) || 0;
    const custom = typeof kind === 'object' ? kind : null;
    const j = await script({ op: 'list', q: custom ? custom.q : (SQ[kind] || SQ.all), start, max: 30, sent: custom ? !!custom.sent : kind === 'sent' });
    return { ids: j.ids || [], next: j.more ? String(start + 30) : null, estimate: (j.ids || []).length };
  }
  const k = QUERIES[kind] || QUERIES.all;
  const j = await gm('/messages', { query: { q: k.q, includeSpamTrash: k.includeSpamTrash, maxResults: 50, pageToken } });
  return { ids: (j.messages || []).map(m => m.id), next: j.nextPageToken || null, estimate: j.resultSizeEstimate || 0 };
}
// 15.12: the unread search, and its count since a moment (the newest mail he
// already heard), so old unread mails he passed by are not counted again.
export const unreadQuery = () => SQ.unread;
export async function countUnread(sinceMs = 0) {
  const after = Number(sinceMs) > 0 ? ' after:' + Math.floor(Number(sinceMs) / 1000) : '';
  if (await viaScript()) { const n = Number((await script({ op: 'count', q: SQ.unread + after })).n) || 0; return { n, more: n >= 200 }; }
  if (after) { const j = await gm('/messages', { query: { q: QUERIES.unread.q + after, includeSpamTrash: true, maxResults: 200 } }); const n = (j.messages || []).length; return { n, more: n >= 200 }; }
  let n = 0, pageToken;
  for (let i = 0; i < 4; i++) { const r = await listIds('unread', pageToken); n += r.ids.length; if (!r.next) return { n, more: false }; pageToken = r.next; }
  return { n, more: true };
}

const b64 = s => Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const header = (m, name) => (m.payload?.headers || []).find(h => h.name.toLowerCase() === name.toLowerCase())?.value || '';
function decodeWords(s) { // =?UTF-8?B?...?= etc. (Gmail usually decodes already)
  return String(s || '').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, cs, enc, txt) => {
    try {
      const buf = enc.toLowerCase() === 'b' ? Buffer.from(txt, 'base64') : Buffer.from(txt.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
      return new TextDecoder(cs.toLowerCase()).decode(buf);
    } catch { return txt; }
  });
}
function charsetOf(part) {
  const ct = (part.headers || []).find(h => h.name.toLowerCase() === 'content-type')?.value || '';
  return (/charset="?([^";]+)/i.exec(ct)?.[1] || 'utf-8').toLowerCase();
}
function decodeText(part) {
  const buf = b64(part.body?.data);
  try { return new TextDecoder(charsetOf(part)).decode(buf); } catch { return buf.toString('utf8'); }
}
export function htmlToText(html) {
  return String(html || '')
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n\s*\n+/g, '\n').trim();
}
// The text of a mail: plain text when there is one, otherwise the HTML as text.
// Quoted earlier messages ("On ... wrote:") are cut off.
export function bodyOf(payload) {
  let plain = '', html = '';
  const attachments = [];
  const walk = p => {
    if (!p) return;
    const mt = String(p.mimeType || '').toLowerCase();
    if (p.filename && (p.body?.attachmentId || p.body?.data)) {
      attachments.push({ name: p.filename, mime: mt, size: Number(p.body?.size) || 0, attachmentId: p.body?.attachmentId || null, data: p.body?.attachmentId ? null : p.body?.data || null });
      return;
    }
    if (mt === 'text/plain' && p.body?.data && !plain) plain = decodeText(p);
    else if (mt === 'text/html' && p.body?.data && !html) html = decodeText(p);
    for (const c of p.parts || []) walk(c);
  };
  walk(payload);
  let text = plain || htmlToText(html);
  text = text.replace(/\r/g, '');
  const cut = text.search(/\n(?:On .{5,200}wrote:|ב.{5,200}כתב(?:ה)?:|-----Original Message-----|________________________________)/);
  if (cut > 0) text = text.slice(0, cut);
  text = text.split('\n').filter(l => !/^\s*>/.test(l)).join('\n').trim();
  return { text, attachments };
}
export function senderName(from) {
  const s = decodeWords(from);
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>/.exec(s);
  return { name: (m?.[1] || '').trim() || (m?.[2] || s).split('@')[0], address: (m?.[2] || s).trim() };
}
export function cutQuoted(text) {
  let t = String(text || '').replace(/\r/g, '');
  const cut = t.search(/\n(?:On .{5,200}wrote:|ב.{5,200}כתב(?:ה)?:|-----Original Message-----|________________________________)/);
  if (cut > 0) t = t.slice(0, cut);
  return t.split('\n').filter(l => !/^\s*>/.test(l)).join('\n').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}
export async function getMessage(id) {
  if (await viaScript()) {
    const j = await script({ op: 'get', id, html: true });
    return { id, threadId: j.threadId, labels: [], unread: !!j.unread, spam: !!j.spam, from: senderName(j.from), to: j.to || '', replyTo: j.replyTo || '',
      subject: j.subject || '', date: Number(j.date) || Date.now(), messageId: '', references: '', snippet: '', text: cutQuoted(j.text),
      attachments: (j.atts || []).map(a => ({ name: a.name || 'קובץ', mime: a.mime || '', size: a.size || 0, index: a.index })), links: mailLinks(j.text, j.html) };
  }
  const m = await gm('/messages/' + id, { query: { format: 'full' } });
  const { text, attachments } = bodyOf(m.payload);
  return {
    id, threadId: m.threadId, labels: m.labelIds || [], unread: (m.labelIds || []).includes('UNREAD'), spam: (m.labelIds || []).includes('SPAM'),
    from: senderName(header(m, 'From')), to: decodeWords(header(m, 'To')), replyTo: header(m, 'Reply-To'),
    subject: decodeWords(header(m, 'Subject')), date: Number(m.internalDate) || Date.parse(header(m, 'Date')) || Date.now(),
    messageId: header(m, 'Message-ID') || header(m, 'Message-Id'), references: header(m, 'References'),
    snippet: m.snippet || '', text, attachments,
  };
}
// 9.12: files sent as Google Drive links count as attachments too.
export function driveLinks(text) {
  const ids = [...new Set([...String(text || '').matchAll(/https?:\/\/(?:drive|docs)\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=|(?:document|spreadsheets|presentation)\/d\/)([\w-]{20,})/g)].map(m => m[1]))];
  return ids.slice(0, 5).map(driveId => ({ name: 'קובץ מגוגל דרייב', mime: '', size: 0, driveId }));
}
export async function attachmentBytes(msgId, a) {
  if (a.driveId) {
    // 10.12 speed: a file shared by link comes straight from Google (many times
    // faster than through the script, which sends it as text); his private
    // files, and Google Docs, through the script.
    if (!/google-apps|folder/.test(a.mime || '')) {
      const r = await publicDrive(a.driveId, true).catch(() => null);
      if (r && r.bytes.length > 1000) { if (!a.name || /^קובץ מגוגל/.test(a.name)) a.name = r.name; if (!a.mime || a.mime === 'application/octet-stream') a.mime = r.mime; return r.bytes; }
    }
    const j = await script({ op: 'dfile', fid: a.driveId }); a.name = j.name || a.name; a.mime = j.mime || ''; return Buffer.from(String(j.data || ''), 'base64');
  }
  if (await viaScript()) return Buffer.from(String((await script({ op: 'att', id: msgId, index: a.index })).data || ''), 'base64');
  if (a.data) return b64(a.data);
  const j = await gm('/messages/' + msgId + '/attachments/' + a.attachmentId);
  return b64(j.data);
}
export const markRead = async id => (await viaScript()) ? script({ op: 'read', id }) : gm('/messages/' + id + '/modify', { method: 'POST', body: { removeLabelIds: ['UNREAD'] } });
export const trash = async id => (await viaScript()) ? script({ op: 'trash', id }) : gm('/messages/' + id + '/trash', { method: 'POST' });
export const setSpam = async (id, on) => (await viaScript()) ? script({ op: 'spam', id, on: !!on }) : gm('/messages/' + id + '/modify', { method: 'POST', body: on ? { addLabelIds: ['SPAM'], removeLabelIds: ['INBOX'] } : { addLabelIds: ['INBOX'], removeLabelIds: ['SPAM'] } });

const encWord = s => /^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + Buffer.from(s, 'utf8').toString('base64') + '?=';
export function buildRaw({ to, subject, text, inReplyTo, references }) {
  const lines = [
    'To: ' + to, 'Subject: ' + encWord(subject || ''), 'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64',
    ...(inReplyTo ? ['In-Reply-To: ' + inReplyTo, 'References: ' + [references, inReplyTo].filter(Boolean).join(' ')] : []),
    '', Buffer.from(String(text || ''), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'),
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function send({ to, subject, text, reply }) {
  if (await viaScript()) return script({ op: 'send', id: reply?.id || null, to, subject, text });
  const raw = buildRaw({ to, subject, text, inReplyTo: reply?.messageId, references: reply?.references });
  return gm('/messages/send', { method: 'POST', body: { raw, ...(reply?.threadId ? { threadId: reply.threadId } : {}) } });
}
// People who wrote to him lately (for a new mail: choose by number).
export async function recentSenders(limit = 9) {
  const { ids } = await listIds('all');
  const out = [], seen = new Set([OWNER_GMAIL]);
  if (await viaScript()) {
    for (const id of ids.slice(0, 25)) {
      const f = (await getMessage(id)).from, a = f.address.toLowerCase();
      if (!a.includes('@') || seen.has(a) || /no-?reply|mailer-daemon|notification/i.test(a)) continue;
      seen.add(a); out.push(f); if (out.length >= limit) break;
    }
    return out;
  }
  for (const id of ids.slice(0, 40)) {
    const m = await gm('/messages/' + id, { query: { format: 'metadata', metadataHeaders: 'From' } });
    const f = senderName(header(m, 'From'));
    const a = f.address.toLowerCase();
    if (!a.includes('@') || seen.has(a) || /no-?reply|mailer-daemon|notification/i.test(a)) continue;
    seen.add(a); out.push(f);
    if (out.length >= limit) break;
  }
  return out;
}

// ---- 9.12 (owner): more for extension 13 ----
export const markUnread = async id => script({ op: 'unread', id });
export const forward = async (id, to) => script({ op: 'forward', id, to });
export async function threadMessage(tid) { return String((await script({ op: 'thread', tid })).id || ''); }
let contactsCache = null;
// His saved Google contacts (name, emails, phones), kept 10 minutes.
export async function contacts() {
  if (contactsCache && contactsCache.at > Date.now() - 10 * 60e3) return contactsCache.list;
  const j = await script({ op: 'contacts' });
  const list = (j.contacts || []).filter(c => c.name || (c.emails || []).length).map(c => ({ name: String(c.name || c.emails[0] || ''), emails: c.emails || [], phones: c.phones || [] }));
  list.sort((a, b) => a.name.localeCompare(b.name, 'he'));
  contactsCache = { at: Date.now(), list };
  return list;
}
const norm = s => String(s || '').normalize('NFD').replace(/[\u0591-\u05C7]/g, '').toLowerCase().replace(/[^\p{L}\p{N}@. ]/gu, ' ').replace(/\s+/g, ' ').trim();
// Contacts that fit a spoken or typed name (best first).
export function matchContacts(list, query, max = 6) {
  const q = norm(query); if (!q) return [];
  const words = q.split(' ');
  return list.map(c => {
    const n = norm(c.name + ' ' + c.emails.join(' '));
    let score = n.includes(q) ? 100 : 0;
    for (const w of words) if (w.length > 1 && n.includes(w)) score += 10;
    if (n.startsWith(q)) score += 5;
    return { c, score };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, max).map(x => x.c);
}
// A mail address said aloud ("david שטרודל gmail נקודה com") as an address.
export function spokenEmail(text) {
  const W = { 'שטרודל': '@', 'כרוכית': '@', 'at': '@', 'אט': '@', 'נקודה': '.', 'דוט': '.', 'dot': '.', 'point': '.', 'מקף': '-', 'dash': '-', 'underscore': '_',
    'קום': 'com', 'נט': 'net', 'אורג': 'org', 'גימייל': 'gmail', "ג'ימייל": 'gmail', 'ג׳ימייל': 'gmail', 'גמייל': 'gmail', 'יאהו': 'yahoo', 'הוטמייל': 'hotmail', 'אאוטלוק': 'outlook', 'וואלה': 'walla' };
  const t = String(text || '').toLowerCase().replace(/קו תחתון/g, ' underscore ').replace(/[,]/g, ' ').split(/\s+/).filter(Boolean)
    .map(w => w.replace(/[.?!]+$/, '')).map(w => W[w] ?? w).join('').replace(/\.+$/, '');
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(t) ? t : '';
}
// Links in a mail: Google Drive files, other Gmail mails, any web page.
export function linksOf(text) {
  const out = [], seen = new Set();
  const t = String(text || '');
  for (const m of t.matchAll(/https?:\/\/[^\s<>"'\])]+/g)) {
    const url = m[0].replace(/[.,;:!?]+$/, '');
    if (seen.has(url) || /unsubscribe|\/track|click\.|list-manage|\.(png|gif)(\?|$)/i.test(url)) continue;
    seen.add(url);
    const before = t.slice(Math.max(0, m.index - 80), m.index).replace(/https?:\/\/\S+/g, ' ').split('\n').pop().replace(/[<\[(:]+\s*$/, '').trim().split(/\s+/).slice(-6).join(' ');
    const drive = /https?:\/\/(?:drive|docs)\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=|(?:document|spreadsheets|presentation)\/d\/)([\w-]{20,})/.exec(url)?.[1];
    const gmail = /mail\.google\.com\/mail\/[^#]*#[^/]+\/([0-9a-f]{16})\b/i.exec(url)?.[1];
    let host = ''; try { host = new URL(url).hostname.replace(/^www\./, ''); } catch {}
    out.push({ url, label: before, kind: drive ? 'drive' : gmail ? 'gmail' : 'web', driveId: drive || null, threadId: gmail || null, host });
    if (out.length >= 20) break;
  }
  return out;
}
// A Drive file anyone with the link can open (Docs / Sheets / Slides come as PDF).
async function publicDrive(id, fileOnly = false) {
  const tries = ['https://drive.google.com/uc?export=download&id=' + id, ...(fileOnly ? [] : ['https://docs.google.com/document/d/' + id + '/export?format=pdf',
    'https://docs.google.com/spreadsheets/d/' + id + '/export?format=pdf', 'https://docs.google.com/presentation/d/' + id + '/export/pdf'])];
  for (const url of tries) {
    try {
      let r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(60000) });
      let type = String(r.headers.get('content-type') || '');
      if (r.ok && /text\/html/.test(type)) { // the "too big to scan" page: its confirm link
        const html = await r.text(); const m = /href="(\/uc\?export=download[^"]+)"|action="([^"]+)"/.exec(html);
        if (!m) continue;
        r = await fetch(m[1] ? 'https://drive.google.com' + m[1].replace(/&amp;/g, '&') : m[2].replace(/&amp;/g, '&') + '&id=' + id + '&confirm=t', { redirect: 'follow', signal: AbortSignal.timeout(120000) });
        type = String(r.headers.get('content-type') || '');
        if (/text\/html/.test(type)) continue;
      }
      if (!r.ok) continue;
      const name = decodeURIComponent(/filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(r.headers.get('content-disposition') || '')?.[1] || 'קובץ מגוגל דרייב');
      return { bytes: Buffer.from(await r.arrayBuffer()), name, mime: type.split(';')[0] };
    } catch {}
  }
  return null;
}


// ---- his own Google Drive (through the script) ----
const driveCache = new Map(); // short cache so paging back and forth is instant
async function driveOp(body, ttl = 120e3) {
  const k = JSON.stringify(body); const hit = driveCache.get(k);
  if (hit && Date.now() - hit.at < ttl) return hit.v;
  const v = await script(body); if (v && v.error) throw new Error('Drive: ' + v.error);
  driveCache.set(k, { at: Date.now(), v }); if (driveCache.size > 60) driveCache.delete(driveCache.keys().next().value);
  return v;
}
const fileItem = f => ({ id: String(f.id), name: String(f.name || 'קובץ'), mime: String(f.mime || ''), size: Number(f.size) || 0, at: Number(f.t) || 0, folder: !!f.folder });
export async function driveList(folderId = '') {
  const j = await driveOp({ op: 'dlist', fid: folderId || undefined });
  return { name: String(j.name || ''), items: [...(j.folders || []).map(x => fileItem({ ...x, folder: 1 })), ...(j.files || []).map(fileItem)] };
}
// 10.12: the whole phrase first; when it finds little, every word on its own
// (a spoken search often has a word more or less), best matches first.
export async function driveSearch(q) {
  q = String(q || '').replace(/[^\p{L}\p{N}\s'"-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  const one = async p => { const j = await driveOp({ op: 'dsearch', q: p }); return [...(j.folders || []).map(x => fileItem({ ...x, folder: 1 })), ...(j.files || []).map(fileItem)]; };
  const all = await one(q);
  const words = q.split(' ').filter(w => w.length > 1).sort((a, b) => b.length - a.length).slice(0, 4);
  if (all.length >= 3 || words.length < 2) return all;
  const seen = new Map(all.map(f => [f.id, { f, n: 99 }]));
  for (const list of await Promise.all(words.map(w => one(w).catch(() => []))))
    for (const f of list) { const e = seen.get(f.id); if (e) e.n++; else seen.set(f.id, { f, n: 1 }); }
  return [...seen.values()].sort((a, b) => b.n - a.n || b.f.at - a.f.at).map(e => e.f).slice(0, 60);
}
// Mail search: all the words; when nothing has them all, any of them.
export async function searchMails(q) {
  const clean = String(q || '').replace(/["\\{}()]/g, ' ').replace(/\s+/g, ' ').trim();
  const base = ' -in:trash -in:drafts';
  const first = await listIds({ name: '', q: clean + base });
  const words = clean.split(' ').filter(w => w.length > 1);
  if (first.ids.length || words.length < 2) return { q: clean + base, ids: first.ids, any: false };
  const q2 = '{' + words.join(' ') + '}' + base;
  return { q: q2, ids: (await listIds({ name: '', q: q2 })).ids, any: true };
}
export async function driveRecent() { return ((await driveOp({ op: 'drecent', days: 90, max: 60 }, 60e3)).files || []).map(fileItem); }
export async function driveReady() { try { await driveOp({ op: 'dlist' }, 30e3); return true; } catch { return false; } }


// ---- 10.12: every link of a mail, also the ones behind pictures ----
// A newsletter's pictures are links (often through a click-counting address
// that leads on to the real file, many times a private Drive file). The HTML
// gives them all, in order, with the words or the picture's name on them.
const SKIP = /unsubscribe|optout|opt-out|manage.?preferences|view.?in.?browser|\.(png|gif|jpe?g)(\?|$)/i;
function linkItem(url, label, image) {
  url = String(url || '').replace(/&amp;/g, '&').trim();
  const inner = (() => { try { const u = new URL(url); for (const v of u.searchParams.values()) if (/^https?:\/\//.test(v)) return v; } catch {} return ''; })();
  const drive = DRIVE_ID(url) || DRIVE_ID(inner);
  const gmail = /mail\.google\.com\/mail\/[^#]*#[^/]+\/([0-9a-f]{16})\b/i.exec(url)?.[1];
  let host = ''; try { host = new URL(inner || url).hostname.replace(/^www\./, ''); } catch {}
  return { url, label: String(label || '').replace(/\s+/g, ' ').trim().slice(0, 120), image: !!image, kind: drive ? 'drive' : gmail ? 'gmail' : 'web', driveId: drive || null, threadId: gmail || null, host };
}
function DRIVE_ID(url) { return /https?:\/\/(?:drive|docs)\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=|(?:document|spreadsheets|presentation|forms)\/d\/|drive\/(?:u\/\d+\/)?folders\/)([\w-]{20,})/.exec(String(url || ''))?.[1] || null; }
export function mailLinks(text, html) {
  const out = [], seen = new Set();
  const add = l => { const k = l.driveId || l.url; if (!/^https?:/i.test(l.url) || SKIP.test(l.url) && !l.driveId || seen.has(k)) return; seen.add(k); out.push(l); };
  for (const m of String(html || '').matchAll(/<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const inner = m[2], img = /<img\b/i.test(inner);
    let label = htmlToText(inner).trim();
    if (!label && img) label = htmlToText(/\balt\s*=\s*["']([^"']*)["']/i.exec(inner)?.[1] || /\btitle\s*=\s*["']([^"']*)["']/i.exec(inner)?.[1] || '').replace(/\.(jpe?g|png|gif|webp|bmp)$/i, '').replace(/^image$/i, '').trim();
    add(linkItem(m[1], label, img));
    if (out.length >= 60) return out;
  }
  for (const l of linksOf(text)) { add(linkItem(l.url, l.label)); if (out.length >= 60) break; }
  return out;
}
// Where a click-counting address really leads (only the first few hops).
export async function resolveLink(url) {
  let u = url;
  for (let i = 0; i < 6; i++) {
    if (DRIVE_ID(u)) return u;
    let r;
    try { r = await fetch(u, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(12000), headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131 Safari/537.36' } }); } catch { return u; }
    const loc = r.headers.get('location');
    try { r.body?.cancel?.(); } catch {}
    if (!(r.status >= 300 && r.status < 400 && loc)) return u;
    u = new URL(loc, u).toString();
  }
  return u;
}
export const driveIdOf = DRIVE_ID;
// Names of Drive files (for the links menu), cached.
const metaCache = new Map();
export async function driveMeta(ids) {
  const want = [...new Set(ids)].filter(id => id && !metaCache.has(id)).slice(0, 40);
  if (want.length) {
    try { for (const f of (await script({ op: 'dmeta', ids: want })).files || []) metaCache.set(f.id, f.error ? null : { name: String(f.name || ''), mime: String(f.mime || ''), size: Number(f.size) || 0 }); } catch {}
  }
  return Object.fromEntries(ids.map(id => [id, metaCache.get(id) || null]));
}
export function clearDriveCache() { driveCache.clear(); metaCache.clear(); }
