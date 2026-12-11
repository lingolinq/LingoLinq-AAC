# frozen_string_literal: true

require 'spec_helper'

# The flag is a mark on the audit row for that action. It is not read by
# grant, decline, or revoke. Each example asserts the action's outcome and
# then eq(true) or eq(false) on that event_type, because a missing key is nil
# and nil is not false.
RSpec.describe 'consent audit scanner flag', type: :model do
  SCANNER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0.0.0 Safari/537.36'
  CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

  def user_agent_for(kind)
    case kind
    when :scanner then SCANNER_UA
    when :chrome then CHROME_UA
    when :missing then nil
    end
  end

  def pending_coppa_user!
    suffix = SecureRandom.hex(4)
    allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
    user = User.new
    user.process_params({
      'name' => "scan_#{suffix}",
      'email' => "scan_#{suffix}@example.com",
      'terms_agree' => true,
      'coppa_under_13' => true,
      'parent_consent_email' => "parent_#{suffix}@example.com"
    }, {})
    user.save!
    user
  end

  def pending_eu_user!
    suffix = SecureRandom.hex(4)
    user = User.process_new({
      'name' => "eu_scan_#{suffix}",
      'email' => "eu_scan_#{suffix}@example.com",
      'password' => 'abcdefgh',
      'terms_agree' => true,
      'country' => 'DE',
      'under_16' => true,
      'preferences' => { 'registration_type' => 'communicator' }
    })
    expect(user.request_eu_ai_parental_consent!("eu_parent_#{suffix}@example.com", requested_features: {
      'ai_features_enabled' => true,
      'ai_board_generation' => true
    })).to eq(true)
    user
  end

  def audit_row(user, event_type)
    AuditEvent.where(event_type: event_type, user_key: user.global_id).sole
  end

  def expect_mark(user, event_type, user_agent, flag)
    row = audit_row(user, event_type)
    expect(row.data['ip']).to eq('203.0.113.50')
    expect(row.data['user_agent']).to eq(user_agent)
    expect(row.data.keys & %w[token parent_consent_token parent_consent_revoke_token]).to eq([])
    expect(row.data['scanner_like_user_agent']).to eq(flag)
  end

  [
    ['a known scanner user agent', :scanner, true],
    ['a normal Chrome user agent', :chrome, false],
    ['a missing user agent', :missing, false]
  ].each do |label, kind, flag|
    it "marks a parental consent grant for #{label} and still grants" do
      user_agent = user_agent_for(kind)
      user = pending_coppa_user!
      token = user.settings['coppa']['parent_consent_token']
      expect(user.grant_parental_consent!(token, ip: '203.0.113.50', user_agent: user_agent)).to eq(true)
      expect(user.reload.coppa_parental_consent_active?).to eq(true)
      expect_mark(user, 'parental_consent_grant', user_agent, flag)
    end

    it "marks a parental consent decline for #{label} and still declines" do
      user_agent = user_agent_for(kind)
      user = pending_coppa_user!
      token = user.settings['coppa']['parent_consent_token']
      expect(user.decline_parental_consent!(token, ip: '203.0.113.50', user_agent: user_agent)).to eq(true)
      user.reload
      expect(user.coppa_parental_consent_declined?).to eq(true)
      expect(user.schedule_deletion_at).to be_present
      expect_mark(user, 'parental_consent_decline', user_agent, flag)
    end

    it "marks a parental consent revoke for #{label} and still revokes" do
      user_agent = user_agent_for(kind)
      user = pending_coppa_user!
      grant_token = user.settings['coppa']['parent_consent_token']
      expect(user.grant_parental_consent!(grant_token, user_agent: CHROME_UA)).to eq(true)
      revoke_token = user.settings['coppa']['parent_consent_revoke_token']
      expect(user.revoke_parental_consent!(revoke_token, ip: '203.0.113.50', user_agent: user_agent)).to eq(true)
      user.reload
      expect(user.coppa_parental_consent_revoked?).to eq(true)
      expect(user.coppa_parental_consent_blocks_access?).to eq(true)
      expect_mark(user, 'parental_consent_revoke', user_agent, flag)
    end

    it "marks an EU AI parental consent grant for #{label} and still grants" do
      user_agent = user_agent_for(kind)
      user = pending_eu_user!
      token = user.settings['eu_ai_parental_consent']['parent_consent_token']
      expect(user.grant_eu_ai_parental_consent!(token, ip: '203.0.113.50', user_agent: user_agent)).to eq(true)
      expect(user.reload.eu_ai_parental_consent_active?).to eq(true)
      expect_mark(user, 'eu_ai_parental_consent_grant', user_agent, flag)
    end

    it "marks an EU AI parental consent revoke for #{label} and still revokes" do
      user_agent = user_agent_for(kind)
      user = pending_eu_user!
      grant_token = user.settings['eu_ai_parental_consent']['parent_consent_token']
      expect(user.grant_eu_ai_parental_consent!(grant_token, user_agent: CHROME_UA)).to eq(true)
      revoke_token = user.settings['eu_ai_parental_consent']['parent_consent_revoke_token']
      expect(user.revoke_eu_ai_parental_consent!(revoke_token, ip: '203.0.113.50', user_agent: user_agent)).to eq(true)
      user.reload
      expect(user.eu_ai_parental_consent_revoked?).to eq(true)
      expect(user.eu_ai_parental_consent_blocks_ai?).to eq(true)
      expect_mark(user, 'eu_ai_parental_consent_revoke', user_agent, flag)
    end
  end
end
