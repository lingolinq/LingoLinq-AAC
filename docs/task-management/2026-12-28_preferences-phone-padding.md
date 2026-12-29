# Account pages on a phone: less side padding (2026-12-28)

Request (Traci): "the general preferences page on a small screen needs to have less right and left
padding on the page, it should be very little. fix it and update it on my device".
Her answers: scope "All account pages"; card inset "About 12 pt".

## Measured before (440pt wide: iPhone 18 Pro Max, and Playwright WebKit at 440x956)

Basic view, General Preferences. Three layers stacked before any card began, 54pt a side:

| Layer | Padding a side | Rule |
|---|---|---|
| `.md-shell:has(> .ch-rail--account)` | 22 | `_classic-home.scss`, <=767 |
| `.md-shell--user > .md-workspace` | 16 | `app.scss`, <=1200 |
| `.md-main` (`.md-main--user`) | 16 | `app.scss`, base |

Then each setting sat 21pt inside its card (`.md-pref-box .form-group` 20px plus the 1px border;
`.form-horizontal .form-group`'s -15px margin and the column's 15px padding cancel).

## Change

- `_classic-home.scss`: the <=767 shell padding goes from 22 to 8 (edited in place). Workspace and
  main sides go to 0 in the same block, scoped to the Basic account layout, the same way the rules
  just above it already zero their top padding.
- `app.scss`: `.md-pref-box .form-group` gets 12px sides at <=767, next to its base rule.
- `app.scss`, Edit Profile at <=640: the form's 18px side padding goes (the form is no longer a
  card, so it only pushed its cards in). With the extra width, label (180) + gap (16) + field
  (min 200) fit on one line and squeezed the fields, so labels now stack above their fields, as on
  General Preferences.

Why scoped rather than editing the shared `app.scss` rules: those two also govern Modern's user
shell and every `.md-main`. Modern was not measured, and zeroing them there without the Basic
shell's new 8px could put cards flush against the screen edge.

## Measured after

- WebKit at 440: card edge at 8, a setting 13 inside its card (12 + 1px border). Account and Edit
  Profile also at 8, no horizontal scroll (scrollWidth 440).
- On the iPhone (test app, Focused layout, which is what the phone uses): an on-device probe showed
  shell 8px, workspace 0, main 0; a screenshot showed the cards about 8pt from the edge and settings
  about 12pt inside them.

## Not covered

- Modern view's account pages (unchanged).
- Tablets and wider phones above 767 (unchanged).
