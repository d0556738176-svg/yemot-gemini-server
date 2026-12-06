// A named business's opening hours from its Google Maps listing (owner, 28.11):
// "Is Rami Levy in the Hasdera mall in Beit Shemesh open now?" got no answer
// because the open map (OpenStreetMap) has no hours for most shops and the web
// pages rarely state one branch's hours. Google's listing does, for almost every
// business; it is read through Serper's maps search (one request, cached), the
// listing that matches the business and the town is chosen, and "open now /
// until when / when it opens" is worked out here for this minute, Israel time.

import { spokenTime } from './place-tools.js';

const DAYS_EN = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAYS_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const SPOKEN_DAY = ['יום ראשון', 'יום שני', 'יום שלישי', 'יום רביעי', 'יום חמישי', 'יום שישי', 'שבת'];

const cache = new Map();
function cached(key, ms, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value;
  const value = Promise.resolve().then(fn).catch(e => { cache.delete(key); throw e; });
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 400) cache.delete(cache.keys().next().value);
  return value;
}

const plain = s => String(s || '').toLowerCase().replace(/[״"׳'`\-–־.,()]/g, ' ').replace(/קריית/gu, 'קרית').replace(/\s+/g, ' ').trim();
// "+972 2 561 3580" -> "02-561-3580"; "..., בית שמש, 9903024, ישראל" -> "..., בית שמש".
export const localPhone = p => { const d = String(p || '').replace(/[^\d+]/g, ''); const m = d.match(/^\+?972(\d{1,2})(\d{3})(\d{4})$/); return m ? '0' + m[1] + '-' + m[2] + '-' + m[3] : String(p || ''); };
export const cleanAddress = a => String(a || '').replace(/,?\s*(?:ישראל|Israel)\s*$/u, '').replace(/,\s*\d{5,7}(?=,|$)/g, '').trim();
const STOP = new Set(['סניף', 'חנות', 'הסניף', 'החנות', 'של', 'את', 'ב', 'ה', 'פתוח', 'פתוחה', 'עכשיו', 'היום', 'קניון', 'הקניון', 'מרכז', 'שעות', 'פתיחה']);
const FUNDS = new Set(['כללית', 'מכבי', 'מאוחדת', 'לאומית']);
const FUND_FULL = { כללית: 'שירותי בריאות כללית', מכבי: 'מכבי שירותי בריאות', מאוחדת: 'מאוחדת שירותי בריאות', לאומית: 'לאומית שירותי בריאות' };
const wordsOf = s => plain(s).split(' ').filter(w => w.length >= 2 && !STOP.has(w));
// "ברמי" / "הרמי" / "לרמי" still match "רמי".
const has = (hay, w) => hay.includes(w) || (w.length > 3 && /^[בהלו]/u.test(w) && hay.includes(w.slice(1)));

/** "7 AM–11 PM" / "07:00–23:00" / "8:30AM-1PM, 4–7PM" → [[startMin, endMin], ...]; [] = closed; null = unknown. */
export function parseDayHours(text) {
  const t = String(text || '').replace(/ | | /g, ' ').trim();
  if (!t) return null;
  if (/closed|סגור/i.test(t) && !/\d/.test(t)) return [];
  if (/24\s*(?:hours|שעות)|open 24|פתוח 24|מסביב לשעון/i.test(t)) return [[0, 1440]];
  const out = [];
  for (const part of t.split(/[,;،]|\s+ו(?=\d)/u)) {
    const m = part.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm|לפנה"?צ|אחה"?צ|בבוקר|בערב)?\s*(?:[–—\-עד]+|\bto\b)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|לפנה"?צ|אחה"?צ|בבוקר|בערב)?/iu);
    if (!m) continue;
    const pm = x => /pm|אחה|בערב/i.test(x || ''), am = x => /am|לפנה|בבוקר/i.test(x || '');
    let h1 = Number(m[1]), h2 = Number(m[4]);
    const m1 = Number(m[2] || 0), m2 = Number(m[5] || 0);
    // "4–7 PM": the first time shares the second's half of the day when it has none.
    const s1 = m[3] || (m[6] && h1 <= h2 ? m[6] : ''), s2 = m[6] || '';
    if (pm(s1) && h1 < 12) h1 += 12; if (am(s1) && h1 === 12) h1 = 0;
    if (pm(s2) && h2 < 12) h2 += 12; if (am(s2) && h2 === 12) h2 = 0;
    let a = h1 * 60 + m1, b = h2 * 60 + m2;
    if (b <= a) b += 1440; // past midnight (Saturday night 8 PM–1 AM)
    if (a < 1440) out.push([a, b]);
  }
  return out.length ? out : null;
}

