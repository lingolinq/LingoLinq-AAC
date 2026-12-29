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
- No util, service, mixin, modifier or helper reaches into these pickers (no scanning or eye-gaze hooks).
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
