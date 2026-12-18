# 2026-12-17: ApiCall stores the path only, and old rows expire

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
(`app/models/api_call.rb:28`). The 90 days in the counsel review
(`docs/legal/2026-08-30_minimum-necessary-privacy-retention-ai-use-counsel-review.md:514`) is a
proposal, and it says the purge code already uses that window, which the code does not. Chosen:
**2 months**, the code's window.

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
  Path segments: the routes that carry a key or code in the path
  (`:id/password_reset/:key`, `:id/confirm_registration/:key`, `/sms_consent/:token`,
  `u/:reply_code`, `/start_codes/:code`) are outside `/api/v1`, and `ApiCall.log` only records
  `/api/v1` paths (`app/models/api_call.rb:11`). CONFIRMED (`config/routes.rb:64-137`).
- (c) Claims about other files:
  - Nothing calls `ApiCall.flush`. CONFIRMED (grep above); on prod no row was ever deleted
    (ids 1 to 241,457, count 241,457, checked 2026-12-15 through the audited runner).
  - `api_calls` has no index besides the primary key. CONFIRMED (`db/schema.rb:121-126`).
  - The existing purges follow one pattern: a `RetentionPurgePause` key checked in the model
    and in the scheduler task. CONFIRMED (`lib/tasks/scheduler.rake:201-243`,
    `app/models/ai_api_log.rb:250-270`, `lib/retention_purge_pause.rb`).
  - The retention schedule `docs/legal/2026-09-22_data-retention.md` is a draft, unattested
    (register row DOC-b08fdd2b17), so it is edited in place with a dated disclosure.

## Proposal

1. `ApiCall.log` stores `data['path'] = request.path` instead of `data['url'] = request.url`.
   Alternative: keep `url` and strip the query string. Rejected: the host adds nothing (one
   service per environment), and two code paths to strip is more than one read of `path`.
2. `ApiCall.purge_old_calls!(months: 2)`: batched delete, paused by
   `RetentionPurgePause.paused?('api_calls')`, run daily from `scheduler:dispatch` as the last
   daily task. Batches walk the primary key (`in_batches`), because there is no `created_at`
   index and the first prod run deletes about 185k rows. Alternative: copy `AiApiLog`'s
   unordered `limit` loop. Rejected here: without an index each batch rescans the table.
   Replaces the uncalled `ApiCall.flush`.
3. Old rows: the first daily run removes everything older than 2 months. Rows inside the
   window keep their full address until they age out (by mid-February for the newest). No prod
   one-off unless asked: all of it is staff and test traffic, and only owners can read it.
4. Retention schedule: a row for API request records, plus a dated disclosure.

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
- [x] Retention doc: new `ApiCall` row and a dated disclosure; register re-rendered (unattested
  row, hash only); `regenerate-register.sh --check`, naming check, disclosure guard and its test
  pass.
- [ ] Review
- Changed assertion: `spec/models/api_call_spec.rb` expected `'url' => 'http://www.example.com/api/v1/bacon'`;
  it now expects `'path' => '/api/v1/bacon'`. The specification changed (Scot approved storing the
  path only, 2026-12-16); nothing else in that example changed.
- Not changed: audit finding LL-b083d7b5c5 (only Scot closes findings); the superseded retention
  drafts and the counsel review (frozen records); the privacy page, which does not list API
  request records and calls logging "strictly anonymized" while these rows carry a user id
  (follow-up for Scot); `tmp_token` still sent in query strings (no longer stored here).
