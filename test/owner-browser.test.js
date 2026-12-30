import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
const dir = process.env.BROWSER_APPROVAL_DIR = mkdtempSync('/tmp/ob-');
const { allowedUrl, startApproval, checkApproval, ASK_MS } = await import('../owner-browser.js');
test('only the work sites can be opened', () => {
  for (const u of ['https://www.call2all.co.il/ym/', 'https://github.com/x', 'https://acemusic.ai/playground/api-key', 'https://ext2.176-97-205-41.sslip.io/'])
    assert.equal(allowedUrl(u), true, u);
  for (const u of ['https://www.youtube.com/', 'https://evilgithub.com/', 'https://github.com.evil.io/', 'file:///etc/passwd', 'javascript:alert(1)'])
    assert.equal(allowedUrl(u), false, u);
});

const ask = () => JSON.parse(readFileSync(dir + '/browser-ask.json', 'utf8'));
const answer = (id, ok) => writeFileSync(dir + '/browser-ok.json', JSON.stringify({ id, ok }));
test('phone approval: opens only the page that asked, once', () => {
  const a = startApproval();
  assert.match(a.code, /^\d{4}$/); assert.equal(checkApproval(a.token), 'wait');
  assert.equal(JSON.stringify(ask()).includes(a.token), false, 'the secret half is not in the file');
  assert.equal(startApproval('b'.repeat(64)), null, 'another page cannot replace it');
  answer(ask().id, true);
  assert.equal(checkApproval('b'.repeat(64)), 'gone'); assert.equal(checkApproval(''), 'gone');
  assert.equal(checkApproval(a.token), 'yes'); assert.equal(checkApproval(a.token), 'gone');
});
test('phone approval: refused, wrong id and late', () => {
  let a = startApproval(); answer(ask().id, false); assert.equal(checkApproval(a.token), 'no');
  a = startApproval(); answer('x', true); assert.equal(checkApproval(a.token), 'wait');
  answer(ask().id, true); assert.equal(checkApproval(a.token, Date.now() + ASK_MS), 'gone');
});
