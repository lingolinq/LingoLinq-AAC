# 2026-12-05 Dark speak-mode board cut off at the bottom

Branch `traci/fix/dark-board-cutoff` from `develop` `835da73f0`. Found by Traci on the Mac (Chrome full screen)
while working on `traci/fix/board-picker-layout`, and split out of it.


- Symptom: on the Mac (Chrome full screen, 1728x990), the last button row of a dark board ran 30px past the window.
- Cause (measured): `.md-shell.md-shell--board-detail:not(edit):not(.md-board-detail--dark)` sets the shell's 2px
  top padding and `--bd-shell-pad-top`. Dark mode was excluded with the background, so the app-wide
  `.md-shell { padding-top: 3rem !important }` (30px at the 10px root) applied, and the layout's
  `height: calc(100dvh - --topbar-height - --bd-shell-pad-top)` did not subtract it. In develop since #625.
- Change: padding and variable moved to a rule that skips only edit mode; the background keeps the dark exclusion.
- Verified (on develop `4fb78681b`, before the split): dark board at 1728x990, 1440x820, 1280x720, 1024x700, 440x900: page height equals the window and the last row ends inside it.

## Canonical adversary review (2026-12-05)

Canonical `/adversary-review` (ai-company-brain `agents/adversary.md`). Preflight exit 0, `REVIEWED=working tree vs origin/develop (835da73f0a5ca6180e6a5dad5027cfbfc52a5fc1)`. Verdict: ship with follow-ups, 0 fix-before-merge. A second agent re-verified live on develop CSS with the changed rule injected:
- Fix works: dark speak at 1728/1440/1024 went from page 30px taller than the window (last row clipped 19-25px) to an exact fit; 390 unchanged in effect. Light speak, light edit, dark edit unchanged at five widths.
- Side effect (upheld, cosmetic): the always-dark /demo/speak page (templates/demo/speak.hbs:1) matches the rule, so its top padding goes 30px to 2px above 900px and 0 to 2px below. Nothing is cut off. Decision needed: accept, or exclude `.demo-board-page` in the same rule.
- No automated test guards viewport fit in dark speak mode.
- **Decision (Traci, 2026-12-05):** keep the demo page's new 2px top spacing; mention it in the PR body so reviewers expect it.
