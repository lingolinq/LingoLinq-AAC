require 'spec_helper'

describe Organization, 'student seat invitations' do
  let(:school) { Organization.create!(settings: {'total_licenses' => 1}) }
  let(:student) { User.create!(settings: {'email' => 'account@example.com'}) }

  def paid_account
    student.settings['subscription'] = {
      'started' => 1.month.ago.iso8601, 'customer_id' => 'test_customer', 'subscription_id' => 'test_plan'
    }
    student.save!
    expect(student.reload.billing_state).to eq(:subscribed_communicator)
  end

  def cancellation_queued?
    Worker.scheduled?(Purchasing, :cancel_subscription, student.global_id, 'test_customer', 'test_plan')
  end

  it 'preserves pending registration on a direct pending link until the family accepts it' do
    student.settings['pending'] = true
    student.save!
    student.update_subscription_organization(school, true, true)
    expect(student.reload.settings['pending']).to eq(true)
    expect(student.process_supervisor_key('approve-org')).to eq(true)
    expect(student.reload.settings['pending']).to eq(false)
  end

  context 'with a student license' do
    let!(:seat) { License.create!(organization: school, expires_at: 4.months.from_now) }

    it 'delays the billing handover until the account holder accepts' do
      paid_account
      school.add_user(student.user_name, true)
      expect(cancellation_queued?).to eq(false)
      expect(student.reload.billing_state).to eq(:subscribed_communicator)
      school.claim_user(student, invitation_id: seat.reload.reservation_id)
      expect(cancellation_queued?).to eq(true)
      expect(student.reload.managing_organization_id).to eq(school.id)
    end

    it 'leaves an existing school expiry in place if approval is interrupted' do
      original = Organization.create!
      License.create!(organization: original, expires_at: 6.months.from_now)
      original.claim_user(student, family_approved: true)
      initial_expiry = student.reload.expires_at
      school.add_user(student.user_name, true)
      allow(student).to receive(:update_subscription_organization).and_raise(ActiveRecord::RecordInvalid)
      expect { school.claim_user(student, invitation_id: seat.reload.reservation_id) }.to raise_error(ActiveRecord::RecordInvalid)
      expect(student.reload.expires_at).to eq(initial_expiry)
      expect(student.managing_organization_id).to eq(original.id)
      expect(original.attached_as_communicator?(student)).to eq(true)
      expect(seat.reload.status).to eq('reserved')
    end

    it 'releases a reservation without triggering a trial or billing transition' do
      paid_account
      school.add_user(student.user_name, true)
      original = student.reload.expires_at
      seat.reload.release_user!
      expect(seat.reload.status).to eq('active')
      expect(seat.user_id).to be_nil
      expect(student.reload.expires_at).to eq(original)
      expect(student.billing_state).to eq(:subscribed_communicator)
      expect(cancellation_queued?).to eq(false)
    end

    it 'returns the seat and removes reservation data on account erasure' do
      school.add_user(student.user_name, true)
      Flusher.flush_user_content(student.global_id, student.user_name)
      expect(seat.reload.status).to eq('active')
      expect(seat.user_id).to be_nil
      expect(seat.metadata).to be_nil
    end

    it 'does not apply school defaults or extras in advance of acceptance' do
      school.settings['total_extras'] = 1
      school.save!
      manager = User.create!
      school.add_manager(manager.user_name, true)
      board = Board.create!(user: User.create!)
      allow(school).to receive(:home_board_keys).and_return([board.key])
      expect_any_instance_of(User).not_to receive(:process_home_board)
      expect(school).not_to receive(:add_extras_to_user)
      expect(school.process({management_action: "add_user-plus_extras-#{student.user_name}",
                             assignment_action: "copy_board:#{board.key}:original"}, {'updater' => manager})).to eq(true)
      expect(seat.reload.status).to eq('reserved')
    end

    it 'refuses a non-student request without reserving capacity' do
      expect { school.claim_user(student, 'supervisor', request_approval: true) }.to raise_error(/only student seats/i)
      expect(seat.reload.user_id).to be_nil
      expect(License.invitations_for(student)).to be_empty
    end

    it 'cannot reserve a second seat between accepting an invitation and saving its link' do
      spare = License.create!(organization: school)
      seat.update!(user: student, granted_at: Time.current)
      expect { school.claim_user(student, request_approval: true) }.to raise_error(Organization::InvalidInvitation)
      expect(spare.reload.user_id).to be_nil
      expect(school.managed_user?(student.reload)).to eq(false)
    end

    it 'does not queue an unscoped attachment retry when acceptance loses a concurrent save' do
      school.add_user(student.user_name, true)
      id = seat.reload.reservation_id
      allow(student).to receive(:assert_current_record!).and_raise(ActiveRecord::StaleObjectError)
      expect(student).not_to receive(:schedule).with(:update_subscription_organization, any_args)
      expect { school.claim_user(student, invitation_id: id) }.to raise_error(ActiveRecord::StaleObjectError)
      expect(seat.reload.reservation_id).to eq(id)
      expect(school.managed_user?(student.reload)).to eq(false)
      school.withdraw_reservation(student, invitation_id: id)
      expect(school.can_manage_user?(student)).to eq(false)
    end
  end

  context 'with an allotted seat and no individual license row' do
    def invite_with_history
      manager = User.create!
      school.add_manager(manager.user_name, true)
      school.reload.update_data_policy({'retention_months' => 3}, manager)
      school.save!
      school.add_user(student.user_name, true)
      link = UserLink.generate(student.reload, school, 'org_user')
      link.data['state']['added'] = 1.year.ago.iso8601
      link.save!
      UserLink.invalidate_cache_for(school)
      UserLink.invalidate_cache_for(student)
      session = LogSession.create!(user: student, author: student, device: Device.create!(user: student))
      session.update_columns(log_type: 'session', started_at: 6.months.ago)
      session
    end

    it 'never applies a school retention policy to an unanswered invitation' do
      session = invite_with_history
      expect(school.pending_user?(student.reload)).to eq(true)
      expect(DataPolicyEnforcer.enforce_retention!).to eq(0)
      expect(LogSession.exists?(session.id)).to eq(true)
    end

    it 'preserves communication before the date the account actually accepted the school' do
      session = invite_with_history
      expect(SupervisorKeyProcessor.new(student.reload, 'approve-org').call).to eq(true)
      expect(school.attached_as_communicator?(student.reload)).to eq(true)
      expect(DataPolicyEnforcer.enforce_retention!).to eq(0)
      expect(LogSession.exists?(session.id)).to eq(true)
    end

    it 'leaves a failed approval pending so the account can decline it' do
      school.add_user(student.user_name, true)
      id = "legacy:#{school.org_user_link_state(student).dig('state', 'added')}"
      allow(student).to receive(:update_subscription_organization).and_raise(ActiveRecord::RecordInvalid)
      expect { school.answer_legacy_invitation(student, id, true) }.to raise_error(ActiveRecord::RecordInvalid)
      expect(school.pending_user?(student.reload)).to eq(true)
      expect(school.approved_users(false)).not_to include(student)
      school.answer_legacy_invitation(student, id, false)
      expect(school.managed_user?(student.reload)).to eq(false)
    end

    it 'leaves the account subscription intact on invitation and decline' do
      paid_account
      before = student.settings['subscription'].deep_dup
      school.add_user(student.user_name, true)
      expect(school.pending_user?(student.reload)).to eq(true)
      expect(cancellation_queued?).to eq(false)
      expect(student.settings['subscription']).to eq(before)
      expect(SupervisorKeyProcessor.new(student, 'remove_supervisor-org').call).to eq(true)
      expect(school.pending_user?(student.reload)).to eq(false)
      expect(cancellation_queued?).to eq(false)
      expect(student.settings['subscription']).to eq(before)
    end

    it 'runs the billing handover on approval only' do
      paid_account
      school.add_user(student.user_name, true)
      expect(cancellation_queued?).to eq(false)
      expect(SupervisorKeyProcessor.new(student.reload, 'approve-org').call).to eq(true)
      expect(school.attached_as_communicator?(student.reload)).to eq(true)
      expect(cancellation_queued?).to eq(true)
    end
  end
end
