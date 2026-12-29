## 2026-12-22: a byte budget bounds bytes, not the memory or time they cost

A limit on how many bytes an import reads did not bound what parsing them costs: parsed board JSON
takes many times its bytes, and nested lists cost time per pair. Cap each kind of work where it
happens (bytes read, JSON held, items per board, reads counted with a floor), check before the
expensive step (entry count before the zip is opened, file size before it is read), and measure the
caps against the largest real inputs you can get, not just the repo's samples. And keep a public
repo's log at claim level while the fix is open.

Round 2 (2026-12-28) added three more. A cap keyed on something the uploader chooses, such as a file
name, is not a cap: count the work where it happens (the board string obf parses), whatever it is
called. A check inside a shared parser counts whatever each caller passes, and the nested import
path passed every board the whole set's lists, so trace each caller before trusting a per-item
count; measuring real sets one level below the real entry point (`OBF::External.from_obz` instead
of `Converters::Utils.remote_to_boards`) missed it. And bounding parsing does not bound what the
import does next: cap the counts that drive the later work (boards, buttons) too.

Round 3 (2026-12-28) changed the approach. When each review round finds new paths and one of them
was opened by the previous fix, stop adding caps per path and bound the job instead: a watcher in a
separate process (a thread cannot run while C code holds the GVL), killing with a signal the job
framework does not retry. Keep only the cheap early refusals in front of it. See
[import resource limits](../../2026-12-22_import-resource-limits.md).
