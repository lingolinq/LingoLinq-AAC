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
  `services/session.js:199-200` rejects with `xhr.responseJSON`, which the wrapper filled with
  `{error: 'unknown error ' + result}` (`utils/extras.js:419`), and `components/login-form.js:1205-1230`
  matches none of its cases. (My earlier statement in chat that sign-in already had a 429 message was wrong:
  the 429 handling at `login-form.js:1301` is the COPPA email resend.)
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
   counter per client, exactly as many protected attempts as today pass in the worst case (a client sending
   only protected requests), and ordinary traffic no longer uses up the allowance.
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

- A client sending only protected requests sees no change; a client sending a mix gets more protected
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
- QUnit: `isRateLimited` on the wrapper's shapes; the register route and the login form show
  `request_throttled` for a 429 and their old messages otherwise. Mutation: make `isRateLimited` return false.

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

## Part 2: lockout after 4 wrong passwords, and a per-account sign-in limit (Traci, 2026-12-28)

### Decisions (Traci)

- After 4 wrong passwords an account is locked; the lock lasts until the password is reset.
- Counted per account per network address: only the address that made the wrong tries is locked out.
- Keep a per-account sign-in rate limit (5 per 3 s per user name) alongside it.
- Show the person an appropriate message.

### Fact sheet

