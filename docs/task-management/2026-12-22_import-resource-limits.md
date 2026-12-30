# Board and sound import get resource limits (2026-12-22)

Branch `traci/security/import-resource-limits`, from `develop` at `f437e7750`. Follow-up from the
#1625 review. This repo is public, so this log stays at claim level: board and sound import lacked
resource limits, so one upload could use up the import worker's memory or time. The specifics,
including the review harness results, went to the maintainers privately.

## What changed

1. **Import URLs.** Board and sound import (`Api::BoardsController#import`,
   `Api::SoundsController#import`) accept only the importer's own upload, the URL the no-url branch
   of the same action hands out (`imports/{boards,sounds}/<gid>/upload-<nonce>.<ext>`), as the
   JSON-bundle import already did. `Uploader.valid_import_upload_url?` shares one host-stripping
   helper (`Uploader.uploads_remote_path`) with `import_bundle_remote_path`, whose behaviour is
   unchanged. The only in-repo callers are the upload flows in `services/content-grabbers.js`
   (sounds and boards), which send that URL back. An outside client that imported by URL now gets
   a 400 `invalid import URL`. Traci approved the spec change this needs: the board and sound
   controller specs "should schedule processing for url" pinned an outside `http://` URL.
2. **Work per import.** `lib/import_limits.rb`, applied by an always-on initializer
   (`config/initializers/import_limits.rb`, not inside the `OBF_LINGOLINQ_PATCH` export switch) and
   scoped to `Converters::Utils.remote_to_boards` and `Uploader.remote_zip` by
   `ImportLimits.during_import`, so PDF export of server-built OBZ files is untouched. Inside an
   import it limits how many entries a zip may declare (checked before it is opened, with rubyzip's
   own `Zip::File.count_entries`), how much one entry and the whole import may read (every read
   counts, at least 16 KB each), how much board JSON one entry and the whole import may hold, the
   size of a plain `.obf` download, and how many buttons, images and sounds one board may list. A
   breach raises `Progress::ProgressError`, so the import ends as an errored progress.
3. **Round 2 (2026-12-28), after the second adversarial pass.** Inside an import, zip entries are
   looked up by exact name, never as a pattern. Every board string obf parses is size-checked and
   totalled before it is parsed, whatever its entry is named. Per-board item counts are checked on
   each board's own JSON only: on the nested import path `from_external_nested` hands every board
   the whole set's images and sounds (`lib/converters/lingo_linq.rb:721-723`), so checking there
   counted the set, not the board. And the whole import is counted: boards, buttons, images and
   sounds. Records are made after parsing once per board and referencing button
   (`lingo_linq.rb:357-363`), so the button total bounds that work too.

Caps: 20 MB per entry (`Uploadable::LARGE_IMAGE_MAX_BYTES`), 20,000 entries, 300 MB read per
import, 4 MB per board JSON, 32 MB of board JSON per import, 5,000 buttons, images or sounds per
board; per import, 1,000 boards and 50,000 buttons, images or sounds (round 2).

Rejected: keeping outside import URLs behind a download size and time limit (more code, weaker
guarantee, no in-repo caller needs it); a single cap on the archive's total declared size (does not
count repeated reads or parsed JSON).

## Real sets under the caps

Measured with plain Ruby (no Rails, no database) through `OBF::External.from_obz` (or `from_obf`
for the one `.obf`) inside the import scope, with the round-2 code and its new caps turned off so
every count is recorded. The first four ship in `public/system-boards/`; the rest are the public
OpenBoards example sets `lib/tasks/openaac.rake` imports (re-measured 2026-12-28). "Charged" is the
read budget used; "board JSON" is the board strings parsed; "most on a board" is the largest
buttons, images or sounds list on any one board.

