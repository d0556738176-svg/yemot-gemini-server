import test from 'node:test';
import assert from 'node:assert/strict';
import { mapsBusinessHours } from '../maps-hours.js';
const hrs = { Sunday: '8 AM–6 PM', Monday: '8 AM–6 PM', Tuesday: '8 AM–6 PM', Wednesday: '8 AM–6 PM', Thursday: '8 AM–6 PM', Friday: 'Closed', Saturday: 'Closed' };
const mk = places => async () => ({ ok: true, json: async () => ({ places }) });
test('clinic titled only by neighbourhood is taken for the fund, flagged unconfirmed', async () => {
  const r = await mapsBusinessHours({ name: 'מרפאה כללית', place: 'רמות דוד', town: 'קרית גת' }, { keys: ['k1'], fetchImpl: mk([{ title: 'מרפאת רמות דוד - קרית גת', address: 'נתיבות שלום 16, קרית גת, ישראל', openingHours: hrs }]), log: {}, now: new Date('2026-12-06T09:00:00Z') });
  assert.equal(r.found, true); assert.equal(r.place.fundUnconfirmed, true); assert.equal(r.state.state, 'open');
});
test('another fund named in the listing is never taken', async () => {
  const r = await mapsBusinessHours({ name: 'מרפאה כללית', place: 'נווה זית', town: 'אשדוד' }, { keys: ['k2'], fetchImpl: mk([{ title: 'מרפאת נווה זית מאוחדת', address: 'אשדוד', openingHours: hrs }]), log: {} });
  assert.equal(r.found, false);
});

test('a health fund PHARMACY is not answered with the fund\'s complementary-medicine clinic', async () => {
  const comp = { title: 'שירותי בריאות כללית - רפואה משלימה קרית גת', address: 'שדרות מלכי ישראל 178, קרית גת', openingHours: hrs };
  const none = await mapsBusinessHours({ name: 'בית מרקחת כללית', place: 'רמות דוד', town: 'קרית גת' }, { keys: ['k3'], fetchImpl: mk([comp]), log: {} });
  assert.equal(none.found, false);
  const ph = { title: 'בית מרקחת כללית רמות דוד', address: 'נתיבות שלום 16, קרית גת', type: 'בית מרקחת', openingHours: hrs };
  const ok = await mapsBusinessHours({ name: 'בית מרקחת כללית ברמות', place: 'רמות דוד', town: 'קרית גת ' }, { keys: ['k4'], fetchImpl: mk([comp, ph]), log: {} });
  assert.equal(ok.found, true);
  assert.match(ok.place.title, /בית מרקחת/);
});
