import test from 'node:test';
import assert from 'node:assert/strict';
import { correctNames, mishearings, support } from './youtube-suggest.js';
import { smartYouTubeSearch, otherScript } from './youtube-smart-search.js';
// What YouTube's own search box answered on 29.12.2026.
const REAL = { 'דוד גדסי': ['דוד גדסי', 'דוד גדסי געגועים', 'דוד גדסי ואלייצור', 'דוד גדסי אבא תחדש אותי', 'דוד גדסי חדש', 'דוד גדסי לך אלי'], 'דוד אגסי': ['דוד אגסי', 'דוד פסיג', 'דוד זיגמן'], 'אברהם פריד': ['אברהם פריד', 'אברהם פריד אבא', 'אברהם פריד חדש'], 'ישי ריבו': ['ישי ריבו', 'ישי ריבו לב שלי', 'ישי ריבו חדש'] };
const lookup = async q => REAL[q] || [];
test('29.12: "דוד אגדסי" heard on the phone is דוד גדסי, not דוד אגסי', async () => {
  const r = await correctNames('דוד אגדסי', { lookup }); assert.equal(r.query, 'דוד גדסי'); assert.equal(r.name, 'דוד גדסי');
  assert.equal((await correctNames('דוד אגדסי געגועים', { lookup })).query, 'דוד גדסי געגועים');
  assert.ok(mishearings('אגדסי').has('גדסי')); assert.equal(support('דוד אגסי', REAL['דוד אגסי']), 1);
});
test('a name YouTube knows is never changed; an unknown one with no close name stays', async () => {
  assert.equal(await correctNames('דוד גדסי', { lookup }), null); assert.equal(await correctNames('אברהם פריד', { lookup }), null);
  assert.equal(await correctNames('פלוני אלמוני', { lookup }), null); assert.equal(await correctNames('שיר', { lookup }), null);
  assert.equal(await correctNames('דוד אגדסי', { lookup: async () => { throw new Error('down'); } }), null);
});
test('the right name leads the results, the wrong person is out, and far scripts are out', async () => {
  const lists = { 'דוד אגדסי': ['ఏకాదశి ఉపవాసం', 'דוד אגסי כדיר'], 'דוד אגסי': ['פרשת ויקהל - דוד אגסי כדיר'], 'דוד גדסי': ['דוד גדסי - געגועים', 'דוד גדסי - לך אלי', 'שיר אחר', 'דוד גדסי אור', 'דוד גדסי אזכרה', 'एकादशी'] };
  const asked = [];
  const search = async q => { asked.push(q); const l = (lists[q] || []).map((title, i) => ({ videoId: q + i, title })); Object.defineProperty(l, 'nextPageToken', { value: null }); return l; };
  let sent = '';
  const fetchImpl = async (u, init) => { sent = init.body; return { ok: true, json: async () => ({ choices: [{ message: { content: '{"he":"דוד אגסי","en":"David Agassi","topics":[]}' } }] }) }; };
  const r = await smartYouTubeSearch('דוד אגדסי', { fetchImpl }, { GROQ_API_KEY: 'k' }, search, { webHints: async () => null, correctNames: t => correctNames(t, { lookup }) });
  assert.equal(r.searchedAs, 'דוד גדסי'); assert.match(r[0].title, /דוד גדסי/); assert.match(sent, /דוד גדסי/);
  assert.ok(!r.some(v => /אגסי|ఏ|एक/.test(v.title)), r.map(v => v.title).join('|')); assert.ok(!asked.includes('David Agassi'));
  assert.ok(otherScript('ఏకాదశి ఉపవాసం')); assert.ok(!otherScript('David Gadasi')); assert.ok(!otherScript('דוד'));
});
