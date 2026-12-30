# 2026-12-19: specs fail locally when OPENSYMBOLS_SECRET is set (issue #1607)

Branch: `traci/test/opensymbols-secret-unset`

## How the secret reaches a test run

- `spec/spec_helper.rb:12-16` loads `.env.op.template .env.op.local .env .env.local` in that order
  with `Dotenv.load`, where the first file to set a key wins (dotenv 3.1.8). The template's `op://`
  reference for `OPENSYMBOLS_SECRET` therefore wins over `.env` at load time, and the test-only
  `before_configuration` hook in `config/application.rb` deletes every `op://` value.
- A real secret reached a test run three ways (the third is closed by this PR's `globals.js.erb`
  change):
  - rspec run under `op run --env-file=...`, or with the variable exported in the shell
    (`Dotenv.load` never overrides the process environment);
  - `bundle exec rake spec`: the Rakefile loads `config/application.rb`, whose loader
    (`config/application.rb:31-36`) reads `.env` before the template, and the rspec child process
    inherits the value;
  - `.env` itself, mid-run (found by the adversarial review, 2026-12-28):
    `app/assets/javascripts/globals.js.erb` ran a plain `Dotenv.load` in test, which loads `.env`
    from the current directory and re-adds every key missing from ENV. It runs when Sprockets
    compiles globals.js, which happens at the first layout render (`layouts/application.html.erb`
    includes it) when the asset cache is cold. In a full run, every spec after that render sees the
    real secret.
- #1607's original report (failures with `.env`, gone once the line was removed) was right. A
  comment posted 2026-12-22 said `.env` alone could not be the trigger; that comment was wrong and
  has been corrected on the issue. It came from a code reading of load order only, checked with
  targeted file runs that never rendered a layout.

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
full suite was not run with the secret set, so other files may be affected too; the two fixes below
cover them either way.

## Fix

Two parts, one for each way the secret gets in:

- `ENV.delete('OPENSYMBOLS_SECRET')` once at load in `spec/support/outside_services.rb`, for a
  secret in the process environment. A local run then matches CI (no secret).
  - Specs that test the token path set it themselves: `env_wrap` in
    `spec/lib/open_symbols_spec.rb:36`, `ENV` stubs in `spec/lib/uploader_spec.rb` and
    `spec/controllers/api/search_controller_spec.rb`. This runs at load, before their hooks, so it
    cannot undo theirs.
- `app/assets/javascripts/globals.js.erb` reloads `.env` in development only, no longer in test, so
  nothing puts the key back mid-run. `spec_helper.rb` already loads the env files for tests, so the
  reload only ever re-added keys the test setup had removed on purpose. Pinned by
  `spec/assets/globals_js_spec.rb`, which evaluates the template in a tmp dir holding a fake `.env`
  and checks the probe key stays unset. That spec runs in CI.
- The two fixes #1607 suggested do not work:
  - Stubbing the token POST lets the code go on to `GET /api/v2/symbols`, which is also unstubbed,
    and sends the specs down a different code path from CI.
  - Deleting the variable in a `before(:each)` breaks `spec/lib/open_symbols_spec.rb:37`:
    `env_wrap` is an `around` hook, which runs before `before(:each)`, so the delete would undo it.

## Verified

- Develop `e1bfca6ee`, fake secret in the shell: the six files, 22 failures with the delete
  disabled; 452 examples, 0 failures, 4 pending with it.
- Earlier on 2026-12-19 (develop `3417d79c4`), fake secret with the fix: those files plus
  `open_symbols_spec`, `uploader_spec` and `search_controller_spec`, 748 examples, 0 failures,
  4 pending. Without the secret: the three token-path files, 296 examples, 0 failures.
- 2026-12-28, after merging develop, the `.env` route: no secret in the shell, the real `.env`,
  cold asset cache (`tmp/cache/assets` removed), `extras:assert_js` placeholders, and
  `spec/controllers/boards_controller_spec.rb` (renders the layout) run before the six files.
  Summary lines only were printed. With the `globals.js.erb` fix: 490 examples, 0 failures,
  5 pending. With it reverted: 490 examples, 22 failures.
- `spec/assets/globals_js_spec.rb` failed before the `globals.js.erb` change (the probe key came
  back as the `.env` value) and passes after.

## Local setup note

Recent develop bumps gems (jwt 3.3.1, rubyzip 3.9.0); run `bundle install` before running specs
locally if the bundle predates them.

## Not done (out of scope)

- The `.env` reload also re-added other keys the test setup drops, such as `AWS_KEY` and
  `AWS_SECRET` (which flips the `Uploader.remote_upload_params` stub in `spec_helper.rb`); the
  `globals.js.erb` fix covers those too. Under `op run`, other template keys (for example
  `GOOGLE_TTS_TOKEN`, `IPLOCATE_API_KEY`) stay set for the whole run; whether any spec then makes a
  real request was not checked. Listed as a follow-up in the PR.
- The OpenSymbols token was never cached (`RedisAccess` is not defined in the app); fixed separately
  in #1649.
