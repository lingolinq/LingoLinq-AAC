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
