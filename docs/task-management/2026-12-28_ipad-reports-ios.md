# iPads report iOS: the full switch after #1201 (2026-12-28)

Branch `traci/fix/ipad-reports-ios`, stacked on `traci/fix/ipad-detection` (PR #1608, head 3a75e0ba4); rebase onto
develop once #1608 merges. Traci chose the full switch on 2026-12-28: `capabilities.system` reads "iOS" on an iPad,
as #1201's plan first proposed (option A in `2026-12-18_ipad-detection.md`).

Rule #0 item 12 applies (offline file handling in `services/persistence.js`): fact sheet, red tests first,
proposal review before editing.

## Key point: the iPhone app is the iPad app's proxy

The iPhone app already runs with `system == 'iOS'` and `installed_app` true. Every `system == 'iOS'` reader in the
installed app therefore does on the iPhone today what it would do on the iPad after the switch. Measuring on the
iPhone (iPhone 18 Pro Max, test bundle `com.lingolinq.app.tracitest`) settles the app-side questions; the iPad
simulators settle the iPad-only ones (layout, iPad Safari).

## Fact sheet (in progress)

The three readers that blocked the switch (re-read 2026-12-28 at 3a75e0ba4):

1. `utils/speecher.js:381-393` `adjusted_rate`: with `system == 'iOS'`, browser Safari or App, and no `system_version`
   (or one below 9), the rate is multiplied by 0.2 unless the voice is `tts:` or `force_default`. An iPad's Mac user
   agent has no iOS version. CONFIRMED (code). Needs: a `system_version` for iPads.
2. `utils/speecher.js:156-163` `device_voices`: `system == 'iOS' && installed_app` empties the list. CONFIRMED (code).
   The shell's `www/tts_bridge.js` (mobile `9cccac9`, lines 135-155) sets `window.polyspeech`, whose
   `getVoices()` returns the voices from Capacitor TTS `getSupportedVoices()`. So the iPhone app very likely shows no
   device voices today. ASSUMED until measured on the iPhone.
3. `services/persistence.js:433-440` and `:1335-1339`: on iOS, a cached file whose `local_filename` contains `%` has
   its `local_url` passed through `encodeURI`. `local_filename` is built from the URL's last segment after
   `decodeURIComponent` (`:1722`), so a `%` survives only when the URL held `%25`. Under Capacitor the file URL comes
   from `convertFileSrc` (`utils/capabilities.js` `get_file_url`). Whether `encodeURI` breaks or is needed there is
   ASSUMED until measured on the iPhone.

## Device measurements

### iPhone app baseline, 2026-12-28 (CONFIRMED)

Build: dev.lingolinq.com's bundle (`application-27ebaac5...js`, without #1608) in mobile `9cccac9` with a
temporary `[IOSPROBE]` script in `www/index.html` (throwaway worktree `lingolinq_mobile-develop-app`, never
committed). iPhone 18 Pro Max, iOS 18.7, bundle `com.lingolinq.app.tracitest`, signed out. Log:
`launch1.log` in the session scratchpad.

- `capabilities`: `system` iOS, `system_version` 18, `browser` App, `installed_app` true, `mobile` true.
- **Voices: the bridge has 193 voices; `speecher.device_voices()` returns 0.** Same at 15 s and 40 s
  (`Capacitor TTS ready, voices=193` logged before both). So the iPhone app offers none of the phone's voices
  today: `speecher.js:159-163` empties the list for every iOS installed app. The bridge speaks with the chosen
  voice: `voiceIndexFor` in `www/tts_bridge.js:64-80` matches `utterance.voice.voiceURI` against its list.
- **File links: `encodeURI` breaks a file whose name has `%`.** `write_file('image', 'probe%20pct.png')` returned
  `.../probe%2520pct.png` (the OS already percent-encodes the `%`). That link loaded; `encodeURI` of it
  (`.../probe%252520pct.png`) failed. A plain name loaded both ways. So `persistence.js:433-440` and `:1335-1339`
  break such cached pictures and sounds in the iPhone app today.
- Speech rate: `adjusted_rate(1.0, <bridge voice>)` = 1.1 and `adjusted_rate(1.0, 'default')` = 1.1 with
  `system_version` 18. The 0.2x path needs a missing or < 9 version, which an iPad would have.
- Noise, pre-existing: the filesystem bridge logs `OS-PLUG-FILE-0010` ("Directory ... already exists") for the
  image, sound and json folders at start-up.

**Consequence:** two of the three readers that blocked the switch are not iPad hazards but bugs the iPhone app
already has. Fixing them fixes the iPhone app; the switch then only adds the iPad to code that works.

## Status 2026-12-29

#1608 merged (76e9280ab, 2026-12-28) and PR A merged as #1688 (4ba1f1033): the voice list and `%` file-link
readers above are fixed for every iOS app. Branch reset onto develop 4ba1f1033.

## Reader inventory at 4ba1f1033 (every `capabilities.system` / `system_version` / `ios_version` reader)

83 frontend lines in 22 files, read by three read-only reviewers in parallel; each finding below re-checked by me
(CONFIRMED = I opened the lines). "Safari" = iPad Safari, "app" = the iPad Capacitor app.

Shell facts: the Capacitor shell has no `window.cordova`, `window.plugins`, `window.device`, `window.nfc`,
`window.TTS`, `window.Keyboard` or `window.store` (its `cordova.js` is empty), and sets `wait_for_deviceready: false`.
So every Cordova-gated iOS branch is unreachable in the app and in Safari.

### Changes that matter

1. **Speech rate** (`utils/speecher.js:384-425`, CONFIRMED): as iOS, a device voice at rate >= 1 becomes
   `1.1 + (rate-1)*0.3` (1.0 -> 1.1, 2.0 -> 1.4), as on the iPhone. With NO `system_version` (or < 9) it becomes
   `rate * 0.2`. An iPad's Mac agent has no iOS version, and the iOS branch's version regexes do not match
   "Mac OS X 10_15_7". So the switch must set `system_version` itself: Safari's `Version/NN`, else 13 (an iPad
   reports a Mac agent only from iPadOS 13). Test it.
