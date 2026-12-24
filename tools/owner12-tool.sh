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
  # 23.12 19:35 (owner: "why did I get many mails and not ONE mail for one request?" - requests 224 and
  # 225 sent 3, 5 and 15 mails): ONE mail per request. A second one (in this run, or an earlier run
  # of the same request - its diary) is refused unless his request itself asks for more than one mail.
  if [ -n "${REQUEST_ID:-}" ]; then
    sent_before=0; [ -f "/tmp/owner12-mails-$REQUEST_ID" ] && sent_before=1
    [ -n "${OWNER12_NOTES:-}" ] && grep -q "owner12-tool.sh mail" "$OWNER12_NOTES" 2>/dev/null && sent_before=1
    wants_more=$(jq -r --arg i "$REQUEST_ID" '.requests[]? | select((.id|tostring)==$i) | (.text // "")' /tmp/requests.json 2>/dev/null | grep -cE 'כמה מיילים|מייל נוסף|עוד מייל|מייל נפרד|במיילים נפרדים|בכמה מיילים' || true)
    if [ "$sent_before" = 1 ] && [ "${wants_more:-0}" = 0 ]; then
      echo '{"error":"refused: a mail for this request was already sent (ONE mail per request - owner, 23.12). Do not send it again. If something new must reach him, put it in his Drive folder of the request and write it in your answer."}'; exit 1; fi
  fi
  # 23.12 17:40 (owner: "the mail may be pretty, with pictures - but besides its text, EVERYTHING sent
  # in the mail also gets a link to my private Drive; files are attached ONLY when I ask for that"):
  # every picture and file of the mail is uploaded to his Drive (folder "שלוחה 12 - בקשה N") and a list
  # of their Drive links is added to the mail. Pictures inside the mail stay. Files are attached only
  # when his request asks for attached files; otherwise they reach him as Drive links only.
  src0=$(mktemp --suffix=.json); { if [ -n "$bodyfile" ]; then cat "$bodyfile"; else printf '%s' "$body"; fi; } > "$src0"
  bodyfile="$src0"; body=""
  asked_att=$(jq -r --arg i "${REQUEST_ID:-}" '.requests[]? | select((.id|tostring)==$i) | (.text // "")' /tmp/requests.json 2>/dev/null | grep -cE 'מצורף|מצורפים|מצורפות|כקובץ|בקבצים|attach' || true)
  n_items=$(jq -r '((.files // []) + (.inline // [])) | length' "$src0" 2>/dev/null || echo 0)
  if [ "${n_items:-0}" != 0 ] && [ -z "${OWNER12_MAIL_NO_COPY:-}" ]; then
    dd=$(mktemp -d); links='[]'; k=0
    while IFS= read -r it; do
      k=$((k+1)); url=$(printf '%s' "$it" | jq -r '.url // empty'); path=$(printf '%s' "$it" | jq -r '.path // empty')
      nm=$(printf '%s' "$it" | jq -r '.name // .filename // empty'); [ -n "$nm" ] || nm=$(basename "${url%%\?*}" 2>/dev/null); [ -n "$nm" ] || nm="קובץ $k"
      f="$dd/$k"
      if [ -n "$path" ] && [ -f "$path" ]; then f=$path; elif [ -n "$url" ]; then curl -sL -m 300 -o "$f" "$url" || true; fi
      [ -s "$f" ] || { echo "(could not fetch \"$nm\" to put it in his Drive)" >&2; continue; }
      up=$(OWNER12_SHORT= node "$(dirname "$0")/owner12-upload.mjs" "$f" "שלוחה 12 - בקשה ${REQUEST_ID:-?}" "$nm" "$(file -b --mime-type "$f" 2>/dev/null || echo application/octet-stream)" 2>/dev/null | tail -1)
      l=$(printf '%s' "$up" | jq -r '.webViewLink // .link // .url // empty' 2>/dev/null)
      if [ -n "$l" ]; then links=$(printf '%s' "$links" | jq -c --arg n "$nm" --arg l "$l" '. + [{n:$n,l:$l}]'); else echo "(could not upload \"$nm\" to his Drive: $(printf '%s' "$up" | head -c 160))" >&2; fi
    done < <(jq -c '((.inline // []) + (.files // []))[]' "$src0")
    jq --argjson L "$links" --arg att "${asked_att:-0}" '
      (if ($L|length) > 0 then
        (if (.html // "") != "" then .html += "<div dir=\"rtl\"><h3>כל התמונות והקבצים של המייל הזה נמצאים גם בדרייב הפרטי שלך:</h3><ul>" + ($L | map("<li>" + .n + ": <a href=\"" + .l + "\">" + .l + "</a></li>") | join("")) + "</ul></div>" else . end)
        | .text = ((.text // "") + "\n\nכל התמונות והקבצים של המייל הזה נמצאים גם בדרייב הפרטי שלך:\n" + ($L | map(.n + ": " + .l) | join("\n")))
      else . end)
      | (if $att == "0" then del(.files) else . end)' "$src0" > "$src0.2" && mv "$src0.2" "$src0"
    echo "(put $(printf '%s' "$links" | jq length) of $n_items pictures/files in his Drive and listed their links in the mail$( [ "${asked_att:-0}" = 0 ] && echo '; files are NOT attached - he did not ask for attached files'))" >&2
    rm -rf "$dd"
  elif [ "${asked_att:-0}" = 0 ]; then jq 'del(.files)' "$src0" > "$src0.2" && mv "$src0.2" "$src0"; fi
  # 23.12 (owner: "everything in the mail - explanations, code, guides, anything - is ALSO in my private
  # Drive"): a full copy of every mail goes to his Drive first (folder "שלוחה 12 - מיילים"), as a Word
  # document, and its link is added at the end of the mail.
  if [ -z "${OWNER12_MAIL_NO_COPY:-}" ]; then
    src=$(mktemp --suffix=.json); cat "$bodyfile" > "$src"
    subj=$(jq -r '.subject // "מייל"' "$src" | tr -d '/\\:*?"<>|' | cut -c1-80)
    d=$(mktemp -d); jq -r '"<html dir=\"rtl\" lang=\"he\"><head><meta charset=\"utf-8\"><title>" + (.subject // "") + "</title></head><body dir=\"rtl\"><h2>" + (.subject // "") + "</h2>" + (if (.html // "") != "" then .html else ((.text // "") | gsub("&";"&amp;") | gsub("<";"&lt;") | gsub("\n";"<br>")) end) + "</body></html>"' "$src" > "$d/mail.html"
    out="$d/mail.html"; mime=text/html; ext=html
    if command -v pandoc >/dev/null 2>&1 && pandoc "$d/mail.html" -f html -t docx -M dir=rtl -M lang=he -o "$d/mail.docx" 2>/dev/null; then out="$d/mail.docx"; mime=application/vnd.openxmlformats-officedocument.wordprocessingml.document; ext=docx; fi
    up=$(OWNER12_SHORT= OWNER12_NO_DRIVE_LOG=1 node "$(dirname "$0")/owner12-upload.mjs" "$out" "שלוחה 12 - מיילים" "בקשה ${REQUEST_ID:-?} - $subj.$ext" "$mime" 2>/dev/null | tail -1)
    link=$(printf '%s' "$up" | jq -r '.webViewLink // .link // .url // empty' 2>/dev/null)
    if [ -n "$link" ]; then
      jq --arg l "$link" '(if (.html // "") != "" then .html += "<p dir=\"rtl\">עותק מלא של המייל הזה, עם כל מה שכתוב בו, שמור בדרייב הפרטי שלך: <a href=\"" + $l + "\">" + $l + "</a></p>" else . end) | .text = ((.text // "") + "\n\nעותק מלא של המייל הזה שמור בדרייב הפרטי שלך: " + $l)' "$src" > "$src.2" && mv "$src.2" "$src"
      echo "(a full copy of this mail is in his Drive: $link)" >&2
    else echo "(could not save a copy of the mail to Drive: $(printf '%s' "$up" | head -c 200)) - put the mail's content in his Drive yourself and add the link" >&2; fi
    bodyfile="$src"; body=""; rm -rf "$d"
  fi
  to=$({ if [ -n "$bodyfile" ]; then cat "$bodyfile"; else printf '%s' "$body"; fi; } | jq -r '.to // "" | if type=="array" then join(",") else . end' 2>/dev/null || true)
  if [ -n "$to" ]; then
    for a in $(printf '%s' "$to" | tr ',; ' '\n\n\n' | grep -v '^$'); do
      if ! grep -qiF -- "$a" /tmp/requests.json 2>/dev/null; then
        echo "{\"error\":\"refused: the address $a is not written in any of his requests. To send to HIM leave \\\"to\\\" empty (\\\"to\\\":\\\"\\\") - the server knows his address. Never make up an address.\"}"; exit 1
      fi
    done
  fi
fi
# 23.12 (request 224: 7 apps were ready but only 1 reached his Drive - the plain drive tool answered
# NOTHING for the big ones and the run ended): a local file ("file":{"path":...}) or one over 25 MB goes
# by itself through tools/owner12-upload.mjs (8 MB pieces, any size) and the Drive link is printed.
if [ "$name" = drive ]; then
  dsrc=$({ if [ -n "$bodyfile" ]; then cat "$bodyfile"; else printf '%s' "$body"; fi; })
  dpath=$(printf '%s' "$dsrc" | jq -r '.file.path // empty' 2>/dev/null)
  if [ -n "$dpath" ] && [ -f "$dpath" ]; then
    dfolder=$(printf '%s' "$dsrc" | jq -r '.folder // ("שלוחה 12 - בקשה " + (env.REQUEST_ID // "?"))' 2>/dev/null)
    dname=$(printf '%s' "$dsrc" | jq -r '.name // empty' 2>/dev/null); [ -n "$dname" ] || dname=$(basename "$dpath")
    up=$(OWNER12_SHORT= node "$(dirname "$0")/owner12-upload.mjs" "$dpath" "$dfolder" "$dname" "$(file -b --mime-type "$dpath" 2>/dev/null || echo application/octet-stream)" 2>&1 | tail -1)
    if printf '%s' "$up" | jq -e '.webViewLink // .link // .url' >/dev/null 2>&1; then echo "$up"; exit 0; fi
    echo "{\"error\":\"the upload of $dname to his Drive failed: $(printf '%s' "$up" | tr -d '"\\' | head -c 200). Try once more; if it fails again, write it in the answer - never say it is in his Drive.\"}"; exit 1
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
[ "$name" = mail ] && [ -n "${REQUEST_ID:-}" ] && : > "/tmp/owner12-mails-$REQUEST_ID.pending"
{ if [ -n "$bodyfile" ]; then cat "$bodyfile"; else printf '%s' "$body"; fi; } | curl -s -m 900 -X POST -H "Authorization: Bearer $jwt" -H 'content-type: application/json' --data-binary @- "${OWNER12_SERVER:-$(cat /tmp/owner12-server 2>/dev/null || echo https://main.176-97-205-33.sslip.io)}/owner12/tool/$name" > "$out"
# 18.12 (owner: save the free engine's keys): everything printed here is sent to the model again in
# EVERY later call. For the free engines (OWNER12_SHORT=1) a big answer is cut; the whole answer
# stays in the file, to read with jq/grep.
n=$(stat -c %s "$out")
[ "$name" = mail ] && [ -n "${REQUEST_ID:-}" ] && grep -q '"ok":true' "$out" 2>/dev/null && mv -f "/tmp/owner12-mails-$REQUEST_ID.pending" "/tmp/owner12-mails-$REQUEST_ID" 2>/dev/null
# 23.12 19:48 (owner: "real and accurate updates in 12/0 of everything it did"): every action that
# REALLY happened (the server answered success) is written in plain Hebrew to /tmp/owner12-actions;
# the run sends these lines with its progress, and key 0 reads them. Nothing the engine only claims.
act() { printf '%s %s\n' "$(TZ=Asia/Jerusalem date +%H:%M)" "$*" | cut -c1-140 >> /tmp/owner12-actions 2>/dev/null || true; }
if [ "$n" -gt 0 ] && ! jq -e '.error' "$out" >/dev/null 2>&1; then
  src_b=$({ if [ -n "$bodyfile" ]; then cat "$bodyfile"; else printf '%s' "$body"; fi; } 2>/dev/null | head -c 20000)
  case "$name" in
    mail) act "נשלח אליך מייל: $(printf '%s' "$src_b" | jq -r '.subject // ""' 2>/dev/null | cut -c1-80)";;
    yemot) c=$(printf '%s' "$src_b" | jq -r '.cmd // ""' 2>/dev/null); pth=$(printf '%s' "$src_b" | jq -r '.params.path // .params.what // ""' 2>/dev/null | sed 's/^ivr2://' | cut -c1-40)
      case "$c" in Get*|get*|Check*) ;; *) act "שינוי במערכת ימות: $c ${pth}";; esac;;
    # 24.12 (request 236 uploaded with the raw Google API - the "done" check did not see it): an upload
    # through the google tool counts too (the name Drive answered with).
    google) if printf '%s' "$src_b" | jq -r '.url // ""' 2>/dev/null | grep -q 'upload/drive'; then gn=$(jq -r '.name // (.body|fromjson?|.name) // empty' "$out" 2>/dev/null | head -1); [ -n "$gn" ] && { act "נשמר בדרייב שלך: $gn"; echo "$(date +%s) DRIVE $gn" >> /tmp/owner12-toollog; }; fi;;
    drive) printf '%s' "$src_b" | jq -e '.upload' >/dev/null 2>&1 || { dn=$(printf '%s' "$src_b" | jq -r '.name // .file.name // empty' 2>/dev/null); [ -n "$dn" ] && { act "נשמר בדרייב שלך: $dn"; echo "$(date +%s) DRIVE $dn" >> /tmp/owner12-toollog; }; };;
  esac
fi
# 23.12 (request 224): an EMPTY answer is not success - say so plainly.
if [ "$n" = 0 ]; then echo "{\"error\":\"the server gave an EMPTY answer to the $name tool (it probably timed out). Nothing was done. For a file use \\\"file\\\":{\\\"path\\\":\\\"<local file>\\\"} (any size, it goes in pieces) and check the link it prints.\"}"; exit 1; fi
if [ -n "${OWNER12_SHORT:-}" ] && [ "$n" -gt 16000 ]; then
  head -c 8000 "$out"; printf '\n...[cut: the answer is %s bytes. The WHOLE answer is in %s - read only what you need with jq or grep]\n' "$n" "$out"
else cat "$out"; echo; fi
