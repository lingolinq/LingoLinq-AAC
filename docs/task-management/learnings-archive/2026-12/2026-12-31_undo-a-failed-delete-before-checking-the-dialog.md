**Undo a failed `deleteRecord()` first, and only then check whether the dialog still exists.**
Leaving the page destroys the dialog while its request is still out. If the failure handler returns early on `isDestroyed`,
the record stays marked as deleted, loading the list again does not clear it, and the next "save" sends DELETE.
A failed request here rejects with `{fakeXHR: {status}}`, not Ember Data's `errors[0].status`: a test that invents the
error object passes while the real page fails.
Cited: `delete_sound`, `app/frontend/app/components/confirm-delete-sound.js`.
