**A test that ends before the follow-up it triggers runs that follow-up for real, once its stubs are restored.**
A focus-words test stopped waiting when the AI notice opened. The gate then re-opened the dialog through the unstubbed
`modal.open`, so `modal.is_open()` stayed true for later tests, and a Visual Scenes test failed when a shard split moved the
module that happened to reset it. Wait for the last call the flow makes, as `waitsFor(function() { return opened.length > 1; })`
does (`app/frontend/tests/components/focus-words-article50-test.js`).
To find a leak like this: print the shared state when it changes, from `QUnit.testStart` and `QUnit.testDone`, in a copy of the
passing build and of the failing one. The first difference names the test that leaks and the one that was hiding it.
