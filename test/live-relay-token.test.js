// 11.12 (owner: channel 12's live stopped at the end of every ~hour): the relay
// switches to a fresh address before the token dies, and looks up a fresh one
// when the token it was given is already old.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { writeFileSync, chmodSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRelay, _relays } from '../live-relay.js';

const tok = ageMin => 'h.' + Buffer.from(JSON.stringify({ timestamp: Date.now() - ageMin * 60000 })).toString('base64url') + '.s';

test('an address with an old token is refreshed and the relay switches before the token dies', { timeout: 40000 }, async () => {
  const ff = path.join(mkdtempSync(path.join(os.tmpdir(), 'fakeff-')), 'ffmpeg'); // a recorder that hangs
  writeFileSync(ff, '#!/bin/sh\nexec sleep 300\n'); chmodSync(ff, 0o755);
  const srv = http.createServer(() => {}).listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const base = 'http://127.0.0.1:' + srv.address().port + '/live.m3u8?token=';
  let refreshed = 0;
  const r = startRelay({ url: base + tok(40), title: 't', liveKey: 'tokentest', refresh: async () => { refreshed++; return { url: base + tok(31.95) }; } },
    { ffmpegPath: ff, upload: async () => {}, del: async () => {}, log: { info() {}, warn() {} } });
  try {
    const t0 = Date.now();
    while (Date.now() - t0 < 30000 && !r.events.some(e => e.what === 'planned switch to a fresh address') ) await new Promise(x => setTimeout(x, 500));
    assert.ok(r.events.some(e => e.what === 'planned switch to a fresh address'), JSON.stringify(r.events));
    while (Date.now() - t0 < 30000 && refreshed < 2) await new Promise(x => setTimeout(x, 500));
    assert.ok(refreshed >= 1, 'a fresh address was asked for');
  } finally { r.stop('test'); clearInterval(r.timer); _relays.delete(r.id); srv.closeAllConnections?.(); srv.close(); }
});