| Set | File | Entries | Boards | Buttons | Images | Charged | Board JSON | Most on a board |
|---|---|---|---|---|---|---|---|---|
| periodic-table | 0.2 MB | 190 | 21 | 734 | 654 | 10.7 MB | 0.4 MB | 105 |
| periodic-table-high-contrast | 0.2 MB | 190 | 21 | 734 | 654 | 10.7 MB | 0.4 MB | 105 |
| crisis-vocabulary | 0.6 MB | 50 | 1 | 48 | 48 | 0.9 MB | 0.1 MB | 48 |
| keyboard | 0.05 MB | 24 | 1 | 67 | 22 | 0.4 MB | 0.03 MB | 67 |
| ck12 | 12.4 MB | 887 | 72 | 681 | 687 | 16.9 MB | 0.3 MB | 12 |
| communikate-20 | 12.8 MB | 1,476 | 96 | 1,383 | 1,379 | 29.0 MB | 1.3 MB | 20 |
| project-core (.obf) | 0.7 MB | 1 | 1 | 36 | 36 | 0 | 0.7 MB | 36 |
| quick-core-24 | 9.0 MB | 694 | 49 | 681 | 644 | 14.1 MB | 0.7 MB | 30 |
| quick-core-40 | 33.8 MB | 2,119 | 63 | 2,140 | 2,103 | 50.9 MB | 3.0 MB | 61 |
| quick-core-60 | 33.3 MB | 2,147 | 61 | 2,122 | 2,085 | 50.4 MB | 2.1 MB | 60 |
| quick-core-84 | 67.0 MB | 4,513 | 77 | 4,509 | 4,467 | 105.7 MB | 5.0 MB | 112 |
| quick-core-112 | 67.1 MB | 4,517 | 78 | 4,552 | 4,510 | 106.8 MB | 5.9 MB | 112 |
| sequoia-15 | 35.5 MB | 2,388 | 247 | 2,348 | 2,346 | 55.4 MB | 6.5 MB | 15 |
| vocal-flair-24 | 45.6 MB | 2,917 | 108 | 2,998 | 2,936 | 69.2 MB | 6.2 MB | 64 |
| vocal-flair-40 | 43.6 MB | 2,860 | 96 | 2,870 | 2,822 | 66.1 MB | 4.2 MB | 63 |
| vocal-flair-60 | 47.4 MB | 3,174 | 95 | 3,141 | 3,095 | 72.3 MB | 3.6 MB | 62 |
| vocal-flair-84 | 54.6 MB | 3,749 | 98 | 3,778 | 3,700 | 86.4 MB | 4.8 MB | 142 |
| vocal-flair-84-with-keyboard | 54.3 MB | 3,747 | 98 | 3,748 | 3,671 | 85.9 MB | 4.3 MB | 112 |
| vocal-flair-112 | 54.2 MB | 3,747 | 98 | 3,742 | 3,664 | 85.8 MB | 4.2 MB | 112 |

None of these sets has sounds. The read budget was first 400 MB, lowered to 200 MB after review,
then set to 300 MB once the minimum charge put quick-core-112 at 107 MB: about 2.8x headroom over
the largest real set. The round-2 caps leave about 4x headroom over the most boards (247) and
about 11x over the most buttons (4,552) and images (4,510); a hand-built personal set larger than
that would be refused.

## Verification

- Red first: the two controller refusal specs failed on develop with the own-URL specs passing;
  `spec/lib/import_limits_spec.rb` could not load (`ImportLimits` did not exist).
- After the fix: `spec/lib/import_limits_spec.rb` (14 examples), the board and sound import
  controller specs, and the `Uploader.valid_import_upload_url?` table pass.
- Mutations, each turning `import_limits_spec.rb` red, files restored from copies: counting each
  entry once; the budget applied outside an import; no import scope in `remote_to_boards`; none in
  `Uploader.remote_zip`; no minimum charge; no board JSON caps; no per-board item check; no plain
  `.obf` size check.
- Regression (first round): `spec/lib/converters`, `exporter_spec`, `uploader_spec`, the boards and
  sounds controller specs, `button_sound_spec` and `spec/initializers`: 955 examples, 33 failures
  with the fix; 944 examples, 33 failures on `develop` (`f437e7750`) in a separate worktree; the
  failing examples are identical (local-environment failures, as in the 2026-12-21 rubyzip check).
- Regression (after the review fixes, same files): 961 examples, 33 failures; the failing examples
  are again identical to `develop`'s.
- Also trimmed to claim level here: the 2026-12-21 rubyzip task log and its lessons entry.

- Round 2 (2026-12-28): 8 new examples in `spec/lib/import_limits_spec.rb` failed on the round-1
  code, each for its own reason (the lookup globbed; no cap on a board without a board name; the
  nested import was refused for the set-wide list; no import totals). After the fix the file passes,
  22 examples. Mutations, each turning the file red, files restored from a copy: the lookup back to
  `glob`; no board string check; hashes counted as boards again (twice: once crashing, once a clean
  recount); no board cap; no import totals; images not totalled.
- Regression after round 2 (same files as above, without `import_limits_spec.rb`): 947 examples,
  33 failures; `develop` at `2cd6dfd53` in a separate worktree: 944 examples, 33 failures; the
  failing examples are identical. The 3 extra examples are this PR's controller and URL specs.
