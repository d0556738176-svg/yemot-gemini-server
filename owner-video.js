// Owner, 2.12: "download it as a video with the paid engine of extension 2 and
// give it to me here". One owner link: it starts the same video download as
// extension 2 (paid engine allowed), shows its progress, and when it is done
// gives the finished mp4 file(s) straight from the Yemot storage.
// Only the holder of the owner token may use it (only its SHA-256 is here).
import { createHash, timingSafeEqual } from 'node:crypto';

const TOKEN_SHA256 = '1b424cd4b3e5ce106d92b07447def049f82da3717ef7b00877659a06f432a374';

export function ownerTokenOk(t) {
  const a = Buffer.from(createHash('sha256').update(String(t || '')).digest('hex'));
  const b = Buffer.from(TOKEN_SHA256);
  return a.length === b.length && timingSafeEqual(a, b);
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** deps: startJob(video), jobOf(id), readReceipt(id), yemotDownloadUrl(remote), fetchImpl */
export function mountOwnerVideo(app, rateLimit, deps) {
  const page = (res, body, refresh) => res.set('cache-control', 'no-store').type('html').send('<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' + (refresh ? '<meta http-equiv="refresh" content="20">' : '') + '<title>הורדת סרטון</title><body style="font-family:Arial;max-width:640px;margin:30px auto;padding:0 16px;font-size:19px;line-height:1.6">' + body + '</body></html>');

  app.get('/owner/video', rateLimit(60, 60 * 60 * 1000, 'owner-video'), async (req, res) => {
    if (!ownerTokenOk(req.query.t)) return res.status(403).type('text/plain').send('forbidden');
    const id = String(req.query.v || '');
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return res.status(400).type('text/plain').send('bad video');
    const t = encodeURIComponent(String(req.query.t));
    const receipt = await deps.readReceipt(id).catch(() => null);
    if (receipt?.state === 'done' && receipt.files?.length) {
      const links = receipt.files.filter(f => /\.mp4$/i.test(f.remote)).map((f, i) =>
        '<p><a style="font-size:22px" href="/owner/video/file?t=' + t + '&v=' + id + '&i=' + receipt.files.indexOf(f) + '">הורד את הסרטון' + (receipt.files.length > 1 ? ' (חלק ' + (i + 1) + ')' : '') + '</a> — ' + Math.round((f.bytes || 0) / 1048576) + ' מגה</p>').join('');
      return page(res, '<h2>הסרטון מוכן</h2>' + links + '<p>איכות: ' + esc(receipt.quality || '') + '</p>');
    }
    let job = deps.jobOf(id);
    if ((!job || job.status === 'failed') && req.query.start === '1') {
      job = deps.startJob({ videoId: id, title: String(req.query.title || '').slice(0, 200), paidConsent: true, redoConsent: true, subtitles: false });
      console.info('[OWNER VIDEO] started', { videoId: id });
    }
    if (!job) return page(res, '<h2>הסרטון עוד לא הורד</h2><p><a href="/owner/video?t=' + t + '&v=' + id + '&start=1">להתחלת ההורדה לחץ כאן</a></p>');
    if (job.status === 'failed') return page(res, '<h2>ההורדה נכשלה</h2><p>' + esc(String(job.error || '').slice(0, 160)) + '</p><p><a href="/owner/video?t=' + t + '&v=' + id + '&start=1">לנסות שוב</a></p>');
    const min = job.startedAt ? Math.floor((Date.now() - job.startedAt) / 60000) : 0;
    return page(res, '<h2>מוריד את הסרטון…</h2><p>עברו ' + min + ' דקות. הדף מתרענן לבד כל 20 שניות, וכשהסרטון יהיה מוכן יופיע כאן קישור להורדה.</p>', true);
  });

  app.get('/owner/video/file', rateLimit(30, 60 * 60 * 1000, 'owner-video-file'), async (req, res) => {
    if (!ownerTokenOk(req.query.t)) return res.status(403).type('text/plain').send('forbidden');
    const id = String(req.query.v || '');
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return res.status(400).end();
    const receipt = await deps.readReceipt(id).catch(() => null);
    const f = receipt?.files?.[Number(req.query.i) || 0];
    if (!f || !/\.mp4$/i.test(f.remote)) return res.status(404).type('text/plain').send('not ready');
    const r = await (deps.fetchImpl || fetch)(deps.yemotDownloadUrl(f.remote), { signal: AbortSignal.timeout(10 * 60 * 1000) }).catch(() => null);
    if (!r?.ok || !r.body) return res.status(502).type('text/plain').send('storage unavailable');
    const name = (String(f.remote).split('/').pop() || id + '.mp4').replace(/[^\w.֐-׿ -]/g, '_');
    res.set('content-type', 'video/mp4').set('cache-control', 'no-store')
      .set('content-disposition', "attachment; filename=\"" + id + ".mp4\"; filename*=UTF-8''" + encodeURIComponent(name));
    if (r.headers.get('content-length')) res.set('content-length', r.headers.get('content-length'));
    const { Readable } = await import('node:stream');
    Readable.fromWeb(r.body).pipe(res);
  });
}
