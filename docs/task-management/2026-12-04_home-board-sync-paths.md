# 2026-12-04 #1312: two more ways to set a home board start no sync

Why: issue #1312. A new home board is on the device only after a sync saves it. The picker, the Boards page's
set-home mode and Basic's Assign / Change Home Board start that sync when the save resolves (#1034, #1268). Two
paths still don't: the set-as-home dialog opened from a board's page or Board Actions, and the guided tour's "Start
talking now". On those paths the board arrives only with the server's sync stamp, five minutes or more later, so a
device that goes offline in that window has no home board. This is part of the KAN-29 copy work.

Searched first: `LEARNINGS.md` and `learnings-archive/` for "home board" and "sync_after_home_change" (#1268's
section 27 notes, the "dialog skips onDone once closed" lesson).

## Fact sheet (at develop 4e8300d6e)

(a) Where is the sync started, and where is the home board saved?
- CONFIRMED `app/utils/home_board.js:76-82`: `sync_after_home_change(persistence)` returns early unless online, with
  auto sync, and the device database is the signed-in person's. Otherwise it calls
  `persistence.sync('self', null, null, 'home_board_changed')` and always resolves.
- CONFIRMED `app/components/set-as-home.js:201-222`: `set_as_home` saves `preferences.home_board` on the chosen user
  (`currently_selected_id || 'self'`) and calls `done` on success. `copy_as_home` (`:180-195`) copies through
  `editManager.copy_board(board, 'links_copy_as_home', user, ...)` and calls `done` on success. Neither syncs.
- CONFIRMED `app/controllers/user/board-detail.js:8445-8449` and `app/components/board-actions.js:228-232` open
  `set-as-home` and ignore the result.
- CONFIRMED `app/controllers/application.js:1013-1036`: the third opener (`setAsHome`) syncs from `done(true)` when
  the dialog closes with `{updated: true}`. It checks online and auto sync and waits 1000 ms, but doesn't check that
  the database is the signed-in person's, or whose home board was set.
- CONFIRMED `app/utils/tours/start_talking.js:26-58`: `start_talking_now` copies or reuses the starter board as home
  (`copyAsHome`, default `copy_or_reuse_as_home`) only when the user has no home board yet, then opens it. No sync.
  Its only caller is `components/guided-tour.js:1424`, which passes no `user`, so `user` is `appState.currentUser`.

(b) Every shape of "whose home board, and did it save"
- Dialog, `set_as_home`: chosen user is 'self', the session user's own id, or a supervisee's id
  (`set-as-home.js:76-89`). Save resolves or rejects. Or the person closes the dialog before the save resolves, and
  `done` still runs, but the opener's promise has already resolved without `updated`.
- Dialog, `copy_as_home`: the same three users. The copy resolves or rejects. A long copy can outlive the dialog.
- Tour: already has a home board, so no copy happens and the board just opens. Or no home board, and the copy either
  resolves or rejects.
- Device state: offline, auto sync off, or a database belonging to someone else. `sync_after_home_change` already
  covers all three.

(c) Claims about other files
- CONFIRMED: the sibling pattern starts the sync where the save resolves and only for the signed-in person
  (`components/available-boards-section.js:915-928`, `components/dashboard/classic-view.js:405-415`).
- CONFIRMED (`services/persistence.js:2040`): a root sync requested while another is running is absorbed and doesn't
  run its steps. A second request after the first has finished does run.
- CONFIRMED: test pattern is `tests/unit/components/set-home-mode-sync-test.js` (stubs `persistence.sync` through
  `stubOnPersistence`), plus `tests/unit/components/set-as-home-owned-test.js` for building the dialog.

## Proposal

**Candidate A (proposed): start the sync where the save or copy resolves.**
- `set-as-home.js`: on success in both `set_as_home` and `copy_as_home`, call `sync_after_home_change(persistence)`
  when the chosen user is the signed-in person ('self' or `sessionUser.id`), then `done`. The dialog closes with
  `{updated: true, synced: true}` when it started the sync.
- `application.js` `setAsHome`: when the result says `synced`, skip its own delayed sync (it still shows its message
  and moves the setup forward). Without that, its sync 1000 ms later would run a second full sync after a fast first
  one.
- `start_talking.js`: after `copyAsHome` resolves (only the no-home-board branch), call
  `sync_after_home_change(persistence)` when `user` is the signed-in person. Take `persistence` from `opts`, which the only
  caller (`guided-tour.js`) now passes. When it is missing, `sync_after_home_change` returns early (`home_board.js:77`).

**Candidate B (rejected): sync from the two openers on `res.updated`, as application.js does.** It's smaller, but
it misses the case where the dialog closes before the save or copy finishes. #1268's review found that exact gap.

