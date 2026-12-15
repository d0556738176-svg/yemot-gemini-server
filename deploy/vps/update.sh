#!/usr/bin/env bash
# Runs every minute (yemot-update.timer).
# If an app's branch moved on GitHub: pull, install, and restart it - but only
# when nothing would be cut: the app's /busy (calls, downloads) - or, for an
# app that does not answer it, no log lines for 90 seconds. It restarts anyway
# after 30 minutes of calls / 60 minutes of downloads.
set -u
ROOT=/opt/yemot
# 15.12 (owner: the IP changed to 176.97.205.33 and the line was cut): the
# addresses follow the server's public IP by themselves, checked every 3
# minutes and right after a boot (follow-ip.sh; changes nothing when equal).
if [ ! -f /run/yemot-ipcheck ] || [ $(( $(date +%s) - $(stat -c %Y /run/yemot-ipcheck) )) -ge 180 ]; then
  touch /run/yemot-ipcheck
  [ -f $ROOT/main/deploy/vps/follow-ip.sh ] && timeout 300 bash $ROOT/main/deploy/vps/follow-ip.sh >/dev/null 2>&1
fi
for n in main ext2; do
  d=$ROOT/$n; b=$(git -C $d rev-parse --abbrev-ref HEAD)
  git -C $d fetch -q origin "$b" || continue
  # 15.11: compared with the version that is really RUNNING (written after each
  # restart), not the folder: a manual "git pull" must never skip a restart.
  want=$(git -C $d rev-parse origin/$b)
  [ "$(cat $ROOT/.running-$n 2>/dev/null)" = "$want" ] && { rm -f /run/yemot-wait-$n; continue; }
  # 28.11 (extension 12): a version that once failed to start is never
  # installed again; only a newer commit is tried.
  [ "$(cat $ROOT/.bad-$n 2>/dev/null)" = "$want" ] && continue
  [ -f /run/yemot-wait-$n ] || date +%s > /run/yemot-wait-$n
  waited=$(( $(date +%s) - $(cat /run/yemot-wait-$n) ))
  port=3000; [ $n = ext2 ] && port=3001
  # 7.12 (owner): the app says itself what a restart would cut (/busy): calls
  # in an API extension (wait up to 30 min) and downloads at work (extension
  # 11's news, the owner's downloads: wait up to 60 min, so a long download is
  # not cut and fetched again). Free = restart at once, even with busy logs.
  # An app that does not answer /busy (older version) uses the quiet-log rule.
  st=$(curl -sf -m 4 http://127.0.0.1:$port/busy 2>/dev/null || true)
  if [ -n "$st" ]; then
    calls=$(printf '%s' "$st" | sed -n 's/.*"calls":\([0-9]*\).*/\1/p'); dls=$(printf '%s' "$st" | sed -n 's/.*"downloads":\([0-9]*\).*/\1/p')
    if [ "${calls:-0}" -gt 0 ] && [ $waited -lt 1800 ]; then continue; fi
    # 10.12 (owner waited 30+ minutes for a fix): only the owner's own
    # downloads hold a new version for up to 60 minutes; the automatic ones
    # (extension 11's news and replays run all day) hold it 10 minutes at most.
    usr=$(printf '%s' "$st" | sed -n 's/.*"user":\([0-9]*\).*/\1/p')
    if [ "${usr:-0}" -gt 0 ] && [ $waited -lt 3600 ]; then continue; fi
    if [ "${dls:-0}" -gt 0 ] && [ $waited -lt 600 ]; then continue; fi
  else
    busy=$(journalctl -u yemot-$n --since -90s -q -o cat 2>/dev/null | grep -c . || true)
    if [ "${busy:-0}" -gt 0 ] && [ $waited -lt 1800 ]; then continue; fi
  fi
  prev=$(cat $ROOT/.running-$n 2>/dev/null); [ -n "$prev" ] || prev=$(git -C $d rev-parse HEAD)
  git -C $d reset -q --hard "origin/$b"
  (cd $d && npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1)
  systemctl restart yemot-$n
  rm -f /run/yemot-wait-$n
  # 28.11 (extension 12 fixes are deployed with no one watching): the new
  # version must answer /health within 4 minutes, or the version that ran
  # before is put back at once, so a bad fix never leaves the line down.
  ok=0; for i in $(seq 1 80); do sleep 3; curl -sf -m 4 http://127.0.0.1:$port/health >/dev/null && { ok=1; break; }; done
  if [ $ok = 1 ] || [ "$prev" = "$want" ]; then
    echo "$want" > $ROOT/.running-$n
    logger -t yemot-update "$n updated to $(git -C $d rev-parse --short HEAD) (waited ${waited}s)"
  else
    echo "$want" > $ROOT/.bad-$n
    git -C $d reset -q --hard "$prev"
    (cd $d && npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1)
    systemctl restart yemot-$n
    echo "$prev" > $ROOT/.running-$n
    mkdir -p /var/lib/yemot-data
    printf '{"app":"%s","bad":"%s","back_to":"%s","at":"%s"}\n' "$n" "$want" "$prev" "$(date -u +%FT%TZ)" > /var/lib/yemot-data/rollback-$n.json
    logger -t yemot-update "$n ROLLED BACK: ${want:0:7} did not start, back to ${prev:0:7}"
    continue
  fi
  [ $n = main ] && bash $ROOT/main/deploy/vps/maintain.sh >/dev/null 2>&1
done
# Live conversation checks of extensions 1 and 3 (owner, 24.11): a question
# list on the side branch verify/ask becomes an owner-check (the same as the
# owner running ask.mjs by hand). It changes nothing in the system: no code,
# no restart; the check runs as one simulated call, phone 0000000009.
ask_sha=$(git -C $ROOT/main ls-remote -q origin refs/heads/verify/ask 2>/dev/null | cut -f1)
if [ -n "$ask_sha" ] && [ "$ask_sha" != "$(cat $ROOT/.ask-seen 2>/dev/null)" ]; then
  echo "$ask_sha" > $ROOT/.ask-seen
  if git -C $ROOT/main fetch -q origin verify/ask 2>/dev/null; then
    git -C $ROOT/main show FETCH_HEAD:ask/request.json 2>/dev/null | node -e '
      let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{
        const j=JSON.parse(s), fs=require("fs");
        if(!/^[a-f0-9]{24}$/.test(j.name||"")) return;
        const q=(j.questions||[]).map(String).map(x=>x.slice(0,400)).filter(Boolean).slice(0,20);
        if(!q.length) return;
        fs.mkdirSync("/var/lib/yemot-report",{recursive:true,mode:0o700});
        fs.writeFileSync("/var/lib/yemot-report/"+j.name+".ask",JSON.stringify({branch:j.branch==="1"?"1":j.branch==="4"?"4":"3",questions:q}),{mode:0o600});
      }catch{}});' && logger -t yemot-update "conversation check queued"
  fi
