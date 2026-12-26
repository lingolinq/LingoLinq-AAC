# Profile contact permissions on PR 1613

## Diagnosis and plan

- CONFIRMED at 18828130d, app/controllers/api/users_controller.rb:25 passes the current viewer into serialization. lib/json_api/user.rb:27-30 treats both an owner and a modeling supporter as linked. Lines 68, 130 and 539 read phone or email with broader permissions than editing.
- CONFIRMED at 18828130d, app/models/user.rb:58-85 and spec/lib/json_api/user_spec.rb:1554-1561 distinguish viewing, modeling and editing. Signed out, unrelated, modeling only, a limited owner device, and a full editor do not all have the same permissions. The public identity and speak-mode registration flags have separate readers.
- CONFIRMED with synthetic profiles on the original draft. Of 15 cases, the modeling-only phone and limited-device email cases failed. The approved roster has its own explicit email option at lib/json_api/user.rb:388.

Use the effective edit permission on each contact field. Changing the shared linked-viewer check would hide consent flags needed for modeling. Hiding public profiles would remove intentional sharing. Protect both the public identity and the speak-mode fields with positive checks. Restore each earlier contact check separately on a disposable copy to show the relevant test fails. The other PR handles pending rosters independently.

No unresolved product choice. Formal review of this revision remains separate from earlier review evidence.

## Verification

- Profile and registration cases after the change, 15 examples with zero failures. In a disposable copy, restoring the earlier phone check failed one case. Restoring only the earlier email check failed two.
- Full user controller files and user serializer, 577 examples with zero failures and two pending. Eleven independent checks of the public page, profile response and repeated changes of visibility passed.
- The checks at lib/json_api/user.rb:130 and 539 precede the two profile reads. The linked check at line 569 still protects access to registration flags. Pending roster filtering is in PR 1615. Devices can retain previously cached data until refresh.

The PR description records the combined suite and review status.

Four further cases cover a signed-out HTTP request, modeling on a valet session, and school and admin managers with edit permission. Each passed with synthetic accounts.
