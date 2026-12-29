**A file every PR appends to conflicts in every open PR after each merge.**
When each PR adds its entry to the end of one shared file, every merge to develop changes
that end, and git cannot order two insertions at the same spot, so every other open PR that
touched the file goes CONFLICTING. On 2026-12-19 this hit seven PRs at once, most of them
twice in one day. Give each contribution its own file instead (one file per lesson,
underscore after the date so `.gitignore` does not drop it).
See `docs/task-management/learnings-archive/README.md`.
