require 'spec_helper'

# An organization claims a student seat only for an account it created or one whose family has
# accepted its link; anything else goes through the pending invitation. A pending sponsored
# invitation leaves the family's own subscription alone until the family accepts.
describe "Organization seat claims and family approval" do
  def org_with_seat
    o = Organization.create(:settings => {'total_licenses' => 0})
    license = License.create!(organization: o, seat_type: 'student', status: 'active')
    [o, license]
  end

  def created_by(org, age: 3.weeks)
    u = User.create
    u.settings['authored_organization_id'] = org.global_id
    u.save
    u.update_column(:created_at, age.ago)
    u.reload
  end

  def subscribed_user
    u = User.create
    u.update_subscription({
      'subscribe' => true,
      'customer_id' => '1234',
      'subscription_id' => '12345',
      'plan_id' => 'monthly_6'
    })
    expect(u.recurring_subscription?).to eq(true)
    u.reload
  end

  describe "Organization#claim_user" do
    it "refuses an account with no link to the organization, before taking a seat" do
      o, license = org_with_seat
      u = User.create
      expect { o.claim_user(u) }.to raise_error(/accept/)
      expect(license.reload.user_id).to eq(nil)
      expect(o.managed_user?(u.reload)).to eq(false)
      expect(u.managing_organization_id).to eq(nil)
    end

    it "refuses an account whose invitation is still pending" do
      o, license = org_with_seat
      u = User.create
      u.update_subscription_organization(o, true, true)
      expect(o.pending_user?(u.reload)).to eq(true)
      expect { o.claim_user(u) }.to raise_error(/accept/)
      expect(license.reload.user_id).to eq(nil)
      expect(o.pending_user?(u.reload)).to eq(true)
    end

    it "refuses an account another organization created" do
      o, license = org_with_seat
      other = Organization.create
      u = created_by(other, age: 1.day)
      expect { o.claim_user(u) }.to raise_error(/accept/)
      expect(license.reload.user_id).to eq(nil)
    end

    it "claims for an account whose family accepted the organization" do
      o, license = org_with_seat
      u = User.create
      u.update_subscription_organization(o, true, true)
      expect(u.reload.process_supervisor_key('approve-org')).to eq(true)
      expect(o.pending_user?(u.reload)).to eq(false)
      o.claim_user(u)
      expect(license.reload.user_id).to eq(u.id)
    end

    it "claims for an account this organization created, however long ago" do
      o, license = org_with_seat
      u = created_by(o, age: 3.weeks)
      o.claim_user(u)
      expect(license.reload.user_id).to eq(u.id)
      expect(u.reload.managing_organization_id).to eq(o.id)
    end

    it "claims when the caller passes the family's approval" do
      o, license = org_with_seat
      u = User.create
      o.claim_user(u, 'student', family_approved: true)
      expect(license.reload.user_id).to eq(u.id)
    end
  end

  describe "Organization#add_user with a free student seat" do
    it "holds the seat without granting access and assigns it on acceptance" do
      o, license = org_with_seat
      u = User.create!(settings: {'pending' => true})
      res = o.add_user(u.user_name, true, true)
      expect(res).to eq(u)
      expect(license.reload.status).to eq('reserved')
      expect(license.user_id).to eq(u.id)
      expect(license.granted_at).to be_nil
      expect(o.licenses.available).to be_empty
      expect(o.reload.pending_user?(u.reload)).to eq(true)
      expect(u.settings['pending']).to eq(true)
      expect(u.managing_organization_id).to eq(nil)
      expect(o.can_manage_user?(u)).to eq(false)
      expect { o.claim_user(u) }.to raise_error(/accept/)

      o.claim_user(u, invitation_id: license.reservation_id)
      expect(license.reload.status).to eq('active')
      expect(license.user_id).to eq(u.id)
      expect(license.granted_at).to be_present
      expect(o.pending_user?(u.reload)).to eq(false)
      expect(u.settings['pending']).to eq(false)
      expect(u.managing_organization_id).to eq(o.id)
      expect(o.can_manage_user?(u)).to eq(true)
    end

    it "claims a seat for an account the family accepted" do
      o, license = org_with_seat
      u = User.create
      u.update_subscription_organization(o, true, true)
      u.reload.process_supervisor_key('approve-org')
      o.add_user(u.user_name, true, true)
      expect(license.reload.user_id).to eq(u.id)
    end

    it "claims a seat for an account this organization created" do
      o, license = org_with_seat
      u = created_by(o, age: 3.weeks)
      o.add_user(u.user_name, true, true)
      expect(license.reload.user_id).to eq(u.id)
    end

    it "still claims a seat when the caller attaches without a pending step" do
      o, license = org_with_seat
      u = User.create
      o.add_user(u.user_name, false, true)
      expect(license.reload.user_id).to eq(u.id)
    end
  end

  describe "update_subscription_organization" do
    it "does not cancel a paid subscription for a pending sponsored invitation" do
      u = subscribed_user
      o = Organization.create(:settings => {'total_licenses' => 2})
      u.update_subscription_organization(o.global_id, true, true)
      expect(Worker.scheduled?(Purchasing, :cancel_subscription, u.global_id, '1234', '12345')).to eq(false)
      expect(u.reload.recurring_subscription?).to eq(true)
    end

    it "cancels it when the family accepts the sponsored invitation" do
      u = subscribed_user
      o = Organization.create(:settings => {'total_licenses' => 2})
      u.update_subscription_organization(o.global_id, true, true)
      expect(u.reload.process_supervisor_key('approve-org')).to eq(true)
      expect(Worker.scheduled?(Purchasing, :cancel_subscription, u.global_id, '1234', '12345')).to eq(true)
      expect(u.reload.recurring_subscription?).to eq(false)
    end

    it "cancels it on a sponsored attach that is not pending" do
      u = subscribed_user
      o = Organization.create(:settings => {'total_licenses' => 2})
      u.update_subscription_organization(o.global_id, false, true)
      expect(Worker.scheduled?(Purchasing, :cancel_subscription, u.global_id, '1234', '12345')).to eq(true)
    end

    it "cancels a paid subscription and keeps the eval flag when the family accepts an eval invitation" do
      u = subscribed_user
      o = Organization.create(:settings => {'total_licenses' => 2, 'total_eval_licenses' => 2})
      u.update_subscription_organization(o.global_id, true, true, true)
      expect(Worker.scheduled?(Purchasing, :cancel_subscription, u.global_id, '1234', '12345')).to eq(false)
      expect(u.reload.process_supervisor_key('approve-org')).to eq(true)
      expect(Worker.scheduled?(Purchasing, :cancel_subscription, u.global_id, '1234', '12345')).to eq(true)
      expect(u.reload.settings['subscription']['eval_account']).to eq(true)
    end

    it "keeps the family's purchased time when this organization seats the account" do
      o, license = org_with_seat
      u = created_by(o, age: 3.weeks)
      u.expires_at = 30.days.from_now
      u.settings['subscription'] = (u.settings['subscription'] || {}).merge('expiration_source' => 'purchase')
      u.save
      o.claim_user(u.reload)
      expect(license.reload.user_id).to eq(u.id)
      expect(u.reload.settings['subscription']['seconds_left']).to be > 29.days.to_i
    end

    it "does not clear again when the family's approval repeats on an accepted, seated account" do
      o, license = org_with_seat
      license.update!(expires_at: 200.days.from_now)
      u = created_by(o, age: 3.weeks)
      o.claim_user(u)
      u.reload
      seated = u.expires_at
      banked = u.settings['subscription']['seconds_left']
      expect(seated).not_to eq(nil)
      expect(u.process_supervisor_key('approve-org')).to eq(true)
      u.reload
      expect(u.expires_at).to eq(seated)
      expect(u.settings['subscription']['seconds_left']).to eq(banked)
    end

    it "retries an interrupted acceptance as a sponsored attach so the subscription is still cleared" do
      u = subscribed_user
      o = Organization.create(:settings => {'total_licenses' => 2})
      u.update_subscription_organization(o.global_id, true, true)
      u.reload
      allow(u).to receive(:save_with_sync).and_raise(ActiveRecord::StaleObjectError.new(u, 'update'))
      u.update_subscription_organization(o.global_id, false, nil, nil)
      expect(Worker.scheduled?(User, :perform_action, {
        'id' => u.id, 'method' => 'update_subscription_organization', 'arguments' => [o.global_id, false, true, nil]
      })).to eq(true)
    end

    it "does not cancel a paid subscription when the family declines a pending sponsored invitation" do
      u = subscribed_user
      o = Organization.create(:settings => {'total_licenses' => 2})
      u.update_subscription_organization(o.global_id, true, true)
      expect(u.reload.process_supervisor_key("remove_supervisor-org-#{o.global_id}")).to eq(true)
      expect(o.reload.managed_user?(u.reload)).to eq(false)
      expect(Worker.scheduled?(Purchasing, :cancel_subscription, u.global_id, '1234', '12345')).to eq(false)
      expect(u.recurring_subscription?).to eq(true)
    end

    it "does not cancel a paid subscription when the organization withdraws a pending sponsored invitation" do
      u = subscribed_user
      o = Organization.create(:settings => {'total_licenses' => 2})
      u.update_subscription_organization(o.global_id, true, true)
      u.reload.update_subscription_organization("r#{o.global_id}")
      expect(Worker.scheduled?(Purchasing, :cancel_subscription, u.global_id, '1234', '12345')).to eq(false)
      expect(u.reload.recurring_subscription?).to eq(true)
    end

    it "does not cancel a paid subscription when a pending sponsored invitation is changed to unsponsored" do
      u = subscribed_user
      o = Organization.create(:settings => {'total_licenses' => 2})
      u.update_subscription_organization(o.global_id, true, true)
      u.reload.update_subscription_organization(o.global_id, true, false)
      expect(Worker.scheduled?(Purchasing, :cancel_subscription, u.global_id, '1234', '12345')).to eq(false)
      expect(u.reload.recurring_subscription?).to eq(true)
    end

    it "still gives the family back their account when an accepted sponsorship is removed" do
      o = Organization.create(:settings => {'total_licenses' => 2})
      u = User.create
      u.update_subscription_organization(o.global_id, false, true)
      expect(o.reload.sponsored_user?(u.reload)).to eq(true)
      u.update_subscription_organization("r#{o.global_id}")
      u.reload
      expect(u.org_sponsored?).to eq(false)
      expect(u.settings['subscription']['org_detach']).to eq("r#{o.global_id}")
      expect(u.expires_at).not_to eq(nil)
    end

    it "skips the pending step for the organization that created the account, however long ago" do
      o = Organization.create(:settings => {'total_licenses' => 2})
      u = created_by(o, age: 3.weeks)
      u.update_subscription_organization(o.global_id, true, true)
      expect(o.pending_user?(u.reload)).to eq(false)
      expect(o.sponsored_user?(u)).to eq(true)
    end
  end
end
