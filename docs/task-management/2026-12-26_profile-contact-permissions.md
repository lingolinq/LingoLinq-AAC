# Profile contact permissions on PR 1613

## Diagnosis and plan

The confirmed facts and the viewer cases behind this change are kept privately in Jira KAN-210, because this repository is public.

Use the effective edit permission on each contact field. Changing the shared linked-viewer check would hide consent flags needed for modeling. Hiding public profiles would remove intentional sharing. Protect both the public identity and the speak-mode fields with positive checks. Restore each earlier contact check separately on a disposable copy to show the relevant test fails. The other PR handles pending rosters independently.

No unresolved product choice. Formal review of this revision remains separate from earlier review evidence.

## Verification

- Profile and registration cases after the change, 15 examples with zero failures. In a disposable copy, restoring the earlier phone check failed one case. Restoring only the earlier email check failed two.
- Full user controller files and user serializer, 577 examples with zero failures and two pending. Eleven independent checks of the public page, profile response and repeated changes of visibility passed.
- Pending roster filtering is in PR 1615.

The PR description records the combined suite and review status.

Four further cases cover a signed-out HTTP request, modeling on a valet session, and school and admin managers with edit permission. Each passed with synthetic accounts.
