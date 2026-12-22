# 2026-12-21: installed app sign-in page, logo, card position and background

Branch `traci/fix/app-signin-layout`. Found on an iPhone 18 Pro Max running the develop app against dev.lingolinq.com.

## What Traci asked for

1. Hide the LingoLinq logo that sat by itself above the sign-in card.
2. Move the card up to eye level.
3. Paint the website sign-in page's background behind the card, for depth.

## Findings

- **The logo was deliberate.** #1490 added `showOwnLogo` (`controllers/index.js`) after a review found the
  app's signed-out sign-in page had no logo, because the navbar hides its brand when `installed_app`
  (`components/app-navbar.hbs:9`). The card heading already says "Sign in to LingoLinq", so the logo is redundant.
- **On a phone the form comes from `#login_overlay`**, not the fallback: `services/app-state.js:442` sets
  `login_modal` when signed out, `mobile` and `browserless`. The overlay's logo was unconditional, so both
  copies needed the change. The overlay renders only there, so its CSS does not reach the website.
- **The iOS app is also `no_linky`** (`services/app-state.js:245`), which on its own turned `showOwnLogo` on.
  `installed_app` is checked first.
- **`#login_overlay` reaches 500px past each screen edge** (`top/bottom: -500px`, `padding: 530px`). A
  background on it is laid out over a box about 1,950px tall, so the page wash landed mostly off-screen and
  the first device build looked flat. The wash sits on its own fixed, viewport-sized layer
  (`.login-overlay-wash`, z-index -1) instead.
- **The wash already had a mixin** (`md-page-wash`), defined at app.scss ~38600, after the overlay rule. It moved
  to `_variables.scss` with an `$important` flag (default true, so its four existing uses compile unchanged).

## Change

- `controllers/index.js`: `showOwnLogo` is false in the installed app.
- `templates/index.hbs`: the overlay's logo shows only outside the installed app; the overlay gets the wash layer.
- `styles/app.scss`: `#login_overlay` adds the status-bar inset to its top padding and splits the free space 1:3
  above and below with `::before`/`::after` spacers instead of `justify-content: center`. A card taller than the
  screen now overflows downward only (before, both ends were cut off).
- `styles/_variables.scss`: `md-page-wash` moved here, with `$important`.

## Verification

- The logo test (`index-landing-page-installed-app-test.js`) was changed with Traci's approval to expect no logo in the
  installed app, plus an iOS `no_linky` case. It failed before the fix (6 pass, 1 fail) and passes after (7 of 7).
- Compiled CSS diffed against the build before the background change: only the overlay rules and one comment changed;
  the existing `md-page-wash` uses are byte-identical.
- iPhone 18 Pro Max, upright, after each step: logo gone; card top from about 25% to about 19% of the screen; the
  wash visible around the card. Traci approved the look.
- eslint and template lint clean on the changed files. `lint:js:ci` locally reports 20 `no-orphaned-action` findings,
  all in files this change does not touch (the symlinked `node_modules` false positive).

## Not covered

- **Sideways on a phone** the card is taller than the screen and its bottom (the Google button) cannot be reached:
  the overlay does not scroll and `login-form.js:150` sets `overflow: hidden` on html and body. Pre-existing.
- Not checked on Android, an iPad, or a home-screen web app (the overlay's other user).
