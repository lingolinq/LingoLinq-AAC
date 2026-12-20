# 2026-12-19: specs fail locally when OPENSYMBOLS_SECRET is set (issue #1607)

Branch: `traci/test/opensymbols-secret-unset`

## Verified

- With a real-looking `OPENSYMBOLS_SECRET` in the shell (`env OPENSYMBOLS_SECRET=fake-test-secret`),
  18 of the specs listed in #1607 fail on `develop` (`3417d79c4`) with
  `WebMock::NetConnectNotAllowedError` on `POST https://www.opensymbols.org/api/v2/token`
  (`lib/open_symbols.rb`, `generate_new_token`). One of #1607's 19 line references now points at a
  different example.
- Fix: `ENV.delete('OPENSYMBOLS_SECRET')` once at load in `spec/support/outside_services.rb`, so a
  run matches CI (no secret). Specs that test the token path set it themselves (`env_wrap` in
  `spec/lib/open_symbols_spec.rb`, `ENV` stubs in `uploader_spec` and `search_controller_spec`);
  this runs at load, before their hooks. A per-example reset would not work: `env_wrap` is an
  `around` hook, which runs before `before(:each)`.
- After the fix, with the fake secret set: those specs 0 failures; the full files they live in plus
  `open_symbols_spec`, `uploader_spec` and `search_controller_spec`: 748 examples, 0 failures,
  4 pending. Without the secret: the three token-path files, 296 examples, 0 failures.

## Not verified (stopped here, Rule #0.13)

- How the secret reached the test environment on 2026-12-18. Today, with a clean shell, a probe
  shows it unset in test even though `.env` line 19 holds a real 25-character value, and
  `Dotenv.load` (dotenv 3.1.8) applies files in order with the first file winning, which should
  let `.env` win over `.env.op.template`'s `op://` reference. Something else unsets it, or
  yesterday's shell had it exported; not traced.
- #1607 says the local `.env` is the trigger. That is unverified and probably wrong; the verified
  trigger is a real value in the shell environment (for example, rspec run under `op run`). The
  issue needs a correcting comment.
- Two self-inflicted errors in this task (the issue's `.env` claim, and a wrong "last file wins"
  reading of a `Dotenv.parse` probe), so the work stopped before the PR, per Rule #0.13.
