// Extension 12 (owner, 12.12): the agents of the owner12 run (Claude, Gemini,
// OpenCode) do not see GitHub's id-token variables - their commands run with
// a cleaned environment - so tools/owner12-tool.sh could not prove to the
// server that it is this run, and request 92 (news by mail) was not sent.
// This small helper starts in an early step (it keeps the variables), and
// gives a fresh signed GitHub proof on 127.0.0.1 only, for this job only.
import http from 'node:http';
const URL_ = process.env.ACTIONS_ID_TOKEN_REQUEST_URL, TOK = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
if (!URL_ || !TOK) { console.error('no id-token variables in this step'); process.exit(1); }
let cache = { at: 0, jwt: '' };
async function proof() {
  if (cache.jwt && Date.now() - cache.at < 4 * 60e3) return cache.jwt;
  const r = await fetch(URL_ + '&audience=yemot-owner12', { headers: { authorization: 'bearer ' + TOK }, signal: AbortSignal.timeout(20000) });
  const v = (await r.json()).value || '';
  if (v) cache = { at: Date.now(), jwt: v };
  return v;
}
http.createServer(async (req, res) => {
  if (req.url !== '/jwt') { res.writeHead(404); return res.end(); }
  try { const j = await proof(); res.writeHead(j ? 200 : 502); res.end(j); } catch { res.writeHead(502); res.end(); }
}).listen(47812, '127.0.0.1', () => console.log('proof helper ready'));
