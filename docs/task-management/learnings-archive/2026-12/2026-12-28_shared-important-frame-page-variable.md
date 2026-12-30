## 2026-12-28: To change one page's look inside a shared `!important` frame, add a variable with the old value as fallback

- **The workspace frame (`.md-workspace`, `.md-workspace--support`) sets padding, corners, border and shadow with
  `!important`, app-wide.** Beating it needs another `!important`, which Rule 0 forbids. The file already had the way
  out (`--md-workspace-margin-top`): write the declaration as `var(--name, <old value>)`, so every page renders as
  before, and set the variable on the one page's wrapper. Then measure another page that shares the frame (Support)
  to show it did not move.
- **A global `h2 { font-size: 25px !important }` sizes every `h2`.** A dialog-style title gets the app's `h3`
  (`.md-modal-title`), not a bigger fight with the `h2` rule.
- **Tiles that wrap their content one by one stop matching.** `flex-wrap` on each tile wraps only the tile whose label
  is too long ("Frustrating"), so one tile is taller and laid out differently. Pick one layout for the whole row at a
  width (face above label at 480px and below), and it holds for any label or translation.
- **Look and layout in separate scopes.** The drawer's rules were all `.beta-feedback-drawer …`, so the page drifted
  to an older look. Scoping the look to the form's own wrapper (`.beta-feedback-panel`) and only the compact spacing to
  the drawer keeps the two the same by construction.
- **A shared page wrapper (`.la-wrapper--support`) means a page-only change needs a page-only class.** Exclude the form
  from a shared rule with `:not(...)` on the original selector, or add a modifier to the page's own template.

See [board resize and beta feedback](../../2026-12-21_board-resize-and-beta-feedback.md), Part 3.
