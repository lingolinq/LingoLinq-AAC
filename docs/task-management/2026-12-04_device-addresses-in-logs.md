# Device addresses in the usage log, shared sentences and live updates (2026-12-04)

Branch `traci/fix/device-addresses-in-logs`, from develop `dbe7c17bf`. Follow-up left in PR #1422's description and in
`learnings-archive/2026-11.md` ("A button press object is the usage-log entry"). Traci chose it first on 2026-12-04,
with the usage-log picture address folded in.

Learnings consulted: `learnings-archive/2026-11.md` "A button press object is the usage-log entry: play from a copy,
never write device addresses into it" (no entry in the curated `LEARNINGS.md` matches `local_sound_url`, `data:`,
`assert_remote_urls` or `stashes.log`).

## Fact sheet

### (a) Where the value is read

- The usage log: `utils/_stashes.js` `log_event` puts the whole object in the entry (`button: obj` for a press,
  `utterance: obj` with `obj.buttons` for a sentence) and persists it to `usage_log`, which `push_log` uploads.
  CONFIRMED (`utils/_stashes.js:488-503`).
- The server keeps the raw events (`log.data['events']`). The public JSON drops `image` and `sound`
  (`app/models/log_session.rb:2174-2193` `extra_data_public_transform`), but the OBL export writes the press object's
  picture as the event's `image_url` (`lib/exporter.rb:290`). CONFIRMED.
- A shared sentence: the client calls `assert_remote_urls` before saving (`components/share-utterance.js:85`,
  `controllers/share-utterance.js:29`, `components/confirm-notify-user.js:189`, `controllers/confirm-notify-user.js:135`,
  `services/app-state.js:1859`); the server takes the first button's `image` as the share's `image_url`
  (`app/models/utterance.rb:23-25`). CONFIRMED.
- Live updates to people following the communicator: `services/app-state.js:4514` passes the press object to
  `sync.send_update`, but `utils/sync.js:489` copies only `button_id`, `board.id` and `source` into
  `current_action`, so no picture or sound goes over the wire. CORRECTED 2026-12-06: this was first marked CONFIRMED
  as "sends the same press object", which was wrong; the red-team review caught it and the change there was dropped.
- A share queued offline: `components/confirm-notify-user.js:127` and `controllers/confirm-notify-user.js:73` call
  `stashes.log_event({share: true, utterance: <raw sentence>})`, and the server builds the shared sentence from
  `event['share']['utterance']` (`app/models/log_session.rb:1148-1166`). `assert_remote_urls` never runs there.
  CONFIRMED (found by the red-team review).
- The `image_failed` usage-log event sends the failing `image.src` (`utils/button.js:1229-1236`); only `data:` is
  excluded upstream. CONFIRMED (red-team review).

### (b) Every shape, with its writer

Press object (`controllers/application.js` `_activateButtonWithOptions`):
- `image`: `local_image_url` first (`controllers/application.js:1967-1970`), a device address whenever the picture is
  saved on the device, online too. Then `image.best_url` (`models/image.js:130-132`, which is `data_url` first) or a
  personalized remote address. CONFIRMED.
- `sound`: the remote address since #1422 (`controllers/application.js:1993`). CONFIRMED.
- `sound` on the not-added branch: the #1007 fallback writes `local_sound_url` into `button_to_speak`, which is the
  press object itself when the button is not added to the sentence (`services/app-state.js:4330`, `:4446-4453`).
  CONFIRMED.

Sentence entries (`utils/utterance.js` `add_button`, stored in `rawButtonList` and `working_vocalization`):
- `image` = `image.best_url` and `sound` = `sound.best_url` (`utils/utterance.js:601`, `:610`): `data_url` first
  (`models/image.js:131`, `models/sound.js:143`). The sentence box shows these, so they must stay on the device copy.
  CONFIRMED.

Device address forms: `persistence.find_url` returns `capabilities.storage.fix_url(local_url)` (file,
`capacitor://localhost/_capacitor_file_/`, `http://localhost:<port>/local-filesystem/`, `cdvfile:`) or, on a device
with no file storage, the stored `data_uri` (`services/persistence.js:1233-1262`). `persistence.url_cache` maps remote
to device addresses but never holds `data:` URIs (learnings 2026-11). CONFIRMED.

### (c) Claims checked

- `assert_remote_urls` maps pictures only and its guard is always true: it calls `LingoLinq.remote_url(!image)`, a
  boolean (`models/utterance.js:31`, `:35`). Its reverse lookup cannot map a `data:` URI. CONFIRMED.
- `LingoLinq.remote_url` treats every `http://localhost` address as not remote (`app.js:112-114`), so it would also
  strip dev's own `http://localhost:5000` addresses: not usable as the device-address test. CONFIRMED.
- The press object is used after logging: `notify_observers(obj)` (`utils/_stashes.js:503`), `send_update`, and the
  #1007 fallback's later `doSpeak` reads `button_to_speak.sound`. So the log must get a copy, never a mutated
  original. CONFIRMED.

## Proposal

Diagnosis: three writers put device addresses into objects that leave the device (press-object picture, #1007 sound
fallback, sentence entries), and the one boundary that tries to clean them (`assert_remote_urls`) misses sounds and
`data:` URIs. The UI needs the device copies, so the writers are right for display; the boundaries are wrong.

