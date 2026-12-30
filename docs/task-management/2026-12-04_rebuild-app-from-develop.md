# 2026-12-04 Rebuild the native app from current develop

Mobile App Readiness item `u-pkg`. Followed `HANDOFF-rebuild-app-from-develop.md`.

## Commits used

- LingoLinq-AAC `develop` `4588dc0b4` (worktree `../LingoLinq-AAC-app-build`, detached)
- `lingolinq_mobile` `origin/master` `43750a4` (worktree `../lingolinq_mobile-develop-build`, detached)

## Host chosen

Local Rails from the develop worktree on port 5077 (Traci's choice). `DEFAULT_HOST=localhost:5077` at
precompile, `LINGOLINQ_API_HOST=http://localhost:5077` at packaging. Dev database
`lingolinq-development`: `db:migrate:status` showed nothing pending, so no migration was run.

**Correction (12-05):** the first runs set `REDIS_URL=redis://localhost:6379/7` to keep other
sessions' Resque workers off this server's jobs. That did nothing: `RedisInit.redis_options`
(`config/initializers/resque.rb`) passes only host, port and password, so the `/7` db index is
dropped and every process stayed on db 0 in the shared `lingolinq-development` namespace, where the
`upload-retry` and a `trial-retest` session's workers also listen. Real separation is
`REDIS_NAMESPACE_SUFFIX=-appbuild` (namespaces queues, stash and permission cache); confirmed by
`smembers lingolinq-appbuild:workers` listing only this worker. The database is still shared.

## Deviations from the handoff

- **Frontend `npm install` fails on macOS with Node 22**: `sqlite3@4.2.0` (dev-only, via `websql`)
  has no prebuilt binary and does not compile. Used `npm ci --ignore-scripts`, then `npx patch-package`
  (the root postinstall; "No patch files found") and `npm rebuild @parcel/watcher fsevents`. Skipped
  install scripts: sqlite3, puppeteer (Chrome download for tests), @scarf/scarf, core-js-bundle.
  The handoff's alternative, symlinking the main checkout's `node_modules`, was not used: the
  frontend lockfile differs by 534 lines between `084552a6b` and `4588dc0b4`.
- **Ruby 3.4.4, not 3.4.13**: 3.4.13 is not installed and the local ruby-build does not offer it.
  Gemfile accepts `~> 3.4.3`.
- **zsh**: `rm -f public/assets/application-*` aborts the command chain when nothing matches; use
  `find public/assets -maxdepth 1 -name 'application-*' -delete`.
- **Android**: a fresh worktree has no `android/local.properties`; set `ANDROID_HOME`.
  `ll_api35_phone` was in use by another session (emulator-5558), so used `ll_api35_tablet` on 5570.
- **iOS**: used iPad Air 13-inch (M4), iOS 27.0 (the only 13-inch available). Bundle ID left in the
  pbxproj (`com.lingolinq.app`), not passed to xcodebuild.

## Results

| Step | Result |
|---|---|
| Ember production build | passed |
| `extras:assert_js`, `extras:copy_terms` | passed; working tree clean afterwards |
| `assets:precompile` | `application-8ec401b3...js`; `ember-inflector` define 1, `resolve_feature_flags` 1, `window.default_host = "localhost:5077"` |
| `package_from_lingolinq` | "asset check OK", "bootstrap checks OK; api_host = http://localhost:5077", "signed-in flag fix present" |
| `cap sync ios` / `android` (`CAP_DEV_NAV=1`) | passed |
| shell `npm test` | 32 pass, 0 fail |
| `gradlew assembleDebug` | passed (43 MB APK) |
| `xcodebuild` (simulator, Debug) | BUILD SUCCEEDED |
| iOS launch | sign-in screen rendered; server log shows `/api/v1/domain_settings`, `/api/v1/boards` from the app |
| Android launch | installed; screen stayed black. The emulator's system_server died at 00:07:37 (storage timeouts, ANRs, services killed for start timeout) and restarted at 00:10. Host load average was about 153 (three iOS simulators, two Android emulators, another session's Playwright run, Spotlight indexing). Not an app fault as far as the log shows; the app was not seen running. Emulator stopped. |

## Not run

Handoff step 7 checks 1 to 6 (develop-only Sync Details line, sign-up stays signed in, force-close
after sync `t-1450fc`, offline Speak with no home board, recorded sound offline, feature flags).
These need interactive UI driving on a less loaded host. Android needs a relaunch with
`adb shell monkey -p com.lingolinq.app -c android.intent.category.LAUNCHER 1` (`am start` with
`.MainActivity` names a class that does not exist).

## 12-05: rebuilt on develop `835da73f0` and drove the iPad simulator

Rebuilt on `835da73f0` (adds #1481, #1468, #1469, #1475; no lockfile, gem or migration changes).
Bundle `application-d937b5ca...js`, all bundle checks pass, shell tests 32/32, iOS BUILD SUCCEEDED.
The app's `public/app.js` is byte-identical to the develop bundle.

Driving method: own `ios_webkit_debug_proxy` on 9241/9242 against this simulator's
`webinspectord_sim` socket, page commands through `Target.sendMessageToTarget` (WebKit has no
top-level `Runtime` domain; `awaitPromise` is not honoured, so evaluate synchronously). Helper and
sign-up script: session scratchpad `ev.mjs`, `signup.sh`.

| Check | Result |
|---|---|
| 1. Bundle is develop's | PASS: Sync Details shows the #1371 summary ("141 of 142 boards and folders are saved on this device", "Synced in less than a minute · 73 pictures downloaded (2 MB)") |
| 2. Sign-up stays signed in | PASS: `teststudent1205a` signed in after sign-up, after `location.reload()`, and after `simctl terminate` + launch (landed on `user.home`) |
| 3 to 6 | not run (stopped, see below) |

### Finding: the sign-up board-copy job holds a 2+ minute transaction; a settings save times out

Reproduced twice, the second time with this server's worker isolated in its own namespace.

- CONFIRMED (server log, both runs): `PUT /api/v1/users/self` returns 500 after 15 s
  (`Rack::Timeout::RequestTimeoutException`); 14,98x ms of it is one statement,
  `UPDATE "users" SET "settings" ... WHERE "users"."id"`, waiting on a lock. Run 2: the first save
  at 21:33:18 took 57 ms; the second at 21:33:21 timed out. Trace: `processable.rb:25` from
  `users_controller.rb:243`.
- CONFIRMED (Resque log, pg_stat_activity, pg_locks): the lock holder is `Progress 754`, the first
  job after sign-up, on this server's worker (child 35692). Its connection held one transaction from
  21:33:18 until after 21:35:32, with RowExclusiveLock on `users`, `boards`,
  `board_downstream_button_sets`, `board_locales`, `remote_actions` and others. It was not stuck:
  it ran many short queries throughout. Follow-on jobs then created the new user's board copies
  (boards 7975 onward).
- CONFIRMED: while it ran, another session's worker (81074, `upload-retry`, a SlowWorker job running
  `UPDATE "boards" SET "updated_at"`) waited on it (`pg_blocking_pids`).
