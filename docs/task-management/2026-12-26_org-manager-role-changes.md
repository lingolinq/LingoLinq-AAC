# Only an organization's managers change who its managers are

Date: 2026-12-26. Branch: `fix/scot-org-role-changes-ffe1c07e`.

## Goal

Scot's role model (2026-12-25): an organization's full managers are its top
administrators and may add and remove each other; assistants help run the
organization but do not change who is a manager. Adding someone as a manager, or
removing someone who is a manager, needs the organization's `manage` permission.

## Fact sheet

(a) Where the change is read.
- CONFIRMED `app/controllers/api/organizations_controller.rb` `def update`: the
  save runs `return unless allowed?(org, 'edit')`, then
  `org.process(org_data, {'updater' => @api_user})`.
- CONFIRMED `app/models/organization.rb` `process_params`: `management_action` is
  split into `action, key` and dispatched; `add_manager` and `add_assistant` call
  `self.add_manager(key, action == 'add_manager')`; `remove_manager` and
  `remove_assistant` both call `self.remove_manager(key)`. Errors raised in that
  block become "user management action failed: <message>" and a false return.
- CONFIRMED `process_params` raises "updater required" when no updater is passed,
  so the updater is always present at the dispatch.
- CONFIRMED no other server path adds or removes an `org_manager` link from a
  request: the other `add_manager` callers are seeds and e2e support
  (`lib/beta_seed.rb`, `lib/seed_organization.rb`, `lib/demo_district/seeder.rb`,
  `app/frontend/e2e/support/`). `organization_unit.rb` has its own
  `management_action` for rooms and does not touch manager links.

(b) Every shape.
- Actor: site admin (admin-org manager), upstream-org manager, full manager,
  assistant, any of these in valet mode. `manage` is held by the first three, not
  in valet mode (`organization.rb` `add_permissions('view', 'edit', 'manage')`
  lines); assistants hold `view` and `edit` only.
- Action: `add_manager`, `add_assistant`, `remove_manager`, `remove_assistant`.
- Target: a full manager of this org, an assistant of this org, someone with no
  manager link, the actor themselves, a user name that does not exist.
- CONFIRMED the page's Remove button sends `remove_manager` for managers and
  assistants alike (`app/frontend/app/templates/organization/people.hbs`,
  `(this.ctrlAction "management_action" "remove_manager" manager.id)`), so the
  rule has to key on who the target is, not on the action name.
- CONFIRMED `add_assistant` on someone who is already a full manager keeps them a
  full manager: `UserLink.generate` returns the existing link and `add_manager`
  only sets `full_manager` when `full` is true.

(c) Cross-file claims.
- CONFIRMED `Organization#manager?` checks for an `org_manager` link on this org
  with `full_manager` set.
- CONFIRMED two existing specs in
  `spec/controllers/api/organizations_controller_spec.rb` "managing managers"
  ("should allow adding a new manager", "should allow removing a manager") set the
  acting user up with `o.add_manager(@user.user_name)` (an assistant). Under the
  new rule the actor in those two must be a full manager. Scot approved rewriting
  them (2026-12-25).

## Proposal

1. Chosen: in `process_params`, before `add_manager` (full) or `remove_manager`,
   look the target up; if the action makes someone a full manager, or the target
   is a full manager of this org, require `self.allows?(updater, 'manage')`, else
   raise so the save fails with the usual management-action error. Missing users
   still fail with "invalid user" first, so existing error specs keep their text.
2. Considered: refuse by action name in the controller. Rejected: the Remove
   button sends `remove_manager` for assistants too, so assistants would lose the
   ability to remove an assistant from the page, and `remove_assistant` on a
   manager would still need a target check.

Tests: new examples for refused add, refused self-promotion, refused removal via
`remove_manager` and via `remove_assistant`, and controls (an assistant still
removes an assistant through `remove_manager`; a full manager adds and removes a
manager). Mutation that must turn them red: remove the guard.

Unchanged, per Scot: whether assistants may add or remove other assistants, and
whether the last manager may be removed.

## Log

- 2026-12-26: fact sheet and proposal written.
