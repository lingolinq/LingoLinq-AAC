# Audit results reported in four areas

**Goal.** Keep running `/audit-run` as one combined audit, but always report its results in four
areas: Security, Privacy, Accessibility and Code health, with accessibility kept apart from security
and privacy (Scot's decision, 2026-12-23).

**What was there.** The records repo already had a per-finder renderer (six engineering reports),
last used in August. The register has no area field; a finding's area comes from a manual list, the
"Surfaced by <domain> finder" note, then its frameworks.

**Change in this repo.** `.claude/skills/audit-run/SKILL.md` Step 5 item 4 now runs the records
repo's `scripts/render-area-reports.rb` on every run; Step 6 adds a by-area headline; Step 8 says how
the four reports are published. The script, its spec, the shared area mapping and the Notion Area
column ship in the paired records PR, which must merge first.

**Not done here.** No app code changes. Nothing from the register is copied into this repo.
