// Request 261 (28.12): owner's real phone calls to extensions 2 and 11 said "אין מענה מהשרת"
// (no answer from the API server), while simulated calls passed. Root cause: fromBlockedSystem
// also matched ApiRealDID (the number the caller dialed) and ApiEnterID (the caller's personal
// login id). Only ApiDID - the main number of the Yemot SYSTEM the call comes from - identifies
// the old system that must not reach the server. A real call that dialed the old known number
// into the new system (ApiDID=new, ApiRealDID=old) was refused with an empty 403.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromBlockedSystem, expressLayout } from '../yemot-layout.js';

const OLD = '0772296638';
const NEW = '0772297781';
const OWNER = '0556738176';

test('old system is still refused (its main number is ApiDID)', () => {
  process.env.YEMOT_BLOCK_DIDS = OLD;
  try {
    assert.equal(fromBlockedSystem({ ApiDID: OLD, ApiRealDID: OLD, ApiPhone: OWNER }), true);
    assert.equal(fromBlockedSystem({ ApiDID: '772296638' }), true); // without leading 0
    assert.equal(fromBlockedSystem({ ApiDID: '+972772296638' }), true); // international form
  } finally { delete process.env.YEMOT_BLOCK_DIDS; }
});

test('new system call that dialed the old known number is no longer refused', () => {
  process.env.YEMOT_BLOCK_DIDS = OLD;
  try {
    // exact shape of the owner's real call: ApiDID=new system, ApiRealDID=number dialed
    assert.equal(fromBlockedSystem({ ApiDID: NEW, ApiRealDID: OLD, ApiPhone: OWNER }), false);
  } finally { delete process.env.YEMOT_BLOCK_DIDS; }
});

test('a personal login id (ApiEnterID) never identifies a system', () => {
  process.env.YEMOT_BLOCK_DIDS = OLD;
  try {
    assert.equal(fromBlockedSystem({ ApiDID: NEW, ApiRealDID: NEW, ApiEnterID: OLD }), false);
    assert.equal(fromBlockedSystem({ ApiDID: NEW, ApiEnterID: 'phone,' + OWNER }), false);
  } finally { delete process.env.YEMOT_BLOCK_DIDS; }
});

test('no block list / no ApiDID -> not blocked', () => {
  delete process.env.YEMOT_BLOCK_DIDS;
  assert.equal(fromBlockedSystem({ ApiDID: OLD, ApiRealDID: OLD }), false);
  process.env.YEMOT_BLOCK_DIDS = OLD;
  try {
    assert.equal(fromBlockedSystem({ ApiRealDID: OLD }), false);
    assert.equal(fromBlockedSystem({}), false);
  } finally { delete process.env.YEMOT_BLOCK_DIDS; }
});

test('the old system hears the new number instead of an empty refusal (request 267)', async () => {
  const { OLD_SYSTEM_MESSAGE } = await import('../yemot-layout.js');
  assert.match(OLD_SYSTEM_MESSAGE, /^id_list_message=t-[^&]+&go_to_folder=hangup$/);
});

// Middleware level (28.12, requests 266-268; mirrored from the ext2 branch, where these tests
// already existed): the empty refusal is what Yemot reads aloud as "no answer from the API
// server", so test expressLayout itself, not only the helper. Simulated calls never carry a
// blocked ApiDID, which is why they passed while the owner's real phone calls failed.
function runLayout(query) {
  let nextCalled = false;
  const res = { code: null, ended: false, status(c) { this.code = c; return this; }, end() { this.ended = true; return this; }, type() { return this; }, send(b) { this.body = b; this.ended = true; return this; } };
  expressLayout({ query }, res, () => { nextCalled = true; });
  return { nextCalled, res };
}
test('expressLayout lets a new-system call that dialed the old number through (no empty refusal)', () => {
  process.env.YEMOT_BLOCK_DIDS = OLD; delete process.env.YEMOT_LAYOUT;
  try {
    const r = runLayout({ ApiDID: NEW, ApiRealDID: OLD, ApiEnterID: 'phone,' + OWNER, ApiPhone: OWNER });
    assert.equal(r.nextCalled, true); assert.equal(r.res.code, null); assert.equal(r.res.ended, false);
  } finally { delete process.env.YEMOT_BLOCK_DIDS; }
});
test('expressLayout refuses a true old-system call and tells it the new number', () => {
  process.env.YEMOT_BLOCK_DIDS = OLD; delete process.env.YEMOT_LAYOUT;
  try {
    const r = runLayout({ ApiDID: OLD, ApiRealDID: OLD, ApiPhone: '0501234567' });
    assert.equal(r.nextCalled, false); assert.equal(r.res.code, 200); assert.equal(r.res.ended, true); assert.match(r.res.body, /077 22 97 781/);
  } finally { delete process.env.YEMOT_BLOCK_DIDS; }
});
test('expressLayout never refuses a call made from the owner phone (request 268)', () => {
  process.env.YEMOT_BLOCK_DIDS = OLD; delete process.env.YEMOT_LAYOUT;
  try {
    const r = runLayout({ ApiDID: OLD, ApiRealDID: OLD, ApiPhone: OWNER });
    assert.equal(r.nextCalled, true); assert.equal(r.res.ended, false);
  } finally { delete process.env.YEMOT_BLOCK_DIDS; }
});
test('expressLayout refuses nothing when no block list is set', () => {
  delete process.env.YEMOT_BLOCK_DIDS; delete process.env.YEMOT_LAYOUT;
  const r = runLayout({ ApiDID: OLD, ApiRealDID: OLD });
  assert.equal(r.nextCalled, true); assert.equal(r.res.code, null);
});

test('owner call from the old system keeps its own folder numbers (request 266)', () => {
  process.env.YEMOT_BLOCK_DIDS = OLD; process.env.YEMOT_LAYOUT = 'v2';
  try {
    const sent = [];
    const res = { code: null, ended: false, status(c) { this.code = c; return this; }, end() { this.ended = true; return this; }, type() { return this; }, send(b) { sent.push(b); this.body = b; this.ended = true; return this; } };
    let nextCalled = false;
    const req = { query: { ApiDID: OLD, ApiRealDID: OLD, ApiPhone: OWNER, ApiExtension: '/11', ApiFolder: '/11' } };
    expressLayout(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(req.query.ApiExtension, '/11');
    assert.equal(req.query.ApiFolder, '/11');
    assert.equal(typeof res.send, 'function'); // response text is not remapped for the old system
    assert.equal(res.code, null);
  } finally { delete process.env.YEMOT_BLOCK_DIDS; delete process.env.YEMOT_LAYOUT; }
});
test('new-system call still maps its folders with the layout (request 266)', () => {
  process.env.YEMOT_BLOCK_DIDS = OLD; process.env.YEMOT_LAYOUT = 'v2';
  try {
    let nextCalled = false;
    const res = { status() { return this; }, type() { return this; }, end() {}, send() { return this; } };
    const req = { query: { ApiDID: NEW, ApiPhone: OWNER, ApiExtension: '/11', ApiFolder: '/11' } };
    expressLayout(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(req.query.ApiExtension, '/15');
    assert.equal(req.query.ApiFolder, '/15');
  } finally { delete process.env.YEMOT_BLOCK_DIDS; delete process.env.YEMOT_LAYOUT; }
});
