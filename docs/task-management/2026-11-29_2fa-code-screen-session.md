# 2FA code screen: an unconfirmed sign-in is saved as the session (#1403 part 1)

Branch `traci/fix/2fa-code-screen-session`, from `develop` at `0972b3b4c`. Auth and sessions, so
`/fix-proposal` and dual review apply.

Learnings consulted: grepped `LEARNINGS.md` and `learnings-archive/` for `2fa`, `two-factor`,
`confirm_authentication`, `auth_settings`, `missing_2fa`, `session.authenticate`, `token_validated`.
No entry covers the sign-in or 2FA flow; the `auth_settings` hits are about sync and test setup.

## Symptom (reproduced 2026-11-29, Playwright, production build)

An account that must use 2FA signs in, reaches "Confirm Login", then reloads (or opens a new tab)
before entering a code. The code prompt is gone, `/login` shows the plain form under the signed-in
header, and the app opens as signed in: sidebar, account page, sync toast, every data request 400.
Nothing ends that state; signing in again brings the prompt back. Details in #1403.

## Fact sheet

Line numbers are for `develop` at `0972b3b4c`, before the fix (the guard adds 8 lines near the
top of `services/session.js`).

**(a) Where is the session value read?**
- `auth_settings` (local storage stash) is the persisted session. Read by `session.restore`
  (`app/frontend/app/services/session.js:509`), which sets `isAuthenticated`, `access_token`,
  `user_name`, `user_id` (`:539-544`); by `session.check_token` (`:233`); by
  `capabilities.access_token`'s initial sync (`app/frontend/app/utils/capabilities.js:195,221`);
  and by many sync and offline readers (`services/persistence.js`, `offline-shell.js:28`). CONFIRMED.
- It is written for a sign-in through `session.confirm_authentication` (`services/session.js:98`,
  via `persist` at `:51-52`), and also through `session.override` (`session.js:613-625`), which
  saves the token of a newly registered account (`routes/index.js:370-372`,
  `routes/register.js:115-116`). A new account cannot be pending 2FA (`device.rb:196-204`,
  `passwords.rb:113-126`), so `override` never sees the unconfirmed shape. The remaining `persist`
  callers re-save what `restore()` returned, for masquerade (`components/masquerade.js:60-64`,
  `controllers/organization.js:248-252`, `controllers/modals/masquerade.js:29-33`,
  `controllers/application.js:1128-1132`); `eval-quick-screen.js:99` uses a different session
  object. CONFIRMED (corrected after the adversary review: the first draft said only
  `confirm_authentication` saved a sign-in).

**(b) All shapes the sign-in response can hold, and their writers**
- Confirmed sign-in: `access_token`, no `missing_2fa`. Server `JsonApi::Token.as_json`
  (`lib/json_api/token.rb`) when the device is not pending. CONFIRMED.
- Unconfirmed 2FA sign-in: `missing_2fa: true` (device `2fa.pending`), optionally `set_2fa` (setup
  URI, when 2FA is required but never verified) and `cooldown_2fa` (`lib/json_api/token.rb:13-21`).
  The token is valid on the server with scopes `['none']`. CONFIRMED.
- Callers of `confirm_authentication` that can receive the unconfirmed shape:
  1. password sign-in, `session.authenticate` (`services/session.js:176`), `/token`;
  2. Google pop-out, `session.wait_for_token` (`services/session.js:491`), `/wait/token`;
  3. Google one-time token, `login-form.check_tmp_token` (`components/login-form.js:203`),
     `token_check?include_token=1` returns `JsonApi::Token.as_json` (`session_controller.rb:677-678`);
  4. Google account link, `components/login-form.js:1089` (`res.token`).
  Callers that cannot: the code confirmation itself (`login-form.js:1166`, only after
  `valid_2fa`), the device step (`:318,331,345`, after the `missing_2fa` branch), and registration
  (`controllers/register.js:639`, Google sign-up for a new account, which has no 2FA). All
  CONFIRMED; item 4 by `finish_google_link_json` calling `generate_token!`, which can mark the
  device pending (`session_controller.rb:1268-1276`, `:1336`). Every `handle_auth` call runs after
  `confirm_authentication` (`login-form.js:126,204,277,1091,1168,1200`).
- After a correct code, `Device#confirm_2fa!` deletes `pending` (`app/models/device.rb`
  `confirm_2fa!`), so `token_check`'s `include_token` returns a token without `missing_2fa`, and
  `login-form.js:1166` saves it normally. CONFIRMED.

**(c) Cross-file claims**
- `handle_auth` checks `missing_2fa` only after `authenticate` has resolved, which is after
  `confirm_authentication` saved the session (`session.js:176-178`, `login-form.js:306`). CONFIRMED.
- The code screen does not need the saved session: `confirm_2fa` sends the token it kept in
  `prompt_2fa.token` in the query (`login-form.js:1158-1159`), and a query `access_token` wins over
  the Authorization header (`application_controller.rb:155-165`, pinned by
  `spec/controllers/session_controller_spec.rb:1243`). CONFIRMED. `handle_auth` puts the token in
  `capabilities.access_token` in memory (`login-form.js:297-303`), but `sync_access_token` puts
  back any different token already in the stash (`capabilities.js:225-251`). With the fix the
  stash is no longer the pending token, so the header can differ from the query token; the query
  token still decides the code check. CONFIRMED (corrected after the adversary review: the first
  draft said the headers would not change).
- #1344 did not change the frontend (its file list). CONFIRMED.

## Proposal

