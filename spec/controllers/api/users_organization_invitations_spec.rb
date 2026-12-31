require 'spec_helper'

describe Api::UsersController, type: :controller do
  let(:district) { Organization.create!(settings: {'name' => 'Test District', 'total_licenses' => 1}) }
  let(:team) { Organization.create!(settings: {'name' => 'Test AT Team', 'total_licenses' => 1}) }
  let(:seat) { License.create!(organization: district, expires_at: 6.months.from_now) }

  def invite(organization, account)
    organization.add_user(account.user_name, true)
  end

  def offers_for(account)
    get :show, params: {id: account.global_id}
    expect(response).to be_successful
    JSON.parse(response.body).fetch('user').fetch('seat_invitations')
  end

  def respond_to_offer(offer, decision, account = @user)
    post :respond_to_organization, params: {
      user_id: account.global_id, organization_id: offer.fetch('id'),
      invitation_id: offer.fetch('invitation_id'), decision: decision
    }
  end

  before do
    token_user
    seat
  end

  it 'attaches only the selected school, once, retaining the other open invitation' do
    second_seat = License.create!(organization: team)
    invite(district, @user)
    invite(team, @user)
    offers = offers_for(@user)
    expect(offers.pluck('id')).to match_array([district.global_id, team.global_id])
    choice = offers.detect { |offer| offer['id'] == team.global_id }
    expect(choice).to include('name' => 'Test AT Team', 'sponsored' => true)
    respond_to_offer(choice, 'approve')
    expect(response).to be_successful
    expect(offers_for(@user).pluck('id')).to eq([district.global_id])
    expect(team.attached_as_communicator?(@user.reload)).to eq(true)
    expect(second_seat.reload.status).to eq('active')
    expect(second_seat.granted_at).to be_present
    expect(@user.managing_organization_id).to eq(team.id)
    expect(seat.reload.status).to eq('reserved')
    expect(district.can_manage_user?(@user)).to eq(false)
    respond_to_offer(choice, 'approve')
    expect(response).not_to be_successful
    expect(team.attached_as_communicator?(@user.reload)).to eq(true)
  end

  it 'retains the original sponsorship on decline and rejects a stale response after re-invitation' do
    original = License.create!(organization: team, expires_at: 3.months.from_now)
    team.claim_user(@user, family_approved: true)
    before = @user.reload.expires_at
    invite(district, @user)
    old_offer = offers_for(@user).first
    respond_to_offer(old_offer, 'decline')
    expect(response).to be_successful
    expect(offers_for(@user)).to be_empty
    expect(seat.reload.user_id).to be_nil
    expect(seat.status).to eq('active')
    expect(original.reload.user_id).to eq(@user.id)
    expect(@user.reload.managing_organization_id).to eq(team.id)
    expect(@user.expires_at).to eq(before)
    expect(team.attached_as_communicator?(@user)).to eq(true)
    invite(district, @user)
    respond_to_offer(old_offer, 'approve')
    expect(response).not_to be_successful
    expect(seat.reload.status).to eq('reserved')
    expect(district.can_manage_user?(@user)).to eq(false)
  end

  it 'supports a school and AT team together after both are accepted' do
    other = License.create!(organization: team)
    team.claim_user(@user, family_approved: true)
    invite(district, @user)
    respond_to_offer(offers_for(@user).first, 'approve')
    expect(response).to be_successful
    expect(Organization.ai_consent_orgs_for(@user.reload)).to match_array([team, district])
    expect([seat.reload.user_id, other.reload.user_id]).to eq([@user.id, @user.id])
  end

  it 'refuses cross-school, missing and unrecognized responses' do
    invite(district, @user)
    offered = offers_for(@user).first
    respond_to_offer(offered.merge('id' => team.global_id), 'approve')
    expect(response).not_to be_successful
    respond_to_offer(offered.merge('invitation_id' => ''), 'approve')
    expect(response).not_to be_successful
    respond_to_offer(offered, 'unknown')
    expect(response).not_to be_successful
    expect(seat.reload.status).to eq('reserved')
    expect(@user.reload.managing_organization_id).to be_nil
  end

  it 'does not allow an existing organization manager to answer for the account' do
    student = User.create!
    team.add_manager(@user.user_name, true)
    team.add_user(student.user_name, false, false)
    invite(district, student)
    offer = JsonApi::User.build_json(student.reload, permissions: student).fetch('seat_invitations').first
    expect(student.permissions_for(@user.reload)['edit']).to eq(true)
    expect(JsonApi::User.build_json(student, permissions: @user)).not_to have_key('seat_invitations')
    respond_to_offer(offer, 'approve', student)
    expect(response).not_to be_successful
    expect(seat.reload.status).to eq('reserved')
    expect(district.attached_as_communicator?(student.reload)).to eq(false)
  end

  it 'does not allow a restricted device to answer' do
    invite(district, @user)
    offer = offers_for(@user).first
    @device.settings['valet'] = true
    @device.save!
    respond_to_offer(offer, 'approve')
    expect(response).not_to be_successful
    expect(seat.reload.status).to eq('reserved')
  end

  it 'requires the account holder for an activation code on an existing account' do
    student = User.create!
    team.add_manager(@user.user_name, true)
    team.add_user(student.user_name, false, false)
    expect(student.reload.permissions_for(@user.reload)['edit']).to eq(true)
    expect(Organization).not_to receive(:parse_activation_code)
    put :update, params: {id: student.global_id, user: {supervisor_key: 'start-school'}}
    expect(response).not_to be_successful
  end

  it 'accepts a named legacy invitation without answering the other pending school' do
    other = Organization.create!
    [team, other].each { |org| org.add_user(@user.user_name, true, false) }
    legacy = @user.reload.organization_hash.detect { |org| org['id'] == other.global_id }
    respond_to_offer(legacy.merge('invitation_id' => "legacy:#{legacy['added']}"), 'approve')
    expect(response).to be_successful
    expect(other.pending_user?(@user.reload)).to eq(false)
    expect(team.pending_user?(@user)).to eq(true)
  end

  it 'allows a single response by the account holder to a legacy invitation' do
    team.add_user(@user.user_name, true, false)
    put :update, params: {id: @user.global_id, user: {supervisor_key: 'approve-org'}}
    expect(response).to be_successful
    expect(team.pending_user?(@user.reload)).to eq(false)
    expect(team.managed_user?(@user)).to eq(true)
  end

  it 'does not let a manager from another school decline a named legacy invitation' do
    student = User.create!
    district.add_manager(@user.user_name, true)
    district.add_user(student.user_name, false, false)
    team.add_user(student.user_name, true, false)
    expect(student.reload.permissions_for(@user.reload)['edit']).to eq(true)
    expect(team.pending_user?(student)).to eq(true)
    put :update, params: {id: student.global_id, user: {supervisor_key: "remove_supervisor-org-#{team.global_id}"}}
    expect(team.pending_user?(student.reload)).to eq(true)
    expect(response).not_to be_successful
  end

  it 'lets the account decline only the named legacy invitation without confirming registration' do
    @user.update_setting('pending', true)
    other = Organization.create!
    [team, other].each { |org| org.add_user(@user.user_name, true, false) }
    put :update, params: {id: @user.global_id, user: {supervisor_key: "remove_supervisor-org-#{team.global_id}"}}
    expect(response).to be_successful
    expect(team.managed_user?(@user.reload)).to eq(false)
    expect(other.pending_user?(@user)).to eq(true)
    expect(@user.settings['pending']).to eq(true)
  end

  it 'keeps registration pending after the account declines a held seat' do
    @user.update_setting('pending', true)
    invite(district, @user)
    offer = offers_for(@user).first
    expect(@user.reload.settings['pending']).to eq(true)
    respond_to_offer(offer, 'decline')
    expect(response).to be_successful
    expect(@user.reload.settings['pending']).to eq(true)
    expect(seat.reload.user_id).to be_nil
    expect(district.can_manage_user?(@user)).to eq(false)
  end

  it 'allows the account to retry after an interrupted attachment' do
    invite(district, @user)
    offer = offers_for(@user).first
    allow_any_instance_of(User).to receive(:update_subscription_organization).and_raise(ActiveRecord::RecordInvalid)
    expect { district.claim_user(@user, invitation_id: offer['invitation_id']) }.to raise_error(ActiveRecord::RecordInvalid)
    expect(seat.reload.status).to eq('reserved')
    expect(district.can_manage_user?(@user)).to eq(false)
    expect(offers_for(@user)).to eq([offer])
  end

  it 'never substitutes an already approved relationship for a stale legacy decision' do
    team.add_user(@user.user_name, false, false)
    respond_to_offer({'id' => team.global_id, 'invitation_id' => 'legacy:old'}, 'decline')
    expect(response).not_to be_successful
    expect(team.managed_user?(@user.reload)).to eq(true)
  end

  it 'does not grant or offboard an expired invitation' do
    invite(district, @user)
    offer = offers_for(@user).first
    seat.update!(expires_at: 1.hour.ago)
    expect_any_instance_of(User).not_to receive(:begin_family_offboarding_consents!)
    expect_any_instance_of(User).not_to receive(:clear_existing_subscription)
    respond_to_offer(offer, 'approve')
    expect(response).not_to be_successful
    expect(License.expire_stale_licenses!).to eq(1)
    expect(offers_for(@user)).to be_empty
    expect(seat.reload.status).to eq('expired')
    expect(seat.user_id).to be_nil
    expect(district.attached_as_communicator?(@user.reload)).to eq(false)
  end

  it 'does not use an old unscoped decision to select among organizations' do
    team.add_user(@user.user_name, false, false)
    invite(district, @user)
    %w[approve-org remove_supervisor-org].each do |key|
      put :update, params: {id: @user.global_id, user: {supervisor_key: key}}
      expect(response).not_to be_successful
      expect(team.managed_user?(@user.reload)).to eq(true)
      expect(seat.reload.status).to eq('reserved')
    end
  end
end
