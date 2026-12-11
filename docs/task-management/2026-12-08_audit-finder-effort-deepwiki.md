# 2026-12-08: audit finders: explicit effort, DeepWiki tool rename

## Ask
Before the Q4 `/audit-run`, Scot approved two small finder fixes from the "Is /audit-run up to
date?" review: set effort explicitly on the six finders, and fix the renamed DeepWiki tool.
He also approved a one-line DeepWiki use rule for the api and infra finders.

## Evidence (checked 2026-12-08)
- Subagent frontmatter accepts `effort`; Opus 5.5 defaults to medium effort and Anthropic's
  current prompting guide says to set effort explicitly for agentic work.
- DeepWiki MCP's question tool is now `ask_wiki_question` (server instructions and this
  session's tool list). Five finders and `compliance-officer` still allowlisted the old
  `mcp__deepwiki__ask_question`, so the question tool was not available to them.
- DeepWiki docs (docs.devin.ai/work-with-devin/deepwiki) state no refresh schedule for
  public repo wikis, so DeepWiki can lag `develop`. Findings must cite code at the audited
  commit, so DeepWiki is for third-party libraries only.

## Change
- `effort: high` on privacy, infra, api, dependency, accessibility and code-hygiene finders.
- `mcp__deepwiki__ask_question` -> `mcp__deepwiki__ask_wiki_question` in the five finders that
  list DeepWiki and in `compliance-officer` (same root cause).
- api and infra finders: one line limiting DeepWiki to third-party libraries.
- DOCUMENT-REGISTER: contentHash refreshed for the seven unattested agent rows (hash strings only).

## Not changed
- `audit-reports/FINDINGS.json` quotes the old tool name in one evidence snippet. It's a
  register row; only Scot changes recorded findings.
- Verifier (adversary) effort: lives in ai-company-brain, and the effort choice there is a
  question for Agent Model Router.
