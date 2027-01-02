**A pop-up's promise also resolves when the person leaves it.** `modal.open(...)` resolves with `true` when a dialog calls
`close(true)`, with `undefined` on any route change (`global_transition` calls `modal.close()`), and with `{replaced: true}` when
another pop-up opens. So "go on when it closes" code has to check the value: with a bare `.then`, following the pop-up's own link
would also carry on. Two more traps in the same place: a plain `function()` callback has no `this`, and `home_in_speak_mode` calls
`toggle_mode`, which asks again unless it is passed `reminded`. Cite `after_speak_reminder` in
`app/frontend/app/services/app-state.js`.
