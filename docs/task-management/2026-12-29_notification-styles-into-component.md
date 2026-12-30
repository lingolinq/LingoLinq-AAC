# 2026-12-29: notification date-line styles move into the component

## Ask

Move the two `!important` overrides on `<UserNotification>`'s date lines into the component, and prove
with before/after screenshots that nothing changes on screen.

## What was found

- `components/user-notification.hbs` wrote an inline `style="color: #888; font-size: 14px;
  overflow-wrap: break-word; display: block;"` on six date lines. Two rules beat its colour with
  `!important`: `.ch-card--list .ch-notes span[style]` in `_classic-home.scss` (Gentle, navy at 0.80)
  and the same under `body.ll-layout-focused` in `_focused-view.scss` (Focused, `#0F172A`).
- The component has one caller, `dashboard/classic-view.hbs`, inside the Notifications card, so the
  inline `#888` never showed anywhere: one of the two overrides always painted over it.
- `span[style]` also matched the `<span style='font-size: 14px;'>` around the "history" link. That span
  holds only the link, whose colour comes from the cards' `a` rules, so its own colour never shows.

## Change

- The six date lines carry `class="user-notification__meta"` and no inline style.
- `_classic-home.scss` defines `.user-notification__meta` (block, 14px, `overflow-wrap: break-word`,
  navy at 0.80, the colour Gentle already painted). The Gentle `!important` rule is removed.
- `_focused-view.scss` re-inks `.user-notification__meta` to `$ch-focused-ink-on-tint` inside the
  existing `body.ll-layout-focused .ch-card--list, .ch-card--install` block. It wins on specificity
  (0,3,1 against 0,1,0), with no `!important`.

## Verified

- Screenshots of the Notifications card with all six notification types (three real, five more
  injected client-side and never saved), in Focused and Gentle (body class toggled), at 1280px
  (Chromium) and 320px (iPhone SE, WebKit, viewport made tall so the whole card is in view). Taken on
  develop's styles, then on this branch: `magick compare -metric AE` reports 0 differing pixels in all
  four pairs.
- Computed styles of every date line (colour, size, display, wrapping, box size) are identical before
  and after. The only computed difference is the "history" span's own colour, which is invisible (the
  pixel diff is 0).
- `npx ember test --filter "classic-view"`: 40 pass, 0 fail. `ember-template-lint` clean.
