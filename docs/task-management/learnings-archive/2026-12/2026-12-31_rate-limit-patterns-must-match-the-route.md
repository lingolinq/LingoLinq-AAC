**A path-based rate limit covers only the spellings its pattern allows, so test it against the route.**

- Rails routes more than one form of a `resources` path to the same action, so the pattern has to cover all of them.
- Use `[^/]+` for one path segment, not `\w+`.
- A pattern for a route that does not exist fails silently. Pair it with a `recognize_path` check in the spec.
- Cite `spec/initializers/throttling_paths_spec.rb`.
