#!/usr/bin/env bash
# Extension 12's Claude run: act in the owner's system directly.
#   tools/owner12-tool.sh yemot '{"cmd":"GetIVR2Dir","params":{"path":"ivr2:/"}}'
#   tools/owner12-tool.sh mail  '{"subject":"...","html":"...","inline":[{"url":"https://...jpg","cid":"p1"}],"files":[{"url":"..."}]}'
#   tools/owner12-tool.sh drive '{"file":{"url":"https://..."},"folder":"כינור דוד","share":false}'
#   tools/owner12-tool.sh status '{}'
# A JSON body may also come from a file: tools/owner12-tool.sh mail @body.json
set -euo pipefail
name=$1; body=${2:-'{}'}
[ "${body:0:1}" = "@" ] && body=$(cat "${body:1}")
# The proof comes from the run's helper (tools/owner12-proof.mjs): the agents'
# commands do not see GitHub's id-token variables themselves.
jwt=$(curl -s -m 25 http://127.0.0.1:47812/jwt 2>/dev/null || true)
if [ -z "$jwt" ] && [ -n "${ACTIONS_ID_TOKEN_REQUEST_URL:-}" ]; then
  jwt=$(curl -s -m 20 -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=yemot-owner12" | jq -r '.value // empty')
fi
[ -n "$jwt" ] || { echo '{"error":"no GitHub proof (id-token) in this run"}'; exit 1; }
printf '%s' "$body" | curl -s -m 900 -X POST -H "Authorization: Bearer $jwt" -H 'content-type: application/json' --data-binary @- "${OWNER12_SERVER:-$(cat /tmp/owner12-server 2>/dev/null || echo https://main.176-97-205-41.sslip.io)}/owner12/tool/$name"
echo
