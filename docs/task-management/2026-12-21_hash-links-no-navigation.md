# 2026-12-21: `href="#"` links no longer follow "#"

Branch: `traci/fix/hash-links-no-navigation` (from develop a46037c7c).

## Problem

Since #625 (2026-07-17) replaced `{{action}}` with hand-rolled `ctrlAction` helpers, the
application controller's `ctrlAction` (`app/frontend/app/controllers/application.js`) pops the
event but never calls `preventDefault()`. On an `<a href="#">` the browser then follows "#".
After the first popstate of a page load, Ember's HistoryLocation answers each later one with
`router.handleURL(...)`, which aborts a page change the click started. Touch, dwell, gaze and
scanning clicks are synthetic and fire that popstate before the transition finishes, so they
hit it every time. Seen on dev: Exit Boards after two earlier `#` clicks stays on the board.
#1603 fixed four links with `ctrlActionPrevent`; 88 `ctrlAction` links in `application.hbs`
remain.

## Inventory (develop a46037c7c)

Investigation notes: `~/lingolinq-handoff/2026-12-19-hash-links/FINDINGS.md`.

| Group | Links | Already blocks "#" |
|---|---|---|
| `application.hbs` `ctrlAction` | 88 | no (this PR) |
| `components/page-footer` Support, Language | 4 | no (this PR) |
| `templates/index.hbs` `hide_login` | 1 | no (this PR) |
| `components/user-select` Loading/Error rows (no handler) | 2 | no (this PR) |
| `copy-just-this-board` (delegates to `copy-board.js:53`) | 11 | yes (corrected: the 12-19 notes said no) |
| `recursive-board` (handler from `board-hierarchy.js:13`) | 1 | yes (corrected) |
| other components' own helpers, navbar, Bootstrap toggles | ~245 | yes |

## Proof on dev (simulated fix, 12-19)

Exit Boards after two `#` clicks: without the fix, touch, 3 of 3 aborted; blocking "#" on
`a[href="#"]`, touch 3 of 3 and mouse 2 of 2 reached home.

## Plan

(filled in after the plan review)

## Log
