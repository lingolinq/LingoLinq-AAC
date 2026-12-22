# Puma workers crash in libcurl on dev and staging

Found while diagnosing the 503s Scot saw on dev during the #1399 click-test (PR #1404 section 2). Separate PR
(Traci, 2026-11-29). Branch `traci/fix/libcurl-worker-crash`, worktree `~/LingoLinq-AAC-curl-crash`.

## Status

Root cause found and reproduced 2026-12-10 (last section). The fix is in `lib/safe_http.rb`, on branch
`traci/fix/pinned-request-url-crash`. The thread test (option B) ended early and inconclusive; the Typhoeus/Ethon upgrade
(option C) is not needed for this crash. Earlier sections are kept as the record of what was tried.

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
- Dev crashes began on `lingolinq-web-dev-00384` (first crash 2026-11-15 05:26 UTC, re-read 12-04; an earlier "00:46" here was not the crash time), which differs from the previous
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

## 2026-12-04: Traci chose option B (dev-only thread test). Fix proposal

Option B: run dev's Puma with one thread per worker and watch the crash rate. This is infra/deploy config, so
`/fix-proposal` applies and the PR gets dual review. Nothing is pushed and no GitHub variable is set without Traci's OK.

### Fact sheet

`deploy-cloudrun.yml` line numbers in this section are at develop 298e87e53, before this change.

- **(a) Where the values are read.** Puma reads them once at boot: `workers Integer(ENV['WEB_CONCURRENCY'] || ...)` and
  `threads_count = Integer(ENV['MAX_THREADS'] || 5)` (`config/puma.rb:2-3`). The container runs
  `bundle exec puma -C config/puma.rb` (`Dockerfile:123`); `bin/docker-entrypoint` only `exec "$@"` (`:17`) and passes
  no `-w`/`-t`. CONFIRMED.
- **Other readers.** `config/unicorn.rb:1` (unused by the image, CONFIRMED by the CMD above). `config/database.yml:56,63`
  reads `RAILS_MAX_THREADS`, a different name, so the DB pool stays 5 per worker; pools connect lazily, so 3 single-thread
  workers hold fewer live connections than 2 x 5 threads today (PLAUSIBLE, not load-bearing). The worker pool runs
  `bin/docker-worker-entrypoint` (Resque), which reads neither. CONFIRMED by `git grep` on origin/develop.
- **(b) Every shape the deployed values can hold, and their writer.** One writer: `deploy-cloudrun.yml`.
  `WEB_CONCURRENCY=2` is a literal in `APP_ENV_VARS_STATIC` (`:457`), the same for all environments; `MAX_THREADS` is
  never set (so 5). The web deploy (`:999`), worker pool (`:1262`) and scheduler Job (`:1290`) all use `APP_ENV_VARS`
  with `--set-env-vars`, which replaces the whole env set, so a hand edit on the service lasts only until the next
  deploy. Dev deploys on every develop merge and does not deploy the worker pool or scheduler (`DEPLOY_WORKER`).
  CONFIRMED.
