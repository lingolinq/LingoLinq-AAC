**The Codex connector reviews a PR once; a later push is unreviewed.**
The Codex GitHub connector reviews a PR when it is marked ready, and did not re-review later pushes on #1585 or #1617:
its summary comment's `codex-review-state:v1` kept the earlier `commit_sha` for hours. An audit of the PRs merged into
`develop` from 2026-11-07 to 2026-12-21 found its last reviewed commit was not the merged head on most of them. Before
counting the connector as a PR's review, compare that `commit_sha` with `gh pr view <n> --json headRefOid`; for a
later push, run a `/review-pr` pass on the final head (a `@codex review` comment posts as you, so ask first).
See `docs/task-management/2026-12-21_review-tiers-adversary-pass.md`.
