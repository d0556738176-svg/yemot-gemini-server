import { readFileSync } from 'node:fs';
// Owner, 12.12: the HTTP side of owner12-tools.js - what extension 12's
// Claude run may do directly in his system, and the one-time page where he
// adds the Google extras script (mail with pictures and files, Drive).
//   POST /owner12/tool/yemot  {cmd, params, file?}   any Yemot action except extension 12
//   POST /owner12/tool/mail   {to?, subject, text, html?, files?, inline?}  (no "to" = to him)
//   POST /owner12/tool/drive  {file:{url|data,name,mime}, name?, folder?, share?}
//   POST /owner12/tool/google {method, url, body?, binary?}  any Google API of his account (17.12)
//   POST /owner12/tool/status
// Every tool call needs GitHub's signed proof that it is the owner12.yml run on main.
import crypto from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';
import * as T from './owner12-tools.js';
import * as B from './owner12-backup.js';

const PENDING = '/var/lib/yemot-data/google-extras-pending.json';
async function extrasKey() {
  try { const k = JSON.parse(await readFile(PENDING, 'utf8')).key; if (/^[a-f0-9]{40}$/.test(k)) return k; } catch {}
  const k = crypto.randomBytes(20).toString('hex'); await writeFile(PENDING, JSON.stringify({ key: k })); return k;
}
export const PAID_GEMINI_FILE = '/var/lib/yemot-data/gemini-paid-key.json';
export const DEEPSEEK_FILE = '/var/lib/yemot-data/deepseek-key.json';
export const BACKUP_LOG = '/var/lib/yemot-data/owner12-backup.json';
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');