Candidate A (chosen): clean at the boundaries. One helper module `utils/device_address.js`:
`is_device_address(url)` (the forms above; not `http://localhost:5000`), `shareable_address(url, persistence)` (a
remote address unchanged; a device address mapped back through `persistence.url_cache`, else `null`), and
`without_device_addresses(entry, persistence)` (a copy with `image` and `sound` cleaned, a field dropped when it maps
to nothing). Used in `log_event` (button and utterance entries), `send_update`'s press object, and
`assert_remote_urls` (which also gets `sound` and the boolean bug fixed).

Candidate B (rejected): fix each writer to keep the remote address. Sentence entries are what the sentence box draws
offline, and the press picture feeds `add_button`'s first draw, so this would show blank pictures offline (the trap
the #1422 learning describes), and every future writer would have to remember.

Risks: an event whose picture was only ever a `data:` copy loses its picture in the OBL export (better than shipping a
whole picture or recording in every entry). Live followers lose a picture that maps to nothing, where today they get
an address their device cannot open anyway.

Unresolved: whether events already on the server with device addresses need a clean-up (not in scope; noted as a
follow-up for the PR).

Tests: unit tests for the helper; `log_event` given a press object and a sentence with `data:` and capacitor addresses
logs none of them and leaves the original untouched; `assert_remote_urls` maps a sound and drops a `data:` picture.
Mutation that must fail them: `log_event` logging `obj` itself instead of the cleaned copy.

## Progress

- 2026-12-04: worktree, fact sheet, proposal.
- Red run (`--filter "/device_address|log_event|Utterance/"`): 108 pass, 1 fail, the new `log_event` test, failing on
  the device addresses in the logged entry. The helper test could not load (no module yet). The `assert_remote_urls`
  test did not run under that filter; its red evidence comes from the falsification step instead.
- Built: `utils/device_address.js`; `log_event` logs cleaned copies (`utils/_stashes.js`); `send_update` sends a cleaned
  copy (`services/app-state.js`); `assert_remote_urls` covers sounds and `data:`, fixes the boolean guard, and returns
  copies. All edits are line-neutral above `.eslint-todo` rows; `node scripts/eslint-todo-gate.js` new=0.
- Found while tracing: `services/app-state.js:1855` builds the sentence-room record from the live
  `working_vocalization` array, and the old `assert_remote_urls` changed those entries in place (`emberSet`), so it also
  swapped the sentence box's own device copies for remote addresses. The new version copies, so the live sentence keeps
  its device copies.
- Green run of the first version: 74/74 under `--filter "/device_address|stashes|assert_remote_urls|best_image_url|share-utterance|confirm-notify-user|playback_sound/"`,
  22/22 in `Unit | Service | app-state sync_send_utterance`. Falsification: develop's `services/stashes.js` and
  `models/utterance.js` with the new tests, 2/2 red.

## Red-team review (2026-12-06)

`adversary` agent on 0e23090d1. No Critical or High. Findings, each re-checked at the cited lines before acting:

1. Nested entries were not cleaned: a modifier's additions (`utils/utterance.js:507` `modifications`), the words an
   auto-substitution replaced (`:91`, `:119`, `:764` `pre_substitution`), and `suggestion_image` (`:589`). Fixed: the
   helper recurses into both lists and cleans `suggestion_image`.
2. A share queued offline skipped every guard (fact sheet above). Fixed: `log_event`'s `share` branch cleans
   `obj.utterance`, in both stashes copies.
3. The live-update change did nothing (fact sheet above). Dropped.
4. Shared sentences lost every picture and recorded voice on browsers with no file storage (Safari, Firefox): the
   device copy there is a `data:` URI, which `url_cache` never maps back, so the first version dropped it. Before this
   branch those `data:` copies showed on the share page. Traci chose (2026-12-06) to keep them working. Fixed: where a
   sentence entry takes its device copy (`add_button`, the substitution entries, the entry-replace path) it also keeps
   the online address in `remote_image` / `remote_sound` (the picture's `personalized_url`, the sound's `url`, which is
   `best_url` without `data_url`). The helper shares that address in place of a device copy and never sends the
   `remote_*` fields themselves. On the device nothing changes: the sentence box and playback still use `image` and
   `sound`.
5. Tests: no Android `https://localhost/_capacitor_file_/` form, no check that `assert_remote_urls` leaves the live
   entries alone. Both added, with tests for nested entries, the kept online address, the queued share and
   `add_button` keeping the online address.
6. `image_failed` logged device paths. Fixed: its `url` goes through `shareable_address`. Not changed: the TrackJS
   `track_error` calls in `utils/button.js:1180-1212` send `image.src` and the app's data directory on purpose, as
   device diagnostics; whether TrackJS is on in production is unverified. Left as a follow-up.
7. Saved phrases and journal entries upload the raw sentence (`services/app-state.js:2522-2533`), so device paths
   sync to the user's other devices. Already true before this branch. Left as a follow-up.

Still dropped by design: a press object's picture that is only a `data:` copy (the press object has no online address
beside it) leaves the usage-log entry without a picture.

- 2026-12-06, after the review fixes: 115/115 under `--filter "/device_address|stashes|assert_remote_urls|best_image_url|share-utterance|confirm-notify-user|playback_sound|add_button|sync_send_utterance/"`;
  `node scripts/eslint-todo-gate.js` new=0. Falsification: the first version's app files (0e23090d1) with the new
  tests, 5/5 red (nested entries, kept online address x2, queued share, add_button keeping the online address).
