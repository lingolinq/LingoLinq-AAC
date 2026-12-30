# Picker section labels fail contrast; empty-row message in listboxes (2026-12-29)

Branch `traci/fix/picker-divider-contrast-empty-row`, from develop 19fcce610 (has #1672, 633d21490).

## Ask
From the adversarial necessity check of #1672's two follow-up drafts (Traci, 2026-12-29):
1. BoundSelect section labels (`.bound-select__divider`) fail WCAG 1.4.3 contrast.
2. The empty-state row inside a picker listbox fails axe `aria-required-children`.
Traci asked for one PR with both, red tests first.

## Learnings read
- 2026-09 "contrast on a layered gradient must be MEASURED": measure the rendered page, not the SCSS; recession
  belongs to size and weight, not lower contrast.
- "role=option inside li role=presentation inside listbox is valid" (require-context-role skips presentation).
- "BoundSelect search typing is killed by ctrlAction preventDefault" (keydown handlers on the list).

## Facts
- CONFIRMED (dev, 2026-12-29, `~/lingolinq-handoff/2026-12-29-divider-contrast/measure.log`): Preferences, Device
  Layout, Button Text Style picker, label "SYSTEM FONTS": color `rgba(27, 54, 93, 0.5)` painted rgb(141,155,174) on
  the list's white, 12px bold uppercase, **2.84:1**. AA needs 4.5:1 (bold counts as large only from about 18.7px).
- CONFIRMED: the rule is `.bound-select__divider` in `app/frontend/app/styles/app.scss` (12px, `rgba($la-navy, 0.50)`).
  Labeled dividers: `controllers/user/preferences.js` (fonts "System Fonts"; sidebar actions "Actions",
  "Actions with settings"). Board font pickers (`create-board-new.js`, `user/board-detail.js`) use unlabeled dividers.
- CONFIRMED: `$brand-slate-gray` (#6B7280) is 4.83:1 on white; an existing muted-text token.
- CONFIRMED (axe-core 4.14.1, minimal pages): an empty row as `li role="presentation"` with text inside a listbox
  fails `aria-required-children`; a disabled option passes. BUT a listbox that holds the search input or the pager
  buttons fails the same rule whatever the empty row is ("children which are not allowed: input / button"). So the
  disabled-option change helps only non-searchable, non-paged empty lists. Decision needed from Traci before that part.

## Plan
- Divider: red test (rendered contrast >= 4.5 and size >= 14px), then edit `.bound-select__divider` in place:
  `$brand-slate-gray`, `$aac-font-size-xs`.
- Empty row: Traci chose option 1 (2026-12-29, after a one-page comparison on dev): section label only, plus the copy fix.
  The empty-row role and the search box and pager inside the listbox go in the PR body as one follow-up draft.
- Copy fix (found while taking the option screenshots on dev): a searchable BoundSelect said "No options available"
  when a search found nothing. Match ModernSelect: `{{#if this.searchQuery}}` shows "No matches for your search",
  reusing `modern_select_no_matches` (translated in all 19 locales; ModernSelect already reuses
  `bound_select_no_options`, so cross-component key reuse is the existing pattern).

## Progress
- Red: `bound-select section label` fails on develop's rule, "contrast 2.84:1" (the same figure as dev).
- Fix: `.bound-select__divider` edited in place, `$brand-slate-gray` and `$aac-font-size-xs`; bold, uppercase and
  spacing kept, so the label still recedes by size and weight, not by contrast.
- Green: the new test 1/1 (normal and `timingStrict=1`); filters `bound-select` 28/28, `BoundSelect` 2/2,
  `empty-row text size` 2/2, `mut as an invoked` 6/6.
- Mutants: the old color alone fails it ("contrast 2.84:1"); 12px alone fails it ("size 12px").
- Setup note: `npm ci` in a fresh worktree fails building `sqlite3` (native); `npm ci --ignore-scripts` is enough
  for the Ember test build.
- Copy fix red: `bound-select empty message` test 1 fails on develop's template (it always says "No options
  available"); test 2 (no search) passes. Green: 2/2 (normal and `timingStrict=1`); filters `bound-select` 30/30,
  `BoundSelect` 2/2, `empty-row text size` 2/2, `mut as an invoked` 6/6, `create-board-new language picker` 4/4.
  Mutant `{{#if true}}` (always the search message) fails only test 2. template-lint clean.
- Adversarial pass on d599026c5: ship. Two Low doc items, both fixed: this log lacked the copy-fix runs; the lesson's
  second sentence repeated the 2026-09 "contrast must be MEASURED" entry, so it was dropped. Its follow-up note:
  neither picker has a live region, so a screen reader hears nothing when a search empties the list.
