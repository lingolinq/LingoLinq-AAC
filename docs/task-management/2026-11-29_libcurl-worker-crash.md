# Puma workers crash in libcurl on dev and staging

Found while diagnosing the 503s Scot saw on dev during the #1399 click-test (PR #1404 section 2). Separate PR
(Traci, 2026-11-29). Branch `traci/fix/libcurl-worker-crash`, worktree `~/LingoLinq-AAC-curl-crash`.

## Status

Diagnosis in progress. No code changed.

## Evidence (CONFIRMED from logs, read-only)

- Native crash in a Puma worker: `ethon-0.15.0/lib/ethon/easy/operations.rb:30: [BUG] Bus Error` or
  `Segmentation fault`. C backtrace: `curl_easy_perform` -> `curl_multi_perform` -> three stripped libcurl
  frames -> fault (`libcurl.so.4`). Every request in flight on the worker is dropped; Cloud Run answers 503
  ("the HTTP response was malformed or connection to the instance had an error").
- `lingolinq-nonprod`: 60+ crashes on `lingolinq-web-dev` and `lingolinq-web-staging`, 2026-11-15 to 2026-11-30.
  None earlier in the ~30-day retention window.
- Ruby frames above Typhoeus (count over the crash dumps since 11-15): `models/concerns/extra_data.rb:253` (29,
  `Typhoeus.get` of a signed S3 URL), `models/board.rb:246`, `api/button_sets_controller.rb:23/53/57`,
  `board_downstream_button_set.rb:32/77/95`, `open_symbols.rb:334` (6, token POST), `word_data.rb:1158`. Plain
  `Typhoeus.get`/`post` calls, many call sites.
- `lingolinq-prod`: no crashes since 2026-11-01, with at least 5000 buttonset/tree/symbol-search requests in the week
  before 11-29. But production ran older code until release #1395 deployed it at 2026-11-30 00:13 UTC. Since then
  (about 5 hours): no crashes, no 503s.
- Revision config differences, staging-00048 vs prod-00048 (same-day releases): `maxScale` 1 (staging; dev also
  runs one instance) vs 20 (prod); prod sets `UPLOADS_S3_CDN` (CloudFront), nonprod signs direct S3 URLs. Same
  cpu (1), memory (2Gi), containerConcurrency (80), `WEB_CONCURRENCY` (2 on dev), threads 5.
- Dev crashes began on `lingolinq-web-dev-00384` (2026-11-15 00:46 UTC), which differs from the previous
  revision only by `OFFLINE_APP_SHELL=on` (same image). Staging revision 00048 crashed with the shell OFF
  (11-20, 11-23), so the flag is not the cause; the shell's extra board traffic may raise the rate.

## Ruled out

- libcurl signal-based timeouts: Typhoeus sets `nosignal: true` by default (`typhoeus/easy_factory.rb:103`).
- Easy handles shared between threads or across fork: `Typhoeus::Pool` is mutex-guarded and clears on a pid
  change (`typhoeus/pool.rb`).
- HTTP from the Puma master before fork: nothing in `config/puma.rb` or the initializers runs Typhoeus at boot.
- Global `Typhoeus::Hydra` shared between threads: both Hydra users build a new one per call
  (`lib/obf_lingolinq_patch.rb:349`, `lib/open_symbols.rb:194`).
