# Batch Recording on a board never attaches the recording to its button (2026-11-29)

Found while checking a gap #1354 left open ("board Save does not wait for batch recording"). The gap is moot:
the recording never reaches the button at all. Traci decided 2026-11-29: attach through the editor while the
board is open in edit mode (Save waits for it), and straight to the button otherwise.

## Fact sheet (read on origin/develop at the branch point)

- **Where it opens:** Board Actions (`components/board-actions.js:156-167`) on Modern's edit panel, and Basic through
  `controllers/application.js`. It is a modal over the board, often in edit mode. CONFIRMED.
- **What it lists:** in board mode, every labelled button of the board and the boards linked from it
  (`batch-recording.js:83-102`, `redepth`), each phrase carrying `board_id` and `button_id`. CONFIRMED.
- **Why nothing attaches:** the phrase branch of `batch-recording.hbs:35-38` passes the recorder no callbacks (its
  comment says the old string names were dead). The recorder only calls `audio_ready` when given a function
  (`audio-recorder.js:91-98`), so `audio_ready` (`batch-recording.js:361-370`) and with it `save_to_button`
  (`:255-275`) never run. The single-recording branch of the same template (`:24`) does pass them. CONFIRMED.
- **The upload:** the sound grabber in recorder mode (`setup(null, recorder)`) raises the recorder's
  `model.pending_sound` when the upload starts (`services/content-grabbers.js:2767-2768`); on success it sets
  `model.sound` (which runs `audio_selected` and `audio_ready` synchronously) and then lowers the flag
  (`:2856-2861`); on failure it lowers the flag (`:2875`). It applies nothing if the recorder is gone. CONFIRMED.
- **Why the direct save is wrong while editing:** `save_to_button` PUTs the button's `sound_id` to the server; the
  open editor's copy of the board does not have it, so the next board Save would overwrite it (ASSUMED from
  `process_for_saving` building the board from `ordered_buttons`; not run).
- **Edit mode:** Basic keeps it on `appState.edit_mode`, Modern on its board controller (`edit_mode`); both set
  `editManager.controller`. CONFIRMED.
- **Side bug:** after the modal closes, `board-actions.js:162` calls `.reload()` on its options object, not the
  board, so the refresh after direct saves never ran. CONFIRMED by reading.

## Change

- Template: the phrase branch passes `decide_on_recording`, `select_phrase`, `audio_ready`, `audio_not_ready`, like
  the single branch, plus `upload_started` and `upload_ended`.
- Recorder: reports when its upload starts and ends (`model.pending_sound`).
- Batch Recording: a recording for a button of the board open in edit mode takes a `pending_media` token while it
  uploads (board Save waits) and lands through `editManager.change_button`; any other phrase uses the existing
  direct save. A recording still uploading when the modal closes ends its wait (`superseded`) so Save never hangs.
- Board Actions: reloads the board (not the options object) after the modal closes, and only outside edit mode
  (a reload in edit mode would drop unsaved edits).
- License saves (the other #1354 gap): assessed harmless, a code note only (see below).

## Test

Red first: `tests/integration/batch-recording-attach-test.js` renders the real modal, opens a board phrase and
drives the recorder the way the sound grabber does.

## Result

- **Red first:** the three tests failed on develop's app files for the right reasons ("one save to the board": 0,
  expected 1; "board Save waits while it uploads": false). The first red run was invalid: its stubs were set on the
  `utils/persistence` and `utils/content_grabbers` proxies, which the leak check rejected; the tests now stub the
  real services (`persistenceTarget()`, `contentGrabbersTarget()` in `tests/helpers/service-stub.js`) and were
  re-run red on develop's files before green.
- **Green:** `--filter "/batch-recording|batch recording|audio-recorder|board-actions|soundGrabber/i"` 47 of 47;
  `--filter "/pending media|pending image|save after media|save-waiting|Save waits for uploads|soundGrabber|
  pictureGrabber|editManager|contentGrabbers|batch-recording|board-actions/i"` 343 tests, 340 pass, 3 skip
  (existing), 0 fail.
- **Lint:** `lint:js:ci` new=2, both `lingolinq/no-orphaned-action` for `upload_started` / `upload_ended`. False
  positives in a worktree: the rule scans `path.resolve(__dirname, '..', '..', 'app')`
  (`eslint-plugin-lingolinq/rules/no-orphaned-action.js:41`), and the worktree's `node_modules` links to the main
  checkout, whose template does not yet reference them; this branch's `batch-recording.hbs` does. CI checks the
  branch itself. `lint:hbs` clean. `batch-recording.js`, `audio-recorder.js` and the template keep every
  baseline row anchored (new code sits below the last row).
- **Not covered:** closing the modal while a recording still uploads drops that recording (as before); the wait ends
  as `superseded` so Save never hangs. Not run: a browser recording (needs a microphone; the test drives the
  recorder the way the sound grabber does); the full Ember suite (CI runs it).

