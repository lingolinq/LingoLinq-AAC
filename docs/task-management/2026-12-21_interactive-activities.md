# Interactive activities milestone

Base: develop at 7fc642dd3eafd56e2f04707876b27ca58b947b35, matched by GitHub compare. Related Jira search returned KAN-240.

- CONFIRMED: Current sidebar click passes the whole entry, but raw dispatch reads the template's data-bd-arg and the board-detail action interprets it as a board key (user/board-detail.hbs:2226, raw_events.js:172, user/board-detail.js:9496).
- CONFIRMED: Rails saves ordinary board keys, Alert and special actions. The special action writer does not retain a board key (user.rb:4561). The frontend keeps these as distinct items (models/user.js:682).
- CONFIRMED: The classic sidebar hands the entry directly to the application special action (application.hbs:1692). Switch scanning has no sidebar group (scanner.js:302).

Use an opaque identity for the rendered special object, leaving raw event dispatch and its mouse deduplication in place. An alternative is a synthetic click on the same DOM button. That would depend on fallback routing and pointer deduplication across each source. The regression must resolve a keyless special entry in the presence of another entry with the same label and reject stale identities. Hardware switch and gaze behavior require device validation.

Paused under CLAUDE.md Rule 0 item 13. Both standalone reproduction attempts failed in the scratch harness before the assertion (method extraction, then a duplicate declaration). The draft Ember regression is in tests/unit/controllers/sidebar-special-test.js. The remaining work begins by obtaining an assertion-level red result, then implementing and falsifying the proposed identity fix. The sidebar editor, both flags, scene viewer, persistence changes and browser/device checks remain open.

The in-flight `npm test -- --filter 'sidebar special'` and dependency probe were interrupted (exit 130). Ember printed the command banner only. No Rails or browser test result was produced.
