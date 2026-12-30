# Controls that only a mouse can use

Date: 2026-12-30. Branch: `claude/project-thread-6haqyu-keyboard`. Author-Model: Claude Opus 5.6.

## Goal

Every control in the audited list can be reached with Tab and used with Enter or Space, and the
account menu button shows when it has focus (WCAG 2.1 AA 2.1.1, 2.4.7). No change for mouse or touch.


## What was wrong

- Pictures, tiles and list items with a click handler and no `role`/`tabindex`. `keyboard-activation.js` already turns
  Enter and Space on a focused `role="button"` into a click, so those needed only `role="button" tabindex="0"` (and a
  name where the content has none). `<a>` without `href` is the same case.
- The Features and Download pages scroll inside a box that can't take focus, so arrow keys did nothing. The box is now a
  named region with `tabindex="0"` (a named group on Features, whose box holds the page's `<main>`, and a main can't sit
  inside another landmark). `keyboard-activation.js` skips both roles, or Space would click instead of scroll.
- The account menu button: `#within_ember header ... #identity #identity_button:focus-visible` in `app.scss` sets
  `box-shadow: none !important` with three ids, so it beats the global ring (one id). The ring is now set inside that
  same rule, and inside the dark, midday and Speak Mode versions of it, which are more specific again. Dark headers get
  the white ring already used on other dark surfaces.
- The Features page fills the screen, so the global ring around it was off screen. Its ring is drawn inside the edges.

## Choices

- Profile answers are toggle buttons in a named group (`aria-pressed`), not radios: a second press clears the answer.
- The goal badge says its level, since the picture was the whole control. That picture and the tool icon in Add Tool are
  now marked as decoration (`alt=""`), because the control around each one has the words.

## Checked

- `tests/integration/mouse-only-controls-test.js` draws the real templates: 12 of 12 fail on develop 3b38c92, 12 of 12
  pass with the change.
- Seen in Chromium: the account button's ring in the light theme, the ring on the Features page, and the Basic view's
  Speak Mode ring on a stand-in header drawn with the app's own styles. Not seen: the dark and midday themes, and a real screen reader.

## Not covered (seen on the way)

- The signed-out "Sign In" button in the header hides its focus ring in the same way.
