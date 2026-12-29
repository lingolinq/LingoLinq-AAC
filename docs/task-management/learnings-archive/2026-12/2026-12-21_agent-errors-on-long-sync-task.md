## 2026-12-21: an agent's own errors on a long sync task (#1212), and the habits that answer them

Errors in the #1212 sync-stall work, each with the habit now in `CLAUDE.md` ("Keeping your own error rate down"):

- **A design from a context summary.** Proposal v4 put a wait inside `board_lookup`, which the whole lookup's 30 s
  step limit (`services/persistence.js` `time_promise`) would have cut. The summary kept the conclusion, not the
  limit. Map the flow from the code into the task log, then design from the map.
- **A reviewer's fix passed on untraced.** A review's "wait before `keep_stored_board`" was adopted as a plan item;
  it could not work for the same 30 s reason. Treat a suggested fix as a finding to trace.
- **A half-wrong claim.** Two tests were said to be affected by the direct late write; one was not. Label claims
  checked or unchecked, and keep unchecked ones as open questions.
- **Patching one mechanism repeatedly.** Two reviews running (v5, v5.1) found new gaps in a second wait added beside
  the board lookup, each fix copying something the lookup already did. Redesign the step (v6: the lookup itself lasts
  as long as its download) instead of patching the next gap.
- **Silent shell failures.** A `timeout` wrapper that macOS does not have, and a stray `cat` waiting on input. One
  purpose per command; check the tool exists; empty output is a failure until explained.
- **A test that checked nothing.** "a late answer never replaces a newer or changed copy on the device" kept passing with the guard
  it checks deleted, because its stub covered only `store_eventually` and the write had moved to `store`. Only
  falsifying it showed that. Break the rule a test guards and confirm it fails.

The habits add no review round: when a plan changes after a review, the change is recorded and whether it is
reviewed again follows Rule #0 item 12 and the Rounds rule (an earlier draft had the agent review a changed plan again before writing code, which a
local adversary pass flagged against `/fix-proposal`'s "once per PR, not once per change").
