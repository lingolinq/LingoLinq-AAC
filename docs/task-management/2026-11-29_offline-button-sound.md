# Offline: a button's recorded sound plays the remote address, not the copy on the device

Branch `traci/fix/offline-button-sound-local`, from develop `0e55269ca`. Found by the emulator offline checks of
2026-11-29 (rollout item "pictures and sounds offline"). No GitHub issue: fixed here instead of filed.

## Symptom (CONFIRMED on Android emulator Chrome 124 and desktop Chromium, develop fd48e5827)

Offline, in Basic and Modern view, tapping a button with a recorded sound plays nothing. `play()` is given the
remote address (`https://<cdn>/...mp3`) and rejects with `NotSupportedError`. The same sound's device copy
(`filesystem:.../persistent/sound/...`) plays when given directly. Online the remote address is used too: it
plays, but the sound is downloaded again on every tap. Spoken labels (text to speech) are unaffected.

## Fact sheet

**(a) Where the played address is READ.**
- The press object's `sound` is set at `app/frontend/app/controllers/application.js:1992`:
  `(sound && sound.get && sound.get('url')) || button.get('original_sound_url')`. Both are the remote address.
  CONFIRMED (code, and the runtime trace).
- Two lines above, the picture reads `local_image_url` first (`application.js:1966`). CONFIRMED.
- In `services/app-state.js` `activate_button`, `button_to_speak` is `obj` or the copy `utterance.add_button`
  returns (`:4330`, `:4346`, `:4359`). Because `obj.sound` is already a string, the normalise block (`:4440`)
  and the #1007 fallback that prefers `local_sound_url` (`:4444-4454`) are both skipped. CONFIRMED (code, trace).
- `doSpeak` (`:4423-4437`) passes `to_speak` to `utterance.speak_button`, which calls
  `speecher.speak_audio(button.sound, ...)` (`utils/utterance.js:772-780`). `speecher.assert_audio`
  (`utils/speecher.js:1213-1252`) sets `audio.src` to the address as given; it never consults
  `persistence.url_cache`. CONFIRMED.
- `speecher.find_or_create_element` (`:1362-1375`), the one function that maps through `url_cache`, has no
  caller. CONFIRMED (grep on develop).
- `utterance.add_button`'s `applyLoadedSound` (`utils/utterance.js:607-613`) later sets the sentence-bar copy's
  `sound` to the device address, about 1 ms after `play()` has taken the remote one. CONFIRMED (trace).

**(b) Every shape the button's `local_sound_url` can hold, and its writer.**
1. A device file address from `persistence.url_cache[sound_url]`: `filesystem:` in Chrome, a `fix_url` file or
   Capacitor address on native. Writer: `utils/button.js:824-826` (`findContentLocally`, device has file storage).
   CONFIRMED.
2. `Sound.best_url` = `data_url || url` (`models/sound.js:142-144`), via `load_sound` `check_sound`
   (`utils/button.js:684-688`). `data_url` is set by `checkForDataURL` only when offline (`models/sound.js:148`),
   from `persistence.find_url`, which returns a device address or the stored `data:` URI. So: a `data:` URI on a
   device with no file storage (iPad web), or the remote address (online, or nothing stored). Writer: the
   `else` branch at `utils/button.js:827-829`. CONFIRMED (code); the iPad `data:` case ASSUMED (not run).
3. `sound.best_url` from editing (`utils/edit_manager.js:1569`), and `null` when a sound is removed
   (`:1479`, `:1506`, `:1509`). CONFIRMED.
4. Unset (button has no sound, or `findContentLocally` has not finished). `activateButton` waits for
   `findContentLocally` up to 300 ms before activating (`controllers/application.js:1936-1950`). CONFIRMED.