- Real sets through the real entry point (round 2): quick-core-112, sequoia-15 and vocal-flair-84
  imported through `Converters::Utils.remote_to_boards` in an ad hoc, uncommitted spec, with the
  download and the media uploads stubbed (no network): 78 boards and 4,510 images in 36.6 s, 247
  boards and 2,346 images in 28.3 s, and 98 boards and 3,673 images in 29.1 s; none refused. This is
  the step the round-1 measurements skipped (they stopped at `OBF::External.from_obz`).

## Reviews

- Senior-dev pass on `c39e4e776`: approve with comments, no Critical, High or Medium. Acted on: a
  table spec for the URL check. Not acted on: the swallowed error in sound import's
  `MessageBank.json` read (`button_sound.rb`, pre-existing `rescue nil`; the import still fails), and
  a long WAV meeting the 20 MB entry cap (unlikely for browser recordings).
- Adversarial pass on `c39e4e776`: ship with conditions, no Critical or High. Acted on: board JSON
  caps, per-board item counts, a minimum charge per read with one entry lookup, the read budget, the
  "another user" spec ids, and this log (it now stays at claim level). Left as follow-ups: an
  over-limit import shows the generic "make sure you uploaded a valid file" message, and a sound
  import refused part-way keeps the sounds saved before the refusal (pre-existing for any
  mid-import failure).
- Adversarial pass on `eaa92075c` (round 2, 2026-12-28): block. Fixed in round 2: an entry lookup
  that could be made to cost unbounded time, board JSON caps that went by file name, a per-board
  check that counted the whole set on the nested path, and no cap on what the import creates after
  parsing (now per-import board and button totals). Left as follow-ups: no job time limit; the
  memory of an import inside every cap is not measured on the worker; outside picture fetches have
  no default timeout and a full-decode size probe (pre-existing); an oversized data URI is kept in
  the image row after it is rejected (pre-existing); the beta JSON-bundle import is outside the
  import scope.

## Round 3 (2026-12-28): limits on the import job itself

The third adversarial pass (on `ac938dd02`) said block again, and its main finding was a gap the
round-2 change opened. Three rounds of per-path caps each found new paths, so Traci chose to bound
the import job itself and keep only the cheap early checks.

Fact sheet:
- (a) Where the job runs: `Progress.perform_action` (`app/models/progress.rb:233-266`) calls the
  scheduled method (`Board.import`, `ButtonSound.import_for`) in the Resque child. CONFIRMED.
- (b) The worker forks a child per job: the prod worker pool sets no `FORK_PER_JOB`
  (`gcloud run worker-pools describe`, 2026-12-28), and Resque forks unless it is `'false'`
  (resque `worker.rb:829-831`). Container limits: 1 CPU, 2 GiB. CONFIRMED.
- (c) A thread inside the job cannot stop a loop in C code that holds the GVL (the round-2 glob
  case), so the watcher has to be a separate process. CONFIRMED (Ruby threads need the GVL).
- (d) What the user sees after a hard kill: the progress stays `started`, and the API reports
  "possibly crashed" only after 2 hours with no update (`lib/json_api/progress.rb:13-15`).
  CONFIRMED. So the watcher marks the progress errored itself.
- (e) Peak memory of the largest real set (quick-core-112) imported through
  `Converters::Utils.remote_to_boards` in the test environment, with media uploads stubbed:
  VmHWM 977 MB, from 288 MB before the import. MEASURED.

Proposal: `ImportGuard.watch(progress) { ... }` around the import methods in `perform_action`. It
forks a watcher that reads the job's VmRSS from `/proc` once a second. Past 1,536 MB or 30 minutes
(`IMPORT_MAX_RSS_MB`, `IMPORT_MAX_SECONDS`), the watcher SIGKILLs the job, reconnects to the
database and marks the progress errored with a plain message. SIGKILL, not TERM: TERM raises
`Resque::TermException`, which BoyBand re-enqueues, so the bad import would run again. The job
stops the watcher when it ends. Kept from rounds 1 and 2: the upload-URL check, the entry count,
the read budget, the board and count caps. Also closed: round-3 F1 (refuse a parse result that is
not a board object) and F4 (look entries up by their binary name).

Alternatives rejected: `setrlimit` on address space (Ruby with YJIT reserves large virtual memory,
so the limit counts the wrong thing); a watcher thread (blocked by C code holding the GVL); a fourth
round of per-path caps (not converging).

