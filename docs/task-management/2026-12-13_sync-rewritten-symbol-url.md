# 2026-12-13 Offline sync downloads the dead no_2.png picture instead of its live replacement

Finding #3 from the native-app rebuild checks (Mobile App Readiness `u-pkg`). Two adversarial
reviews (12-12 on `182361e46`, 12-13 on `36a8c240d`) found it real. Branch
`traci/fix/sync-rewritten-symbol-url` from develop `697bd88f3`. Done under `/fix-proposal`
(sync and offline).

## Symptom

A Yes/No board seeded before the seed fix has its "No" picture at
`https://opensymbols.s3.amazonaws.com/libraries/arasaac/no_2.png`, which OpenSymbols removed (S3 403;
`no.png` answers 200). Every sync ends "with 1 error(s)":
`GET /api/v1/search/proxy?url=...arasaac/no_2.png` → 400. The picture is never saved for offline use.

Production read (12-13, read-only, audited): 0 `button_images` rows with `arasaac/no_2.png`; the system
`lingolinq/yesno` was created 2026-08-22, after the seed fix. So production has no affected user today.
The bug is latent: any database whose Yes/No board predates the fix (the local dev DB), and any button
saved with that address later.

## Fact sheet

**(a) Where is the URL read?**
- The download reads the raw `url`, not the rewritten one. CONFIRMED in `app/frontend/app/services/persistence.js`:
  - the direct request at `:1610`;
  - the OpenSymbols proxy at `:1623`;
  - the server proxy at `:1634`.
- `url_id = this.normalize_url(url)` (`:1530`) is used only as the storage key: the dataCache find
  `:1563`, the stores, and `url_cache[url_id]` at `:1777`-`:1812`. The second copy has the same
  shape: `app/frontend/app/utils/persistence.js:1567` (`url_id`), fetching raw `url` at `:1648`, `:1662`, `:1673`.
- The already-saved check reads `url_cache[url]` with the raw URL. CONFIRMED:
  - `has_local_copy`, `services/persistence.js:1461`. Its callers:
    - `store_url_quick_check` `:1463`;
    - the reuse check inside `store_url_now` `:1568`;
    - the linked-board check `:3279`, `:3285`, `:3297`;
    - `utils/speculative_pictures.js:26`.
  - The `store_url_quick_check` callers pass raw URLs, e.g. the board walk `:3192`.
  - The utils copy has its own inline check (`utils/persistence.js:1500`, `:1605`).
- Display offline reads through `find_url`, which normalizes first (`services/persistence.js:1214`).
  The button's fast path (`utils/button.js:812`, raw key) misses and falls to `load_image('local')`
  and then `find_url`. CONFIRMED by reading. So once the picture is saved under the `no.png` key,
  display finds it; `button.js` needs no change.

**(b) All the shapes the URL can hold.**
- The rewrite regex matches `/libraries/arasaac/no_2.png` followed by `?` or the end, on any host
  (`utils/symbol-url.js:5`). Hosts seen:
  - `opensymbols.s3.amazonaws.com`;
  - `d18vdu4p71yql0.cloudfront.net`;
  - `s3.amazonaws.com/opensymbols/` (which `find_url` maps to the CDN).
  The `cr=1` query the direct request appends comes after the rewrite.
- A URL may carry `?user_token=...`. `normalize_url` strips it (`services/persistence.js:799`), but
  the download NEEDS it: `LingoLinq.Image.personalize_url` adds `?user_token=` to protected LessonPix
  API URLs before they are stored (`models/image.js:187`). CONFIRMED. So the fix must apply only the symbol rewrite to
  the fetched URL, never the whole `normalize_url`.
- Writers of the URL that reach `store_url`:
  - board image URLs via `map_image_urls` and `personalize_url`;
  - contact and supervisor avatars;
  - board icons and backgrounds;
  - content retries (`item.url`).
  All go through `store_url` → `save_or_join` → `store_url_now`.
- Writers of `url_cache` keys: all normalized. CONFIRMED:
  - `find_url` writes `url_cache[url]` after normalizing (`:1214`, `:1241`-`:1277`);
  - prime caches write `item.data.raw.url`, the stored row's url, which is `url_id` (`:1341`-`:1363`);
  - `store_url_now` writes `url_cache[url_id]`.

