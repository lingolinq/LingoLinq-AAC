# #1399 board-editing follow-ups (PR #1404)

Tracking issue: #1399 (Scot's click-test of #1346 / #1354). One PR for all ten sections (#1404).
Branch: `traci/fix/1399-board-editing-followups`.

## Status

| Section | State |
|---|---|
| 1. False "Failed to save board" on Basic | Done (b36841b58). Dev check after deploy still open |
| 2. Automatic symbol (rename, silent failure, "No results") | Done: 2A, 2B and 2C, browser-checked on Basic and Modern |
| 3. Enter / Tab on tile labels | Done (263c89036 test, ecf57c154 fix), browser-checked on Basic and Modern |
| 4. New-board wizard grid size | Done (8d3566aab test, cf49d83ca fix); dialogs checked in the running app |
| 5. Modern empty tiles; Button Settings labels get the automatic symbol | Done: four adversarial reviews (two on code, one on the plan, one on the follow-up), last verdict ship; 155/155 targeted; browser-checked on Basic and Modern (2026-12-01) |
| 6. Blocking browser alerts for failed uploads and media saves | Done (eec4c4f32, 7b4b0b140, review round efd9c0149, 4d1d5c0c8); browser-checked on Basic and Modern |
| 7 and 8 | Not started |
| 9. Feedback controls off the board pages | Done |
| 10. Pictures on new boards | Done |

Sections 1, 9 and 10 were researched in the 2026-11-27 to 11-29 session; their causes, fixes and tests are in
the PR body and the commit messages.

## Learnings consulted

- `LEARNINGS.md` and `learnings-archive/`: grepped for lucky_symbol, automatic symbol, label-field, still_wanted,
  pending_media. Only general label-field notes (writes through editManager, no @onChange); nothing on the
  automatic-symbol path.

## Section 2: automatic symbol

### A. Rename gives the old word's picture

Facts (CONFIRMED by reading unless marked):
- `components/label-field.js` calls `editManager.lucky_symbol(id)` on Enter (`handleKeyDown`) and again on the
  focus-out its own `blur()` causes (`handleFocusOut`). One Enter starts two lookups.
- `utils/edit_manager.js` `lucky_symbols`: `needs_check` requires no `button.image` and no `local_image_url`
  (unless the image is the empty placeholder). Once any picture is on the button, a later label change
  starts no lookup.
- `still_wanted` checks label present, no image, unchanged `image_id`. It never compares the current label with
  the label that was searched, so an old result lands on a renamed tile.
- `persistence.ajax` does not retry; `utils/extras.js` `$.ajax` retries a GET only on a timeout
  (status 0), up to three attempts. A 503 is not retried. So Scot's three `q=kite` requests are three separate
  `lucky_symbol` calls, not retries.
- Modern: `controllers/user/board-detail.js` `redraw_if_needed` is a no-op, and `find_button` swaps a Button into
  `ordered_buttons` in place (no notification), so a landed picture may not be drawn on the tile at once.
  ASSUMED until the browser repro below.

**Reproduced (CONFIRMED), 2026-11-29**, local Rails + branch Ember, Modern page `/example/board-detail/<key>/edit`,
Playwright with scripted `/api/v1/search/symbols` answers (scratch script, not committed):
`q=kite` 503, 503, then 200, `POST /api/v1/images`, no `q=drum`; the tile ends labelled drum with the kite
picture. Scot's exact trace. The kite picture was already on the button when drum was entered (it was drawn on
the Modern tile too in this run; on Slow 3G the picture file itself loads later, which fits "before the
picture appears"), so `needs_check` was false and no lookup ran for drum. The third `q=kite` request is a
third `lucky_symbol` call from a later focus-out of the field (label-field `handleFocusOut`), not a retry.

Red tests (`tests/utils/edit_manager-test.js`, lucky_symbol), both fail on the current code for that reason:
- "should look up the new word when a tile with an automatic picture is renamed": searched `kite` only.
- "should remove the old word's automatic picture when the new word has no symbol": `image_id` stays `img-kite`.

NOT confirmed: that an old word's answer arriving after a rename (still in flight) lands on the renamed tile
(`still_wanted` has no label check). A unit test for it passed on the current code in the first run, then
failed in the second with an unreadable object comparison. Do not build on it until it is understood.

### Planned 2A fix (not written)

Mark the picture `lucky_symbols` applies as automatic, keyed by its image id
(`{label, image_id}` on the Button, not a saved attribute). On `lucky_symbol` for a tile whose automatic
picture is for a different word, clear that picture and look up the new word. A picture picked by hand has a
different image id (`content-grabbers.js:1722`/`:1733` through `change_button`; `button-settings.js:1501`
direct), so it is never touched. Risk: Modern can rebuild `ordered_buttons` from plain objects, which drops the
mark; the fallback is today's behaviour (no re-lookup), never a lost hand-picked picture.