**Diagnosis:** `confirm_authentication` saves every sign-in response as the session, including an
unconfirmed 2FA one. After a reload, `restore` reads it back and the app treats a `['none']`-scope
token as a signed-in session, while the in-memory `prompt_2fa` that held the code screen is gone.

**Candidate A (chosen): `confirm_authentication` does not save an unconfirmed sign-in.** If
`response.missing_2fa`, return a resolved promise without persisting `auth_settings`, without
`selfUserId`, `prior_login` or `just_logged_in`, and without changing `capabilities.access_token`
or `invalid_token`. One guard at the one function every sign-in path goes through, so all four
callers in (b) are covered. The code screen keeps working from `prompt_2fa.token` and
`handle_auth`'s in-memory token; once the code is confirmed, `login-form.js:1166` calls
`confirm_authentication` with the confirmed token, which saves as today.

**Candidate B (rejected): check `missing_2fa` in each caller before calling
`confirm_authentication`.** Four call sites in two files with the same condition; a future sign-in
path would have to remember it. Rule 0.6 (one idea in one place) favours A.

**Candidate C (rejected for now): keep the unconfirmed token in its own stash so a reload returns to
the code prompt.** Nicer, but it adds a new persisted credential and restore logic to the login
form. A clean signed-out page after a reload meets the issue's expected behaviour; C can follow if
wanted.

**Risks**
- A caller that relied on the unconfirmed token being saved. None found: the code screen uses
  `prompt_2fa.token`; nothing else runs while the code screen is up.
- Leaving `capabilities.access_token` untouched in A: `handle_auth` still sets it in memory, as
  today. The query token decides the code check (see (c)).
- Masquerade and override use `persist` directly, not `confirm_authentication`: unaffected.

