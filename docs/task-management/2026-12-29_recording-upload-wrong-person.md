# User Recordings: Upload Recording(s) saves to the wrong person's account

Found in the review of #1683. Branch `traci/fix/recording-upload-person` from develop 7d8e6ca0d. Made-up accounts only.

## Reproduced on unmodified code (local stack, Playwright, 2026-12-29)

| Steps | Saved to |
|---|---|
| Supporter with edit access, on Ann's page, uploads an audio file | the supporter; not in Ann's list |
| Same supporter opens and closes Record Message on Ann's page, moves to Ben's page in the app, uploads | **Ann**; not in Ben's list (production build) |
| View-only supporter, on Ann's page, uploads | the supporter |
| Supporter, on Ann's page, uploads a zip | the request names no person, so the server uses the signed-in person |

## Fact sheet

- **(a) Where the person is read.** Audio: `select_sound_preview` reads `this.controller.user_id`, else the signed-in user
  (`app/frontend/app/services/content-grabbers.js:2807`). Zip: `Api::SoundsController#import` always uses `@api_user`
  (`app/controllers/api/sounds_controller.rb:41-53`). CONFIRMED.
- **(b) What `soundGrabber.controller` can be on the page-level upload.** `recording_selected` (`content-grabbers.js:2530`)
  never sets it, so it is whatever used the grabber last: nothing; the closed Record Message or Message Bank recorder
  (`audio-recorder.js:15`, `user_id` from the dialog); closed button settings (`content-grabbers.js:85`). Closing does not
  clear it. CONFIRMED.
- **(c) Whose page it is.** `recordings_controller` is set by the route each time (`routes/user/recordings.js:12`), and its
  `model` is the person. CONFIRMED.
- **Server rules.** Creating a sound for someone needs `supervise` (`sounds_controller.rb`, `create`); changing one needs
  `edit` (`update`). `ButtonSound.import_for` creates sounds and also overwrites the name and transcription of the
  person's existing sounds when the zip names their ids (`app/models/button_sound.rb:283-292`). CONFIRMED.
- **Existing pattern.** `Api::LogsController#import` takes `user_id`, checks `supervise` on both requests and carries
  `user_id` in the success address. CONFIRMED.

## Proposal (chosen)

1. `recording_selected` reads the page's person when the file is picked, and passes that id on for audio and zip.
2. `select_sound_preview(preview, {user_id})`: when a person is passed, that is the owner, and the leftover recorder and
   button are neither read nor written. Without it (recorder, button settings, new-sound) nothing changes.
3. `import` accepts an optional `user_id`, checked on both requests and carried in the success address. Left out, it is the
   signed-in person, so older installed apps keep working. Because the import can overwrite existing sounds, importing for
   someone else needs `edit`, not only `supervise`.
4. View-only supporters: an audio upload goes to the page's person, as the server already allows. A zip is refused with a
   message.

## Alternatives

- **Clear the grabber's controller when the recorder closes.** Fixes the Ben-to-Ann case only; uploads still go to the
  supporter. It also touches every recorder. Rejected as the main fix.
- **Set `recordings_controller` as the grabber's controller for the upload.** Smaller, but it writes `model.sound` and
  `sound_preview` onto the page's controller, whose `model` is a user record. Rejected.
- **Zip: `supervise` as log import does, skipping existing sounds without `edit`.** Lets view-only supporters import new
  sounds, but reports some sounds as imported that were not updated.

## Risks and open questions

- View-only supporters: Record Message on that page deliberately records into their own account, because they cannot tag
  recordings in the other person's (`components/batch-recording.js`, `starting_person`). Should Upload follow that rule
  instead of point 4? It shows no sign of whose account is used, unlike the dialog's "Recording For: me".
- The person's own page: the user record's id can be `self`; the id must still resolve to a real one.
- The person leaves the page while the file is read or saved: owner must stay the page where it was picked.

## Tests and the change that must break each

- Audio on a communicator's page is created with that person's id, with no recorder and with a leftover one for someone
  else. Drop the passed id: both fail.
