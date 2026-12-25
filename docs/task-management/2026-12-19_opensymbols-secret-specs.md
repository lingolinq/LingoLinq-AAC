# 2026-12-19: specs fail locally when OPENSYMBOLS_SECRET is set (issue #1607)

Branch: `traci/test/opensymbols-secret-unset`

## How the secret reaches a test run

- `spec/spec_helper.rb:12-16` loads `.env.op.template .env.op.local .env .env.local` in that order
  with `Dotenv.load`, where the first file to set a key wins (dotenv 3.1.8). The template's `op://`
  reference for `OPENSYMBOLS_SECRET` therefore wins over `.env`, and the test-only
  `before_configuration` hook in `config/application.rb` deletes every `op://` value. So plain
  `bundle exec rspec` runs with the secret unset, even when `.env` holds a real one.
- The secret is set in a test run only when a real value is already in the process environment,
  which `Dotenv.load` never overrides:
  - rspec run under `op run --env-file=...`, or with the variable exported in the shell;
  - `bundle exec rake spec`: the Rakefile loads `config/application.rb`, whose loader
    (`config/application.rb:31-36`) reads `.env` before the template, and the rspec child process
    inherits the value.
- #1607 says the local `.env` alone is the trigger. That is wrong; corrected in a comment on the
  issue.

## Affected specs (develop `e1bfca6ee`, fake secret in the shell, fix disabled)

The six spec files #1607 names: 452 examples, 22 failures, every one on
`POST https://www.opensymbols.org/api/v2/token` (`generate_new_token`, reached from
`Board#process_suggested_symbols`):

- `spec/lib/spanish_library_boards_spec.rb:65`
- `spec/lib/system_board_sources_spec.rb:105, 170`
- `spec/lib/system_sidebar_boards_spec.rb:56, 77, 101`
- `spec/lib/vocal_flair_keyboard_folder_relinker_spec.rb:27, 45, 58, 73, 84`
- `spec/models/board_downstream_button_set_spec.rb:1059`
- `spec/models/board_spec.rb:1957, 2597, 2640, 2651, 2663, 2672, 2686, 6147, 6172, 6199`

Several of #1607's board_spec line numbers no longer point at these examples (develop moved). The
full suite was not run with the secret set, so other files may be affected too; the fix covers them
either way, since it unsets the variable for the whole run.

## Fix

`ENV.delete('OPENSYMBOLS_SECRET')` once at load in `spec/support/outside_services.rb`, so a local run
matches CI (no secret).

- Specs that test the token path set it themselves: `env_wrap` in `spec/lib/open_symbols_spec.rb:36`,
  `ENV` stubs in `spec/lib/uploader_spec.rb` and `spec/controllers/api/search_controller_spec.rb`.
  This runs at load, before their hooks, so it cannot undo theirs.
- The two fixes #1607 suggested do not work:
  - Stubbing the token POST lets the code go on to `GET /api/v2/symbols`, which is also unstubbed,
    and sends the specs down a different code path from CI.
  - Deleting the variable in a `before(:each)` breaks `spec/lib/open_symbols_spec.rb:37`:
    `env_wrap` is an `around` hook, which runs before `before(:each)`, so the delete would undo it.

## Verified (develop `e1bfca6ee`)

- Fake secret, fix disabled: the six files, 22 failures (list above).
- Fake secret, fix in place: the six files, 452 examples, 0 failures, 4 pending.
- Earlier on 2026-12-19 (develop `3417d79c4`), fake secret with the fix: those files plus
  `open_symbols_spec`, `uploader_spec` and `search_controller_spec`, 748 examples, 0 failures,
  4 pending. Without the secret: the three token-path files, 296 examples, 0 failures.

## Local setup note

Recent develop bumps gems (jwt 3.3.1, rubyzip 3.9.0); run `bundle install` before running specs
locally if the bundle predates them.

## Not done (out of scope)

- Nothing in CI pins the fix: CI never sets the secret, so removing the line would not fail a check.
- `lib/open_symbols.rb` caches the token through `RedisAccess`, which nothing the app loads defines
  (the only definition is a stub in the standalone script `test_opensymbols_integration.rb`; no gem
  in the bundle defines it), so the token is never cached and every board save that looks up suggested symbols asks
  OpenSymbols for a new one. Pre-existing and in production code; drafted as a separate issue.
