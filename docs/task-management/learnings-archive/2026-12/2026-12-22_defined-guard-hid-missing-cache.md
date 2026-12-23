**A `defined?(SomeConstant)` guard around a cache can hide a missing dependency forever.**
The OpenSymbols v2 token cache checked `defined?(RedisAccess)`, a constant nothing in the app
defines, so it silently never cached and every symbol search requested a new token first. Call
the app's real client (`RedisInit.default`) and handle "not configured" (nil) and "failing"
(`Redis::BaseError`) explicitly. Once a token is cached, clear it on every "token rejected"
answer: OpenSymbols sends 401 for an expired token but 400 with `invalid_token` for a revoked one.
See `lib/open_symbols.rb` (`token_rejected?`).
