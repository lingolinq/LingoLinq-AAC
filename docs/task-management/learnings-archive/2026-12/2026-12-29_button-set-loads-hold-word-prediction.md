## A button set load that waits for the server holds back word prediction (2026-12-29)

- Modern word prediction runs its lookup only after every home and sidebar set has loaded or failed
  (`load_vocabulary_button_sets` in `utils/word_suggestions.js`). A failure that is instant today is part of how fast
  suggestions appear. Before turning one into "ask the server and wait", list who waits on the promise. #1641 asks for the
  build in the background and answers at once.
- `progress_tracker.track` polls until the job ends. Asking for the same job again adds a poller, even though the server
  reuses the job.
- A board id has two shapes: `1_23` and `sam/yesno`. A check on the first character (`/^\d/`, `/^b/`, `/^i/`) mistakes a
  key for something else, depending on the user name. Test the slash, or use `is_server_board` in `models/buttonset.js`.
  Check every layer: the same mistake was in the app's loader, the API and the device database (`utils/dbman.js`).
- "Built on `:slow`" means after everything on `priority` and `default`: 6 minutes after one sign-up on an idle staging
  worker, over an hour after 13. Anything a new account reads at once needs a build on request.

See [sidebar button sets by key](../../2026-12-29_sidebar-button-sets-by-key.md).
