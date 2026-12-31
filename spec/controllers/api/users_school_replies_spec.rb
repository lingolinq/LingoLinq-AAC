require 'spec_helper'

describe Api::UsersController, type: :controller do
  let(:school) { Organization.create!(settings: {'total_licenses' => 2}) }
  let(:team) { Organization.create!(settings: {'total_licenses' => 1}) }
  let(:seat) { License.create!(organization: school, expires_at: 6.months.from_now) }

  before do
    token_user
    @user.settings['preferences']['word_suggestions'] = false
    @user.save!
  end

  def replay(key, account = @user)
    put :update, params: {id: account.global_id, user: {
      supervisor_key: key, preference_keys: ['word_suggestions'], preferences: {word_suggestions: true}
    }}
  end

  %w[approve-org remove_supervisor-org].each do |key|
    it "saves offline edits carrying a spent #{key} without changing membership" do
      school.add_user(@user.user_name, true, false)
      put :update, params: {id: @user.global_id, user: {supervisor_key: key}}
      expect(response).to be_successful
      before = school.org_user_link_state(@user.reload)
      expect(school.managed_user?(@user)).to eq(key == 'approve-org')
      replay(key)
      expect(response).to be_successful
      expect(@user.reload.settings.dig('preferences', 'word_suggestions')).to eq(true)
      expect(school.org_user_link_state(@user)).to eq(before)
    end

    it "still rejects #{key} with a reserved seat" do
      seat
      school.add_user(@user.user_name, true)
      replay(key)
      expect(response).to have_http_status(:bad_request)
      expect(@user.reload.settings.dig('preferences', 'word_suggestions')).to eq(false)
      expect(seat.reload.status).to eq('reserved')
    end

    it "still rejects an ambiguous #{key}" do
      [school, team].each { |org| org.add_user(@user.user_name, true, false) }
      replay(key)
      expect(response).to have_http_status(:bad_request)
      expect(@user.reload.settings.dig('preferences', 'word_suggestions')).to eq(false)
      expect([school, team].all? { |org| org.pending_user?(@user) }).to eq(true)
    end
  end

  it 'does not ignore a spent reply from an editor of a different account' do
    student = User.create!
    team.add_manager(@user.user_name, true)
    team.add_user(student.user_name, false, false)
    expect(student.reload.permissions_for(@user.reload)['edit']).to eq(true)
    replay('approve-org', student)
    expect(response).not_to be_successful
  end

  it 'does not ignore a spent reply from a restricted session' do
    @device.settings['valet'] = true
    @device.save!
    replay('remove_supervisor-org')
    expect(response).not_to be_successful
    expect(@user.reload.settings.dig('preferences', 'word_suggestions')).to eq(false)
  end

  it 'does not treat a different command as a spent approval' do
    replay('approve_edit-org')
    expect(response).to have_http_status(:bad_request)
  end

  def connect_creator
    @user.update_setting('authored_organization_id', school.global_id)
    school.add_user(@user.user_name, true)
    expect(school.attached_as_communicator?(@user.reload)).to eq(true)
    expect(school.pending_user?(@user)).to eq(false)
  end

  def leave_school
    put :update, params: {id: @user.global_id, user: {supervisor_key: "remove_supervisor-org-#{school.global_id}"}}
    expect(response).to be_successful
    expect(school.org_user_link_state(@user.reload)).to be_nil
  end

  [false, true].each do |individual|
    it "saves an edit queued alongside a disconnect on a #{individual ? 'seated' : 'link-only'} account" do
      seat if individual
      connect_creator
      put :update, params: {id: @user.global_id, user: {
        supervisor_key: "remove_supervisor-org-#{school.global_id}", preferences: {word_suggestions: true}
      }}
      expect(response).to be_successful
      expect(school.org_user_link_state(@user.reload)).to be_nil
      expect(school.can_manage_user?(@user)).to be(false)
      expect(@user.settings.dig('preferences', 'word_suggestions')).to be(true)
      expect(@user.creation_allows_attachment?(school)).to be(false)
    end
  end

  %w[approve-org remove_supervisor-org].each do |key|
    it "saves a listed change accompanying the original #{key} decision" do
      school.add_user(@user.user_name, true, false)
      replay(key)
      expect(response).to be_successful
      expect(school.pending_user?(@user.reload)).to be(false)
      expect(school.managed_user?(@user)).to eq(key == 'approve-org')
      expect(@user.settings.dig('preferences', 'word_suggestions')).to be(true)
    end
  end

  it 'does not let an editor end an accepted school connection for the family' do
    student = User.create!
    team.add_manager(@user.user_name, true)
    team.add_user(student.user_name, false, false)
    seat
    school.add_user(student.user_name, false)
    expect(student.reload.permissions_for(@user.reload)['edit']).to eq(true)
    replay("remove_supervisor-org-#{school.global_id}", student)
    expect(response).not_to be_successful
    expect(school.attached_as_communicator?(student.reload)).to eq(true)
    expect(seat.reload.user_id).to eq(student.id)
  end

  it 'does not accept a re-invitation through a stale unnamed approval' do
    connect_creator
    leave_school
    school.add_user(@user.user_name, true)
    replay('approve-org')
    expect(response).to have_http_status(:bad_request)
    expect(school.pending_user?(@user.reload)).to eq(true)
  end

  it 'requires a fresh family decision after leaving the creating school on a link-only plan' do
    connect_creator
    leave_school
    school.add_user(@user.user_name, true)
    expect(school.pending_user?(@user.reload)).to eq(true)
    offer = school.org_user_link_state(@user)['state']
    post :respond_to_organization, params: {
      user_id: @user.global_id, organization_id: school.global_id,
      invitation_id: "legacy:#{offer['added']}", decision: 'approve'
    }
    expect(response).to be_successful
    expect(school.pending_user?(@user.reload)).to eq(false)
    expect(school.attached_as_communicator?(@user)).to eq(true)
  end

  it 'releases an active seat on family disconnect and assigns the new hold only on acceptance' do
    seat
    connect_creator
    expect(school.can_manage_user?(@user)).to eq(true)
    leave_school
    expect(school.can_manage_user?(@user)).to eq(false)
    expect(seat.reload.user_id).to be_nil
    expect(@user.managing_organization_id).to be_nil
    school.add_user(@user.user_name, true)
    expect(seat.reload.status).to eq('reserved')
    expect(school.can_manage_user?(@user.reload)).to eq(false)
    post :respond_to_organization, params: {
      user_id: @user.global_id, organization_id: school.global_id,
      invitation_id: seat.reservation_id, decision: 'approve'
    }
    expect(response).to be_successful
    expect(seat.reload.status).to eq('active')
    expect(seat.user_id).to eq(@user.id)
    expect(school.can_manage_user?(@user.reload)).to eq(true)
  end

  describe 'telling the app that a supervision change was not applied' do
    def send_key(key)
      put :update, params: {id: @user.global_id, user: {supervisor_key: key}}
      expect(response).to be_successful
      JSON.parse(response.body)['user']['supervisor_key_refused']
    end

    it 'says so when the change could not be made' do
      expect(send_key('add_edit-no_such_person')).to eq(true)
      expect(send_key("approve_supervision-#{school.global_id}")).to eq(true)
    end

    it 'says so when the change failed with an error' do
      expect(send_key('remove_supervision-9_999999')).to eq(true)
    end

    it 'says nothing when the change was made, or is sent again after it was' do
      connect_creator
      2.times { expect(send_key("remove_supervisor-org-#{school.global_id}")).to eq(nil) }
      supporter = User.create!
      User.link_supervisor_to_user(supporter, @user.reload)
      2.times { expect(send_key("remove_supervisor-#{supporter.global_id}")).to eq(nil) }
      expect(send_key('remove_supervisor-no_such_person')).to eq(nil)
    end

    it 'says nothing on an ordinary save' do
      put :update, params: {id: @user.global_id, user: {preferences: {word_suggestions: true}}}
      expect(JSON.parse(response.body)['user']).not_to have_key('supervisor_key_refused')
    end
  end
end
