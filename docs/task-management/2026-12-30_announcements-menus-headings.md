# Messages, menus, headings and language

Date: 2026-12-30. Branch: `claude/project-thread-6haqyu-announce`. Author-Model: Claude Opus 5.6.

## Goal

Screen readers hear notices, loading and error messages, the name of each pop-up window, which boards list is
selected, and the items of each menu, in the person's own language; page headings go down one level at a time;
and two sets of small colored text meet 4.5:1 (WCAG 2.1 AA 1.3.1, 1.4.3, 3.1.1, 4.1.2, 4.1.3).

## What was wrong, and the change

- **Notices.** `flash-outlet.hbs` drew its box only when there was a notice, so no live region existed to announce it. The
  box now sits in a `role="status"` region that is always on the page.
- **Loading, working and failed messages** get `role="status"` or `role="alert"`, as elsewhere in the app.
- **Window names.** About 150 windows share `modal-dialog` and passed no name. It now names the window after its own first
  heading just before the focus moves in. A window whose title swaps while it is open has the same id on both titles.
  Windows with no title pass `@ariaLabel` or point `@labelledBy` at their question.
- **Boards lists.** The row said it was a tab list, but its links were not tabs and it holds a drop-down menu, which a tab
  list can't. It is now a named list whose selected link has `aria-current`.
- **Menus.** Eight `role="menu"` lists held plain links. The links are now menu items (Bootstrap already moves between them
  with the arrow keys).
- **Headings.** Levels are set with `aria-level`, so the look (global `h2` sizing, `.la-feature-card h3`) stays the same.
- **Words** that were typed in English into `alt` and `aria-label` now go through translation.
- **Menu names.** The account menu and More Resources pointed at `dLabel`, an id that is on no page. They now point at the
  button that opens them.
- **Colors.** The View menu tags measured 3.03:1 and now 5.62:1 or more; the two Button Settings hover colors measured
  3.05:1 and now 4.6:1.

## Checked

- `tests/integration/announcements-menus-headings-test.js`: 9 of 9 fail on develop 3b38c92, 9 of 9 pass with the change.

## Tried and taken out: pinch to zoom

Removing `maximum-scale=1.0, user-scalable=no` lets people zoom on Android, but in Speak Mode
`utils/raw_events.js` (`eat_events`) stops the browser from handling touches on every board page except the Modern one.
Someone who zoomed in first and then opened a Basic board could not pan or zoom back out to the buttons off screen.
Putting the limit back only on those pages does not work: in Chromium 159 emulating a Pixel 7, a limit added after the
page has loaded is ignored, both for the current zoom and for the next pinch. The old limits are back until the touch
handling lets two-finger gestures through, tested on a real Android device.

## Not covered (seen on the way)

- `bento.hbs` has a loading message that can never show; left alone.
- The notice's buttons (`flash-outlet.hbs`) use `this.confirm` and `this.contact`, which exist only as actions, so their
  own handlers never run. Bootstrap's `data-dismiss` still closes the notice, but the component never hears that it
  closed, so the next notice that stays up may not show. It was already so.
- The View menu, the speaking board's menus and the pop-ups' inner tabs were not in the audited list.
