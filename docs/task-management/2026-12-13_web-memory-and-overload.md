# Staging web server runs out of memory under a sign-in sync; pages fail with 429/503

**Started:** 2026-12-13. **Branch:** `traci/fix/web-memory-and-overload` (worktree `LingoLinq-AAC-web-overload`).
Follows the KAN-258 staging test (2026-12-12). Builds on `2026-09-20_tree-endpoint-500-cloud-run-response-cap.md` and
`2026-11-09_tree-endpoint-1219.md` (read both first).

## Symptom

Right after signing in to staging as an admin account with many boards, the console filled with 429 errors and the
Organizations page showed an error screen. A reload 14 s later worked.

## What the logs show (staging, 2026-12-12, all CONFIRMED from Cloud Logging and Cloud Monitoring)

- **The 429s came from Cloud Run, not from Rack::Attack.** Each of the 10 at 18:09:04 to 18:09:06 UTC has a matching
  warning: "The request was aborted after waiting too long for an available instance." One of them was the page load
  `GET /organizations` itself. Only 34 requests reached staging in that 3 s window (Rack::Attack's limit is 150).
- **The single web instance ran out of memory: 9 times on 2026-12-12, none in the 13 days before.** Four of them
  during the test (18:09:29, 18:11:10, 18:12:05, 18:13:31), each followed by a ~40 s Puma restart (the 503s). Staging
  is `minScale 1`, `maxScale 1`, `containerConcurrency 80`, 2 GiB, 1 CPU, `WEB_CONCURRENCY 2`, 5 threads per worker.
- **Memory climbs with heavy use and does not come back down.** Hourly p99 memory: 25 to 30% through 12-08 to 12-11,
  63% from 12-11 16:00, 87 to 100% during the heavy hours on 12-12, and **85% while idle** since 12-12 20:00.
- **Traffic on 12-12 was about 13 times a normal day** (26,780 API requests against ~2,000), mostly `/boards/:key/tree`
  (7,172), board lists, `progress/:id` polling and `users/self`. The batch fetch `users/self/boards?ids=...` (25
  boards) took 6 to 8 s per request during the test.
- **The deploy workflow gives every environment the same size:** `--min-instances 1 --memory 2Gi`
  (`.github/workflows/deploy-cloudrun.yml:1042-1043`), `WEB_CONCURRENCY` 2 unless dev overrides it (`:649`, `:785`).
  Nothing in the repo sets `--max-instances`; staging's 1 was set outside the workflow.
- **Not verified:** production's live sizing and memory (the session's permission check refused reading
  `lingolinq-prod`); the IP Rack::Attack keys on (`req.ip`; the app log redacts client IPs).

## Measured 2026-12-13

- **Staging restarted** (Traci's choice, 2026-12-13 20:45 UTC): revision `00031-rbl`, identical to `00058-did` (same
  image digest, limits, 49 env vars by hash, Cloud SQL, maxScale), traffic moved to it, home page 200.
- **Production** (PAM `prod-logs` grant, timestamps and sizes only):
  - no out-of-memory events and no "no available instance" aborts on `lingolinq-web` since 2026-11-13;
  - p99 memory still climbs between instance restarts: up to 96% around 12-07, 65% now;
  - it scales to 10 instances.
- **Response sizes, the same endpoint on each environment** (Cloud Run `responseSize`):

  | Endpoint | staging 12-12 median (p95) | production since 11-13 median (p95) |
  |---|---|---|
  | `/tree?root_only=1` | 0.36 MB (1.78) | 0.02 MB (0.08) |
  | `/tree?offset=N` | 1.39 MB (3.31) | 0.54 MB (1.14) |
  | `/users/self/boards?ids=` (25 boards) | **26.87 MB** (31 requests, all that size) | none in the period |

- **Local probe** (`lingolinq/sequoia-15`, 240 boards, development):

  | Request | Size | Inline `data:image` | Ruby process growth |
  |---|---|---|---|
  | batch of 25 | 8.8 MB | 381 | +105 MB (one request) |
  | `/tree?offset=0` | 1.5 MB | 76 | +50 MB |

  Ten such requests at once (5 threads) took the process from 435 MB to 651 MB, and it stayed there after
  `GC.start`.

