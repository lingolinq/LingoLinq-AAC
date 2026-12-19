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

## Log

- 2026-12-19: worktree and log created.
- 2026-12-19: three Explore slices (writers and timing, readers, server); key lines checked; conclusion and options written; waiting on Traci.
- 2026-12-19: adversarial review of the findings: impact findings held; root cause and the when-10 list corrected (cold-start refetch reaches 'self'; app_added and any-save withdrawn; failed refetch never retries added); revocation snapshot defect and fix A conditions added.