Risks: a killed job is a DirtyExit in Resque's failed queue, and `Worker.requeue_failed` would
re-run it; placeholder boards made before the kill remain (as for any mid-import failure); an
orphaned watcher whose job was killed is reaped by the Resque parent only when it next waits, which
leaves at most one zombie per kill. (Corrected in round 4: that last claim was wrong. Resque waits
only for its own job child, so orphans stayed zombies under PID 1; round 4 adds the reap.) Test: the watcher kills a stand-in process over its memory or
time limit and calls the breach handler; the job is not killed when it stays under. Mutation: no
kill, or no breach handler, must turn it red.

Built in `2a623abea` as proposed, with one addition: the beta JSON-bundle import
(`Board.import_json_bundle`) runs the same nested import, so it is guarded too, which closes that
round-2 follow-up.

Verification (round 3):
- Red first: `spec/lib/import_guard_spec.rb` could not load (`ImportGuard` did not exist), and the
  two new `import_limits_spec.rb` examples failed (the non-ASCII entry read as `nil`; a
  double-encoded board was not refused).
- After the fix: both files pass, 34 examples.
- Mutations, each turning its own examples red, files restored from copies: no kill; no breach
  handler; imports not guarded in `perform_action`; watcher not stopped when the job ends; no
  memory check; no refusal of a non-object board; no binary-name lookup. The first run showed the
  "watcher stopped" examples also failing under unrelated mutations, because a failed example left
  its stand-in process running; the examples now track and clean up their own processes and check
  their own watcher's pid.
- A job stuck in C code (`File.fnmatch` with 26 brace groups, about 10 s unguarded) under a 1 s
  ceiling was stopped after 1.3 s by SIGKILL, and the breach handler ran (plain Ruby check,
  uncommitted).
- Regression, the earlier files plus `spec/models/progress_spec.rb` and
  `spec/lib/json_api/progress_spec.rb`: 985 examples, 33 failures; `develop` at `2cd6dfd53`: 982
  examples, 33 failures; the failing examples are identical.

Still open after round 3: the grid size taken unchecked on board save (pre-existing, also the web
create and update routes; its own PR); placeholder boards left by a stopped import; a stopped job
is a DirtyExit that `Worker.requeue_failed` would re-run; one bad import can still hold the single
worker for up to the time ceiling, so repeated uploads still delay other jobs; the ceilings are
measured locally, not yet on the worker.

## Round 4 (2026-12-29): what a stop leaves behind

The fourth adversarial pass (on `2a623abea`) said ship with conditions. A fifth pass checked its
findings, and Traci asked for the fixes, with a review of them before any push. Ratings below are
after that check.

Fact sheet:
- (a) Temp files of an import: the download (`lib/converters/utils.rb:120`, unlinked only on
  success at `:139`; `lib/uploader.rb:922`), upload stash files (`app/models/concerns/uploadable.rb`)
  and ImageMagick's private folders (`lib/image_magick_runner.rb`). All go through Tempfile or
  `Dir.mktmpdir`, which read `TMPDIR`. CONFIRMED.
- (b) Resque ends a job child with `exit!` (resque `worker.rb:960`), which skips Tempfile
  finalizers, so a failed or refused import also leaves its download (pre-existing). On the worker,
  `/tmp` is the instance's memory. CONFIRMED (code; Cloud Run worker-pool memory docs, checked
  2026-12-29).
- (c) The job child, the watcher and the Resque parent share one process group: nothing calls
  `setsid` or `setpgid` (resque, BoyBand, app). A group kill as first proposed would have killed the
  worker. CONFIRMED (grep, and a probe in the fifth pass).
- (d) The worker's `--command` is `bin/docker-worker-entrypoint`, which execs rake, so the Resque
  parent is PID 1 and inherits orphans; it waits only for its own job child (resque
  `worker.rb:604,972`). CONFIRMED.
- (e) A normal finish cannot look like a vanished job: the job stops and waits for its watcher in
  `watch`'s ensure before it returns. CONFIRMED (`lib/import_guard.rb`, `stop`).
- (f) `after_fork` hooks run only in a forked job child (resque `worker.rb:343-345`). CONFIRMED.

Changes (`lib/import_guard.rb`, `lib/tasks/resque.rake`, `app/models/progress.rb`):
1. Each guarded import gets its own folder as `TMPDIR`, removed by the job on every path and by the
   watcher after a stop; folders older than twice the time ceiling are swept.
2. The job leads its own process group and the watcher takes its own before it starts watching, so
   a stop also ends the commands the import started, never the worker or the watcher.
