# 2026-12-13: Make a Copy and Set Home Board never offer premium symbols

Branch `traci/fix/copy-dialog-premium-symbols` from `origin/develop` (staging has the same code for both dialogs and
`utils/symbol-access.js`). Seen on the live staging page during the 2026-12-12 board-copy tests: opened from a board,
neither dialog offers PCS, SymbolStix or LessonPix, even to someone who has them.

## Fact sheet

(a) Where the value is read
- Make a Copy's list: `symbol_libraries` reads `current_user` (`components/copy-board.js:205-207`). CONFIRMED.
- `current_user` is set only by the `user_board` observer on `currently_selected_id` (`copy-board.js:209-280`, the set at
  235). CONFIRMED.
- The same `current_user` is the copy's recipient (`payload.user`, `copy-board.js:346`). It is also the library check for
  full copies (`library_for_copy`, 342). CONFIRMED.
- A null `payload.user` becomes `appState.currentUser`: `components/board-preview.js:298` and
  `controllers/application.js:431`. CONFIRMED.
- Set Home Board's list: `symbol_libraries` reads `selected_user` (`components/set-as-home.js:93-95`), which returns
  null when `currently_selected_id` is falsy (`set-as-home.js:79`). CONFIRMED.

(b) Every shape
- `copy-board` `currently_selected_id`:
  - `'self'` or a supervisee id, set inside `runOpening` (`copy-board.js:109,111`). `runOpening` runs from `init`
    (`copy-board.js:65`) when the opener passes a board, which every opener does: `board-preview.js:295`,
    `controllers/user/board-detail.js:7513,8435`, `controllers/application.js:416`.
  - Later from the person picker (`updateCurrentlySelectedId`, 310).
  - CONFIRMED.
- `runOpening` runs after `init` only when the board arrives later (`runOpeningWhenBoardReady`, 114-116). In that case
  the observer fires; observers are synchronous here (`LEARNINGS.md:116`). The `opening` action's `runOpening` is a
  no-op once initialized (`copy-board.js:70`). CONFIRMED.
- `set-as-home` `currently_selected_id` is set from `model.user_id` in `init` (`set-as-home.js:53`):
  - undefined from `board-actions.js:233` and `board-detail.js:8448`;
  - `setup_user_id` (a user id, or null) from `application.js:1034`;
  - `'self'` or an id from the picker.
  - CONFIRMED.
- `copy_as_home` and `set_as_home` already treat no pick as `'self'` (`set-as-home.js:166,192`). So does
  `owned_by_user` (`set-as-home.js:100-104`). CONFIRMED.

(c) Cross-file claims
- "Ember does not run observers for values set during init": CONFIRMED by the red test below. On unfixed code the
  stubbed `findRecord` is never called.
- "The older tests miss this": CONFIRMED.
  - `symbol-library-lessonpix-test.js:85` opens copy-board with `model: {}`, so `runOpening` returns early, then sets
    `currently_selected_id` after init.
  - Every set-as-home test passes a `user_id`.

## Red test

`tests/unit/components/copy-dialogs-open-for-person-test.js` opens both dialogs the way the app does. On `develop`:
6 tests, 4 failures, 2 guards passing.
- Make a Copy for yourself: nothing loaded.
- Make a Copy with a preselected supervisee: nothing loaded.
- Set Home Board, no `user_id`: `selected_user` null.
- Set Home Board as a supervisor, no `user_id`: `selected_user` null.

## Proposal

Make a Copy:
- A (recommended). Move the observer's body into a method that loads the picked person and counts its calls. The
  observer calls it. `runOpening` notes the count before it sets `currently_selected_id`, and calls the method itself
  when the count did not move, which happens during init. So the person loads exactly once however `runOpening` is
  reached. The observer stays because `symbol-library-lessonpix-test.js:90-97` sets `currently_selected_id` directly.
- B. Pass a `during_init` flag from `init` to `runOpening` and load only then. Simpler, but it ties correctness to which
  caller passes the flag.
- Rejected: replacing the observer with explicit calls. It breaks the existing test above (Rule 14). Moving
  `runOpening` to `didReceiveAttrs` changes the dialog's lifecycle, and the init comment at `copy-board.js:28-34`
  explains why handlers are bound in init.

Set Home Board:
- Treat no pick as yourself in `selected_user` (`currently_selected_id || 'self'`), as its own buttons already do.
- Do NOT preselect the preference on open in this change. A non-original preselection disables "Use the Existing Board"
  (`pending_or_copy_only`, `set-as-home.hbs:59`). That would change the default button for every person with a preferred
  library: a visible behaviour change that needs a product decision. The red test's preselect assertion for Set Home
  Board is removed from this change.

