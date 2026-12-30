# Supervisor sync: supervisees after the tenth

Branch `traci/fix/supervisor-sync-all-supervisees`, from develop 50199f868. Found during F9
([2026-12-18_f9-installed-app-reads.md](./2026-12-18_f9-installed-app-reads.md), "Follow-up"; issue draft in the #1601
body). Investigation first; no fix decided.

## Question

A supervisor's sync walks `user.supervisees`, which the user JSON caps at 10. When does a sync miss supervisees 11
and up, what breaks for the person (online and offline), who else reads that list assuming it is complete, and what
would a correct fix need to respect (permissions, concurrency)?

## Learnings consulted

- `LEARNINGS-2026-01_to_2026-09.md`, "supervisor `currentUser.supervisees` is REFETCHED + overwritten at >=10": the
  `/supervisees` index overwrites the list wholesale; per-supervisee fields must come from the shared serializer.
- Same file, "authorizing the supervisee-list owner does not authorize the children inside it": roster identity uses
  `listable_as_supervisee_by?`; the nested first 10 and `/supervisees` must apply the same per-child check; board ids
  derived from an unfiltered list leaked once. Any new source for sync's list must keep that filter.
- Same file, "supervisor caseload session prefetch": supervisee summaries may hold only ids and user names.
- `learnings-archive/2026-12.md`, F9 entry: a save puts the list back to the server's 10; a reload keeps it.

## Known before starting (from F9, 2026-12-18)

- CONFIRMED: `lib/json_api/user.rb:270` sends `supervisees[0, 10]`, sorted by user name (`supervising.rb:104`).
- CONFIRMED: `sync_supervisees` (`services/persistence.js:2589`) iterates `user.get('supervisees')`, without waiting
  for the refetch (`models/user.js:849-853`).
- OBSERVED: 10 of 12 synced on a fresh device; 12 of 12 after a cold start on a synced one.

## Server side (2026-12-19; slice by an Explore agent, key lines checked by me)

- CONFIRMED (checked): the nested list is filtered per child with `listable_as_supervisee_by?` ('model' or self,
  `app/models/concerns/supervising.rb:197-201`) before the cut to 10 (`lib/json_api/user.rb:251-256`, `:270`).
- CONFIRMED (checked): `GET /users/:id/supervisees` (`app/controllers/api/users_controller.rb:635-663`) applies the
  same per-child predicate (`supervisee_listable?`, `application_controller.rb:433-436`), gated on 'supervise' over
  the list owner (stricter than the nested list's 'model'); paginated (default 25, max 50, `lib/json_api/json.rb`),
  same user-name order. Rows carry `id` and `user_name` but no `permissions`.
- CONFIRMED (checked): `ws_settings` sends the filtered list only below 20 (`users_controller.rb:140-146`).
- CONFIRMED (agent): no endpoint returns every supervisee id for sync; supervisee 11 and up pass every per-child
  server check a sync makes (`GET /users/:id` and `board_revisions` 'model', `users_controller.rb:786`), so the
  client's capped list is the only thing that stops their sync. The cap dates from the first public commit (2016,
  869c59c2f); no reason recorded. No spec covers the cap or more than 10 supervisees.
- So a client-side fix can take its list from `/supervisees` (all pages) without weakening who may see whom, and must
  keep the per-child reload and `permissions.supervise` check in `sync_supervisees` (`persistence.js:2594-2622`).

## Who reads the list (2026-12-19; Explore agent, key lines checked by me)

- CONFIRMED (checked): `known_supervisees` reads `all_supervisees || supervisees` (`models/user.js:871-872`);
  `all_supervisees` is not an attr and is set only by the refetch (`:853`), so caseload and dashboard pickers that use
  it see the full list online. Raw `supervisees` readers (sync, the dashboard count, the "Need Attention" card,
  `supervisee_names`, and others) see whatever the attr holds.
- CONFIRMED: sync step 4 (`persistence.js:2292-2298`, `:2594`) walks raw `supervisees`; a supervisee not in it gets no
  user record, boards or pictures, and nothing is logged or counted (`utils/sync_summary.js:78-80` reports failures
  only): Sync Details reads "without errors".
