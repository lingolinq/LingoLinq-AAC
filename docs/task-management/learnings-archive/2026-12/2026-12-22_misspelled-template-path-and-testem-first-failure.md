**A misspelled template path renders nothing, and testem shows only one failure per test.**
`{{else if this.exta_users.errors}}` in `app/frontend/app/components/user-select.hbs` was never true for four years
(the component sets `extra_users = { error: true }`), so a failed load showed "No users available"; Glimmer reads an
unknown path as `undefined` without a warning, so check a template branch's name and shape against the line that sets it.
Testem reports only a test's first failed assertion, so a later `notOk` is neither shown passing nor failing: to prove
what a broken state renders, dump `innerHTML` in a throwaway edit and restore the file. An empty `--filter` runs the
whole suite; some test files use `QUnit.module(`, so a grep for `^module(` finds nothing.
