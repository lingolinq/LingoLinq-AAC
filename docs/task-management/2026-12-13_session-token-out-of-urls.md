# 2026-12-13: session token out of URLs (audit LL-fc1fe3578e)

Audit finding LL-fc1fe3578e (Q4 compliance audit, 2026-12-10): two client paths still put the session
token in a request URL, a leftover of #1033 / KAN-124 (PR #1323 moved `token_check` itself to the
`Authorization` header). Request URLs reach Cloud Run request logs before Rails' parameter filter
runs (#1033), so a token in a URL is a live credential in a log sink. Target: before shared-device use,
around 2027-01-01.

1. The eval PDF download: `app/frontend/app/controllers/user/log.js:300-305` opens
   `/api/v1/logs/:id/eval_pdf?access_token=<token>` in a new window.
2. The 2FA code check: `app/frontend/app/components/login-form.js:1157-1159` sends
   `GET /api/v1/token_check?access_token=<pending token>&2fa_code=...`.

Scope: those two paths only. Other URL tokens found while searching are listed under Follow-ups.

## Fact sheet (read at develop 9d4825a)

### 2FA code check

- **Where the server reads the token.** CONFIRMED `app/controllers/application_controller.rb:154-163`:
  `params['access_token']` first (`'none'` or blank counts as missing), then the `Authorization: Bearer`
  header. CONFIRMED `app/controllers/session_controller.rb:599-603`: `token_check` copies the accepted
  header token into `params['access_token']` when the query value is blank, so a header-only check
  validates the header token (added by #1323). The 2FA code is checked on `@api_device_id`, the device of
  whichever token `check_api_token` accepted (`session_controller.rb:603`, `:646-650`).
- **Where the client sets the header.** CONFIRMED `app/frontend/app/utils/extras.js:221-238`: the
  global `$.ajax` override writes `Authorization` from `request_token`
  (`app/frontend/app/utils/request_identity.js:16-27`: `capabilities.access_token`, then the session,
  then the `auth_settings` stash), replacing any header the caller passed
  (learnings-archive/2026-11.md, "The ajax wrapper replaces a caller's Authorization header").
  `persistence.ajax` goes through it (`app/frontend/app/services/persistence.js:3854`).
- **Shapes of the token the code check must carry.** The pending token is written only by
  `handle_auth` into `prompt_2fa.token` (CONFIRMED `login-form.js:307`). It is never saved as the session
  (CONFIRMED `app/frontend/app/services/session.js:79-84`, #1403), so it is not in the stash.
  `handle_auth` also puts it in `capabilities.access_token` (`login-form.js:297-302`), but
  `capabilities.sync_access_token` (CONFIRMED `app/frontend/app/utils/capabilities.js:228-248`), called
  right there and every 2 seconds, replaces it with the stash token whenever the stash holds a valid one.
  The stash is shared by every tab and is kept when it is another tab's
  (CONFIRMED `session.js:736-745`). So at confirm time the wrapper's token is:
  (a) the pending token, when the stash is empty; or
  (b) another session's token, when the stash holds one.
  `prompt_2fa.token` can also be missing (no `access_token` in the answer): today the URL then says
  `access_token=none`.
- **Consequence for a naive fix.** Dropping the query parameter and letting the wrapper choose would, in
  shape (b), check the 2FA code against the other session's device. Today the query token wins
  (`application_controller.rb:154`), so shape (b) checks the right device.

### Eval PDF download

- **Where the server reads the token.** CONFIRMED `application_controller.rb:154`: `params['access_token']`,
  which in Rails includes a form-encoded POST body. CONFIRMED `app/controllers/api/logs_controller.rb:2`
  (`require_api_token` covers `eval_pdf`) and `:304-328` (the action). The route is GET only
  (CONFIRMED `config/routes.rb:393`).
- **Why it is a navigation.** CONFIRMED `log.js:304`: `capabilities.window_open(url, '_system')`, which is
  `window.open(url, '_blank')` in a browser and `InAppBrowser.open` in Cordova
  (`app/frontend/app/utils/capabilities.js:2135-2143`). A navigation cannot carry an `Authorization`
  header; that is why the token went in the URL.
- **Shapes of the token at click.** `capabilities.access_token`, else the session's, else none
  (CONFIRMED `log.js:301`). With none, today's URL has no token and the server answers 400 JSON.
- **Cross-file claims for a form POST.**
  - CSRF does not block it: CONFIRMED `application_controller.rb:3` (`protect_from_forgery with: :null_session`,
    which empties session and cookies but lets the request through); `check_api_token` reads neither
    (`application_controller.rb:138-200`).
  - CSP allows it: CONFIRMED `config/initializers/content_security_policy.rb:32` (`form_action :self, :https`).
  - The offline shell's service worker ignores it: CONFIRMED
    `app/views/offline_shell/service_worker.js.erb:156` (non-GET returns early).
  - Rails logs redact the body token: CONFIRMED `config/initializers/filter_parameter_logging.rb:4`.
  - Cloud Run request logs record the URL, not the body: ASSUMED from #1033's observation and the
    Cloud Run request log format (httpRequest has no body field); not load-bearing for the code.
- **Not checked:** whether the eval PDF download works today in the Cordova apps at all. The URL is
  relative and `_system` hands it to the system browser (ASSUMED broken there). Neither fix changes
  that; listed as a follow-up.

## Proposal

### 2FA code check

- **A (chosen).** Keep `GET /api/v1/token_check`, drop the token from the URL, and pass the kept token to
  the ajax wrapper as a per-request option, `auth_token`. The wrapper sends it as the `Authorization`
  header instead of `request_token`, and does not copy it into `capabilities` (it is not the session's).
  With no kept token, nothing is sent and the code screen shows its error (changed after the proposal
  review, below). Server unchanged (`session_controller.rb:602` already handles header-only).
- **B.** POST the token and code in a body to a new `post 'api/v1/token_check'` route. Keeps the server's
  "params win" semantics with no wrapper change, and moves the 2FA code out of the URL too. Rejected: a
  new method on an auth endpoint, and the wrapper retries a timed-out GET twice but a POST once
  (`extras.js:362-365`), so the retry behaviour changes.
- **C.** Drop the parameter and let the wrapper pick. Rejected: shape (b) above checks the wrong device.
- **D.** Make the wrapper keep any caller-supplied `Authorization`. Rejected: also changes
  `session.check_token` (`session.js:272`, the only other caller passing one), outside this scope.

### Eval PDF download

- **A (chosen).** Submit a hidden `POST` form to the same URL with the token as a form field, target a new
  window. Add `post 'eval_pdf'` beside the GET route. The GET route stays, so an old cached frontend (the
  offline shell can serve one) and header-authenticated API callers keep working.
- **B.** A single-use, short-lived download code: a header-authenticated POST issues a code, the window
  opens `...eval_pdf?download=<code>`. Rejected: a new credential type and more auth code, and still a
  credential in a URL.
- **C.** Fetch the PDF with the header and save a blob. Rejected: blob downloads are unreliable in an
  iPad Home Screen web app and impossible through Cordova `_system`; changes the user's flow.

### Risks

- A form POST to `_blank` in an iPad Home Screen web app: expected to behave like today's `window.open`,
  not verified on a device here.
- The wrapper's error handler compares the request's token with the session's
  (`extras.js` `stale_token`); with `auth_token` the request's token is the pending one, which is not the
  session's, so a 400 on the code check does not log out another session. That is the intended reading.

### Tests and the mutation that must make each fail

- 2FA (new, through the real `$.ajax` wrapper with `$.realAjax` stubbed and another token in
  `capabilities`): the request URL has no `access_token`, and `Authorization` is `Bearer <kept token>`.
  Fails if `confirm_2fa` stops passing `auth_token`, or the wrapper ignores it, or the URL token returns.
- 2FA (new): with no kept token nothing is sent and the screen shows the error.
- Wrapper (new): `auth_token` becomes the header and leaves `capabilities.access_token` alone.
- 2FA (existing, assertion changed with Scot's approval 2026-12-13): the URL no longer carries the token.
- Eval PDF (new): the action submits a POST form to `/api/v1/logs/:id/eval_pdf` with an `access_token`
  field and no token in the action URL. Fails if the old `window_open` returns.
- RSpec (new): `POST eval_pdf` with the token in the body is authenticated; the GET route still is.

## Proposal review (red team, 2026-12-13)

No blockers. Applied:

- **No kept token: send nothing.** `access_token=none` does not fail closed here: the server treats
  `none` as missing (`application_controller.rb:156`) and falls back to the header, which the wrapper
  fills with the session's token, so the code would be checked (and a failure counted) on that device.
  Unreachable in practice (`lib/json_api/token.rb:6` always sets `access_token`), but sending nothing is
  simpler and safe.
- Lint-baseline placement: every edit to `login-form.js`, `extras.js` and `controllers/user/log.js` is
  line-neutral; the new import in `log.js` sits at the end of the file.
- A request spec with forgery protection on and a same-origin `Origin`.
- Corrected risk note: the wrapper's `stale_token` check now compares the pending token, so a 400 on the
  code check cannot log out another tab's session (in shape (a) it behaves as before).

Not applied, with reasons:

- Skipping `X-As-User-Id` when `auth_token` is set: same as develop, outside this finding.
- Adding the PDF path to the `WRITE_FREEZE` allowlist (`config/initializers/write_freeze.rb`): ops config,
  outside this finding. During a freeze the POST download answers 503; the GET route still works for API
  callers.

## Falsification (2026-12-13, Node 22.23.5, Chrome 158)

- Red runs before the fix: the 6 new frontend tests that pin the fix failed for the asserted reason (token
  in URL, header `Bearer session-token`, `window_open` used), and the edited existing assertion failed.
  RSpec: the three POST examples failed with 404 (no route); the GET example passed.
- Mutation 1, wrapper ignores `auth_token` (`extras.js`): 2 of 4 fail, including the 2FA check sending
  `Bearer other-session-token`.
- Mutation 2, `confirm_2fa` drops `auth_token` (the naive fix): the 2FA header test fails with
  `Bearer other-session-token`. This is shape (b) above, shown.
- Forgery example with `Origin: null`: 422, so the stubbed protection really runs.

## Results

- `npx ember test --path <test build> --filter "/extras auth_token|2FA token header|eval PDF download|login-form 2FA code/i"`: 8 of 8 pass.
- Full Ember suite (`npx ember test --path <test build>`): 6005 tests, 5963 pass, 37 skip, 5 todo, 0 fail.
- `npm run lint:js:ci`: new=0. `ember-template-lint .`: exit 0.
- RSpec (local Ruby 3.3.6; the repo pins 3.4.13, which this container could not download):
  `spec/requests spec/routing spec/controllers/api/logs_controller_spec.rb spec/controllers/session_controller_spec.rb spec/lib/offline_shell_spec.rb`:
  385 examples, 11 failures on this branch; 381 examples, the same 11 failures on develop 9d4825a (local
  environment: offline-shell precache needs built assets; one rendered-page example). Delta: +4 new
  examples, all passing, no new failures. CI runs the full suite on Ruby 3.4.

## Final diff review (red team, 2026-12-13)

No Critical or High. Medium, needing a device check: an iPad Home Screen web app may open a `_blank`
form POST inside the app rather than in Safari; the Electron shell (not in this repo) may hand new windows
to the system browser as a GET, which drops the body. Low: the write-freeze 503; a comment in
`post_in_new_window.js` about Cordova was misleading and is reworded.

## Not checked

- Real devices: iPad Home Screen web app, iPad Safari, Electron, Cordova.
- The `/review-pr` pass: it needs the PII pre-flight at `~/ai-company-brain/`, which this container does
  not have.

## Follow-ups (issue drafts in the PR)

- `ApiCall.log` stores the full `request.url` (`app/models/api_call.rb:15`), kept 2 months (`:28`), so old
  eval PDF URLs with tokens are in the database as well as Cloud Run logs. Redact or purge, and those
  tokens stay valid until they expire.
- The 2FA code itself is still in the token_check URL (one-time code, low risk).
- Eval PDF download in the Cordova apps (relative URL to the system browser); not working before or after.
- Other URL tokens seen while searching, outside this finding: `utils/redirect_login.js:17`
  (`access_token` in a jump URL), `login-form.js:195` (`tmp_token`, a 15-minute handoff token).
