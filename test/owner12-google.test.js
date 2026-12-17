// Owner, 17.12: every engine of extension 12 reaches his whole Google account
// (tools/owner12-tool.sh google) - only Google's own API addresses, no mail
// forwarding/delegation to others, no public Drive files.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { googleApiCheck } from '../owner12-tools.js';

test('google tool: any Google API of his account, with the two guards', () => {
  assert.equal(googleApiCheck({ url: 'https://gmail.googleapis.com/gmail/v1/users/me/messages?q=is:unread' }).method, 'GET');
  assert.equal(googleApiCheck({ method: 'post', url: 'https://www.googleapis.com/calendar/v3/calendars/primary/events', body: { summary: 'x' } }).method, 'POST');
  assert.throws(() => googleApiCheck({ url: 'https://evil.example.com/googleapis.com/' }), /googleapis/);
  assert.throws(() => googleApiCheck({ url: 'http://www.googleapis.com/drive/v3/files' }), /googleapis/);
  assert.throws(() => googleApiCheck({ url: 'https://googleapis.com.evil.io/x' }), /googleapis/);
  assert.throws(() => googleApiCheck({ method: 'POST', url: 'https://gmail.googleapis.com/gmail/v1/users/me/settings/forwardingAddresses', body: {} }), /forwarding/);
  assert.throws(() => googleApiCheck({ method: 'PUT', url: 'https://gmail.googleapis.com/gmail/v1/users/me/settings/autoForwarding', body: {} }), /forwarding/);
  assert.throws(() => googleApiCheck({ method: 'POST', url: 'https://www.googleapis.com/drive/v3/files/abc/permissions', body: { type: 'anyone', role: 'reader' } }), /private/);
  assert.equal(googleApiCheck({ method: 'POST', url: 'https://www.googleapis.com/drive/v3/files/abc/permissions', body: { type: 'user', role: 'reader', emailAddress: 'a@b.c' } }).method, 'POST');
});

test('the Google script has the api op with the same guards, and asks for the wide permissions', () => {
  const s = fs.readFileSync(new URL('../google-extras.gs.txt', import.meta.url), 'utf8');
  assert.match(s, /b\.op === 'api'/);
  assert.match(s, /googleapis\\\.com/);
  assert.match(s, /forwardingAddresses\|delegates\|autoForwarding/);
  assert.match(s, /no anyone permission/);
  assert.match(s, /CalendarApp\.getDefaultCalendar\(\)/);
});

test('the manifest asks for every permission, including new Apps Script projects (request 157)', () => {
  const m = JSON.parse(fs.readFileSync(new URL('../google-extras-manifest.json', import.meta.url), 'utf8'));
  for (const sc of ['https://mail.google.com/', 'https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/script.external_request', 'https://www.googleapis.com/auth/script.projects', 'https://www.googleapis.com/auth/script.deployments', 'https://www.googleapis.com/auth/contacts', 'https://www.googleapis.com/auth/userinfo.email'])
    assert.ok(m.oauthScopes.includes(sc), sc);
  assert.equal(m.dependencies.enabledAdvancedServices[0].userSymbol, 'People');
  assert.equal(googleApiCheck({ method: 'POST', url: 'https://script.googleapis.com/v1/projects', body: { title: 'x' } }).method, 'POST');
  const p = fs.readFileSync(new URL('../.github/owner12-prompt.md', import.meta.url), 'utf8');
  assert.match(p, /SEND HIM A MAIL/);
  assert.match(p, /application\/vnd\.google-apps\.script"/);
  assert.match(p, /uploadType=media/);
  assert.ok(m.oauthScopes.includes('https://www.googleapis.com/auth/drive.scripts'));
});
