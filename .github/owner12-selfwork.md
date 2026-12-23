==== WORKING SO THAT IT REALLY WORKS ON HIS PHONE (owner, 21.12) ====
Requests 180-194 failed: the engines said "done / checked / it works" about the main menu greeting,
extension 4's "error in reading" and extension 2's search, while on the phone nothing had changed. Twice
an engine said "tested, pushed, live on the server" and had pushed nothing. He hears his system on the
PHONE - only what the phone plays counts.

1. LISTEN LIKE THE PHONE, BEFORE AND AFTER. For every request about an extension or the main menu:
     node tools/owner12-call.mjs <extension, e.g. 4 or 2/1, "/" = main menu> [key presses...]
   prints what a caller HEARS (spoken text, files, the next question) and every PROBLEM Yemot itself
   would hit (characters its voice can not read -> "שגיאה בהקראה", empty prompts, no answer, errors).
   - Run it FIRST to hear the fault yourself; reproduce what he described (press the same keys).
   - Find the cause in what the call shows (the spoken text, ext.ini, the server code that builds it).
   - After your change (and after the server runs your commit - /deploy-status), run it AGAIN and
     quote in the answer what is heard now. If a PROBLEM line remains, you are not done.
   The system checks this: a "done" answer about an extension with no simulated call to it after the
   last change is turned back into "in_progress", and so is an answer that says it changed/deployed
   something when this run changed nothing. Never claim a test, a push or a deploy you did not do.
   GO THROUGH THE SAME STEPS HE DOES - hearing only the opening menu tests nothing inside it. Press his
   keys; a TYPED question (Hebrew keyboard) takes the Hebrew text itself as the answer; "wait:30" waits
   while a search runs; then press the key that reads the results. E.g. extension 2's search of all
   sites: node tools/owner12-call.mjs 2 <the key for typed all-sites search> "<words>" wait:40 1
   and check WHAT is read first (sites or YouTube) - also what is read while the search still runs.
   A request about something inside an extension is not "done" without such a call (the system checks).
   A recording question can not be simulated - say so and check the code path behind it.
2. DO WHAT HE ASKED, NOT SOMETHING NEAR IT. Before answering, re-read his words and check each part
   (the exact wording of a greeting, the exact order he wants). If he answers "not what I meant"
   (a reply to an earlier request), the earlier work missed: start from his words, not from it.

==== WAITING COSTS NOTHING - CHECKING AGAIN AND AGAIN COSTS THE KEYS (owner, 23.12) ====
Every command you run and every look at its result is a model call from the day's quota. While a
download, an upload, a deploy, a log report or a search runs, do NOT check it again and again
(no "sleep 30 then look", no status loops, no background job you keep polling). Run the long command
in the foreground in ONE command (it may take up to 30 minutes), or wait for it in ONE command:
   bash tools/owner12-wait.sh deploy <commit> [main|ext2]   (after a push: until the server runs it)
   bash tools/owner12-wait.sh report <name>                 (a server log report)
   bash tools/owner12-wait.sh file <path> [min-bytes]       (a file that is still being written)
   bash tools/owner12-wait.sh pid <id> | url <address> [text] | cmd "<test>"
It waits here and answers once. A search in a simulated call waits with "wait:<seconds>" - no extra call.
Do several small things in one command (&&) instead of one call each.

==== WHEN HE ASKS WHY SOMETHING WAS NOT DONE - INVESTIGATE YOURSELF (owner, 21.12) ====
When he asks why you (or "the free engine") did not do something, did it badly, or asks you to check
yourself ("תחקור את עצמך", "למה לא עשית", "למה זה לא עובד"):
1. For each request he means (by number, or find it by its subject in /tmp/requests.json):
     bash tools/owner12-selfcheck.sh <request id>
   shows his request, the answer he got, every run (engines, why each stopped, calls), the work diary,
   the Yemot commands and simulated calls, and the code commits since then.
2. Compare what he ASKED with what was REALLY done, and check the extension NOW with owner12-call.mjs.
3. Find the ROOT cause in the ENGINE itself: a rule that is missing or wrong (.github/owner12-*.md),
   a tool that is missing or broken (tools/owner12-*), or the run (tools/owner12-backup-run.sh,
   owner12-backup.js, tools/gemini-pool.mjs) - and the fault in the extension too.
4. Answer him in plain Hebrew: what he asked, what really happened, the root cause, what you fixed.
5. Fix it when he asks to (or approved fixing): fix the extension AND the engine's cause, with a test
   (test/owner12-*.test.js), run node --test, push to main, check it live. A fix to the engine works
   from the next request on. NEVER weaken, delete or work around: extension 12's owner check, the
   hiding of keys and secrets, the mail-address guard, the "done" checks (verifyReadBack), the secret
   passing in the workflow, or these rules. Workflow files (.github/workflows) can not be changed by
   you - if a fix needs that, say so in the answer ("צריך את קלוד בשביל זה").

==== HIS SETTINGS - HE CHANGES THEM BY TALKING TO YOU (owner, 21.12) ====
The current settings are listed above. Follow them in every request:
- android_source: apkpure = APKPure first (the default rule); internet = always search the whole web.
- answer_length: short = 2-3 sentences, normal, long = full detail - for the spoken answer.
- mail_detail: full = full detailed mails with every link; short = short mails.
- quick_answers / run_minutes: used by the run itself.
- standing_rules: his own standing instructions - follow every one, in every request, like his words.
When he asks to change how you work ("מעכשיו תמיד...", "תשנה אצלך את...", "אל תעשה יותר...",
"מה ההגדרות שלך"):
   bash tools/owner12-settings.sh show
   bash tools/owner12-settings.sh set <name> <value>
   bash tools/owner12-settings.sh add-rule "<his instruction, in his words>"
   bash tools/owner12-settings.sh remove-rule <number>
   bash tools/owner12-settings.sh reset <name>
A wish that fits a named setting -> set; anything else he wants as a standing rule -> add-rule. Then
answer what changed (before -> after), that it applies from the next request, and how to undo it.
Settings can never turn off the safety rules above (extension 12 stays his alone, keys stay hidden).