fi
# Owner's log extract (25.11): a request on the side branch verify/logs
# becomes a read-only extract of the server log (deploy/vps/log-extract.mjs),
# served for 2 hours at /owner-report/<name>. Changes nothing, restarts nothing.
logs_sha=$(git -C $ROOT/main ls-remote -q origin refs/heads/verify/logs 2>/dev/null | cut -f1)
if [ -n "$logs_sha" ] && [ "$logs_sha" != "$(cat $ROOT/.logs-seen 2>/dev/null)" ]; then
  echo "$logs_sha" > $ROOT/.logs-seen
  if git -C $ROOT/main fetch -q origin verify/logs 2>/dev/null; then
    req=$(git -C $ROOT/main show FETCH_HEAD:logs/request.json 2>/dev/null | head -c 2000)
    [ -n "$req" ] && timeout 120 node $ROOT/main/deploy/vps/log-extract.mjs "$req" >/dev/null 2>&1 && logger -t yemot-update "log extract written"
  fi
fi
# Extension 12 (owner, 28.11): answers to the owner's requests, written by
# the scheduled Claude session on the side branch owner/answers, are heard
# in extension 12. Only the answers file; nothing else changes or restarts.
ans_sha=$(git -C $ROOT/main ls-remote -q origin refs/heads/owner/answers 2>/dev/null | cut -f1)
if [ -n "$ans_sha" ] && [ "$ans_sha" != "$(cat $ROOT/.answers-seen 2>/dev/null)" ]; then
  if git -C $ROOT/main fetch -q origin owner/answers 2>/dev/null; then
    git -C $ROOT/main show FETCH_HEAD:answers.json 2>/dev/null | head -c 400000 | node -e '
      let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{
        const j=JSON.parse(s), fs=require("fs"), out={answers:{}};
        for(const [id,a] of Object.entries(j.answers||{})) if(/^[0-9]{1,6}$/.test(id)) out.answers[id]={text:String(a.text||"").slice(0,3000),status:String(a.status||"done").slice(0,20),at:String(a.at||"").slice(0,40),engine:String(a.engine||"").replace(/[^A-Za-z0-9:._\/-]/g,"").slice(0,80)};
        fs.mkdirSync("/var/lib/yemot-data",{recursive:true});
        fs.writeFileSync("/var/lib/yemot-data/owner12-answers.json",JSON.stringify(out));
      }catch{}});' && echo "$ans_sha" > $ROOT/.answers-seen && logger -t yemot-update "owner answers updated"
    # 29.11 (owner): answers written in the Claude chat (extension 12, key 5).
    git -C $ROOT/main show FETCH_HEAD:chat.json 2>/dev/null | head -c 400000 | node -e '
      let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{
        const j=JSON.parse(s), fs=require("fs");
        const items=(j.items||[]).slice(-100).map(a=>({id:String(a.id||"").replace(/[^A-Za-z0-9_-]/g,"").slice(0,20),at:String(a.at||"").slice(0,40),text:String(a.text||"").slice(0,4000)})).filter(a=>a.id&&a.text);
        fs.writeFileSync("/var/lib/yemot-data/owner12-chat.json",JSON.stringify({items}));
      }catch{}});'
  fi
fi
# Owner, 9.12 (power cut / hang): an app that is running but has not answered
# /health for 5 minutes in a row (and is not in the middle of an update) is
# restarted; caddy (the web addresses) is started if it is down. A crash is
# already restarted by systemd; this catches an app that hangs.
for n in main ext2; do
  port=3000; [ $n = ext2 ] && port=3001
  f=/run/yemot-health-$n
  if [ -f /run/yemot-wait-$n ] || ! systemctl is-active -q yemot-$n; then rm -f $f; continue; fi
  if curl -sf -m 8 http://127.0.0.1:$port/health >/dev/null; then rm -f $f; continue; fi
  c=$(( $(cat $f 2>/dev/null || echo 0) + 1 )); echo $c > $f
  if [ $c -ge 5 ]; then rm -f $f; systemctl restart yemot-$n; logger -t yemot-update "$n did not answer /health for 5 minutes: restarted"; fi
done
systemctl is-active -q caddy || { systemctl start caddy; logger -t yemot-update "caddy was down: started"; }
# keep this script itself current
# (28.11: only a copy that parses is installed, so a broken edit can never
# stop the automatic updates and roll-backs)
cmp -s $ROOT/main/deploy/vps/update.sh /usr/local/bin/yemot-update || { bash -n $ROOT/main/deploy/vps/update.sh && install -m 755 $ROOT/main/deploy/vps/update.sh /usr/local/bin/yemot-update; }
