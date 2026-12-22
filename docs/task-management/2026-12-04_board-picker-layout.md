# 2026-12-04 Board picker layout on small screens, and the board preview window

Branch `traci/fix/board-picker-layout` from `develop` `4fb78681b`. Requested by Traci from the iPhone
test app (staging web code), Modern View, Focused style.

## Requests

1. One background across the whole board picker page (it showed several).
2. The bluish panel outside the Pick Your Home Board card should be transparent.
3. On small screens the card should run to the right edge and fill the space above it.
4. The board preview window should fill the whole page at every width, with no page behind it.
5. The board preview (the board picture) should show on small screens.
6. No horizontal scrolling; content fits the narrow width in a column.

## Causes (each measured in the browser at 440px with Playwright: computed styles and CDP matched rules)

| Symptom | Cause |
|---|---|
| Bluish panel round the card (Focused) | `body.ll-layout-focused .md-shell--board-picker > .md-workspace` painted denim radial blooms (`_focused-view.scss`) |
| Several backgrounds | Three layers: `#within_ember`'s full-viewport mesh for this page, `#content`'s flat `--md-bg` over it (`#within_ember #content:has(.md-shell)`), and the shell's own mesh over that |
| 40px gap on the right | The <=1280 rule's `max-width: calc(100% - 40px)`; the <=1024 "full width" rule dropped the side padding but not the max-width, and there are no auto margins |
| Panel strip above the card | The workspace's 32px top padding is room above `.md-pillnav`, which is `display: none` at <=460px |
| Basic View card missing below 900px (found while reproducing; develop only) | `_classic-home.scss` puts the board picker in the Basic row rule (2026-10-09) but not in the <=900 column rule or the <=767 side-padding rule, so the rail took the row and the workspace was 0px wide |
| Preview window shows page round it | Dialog inset 12px with rounded corners and a shadow; the app-wide `.modal-dialog, .modal-content { border-radius: 18px !important }` also rounds it |
| No board picture on small screens | `board-preview.js` set `include_canvas` to `window.outerWidth > 800` (2017, before the canvas sized itself to its column) |
| Divider runs off the card at <=375px | `.board-picker-page__divider-label` had `flex-shrink: 0` (about 270px on one line) beside two 40px-minimum lines |

## Changes (each in the rule that governs the element; no new overrides)

- `_focused-view.scss`: the workspace-glow rule removed; comment says why.
- `_board_picker.scss` section 0: the shell is `background: transparent` (was `background-attachment: fixed`).
- `app.scss`: `#content`'s `--md-bg` rule skips the board picker, in `:where()` so its weight is unchanged.
- `app.scss`: the <=1024 board-picker workspace rule adds `max-width: 100%`; a <=460 rule sets its top padding to 0.
- `_classic-home.scss`: the board picker added to the <=900 column and <=767 padding lists.
- `app.scss`: the details dialog insets 0, the content box without radius, border or shadow; the app-wide modal rounding rule excludes the two details classes, in `:where()`.
- `board-preview.js` / `.hbs`: the `include_canvas` flag removed; the canvas always renders and the loading phase always waits for it.
- `app.scss`: the divider label shrinks and wraps, centred.

## Verified

- Modern and Basic, each in Gentle and Focused, at 440px: card at x=0, full width in Modern; shell,
  workspace and `#content` transparent; Basic card visible (396px, 22px gutters like the other rail pages).
- Preview window at 440 and 1280: dialog and content at 0,0 and the full viewport; content radius 0;
  canvas drawn at both widths and the loading overlay cleared.
- 440, 375, 320: no element past the viewport and no horizontal scroller, on the page or in the window.
- `ember-template-lint` on the changed template: clean. `npm run lint:js:ci`: no new findings.

## Not verified

- On the device itself: the phone app runs staging's web code, and Safari on the phone would not open
  the dev server over a self-signed certificate (no request reached the server).
- Board cards in the picker locally: none of the 1,487 local public boards carries a category tag, so
  every category shows "None found". The preview window was opened directly through the modal service.
- No QUnit run yet.

## Categories at phone widths (requested after the layout fixes)

- Before: at <=600px the categories were one column of 62px tiles capped at 249px (the <=1024 rail cap),
  half the card empty beside them, pushing the boards most of a screen down.
