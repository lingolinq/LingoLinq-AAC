## 2026-12-29: two local spec runs on one Redis clear each other's keys

`spec_helper.rb` deletes every key in the test Redis namespaces before each example, so two spec
runs on the same machine and Redis (two worktrees, two sessions) delete each other's keys mid-example.
An example that writes a Redis key and reads it back a moment later fails at random while another
run is going, and passes alone or on CI, which runs each job alone. Seen on the admin trends example
in `logs_controller_spec.rb`; reproduced by clearing the test keys from a second process against a
private Redis. Before calling a local Redis-backed failure a regression, check whether another spec
run overlapped it, or rerun against a private `REDIS_URL` (a separate `redis-server --port`).
See [import resource limits](../../2026-12-22_import-resource-limits.md).
