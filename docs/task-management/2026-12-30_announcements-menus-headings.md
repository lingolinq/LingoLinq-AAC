# Messages, menus, headings, language and zoom

Date: 2026-12-30. Branch: `claude/project-thread-6haqyu-announce`. Author-Model: Claude Opus 5.6.

## Goal

Screen readers hear notices, loading and error messages, the name of each pop-up window, which boards list is
selected, and the items of each menu, in the person's own language; page headings go down one level at a time; people can
pinch to zoom; and two sets of small colored text meet 4.5:1 (WCAG 2.1 AA 1.3.1, 1.4.3, 1.4.4, 3.1.1, 4.1.2, 4.1.3).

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
- **Zoom.** `maximum-scale=1.0, user-scalable=no` is gone from both pages. Safari on iPhone and iPad has ignored it for
  pinching since iOS 10, but still uses `maximum-scale` to hold back its own jump-zoom when a field with small text is
  tapped, so `ios-field-zoom.js` puts it back there only. The iOS part comes from WebKit's published behaviour and was not
  tried on a device.

## Choices

- The speaking board can be zoomed too, on Android, as it already can on an iPad. Blocking it there would leave the same
  people without zoom on the screen they use most.

## Checked

- `tests/integration/announcements-menus-headings-test.js`: 10 of 10 fail on develop 3b38c92, 10 of 10 pass with the change.
- `spec/config/page_zoom_spec.rb`: 2 of 2 fail on develop, 2 of 2 pass.

## Not covered (seen on the way)

- `bento.hbs` has a loading message that can never show; left alone.
- The notice's buttons (`flash-outlet.hbs`) use `this.confirm` and `this.contact`, which exist only as actions, so their
  own handlers never run; Bootstrap's `data-dismiss` still closes the notice.
- The View menu, the speaking board's menus and the pop-ups' inner tabs were not in the audited list.
