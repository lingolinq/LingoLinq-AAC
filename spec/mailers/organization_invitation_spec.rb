require 'spec_helper'

describe UserMailer do
  describe 'organization invitation and confirmation wording' do
    let(:account) { User.create!(settings: {'email' => 'invited@example.com'}) }
    let(:team) { Organization.create!(settings: {'name' => 'AT Team', 'total_licenses' => 1}) }

    it 'explains a pending support request without claiming a completed sponsorship' do
      team.add_user(account.user_name, true, false)
      message = UserMailer.organization_assigned(account.global_id, team.global_id)
      expect(message.subject).not_to include('Sponsorship Added')
      [message.html_part, message.text_part].each do |part|
        expect(part.body.decoded).to include('AT Team', 'approve', 'decline')
        expect(part.body.decoded).not_to include('added you', 'sponsored')
      end
    end

    it 'does not ask the account holder to approve a completed sponsorship again' do
      team.add_user(account.user_name, false)
      message = UserMailer.organization_assigned(account.global_id, team.global_id)
      [message.html_part, message.text_part].each do |part|
        expect(part.body.decoded).to include('AT Team', 'sponsored')
        expect(part.body.decoded).not_to include('need to approve')
      end
    end

    it 'does not deliver a queued assignment notice after the request is withdrawn' do
      team.add_user(account.user_name, true)
      team.remove_user(account.user_name)
      message = UserMailer.organization_assigned(account.global_id, team.global_id)
      expect(message.perform_deliveries).to eq(false)
    end
  end

  describe 'organization invitation' do
    let(:account) { User.create!(settings: {'email' => 'test-account@example.com'}) }
    let(:school) { Organization.create!(settings: {'name' => 'Test School'}) }
    let(:license) { License.create!(organization: school) }

    before do
      license
      school.add_user(account.user_name, true)
      @invitation_id = license.reload.reservation_id
    end

    def invitation
      UserMailer.organization_invitation(account.global_id, school.global_id, @invitation_id)
    end

    it 'explains the pending choice to the account, keeping approval inside the app' do
      message = invitation
      expect(message.to).to eq([account.settings['email']])
      expect(message.subject).to include(I18n.t('organization_invitation_mailer.subject'))
      [message.html_part, message.text_part].each do |part|
        text = part.body.decoded
        expect(text).to include('Test School', account.user_name, 'approve', 'decline')
        expect(text).not_to include(@invitation_id)
      end
    end

    it 'does not send a stale message for a withdrawn or replaced reservation' do
      school.remove_user(account.user_name)
      school.add_user(account.user_name, true)
      expect(license.reload.reservation_id).not_to eq(@invitation_id)
      expect(invitation.message).to be_a(ActionMailer::Base::NullMail)
    end
  end
end
