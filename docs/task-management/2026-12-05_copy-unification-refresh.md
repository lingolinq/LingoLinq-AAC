# 2026-12-05 #1102 copy unification: plan refreshed against current code

Why: #1102 is the last open KAN-29 copy issue. Its plan (`2026-10-01_copy-progress-unification.md`) was written on
Oct 1 and hadn't been touched since. This refresh re-derives the inventory from develop `4e8300d6e`, using three
read-only searches, with the key rows checked by hand.

## What changed since Oct 1

- **Most home-board copies now have their own designed feedback**, built after Oct 1:
  - the Boards page and Basic Assign dialog (`confirm-home-board-copy`), with a real Cancel that stops the copy and
    deletes what it made (`components/confirm-home-board-copy.js:183`, `utils/board-copy.js` `skip_home`)
  - the trial bar's background copy, which swaps the board in when done (`components/trial-bar.js:137`, `:163`)
  - the picker's "Preparing your Board" screen (`components/board-preview-overlay.js:363`)
  - Start talking now's loading screen (`utils/tours/start_talking.js:32`)
- **Gone:** the Basic try-home button (S1, removed in #1141; the trial bar replaced it) and the setup footer
  (`application.hbs:1723`).
- **No home copy goes through the copying window today**, except the Make a Copy dialog's "Copy as New Home Board".
  The copying window still navigates on its own on the foreground path (`components/copying-board.js:273-318`), can't
  report a failure to its caller (`utils/modal.js`), has no Cancel, is covered by the "Preparing your Board" overlay
  (z-index `2147483646`, `utils/view_switch_overlay.js:54`), and closes on any route change (`app-state.js:749`).
- **The home board is saved inside `edit_manager.copy_board` itself** (`done_callback`, `:2772-2785`), whatever any
  window does. So a UI change here can't lose a home board.
- **Shared org boards:** saving one makes the person's own copy on the server (`boards_controller.rb:871-872`,
  `board.rb:846`), but the response keeps the same id and key and carries no "copied" flag (`json_api/board.rb:14-16`).
  The app can't tell today.
- **Nothing tests setup or the picker's copy end to end** (no e2e or acceptance test visits `/setup` or Pick this Board).

## Decision (Traci, 2026-12-05): fill the real gaps

Keep the flows that already show progress, and fix what's left. Each unit gets its own fact sheet, red test,
proposal review and PR.

| Unit | Gap | Where |
|---|---|---|
| A | Home copies from the Make a Copy dialog copy the whole set, with no linked-boards choice | `components/copy-board.js`, `components/copying-board.js` |
| B | The set-as-home dialog's "Make a New Copy" shows only a bare "Copying boards..." line, and its board-page and Board Actions openers show nothing after. It gets visible progress and a done or failed message | `components/set-as-home.js`, `set-as-home.hbs`; openers `controllers/user/board-detail.js:8448`, `components/board-actions.js:231`, `controllers/application.js:1034` |
| C | Saving a shared org board says it made your own copy | server flag in `boards_controller.rb` `update`; message in `controllers/board/index.js` `saveButtonChanges` (`:384-401`) |

The likely shape for B is the existing copy-progress drawer (`services/copy-progress.js`: progress, then complete
or fail, with an "Open Board" card). It shows progress without blocking setup, which advances right away. That's
to be settled in B's proposal.

(Removed 2026-12-06: the `copy_home_board` duplicate this paragraph described is unreachable; see Reachability below.)

Before B changes anything in setup, add the setup and picker Playwright click-throughs (the Oct 1 plan's requirement
6).

## Not in scope (kept as designed)

The confirm-home-board-copy dialog, the trial bar, the picker overlay, Start talking now, the sidebar editor's
overlay, button-settings' "Copying board..." line, and swap-or-drop's single-board copy.

## Unit A: home copies from the Make a Copy dialog copy the whole set (in progress, 2026-12-05)

Fact sheet:
- READ: the home copy is `tweakBoard('links_copy_as_home')`. It passed `skip_hierarchy_picker` plus the dialog's
  selection only when the board tree had loaded (`components/copy-board.js` tweakBoard). Otherwise the copying window
  showed its own picker (`components/copying-board.js:103-108`). CONFIRMED.
- SHAPES: "Set as My Home Board" ticked (`set_as_home`), or the board is the current home board (`home_board`). In
  both, the only full-set button is the home one (`copy-board.hbs:189-199`). The tree is loaded, loading, or failed.
- CLAIMS: the copying window copies the whole set when it's given `skip_hierarchy_picker` and no
  `board_ids_to_copy` (`copying-board.js:153-165`). CONFIRMED.

Change (`components/copy-board.js`):
- `home_copy`, which hides the board choice (`show_copy_hierarchy`) and keeps a stale deselection from disabling the
  home button (`copy_full_set_disabled`).
- `tweakBoard` always sends `skip_hierarchy_picker` with no selection for `links_copy_as_home`.

Tests:
- `tests/unit/components/copy-board-home-whole-set-test.js` (4, new). Red first: 3 failed, and the plain-copy control
  passed.
- One existing assertion changed **with Traci's approval (2026-12-05)**, `copy-board-hierarchy-test.js:225`: "board
  picker stays visible when set-as-home is checked" is now "is hidden". The test's other three checks are unchanged.