- A browser already stuck before the fix stays stuck: the fix stops new saves but does not clear
  an older saved token, and the 2FA `pending` flag is per device, so the older key restores as
  signed in. Clearing the stash inside `confirm_authentication` would also sign out another tab's
  good login in the "Please Log Back In" case (`session.js:731-736`), so the fix does not do it.
  Signing out clears it. Verification uses a fresh browser profile. (Corrected after the PR
  adversary review: the first draft said only dev and staging testers could be stuck. On `main`
  any user can already turn 2FA on themselves, and release PR #1395 ships mandatory admin 2FA
  (#1344, #1373) without this fix, so production users can be stuck too.)

## Adversary review (2026-11-29, before code)

Verdict: ship candidate A with conditions; nothing High or Critical. Taken: correct the fact sheet
(done above); outcome assertions that catch a direct `auth_settings` write; a login-form test for
the code screen; a server assertion that the confirmed token has no `missing_2fa`; verify in a fresh
profile and record that A does not heal a stuck stash (done above). Not taken here: a 2FA sign-in in
the "Please Log Back In" dialog after a masquerade session dies fails because the teardown leaves
`session.as_user_id` set and the code check is sent with `X-As-User-Id` (`session.js:716-736`,
`extras.js:262`, `application_controller.rb:195-199,346-347`). It predates this fix and is raised
separately.

**Questions not resolved**
- Whether the signed-in header shown on the code screen BEFORE any reload came from the saved
  session or from the in-memory token. Answered by the browser check below: it remains with the
  fix, so it comes from the in-memory token (`handle_auth`, `login-form.js:297-303`). Nothing is
  saved, and a reload ends it. Left as is: removing it would change the token the code check's
  header carries, which this fix does not need to touch.

**Tests:**
1. `tests/utils/session-test.js` "authenticate with 2FA": a `/token` response carrying
   `missing_2fa` resolves with that response, with no `persist`, no direct `auth_settings` stash
   write and no `persistence.store`. (Placed at the end of the file so `.eslint-todo` rows keep
   their lines.)
2. Same file, `confirm_authentication`: with `missing_2fa`, no `persist`, no stash write of any
   key, no `persistence.store`, `capabilities.access_token` unchanged.
3. `tests/unit/components/login-form-2fa-code-test.js`: an unconfirmed sign-in opens the code
   prompt with its own token; confirming sends that token and the code, and installs only the
   confirmed token. Pins what the fix relies on; green before and after the fix.
4. `spec/controllers/session_controller_spec.rb` (2FA URI example): the pending token says
   `missing_2fa`, and the confirmed token does not.
The existing "should resolve on proper request" test keeps covering the confirmed shape.
**Mutations:** remove the guard (1 and 2 red); move the guard into `authenticate` only (2 red);
make `JsonApi::Token` always send `missing_2fa` (4 red at its new line).

## Results

- Red first (2026-11-29, before the fix): tests 1 and 2 failed, `persisted` was the saved object,
  expected null. `ember test --filter "waiting for its 2FA code"`: 2 tests, 0 pass, 2 fail.
- After the fix: `--filter "2FA code"` 4 of 4 pass; `--filter "session: session"` 47 of 47 pass;
  `--filter "login-form"` 28 of 28 pass.
- Mutations (separate test builds, `session.js` restored from a copy after each): guard removed,
  both session tests fail and the two login-form tests pass; guard only in `authenticate`, the
  `confirm_authentication` test fails and the rest pass.
- Browser check (Playwright, production build of this branch, fresh profile per scenario, fake
  admin, `Passwords.mandatory_admin_2fa_environment?` stubbed on for the 2FA scenario):
  - No 2FA (control): signs in, session saved, stays signed in after a reload; no failed requests.
  - 2FA, code screen: no session saved; the header still shows the signed-in menu (in-memory token,
    see above); 2 requests refused with the unconfirmed token.
  - Reload on the code screen: plain signed-out sign-in page, "Sign In" in the header, no sidebar,
    no sync toast, no failed requests, nothing saved. A new tab opens the public home page.
  - Sign in again and enter the right code: session saved, device step, and after a reload the
    home page opens signed in with no failed requests.
- Server: the 2FA URI example passes; with `missing_2fa` forced on in `lib/json_api/token.rb`
  (`set_2fa` logic unchanged) it fails at the new `missing_2fa` nil line, then the file was
  restored from a copy.
- ESLint gate: the guard in `confirm_authentication` shifts two baselined `ember/no-runloop` rows
  in `services/session.js` (210, 326 to 218, 334). No placement avoids it; decision needed (see
  PR). The test-file shift was avoided by moving the new test below the row.

# Part 2: a dead masquerade session keeps acting as the other user (found by the adversary review)

Traci asked (2026-11-29) to investigate it thoroughly and fix it in this PR.

## Reproduction (2026-11-29, Playwright, production build of this branch, fake admin
`twofa-test-admin` as full manager of a fake org with fake user `twofa-test-target`)

The admin signs in, masquerades exactly as `components/masquerade.js:60-64` does (saved
`as_user_id`, reload), the admin's tokens are revoked, and one request ends the session so the
"Please Log Back In" dialog opens.
- **With 2FA** (`Passwords.mandatory_admin_2fa_environment?` stubbed on): the dialog asks for the
  code; the correct code is refused. `GET /api/v1/token_check` returns 400
  `{"error":"Invalid masquerade attempt","user_id":"twofa-test-target"}` and the request carried
  `X-As-User-Id: twofa-test-target`. The admin cannot sign back in from the dialog.
- **Without 2FA**: the dialog sign-in succeeds, but `session.as_user_id` is still
  `twofa-test-target` in memory (the saved login has none), so the next request
  (`GET /api/v1/users/self`, 200) is made as the target user: the new sign-in silently carries on
  the old masquerade until a reload drops it.

## Fact sheet

Line numbers are for this branch after part 1 (`aba173266`).

**(a) Where is `as_user_id` read?**
- `utils/extras.js:261-262`: every relative request carries `X-As-User-Id` while
  `session.as_user_id` is set, with or without a token. CONFIRMED.
- Server: `application_controller.rb:194-199` reads `params['as_user_id'] ||
  X-As-User-Id` for any request with a token and refuses it with 400 "Invalid masquerade attempt"
  unless `full_sign_in?`, which is false for a sign-in waiting for its 2FA code
  (`application_controller.rb:346-347`). CONFIRMED by the reproduction.
- Also read by `services/app-state.js:498-505` (find_user), `utils/request_identity.js:30`,
  `utils/board_revocation.js:661`, `controllers/application.js:85-118` (the masquerade banner,
  which falls back to the saved login when the session fields are null), `controllers/user/edit.js:121`,
  `controllers/user/preferences.js:1067-1069`. CONFIRMED (grep).

**(b) Writers of `session.as_user_id` / `original_user_name`**
- Set: `session.restore` from the saved login (`services/session.js:561-562`), after a masquerade
  saved it (`components/masquerade.js:60-64`, `controllers/modals/masquerade.js:29-33`,
  `controllers/organization.js:248-252`) and reloaded.
- Cleared: `invalidate` (`session.js:875`, `as_user_id` only) and `sign_out` (`session.js:975`,
  `as_user_id` only). CONFIRMED.
- NOT cleared: `_tear_down_dead_session` (`session.js:716-736`). `force_logout` with the dialog
  available (`session.js:775-778`) runs only the teardown; without it (`:762-774`) the teardown is
  followed by `invalidate`, which clears `as_user_id`. So the gap is exactly the dialog path.
  CONFIRMED.

**(c) Cross-file claims**
- The dialog's sign-in is the ordinary login form (`components/force-logout.hbs:7`,
  `@force_logout={{true}}`), so it goes through `session.authenticate` and, with 2FA, `confirm_2fa`.
  CONFIRMED.
- The teardown already keeps another tab's saved login (`session.js:731-736`); the in-memory
  `as_user_id` is this tab's alone. CONFIRMED.

## Proposal

**Diagnosis:** the dialog path ends a session without ending its masquerade. The leftover
in-memory `as_user_id` rides on every later request: it blocks a 2FA code check, and without 2FA it
makes the new sign-in act as the other user until a reload.

**Candidate A (chosen): `_tear_down_dead_session` clears `as_user_id` and `original_user_name`.**
The dead session's masquerade ends with it, as `invalidate` and `sign_out` already do for
`as_user_id`. One place, covering both reproductions. The masquerade banner then reads the saved
login, which the teardown has emptied when it was this tab's.

**Candidate B (rejected): clear them when a new sign-in is installed (`confirm_authentication`).**
The 2FA code check runs before the confirmed sign-in is installed, so B would also need a second
clear on the code path, and with part 1 `confirm_authentication` deliberately does nothing for an
unconfirmed sign-in. It also leaves the dead session's masquerade in memory while the dialog is up.

**Candidate C (rejected): leave `X-As-User-Id` off the sign-in and code-check requests.** Fixes the
2FA symptom only; the non-2FA sign-in would still carry on the masquerade.

