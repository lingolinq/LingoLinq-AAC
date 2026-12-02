# 2026-12-01: a removed integration keeps working while its token is cached

Found while reviewing the inactivity proposal for #1282 (2026-11-30); confirmed by a reproduction
on develop at 1517debdf.

## Fact sheet

**(a) Where is the decision READ?**
- CONFIRMED: every API request authenticates through `Device.check_token`
  (`app/controllers/application_controller.rb:169`, its only caller).
- CONFIRMED: on a cache hit (`user_token/<token>` in Redis, `app/models/device.rb:359-366`), the
  user, device and scopes come from the cache. The device row is not read, so `disabled?` and its
  `['none']` scopes (`device.rb:151`) are never seen. Each hit extends the entry by 12 hours
  (`:431-433`).
- CONFIRMED: on a cache miss, `valid_token?` returns false for a disabled device (`device.rb:449`),
  so the request fails.

**(b) Every way a device is disabled**
- CONFIRMED: one writer only, `UserIntegration#disable_device` (`app/models/user_integration.rb:240-246`),
  run by `after_destroy` (`:15`). It sets `settings['disabled'] = true` and saves. It does not
  clear the cached tokens. (`git grep` for writers of `settings['disabled']`; the
  `organization.rb` hits are activation settings, not devices.)
- CONFIRMED: integrations are destroyed by the user (`api/integrations#destroy`,
  `app/controllers/api/integrations_controller.rb:70`) and by a webhook (`app/models/webhook.rb:293`).

**(c) Claims about other code**
- CONFIRMED: `Device#invalidate_cached_keys` deletes only the Redis entries; `invalidate_keys!`
  also empties `settings['keys']` and saves (`device.rb:288-300`).
- CONFIRMED: the repo's stated rule (`app/models/user.rb:924-931`, `:1297-1309`): where access is
  being withdrawn, use `invalidate_keys!`; the cache-only form is for refreshing permissions
  without signing out.

## Red test

`spec/models/user_integration_spec.rb`, "should stop the integration's token working once the
integration is removed, even if it was cached":
1. The integration's device gets a token, checked once, so it is cached.
2. The integration is destroyed.
3. The test expects the next `check_token` to return no user and an error, and the cache entry to
   be gone.

On develop it fails: the user is still returned.

## Proposal (as first written)

**Chosen (first draft, superseded below):** in `disable_device`, set `disabled` and call
`d.invalidate_keys!`, which clears the cache entries and the device's keys, and saves.

**Rejected:**
- `invalidate_cached_keys` only: this also closes the hole, because the next check misses the cache
  and `valid_token?` rejects the disabled device. But it leaves the tokens in `settings['keys']`,
  against the repo's rule for withdrawn access.
- Reading the device on every cache hit: it defeats the cache, putting a database read on every
  request.

**Risks:**
- None for other devices: only the removed integration's device is touched.
- `invalidate_keys!` saves the device, so `disable_device` saves once instead of twice.

**Questions not resolved:** none blocking. The wider gap, that a cache hit never re-checks
organization idle timeouts or a token's lifetime, is separate and not changed here.

**Mutation that must fail the test:** remove the `invalidate_keys!` call, or use
`invalidate_cached_keys` (the test also asserts the keys are gone).

## After the adversary review of the proposal (2026-12-01)

Two findings, both checked in the code:
- **A request already in flight could put the token back in the cache.** Fixed by using
  `Device#revoke_all_tokens!` (`device.rb:117`) instead of `invalidate_keys!`. It writes a revoked
  marker that `check_token` reads first (`device.rb:356`); the marker lasts the token's lifetime,
  5 years for integration tokens. It also deletes the cache entry and drops each key. The
  "can never validate again" wording above was too strong for `invalidate_keys!` alone. (A request
  in flight can still cache the token again; the marker makes `check_token` refuse it.)
- **The delete response minted a new token.** `integrations#destroy` renders the integration
  after destroying it, and for a custom integration `JsonApi::Integration` calls `device.tokens`,
  which mints a key when there are none (`device.rb:484-486`). On develop the response already
  returned the integration's live access token. The renderer now skips tokens for a destroyed
  record.

The reviewer also said the order (save `disabled`, then revoke) is required because
`revoke_token!` reloads the row under a lock. A mutant with the order swapped still passes every
spec: the flag survives the reload. Kept as a precaution and commented as such.

## Tests

- Red first: the model test (the cached token still returned the user) and the controller test
  (the delete response returned `access_token`) both failed on develop.
- Mutants:
  - revoke removed: 2 failures;
  - `invalidate_cached_keys` instead: 2 failures;
  - JSON guard removed: 1 failure;
  - save and revoke swapped: equivalent (see above).
- Affected files (user integration, integrations controller, device, integration JSON,
  webhook): 232 examples, 0 failures.

## Dual review of the final diff (2026-12-01)

- Senior-dev pass: approve with comments, nothing to fix before merge.
- Adversary pass: ship with one condition, to pin the revoked marker in a test. Done: the model
  spec asserts `revoked_token/<token>` exists, and swapping in `invalidate_keys!` now fails it.
- The comment saying a request in flight "cannot re-cache" the token was corrected: it can, and
  the marker makes `check_token` refuse it.

## Follow-ups (not changed here)

- If Redis refuses the marker (out of memory, or `STOP_CACHING`), `revoke_token!` only logs it
  (`device.rb:251`, `Permissions.setex` without `required`). Making it required is shared with the
  2FA sign-out, so it is its own change.
- `generate_from_refresh_token!` saves the device without a lock, so a refresh already in progress
  could write back settings without `disabled`. This predates the PR.
- If the destroy rolls back after the markers are written (a webhook or Redis error), the
  integration comes back with revoked tokens. That fails closed; the owner deletes it again.


Deleting a developer-key (OAuth) device from the device list only hides it
(`users_controller.rb:503-509`), so its tokens keep working. That has a different root cause and
needs its own PR.
