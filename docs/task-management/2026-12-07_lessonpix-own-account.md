# LessonPix on your own account, without extras: fact sheet, final proposal, red tests (2026-12-07)

Branch `traci/fix/lessonpix-own-account` (worktree `LingoLinq-AAC-lessonpix`), from `origin/develop` 0c67c55ee.
Stage: IMPLEMENTED and verified, dual review round 1 done (section 10), uncommitted. Traci chose S1 + H1 and
decided the open questions (section 4); the fix, red tests and proofs are in sections 7 to 9, the review and its
follow-ups in section 10.
The change touches the user serializer next to subscription data, so it gets dual review before a PR.

Learnings check: `LEARNINGS.md` and `learnings-archive/` have no entry for `lessonpix` or `protected_sources`.
The `extras` and `premium` matches are unrelated (`utils/extras.js`, the dashboard Extras card, the trial bar).

## The problem

The server lets a user who connected their own LessonPix account ("Connect To LessonPix",
`templates/user/edit.hbs:411-413`) use LessonPix without extras. The user JSON never says so, and every
client check that decides which symbol libraries to offer, or which library a copy is made with, reads only
the extras flags. Those users are not offered LessonPix, and a LessonPix preference is silently replaced
with `original` when a board is copied for them.

## 1. Fact sheet

### (a) Where the value is read

Server enforcement (all CONFIRMED):

- `User#enabled_protected_sources(include_supervisees=false)`, `app/models/user.rb:4780-4801`: `lessonpix` if
  `Uploader.lessonpix_credentials(self) || subscription_hash['extras_enabled']` (`:4790`); `pcs` and
  `symbolstix` only with `extras_enabled` (`:4791-4792`); with `include_supervisees` it adds each supervisee's
  own list (`:4793-4797`). The result is cached under `protected_sources/<flag>` (`:4785-4786`, `:4799`).
- `Board#swap_images`, `app/models/board.rb:3009-3011`: the same rule, uncached, on the AUTHOR passed in.
- Who the author is:
  - Copy jobs (`links_copy*` decisions, home-board copies, library copies): `User#copy_board_links` calls
    `starting_new_board.swap_images(swap_library, self, ids)` with `self` = the user the copy is FOR
    (`app/models/user.rb:5048-5053`); `retry_incomplete_library_swap` does the same (`:4318-4320`).
  - `POST /boards/:id/swap_images` (the copy dialog's `keep_links`/`remove_links` branch,
    `utils/edit_manager.js:2858-2864`, and the swap-images dialog): the author is the CALLER, `@api_user`
    (`app/controllers/api/boards_controller.rb:1081`).
- Search: `POST /search/protected_symbols` uses the target user's (or caller's) own credentials
  (`app/controllers/api/search_controller.rb:63-77`); `Uploader.find_images` for lessonpix reads
  `lessonpix_credentials(user)` (`lib/uploader.rb:1186-1192`).
- `Uploader.lessonpix_credentials`, `lib/uploader.rb:1019-1046`: nil unless `LESSONPIX_PID` and
  `LESSONPIX_SECRET` are set; with extras plus `LESSONPIX_USER`/`LESSONPIX_MD5`, the shared account;
  otherwise looks up the template integration and the user's integration (two queries) and DECRYPTS the
  stored md5 (`GoSecure.decrypt`, `:1031`).

Client reads (all CONFIRMED at HEAD; each reads only `extras_enabled` / `subscription.extras_enabled`):

| Site | Lines | What it decides | User object it reads |
|---|---|---|---|
| `components/set-as-home.js` `set_library_for_user` | 63-68 | library for the copy | `selected_user` |
| `components/set-as-home.js` `symbol_libraries` | 97-101 | libraries offered | `selected_user` |
| `components/set-as-home.js` `updateCurrentlySelectedId` | 166-171 | library for the copy | `selected_user` |
| `components/copy-board.js` `symbol_libraries` | 208-212 | libraries offered | `current_user` |
| `components/copy-board.js` `user_board` | 247, 250 | preselected library: `preferences.preferred_symbols` with NO check, so a PCS preference is preselected for a user who cannot use it and the server then refuses the swap | `current_user` |
| `components/eval-status.js` `symbol_libraries` | 86-90 | libraries offered | `user` |
| `components/assessment-settings.js` `symbol_libraries` | 85-101 | libraries offered; reads `subscription.lessonpix`, which no own-record JSON ever sets | `appState.currentUser` |
| `utils/board-copy.js` `copy_or_reuse_as_home` | 141-146 | library for the copy | caller's `user` |
| `utils/assign-vocal-flair-home.js` `copyLibraryForUser` | 46-53 | library for the copy | caller's `user` |
| `components/sidebar-editor.js` `_copyLibrary` | 389-395 | library for the copy | `appState.currentUser` |

Correct today (async `find_integration`, online only): `components/button-settings.js:225-233`,
`components/swap-images.js:76`. The old `controllers/modals/assessment-settings.js:105-151` also called
`find_integration`; the component conversion dropped it (a conversion regression).

