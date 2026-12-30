require 'spec_helper'

describe Api::OrganizationsController, :type => :controller do
  describe 'school sponsorship consent' do
    let(:school) { Organization.create!(:settings => {'total_licenses' => 1}) }
    let(:seat) { License.create!(organization: school, seat_type: 'student', status: 'active') }

    def create_communicator(origin, author)
      student = User.process_new(
        {'email' => 'student@example.com', 'authored_organization_id' => origin.global_id},
        {'pending' => true, 'author' => author.reload}
      )
      expect(student.reload.settings['authored_organization_id']).to eq(origin.global_id)
      student
    end

    def request_seat(student)
      put :update, params: {id: school.global_id, organization: {management_action: "add_user-#{student.user_name}"}}
    end

    before do
      token_user
      school.add_manager(@user.user_name, true)
      seat
    end

    it 'reserves one seat and sends one invitation on repeated requests' do
      student = User.create!(settings: {'email' => 'communicator@example.com'})
      spare = License.create!(organization: school)
      expect(UserMailer).to receive(:schedule_delivery).with(:organization_invitation, student.global_id, school.global_id, kind_of(String)).once
      2.times do
        request_seat(student)
        expect(response).to be_successful
        expect(seat.reload.status).to eq('reserved')
      end
      expect(seat.reload.user_id).to eq(student.id)
      expect(seat.granted_at).to be_nil
      expect(spare.reload.user_id).to be_nil
      expect(school.can_manage_user?(student)).to eq(false)
      expect(school.sponsors_student?(student)).to eq(false)
      expect(school.users).not_to include(student)
      expect(JsonApi::Organization.build_json(school.reload, permissions: @user)['used_licenses']).to eq(1)
    end

    it 'counts a reservation even if there are no other seats available' do
      student = User.create!
      school.add_user(student.user_name, true)
      expect(school.add_user(student.user_name, true)).to eq(student)
      expect { school.add_user(User.create!.user_name, true) }.to raise_error(/no (seats|licenses) available/i)
      expect(seat.reload.status).to eq('reserved')
    end

    it 'never accepts approval options from a manager through the direct claim route' do
      student = User.create!(settings: {'pending' => true})
      request_seat(student)
      expect(response).to be_successful
      id = seat.reload.reservation_id
      expect(id).to be_present
      post :claim_user, params: {organization_id: school.global_id, user_id: student.global_id,
                                 family_approved: true, invitation_id: id, request_approval: true}
      expect(response).not_to be_successful
      expect(seat.reload.reservation_id).to eq(id)
      expect(student.reload.settings['pending']).to eq(true)
      expect(school.can_manage_user?(student)).to eq(false)
    end

    it 'shows only a pending identity on the requesting roster' do
      student = User.create!(settings: {'email' => 'private@example.com', 'name' => 'Test Communicator'})
      request_seat(student)
      get :users, params: {organization_id: school.global_id}
      expect(response).to be_successful
      row = JSON.parse(response.body).fetch('user').first
      expect(row).to include('id' => student.global_id, 'user_name' => student.user_name, 'org_pending' => true)
      expect(row.keys - %w[id user_name org_pending avatar_url]).to be_empty
    end

    it 'keeps the contact details of a pending invitation off the legacy roster too' do
      student = User.create!(settings: {'email' => 'test-account@example.com'})
      school.add_user(student.user_name, true, false)
      get :users, params: {organization_id: school.global_id}
      expect(response).to be_successful
      row = JSON.parse(response.body).fetch('user').first
      expect(row['org_pending']).to eq(true)
      expect(row).not_to have_key('email')
    end

    it 'does not reveal a pending account through the separate premium add-on roster' do
      student = User.create!(settings: {'email' => 'pending-addon@example.com'})
      school.add_user(student.user_name, true, false)
      student.reload.settings['subscription'] ||= {}
      student.settings['subscription']['extras'] = {
        'enabled' => true, 'source' => 'org_added', 'org_id' => school.global_id
      }
      student.save!
      get :extras, params: {organization_id: school.global_id}
      expect(response).to be_successful
      row = JSON.parse(response.body).fetch('user').first
      expect(row).to include('id' => student.global_id, 'org_pending' => true)
      expect(row.keys - %w[id user_name org_pending avatar_url]).to be_empty
    end

    it 'cannot change optional purchases for a person who has only been invited' do
      student = User.create!
      school.settings['total_extras'] = 1
      school.save!
      school.add_user(student.user_name, true, false)
      expect { school.add_extras_to_user(student.user_name) }.to raise_error('user not attached to org')
      expect(student.reload.extras_for_org?(school)).to eq(false)
    end

    it 'keeps the reservation identifier private and restores original license metadata on withdrawal' do
      seat.update!(metadata: {'plan' => 'district'})
      student = User.create!
      request_seat(student)
      expect(response).to be_successful
      expect(response.body).not_to include(seat.reload.reservation_id)
      get :licenses, params: {organization_id: school.global_id}
      expect(response).to be_successful
      row = JSON.parse(response.body).fetch('license').first
      expect(row.fetch('status')).to eq('reserved')
      expect(row).not_to have_key('metadata')
      expect(response.body).not_to include(seat.reservation_id)
      school.remove_user(student.user_name, actor: @user)
      expect(seat.reload.metadata).to eq('plan' => 'district')
    end

    it 'never spends a second seat if the invited person later uses a school activation code' do
      account = User.create!
      spare = License.create!(organization: school)
      request_seat(account)
      school.add_user(account.user_name, false, true)
      expect(seat.reload.status).to eq('active')
      expect(seat.user_id).to eq(account.id)
      expect(spare.reload.user_id).to be_nil
      expect(school.attached_as_communicator?(account.reload)).to eq(true)
    end

    it 'preserves the subscription, trial, role and pending account flag through a request and withdrawal' do
      student = User.create!(settings: {'preferences' => {'role' => 'supporter'}, 'pending' => true})
      student.update!(expires_at: 3.months.from_now)
      student.settings['subscription'] = {'expiration_source' => 'purchase', 'seconds_left' => 1200}
      student.save!
      before = student.reload.settings.slice('subscription', 'preferences', 'pending').deep_dup
      expires = student.expires_at
      expect_any_instance_of(User).not_to receive(:clear_existing_subscription)
      expect_any_instance_of(User).not_to receive(:begin_family_offboarding_consents!)
      expect(school.process({management_action: "add_user-#{student.user_name}"}, {'updater' => @user})).to eq(true)
      expect(seat.reload.status).to eq('reserved')
      expect(student.reload.settings.slice(*before.keys)).to eq(before)
      expect(student.expires_at).to eq(expires)
      expect(student.org_sponsored?).to eq(false)
      school.remove_user(student.user_name, actor: @user)
      expect(seat.reload.status).to eq('active')
      expect(seat.user_id).to be_nil
      expect(student.reload.settings.slice(*before.keys)).to eq(before)
      expect(student.expires_at).to eq(expires)
    end

    it 'never treats an expired seat as available, including before scheduled expiry' do
      seat.update!(expires_at: 1.hour.ago)
      student = User.create!
      request_seat(student)
      expect(response).not_to be_successful
      expect(seat.reload.user_id).to be_nil
      expect(school.attached_as_communicator?(student.reload)).to eq(false)
    end

    it 'withdraws a pending invitation without starting family offboarding' do
      account = User.create!
      request_seat(account)
      expect_any_instance_of(User).not_to receive(:record_offboarding_age_attestation!)
      expect_any_instance_of(User).not_to receive(:begin_family_offboarding_consents!)
      put :update, params: {id: school.global_id, organization: {
        management_action: "remove_user_invitation-#{account.user_name}"
      }}
      expect(response).to be_successful
      expect(seat.reload.user_id).to be_nil
      expect(seat.status).to eq('active')
    end

    it 'never turns a stale invitation withdrawal into removal of an accepted sponsor' do
      account = User.create!
      school.claim_user(account, family_approved: true)
      put :update, params: {id: school.global_id, organization: {
        management_action: "remove_user_invitation-#{account.user_name}"
      }}
      expect(response).not_to be_successful
      expect(seat.reload.user_id).to eq(account.id)
      expect(school.attached_as_communicator?(account.reload)).to eq(true)
    end

    it 'protects profile details until a pending evaluation is accepted' do
      student = User.create!(settings: {'email' => 'evaluation@example.com'})
      school.settings['total_eval_licenses'] = 1
      school.save!
      school.add_user(student.user_name, true, true, true)
      get :evals, params: {organization_id: school.global_id}
      row = JSON.parse(response.body).fetch('user').first
      expect(row['org_pending']).to eq(true)
      expect(row).not_to have_key('email')
    end

    it 'protects contact details on the roster of invited supervisors' do
      supervisor = User.create!(settings: {'email' => 'supporter@example.com'})
      school.add_supervisor(supervisor.user_name, true)
      get :supervisors, params: {organization_id: school.global_id}
      row = JSON.parse(response.body).fetch('user').first
      expect(row['org_supervision_pending']).to eq(true)
      expect(row).not_to have_key('email')
    end

    it 'lets the creating school sponsor its communicator without a second approval' do
      student = create_communicator(school, @user)
      request_seat(student)
      expect(response.successful?).to eq(true)
      expect(seat.reload.user_id).to eq(student.id)
      expect(school.attached_as_communicator?(student.reload)).to eq(true)
      expect(Organization.manager_for?(@user.reload, student)).to eq(true)
    end

    context 'when another school already sponsors the communicator' do
      let(:origin) { Organization.create!(:settings => {'total_licenses' => 1}) }
      let(:origin_seat) { License.create!(organization: origin, seat_type: 'student', status: 'active') }
      let(:student) do
        author = User.create!(:settings => {'email' => 'teacher@example.com'})
        origin.add_manager(author.user_name, true)
        create_communicator(origin, author)
      end

      before do
        origin_seat
        origin.claim_user(student)
        expect(origin.attached_as_communicator?(student.reload)).to eq(true)
        expect(Organization.manager_for?(@user.reload, student)).to eq(false)
      end

      def expect_only_origin_to_manage
        expect(origin_seat.reload.user_id).to eq(student.id)
        expect(origin.attached_as_communicator?(student.reload)).to eq(true)
        expect(school.attached_as_communicator?(student)).to eq(false)
        expect(Organization.manager_for?(@user.reload, student)).to eq(false)
        expect(student.permissions_for(@user)['supervise']).not_to eq(true)
        expect(Organization.ai_consent_orgs_for(student)).to match_array([origin])
        expect(student.managing_organization_id).to eq(origin.id)
      end

      it 'does not grant a second school authority solely because its manager knows the user ID' do
        request_seat(student)
        expect_only_origin_to_manage
      end

      it 'keeps a sponsored invitation pending when a formal seat is available' do
        school.add_user(student.user_name, true, true)
        expect(school.reload.pending_user?(student.reload)).to eq(true)
        expect_only_origin_to_manage
      end

      it 'does not treat a pending invitation as approval to manage the student' do
        school.add_user(student.user_name, true, false)
        expect(school.reload.pending_user?(student.reload)).to eq(true)
        request_seat(student)
        expect_only_origin_to_manage
      end

      it 'retains both sponsors after the communicator accepts the second school' do
        school.add_user(student.user_name, true, false)
        expect(school.reload.pending_user?(student.reload)).to eq(true)
        expect(SupervisorKeyProcessor.new(student.reload, 'approve-org').call).to eq(true)
        expect(school.reload.pending_user?(student.reload)).to eq(false)
        request_seat(student)
        expect(response.successful?).to eq(true)
        expect(seat.reload.user_id).to eq(student.id)
        expect(origin_seat.reload.user_id).to eq(student.id)
        expect(Organization.ai_consent_orgs_for(student.reload)).to match_array([origin, school])
        expect(Organization.manager_for?(@user.reload, student)).to eq(true)
      end
    end
  end
end
