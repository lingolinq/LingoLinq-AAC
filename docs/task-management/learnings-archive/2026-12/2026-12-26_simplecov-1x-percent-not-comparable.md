**SimpleCov 1.x reports a higher coverage percentage than 0.22 for the same tests.**
Moving from 0.22.0 to 1.3.3 took the same two spec files from 5.08% (2,794 of 54,991 lines) to 6.59%
(2,787 of 42,244). The tests cover about the same lines; 1.x counts fewer lines as relevant in files that no test loads.
Never compare a percentage or a per-file "before" from 0.22 with an "after" from 1.x: run both sides on the
same SimpleCov version. 1.x also writes its report line to stderr, not stdout.
The per-file comparison this affects is in `.claude/rules/testing.md`.