Also reads `subscription.lessonpix` and `find_integration` (not on Traci's list, same defect class):
`utils/eval.js:1403-1416` (`checks_for[user_id].lessonpix`). See "Other findings" below.

Which JSON each dialog's user comes from (CONFIRMED):

- `set-as-home` `selected_user` (`components/set-as-home.js:76-90`): with no supervisees, `sessionUser` (the
  full own record). With supervisees: `sessionUser` for self; else a `sessionUser.known_supervisees` row
  (`models/user.js:871-881` = `all_supervisees || supervisees`), which is a LIMITED row built with
  `supervisor:` (`lib/json_api/user.rb:267` nested in the own record, `app/controllers/api/users_controller.rb:646`
  for the 10+ refetch at `models/user.js:849-854`); else `store.peekRecord` (a full record); else
  `appState.quick_users`, filled by `components/user-select.js:252-254` from
  `GET /organizations/:id/users` (`components/user-select.js:189`), which is also a limited row built with
  `supervisor: @api_user` (`app/controllers/api/organizations_controller.rb:37`).
- `copy-board` `current_user`: `store.findRecord('user', id)` (`components/copy-board.js:238-246`), a FULL
  record from `users#show` (`app/controllers/api/users_controller.rb:25`). For a supervisee the supervisor holds
  `model` permission, so the `json['permissions']['model']` block (`lib/json_api/user.rb:56`) applies and
  `subscription` is sent (`:185`).
- `eval-status` `user`: `model.user`, opened with `sessionUser` (`components/dashboard/authenticated-view.js:1782`,
  `services/app-state.js:1656`) or the user page's model (`controllers/user/index.js:1535`): full records.
- `assessment-settings`: `appState.currentUser` (full).
- `utils/board-copy.js`, `utils/assign-vocal-flair-home.js`, `sidebar-editor`: the session/current user (full).
- Supervisor rows (`supervisee:` branch, `lib/json_api/user.rb:255`, `users_controller.rb:616`): no symbol
  dialog reads them (searched every `symbol_libraries` and `preferred_symbols` reader above).

### (b) Every shape the reported value can hold

Writers of the facts behind it: `subscription_hash['extras_enabled']` (`app/models/concerns/subscription.rb:1073`
paid extras, `:1075` trial unless `extras_disabled`), the LessonPix `UserIntegration` row (connect and
disconnect), the `LESSONPIX_*` environment, and `DEVELOPMENT_EXTRAS_ENABLED` (dev only). The new field can be:

1. `[]`: no extras, no own LessonPix (or LessonPix env not configured).
2. `['lessonpix']`: own LessonPix, no extras (the case this fixes).
3. `['lessonpix', 'pcs', 'symbolstix']`: extras (LessonPix comes with extras even without an account).
4. ABSENT: a record cached offline before the field shipped, a limited row from a route that does not send
   it, a record built by older server code during a deploy.
5. Stale for up to 30 minutes after a DISCONNECT (see (c), cache). Never stale after a connect.
6. In development with `DEVELOPMENT_EXTRAS_ENABLED`: all three, although `Board#swap_images` does not honour
   that variable and still refuses PCS without extras (`app/models/board.rb:3009`).
7. A malformed value (not an array) is not produced by any writer; the helper treats it as absent.

Client-side shapes of the user object: Ember Data record (`get`), plain object row (no `get`). Full records
carry `subscription.extras_enabled` but no top-level `extras_enabled` (the model declares no such attr;
`models/user.js:162` `subscription: attr('raw')`); limited rows carry top-level `extras_enabled`
(`lib/json_api/user.rb:456-457`) and no `subscription`.

### (c) Cross-file claims, checked

- CONFIRMED: no user JSON carries LessonPix access for the own record. `json['subscription'] = user.subscription_hash`
  (`lib/json_api/user.rb:185`); `subscription['lessonpix']` is set only when `args[:subscription]`
  (`:458-461`), whose only caller is `lib/json_api/organization.rb:129` (org subscriptions list).
- CONFIRMED (probe spec, run and deleted, output below): the cache key is the user's `cache_key`
  (`Class+id-updated_at.to_f:cache_token`, permissable-coughdrop 0.3.4 `lib/permissable.rb:43-51`).
  CONNECTING LessonPix bumps the user's `updated_at` (`UserIntegration#assert_device` →
  `user.update_setting('has_user_integrations', true)`, `app/models/user_integration.rb:107-118`), so the cache
  misses and the new value is computed; this held for a re-connect too. DISCONNECTING does not touch the user
  (`after_destroy :disable_device`, `:15`, `:246-254`), so `enabled_protected_sources` keeps returning
  `['lessonpix']` from cache for up to 30 minutes (`set_cached` default, `app/models/concerns/permissions.rb:41-43`)
  while `lessonpix_credentials` already returns nil. Probe output:
  `before=[]` / `after-connect key changed, sources=["lessonpix"] creds=true` /
  `after-disconnect key UNCHANGED, sources=["lessonpix"] creds=false` / `reconnect key changed`.
  The same staleness already affects image JSON today (`app/controllers/api/images_controller.rb:36`, the
  board JSON at `app/models/board.rb:2575`).
- CONFIRMED: cost. Cache hit: one Redis GET. Miss: `subscription_hash` up to three times (each computes
  `billing_state`), two `UserIntegration.find_by` queries and one decrypt (`lib/uploader.rb:1027-1031`), then a
  Redis SETEX. On a roster page this is per row: `JsonApi::User` pages default 25, max 50
  (`lib/json_api/user.rb:5-6`); the org users route uses the default (`organizations_controller.rb:37`). The own
  record is rendered on every session refresh.
- CONFIRMED: `DEVELOPMENT_EXTRAS_ENABLED` is read only in `enabled_protected_sources` (`app/models/user.rb:4782`),
  only when `Rails.env.development?`, and returns before the cache. Not read in production, staging or test.
- CONFIRMED: no existing client field has this meaning or name (searched `allowed_sources`, `protected_sources`,
  `enabled_sources`, `symbol_access`, `available_libraries` in `app/frontend/app` and `lib/json_api`).
  `models/board.js:1310-1330` has a `protected_sources` computed about a BOARD's protected images (different
  meaning, different model). `components/start-codes.js` and `button-settings.js` use `premium_symbols` for the
  extras flag. Existing tests: `spec/models/user_spec.rb:4808-4845` (method, cache, supervisee union, all with
  stubs); `spec/lib/json_api/user_spec.rb` had nothing on this; `tests/models/user-test.js` has nothing on it.
- CONFIRMED: a brand-new account has extras (trial, `subscription.rb:1075`), so the affected users are
  post-trial accounts without paid extras, or with `extras_disabled`.
- CONFIRMED: the full user record is cached offline as the raw response (`serializers/user.js` header comment,
  persistence `store_eventually`), so an added attribute reaches the offline copy on the next online fetch, and an
  older cached copy lacks it (shape 4).

## 2. Diagnosis

The server and client use two different rules. The server grants LessonPix on "own credentials OR extras"
(`user.rb:4790`, `board.rb:3011`); every client check uses "extras" only, because the only signal the client
receives is `extras_enabled`. For a LessonPix-only user that hides LessonPix in four dialogs and drops a
LessonPix preference to `original` in five copy paths (table above). `assessment-settings` reads
`subscription.lessonpix`, which the own record never carries. `copy-board` separately preselects the raw
preference, so a user who cannot use PCS gets PCS preselected and the server refuses the swap without telling
anyone.

## 3. Candidate designs (S1 and H1 chosen)

### Server field

**S1 (recommended). Top-level `enabled_protected_sources`, an array, sent wherever the dialogs read.**

- Name and shape: `json['enabled_protected_sources'] = user.enabled_protected_sources(false)`, always an array
  (possibly empty) where it is sent, so a cached record is overwritten. Same name as the server method, so a grep
  connects the enforcement and the report.
- Where: (1) inside the `json['permissions']['model']` block (`lib/json_api/user.rb:56`) for the own record and a
  supervisor's full view of a supervisee; (2) inside the `limited_identity` `if args[:supervisor]` branch
  (`:381`) for supervisee rows, the `/supervisees` index and the org roster. Not on other limited rows (goal
  authors, utterances, gifts, board versions) and not on supervisor rows (no reader; less exposure).
- `false`, never `true`: the server checks the user the copy is for (or the caller), never the union of a
  supervisor's supervisees. `true` would over-grant (a supervisor with one PCS supervisee would be offered PCS
  and refused at swap time).
- Caching: reuse the method's cache (30 min, invalidated on connect). Optional extra: clear
  `protected_sources/false` and `/true` on the user when their LessonPix integration is destroyed, which removes
  shape 5 for both the new field and today's image JSON. That widens the change; decide in review.
