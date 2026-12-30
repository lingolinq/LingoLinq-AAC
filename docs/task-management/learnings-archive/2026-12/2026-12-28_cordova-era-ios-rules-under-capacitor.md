## 2026-12-28: an iOS rule written for the Cordova app can misfire in the Capacitor app; measure it on the phone

Two `system == 'iOS'` rules from the Cordova build were wrong in the Capacitor iPhone app, and nobody had noticed:
`speecher.device_voices` emptied the voice list (the shell's speech bridge had 193 working voices), and persistence
encoded a cached file's link once more (the shell's link is already encoded, so a `%` in the name became `%2525`).

- **The iPhone app is the measuring instrument for any iOS-app rule.** It already runs with `system` iOS and
  `installed_app`, so it shows today what an iPad would get after reporting iOS. A temporary console probe in the
  test shell (`xcrun devicectl device process launch --console`) answered both questions in one launch.
- **Read the shell's bridge before trusting a rule's comment.** The comments described WebKit speech and `file://`
  links; the shell's `www/tts_bridge.js` and `www/filesystem_bridge.js` replaced both.
- **`utils/persistence.js` exports a Proxy to `window.persistence`.** A test through the import exercises the
  service, not the utils copy. Test the utils copy's own code on `persistence.constructor.create()` with
  `window.persistence` cleared.

See [iPhone app voices and file links](../../2026-12-28_ios-app-voices-file-links.md).
