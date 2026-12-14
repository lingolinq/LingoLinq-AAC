# 2026-12-13: Make a Copy never offers the home-board options (staging P15)

Branch: `traci/fix/copy-board-home-options` (local only). Source: staging checks handoff, P15 and the #1485 step 2 row.

## Symptom (CONFIRMED on staging, two accounts, both entry paths)

Make a Copy on your own current home board never shows the "currently the user's home board" hint, "Copy as New Home
Board", or the copy-just-this-board options; it shows the plain linked branch ("Copy the Full Board Set").

## Learnings consulted

- `learnings-archive/LEARNINGS-2026-01_to_2026-09.md` "A guard seeded only by an observer has no value until the
  observed thing CHANGES" (stashes.online): same family; seed explicitly, do not let an observer be the sole initializer.
- Same file, modal `opening()` lifecycle entry (Class 4): why copy-board initializes in `init()` at all.

## The three facts

1. **Where the value is read.**
   - `home_board`, `in_board_set`, `sidebar_board`, `in_sidebar_set`: `app/frontend/app/components/copy-board.hbs:66-72`
     (hints) and `:195-209` (footer branches). CONFIRMED.
   - `self_currently_selected`: `copy-board.hbs:103` (share-with-supervisees list) and `copy-board.js` tweakBoard
     (`shares`). CONFIRMED.
   - `current_user`: `copy-board.js` `symbol_libraries` (the libraries offered) and the `symbol_library` preselect,
     both set only by the lookup. CONFIRMED.
   - All of these are written ONLY by the `user_board` observer body (`copy-board.js:209-283`), apart from the resets in
     `runOpening` (`:77-90`). CONFIRMED by reading the file.
2. **Every shape it can hold.** Before the lookup: null (runOpening reset). During: `loading` true, flags null. After a
   resolved lookup: booleans. After a rejected lookup: `error` true. With no selection (`currently_selected_id`
   falsy): all false. CONFIRMED (`copy-board.js:218-282`).
3. **Is each cross-file claim true.**
   - `init()` calls `runOpening()` (`copy-board.js:65`), which sets `currently_selected_id` to `'self'` or the
     pre-selected supervisee (`:109`, `:111`). CONFIRMED.
   - Classic observers do not fire for sets made during `init`. CONFIRMED empirically: the existing test
     `tests/unit/components/copy-board-home-whole-set-test.js:89` already notes "that observer does not run for the value
     init sets" and sets `home_board` by hand; the red test below proves it on this component. Ember docs:
     UNVERIFIED (guides.emberjs.com and api.emberjs.com pages fetched 2026-12-13 returned no usable text).
   - The other two callers of `runOpening` (`opening` action `:293`, `runOpeningWhenBoardReady` `:115`) run after init,
     where the change does fire the observer, but `_copyBoardInitialized` (`:70`) makes them no-ops once init ran it.
     CONFIRMED. So when the board is known at init (both staging entry paths), nothing ever runs the lookup unless the
     person picks another user in UserSelect (`updateCurrentlySelectedId`).

## History

- `cc8a0c5b5` (2026-02-06): opening state set in `didInsertElement`, after init, so the observer fired.
- `cecf557d2` (2026-04-27, #221): moved into `init()` via `runOpening()`. From here a non-supervisor (default `'self'`)
  never got the lookup. Supervisors then started with no selection and picked a user, which fired the observer.
- 2026-06-27: the `'self'` default for supervisors too (handoff P15), so from then on every account was affected.

## Same root cause, also fixed (Rule #0.16)

Board-set and sidebar branches (`in_board_set`, `sidebar_board`, `in_sidebar_set`), the supervisee share list
(`self_currently_selected`), and the selected user's symbol-library list and preferred-library preselect
(`current_user`, `symbol_library`). All come from the same lookup.

## Plan

Red test first (component created with the board, as both entry paths do; own home board must give `home_board` true
and the home footer). Fix: move the observer body into a method, the observer calls it, and `init()` calls it once
after `runOpening()` when that set a selection. No new runloop calls, no template change.

## Results

- Fix (`app/frontend/app/components/copy-board.js`): the `user_board` observer body is now `load_selected_user()`;
  the observer calls it, and `init()` calls it once after `runOpening()` when a user is selected. No template change,
  no runloop call, no new user-facing text.
- New test: `tests/unit/components/copy-board-opening-user-lookup-test.js` (module "Unit | Component | copy-board
  opening looks up the selected user", 3 tests): own home board gives one `user:self` lookup, `self_currently_selected`,
  `current_user` and `home_board` true; a board in the set gives `in_board_set` true; created without a board, no lookup
  until the board arrives, then exactly one.
- One test build. Targeted run, timing-strict, filter
  `/copy-board|copyboardcontroller|symbol libraries for a lessonpix|save after media|set-as-home|confirm-home-board-copy/i`:
  70 tests, 70 pass, 0 skip, 14 modules, the new 3 among them.
- Mutant 1 (built asset, init call removed): tests 1 and 2 fail (lookups `[]`, expected `['user:self']`), test 3
  passes (post-init path, as expected); 32/34 on the copy-board filter. This is also the red run: without the fix no
  lookup happens at all, which confirms the observer never fires for the init-time set.
- Mutant 2 (built asset, call also put in `runOpening`): all 3 fail with two lookups. Asset restored, `cmp` clean.
- Lint: `npm run -s lint:js:ci` new=0. No `.hbs` changed.
- Left as is: `tests/unit/components/copy-board-home-whole-set-test.js:89` still says the observer "does not run for
  the value init sets" and sets `home_board` by hand; the comment is now stale but the test still passes and is
  correct (Rule #0.14: not edited).