- **(c) Cross-file claims.** `vars.APP_*` falls back to a repository-level variable when the environment has none
  (stated in the workflow's own SES comment, `:744-747`; GitHub behaviour). So a variable set at repository scope would
  reach production. CONFIRMED in the file; GitHub behaviour ASSUMED from docs, and it is why the guard below exists.
- **Live state (read-only, 12-04).**
  - Memory, p99 per revision per day: a fresh dev revision uses about 15% of 2 GiB (2 workers); long-lived revisions
    reach 47-89% (dev-00482/00484 hit 0.89 on 11-30; staging-00052 0.86). No "Memory limit exceeded" log line in either
    project since 11-15.
  - Dev's daily p99 peak in-flight requests: 3 to 63 over 14 days (40-63 on busy days), already well above today's
    10 Puma slots, so requests queue at peaks now.

### Candidate fixes

1. **(Recommended) Per-environment pass-through in the shared env build.** Add `APP_WEB_CONCURRENCY` and
   `APP_MAX_THREADS`, read like `APP_OFFLINE_APP_SHELL` (`:660`, `:718`, `:743`). Move `WEB_CONCURRENCY=2` out of
   `APP_ENV_VARS_STATIC` and append `WEB_CONCURRENCY=${V_WEB_CONCURRENCY:-2}`; append `MAX_THREADS` only when set.
   Shape check: digits only, 1 to 16; anything else fails the deploy before it starts. Refuse either variable in
   `production` (same pattern as `APP_SES_EVENTS_QUEUE_URL`, `:744-753`), because a repository-scope value would
   otherwise change production's capacity; lifting that is a deliberate later edit. With neither variable set the
   composed env is byte-identical to today's except for the order of one entry.
2. **Web-deploy-only override.** Build a separate `WEB_ENV_VARS` used only by the web deploy at `:999`. Narrower, but
   it adds a second env list for no gain: the Resque worker and the rake scheduler never read these names (fact (a)).
   Rejected.
3. **Simplest considered: edit the dev service by hand** (`gcloud run services update --update-env-vars`). No PR, but
   the next develop merge wipes it (fact (b)), so the test would silently end mid-run. Rejected.

**Values to set on dev only:** `APP_WEB_CONCURRENCY=3`, `APP_MAX_THREADS=1`.

### Risks

- **Memory.** Three worker processes instead of two on 2 GiB. Today's two-worker peak is 89%. One thread per worker
  should lower each worker's peak (fewer concurrent large responses in one heap), but that is not measured. Stop rule:
  if dev logs a memory-limit kill, or p99 memory passes 90%, drop to `APP_WEB_CONCURRENCY=2` (two single-thread
  workers). A memory kill shows as its own log line, not `[BUG]`, so it cannot be mistaken for the crash.
- **Speed on busy QA days.** 3 request slots instead of 10. On 1 CPU, Ruby already runs one thread at a time per
  process, so the loss is the overlap of waiting time (S3, database). Expect slower pages at QA peaks on dev only.
  Staging and production are unchanged.
- **What a clean result proves.** If the crashes stop, the cause is several threads in one process using curl, OR the
  lower memory pressure per process that comes with it. The fix in both cases is the Ethon 0.19 upgrade (option C) or
  keeping single threads, so the ambiguity does not change the next step.
- **Reading the rate.** Dev had zero crashes on 7 of the 20 days since 11-15, and crashes cluster on busy days. So the
  window is counted in busy days, not calendar days: compare only days whose peak in-flight requests reach 30 or more.
  (Superseded in review round 2: fewer slots inflate the in-flight count, so the rate is measured per request instead.)
  At least 3 such days with no crash before calling it.

### Unresolved

- The right worker count, until the first busy day's memory reading.
- Whether QA will notice the slowdown enough to skew normal usage.

### Test

Correction (review round 2): this was wrong. `spec/config/deploy_cloudrun_offline_shell_env_spec.rb` runs this exact
step with a stub `gcloud`, and CI runs it with the rest of RSpec. The committed test is now there; see "Review round 2".
As first planned, two checks:
1. **Before the push (red first):** run the step's composition block locally with stub inputs, four cases: neither
   variable set (expect `WEB_CONCURRENCY=2`, no `MAX_THREADS`); dev values (expect `WEB_CONCURRENCY=3,MAX_THREADS=1`);
   `1,FOO=x` and `0` (expect refusal); either variable with `ENV_NAME=production` (expect refusal). Run it against the
   current workflow first: case 2 must fail there. Mutation: delete the `MAX_THREADS` append line, and case 2 must go
   red.
2. **After deploy:** read the dev revision's env (`gcloud run services describe`) for `WEB_CONCURRENCY=3`,
   `MAX_THREADS=1`, and Puma's boot log for 3 workers with 1 thread; read staging's next revision to confirm
   `WEB_CONCURRENCY=2` and no `MAX_THREADS`.

### Implemented (2026-12-04)

Traci OK'd the proposal and 3 workers x 1 thread. `deploy-cloudrun.yml`: `WEB_CONCURRENCY=2` moved out of
`APP_ENV_VARS_STATIC` into the env build as `WEB_CONCURRENCY=${V_WEB_CONCURRENCY:-2}`; `MAX_THREADS` appended only
when `APP_MAX_THREADS` is set; both must be 1-16 and are refused in production (narrowed to "refused everywhere but
dev" in review round 1).

Test: the "Assemble APP_ENV_VARS" step's `run:` block, pulled out of the YAML and run locally with `gcloud` stubbed.
- Red, on the workflow before the change: dev values gave `WEB_CONCURRENCY=2` and no `MAX_THREADS`; comma, `0` and
  production values were accepted (ignored).
- Green: unset -> `WEB_CONCURRENCY=2` only; dev values -> `WEB_CONCURRENCY=3`, `MAX_THREADS=1`; `1,FOO=x`, `0`, `17`
  -> refused; `APP_MAX_THREADS` in production -> refused; production with neither set -> `WEB_CONCURRENCY=2`.
- With neither variable set, staging-shaped inputs give the same env list (sorted) before and after the change.
- Mutation: removing the `MAX_THREADS` append line makes the dev case lose `MAX_THREADS=1`.

Remaining: dual review (`/review-pr` with the PII preflight, `/adversary-review`), `/pr-preflight`, Traci's OK to push
and open the PR, then an admin sets `APP_WEB_CONCURRENCY=3` and `APP_MAX_THREADS=1` on the GitHub dev environment only,
then the post-deploy readback and the daily crash count. Stopped here under Rule #0.13: the local harness needed three
attempts (quoting, a missing stub, a mutation pattern that did not match), all harness errors, none in the change.

### Review round 1 (`/review-pr`, fresh agent, diff only; Approve with comments)

`REVIEWED=range 298e87e53f807c06e58fb7866ce1cebc05bd0fc1 (298e87e53f807c06e58fb7866ce1cebc05bd0fc1) ... HEAD (734c9045e337fe9351903ed0977e7d95788789d5) in /home/tracid/LingoLinq-AAC-curl-crash`

Each finding re-checked at file:line before acting:
- **Medium, applied:** the guard refused only production, so a repository-scope value would silently change staging.
  Now refused in every environment but `dev` (`env_name` is `production`, `staging` or `dev`, `deploy-cloudrun.yml:281-283`).
- **Low, not real:** "other readers of `APP_ENV_VARS_STATIC`": its only reader is the env build (`:737`).
- **Low, not real:** "`ENV_NAME` may be unset": it is job-level env (`:325`).
- **Low, not applied:** `[ -n ... ] && ...` under `set -e`: the same form every optional append in the step uses.
- **Low, applied:** the Status line said "No code changed"; updated, and the early counts marked superseded.

Re-run after the change: the 7 earlier cases plus whitespace and newline values (refused), a staging value (refused),
staging and production with nothing set (`WEB_CONCURRENCY=2` only). Mutant: the old production-only guard lets the
staging value through. Staging-shaped inputs with nothing set still give the same env list as develop.

### Review round 2 (`/adversary-review`, Ship with conditions; no Critical or High)

`REVIEWED=range 298e87e53f807c06e58fb7866ce1cebc05bd0fc1 (298e87e53f807c06e58fb7866ce1cebc05bd0fc1) ... HEAD (70b503032a619ea1acb8f463924e859230f96ae2) in /home/tracid/LingoLinq-AAC-curl-crash`

Each finding re-checked before acting:
- **Medium, applied: the change had no committed test, and this log wrongly said no harness existed.**
  `spec/config/deploy_cloudrun_offline_shell_env_spec.rb` already runs the assemble step. It now has a
  "Puma sizing variables (dev only)" block: unset or blank in dev, staging and production gives exactly
  `WEB_CONCURRENCY=2` and no `MAX_THREADS`; dev values pass; either value is refused in staging and production;
  `0`, `17`, `03`, `1,X=1`, `1 `, a newline and `two` are refused. The helper gained an optional `extra:` hash (default
  empty), so the existing examples run unchanged. Results: 12 examples, 0 failures. Red: on develop's workflow, 5 of the
  new examples fail; with the old production-only guard, the staging/production refusal fails; with the `MAX_THREADS`
  append removed, the dev example fails. The 7 existing examples pass in every run.
- **Medium, applied: the busy-day rule is skewed by the change it measures.** CONFIRMED by reasoning: with 3 slots
  instead of 10, requests wait longer, so the same traffic shows a higher in-flight peak. The rule is replaced (below).
- **Medium, applied: the stop rule named no working rollback.** CONFIRMED: the workflow leaves traffic pinned to a named
  revision after every deploy (`deploy-cloudrun.yml:1183-1186`), so a hand `gcloud run services update` makes a revision
  that serves 0%. Rollback written out below.

### How the result is read (replaces the busy-day rule)

- **Measure crashes per request, not per day.** Before the dev variables are set, compute dev's baseline: `[BUG]` crashes
  divided by dev's request count (`run.googleapis.com/request_count`) over 11-15 to the start date. During the test, the
  same ratio on dev.
- **Staging is the control.** It keeps 2 workers x 5 threads. Its crash rate per request over the same window shows
  whether the crash is still occurring on the old settings while dev runs the new ones.
- **Call it** (superseded in review round 4: the Poisson figure ignores clustering) only when dev has served enough requests that the baseline rate predicts at least 5 crashes and has had
  none. Under a Poisson model, 0 observed when 5 are expected happens by chance less than 1% of the time.
  If staging also shows none in the window, the result is inconclusive (the crash may simply be quiet), not "fixed".

### Rollback (memory stop rule, or any other reason)

Trigger: a dev memory-limit kill in the logs, or dev p99 memory above 90%. Checked daily together with the crash count.
1. An admin changes `APP_WEB_CONCURRENCY` on the GitHub **dev** environment (to `2` for the smaller step, or deletes
   both variables to undo the test).
2. Redeploy dev: run the "Deploy to Cloud Run" workflow (`workflow_dispatch`) on `develop`. This deploys develop's
   current head, including any pending migrations against the shared nonprod database, the same as any develop merge.
Do not use `gcloud run services update` on the service: the revision it makes gets no traffic.

### Pushed and PR opened (2026-12-04)

PR #1476 against develop, after merging develop (no overlap with this change). CI green at e3a8e92, including RSpec.
The Codex connector reviewed e3a8e92: completed, no findings. Locally, `spec/config/` shows 6 failures in
`deploy_cloudrun_migrate_env_spec.rb` from `jq: command not found`; the same 6 fail on develop's unmodified workflow,
and CI (which has `jq`) passes them.

### Review round 3 (`/review-pr` on the PR, fresh agent, diff only; Approve with comments)

Reason for a third round: Traci asked for it (2026-12-04). Rounds 1 and 2 read earlier heads, before the spec, the log
changes and the develop merge; only the Codex connector had read the final head.

`REVIEWED=PR lingolinq/LingoLinq-AAC#1476 at e3a8e92e1ffd05201fe5b150b68d74f9d2c1a33f`

No Critical, High or Medium. Lows, each re-checked:
- Applied: the `1[0-6]` branch was untested. Added an example where 10 and 16 are accepted.
- Applied: refusal examples did not say which error fired. They now match "set it in the dev environment only" and
  "must be a whole number from 1 to 16".
- Applied: no case for only the thread count set. Added: dev with `APP_MAX_THREADS=1` alone gives `WEB_CONCURRENCY=2`
  and `MAX_THREADS=1`.
- Applied: the "unset" case could inherit `V_*` from the runner, since `Open3.capture2e(env, ...)` keeps the parent env
  (spec `:41`). It now passes `nil`, which unsets them in the child.
- Applied: stale Status line.
- Noted for reading the result, corrected after checking: with 3 Puma slots under Cloud Run concurrency 80, requests
  queue inside Puma at peaks. Dev has no liveness probe, only a TCP startup probe at boot (read 12-04), so queuing
  cannot restart the container. The risk is the 300 s request timeout: watch dev's daily 504 count alongside `[BUG]`.
- Round-3 follow-up: the first fix for the inherited-variable finding was only per example. With `V_WEB_CONCURRENCY` and
  `V_MAX_THREADS` set where the suite runs, 5 examples failed (the 4 offline-shell and email-events examples, and one
  refusal example). The helper now unsets both for every example; 14 pass with and without them set where the suite
  runs. CI sets neither (`ci.yml`).

Results: 14 examples, 0 failures. Red: with the pattern narrowed to `[1-9]`, the 10/16 example fails; with the default
changed to 3, the unset and thread-only examples fail.

### Review round 4 (`/adversary-review` of the whole PR, Ship with conditions; no Critical or High)

Requested by Traci (2026-12-04), after round 3's fixes had been checked without a challenge pass.

`REVIEWED=range a3f344c41b814f085cf39d44b9f6047448be75f6 (a3f344c41b814f085cf39d44b9f6047448be75f6) ... HEAD (d89c1b25e09498632da0aec5867cd1ae7d588b4f) in /home/tracid/LingoLinq-AAC-curl-crash`

The reviewer found nothing wrong in the workflow code or the tests (all its mutants were caught; staging and production
unchanged when unset). Its findings are about reading the result. Each re-checked:
- **Medium, CONFIRMED: the "under 1% by chance" rule ignores clustering.** Dev's daily counts (20 days, 51 crashes):
  mean 2.55, variance/mean 6.4, far from Poisson's 1. A negative binomial fitted to them gives a 31% chance of a zero
  when 5 are expected (the reviewer's 19% is the figure at 15 expected). Per day, a clean stretch proves little.
  Some of the clustering is probably load (busy QA days), which a per-request rate removes, but that is not measured.
- **Medium, PLAUSIBLE, adopted: all requests are the wrong denominator.** Requests Cloud Run refuses or times out never
  reach Puma or the S3 fetch, and develop merges during the window can change how often `extra_data.rb:253` runs.
- **Medium, PLAUSIBLE, adopted: memory restarts with 3 workers could confound the result.** A restart resets uptime
  and drops in-flight requests, so fewer crashes could come from restarts rather than threads.
- **Low, checked: the variables must not already exist outside dev, or the first staging or production deploy after
  merge fails.** Read 12-04: neither `APP_WEB_CONCURRENCY` nor `APP_MAX_THREADS` exists at repository scope or in the
  dev, staging or production environments. Organization scope could not be read (403; it needs an org admin).
- **Low, fixed:** the first dev crash time. The logs say 2026-11-15 05:26 UTC; an early line said 00:46.

### How the result is read (replaces the per-request rule above)

Before the dev variables are set:
1. **Denominator:** dev's request count per day (`run.googleapis.com/request_count`), leaving out 429s if any appear.
   504s stay in: they reach Puma and can run the S3 fetch. (Corrected after the challenge pass below: an earlier
   version also dropped 504s and counted only board and button-set paths, which was never checked against the
   callers of `extra_data.rb:253`.)
2. **Baseline model:** fit the per-request crash rate and its day-to-day spread (negative binomial if the spread is
   wider than Poisson). Record the expected crash count for each day of the window from that day's denominator.

During the test, every day: `[BUG]` count, denominator, 504 count, instance starts and peak memory for dev, and the same
`[BUG]` count for staging. Leave out any day with a memory-limit restart, and the first 24 hours after the deploy that
carries the variables. List every develop merge in the window that touches `extra_data`, button-set loading or the HTTP
gems in `Gemfile.lock`.

**Call "threads are the trigger"** only when all of these hold: the fitted model gives less than a 5% chance of the
observed zero (or near zero); staging, unchanged, still crashed during the window; and at least 3 counted days had a
denominator at or above the baseline median. If that bar is not reached within 14 days, the result is **inconclusive**,
and the next step is option C (the Ethon 0.19 upgrade) on its own, read the same way.

### Challenge pass on round 4 (2026-12-04, Traci asked whether the findings were adversarially reviewed)

They had not been, beyond re-checking facts. Challenging them with dev's real request counts
(`run.googleapis.com/request_count`, 11-15 to 12-04):
- **Finding 1 mostly does not hold per request.** 93,605 requests, 51 crashes: 5.45 per 10k. Against the crashes
  expected from each day's requests, the spread is 1.45 times Poisson (per day it was 6.4). The clustering mostly
  follows traffic: 11-23 had 18 crashes and 21,337 requests, 11.6 expected. A typical day (median 3,774 requests)
  expects about 2 crashes; with that spread, three typical days with no crash happen by chance about 0.6% of the time.
  So the bar is reachable in days, not weeks. The model-based rule stays (it is right in any case); the 31% figure
  applied only to counting by day.
- **Finding 2 was partly wrong.** 504s reach Puma, so dropping them would hide exposure, and dev's peak concurrency
  (63) is under Cloud Run's 80, so 429s are unlikely. The path filter was unverified. Denominator corrected above.
- **Finding 3 kept.** The 126% projection is a straight-line guess (preload_app shares memory between workers), but
  leaving out restart days costs little.

### Baseline before the dev variables are set (read-only, 2026-12-04)

Request counts from `run.googleapis.com/request_count`, crashes from the `[BUG]` census, 2026-11-15 to 2026-12-04:

| Service | Requests | Crashes | Per 10k requests | Median requests/day | Expected crashes on a median day |
|---|---|---|---|---|---|
| dev (`lingolinq-web-dev`) | 93,605 | 51 | 5.45 | 3,774 | 2.06 |
| staging (`lingolinq-web-staging`) | 55,618 | 15 | 2.70 | 1,482 | 0.40 |

- Dev's day-to-day spread against its own traffic is 1.45 times Poisson, so a day's expected count is its requests x
  0.000545, and three typical days with no crash would happen by chance about 0.6% of the time.
- Staging is a weak control on its own: about 0.4 crashes a day, so a week with none happens by chance about 6% of
  the time. If staging has none during the window, extend the window rather than read dev's zero as a result.
- Staging's rate per request is half of dev's. The traffic mix differs (QA on dev), so the two rates are not compared
  with each other; each is compared with its own baseline.
- Dev had several near-idle days (11-30 to 12-03: 364 to 1,011 requests). Such days add little expected count and are
  not counted toward the "3 typical days" condition.

## 2026-12-10: root cause, reproduction and fix

**Thread test result (option B).** The dev variables were removed between 2026-12-08 03:26 and 19:51 UTC and dev went back
to 2x5 at 20:02. Counted window on 3x1 (12-06 06:02 to 12-08 20:02 UTC): 1 crash in 3,387 requests, 1.88 expected:
inconclusive. A 20,000-request synthetic load on 3x1 (read-only button-set fetches, one test account) had no crash.

**Where it dies (CONFIRMED).** 80 crashes on dev and staging from 11-15 to 12-08 all have the same three libcurl frames. With
Debian's symbols for `libcurl4 7.88.1-10+deb12u15` they are `multi_runsingle` -> `Curl_pretransfer` ->
`Curl_loadhostpairs` (`hostip.c:1081`), which walks the `CURLOPT_RESOLVE` list. The crashing requests never set that
list. Only `SafeHttp` does (`lib/safe_http.rb`, `build_resolve_slist`), as memory Ruby frees with the request.

**How a stale list gets there (CONFIRMED).**
1. `Typhoeus::Request#url` (1.5.0, `request.rb:129`) takes a curl handle from the shared pool, sets all the request's
   options on it, pins included, reads the URL and returns the handle to the pool without performing it.
2. libcurl clears its pointer to the list only when a transfer reads the whole list successfully. `curl_easy_reset` does
   not clear it.
3. The image proxy calls `request.url` on a pinned request whenever it refuses a file
   (`search_controller.rb:450`, "File not retrieved, status 403 for ..."): 2,799 times on nonprod from 11-26 to 12-10.
4. Ruby frees the list. The next fetch to take that handle without pins of its own reads freed memory. That is usually
   the stored-button fetch (`extra_data.rb:253`), which is why it looked like the culprit.
68 of the 80 crashes had a proxy error on the same instance in the 10 minutes before. That share has no base rate beside
it, and the other 12 are not individually explained (a poisoned handle can wait longer than 10 minutes).

**Why earlier reproductions found nothing.** They ran the crashing call sites, not the proxy. Nothing in them poisoned a
handle. Threads only change how often it happens.

**Reproduction** (loopback server, local libcurl 8.5.0). Refused pinned request, garbage collection, plain fetch:
with `request.url`, 3 of 3 runs crashed; without it, 0 of 3. Through the app's own `SafeHttp`: before the fix 3 of 3 runs
failed (1 segfault, 2 fetches broken by the corrupted list); after, 3 of 3 clean over 200 rounds each.

**Candidates**
- A. Upgrade to Typhoeus 1.8 / Ethon 0.19 (option C). Its `#url` no longer sets the pins; 3 of 3 runs clean. Rejected for this
  fix: it changes behaviour under every outbound call (fork safety, raised option errors, multipart uploads, callbacks).
- B. Change the proxy's line to `request.base_url`. Works, but the next caller of `#url` brings the crash back.
- C. **Chosen:** `SafeHttp.build_typhoeus_request` gives its request a `url` that returns the URL without a handle. One
  place, covers both callers (the proxy and `obf_get_url_hardening.rb:23`), and the error text is unchanged.

**Test:** `spec/lib/safe_http_spec.rb`, "answers url without using a pooled curl handle". Fails with the fix reverted.
The wider related set has the same 22 failures with and without the fix (local credentials make specs reach for S3).

**Second way in, found in review and fixed here:** a pin libcurl cannot parse (a port above 65535) also leaves the pointer
set, and that handle does go back to the pool. `resolve_pins` now refuses such a port; its spec fails without the check.

**Not covered:** `SafeHttp.get/head/post` go through `Typhoeus.get` and so on, whose `response.request.url` has the same
trap; nothing in the app calls it.

**After it ships:** crashes on dev and staging should stop. Read it per request, as in the round-4 rule.

**Follow-up (not in this PR):** the proxy's download has no timeout. On 12-08 one hung for 300 s on dev, and
`rack-timeout` cannot interrupt libcurl, so it held a worker the whole time.
