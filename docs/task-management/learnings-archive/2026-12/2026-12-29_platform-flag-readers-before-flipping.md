**Before changing what a platform flag reports, list every reader and what each does with the new value.**
Making an iPad report `system == 'iOS'` looked like one line in `utils/platform_detect.js`, but 83 lines in 22 files
read that flag. Most were harmless (Cordova-only branches the Capacitor app never reaches), one would have made iPad
speech five times slower (iOS with no version number), and three spread bugs the iPhone already had (gestures the
tracker cannot detect, a stale scanning warning, an unguarded plugin call). Grep the flag and its siblings
(`system_version`, `ios_version`, the app-state copy), fan the readers out to reviewers by file, and verify each
finding before deciding. A test that pins the old value (here "iPad stays Mac") is a recorded decision: ask before
rewriting it. See `docs/task-management/2026-12-28_ipad-reports-ios.md`.
