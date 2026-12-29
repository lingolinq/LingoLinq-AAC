# KAN-276: User Recordings waits two hours when transcription was skipped

Branch `traci/fix/transcription-skipped-status`, from develop at a59691b00.
Consulted: `2026-09-18_transcription-parental-consent-gate.md` (it predicted this side effect),
`2026-10-22_transcription-ai-opt-out.md`.

## Facts (all CONFIRMED on develop a59691b00)

- **Read:** `app/frontend/app/models/sound.js` `check_transcription` polls until the sound has a
  `transcription`, has `untranscribable`, or is two hours old. `templates/user/recordings.hbs` renders it.
- **Written:** `lib/json_api/sound.rb` set `untranscribable` only for `transcription_uncertain`.
- **Shapes with no transcript coming and no signal:** organization off-switch, organization
  `disable_ai_features`, COPPA or EU under-16 consent missing, personal AI opt-out,
  `transcription_status` "unavailable" (language), two failed attempts. The ticket names only the first.
- **Who can read a sound:** `ButtonSound` grants `view` to everyone (`add_permissions('view', ['*'])`).
- Board JSON also uses `JsonApi::Sound.as_json` and is cached, so it is not told about account gates.

## Reproduced first, on unmodified code

- `spec/controllers/api/sounds_transcription_status_spec.rb`: 6 of 12 failed, one per silent cause (the
  consent example covers two).
- `tests/integration/recordings-transcription-status-test.js`: 2 of 4 failed ("checking for
  transcription..." stayed, and "no transcription" was the only other text).

## Fix

- `ButtonSound.transcription_block(user)` holds the gates `schedule_transcription` already had, in the same
  order. The sender and the API now read the same answer.
- `ButtonSound#transcription_outcome` turns that into `:failed`, `:skipped` or nil.
- The API sends `untranscribable` (stop polling) and `transcription_skipped` (different wording). It never
  sends the cause. Account gates are reported only to someone who can supervise the owner.
- Nothing is reported until the WAV exists: until then the page's polling also picks up the converted file.
- Page text: "saved; automatic transcription is not available for this recording".

## Rejected

- **Saving a "skipped" flag on the recording.** It would go stale when the setting is turned back on, and
  `transcription_status` "unavailable" stops transcription for good.
- **Setting only `untranscribable`.** Polling stops, but "no transcription" still leaves the person guessing.
- **Sending the cause.** It would disclose organization membership or consent details.

## After review (PR #1674, senior-dev and red-team passes, no Critical, High or valid Medium)

- `index` and `show` now send explicit `false` values: Ember Data keeps an old `true` when a key is missing,
  so "not available" stayed on an open page after the setting was turned back on.
- Added specs for one failed attempt, a setting turned back on, and responses with no viewer check. The page
  test now proves the open page updates by itself.

## Left as is

- After a setting is turned back on, a skipped recording under two hours old shows "checking..." again on
  reload, because nothing re-queues it. Do not re-queue automatically: that would send Google audio
  recorded while the person was opted out.
- `schedule_transcription` raises on a non-JSON answer from Google, so no failed attempt is counted (existing).
- A recording whose conversion never finishes still polls for two hours; no skip is known in that case.
- A recording skipped while a setting was off is not transcribed later unless it is saved again (existing).
- KAN-168 (phrase write error) is separate.
- Other languages show the English text until translated (issue #1525).
