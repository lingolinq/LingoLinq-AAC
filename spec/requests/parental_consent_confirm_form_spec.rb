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
      post '/parental_consent/decline', params: { user_id: u.global_id, token: u.settings['coppa']['parent_consent_token'] }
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
      expect(ae[0].data['revoked_reason']).to eq('parental_consent_withdrawn')
    end

    it 'EU AI withdraw' do
      u = pending_eu!('ai_revoke')
      post '/eu_ai_parental_consent/complete', params: { user_id: u.global_id, token: u.settings['eu_ai_parental_consent']['parent_consent_token'] }
      expect(u.reload.ai_consent_granted?).to eq(true)
      post '/eu_ai_parental_consent/revoke', params: { user_id: u.global_id, token: u.settings['eu_ai_parental_consent']['parent_consent_revoke_token'] }
      u.reload
      expect(u.eu_ai_parental_consent_revoked?).to eq(true)
      expect(u.ai_consent_granted?).to eq(false)
      ae = AuditEvent.where(user_key: u.global_id, event_type: 'ai_consent_revoke').to_a
      expect(ae.length).to eq(1)
      expect(ae[0].data['revoked_reason']).to eq('eu_ai_parental_consent_withdrawn')
    end

    # The withdrawal commits before the AI revoke runs. A failure in the AI
    # revoke must not turn the parent's confirmed withdrawal into an error page
    # or drop the confirmation email, and submitting the link again retries it.
    it 'a failed AI revoke still shows the withdrawal, queues the email, and is retried on the next submit' do
      u = pending_coppa!('ai_revoke_fail')
      post '/parental_consent/complete', params: { user_id: u.global_id, token: u.settings['coppa']['parent_consent_token'] }
      revoke_tok = u.reload.settings['coppa']['parent_consent_revoke_token']
      allow_any_instance_of(User).to receive(:revoke_ai_consent!).and_raise(RuntimeError, 'simulated')
      expect(UserMailer).to receive(:schedule_parent_consent_delivery).with(:parental_consent_revoked, u.global_id)
      post '/parental_consent/revoke', params: { user_id: u.global_id, token: revoke_tok }
      expect(response).to be_successful
      expect(response.body).to include(I18n.t('parental_consent.revoke_thanks_title'))
      u.reload
      expect(u.coppa_parental_consent_revoked?).to eq(true)
      expect(u.ai_consent_granted?).to eq(true)

      allow_any_instance_of(User).to receive(:revoke_ai_consent!).and_call_original
      post '/parental_consent/revoke', params: { user_id: u.global_id, token: revoke_tok }
      expect(response.body).to include(I18n.t('parental_consent.revoke_already_title'))
      expect(u.reload.ai_consent_granted?).to eq(false)
      expect(AuditEvent.where(user_key: u.global_id, event_type: 'ai_consent_revoke').count).to eq(1)
    end

    it 'EU: a failed AI revoke still shows the withdrawal and is retried on the next submit' do
      u = pending_eu!('ai_revoke_fail')
      post '/eu_ai_parental_consent/complete', params: { user_id: u.global_id, token: u.settings['eu_ai_parental_consent']['parent_consent_token'] }
      revoke_tok = u.reload.settings['eu_ai_parental_consent']['parent_consent_revoke_token']
      allow_any_instance_of(User).to receive(:revoke_ai_consent!).and_raise(RuntimeError, 'simulated')
      post '/eu_ai_parental_consent/revoke', params: { user_id: u.global_id, token: revoke_tok }
      expect(response).to be_successful
      expect(u.reload.eu_ai_parental_consent_revoked?).to eq(true)
      allow_any_instance_of(User).to receive(:revoke_ai_consent!).and_call_original
      post '/eu_ai_parental_consent/revoke', params: { user_id: u.global_id, token: revoke_tok }
      expect(u.reload.ai_consent_granted?).to eq(false)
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
end