- Ember: `enabled_protected_sources: attr('raw')` on `models/user.js`, and `serialize: false` in
  `serializers/user.js` `attrs` (server-computed, never sent back).

**S2. Nest it in `subscription`** (`json['subscription']['protected_sources']`) on full records, plus a top-level
field on limited rows (which have no `subscription`). No new Ember attr. Rejected as the recommendation: two read
paths for one fact (as today with `extras_enabled`), and `subscription_hash` is a billing object other code
compares and caches.

**S3. Booleans** (`lessonpix_enabled`, keeping `extras_enabled` for PCS/SymbolStix). Smallest diff, mirrors
`subscription.lessonpix`. Rejected: encodes the rule twice (client must still know that extras imply LessonPix),
and the next protected library needs another field.

**Simplest alternative considered: client-only, `find_integration` everywhere** (as `button-settings` does).
Rejected: it is an online-only network call (fails offline, the case Traci requires), it answers "has an
integration" rather than the server's rule, and it cannot run for a supervisee row without another request per
row.

### Client helper

**H1 (recommended). One pure util, `app/frontend/app/utils/symbol-access.js`:**

- `protected_libraries_for(user)`: the array when `enabled_protected_sources` is an array; otherwise (absent or
  malformed) all three when `extras_enabled || subscription.extras_enabled`, else `[]` (exactly today's rule, so an
  old cached record behaves as it does now). Reads with `emberGet`, so records and plain rows both work.
- `can_use_symbol_library(user, lib)`: true for any library that is not protected; `pcs_hc` follows `pcs`.
- `usable_symbol_library(user, lib)`: `lib` when usable, else `'original'`; no preference gives `'original'`.
- Every site in the table switches to these: the three list builders keep their own lists and add LessonPix and
  PCS/SymbolStix independently; the five copy-library blocks become `usable_symbol_library(user, pref)`;
  copy-board's preselect becomes `usable_symbol_library(user, pref)`; assessment-settings drops
  `subscription.lessonpix`. The three identical list builders (set-as-home, copy-board, eval-status) could also
  share one builder; that is a second, optional step (Rule #0.6 says extract when an idea appears twice; it
  appears three times).

**H2. A computed on the User model** (`user.can_use_symbol_library(lib)`). Rejected: supervisee rows and roster
rows are plain objects, not models, so half the sites could not call it.

## 4. Decisions (Traci, 2026-12-07)

1. **Whose access, per copy decision: match what the server checks.** Full copies (`links_copy`,
   `links_copy_as_home`, `links_copy_as_sidebar`; `User#copy_board_links`, author = the copy's owner,
   `app/models/user.rb:5048-5053`) use the selected user's access. Single-board copies (`keep_links`,
   `remove_links`; `POST /boards/:id/swap_images`, author = the caller, `boards_controller.rb:1081`) use the
   caller's access.
2. **Cache:** clear the protected-sources cache when a LessonPix integration is removed, in this change.
3. **Eval:** move `utils/eval.js`'s LessonPix/PCS access check onto the helper, with a test; trace the
   `eval.js:1106` check (now CONFIRMED inverted and reachable, fixed in this change, section 5.4).
4. **Roster and supervisee rows** carry `enabled_protected_sources`: acceptable for supervisors and org managers,
   only on the rows the server already sends them (the `supervisor:` branch; no new route, no other limited row).
   CORRECTED after review (L4): the roster gate is org EDIT (`organizations_controller.rb:19`,
   `allowed?(@org, 'edit')`), which admits org assistants and the managers of an admin or upstream organization as
   well as the org's own managers, so those viewers see the field too.
5. **Extract the repeated list builder** (set-as-home, copy-board, eval-status) into the shared helper.

## 5. Final proposal

### 5.1 Server: `enabled_protected_sources` on the user JSON (S1)

`lib/json_api/user.rb`, `JsonApi::User.build_json`:

- Inside `if json['permissions'] && json['permissions']['model']` (`:56`, next to `json['subscription']` at
  `:185`): `json['enabled_protected_sources'] = user.enabled_protected_sources(false)`. Own record and a
  supervisor's full view of a supervisee.
- Inside the `limited_identity` branch, `if args[:supervisor]` (`:381-444`): the same line. This covers the nested
  `supervisees` (`:267`), `GET /users/:id/supervisees` (`users_controller.rb:646`) and the org roster
  (`organizations_controller.rb:37`). Not added to the `supervisee:` branch, `include_goal`, or any other limited row.
- Always `false` (the user's own access), never the supervisee union. Always an array where sent.
- Cost: reuse the method's 30-minute cache. To avoid the repeated `subscription_hash` calls on a miss in the
  limited branch, the method may take an optional precomputed hash; decide during the fix only if a measured roster
  render shows it matters (not required for correctness).

### 5.2 Server: clear the cache when LessonPix is removed

`app/models/user_integration.rb`: a new `after_commit :clear_protected_sources_cache, on: :destroy` (after
review L1: after the commit, so the clear cannot run for a removal that rolls back, and any error, Redis included,
is rescued and logged, so a cache failure never fails or rolls back the removal). It runs only for a LessonPix
integration (`settings['template_key'] == 'lessonpix'`, set in `generate_defaults` `:31-33`) with a user, reloads
that user fresh
(`User.find_by(id: user_id)`, because the key is built from the CURRENT `updated_at`, permissable
`lib/permissable.rb:43-51`) and calls `clear_cached('protected_sources/false')` and
`clear_cached('protected_sources/true')` (permissable `:67-69`).

- Removal paths (CORRECTED after review; the earlier "only removal path" claim was wrong): `integration.destroy` in
  `Api::IntegrationsController#destroy` (`app/controllers/api/integrations_controller.rb:66-75`) AND
  `Webhook#delete_user_integration` (`app/models/webhook.rb:291-295`), which also calls `destroy`. Both run the
  callback. No `delete`/`delete_all` of `UserIntegration` exists in `app/` or `lib/` (searched).
- Chosen over `user.touch`: touching moves `updated_at`, which also changes `sync_stamp` for users without one
  (`lib/json_api/user.rb:58`) and every other `updated_at`-keyed cache; clearing the two keys changes only what is
  stale.
- Not covered (recorded, not in scope): a SUPERVISOR's own `protected_sources/true` (the union over supervisees,
  used for image JSON, `images_controller.rb:36`) is keyed on the supervisor's record and stays stale up to 30
  minutes after a supervisee disconnects. The new field never reads it.

### 5.3 Client: `app/frontend/app/utils/symbol-access.js` (H1), and every call site

Exports (the stub already has these names):

- `protected_libraries_for(user)`: the `enabled_protected_sources` array when it is an array; otherwise all three
  when `extras_enabled || subscription.extras_enabled`, else `[]`. Reads with `emberGet` (records and plain rows).
