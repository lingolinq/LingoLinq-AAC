# Org home board pick: tell the person when their symbol library was not kept

Branch `traci/fix/org-pick-trial-notice` (from `origin/develop` 93cd07e03). Uncommitted. Extends
`docs/task-management/2026-12-07_org-home-board-library.md`.

## The gap

When an org member picks the org's home board with a premium symbol library they may not keep, the server
(`User#home_copy_library`, `app/models/user.rb`) gives them the linked shallow clone with its original pictures
and says nothing. PCS and SymbolStix need PURCHASED premium symbols; LessonPix needs those or the person's own
LessonPix account; trial access does not count (Traci, 2026-12-07). The client offers PCS to a trial user (their
`enabled_protected_sources` includes trial extras, `User#enabled_protected_sources`), so a new account that chose
PCS silently gets default pictures and it looks like a bug.

## Decision

Traci, 2026-12-07: add a short, low-risk message. Small change to a shipped flow: no feature flag.

## Design and why

**When.** Client only; no server change. For the org branch of `editManager.copy_board`, the PUT answers either
with `home_board_progress` (a full copy job) or with the home board already stored inline. Read end to end
(`User#process_home_board`): for an existing account and the client's `shallow: true` request, the inline answer
happens only when `home_copy_library` returns nil, which is exactly (a) a default library (nil, `''`,
`original`, `default`, `opensymbols`) or (b) PCS, SymbolStix or LessonPix without the entitlement. Every other
library schedules the job. A board the server will not set deletes the preference and the client already rejects.
So "a protected library was requested and no job came back" is exact, not a guess, and a server flag would only
restate it.

Two extra conditions:
- The notice is shown only when the stored id differs from the id sent. Offline, the save resolves from the
  device's own copy (`services/persistence.js#updateRecord`), which still carries the org board's id; the server's
  answer is always a copy or clone with another id (`User#copy_to_home_board`, `shallow_home_clone` ids are
  `<original>-<user>`). Without this, an offline pick could be told "original pictures" and later get a full copy.
- The call is guarded: it runs inside copy_board's save callback, where a throw would leave the pick unsettled
  (seen as a 15 s hang when `modal.notice` was unstubbed in a test).

**Where.** `finish_org_home_copy` (`app/frontend/app/utils/org_home_copy.js`), in its no-job branch, so every
caller of the org branch gets it once: the picker and Basic "Set as Home Board" (`utils/board-copy.js
copy_or_reuse_as_home`), the Set as Home dialog (`components/set-as-home.js`, `controllers/set-as-home.js`),
`models/user.js copy_home_board`, `utils/assign-vocal-flair-home.js` and the copy-board dialog. It does not touch
the home board, the job path, or the progress or drawer UI.

**How.** `modal.notice(text, true, true)`: sticky, below the header, with the existing "Got It" button
(precedent `controllers/home-boards.js`). Not a toast, because a non-sticky flash becomes the single app toast and
the caller's own success toast right after would replace it.

