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

- Modern view's page gutters (unchanged). The card changes in app.scss (12px setting and header
  inset, Edit Profile's side padding and stacked labels) are not view-scoped, so Modern gets them
  too; measured 2026-12-29, see below.
- Tablets and wider phones above 767 (unchanged).

## Local adversary review (2026-12-29, /adversary-review-local, one slice; not the canonical /adversary-review)

No Critical or High. Each finding checked against the code:

1. Medium, CONFIRMED: `.md-pref-box .form-group` (<=767) and the `.md-edit-profile__form` change
   (<=640) in app.scss have no `body.ll-view-basic` prefix, so they also change Modern's Settings and
   Profile on a phone. The "Modern view (unchanged)" line above is false for those two rules.
2. Low, CONFIRMED reach, PLAUSIBLE look: Reports (`templates/user/stats.hbs:5`, rail a direct child of
   its own `.md-shell`) is matched by the workspace/main zeroing, which beats Focused's deliberate
   16px sides on `.md-shell--reports-view > .md-workspace` (`_focused-view.scss:409-410`). Reports
   was not measured.
3. Low, CONFIRMED: card headers keep 20px sides (`app.scss`, `.md-pref-box__header` padding
   14px 20px) while settings move to 12px, so each card's header and rows no longer line up.
4. Low, CONFIRMED: the empty `<span class="col-sm-3 control-label">` above the password field
   (`templates/user/edit.hbs:70`) now always takes its own line on Profile at 582-640px.
5. Low, CONFIRMED: the gutter jumps from 8 at 767px to 60 at 768px (it was 54 to 60).
6. Low, PLAUSIBLE: with main and workspace side padding at 0, the `overflow-x: clip` on them at <=1024
   (`app.scss` ~57356) cuts card side shadows and any outward focus ring at the content edge.
7. Pre-existing, PLAUSIBLE: the Logging explainer's inline negative margin
   (`templates/user/preferences.hbs:619`) starts it outside its card on a phone.

### Findings checked against the running app (2026-12-29, WebKit, Basic and Modern, Gentle and Focused)

- 1 (Modern): real, but only the doc is wrong. Modern at 440: cards at 32, settings 12 inside (was 20),
  Profile's cards line up with the page heading and Settings menu, no horizontal scroll. Nothing to
  change in code; the "Modern unchanged" line needs correcting.
- 3 (header vs settings): real and seen on every card, both views. The header's collapse button
  starts at 29 while the labels start at 21 (card at 8, so 20+1 against 12+1). Before, they lined up
  (20 against 21). Fixed 2026-12-29: the header joins the same <=767 rule as the settings (12px
  sides); measured after, header and settings start at 21 in Basic and 45 in Modern.
- 4 (empty label on Profile): only after tapping "change password". The empty span is 8px tall, and
  the new-password field sits 34px below the current-password field at both 440 and 600. No visible
  defect; no fix needed.
- 2 (Reports): card at 8 like the other account pages, no horizontal scroll, layout intact. Focused's
  16px rule loses to this one at any layout, so the result is the same there. Fits the request; no fix.
- 5 (767/768 jump): the normal result of a breakpoint; widths above 767 were left alone on purpose.
- 6 (clip): settings, inputs and their focus rings sit inside the cards' 12px padding, so no ring
  reaches the clip line; card shadows show no visible cut. No fix.
- 7: pre-existing, not this PR.
