// 29.12 (owner): extension 11 - video to Yemot too, four folders, best picture, parts when big, details in every part.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
process.env.YEMOT_LAYOUT = 'v2';
const F = await import('../download-folders.js');
const { setupExt11Folders } = await import('../ext11-folders.js');
const { downloadVideoToYemot, videoReceiptPath } = await import('../youtube-video-download.js');
const quiet = { info() {}, warn() {}, error() {} };

test('the four folders of extension 11', () => {
  assert.equal(F.baseOf('audio'), 'ivr2:/15/אודיו יוטיוב'); assert.equal(F.baseOf('chosen'), 'ivr2:/15/אודיו יוטיוב');
  assert.equal(F.baseOf('chosen-video'), 'ivr2:/15/וידאו יוטיוב'); assert.equal(F.baseOf('video'), 'ivr2:/15/וידאו יוטיוב');
  assert.equal(F.baseOf('web'), 'ivr2:/15/אודיו אתרים'); assert.equal(F.baseOf('web-video'), 'ivr2:/15/וידאו אתרים');
  assert.equal(F.movedRemote('ivr2:/15/יוטיוב/יוטיוב ו/a.mp4'), 'ivr2:/15/וידאו יוטיוב/a.mp4');
});

test('older files move, nothing is overwritten, only an empty folder is removed', async () => {
  const O = F.EXT11_OLD, N = F.EXT11_FOLDERS;
  const fsys = new Map([[O.audio, ['a.mp3', 'b.mp3']], [N.audio, ['b.mp3']], [O.web, ['c.mp3']], [O.audio.replace(/\/[^/]+$/, ''), []], [O.web.replace(/\/[^/]+$/, ''), []]]);
  const cut = p => [p.slice(0, p.lastIndexOf('/')), p.slice(p.lastIndexOf('/') + 1)];
  const io = {
    dir: async p => fsys.has(p) ? { responseStatus: 'OK', files: fsys.get(p).map(name => ({ name })), dirs: [...fsys.keys()].filter(k => k !== p && cut(k)[0] === p).map(k => ({ name: cut(k)[1] })), ini: [] } : { responseStatus: 'ERROR' },
    create: async p => { if (!fsys.has(p)) fsys.set(p, []); },
    move: async (a, b) => { const [d, n] = cut(a), [t] = cut(b); fsys.set(d, fsys.get(d).filter(x => x !== n)); fsys.get(t).push(n); },
    remove: async p => { fsys.delete(p); },
  };
  const r = await setupExt11Folders(io, quiet);
  assert.equal(r.created.length, 4); assert.equal(r.moved, 2); assert.equal(r.kept, 1);
  assert.deepEqual(fsys.get(N.audio).sort(), ['a.mp3', 'b.mp3']); assert.deepEqual(fsys.get(O.audio), ['b.mp3']);
  assert.ok(!fsys.has(O.web)); assert.deepEqual(fsys.get(N.web), ['c.mp3']);
});

