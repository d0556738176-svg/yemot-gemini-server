#!/usr/bin/env bash
# 23.12 (owner: "while a download or an action runs, the key must WAIT and not be wasted - in everything
# that needs waiting"). Each check the agent makes is a model call that costs the day's quota; one of
# these commands waits HERE, on this computer, and returns only when the thing is ready - one call.
#   bash tools/owner12-wait.sh deploy <commit> [main|ext2]   until the live server runs that commit (max 40 min)
#   bash tools/owner12-wait.sh report <name>                 until $OWNER12_SERVER/owner-report/<name> is ready (max 15 min)
#   bash tools/owner12-wait.sh url <address> [text]          until the address answers (with that text) (max 30 min)
#   bash tools/owner12-wait.sh file <path> [min-bytes]       until the file exists (and is that big) and stops growing (max 60 min)
#   bash tools/owner12-wait.sh pid <process id>              until that background process ends (max 120 min)
#   bash tools/owner12-wait.sh cmd "<shell test>"            until the test succeeds (max 30 min)
# Add a last argument "max=<minutes>" to change the limit. Prints one line when done (or when the limit came).
set -uo pipefail
kind=${1:?what to wait for}; shift
max=""; args=(); for a in "$@"; do case "$a" in max=*) max=${a#max=};; *) args+=("$a");; esac; done
SRV=${OWNER12_SERVER:-$(cat /tmp/owner12-server 2>/dev/null || echo https://main.176-97-205-33.sslip.io)}
start=$(date +%s)
until_ok() { # limit-minutes step-seconds test...
  local lim=$((${max:-$1} * 60)) step=$2; shift 2
  while :; do
    if "$@"; then echo "ready after $(( ($(date +%s) - start) / 60 )) min $(( ($(date +%s) - start) % 60 )) s"; return 0; fi
    [ $(( $(date +%s) - start )) -ge "$lim" ] && { echo "NOT ready after $((lim / 60)) minutes - say so in the answer, do not wait in a loop"; return 1; }
    sleep "$step"
  done; }
case "$kind" in
  deploy) sha=${args[0]:?commit}; unit=${args[1]:-}
    t() { local j; j=$(curl -s -m 15 "$SRV/deploy-status") || return 1
      if [ -n "$unit" ]; then printf '%s' "$j" | jq -e --arg u "$unit" --arg s "$sha" '.[$u].running // "" | startswith($s[0:7])' >/dev/null
      else printf '%s' "$j" | jq -e --arg s "$sha" '[.main.running, .ext2.running] | map(. // "") | any(startswith($s[0:7]))' >/dev/null; fi; }
    until_ok 40 30 t; r=$?
    curl -s -m 15 "$SRV/deploy-status" | jq -c '{main:{running:.main.running,lastRollback:.main.lastRollback},ext2:{running:.ext2.running,lastRollback:.ext2.lastRollback}}' 2>/dev/null; exit $r ;;
  report) n=${args[0]:?name}; t() { curl -s -m 20 -o /tmp/owner12-report-"$n" -w '%{http_code}' "$SRV/owner-report/$n" | grep -q '^200$' && [ -s /tmp/owner12-report-"$n" ] && ! grep -q '"pending"' /tmp/owner12-report-"$n"; }
    until_ok 15 20 t; r=$?; [ $r = 0 ] && { echo "report in /tmp/owner12-report-$n:"; head -c 6000 /tmp/owner12-report-"$n"; echo; }; exit $r ;;
  url) u=${args[0]:?address}; want=${args[1]:-}; t() { local b; b=$(curl -s -m 20 -L "$u") || return 1; [ -z "$want" ] || printf '%s' "$b" | grep -qF -- "$want"; }
    until_ok 30 20 t; exit $? ;;
  file) f=${args[0]:?path}; minb=${args[1]:-1}; last=-1
    t() { local n; n=$(stat -c %s "$f" 2>/dev/null) || return 1; [ "$n" -ge "$minb" ] || return 1; [ "$n" = "$last" ] && return 0; last=$n; return 1; }
    until_ok 60 15 t; r=$?; ls -la "$f" 2>/dev/null; exit $r ;;
  pid) p=${args[0]:?process id}; t() { ! kill -0 "$p" 2>/dev/null; }; until_ok 120 10 t; exit $? ;;
  cmd) c=${args[0]:?test}; t() { bash -c "$c" >/dev/null 2>&1; }; until_ok 30 15 t; exit $? ;;
  *) echo "usage: deploy <commit> | report <name> | url <address> [text] | file <path> [min-bytes] | pid <id> | cmd \"<test>\""; exit 2 ;;
esac
