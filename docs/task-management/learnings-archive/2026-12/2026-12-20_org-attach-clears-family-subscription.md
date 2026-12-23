## 2026-12-20: an organization attach clears the family's subscription inside update_subscription_organization

- **Decide on the final link state before `clear_existing_subscription` runs, and keep it where it
  is.** It deletes `eval_account` and `added_to_organization` (`app/models/concerns/subscription.rb`
  `clear_existing_subscription`), and `billing_state` reads `eval_account` before `started`, so a
  clear placed after the eval write skips the Stripe cancel while still deleting the subscription
  id. Work out pending, sponsored and eval from the call and the stored link first.
- **The family's approval passes `sponsored=nil` and `eval_account=nil`**
  (`SupervisorKeyProcessor#process_approve_org`), meaning "keep the stored flag". Read the stored
  link (`Organization#org_user_link_state`) rather than treating nil as false.
- **`authored_organization_id` is the record of which organization created an account.** It is only
  written on a validated school-official create (`User#process_params`), so `User#created_by_org?`
  cannot be set on an existing account by an update.

See [organization seat claims](../../2026-12-20_org-seat-claim-approval.md).
