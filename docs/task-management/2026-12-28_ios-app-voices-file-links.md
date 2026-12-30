# The iPhone app: no device voices, and cached files with `%` in the name fail (2026-12-28)

Branch `traci/fix/ios-app-voices-file-links`, from develop 23a440a3e. PR A of two (Traci, 2026-12-28): these two
iPhone app bugs first; the iPad switch to `system == 'iOS'` follows on `traci/fix/ipad-reports-ios`
(`2026-12-28_ipad-reports-ios.md`), since an iPad reporting iOS would inherit both.

`/fix-proposal` applies (offline file handling).

## Device measurements (iPhone 18 Pro Max, iOS 18.7, 2026-12-28; CONFIRMED)

Test app `com.lingolinq.app.tracitest`: dev.lingolinq.com's bundle (`application-27ebaac5...js`) in mobile `9cccac9`
with a temporary `[IOSPROBE]` script in `www/index.html` (throwaway worktree `lingolinq_mobile-develop-app`, never
committed). Signed out. Logs `launch1.log`, `launch2.log` in the session scratchpad.

- `capabilities`: `system` iOS, `system_version` 18, `browser` App, `installed_app` true, `mobile` true.
- The shell's speech bridge reports **193 voices**; `speecher.device_voices()` returns **0** (at 15 s and 40 s).
- `refresh_voices` first runs 44 ms after `app.js` loads and sees all 193 bridge voices (the bridge logs
  `Capacitor TTS ready, voices=193` before `app.js` finishes evaluating).
- `capabilities.storage.write_file('image', 'probe%20pct.png')` returned `.../image/prob/probe%2520pct.png`, which
  loads; `encodeURI` of it (`probe%252520pct.png`) fails to load. `probe_plain.png` loads either way.

## Fact sheet

### Voices

- **(a) Read:** `speecher.device_voices` (`utils/speecher.js:156-167`) empties the list for
  `system == 'iOS' && installed_app` (`:159-163`). Its two callers: `refresh_voices` (`:67`, then
  `store_device_voices` `:150-152`) and `device_voices_changed` (`:228`). CONFIRMED.
- **(b) Shapes of `speecher.scope.speechSynthesis`** (`:1453`, `scope: (window.polyspeech || window)`):
  1. the shell's bridge, `www/tts_bridge.js:83-138` (mobile `9cccac9`): `polyfill: true`, `capacitor: true`,
     `getVoices()` returns Capacitor TTS voices `{default, lang, localService, name, voiceURI}`; no
     `addEventListener` (it dispatches `voiceschanged` on `window`, `:146`). CONFIRMED.
  2. the browser's own `window.speechSynthesis` (Safari, Chrome, web views without the bridge). CONFIRMED.
  3. `vendor/speech/speech.js` polyfill (one voice, `voice:speak_js`; `has_own_voice` `:1572-1574`). CONFIRMED.
  On iOS with `installed_app`, the scope is (1) in the Capacitor shell (`window.polyspeech` set before `app.js`,
  `www/index.html` script order). CONFIRMED.
- **(c) Claims:**
  - The bridge speaks with the chosen voice: `voiceIndexFor` matches `utterance.voice.voiceURI` (`tts_bridge.js:64-80`,
    `opts.voice = idx` `:110`). CONFIRMED.
  - Once device voices exist, `with_backup_voices` (`:171-201`) lists no cloud `*Internet Required*` voices, no
    speak.js voice and no "Default Voice" (Scot, 2026-10-25). CONFIRMED (code); the same as Android today.
  - `listen_for_voices` (`:1508-1514`) attaches nothing to the bridge (no `addEventListener`). With the bridge ready
    before the first `refresh_voices` (measured above) that does not matter on this phone. On a slower device the
    bridge could answer later; then the list would wait for the next `refresh_voices` call. PLAUSIBLE, not measured.

### Cached file links

- **(a) Read:** four copies of one rule: `services/persistence.js:433-440` (`find`, `dataCache`) and `:1335-1340`
  (`prime_caches`); `utils/persistence.js:429-436` and `:1375-1379` (the same two). Both files are live: the service,
  and `utils/persistence` imported by `app/app.js:13`, `instance-initializers/session.js:1` and models. Each sets
  `local_url = encodeURI(local_url)` when `system == 'iOS'` and `local_filename` contains `%`. The result then goes
  through `capabilities.storage.fix_url` (`utils/capabilities.js:1481-1485`), which under Capacitor only swaps the
  container path (`utils/capacitor_container.js:32-35`) and does not encode. CONFIRMED.
