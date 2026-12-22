# Sign-out stops the running sync; the sync drawer counts the batch download (2026-12-22)

Branch `traci/fix/signout-sync-and-drawer` from develop 0c16ed9b1. One PR for both (Traci, 2026-12-22: "combine
them into one pr, we need to have fewer pr's"). Both came out of PR #1604 (P18 sync batching): the sign-out one was
found while reviewing it (older than #1604), the drawer one by its final adversarial review.

An adversarial review of both findings (2026-12-22, read-only, origin/develop 12c4d4e81) confirmed them. I re-checked
its main claims at the lines below.

## Fix 1: no-reload sign-out leaves the previous person's sync running

### Fact sheet

(a) Where is it read?
- The no-reload sign-out (`auth_spa_transition` on) runs `appState.clear_user_state()`, then `store.unloadAll()`, then
  `persistence.clear_user_state()` (`services/session.js:919-928`). CONFIRMED.
- The persistence SERVICE has no `clear_user_state`; the `typeof` guard skips the call. Only the older utils copy
  defines one (`utils/persistence.js:1971-1978`: sets `canceled`, nulls `sync_progress` and `sync_status`). CONFIRMED
  (grep of `services/persistence.js` finds only a comment at :5093). Same lesson already in
  `learnings-archive/2026-11.md` ("The persistence service has no clear_user_state").
- `appState.clear_user_state` drops queued follow-up syncs, dismisses the drawer, clears `sync_log`, `url_cache`,
  `copy_image_urls`, `board_verdicts` (`services/app-state.js`, the `device_copy_server_silent_at` line). It does not
  touch the running sync. CONFIRMED.

(b) What shapes can the running sync be in at sign-out, and what does each do now?
- Walk running: every step checks `!sync_progress || sync_progress.canceled || sync_id mismatch` and then resolves
  (`check_first` :2063, `queue_sync_action` :2804, `board_lookup` :2733 rejects 'canceled', walk :3050 and
  `nextBoard` :3078, batch `batch_stopped` :2957). With nothing set, it walks on. CONFIRMED.
- Parked board retries wait on a timer unless woken (`wake_parked`, `utils/board_retry.js`); `cancel_sync` at :1990
  wakes them. CONFIRMED.
- Queued picture/sound downloads are dropped when `!sync_progress || sync_progress.canceled`
  (`utils/url_store_queue.js:11`). CONFIRMED.
- The sync's end: both the success branch (:2376) and the failure branch (:2433) write the log, `sync_status`, stamps
  and `last_sync_*` only when `sync_progress.root_user == user_id`. So a sync whose `sync_progress` is null at its end
  writes nothing and settles. CONFIRMED.
- Today, with nothing stopped: the old sync keeps requesting boards (no token, then the next person's token, chosen
  per request), writes them into the open database, and at its end pushes "Finished syncing <previous person>" into
  `sync_log` (:2431), which Sync Details lists without a per-person filter (`components/sync-details.js:210`). Its
  `sync_status` writes are gated on the signed-in person (`sync_status_is_for_signed_in_user`), so once someone else
  signs in `sync_status` stays 'syncing', and automatic syncs refuse to start while it is (`:3961`, `:4053`, `:4842`):
  the next person's device would not auto-sync for the rest of that page session. CONFIRMED (code read; not run).
- Who gets the flag: off in code (`lib/feature_flags.rb`, not in ENABLED); canary users get every available feature
  by default (`lib/system_feature_settings.rb:29`), and the default/beta/org settings can turn it on. CONFIRMED.

(c) Cross-file claims to correct with the fix (each says sign-out already clears `sync_progress`):
`docs/AUTH_SPA_TRANSITION_PLAN.md` R12, `docs/task-management/2026-11-15_persist-sync-log.md:45`, the comment at
`services/persistence.js:5036`. CONFIRMED (read).

### Proposal

- **A (chosen):** a service method `stop_sync_for_sign_out` in the last `persistence.reopen` (after every ESLint
  baseline row), called from `appState.clear_user_state` next to the existing persistence clears, before the drawer is
  dismissed. It sets `sync_progress.canceled`, wakes parked retries (`wake_parked`), then nulls `sync_progress` and
  `sync_status` and clears `follow_up_sync_pending`. It runs before `store.unloadAll()`, so the walk stops before its
  records are unloaded.
- **B (rejected):** define `clear_user_state` on the service so the dead call at `session.js:926` comes alive. It runs
  after `store.unloadAll()` (the walk could touch unloaded records first), and the 2026-11 lesson says per-user
  persistence clears live in app-state, tested through `appState.clear_user_state`.
- **Not the public `cancel_sync`:** it pauses automatic sync (`pause_automatic_sync`, :5139), which the next person
  would inherit, and `end_canceled_sync` (:5113-5129) would push a "Sync canceled" entry with the previous person's
  name into the log.
- **Left out (own cause, recorded as a follow-up in the PR):** the device database is chosen once per page load
  (R11), so after a no-reload sign-in the next person still uses the previous person's database. Bigger change; flag
  off.
- Risks: a step that does not check `sync_progress` before writing (look for one); the eventual-write drain
  (`track_eventual_write`) finishing a write already started (lands in the previous person's own database, which is
  still the open one); a supervisor's supervisee syncs (same `sync_progress`).
- Unresolved: whether anything reads `sync_progress` being null as "start a new sync now" in a way that races the
  next person's sign-in (to check in review).

### Tests (red first)

- Real service, through `appState.clear_user_state` (not stubbed): a running sync held on a request; sign-out
  cleanup; release; the sync promise settles; `sync_log` stays empty, `sync_status` null, automatic sync not paused,
  no further board request. Mutants: the call left out; cancel without nulling `sync_progress`; public `cancel_sync`
  used instead; no `wake_parked` (a parked retry keeps the sync open).

## Fix 2: the drawer says "initializing..." during the batch download

### Fact sheet

- `sync_progress_line` returns "initializing..." while `progress.visited` is not a number
  (`utils/sync_progress.js:12-13`); `visited` is first set when the walk starts (`services/persistence.js:1983`).
  Read by the drawer (`components/sync-progress-drawer.js:68-70`) and Sync Details (`components/sync-details.js:39-41`),
  both computed on `sync_progress.{visited,errored,total}`. CONFIRMED.
- The batch writes `pre_total` and `pre_visited` (:2948-2949, :2966); nothing reads them. `pre_visited` is the count
  of boards ASKED in answered chunks (`need_fresh_ids.length - ids_left.length`), not the count received. CONFIRMED.
- Size of the gap since #1604 (review, from the code): the chunks before the last, about 2.4 s each on dev; up to
  +90 s on a link where every chunk nearly times out. Before #1604 "initializing..." also covered chunk 1.

### Proposal

- When `visited` is not a number and `pre_visited` is, show "Downloading boards: %{n} so far." (one form for 1).
  No total (Traci, 2026-11-16: no percentages; the total also changes). Not "Saved": the batch's saves are not
  awaited.
- Count boards RECEIVED, on the same line of `services/persistence.js` (:2966): add `list.length` instead of the asked
  count, so a short answer does not overcount. `pre_visited` has no other reader.
- Add `pre_visited` to both computeds' keys.
- New i18n keys go to Omer's translation issue (#1525).
- Tests: `{pre_total: 60, pre_visited: 25}` gives the downloading line; `{visited: 3, pre_visited: 25}` gives the saved
  line; `{}` still "initializing...". Mutants: reader keyed on `pre_total`; `pre_visited` winning over `visited`.

## Log

- 2026-12-22: fact sheets and proposal written; proposal review next (Fix 1 touches sessions).