**Simplest alternative (rejected):** sync inside `editManager.copy_board` for `links_copy_as_home`. It covers only
copies, not the reference save, and it would also sync for every other caller (signup, the starter-board
assignment), which already sync themselves.

**Risks**
- application.js keeps its own sync for its direct `user.save` branch. Its `starting` branch calls `done()` without
  syncing, because `User#copy_home_board` syncs itself (`models/user.js:1056-1064`). Only the dialog branch changes, and
  only when the dialog says it synced.
- A supervisor setting a communicator's home board still starts no sync. The issue records that as a separate product
  decision, and the siblings behave the same way.

**Unresolved**
- Whether `appState.currentUser` can be someone other than the signed-in person when the tour runs. I'm using the
  same check as `available-boards-section.js` (`backend_user_id` match against `currentUser`) for consistency.

**Tests (red first), each with the mutation that must turn it red**
1. Dialog, own reference save resolves: exactly one home-board sync. Mutation: remove the sync call.
2. Dialog, own copy resolves, dialog already closed: one sync. Mutation: move the sync to the opener.
3. Dialog, a supervisee chosen: no sync. Mutation: drop the own-user check.
4. Dialog, failed save or copy: no sync. Mutation: sync before the save resolves.
5. application.js dialog branch with `synced`: no second sync. Mutation: ignore `synced`.
6. Tour, no home board, copy resolves: one sync. Tour with an existing home board, or a failed copy: none.
   Mutation: remove the call, or move it before the copy.

## Proposal review (adversary, 2026-12-05) and what changed

The review agreed with every fact, and Candidate A goes ahead with two required changes, both checked:
- **Closing mid-save.** Cancel and the close button stay enabled while the dialog works (`set-as-home.hbs:3`, `:50`),
  and closing destroys the dialog, so the late `send('done')` asserted. Reproduced by the red test ("Attempted to call
  .send() ... on the destroyed object"). Fix: start the sync first, and tell the dialog only while it exists. Who is the
  signed-in person, and which persistence service to use, are read when the save STARTS, because a destroyed dialog's
  services read as empty. That second part showed up only once the guard was in place.
- **Own-user check.** It uses `same_person` (`utils/backend_user_id.js:38`), because the session user may be keyed
  'self' or by its real id. The tour compares against `sessionUser`, not `currentUser`, which it defaults to.

The legacy `controllers/set-as-home.js` is dead (the modal is in `convertedModals`), and it's untouched.

## Result

Changed: `components/set-as-home.js` (`_sync_target`, `_home_saved`, `_failed`; the new imports go at the end of the
file so the line-anchored `.eslint-todo` rows don't move), `controllers/application.js` (`done(sync,
already_synced)`), `utils/tours/start_talking.js`, `components/guided-tour.js` (passes `persistence`).

Tests: `tests/unit/components/set-as-home-sync-test.js` (6, new), two in
`tests/unit/utils/tours/home-welcome-buttons-test.js`, two in `tests/unit/controllers/application-set-as-home-test.js`.
All were red before the fix where expected, and green after (timing-strict). The neighbouring modules also pass:
set-home modes sync (10), guided-tour (38) and home_board (9). `npm run lint:js:ci` passes with no new findings.

Mutations, each restored from a copy and each red:

| Mutation | Red test |
|---|---|
| Dialog starts no sync | own set, own copy, real-id, closed-mid-save (4) |
| Dialog syncs for anyone | supervisee, set and copy |
| No destroyed-dialog guard | closed mid-save (assertion) |
| Who and where read when the save resolves, not when it starts (the first attempt) | closed mid-save (no sync recorded) |
| application.js ignores `already_synced` | no second sync, still says so |
| Tour starts no sync | Start talking now syncs once |
| Tour syncs for anyone | no sync when nothing set, copy failed, or someone else's |

## Senior-dev review (2026-12-05)

`REVIEWED=range origin/develop (4e8300d6e5fe3759b68482fa66091e2b3ad8dda9) ... traci/fix/home-board-sync-paths (dde584fb864ea0b272524bb3f666e27c22b85fec)`

Approve with follow-ups, with nothing blocking. I checked all three Low follow-ups:
- "A click event could reach `done` as `synced`." Refuted: the template never calls `done`, and the only caller is
  `_home_saved`.
- "A missing `opts.persistence` could throw." Refuted: `sync_after_home_change` returns early when it's missing. The
  proposal's wording about a default was corrected above.
- "No mutation for reading the target late." That was the first attempt, and it failed the closed-mid-save test. It's
  now in the table.