- Decision: a two-column grid of compact tiles, not a dropdown, so every category stays visible and one tap away.
- Change: the <=1024 rail cap lifts at <=600; a <=600 block makes the list a 2-column grid (52px tiles, 32px icons,
  15px labels); a <=400 block puts the icon above the label, since single long words clipped beside it at 375 and 320.
- Verified (Modern, Focused): 600, 440, 401, 400, 375, 360, 320: no clipped label, no horizontal scroll.
  The 7 local tiles take 232-371px of height, depending on width. Basic View not checked.

## Card 24px higher once the account rail is a dropdown (<=900px, requested)

- Cause of the space: the rail's 20px bottom margin plus the shell's 30px `--ll-nav-clearance`
  (`.ll-appshell.ll-appshell--no-nav`, applied by `.ll-appshell .md-shell`), 50px at 440.
- Change: `_board_picker.scss` <=900 block sets `--ll-nav-clearance: 6px` on the board picker shell.
- Verified card top: 900 326->302, 600 372->348, 440 and 375 248->224; 901 and 1024 unchanged at 198.

## CTA spacing on narrow screens (requested: Create My Own Board up 4px, divider and below up 12px)

- Change: `.board-picker-page__assign` gap is `12px 16px` (the row gap only applies once the buttons stack);
  `.md-card--board-picker .board-picker-page__assign` margin-bottom is 8px less at <=480 (Traci: phone widths
  only; the buttons stack below about 510px, so the whole 12px applies wherever this does).
- Verified: 480 and 375 button gap 16->12, divider 12px higher; 481 (stacked) button gap 12, divider unchanged;
  600 and 900 unchanged.

## Phone navbar: one row, View button beside the menu button (<=767px, every page with the app navbar)

Requested in steps: View right-aligned and 12px, then 16px, higher on its second row; then "we need it to fit":
move whatever sits between the brand and the menu button into the menu and hide it on the navbar.

- Measured first (Modern/Basic x Focused/Gentle, six pages, 767-320): beside the menu button the View button hit
  the Beta feedback tab (Modern, <=440), the tour disc (Modern) and the Settings gear (Gentle, every width).
- Change:
  - `app-navbar-authenticated-inner.hbs/.js`: the drawer gains Settings (under My Account) and "Take a tour"
    (`showDrawerTour`: the disc's own gates, home_tour flag, empty_header, not Classic, not a supporter, and a tour
    for the page via `tourBuilderFor`). "Take a tour" raises `start_home_tour`, the manual signal the Basic home
    page's tour row already uses. Both carry `la-mobile-drawer__link--phone` (shown only <=767).
  - `app.scss`: at <=767 the gear (`#identity .ll-header-settings-btn`) and the navbar Beta tab are hidden; the tour
    disc's hide sits after its `inline-flex !important` rule, beside the <=640 Display Style disc rule (a first
    placement before that rule lost the cascade; caught by measurement).
  - `_view-switcher.scss`: the second-row block is replaced: the button sits in row 1, `margin-left: auto`,
    `margin-right: 54px` (the fixed 42px menu-button box + 12px); it can shrink and its label truncates rather than
    overlap; below 360px it is icon-only. `--ll-navbar-row2` is no longer set (its readers fall back to 0).
  - The menu's phone position and the switch's `position: static` now start at 767, not 766 (the navbar row they
    anchor to is positioned at <=767; at exactly 767 the menu opened at the row's left edge over the bar).
- Verified: all four view/style combinations x board picker, dashboard, boards, search, reports, settings x
  767, 600, 440, 375, 360, 359, 320: no overlap, 12px from the menu button, full label down to 360, icon below,
  bar 70px. The drawer shows Settings, and on the board picker Take a tour, at <=767 only; Take a tour starts the
  board picker tour; Settings opens /example/preferences. Gear and tab still shown at 768. Lint clean; QUnit
  board-preview (5), view-switcher (22), display-style disc (3), board-picker (40) pass.
- Not fixed, already in develop: at 768 on the board picker and search (Modern) the View button and the Beta tab
  overlap (View 239-333, tab 313-454). No test covers the new drawer entries.

## Menu (hamburger drawer) sections in alphabetical order (requested)

- `app-navbar-authenticated-inner.hbs`: both sections sorted by English label (Create a New Board ... Settings;
  Beta feedback, Database, Display Design, Help, Language, Stop Masquerading, System Settings, Take a tour, Upgrade,
  View Beta Feedback); each item keeps its own original condition (`isLandingAlt` computed replaces the one wrapping
  block so items from inside and outside it can interleave). Sign Out stays alone at the end.
- Verified in the browser (board picker and home at 440, home at 900). A translated menu keeps the English order.

## Sign-in page: brand and card higher on phones (requested 2026-12-05)

- Cause (measured at 390, root 10px): the signed-out header is 82px (`min-height: 82px !important` on the header and on
  `.header--unauthenticated .app-navbar, .app-navbar__inner`), and the nav keeps `.app-navbar`'s 2rem top padding (only its
  bottom padding is cancelled), so inside a 70px row the brand sat at 33px. The card had 30px more above it at <=550 from
  `.login-page { padding-top: 3rem }`, which wider screens do not have (card at 138, 56px below the bar).
