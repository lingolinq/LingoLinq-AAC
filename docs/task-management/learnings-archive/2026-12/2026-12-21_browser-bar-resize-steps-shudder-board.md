## 2026-12-21: A browser bar sliding away resizes the window in steps; one redraw per step shudders the board

- **Chrome's "Sharing this tab" bar leaves in about eight small resizes** (849 to 905 px, measured on staging with a
  `resize` listener in the console). `components/button-listener.js` scheduled a separate delayed `computeHeight(true)`
  for every resize, and each new height made `controllers/board/index.js` drop `fast_html` and rebuild the board. A
  resize handler that does heavy work should restart one timer per event, so a burst does the work once, at the end.
  Keyboard, rotation and window-drag resizes arrive in bursts too.
- **To change a file with line-anchored lint rows (`.eslint-todo`), keep the anchored lines where they are.** Swap an
  import for another on the same line, keep the edited block's line count, and put new module-level code at the end of
  the file. Removing the only flagged call leaves its row unused, which the gate allows.
- **The app's root font size is 10px**, so `1rem` is 10px: a rule that says `font-size: 1rem` renders tiny text (the
  beta feedback page's face labels did). Fractional rem spacing also gives fractional content heights, and a scroll box
  cannot scroll a fractional last pixel into view: the last element (Send) sat 0.17px past the furthest scroll. Space
  below the last control fixes it and gives its focus ring room.
- **Content above a button that collapses during its confirmation state moves the button** (the KAN-258 rule). After
  a send cleared the attached clip, the recording panel that showed because of the clip went with it. Keep what was
  shown until the container closes, then reset.
- **Measuring whether a drawer fits:** Playwright against `ember serve`, compare the panel's `scrollHeight` with its
  `clientHeight` at each screen size. The beta feedback drawer opens with
  `window.LingoLinq.appState.controller.set('betaFeedbackDrawerOpen', true)` where its tab is hidden (phones).
  In a new worktree, `npm ci` fails building `sqlite3`; `npm ci --ignore-scripts` is enough for Ember tests and serve.

See [board resize and beta feedback](../../2026-12-21_board-resize-and-beta-feedback.md).