2. **Head-tracking gestures** (`controllers/user/preferences.js:593`, CONFIRMED): as iOS, the list adds "tongue" and
   "puff". Tracking is always the webcam `weblinger` (no native tracker in the shell), which never detects either
   (`public/weblinger/weblinger.js` has no such action). A user set up with one cannot select. The iPhone has this today.
3. **Scanning warning on iPad Safari** (`services/app-state.js:2054`, CONFIRMED): iOS, not installed, no screen
   actions -> a "keyboard may keep popping up" toast from `check_scanning`, which runs on every board change. The
   warning is stale: the scanner always uses a checkbox input (`utils/scanner.js:909`), and the native keyboard path
   needs `window.Keyboard` (`:1065`). iPhone Safari has this today.
4. **App launch action in the app** (`controllers/application.js:1200` -> `utils/capabilities.js:668`, CONFIRMED):
   as an iOS app, `:app` calls `capabilities.apps.launch`, which reads `window.plugins.launcher` unguarded and throws;
   today the iPad shows "App launches not available". The iPhone app has this today.
5. **Board width on iOS** (`controllers/board/index.js:517`, CONFIRMED code; effect ASSUMED): width comes from
   `$("header").width()`. On the Basic and Classic board the header is fixed full-width, so it equals the window.
   On board-detail the global header is not rendered, so the first `<header>` may be the board-detail header,
   narrower than the window. Needs an iPad check, portrait and landscape.
6. **External app buttons** (`services/app-state.js:4586`, `components/confirm-external-app.js:48,69`,
   `controllers/confirm-external-app.js:8,22`): an iPad now opens a button's iOS launch URL instead of its web URL.
   Right when the app is installed; ASSUMED an error tab in Safari when it is not. Same as the iPhone.
7. **First-touch speech unlock** (`utils/raw_events.js:463,477`): runs on iPad Safari and the app, as on the iPhone.
   Likely helps scanning and timed speech in Safari. Unmeasured on iPad.
8. **Minor, same as the iPhone:** 400 ms search debounce (`components/find-button.js:543`); the high-contrast symbol
   tuning (`controllers/application.js:2508`) now on in the app; the "Try the App" card hidden in the app and shown
   more in Safari (`components/dashboard/authenticated-view.js:457`); a dead audio-output selector
   (`preferences.js:1045`, `components/voice-output.js:85`) and Face ID wording (`preferences.js:641`) in the app;
   iPad landscape `screen` swap for eye-gaze log metadata (`utils/capabilities.js:2384,2424`).

