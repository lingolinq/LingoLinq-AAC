# Verify current tool guidance

## Request and findings

Scot asked for Codex and Claude Code to verify current tool and platform information rather than rely on old recommendations. The repository's existing evidence rules cover checking code and claims, but do not specify current upstream sources, version/environment fit, or the difference between documented support and a tested result. The root instruction files require the Copilot copy to stay in sync.

## Scope and verification

Add the same rule to `CLAUDE.md`, `AGENTS.md`, and `.github/copilot-instructions.md`. No runtime, CI, configuration, or test changes.

Checked the three instructions at develop base `b666862af`. The edit is additive and the rule text matches in all three copies. Application tests are not applicable to a Markdown-only change.
