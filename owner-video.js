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
  const page = (res, body, refresh) => res.set('cache-control', 'no-store').type('html').send('<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' + (refresh ? '<meta http-equiv="refresh" content="20;url=' + refresh + '">' : '') + '<title>הורדת סרטון</title><body style="font-family:Arial;max-width:640px;margin:30px auto;padding:0 16px;font-size:19px;line-height:1.6">' + body + '</body></html>');

  app.get('/owner/video', rateLimit(60, 60 * 60 * 1000, 'owner-video'), async (req, res) => {
    if (!ownerTokenOk(req.query.t)) return res.status(403).type('text/plain').send('forbidden');
    const id = String(req.query.v || '');
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return res.status(400).type('text/plain').send('bad video');
    const t = encodeURIComponent(String(req.query.t));
    const receipt = await deps.readReceipt(id).catch(() => null);
    if (receipt?.state === 'done' && receipt.files?.length) {
      const links = receipt.files.filter(f => /\.mp4$/i.test(f.remote)).map((f, i) =>
        '<p><a style="font-size:22px" href="/owner/video/file?t=' + t + '&v=' + id + '&i=' + receipt.files.indexOf(f) + '">הורד את הסרטון' + (receipt.files.length > 1 ? ' (חלק ' + (i + 1) + ')' : '') + '</a> — ' + Math.round((f.bytes || 0) / 1048576) + ' מגה</p>').join('');
      return page(res, '<h2>הסרטון מוכן</h2>' + (receipt.files.filter(f => /\.mp4$/i.test(f.remote)).length > 1 ? '<p><a style="font-size:24px" href="/owner/video/full?t=' + t + '&v=' + id + '">הורד את הסרטון המלא בקובץ אחד</a></p><p><a style="font-size:24px" href="/owner/video/full?zip=1&t=' + t + '&v=' + id + '">הורד את הסרטון המלא בקובץ ZIP</a></p><p>או בחלקים:</p>' : '') + links + '<p>איכות: ' + esc(receipt.quality || '') + '</p>');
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

  // The whole video as one mp4: the parts joined without re-encoding (owner, 2.12).
  app.get('/owner/video/full', rateLimit(20, 60 * 60 * 1000, 'owner-video-full'), async (req, res) => {
    if (!ownerTokenOk(req.query.t)) return res.status(403).type('text/plain').send('forbidden');
    const id = String(req.query.v || '');
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return res.status(400).end();
    const receipt = await deps.readReceipt(id).catch(() => null);
    const parts = (receipt?.files || []).filter(f => /\.mp4$/i.test(f.remote));
    if (receipt?.state !== 'done' || !parts.length) return res.status(404).type('text/plain').send('not ready');
    const fs = await import('node:fs'), fsp = await import('node:fs/promises'), os = await import('node:os'), path = await import('node:path');
    const out = path.join(os.tmpdir(), 'owner-full-' + id + '.mp4');
    if (!fs.existsSync(out)) {
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'owner-join-'));
      try {
        const list = [];
        for (let i = 0; i < parts.length; i++) {
          const r = await (deps.fetchImpl || fetch)(deps.yemotDownloadUrl(parts[i].remote), { signal: AbortSignal.timeout(10 * 60 * 1000) });
          if (!r.ok) throw new Error('part ' + (i + 1) + ' HTTP ' + r.status);
          const f = path.join(dir, 'p' + i + '.mp4'); await fsp.writeFile(f, Buffer.from(await r.arrayBuffer())); list.push("file '" + f + "'");
        }
        if (list.length === 1) await fsp.copyFile(path.join(dir, 'p0.mp4'), out + '.tmp');
        else {
          await fsp.writeFile(path.join(dir, 'list.txt'), list.join('\n'));
          const { execFile } = await import('node:child_process');
          await new Promise((ok, bad) => execFile(deps.ffmpegPath, ['-y', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'), '-c', 'copy', '-movflags', '+faststart', '-f', 'mp4', out + '.tmp'], { timeout: 10 * 60 * 1000 }, e => e ? bad(e) : ok()));
        }
        await fsp.rename(out + '.tmp', out);
      } catch (e) { console.warn('[OWNER VIDEO] join failed', { videoId: id, message: String(e?.message || e).slice(0, 160) }); return res.status(502).type('text/plain').send('join failed'); }
      finally { fsp.rm(dir, { recursive: true, force: true }).catch(() => {}); }
    }
    const st = fs.statSync(out);
    if (req.query.zip === '1') {
      // One stored (uncompressed) ZIP holding the mp4, for browsers/filters that refuse video downloads.
      const zlib = await import('node:zlib');
      const name = Buffer.from(id + '.mp4');
      let crc = 0; for await (const c of fs.createReadStream(out)) crc = zlib.crc32(c, crc);
      const size = st.size, d = new Date(), dt = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(), tm = (d.getHours() << 11) | (d.getMinutes() << 5);
      const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(0, 8); lh.writeUInt16LE(tm, 10); lh.writeUInt16LE(dt, 12); lh.writeUInt32LE(crc >>> 0, 14); lh.writeUInt32LE(size, 18); lh.writeUInt32LE(size, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
      const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0, 8); ch.writeUInt16LE(0, 10); ch.writeUInt16LE(tm, 12); ch.writeUInt16LE(dt, 14); ch.writeUInt32LE(crc >>> 0, 16); ch.writeUInt32LE(size, 20); ch.writeUInt32LE(size, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(0, 42);
      const cdOff = 30 + name.length + size;
      const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(cdOff, 16);
      res.set('content-type', 'application/zip').set('cache-control', 'no-store').set('content-length', String(cdOff + 46 + name.length + 22))
        .set('content-disposition', 'attachment; filename="' + id + '.zip"');
      res.write(Buffer.concat([lh, name]));
      const rs = fs.createReadStream(out);
      rs.on('end', () => res.end(Buffer.concat([ch, name, end])));
      rs.pipe(res, { end: false });
      return;
    }
    res.set('content-type', 'video/mp4').set('cache-control', 'no-store').set('content-length', String(st.size))
      .set('content-disposition', 'attachment; filename="' + id + '.mp4"');
    fs.createReadStream(out).pipe(res);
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