- CORRECTED 12-11: `Progress 754` (and 12-11's `766`) is `User#copy_board_to_library`
  (`Progress#settings['method']`), the sign-up library copy from `lib/user_board_provisioner.rb`,
  not `copy_to_home_board`. The bullet below is kept as written on 12-05.
- ASSUMED, not verified: that `Progress 754` is `User#copy_to_home_board` (`user.rb:4247`,
  scheduled at `user.rb:4363` for an async home-board copy), and which statement opens the
  long transaction (`copy_for` / `copy_board_links` inside a save callback or
  `update_settings_locked`, whose own comment says to do slow work before calling it). Next step:
  a Ruby-level backtrace of the job (rbspy or a `Progress` id lookup) during a fresh sign-up.
- ASSUMED: what the timed-out settings save carried and whether it was lost; and whether production
  shows the same length of transaction (the local dev DB holds about 8,000 boards).
- Related, same sync: "5 of 6 boards are ready offline", Yes/No (a sidebar board) not saved;
  `GET /api/v1/buttonsets/<user>/{yesno,inflections,vocal-flair-60}` returned 404 at 21:29:24 and
  again at 21:29:58 (the copies were still being made), and the picture proxy returned 400 for
  `arasaac/no_2.png` three times. Which of these caused Yes/No to fail is not verified.

## 12-06: physical iPad (not installed)

Traci connected an iPad Air 2 (`iPad5,3`, iOS 15.8.6; the app's minimum is 15.0). Most devices
that use LingoLinq are old and slow, so it is the representative test device. A signed generic
device build succeeded, but the Xcode-managed profile (personal team, 7-day) lists only one of
Traci's iPhones, and Xcode 27's device list shows the iPad with no name or state, so it cannot add
it. Not installed. A physical device also needs the Mac's LAN address baked in (localhost is the
iPad itself); the 12-06 build used `10.31.31.28`, which has since changed.

## 12-11: rebuilt on develop `182361e46` and shell `9cccac9` (includes shell PR #11)

Develop moved 33 commits (no migrations, no frontend lockfile change; two gem bumps). Shell
`origin/master` adds #12 (icon, avatars, privacy manifest) and #11 (iOS speech and the mute
switch; its patch applied). Bundle `application-01f8d768...js`, bundle checks pass, `app.js`
byte-identical to the develop bundle, shell tests 37/37, iOS simulator BUILD SUCCEEDED. Server and
worker on 5077 with `REDIS_NAMESPACE_SUFFIX=-appbuild` (only this worker in that namespace).

| Check | Result |
|---|---|
| 1. Bundle is develop's | PASS: Sync Details shows "141 of 142 boards and folders are saved on this device", "Synced in less than a minute · 322 pictures downloaded (4.9 MB)" |
| 2. Sign-up stays signed in | PASS: `teststudent1211a` (example.com) after sign-up, `location.reload()`, and terminate + launch (`user.home`) |
| 3. Sync, force-close, reopen offline | see below |

Sign-in after sign-out went straight to `user.home` without the Trust this Device step: the
step shows only when the token answer lacks `long_token` (`components/login-form.js:328`), so
the server already treated this device as trusted (CONFIRMED from the code path and the outcome).

### The settings-save timeout reproduces on current develop (third time)

Fresh sign-up 16:14:44. Second `PUT /api/v1/users/self` at 16:14:48 returned 500 after 15,001 ms
(`Rack::Timeout`), waiting on a lock for `UPDATE "users" SET "settings"`. The blocker was the
sign-up chain's first job (`Progress 766`, backend pid 94314), whose transaction ran from about
16:14:48 to 16:16:50 (sampled every 2 s from `pg_stat_activity`). #1482 and #1485 (home-board copy
fixes) did not change this. The request log filters the `user` params, so what the save carried is
still ASSUMED unknown.

### Yes/No never saves offline: the picture download ignores the URL rewrite

Every sync (3 of 3 today) ends "1 error", Yes/No "Not saved yet". Its board and buttonset loads
are 200; its only failing request is `GET /api/v1/search/proxy?url=...arasaac/no_2.png` → 400,
because the proxy got 403 from S3 (the file is gone; also 403 on the CloudFront host, while
`no.png` and `yes_2.png` return 200).
- CONFIRMED: the app already knows this URL is dead. `utils/symbol-url.js` rewrites it to
  `no.png`, and `normalize_url` applies that rewrite. But `store_url_now`
  (`services/persistence.js:1515`, same shape in `utils/persistence.js:1552`) uses the rewritten
  URL only as the cache key (`url_id`); the XHR (`+81`) and the proxy call (`+105`) still fetch the
  original `url`. So the download fails on every sync.
- ASSUMED: that this one failed picture is what marks the whole board unsaved, and whether
  production's Yes/No button image row points at the same dead URL (dev row `button_images` 22,
  created 2026-06-01).

### Check 3: PASS (simulator; boards only)

Third sync (manual, 142 boards and folders recorded: 6 `cached`, 136 `downloaded`, Yes/No the 1
error). The app was terminated (`simctl terminate`) the moment `persistence.syncing` turned false
(16:19:34), the API server was stopped, and the app relaunched: signed in, `online: false`,
`user.home`. All 142 keys from that sync's `statuses` opened in the board view (`user.board-detail`,
banner "Showing the copy saved on this device"). 140 rendered buttons; `senner-baud-family` and
`senner-baud-friends` opened but show "This board hasn't been set up yet": their source boards
(`lingolinq/...`) have 0 buttons in the dev DB too, so that is the data, not the device.
Limit: the simulator shares the Mac's internet, so pictures could still load from the web; only
board loads were cut off. Picture storage needs the physical iPad in Airplane Mode.

My error: the first opening run reported all 103 boards it reached as failures because it waited
for the classic view (`board.index`); board links now land in `user.board-detail`. Fixed the check
and reran.

