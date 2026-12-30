# Deleting a user's pictures: ask who still shows them, not who owns the board (2026-12-30)

- **`board_button_images` is not a usage list.** `Board#map_images` stopped filling it, so a sweep that
  starts from it finds nothing. Usage is `image_id` on each button, plus addresses in settings: board
  icon, organization logo, goal badge, profile picture. All of it is encrypted, so it can't be a SQL filter.
- **`ButtonImage.user_id` is the uploader, not the person whose board shows it.** A supervisor's uploads sit on
  the communicator's boards. Deleting by owner alone blanks another person's buttons.
- **`flush_user_boards` creates `DeletedBoard` rows** (`Board#flush_related_records`), so anything that clears them
  runs after it.
- **After an account merge, `UserLink.secondary_user_id` still names the old account.** A sweep on that column
  has to skip links whose board still exists.
- **A file whose address holds a timestamp before the person's name can't be found from the account.** Give it an
  expiry when it is written (`Uploader.remote_remove_after`).
- **`flusher_spec` replaces `Model.where(user_id:)` with plain hashes, one call per model.** A second
  `where` on the same model in `flush_user_content` fails there even when the behaviour is right.

See [account deletion leftovers](../../2026-12-30_account-deletion-leftovers.md).
