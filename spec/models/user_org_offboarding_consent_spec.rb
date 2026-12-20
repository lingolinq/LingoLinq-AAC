require 'spec_helper'

describe 'User org offboarding parental consent', type: :model do
  # BEFORE, not after. AuditEvent commits outside the RSpec transaction here, so an
  # after(:each) delete_all can itself be rolled back while the inserts survive and
  # leak into later files' unscoped AuditEvent.count assertions. Matches the
  # convention in user_spec.rb.
  before(:each) { AuditEvent.delete_all }
  after(:each) { AuditEvent.delete_all }

  before(:each) do
    allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
  end

  def under13_birth
    t = Time.now.utc
    { month: t.month, year: t.year - 10 }
  end

  def under16_over13_birth
    t = Time.now.utc
    { month: t.month, year: t.year - 14 }
  end

  def adult_birth
    t = Time.now.utc
    { month: t.month, year: t.year - 25 }
  end

  def school_authorized_user!(suffix:)
    u = User.process_new({
      'user_name' => "school_#{suffix}_#{SecureRandom.hex(4)}",
      'email' => "school_#{suffix}_#{SecureRandom.hex(4)}@example.com",
      'password' => 'abcdefgh',
      'terms_agree' => true
    })
    u.settings['school_authorization'] = {
      'basis' => 'school_official',
      'organization_id' => '1_1',
      'authorized_by' => '1_2',
      'authorized_at' => Time.now.utc.iso8601,
      'record_id' => SecureRandom.uuid
    }
    u.save!
    u
  end

  def handoff_events(u)
    AuditEvent.where(user_key: u.global_id, event_type: 'school_authorization_handoff')
  end

  # #1063: the hand-back ends school_authorization and records one event; it never writes
  # settings['coppa'] or blocks access.
  def expect_handed_back(u)
    u.reload
    expect(u.coppa_parental_consent_blocks_access?).to eq(false)
    expect(u.settings.key?('coppa')).to eq(false)
    expect(u.settings['school_authorization']).to be_nil
    expect(u.settings['school_authorization_ended']).to be_a(Hash)
    expect(handoff_events(u).count).to eq(1)
  end

  def eu_under16_with_ai!(suffix:)
    u = User.process_new({
      'user_name' => "eu_off_#{suffix}_#{SecureRandom.hex(4)}",
      'email' => "eu_off_#{suffix}_#{SecureRandom.hex(4)}@example.com",
      'password' => 'abcdefgh',
      'terms_agree' => true,
      'country' => 'DE',
      'under_16' => true
    })
    u.settings['preferences'] ||= {}
    User::EU_AI_PREF_KEYS.each { |k| u.settings['preferences'][k] = true }
    u.settings['eu_ai_parental_consent'] = {
      'parent_consent_granted_at' => Time.now.utc.iso8601,
      'parent_consent_revoke_token' => GoSecure.nonce('eu_ai_revoke')
    }
    u.save!
    u
  end

  describe '.age_under_threshold?' do
    it 'classifies under-13 from birth month/year' do
      b = under13_birth
      expect(User.age_under_threshold?(birth_month: b[:month], birth_year: b[:year], age: 13)).to eq(true)
      expect(User.age_under_threshold?(birth_month: b[:month], birth_year: b[:year], age: 16)).to eq(true)
    end

    it 'classifies 13-15 as under-16 but not under-13' do
      b = under16_over13_birth
      expect(User.age_under_threshold?(birth_month: b[:month], birth_year: b[:year], age: 13)).to eq(false)
      expect(User.age_under_threshold?(birth_month: b[:month], birth_year: b[:year], age: 16)).to eq(true)
    end
  end

  describe '#requires_coppa_offboarding?' do
    it 'is true when manager attests under-13' do
      u = school_authorized_user!(suffix: 'req')
      expect(u.requires_coppa_offboarding?(attested_under_13: true)).to eq(true)
    end

    it 'is false for school-authorized alone without age attestation' do
      u = school_authorized_user!(suffix: 'schoolonly')
      expect(u.requires_coppa_offboarding?).to eq(false)
    end

    it 'is false when parental consent is already active' do
      u = school_authorized_user!(suffix: 'active')
      u.settings['coppa'] = {
        'parent_consent_granted_at' => Time.now.utc.iso8601
      }
      u.save!
      expect(u.requires_coppa_offboarding?(attested_under_13: true)).to eq(false)
    end

    it 'is false for ordinary adult users' do
      u = User.process_new({
        'user_name' => "adult_#{SecureRandom.hex(4)}",
        'email' => "adult_#{SecureRandom.hex(4)}@example.com",
        'password' => 'abcdefgh',
        'terms_agree' => true
      })
      expect(u.requires_coppa_offboarding?(attested_under_13: false)).to eq(false)
    end
  end

  describe '#begin_family_offboarding_consents!' do
    it 'ends the school authorization without gating access when under-13' do
      u = school_authorized_user!(suffix: 'need')
      o = Organization.create(settings: {'total_licenses' => 1})
      b = under13_birth
      expect(UserMailer).not_to receive(:schedule_parent_consent_delivery)
      expect(u.begin_family_offboarding_consents!(
        org: o, birth_month: b[:month], birth_year: b[:year]
      )).to eq(true)
      expect_handed_back(u)
      expect(u.coppa_parental_consent_pending?).to eq(false)
      expect(u.coppa_needs_parent_email?).to eq(false)
      expect(RemoteAction.where(action: 'notify_school_handoff', path: "#{u.global_id}::#{o.global_id}").count).to eq(1)
    end

    it 'no longer takes a parent email or sends a consent request for under-13' do
      u = school_authorized_user!(suffix: 'email')
      o = Organization.create(settings: {'total_licenses' => 1})
      b = under13_birth
      expect(UserMailer).not_to receive(:schedule_parent_consent_delivery)
      expect {
        u.begin_family_offboarding_consents!(
          org: o,
          parent_email: 'parent_off@example.com',
          birth_month: b[:month],
          birth_year: b[:year]
        )
      }.to raise_error(ArgumentError, /parent_email/)
      u.begin_family_offboarding_consents!(org: o, birth_month: b[:month], birth_year: b[:year])
      expect_handed_back(u)
    end

    it 'turns AI prefs off for under-16 without stamping COPPA' do
      u = school_authorized_user!(suffix: 'u16')
      u.settings['preferences'] ||= {}
      User::EU_AI_PREF_KEYS.each { |k| u.settings['preferences'][k] = true }
      u.save!
      o = Organization.create(settings: {'total_licenses' => 1})
      b = under16_over13_birth
      u.begin_family_offboarding_consents!(org: o, birth_month: b[:month], birth_year: b[:year])
      u.reload
      expect(u.settings['coppa']).to be_nil
      expect(u.settings['registration']['under_16']).to eq(true)
      User::EU_AI_PREF_KEYS.each do |k|
        expect(u.settings['preferences'][k]).to eq(false)
      end
    end

    it 'sets eu_under_16 from EU org jurisdiction even without user country' do
      u = school_authorized_user!(suffix: 'euorg')
      u.settings['preferences'] ||= {}
      User::EU_AI_PREF_KEYS.each { |k| u.settings['preferences'][k] = true }
      u.save!
      o = Organization.create(settings: {'total_licenses' => 1, 'jurisdiction' => 'EU'})
      b = under16_over13_birth
      u.begin_family_offboarding_consents!(org: o, birth_month: b[:month], birth_year: b[:year])
      u.reload
      expect(u.settings['registration']['under_16']).to eq(true)
      expect(u.settings['registration']['eu_under_16']).to eq(true)
      expect(u.settings['registration']['offboarding_org_jurisdiction']).to eq('EU')
      expect(u.eu_under_16?).to eq(true)
      expect(FeatureFlags.eu_under16_blocks_ai_for?(u)).to eq(true)
      User::EU_AI_PREF_KEYS.each { |k| expect(u.settings['preferences'][k]).to eq(false) }
    end

    it 'forces AI off for US org under-16 without setting eu_under_16' do
      u = school_authorized_user!(suffix: 'usorg')
      u.settings['preferences'] ||= {}
      User::EU_AI_PREF_KEYS.each { |k| u.settings['preferences'][k] = true }
      u.save!
      o = Organization.create(settings: {'total_licenses' => 1, 'jurisdiction' => 'US'})
      b = under16_over13_birth
      u.begin_family_offboarding_consents!(org: o, birth_month: b[:month], birth_year: b[:year])
      u.reload
      expect(u.settings['registration']['under_16']).to eq(true)
      expect(u.settings['registration']['eu_under_16']).to eq(false)
      expect(u.eu_under_16?).to eq(false)
      expect(FeatureFlags.eu_under16_blocks_ai_for?(u)).to eq(false)
      User::EU_AI_PREF_KEYS.each { |k| expect(u.settings['preferences'][k]).to eq(false) }
    end

    it 'hands back an under-13 from both US and EU orgs' do
      b = under13_birth
      %w[US EU].each do |jur|
        u = school_authorized_user!(suffix: "u13_#{jur.downcase}")
        o = Organization.create(settings: {'total_licenses' => 1, 'jurisdiction' => jur})
        u.begin_family_offboarding_consents!(org: o, birth_month: b[:month], birth_year: b[:year])
        expect_handed_back(u)
        expect(u.settings['registration']['offboarding_org_jurisdiction']).to eq(jur)
      end
    end

    it 'resets EU AI prefs and consent for existing eu_under_16 users' do
      u = eu_under16_with_ai!(suffix: 'ai')
      o = Organization.create(settings: {'total_licenses' => 1})
      expect(u.eu_ai_parental_consent_active?).to eq(true)
      u.begin_family_offboarding_consents!(org: o)
      u.reload
      expect(u.eu_ai_parental_consent_active?).to eq(false)
      User::EU_AI_PREF_KEYS.each do |k|
        expect(u.settings['preferences'][k]).to eq(false)
      end
      expect(FeatureFlags.eu_under16_blocks_ai_for?(u)).to eq(true)
      expect(FeatureFlags.ai_feature_enabled_for?('ai_board_generation', u)).to eq(false)
    end

    it 'does not stamp COPPA for adult birth dates' do
      u = school_authorized_user!(suffix: 'adult')
      o = Organization.create(settings: {'total_licenses' => 1})
      b = adult_birth
      u.begin_family_offboarding_consents!(org: o, birth_month: b[:month], birth_year: b[:year])
      u.reload
      expect(u.settings['coppa']).to be_nil
      expect(u.settings['registration']['under_16']).to eq(false)
    end
  end

  describe '#begin_family_offboarding_consents! with skip_if_supported_elsewhere' do
    # The callers check for another organization's seat before calling, but a claim can land
    # between that check and this method's lock. The re-check here runs under the user lock,
    # which Organization#claim_user also takes to seat the student. The interleaving itself
    # cannot be reproduced in the transactional suite (one connection); this asserts the
    # re-check exists and decides under the SAME lock as the write that follows it.

    # Number each user-lock entry and record which entry the re-check and each save! ran in, so
    # a check and a write in two consecutive locks (which reopens the window) can be told apart
    # from one lock.
    def spy_on_lock_entries(u)
      trace = {entries: 0, current: nil, checks: [], saves: []}
      allow(u).to receive(:with_lock).and_wrap_original do |orig, *args, &blk|
        orig.call(*args) do
          outer = trace[:current]
          trace[:current] = (trace[:entries] += 1)
          begin
            blk.call
          ensure
            trace[:current] = outer
          end
        end
      end
      allow(License).to receive(:sponsored_elsewhere?).and_wrap_original do |orig, *args, **kwargs|
        trace[:checks] << trace[:current]
        orig.call(*args, **kwargs)
      end
      allow(u).to receive(:save!).and_wrap_original do |orig, *args|
        trace[:saves] << trace[:current]
        orig.call(*args)
      end
      trace
    end

    it 'skips offboarding when another organization supports the student' do
      morning = Organization.create(settings: {'total_licenses' => 1})
      afternoon = Organization.create(settings: {'total_licenses' => 1})
      License.create!(organization: morning, seat_type: 'student', status: 'active')
      License.create!(organization: afternoon, seat_type: 'student', status: 'active')
      u = school_authorized_user!(suffix: 'recheck')
      morning.claim_user(u, 'student', family_approved: true)
      afternoon.claim_user(u.reload, 'student', family_approved: true)
      authorization_before = u.reload.settings['school_authorization']
      b = under13_birth

      trace = spy_on_lock_entries(u)

      result = u.begin_family_offboarding_consents!(org: morning, birth_month: b[:month], birth_year: b[:year],
                                                    skip_if_supported_elsewhere: true)

      # The re-check and the attestation write happen in one lock entry.
      expect(trace[:checks].length).to eq(1)
      expect(trace[:checks].first).to be_a(Integer)
      expect(trace[:saves]).to eq([trace[:checks].first])
      u.reload
      expect(result).to eq(false)
      expect(u.settings['coppa']).to be_nil
      expect(u.settings['school_authorization']).to eq(authorization_before)
      expect(u.settings['registration']['offboarding_birth_month']).to eq(b[:month])
    end

    it 'offboards as before when no other organization supports the student' do
      o = Organization.create(settings: {'total_licenses' => 1})
      u = school_authorized_user!(suffix: 'recheck_none')
      b = under13_birth
      trace = spy_on_lock_entries(u)

      expect(u.begin_family_offboarding_consents!(org: o, birth_month: b[:month], birth_year: b[:year],
                                                  skip_if_supported_elsewhere: true)).to eq(true)

      # The re-check and the offboarding write happen in one lock entry.
      expect(trace[:checks].length).to eq(1)
      expect(trace[:checks].first).to be_a(Integer)
      expect(trace[:saves]).to eq([trace[:checks].first])
      expect_handed_back(u)
    end
  end

  describe '#submit_parental_consent_email!' do
    it 'stamps token and schedules mail from needs_parent_email state' do
      u = school_authorized_user!(suffix: 'sub')
      o = Organization.create(settings: {'total_licenses' => 1})
      seed_legacy_offboarding_consent!(u, org: o)
      expect(UserMailer).to receive(:schedule_parent_consent_delivery).with(:parental_consent_request, u.global_id)
      expect(u.submit_parental_consent_email!('guardian_sub@example.com')).to eq(true)
      u.reload
      expect(u.coppa_needs_parent_email?).to eq(false)
      expect(u.coppa_parental_consent_pending?).to eq(true)
      expect(u.settings['coppa']['parent_email']).to eq('guardian_sub@example.com')
    end

    it 'allows revoked users to re-request via parent email' do
      u = User.process_new({
        'user_name' => "rev_#{SecureRandom.hex(4)}",
        'email' => "rev_#{SecureRandom.hex(4)}@example.com",
        'password' => 'abcdefgh',
        'terms_agree' => true,
        'coppa_under_13' => true,
        'parent_consent_email' => 'old_parent@example.com'
      }, {:pending => true})
      tok = u.settings['coppa']['parent_consent_token']
      expect(u.grant_parental_consent!(tok)).to eq(true)
      u.reload
      revoke_tok = u.settings['coppa']['parent_consent_revoke_token']
      expect(u.revoke_parental_consent!(revoke_tok)).to eq(true)
      u.reload
      expect(u.coppa_needs_parent_email?).to eq(true)
      expect(UserMailer).to receive(:schedule_parent_consent_delivery).with(:parental_consent_request, u.global_id)
      expect(u.submit_parental_consent_email!('new_parent@example.com')).to eq(true)
      u.reload
      expect(u.coppa_parental_consent_pending?).to eq(true)
      expect(u.coppa_parental_consent_revoked?).to eq(false)
      expect(u.settings['coppa']['parent_email']).to eq('new_parent@example.com')
    end

    it 'rejects parent email matching the account email' do
      u = school_authorized_user!(suffix: 'same')
      o = Organization.create(settings: {'total_licenses' => 1})
      b = under13_birth
      u.begin_family_offboarding_consents!(org: o, birth_month: b[:month], birth_year: b[:year])
      expect {
        u.submit_parental_consent_email!(u.settings['email'])
      }.to raise_error(ArgumentError, /different from the account email/)
    end
  end

  describe 'Organization#remove_user offboarding' do
    it 'hands back to the family when birth month/year is under-13' do
      o = Organization.create(settings: {'total_licenses' => 1})
      u = school_authorized_user!(suffix: 'rm')
      o.add_user(u.user_name, false, true)
      b = under13_birth
      o.remove_user(u.user_name, birth_month: b[:month], birth_year: b[:year])
      expect_handed_back(u)
      expect(u.coppa_needs_parent_email?).to eq(false)
      expect(o.sponsored_user?(u)).to eq(false)
    end

    it 'queues the hand-back notice instead of a consent email for under-13' do
      o = Organization.create(settings: {'total_licenses' => 1})
      u = school_authorized_user!(suffix: 'rmmail')
      o.add_user(u.user_name, false, true)
      b = under13_birth
      expect(UserMailer).not_to receive(:schedule_parent_consent_delivery)
      o.remove_user(
        u.user_name,
        birth_month: b[:month],
        birth_year: b[:year]
      )
      expect_handed_back(u)
      expect(RemoteAction.where(action: 'notify_school_handoff', path: "#{u.global_id}::#{o.global_id}").count).to eq(1)
    end

    it 'turns AI off for under-16 without COPPA' do
      o = Organization.create(settings: {'total_licenses' => 1})
      u = school_authorized_user!(suffix: 'rm16')
      u.settings['preferences'] ||= {}
      User::EU_AI_PREF_KEYS.each { |k| u.settings['preferences'][k] = true }
      u.save!
      o.add_user(u.user_name, false, true)
      b = under16_over13_birth
      o.remove_user(u.user_name, birth_month: b[:month], birth_year: b[:year])
      u.reload
      expect(u.settings['coppa']).to be_nil
      User::EU_AI_PREF_KEYS.each { |k| expect(u.settings['preferences'][k]).to eq(false) }
    end

    it 'resets EU AI on remove for eu_under_16 communicators' do
      o = Organization.create(settings: {'total_licenses' => 1})
      u = eu_under16_with_ai!(suffix: 'rmeu')
      o.add_user(u.user_name, false, true)
      b = under16_over13_birth
      o.remove_user(u.user_name, birth_month: b[:month], birth_year: b[:year])
      u.reload
      expect(u.eu_ai_parental_consent_active?).to eq(false)
      expect(FeatureFlags.ai_feature_enabled_for?('ai_board_generation', u)).to eq(false)
    end

    it 'does not stamp COPPA for adult birth dates' do
      o = Organization.create(settings: {'total_licenses' => 1})
      u = school_authorized_user!(suffix: 'rmadult')
      o.add_user(u.user_name, false, true)
      b = adult_birth
      o.remove_user(u.user_name, birth_month: b[:month], birth_year: b[:year])
      u.reload
      expect(u.settings['coppa']).to be_nil
    end

    it 'does not offboard while another organization still holds a seat' do
      # A student may be seated by more than one organization. One of them letting go is not a
      # hand-back to the family while another still holds an active seat.
      morning = Organization.create(settings: {'total_licenses' => 1})
      afternoon = Organization.create(settings: {'total_licenses' => 1})
      License.create!(organization: morning, seat_type: 'student', status: 'active')
      afternoon_seat = License.create!(organization: afternoon, seat_type: 'student', status: 'active')
      u = school_authorized_user!(suffix: 'rmsurv')
      morning.claim_user(u, 'student', family_approved: true)
      afternoon.claim_user(u.reload, 'student', family_approved: true)
      authorization_before = u.reload.settings['school_authorization']
      b = under13_birth

      morning.remove_user(u.user_name, birth_month: b[:month], birth_year: b[:year])

      u.reload
      expect(u.coppa_parental_consent_pending?).to eq(false)
      expect(u.settings['coppa']).to be_nil
      expect(u.settings['school_authorization']).to eq(authorization_before)
      expect(afternoon_seat.reload.user_id).to eq(u.id)
    end

    it 'offboards on removal when the only other active seat is a supervisor seat' do
      morning = Organization.create(settings: {'total_licenses' => 1})
      afternoon = Organization.create(settings: {'total_licenses' => 1})
      License.create!(organization: morning, seat_type: 'student', status: 'active')
      u = school_authorized_user!(suffix: 'rmsup')
      morning.claim_user(u, 'student', family_approved: true)
      License.create!(organization: afternoon, seat_type: 'supervisor', status: 'active', user: u.reload)
      b = under13_birth

      morning.remove_user(u.user_name, birth_month: b[:month], birth_year: b[:year])

      expect_handed_back(u)
    end

    it 'keeps the age attestation so a 15-year-old is not offboarded later' do
      # Offboarding is skipped while another seat survives, but the manager's age attestation
      # is still recorded. Without it the later expiry of the surviving seat sees
      # school_authorization with no birth date and treats the student as under 13.
      morning = Organization.create(settings: {'total_licenses' => 1})
      afternoon = Organization.create(settings: {'total_licenses' => 1})
      License.create!(organization: morning, seat_type: 'student', status: 'active')
      afternoon_seat = License.create!(organization: afternoon, seat_type: 'student', status: 'active', expires_at: 1.year.from_now)
      u = school_authorized_user!(suffix: 'rm15')
      morning.claim_user(u, 'student', family_approved: true)
      afternoon.claim_user(u.reload, 'student', family_approved: true)
      b = under16_over13_birth

      morning.remove_user(u.user_name, birth_month: b[:month], birth_year: b[:year])

      u.reload
      expect(u.settings['coppa']).to be_nil
      expect(u.settings['registration']['offboarding_birth_month']).to eq(b[:month])
      expect(u.settings['registration']['offboarding_birth_year']).to eq(b[:year])

      afternoon_seat.update_columns(expires_at: 1.day.ago)
      License.expire_stale_licenses!

      u.reload
      expect(afternoon_seat.reload.user_id).to be_nil
      expect(u.settings['coppa']).to be_nil
    end

    it 'uses the stored attestation once the surviving seat expires' do
      # No school_authorization here, so nothing but the stored attestation can mark this
      # student as under 13 when the last seat goes.
      morning = Organization.create(settings: {'total_licenses' => 1})
      afternoon = Organization.create(settings: {'total_licenses' => 1})
      License.create!(organization: morning, seat_type: 'student', status: 'active')
      afternoon_seat = License.create!(organization: afternoon, seat_type: 'student', status: 'active', expires_at: 1.year.from_now)
      u = User.process_new({
        'user_name' => "plain_rm10_#{SecureRandom.hex(4)}",
        'email' => "plain_rm10_#{SecureRandom.hex(4)}@example.com",
        'password' => 'abcdefgh',
        'terms_agree' => true
      })
      morning.claim_user(u, 'student', family_approved: true)
      afternoon.claim_user(u.reload, 'student', family_approved: true)
      b = under13_birth

      morning.remove_user(u.user_name, birth_month: b[:month], birth_year: b[:year])

      u.reload
      expect(u.settings['coppa']).to be_nil

      afternoon_seat.update_columns(expires_at: 1.day.ago)
      License.expire_stale_licenses!

      # With no school_authorization there is nothing to end and no notice, but the stored
      # under-13 attestation still turns AI off.
      u.reload
      expect(u.settings['coppa']).to be_nil
      expect(u.settings['registration']['under_16']).to eq(true)
      User::EU_AI_PREF_KEYS.each { |k| expect(u.settings['preferences'][k]).to eq(false) }
      expect(AuditEvent.where(user_key: u.global_id, event_type: 'eu_ai_parental_consent_offboarding_reset').count).to eq(1)
      expect(handoff_events(u).count).to eq(0)
    end

    it 'still offboards when the released seat was the last one' do
      o = Organization.create(settings: {'total_licenses' => 1})
      License.create!(organization: o, seat_type: 'student', status: 'active')
      u = school_authorized_user!(suffix: 'rmlast')
      o.claim_user(u, 'student', family_approved: true)
      b = under13_birth

      o.remove_user(u.user_name, birth_month: b[:month], birth_year: b[:year])

      expect_handed_back(u)
    end

    it 'requires birth month/year when COPPA is enabled' do
      o = Organization.create(settings: {'total_licenses' => 1})
      u = school_authorized_user!(suffix: 'nobirth')
      o.add_user(u.user_name, false, true)
      expect {
        o.remove_user(u.user_name)
      }.to raise_error(ArgumentError, /offboarding birth month and year required/)
    end
  end

  describe 'License.expire_stale_licenses! offboarding' do
    it 'stamps COPPA for school-authorized users when a seat expires' do
      o = Organization.create(settings: {'total_licenses' => 1})
      u = school_authorized_user!(suffix: 'licexp')
      lic = License.create!(organization: o, seat_type: 'student', status: 'active', user: u, expires_at: 1.day.ago)
      u.update!(managing_organization_id: o.id)
      expect(UserMailer).not_to receive(:schedule_parent_consent_delivery)
      expect(License.expire_stale_licenses!).to be >= 1
      expect_handed_back(u)
      expect(handoff_events(u).first.data['age_basis']).to eq('unknown_assumed_under_13')
      expect(lic.reload.user_id).to eq(nil)
      expect(lic.status).to eq('expired')
    end

    it 'does not offboard when another organization still holds an active seat' do
      morning = Organization.create(settings: {'total_licenses' => 1})
      afternoon = Organization.create(settings: {'total_licenses' => 1})
      u = school_authorized_user!(suffix: 'licsurv')
      lic = License.create!(organization: morning, seat_type: 'student', status: 'active', user: u, expires_at: 1.day.ago)
      # Claimed, so the surviving seat comes with its sponsoring link (a bare seat no longer
      # counts as support, #1063 D3).
      survivor = License.create!(organization: afternoon, seat_type: 'student', status: 'active', expires_at: 1.year.from_now)
      afternoon.claim_user(u.reload, 'student', family_approved: true)
      expect(survivor.reload.user_id).to eq(u.id)
      u.update!(managing_organization_id: morning.id)
      authorization_before = u.reload.settings['school_authorization']

      expect(License.expire_stale_licenses!).to be >= 1

      u.reload
      expect(lic.reload.user_id).to eq(nil)
      expect(u.coppa_parental_consent_pending?).to eq(false)
      expect(u.settings['coppa']).to be_nil
      expect(u.settings['school_authorization']).to eq(authorization_before)
      expect(survivor.reload.user_id).to eq(u.id)
      expect(u.managing_organization_id).to eq(afternoon.id)
    end

    it 'offboards when the only other active seat is a supervisor seat' do
      # A supervisor seat is not support for the student as a communicator, so it must not
      # hold off the hand-back to the family.
      morning = Organization.create(settings: {'total_licenses' => 1})
      afternoon = Organization.create(settings: {'total_licenses' => 1})
      u = school_authorized_user!(suffix: 'licsup')
      lic = License.create!(organization: morning, seat_type: 'student', status: 'active', user: u, expires_at: 1.day.ago)
      supervisor_seat = License.create!(organization: afternoon, seat_type: 'supervisor', status: 'active', user: u, expires_at: 1.year.from_now)
      u.update!(managing_organization_id: morning.id)

      expect(License.expire_stale_licenses!).to be >= 1

      expect_handed_back(u)
      expect(lic.reload.user_id).to eq(nil)
      expect(u.managing_organization_id).to be_nil
      expect(supervisor_seat.reload.user_id).to eq(u.id)
    end

    it 'offboards once when every seat expires in the same run' do
      morning = Organization.create(settings: {'total_licenses' => 1})
      afternoon = Organization.create(settings: {'total_licenses' => 1})
      u = school_authorized_user!(suffix: 'licboth')
      License.create!(organization: morning, seat_type: 'student', status: 'active', user: u, expires_at: 2.days.ago)
      License.create!(organization: afternoon, seat_type: 'student', status: 'active', user: u, expires_at: 1.day.ago)
      u.update!(managing_organization_id: morning.id)

      expect(License.expire_stale_licenses!).to eq(2)

      expect_handed_back(u)
      expect(AuditEvent.where(user_key: u.global_id, event_type: 'parental_consent_offboarding_started').count).to eq(0)
    end
  end

  describe '#decline_parental_consent! and export-then-delete' do
    it 'declines pending offboarding consent and schedules export-then-delete' do
      u = school_authorized_user!(suffix: 'decl')
      o = Organization.create(settings: {'total_licenses' => 1})
      seed_legacy_offboarding_consent!(u, org: o, parent_email: 'decl_parent@example.com')
      tok = u.settings['coppa']['parent_consent_token']
      expect(Exporter).to receive(:export_user).with(u.global_id).and_return({path: 'downloads/users/x/lingolinq-export.zip', url: 'https://example.test/x.zip'})
      expect(UserMailer).to receive(:schedule_parent_consent_delivery).with(:parental_consent_offboarding_export, u.global_id)
      expect(u.decline_parental_consent!(tok)).to eq(true)
      u.reload
      expect(u.settings['coppa']['parent_consent_declined_at']).to be_present
      expect(u.settings['coppa']['offboarding_export_scheduled_at']).to be_present
      expect(u.schedule_deletion_at).to be_present
      expect(u.coppa_parental_consent_pending?).to eq(false)
      expect(u.coppa_parental_consent_declined?).to eq(true)
      expect(u.coppa_parental_consent_blocks_access?).to eq(true)
    end

    it 'signup decline schedules deletion without export' do
      u = User.process_new({
        'name' => 'signup_decl_model',
        'email' => "signup_decl_model_#{SecureRandom.hex(4)}@example.com",
        'password' => 'abcdefgh',
        'terms_agree' => true,
        'coppa_under_13' => true,
        'parent_consent_email' => 'signup_decl_model_parent@example.com'
      }, {:pending => true})
      tok = u.settings['coppa']['parent_consent_token']
      expect(Exporter).not_to receive(:export_user)
      expect(UserMailer).not_to receive(:schedule_parent_consent_delivery)
      expect(u.decline_parental_consent!(tok)).to eq(true)
      u.reload
      expect(u.settings['coppa']['parent_consent_declined_at']).to be_present
      expect(u.settings['coppa']['offboarding_export_scheduled_at']).to be_blank
      expect(u.schedule_deletion_at).to be_present
    end

    # Legacy offboarding past its deadline. Since #1063 the deadline alone never makes it due.
    def deadline_expired_user!(suffix:)
      u = school_authorized_user!(suffix: suffix)
      o = Organization.create(settings: {'total_licenses' => 1})
      seed_legacy_offboarding_consent!(u, org: o)
      c = u.settings['coppa']
      c['offboarding_deadline_at'] = 1.day.ago.utc.iso8601
      u.settings['coppa'] = c
      u.save!
      u
    end

    # Legacy offboarding the parent declined: the only due state since #1063.
    def declined_offboarding_user!(suffix:)
      u = deadline_expired_user!(suffix: suffix)
      c = u.settings['coppa']
      c['parent_consent_declined_at'] = Time.now.utc.iso8601
      c.delete('pending_parent_consent')
      u.settings['coppa'] = c
      u.save!
      u.reload
    end

    it 'process_expired_offboarding_consents! schedules delete for a decline, not for an expired deadline' do
      u = declined_offboarding_user!(suffix: 'expdue')
      expired = deadline_expired_user!(suffix: 'expnotdue')
      # This stub used to be `and_return(nil)` while still asserting the deletion
      # WAS scheduled -- i.e. the spec pinned the behaviour where a failed export
      # deletes the child's account anyway. That is the defect; the export now
      # has to succeed for the deletion to be scheduled, so the happy path needs
      # a real path. The failure case is the example below.
      expect(Exporter).to receive(:export_user).with(u.global_id).and_return({path: 'downloads/users/expdue.zip'})
      expect(Exporter).not_to receive(:export_user).with(expired.global_id)
      allow(UserMailer).to receive(:schedule_parent_consent_delivery)
      expect(User.process_expired_offboarding_consents!).to be >= 1
      u.reload
      expect(u.settings['coppa']['offboarding_export_scheduled_at']).to be_present
      expect(u.settings['coppa']['offboarding_export_reason']).to eq('declined')
      expect(u.schedule_deletion_at).to be_present
      expired.reload
      expect(expired.settings['coppa']['offboarding_export_scheduled_at']).to be_blank
      expect(expired.schedule_deletion_at).to be_blank
    end

    it 'process_expired_offboarding_consents! does NOT schedule delete when the export fails' do
      u = declined_offboarding_user!(suffix: 'expfail')
      expect(Exporter).to receive(:export_user).with(u.global_id).and_return(nil)
      expect(User.process_expired_offboarding_consents!).to eq(0)
      u.reload
      expect(u.settings['coppa']['offboarding_export_scheduled_at']).to be_blank
      expect(u.schedule_deletion_at).to be_blank
      # Still due, so the next sweep retries rather than losing the account.
      expect(u.coppa_offboarding_export_due?).to eq(true)
    end

    it 'claims under lock so a concurrent schedule_offboarding_export_then_delete! does not re-export' do
      u = school_authorized_user!(suffix: 'race')
      o = Organization.create(settings: {'total_licenses' => 1})
      seed_legacy_offboarding_consent!(u, org: o, parent_email: 'race_parent@example.com')
      c = u.settings['coppa']
      c['parent_consent_declined_at'] = Time.now.utc.iso8601
      c.delete('pending_parent_consent')
      u.settings['coppa'] = c
      u.save!

      export_calls = 0
      allow(Exporter).to receive(:export_user) do |gid|
        expect(gid).to eq(u.global_id)
        export_calls += 1
        # Simulate a second caller racing while the first holds the claim mid-export.
        expect(u.reload.settings['coppa']['offboarding_export_started_at']).to be_present
        expect(u.schedule_offboarding_export_then_delete!(reason: 'declined')).to eq(false)
        {path: 'downloads/users/race/lingolinq-export.zip', url: 'https://example.test/race.zip'}
      end
      allow(UserMailer).to receive(:schedule_parent_consent_delivery)

      expect(u.schedule_offboarding_export_then_delete!(reason: 'declined')).to eq(true)
      expect(export_calls).to eq(1)
      u.reload
      expect(u.settings['coppa']['offboarding_export_scheduled_at']).to be_present
      expect(u.settings['coppa']['offboarding_export_started_at']).to be_nil
    end
  end

  describe 'export failure must not schedule deletion' do
    # An offboarding account that is DUE for export-then-delete: parent declined,
    # so coppa_offboarding_export_due? is true without waiting on a deadline.
    def due_offboarding_user!(suffix:)
      u = school_authorized_user!(suffix: suffix)
      o = Organization.create(settings: {'total_licenses' => 1})
      seed_legacy_offboarding_consent!(u, org: o, parent_email: "export_#{suffix}@example.com")
      u.settings['coppa']['parent_consent_declined_at'] = Time.now.utc.iso8601
      u.settings['coppa'] = u.settings['coppa']
      u.save!
      u.reload
      u
    end

    it 'does not schedule deletion when the exporter raises' do
      u = due_offboarding_user!(suffix: 'raise')
      expect(Exporter).to receive(:export_user).and_raise(StandardError.new('S3 throttled'))
      expect(UserMailer).not_to receive(:schedule_parent_consent_delivery)
      expect(u.schedule_offboarding_export_then_delete!(reason: 'declined')).to eq(false)
      u.reload
      expect(u.schedule_deletion_at).to be_blank
      expect(u.settings['coppa']['offboarding_export_scheduled_at']).to be_blank
    end

    it 'does not schedule deletion when the exporter returns no path' do
      u = due_offboarding_user!(suffix: 'nopath')
      expect(Exporter).to receive(:export_user).and_return({})
      expect(u.schedule_offboarding_export_then_delete!(reason: 'declined')).to eq(false)
      u.reload
      expect(u.schedule_deletion_at).to be_blank
      expect(u.settings['coppa']['offboarding_export_scheduled_at']).to be_blank
    end

    it 'releases the claim so the next sweep retries' do
      u = due_offboarding_user!(suffix: 'retry')
      expect(Exporter).to receive(:export_user).and_raise(StandardError.new('boom'))
      u.schedule_offboarding_export_then_delete!(reason: 'declined')
      u.reload
      expect(u.settings['coppa']['offboarding_export_started_at']).to be_blank
      expect(u.coppa_offboarding_export_due?).to eq(true)
    end

    it 'records an AuditEvent for the failed export' do
      u = due_offboarding_user!(suffix: 'audit')
      expect(Exporter).to receive(:export_user).and_raise(StandardError.new('S3 throttled'))
      u.schedule_offboarding_export_then_delete!(reason: 'declined')
      ev = AuditEvent.where(event_type: 'parental_consent_offboarding_export_failed', user_key: u.global_id).last
      expect(ev).to be_present
      expect(ev.data['deletion_scheduled']).to eq(false)
      expect(ev.data['reason']).to eq('declined')
      expect(ev.data['error_class']).to eq('StandardError')
    end

    it 'never persists the exporter MESSAGE into the audit row' do
      u = due_offboarding_user!(suffix: 'noleak')
      # Exporter builds its S3 key from user.user_name, so a real upload failure's
      # message can carry a student's username. The audit row is immutable, so the
      # message must not reach it -- only the exception class.
      expect(Exporter).to receive(:export_user)
        .and_raise(StandardError.new("upload failed for downloads/users/#{u.user_name}/export.zip"))
      u.schedule_offboarding_export_then_delete!(reason: 'declined')
      ev = AuditEvent.where(event_type: 'parental_consent_offboarding_export_failed', user_key: u.global_id).last
      expect(ev).to be_present
      expect(ev.data.to_json).not_to include(u.user_name)
      expect(ev.data.to_json).not_to include('upload failed')
      expect(ev.data['error_class']).to eq('StandardError')
    end

    it 'does not clear a newer export claim when a stale attempt later fails' do
      u = due_offboarding_user!(suffix: 'staleclaim')
      newer = nil
      expect(Exporter).to receive(:export_user) do
        # A retry acquired a replacement claim after this attempt went stale.
        other = User.find_by_global_id(u.global_id)
        c = other.settings['coppa']
        newer = (Time.now.utc + 1.hour).iso8601
        c['offboarding_export_started_at'] = newer
        other.settings['coppa'] = c
        other.save!
        raise StandardError, 'stale attempt failed'
      end
      u.schedule_offboarding_export_then_delete!(reason: 'declined')
      u.reload
      expect(u.settings['coppa']['offboarding_export_started_at']).to eq(newer)
      expect(u.coppa_offboarding_export_due?).to eq(false)
    end

    it 'does not write a failure row when another finisher already scheduled the export' do
      u = due_offboarding_user!(suffix: 'raced')
      # Block only -- `and_raise` combined with a block makes the block dead code,
      # so the simulated race would never actually happen.
      expect(Exporter).to receive(:export_user) do
        # The winning finisher lands while this one is still exporting.
        other = User.find_by_global_id(u.global_id)
        c = other.settings['coppa']
        c['offboarding_export_scheduled_at'] = Time.now.utc.iso8601
        other.settings['coppa'] = c
        other.save!
        raise StandardError, 'boom'
      end
      u.schedule_offboarding_export_then_delete!(reason: 'declined')
      expect(AuditEvent.where(event_type: 'parental_consent_offboarding_export_failed', user_key: u.global_id).count).to eq(0)
    end

    it 'still schedules deletion when the export succeeds' do
      u = due_offboarding_user!(suffix: 'ok')
      expect(Exporter).to receive(:export_user).and_return({path: 'downloads/users/ok.zip'})
      allow(UserMailer).to receive(:schedule_parent_consent_delivery)
      expect(u.schedule_offboarding_export_then_delete!(reason: 'declined')).to eq(true)
      u.reload
      expect(u.schedule_deletion_at).to be_present
      expect(u.settings['coppa']['offboarding_export_path']).to eq('downloads/users/ok.zip')
    end
  end

  describe 'decline revokes access already granted' do
    it 'clears persisted device keys, not just the Redis cache' do
      u = User.process_new({
        'name' => 'decline_tokens',
        'email' => "decline_tokens_#{SecureRandom.hex(4)}@example.com",
        'password' => 'abcdefgh',
        'terms_agree' => true,
        'coppa_under_13' => true,
        'parent_consent_email' => 'decline_tokens_parent@example.com'
      }, {:pending => true})
      d = Device.create(user: u, device_key: 'default', developer_key_id: 0)
      d.generate_token!
      d.reload
      expect(d.settings['keys']).not_to be_empty

      minted = d.settings['keys'].first['value']
      expect(d.valid_token?(minted)).to eq(true)

      tok = u.settings['coppa']['parent_consent_token']
      expect(u.decline_parental_consent!(tok, ip: '1.2.3.4', user_agent: 'spec')).to eq(true)

      d.reload
      expect(d.settings['keys']).to eq([])
      # The token captured BEFORE the decline. The earlier version of this asserted
      # valid_token?(d.settings['keys'].first) AFTER keys was emptied, i.e.
      # valid_token?(nil), which is false for any device and proved nothing.
      expect(d.valid_token?(minted)).to eq(false)
    end
  end

  # The dry run exists so the affected count can be trusted BEFORE anyone enables an
  # irreversible backlog sweep. That makes the correctness of this selection the whole
  # value of the feature, so it is covered against a real database rather than doubles.
  describe '.each_expired_offboarding_consent_candidate' do
    def offboarding_user!(suffix:, declined:)
      u = school_authorized_user!(suffix: suffix)
      o = Organization.create(settings: {'total_licenses' => 1})
      seed_legacy_offboarding_consent!(u, org: o, parent_email: "cand_#{suffix}@example.com")
      if declined
        c = u.settings['coppa']
        c['parent_consent_declined_at'] = Time.now.utc.iso8601
        u.settings['coppa'] = c
        u.save!
        u.reload
      end
      u
    end

    def candidate_ids
      User.each_expired_offboarding_consent_candidate.map(&:global_id)
    end

    it 'yields accounts that are due and omits ones that are not' do
      due = offboarding_user!(suffix: 'cdue', declined: true)
      not_due = offboarding_user!(suffix: 'cnotdue', declined: false)
      expect(not_due.coppa_offboarding_export_due?).to eq(false)
      ids = candidate_ids
      expect(ids).to include(due.global_id)
      expect(ids).not_to include(not_due.global_id)
    end

    it 'yields a due account whose started event is older than 90 days' do
      aged = offboarding_user!(suffix: 'caged', declined: true)
      # Years, not 91 days, so any reintroduced time bound fails here, not only the old 90 days.
      AuditEvent.where(event_type: 'parental_consent_offboarding_started', user_key: aged.global_id)
        .update_all(created_at: 5.years.ago)
      # A declined account whose export failed stays due; the age of its started
      # event must not drop it out of discovery (it used to after 90 days).
      expect(aged.reload.coppa_offboarding_export_due?).to eq(true)
      expect(candidate_ids).to include(aged.global_id)
    end

    it 'yields nothing when COPPA parental consent is disabled' do
      offboarding_user!(suffix: 'cflag', declined: true)
      allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(false)
      expect(candidate_ids).to eq([])
    end

    it 'reports the same reason the sweep would record' do
      declined = offboarding_user!(suffix: 'creason', declined: true)
      expect(declined.offboarding_export_reason).to eq('declined')
    end

    it 'streams rather than materialising the whole backlog' do
      expect(User.each_expired_offboarding_consent_candidate).to be_a(Enumerator)
    end
  end

  describe 'worker report mode against real records' do
    around(:each) do |example|
      prior = ENV['COPPA_OFFBOARDING_SWEEP_ENABLED']
      ENV['COPPA_OFFBOARDING_SWEEP_ENABLED'] = 'report'
      example.run
      prior.nil? ? ENV.delete('COPPA_OFFBOARDING_SWEEP_ENABLED') : ENV['COPPA_OFFBOARDING_SWEEP_ENABLED'] = prior
    end

    it 'finds the due account but mutates nothing' do
      u = school_authorized_user!(suffix: 'repint')
      o = Organization.create(settings: {'total_licenses' => 1})
      seed_legacy_offboarding_consent!(u, org: o, parent_email: 'repint@example.com')
      c = u.settings['coppa']
      c['parent_consent_declined_at'] = Time.now.utc.iso8601
      u.settings['coppa'] = c
      u.save!

      expect(Exporter).not_to receive(:export_user)
      allow(Rails.logger).to receive(:info)
      expect(Rails.logger).to receive(:info).with(/mode=report would sweep user_global_id=#{u.global_id} reason=declined/)
      expect(OffboardingCoppaExpirationWorker.perform).to eq(0)

      u.reload
      expect(u.schedule_deletion_at).to be_blank
      expect(u.settings['coppa']['offboarding_export_scheduled_at']).to be_blank
      expect(u.settings['coppa']['offboarding_export_started_at']).to be_blank
    end
  end
end
