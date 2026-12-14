# Compress the app's own responses (gzip)

Date: 2026-12-12. Fix 1 of the proposal "Making boards load instantly"
(https://claude.ai/artifact/DrrLHAnFtmR6tfrS9gH6BJ). Decision (Traci, 2026-12-12): compress in the Rails app.
Infra/deploy config, so `/fix-proposal` and dual review apply.

## Symptom (production, read-only, 2026-12-12)

- `curl -H 'Accept-Encoding: gzip, br'` on API responses gets no `content-encoding`: the app never compresses.
- The first request for the Vocal Flair 60 set (`/api/v1/boards/<key>/tree?offset=0`) is 1,115 KB; gzip would make it
  161 KB, Brotli 114 KB. The opened board alone (`?root_only=1`) is 73 KB, 11 KB gzipped.
- Entering a set waits for the whole set's board data (up to 8 s, `app/frontend/app/utils/board_set_entry.js:14`),
  kept on purpose (Traci, 2026-12-12), so this payload decides the first-visit wait. On slow 3G the home board took
  89 s, 83 s of it board data.

## Fact sheet

(a) Where responses leave the app.
- CONFIRMED (`bin/rails middleware`, test env): no compression middleware. Order: ... `Rack::Head` (23),
  `Rack::ConditionalGet` (24), `Rack::ETag` (25), `Rack::TempfileReaper`, `Rack::Attack` (x2), `WriteFreeze::Middleware`,
  routes.
- CONFIRMED: precompiled static assets are already served gzipped by `ActionDispatch::Static` (`/assets/*.css` and
  `*.js` answer `content-encoding: gzip` on production); `Rack::Deflater` skips any response that already has a
  `content-encoding` (`rack-3.2.9/lib/rack/deflater.rb:139-142`).

(b) Every shape a response can take.
- JSON from the API (the target), HTML app pages, plain text.
- Binary: `send_data`/`send_file` of OBF zips (`boards_controller.rb:977`), PDFs (`logs_controller.rb:325`), proxied
  images (`search_controller.rb:424`, `users_controller.rb:1238-1276`), beta feedback recordings
  (`beta_feedback_recordings_controller.rb:80`). Already compressed formats: excluded by an `:include` list of text
  types.
- 304s and empty bodies: Deflater skips them (`deflater.rb:139`).
- Credential responses: a compressed response that mixes a secret with attacker-chosen text can leak the secret by
  its length (BREACH), but only with a credential the browser sends on its own (a cookie). The API takes only bearer or
  parameter tokens, so its responses are compressed even when they carry a token. Excluded as defence in depth: the
  sign-in endpoints (`config/routes.rb:72-97`), a user's valet_credentials, and the cookie-protected Resque admin pages
  under `/jobby` (the final list is in the initializer; review rounds 1 and 2 below).

(c) Cross-file claims the fix relies on.
- CONFIRMED (corrected by the review): `Rack::ETag` only tags a body it can read whole (`rack/etag.rb:31`, `to_ary`),
  and Deflater's gzip body is a stream (`deflater.rb:99`). If Deflater sat below `Rack::ETag` (plain `middleware.use`),
  responses would carry no ETag at all, breaking the 304s the client relies on (staging: 143 of 249 `board_revisions`
  answers were 304s, 2026-11-01..12-12). So it is inserted BEFORE `Rack::ConditionalGet`: the ETag is computed on the
  uncompressed body and a 304 is decided before compression. (The first draft said the ETag would change on every
  request because gzip stamps the time; the effect, no 304s, is the same, the cause was not.)
- CONFIRMED `deflater.rb:58-61`: it adds `Vary: Accept-Encoding`; caches keep the two forms apart.

## Proposal

1. **`Rack::Deflater` before `Rack::ConditionalGet`** (chosen), gzip only (Rack has no Brotli), with an `:include`
   list of text content types and an `:if` that skips credential paths. One initializer.
2. Compress at the edge (load balancer or CDN in front of Cloud Run). Rejected by Traci for now: new infrastructure.
3. Brotli via a gem (`rack-brotli`): ~30% smaller than gzip on this payload, but a new dependency; possible follow-up.

Risks: CPU per response (gzip of 1.1 MB is milliseconds); a streaming response is compressed chunk by chunk with
`sync: true` (Rack default).

## Test (red first)

`spec/requests/response_compression_spec.rb`: a JSON API response is gzipped with `Vary: Accept-Encoding` and
decompresses to the same body; no `Accept-Encoding` gets it plain; a conditional request still gets a 304; a
credential path is not compressed; Deflater sits before `Rack::ConditionalGet`; binary types are not in the list.
Mutants: no middleware; `middleware.use` (below ETag); no `:if`.

## Not covered

- `Rack::Attack` appears twice in the middleware stack (positions 27 and 28), which may count each request twice
  against the rate limits. Separate issue (follow-up draft in the PR).
- Brotli; the 1.1 MB gzipped `application-*.css`.

## Result

- `config/initializers/response_compression.rb`: `Rack::Deflater` inserted before `Rack::ConditionalGet`, with
  `ResponseCompression::COMPRESSIBLE_TYPES` (text types) and an `:if` that skips `ResponseCompression::CREDENTIAL_PATH`.
  The path pattern was checked against 16 paths, including near-misses that must still compress (`/tokens`,
  `/authors`, `/api/v1/tokenizer`).
- Red first: 4 of 6 examples failed on develop (no compression, no middleware); the 304 and credential examples
  passed there, as guards.
- Mutants: `middleware.use` (below ETag) -> 3 red, including the functional 304 (no ETag at all, see the fact sheet); no `:if`
  -> the credential example red, also inside a full run. Restored from my copy (`cmp` identical).
- The credential example first failed only in a wider run: earlier `/token` requests had tripped `Rack::Attack` (a
  text/plain 429). It now uses a fresh in-memory throttle store, as `spec/features/throttling_spec.rb` does.
- Runs: `spec/requests`, `spec/routing`, `spec/lib/offline_shell_spec.rb`, `spec/controllers/session_controller_spec.rb`,
  `spec/controllers/boards_controller_spec.rb`, `spec/features/throttling_spec.rb`: 321 examples, 0 failures, 2 pending.

## Adversarial review (2026-12-12) and what changed

Verdict: ship, four Low (report `/tmp/claude-1000/s/909682524579/scratchpad/adversary-compress.md`, may be cleared).
- **F2, credential paths incomplete:** `/wait/token` (an access token, `session_controller.rb` `token_wait`),
  `/api/v1/users/:id/valet_credentials` (a password, `users_controller.rb:47-51`) and the cookie-protected Resque
  admin pages under `/jobby` were still compressed. Added to `CREDENTIAL_PATH`, with a table-driven spec over 22
  paths (14 skipped, 8 look-alikes compressed). Against the old pattern exactly those 4 examples fail.
- **F3, wrong stated cause:** fixed in the initializer comment, this log and the lesson (see the fact sheet).
- **F1, accepted:** a client that refuses both gzip and identity (`Accept-Encoding: identity;q=0`) gets Rack's 406
  after the controller ran (a write still happens). No browser, WebView or native shell sends that; scanners might.
- **F4, follow-up:** `/locales/*.json` (en.json is about 600 KB) is a static file served by `ActionDispatch::Static`
  above Deflater, which only serves precompressed text, JS and SVG, so the locale file still loads uncompressed on a
  first visit. Options: precompress locale files at build and widen Static's types, or move Deflater above Static.
- Runs: the spec 28/28; mutants as before plus the old pattern.

## Senior-dev review (`/review-pr`, 2026-12-12)

REVIEWED=range origin/develop (1bb9a5edd206d934854c28263bb5d06d3ec210b2) ... HEAD (a3953b9869e428ae9c79786f1021063db1d6c80a) in /home/tracid/LingoLinq-AAC-compress

Verdict: approve with comments. No Critical, High or Medium. Low: the spec's header comment still gave the old
cause for the middleware placement (fixed after the review). Note: the reviewer reads only the diff, so it cannot
confirm the credential list is complete; that sweep was the adversarial review's (it found the three added paths).
Both halves of the dual review are done.

## Adversarial review round 2 (2026-12-12) and what changed

Verdict: ship with one condition (report `/tmp/claude-1000/s/909682524579/scratchpad/adversary-compress-round2.md`, may
be cleared). Re-checked and applied:
- **Medium, the `/jobby` exclusion never fired:** Deflater checks `:if` after the app answers, and for the mounted Resque
  app Rails has moved `/jobby` into `SCRIPT_NAME` (`PATH_INFO` reads `/overview`). `compress?` now matches
  `SCRIPT_NAME + PATH_INFO`. New: a unit row with a mount point and a request-level `/jobby/overview` example (admin
  constraint stubbed, `.test` host for Sinatra's host check). With `PATH_INFO` only, 2 examples fail.
- **Low, "every credential path" was not every path:** `/api/v1/users/self` (a long-lived user token), sign-up,
  password reset and 2FA setup also return secrets. Not added: the API takes only bearer or parameter tokens, so BREACH
  does not apply, and excluding `/api/v1/users/self` would stop compressing the main user endpoint for nothing. The
  initializer, spec and lesson now state the narrower claim (sign-in endpoints and the cookie-protected admin pages).
- **Low, regex mutants the table missed:** added rows (a credential word in a later segment of an ordinary path,
  `/oauth2x`, `/samlx`, `/wait/tokens`, `/api/v1/token`, a valet path one segment deeper). Each of six regex mutants
  (no `\A`, no `\b` after `wait/token`, no `/` after `oauth2` or `saml`, no `\z` in the api group, `.+` for `[^/]+`) now
  fails at least one example. (My first mutant run garbled four substitutions through shell quoting; rerun with literal
  replacement. Counted toward the Rule #0.13 stop.)
- **Low, wording:** the initializer's ETag sentence, this log's mutant note and the fact sheet's credential list fixed.
- Runs: the spec 37/37.

## Adversarial review round 3 (2026-12-12, on `12eba9e10`) and what changed

Verdict: ship; no fix-before-merge finding. It traced the env Deflater's `:if` receives through the full stack: every
Resque page arrives as `SCRIPT_NAME="/jobby"` and is not compressed; normal routes have an empty `SCRIPT_NAME`; when
Resque passes a request back (`X-Cascade: pass`) or the admin constraint fails, Rails restores the full path, so the
concatenation still reads it. Route sweep: 27 routes excluded, none returns board data. Two Lows, both applied:
- **The request-level `/jobby/overview` example could pass without Resque answering:** with the admin constraint
  unstubbed, the app's own HTML page answers (also 200, HTML, uncompressed). It now also expects Resque's `<title>`.
  Falsified: without the stub it fails on that line.
- **Wrong stated mechanism in the spec comment:** Sinatra checks the host when it runs as development (`APP_ENV` and
  `RACK_ENV` unset, as in the spec run), not "outside production". Comment corrected.
- Noted, not changed: if the app were ever served under a sub-path (`SCRIPT_NAME` set by the server), the `\A/` anchor
  would stop matching and the excluded paths would be compressed. Nothing sets it today.
- Runs: the spec 37/37; the wider set (requests, routing, offline shell, session, boards, throttling) 352 examples,
  0 failures, 2 pending.

## Senior-dev review, final head (`/review-pr`, 2026-12-12)

REVIEWED=range origin/develop (1bb9a5edd206d934854c28263bb5d06d3ec210b2) ... HEAD (5ec1e86751278a63cc800d00fe8ad596b812600f) in /home/tracid/LingoLinq-AAC-compress

Verdict: approve. No Critical, High or Medium. Low, not changed: the same ETag with and without gzip is right only
for a weak validator (Rack::ETag's `W/`); the spec does not pin the prefix.
