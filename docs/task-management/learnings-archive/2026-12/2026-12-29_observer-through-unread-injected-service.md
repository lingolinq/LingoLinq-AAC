**An `observer('service.prop')` through an injected service never fires until something reads the service.**
In Ember 5.12 `service('x')` is a lazy getter, so an observer on `x.prop` has nothing to watch until
`this.x` is first read. On PR #1662 `refreshImportedBoards` on `controller:user/index` looked right and
never ran, because no code or template on that controller read `imports`. Read the service in `init`.
Test it by changing the property on the service looked up from the owner: going through
`controller.imports` in the test does the missing read and hides the bug.
See `docs/task-management/2026-12-29_import-status-review-fixes.md`.