**(c) Cross-file claims checked.**
- The utils copy is still reachable. When `window.persistence` is not the running service, the
  `persistenceProxy` falls back to its own methods (`utils/persistence.js:4569`), and
  `tests/unit/utils/persistence-saved-pictures-test.js` `on_utils_copy` exercises it. CONFIRMED.
  Both copies get the fix.
- The rewrite table has one entry, so no other URL is affected (`utils/symbol-url.js`). CONFIRMED.

## Red tests (written before the fix)

In `tests/unit/utils/persistence-saved-pictures-test.js`, reusing its fake XMLHttpRequest and proxy:
1. A `no_2.png` picture is requested directly at `no.png`, in the service and in the utils copy.
2. When the direct request fails, the server proxy is asked for `no.png`.
3. After it is saved, `store_url_quick_check` and `has_local_copy` asked with the `no_2.png` address
   count it as saved.
4. Guard (green before and after): a protected picture is still fetched with its `user_token`.

Weakest passing state: a fix that only renames the cache key (already the case) leaves 1 and 2 red; a
fix that only rewrites the fetch leaves 3 red.

## Proposal

**Diagnosis.** `store_url_now` downloads the raw `url` and keys the save by the rewritten `url_id`.
The already-saved check looks up the raw URL. So the dead address is fetched (400) on every sync.
If it were ever saved, it would still not count as saved under the old address.

**Candidate A (chosen).** Apply `rewriteBrokenSymbolUrl` to `url` at the top of `store_url_now`, in
both copies, before the reuse check, the fetch, and the file name. Apply it inside `has_local_copy`
and the utils copy's quick check.
- Only URLs matching the dead-symbol regex change; every other URL is byte-identical.
- The `user_token` is kept, because only the symbol rewrite runs, not `normalize_url`.

**Candidate B.** Rewrite at each source before `store_url`: `map_image_urls`, avatars, icons,
backgrounds, retries. Rejected: about ten call sites, so it is easy to miss one, and a new caller
would reintroduce the bug.

**Candidate C.** Fix the data on the server (a rake task or migration rewriting `button_images.url`),
or rewrite in the server proxy. Rejected as the fix:
- production has 0 rows, so a migration would only touch dev and staging data;
- it does not cover boards already stored on devices, or a URL saved later;
- the proxy route would still spend a server round trip.

**Simplest alternative considered.** Fetch `url_id` instead of `url`. Rejected: it strips
`user_token` and breaks protected images.

**Risks.**
- The file name is derived from the raw URL (`services/persistence.js` `local_system_filename`), so a
  rewritten picture gets the `no.png` file name. Nothing else could already hold that file except a
  real `no.png` save, which is the same picture.
- `has_local_copy` now answers true for a `no_2.png` URL when `no.png` is saved. That is intended:
  it is the same picture.

**Unresolved.** None that the fix depends on. The display fast path in `utils/button.js:812` still
misses for `no_2.png` and falls back to `find_url`: a small cost, left as is.

**Mutations that must turn the tests red.**
- Removing the rewrite in `store_url_now` must turn tests 1 and 2 red.
- Removing it in `has_local_copy` must turn test 3 red.
- Swapping it for `normalize_url` must turn test 4 red.

## Proposal review (adversarial, read-only) and what changed

Verdict APPROVE WITH CHANGES. Each finding checked against the code before acting:
1. CONFIRMED: the utils copy has three more raw lookups in its linked-board check
   (`utils/persistence.js:3306`, `:3312`, `:3324`), besides `:1500` and `:1605`. Change: the utils copy
   gets its own `has_local_copy` (applying the rewrite), and all five lookups go through it, so the
   rewrite lives in one place per copy.
2. CONFIRMED: my red test "the second copy ... counts the removed picture as saved" could not pass
   even with the fix (with `window.persistence` null the utils copy has no file storage and the real
   module `store`), and it made real requests. Replaced by a test that seeds the utils copy's cache
   with the `no.png` key and asks both checks with the `no_2.png` address.
3. CONFIRMED: two of my tests called `store_url_now` without the fake network and so sent real
   requests to S3 (specs must not touch the network). Already rebuilt on `fetch_counting_routes`.
   My error.
