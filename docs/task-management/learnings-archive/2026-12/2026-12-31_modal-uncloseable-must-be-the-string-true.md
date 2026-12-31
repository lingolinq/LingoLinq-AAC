**`@uncloseable` on a dialog must be the string "true": a boolean blocks the backdrop but not Escape.**
`<ModalDialog @uncloseable={{this.saving}}>` writes `data-uncloseable=""`, and the document's Escape handler only honours
`"true"`, so the dialog closes in the middle of a save. Write `{{if this.saving "true"}}`, return early from `close` as
well (that covers X and Cancel), and test with a real Escape key.
Cited: `is_closeable`, `app/frontend/app/utils/modal.js`.