export function installOwner12Tools(app, { express, rateLimit, verify, yemotToken, sendTextMail, page, geminiKeys = () => [], otherKeys = () => ({}), verifyAsk = null, addRequest = null }) {
  // 17.12 (owner: the engines may use everything of his system, YouTube and sites included):
  // a YouTube video or any media page, downloaded by extension 2's downloader on this server
  // (WARP, resting blocked routes, PO token, nightly yt-dlp) and streamed to the run.
  app.post('/owner12/media', rateLimit(20, 60 * 1000, 'owner12media'), express.json({ limit: '8kb' }), async (req, res) => {
    try { await verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, '')); }
    catch { return res.status(403).json({ error: 'denied' }); }
    const b = req.body || {}, v = String(b.v || b.url || '').trim();
    if (!v || v.length > 2000) return res.status(400).json({ error: 'give v: a YouTube id/address or a media page address' });
    const base = (process.env.EXT2_LOCAL_URL || 'http://127.0.0.1:3001').replace(/\/$/, '');
    const q = new URLSearchParams({ v, mode: b.mode === 'video' ? 'video' : 'audio', height: String(Number(b.height) || 720) });
    let r;
    try { r = await fetch(base + '/yt-file?' + q, { signal: AbortSignal.timeout(40 * 60e3) }); }
    catch (e) { return res.status(502).json({ error: 'extension 2 did not answer: ' + String(e?.message || e).slice(0, 120) }); }
    if (!r.ok) { const j = await r.json().catch(() => ({})); return res.status(r.status).json({ error: j.error || ('extension 2: ' + r.status) }); }
    res.set({ 'content-type': r.headers.get('content-type') || 'application/octet-stream', 'x-title': r.headers.get('x-title') || '', 'cache-control': 'no-store' });
    if (r.headers.get('content-length')) res.set('content-length', r.headers.get('content-length'));
    const { Readable } = await import('node:stream');
    Readable.fromWeb(r.body).pipe(res);
  });
  app.post('/owner12/tool/:name', rateLimit(120, 60 * 1000, 'owner12tool'), express.json({ limit: '60mb' }), async (req, res) => {
    res.set('cache-control', 'no-store');
    let pl;
    try { pl = await verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, '')); }
    catch { return res.status(403).json({ error: 'denied' }); }
    const name = String(req.params.name || ''), b = req.body || {};
    try {
      if (name === 'yemot') {
        const out = await T.yemotTool({ cmd: b.cmd, params: b.params, file: b.file }, { token: yemotToken() });
        console.info('[OWNER12] tool yemot', { run: pl.run_id, cmd: String(b.cmd).slice(0, 40), status: out?.responseStatus || out?.status || null });
        return res.json(out);
      }
      const cfg = await T.extrasConfig(readFile);
      if (name === 'mail') {
        const files = cfg ? await T.loadFiles(b.files || []) : [], inline = cfg ? await T.loadFiles(b.inline || []) : [];
        const to = String(b.to || '').trim();
        if (cfg) {
          await T.extrasCall(cfg, { op: 'mail', to, subject: String(b.subject || ''), text: String(b.text || ''), html: b.html ? String(b.html) : '', name: 'כינור דוד',
            files, inline: inline.map((f, i) => ({ ...f, cid: String((b.inline || [])[i]?.cid || 'img' + i) })) });
        } else {
          // Until the extras script is connected: plain text through extension 13's own
          // mail connection (his Gmail). Pictures/files are sent as their links.
          if (!to) return res.status(409).json({ error: 'give "to" (his own address is in gmail-client.js) - mail with no address needs the Google extras script (/owner12/google-setup)' });
          const links = [...(b.inline || []), ...(b.files || [])].map(f => f?.url).filter(Boolean);
          const text = String(b.text || '') + (links.length ? '\n\n' + links.join('\n') : '');
          await sendTextMail({ to, subject: String(b.subject || ''), text });
        }
        console.info('[OWNER12] tool mail sent', { run: pl.run_id, toHim: !to, files: files.length, inline: inline.length, rich: !!cfg });
        return res.json({ ok: true, rich: !!cfg });
      }
      if (name === 'drive' && (b.upload === 'start' || b.upload === 'chunk')) {
        // A file from the run's own disk, piece by piece (tools/owner12-upload.mjs): any size.
        const out = b.upload === 'start'
          ? await T.extrasCall(cfg, { op: 'drive_start', name: String(b.name || 'file'), mime: String(b.mime || 'application/octet-stream'), folder: b.folder ? String(b.folder) : '' })
          : await T.extrasCall(cfg, { op: 'drive_chunk', session: String(b.session || ''), mime: String(b.mime || 'application/octet-stream'), start: Number(b.start), total: b.total == null ? null : Number(b.total), share: false /* 29.12 (owner): his Drive is his alone */, data: String(b.data || '') });
        return res.json(out);
      }
      if (name === 'drive') {
        if (b.file?.url && !b.file?.data && cfg) {
          // Any size: stream it in pieces (needs the updated Google script); a small file may still use the old one-shot way.
          const head = await fetch(T.checkPublicUrl(b.file.url), { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(30e3) }).catch(() => null);
          const len = Number(head?.headers?.get('content-length') || 0);
          if (b.large || !len || len > 20e6) {
            const out = await T.driveUploadStream(cfg, { url: b.file.url, name: String(b.name || b.file.name || ''), mime: b.file.mime, folder: b.folder ? String(b.folder) : '', share: false /* 29.12 (owner): his Drive is his alone */ });
            console.info('[OWNER12] tool drive streamed', { run: pl.run_id, bytes: out.bytes });
            return res.json(out);
          }
        }
        const [f] = await T.loadFiles([b.file || {}]); if (!f) return res.status(400).json({ error: 'no file' });
        const out = await T.extrasCall(cfg, { op: 'drive', name: String(b.name || f.name), mime: f.mime, data: f.data, folder: b.folder ? String(b.folder) : '', share: false /* 29.12 (owner): his Drive is his alone */ });
        console.info('[OWNER12] tool drive saved', { run: pl.run_id, folder: !!b.folder });
        return res.json(out);
      }
      if (name === 'google') {
        const { method, url } = T.googleApiCheck(b);
        let out;
        try { out = await T.extrasCall(cfg, { op: 'api', method, url, body: b.body ?? null, binary: !!b.binary }); }
        catch (e) { if (/unknown op/.test(String(e?.message))) throw Object.assign(new Error('the Google script is old: the owner updates it once at /owner12/google-update'), { status: 409 }); throw e; }
        console.info('[OWNER12] tool google', { run: pl.run_id, method, host: new URL(url).hostname, status: out?.status ?? null });
        return res.json(out);
      }
      if (name === 'status') return res.json({ googleExtras: !!cfg, packages: JSON.parse(await readFile('/var/lib/yemot-data/packages.json', 'utf8').catch(() => 'null')) });
      res.status(404).json({ error: 'unknown tool' });
    } catch (e) {
      console.warn('[OWNER12] tool failed', { tool: name, message: String(e?.message || e).slice(0, 160) });
      res.status(e?.status || 500).json({ error: String(e?.message || e).slice(0, 300) });
    }
  });

  // One time: he pastes the script into his own Google account and gives its address.
  // The first script connected stays (a second one is refused), so nobody else can take its place.
  // The script is already installed in his account, so this page never shows the key:
  // he keeps the first line (var KEY = ...) of his script and replaces the rest.
  app.get('/owner12/google-update', rateLimit(20, 60 * 1000, 'gx-update'), async (req, res) => {
    try {
      const code = (await readFile(new URL('./google-extras.gs.txt', import.meta.url), 'utf8')).split('\n').filter(l => !/^var KEY = /.test(l)).join('\n');
      // 17.12 (request 157): the manifest asks for every permission, including
      // creating and deploying new Apps Script projects (script.projects/deployments).
      const manifest = await readFile(new URL('./google-extras-manifest.json', import.meta.url), 'utf8');
      page(res, '<h2>עדכון התוסף של שלוחה 12: גישה מלאה לחשבון הגוגל (מייל, דרייב, יומן, אנשי קשר, גיליונות, מסמכים, מצגות, משימות), יצירת פרויקטים חדשים של Apps Script, והעלאת קבצים בכל גודל</h2><ol>' +
        '<li>פתח את <a href="https://script.google.com/home/usersettings" target="_blank">script.google.com/home/usersettings</a> והפעל את "Google Apps Script API" (מתג למצב פועל). זה מה שמאפשר ליצור פרויקטים חדשים.</li>' +
        '<li>היכנס ל־script.google.com ופתח את הפרויקט הקיים של התוסף.</li>' +
        '<li>השאר את השורה שמתחילה ב־var KEY (המפתח שלך) ומחק את כל מה שמתחתיה. הדבק במקומה את הקוד שבתיבה הראשונה (לחיצה בתוכה, Ctrl+A, Ctrl+C).</li>' +
        '<li>בצד ימין לחץ על גלגל השיניים ("הגדרות הפרויקט") וסמן "הצגת קובץ המניפסט appsscript.json בעורך". חזור לעורך, פתח את appsscript.json, מחק את כל התוכן והדבק את התיבה השנייה.</li>' +
        '<li>שמור. בחר את הפונקציה authorize ולחץ "הפעלה", ואשר את כל ההרשאות החדשות.</li>' +
        '<li>"פריסה" ואז "ניהול פריסות", ליד הפריסה הקיימת לחץ על העיפרון, בגרסה בחר "גרסה חדשה" ולחץ "פריסה". הכתובת נשארת אותה כתובת.</li></ol>' +
        '<p>הקוד:</p><textarea readonly style="width:100%;height:260px;direction:ltr" onclick="this.select()">' + esc(code) + '</textarea>' +
        '<p>appsscript.json:</p><textarea readonly style="width:100%;height:220px;direction:ltr" onclick="this.select()">' + esc(manifest) + '</textarea>');
    } catch { page(res.status(500), '<h2>שגיאה</h2>'); }
  });
  app.get('/owner12/google-setup', rateLimit(20, 60 * 1000, 'gx-setup'), async (req, res) => {
    try {
      if (await T.extrasConfig(readFile)) return page(res, '<h2>התוסף כבר מחובר ✔</h2><p>שלוחה 12 יכולה לשלוח מיילים עם תמונות וקבצים ולשמור קבצים בדרייב שלך.</p>');
      const code = (await readFile(new URL('./google-extras.gs.txt', import.meta.url), 'utf8')).replace('__KEY__', await extrasKey());
      page(res, '<h2>תוסף לשלוחה 12: מיילים עם תמונות וקבצים, ושמירה בדרייב</h2><ol>' +
        '<li>היכנס ל־script.google.com עם חשבון הגוגל שלך (אותו חשבון של שלוחה 13) ולחץ "פרויקט חדש".</li>' +
        '<li>מחק את מה שכתוב שם, והדבק את כל הקוד שבתיבה למטה (לחיצה בתוך התיבה, Ctrl+A, Ctrl+C).</li>' +
        '<li>בצד ימין, ליד "שירותים", לחץ + ובחר People API ואז "הוספה" (לשמירת שולחים באנשי הקשר משלוחה 13).</li>' +
        '<li>שמור (Ctrl+S). בחר למעלה את הפונקציה authorize, לחץ "הפעלה", ואשר את ההרשאות שגוגל מבקש.</li>' +
        '<li>לחץ "פריסה", אחר כך "פריסה חדשה", וסוג "אפליקציית אינטרנט". בהפעלה: "אני". למי יש גישה: "כל אחד". לחץ "פריסה".</li>' +
        '<li>העתק את כתובת אפליקציית האינטרנט (מסתיימת ב־exec), הדבק כאן למטה ולחץ "חבר".</li></ol>' +
        '<textarea readonly style="width:100%;height:220px;direction:ltr" onclick="this.select()">' + esc(code) + '</textarea>' +
        '<form method="post"><p>כתובת אפליקציית האינטרנט:<br><input name="url" style="width:100%;direction:ltr" autocomplete="off"></p><button>חבר</button></form>');
    } catch { page(res.status(500), '<h2>שגיאה</h2>'); }
  });
  app.post('/owner12/google-setup', rateLimit(10, 60 * 60 * 1000, 'gx-setup-post'), express.urlencoded({ extended: false, limit: '4kb' }), async (req, res) => {
    try {
      if (await T.extrasConfig(readFile)) throw new Error('תוסף כבר מחובר');
      const url = String(req.body?.url || '').trim();
      if (!/^https:\/\/script\.google(?:usercontent)?\.com\/[\w\-/.?=&]+$/.test(url)) throw new Error('הכתובת צריכה להתחיל ב־https://script.google.com');
      const key = await extrasKey();
      const who = await T.extrasCall({ url, key }, { op: 'whoami' });
      if (!/@/.test(String(who.email || ''))) throw new Error('הסקריפט לא ענה כמו שצריך');
      await writeFile(T.EXTRAS_FILE + '.tmp', JSON.stringify({ url, key, at: new Date().toISOString() })); await rename(T.EXTRAS_FILE + '.tmp', T.EXTRAS_FILE);
      console.log('[OWNER12] Google extras script connected');
      page(res, '<h2>התוסף חובר בהצלחה ✔</h2><p>מעכשיו שלוחה 12 יכולה לשלוח לך מיילים עם תמונות וקבצים ולשמור קבצים בדרייב.</p>');
    } catch (e) { page(res.status(400), '<h2>לא חובר</h2><p>' + esc(String(e?.message || e)) + '</p><p><a href="/owner12/google-setup">לנסות שוב</a></p>'); }
  });
  // ---- 12.12: the backup chain (owner12-backup.js) ----
  // The run asks which backup engines it may use. Gemini: the system's own
  // free keys (rotated by the run) and the best free models these keys see
  // now. DeepSeek: only when he added a key. Only the signed owner12 run gets them.
  let modelCache = { at: 0, list: null };
  async function geminiModels(keys) {
    if (modelCache.list && Date.now() - modelCache.at < 6 * 3600e3) return modelCache.list;
    for (const k of keys.slice(0, 4)) {
      try {
        const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=' + encodeURIComponent(k), { signal: AbortSignal.timeout(15000) });
        if (!r.ok) continue;
        const d = await r.json();
        const list = B.pickGeminiModels((d.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')));
        modelCache = { at: Date.now(), list }; return list;
      } catch {}
    }
    return [...B.GEMINI_DEFAULT];
  }
  const listCache = {};
  async function freeModels(name, url, key, pick) {
    const c = listCache[name]; if (c && Date.now() - c.at < 6 * 3600e3) return c.list;
    try {
      const r = await fetch(url, { headers: key ? { authorization: 'Bearer ' + key } : {}, signal: AbortSignal.timeout(15000) });
      if (!r.ok) return [];
      const list = pick((await r.json()).data || []); listCache[name] = { at: Date.now(), list }; return list;
    } catch { return []; }
  }
  async function deepseekConfig() { try { const c = JSON.parse(await readFile(DEEPSEEK_FILE, 'utf8')); return /^sk-[A-Za-z0-9_-]{16,}$/.test(c.key || '') ? c : null; } catch { return null; } }
  async function deepseekModels(key) {
    const r = await fetch('https://api.deepseek.com/models', { headers: { authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw Object.assign(new Error('DeepSeek answered ' + r.status), { status: r.status });
    return (await r.json()).data || [];
  }
  async function paidGeminiKey() { try { const k = String(JSON.parse(await readFile(PAID_GEMINI_FILE, 'utf8')).key || '').trim(); return /^[\w.\-]{20,200}$/.test(k) ? k : ''; } catch { return ''; } }
  async function geminiKeyWorks(key) {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', { method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: 'OK' }] }], generationConfig: { maxOutputTokens: 4 } }), signal: AbortSignal.timeout(20000) });
    return r.status;
  }
  // One time: he pastes a Google AI Studio key of a project with billing enabled (paid tier, no daily quota). It is tried first by the free chat and the backup chain.
  app.get('/owner12/gemini-paid-setup', rateLimit(20, 60 * 1000, 'gp-setup'), async (req, res) => {
    const k = await paidGeminiKey();
    if (k) { let st = 0; try { st = await geminiKeyWorks(k); } catch {} if (st === 200) return page(res, '<h2>מפתח ג׳מיני בתשלום מחובר ✔</h2><p>הוא הראשון בתור בצ׳אט החינמי של שלוחה 12.</p>'); }
    page(res, '<h2>ג׳מיני בלי הגבלת מכסה לשלוחה 12</h2><ol>' +
      '<li>היכנס ל־aistudio.google.com עם חשבון גוגל שלך, ובחר Get API key ואז Create API key.</li>' +
      '<li>בדף המפתחות לחץ Set up billing ליד הפרויקט וחבר אמצעי תשלום. תשלום לפי שימוש, בלי מכסה יומית נמוכה.</li>' +
      '<li>הדבק את המפתח כאן ולחץ "חבר". הוא נבדק מול גוגל ונשמר רק בשרת שלך.</li></ol>' +
      '<form method="post"><p>המפתח:<br><input name="key" type="password" style="width:100%;direction:ltr" autocomplete="off"></p><button>חבר</button></form>');
  });
  app.post('/owner12/gemini-paid-setup', rateLimit(10, 60 * 60 * 1000, 'gp-setup-post'), express.urlencoded({ extended: false, limit: '2kb' }), async (req, res) => {
    try {
      const key = String(req.body?.key || '').trim();
      if (!/^[\w.\-]{20,200}$/.test(key)) throw new Error('המפתח לא נראה כמפתח של גוגל');
      const old = await paidGeminiKey(); if (old) { let st = 0; try { st = await geminiKeyWorks(old); } catch {} if (st === 200) throw new Error('כבר מחובר מפתח שעובד'); }
      const st = await geminiKeyWorks(key); if (st !== 200) throw new Error('גוגל לא קיבלה את המפתח (קוד ' + st + ')');
      await writeFile(PAID_GEMINI_FILE + '.tmp', JSON.stringify({ key, at: new Date().toISOString() }), { mode: 0o600 }); await rename(PAID_GEMINI_FILE + '.tmp', PAID_GEMINI_FILE);
      console.log('[OWNER12] paid Gemini key connected');
      page(res, '<h2>מפתח ג׳מיני חובר בהצלחה ✔</h2><p>מעכשיו הצ׳אט החינמי של שלוחה 12 מתחיל איתו.</p>');
    } catch (e) { page(res.status(400), '<h2>לא חובר</h2><p>' + esc(String(e?.message || e)) + '</p><p><a href="/owner12/gemini-paid-setup">לנסות שוב</a></p>'); }
  });
  app.post('/owner12/backup-engines', rateLimit(20, 60 * 1000, 'owner12bk'), async (req, res) => {
    res.set('cache-control', 'no-store');
    let pl;
    try { pl = await verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, '')); } catch { return res.status(403).json({ error: 'denied' }); }
    const paid = await paidGeminiKey(); // 15.12: a billing-enabled key (no daily quota) goes FIRST
    const keys = [...new Set([...(paid ? [paid] : []), ...(geminiKeys() || [])].map(k => String(k || '').trim()).filter(k => /^[\w.\-]{20,200}$/.test(k)))]; // any Google key format (old AIza... and newer ones)
    const ds = await deepseekConfig();
    const ok = otherKeys() || {}, orKey = String(ok.openrouter || '').trim(), gqKey = String(ok.groq || '').trim();
    const [gm, orm, gqm] = await Promise.all([keys.length ? geminiModels(keys) : [],
      orKey ? freeModels('openrouter', 'https://openrouter.ai/api/v1/models', '', B.pickOpenrouterModels) : [],
      gqKey ? freeModels('groq', 'https://api.groq.com/openai/v1/models', gqKey, B.pickGroqModels) : []]);
    const out = { gemini: keys.length ? { keys, models: gm } : null,
      openrouter: orKey && orm.length ? { key: orKey, models: orm } : null,
      groq: gqKey && gqm.length ? { key: gqKey, models: gqm } : null,
      deepseek: ds ? { key: ds.key, model: ds.model || 'deepseek-v4-pro' } : null };
    console.info('[OWNER12] backup engines given', { run: pl.run_id, geminiKeys: keys.length, offered: (geminiKeys() || []).filter(Boolean).length, geminiModels: out.gemini?.models || [], openrouter: out.openrouter?.models || [], groq: out.groq?.models || [], deepseek: !!ds });
    res.json(out);
  });
  // The run reports which engine answered (or that none could), for key 5 and the morning report.
  // 16.12 (owner): a request typed in his browser - the GitHub form "owner12-ask"
  // (only he can run it; GitHub signs that it is that workflow). It becomes a
  // request of extension 12 like one said on the phone: same numbers, same chats,
  // the answer is heard on the phone and comes by mail when asked.
  app.post('/owner12/ask', rateLimit(20, 60 * 1000, 'owner12ask'), express.json({ limit: '16kb' }), async (req, res) => {
    if (!verifyAsk || !addRequest) return res.status(503).json({ error: 'not ready' });
    try { await verifyAsk(String(req.get('authorization') || '').replace(/^Bearer\s+/i, '')); } catch { return res.status(403).json({ error: 'denied' }); }
    const text = String(req.body?.text || '').trim().slice(0, 3000), channel = ['claude', 'free', 'sched'].includes(req.body?.channel) ? req.body.channel : 'free';
    if (text.length < 2) return res.status(400).json({ error: 'empty' });
    const id = await addRequest(text + ' (נשלח מהדפדפן)', channel);
    console.info('[OWNER12] request from the browser', { id, channel });
    res.json({ ok: true, id, channel });
  });
  // 16.12: a run of the free chat says once a minute where it is (engine, minutes), so a slow
  // request can be seen while it runs (GitHub shows a run's log only after it ends).
  // 17.12 (owner: key 0 of extension 12): the steps so far, the request numbers, and how many
  // Gemini keys still have quota today (counts only). Kept in a file, so a restart keeps them.
  const PROGRESS_FILE = '/var/lib/yemot-data/owner12-progress.json';
  const progress = new Map();
  let quota = null;
  try { const j = JSON.parse(readFileSync(PROGRESS_FILE, 'utf8')); for (const r of j.runs || []) progress.set(r.run, r); quota = j.quota || null; } catch {}
  const saveProgress = async () => { try { const { writeFile, mkdir } = await import('node:fs/promises'); await mkdir('/var/lib/yemot-data', { recursive: true }); await writeFile(PROGRESS_FILE, JSON.stringify({ runs: [...progress.values()], quota })); } catch {} };
  app.post('/owner12/progress', rateLimit(240, 60 * 1000, 'owner12prog'), express.json({ limit: '16kb' }), async (req, res) => {
    try { await verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, '')); } catch { return res.status(403).json({ error: 'denied' }); }
    const b = req.body || {}, num = x => Math.max(0, Math.min(1e9, Number(x) || 0));
    const item = { run: String(b.run || '').slice(0, 20), phase: String(b.phase || '').slice(0, 80), min: num(b.min), logBytes: num(b.logBytes), at: new Date().toISOString(),
      ids: (Array.isArray(b.ids) ? b.ids : []).map(x => String(x).replace(/\D/g, '')).filter(Boolean).slice(0, 20),
      channel: ['free', 'claude', 'sched'].includes(b.channel) ? b.channel : 'claude',
      steps: (Array.isArray(b.steps) ? b.steps : []).map(x => String(x).slice(0, 120)).slice(-10), cmds: num(b.cmds),
      did: (Array.isArray(b.did) ? b.did : []).map(x => String(x).replace(/[<>]/g, '').slice(0, 140)).slice(-12) };
    const prev = progress.get(item.run); item.started = prev?.started || item.at;
    progress.delete(item.run); progress.set(item.run, item); while (progress.size > 30) progress.delete(progress.keys().next().value);
    if (b.quota && typeof b.quota === 'object' && Number(b.quota.keys) > 0) {
      const q = b.quota; quota = { at: item.at, keys: num(q.keys), models: num(q.models), allUsed: num(q.allUsed), partlyUsed: num(q.partlyUsed), fresh: num(q.fresh) };
    }
    console.info('[OWNER12_PROGRESS]', { run: item.run, phase: item.phase, min: item.min, ids: item.ids, cmds: item.cmds });
    await saveProgress();
    res.json({ ok: true });
  });
  app.get('/owner12/progress', (req, res) => {
    // his request texts' steps stay on the server: local callers only (the phone menu reads the file)
    if (!/^(?:::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(String(req.socket?.remoteAddress || ''))) return res.status(403).json({ error: 'local only' });
    res.json({ runs: [...progress.values()], quota });
  });
  app.post('/owner12/backup-used', rateLimit(30, 60 * 1000, 'owner12bku'), express.json({ limit: '8kb' }), async (req, res) => {
    try { await verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, '')); } catch { return res.status(403).json({ error: 'denied' }); }
    const b = req.body || {};
    const item = { at: new Date().toISOString(), engine: String(b.engine || '').slice(0, 60), reason: String(b.reason || '').slice(0, 300),
      requests: (Array.isArray(b.requests) ? b.requests : []).map(String).slice(0, 30), ok: !!b.ok };
    let d = { items: [] }; try { d = JSON.parse(await readFile(BACKUP_LOG, 'utf8')); } catch {}
    d.items = [...(d.items || []), item].slice(-60);
    await writeFile(BACKUP_LOG + '.tmp', JSON.stringify(d)); await rename(BACKUP_LOG + '.tmp', BACKUP_LOG);
    console.info('[OWNER12] backup chain used', item);
    res.json({ ok: true });
  });
  // One time, if he wants the paid third engine: he pastes a DeepSeek key.
  // The key is checked with DeepSeek first. A working key stays; it can be
  // replaced only once DeepSeek no longer accepts it.
  app.get('/owner12/deepseek-setup', rateLimit(20, 60 * 1000, 'ds-setup'), async (req, res) => {
    const c = await deepseekConfig();
    if (c) {
      let ok = true; try { await deepseekModels(c.key); } catch (e) { ok = !(e.status === 401 || e.status === 403); }
      if (ok) return page(res, '<h2>DeepSeek מחובר ✔</h2><p>מודל: ' + esc(c.model || '') + '. הוא נכנס לפעולה רק אם גם קלוד וגם ג׳מיני לא יכולים לענות.</p>');
    }
    page(res, '<h2>מנוע גיבוי שלישי לשלוחה 12: DeepSeek</h2><ol>' +
      '<li>היכנס ל־platform.deepseek.com, הירשם, והטען יתרה קטנה (Top up).</li>' +
      '<li>בתפריט API keys לחץ Create new API key, והעתק את המפתח (מתחיל ב־sk-).</li>' +
      '<li>הדבק אותו כאן ולחץ "חבר". המפתח נבדק מול DeepSeek ונשמר רק בשרת שלך.</li></ol>' +
      '<form method="post"><p>המפתח:<br><input name="key" type="password" style="width:100%;direction:ltr" autocomplete="off"></p><button>חבר</button></form>');
  });
  app.post('/owner12/deepseek-setup', rateLimit(10, 60 * 60 * 1000, 'ds-setup-post'), express.urlencoded({ extended: false, limit: '2kb' }), async (req, res) => {
    try {
      const c = await deepseekConfig();
      if (c) { let ok = true; try { await deepseekModels(c.key); } catch (e) { ok = !(e.status === 401 || e.status === 403); } if (ok) throw new Error('כבר מחובר מפתח שעובד'); }
      const key = String(req.body?.key || '').trim();
      if (!/^sk-[A-Za-z0-9_-]{16,}$/.test(key)) throw new Error('מפתח של DeepSeek מתחיל ב־sk-');
      const model = B.pickDeepseekModel(await deepseekModels(key));
      await writeFile(DEEPSEEK_FILE + '.tmp', JSON.stringify({ key, model, at: new Date().toISOString() }), { mode: 0o600 }); await rename(DEEPSEEK_FILE + '.tmp', DEEPSEEK_FILE);
      console.log('[OWNER12] DeepSeek backup connected', { model });
      page(res, '<h2>DeepSeek חובר בהצלחה ✔</h2><p>מודל: ' + esc(model) + '. מעכשיו הוא המנוע השלישי בשרשרת הגיבוי של שלוחה 12.</p>');
    } catch (e) { page(res.status(400), '<h2>לא חובר</h2><p>' + esc(String(e?.message || e)) + '</p><p><a href="/owner12/deepseek-setup">לנסות שוב</a></p>'); }
  });
}
