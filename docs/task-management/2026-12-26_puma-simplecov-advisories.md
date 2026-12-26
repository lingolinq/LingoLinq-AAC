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
