# 2026-12-06 KAN-31: the copy drawer brings back the details of a running copy

Why: Jira KAN-31 (child of KAN-29, "Fix board copying"): "Need to be able to click on the progress indicator to bring
back the modal to show more copying detail messages (verbal description of status of the copy)". It wasn't built.
The KAN tickets only became readable on 2026-12-06, after the Atlassian sign-in. Until then the work had been scoped
from Scot's GitHub items (#1102, #1143, #1312) and the Oct 1 #1102 plan, and none of them included this.

## Fact sheet (develop `97a78a13b`)

- A copy sent to the drawer (`copying-board.js` `minimize`, on a backdrop click) is reported only through the
  copy-progress service (`services/copy-progress.js`). The window that started it is destroyed, and its success path
  isn't safe to revive (`copying-board.js:305` calls `_this.get('router')` with no destroyed guard). So a details
  view has to read the service, not reopen that window.
- The running drawer showed a bar and a percent, with no buttons (`copy-progress-drawer.hbs`).
- The server already reports the copy's step and what's left: `copying_boards` and `relinking_boards`
  (`board_set_copier.rb:71`, `:118`, `:308`), free text like "copying <key>, N left" or "replacing links to <key>, N
  left", and a minutes estimate (`:56`, `:306`). `json_api/progress.rb:30-31` sends them as `sub_status` and
  `minutes_estimate`. `editManager.copy_board` passed only the percent on (`edit_manager.js:2674-2675`).
- Reachable: copying runs through the copying window (Make a Copy and the other copy-board flows), and a backdrop
  click minimizes it to the drawer, which is mounted from `application.hbs:5`.
- No feature flag: it extends the shipped copy drawer.

## Change

- `utils/copy_status_text.js` (new):
  - `copy_progress_report(event)` gives `{percent, detail: {sub_status, minutes_estimate}}`.
  - `copy_status_text(detail)` gives the translatable line: "Copying the boards: 12 left", "Connecting the copied
    boards...", "About 4 minutes to go.". It never shows board keys.
- `utils/edit_manager.js`: `copy_board`'s `on_progress(percent, detail)`, with two lines replaced in place and the
  import at the end of the file (it has line-anchored `.eslint-todo` rows). The second argument is additive.
- `services/copy-progress.js`: keeps `detail`, cleared on a new copy and when the copy ends.
- `components/copying-board.js` (lines edited in place, import at the end) and `.hbs`: shows the status line, and
  hands the detail to the drawer once minimized.
- `components/copy-progress-drawer.js` and `.hbs`: a **Details** button while copying. "Open the finished copy" moved
  to `utils/open_finished_copy.js`, shared with the new window.
- `components/copy-progress-details.js` and `.hbs` (new), registered in `modal-container.js` and `.hbs`. It shows
  the live bar, percent and status line from the service. When the copy ends it shows the result, with Open Board.
  "Keep working", the X or Escape closes it and leaves the copy in the drawer.
- `public/locales/en.json`: 10 new keys.

## Tests

- `tests/unit/utils/copy-status-text-test.js` (5) and `tests/unit/components/copy-progress-details-test.js` (5).
  Red against empty stubs, 10 of 10. Then a sixth test (the copying window shows the line and hands the detail to the
  drawer) was added after the code.
- Related modules pass, timing-strict: copy-progress 8, copying-board 11, copy-progress-drawer 1, set-as-home 13,
  modal-container 6, copy-board 22. `lint:js:ci`: its only "new" finding is the existing
  `app-navbar-authenticated-inner.js:161`, the same on unchanged develop. `lint:hbs` is clean.

Mutations:
- **The first mutation script had a bug.** zsh doesn't word-split `$FILES`, so no backups were made, and the six
  mutations accumulated in the files instead of being restored one at a time. I caught it from the script's own
  output, reversed each mutation exactly (the diff against develop was then checked line by line to be the intended
  change), and reran the tests green.
- What the accumulated run still shows, because each step added failures only in the expected test:
  - the window not handing the detail on: the wiring test red
  - the service dropping the detail: 2 more red in the details tests
  - Details opening nothing: 1 more red
  - board keys shown raw: the status-text test red
- The window's status line was re-run in isolation with a checked backup: red ("the window says what it is doing").
- **Not covered by a test:** `copy_board` handing the detail over (`edit_manager.js:2675`). Removing it changed
  nothing in the run. It's a one-line handover to the tested `copy_progress_report`, recorded here as a gap.

