# Sync downloads more pictures at once, under file names that cannot clash

Branch `traci/fix/sync-picture-downloads` from develop c0ee67ca8 (merge). Approved by Traci 2026-12-11. Measurements:
`2026-12-10_sync-batch-downloads.md`. No feature flag (sync fixes). Status: PROPOSAL, under adversarial review.

## Learnings consulted
2026-11 archive: a queue worker that resolves an item must also continue or count itself out (`store_url`). 2026-12: mark
work as in flight synchronously. `.eslint-todo` pins lines in `services/persistence.js`: keep edits line-neutral, new
code in a new `utils/` module.

## Fact sheet
(a) Where read
- CONFIRMED `store_url` (`services/persistence.js:1466-1514`): one FIFO, `max_watchers` 3; 2 when `capabilities.mobile`; 1
  when also `capabilities.system == 'Android'`. A second copy exists in `utils/persistence.js:1505`.
- CONFIRMED the file name (`:1706-1732`): `(sum % 10000) + '0000.' + first 20 chars of the file name + '.' + sum + ext`,
  `sum` = the URL's character codes added up. `assert_directory` (`utils/capabilities.js:1350`) uses the first FOUR
  characters as the sub-folder, so that prefix must keep its form.
- CONFIRMED each saved row keeps its own `local_filename`, and readers use that (`find_url`, `prime_caches`), never the
  formula: a new formula leaves saved files working.
(b) Shapes
- Two URLs, one name: same character sum and same first 20 characters (also the same file name in two folders).
- The SAME URL queued twice: many boards share a picture; `store_url` does not join requests for a URL in progress, and
  `store_url_quick_check` only sees finished saves. Both runs remove and write one file at once. NOT exercised by the
  measurements (every test picture is unique). Reachable today on desktop (3 at once); more slots make it likelier.
- Platforms: Android browser; Android app (`capabilities.installed_app`); iOS; iPad (`mobile` true, `system` "Mac",
  `utils/platform_detect.js:54`, so 2); desktop browsers; desktop app.
- Downloads that are not direct (other hosts, button-set JSON, failed direct tries) go through the server's
  `/api/v1/search/proxy`; production has 2 workers x 5 threads.
(c) Cross-file claims
- CONFIRMED by 12-vs-12 syncs: the failure at 6 is the name clash. 0 clashes in 20,125 local real picture URLs.

## Proposal
1. `utils/picture_files.js` `local_file_name(url, extension)`: today's name plus a 53-bit hash of the whole URL before the
   extension. Synchronous and pure (crypto.subtle is async and missing on some web views). Candidates rejected: the
   picture id (one picture has several versions; `store_url` gets only the URL; some sounds have none); checking the
   device for a taken name (a race, and a read per picture); a longer prefix (still clashes across folders).
2. Same picture one at a time: in the worker, an item whose URL is being saved runs after that save settles, so it finds
   the saved copy. Candidate rejected: sharing one promise (items differ in sync id, keep_big and force_reload).
3. `picture_slots(capabilities)`: desktop browser 6 (was 3); Android browser 3 (was 1); everything else unchanged
   (Android app 1, iOS and iPad 2, desktop app 3).
Not included: repairing names that already clash on a device. No real clash has been seen and production has no real
users yet; a clashed picture is corrected when it is next downloaded.
Open: more slots can mean more simultaneous proxy requests per device (3 to 6 on desktop). Cap those at today's number?

## Tests (red first) and the mutant each must fail on
- two URLs with one old name get different names; same URL same name; the first four characters unchanged (mutants: no
  hash; hash of the file name only; prefix changed);
- two queued saves of one URL never overlap, the second runs after the first settles OR fails, and other URLs are not
  held (mutants: no check; not released on failure);
- slots per platform (mutants: installed Android raised; iPad raised; iOS raised);
- through the real file-storage path (`tests/utils/filesystem-test.js`): two clashing URLs end as two files.

Existing tests that encode the old behaviour (Rule 14: Traci approved updating both, 2026-12-11): `tests/utils/filesystem-test.js:917-926` pins the
exact old file name; `tests/unit/services/store-url-queue-test.js` fills 3 slots to make later items wait.

## Review of the proposal (2026-12-11), each claim checked in the code
- Changed: a repeat request for a picture being saved JOINS that save ("run after it" let two waiters overlap and could
  strand the queue). Button sets (json) are never joined.
- Added: downloads our own server answers (the proxy, and protected pictures, which Rails fetches) keep today's limits.
- Added: the limits are tested through `store_url` itself.
- Corrected: a picture already saved from a trusted address is NOT downloaded again, so a name that already clashes on a
  device stays. Still not repaired: no real clash has been seen, and production has no real users yet.
- `utils/persistence.js`' own `store_url` never runs (the Proxy finds the service's), so it is left alone.

## Built (2026-12-11)
`utils/picture_downloads.js`; line-neutral edits in `services/persistence.js`. Red first against the old service: 8 of the
new service tests failed, plus the updated file-name test. Green: 1,036 tests in the wider filter, 0 failed, 10 skipped.
16 mutants, each built and run alone, all caught: slots not wired; installed Android raised; iOS and iPad raised; no
fingerprint; fingerprint of the file name only; an order-blind fingerprint; never joins; token not stripped; join not
released on failure; join never released; json joined; type not in the join name; proxy not gated; protected pictures not
gated; gate not released on failure; gate using the larger limit.
`store-url-queue-test.js` also pins the platform: an earlier test leaves another device type behind in a wide run.

## Before and after (2026-12-11)
Same harness, 50 ms round trip, no bandwidth limit, one run at a time. "Before" is the new branch with develop's
`services/persistence.js`. First sync, seconds; every run saved every board and picture with no errors:
| Account | Device profile | Before | After |
|---|---|---|---|
| 2,104 pictures | Android Chrome | 138, 134, 134 | 47, 47, 45 |
| 2,104 pictures | desktop Chrome | 46, 46, 45 | 24, 26, 25 |
| supervisor of 3, 735 pictures | Android Chrome | 48 | 20 |
| supervisor of 3, 735 pictures | desktop Chrome | 20 | 14 |
While syncing: the longest page stall was 126 ms before and 90 ms after; a board request answered in about 115 ms both
times. Simulated phones on a fast computer: whether a low-end Android phone stays smooth at 3 is for the #1314 round.

Adversarial review of the code (982888686): no findings.