**Diagnosis.**
1. Staging's boards carry inline pictures that production's do not. It is the same pattern as the local seed with
   uploads off (11-09 log, diagnosis 1), and it makes each response roughly 18 times larger.
2. The batch fetch builds 25 full boards in one response: 27 MB of JSON on staging, and several times that in live Ruby
   objects. Five threads per worker and two workers in 2 GiB cannot hold that.
3. Memory freed after a request is not given back to the operating system. Production's climb with small responses
   shows the same thing, so it is not specific to staging.

## Adversarial review of the plan (2026-12-13)

An independent reviewer was given the raw evidence and asked to argue against each fix. I then checked its main claims:

- **CONFIRMED, staging data.** The same public board, fetched anonymously on each environment:
  - `lingolinq/quick-core-60`: 1.25 MB with 60 inline `data:image` pictures on staging, 46 KB with none on production;
  - `lingolinq/vocal-flair-84-adjectives-m`: 1.03 MB with 30 on staging, 21 KB with none on production.
- **CONFIRMED, traffic.** The 13x traffic was automated: about 23,000 requests from HeadlessChrome between 02:00 and
  06:00 UTC on 12-12. No CI workflow targets staging, so the run's source is unknown. That run, not people signing in,
  drove the 04:13 and 05:28 crashes.
- **CONFIRMED, a repeat-download loop during Traci's test.** The same 25-board batch (one URL) was requested 18 times
  between 18:08 and 18:26. Most returned 200, and each was 26.9 MB.
  - The batch code (`services/persistence.js:2945-2990`) walks its ids once. It calls `next_batch()` once per board in
    a reply, which fans the remaining batches out in parallel without repeating any.
  - So each repeat is a new sync that again decided the same boards needed downloading. Not yet known why. Candidates:
    the write to the device fails for a 27 MB set, or `board_revisions` disagrees with each board's
    `current_revision`, so the boards are always out of date. The second would loop on production too.

Verdicts after review:

| Fix | Verdict |
|---|---|
| A1 `MALLOC_ARENA_MAX=2` | Only after one RSS against `GC.stat` sample on the real image; the macOS probe says nothing about glibc. |
| A2 instance and concurrency values in vars | Write down the current values: yes. Change them: only after reading Cloud SQL `max_connections`. Not the root fix. |
| A3 Rack::Attack `req.ip` | Worth checking, but as its own unit: unrelated to this incident. |
| B batch size cap | Only after the repeat-download loop is understood and D is done. |
| C1 client retries on 429/503 | Not justified: retries add load to an instance that is already failing. |
| C2 Organizations page | A user-triggered "try again" only. |
| C3 11-thread off-by-one | Not part of this incident; record only. |
| D staging inline pictures | Confirmed (above). The cleanup needs its own plan. |

### Second review: are any fixes needed? (2026-12-13)

**The repeat downloads are not a proven client bug.**
- In the staging log each repeat follows a full page load: a burst of `token_check` and `users/1_3` that lines up with
  Traci's reloads of `/organizations` at 18:09:20, 18:09:39, 18:10:23, 18:11:02, 18:11:45 and 18:12:11.
- A 27 MB batch took 8 to 10 s to arrive, and the browser still had to parse it and save 25 boards of about 1 MB
  each. Reloads 20 to 40 s apart can interrupt that, so the next load downloads the batch again. PLAUSIBLE: the
  timeline fits, but nothing shows whether the saves finished.
- **Refuted: a revision mismatch.** `board_revisions` and the board JSON both read `boards.current_revision`
  (`users_controller.rb:812`, `lib/json_api/board.rb:143`).
- **Not shown by the code: a second sync overlapping the first.** `check_for_needs_sync` skips while `syncing`
  (`persistence.js:3961`), and a root sync requested during another is absorbed (`:2040`). The post-login sync runs only
  once, while `just_logged_in` is set (`:3914-3942`). Two batches for the same ids inside one page load (for example
  18:10:27 and 18:10:35) are still unexplained.
- Production made no batch requests in the past month, and its boards are about 50 times smaller, so a repeat there
  would cost about 0.5 MB.
