**Clearing a shared singleton on the way in does not protect the module that runs next.**
The big-button module reset utils/modal in `beforeEach` only. Three of its tests opened dialogs
through utils/modal and never closed them, so `_component_based_template` stayed set and `modal.is_open()`
stayed true. The Visual Scenes launch test, with no reset of its own, was refused by
`open_visual_scene` only in full-order runs. A module that writes a singleton puts back what it found
in `afterEach`; the leak check now fails a test that leaves a dialog open, and a harness reset after
it stops the failure spreading. See `app/frontend/tests/helpers/modal-leftovers.js`.
