// Owner, 12.12: extension 12's chat may do anything in the system - except
// opening extension 12 itself to anyone but him (0556738176). This test
// fails (so no run may push it) if that gate is weakened.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { touchesExt12, yemotTool } from '../owner12-tools.js';
import express from 'express';
import { installOwner12Tools } from '../owner12-tool-routes.js';

test('extension 12 only for 0556738176: the gate in server.js is in place', () => {
  const s = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(s, /const OWNER_PHONE=String\(process\.env\.OWNER_PHONE\|\|'0556738176'\)/);
  const gate = s.slice(s.indexOf("router.get('/yemot-owner'"), s.indexOf("router.get('/yemot-owner'") + 600);
  assert.match(gate, /if\(phone!==OWNER_PHONE\) \{[\s\S]*?return call\.go_to_folder\('\/'\);\s*\}\s*return callPersona\.run\(\{persona:'female',branch:'3',owner:true\}/);
  assert.equal((s.match(/owner:true\}/g) || []).length, 1, 'no other way into the owner mode');
});

test('a tool never changes extension 12 in Yemot', async () => {
  for (const p of [{ path: '12' }, { what: '12/ext.ini' }, { path: 'ivr2:12' }, { path: 'ivr2:/12/ext.ini' }, { what: 'ivr2:12/000.wav' }, { path: 'ivr2:/12' }, { to: 'ivr2:/12/1' }])
    assert.equal(touchesExt12(p), true, JSON.stringify(p));
  for (const p of [{ path: 'ivr2:/1' }, { path: 'ivr2:/120' }, { path: 'ivr2:/5/12' }, { what: 'ivr2:/11/1/012.wav' }, { path: 'ivr2:' }])
    assert.equal(touchesExt12(p), false, JSON.stringify(p));
  let called = 0; const f = async () => { called++; return { headers: new Map([['content-type', 'application/json']]), json: async () => ({ responseStatus: 'OK' }) }; };
  await assert.rejects(yemotTool({ cmd: 'UpdateExtension', params: { path: 'ivr2:/12', type: 'menu' } }, { token: 't', fetchImpl: f }), /extension 12/);
  await assert.rejects(yemotTool({ cmd: 'SetPassword', params: {} }, { token: 't', fetchImpl: f }), /lock/);
  assert.equal(called, 0);
  const ok = await yemotTool({ cmd: 'UpdateExtension', params: { path: 'ivr2:/7', type: 'playfile' } }, { token: 't', fetchImpl: async (u, o) => { called++; assert.match(String(u), /UpdateExtension$/); return { headers: { get: () => 'application/json' }, json: async () => ({ responseStatus: 'OK' }) }; } });
  assert.equal(ok.responseStatus, 'OK'); assert.equal(called, 1);
  const read = await yemotTool({ cmd: 'GetIVR2Dir', params: { path: 'ivr2:/12' } }, { token: 't', fetchImpl: async () => ({ headers: { get: () => 'application/json' }, json: async () => ({ responseStatus: 'OK' }) }) });
  assert.equal(read.responseStatus, 'OK', 'reading extension 12 is fine');
});

// Req 124 (29MB APK to Drive): the global 256kb JSON parser in server.js ran
// before the tool route's own 60mb parser and rejected every larger mail/Drive
// upload with PayloadTooLarge. The global parser must skip /owner12/tool/*.
test('owner12 tool uploads: global body parser skips the tool route, whose own limit is 60mb', async () => {
  const s = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(s, /startsWith\('\/owner12\/tool\/'\)/);
  const r = fs.readFileSync(new URL('../owner12-tool-routes.js', import.meta.url), 'utf8');
  assert.match(r, /express\.json\(\{ limit: '60mb' \}\)/);
  const app = express();
  installOwner12Tools(app, { express, rateLimit: () => (req, res, next) => next(), verify: async () => ({ run_id: 'test' }), yemotToken: () => '', sendTextMail: async () => {}, page: (res, html) => res.send(html) });
  const srv = app.listen(0, '127.0.0.1');
  await new Promise(ok => srv.once('listening', ok));
  try {
    const port = srv.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/owner12/tool/status`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer x' }, body: JSON.stringify({ pad: 'x'.repeat(300000) }) });
    assert.equal(res.status, 200, 'a body over the old global 256kb limit reaches the tool route');
  } finally { srv.closeAllConnections?.(); await new Promise(ok => srv.close(ok)); }
});