Behaviour changes this brings (to review):
1. Make a Copy's copy goes to the person the dialog shows, not `appState.currentUser`. That matters when the two differ:
   - share-board's copy for a supervisee (`share-board.js:161` passes their user name), which today copies to the
     current user;
   - a supervisor speaking as a supervisee, where the dialog shows "me" and today copies to the supervisee.
   After the fix both match the dialog, as a manual pick already does.
2. Make a Copy preselects the person's usable preferred library, as a manual pick already does (`copy-board.js:238`).
3. Loading the person also sets `home_board`, `in_board_set`, `sidebar_board` and `in_sidebar_set` (`copy-board.js:244-276`).
   Those pick the dialog's message and buttons (`copy-board.hbs:61-73,195-225`): for example "Copy as New Home Board"
   on the person's home board, or "Copy To The Sidebar" for a sidebar board. On open from a board these branches never
   ran: the dialog always fell to the `linked` or plain buttons. After the fix they run on open, as they already do after a
   manual pick. A "Checking user..." line shows while the person loads. This is the designed behaviour (the strings, and
   `copy-board-home-whole-set-test.js` for the home branch), but the dialog will look different for those boards.

Risks and questions:
- An extra user fetch on open (`findRecord`, plus `reload` when the record has no `stats`), and the sidebar board loads
  in the observer body. The manual-pick path already does this.
- The loading flag: `user_board` sets `loading` true until the person loads. Does any button wait on `loading`?
  (To check.)

Mutation that must turn the tests red: removing the explicit call in `runOpening`; restoring `if (!id) return null;`
in `selected_user`.

## Proposal review (adversary-local, before any code), and what changed

Each finding checked against the code:
- High, CONFIRMED (`copy-board.js` find_user `then`): a lookup for an earlier pick could overwrite a later pick's
  person, home-board and set flags. It was already in the code, but this fix makes it reachable on every open (a
  preselected supervisee, then a quick click on "me"). Fixed: a lookup whose pick is no longer selected is ignored, on
  success and on error.
- Medium, CONFIRMED (`copy-board.hbs:189-227`): copy buttons were live during "Checking user...", and a copy then went
  to `appState.currentUser`. Fixed: `tweakBoard` returns while `loading`. A failed lookup still copies as today.
- Medium, CONFIRMED: proposal change 1 would have flipped the recipient for a supervisor speaking as a supervisee, from
  the supervisee (today, through `currentUser`) to the supervisor. Changed: the dialog now opens with the supervisee
  being spoken as picked, when they can be edited. Their copy goes where it went before, and the dialog shows them.
- Medium, CONFIRMED: proposal change 2 (preselect on open) would have been new behaviour for people with no
  supervisees: every copy would swap symbols by default. Dropped. Both dialogs open on "Default symbols" as before.
- Low: proposal A (a call counter) was fragile. Replaced by the reviewer's design: `init` calls `load_selected_user`
  once after `runOpening`, only when `runOpening` ran during init. That is the only place Ember suppresses the observer.
- Low, noted, not changed: opening now loads the person's sidebar boards and their button sets, as a manual pick
  already did. That is extra work on old devices when the board is not in the person's set.
- Also found while editing: the observer sets `self_currently_selected`, which decides whether supervisee shares are
  sent with the copy. It was never set on open either; it is now.

## Results

- 9 new tests in `copy-dialogs-open-for-person-test.js`, plus the existing tests for both dialogs: 52 of 52 pass.
- Falsified, each part removed in turn and the file restored from my own copy afterwards:
  - init load removed: 4 tests fail;
  - stale-lookup guard removed: 1 fails;
  - loading guard removed: 1 fails;
  - speaking-as default removed: 1 fails;
  - Set Home Board's `if (!id) return null` restored: 2 fail.
- `lint:js:ci`: no new findings. `ember-template-lint` on both templates: clean.
- Full Ember suite, the CI shards (`pool=include` and `pool=exclude`, both `timingStrict=1`) on one test build:
  - include: 1842 tests, 0 failures, 7 skipped, 5 todo;
  - exclude: 4166 tests, 0 failures, 30 skipped.
  The logs have 26 `[owner-gone]` and 3 `[queued-fetch]` lines, all log-only. None name a copy-board, set-as-home or
  new test.

