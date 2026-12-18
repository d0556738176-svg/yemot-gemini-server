import test from 'node:test';
import assert from 'node:assert/strict';
import { rowsOf, norm, keyOf, localNumber, mailOf } from '../sms-to-mail.js';

test('reads Yemot GetIncomingSms rows', () => {
  const j = { responseStatus: 'OK', rows: [{ source: '972501234567', destination: '972772296638', message: 'קוד האימות שלך: 482913', receive_date: '2026-12-18 10:00:00' }] };
  const [m] = rowsOf(j).map(norm);
  assert.equal(m.src, '972501234567');
  assert.equal(localNumber(m.src), '050-1234567');
  assert.equal(localNumber(m.dst), '077-2296638');
  const { subject, text } = mailOf(m);
  assert.match(subject, /קוד 482913/);
  assert.match(text, /תוכן ההודעה:\nקוד האימות שלך: 482913/);
});

test('same SMS -> same key, different -> different', () => {
  const a = norm({ source: 'Google', message: 'G-123456', receive_date: 'x' });
  assert.equal(keyOf(a), keyOf({ ...a }));
  assert.notEqual(keyOf(a), keyOf({ ...a, when: 'y' }));
  assert.equal(localNumber('Google'), 'Google');
});

test('virtual number account only when its password is set', async () => {
  const { accounts } = await import('../sms-to-mail.js');
  assert.equal(accounts({}).some(a => a.name.startsWith('virtual')), false);
  const v = accounts({ SMS_MAIL_VIRTUAL_PASSWORD: 'abc12345' }).find(a => a.name.startsWith('virtual'));
  assert.equal(v.name, 'virtual-0533472997');
  assert.equal(v.token, '0533472997:abc12345');
});

test('bad answers give no rows', () => {
  assert.deepEqual(rowsOf(null), []);
  assert.deepEqual(rowsOf({ responseStatus: 'ERROR' }), []);
});
