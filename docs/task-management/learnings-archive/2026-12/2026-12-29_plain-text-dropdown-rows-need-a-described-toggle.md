**A plain-text row in a Bootstrap 3 dropdown can't be reached by keyboard, so the toggle has to say the status.**
Bootstrap 3.4.1's arrow-key handler only moves to `li:not(.disabled):visible a`, and Tab skips non-focusable text, so
turning a dead `<a href="#">` status row into plain text (the user picker's "Loading Users..." / "Error Loading Users",
`app/frontend/app/components/user-select.hbs`) leaves focus users with no feedback. Point the toggle's `aria-describedby`
at the row (`{{this.elementId}}-status`): a hidden referenced element still supplies the description. `role="presentation"`
on an `li` is wrong only under a `ul` that has no role (ARIA in HTML allows only listitem; axe `list` fails it); under a
`role="menu"`, `tablist` or `listbox` list it is correct and must stay (113 of the app's 114 are of that kind, 2026-12-29).