3. A job that disappears without a stop (out-of-memory kill, Resque's kill after its TERM timeout)
   is marked errored with a plain message, and the rest of its process group is ended, so commands
   it started release their files.
4. The guard is armed only by Resque's `after_fork` hook; a console, runner or inline call runs the
   import unguarded.
5. The Resque parent reaps orphaned processes (non-blocking) before each fork.
6. A stop logs its reason, memory and time; a finish logs the job's peak memory and time. Ids and
   numbers only.
7. The wiring spec now runs the import inside the guard, and every `watch` example runs in a
   stand-in job process.

Rejected: killing the process group without new groups (kills the worker); a container-memory
trigger from the cgroup (not proven readable on the worker; left until measured).

Verification (round 4):
- Red first: 10 of 20 examples in `spec/lib/import_guard_spec.rb` failed before the change, each for
  its own reason; one more passed vacuously (an unknown message compared nil with nil) and was
  tightened before the fix.
- After the fix: 20 examples pass, five runs.
- 18 mutations, each turning its own examples red: no group kill on a stop; none when the job vanishes; watcher left in the job's group;
  job left in the worker's group; no vanished-job marking; no folder removal by the job; none by
  the watcher; no `TMPDIR`; `TMPDIR` not restored; no stale sweep; blocking reap; no peak log; no
  stop log; no arming check in `perform_action`; import run outside the guard; no `after_fork`
  hook; armed in the parent; no reap hook. Two first survived because the watcher's group was set
  from both sides; the job-side call was redundant and was removed.
- A real Resque worker on a private Redis, with the parent acting as PID 1, ran a stopped job and
  two normal ones: the worker survived in its own group, the guard was armed only in job children,
  the stop was recorded, the command the job started died, every import folder was removed, and no
  zombies were left.
- Once, two empty import folders were left in `/tmp`: the stale-folder example made them in the
  shared `/tmp` before reading a constant that did not exist yet in the red-first run, so that
  failure left them behind (found by the review of the fixes). The example now works in its own
  folder.
- Regression, the round-3 set plus both import spec files: 1,026 examples, 33 failures; `develop`
  at `2cd6dfd53` (this branch's base): 979 examples, 33 failures; the failing examples are
  identical, and the 47 extra examples are this PR's specs. After merging `develop` (`2b09d029b`,
  which has #1633's fix for local OpenSymbols calls): 1,026 examples, 1 failure on the branch; 979
  examples, 1 failure on `develop`; the same example.

Still open after round 4, follow-ups: stored bytes per media record (pre-existing: one record per
board and referenced item, so a set can multiply what it stores; one record per item per import, or
a byte budget, and rejected pictures must keep their data because they are shown from it); the log
import has no size cap and no guard; the container-memory trigger; the rest of the round-3 list.

Review of the fixes (on `2d356f50d`): ship with conditions, no Critical or High. Medium: a job
killed from outside left the commands it started running, holding their deleted files in memory;
fixed in `289d182f2` (the watcher also ends the job's group then), with a spec and a mutation. Low:
the stale-folder example's leak above, fixed in the same commit. Also checked and clean: nothing
later reads the job's temp folder, the reap cannot take Resque's own child, a finished or TERM'd
import is never marked errored, the guard arms only in the job child, the rake file's early
require is safe, and the log lines carry ids and numbers only.

## Round 7 (2026-12-29): gaps with the same root cause

A seventh pass reviewed the gaps the PR leaves. Nothing was Critical or High, and every gap was
pre-existing. Traci folded in the two with this PR's root cause (an uploaded or named file processed
without limits), as completeness rather than for an expected attacker: she judges a deliberately
crafted upload against this app very unlikely.

Fact sheet:
- (a) The log import schedules `Exporter.process_log` with whatever `url` or `content` it is sent
  (`app/controllers/api/logs_controller.rb:244-248`), and `process_log` fetches the value as a URL
  when any line starts with `http` (`lib/exporter.rb:530-531`), keeping the whole body in memory. It
  was not in `ImportGuard::GUARDED`. CONFIRMED.
- (b) The no-url branch hands out `imports/logs/<gid>/upload-<nonce>.txt`
  (`logs_controller.rb:251`), the same shape as board and sound uploads. CONFIRMED.
- (c) A nested import makes one picture record per board that uses an item
  (`lib/converters/lingo_linq.rb:357-438`, set-wide lists at `:721-723`), each storing the item's
  data, so the stored bytes are not bounded by the read budget. CONFIRMED by a spec: a set of 4
  boards sharing one picture makes 4 records.
- (d) Stored picture data of the 14 public example sets, counted per record made: largest
  quick-core-112, 4,510 records, 103.5 MiB; no picture over 5 MB. MEASURED 2026-12-29.

Changes:
1. The log import refuses a URL (any line starting with `http`, in `url` or `content`) unless it is
   the importer's own log upload (`Uploader.valid_import_upload_url?` with `logs: 'txt'`); inline
   content works as before. `Exporter.process_log` runs under `ImportGuard`.
2. `ImportLimits.charge_stored_media!` counts the data each new picture or sound record will store,
   before the record is made, against 300 MiB per import (about three times the largest real set).

Rejected: one record per item per import (changes how records are shared between boards, a larger
behaviour change than a budget).

Verification (round 7):
- Red first: 4 new examples failed on `26112ea78` (log upload URL not accepted for `:logs`; outside
  log URLs scheduled; log import not guarded; the stored budget not enforced). The two "accepted"
  examples passed before and after, as they should.
- After the fix: `uploader_spec`, `import_guard_spec`, `import_limits_spec` and
  `logs_controller_spec` pass, 347 examples, except `uploader_spec.rb:263`, which fails the same way
  on `develop` locally.
- 7 mutations, each turning its own examples red: no URL check; only the `url` parameter checked;
  start-of-string instead of any-line match; no `:logs` kind; log import not guarded; no charge
  before a record is made; no budget check. An interrupted first run left one mutation in place; it
  was restored from the commit before the re-run.
- Regression, the round-4 set plus `logs_controller_spec`: 1,141 examples, 1 failure; `develop` at
  `2b09d029b` (this branch's base): 1,088 examples, 1 failure; the same example. The 53 extra
  examples are this PR's specs.

Not folded, follow-ups: one import can hold the single worker for up to the time ceiling (an import
lane is infra and cost, Scot's call); outside picture fetches have no timeout (different root cause,
shared code); grid size on board save (own PR); the import rate-limit entry never matches the import
routes; the in-app log import fetches its upload unsigned and may fail on production (check on
staging); the generic refusal message. Release step: the dev environment's worker runs the staging
image, so the guard is first live on staging; import a large set there and read the
`[ImportGuard] finished` line.

Reviews of round 7: the eighth pass (on `70b5b600a`) said ship and found four things; a ninth pass
checked those findings and the proposed fixes. Outcome:
- The stored-media budget counts only `data:` values (Low after the ninth pass: only a hand-built
  file reaches it, and no public set has such a record). Not changed; the code comment now says what
  is counted.
- The log import fetches its upload unsigned, which the uploads bucket refuses, so log import by
  file probably fails on deployed environments (pre-existing, confirmed in code and config, not
  probed live). A separate root cause, so a follow-up. It must land after this PR: signing is safe
  only because the import now accepts nothing but the user's own upload. It changes one existing
  spec stub (`spec/lib/exporter_spec.rb`, needs approval), and its error message must leave the
  signed URL out.
- The beta JSON-bundle import runs outside the import scope (Low: hand-built bundle only, opt-in
  beta flags, job ceilings already apply). Not changed.
- Spec gaps, fixed in `c0020797a`: the stored-media refusal now asserts the exact count (2 records,
  4,022 bytes each under a 10,000 budget); a picture given inline as a url is counted the same way;
  a supervisor's log import is checked against the supervisor's own upload key. Mutations: charge
  after the record is made; no charge on the url branch; checking the supervisee's key. Each turns
  its own example red.
- An unrelated example, `logs_controller_spec.rb` "trends should return additional data for admins",
  failed in 2 of 7 local runs of that file on the branch, and passed alone, with the new supervisor
  example, and in the other runs. The trends action is not touched by this PR. The cause is not
  confirmed; other sessions on this machine share the test Redis and database. Left as is.
  Re-checked the same day: `spec_helper.rb` clears every key in the test Redis namespaces before
  each example, in every spec run that uses the same Redis, from any worktree. The example writes
  `global/stats/trends` and reads it back a moment later. With a second process clearing those
  keys on a private Redis, the example failed 3 of 3 times with the same response ("Data is
  generating"); with none, the file passed 10 of 10 (5 on the shared Redis, 5 on a private one).
  Another worktree's spec run ended at 20:54:46, inside the window of the two failures. Cause: a
  concurrent local spec run, not this PR. CI runs each job alone, so it is not exposed.
