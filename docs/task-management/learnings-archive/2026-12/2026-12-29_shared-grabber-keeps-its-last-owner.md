**`contentGrabbers.soundGrabber` keeps the last dialog that used it, so page-level code must not read `this.controller`.**
Nothing in the app calls `unlink()`, so after Record Message or button settings closes, the grabber still points at that
dialog, with its person and its board's language. "Upload Recording(s)" on the recordings page read both and saved one
person's recording to another's account. Take the owner from the page, when the file is picked, and pass it down
(`recordings_page_owner` and `save_sound_record`, `app/frontend/app/services/content-grabbers.js`). A development build
hides this: writing to the closed dialog throws there and is ignored in production, so reproduce it with
`ember build --environment=production`.
