# #1644 section 1: remove the pop-out sign-in hand-back (2026-12-28)

Branch `traci/security/google-popout-handback`, from develop 23a440a3e. Advisory GHSA-37gc-v2h9-89qq.

## Diagnosis (CONFIRMED, checked at develop 0c16ed9b1; the files below are unchanged at 23a440a3e)

Google sign-in and SAML sign-in each have a "pop-out" hand-back for the installed app. The starter picks a name
(`popout_id`). When the sign-in finishes, the server stores the user and device under that name for 30 minutes,
and `POST /wait/token` gives the token to anyone who sends the name. Nothing ties collection to the browser or app
that finished the sign-in, so whoever chose the name can collect. With a crafted link, that is the attacker.

- Google start copies `popout_id` into the OAuth state: `session_controller.rb:770`.
- Google callback writes `token_popout_<id>`: `session_controller.rb:1285-1293`, then redirects to
  `/login?google_popout=<id>` (`:1091-1092`).
- SAML start copies it: `session_controller.rb:358`; SAML consume writes the same key: `:462-466`.
- Collection, no authentication: `token_wait`, `session_controller.rb:512-527`, route `config/routes.rb:97`.
- Only the installed app sends `popout_id` (`login-form.js:263`, `:273-276`; `register.js:608`). In a browser,
  Google and SAML use the normal redirect with a 15-minute token (usable until it expires; it is not deleted on use) (`session_controller.rb:1296-1299`, `:472-481`).
- Google start accepts `app=true` from a plain link, which sets `long_token`: 14 months idle instead of 12 hours
  (`device.rb` `inactivity_timeout`). A web Google sign-in device (`:unknown`) already has a 5-year absolute limit (`device.rb:25-33`).
- The Google half is not usable today: Google refuses every sign-in on all three sites (`redirect_uri_mismatch`).
  Fixing the Google client setting (section 3) would make it usable, so this ships first. The SAML half did not
  depend on that setting; production has no real users yet, and its logs show no SAML sign-in started since
  2026-07-29.

## Decisions

- Remove both hand-backs (Google 1A, SAML 1B(i)). Scot (2026-12-28): schools will use SAML, so keep a working SAML
  path. Web SAML is untouched; SAML in the installed app returns with the app hand-back in section 2.
- Google start ignores `app` until section 2 lands.
- Browser binding (1C) is a later PR. No device revocation (no use found in the logs).

## Work

- Red tests: `spec/requests/signin_popout_handback_spec.rb` (6 examples). Before the fix, 5 failed for the right
  reason: the callback redirected to `/login?google_popout=...`, the SAML consume stored `token_popout_chosen-by-starter`,
  and SAML start stored `popout_id`; the sixth (normal web SAML sign-in) passed. Frontend:
  `tests/integration/google-sso-test.js`, the installed app's Google start URL carries no `popout_id` or `app=true`
  (red without the frontend change, green with it).
- Fix: server (`session_controller.rb`, `routes.rb`, `saml_consume.html.erb`) and frontend (login form, login routes,
  session service, sign-up page). After the fix: 6/6, three runs in a row; frontend 11/11.
- Mutation check, each put back alone and each turned its test red, then restored:
  1. a Google `token_popout_*` write in `google_login_response` (3 Google examples red);
  2. `app` taken from params at Google start (the app-device example red);
  3. the SAML consume `popout_id` branch (the SAML hand-back example red);
  4. SAML start storing `popout_id` (the SAML start example red).
- The spec gives each example its own Rack::Attack store: the sign-in paths share a 10-per-3-seconds limit whose counts
  live outside the Redis namespaces cleared between examples, and one run got a 429 without it.
- Existing examples that encoded the old behaviour, changed with Traci's Rule 14 approval (2026-12-28, specification
  changed): `session_controller_spec.rb:1616` now expects SAML start not to store `popout_id`; `:2112` now expects the
  normal redirect and no `token_popout_a1b2` (red with the old branch put back, green without); the four `token_wait`
  examples are removed with the endpoint. Session, write-freeze, compression and new specs: 253 examples, only the
  local-only `:80` failure.
- `.eslint-todo`, approved by Traci (2026-12-28): removing lines from `login-form.js` moved its 19 grandfathered
  findings to new lines (the gate's fingerprint includes the line). Only those 19 rows replaced, in place; same rules
  and messages. Locally the gate still reports 18 `lingolinq/no-orphaned-action` findings in files this PR does not
  touch, identical with and without the frontend change: the worktree's lint plugin reads the main checkout.
- Local only: `session_controller_spec.rb:80` fails here and on unchanged develop (no built `vendor.css` in a new
  worktree).

## Reviews

- Senior-dev pass (`/review-pr`, PII preflight exit 0, range origin/develop 23a440a3e ... d6340b4cf): approve with
  comments, no Critical or High.
- Adversary pass on the same range: ship with conditions, no Critical or High. No remaining path hands a finished
  sign-in to a starter-chosen name; web Google, link, sign-up, account-select, COPPA redirects and SAML standard,
  embed and oauth_code flows unchanged. Findings:
  - Installed-app SAML has no path until section 2: needs Scot's explicit OK before merge (his 2026-12-28 ask).
  - SAML start still takes `app` from params (follow-up; no frontend caller sends it).
  - The app-flag example checked `token_type`, which a crafted `device_id` can still set; the flag's real effect is
    `long_token`. Fixed: the example now asserts `long_token` is not set and the idle limit is 12 hours (red with
    `app` read from params again, green with the fix).
- Round 2, both by separate agents on 6b5330766 (PII preflight `pr 1668`, exit 0). Senior-dev: approve with
  comments. Adversary: ship with conditions. No Critical or High in either. Acted on:
  - The app-flag example now also sends `installed_app=true`, since `installed_app?` falls back to that param
    (`application_controller.rb` `installed_app?`). Red with Google start reading `installed_app?`, green with the fix.
  - Wording: the landing token is a 15-minute token that is not deleted on use, not one-time; the 5-year line above
    is corrected.
  - Scot's SAML question now also says that in the installed app the system browser ends up signed in.
- Fix check (separate adversary agent, on 9d56a687a, asked for by Traci so the round 2 fix was reviewed before
  push): the test change is correct and catches both URL-derived app signals. Wording fixes only: the 5-year line
  (web Google devices, not every web device), the SAML half of "not usable today", the PR body's installed-app
  sentence and Google entry-point row. After it: the new spec 6/6, three runs in a row, at 9d56a687a.

## Follow-ups (not in this PR)

- SAML start: take `app` as false, as Google start now does (needs Rule 14 approval for
  `session_controller_spec.rb` "should store configuration for retrieval" and "should not store a popout_id").

- `config/initializers/write_freeze.rb:57` and `response_compression.rb:27` still name `/wait/token`, with matching
  spec lines; harmless for a path that no longer exists.
- The `token_not_retrieved` translation key is no longer used.
- The 15-minute landing token is not deleted on first use (`application_controller.rb` tmp-token read,
  `session_controller.rb:10`); delete it when it is used.
