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

## Who writes the list, and when a sync reads 10 (2026-12-19; Explore agent, key lines checked by me)

- CONFIRMED (checked): the session user exists as two records. Startup loads `'self'`, sees that
  `session.user_id` differs from `'self'` and loads the real-id record, which becomes currentUser
  (`services/app-state.js:466-477`, `:498-501`). Automatic syncs call `sync('self')`, so `sync_supervisees` reads the
  `'self'` record (`services/persistence.js:2104`, `:2108`). The UI's refetch normally runs on the real-id record
  (`load_all_connections` is set on whatever is currentUser, `app-state.js:2803-2805`). Whether `'self'` ever got a
  full list depends on it having been currentUser briefly: PLAUSIBLE, not traced. A sync from the person's own page
  (`controllers/user/index.js:1454`) uses the real-id record.
- CONFIRMED: `supervisees` is set by the client only in the refetch (`models/user.js:852-853`); otherwise it comes
  from server payloads. The observer runs only when `load_all_connections` (only ever set to true) or `sync_stamp`
  changes (`:807`). Its guard compares `all_connections.stamp`, never set (`:821-822`; `.loaded` is set at `:889`),
  so each firing refetches: no effect on when it fires.
- CONFIRMED (F9): a save puts the list back to the server's 10, a reload keeps it. Saves that happen without the
  person doing anything: `ever_synced` on a device's first sync (`persistence.js:3478-3481`, about 3 s into the sync,
  before step 4 at about 4.5 s: PLAUSIBLE timing), `app_added` on an installed app's first launch
  (`app-state.js:550`, `:2762`), a board level change on board load (`:1727`), phrase and offline-action saves.
  After a save the list stays at 10 until `sync_stamp` changes (only `save_with_sync`, `app/models/user.rb:2435`).
- CONFIRMED: `sync_supervisees` does not wait for the refetch (`all_connections_promise`; only `sync_contacts` waits,
  `persistence.js:2516`).
- Online, every fetch, reload and save stores the server's copy (10) on the device (`persistence.js:4534`, `:4677`),
  so after an offline restart the list is normally 10 (agent, PLAUSIBLE for edge cases).

So a sync reads 10 on a device's first sync, on an installed app's first launch, after any save in the session with
no `sync_stamp` change since, when it starts before the refetch finishes, and whenever the `'self'` record never got a
refetch. It reads the full list only when a refetch landed on the record it reads and no save came after. Observed
both ways in F9 (10 of 12 on a fresh device; 12 of 12 after a cold start on a synced one).

## Conclusion (2026-12-19)

Root cause: sync, and the revocation check that rides on it, take the supervisee list from a user record whose
`supervisees` holds either the server's first 10 or the full list, depending on which record the sync reads, whether
a refetch landed on it, and whether anything saved it since. Nothing in sync knows which, and nothing asks for the
full list.

What it breaks, for a supervisor with more than 10 communicators (last by user name):
1. Offline (CONFIRMED in code, OBSERVED on the emulator): communicators 11 and up get no user record, boards or
   pictures on the device, and Sync Details says the sync finished without errors. A child on a shared device would
   have no boards offline. Earlier-synced ones age out of `importantIds` and are flagged outdated after 7 days.
2. Privacy (CONFIRMED in code): at 10 or more, a child removed from the caseload is never treated as removed, so their
   boards stay openable offline on the supervisor's device.
3. Online UI (CONFIRMED): readers of raw `supervisees` (dashboard count, "Need Attention" card, names) show 10;
   pickers on `known_supervisees` show all.

Reach: no real users yet (prod has none; beta testers have few, fake communicators). School SLP caseloads routinely
exceed 10, so it is reached as soon as one real caseload of 11 or more signs in. Inherited from upstream (2016).

## Fix options (not decided)

- A (recommended): at the start of a root sync, when the user can supervise and the record's list has 10 or more,
  read the full list from `GET /users/:id/supervisees` (every page; same per-child filter as the nested list) and use
  it for step 4 and for the revocation decision, with "complete" meaning every page was read rather than
  `length < 10`. Keep the per-child reload and `permissions.supervise` check. Run supervisee syncs a few at a time
  (today the cap is the only limit; F9 measured ten at once queueing 3 to 4 s per read on the bridge).
- B: drop the cap on the server (send the whole filtered list on every user fetch). Simpler for sync, but grows every
  user payload, changes what the dashboard serializer sends, and does nothing for an installed app on an old build.
- C: make `sync_supervisees` wait for the refetch. Fragile: the sync reads `'self'`, which may never have started
  one, and a later save still resets the list.

Scope for A: sync and offline plus another user's data (supervisees) and revocation, so `/fix-proposal` with the
adversarial proposal review, red tests first (a 12-supervisee sync syncs all 12; revocation marks a child removed from
a caseload of 12), and the dual review at PR time. Not covered by A: the online UI readers of raw `supervisees` (3.),
and the two-record split itself.

## Log

- 2026-12-19: worktree and log created.
- 2026-12-19: three Explore slices (writers and timing, readers, server); key lines checked; conclusion and options written; waiting on Traci.