## PR #1552 reviews (REVIEWED=PR lingolinq/LingoLinq-AAC#1552 at 23eba7881cb85dca8fe507dc225fba2adbb22aa9)

Both passes ran on the preflight's DIFF_FILE (exit 0). Neither found anything that blocks.

/review-pr (senior-dev pass): Approve with follow-ups.
- Medium, "loading can stay true after a stale lookup": REFUTED. The no-person branch clears it
  (`copy-board.js:298-299`); a stale return only happens when a newer pick has its own lookup.
- The other items (silent buttons while loading, extra fetch on open) are the same as the adversary's Lows below or
  were already noted.

Adversary (red team, brief from `ai-company-brain/agents/adversary.md`): ship with follow-ups.
- Medium, CONFIRMED: a supervisor with a supervise-only link, speaking as the communicator, now gets the copy in
  their own account. `speaking_id` needs `edit_permission` (`copy-board.js:111`), so the dialog opens on "me" and
  `payload.user` is the supervisor. Before, `payload.user` was null and the copy went to `appState.currentUser`, the
  communicator, which the server allows through `supervise_copy` (`boards_controller.rb:748-751`). The dialog shows
  "me", so it matches what happens, but the recipient changed. Product decision pending.
- Low, CONFIRMED: copy buttons look live but do nothing while "Checking user..." shows (`copy-board.hbs:189-227` bind
  no `disabled`).
- Low, CONFIRMED: after a failed lookup on open there is no retry (picking the same person does not refire the
  observer); the copy then goes to `currentUser`, as before this change.
- Low: the share-board and speaking-as tests check `current_user`, not the closed payload's user.

## Review findings: my verification, and the proposed fixes

Medium, supervise-only speaking-as recipient: REAL.
- Reachable: `board-detail.js` `enter_edit_mode` opens Make a Copy for a board the person cannot edit, and it works
  in speak mode (it asks for the speak-mode PIN first, `board-detail.js:7455`). In speak mode `currentUser` is the
  communicator (`app-state.js:2748-2749`).
- Before this PR: the dialog showed "me" (`'self'`, scratchpad copy of the original `copy-board.js:109`) but the copy
  went to the communicator. The server allows that on purpose: `supervise_copy` covers copies made for a
  communicator by a supervise-only supervisor (`boards_controller.rb:731-751`).
- Now: the copy goes to the supervisor. That changes where the copy lands, and it is not what the bug fix needed.
- Proposed fix: the spoken-as communicator is the default whatever the supervisor's rights
  (`copy-board.js:111`, drop `&& supervisee.edit_permission`). The dialog then shows them, already greyed out
  (`user-select.hbs:26`), and the copy goes to them as before. The "Set as the User's Home Board" checkbox was
  already offered for that copy, so showing the home-board or set buttons for them adds no new kind of action.
  The share-board preselect keeps its `edit_permission` condition (unchanged from before).
- Alternative rejected: keep "me". It is consistent with the greyed-out row, but it moves the copy into another
  account than before, without notice.

Low, buttons live while loading: REAL. Proposed fix: `disabled` on every copy button and on More Options while
`loading` (`copy-board.hbs` footer, `copy-just-this-board.hbs`), using the existing `or` helper with
`copy_full_set_disabled`. The `tweakBoard` guard stays.

Low, no retry after a failed lookup: REAL, small. Proposed fix: a "Try Again" link in the error line (existing key
`try_again`) that runs the same lookup again, with the same preselect setting as the failed one. Not changed: copies
after a failed lookup still go to `currentUser`, as before this PR (blocking them could stop copies that work today).

Low, tests check `current_user` not the payload: REAL. Proposed fix: the share-board and speaking-as tests also check
the closed payload's user; a new test for the supervise-only speaking-as case; tests for the disabled buttons and the
retry.

## Proposal review (adversary-local), and what was applied

- Medium fix DROPPED. Picking a supervise-only communicator would offer copies the server refuses after the board is
  made: "Copy Into the Communication Set" and "Use Existing Copies" relink through `users#replace_board`, which needs
  edit (`users_controller.rb:725`, checked), and "Copy To The Sidebar" saves the user's sidebar. Before this PR those
  buttons never showed on open, and the row cannot be picked by hand (`user-select.hbs:26`). So the dialog keeps
  "me" for a communicator you can only supervise, and the copy is yours, as the dialog shows. That is a change from
  develop, where such a copy silently went to the communicator; it is stated in the PR. The comment in `runOpening`
  that said the copy "has always gone to them" is corrected, and a test pins the behaviour.
