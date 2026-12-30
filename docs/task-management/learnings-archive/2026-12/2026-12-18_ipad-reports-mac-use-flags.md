## 2026-12-18: an iPad reports a Mac, so give readers a flag for what they mean instead of changing `system`

Since iPadOS 13 an iPad's user agent says Macintosh, in Safari and in the Capacitor web view, so `capabilities.system`
is "Mac" on iPads. The tempting fix is `system = "iOS"`, but `system` has readers written for the iPhone's old
Cordova build that would break an iPad: a 0.2x speech rate when there is no `system_version` (`speecher.js:384`),
an emptied device voice list in the installed app (`speecher.js:159`) and re-encoded local file URLs
(`services/persistence.js:433` and its `utils/` copy). Instead `platform_detect.js` adds `ios_device` (any iPad or iPhone) and `ios_app` (one in the
installed app), and only the readers that were wrong on iPads (`no_linky` for the App Store link rule, the support
dialog's iOS list) read them.

- **List every reader of a field before changing what it holds.** A detection fix is a behaviour change for every
  reader, not only the one in the bug report. Here three of the readers would have regressed.
- **Check a label change against the readers that branch on the label.** Setting `browser = "App"` in the iOS app
  looked cosmetic, but `speecher.js:1071` and `application.js:2508` branch on `browser == "Safari"`. They stay
  unchanged only because the iPad web view's user agent has no Safari token (measured in #1201: `browser` was
  "Web browser"). Cite the measurement rather than assume it.
- **Grep for the old test, not only the field.** The first sweep listed readers of `capabilities.*` and missed
  `controllers/support.js`, which ran its own `/ipad|ipod|iphone/` user-agent test; turning `no_linky` on emptied
  that page in the iPad app. When a flag replaces an ad hoc check, search for every copy of the check too.

See [iPad detection](../../2026-12-18_ipad-detection.md).
