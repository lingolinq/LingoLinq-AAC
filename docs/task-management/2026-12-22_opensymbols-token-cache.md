# 2026-12-22: the OpenSymbols v2 token is never cached

Branch: `traci/fix/opensymbols-token-cache`

## Finding (found while fixing #1607 in #1633; adversarially reviewed 2026-12-22)

- `lib/open_symbols.rb` `get_cached_token`, `cache_token` and `clear_token_cache` guard on
  `defined?(RedisAccess) && RedisAccess.redis`. Nothing the app loads defines `RedisAccess`: the only
  definition is a stub in the standalone script `test_opensymbols_integration.rb`, and no gem in the
  bundle defines it. So `access_token` calls `generate_new_token` every time.
- Production sets `OPENSYMBOLS_SECRET` (`.github/workflows/deploy-cloudrun.yml:397`), so the v2 path
  is live there.
- The hot path is symbol search: `app/controllers/api/search_controller.rb:45` ->
  `Uploader.find_images` -> `OpenSymbols.find_images_result` -> `search_result` -> `access_token`.
  Every search makes a token POST (10 s timeout) before the search GET. The create-board wizard sends
  several searches at once. `Board#process_suggested_symbols`, `Uploader.default_images`,
  `ButtonImage` and `LibraryCache` pay the same cost.
- A token request that fails (timeout, 429) returns `:auth`, which the search endpoint reports as a
  503.
- Not a correctness bug: OpenSymbols allows a new token per request (opensymbols.org/api, checked
  2026-12-22 by the reviewer). It is extra latency, double the requests against OpenSymbols'
  throttling, and an avoidable failure point. Severity Medium.

## Fix design

- Use the app's existing Redis client, `RedisInit.default` (cleared before every spec example by
  `spec/spec_helper.rb`), through `get` / `setex` / `del`.
- Skip the cache when `RedisInit.default` is nil, and treat any `Redis::BaseError` as a miss, so
  search never fails because of the cache. The token read sits outside the search methods' error
  handling (`search_result`, `search_many`), so an unrescued Redis error there would turn into a 500.
- No new `ENV` reads (the token specs stub `ENV#[]` for `OPENSYMBOLS_SECRET` only).
- The cached value is only the token and its expiry, never the secret. The token is the same for
  every user (premium libraries are gated on our side via `protected_source`), so a shared cache is
  safe.
- Expiry arithmetic unchanged.
- Out of scope: `lib/purchasing2.rb:127` also calls `RedisAccess`, but nothing calls that code.

## Adversarial review of the fix (2026-12-22) and what changed

- Medium, fixed: OpenSymbols answers a no-longer-valid token with HTTP 400 and
  `{"invalid_token":true}` (checked against the live API with a made-up token, 2026-12-22), and the
  retry paths cleared the cache only on 401. With a working cache, a rejected token would have been
  served for up to 40 minutes. `token_rejected?` now covers both, in `search_result`,
  `classify_search_response` (so `search_many` retries too) and `fetch_defaults_bulk`.
- Low, fixed: `test_opensymbols_integration.rb` stubbed the old `RedisAccess`; it now stubs
  `RedisInit.default` as nil and requires `redis`. Checked outside Rails with a faked token request.
- Low, fixed: the expiry check and the 3000 s lifetime are now pinned by specs.
- Confirmed by the review: `Redis::BaseError` covers redis 5.4.1 / redis-client 0.27 connection and
  timeout errors; Redis::Namespace supports get/setex/del/ping; no key collisions; no existing spec
  relied on a fresh token per call; no existing test changed.

## Verified

- Red first: the reuse and stored-value specs failed before the cache fix; the three 400
  invalid-token retry specs failed before `token_rejected?`.
- `spec/lib/open_symbols_spec.rb`: 43 examples, 0 failures (two more pin the non-JSON and blank 400 case in Hydra, which fail with the `rescue` removed).
- Mutants caught: no read rescue, no nil guard, no clear rescue, and "every 400 is a rejected token"
  each fail exactly one spec.

## Follow-up (not in this PR)

- `test_opensymbols_integration.rb` prints the first 11 characters of the secret.