- **Verdict: no change** until a local reproduction (sign in, load twice, watch the second load) shows a defect.

**The rate limiter's IP: one live measurement needed.**
- The app records IPs with `request.remote_ip`, which reads `X-Forwarded-For`. Rack::Attack keys on Rack's `req.ip`,
  which reads that header only when `REMOTE_ADDR` is a trusted proxy (127/8, 10/8, 172.16/12, 192.168/16, fc00::/7).
- If Cloud Run's front end connects from 169.254.x.x, every client shares one bucket of 150 requests per 3 s. At launch
  that would throttle everyone together. Neither the code nor the redacted log shows `REMOTE_ADDR`.
- **Verdict: needed only if a staging measurement shows a shared address.** That needs one logged value on staging.

**Other items:**
- **Staging's inline pictures:** a confirmed problem. It makes staging useless for performance testing, and it caused
  the crashes. The cleanup is a data change on the database dev shares, so it gets its own plan and Traci's decision.
- **Organizations page, instance settings, allocator, client retries, the off-by-one:** no production evidence that any
  is needed. Recorded, not changed.

Gzip (#1545, merged 12-13) arrived after the incident. Response sizes logged after it deploys are compressed, so they
cannot be compared with 12-12's.

## Contributing code (CONFIRMED by reading origin/develop at 1a0b084bb unless marked)

- Sign-in prefetch (#1470, `utils/board_detail_cache.js`): every owned board root-only, then the whole home set through
  `/tree?offset=N` (up to `SET_MAX_PAGES = 10` pages of 100 boards, `:1437`).
- Post-login sync (`services/persistence.js:3914-3942`, 10 s after sign-in): per-board fetches with 10 threads on
  desktop, and `>` instead of `>=` lets 11 run (`:3400-3403`); batch fetch only under 100 boards (`:2945`).
- `/tree` does one uncached `images_and_sounds_for` per board (`lib/json_api/board.rb:243-244`; 11-09 log, diagnosis 2).
- No 429 or 503 retry anywhere on the client: `utils/extras.js:360-426` retries status 0 only; the adapter's local
  fallback covers 5xx, 0 and 401 but not 429 (`utils/persistence.js:4314-4340`).
- `routes/organization.js:8` `findRecord` has no error path, so one refused request renders the app-wide
  "Failed to load" (`routes/application.js:156-166`).

## Plan (revised after measuring)

Four units, each its own PR, smallest risk first. Each has a fact sheet and a red test where the rules ask for one.

### PR A: memory is given back (deploy config; infra, dual review)
- `MALLOC_ARENA_MAX=2` in the environment-independent env list of `deploy-cloudrun.yml` (no image change; jemalloc stays
  out until verified in the image, as the comment at `:404` requires).
- `--max-instances` and `--concurrency` per environment from GitHub variables, so no environment depends on a console
  setting. Staging and dev: a second instance allowed after checking Cloud SQL `max_connections` (they share one
  database). Concurrency matched to what one instance serves (2 workers x 5 threads).
- Memory stays 2 GiB unless phase B's numbers say otherwise.
- Verify on staging: replay a sign-in as the many-boards account, then compare the memory curve with 12-12's.

### PR B: the batch fetch cannot build a huge response (backend; sync, /fix-proposal)
- `users/self/boards?ids=`: cap the batch by response size, not only by count, and serialize one board at a time so the
  whole set's objects are not alive at once. The client already re-requests ids it did not get.
- A request spec with a size assertion; the local probe before and after.

### PR C: the client survives an overloaded server (frontend; sync, /fix-proposal)
- `utils/extras.js` ajax: retry 429 and 503 on GET only, with backoff and jitter, honouring `Retry-After`, capped in
  attempts and elapsed time.
- `routes/organization.js`: an error path with a retry, not the app-wide "Failed to load".
- The sync's 11-thread off-by-one (`services/persistence.js:3403`).

### D: staging's inline pictures (data operation, decided separately)
- Count staging boards whose `image_urls` hold `data:` pictures (read-only, through the audited migrate-job runner).
- If confirmed, staging is not a fair copy of production for performance testing. Options: re-seed staging boards from
  uploads, or a task that moves inline pictures to the uploads bucket. Either is a Tier 1 data-path change on a shared
  database and needs its own plan.

### Also in PR A
- What `req.ip` is behind Cloud Run: a request spec with `REMOTE_ADDR` 169.254.x and `X-Forwarded-For` against
  Rack's trusted-proxy list. If every client shares one Rack::Attack bucket, fix the discriminator there.

## Verification

- Phase 1 script before and after each change: per-worker RSS, peak, and time.
- Staging after deploy: one sign-in as the many-boards account, then Organizations. Zero out-of-memory events, zero
  Cloud Run aborts, memory back near its starting level an hour later.
- Every red test falsified (removing the fix fails it).

## Rate limiter: every client shares one bucket (measured 2026-12-13)

**Measurement.**
- **Rack::Attack's keys.** A read-only probe on `lingolinq-migrate-staging` (execution `9zcfw`) scanned Rack::Attack's
  Redis keys (`throttling` namespace) for 120 s, while this machine sent staging 1 request a second.
  - It found **one discriminator for the whole window: a link-local `169.254.x.x` address**, live in 280 scans, with
    up to 8 requests per 3 s.
  - This machine's own IP never had a key (checked by salted hash; no IP printed).
- **What `remote_ip` stores.** The same kind of probe over staging devices updated in the last 30 days (executions
  `rgg95`, `c45q9`) read `settings['ip_address']`, which holds `request.remote_ip`:
  - 136 devices, 4 distinct public IPv4 addresses, none link-local, none in Google's front-end ranges;
  - this machine's IP is among them.
  - So on staging, Rails' `remote_ip` is the real client.
- **Production: not measured.** The permission check refused the `prod-logs` grant needed to read a production probe's
  output.

### Fact sheet

- **(a) Where the value is read.** `config/initializers/throttling.rb:74-76` keys `throttle('general')` on `req.ip`.
  That is Rack's `Request#ip` (`rack-3.2.9/lib/rack/request.rb:421-442`):
  - it returns the rightmost `REMOTE_ADDR` that is not a trusted proxy;
  - it reads `X-Forwarded-For` only when every `REMOTE_ADDR` is trusted (`:58`, `:622`).
  - On Cloud Run `REMOTE_ADDR` is `169.254.x.x`, which is not trusted, so `req.ip` is that address for every client.
  - CONFIRMED by the measurement and by the code.
- **(b) The shapes the client address can take.**
  - `REMOTE_ADDR` is `169.254.x.x` on staging (CONFIRMED). On production, behind the load balancer, it is unknown
    (ASSUMED to be the same).
  - `X-Forwarded-For` ends with the real client on staging (CONFIRMED by `remote_ip`). On production it is ASSUMED to
    be `<client>, <load balancer IP>`, per Google's documentation, and not measured.
  - With no header (specs, local development), `REMOTE_ADDR` is the client.
  - `Client-IP` header: Rails' `remote_ip` raises `IpSpoofAttackError` when it is present and not in `X-Forwarded-For`
    (`actionpack-7.2.3.2 remote_ip.rb:148-153`).
- **(c) Cross-file claims.**
  - `ActionDispatch::RemoteIp` runs before Rack::Attack in the production stack: positions 11 and 28/29 in
    `bin/rails middleware`. CONFIRMED.
  - `remote_ip` takes the rightmost address in `X-Forwarded-For + [REMOTE_ADDR]` that is not a trusted proxy
    (`remote_ip.rb:155-158`; default trusted list `:40-47`, which does not include 169.254/16). CONFIRMED.
  - The throttling spec sets `REMOTE_ADDR` with no `X-Forwarded-For` (`spec/features/throttling_spec.rb:106, 121, 140,
    157`), so `remote_ip` equals `req.ip` there. CONFIRMED.

### Proposal

**Fix 1 (proposed): key the throttle on Rails' `remote_ip`.**
- The discriminator becomes `ActionDispatch::Request.new(req.env).remote_ip`. It is the value the app already records
  for consent and devices, so the app has one notion of "the client".
- On staging and dev that is the real client (measured). On production it is whatever `remote_ip` is today: never worse
  than now (one shared bucket at most). Production `remote_ip` correctness is a separate question, below.
- If `remote_ip` raises `IpSpoofAttackError` (a `Client-IP` header that disagrees), fall back to `req.ip` rather than
  fail the request inside the middleware.

**Fix 2 (rejected): trust 169.254/16 in `Rack::Request.ip_filter`,** so that `req.ip` reads `X-Forwarded-For`.
- It gives the same result on staging.
- But it changes Rack's `ip` for every consumer, and it keeps a second, separately configured notion of the client.

**Simplest alternative (rejected): key on the signed-in user or token.**
- `/token`, registration, password reset and the other protected unauthenticated paths have no user.
- Those are exactly the paths the throttle exists for.

**Risks.**
- Spoofing. `remote_ip` takes the rightmost untrusted entry, so values a client puts at the left of `X-Forwarded-For`
  are ignored, as long as Cloud Run appends the real client. Measured: the client is in the header. Not measured:
  whether Cloud Run appends to a client-supplied header or replaces it. Check after deploy with a spoofed header and a
  key probe.
- Dev and staging share one Redis and the same `throttling` namespace, so one client's dev and staging requests share a
  bucket. That is stricter, not looser. Recorded, not changed here.

**Questions not resolved.**
- What `remote_ip` returns on production behind the load balancer. If it is the load balancer's IP, consent records
  store that IP for everyone, and the throttle stays shared there. Answering it needs a production probe.

**Tests.**
1. Red: two clients behind the same `REMOTE_ADDR` `169.254.8.1`, with different `X-Forwarded-For` addresses. Client
   A uses up `/token`'s 20 per 3 s, then client B's first `/token` is not throttled. Red now (one bucket).
2. Spoof guard: client A, already throttled, adds a fake address at the left of `X-Forwarded-For`. It is still
   throttled.
3. A disagreeing `Client-IP` header does not turn the request into a 500.

Mutation that must fail them: put back `req.ip`.

### Adversarial review of the proposal (2026-12-13), checked

The reviewer confirmed the diagnosis and the middleware order (the railtie `use`s Rack::Attack after the default stack,
`rack-attack-6.8.0/lib/rack/attack/railtie.rb:12-14`; the second copy is short-circuited, `rack/attack.rb:105`), and
that `Request#remote_ip` falls back to `ip` when the middleware's value is absent (`actionpack request.rb:305-306`).

**Blocker before merge (PLAUSIBLE, High).**
- If Cloud Run passes a client-sent `X-Forwarded-For` through without appending the real client, a random header per
  request gives a new bucket every time. `/token` would then have no limit, which is worse than today.
- The staging measurement cannot tell "appends" from "passes through", because no client sent the header.
- Check: one staging sign-in carrying `X-Forwarded-For: 198.51.100.7`, then the device probe compares the stored
  `ip_address` with that value and with this machine's IP (by salted hash).

**Changes to the design (each checked against the code):**
1. **Remove the `req.ip` fallback.**
   - The fallback was meant for a disagreeing `Client-IP` header, but any client could send one to move into the shared
     bucket.
   - Instead, a middleware at the front of the stack drops `HTTP_CLIENT_IP`, the same way `lib/forwarded_host_filter.rb`
     drops `X-Forwarded-Host`. Cloud Run and the load balancer never set it.
   - The same change fixes a pre-existing 500: today, any unauthenticated request with a disagreeing `Client-IP` raises
     `IpSpoofAttackError` from `application_controller.rb:255` (reproduced by this branch's third test).
   - Installed in `application.rb`, so tests run through it too.
2. **Key IPv6 clients on their /64,** so one holder of a /64 cannot rotate addresses to escape the limit.
3. **Log `remote_ip` instead of `request.ip`** in `config/initializers/rack_logger.rb:13`. Today every request is
   logged as 169.254.x.
4. **Production `trusted_proxies` stays out of this change.** It means the load balancer's address plus Google's
   front-end ranges, concatenated with the defaults. It waits for a production measurement, because it decides what
   consent records store.
5. **Recorded, not done:** a per-username `/token` throttle. That is new behaviour.

**Tests after the review:**
- 1 (separate buckets) and 2 (an address added at the left changes nothing) stay as they are.
- 3 is rewritten against the header filter: a disagreeing `Client-IP` neither fails the request nor moves the client
  out of its bucket.
- New:
  - an IPv6 client rotating within one /64 stays throttled;
  - the existing `REMOTE_ADDR`-only examples still pass.
- Mutation: put back `req.ip`, which fails 1; remove the filter, which fails 3.

Local note: `/ should throttle conservatively` returns 500 in this fresh worktree because it has no built frontend
(`vendor.js` missing, `log/test.log`). That is unrelated to this change.

### Blocker resolved, production measured, fix implemented (2026-12-13)

Measurements (each printed classes, counts or booleans only; no address was printed):

- **Cloud Run appends the real client (staging, direct `*.run.app`).** A throwaway account
  (`ipprobe…@example.com`, "Test Student") was created through the audited staging runner (execution
  `lingolinq-migrate-staging-mgh4q`). One sign-in was sent with `X-Forwarded-For: 198.51.100.7`, and then
  execution `-npnw9` read the device back. The stored `ip_address` was not the spoofed value and did not
  start with it. It held no comma and matched this machine's address by salted hash. The same execution
  deleted the account and its device (`deleted=true`). So a client-sent forwarded-for value cannot choose
  the bucket. The blocker recorded above is resolved.
- **Production `remote_ip` is the load balancer for most users.** The device probe ran on the prod migrate
  job (execution `lingolinq-migrate-mrmv4`, inside a READ ONLY transaction; output read under a one-hour
  `prod-logs` PAM grant, revoked straight after). Of 24 devices updated in the last 30 days that hold an
  address, 15 held `136.68.41.122` (`lingolinq-lb-ip`). The other 9 held a single public v4 address, and 54
  held none. Since `remote_ip` returns the rightmost untrusted entry, nothing untrusted follows the
  balancer's entry. So trusting that one address is enough, and the Google front-end ranges are not needed.
  Until now, production consent and device records stored the balancer's address, not the client's.

Implemented (uncommitted):

- `config/application.rb`: `trusted_proxies` is Rails' defaults plus `136.68.41.122`, in every environment.
  Trusting it on staging or dev is harmless, because Cloud Run appends the real client after any value a
  client sends. `ClientIpHeaderFilter` (`lib/client_ip_header_filter.rb`) is installed at position 0 and
  drops `Client-IP`.
- `config/initializers/throttling.rb`: `Throttling.client_key` is the discriminator. It is `remote_ip`
  (IPv4-mapped IPv6 turned back into IPv4, IPv6 masked to /64), with no `req.ip` fallback.
- Dropped from the proposal: switching `rack_logger` to `remote_ip`. It would put real client /24 prefixes
  into the request logs, and nothing needs them.

Tests (`spec/features/throttling_spec.rb` "behind Cloud Run's front end", `spec/lib/client_ip_header_filter_spec.rb`):

- Before the fix: 8 examples, 5 failures. The four separate-client tests got 429 (shared bucket), and the
  Client-IP test got 500.
- After the fix: all pass.
- Falsified one part at a time (restored from copies, checked byte-identical):
  - key on `req.ip`: 4 red;
  - balancer not trusted: the load-balancer bucket test red;
  - filter not installed: both Client-IP tests and the middleware-order test red;
  - no `.native`: the mapped-IPv4 test red;
  - no /64 mask: the IPv6 test red.
- Pre-existing local failures, unrelated:
  - `/ should throttle conservatively` (no built `vendor.js` in this worktree);
  - `offline_shell_spec` ×10 (no built frontend);
  - `session_controller_spec.rb:80` (fails the same way on develop's config).
- `spec/lib` in defined order matches develop exactly: 10 failures both ways.
- Four board spec files (`spanish_library_boards`, `system_board_sources`, `system_sidebar_boards`,
  `vocal_flair_keyboard_folder_relinker`) failed only in a mixed controllers-plus-lib run. They pass alone and
  in `spec/lib` with the fix. That mixed run was not repeated on develop's config, so "unrelated" is
  PLAUSIBLE, not proven.

### Adversarial review of the implemented fix (2026-12-13), checked

This was the local `adversary-local` substitute, not the canonical pass. It found no Critical or High
issues. Each finding was checked:

1. **Medium, CONFIRMED reachable: an IPv6 attacker with a wide prefix gets many buckets.**
   - The `run.app` hostname has AAAA records (dig on the staging host). The runbook says prod web is still
     `--ingress=all` (`scripts/gcp/PHASE5-CUTOVER-RUNBOOK.md:78-79`; not checked live, because the prod
     service describe was refused).
   - A /48 holds 65,536 /64 buckets. Before this change, the shared bucket happened to cap every attacker
     together at 20 sign-ins per 3 s.
   - Not fixed by widening the mask: /48 would merge distinct mobile subscribers, whose normal API traffic
     also uses these buckets. The fix that removes the whole class is a per-username `/token` throttle,
     which is independent of the address. Decision pending with Traci.
2. **Low, CONFIRMED: production starts storing real client IPs.** They go into device settings, log
   sessions, consent records and unauthenticated PaperTrail `whodunnit`
   (`app/controllers/application_controller.rb:255`). This is intended, since it is how staging already
   behaves and consent records need it. The retention of `versions.whodunnit` as personal data still needs
   checking before release.
3. **Low, CONFIRMED: the load balancer's address is hardcoded.** If the address changes, everyone falls
   back to one shared bucket, which fails safe. Fixed: `docs/INFRASTRUCTURE.md` row `lingolinq-lb-ip` now
   names the coupling.
4. **Low, CONFIRMED: the "stays throttled" tests already pass on base.** Added two tests: a direct
   `run.app` request naming the balancer, and a private-address filler. With a mutation that keys on the
   leftmost forwarded address, all four anti-spoofing tests go red. 13 of 13 pass with the fix.

### Decision on finding 1 (2026-12-13, Traci)

No per-username sign-in limit. Traci's reasoning: LingoLinq is a low-value target, so password guessing is
unlikely. The remaining gap is narrow: an IPv6 range plus the direct `run.app` route can collect many
per-address buckets, and only while prod web is `--ingress=all`. It is accepted, not fixed. The ingress
lockdown in `scripts/gcp/PHASE5-CUTOVER-RUNBOOK.md` would close it; it is already on that runbook's list.

### Dual review (2026-12-13)

Both passes reviewed the same preflighted diff:
`REVIEWED=range origin/develop (3e23d44a87c1ebf140a3164f66121befdf74b675) ... HEAD (6813f4801f8fa8bd01a89ac7b83fe7148ea5eef3) in /Users/traciday/Documents/GitHub/lingolinq/LingoLinq-AAC-web-overload`

- **`/review-pr` (senior-dev, followed from `~/ai-company-brain/commands/review-pr.md`): approve with
  follow-ups, no blockers.**
  - New point: production's real client IPs now also reach the iplocate lookups (`lib/external_tracker.rb`,
    consent-gated; `app/mailers/subscription_mailer.rb` and `user_mailer.rb`, ungated). Checked: the ungated
    path is already the register's LL-07f1869d92. Settle it before the first real tenant, together with the
    `versions.whodunnit` retention check.
  - DNS shows `app.lingolinq.com` resolves only to the balancer, with no AAAA record and no proxy in front.
- **`/adversary-review` (canonical, followed from `commands/adversary-review.md` and `agents/adversary.md`):
  ship, 0 new findings.**
  - It falsified the tests at runtime with no repo edits: filter off gives 3 red; `req.ip` gives 4;
    leftmost forwarded address gives 5; a random key gives 9.
  - Log-session IP clusters become real per-user clusters in production. That is a correction, not a
    regression.
  - Worker-mode boot (`RESQUE_WORKER=true rails runner`) fails at `config/environment.rb:33` (AppSearcher).
    Checked: identical on develop's `config/application.rb`, so it is pre-existing.

### iplocate removal and review round 2 (2026-12-16)

Commit `0863dcc3b` removes the unconsented iplocate.io lookup from the staff "new registration" and "new
subscription" alerts (LL-07f1869d92). Traci decided it: once `remote_ip` is the real client, that lookup would
send real user IPs to a processor whose DPA is unverified.

- A local `adversary-local` pass found two problems, and both were fixed before the push:
  - removing `@location` from the registry would have made saved admin overrides fall back to the default email;
  - a spec leaked `ENV`.
- Round 2 reviewed that one commit:
  `REVIEWED=range 1ad34c38a (1ad34c38af55aadbb0303970ae0452c328a17906) ... 0863dcc3b (0863dcc3bf1788979bd0273878539ac33c7451f4) in /Users/traciday/Documents/GitHub/lingolinq/LingoLinq-AAC-web-overload`
  - `/review-pr`: approve with follow-ups.
  - `/adversary-review`: ship with follow-ups. It confirmed with a scratch render that a saved override renders
    `@location` as blank, and that the new placeholder spec goes red when the registry line is reverted.
  - Both raised the same two Low follow-ups:
    - the HubSpot `ExternalTracker` iplocate path remains. It is consent-gated and dormant: no `HUBSPOT_ACCESS_TOKEN`
      is wired in `.github`, `scripts` or `config`, nor on staging (checked 12-16).
    - the template editor still lists `@location`, which now always renders blank. That is deliberate, so saved
      overrides keep validating.
- The senior-dev pass saw `user_mailer_spec.rb:486` fail once in one of three runs. It passes alone and in every
  other run, and it does not touch this change.

### Need review of the whole PR (2026-12-16)

An independent pass judged each part's need, not its correctness. Its verdict was **merge as is**.

| Part | Verdict |
|---|---|
| Throttle key on `remote_ip` | Needed before launch |
| Trusting the load balancer address | Needed whenever the key change ships, or that change does nothing in production |
| `ClientIpHeaderFilter` | Not strictly needed. It is insurance: without it, a mismatched Client-IP would 500 every request, not only unauthenticated ones |
| IPv6 /64 grouping | Not needed. `app.lingolinq.com` has no AAAA record (checked by dig 12-16), so it never runs for production users. Kept because removing it costs more than keeping it |
| iplocate removal | Needed before launch, and consistent to ship with the load-balancer change |
| Docs | Needed |

- **Checked:** the filter's comment wrongly said an agreeing Client-IP would let the client choose an address. Rails reads X-Forwarded-For first (`remote_ip.rb:161`), and behind Cloud Run its last entry is the real client. Corrected.
- **Not checked by anyone:**
  - production `REMOTE_ADDR`;
  - whether Google's front end strips Client-IP;
  - whether the `IPLOCATE_API_KEY` secret holds a real key (one enabled version exists in each project);
  - whether the production alert recipient is set.

### Classroom sign-in risk: recorded, to address if it shows up (2026-12-16, Traci)

The limits are kept as they are. Traci considered a separate sign-in-only limit of 3 per 3 s and decided
against it for now.

**The risk.** Rack::Attack keeps one `general:<client>` counter for all of a client's requests. The `/token`
limit (20 per 3 s) is compared against that total, not against sign-in attempts only
(`config/initializers/throttling.rb:76-85`; rack-attack `throttle.rb` `matched_by?`). A school reaches us
through one shared address, so its devices share one counter. How many requests one ordinary sign-in sends was
not measured. (Corrected 2026-12-16: an earlier version said "one device signing in sent 34 requests in 3 s".
The 34 were all requests reaching staging in one 3 s window during the 12-12 overload, from an admin account
with many boards.) A class signing in together is still likely to push the shared count past 20 and get
some sign-ins refused with a 429. The client does not retry a 429.

This PR still improves on today, where every user everywhere shares one counter, but it does not fix the
classroom case.

**If classrooms start failing to sign in**, options (none built):
- a separate throttle that counts only `POST /token`, keyed per client, so other page traffic no longer
  uses up the sign-in allowance;
- a higher general limit;
- a "too many attempts, wait a moment" message in the sign-in UI;
- optionally, per-organization allowances.

Note that `^/token` also matches the OAuth paths. Cost is not a reason to change anything: refused requests
still reach Cloud Run, and only Cloud Armor plus the ingress lockdown stop them before Cloud Run.
