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

test('a fund\'s dental (Smile) listing is not taken for its clinic; the neighbourhood clinic is', async () => {
  const smile = { title: 'כללית סמייל קרית גת', address: 'שדרות מלכי ישראל 178, קרית גת', type: 'מרפאת שיניים', openingHours: hrs };
  const clinic = { title: 'מרפאת רמות דוד - קרית גת', address: 'נתיבות שלום 16, קרית גת, ישראל', openingHours: hrs };
  const r = await mapsBusinessHours({ name: 'מרפאה כללית', place: 'רמות דוד', town: 'קרית גת' }, { keys: ['k5'], fetchImpl: mk([smile, clinic]), log: {}, now: new Date('2026-12-06T09:00:00Z') });
  assert.equal(r.found, true); assert.match(r.place.title, /רמות דוד/);
  const only = await mapsBusinessHours({ name: 'מרפאה כללית', place: 'רמות אחרות', town: 'קרית גת' }, { keys: ['k6'], fetchImpl: mk([smile]), log: {} });
  assert.equal(only.found, false);
});
test('speech "בקעת גת" is Kiryat Gat', async () => {
  const { fixHeardTown } = await import('../ext3-brain.js');
  assert.equal(fixHeardTown('מרפאת כללית ברמות דוד בקעת גת'), 'מרפאת כללית ברמות דוד קרית גת');
  assert.equal(fixHeardTown('מרפאת כללית רמות דוד כההד גת'), 'מרפאת כללית רמות דוד קרית גת');
  assert.equal(fixHeardTown('מרפאה בבקעת גת'), 'מרפאה בקרית גת');
});

test('place words are read from a hours question when the planner gave none', async () => {
  const { hoursPlaceFromText } = await import('../ext3-brain.js');
  assert.deepEqual(hoursPlaceFromText('האם מרפאת כללית ברמות דוד קרית גת פתוחה עכשיו'), { place: 'רמות דוד', town: 'קרית גת' });
  assert.deepEqual(hoursPlaceFromText('מה שעות הפעילות של מכבי בבית שמש'), { place: '', town: 'בית שמש' });
});

test('hours place read from a sentence with no "ב" prefix', async () => {
  const { hoursPlaceFromText } = await import('../ext3-brain.js');
  const r = hoursPlaceFromText('מרפאת כללית רמות דוד קרית גת האם היא פתוחה עכשיו');
  assert.equal(r.place, 'רמות דוד');
  assert.match(r.town, /גת/);
});

test('map hours: "קריית גת" (double yod) matches a listing written "קרית גת"', async () => {
  const { mapsBusinessHours } = await import('../maps-hours.js');
  const fetchImpl = async () => ({ ok: true, json: async () => ({ places: [
    { title: 'מרפאת רמות דוד', address: 'נתיבות שלום 16, קרית גת', openingHours: { Thursday: '8 AM–7 PM', Friday: '8 AM–12 PM' } }] }) });
  const r = await mapsBusinessHours({ name: 'מרפאה כללית', place: 'רמות דוד', town: 'קריית גת' }, { keys: ['k'], fetchImpl, log: {} });
  assert.equal(r.found, true);
});

test('3.12 live: a fund listing elsewhere in town is not the neighbourhood clinic; the neighbourhood clinic and its evening clinic are', async () => {
  const other = { title: 'כללית', address: 'שדרות העצמאות 38, אשקלון', openingHours: null };
  const clinic = { title: 'מרפאת גני טל', address: 'הנרקיס 16, אשקלון, ישראל', openingHours: hrs };
  const evening = { title: 'מרפאת ערב גני טל - מוקד רפואה דחופה', address: 'הנרקיס 16, אשקלון, ישראל', type: 'מרפאה', openingHours: { Thursday: '6–9 PM' } };
  const r = await mapsBusinessHours({ name: 'כללית', place: 'גני טל', town: 'אשקלון' }, { keys: ['k9'], fetchImpl: mk([other, clinic, evening]), log: {}, now: new Date('2026-12-03T17:30:00Z') });
  assert.equal(r.found, true); assert.equal(r.place.title, 'מרפאת גני טל');
  const ev = r.units.find(u => u.kind === 'evening');
  assert.ok(ev); assert.equal(ev.state.state, 'open');
  const none = await mapsBusinessHours({ name: 'כללית', place: 'נווה ים', town: 'אשקלון' }, { keys: ['k10'], fetchImpl: mk([other]), log: {} });
  assert.equal(none.found, false);
});
