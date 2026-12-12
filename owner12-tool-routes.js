// Owner, 12.12: the HTTP side of owner12-tools.js - what extension 12's
// Claude run may do directly in his system, and the one-time page where he
// adds the Google extras script (mail with pictures and files, Drive).
//   POST /owner12/tool/yemot  {cmd, params, file?}   any Yemot action except extension 12
//   POST /owner12/tool/mail   {to?, subject, text, html?, files?, inline?}  (no "to" = to him)
//   POST /owner12/tool/drive  {file:{url|data,name,mime}, name?, folder?, share?}
//   POST /owner12/tool/status
// Every tool call needs GitHub's signed proof that it is the owner12.yml run on main.
import crypto from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';
import * as T from './owner12-tools.js';

const PENDING = '/var/lib/yemot-data/google-extras-pending.json';
async function extrasKey() {
  try { const k = JSON.parse(await readFile(PENDING, 'utf8')).key; if (/^[a-f0-9]{40}$/.test(k)) return k; } catch {}
  const k = crypto.randomBytes(20).toString('hex'); await writeFile(PENDING, JSON.stringify({ key: k })); return k;
}
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');

export function installOwner12Tools(app, { express, rateLimit, verify, yemotToken, sendTextMail, page }) {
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
      if (name === 'drive') {
        const [f] = await T.loadFiles([b.file || {}]); if (!f) return res.status(400).json({ error: 'no file' });
        const out = await T.extrasCall(cfg, { op: 'drive', name: String(b.name || f.name), mime: f.mime, data: f.data, folder: b.folder ? String(b.folder) : '', share: !!b.share });
        console.info('[OWNER12] tool drive saved', { run: pl.run_id, folder: !!b.folder });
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
  app.get('/owner12/google-setup', rateLimit(20, 60 * 1000, 'gx-setup'), async (req, res) => {
    try {
      if (await T.extrasConfig(readFile)) return page(res, '<h2>התוסף כבר מחובר ✔</h2><p>שלוחה 12 יכולה לשלוח מיילים עם תמונות וקבצים ולשמור קבצים בדרייב שלך.</p>');
      const code = (await readFile(new URL('./google-extras.gs.txt', import.meta.url), 'utf8')).replace('__KEY__', await extrasKey());
      page(res, '<h2>תוסף לשלוחה 12: מיילים עם תמונות וקבצים, ושמירה בדרייב</h2><ol>' +
        '<li>היכנס ל־script.google.com עם חשבון הגוגל שלך (אותו חשבון של שלוחה 13) ולחץ "פרויקט חדש".</li>' +
        '<li>מחק את מה שכתוב שם, והדבק את כל הקוד שבתיבה למטה (לחיצה בתוך התיבה, Ctrl+A, Ctrl+C).</li>' +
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
}