- Disabled buttons: applied with the reviewer's changes. `or this.loading this.copy_full_set_disabled` where a
  button already had that binding; plain `this.loading` on "Copy as New Home Board" and "Copy Just This Board" (never
  disabled by the picker); the More Options toggle and the single "Copy Just This Board" in
  `copy-just-this-board.hbs` too (its menu items are links, which `disabled` does not stop). Cancel stays enabled.
  The `tweakBoard` guard stays.
- Retry: applied. A "Try Again" button in the error line (existing key `try_again`) runs the lookup again with the
  failed lookup's preselect setting.
- Tests: the share-board and speaking-as tests now check the sent copy's user; new tests for the supervise-only case,
  Try Again, and (rendered) the disabled buttons with Cancel enabled.
- Noted, not changed (pre-existing, Low): when the board arrives after init, the observer can run two or three times
  for the same pick, each starting its own sidebar lookups.

Results:
- Dialog tests: 51 of 51 pass.
- Falsified, each restored from my own copy (checked with cmp):
  - bindings removed: the rendered test fails;
  - retry emptied: the retry test fails;
  - supervise-only communicator picked: the supervise-only test fails.
- `lint:js:ci`: no new findings. Template lint and eslint on the new tests: clean.
- Full Ember suite (CI shards, one test build): include 1842 tests, 0 failures, 7 skipped, 5 todo; exclude 4193
  tests, 0 failures, 30 skipped.

## Round 2 reviews (REVIEWED=PR lingolinq/LingoLinq-AAC#1552 at 688511d9151af598a51cac32ff19103a965356c4)

/review-pr: approve with follow-ups. Adversary: ship with follow-ups. Neither found anything that blocks.
Each finding checked:
- Tab escaped the dialog during "Checking user...": CONFIRMED and new. The trap in `modal-dialog.js` keyDown
  counted disabled buttons as its last stop, so Tab from Cancel left the dialog. Fixed for every dialog:
  `.not(':disabled')` (one line, so the line-anchored `.eslint-todo` rows below it do not move).
- Try Again dropped keyboard focus: CONFIRMED and new. The button disappears when the lookup starts. Fixed: Try
  Again hands focus to the dialog's Cancel button, which is always shown and enabled. "Checking user..." and the
  error line are now a `role="status"` live region, so the retry and its result are announced.
- The rendered test reached only the plain branch: CONFIRMED. Added a linked-board case (full-set copy and More
  Options disabled while loading).
- A hanging lookup: REFUTED as a stuck state. Requests time out (`extras.js:186-190`) and the dialog shows the error
  with Try Again.
- Noted, not changed: an error left over from an overlapping lookup for the same pick (no open path makes overlapping
  lookups now).

Red team on these fixes (adversary-local), and what changed:
- The first version wrapped the hints in the live region too and focused that region. CONFIRMED problems:
  - unticking "Set as home board" read the hint again;
  - after a successful retry, focus could sit on an empty region with a focus ring.
  Changed: only the loading and error lines are in the region, the hints are back as their own chain (the same
  lines as before), and focus goes to Cancel.
- Noted, not changed:
  - The shared trap does not wrap when focus is on body, or on a control that disabled itself while focused.
  - The trap's initial focus pass (`modal-dialog.js:75-77`) does not skip disabled controls.
  Both were already there before this PR, and both are app-wide.

Results:
- Each new test fails when its fix is removed: trap filter dropped, Cancel focus dropped, linked bindings dropped.
- Files restored with cmp after each mutation.
- Full suite on the trap change: include 1842 tests, 0 failures; exclude 4196, 0 failures.
- Final full suite on the finished code: include 1842 tests, 0 failures; exclude 4196, 0 failures. The new
  rendered tests take about 200 ms each under full load.

## Review round 3: /review-pr on 846cd83c1 (2026-12-13)

- PII preflight: `review-preflight.sh range 688511d91 846cd83c1`, exit 0.
- `REVIEWED=range 688511d91 (688511d9151af598a51cac32ff19103a965356c4) ... 846cd83c1 (846cd83c1f95aedac0b4a1963002e06094a2f523) in /Users/traciday/Documents/GitHub/lingolinq/LingoLinq-AAC-premium-symbols`
- Verdict: Approve with follow-ups. Nothing blocks.
- Checked and found sound: the Tab order between controls is unchanged, each state shows the same hint as before, a missing Cancel button is guarded, and the tests are isolated and fail for the right reason.
- Follow-up (Low), checked against `modal-dialog.js:115-133`: if the last button disables itself while it has focus (a saving state) and the browser keeps focus on it, it is no longer `last`, so Tab can leave the dialog. Before 846cd83c1 that case wrapped. Browsers that move focus to the page body behave the same either way.
- Suggested fix, not applied: when `activeElement` is not in `tabbable`, focus `first` (or `last` for Shift+Tab). That would also cover the body case recorded earlier. Left for its own change because it touches every dialog.

