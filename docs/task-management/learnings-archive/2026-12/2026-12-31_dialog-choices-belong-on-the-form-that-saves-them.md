# A dialog's choices belong on the form that saves them

Preferences saves only what differs from its copy at load. A dialog opened from it wrote consent choices onto the account record
instead, so the page showed "off", saved "on", and an opt-out was skipped as "no change". Give the dialog the form's unsaved copy.
Do not write values from `willDestroyElement` if the page underneath shows them: it runs during a redraw, and Ember throws. A
modal's promise also resolves before that hook runs, so `.then` reads the old values. Test with the real page and dialog together.
Cite `app/frontend/app/controllers/user/preferences.js` (`logging_changed`), `app/frontend/app/components/enable-logging.js`.
