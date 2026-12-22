# iPads report a Mac: what is left of #1201 (2026-12-18)

Branch `traci/fix/ipad-detection`, from develop 1ace9766d. Mobile App Readiness, Top 3 item 1
("iPads sync like desktops and time out; detect them as iOS"), and item 1.0 of the sync plan
(`2026-11-15_offline-sync-research-proposal.md`, 12.4), which comes before 1.2 (stall timeouts, #1212).

## What is already done (CONFIRMED)

- #1268 (2026-11-14) moved detection into `utils/platform_detect.js` and added `utils/ipad_detect.js`:
  an iPad with a Mac user agent (touch points > 1, or `Capacitor.getPlatform() === 'ios'`) gets
  `capabilities.mobile = true`, while `system` deliberately stays `Mac` ("`system` stays: see #1201",
  `platform_detect.js`, the `macintosh` branch).
- The sync's parallelism reads only `capabilities.mobile` (`services/persistence.js:2816`, `:3400`; the
  utils copy `:2822`, `:3427`), so iPads already sync with mobile parallelism. The Top 3 wording
  "iPads sync like desktops" is out of date.

## What is left

`capabilities.system`, `ios_version` and `system_version` on an iPad are `Mac` / unset / unset. 127 reads in
27 files (`grep` of `capabilities.(system|ios_version|system_version)`, excluding `platform_detect.js`).
Each must be checked before `system` changes on iPads, since some may rely on `Mac` on purpose.

## Fact sheet (four read-only reviewers by area; key lines re-read by me)

Contexts: (a) iPad Safari, (b) Home Screen web app, (c) native Capacitor app. The shell sets
`window.capabilities = {installed_app: true, ...}` before Ember (`lingolinq_mobile` `www/init.js:56-62`,
loaded before `app.js` in `www/index.html`), and defines no Cordova globals (`window.cordova`, `window.plugins`,
`window.TTS`, `window.device`, `window.Keyboard` are all absent). CONFIRMED.

Wrong on iPads today, and would be fixed by reporting iOS:
- `services/app-state.js:245` `no_linky = installed_app && system == 'iOS'` (CONFIRMED, re-read): in (c) it is
  false, so the iPad app shows the website, store badges, pricing, Register and support-site links that the iPhone
  app hides (App Store rule on outside links and purchase).
- `utils/platform_detect.js`: the macintosh branch never sets `browser = "App"`, so (c) reports a web browser.
- `components/support.js:54` tests the user agent itself, so the iOS support list never shows on an iPad.
- `utils/raw_events.js:463, 477`: the speech unlock on first touch is iOS-only; PLAUSIBLE that speech not started by
  a tap (scanning, dwell) is blocked on iPad Safari today. Needs a device check.
- `components/confirm-external-app.js:48-71`, `app-state.js:4586`: iOS app links fall back to web links.
- Login device record, telemetry and usage logs say "Mac".

Would break if iPads simply reported iOS (CONFIRMED, re-read):
- `utils/speecher.js:384-385` `adjusted_rate`: iOS with no `system_version` gets 0.2x speech rate. The iPad's Mac
  user agent has no iOS version.
- `utils/speecher.js:159` `device_voices`: iOS + installed app empties the voice list. Written for WebKit's speech
  engine; the app now speaks through the Capacitor bridge (`speecher` scope `window.polyspeech`), so iPads in (c)
  would lose their device voices. PLAUSIBLE: the iPhone app already loses them today (separate finding).
- `services/persistence.js:433, 1336` (and `utils/` copies): iOS encodes `local_url` when the file name has `%`;
  under Capacitor this may double-encode (PLAUSIBLE). Only (c), only names with `%`.
- Changes that need a device check: `controllers/board/index.js:517` (board width from the header on iOS),
  `capabilities.js:2384, 2424` (screen width/height swap in landscape), `controllers/application.js:1200` (app launch
  reaches an unguarded `window.plugins.launcher`, already a throw on iPhone).
- No stored data changes shape either way: file names and rows do not depend on `system` (no migration).

## Proposal

