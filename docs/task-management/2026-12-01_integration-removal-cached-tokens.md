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

## Proposal

**Chosen:** in `disable_device`, set `disabled` and call `d.invalidate_keys!`, which clears the
cache entries and the device's keys, and saves. A removed integration's tokens stop at once and can
never validate again.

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