- copy-board 21/21 and copying-board 10/10 pass, timing-strict. `npm run lint:js:ci` passes.

Mutations (restored from a copy, both red):
- Board choice shown for home copies: 3 red, including the approved assertion.
- Home copy keeps the selection or the second picker: 3 red.

**Remaining for unit A:**
- A test for the stale-deselection case: open the choice, deselect the top board, then tick Set as My Home Board,
  and the button stays enabled. `copy_full_set_disabled`'s `home_copy` term has no test yet.
- Then `/pr-preflight`, one review, and the PR.

I paused after two test-setup mistakes close together (Rule #0, item 13). The first was waiting on `loading`, which
the user-lookup observer never clears in an unrendered unit test (`user_board` observes `currently_selected_id`, and
init-time values don't fire observers). The fix sets `home_board` directly.

## Reachability check (2026-12-06), per the #1482 lesson

Every unit is traced from a live entry point before it's built:
- **Unit A, reachable.** The Make a Copy dialog (`copy-board`) opens from Basic's "Make a Copy" (`application.hbs:630`)
  and Modern's actions menu and edit panel (`board-detail.hbs:425`, `:1183`). The #1477 browser tests drive it.
- **Unit B, narrowed.** Two of its three original flows are dead code. Setup's board choice
  (`board-selection-tool.js:374`) and the simple header's "Make This my Home Board" (`application.js:1042`) sit
  behind `/setup` and `/search/home`, which redirect in `beforeModel` (`routes/setup.js:42`,
  `routes/home-boards.js:14-16`), and `simple_board_header` is only set in those routes' `setupController`. What's
  left is the set-as-home dialog's "Make a New Copy", which is reachable from Modern's board actions menu
  (`board-detail.hbs:1034`), Board Actions (`board-actions.hbs:176`) and Basic's "Set as Home"
  (`application.hbs:544`, `:604`).
- **Unit C:** to be traced before it's built (org shallow-clone boards: who has them in beta, and how they're
  edited).

### Unit A: remaining test added

`copy-board-home-whole-set-test.js`, "top board deselected in the open choice, then Set as My Home Board ticked":
the home copy isn't blocked. A mutation removing `copy_full_set_disabled`'s `home_copy` term turns it red.
copy-board 22 of 22, copying-board 10 of 10, `lint:js:ci` passes. Rebased on develop `f7aece0e3` (which includes
#1481 and #1482).

### Unit A review (senior-dev, `REVIEWED=range origin/develop (f7aece0e3) ... traci/fix/home-copy-whole-set (61f9a4f1d)`)

Approve with follow-ups, nothing blocking. Each follow-up was checked against the code before any change:
- **CONFIRMED, real, fixed.** On the current home board, More Options offers a plain "Copy Board & All Linked Boards"
  (`links_copy`, `copy-just-this-board.hbs:7-8`). Hiding the board choice whenever `home_board` was true took the
  choice away from that plain copy. The fix: `home_copy` is `set_as_home` only, where the home copy is the only
  full-set copy. On the current home board the choice stays, the home button ignores it (`tweakBoard`), and that
  button no longer takes `copy_full_set_disabled` (`copy-board.hbs:197`). My own new test for that case was
  corrected to pin this (red before the fix: "the choice is offered"), and now also pins that the plain copy keeps the
  selection.
- Refuted: the linked-copy hint text doesn't refer to a choice below (`copy_downstream_board_links`).
- Refuted: the whole-set payload loses nothing compared with an untouched selection. The copy dialog loads its tree
  with no options that leave boards out (`copy_hierarchy_loader.js:67-70`). Only duplicate links are marked disabled.
- Test gaps (polling in the test helper, no untick test, `home_board` set directly), recorded, not changed.

copy-board 22 of 22, copying-board 10 of 10, `lint:js:ci` and `lint:hbs` pass.

### Unit A full review at the PR head (at Traci's request)

`REVIEWED=PR lingolinq/LingoLinq-AAC#1485 at d8581fbea4b53932da08eb03cf75b257da5efb77`: approve with follow-ups,
nothing blocking. Checked before any change:
- "Another full-set button while Set as My Home Board is ticked": refuted. That template branch shows only Cancel and
  the home copy (`copy-board.hbs:189-194`), with no More Options.
- No rendering test of the template change, the helper's clock polling: test gaps.
- On the current home board the visible choice doesn't apply to the home button: a UX note, worth a hint only if
  testers trip on it.

No code change.

## Unit C (Traci, 2026-12-06): recorded as known, uncommon behaviour, not built

The trace found unit C reachable:
- A signup with an org or supporter start code always gets a shared ("shallow") home board
  (`organization.rb:2140-2150`; the shallow-clone checkbox is commented out).
- Editing it goes straight into the editor with no "Edit a Copy" prompt, because it looks like the person's own board
  (`board-detail.js:7478-7485`, `board.rb:91`).
- Saving makes it their own copy on the server, with the same id and key and no notice (`boards_controller.rb:871`,
  `board.rb:843-850`). After that, the board no longer receives the organization's changes to the original.
- Three background jobs make that copy the same way, silently: privacy change, picture swap, language slicing
  (`board.rb:2900-2902`, `:3014-3016`, `relinking.rb:130-132`).

Uncommon in beta (start-code signups that then edit their home board). Traci chose to record it rather than build the
notice. With units A (#1485) and B (#1487), that completes #1102.
