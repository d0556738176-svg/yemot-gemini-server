// Owner, 10.12: the morning report of extension 12 (key 6). This server's
// part: what happened in the last 24 hours in the replays (extension 5/9)
// and extension 11, and what the system fixed by itself (recorder restarts,
// holes filled from the channel's own stored stream, downloads tried again).
// Read-only: it only reads the state the services already keep.

export const DAY_MS = 24 * 3600e3;

// The Israel-time ids (YYYYMMDD-HH) of the full hours of the last 24 hours
// that should already be published: an hour is published from its end + a
// few minutes, so the newest hour that ended less than 25 minutes ago is not
// counted yet.
export function expectedHourIds(now = Date.now(), hours = 24) {
  const ids = [];
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  const id = ms => { const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map(x => [x.type, x.value])); return p.year + p.month + p.day + '-' + p.hour; };
  const lastEnded = Math.floor((now - 25 * 60000) / 3600e3) * 3600e3; // start of the hour after the last one counted
  for (let i = 1; i <= hours; i++) ids.push(id(lastEnded - i * 3600e3));
  return [...new Set(ids)];
}

// done: { '<key>/<id>': { minutes, at, file } } from tv-replay-folder's state.
export function replaySummary(channels, done, replayLog = [], recStatus = {}, fillLog = [], now = Date.now()) {
  const want = expectedHourIds(now);
  const since = now - DAY_MS;
  const out = [];
  for (const ch of channels) {
    const got = want.filter(id => done[ch.key + '/' + id]);
    const short = got.map(id => ({ id, minutes: Number(done[ch.key + '/' + id].minutes) || 0 })).filter(x => x.minutes < 59);
    const missing = want.filter(id => !done[ch.key + '/' + id]);
    const errors = replayLog.filter(x => x.key === ch.key && x.ok === false && Date.parse(x.at) >= since).length;
    const fills = fillLog.filter(x => x.key === ch.key && (x.ok || x.sec) && Date.parse(x.at) >= since);
    const rs = recStatus[ch.key] || {};
    out.push({ key: ch.key, title: ch.title, expected: want.length, published: got.length, short, missing,
      publishErrors: errors, filled: fills.length, filledSec: fills.reduce((a, x) => a + (Number(x.sec ?? x.gotSec) || 0), 0),
      recorder: rs.state || null, restarts: Number(rs.restarts) || 0 });
  }
  return out;
}

// Extension 11: per topic, files that came in the last day and how fresh the newest is.
export function newsSummary(topics, items, status = {}, now = Date.now()) {
  const since = now - DAY_MS;
  const out = [];
  for (const [k, t] of Object.entries(topics)) {
    const it = items[k] || [];
    const newest = it.map(e => e.at).filter(Boolean).sort().pop() || null;
    out.push({ topic: k, title: t.title, files: it.length, newToday: it.filter(e => Date.parse(e.at) >= since).length,
      minutesSinceNewest: newest ? Math.round((now - Date.parse(newest)) / 60000) : null });
  }
  const log = (status.log || []).filter(x => Date.parse(x.at) >= since);
  return { topics: out, queued: (status.queue || []).length, failed: log.filter(x => x.failed).length, gaveUp: log.filter(x => x.gaveUp).length,
    done: log.filter(x => x.done).length, botPauseUntil: status.botPauseUntil || null, lastPoll: status.lastPoll || null };
}