- `can_use_symbol_library(user, lib)`: true for an unprotected library; `pcs_hc` follows `pcs`.
- `usable_symbol_library(user, lib)`: `lib` if usable, else `'original'`; empty gives `'original'`.
- `symbol_library_options(user)`: the list the three dialogs built, same order and i18n keys
  (`original_symbols`, `use_opensymbols`, `use_lessonpix`, `use_symbolstix`, `use_pcs`, `use_twemoji`,
  `use_noun-project`, `use_arasaac`, `use_tawasol`), each protected entry included only when usable.
- `library_for_copy(decision, lib, owner, caller)`: `usable_symbol_library(caller, lib)` for `keep_links` and
  `remove_links`, `usable_symbol_library(owner, lib)` for every other decision.

Call sites the fix changes:

| File | Function | Change |
|---|---|---|
| `app/frontend/app/models/user.js` | attrs (`:162` area) | add `enabled_protected_sources: attr('raw')` |
| `app/frontend/app/serializers/user.js` | `attrs` | `enabled_protected_sources: { serialize: false }` |
| `app/frontend/app/components/set-as-home.js` | `set_library_for_user` (63-68), `updateCurrentlySelectedId` (166-171) | `usable_symbol_library(u, pref)` |
| same | `symbol_libraries` (92-107) | `symbol_library_options(u)` |
| `app/frontend/app/components/copy-board.js` | `symbol_libraries` (203-218) | `symbol_library_options(u)` |
| same | `user_board` preselect (247, 250) | `usable_symbol_library(user, pref)` |
| same | `tweakBoard` (`lib`, 349) | `library_for_copy(decision, lib, current_user, appState.sessionUser)` |
| `app/frontend/app/components/eval-status.js` | `symbol_libraries` (80-97) | `symbol_library_options(u)` |
| `app/frontend/app/components/assessment-settings.js` | `symbol_libraries` (85-101) | build from `can_use_symbol_library(currentUser, ...)`; drop `subscription.lessonpix`; computed keys on `appState.currentUser.enabled_protected_sources` and `subscription.extras_enabled` |
| `app/frontend/app/utils/board-copy.js` | `copy_or_reuse_as_home` (141-146) | `usable_symbol_library(user, pref)` |
| `app/frontend/app/utils/assign-vocal-flair-home.js` | `copyLibraryForUser` (46-53) | `usable_symbol_library(user, pref)` |
| `app/frontend/app/components/sidebar-editor.js` | `_copyLibrary` (389-395) | `usable_symbol_library(user, pref)` |
| `app/frontend/app/utils/eval.js` | new `evaluation.library_checks_for(user)`; the `checks_for` block (1400-1417); `intro_board` (1106) | see 5.4 |

The copy-board list itself stays the selected user's (what the primary, full-copy buttons apply). When the
selected user is the caller the two checks agree. For a supervisee, the single-board buttons now send the library
the caller can use instead of one the server would refuse. Residual: a library only the CALLER can use is not in the
list, so it cannot be picked for a single-board copy of a supervisee's board. Showing a per-decision list would mean
changing the dialog layout; not proposed.

`components/button-settings.js` and `components/swap-images.js` (async `find_integration`) are left as they are: they
are correct today, and swap-images checks the board owner's integration for a caller-authored swap; changing that is
not part of this fix.

### 5.4 Eval (`utils/eval.js`)

- CONFIRMED inverted and reachable. The symbols section's `auto` steps (`eval.js:1259-1262`) pick the first library
  in the shuffled list that is NOT in `level.libraries_used` (`:1556-1566`). `intro_board` pre-marks libraries the
  account cannot use: PCS/high-contrast PCS/SymbolStix when `!checks_for.pcs` (`:1101-1105`), but LessonPix when
  `checks_for.lessonpix` is TRUE (`:1106-1108`), contradicting its own comment. Result: an account with LessonPix
  never gets LessonPix in the rotation, and every other account is shown LessonPix images
  (`https://lessonpix.com/drawings/...` thumbnails, `eval.js:3034` onward). Red test confirms (section 8).
  Fix: `if(!evaluation.checks_for[user_id].lessonpix)`.
- `checks_for` (`:1400-1417`) is filled once per page load from `subscription.lessonpix` (never on the own record),
  an online-only `find_integration`, and `subscription.extras_enabled`. Replace with
  `evaluation.library_checks_for(currentUser)`, built on `protected_libraries_for`: `{lessonpix: true}` when
  LessonPix is usable, `{pcs, pcs_hc, symbolstix: true}` when PCS/SymbolStix are. Recompute on each callback rather
  than caching for the page lifetime (it is a pure read of the cached record), so connecting LessonPix applies
  without a reload. Keying stays on `sessionUser.id` with access from `currentUser`, as today.

### 5.5 Mutations that must turn the tests red after the fix

- Serializer `enabled_protected_sources(true)` → nested-list example red; drop it from the `supervisor:` branch →
  limited-row examples red.
- Remove the new `after_destroy` (or clear only `/false`) → the user_integration example red.
- Helper ignores the field → LessonPix-only tests red; offers LessonPix always → the "neither" guard and `[]` cases
  red; no fallback → "cached before it existed" red; `library_for_copy` ignores the decision → both copy-board
  decision tests red.
- Revert any call site → its component/copy test red. Revert `eval.js:1106` → eval rotation test red.

## 6. Risks (after the decisions)

- **Over-grant:** guarded by `false` (asserted), PCS/SymbolStix only with extras (asserted server and client), and
  the "neither" component guard.
- **Roster exposure:** supervisors and org managers learn whether a listed user has their own LessonPix account, on
  rows they already receive. Accepted (decision 4). No username, token or credential is sent.
- **Roster cost:** a cache miss per row is two queries and a decrypt; 30-minute cache; pages up to 50 rows.
- **Dev only:** `DEVELOPMENT_EXTRAS_ENABLED` reports all three while `swap_images` refuses PCS without extras. Left as is.
- **Offline:** a record cached before the field falls back to today's extras rule; nothing gets worse offline.
- **Eval behaviour change:** after the `:1106` fix, accounts without LessonPix stop seeing LessonPix images in the
  symbols rotation, and LessonPix accounts start seeing them. That is the intended rule, but it changes what an eval
  shows; worth a line in the PR.

## 7. Red tests, round 1 (written before any fix)

Tests are new; no existing test was edited. Logs are in the session scratchpad
(`/private/tmp/claude-501/-Users-traciday-Documents-GitHub-lingolinq-LingoLinq-AAC/c338a6be-4936-4879-8fc0-20b750356ee0/scratchpad/`).

### RSpec (`lpx-red-rspec-json-user.log`, `lpx-red-rspec-board.log`)

`spec/lib/json_api/user_spec.rb`, `describe "enabled_protected_sources"` (LessonPix env set with `env_wrap`; the
account is stored the way `UserIntegration#process` stores it, with no network call):

