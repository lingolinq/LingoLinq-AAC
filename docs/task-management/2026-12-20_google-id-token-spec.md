# A spec for Google sign-in ID-token verification (2026-12-20)

Branch `test/scot-google-id-token-spec-e92fd679`, from `develop` at `351f839d5`.
Follow-ups from the dual review of #1617 (jwt 3.2.0 to 3.3.1).

## Why

`GoogleOAuth.verify_id_token` (`lib/google_o_auth.rb`) is the only app path that
reaches the `jwt` gem: it calls `Google::Auth::IDTokens.verify_oidc`, which
decodes with jwt. No spec reaches it. `spec/lib/google_o_auth_spec.rb` covers
only `valid_return_origin?`, `enabled?` and `fetch_link`. The Google callback
examples in `spec/controllers/session_controller_spec.rb` stub
`GoogleOAuth.exchange_code`, so they stop before ID-token verification, and no
spec names `verify_id_token`, `verify_oidc` or `IDTokens` (checked on `develop`
at `351f839d5`). A googleauth or jwt bump that breaks Google sign-in
would pass CI.

## Shape of the code under test

- `verify_id_token(id_token)` calls
  `Google::Auth::IDTokens.verify_oidc(id_token, aud: client_id)`, raises
  `GoogleOAuth::Error, 'invalid_id_token'` unless the payload is a Hash, and
  turns `Google::Auth::IDTokens::SignatureError` and `AudienceMismatchError`
  into `GoogleOAuth::Error`.
- `client_id` is `ENV['GOOGLE_OAUTH_CLIENT_ID'].to_s.strip`.
- In googleauth 1.16.2, `verify_oidc` builds a `Verifier` with
  `key_source: oidc_key_source` (a `JwkHttpKeySource` for Google's certs URL)
  and `iss: OIDC_ISSUERS` (`accounts.google.com` and
  `https://accounts.google.com`).

## The spec

The spec stubs `Google::Auth::IDTokens.oidc_key_source` with a
`StaticKeySource` holding an RSA key made in the spec, so it never reaches the
network (`.claude/rules/testing.md`). It sets a fake client id with `env_wrap`.
Tokens are built from one `Time.now` read and expire an hour later, so the
clock cannot flake them. Cases:

- a valid token returns its payload;
- a token for another audience raises `GoogleOAuth::Error`;
- a token signed by another key raises `GoogleOAuth::Error`;
- a token with a non-numeric `nbf` raises `GoogleOAuth::Error`. This is the
  GHSA-gp6v-qjfx-hrxc case #1617 fixed: jwt 3.2.0 accepted it. A control
  example signs a numeric-`nbf` token with the same raw helper and expects it
  to be accepted, so a broken helper cannot pass as an `nbf` rejection.

The rejection examples also check the wrapped googleauth error (`cause`):
`AudienceMismatchError` for the wrong audience, `SignatureError` for the wrong
key and for the non-numeric `nbf`.

(`AuthorizedPartyMismatchError` cannot arise here: googleauth checks `azp` only
when one is passed, and `verify_id_token` passes only `aud`.)

## Found while writing it (not changed here)

`verify_id_token` rescues only `SignatureError` and `AudienceMismatchError`. An
`ExpiredTokenError` or `IssuerMismatchError` (both `VerificationError`
subclasses), or a `KeySourceError` when Google's certs cannot be fetched, passes the `rescue GoogleOAuth::Error` in
`SessionController#google_callback`, and no `rescue_from` in
`app/controllers/` catches it. The sign-in then ends on an error page instead of
the `auth_failed` redirect. It fails closed (no sign-in happens). It predates
this work and is outside this PR's scope; it is listed in the PR as a follow-up,
and the spec does not pin the current behaviour for those errors.

## Also in this PR

Wording fixes to `2026-12-20_jwt-nbf-advisory.md` and its learnings entry that
the round 2 Codex review of #1617 listed as Low.

## Verification

See the PR description.