/** Google's openingHours object (English or Hebrew day names) → week[0..6] of ranges (null = unknown). */
export function parseWeek(openingHours) {
  const week = Array(7).fill(null);
  if (!openingHours || typeof openingHours !== 'object') return week;
  for (const [day, val] of Object.entries(openingHours)) {
    const d = plain(day);
    let i = DAYS_EN.findIndex(x => d.startsWith(x.slice(0, 3)));
    if (i < 0) i = DAYS_HE.findIndex(x => d === x || d === 'יום ' + x || d.endsWith(' ' + x));
    if (i < 0 && /שבת/u.test(d)) i = 6;
    if (i >= 0) week[i] = parseDayHours(Array.isArray(val) ? val.join(', ') : val);
  }
  return week;
}

function israelClock(now) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(now).map(x => [x.type, x.value]));
  return { day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), min: Number(p.hour) % 24 * 60 + Number(p.minute) };
}
// In words, the way the phone voice says times ("שבע וחצי בערב"); midnight is "חצות".
export const spokenClock = min => {
  min = ((min % 1440) + 1440) % 1440;
  if (min === 0) return 'חצות';
  return spokenTime(String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0')).replace(' בדיוק', '');
};
export const rangesText = r => r == null ? 'לא ידוע' : !r.length ? 'סגור' : r.map(([a, b]) => b - a >= 1440 ? '24 שעות' : 'מ' + spokenClock(a) + ' עד ' + spokenClock(b)).join(' ו');

/** Open now? { state: 'open'|'closed'|'unknown', until, opensDay, opensAt, today, tomorrow } */
export function openStateNow(week, now = new Date()) {
  const { day, min } = israelClock(now);
  const today = week[day], yesterday = week[(day + 6) % 7];
  if (today == null && yesterday == null) return { state: 'unknown' };
  // Last night's hours that run past midnight count first.
  for (const [a, b] of yesterday || []) if (b > 1440 && min < b - 1440) return { state: 'open', until: b - 1440, today: rangesText(today), tomorrow: rangesText(week[(day + 1) % 7]) };
  for (const [a, b] of today || []) if (min >= a && min < b) return { state: 'open', until: b, today: rangesText(today), tomorrow: rangesText(week[(day + 1) % 7]) };
  if (today == null) return { state: 'unknown' };
  // Closed: when it opens next (later today, or the next day it has hours).
  const later = (today || []).find(([a]) => a > min);
  if (later) return { state: 'closed', opensDay: 'היום', opensAt: later[0], today: rangesText(today), tomorrow: rangesText(week[(day + 1) % 7]) };
  for (let k = 1; k <= 7; k++) {
    const r = week[(day + k) % 7];
    if (r && r.length) return { state: 'closed', opensDay: k === 1 ? 'מחר' : 'ב' + SPOKEN_DAY[(day + k) % 7], opensAt: r[0][0], today: rangesText(today), tomorrow: rangesText(week[(day + 1) % 7]) };
  }
  return { state: 'closed', today: rangesText(today), tomorrow: rangesText(week[(day + 1) % 7]) };
}

/** Serper maps search: Google Maps listings, each with its opening hours when Google has them. */
export async function serperMaps(q, { keys = [], fetchImpl = fetch, timeoutMs = 5000, ll = '', log = console } = {}) {
  const query = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (!query || !keys.length) return [];
  return cached('maps|' + query + '|' + ll, 6 * 3600 * 1000, async () => {
    for (const key of keys) {
      try {
        const r = await fetchImpl('https://google.serper.dev/maps', { method: 'POST', signal: AbortSignal.timeout(timeoutMs), headers: { 'X-API-KEY': key, 'content-type': 'application/json' }, body: JSON.stringify({ q: query, gl: 'il', hl: 'iw', ...(ll ? { ll } : {}) }) });
        if (!r.ok) { log.warn?.('[MAPS_HOURS] Serper maps answered', { status: r.status }); continue; }
        const j = await r.json().catch(() => null);
        const places = (j?.places || []).map(p => ({ title: String(p.title || ''), address: String(p.address || ''), phone: String(p.phoneNumber || ''), type: String(p.type || ''), lat: Number(p.latitude), lon: Number(p.longitude), website: String(p.website || ''), openingHours: p.openingHours || null })).filter(p => p.title);
        log.info?.('[MAPS_HOURS] Google map listings', { found: places.length, withHours: places.filter(p => p.openingHours).length });
        return places;
      } catch (e) { log.warn?.('[MAPS_HOURS] Serper maps failed', String(e?.message || e).slice(0, 80)); }
    }
    throw new Error('maps search unavailable');
  });
}

/**
 * The business he named, in the town (and mall / street) he named: its Google
 * listing with this minute's open state. Returns null when nothing fits for sure.
 */
export async function mapsBusinessHours({ name = '', place = '', town = '' } = {}, { keys = [], fetchImpl = fetch, log = console, now = new Date(), geo = null } = {}) {
  let bw = wordsOf(name);
  if (!bw.length || !keys.length) return null;
  // A health fund is named on the map "שירותי בריאות כללית - מרפאת ..." (03.12: "מרפאה כללית"
  // never matched it, so a Meuhedet clinic's hours were read out as Clalit's): the fund is the name.
  const fund = bw.find(w => FUNDS.has(w));
  if (fund) bw = [fund];
  const ll = geo && Number.isFinite(geo.lat) ? '@' + geo.lat.toFixed(4) + ',' + geo.lon.toFixed(4) + ',14z' : '';
  const q = [name, place, town].filter(Boolean).join(' ');
  let places = await serperMaps(q, { keys, fetchImpl, ll, log }).catch(() => []);
  if (!places.length && place) places = await serperMaps([name, town].filter(Boolean).join(' '), { keys, fetchImpl, ll, log }).catch(() => []);
  if (fund) {
    // Another way the same listing is titled; the lists are merged (same title+address once).
    const seenP = new Set(places.map(p => p.title + '|' + p.address));
    const alt = [FUND_FULL[fund] + ' ' + [place, town].filter(Boolean).join(' '), 'מרפאת ' + fund + ' ' + [place, town].filter(Boolean).join(' ')];
    for (const aq of alt) for (const p of await serperMaps(aq, { keys, fetchImpl, ll, log }).catch(() => [])) if (!seenP.has(p.title + '|' + p.address)) { seenP.add(p.title + '|' + p.address); places.push(p); }
  }
  const tw = wordsOf(town), pw = wordsOf(place);
  const wantPharm = /מרקחת|פארם|pharm/iu.test(name);
  let scored = places.map(p => {
    const hay = plain(p.title + ' ' + p.address);
    const nameOk = bw.every(w => has(plain(p.title), w) || has(hay, w));
    const townOk = !tw.length || tw.every(w => has(hay, w)) || (geo && Number.isFinite(p.lat) && Math.hypot(p.lat - geo.lat, (p.lon - geo.lon) * 0.85) < 0.06);
    const placeHits = pw.filter(w => has(hay, w)).length;
    // A fund's ordinary clinic, not its pharmacy / complementary medicine / dental branch.
    // He asked for the fund's PHARMACY (03.12 live: it answered the complementary-medicine clinic): only a pharmacy listing fits.
    if (fund && wantPharm && !/מרקחת|פארם|pharm/iu.test(p.title + ' ' + p.type)) return { p, ok: false, score: 0 };
    const fundScore = fund ? (/רפואה משלימה|בית מרקחת|שיניים|סמייל|smile|אופטיק|תינוק|טיפת חלב|מכון|פיזיו/iu.test(p.title + ' ' + p.type) && !/רפואה משלימה|מרקחת|שיניים|סמייל/u.test(name) ? -3 : /מרפאת|שירותי בריאות|סניף/u.test(p.title) ? 1 : 0) : 0;
    // A fund's dental / complementary-medicine / optics listing is not its clinic (03.12 live: "Clalit Smile", a dental clinic, answered for the clinic in Ramot David).
    if (fund && fundScore < 0) return { p, ok: false, score: 0 };
    return { p, ok: nameOk && townOk, score: placeHits * 2 + (p.openingHours ? 1 : 0) + fundScore };
  }).filter(x => x.ok)
    // 03.12 live: a bare "כללית" listing with no hours was picked over the clinic: a fund listing without hours is used only when no other has them,
    // and a title that carries the neighbourhood he named is the clinic itself.
    .filter((x, _, arr) => !fund || x.p.openingHours || !arr.some(y => y.p.openingHours))
    .map(x => ({ ...x, score: x.score + (fund && pw.length && pw.every(w => has(plain(x.p.title), w)) ? 3 : 0) }))
    .sort((a, b) => b.score - a.score);
  log.info?.('[MAPS_HOURS] picked', { q, top: scored.slice(0, 3).map(x => x.p.title + ' | ' + cleanAddress(x.p.address) + ' | ' + x.score + (x.p.openingHours ? '' : ' nohours')).join(' ; ').slice(0, 400) });
  // Clalit's clinic in a neighbourhood is titled just "מרפאת רמות דוד" (03.12): a clinic whose
  // title carries the neighbourhood he named (and no other fund) is a candidate too.
  // 03.12 live: with a neighbourhood named, a fund listing elsewhere in town ("כללית, העצמאות 38",
  // "כללית, קיבוץ גת") is never taken as the clinic there; the neighbourhood's own listings are.
  if (fund && pw.length) {
    const inPlace = x => pw.every(w => has(plain(x.title + ' ' + x.address), w));
    const placed = scored.filter(x => inPlace(x.p));
    const alt = wantPharm ? [] : places.filter(p => /^מרפאת/u.test(p.title.trim()) && pw.every(w => has(plain(p.title), w)) && ![...FUNDS].some(o => o !== fund && plain(p.title + ' ' + p.address).includes(o)) && !/רפואה משלימה|מרקחת|שיניים|ערב|מוקד/u.test(p.title) && !placed.some(x => x.p.title === p.title && x.p.address === p.address) && (!tw.length || tw.every(w => has(plain(p.title + ' ' + p.address), w)) || (geo && Number.isFinite(p.lat) && Math.hypot(p.lat - geo.lat, (p.lon - geo.lon) * 0.85) < 0.06)))
      .sort((a, b) => (b.openingHours ? 1 : 0) - (a.openingHours ? 1 : 0)).map(p => ({ p: { ...p, fundUnconfirmed: !plain(p.title + ' ' + p.address).includes(fund) }, ok: true, score: 4 + (p.openingHours ? 1 : 0) }));
    scored = [...placed.map(x => ({ ...x, score: x.score + 2 })), ...alt].sort((a, b) => b.score - a.score);
    if (!scored.length) {
      // No clinic listing at that place: its other units (evening clinic, pharmacy) still answer.
      const units = await fundUnits({ fund, place, town, main: null }, { keys, fetchImpl, ll, log, now, geo, firstPlaces: places }).catch(() => []);
      const u = wantPharm ? units.find(x => x.kind === 'pharmacy') : (units.find(x => x.kind === 'clinic') || units[0]);
      if (u) scored = [{ p: { title: u.title, address: u.address, phone: u.phone, openingHours: null, _unit: u }, ok: true, score: 3 }];
    }
    log.info?.('[MAPS_HOURS] fund place pick', { place, top: scored.slice(0, 2).map(x => x.p.title + ' | ' + cleanAddress(x.p.address)).join(' ; ') });
  }
  // He named a mall or street: a listing that does not mention it is another
  // branch (live check: "Super-Pharm in the Zahav mall" got the Gallery branch).
  // One branch only in that town: that is the one he means.
  if (pw.length && scored.length > 1 && !(scored[0].score >= 2)) return { found: false, otherBranch: true, candidates: scored.slice(0, 3).map(x => x.p.title + ', ' + x.p.address) };
  if (!scored.length) return { found: false, candidates: places.slice(0, 3).map(p => p.title + ', ' + p.address) };
  const pick = { ...scored[0].p, address: cleanAddress(scored[0].p.address), phone: localPhone(scored[0].p.phone) }, week = pick._unit ? pick._unit.week : parseWeek(pick.openingHours), st = pick._unit ? pick._unit.state : openStateNow(week, now);
  const others = scored.slice(1, 3).map(x => x.p);
  const nowText = spokenClock(israelClock(now).min);
  const line = st.state === 'open' ? 'פתוח עכשיו (השעה ' + nowText + '), עד ' + spokenClock(st.until) + '.'
    : st.state === 'closed' ? 'סגור עכשיו (השעה ' + nowText + ')' + (st.opensAt != null ? ', נפתח ' + st.opensDay + ' ב' + spokenClock(st.opensAt) : '') + '.'
      : 'לא רשומות שעות פתיחה ליום הזה.';
  const text = 'לפי הרישום של העסק בגוגל מפות: ' + pick.title + (pick.address ? ', כתובת: ' + pick.address : '') + (pick.phone ? ', טלפון: ' + pick.phone : '') + '.\n' +
    line + (st.today ? ' שעות היום: ' + st.today + '.' : '') + (st.tomorrow ? ' שעות מחר: ' + st.tomorrow + '.' : '') +
    (others.length ? '\nעוד סניפים שנמצאו: ' + others.map(o => o.title + (o.address ? ' (' + o.address + ')' : '')).join('; ') + '.' : '') +
    '\nהשעות לפי גוגל; בחגים ובימים מיוחדים הן עשויות להשתנות.';
  // 03.12 (owner): a health fund's neighbourhood clinic has sister units at the
  // same place - the evening clinic / urgent-care centre and the pharmacy - with
  // their own hours ("Clalit in Ramot David" must say the evening clinic is open
  // now when the day clinic is closed). They are looked up too and returned.
  let units = [];
  if (fund) {
    units = await fundUnits({ fund, place, town, main: pick }, { keys, fetchImpl, ll, log, now, geo, firstPlaces: places }).catch(() => []);
  }
  // The neighbourhood clinic's listing does not name the fund, but a unit at the same address does: it is the fund's.
  if (pick.fundUnconfirmed && units.some(u => plain(u.title).includes(fund) && pick.address && plain(u.address).startsWith(plain(pick.address).replace(/\s+\d.*$/, '')))) pick.fundUnconfirmed = false;
  const unitsText = units.length ? '\nיחידות נוספות של ' + fund + ' באותו מקום (לפי גוגל מפות):\n' + units.map(u => '- ' + u.kindName + ': ' + u.title + (u.address ? ', כתובת: ' + u.address : '') + (u.phone ? ', טלפון: ' + u.phone : '') + '. ' + u.line + (u.state.today ? ' שעות היום: ' + u.state.today + '.' : '') + (u.state.tomorrow ? ' שעות מחר: ' + u.state.tomorrow + '.' : '')).join('\n') : '';
  return { found: true, place: pick, state: st, week, text: text + unitsText, spoken: pick.title + ' ' + line, units, fund: fund || '' };
}

const UNIT_KIND = t => /מרקחת|פארם|pharm/iu.test(t) ? 'pharmacy' : /ערב|מוקד|רפואה דחופה|דחוף|terem|טרם/iu.test(t) ? 'evening' : /רפואה משלימה|שיניים|סמייל|smile|אופטיק|טיפת חלב|פיזיו|מכון/iu.test(t) ? '' : /מרפא|שירותי בריאות|סניף/u.test(t) ? 'clinic' : '';
const KIND_NAME = { pharmacy: 'בית מרקחת', evening: 'מרפאת ערב / מוקד רפואה דחופה', clinic: 'מרפאה' };
function stateLine(st, now) {
  const nowText = spokenClock(israelClock(now).min);
  return st.state === 'open' ? 'פתוח עכשיו (השעה ' + nowText + '), עד ' + spokenClock(st.until) + '.'
    : st.state === 'closed' ? 'סגור עכשיו (השעה ' + nowText + ')' + (st.opensAt != null ? ', נפתח ' + st.opensDay + ' ב' + spokenClock(st.opensAt) : '') + '.'
      : 'לא רשומות שעות ליום הזה.';
}
/** The fund's other units (evening clinic, pharmacy, clinic) at the same neighbourhood / address. */
export async function fundUnits({ fund, place = '', town = '', main = null }, { keys = [], fetchImpl = fetch, ll = '', log = console, now = new Date(), geo = null, firstPlaces = [] } = {}) {
  const where = [place, town].filter(Boolean).join(' ');
  const qs = ['מרפאת ערב ' + fund + ' ' + where, fund + ' בית מרקחת ' + where, 'מוקד רפואה דחופה ' + fund + ' ' + where];
  const all = [...firstPlaces];
  for (const r of await Promise.allSettled(qs.map(q => serperMaps(q, { keys, fetchImpl, ll, log })))) if (r.status === 'fulfilled') all.push(...r.value);
  const pw = wordsOf(place), tw = wordsOf(town);
  const mainAddr = plain(cleanAddress(main?.address || '')).replace(/\s+\d.*$/, '');
  const seen = new Set([plain((main?.title || '') + '|' + cleanAddress(main?.address || ''))]);
  const out = [];
  for (const p of all) {
    const key = plain(p.title + '|' + cleanAddress(p.address));
    if (seen.has(key)) continue; seen.add(key);
    const hay = plain(p.title + ' ' + p.address + ' ' + p.type);
    const kind = UNIT_KIND(p.title + ' ' + p.type);
    if (!kind) continue;
    // Another fund's unit is never his.
    if ([...FUNDS].some(o => o !== fund && hay.includes(o))) continue;
    const sameAddr = mainAddr && plain(cleanAddress(p.address)).startsWith(mainAddr);
    const placeOk = pw.length ? pw.every(w => has(hay, w)) : false;
    const townOk = !tw.length || tw.every(w => has(hay, w)) || (geo && Number.isFinite(p.lat) && Math.hypot(p.lat - geo.lat, (p.lon - geo.lon) * 0.85) < 0.06);
    if (!(sameAddr || (placeOk && townOk))) continue;
    if (!(hay.includes(fund) || sameAddr || placeOk)) continue;
    const week = parseWeek(p.openingHours), st = openStateNow(week, now);
    out.push({ kind, kindName: KIND_NAME[kind], title: p.title, address: cleanAddress(p.address), phone: localPhone(p.phone), state: st, week, line: stateLine(st, now) });
    if (out.length >= 4) break;
  }
  log.info?.('[MAPS_HOURS] fund units', { fund, found: out.length, kinds: out.map(u => u.kind).join(',') });
  return out;
}
