import test from 'node:test';
import assert from 'node:assert/strict';
import { folderItems, itemTitle, createExt14Handler } from '../ext14-player.js';

test('ext 14: folders and recordings of the folder, in order', () => {
  const it = folderItems({ dirs: [{ name: '2', extTitle: 'שיעורים' }, { name: '1' }], files: [{ name: '010.mp3' }, { name: '002.wav' }, { name: 'ext.ini' }, { name: 'M1000.wav' }] }, '/14');
  assert.deepEqual(it.map(x => x.path), ['/14/1', '/14/2', '/14/002', '/14/010']);
  assert.equal(itemTitle(it[1]), 'תיקייה שיעורים'); assert.equal(itemTitle(it[2]), 'הקלטה מספר 2');
});

test('ext 14: choosing a recording plays it and then the next one, through the API (no ads); * to the main menu', async () => {
  const plays = [], keys = ['3', 'None', '*'];
  let folder = null;
  const call = { read: async (items) => { const f = items.find(x => x.type === 'file'); if (f) { plays.push(f.data); return keys.shift(); } return plays.length ? '*' : '1'; },
    go_to_folder: p => { folder = p; } };
  const h = createExt14Handler({ listDir: async () => ({ files: [{ name: '001.wav' }, { name: '002.wav' }, { name: '003.wav' }] }) });
  await h(call);
  assert.deepEqual(plays, ['/14/001', '/14/002', '/14/003']); assert.equal(folder, '/');
});

test('main menu text: every extension by its title, 14 read as "1 4"', async () => {
  const { menuText } = await import('../owner-line.js');
  const t = menuText([{ n: 0, title: 'חיוג לכל מספר' }, { n: 2, title: '' }, { n: 14, title: '' }]);
  assert.match(t, /^שלום וברכה, הגעתם למערכת\. לחיוג לכל מספר הקש 0\./); assert.match(t, /לשירים, סרטונים וחיפוש בכל האתרים הקש 2\./); assert.match(t, /לשמיעת קבצים ללא פרסומות הקש 1 4\.$/);
  assert.match(menuText([{ n: 7, title: 'השירים החדשים' }]), /לשירים החדשים הקש 7/);
});