**Risks**
- While the dialog is open, the page behind it (the target's pages) loses `as_user_id`. Its token is
  already gone (the teardown clears it), so those requests were already failing or anonymous.
- Another tab that is masquerading: its saved login is kept by the teardown, and `restore` reads
  `as_user_id` back from it, so that tab is unaffected.

**Questions not resolved:** none that the fix depends on.

**Test (red first):** `tests/unit/utils/extras-dead-session-test.js` (no `.eslint-todo` rows): while
masquerading, a request carries `X-As-User-Id`; after the real `_tear_down_dead_session` and a new
sign-in, the next request does not, and `original_user_name` is cleared.
**Mutation:** remove the two lines from the teardown (red).

## Adversary review of part 2 (2026-11-29, before code)

Verdict: A is the right place; ship with conditions. Findings and what was done:
- **[High, PLAUSIBLE] A might make the login.device "Trust this device" save write the target's
  cached record onto the operator's account** (`login-form.js:1029-1036` saves the whole `self`
  record). Checked in the browser instead of argued (Playwright, fake accounts, shared device so the
  device step appears, each account read back from the server):
  - Today (no fix): the dialog sign-in's device-step save was `PUT /api/v1/users/self` with
    `X-As-User-Id: twofa-test-target` and the target's name and email; the target's device
    preferences changed. The operator's own trust answer landed on the target's account.
  - With A (fields cleared at teardown): the same save went without `X-As-User-Id`, carried the
    operator's own name and email, and changed only the operator's account. The target was untouched.
  - A different person signing in from someone else's expired dialog (no masquerade): the save
    carried the new person's own data. No cross-account write.
  So the finding does not hold for this flow, and A also stops today's write onto the target.
- **[Medium] the test initializer must never be committed** (`config/initializers/zz_2fa_test.rb`
  stubs `Passwords.mandatory_admin_2fa_environment?`). Kept untracked; commits stage named paths
  only; deleted at cleanup.
- **[Medium] the red test could not catch a fix placed only in the branch that clears the saved
  login.** Added "the teardown ends this tab's masquerade even when it keeps another tab's saved
  login" (`tests/utils/session-test.js`, end of file); the M4 mutation below targets it.
- **[Medium, PLAUSIBLE, existed before] a second masquerading tab that never runs the teardown keeps
  its `as_user_id` when it picks up another tab's new token** (`capabilities.js:225-254`). Not fixed
  here: it needs a design (send `X-As-User-Id` only with the saved login that carries it) and only
  applies with two masquerading tabs. Noted in the PR.
- **[Low, CONFIRMED] `invalidate` cleared `as_user_id` but not `original_user_name`**, and the banner
  shows while either is set. Folded in: `invalidate` and the teardown both call `_end_masquerade`,
  which clears both, with a test.

## Fix (part 2)

`services/session.js`: new `_end_masquerade()` clears `as_user_id` and `original_user_name`; called
from `_tear_down_dead_session` and from `invalidate` (replacing its `as_user_id` line, so no
baselined lint rows move). `sign_out` keeps its own early `as_user_id` clear (it must not send its
server request as the other user) and then runs `invalidate`.

