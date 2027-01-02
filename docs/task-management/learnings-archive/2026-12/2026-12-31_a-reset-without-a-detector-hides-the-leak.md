**A reset that cleans up after a broken test, with nothing failing that test, hides the leak.**
The first harness fix cleared utils/modal dialog state after every test and only logged what it
cleared; two tests went on leaving dialogs open, unnoticed, because nothing turned red. Detect first
and fail the test that leaked (a leak check finding), then reset only so the failure does not
spread. Check exactly the fields that broke the contract (`is_open()`'s two), not every field a
correct close also leaves set, or the check fails good tests and gets switched off.
See `app/frontend/tests/helpers/leak-check.js`.
