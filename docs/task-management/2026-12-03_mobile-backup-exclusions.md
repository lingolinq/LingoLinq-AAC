# 2026-11-20 to 2026-12-03: iOS backup exclusions and the installed-app check (lingolinq_mobile #4)

lingolinq_mobile #4 asked for a Mac check of PR #8 there (offline data moved out of iCloud backup):
the backup exclusions on a real iPhone, the database upgrade, and whether WebKit's IndexedDB stays
empty. This log covers that check and the LingoLinq-AAC fixes it led to. The full results are in
the comment on #4.

## Branches

| Branch | Change |
|---|---|
| `traci/fix/filesystem-shim-no-cloud` | `utils/capacitor_filesystem_shim.js` writes to `LIBRARY_NO_CLOUD`, not `DATA` |
| `traci/fix/capacitor-media-paths` | `utils/capacitor_container.js`: saved media loads after iOS moves the app's container |
| `traci/fix/sign-in-overlay` | `login-form.js` `reload_once_settled`: the installed app leaves "Still working" when loading the account fails |
| `traci/fix/status-bar-safe-area` | top safe area in the web app, plus the small-screen layout work found on the phone |
| lingolinq_mobile `traci/fix/app-icon-and-avatars` | app icon and splash, packaged avatars, `PrivacyInfo.xcprivacy` |

## How the backup was checked

