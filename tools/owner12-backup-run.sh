#!/usr/bin/env bash
# Extension 12 backup chain (owner, 12.12). Runs after the Claude step of
# .github/workflows/owner12.yml. If Claude could not answer (quota reached,
# sign-in expired, any failure), the same requests go to the next engine:
#   Gemini (free keys of the system, best free model first, keys rotated)
#   -> the strongest free models on OpenRouter -> Groq (free)
#   -> DeepSeek V4 Pro (paid, only if a key was added at /owner12/deepseek-setup).
# Backup engines may not push code (a pre-push guard), they answer and act
# through tools/owner12-tool.sh. Helpers: owner12-backup.js.
# env: CLAUDE_OUTCOME (success|failure|skipped), REQUEST_ID, CLAUDE_REASON_FILE
set -uo pipefail
cd "${GITHUB_WORKSPACE:-.}"
B=/tmp/owner12-backup; mkdir -p "$B"; touch "$B/run-start.mark"
# 21.12: the code branches as they were when the run started - a "deployed" answer must have moved one
HEADS() { git ls-remote origin refs/heads/main refs/heads/work/branch-2-confirm-yes-20261025 2>/dev/null | sort; }
HEADS > "$B/heads-start"
# The kit was copied before Claude ran (Claude may have left another branch checked out).
KIT=/tmp/owner12-kit; [ -f "$KIT/owner12-backup.js" ] || { mkdir -p "$KIT"; cp owner12-backup.js tools/gemini-pool.mjs tools/owner12-quick.mjs tools/owner12-quota.mjs tools/owner12-prepush.sh .github/owner12-prompt.md .github/owner12-backup-prompt.md .github/owner12-connections.md .github/owner12-selfwork.md "$KIT/" 2>/dev/null; echo '{"type":"module"}' > "$KIT/package.json"; }
SERVER=${OWNER12_SERVER:-$(cat /tmp/owner12-server 2>/dev/null || echo https://main.176-97-205-33.sslip.io)}
RID=$(printf '%s' "${REQUEST_ID:-}" | tr -cd '0-9')
hide() { sed -E 's/AIza[0-9A-Za-z_-]{30,}/[hidden]/g; s/sk-[A-Za-z0-9_-]{16,}/[hidden]/g; s/nvapi-[A-Za-z0-9_-]{16,}/[hidden]/g; s/gsk_[A-Za-z0-9]{16,}/[hidden]/g; s/rnd_[A-Za-z0-9]{16,}/[hidden]/g' | { declare -F hide_engine >/dev/null && hide_engine || cat; }; }

# 19.12 (owner: "every account and key the free engine needs - it tells me, I give it"): every GitHub
# secret named ENGINE_* that the workflow passes on reaches the engine under its own name (ready names
# for common services, and ENGINE_KEY_1..10 for any other one).
# Only the NAMES go into the prompt; the values are masked in the log and hidden in every report.
ENGINE_NAMES=""; : > /tmp/owner12-engine-values
for n in $(compgen -e | grep -E '^ENGINE_[A-Z0-9_]+$'); do
  v=${!n}; [ -n "$v" ] || { unset "$n"; continue; }
  echo "::add-mask::$v"; export "$n"; printf '%s\n' "$v" >> /tmp/owner12-engine-values; ENGINE_NAMES="$ENGINE_NAMES $n"
done; unset v
ENGINE_NAMES=${ENGINE_NAMES# }; echo "owner's account keys for the engine: ${ENGINE_NAMES:-none}"
# the keys' values never reach a report or the work diary
hide_engine() { if [ -s /tmp/owner12-engine-values ]; then awk 'NR==FNR { if (length($0) >= 8) v[++n]=$0; next } { for (i=1;i<=n;i++) { while ((p=index($0, v[i])) > 0) $0 = substr($0,1,p-1) "[hidden]" substr($0,p+length(v[i])) } print }' /tmp/owner12-engine-values -; else cat; fi; }
answers_now() { git fetch -q origin owner/answers 2>/dev/null; git show origin/owner/answers:answers.json > "$1" 2>/dev/null || echo '{"answers":{}}' > "$1"; }
# Claude finished well: only the request that started this run is checked.
# Claude failed: every request it should have handled.
if [ -n "${BACKUP_CHECK:-}" ]; then SCOPE=""; P="check";
elif [ "${ENGINE:-}" = "free" ]; then SCOPE="$RID"; [ -n "$SCOPE" ] || { echo "free chat: no request number"; exit 0; } # the free chat of extension 12 (keys 4-6) # health check: does each backup engine answer now? (no request is touched)
elif [ "${CLAUDE_OUTCOME:-failure}" = "success" ]; then SCOPE="$RID"; [ -n "$SCOPE" ] || { echo "Claude answered; nothing for the backup chain"; exit 0; }
# Claude failed: the request that started this run, or (no number) the requests of the last 3 days.
else SCOPE="${RID:-recent}"; fi
pending() { answers_now "$B/after.json"; node "$KIT/owner12-backup.js" pending /tmp/requests.json /tmp/answers.json "$B/after.json" "$SCOPE"; }
[ -n "${BACKUP_CHECK:-}" ] || P=$(pending)
if [ -z "$P" ]; then echo "every request has an answer; the backup chain is not needed"; exit 0; fi
cp "$B/after.json" "$B/start.json"
REASON="claude step: ${CLAUDE_OUTCOME:-?}"; [ "${ENGINE:-}" = "free" ] && REASON="the owner asked the free chat (extension 12, keys 4-6)"
[ -s "${CLAUDE_REASON_FILE:-/nonexistent}" ] && REASON="$REASON - $(head -c 400 "$CLAUDE_REASON_FILE" | hide | tr -cd 'A-Za-z0-9 .,:;_()/-' | head -c 200)"
echo "backup chain starts for requests: $P ($REASON)"

jwt() { local j; j=$(curl -s -m 25 http://127.0.0.1:47812/jwt 2>/dev/null); [ -n "$j" ] && { echo "$j"; return; }
  curl -s -m 20 -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=yemot-owner12" | jq -r '.value // empty'; }
report() { # engine ok
  jq -n --arg e "$1" --argjson ok "$2" --arg r "$REASON" --arg p "$P" '{engine:$e,ok:$ok,reason:$r,requests:($p|split(" "))}' |
    curl -s -m 30 -X POST -H "Authorization: Bearer $(jwt)" -H 'content-type: application/json' --data-binary @- "$SERVER/owner12/backup-used" >/dev/null || true
}
# The answers the engine wrote carry its name (the phone says who answered).
mark_answers() {
  for t in 1 2 3; do
    rm -rf /tmp/owner12-mark; git worktree prune
    git worktree add -f /tmp/owner12-mark origin/owner/answers >/dev/null 2>&1 || break
    ( cd /tmp/owner12-mark && git checkout -q -B owner12-mark-$$ && node "$KIT/owner12-backup.js" mark "$B/start.json" answers.json "$1" > "$B/m.json" && cp "$B/m.json" answers.json && node "$KIT/owner12-backup.js" verify "$B/start.json" answers.json /tmp/owner12-toollog /tmp/requests.json "$( [ "$(HEADS)" != "$(cat "$B/heads-start")" ] && echo 1 || echo 0)" "$P" > "$B/v.json" && cp "$B/v.json" answers.json &&
      { git diff --quiet || { git commit -qam "owner12: mark answers written by $1" && git push -q origin HEAD:refs/heads/owner/answers; }; } ) && break
    sleep 5; git fetch -q origin owner/answers
  done
}
# 21.12 (request 200: the check turned a false "fixed and uploaded" back into "in_progress", and the
# request then waited 2 hours for the server's next try): when the check turns an answer back, the run
# goes on at once with the next session / engine, which reads why in the answer and the diary.
finish() { mark_answers "$1"
  if [ -n "$(pending)" ]; then
    echo "the check turned the answer of $1 back to in_progress - the work goes on now"
    echo "run note: $1 wrote 'done', but the system's check found it was NOT really done (read the answer's 'שימו לב' part): do exactly that now" >> "$NOTES"; save_notes
    step "result|$1|notdone"; return 1
  fi
  report "$1" true; echo "answered by $1"; step "done|$1|"; echo "run note: answered by $1 at $(date -u +%H:%M)" >> "$NOTES"; save_notes; }

# 18.12 (owner: "when one key's quota ends, the next must CONTINUE the work, not start again"):
# a work diary. Every engine appends one line per finished step (file downloaded, Drive link,
# mail sent, project id) to $NOTES; the next engine - and the next run of the same request -
# gets the diary in its prompt and continues from there. The diary is kept on the answers
# branch as progress/<request>.md, so a later run (the server's follow-up) also continues.
NOTES="$B/notes.md"; : > "$NOTES"; export OWNER12_NOTES="$NOTES"
git fetch -q origin +owner/answers:refs/remotes/origin/owner/answers 2>/dev/null
for id in $P; do git show "origin/owner/answers:progress/$id.md" >> "$NOTES" 2>/dev/null || true; done
# 23.12: the files earlier runs of these requests really put in his Drive count for the "done" check too.
for id in $P; do git show "origin/owner/answers:progress/$id.tools" 2>/dev/null | sed -E 's/^run [0-9]+ //' | grep -E '^[0-9]+ DRIVE ' >> /tmp/owner12-toollog || true; done
# 19.12: a reply on the phone ("תגובה לבקשה מספר N ... הוספתי", e.g. after he added a missing key) goes on
# from request N's work diary.
for id in $P; do for n in $(jq -r --arg i "$id" '.requests[]? | select((.id|tostring)==$i) | (.text // "")' /tmp/requests.json 2>/dev/null | grep -oP '^תגובה לבקשה מספר \K[0-9]+' | head -1); do
  git show "origin/owner/answers:progress/$n.md" > "$B/reply-notes.md" 2>/dev/null && [ -s "$B/reply-notes.md" ] && { echo "work diary of request $n (this request is his reply to it):"; cat "$B/reply-notes.md"; } >> "$NOTES"
done; done
[ -s "$NOTES" ] && echo "work diary from earlier runs: $(wc -l < "$NOTES") lines"
save_notes() {
  [ -s "$NOTES" ] || return 0
  for t in 1 2 3; do
    rm -rf /tmp/owner12-notes; git worktree prune
    git fetch -q origin +owner/answers:refs/remotes/origin/owner/answers 2>/dev/null
    git worktree add -f /tmp/owner12-notes origin/owner/answers >/dev/null 2>&1 || break
    ( cd /tmp/owner12-notes && git checkout -q -B owner12-notes-$$ && mkdir -p progress &&
      # 23.12 (requests 224, 225: NO diary was ever saved for a request that made no Yemot command - the
      # tool-log line ended the loop with "false", so nothing was committed; every next run started from
      # zero, re-sent every mail, and the continuation limit never counted). Each step stands alone now.
      for id in $P; do hide < "$NOTES" | tail -n 300 > "progress/$id.md"
        # 21.12: the Yemot commands and simulated calls of every run, kept for the engine's self-check
        if [ -s /tmp/owner12-toollog ]; then { grep -v "^run ${GITHUB_RUN_ID:-x} " "progress/$id.tools" 2>/dev/null; sed "s/^/run ${GITHUB_RUN_ID:-x} /" /tmp/owner12-toollog; } | tail -n 400 > "$B/tools.tmp"; mv "$B/tools.tmp" "progress/$id.tools"; fi
        # how many continuation runs this request already had (kept apart from the diary, which is cut)
        [ -n "${CONT_NOW:-}" ] && echo "$CONT_NOW" > "progress/$id.cont"
      done; git add progress &&
      { git diff --cached --quiet || { git commit -qm "owner12: work diary for $P" && git push -q origin HEAD:refs/heads/owner/answers; }; } ) && break
    sleep 5
  done
  rm -rf /tmp/owner12-notes; git worktree prune
}


# 16.12 (owner): keys he pastes in GitHub (Settings > Secrets and variables > Actions)
# are used too, even when the server cannot be reached. Names: GEMINI_API_KEYS (one or
# more, separated by commas or new lines), NVIDIA_API_KEY, OPENROUTER_API_KEY,
# MISTRAL_API_KEY, GROQ_API_KEY, DEEPSEEK_API_KEY. Models are chosen from each live list.
merge_secrets() {
  local f="$B/eng.json" ks k list
  jq -e . "$f" >/dev/null 2>&1 || echo '{}' > "$f"
  ks=$(printf '%s\n%s\n%s\n%s\n%s' "${GEMINI_API_KEYS:-}" "${GEMINI_API_KEYS_2:-}" "${GEMINI_API_KEYS_3:-}" "${GEMINI_API_KEYS_4:-}" "${GEMINI_API_KEYS_5:-}" | tr ',;' '\n\n' | tr -d ' \r' | grep -E '^[A-Za-z0-9._-]{20,}$' || true)
  for k in $ks; do echo "::add-mask::$k"; done
  if [ -n "$ks" ]; then jq --arg k "$ks" '.gemini = {keys: (($k|split("\n")|map(select(length>0))) + (.gemini.keys // []) | reduce .[] as $x ([]; if index([$x]) then . else . + [$x] end)), models: (.gemini.models // ["gemini-4-hydrogen","gemini-3.8-flash","gemini-3.6-flash"])}' "$f" > "$f.n" && mv "$f.n" "$f"; fi
  addpv() { # name key models
    [ -n "$2" ] && [ -n "$3" ] || return 0; echo "::add-mask::$2"
    jq --arg n "$1" --arg k "$2" --arg m "$3" '.[$n] = {key: $k, models: ($m|split(" "))}' "$f" > "$f.n" && mv "$f.n" "$f"; }
  if [ -n "${NVIDIA_API_KEY:-}" ]; then curl -s -m 30 -H "Authorization: Bearer $NVIDIA_API_KEY" https://integrate.api.nvidia.com/v1/models > "$B/nv.json"
    addpv nvidia "$NVIDIA_API_KEY" "$(node "$KIT/owner12-backup.js" nvidia "$B/nv.json")"; fi
  if [ -n "${OPENROUTER_API_KEY:-}" ]; then curl -s -m 30 https://openrouter.ai/api/v1/models > "$B/or.json"
    addpv openrouter "$OPENROUTER_API_KEY" "$(node "$KIT/owner12-backup.js" openrouter "$B/or.json")"; fi
  if [ -n "${MISTRAL_API_KEY:-}" ]; then curl -s -m 30 -H "Authorization: Bearer $MISTRAL_API_KEY" https://api.mistral.ai/v1/models > "$B/mi.json"
    addpv mistral "$MISTRAL_API_KEY" "$(node "$KIT/owner12-backup.js" mistral "$B/mi.json")"; fi
  if [ -n "${GROQ_API_KEY:-}" ]; then curl -s -m 30 -H "Authorization: Bearer $GROQ_API_KEY" https://api.groq.com/openai/v1/models > "$B/gq.json"
    addpv groq "$GROQ_API_KEY" "$(node "$KIT/owner12-backup.js" groq "$B/gq.json")"; fi
  # 18.12: Ollama Cloud (owner's free account): big open models with tools; the model list is read
  # live and the best agent models are taken first (names change often).
  if [ -n "${OLLAMA_API_KEY:-}" ]; then curl -s -m 30 -H "Authorization: Bearer $OLLAMA_API_KEY" https://ollama.com/api/tags > "$B/ol.json"
    addpv ollama "$OLLAMA_API_KEY" "$(jq -r '.models[]?.name' "$B/ol.json" 2>/dev/null | awk '{n=$0; p=9; if(n~/qwen3-coder/)p=1; else if(n~/kimi-k2/)p=2; else if(n~/glm-4/)p=3; else if(n~/deepseek-v3/)p=4; else if(n~/gpt-oss:120b/)p=5; if(p<9) print p" "n}' | sort -n | head -3 | cut -d' ' -f2 | tr '\n' ' ' | sed 's/ $//')"; fi
  if [ -n "${DEEPSEEK_API_KEY:-}" ]; then echo "::add-mask::$DEEPSEEK_API_KEY"; jq --arg k "$DEEPSEEK_API_KEY" '.deepseek = {key: $k, model: "deepseek-v4-pro"}' "$f" > "$f.n" && mv "$f.n" "$f"; fi
  echo "engines: gemini $(jq '.gemini.keys|length // 0' "$f") keys $(jq -c '.gemini.models // []' "$f"); nvidia $(jq -c '.nvidia.models // "none"' "$f"); openrouter $(jq -c '.openrouter.models // "none"' "$f"); mistral $(jq -c '.mistral.models // "none"' "$f"); groq $(jq -c '.groq.models // "none"' "$f"); ollama $(jq -c '.ollama.models // "none"' "$f"); deepseek $(jq '.deepseek != null' "$f")"
}
# Gemini CLI refuses an untrusted folder in headless runs (exit 55): this run's folder is trusted.
gm_setup() { mkdir -p ~/.gemini; echo '{"security":{"auth":{"selectedType":"gemini-api-key"},"folderTrust":{"enabled":false}}}' > ~/.gemini/settings.json
  printf '{"%s":"TRUST_FOLDER","/tmp":"TRUST_FOLDER","%s":"TRUST_PARENT"}' "${GITHUB_WORKSPACE:-$PWD}" "$(dirname "${GITHUB_WORKSPACE:-$PWD}")" > ~/.gemini/trustedFolders.json; export GEMINI_CLI_TRUST_WORKSPACE=true; }
# OpenRouter (free models) and Groq run through OpenCode, an open agent that
# can run commands, read pages and edit files like the other engines.
oc_setup() { [ -n "${OC_READY:-}" ] && return; timeout 300 npm i -g opencode-ai@latest >/dev/null 2>&1 || echo "opencode install failed"
  mkdir -p ~/.config/opencode
  # NVIDIA Build and Mistral as OpenAI-compatible providers, with the models chosen for this run.
  jq -n --argjson nv "$(jq -c '.nvidia.models // []' "$B/eng.json" 2>/dev/null || echo '[]')" --argjson mi "$(jq -c '.mistral.models // []' "$B/eng.json" 2>/dev/null || echo '[]')" --argjson ol "$(jq -c '.ollama.models // []' "$B/eng.json" 2>/dev/null || echo '[]')" '{
    "$schema": "https://opencode.ai/config.json",
    permission: {edit: "allow", bash: "allow", webfetch: "allow", external_directory: "allow"},
    # 18.12 (owner: save the keys): every tool is described to the model in EVERY call - the to-do
    # list and the sub-agent tools are not needed (a sub-agent doubles the calls); old tool output
    # is pruned from the history so each next call sends less.
    tools: {todowrite: false, todoread: false, task: false},
    compaction: {auto: true, prune: true},
    provider: {
      nvidiafree: {npm: "@ai-sdk/openai-compatible", name: "NVIDIA Build", options: {baseURL: "https://integrate.api.nvidia.com/v1", apiKey: "{env:NVIDIA_API_KEY}"},
        models: ($nv | map({key: ., value: {name: ., tool_call: true, limit: {context: 200000, output: 16000}}}) | from_entries)},
      geminipool: {npm: "@ai-sdk/openai-compatible", name: "Gemini pool", options: {baseURL: "http://127.0.0.1:47813/v1", apiKey: "pool"},
        models: {auto: {name: "auto", tool_call: true, limit: {context: 900000, output: 32000}}}},
      mistralfree: {npm: "@ai-sdk/openai-compatible", name: "Mistral", options: {baseURL: "https://api.mistral.ai/v1", apiKey: "{env:MISTRAL_API_KEY}"},
        models: ($mi | map({key: ., value: {name: ., tool_call: true, limit: {context: 128000, output: 16000}}}) | from_entries)},
      ollamacloud: {npm: "@ai-sdk/openai-compatible", name: "Ollama Cloud", options: {baseURL: "https://ollama.com/v1", apiKey: "{env:OLLAMA_API_KEY}"},
        models: ($ol | map({key: ., value: {name: ., tool_call: true, limit: {context: 128000, output: 16000}}}) | from_entries)}
    }}' > ~/.config/opencode/opencode.json
  OC_READY=1; }
# 16.12 (owner: about half an hour a request, never hours). One budget for the whole run: every
# engine gets only the time left (at most its own limit), so a slow or silent engine can never
# hold a request for hours (request 134 ran over an hour: OpenRouter's free models each sat
# 20 minutes without answering).
# 21.12 (owner: "change its settings by talking to it"): his settings (tools/owner12-settings.sh)
SETTINGS=$(bash tools/owner12-settings.sh json 2>/dev/null || echo '{}')
SET() { printf '%s' "$SETTINGS" | jq -r --arg k "$1" '.[$k] // empty' 2>/dev/null; }
echo "his engine settings: $(printf '%s' "$SETTINGS" | jq -c 'del(.standing_rules)' 2>/dev/null) + $(printf '%s' "$SETTINGS" | jq '.standing_rules|length' 2>/dev/null) standing rules"
RUN_START=$(date +%s); RUN_BUDGET=${RUN_BUDGET:-$(( $(SET run_minutes | grep -E '^[0-9]+$' || echo 100) * 60 ))}
echo starting > "$B/phase"; : > "$B/steps.txt"
# 17.12 (owner: "a key to know where the answer stands, what was done so far, and which keys ran
# out"): every step of the run goes to the server as "time|event|engine|detail" (translated to
# Hebrew on the phone), with how many commands the engine ran and how many Gemini keys still have
# quota today (counts only, never a key).
beat() { local ph lb lg cm q='null'
  ph=$(cat "$B/phase" 2>/dev/null); lg=$(ls -t "$B"/*.log 2>/dev/null | head -1); lb=$(stat -c %s "$lg" 2>/dev/null || echo 0)
  cm=$(sed 's/\x1b\[[0-9;]*m//g' "$lg" 2>/dev/null | grep -cE '^\$ ' || true)
  [ -s "$B/gkeys.txt" ] && q=$(node "$KIT/owner12-quota.mjs" "$B/gkeys.txt" "$(cat "$B/models.txt" 2>/dev/null)" "$B/used.txt" "$B/used-new.txt" 2>/dev/null || echo null)
  curl -s -m 10 -o /dev/null -X POST -H "Authorization: Bearer $(jwt)" -H 'content-type: application/json' \
    -d "$(jq -nc --arg r "${GITHUB_RUN_ID:-}" --arg p "$ph $(grep -E '^pool:' "$B/pool.err" 2>/dev/null | tail -1 | cut -c1-60)" --argjson m $(( ($(date +%s) - RUN_START) / 60 )) \
      --argjson b "${lb:-0}" --arg ids "$P" --arg ch "${ENGINE:-claude}" --rawfile st "$B/steps.txt" --argjson c "${cm:-0}" --argjson q "${q:-null}" --arg did "$(tail -n 12 /tmp/owner12-actions 2>/dev/null)" \
      '{run:$r,phase:$p,min:$m,logBytes:$b,ids:($ids|split(" ")|map(select(length>0))),channel:$ch,steps:($st|split("\n")|map(select(length>0))|.[-10:]),cmds:$c,quota:$q,did:($did|split("\n")|map(select(length>0)))}')" "$SERVER/owner12/progress" || true; }
step() { printf '%s|%s\n' "$(TZ=Asia/Jerusalem date +%H:%M)" "$*" | hide | cut -c1-120 >> "$B/steps.txt"
  case "$*" in result*) [ -n "${NOTES:-}" ] && echo "run note: engine ${*#result|} stopped here (that is the real reason); the next engine continues from the lines above" >> "$NOTES";; esac
  beat >/dev/null 2>&1; }
# 19.12 (owner, request 176: the Gemini session worked 48 minutes and wrote not ONE line in the work
# diary - the next engines did not know what it had done and checked everything again). When an
# engine stops, the run itself writes what it really did: the commands it ran, the commits it made,
# what is changed but not committed, and the new files - the next engine reads it and goes on.
auto_notes() { # log-file engine reason
  [ -n "${NOTES:-}" ] && [ -f "$1" ] || return 0
  local g c st f
  { echo "auto note - written by the system, what engine $2 really did before it stopped ($3):"
    sed 's/\x1b\[[0-9;]*m//g' "$1" | grep -E '^\$ ' | tail -12 | cut -c1-220 | sed 's/^\$ /  ran: /'
    for g in $({ echo "$PWD"; find /tmp -maxdepth 3 -name .git -type d -newer "$B/run-start.mark" 2>/dev/null | sed 's#/\.git$##' | grep -v "^$B"; } | xargs -r -n1 realpath 2>/dev/null | awk '!seen[$0]++' | head -6); do
      c=$(git -C "$g" log --branches --since="@$RUN_START" --format='%h %s' 2>/dev/null | grep -vE ' owner12(:| settings:) (work diary|answers|mark answers|answer |Gemini keys|request )' | head -6)
      [ -n "$c" ] && echo "$c" | sed "s#^#  commit in $g (branch $(git -C "$g" branch --show-current 2>/dev/null)): #"
      st=$(git -C "$g" status --short 2>/dev/null | grep -v -e '^?? requests.json' | head -10 | tr '\n' ' ')
      [ -n "$st" ] && echo "  changed and NOT committed in $g: $st"
    done
    f=$(find /tmp -maxdepth 2 -type f -newer "$B/run-start.mark" -size +0 2>/dev/null | grep -v -e "^$B" -e '^/tmp/owner12-' -e '/\.' -e '/tmp/req' -e '-test/' -e '/tmp/[a-z0-9]*-[A-Za-z0-9]\{6\}/' -e '/tmp/fake-' -e '/tmp/yemot-live-history' | head -8 | tr '\n' ' ')
    [ -n "$f" ] && echo "  new files: $f"
  } | hide | cut -c1-400 >> "$NOTES"; }
why() { node "$KIT/owner12-backup.js" why "$1" "$2"; }   # real reason an OpenCode engine stopped
step "start||${#P}"
( while sleep 60; do beat; done ) >/dev/null 2>&1 &
HEARTBEAT=$!
left() { local l=$(( RUN_BUDGET - ($(date +%s) - RUN_START) )); [ $l -lt 0 ] && l=0; echo $l; }
cap() { local want=$1 l; l=$(left); [ $want -lt $l ] && echo $want || echo $l; }
oc_run() { # provider model key prompt-text -> output; exit code
  local envk=OPENROUTER_API_KEY pv=$1
  case "$1" in geminipool) envk=OC_NONE;; groq) envk=GROQ_API_KEY;; zen) envk=OC_NONE; pv=opencode;; nvidia) envk=NVIDIA_API_KEY; pv=nvidiafree;; mistral) envk=MISTRAL_API_KEY; pv=mistralfree;; ollama) envk=OLLAMA_API_KEY; pv=ollamacloud;; esac
  local lim=${OC_TIMEOUT:-1200}; lim=${lim%m}; [ "$lim" -lt 100 ] 2>/dev/null && lim=$((lim*60)); case "${OC_TIMEOUT:-}" in *s) lim=${OC_TIMEOUT%s};; esac
  [ "$1" = openrouter ] && [ "$lim" -gt 480 ] && lim=480
  # 16.12 (request 138: the owner: "the free engine is so slow"): one free engine of the other kind
  # (Zen, NVIDIA, Mistral, Groq) never holds the run for more than 10 minutes, so the next one gets its turn
  # (request 134: one Zen model sat 17 minutes and Groq never started).
  case "$1" in zen|nvidia|mistral|groq) [ "$lim" -gt 600 ] && lim=600;; esac   # OpenRouter's free models are often silent: 8 minutes at most
  [ -z "${BACKUP_CHECK:-}" ] && lim=$(cap "$lim"); [ "$lim" -lt 30 ] && return 124
  # 16.12: an engine that prints nothing for 7 minutes is stuck (request 135 waited 15 minutes
  # on a silent free model): stop it and go on to the next one.
  local me=$BASHPID out; out=$(readlink /proc/$me/fd/1 2>/dev/null)
  # one command (a big download or upload) may run up to 30 minutes and the model just waits for it
  env "$envk=$3" OWNER12_SHORT=1 OPENCODE_EXPERIMENTAL_BASH_DEFAULT_TIMEOUT_MS=1800000 OPENCODE_EXPERIMENTAL_BASH_MAX_TIMEOUT_MS=3600000 timeout "$lim" opencode run -m "$pv/$2" "$4" &
  local pid=$! last=-1 still=0 sz stall
  while kill -0 $pid 2>/dev/null; do sleep 15
    [ -f "$out" ] || continue; sz=$(stat -c %s "$out" 2>/dev/null || echo 0)
    # 17.12 (request 147: the pool session was killed after 2 calls - the first call on a long
    # prompt thinks for minutes and prints nothing): for the Gemini pool, the pool's own log and
    # its call counter are progress too, and a silent wait gets 7 minutes, not 2.5.
    [ "$1" = geminipool ] && sz="$sz.$(stat -c %s "$B/pool.err" 2>/dev/null || echo 0).$(curl -s -m 3 http://127.0.0.1:47813/stats 2>/dev/null | tr -cd 0-9)"
    if [ "$sz" = "$last" ]; then still=$((still+15)); else still=0; last=$sz; fi
    # 18.12 (owner: "while files download/upload to Drive the engine must not be wasted - it should
    # wait until it ends"): a running download, upload or conversion is work, not a stuck engine.
    # The model makes no calls while it waits for that command, so waiting costs no quota.
    # (18.12: not the engine itself - its prompt text names these tools - and not our heartbeat's curl)
    pgrep -af 'owner12-(upload|tool|media|wait|call|keyguide|selfcheck)|yt-dlp|aria2c|ffmpeg|7z |unzip |wget |curl .*(-o|--output|-O|googleapis|winudf|apkpure)' 2>/dev/null | grep -v -e 'opencode' -e 'timeout ' -e '/dev/null' -e 'pgrep' | grep -q . && still=0
    # the Gemini pool says every key and model is used up for today: nothing more to wait for
    if [ "$1" = geminipool ] && grep -q '^pool: exhausted' "$B/pool.err" 2>/dev/null; then echo; echo "Gemini: every key is used up for today - going on to the other engines"; pkill -P $pid 2>/dev/null; kill $pid 2>/dev/null; wait $pid 2>/dev/null; return 124; fi
    stall=${OC_STALL:-150}; [ "$1" = geminipool ] && stall=${OC_STALL_POOL:-420}
    if [ $still -ge $stall ]; then echo; echo "no progress for $still s - stopped (stuck)"; pkill -P $pid 2>/dev/null; kill $pid 2>/dev/null; wait $pid 2>/dev/null; return 124; fi
  done
  wait $pid
}
if [ -n "${BACKUP_CHECK:-}" ]; then
  # 18.12: a check never runs more than 25 minutes, and says on the answers branch how far it got.
  ( sleep 1500; echo "check: 25 minutes passed, stopping"; kill -TERM $$ ) & CHECK_GUARD=$!
  ckpt() { echo "check step $(date -u +%H:%M:%S): $*" >> "$NOTES"; save_notes >/dev/null 2>&1; }
  ckpt "started"
  code=$(curl -s -m 60 -o "$B/eng.json" -w '%{http_code}' -X POST -H "Authorization: Bearer $(jwt)" "$SERVER/owner12/backup-engines")
  [ "$code" = 200 ] && jq -e . "$B/eng.json" >/dev/null 2>&1 || echo '{}' > "$B/eng.json"
  merge_secrets; ckpt "engines read (server $code)"
  echo "server: $code, gemini keys: $(jq '.gemini.keys|length' "$B/eng.json" 2>/dev/null), models: $(jq -c '.gemini.models' "$B/eng.json" 2>/dev/null), deepseek: $(jq '.deepseek!=null' "$B/eng.json" 2>/dev/null)"
  jq -r '.gemini.keys[]?, (.deepseek.key // empty), (.openrouter.key // empty), (.groq.key // empty)' "$B/eng.json" | while read -r k; do [ -n "$k" ] && echo "::add-mask::$k"; done
  # 16.12: a quick check - all keys at once (in parallel), one tiny request per key and model, 12 seconds at most.
  mapfile -t KEYS < <(jq -r '.gemini.keys[]?' "$B/eng.json"); mapfile -t MODELS < <(jq -r '.gemini.models[]?' "$B/eng.json"); ok=0; PIDS=()
  mkdir -p "$B/probe"
  for i in "${!KEYS[@]}"; do for m in "${MODELS[@]}"; do
    ( c=$(curl -s -m 12 -o /dev/null -w '%{http_code}' -H "x-goog-api-key: ${KEYS[$i]}" -H 'content-type: application/json' \
        -d '{"contents":[{"parts":[{"text":"OK"}]}],"generationConfig":{"maxOutputTokens":4}}' "https://generativelanguage.googleapis.com/v1beta/models/$m:generateContent"); echo "$c" > "$B/probe/$i-$m" ) & PIDS+=($!)
  done; done
  # 18.12: wait for THESE probes only - a bare "wait" also waited for the heartbeat loop (which never
  # ends), so every check since 17.12 hung until GitHub stopped it.
  wait "${PIDS[@]}" 2>/dev/null; ckpt "gemini probes done"
  for i in "${!KEYS[@]}"; do line="key $((i+1))/${#KEYS[@]}:"
    for m in "${MODELS[@]}"; do c=$(cat "$B/probe/$i-$m" 2>/dev/null)
      st=$(case "$c" in 200) echo works;; 429) echo "quota used up today";; 000) echo "slow (thinking; fine for real work)";; 503) echo "busy now";; *) echo "refused $c";; esac); line="$line $m=$st;"; [ "$c" = 200 ] && ok=$((ok+1)); done
    echo "check gemini $line" | tee -a "$B/check-lines.txt"; done
  echo "working gemini (model,key) pairs: $ok" | tee -a "$B/check-lines.txt"
  # (18.12: which keys share a Google project can't be read with these keys - every other Google
  # API refuses them - the owner sees each key's project on aistudio.google.com/apikey.)
  # 18.12: Gemma 4 on the same keys - does it answer, and does it call a tool (needed for agent work)?
  for gm in gemma-4-31b-it gemma-4-26b-a4b-it; do
    r=$(curl -s -m 60 -H "Authorization: Bearer ${KEYS[0]}" -H 'content-type: application/json' https://generativelanguage.googleapis.com/v1beta/openai/chat/completions \
      -d "{\"model\":\"$gm\",\"messages\":[{\"role\":\"user\",\"content\":\"What is the weather in Paris? Use the tool.\"}],\"tools\":[{\"type\":\"function\",\"function\":{\"name\":\"get_weather\",\"parameters\":{\"type\":\"object\",\"properties\":{\"city\":{\"type\":\"string\"}},\"required\":[\"city\"]}}}]}")
    [ -n "$r" ] || r=$(curl -s -m 90 -H "x-goog-api-key: ${KEYS[1]}" -H 'content-type: application/json' "https://generativelanguage.googleapis.com/v1beta/models/$gm:generateContent" \
      -d '{"contents":[{"role":"user","parts":[{"text":"What is the weather in Paris? Use the tool."}]}],"tools":[{"functionDeclarations":[{"name":"get_weather","parameters":{"type":"object","properties":{"city":{"type":"string"}},"required":["city"]}}]}]}' | jq -c '{choices:[{message:{tool_calls:[{function:(.candidates[0].content.parts[]?|select(.functionCall)|.functionCall)}],content:(.candidates[0].content.parts[0].text // null)}}],error:.error}' 2>/dev/null)
    echo "check gemma raw $gm: $(printf '%s' "$r" | hide | tr -s ' \n' ' ' | head -c 200)" | tee -a "$B/check-lines.txt"
    echo "check gemma $gm: $(printf '%s' "$r" | jq -c '{tool:(.choices[0].message.tool_calls[0].function // null), text:(.choices[0].message.content // null), err:(.error.message // .[0].error.message // null)}' 2>/dev/null | head -c 300)" | tee -a "$B/check-lines.txt"
  done
  # 21.12: the phone simulator against the live system (read-only): the main menu, extension 4, extension 2
  for e in / 4 2; do echo "check call $e:"; timeout 150 node tools/owner12-call.mjs "$e" 2>&1 | hide | head -25 | sed 's/^/  /' | tee -a "$B/check-lines.txt"; done
  # 18.12: keep these first results on the answers branch (progress/check.md) right away - a
  # check that is stopped later loses its whole log.
  { echo "check at $(date -u +%FT%TZ)"; grep -h . "$B/check-lines.txt" 2>/dev/null; } >> "$NOTES"; save_notes
  oc_setup; timeout 90 opencode models opencode > "$B/zen.txt" 2>/dev/null || true
  ZEN=$(node "$KIT/owner12-backup.js" zen "$B/zen.txt" 2>/dev/null)
  echo "OpenCode Zen free models: ${ZEN:-none} (all: $(tr '\n' ' ' < "$B/zen.txt" | head -c 400))"
  [ -n "$ZEN" ] && jq --arg z "$ZEN" '.zen = {key: "none", models: ($z|split(" "))}' "$B/eng.json" > "$B/e2.json" && mv "$B/e2.json" "$B/eng.json"
  for pv in nvidia ollama openrouter mistral zen groq; do
    jq -e ".$pv.key" "$B/eng.json" >/dev/null 2>&1 || { echo "$pv: not offered"; continue; }
    oc_setup; k=$(jq -r ".$pv.key" "$B/eng.json")
    for m in $(jq -r ".$pv.models[]" "$B/eng.json"); do
      out=$(OC_TIMEOUT=60s oc_run "$pv" "$m" "$k" "Reply with exactly the word OK and nothing else." 2>&1); rc=$?
      echo "check $pv $m: exit $rc :: $(printf '%s' "$out" | hide | tail -c 200 | tr '\n' ' ')" | tee -a "$NOTES"; save_notes; [ $rc -eq 0 ] && grep -qi ok <<<"$out" && ok=$((ok+1))
    done
  done
  echo "working engines in all: $ok" | tee -a "$NOTES"; save_notes; [ $ok -gt 0 ]; exit $?
fi

# A clean main for the backup engine (whatever Claude left half done is not deployed anyway).
git checkout -q -f -B main origin/main 2>/dev/null || git checkout -q -f main; git clean -fdq

# Engines the server allows this run (its own keys, never stored in GitHub).
code=$(curl -s -m 60 -o "$B/eng.json" -w '%{http_code}' -X POST -H "Authorization: Bearer $(jwt)" "$SERVER/owner12/backup-engines")
[ "$code" = 200 ] || { echo "server answered $code for the backup engines"; echo '{}' > "$B/eng.json"; }
merge_secrets
jq -r '.gemini.keys[]?, (.deepseek.key // empty), (.openrouter.key // empty), (.groq.key // empty)' "$B/eng.json" | while read -r k; do [ -n "$k" ] && echo "::add-mask::$k"; done

# Code pushes to the live servers go out only when the tests pass (tools/owner12-prepush.sh).
mkdir -p /tmp/owner12-hooks; cp "$KIT/owner12-prepush.sh" /tmp/owner12-hooks/pre-push; chmod +x /tmp/owner12-hooks/pre-push; git config core.hooksPath /tmp/owner12-hooks

mkprompt() { # engine
  echo "$1" > "$B/phase"; step "engine|$1|"
  local now; now=$(pending)
  { sed -e "s/__REQUEST_ID__/$RID/g" -e "s#\$OWNER12_SERVER#$SERVER#g" -e "s#\$OWNER12_EXT2#${SERVER/https:\/\/main./https://ext2.}#g" "$KIT/owner12-prompt.md"
    sed -e "s|__ENGINE__|$1|g" -e "s|__PENDING__|${now:-$P}|g" -e "s|__REASON__|${REASON//|/ }|g" "$KIT/owner12-backup-prompt.md"
    git show origin/owner/answers:keys-map.md 2>/dev/null | grep -E '^ENGINE_KEY_[0-9]+ = ' | head -20 > "$B/keys-map.txt"; [ -s "$B/keys-map.txt" ] || echo "(empty - no slot used yet)" > "$B/keys-map.txt"
    echo; echo "==== HIS SETTINGS FOR YOU (he changes them by talking to you - see the rules) ===="
    bash tools/owner12-settings.sh show 2>/dev/null
    echo; cat "$KIT/owner12-selfwork.md" 2>/dev/null
    echo; sed -e "s|__ENGINE_SECRETS__|${ENGINE_NAMES:-(none yet)}|" -e "/__KEYS_MAP__/{r $B/keys-map.txt" -e "d}" "$KIT/owner12-connections.md" 2>/dev/null
    echo; echo "## Work diary of this request - CONTINUE from here, do not start again"
    echo "Another engine (or an earlier run) may have started this request and was stopped (quota, time). The lines below are what is ALREADY DONE."
    echo "Do not repeat a step listed here: reuse its files, Drive links, ids and mails. Files under /tmp listed here still exist in this run (check with ls first)."
    echo "Keep the diary going: after EVERY step that produced something (a file downloaded, an upload with its link, a mail sent, a project or file id, a decision), append ONE short line:  echo 'step: <what> -> <result/link/path>' >> $NOTES"
    echo "Never write a key, token or password into the diary."
    echo "Lines starting with 'auto note' were written by the system from what the stopped engine REALLY ran, committed and left changed - trust them: go on from there (a change 'NOT committed' still has to be committed and pushed)."
    echo '```'; if [ -s "$NOTES" ]; then tail -n 120 "$NOTES"; else echo "(nothing yet - you are the first)"; fi; echo '```'; } > "$B/prompt.txt"
}

# ---- 1b. The Claude chat's own backup: a paid Claude API key (ANTHROPIC_API_KEY), only for the Claude chat ----
if [ "${ENGINE:-claude}" != "free" ] && [ -n "${ANTHROPIC_API_KEY:-}" ]; then
  echo "::add-mask::$ANTHROPIC_API_KEY"
  npm i -g @anthropic-ai/claude-code@latest >/dev/null 2>&1 || echo "claude code install failed"
  mkprompt "claude-api"; LAST="claude-api"; log="$B/claude-api.log"
  env -u CLAUDE_CODE_OAUTH_TOKEN -u ANTHROPIC_BASE_URL -u ANTHROPIC_AUTH_TOKEN ANTHROPIC_API_KEY="$ANTHROPIC_API_KEY" CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
    timeout 60m claude -p "$(cat "$B/prompt.txt")" --dangerously-skip-permissions --max-turns 150 > "$log" 2>&1; rc=$?
  echo "claude API key: exit $rc, $(node "$KIT/owner12-backup.js" classify "$log")"; tail -c 1200 "$log" | hide
  [ -z "$(pending)" ] && { finish "claude-api" && exit 0; }
fi

# 21.12 / 23.12: a continuation run of the same request, at once (up to 3, counted in progress/<id>.cont)
try_continue() {
  local cont req
  cont=$(git show "origin/owner/answers:progress/${REQUEST_ID:-x}.cont" 2>/dev/null | grep -oE '^[0-9]+' | head -1); cont=${cont:-0}
  [ -n "${REQUEST_ID:-}" ] && [ -n "$(pending)" ] || return 0
  [ "$cont" -lt 3 ] || { echo "no continuation: request $REQUEST_ID already had $cont continuation runs"; return 0; }
  grep -q '^pool: exhausted' "$B/pool.err" 2>/dev/null && return 0
  [ -n "${CONT_SOON:-}" ] || grep -qE '^run note: engine gemini:pool\|(time|stuck|notdone|ended) ' "$NOTES" 2>/dev/null || return 0
  req=$(jq -c --arg i "$REQUEST_ID" '.requests[] | select((.id|tostring)==$i) | {id,at,channel,text}' /tmp/requests.json 2>/dev/null | base64 -w0)
  [ -n "$req" ] || return 0
  if gh workflow run owner12.yml -R "${GITHUB_REPOSITORY:-d0556738176-svg/yemot-gemini-server}" --ref main -f request_id="$REQUEST_ID" -f engine=free -f server="$SERVER" -f request="$req" 2>&1; then
    CONT_NOW=$((cont+1)); echo "run note: continuation run $((cont+1)) of 3 started at $(date -u +%H:%M) - the work was not finished in this run's time" >> "$NOTES"; save_notes
    echo "a continuation run for request $REQUEST_ID was started (no. $((cont+1)) of 3)"; step "result|run|continued"
    report "" false; exit 0
  fi
}

# 30.12 (owner: "save the Gemini keys, work with no limit"): the free chat first goes to the engines that
# need no Gemini key - OpenCode Zen (free, no key at all) and Groq (free) - for a limited time; the Gemini
# pool (14 keys) comes after them, as the backup, and the rest after Gemini. Setting free_first=false
# brings back Gemini first. Claude requests (keys 1-3) are not changed.
oc_setup
timeout 90 opencode models opencode > "$B/zen.txt" 2>/dev/null || true
ZEN=$(node "$KIT/owner12-backup.js" zen "$B/zen.txt" 2>/dev/null)
[ -n "$ZEN" ] && jq --arg z "$ZEN" '.zen = {key: "none", models: ($z|split(" "))}' "$B/eng.json" > "$B/e2.json" && mv "$B/e2.json" "$B/eng.json"
echo "OpenCode Zen free models: ${ZEN:-none}"
run_pv() { # provider [max models] -> finishes the run when the request is answered
  local pv=$1 max=${2:-99} n=0
  jq -e ".$pv.key" "$B/eng.json" >/dev/null 2>&1 || { echo "$pv: not available"; return 0; }
  oc_setup; k=$(jq -r ".$pv.key" "$B/eng.json")
  for m in $(jq -r ".$pv.models[]" "$B/eng.json"); do
    case " ${TRIED:-} " in *" $pv:$m "*) continue;; esac   # a model already tried in this run is not run twice
    n=$((n+1)); [ $n -gt $max ] && break; TRIED="${TRIED:-} $pv:$m"
    mkprompt "$pv:$m"; LAST="$pv:$m"; log="$B/$pv.log"
    oc_run "$pv" "$m" "$k" "$(cat "$B/prompt.txt")" > "$log" 2>&1; rc=$?
    cl=$(why "$log" $rc); echo "$pv $m: exit $rc, $cl"; tail -c 1200 "$log" | hide
    [ -n "$(pending)" ] && { auto_notes "$log" "$pv:$m" "$cl"; step "result|$pv:$m|$cl"; save_notes; }
    [ -z "$(pending)" ] && { finish "$pv:$m" && exit 0; }
    # 18.12: Ollama Cloud has no free use since late October 2026 - one "credits" answer skips the rest
    [ "$pv" = ollama ] && grep -q 'usage credits' "$log" && { echo "ollama: no credits on the account, skipped"; break; }
  done
}
if [ "${ENGINE:-claude}" = free ] && [ "$(SET free_first)" != false ] && [ -z "${BACKUP_CHECK:-}" ]; then
  echo "free chat: key-free engines first (Zen, Groq), Gemini kept as the backup"; step "engine|keyfree|"
  OC_TIMEOUT_SAVED=${OC_TIMEOUT:-}; OC_TIMEOUT=12m
  run_pv zen 2; run_pv groq 1
  OC_TIMEOUT=$OC_TIMEOUT_SAVED
  [ -z "$(pending)" ] && { finish "${LAST:-zen}" && exit 0; }
fi
# ---- 2. Gemini ----
if jq -e '.gemini.keys|length>0' "$B/eng.json" >/dev/null 2>&1; then
  mapfile -t KEYS < <(jq -r '.gemini.keys[]' "$B/eng.json")
  mapfile -t MODELS < <(jq -r '.gemini.models[]' "$B/eng.json")
  # 16.12: a light request keeps the best model's small daily quota for heavy work.
  WEIGHT=$(node "$KIT/owner12-backup.js" weight /tmp/requests.json "$(pending)" 2>/dev/null || echo heavy)
  mapfile -t MODELS < <(node "$KIT/owner12-backup.js" order "${WEIGHT:-heavy}" "${MODELS[@]}" 2>/dev/null || printf '%s\n' "${MODELS[@]}")
  echo "request weight: ${WEIGHT:-heavy}; Gemini order: ${MODELS[*]}"
  tries=0
  # 15.12: the Gemini CLI keeps retrying a key whose quota is used up for minutes (one run lost ~35 min that way).
  # A 1-second REST probe per (model,key) tells at once; the CLI starts only on a pair that answers.
  # 16.12: Hydrogen thinks before answering, so a short probe often gets no answer in time (000)
  # or "busy" (503) although the key is fine. Only a clear refusal skips the key: used-up quota
  # (429) or a bad key / no access (400, 401, 403, 404).
  # 16.12 (request 132 took 13 minutes: two keys whose day was used up were retried for minutes).
  # (1) A shared day list (gemini-day.json on branch owner/answers) remembers which key+model pairs
  #     used up their DAILY quota today (Google's day: midnight Pacific); every run skips them,
  #     without spending a request to find out again.
  # (2) A quick probe still skips a pair that answers 429 at once.
  # (3) A watcher stops the engine as soon as its log shows the DAILY quota ran out (a per-minute
  #     limit is waited out by the engine itself), and the pair goes on the day list.
  DAY=$(TZ=America/Los_Angeles date +%F)
  git fetch -q origin +owner/answers:refs/remotes/origin/owner/answers 2>/dev/null
  git show origin/owner/answers:gemini-day.json 2>/dev/null | jq -r --arg d "$DAY" 'select(.day==$d) | .used[]?' > "$B/used.txt" 2>/dev/null || : > "$B/used.txt"
  : > "$B/used-new.txt"
  pair() { printf '%s|%s' "$1" "$2" | sha256sum | cut -c1-12; }
  used() { grep -qx "$(pair "$1" "$2")" "$B/used.txt" "$B/used-new.txt" 2>/dev/null; }
  mark_used() { pair "$1" "$2" >> "$B/used-new.txt"; }
  save_day() { [ -s "$B/used-new.txt" ] || return 0
    for t in 1 2 3; do rm -rf /tmp/owner12-day; git worktree prune
      git fetch -q origin +owner/answers:refs/remotes/origin/owner/answers && git worktree add -f -q /tmp/owner12-day origin/owner/answers >/dev/null 2>&1 || return 0
      ( cd /tmp/owner12-day && git checkout -q -B owner12-day-$$ && { cat "$B/used-new.txt"; jq -r --arg d "$DAY" 'select(.day==$d) | .used[]?' gemini-day.json 2>/dev/null; } | sort -u |
        jq -R . | jq -s --arg d "$DAY" '{day:$d, used:.}' > gemini-day.json && git add gemini-day.json && { git diff --cached --quiet || git commit -qm "owner12: Gemini keys used up today"; } &&
        git push -q origin HEAD:refs/heads/owner/answers ) && break; sleep 3; done; }
  trap save_day EXIT
  gm_probe() { local c; c=$(curl -s -m 20 -o /dev/null -w '%{http_code}' -H "x-goog-api-key: $2" -H 'content-type: application/json' \
    -d '{"contents":[{"parts":[{"text":"OK"}]}],"generationConfig":{"maxOutputTokens":4}}' "https://generativelanguage.googleapis.com/v1beta/models/$1:generateContent")
    case "$c" in 429) mark_used "$1" "$2"; return 1;; 400|401|403|404|503) return 1;; *) return 0;; esac; }
  gm_run() { # model key log -> exit code; stopped early when the DAILY quota runs out
    local lim; lim=$(cap $([ "${WEIGHT:-heavy}" = light ] && echo 300 || echo 720)); [ "$lim" -lt 60 ] && return 124
    GEMINI_API_KEY="$2" timeout "$lim" gemini -m "$1" --approval-mode yolo -p "$(cat "$B/prompt.txt")" > "$3" 2>&1 &
    local pid=$!
    while kill -0 $pid 2>/dev/null; do sleep 5
      if grep -qiE 'PerDay|per day|requests_per_day' "$3" 2>/dev/null && grep -qE 'RESOURCE_EXHAUSTED|429|[Qq]uota' "$3" 2>/dev/null; then
        pkill -P $pid 2>/dev/null; kill $pid 2>/dev/null; wait $pid 2>/dev/null
        echo "daily quota of this key ran out (stopped at once)" >> "$3"; mark_used "$1" "$2"; return 75
      fi
    done
    wait $pid
  }
  # 16.12 (request 134 burnt the day's keys: each key restarted the whole job and died half-way).
  # ONE OpenCode session now gets all keys and models through tools/gemini-pool.mjs: every call
  # goes to a pair that still has quota, so the job continues across keys instead of restarting.
  printf '%s\n' "${KEYS[@]}" > "$B/gkeys.txt"; chmod 600 "$B/gkeys.txt"; (IFS=,; echo "${MODELS[*]}") > "$B/models.txt"
  # 16.12: a short question (one request, "light") is answered by ONE Gemini call with Google
  # Search - seconds instead of a full agent run; the run writes the answer itself.
  PIDS=$(pending)
  if [ "${WEIGHT:-heavy}" = light ] && [ "$(echo $PIDS | wc -w)" = 1 ] && [ "$(SET quick_answers)" != false ]; then
    echo "quick answer" > "$B/phase"; step "engine|quick|"
    jq -r --arg id "$PIDS" '.requests[] | select((.id|tostring)==$id) | .text' /tmp/requests.json > "$B/q.txt"
    if node "$KIT/owner12-quick.mjs" "$B/gkeys.txt" "gemini-3-flash-preview,gemini-3.8-flash,gemini-3.7-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite" "$B/used.txt" "$B/used-new.txt" "$B/q.txt" > "$B/qa.txt" 2> "$B/qa.err" && [ -s "$B/qa.txt" ]; then
      cat "$B/qa.err"
      for t in 1 2 3; do rm -rf /tmp/owner12-qa; git worktree prune
        git fetch -q origin +owner/answers:refs/remotes/origin/owner/answers && git worktree add -f -q /tmp/owner12-qa origin/owner/answers >/dev/null 2>&1 || break
        ( cd /tmp/owner12-qa && git checkout -q -B owner12-qa-$$ && jq --arg id "$PIDS" --rawfile t "$B/qa.txt" --arg at "$(date -u +%FT%TZ)" '.answers[$id] = {text: $t, status: "done", at: $at}' answers.json > a.n && mv a.n answers.json &&
          git add answers.json && git -c user.name=owner12 -c user.email=owner12@users.noreply.github.com commit -qm "owner12: answers (free engine, quick)" && git push -q origin HEAD:refs/heads/owner/answers ) && break; sleep 3; done
      [ -z "$(pending)" ] && { finish "gemini:quick" && exit 0; }
      echo "quick answer could not be written - the full engine goes on"
    else echo "quick answer: none ($(tail -c 200 "$B/qa.err" | hide)) - the full engine goes on"; fi
  fi
  # Flash-Lite (~500 a day per project) is always the last net of the pool.
  POOLM=$(IFS=,; echo "${MODELS[*]}"),gemini-3-flash-preview; printf '%s' "$POOLM" | grep -q flash-lite || POOLM="${POOLM},gemini-3.5-flash-lite,gemini-3.1-flash-lite"
  # 18.12 (owner: upgrade the free engine): Gemma 4 on the same keys has its OWN daily quota per
  # project, answers through the same endpoint and calls tools (checked 18.12: gemma-4-26b-a4b-it
  # returned a tool call) - the last reserve after every Gemini model is used up.
  POOLM="${POOLM},gemma-4-26b-a4b-it,gemma-4-31b-it"
  # (23.12, owner: "keep the backups": Gemma stays the last reserve; one per-minute refusal now rests the
  # whole Gemma model for 20 minutes - request 221 got 1,856 refusals in a row and the session died)
  echo "$POOLM" > "$B/models.txt"
  node "$KIT/gemini-pool.mjs" 47813 "$B/gkeys.txt" "$POOLM" "$B/used.txt" "$B/used-new.txt" 2> "$B/pool.err" &
  POOL=$!; sleep 2; head -1 "$B/pool.err"
  oc_setup; LAST="gemini:pool"
  # 19.12 (owner, request 176): the session got stuck after 48 minutes while Gemini still had plenty
  # of quota (0 day-limit answers), and the run went on to the weaker engines; Gemini came back only in
  # the next run, 1.5 hours later. A stuck or ended session now starts again at once, with the diary,
  # up to 3 sessions - only quota really used up (or too little time) sends the work on.
  for ps in 1 2 3; do
    mkprompt "gemini:pool"; log="$B/gemini-pool-$ps.log"
    OC_TIMEOUT=$(( $(left) > 900 ? $(left) - 420 : $(left) ))s oc_run geminipool auto none "$(cat "$B/prompt.txt")" > "$log" 2>&1; rc=$?
    grep -q '^pool: exhausted' "$B/pool.err" && pw=exhausted || pw=$(why "$log" $rc)
    echo "gemini pool session $ps: exit $rc, $pw; calls $(curl -s -m 5 http://127.0.0.1:47813/stats)"
    if [ -z "$(pending)" ]; then finish "gemini:pool" && exit 0; pw=notdone; auto_notes "$log" "gemini:pool" "$pw"; save_notes
    else auto_notes "$log" "gemini:pool" "$pw"; step "result|gemini:pool|$pw"; save_notes; fi
    grep -E '^pool:' "$B/pool.err" | sort | uniq -c | sort -rn | head -12; tail -c 1200 "$log" | hide
    case "$pw" in exhausted|quota|auth) break;; esac
    # 19.12 (request 178): a session that ENDED on its own without an answer gets one more session, not
    # two - the next one drifted into unrelated work. Stuck or time-out sessions still get up to three.
    [ "$pw" = ended ] && [ "${ended_once:-}" = 1 ] && { echo "gemini pool: ended twice without an answer - on to the next engine"; break; }
    [ "$pw" = ended ] && { ended_once=1; echo "run note: the last Gemini session ENDED WITHOUT WRITING THE ANSWER. Your first job: do only what request(s) $(pending) ask, then write the answer (rule 4)." >> "$NOTES"; }
    [ "$(left)" -lt 900 ] && { echo "gemini pool: too little time left for another session"; break; }
    echo "gemini pool: Gemini still has quota - a new session continues from the work diary"
  done
  kill $POOL 2>/dev/null
  # 23.12 (owner: "keep the backup engines - they are the backup"): when Gemini stopped only for TIME
  # (or got stuck) and still has quota, the work goes on in a new run with Gemini, from the diary - the
  # backups get the request when Gemini's quota is really used up or after 3 continuation runs.
  if [ -n "${REQUEST_ID:-}" ] && [ -n "$(pending)" ] && ! grep -q '^pool: exhausted' "$B/pool.err" 2>/dev/null && [ "${pw:-}" != exhausted ] && [ "${pw:-}" != quota ]; then
    CONT_SOON=1; echo "gemini pool: Gemini still has quota - a continuation run with Gemini comes before the backup engines"
  fi
  [ -z "$(pending)" ] && { finish "gemini:pool" && exit 0; }
else echo "no Gemini keys for the backup chain"; fi

# ---- 3. NVIDIA Build (Kimi, no daily cap), 4. OpenRouter free models, 5. Mistral, 6. OpenCode Zen (free, no key), 7. Groq ----
[ -n "${CONT_SOON:-}" ] && try_continue
for pv in nvidia ollama zen groq mistral openrouter; do run_pv "$pv"; done

# ---- 5. DeepSeek (paid, only with a key) ----
if jq -e '.deepseek.key' "$B/eng.json" >/dev/null 2>&1; then
  npm i -g @anthropic-ai/claude-code@latest >/dev/null 2>&1 || echo "claude code install failed"
  dk=$(jq -r '.deepseek.key' "$B/eng.json"); dm=$(jq -r '.deepseek.model // "deepseek-v4-pro"' "$B/eng.json")
  mkprompt "deepseek:$dm"; LAST="deepseek:$dm"; log="$B/deepseek.log"
  env -u ANTHROPIC_API_KEY -u CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic ANTHROPIC_AUTH_TOKEN="$dk" \
    ANTHROPIC_MODEL="$dm" ANTHROPIC_DEFAULT_OPUS_MODEL="$dm" ANTHROPIC_DEFAULT_SONNET_MODEL="$dm" ANTHROPIC_DEFAULT_HAIKU_MODEL=deepseek-flash \
    CLAUDE_CODE_SUBAGENT_MODEL=deepseek-flash API_TIMEOUT_MS=600000 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
    timeout 60m claude -p "$(cat "$B/prompt.txt")" --dangerously-skip-permissions --max-turns 150 > "$log" 2>&1; rc=$?
  echo "deepseek $dm: exit $rc, $(node "$KIT/owner12-backup.js" classify "$log")"; tail -c 1200 "$log" | hide
  [ -z "$(pending)" ] && { finish "deepseek:$dm" && exit 0; }
else echo "DeepSeek is not connected (optional: $SERVER/owner12/deepseek-setup)"; fi

# Some requests answered by a backup engine before it stopped: they carry its name too.
[ -n "${LAST:-}" ] && mark_answers "$LAST"
# 21.12 (request 200: a deep self-check used the whole 85 minutes of Gemini; the server would try again
# only 2 hours later): when the work was going on (an engine ran out of TIME, not the day's quota) and
# Gemini still has quota, this run starts a continuation run of the same request at once - up to 3,
# counted in the work diary. It reads the diary and the system's notes and goes on.
try_continue
echo "no engine could answer requests: $(pending). The server tries again later."; step "fail||"; save_notes
report "" false
exit 1
