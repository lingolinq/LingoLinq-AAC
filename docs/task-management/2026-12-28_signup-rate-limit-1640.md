# #1640: sign-up refused because every request shares one rate-limit counter

Branch `traci/fix/signup-rate-limit-1640` from `develop` `df3e7fca6`. Issue: #1640.

## Learnings read first

- `learnings-archive/2026-12.md` "Rack::Attack keeps one counter per throttle per client, across all paths"
  (#1561): a per-path `limit` proc changes only the number compared against; give a path its own throttle to
  limit it on its own. Windows are fixed epoch periods.
- Same file: specs must model the real proxy chain; a `/token` request spec can hit Rack::Attack after other
  examples (fresh store per example).

## Fact sheet

### (a) Where the limit is read

- CONFIRMED `config/initializers/throttling.rb` (develop): one throttle, `Rack::Attack.throttle('general', ...)`,
  keyed by `Throttling.client_key(req)`; `limit_proc` returns 20 for `^/token`, 10 for `PROTECTED_RE`, 150
  otherwise. `period` is 3 s for every path.
- CONFIRMED rack-attack 6.8.0 `throttle.rb` `matched_by?`: the count key is `"#{name}:#{discriminator}"`, so
  the path never enters the key; the per-path limit is compared against the client's count of ALL requests.
- CONFIRMED rack-attack 6.8.0 `configuration.rb:93-96`: `throttled?` is `@throttles.any?`, evaluated in
  registration order, stopping at the first throttle that refuses. A throttle whose block returns nil is not
  counted (`throttle.rb` `discriminator_for`, `return false unless discriminator`).
- CONFIRMED the 429 body: the default responder answers `429`, `text/plain`, `"Retry later\n"`, no Retry-After
  header unless `throttled_response_retry_after_header` is set (`configuration.rb:10-20`); this app sets
  neither. `spec/features/throttling_spec.rb:57,69,81` assert that body.

### (b) Every shape the client's counter can hold

One writer: every request that reaches Rack::Attack (static files are served before it) increments the one
`general:<client>` key. So the count that a sign-up (`POST api/v1/users`) is compared against is the sum of
page loads, API reads, sign-ins and sign-ups from that client in the current 3 s window. A second tab, a
second browser on the same machine, or a classroom behind one address all add to it.

### (c) Cross-file claims

- CONFIRMED nothing else reads the throttle name `general` or `rack.attack.*` env keys
  (`git grep` over `app lib config spec`; only `spec/requests/response_compression_spec.rb` swaps the store).
- CONFIRMED the sign-up page shows the generic error on any failure without a known shape
  (`app/frontend/app/routes/register.js:136-142`, `templates/register.hbs:488-495`).
- CONFIRMED the rejection a failed sign-up gets: `register.js` `user.save()` -> `DSExtend.createRecord`
  (`utils/persistence.js:4435`, passes `err` through at `:4469`) -> RESTAdapter `createRecord`
  (`@ember-data/adapter` 5.3 `rest.js:647-652`, `this.ajax`) -> `adapters/application.js` `ajax` -> the
  `$.ajax` wrapper (`utils/extras.js:166`), which rejects `{fakeXHR: {status, responseText, ...}, message,
  result}` (`:423-427`, `fakeXHR` at `:148-164`). Ember Data's `saveRecord` rethrows the same object
  (`@ember-data/legacy-compat` `index.js` `saveRecord` catch).
- CONFIRMED the sign-in page also shows its generic "There was an unexpected problem logging in" for a 429:
  `persistence.ajax` passes no error callback, so the wrapper never fills `responseJSON`
  (`utils/extras.js:418-419`, `services/persistence.js:3854`; corrected after the first review), and
  `services/session.js:199-200` rejects with the response text, the string `"Retry later\n"`, which
  `components/login-form.js:1205-1230` matches none of its cases for. (My earlier statement in chat that sign-in
  already had a 429 message was wrong: the 429 handling at `login-form.js:1301` is the COPPA email resend.)
- CONFIRMED the forgot-password page already has a throttled message (`controllers/forgot_password.js:19-20`,
  key `request_throttled`, translated in every locale), but detects it by `xhr.result == "Too Many Requests"`,
  the status TEXT. Production answers browsers over HTTP/2 (`curl -w %{http_version}` = 2), and HTTP/2 has no
  reason phrase, so in a browser `statusText` is empty and the check does not match. ASSUMED (not measured in
  a browser): that the wrapper's `result` is then `"error"` or `""` rather than "Too Many Requests".

## Proposal

### Diagnosis

The sign-up allowance (10 per 3 s) is compared against the client's count of every request, not of sign-up
attempts, because there is one throttle and the path is not part of its key (fact (a)). Any 10 other requests
in the same window refuse a sign-up; the staging failure on 22 Dec was a second browser signing in at the
same moment. The pages then show a generic error because the 429 status is never checked (fact (c)).

### Candidate fixes (backend)

1. **Chosen: two throttles.** Keep `general` counting every request against `NORMAL_CUTOFF` (150 per 3 s,
   the flood guard, now one limit for all paths). Add `protected`, whose block returns the client key only
   when the path matches `PROTECTED_RE` (nil otherwise, so ordinary requests are not counted in it), with
   limit `TOKEN_CUTOFF` for `^/token` and `PROTECTED_CUTOFF` for the rest. All protected paths share one
   counter per client, exactly as many protected attempts as develop allowed in the worst case (a client
   sending only protected requests), and ordinary traffic no longer uses up the allowance. (Superseded for
   `/token` by Traci's decision to raise `TOKEN_CUTOFF` from 20 to 50; see Progress.)
2. **One counter per protected path** (key client + which pattern matched). More room for a classroom, but
   it multiplies the guess budget: `^/token` and `oauth2/token` both take passwords, and `forgot_password` +
   `password_reset` together cover the reset flow, so an attacker would get each pattern's allowance on the
   same secret. Rejected: it weakens brute-force protection.
3. **Simplest: raise `PROTECTED_CUTOFF`.** Rejected: it weakens the brute-force limit on every protected path
   and still lets ordinary traffic refuse a sign-up.

### Frontend

- One shared helper, `utils/rate_limited.js` `isRateLimited(err)`: true when `err.fakeXHR.status === 429`
  (the wrapper's shape, fact (c)).
- Sign-up (`routes/register.js`): on a 429, `registering = {error: {rate_limited: true}}`; the template
  shows the existing `request_throttled` string.
- Sign-in (`services/session.js`): on a 429 reject with `{error: 'rate_limited'}` (so the stale-secret retry
  is not tried); `login-form.js` shows `request_throttled`.
- Forgot password (`controllers/forgot_password.js`, and `forgot-login.js` if it has the same check): detect
  by status through the helper, keeping the old text check.

### Risks

- A client sending only protected requests sees no change (except `/token`, raised from 20 to 50 later); a client sending a mix gets more protected
  attempts per window than today only in the sense that ordinary requests no longer count against them. The
  number of protected attempts per window is never higher than `TOKEN_CUTOFF`/`PROTECTED_CUTOFF`.
- `general` no longer refuses a protected request at 10 or 20; `protected` does. A request is refused when
  either throttle refuses it.
- Redis gets one more key per active client per window (`protected:<client>`), with the same 3 s expiry.

### Questions not resolved

- Whether 10 sign-ups per 3 s per address is right for a school behind one address. Not changed here; it
  needs a decision and data on real classroom use.
- `request_throttled` says "wait a few minutes"; the window is 3 s. Reused because it is translated in every
  locale; a new, accurate string would wait on translation (#1525).

### Tests and the mutation that must fail them

- RSpec (`spec/features/throttling_spec.rb`, new examples, time frozen inside one window):
  - more than `PROTECTED_CUTOFF` ordinary requests, then `POST /api/v1/users`: not 429. Red on develop.
  - `PROTECTED_CUTOFF + 2` requests spread over two different protected paths: the last is 429 (the
    protected paths still share one counter; fails under candidate 2).
  - more than `NORMAL_CUTOFF` ordinary requests, then a protected request: 429 (the flood guard still covers
    protected paths).
  - Mutation: remove the `protected` throttle and restore the per-path `limit_proc` on `general` -> the first
    goes red.
- QUnit: `isRateLimited` on the wrapper's shapes (`tests/unit/utils/rate-limited-test.js`);
  `session.authenticate` (`tests/utils/session-test.js`); the login form and the register route show
  `request_throttled` for a 429 and their old messages otherwise
  (`tests/unit/components/login-form-rate-limited-test.js`, `tests/unit/routes/register-rate-limited-test.js`,
  added after the code review). Mutation: make `isRateLimited` return false.

## Progress

- 2026-12-28: fact sheet and proposal written; proposal goes to `/adversary-review` before code (the
  limiter guards sign-in).
- 2026-12-28: adversary review of the proposal: sound, three conditions (guard `isRateLimited` against
  errors without `fakeXHR`; the sign-in 429 actually rejects with the string `"Retry later\n"`, because
  `persistence.ajax` passes no error callback, so `responseJSON` is never filled (`utils/extras.js:418-419`,
  `services/persistence.js:3854`), which corrects fact (c); strengthen the specs). Specs strengthened (protected count
  asserted; `/token` and `/oauth2/token` share a counter); falsified against develop's limiter and a
  per-path-counter mutant, both caught.
- 2026-12-28: Traci decided the sign-in limit (`TOKEN_CUTOFF`) is 50 per 3 s per address, for schools
  behind one address. Sign-up and the other strict paths stay at 10.
  - Seen while checking: no per-account lockout after wrong passwords was found, and Cloud Armor rule 2000
    is in preview, so the per-address limit is the main guard against password guessing.
  - The shared strict counter means 11 or more sign-ins in one window also refuse a sign-up or reset from
    that address for the rest of that window.
- Follow-ups found by the review, verified: `POST /api/v1/users.xml` reaches `users#create` (`(.:format)`
  route) but the sign-up pattern matches only no suffix or `.json`, so it gets the 150 limit;
  `resend_parental_consent` and `submit_parental_consent_email` check a password outside the strict limit,
  but answer the same for a wrong password and a non-pending account
  (`app/controllers/api/users_controller.rb:956-961`), so they reveal a password only for accounts waiting on
  parent consent.


## Part 2 moved to its own PR (Traci, 2026-12-28)

The lockout after 4 wrong passwords, the per-account sign-in limit and supervisor unlock are being built on
`traci/feat/password-lockout`, branched from this branch at 442f663b2, with their own task log. This PR ships
part 1 only. Traci's decisions for part 2: lock until reset; counted per account per address; keep the
per-account limit (5 per 3 s, any address) and accept that a remote client can hold one account
rate-limited; shared-email logins where the right password matches 2+ accounts count nothing and keep
today's message; unlock clears the wrong-try counts and is audited; no feature flag.
- 2026-12-28: frontend QUnit (filter `/rate.limited|authenticate/`): 15 of 15 pass. ESLint gate: the added
  lines moved five grandfathered `ember/no-runloop` rows (login-form +2, session.js +5, session-test +22;
  same rule, column, message); Traci approved updating those five line numbers by hand (Rule 14). The 18
  `lingolinq/no-orphaned-action` warnings the gate still reports locally are in untouched files: the rule
  reads the main checkout's templates from a worktree.
- 2026-12-28: code review. Senior-dev pass (me, this session; anchored, so weaker than an independent read):
  approve with comments. Adversary pass (independent brief, at de0a402ba): ship with conditions, no
  Critical/High; it also found the missing page tests. Applied, each verified:
  - page tests added (login form, register route); 19 of 19 QUnit pass; with `isRateLimited` mutated to
    `false` the register, helper and session tests fail (the login-form test stubs the session, so it guards
    the form's branch, not the helper);
  - `TOKEN_CUTOFF` 50 pinned by an example that fails with 20 (29 of 29 throttling examples pass);
  - development comment corrected (the general 150 caps sign-ins before 200);
  - log lines that were wrong at the head corrected.
  - Not changed, follow-ups for the PR body: SSO sign-ins (`auth/lookup`, `saml/consume`) are strict paths at
    10 and share the counter with `/token`, so a school past 10 sign-ins in a window has SSO refused for the
    rest of it; `/auth/google/link` checks a password outside the strict paths (`session_controller.rb:926`,
    for the lockout PR); `/api/v1/users.xml` misses the sign-up pattern; the two COPPA password endpoints.
