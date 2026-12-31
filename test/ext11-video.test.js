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

test('the next folder is numbered 1, 2... at 2,500 files, for every folder', async () => {
  for (const kind of ['audio', 'video', 'web', 'web-video', 'news', 'news-video', 'files', 'files-video']) {
    const base = F.baseOf(kind), mem = {}, counts = { [base]: 2500 };
    const io = { readJson: async k => mem[k] || null, writeJson: async (k, v) => { mem[k] = v; }, countFiles: async p => counts[p] ?? 0 };
    assert.equal(await F.nextFolder(kind, io), base + ' 1');
    counts[base + ' 1'] = 2499; assert.equal(await F.nextFolder(kind, io), base + ' 1');
    counts[base + ' 1'] = 2500; assert.equal(await F.nextFolder(kind, io), base + ' 2');
  }
  assert.equal(F.baseOf('news'), 'ivr2:/15/חדשים אודיו'); assert.equal(F.baseOf('files-video'), 'ivr2:/15/קבצים שונים וידאו');
});

test('a folder listed in parts is counted in full', async () => {
  const all = Array.from({ length: 2600 }, (_, i) => ({ name: i + '.mp3' }));
  const fetchImpl = async u => ({ json: async () => { const from = Number(u.searchParams.get('filesFrom') || 0); return { responseStatus: 'OK', files: all.slice(from, from + 1000) }; } });
  assert.equal(await F.yemotFileCount('x', { apiBase: 'https://a.b', token: 't', fetchImpl }), 2600);
});

test('older folders and the folders of the main menu move into extension 11; nothing is lost or overwritten', async () => {
  const O = F.EXT11_OLD, N = F.EXT11_FOLDERS, up = p => p.slice(0, p.lastIndexOf('/')), last = p => p.slice(p.lastIndexOf('/') + 1);
  const fsys = new Map([[O.audio, ['a.mp3', 'b.mp3']], [N.audio, ['b.mp3']], [O['news-video'], ['n.mp4']], [O.files, ['p.mp3']],
    [up(O.audio), []], [up(O.news), []], [up(O.files), []],
    ['ivr2:/אודיו', ['שיר AI - חנוכה - abc123.mp3', 'c.mp3']], ['ivr2:/שירי AI', ['חנוכה - abc123.flac']], ['ivr2:/1', ['x.wav']]]);
  const total = [...fsys.values()].flat().length;
  const io = {
    dir: async p => fsys.has(p) ? { responseStatus: 'OK', files: fsys.get(p).map(name => ({ name })), dirs: [...fsys.keys()].filter(k => k !== p && up(k) === p).map(k => ({ name: last(k) })), ini: [] } : { responseStatus: 'ERROR' },
    create: async p => { if (!fsys.has(p)) fsys.set(p, []); },
    move: async (a, b) => { assert.ok(!fsys.get(up(b)).includes(last(b)), 'overwrite'); fsys.set(up(a), fsys.get(up(a)).filter(x => x !== last(a))); fsys.get(up(b)).push(last(b)); },
    remove: async p => { assert.equal(fsys.get(p).length, 0); fsys.delete(p); },
  };
  const r = await setupExt11Folders(io, quiet);
  assert.equal(r.created.length, 9); assert.equal(r.kept, 0);
  assert.equal([...fsys.values()].flat().length, total);
  assert.deepEqual(fsys.get(N.audio).sort(), ['a.mp3', 'b 2.mp3', 'b.mp3', 'c.mp3']);
  assert.deepEqual(fsys.get(N['news-video']), ['n.mp4']); assert.deepEqual(fsys.get(N.files), ['p.mp3']);
  assert.deepEqual(fsys.get(F.EXT11_AI).sort(), ['חנוכה - abc123.flac', 'שיר AI - חנוכה - abc123.mp3']);
  for (const gone of ['ivr2:/אודיו', 'ivr2:/שירי AI', O.audio, up(O.audio), up(O.news)]) assert.ok(!fsys.has(gone), gone);
  assert.deepEqual(fsys.get('ivr2:/1'), ['x.wav']);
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
      assert.match(m, new RegExp('חלק ' + k + ' מתוך ' + names.length)); assert.match(m, /ערוץ בדיקה/); assert.match(m, /(?:youtu\.be\/|watch\?v=)abcdefghijk/); assert.match(m, /640x360/);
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