- **(b) Shapes of a stored `local_url`:**
  1. Capacitor, the shell's `www/filesystem_bridge.js`: `write_file` resolves `file.toURL()` after `onwriteend`
     (`utils/capabilities.js:1609-1612`); the bridge calls `onwriteend` only after `getUri` succeeds and sets
     `entry._uri = convertFileSrc(uri)` (`filesystem_bridge.js` createWriter). That URI is already percent-encoded
     (measured: `%` stored as `%25`). A failed `getUri` rejects the write, so no record is stored. CONFIRMED.
  2. Capacitor, the Ember fallback shim `utils/capacitor_filesystem_shim.js:131-133, 141-142`: the same `getUri` +
     `convertFileSrc` form. CONFIRMED (code).
  3. Cordova (`window.resolveLocalFileSystemURL` and `cordova.file`): `file://` links, the case the rule was written
     for. No LingoLinq iOS app has shipped (#1201: the first App Store release is still ahead), so no device holds
     such records from a LingoLinq build. CONFIRMED that the code path exists; ASSUMED that no device has them, not
     load-bearing below (the fix keeps the rule for them).
  4. Web (Safari): no file storage, so no `local_url`. CONFIRMED (`capabilities.js:1245-1262` storage status).
- **(c) Claims:** `local_filename` keeps a `%` only when the URL held `%25`, since the name is built after
  `decodeURIComponent` (`services/persistence.js:1722`). CONFIRMED. The `encodeURI` result is not written back to
  the database (both sites change the in-memory record or cache only). CONFIRMED (no `store` after either line).

## Proposal

### Voices

- **V1 (recommended):** keep the emptying except for the shell's bridge:
  `if(capabilities.system == 'iOS' && capabilities.installed_app && !speecher.scope.speechSynthesis.capacitor)`.
  Keyed on the engine itself, so a future non-bridge iOS app keeps the old rule.
- V2: delete the iOS rule. Simpler, but changes any other iOS installed-app engine (a Cordova build) unchecked.
- Not chosen: listening on `window` for the bridge's `voiceschanged`. Not needed on the measured device; add it only
  if a slow device shows the late case.
- **Risk:** in the iPhone app the picker gains 193 voices and loses the cloud and speak.js entries. A tester whose
  saved voice is a cloud voice: `store_device_voices` at boot does not reapply it (`had_list` false on the first
  store), so the saved `remote:` URI is looked up in a list without it. Answered in code: `set_voice`
  (`utils/speecher.js:344-362`) then uses `voices[0]`, the first device voice in the bridge's order; a saved alternate
  voice that is missing is turned off for the session (`alternate_voiceURI` null). A saved "Default Voice"
  (`voice_uri` "") skips the lookup and speaks the default. CONFIRMED. The same fallback Android has today; the
  testers use fake communicators (stage line), so this is a note for the PR, not a blocker.

### File links

- **F1 (recommended):** one helper, used at all four sites: encode only when the link is not a Capacitor file link
  (`_capacitor_file_`), the shape the shell already encodes. Keyed on the value, so it is right for any stored record
  whichever runtime reads it; Cordova `file://` links keep the old behaviour.
- F2: skip when `isNativeCapacitor()`. Keyed on the runtime, not the value.
- F3: delete the rule. Changes Cordova behaviour unchecked.

### Tests (red first)

- Voices, in `tests/utils/speecher-test.js` "refresh_voices" (fake engine): with `system` iOS and `installed_app`
  true, an engine marked `capacitor: true` with two voices lists both; an engine without the mark still lists none.
  Mutation: drop the `capacitor` exception, the first fails; drop the iOS rule, the second fails.
- Files: the helper's cases (Capacitor link with `%25` unchanged; `file://` link with `%` encoded; no `%` unchanged;
  not iOS unchanged), plus a test at a read site in each persistence copy, so a helper that is right but not called
  still fails. Mutation: call `encodeURI` directly again at one site; that copy's test fails.
- Device: rebuild with the branch and check the voice picker lists the phone's voices and speaks with one, and a
  `%`-named picture loads offline.

## Proposal review (`adversary-local` subagent on the proposal, 2026-12-28; findings verified by me)

No Critical or High. The fact sheet's cited lines re-checked true.
- **Medium, rated Low after measuring:** with device voices listed and no saved voice, `find_voice_by_uri`
  (`utils/speecher.js:594-596`) takes the first bridge voice of the user's language, and the plugin marks every voice
  `default: false` (`TextToSpeechPlugin.swift:69` in `@capacitor-community/text-to-speech`), so `:606` never helps.
  CONFIRMED (code). Measured on the iPhone: the first voice per language is the standard Apple voice (en-US Samantha,
  en-GB Daniel, es-ES Mónica, es-MX Paulina, fr-FR Thomas, de-DE Anna); the Eloquence novelty voices come after.
- **Low, CONFIRMED, test design:** `utils/persistence.js` exports a Proxy (`:4569-4603`) that forwards to
  `window.persistence`, so a test through the import exercises the service. The utils copy is tested on
  `persistence.constructor.create()` with `window.persistence` cleared (the reviewer's `persistence.create()` is not a
  function: verified).
- **Low, CONFIRMED, wording:** at sign-in `user.update_voice_uri` (`models/user.js:339-358`) runs before `set_voice`
  and clears a saved voice that is not listed, so speech uses the language fallback above rather than `voices[0]`.