- A full encrypted local backup with `idevicebackup2` (the same format as Finder's), read through its
  decrypted `Manifest.db`, filtered to the app's domain only. iCloud and local backups honour the same
  `com_apple_backup_excludeItem` attribute, so this stands in for iCloud; no iCloud backup was inspected.
- `Library/CapacitorDatabase` and `Library/NoCloud` were absent from the backup, not even as folders.
  WebKit's own localStorage (holding the session token) was excluded by WebKit. `WebsiteData/IndexedDB`
  was empty while signed in, because `utils/dbman.js` uses SQLite whenever `window.sqlitePlugin` exists.

## Findings

- **The fallback shim used `DATA`**, which on iOS is Documents and is backed up. It installs only when the
  shell's bridge is missing, but then every offline picture and sound went to iCloud.
- **Stored media locations are absolute container paths.** iOS gave the app a new container on reinstall:
  all 1,035 stored locations named the old one. `capabilities.storage.fix_url` repairs this on Cordova and
  returned early on Capacitor (`window.resolveLocalFileSystemURL` does not exist there).
- **Media saved before #8 stays in Documents.** Deleting it at launch was rejected: sounds, and pictures not
  yet synced again, would be silent or blank offline. Testers reinstall instead.
- **#1323 needs the server first.** An app packaged with the header-based `token_check` cannot sign in to a
  server without it.
- **The default avatars were not packaged** (`bin/package_from_lingolinq` skipped `public/avatars`).

## Process notes

- `develop` moved 73 commits while these branches were local, and #1394 fixed the Basic label contrast in
  parallel with a commit here. That commit and its test update were dropped at the rebase.
- A `--filter` run chosen by test name missed `tests/utils/bound_classes-test.js` (its module name does not
  contain the words filtered on). Only the full suite caught it.
- The local Rails rate limiter answers "Retry later" when two browser probes run at once; run probes one
  at a time.

## Local adversary review (2026-12-03, `/adversary-review-local`; not the canonical pass)

`traci/fix/sign-in-overlay` (9b8d0aa2f): no Critical, High or Medium.
- Low, CONFIRMED and fixed (7a09f63ff): a failed account load reloaded with no log; the website path warns.
- Low, CONFIRMED and fixed (7a09f63ff): the comment said every logout waits. Only the no-dialog logout sets
  `logout_without_dialog` (`services/session.js` `force_logout`); the dialog logout clears the stored login, so
  the reload lands on the sign-in page, as on the website.
- Note: the tests cover `reload_once_settled` only, not its call in `login_success`.

`traci/fix/capacitor-media-paths`: no Critical, High or Medium.
- Low, CONFIRMED, pre-existing on Cordova, open: `store_url`'s early return hands back the row's raw `local_url`
  (`services/persistence.js` dataCache lookup), and `utils/button.js` `store_key` sets it as the image source. Only
  reached when the repaired location also fails and the device is offline.
- Low, PLAUSIBLE, open: if `getUri` takes longer than the 3-second limit, `url_cache` is filled with the old
  container's paths for that session. `getUri` is a local native call.
- REFUTED: "the shell may install `window.resolveLocalFileSystemURL`". lingolinq_mobile has no
  cordova-plugin-file, and on the iPhone the stored-file failures went from 6 to 0 with the fix.

## Local adversary review of the merged branch (2026-12-04, `/adversary-review-local`; not the canonical pass)

`traci/fix/mobile-ui-issues` (the four branches merged onto develop 4fb78681b) and lingolinq_mobile
`traci/fix/app-icon-and-avatars`, in four slices. No Critical or High. Each item below was checked in the code.

Medium:
- **CONFIRMED: Display Design has no way in.** 00d2f7eb6 removed the phone drawer's Display Design link because
  "the View menu holds it", but that menu item is a disabled "Coming Soon" placeholder
  (`components/view-switcher.hbs:118`), and the Edit Dashboard card is retired (`utils/dashboard_sections.js:71`).
  On develop the drawer link was the only working entry.
- **CONFIRMED in the cascade, not seen on a device: sideways on a phone 900px wide or narrower, the app-shell content
  is not inset.** At 900px and below `.ll-appshell__main { margin-left: 0 }`, the later `.md-acct-rail { padding: 0 16px }`
  overrides the new `padding-left: calc(10px + var(--safe-left))`, and with the pill nav `.ll-appshell__main` is
  `display: contents`, which drops its `padding-right`. Most iPhones held sideways are 844 to 874px wide. The landscape
  probe used 932px (a Pro Max), so the fix covers only the Pro Max and Plus phones. Already like this before the
  branch.
- **CONFIRMED in the cascade, not seen on a device: the Basic board toolbar in normal mode sits under the status bar.**
  `#within_ember.board-alt-view header:has(#normal_mode) #inner_header { padding: 0 18px !important }` (app.scss ~2445)
  overrides the new `#inner_header { padding-top: var(--safe-top) }` (~2403).
- **CONFIRMED: Rule #0 item 7.** The branch adds 96 `!important` lines and removes 90. The new ones include the
  "WHERE EVERY MODERN PAGE STARTS" block (it replaces older override blocks but is the same pattern), the Basic speak
  bar "ONE HEIGHT" block (it leaves the original 60px rules unused), the 767px gear rule (app.scss ~21251), and
  `_view-switcher.scss:75` (the comment there says it beats app.scss's `padding: 0 !important`).

Low:
- PLAUSIBLE: `login-form.js` `reload_once_settled` skips the immediate reload during a sign-out but keeps the 20-second
  timer. If the "session expired" alert stays open past 20 seconds, the timer can reload while `invalidate` is still
  flushing, and the stored login may survive. Fix: re-arm the timer while `signing_out()` is true.
- PLAUSIBLE: `sidebar-tease.hbs` dropped its `sidebar_relegated` gate. Other speak-mode boards narrower than 750px may
  show the tab in its old place, and Basic now has two Show Sidebar controls.
- PLAUSIBLE: `_search.scss:63` sets the Search Boards title to `height: 40px`. A wrapped title (large text, a longer
  translation) overlaps the subtitle.
- PLAUSIBLE: the moved page-start spacing applies only under `body.ll-view-modern`, so Basic with the Focused layout
  on the caseload page may sit lower.
- PLAUSIBLE: `controllers/board/index.js:707` parses `--topbar-height` with `parseFloat`. Without `@property` support it
  reads a `calc()` string and gets NaN.
- CONFIRMED: the System Settings intro is split into two translation keys, and its title animation ignores reduced
  motion. Both match the house pattern.
- CONFIRMED, pre-existing: a device that ran the old shim keeps that media in Documents and drops it from the app's
  view (testers reinstall).
- lingolinq_mobile, CONFIRMED: `bin/package_from_lingolinq:34` skips a missing `public/avatars` folder without a
  message and never clears files removed upstream, as every other copy line there does.

Clean:
- No test was weakened.
- Each new test fails with its fix reverted. The call in `login_success` itself still has no test.
- The startup wait passes straight through off iOS.
- The App Store icon is 1024x1024 with no alpha.
- `PrivacyInfo.xcprivacy` lints, and its pbxproj IDs are unique and in Resources once.
- The required-reason reasons are correct, and no other category was found in the plugin sources (PLAUSIBLE until an
  Xcode privacy report confirms it).
- The manifest makes no data-collection claim.

### Second round: each finding put to a reviewer told to disprove it (2026-12-04)

Each verdict below was spot-checked in the code.

Still standing:
- **Display Design, CONFIRMED and narrowed.** On develop the drawer link showed only at 640px and below
  (develop app.scss 24719-24721), so the loss is phone-width access on the Modern home and caseload pages. Nothing
  else opens the page, and nothing records it as retired.
- **Basic board toolbar, CONFIRMED in the cascade.**
  - The header is `position: fixed; top: 0` (app.scss ~1277) and its `::before` is hidden.
  - The `padding: 0 18px !important` rule wins, so `#nav_header` is centred at y≈7-77, under a 47-59px status bar,
    on an upright phone too.
  - Not seen on a device.
- **Sideways at 900px or narrower, CONFIRMED for page content, REFUTED for the rail and pill nav.** Below 900px both
  are centred. Page content starts 16px (Gentle pages with the pill nav) or 32px (account pages) from the edge,
  inside a 47-62px inset. Basic is fine there.
- **Rule #0 item 7, CONFIRMED, Low.**
  - Of the 96 added `!important` lines, about 50 edit existing ones and about 46 are new, mostly the Basic speak bar
    block.
  - The "ONE HEIGHT" block wins by specificity (`:not(.md-eval-header)`), which leaves the 60px rules alive only in
    eval mode.
  - The 767px gear rule leaves the 58->48px edit in force only at exactly 768px.
  - The `_view-switcher.scss:75` comment cites a `padding: 0 !important` pin that could not be found.
- **`--topbar-height` on iOS 15.0 to 16.3, PLAUSIBLE, Low.**
  - It is registered with `@property` (app.scss:484-488), but the shell's minimum is iOS 15.0 (Podfile), and
    WKWebView before 16.4 has no `@property`.
  - `controllers/board/index.js:707` then parses NaN and falls back to `header_height`, the speak-bar size
    preference, which shifts the sidebar offset in speak mode.
  - On develop `:root` held a plain 68px.
- **Search Boards title, PLAUSIBLE, Low:** fits in English at 320px; overlaps only when the title wraps.
- **System Settings, CONFIRMED, Low:**
  - There is no global reduced-motion rule.
  - The new intro copy also drops "for your organization", and leaves `system_settings_intro` unused.
- **lingolinq_mobile packaging, CONFIRMED, Low.**

Refuted:
- **Sign-in timer.**
  - `utils/extras.js:416` runs `force_logout` before the request's rejection.
  - `_tear_down_dead_session` (session.js:723-743) writes the stored login as `{}` to localStorage synchronously
    before the alert.
  - At installed-app sign-in, `modal.route` is set, so the dialog branch runs and `signing_out()` is false.
  - The installed app's `invalidate` reloads by itself.
- **Old-shim media.** Shipped shells install their own `file_storage` bridge on `LIBRARY_NO_CLOUD`, so the Ember shim
  exits (`capacitor_filesystem_shim.js:221`). Logout never deleted media before either: `capabilities.storage.clear`
  has no callers.
- **Basic Focused caseload spacing.** `routes/caseload.js:38` sends Basic viewers to the home page, and the deleted
  rules were Modern Focused only.
- **Sidebar tab, mostly.** Basic moves it on purpose and Modern board-detail hides it. What is left: boards with no
  `user/` key path, in speak mode below 750px, now show it where develop already showed it at 750px and wider.
- **`PrivacyInfo.xcprivacy` incomplete.** Nothing undeclared was found in the app, the plugins or IONFilesystemLib
  (`nm -u`). CA92.1 and C617.1 are the right reasons.

## Canonical reviews (2026-12-04)

The `/review-pr` senior-dev pass and the `/adversary-review` pass were run from `~/ai-company-brain` (47719bc), each in
a fresh agent, after `review-preflight.sh range` exited 0 for both targets.

- `REVIEWED=range origin/develop (dbe7c17bf5b51e473c0c18d0d32398f523ebbbe1) ... traci/fix/mobile-ui-issues (60c67cca5c9a4470c987421a0bcab596a3e4153a) in /Users/traciday/Documents/GitHub/lingolinq/LingoLinq-AAC-mobile-ui-issues`
  - `/review-pr`: Approve with follow-ups.
  - `/adversary-review`: ship with follow-ups.
  - Neither found anything to fix before merge.
- `REVIEWED=range origin/master (43750a4ea055c49269ffb9e3c2ecfc5e164dea92) ... traci/fix/app-icon-and-avatars (a958c6abcc02bd86488c91211c56f93b99da8d5f) in /Users/traciday/Documents/GitHub/lingolinq/lingolinq_mobile-app-icon`
  - `/review-pr`: Approve with follow-ups.
  - `/adversary-review`: ship, no findings.

Follow-ups raised, after checking each one:
- Display Design entry (both passes):
  - Both passes assumed the home page's Edit Dashboard card is still a way in. It is not: it is hidden by
    `available: false` (`utils/dashboard_sections.js:71`). So the finding is phone-width access on home and caseload,
    as found earlier.
- New, CONFIRMED, Low: `closeDrawerAndHomeTour` (`app-navbar-authenticated-inner.js:132`) has no rejection handler on
  `transitionTo`.
- New, Low: there is no acceptance test for the drawer Home Tour from `/`.
- "Speak bar newest word hidden" (senior-dev, unverified): mostly refuted. `align_button_list`
  (`services/app-state.js:2885`) observes `button_list.length` and `insertion.index` and scrolls `#button_list` to the
  newest word on every change.
- Already known: the split System Settings intro (it drops "for your organization"), `@property` on iOS 15.0 to 16.3,
  the untested `login_success` call site, and the privacy manifest's coverage (checked complete in the earlier
  round).

Not caught by either canonical pass:
- They checked the CSS statically.
- They did not catch the Basic board toolbar under the status bar, or sideways content under the notch at 900px and
  narrower. Both were CONFIRMED in the cascade by the local rounds above.
- The red-team pass dropped the Rule #0 item 7 `!important` additions as nits that change nothing a user sees.

### Falsification of the canonical-round findings (2026-12-05)

- **Home Tour transition without a rejection handler: REFUTED.**
  - Ember 5.12's RSVP error filter (`ember-source/.../runtime/lib/ext/rsvp.js:26-40`) drops `TransitionAborted`
    and falsy reasons, so an abort or a bare `RSVP.reject()` in `routes/user/home.js` raises nothing.
  - The `index` branch is all but unreachable, because `routes/index.js` always moves a signed-in user on.
- **No acceptance test for the drawer Home Tour from `/`: CONFIRMED, Low.** Only the unit test mentions
  `start_home_tour`. `guided-tour.js` `_manualStartWatcher` (410-419) has no test.
- **"Newest word hidden by the one-row speak bar": refutation CONFIRMED.**
  - `#button_list` is the scroller (`overflow-y: auto !important`, app.scss ~2930).
  - `utils/utterance.js:312` always sets a new `button_list` array, so `align_button_list` fires on every add path.
  - Gap, PLAUSIBLE and Low: nothing re-scrolls on rotation. Turning landscape to portrait with two or more rows can
    leave the newest row out of view until the next word.
- **"The Edit Dashboard card is a way into Display Design": REFUTED.** The card is hidden for every user and layout:
  `dashboard_sections.js` `available: false` -> `availableHomeSections` -> `layoutPresentation` -> `cardHideStyle`
  inline `display: none !important`. That retirement is from #1141 and is not part of this branch.

### Correction: Display Design is retired, not lost (2026-12-05)

- The finding "Display Design has no way in" is WITHDRAWN.
- `components/view-switcher.hbs:110-114` records the retirement. Since 2026-10-13 the View menu item has been a disabled
  "Coming Soon" placeholder, and `open_display_style` is kept as "dormant wiring for when the page is re-enabled".
- The phone drawer link on develop was the one entry left over from before that change. Removing it in 00d2f7eb6 brings
  phones into line with every other screen size.
- My earlier line "nothing records it as retired" was wrong. No fix needed.

### iPhone 18 Pro Max check, hotel Wi-Fi (2026-12-05)

- The installed app showed the marketing landing page instead of sign-in.
  - CONFIRMED cause, from the phone console: a sign-in saved by an earlier test install, and every request to the Mac
    failing (`ajax error: 0`). `routes/index.js:58` fetches `users/self`, which fails, so `hasCurrentUser` is false and
    `templates/index.hbs:14` falls to `LandingAltPage` (the shell sets `full_domain: true`).
  - `login_modal` (`services/app-state.js:442`) applies only with no saved sign-in. In a signed-out iPhone-app browser
    probe it does show the full-screen sign-in.
  - Open product question (Traci: the app should land on sign-in, never the landing page): the app with a saved sign-in
    whose account cannot load still shows the landing page.
- CONFIRMED by measurement, new: the landing page top sits under the navbar in the app.
  - With `--safe-top: 62px` the header grows from 82px to 133px, but the hero title stays at y=120.
  - `.la-main` (`app.scss:25064`) does not allow for the inset. It shows only in the app, where `--safe-top` is non-zero.

## Fixes for the device-check findings (2026-12-05)

All measured in Chromium with the app's `--safe-*` variables set to an iPhone's values. Browsers report 0 for
`env(safe-area-inset-*)`, so each change is zero-width outside the installed app by construction.

1. **Landing page heading under the navbar.**
   - `.hero-background` (`app.scss`, the only rule setting the hero's top padding) adds `var(--safe-top)` at both widths.
   - Heading at 440px with a 62px status bar: y=120 under a 133px navbar before, y=182 after. 1180px: clear before and after.
   - The other website pages already leave about 90px and were measured clear, so the shared wrapper is unchanged.
2. **Basic board toolbar under the status bar.** Three parts, in lockstep:
   - The toolbar rule's existing values change in place: `padding: var(--safe-top) 18px 0`,
     `min-height: calc(84px + var(--safe-top))`. Its `!important` was already there.
   - `#within_ember.board-alt-view #content` padding-top adds `var(--safe-top)`, at the base value and at `<=1200px`.
   - `computeHeight` (`controllers/board/index.js`) subtracts `safe_top_px()` on `user.board-alt.index` outside speak
     mode. The new `utils/safe_area.js` measures `--safe-top` in pixels. Speak mode already measures the real header.
   - Measured at 440x956 with a 59px status bar:
     - Toolbar controls under the status bar: 9 before, 0 after.
     - Top-row labels under the toolbar: 0. The board is 59px shorter, and the last row ends at 957 (956 with no status bar).
     - With no status bar, every number is the same as before.
     - Speak mode is unchanged in both cases.
3. **Sideways at 900px or narrower, page content under the notch.**
   - `.ll-appshell__main` in the existing `max-width: 900px` block gets `padding-left: var(--safe-left)`.
   - On pill-nav pages (`__main` is `display: contents`), the existing `__content { order: 3 }` rule gets both side insets.
   - At 844x390 with 47px insets, Boards, Account, Subscription, History and Search each had content at x=31 to 41 before.
   - After: none of 9 Modern pages has content inside the inset.
4. **The installed app never shows the landing page.**
   - `controllers/index.js` `hasFullDomain` becomes `showLandingPage`, false when `capabilities.installed_app`. It had one
     use (`templates/index.hbs`).
   - The login overlay's "Find out more" link (which reveals the landing page) uses the same flag.
   - `full_domain` stays on in the app for sign-up and pricing.
   - Red test first: `tests/unit/controllers/index-landing-page-installed-app-test.js`. Falsified by removing the app
     check (test 2 fails), then restored.

Checks:
- `lint:js:ci`: OK, no new findings. `controllers/board/index.js` keeps its line count so the `.eslint-todo` rows stay
  put: one blank line was dropped and the comment above `header_base` was rewritten to the same length.
- Template lint on `index.hbs`: clean.
- Related tests: 11 of 11 pass. The older `IndexController`/`BoardController` describe modules matched no tests.
- Not yet checked on a device: the hotel Wi-Fi blocks the phone from reaching the Mac.

### On the iPhone 18 (2026-12-05, hotel Wi-Fi)

- Fix 4 CONFIRMED on the device: with the same unloadable saved sign-in, the app opened on Sign in, not the landing page.
- So the landing page no longer shows in the app, and fix 1 cannot be seen there. It still covers a home-screen web app.
- Traci: the sign-in page needs no logo of its own, since the navbar carries one.
  - Removed the `<AppLogo />` above `<LoginForm />` in the index fallback branch (`templates/index.hbs`).
  - On the phone that logo did not show in the band above the card; the cause was not measured.
  - The navbar renders on index in every case: `hide_header` is true only for `demo.speak` and full-screen routes.
  - `#login_overlay` covers the navbar (`z-index: 9999`), so it keeps its logo.
  - This edit came after the full-suite build started, so that run does not include it.

### Local adversary review of the device-check fixes (2026-12-05)

Two read-only reviewers, one for the layout insets and one for the sign-in change. Each finding was checked against the code.

- **Sign-in, Medium, CONFIRMED and fixed: two sign-in forms with the same ids.**
  - The installed app signed out on a phone has `login_modal` set (`services/app-state.js:442`), so `#login_overlay` renders.
  - With the landing page gone, the fallback `<LoginForm />` rendered underneath it: two `#login_form`, `#identification`
    and `#password`, and labels pointing at hidden fields.
  - Fix: the fallback renders only `unless app_state.login_modal`.
  - Probe, installed app signed out: one form, the overlay's.
- **Sign-in, Medium, CONFIRMED and fixed: the logo removal left no logo when signed out in the app.**
  - `components/app-navbar.hbs:9` hides the navbar brand signed out when `installed_app`, `embedded` or `no_linky`.
  - New `showOwnLogo` (controllers/index.js) shows the page's logo only in those cases, signed out. It reads the same
    `applicationController.isSessionAuthenticated` as the navbar.
  - A saved sign-in (Traci's case) still gets the navbar's logo only.
  - Four red-first unit tests: they failed before the computed existed, and pass now.
- **Sign-in, Low, pre-existing:** a saved sign-in whose account cannot load has no retry state. Follow-up.
- **Sign-in, Low:** the test covers the computeds, not the template wiring. Follow-up.
- **Layout, Low, CONFIRMED and fixed:** two older comments on the Basic toolbar rule still said its vertical padding is
  0. Reworded.
- **Layout, Low, PLAUSIBLE, follow-up:** the identity dropdown cap `max-height: calc(100vh - 80px)` (`app.scss` ~19672)
  ignores the taller Basic toolbar in the app. It only matters for a menu taller than about 600px on a small phone.
- **Layout, Low, negligible:** `safe_top_px()` forces one layout per `computeHeight` run on the Basic board.
- Layout found clean: JS and CSS add the inset in exactly the same states (route and speak test), including edit mode.
  No new `!important`. Lint anchors unchanged.

A probe of a saved sign-in with the API blocked rendered an empty `#index_view` and an unhandled `"error"` rejection.
The previous template did the same, so it is not caused by this change. It most likely comes from the probe's synthetic
session. The real phone in that state showed the form. Unverified.

Checks:
- Full suite on the four fixes, before the logo and overlay changes: 5,540 tests, 0 failed, 37 skipped, 5 todo.
- After the last changes: `lint:js:ci` OK, template lint clean, 17 of 17 related tests pass.

### iPhone 18 over Personal Hotspot (2026-12-05)

- Mac joined the iPhone hotspot (172.20.10.2) and the app was rebuilt for it; sign-in works.
- Basic speak mode on the home board: Home and the message bar sit below the status bar, and the top row is visible.
- Basic home page: the navbar sits below the status bar.
- The offline banner said "4 of 5" and later "99 of 100 boards are ready offline. 2 boards and folders didn't save".
  This is offline sync over the hotspot, not something this branch changes. Not investigated.
- **Basic Search Boards: the heading is under the navbar's bottom edge. PRE-EXISTING, also in a browser.**
  - Probe at 440px, `/search/en/_`: navbar bottom 93 and heading 91 with no status bar; 141 and 139 with 59px.
  - `#content` padding is `var(--topbar-height) + 3rem` (`#within_ember #content`). Here `--topbar-height` is the
    signed-in default `calc(16px + var(--safe-top))` (`app.scss:514`), not the navbar's height.
  - CONFIRMED cause: the rule meant for navbar-only headers (`app.scss:525`, `--topbar-height: calc(70px + ...)`) nests
    `:has()` inside `:has()`. Chromium's `Element.matches` throws "is not a valid selector" on it, so the rule never
    applies.
  - Every navbar-only page falls back to the 16px default.
  - A fix changes the top spacing of every such page, so it is its own change. Awaiting Traci's call.

### Correction: the Basic Search Boards heading is a regression from this branch (2026-12-05)

- The entry above called it PRE-EXISTING. That was wrong: the probe measured the h1's box, which starts at the same place
  either way, and that measurement was taken on this branch, not on develop.
- `a0247f5db` ("every page in the app shell starts at one height") replaced `_search.scss`'s
  `.ub-find-board__page-header .la-hero-title { padding-top: 20px }` with `height: 40px`. The page's start was handed to
  the app shell. Basic view has no app shell, so in Basic the 20px gap above the title is simply gone.
- Heading text top, measured with a Range on the text node:
  - No status bar: branch 85 against navbar 93 (under); develop's rule 105 (clear).
  - 59px status bar: branch 133 against 141 (under); develop's rule 153 (clear).
- The invalid nested `:has()` 70px rule is real and pre-existing, but it is not what moved this heading.

### Basic Search Boards: tapping a board does nothing visible (PRE-EXISTING, 2026-12-05)

- Reproduced in a browser at 440px; the same on the phone. A row calls `select_preview_board`
  (`templates/search.hbs:128`, `controllers/search.js:377`), which sets `preview_board`, loads it, and scrolls to the top.
- At phone width `.ub-find-board` is one column and `.ub-find-board__preview` is `order: 2` (`_search.scss:155`). The
  preview, with its Open Board button, renders below the whole list (measured top 1986px). The scroll to the top then
  moves the user away from it, so nothing seems to happen.
- The branch does not touch that layout (`_search.scss`'s only change on this branch is the title rule above).

### Fixes: Search Boards heading and opening a board on a phone (2026-12-05)

1. **Heading under the navbar in Basic, the regression from `a0247f5db`.**
   - `_search.scss` `.ub-find-board__page-header .la-hero-title` keeps `height: 40px` and adds `box-sizing: content-box`
     and `padding-top: var(--ll-page-title-pad, 20px)`.
   - The Modern app shell's existing page-start rule (`app.scss`, `.md-shell, .ub-find-board-page { padding-top:
     var(--ll-page-start) }`) sets `--ll-page-title-pad: 0px`.
   - Heading text top, before and after (probe `search_title.js`):

     | Case | Navbar | Basic before | Basic after | Modern before and after |
     |---|---|---|---|---|
     | 440px, no status bar | 93 | 85 | 105 | 182 |
     | 440px, 59px status bar | 141 | 133 | 153 | 230 |
     | 1280px | 70 | 61 | 81 | 99 |
2. **Tapping a board did nothing visible on a phone (pre-existing).**
   - `controllers/search.js` `select_preview_board`: in the stacked layout (`matchMedia('(max-width: 900px)')`, the
     `_search.scss` breakpoint) it sets the preview's `scroll-margin-top` to the fixed header's bottom plus 12px, then
     `scrollIntoView`. Side by side it keeps the old scroll to the top.
   - A preview-first layout was rejected: before a pick it would put the empty "Select a board to preview" card, at
     least 320px tall, above the list.
   - Red test first: `tests/unit/controllers/search-preview-scroll-test.js`. Stacked failed before the change and passes
     now; side by side passes.
   - Probe, Basic at 440px: after tapping Quick Core 24, Open Board is at y=644, below the navbar (93), in a 956px
     viewport.
   - The edited lines keep `search.js`'s line count, so its `.eslint-todo` rows (406, 409) stay put. `lint:js:ci` OK.
   - Search-related tests: 74 run, 71 pass, 2 skipped, 0 failed.
- Local adversary review of these two fixes found nothing above Low:
  - CONFIRMED and fixed: the `--ll-page-title-pad: 0px` line did nothing. The app shell's existing
    `.ub-boards-page__page-header .la-hero-title { padding-top: 0 !important }` already zeroes the title's padding in
    Modern. The variable is removed, the title uses a plain `padding-top: 20px`, and its comment names that rule.
    Re-measured all six cases: identical.
  - Pre-existing, follow-up: a wrapped or text-scaled title overflows its fixed 40px onto the subtitle. Develop's box
    was the same size.
  - Low: the scroll test does not pin the header clearance or the `block` value.
  - PLAUSIBLE: picking from the header dropdown on a phone scrolls to the preview while focus stays at the top.
  - Found clean: the title selector exists only on `search.hbs`, the signed-out search page gets its 20px back too,
    the JS breakpoint is the same string as the only stacking rule, the preview's position does not move when its
    content loads, and `#content` is the scroller.

## Canonical reviews, round 2 (2026-12-05)

`review-preflight.sh range` exited 0. Each pass reviewed only that DIFF_FILE, in a fresh agent, following
`~/ai-company-brain` (afdd5da) `commands/review-pr.md` and `commands/adversary-review.md` with `agents/adversary.md`.

- `REVIEWED=range origin/develop (835da73f0a5ca6180e6a5dad5027cfbfc52a5fc1) ... traci/fix/mobile-ui-issues (71122e9f7b90277e2124697e506836051c8f0a41) in /Users/traciday/Documents/GitHub/lingolinq/LingoLinq-AAC-mobile-ui-issues`
  - `/review-pr`: Approve with follow-ups. Nothing to fix before merge. Three Lows, all raised by the local reviews
    already: `safe_top_px()` forces a layout per `computeHeight`, the search title's fixed 40px height, and the search
    test calls the real `window.scrollTo`.
  - `/adversary-review`: ship with follow-ups. Nothing to fix before merge.
    - Medium, PLAUSIBLE: on Android in landscape with a cutout, the Basic board may be wider than its container.
      - CONFIRMED in code. `app.scss:1290` (from 004eca4b0) pads the Basic header and `#content` by `--safe-left`
        and `--safe-right` on every platform. `computeHeight` uses the header's content width only on iOS
        (`controllers/board/index.js:517`) and `window.innerWidth` elsewhere.
      - If an Android WebView reports side insets (WebView 140 or newer), the grid is that much wider than
        `#content` (`overflow-x: hidden`), so the right column may be clipped.
      - 0 in a browser. Android is not tested on a device. Check on an Android cutout phone before an Android build
        reaches testers; if confirmed, it blocks that build.
    - Low: the phone drawer's Display Design link was removed. Intended: the page is retired (see the correction above).
- Mobile repo `traci/fix/app-icon-and-avatars` is unchanged since its round-1 review at a958c6abc.
- These were round 2 of 2. Any further code change needs Scot's OK for a third round.

### Falsification of the round-2 findings, and the Android width fix (2026-12-05)

Traci: "we can conduct as many reviews as we see fit", so a confirmed finding is fixed and reviewed again, not deferred
to stay under the round cap.

- **Android landscape board width: CONFIRMED regression from 004eca4b0.** A reviewer told to disprove it could not
  break any link:
  - The shell has `viewport-fit=cover` (`www/index.html:8`). Capacitor 8.5.3 `SystemBars.java:194-213` passes cutout
    and system-bar side insets to WebView 140+. `targetSdk` 36.
  - The grid is fixed pixels (`controllers/board/index.js:815`, `:979-983`, `utils/button.js:986-992`).
  - `#content` is `overflow-x: hidden` (`app.scss:1303`).
  - Android never takes the header-width path (`utils/platform_detect.js:37-39`).
  - `develop` has no `--safe-left` rule.
  - The right column loses about 30 to 50px on Android 15+ held sideways: cutout phones, and probably 3-button
    navigation. Not seen on a device.
- **Fix:** in `computeHeight`'s non-iOS branch, on `user.board-alt.index`, the width gives up `safe_sides_px()` (new in
  `utils/safe_area.js`).
  - iOS is unchanged: the header width already excludes the padding.
  - Browsers are unchanged: the insets are 0.
  - The two lines were edited in place, so the `.eslint-todo` anchors hold. `lint:js:ci` OK.
  - Red test first: `tests/unit/controllers/board-index-side-insets-test.js`. The Android inset case failed before and
    passes now; no insets, and the older board page, keep the full width.
  - Falsified by removing the line (case 1 fails), then restored. Helper tests: 4 of 4. Sidebar-width tests: 4 of 4.
- **review-pr Lows:**
  - `safe_top_px` layout cost: PLAUSIBLE, negligible. Down to Info.
  - The title's 40px: REFUTED as a regression; develop had the same 40px content box.
  - Search test: CONFIRMED weak. Tightened: it asserts `block: 'start'`, the scroll margin, and `window.scrollTo({top:
    0})` side by side, using the `stub` helper.
  - `index-landing-page-installed-app-test` also moved from a hand-rolled restore to `stub`/`restoreStubs`.
- **Full suite at 71122e9f7** (before this fix): 5,556 tests, 0 failed, 37 skipped, 5 todo.
- Local adversary review of the Android width fix: nothing above Low.
  - Fixed: the side insets now round up (`Math.ceil`), so a fractional Android inset cannot leave the grid a sliver
    wider than `#content`.
  - Follow-up, same as iPhone: `appState.window_inner_width` is now the inset-adjusted width, so the keyboard-skip
    check (`components/button-listener.js:31`) no longer matches on Android landscape with insets. Opening the keyboard
    redraws the board there, as it already does on iPhone.
  - Follow-up, same as iPhone, arguably correct: small Android phones held sideways can drop below the 750px layout
    breakpoints (`sidebar_relegated`, `text_style`).
  - Clean: the route test matches the only source of the `board-alt-view` class (`controllers/application.js:185-187`),
    the `safe_top_px` refactor is behaviour-identical, there is no `viewport-fit=cover` on the web pages so browsers
    stay at 0, and the tests do not leak.

### Canonical reviews, round 3, and the legacy-page sidebar fix (2026-12-05)

- `REVIEWED=range origin/develop (835da73f0a5ca6180e6a5dad5027cfbfc52a5fc1) ... traci/fix/mobile-ui-issues (ae91617eed1aefc52a8baf0c90ae4b27f809a387) in /Users/traciday/Documents/GitHub/lingolinq/LingoLinq-AAC-mobile-ui-issues`
  - `/review-pr`: Approve with follow-ups.
  - `/adversary-review`: approve.
  - Neither found anything to fix before merge. The Home Tour rejection handler came up again; it was already refuted.
- Both passes raised, and a falsification reviewer CONFIRMED: **on the legacy board page held sideways, the inset
  `#sidebar` covered the grid's right column.** This was a regression from 004eca4b0 / acb65027a.
  - The base `#sidebar { right: var(--safe-right) }` was unscoped, but `board.index` neither pads `#content` nor
    subtracts the insets.
  - That page serves obf/ keys (Liked Boards `obf/stars-<id>`, emergency boards), id-only keys and integrations/ keys.
  - Fix: the base rule goes back to develop's `right: 0`. `right: var(--safe-right)` moves into the existing
    `#within_ember.board-alt-view #sidebar` rule.
  - Basic, measured at 932x430 with 47px insets in speak mode: the sidebar is `right: 47px` at 785-885, flush with the
    grid's 782.
- Added an iOS case to `board-index-side-insets-test`: a padded stand-in header, width 600. It fails at 558 when the
  subtraction is moved out of the else-if (mutation run). It is a placement guard, not a red test; develop passes it too.
- Local adversary review of this change: nothing above Low.
  - Pre-existing, as on develop: on the legacy page a right-side Android navigation bar can sit over the sidebar. The
    real fix is to make `board.index` inset-aware like Basic. Follow-up.
  - PLAUSIBLE: on Basic, the sidebar tease is inset only when the header has `#speak`.
  - Fixed: a stale `app.scss:9929` reference in a `board/index.js` comment.

### Canonical reviews, round 4 (2026-12-06)

- `REVIEWED=range origin/develop (835da73f0a5ca6180e6a5dad5027cfbfc52a5fc1) ... traci/fix/mobile-ui-issues (c9726a0016bb01725173c88455014f85c5660155) in /Users/traciday/Documents/GitHub/lingolinq/LingoLinq-AAC-mobile-ui-issues`
  - `/review-pr`: Approve with follow-ups.
  - `/adversary-review`: ship.
  - Neither found anything to fix before merge.
- No new findings. The follow-ups are already recorded:
  - The legacy board page is not inset-aware, as on develop.
  - The System Settings intro is split across two keys.
  - The keyboard-skip check, as on iPhone.
  - The 750px breakpoints.
- `/review-pr` also showed that the "tease inset only with #speak" note does not hold: the tease renders only in speak
  mode (`application.hbs:1712`), where the inset rule applies. Dropped.
- The full-suite run started on ae91617ee aborted after 71 and 56 tests: a browser timeout caused by filtered
  `ember test` runs I started alongside it. It says nothing about the code; the suite is re-running on c9726a001
  alone.
- Full frontend suite at c9726a001, run alone: 5,562 tests, 0 failed, 37 skipped, 5 todo. These are the same skip and
  todo counts as every earlier run.

## Cut-off labels on 5-column Basic boards (2026-12-06)

Traci, asked to choose between one size per board, shrinking only that label, an ellipsis, or leaving it: "Shrink only
that label". Android is tabled for a new session (no device).

- **Cause, pre-existing (develop has the same rule).** `.button span.button-label` (`app.scss` ~9550) is one line at the
  board's size: `white-space: nowrap; overflow: hidden`, no ellipsis. Shrink-to-fit for labelled buttons was removed
  on purpose on 2026-09-15 (`utils/button.js`) and 2026-10-02 (`models/board.js`, speak mode), so a word wider than
  its button was chopped.
- **Measured at 393px**, CommuniKate home, 5 columns: dining room needs 82px with 66px of room, utility room 79,
  play room 68, downstairs 76.
- **Fix: shrink only the label that does not fit**, the same idea as the Modern board.
  - `labelFit.applyClassic(boardEl)` (`utils/label_fit.js`) clears earlier fits and measures each
    `.button span.button-label`. Where the text is wider than its box, it writes `floor(size * room / needed)` (9px
    floor, label_fit's `MIN_FONT_PX`), then steps down what still overflows.
  - It skips text-only buttons (`.no_image`, fitted when built) and the edit-mode `input.button-label`.
  - New `{{fit-classic-labels}}` modifier on the board container. It runs on insert, on child and text changes in the
    board, on class changes of the container (the text-size classes), and on resize, once per animation frame.
- **My mistake, caught by measuring:** I first put the modifier in `templates/user/board-alt/index.hbs`, but the Basic
  route renders `board/index` (`routes/user/board-alt/index.js:18`, `templateName`). The probe showed it never
  installed. That edit was reverted (no diff left), and the modifier is in `templates/board/index.hbs`, which draws
  both the Basic board and the older board page.
- **After, at 393px:** nothing cut, in speak and normal mode. Shrunk: dining room 11px, utility room 11px, play room
  13px, downstairs 12px; the rest stay at 14px. At 375x667: nothing cut, smallest 10px.
- **Tests, written first:**
  - `tests/unit/utils/label-fit-classic-test.js` (5) and `tests/integration/modifiers/fit-classic-labels-test.js` (2).
  - The first fixtures were wrong: the button was not positioned, so labels never overflowed. Fixed to match the app's
    layout, with a precondition that the label overflows. The modifier tests also require that an inline size was
    written.
  - Falsified with a no-op `applyClassic`: the fitting tests fail; keep-size and text-only pass, as they should.
- Seen, not changed: on "Top Page" the folder-corner marker covers the last letter. The label fits; the marker
  overlaps it.
- **Local adversary review of the label fit: nothing Critical or High.**
  - Fixed: a downloaded font (OpenDyslexic, Architects Daughter) can arrive after the first fit, so the modifier now
    also refits on `document.fonts` `loadingdone`. Not measured in a probe.
  - Fixed: the comments that said labels never shrink (`utils/button.js`, `models/board.js`, the `app.scss` label
    rule) now describe the new behaviour. The two JS blocks kept their length, so the lint anchors hold. The
    `label_fit.js` header and the `applyClassic` note about `.no_image` labels are corrected (hidden-symbol and
    text-only-board labels are not clipped, `overflow: visible`).
  - Fixed: the "added later" modifier test could pass without the observer, because the insert-time frame was still
    pending. It now waits two frames first, and a text-change test is added. Falsified by removing `observe`: both
    fail; with it, 3 of 3 pass.
  - Open, Traci's call: `scripts/speak-label-size-qa.mjs`, a manual check, asserts no labelled button carries an
    inline font size and all labels render at one size. It now fails by design under the new decision.
  - Low, not changed: a shrunk label sits at the top of its fixed-height box, a little higher than its neighbours. A
    label 1px over (`FIT_TOLERANCE_PX`) stays 1px clipped. A board shown by a class change on a parent, with no
    resize, would not refit; no concrete path was found.
  - Accessibility note: the 9px floor is below the 14px cited for the old rule. It matches label_fit's Modern floor
    and only applies to a label that would otherwise be cut.

### Canonical reviews, round 5, and the falsification of their findings (2026-12-06)

- `REVIEWED=range origin/develop (835da73f0a5ca6180e6a5dad5027cfbfc52a5fc1) ... traci/fix/mobile-ui-issues (6a153198859f16693e81684979937dd32dcb8377) in /Users/traciday/Documents/GitHub/lingolinq/LingoLinq-AAC-mobile-ui-issues`
  - `/review-pr`: Approve with follow-ups.
  - `/adversary-review`: ship with follow-ups.
  - Neither found anything to fix before merge.
- Full suite at 6a1531988, run alone: 5,570 tests, 0 failed, 37 skipped, 5 todo.
- A reviewer told to disprove the three new Lows found:
  - **Edit-mode labels not refitted when buttons resize in place: REFUTED in practice.**
    - Edit mode draws `LabelField` inputs (skipped) unless the grid is very dense (`editModeNormalText`,
      `controllers/board/index.js:1291-1293`).
    - Every live width change in edit mode re-renders: rows and columns, the `really_small_text` branch flip,
      `hide_label`. Window resize is handled, and the sidebar is speak-mode only.
  - **The highlighted-button clone triggers two fits per press: CONFIRMED, negligible, opt-in**
    (`highlighted_buttons`, default 'none').
    - The fit on append is needed: the clone carries its button's fitted size but shows the override label.
    - Not changed. The modifier comment now says why.
  - **The 4-pass step-down: CONFIRMED in theory, NOT REPRODUCED.**
    - A temporary sweep (not committed) used the app's real `.really_small_text` rule (padding 10px, 14px base) over
      10 words and button widths 18 to 60px: no label was left clipped above 9px.
    - Not changed. The unit test added for it passes on the current code, so it is kept as a guard, not a red test.
- `scripts/speak-label-size-qa.mjs` is still waiting on Traci: rewrite it to the new rule, or retire it.

### Folder-corner markers over labels: work in progress, NOT committed (2026-12-06)

Traci: "make sure the labels shrink to show regardless of folder corners". The corner marker (`.action_container` on
folder, link, app, integration and webhook buttons, `position: absolute` top-right) covers a label drawn on top.

**Uncommitted in this worktree:** `utils/label_fit.js` (corner room plus Range-based text width, scale-corrected)
and three corner tests in `tests/unit/utils/label-fit-classic-test.js`.
- The red run on the committed code fails tests 5 and 6 for the right reason; with the change, 9 of 9 pass and the
  modifier tests pass.
- The probe on the real Basic board at 375, 393 and 440px: no label cut, no text under a marker. "Top Page" got padR
  14px at 11px.

**Not committed, because the local adversary review found:**
1. **High, CONFIRMED in code and CSS, pixel figures computed not measured.** `cornerInsets` decides the side by
   comparing the marker with the label's midpoint.
   - Markers are always pinned right (`.button .action_container { right: 2px }`). A 30px link or app marker on a
     button about 58px wide crosses the label's midpoint and is treated as a left marker: about 51px of left padding
     on a 52px label, and the word disappears at the 9px floor.
   - Fix: take the side from the marker's position in the BUTTON, or always the right given the CSS, and add a narrow
     button test.
2. **Medium.** The highlight clone (`services/app-state.js` ~4737, jQuery `.clone()`) copies the inline padding but not
   the `_lf_corner` expando, so the padding doubles. Fix: record the reserved room in a `data-` attribute that survives
   cloning, and clear by it.
3. **Low to Medium.** The padding is `existing + inset`; it should be `max(existing, inset)`, since the inset is
   measured from the border edge. Dense grids over-shrink.
4. **Low.** In edit mode `.action` (padding and border) paints below `.action_container`'s box. Include child rects in
   the marker's area.
5. **Low.** One style recalc per cornered label: read the padding in the read pass. Stale padding if `link_disabled`
   is added after render (unverified).

**Also this stretch**, the reason for stopping (Rule #0 item 13):
- my test fixtures were wrong twice (an unpositioned button; a label at the bottom where I assumed the top);
- a zsh word-splitting slip, twice;
- `8a15401bc` was committed without running `lint:js:ci`, which flagged its padded-loop test (`qunit/require-expect`).
  The fix, `assert.expect`, is in the uncommitted test file.

**Next session:**
- apply fixes 1 to 4 with red tests, including the narrow button, the clone and padding plus marker;
- probe the real board at 6 columns with link and app markers;
- local review, commit;
- full suite, round 6 of the required reviews;
- install on the phone.

Still waiting on Traci: delete `scripts/speak-label-size-qa.mjs`.

### Folder-corner markers: finished, slowly (2026-12-06)

Traci: "proceed with the three smaller fixes and implementing the folder-corner fix correctly. move slowly so you don't
introduce flaws." Each step below had its own test written first and run red before its change, and a run after.
Runs that collided with another session's tests on port 7357 (`EADDRINUSE`, worktree `LingoLinq-AAC-image-finding`)
were retried; none is counted.

**Fixes (label_fit.js `applyClassic`)**
1. Marker side.
   - The first fix, marker centre against button centre, still failed below about 34px: the third-round review
     found it, and the 32px test proved it red.
   - Markers are now always right-hand. Every `.action_container` rule anchors with `right:`; there is no left
     placement and no RTL board layout. The unreachable left-side code is removed.
2. Clone doubling. Corner room is marked with a `data-lf-corner` attribute, which `cloneNode` and jQuery `.clone()`
   carry, and clearing goes by the attribute. The first clone test passed for the wrong reason once fix 3 landed, so
   it was rewritten: the clone's marker shrinks, and its padding must follow. Falsified with clearing disabled: fails.
3. `max(own, inset)` instead of `own + inset`.
4. The marker area is the container rect plus its visible descendants (the edit-mode `.action` paints below the box).
5. A reach that covers the whole label (room 0 or less) used to skip the label. Now
   `text > room + FIT_TOLERANCE_PX` applies at any room, and the estimate reaches the 9px floor.
6. Clearing before the text-only check, and only what the fit wrote: font-size writes are marked `data-lf-size`.
   - The review's literal suggestion (clear the font unconditionally first) would have wiped every text-only label's
     build-time size (`capabilities.fit_text`). A new test pins that, and it fails with the unconditional clear.

**Traci's decision for words that cannot fit beside the corner even at 9px: "allow under the corner".**
- First implemented as "release the room and refit to the full width". Measured on Quick Core 60 at 393px, that grew
  the words and pushed their last letters under the marker: "help" 12px, 8.6px under; "who" 13px, 9.1px under.
- Keeping the room and the floor (the word starts at the left edge, the overflow runs under the marker) left less
  under: "help" 9px, 2.3px; "who" 9px, 1.4px.
- The release step was removed. The test now asserts 9px, room kept, and starting at the left edge.

**Measured on the real Basic board (Chromium, the app's `--safe-*` unset, insets 0):**
- CommuniKate, 5 columns, 375/393/440px: nothing cut, nothing under a corner. "Top Page" at 11px beside its marker.
- Quick Core 60 (10 columns) and 84 (12 columns) at 393px:
  - no label left-padded;
  - no word above 9px under a corner by more than 1px (the 1px fit tolerance allows a measured 0.3-0.45px graze);
  - every floor word starts at the left edge;
  - 19 and 35 words still overrun a corner at 9px: they cannot fit in about 27px even at the floor.

**Tests:** 18 unit and 3 integration, all passing. `lint:js:ci` OK. The uncommitted `assert.expect` fix for
`8a15401bc`'s padded-loop test is included.

**Reviews:** three local adversary passes on this change. Nothing Critical, High or Medium is left; earlier rounds
found two Highs, both fixed above.

Low, left as is:
- In edit mode on `really_small_text` boards all markers are visible, including talk, so labels shrink a little more
  than in speak mode.
- A bottom label whose top only just touched a marker may keep room after shrinking.
- A shrunk label sits at the top of its fixed-height box.

### Merging develop 97a78a13b (2026-12-06)

develop gained five commits, including #1483 (b58bf1c12, Traci): "board picker, preview window and phone navbar fit
small screens".
- At 767px and below the phone navbar is one row: the brand, View and the menu button.
- The gear, tour disc and Beta tab move into the menu as "Settings", "Take a tour" and "Beta feedback", and the menu
  is sorted alphabetically.
- Signed-out pages use one 44px top offset.

That overlapped this branch's 00d2f7eb6 (View beside the menu button, "Home Tour" in the drawer) and caused 16
conflicts.

**Traci's decisions:** keep develop's "Take a tour" and remove this branch's "Home Tour" (handler, action and
`home-tour-drawer-link-test.js`, removal approved); remove the Display Design drawer link, which is retired. Also
delete `scripts/speak-label-size-qa.mjs`, which asserted the retired "labels never shrink" rule (approved).

**Resolution, file by file:**
- **Navbar component:** develop's version, minus Display Design (link, handler, `openDisplayStyle` and
  `closeDrawerAndDisplayStyle`; nothing else calls them), Home Tour, this branch's `onHomePage`, the
  `app-navbar__home-actions--home` class, and the `router` injection only Home Tour used. Now identical to develop
  apart from the Display Design removal. The unused `home_tour_drawer_link` English key was removed (en.json still
  valid).
- **`_view-switcher.scss`:** develop's, identical to develop. This branch's row-drop variables (`--ll-navbar-extra`,
  `-row-pad`, `-row-drop`) and the Modern pulls are gone with it, since develop removed their cause (the Beta tab
  over the row). An orphaned 767-1024 "menu opens leftwards" hunk was removed too.
- **`app.scss`, 10 conflicts:**
  - develop's values plus this branch's status-bar and notch terms: signed-out offset `calc(44px + var(--safe-top))`;
    header and `#inner_header` at `calc(70px + var(--safe-top))`; navbar at 70px; Basic's Beta tab notch-aware `top`
    plus develop's hide at 767px and below;
  - develop's one-row phone navbar block without its Display Design link CSS;
  - develop's dark-board comment.
  - Seven leftover references to the removed variables were put back to develop's plain values; the safe-area terms
    were kept.
  - This branch's rule hiding the home tour disc at 1024px and below ("Home Tour is in the drawer") was removed.
    Otherwise home would have had no tour entry from 768 to 1024px, since "Take a tour" shows only at 767px and
    below.
  - The dead gear-position rule was removed (develop hides the gear at 767px and below).
- **Learnings archive:** both sides kept.

**Checked:**
- Template lint is clean.
- Tests: develop's drawer tour 5 of 5 and View menu 2 of 2; this branch's labels 18, modifier 3, landing 7, search 2,
  side insets 6.
- Probe on the merged dev build, Modern home at 393px with a 59px status bar:
  - brand, View and menu sit below the status bar;
  - the menu has "Take a tour" once, and no "Home Tour" or "Display Design";
  - the tour disc shows at 900 and 1000px and hides at 767px and below, so there is exactly one tour entry at every
    width.

**Local lint caveat, found here:** this worktree's `node_modules` is a symlink to `LingoLinq-AAC-safe-area`, so
`eslint-plugin-lingolinq` resolves there and `lingolinq/no-orphaned-action` indexes THAT worktree's `app/`.
- It reported `closeDrawerAndStartTour` as orphaned although line 121 calls it by name, `send('closeDrawerAndStartTour')`.
- develop's own copy reported three such warnings for the same reason.
- CI uses its own `node_modules`, so this is local only. Every other rule in this session's lint runs was unaffected.

### Round 6 /review-pr: an unclosed comment from the merge (2026-12-06)

- `REVIEWED=range origin/develop (a8d1b642b96b5487c4f78e202adc58175f6dce98) ... traci/fix/mobile-ui-issues (bb0df7bfcf102a9df9752ffa8f07cf4454281e93) in /Users/traciday/Documents/GitHub/lingolinq/LingoLinq-AAC-mobile-ui-issues`
- `/review-pr`: Request changes, one High, CONFIRMED.
  - Resolving app.scss conflict #2, I retyped develop's `margin-top: 0 !important; /* override ... variants. */`
    line from a display cut off at 200 characters and lost its closing `*/`.
  - The comment then swallowed the next line, `overflow-x: hidden !important;` on `#within_ember #content`, on every
    signed-in page. It compiles without error, so neither lint nor the build caught it.
- Fixed: ` */` restored, and the line is now identical to develop's. Checked in the dev build's compiled CSS.
- A scan of every line this branch adds under `styles/` for a comment opened and not closed before a declaration
  found only this one.
- Lesson: never retype a line from a truncated display. Take it from the file (`git show origin/develop:<path>`).
- `/adversary-review` round 6 (same REVIEWED line): one finding, the same unclosed comment (High, CONFIRMED by
  compiling it with the repo's `sass`). Verdict: "Once that line is fixed, ship." Otherwise clean:
  - develop's one-row navbar and "Take a tour" are intact;
  - "Home Tour" and Display Design are fully removed, with no orphaned handler, variable or rule;
  - the navbar clears the status bar, and Basic's Beta tab hides at 767px and below and tucks under the notch above;
  - develop's #1484 dark-board fix is intact;
  - the label fit cannot hide a word or loop;
  - sign-in, offline/media and board sizing are untouched since the round-5 approval.
- Both round-6 passes asked for the same fix, ` */` back on app.scss:1301. 50dd0a84b makes exactly that change; its
  only app change against bb0df7bfc is that line, and the compiled CSS has `overflow-x: hidden !important` back.

## 2026-12-06: Codex P2 on #1490, `@property --topbar-height`

- **Finding (Codex, verified):** `controllers/board/index.js` `_updateFromSpeakBarResize` read `--topbar-height` with `parseFloat`. This branch made `:root`'s value `calc(68px + var(--safe-top))` and registered it with `@property` so it resolves to px. Safari and WKWebView before 16.4 (the app's deployment target is iOS 14.0) and Firefox before 128 have no `@property`, so the read got text, then NaN, then the `header_height` size preference. That is a regression against develop, which had a literal `68px`.
- **Effect (Low):** in speak mode, `extra_header_height` / `--speak-bar-extra` came out about one status-bar height too large on notched phones. On the Basic board the `#sidebar` / `#sidebar_tease` margin shifts down; on the older board page the grid height is off. `computeHeight` on board-alt cancels `extra`. No data or flow impact.
- **Red-team review** (adversary-local, read-only): real, Low. The fix is safe. Removing `@property` changes no CSS consumer: every setter is a valid length, `:root` always defines the property, and nothing transitions it. A probe in `body` reads the same `:root` value as `documentElement`. There is no ResizeObserver loop.
- **Fix:**
  - `utils/safe_area.js` `topbar_px()` measures the variable with the same probe as `safe_top_px()`.
  - The controller read uses it (line-count neutral).
  - The `@property` block is removed.
- **Tests:**
  - `tests/unit/controllers/board-index-speak-bar-extra-test.js` passed with `@property` present, went red with `@property` removed and `parseFloat` kept (Chrome then behaves like iOS 16.3), and passes with `topbar_px`.
  - `safe-area-test` gains a `topbar_px` case.
  - Related filter: 14/14.