## Playwright click-tests (2026-12-14)

The click-test steps from #1552 as an e2e spec, `app/frontend/e2e/copy-dialog-premium.spec.js` (project
`copy-dialog-premium`), with made-up users from `e2e/support/users-copy-premium.rb`. Branch
`traci/test/copy-dialog-premium-e2e`, after #1552 merged.

- Five tests: Make a Copy lists the premium libraries on open (and leaves them out for a user without them), Set
  Home Board lists them on open, the waiting state (copy buttons disabled, Cancel enabled, 25 Tabs stay in the
  dialog), and Try Again (Enter moves focus to Cancel and the check runs again).
- Each fix was removed in turn on a running local stack and its test failed for the right reason: the load on open,
  Set Home Board's pre-fix early return, the loading `disabled` bindings, the Tab trap's `.not(':disabled')`, and
  the Cancel focus. Files were restored and checked with cmp.
- Run twice in a row: 10 of 10 passed.
- The waiting and failed states are made by holding `store.findRecord` for the communicator in the page: the
  lookup never reached the network, even after `unloadRecord()`. That stands in for a slow device or server.
- Two hangs, neither from the code: `waitForLoadState('networkidle')` after opening a board never settled for the
  supervisor (now waits for the board's More button), and the Mac's sleep paused the runs (`caffeinate -dis`).

## Tab after a dialog's last button disables itself (2026-12-15)

The Low follow-up from review round 3, checked and fixed on this branch.

- Checked in three engines (Playwright, a plain page with a dialog's buttons). When the focused button disables
  itself, Chromium and Firefox move focus to the page body and the next Tab goes to the first control after the
  button, outside the dialog. WebKit keeps focus on the disabled button and Tab also leaves. So the finding is real,
  and wider than recorded: round 3 suggested a change inside `keyDown`, which would not have helped Chromium or
  Firefox, because a key pressed with focus on the page body never reaches the dialog's `keyDown`. The Chromium and
  Firefox case was there before #1552 too.
- Reachable: about 40 dialogs end on a primary button bound to a saving or loading flag (`confirm-remove-goal`,
  `confirm-delete-board`, `add-supervisor`, `new-goal`, `copy-board`, `set-as-home` and others). A save that fails
  keeps the dialog open with that button disabled, and the next Tab took a keyboard user to the page behind it.
- Fix in `components/modal-dialog.js`, in two places:
  - `keyDown` (WebKit). When focus sits on a Tab-stop control that can no longer take focus, move to the control
    beside it, wrapping at the ends.
  - A page-level `keydown` listener (Chromium, Firefox), added in `didInsertElement` and removed in
    `willDestroyElement`. A capturing `focusin` listener records the control this dialog last focused (it is cleared
    when focus moves outside the dialog). A Tab pressed with focus on the page body, when that control can no
    longer take focus, does the same as above.
  - Anything else is left to the browser: a heading focused for reading, or focus on the body after a click on
    dialog text, still Tabs as before.
- The lint baseline anchors five existing findings in this file by line, so `keyDown` keeps its line count and the
  new code sits below the last anchored row; `npm run -s lint:js:ci`: no new findings.
- Tests:
  - `tests/unit/components/modal-dialog-tab-lost-focus-test.js`. The three defect tests failed on the pre-fix file
    and the two guard tests passed.
  - The e2e test "Tab after the last button disables itself while focused stays in the dialog" disables Make a
    Copy's last button while it has focus, then presses Tab. It failed on the pre-fix file (focus left the dialog).
- Falsified on the running stack:
  - Removing the page-level listener failed the e2e test in Chromium.
  - Removing the `keyDown` branch failed the same test in WebKit (an ad hoc WebKit project; the committed project is
    Chrome only).
  - With the fix it passed in Chromium, WebKit and Firefox.
- Runs: all 6 e2e tests passed, and the modal, Tab-trap and copy-dialog QUnit tests passed (139 tests, 1 existing
  todo).

## Adversarial review of #1595 (2026-12-18)

Canonical `/adversary-review` (the brain's `adversary` agent and checklist), after the PII preflight passed:
`REVIEWED=PR lingolinq/LingoLinq-AAC#1595 at 8b567ee41bbc414b8d47bb47eab6483437a3ae85`. Verdict: ship with
follow-ups; nothing to fix before merge. Both findings were checked and fixed in this PR.

- **Low, confirmed in three engines: a failed save is not covered.**
  - What happens: a failed save turns the button back on (`confirm-remove-goal.js` `confirm` sets
    `status = {error: true}`), but focus stays on the page body. `_tabFromBody` only acted while the control was
    still disabled, so the next Tab left the dialog in Chromium and Firefox. A plain-page check in all three
    engines showed the same.
  - Correction: the earlier note "a save that fails keeps the dialog open with that button disabled" was wrong
    for this dialog. It applies only to dialogs that keep the button disabled.
  - Fix: `_tabFromBody` now also wraps when the control the dialog last focused is its last control (first, with
    Shift+Tab). A capturing `mousedown` listener clears that control, because after a click the browser carries
    on from the click point.
  - Tests: a unit test and an e2e test ("Tab after a failed save re-enables the last button stays in the
    dialog"), both red on the previous fix.
- **Low, confirmed: CI did not cover the WebKit branch or the listener wiring.**
  - The WebKit unit test called the helpers, not `keyDown`. It now calls `keyDown` with `document.activeElement`
    stubbed to the disabled button.
  - A new unit test drives the document listeners with real `focusin`, `mousedown` and `keydown` events, and
    checks that `willDestroyElement` removes them.
- **Falsified:** each of four mutations failed its own test: no failed-save wrap, no `mousedown` listener, no
  `keyDown` branch, no `keydown` listener.
- **Runs:**
  - QUnit: the 145 modal, Tab-trap and copy-dialog tests pass. `lint:js:ci` reports no new findings.
  - e2e: all 7 pass in Chromium. The two keyboard tests pass in WebKit and Firefox (ad hoc).
- **Found, not from this PR:** the #1552 Try Again test fails in Firefox and WebKit. Cancel is not focused after
  Enter on Try Again. It fails with develop's `modal-dialog.js` too. Not traced: whether this is real for a person
  or comes from how the test holds the lookup (`copy-board.js` `onRetryLookup` focuses Cancel right after starting
  the retry).

## The Try Again e2e test in Firefox and WebKit: a race with the dialog's initial focus (2026-12-18)

The #1552 Try Again test failed in Firefox and WebKit (found while reviewing #1595). It is a test problem, not an
app bug.

- **Cause, traced with focus and `focus()` logging:** `modal-dialog.js` `didRender` focuses the dialog's first
  control (the X) 100 ms after the dialog opens. The test opened the dialog, picked the communicator, got the
  failure and pressed Enter on Try Again in less than that, so the timer fired in the middle of the test:
  - Chrome: it fired about 20 ms after Try Again had moved focus to Cancel. The test passed only because it checked
    Cancel in that gap.
  - Firefox: it fired just before Enter, so Enter pressed the X and closed the dialog.
  - It was the same dialog throughout (same X element, `already_opened` stayed true); nothing was rebuilt.
- **Real users:** not affected. With a 1 s pause after opening, focus ends on Cancel in Chromium, Firefox and WebKit,
  every run. A person cannot act within 100 ms of the dialog appearing.
- **The same race weakened the Tab tests.** Focus put back on X by the timer is inside the dialog, so a Tab test could
  pass without its fix.
- **Fix:** `openFromMoreMenu` in `e2e/copy-dialog-premium.spec.js` now waits until the dialog's first control has
  focus, as a person always does.
- **Runs:**
  - Chromium (the committed project): 14 of 14 with `--repeat-each=2`.
  - Firefox (ad hoc): 7 of 7, including Try Again.
  - WebKit (ad hoc): 6 of 7.
- **The WebKit failure is not from this change.** The waiting-state test ("... and Tab stays in the dialog") fails the
  same way with develop's spec. Playwright's WebKit uses Safari's default keyboard setting, so Tab stops only on text
  fields, not on buttons or links (a plain-page check: Chromium goes X, field, link, Cancel, next button; WebKit goes
  field, body, field). The 25 Tabs from Cancel therefore leave the dialog. Safari users who navigate by keyboard turn
  on "Press Tab to highlight each item" (or use Option+Tab), which makes buttons Tab stops. No change made; the
  committed project is Chrome only.
