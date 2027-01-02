**When a function has several reasons to refuse, log each one at the failure before choosing a fix.**
`open_visual_scene` returns false for speak mode off, the flag off, `modal.is_open()`, or a missing
scene. A temporary log of all four at the failing assertion (removed afterwards) named the stale
dialog flag, and `--query leakfields=1` in the same run named the test that set it. Without both,
the fix would have rested on a guess about which guard fired.
See `app/frontend/app/services/app-state.js:5557`.