- Change, in those original rules: at <=767 the three min-heights are 70px (the signed-in phone bar) and the nav's top
  padding is 0; the <=550 `.login-page` padding rule is removed.
- Verified 320/390/767: bar 82->71 (70 + 1px border), brand top 33->23, centred; login and forgot-password card 138->108;
  register card and landing hero unchanged; no horizontal scroll. 768 and 1440 unchanged.
- Measurement trap: the dev server intermittently fails `vendor.css` for Playwright (ERR_TOO_MANY_RETRIES); the root font
  is then 16px and every rem value grows. Probes now retry until the root is 10px.
- Not verified on the iPhone app, which runs staging's code.

## View button under the Beta tab at 768-849 (fixed 2026-12-05)

- Cause (measured): the Modern navbar Beta tab is centred at the top of the bar (`top: 0`, absolute); on the board picker
  and search the tour disc pushes the View button 40px right (View 239-333, tab 314-454 at 768). Clear from about 850px.
  Other pages had about 21px to spare, which a longer translated View label would use up.
- Change: the phone block's tab hide is split; the `--navbar` tab is hidden at <=900 (the `--classic-top` one stays <=767).
  The menu button is shown up to 1024 and its "Beta feedback" entry is unconditional on width.
- Verified: Modern Focused and Gentle x six pages x 768-1280, no overlap; tab shown from 901; drawer at 850 lists Beta
  feedback; Basic unchanged.

## Tests (2026-12-05)

- New `tests/unit/components/app-navbar-drawer-tour-test.js` (5): "Take a tour" offered on board picker and home, not on a
  page without a tour, not with the flag or empty_header off, not in Basic or for a supporter; choosing it closes the
  drawer and raises `start_home_tour`. Falsified: removing the Basic/supporter check and the signal turned tests 4 and 5 red.
- QUnit after all changes: drawer tour 5, board-preview 5, view-switcher 22, display-style disc 3, board-picker 40, all pass.
  `lint:js:ci` new=0. Not covered by a test: the CSS-only `--phone` visibility of the drawer entries.

## Preview window info column on small screens (reported: no title, no data, description cut off)

- Not reproduced locally: at 440x956, 375x667, 320x568 and 700x900 (Modern, Focused, preview opened through
  the modal service) the title, byline, description and every meta row render.
- 2026-12-05: Traci verified it is fixed. Closed, with no change made specifically for it.

## Branch prep (2026-12-05)

- Dark board fix moved to `traci/fix/dark-board-cutoff` (worktree `LingoLinq-AAC-dark-board`, from develop `835da73f0`).
- Caught up with develop `835da73f0` (stash, fast-forward, pop; no conflicts). Its `guided-tour.js` change only passes
  `persistence` to `start_talking_now`; the drawer tour path is untouched.
- QUnit on the new base: drawer tour 5, board-preview 5, view-switcher 22, display-style disc 3, board-picker 40,
  guided-tour 38, "tour" 114; all pass. `/pr-preflight`: `git diff --check` clean, drawer labels on existing keys
  (`settings`, `home_tour_trigger_label`), em dashes only in code comments; P2-P4 not applicable (no access change, no
  compliance docs).

## Local adversary review (2026-12-05; `/adversary-review-local`, the local substitute, not the canonical pass)

Two slices (navbar and drawer; board picker, preview window and sign-in page). No Critical or High.

- REFUTED (Medium): "Take a tour" leaves focus on the hamburger behind the tour. Live probe at 440: focus is in the
  Shepherd step by +300ms and stays there.