### No effect (checked)

- IndexedDB (`utils/dbman.js:809-810`): on iOS new stores get no indexes, but no index is ever read (no `.index(`
  call in `app/`), and the upgrade runs only from `onupgradeneeded` (`:740`), so existing iPad Safari databases are
  untouched. The app uses SQLite.
- File links (`persistence.js` both copies): Safari has no local files; the app's are Capacitor links, kept as-is
  since #1688. `fix_url` returns early under Capacitor (`utils/capabilities.js:1483`).
- Billing (`utils/subscription.js:294`, `services/app-state.js:667`): needs `window.store` (cordova purchase plugin),
  absent; no IAP path is reachable.
- Server: sign-in sends `system`/`system_version` (`services/session.js:164-165`); the device keeps its first values
  (`session_controller.rb:1337-1338`, `||=`), read only by an uncalled report method. Labels in logs and voice
  reports change from Mac to iOS for new devices.
- Every Cordova-only branch (NFC, audio mode, brightness, keyboard accessory, sharing, iCloud, TTS plugin).

### Existing test that encodes the old decision

`tests/unit/utils/platform-detect-test.js` asserts `system` "Mac" for iPad Safari (test 1) and the iPad app
(the `ios_device` test). The switch changes that specification, so rewriting those two assertions needs Traci's
explicit approval (Rule #0 item 14).

## Decisions (Traci, 2026-12-29)

- Approved: rewrite the two `platform-detect-test.js` assertions that expect "Mac" for an iPad (spec changed).
- Switch both iPad Safari and the iPad app.
- Fix in this PR, for iPhone and iPad: the head-tracking gesture list, the stale scanning-keyboard toast, and the
  unguarded app launch. The rest of "Changes that matter" (5 to 8) are recorded; 5 and 6 get an iPad check.

## Proposal

1. **`utils/platform_detect.js`:** a new branch, after the iOS one, for `is_ipad_with_mac_agent(navigator, window)`:
   `mobile` true, `system` "iOS", the browser chosen exactly as the iOS branch does (shared helper used by both, so
   App / Chrome (CriOS) / Safari stay one rule), and `system_version` from Safari's `Version/NN` when it is 13 or more,
   else 13 (a Mac agent on an iPad means iPadOS 13 or later). `ios_version` stays unset: its one reader
   (`speecher.js:708`) only acts below 9. The Mac branch then only ever sees Macs, so its `mobile` test goes; the
   `ios_device` / `ios_app` lines and their comment are updated, values unchanged for every device.
   Alternative considered: keep the Mac branch and set `system` there. Rejected: the browser rule would then exist
   twice and the iPad would be half Mac, half iOS in one block.
2. **`controllers/user/preferences.js:593`:** the iOS gesture list needs the native tracker,
   `capabilities.head_tracking.available` (set only by a native plugin; webcam tracking is `window.weblinger`),
   instead of `head_tracking_capable` (true for the webcam too). Without it, iOS falls to the weblinger list.
   Line-neutral (10 `.eslint-todo` rows in the file).
3. **`services/app-state.js:2054-2056`:** remove the stale warning; the three lines become a comment of three lines
   saying why (75 `.eslint-todo` rows in the file, so line-neutral). The i18n key stays in the locale files.
4. **`utils/capabilities.js:668`:** guard `window.plugins && window.plugins.launcher && ...[method]`, so a missing
   launcher rejects with the existing "launching not available" error; `application.js:1205` then shows
   "App failed to launch". Same line.

Red tests first (each must fail on develop for the stated reason):
- platform detect: iPad Safari (Version/17.5) -> iOS, Safari, mobile, system_version 17; iPad app (no Version) ->
  iOS, App, 13; iPad Chrome (CriOS) -> iOS, Chrome; a Mac unchanged. Plus the two approved assertion rewrites.
- speech rate: `adjusted_rate(1.0)` with the iPad Safari and iPad app capabilities from detection is 1.1, not 0.2
  or 1.0.
- gestures: iOS with only the webcam tracker offers no "tongue"/"puff"; iOS with a native tracker keeps them.
- scanning: `check_scanning` on iOS, not installed, no screen actions, shows no warning.
- launch: `capabilities.apps.launch` with no `window.plugins` rejects instead of throwing.

After: the related suites (platform detect, speecher, preferences, app-state, capabilities), lint, then the iPad
simulator: Safari against a local server for the board and board-detail widths (5) and an external app button (6).

## Red tests (before any code change, develop 4ba1f1033)

All fail for the stated reason:
- `tests/unit/utils/platform-detect-test.js`: iPad Safari system `Mac` (expected `iOS`); the new test gets
  `[true, 'Mac', 'Safari', undefined]` (expected `[true, 'iOS', 'Safari', 17]`); the iPad app `Mac` (expected `iOS`).
  The two rewritten assertions are the ones Traci approved.
- `tests/unit/utils/ipad-ios-speech-rate-test.js` (new): rate 1 where iOS gives 1.1, in Safari and the app.
- `tests/unit/controllers/preferences-ios-expressions-test.js` (new): webcam-only iOS offers "tongue". The
  native-tracker case passes today and guards the list that stays.
- `tests/unit/utils/capabilities-app-launch-test.js` (new): "threw: Cannot read properties of undefined (reading
  'launcher')".
