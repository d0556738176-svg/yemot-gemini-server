#!/usr/bin/env bash
# Extension 12's Claude run: act in the owner's system directly.
#   tools/owner12-tool.sh yemot '{"cmd":"GetIVR2Dir","params":{"path":"ivr2:/"}}'
#   tools/owner12-tool.sh mail  '{"subject":"...","html":"...","inline":[{"url":"https://...jpg","cid":"p1"}],"files":[{"url":"..."}]}'
#   tools/owner12-tool.sh drive '{"file":{"url":"https://..."},"folder":"כינור דוד","share":false}'
#   tools/owner12-tool.sh status '{}'
# A JSON body may also come from a file: tools/owner12-tool.sh mail @body.json
set -euo pipefail
name=$1; body=${2:-'{}'}
# A body from a file is sent straight from the file (an upload piece is ~11 MB).
bodyfile=""; [ "${body:0:1}" = "@" ] && { bodyfile=${body:1}; body=""; }
# 19.12 (request 178: the engine made up an address for the owner and the mail bounced - he never got it).
# A mail to HIM leaves "to" empty (the server knows his address). Any other address must be written in
# one of his requests - an address nobody gave is refused here, before it is sent.
if [ "$name" = mail ]; then
  to=$({ if [ -n "$bodyfile" ]; then cat "$bodyfile"; else printf '%s' "$body"; fi; } | jq -r '.to // "" | if type=="array" then join(",") else . end' 2>/dev/null || true)
  if [ -n "$to" ]; then
    for a in $(printf '%s' "$to" | tr ',; ' '\n\n\n' | grep -v '^$'); do
      if ! grep -qiF -- "$a" /tmp/requests.json 2>/dev/null; then
        echo "{\"error\":\"refused: the address $a is not written in any of his requests. To send to HIM leave \\\"to\\\" empty (\\\"to\\\":\\\"\\\") - the server knows his address. Never make up an address.\"}"; exit 1
      fi
    done
  fi
fi
# The proof comes from the run's helper (tools/owner12-proof.mjs): the agents'
# commands do not see GitHub's id-token variables themselves.
jwt=$(curl -s -m 25 http://127.0.0.1:47812/jwt 2>/dev/null || true)
if [ -z "$jwt" ] && [ -n "${ACTIONS_ID_TOKEN_REQUEST_URL:-}" ]; then
  jwt=$(curl -s -m 20 -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=yemot-owner12" | jq -r '.value // empty')
fi
[ -n "$jwt" ] || { echo '{"error":"no GitHub proof (id-token) in this run"}'; exit 1; }
out=/tmp/owner12-last-$name.json
# 20.12 (owner, request 193): a log of every Yemot command of this run, so that a "done" answer
# without reading the change back can be caught (owner12-backup.js, verifyReadBack).
if [ "$name" = yemot ]; then
  { if [ -n "$bodyfile" ]; then cat "$bodyfile"; else printf '%s' "$body"; fi; } | jq -r '.cmd // empty' 2>/dev/null | head -1 | sed "s/^/$(date +%s) /" >> /tmp/owner12-toollog 2>/dev/null || true
fi
{ if [ -n "$bodyfile" ]; then cat "$bodyfile"; else printf '%s' "$body"; fi; } | curl -s -m 900 -X POST -H "Authorization: Bearer $jwt" -H 'content-type: application/json' --data-binary @- "${OWNER12_SERVER:-$(cat /tmp/owner12-server 2>/dev/null || echo https://main.176-97-205-33.sslip.io)}/owner12/tool/$name" > "$out"
# 18.12 (owner: save the free engine's keys): everything printed here is sent to the model again in
# EVERY later call. For the free engines (OWNER12_SHORT=1) a big answer is cut; the whole answer
# stays in the file, to read with jq/grep.
n=$(stat -c %s "$out")
if [ -n "${OWNER12_SHORT:-}" ] && [ "$n" -gt 16000 ]; then
  head -c 8000 "$out"; printf '\n...[cut: the answer is %s bytes. The WHOLE answer is in %s - read only what you need with jq or grep]\n' "$n" "$out"
else cat "$out"; echo; fi
