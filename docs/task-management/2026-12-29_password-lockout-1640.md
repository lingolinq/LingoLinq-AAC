# 2026-12-29: sign-in locks after 4 wrong passwords per account per address (#1640 part 2)

Branch `traci/feat/password-lockout-1640`, from develop `2428730fe`. Part 1 of #1640 (rate-limit counters, 429
messages) merged as #1673. The part 2 design and its two adversary reviews were written on the local branch
`traci/feat/password-lockout` in `docs/task-management/2026-12-28_signup-rate-limit-1640.md` ("Part 2"
sections); that branch also holds the red specs, copied here unchanged.

## Learnings read first

- `learnings-archive/2026-12.md`, "one rate-limit counter for every path, and how a 429 reaches the pages
  (#1640)": a 429 reaches the sign-in form as `{error: 'rate_limited'}` (`services/session.js`); the JSON body
  of a 400 reaches it as `err` (the COPPA flags use this).
- `.claude/rules/testing.md`, "Redis state": the stash namespace is emptied before each example.

## Decisions (Traci, 2026-12-28)

- 4 wrong passwords lock sign-in until the password changes. Counted per account per network address: only the
  address that made the wrong tries is locked out.
- Anyone with `supervise` on the account can unlock it without changing the password. Unlock clears the wrong-try
  counts and writes an AuditEvent; no daily cap, no email (Traci accepted that the unlock-and-guess loop stays open).
- Keep a per-account limit, 5 per 3 s from any address. Traci accepted that one remote client can hold one account
  rate-limited (review item C). Revised 2026-12-29: only WRONG passwords count toward it, so a classroom can sign
  one shared account in on many devices at once (the first build counted every check; two existing specs,
  `session_controller_spec.rb:1016` and `throttling_spec.rb:99`, failed on that, and Traci chose this).
- Shared email where the RIGHT password matches 2+ accounts: count nothing, same message as today (review item A).
- No feature flag.

## Fact sheet (re-checked at `2428730fe`)

(a) Where a password is checked. CONFIRMED, `git grep valid_password?` over `app lib`:

| Site | What it is |
|---|---|
| `session_controller.rb:545` | `/token` and `/oauth2/token` password grant (the sign-in page) |
| `session_controller.rb:583` | renamed user name (`OldKey`): "User name was changed" when the password is right |
| `session_controller.rb:104` | OAuth authorize form (`/oauth2/token/login`, `views/session/oauth.html.erb`) |
| `session_controller.rb:926` | `/auth/google/link`: link Google to an existing account by its password |
| `users_controller.rb:957`, `:1002` | COPPA resend and parent-email endpoints (password, no session) |
| `users_controller.rb:1312` | `transfer_eval`: a signed-in caller names another account and its password |
| `user.rb:108` | `find_for_login` tests the password on every account sharing an email |

Not counted: `user.rb:3571` (password change while signed in; needs an edit session), rake tasks.

(b) Shapes, one writer each (`lib/password_attempts.rb`):
- no wrong tries; 1 to 3 wrong tries from this address (hash `password_attempts:<user id>`, fields
  `<address hmac>:n` and `<address hmac>:fp`, 24 h TTL, written only by `record_wrong`);
- locked (4th wrong try): field `<address hmac>` in `password_locks:<user id>`, value = password fingerprint,
  no TTL; over 100 entries the lock goes to `password_locks_overflow:<user id>` with a 30-day TTL;
- stale lock: the field's fingerprint differs from the current password's (the password changed), read as
  unlocked and deleted on the next check from that address.
- A right password clears this address's count. Unlock deletes all three keys.

(c) Cross-file claims:
- No lockout exists today. CONFIRMED (no `lock`/`attempt` state in `user.rb`, `passwords.rb`,
  `session_controller.rb`).
- A password change gives the stored hash a new salt. CONFIRMED (`go_secure-0.70/lib/go_secure.rb:61`), so the
  fingerprint changes on every reset, by any route, with no hook in the password code.
- A successful sign-in rehashes only an outdated hash (`passwords.rb:309-315`); a locked address never reaches
  the password test, so a rehash cannot be triggered from it (review item 8: a rehash from ANOTHER address
  unlocks; Low, accepted).
- Production Redis evicts only keys with a TTL (`volatile-lru`, checked 2026-12-28 in the part 1 log), so the
  lock hash is not evictable; counts and overflow locks are.
- `Throttling.client_key(req)` takes any request with `env` (`config/initializers/throttling.rb:58`), so the
  controllers pass `request` and get the same per-address key as Rack::Attack.
- `supervise` is held by the account itself, its supervisors except modeling-only links, and org managers
  (`user.rb:56,71,87`); valet sessions never hold it.

## Design (the revised design, with the second review's conditions resolved)

`PasswordAttempts.check(user, password, client_key, record: true)` returns a result: `ok`, `wrong` (with
`attempts_left`), `locked` or `rate_limited`. Order: per-account rate -> lock -> password -> record.

- B, per-candidate rate: `find_for_login(..., client_key:)` runs `check(record: false)` on every shared-email
  candidate, so the rate and the lock apply before each candidate's password is tested.
  One match -> that account (the caller's `check` then counts it); 2+ matches -> nothing counted, no account
  (decision A); no match -> a wrong try on every candidate that was tested; every candidate locked or
  rate-limited -> the first one, so the caller answers "locked" rather than "wrong password".
- D, cap: 100 lock entries per account in the non-evicting hash; beyond that, in the overflow hash (30-day TTL).
- F, atomic: counting, the fingerprint and the lock are one Lua script (`EVAL`).
- 7, Redis down: `Redis::BaseError` is rescued; the attempt is checked without counting and logged.
- Valet (modeling) sign-ins are not counted (a follow-up, as in the design).
- `/auth/google/link`, the COPPA endpoints and `transfer_eval` use `check` too. They keep their existing error
  answers (the Google link page also learns `account_locked`); only `/token` answers `account_locked` and
  `attempts_left`, and the OAuth form shows its existing "invalid username or password".
- 4, open (accepted, listed in the PR): an `account_locked` answer to an email shows the email belongs to a
  locked account. Existence is already visible (timing, "User name was changed").
- Unlock: `POST /api/v1/users/:user_id/unlock_sign_in`, `allowed?(user, 'supervise')`, AuditEvent
  `sign_in_unlocked` (no address). The user JSON tells supervisors `sign_in_locked`, and the profile shows an
  "Unlock sign-in" button to them when it is true.

Messages:
- locked: "Too many wrong passwords. Sign-in for this account is locked on this network. Reset the password, or
  ask someone who supervises this account to unlock it."
- one try left: "Invalid user name or password. One more wrong password will lock this account on this network."

## Tests and the mutation that must fail them

`spec/requests/password_lockout_spec.rb` (9 examples; 5 were red before any code, 4 green). Mutations to run
after the code: lock check skipped (locks examples go red); recording on every shared-email candidate even with
one match (the parent example goes red); unlock without clearing (supervisor example red).

## Progress

- 2026-12-29: worktree from develop; red specs copied; this log.
- Red specs added for the per-account limit, the 2+ match rule, unlock clearing counts and auditing, Redis down,
  the cap, the Google link, the COPPA resend and the profile flag (5 of the original 9 red; all new ones red).
- Backend built (`lib/password_attempts.rb`, the eight sites, unlock endpoint, `sign_in_locked`). 23/23 lockout
  examples. Mutations, each caught: lock check removed (8 red); wrong try recorded on every shared-email
  candidate with one match (1 red, the parent example); unlock keeping the counts (1 red); right passwords
  counted toward the account limit (1 red, the many-devices example).
- Related suites (session, users controller, user model, user JSON, throttling, requests): 1412 examples, 7
  failures. 5 were the local `vendor.js` artifact (pass after `rake extras:assert_js`); 2 were real (the
  per-account limit counted right passwords), fixed by Traci's decision above, specs unchanged.
- Frontend: sign-in and Google link messages (`utils/password_lockout.js`), the account-page notice and Unlock
  button for people who supervise the account. Targeted QUnit 25/25.
- Lint: template clean. JS gate: 32 grandfathered rows moved to their new lines (Traci approved, only the line
  field changed, checked against develop's copy); the other 19 "new" are `no-orphaned-action` read from the
  main checkout's templates in a worktree (develop's CI passes them).
- `en.json`: five new strings; other languages are for the translation issue (#1525).

## Review round 1 (2026-12-29, on 63369c226): senior-dev pass and adversary, both "ship with conditions"

Verified myself before acting: the parallel-request race (`check` read the lock, tested, then recorded), the
shared-email sibling case (a locked account's right password answered "wrong" and counted against the other
account), the Google link handler reading `xhr.responseJSON` where `persistence.ajax` rejects with
`{fakeXHR}` (`utils/extras.js:423`), and no lock cleanup on account deletion (`lib/flusher.rb`).

Fixed (commit 9b7d5f9d0, 7004d0ff0):
- Race: a try is reserved before the password is tested (`RESERVE` Lua) and settled after (`SETTLE`); a right
  password gives it back. Traci chose this knowing a classroom pressing Sign In on 5+ devices in the same
  instant may see "Too many requests" once. Spec: 12 parallel tries test exactly 4 passwords.
- Sibling: when no account opens and one is locked or busy, the answer is `account_locked`.
- The lock key now includes an unlock count (`password_unlocks:<user>`): unlock is one write; the profile flag is
  one read (`password_locked:<user>`); locks past the cap are separate expiring keys; stale locks are dropped
  at the cap; `Flusher.flush_user_completely` calls `PasswordAttempts.forget`.
- Google link reads the error from `fakeXHR` (the old "Password not accepted" never showed either).
- Specs for the OAuth form, renamed user name, parent-email form, transfer_eval, count reset after a password
  change, overflow locks, Flusher. Mutations of the race reservation, the sibling answer, the OAuth, renamed and
  transfer sites, the Google link and Flusher each went red.
- Related suites 1516 examples, 0 failures; targeted QUnit 10/10. The two re-shifted lint rows are two of the 32
  Traci approved (the Google link line), recomputed from develop's copy.

Open for Scot: does an HMAC of a sign-in address count as personal data under the privacy notice? It is kept
until the password changes, an unlock, or account deletion.

## Follow-ups (not in this PR)

- Valet (modeling) passwords and wrong 2FA codes are not counted here.
- The OAuth form (`views/session/oauth.html.erb`, untranslated) shows "invalid username or password" for a
  locked account; it has no other message.
- Sign-in by shared email gets no last-try warning (the 4th wrong try says "Invalid"; the next says locked).
- Item 4: an `account_locked` answer to an email shows it belongs to a locked account.
- Item 8 (Low): a rehash of an outdated password hash after a sign-in from another address unlocks.
