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
- Credential responses (`/token`, `/oauth2/*`, `/auth/*`, `/saml/*`, `/api/v1/token/*`, `/api/v1/auth/*`,
  `config/routes.rb:72-95`): a compressed response that mixes a secret with attacker-chosen text can leak the secret
  by its length (BREACH). Excluded by path, as defence in depth; they are small, so nothing is lost.

(c) Cross-file claims the fix relies on.
- CONFIRMED `deflater.rb:68-70, 102`: with no `Last-Modified` header, the gzip header carries the current time, so the
  compressed bytes differ per request. If Deflater sat below `Rack::ETag` (plain `middleware.use`), the ETag would be
  computed on those bytes and change every time, breaking the 304s the client relies on (staging: 143 of 249
  `board_revisions` answers were 304s, 2026-11-01..12-12). So it is inserted BEFORE `Rack::ConditionalGet`: the ETag is
  computed on the uncompressed body and a 304 is decided before compression.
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
- Mutants: `middleware.use` (below ETag) -> 3 red, including the functional 304 (the ETag really changed); no `:if`
  -> the credential example red, also inside a full run. Restored from my copy (`cmp` identical).
- The credential example first failed only in a wider run: earlier `/token` requests had tripped `Rack::Attack` (a
  text/plain 429). It now uses a fresh in-memory throttle store, as `spec/features/throttling_spec.rb` does.
- Runs: `spec/requests`, `spec/routing`, `spec/lib/offline_shell_spec.rb`, `spec/controllers/session_controller_spec.rb`,
  `spec/controllers/boards_controller_spec.rb`, `spec/features/throttling_spec.rb`: 321 examples, 0 failures, 2 pending.
