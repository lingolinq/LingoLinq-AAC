**`modal.close('some-dialog')` closes whatever dialog is open: the argument is a result, not a name.**
A finished background import called it and took down Record Message with an unsaved recording in it. When work that can
outlive its dialog ends, check `modal.is_open('its-template')` first
(`recording_selected`, `app/frontend/app/services/content-grabbers.js`). `models/log.js` has the same call.
Testing a retry with the same file: Playwright's `setInputFiles` with a buffer always sends `change`, so it passes with
the bug present. Use DevTools `DOM.setFileInputFiles` with a real file path, which behaves like the file picker.
