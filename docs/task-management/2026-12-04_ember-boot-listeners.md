# Five document/window listeners left by every Ember test's app boot

Branch: traci/fix/ember-boot-listeners (off origin/develop 298e87e53). Item 2 of
~/ci-speed-handoff/NEXT-SESSION-open-items-2026-12-01.md.

## Question

Every Ember test leaves exactly 5 `document`/`window` listeners attached after teardown (found by the temporary
diagnostic in 2026-12-01_after-1420-cleanup-and-margin.md, "Test cleanup: undestroyed components"). Which code adds
them, and does any of their handlers change state in a later test?

Already ruled out (2026-12-02 handoff): the app's initializers and instance-initializers. keyboard-activation.js and
offline-shell.js add listeners and clean up with registerDestructor; no other initializer adds any.

Learnings consulted: learnings-archive/2026-12.md ("An object made with owner.factoryFor(...).create() is not
destroyed with the owner").

## Log

### Sources named (CONFIRMED, temporary diagnostic, never committed)

Rebuilt the diagnostic from the #1449 log: wrap `EventTarget.prototype.addEventListener`/`removeEventListener` for
`window` and `document`, record the registering test and `new Error().stack`, and at `QUnit.testDone` list the
listeners that test left attached. Run: `--filter "session_user_wait"` (6 tests). Every test after the first left
exactly 5, always these:

| Listener | Added by | Handler guard |
|---|---|---|
| `window` `lingolinq-domain-settings-sync` | `app/frontend/app/services/app-state.js:262` (`setup()` from `init`) | `_domainSync` returns when `_this.isDestroyed \|\| _this.isDestroying` |
| `window` `online`, `window` `offline`, `document` `online`, `document` `offline` | `app/frontend/app/services/persistence.js:4188` `_setupOnlineListeners` (run from `init`'s `runLater`, :198-203) | each returns when `_this.isDestroyed \|\| _this.isDestroying` |

None are in an initializer, so the 2026-12-02 ruling-out was right. The first test of the page also left module-load
listeners (`services/content-grabbers.js` dragover, change, paste, drop, keydown; `utils/speecher.js` pointerdown;
a capabilities `deviceready`): once per page, not per boot. The same five sources were listed in
2026-10-05_ci-test-stalls.md ("Native window/document listeners: +6/test"); keyboard-activation, the sixth, was fixed
in #1420.

### Do the handlers act in a later test? No (CONFIRMED)

Temporary probe (two tests in one `setupTest` module, never committed). Test 1 boots, waits for `settled()`, and shows
the listeners are live: a `window` `offline` event sets that instance's `persistence.online` to false, and the domain
sync event replaces its `appState.domain_settings`. Test 2 (new boot) asserts the first boot's persistence and app-state
are `isDestroyed`, dispatches `online`/`offline` on both targets and the domain sync event, and asserts the first
instances' `online` and `domain_settings` are unchanged. Result: 2 passed.
Mutant: the `isDestroyed` guard removed from persistence's `window` `offline` handler. Test 2 then failed with
"Assertion Failed: calling set on destroyed object: <frontend@service:persistence>.online = false", so the probe sees
a handler that acts. Reverted.

Decision (per the handoff plan): a handler that only reads and returns is recorded, not fixed. No source change.
What remains is a cost, not a state leak: each closure keeps a destroyed service reachable, and every later
`online`/`offline` event runs one no-op handler per earlier test. The #1109 diagnostics found heap flat after test
~1,100, so this is not shown to matter.

Side note (not pursued, out of scope): the probe's first version also looked up `service:persistence` in test 2 and
awaited `settled()`; that hung to the 15 s timeout. Test 1 had dispatched artificial `online`/`offline` events, which
the app never does in tests; whatever that started is a probe artefact unless seen without them.
