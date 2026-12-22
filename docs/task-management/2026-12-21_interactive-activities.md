# Interactive activities milestone

Base: develop at 7fc642dd3eafd56e2f04707876b27ca58b947b35, matched by GitHub compare. Related Jira search returned KAN-240.

- CONFIRMED: Current sidebar click passes the whole entry, but raw dispatch reads the template's data-bd-arg and the board-detail action interprets it as a board key (user/board-detail.hbs:2226, raw_events.js:172, user/board-detail.js:9496).
- CONFIRMED: Rails saves ordinary board keys, Alert and special actions. The special action writer does not retain a board key (user.rb:4561). The frontend keeps these as distinct items (models/user.js:682).
- CONFIRMED: The classic sidebar hands the entry directly to the application special action (application.hbs:1692). Switch scanning has no sidebar group (scanner.js:302).

Use an opaque identity for the rendered special object, leaving raw event dispatch and its mouse deduplication in place. An alternative is a synthetic click on the same DOM button. That would depend on fallback routing and pointer deduplication across each source. The regression must resolve a keyless special entry in the presence of another entry with the same label and reject stale identities. Hardware switch and gaze behavior require device validation.

Paused under CLAUDE.md Rule 0 item 13. Both standalone reproduction attempts failed in the scratch harness before the assertion (method extraction, then a duplicate declaration). The draft Ember regression is in tests/unit/controllers/sidebar-special-test.js. The remaining work begins by obtaining an assertion-level red result, then implementing and falsifying the proposed identity fix. The sidebar editor, both flags, scene viewer, persistence changes and browser/device checks remain open.

The in-flight `npm test -- --filter 'sidebar special'` and dependency probe were interrupted (exit 130). Ember printed the command banner only. No Rails or browser test result was produced.

## Implementation

The repaired source harness failed at the keyless dispatch assertion on the untouched controller. Native click passed its control assertion. After the fix the harness passes repeated keyless activation and ignores stale identity. The original controller supplied to the same harness still fails.

- The current sidebar uses Ember object identity for raw dispatch. Stored typed buttons use their own persistent IDs. Classic sidebar activation continues to pass the entry object. The scanner collects both visible sidebar layouts.
- The Add Button editor saves a literal phrase, a scene ID, or a supported communication action through the existing sidebar preference save path. Rails validates the typed payload and preserves existing board and special entries.
- `sidebar_buttons` and `visual_scenes` are independent and opt-in. A normal board button selects the Zoo in Button Settings under Sound, stored as the standalone vocalization `:visual-scene(demo-zoo)`. A sidebar Zoo button stores `scene_id: demo-zoo`. Both open the same native modal from Speak Mode.
- V1 uses `demo-zoo-photo` for the bundled original illustration. The giraffe has centered image-relative geometry `41, 34, 24, 42` and says “Look at the giraffe!” The butterfly has geometry `65, 40, 16, 27` and says “A butterfly!” Their action is `speak`. Offline shell precache includes the local artwork.
- A live compare during initial implementation found develop had advanced to `e1bfca6`. Its changed paths covered translations and Google OAuth, with no overlap in the milestone code. The branch stayed on its original base for that implementation pass.

Rails ran the sidebar, feature flag, and offline shell suites against a disposable PostgreSQL cluster with CI's generated-asset setup. Result: 108 examples, 0 failures. Chromium exercised the native viewer in desktop and portrait layouts. Rendered hotspots matched the v1 center and size percentages at widths 1280px and 390px. The smallest measured hotspot was 51 × 57 pixels. Physical switch, dwell and gaze hardware, native voices and installed-device offline use need device validation.

Final browser verification on the local build completed with 36 tests and 129 assertions, zero failures or skips. The repository JS lint gate reported zero new findings and template lint exited successfully. Both lint baselines are untouched. [KAN-275](https://lingolinq.atlassian.net/browse/KAN-275) tracks this milestone and its device checks.