`persistence.url_cache` never holds a `data:` URI (`services/persistence.js:1278-1280`, "caching data URIs would
fill up memory"). CONFIRMED.

**(c) Cross-file claims.**
- The press object is the usage-log entry: `this.stashes.log(obj)` (`services/app-state.js:4513`) stores
  `{type: 'button', button: obj}` (`services/stashes.js:553-560`), uploaded unchanged. Nothing strips `image` or
  `sound`. CONFIRMED. So whatever `obj.sound` holds reaches the server.
- Follow-along (`sync.send_update`, `utils/sync.js:465-500`) sends only the button id, board and source, not the
  sound. CONFIRMED.
- Modern and Basic both activate through `controllers/application.js` `_activateButtonWithOptions`
  (Modern via `controllers/user/board-detail.js:8736`). CONFIRMED (code); Modern was not traced at runtime.
- `obj.image` already holds `local_image_url` and is logged as is, so picture device addresses (and `data:` URIs
  on a device with no file storage) already reach the usage log today. CONFIRMED (code). Pre-existing; see
  "Not in this change".

## Candidate fixes

**A. Read `local_sound_url` first at `application.js:1992`, as the picture does.** Smallest diff. Rejected: it
also changes the logged `obj.sound`, so the device address reaches the usage log and the server; on a device
without file storage that is a `data:` URI carrying the whole recording (for example a parent's voice), on every
tap. It repeats the picture's existing log problem for sounds.

**B. Map every address through `url_cache` in `speecher.assert_audio`.** Covers every caller (sentence replay,
inline sounds). Rejected as the fix: `url_cache` never holds `data:` URIs, so a device without file storage
(iPad web) still fails; and it re-keys `speecher.sounds` and the 1 s repeat check (`speecher.js:1305`) for the
app's own feedback sounds too. Worth keeping as a later hardening, not needed for this defect.

**C (recommended). Choose the device copy for playback only, in `doSpeak`.** A small pure helper,
`utils/playback_sound.js` `device_sound_for(sound, button, persistence)`, returns the button's
`local_sound_url` when it is set and differs from `sound`, else `url_cache[sound]` when present and not
uncached, else `sound`. `doSpeak` already builds a playback-only copy (`Object.assign`, `:4427`); it uses the
helper's answer for `to_speak.sound`. `obj`, `button_to_speak` and the log are untouched. Covers shapes 1 and 2
(including `data:`), and online it plays the stored copy instead of downloading it again.

## Risks

- Online, the device copy is played instead of the download. A changed recording gets a new upload address, so
  a stale copy cannot be keyed to the new address. ASSUMED (upload addresses are per file), consistent with
  pictures.
- On native (Capacitor), `assert_audio` takes a different branch for local addresses (`speecher.js:1220`,
  `fix_url`); pictures already play from the same kind of address there. Not run on native.
- The site's content security policy is report-only and omits `filesystem:` from `media_src` and `img_src`
  (`config/initializers/content_security_policy.rb:34-36`, `:112`). Nothing is blocked today; enforcing it would
  block device copies of pictures and sounds. Not changed here (server security config); noted for whoever
  enforces it.

## Unresolved

- The iPad web `data:` shape is reasoned from code, not run.
- Sentence-bar replay uses the copy's `sound`, which `applyLoadedSound` makes local; not re-checked offline.

## Tests

`tests/unit/services/app-state-sync-utterance-test.js`, module "a button press":
- "with a recorded sound saved on the device plays the device copy and logs the remote address": red before the
  fix (plays the remote address).
- "with a recorded sound not saved on the device plays the remote address": guard, green before and after.
- `tests/unit/utils/playback-sound-test.js`: one test per address shape in fact (b).
- Mutation 1, must turn the device-copy test red: restore `var to_speak = button_to_speak;` in `doSpeak`.
- Mutation 2, must fail its log assertion: keep the fix and also set `obj.sound = heard` in `doSpeak` (the device
  address leaking into the logged press).

## Not in this change

- Picture device addresses (and `data:` URIs) in the usage log via `obj.image` (`application.js:1966`,
  `app-state.js:4513`): pre-existing, separate from playback.
- Enforcing the content security policy.

## End-to-end check (2026-11-29, branch at bc80c1cb4)

Desktop Chromium (Pixel 7 profile) and Chrome 124 on the Android emulator, Basic and Modern, synthetic users,
local server with the offline shell on.
- Offline cold start: a tap plays the device copy (`filesystem:` address) and `play()` resolves; two taps 10 s
  apart both play; sentence replay plays the device copy (Modern on the emulator through a direct
  `vocalize_list` call, not a tap). CONFIRMED.
- The usage-log entry keeps the remote address (`button.sound` is the CDN address, never `filesystem:` or
  `data:`). CONFIRMED.
- A sound not on the device: offline it still fails silently with no error page, as before; online it plays the
  remote address. CONFIRMED. Unchanged behaviour, not made worse.
- Online, the tap plays the device copy in both views. In Basic only, one request for the remote mp3 is still
  made near the tap (type `media`, an `<audio>` element loading, not the `play()` call); seen in 2 of 3 Basic
  runs, never in Modern. Its source element is not identified and whether it predates this change was not
  checked. It does not affect what plays. Left as a known gap.
- Not run: the installed (Capacitor) app, an iPad (the `data:` shape).

## Review round 1 (Codex P1 on #1422): swipe and inflection presses

`editManager.overlay_button_from` (`utils/edit_manager.js:227-236`) builds the clone used by a swipe
(`controllers/application.js:2009`) and by the inflection grid (`utils/edit_manager.js:699`) from ids, label and
part of speech only, so it dropped `local_sound_url`. With a file-storage device the playback helper still found
the copy through `url_cache`; with a `data:` copy (no file storage) it could not, and the press played the remote
address offline. CONFIRMED (code). Fix: `utils/playback_sound.js` `with_device_sound(clone, source)` copies the
source's `local_sound_url` onto the clone after it is created (its init may set the field itself); the two
`overlay_button_from` lines are wrapped in place (line-neutral) and the import is last.
Test: `tests/unit/utils/playback-sound-test.js` "overlay_button_from keeps the device copy of the sound". The fix
was written before this test, so red was shown by reverting the fix: the test then fails, and it passes with it.
14 of 14 green; ESLint gate new=0. Not run on a device (swipe on an iPad).

## Review round 2 (Traci asked for a full /review-pr and /adversary-review, 2026-12-01)

Both ran on the preflight-checked diff, REVIEWED=PR lingolinq/LingoLinq-AAC#1422 at acba57afc. No Critical or High.
Each finding re-checked in code before acting.
- **Online, no fallback (both reviewers, Medium).** The helper chose the device copy online too; the player's error
  path only ends speech (`speecher.js`), so a missing or stale device copy would silence a sound that played from the
  network before. CONFIRMED mechanism; the stale-copy trigger PLAUSIBLE. Fix: `device_sound_for` returns the device
  copy only when `persistence.online === false`. Online behaviour is now exactly develop's (this also removes the
  Basic-view online mp3 request noted above).
- **Replay swallowed by the 1 s check (adversary, Medium).** `speak_audio` returns at the same-address check
  (`speecher.js:1305`) before the collection logic, without advancing the queue. Offline, a tap and a sentence replay
  now use the same device address, so a replay within 1 s whose first sound is that word played nothing and stayed
  stuck. CONFIRMED in code. Fix: the check skips calls inside a collection (`!collection_id`, same line).
  `speak_text` has the same stall for spoken words, pre-existing; left as a follow-up.
- **Log rule not pinned where it can break (adversary, Low).** New test: a button not added to the sentence
  (`add_vocalization: false`, so the press object itself is spoken) plays the device copy offline and logs the remote
  address. The overlay test still uses a plain object (a real Button leaks a store read; round 1).
- **Doc and learnings overstated "the usage log keeps the remote address" (adversary, Low).** Corrected: the press
  object stays clean, but the sentence log, shared sentences and the #1007 no-sound fallback already carry device
  addresses; listed as follow-ups in the PR.
- **Swipe plays the base word's recording for an inflected word (adversary, Low).** Pre-existing online; follow-up.
Red first: the two online tests and the replay test failed before the fix (the replay one by timing out at 15 s).
