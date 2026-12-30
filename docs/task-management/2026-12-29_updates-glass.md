# 2026-12-29: Updates cards on the glass, and notification links that wrap

## Ask

After #1667 put the Basic (Focused) communicator cards and Boards panel on glass, the Updates tab's
cards still wore the older light panel, so the two tabs no longer matched. Move them to the glass.
While checking on a 320px phone, the board paths in Notifications were cut off at the card's edge:
fix that too.

## What was found

- The Updates cards (`.ch-card--list`, `.ch-card--install`) were the only callers of
  `ch-focused-light-panel` in `_focused-view.scss`. Switching them to `ch-focused-glass-panel` left
  the mixin and its two colour tokens unused, so they were removed.
- The cut-off links come from `components/user-notification.hbs`: each notification's grey date line
  had an inline `white-space: nowrap; overflow: hidden`, which clipped anything past one line with no
  ellipsis. Develop's original styles clip the same way (measured on an iPhone SE profile: link right
  edge 480px in a 298px card), so it predates the glass.
- `<UserNotification>` renders only in `dashboard/classic-view.hbs` (grep at this branch), although
  two older stylesheet comments say it renders on other surfaces too.

## Change

- `_focused-view.scss`: `.ch-card--list, .ch-card--install` include `ch-focused-glass-panel($hover:
  false)`; the light-panel mixin and tokens are gone; comments updated.
- `user-notification.hbs`: the six date lines use `overflow-wrap: break-word` in place of
  `white-space: nowrap; overflow: hidden`. The inline `style` stays so the Updates cards' existing
  `.ch-notes span[style]` colour rules still apply.

## Verified

- Contrast on the glass, sampled from rendered pixels (text hidden, lowest ratio under each text box),
  1280px Chromium and iPhone SE WebKit, measured after the wrap fix: 10.7 to 16.9:1 for all text and
  links on the cards, against 4.5:1. The "No sessions currently available" line reads 6.8:1 at its
  lowest, and that low point is the grey "?" button inside the line, not the glass.
- iPhone SE and Moto G4 profiles: every notification link ends inside the card, no sideways scroll,
  date lines keep the re-coloured ink (`#0F172A`).
- `npx ember test --filter "classic-view"`: 40 pass, 0 fail. `ember-template-lint` clean on the
  changed template.

## Not done

- The "Try the App" card (`.ch-card--install`) shows only when `device.needs_install_reminder` is
  true, which a desktop browser profile does not set; it takes the same rule but was not seen.
- No real-device check.
