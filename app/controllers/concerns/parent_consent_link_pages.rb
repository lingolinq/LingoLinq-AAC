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
end
