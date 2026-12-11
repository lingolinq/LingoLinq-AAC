# Badge the installed app's icon and name on Dev and Staging

## Scope

After #1463, the Chrome tab on Dev and Staging shows a D or S badge, but an installed copy of the web app (Chrome "Install", Add to Home Screen) still shows the production icon and the name "LingoLinq". Scot tested Dev and asked for the installed app to carry the same marker. Production stays unchanged.

## Diagnosis

- An installed web app takes its name and icons from `/manifest.webmanifest`, built per request by `OfflineShellController#manifest` from `OfflineShell.manifest(app_name)` (`lib/offline_shell.rb`). Its icons are the fixed `MANIFEST_ICONS` list (`/icons/logo-<size>.png`), the same on every host.
- iOS and Android Home Screen icons come from the `apple-touch-icon` links in `app/views/layouts/application.html.erb`, also fixed.
- #1463 chose the label from the exact request host inside the layout. The manifest needs the same choice, so the host table moves to one helper both read.
- The manifest link and route exist only when `OFFLINE_APP_SHELL` is on (the route returns 404 otherwise). Scot's install on Dev means it is on there; not checked for Staging.

## Plan

- `ApplicationHelper#environment_tab_label`: `'DEV'` or `'STAGING'` from the exact request host, nil elsewhere. The layout uses it instead of its own `case`.
- `OfflineShell.manifest(app_name, label)`: name `"LingoLinq [DEV]"` and `/icons/logo-<size>-dev.png` icons when labelled; unchanged otherwise.
- Ten badged PNGs (five sizes, two hosts) made from the existing icons with the badge from `favicon-dev.svg` / `favicon-staging.svg`.
- Literal touch-icon hrefs per host in the layout (the offline-shell spec scans literal hrefs), and the ten files in `OfflineShell::STATIC_FILES`.

## Limits

- An installed Chrome app picks up a new icon and name only when Chrome next checks the manifest (it does this on its own schedule). iOS never updates an icon already on the Home Screen. Reinstalling shows it at once.

## Implementation and validation

- Icons: rendered with Chromium from each existing `public/icons/logo-<size>.png` plus the badge markup copied from the favicon SVGs (same 32-unit grid, so the badge sits where it does in the tab). Same opaque white background as the originals.
- `ruby -c` on every changed Ruby file; the layout's ERB compiles.
- Loaded `lib/offline_shell.rb` in plain Ruby and repeated the offline-shell spec's scan: all 23 linked static paths are in `STATIC_FILES` and every entry is a real file. `manifest('LingoLinq')` is unchanged; `manifest('LingoLinq', 'DEV')` names `LingoLinq [DEV]` with the `-dev` icons.
- New specs (no existing spec changed): `spec/controllers/boards_controller_spec.rb` checks the tab label, favicon and touch icons on both hosts and the production markup on four other hosts, including a lookalike; `spec/controllers/offline_shell_controller_spec.rb` checks the manifest name and icons on both hosts and a lookalike.
- Not run locally: RSpec (this machine has Ruby 3.3.6, the project needs 3.4.13). CI runs it. No live install test until this reaches Dev.
