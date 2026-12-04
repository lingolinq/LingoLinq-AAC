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
