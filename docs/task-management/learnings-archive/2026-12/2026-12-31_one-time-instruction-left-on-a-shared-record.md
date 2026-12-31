# A one-time instruction saved as a record attribute goes out again with the next save

`management_action` ("add this person") is an attribute on the organization and room records. A save sends every attribute,
the server never returns this one, and pages share the record, so whatever one page left went out with the next page's save.
A refused add on People made Settings impossible to save until a reload.
Use `utils/save_once.js` for such a value. Clear it right after calling `save()`: Ember Data has already copied what it will
send, and a second save before the answer must not carry it. After success also push null into the store, because the accepted
value becomes the saved copy that `rollbackAttributes` goes back to.
A test needs two saves of the same real record, the second from another page. A test of one save passes on the broken code.
Cite `app/frontend/app/utils/save_once.js`, `app/frontend/tests/integration/organization-member-change-test.js`.