**Tests:** `tests/unit/utils/extras-dead-session-test.js` (header outcome through the real ajax
wrapper and the real teardown); `tests/utils/session-test.js` "masquerade ends with the session"
(invalidate clears both fields; the teardown clears them while keeping another tab's saved login).
**Mutations:** M3+M5 (teardown no longer calls it, invalidate back to `as_user_id` only): all three
red. M4 (cleared only inside the branch that clears the saved login): the other-tab test red.

## Results (part 2)

- Red first: the extras dead-session test failed before the fix (1 test, 0 pass, 1 fail).
- Mutations (separate test builds, `session.js` restored from a copy after each, checked with `cmp`):
  M3+M5, 3 of the new tests failed; M4, only the other-tab test failed.
- Final (one test build): `--filter "masquerad"` 7 of 7; `"2FA code"` 4 of 4; `"session: session"`
  49 of 49; `"extras dead-session"` 7 of 7; `"login-form"` 28 of 28; `"session"` 284 run, 0 failed.
- Browser re-run after the fix (production build of this branch, same fake accounts):
  - No 2FA: after the dialog sign-in `session.as_user_id` is null and the next request carries no
    `X-As-User-Id`.
  - 2FA: the correct code is accepted (`token_check` 200, `authenticated: true`) and sign-in
    completes.
  - Shared device, device step: the save carries the admin's own name and email and changes only the
    admin's account; the target is untouched.
- ESLint gate: the two `services/session.js` rows re-anchored (210 to 218, 326 to 334, column, rule
  and hash unchanged), approved by Traci 2026-11-29. The gate then reports nothing in the changed
  files. Its remaining 5 `lingolinq/no-orphaned-action` warnings are in files this branch does not
  touch and are local only: in a worktree the plugin reads the main checkout's templates, which is
  behind `develop` (`develop`'s own CI lint job passes).
- Cleanup: the fake accounts, their org, devices, links, purchase token, API-call rows, versions and
  Redis keys deleted; the test server stopped; `config/initializers/zz_2fa_test.rb` deleted (never
  staged).

## PR #1407 reviews

**Senior-dev pass (`/review-pr`, a fresh reviewer given only the diff),
`REVIEWED=PR lingolinq/LingoLinq-AAC#1407 at b97a552e5daa6dc641dae0492823d2570cf58c54`:
Approve with comments.** Each finding checked against the code:
- QUESTION, other callers might pass the guard's `undefined` to `handle_auth`: no. Every caller
  hands `handle_auth` its own response (`session.js` `wait_for_token` resolves `response`;
  `login-form.js` `check_tmp_token` and the Google link call `handle_auth(data.token)` /
  `handle_auth(res.token)` inside their own `.then`; `register.js:639` likewise). The resolved value
  is unused.
- QUESTION, `svc.persist` assignment leaking: no. `svc` is looked up per test from that test's
  owner, and the module's `afterEach` restores `capabilities.access_token`.
- The first login-form test's last assertion could not fail for the reason its message gave: fixed,
  the message now says it pins only that `handle_auth` installs nothing itself.
- Low, URL assertion depended on parameter order: fixed, parses the query string.
- Low, `restore` could ignore a saved `missing_2fa` login: not applicable, `persist` saves only the
  token, type, user name, id and modeling flag.
- Low, the banner can fall back to another tab's saved masquerade: existed before (shared saved
  login); added to the two-tab note in the PR.

**Adversary review of the PR (`/adversary-review`), head `85039fd85`: ship with conditions, no
Critical or High.**
- [Medium, CONFIRMED by me] The "only dev and staging testers can be stuck" claim was wrong;
  corrected above and in the PR body. Release PR #1395 (approved, open) contains #1344 and #1373
  but not this fix (`git merge-base --is-ancestor` and no `missing_2fa` in its `session.js`). Merge
  order is a release decision, raised with Traci.
- [Medium, PLAUSIBLE, pre-existing] A sign-in that does not follow a teardown can still carry a
  leftover masquerade: a masquerading operator who loads `/login` (or is sent there by a failed
  `findRecord('self')`, `routes/system-settings.js`, `routes/database.js`) and signs in again sends
  `X-As-User-Id` on `/token` and the code check. Not reproduced. Raised with Traci: fold in (clear
  the masquerade when a sign-in attempt starts) or follow up.

## Lessons (for learnings-archive/2026-11.md, to land in its own PR so this one does not conflict there)


- **`session.confirm_authentication` is the one door every sign-in goes through** (password,
  Google pop-out, Google one-time token, Google account link), and it saved whatever it was handed.
  The server's `/token` answer for an account that must enter a 2FA code carries `missing_2fa` and a
  token valid only for the code check (scopes `['none']`); saving it meant a reload on the code
  screen restored a half signed-in app with no way back to the prompt (#1403). Guard the shape at
  that one function, not at each caller. When a response can come back in a "not finished yet"
  shape, list which callers can receive it before deciding where the check goes.
- **An Ember dev build served by Rails also answers `/api/v1/*` from Mirage**, like `ember serve`
  without `--proxy` (see the 2026-10-28 entry). For a Playwright check against a local Rails
  server, build with `--environment production`, then rerun `rake extras:assert_js` so Rails serves
  the new bundle and not the copy it made from the previous build.
- **The ESLint baseline is line-anchored, so place new tests below the baselined rows** of a legacy
  test file (a new `describe` at the end) rather than next to the related tests. A guard that has to
  sit above baselined rows in app code cannot avoid shifting them; that needs an approved re-anchor.
Source: docs/task-management/2026-11-29_2fa-code-screen-session.md.

# Part 3: the device step saves a cached account copy (found by the #1415 adversary review)

Traci approved fixing it and a second review round on #1407 and #1415 (2026-11-30).

## Reproduction (2026-11-30, Playwright, production build of the #1415 hotfix, fake accounts)

Admin `twofa-test-admin` masquerades as `twofa-test-target` on a shared device, the session is
revoked, the admin signs in from the "Please Log Back In" dialog, and `GET /api/v1/users/self` is
held for 15 s with `page.route`. With and without 2FA, the "Trust this Device" step then sent
`PUT /api/v1/users/self` with no `X-As-User-Id`, carrying name "Test Student" and
`twofa-test-target@example.com`, and the admin's account was left with the target's name and email
(read back from the server). Without the part 2 fix the same save went with `X-As-User-Id` and
landed on the target; with it, the stale copy lands on the admin. The earlier part 2 check missed it
because the fresh `users/self` load had already replaced the cached record by the time of the click.

## Fact sheet

Line numbers are for this branch at `0b7f29ba9`.

**(a) Where is the saved value read?** `login_followup` (`components/login-form.js:1029-1036`) takes
`LingoLinq.store.findRecord('user', 'self')` and saves the whole record (`u.save()`). The store's
`self` record is the account loaded before the sign-in; under a masquerade it is the target's
(`services/app-state.js:466`, loaded with `X-As-User-Id`). CONFIRMED by the reproduction.

**(b) What can `findRecord('user', 'self')` return?** The app's adapter (`utils/persistence.js:4246`
`DSExtend.findRecord`) reads the local database first and returns a local copy when there is one;
it goes to the server first only when `persistence.force_reload` names the record
(`persistence.js:4262-4263`). Ember Data also hands back an already-loaded record without waiting.
So the device step can receive: the store's cached record (previous identity), a local database
copy, or a fresh server copy. CONFIRMED (code; the reproduction shows the cached case).
`{reload: true}` alone does not reach the server: `utils/board-copy.js:40-79` documents that and
sets `force_reload` itself; `models/base.js:31-42` `reload()` sets `force_reload` to
`<model>_<id>` and reloads. CONFIRMED.

**(c) Cross-file claims.** The server applies name and email from the PUT to the signed-in account
(`app/models/user.rb` `process_params`, reached for `self`, which is `@api_user`). CONFIRMED by the
read-back. The `self` record's id is the literal `'self'` (`models/user.js:49`), so `reload()` sets
`force_reload = 'user_self'`, which matches the adapter's `full_id`. CONFIRMED.

## Proposal

**Candidate A (chosen): the device step saves the server's copy.** Replace the cached record with
`cached.reload()` before setting the trust answer and saving. Uses the model's own reload, the
repo's existing way to bypass the local-first adapter. Written on the existing line 1029 so the
`.eslint-todo` rows at 1279 and 1312 do not move.

**Candidate B (rejected for this hotfix): reject on the server a `PUT /users/self` whose payload
names a different account.** A defence for every stale whole-record save, but it changes the API in
a hotfix, and username changes may send a different `user_name` through the same update. Worth a
separate look.

**Candidate C (rejected): drop the cached `self` record when a masquerade ends.** Covers later saves
too, but unloading a record the page behind the dialog still renders is risky, and it would not cover
a different person signing in from someone else's expired dialog.

**Risks:** one extra request at the device step; `force_reload` stays `user_self` afterwards, as
after any other `reload()` of the account (more server reads of `self`, no correctness change). If the
reload fails, the existing "Retrieving login settings failed" error shows, as for a failed fetch.

**Questions not resolved:** other whole-record saves of the cached `self` record right after a sign-in
without a reload (for example `services/app-state.js` `set_current_user` marking `app_added` on an
installed app) may have the same exposure. Not reproduced; listed for review.

**Test (red first):** `tests/unit/components/login-form-2fa-code-test.js`: with a cached record for
another account and a server copy for the signed-in one, the "Trust this Device" step saves the server
copy and never the cached one. **Mutation:** remove the reload (red).

## Adversary review of the part 3 proposal (2026-11-30): candidate A blocked

- [High, CONFIRMED by me] `reload()` does not give "the server's copy": Ember Data updates the
  cached record in place by MERGING the reply (`@ember-data/json-api/dist/index.js:3011`,
  `remoteAttrs = Object.assign(old, data.attributes)`), and the server leaves some fields out when
  empty (`lib/json_api/user.rb:57-59` `external_device`, `:192-203` `focus_words` only with a
  UserExtra row, `:62-63` `valet_login`). So after a reload the record can still carry the previous
  account's external device, focus words or valet flag, plus any unsaved local edit, and a whole
  save writes them onto the signed-in account. The first red test modelled `reload()` wrongly (it
  returned a separate object); rewritten below.
- [Medium] `force_reload` is one global and the adapter falls back to the local copy on 5xx, status
  0, 401 or offline (`utils/persistence.js:4316-4355`), so a reload can still answer locally.
- [Medium, PLAUSIBLE, follow-up] the delayed local-save queue can repoint the local `self` entry
  at the old account; [Medium, PLAUSIBLE, follow-up] an SPA sign-in from the dialog without the
  device step keeps a fresh-looking stale `self` record.

## Revised proposal (part 3)

**Facts added (CONFIRMED):**
- `save_listed_preferences` is not a minimal save: the serializer cuts only `preferences` to the
  listed keys and still sends the rest of the record (`serializers/user.js:87-95`).
- The server applies account fields only when present (`user.rb` `process_params`: `name` with
  `params.key?`, `external_device`, `focus_words`, `last_*` with `if`, `valet_login` with
  `unless nil?`, preferences per key only when not nil), and with `preference_keys: ['device']`
  it cuts the preferences to `device` (`user.rb:3118-3120`).
- `process_device` merges the device block key by key into the stored device
  (`user.rb` `process_device`, end: `device.each ... [device_key][key] = val`), so a block with
  only the trust keys leaves the device's voice and scanning settings alone. The whole-record save
  also sent the cached account's device block (voice etc.), so it leaked that too.
- A partial `PUT /api/v1/users/self` already exists in the app (`services/beta-welcome-mode.js:50-52`).
- Every user save sends `_actual_id`, the account's fixed global id (`serializers/user.js:12-37`,
  `serializers/application.js:56`); the server ignores it today.

