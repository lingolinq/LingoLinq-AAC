# Image proxy: end a redirected download through libcurl

Branch `traci/fix/proxy-redirect-callback`. Found while diagnosing the libcurl worker crashes
(`2026-11-29_libcurl-worker-crash.md`). This is a separate defect, **not** the crash fix.

## Defect

`Api::SearchController#get_url_in_chunks` left its `on_body` block with `return` when a response redirected. The block
runs inside libcurl (Ethon `Curl.easy_perform`). ffi 1.17.3 guards callbacks against exceptions only (`rb_rescue2` on
`rb_eException`, `ext/ffi_c/Function.c`), so the `return` jumps out through libcurl's C frames: undefined behaviour, and
the curl handle is abandoned with its connection. On dev's image (libcurl 7.88.1) that was about 3 open files per
redirect, not freed by frequent GC. No service has logged "Too many open files" since 2026-11-15. 3,271 such jumps among
160,279 ordinary requests did not crash, so it is not shown to cause the worker crashes.

## Fix

Record the redirect, answer `:abort` from `on_body` (Ethon turns it into a -1 write result), skip the failed-download
checks in `on_complete`, and return `['redirect', url]` after `request.run`. Callers see the same result.

Other candidates: raising an exception to leave the block (ffi handles it, but the handle is still not returned to the
pool); upgrading Ethon (its rescue also covers exceptions only, so the `return` would remain).

## Test

`spec/controllers/api/search_controller_spec.rb`, "with a real request to a local server": redirect by Location, redirect
by 302 Link, and a plain image, each asserting the result and that the handle went back to `Typhoeus::Pool`. The existing
redirect example uses a fake request and cannot see this. Red before the fix: both redirect examples, 0 handles returned.
Mutants caught: `return` restored in the Location branch; the `on_complete` guard removed.
