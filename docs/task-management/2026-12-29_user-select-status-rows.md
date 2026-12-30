# 2026-12-29: the user picker's Loading and Error rows are plain text, not links

Follow-up from #1652's body (issue draft "User picker status rows are links that do nothing", never filed).
Branch `traci/fix/user-select-status-rows` from develop 5928899b0.

## Decision (Traci, 2026-12-29)
Fix the two rows. Traci approved rewriting the three tests that found them as `<a href="#">` links.

## Facts (CONFIRMED at 5928899b0)
- `app/frontend/app/components/user-select.hbs:65-68`: "Loading Users..." and "Error Loading Users" are
  `<li><a href="#" {{on "click" this.stopHashLink}}>`. Screen readers announce them as links, and keyboard users can
  tab onto them, but they do nothing.
- The same menu's "No users available" row is non-interactive: `li.dropdown-empty role="presentation"` with
  `span.dropdown-empty__inner` / `span.dropdown-empty__text` (styled in `app/styles/app.scss`, the shared
  empty-state rules).
- `stopHashLink` (`components/user-select.js:17`, import at `:295`) is used only by those two rows.
- `.eslint-todo` pins `user-select.js` rows at lines 75 and 151, so the JS edit must not move lines above them;
  `.lint-todo` has no `user-select.hbs` rows.
- Tests that change (Traci's OK): in `tests/integration/components/user-select-hash-links-test.js`, the Loading
  click test, the failed-load test and the Error click test find the rows as `a[href="#"]`.

## Plan
1. Rewrite the three tests: find the rows by text; the two click tests become "shown as plain text: not a link,
   not tabbable". Red on develop.
2. Template: both rows use the `dropdown-empty` pattern. JS: drop `stopHashLink` and its import, line-neutral.
3. Mutants, lint, one build, filtered test runs.

## Progress
- Tests rewritten (c015794cd). On develop's template: the two plain-text tests fail, the failed-load and
  success-load tests pass.
- Fix: both rows are `li.dropdown-empty role="presentation"` with the menu's empty-row spans (the info icon is
  left out: it marks an empty list). `stopHashLink` and its import removed from `user-select.js`, line-neutral
  above the `.eslint-todo` rows (75, 151), which still match.
- With the fix: 4/4 in normal and `timingStrict=1` runs; `Integration | mut as an invoked @action` 6/6,
  `Unit | Utility | user_filter` 5/5.
- Mutants (one build): Loading row without `role="presentation"` fails only the loading test; Error row wrapped
  in `<a href="#">` again fails only the error test.
- `lint:js:ci`: nothing in the touched files; the 18 findings are the known worktree `no-orphaned-action` false
  positives in untouched files. `ember-template-lint` on the template: clean.
- The test module is renamed from `user-select href="#" status rows` to `user-select status rows`, since the rows
  are no longer links (Traci's OK, 2026-12-29).
- Adversarial review of the fix (49b4b904a): ship. Its findings, checked by a second adversarial pass (headless
  Chromium, Bootstrap 3.4.1, axe-core 4.14.1) together with the drafted fixes, and applied with Traci's OK:
  - Keyboard reach: Bootstrap's arrow keys and Tab only land on links, so the plain-text rows are unreachable by
    focus. Fix: the Other User toggle has `aria-describedby="<elementId>-status"` while loading or after a failed load.
  - `role="presentation"` on an `li` under a `ul` fails axe `list` (ARIA in HTML, W3C Recommendation 2026-08-11):
    dropped.
  - `.dropdown-empty` made the text 13px italic, below the 14px AAC floor: the rows use a new `.user-select-status`
    rule (padding like the link rows, the menu's 18px inherited) instead.
  - The plain-text test now checks the row itself and roles: `role` must be null and nothing interactive, the row
    included.
- Results: 7/7 in normal and `timingStrict=1` runs; `mut as an invoked @action` 6/6, `user_filter` 5/5. Mutants:
  `tabindex="0"` on the loading row and `role="link"` on the error row fail exactly the two plain-text tests; no
  `aria-describedby` (develop's state) fails exactly the two description tests.
- Follow-ups, first listed in the PR body, then checked by an adversarial pass (Traci: fold in the real ones):
  - The shared empty-row rule (`.bound-select__empty`, `.modern-select__empty`, `.dropdown-empty`) was 13px in
    every real context, below `$aac-font-size-xs`: folded in, edited in place to the token (14px). Tests:
    `tests/integration/components/empty-row-text-size-test.js` (BoundSelect, ModernSelect) and a size test for the
    status rows.
  - "`role="presentation"` on `li` across the app" was wrong as drafted: of 114, 113 sit under `role="menu"`,
    `tablist` or `listbox` lists, where it is correct. The one wrong one, user-select's "No users available" row
    under a plain `ul`, is removed (that row is never shown: the menu hides when the list is empty). The lesson's
    rule is corrected to say "under a `ul` that has no role".
  - Not folded in, listed in the PR body instead: three more sub-floor sizes in the same block (search input 13px,
    divider 12px, the deliberate `--short` trigger 13px), and empty listboxes failing `aria-required-children`
    (about 180 call sites, needs its own decision).
- Lessons: `learnings-archive/2026-12/2026-12-29_plain-text-dropdown-rows-need-a-described-toggle.md` and
  `2026-12-29_communicator-test-account-picks-me.md`.
- Final adversarial pass (c63436e43): ship. Its Low finding: the status-row size test only checked `>= 14`, so the
  shared italic style could come back unnoticed. With Traci's OK the test now asserts the menu's size and upright
  text: 8/8 in normal and `timingStrict=1` runs; the mutant `dropdown-empty` back on the loading row fails only it.
  Its "104/103" count was a miscount: recounted, 114 at develop with template comments stripped (115 with them),
  113 at head. Lessons fixed: one repo-root citation each; the role count is the branch's.
