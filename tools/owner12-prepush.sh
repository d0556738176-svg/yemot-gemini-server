#!/usr/bin/env bash
# Extension 12 (owner, 15.12): the free engines may change the system too, as
# he asked - but a code push to the live servers (main, the ext2 branch) goes
# out only when the repository's own tests pass on exactly what is pushed.
# The server's updater also rolls back a version that does not start.
# Used as git's pre-push hook in the owner12 run (core.hooksPath).
fail=0
while read -r lref lsha rref rsha; do
  case "$rref" in
    refs/heads/main|refs/heads/work/*|refs/heads/master)
      [ "$lsha" = 0000000000000000000000000000000000000000 ] && { echo "deleting $rref is not allowed" >&2; fail=1; continue; }
      d=/tmp/owner12-prepush-$lsha; rm -rf "$d"
      git worktree add -f -q "$d" "$lsha" >/dev/null 2>&1 || { echo "cannot check $lsha" >&2; fail=1; continue; }
      # 28.12 (request 266): install scripts must run - with --ignore-scripts the ffmpeg-static
      # binary is never downloaded and its tests fail with ENOENT on every push, valid or not.
      ( cd "$d" && [ -f package.json ] && npm ci --no-audit --no-fund >/dev/null 2>&1 || npm install --no-audit --no-fund >/dev/null 2>&1
        timeout 900 node --test > /tmp/owner12-prepush.log 2>&1 ); rc=$?
      grep -E '^# (pass|fail)' /tmp/owner12-prepush.log >&2
      git worktree remove -f "$d" >/dev/null 2>&1
      if [ $rc -ne 0 ]; then echo "the tests failed for $rref: the push was refused. Fix the code (see /tmp/owner12-prepush.log) and push again." >&2; grep -B2 -A12 '^not ok' /tmp/owner12-prepush.log | head -60 >&2; fail=1; fi;;
  esac
done
exit $fail