**Fix 1 (frontend): the device step sends only the trust answer.** `login_followup` stops loading
and saving the `self` record. It sends `PUT /api/v1/users/self` with
`{user: {preferences: {device: {long_token, long_token_chosen_at, asserted: true}}, preference_keys: ['device']}}`
through `this.persistence.ajax`, then continues to `login_success` as before; on failure it shows the
existing "Updating login settings failed". The trust answer is built by a shared helper in
`utils/trust_choice.js` that `record_trust_choice` also uses, so the value and stamp rules stay in one
place. Nothing else read the trust answer back from the record (grep for `device.asserted`).

**Fix 2 (server backstop): refuse a save that names another account.** In
`Api::UsersController#update`, when the payload's `_actual_id` is present and is not the global id of
the account being updated, answer 400 and change nothing. That stops any whole-record save of a
stale cached copy of a DIFFERENT account (the device step before fix 1, other stale saves, a
replayed offline copy). It does not catch the merged-record case (right id, leftover fields); fix 1
removes that from the device step.

**Rejected:** reload-then-save (merge leak); `save_listed_preferences` (still sends the whole
record); unloading the cached `self` record at the end of a masquerade (risky while the dialog's page
renders it, and does not cover the different-person case).

**Risks:** the trust save no longer refreshes the in-store record's `preferences.device`; nothing reads
it before the sign-in finishes (the app reloads the account after `login_success`). The server check
could refuse a save whose `_actual_id` is wrong for a legitimate reason; none is known (the id is the
account's fixed global id, kept by the serializer for exactly this).

**Tests (red first):** frontend: the device step sends one `PUT /api/v1/users/self` whose `user` holds
only `preferences.device` (the three trust keys) and `preference_keys: ['device']`, never loads or
saves the `self` record, then continues to `login_success`; a failed request shows the error and does
not continue. Server: a `_actual_id` for another account is refused with 400 and changes nothing; a
matching one saves; a device-only listed save changes the trust keys and keeps the device's other
settings and the account's name and email.
**Mutations:** go back to the record save (frontend red); remove the server check (spec red).

## Adversary review of the revised proposal (2026-11-30), and what was taken

Traci asked (2026-11-30) to review the findings adversarially and fix only those that need fixing
and will not cause regressions. Each finding checked against the code:

1. [High, PLAUSIBLE] Without the old save's response, an SPA sign-in (flag `auth_spa_transition`,
   AVAILABLE, not in the enabled defaults) keeps the cached `self` record of the previous account:
   `refresh_session_user` reuses a record fetched under 5 minutes ago (`services/app-state.js`,
   `models/base.js` `fresh`), and the SPA path skips the reload (`login-form.js:544-545`,
   `_login_dispatch_after_wait`). CONFIRMED in code. A regression of fix 1 when the flag is on.
   **Taken:** the SPA path is used only when the cached `self` record is the account now signed in
   (or nothing is cached); otherwise the full reload, which clears the store, runs as it does by
   default.