| Example | Result | Red output |
|---|---|---|
| own record, LessonPix and no extras, reports `['lessonpix']` | RED | expected `["lessonpix"]`, got `nil` |
| own record, neither, reports `[]` | RED | expected `[]`, got `nil` |
| extras reports all three; LessonPix-only reports `['lessonpix']` only | RED | expected `["lessonpix", "pcs", "symbolstix"]`, got `nil` |
| supervisor's full view of a LessonPix supervisee reports `['lessonpix']` | RED | expected `["lessonpix"]`, got `nil` |
| limited supervisee row (`supervisor:`) reports `['lessonpix']`, and `[]` for a plain supervisee | RED | expected `["lessonpix"]`, got `nil` |
| nested `supervisees` list: supervisor `[]`, LessonPix supervisee row `['lessonpix']` | RED | expected `[]`, got `nil` |
| limited row with no supervisor does NOT carry the key | GREEN, characterization guard | |

Totals: `7 examples, 6 failures`. Each red example passed its preconditions first (credentials resolve,
`extras_enabled` is nil, `permissions['model']` is true), so it fails only on the missing field.

`spec/models/board_spec.rb`, `describe "swap_images"`: "lets an author with their own LessonPix account and no extras
swap to lessonpix only" (refuses pcs and symbolstix, proceeds for lessonpix). GREEN as expected: a
characterization of the server rule the client must match. `1 example, 0 failures`.

### Ember (`lpx-red-ember.log`; Node 22.23.4, `ember build --environment test` into the scratchpad, `ember test --path <dist> --filter "/symbol-access|LessonPix-only/i" --query "timingStrict=1"`)

`tests/unit/utils/symbol-access-test.js` (the helper contract; red against the empty stub):

| Test | Result |
|---|---|
| a LessonPix-only user keeps lessonpix and is refused pcs and symbolstix (record and plain row) | RED |
| a user with extras keeps every protected library | RED |
| the reported list wins over the extras flags when both are present | RED |
| a record without the field falls back to extras (both shapes) | RED |
| a malformed field is treated as missing | RED |
| libraries that are not protected, and no user, pass through | RED |

`tests/unit/components/symbol-library-lessonpix-test.js` (current code; first failing assertion shown):

| Test | Result | First failure |
|---|---|---|
| set-as-home, for yourself | RED | `self: LessonPix is offered` false |
| set-as-home, for a supervisee row (reads the row; PCS preference falls back) | RED | `supervisee: LessonPix is offered` false (the `selected_user` is the row assertion passed) |
| copy-board: LessonPix offered; preselection is usable | RED | `copy-board: LessonPix is offered` false |
| eval-status | RED | `eval-status: LessonPix is offered` false |
| assessment-settings (also no `pcs_hc`) | RED | `assessment-settings: LessonPix is offered` false |
| a user with neither is offered no protected library (all four dialogs) | GREEN, guard against a fix that offers LessonPix to everyone | |
| sidebar-editor `_copyLibrary` | RED | expected `lessonpix`, actual `original` |

`tests/unit/utils/symbol-library-copy-test.js`:

| Test | Result | Failure |
|---|---|---|
| `copy_or_reuse_as_home` copies with LessonPix, original for a PCS preference | RED | expected `lessonpix,original`, actual `original,original` |
| `assignStarterBoardAsHome` the same | RED | expected `lessonpix,original`, actual `original,original` |

Totals: `# tests 15, # pass 1, # skip 0, # fail 14`. No leak-check, late-assertion or queued-fetch failures in the
run. ESLint on the four new frontend files: clean.

### Mutations that must turn the tests red after the fix

- Serializer: send `enabled_protected_sources(true)` → the nested-list example fails (supervisor gets `['lessonpix']`).
- Serializer: drop the field from the `supervisor:` branch → the limited-row and nested-list examples fail.
- Helper: ignore the field (extras only) → every LessonPix-only test fails; offer LessonPix always → the "neither" guard
  and the helper's `[]` cases fail; drop the fallback → the "cached before it existed" test fails.
- Revert any one call site to the extras check → that site's component or copy test fails.

## 8. Red tests, round 2 (the decisions)

New tests only; no existing test edited. Logs: `lpx-red2-*.log` in the session scratchpad.

RSpec, `spec/models/user_integration_spec.rb`, `describe "removing a LessonPix integration"`
(`lpx-red2-rspec-user-integration.log`): `1 example, 1 failure`. Warms both caches (`['lessonpix']`), destroys the
integration, confirms `lessonpix_credentials` is nil, then fails: `expected: [] got: ["lessonpix"]`.

Ember (`lpx-red2-ember.log`, Node 22.23.4, rebuilt test bundle, `timingStrict=1`): `# tests 6, # pass 0, # fail 6`,
no leak-check or late-assertion failures.

| File | Test | First failure |
|---|---|---|
| `tests/unit/utils/symbol-access-options-test.js` | list keeps the dialogs' order, filtered by access | `extras: the full list, as before` (stub) |
| same | full copy uses the owner's access; keep/remove_links the caller's | `links_copy: the owner has LessonPix` (stub) |
| `tests/unit/components/copy-board-library-by-decision-test.js` | LessonPix supervisee, caller without | actual `lessonpix,lessonpix,lessonpix,lessonpix`, expected `lessonpix,lessonpix,original,original` |
| same | caller with extras, supervisee without | actual `pcs,pcs`, expected `original,pcs` |
| `tests/unit/utils/eval-lessonpix-access-test.js` | symbols rotation skips LessonPix only without it | `an account with LessonPix gets LessonPix in the rotation` (the inversion, current code) |
| same | eval access comes from the helper | `evaluation.library_checks_for exists` |

ESLint clean on the new files.

## 9. Review round (adversarial review, verified by the coordinator) and implementation

### 9.1 Added to the plan, and implemented

- **M1** `serialize: false` alone dropped the field from the offline local copy. `enabled_protected_sources` is in
  `serializers/user.js` `attrs` (`serialize: false`) AND `RESPONSE_ONLY_KEYS`, which `serialize` puts back only for
  `options.localCopy`. Test: `tests/unit/serializers/user-enabled-protected-sources-test.js` (payload read; absent from
  the request; kept in the local copy).
- **M2** The profile page reloaded only the integration list after adding or removing an integration.
  `utils/symbol-access.js#refresh_after_symbol_access_change(user, appState)`: the session user through
  `appState.refresh_session_user()` (same person by backend id, `utils/backend_user_id.js#same_person`), anyone else by
  `user.reload()`. Called after a LessonPix add (`controllers/user/edit.js` `browse_tools`; `components/add-tool.js`
  now closes with `integration_key`) and a LessonPix removal (`controllers/user/edit.js` `delete_integration`;
  `controllers/integration-details.js` `delete_integration`). Tests:
  `tests/unit/controllers/user-edit-lessonpix-refresh-test.js`, `tests/unit/controllers/integration-details-lessonpix-refresh-test.js`
  (added in 9.6).
