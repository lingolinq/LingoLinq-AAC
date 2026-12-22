# Basic view: left panel on more pages (KAN-47), browser test (KAN-53)

Traci, 2026-12-11: add the panel to the recommended pages and skip the rest.

- Added: Search, public Goals and a goal, Trends, a communication profile, Support, Beta feedback.
- Home Boards needs nothing: signed in, it opens the board picker, which has the panel.
- Left out after reading the code, though first recommended: Emergency boards (an unfinished
  placeholder nothing links to) and Board Details (the board itself, full screen).
- Left out as decided: Create Board, Setup, Quick Screen Eval, Redeem, Speech, Inflections, Device.

The panel is mounted once, by the app shell (`showBasicRail` in `controllers/application.js`, list in
`utils/basic_rail_pages.js`), instead of in six templates. Support and Beta feedback are a fixed,
full-window layer, so beside the panel that layer joins the page (`_classic-home.scss`).

`e2e/basic-view.spec.js` covers KAN-53's list. It does not run in CI.

## Status

- [x] panel, unit tests, screenshots at 1440, 1024 and 800 wide
- [x] browser test
- [x] review: two adversarial passes. The first found Search's board preview squeezed at 901 to
  1180px wide (reproduced, fixed); the second passed the fix and suggested 1220px and a taller preview
- [x] browser test: 25 of 25 locally

## Test that failed on the PR at random

`spec/models/user_link_spec.rb` "should include both old and new board links" failed once in CI with its
two links swapped. `UserLink.links_for` reads its links with no `ORDER BY`, so the database may return them
in any order (inherited from CoughDrop, 2017). Each lookup is now ordered oldest first, keeping the existing
grouping (the account's own links, then links it is the second party to, then links to the record). Ordering the whole list instead broke `sharing_spec.rb:356` (sharing a board
with yourself), so the grouping matters. Red tests stand in a database that returns rows newest first, for a
board's links and for a person's two groups.