- `tests/unit/services/app-state-scanning-ios-warning-test.js` (new): the keyboard warning, twice for one scan start.
  (First run failed on the test's own stand-in user, which had no `reload`; fixed in the test before counting it.)

## Proposal review (`adversary-local` on the proposal, 2026-12-29; each finding checked by me)

No Critical or High.
1. Medium, CONFIRMED: the launch test could not go green. `mini_promise.then` rejects the next promise even after a
   reject handler runs (`utils/capabilities.js:2259-2261`), so `await` threw. Test changed to read the rejection
   from the handler.
2. Medium, CONFIRMED: `1.1 + 1.0*0.3` is 1.4000000000000001; the 2.0-rate assertion now allows 1e-9.
3. Medium, CONFIRMED: the switch would show the Face ID notes ("Apple Face ID supports native head tracking / limited
   eye gaze") in the iPad app, against the 2026-12-21 decision recorded in
   `tests/unit/controllers/user-preferences-ios-app-test.js`, and they are untrue on the iPhone too (no native
   tracker). Traci, 2026-12-29: "do whatever is best practice here". Decision: show them only when a native tracker
   exists (`ios_app` in `controllers/user/preferences.js` also needs `capabilities.eye_gaze.native` or
   `capabilities.head_tracking.available`), so today neither phone nor tablet shows them; the general tracker notes,
   which are accurate, show instead. That rewrites that test's iPhone and iPad-app assertions; I take her answer as
   the approval Rule #0 item 14 asks for, and say so in the PR.
4. Low/Medium, CONFIRMED: `capabilities.head_tracking.listen` is always the webcam tracker
   (`utils/capabilities.js:583-584`, `Object.assign` over the native object), so "tongue" and "puff" cannot fire even
   with a native tracker. Fix: drop them from the iOS list (it then equals the webcam list); my second gesture test
   now asserts that. Saved values: Traci, 2026-12-29: "follow best practices for how to make this functional".
   Decision: a person on expression selection whose saved expression is missing or one no tracker detects gets
   dwell (hover) selection instead (`buttonTracker.dwell_selection`, `services/app-state.js:2099`, which
   `utils/raw_events.js` reads at :712 and :2300), so they can still select; the picker shows "- Select -" for a
   supporter to choose again.
5. Low, PLAUSIBLE, recorded: a Mac reporting touch points (browser touch emulation, Vision Pro) is now iOS, not
   only mobile. No real user; not changed.
6. Low, CONFIRMED, for the PR: iPad speech goes from rate 1.0 -> 1.1 at default and 2.0 -> 1.4 at fast, as on the
   iPhone.
7. Low, CONFIRMED: the scanning test left `buttonTracker` settings changed by `check_scanning`; it now restores
   every one it sets.

Pre-existing, seen here, recorded: `components/dwell-tracker.js:316` and `utils/raw_events.js:715` test
`e.expresssion` (three s's), so the "a smile also counts for smirk" line never matches; the webcam tracker maps
smile to smirk itself (`public/weblinger/weblinger.js:1377`).

## Change (2026-12-29)

- `utils/platform_detect.js`: an iPad branch after the iOS one (`is_ipad_with_mac_agent`): mobile, `system` "iOS",
  browser from the new shared `set_ios_browser` (also used by the iOS branch), `system_version` from `Version/NN`
  when above 13, else 13. The Mac branch no longer sets `mobile`; `ios_device` is `system == "iOS"` (same values).
- `controllers/user/preferences.js`: "tongue" and "puff" lines replaced by a two-line comment; `ios_app` (the Face ID
  notes) also needs a native tracker. Line-neutral.
- `services/app-state.js`: the keyboard warning replaced by a three-line comment. Line-neutral. (A dwell fallback
  for unusable saved expressions was here first and was taken out after the final review; see below.)
- `utils/capabilities.js`: `window.plugins && window.plugins.launcher &&` on the launcher test. Same line.

## Tests after the change

- New and changed: platform detect 9, iPad speech rate 2, iOS expression list 2, preferences `ios_app` 3, app launch
  1, scanning and dwell fallback 2, dwell selection 3: all pass.
- Related suites, all completed, no failures: `ipad_detect` 3; `speecher` 83 pass / 4 skip; `preferences` 34;
  `app_state` 192 / 1; `app-state` 94; `capabilities` 105; `scanner` 81 / 4; `dwell` 11; `raw_events` 2.
- Mutations, each restored (`cmp` clean): the old `platform_detect.js` fails both speech-rate tests; dropping the
  version floor fails the app's (it has no `Version/`); the old `preferences.js` fails 3; the old `app-state.js`
  fails both scanning tests; the old `capabilities.js` fails the launch test; a dwell helper without the fallback
  fails 1.
- `lint:js:ci`: the same 3 findings plain develop has (`beta-feedback-form.js`, `controllers/user/index.js`); the
  changed files lint clean.

## iPad checks (WebKit, iPad Mac agent with 5 touch points, 834x1194 and 1194x834; this branch on :8199)

- Detection in the running app: `system` iOS, `system_version` 18 (from Version/18.5), browser Safari, mobile true.
- Board width (item 5): on the Basic board the first `<header>` is the full-width bar (834 / 1194), so
  `window_inner_width` equals the window. On board-detail it is `md-board-detail-header`, 0 wide there, so the
  `|| window.innerWidth` fallback gives the window (834 / 1194). No horizontal scroll; screenshots looked right.
  Item 5 does not occur on these pages.
- Not checked on a device: an external-app button with an iOS launch URL (item 6), the first-touch speech unlock
  (item 7), and the iPad app itself. Both match the iPhone's behaviour.

## Local adversary review of the change (2026-12-29, /adversary-review-local, two slices on the working tree; not the canonical /adversary-review)

No Critical or High. Each finding checked by me:

- **Medium, CONFIRMED, acted on:** the speak-mode dwell fallback (expression selection with a missing or undetectable
  expression -> `buttonTracker.dwell_selection = 'dwell'`) switched a person to timed selection with a dwell time
  nobody could see: Preferences hides Dwell Time and Dwell Cutoff while expression selection is chosen
  (`templates/user/preferences.hbs:1855-1890`), so it would be whatever was saved or 1000 ms, and a head-tracking user
  could select by accident. Test Dwell Tracking (`components/dwell-tracker.js:313`) kept the saved method, so the
  preview and Speak Mode disagreed. Silently changing an access method is the wrong practice for AAC, so the
  fallback is gone (and `utils/dwell_selection.js` with it). Instead Preferences says, beside the expression picker,
  "Pick a facial expression the camera can detect. Until one is picked here, selecting by facial expression will not
  select anything." (`expression_needs_choice` in `controllers/user/preferences.js`, key
  `pick_detectable_expression`), shown when expression selection has no expression or one not in the offered list.
  This is how the person's setup becomes usable again: a supporter sees why and picks one.
- **Low/Medium, CONFIRMED code, PLAUSIBLE effect, recorded:** iPad Chrome's browser is now "Chrome" (it was
  "Safari" under the Mac rule, since `/chrome/i` does not match "CriOS"), so it loses the audio replay workaround
  gated on `mobile && browser == "Safari"` (`utils/speecher.js:1071`). iPhone Chrome already gets "Chrome" and skips
  it today; the iOS app ("App") never had it. Matches the iPhone; not changed here.
- **Low, CONFIRMED, recorded:** with the Face ID notes off, the iOS app shows the general eye-tracker note, whose
  "(EyeX, Eyegaze Edge)" wording predates this change.
- **Low, CONFIRMED, recorded:** the evaluation report records the saved selection method (`utils/eval.js:2713`);
  with the fallback gone it matches what the device does again.
- **Low, test-only, recorded:** test cases for iPad Firefox and Edge (they read "Safari" or "Web browser", which no
  reader distinguishes); `subsystem` restored as `undefined` rather than deleted in the speech-rate test;
  `capabilities.weblinger_last_error` left set by a dwell case that has since been removed.

Checked clean by the reviewers: detection values for iPad Safari, Chrome, Firefox, Edge, the app, "request mobile
website", real Macs, the Mac desktop app and the iPhone; the `set_ios_browser` move changes nothing for the iPhone;
no non-iPad device changes; the launch guard and its one caller; `expressionList`; the `ios_app` / `in_ios_app`
gates; `.eslint-todo` anchors still point at the same code; no new user-facing text outside i18n.

## After the revision (2026-12-29)

- Tests: preferences controllers 23 (incl. the new note tests: tongue and none ask for a choice; smile and dwell
  selection do not), app-state 93, app_state 192 / 1 skip, dwell 7, platform detect 9, speech rate 2, launch 1,
  scanning 1: all pass. Template lint clean; `lint:js:ci` only develop's 3.
- In the running app (WebKit, iPad agent, 834x1194): with head tracking, expression selection and a saved "tongue",
  the Dwell/Eye Tracking card shows the picker at "- Select -" and the note below it; with "smile" the note is gone.

## Final local adversary review (2026-12-29, /adversary-review-local on the revised working tree; not the canonical /adversary-review)

No Critical or High. Each finding checked by me and fixed:
- **Low, CONFIRMED:** the note used "not in this device's list", so a saved "wink" on Android (left out of the
  Android list, yet detected by the webcam tracker, `public/weblinger/weblinger.js:1332`) was flagged though it
  selects. Now it checks the set no tracker detects ("tongue", "puff") or no expression.
- **Low, CONFIRMED:** with no tracker loaded (empty list) every saved expression, even "smile", was flagged, also
  for up to 15 s while the library loads. Fixed by the same change.
- **Low, PLAUSIBLE:** `role="status"` arrived together with its text, which screen readers may not announce. The
  status container is now always rendered and only its text is conditional.
Tests added for wink on Android and for a valid expression with no tracker. Preferences controllers 25 and dwell 7
pass; template lint clean; `lint:js:ci` only develop's 3; in the running app the note shows for "tongue" and not
for "smile".

## PR #1696 reviews (2026-12-29, all at 4453b46e6)

- **Codex connector:** completed, no findings.
- **Canonical `/adversary-review`** (PII preflight exit 0; `REVIEWED=PR lingolinq/LingoLinq-AAC#1696 at
  4453b46e603442f5569fa942d8e18d36be7bc28f`): approve, nothing to fix before merge. Posted on the PR.
- **`/review-pr` senior-dev pass** (PII preflight exit 0; same REVIEWED line): approve with follow-ups, nothing to fix
  before merge. Posted on the PR. This is a dual-review PR (core communication: speech output and access methods), so
  both passes were required; both ran.

Follow-ups, each weighed against its suggested fix; none changed here:
1. **iPad (and iPhone) Safari external-app buttons open the iOS launch URL, a custom scheme**
   (`services/app-state.js:4586`, `components/confirm-external-app.js:48,69`, `controllers/confirm-external-app.js:8,22`;
   schemes from `config/app_schemes.json` via `lib/app_searcher.rb:14`). With the app not installed, Safari shows an
   error. The suggested "fall back to the web link in Safari" would break the installed case, and a page cannot tell
   whether the app is installed. The right fix tries the app and opens the web link if the page stays visible. That is
   new behaviour for both devices, so it is a follow-up.
2. **The general eye-tracker note in the iOS app names Windows integrations** (`templates/user/preferences.hbs:1774`).
   The wording was already there; give it iOS wording when native gaze lands.
3. **`tongue`/`puff` appear in code once** (`expression_needs_choice`); the other mention is a comment. A shared
   constant only matters if a native tracker ever detects them.
4. **No render test for the note.** The computed property is unit-tested and the note was checked in the running app.