const ffmpegPath = process.env.FFMPEG_TEST || ['/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'].find(p => spawnSync(p, ['-version']).status === 0);
test('a big video is saved in numbered parts with full details; a deleted one is downloaded again; Drive has its own receipt', { skip: !ffmpegPath }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ext11v-')), real = globalThis.fetch;
  try {
    const src = path.join(dir, 's.mp4');
    execFileSync(ffmpegPath, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=60', '-f', 'lavfi', '-i', 'sine=d=60', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-b:v', '800k', '-c:a', 'aac', '-shortest', src]);
    const data = await fs.readFile(src); let runs = 0;
    globalThis.fetch = async (u, init = {}) => {
      u = String(u);
      if (u === 'https://files.example.com/v.mp4') return new Response(data);
      if (u.includes('api.apify.com')) {
        if (init.method === 'POST') { runs++; return new Response('{"data":{"id":"r"}}', { status: 201 }); }
        if (u.includes('/actor-runs/')) return new Response('{"data":{"status":"SUCCEEDED","defaultDatasetId":"d"}}');
        return new Response(JSON.stringify([{ videoId: 'abcdefghijk', downloadUrl: 'https://files.example.com/v.mp4', resultType: 'file' }]));
      }
      return new Response('{}', { status: 404 });
    };
    const mem = new Map(), yemot = new Map();
    const deps = {
      store: { read: async x => mem.get(x) || null, write: async (x, d) => { mem.set(x, d); } },
      upload: async (f, r) => { const c = path.join(dir, 'up' + yemot.size + '.mp4'); await fs.copyFile(f, c); yemot.set(r, c); },
      getFile: async r => yemot.has(r) ? { file: { exists: true, size: (await fs.stat(yemot.get(r))).size } } : { file: { exists: false } },
      ffmpegPath, log: quiet, fetchThumbnail: async () => null, normalizeCover: async x => x,
      fetchVideoFacts: async () => ({ title: 'סרטון בדיקה', durationSeconds: 60 }),
      downloadMetadata: () => ({ title: 'סרטון בדיקה', artist: 'ערוץ בדיקה', date: '2026-12-29', comment: 'https://youtu.be/abcdefghijk' }),
      nextFolder: async () => F.baseOf('chosen-video'), countSaved: async () => {}, uploadCap: async () => 2.5 * 1024 * 1024, uploadWaits: [0],
    };
    const env = { APIFY_TOKEN: 'k', YOUTUBE_DIRECT: 'off' };
    const v = { videoId: 'abcdefghijk', title: 'x', folderKind: 'chosen', subtitles: false, paidConsent: true };
    await downloadVideoToYemot(v, deps, env);
    const names = [...yemot.keys()];
    assert.ok(names.length > 1, 'parts'); assert.ok(names.every(n => n.startsWith('ivr2:/15/וידאו יוטיוב/')));
    let k = 0;
    for (const f of yemot.values()) {
      k++;
      assert.ok((await fs.stat(f)).size <= 2.5 * 1024 * 1024);
      const m = spawnSync(ffmpegPath, ['-hide_banner', '-i', f]).stderr.toString();
      assert.match(m, new RegExp('חלק ' + k + ' מתוך ' + names.length)); assert.match(m, /ערוץ בדיקה/); assert.match(m, /youtu\.be\/abcdefghijk/); assert.match(m, /640x360/);
      assert.equal(spawnSync(ffmpegPath, ['-v', 'error', '-i', f, '-f', 'null', '-']).stderr.toString(), '');
    }
    const n0 = runs;
    assert.equal((await downloadVideoToYemot(v, deps, env)).already, true); assert.equal(runs, n0);
    yemot.clear(); await downloadVideoToYemot(v, deps, env);
    assert.equal(runs, n0 + 1); assert.ok(yemot.size > 1);
    yemot.clear(); await downloadVideoToYemot(v, { ...deps, dest: 'drive', uploadCap: async () => Infinity }, env);
    assert.equal(yemot.size, 1); assert.equal(mem.get(videoReceiptPath(v.videoId, 'chosen', 'drive')).state, 'done');
  } finally { globalThis.fetch = real; await fs.rm(dir, { recursive: true, force: true }); }
});

test('a saved song is not saved twice, and a deleted one is saved again', async () => {
  const { copyStillThere } = await import('../youtube-authorized-playback.js');
  assert.equal(await copyStillThere(['שיר__Shir'], 'chosen', { list: async d => d === 'ivr2:/15/אודיו יוטיוב' ? ['שיר__Shir.mp3'] : [] }), true);
  assert.equal(await copyStillThere(['שיר__Shir'], 'chosen', { list: async () => ['אחר__Aher.mp3'].filter(() => false) }), false);
  assert.equal(await copyStillThere(['שיר__Shir'], 'chosen', { list: async () => null }), true);
});
