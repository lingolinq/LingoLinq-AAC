## 2026-12-22: stopping a running sync from outside (no-reload sign-out)

- **Clearing `sync_progress` does not stop a sync.** The `check_first` guards are chosen when the step chain is built,
  the step after the user reload rebuilds `sync_progress` when `root_user` is empty, and `sync_boards` takes its id from
  whatever `sync_progress` is current (`sync_id || true`). A stopped sync then walks under no id, or under the next
  sync's. To stop one from outside, remember its id (`sync_signed_out`) and end it at the step after the reload, which
  runs everything below it; guard the sync's ends by that id too.
- **Guard the step, not the one write you were told about.** The review named the rebuild; skipping only it left the
  rest of that step running. A test where the old sync's reload answers DURING the next sync caught it (it hung, and
  logging the waits showed a chunk asked that only the old sync could ask).
- **Read what a wait is really waiting for before writing the test.** A test that waited for the write drain to start
  with saves held never got there: another step waits on the held saves first. Test the drain stop directly.

See [task log](../../2026-12-22_signout-sync-and-drawer.md).
