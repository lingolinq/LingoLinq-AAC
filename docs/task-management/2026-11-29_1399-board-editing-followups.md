# #1399 board-editing follow-ups (PR #1404)

Tracking issue: #1399 (Scot's click-test of #1346 / #1354). One PR for all ten sections (#1404).
Branch: `traci/fix/1399-board-editing-followups`.

## Status

| Section | State |
|---|---|
| 1. False "Failed to save board" on Basic | Done (b36841b58). Dev check after deploy still open |
| 2. Automatic symbol (rename, silent failure, "No results") | In progress: 2C server half done; 2A diagnosed, red tests in |
| 3 to 8 | Not started |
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

### Lessons

- `ember serve` started under `flock ~/.cache/lingolinq-locks/ember.lock` holds the lock for its whole life, so
  every `ember test` waits silently behind it. Stop the server (`fuser -k <port>/tcp`) before a test run, or
  start the server without the lock when you know no build will collide.