2. [Medium, CONFIRMED] The test did not pin JSON encoding; form-encoding would drop or invert the
   answer. **Taken:** the request is JSON (`contentType: 'application/json'`), and the test asserts it.
3. [Medium, PLAUSIBLE] The server `_actual_id` refusal would wedge sync on a replayed offline copy of
   another account (no client recovery). A regression of fix 2. **Taken: fix 2 is dropped from this
   PR.** Fix 1 alone closes the confirmed write; the refusal, with a client recovery path, is a
   follow-up. The spec written for it is removed with it.
4. [Medium, PLAUSIBLE] CONFIRMED in code: the account's device settings come from a "nearest" device
   that can be this device itself once it has more than 3 sign-ins (`lib/json_api/user.rb:123`); the
   old whole save echoed the inherited settings into this device's own entry, a trust-only request
   would not, so voice, scanning and dwell could fall back to defaults. A regression of fix 1.
   **Taken:** the device step fetches the signed-in account's own data with a plain request (not the
   store, so no cached record and no merge) and sends that device block with the trust answer, as the
   old save did for a fresh record.
5. Placement and specs of the server refusal: moot (fix 2 dropped).
6. [Low] The trust stamp was not pinned. **Taken:** the test asserts seconds, within a few of now.
7. [Low] `.eslint-todo` rows at `login-form.js` 1279 and 1312 sit below the edit. **Taken:** edits in
   `login-form.js` keep the line count; new imports go at the end of the file, as the file already does.

Also found while checking: the offline shell watches `sessionUser.preferences.device.long_token`
(`utils/offline_shell.js:146,190`), which the old save's response updated. **Taken:** after a
successful request, the cached `self` record gets the trust answer when it is the account signed in.

## Results (part 3)

- Red first: the four device-step tests failed on the old code (it loaded and saved the cached
  account; a failed request still continued the sign-in), and the two sign-in transition tests for
  another account's or an unidentifiable cached record failed (the flag alone decided).
- After the fix (one test build): `login-form device step` 4/4, `login-form sign-in transition` 4/4,
  `2FA code` 4/4, `login-form` 36/36, `trust` 38/38, `masquerad` 7/7, `session: session` 49/49,
  `extras dead-session` 7/7, `offline shell` 4/4, `_login_dispatch_after_wait` 6/6. ESLint gate: no
  new findings (the `login-form.js` edits keep its line count; new imports at the end of the file).
- Mutation (one build of `utils/trust_choice.js`: no inherited device block, no JSON content type, no
  cached-record update; restored from a copy and checked with `cmp`): the Trust test and the Shared
  test fail; the two failure tests pass, as they should.