- **M3** The field is set only in the `permissions['model']` block and the limited `supervisor:` branch
  (`lib/json_api/user.rb`, `set_enabled_protected_sources`), never under `args.key?(:permissions)`. Guards in
  `spec/lib/json_api/user_spec.rb` (a stranger viewing a public user; a `supervisee:` row) and
  `spec/controllers/api/organizations_controller_spec.rb` (an org editor gets it on roster rows; a viewer without org
  edit is refused and gets nothing).
- **L1** `after_commit :clear_protected_sources_cache, on: :destroy`, errors rescued and logged. Tests in
  `spec/models/user_integration_spec.rb` (access ends at once; removal still succeeds when the clear raises a Redis
  error; another kind of integration clears nothing).
- **L5** `JsonApi::User.set_enabled_protected_sources` rescues `StandardError` (an unreadable stored LessonPix password
  makes `Uploader.lessonpix_credentials` raise) and leaves the field out; the client falls back to the extras rule.
  Test: `spec/lib/json_api/user_spec.rb` "leaves the field out, without failing, when the credentials cannot be read".
- **L6** `models/user.js` `copy_home_board` uses `usable_symbol_library(user, pref)` (the copy is swapped as that
  user); `swap_home_board_images` uses `usable_symbol_library(sessionUser || user, pref)` (the swap is checked against
  the caller). Test: `tests/unit/models/user-home-board-symbol-library-test.js`.
- **L7** The eval callback fills `checks_for` from `evaluation.library_checks_for(currentUser)` on every call, before
  the paid-account gate (a pure read of the cached record, so the order is behaviour-neutral); the
  `subscription.lessonpix` read and the online `find_integration` are gone. Test: the callback test in
  `tests/unit/utils/eval-lessonpix-access-test.js`.

### 9.2 Recorded, not changed (occurrence = how likely real users hit it; recurrence = how likely it comes back)

| Finding | Occurrence | Recurrence |
|---|---|---|
| **L3** The field is the 30-minute cached `enabled_protected_sources`, while `swap_images` checks extras live. After a trial lapses, a record rendered in the last 30 minutes can still offer PCS; the swap then refuses and the copy keeps its images. | rare: needs a trial to lapse inside the window and a PCS copy in it | rare: the same cache already feeds image JSON; only a change to the cache or the enforcement reopens it |
| **L4** Roster visibility is org EDIT: org assistants and managers of an admin or upstream organization also see whether a user has their own LessonPix account (no credential is sent). Decision 4 wording corrected. | likely: every roster view by those roles | occasional: any change to who holds org edit changes who sees it |
| **L8** A single-board copy (keep/remove links) of a supervisee's board silently uses `original` when only the owner, not the caller, can use the chosen library. UX follow-up (a per-decision list or a notice). | rare: supervisor without LessonPix, LessonPix supervisee, "Copy Just This Board" with LessonPix selected | occasional: stays until the dialog shows per-decision choices |
| **L9** Development only: `DEVELOPMENT_EXTRAS_ENABLED` reports all three libraries while `swap_images` refuses PCS without extras. | rare: developers with the variable set | likely: left as is on purpose |
| `models/user.js:645` `if([...].indexOf(board.get('current_library')))` is truthy for -1 and falsy for 0: it returns the board's library for every library except `pcs`, and falls through to the preference for `pcs`. | occasional: `preferred_symbol_library` sets the image-search library when editing (`utils/edit_manager.js:2460`) | likely: not fixed here |
| A supervisor's own `protected_sources/true` cache (the union over supervisees, image JSON only) stays stale up to 30 minutes after a supervisee removes LessonPix. | rare | rare |
| `swap_home_board_images` for an owned, not-new home board opens the swap-images dialog with the usable library; when the caller cannot use the preference that is `original`. | rare: setup flow, caller without the preferred library | rare |

### 9.3 Red tests, round 3 (`lpx-red3-*.log`)

- RSpec (`lpx-red3-rspec.log`): `15 examples, 8 failures`. Red: the six field examples, the disconnect example, and
  "reports each roster user's own libraries to an org editor" (`expected ["lessonpix"], got nil`). Green guards: a
  limited row without supervisor, a stranger, a `supervisee:` row, unreadable credentials (L5), Redis failure on
  removal (L1), another integration, a viewer without org edit.
- Ember (`lpx-red3-ember.log`): `# tests 10, # pass 1, # fail 9`. Red for the intended reason: M2 (no refresh,
  0 calls), L6 copy (`pcs,lessonpix`), L6 swap (`pcs`), M1 (payload not read; local copy missing it), eval inversion,
  `library_checks_for` missing, L7 callback (`checks_for` not filled from the list). Green: "another integration leaves
  the user alone" (guard).

### 9.4 Implementation status and verification

Implemented as above (S1, H1, M1-M3, L1, L5-L7). `.eslint-todo` anchors kept in place: new imports are at the end of
the anchored files (the existing pattern there), and replaced blocks above an anchored row keep their line count.

- RSpec targeted (`lpx-green-rspec-targeted.log`): `15 examples, 0 failures`.
- RSpec related files (`lpx-verify-rspec.log`: json_api/user, user_integration, users_controller,
  organizations_controller, board, user): `1575 examples, 11 failures, 11 pending`. All 11 failures are
  `AuditEvent.count` exact-count examples in `spec/models/user_spec.rb` (`add_premium_voice`, `track_protected_source`)
  that see 15 extra rows before they start (`expected 0, got 15`; `expected 1, got 16`): rows left in the shared test
  database outside any example (the hazard `CLAUDE.md` Testing describes), not written by this change (it touches
  no `AuditEvent` code). Not verified against a baseline run; the rows were not deleted (shared database).
- Ember, all new tests (`lpx-green-ember-new.log`): `# tests 29, # pass 25, # fail 4`.
- Ember, related existing and new modules, timing-strict (`lpx-verify-ember-related.log`): `# tests 244, # pass 240,
  # fail 4`, the same four new tests; every existing related test passes.
- `npm run lint:js:ci` (`lpx-lint-js-ci.log`): `findings=1545 baseline=1548 new=0`. No template touched.

### 9.5 STOPPED (Rule #0.13): self-inflicted test-fixture errors (resolved in 9.6)

The four failures are mistakes in my own new tests, not in the fix:

