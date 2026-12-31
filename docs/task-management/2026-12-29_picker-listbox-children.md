# Picker listboxes hold only options (#1684) (2026-12-29)

Branch `traci/fix/picker-listbox-children`, from develop a9b186db1 (has #1679).

## Ask
Traci, 2026-12-29: "carefully start the work on 1684". #1684: BoundSelect and ModernSelect put the search input,
the pager buttons and the empty-state row inside `role="listbox"`, so axe `aria-required-children` fails; there is
no live region for an emptied search.

## Learnings read
- 2026-12-29 lesson (this issue's own): a listbox holding its search box or pager fails axe whatever the empty row is.
- "BoundSelect search typing is killed by ctrlAction preventDefault": list and search keydown stay plain handlers.
- "role=option inside li role=presentation inside listbox is valid" (require-context-role).
- "`require-context-role`: display:contents row wrapper" (and why display:contents on a semantic element is risky
  for a11y in older WebKit, so it is not used here).
- 2026-09 "contrast must be MEASURED" (any surface change re-measured).

## Facts (CONFIRMED unless marked)
- BoundSelect (`app/frontend/app/components/bound-select.hbs:13-70`): `ul.bound-select__list role="listbox"` is
  BOTH the popup (positioned, scrolled, measured) and the listbox. Inside it: `li.bound-select__search
  role="presentation"` with the input (:15-17), `li.bound-select__pager` prev/next with buttons (:23-27, :64-68),
  options, `li.bound-select__divider role="presentation"` (:32), `li.bound-select__empty role="presentation"` (:52).
- The popup role of `.bound-select__list` is load-bearing:
  - JS: `_focusInitialControl` finds the search input inside it (`bound-select.js:213-217`); `option_keydown` uses
    `target.closest('.bound-select__list')` to collect options (:378-380); `_measurePlacement` measures its
    `scrollHeight` and `maxHeight` (:273-276).
  - CSS: base rule (`app.scss` `.bound-select__list`: absolute, z-index, padding, background, border, shadow,
    max-height 320, overflow-y auto), `--up`, `--grid` (display:grid on the popup; options are grid items; search,
    divider, empty and pager span `1 / -1`), `--paged` (no max-height, no scroll), plus about 15 contextual
    overrides (`.modal`, `.md-pref-box`, `.md-goal-badge-editor`, ...).
  - No CSS uses a child combinator or `ul.` on these lists (grep 2026-12-29).
- ModernSelect (`app/frontend/app/components/modern-select.hbs:14-90`): same shape, `ul.modern-select__list
  role="listbox"` is popup and listbox; `li.modern-select__search-row role="none"` is sticky at the top of the
  scrolling popup (`app.scss` `.modern-select__search-row`). Group headings are already
  `role="option" aria-disabled="true"` (:58), with class-based keyboard handling, which is the in-repo precedent.
  `option_keydown` uses `target.parentElement` as the list (`modern-select.js:244`), so options must stay direct
  children of the listbox.
- Tests find the search input and pager buttons by class (`bound-select-paging-test.js`,
  `bound-select-search-template-test.js`, `bound-select-empty-message-test.js`); one asserts
  `.bound-select__list` exists while open (`bound-select-paging-test.js:113`). No test reads `role="listbox"`.
- CORRECTED after the proposal review: eye-gaze DOES reach in. `app/frontend/app/utils/raw_events.js:218-226` and
  `:2709-2721` treat any `[role="option"]` in board-detail chrome (outside modals) as a tap or dwell target, and
  check `.disabled` (a property an `li` never has), not `aria-disabled`. So a disabled-option empty row would be a
  dwell target there (ModernSelect group headings already are).
- Call sites: 160 BoundSelect, 30 ModernSelect; `@paged` only in `templates/register.hbs` (year picker, grid).
- No axe in the frontend (no `axe-core` or `ember-a11y-testing` in `package.json`). Adding one is a shared-config
  change (ask first), so the red tests assert the rule's structure in the DOM, and real axe-core 4.14.1 is run on the
  rendered markup outside the suite.

## Candidates
- **A (preferred): the popup stays `.bound-select__list` / `.modern-select__list`, now a `div`; a new inner
  `ul.bound-select__options` / `ul.modern-select__options` carries `role="listbox"` and holds only options,
  dividers (presentation) and the empty row (as a disabled option).** Search and pager become `div`s with their
  current classes, outside the inner list, inside the popup. Keeps every positioning, scroll, flip and contextual
  override on the same element, the sticky search row, and every class the JS and tests use. Grid moves from the
  popup to the inner list (BoundSelect grid only). The click and keydown handlers stay on the popup.
- **B: new popup wrapper with a new class; the existing `ul` stays the listbox.** Every positioning rule and the
  ~15 contextual overrides would have to move to the new class. Rejected: much larger CSS diff, easy to miss one.
- **C: keep the DOM; `aria-owns` from a separate `role="listbox"`.** Needs ids on every option, weak WebKit support,
  and the input still sits inside a list in the DOM. Rejected.
- **D: `display: contents` on an inner listbox, to keep the grid on the popup.** Older WebKit dropped the role of
  `display: contents` elements (the iOS app runs in WKWebView). Rejected.

## Plan (candidate A), pending the proposal review
- Empty row: `role="option" aria-disabled="true" aria-selected="false"`, no tabindex, keeps `.bound-select__empty`
  (not `__option`), so `option_keydown` and `search_keydown` never land on it.
- Live region: a visually hidden `role="status"` inside the popup, outside the listbox, whose text is the empty
  message only when a search emptied the list, otherwise empty.
- Red tests first (structure, live region, layout parity for grid and paged), then the change, then mutants.

## Progress

## Proposal review (adversary, 809f4bfff): go with A plus changes. Each item re-checked:
- High, CONFIRMED: the new inner `ul` needs `margin:0; padding:0; list-style:none`, or Bootstrap and the browser
  add 40px padding, bullets and a 10px bottom margin on every picker. Parity tests must cover plain and searchable
  lists in both components, not only grid and paged.
- Medium, CONFIRMED: `tests/integration/mut-action-arg-test.js:97` clicks the first `[class*="option"]` whose text
  matches /Beta/; an inner `ul.modern-select__options` would be that element. Name the inner lists `__listbox`.
- Medium: the unnamed listbox also fails axe `aria-input-field-name`, before and after. Different rule (Rule 16):
  acceptance is "aria-required-children passes, no new violations"; naming is a follow-up unless Traci folds it in.
  `aria-labelledby` on the trigger would name it with the current value, so a name needs a per-picker label.
- Low: grid and paged lose the popup's 6px grid gap; split `.bound-select--grid .bound-select__list` in place,
  keep `max-height: 360px` on the popup (`_panelSpaceNeeded` reads it), restore the spacing, drop the dead
  `__search` / `__pager` span selectors.
- Low, CONFIRMED: `.bound-select__divider:first-child` (app.scss:82058) starts matching a leading divider under
  the search row (it loses its top border, which doubled the search row's bottom border). Pin it with a test.
- Live region shape is right (inside the popup, outside the listbox, empty on open, filled when a search empties
  the list). VoiceOver and TalkBack in the app WebViews cannot be checked headless: say so in the PR.
- Alternative raised: when the filtered list is empty, render no listbox at all, only the message and the status
  region. axe-clean, no fake option, no dwell target. Decision for Traci (vs a disabled-option empty row).

## Decisions (Traci, 2026-12-29)
- 1a: when the filtered list is empty, no listbox at all: the popup shows the message, and a polite status region
  says it when a search emptied the list.
- 2b, then (ii): name every picker listbox in this PR. The listbox takes the picker's `<label for>` text or its
  aria label; the 57 pickers with neither (55 BoundSelect, 2 ModernSelect) get a screen-reader label, reusing an
  existing visible text and key where there is one; new strings go to Omer's translation issue (#1525).

## Progress
- Red on develop (a9b186db1): `picker listbox structure` 0/9. Guards `picker listbox layout and keys` 6/6 on
  develop (they pin develop's geometry and keys: options 7px in from the popup, 13px below the search box, grid
  gaps 6px, 8px from the page buttons, ModernSelect 6px below the search row; arrows, Home, End, Escape).
- Component change (both pickers): popup `div.__list` keeps its class and styling; inner `ul.__listbox role=listbox`
  named by `@aria_label` / `@ariaLabel` or the page's `<label for>`; search row and pager are `div`s in the popup; an
  empty result is `div.__empty` with no listbox; `sr-only role=status` speaks "No matches for your search" only when a
  search emptied the list. BoundSelect trigger gets `aria-label` "label, value" only when `@aria_label` is set. New JS
  is appended at the end of both files; every eslint finding is still on its `.eslint-todo` row. template-lint clean.
- Green: structure 9/9 and guards 6/6 (normal and `timingStrict=1`); `Contact page Clear` 5/5, `button-settings Tool
  row` 2/2, `create-board-new language picker` 4/4, `empty-row text size` 2/2, `batch-recording attaches` 40/40,
  `mut as an invoked` 6/6, `modern-select accessible name` 3/3, `hash-link` 4/4; `bound-select` 29/30.
- The one red: `tests/integration/bound-select-paging-test.js:58-59` asserts each page button's `li` has
  `role="presentation"` (so a screen reader walking the listbox does not hear them as options). The buttons are now
  outside the listbox, a `div`. The spec it encodes changed; rewriting it waits on Traci (Rule 14).
- Labels (176 pickers, all named; scan re-run clean, only user-select's dynamic id left, and every UserSelect caller
  that renders a picker has a `<label for>`):
  - Where a visible `<label>` sat beside the picker with a `for` pointing at nothing, or no `for`, it now points at the
    picker (no new string): button-settings (Tool, Account, Group, Audio Delay, Action, Feature, Toggle x2, Block,
    Source, Random, Gaze), confirm-org-action and new-user (Preferred Symbols), assign-lesson (Required),
    preferences (Dwell Selection), batch-recording and button-suggestions (the user picker).
  - Elsewhere `@aria_label` / `@ariaLabel`, reusing the visible text's key where one exists.
  - Duplicate ids that would have named a list wrongly: preferences had three pickers with id `scanning_mode`
    (Scanning Mode, Dwell Type, Dwell Targeting); the last two now use the ids their labels already pointed at
    (`dwell_type`, `dwell_targeting`). The Logging Cutoff picker had id `external_links` (the External Links label
    could attach to it): now `logging_cutoff`, its own label's target. The basic-view voice picker shared `voiceURI`
    and its label pointed at the pitch input: now `voice_uri_basic` for both. Nothing else reads these ids.
  - 10 new strings, added to `en.json` only (precedent #1674; other locales fall back to the English default,
    `utils/i18n.js:447-448`): Birth month, Birth year, Advance duration unit, Sidebar action, Sort order, and the
    badge form's Tracking type, Word type, Time period, Metric, Criteria. Jurisdiction reuses "Organization
    location" (`org_jurisdiction_label`, the same field's label in organization settings).
  - `ruby i18n_generator.rb --generate` was NOT used: it rewrote en.json wholesale (reordered, dropped about 40 keys
    used only from JS). en.json was restored and the keys added by a round-trip-exact edit.
  - template-lint clean on all 21 changed templates (edits are line-neutral); `i18n_key_completeness_spec` and
    `i18n_mixed_quote_desync_spec` pass (3 examples).
- Regression found and fixed: pointing the Tool label at the picker broke `button-settings Tool row` (the test finds the
  row by `label[for="tool"]`, `tests/integration/button-settings-tool-row-test.js:53`). Not edited: the label keeps
  `for="tool"` and the Tool picker gets `@aria_label` "Tool" (same key) instead.
- Final run (all on one build): structure 9/9 and guards 6/6 (normal and `timingStrict=1`); `button-settings` 50/50,
  `BoundSelect` 12/12, `modern-select` 3/3, `batch-recording` 40/40, `Contact page Clear` 5/5, `user-select status
  rows` 8/8, `user/preferences` 18/18, `user/edit` 22/22, and the other touched-template modules (note templates,
  organization reports, language picker, empty-row size, mut, Visual Scenes editor, sidebar-button-settings,
  two-factor, goal chart, new-user, subscription-form, edit-board-details, register, organizations, translation-select,
  hash-link) all green. `bound-select` 29/30: the paging test above, waiting on Traci.
- Mutants, each its own build, each caught by exactly its tests: BoundSelect reset removed (3 layout guards), ModernSelect
  reset removed (its guard), grid gap removed (paged-grid guard), BoundSelect listbox name removed (5 structure tests),
  ModernSelect name removed (2), `role="listbox"` put back on the popup (6), status always speaking (BoundSelect 1,
  ModernSelect 1).
- Real axe-core 4.14.1 on the pickers as the tests render them (17 snapshots, the app's CSS): no
  `aria-required-children`, `list`, `listitem`, `nested-interactive`, `aria-allowed-role` or `aria-required-parent`
  violation anywhere. `aria-input-field-name` fails only on the 4 layout-guard pickers, which have no label on purpose;
  every labeled picker and every no-match state is clean.
- Traci approved (2026-12-29) rewriting the two assertions in `tests/integration/bound-select-paging-test.js` ("a page
  renders only its own items, with a control at each end"): they asserted each page button's `li` had
  `role="presentation"`; they now assert each button is outside any `[role="listbox"]`, the same intent (not heard as an
  option). Line-neutral, so its two `.eslint-todo` rows still match. `bound-select` 30/30, `bound-select paging` 7/7;
  mutant `role="listbox"` back on the popup fails exactly that test.

## Adversarial review of the branch (551d7565a): no Critical/High; one Medium fixed
- Medium, CONFIRMED (Chromium accessibility tree; HTML-AAM names a labeled `<button>` by its label): a `<label for>`
  on a picker trigger replaces its name, so the ~20 triggers whose labels this PR pointed at them were heard as
  "Dwell Type, button" with no choice (before: the choice, no label). The ~104 already-labeled pickers had the same
  gap. Fixed in both components: the trigger's `aria-describedby` points at its own value text ("Dwell Type, button,
  Mouse Dwell"); left off when `@aria_label` / `@ariaLabel` already puts the value in the name. ModernSelect is tagless,
  so its value id comes from `(unique-id)`. Red first: 2 of 3 new tests failed on the previous head; green after
  (structure 12/12; all suites above re-run green on the merged build).
- Low, PLAUSIBLE, follow-up only: clicking a label while its picker is open closes it (capture-phase click-outside)
  and reopens it (the label's click reaches the trigger). Already true for the ~104 labeled pickers.
- Low: the 10 new strings are not yet on Omer's #1525 (ask first); a lesson file now ships with the branch.
- Merged develop (f96f22c92) first: conflicts in `register.hbs` (develop rewrote the form; took theirs and re-applied
  "Birth month" / "Birth year") and `en.json` (kept both additions).

## Second develop merge (2026-12-30): Scot's #1707 / #1709 already name the pickers
- develop (532347e75) added, in both components, `@ariaLabel` (BoundSelect too), `accessibleName` ("label, value"),
  `triggerId` (select id or a guid), and on the list `aria-label={{if ariaLabel}}` else `aria-labelledby={{triggerId}}`,
  pinned by `tests/integration/controls-have-names-test.js` ("an open dropdown list has a name"). Only one call site
  (`eval-jump.hbs`) got a label.
- Resolved onto Scot's API (his merged code wins): kept his `ariaLabel` / `accessibleName` / `triggerId` and his list
  naming, now on the inner `ul.__listbox`; dropped this branch's `@aria_label`, `listboxLabel` and duplicate
  `accessibleName`; kept the structure split, the status region and the value description. All call sites renamed
  `@aria_label` -> `@ariaLabel`; `eval-jump` keeps his "Evaluation section".
- Result: `controls have names` 34/34, every suite above green, eslint gate new=0, template-lint clean. Six of this
  branch's own structure tests fail only because they assert the list's `aria-label` and use `@aria_label`; adapting
  them waits on Traci (Rule 14).
- Traci approved (2026-12-30) adapting this branch's six structure tests to Scot's mechanism: "has a name" accepts a
  name via `aria-labelledby` (read as `controls-have-names-test.js` reads it), name assertions read the resolved name
  (still "Language", "Skin tone", "Organization"), and `@aria_label` -> `@ariaLabel`. Structure 12/12 (normal and
  `timingStrict=1`), `BoundSelect` 14/14, `controls have names` 34/34; mutant with the list's naming attributes
  removed fails 5 structure tests.

## PR #1713 reviews (2026-12-30) and the plan for their findings
- Senior-dev pass (d5a778ea4): Approve with comments, no Critical/High. Its two Mediums do not hold: BoundSelect is
  `tagName: 'span'` (`bound-select.js:19`) so `elementId` is per-instance; no element has id `account` or `group` in
  `button-settings.hbs`, so the retargeted labels unlabel nothing.
- Adversary pass (d5a778ea4): ship, all Low. Merge onto #1707 / #1709 verified; Chromium names and axe clean.
- An adversarial review of the fix plan (Traci asked for one) changed it: the status test covers both components;
  the year-grid guard copies the real call site (searchable, paged, 4 columns, blank row, fixed 300px wrapper); the
  label gap is closed by a NEW test rather than editing existing ones.
- New tests (no existing test changed):
  - "BoundSelect sign-up year grid": 4 columns, 6px gaps, page buttons 12px below the search row and 8px from the
    cells, popup 320px; the values the plan review measured on develop and head. Mutant: cols-4 listbox rule
    removed fails it ("columns":3).
  - "a <label for> still names the trigger of each component". Mutant: trigger ids ignoring the given id fails it.
    Counts (adversary, by run): BoundSelect's id alone fails 2 (this test and "a plain list ... named by its label");
    ModernSelect's alone fails 2; both fail 4 (3 structure tests and "ModernSelect keys"). The earlier "only 1 test
    caught it" was a BoundSelect-only mutant in a built copy; corrected here.
  - "an empty list with no search leaves the status region silent, in both components". Mutant: status speaking for
    any empty list fails it (before, no test caught it).
  - Structure 14/14 and layout 7/7, normal and `timingStrict=1`.
- Lesson file fixed (`@aria_label` -> `@ariaLabel`), 41ddd39a3. The red-team comment's "tests 1, 6 and 11" was
  corrected on the PR: 4 tests pass on current develop.
- Waiting on Traci: make `problems()` fail when no listbox is found (an assertion "clearing the search brings the
  listbox back" passes vacuously today).
- Adversary pass on the new test code (e3056fd90): push. Year guard matches `register.hbs:187` and passes on
  develop; measuring from the search row hides nothing (input-to-button is 21px on develop and head, row-to-button
  12px; the 9px between is pinned by the searchable guard); no false greens; eslint clean, gate new=0. Not a finding:
  nothing pins that the grid drops the blank row (`bound-select.js:119`, unchanged), out of scope.
- Traci approved (2026-12-30) changing `problems()`, after an adversarial review of the proposal (apply as proposed:
  all 7 calls run with a listbox on screen; 14/14 normal and timingStrict with the line). Added one line (report
  "no listbox" when none is found) and a header bullet. The review found the same vacuous gap on ModernSelect (its
  no-match test never clears the search): covered by a NEW test, "ModernSelect: clearing a search that found nothing
  brings the listbox back and silences the status", not by editing the existing one.
- Structure 15/15 (normal and timingStrict), layout 7/7, `controls have names` 34/34. Mutants (structure tests
  only): a searchable picker whose listbox never renders fails 2 structure tests in each component. The red-team pass
  on 8cd79b6fc ran both picker-listbox test files (22 tests). Never renders fails BoundSelect 5 (2 structure, 3
  layout) and ModernSelect 4 (2 structure, 2 layout). Removing `role="listbox"` from a searchable list fails 2
  structure tests in each; without the "no listbox" line, BoundSelect fails 0 and ModernSelect 1. Without the line,
  both BoundSelect tests passed on the never-renders mutant, not one as written earlier. In ModernSelect only the new
  clearing test did: the searchable test's name check fails when no listbox renders.