**Library name.** The existing display labels (`use_pcs`, `use_symbolstix`, `use_lessonpix`), now read through
`symbol_library_label` in `app/frontend/app/utils/symbol-access.js` (the option list was extracted into
`all_symbol_library_options`, so the dialogs' list and the label cannot drift). `is_protected_library` there is
the exact-name check (`pcs_hc` is not included, matching the server, which copies it as a job).

**"Choose your organization's board as the home board again" is true.** Verified by reading: with purchased extras, `home_copy_library('pcs')`
returns `'pcs'`, `process_home_board` schedules the job, and `copy_to_home_board` does not stop at a shallow-clone
home when a library is to be kept (the "already home" check excludes it), finds no reusable copy with
`swapped_library` `pcs`, and makes the full copy (`copy_home_board_as_self`). The picker's
`findExistingUserCopy` looks for `<user>/<slug>`, which a shallow clone (`<user>/my:<org>:<slug>`) does not match,
so re-picking the organization's board reaches the server. Caveat: a board with protected vocabulary the member may not copy still falls
back to the shallow clone (decision 4 of the 2026-12-07 log); the message does not mention it.

**Why not "set this board".** The first wording said "set this board as the home board again". The senior-dev review
of c2093540c showed it does nothing, and Traci approved the change on 2026-12-11. After the pick, "this board" is the
shallow clone, which is already the home board: `can_set_as_home` hides the option on the current home board
(`board-detail.js`), and from the picker `findExistingUserCopy` returns the clone itself, because its key
`<user>/my:<org>:<slug>` equals `<user>/` plus its own last path segment (`utils/board-copy.js`, the
`origKey === expectedKey` check). Only re-picking the organization's original board reaches the server.

## Wording (en.json)

The agent's first draft said "trial access does not count" and "your own connected LessonPix account". Traci
chose a rewrite (2026-12-08):
- "Trial access does not count" confused people, because a trial does let them use PCS elsewhere (button editing).
- "Your own" was wrong when a supervisor picks for a communicator.
- The long library name appeared twice.

The two tests that asserted phrases from the first draft were updated to the new wording. They were added in
this change, and the spec changed.

- `org_home_library_not_kept`: "This home board is using its original pictures for now. It can switch to
  %{library} pictures once premium symbols are purchased for this account. After that, choose your organization's
  board as the home board again."
- `org_home_lessonpix_not_kept`: "This home board is using its original pictures for now. It can switch to
  LessonPix pictures once premium symbols are purchased or a LessonPix account is connected for this account.
  After that, choose your organization's board as the home board again."

## Files

- `app/frontend/app/utils/org_home_copy.js`: `notice_library_not_kept`, called from the no-job branch.
- `app/frontend/app/utils/symbol-access.js`: `is_protected_library`, `symbol_library_label`,
  `all_symbol_library_options` (internal).
- `app/frontend/app/utils/edit_manager.js`: one line edited in place (passes `library` and `board_id`); the
  `.eslint-todo` anchors do not move.
- `public/locales/en.json`: the two keys.
- `app/frontend/tests/unit/utils/org-home-board-library-test.js`: new module, 7 tests.

## Tests

New module "org home board copy: notice when the chosen library was not kept":
1. Trial member, PCS, org board, no job: one sticky notice naming "PCS Symbols by Tobii Dynavox"; still resolves
   with the stored clone. RED before the fix (0 notices).
2. LessonPix: mentions the own-account route. RED before the fix.
3. (a) default libraries (original, opensymbols, default, `''`, null, undefined) and arasaac: no notice. GUARD:
   red when the protected check is removed.
4. (b) full copy scheduled (job returned): no notice. GUARD.
5. Offline answer (the sent id came back): no notice. GUARD: red when the id check is removed.
6. A notice that throws does not stop the pick. GUARD (an unguarded throw hung the pick 15 s in the mutation run).
7. (c) a non-org board (the client-copy path, run to success): no notice. GUARD.

Logs in `/private/tmp/claude-501/-Users-traciday-Documents-GitHub-lingolinq-LingoLinq-AAC/c338a6be-4936-4879-8fc0-20b750356ee0/scratchpad/`:
- red: `trialnotice-red-ember.log` (16 tests, 2 fail: 1 and 2)
- green: `trialnotice-green2-ember.log` (17, 0 fail)
- app change reverted, tests kept: `trialnotice-revert-ember.log` (16, 2 fail)
- mutations (protected check and id check removed): `trialnotice-mutation-ember.log` (3 and 5 red)
- related, `timingStrict=1`: `trialnotice-related-summary.txt` (org home board 17/17, board-copy 10/10,
  editManager 144 pass 1 skip, set-as-home 15/15, copying-board 12/12, copy-progress 9/9, symbol 151 pass 2 skip
  3 todo, home board 147/147, board picker 3/3; 0 failures)
- `npm run lint:js:ci`: new=0 (`trialnotice-lint-js-ci.log`)
- `spec/templates/i18n_key_completeness_spec.rb`: 2 examples, 0 failures (`trialnotice-rspec-i18n.log`)

## Not covered

- Not seen in a running app (no browser check of the sticky notice's look over the picker overlay or speak mode).
- A re-pick that reuses an existing full copy with original pictures through `findExistingUserCopy` never reaches
  copy_board, so no notice (rare: needs an unswapped full copy at `<user>/<slug>`).
- Start codes with a premium library the new account may not keep: unchanged, no notice (signup reloads the page).
- The protected-vocabulary fallback (full copy refused) also returns a job, whose result is the shallow clone: no
  notice for that case.
- Other locales: keys absent, English default renders (per the i18n completeness spec's design).

## Also recorded here: the production sign-in race (checked 2026-12-08, not fixed)

This follows up the "Known unfixed defect" in `2026-12-07_session-test-stash-leak.md`. A temporary probe,
since removed, checked it at develop 93cd07e03. I verified the key facts against the code.

**The race is real, but nobody ends up signed out.** The sign-in form's `restore(true)` (`login-form.js:147`)
starts a sign-out on a fresh page with nothing saved, and it is the light kind:
- `full_invalidate` is false (`session.js:839`), so it does not reload the page or navigate away.
- It deletes the browser's saved sign-in at once, when it starts (`stashes.js:222-238`), which is before any new
  sign-in could save anything.
- Its late clear (`session.js:887-895`) only nulls the in-memory session fields.

Requests keep using the saved sign-in (`request_identity.js:14-28`). Normal sign-in either restores the session
(`login-form.js:852+`) or reloads from the saved sign-in. Probe results, 4 runs each:
- web ordering: signed in;
- installed-app ordering: fields nulled, saved sign-in intact, and the app then reloads;
- the "shared device?" question: fields nulled while it shows, and answering fixes it.

**How likely: rare.** The window is a few milliseconds normally, and up to about 1.5 to 2.5 s on a stalled
device. A typed or autofilled sign-in essentially never lands in it, because Sign In stays disabled until the
`client_secret` round trip. Google and SAML sign-ins can land in it and still end up fine.

**Decision (Traci, 2026-12-08): not fixed.** Recorded:
- The clear has no "signed in since?" check. That is a trap for future code.
- PLAUSIBLE: choosing "Never Mind" on the single-session prompt while the fields are nulled may skip the
  server-side token revoke (`session.js:990-993`).
- Not checked: whether the beta `auth_spa_transition` flag is on anywhere. With it on, the agent argues the bad
  ordering cannot happen on the web, which is unproven.