- Server: the device-trust spec passes (a device-only listed save keeps the device's other settings
  and the account's name and email). `users_controller_spec.rb -e update` locally: 53 examples, 1
  failure, `create ... start code` (home board nil), also alone; this branch changes no server code
  since `0b7f29ba9`, where CI `rspec` passed, so it is this machine's test database, not this change.
- Browser (Playwright, production build of this branch, fake accounts, `GET /api/v1/users/self` held
  15 s after the dialog sign-in, admin's own device voice `admin-voice` / scanning on, student's
  `student-voice` / off), without 2FA and with 2FA (the harness waits for a fresh 30-s code window;
  reusing the first sign-in's code is refused as a replay, correctly):
  - the device step sent one `PUT /api/v1/users/self`, `application/json`, with only `preferences`
    and `preference_keys`, the device block `admin-voice` / scanning on / `long_token: true`;
  - the admin's name and email unchanged; the new device entry kept the admin's voice and scanning;
    the student's account unchanged; the app ended on the admin's home page.

**Follow-ups (not in this PR):** the server refusal of a save naming another account, with a client
recovery for replayed offline copies; other whole-record saves of a cached `self` record after a
dialog sign-in on the SPA path; the delayed local-save queue repointing `self`; `/login` while
masquerading; #1403 part 2; installed apps' sign-in wait has no failure branch (`login_success`).

## PR #1407 review round 2 (2026-11-30), head `4856e8ac5`

`REVIEWED=PR lingolinq/LingoLinq-AAC#1407 at 4856e8ac5add8eaf0bc9094b135ccbcb99827f70`. Senior-dev pass
(diff only): approve with comments. Adversary pass (full checkout, given the known-findings list to verify):
ship with conditions; verified the part 1-3 fixes hold; nothing Critical or High. Checked against the code and
handled by Traci's rule (fix only what needs fixing and will not cause regressions; pre-existing issues to
follow-ups):
- **Fixed:** the device step's read is not checked for whose account it is (senior Medium, adversary Low). Now
  nothing is sent unless the read is the account signed in on this tab (when known) and carries a device block.
  One helper, `utils/session_account.js` `signed_in_user_id`, answers who is signed in, used by the device step and
  the SPA gate (senior Low). The cached-record update after a save is best-effort (`try`) (senior Low). Tests pin the
  two error messages (senior Medium) and a unit test covers `session_account.js` (senior Low).
- **Not fixed here, claim corrected:** the SPA gate checks the cached record's CURRENT id, so a reload that Ember
  Data merged into the old record (new id, leftover fields of the old account) passes it (adversary Medium).
  Pre-existing: before this PR the device step saved that same merged record onto the new account. Flag
  `auth_spa_transition` is off by default. Fix-status row changed to "Partly fixed"; follow-up: decide on "did the
  identity change" (capture the ended session's account) rather than the record's current id.
- **Not fixed here:** a failed device step shows no error on `/login/device` (`login_error` is rendered only in the
  sign-in form branch). Pre-existing (the old save's failure was equally invisible); follow-up.
- **Not taken:** "the tests set a token they never use" (senior Low) is wrong: the device step's token wait reads
  `capabilities.access_token`; two new tests failed with a `TypeError` until they set it.
- Answered: the echoed device keys (`id`, `name`) are what the old whole save sent from the same server JSON; the
  teardown test stubs the teardown's only storage write (`persist`).
- Results (round 2 fixes): red first for the pinned messages and `signed_in_user_id`; the two new read tests
  first failed on a missing token in the test (a test slip, fixed), then a mutation build without the identity
  and shape check made exactly those two fail. Final build: `login-form device step` 6/6, `session account` 10/10,
  `login-form sign-in transition` 4/4, `2FA code` 4/4, `login-form` 38/38, `trust` 38/38, `masquerad` 7/7,
  `session: session` 49/49, `extras dead-session` 7/7, `offline shell` 4/4, `_login_dispatch_after_wait` 6/6.
  ESLint gate: no new findings; `login-form.js` still 1414 lines.

## Focused review of the round-2 fix `af2054577` (2026-11-30), and part 4

`REVIEWED=range af2054577^ (4856e8ac5add8eaf0bc9094b135ccbcb99827f70) ... af2054577 (af2054577b3b29da7fb8b3b84e4703f10cff41d8)`.
Adversary pass: ship with conditions; two Mediums, one Low. Both Mediums checked in code and real.

### Fact sheet
- (a) Read: `signed_in_user_id` (`utils/session_account.js`) is read at `components/login-form.js:1031` (the
  `save_device_trust` guard, `utils/trust_choice.js:54`) and `:545` (SPA transition). CONFIRMED.
- (b) Shapes of `session.user_id`: set by `restore` (the saved login, `services/session.js:547`), `override` (`:618`)
  and `check_token` (`:325-327`) from token_check, which is sent with `as_user_id` (`:251-252`) and answers for the
  viewed account (`app/controllers/session_controller.rb:636-637`). The saved login keeps the person who signed in:
  `components/masquerade.js:60-63` changes only `as_user_id` and `user_name`, and `check_token` does not persist.
  CONFIRMED.
- (c) The old comment "set by session.restore and login_success" was false: `check_token` sets it too. The masquerade
  header comes only from `LingoLinq.session.as_user_id` (`utils/extras.js:261-262`). CONFIRMED.
- Medium 2: `/login/device` passes `@deviceStep={{true}}` (`templates/login/device.hbs:1`), so the device step is
  always shown (`login-form.js:407-409`); `setErrorState` (identical on develop) sets `login_error`, which only the
  sign-in form rendered (`login-form.hbs:278`). Every device-step error there was silent. CONFIRMED.

### Proposal review (adversary, before code): proceed with changes
Taken: refuse in the caller whenever the session is masquerading, before any request (closes the case where the
saved login is gone and the helper returns null, which `save_device_trust` treats as unknown); keep the helper fix so
its comment is true; reverse, other-tab and null cases in the helper test; the error shown exactly once, with
`role="alert"`. Not taken here (follow-ups): an old error stays visible during a retry; "Retrieving login settings
failed" is vague for the masquerade refusal; `utils/board-copy.js` exports a different `signed_in_user_id`.

### Fix
- `signed_in_user_id` skips the session's own `user_id` while `session.as_user_id` is set, so only the saved login
  answers.
- `login-form.js:1031-1032` (line-neutral, so the `.eslint-todo` rows keep their lines): a masquerading tab rejects
  with `{step: 'retrieve'}` before `save_device_trust`, so nothing is sent.
- `login-form.hbs`: the device step shows `login_error` with the existing `.login-error` class and `role="alert"`.

### Verification
- Red first: the helper returned `1_7` (the viewed account) for `1_5`; the device step sent `GET,PUT` while
  masquerading; the device step had no `.login-error`. (The first render test timed out: the form keeps checking for
  a browser token, `check_for_missing_token`; the test now sets one and restores it.)
- One test build, targeted modules (session account, login-form device step, 2FA code, sign-in transition, device
  step error, extras dead-session): 33 tests, 33 pass. ESLint gate `new=0`; template lint clean on `login-form.hbs`.
- Mutation build with all three fixes reverted: exactly the 4 new tests fail (render error, both masquerade device
  steps, the helper), 29 pass.
