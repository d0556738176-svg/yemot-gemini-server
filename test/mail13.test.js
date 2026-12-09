import test from 'node:test';
import assert from 'node:assert/strict';
import { bodyOf, buildRaw, senderName, htmlToText } from '../gmail-client.js';
import { officeText, kindOf } from '../mail-attachments.js';
import { pages, toLines, spokenWhen, forSpeech, phoneSafe } from '../mail-ext13.js';
import { spokenEmail, linksOf, matchContacts } from '../gmail-client.js';
const enc = s => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_');

test('9.12 mail: text, html and attachments of a Gmail message', () => {
  const p = { mimeType: 'multipart/mixed', parts: [
    { mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/html', body: { data: enc('<p>שלום <b>דוד</b></p><p>מה שלומך?</p>') } }] },
    { mimeType: 'application/pdf', filename: 'חשבון.pdf', body: { attachmentId: 'A1', size: 1234 } }] };
  const b = bodyOf(p);
  assert.equal(b.text, 'שלום דוד\nמה שלומך?');
  assert.deepEqual(b.attachments.map(a => [a.name, a.attachmentId]), [['חשבון.pdf', 'A1']]);
  assert.equal(bodyOf({ mimeType: 'text/plain', body: { data: enc('תודה רבה\n\nOn Mon, 1 Dec 2026, Someone <a@b.c> wrote:\n> old') } }).text, 'תודה רבה');
  assert.deepEqual(senderName('"משה כהן" <moshe@x.com>'), { name: 'משה כהן', address: 'moshe@x.com' });
  assert.equal(htmlToText('a&amp;b&#1488;'), 'a&bא');
});
test('9.12 mail: a sent mail in UTF-8 with a Hebrew subject, answering in the same thread', () => {
  const raw = Buffer.from(buildRaw({ to: 'a@b.c', subject: 'Re: שלום', text: 'תשובה', inReplyTo: '<x@y>', references: '<w@y>' }).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  assert.match(raw, /^To: a@b\.c\r\nSubject: =\?UTF-8\?B\?/);
  assert.match(raw, /In-Reply-To: <x@y>\r\nReferences: <w@y> <x@y>/);
  assert.equal(Buffer.from(raw.split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString('utf8'), 'תשובה');
});
test('9.12 mail: Word text, kinds, pages, spoken dates', () => {
  assert.equal(officeText(Buffer.from('UEsDBBQAAAAIAIyYiV0DgkJoVwAAAJAAAAARAAAAd29yZC9kb2N1bWVudC54bWyzKbdKyU8uzU3NK7GzKbdKyk+pBNEFIKIIRJTYXV95fc71qdfnKlxfdH3q9TnX59rog4RBZBGYLMCiY+r1FdenKFxfeX3B9ZnXZ16fgkWPPsw6fSQ3AABQSwECFAMUAAAACACMmIldA4JCaFcAAACQAAAAEQAAAAAAAAAAAAAAgAEAAAAAd29yZC9kb2N1bWVudC54bWxQSwUGAAAAAAEAAQA/AAAAhgAAAAAA', 'base64')), 'שלום עולם\nשורה שנייה');
  assert.equal(kindOf('a.MP4', ''), 'video'); assert.equal(kindOf('x', 'audio/ogg'), 'audio'); assert.equal(kindOf('d.xlsx', ''), 'office'); assert.equal(kindOf('p.pdf', ''), 'pdf'); assert.equal(kindOf('i.HEIC', ''), 'image');
  const long = 'משפט ארוך מאוד. '.repeat(400);
  const pg = pages(long); assert.ok(pg.length > 2); assert.equal(pg.join(' ').replace(/\s+/g, ' ').trim(), long.trim());
  assert.equal(pages(Array.from({ length: 20 }, (_, i) => 'שורה ' + i).join('\n')).length, 3); // 9 lines a part
  assert.ok(toLines(long).every(l => l.length <= 181));
  const now = Date.parse('2026-12-09T12:00:00Z');
  assert.match(spokenWhen(Date.parse('2026-12-09T08:05:00Z'), now), /^היום בשעה 10 ו 5 דקות$/);
  assert.match(spokenWhen(Date.parse('2026-12-08T08:05:00Z'), now), /^אתמול בשעה/);
  assert.match(forSpeech('כתבו ל a.b@c.com או https://x.y/z'), /שטרודל.*קישור/);
});

test('9.12 mail: nothing that breaks Yemot\'s answer reaches the phone; addresses, links, contacts', () => {
  assert.equal(phoneSafe('a=b & c "d" <e> [f] {g} 50%'), 'a b c d e f g 50');
  assert.equal(spokenEmail('Moshe שטרודל ג׳ימייל נקודה קום'), 'moshe@gmail.com');
  const L = linksOf('קובץ: https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWx/view ומייל https://mail.google.com/mail/u/0/#inbox/18c2f0a1b2c3d4e5 ואתר https://www.kikar.co.il/x ו https://x.com/unsubscribe?a=1');
  assert.deepEqual(L.map(l => l.kind), ['drive', 'gmail', 'web']);
  assert.equal(L[1].threadId, '18c2f0a1b2c3d4e5');
  assert.equal(matchContacts([{ name: 'משה כהן', emails: ['m@x.com'] }, { name: 'דוד לוי', emails: [] }], 'כהן')[0].name, 'משה כהן');
});