### Check 4 not run: the new account has no home board at all

While setting up check 4 (needs no home board), the account turned out to have
`preferences.home_board` = nil already (CONFIRMED: app and `rails runner`), although sign-up
copied 300 boards for it and the dashboard lists Vocal Flair 60 and Crisis Vocabulary.
ASSUMED, not verified: that the sign-up flow normally sets a home board and that the 500 on the
second settings save (or the long copy job) lost it. That would make the settings-save timeout a
data-loss bug for every new sign-up, so it is the first thing to verify next: the app's sign-up
code (what the second `PUT /users/self` carries) and the Dec 5 accounts' home boards.

My error: a `rails runner` that called `PaperTrail::Version#reify` on this user crashed in
`go_secure` (old version rows hold a Ruby-inspect string, not JSON) and printed the synthetic
account's settings, including its password hash, to my terminal output. Nothing was written or
sent anywhere. Two self-inflicted errors close together: stopped here per Rule #0 item 13.

Not done today: check 4, 5 (recorded sound offline), 6 (feature flags), Android, physical iPad.

### 12-11 verification pass (Traci asked to check every finding)

1. **RETRACTED: "new accounts lose their home board".** Sign-up never sets one by design:
   `UserBoardProvisioner` copies the starter boards into the library and likes the starter
   (`User#copy_board_to_library`, `like_library_copy!`); the person picks a home board later (the
   welcome card). All four test accounts have `home_board` nil for that reason. Check 4's
   precondition (no home board) is therefore the normal state after sign-up.
