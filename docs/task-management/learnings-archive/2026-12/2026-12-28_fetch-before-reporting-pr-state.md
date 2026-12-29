**Fetch before reporting a PR's state; a local ref is a cached copy.**
An agent reported #1630 as conflicted with CI not run, from an out-of-date copy of the branch; another session had
already merged develop and pushed on 2026-12-22, and the PR was clean and green. A push then failed as non-fast-forward, which is what
exposed it. Run `git fetch` (or read the PR from the API) right before any claim about a PR, its CI or a branch.
See `CLAUDE.md` ("Keeping your own error rate down", habit 3).
