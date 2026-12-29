**Measure a layout fix in the layout the device actually uses, and every padded ancestor.**
A phone gutter that looked like one 54pt padding was three layers (shell 22, workspace 16, main 16), so
changing one rule would have changed little. The fix was measured on the Mac in Gentle while the phone
ran Focused; the user still saw the old padding, and only an on-device probe (computed padding per
ancestor) and a `xcrun devicectl device capture screenshot` settled it. Read the body classes on the
device first, and list the computed padding of each ancestor before choosing which rule to edit.
See `docs/task-management/2026-12-28_preferences-phone-padding.md`.