2. **CONFIRMED and worse: a home board chosen during the sign-up copy job is lost, silently.**
   Fresh sign-up `teststudent1211c` (1_78) at 16:44:08; at 16:44:19 `saveHomeBoard`
   (`utils/home_board.js`, the helper the pickers use) saved Vocal Flair 60. `PUT
   /api/v1/users/1_78` → 500 after 15,008 ms. Afterwards: server `home_board` nil; app record
   `home_board` = Vocal Flair 60, `hasDirtyAttributes` false, `isError` true, so nothing retries;
   the `saveHomeBoard` promise had not settled 3 minutes later (neither success nor
   `home_board_not_saved`). Test difference from the real UI: the board was found by key, so its
   id was the key; irrelevant here because the request waited on the lock before reading params.
   Fourth reproduction of the plain settings-save 500 at 16:37:57 (`teststudent1211b`) and fifth at
   16:44:12.
   - The second automatic save after sign-up is most likely the `preferences.progress.app_added`
     save (`services/app-state.js:548` and `:2760`, both on installed mobile apps, failures
     swallowed). `app_added` is true on the server for all four accounts, so that one loses
     nothing. Still ASSUMED (an XHR recorder was lost to the page reload during sign-up).
   - NOT FOUND: the code that holds the transaction open. No `transaction`/`with_lock` in
     `Progress.perform_action`, `copy_board_to_library`, `copy_board_links` or the worker. The
     blocking is CONFIRMED empirically (12-05 `pg_blocking_pids`; 12-11 sampled `Lock` waits on
     `UPDATE "users" SET "settings"` during the job's 2-minute transaction).
3. **CONFIRMED: Yes/No fails offline because of the dead picture.** The sync log's own error:
   "board lingolinq/yesno failed to sync completely: button image failed to sync,
   https://opensymbols.s3.amazonaws.com/libraries/arasaac/no_2.png, linked from sidebar board".
   The URL is un-rewritten, matching `store_url_now` fetching `url` rather than the rewritten
   `url_id`. `no.png` returns 200 (image/png). The rewrite came from PR #375 (display only).
   ASSUMED: production's Yes/No button image is the same URL (needs a prod read).
   No GitHub issue or PR mentions either problem (searched 12-11).

## 12-12: independent adversarial review of findings 2 and 3

Two read-only reviewers, one per finding, each told to disprove it. Their key claims spot-checked
against the code before recording.

**Finding 2: REAL; two details corrected.**
- The lock holder is FOUND (CONFIRMED, code plus log sequence): `UserBoardProvisioner` (`:66`
  `like_copy`) → `User#like_library_copy!` (`user.rb:4241` `copy.star!(self, true)`) →
  `Board#star!` (`board.rb:211-215`, `board.save`, Rails' implicit save transaction) →
  `after_save :post_process` (`board.rb:68`) → no buttonset yet and not a bulk copy, so
  `BoardDownstreamButtonSet.update_for` runs inline (`board.rb:1321-1324`) →
  `track_downstream_boards!` → `expire_deep_shared_lists!` (`concerns/sharing.rb:70`
  `User.where(id:).update_all(boards_updated_at:)`), which locks the owner's users row, held for the
  remaining ~114 s of the rebuild. Its comment (`sharing.rb:63-64`, "no row lock") is wrong inside a
  transaction. The copy's own buttonset job had just been deferred to `:slow`, so the starred copy has
  none. Worker transactions in `log/development.log.0`: user 77 16:37:56 to 16:39:49, user 78
  16:44:11 to 16:46:05, ~51k statements each.
- Correction, "silently": every picker caller of `saveHomeBoard` (`trial-bar.js:178`,
  `tour-board-picker.js:111`; reviewer also cites `board-picker.js:252`) shows "Home board update
  failed unexpectedly" on rejection, and `saveHomeBoard` returns `user.save()` uncaught (CONFIRMED).
  UNRESOLVED: in my 12-11 run the promise had not settled 3 minutes after the 500, which would mean no
  message; my harness or a hang in the adapter. Needs a run through the real picker.
- The loss is permanent (CONFIRMED by the reviewer): the next sync reloads the user from the server,
  so the choice is gone from the client and nothing re-sends it. `saveHomeBoard` never reverts the
  in-memory value, so until then the app can show the board as home beside the error.
- Each of three sign-ups produced a 500 on an app-initiated `PUT /users/self` about 4 s after sign-up
  with no human action (`web.log:8955`, `:57815`, `:69373`); what it saves is UNVERIFIED (params
  filtered).
- Production duration PLAUSIBLY same or worse (Cloud SQL round trips × ~51k statements); not
  measured. Rack::Timeout 15 s. Other `star!` callers (`boards_controller.rb:923`, `:986`, `:1121`)
  on a board with no buttonset would PLAUSIBLY do the same; not traced.
- Likelihood: occurrence high for new accounts that pick a home board in the first ~2 minutes;
  recurrence once per new account (starter `like_copy`, Spanish path included).

**Finding 3: REAL; the source corrected.**
- `normalize_url` does call `rewriteBrokenSymbolUrl` (`services/persistence.js:797`, CONFIRMED), but
  `store_url_now` and the sync path fetch the raw URL (map_image_urls → personalize_url →
  `save_or_join` → `store_url_now`); the server proxy then gets 403 and answers 400, which is not a
  retried failure. The service (not `utils/persistence.js`) is what runs: the util proxies to
  `window.persistence`.
- Correction: current seeds use `no.png` (`lib/beta_seed.rb:250`); `ensure_yes_no_board!` only
  creates a missing board (`:236-237`), so a Yes/No board seeded before the seed fix keeps `no_2.png`
  forever. This dev DB's `lingolinq/yesno` was created 2026-06-01 (CONFIRMED). Production is affected
  only if its board predates the seed fix: UNVERIFIED, needs a read-only prod read.
- Impact: one picture missing offline plus a sync error on every sync; recurrence certain where it
  applies.

## 12-12: checks 4, 5, 6 on the simulator

**Check 4: PASS.** `teststudent1211a` (no home board), clean install, sign-in (device already
trusted server-side), full sync (142: 6 cached, 136 downloaded, 1 error = Yes/No), server stopped,
app force-closed and relaunched: `online: false`, `user.home`. Tapping the visible Speak Mode card
landed on `user.boards` "Boards on This Device", "You're offline. These boards are saved on this
device and open without internet.", no error modal. Screenshots `offline-check4-before.png`,
`offline-check4-after.png` in the scratchpad. Aside: an "Unnamed Board by OpenAAC" is listed; not
looked into.

**Check 5: BLOCKED, not run.** A real recorded sound cannot be created from this machine:
- The shared `.env` has `AWS_REGION=us-east-1`; the uploads bucket is in us-west-2, so S3 answers
  400 `InvalidArgument`. Overriding the region for my 5077 server only got past that, to 403
  `InvalidAccessKeyId`: the AWS access key in the shared `.env` no longer exists. No S3 upload
  works from this dev setup until that key is replaced (and the region fixed). Not changed: the
  `.env` is shared with other sessions.
- A workaround (the clip served from my own server as a `ButtonSound` URL) did not get the sound
  onto the device: the first sync skipped the board because my in-app board save had already
  stored the new revision; after a clean reinstall the sync fetched the board but saved 0 sounds
  with 2 "refused" failures, most likely my setup (a localhost static file without the CORS headers
  the CDN sends). Two setup errors in a row on this check, so stopped per Rule #0 item 13 rather
  than stack workarounds. Nothing here is evidence against #1422.
- Left behind (synthetic): `ButtonSound` `1_8` (localhost URL) on button 1 of
  `teststudent1211a/inflections`; `public/zz-test-snd.m4a` in the `LingoLinq-AAC-app-build`
  worktree (untracked, goes with the worktree).
- To unblock: a valid dev AWS key in `.env` (and `AWS_REGION=us-west-2`), or run check 5 on a
  deployed environment (staging) with a test account.

**Check 6: PASS.** Default scope: app flags = server payload = compiled list (56), which cannot
tell "followed" from "forced". So a synthetic org (`Test Org 1211 flags`) was given the default list
minus `goals` and `teststudent1211a` added to it: server sent 55 without `goals`, compiled list
still 56 with `goals`, and the relaunched app had 55, `goals` off, no differences from the server.
The app follows the server. Then the user was removed from the org, the org deleted, and the user's
flags confirmed back to 56. Aside: no frontend code reads `feature_flags.goals`, so that flag
currently switches nothing (the Goals link stays).

## 12-12: Android, started, no check run

- `CAP_DEV_NAV=1 npx cap sync android` in `lingolinq_mobile-develop-build`, `./gradlew assembleDebug`:
  BUILD SUCCESSFUL. `android/app/src/main/assets/public` matches `www` exactly apart from the two
  Cordova shim files (`diff -rq`), so the APK carries the develop bundle pointed at `localhost:5077`.
- Fresh `ll_api35_tablet` (`-wipe-data`, port 5570, so `emulator-5570`; not the other session's
  5558) booted; `adb reverse tcp:5077 tcp:5077`; APK installed (`com.lingolinq.app`); monkey launch.
- Not done: attaching to the WebView. `pidof com.lingolinq.app` came back empty 15 s after the launch,
  and forwarding to the one `webview_devtools_remote_*` socket without checking whose it was hung.
- My errors, two close together, so stopped per Rule #0 item 13: a boot-wait loop that never ended
  (zsh does not word-split an unquoted `$A`; use a function), then the unchecked socket.
- Next: check the app is running (`ps -A`, a screenshot via `adb exec-out screencap`), take the
  socket whose pid is the app's, then sign up a fresh synthetic account and run checks 1 to 6.

## 12-12 (later): check 5 against staging, on the Android emulator, not finished

Traci chose staging for check 5. Android because airplane mode really cuts the network (the iPad
simulator shares the Mac's).
- Bundle: the same develop `182361e46` assets, repackaged with
  `LINGOLINQ_API_HOST=https://staging.lingolinq.com` and the one baked line
  `window.default_host` set to `staging.lingolinq.com` (what the asset build writes for
  `DEFAULT_HOST`). Verified: no `localhost:5077` left in `www`; the APK's `init.js` names staging.
  CapacitorHttp is on, so staging's missing CORS headers do not matter.
- `emulator-5570`: `pm clear`, install, `am start -n com.lingolinq.app/.MainActivity` (the monkey
  launch had not started the app; that was the earlier "no process"). Debugger attached to the app's
  own socket (`webview_devtools_remote_<app pid>`); helper `eva.mjs` in the scratchpad.
- Signed up `teststudent1212s@example.com` on staging at 22:41:01 (synthetic). Device trusted. Waited
  150 s for the sign-up copy job before saving anything.
- Upload WORKS on staging: the synthetic clip (macOS `say`, AAC) through `cg.save_record` became
  sound `1_28_62925ecd3fc7fb463bc18eeb` in staging's uploads bucket. Attached to button 1 ("mug") of
  `teststudent1212s/vocal-flair-60-juice` by a board save: saved.
- Right after the board save the device had no copy of the sound (`find_url` miss). Expected if only a
  sync downloads it; not judged.
- The first full sync is very slow: ~15 minutes in, "Saved so far: 10 boards". The Mac is overloaded
  (load ~16, ~270 MB free; the emulator alone 8.8 GB RSS, beside the iPad simulator), and `adb`
  and the debugger time out.
- My errors: a build without `ANDROID_HOME` (installed the old APK once; rebuilt), and a polling loop
  that treated an evaluate timeout as "sync finished", so its "after sync: miss" line is void. Two
  close together: stopped per Rule #0 item 13.
- Next: free memory (shut the iPad simulator down: its checks are done), let the sync finish, confirm
  the device copy with `find_url`, then airplane mode on, force-stop, relaunch, open the Juice board,
  tap "mug", and confirm the press plays the device copy (#1422). Poll with a check that fails
  closed on a timeout.

## 12-13: check 5 PASS (Android emulator, staging), and a sync finding (finding RETRACTED in the next section)

iPad simulator shut down to free memory (load 16 → ~2.5, ~8 GB free).

**Check 5: PASS.** The sound (`1_28_62925ecd3fc7fb463bc18eeb`, uploaded on 12-12 through
`cg.save_record` to staging's bucket, on button "mug" of `teststudent1212s/vocal-flair-60-juice`)
was put on the device with `persistence.store_url(url, 'sound')`, the call sync makes per sound
(sync itself could not, see below): device copy
`https://localhost/_capacitor_file_/…/files/sound/7233/72330000`. Then airplane mode on
(`cmd connectivity airplane-mode enable`; "Active default network: none"), force-stop, relaunch:
`online: false`. The Juice board opened from the saved copy ("Showing the copy saved on this
device"). Tapping "mug": `HTMLMediaElement.play` was called with the device copy and resolved; the
app logged "[speak_button] playing recorded sound for: Mug url: https://localhost/_capacitor_file_/…".
Limits: the sound reached the device by `store_url` directly, not through a completed sync; the
usage-log half of #1422 (press keeps the remote address) not observed: the new account's usage log
had no entries. Airplane mode turned off afterwards.

**Candidate finding: on this emulator every full sync after the first times out.**
- The first sync (automatic, `long_time_since_sync`, near-empty device database) finished: 144
  boards, no errors. Every later full sync failed: `promise timed out:confirming quota` or
  `…:re-priming image cache`, with any reason (`manual_sync` from the app's own button call
  `sync('self', true)`, `manual`, a custom reason), after an app restart, and with the Mac idle.
- Cause, CONFIRMED in code plus a timed run: `time_promise` (`services/persistence.js:28`, 30 s
  default) starts its clock when each step is created, at sync start, so each step's limit covers
  everything before it (database flush, `prime_caches`, user reload, …). On this emulator every
  native SQLite or file call takes ~1 to 4 s (logcat); `prime_caches(true)` (the manual-sync path)
  took ~17 s inside a sync; the steps before "confirming quota" or "re-priming image cache" go past
  30 s. Timed alone: `prime_caches(true)` 1.3 s, `user.reload()` 0.5 s, `list_files('image')` 1 s (73
  files), so the cost is the chain plus slow native calls, not one step.
- Consequence here: after the first sync, nothing new reaches the device by sync (the sound attached
  after it never did).
- UNVERIFIED: whether real old, slow Android devices have native-bridge timings like this emulator's;
  the iPad simulator syncs fine. Worth a run on a real low-end Android device before judging. Not
  filed anywhere.

## 12-13 (later): Android checks 1 to 4 and 6 on a rebuild from develop `36a8c240d`; sync finding RETRACTED

Develop had moved 18 commits since `182361e46` (8 frontend, among them #1538 sync picture
downloads and #1539 pictures by web address; one migration; frontend lockfile unchanged), so the
build was redone before running the remaining checks.
- `LingoLinq-AAC-app-build` moved to `origin/develop` `36a8c240d` (detached). My 5077 server, its
  worker and `ios_webkit_debug_proxy` stopped first; the test `public/zz-test-snd.m4a` removed.
- Ember production build, `extras:assert_js`, `extras:copy_terms`, `assets:precompile` with
  `DEFAULT_HOST=staging.lingolinq.com` (set at precompile this time, not by editing `app.js`):
  `application-37c46d7f...js`, ember-inflector 1, `resolve_feature_flags` 1,
  `window.default_host = "staging.lingolinq.com"`.
- `package_from_lingolinq` (`LINGOLINQ_API_HOST=https://staging.lingolinq.com`): all four checks
  OK. `cap sync android` (`CAP_DEV_NAV=1`), `assembleDebug` BUILD SUCCESSFUL. Shell unchanged
  (`9cccac9` = `origin/master`).
- Emulator restarted with `-gpu host` (see the retraction), app data kept.

| Check (Android emulator, staging) | Result |
|---|---|
| 1. Bundle is develop's | PASS: `www/app.js` byte-identical (`cmp`) to develop `36a8c240d`'s `application-37c46d7f...js`; the installed APK's `assets/public` equals `www` apart from the two Cordova shims; the running app reports `api_host` and `default_host` staging |
| 2. Sign-up stays signed in | PASS: `teststudent1213a@example.com` signed up 15:01:22; still signed in after `location.reload()`, after force-stop and relaunch (`user.home`), and after a full emulator restart; a fresh `GET /api/v1/users/self` with the stored token succeeded |
| 3. Boards open offline after force-close | PASS: manual sync "Finished syncing teststudent1213a without errors" (197 entries: 68 downloaded, 47 cached, 82 re-downloaded), airplane mode on (ping fails), force-stop, relaunch: `online: false`, signed in. 195 of 197 opened in the board view. The 2 others (`lingolinq/senner-baud-family`, `-friends`) open but the saved copy has 0 buttons, the same data as on the iPad, not a save failure |
| 4. Offline cold start into Speak, no home board | PASS: `home_board` null; airplane mode, force-stop, relaunch, a real tap on the Speak Mode card: `user.boards`, "Boards on This Device", "You're offline. These boards are saved on this device and open without internet.", list filled within 10 s (Yes/No, Inflections, Vocal Flair 84 - Keyboard, ...), no error modal. Screenshots `android-check4-before.png`, `android-check4-after.png` |
| 5. Recorded sound plays offline | PASS earlier on `182361e46` (section above); not rerun on `36a8c240d` |
| 6. Feature flags follow System Settings | CONSISTENT, not a fresh proof: app 56 = staging server's payload for this user 56 = compiled list 56, no differences. That cannot tell "follows" from "forced", and changing staging's System Settings needs a staging admin, so the org test was not repeated. The flag code (`services/app-state.js`, `models/user.js`, `lib/feature_flags.rb`, `lib/system_feature_settings.rb`) is unchanged since the iPad run where an org change proved the app follows the server |

Aside: this time Yes/No synced without an error on staging; the no_2.png finding (#3) was seen on
the dev database. Not looked into further.

**RETRACTED: "every full sync after the first times out".** The emulator had been rendering with
SwiftShader (software graphics: `gles_mode_selected:swangle`, from `emu.log`), and the Mac's load was
about 18 (the emulator at 350% CPU, Spotlight indexing, another session's test Chrome). The WebView
logged frames of 2 to 4 s ("Davey!") throughout the failing syncs, so the app's JavaScript was
starved. Restarted with `-gpu host` (Apple M4 Max): the automatic sync finished in ~47 s without
errors, and a manual full sync (the Sync button path, `sync('self', true)`) on a device already
holding data finished in 398 s with no step timeouts. What stays true (CONFIRMED in
`services/persistence.js:2152-2175`): the "confirming quota" timer is created at sync start, so its
30 s covers check_db, priming caches and the user reload as well. That only bites on a device as
slow as the starved emulator; no evidence it happens on real devices.
- My error: the first manual sync on this install overlapped an automatic sync (started 15:02:21 on
  relaunch), so its "confirming quota" failure is void. Later syncs were started only after
  `syncing` was false.
- The 398 s manual sync is long; most of it was the board stage. Not investigated.

The iPad simulator checks (1 to 4, 6) ran on `182361e46`, not `36a8c240d`.

## 12-13 (evening): iPad simulator rerun on `36a8c240d`, stopped before any check

Traci asked for the iPad simulator checks again on today's build. The simulator shares the Mac's
network, so the offline checks need a server that can be stopped: local Rails on 5077 again.
- Develop `36a8c240d` adds migration `20261212120000_add_upload_retry_at_to_button_media` (two
  nullable columns, concurrent indexes). The shared `lingolinq-development` is at `20261108120000`
  and was NOT migrated (other sessions use it). Instead: `createdb lingolinq-appbuild`, then
  `pg_dump --no-owner lingolinq-development | psql`, 0 errors; migrated the copy only
  (`rails runner` confirmed `current_database` = `lingolinq-appbuild` first). The `db/schema.rb`
  the migration rewrote was restored with `git checkout`.
- Assets re-precompiled with `DEFAULT_HOST=localhost:5077` (`application-09cdba4d...js`, checks
  pass); packaged with `LINGOLINQ_API_HOST=http://localhost:5077`; `cap sync ios`; simulator
  `xcodebuild` BUILD SUCCEEDED; the app's `public/app.js` byte-identical to the bundle. The packager
  could not fetch `domain_settings` (server down) and reused staging's file with the host rewritten:
  repackage once the server is up.
- My errors, two in a row, so stopped per Rule #0 item 13:
  1. `DATABASE_URL=postgres://traciday@localhost/lingolinq-appbuild`: TCP to localhost; every Puma
     worker segfaulted in `pg/connection.rb:944` right after fork (ASSUMED: libpq's GSSAPI
     negotiation after fork on macOS; the shared setup uses the Unix socket and never hit this).
  2. Switched to an empty host (`postgres://traciday@/lingolinq-appbuild`): `URI::InvalidURIError`
     at boot, which the comment in `config/database.yml` already warns about.
- Next (not tried): `DATABASE_URL="postgres://traciday@localhost/lingolinq-appbuild?host=/tmp&gssencmode=disable"`
  (socket directory as a query parameter), confirm `current_database` from the running server and
  that no worker crashes, then repackage, rebuild, and run checks 1 to 4 and 6.
- State: no server, no worker, no connections to `lingolinq-appbuild`. The database
  `lingolinq-appbuild` (3.8 GB copy, synthetic dev data) stays until cleanup: drop it then.

## 12-13 (night): iPad simulator checks 1 to 4 and 6 PASS on `36a8c240d`

Traci said go ahead with the next attempt. `DATABASE_URL="postgres://traciday@localhost/lingolinq-appbuild?host=/tmp&gssencmode=disable"`:
a `rails runner` first returned `["lingolinq-appbuild", "/tmp", "20261212120000"]`; the server then
answered 200 with no worker crash (0 `[BUG]` lines); its connections were to `lingolinq-appbuild`
(the one `lingolinq-development` connection dated from 12-11, another session's). Repackaged with the
live `domain_settings` ("wrote domain_settings.js from http://localhost:5077"), `cap sync ios`,
simulator BUILD SUCCEEDED; the app's `public/app.js` byte-identical to `application-09cdba4d...js`.
Inspector bridge on the live socket (`com.apple.launchd.l0HjNkkGu1`).

| Check (iPad Air 13-inch simulator, local 5077 on the DB copy) | Result |
|---|---|
| 1. Bundle is develop's | PASS: `app.js` in the built app byte-identical to develop `36a8c240d`'s bundle; `api_host` `http://localhost:5077` |
| 2. Sign-up stays signed in | PASS: `teststudent1213i@example.com` (22:14:27); signed in after `location.reload()`, after terminate and launch (`user.home`), and a fresh `GET /api/v1/users/self` returned the user |
| 3. Boards open offline after force-close | PASS: manual sync after the sign-up jobs drained: 10 s, 146 boards (42 downloaded, 94 re-downloaded, 10 cached), "with 1 error(s)". Web server stopped (`5077` answers nothing), app terminated and relaunched: `online: false`, signed in. 144 of 146 opened in the board view; the 2 others are the empty `senner-baud-family`/`-friends`, as before |
| 4. Offline cold start into Speak, no home board | PASS: `home_board` null, server down, cold start, the one visible Speak Mode card: `user.boards`, "Boards on This Device", "You're offline. These boards are saved on this device and open without internet.", list shown, no error modal. Screenshots `ipad3-check4-before.png`, `ipad3-check4-after.png` |
| 5. Recorded sound plays offline | not rerun (passed on Android/staging on `182361e46`) |
| 6. Feature flags follow System Settings | PASS: synthetic org `Test Org 1213 flags` (`1_5`, on the copy only) with the default list minus `goals`, the user added unsponsored. Server 55 without `goals`; relaunched app 55, `goals` off, no difference from the server; compiled list 56 with `goals`. Then the user was removed, the org destroyed, flags back to 56 |

- Finding #3 reproduces on `36a8c240d`: the sync's one error is `GET /api/v1/search/proxy?url=...arasaac/no_2.png` → 400. **Corrected:** I first wrote that the Yes/No board "is now recorded `cached` (saved)". Wrong reading: `cached` is the raw status row a board gets when it is already stored (`services/persistence.js:2771-2777`, pushed before pictures are judged), and this was the account's second sync; on 12-11 I read Sync Details, which merges the content error and shows "Not saved yet" (`utils/sync_rollup.js` `with_errors`). The sync code is unchanged between `182361e46` and `36a8c240d`.
- Failed jobs today in the `-appbuild` namespace: 4 `detach_extra_data` uploads (`InvalidAccessKeyId`, the dead key in the shared `.env`) and 1 `remove_as_member` (`NoMethodError`) that ran after I had destroyed the synthetic org (my cleanup order; copy only).
- Sign-up fan-out: ~830 jobs in the queues after the sign-up, drained in ~4 minutes at ~6 jobs/s.

## 12-13 (night): second adversarial review of findings 2 and 3, on `36a8c240d`

Traci asked again. Two read-only reviewers, one per finding, each told to disprove it at current develop.
Key claims spot-checked before recording.

**Finding 2: FIXED on current develop; no longer a live finding.**
- CONFIRMED: #1544 (`8b7b478f0`, 12-12, "a board save no longer holds the owner's account row while
  it builds a missing button set") and #1542 (`307712279`, 12-13, "a new account's starter copy no
  longer locks its user row for minutes") are both in `36a8c240d` and neither is in `182361e46`, the
  build my reproductions ran on. At `36a8c240d`, `post_process` only sets `@build_buttonset_after_commit`
  (`app/models/board.rb:1323-1326`) and `build_missing_buttonset` runs after commit; `save_tracked_downstream`
  runs `expire_deep_shared_lists!` in `ActiveRecord.after_all_transactions_commit` with a retry job
  (`app/models/concerns/upstream_downstream.rb:218-240`). Specs added by those PRs not run by me.
- CONFIRMED empirically: tonight's iPad sign-up on `36a8c240d` (`teststudent1213i`, 22:14:27): all three
  user saves returned 200 in 54 to 114 ms, including the automatic one ~4 s after sign-up that returned
  500 after 15 s in every earlier sign-up. Not tested: a home-board pick inside the first two minutes.
- What remains, generic and low severity (CONFIRMED, reviewer, not spot-checked line by line): an
  online user save that fails is not queued or retried (`services/persistence.js` `updateRecord` online
  branch; `utils/home_board.js` has no retry); the picker shows an error. The never-settling promise
  from 12-11 stays unexplained, and its trigger is gone.

**Finding 3: REAL on current develop, with corrections.**
- CONFIRMED (spot-checked): `store_url_now` sets `url_id = this.normalize_url(url)` (`services/persistence.js:1530`)
  but the XHR (`:1610`) and the server proxy (`:1634`) fetch the raw `url`; nothing upstream rewrites
  (reviewer: `models/board.js` `map_image_urls`, `models/image.js` `personalize_url`; the rewrite in
  `image.js` is display-only). A 400 counts as a hard content error (`utils/sync_board_fallback.js`
  `passing_failure`), so every sync retries and fails. no_2.png 403, no.png 200 (checked again today).
- Wider than the fetch (reviewer, CONFIRMED by citation, not all spot-checked): the quick check, the
  `has_local_copy` check and the button display's `url_cache[image_url]` (`utils/button.js:812`) look up
  the raw no_2 key while saves go under the no.png key, so fixing only the fetch would stop the error
  but still re-download each sync and miss the fast display lookup.
- Offline effect (PLAUSIBLE, reviewer): unless some other board saved no.png, the "No" button's picture
  is broken offline on the Yes/No board, its most important button.
- PLAUSIBLE: a device without file storage can mask it when no.png is already in the data cache.
- My "now counts as saved" observation was a misreading (corrected above).
- Who is affected stays UNVERIFIED without a production read: the Yes/No board seeded before the seed
  fix (`lib/beta_seed.rb:235-250` only creates it when missing), its copies, and any button whose
  `image_urls` holds no_2.png. symbol-url.js has one entry, so no other rewritten URL is exposed.

## 12-13 (night): production read for finding #3 — production NOT affected

Traci asked for the production access grant. `prod-logs` PAM grant `95387263-...`, one hour,
self-activated (only reading the job's output needs it; running the job does not). Read-only
`rails runner` through the audited `lingolinq-migrate` job (execution `lingolinq-migrate-b7hf9`,
`USER_KEY` set, so one audited session row), inside `SET TRANSACTION READ ONLY` and rolled back.
Production image `6ec806de5`. Only counts and the system board's key were printed (script
`no2_probe.rb` in the session scratchpad).

Result (CONFIRMED): `button_images` rows whose URL contains `arasaac/no_2.png` (any host): **0**;
boards using one: 0. Rows with `arasaac/no.png`: 1. The system `lingolinq/yesno` was created
2026-08-22, after the seed fix, and has 5 copies, none using no_2.png.

So finding #3 affects no production user today. It is real in the code and hits databases holding a
Yes/No board seeded before the fix (the local dev DB, `lingolinq/yesno` created 2026-06-01), or any
future button saved with that URL. Staging's "without errors" sync fits this. Severity: low (latent),
not a launch blocker.

## 12-14: finding #3 fixed on a branch (not committed)

Traci: proceed with the fix. Branch `traci/fix/sync-rewritten-symbol-url` (worktree
`../LingoLinq-AAC-symbol-url`, from develop `697bd88f3`), under `/fix-proposal`. Its own log:
`docs/task-management/2026-12-13_sync-rewritten-symbol-url.md` on that branch. Uncommitted; one
complete related-test run is still owed (two reruns were truncated by host load).

## Cleanup (12-13, night)

Traci: clean up what is no longer needed for testing and not used by another session. Checked
first: no process had files open in either worktree, 0 connections to `lingolinq-appbuild`, no
`-appbuild` worker registered, the only emulator running was mine (5558 no longer up).
- Stopped `ios_webkit_debug_proxy`; `adb forward --remove-all` and `emu kill` on `emulator-5570`;
  `simctl shutdown` on the iPad simulator (device kept; the AVD kept).
- `dropdb lingolinq-appbuild`; deleted the 1,130 `lingolinq-appbuild:*` Redis keys (my namespace).
- `git worktree remove --force` for `LingoLinq-AAC-app-build` (clean, detached at `36a8c240d`) and
  `lingolinq_mobile-develop-build` (only the packaging edits to `www/init.js` and
  `www/domain_settings.js`, never to be committed; no commits).
- Left alone, not created by this session: `lingolinq_mobile-ipad-test`, `lingolinq_mobile-signup`.
- Synthetic test accounts remain: dev DB `teststudent1205a/b`, `1211a/b/c`; staging
  `teststudent1212s`, `teststudent1213a` (all `@example.com`).
- Lessons appended to `learnings-archive/2026-12.md`.

## Still running at handoff

Nothing (12-13, night). u-pkg not ticked: waiting on Traci.


## 12-19: rebuilt on develop `3417d79c4`; Android emulator and the oldest iPad simulator (Unfinished Task session)

Traci: run the checks on emulators of this session's own, and use the oldest iPad simulator in place of the physical
iPad. iOS 27 refuses the iPad Air 2 and the iPads 5th to 8th generation ("Incompatible device"); the oldest it takes is
the iPad (9th generation). Only iOS 27.0 and 27.1 runtimes are installed, so the real device's iOS 15 is not simulated,
and a simulator runs at the Mac's speed (screen size and model, not old hardware).
- Build: develop `3417d79c4` (worktree `../LingoLinq-AAC-ut-build`, removed), shell `9cccac9`
  (`../lingolinq_mobile-ut-build`, removed). `DEFAULT_HOST=localhost:5078`; bundle checks pass; `app.js` in the APK and
  in the simulator app byte-identical to `application-3db6ab3a...js`; shell tests 37/37; `assembleDebug` and simulator
  `xcodebuild` succeeded.
- Server: Rails on 5078 from the build worktree on the shared `lingolinq-development` (already at `20261212120000`, no
  migration needed), worker in `REDIS_NAMESPACE_SUFFIX=-utbuild`. New AVD `ll_ut_tablet` (`-gpu host`, port 5580) and
  simulator `LL UT iPad 9th` (`37F9D8E9-...`); both kept, stopped.

| Check | Android emulator | iPad (9th generation) simulator |
|---|---|---|
| 1. Bundle is develop's | PASS (APK `app.js` = bundle) | PASS (app `public/app.js` = bundle) |
| 2. Sign-up stays signed in | PASS: `teststudent1219u`, reload, force-stop + relaunch | PASS: `teststudent1219i`, reload, terminate + launch |
| 3. Boards open offline after force-close | PASS: 140/142 (airplane mode and `adb reverse` removed) | PASS: 161/163 from the device copy (server stopped) |
| 4. Offline cold start into Speak, no home board | PASS (real tap) | PASS |
| 5. Recorded sound offline | not rerun: passed 13 Dec on staging; `utils/utterance.js`, `utils/playback_sound.js`, `utils/persistence.js` and the sync download helpers unchanged since `182361e46` | same |
| 6. Flags follow System Settings | PASS: org without `goals`: server 55, app 55, compiled 56; undone | PASS, same; undone |

- The two misses in check 3 are again the empty `senner-baud-family`/`-friends` (saved copy, banner, 0 buttons).
- The one sync error each time is Yes/No's `no_2.png` (finding #3; fix on `traci/fix/sync-rewritten-symbol-url`, related
  tests on its merged head 5ad1291d4: 1092 tests, 1078 pass, 11 skip, 3 todo, 0 fail).
- Account saves right after sign-up: all 200 in 31 to 199 ms, including the automatic one ~4 s after (finding #2's
  lock is gone on current develop).
- iPad: by the end of the offline run the app said `online: true` with the server still down (the simulator shares the
  Mac's internet); every board was still served from the device.
- Failed jobs in `-utbuild`: `detach_extra_data` uploads (the local `.env` S3 region and dead key; local only), and one
  `remove_as_member` that ran after I destroyed the Android test org (my cleanup order; the iPad undo waited 8 s first
  and left none).
- u-pkg ticked on Mobile App Readiness (19 Dec), on Traci's instruction ("if it's finished, mark it done").
- Synthetic accounts left: dev DB `teststudent1219u`, `teststudent1219i` (`@example.com`).

## 2026-12-21: synthetic test accounts removed

- Dev (local `lingolinq-development`): `teststudent1205a`, `1205b`, `1211a`, `1211b`, `1211c` deleted with `Flusher.flush_user_completely`
  (one `user_permanently_destroyed` AuditEvent each, no boards or devices left). `teststudent1213i` was only in the private
  `lingolinq-appbuild` copy, already dropped. `teststudent1219u` and `1219i` (created 12-19 by another session) left alone.
- Staging (shared nonprod DB, audited `lingolinq-migrate-staging` runs `-6klpb` and `-9ljct`, USER_KEY set): `teststudent1212s`
  (last use 12-13) and `teststudent1213a` (last use 2026-12-14T02:06Z) deleted, each only after checking no use since. Job definition
  unchanged (`exec;rake;db:migrate`).
- 12-21 (later): `teststudent1219u` and `1219i` deleted too (the 12-19 session's worktrees gone, no processes, no use since
  12-19); AuditEvents 1327, 1328.

## 2026-12-21: how the app reaches AWS (local `.env` key)

- No keyless AWS path exists on develop: `lib/uploader.rb:12-22,124-127` builds `Aws::Credentials` from `AWS_KEY`/`AWS_SECRET`
  (or `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`), so the SDK's default chain (SSO profiles, roles) is never used, and with
  no key every upload refuses (`remote_credentials?` guards). SES, SNS and MediaConvert read the same pair.
- What did change (`scripts/gcp/iam/README.md`): at the GCP cutover production got its own least-privilege IAM user
  (`lingolinq-cloudrun-prod`), stored in 1Password "LingoLinq Prod" item `AWS Cloud Run` and seeded into Secret Manager;
  Cloud Run mounts `AWS_KEY`/`AWS_SECRET` from there (`deploy-cloudrun.yml` NON_BOOT_SECRETS). Nonprod (staging and dev) runs
  as the `lingolinq-app` user. Keyless Workload Identity Federation is GitHub Actions to GCP only, not AWS.
- The local key: STS `GetCallerIdentity` answers `InvalidClientTokenId` today, so the key no longer exists (consistent with the
  old Render-era key being retired). `AWS_REGION=us-east-1` locally; every deployed env sets `us-west-2`.
- 12-21: Traci chose option 1 (no local uploads; test them on staging). Shared `.env` `AWS_REGION` changed us-east-1 to us-west-2 on her instruction; the dead key left as is.
