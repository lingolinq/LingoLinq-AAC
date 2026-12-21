# Interactive activities milestone

Base: develop at 7fc642dd3eafd56e2f04707876b27ca58b947b35, matched by GitHub compare. Related Jira search returned KAN-240.

- CONFIRMED: Current sidebar click passes the whole entry, but raw dispatch reads the template's data-bd-arg and the board-detail action interprets it as a board key (user/board-detail.hbs:2226, raw_events.js:172, user/board-detail.js:9496).
- CONFIRMED: Rails saves ordinary board keys, Alert and special actions. The special action writer does not retain a board key (user.rb:4561). The frontend keeps these as distinct items (models/user.js:682).
- CONFIRMED: The classic sidebar hands the entry directly to the application special action (application.hbs:1692). Switch scanning has no sidebar group (scanner.js:302).

Use an opaque identity for the rendered special object, leaving raw event dispatch and its mouse deduplication in place. An alternative is a synthetic click on the same DOM button. That would depend on fallback routing and pointer deduplication across each source. The regression must resolve a keyless special entry in the presence of another entry with the same label and reject stale identities. Hardware switch and gaze behavior require device validation.
