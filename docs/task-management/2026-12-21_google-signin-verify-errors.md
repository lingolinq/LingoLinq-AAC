# Google sign-in: verification failures end on an error page (2026-12-21)

Branch `fix/scot-google-signin-verify-errors-c5ed3b40`, from `develop` at
`171ba726c`. Follow-up drafted in #1618. Auth area: `/fix-proposal` applies, and
the proposal gets an adversarial review before any code changes.

## The problem

`SessionController#google_callback` turns a failed Google sign-in into the
`auth_failed` redirect only when `GoogleOAuth.exchange_code` raises
`GoogleOAuth::Error`. Some failures raise other classes, which no `rescue_from`
in `app/controllers/` catches, so the request ends in an unhandled exception
(a 500 error page) instead of the normal "sign-in failed" message. Nobody is
signed in either way: it fails closed.

## Fact sheet

(a) Where is the error read?

- CONFIRMED `app/controllers/session_controller.rb:832-835`:
  `payload = GoogleOAuth.exchange_code(...)` then `rescue GoogleOAuth::Error`
  and `redirect_to google_auth_error_redirect('auth_failed', config)`. It is
  the only caller of `exchange_code` (`git grep` over `app lib config`).
- CONFIRMED `lib/google_o_auth.rb:135`: `exchange_code` calls
  `verify_id_token(body['id_token'])`, the only caller of `verify_id_token`.
- CONFIRMED `lib/google_o_auth.rb:142-143`: `verify_id_token` rescues only
  `Google::Auth::IDTokens::SignatureError` and `AudienceMismatchError` and
  re-raises `GoogleOAuth::Error`.
- CONFIRMED `app/controllers/application_controller.rb:12`: the only
  `rescue_from` is `Uploader::RemoteCredentialsMissing`.
- `session_controller.rb:1007` also rescues `GoogleOAuth::Error`, but it guards
  account creation in the signup-complete step
  (`app/models/concerns/google_authentication.rb`), not token verification.

(b) Every error that can leave `exchange_code` (googleauth 1.16.2,
`lib/googleauth/id_tokens/verifier.rb` and `key_sources.rb`):

| Raised | Where | Reaches the rescue today? |
|---|---|---|
| `GoogleOAuth::Error` (token endpoint non-2xx or no `id_token`) | `google_o_auth.rb:133` | yes |
| `SignatureError` (no key verifies; malformed; jwt `DecodeError` incl. future `nbf`, non-numeric `exp`/`nbf`) | verifier `decode_token` returns nil, then `verify` raises | yes (wrapped) |
| `AudienceMismatchError` | verifier `normalize_and_verify_payload` | yes (wrapped) |
| `ExpiredTokenError` (`JWT::ExpiredSignature`) | verifier `decode_token` | **no** |
| `IssuerMismatchError` | verifier `normalize_and_verify_payload` | **no** |
| `AuthorizedPartyMismatchError` | verifier, only when `azp` is passed | unreachable: `verify_oidc` is called with `aud:` only |
| `KeySourceError` (key endpoint non-2xx, unparseable JSON or keys) | `key_sources.rb` `refresh_keys` and key parsing | **no** |
| Network errors from the key fetch (`Net::OpenTimeout`, `Net::ReadTimeout`, `SocketError`, `Errno::ECONNREFUSED`, `OpenSSL::SSL::SSLError`, ...) | `key_sources.rb:272` `Net::HTTP.get_response`, not wrapped by googleauth | **no** |
| Network errors from the token exchange | `google_o_auth.rb:130` `Net::HTTP.start` | **no** |

All five `*Error` verification classes subclass
`Google::Auth::IDTokens::VerificationError`; `KeySourceError` does not
(`lib/googleauth/id_tokens/errors.rb`).

(c) Claims about other files:

- CONFIRMED: Sentry is configured (`application_controller.rb:105-112`), so
  today an unhandled exception here reaches Sentry. Turning it into a redirect
  removes that signal unless the fix logs it.
- CONFIRMED: no spec covers these errors. `spec/lib/google_o_auth_spec.rb`
  (from #1618) covers valid, wrong audience, wrong key and non-numeric `nbf`;
  `spec/controllers/session_controller_spec.rb` stubs `exchange_code`.
- CONFIRMED: the codebase already lists network error classes for a similar
  purpose (`app/models/concerns/subscription.rb`
  `INACTIVITY_MAIL_NETWORK_ERRORS`; `lib/safe_http.rb` rescues
  `Timeout::Error, SocketError, SystemCallError`).

## Proposal (before review)

Candidate A (recommended): keep `GoogleOAuth`'s contract "every sign-in
verification failure raises `GoogleOAuth::Error`".

- `verify_id_token` rescues `Google::Auth::IDTokens::VerificationError` (the
  base class: expired, issuer, and the two already handled) and
  `Google::Auth::IDTokens::KeySourceError`, and re-raises `GoogleOAuth::Error`.
- `exchange_code` rescues a short list of network errors around the whole
  exchange (its own POST and the key fetch inside `verify_id_token`):
  `Net::OpenTimeout, Net::ReadTimeout, SocketError, SystemCallError,
  OpenSSL::SSL::SSLError` (the shape `lib/safe_http.rb` uses plus the two
  `Net` timeouts and SSL), and re-raises `GoogleOAuth::Error`.
- Log one line for each wrapped error with its class only (no token, no
  message, no profile data), `Rails.logger.warn`, so a Google outage still
  shows in the logs once it no longer 500s.

Candidate B: add `rescue Google::Auth::IDTokens::VerificationError,
Google::Auth::IDTokens::KeySourceError, <network errors>` in
`google_callback`. Rejected: it spreads googleauth's error classes into the
controller and breaks `GoogleOAuth`'s single-error contract that the
controller already relies on.

Simplest alternative considered: `rescue StandardError` in `exchange_code`.
Rejected: it would turn real bugs (a `NoMethodError` in our own code) into a
silent "sign-in failed" and hide them from Sentry.

Risks:

- Losing Sentry visibility for Google outages (key or token endpoint down):
  mitigated by the warn log; see question 1.
- Rescuing too broadly: `SystemCallError` covers all `Errno::*`; inside these
  two HTTP calls that only means socket failures.

Questions not resolved:

1. Should the infrastructure failures (`KeySourceError`, network) also go to
   Sentry (`Sentry.capture_exception`), rather than only a log line? Sentry's
   CoppaSentryScrub and IP hashing already apply to this request.
2. Is the network list right, or should it reuse one existing constant?

Tests (red first), in `spec/lib/google_o_auth_spec.rb` and one controller
example:

- `verify_id_token` with an expired token raises `GoogleOAuth::Error` (cause
  `ExpiredTokenError`); today it raises `ExpiredTokenError`.
- wrong issuer: `GoogleOAuth::Error` (cause `IssuerMismatchError`).
- key source `refresh_keys` raises `KeySourceError`: `GoogleOAuth::Error`.
- key source `refresh_keys` raises `Net::OpenTimeout`: `GoogleOAuth::Error`.
- `exchange_code` when the token POST times out (`stub_request(...).to_timeout`):
  `GoogleOAuth::Error`.
- controller: `google_callback` with a real `exchange_code` (token endpoint
  stubbed with `stub_request`, key source stubbed) returning an expired token
  redirects to `/login?google_error=auth_failed`; today the example errors.

Mutations that must make them fail: remove `VerificationError` from the rescue
(expired and issuer examples fail); remove `KeySourceError` (key source example
fails); remove the network rescue (both timeout examples fail).