- **Low, PLAUSIBLE, pre-existing:** the bridge sends a voice by index into a list it read once
  (`tts_bridge.js:146-155`); a voice added or removed in iOS Settings mid-session shifts the index. Now reachable
  for a picked voice. Follow-up for the shell.
- **Low, PLAUSIBLE, pre-existing:** the bridge has no `addEventListener`, so a slow device whose bridge answers after
  the first `refresh_voices` waits for the next call (`routes/application.js:93`, `services/app-state.js:3155`).
  Not seen on the iPhone (bridge ready first).
- **Low, PLAUSIBLE, pre-existing:** `store_url` writes a found record back when `!persisted`
  (`utils/persistence.js:1802-1805`), which would save an encoded link; every write path sets `persisted`. Harmless
  for Capacitor links after this fix.

## Change

- `utils/speecher.js:159-161`: the iOS installed-app rule skips an engine marked `capacitor` (the shell's bridge).
  Line-neutral (`.eslint-todo`).
- New `utils/ios_file_link.js` `encode_ios_file_link`: returns a link containing `/_capacitor_file_/` unchanged,
  otherwise `encodeURI` as before (so Cordova links and the `encodeURI(undefined)` corner keep their old result).
  Used at the four sites, each keeping its own iOS and `%` condition; the import sits on the existing `capabilities`
  import line so no row shifts.

Trace to the read: `device_voices` is the only place the rule runs, and both callers go through it
(`refresh_voices` `:67`, `device_voices_changed` `:228`). The encoded link is read by the code right after each
site (`find`'s result `:441-448`; `prime_caches`' `url_cache` lines after `:1339`), so the helper precedes every use.

## Tests

- `tests/unit/utils/speecher-ios-app-voices-test.js` (3) and `tests/unit/services/persistence-ios-file-links-test.js`
  (3, each over both persistence copies). Red before the change for the right reason: `device_voices` empty; links
  returned as `...%252520...`, the device failure. Green after.
- Mutations, each restored from my own copy (`cmp` clean): dropping the bridge exception fails the voices test;
  dropping the iOS rule fails "another speech engine"; `encodeURI` back at each of the four sites fails that site's
  test.
- Related suites: `speecher` 83 pass / 4 skip, `filesystem` 47 / 3, `persistence` 439 / 9, no failures.
  `lint:js:ci` new=0.

## Device check after the change (iPhone 18 Pro Max, 2026-12-28; CONFIRMED)

The branch's production build spliced into the test app (`launch4.log`): `device_voices` 193, picker 193 entries, no
cloud or speak.js entries; with no saved voice en-US speaks Samantha, en-GB Daniel, es-ES Mónica; the app helper's
link for `probe%20pct.png` loads.

Heard on the phone by Traci (2026-12-29): she picked a voice in Preferences, Voice Settings; Test Voice spoke in it,
and after Save Preferences, Speak Mode spoke in it too.

## Local adversary review of the PR (2026-12-29, /adversary-review-local on #1688 at 77dac4085; not the canonical /adversary-review)

Two slices (voices; file links), each with its tests. No Critical, High or Medium. Each finding checked:

- **Low, CONFIRMED, test cost only:** the second and third file-link tests take about 10.1 s each (timed:
  165 ms, 10075 ms, 10079 ms). `prime_caches` schedules a 10 s `runLater` (`services/persistence.js` ~1307), and
  the `afterEach` `settled()` waits for it, as the testing rules require. `QUnit.config.testTimeout` is 15000
  (`tests/test-helper.js:18`), so about 5 s of margin. The timer is fixed, so a slow machine does not shrink it.
  Possible later trim: stub that one timer, as `tests/utils/filesystem-test.js:1337` does. Not needed to merge.
- **Low, PLAUSIBLE, pre-existing:** a link an older build already saved double-encoded (through `store_url`'s
  `!persisted` write-back, `services/persistence.js` ~1764) stays broken; the old code would have added one more layer
  on every read, so this is no worse, and the write-back now saves the correct link. Rare: every file write sets
  `persisted`.
- **Low, CONFIRMED mechanism, pre-existing:** a voice saved before this change that the iPhone app no longer lists
  (a cloud `remote:` voice) is reset by `update_voice_uri` (`models/user.js:350-358`) and saved on the next
  preference save. Same as Android.
- **Low, CONFIRMED mechanism, pre-existing:** app-state's 500 ms voice retry (`services/app-state.js:3153`) needs a
  list of exactly one empty voice, so it never fires under the bridge; a bridge slower than the first
  `refresh_voices` waits for a later call. This is the recorded "no addEventListener" Low; not seen on the iPhone.

Checked clean by the reviewers: speech still routes through the bridge (no `window.TTS` in the shell); the Cordova app
and Android are unchanged (no `capacitor` flag; the file sites are iOS-gated); every `/_capacitor_file_/` link comes
from `convertFileSrc(getUri())`, already encoded; no cache key, dedupe or delete compares `local_url`; tests run the
real paths and restore their state; no existing test touched; `.eslint-todo` line-neutral.
