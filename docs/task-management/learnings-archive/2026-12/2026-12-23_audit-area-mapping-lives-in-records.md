**Audit findings have no area field; the area mapping lives in the records repo.**
The findings register only records severity, frameworks and notes. Which of the four report areas
(Security, Privacy, Accessibility, Code health) a finding belongs to is computed by the records repo's
`scripts/finding_area.rb`, which the per-finder reports, the area reports and the Notion board sync all
share. Change the mapping there, never by hand in a report or in Notion. The step that runs it is in
`.claude/skills/audit-run/SKILL.md:434`.
