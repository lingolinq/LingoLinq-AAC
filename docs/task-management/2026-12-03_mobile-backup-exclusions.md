# 2026-11-20 to 2026-12-03: iOS backup exclusions and the installed-app check (lingolinq_mobile #4)

lingolinq_mobile #4 asked for a Mac check of PR #8 there (offline data moved out of iCloud backup):
the backup exclusions on a real iPhone, the database upgrade, and whether WebKit's IndexedDB stays
empty. This log covers that check and the LingoLinq-AAC fixes it led to. The full results are in
the comment on #4.

## Branches

| Branch | Change |
|---|---|
| `traci/fix/filesystem-shim-no-cloud` | `utils/capacitor_filesystem_shim.js` writes to `LIBRARY_NO_CLOUD`, not `DATA` |
| `traci/fix/capacitor-media-paths` | `utils/capacitor_container.js`: saved media loads after iOS moves the app's container |
| `traci/fix/sign-in-overlay` | `login-form.js` `reload_once_settled`: the installed app leaves "Still working" when loading the account fails |
| `traci/fix/status-bar-safe-area` | top safe area in the web app, plus the small-screen layout work found on the phone |
| lingolinq_mobile `traci/fix/app-icon-and-avatars` | app icon and splash, packaged avatars, `PrivacyInfo.xcprivacy` |

## How the backup was checked

- A full encrypted local backup with `idevicebackup2` (the same format as Finder's), read through its
  decrypted `Manifest.db`, filtered to the app's domain only. iCloud and local backups honour the same
  `com_apple_backup_excludeItem` attribute, so this stands in for iCloud; no iCloud backup was inspected.
- `Library/CapacitorDatabase` and `Library/NoCloud` were absent from the backup, not even as folders.
  WebKit's own localStorage (holding the session token) was excluded by WebKit. `WebsiteData/IndexedDB`
  was empty while signed in, because `utils/dbman.js` uses SQLite whenever `window.sqlitePlugin` exists.

## Findings

- **The fallback shim used `DATA`**, which on iOS is Documents and is backed up. It installs only when the
  shell's bridge is missing, but then every offline picture and sound went to iCloud.
- **Stored media locations are absolute container paths.** iOS gave the app a new container on reinstall:
  all 1,035 stored locations named the old one. `capabilities.storage.fix_url` repairs this on Cordova and
  returned early on Capacitor (`window.resolveLocalFileSystemURL` does not exist there).
- **Media saved before #8 stays in Documents.** Deleting it at launch was rejected: sounds, and pictures not
  yet synced again, would be silent or blank offline. Testers reinstall instead.
- **#1323 needs the server first.** An app packaged with the header-based `token_check` cannot sign in to a
  server without it.
- **The default avatars were not packaged** (`bin/package_from_lingolinq` skipped `public/avatars`).

## Process notes

- `develop` moved 73 commits while these branches were local, and #1394 fixed the Basic label contrast in
  parallel with a commit here. That commit and its test update were dropped at the rebase.
- A `--filter` run chosen by test name missed `tests/utils/bound_classes-test.js` (its module name does not
  contain the words filtered on). Only the full suite caught it.
- The local Rails rate limiter answers "Retry later" when two browser probes run at once; run probes one
  at a time.

## Local adversary review (2026-12-03, `/adversary-review-local`; not the canonical pass)

`traci/fix/sign-in-overlay` (9b8d0aa2f): no Critical, High or Medium.
- Low, CONFIRMED and fixed (7a09f63ff): a failed account load reloaded with no log; the website path warns.
- Low, CONFIRMED and fixed (7a09f63ff): the comment said every logout waits. Only the no-dialog logout sets
  `logout_without_dialog` (`services/session.js` `force_logout`); the dialog logout clears the stored login, so
  the reload lands on the sign-in page, as on the website.
- Note: the tests cover `reload_once_settled` only, not its call in `login_success`.

`traci/fix/capacitor-media-paths`: no Critical, High or Medium.
- Low, CONFIRMED, pre-existing on Cordova, open: `store_url`'s early return hands back the row's raw `local_url`
  (`services/persistence.js` dataCache lookup), and `utils/button.js` `store_key` sets it as the image source. Only
  reached when the repaired location also fails and the device is offline.
- Low, PLAUSIBLE, open: if `getUri` takes longer than the 3-second limit, `url_cache` is filled with the old
  container's paths for that session. `getUri` is a local native call.
- REFUTED: "the shell may install `window.resolveLocalFileSystemURL`". lingolinq_mobile has no
  cordova-plugin-file, and on the iPhone the stored-file failures went from 6 to 0 with the fix.