- REFUTED (Medium): the preview canvas grows in ~15 redraw steps on phones. Probe at 375: one resize (3x5, 3x4, 6x8)
  within 140-190ms, loading cleared.
- CONFIRMED and fixed: in the installed app (and embedded / no_linky) the signed-out bar has no landing links, so
  `--topbar-height` stayed at the old 92px, not 44px: the sign-in card sat at 186 under an empty bar (web: 108). Now one
  value, 44px, for every signed-out header (`app.scss`, the original rule; the separate 44px rule removed). Every
  signed-out web page already had the links and 44px (login, register, forgot password, features, about,
  beta-feedback, offline_boards, landing-alt, /, a public profile), so the web is unchanged; app simulation
  (`installed_app` set at 390): card 186 -> 108. Speak and legacy board headers keep 129px (higher specificity).
- CONFIRMED and fixed: `--ll-navbar-row2` was no longer set but 10 readers and "TWO ROWS" comments remained; readers
  replaced by their fallback values (70px, 50%, 0, `100vh - 96px`), comments corrected. Navbar matrix re-run unchanged.
- PLAUSIBLE, not fixed, device-only: the full-screen preview window has no `env(safe-area-inset-top)`, so on a
  notched iPhone with `viewport-fit=cover` its close button may sit under the status bar (the app-wide gap, #1202, is
  pre-existing; the old 12px inset did not clear it either).
- Kept as is: the <=767 tour disc hide is a separate block after the shared `inline-flex !important` rule (that rule
  also governs the Display Style disc, whose own <=640 hide uses the same placement); the nested `!important`
  min-heights match the weight of the rules they sit in.
- Pre-existing, not caused here: `board.reload()` in board-preview.js has no rejection handler (offline partial cache
  can leave "loading"; Close still works); a Focused user at 768-1024 has no Settings path in the navbar.
- Coverage gaps: no rendering test of the re-sorted drawer; no test of the canvas-ready loading path.

## Side fix moved out

- The dark speak-mode board cut-off fix moved to its own branch, `traci/fix/dark-board-cutoff`
  (log `2026-12-05_dark-board-cutoff.md` there), since it is not a board picker change.

## Canonical adversary review (2026-12-05)

Ran the canonical `/adversary-review` (ai-company-brain `agents/adversary.md`, run through a general-purpose agent because the agent is not registered). Preflight: `REVIEWED=working tree vs origin/develop (835da73f0a5ca6180e6a5dad5027cfbfc52a5fc1), HEAD 835da73f0a5ca6180e6a5dad5027cfbfc52a5fc1`, exit 0. Verdict: ship with follow-ups, 0 fix-before-merge. A second agent then tried to disprove every finding; spot checks by the session agreed.

| Finding | After verification | New in this diff? | Tester-visible? |
|---|---|---|---|
| A. Signed-in on /landing-alt at <=900px: no Beta feedback entry (tab hidden, drawer entry already gated off there) | Upheld; nothing links to the route (router.js only) | Yes | No |
| B. Supervising pill over View button | Refuted at <=640 (pill is half off-screen left); possible at 641-767 only with a ~35+ char name; pointer-events none | Yes (641-767) | No |
| C. Rule #0 item 7 | Beta tab hides at app.scss ~24822-24826 should live in the tab's own rules (~86985, ~87081); gear hide mild; disc hide, 460px padding, max-width `!important` are justified | Yes | No |
| D. showDrawerTour copies GuidedTour gates; test is unit-only | Gates equivalent today; drift risk; template wiring untested | Yes | No |
| E. Phone preview overlay waits for images | Covers action buttons until load or 12s after last progress; Close always reachable; no hang. `board.reload()` rejection is pre-existing | Trade-off asked for | Brief wait |
| F. Focus to body after a drawer-started tour ends | Mechanism confirmed (shepherd.mjs:5447, no isConnected check); race-dependent, likely on second tour | Yes | Keyboard/screen reader only |
| G. Preview close under iPhone status bar | Real in the installed app (wrapper www has viewport-fit=cover); was already under the bar at 30px, now 18px | Pre-existing, slightly worse | Device only |
| H. Basic, 320px: "Communication" overflows a 115px tile by ~13px | Upheld (injected markup, not signed-in page) | Yes (before, no grid at all) | 320px Basic only |

