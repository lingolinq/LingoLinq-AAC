require 'spec_helper'

describe Api::OrganizationsController, :type => :controller do
  describe "claim_user and family approval" do
    it "does not claim a seat for an account with no link to the organization" do
      o = Organization.create
      token_user
      o.add_manager(@user.user_name, true)
      u = User.create
      license = License.create!(organization: o, seat_type: 'student', status: 'active')

      post :claim_user, params: {:organization_id => o.global_id, :user_id => u.global_id}
      expect(response.successful?).to eq(false)
      expect(license.reload.user_id).to eq(nil)
      expect(o.reload.managed_user?(u.reload)).to eq(false)
    end

    it "claims a seat for an account the organization created" do
      o = Organization.create
      token_user
      o.add_manager(@user.user_name, true)
      u = User.create
      u.settings['authored_organization_id'] = o.global_id
      u.save
      license = License.create!(organization: o, seat_type: 'student', status: 'active')

      post :claim_user, params: {:organization_id => o.global_id, :user_id => u.global_id}
      expect(response.successful?).to eq(true)
      expect(license.reload.user_id).to eq(u.id)
    end
  end
end