- CONFIRMED (checked): `importantIds` is rewritten from this sync's ids (`persistence.js:2348`); boards of a
  supervisee synced earlier but skipped now drop out and are flagged outdated after 7 days (`:418-430`). Not deleted.
- CONFIRMED (checked), privacy: revocation never sees a removal at 10 or more. `supervisees_complete` is
  `length < 10` (`utils/board_revocation.js:163`); `removed_owners` returns only earlier removals when this list is
  incomplete and ignores an incomplete previous list (`:478-492`). So a child removed from a caseload of 10 or more
  (or going from 10 to 9) is never treated as removed, and their boards stay openable offline on the supervisor's
  device. No false revocation the other way: "removed" needs two complete lists.
- PLAUSIBLE (agent): offline after a cold start every reader sees the stored copy, usually the server's 10, so
  supervisees 11 and up are missing from the offline caseload and speak-as fails for them.
- No device-data deletion driven by the list was found (searched, not exhaustive).

## Who writes the list, and when a sync reads 10 (2026-12-19; Explore agent, then an adversarial review; corrected)

- CONFIRMED: the session user exists as two records, `'self'` and the real id (the serializer pins the id to `'self'`
  and keeps the real one in `_actual_id`, `serializers/application.js:46-59`; startup loads `'self'` then the real-id
  record, `services/app-state.js:466-501`). Automatic syncs call `sync('self')` and read `'self'`
  (`services/persistence.js:2104-2108`).
- Corrected after review: `'self'` does get the refetch at a cold start with a stored token. Setting `sessionUser`
  (`app-state.js:476`) runs `set_current_user`, which sets `load_all_connections` on it (`:2803-2805`), which fires
  the refetch (`models/user.js:807`; the server maps `self`, `application_controller.rb:268`). PLAUSIBLE that this is
  synchronous (`config/optional-features.json` does not turn on async observers; not checked in ember-source). This
  is why F9 saw 12 of 12 after a cold start. The two-record split only decides which saves reach the record sync
  reads: after a normal start, UI saves go to currentUser, the real-id record (e.g. `app-state.js:1727`), not `'self'`.
- CONFIRMED: `supervisees` is set by the client only in the refetch (`models/user.js:852-853`), otherwise by server
  payloads. A save that commits after the refetch puts it back to 10; a list set while a save is in flight survives
  that save's commit; a reload keeps it (ember-data `patchLocalAttributes`). The observer re-fires only on
  `load_all_connections` (set once) or a `sync_stamp` change (`:807`).
- So a sync reads 10 when (corrected list):
  1. the refetch failed (an offline cold start): the error path never retries (`user.js:856-861`) until `sync_stamp`
     changes, so every sync after reconnecting reads 10 (CONFIRMED; missed before the review);
  2. the device's first sync saves `ever_synced` on the record sync reads (`persistence.js:3477-3481`,
     `root_user` is that record, `:2196-2198`) after the refetch landed (CONFIRMED mechanism; timing PLAUSIBLE);
  3. a sync starts before the refetch finishes (`sync_supervisees` does not wait, `persistence.js:2516`);
  4. `'self'` is currentUser (after an SPA sign-in or `refresh_session_user`) and a UI save on it commits after the
     refetch.
  Withdrawn: "an installed app's first launch" (`app_added` is saved before the refetch starts,
  `app-state.js:2760-2763` then `:2804`) and "after any save in the session" (UI saves usually reach the other record).
- Also stale the other way (PLAUSIBLE, review): a reload keeps the client's list, so a child removed from the caseload
  stays in the sync's list until a refetch or save; walking them fails (`persistence.js:2622`): "Couldn't sync" and
  no revocation decision that sync.
- Online, fetches and saves store the server's copy (10) on the device (`persistence.js:4534`, `:4677`).

## Conclusion (2026-12-19, corrected after the adversarial review)

