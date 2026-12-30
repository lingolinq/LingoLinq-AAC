# #1641: a new account's sidebar boards have no button set

Branch `traci/fix/sidebar-sets-by-key` from `develop` `7d8e6ca0d`. Issue: #1641.

## Learnings read first

- `learnings-archive/2026-12.md` 2026-12-16 "P8, the starter copy": a copy's set is built on `:slow` or on first request;
  data that may never be read is built on first request.
- `learnings-archive/2026-12.md` 2026-12-12: heavy set builds must not run inside a save.

## Cause (two halves, both confirmed)

1. **The set does not exist yet.** Sign-up copies the boards and queues each set's build on `:slow`
   (`Board#post_process`, `app/models/board.rb`). There is one worker, and it takes `priority`, `default`, then `slow`.
   Staging, 2026-12-22: after a lone sign-up at 17:33:24 the first set build ran at 17:39 and builds were still running
   at 17:46. After 13 sign-ups in a row (17:51 to 17:54) no set build ran between 17:47 and 19:18.
2. **The app does not ask for the build.** `Buttonset.load_button_set` (`app/frontend/app/models/buttonset.js`) asks the
   server to build a missing set only when the 404 is for an id starting with a digit. Sidebar boards are loaded by key
   (`utils/offline_sync_seeds.js`, `User#load_button_sets`), so their 404 was final.
   Staging, 2026-12-22: `GET buttonsets/1_28289` answered 404 at 18:07:39.860 and `POST .../generate` followed at
   18:07:39.987, then 200. None of the key-shaped 404s that day was followed by a `generate`.

**Same defect, second place.** `load_button_set` refuses every id starting with `b` or `i`, meant for boards that exist only
in the browser (`i123` for an integration, `routes/board.js`; `...b<time>x<n>` for an imported file, `utils/obf.js`). A key
starts with a user name, so `bella/yesno` and `isaac/yesno` were refused before any request, permanently. The server's
`button_sets#show` had the same `/^i/` check. Found by reading; no such account appears in the December logs.

## What the person loses

- Predicted words and their symbols do not use the sidebar boards (`utils/word_suggestions.js`, `User#load_button_sets`).
- The sidebar sets are missing from the device after its first sync. Sync does not count this as a failure: the set load is
  not one of the promises it waits for (`services/persistence.js`).
- Offline after a reload, a sidebar set is not found even when an earlier sync stored it. Older gap, **not fixed here** (see
  "Tried and taken out").
- Find a Button is not affected: it builds its own list from the boards (`components/find-button.js`).

Production: no key-shaped 404 in the 21 days to 2026-12-29. Production has few sign-ups, so this is weak evidence.

## Every shape the id can hold

| Shape | From | Before | After |
|---|---|---|---|
| `1_23` (also `1_23-1_4`) | home board, liked boards | asks for the build | same |
| `sam/yesno` | sidebar, boards opened by address | 404 is final | asks for the build, answers the caller at once |
| `bella/yesno`, `isaac/yesno` | same | refused, no request | same as any key |
| `i123`, `b...` | integration, imported file | refused | same |
| `integrations/x` | integration address | refused | same |
| `obf/x` | virtual board address | 404 is final | same |

## Candidates

- **A (chosen): treat a board key as a board.** Uses the server's existing `generate`, which accepts keys, checks view
  permission first and reuses a pending job for the same person and board (`Progress.schedule`). Covers every board loaded
  by key, not only the four in the issue.
- **B: build the sidebar sets inside the sign-up job.** Leaves every other board loaded by key broken, and adds work to the
  sign-up job that #1573 shortened. Rejected.
- **C: put these builds on a faster queue.** Shortens the wait but does not remove it. Rejected.

Cost of A: up to four more `:priority` jobs on a new account's first sync. The sets are small (staging `downstream_boards`:
0, 0, 0 and 41). The work is moved earlier rather than added: the later `:slow` job skips a set already built.

## The first version of A was wrong

It returned the build's promise, as the id path does. Modern word prediction runs its lookup only after every sidebar set
has loaded or failed (`controllers/user/board-detail.js` -> `load_vocabulary_button_sets`), so a new account's suggestions
would have waited for the server's queue. The final version asks for the build in the background and answers the caller at
once, as before. The next load gets the set. A set still missing is not asked for on every lookup, because prediction
repeats the lookup as the person types.

## Adversarial reviews (2026-12-29): three rounds, the third at the developer's request. No Critical or High in any

1. On bb336a593. Medium, fixed: asking again every minute added a poller each time while the job was still queued (each polls
   every 2.5 s until the job ends). A board is now asked for once while its build is running, and again only a minute after a
   failure. Medium, on `develop` already: a set cannot be found offline by key. Tried, then taken out (next section).
2. On 94a79846e. Medium: the offline change made sync skip its refresh of sidebar sets.
3. On 5471f692c. Medium: the offline change also stopped most refreshes when several sets load at once.

## Tried and taken out: finding a stored set by key

The device stores a set under its board's id, and `utils/dbman.js` `find` looks a key up by key only for boards. Asked for
`sam/yesno`, it misses the stored `1_23`. Letting it find the set by key broke refreshing in two ways, because the online
path relies on that miss:
- Sync compared the old set with its old copy of the board, found them equal and skipped the refresh.
- `reload()` marks "go to the server" in one shared slot, `persistence.force_reload` (`models/base.js`), which the adapter
  reads later. When several sets reload together the last one overwrites the slot, and the others are answered from the
  device. A Node probe of the real adapter code with a stubbed store, home set plus four sidebar sets, 40 runs: `develop`
  refreshed all five every time; with the change, one of the five.

The offline fix needs its own PR, starting with the shared slot: use a stored set found by key only when offline or as the
fallback, and test several loads together through the real adapter.

## Tests

- `tests/unit/models/buttonset-by-key-test.js` (16 now): of the first 15, 7 red before the fix, all green after. Returning the build's promise
  instead turns 5 red, "a load by key does not wait for the build" among them.
- `button_sets_controller_spec.rb`: a set for a user name starting with `i` (red before), and a new copy's missing set built
  when asked by key (green before too: it pins the server behaviour the app now relies on).
- Related runs on the final code, after merging `develop`: buttonset 59 (4 skipped), prediction 129 (4 existing todo),
  suggestion 49, persistence 452 (9 skipped), no failures.
  RSpec, button set, starter board and controller files: 131 examples, 0 failures.
- Not run: the full Ember suite (CI does), and a real browser sync on a new account (the dev check below).

## Dev check after merge

New account, fresh browser, Sync Now at once. For each of `yesno`, `inflections`, `crisis-vocabulary`, `senner-baud`: the GET
answers 404, one `POST .../generate` follows, and a later GET answers 200. A word found only on a sidebar board is then
suggested while online. Repeat with a user name starting with `b` or `i`.

## Seen, not changed

- An id-shaped load (the home board) still waits for its build, so prediction can wait on it. So does a load by key when the
  set exists but is out of date (no `root_url`). Existing behaviour.
- Copy, translate and batch recording on a board loaded by key still fail on the first try when the set is missing. A second
  try now works.
