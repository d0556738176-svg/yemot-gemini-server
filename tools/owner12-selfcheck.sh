#!/usr/bin/env bash
# 21.12 (owner: "I want to be able to ask it to investigate ITSELF why it did not do what I asked, and to
# fix itself"). Everything the engine needs to see what really happened with one of his requests:
#   bash tools/owner12-selfcheck.sh <request id>
# prints: his request, the answer he got, every run of it (which engines, why each stopped, how many
# calls), the work diary, the Yemot commands and simulated calls of those runs, and the code commits made
# in those hours - so the engine can compare what he ASKED with what was really DONE.
set -uo pipefail
id=${1:?request id}; R=${GITHUB_REPOSITORY:-d0556738176-svg/yemot-gemini-server}
git fetch -q origin +owner/answers:refs/remotes/origin/owner/answers 2>/dev/null
echo "===== REQUEST $id"
jq -r --arg i "$id" '.requests[]? | select((.id|tostring)==$i) | "\(.at) [\(.channel // "claude")]\n\(.text)"' /tmp/requests.json 2>/dev/null
echo; echo "===== THE ANSWER HE GOT"
git show origin/owner/answers:answers.json 2>/dev/null | jq -r --arg i "$id" '.answers[$i] // empty | "status: \(.status), by: \(.by // .engine // "?"), at: \(.at)\n\(.text)"'
echo; echo "===== RUNS OF THIS REQUEST"
gh api "repos/$R/actions/workflows/owner12.yml/runs?per_page=100" --jq ".workflow_runs[] | select(.display_title|test(\" request $id\$\")) | [.id,.created_at,.updated_at,.conclusion] | @tsv" 2>/dev/null | while IFS=$'\t' read -r run from to how; do
  echo "--- run $run  $from -> $to  ($how)"
  gh run view "$run" -R "$R" --log 2>/dev/null | sed -E 's/^[^\t]*\t[^\t]*\t//; s/^[0-9TZ:.-]+ //' |
    grep -E "^(backup chain|engines:|quick|gemini pool session|gemini pool:|answered by|no engine|nvidia |zen |groq |mistral |openrouter |ollama|deepseek|claude:|unread|work diary|no progress)" | cut -c1-220 | head -40
done
echo; echo "===== WORK DIARY (what the engines wrote, and the system's own notes)"
git show "origin/owner/answers:progress/$id.md" 2>/dev/null | tail -n 120
echo; echo "===== YEMOT COMMANDS AND SIMULATED CALLS (CALL = a simulated phone call), every run of this request"
git show "origin/owner/answers:progress/$id.tools" 2>/dev/null | tail -n 80
from=$(jq -r --arg i "$id" '.requests[]? | select((.id|tostring)==$i) | .at' /tmp/requests.json 2>/dev/null)
if [ -n "$from" ]; then
  echo; echo "===== CODE COMMITS SINCE THE REQUEST (main and the ext2 branch)"
  git fetch -q origin main work/branch-2-confirm-yes-20261025 2>/dev/null
  for b in main work/branch-2-confirm-yes-20261025; do git log "origin/$b" --since="$from" --format="$b %h %ad %an: %s" --date=format:'%d.%m %H:%M' 2>/dev/null | head -15; done
fi
# 23.12: the system's own verdict on the answer he got - the same checks that guard every "done"
echo; echo "===== THE SYSTEM'S VERDICT ON THAT ANSWER (facts, not the engine's words)"
git show origin/owner/answers:answers.json > /tmp/sc-ans.json 2>/dev/null
git show "origin/owner/answers:progress/$id.tools" 2>/dev/null | sed -E 's/^run [0-9a-z]+ //' > /tmp/sc-tools.txt
# a code change belongs to this request when it was made INSIDE one of its runs, or names the request
moved=0
while IFS=$'\t' read -r f t; do [ -n "$f" ] || continue
  for b in main work/branch-2-confirm-yes-20261025; do
    [ -n "$(git log "origin/$b" --since="$f" --until="$t" --format='%h %s' 2>/dev/null | grep -vE ' owner12: (work diary|answers|mark)' | head -1)" ] && moved=1; done
done < <(gh api "repos/$R/actions/workflows/owner12.yml/runs?per_page=100" --jq ".workflow_runs[] | select(.display_title|test(\" request $id\$\")) | [.created_at,.updated_at] | @tsv" 2>/dev/null)
for b in main work/branch-2-confirm-yes-20261025; do git log "origin/$b" --since="${from:-1 week ago}" --format=%s 2>/dev/null | grep -qE "(request|בקשה|owner) $id\b" && moved=1; done
node -e '
const [id, moved] = process.argv.slice(1); const fs = require("fs");
import(process.cwd() + "/owner12-backup.js").then(m => {
  const ans = JSON.parse(fs.readFileSync("/tmp/sc-ans.json", "utf8")).answers?.[id]; if (!ans) return console.log("no answer yet");
  const req = JSON.parse(fs.readFileSync("/tmp/requests.json", "utf8"));
  const tools = fs.readFileSync("/tmp/sc-tools.txt", "utf8");
  const r = m.verifyReadBack({ answers: {} }, { answers: { [id]: { ...ans, status: "done", verified: false } } }, tools, req, moved === "1", [String(id)]);
  const t = r.answers.answers[id].text, k = t.indexOf(" שימו לב: ");
  console.log(r.downgraded.length ? "NOT REALLY DONE:" + t.slice(k + 10) : "the checks found no gap (still compare with his words yourself)");
  const calls = tools.split("\n").filter(l => / CALL /.test(l)).length, heard = tools.split("\n").filter(l => / HEARD /.test(l));
  console.log(`simulated calls: ${calls}; Yemot writes: ${tools.split("\n").filter(l => / (UploadTextFile|UploadFile|UpdateExtension|FileAction)/.test(l)).length}; code commits since the request: ${moved === "1" ? "yes" : "none"}`);
  if (heard.length) console.log("last heard: " + heard.slice(-3).map(l => l.replace(/^\d+ HEARD /, "")).join("\n            "));
}).catch(e => console.log("verdict failed: " + e.message));' "$id" "$moved"
echo; echo "===== NOW: compare what he asked with what was really done (a commit, a Yemot write, a simulated call that shows it works). Find the cause in the ENGINE (its rules, tools or run script), not only in the extension."
