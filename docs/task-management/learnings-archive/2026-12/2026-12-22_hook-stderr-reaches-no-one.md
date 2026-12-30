## 2026-12-22: a hook's stderr reaches no one when it exits 0

- **Report from a hook on stdout, not stderr.** Claude never sees stderr from a hook that exits 0, and the
  person sees it only in debug logs. Plain stdout, or JSON `hookSpecificOutput.additionalContext`, from a
  SessionStart hook is added to the agent's context; `systemMessage` is shown to the person.
- **Check what a hook delivers with a headless probe.** A throwaway project with the hook in
  `.claude/settings.json` and `claude -p "Quote verbatim any text in your context that mentions <marker>"`
  shows what reaches the model. Ask for the text itself: asked whether "a hook reported" something, the
  model answered NONE while the report was in its context. The session transcript's hook entries are the
  record that does not depend on the model's answer.
- **A service start that exits 0 is not proof it started.** The Ubuntu `redis-server` init script exits 0
  even when the daemon fails to start. Probe the service (`pg_isready`, `redis-cli ping`) instead.

See [session start hook warning](../../2026-12-22_session-start-hook-warning.md).
