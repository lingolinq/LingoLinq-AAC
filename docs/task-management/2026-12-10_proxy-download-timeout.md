# The image proxy's download has no time limit

Follow-up from the libcurl crash (`2026-11-29_libcurl-worker-crash.md`, PR #1514). Branch `traci/fix/proxy-download-timeout`.

## Diagnosis

- **CONFIRMED:** `search_controller.rb` `safe_proxy_request` builds its request with no options, and
  `SafeHttp.build_typhoeus_request` added no timeout. curl then waits up to 300 s to connect and has no limit after that.
- **CONFIRMED (logs):** on dev, 2026-12-08 02:10 to 02:25 UTC, 14 proxy requests ended as 504 at Cloud Run's 300 s limit. Rails
  logged `Rack::Timeout::RequestTimeoutException` at `request.run` after about 300,000 ms: rack-timeout's 15 s came due, but
  it raises in the Ruby thread, which is inside curl and cannot see it until curl returns.
- **What they waited on (CONFIRMED for the host, PLAUSIBLE for the mechanism):** 25 of that hour's 36 slow proxy requests (over 20 s) were
  dev fetching its own pictures (`dev.lingolinq.com` or a relative `/images/` path). Dev was one instance with three single-thread
  workers, so proxies could hold every worker while waiting for that same server to answer. Staging had one such request.

## Choices

- **14 s, total.** rack-timeout fails the web request at 15 s whatever happens, so a longer fetch cannot succeed today. Shorter would
  break working fetches: production had 14 that succeeded after 10.2 to 10.4 s on 2026-11-19. No separate connect limit, for the
  same reason (which part of those 10 s was connecting is not known).
- **In `SafeHttp.build_typhoeus_request`, as a default.** Its other caller (`obf_get_url_hardening.rb:23`) passes 10 s and keeps it.
- **504, not the proxy's usual 400.** A sync tries a picture or sound again after a 5xx, or when its own request times out, and
  gives up on a 4xx (`passing_failure`, `app/frontend/app/utils/sync_board_fallback.js`). Today these fetches end in one of the
  first two, so a 400 would have made a picture that is retried now fail for good.

## Tests

`spec/lib/safe_http_spec.rb` (the limit, and a caller's own) and `spec/controllers/api/search_controller_spec.rb` (a timeout part
way, no answer at all, and an unreachable server, which stays 400). Three fail without the change.

## Not covered

- A timeout while refetching a regenerated button set still answers 400 (`attempt_button_set_regenerate` rescues it). Very unlikely.
- The limit is per fetch. A redirect starts a new one; rack-timeout then ends the request when that fetch returns, so the worst case
  is about 29 s instead of no limit.
- The proxy fetching this app's own pictures over the network. The limit bounds the wait; it does not remove the cause.
