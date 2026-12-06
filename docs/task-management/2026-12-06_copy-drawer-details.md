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
commit. Still to do: `/pr-preflight`, one senior-dev review (findings checked before any fix), push, the PR, and the
KAN-31 Jira update.