4. CONFIRMED: the sheet's "all url_cache writers use the normalized key" was wrong.
   `utils/board_device_copy.js:143` writes the raw `image_urls` value, and `utils/button.js:1258`
   writes `url_cache[key] = false`. This does not affect the fix: a raw-key entry only helps raw
   lookups. Also: `find_url` normalizes at `services/persistence.js:1214`; the proxy's fallback to
   its own methods is around `utils/persistence.js:4603` (`:4569` creates it).
5. CONFIRMED but NOT changed here: the board walk asks `store_url_quick_check(personalized)` with
   `?user_token=` still on (`services/persistence.js:3187-3192`), while the key strips it, so
   protected LessonPix pictures never count as saved and are queued every sync. Not folded in:
   normalizing inside `has_local_copy` also changes the reuse check in `store_url_now` (`:1568`), and
   `tests/unit/utils/persistence-saved-pictures-test.js` "a protected picture is downloaded again (it
   can answer with a fallback)" records that protected pictures are fetched again on purpose. Needs
   its own diagnosis: recorded as a separate finding.
6. Accepted: the rewrite goes after the early return (`data:`, `file:`, localhost, extras not ready)
   and before `url_id`, so that result is unchanged.
7, 8, 9: no change needed (resolved objects already carry the rewritten `url_id`; `save_or_join`
   joins by the normalized URL; tests 1 to 3 and the token guard sound; the proxied-path recorder is
   additive).

Not separately tested: the linked-board lookups at `utils/persistence.js:3306`/`:3312` sit deep inside
the utils copy's sync walk; they are covered through the shared `has_local_copy` they now call.

## The fix as applied

(First fix. Superseded on 2026-12-16 for `has_local_copy`: it now looks up `normalize_url(url)`; see the
protected-picture sections below.)

- `services/persistence.js`:
  - `store_url_now` rewrites `url` with `rewriteBrokenSymbolUrl` after the early return and on the
    same line as `url_id`. Only that rewrite runs, so `user_token` stays.
  - `has_local_copy` applies the rewrite to the key it looks up.
- `utils/persistence.js` (the fallback copy):
  - the same rewrite in `store_url_now`;
  - a new `has_local_copy`;
  - `store_url_quick_check`, the reuse check and the three linked-board lookups now all call it.
- Both files keep their original line counts, because `.eslint-todo` anchors grandfathered
  findings by line. A first version added lines and failed `npm run lint:js:ci` on shifted rows.
  `lint:js:ci` now reports `new=0`.

## Verification

- **Red before the fix:** 5 of the 6 new tests failed, each for the stated reason; the token guard
  passed. The run was `ember test --filter "Unit | Utility | persistence saved pictures"`, 38 tests.
  - The first version of two tests sent real requests to S3. I rebuilt them on the fake network:
    my error.
  - One test could not pass at all. Replaced, per the review.
- **Green after:** 38/38.
- **Falsified on the final form.** Each mutation was restored from a saved copy of the fixed file,
  not with git:
  - removing the service fetch rewrite turns tests 1 and 2 red;
  - removing the utils fetch rewrite turns test 3 red;
  - removing the rewrite in the service's `has_local_copy` turns test 4 red;
  - removing it in the utils copy's `has_local_copy` turns test 5 red;
  - swapping the fetch rewrite for `normalize_url` turns the token guard red.
- **Related tests:** `ember test --filter "/persistence|store_url|sync|symbol|picture/i"`: 1073 tests,
  0 fail (11 skip, 3 todo), on the first form of the fix. The rerun on the final form is recorded
  below.
- **Full suite:** not run locally; the Mac's load was 20 to 25 from other sessions.

## Trace to the read

- **Fetch:**
  - the direct request `services/persistence.js:1610`;
  - the OpenSymbols proxy `:1623`;
  - the server proxy `:1634`;
  - the utils copy `:1648`, `:1662`, `:1673`.
  All read `url`, which is rewritten at the top of `store_url_now`, after the early return and before
  every one of those reads, on every path through the function.
- **Already-saved checks:**
  - `has_local_copy` (service `:1461`, utils `:1497`) rewrites its argument before reading `url_cache`;
  - every caller (the quick check, the reuse check, the linked-board lookups) reads through it.

