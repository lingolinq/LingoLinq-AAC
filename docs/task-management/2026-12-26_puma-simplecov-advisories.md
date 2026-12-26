# Bump puma to 7.2.5 and simplecov to 1.3.3 for the advisories failing security-scan

Branch `claude/project-thread-5vquw0`, from `develop` at `c43c8c683`.

## What was wrong

`security-scan` failed on PR #1660 (head `54e019053`) at the `bundle-audit check --update` step
of `.github/workflows/ci.yml`. That PR changes no gems. A local `bundle-audit check --update` on
`develop` (ruby-advisory-db commit `61b180c61`, updated 2026-12-26 09:39 -0500) reports:

| Gem | Advisory | Fixed in |
|---|---|---|
| puma 7.2.3 | GHSA-7q89-p6pc-544r: control server returns stack traces without the control token | 7.2.4 |
| puma 7.2.3 | GHSA-9v95-fm6g-2gj5: request logger writes `REMOTE_USER` unescaped | 7.2.4 |
| puma 7.2.3 | GHSA-r3wq-wqc8-m4pv: SSL bind with the `localhost` gem's certificate ignores `verify_mode` | 7.2.4 |
| puma 7.2.3 | GHSA-rhp6-mwcq-4p4c: error log includes unescaped request data | 7.2.4 |
| puma 7.2.3 | GHSA-w67v-xw8r-x55m: request path parsing lets requests bypass proxy URL rules | 7.2.4 |
| simplecov 0.22.0 | GHSA-v34c-wjr3-v6v9: resultset filenames with `..` are read into the report | 1.3.3 |

## Versions chosen (rubygems.org, read 2026-12-26)

- **puma 7.2.5** (2026-12-23), the newest 7.2.x. 7.2.4 and 7.2.5 list security fixes only in
  https://github.com/puma/puma/blob/v7.2.5/History.md. 7.2.5 also fixes GHSA-g9rf-rjhq-wqqj
  (tiny request chunks can stall other connections) and GHSA-9qvr-mjr2-xx79, which bundle-audit
  does not list yet. 8.x is a separate major upgrade.
- **simplecov 1.3.3** (2026-12-22), the smallest version that clears the advisory. 1.4.0 came out on
  2026-12-25 with a large set of new features this repo does not use.

Each `Gemfile` floor moves to the chosen version, so a later relock cannot go back.

## What the simplecov major version changes here

The only use is `SimpleCov.start 'rails'` in `spec/spec_helper.rb:20`. There is no `.simplecov`, no coverage
threshold and no `:nocov:` comment, and CI does not read the report, so nothing needed migrating. simplecov 1.x
builds in `simplecov-html` and `simplecov_json_formatter` and no longer needs `docile`, so those three leave the
lockfile. The percentage is counted differently: the same two spec files report 5.08% (2,794 of 54,991) on 0.22.0
and 6.59% (2,787 of 42,244) on 1.3.3. Changelog read 2026-12-26:
https://github.com/simplecov-ruby/simplecov/blob/main/CHANGELOG.md

## Verification (Ruby 3.4.13)

- `bundle-audit check`: "No vulnerabilities found" (six advisories on `develop`).
- `bundle exec puma -C config/puma.rb` with 2 workers: puma 7.2.5 boots, `/api/v1/status/heartbeat` returns 200,
  and it stops cleanly on TERM. It prints the same `on_worker_boot` deprecation notice as 7.2.3 (see follow-up).
- Full RSpec suite in the three CI shards: 10,086 examples (three are the shard sentinel), 10 failures. The same
  10 fail on `develop`, and both causes are this container: ImageMagick had no SVG module (9) and AWS credentials
  were set in the environment (1). With the module installed and the credentials unset, those spec files pass on
  this branch (33 examples, 0 failures).
- The Ember suite was not run locally; this PR's CI runs it whole.

## Follow-up (not in this change)

Puma 8 removes `on_worker_boot`; `config/puma.rb` needs `before_worker_boot` before that upgrade.