## Codex review (2026-11-30): reload before the save landed

Codex (P2, `board-actions.js`): outside edit mode, closing the modal right after a recording appears could reload the
board while `save_to_button` was still saving the new `sound_id`, so the page kept showing no recording. Valid.
Fix: `save_to_button` keeps its save on the modal's options (`track_button_save`, line-neutral wrap in
`batch-recording.js`), and Board Actions waits for them (`RSVP.allSettled`) before it reloads.
Tests first: the attach test now checks the save is kept on the options; a new
`tests/unit/components/board-actions-batch-recording-test.js` checks there is no reload while a save runs and one
after it settles. Both red on the previous commit, green with the fix. The targeted groups: 344 tests, 341 pass,
3 skip (existing), 0 fail. Lint: the same two worktree false positives as before.

## Codex re-review (2026-11-30): a board opened by its key

Codex (P1, `batch-recording.js:426`): `editing_phrase_board` compared `controller.model.id` with `phrase.board_id`.
A board loaded by its key keeps the key as `model.id`; the server id goes on `_actual_id`
(`serializers/application.js:82-94`), and `models/board.js:206-207` computes `global_id` as `_actual_id || id`.
The phrase's `board_id` is the button set's `board_id`, `board.shallow_id`
(`board_downstream_button_set.rb:584`), the same value the board API sends as its `id` (`lib/json_api/board.rb:14`),
which becomes `_actual_id`. So for a board opened by key the check was false and the recording took the direct
save behind the editor, the bug this PR fixes. Valid (Codex named `global_id`; same effect).
Test first: "in edit mode on a board opened by its key, the recording still lands through the editor", with a real
board record (`id: 'tester/home'`, `_actual_id: '1_7'`) so the model's own `global_id` is exercised. Red on the PR
code (Save did not wait). Fix: compare `model.global_id || model.id` (the fallback keeps a controller model without
`global_id` working). Green: `--filter "atch"` 154 of 154, including all five batch-recording tests. Lint: only
the baselined `no-runloop` rows (unmoved, all above the change) and the two known worktree false positives.

**CI note:** the run on 349d16252 failed one Ember test, `utterance set_button_list - should properly handle + and :
notations` (expected `cans`, got `cas`). This PR does not touch `utterance`; the same test at the same position
passed on #1424's run with the same develop merge and on develop's own run (81894cdd1). Not re-run to turn it green;
the next push gives a fresh run, and the result is recorded below.
Result: on 92e9cbfae (the P1 fix plus a develop merge) CI passed, and the same `utterance` test passed at the same
position (ok 1780), as it did on #1424's run (45c2ba12f). So the 349d16252 failure was intermittent and not caused
by this PR. Not investigated further here (out of scope); worth a look if it recurs.

## Reviews and a browser run (2026-12-01)

Traci asked on 12-01 for all reviews to be completed and for the fix to be run in a browser with Playwright. That
request is the reason for this review round.

- **Senior-dev `/review-pr`:** `REVIEWED=PR lingolinq/LingoLinq-AAC#1427 at ea9bd8e4bc41b4315b879abd6948595ef2bd3716`.
  Verdict: approve with comments, no Critical or High. Each finding was checked here:
  - Medium (PLAUSIBLE), a recording could attach to whichever phrase is open when it lands. In the browser the
    recorder hides Next Phrase while a recording uploads (screenshot in the run), so that path is closed. The back
    arrow still returns to the list; that variant was not run to completion (see the recorder note below). Left as
    a follow-up.
  - Low (PLAUSIBLE), a late landing after the modal closed could set a property on a destroyed component: not
    reproduced; follow-up.
  - Low, no test for Board Actions skipping the reload in edit mode: follow-up.
  - Low, three imports on one line: kept, for the `.eslint-todo` anchors.
- **Codex connector** (requested 12-01) on ea9bd8e4b, two P2s:
  - "Check cancellation before falling back to a direct save" (`batch-recording.js:439`): valid. A recording whose
    edit session ended while it uploaded (`cancel_pending_media`: leaving edit mode, `board/index.js:254`,
    `board-detail.js:424`, or "Save without it", `save_after_media.js:53`) took the direct save, which breaks the
    rule that such an upload never lands (`pending_media.js` header). Test first: "in edit mode, a recording whose
    edit session ended before it landed is not saved anywhere", red on the PR head (one board PUT). A first fix
    (checking the token before the edit-mode branch) stayed red: `decide_on_recording('accept')` calls
    `attach_sound` a second time after `sound.save()`, when `upload_ended` has already cleared the token. Fix: the
    cancelled branch remembers the dropped sound id, and any later call for that sound returns. Green: the targeted
    groups (`/batch-recording|batch recording|audio-recorder|board-actions|soundGrabber|pending media|save after
    media|editManager/i`) 202 tests, 201 pass, 1 skip (existing), 0 fail. Lint unchanged.
  - "Await the button-set reload before redrawing" (`board-actions.js:173`): not changed. The redraw reads the
    board's own buttons, not the button set: `process_for_displaying` calls `board.contextualized_buttons`, which
    reads `translated_buttons`, which reads `this.get('buttons')` (`models/board.js`), and `board.reload()` has
    resolved before it runs. `load_button_set` only copies buttons from the set when the board has none. Replied
    with this; the thread is left for Traci.