Rule #0 item 13: that script bug came soon after an earlier test-setup slip in #1487, so I'm stopping after this
commit.

## Review round 2 (PR #1489, at f50436664)

An independent adversary pass (`~/ai-company-brain/agents/adversary.md`) and a senior-dev pass
(`commands/review-pr.md`) ran in parallel after the PII preflight (`REVIEWED=PR lingolinq/LingoLinq-AAC#1489 at
f504366642b5ea1f5ab38af890f6290441829527`). Neither found anything Critical or High. Each finding was checked
before acting:

- **Fixed: the "About N minutes to go" line was wrong.** `board_set_copier.rb:56` sends `(total * 3) + boards left`, so
  the estimate never drops below 3 minutes per board in the set. This PR was the first to show it. It's no longer
  shown (`utils/copy_status_text.js`), and the two keys are removed. The minutes assertion in
  `copy-status-text-test.js` was rewritten, because the spec changed, with Traci's approval (2026-12-06).
- **Fixed: Details replaced an open window.** The drawer is at z-index 10000 and `.modal` at 1050. An open window
  doesn't make the page inert (`modal-dialog.hbs:6`), and `modal.open` replaces the open window (`utils/modal.js:134`).
  So Details threw away unsaved input in another window, or a second copy's copying window. Details now shows only
  when no window and no board preview is open (`copy-progress-drawer.js` `details_available`). Minimizing clears
  `currentTemplate` (`copying-board.js` `minimize` to `utils/modal.js:411`), so a minimized copy still offers it.
  Test: `tests/integration/copy-progress-drawer-details-test.js`, red first on "another window is open". A mutation
  dropping the `boardPreview` check was red on "the board preview counts as open too".
- Refuted: the board key reaching the page as HTML (`i18n.js:469,480` escapes the values it fills in); another
  `on_progress` caller breaking on two arguments (`set-as-home.js:190` takes one).
- Recorded, not changed (Low): no rendering test for the details window itself; the `edit_manager.js:2675` handover;
  "Keep working" after a failed copy; the details status line's `role="status"` may miss its first announcement or
  double up with the drawer's live region (unverified, no screen-reader run).

After the fixes: "copy" 330 tests, 329 pass, 1 skip (existing), 0 fail; set-as-home 13/13; modal-container 6/6.
`lint:js:ci` shows only the existing `app-navbar-authenticated-inner.js:161`; template lint is clean. Still to do: `/pr-preflight`, one senior-dev review (findings checked before any fix), push, the PR, and the
KAN-31 Jira update.

## Review round 3 (PR #1489, at 1939a3c37) and the Codex connector review

- An independent senior-dev pass approved with follow-ups. Refuted: the Details guard missing a window
  (`services/modal.js:106` sets `currentTemplate` for every window, `utils/modal.js:411` clears it), and `appState` not
  injected in the drawer (it is, `copy-progress-drawer.js:20`). Recorded as Low: dismissing the drawer's result card
  with the details window open leaves it saying "No copy is running." until it's closed. Open Board navigates, and
  `app-state.js:749` closes the window on the route change.
- **Fixed: Codex P1, the drawer got no progress after minimizing.** `minimize()` calls `modal.close()`. Since
  `modal-container.hbs:1,23` renders the copying window only while it's the current window, the component is destroyed,
  and the progress callback returned early for a destroyed component (`copying-board.js:192`, guard from 2026-09-13).
  So the drawer's percent, and now the details window's status line, stayed blank until the copy ended. It's
  pre-existing for the percent, but it defeated KAN-31. The guard now covers only the window's own fields, and the
  service is always told (three lines replaced in place, for the `.eslint-todo` row at line 410). Every earlier test
  stubbed `modal.close`, so the component survived and they couldn't see it. New test: "copying-board keeps reporting
  after it is closed", which destroys the component. It was red first ("the drawer still gets the percent": null), and
  red again with the fix reverted after it was rewritten to use `await` (for `qunit/require-expect`).

After: "copy" 331 tests, 330 pass, 1 skip (existing), 0 fail; set-as-home 13/13; modal-container 6/6. `lint:js:ci`
shows only the existing `app-navbar-authenticated-inner.js:161`.
