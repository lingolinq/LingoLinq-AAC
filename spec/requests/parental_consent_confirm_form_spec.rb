require 'spec_helper'

# PR #1369 follow-up. Two properties the hand-built POSTs in
# spec/controllers/parental_consent_link_confirmation_spec.rb cannot see:
#
# 1. The confirmation page's own form performs the action. Each example reads
#    the form's action and fields from the GET body and submits exactly those,
#    so a form pointed at the wrong path or a renamed hidden field fails here.
#    Every GET is also checked for Referrer-Policy strict-origin: no-referrer
#    makes a browser send Origin: null, which Rails rejects before the
#    null_session strategy runs (see the header comment in
#    app/controllers/parental_consents_controller.rb).
#
# 2. Two submits that overlap (a double-click) do not tell the parent the link
#    is invalid after the first one succeeded. The context read happens outside
#    the model's lock, so the second request can read :confirm and then have the
#    model refuse a write that has already landed. The page must report the
#    persisted state instead.
RSpec.describe 'parent consent confirmation forms', type: :request do
  after(:each) { AuditEvent.delete_all }

  def pending_coppa!(suffix)
    allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
    User.process_new({
      'name' => "form_coppa_#{suffix}",
      'email' => "form_coppa_#{suffix}@example.com",
      'password' => 'abcdefgh',
      'terms_agree' => true,
      'coppa_under_13' => true,
      'parent_consent_email' => "form_guardian_#{suffix}@example.com"
    }, { pending: true })
  end

  def granted_coppa!(suffix)
    u = pending_coppa!(suffix)
    expect(u.grant_parental_consent!(u.settings['coppa']['parent_consent_token'])).to eq(true)
    u.reload
  end

  def pending_eu!(suffix)
    u = User.process_new({
      'name' => "form_eu_#{suffix}",
      'email' => "form_eu_#{suffix}@example.com",
      'password' => 'abcdefgh',
      'terms_agree' => true,
      'country' => 'FR',
      'under_16' => true
    })
    u.request_eu_ai_parental_consent!("form_eu_guardian_#{suffix}@example.com", requested_features: {
      'ai_features_enabled' => true
    })
    u.reload
  end

  def granted_eu!(suffix)
    u = pending_eu!(suffix)
    expect(u.grant_eu_ai_parental_consent!(u.settings['eu_ai_parental_consent']['parent_consent_token'])).to eq(true)
    u.reload
  end

  # GETs the link, checks the header, then submits the page's only form as a
  # browser would: its action, its method and every named input it carries.
  def submit_rendered_form!(path, user, token)
    get path, params: { user_id: user.global_id, token: token }
    expect(response).to be_successful
    expect(response.headers['Referrer-Policy']).to eq('strict-origin')
    forms = Nokogiri::HTML(response.body).css('form')
    expect(forms.length).to eq(1)
    form = forms.first
    expect(form['method'].to_s.downcase).to eq('post')
    fields = form.css('input[name]').each_with_object({}) { |i, h| h[i['name']] = i['value'] }
    post form['action'], params: fields
    expect(response).to be_successful
  end

  # Simulates the overlapping request: the first call to `method_name` on any
  # User commits the same write through a separate instance (the winning
  # request), then runs the original call, which reloads under its lock and
  # no-ops. Exactly what the losing request of a double-click sees.
  def race_first_write!(method_name)
    raced = false
    allow_any_instance_of(User).to receive(method_name).and_wrap_original do |m, *args, **kw|
      unless raced
        raced = true
        expect(User.find(m.receiver.id).send(method_name, *args, **kw)).to eq(true)
      end
      m.call(*args, **kw)
    end
  end

  describe 'the rendered form performs the action' do
    it 'COPPA approve' do
      u = pending_coppa!('approve')
      submit_rendered_form!('/parental_consent/complete', u, u.settings['coppa']['parent_consent_token'])
      expect(u.reload.coppa_parental_consent_active?).to eq(true)
      expect(response.body).to include(I18n.t('parental_consent.thanks_title'))
    end

    it 'COPPA decline' do
      u = pending_coppa!('decline')
      submit_rendered_form!('/parental_consent/decline', u, u.settings['coppa']['parent_consent_token'])
      expect(u.reload.coppa_parental_consent_declined?).to eq(true)
    end

    it 'COPPA withdraw' do
      u = granted_coppa!('revoke')
      submit_rendered_form!('/parental_consent/revoke', u, u.settings['coppa']['parent_consent_revoke_token'])
      expect(u.reload.coppa_parental_consent_revoked?).to eq(true)
    end

    it 'EU AI approve' do
      u = pending_eu!('approve')
      submit_rendered_form!('/eu_ai_parental_consent/complete', u, u.settings['eu_ai_parental_consent']['parent_consent_token'])
      expect(u.reload.eu_ai_parental_consent_active?).to eq(true)
    end

    it 'EU AI withdraw' do
      u = granted_eu!('revoke')
      submit_rendered_form!('/eu_ai_parental_consent/revoke', u, u.settings['eu_ai_parental_consent']['parent_consent_revoke_token'])
      expect(u.reload.eu_ai_parental_consent_revoked?).to eq(true)
    end
  end

  describe 'an overlapping second submit reports what was saved' do
    it 'COPPA approve' do
      u = pending_coppa!('race_approve')
      race_first_write!(:grant_parental_consent!)
      post '/parental_consent/complete', params: { user_id: u.global_id, token: u.settings['coppa']['parent_consent_token'] }
      expect(response.body).to include(I18n.t('parental_consent.already_title'))
      expect(response.body).not_to include(I18n.t('parental_consent.invalid_title'))
      expect(AuditEvent.where(user_key: u.global_id, event_type: 'parental_consent_grant').count).to eq(1)
    end

    it 'COPPA decline' do
      u = pending_coppa!('race_decline')
      race_first_write!(:decline_parental_consent!)
      post '/parental_consent/decline', params: { user_id: u.global_id, token: u.settings['coppa']['parent_consent_token'], guardian_confirmed: '1' }
      expect(response.body).to include(I18n.t('parental_consent.decline_already_title'))
    end

    it 'COPPA withdraw' do
      u = granted_coppa!('race_revoke')
      race_first_write!(:revoke_parental_consent!)
      post '/parental_consent/revoke', params: { user_id: u.global_id, token: u.settings['coppa']['parent_consent_revoke_token'] }
      expect(response.body).to include(I18n.t('parental_consent.revoke_already_title'))
      expect(response.body).not_to include(I18n.t('parental_consent.revoke_invalid_title'))
    end

    it 'EU AI approve' do
      u = pending_eu!('race_approve')
      race_first_write!(:grant_eu_ai_parental_consent!)
      post '/eu_ai_parental_consent/complete', params: { user_id: u.global_id, token: u.settings['eu_ai_parental_consent']['parent_consent_token'] }
      expect(response.body).to include(I18n.t('eu_ai_parental_consent.already_title'))
      expect(response.body).not_to include(I18n.t('eu_ai_parental_consent.invalid_title'))
    end

    it 'EU AI withdraw' do
      u = granted_eu!('race_revoke')
      race_first_write!(:revoke_eu_ai_parental_consent!)
      post '/eu_ai_parental_consent/revoke', params: { user_id: u.global_id, token: u.settings['eu_ai_parental_consent']['parent_consent_revoke_token'] }
      expect(response.body).to include(I18n.t('eu_ai_parental_consent.revoke_already_title'))
      expect(response.body).not_to include(I18n.t('eu_ai_parental_consent.revoke_invalid_title'))
    end
  end

  # Withdrawing consent also withdraws the AI data-sharing consent recorded with
  # the parent's approval. Approval goes through the POST so ai_consent is set
  # exactly as production sets it (record_parent_ai_consent!).
  describe 'withdrawal also revokes the AI data-sharing consent' do
    it 'COPPA withdraw' do
      u = pending_coppa!('ai_revoke')
      post '/parental_consent/complete', params: { user_id: u.global_id, token: u.settings['coppa']['parent_consent_token'] }
      expect(u.reload.ai_consent_granted?).to eq(true)
      post '/parental_consent/revoke', params: { user_id: u.global_id, token: u.settings['coppa']['parent_consent_revoke_token'] }
      u.reload
      expect(u.coppa_parental_consent_revoked?).to eq(true)
      expect(u.ai_consent_granted?).to eq(false)
      expect(u.settings['ai_consent']['revoked_at']).to be_present
      ae = AuditEvent.where(user_key: u.global_id, event_type: 'ai_consent_revoke').to_a
      expect(ae.length).to eq(1)
      expect(ae[0].data['source']).to eq('parent')
    end

    it 'EU AI withdraw' do
      u = pending_eu!('ai_revoke')
      post '/eu_ai_parental_consent/complete', params: { user_id: u.global_id, token: u.settings['eu_ai_parental_consent']['parent_consent_token'] }
      expect(u.reload.ai_consent_granted?).to eq(true)
      post '/eu_ai_parental_consent/revoke', params: { user_id: u.global_id, token: u.settings['eu_ai_parental_consent']['parent_consent_revoke_token'] }
      u.reload
      expect(u.eu_ai_parental_consent_revoked?).to eq(true)
      expect(u.ai_consent_granted?).to eq(false)
      expect(AuditEvent.where(user_key: u.global_id, event_type: 'ai_consent_revoke').count).to eq(1)
    end

    it 'an account-only approval has no AI consent to revoke and still withdraws' do
      u = pending_coppa!('ai_revoke_none')
      u.settings['coppa'].delete('ai_disclosures_version')
      u.save!
      post '/parental_consent/complete', params: { user_id: u.global_id, token: u.settings['coppa']['parent_consent_token'] }
      expect(u.reload.settings['ai_consent']).to be_blank
      post '/parental_consent/revoke', params: { user_id: u.global_id, token: u.settings['coppa']['parent_consent_revoke_token'] }
      expect(response).to be_successful
      expect(u.reload.coppa_parental_consent_revoked?).to eq(true)
      expect(AuditEvent.where(user_key: u.global_id, event_type: 'ai_consent_revoke').count).to eq(0)
    end
  end

  # Issue #1416. A decline POST must carry an explicit parent-or-guardian
  # checkbox. These examples post a params hash, not submit_rendered_form!:
  # that helper sends every named input's value, including an unchecked box.
  describe 'decline requires the parent or guardian checkbox' do
    def offboarding_pending!(suffix)
      allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
      u = User.process_new({
        'user_name' => "form_off_#{suffix}",
        'email' => "form_off_#{suffix}@example.com",
        'password' => 'abcdefgh',
        'terms_agree' => true
      })
      u.settings['school_authorization'] = {
        'basis' => 'school_official',
        'organization_id' => '1_1',
        'authorized_at' => Time.now.utc.iso8601
      }
      u.save!
      org = Organization.create(settings: { 'total_licenses' => 1 })
      t = Time.now.utc
      u.begin_family_offboarding_consents!(
        org: org,
        parent_email: "form_off_guardian_#{suffix}@example.com",
        birth_month: t.month,
        birth_year: t.year - 10
      )
      u.reload
    end

    def decline_audit_count(user)
      AuditEvent.where(user_key: user.global_id, event_type: 'parental_consent_decline').count
    end

    it 'GET with a valid signup token shows the box with the signup wording and writes nothing' do
      u = pending_coppa!('decline_get')
      tok = u.settings['coppa']['parent_consent_token']
      before = decline_audit_count(u)
      get '/parental_consent/decline', params: { user_id: u.global_id, token: tok }
      expect(response).to be_successful
      expect(response.body).to include(I18n.t('parental_consent.decline_confirm_body'))
      expect(response.body).not_to include(I18n.t('parental_consent.offboarding_decline_confirm_body'))
      doc = Nokogiri::HTML(response.body)
      box = doc.at_css('input[type="checkbox"]#guardian_confirmed')
      expect(box).not_to be_nil
      expect(box['name']).to eq('guardian_confirmed')
      expect(box['value']).to eq('1')
      label = doc.at_css('label[for="guardian_confirmed"]')
      expect(label).not_to be_nil
      expect(label.text).to include(I18n.t('parental_consent.decline_guardian_label'))
      expect(label.at_css('input#guardian_confirmed')).to eq(box)
      u.reload
      expect(u.settings['coppa']['parent_consent_declined_at']).to be_blank
      expect(u.settings['coppa']['pending_parent_consent']).to eq(true)
      expect(u.schedule_deletion_at).to be_blank
      expect(decline_audit_count(u)).to eq(before)
    end

    it 'GET with a valid offboarding token shows the same box with the offboarding wording' do
      u = offboarding_pending!('decline_get')
      tok = u.settings['coppa']['parent_consent_token']
      get '/parental_consent/decline', params: { user_id: u.global_id, token: tok }
      expect(response).to be_successful
      expect(response.body).to include(I18n.t('parental_consent.offboarding_decline_confirm_body'))
      doc = Nokogiri::HTML(response.body)
      expect(doc.at_css('label[for="guardian_confirmed"] input#guardian_confirmed')).not_to be_nil
      expect(doc.at_css('label[for="guardian_confirmed"]').text).to include(I18n.t('parental_consent.decline_guardian_label'))
      u.reload
      expect(u.settings['coppa']['parent_consent_declined_at']).to be_blank
    end

    it 'POST with the box checked declines a signup account' do
      u = pending_coppa!('decline_checked')
      tok = u.settings['coppa']['parent_consent_token']
      post '/parental_consent/decline', params: { user_id: u.global_id, token: tok, guardian_confirmed: '1' }
      expect(response).to be_successful
      expect(response.body).to include(I18n.t('parental_consent.decline_thanks_body'))
      expect(response.body).not_to include(I18n.t('parental_consent.offboarding_decline_thanks_body'))
      u.reload
      expect(u.coppa_parental_consent_declined?).to eq(true)
      expect(u.schedule_deletion_at).to be_present
    end

    it 'POST with the box checked declines an offboarding account and shows the export wording' do
      u = offboarding_pending!('decline_checked')
      tok = u.settings['coppa']['parent_consent_token']
      expect(Exporter).to receive(:export_user).with(u.global_id).and_return({ path: 'downloads/users/x.zip' })
      allow(UserMailer).to receive(:schedule_parent_consent_delivery)
      post '/parental_consent/decline', params: { user_id: u.global_id, token: tok, guardian_confirmed: '1' }
      expect(response).to be_successful
      expect(response.body).to include(I18n.t('parental_consent.offboarding_decline_thanks_body'))
      u.reload
      expect(u.coppa_parental_consent_declined?).to eq(true)
      expect(u.settings['coppa']['offboarding_export_scheduled_at']).to be_present
    end

    it 'POST without the box writes nothing and stays on the confirm page' do
      u = pending_coppa!('decline_missing')
      tok = u.settings['coppa']['parent_consent_token']
      before = decline_audit_count(u)
      post '/parental_consent/decline', params: { user_id: u.global_id, token: tok }
      expect(response).to be_successful
      expect(response.body).to include(I18n.t('parental_consent.decline_confirm_title'))
      expect(response.body).to include(I18n.t('parental_consent.decline_confirm_body'))
      expect(response.body).not_to include(I18n.t('parental_consent.decline_invalid_title'))
      doc = Nokogiri::HTML(response.body)
      alert = doc.at_css('#guardian-error')
      expect(alert).not_to be_nil
      expect(alert['role']).to eq('alert')
      expect(alert.text).to eq(I18n.t('parental_consent.decline_guardian_error'))
      form = doc.at_css('form')
      expect(form['action']).to eq('/parental_consent/decline')
      expect(form.at_css('input[name="token"]')['value']).to eq(tok)
      expect(form.at_css('input[name="user_id"]')['value']).to eq(u.global_id)
      expect(form.at_css('input#guardian_confirmed')).not_to be_nil
      u.reload
      expect(u.settings['coppa']['parent_consent_declined_at']).to be_blank
      expect(u.settings['coppa']['pending_parent_consent']).to eq(true)
      expect(u.schedule_deletion_at).to be_blank
      expect(decline_audit_count(u)).to eq(before)
    end

    it 'POST with a value other than the checkbox value writes nothing' do
      u = pending_coppa!('decline_yes')
      tok = u.settings['coppa']['parent_consent_token']
      post '/parental_consent/decline', params: { user_id: u.global_id, token: tok, guardian_confirmed: 'yes' }
      expect(response.body).not_to include(I18n.t('parental_consent.decline_invalid_title'))
      expect(Nokogiri::HTML(response.body).at_css('#guardian-error').text).to eq(I18n.t('parental_consent.decline_guardian_error'))
      u.reload
      expect(u.settings['coppa']['parent_consent_declined_at']).to be_blank
      expect(u.schedule_deletion_at).to be_blank
    end

    it 'a checked box on an overlapping submit still shows decline already recorded' do
      u = pending_coppa!('decline_race_box')
      race_first_write!(:decline_parental_consent!)
      post '/parental_consent/decline', params: {
        user_id: u.global_id,
        token: u.settings['coppa']['parent_consent_token'],
        guardian_confirmed: '1'
      }
      expect(response.body).to include(I18n.t('parental_consent.decline_already_title'))
      expect(response.body).not_to include(I18n.t('parental_consent.decline_invalid_title'))
      expect(response.body).not_to include(I18n.t('parental_consent.decline_guardian_error'))
    end
  end
end
