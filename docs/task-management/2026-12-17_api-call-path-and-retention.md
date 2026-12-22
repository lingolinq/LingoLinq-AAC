# 2026-12-17: ApiCall stores the route pattern only, and old rows expire

Branch `traci/fix/api-call-path-and-retention`, from `origin/develop` 9ef932cf9.

## Ask

Scot (2026-12-16, relayed by Traci): "fix it now", on the api_calls offer that followed the
#1551 review. Three parts were offered: store the path instead of the full address, clear the
old rows, and add a daily expiry. Traci's rule for the period: use the most recent timeframe
the app shows.

## Period

No user-facing text names a period for API request records: `app/views/shared/_privacy.html.erb`
lists AI request logs (12 months), voice recordings, dwell data, tenant data and children's data,
nothing for API request records. The only period in code is `ApiCall.flush`, 2 months
(`app/models/api_call.rb:28`). A 90-day figure exists only as a proposal in the compliance records,
not in the app. Chosen: **2 months**, the code's window.

## Fact sheet

- (a) Where is `data['url']` READ? Nowhere. CONFIRMED: the only references to `ApiCall` in
  `app`, `lib` and `config` are the writer, `app/controllers/application_controller.rb:101`, and
  the model itself. The `Replicate` concern it includes is empty
  (`app/models/concerns/replicate.rb`). So dropping the key breaks no reader.
- (b) Shapes the stored address can hold: `request.url` is scheme, host, path and query
  string. Query strings carried `access_token` on `/api/v1/token_check` before #1323, and
  `tmp_token` is still sent in query strings today (`login-form.js:195`,
  `components/supervision-settings.js:206`). `request.path` is `script_name + path_info`, no
  query string. CONFIRMED in Rack (`rack/request.rb:606-608`, actionpack 7.2.3.2).
  Path segments: I first wrote that every route with a secret in the path is outside `/api/v1`.
  WRONG, found by the adversarial review and confirmed: `/api/v1/gifts/<code>::<verifier>`
  (`app/controllers/api/gifts_controller.rb:6`) and `/api/v1/utterances/<id>x<reply_code>`
  (`app/controllers/api/utterances_controller.rb:5`) carry secrets in the path. So the path is
  not stored either: `request.route_uri_pattern` is, set by the router
  (`action_dispatch/journey/router.rb:51`, actionpack 7.2.3.2).
- (c) Claims about other files:
  - Nothing calls `ApiCall.flush`. CONFIRMED (grep above); on prod no row was ever deleted
    (ids 1 to 241,457, count 241,457, checked 2026-12-15 through the audited runner).
  - `api_calls` has no index besides the primary key. CONFIRMED (`db/schema.rb:121-126`).
  - The existing purges follow one pattern: a `RetentionPurgePause` key checked in the model
    and in the scheduler task. CONFIRMED (`lib/tasks/scheduler.rake:201-243`,
    `app/models/ai_api_log.rb:250-270`, `lib/retention_purge_pause.rb`).
  - The compliance records (retention schedule, findings) live in the private records repo;
    the copies under `docs/legal/` and `audit-reports/` here are frozen
    (`.claude/rules/compliance-docs.md`). I first edited the frozen retention copy; the review
    caught it and the edit was removed. The records repo is not checked out on this machine, so
    the retention row is a follow-up for Scot.

## Proposal

1. `ApiCall.log` stores `data['route'] = request.route_uri_pattern` instead of
   `data['url'] = request.url`. Alternatives: the path (rejected: gift and reply codes are in
   it), or the path with those two segments blanked (rejected: every new route with a secret in
   its path would need adding). The record keeps user id, method, route, status and time.
2. `ApiCall.purge_old_calls!(months: 2)`: batched delete, paused by
   `RetentionPurgePause.paused?('api_calls')`, run daily from `scheduler:dispatch` as the last
   daily task. Batches walk the primary key (`in_batches`), because there is no `created_at`
   index and the first prod run deletes about 185k rows. Alternative: copy `AiApiLog`'s
   unordered `limit` loop. Rejected here: without an index each batch rescans the table.
   Replaces the uncalled `ApiCall.flush`.
3. Old rows: the first daily run removes everything older than 2 months. Rows inside the
   window keep their full address until they age out (by mid-February for the newest). No prod
   one-off unless asked: all of it is staff and test traffic, and only owners can read it.
4. Retention schedule: follow-up in the records repo (not checked out here).

Risks: a first run on prod deletes about 185k rows in one scheduler run; the job's timeout is
3000 s (`.github/workflows/deploy-cloudrun.yml:1353`). Open question: none.

Tests (red first): `spec/models/api_call_spec.rb` records the path and no query string;
purge deletes old rows only, honours the pause; scheduler invokes it. Mutations: put
`request.url` back; drop the pause check; change the cutoff.

## Progress

- [x] Red specs: 9 failures before the fix, each for its own reason (no `path`, no
  `purge_old_calls!`, unknown pause key, no scheduler task).
- [x] Fix: `spec/models/api_call_spec.rb`, `spec/lib/tasks/scheduler_spec.rb`,
  `spec/lib/retention_purge_pause_spec.rb`, `spec/controllers/application_controller_spec.rb`:
  128 examples, 0 failures.
- [x] Falsify: `request.url` back (2 failures), model pause removed (1), cutoff 1 month (1),
  scheduler pause removed (1). Restored and diffed against a copy.
- [x] Adversarial review of 5e525c10a: three findings, all verified and fixed. (1) Secrets in
  `/api/v1` paths: now the route pattern, red request spec
  `spec/requests/api_call_logging_spec.rb` through the real router. (2) Frozen `docs/legal` copy
  edited: reverted. (3) Specs would pass with a changed period or no batching: scheduler spec
  now `.with(no_args)`, batch spec counts one DELETE per batch, each bounded by `created_at`.
  Falsified: path back (4 failures), unbatched delete (1), scheduler `months: 1` (1).
  130 examples, 0 failures.
- [ ] CI
- Changed assertion: `spec/models/api_call_spec.rb` expected `'url' => 'http://www.example.com/api/v1/bacon'`;
  it now expects `'route' => '/api/v1/bacon(.:format)'`. The specification changed (Scot approved storing the
  path only, 2026-12-16); nothing else in that example changed.
- Not changed: audit finding LL-b083d7b5c5 (only Scot closes findings); the retention schedule
  (records repo); the privacy page, which does not list API
  request records and calls logging "strictly anonymized" while these rows carry a user id
  (follow-up for Scot); `tmp_token` still sent in query strings (no longer stored here).
