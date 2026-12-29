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
- Empty row: waiting on Traci (see Facts).

## Progress
