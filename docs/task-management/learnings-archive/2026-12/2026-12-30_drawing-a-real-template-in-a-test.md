# Drawing a real template with plain data (2026-12-30)

- **A route or modal template can be drawn in a rendering test without its controller.** Import it
  (`frontend/templates/user/log`), or take a component's own with
  `getComponentTemplate(owner.factoryFor('component:x').class)`, and use it as the `layout` of a bare
  `Component.extend({ layout, ctrlAction, ...data })` drawn with `{{component this.drawn}}`. That covers markup rules
  across dozens of screens in one file: `tests/integration/controls-have-names-test.js`.
- **`{{on}}` with a missing handler fails as "Cannot read properties of undefined (reading 'bind')".** Give every
  handler the template names a no-op.
- **`title` is not a safe name for an icon-font button.** The glyph is CSS content, and a browser may use it as the
  name before it reaches `title`. Use `aria-label`.
- **`<label for>` on a button that opens a menu replaces the button's text**, so the current choice is no longer read.
  Point `aria-labelledby` at the label and at the text inside the button.

See [controls without names](../../2026-12-30_controls-without-names.md).