- **The P1 fixed on 11-30 is not reachable from today's UI**, checked in the browser: Modern's editor holds the server
  id (`model.id` `1_10234` on a board opened at `/<user>/board-detail/save-waits/edit`), and Basic's edit toolbar
  offers no Board Actions (Batch Recording opens only from Board Actions; Basic shows it in the view-mode menu). The
  fix stays: the comparison was wrong for a board opened by its key, and it costs nothing.
- **Browser run (local stack, Playwright, Chromium's fake microphone):** in Modern edit mode, Board Actions > Other
  Actions > Record Messages, a recording for "apple" with its upload held: it landed on the editor's button, nothing
  was written to the server before Save, and Save wrote it. Passed three times. The test was not committed: later
  runs stopped at the recorder's "There was an unexpected error getting ready to record audio" before recording, on
  this code and on develop's alike (a probe opening "ball" straight from the list shows it on both). The recorder
  state was not traced; a flaky e2e is not worth committing. The draft is kept outside the repo.

### Follow-up issue drafts (not filed)

1. **Batch Recording: the recorder sometimes shows "unexpected error getting ready to record audio".** Opening a
   phrase from the list (seen for any phrase but the first, and later for all) shows the template's fallback branch
   (`audio-recorder.hbs:96-99`): no `sound_recording.ready` and no loaded sound. Seen locally with Chromium's fake
   microphone, on develop 0609e8912 as well. Not traced.
2. ~~Batch Recording: a recording made before the person goes back and opens another phrase.~~ Fixed on 12-01 in
   this PR (below): Back is disabled while a recording uploads, and every write names its phrase.
3. **Board Actions: a test for skipping the reload in edit mode** (`board-actions.js` `batch_recording`).

## 2026-12-01: fixes from the combined #1384 review

Decisions (Traci): Clear Sound takes the sound off the button too; for a recording still uploading, do what is best practice.

- **A recording followed the person to the next phrase.** `attach_sound`, `save_to_button` and the decision handler read
  `this.phrase` after `sound.save()` returned, so Accept then Next Phrase put the recording on the next phrase's button
  (red test: a PUT to button 4). Every write now takes the phrase captured when the recording was made or decided on.
- **Clear Sound left the sound on the button.** It only emptied the phrase. Now, when the cleared sound is the one on
  the button (`button_sound_id`), it is removed through the editor in edit mode (`change_button` with `sound_id: null`)
  and by a direct PUT with a blank `sound_id` otherwise. The server did not accept a blank one: `Board#process_button`
  now removes the sound for a blank `sound_id` and leaves it alone when the key is absent (two specs in `board_spec.rb`).
  Cancel on a suggested recording still leaves the button alone (`is_clear_sound`).
- **Mid-upload (best practice: lock and say so).** While the recorder's upload runs (`model.pending_sound` inside
  `audio-recorder`, its own upload flag, not the phrase's suggestion flag), the recorder shows "Uploading..." as a
  `role="status"` line and disables Cancel, Try Again, Save This Recording and Next Phrase; Batch Recording disables Back.
- **Two things found while testing:** the recorder's `report_upload` observer fires once when the recorder is created,
  during render, so `upload_ended` only clears a raised flag (Ember's "updated after it was used" assertion otherwise).
  And the recorder reports one recording twice; `save_to_button` deduplicated it only because `saved_sound_id` was set
  one promise hop before the second call. An in-flight marker (`saving_sound_id`) makes it one save regardless of timing.
- **Lint baseline:** the new helpers sit at the end of the component so the four baselined `ember/no-runloop` rows stay
  on their lines (CLAUDE.md, "ESLint gate is line-anchored"); no re-baseline.
- **Evidence:** red run on the unfixed code (tests 1 and 4 red for their reasons); one mutant build reverting the
  phrase capture, the Clear Sound call and Back's `disabled` turned exactly those four tests red; the build without the
  in-flight marker turned "outside edit mode, the recording is saved on its button" red (2 PUTs). Fixed build: attach
  9/9, modal escape 9/9, board-actions 10/10, batch recording 3/3, copying-board 10/10, board-details 4/4, translation
  33/33, session 303 pass + 1 existing todo. RSpec runs in CI (local RSpec needs the encryption key).

