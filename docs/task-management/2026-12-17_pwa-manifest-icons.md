# Installed web app shows a blank page icon on the Windows taskbar

## Scope

Scot installed the web app from Dev (2026-12-17) and the Windows taskbar shows a blank white page
instead of the LingoLinq icon. Task: add 192x192 and 512x512 icons to the web app manifest, for the
production, Dev and Staging icon sets. Small UI fix to a shipped feature: no feature flag.

## Diagnosis

- The manifest is `GET /manifest.webmanifest` (`config/routes.rb`), answered by
  `OfflineShellController#manifest` from `OfflineShell.manifest` in `lib/offline_shell.rb`. Its
  icons come from `OfflineShell.manifest_icons(label)`, which maps `MANIFEST_ICON_SIZES =
  [180, 152, 120, 76, 60]` to `/icons/logo-<size>[-dev|-staging].png`.
- So the largest icon any installed copy can get is 180x180. Chromium's install criteria ask for
  at least a 192x192 and a 512x512 icon (web.dev "Add a web app manifest", Lighthouse
  "installable-manifest", MDN "Making PWAs installable"; checked 2026-12-17 by the session that
  wrote the handoff). With neither, Chromium falls back on what it can find, and on Windows that
  shows as the generic page icon.
- That the two sizes fix the Windows taskbar icon specifically is expected, not proven. Confirm by
  reinstalling the Dev app after this deploys (an installed app keeps the icon it saved).

## How the existing icons were made, and how the new ones match

- Base icons (`docs/task-management/2026-09-15_homescreen-icons.md`): the square mark
  `app/frontend/public/images/LL_Logo_Light_Muted.png` (5933 px) flattened on white, then resized.
  Reproduced with Pillow (flatten on white, then Lanczos resize): largest channel difference 4/255
  against the existing 180 and 60, so the same method within resampler rounding.
- Badged icons (`docs/task-management/2026-12-03_installed-app-env-badge.md`): each base icon drawn
  on the favicon's 32-unit grid with the badge `rect` and `path` copied from
  `public/images/favicon-dev.svg` / `favicon-staging.svg`, rendered in headless Chrome on white.
  Reproduced: all ten existing badged files (five sizes, two hosts) come out pixel-identical
  (largest difference 0). The same script makes the 192 and 512 badged copies.
- Headless Chrome clips a screenshot whose window is exactly the icon size (seen at 180), so the
  render uses a larger window and crops the top-left square.

## Change

- Six new files: `public/icons/logo-{192,512}.png`, `-dev.png`, `-staging.png`.
- `MANIFEST_ICON_SIZES` gains 512 and 192 (largest first, as before). `"purpose"` stays unset,
  which the spec defines as `any`; no maskable icon, since the source has no safe-zone padding.
- The six files join `OfflineShell::STATIC_FILES` so the offline copy has them.
- Specs: the two manifest examples that pinned the icon count at 5 now pin 7, because the icon set
  they describe changed. A new example checks that each manifest (production, Dev, Staging) carries
  a 192x192 and a 512x512 icon.

## Validation

- Freshness: web.dev "Add a web app manifest" and Chrome's Lighthouse "installable-manifest" page both
  state the 192 and 512 requirement (searched 2026-12-17).
- RSpec (Ruby 3.4.13, own test database and Redis namespace):
  `spec/controllers/offline_shell_controller_spec.rb`, `spec/lib/offline_shell_spec.rb`,
  `spec/controllers/boards_controller_spec.rb`: 93 examples, 0 failures, 1 pending.
- The new checks fail without the fix: with the old `MANIFEST_ICON_SIZES`, the offline-shell controller spec
  gives 30 examples, 6 failures ("no 192x192 icon on app.lingolinq.com", dev and staging likewise, plus the
  three examples that count the icons: production, Dev and Staging). With `public/icons/logo-512-staging.png` moved away, the static-files and staging
  manifest examples fail ("missing public/icons/logo-512-staging.png"): 55 examples, 2 failures.
- Looked at all six new icons side by side: plain mark, D badge (green) and S badge (rust) at both sizes,
  placed as on the existing sizes.
- Not yet verified: the Windows taskbar icon itself. Needs a reinstall of the Dev app after deploy.
