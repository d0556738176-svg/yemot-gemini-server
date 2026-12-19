#!/usr/bin/env bash
# 19.12 (owner: "explain everything at length, in full detail, with links, so I understand exactly"):
# a ready, complete Hebrew guide for a key the engine needs, mailed to HIM as is - the model only says
# why and which permissions, it does not shorten the guide.
#   tools/owner12-keyguide.sh <service> <request id> "<why, one Hebrew sentence>" "<permissions, Hebrew>"
# Known services: the files .github/key-guides/<service>.html
set -euo pipefail
svc=${1:?service}; id=${2:?request id}; why=${3:-כדי לבצע את הבקשה שלך.}; perms=${4:-קריאה בלבד (Read) על השירותים.}
dir=$(cd "$(dirname "$0")/.." && pwd); f="$dir/.github/key-guides/$svc.html"
[ -f "$f" ] || { echo "{\"error\":\"no ready guide for $svc - write the full guide yourself (see the connections rules) and mail it with \\\"to\\\":\\\"\\\"\"}"; exit 1; }
html=$(ID="$id" WHY="$why" PERMS="$perms" node -e '
const fs=require("fs"); const esc=s=>String(s).replace(/[&<>]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[c]));
let h=fs.readFileSync(process.argv[1],"utf8");
h=h.split("__ID__").join(esc(process.env.ID)).split("__WHY__").join(esc(process.env.WHY)).split("__PERMS__").join(esc(process.env.PERMS));
process.stdout.write(h);' "$f")
name=$(printf '%s' "$html" | grep -o 'מפתח חסר: [^<(]*' | head -1 | sed 's/ *$//')
body=$(mktemp); jq -n --arg s "${name:-מפתח חסר: $svc} - הוראות מלאות (בקשה $id)" --arg h "$html" '{to:"",subject:$s,html:$h}' > "$body"
bash "$dir/tools/owner12-tool.sh" mail "@$body"; rc=$?; rm -f "$body"; exit $rc