Root cause: sync, and the revocation check that rides on it, read `user.supervisees`, which holds the server's first
10 after any server write that lands after the refetch, or the full list after a refetch that succeeded and was not
overwritten. Sync never asks for the full list and cannot tell which it has.

What it breaks, for a supervisor with more than 10 communicators (last by user name):
1. Offline (CONFIRMED in code, OBSERVED on the emulator): communicators 11 and up are not synced: no user record,
   boards kept current or pictures; only what the supervisor happened to open online is stored, outside
   `importantIds`. Sync Details says "Finished syncing ... without errors" (`persistence.js:2411`). Earlier-synced
   ones age out of `importantIds` and are flagged outdated after 7 days.
2. Privacy (CONFIRMED, checked by the review): at 10 or more, a child removed from the caseload is never treated as
   removed. Nothing else blocks them: the root's `revoked_ids` covers only the root's own trees
   (`users_controller.rb:788-794`) and a board route blocks only a board carrying the mark (`routes/board.js:221-227`),
   so the child's boards stay openable offline from Boards on This Device and recent boards.
3. Online UI (CONFIRMED): raw `supervisees` readers show 10; `known_supervisees` pickers show all.
4. Existing defect, any caseload size (CONFIRMED, review): revocation snapshots the list when step 3 starts
   (`board_revocation.js:161-167`) and step 4 reads it again later; if they differ, `settled_decision` returns null
   (`:250-256`) and nothing is settled that sync, the root's own boards included.

Reach: no real users yet; reached by the first real caseload over 10. Severity at the current stage: Medium
follow-ups (`AGENTS.md` Code Review Rules); 1 and 2 become fix-before-launch for real caseloads.

## Fix options (not decided; A updated after the review)

- A (recommended): at the start of a root sync for a user who can supervise, read the full list from
  `GET /users/:id/supervisees` (every page; same per-child filter; passes for a billing-lapsed supporter's own
  caseload, since 'supervise' over oneself is granted, `app/models/user.rb:56-57`), and take ONE snapshot of it for
  both the revocation decision and the step 4 walk. Conditions from the review: (a) if any page fails
  (`Utils.all_pages` rejects, `utils/misc.js:96-120`), fall back to the record's list and treat it as incomplete;
  never fail the root sync for it; (b) one snapshot for both (fixes item 4 too); (c) do not write it into the
  record's `supervisees`, or it inherits the reset-on-save; (d) more expected users make one failure more likely to
  void the revocation decision; accept or narrow; (e) offset pages over a name-sorted list can skip a child if the
  caseload changes between pages, which would read as removed (needs more than 25 and a change mid-read; Low; clears
  next settled sync). Concurrency: board lookups already share a cap (`persistence.js:3398-3400`) and
  `find_supervisee` is queued (1 on mobile, 4 on desktop, `:2816`); the per-supervisee reload, `board_revisions`
  request and local reads are not limited, so add a limit there.
- B: drop the cap on the server. Grows every user payload; does nothing for old installed builds.
- C: make sync wait for the refetch. Fragile: a failed refetch never retries, and a later save still resets it.

Scope for A: sync and offline, another user's data and revocation: `/fix-proposal` with the adversarial proposal
review, red tests first (12 supervisees all synced; a child removed from a caseload of 12 is marked; a `/supervisees`
page failure falls back without marking anyone; one snapshot for both), dual review at PR time.

## Fix: fact sheet (2026-12-19, Traci chose to build fix A; issue #1606)

