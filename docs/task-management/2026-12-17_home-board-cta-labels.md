# #1032: "Set as Home Board" buttons that copy without asking say so

Branch `traci/fix/home-board-cta-labels`, from develop `ffaaa4fc5`.

## Decision (Traci, 2026-12-17)

Option 4 of four: guided paths keep copying in one click but their label says a copy is made; the board page's
"Set Home Board" dialog keeps both choices ("Use the Existing Board" / "Make My Own Copy"). Behaviour does not change;
labels do. No feature flag (a wording fix to shipped buttons).

## Inventory (develop `ffaaa4fc5`, read 2026-12-17)

Every surface that sets someone else's board as a home board:

| Surface | Label | Behaviour |
|---|---|---|
| Board preview, pick mode (`board-preview.hbs:102-103`; tour picker or `recommend` preview, `board-preview.js:163`) | "Set as Home Board" (`set_as_home_board_cta`) | copies or reuses an owned copy, no question (`board-preview-overlay.js:339`, `utils/board-copy.js:129`) |
| Trial bar (`trial-bar.hbs:7-12`) | "Use this board" / "Use this board for %{user_name}" | same helper, no question (`trial-bar.js:82`) |
| Modern Boards page Set Home Board mode; Basic "Assign/Change Home Board" (`utils/basic_home_assign.js`) | dialog `confirm-home-board-copy` | asks; copy is the only way on |
| Board Actions (`board-actions.js:233`), Basic opener (`controllers/application.js:1034`), board page menu (`controllers/user/board-detail.js:8448`) | dialog `set-as-home` | asks; "Use the Existing Board" or "Make My Own Copy" |
| Start talking now (`utils/tours/start_talking.js`) | no button of its own for the copy | sign-up starter path; out of scope |

The issue's own line numbers (2026-09-20) are stale; the table above is current.

## Learnings consulted

- `learnings-archive/2026-12.md` 2026-12-06 "check reachability before designing a fix": each row above was traced from
  its template condition.
- `learnings-archive/2026-12.md` 2026-12-08 sticky notices: not touched by a label change.

## Open

- Exact wording: waiting on Traci.
- New i18n keys: translations are Omer's (#1525); post the new keys there with Traci's OK.
