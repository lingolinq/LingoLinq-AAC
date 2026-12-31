require 'spec_helper'

# The invitation's school options (extras, a home board copy) are applied after the account
# accepts. If one of them can't be applied then, for example because the school has used up its
# extras since it sent the invitation, the acceptance still stands and the response says so.
describe Api::UsersController, type: :controller do
  let(:district) { Organization.create!(settings: {'name' => 'Test District', 'total_licenses' => 1, 'total_extras' => 1}) }
  let(:team) { Organization.create!(settings: {'name' => 'Test AT Team', 'total_licenses' => 1, 'total_extras' => 1}) }
  let(:board) { Board.create!(user: User.create!) }

  def invite_with_options(organization, account)
    manager = User.create!
    organization.add_manager(manager.user_name, true)
    allow_any_instance_of(Organization).to receive(:home_board_keys).and_return([board.key])
    expect(organization.reload.process({management_action: "add_user-plus_extras-#{account.user_name}",
                                        assignment_action: "copy_board:#{board.key}:original"}, {'updater' => manager})).to eq(true)
    # The school uses up its extras before the family answers.
    organization.reload
    organization.settings['total_extras'] = 0
    organization.save!
  end

  def respond(organization, invitation_id)
    post :respond_to_organization, params: {
      user_id: @user.global_id, organization_id: organization.global_id,
      invitation_id: invitation_id, decision: 'approve'
    }
  end

  def recorded_option_failure?(account, organization)
    account.subscription_events.any? do |event|
      event['log'] == 'org seat option failed' && (event['args'] || {})['org_id'] == organization.global_id &&
        (event['args'] || {})['option'] == 'extras'
    end
  end

  before { token_user }

  it "accepts a held seat and still copies the home board when the school has no extras left" do
    seat = License.create!(organization: district, expires_at: 6.months.from_now)
    invite_with_options(district, @user)
    expect(seat.reload.status).to eq('reserved')
    expect_any_instance_of(User).to receive(:process_home_board)

    respond(district, seat.reload.reservation_id)
    expect(response).to be_successful
    expect(seat.reload.status).to eq('active')
    expect(seat.user_id).to eq(@user.id)
    expect(district.reload.managed_user?(@user.reload)).to eq(true)
    expect(district.pending_user?(@user)).to eq(false)
    expect(recorded_option_failure?(@user, district)).to eq(true)
  end

  it "accepts a link-only invitation and still copies the home board when the school has no extras left" do
    invite_with_options(team, @user)
    legacy = @user.reload.organization_hash.detect { |org| org['id'] == team.global_id }
    expect(legacy['pending']).to eq(true)
    expect_any_instance_of(User).to receive(:process_home_board)

    respond(team, "legacy:#{legacy['added']}")
    expect(response).to be_successful
    expect(team.reload.pending_user?(@user.reload)).to eq(false)
    expect(team.managed_user?(@user)).to eq(true)
    expect(recorded_option_failure?(@user, team)).to eq(true)
  end
end