- (a) Where the list is READ. CONFIRMED: twice per root sync, from the user record, at different moments.
  1. Revocation: `board_revocation.js:157-168` `fetch_revisions`, for the root user only (`progress.root_user ==
     user_id && !state.root`), when the root's step 3 `sync_boards` asks for revisions: `supervisees_complete =
     length < SUPERVISEE_CAP` (`:163`), `supervisees` (`:164-166`), `expected` (`:167`).
  2. Step 4: `services/persistence.js:2292-2298` checks `user.get('supervisees') && !ignore_supervisees`, then after
     the `spread_out` delay (1.5 s a step, `:2234`; 0 under `sync_testing`) `sync_supervisees` iterates
     `user.get('supervisees')` (`:2594`) and resolves with it (`:2638`; only used to settle the step,
     `:2295`).
  Both are on the service; `utils/persistence.js:2321` has a copy, not on the sync path (the app syncs through
  `window.persistence`, the service, `services/persistence.js:124`).
- (b) Shapes of the record's `supervisees`. CONFIRMED: `null`/absent (not a supervisor), `[]`, the server's filtered
  first 10 (any server write: load, reload of a record with no local value, save commit), or the client's full list
  (the refetch, `models/user.js:852-853`), which a reload keeps and a later save replaces. Rows: `{id, user_name, ...}`
  (`lib/json_api/user.rb:270`, `limited_identity`); `known_supervisees` reads `all_supervisees` first
  (`user.js:871`). The full list from `GET /users/:id/supervisees` (`users_controller.rb:635-663`): same per-child
  filter, `user_name` order, pages of 25 (max 50), rows with `id` and `user_name`; `Utils.all_pages`
  (`utils/misc.js:96-120`) follows `meta.next_url` and rejects if any page fails.
- (c) Cross-file claims. CONFIRMED: the nested list is cut only at 10 (`json_api/user.rb:270`), so a list under 10 is
  the server's whole filtered list. CONFIRMED: `queue_sync_action` runs `find_supervisee` 1 at a time on mobile and
  4 on desktop (`persistence.js:2816`); the nested `sync(...)` per supervisee is not queued. CONFIRMED: `spread_out`
  pushes its promise into `sync_promises` (`:2250`), so the sync waits for step 4. CONFIRMED: `settled_decision`
  returns null when any expected user has no entry (`board_revocation.js:250-256`), and a supervisee whose sync fails
  calls `note_failure` (`persistence.js:2631`), which also voids the decision.

## Fix: proposal

Diagnosis: sync and revocation read the record's `supervisees` (above), which holds 10 or the full list depending on
writes the sync cannot see, and read it twice at different moments.

- A1 (chosen): a new `utils/supervisee_snapshot.js` `load_supervisee_snapshot(user, fetch_all)`: a record list under
  10 is the whole list (`complete: true`, no request); 10 or more reads `GET /users/:id/supervisees` through
  `Utils.all_pages` (`complete: true`); if that rejects, the record's list with `complete: false` (today's
  behaviour). The root sync (`root_user == user_id`, `!ignore_supervisees`, the record has a list) starts it once,
  keeps the result in `sync_progress.supervisee_snapshot`, and both readers use it: `fetch_revisions` takes `list`
  and `complete` from it when present (falling back to the record as now), and step 4 waits for it and walks its
  list. The root's step 3 waits for the snapshot before asking for revisions, so revocation and step 4 see the same
  list. Nothing is written to the record. `sync_supervisees` starts at most 2 supervisee syncs at a time on mobile, 4
  on desktop, and starts no more once the sync is canceled or replaced.
- A2 (rejected): fetch the list inside `sync_supervisees` only. Leaves revocation on the record's list: removals at
  10 or more stay undetected, and the two lists still differ.
- B (rejected): drop the server cap. Every user payload grows; old installed builds unchanged.
- C, simplest (rejected): wait for the model's refetch. It never retries after a failure and a save still resets it.

Risks: one request more at the start of a root sync, only for supervisors whose record holds 10 or more; the root's
board sync waits for it (one page per 25 supervisees). More expected users make one failed supervisee likelier to
void the revocation decision (as today for 10). A caseload change between pages can skip a child, who would read as
removed and get marked (more than 25 supervisees and a change mid-read; the next settled sync clears it only if the
child is back; Low). With the concurrency limit, a large caseload syncs more slowly in total than all at once.
Unresolved: the limit values (2 mobile, 4 desktop) are a judgement, not measured.

Tests (red first): unit tests of `load_supervisee_snapshot` (under 10, no request, complete; 10 or more, all pages,
complete; a failed page, record list, incomplete); `fetch_revisions` with a snapshot of 12 sets `supervisees_complete`
true and 13 expected users; with no snapshot, as today. A whole sync of a supervisor whose record holds 10 and whose
`/supervisees` answers 12: 12 supervisee syncs, at most the limit at once, and the revocation `expected` holds 13.
Mutations: snapshot ignored in step 4 (10 syncs); snapshot ignored in `fetch_revisions` (`expected` 11); failure
branch returns `complete: true`; no concurrency limit (max in flight 12).

## Fix: proposal review (2026-12-19, `adversary` agent at 3026122a4) and revised proposal

Verdict: proceed with changes. Account isolation holds (both lists filter each child the same way; every child is
still reloaded and needs `permissions.supervise` before its `sync()`, `persistence.js:2598-2626`). Findings, each
checked by me:

1. CONFIRMED: a 200 answer with an HTML or empty body becomes `{text}` or `{}` (`utils/extras.js:294`, `:335`);
   `Utils.all_pages` then concatenates `undefined` and stops (no `next_url`), so a cut-short list could read as
   complete and mark every later child as removed. Change: validate every page (`Array.isArray(page.user)`, every row
   has an id); otherwise the record's list, incomplete.
2. CONFIRMED: only `settled_decision` (`board_revocation.js:250-268`) reads `expected`, `supervisees` and
   `supervisees_complete`, and `finish_sync` runs after step 4. Change: step 3 does not wait; `settled_decision`
   takes the list, completeness and expected users from the snapshot when present. The snapshot is written onto the
   progress object captured at its start, so a late answer cannot land in a later sync.
3. CONFIRMED: `spread_out` runs a step when progress is null (`persistence.js:2238`), and a child `sync()` started
   with null progress makes itself the root (`:2047-2049`). Change: pass the root's sync id; before each child's
   `sync()` require progress, the same sync id, and not canceled; a child not started resolves quietly (no warning,
   no failure). Not built on `queue_sync_action` (the nested `find_board` uses the same one-at-a-time mobile queue).
4. Accepted: a limit of 2/4 would slow every supervisor (ten children start within 1.25 s today, F9). Change: limit
   10, today's real ceiling; caseloads of 10 or fewer behave as now. Lower only after measuring.
5. Accepted: added tests (a) malformed or failed page after a complete 12: no marks; (b) progress null mid-way: no
   more child syncs, no warnings, step resolves; (c) a child without `supervise`: no `sync()`; (d) the list arriving
   after the root's `fetch_revisions`: expected still 13; (e) at most the limit at once, all 12 start.
6. CONFIRMED: a third reader, the skin and symbol-set pick (`persistence.js:3172-3178`). Change: leave it on the
   record (it only adds picture variants; not worth making step 2 wait). Noted as not covered.
7. Accepted: request `per_page=50`, drop duplicate ids.
8. CONFIRMED (`utils/sync_counters.js:17`, kind `supervisee`): when the record holds 10 or more and the full list
   cannot be read, count a `supervisee` failure, so Sync Details does not say "without errors".

Revised A1: `utils/supervisee_snapshot.js` `load_supervisee_snapshot(user, ajax)`: rows with an id, duplicates
dropped; under 10, the record's list, complete, no request; 10 or more, `GET /users/:id/supervisees?per_page=50`
following `meta.next_url` (at most 100 pages), every page validated: complete; any failure or invalid page: the
record's list, incomplete. The root sync (after the progress reset, `!ignore_supervisees`, the record has a list)
starts it, writes the result onto that sync's progress object, counts a `supervisee` failure on the fallback for 10 or
more, and step 4 waits for it and walks its list with at most 10 children syncing at once, each start guarded.
`settled_decision` uses the snapshot when present. Mutations: step 4 ignores the snapshot (10 synced);
`settled_decision` ignores it (no mark after a complete 12 to 11); page validation removed (false mark); no limit
(12 at once); start guard removed (child syncs after progress is null).

## Fix: implementation (2026-12-19, 52aa5aedf)

- `app/frontend/app/utils/supervisee_snapshot.js`: `load_supervisee_snapshot` (as proposed: record under 10,
  complete; otherwise every page at 50, each validated, at most 100 pages; any failure or invalid page, the record's
  list, incomplete), `snapshot_for_sync` (writes the result onto the progress object of the sync that asked; calls
  back when incomplete), `start_limited` (at most `limit` jobs at once, in order), `SUPERVISEE_CAP` (moved here from
  `board_revocation.js`, which now imports it) and `SUPERVISEE_SYNC_LIMIT` (10).
- `utils/board_revocation.js`: `settled_decision` takes its supervisees, completeness and expected users from
  `progress.supervisee_snapshot` when present (`decision_caseload`), otherwise as before.
- `services/persistence.js`, line-neutral (its `.eslint-todo` rows run through the sync code; the import is the last
  line): the root sync starts the snapshot next to `var sync_promises` and counts a `supervisee` failure when it is
  incomplete; step 4 waits for it and passes its list and the sync's id; `sync_supervisees(user, force, list,
  root_sync_id)` walks `list` (else the record's) through `start_limited`, and starts a child, and calls its
  `sync()`, only while progress exists with that sync id. The lint findings in the five changed files are the
  baselined ones, on the same lines.
- Departure from review finding 3, after a test: the review asked to skip a child quietly when the sync is canceled
  too. `tests/unit/utils/persistence-revoked-lists-test.js:109-125` ("a failed supervisee sync is recorded") runs
  `sync_supervisees` with `canceled: true` and expects the failed child to void revocation; the canceled check made
  it skip quietly and the test failed. The test was not changed (Rule 0.14). The guard now checks only that progress
  exists with the same sync id, which is what stops a child making itself the root; a canceled sync behaves as before
  (its queued lookups resolve empty, `queue_sync_action`, so no child reaches `sync()`).
- Red run before the fix: 7 failures for the right reasons (decision 10 not 12; 10 walked not 12; 10 started not 12;
  three warnings after the sync ended; 10 not 11 with one child lacking `supervise`; step 4 given the record's list;
  no failure counted), and the helper's tests could not load. After: 169 of 169 in the supervisee, revocation and
  caseload modules.

## Fix: verification (2026-12-19)

- Wider run: every persistence, sync, revocation and supervisee module (`--filter
  "/persistence|sync|board_revocation|supervisee/"`): 846 tests, 837 pass, 0 fail, 9 skipped (all existing: filesystem
  setup, an `xit` at `tests/utils/persistence-sync-test.js:2983`; the diff adds none).
- Falsified, six mutants in one build, each caught by its own test and nothing else: step 4 ignores the snapshot
  (the wiring test: the record's 10); `decision_caseload` ignores the snapshot (the decision lists 10, not 12); page
  validation removed (the HTML, empty and id-less page tests); no concurrency limit (12 at once, not 10); start
  guard removed (a child starts after the sync ended); fallback not counted (0 supervisee failures, not 1). Files
  restored from copies, byte for byte.
- Guards, traced to the read: `still_running` is read at the start of each child's job and again just before its
  `sync()` call, the only two places a child's work begins; the page check runs before rows are kept and before
  `complete: true` is returned; `decision_caseload` is read before `settled_decision` builds its entries.
- Browser, real sync (Playwright `measure-android-chrome`, `E2E_MEASURE_READS=1 E2E_MEASURE_SHAPES=caseload`, full link
  speed), the `sync_m_caseload` supervisor of 12, database `lingolinq-e2e-1606` (a migrated copy of the seeded
  e2e database), the same database for both builds; the builds differ in `app/` and `lib/` only by an e2e spec:

  | Build | `sync_boards` calls | Boards on device | Warnings | Supervisee failures | First / repeat sync |
  |---|---|---|---|---|---|
  | develop 3417d79c4 | 11 (root + 10) | 44 | none | 0 | 50.7 s / 11.0 s |
  | fix 52aa5aedf | 13 (root + 12) | 52 | none | 0 | 58.4 s / 14.5 s |

  Both first syncs count 18 `refused` requests (the e2e picture host), so that is not the fix. Not checked live: the
  installed app, a removal from a caseload of 12 (unit-tested), a failed `/supervisees` (unit-tested).

## Fix: dual review (2026-12-21) and what changed

Both at 47ba8bf4b. Senior-dev pass (`/review-pr`, PII preflight passed, diff file only): approve; no Critical or High.
Adversarial pass (`adversary`, code as written): ship with fixes; one High. Each finding checked by me.

- High (adversary), CONFIRMED: a child `sync()` started on canceled progress never settles: `check_first`
  (`services/persistence.js:2062-2070`) makes every step a no-op, and the callbacks that settle the sync are inside
  them. `queue_sync_action` checks the cancel only when a lookup is queued (`:2804`); a queued lookup still runs
  after it (`next_sync_action`, `:2836-2842`), so a child could reach `sync()` after Cancel and step 4, then the root
  sync, would hang (`running_root_sync` would then swallow later syncs). The window existed before for the first
  few seconds of step 4; the limit widened it for children 11 and up. Fixed: a canceled sync records
  `note_failure` (it settles nothing anyway) and starts no child, checked at the job's start and again just before
  its `sync()`. `tests/unit/utils/persistence-revoked-lists-test.js:109-125` still passes unchanged (it expects that
  failure record). This replaces the earlier departure: canceled syncs now skip quietly, as review finding 3 asked,
  without breaking that test.
- Medium (senior) and Low (adversary), CONFIRMED (`utils/sync_counters.js:49-53`: `token()` answers for whichever
  sync is current): the fallback's failure was counted with a token read when the answer arrived, so it could land
  in a later sync. Fixed: the token is read when the read starts. Not pinned by a test (a timing race).
- Medium (adversary): nothing tested that the snapshot reaches the revocation decision through the real path. Added:
  the root-sync test spies on `boardRevocation.finish_sync` and checks that its progress holds the complete list of
  12; a unit test checks that `snapshot_for_sync` writes onto the object it was given.
- Low (adversary): the check just before `sync()` was not pinned. Added: a lookup that ends the sync (cleared
  progress) or cancels it before the child's `sync()`; no child `sync()`, step 4 settles, no warnings.
- Low (senior): a synchronous throw from the first page's request escaped the fallback. Fixed (the first read runs
  inside a promise); tested.
- Low (senior): the test's `setInterval` cleared only on success. Replaced by a release on each `waitsFor` poll.
- Not changed, follow-ups: the long single lines in `persistence.js` (kept line-neutral for the lint baseline; split
  them when the baseline is regenerated with approval); no test drives a removal end to end through a real sync (the
  unit tests and the finish_sync spy cover the two halves).

Red before these fixes: the cancel test (all three children reached `sync()`) and the throw test failed; the others
pinned existing behaviour. After: 174 of 174 in the supervisee, revocation and caseload modules. Mutants, each caught
by its own test: no cancel check before `sync()`; no "still running" check before `sync()` (separate build: same
line); no snapshot write; no first-read wrap.

## Log

- 2026-12-19: worktree and log created.
- 2026-12-19: three Explore slices (writers and timing, readers, server); key lines checked; conclusion and options written; waiting on Traci.
- 2026-12-19: adversarial review of the findings: impact findings held; root cause and the when-10 list corrected (cold-start refetch reaches 'self'; app_added and any-save withdrawn; failed refetch never retries added); revocation snapshot defect and fix A conditions added.
- 2026-12-19: Traci chose to build fix A (#1606). Fact sheet and proposal written; adversarial proposal review next (another user's data, revocation).
- 2026-12-19: proposal review: proceed with changes; 8 findings checked, revised proposal written.
- 2026-12-19: fix built (52aa5aedf), red then green, wide run clean, six mutants caught, browser check 11 -> 13 supervisee syncs.
- 2026-12-21: dual review (approve; ship with fixes, one High); all findings checked and fixed in d296d5a57; mutants caught.
- 2026-12-21: final checks on d296d5a57: wide run 851 tests, 0 fail (9 existing skips); browser caseload sync again 13 `sync_boards` calls, 52 boards, no warnings, 0 supervisee failures (first 53.6 s, repeat 14.6 s).