- (a) Where a password is checked. CONFIRMED, `git grep valid_password?` over `app lib`:
  - `session_controller.rb:545` `/token` password grant (the sign-in page; also `/oauth2/token`).
  - `session_controller.rb:104` OAuth authorize form (`/oauth2/token/login`).
  - `session_controller.rb:583` renamed user name (`OldKey`): answers "User name was changed" when the
    password is right, so it is a password check too.
  - `session_controller.rb:926` Google sign-in link to an existing account.
  - `users_controller.rb:957`, `:1002` COPPA resend and parent-email endpoints.
  - `users_controller.rb:1312` `transfer_eval` (signed-in caller checks another account's password).
  - Not counted: `user.rb:108` (`find_for_login` picks among accounts sharing an email by password; the
    caller's own check follows) and `user.rb:3571` (password change while signed in, needs an edit session).
- (b) Shapes of the lock state, one writer each: no wrong tries; 1 to 3 wrong tries from this address
  (counter, expires 24 h after the last wrong try); locked (4th wrong try; kept until the password changes).
  A right password before the 4th wrong try clears the counter.
- (c) No lockout exists today: no `lock`, `attempt` or `bad_password` state in `user.rb`,
  `passwords.rb` or `session_controller.rb` (grep). 2FA codes have their own per-device lockout
  (`device.rb:126-130`, per the review).

### Proposal

- `lib/password_attempts.rb`, one entry point used by every site above:
  `PasswordAttempts.check(user, password, client_key)` returns `:ok`, `:wrong` (with tries left) or `:locked`.
  - Locked is checked BEFORE the password, so a right password on a locked address is still refused.
  - Redis keys: `password_attempts:<user id>:<password fingerprint>:<address hmac>`.
    - The fingerprint is a short hash of the stored password hash, so any password change (reset, a
      supporter setting it, the user changing it) unlocks every address with no cleanup hook in the
      password code.
    - The address is an HMAC with `secret_key_base`, so no network address is stored.
  - Unknown user names are counted too (keyed by the normalized name), so a lock message does not reveal
    whether an account exists.
- Per-account limit: a `sign_in_account` Rack::Attack throttle on `/token` and `/oauth2/token`, keyed by
  the normalized `username` param, 5 per 3 s.
- Responses: `/token` answers `400 {error: 'account_locked', password_locked: true}` when locked, and adds
  `attempts_left` to the existing "Invalid authentication attempt" answer once one try is left. The other
  sites answer their existing error, or the locked error where they have a JSON body.
- Messages (new i18n keys):
  - Locked: "Too many wrong passwords. Sign-in for this account is locked on this network. Reset the
    password to sign in again, or ask a supporter or administrator to reset it."
  - One try left: "Invalid user name or password. One more wrong password will lock this account on this
    network."

### Candidates considered

- Lock per account anywhere: rejected by Traci (anyone could lock an AAC user out).
- Store the lock on the user record: rejected; it would store per-address state in the database, and every
  password change would need a hook to clear it. The fingerprint in the key does that for free.
- Time-limited lock: rejected by Traci in favour of "until reset".

### Risks and open questions

- Redis eviction: CONFIRMED 2026-12-28 `lingolinq-prod-redis` and `lingolinq-nonprod-redis` set no
  `redisConfigs`, so they run Memorystore's default `volatile-lru`, which evicts only keys with a TTL
  (https://docs.cloud.google.com/memorystore/docs/redis/supported-redis-configurations, checked 2026-12-28).
  So the lock key gets NO TTL (not evictable, matching "until reset"); the wrong-try counter keeps its 24 h
  TTL (eviction only forgets wrong tries). Lock keys left behind by a password change stay as small orphans.
- A user who forgets their password and has no email, from one address, needs a supporter or admin to
  reset it. Accepted by Traci's choice.
- Shared classroom address: 4 wrong tries by one student lock that account for the whole classroom
  address, until reset.
- Feature flag: a lockout is new user-facing behaviour. Ask Traci whether it ships behind a flag.

### Review of the part 2 proposal (adversary, 2026-12-28, on 3392fa119): blocked; revised design below

Verified myself: the shared-email bypass (`user.rb:106-110`: `find_for_login` tests the password on every
account sharing an email before any caller can check a lock), who can set a password without the old one
(org managers and admins, `user.rb:86-88`; parents and therapists cannot), the email-reset cap (6 per window,
`passwords.rb:32`), and the rehash on a successful sign-in (`passwords.rb:308-315`). The Rack::Attack
param-mismatch probe and the Redis-filling arithmetic are the reviewer's.

Further decisions (Traci, 2026-12-28): the lock stays until a reset, and anyone with `supervise` on the
account (the account itself, its supervisors except modeling-only links, org managers: `user.rb:56,71,87`) can
unlock it without changing the password. No feature flag.

### Revised design

- `lib/password_attempts.rb`, request address passed in explicitly (no thread state):
  - `check(user, password, client_key)` -> `:ok`, `:wrong` (with `attempts_left`), `:locked`, `:rate_limited`.
    Order: per-account rate (5 per 3 s per account, any address) -> lock -> password -> record.
  - `find_for_login` takes `client_key:`; in the shared-email branch it skips accounts locked for this
    address, tests the rest without counting, then: one match -> that account, counted as a success there by
    the caller's check; no match -> a wrong try on every candidate.
  - Only real accounts are counted (unknown names are not: timing already shows existence, and counting them
    let one client create never-expiring keys).
  - Redis: wrong-try counter `password_attempts:<user id>:<address hmac>` (INCR, 24 h TTL, value tied to the
    password fingerprint); locks in ONE hash per account, `password_locks:<user id>`, field = address hmac,
    value = password fingerprint at lock time, no TTL (not evictable under `volatile-lru`; one key per locked
    account). Locked when the field's fingerprint equals the current one, so any password change unlocks;
    unlock = delete the hash. A rehash on success cannot unlock: a locked address never reaches the check.
  - Redis down: let the attempt through and log it, like Rack::Attack (`redis_proxy.rb:62-64`).
  - Wrong 2FA codes and modeling (valet) passwords are not counted here (follow-ups).
- The per-account Rack::Attack throttle is dropped (attacker-controlled key); the per-account rate lives in
  `check`.
- `POST /api/v1/users/:id/unlock_sign_in`, `allowed?(user, 'supervise')`, writes an AuditEvent.
- Messages: locked -> "Too many wrong passwords. Sign-in for this account is locked on this network. Reset the
  password, or ask someone who supervises this account to unlock it." One try left -> "Invalid user name or
  password. One more wrong password will lock this account on this network."

### Second review of the revised design (adversary, 2026-12-28, on 8c928d184): conditions, one blocking

- A (High, verified: `user.rb:109` empties the match list when 2+ shared-email accounts take the password):
  the design would record a wrong try on every candidate when the RIGHT password matches 2+ accounts, so a
  parent with siblings on one email and one password locks them all. Needs a rule for 2+ matches.
- B: apply the per-account rate to every shared-email candidate before its password is tested.
- C: the per-account rate (5 per 3 s, any address) lets one remote client keep an account rate-limited
  everywhere; needs a different shape or an explicit acceptance.
- D: cap stored lock entries per account.
- E: unlock must also clear the wrong-try counters, be capped per day, notify the account, and audit without
  the address; supervisors without edit rights hold `supervise` (`user.rb:71`).
- F: the counter and the fingerprint must be written atomically (Lua or a sibling field).
- 4 still open: locking by user name and then trying an email reveals which account an email belongs to.
- 7: the fail-open rescue must cover `Redis::BaseError`. 8: an old-format hash rehash unlocks (Low).
- Valet (modeling) sign-ins must skip the check.

## Stop point (2026-12-28)

Two self-inflicted test-setup errors in a row on the lockout specs (`travel_to` not included; `User.new`
without settings), and the lockout design has been sent back twice. Per Rule 13: what is verified is committed,
the rest is written down here, and the next step waits on Traci.

- Verified and committed: part 1 (split counters, sign-in limit 50, 429 messages on four pages; 28 throttling
  examples pass; falsified against two mutants). Frontend QUnit not run yet.
- Committed red, no code: `spec/requests/password_lockout_spec.rb` (5 red for the right reasons, 4 green).
- Open: decisions on A, C and E above; then build part 2.