- Puma 7.2.2 (#1318): reached dev after the first crash. Sanitize 7.0.2 (#1315): lockfile changed only a
  nokogiri constraint.
- `write_freeze.rb:119` in the crash stack: it is the Rack middleware frame the request passed through.

## Leads

- Ethon 0.15.0 on Ruby 3.4: [Ruby bug #20976](https://bugs.ruby-lang.org/issues/20976) "ethon 0.15.0 began to
  segfault" on Ruby 3.4.0dev, closed as a third-party issue (ethon's use of ffi; reproduced only under
  `GC.stress`). Ethon 0.19.0 releases the GVL around `curl_multi_perform` and documents thread, callback, signal
  and fork safety ([CHANGELOG](https://github.com/typhoeus/ethon/blob/master/CHANGELOG.md)). No changelog entry
  names this crash. Upgrading needs Typhoeus 1.8.0 (`ethon >= 0.19.2, < 0.20`); Typhoeus 1.5.0 pins
  `ethon < 0.16.0`.
- `lib/safe_http.rb` `build_resolve_slist` hands a curl slist to `FFI::AutoPointer` (freed on GC). Not shown to be
  involved: libcurl reads CURLOPT_RESOLVE at transfer start, and the slist is referenced by the request options
  for the whole call.

## Local reproduction attempt (2026-11-29): no crash

Separate gem sets in the session scratchpad (not the app): Ruby 3.4.4, FFI 1.17.3, local libcurl 8.5.0, 10
threads x 400 `Typhoeus.get` to a local WEBrick server, with a background thread running `GC.start` or
`GC.compact` every millisecond. Typhoeus 1.5.0 / Ethon 0.15.0 and Typhoeus 1.8.0 / Ethon 0.19.2 both finished
4000/4000 with no crash. `GC.stress = true` was too slow to finish. The deployed image's libcurl (Debian, from
`ruby:3.4.4-slim`) differs from the local 8.5.0, so this does not rule the lead in or out.

## Real-image reproduction attempt (2026-11-30, Traci chose option A): no crash

One-off Cloud Run jobs in `lingolinq-nonprod` on dev's image (`web@sha256:fe198d27...`, the crashing build), 1 CPU,
2 GiB, no secrets, no DB, no Rails. Script: a self-signed local HTTPS server, 10 threads of `Typhoeus.get` for 5
minutes with a thread running `GC.start`/`GC.compact` every 2 ms, then the same in 2 forked children. Jobs deleted
afterwards.
- Image libraries: `libcurl/7.88.1 OpenSSL/3.0.22`, Ruby 3.4.4.
- Typhoeus 1.5.0 / Ethon 0.15.0 (the image's own gems): threaded phase 44,779 requests, 0 failures, no crash. The
  forked children hung (no output, cancelled after 25 min).
- Typhoeus 1.8.0 / Ethon 0.19.2 (installed in the job): threaded phase 56,094 requests, 0 failures. The forked
  children raised `Ethon::Errors::ForkSafety`: "Ethon cannot use libcurl initialized before a fork".
- The fork phase is NOT the server's situation: the script made a request before forking, so libcurl was
  initialized in the parent. The app does not do that: after boot plus `eager_load!`, `Ethon::Curl` is not
  initialized and the Typhoeus pool is empty (checked locally with `rails runner`), so under Puma
  `preload_app!` each worker initializes libcurl after the fork.
- Conclusion: threads + GC pressure + TLS on the real image and libcurl do not reproduce it in 5 minutes. The Ethon
  upgrade is still not supported by evidence.

## Real code paths in the real image (2026-11-30, Traci chose option A): no crash

One-off Cloud Run job `curl-crash-real-paths` in `lingolinq-nonprod` (deleted afterwards) on staging-00052's image
(`web@sha256:3cd6c176...`, which crashed 4 times on 2026-11-30 04:49-04:53 UTC), with lingolinq-web-dev's own env,
service account, Cloud SQL and VPC, 1 CPU, 2 GiB. `rails runner` (audited: `USER_KEY` set to Traci's work address, her
choice), shaped like Puma: app booted and eager-loaded in the parent (`Ethon::Curl` not initialized before fork,
checked), then 2 forked workers that reconnect DB and Redis as `on_worker_boot` does, 5 threads each, for 30 minutes.
Each thread loaded a random one of 87 real button sets with remote data and called the real
`BoardDownstreamButtonSet#assert_extra_data` (extra_data.rb:253, `Typhoeus.get` of a signed S3 URL, timeout 3); one
thread per worker sent the OpenSymbols token POST (open_symbols.rb:334) once a minute. Counts only were printed.
- Result: 14,102 real S3 fetches (14,211 attempts, 109 returned no data), 60 token POSTs (all 200), both workers exited
  0, no `[BUG]`. Prod still had no crashes (checked the same morning).
- So neither the real call sites nor real TLS to S3 and OpenSymbols reproduce it at about 8 fetches a second. What the
  job did not have: Puma itself, concurrent web requests of every other kind, the service's long uptime and memory
  growth, and the Cloud Run request path.

## All crashes since 11-15 (read-only logs, re-read 2026-12-04)

`gcloud logging read 'textPayload:"[BUG]" AND timestamp>="2026-11-15"'` in both projects:
- **66 crashes, all on dev (51) and staging (15). Production: 0.** First 2026-11-15 05:26 (dev-00384), latest
  2026-12-03 19:43 (staging-00054). Still happening after 11-30: dev 2 on 12-02, staging 1 on 12-03.
- Every one at `ethon-0.15.0/lib/ethon/easy/operations.rb:30`: 45 Segmentation fault, 21 Bus Error.
- By the Ruby backtrace lines logged with each dump (matched by revision, within 3 s): **60 in
  `app/models/concerns/extra_data.rb:253`** (the signed S3 GET of stored button data) and 6 in `lib/open_symbols.rb:334`
  (the OpenSymbols token POST).
- By day, dev: 11-15 2, 11-16 4, 11-17 2, 11-18 2, 11-21 1, **11-23 18**, 11-24 1, 11-25 6, 11-26 2, 11-27 1, 11-28 3,
  11-29 7, 12-02 2. Staging: 11-20 3, 11-23 1, 11-25 3, 11-27 2, 11-29 1, 11-30 4, 12-03 1. Busy QA days have the most
  crashes, which looks load-related (PLAUSIBLE).
- Spread over 18 revisions (14 dev, 4 staging): not one bad deploy.
- Config, all three services: `REMOTE_EXTRA_DATA=1`, `WEB_CONCURRENCY=2`, no `MAX_THREADS` (so 5 threads).
  `UPLOADS_S3_CDN` is set only on production, but it does not affect this call: `Uploader.signed_internal_url` signs the
  direct S3 URL in every environment (`lib/uploader.rb`). So production runs the same fetch, with the same workers and
  threads. Remaining differences: traffic (dev/staging are one instance, `maxScale` 1, with QA load; production scales
  1-20 and has little real traffic), and which commit is deployed.
- Reading: production's zero is weak evidence. It may simply not see enough concurrent load on one instance.

## Next steps (need decisions)

1. Reproduce in the real image: build it locally (Docker is not installed here) or run the stress script as a
   one-off Cloud Run job in `lingolinq-nonprod`.
2. Or test the thread hypothesis on dev with a config change (for example one thread per worker, more workers)
   and watch the crash rate for a day. Infra change: dual review.
3. Only with evidence from 1 or 2: upgrade Typhoeus/Ethon, or another fix.
