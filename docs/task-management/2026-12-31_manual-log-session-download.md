# Manual Log Session import always fails (2026-12-31)

Branch: `traci/fix/manual-log-session-download` (from `develop` 348d14ee1, which includes #1645).

## Problem

Manual Log Session ("Manually Add Session") never saves a session. The person sees "There was an
unexpected error importing the specified logs", and nothing is stored.

## Evidence

- Staging, 2026-12-31 03:42 and 03:43 UTC (synthetic account): the browser called
  `LingoLinq.Log.import(generate_obf(...), 'unspecified', ...)`. `POST /api/v1/logs/import` returned 200,
  the S3 upload returned 200, the progress went to `errored`, and the nonprod worker logged
  `RuntimeError: unrecognized type unspecified` at `lib/exporter.rb:560` (staging line).
- An anonymous GET of the uploaded file returned 403: the uploads bucket refuses unsigned reads.
- Production, 2026-11-28 06:38 UTC: one attempt, the same worker error
  (`[Progress#perform_action] Error in Exporter.process_log: RuntimeError: unrecognized type unspecified`).
  Read under a one-hour prod-logs PAM grant; no other attempt in the logs back to June 2026.

## Fact sheet

(a) Where the value is read (develop 348d14ee1).
- CONFIRMED `lib/exporter.rb:540-541`: `process_log` fetches `data` with `SafeHttp.get(data, timeout: 10).body`,
  unsigned and without a status check. The 403 body (S3 XML) becomes `data`.
- CONFIRMED `lib/exporter.rb:549-552`, raise at `:570`: for `'unspecified'`, `JSON.parse` of the XML fails, so
  `type = 'obl'` does not run, and `type ||= 'lam'` never assigns because `'unspecified'` is truthy. The
  `else` branch raises `unrecognized type unspecified`. The error message is a symptom; the cause is the
  unsigned fetch.

(b) All shapes `data` can hold at the fetch.
- An uploads-bucket URL from the remote-upload flow (`app/frontend/app/services/content-grabbers.js`
  `upload_for_processing`). This is the only live writer; `manual_log` always takes this route.
- Inline content (`params['content']`): no fetch; unaffected.
- Any other `http` URL is refused before scheduling by `valid_import_upload_url?` in
  `app/controllers/api/logs_controller.rb:250` (from #1645), which accepts only
  `imports/logs/<user>/upload-*.txt` in the uploads bucket (`lib/uploader.rb:1050-1059`).
- After the fetch: a success body (the uploaded file), or an error status (403 today; 404 if the object is
  missing; 5xx).

(c) Cross-file claims.
- CONFIRMED `lib/converters/utils.rb:117-119`: board import already signs with
  `Uploader.signed_internal_url(url).presence || url` and raises on `!response.success?`. Same pattern here.
- CONFIRMED `lib/uploader.rb:774-797`: `signed_internal_url` returns the URL unchanged for non-bucket
  URLs and never raises.
- CONFIRMED: #1645 (a70008c58) is on `develop` and not on `staging` or `main`. Signing a request-supplied
  URL is only safe behind its URL check, so this fix ships through develop, staging, then main, never as
  a hotfix.

## Decision

Sign the fetch and raise `failed to download log file (<code>)` when it fails. Leave the
`type ||= 'lam'` line alone: every live caller sends JSON, and changing it would turn the honest error
into a false "imported" with nothing saved.

Alternatives considered:
- Change the frontend to send `content` inline instead of uploading: avoids the fetch, but changes the
  upload flow, its size limits and the import status card. Larger and riskier.
- Also fix the type fallback: rejected above.

## Tests (red first)

- Signed fetch: strict expectations on `Uploader.signed_internal_url` and on `SafeHttp.get` with the
  signed URL; real `process_obl` saves one LogSession for type `'unspecified'`.
- Failed fetch: for `'unspecified'`, `'obl'` and `'lam'`, a 403 raises exactly
  `failed to download log file (403)`, no processor is called, and no LogSession or JobStash is written.
- Mutation that must make them fail: revert to the unsigned, unchecked fetch.

## Status

- [x] red tests (cfea6c011): 4 failed on the old code for the right reasons; the `unspecified` case
      raised the production error `unrecognized type unspecified`.
- [x] fix (e10b9d116): 4 new tests pass. The existing fake at `spec/lib/exporter_spec.rb:859` had no
      success status and failed the new check; Traci approved adding `success?: true, code: 200`
      (rule 14, 2026-12-31).
- [x] falsification: the red run above is the fix reverted (same tests, code before the fix).
- [x] specs: exporter, logs controller and import guard specs, 178 examples, 0 failures (local).
- [x] senior-dev pass on 7b55e1f90: approve. Every `SafeHttp.get` result carries `success?` and `code`
      (failures are `success?: false, code: 0`, `lib/safe_http.rb:297-305`), so no path reads the body
      unchecked.
- [x] adversarial pass on 7b55e1f90: ship with conditions; no Critical or High.
      - Medium (verified): accented letters (U+0080 to U+00FF) still fail. `btoa` uploads them as
        single Latin-1 bytes (`é` becomes byte `e9`); `JSON.parse` accepts them, then saving the
        LogSession raises `JSON::GeneratorError`. An honest error, not a false "imported". Widens the
        btoa follow-up: encode as UTF-8 before upload.
      - Low: a web-only rollback of the release would leave this signer behind the old, unchecked
        endpoint. Needs a rollback plus a crafted request with an unguessable key; not fixed (very
        unlikely), noted in the PR body: roll the worker back with the web.
      - Dev keeps failing after merge: dev and staging share one worker on the staging image. The
        check runs on staging after promotion.
- [ ] release check on staging after promotion

## Folded in: non-English characters (Traci, 2026-12-31)

A second adversarial pass reviewed the two findings and their fixes:
- `LingoLinq.Log.generate_obf` has two callers, `app/frontend/app/models/log.js:297` and
  `app/frontend/app/controllers/user/logs.js:250`. Both call it in the dialog's success handler, so a
  `btoa` throw is not caught: the dialog closes, no message shows, and the typed words are lost.
- Fix: `generate_obf` returns `new Blob([JSON.stringify(json)], {type: 'text/plain'})`. A Blob
  encodes strings as UTF-8 (MDN Blob constructor, checked 2026-12-31). `upload_for_processing`
  re-reads the file as a data URL and rebuilds it with the same bytes and the signed `text/plain`
  type (checked in Chrome by the review), and nothing reads the old Blob's shape.
- A server-side Latin-1 conversion was rejected: no native app has shipped, and the native shell
  copies the Ember build at build time.
- Red test `app/frontend/tests/unit/models/log-generate-obf-test.js`: "café" failed with
  `The encoded data was not valid`, "it’s" failed in `btoa`. Two cases, because a fix that only stops
  the throw would still pass a throw-only test.
- Rollback gap (Low): no worker-side gate. The PR body says this depends on #1645 and is never a
  hotfix candidate for main.

- Server spec feeds the UTF-8 labels as raw bytes, as the HTTP client returns them (9f9bdfeae).
- At 169620c02: exporter, logs controller and import guard specs 178 examples, 0 failures; Ember
  `--filter "Unit | Model | log"` 4 of 4; eslint 0 errors.
- Adversarial pass on the UTF-8 fix: ship. Its one Low (server spec) is closed by 9f9bdfeae.
- Adversarial pass on the PR before opening: push after wording edits (applied). Senior-dev pass on
  the final head 093f0ecb9: approve, no findings.

## Follow-ups (not in this PR)

- Imported OBL events have no `type`, so button stats skip them (`Exporter.process_obl`).
