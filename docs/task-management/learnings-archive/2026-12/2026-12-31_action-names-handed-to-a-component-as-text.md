# An action name handed to a component as text breaks when the component stops using sendAction

`sendAction('delete_user', ...)` looked a name up on the caller, so `@delete_user="delete_unit_user"` worked. Once the
component calls `this.delete_user(...)`, the text is not a function and every click throws. The rooms' Remove User button was
dead from 2026-02-10 to 2026-12-31 this way. When you replace a `sendAction`, search every template that uses the component
and pass `{{this.ctrlAction "name"}}` instead.
The fault is in the calling template, so test that template with its real controller. A test that hands the component its own
function passes on the broken page.
Cite `app/frontend/app/templates/organization/rooms.hbs`, `app/frontend/tests/integration/rooms-buttons-test.js`.
