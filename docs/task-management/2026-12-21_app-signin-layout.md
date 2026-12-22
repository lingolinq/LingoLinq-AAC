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

## Added: no flash between Sign In and the home page

Traci saw the screen jump and then "flash" after signing in on the iPhone.

- **The jump:** the installed app reloads after sign-in (`components/login-form.js` login_success, `location.reload()`),
  so the signed-in account's offline database opens (`utils/capabilities.js` setup_database, named from
  `auth_settings.user_name` in `services/stashes.js` get_db_id). The mobile shell's start-up screen was a plain
  "Loading LingoLinq..." heading. Fixed in lingolinq_mobile (its packager copies this repo's served start-up screen).
- **The flash, measured** with a temporary layer logger on the device (every 30 ms, not committed): the pre-reload
  card (dim, 236 ms), then the start-up skeleton (light, about 80 ms), cross-fading into `templates/index-loading.hbs`
  (`.ll-premium-progress`, dim, about 500 ms), then the home page. Three backdrop swaps in under a second.
- **Fix:** both start-up shells (`app/views/boards/index.html.erb`, `app/frontend/app/index.html`) put the same dim,
  blurred layer under their card (`#loading_box::after`), except when anonymous, where there is no card. After
  the fix the same log shows the same layers, all on the dim backdrop; Traci confirmed no flash.
- Not tested: the website's sign-in (it has the same three layers, so it very likely flashed too, but that was
  not measured).

## Added: Sign In button width and the header over the start-up screen

Found in iPhone screen recordings read frame by frame (60 fps, a Swift AVFoundation reader; no ffmpeg on this Mac).

- **Button width:** `.login-btn` is `width: auto`, and the submit button's label changes with the form's state
  ("Initializing..." after a sign-out reload, then "Sign In", then "Signing In..."), so it jumped wider and back.
  `login-btn--submit` gets `min-width: 9.5em` (about 152px; the three labels measure up to about 141px).
  "Success! One Moment..." (236px) still widens it, under the pre-reload card.
- **Light strip:** the app's fixed header (z-index 100, or 1000 with the page footer) drew over the start-up screen
  (z-index 1). `#loading_box` is now z-index 1001 in both shells, still below `#login_overlay` (9999) and
  `.ll-premium-progress` (10054).
- **Tried and reverted:** a fade-out for `index-loading.hbs` (a `fade-out-on-remove` modifier). On the phone it let the
  home page show through a dissolving card and Traci judged it worse; removed before commit.
- **Still open:** sign-out. The app's native cover (lingolinq_mobile) holds a snapshot of the home page, so its fade
  blends the home page with the sign-in page. The fix is a dim "Signing you out…" card before the sign-out reload.