### Decisions taken on the review (Traci, 2026-12-05: "i agree with your recommendations")
- **H, 320px Basic overflow: fixed.** The <=400px label rule (app.scss, `.md-home-boards-picker__category-label` in the `max-width: 400px` block) gained `overflow-wrap: break-word` and `hyphens: auto` (plus `-webkit-`). Measured on injected tile markup with the real CSS: at 320 and 340 in Basic the spill is gone (the long word wraps inside the tile); 360, 375 and 400 in Basic, and every width in Modern, are unchanged (no new breaks). Headless Chromium showed the break without a hyphen ("Communicati / on"); its build lacks hyphenation dictionaries. Whether iOS Safari and Android Chrome show "Communi-cation" was NOT checked (WebKit would not launch here); the no-hyphen break is the fallback.
- **C, Beta tab hide: moved into the tab's own rules.** The `.app-navbar__inner > ...` hides near the phone navbar block are gone; `.beta-feedback-drawer-tab--navbar` now nests `@media (max-width: 900px) { display: none }` and `--classic-top` nests the same at 767px. Only the base `.beta-feedback-drawer-tab { display: inline-flex }` sets display on the tab, earlier in source at the same weight, and both variants are only ever direct children of `.app-navbar__inner` (components/app-navbar.hbs:70), so behaviour is unchanged. Re-measured signed in: Modern tab hidden 767-900, shown 901+; Basic hidden at 767, shown 768+; drawer at 850 lists Beta feedback in both.
- **Probe flaw found and corrected:** tabchk.js judged visibility by `offsetParent`, which is null for the fixed-position Basic tab, so it reported "none" in Basic at every width. The earlier "Basic is unchanged" note rested on that probe. Re-measured with display plus on-screen size, and checked overlap directly: the Basic tab hits no navbar control at 768, 800, 850, 900, 1024 or 1280 on /board-picker, /example and /search/core.

## PR #1483 reviews (2026-12-06)

- Senior-dev `/review-pr`: `REVIEWED=PR lingolinq/LingoLinq-AAC#1483 at a85b64525cdc559f556eaef333ada73f058edec3`, approve with follow-ups.
- Codex connector: one P1, "Keep preview controls below the iOS safe area" (app.scss:80194).
- Each finding re-verified by a separate agent; spot-checked by the session:
  - **Close button under the iOS status bar: UPHELD as worse in this PR, blocking.** The dialog insets went 12px -> 0 and the content border was dropped, so the 48px close button moved from y=31-79 to y=18-66. No Ember CSS uses `env(safe-area-inset-top)`. The installed app draws under the status bar (`viewport-fit=cover` in every lingolinq_mobile `ios/App/App/public/index.html:8`; no `contentInset`). Clear area below the inset, before -> after: notched (47px) 32 -> 19px, with the centre now covered; Dynamic Island (59px) 20 -> 7px. During loading the overlay covers the action row, and the PR lengthens loading on phones, so the X is often the only exit. Issue #1202 (safe area) is pre-existing, and its branch's `.modal` padding would not move this fixed dialog.
  - Refuted: a stale `start_home_tour` firing on another page (gates equivalent; a classic observer does not fire on mount); `.modal-dialog > .ember-view` rounding (0 matches in the live DOM; corners square); leftover `include_canvas` readers (none).
  - #1484 lower-specificity padding: refuted. All 438 compiled `!important` padding selectors were tested live against the shell; only (0,1,0) and (0,2,0) rules match.
- CI green on both PRs (full Ember and RSpec shards).

### Close button fix (2026-12-06, Traci: "proceed with 1483's fix")

- `app.scss`, the original `.md-board-details-modal__content` rule: `padding-top: env(safe-area-inset-top, 0px)` and
  `padding-bottom: env(safe-area-inset-bottom, 0px)`. Padding on the white content box, not a dialog offset, so the
  white still runs under the status bar. The bottom inset is the same class (the 12px inset also cleared the home
  indicator a little).
- Verified with Playwright (scratchpad `bp/safe.js`), preview open on /board-picker:
  - No inset (any browser), 390x844 and 1280x800: content padding 0, close button y=18-66, action rows at the same
    y as before; no horizontal scroll. Web unchanged.
  - Simulated iPhone inset through CDP `Emulation.setSafeAreaInsetsOverride` (top 59, bottom 34): header starts at
    59, close button y=77-125 (fully below the status bar), last action row ends at 766 of 810 usable.
- Not checked on a device.
