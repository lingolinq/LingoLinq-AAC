# Expired board download link (#1586)

## Goal

On the Download/Print board modal, replace an expired S3 link with a short message and a button that starts the same download again.

## Diagnosis

- The ready link is read only in `app/frontend/app/components/download-board.hbs` from `progress.result.download_url`.
- `Board#generate_download` signs that URL once (`S3_EXPIRATION_TIME=60*60` in `lib/uploader.rb`).
- The live modal is the converted component `DownloadBoard`, opened with `{ type, has_links, id }`. The leftover `controllers/download-board.js` is not the rendered path.
- The this-board vs all-linked-boards choice is the `decision` argument to `startDownload` (`"this"` or `"all"`). It was not stored, so a restart has to keep it on the component.

## Change

Option 1 only: after 55 minutes, hide the link, show "This link has expired", and offer a restart that reuses the stored choice. Clear the timer on close and destroy.

## Verification

Red tests first on develop, then the same tests after the change, related download-board tests, locale/i18n specs, and `npm run lint:js:ci`. No browser check: Rails and Ember servers were not started.
