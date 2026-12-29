# Bump jwt to 3.3.1 for GHSA-gp6v-qjfx-hrxc (2026-12-20)

Branch `fix/scot-jwt-nbf-advisory-e92fd679`, from `develop` at `d6a50e683`.

## What was wrong

`security-scan` is a required check on `develop`. It failed on `develop` itself
from 2026-12-20 (after `89b669c87` and `d6a50e683`) and on the PRs re-run that
day (#1585, #1613). It last passed on 2026-12-19 (#1577).

The blocking step is `bundle-audit check --update` in `.github/workflows/ci.yml`
(`security-scan` job). Its log on #1585 head `034fc015e`:

> Name: jwt / Version: 3.2.0 / GHSA: GHSA-gp6v-qjfx-hrxc / Criticality: Low /
> Solution: update to '>= 3.3.1'

The ruby-advisory-db entry (`gems/jwt/GHSA-gp6v-qjfx-hrxc.yml`, read 2026-12-20)
dates the advisory 2026-11-24, CVSS 3.7: a present but non-numeric `nbf` claim
is coerced to `0` on decode, so the Not Before check passes. Patched in
`>= 3.3.1`. The CI run pulled an advisory database updated 2026-12-20, which is
why a November advisory turned the check red today.

The Brakeman step in the same job also prints warnings and exits 3, but it runs
with `continue-on-error: true`, so it does not fail the job.

## Where jwt comes from

Before #1617 it was not in the `Gemfile` (#1617 adds a floor; see "Gemfile
floor" below). `Gemfile.lock` pulls it in through `googleauth`
(`jwt (>= 1.4, < 4.0)`) and `signet` (`jwt (>= 1.5, < 4.0)`). No file under
`app/`, `lib/` or `config/` names `JWT`.

## Why 3.3.1 and not the latest

rubygems.org (read 2026-12-20) lists 3.3.1 (2026-11-24), 3.3.2, 3.4.0 and 3.5.0
(2026-12-19). 3.3.1 is the smallest version the advisory names as fixed, so it
is the smallest change that clears the check. Its only runtime dependency is
`base64`, the same as 3.2.0, so the bump itself changes only the version line;
the floor added later also adds a `jwt (>= 3.3.1)` line under `DEPENDENCIES`.

The only live use is Google sign-in: `GoogleOAuth.verify_id_token`
(`lib/google_o_auth.rb`) calls `Google::Auth::IDTokens.verify_oidc`, which
decodes with jwt. The app's server-side Google API calls (text-to-speech in
`app/controllers/api/search_controller.rb`, speech recognition in
`app/models/button_sound.rb`) pass an API key in the URL, so the googleauth and
signet signing paths are not reached.

jwt 3.3.0 reorganised its error classes (`UPGRADING.md` at `v3.3.1`). Its one
incompatible case is code that rescues `JWT::DecodeError`,
`JWT::IncorrectAlgorithm`, `JWT::UnsupportedEcdsaCurve` or `ArgumentError`
around `JWT.encode`. 3.3.1 also rejects more in `JWT.decode`: a non-numeric
`exp` or `nbf` when present, and a header that is not a JSON object
(`CHANGELOG.md` at `v3.3.1`). Its too-many-segments check is in
`JWT::EncodedToken`; `JWT.decode` already rejected extra segments in 3.2.0.
Google ID tokens carry a numeric `exp` and may omit `nbf`. The googleauth
verifier turns these rejections into `SignatureError`, which `verify_id_token`
already maps to `GoogleOAuth::Error`. In the installed gems:

- `googleauth-1.16.2/lib/googleauth/service_account_jwt_header.rb` calls
  `JWT.encode` with no rescue.
- `googleauth-1.16.2/lib/googleauth/id_tokens/verifier.rb` rescues
  `JWT::ExpiredSignature` and `JWT::DecodeError` around `JWT.decode`, which the
  upgrade notes say keep catching everything they caught before.
- `signet-0.21.0/lib/signet/oauth_2/client.rb` calls `JWT.encode` and
  `JWT.decode` with no jwt-specific rescue.

So none of them hits the one incompatible case.

## Other branches

`main` and `staging` also lock `jwt (3.2.0)`. No PR to either was open on
2026-12-20, so nothing is blocked there yet. The bump reaches them with the next
develop-to-staging freeze and release. If a hotfix to `main` is needed before
then, it needs the same bump first (lesson of 2026-11-20 in
`learnings-archive/2026-11.md`).

## Verification

All local, on 2026-12-20, ruby-advisory-db commit `f4554ca8` (the same one the
failing CI run used).

- Before the change, `bundle-audit check --update` exits 1 with the jwt 3.2.0
  finding as its only finding.
- After it, `bundle-audit check` prints "No vulnerabilities found", exit 0.
- `bundle install` fetched jwt 3.3.1 and `bundle lock` kept the version-line
  diff (before the floor was added).
- `googleauth` and `signet` load. `JWT.encode` and `JWT.decode` round-trip with
  RS256. Signet builds a three-segment signed assertion.
- `Google::Auth::IDTokens::Verifier` (the path `lib/google_o_auth.rb` reaches
  through `verify_oidc`) with a static test key: a valid token is accepted; an
  expired one raises `ExpiredTokenError`, a wrong audience
  `AudienceMismatchError`, a wrong key `SignatureError`. The same script on jwt
  3.2.0 gives the same four results.
- A signed token with `nbf` "never" is rejected on 3.3.1
  (`JWT::InvalidPayload`).
- RSpec was not run locally. No spec reaches `verify_id_token` or
  `verify_oidc`: `spec/lib/google_o_auth_spec.rb` covers only
  `valid_return_origin?`, `enabled?` and `fetch_link`. CI's suite therefore does
  not test the jwt path; the local verifier check above is the only direct
  coverage. A spec for it is listed as a follow-up in the PR.

## Gemfile floor (review round 1)

The dual review (Codex `gpt-6.2-sol` high, and the adversary agent) approved
`fd550578c`. The adversary pass pointed out the repo convention this PR first
missed: every earlier transitive security bump also adds a Gemfile floor tagged
`bundler-audit minimum` (ten of them, for example `gem 'addressable',
'>= 2.10.0'`, "transitive via signet"). This PR adds
`gem 'jwt', '>= 3.3.1', require: false` with that tag, next to `googleauth`.
`require: false` keeps boot loading the same gems as before.

Checked on scratch copies: with the floor, re-resolving a lockfile forced back
to `jwt (3.2.0)` moves it to 3.3.1; without the floor (control) the same
re-resolve keeps 3.2.0. With the floor, `bundle check` passes and `bundle-audit
check` prints "No vulnerabilities found".
