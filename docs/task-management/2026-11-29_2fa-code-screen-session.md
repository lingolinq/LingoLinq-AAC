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
