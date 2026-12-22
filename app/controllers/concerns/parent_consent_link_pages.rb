# Shared by the emailed parent-consent link pages (ParentalConsentsController,
# EuAiParentalConsentsController). Each page resolves its state with a
# prepare_*_context method that reads the user outside the model's lock.
module ParentConsentLinkPages
  extend ActiveSupport::Concern

  private

  # Same expiry rule the model's grant and decline methods enforce under their
  # lock (User#grant_parental_consent!, #grant_eu_ai_parental_consent!,
  # #decline_parental_consent!): a blank expiry is still open, a past or
  # unparseable expiry is refused. Read here so the GET can refuse without
  # calling the model.
  def consent_link_expired?(blob)
    exp = blob.is_a?(Hash) ? blob['parent_consent_expires_at'] : nil
    return false if exp.blank?
    Time.iso8601(exp) < Time.now.utc
  rescue ArgumentError
    true
  end

  # The model refused a write the page had offered. Its lock re-reads the row,
  # so the usual cause is an overlapping submit (a double-click) whose first
  # request already landed. Resolve the page again from what is persisted, so
  # the parent sees "already approved" rather than "link invalid". A state that
  # still reads :confirm means the refusal had another cause; report it invalid.
  def settle_refused_write(prepare_context)
    send(prepare_context)
    return unless @state == :confirm
    @state = :invalid
    @success = false
  end

  # A parent who withdraws consent also withdraws the AI data-sharing consent
  # recorded with their approval (record_parent_ai_consent!). Runs after the
  # withdrawal has committed, outside its lock, as the approval does, and on
  # every later submit of the same withdrawal link, so a failed attempt is
  # retried. User#revoke_ai_consent! no-ops when there is no live grant (an
  # account-only approval, or already revoked) and writes its own
  # ai_consent_revoke AuditEvent. Any failure here is logged, not raised: the
  # withdrawal already landed and its page and email must still go out, and AI
  # stays blocked by the COPPA and EU gates (FeatureFlags.coppa_blocks_ai_for?,
  # eu_under16_blocks_ai_for?).
  def revoke_parent_ai_consent!(user, reason)
    user.revoke_ai_consent!(revoked_by: 'parent', reason: reason, source: 'parent')
  rescue StandardError => e
    Rails.logger.error("parent AI consent not revoked for #{user.global_id}: #{e.class}")
    false
  end
end
