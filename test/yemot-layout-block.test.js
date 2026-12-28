// Request 261 (28.12): owner's real phone calls to extensions 2 and 11 said "אין מענה מהשרת"
// (no answer from the API server), while simulated calls passed. Root cause: fromBlockedSystem
// also matched ApiRealDID (the number the caller dialed) and ApiEnterID (the caller's personal
// login id). Only ApiDID - the main number of the Yemot SYSTEM the call comes from - identifies
// the old system that must not reach the server. A real call that dialed the old known number
// into the new system (ApiDID=new, ApiRealDID=old) was refused with an empty 403.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromBlockedSystem } from '../yemot-layout.js';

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