- **A. Report iOS on iPads everywhere**, with an iOS version floor of 13 (a Mac user agent on an iPad means
  iPadOS 13 or later; Safari's `Version/NN` gives the real one where present), `browser = "App"` in (c), and guards
  for the breakages above. The guards on `speecher.js:159` and the `%` encoding also change the iPhone app's speech
  voices and file URLs, so this touches speech and storage on iPhones and needs device checks on both.
- **B. Keep `system` as is; fix the readers that are wrong on iPads.** A small platform helper (`is_ios_device()`
  for a, b and c; `is_ios_app()` for c, from `Capacitor.getPlatform()`; the same helper sync-plan item 1.2 needs)
  used by `no_linky`, the native app's `browser`, and the support list. Speech, storage and layout stay as they are
  on iPads today. Analytics keep saying "Mac".
- Recommended: **B**. It fixes the store-review exposure with no change to speech or stored files, and builds
  the helper 1.2 needs. A's extra wins (analytics, the speech unlock, iOS app links) each need a device check and
  can follow one at a time.

## Decision and change (Traci chose B, 2026-12-18)

- `utils/platform_detect.js`: after the platform branches, `capabilities.ios_device` (system iOS, or an iPad with a Mac
  user agent via `is_ipad_with_mac_agent`) and `capabilities.ios_app` (`installed_app && ios_device`); in the iOS app
  `browser` becomes "App". `system` is unchanged ("Mac" on iPads).
- `services/app-state.js:245`: `no_linky = !!capabilities.ios_app`. For an iPhone this equals the old
  `installed_app && system == 'iOS'`; for the iPad app it turns on. Trace to the read: `detect_platform` runs when
  `utils/capabilities.js` loads (`:201`), before any service's `setup()`, so the flag is set before line 245 reads it.
- `components/support.js` `ios`: `!!capabilities.ios_device`. Required with the no_linky change: in the iOS app the
  support dialog shows only its iOS list (`support.hbs:22-23`), so without it the iPad app's dialog would be empty.
- `browser` readers that change behaviour (`speecher.js:385` needs system iOS; `:1071` needs "Safari"): neither
  applies to the iPad app, whose browser was "Web browser" (#1201's measurement). The change is label-only
  (telemetry, usage logs, device name "App for Mac").

Tests: `platform-detect-test.js` "an iPad or iPhone is an iOS device..." (red before, 8/8 after);
`support-ios-test.js` (red without the support change, 2/2 with it); the Support page twin is below. `app-state` setup has no test harness, so
the no_linky line is covered by the detection test plus the trace above. Lint gate: no new findings.

## Readers #1201 lists that the first fact sheet missed (re-read 2026-12-19, all CONFIRMED)

None needs a change: on the iPad app each is skipped, which matches what works in the Capacitor shell.
- `components/voice-output.js:85` `audio_target_available`: the output picker. The target is set only through
  `window.cordova.exec` (`utils/capabilities.js:936`), which the shell does not define, so it does nothing on the
  iPhone app either.
- `services/app-state.js:3220` mute warning: `capabilities.silent_mode()` (`utils/capabilities.js:1794`) needs the
  Cordova SilentMode plugin, so it always resolves false in the shell.
- `services/app-state.js:4533` native keyboard: also needs `window.Keyboard`, absent in the shell.
- `services/app-state.js:667` iOS purchase receipt check: the body is a TODO and does nothing.
- `services/app-state.js:2054` website only (`!installed_app`): the scanning warning about the keyboard popping up is
  not shown on iPad Safari. Left as is (Traci, 2026-12-19); switching it to `ios_device` is a one-line follow-up.
- `modifiers/autofocus-select.js:12`, the issue's visible symptom (typing on the sign-in page): fixed by #1268, since
  iPads have reported `mobile` true from then on.

Acceptance: the issue's "detected as iOS" is met by `ios_device` and `ios_app` rather than `system` (option B). The
device QA is tracked on the Mobile App Readiness checklist (iPad round), so the PR closes #1201.

## Local adversary review (2026-12-19, `/adversary-review-local`, two slices; the local substitute, not the canonical pass)

- **Medium, CONFIRMED, fixed:** the Support page (`controllers/support.js` `ios`) kept its own `/ipad|ipod|iphone/`
  user-agent test. With `no_linky` now on in the iPad app, `templates/support.hbs` (the `no_linky` then `ios` nesting)
  showed an empty resource card there: no Contact, FAQ or Speak Mode intro links. The same defect the dialog fix
  addressed; this reader was missed because the first sweep listed readers of `capabilities.*`, not user-agent tests.
  Now `!!capabilities.ios_device`; `tests/unit/controllers/support-ios-test.js` (red on `null` before, 2/2 after).
- **Low, CONFIRMED, fixed:** no case kept `no_linky` off for an installed app on a Mac; added to the detection test.
- **Low, CONFIRMED, not changed:** `app-state.js:245` itself has no test (no harness for `setup()`); the detection
  test covers what it reads. A fresh iPad app install is named "App for Mac" (cosmetic; existing device keys are
  kept, so no per-device preferences are orphaned).
- **Low, CONFIRMED, pre-existing:** "Not Hearing Anything in Speak Mode?" links to the generic contact form on every
  iOS device (`components/support.hbs:24, 38`).
- Refuted: `ios_app` true on a real Mac (needs `installed_app`, which no web page sets, plus touch points > 1 or
  Capacitor reporting `ios`); `ios_app` going stale (`installed_app` is set once before `detect_platform`).

## Follow-ups (not in this change)

- **iPhone app voice list (PLAUSIBLE, needs an iPhone check):** `speecher.js:159` empties `device_voices` for
  `system == 'iOS' && installed_app`, written for WebKit's speech engine. The app now speaks through the Capacitor
  bridge (`window.polyspeech`), so the iPhone app likely shows no device voices to pick.
- iPads still report "Mac" in telemetry, usage logs and the login device record (labels only).
- Device checks for option A's other differences if wanted later: the first-touch speech unlock
  (`raw_events.js:463, 477`) for scanning and dwell on iPad Safari; iOS app links (`confirm-external-app`).
- Pre-existing: `capabilities.apps.launch` reads `window.plugins.launcher` unguarded (throws in the Capacitor app).

## Second local adversary review (2026-12-21, `/adversary-review-local`, two slices; the local substitute, not the canonical pass)

Run because the fix commit 6910839be (Support page) came after both the Codex review (5d7d32e5a) and `/review-pr`
(e6331d3db). Slices: detection (`platform_detect.js`, `app-state.js`, the detection test); the fix commit plus the
develop merge 03a2e99e2.
- No Critical, High or Medium finding. The merge changed none of this branch's code paths. Both new Support tests
  fail if the fix is reverted (reviewer's mental mutation); every device combination of `no_linky` and `ios` keeps
  the Support card populated.
- **Low, CONFIRMED by me, PRE-EXISTING (found by both slices):** `controllers/user/preferences.js:641-643` computes its
  own `ios_app` as `capabilities.system == 'iOS' && capabilities.installed_app`, false in the iPad app, so Preferences
  there shows the non-iOS head-tracking and eye-gaze text, no Apple speech note, and when `native_eyegaze_capable` is
  false a "Windows app" `LinkTo @route="download"` (`templates/user/preferences.hbs:1767-1789`, `:1966`, `:2005`).
  `:542` has the same `system == 'iOS'` test. Not touched by this branch (no diff in that file). Same class as #1201:
  a reader missed by the sweep. Decision for Traci: fix in this PR (read `capabilities.ios_app`) or record as a
  follow-up.
- **Fixed (Traci, 2026-12-21: option 1, after an adversarial check of the first fix):** a first fix pointed the
  controller's `ios_app` at `capabilities.ios_app`; a fresh reviewer showed it would show the Face ID gaze and
  head-tracking notes in the iPad app, which are false there (the app has no native gaze or head tracker: no
  Cordova plugins, nothing sets `capabilities.eye_gaze.native`; false on the iPhone app today too). Option 1:
  `ios_app` keeps its `system == 'iOS'` test and gates only those Face ID notes; a new `in_ios_app`
  (`capabilities.ios_app`, on the same line, line-neutral against `.eslint-todo`) shows the two Apple speech-engine
  notes (`templates/user/preferences.hbs:1966`, `:2005`) and hides the "Windows app" eye-tracker note in any iOS app
  (`:1775`, `(or this.native_eyegaze_capable this.in_ios_app)`). Test
  `tests/unit/controllers/user-preferences-ios-app-test.js` (3); mutations: `in_ios_app` on the old test fails the
  iPad case; `ios_app` on the new flag fails "Face ID notes stay off" (restored, `cmp` clean). Preferences
  controller tests 18/18; `lint:js:ci` new=0; template lint clean.
- **Follow-up (recorded, Low, pre-existing on the iPhone app):** the Face ID notes (`ios_gaze_tracking`,
  `ios_head_tracking`) claim native tracking the app does not have; reword or gate them on native tracking when
  native eye gaze lands (Mobile App Readiness, native eye gaze item).
- **Not changed, recorded:** `preferences.js:542` (`dwellList`) and `:593` (`expressionList`) also test
  `system == 'iOS'`, but they choose which native tracking modes are offered, not text. Offering them in the iPad app
  needs a device check that the native gaze and head tracking work there; changing them unchecked would offer
  options that may not work.
