# After #1420: lessons, test cleanup, CI speed margin (2026-12-01)

Traci, 2026-12-01: one PR for (1) the durable lessons from #1420 and #1447, (2) the tests that leave undestroyed
components with `document` listeners attached, (3) the CI speed margin (the two modules still about 2 s per test).

## Learnings consulted (Rule 0.8)

- learnings-archive/2026-10.md, "Do not set `speak_mode` on the real app-state in a test that is not about it": setting
  it runs `monitor_scanning` -> `check_scanning`, which starts `sync.send_update` and a 1000 ms `runLater` inside the
  test; answer a guard's read through a pass-through stub instead. Directly relevant to (3).
- No entry on undestroyed `factoryFor().create()` components (grep: account-rail, factoryFor, destroy the component).

## Plan

1. Lessons: create learnings-archive/2026-12.md (README shape: bold title, two to seven lines, one citation at HEAD).
2. Test cleanup: diagnose each test the late-work probe showed leaving `document` listeners (account-rail org mode,
   account-rail menu trigger name, user/board-detail trial through folders); fix in the test (destroy what it creates).
3. Speed margin: diagnose why `set-home modes start the home-board sync` and `app-state sync_send_utterance` still take
   about 2 s per test with the boot timers run early; fix per module without changing app timing.
4. One build at the end, targeted runs, mutants per fix.