- A leftover recorder is not written to. Restore the `startController` write: fails.
- Own page still saves to the signed-in person.
- Zip request carries the person. Server: schedules for that person with `edit`; refuses `supervise` only and strangers, on
  both requests; success address carries the person; no `user_id` still means the signed-in person.

## Proposal review (adversary, 2026-12-29): go, with changes

Each point checked against the code before it was accepted.

- The leftover grabber also supplies the board language: after editing a Spanish board's button, an upload is sent as
  Spanish (`content-grabbers.js:2828`). Same root cause, covered by the same change.
- `import` replaces `params` with the upload form before the success address is built (`sounds_controller.rb:48`), so
  copying the log import line would send a blank person, which would fall back to the signed-in one. The person is
  resolved first. Only a request with no `user_id` at all means the signed-in person; blank or unknown is refused.
- A refused or failed zip leaves "this could take a few minutes..." on screen for ever: the failure handler is empty
  (`content-grabbers.js:2576`). Point 3 would add a way to reach that, so the handler now closes the dialog and says so.
- A zip for someone else needs `supervise` as well as `edit`, so import never accepts someone `create` refuses.
- The zip is still stored under the uploader's own id. PR #1645 accepts only that path, so the two fit together.
- The save itself becomes one helper that never looks at the grabber's controller or button, instead of a condition at
  each of the places `select_sound_preview` reads them.
- View-only supporters: point 4 stands. The page names only the person, the server already allows and tests it, and the
  reason Record Message uses the supporter's own account (tagging) does not apply to an upload.

Not in this PR: the recordings list does not check it is still on the same person when a long list finishes loading
(`controllers/user/recordings.js:17`), a different cause. Recordings already saved to the wrong account stay there.

## Result (2026-12-29)

- Before the fix: 9 of the first 11 new `sound_grabber-test.js` tests and 5 of the 6 new `sounds_controller_spec.rb` import
  examples failed. The other 3 guard behaviour that must not change. After: 161 frontend tests (sound grabber, content
  grabbers, batch recording, recordings) and the sound controller, sound model and import guard specs pass. No existing test was changed.
- Nine deliberate breaks (four client, five server) were each caught by a test.
- Browser, fixed code: the edit supporter's and view-only supporter's uploads on Ann's page go to Ann; the Ben upload
  after Record Message on Ann's page goes to Ben (production build); an upload on the supporter's own page stays theirs;
  a zip names Ann on both requests; a view-only zip is refused with a message and sends nothing; a zip that does not
  upload closes the import dialog and says so.
- Not run: a real zip import from S3 for another person (local uploads are faked). `ButtonSound.import_for` is unchanged.
- One new string, `recordings_import_needs_edit`, needs translating.
- Merged with develop after #1645 (import address check) landed: both rules apply, and the zip stays under the uploader's
  own id. The browser cases were run again on the merged production build.

## Code review (adversary, 2026-12-29): ship with changes

No path found that puts a recording in the wrong account. Taken: an import that failed after its dialog was closed said
nothing (now it says so, and never closes another dialog; new test); the new string is in `public/locales/en.json`.

Follow-ups, all there before this change and not in this PR:
- A finished import closes whatever dialog is open (`recording_selected`, zip success), which can end an unsaved recording.
- After "Upload failed", choosing the same file again probably does nothing, because the file input is never cleared.
- The recordings list does not check it is still on the same person when a long list finishes loading.

A view-only supporter cannot remove a recording they uploaded for someone, because delete needs `edit`.

Final reviews (senior-dev pass and adversary, 2026-12-29, head 6eada5016): approve with comments, and ship. The upload
input exists only in `templates/user/recordings.hbs`, whose route sets the person first, so no other page reaches this
code; the comment on `recordings_page_owner` now says so. Follow-ups added:
- After the import dialog is closed, a lost connection also says "Upload failed", though the import may still finish.
- With two imports running, the failure of the first can close, or stay silent behind, the dialog of the second.
