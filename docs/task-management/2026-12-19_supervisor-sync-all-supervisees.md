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

## Log

- 2026-12-19: worktree and log created.