1. The test harness instantiates `service:app-state` for every test (`tests/helpers/ember_helper.js:673`), so a
   `this.owner.register('service:app-state', ...)` made afterwards is ignored. `copy-board-library-by-decision-test.js`
   (test 2) and the assessment-settings tests in `symbol-library-lessonpix-test.js` registered it and therefore read the
   harness's app state, not the fixture. Consequence: the round-1 red result for assessment-settings, and its part of
   the "neither" guard, were not proven against the intended fixture (they failed or passed for the harness's user).
2. The same mistake with `service:persistence` in the L6 test (caught in round 3, fixed by stubbing the live service),
   and the L6 swap test still reads the harness app state for the caller.
3. The L6 copy test expects `original` where the code passes `null` (no swap) for an unusable preference; both mean
   "no swap".

Remaining, in order: pass `appState` in `create()` for the copy-board and assessment-settings tests (as the
set-as-home tests already do) and stub the live app-state's `sessionUser` in the L6 swap test; expect `null` in the L6
copy test; rebuild and re-run; re-run the round-1 assessment-settings test against the stub-only build to confirm it
is red for the intended reason; then the mutation spot-checks (server field, helper, M1, M3), which have not been done.

### 9.6 Test-fixture corrections, red/green proofs, mutations, verification (second pass)

All logs are in the session scratchpad
(`/private/tmp/claude-501/-Users-traciday-Documents-GitHub-lingolinq-LingoLinq-AAC/c338a6be-4936-4879-8fc0-20b750356ee0/scratchpad/`).
No app code changed in this pass. Every revert or mutation was made on a backup copy kept in the scratchpad, built,
then restored and checked byte-identical with `cmp` (`lpx-mut.sh`), one at a time.

**Test corrections (new test files only; pre-existing spec files have additions only, 0 removed lines):**

- `copy-board-library-by-decision-test.js`: the caller is passed as the component's own `appState` in `create()`
  (the registered `service:app-state` was ignored). The `service:modal` registration stays: it works (test 1 reads
  the closed payloads through it).
- `symbol-library-lessonpix-test.js`: the copy-board, assessment-settings and "neither" tests pass `appState` in
  `create()`; the ignored `service:app-state` registrations are gone. (copy-board's test passed before only on the
  harness's app state.)
- `user-home-board-symbol-library-test.js`: the copy test expects `null` for the unusable preference: `copy_home_board`
  passes a swap library only for a preference other than `'original'` (`models/user.js:1052`, the same before the
  fix), so `null` is the existing "no swap" contract (CONFIRMED). The swap test gives the record its own `appState`
  (`stub(u, 'appState', ...)`) holding the caller. Stubbing `sessionUser` on the live service was tried first and
  rejected: it fires app-state's `sessionUser` observers, whose work outlived the test (the same stub made each
  integration-details test take ~2 s under `settled()`).
- New `tests/unit/controllers/integration-details-lessonpix-refresh-test.js` (item c): own LessonPix removal refreshes
  the session user, a supervisee's removal reloads that record, another integration does neither. The controller
  reads `utils/app_state`, which forwards to `LingoLinq.appState`, so the test uses `standInGlobals` for it (~60 ms
  per test).

**Red/green proofs (part of the fix reverted, then restored):**

| Test | Revert | Red result | Log |
|---|---|---|---|
| copy-board by decision (both) | `tweakBoard` lib back to `symbol_library \|\| 'original'` | `lessonpix x4` vs `lessonpix,lessonpix,original,original`; `pcs,pcs` vs `original,pcs` | `lpx-red4-copyboard.log` |
| assessment-settings | whole `components/assessment-settings.js` back to develop | "LessonPix is offered" fails; 6 others in the module pass | `lpx-red4-assessment.log` |
| "neither" guard (assessment-settings part) | filter made to offer everything (`\|\| true`) | guard red (`assessment-settings: lessonpix is not offered`) | `lpx-red4-assessment-guard.log` |
| L6 copy and swap | the three `models/user.js` lines back to develop | copy `pcs,lessonpix` vs `,lessonpix` (null); swap `pcs` vs `original` | `lpx-red5-redl6.log` |
| L6 swap reads the caller | swap checked against the owner instead of the caller | swap `pcs` vs `original`; copy green | `lpx-red5-l6owner.log` |
| integration-details refresh | the `refresh_after_symbol_access_change` call removed | own: 0 vs 1 refresh; supervisee: 0 vs 1 reload; guard green | `lpx-red4-intdetails.log` |

Green with the fix: every one of these, in `lpx-new-v2.log` (29/29 before the integration-details test) and the
related run below.

**Mutation spot-checks:**

| Mutation | Result | Log |
|---|---|---|
| (i) `set_enabled_protected_sources` no longer sets the field | `spec/lib/json_api/user_spec.rb`: 98 examples, 6 failures, exactly the six "reports ..." field examples | `lpx-mut-server-i.log` |
| (ii) field moved from the `permissions['model']` block to right under `args.key?(:permissions)` | 12 `enabled_protected_sources` examples (json_api + organizations), 1 failure: "is not sent to a stranger viewing a public user". The `supervisee:` guard and the org viewer guard stay green under this mutation (they do not go through that block) | `lpx-mut-server-ii.log` |
| (iii) `protected_libraries_for` also allows `pcs` when `lessonpix` is listed | 15 of 29 new tests red (helper, options, all four dialogs, sidebar, L6, eval, home-board copy) | `lpx-mut-helper.log` |
| (iv) `enabled_protected_sources` removed from `RESPONSE_ONLY_KEYS` | serializer test "... the offline local copy keeps it" red (`kept in the offline copy`) | `lpx-mut-m1.log` |

**Final verification (build `lpx-dist3`, Node 22, `timingStrict=1`):**

- Ember, new tests and related modules (set-as-home, copy-board, set-home, eval*, assessment, sidebar, user/edit,
  user serializers, home-board copy/assignment, signup copy, starter board, vocal, add-tool, integration-details,
  backend-id, symbol, trial-bar): `# tests 706, # pass 701, # skip 2, # todo 3, # fail 0`, no `[late-read]`,
  `[queued-fetch]`, `[owner-gone]`, `[leak-check]` or `[RETRY]` lines; all 32 new tests ran and passed
  (`lpx-verify-ember-related-v2.log`).
- Ember, legacy modules run by `--module`: `User` 62/62, `UserEditController` 1/1, `CopyBoardController` 2/2
  (`lpx-verify-ember-legacy-*.log`).
- `npm run lint:js:ci`: `findings=1545 baseline=1548 new=0` (`lpx-lint-js-ci-v2.log`). `.eslint-todo` untouched.
- RSpec (json_api/user, user_integration, board, user, users_controller, organizations_controller):
  `1575 examples, 11 failures, 11 pending` (`lpx-verify-rspec-v3.log`). The 11 are the `AuditEvent.count`
  examples (`add_premium_voice` x8, `track_protected_source` x3; `expected 0, got 15` / `expected 1, got 16`).
  **Baseline:** the same examples on a clean develop checkout at `0c67c55ee` (`LingoLinq-AAC-investigate`) fail
  identically, 21 examples, the same 11 failures with the same counts
  (`lpx-baseline-develop-user-spec-auditevent.log`): leftover rows in the shared test DB, not this change. No rows
  deleted.
- RSpec environment: only the local infrastructure keys from the main checkout's `.env` are exported
  (`OBJC_DISABLE_INITIALIZE_FORK_SAFETY`, the two secure keys, `REDIS_URL`, `DEFAULT_HOST`, `DB_USER`,
  `DB_PASSWORD`, `USER_KEY`, `COOKIE_KEY`). A run that also exported `OPENSYMBOLS_SECRET` failed five unrelated
  `board_spec` examples on an unstubbed OpenSymbols token request (`.claude/rules/testing.md`: never depend on a
  developer-environment credential); those examples pass without it. Pre-existing spec sensitivity, not this change.

**Found in this pass, since fixed by the coordinator:** in `lib/json_api/user.rb` the new
`set_enabled_protected_sources` sat between `org_status_for`'s doc comment and its `def`; it now sits above that
comment.

**Not verified:** a full Ember suite run (only the modules above); the frontend template lint (no template touched).

## 10. Dual review (round 1)

`REVIEWED=working tree vs origin/develop (08317f4bf3efe815769700383f575902e04efea4), HEAD 0c67c55eed5c0546c2969a8652eb8f962a698dfd, in /Users/traciday/Documents/GitHub/lingolinq/LingoLinq-AAC-lessonpix`
(the same line for both passes).

- `/review-pr` senior-dev pass: **ship with follow-ups**, nothing blocking.
- `/adversary-review` red team: **ship with follow-ups**, nothing blocking.

| Finding | Occurrence | Recurrence | Action |
|---|---|---|---|
| **Adversary #1** (PLAUSIBLE): a disconnect then reconnect leaves `protected_sources/false` answering `[]` for up to 30 minutes, if connecting's user save does not move `updated_at` | none today: NOT REPRODUCED | rare: only if every `User#save` stops writing a fresh value | Not changed (see 10.1). Guard spec added. Comment at `user_integration.rb:257-260` now names the mechanism. |
| **Senior #1** (CONFIRMED): after a supervisee's LessonPix change, the supervisor's set-as-home reads the supervisee from `sessionUser.known_supervisees` (`set-as-home.js:83`), which the refresh did not touch | occasional: a supervisor connects or removes LessonPix on a supervisee's profile, then sets a home board for them in the same session | occasional: any new caller of the helper | **Fixed** (10.2) |
| Senior #2 / adversary #3: one `enabled_protected_sources` lookup per row on roster and supervisee pages (cached 30 min; cold cache costs a LessonPix integration lookup per row) | occasional: latency on a cold cache | likely: per-row work grows with the page | Recorded. Measure a 50-row roster before deciding. |
| Senior #3: `components/add-tool.js` closes with `integration_key`, which the server never returns for the user's integration; the refresh works today | rare | occasional | Recorded |
| Adversary #2: the cached list overrides fresh extras for up to 30 minutes after a trial ends | rare | rare | Recorded; it is L3 (9.2) |

### 10.1 Adversary #1: not reproduced, guard added, no fix

- The red spec written first ("gives the user LessonPix at once when they connect it with has_user_integrations
  already set", `spec/models/user_integration_spec.rb`; warm both caches to `[]` with the flag already true, then
  connect) PASSED without any fix (`lpx-red6-reconnect.log`).
- Cause (CONFIRMED by diagnostic specs kept in the scratchpad, `diag/`): `User#generate_defaults` is a
  `before_save` (`app/models/user.rb:39`) that writes `settings['edit_key'] = Time.now.to_f...` on every save
  (`user.rb:2246`). A plain `User#save` with nothing changed therefore saves `settings` and `updated_at`
  (`lpx-diag-reconnect2.log`, `lpx-diag-reconnect3.log`: the only changed key is `edit_key`), and a no-op
  `update_setting('has_user_integrations', true)` moves the cache key (`lpx-diag-reconnect.log`).
- The guard can fail: with `edit_key` made `||=` (so a no-change save stops moving `updated_at`), the spec goes red,
  `expected ["lessonpix"], got []` (`lpx-mut-editkey-reconnect.log`; `app/models/user.rb` restored byte-identical).
- Not changed: the proposed `after_commit ... on: :create` clear is not needed today, and Rule #0 item 4 keeps
  out a fix whose defect no test can show. If `edit_key` handling ever changes, the guard goes red and that hook
  becomes the fix. The `on: :create` "another integration" spec drafted with it was removed.
- Not verified: the `update_setting` path that hits `ActiveRecord::StaleObjectError` and re-runs from a
  `JobStash` (`processable.rb`): until that job runs the key has not moved.

### 10.2 Senior #1: fixed

- `utils/symbol-access.js#refresh_after_symbol_access_change`: when the changed user is not the session user, it
  reloads that record AND calls `appState.refresh_session_user()` (which reloads `self`, and with it the
  supervisee rows in the user JSON). Rejections of both are caught.
- Red first (`lpx-red7-supervisee-refresh.log`, 13 tests, 3 fail, `0` vs `1` refresh): a new helper test in
  `tests/unit/utils/symbol-access-test.js`, and the supervisee cases in
  `user-edit-lessonpix-refresh-test.js` and `integration-details-lessonpix-refresh-test.js`, whose session-refresh
  expectation changed from 0 to 1 (these tests were written in this task; the specification changed with this
  finding).
- Green (`lpx-green7-supervisee-refresh.log`, 13/13). Fix reverted: the same 3 red
  (`lpx-red8-supervisee-refresh-reverted.log`); restored byte-identical.
- Not covered: with 10 or more supervisees `known_supervisees` reads `all_supervisees`, loaded by the paged
  `/supervisees` fetch, which reruns only when the `all_connections` stamp check passes (`models/user.js:821`);
  whether a session-user refresh re-pages it was not verified.

### 10.3 Verification after the follow-ups

- Ember (`lpx-dist5`, timing-strict), new and related modules: `# tests 707, # pass 702, # skip 2, # todo 3,
  # fail 0`, no harness late-work lines (`lpx-verify-ember-related-v3.log`); legacy `User` 62/62,
  `UserEditController` 1/1, `CopyBoardController` 2/2 (`lpx-verify-ember-legacy-v3-*.log`).
- `npm run lint:js:ci`: `findings=1545 baseline=1548 new=0` (`lpx-lint-js-ci-v3.log`).
- RSpec, the six files: `1576 examples, 11 failures, 11 pending` (`lpx-verify-rspec-v4.log`); the 11 are the
  `AuditEvent.count` examples that fail identically on clean develop (9.6).

## Environment notes

- `npm ci` in this worktree failed building `sqlite3` (`/bin/sh: python: command not found`); a scratchpad shim
  (`python` → `python3` on `PATH`) fixed it. Nothing in the repo changed for it.
- The worktree has no `.env`; RSpec ran with the main checkout's `.env` sourced into the shell, not copied.
