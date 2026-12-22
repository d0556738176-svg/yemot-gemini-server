#!/usr/bin/env bash
# 21.12 (owner: "that I can change its settings by talking to it"). The free engine's settings live in
# engine-settings.json on the answers branch; every run reads them. Change them ONLY when he asks.
#   bash tools/owner12-settings.sh show
#   bash tools/owner12-settings.sh set <name> <value>        e.g. set answer_length short
#   bash tools/owner12-settings.sh add-rule "<his standing instruction, in his words>"
#   bash tools/owner12-settings.sh remove-rule <number>       (as numbered by show)
#   bash tools/owner12-settings.sh reset <name>
set -euo pipefail
DEF='{"android_source":"apkpure","quick_answers":true,"answer_length":"normal","mail_detail":"full","run_minutes":100,"standing_rules":[]}'
# name -> allowed values (a regex) and its meaning in Hebrew, for "show"
declare -A OK=( [android_source]='^(apkpure|internet)$' [quick_answers]='^(true|false)$' [answer_length]='^(short|normal|long)$'
  [mail_detail]='^(full|short)$' [run_minutes]='^([3-9][0-9]|1[0-2][0-9])$' )
declare -A HE=( [android_source]='מאיפה להוריד אפליקציות לאנדרואיד: apkpure = קודם APKPure, internet = חיפוש בכל האינטרנט'
  [quick_answers]='תשובה מהירה בקריאה אחת לשאלות קצרות: true = מופעל, false = כבוי (הכול דרך המנוע המלא)'
  [answer_length]='אורך התשובה המוקראת: short קצרה, normal רגילה, long מפורטת'
  [mail_detail]='פירוט המיילים: full מלא ומפורט, short קצר'
  [run_minutes]='כמה דקות לכל היותר עובדים על בקשה אחת (30 עד 129)' )
get() { git fetch -q origin +owner/answers:refs/remotes/origin/owner/answers 2>/dev/null; git show origin/owner/answers:engine-settings.json 2>/dev/null | jq -c ". as \$s | $DEF + \$s" 2>/dev/null || echo "$DEF"; }
put() { # new json, commit message
  for t in 1 2 3; do
    rm -rf /tmp/owner12-set; git worktree prune; git fetch -q origin +owner/answers:refs/remotes/origin/owner/answers
    git worktree add -f /tmp/owner12-set origin/owner/answers >/dev/null 2>&1 || exit 1
    ( cd /tmp/owner12-set && git checkout -q -B owner12-set-$$ && printf '%s\n' "$1" | jq . > engine-settings.json && git add engine-settings.json &&
      git -c user.name=owner12 -c user.email=owner12@users.noreply.github.com commit -qm "owner12 settings: $2" && git push -q origin HEAD:refs/heads/owner/answers ) && { rm -rf /tmp/owner12-set; git worktree prune; return 0; }
    sleep 4
  done; echo '{"error":"could not save the settings"}'; exit 1; }
cur=$(get)
case "${1:-show}" in
  show) echo "$cur" | jq -r --argjson he "$(for k in "${!HE[@]}"; do jq -n --arg k "$k" --arg v "${HE[$k]}" '{($k):$v}'; done | jq -s add)" \
          'to_entries[] | select(.key!="standing_rules") | "\(.key) = \(.value)   (\($he[.key] // ""))"'
        echo "standing_rules (הנחיות קבועות שלו):"; echo "$cur" | jq -r '.standing_rules | to_entries[] | "  \(.key+1). \(.value)"' ;;
  set) k=${2:?name}; v=${3:?value}; [ -n "${OK[$k]:-}" ] || { echo "{\"error\":\"unknown setting $k - use add-rule for anything else\"}"; exit 1; }
       [[ "$v" =~ ${OK[$k]} ]] || { echo "{\"error\":\"$k takes ${OK[$k]}\"}"; exit 1; }
       old=$(echo "$cur" | jq -c --arg k "$k" '.[$k]')
       new=$(echo "$cur" | jq -c --arg k "$k" --arg v "$v" '.[$k] = (if ($v|test("^(true|false|[0-9]+)$")) then ($v|fromjson) else $v end)')
       put "$new" "$k: $old -> $v"; echo "{\"ok\":true,\"setting\":\"$k\",\"was\":$old,\"now\":\"$v\"}" ;;
  add-rule) r=${2:?rule}; new=$(echo "$cur" | jq -c --arg r "$r" '.standing_rules += [$r] | .standing_rules |= .[-30:]'); put "$new" "new standing rule"; echo '{"ok":true,"rules":'"$(echo "$new" | jq '.standing_rules|length')"'}' ;;
  remove-rule) n=${2:?number}; new=$(echo "$cur" | jq -c --argjson n "$n" '.standing_rules |= (to_entries | map(select(.key != ($n-1))) | map(.value))'); put "$new" "removed standing rule $n"; echo '{"ok":true}' ;;
  reset) k=${2:?name}; new=$(echo "$cur" | jq -c --arg k "$k" --argjson d "$DEF" '.[$k] = $d[$k]'); put "$new" "reset $k"; echo '{"ok":true}' ;;
  json) echo "$cur" ;;
  *) echo "usage: show | set <name> <value> | add-rule <text> | remove-rule <n> | reset <name>"; exit 1 ;;
esac
