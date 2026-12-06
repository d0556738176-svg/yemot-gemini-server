// timing of the bus timetable lookup (read-only, public APIs)
import { execSync } from 'node:child_process';
execSync('git clone -q --depth 1 https://github.com/d0556738176-svg/yemot-gemini-server.git /tmp/y && cd /tmp/y && npm i --omit=dev --ignore-scripts -s >/dev/null 2>&1 || true', { stdio: 'inherit', shell: '/bin/bash' });
const { travelFacts } = await import('/tmp/y/travel-tools.js');
for (const [from, to] of [['בית שמש', 'ירושלים'], ['בני ברק', 'ירושלים']]) {
  const t = Date.now();
  const log = { info: (...a) => console.log(Date.now() - t, ...a), warn: (...a) => console.log(Date.now() - t, ...a) };
  const f = await travelFacts({ from: { town: from }, to: { town: to }, mode: 'bus' }, { log, now: new Date('2026-12-06T17:40:00Z') }).catch(e => ({ e: String(e) }));
  console.log('TOTAL', Date.now() - t, (f.text || JSON.stringify(f)).slice(0, 1200));
}
