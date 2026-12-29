# A gate that skips background work must tell the page that is waiting for it

**Keywords:** transcription, polling, untranscribable, consent gate, silent return, sound.js, JsonApi::Sound

- `ButtonSound#schedule_transcription` gained five "not permitted" exits over time. None told the API, so
  the page polled each skipped recording for two hours. When adding an early `return` to background work,
  check what the client polls for.
- Compute "blocked" when it is read, from the same method the worker uses. A saved flag goes stale when the
  setting changes.
- Anyone can view a sound by id, so an account-level answer needs its own permission check, with the
  token's scopes.

Source: `docs/task-management/2026-12-28_kan-276-transcription-skipped-status.md`.
