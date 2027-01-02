**A global cleanup hook must not run before the leak check that reports what it cleans.**
QUnit runs global `afterEach` hooks after the module's hooks, in reverse order of registration, and
ES imports are hoisted, so hook calls written in `tests/test-helper.js`'s own body register after
every imported helper. A cleanup that must run after the leak check goes in a module that registers
its hooks on import, imported before the leak check; a `beforeEach` cleanup would hide late work.
See `app/frontend/tests/test-helper.js`.
