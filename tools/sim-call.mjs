// 27.12: simulated phone calls, as Yemot makes them (GET with ApiCallId; each answer of a read comes back
// under its val_name). Prints what the caller would hear at each step (short).
//   node tools/sim-call.mjs '<json list of calls>'   call = { name, url, add:{..}, keys:[...] }
const calls = JSON.parse(process.argv[2] || '[]');
const PHONE = process.env.SIM_PHONE || '0556738176';
const short = t => String(t).replace(/\s+/g, ' ').slice(0, 700);
for (const c of calls) {
  const id = 'sim' + Date.now() + Math.floor(Math.random() * 1e6);
  const base = { ApiCallId: id, ApiPhone: PHONE, ApiDID: process.env.SIM_DID || '', ApiExtension: c.ext || '', ApiTime: String(Math.floor(Date.now() / 1000)), ...(c.add || {}) };
  const vals = {};
  console.log('\n=== ' + c.name);
  let keys = [...(c.keys || [])], answer = '';
  for (let step = 0; step <= keys.length; step++) {
    const u = new URL(c.url); for (const [k, v] of Object.entries({ ...base, ...vals })) u.searchParams.set(k, v);
    const t0 = Date.now();
    let r;
    try { r = await fetch(u, { signal: AbortSignal.timeout(c.timeout || 90000) }); answer = await r.text(); }
    catch (e) { console.log('  step ' + step + ': NO ANSWER ' + String(e?.message || e).slice(0, 100)); break; }
    console.log('  step ' + step + ' [' + r.status + ', ' + ((Date.now() - t0) / 1000).toFixed(1) + 's]: ' + short(decodeURIComponent(answer.replace(/\+/g, ' '))));
    if (step === keys.length) break;
    const m = answer.match(/read=.*?=([A-Za-z0-9_]+),/);
    if (!m) { console.log('  (no question to answer; stop)'); break; }
    vals[m[1]] = keys[step];
  }
  if (c.hangup !== false) { const u = new URL(c.url); for (const [k, v] of Object.entries({ ...base, ...vals, hangup: 'yes' })) u.searchParams.set(k, v); await fetch(u).catch(() => {}); }
}
// wait, then hear the free engine's answers (key 6)
if (process.env.SIM_ANSWERS) {
  await new Promise(r => setTimeout(r, 150000));
  const c = { name: 'answers', url: process.env.SIM_ANSWERS, keys: ['6', '1'] };
  const id = 'simA' + Date.now(); const vals = {}; let answer = '';
  console.log('\n=== 12 free engine answers');
  for (let step = 0; step <= c.keys.length; step++) {
    const u = new URL(c.url); for (const [k, v] of Object.entries({ ApiCallId: id, ApiPhone: '0556738176', ApiExtension: '/12', ...vals })) u.searchParams.set(k, v);
    answer = await (await fetch(u)).text();
    console.log('  step ' + step + ': ' + decodeURIComponent(answer.replace(/\+/g, ' ')).replace(/\s+/g, ' ').slice(0, 1500));
    const m = answer.match(/read=.*?=([A-Za-z0-9_]+),/); if (!m || step === c.keys.length) break; vals[m[1]] = c.keys[step];
  }
}
