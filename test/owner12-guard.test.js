// Owner, 12.12: extension 12's chat may do anything in the system - except
// opening extension 12 itself to anyone but him (0556738176). This test
// fails (so no run may push it) if that gate is weakened.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { touchesExt12, yemotTool } from '../owner12-tools.js';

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
