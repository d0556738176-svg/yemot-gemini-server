#!/usr/bin/env bash
# Extension 12 (owner, 17.12): download a YouTube video or any media page through HIS server's
# extension-2 downloader (never from this GitHub computer - YouTube blocks it).
#   tools/owner12-media.sh "<YouTube id / address or media page address>" audio|video [height] [out-file]
# Writes the file (default: ./<title>.m4a or .mp4) and prints its path and title.
set -euo pipefail
v=$1; mode=${2:-audio}; height=${3:-720}; out=${4:-}
jwt=$(curl -s -m 25 http://127.0.0.1:47812/jwt 2>/dev/null || true)
if [ -z "$jwt" ] && [ -n "${ACTIONS_ID_TOKEN_REQUEST_URL:-}" ]; then
  jwt=$(curl -s -m 20 -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=yemot-owner12" | jq -r '.value // empty')
fi
[ -n "$jwt" ] || { echo '{"error":"no GitHub proof (id-token) in this run"}'; exit 1; }
srv=${OWNER12_SERVER:-$(cat /tmp/owner12-server 2>/dev/null || echo https://main.176-97-205-33.sslip.io)}
tmp=$(mktemp); hdr=$(mktemp)
code=$(jq -nc --arg v "$v" --arg m "$mode" --argjson h "$height" '{v:$v,mode:$m,height:$h}' | curl -s -m 2700 -D "$hdr" -o "$tmp" -w '%{http_code}' -X POST -H "Authorization: Bearer $jwt" -H 'content-type: application/json' --data-binary @- "$srv/owner12/media")
if [ "$code" != 200 ]; then cat "$tmp"; echo; rm -f "$tmp" "$hdr"; exit 1; fi
title=$(grep -i '^x-title:' "$hdr" | cut -d' ' -f2- | tr -d '\r' | python3 -c 'import sys,urllib.parse;print(urllib.parse.unquote(sys.stdin.read().strip()))')
ext=$([ "$mode" = video ] && echo mp4 || echo m4a)
[ -n "$out" ] || out="$(printf '%s' "${title:-media}" | tr '/\\:*?"<>|' '_________' | cut -c1-80).$ext"
mv "$tmp" "$out"; rm -f "$hdr"
echo "{\"file\":\"$out\",\"bytes\":$(stat -c %s "$out"),\"title\":$(jq -Rn --arg t "$title" '$t')}"
