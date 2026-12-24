## 2026-12-22: a byte budget bounds bytes, not the memory or time they cost

A limit on how many bytes an import reads did not bound what parsing them costs: parsed board JSON
takes many times its bytes, and nested lists cost time per pair. Cap each kind of work where it
happens (bytes read, JSON held, items per board, reads counted with a floor), check before the
expensive step (entry count before the zip is opened, file size before it is read), and measure the
caps against the largest real inputs you can get, not just the repo's samples. And keep a public
repo's log at claim level while the fix is open. See
[import resource limits](../../2026-12-22_import-resource-limits.md).