## Separate finding (not fixed here)

Protected LessonPix pictures never count as saved in the board walk, so they are queued on every sync.
- The walk asks `store_url_quick_check(personalized)` with `?user_token=` on
  (`services/persistence.js:3187-3192`).
- The saved key has the token stripped (`normalize_url`).
- Whether re-downloading them is intended (the server can answer with a fallback image; see the test
  "a protected picture is downloaded again") needs its own diagnosis.

## Related-tests rerun on the final form: incomplete

Two reruns of `--filter "/persistence|store_url|sync|symbol|picture/i"` on the final form were
truncated by `Browser timeout exceeded: 120s`, at host load 24 to 26 from other sessions:
- the first ran 606 of 1073 tests, all passing;
- the second ran 216 tests, 200 passing. Its 16 failures were all
  `Unit | Component | button-settings automatic symbol`, each at the 15 s test limit.

That module run alone hung on its first test the same way (browser reaped, about an hour of wall
time). Not judged a regression, for three reasons (Rule #0 item 11):
- the run never completed;
- neither the test file (`tests/unit/components/button-settings-auto-symbol-test.js`) nor
  `app/components/button-settings.js` refers to persistence, `url_cache`, `store_url` or the symbol
  rewrite;
- the same tests passed in the complete 1073-test run on the first form of this fix, which had the
  same logic (the final form only moved code onto existing lines for the lint baseline).

Still owed: one complete run of the related filter (or the full suite) on a quiet machine or in CI,
before merge.

## 2026-12-16: diagnosis of the separate finding (protected pictures): REAL

Claim: every sync downloads every protected (LessonPix) picture again, because the "already saved?"
check is asked with the `?user_token=` URL while saves are keyed without it.

All CONFIRMED by reading, on `697bd88f3`:
- **Where the URL comes from.** The board walk builds `personalized = LingoLinq.Image.personalize_url(image.url,
  user.get('protected_image_token'), ...)` (`services/persistence.js:3187-3189`), which appends
  `?user_token=<token>` to `/api/v1/` LessonPix URLs (`models/image.js:187`).
- **The token is different on every user load.** `User#protected_image_token` is
  `"<global_id>-<expires_at>-<sig>"` with `expires_at = now + 30 days` (`app/models/user.rb:5245-5249`), and
  `lib/json_api/user.rb:65` renders a fresh one each time. So no saved key could ever equal a
  token-bearing URL from a later sync.
- **The saved key strips the token.** `normalize_url` removes `[?&]user_token=[\w-]+$`
  (`services/persistence.js:798-799`); the token's characters all match `[\w-]`. `store_url_now` saves
  under that `url_id`; prime caches restore the same key from the stored row.
- **The only gate misses.** `store_url_quick_check(personalized)` → `has_local_copy` reads
  `url_cache[url]` with the token on, so it is always false (`:3192`, `:1461`).
- **Being already saved does not skip the walk.** For an unchanged board, `safely_cached` only logs
  ("has already been cached locally"); the picture loop runs for every visited board
  (`services/persistence.js:3107-3192`).
- **Nothing downstream stops the download.**
  - In a browser with file storage, `check_for_local` is false for a protected URL (not
    `trusted_not_to_change`), so `store_url_now` downloads.
  - In the installed app, it finds the row, but `has_local_copy(url)` is again asked with the token
    (`:1568`), and `usable_database_copy` refuses protected URLs by design
    (`utils/database_picture.js:8-12`), so it downloads.

**Is it intended?** No evidence that it is:
- The deliberate rule (`database_picture.js:8-12`) covers only reusing a database row on a device
  without file storage, because the server answers a request WITHOUT a valid token with a fallback
  picture (`users_controller.rb:1232-1240`).
- The board walk always sends a valid token, so it gets the real picture or the server's cached
  copy (`:1241-1260`).
- A deliberate refresh already exists: the manual Sync button re-downloads untrusted URLs
  (`force_reload && !trusted_not_to_change`, `services/persistence.js:1565`).
- The automatic re-download comes only from the key mismatch.

**Effect.** For a person using LessonPix pictures, every sync (automatic ones included) downloads each
protected picture on every visited board through our server: extra data use, server load, and sync
time on the old, slow devices most users have. No data loss: the picture is saved again each time.

**Who.** Only accounts whose boards use LessonPix (protected) pictures. How many in production:
not checked (would need a production read).

**Not done.** No fix. A likely shape is normalizing the key inside `has_local_copy` and the quick check
(never the fetch). It would need its own `/fix-proposal`, including whether the installed app's
refusal of database rows for protected URLs should stay.

## 2026-12-16: the owed complete run

`ember test --filter "/persistence|store_url|sync|symbol|picture/i"` on the final form, host load ~1:
1073 tests, 1059 pass, 11 skip, 3 todo, 0 fail. Complete: the same totals as the first run.

## 2026-12-16: fix proposal for the protected-picture re-download (same PR, Traci's call)

Traci: fix it in this PR. The facts are in the diagnosis above.

**Trade-off, decided by Traci.** After someone's LessonPix access lapses, the full-size pictures already
saved on their device stay until they press Sync. Today the bug swaps them for the server's fallback
(LessonPix's public 100x100 drawing) at the next automatic sync.
- LessonPix's full terms could not be read: the site answers 403 to automated reads. The public pages
  say nothing about pictures already on a device after a lapse.
- The "already saved?" check was built to skip saved pictures, so keeping them is the designed
  behaviour.
- The manual Sync button still re-downloads protected pictures: `force_reload && !trusted_not_to_change`
  (`services/persistence.js:1565`). That is unchanged.

**Candidate A (chosen).** Inside `has_local_copy`, in both copies, look up `this.normalize_url(url)`
instead of `rewriteBrokenSymbolUrl(url)`.
- `normalize_url` already applies the symbol rewrite (`:797`) and also strips a trailing
  `?user_token=` (`:798-799`). That is the same key every saver uses: `store_url_now`'s `url_id`,
  `find_url`, and the rows that prime caches reads.
- The fetch keeps the raw URL with its token; only the symbol rewrite applies there (first fix).
- Effect:
  - the board walk's quick check and the installed app's reuse check in `store_url_now` now find a
    saved protected picture;
  - linked-board checks and the speculative preload skip get the same answer.

**Unchanged on purpose.**
- With no file storage (iPad Safari, the Home Screen app), a saved row is never reused for a protected
  picture (`utils/database_picture.js:8-12`): the row may hold the server's fallback.
- `url_cache` holds no file there: with no `local_url`, `store_url_now` only sets
  `url_uncache[url_id] = true` (`services/persistence.js:1781`). So `has_local_copy` stays false and
  those devices still download protected pictures each sync, as designed.

**Candidate B.** Strip the token at the board walk, before the quick check. Rejected:
- it fixes one caller of four (walk, reuse check, linked boards, preload);
- the reuse check would still miss.

**Simplest alternative.** Store under the token-bearing key. Rejected: the token changes on every user
load (`user.rb:5245-5249`), so nothing would ever match.

**Risks.**
- A protected picture saved while access had lapsed (the fallback) now also stays until a manual Sync.
  Before, the next automatic sync after renewal replaced it; after, the person presses Sync.
  Symmetric with the trade-off above.
- `has_local_copy` is called through the utils proxy by `utils/speculative_pictures.js`. There `this`
  is the proxy, and `this.normalize_url` resolves to the service's method. Same path as `this.url_cache`
  today.

**Red tests (added to `persistence-saved-pictures-test.js`).**
1. Service: a protected picture saved under its token-free key counts as saved when asked with a
   different token, through both `store_url_quick_check` and `has_local_copy`.
2. Utils copy: the same, with the cache seeded.
3. Installed app, automatic sync: a saved protected picture is reused, not downloaded. Before the fix
   it is downloaded. Needs the helper to find the row under its token-free key (an additive
   `row_key` option).
4. Guard, green before and after: installed app, manual Sync: a saved protected picture is downloaded
   again.
5. The existing "with no file storage, a protected picture is downloaded again" stays as the guard
   for the database rule.

**Mutation that must turn them red.** Restoring `rewriteBrokenSymbolUrl` inside either copy's
`has_local_copy` must turn tests 1 to 3 red. Removing the `force_reload` re-download must turn
test 4 red.

### Proposal review (adversarial, read-only) and what changed

Verdict APPROVE WITH CHANGES. Checked each finding myself.
1. **CONFIRMED, and it changed the design: the manual Sync button would NOT have re-downloaded a saved
   protected picture.**
   - The board walk queues a button picture only when `store_url_quick_check` misses
     (`services/persistence.js:3192`, utils copy `:3220`), and that gate ignores `force`.
   - Only the three Sync buttons pass `force` (`components/sync-details.js:299`,
     `components/sync-progress-drawer.js:156`, `components/dashboard/authenticated-view.js:1636`).
   - `store_url_now`'s `force_reload` refresh is therefore reached only on a miss. My proposal's
     "until they press Sync" was false: without more change, a saved picture would stay
     indefinitely.
   - To make Traci's decision true as stated, the walk's decision moved into
     `walk_stores_picture(saved, url, force)` in `utils/database_picture.js`, used by both walks:
     queue when no saved copy is known, and on the Sync button also for a saved protected picture.
   - My earlier "guard" test called `store_url_now(force)` directly, past the walk's gate: a false
     guard. It is now labelled as the store step only. The gate decision is tested in
     `tests/unit/utils/database-picture-test.js`.
2. CONFIRMED wording fix: with a service present, the utils Proxy binds methods to
   `window.persistence` (`utils/persistence.js:4594-4600`), so `this` is the service, not the proxy.
   `normalize_url` resolves on every caller's `this`.
3. CONFIRMED: no behaviour change except for URLs ending in a `user_token` and `no_2.png` URLs.
   `url_uncache` is written under `url_id`, so reading it under the normalized key is consistent.
4. Reworded: the linked-board checks and the display paths read board `image_urls`, which carry no
   token, so they are unaffected, not "now find it".
5. CONFIRMED fine: the no-file-storage rule still holds, and so do prime caches and the content retry.
6. CONFIRMED, and added a negative test. "Strip every query string" would have passed my tests, so:
   a saved URL asked for with `?v=2` does not count as saved.

### Applied

- `has_local_copy` (both copies) looks up `this.normalize_url(url)`.
- Both board walks: `if(walk_stores_picture(<quick check>, personalized, force))`.
- `utils/database_picture.js` gains `protected_picture(url)`, now also used by
  `picture_kept_in_database`, and `walk_stores_picture`.
- Line counts unchanged in both persistence files: the imports go on existing lines.
  `lint:js:ci` `new=0`.

### Verification

- **Red before:** the 4 `database_picture` tests and the 3 protected-picture tests failed, each for
  the stated reason.
- **Green after:** 47/47 on `--filter "/persistence saved pictures|database_picture/"`.
- **Falsified, each restored from a saved copy:**
  - the service's `has_local_copy` back to rewrite-only turns 2 tests red;
  - the utils copy's turns 1 red;
  - `walk_stores_picture` returning `!saved` (no Sync refresh) turns the Sync-button test red;
  - returning `!saved || !!force` (refresh everything) turns the same test red, on its "only a
    protected one" assertion.

## 2026-12-16: pre-push red-team review (/adversary-review-local, two slices)

This was the LOCAL substitute; the canonical `/adversary-review` and `/review-pr` did not run here. No
Critical or High findings. Each finding was checked by me:
- **Docs (Low, CONFIRMED, fixed).**
  - The learnings entry contradicted the final `has_local_copy` and under-described when a test hits
    the network (protected and lang paths go direct on any host).
  - Two entries broke the archive format: a dated task-log link, two citations, 8 lines.
  - Five task-log line citations were off.
  - All rewritten or corrected. The first fix's "as applied" section is marked superseded.
- **Test leak (Low, CONFIRMED by reading, fixed).** "the second copy ... also downloads the live
  address" left the utils copy's own `url_cache`/`url_uncache` set. It now saves and restores them,
  as the other utils-copy tests do.
- **Walk call sites untested (Low, accepted).**
  - `walk_stores_picture` is unit-tested, but nothing checks that the board walks pass `force`
    through (`services/persistence.js:3192`, `utils/persistence.js:3220`).
  - The walk is one very large function with no seam for a unit test, and both call sites were read
    line by line.
  - Recorded as a known test gap.
- **Expired token on a manual Sync (Low, PRE-EXISTING, narrower now).** If the in-memory user (and so
  the token) is older than the token's 30-day life, pressing Sync replaces saved LessonPix pictures
  with the fallback. Base did that on every sync; now only on the Sync button.
- **Shared device without a page reload (Low, PLAUSIBLE, follow-up).**
  - `has_local_copy` no longer includes the person's token in the key, so with
    `auth_spa_transition` on, sign-out does not reload the page. `clear_user_state`
    (`services/app-state.js:2140`) does not clear `url_cache`, so a second person's automatic sync
    could skip a LessonPix picture still remembered from the first person's session. Their own
    on-device database (named per user) then lacks it.
  - The display already shared this cache before this change.
  - `auth_spa_transition` is not in `ENABLED_FRONTEND_FEATURES` (`lib/feature_flags.rb:136`), so by
    default sign-out reloads and the cache is empty. Production's setting not checked.
  - Fix belongs in `clear_user_state` (clear `url_cache`/`url_uncache`); session code, so not folded
    into this PR.

## 2026-12-16: final verification

- Related filter `"/persistence|store_url|sync|symbol|picture/i"`, host load ~4: 1082 tests (1073 plus
  the 9 new), 1068 pass, 11 skip, 3 todo, 0 fail. A complete run.
- After the test-leak fix: `--filter "/persistence saved pictures|database_picture/"` 47/47;
  `npm run -s lint:js:ci` OK (`new=0`).
- The full Ember suite was not run locally; CI runs it.

## 2026-12-19: merged develop before opening the PR

- Develop was 37 commits ahead. The only conflict was `learnings-archive/2026-12.md` (both sides appended); kept both, no develop line dropped.
- Develop's #1562 (sidebar Alert picture, `app/frontend/app/utils/sidebar_pictures.js:33`) asks `store_url_quick_check` whether a picture is saved, so it now gets the normalized lookup too.
- On the merged tree: `--filter "/database_picture|persistence saved pictures|sidebar pictures/"` 55/55, a complete run; `npm run -s lint:js:ci` `new=0`.

## 2026-12-19: are the three low items real and likely? No; none fixed

- **Shared device after an SPA sign-out (`auth_spa_transition`): not a defect of this change.** The no-reload sign-out never runs in
  the installed app (`app/frontend/app/services/session.js:814-818`, `!capabilities.installed_app`). The on-device database is chosen
  once per page load from the signed-in user name (`app/frontend/app/utils/capabilities.js:2513-2524`,
  `app/frontend/app/utils/_stashes.js:309-312`), and `url_cache` is rebuilt from that same database. So within one page load
  `url_cache` and the open database agree, and "already saved" is true only when the file really is on the device. That the web SPA
  path keeps the first person's database open for the next person is older than this branch and wider than pictures. The flag is
  not in `ENABLED_FRONTEND_FEATURES` (`lib/feature_flags.rb:136`). CONFIRMED by reading; not run.
- **An expired token when Sync is pressed: not reachable.** The token lasts 30 days (`app/models/user.rb:5257`), and every sync
  first reloads the user and stops if that fails (`app/frontend/app/services/persistence.js:2109-2111`), so the walk personalizes
  with a newly issued token. The server's fallback picture is served only for a token it rejects (`app/controllers/api/users_controller.rb:1231-1240`),
  or when the person has no LessonPix access, where the fallback is the intended result. CONFIRMED by reading.
- **No test of the hand-off from the Sync button to `walk_stores_picture`: a coverage gap, not a defect.** Traced: the Sync buttons
  call `sync('self', true)` (`app/frontend/app/components/sync-details.js:299`, `app/frontend/app/components/sync-progress-drawer.js:156`), `sync` passes
  `force` to `sync_boards` (`app/frontend/app/services/persistence.js:2284,2286`), and `force` is that function's own parameter,
  neither reassigned nor shadowed before the walk (services 2863 to 3192; utils copy 2893 to 3220). A walk test needs the full
  sync harness in `tests/utils/persistence-sync-test.js` (about 160 lines of setup each); not added, given the cost.