### C (server half): DONE, not pushed

- `lib/uploader.rb` `find_images` knew the symbol service failed (`transport_error`) but returned `[]`, and
  `Api::SearchController#symbols` answered 200 `[]`, which Button Settings shows as "No results found".
- Fix: `Uploader.last_find_images_error` (per thread, cleared at the start of every call and by the controller
  before it calls), set only when the list is empty because of a failure. The endpoint answers
  503 `symbol search failed` then. `find_images`' return value is unchanged, so its other callers and the
  specs that stub it are unchanged.
- Specs: an upstream 503 now gives 503 (red before the fix); a genuine empty result still gives 200 `[]`.
  `search_controller_spec.rb` 64 examples, 0 failures.
- Not yet checked: what Button Settings shows for the new 503 in the browser (the code says "Image retrieval
  failed unexpectedly."; `content-grabbers.js` open_symbols_search reject).

### Remaining in section 2

1. 2A: the unverified tests (in-flight answer after a rename; a hand-picked picture survives a rename). The
   hand-picked test timed out twice (5.5 s `waitsFor`), even with the manual-image shape the existing
   "when a manual image supersedes the automatic symbol" tests use; no exception was caught. Cause unknown.
   The two tests are parked in the session scratchpad, not in the branch.
2. 2A fix, then falsify tests 14 and 16; browser check on Modern and Basic (Basic: a dialog covered the tile
   after toggle_edit_mode in the scratch script; find which).
3. 2B: tile message plus Try again on a failed automatic lookup (both failure shapes now reach the reject path).
4. 2C browser check of the Button Settings message for a 503.

### Adversarial review of 3c6750a66 and a2fd77601 (2026-11-29, adversary agent; Medium items re-checked by hand)

Verdict: ship with conditions. 0 Critical, 0 High.
- **Medium, CONFIRMED:** the new-board wizard searches a failed word again on every lookup pass, 700 ms after
  each label edit, with no cap (`create-board-new.js` ~1561-1565, ~1603, ~1641; section 10 made failures
  retryable; develop cached them "so we do not retry forever"). With 2C, an OpenSymbols outage now lands in
  that path, so typing n words costs about n(n+1)/2 lookups against the one shared OpenSymbols token. Fix
  before pushing 2C: retry each failed word once, or back off after a 503, with a test.
- **Medium, CONFIRMED:** the two 2A red tests also pass for a fix that clears ANY picture before the lookup,
  which would wipe a hand-picked picture on every focus-out (label-field calls lucky_symbol on each focus-out,
  Escape included). Guard tests must land before the 2A fix: a hand-picked picture survives a rename; a
  focus-out with no label change sends no search; a failed lookup for the new word does not clear the picture.
- Low: the 2C specs cover only the v1 path (deployed environments use v2, `OpenSymbols.find_images_result`);
  add a v2 spec and an "outage is not tallied in missing_symbols" spec.
- Low: an upstream hang outlasts the client's first 8 s attempt (server upstream timeout 10 s), so the first
  503 is never seen and a second upstream call is made; with a token refresh it passes Rack::Timeout (16 s)
  and the browser gets a 500.
- Low: register `:uploader_find_images_error` in `lib/worker.rb` `clear_request_thread_caches` (that file asks
  for one central list of request-scoped thread keys).
- Low, pre-existing: a blank `q` makes find_images return false and the endpoint 500s (unchanged by 2C).
- Low: **correction.** Scot's 503s cannot have come from the upstream-failure path: before 2C the endpoint
  turned upstream failures into 200 []. His 503s came from somewhere else (infrastructure, or another 503 in
  ApplicationController). The 2A cause (no lookup once a picture landed) does not depend on where they came
  from, but 2C does not explain them. Check the staging logs for those requests.

### Second adversarial review: are the fixes needed, and are they the right fixes? (2026-11-29)

A fresh adversary agent challenged the findings above and the planned fixes. Key claims re-checked by hand
(CONFIRMED): `preview.suggestion` is the button's label when the answer lands (`edit_manager.js:2514`); undo
rebuilds Buttons from `raw()` (`:1312`); a swap rebuilds through `raw()` (`:1642-1644`); the wizard keeps no try
count on a failed word (`create-board-new.js:1641`, `:1656`).

Verdicts:
- **2C (503 on an upstream failure): keep.** 503 is this codebase's status for an unavailable dependency, and the
  thread-local holds up for the single reader.
- **Wizard retries: needed, change the fix.** Keep a try count on each failed word and search again only while
  tries < 2 (at most 2n lookups). This fixes section 10's code, and it must land with 2C. Rejected: global
  back-off (one blip blocks recovery for every word); no client retry (rewrites section 10's shipped test and
  moves outage load into the synchronous board save).
- **2A guard 3 ("a failed lookup for the new word keeps the old picture"): drop.** It encodes the bug: a drum
  tile showing a kite. Replace it with "a failed lookup for the new word leaves no picture, outcome 'failed'"
  (2B then offers Try again).
- **2A marker: change.** A marker stored on the Button object is lost on undo, swap and Modern rebuilds. Use an
  editManager map `image_id -> label searched`, captured when the lookup starts (not when it lands),
  normalized, and cleared when the edit session ends. Keep the rename check in `lucky_symbols` (label-field
  cannot pass an option through the not-in-edit-mode queue `pendingSymbols`).
- **Old word's answer after a rename (E): real, CONFIRMED by reading.** `still_wanted` must also compare the
  current label with the searched one. The parked test passed once because its stub named the saved image after
  `preview.suggestion`, which is already the new label: the bug produced `img-drum`. Rebuild the tests with one
  deferred per word, name saved images after `external_id`, and cover both orders. Re-key tests 14 and 16 the same
  way (stricter, not weaker).
- **Guards 1 and 2: keep, narrowed.** Guard 1: the automatic picture lands, then a hand-picked picture, then a
  rename: no search, the hand-picked picture kept. Guard 2: no search on an unchanged focus-out ONLY for a tile
  whose automatic picture matches its label (Enter on an empty tile must still retry).
- **Low items:** add `last_find_images_error` expectations to the existing v2 examples in
  `spec/lib/uploader_spec.rb`; add the not-tallied check inside the existing 503 example; register the thread key
  in `lib/worker.rb`. Drop from this PR: the 8 s / 10 s timeout (an env setting for every v2 search) and the
  blank `q` 500 (pre-existing). Scot's 503s: no code change; a staging log check is a follow-up.
- Split to a separate issue: the wizard re-requests words still in flight (pre-existing).

### Section 2A and 2C: fixes landed (2026-11-29)

Commits: 3c6750a66 (2C server), c2cd10637 (2C spec follow-ups), 6540d3030 (red tests + guards), 028aedb0a (fixes),
300eb60d6 (guard tightened).
- 2A: `editManager.auto_image_words` (image id -> word searched, reset when the board controller changes);
  `clear_stale_auto_image` clears an automatic picture on a rename (through change_button) so the new word is
  looked up; `still_wanted` requires the label to still be the word searched. Helpers sit at the end of
  `edit_manager.js` and every edit above the lint-baseline lines is line-neutral.
- Wizard: a failed word is searched at most twice (`tries`), Save still leaves it to the server.
- Tests: `lucky_symbol` 23/23, whole `editManager` module 134 pass + 1 pre-existing `xit`, `CreateBoardNewComponent`
  107/107, `npm run lint:js:ci` no new findings. RSpec search/worker/uploader: 269 examples, 1 failure
  (`uploader_spec.rb:263`, S3 policy URL), which fails the same way on clean develop (local environment).
- Falsified: with both fixes reverted exactly the 4 2A reds and the wizard red fail. Mutants: no label check in
  still_wanted -> the old-answer-first test fails; clear any picture -> the hand-picked guard fails; no label
  comparison in clear_stale_auto_image -> the unchanged-label guard fails (after it was made to use a typed
  label). worker.rb line removed -> the worker spec fails.
- Browser (local Rails + branch Ember, scripted symbol-search answers; scripts in the session scratchpad):
  - Modern and Basic, rename after the kite picture landed: `q=drum` sent, the tile ends with the drum
    picture.
  - Modern and Basic, rename while kite is still in flight: the late kite answer is dropped, drum stays, nothing
    left pending. (A mock that held kite exactly 8 s set off the existing client timeout retry; that is
    `utils/extras.js`, not this change.)
  - Button Settings on Basic: blocked request and 503 -> "Image retrieval failed unexpectedly."; 200 [] ->
    "No results found for kite".
- Not checked in a browser: a real OpenSymbols outage (the server half is covered by specs only).

### Section 2B: a failed lookup says so on the tile (2026-11-29)

Commits: 0ee710294 (red tests), 81a072d03 (fix), 1dcf5beb6 (message at the bottom).
- `lucky_symbols` sets `auto_symbol_status` on the Button (not in `Button.attributes`, never saved): 'failed'
  on a failed search (only if `still_wanted`, so an old word's failure never marks a renamed tile), 'none'
  when the word has no symbol; cleared when a lookup starts, a picture lands, or change_button changes the
  label or picture. With 2C, an upstream outage now reaches the 'failed' path instead of looking like 'none'.
- `components/auto-symbol-status` shows "Picture search failed" + Try Again, or "No picture found", on the Basic and
  older pages (both render `templates/board/index.hbs`: `routes/user/board-alt/index.js` templateName) and the
  Modern page (`components/board-detail-grid.hbs`). CORRECTION: an earlier version of this entry named
  `templates/user/board-alt/index.hbs`, which no route renders; the line added there was taken back in 137bf7210. Styles in `styles/_auto-symbol-status.scss` (`@use` from app.scss).
- Keeping Try Again off the tile (traced by a search agent, key lines re-checked): Basic and the older page
  select a tile on mouseup/touchend in `utils/raw_events.js`, before any click, so `.auto-symbol-status` was
  added to `ignored_region`; Modern selects on the card's click, stopped by the button's click handler;
  Enter/Space would reach raw_events' keyup on `.button` and Modern's `select_button_key`, so the button stops
  them bubbling (without preventDefault, so the browser still clicks it).
- Strings: `auto_symbol_search_failed`, `auto_symbol_none_found` in en.json and as `***` placeholders in the 12
  other locales (hand-placed: `i18n_generator.rb --generate/--merge` also reordered an unrelated en.json block and
  filled in other pending keys; those were left out). Try Again reuses `try_again`.
- Tests: 3 status tests in `edit_manager-test.js`, 5 in `tests/integration/auto-symbol-status-test.js`; all red
  before the fix for the right reason, green after; `editManager` 137 + 1 pre-existing skip; ESLint gate and
  template-lint clean. Mutant (mark every failure) fails the renamed-tile guard.
- Browser (local, scripted answers), Basic and Modern: the message shows inside the tile; a real mouse click on
  Try Again retries with no Button Settings; Enter on it retries and, with the service back, the picture lands
  and the message goes; a word with no symbol shows "No picture found". The first version covered the label, so
  it moved to the bottom.
- Broken-image icon on a Basic tile with no picture: fixed in 137bf7210 (Traci: fix in this PR). Cause: the
  edit-mode template drew `<img src={{button.local_image_url}}>` with no src; an `<img>` without src never fires
  onerror, so `Button.broken_image` (utils/button.js) never swapped in `square.svg`. The picture is now drawn only
  when there is one, as the Speak Mode render does (`utils/button.js` fast_html, `local_image_url` check).
  Side effect: on a tile with no picture, a tap where the broken icon was opens Button Settings on the General
  tab instead of the Picture tab (`utils/raw_events.js` `.symbol` branch); the icon was about 16 px.
  Browser: the label-only tile and "Safe" show no broken icon.

### Section 2C: a real outage, end to end (2026-11-29)

Local Rails started with `https_proxy=http://127.0.0.1:9` (a dead port), so every OpenSymbols call failed for
real; no scripted answers in the browser. Basic and Modern: `GET /api/v1/search/symbols` -> 503 from our
controller (`Completed 503` in 12 ms in the Rails log), and the tile shows "Picture search failed / Try Again".

Checking against the real symbol service is #1425 (filed 2026-11-29). Traci: the paid symbol-service connections
are not set up on dev or staging yet because they cost money; check as soon as Scot approves them.

### Where Scot's 503s came from (dev and staging logs, read-only, 2026-11-29)

- The 503s on `/api/v1/search/symbols` are on `lingolinq-web-dev` (8 since 11-20), 67 bytes, about 0.5 s. Cloud
  Run's own error: "the HTTP response was malformed or connection to the instance had an error".
- Cause: the Puma worker CRASHED: `ethon-0.15.0/lib/ethon/easy/operations.rb:30: [BUG] Bus Error` (or
  `Segmentation fault`) in libcurl `easy_perform`. Stack for the 16:57:31 one:
  `search_controller.rb:44` -> `uploader.rb:1258` -> `open_symbols.rb:163/40/13` -> `generate_new_token`
  (`open_symbols.rb:334`, the token POST) -> Typhoeus -> Ethon `easy_perform`. A crashed worker drops every
  request in flight on it, so Cloud Run answers them 503.
- NOT specific to the symbol search: 60+ such crashes on dev and staging since 11-15 (none earlier in the
  ~30-day retention window). Most common Ruby frames above Typhoeus: `models/concerns/extra_data.rb:253`
  (29, board extra-data fetch), `models/board.rb:246`, `api/button_sets_controller.rb:23/53/57`,
  `board_downstream_button_set.rb`, `open_symbols.rb:334` (6), `word_data.rb:1158`.
- Ruled out: libcurl signal timeouts (Typhoeus sets `nosignal: true` by default, easy_factory.rb:103); the Puma
  7.2.2 upgrade #1318 (reached dev 11-16 01:13 UTC, after the first crash 11-15 05:26 UTC); the sanitize bump
  #1315 (lockfile changed only the nokogiri constraint).
- Open lead, NOT verified: `lib/safe_http.rb` `build_resolve_slist` hands a curl slist to `FFI::AutoPointer`
  (freed on GC). If it is freed while a pooled easy handle still points at it, that is a use-after-free that
  crashes later, unrelated requests. SafeHttp predates the crashes (July), but #1299 (11-12/13) routed more
  fetches through it.
- Production not checked: reading `lingolinq-prod` logs was refused by the session's permission check.
- Not fixed in #1404: an app-wide native crash in all outbound HTTP needs its own diagnosis and PR (infra, dual
  review). Pending Traci's decision.

## Section 3: Enter and Tab on tile labels (2026-11-30)

- Diagnosis (browser, local Basic page, edit mode): Enter left focus on `<body>` (`label-field.js` handleKeyDown
  blurred the field). Tab alternated field -> the next tile's `<a class="button" tabindex="0">` -> its field, so
  every tile took two presses; that `<a>` is the one Scot saw. After Enter, Chrome continues Tab from the
  dropped point, so it lands on that `<a>` again. The 0x0 `<div>` did not appear with local data and could not be
  checked on dev (no test-account credentials here). `<BoardCanvas tabindex="0">` in the same template renders only
  outside edit mode. With the fix, Enter and Tab never use the browser's own order from a label field, so neither
  element is reachable from one (except Tab past the last tile, which leaves the grid on purpose).
- Fix in the shared `components/label-field.js` (Basic and Modern): Enter saves, starts the automatic symbol, and
  focuses the next tile with no label and no picture (then from the start); none left: the field lets go as
  before. Tab / Shift+Tab focus the next / previous tile's label; on the last / first tile the browser's Tab
  order takes over. Only visible fields of the same class in the same board; refocus by data-id one frame later
  (`requestAnimationFrame`, as `board-actions.js` does, not `@ember/runloop`).
- Tests: `tests/integration/label-field-keyboard-test.js` (4): 3 red before the fix for the right reason, 4/4 after.
  ESLint gate clean.
- Browser (local): Basic: Tab goes field to field, Shift+Tab back, `cup` Enter `hat` Enter fills the two empty
  tiles; Button Settings never opens. Modern: Tab and Shift+Tab work; Enter lets go because Modern's empty tiles
  have no field yet (section 5 adds them).

### Lessons

- In `tests/helpers/jasmine.js`, every `runs()` polls its condition (the last `waitsFor` registered before it)
  from the moment it is registered, so all steps poll at once. A step whose action makes an earlier condition
  false strands every later step on that condition. Chain steps explicitly (a counter set inside each `runs`).
- A unit-test stub that names saved images after `preview.suggestion` cannot catch a late answer for an old
  word: `suggestion` is the label when the answer lands. Name them after the word searched (`external_id`).
- `ember serve` started under `flock ~/.cache/lingolinq-locks/ember.lock` holds the lock for its whole life, so
  every `ember test` waits silently behind it. Stop the server (`fuser -k <port>/tcp`) before a test run, or
  start the server without the lock when you know no build will collide.

## Section 4: the new-board wizard grid size (2026-11-30)

- Decisions (Traci): typing never reshapes the grid (2026-11-28); at Create, "shrink" means the near-square
  grid that holds the words, in the order typed (4 words: 2 x 2), and more words than spaces offers to grow
  the grid rather than dropping words (2026-11-30).
- Cause: `create-board-new.js` `autoFitGrid` observed `model.grid.labels` and set the near-square size on every
  change unless `grid_size_chosen` was set; nothing set it when the default 5 x 6 was left alone. Create already
  had a partial-board dialog, but its shrink option was "drop empty rows and columns" (4 words: 1 x 4). Words past
  the grid were dropped on save (`_completeSaveBoard` places a button only when row < rows and col < cols).
- Fix: the observer and `grid_size_chosen` are gone. `utils/board_grid.js` gains `fit_grid` (the old auto-fit
  formula, gaps typed between words count, trailing blanks do not) and an `overflow` count in `analyze_grid`.
  The gate (`_confirm_grid_completeness`): more words than spaces opens the new `confirm-grow-board` ("Grow to
  R x C" or go back); fewer opens `confirm-partial-board` with "Keep" and "Shrink to" option cards, each with a
  `GridSizePreview` (shaded cells); no smaller near-square grid: the plain "Save board" as before; full: no dialog.
  Edits in `create-board-new.js` keep every `.eslint-todo` line in place (new helpers fill the observer's lines).
- Not changed: `components/new-board.js` has the same observer, but nothing in the app opens that modal (only
  its own file and the `modal-container` branch name it), and removing it would shift its lint-baseline lines.
- Tests: 167/167 in the targeted run (board_grid, the dialogs, the preview, the steppers, CreateBoardNewComponent).
  Falsified with three mutants in one build (the pre-fix wizard file, overflow forced to 0, a preview that never
  shades): 12 red, each for its own reason. Old-rule tests rewritten under Traci's decision (listed in 8d3566aab).
- Browser: the wizard page cannot render in a local development build, on develop too (see follow-ups), so the
  three dialogs were opened in the running app with the options the gate builds from the real `analyze_grid` /
  `fit_grid`: 4 words on 5 x 6 shows Keep 5 x 6 (30 cells, 4 shaded) and Shrink to 2 x 2 (4 of 4); 3 words on 2 x 2
  shows only Save board; 33 words on 5 x 6 shows Grow to 6 x 6 (33 of 36). Each choice returns its result. The
  full wizard flow needs a check on dev after deploy (deployed builds strip the assertion).

### Follow-ups found in section 4 (not fixed here)

- Local development builds cannot render `/create-board-new` (develop too): Ember Data asserts "You attempted to
  update `<IdentifierArray:board>.length`, but it had already been used previously in the same computation". First
  read by a `link-to` in `account-rail`, then updated when the wizard creates its new board record during the same
  render. Deployed (production) builds strip the assertion.
- The save drops gaps typed between words whenever the board has pictures, colours or a translation lookup
  (`_completeSaveBoard` uses the filtered `parsed_labels`), while the preview and the completeness gate keep them.

## Section 5: Modern empty tiles and the Button Settings automatic symbol (2026-12-01)

- Decision (Traci, 2026-11-28): Modern matches Basic. Asked 2026-12-01: build it, review it adversarially, check
  risks first.
- Causes (browser, local Modern edit mode, home board with two tiles emptied in the page):
  - The label field on empty tiles was hidden on purpose by #625, a styling redesign ("empty cells must not compete
    with real buttons"; content through Button Settings instead). Traci's decision replaces that.
  - Empty tiles were invisible because the base `.md-board-detail-symbol-card--empty` rule paints a faint navy wash
    meant for a light edit panel, but the edit canvas is dark (`.md-board-detail-main` rgb(55,65,81)). The white
    wash for the dark canvas excluded edit mode (`:not(.md-shell--board-detail-edit)`).
  - Button Settings' `labelChanged` only calls `change_button`; nothing called `lucky_symbol`.
- Fix:
  - `board-detail-grid.hbs`: the field shows on every tile in edit mode.
  - `app.scss`: the light white-wash rule now covers edit mode (selector edited in place; dark mode keeps its rule,
    the dark class sits on the same `md-shell` element).
  - `button-settings.js` `_symbol_for_new_label`: on close (willDestroyElement, before `_runClosing`), if the label
    changed since opening (`label_at_open`), one frame later `lucky_symbol(id)`, dropped if a picture is still saving
    (`pending_image`), edit mode ended, or another board is in edit.
  - `label-field.js`: Enter no longer calls `lucky_symbol` itself; the focusout handler does (Enter used to search
    twice, on develop too), with a fallback when focus could not move.
- Risks checked first: Button Settings opens from a tile click but not from a click in the label field
  (`board-detail.js:8657`); empty slots carry ids `find_button`/`change_button` resolve; `lucky_symbol` skips a
  button with a picture (`edit_manager.js` `needs_check`) and section 2's `still_wanted` drops a late answer; Basic
  and Modern share the `button-settings` component (`modal-container` converted list).
- Adversarial review of 949d03352 (adversary agent, each finding re-checked by hand): no Critical or High. Fixed:
  the wash test read the grid cell, not the card (my test bug); a lookup during a picture still saving (the lookup
  is dropped, not delayed); a lookup queued after edit mode ends (replayed on the next board edited); a test for a
  blur without Enter; the Enter fallback. The opening-snapshot test was written but removed (see the stop note). Left as follow-ups: two older app.scss comments (~65905, ~70060) still say the
  edit panel is light; empty tiles' field aria-label includes the internal id (`fake_0_1`), as every tile's does.
- Browser (local, symbol search stubbed and counted): Modern edit mode shows empty tiles with "enter label";
  `kite` Enter sets the label, moves to the next empty tile and searches once. Button Settings `sun` on an empty
  tile searches once, on close, none while open, on Modern and Basic; opening and closing a tile with a word
  searches nothing. Dark mode was not checked in the browser (the rule for it is unchanged).

### Follow-ups found in section 5 (not fixed here)

- Local development builds could not close Button Settings on the Basic page: `_runClosing` updated `color_key_id`
  during the dialog's teardown render, and Ember asserts. Already fixed on develop by #1408 (c2788c112, defers the
  update), which reached this branch in the develop merge d9effaa20; my local checks ran before that merge.

### Section 5 status at the stop (2026-12-01, Rule 0.13)

- Two self-inflicted test errors in this section (the wash test read the grid cell; a unit test called the real
  Button Settings `didInsertElement`, which needs the integrations service and more, so it threw
  "Cannot read properties of undefined (reading 'find_integration')"). Stopped here, before pushing.
- Verified: on the fix build, 63 of 64 targeted tests passed; the 64th was that test, which ran and failed in its
  setup (it was a new, never-pushed test; removed in 30431ca48, whose message wrongly says it "never ran"). Combined
  mutants (empty-tile field, wash rule, pending-picture guard, edit-mode guard, board guard, the lookup moved from
  focusout to Enter) turned 6 tests red for the right reason; the opening-snapshot mutant turned that test red only
  because its setup threw, so the snapshot is not covered; ESLint gate shows only the two known worktree artifacts.
- Gap left: no unit test ties the `label_at_open` line in `didInsertElement` to its behaviour. The browser check
  covers it (opening and closing a tile with a word searched nothing). A test needs a rendering test of the dialog
  or a smaller seam; decide before adding one.
- Browser checks re-run after the review fixes (2026-12-01): one search per word on Modern; Button Settings `sun`
  searches once on close on Basic and Modern, none for an untouched open and close. Not pushed at the stop: 7fa0e76cb, 949d03352, eff7d0fb6, 478bf2513 and the docs commit.

### Second adversarial review of section 5 (2026-12-01, adversary agent on ed37207ee; re-checked by hand)

No Critical or High. Open, to fix next (Traci: push to #1404 first, then fix the gap carefully):
- Medium, CONFIRMED (`edit_manager.js:2484` raises `pending_image` for automatic lookups too): the Button Settings
  guard drops a rename made while the previous word's automatic lookup is still in flight; that answer then fails
  `still_wanted`, so the tile is left blank. Fix: skip only for a live person-picked ('user') picture.
- Low: drop and "thumbnail as button image" never raise the flag (their picture still wins); the board is read at
  close, not open; the Enter fallback keeps focus, so leaving the field searches again; test gaps (the model half of
  the pending check, the controller check, the fallback, the opening snapshot through `create({appState})`, dark
  mode's wash, picture-only tiles keep the field).
- Outside section 5 (section 3, PLAUSIBLE): Enter in the button stash's label field can move focus to a tile behind
  the dialog (`_tileLabels` falls back to the whole document).
- Commit 478bf2513's title says the lookup "waits for" the person's picture; it drops the lookup.

### Section 5 follow-up after the second review (2026-12-01)

- Plan written first (scratchpad s5-plan.md) and reviewed adversarially before any code. Traci decided: keep the
  board check at dialog close; rewrite only the SETUP of the pushed test "no lookup while a picture the person picked
  is still saving" to start a real person-picked upload (assertion unchanged), and drop the bare-flag branch.
- Fix (1b8f09c8d): `pending_media.js` `person_picture_pending(id, board)` counts only a live 'user' token for
  'pending_image' with that id (loose ==) on that board; the drop's placeholder `{id}` has no board and matches on id.
  The Button Settings guard uses it instead of the `pending_image` flags, so a rename during the old word's automatic
  lookup gets its own lookup. Enter's fallback, when focus cannot move, blurs the field (one focusout, one lookup).
- Tests (5d276af7c): automatic lookup running, drop placeholder, number vs string id, another button, a sound, the
  same id on another board, another editor taking over, the opening snapshot through the real didInsertElement
  (appState handed in; `contentGrabbers.unlink()` after), the Enter fallback, dark mode's wash, picture-only tiles.
- Verified: 155/155 on the targeted filter; one combined-mutant build turned the 9 targeted tests red (kind, field,
  loose id, board, controller check, opening snapshot, fallback, dark exclusion, picture-only field); the code
  reviewer's own mutants agreed. Browser: kite + Enter searches once; Button Settings `sun` searches once on close on
  Basic and Modern (Basic now closes in dev builds, #1408), none for an untouched open and close.
- Review of the follow-up (adversary agent on 1b8f09c8d): ship. Its correction: Done, Escape and backdrop do NOT wait
  for the person's upload (`save_pending` drops pictureGrabber's promise), so the guard runs on every normal close.
- Follow-ups (Low): the drop placeholder matches its id on any board (give it the board at content-grabbers.js
  ~616); no test drives the real Done -> save_pending -> select_image_preview path; "Set as button image" uploads with
  no upload record (already so before); the auto-symbol test file's `boardButton` / `find_button` stub setup is no
  longer reached (remove in a reviewed test edit).

## PR reviews after marking #1404 ready (2026-12-01)

Traci asked to take #1404 out of draft and run all necessary reviews. #1404 touches no dual-review area
(auth/sessions, consent/ownership, other users' data, billing, AI routing/client, infra/deploy config, the
data-bearing gate), so one review is required; both the Codex connector review and a `/review-pr` pass ran.

- `/review-pr` (senior-dev pass by a fresh agent on the preflight diff only).
  `REVIEWED=PR lingolinq/LingoLinq-AAC#1404 at d30d51c9c18bb882e4c4f1046b0135d151d6717f`. Verdict: approve with
  comments, no Critical or High. Each item re-checked by hand:
  - M1 (`pending` nil in board.rb's ensure): not real; `pending` is assigned, and returns early if empty, before
    the `begin` (board.rb ~1406-1418).
  - M2 (503 flips the app offline): not real; the only app-wide 5xx branch is inside the token-refresh retry
    (utils/persistence.js:3818, reached from :3843); the other two (sync_board_fallback, board_owner) are board
    sync and loading checks; both symbol-search callers handle a rejection.
  - M5 (new test modules not loaded in CI): not real; they run by name from the same build loader (local runs).
  - M6 (synchronous symbol fallback in board create): real, small; parallel requests with a per-request timeout
    (open_symbols.rb:217) and a rescue in board.rb. Follow-up: background job.
  - M3 (the store's numeric twin goes stale after a save by address) and M4 (an older offline row under the
    address): plausible, sync area, follow-ups.
  - Low: renaming removes an automatic picture even when the new word has none (by design); a live region per
    tile; selectors without CSS.escape; "enter label" placeholder not translated (already so, now on every empty
    Modern tile).
- Codex connector review of d30d51c9c: one P2, CONFIRMED (`label-field.js:54`): a label field outside any board
  (the Button Stash dialog's) searched the whole document, so Enter or Tab could move focus behind the dialog.
  Fixed in e52e78abb (test) and 1e4dd0419: no board ancestor, no tile order.
- Compliance checklist comment (data minimization, serializer changed): the serializer change only keeps the
  board's address as the record id on a save response; no field is added. Left for Traci to tick.

## Section 6: failed uploads and media saves no longer block the page (2026-12-01)

- The six native `alert()`s in `services/content-grabbers.js` (picture, video, sound upload failures; picture,
  video, sound license-settings save failures) are now the app's error toast (`modal.error` ->
  `app_state.show_toast`; `components/app-toast.hbs`, role="status", Dismiss), kept up 8 seconds, saying what
  happened to the button. Wording approved by Traci. The technical cause still goes to `track_error`. Each replaced
  alert is one line, so the file's lint-baseline lines do not move; helpers at the end of the file.
- Approved test rewrites (Traci, 2026-12-01): setup of 3 picture + 3 video upload-failure tests (window.alert ->
  the in-app message; the video tests still check the cause via track_error); the one check in
  `e2e/save-waits.spec.js` that expected the native alert now expects no native dialog (Playwright is not in CI).
- Adversarial review of 7b4b0b140 (re-checked by hand), fixed in efd9c0149 / 4d1d5c0c8: labels with ' " & showed as
  HTML entities (i18n.t escapes interpolations, the toast escapes again; the label now goes in after translation);
  the license branches read the button at failure time (could name the next button; now captured at save start);
  sound with no button (badge sounds, batch recorder) says "nothing was changed" (Traci); test gaps.
- Traci's decision: when Save waits on an upload that fails, the board's "did not upload, so the board was not
  saved" message replaces the per-button one (one toast slot); kept as is.
- Verified: 257/259 targeted (2 skips existed before: pcs and symbolstix search); combined mutants turned the 13
  then 5 targeted tests red. Browser (local, POST /api/v1/images answered 500 in the page): the toast shows above
  the open Button Settings dialog on Basic and Modern, readable, still up at 6 s, gone by ~15 s; no native dialog.
- Follow-ups: "set thumbnail as button image" still uses `alert('nope')` (components/button-settings.js ~1505,
  controllers/button-settings.js ~980; not one of the six); the license branches also clear `pending_*` on whatever
  button the dialog shows at failure time (already so before); the toast text is smaller than the AAC sizing rule and
  its live region is inserted already filled (may not be announced; untested with assistive technology); the
  drop/file alerts (~498-601, ~3140) remain; e2e/save-waits.spec.js was not run here.
