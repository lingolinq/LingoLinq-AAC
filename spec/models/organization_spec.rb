require 'spec_helper'

describe Organization, :type => :model do
  describe "managing managers" do
    it "should correctly add a manager" do
      o = Organization.create
      u = User.create
      expect(o.manager?(u)).to eq(false)
      
      res = o.add_manager(u.user_name, true)
      expect(res).to eq(true)
      u.reload
      expect(o.manager?(u)).to eq(true)
      expect(o.assistant?(u)).to eq(true)
    end
    
    it "should correctly add an assistant" do
      o = Organization.create
      u = User.create
      expect(o.manager?(u)).to eq(false)
      
      res = o.add_manager(u.user_name, false)
      expect(res).to eq(true)
      u.reload
      expect(o.manager?(u)).to eq(false)
      expect(o.assistant?(u)).to eq(true)
    end
    
    it "should error on adding a manager that doesn't exist" do
      o = Organization.create
      expect{ o.add_manager('frog') }.to raise_error("invalid user, frog")
    end
    
    it "should not error on adding a manager that is managing a different organization" do
      o = Organization.create
      o2 = Organization.create
      u = User.create
      o2.add_manager(u.user_name, true)
      
      expect { o.add_manager(u.user_name, true) }.to_not raise_error
      u.reload
    end
    
    it "should correctly remove a manager" do
      o = Organization.create
      u = User.create
      o.add_manager(u.user_name, true)
      expect(o.manager?(u.reload)).to eq(true)
      expect(o.assistant?(u)).to eq(true)
      
      res = o.remove_manager(u.user_name)
      expect(res).to eq(true)
      u.reload
      expect(o.manager?(u.reload)).to eq(false)
    end
    
    it "should allow being a manager for more than one org" do
      o1 = Organization.create
      o2 = Organization.create
      u = User.create
      o1.add_manager(u.user_name, true)
      o2.add_manager(u.user_name, true)
      u.reload
      links = UserLink.links_for(u).sort_by{|l| l['record_code'] }
      expect(links.length).to eq(2)
      expect(links[0]['record_code']).to eq(Webhook.get_record_code(o1))
      expect(links[1]['record_code']).to eq(Webhook.get_record_code(o2))
      expect(o1.reload.manager?(u)).to eq(true)
      expect(o2.reload.manager?(u)).to eq(true)
    end
    
    it "should correctly remove an assistant" do
      o = Organization.create
      u = User.create
      o.add_manager(u.user_name)
      expect(o.manager?(u.reload)).to eq(false)
      expect(o.assistant?(u)).to eq(true)
      
      res = o.remove_manager(u.user_name)
      expect(res).to eq(true)
      u.reload
      expect(o.manager?(u.reload)).to eq(false)
      expect(o.assistant?(u)).to eq(false)
    end
    
    it "should error on removing a manager that doesn't exist" do
      o = Organization.create
      expect{ o.remove_manager('frog') }.to raise_error("invalid user, frog")
    end
    
    it "should not error on removing a manager that is managing a different organization" do
      o = Organization.create
      o2 = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      o2.add_manager(u.user_name, true)
      u.reload
      
      expect { o.remove_manager(u.user_name) }.to_not raise_error
    end
  end
  
  describe "managing supervisors" do
    it "should correctly add a supervisor" do
      o = Organization.create
      u = User.create
      expect(u.reload.billing_state).to eq(:trialing_communicator)
      o.add_supervisor(u.user_name, true)
      expect(o.supervisor?(u.reload)).to eq(true)
      expect(o.pending_supervisor?(u.reload)).to eq(true)
      expect(u.reload.billing_state).to eq(:trialing_communicator)
      
      o.add_supervisor(u.user_name, false)
      expect(o.supervisor?(u.reload)).to eq(true)
      expect(o.pending_supervisor?(u.reload)).to eq(false)
      expect(u.reload.billing_state).to eq(:org_supporter)
    end
    
    it "should allow being a supervisor for multiple organizations" do
      o1 = Organization.create
      o2 = Organization.create
      u = User.create
      o1.add_supervisor(u.user_name, true)
      o2.add_supervisor(u.user_name, false)
      u.reload
      expect(o1.supervisor?(u)).to eq(true)
      expect(o1.pending_supervisor?(u)).to eq(true)
      expect(o2.supervisor?(u)).to eq(true)
      expect(o2.pending_supervisor?(u)).to eq(false)
    end

    it "should add and allow approving a pending supervisor" do
      o = Organization.create(settings: {'total_licenses' => 5})
      u1 = User.create(:settings => {:preferences => {role: 'supporter'}})
      u1.settings['preferences']['role'] = 'supporter'
      u1.save
      expect(u1.reload.billing_state).to eq(:trialing_supporter)
      Worker.process_queues
      o.add_supervisor(u1.user_name, true)
      Worker.process_queues
      expect(u1.reload.billing_state).to eq(:trialing_supporter)

      o.approve_supervisor(u1)
      expect(u1.reload.billing_state).to eq(:org_supporter)
      expect(u1.settings['subscription']['subscription_id']).to eq("free_auto_adjusted:#{o.global_id}")
      o.remove_supervisor(u1.user_name)
      expect(u1.reload.billing_state).to eq(:grace_period_supporter)
      expect(u1.settings['subscription']['subscription_id']).to eq(nil)
    end

    it "should allow rejecting a pending supervisor" do
      o = Organization.create(settings: {'total_licenses' => 5})
      u1 = User.create(:settings => {:preferences => {role: 'supporter'}})
      u1.settings['preferences']['role'] = 'supporter'
      u1.save
      expect(u1.reload.billing_state).to eq(:trialing_supporter)
      Worker.process_queues
      o.add_supervisor(u1.user_name, true)
      Worker.process_queues
      expect(u1.reload.billing_state).to eq(:trialing_supporter)

      o.reject_supervisor(u1)
      expect(u1.reload.billing_state).to eq(:trialing_supporter)
      expect(u1.settings['subscription']['subscription_id']).to eq(nil)
    end

    # A supervisor sees the org's private home boards only once approved (organization.rb:1392,
    # attached_orgs), so approving and rejecting both change view access and must refresh it.
    describe "supervisor approval and the org's private home boards" do
      def org_with_private_home_board
        manager = User.create
        board = Board.create(:user => manager)
        o = Organization.create
        o.settings['default_home_boards'] = [{'id' => board.global_id, 'key' => board.key}]
        o.save
        [o, board]
      end

      it "grants view access after approving a pending supervisor" do
        o, board = org_with_private_home_board
        u1 = User.create
        o.add_supervisor(u1.user_name, true)
        Worker.process_queues
        expect(User.find(u1.id).private_viewable_board_ids).not_to include(board.global_id)

        o.approve_supervisor(User.find(u1.id))
        Worker.process_queues

        expect(User.find(u1.id).private_viewable_board_ids).to include(board.global_id)
      end

      it "removes view access after rejecting a supervisor" do
        o, board = org_with_private_home_board
        u1 = User.create
        o.add_supervisor(u1.user_name, false)
        Worker.process_queues
        expect(User.find(u1.id).private_viewable_board_ids).to include(board.global_id)

        o.reject_supervisor(User.find(u1.id))
        Worker.process_queues

        expect(User.find(u1.id).private_viewable_board_ids).not_to include(board.global_id)
      end
    end

    it "should error adding a null user as a supervisor" do
      o = Organization.create
      u = User.create
      expect { o.add_supervisor('bacon', true) }.to raise_error("invalid user, bacon")
    end
    
    it "should error removing a null user as a supervisor" do
      o = Organization.create
      u = User.create
      expect { o.remove_supervisor('bacon') }.to raise_error("invalid user, bacon")
    end
    
    it "should correctly remove a supervisor" do
      o = Organization.create
      u = User.create
      o.add_supervisor(u.user_name, true)
      expect(o.supervisor?(u.reload)).to eq(true)
      expect(o.pending_supervisor?(u.reload)).to eq(true)
      
      o.remove_supervisor(u.user_name)
      expect(o.supervisor?(u.reload)).to eq(false)
      expect(o.pending_supervisor?(u.reload)).to eq(false)
    end
    
    it "should keep other supervision settings intact when being removed as a supervisor" do
      o = Organization.create
      o2 = Organization.create
      u = User.create
      o.add_supervisor(u.user_name, true)
      expect(o.supervisor?(u.reload)).to eq(true)
      expect(o.pending_supervisor?(u.reload)).to eq(true)
      o2.add_supervisor(u.user_name, true)
      expect(o2.supervisor?(u.reload)).to eq(true)
      expect(o2.pending_supervisor?(u.reload)).to eq(true)
      
      o.remove_supervisor(u.user_name)
      expect(o.supervisor?(u.reload)).to eq(false)
      expect(o.pending_supervisor?(u.reload)).to eq(false)
      expect(o2.supervisor?(u.reload)).to eq(true)
      expect(o2.pending_supervisor?(u.reload)).to eq(true)
    end
    
    it "should allow org admins to see basic information about added supervisors" do
      o = Organization.create
      u = User.create
      u2 = User.create
      o.add_manager(u.user_name, true)
      o.add_supervisor(u2.user_name, false)
      o.reload
      expect(Organization.manager_for?(u.reload, u2.reload)).to eq(true)
      expect(u.edit_permission_for?(u2)).to eq(true)
      expect(u2.allows?(u, 'supervise')).to eq(true)
      expect(u2.allows?(u, 'manage_supervision')).to eq(true)
      expect(u2.allows?(u, 'view_detailed')).to eq(true)
    end

    it "should not allow org admins to see basic information about pending added supervisors" do
      o = Organization.create
      u = User.create
      u2 = User.create
      o.add_manager(u.user_name, true)
      o.add_supervisor(u2.user_name, true)
      perms = u2.reload.permissions_for(u.reload)
      expect(u2.allows?(u, 'supervise')).to eq(false)
      expect(u2.allows?(u, 'manage_supervision')).to eq(false)
      expect(u2.allows?(u, 'view_detailed')).to eq(false)
    end
    
    it "should mark the user as a free supporter if they're still on the free trial" do
      o = Organization.create
      u = User.create
      expect(u.grace_period?).to eq(true)
      o.add_supervisor(u.user_name, false)
      u.reload
      expect(u.grace_period?).to eq(false)
      expect(u.settings['subscription']['plan_id']).to eq('slp_monthly_free')
      expect(u.settings['subscription']['modeling_only']).to eq(true)
      expect(u.settings['subscription']['subscription_id']).to eq("free_auto_adjusted:#{o.global_id}")
    end
    
    it "should not mark the user as a free supporter if they're not on the free trial" do
      o = Organization.create
      u = User.create
      u.subscription_override('never_expires')
      expect(u.grace_period?).to eq(false)
      o.add_supervisor(u.user_name)
      u.reload
      expect(u.grace_period?).to eq(false)
      expect(u.settings['subscription']).to eq({'expiration_source' => 'free_trial', 'never_expires' => true})
    end
    
    it "should remove from any units when removing" do
      o = Organization.create!
      u1 = User.create!
      u2 = User.create!
      ou1 = OrganizationUnit.create!(:organization => o)
      ou2 = OrganizationUnit.create!(:organization => o)
      o.add_supervisor(u1.user_name, false)
      o.add_user(u1.user_name, false, false)
      o.add_user(u2.user_name, false, false)
      ou1.add_communicator(u1.user_name)
      ou1.add_supervisor(u1.user_name, false)
      ou2.add_communicator(u2.user_name)
      ou2.add_supervisor(u1.user_name, false)
      
      Worker.process_queues
      Worker.process_queues
      expect(u1.reload.supervisor_user_ids).to eq([u1.global_id])
      expect(u1.reload.supervised_user_ids).to eq([u1.global_id, u2.global_id])
      expect(u2.reload.supervisor_user_ids).to eq([u1.global_id])
      expect(u2.reload.supervised_user_ids).to eq([])
      
      expect(UserLink.count).to eq(9)
      o.remove_supervisor(u1.user_name)
      
      Worker.process_queues
      Worker.process_queues
      expect(UserLink.count).to eq(4)

      expect(u1.reload.supervisor_user_ids).to eq([])
      expect(u1.reload.supervised_user_ids).to eq([])
      expect(u2.reload.supervisor_user_ids).to eq([])
      expect(u2.reload.supervised_user_ids).to eq([])
    end
  end
  
  describe "user types" do
    # A destroyed organization keeps its membership links; the class-level checks (billing and
    # role) count only organizations that still exist.
    it "should not count memberships of a destroyed organization" do
      o = Organization.create(:settings => {'total_licenses' => 2, 'total_supervisor_licenses' => 2})
      live = Organization.create(:settings => {'total_licenses' => 2, 'total_supervisor_licenses' => 2})
      u = User.create
      s = User.create
      m = User.create
      u2 = User.create
      s2 = User.create
      m2 = User.create
      o.add_user(u.user_name, false, true)
      o.add_supervisor(s.user_name, false, true)
      o.add_manager(m.user_name, true)
      live.add_user(u2.user_name, false, true)
      live.add_supervisor(s2.user_name, false, true)
      live.add_manager(m2.user_name, true)
      expect([Organization.sponsored?(User.find(u.id)), Organization.managed?(User.find(u.id)), Organization.supervisor?(User.find(s.id)), Organization.supervisor?(User.find(s.id), true), Organization.manager?(User.find(m.id))]).to eq([true, true, true, true, true])

      o.reload.destroy

      expect([Organization.sponsored?(User.find(u.id)), Organization.managed?(User.find(u.id)), Organization.supervisor?(User.find(s.id)), Organization.supervisor?(User.find(s.id), true), Organization.manager?(User.find(m.id))]).to eq([false, false, false, false, false])
      expect([Organization.sponsored?(User.find(u2.id)), Organization.managed?(User.find(u2.id)), Organization.supervisor?(User.find(s2.id)), Organization.supervisor?(User.find(s2.id), true), Organization.manager?(User.find(m2.id))]).to eq([true, true, true, true, true])
    end

    it "should correctly identify sponsored_user?" do
      o = Organization.create(:settings => {:total_licenses => 1})
      u = User.create
      o.add_user(u.user_name, false, true)
      expect(o.reload.sponsored_user?(u.reload)).to eq(true)
    end
    
    it "should correctly identify manager?" do
      o = Organization.create
      u = User.create
      o.add_manager(u.user_name, true)
      expect(o.manager?(u)).to eq(true)
      expect(o.assistant?(u)).to eq(true)
    end
    
    it "should correctly identify assistant?" do
      o = Organization.create
      u = User.create
      o.add_manager(u.user_name, false)
      expect(o.manager?(u)).to eq(false)
      expect(o.assistant?(u)).to eq(true)
    end
    
    it "should correctly identify supervisor?" do
      o = Organization.create
      u = User.create
      o.add_supervisor(u.user_name, false)
      expect(o.supervisor?(u)).to eq(true)
      expect(o.pending_supervisor?(u)).to eq(false)
    end

    it "should correctly identify pending_supervisor?" do
      o = Organization.create
      u = User.create
      o.add_supervisor(u.user_name, true)
      expect(o.supervisor?(u)).to eq(true)
      expect(o.pending_supervisor?(u)).to eq(true)
    end
    
    it "should correctly identify managed_user?" do
      o = Organization.create
      u = User.create
      o.add_user(u.user_name, false, false)
      expect(o.managed_user?(u)).to eq(true)
    end
    
    it "should correctly identify pending_user?" do
      o = Organization.create
      u = User.create
      o.add_user(u.user_name, true, false)
      expect(o.pending_user?(u)).to eq(true)
    end
  end
  
  describe "managing users" do
    it "should correctly add a user" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      
      res = o.add_user(u.user_name, true)
      u.reload
      expect(!!res).to eq(true)
      expect(o.sponsored_user?(u)).to eq(true)
    end
    
    it "should error on adding a user that doesn't exist" do
      o = Organization.create
      expect{ o.add_user('bacon', false) }.to raise_error('invalid user, bacon')
    end
     
    it "should error on adding a user when there aren't any allotted" do
      o = Organization.create
      u = User.create
      expect{ o.add_user(u.user_name, false) }.to raise_error("no licenses available")
    end
    
    it "should remember how much time was left on the subscription" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create(:expires_at => Time.now + 100)
      expect(u.expires_at) == Time.now + 100
      o.add_user(u.user_name, false)
      u.reload
      expect(u.settings['subscription']['seconds_left']).to be > 90
      expect(u.settings['subscription']['seconds_left']).to be <= 100
    end
    
    it "should allow being a user in more than one org" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      o2 = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create(:expires_at => Time.now + 100)
      expect(u.expires_at) == Time.now + 100
      res = o.add_user(u.user_name, false)
      expect(!!res).to eq(true)
      u.reload
      expect(o.managed_user?(u)).to eq(true)
      expect(o2.managed_user?(u)).to eq(false)
      expect { o2.add_user(u.user_name, false) }.to_not raise_error #("already associated with a different organization")
      u.reload
      expect(o.managed_user?(u)).to eq(true)
      expect(o2.managed_user?(u)).to eq(true)
    end

    it "should notify the user when they are added by an org" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      
      expect(UserMailer).to receive(:schedule_delivery).with(:organization_assigned, u.global_id, o.global_id)
      res = o.add_user(u.user_name, true)
      u.reload
      expect(!!res).to eq(true)
      expect(o.sponsored_user?(u)).to eq(true)
    end
    
    it "should not error on adding a user that is managed by a different organization" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      o2 = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      o2.add_user(u.user_name, false, true)
      
      expect{ o.add_user(u.user_name, false) }.to_not raise_error #("already associated with a different organization")
      u.reload
      expect(o.managed_user?(u)).to eq(true)
      expect(o2.managed_user?(u)).to eq(true)
    end
    
    it "should correctly remove a user" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      
      res = o.add_user(u.user_name, false)
      u.reload
      expect(!!res).to eq(true)
      expect(o.sponsored_user?(u)).to eq(true)
      
      res = o.remove_user(u.user_name, birth_month: Time.now.utc.month, birth_year: Time.now.utc.year - 25)
      u.reload
      expect(res).to eq(true)
      expect(o.sponsored_user?(u)).to eq(false)
    end
    
    it "should update a user's expires_at when they are removed" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create(:expires_at => Time.now + 100, :settings => {'subscription' => {'org_sponsored' => true, 'seconds_left' => 3.weeks.to_i}})
      o.add_user(u.user_name, false, true)
      o.remove_user(u.user_name, birth_month: Time.now.utc.month, birth_year: Time.now.utc.year - 25)
      u.reload
      expect(u.settings['subscription_left']) == nil
      expect(u.expires_at).to be >= Time.now + (3.weeks.to_i - 10)
      expect(u.expires_at).to be <= Time.now + (3.weeks.to_i + 10)
    end
    
    it "should update a user's expires_at when they are re-added as unsponsored" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create(:expires_at => Time.now + 100, :settings => {'subscription' => {'org_sponsored' => true, 'seconds_left' => 3.weeks.to_i}})
      User.where(id: u.id).update_all(expires_at: Time.now + 100)
      o.add_user(u.user_name, false, true)
      u.reload

      expect(u.expires_at).to eq(nil)
      o.add_user(u.user_name, false, false)
      u.reload
      expect(u.settings['subscription_left']) == nil
      expect(u.expires_at).to be >= Time.now + (3.weeks.to_i - 10)
      expect(u.expires_at).to be <= Time.now + (3.weeks.to_i + 10)
    end

    it "should not update a user's non-sponsored expires_at when they are removed" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create(:expires_at => Time.now + 100, :settings => {'subscription' => {'org_sponsored' => false, 'seconds_left' => 3.weeks.to_i}})
      o.add_user(u.user_name, false, false)
      o.remove_user(u.user_name, birth_month: Time.now.utc.month, birth_year: Time.now.utc.year - 25)
      u.reload
      expect(u.settings['subscription_left']) == nil
      expect(u.expires_at).to be >= Time.now + 90
      expect(u.expires_at).to be <= Time.now + 110
    end
    
    it "should give the user a window of time when they are removed if they have no expires_at time left" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create(:expires_at => Time.now + 100, :settings => {'subscription' => {'org_sponsored' => true, 'seconds_left' => 5}})
      expect(u.expires_at).to be < 1.day.from_now
      o.add_user(u.user_name, false, true)
      o.remove_user(u.user_name, birth_month: Time.now.utc.month, birth_year: Time.now.utc.year - 25)
      u.reload
      expect(u.settings['subscription_left']) == nil
      expect(u.expires_at).to be >= Time.now + (2.weeks.to_i - 10)
      expect(u.expires_at).to be <= Time.now + (2.weeks.to_i + 10)
    end
    
    it "should notify a user when they are removed by an org" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      
      res = o.add_user(u.user_name, false)
      u.reload
      expect(!!res).to eq(true)
      expect(o.user?(u)).to eq(true)
      
      expect(UserMailer).to receive(:schedule_delivery).with(:organization_unassigned, u.global_id, o.global_id)
      res = o.remove_user(u.user_name, birth_month: Time.now.utc.month, birth_year: Time.now.utc.year - 25)
      Worker.process_queues
      u.reload
      expect(res).to eq(true)
      expect(o.user?(u)).to eq(false)
      RemoteAction.all.update_all(act_at: 5.seconds.ago)
      Uploader.remote_remove_batch
    end
    
    it "should error on removing a user that doesn't exist" do
      o = Organization.create
      expect{ o.remove_user('fred') }.to raise_error("invalid user, fred")
    end
    
    it "should not error on removing a user that is managed by a different organization" do
      o = Organization.create
      o2 = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      o2.add_user(u.user_name, false, true)
      u.reload
      expect(o.managed_user?(u)).to eq(false)
      expect(o2.managed_user?(u)).to eq(true)
      expect(UserLink.count).to eq(1)
      expect{ o.remove_user(u.user_name, birth_month: Time.now.utc.month, birth_year: Time.now.utc.year - 25) }.to_not raise_error #("already associated with a different organization")
      u.reload
      expect(UserLink.count).to eq(1)
      expect(o.managed_user?(u)).to eq(false)
      expect(o2.managed_user?(u)).to eq(true)
    end
    
    it "should remove from any units when removing" do
      o = Organization.create
      u1 = User.create
      u2 = User.create
      ou1 = OrganizationUnit.create(:organization => o)
      ou2 = OrganizationUnit.create(:organization => o)
      o.add_supervisor(u1.user_name, false)
      o.add_supervisor(u2.user_name, false)
      o.add_user(u1.user_name, false, false)
      o.add_user(u2.user_name, false, false)
      ou1.add_communicator(u1.user_name)
      ou1.add_supervisor(u1.user_name, false)
      ou2.add_communicator(u1.user_name)
      ou2.add_supervisor(u2.user_name, false)
      
      Worker.process_queues
      Worker.process_queues
      expect(u1.reload.supervisor_user_ids).to match_array([u1.global_id, u2.global_id])
      expect(u1.reload.supervised_user_ids).to eq([u1.global_id])
      expect(u2.reload.supervisor_user_ids).to eq([])
      expect(u2.reload.supervised_user_ids).to eq([u1.global_id])
      
      
      o.remove_supervisor(u2.user_name)
      
      Worker.process_queues
      Worker.process_queues

      expect(u1.reload.supervisor_user_ids).to eq([u1.global_id])
      expect(u1.reload.supervised_user_ids).to eq([u1.global_id])
      expect(u2.reload.supervisor_user_ids).to eq([])
      expect(u2.reload.supervised_user_ids).to eq([])
    end
  end
  
  describe "permissions" do
    it "should allow a manager to supervise org-linked users" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      u2 = User.create
      m = User.create
      
      expect(u.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true})
      expect(u2.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true})
      expect(m.permissions_for(u)).to eq({'user_id' => u.global_id, 'view_existence' => true})
      
      o.add_manager(m.user_name, true)
      u.reload
      m.reload
      expect(u.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true})
      expect(u2.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true})
      expect(m.permissions_for(u)).to eq({'user_id' => u.global_id, 'view_existence' => true})

      o.add_user(u.user_name, false)
      u.reload
      m.reload
      expect(u.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true, 'link_auth' => true, 'view_detailed' => true, 'view_word_map' => true, 'supervise' => true, 'model' => true, 'manage_supervision' => true, 'support_actions' => true, 'view_deleted_boards' => true, 'edit' => true, 'edit_boards' => true, 'set_goals' => true})
      expect(u2.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true})
      expect(m.permissions_for(u)).to eq({'user_id' => u.global_id, 'view_existence' => true})
    end
    
    it "should not allow a manager to supervise pending org-linked users" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      u2 = User.create
      m = User.create
      
      expect(u.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true})
      expect(u2.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true})
      expect(m.permissions_for(u)).to eq({'user_id' => u.global_id, 'view_existence' => true})
      
      o.add_manager(m.user_name, true)
      u.reload
      m.reload
      expect(u.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true})
      expect(u2.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true})
      expect(m.permissions_for(u)).to eq({'user_id' => u.global_id, 'view_existence' => true})

      o.add_user(u.user_name, true)
      u.reload
      m.reload
      expect(u.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true})
      expect(u2.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true})
      expect(m.permissions_for(u)).to eq({'user_id' => u.global_id, 'view_existence' => true})
    end
    
    it "should not allow an assistant to supervisor org-linked users" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      m = User.create
      
      expect(u.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true})
      expect(m.permissions_for(u)).to eq({'user_id' => u.global_id, 'view_existence' => true})
      
      o.add_manager(m.user_name, false)
      u.reload
      m.reload
      expect(u.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true})
      expect(m.permissions_for(u)).to eq({'user_id' => u.global_id, 'view_existence' => true})

      o.add_user(u.user_name, false)
      u.reload
      m.reload
      expect(u.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true})
      expect(m.permissions_for(u)).to eq({'user_id' => u.global_id, 'view_existence' => true})
    end
    
    it "should allow an admin to supervise any users" do
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      u = User.create
      u2 = User.create
      m = User.create
      
      o.add_manager(m.user_name, true)
      m.reload
      o.add_user(u2.user_name, false)
      u2.reload
      
      expect(u.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true, 'link_auth' => true, 'view_detailed' => true, 'view_word_map' => true, 'supervise' => true, 'model' => true, 'manage_supervision' => true, 'support_actions' => true, 'admin_support_actions' => true, 'view_deleted_boards' => true, 'edit' => true, 'set_goals' => true})
      expect(u2.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true, 'link_auth' => true, 'view_detailed' => true, 'view_word_map' => true, 'supervise' => true, 'model' => true, 'manage_supervision' => true, 'support_actions' => true, 'admin_support_actions' => true, 'view_deleted_boards' => true, 'edit' => true, 'edit_boards' => true, 'set_goals' => true})
    end
    
    it "should not allow an admin assistant to supervise users" do
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      u = User.create
      u2 = User.create
      m = User.create
      
      o.add_manager(m.user_name, false)
      m.reload
      o.add_user(u2.user_name, false)
      u2.reload
      
      expect(u.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true})
      expect(u2.permissions_for(m)).to eq({'user_id' => m.global_id, 'view_existence' => true})
    end
    
    it "should allow a manager to edit organization settings" do
      o = Organization.create
      m = User.create
      expect(o.permissions_for(m.reload)).to eq({'user_id' => m.global_id})

      o.add_manager(m.user_name, true)
      expect(o.permissions_for(m.reload)).to eq({'user_id' => m.global_id, 'view' => true, 'edit' => true, 'manage' => true})
    end
    
    it "should allow an assistant to edit organization settings" do
      o = Organization.create
      m = User.create
      expect(o.permissions_for(m)).to eq({'user_id' => m.global_id})

      o.add_manager(m.user_name, false)
      expect(o.permissions_for(m.reload)).to eq({'user_id' => m.global_id, 'view' => true, 'edit' => true})
    end
    
    it "should allow viewing for an organization that is set to public" do
      o = Organization.create
      expect(o.permissions_for(nil)).to eq({'user_id' => nil})
      
      o.settings['public'] = true
      o.updated_at = Time.now
      expect(o.permissions_for(nil)).to eq({'user_id' => nil, 'view' => true})
    end
    
    it "should allow supervisors to see the organization" do
      o = Organization.create
      s = User.create
      expect(o.permissions_for(s)).to eq({'user_id' => s.global_id})
      o.add_supervisor(s.user_name, false)
      Worker.process_queues
      expect(o.reload.supervisor?(s.reload)).to eq(true)
      expect(o.permissions_for(s)).to eq({'user_id' => s.global_id, 'view' => true})
    end
    
  end
  
  describe "manager_for?" do
    it "should not error on null values" do
      u = User.create
      expect(Organization.manager_for?(nil, nil)).to eq(false)
      expect(Organization.manager_for?(u, nil)).to eq(false)
      expect(Organization.manager_for?(nil, u)).to eq(false)
    end
    
    it "should return true for an org manager over the user's account" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      m = User.create
      o.add_user(u.user_name, false)
      o.add_manager(m.user_name, true)
      u.reload
      m.reload
      
      expect(Organization.manager_for?(m, u)).to eq(true)
      expect(Organization.manager_for?(u, m)).to eq(false)
    end
    
    it "should return false for an org assistant over the user's account" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      m = User.create
      o.add_user(u.user_name, false)
      o.add_manager(m.user_name, false)
      u.reload
      m.reload
      
      expect(Organization.manager_for?(m, u)).to eq(false)
      expect(Organization.manager_for?(u, m)).to eq(false)
    end
    
    it "should return false for an org manager over a different user's account" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      o2 = Organization.create
      u = User.create
      m = User.create
      o.add_user(u.user_name, false)
      o2.add_manager(m.user_name, true)
      u.reload
      m.reload
      
      expect(Organization.manager_for?(m, u)).to eq(false)
      expect(Organization.manager_for?(u, m)).to eq(false)
    end
    
    it "should return false for a user tied to no org" do
      o = Organization.create
      u = User.create
      m = User.create
      o.add_manager(m.user_name, true)
      u.reload
      m.reload
      
      expect(Organization.manager_for?(m, u)).to eq(false)
      expect(Organization.manager_for?(u, m)).to eq(false)
    end
    
    it "should return false for a manager tied to no org" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      m = User.create
      o.add_user(u.user_name, false)
      u.reload
      m.reload
      
      expect(Organization.manager_for?(m, u)).to eq(false)
      expect(Organization.manager_for?(u, m)).to eq(false)
    end
    
    it "should return true for an admin" do
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      u = User.create
      u2 = User.create
      m = User.create
      o.add_user(u.user_name, false)
      o.add_manager(m.user_name, true)
      u.reload
      m.reload
      
      expect(Organization.manager_for?(m, u)).to eq(true)
      expect(Organization.manager_for?(m, u2)).to eq(true)
      expect(Organization.manager_for?(u, m)).to eq(false)
      expect(Organization.manager_for?(u2, m)).to eq(false)
    end
    
    it "should return true for an upstream manager" do
      o1 = Organization.create(settings: {'total_licenses' => 1})
      o2 = Organization.create(settings: {'total_licenses' => 1}, parent_organization_id: o1.id)
      o3 = Organization.create(settings: {'total_licenses' => 1})
      u1 = User.create
      u2 = User.create
      u3 = User.create
      u4 = User.create
      o1.add_manager(u1.user_name, true)
      o1.add_user(u3.user_name, false)
      o2.add_user(u2.user_name, false)
      o3.add_user(u4.user_name, false)
      u1.reload
      u2.reload
      u3.reload
      u4.reload
      expect(Organization.manager_for?(u1, u2)).to eq(true)
      expect(Organization.manager_for?(u1, u3)).to eq(true)
      expect(Organization.manager_for?(u1, u4)).to eq(false)
    end
    
    it "should return true for multi-level upstream manager" do
      o1 = Organization.create(settings: {'total_licenses' => 1})
      o2 = Organization.create(settings: {'total_licenses' => 1}, parent_organization_id: o1.id)
      o3 = Organization.create(settings: {'total_licenses' => 1}, parent_organization_id: o2.id)
      u1 = User.create
      u2 = User.create
      u3 = User.create
      u4 = User.create
      o1.add_manager(u1.user_name, true)
      o1.add_user(u3.user_name, false)
      o2.add_user(u2.user_name, false)
      o3.add_user(u4.user_name, false)
      u1.reload
      u2.reload
      u3.reload
      u4.reload
      expect(Organization.manager_for?(u1, u2)).to eq(true)
      expect(Organization.manager_for?(u1, u3)).to eq(true)
      expect(Organization.manager_for?(u1, u4)).to eq(true)
    end

    # A destroyed organization keeps its membership links (no dependent: option), so the links
    # alone must not make anyone a manager over its former members.
    it "should return false once the organization is destroyed" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      o2 = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      m = User.create
      u2 = User.create
      m2 = User.create
      o.add_user(u.user_name, false)
      o.add_manager(m.user_name, true)
      o2.add_user(u2.user_name, false)
      o2.add_manager(m2.user_name, true)
      expect(User.find(u.id).allows?(User.find(m.id), 'supervise')).to eq(true)
      expect(User.find(u.id).allows?(User.find(m.id), 'edit_boards')).to eq(true)

      o.reload.destroy

      expect(Organization.manager_for?(User.find(m.id), User.find(u.id))).to eq(false)
      expect(User.find(m.id).supervisor_for?(User.find(u.id))).to eq(false)
      ['supervise', 'edit_boards', 'manage_supervision'].each do |permission|
        expect(User.find(u.id).allows?(User.find(m.id), permission)).to eq(false)
      end
      expect(Organization.manager_for?(User.find(m2.id), User.find(u2.id))).to eq(true)
      expect(User.find(u2.id).allows?(User.find(m2.id), 'supervise')).to eq(true)
    end

    it "should return false for a manager of a destroyed parent organization" do
      o1 = Organization.create(settings: {'total_licenses' => 1})
      o2 = Organization.create(settings: {'total_licenses' => 1}, parent_organization_id: o1.id)
      m = User.create
      u = User.create
      o1.add_manager(m.user_name, true)
      o2.add_user(u.user_name, false)
      expect(Organization.manager_for?(User.find(m.id), User.find(u.id))).to eq(true)

      o1.reload.destroy

      expect(Organization.manager_for?(User.find(m.id), User.find(u.id))).to eq(false)
    end
  end

  describe "permissions in a modeling (valet) session" do
    # A modeling sign-in carries the device's scopes and valet mode, as Device.check_token sets them.
    def as_valet(user)
      v = User.find(user.id)
      v.permission_scopes = ['full', 'modeling']
      v.assert_valet_mode!
      v
    end

    it "should not let an assistant edit the organization" do
      o = Organization.create
      m = User.create
      o.add_manager(m.user_name, false)
      m.reload
      expect(o.allows?(m, 'edit')).to eq(true)
      expect(o.allows?(as_valet(m), 'edit')).to eq(false)
    end

    it "should not let a manager edit or manage the organization" do
      o = Organization.create
      m = User.create
      o.add_manager(m.user_name, true)
      m.reload
      expect(o.allows?(m, 'edit')).to eq(true)
      expect(o.allows?(m, 'manage')).to eq(true)
      v = as_valet(m)
      expect(o.allows?(v, 'edit')).to eq(false)
      expect(o.allows?(v, 'manage')).to eq(false)
    end

    it "should not let an upstream manager edit or manage a child organization" do
      parent = Organization.create
      o = Organization.create(:parent_organization_id => parent.id)
      m = User.create
      parent.add_manager(m.user_name, true)
      m.reload
      expect(o.allows?(m, 'edit')).to eq(true)
      expect(o.allows?(m, 'manage')).to eq(true)
      v = as_valet(m)
      expect(o.allows?(v, 'edit')).to eq(false)
      expect(o.allows?(v, 'manage')).to eq(false)
    end

    it "should not let an admin organization manager edit, manage, delete or change licenses and subscriptions" do
      admin = Organization.create(:admin => true)
      o = Organization.create
      m = User.create
      admin.add_manager(m.user_name, true)
      m.reload
      ['edit', 'manage', 'update_licenses', 'manage_subscription', 'delete'].each do |action|
        expect(o.allows?(m, action)).to eq(true)
      end
      v = as_valet(m)
      ['edit', 'manage', 'update_licenses', 'manage_subscription', 'delete'].each do |action|
        expect(o.allows?(v, action)).to eq(false)
      end
    end
  end

  describe "permissions cache" do
    it "should invalidate the cache when a manager is added" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      u2 = User.create
      Organization.where(:id => o.id).update_all(:updated_at => 2.weeks.ago)
      expect(o.reload.updated_at).to be < 1.hour.ago
      o.add_user(u.user_name, false)
      expect(o.reload.updated_at).to be > 1.hour.ago
      Organization.where(:id => o.id).update_all(:updated_at => 2.weeks.ago)
      expect(o.reload.updated_at).to be < 1.hour.ago
      o.add_manager(u2.user_name)
      expect(o.reload.updated_at).to be > 1.hour.ago
    end
    
    it "should invalidate the cache when a manager is removed" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      u2 = User.create
      o.add_user(u.user_name, false)
      o.add_manager(u2.user_name)
      Organization.where(:id => o.id).update_all(:updated_at => 2.weeks.ago)
      expect(o.reload.updated_at).to be < 1.hour.ago
      o.remove_user(u.user_name, birth_month: Time.now.utc.month, birth_year: Time.now.utc.year - 25)
      expect(o.reload.updated_at).to be > 1.hour.ago
      Organization.where(:id => o.id).update_all(:updated_at => 2.weeks.ago)
      expect(o.reload.updated_at).to be < 1.hour.ago
      o.remove_manager(u2.user_name)
      expect(o.reload.updated_at).to be > 1.hour.ago
    end
  end
  
  describe "process" do
    it "should allow updating allotted_licenses" do
      o = Organization.create
      o.process({
        :allotted_licenses => 5
      }, {'updater' => User.create})
      expect(o.settings['total_licenses']).to eq(5)
    end
    
    it "should error gracefully if allotted_licenses is decreased to fewer than are already used" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      o.add_user(u.user_name, false, true)
      expect(o.reload.sponsored_users.count).to eq(1)
      res = o.process({:allotted_licenses => 0}, {'updater' => u})
      expect(res).to eq(false)
      expect(o.processing_errors).to eq(["too few licenses, remove some users first"])
    end
    
    it "should handle management actions without overwriting changes in a subsequent save" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      res = o.process({
        :management_action => "add_user-#{u.user_name}"
      }, {'updater' => User.create})
      expect(res).to eq(true)
      expect(o.users.length).to eq(1)
      u.reload
      expect(o.attached_users('user').length).to eq(1)
      expect(o.attached_users('approved_user').length).to eq(0)
      expect(o.attached_users('sponsored_user').length).to eq(1)
      links = UserLink.links_for(u)
      expect(links).to eq([{
        'user_id' => u.global_id,
        'record_code' => Webhook.get_record_code(o),
        'type' => 'org_user',
        'state' => {
          'sponsored' => true, 
          'pending' => true,
          'eval' => false,
          'added' => links[0]['state']['added']
        }
      }])
      expect(links[0]['state']['added']).to_not eq(nil)
    end

    # plus_extras = params[:management_action].match(/-plus_extras/)
    # action, key = params[:management_action].sub(/-plus_extras/, '').split(/-/, 2)
    # plus_error = nil
    # begin
    #   new_user = nil
    #   if action == 'add_user'
    #     @assignment_action = params[:assignment_action]
    #     new_user = self.add_user(key, true, true, false)
    #   elsif action == 'add_unsponsored_user' || action == 'add_external_user'
    #     @assignment_action = params[:assignment_action]
    #     new_user = self.add_user(key, true, false, false)
    #   elsif action == 'add_eval'
    #     new_user = self.add_user(key, true, true, true)
    #   elsif action == 'add_supervisor'
    #     self.add_supervisor(key, true)
    #   elsif action == 'add_premium_supervisor'
    #     self.add_supervisor(key, true, true)
    #   elsif action == 'add_assistant' || action == 'add_manager'
    #     self.add_manager(key, action == 'add_manager')
    #   elsif action == 'add_extras'
    #     self.add_extras_to_user(key)
    #   elsif action == 'remove_user'
    #     self.remove_user(key)
    #   elsif action == 'remove_supervisor'
    #     self.remove_supervisor(key)
    #   elsif action == 'remove_assistant' || action == 'remove_manager'
    #     self.remove_manager(key)
    #   elsif action == 'remove_extras'
    #     self.remove_extras_from_user(key)
    #   end

    #   if plus_extras
    #     begin
    #       self.reload.add_extras_to_user(key)
    #     rescue => e
    #       plus_error = e
    #     end
    #   end

    #   if @assignment_action && new_user
    #     # Organizations can define a default home board for their users
    #     if !new_user.settings['preferences']['home_board'] && !new_user.settings['external_device']
    #       type, key, symbols = @assignment_action.split(/:/)
    #       if type == 'copy_board' && (self.home_board_keys || []).include?(key)
    #         home_board = Board.find_by_path(key)
    #         new_user.process_home_board({'id' => home_board.global_id, 'copy' => true, 'symbol_library' => symbols}, {'updater' => home_board.user, 'org' => self, 'async' => true}) if home_board
    #       end
    #     elsif self.settings['default_home_board'] && !new_user.settings['preferences']['home_board'] && !new_user.settings['external_device']
    #       # TODO: legacy code that can be removed Jan 2023
    #       home_board = Board.find_by_path(self.settings['default_home_board']['id'])
    #       new_user.process_home_board({'id' => home_board.global_id}, {'updater' => home_board.user, 'async' => true}) if home_board
    #     end
    #   end

    it "should not allow setting a home board not in the org's list" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      u2 = User.create
      b = Board.create(user: u2)
      expect(o).to receive(:add_user).with(u.user_name, true, true, false).and_return(u)
      expect(u).to_not receive(:process_home_board)
      res = o.process({
        :management_action => "add_user-#{u.user_name}",
        :assignment_action => "copy_board:board_key:lessonpix"
      }, {'updater' => User.create})
      expect(res).to eq(true)
    end

    it "should pass assignment_action with management_action for adding users" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      u2 = User.create
      b = Board.create(user: u2)
      o.settings['default_home_boards'] = [{'id' => b.global_id, 'key' => b.key}]
      o.save
      expect(o).to receive(:add_user).with(u.user_name, true, true, false).and_return(u)
      expect(u).to_not receive(:process_home_board).with({'id' => b.global_id, 'copy' => true, 'symbol_library' => 'lessonpix'}, {'updater' => b.user, 'org' => o, 'async' => true})
      res = o.process({
        :management_action => "add_user-#{u.user_name}",
        :assignment_action => "copy_board:board_key:lessonpix"
      }, {'updater' => User.create})
      expect(res).to eq(true)
    end

    it "should add premium symbols after adding a user if specified" do
      o = Organization.create(:settings => {'total_licenses' => 1, 'total_extras' => 1})
      u = User.create
      u2 = User.create
      b = Board.create(user: u2)
      o.settings['default_home_boards'] = [{'id' => b.global_id, 'key' => b.key}]
      o.save
      res = o.process({
        :management_action => "add_user-plus_extras-#{u.user_name}",
        :assignment_action => "copy_board:board_key:lessonpix"
      }, {'updater' => User.create})
      expect(res).to eq(true)
    end

    it "should return extras-add error after adding user if it happens" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      u2 = User.create
      b = Board.create(user: u2)
      o.settings['default_home_boards'] = [{'id' => b.global_id, 'key' => b.key}]
      o.save
      res = o.process({
        :management_action => "add_user-plus_extras-#{u.user_name}",
        :assignment_action => "copy_board:board_key:lessonpix"
      }, {'updater' => User.create})
      expect(res).to eq(false)
      expect(o.processing_errors).to eq(["user management extras action failed: no extras available"])
    end

    it "should process premium supporters" do
      o = Organization.create(:settings => {'total_supervisor_licenses' => 1})
      u = User.create
      res = o.process({
        :management_action => "add_premium_supervisor-#{u.user_name}"
      }, {'updater' => User.create})
      expect(res).to eq(true)
      expect(o.users.length).to eq(0)
      expect(o.supervisors.length).to eq(1)
      u.reload
      expect(o.attached_users('user').length).to eq(0)
      expect(o.attached_users('approved_user').length).to eq(0)
      expect(o.attached_users('sponsored_user').length).to eq(0)
      expect(o.attached_users('supervisor').length).to eq(1)
      expect(o.attached_users('premium_supervisor').length).to eq(1)
      
      links = UserLink.links_for(u)
      expect(links).to eq([{
        'user_id' => u.global_id,
        'record_code' => Webhook.get_record_code(o),
        'type' => 'org_supervisor',
        'state' => {
          'premium' => true, 
          'pending' => true,
          'added' => links[0]['state']['added']
        }
      }])
      expect(links[0]['state']['added']).to_not eq(nil)
    end

    it "should allow setting a public home board" do
      u = User.create
      b = Board.create(user: u, public: true)
      o = Organization.create
      o.process({:home_board_key => b.key}, {updater: u})
      expect(o.settings['default_home_boards']).to eq([{'key' => b.key, 'id' => b.global_id}])
    end

    it "should accept a pasted board-detail URL as a home board key" do
      u = User.create
      b = Board.create(user: u, public: true)
      o = Organization.create
      url = "https://staging.lingolinq.com/#{u.user_name}/board-detail/#{b.key.split('/', 2)[1]}"
      o.process({:home_board_keys => [url]}, {updater: u})
      expect(o.settings['default_home_boards']).to eq([{'key' => b.key, 'id' => b.global_id}])
    end
    
    it "should not allow setting a private home board" do
      u = User.create
      b = Board.create(user: u)
      o = Organization.create
      o.process({:home_board_keys => [b.key]}, {updater: u})
      expect(o.settings['default_home_boards']).to eq(nil)
    end
    
    it "should allow setting a private home board if owned by a manager" do
      u = User.create
      b = Board.create(user: u)
      o = Organization.create
      o.add_manager(u.user_name, true)
      o.process({:home_board_keys => [b.key]}, {updater: u})
      expect(o.settings['default_home_boards']).to eq([{'key' => b.key, 'id' => b.global_id}])
    end
    
    it "should allow setting a private home board if owned by a supervisor" do
      u = User.create
      b = Board.create(user: u)
      o = Organization.create
      o.add_supervisor(u.user_name, false)
      o.process({:home_board_key => b.key}, {updater: u})
      expect(o.settings['default_home_boards']).to eq([{'key' => b.key, 'id' => b.global_id}])
    end

    # Members see a private home board through the shared-board list cached on each member, whose
    # stamp a change to the org's settings does not move (sharing.rb all_shared_board_ids_for).
    it "drops members' access to a private home board after one refresh once it is removed" do
      u = User.create
      b = Board.create(user: u)
      m = User.create
      o = Organization.create
      o.add_manager(u.user_name, true)
      o.add_user(m.user_name, false, false)
      o.reload.process({:home_board_keys => [b.key]}, {updater: u})
      Worker.process_queues
      RemoteAction.process_all
      Worker.process_queues
      expect(User.find(m.id).private_viewable_board_ids).to include(b.global_id)
      expect(Board.all_shared_board_ids_for(User.find(m.id))).to include(b.global_id)

      o.reload.process({:home_board_keys => []}, {updater: u})
      expect(o.settings['default_home_boards']).to eq(nil)
      Worker.process_queues
      expect(RemoteAction.where(path: m.global_id, action: 'update_available_boards').count).to eq(1)
      RemoteAction.process_all
      Worker.process_queues

      expect(User.find(m.id).private_viewable_board_ids).not_to include(b.global_id)
    end

    # Destroying an org leaves its user_links in place (no dependent: option, organization.rb:11)
    # and attached_orgs skips the missing org, so only a refresh drops its home boards.
    it "drops members' access to its private home board after the organization is destroyed" do
      u = User.create
      b = Board.create(user: u)
      m = User.create
      o = Organization.create
      o.settings['default_home_boards'] = [{'id' => b.global_id, 'key' => b.key}]
      o.save
      o.add_user(m.user_name, false, false)
      Worker.process_queues
      expect(User.find(m.id).private_viewable_board_ids).to include(b.global_id)

      o.reload.destroy
      Worker.process_queues

      expect(User.find(m.id).private_viewable_board_ids).not_to include(b.global_id)
    end

    # The destroy itself only records the refreshes (one outbox row per member) and queues one
    # slow job; the per-member work happens in that job, never inside the destroy.
    it "queues one cleanup job instead of a refresh per member when the organization is destroyed" do
      o = Organization.create
      members = 3.times.map { User.create }
      members.each { |m| o.add_user(m.user_name, false, false) }
      Worker.process_queues
      Worker.flush_queues

      o.reload.destroy

      jobs = Worker.scheduled_actions('slow') + Worker.scheduled_actions('default')
      methods = jobs.map { |j| j['args'][1] == 'perform_action' ? j['args'][2]['method'] : j['args'][1] }
      expect(methods).to eq(['clean_up_destroyed'])
      members.each do |m|
        expect(RemoteAction.where(path: m.global_id, action: 'update_available_boards').where('act_at <= ?', Time.now).count).to eq(1)
      end

      # these refreshes remove access, so the cleanup and the refreshes it queues use the
      # default queue, not the slow one (owner decision)
      expect(Worker.scheduled_actions('slow')).to eq([])
      job = Worker.scheduled_actions('default')[0]
      Worker.flush_queues
      Organization.perform_action(job['args'][2])
      refreshes = Worker.scheduled_actions('default').select{|j| j['args'][2]['method'] == 'update_available_boards' }
      expect(refreshes.map{|j| j['args'][2]['id'] }.sort).to eq(members.map(&:id).sort)
      expect(Worker.scheduled_actions('slow')).to eq([])
    end

    # A room (organization unit) links each of its supervisors to each of its communicators
    # (organization_unit.rb assert_supervision). Units and those links outlive the destroy, and the
    # supervision link alone gives the supervisor the communicator's private boards (board_caching.rb
    # supervisees), so the cleanup must unlink them.
    describe "supervision links when the organization is destroyed" do
      # A room supervisor and a communicator, both in the room; the room links them on its jobs.
      def room_with_members
        o = Organization.create
        ou = OrganizationUnit.create(:organization => o)
        sup = User.create
        comm = User.create
        o.add_supervisor(sup.user_name, false)
        o.add_user(comm.user_name, false, false)
        [o, ou, sup, comm]
      end

      def supervision_link(sup, comm)
        UserLink.where(user_id: comm.id, record_code: Webhook.get_record_code(sup)).detect{|l| l.data['type'] == 'supervisor' }
      end

      # The cleanup job is the only thing that takes rooms off supervision links, so a lost job
      # must be retried from a durable row, like the refresh outbox (supervising.rb).
      it "retries the room cleanup from its outbox row when the job is lost" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        expect(supervision_link(sup, comm)).not_to eq(nil)

        o.reload.destroy
        expect(RemoteAction.where(action: 'clean_up_destroyed_org', path: o.id.to_s).count).to eq(1)
        Worker.flush_queues
        expect(supervision_link(sup, comm)).not_to eq(nil)

        Worker.process_queues
        Worker.process_queues

        expect(supervision_link(sup, comm)).to eq(nil)
        expect(RemoteAction.where(action: 'clean_up_destroyed_org').count).to eq(0)
      end

      # The hourly batch (Uploader.remote_remove_batch) deletes each row it processes, so the
      # cleanup row has to outlive a processing whose job is then lost, until the job finishes.
      it "keeps the cleanup row through the hourly batch until the cleanup job completes" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        o.reload.destroy
        Worker.flush_queues
        row = RemoteAction.where(action: 'clean_up_destroyed_org', path: o.id.to_s)
        row.update_all(act_at: 1.minute.ago)

        Uploader.remote_remove_batch
        expect(row.count).to eq(1)
        Worker.flush_queues
        row.update_all(act_at: 1.minute.ago)
        Uploader.remote_remove_batch
        expect(row.count).to eq(1)
        Worker.process_queues

        expect(row.count).to eq(0)
        expect(supervision_link(sup, comm)).to eq(nil)
      end

      it "does not link room members from a queued room job once the organization is gone" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.flush_queues
        o.reload.destroy
        Worker.flush_queues
        RemoteAction.delete_all

        OrganizationUnit.find(ou.id).assert_supervision('user_id' => comm.global_id, 'add_communicator' => comm.user_name)

        expect(supervision_link(sup, comm)).to eq(nil)
      end

      # A member taken out of a room leaves the room's links at once, and the job that unlinks the
      # pair runs later; when the organization is destroyed in between, the cleanup (which reads
      # the rooms' current members) no longer sees the pair, so the queued job must remove it.
      it "removes the room supervision of a supervisor taken out of a room just before the organization is destroyed" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name, true)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        expect(supervision_link(sup, comm)).not_to eq(nil)

        OrganizationUnit.find(ou.id).remove_supervisor(sup.user_name)
        o.reload.destroy
        Worker.process_queues
        Worker.process_queues

        expect(supervision_link(sup, comm)).to eq(nil)
        expect(User.find(sup.id).supervisor_for?(User.find(comm.id))).to eq(false)
      end

      it "removes the room supervision of a communicator taken out of a room just before the organization is destroyed" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        expect(supervision_link(sup, comm)).not_to eq(nil)

        OrganizationUnit.find(ou.id).remove_communicator(comm.user_name)
        o.reload.destroy
        Worker.process_queues
        Worker.process_queues

        expect(supervision_link(sup, comm)).to eq(nil)
        expect(User.find(sup.id).supervisor_for?(User.find(comm.id))).to eq(false)
      end

      it "keeps a direct link, without the room, for a member taken out of a room just before the organization is destroyed" do
        o, ou, sup, comm = room_with_members
        User.link_supervisor_to_user(User.find(sup.id), User.find(comm.id))
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        expect(supervision_link(sup, comm).data['state']['organization_unit_ids']).to eq([ou.global_id])

        OrganizationUnit.find(ou.id).remove_supervisor(sup.user_name)
        o.reload.destroy
        Worker.process_queues
        Worker.process_queues

        link = supervision_link(sup, comm)
        expect(link).not_to eq(nil)
        expect(link.data['state']['organization_unit_ids']).to eq([])
        expect(User.find(comm.id).supervisor_user_ids).to include(sup.global_id)
      end

      it "keeps a link that existed directly before the room added it, without the room" do
        o, ou, sup, comm = room_with_members
        User.link_supervisor_to_user(User.find(sup.id), User.find(comm.id))
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        expect(supervision_link(sup, comm).data['state']['organization_unit_ids']).to eq([ou.global_id])

        o.reload.destroy
        Worker.process_queues
        Worker.process_queues

        link = supervision_link(sup, comm)
        expect(link).not_to eq(nil)
        expect(link.data['state']['organization_unit_ids']).to eq([])
        expect(User.find(comm.id).supervisor_user_ids).to include(sup.global_id)
      end

      # Links made before origins were recorded have origin nil. Owner decision: such a link that
      # lists the destroyed district's rooms was made by those rooms when its supervisor was
      # district staff (room supervisors must be org supervisors, organization_unit.rb
      # add_supervisor) and the link is not older than that membership; it is removed. Otherwise
      # (never staff, or the link predates the membership) it is kept without the rooms.
      def legacy_link!(sup, comm)
        legacy = supervision_link(sup, comm)
        legacy.data.delete('origin')
        legacy.save!
        legacy
      end

      it "removes a legacy room-made link of district staff, and the boards it gave" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        b = Board.create(:user => User.find(comm.id))
        Worker.process_queues
        legacy_link!(sup, comm)
        User.find(comm.id).update_available_boards
        User.find(sup.id).update_available_boards
        expect(User.find(sup.id).private_viewable_board_ids).to include(b.global_id)

        o.reload.destroy
        Worker.process_queues
        Worker.process_queues

        expect(supervision_link(sup, comm)).to eq(nil)
        expect(User.find(sup.id).private_viewable_board_ids).not_to include(b.global_id)
      end

      # A legacy link judged room-made by one district but kept because another district's room
      # still lists it is recorded as room-made, so the second district's deletion removes it
      # (that district's membership alone postdates the link).
      it "removes a legacy room-made link once both districts listing it are destroyed" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        link = legacy_link!(sup, comm)
        UserLink.where(id: link.id).update_all(created_at: 2.hours.ago)
        UserLink.where(user_id: sup.id, record_code: Webhook.get_record_code(o)).update_all(created_at: 3.hours.ago)
        o2 = Organization.create
        ou2 = OrganizationUnit.create(:organization => o2)
        o2.add_supervisor(sup.user_name, false)
        o2.add_user(comm.user_name, false, false)
        ou2.add_supervisor(sup.user_name)
        ou2.add_communicator(comm.user_name)
        Worker.process_queues
        expect(supervision_link(sup, comm).data['origin']).to eq(nil)
        expect(supervision_link(sup, comm).data['state']['organization_unit_ids']).to eq([ou.global_id, ou2.global_id])

        o.reload.destroy
        Worker.process_queues
        Worker.process_queues
        expect(supervision_link(sup, comm).data['state']['organization_unit_ids']).to eq([ou2.global_id])
        expect(supervision_link(sup, comm).data['origin']).to eq('room')

        o2.reload.destroy
        Worker.process_queues
        Worker.process_queues
        expect(supervision_link(sup, comm)).to eq(nil)
      end

      # The membership links are not removed by the destroy (no dependent: option), so the job can
      # still read them when the captured copy on the cleanup row is missing.
      it "reads the district staff from the membership links when the cleanup row has no copy" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        legacy_link!(sup, comm)

        o.reload.destroy
        RemoteAction.where(action: 'clean_up_destroyed_org').update_all(extra: nil)
        expect(UserLink.where(user_id: sup.id, record_code: Webhook.get_record_code(o)).map{|l| l.data['type'] }).to include('org_supervisor')
        Worker.process_queues
        Worker.process_queues

        expect(supervision_link(sup, comm)).to eq(nil)
      end

      # Family-consented access (SupervisorRelationship approved through the consent flow) is not
      # the district's to remove: a district-staff parent keeps a consented link.
      # Each removal is recorded (ids and permission flags only) so a wrongful one can be found and
      # restored.
      it "records an audit event without personal data for each supervision link it removes" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name, true)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        link_id = supervision_link(sup, comm).id
        before = AuditEvent.pluck(:id)
        admin = User.create
        prior = PaperTrail.request.whodunnit
        begin
          # as the organizations controller sets it for the request that deletes the district
          PaperTrail.request.whodunnit = "user:#{admin.global_id}.organizations.destroy"
          o.reload.destroy
        ensure
          PaperTrail.request.whodunnit = prior
        end
        Worker.process_queues
        Worker.process_queues

        events = AuditEvent.where.not(id: before).select{|e| e.data['type'] == 'supervision_link_removed' }
        expect(events.length).to eq(1)
        data = events[0].data
        expect(events[0].user_key).to eq('system')
        expect(data).to eq({
          'type' => 'supervision_link_removed',
          'reason' => 'organization_deleted',
          'organization_id' => o.global_id,
          'supervisor_id' => sup.global_id,
          'supervisee_id' => comm.global_id,
          'user_link_id' => link_id,
          'origin' => 'room',
          'edit_permission' => true,
          'modeling_only' => false,
          'organization_unit_ids' => [ou.global_id],
          'deleted_by' => admin.global_id
        })
        text = data.to_json
        [sup, comm].each do |u|
          expect(text).not_to include(u.user_name)
          expect(text).not_to include(u.settings['email'].to_s) if u.settings['email'].present?
        end
      end

      it "records no removal when the unlink fails" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        before = AuditEvent.pluck(:id)
        o.reload.destroy
        allow(User).to receive(:unlink_supervisor_from_user).and_raise(ActiveRecord::StatementInvalid.new('unlink failed'))

        expect { Organization.clean_up_destroyed(o.id) }.to raise_error(ActiveRecord::StatementInvalid)

        expect(AuditEvent.where.not(id: before).select{|e| e.data['type'] == 'supervision_link_removed' }).to eq([])
        expect(supervision_link(sup, comm)).not_to eq(nil)
      end

      # The removal and its record are one transaction: a removal whose audit insert failed was
      # committed with no record, and the cleanup row was deleted, so nothing retried it.
      it "keeps the link and the cleanup row when the removal's audit event cannot be written" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        o.reload.destroy
        Worker.flush_queues
        expect(RemoteAction.where(action: 'clean_up_destroyed_org', path: o.id.to_s).count).to eq(1)
        allow(Rails.logger).to receive(:error)
        allow_any_instance_of(AuditEvent).to receive(:save!).and_raise(ActiveRecord::StatementInvalid.new('audit insert failed'))

        expect { Organization.clean_up_destroyed(o.id) }.to raise_error(ActiveRecord::StatementInvalid)

        expect(supervision_link(sup, comm)).not_to eq(nil)
        expect(RemoteAction.where(action: 'clean_up_destroyed_org', path: o.id.to_s).count).to eq(1)
      end

      # One pair that cannot be stripped must not hold back the others: they are stripped, the
      # failure is logged by ids, and the row (and the rooms' links) stay for the retry.
      it "strips the other pairs when one pair fails, and keeps the cleanup row" do
        o, ou, sup, comm = room_with_members
        sup2 = User.create
        o.add_supervisor(sup2.user_name, false)
        ou.add_supervisor(sup.user_name)
        ou.add_supervisor(sup2.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        o.reload.destroy
        Worker.flush_queues
        logged = []
        allow(Rails.logger).to receive(:error){|msg| logged << msg }
        allow(User).to receive(:strip_rooms_from_supervision).and_wrap_original do |orig, s, *args, **kw|
          raise ActiveRecord::StatementInvalid.new('strip failed') if s.id == sup.id
          orig.call(s, *args, **kw)
        end

        expect { Organization.clean_up_destroyed(o.id) }.to raise_error(ActiveRecord::StatementInvalid)

        expect(supervision_link(sup, comm)).not_to eq(nil)
        expect(supervision_link(sup2, comm)).to eq(nil)
        expect(RemoteAction.where(action: 'clean_up_destroyed_org', path: o.id.to_s).count).to eq(1)
        expect(UserLink.where(record_code: Webhook.get_record_code(ou)).count).to eq(3)
        expect(logged.join("\n")).to include(sup.global_id)
        expect(logged.join("\n")).not_to include(sup.user_name)

        allow(User).to receive(:strip_rooms_from_supervision).and_call_original
        Organization.clean_up_destroyed(o.id)
        expect(supervision_link(sup, comm)).to eq(nil)
        expect(RemoteAction.where(action: 'clean_up_destroyed_org', path: o.id.to_s).count).to eq(0)
      end

      # Consents are created through the real flow (SupervisorConsentService#request_access), then
      # marked approved without re-linking, as consents approved before origins were recorded are.
      def consent_through_request_access(sup, comm, organization_id: nil)
        allow(SupervisorMailer).to receive(:schedule_delivery)
        SupervisorConsentService.new.request_access(supervisor: User.find(sup.id), lookup_key: comm.user_name, organization_id: organization_id)
        rel = SupervisorRelationship.where(supervisor_user_id: sup.id, communicator_user_id: comm.id).last
        rel.update_columns(status: 'approved')
        rel
      end

      it "keeps a legacy link with an approved consent scoped to another organization, without the room" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        legacy_link!(sup, comm)
        other = Organization.create
        other.add_supervisor(sup.user_name, false)
        expect(consent_through_request_access(sup, comm, organization_id: other.global_id).organization_id).to eq(other.id)

        o.reload.destroy
        Worker.process_queues
        Worker.process_queues

        link = supervision_link(sup, comm)
        expect(link).not_to eq(nil)
        expect(link.data['state']['organization_unit_ids']).to eq([])
      end

      it "keeps a legacy link with an approved unscoped consent, without the room" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        legacy_link!(sup, comm)
        SupervisorRelationship.create!(supervisor_user_id: sup.id, communicator_user_id: comm.id, status: 'approved', organization_id: nil)

        o.reload.destroy
        Worker.process_queues
        Worker.process_queues

        expect(supervision_link(sup, comm)).not_to eq(nil)
      end

      it "still removes a legacy room link when the only approved consent is scoped to the district" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        legacy_link!(sup, comm)
        # request_access scopes it to the organization both users share: this district
        expect(consent_through_request_access(sup, comm).organization_id).to eq(o.id)
        SupervisorRelationship.create!(supervisor_user_id: sup.id, communicator_user_id: comm.id, status: 'revoked', organization_id: nil)

        o.reload.destroy
        Worker.process_queues
        Worker.process_queues

        expect(supervision_link(sup, comm)).to eq(nil)
      end

      # Rows written before the writer fix hold the global id as Rails cast it ("1_123" -> 1123).
      it "still removes a legacy room link when the district's consent row holds the cast global id" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        legacy_link!(sup, comm)
        rel = consent_through_request_access(sup, comm)
        rel.update_columns(organization_id: ActiveModel::Type::Integer.new.cast(o.global_id))
        expect(rel.reload.organization_id).not_to eq(o.id)

        o.reload.destroy
        Worker.process_queues
        Worker.process_queues

        expect(supervision_link(sup, comm)).to eq(nil)
      end

      # Only a link that lists one of the deleted district's rooms is the district's to remove.
      it "keeps a legacy link of district staff that lists none of the district's rooms" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        legacy = legacy_link!(sup, comm)
        legacy.data['state']['organization_unit_ids'] = []
        legacy.save!

        o.reload.destroy
        Worker.process_queues
        Worker.process_queues

        expect(supervision_link(sup, comm)).not_to eq(nil)
      end

      def membership_links(sup, o)
        UserLink.where(user_id: sup.id, record_code: Webhook.get_record_code(o))
      end

      def legacy_room_link_of_staff
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        [o, sup, comm, legacy_link!(sup, comm)]
      end

      def destroy_and_clean_up(o)
        o.reload.destroy
        Worker.process_queues
        Worker.process_queues
      end

      # Only the copy captured on the cleanup row at the destroy can decide here.
      # The capture runs inside the destroy's transaction; it reads only the staff's membership
      # links (ids from the cached links attached_users already uses), not every student's link.
      it "captures the staff by reading only their membership links" do
        o, sup, comm, legacy = legacy_room_link_of_staff
        students = 3.times.map { User.create }
        students.each { |st| o.add_user(st.user_name, false, false) }
        sql = []
        record = ->(*, payload) { sql << payload[:sql] if payload[:sql] =~ /FROM "user_links"/ && payload[:sql] =~ /record_code/ }
        org = o.reload
        UserLink.links_for(org) # cached, as attached_users finds it; leaves only the capture's own reads
        ActiveSupport::Notifications.subscribed(record, 'sql.active_record') { org.destroy }

        expect(sql).not_to be_empty
        expect(sql.all? { |q| q =~ /"user_links"\."user_id"/ }).to eq(true)
        captured = JSON.parse(RemoteAction.where(action: 'clean_up_destroyed_org', path: o.id.to_s).first.extra)
        expect(captured['staff'].keys).to eq([sup.id.to_s])
      end

      it "uses the staff captured at the destroy when the membership links are gone" do
        o, sup, comm, legacy = legacy_room_link_of_staff
        o.reload.destroy
        membership_links(sup, o).delete_all
        Worker.process_queues
        Worker.process_queues

        expect(supervision_link(sup, comm)).to eq(nil)
      end

      # A cleanup row written before the actor was recorded holds the staff map alone.
      it "reads a cleanup row that holds only the staff map" do
        o, sup, comm, legacy = legacy_room_link_of_staff
        o.reload.destroy
        row = RemoteAction.where(action: 'clean_up_destroyed_org', path: o.id.to_s)
        row.update_all(extra: JSON.parse(row.first.extra)['staff'].to_json)
        membership_links(sup, o).delete_all
        Worker.process_queues
        Worker.process_queues

        expect(supervision_link(sup, comm)).to eq(nil)
      end

      it "counts a manager-only membership as district staff" do
        o, sup, comm, legacy = legacy_room_link_of_staff
        membership_links(sup, o).delete_all
        UserLink.generate(User.find(sup.id), o, 'org_manager').save!
        UserLink.where(id: legacy.id).update_all(created_at: 1.minute.from_now)

        destroy_and_clean_up(o)

        expect(supervision_link(sup, comm)).to eq(nil)
      end

      it "measures from the earliest of two memberships" do
        o, sup, comm, legacy = legacy_room_link_of_staff
        UserLink.generate(User.find(sup.id), o, 'org_manager').save!
        manager = membership_links(sup, o).detect{|l| l.data['type'] == 'org_manager' }
        supervisor = membership_links(sup, o).detect{|l| l.data['type'] == 'org_supervisor' }
        UserLink.where(id: manager.id).update_all(created_at: 2.days.ago)
        UserLink.where(id: legacy.id).update_all(created_at: 36.hours.ago)
        UserLink.where(id: supervisor.id).update_all(created_at: 1.day.ago)

        destroy_and_clean_up(o)

        expect(supervision_link(sup, comm)).to eq(nil)
      end

      describe "the 5-second allowance" do
        def link_made_seconds_before_membership(seconds)
          o, sup, comm, legacy = legacy_room_link_of_staff
          membership = membership_links(sup, o).detect{|l| l.data['type'] == 'org_supervisor' }
          joined = Time.at(1_800_000_000, 250_000, :usec)
          UserLink.where(id: membership.id).update_all(created_at: joined)
          UserLink.where(id: legacy.id).update_all(created_at: joined - seconds)
          destroy_and_clean_up(o)
          supervision_link(sup, comm)
        end

        it "treats a link made 5 seconds before the membership as room-made" do
          expect(link_made_seconds_before_membership(5)).to eq(nil)
        end

        it "keeps a link made 6 seconds before the membership" do
          expect(link_made_seconds_before_membership(6)).not_to eq(nil)
        end
      end

      it "keeps a legacy link whose supervisor was not district staff at the deletion, without the room" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        legacy_link!(sup, comm)
        # e.g. a parent: no org_supervisor or org_manager link with this district
        UserLink.remove(User.find(sup.id), o, 'org_supervisor')

        o.reload.destroy
        Worker.process_queues
        Worker.process_queues

        link = supervision_link(sup, comm)
        expect(link).not_to eq(nil)
        expect(link.data['state']['organization_unit_ids']).to eq([])
      end

      it "keeps a legacy link made before its supervisor joined the district, without the room" do
        o, ou, sup, comm = room_with_members
        ou.add_supervisor(sup.user_name)
        ou.add_communicator(comm.user_name)
        Worker.process_queues
        legacy = legacy_link!(sup, comm)
        UserLink.where(id: legacy.id).update_all(created_at: 2.days.ago)
        membership = UserLink.where(user_id: sup.id, record_code: Webhook.get_record_code(o)).detect{|l| l.data['type'] == 'org_supervisor' }
        UserLink.where(id: membership.id).update_all(created_at: 1.day.ago)

        o.reload.destroy
        Worker.process_queues
        Worker.process_queues

        link = supervision_link(sup, comm)
        expect(link).not_to eq(nil)
        expect(link.data['state']['organization_unit_ids']).to eq([])
      end
    end

    it "removes room supervision, and the boards it gave, when the organization is destroyed" do
      o = Organization.create
      ou = OrganizationUnit.create(:organization => o)
      sup = User.create
      comm = User.create
      o.add_supervisor(sup.user_name, false)
      o.add_user(comm.user_name, false, false)
      expect(ou.add_supervisor(sup.user_name)).to eq(true)
      expect(ou.add_communicator(comm.user_name)).to eq(true)
      b = Board.create(:user => User.find(comm.id))
      Worker.process_queues
      Worker.process_queues
      User.find(comm.id).update_available_boards
      User.find(sup.id).update_available_boards
      expect(User.find(comm.id).supervisor_user_ids).to include(sup.global_id)
      expect(User.find(sup.id).private_viewable_board_ids).to include(b.global_id)

      o.reload.destroy
      Worker.process_queues
      Worker.process_queues

      expect(User.find(comm.id).supervisor_user_ids).not_to include(sup.global_id)
      expect(User.find(sup.id).private_viewable_board_ids).not_to include(b.global_id)
    end

    it "should parse hosting settings" do
      u = User.create
      o = Organization.create
      o.add_manager(u.user_name, true)
      o.process({
        :host_settings => {
          'a' => 1,
          'logo_url' => 'https://www.example.com/logo.png',
          'admin_email' => '',
          'twitter_handle' => '@lingolinq'
        }
      }, {'updater' => u})
      expect(o.settings['host_settings']).to eq({'css' => nil, 'app_name' => 'LingoLinq', 'company_name' => 'LingoLinq', 'logo_url' => 'https://www.example.com/logo.png', 'twitter_handle' => 'lingolinq'})
      o.process({
        :host_settings => {
          'b' => 1,
          'logo_url' => '',
          'admin_email' => 'admin@example.com'
        }
      }, {'updater' => u})
      expect(o.settings['host_settings']).to eq({'css' => nil, 'app_name' => 'LingoLinq', 'company_name' => 'LingoLinq', 'admin_email' => 'admin@example.com', 'twitter_handle' => 'lingolinq'})
    end

    it "should log an event when updating extras count" do
      u = User.create
      o = Organization.create
      o.add_manager(u.user_name, true)
      o.process({
        'allotted_extras' => 7
      }, {'updater' => u})
      expect(o.settings['total_extras']).to eq(7)
      expect(o.settings['purchase_events'].length).to eq(1)
      expect(o.settings['purchase_events'][0]['type']).to eq('update_extras_count')
    end

    it "should allow adding extras to a user" do
      u = User.create
      u.settings['extras_disabled'] = true
      u.save
      expect(u.reload.subscription_hash['extras_enabled']).to eq(nil)
      o = Organization.create
      o.settings['total_extras'] = 10
      o.add_manager(u.user_name, true)
      o.process({
        'management_action' => "add_extras-#{u.user_name}"
      }, 'updater' => u)
      u.reload
      expect(u.reload.subscription_hash['extras_enabled']).to eq(true)
    end

    it "should allow removing extras from a user" do
      u = User.create
      o = Organization.create
      o.settings['total_extras'] = 10
      o.add_supervisor(u.user_name, false)
      o.process({
        'management_action' => "add_extras-#{u.user_name}"
      }, 'updater' => u)
      u.reload
      expect(u.settings['subscription']).to_not eq(true)
      expect(u.settings['subscription']['extras']).to_not eq(nil)
      expect(u.settings['subscription']['extras']['enabled']).to eq(true)
      expect(u.settings['subscription']['extras']['source']).to eq('org_added')
      expect(u.settings['subscription']['extras']['org_id']).to eq(o.global_id)
      o.reload
      o.process({
        'management_action' => "remove_extras-#{u.user_name}"
      }, 'updater' => u)
      expect(u.reload.settings['subscription']['extras']['enabled']).to eq(false)
    end

    it "should set profile preferences" do
      u = User.create
      o = Organization.create
      o.add_supervisor(u.user_name, false)
      o.process({
        'communicator_profile_id' => 'cole',
        'communicator_profile_frequency' => 3,
        'supervisor_profile_id' => 'default',
        'supervisor_profile_frequency' => 500,
      }, 'updater' => u)

      expect(o.settings['communicator_profile']).to eq({
        'profile_id' => 'cole',
        'frequency' => 7889238.0,
        'template_id' => nil
      })
      expect(o.settings['supervisor_profile']).to eq({
        'profile_id' => 'default',
        'frequency' => 500,
      })
      o.process({
        'communicator_profile_id' => 'whatever',
        'communicator_profile_frequency' => 3,
        'supervisor_profile_id' => 'none',
        'supervisor_profile_frequency' => 500,
      }, 'updater' => u)
      expect(o.processing_errors).to eq(["communicator_profile_id is not valid"])
      o = Organization.find(o.id)
      o.process({
        'communicator_profile_id' => 'none',
        'communicator_profile_frequency' => 3,
        'supervisor_profile_id' => 'none',
        'supervisor_profile_frequency' => 500,
      }, 'updater' => u)
      expect(o.processing_errors).to eq([])
      expect(o.settings['communicator_profile']).to eq(nil)
      expect(o.settings['supervisor_profile']).to eq(nil)
    end   
    
    it "should not allow setting profile_id to a private template that isn't attached to the org" do
      u = User.create
      o = Organization.create
      pt = ProfileTemplate.create
      o.add_supervisor(u.user_name, false)
      o.process({
        'communicator_profile_id' => pt.global_id,
        'communicator_profile_frequency' => 3,
        'supervisor_profile_id' => 'default',
        'supervisor_profile_frequency' => 500,
      }, 'updater' => u)
      expect(o.processing_errors).to eq(["communicator_profile_id not authorized for this organization"])
    end

    it "should allow setting profile_id to a private template attached to the org" do
      u = User.create
      o = Organization.create
      pt = ProfileTemplate.create(organization: o)
      o.add_supervisor(u.user_name, false)
      o.process({
        'communicator_profile_id' => pt.global_id,
        'communicator_profile_frequency' => 3,
        'supervisor_profile_id' => 'default',
        'supervisor_profile_frequency' => 500,
      }, 'updater' => u)
      expect(o.processing_errors).to eq([])
      expect(o.settings['communicator_profile']).to eq({
        'frequency' => 7889238.0,
        'profile_id' => pt.global_id,
        'template_id' => pt.global_id
      })
    end

    it "should schedule :assert_profile only when changes are made" do
      u = User.create
      o = Organization.create
      pt = ProfileTemplate.create(organization: o)
      o.add_supervisor(u.user_name, false)
      expect(o).to receive(:schedule).with(:assert_profile, 'communicator_profile')
      expect(o).to receive(:schedule).with(:assert_profile, 'supervisor_profile')
      o.process({
        'communicator_profile_id' => pt.global_id,
        'communicator_profile_frequency' => 3,
        'supervisor_profile_id' => 'default',
        'supervisor_profile_frequency' => 500,
      }, 'updater' => u)
      expect(o.processing_errors).to eq([])
      expect(o.settings['communicator_profile']).to eq({
        'frequency' => 7889238.0,
        'profile_id' => pt.global_id,
        'template_id' => pt.global_id
      })      

      o = Organization.find(o.id)
      expect(o).to_not receive(:schedule)
      o.process({
        'communicator_profile_id' => pt.global_id,
        'communicator_profile_frequency' => 7889238.0,
        'supervisor_profile_id' => 'default',
        'supervisor_profile_frequency' => 500,
      }, 'updater' => u)
    end
  end
  
  describe "log_sessions" do
    it "should return sessions only for attached org users" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      d = Device.create(:user => u)
      u2 = User.create
      d2 = Device.create(:user => u2)
      o.add_user(u.user_name, false)
      LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => u, :device => d, :author => u})
      LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => u2, :device => d2, :author => u2})
      expect(o.reload.log_sessions.count).to eq(1)
    end
    
    it "should return all sessions for the admin org" do
      o = Organization.create(:admin => true, :settings => {'total_licenses' => 1})
      u = User.create
      d = Device.create(:user => u)
      u2 = User.create
      d2 = Device.create(:user => u2)
      o.add_user(u.user_name, false)
      LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => u, :device => d, :author => u})
      LogSession.process_new({
        :events => [
          {'timestamp' => 4.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => 3.seconds.ago.to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => u2, :device => d2, :author => u2})
      expect(o.reload.log_sessions.count).to eq(2)
    end
  end
  
  describe "process" do
    it "should log an event if the total licenses has changed" do
      o = Organization.create
      u = User.create
      o.process({'allotted_licenses' => 2}, {'updater' => u})
      expect(o.settings['purchase_events']).to_not eq(nil)
      expect(o.settings['purchase_events'].length).to eq(1)
      expect(o.settings['purchase_events'][0]['type']).to eq('update_license_count')
    end
    
    it "should not log an event if the total licenses is set to the same value" do
      o = Organization.create(:settings => {'total_licenses' => 2})
      u = User.create
      o.process({'allotted_licenses' => 2}, {'updater' => u})
      expect(o.settings['purchase_events']).to eq(nil)
    end
  end
  
  describe "subscription management" do
    it "should add a monitored subscription" do
      o = Organization.create
      u = User.create
      o.add_subscription(u.user_name)
      expect(o.reload.subscriptions).to eq([u])
    end
    
    it "should error when adding a subscription user that doesn't exist" do
      o = Organization.create
      expect { o.add_subscription('bacon') }.to raise_error("invalid user, bacon")
    end
    
    it "should log a purchase event when adding a subscription user" do
      o = Organization.create
      u = User.create
      o.add_subscription(u.user_name)
      expect(o.reload.subscriptions).to eq([u])
      expect(o.purchase_history).not_to eq(nil)
      expect(o.purchase_history.length).to eq(1)
      expect(o.purchase_history[0]['type']).to eq('add_subscription')
    end
    
    it "should remove a monitored subscription" do
      o = Organization.create
      u = User.create
      o.add_subscription(u.user_name)
      expect(o.reload.subscriptions).to eq([u])
      o.remove_subscription(u.user_name)
      expect(o.reload.subscriptions).to eq([])
    end
    
    it "should erorr when removing a subscription user that doesn't exist" do
      o = Organization.create
      expect { o.remove_subscription('bacon') }.to raise_error("invalid user, bacon")
    end
    
    it "should log a purchase event when removing a subscription user" do
      o = Organization.create
      u = User.create
      o.add_subscription(u.user_name)
      expect(o.reload.subscriptions).to eq([u])
      o.remove_subscription(u.user_name)
      expect(o.reload.subscriptions).to eq([])
      expect(o.purchase_history).not_to eq(nil)
      expect(o.purchase_history.length).to eq(2)
      expect(o.purchase_history[1]['type']).to eq('add_subscription')
      expect(o.purchase_history[0]['type']).to eq('remove_subscription')
    end
    
    it "should return a list of purchase events" do
      o = Organization.create
      u = User.create
      o.add_subscription(u.user_name)
      expect(o.reload.subscriptions).to eq([u])
      o.remove_subscription(u.user_name)
      expect(o.reload.subscriptions).to eq([])
      expect(o.purchase_history).not_to eq(nil)
      expect(o.purchase_history.length).to eq(2)
      expect(o.purchase_history[1]['type']).to eq('add_subscription')
      expect(o.purchase_history[0]['type']).to eq('remove_subscription')
    end
    
    it "should log the specified purchase event" do
      o = Organization.create
      o.log_purchase_event({'asdf' => 1})
      o.log_purchase_event({'jkl' => 1})
      expect(o.settings['purchase_events']).to_not eq(nil)
      expect(o.settings['purchase_events'].length).to eq(2)
      es = o.settings['purchase_events'].sort_by{|e| e['asdf'] || 0 }
      expect(es[1]['asdf']).to eq(1)
      expect(Time.parse(es[1]['logged_at'])).to be > (Time.now - 10)
      expect(Time.parse(es[1]['logged_at'])).to be < (Time.now + 10)
      expect(es[0]['jkl']).to eq(1)
      expect(Time.parse(es[0]['logged_at'])).to be > (Time.now - 10)
      expect(Time.parse(es[0]['logged_at'])).to be < (Time.now + 10)
    end
    
    it "should return a list of subscription users" do
      o = Organization.create
      u1 = User.create
      u2 = User.create
      o.add_subscription(u1.user_name)
      expect(o.reload.subscriptions).to eq([u1])
      o.add_subscription(u2.user_name)
      expect(o.reload.subscriptions.sort_by(&:id)).to eq([u1, u2])
    end
  end
  
  describe "new user management" do
    it "should add a user" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
    
      res = o.add_user(u.user_name, true)
      expect(!!res).to eq(true)
      expect(o.reload.users.count).to eq(1)
    
      u.reload
      expect(u.org_sponsored?).to eq(true)
      expect(u.org_sponsored?).to eq(true)
      expect(o.managed_user?(u)).to eq(true)
    end
  
    it "should remove a user" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
    
      res = o.add_user(u.user_name, true)
      expect(!!res).to eq(true)
      expect(o.reload.users.count).to eq(1)
      expect(o.pending_user?(u.reload)).to eq(true)
      expect(o.managed_user?(u)).to eq(true)
    
      o.remove_user(u.user_name, birth_month: Time.now.utc.month, birth_year: Time.now.utc.year - 25)
      expect(o.reload.users.count).to eq(0)
    end
  
    it "should add an unsponsored user" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
    
      res = o.add_user(u.user_name, false, false)
      expect(!!res).to eq(true)
      expect(o.reload.users.count).to eq(1)
      expect(o.managed_user?(u.reload)).to eq(true)
      expect(o.pending_user?(u)).to eq(false)
      expect(o.sponsored_user?(u)).to eq(false)
    end
  
    it "should add a manager" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
    
      res = o.add_manager(u.user_name, true)
      expect(res).to eq(true)
      expect(o.reload.managers.count).to eq(1)

      expect(o.manager?(u.reload)).to eq(true)
      expect(o.manager?(u)).to eq(true)
    end
  
    it "should add an assistant" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
    
      res = o.add_manager(u.user_name, false)
      expect(res).to eq(true)
      expect(o.reload.managers.count).to eq(1)
    end

    it "should remove a manager" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
    
      res = o.add_manager(u.user_name, true)
      expect(res).to eq(true)
      expect(o.reload.managers.count).to eq(1)
      expect(o.manager?(u.reload)).to eq(true)

      o.remove_manager(u.user_name)
      expect(o.reload.managers.count).to eq(0)
    end
  
    it "should add a supervisor" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
    
      res = o.add_supervisor(u.user_name)
      expect(res).to eq(true)
      expect(o.reload.supervisors.count).to eq(1)
      expect(o.supervisor?(u.reload)).to eq(true)
    end
  
    it "should remove a supervisor" do
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
    
      res = o.add_supervisor(u.user_name)
      expect(res).to eq(true)
      expect(o.reload.supervisors.count).to eq(1)
    
      o.remove_supervisor(u.user_name)
      expect(o.reload.supervisors.count).to eq(0)
    end
  end
  
  describe "usage_stats" do
    it "should return expected values" do
      @user = User.create
      user = User.create
      d = Device.create(:user => user)
      o = Organization.create
      o.add_manager(@user.user_name, false)
      o.add_user(user.user_name, true, false)
      expect(o.reload.approved_users.length).to eq(0)
      json = Organization.usage_stats([])
      expect(json).to eq({
        'weeks' => [], 
        'user_counts' => {'goal_set' => 0, 'goal_recently_logged' => 0, 'modeled_word_counts' => [], 'recent_session_count' => 0, 'recent_session_user_count' => 0, 'total_users' => 0, 'recent_session_seconds' => 0.0, 'recent_session_hours' => 0.0, "total_models"=>0, "total_seconds"=>0, "total_sessions"=>0, "total_user_weeks"=>0, "total_words"=>0, "word_counts"=>[]}
      })
      
      # The sessions are dated from half past an hour (30 to 90 minutes ago), never near a day or week
      # boundary: dated from the current second, a run just after Monday (date_trunc('week')) or Sunday
      # (weekyear) midnight UTC put the 64-second-old and week-old sessions in the same week. The gaps
      # between sessions, and every expected value, are unchanged. (Not travel_to: this example adds a
      # manager and users, and their link caches rely on updated_at moving forward.)
      base = Time.now.utc.beginning_of_hour - 30.minutes
      LogSession.process_new({
        :events => [
          {'timestamp' => (base - 64.seconds).to_i, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => (base - 3.seconds).to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => user, :device => d, :author => user})
      LogSession.process_new({
        :events => [
          {'timestamp' => (base - 1.week).to_i + 200, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => (base - 1.week).to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => user, :device => d, :author => user})
      LogSession.process_new({
        :events => [
          {'timestamp' => (base - 4.weeks).to_i + 200, 'type' => 'button', 'button' => {'label' => 'ok', 'board' => {'id' => '1_1'}}},
          {'timestamp' => (base - 4.weeks).to_i, 'type' => 'button', 'button' => {'label' => 'never mind', 'board' => {'id' => '1_1'}}}
        ]
      }, {:user => user, :device => d, :author => user})
      Worker.process_queues
      expect(o.reload.approved_users.length).to eq(0)
      
      o.add_user(user.user_name, false, false)
      expect(o.reload.approved_users.length).to eq(1)
      json = Organization.usage_stats([user])
      expect(json['weeks'].length).to eq(3)
      expect(json['weeks'][0]['sessions']).to eq(1)
      expect(json['weeks'][0]['session_seconds']).to eq(200.0)
      expect(json['weeks'][0]['timestamp']).to be > 0
      expect(json['weeks'][1]['sessions']).to eq(1)
      expect(json['weeks'][1]['timestamp']).to be > 0
      expect(json['weeks'][1]['session_seconds']).to eq(200.0)
      expect(json['weeks'][2]['sessions']).to eq(1)
      expect(json['weeks'][2]['timestamp']).to be > 0
      expect(json['weeks'][2]['session_seconds']).to eq(61.0)
      expect(json['user_counts']).to eq({
        "goal_set"=>0, 
        "goal_recently_logged"=>0, 
        "modeled_word_counts" => [],
        "total_models" => 0,
        "total_seconds" => 461.0,
        "total_sessions" => 3,
        "total_user_weeks" => 3,
        "total_words" => 0,
        "word_counts" => [],
        "recent_session_count"=>2, 
        "recent_session_user_count"=>1, 
        'recent_session_seconds' => 261.0,
        'recent_session_hours' => 0.07,
        "total_users"=>1
      })
    end
  end
  
  describe "parent orgs" do
    describe "touch_parent" do
      it "should update the parent" do
        o = Organization.create
        Organization.where(id: o.id).update_all(updated_at: 2.weeks.ago)
        o.reload
        expect(o.parent_organization_id).to eq(nil)
        expect(o.has_children?).to eq(false)
        updated = o.updated_at
        o2 = Organization.create(parent_organization_id: o.id)
        expect(o.reload.updated_at).to be > updated
        expect(o.reload.has_children?).to eq(true)
      end
    end
  
    describe "has_children?" do
      it "should return the correct value" do
        o = Organization.create
        Organization.where(id: o.id).update_all(updated_at: 2.weeks.ago)
        o.reload
        expect(o.parent_organization_id).to eq(nil)
        expect(o.has_children?).to eq(false)
        updated = o.updated_at
        o2 = Organization.create(parent_organization_id: o.id)
        expect(o.reload.updated_at).to be > updated
        expect(o.reload.has_children?).to eq(true)
        expect(o2.reload.has_children?).to eq(false)
      end
    
      it "should use the cached value if available" do
        o = Organization.create
        Organization.where(id: o.id).update_all(updated_at: 2.weeks.ago)
        o.reload
        expect(o.parent_organization_id).to eq(nil)
        expect(o.has_children?).to eq(false)
        expect(Organization).to_not receive(:where)
        expect(o.has_children?).to eq(false)
      end
    end

    describe "upstream_orgs" do
      it "should collect all upstream orgs" do
        o1 = Organization.create
        o2 = Organization.create(parent_organization_id: o1.id)
        o3 = Organization.create(parent_organization_id: o2.id)
        o4 = Organization.create(parent_organization_id: o3.id)
        o5 = Organization.create(parent_organization_id: o3.id)
        expect(o1.upstream_orgs.length).to eq(0)
        expect(o2.upstream_orgs.length).to eq(1)
        expect(o2.upstream_orgs.sort_by(&:id)).to eq([o1])
        expect(o3.upstream_orgs.length).to eq(2)
        expect(o3.upstream_orgs.sort_by(&:id)).to eq([o1, o2])
        expect(o4.upstream_orgs.length).to eq(3)
        expect(o4.upstream_orgs.sort_by(&:id)).to eq([o1, o2, o3])
        expect(o5.upstream_orgs.length).to eq(3)
        expect(o5.upstream_orgs.sort_by(&:id)).to eq([o1, o2, o3])
      end
      
      it "should not barf on loops" do
        o1 = Organization.create
        o2 = Organization.create(parent_organization_id: o1.id)
        o1.parent_organization_id = o2.id
        o1.save
        expect(o1.upstream_orgs).to eq([o2])
        expect(o2.upstream_orgs).to eq([o1])
      end
    end  

    describe "children_orgs" do
      it "should collect all downstream orgs" do
        o1 = Organization.create
        o2 = Organization.create(parent_organization_id: o1.id)
        o3 = Organization.create(parent_organization_id: o2.id)
        o4 = Organization.create(parent_organization_id: o3.id)
        o5 = Organization.create(parent_organization_id: o2.id)
        o6 = Organization.create(parent_organization_id: o2.id)
        o7 = Organization.create(parent_organization_id: o6.id)
        o8 = Organization.create
        o1.reload
        o2.reload
        o3.reload
        o4.reload
        o5.reload
        o6.reload
        expect(o1.has_children?).to eq(true)
        expect(o2.has_children?).to eq(true)
        expect(o3.has_children?).to eq(true)
        expect(o4.has_children?).to eq(false)
        expect(o5.has_children?).to eq(false)
        expect(o6.has_children?).to eq(true)
        expect(o7.has_children?).to eq(false)
        expect(o8.has_children?).to eq(false)
        
        expect(o1.children_orgs.length).to eq(1)
        expect(o1.children_orgs.sort_by(&:id)).to eq([o2])
        expect(o2.children_orgs.length).to eq(3)
        expect(o2.children_orgs.sort_by(&:id)).to eq([o3, o5, o6])
        expect(o3.children_orgs.length).to eq(1)
        expect(o3.children_orgs.sort_by(&:id)).to eq([o4])
        expect(o4.children_orgs.length).to eq(0)
        expect(o5.children_orgs.length).to eq(0)
        expect(o6.children_orgs.length).to eq(1)
        expect(o6.children_orgs.sort_by(&:id)).to eq([o7])
        expect(o7.children_orgs.length).to eq(0)
        expect(o8.children_orgs.length).to eq(0)
      end
    end
  
  
    describe "downstream_orgs" do
      it "should collect all downstream orgs" do
        o1 = Organization.create
        o2 = Organization.create(parent_organization_id: o1.id)
        o3 = Organization.create(parent_organization_id: o2.id)
        o4 = Organization.create(parent_organization_id: o3.id)
        o5 = Organization.create(parent_organization_id: o2.id)
        o6 = Organization.create(parent_organization_id: o2.id)
        o7 = Organization.create(parent_organization_id: o6.id)
        o8 = Organization.create
        o1.reload
        o2.reload
        o3.reload
        o4.reload
        o5.reload
        o6.reload
        expect(o1.has_children?).to eq(true)
        expect(o2.has_children?).to eq(true)
        expect(o3.has_children?).to eq(true)
        expect(o4.has_children?).to eq(false)
        expect(o5.has_children?).to eq(false)
        expect(o6.has_children?).to eq(true)
        expect(o7.has_children?).to eq(false)
        expect(o8.has_children?).to eq(false)
        
        expect(o1.downstream_orgs.length).to eq(6)
        expect(o1.downstream_orgs.sort_by(&:id)).to eq([o2, o3, o4, o5, o6, o7])
        expect(o2.downstream_orgs.length).to eq(5)
        expect(o2.downstream_orgs.sort_by(&:id)).to eq([o3, o4, o5, o6, o7])
        expect(o3.downstream_orgs.length).to eq(1)
        expect(o3.downstream_orgs.sort_by(&:id)).to eq([o4])
        expect(o4.downstream_orgs.length).to eq(0)
        expect(o5.downstream_orgs.length).to eq(0)
        expect(o6.downstream_orgs.length).to eq(1)
        expect(o6.downstream_orgs.sort_by(&:id)).to eq([o7])
        expect(o7.downstream_orgs.length).to eq(0)
        expect(o8.downstream_orgs.length).to eq(0)
      end
      
      it "should not barf on loops" do
        o1 = Organization.create
        o2 = Organization.create(parent_organization_id: o1.id)
        o3 = Organization.create(parent_organization_id: o2.id)
        o1.parent_organization_id = o3.id
        o1.save
        o1.reload
        o2.reload
        o3.reload

        expect(o1.has_children?).to eq(true)
        expect(o2.has_children?).to eq(true)
        expect(o3.has_children?).to eq(true)

        expect(o1.downstream_orgs.length).to eq(2)
        expect(o1.downstream_orgs.sort_by(&:id)).to eq([o2, o3])
        expect(o2.downstream_orgs.length).to eq(2)
        expect(o2.downstream_orgs.sort_by(&:id)).to eq([o1, o3])
        expect(o3.downstream_orgs.length).to eq(2)
        expect(o3.downstream_orgs.sort_by(&:id)).to eq([o1, o2])
      end
    end
  
    describe "parent_org_id" do
      it "should return the correct value" do
        o = Organization.create
        expect(o.parent_org_id).to eq(nil)
        o.parent_organization_id = 123
        expect(o.parent_org_id).to eq('1_123')
      end
    end
  
    describe "upstream_manager?" do
      it "should return the correct value" do
        o1 = Organization.create
        o2 = Organization.create
        u = User.create
        expect(o1.reload.manager?(u.reload)).to eq(false)
        expect(o1.reload.upstream_manager?(u.reload)).to eq(false)
        expect(o2.reload.manager?(u.reload)).to eq(false)
        expect(o2.reload.upstream_manager?(u.reload)).to eq(false)

        res = o1.add_manager(u.user_name, true)
        expect(res).to eq(true)
        expect(o1.reload.manager?(u.reload)).to eq(true)
        expect(o1.reload.upstream_manager?(u.reload)).to eq(false)
        expect(o2.reload.manager?(u.reload)).to eq(false)
        expect(o2.reload.upstream_manager?(u.reload)).to eq(false)
        o2.parent_organization_id = o1.id
        o2.save
        expect(o1.reload.manager?(u.reload)).to eq(true)
        expect(o1.reload.upstream_manager?(u.reload)).to eq(false)
        expect(o2.reload.manager?(u.reload)).to eq(false)
        expect(o2.reload.upstream_manager?(u.reload)).to eq(true)
      end
    end
  end

  describe "org_assertions" do
    it "should get scheduled when new user is added" do
      o = Organization.create(settings: {'total_licenses' => 5})
      u1 = User.create
      u1.settings['extras_disabled'] = true
      u1.save
      expect(u1.reload.subscription_hash['extras_enabled']).to eq(nil)
      expect(u1.reload.billing_state).to eq(:trialing_communicator)
      Worker.process_queues
      o.add_user(u1.user_name, false, true)
      expect(Worker.scheduled?(Organization, :perform_action, {id: o.id, method: 'org_assertions', arguments: [u1.global_id, 'user']})).to eq(true)
      Worker.process_queues
      expect(u1.reload.subscription_hash['extras_enabled']).to eq(nil)
      expect(u1.reload.billing_state).to eq(:org_sponsored_communicator)
    end

    it "should get scheduled on a new supervisor" do
      o = Organization.create(settings: {'total_licenses' => 5})
      u1 = User.create
      u1.settings['extras_disabled'] = true
      u1.save
      expect(u1.reload.subscription_hash['extras_enabled']).to eq(nil)
      expect(u1.reload.billing_state).to eq(:trialing_communicator)
      Worker.process_queues
      o.add_supervisor(u1.user_name, false)
      expect(Worker.scheduled?(Organization, :perform_action, {id: o.id, method: 'org_assertions', arguments: [u1.global_id, 'supervisor']})).to eq(true)
      Worker.process_queues
      expect(u1.reload.subscription_hash['extras_enabled']).to eq(nil)
      expect(u1.reload.billing_state).to eq(:org_supporter)
    end

    it "should get scheduled on a new admin" do
      o = Organization.create(settings: {'total_licenses' => 5})
      u1 = User.create
      u1.settings['extras_disabled'] = true
      u1.save
      expect(u1.reload.subscription_hash['extras_enabled']).to eq(nil)
      expect(u1.reload.billing_state).to eq(:trialing_communicator)
      Worker.process_queues
      o.add_manager(u1.user_name, true)
      expect(Worker.scheduled?(Organization, :perform_action, {id: o.id, method: 'org_assertions', arguments: [u1.global_id, 'manager']})).to eq(true)
      Worker.process_queues
      expect(u1.reload.subscription_hash['extras_enabled']).to eq(nil)
      expect(u1.reload.billing_state).to eq(:premium_supporter)
    end

    it "should not get scheduled for a pending user" do
      o = Organization.create(settings: {'total_licenses' => 5})
      u1 = User.create
      u1.settings['extras_disabled'] = true
      u1.save
      expect(u1.reload.subscription_hash['extras_enabled']).to eq(nil)
      expect(u1.reload.billing_state).to eq(:trialing_communicator)
      Worker.process_queues
      o.add_user(u1.user_name, true, true)
      expect(Worker.scheduled?(Organization, :perform_action, {id: o.id, method: 'org_assertions', arguments: [u1.global_id, 'user']})).to eq(true)
      Worker.process_queues
      expect(u1.reload.subscription_hash['extras_enabled']).to eq(nil)
      expect(u1.reload.billing_state).to eq(:org_sponsored_communicator)
    end

    it "should get scheduled when a pending user finally accepts" do
      o = Organization.create(settings: {'total_licenses' => 5})
      u1 = User.create
      u1.settings['extras_disabled'] = true
      u1.save
      expect(u1.reload.subscription_hash['extras_enabled']).to eq(nil)
      expect(u1.reload.billing_state).to eq(:trialing_communicator)
      Worker.process_queues
      o.add_user(u1.user_name, true, true)
      expect(Worker.scheduled?(Organization, :perform_action, {id: o.id, method: 'org_assertions', arguments: [u1.global_id, 'user']})).to eq(true)
      Worker.process_queues
      expect(u1.reload.subscription_hash['extras_enabled']).to eq(nil)
      expect(u1.reload.billing_state).to eq(:org_sponsored_communicator)

      u1.reload.process({'supervisor_key' => "approve-org"})
      expect(Worker.scheduled?(Organization, :perform_action, {id: o.id, method: 'org_assertions', arguments: [u1.global_id, 'user']})).to eq(true)
      Worker.process_queues
      expect(u1.reload.billing_state).to eq(:org_sponsored_communicator)
      expect(u1.reload.subscription_hash['extras_enabled']).to eq(nil)
    end

    it "should not get scheduled for a pending supervisor" do
      o = Organization.create(settings: {'total_licenses' => 5})
      u1 = User.create
      u1.settings['extras_disabled'] = true
      u1.save
      expect(u1.reload.subscription_hash['extras_enabled']).to eq(nil)
      expect(u1.reload.billing_state).to eq(:trialing_communicator)
      Worker.process_queues
      o.add_supervisor(u1.user_name, true)
      expect(Worker.scheduled?(Organization, :perform_action, {id: o.id, method: 'org_assertions', arguments: [u1.global_id, 'supervisor']})).to eq(true)
      Worker.process_queues
      expect(u1.reload.billing_state).to eq(:trialing_communicator)
      expect(u1.reload.subscription_hash['extras_enabled']).to eq(nil)

      o.approve_supervisor(u1)
      expect(Worker.scheduled?(Organization, :perform_action, {id: o.id, method: 'org_assertions', arguments: [u1.global_id, 'supervisor']})).to eq(true)
      Worker.process_queues
      expect(u1.reload.billing_state).to eq(:org_supporter)
      expect(u1.reload.subscription_hash['extras_enabled']).to eq(nil)
    end
  end

  describe "load_domains" do
    it 'should use the cached value if found' do
      RedisInit.default.set('domain_org_ids', {'a' => 1}.to_json)
      expect(Organization.load_domains).to eq({'a' => 1})
    end

    it 'should look up current orgs for a value' do
      o1 = Organization.create
      o1.settings['hosts'] = ['a.com']
      o1.settings['host_settings'] = {'app_name' => 'A'}
      o1.save
      o2 = Organization.create(custom_domain: true)
      o2.settings['hosts'] = ['b.com', 'c.com']
      o2.settings['host_settings'] = {'app_name' => 'B'}
      o2.save
      o3 = Organization.create(custom_domain: true)
      o3.settings['hosts'] = ['c.com', 'd.com']
      o3.settings['host_settings'] = {'app_name' => 'D'}
      o3.save
      expect(Organization.load_domains).to eq({
        'b.com' => {'app_name' => 'B', 'org_id' => o2.global_id},
        'c.com' => {'app_name' => 'B', 'org_id' => o2.global_id},
        'd.com' => {'app_name' => 'D', 'org_id' => o3.global_id}
      })
    end

    it 'should not use the cached valud if force=true' do
      o1 = Organization.create
      o1.settings['hosts'] = ['a.com']
      o1.settings['host_settings'] = {'app_name' => 'A'}
      o1.save
      o2 = Organization.create(custom_domain: true)
      o2.settings['hosts'] = ['b.com', 'c.com']
      o2.settings['host_settings'] = {'app_name' => 'B'}
      o2.save
      o3 = Organization.create(custom_domain: true)
      o3.settings['hosts'] = ['c.com', 'd.com']
      o3.settings['host_settings'] = {'app_name' => 'D'}
      o3.save
      RedisInit.default.set('domain_org_ids', {'a' => 1}.to_json)
      expect(Organization.load_domains).to eq({'a' => 1})
      expect(Organization.load_domains(true)).to eq({
        'b.com' => {'app_name' => 'B', 'org_id' => o2.global_id},
        'c.com' => {'app_name' => 'B', 'org_id' => o2.global_id},
        'd.com' => {'app_name' => 'D', 'org_id' => o3.global_id}
      })
    end

    it 'should cache the latest results' do
      o1 = Organization.create
      o1.settings['hosts'] = ['a.com']
      o1.settings['host_settings'] = {'app_name' => 'A'}
      o1.save
      o2 = Organization.create(custom_domain: true)
      o2.settings['hosts'] = ['b.com', 'c.com']
      o2.settings['host_settings'] = {'app_name' => 'B'}
      o2.save
      o3 = Organization.create(custom_domain: true)
      o3.settings['hosts'] = ['c.com', 'd.com']
      o3.settings['host_settings'] = {'app_name' => 'D'}
      o3.save
      expect(Organization.load_domains).to eq({
        'b.com' => {'app_name' => 'B', 'org_id' => o2.global_id},
        'c.com' => {'app_name' => 'B', 'org_id' => o2.global_id},
        'd.com' => {'app_name' => 'D', 'org_id' => o3.global_id}
      })
      expect(JSON.parse(RedisInit.default.get('domain_org_ids'))).to eq({
        'b.com' => {'app_name' => 'B', 'org_id' => o2.global_id},
        'c.com' => {'app_name' => 'B', 'org_id' => o2.global_id},
        'd.com' => {'app_name' => 'D', 'org_id' => o3.global_id}
      })
      expect(RedisInit.default.ttl('domain_org_ids')).to be > (72.hours.to_i - 60)
    end

    it 'should invalidate the cache when a custom org is updated' do
      RedisInit.default.set('domain_org_ids', {'a' => 1}.to_json)
      o3 = Organization.create(custom_domain: true)
      o3.settings['hosts'] = ['c.com', 'd.com']
      o3.settings['host_settings'] = {'app_name' => 'D'}
      o3.save
      expect(Organization.load_domains).to eq({
        'c.com' => {'app_name' => 'D', 'org_id' => o3.global_id},
        'd.com' => {'app_name' => 'D', 'org_id' => o3.global_id}
      })
      Worker.process_queues
      expect(Organization.load_domains).to eq({
        'c.com' => {'app_name' => 'D', 'org_id' => o3.global_id},
        'd.com' => {'app_name' => 'D', 'org_id' => o3.global_id}
      })
    end

    # The list is a trust source for emailed links (JsonApi::Json.known_link_host?), so a domain
    # must leave it as soon as its organization stops using it, without waiting for a job.
    describe "when an organization stops using its custom domain" do
      let!(:org) do
        o = Organization.create(custom_domain: true)
        o.settings['hosts'] = ['retired.example']
        o.save
        o
      end

      it 'should drop the domain once custom_domain is turned off' do
        expect(Organization.load_domains(true).keys).to include('retired.example')
        org.custom_domain = false
        org.save
        expect(Organization.load_domains.keys).not_to include('retired.example')
      end

      it 'should drop the domain once the organization is destroyed' do
        expect(Organization.load_domains(true).keys).to include('retired.example')
        org.destroy
        expect(Organization.load_domains.keys).not_to include('retired.example')
      end

      it 'should drop a host removed from the organization' do
        expect(Organization.load_domains(true).keys).to include('retired.example')
        org.settings['hosts'] = ['current.example']
        org.save
        expect(Organization.load_domains.keys).to eq(['current.example'])
      end

      it 'should clear the list when the change commits, not before' do
        Organization.load_domains(true)
        Organization.transaction do
          org.custom_domain = false
          org.save
          expect(RedisInit.default.get('domain_org_ids')).not_to eq(nil)
        end
        expect(RedisInit.default.get('domain_org_ids')).to eq(nil)
        expect(Organization.load_domains.keys).not_to include('retired.example')
      end

      it 'should drop the domain when a later save in the same transaction does not change it again' do
        Organization.load_domains(true)
        Organization.transaction do
          org.custom_domain = false
          org.save
          org.settings['note'] = 'later save'
          org.save
        end
        expect(Organization.load_domains.keys).not_to include('retired.example')
      end

      it 'should keep the domains of other organizations' do
        other = Organization.create(custom_domain: true)
        other.settings['hosts'] = ['other.example']
        other.save
        expect(Organization.load_domains(true).keys.sort).to eq(['other.example', 'retired.example'])
        org.custom_domain = false
        org.save
        expect(Organization.load_domains.keys).to eq(['other.example'])
      end

      # The list also carries each host's branding and COPPA override (JsonApi::Json.load_domain),
      # so it must not stay stale when the switch-off is saved through another in-memory copy.
      it 'should clear the list when a second copy saves in the same transaction' do
        Organization.load_domains(true)
        Organization.transaction do
          first = Organization.find(org.id)
          first.custom_domain = false
          first.save
          second = Organization.find(org.id)
          second.settings['note'] = 'later save'
          second.save
        end
        expect(RedisInit.default.get('domain_org_ids')).to eq(nil)
        expect(Organization.load_domains.keys).not_to include('retired.example')
      end

      it 'should rebuild the list after the change commits, replacing a stale write' do
        org.custom_domain = false
        org.save
        # a rebuild that read the rows before the commit writes them back after the clear
        RedisInit.default.setex('domain_org_ids', 600, {'retired.example' => {'org_id' => org.global_id}}.to_json)
        Worker.process_queues
        expect(Organization.load_domains.keys).not_to include('retired.example')
      end

      it 'should not fail a committed save when the list cannot be cleared' do
        allow(RedisInit.default).to receive(:del).and_raise(Redis::CannotConnectError)
        org.custom_domain = false
        expect { org.save }.not_to raise_error
        expect(Organization.find(org.id).custom_domain).to eq(false)
      end
    end

    it 'should keep the cached list for 72 hours' do
      Organization.load_domains(true)
      ttl = RedisInit.default.ttl('domain_org_ids')
      expect(ttl).to be > (72.hours.to_i - 60)
      expect(ttl).to be <= 72.hours.to_i
    end
  end

  describe "add_extras_to_user" do
    it "should error on invalid user key" do
      o = Organization.create
      expect { o.add_extras_to_user('bacon') }.to raise_error("invalid user, bacon")
    end

    it "should error if the user is not part of the org" do
      o = Organization.create
      u = User.create
      expect { o.add_extras_to_user(u.user_name) }.to raise_error("user not attached to org")
    end

    it "should error if no extras are available" do
      o = Organization.create
      u = User.create
      o.add_supervisor(u.user_name, false)
      expect { o.add_extras_to_user(u.user_name) }.to raise_error("no extras available")
    end

    it "should trigger the purchase with new_activation if an new activation" do
      o = Organization.create(settings: {'total_extras' => 5, 'total_licenses' => 5})
      u = User.create
      o.add_user(u.user_name, false)
      expect(User).to receive(:purchase_extras).with({
        'user_id' => u.global_id,
        'source' => 'org_added',
        'premium_symbols' => true,
        'org_id' => o.global_id,
        'new_activation' => true
      })
      o.reload
      o.add_extras_to_user(u.user_name)
      expect(o.reload.settings['activated_extras']).to eq(1)
    end

    it "should not trigger new activation if already activated" do
      o = Organization.create(settings: {'total_licenses' => 1, 'total_extras' => 5, 'activated_extras' => 5})
      u = User.create
      User.purchase_extras({'user_id' => u.global_id, 'source' => 'magic', 'premium_symbols' => true})
      o.add_user(u.user_name, false)
      expect(User).to receive(:purchase_extras).with({
        'user_id' => u.global_id,
        'premium_symbols' => true, 
        'source' => 'org_added',
        'org_id' => o.global_id,
        'new_activation' => false
      })
      o.reload
      o.add_extras_to_user(u.user_name)
      expect(o.reload.settings['activated_extras']).to eq(5)
    end

    it "should tally activated extras" do
      o = Organization.create(settings: {'total_licenses' => 1, 'total_extras' => 5})
      u = User.create
      o.add_user(u.user_name, false)
      expect(User).to receive(:purchase_extras).with({
        'user_id' => u.global_id,
        'source' => 'org_added',
        'premium_symbols' => true, 
        'org_id' => o.global_id,
        'new_activation' => true
      })
      o.reload
      o.add_extras_to_user(u.user_name)
      expect(o.reload.settings['activated_extras']).to eq(1)
    end
  end

  describe "remove_extras_from_user" do
    it "should return false for a user not attached to the org" do
      o = Organization.create
      expect(o.remove_extras_from_user('asdf')).to eq(false)
      u = User.create
      expect(o.remove_extras_from_user(u.user_name)).to eq(false)
      o.add_manager(u.user_name, false)
      expect(o.remove_extras_from_user(u.user_name)).to eq(false)
    end

    it "should return true for a removable user" do
      o = Organization.create
      u = User.create
      o.add_supervisor(u.user_name, false)
      expect(User).to receive(:deactivate_extras).with({
        'user_id' => u.global_id,
        'org_id' => o.global_id, 
        'ignore_errors' => true
      })
      expect(o.remove_extras_from_user(u.user_name)).to eq(true)
    end
  end

  describe "extras_users" do
    it "should return a list of all users with extras enabled by the org" do
      o = Organization.create
      o.settings['total_extras'] = 20
      o.settings['total_licenses'] = 20
      o.save
      users = []
      10.times do |i|
        u = User.create
        o.add_user(u.user_name, false)
        o.reload
        o.add_extras_to_user(u.user_name)
        o.reload
        users << u
      end
      Worker.process_queues
      o.reload
      expect(o.extras_users.sort_by(&:id)).to eq(users.sort_by(&:id))
    end
  end

  describe "saml" do
    describe "external_auth_shortcut" do
      # if params[:external_auth_shortcut]
      #   key = GoSecure.sha512(params[:external_auth_shortcut], 'external_auth_shortcut')
      #   current = Organization.find_by(:external_auth_shortcut, key)
      #   if !current || current.id == self.id
      #     self.settings['external_auth_shortcut'] = params[:external_auth_shortcut]
      #     self.external_auth_shortcut = key
      #   else
      #     add_processing_error("auth shortcut #{key} is already taken")
      #     return false
      #   end
      # end
      it "should not allow re-using an auth shortcut" do
        o = Organization.create
        u = User.create
        expect(o.external_auth_shortcut).to eq(nil)
        res = o.process({
          :external_auth_shortcut => 'bacon'
        }, {'updater' => u})
        expect(res).to eq(true)
        expect(o.external_auth_shortcut).to_not eq(nil)
        expect(o.settings['external_auth_shortcut']).to eq('bacon')

        o2 = Organization.create
        expect(o2.external_auth_shortcut).to eq(nil)
        res = o2.process({
          :external_auth_shortcut => 'bacon'
        }, {'updater' => u})
        expect(res).to eq(false)
        expect(o2.processing_errors).to eq(['auth shortcut bacon is already taken'])
        expect(o2.external_auth_shortcut).to eq(nil)
        expect(o2.settings['external_auth_shortcut']).to eq(nil)
      end

      it "should require a minimum length for an auth shortcut" do
        o2 = Organization.create
        u = User.create
        expect(o2.external_auth_shortcut).to eq(nil)
        res = o2.process({
          :external_auth_shortcut => 'bb'
        }, {'updater' => u})
        expect(res).to eq(false)
        expect(o2.processing_errors).to eq(['auth shortcut too short'])
        expect(o2.external_auth_shortcut).to eq(nil)
        expect(o2.settings['external_auth_shortcut']).to eq(nil)
      end
    end

    describe "find_by_saml_issuer" do
      it "should return nil by default" do
        expect(Organization.find_by_saml_issuer(nil)).to eq(nil)
        expect(Organization.find_by_saml_issuer('whatever')).to eq(nil)
      end

      it "should find org by auth key" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml'
        o.save
        expect(o.external_auth_key).to_not eq(nil)
        expect(o.settings['saml_metadata_url']).to eq('https://www.example.com/saml')
        u = User.create
        expect(o.external_auth_shortcut).to eq(nil)
        res = o.process({
          :external_auth_shortcut => 'bacon',
          :saml_metadata_url => 'https://www.example.com/saml'
        }, {'updater' => u})
        expect(res).to eq(true)
        expect(o.settings['saml_metadata_url']).to eq('https://www.example.com/saml')
        expect(o.external_auth_key).to_not eq(nil)
        expect(o.external_auth_shortcut).to_not eq(nil)
        expect(o.settings['external_auth_shortcut']).to eq('bacon')
        expect(Organization.find_by_saml_issuer("https://www.example.com/saml")).to eq(o)
      end

      it "should find org by auth shortcut" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml'
        o.save
        expect(o.external_auth_key).to_not eq(nil)
        u = User.create
        expect(o.external_auth_shortcut).to eq(nil)
        res = o.process({
          :external_auth_shortcut => 'bacon'
        }, {'updater' => u})
        expect(res).to eq(true)
        expect(o.external_auth_shortcut).to_not eq(nil)
        expect(o.settings['external_auth_shortcut']).to eq('bacon')
        expect(Organization.find_by_saml_issuer("bacon")).to eq(o)
      end
    end

    describe "find_saml_user" do
      it "should return nil by default" do
        o = Organization.create
        expect(o.find_saml_user(nil)).to eq(nil)
        expect(o.find_saml_user('nobody')).to eq(nil)
      end

      it "should return nil unless org is saml-congifured" do
        o = Organization.create!
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml'
        o.save
        expect(o.external_auth_key).to_not eq(nil)
        u1 = User.create!
        o.add_user(u1.user_name, false, false)
        o.reload
        expect(o.link_saml_user(u1, {:external_id => 'wgawgwag'})).to_not eq(false)
        o.settings['saml_metadata_url'] = nil
        o.save
        expect(o.external_auth_key).to eq(nil)
        expect(o.find_saml_user('wgawgwag')).to eq(nil)
      end

      it "should return nil for matching user not in the org" do
        o = Organization.create!
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml'
        o.save
        expect(o.external_auth_key).to_not eq(nil)
        u1 = User.create!
        o.add_user(u1.user_name, false, false)
        o.reload
        expect(o.link_saml_user(u1, {:external_id => 'wgawgwag'})).to_not eq(false)
        o.remove_user(u1.user_name, birth_month: Time.now.utc.month, birth_year: Time.now.utc.year - 25)
        o.reload
        expect(o.find_saml_user('wgawgwag')).to eq(nil)
      end

      it "should return a valid communicator from the org" do
        o = Organization.create!
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml'
        o.save
        expect(o.external_auth_key).to_not eq(nil)
        u1 = User.create!
        o.add_user(u1.user_name, false, false)
        o.reload
        expect(o.link_saml_user(u1, {:external_id => 'wgawgwag'})).to_not eq(false)
        expect(o.find_saml_user('wgawgwag')).to eq(u1)
      end

      it "should not return a matching user if not state['org_id'] matching" do
        o = Organization.create!
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml'
        o.save
        expect(o.external_auth_key).to_not eq(nil)
        u1 = User.create!
        o.add_user(u1.user_name, false, false)
        o.reload

        o2 = Organization.create!
        o2.settings['saml_metadata_url'] = 'https://www.example.com/saml2'
        o2.save
        expect(o2.external_auth_key).to_not eq(nil)
        expect(o2.link_saml_user(u1, {:external_id => 'wgawgwag'})).to_not eq(false)
        expect(o.find_saml_user('wgawgwag')).to eq(nil)
      end

      it "should return a matching user if id not found but matched by email" do
        o = Organization.create!
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml'
        o.save
        expect(o.external_auth_key).to_not eq(nil)
        u1 = User.create!(settings: {'email' => 'me@example.com'})
        o.add_user(u1.user_name, false, false)
        o.reload
        expect(o.link_saml_user(u1, {:external_id => 'wgawgwag', :email => 'me@example.com'})).to_not eq(false)
        expect(o.find_saml_user('aaa', 'me@example.com')).to eq(u1)
      end

      it "should return a matching user prioritizing email over id" do
        o = Organization.create!
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml'
        o.save
        expect(o.external_auth_key).to_not eq(nil)
        u1 = User.create!(settings: {'email' => 'you@example.com'})
        o.add_user(u1.user_name, false, false)
        u2 = User.create!(settings: {'email' => 'me@example.com'})
        o.add_user(u2.user_name, false, false)
        o.reload
        expect(o.link_saml_user(u1, {:external_id => 'wgawgwag', :email => 'you@example.com'})).to_not eq(false)
        expect(o.link_saml_user(u1, {:external_id => 'wgawgwag2', :email => 'me@example.com'})).to_not eq(false)
        expect(o.find_saml_user('wgawgwag', 'me@example.com')).to eq(u1)
        expect(o.find_saml_user('wgawgwag2', 'you@example.com')).to eq(u1)
      end

      it "should return a valid supervisor from the org" do
        o = Organization.create!
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml'
        o.save
        expect(o.external_auth_key).to_not eq(nil)
        u1 = User.create!
        o.add_supervisor(u1.user_name, false, false)
        o.reload
        expect(o.link_saml_user(u1, {:external_id => 'supergal'})).to_not eq(false)
        expect(o.find_saml_user('supergal')).to eq(u1)
      end

      it "should return a valid admin from the org" do
        o = Organization.create!
        o.settings['saml_metadata_url'] = 'https://www.example.com/saml'
        o.save
        expect(o.external_auth_key).to_not eq(nil)
        u1 = User.create!
        o.add_manager(u1.user_name, false)
        o.reload
        expect(o.link_saml_user(u1, {:external_id => 'bossy'})).to_not eq(false)
        expect(o.find_saml_user('bossy')).to eq(u1)
      end
    end
  
    describe "find_saml_alias" do
      it "should return nil without a parameter" do
        o = Organization.create
        expect(UserLink).to_not receive(:where)
        expect(o.find_saml_alias(nil, nil)).to eq(nil)
      end

      it "should return nil without org saml config" do
        o = Organization.create
        expect(UserLink).to_not receive(:where)
        expect(o.find_saml_alias('a', 'b')).to eq(nil)
      end

      it "should find a uid alias" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'whatever'
        o.save
        u = User.create
        o.add_user(u.user_name, false, false)
        u.reload
        o.reload
        o.link_saml_alias(u, 'cheddar')
        expect(o.find_saml_alias('cheddar', nil)).to eq(u)
        expect(o.find_saml_alias('cheddar', 'bacon')).to eq(u)
      end

      it "should find an email alias" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'whatever'
        o.save
        u = User.create
        o.add_user(u.user_name, false, false)
        u.reload
        o.reload
        o.link_saml_alias(u, 'bacon')
        expect(o.find_saml_alias('cheddar', nil)).to eq(nil)
        expect(o.find_saml_alias('cheddar', 'bacon')).to eq(u)
        expect(o.find_saml_alias(nil, 'bacon')).to eq(u)
      end

      it "should return nil for no aliases" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'whatever'
        o.save
        u = User.create
        o.add_user(u.user_name, false, false)
        u.reload
        o.reload
        o.link_saml_alias(u, 'bacon')
        expect(o.find_saml_alias('cheddar', nil)).to eq(nil)
      end

      it "should return nil for an alias that doesn't match any org users" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'whatever'
        o.save
        u = User.create
        o.add_user(u.user_name, false, false)
        u.reload
        o.reload
        o.link_saml_alias(u, 'bacon')
        o.remove_user(u.user_name, birth_month: Time.now.utc.month, birth_year: Time.now.utc.year - 25)
        o.reload
        expect(o.find_saml_alias('bacon', nil)).to eq(nil)
      end
    end   

    describe "link_saml_user" do
      it "should require saml config on org" do
        o = Organization.create
        expect(o.link_saml_user(nil, nil)).to eq(false)
        u = User.create
        expect(o.link_saml_user(u, nil)).to eq(false)
        expect(o.link_saml_user(u, {})).to eq(false)
        expect(o.link_saml_user(u, {:external_id => 'asdf'})).to eq(false)
      end

      it "should require external_id" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'asdf'
        expect(o.link_saml_user(nil, nil)).to eq(false)
        u = User.create
        expect(o.link_saml_user(u, nil)).to eq(false)
        expect(o.link_saml_user(u, {})).to eq(false)
      end

      it "should generate an external record code and link the user" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'asdf'
        u = User.create
        res = o.link_saml_user(u, {:external_id => 'loggy'})
        expect(res).to_not eq(false)
        expect(res.record_code).to match(/^ext:/)
        expect(res.user).to eq(u)
        expect(res.data['state']).to eq({'external_id' => 'loggy', 'email' => nil, 'org_id' => o.global_id, 'user_name' => nil, 'roles' => nil})
      end
      
      it "should set the user as possibly having external auth" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'asdf'
        u = User.create
        expect(u.reload.settings['possibly_external_auth']).to eq(nil)
        res = o.link_saml_user(u, {:external_id => 'loggy'})
        expect(res).to_not eq(false)
        expect(res.record_code).to match(/^ext:/)
        expect(res.user).to eq(u)
        expect(res.data['state']).to eq({'external_id' => 'loggy', 'email' => nil, 'org_id' => o.global_id, 'user_name' => nil, 'roles' => nil})
        expect(u.reload.settings['possibly_external_auth']).to eq(true)
      end

      it "should remove any existing connections for the org for that external_id" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'asdf'
        u = User.create
        expect(u.reload.settings['possibly_external_auth']).to eq(nil)
        res = o.link_saml_user(u, {:external_id => 'loggy'})
        expect(res).to_not eq(false)
        expect(res.record_code).to match(/^ext:/)
        expect(res.user).to eq(u)
        expect(res.data['state']).to eq({'external_id' => 'loggy', 'email' => nil, 'org_id' => o.global_id, 'user_name' => nil, 'roles' => nil})
        expect(u.reload.settings['possibly_external_auth']).to eq(true)
        expect(UserLink.links_for(u.reload).detect{|l| l['type'] == 'saml_auth'}).to_not eq(nil)

        u2 = User.create
        res = o.link_saml_user(u2, {:external_id => 'loggy'})
        expect(res).to_not eq(false)
        expect(res.record_code).to match(/^ext:/)
        expect(res.user).to eq(u2)
        expect(res.data['state']).to eq({'external_id' => 'loggy', 'email' => nil, 'org_id' => o.global_id, 'user_name' => nil, 'roles' => nil})
        expect(UserLink.links_for(u.reload).detect{|l| l['type'] == 'saml_auth'}).to eq(nil)
        expect(UserLink.links_for(u2.reload).detect{|l| l['type'] == 'saml_auth'}).to_not eq(nil)
      end
    end

    describe "unlink_saml_user" do
      it "should require valid parameters" do
        expect(Organization.unlink_saml_user(nil, nil)).to eq(false)
        u = User.create
        expect(Organization.unlink_saml_user(u, nil)).to eq(false)
        expect(Organization.unlink_saml_user(nil, 'asdf')).to eq(false)
      end
      
      it "should remove matching links" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'asdf'
        u = User.create
        link = o.link_saml_user(u, {:external_id => 'loggy'})
        expect(link).to_not eq(nil)
        res = Organization.unlink_saml_user(u, link.record_code)
        expect(res).to eq(true)
        expect(UserLink.find_by(id: link.id)).to eq(nil)
        expect(u.reload.settings['possibly_external_auth']).to eq(nil)
      end

      it "should succeed even if no links found" do
        expect(Organization.unlink_saml_user(nil, nil)).to eq(false)
        u = User.create
        expect(Organization.unlink_saml_user(u, nil)).to eq(false)
        expect(Organization.unlink_saml_user(u, 'asdf')).to eq(true)
      end
    end

    describe "link_saml_alias" do
      it "should require user" do
        o = Organization.create
        expect(GoSecure).to_not receive(:sha512)
        expect(o.link_saml_alias(nil, nil)).to eq(false)
      end

      it "should require configured org" do
        o = Organization.create
        u = User.create
        expect(GoSecure).to_not receive(:sha512)
        expect(o.link_saml_alias(u, nil)).to eq(false)
      end

      it "should remove any other aliases for the user on the org" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'whatever'
        o.save
        u = User.create
        o.add_user(u.user_name, false, false)
        o.reload
        expect(o.link_saml_alias(u, 'bacon')).to_not eq(false)
        expect(UserLink.links_for(u.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq(['bacon'])
        expect(o.link_saml_alias(u, 'cheddar')).to_not eq(false)
        expect(UserLink.links_for(u.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq(['cheddar'])
      end

      it "should remove the same alias from another user if it's attached" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'whatever'
        o.save
        u1 = User.create
        u2 = User.create
        o.add_user(u1.user_name, false, false)
        o.add_user(u2.user_name, false, false)
        o.reload
        expect(o.link_saml_alias(u1, 'bacon')).to_not eq(false)
        expect(UserLink.links_for(u1.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq(['bacon'])
        expect(UserLink.links_for(u2.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq([])
        expect(o.link_saml_alias(u2, 'bacon')).to_not eq(false)
        expect(UserLink.links_for(u1.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq([])
        expect(UserLink.links_for(u2.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq(['bacon'])
      end

      it "should return the existing link if already linked" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'whatever'
        o.save
        u = User.create
        o.add_user(u.user_name, false, false)
        o.reload
        a = o.link_saml_alias(u, 'bacon')
        expect(a).to_not eq(false)
        expect(UserLink.links_for(u.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq(['bacon'])
        b = o.link_saml_alias(u, 'bacon')
        expect(b).to_not eq(false)
        expect(b).to eq(a)
        expect(UserLink.links_for(u.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq(['bacon'])
      end

      it "should not delete priors or add alias if clear_existing=false" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'whatever'
        o.save
        u = User.create
        o.add_user(u.user_name, false, false)
        o.reload
        expect(o.link_saml_alias(u, 'bacon')).to_not eq(false)
        expect(UserLink.links_for(u.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq(['bacon'])
        expect(o.link_saml_alias(u, 'cheddar', false)).to eq(nil)
        expect(UserLink.links_for(u.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq(['bacon'])
      end

      it "should not delete from others or add alias if clear_existing=false" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'whatever'
        o.save
        u1 = User.create
        u2 = User.create
        o.add_user(u1.user_name, false, false)
        o.add_user(u2.user_name, false, false)
        o.reload
        expect(o.link_saml_alias(u1, 'bacon')).to_not eq(false)
        expect(UserLink.links_for(u1.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq(['bacon'])
        expect(UserLink.links_for(u2.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq([])
        expect(o.link_saml_alias(u2, 'bacon', false)).to eq(nil)
        expect(UserLink.links_for(u1.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq(['bacon'])
        expect(UserLink.links_for(u2.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq([])
      end

      it "should delete any existing alias if current is an empty string" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'whatever'
        o.save
        u = User.create
        o.add_user(u.user_name, false, false)
        o.reload
        expect(o.link_saml_alias(u, 'bacon')).to_not eq(false)
        expect(UserLink.links_for(u.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq(['bacon'])
        expect(o.link_saml_alias(u, '')).to eq(true)
        expect(UserLink.links_for(u.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq([])
      end

      it "should delete any existing alias if current is nil" do
        o = Organization.create
        o.settings['saml_metadata_url'] = 'whatever'
        o.save
        u = User.create
        o.add_user(u.user_name, false, false)
        o.reload
        expect(o.link_saml_alias(u, 'bacon')).to_not eq(false)
        expect(UserLink.links_for(u.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq(['bacon'])
        expect(o.link_saml_alias(u, nil)).to eq(true)
        expect(UserLink.links_for(u.reload).select{|l| l['type'] == 'saml_alias'}.map{|l| l['state']['alias']}).to eq([])
      end
    end

    describe "external_auth_for" do
      # it "should short-circuit if possibly_external_auth not set" do
      #   o1 = Organization.create
      #   u = User.create
      #   expect(UserLink).to_not receive(:links_for)
      #   expect(Organization.external_auth_for(u)).to eq(nil)
      # end

      it "should not short-circuit if possibly_external_auth is set" do
        u2 = User.create
        u2.settings['possibly_external_auth'] = true
        u2.save
        expect(UserLink).to receive(:links_for).with(u2).and_return([])
        expect(Organization.external_auth_for(u2)).to eq(nil)
      end

      it "should not return a pending org connection" do
        u = User.create
        u.settings['possibly_external_auth'] = true
        u.save
        o1 = Organization.create
        o2 = Organization.create
        o2.settings['saml_metadata_url'] = 'https://www.example.com/saml'
        o2.save
        o3 = Organization.create
        o3.settings['saml_metadata_url'] = 'https://www.example.com/saml2'
        o3.save
        o1.add_user(u.user_name, false, false)
        o2.add_user(u.user_name, true, false)
        expect(Organization.external_auth_for(u)).to eq(nil)
      end

      it "should return the first saml-configured org found" do
        u = User.create
        u.settings['possibly_external_auth'] = true
        u.save
        o1 = Organization.create
        o2 = Organization.create
        o2.settings['saml_metadata_url'] = 'https://www.example.com/saml'
        o2.save
        o3 = Organization.create
        o3.settings['saml_metadata_url'] = 'https://www.example.com/saml2'
        o3.save
        o1.add_user(u.user_name, false, false)
        o2.add_user(u.user_name, true, false)
        o3.add_user(u.user_name, false, false)
        expect(Organization.external_auth_for(u)).to eq(nil)
      end

      it "should require saml_enforced to return results" do
        u = User.create
        u.settings['possibly_external_auth'] = true
        u.save
        o1 = Organization.create
        o2 = Organization.create
        o2.settings['saml_metadata_url'] = 'https://www.example.com/saml'
        o2.settings['saml_enforced'] = 'https://www.example.com/saml2'
        o2.save
        o3 = Organization.create
        o3.settings['saml_metadata_url'] = 'https://www.example.com/saml2'
        o3.settings['saml_enforced'] = 'https://www.example.com/saml2'
        o3.save
        o1.add_user(u.user_name, false, false)
        o2.add_user(u.user_name, true, false)
        o3.add_user(u.user_name, false, false)
        expect(Organization.external_auth_for(u)).to eq(o3)
      end
    end
  end

  describe "attached_orgs" do
    it "should return an empty list without a user" do
      expect(Organization.attached_orgs(nil)).to eq([])
    end

    it "should return the orgs for the user, if any" do
      o1 = Organization.create
      o2 = Organization.create
      o3 = Organization.create
      o4 = Organization.create
      u1 = User.create
      u2 = User.create
      o1.add_user(u1.user_name, false, false)
      o2.add_supervisor(u1.user_name, false, false);
      o3.add_manager(u1.user_name, true)
      o3.add_manager(u2.user_name, false)
      expect(Organization.attached_orgs(u1).map{|o| o.except('added')}.sort_by{|o| o['id'] }).to eq([
        {
          'id' => o1.global_id, 'type' => 'user', 'eval' => false, 'sponsored' => false, 'status' => 'unchecked', 'pending' => false, "image_url"=>nil, 'name' => o1.settings['name'], 'lesson_ids' => [],
          'home_board_keys' => []
        }, {
          'id' => o2.global_id, 'type' => 'supervisor', 'extra_colors' => nil, 'pending' => false, "image_url"=>nil, 'name' => o1.settings['name'], 'lesson_ids' => [], 'home_board_keys' => [],
          'note_templates' => o1.note_templates
        }, {
          'id' => o3.global_id, 'type' => 'manager', 'extra_colors' => nil, 'admin' => false, 'full_manager' => true, "image_url"=>nil, 'name' => o1.settings['name'], 'lesson_ids' => [], 'home_board_keys' => [],
          'note_templates' => o1.note_templates
        }
      ])
      expect(Organization.attached_orgs(u2).map{|o| o.except('added')}).to eq([
        {
          'id' => o3.global_id, 'type' => 'manager', 'extra_colors' => nil, 'admin' => false, 'full_manager' => false, "image_url"=>nil, 'name' => o1.settings['name'], 'lesson_ids' => [], 'home_board_keys' => [],
          'note_templates' => o1.note_templates
        }
      ])
    end

    it "should include org records if specified" do
      o1 = Organization.create
      o2 = Organization.create
      o3 = Organization.create
      o4 = Organization.create
      u1 = User.create
      u2 = User.create
      o1.add_user(u1.user_name, false, false)
      o2.add_supervisor(u1.user_name, false, false);
      o3.add_manager(u1.user_name, true)
      o3.add_manager(u2.user_name, false)
      expect(Organization.attached_orgs(u1, true).map{|o| o.except('added')}.map{|o| o['org'] }.sort_by(&:id)).to eq([
        o1, o2, o3
      ])
      expect(Organization.attached_orgs(u2, true).map{|o| o.except('added')}.map{|o| o['org'] }).to eq([
        o3
      ])
    end

    it "should include saml settings if available" do
      o1 = Organization.create
      o1.settings['saml_metadata_url'] = 'whatever'
      o1.save
      o2 = Organization.create
      o2.settings['saml_metadata_url'] = 'whatever2'
      o2.save
      o3 = Organization.create
      o3.settings['saml_metadata_url'] = 'whatever3'
      o3.save
      o4 = Organization.create
      o4.settings['saml_metadata_url'] = 'whatever4'
      o4.save
      u1 = User.create
      o1.add_user(u1.user_name, false, false)
      o1.reload
      o1.link_saml_user(u1, {:external_id => 'sekrit', :email => 'bob@example.com'})
      u1.reload
      o2.add_supervisor(u1.user_name, false, false);
      o2.reload
      o2.link_saml_user(u1.reload, {:external_id => 'sekrit2', :user_name => 'bob'})
      o3.add_manager(u1.user_name, true)
      o3.reload
      o3.link_saml_alias(u1.reload, 'bobby@example.com')
      expect(Organization.attached_orgs(u1.reload).map{|o| o.except('added')}.sort_by{|o| o['id'] }).to eq([
        {
          'id' => o1.global_id, 'type' => 'user', 'eval' => false, 'sponsored' => false, 'status' => 'unchecked', 'pending' => false, 'name' => o1.settings['name'],"image_url"=>nil,
          'external_auth' => true, 'external_auth_connected' => true, 'external_auth_alias' => 'bob@example.com', 'lesson_ids' => [],
          'home_board_keys' => []
        }, {
          'id' => o2.global_id, 'type' => 'supervisor', 'extra_colors' => nil, 'pending' => false, 'name' => o1.settings['name'],"image_url"=>nil,
          'external_auth' => true, 'external_auth_connected' => true, 'external_auth_alias' => 'bob', 'lesson_ids' => [], 'home_board_keys' => [],
          'note_templates' => o1.note_templates
        }, {
          'id' => o3.global_id, 'type' => 'manager', 'extra_colors' => nil, 'admin' => false, 'full_manager' => true, 'name' => o1.settings['name'],"image_url"=>nil,
          'external_auth' => true, 'external_auth_alias' => 'bobby@example.com', 'lesson_ids' => [], 'home_board_keys' => [],
          'note_templates' => o1.note_templates
        }
      ])
    end

    it "should include profile settings for org users/supervisors" do
      o1 = Organization.create
      o2 = Organization.create
      o3 = Organization.create
      o4 = Organization.create
      u1 = User.create
      u2 = User.create
      o1.add_user(u1.user_name, false, false)
      o2.add_supervisor(u1.user_name, false, false);
      o3.add_manager(u1.user_name, true)
      o3.add_manager(u2.user_name, false)
      o1.settings['communicator_profile'] = {'profile_id' => 'squinch', 'template_id' => '1_1111', 'frequency' => 1000}
      o1.save
      o2.settings['supervisor_profile'] = {'profile_id' => 'squib', 'template_id' => '1_22222', 'frequency' => 2000}
      o2.save
      expect(Organization.attached_orgs(u1).map{|o| o.except('added')}.sort_by{|o| o['id'] }).to eq([
        {
          'id' => o1.global_id, 'type' => 'user', 'eval' => false, 'sponsored' => false, 'status' => 'unchecked', 'pending' => false, "image_url"=>nil, 'name' => o1.settings['name'], 'profile' => {
            'profile_id' => 'squinch', 'template_id' => '1_1111', 'frequency' => 1000
          }, 'lesson_ids' => [],
          'home_board_keys' => []
        }, {
          'id' => o2.global_id, 'type' => 'supervisor', 'extra_colors' => nil, 'pending' => false, "image_url"=>nil, 'name' => o1.settings['name'], 'profile' => {
            'profile_id' => 'squib', 'template_id' => '1_22222', 'frequency' => 2000
          }, 'lesson_ids' => [], 'home_board_keys' => [],
          'note_templates' => o1.note_templates
        }, {
          'id' => o3.global_id, 'type' => 'manager', 'extra_colors' => nil, 'admin' => false, 'full_manager' => true, "image_url"=>nil, 'name' => o1.settings['name'], 'lesson_ids' => [], 'home_board_keys' => [],
          'note_templates' => o1.note_templates
        }
      ])
    end
  end
  
  describe "matches_profile_id" do
    it "should return nil for none-type profile ids" do
      o = Organization.create
      o.settings['communicator_profile'] = {'profile_id' => 'none'}
      expect(o.matches_profile_id('communicator', 'asdf', '1_1111')).to eq(nil)
      o.settings['communicator_profile'] = {'profile_id' => 'blank'}
      expect(o.matches_profile_id('communicator', 'asdf', '1_1111')).to eq(nil)
    end

    it "should compare to the default profile id for the user type if specified" do
      o = Organization.create
      expect(o.matches_profile_id('communicator', 'asdf', '1_1111')).to eq(false)
      expect(ProfileTemplate).to receive(:default_profile_id).with('communicator').and_return('comm').exactly(3).times
      expect(ProfileTemplate).to receive(:default_profile_id).with('supervisor').and_return('sup').exactly(3).times
      o.settings['communicator_profile'] = {'profile_id' => 'default'}
      o.settings['supervisor_profile'] = {'profile_id' => 'default'}
      expect(o.matches_profile_id('communicator', 'comm', '1_1111')).to eq(true)
      expect(o.matches_profile_id('communicator', 'sup', '1_1111')).to eq(false)
      expect(o.matches_profile_id('communicator', 'default', '1_1111')).to eq(false)
      expect(o.matches_profile_id('supervisor', 'sup', '1_1111')).to eq(true)
      expect(o.matches_profile_id('supervisor', 'comm', '1_1111')).to eq(false)
      expect(o.matches_profile_id('supervisor', 'default', '1_1111')).to eq(false)
    end

    it "should compare to the template_id if there is one" do
      o = Organization.create
      o.settings['communicator_profile'] = {'profile_id' => 'whatevs', 'template_id' => '1_1111'}
      o.settings['supervisor_profile'] = {'profile_id' => 'whatevs', 'template_id' => '1_2222'}
      expect(o.matches_profile_id('communicator', 'bacon', '1_1111')).to eq(true)
      expect(o.matches_profile_id('communicator', 'cheddar', '1_1111')).to eq(true)
      expect(o.matches_profile_id('communicator', 'default', '1_2222')).to eq(false)
      expect(o.matches_profile_id('supervisor', 'cheddar', '1_2222')).to eq(true)
      expect(o.matches_profile_id('supervisor', 'bacon', '1_2222')).to eq(true)
      expect(o.matches_profile_id('supervisor', 'default', '1_1111')).to eq(false)
    end

    it "should fall back to comparing to the profile_id set for the user type on the org" do
      o = Organization.create
      o.settings['communicator_profile'] = {'profile_id' => 'bacon'}
      o.settings['supervisor_profile'] = {'profile_id' => 'cheddar'}
      expect(o.matches_profile_id('communicator', 'bacon', '1_1111')).to eq(true)
      expect(o.matches_profile_id('communicator', 'cheddar', '1_1111')).to eq(false)
      expect(o.matches_profile_id('communicator', 'default', '1_1111')).to eq(false)
      expect(o.matches_profile_id('supervisor', 'cheddar', '1_1111')).to eq(true)
      expect(o.matches_profile_id('supervisor', 'bacon', '1_1111')).to eq(false)
      expect(o.matches_profile_id('supervisor', 'default', '1_1111')).to eq(false)
    end  
  end

  describe "profile_frequency" do
    it "should return based on the setting and user type" do
      o = Organization.create
      o.settings['communicator_profile'] = {'frequency' => 12345}
      o.settings['supervisor_profile'] = {'frequency' => 98765}
      expect(o.profile_frequency('communicator')).to eq(12345)
      expect(o.profile_frequency('supervisor')).to eq(98765)
    end

    it "should have a fallback" do
      o = Organization.create
      expect(o.profile_frequency('communicator')).to eq(12.months.to_i)
      expect(o.profile_frequency('supervisor')).to eq(12.months.to_i)
    end
  end

  describe "assert_profile" do
    it "should do nothing for none or invalid ids" do
      o = Organization.create
      o.settings['supervisor_profile'] = {'profile_id' => 'none'}
      expect(ProfileTemplate).to_not receive(:find_by_code)
      o.assert_profile('communicator')
      o.assert_profile('supervisor')
    end

    it "should call process_profile for all supervisors if specified" do
      o = Organization.create(settings: {'total_licenses' => 5})
      u1 = User.create
      ue1 = UserExtra.find_or_create_by(user: u1)
      u2 = User.create
      ue2 = UserExtra.find_or_create_by(user: u2)
      u3 = User.create
      ue3 = UserExtra.find_or_create_by(user: u3)
      u4 = User.create
      ue4 = UserExtra.find_or_create_by(user: u4)
      u5 = User.create
      ue5 = UserExtra.find_or_create_by(user: u5)
      expect(UserExtra).to receive(:find_or_create_by).with(user: u1).and_return(ue1)
      expect(UserExtra).to receive(:find_or_create_by).with(user: u2).and_return(ue2)
      expect(UserExtra).to receive(:find_or_create_by).with(user: u3).and_return(ue3)
      expect(UserExtra).to receive(:find_or_create_by).with(user: u4).and_return(ue4)
      expect(UserExtra).to_not receive(:find_or_create_by).with(user: u5)
      o.add_supervisor(u1.user_name, false)
      o.add_supervisor(u2.user_name, false)
      o.add_supervisor(u3.user_name, false)
      o.add_supervisor(u4.user_name, true)
      o.add_user(u5.user_name, false, true)
      o.settings['supervisor_profile'] = {'profile_id' => 'cole'}
      o.save
      expect(ue1).to receive(:process_profile).with('cole', nil, o)
      expect(ue2).to receive(:process_profile).with('cole', nil, o)
      expect(ue3).to receive(:process_profile).with('cole', nil, o)
      expect(ue4).to receive(:process_profile).with('cole', nil, o)
      expect(ue5).to_not receive(:process_profile).with('cole', nil, o)
      o.assert_profile('supervisor')
    end

    it "should call process_profile for all communicators if specified" do
      o = Organization.create(settings: {'total_licenses' => 5})
      u1 = User.create
      ue1 = UserExtra.find_or_create_by(user: u1)
      u2 = User.create
      ue2 = UserExtra.find_or_create_by(user: u2)
      u3 = User.create
      ue3 = UserExtra.find_or_create_by(user: u3)
      u4 = User.create
      ue4 = UserExtra.find_or_create_by(user: u4)
      u5 = User.create
      ue5 = UserExtra.find_or_create_by(user: u5)
      expect(UserExtra).to_not receive(:find_or_create_by).with(user: u1)
      expect(UserExtra).to_not receive(:find_or_create_by).with(user: u2)
      expect(UserExtra).to receive(:find_or_create_by).with(user: u3).and_return(ue3)
      expect(UserExtra).to_not receive(:find_or_create_by).with(user: u4)
      expect(UserExtra).to receive(:find_or_create_by).with(user: u5).and_return(ue5)
      o.add_supervisor(u1.user_name, false)
      o.add_supervisor(u2.user_name, true)
      o.add_user(u3.user_name, false, false)
      o.add_user(u4.user_name, true, true)
      o.add_user(u5.user_name, false, true)
      pt = ProfileTemplate.create
      o.settings['communicator_profile'] = {'profile_id' => 'bacon', 'template_id' => pt.global_id}
      o.save
      expect(ue1).to_not receive(:process_profile).with('bacon', pt.global_id, o)
      expect(ue2).to_not receive(:process_profile).with('bacon', pt.global_id, o)
      expect(ue3).to receive(:process_profile).with('bacon', pt.global_id, o)
      expect(ue4).to_not receive(:process_profile).with('bacon', pt.global_id, o)
      expect(ue5).to receive(:process_profile).with('bacon', pt.global_id, o)
      o.assert_profile('communicator_profile')
    end

    it "should pass the template_id if available" do
      o = Organization.create(settings: {'total_licenses' => 5})
      u1 = User.create
      ue1 = UserExtra.find_or_create_by(user: u1)
      u2 = User.create
      ue2 = UserExtra.find_or_create_by(user: u2)
      u3 = User.create
      ue3 = UserExtra.find_or_create_by(user: u3)
      u4 = User.create
      ue4 = UserExtra.find_or_create_by(user: u4)
      u5 = User.create
      ue5 = UserExtra.find_or_create_by(user: u5)
      expect(UserExtra).to receive(:find_or_create_by).with(user: u1).and_return(ue1)
      expect(UserExtra).to receive(:find_or_create_by).with(user: u2).and_return(ue2)
      expect(UserExtra).to receive(:find_or_create_by).with(user: u3).and_return(ue3)
      expect(UserExtra).to receive(:find_or_create_by).with(user: u4).and_return(ue4)
      expect(UserExtra).to_not receive(:find_or_create_by).with(user: u5)
      o.add_supervisor(u1.user_name, false)
      o.add_supervisor(u2.user_name, false)
      o.add_supervisor(u3.user_name, false)
      o.add_supervisor(u4.user_name, true)
      o.add_user(u5.user_name, false, true)
      pt = ProfileTemplate.create
      o.settings['supervisor_profile'] = {'profile_id' => 'bacon', 'template_id' => pt.global_id}
      o.save
      expect(ue1).to receive(:process_profile).with('bacon', pt.global_id, o)
      expect(ue2).to receive(:process_profile).with('bacon', pt.global_id, o)
      expect(ue3).to receive(:process_profile).with('bacon', pt.global_id, o)
      expect(ue4).to receive(:process_profile).with('bacon', pt.global_id, o)
      expect(ue5).to_not receive(:process_profile).with('bacon', pt.global_id, o)
      o.assert_profile('supervisor')
    end
  end

  describe "home_board_keys" do
    it "should return an empty list by default" do
      o = Organization.create
      expect(o.home_board_keys).to eq([])
    end

    it "should return legacy home board as single list" do
      o = Organization.create
      o.settings['default_home_board'] = {'key' => 'asdf'}
      expect(o.home_board_keys).to eq(['asdf'])
    end

    it "should return latest home board list as parsed by user" do
      o = Organization.create
      o.settings['default_home_board'] = {'key' => 'old'}
      o.settings['default_home_boards'] = [{'key' => 'new1'}, {'key' => 'new2'}]
      expect(o.home_board_keys).to eq(['new1', 'new2'])
    end

    it "should delete the legacy hopme board when updating" do
      o = Organization.create
      o.settings['default_home_board'] = {'key' => 'asdf'}
      o.save
      u = User.create
      b1 = Board.create(user: u, public: true)
      b2 = Board.create(user: u, public: true)
      b3 = Board.create(user: u)
      o.process({'home_board_keys' => [b1.key, b2.key, b3.key]}, {'updater' => u})
      expect(o.home_board_keys).to eq([b1.key, b2.key])
      expect(o.settings['default_home_board']).to eq(nil)
    end

    it "should keep existing home board keys if re-entered, even if no longer allowed" do
      o = Organization.create
      o.settings['default_home_board'] = {'key' => 'asdf'}
      o.save
      u = User.create
      b1 = Board.create(user: u, public: true)
      b2 = Board.create(user: u, public: true)
      b3 = Board.create(user: u)
      o.process({'home_board_keys' => [b1.key, b2.key, b3.key]}, {'updater' => u})
      expect(o.home_board_keys).to eq([b1.key, b2.key])
      expect(o.settings['default_home_board']).to eq(nil)
      expect(o.settings['default_home_boards']).to_not eq(nil)
      b2.public = false
      b2.save
      o.process({'home_board_keys' => [b1.key, b2.key, b3.key]}, {'updater' => u})
      expect(o.home_board_keys).to eq([b1.key, b2.key])
    end
  end

  describe "start codes" do
    describe "activation_code" do
      it "should allow generating a code on an org" do
        o = Organization.create
        code = Organization.activation_code(o, {'user_type' => 'communicator'})
        expect(code).to_not eq(nil)
        rnd = "1#{code[-11..-8]}"
        o.reload
        expect(o.settings['activation_settings'].keys).to eq([rnd])
      end

      it "should allow generating a supervisor code on an org" do
        o = Organization.create
        code = Organization.activation_code(o, {'user_type' => 'supporter'})
        expect(code).to_not eq(nil)
        rnd = "2#{code[-11..-8]}"
        o.reload
        expect(o.settings['activation_settings'].keys).to eq([rnd])
      end

      it "should allow generating a code on a user" do
        u = User.create
        code = Organization.activation_code(u, {'user_type' => 'communicator'})
        expect(code).to_not eq(nil)
        rnd = "9#{code[-11..-8]}"
        u.reload
        expect(u.settings['activation_settings'].keys).to eq([rnd])
      end

      it "should allow generating multiple codes" do
        o = Organization.create
        code = Organization.activation_code(o, {'user_type' => 'communicator'})
        expect(code).to_not eq(nil)
        rnd = "1#{code[-11..-8]}"
        o.reload
        expect(o.settings['activation_settings'].keys).to eq([rnd])

        code2 = Organization.activation_code(o, {'user_type' => 'supporter'})
        expect(code2).to_not eq(nil)
        rnd2 = "2#{code2[-11..-8]}"
        o.reload
        expect(o.settings['activation_settings'].keys).to eq([rnd, rnd2])
      end

      it "should allow proposing a custom start code" do
        o = Organization.create
        code = Organization.activation_code(o, {'user_type' => 'communicator', 'proposed_code' => 't292oofao'})
        expect(code).to_not eq(nil)
        expect(code).to eq('t292oofao')
        ac = ActivationCode.lookup('t292oofao')
        expect(ac).to_not eq(nil)
        o.reload
        expect(o.settings['activation_settings'].keys).to eq(["a#{ac.id}"])
      end

      it "should allow a short custom start code" do
        o = Organization.create
        expect { Organization.activation_code(o, {'user_type' => 'communicator', 'proposed_code' => 'tt'}) }.to raise_error('code is too short')
      end

      it "should allow a custom start code that starts with a number" do
        o = Organization.create
        expect { Organization.activation_code(o, {'user_type' => 'communicator', 'proposed_code' => '4agag4g4tt'}) }.to raise_error('code must start with a letter')
      end

      it "should not allow repeating custom start codes" do
        o = Organization.create
        ac_id = ActivationCode.generate('t292oofao', o)
        expect { Organization.activation_code(o, {'user_type' => 'communicator', 'proposed_code' => 't292oofao'}) }.to raise_error('code is taken')
      end

      it "should allow saving preferences on a start code" do
        o = Organization.create
        code = Organization.activation_code(o, {'user_type' => 'supporter', 'limit' => 4, 'locale' => 'es'})
        expect(code).to_not eq(nil)
        rnd = "2#{code[-11..-8]}"
        o.reload
        expect(o.settings['activation_settings'].keys).to eq([rnd])
        expect(o.settings['activation_settings'][rnd]).to eq({
          'user_type' => 'supporter',
          'limit' => 4,
          'locale' => 'es'
        })
      end

      it "should allow saving preferences on a custom start code" do
        o = Organization.create
        code = Organization.activation_code(o, {
          'user_type' => 'communicator', 
          'proposed_code' => 't292oofao',
          'symbol_library' => 'twemoji'
        })
        expect(code).to_not eq(nil)
        expect(code).to eq('t292oofao')
        ac = ActivationCode.lookup('t292oofao')
        expect(ac).to_not eq(nil)
        o.reload
        expect(o.settings['activation_settings'].keys).to eq(["a#{ac.id}"])
        expect(o.settings['activation_settings']["a#{ac.id}"]).to eq({
          'code' => 't292oofao',
          'symbol_library' => 'twemoji'
        })
      end

      it "should allow regenerating a start code from a hash index" do
        o = Organization.create
        code = Organization.activation_code(o, {'user_type' => 'communicator'})
        expect(code).to_not eq(nil)
        rnd = "1#{code[-11..-8]}"
        o.reload
        expect(o.settings['activation_settings'].keys).to eq([rnd])

        code2 = Organization.activation_code(o, {'user_type' => 'communicator', 'proposed_code' => 't292oofao'})
        expect(code2).to_not eq(nil)
        expect(code2).to eq('t292oofao')
        ac = ActivationCode.lookup('t292oofao')
        expect(ac).to_not eq(nil)
        o.reload
        expect(o.settings['activation_settings'].keys).to eq([rnd, "a#{ac.id}"])

        expect(Organization.activation_code(o, {'rnd' => rnd})).to eq(code)
        expect(Organization.activation_code(o, {'rnd' => "a#{ac.id}"})).to eq(code2)
      end
    end
  
    describe "start_codes" do
      it "should return start codes saved on an org" do
        o = Organization.create
        code = Organization.activation_code(o, {'user_type' => 'communicator', 'locale' => 'es'})
        expect(code).to_not eq(nil)
        rnd = "1#{code[-11..-8]}"
        o.reload
        expect(o.settings['activation_settings'].keys).to eq([rnd])

        code2 = Organization.activation_code(o, {'user_type' => 'communicator', 'locale' => 'fr', 'symbol_library' => 'pcs', 'bacon' => 2, 'proposed_code' => 't292oofao'})
        expect(code2).to_not eq(nil)
        expect(code2).to eq('t292oofao')
        ac = ActivationCode.lookup('t292oofao')
        expect(ac).to_not eq(nil)
        o.reload
        expect(o.settings['activation_settings'].keys).to eq([rnd, "a#{ac.id}"])

        expect(Organization.activation_code(o, {'rnd' => rnd})).to eq(code)
        expect(Organization.activation_code(o, {'rnd' => "a#{ac.id}"})).to eq(code2)
        expect(Organization.start_codes(o)).to eq([
          {
            code: code,
            disabled: false,
            locale: 'es',
            v: Organization.start_code_verifier(o)
          },
          {
            code: code2,
            disabled: false,
            locale: 'fr',
            symbol_library: 'pcs',
            v: Organization.start_code_verifier(o)
          }
        ])
      end
      
      it "should return start codes saved on a user" do
        u = User.create
        b = Board.create(user: u, public: true)
        code = Organization.activation_code(u, {'user_type' => 'communicator'})
        expect(code).to_not eq(nil)
        rnd = "9#{code[-11..-8]}"
        u.reload
        expect(u.settings['activation_settings'].keys).to eq([rnd])

        code2 = Organization.activation_code(u, {'user_type' => 'communicator', 'home_board_key' => b.key})
        expect(code2).to_not eq(nil)
        rnd2 = "9#{code2[-11..-8]}"
        u.reload
        expect(u.settings['activation_settings'].keys).to eq([rnd, rnd2])
        
        expect(Organization.start_codes(u)).to eq([
          {
            code: code,
            disabled: false,
            v: Organization.start_code_verifier(u)

          },
          {
            code: code2,
            disabled: false,
            home_board_key: b.key,
            v: Organization.start_code_verifier(u)
          }
        ])
      end
    end

    describe "start_code_verifier / valid_start_code_verifier?" do
      # LL-4e243f3e16: the share-link verifier was a brute-forceable 5-char hash.
      it "should generate a 16-char verifier by default" do
        o = Organization.create
        v = Organization.start_code_verifier(o)
        expect(v.length).to eq(16)
        full = GoSecure.sha512(Webhook.get_record_code(o), 'start_code_verifier')
        expect(v).to eq(full[0, 16])
      end

      it "should accept the current 16-char verifier" do
        o = Organization.create
        expect(Organization.valid_start_code_verifier?(o, Organization.start_code_verifier(o))).to eq(true)
      end

      it "should still accept the legacy 5-char verifier for already-issued links" do
        o = Organization.create
        legacy = GoSecure.sha512(Webhook.get_record_code(o), 'start_code_verifier')[0, 5]
        expect(Organization.valid_start_code_verifier?(o, legacy)).to eq(true)
      end

      it "should reject a wrong, blank, nil, or truncated verifier" do
        o = Organization.create
        expect(Organization.valid_start_code_verifier?(o, 'nope')).to eq(false)
        expect(Organization.valid_start_code_verifier?(o, '')).to eq(false)
        expect(Organization.valid_start_code_verifier?(o, nil)).to eq(false)
        # a 4-char prefix (shorter than the legacy length) must not validate
        full = GoSecure.sha512(Webhook.get_record_code(o), 'start_code_verifier')
        expect(Organization.valid_start_code_verifier?(o, full[0, 4])).to eq(false)
      end
    end

    describe "parse_activation_code" do
      it "should return a valid start code" do
        o = Organization.create
        code = Organization.activation_code(o, {})
        expect(code).to_not eq(nil)
        rnd = "1#{code[-11..-8]}"
        res = Organization.parse_activation_code(code)
        expect(res).to_not eq(false)
        expect(res[:disabled]).to_not eq(true)
        expect(res[:target]).to eq(o)
        expect(res[:user_type]).to eq('communicator')
        expect(res[:key]).to eq(rnd)
      end

      it "should return false on an invalid start code" do
        o = Organization.create
        code = Organization.activation_code(o, {})
        expect(code).to_not eq(false)
        rnd = "1#{code[-11..-8]}"
        expect(Organization.parse_activation_code(code + 'a')).to eq(false)
        expect(Organization.parse_activation_code('a')).to eq(false)
      end

      it "should return a valid custom start code" do
        o = Organization.create
        code = Organization.activation_code(o, {'proposed_code' => 'x347t2ot2'})
        expect(code).to_not eq(nil)
        ac = ActivationCode.lookup(code)
        rnd = "a#{ac.id}"
        res = Organization.parse_activation_code(code)
        expect(res).to_not eq(false)
        expect(res[:disabled]).to_not eq(true)
        expect(res[:target]).to eq(o)
        expect(res[:user_type]).to eq('communicator')
        expect(res[:key]).to eq(rnd)
      end

      # Start codes schedule copy_to_home_board with a shallow request and the code's (or the org's)
      # symbol library (organization.rb:2087-2150). Decision (Traci, 2026-12-07): a non-default library
      # gets a FULL copy in that library; no library keeps the shallow clone. These run the job the
      # code schedules, with exactly the arguments it scheduled.
      def capture_home_board_job
        scheduled = {}
        allow(Progress).to receive(:schedule).and_wrap_original do |orig, *args, **kwargs|
          if args[1] == :copy_to_home_board
            scheduled[:args] = args
            scheduled[:kwargs] = kwargs
            scheduled[:progress] = Progress.create(settings: {})
          else
            orig.call(*args, **kwargs)
          end
        end
        scheduled
      end

      def start_code_home_board_job(library)
        o = Organization.create
        manager = User.create
        o.add_manager(manager.user_name)
        b1 = Board.create(user: manager, public: true)
        o.process({'home_board_keys' => [b1.key]}, {'updater' => manager})
        opts = {'home_board_key' => b1.key}
        opts['symbol_library'] = library if library
        code = Organization.activation_code(o.reload, opts)
        new_user = User.create
        scheduled = capture_home_board_job
        res = Organization.parse_activation_code(code, new_user)
        expect(scheduled[:args]).to_not eq(nil)
        [scheduled[:args], b1, res, scheduled]
      end

      it "makes a full copy in the start code's symbol library" do
        scheduled, b1 = start_code_home_board_job('arasaac')
        user = scheduled[0]
        expect(user).to receive(:copy_board_links) do |opts|
          expect(opts[:swap_library]).to eq('arasaac')
          {}
        end
        user.copy_to_home_board(*scheduled[2..])
        home = Board.find_by_path(User.find(user.id).settings['preferences']['home_board']['id'])
        expect(home.instance_variable_get('@sub_id')).to eq(nil)
        expect(home.parent_board).to eq(b1)
      end

      # CHARACTERIZATION (passes before the fix): no library, or the default 'opensymbols' (H1).
      [nil, 'opensymbols'].each do |library|
        it "keeps the shallow clone for a start code with symbol library #{library.inspect}" do
          scheduled, b1 = start_code_home_board_job(library)
          user = scheduled[0]
          expect(user).to_not receive(:copy_board_links)
          user.copy_to_home_board(*scheduled[2..])
          expect(user.settings['preferences']['home_board']['id']).to eq("#{b1.global_id}-#{user.global_id}")
        end
      end

      # Decision H3: signup must not wait for a full copy. The code hands back no :progress (which
      # signup tracks before it finishes, routes/index.js, routes/register.js), runs the copy in the
      # background, records it as a pending signup copy (lib/signup_copies.rb) so the board picker
      # waits for it, and asks the job not to replace a home board chosen meanwhile. RED before the fix.
      it "runs a start code's full copy in the background without holding signup" do
        scheduled, b1, res, sched = start_code_home_board_job('arasaac')
        expect(res[:progress]).to eq(nil)
        expect(res[:home_board_progress]).to eq(sched[:progress])
        expect(scheduled[2]['only_if_unset']).to eq(true)
        expect(SignupCopies.pending(scheduled[0]).keys).to eq([b1.key])
      end

      # CHARACTERIZATION (passes before the fix): no library, signup waits on the shallow-clone job as today.
      it "still hands signup the shallow-clone job for a start code with no symbol library" do
        scheduled, b1, res, sched = start_code_home_board_job(nil)
        expect(res[:progress]).to eq(sched[:progress])
        expect(scheduled[2]['only_if_unset']).to eq(nil)
      end

      # Review M4: a USER-owned start code only needs view access to its home board
      # (organization.rb activation_code). A full copy is made only of a board the code's owner may hand
      # out (public, or one they can share); otherwise the new user gets today's shallow clone.
      def user_start_code_job(board_owner_is_code_owner)
        supervisor = User.create
        owner = board_owner_is_code_owner ? supervisor : User.create
        b1 = Board.create(user: owner)
        b1.share_with(supervisor) unless board_owner_is_code_owner
        User.find(supervisor.id).update_available_boards
        expect(b1.reload.allows?(supervisor.reload, 'view')).to eq(true)
        code = Organization.activation_code(supervisor, {'home_board_key' => b1.key, 'symbol_library' => 'arasaac'})
        new_user = User.create
        scheduled = capture_home_board_job
        Organization.parse_activation_code(code, new_user)
        expect(scheduled[:args]).to_not eq(nil)
        [scheduled[:args], b1]
      end

      it "makes a full copy for a user-owned start code of the code owner's own board" do
        scheduled, b1 = user_start_code_job(true)
        user = scheduled[0]
        expect(user).to receive(:copy_board_links).and_return({})
        user.copy_to_home_board(*scheduled[2..])
        home = Board.find_by_path(User.find(user.id).settings['preferences']['home_board']['id'])
        expect(home.instance_variable_get('@sub_id')).to eq(nil)
      end

      it "does not turn view access to a third party's board into a full copy through a user-owned start code" do
        scheduled, b1 = user_start_code_job(false)
        user = scheduled[0]
        expect(user).to_not receive(:copy_board_links)
        expect(scheduled[4]).to eq(nil)
      end

      it "should return false on an invalid custom start code" do
        o = Organization.create
        code = Organization.activation_code(o, {'proposed_code' => 'x347t2ot2'})
        expect(Organization.parse_activation_code(code + 'a')).to eq(false)
        expect(Organization.parse_activation_code('a')).to eq(false)
      end

      it "should add a user to an org if passed" do
        o = Organization.create
        code = Organization.activation_code(o, {})
        expect(code).to_not eq(nil)
        u = User.create
        expect(o.user?(u)).to eq(false)
        res = Organization.parse_activation_code(code, u)
        o.reload
        expect(o.user?(u)).to eq(true)
      end

      it "should add a supervisor to the passed user" do
        s = User.create
        code = Organization.activation_code(s, {})
        expect(code).to_not eq(nil)
        u = User.create
        expect(u.supervisor_user_ids).to eq([])
        res = Organization.parse_activation_code(code, u)
        u.reload
        expect(u.supervisor_user_ids).to eq([s.global_id])
      end

      it "should add specified supervisors to an org add" do
        o = Organization.create
        s1 = User.create
        s2 = User.create
        code = Organization.activation_code(o, {'supervisors' => [s1.global_id, s2.global_id]})
        expect(code).to_not eq(nil)
        u = User.create
        expect(o.user?(u)).to eq(false)
        res = Organization.parse_activation_code(code, u)
        expect(!!res).to_not eq(false)
        o.reload
        expect(o.user?(u)).to eq(true)
        u.reload
        expect(u.supervisor_user_ids).to match_array([s1.global_id, s2.global_id])
      end

      it "should update user with start code settings" do
        o = Organization.create
        code = Organization.activation_code(o, {'user_type' => 'supporter', 'locale' => 'es', 'symbol_library' => 'twemoji'})
        expect(code).to_not eq(nil)
        u = User.create
        expect(o.supervisor?(u)).to eq(false)
        res = Organization.parse_activation_code(code, u)
        expect(!!res).to_not eq(false)
        o.reload
        expect(o.supervisor?(u)).to eq(true)
        expect(u.settings['preferences']['role']).to eq('supporter')
        expect(u.settings['preferences']['locale']).to eq('es')
        expect(u.settings['preferences']['preferred_symbols']).to eq('twemoji')
      end

      # A sponsored premium-symbols code at an organization with no extras left: add_user (or
      # add_supervisor) takes the seat, then add_extras_to_user raises "no extras available"
      # (total_extras defaults to 0). The rest of the code's setup used to be skipped: its usage
      # counter, supervisors, role and locale (docs/task-management/2026-12-30_start-code-partial-apply.md).
      # RED before the fix.
      describe "when the code's premium symbols cannot be granted" do
        it "still applies the rest of a communicator code" do
          o = Organization.create
          o.settings['total_licenses'] = 2
          o.settings['total_extras'] = 0
          o.save
          s = User.create
          code = Organization.activation_code(o, {'user_type' => 'communicator', 'premium' => true, 'premium_symbols' => true,
            'locale' => 'es', 'supervisors' => [s.global_id], 'limit' => 1})
          u = User.create
          u.settings['pending'] = true
          u.save
          res = nil
          expect { res = Organization.parse_activation_code(code, u) }.not_to raise_error
          expect(res).to be_a(Hash)
          expect(res[:disabled]).to eq(false)
          o.reload
          expect(o.user?(u)).to eq(true)
          expect(o.sponsored_user?(u)).to eq(true)
          u = User.find(u.id)
          # What add_user wrote through its own copy of the user (update_subscription_organization)
          # survives the later save of this one.
          expect(u.settings['subscription']['added_org_id']).to eq(o.global_id)
          expect(u.settings['pending']).to eq(false)
          expect(u.settings['preferences']['role']).to eq('communicator')
          expect(u.settings['preferences']['locale']).to eq('es')
          expect(u.supervisor_user_ids).to eq([s.global_id])
          expect((u.settings['activations'] || []).length).to eq(1)
          # The usage counter is saved, so a code limited to one use is now used up.
          expect(Organization.parse_activation_code(code)[:disabled]).to eq(true)
        end

        it "still applies the rest of a supporter code" do
          o = Organization.create
          o.settings['total_supervisor_licenses'] = 2
          o.settings['total_extras'] = 0
          o.save
          code = Organization.activation_code(o, {'user_type' => 'supporter', 'premium' => true, 'premium_symbols' => true,
            'locale' => 'fr', 'limit' => 1})
          u = User.create
          u.settings['pending'] = true
          u.save
          res = nil
          expect { res = Organization.parse_activation_code(code, u) }.not_to raise_error
          expect(res).to be_a(Hash)
          o.reload
          expect(o.supervisor?(u)).to eq(true)
          u = User.find(u.id)
          expect(u.settings['possibly_premium_supporter']).to eq(true)
          # add_supervisor clears 'pending' through its own copy of the user.
          expect(u.settings['pending']).to eq(false)
          expect(u.settings['preferences']['role']).to eq('supporter')
          expect(u.settings['preferences']['locale']).to eq('fr')
          expect(Organization.parse_activation_code(code)[:disabled]).to eq(true)
        end

        # A failure on an account the organization did not attach (add_supervisor reschedules
        # itself on a stale record and makes no link) is passed on as before, so callers keep
        # treating it as not applied.
        it "passes the failure on when the account is not attached" do
          o = Organization.create
          o.settings['total_licenses'] = 2
          o.save
          code = Organization.activation_code(o, {'user_type' => 'communicator', 'premium' => true, 'premium_symbols' => true})
          u = User.create
          allow_any_instance_of(Organization).to receive(:add_extras_to_user).and_raise("user not attached to org")
          allow_any_instance_of(Organization).to receive(:user?).and_return(false)
          allow_any_instance_of(Organization).to receive(:supervisor?).and_return(false)
          expect { Organization.parse_activation_code(code, u) }.to raise_error("user not attached to org")
        end

        # Add Start Code after signup goes through supervisor_key 'start-<code>'
        # (User#apply_supervisor_key, SupervisorKeyProcessor#process_start), which swallowed the
        # raise and then saved the stale record over the attach settings.
        it "still applies the rest of a code entered with Add Start Code" do
          o = Organization.create
          o.settings['total_licenses'] = 2
          o.settings['total_extras'] = 0
          o.save
          code = Organization.activation_code(o, {'user_type' => 'communicator', 'premium' => true, 'premium_symbols' => true,
            'locale' => 'es', 'limit' => 1})
          u = User.create
          u.process({'supervisor_key' => "start-#{code}"})
          expect(o.reload.user?(u)).to eq(true)
          u = User.find(u.id)
          expect(u.settings['subscription']['added_org_id']).to eq(o.global_id)
          expect(u.settings['preferences']['locale']).to eq('es')
          expect(Organization.parse_activation_code(code)[:disabled]).to eq(true)
        end
      end

      it "should set beta_program_access from org default when activating a start code" do
        o = Organization.create
        code = Organization.activation_code(o, {})
        u = User.create
        u.settings['preferences']['beta_program_access'] = true
        u.save!
        o.settings['default_beta_program_access'] = false
        o.save!
        Organization.parse_activation_code(code, u)
        u.reload
        expect(u.settings['preferences']['beta_program_access']).to eq(false)
      end

      it "should keep beta_program_access true when org default is unset" do
        o = Organization.create
        code = Organization.activation_code(o, {})
        u = User.create
        Organization.parse_activation_code(code, u)
        u.reload
        expect(u.settings['preferences']['beta_program_access']).to eq(true)
      end

      it "should copy a new home board for the user if tied to the start code" do
        o = Organization.create
        s = User.create
        b = Board.create(user: s, public: true)
        b2 = Board.create(user: s, public: true)
        o.process({:home_board_keys => [b.key, b2.key]}, {updater: s})
        expect(o.home_board_keys).to eq([b.key, b2.key])
        code = Organization.activation_code(o, {'user_type' => 'communicator', 'home_board_key' => b2.key})

        u = User.create
        res = Organization.parse_activation_code(code, u)
        Worker.process_queues
        expect(!!res).to_not eq(false)
        o.reload
        expect(o.user?(u)).to eq(true)
        u.reload
        expect(u.settings['preferences']['home_board']).to_not eq(nil)
        brd = Board.find_by_path(u.settings['preferences']['home_board']['key'])
        expect(brd).to_not eq(b)
        expect(u.settings['preferences']['home_board']['key']).to_not eq(b.key)
        expect(brd.instance_variable_get('@sub_id')).to eq(u.global_id)
        expect(brd).to eq(b2)
      end

      it "should copy the default home board for the user if no home board set on the start code" do
        o = Organization.create
        s = User.create
        b = Board.create(user: s, public: true)
        o.process({:home_board_key => b.key}, {updater: s})
        expect(o.home_board_keys).to eq([b.key])
        code = Organization.activation_code(o, {'user_type' => 'communicator'})

        u = User.create
        res = Organization.parse_activation_code(code, u)
        Worker.process_queues
        expect(!!res).to_not eq(false)
        o.reload
        expect(o.user?(u)).to eq(true)
        u.reload
        expect(u.settings['preferences']['home_board']).to_not eq(nil)
        brd = Board.find_by_path(u.settings['preferences']['home_board']['key'])
        expect(u.settings['preferences']['home_board']['key']).to_not eq(b.key)
        expect(brd).to eq(b)
        expect(brd.instance_variable_get('@sub_id')).to eq(u.global_id)
      end

      it "should not copy a home board if the user already has a home board set" do
        o = Organization.create
        s = User.create
        b = Board.create(user: s, public: true)
        o.process({:home_board_key => b.key}, {updater: s})
        expect(o.home_board_keys).to eq([b.key])
        code = Organization.activation_code(o, {'user_type' => 'communicator'})

        u = User.create
        u.process({'preferences' => {'home_board' => {'key' => b.key, 'id' => b.global_id}}})
        expect(u.settings['preferences']['home_board']).to_not eq(nil)
        res = Organization.parse_activation_code(code, u)
        expect(!!res).to_not eq(false)
        o.reload
        expect(o.user?(u)).to eq(true)
        expect(u.settings['preferences']['home_board']).to_not eq(nil)
        brd = Board.find_by_path(u.settings['preferences']['home_board']['key'])
        expect(brd).to eq(b)
        expect(brd.parent_board).to eq(nil)
      end

      it "should not set a home board for a supervisor type" do
        o = Organization.create
        s = User.create
        b = Board.create(user: s, public: true)
        o.process({:home_board_key => b.key}, {updater: s})
        expect(o.home_board_keys).to eq([b.key])
        code = Organization.activation_code(o, {'user_type' => 'supporter'})

        u = User.create
        res = Organization.parse_activation_code(code, u)
        expect(!!res).to_not eq(false)
        o.reload
        expect(o.supervisor?(u)).to eq(true)
        expect(u.settings['preferences']['home_board']).to eq(nil)
      end

      it "should not copy a new home board if the specified board isn't in the org's list" do
        o = Organization.create
        s = User.create
        b2 = Board.create(user: s, public: true)
        o.process({:home_board_key => b2.key}, {updater: s})
        code = Organization.activation_code(o, {'user_type' => 'communicator', 'home_board_key' => b2.key})
        o.process({:home_board_key => nil}, {updater: s})

        u = User.create
        res = Organization.parse_activation_code(code, u)
        expect(!!res).to_not eq(false)
        o.reload
        expect(o.user?(u)).to eq(true)
        expect(u.settings['preferences']['home_board']).to eq(nil)
      end

      it "should not copy a new home board if the specified board isn't available for the supervisor" do
        s = User.create
        u2 = User.create
        b = Board.create(user: u2, public: true)
        code = Organization.activation_code(s, {'home_board_key' => b.global_id})
        b.public = false
        b.save
        expect(code).to_not eq(nil)
        u = User.create
        expect(u.supervisor_user_ids).to eq([])
        res = Organization.parse_activation_code(code, u)
        u.reload
        expect(u.supervisor_user_ids).to eq([s.global_id])
        expect(u.settings['preferences']['home_board']).to eq(nil)
      end

      it "should copy a new home board if the specified board is available for the supervisor" do
        s = User.create
        b = Board.create(user: s)
        code = Organization.activation_code(s, {'home_board_key' => b.global_id})
        expect(code).to_not eq(nil)
        u = User.create
        expect(u.supervisor_user_ids).to eq([])
        res = Organization.parse_activation_code(code, u)
        Worker.process_queues
        u.reload
        expect(u.supervisor_user_ids).to eq([s.global_id])
        expect(u.settings['preferences']['home_board']).to_not eq(nil)
        brd = Board.find_by_path(u.settings['preferences']['home_board']['key'])
        expect(u.settings['preferences']['home_board']['key']).to_not eq(b.key)
        expect(brd).to eq(b)
        expect(brd.instance_variable_get('@sub_id')).to eq(u.global_id)
      end

      it "should record the activation for the user" do
        o = Organization.create
        code = Organization.activation_code(o, {})
        expect(code).to_not eq(nil)
        u = User.create
        expect(o.user?(u)).to eq(false)
        res = Organization.parse_activation_code(code, u)
        o.reload
        expect(o.user?(u)).to eq(true)
        expect(u.settings['activations']).to_not eq(nil)
        expect(u.settings['activations'].length).to eq(1)
        expect(u.settings['activations'][0]['code']).to eq(code)
        expect(u.settings['activations'][0]['ts']).to be > 5.seconds.ago.to_i
        expect(u.settings['activations'][0]['ts']).to be < 5.seconds.from_now.to_i
      end

      it "should not allow an expired activation" do
        o = Organization.create
        code = Organization.activation_code(o, {'expires' => 5.minutes.ago.to_i})
        expect(code).to_not eq(nil)
        u = User.create
        expect(o.user?(u)).to eq(false)
        res = Organization.parse_activation_code(code, u)
        o.reload
        expect(o.user?(u)).to eq(false)
        expect(res).to_not eq(nil)
        expect(res[:disabled]).to eq(true)
      end

      it "should not allow an activation that has exceeded its limit" do
        o = Organization.create
        code = Organization.activation_code(o, {'limit' => 1})
        expect(code).to_not eq(nil)
        u = User.create
        expect(o.user?(u)).to eq(false)
        res = Organization.parse_activation_code(code, u)
        expect(res).to_not eq(nil)
        expect(res[:disabled]).to eq(false)
        o.reload
        expect(o.user?(u)).to eq(true)

        u2 = User.create        
        res = Organization.parse_activation_code(code, u2)
        expect(res).to_not eq(nil)
        expect(res[:disabled]).to eq(true)
        o.reload
        expect(o.user?(u2)).to eq(false)
      end

      it "should not allow a disabled code" do
        o = Organization.create
        code = Organization.activation_code(o, {})
        expect(code).to_not eq(nil)
        rnd = "1#{code[-11..-8]}"
        o.reload

        Organization.remove_start_code(o, code)
        o.reload
        expect(o.settings['activation_settings'][rnd]['disabled']).to eq(true)

        u2 = User.create        
        res = Organization.parse_activation_code(code, u2)
        expect(res).to_not eq(nil)
        expect(res[:disabled]).to eq(true)
        o.reload
        expect(o.user?(u2)).to eq(false)
      end
    end

    describe "remove_start_code" do
      it "should disable a start code" do
        o = Organization.create
        code = Organization.activation_code(o, {})
        expect(code).to_not eq(nil)
        rnd = "1#{code[-11..-8]}"
        o.reload

        u = User.create        
        res = Organization.parse_activation_code(code, u)
        expect(res).to_not eq(nil)
        expect(res[:disabled]).to_not eq(true)
        o.reload
        expect(o.user?(u)).to eq(true)

        Organization.remove_start_code(o, code)
        o.reload
        expect(o.settings['activation_settings'][rnd]['disabled']).to eq(true)
        res = Organization.parse_activation_code(code)
        expect(res).to_not eq(false)
        expect(res[:disabled]).to eq(true)
        expect(res[:target]).to eq(o)
        expect(res[:user_type]).to eq('communicator')
        expect(res[:key]).to eq(rnd)

        u2 = User.create        
        res = Organization.parse_activation_code(code, u2)
        expect(res).to_not eq(nil)
        expect(res[:disabled]).to eq(true)
        o.reload
        expect(o.user?(u2)).to eq(false)
      end

      it "should return false on missing start code" do
        o = Organization.create
        code = Organization.activation_code(o, {})
        expect(code).to_not eq(nil)
        rnd = "1#{code[-11..-8]}"
        o.reload

        expect(Organization.remove_start_code(o, 'asdf')).to eq(false)
        expect(Organization.remove_start_code(o, code + 'a')).to eq(false)
      end
    end
  end

  describe "data_policy" do
    it "should return empty hash by default" do
      o = Organization.create
      expect(o.data_policy).to eq({})
    end

    it "should return stored data policy" do
      o = Organization.create
      o.settings['data_policy'] = {'geo_logging_allowed' => false}
      o.save
      expect(o.data_policy).to eq({'geo_logging_allowed' => false})
    end

    it "should update data policy with audit trail" do
      o = Organization.create
      u = User.create
      o.update_data_policy({
        'geo_logging_allowed' => false,
        'retention_months' => 24
      }, u)
      o.save

      expect(o.data_policy['geo_logging_allowed']).to eq(false)
      expect(o.data_policy['retention_months']).to eq(24)
      expect(o.data_policy['updated_by']).to eq(u.global_id)
      expect(o.data_policy['updated_at']).to_not be_nil
      expect(o.data_policy_version).to eq(1)

      audit = AuditEvent.last
      expect(audit.data['type']).to eq('data_policy_update')
      expect(audit.data['organization_id']).to eq(o.global_id)
    end

    it "should increment version on each update" do
      o = Organization.create
      u = User.create
      o.update_data_policy({'geo_logging_allowed' => false}, u)
      o.save
      expect(o.data_policy_version).to eq(1)

      o.update_data_policy({'retention_months' => 12}, u)
      o.save
      expect(o.data_policy_version).to eq(2)
    end

    it "should only accept valid policy keys" do
      o = Organization.create
      u = User.create
      o.update_data_policy({
        'geo_logging_allowed' => false,
        'evil_key' => 'injected',
        'retention_months' => 12
      }, u)
      o.save

      expect(o.data_policy['geo_logging_allowed']).to eq(false)
      expect(o.data_policy['retention_months']).to eq(12)
      expect(o.data_policy['evil_key']).to be_nil
    end

    it "should merge parent org policy with most restrictive winning" do
      parent = Organization.create
      parent.settings['data_policy'] = {
        'geo_logging_allowed' => false,
        'retention_months' => 12
      }
      parent.save

      child = Organization.create(parent_organization_id: parent.id)
      child.settings['data_policy'] = {
        'geo_logging_allowed' => true,
        'retention_months' => 24,
        'log_publishing_allowed' => false
      }
      child.save

      policy = child.effective_data_policy
      expect(policy['geo_logging_allowed']).to eq(false)
      expect(policy['retention_months']).to eq(12)
      expect(policy['log_publishing_allowed']).to eq(false)
    end

    it "rejects a non-numeric retention_months and leaves the stored policy unchanged" do
      # Coerced with to_i, "abc" was stored as 0, which DataPolicyEnforcer reads as "no
      # retention policy", so the organization's purge stopped without any error. The write is
      # refused as a whole: no key from the same request is applied.
      o = Organization.create
      u = User.create
      o.update_data_policy({'retention_months' => 12}, u)
      o.save

      result = o.update_data_policy({'retention_months' => 'abc', 'geo_logging_allowed' => false}, u)

      expect(result).to eq(false)
      expect(o.processing_errors.join(' ')).to match(/retention_months/)
      o.save
      o.reload
      expect(o.data_policy['retention_months']).to eq(12)
      expect(o.data_policy['geo_logging_allowed']).to be_nil
      expect(o.data_policy_version).to eq(1)
    end

    it "accepts whole-number values and refuses every other shape for the numeric keys" do
      u = User.create
      {12 => 12, '12' => 12, ' 12 ' => 12, 0 => 0, nil => nil}.each do |input, stored|
        o = Organization.create
        expect(o.update_data_policy({'retention_months' => input}, u)).to eq(true), "expected #{input.inspect} accepted"
        expect(o.data_policy['retention_months']).to eq(stored)
      end
      ['abc', '', '3.5', '-1', -1, 3.5, true, [], {}].each do |input|
        %w[retention_months max_logging_cutoff_hours].each do |key|
          o = Organization.create
          expect(o.update_data_policy({key => input}, u)).to eq(false), "expected #{key}=#{input.inspect} refused"
          expect(o.data_policy.key?(key)).to eq(false)
        end
      end
    end

    it "accepts recognised true and false values and refuses every other shape for the boolean keys" do
      # An unrecognised value such as "no" or "off" used to be stored as true, which for an
      # "allowed" key is the permissive setting. It is refused instead, and the whole request
      # with it.
      u = User.create
      {true => true, 'true' => true, '1' => true, 1 => true,
       false => false, 'false' => false, '0' => false, 0 => false, nil => nil}.each do |input, stored|
        o = Organization.create
        expect(o.update_data_policy({'logging_allowed' => input}, u)).to eq(true), "expected #{input.inspect} accepted"
        expect(o.data_policy['logging_allowed']).to eq(stored)
      end
      ['no', 'off', 'yes', 'on', '', 'False', 2, [], {}].each do |input|
        Organization::DATA_POLICY_BOOLEAN_KEYS.each do |key|
          o = Organization.create
          expect(o.update_data_policy({key => input, 'retention_months' => 6}, u)).to eq(false), "expected #{key}=#{input.inspect} refused"
          expect(o.processing_errors.join(' ')).to match(/#{key}/)
          expect(o.data_policy.key?(key)).to eq(false)
          expect(o.data_policy.key?('retention_months')).to eq(false)
        end
      end
    end

    it "refuses a non-numeric retention_months through process_params" do
      o = Organization.create
      u = User.create
      expect(o.process({'data_policy' => {'retention_months' => 'abc'}}, {'updater' => u})).to eq(false)
      expect(o.processing_errors.join(' ')).to match(/retention_months/)
      expect(o.data_policy['retention_months']).to be_nil
    end

    it "refuses a bad data_policy before a management action in the same request runs" do
      # The data policy used to be checked last, after the management action had already
      # attached the user, so a refused request still changed the organization.
      o = Organization.create(:settings => {'total_licenses' => 1})
      u = User.create
      res = o.process({
        :management_action => "add_user-#{u.user_name}",
        :data_policy => {'logging_allowed' => 'no'}
      }, {'updater' => User.create})

      expect(res).to eq(false)
      expect(o.processing_errors.join(' ')).to match(/logging_allowed/)
      expect(o.reload.attached_users('user').length).to eq(0)
      expect(UserLink.links_for(u.reload, true).detect{|l| l['type'] == 'org_user' }).to be_nil
    end

    it "should accept data_policy through process_params" do
      o = Organization.create
      u = User.create
      o.process({'data_policy' => {'geo_logging_allowed' => false}}, {'updater' => u})
      o.save

      expect(o.data_policy['geo_logging_allowed']).to eq(false)
      expect(o.data_policy_version).to eq(1)
    end
  end

  describe "effective_data_policy numeric limits" do
    # Stored values are written straight into settings here because update_data_policy casts on
    # write; a policy saved through an earlier write path can still hold these shapes.
    def org_with_policy(policy, parent: nil)
      o = Organization.create(parent_organization_id: parent && parent.id)
      o.settings['data_policy'] = policy
      o.save!
      o
    end

    malformed_limits = ['', 'abc', '2.5', '-1', -1, 2.5, true].freeze

    %w[retention_months max_logging_cutoff_hours].each do |key|
      it "compares a stored whole-number string with an integer as numbers for #{key}" do
        parent = org_with_policy({key => '3'})
        child = org_with_policy({key => 12}, parent: parent)
        expect(child.effective_data_policy[key]).to eq(3)

        parent = org_with_policy({key => 3})
        child = org_with_policy({key => '12'}, parent: parent)
        expect(child.effective_data_policy[key]).to eq(3)

        parent = org_with_policy({key => 12})
        child = org_with_policy({key => ' 3 '}, parent: parent)
        expect(child.effective_data_policy[key]).to eq(3)
      end

      it "compares two stored whole-number strings as numbers for #{key}" do
        parent = org_with_policy({key => '10'})
        child = org_with_policy({key => '3'}, parent: parent)
        expect(child.effective_data_policy[key]).to eq(3)

        parent = org_with_policy({key => '3'})
        child = org_with_policy({key => '10'}, parent: parent)
        expect(child.effective_data_policy[key]).to eq(3)
      end

      it "reads a stored whole-number string as an integer without a parent for #{key}" do
        expect(org_with_policy({key => '24'}).effective_data_policy[key]).to eq(24)
        expect(org_with_policy({key => nil}).effective_data_policy[key]).to eq(nil)
      end

      it "leaves the stored #{key} unchanged when reading the effective policy" do
        o = org_with_policy({key => 'abc'})
        o.effective_data_policy
        expect(o.data_policy[key]).to eq('abc')
        o = org_with_policy({key => '24'})
        o.effective_data_policy
        expect(o.data_policy[key]).to eq('24')
      end

      it "logs a stored #{key} that is not a whole number, naming the organization and the value" do
        o = org_with_policy({key => 'abc'})
        expect(Rails.logger).to receive(:warn).with(/#{Regexp.escape(o.global_id)}.*#{key}.*"abc"/)
        o.effective_data_policy
      end
    end

    # A log save reloads the user's organizations, so each read starts from a fresh instance.
    it "logs a malformed stored limit once per process for each organization, key and value" do
      allow(Rails.logger).to receive(:warn)
      o = org_with_policy({'retention_months' => 'abc', 'max_logging_cutoff_hours' => 'abc'})
      other = org_with_policy({'retention_months' => 'abc'})
      logged = ->(org, key, value) { /org #{Regexp.escape(org.global_id)} #{key} #{Regexp.escape(value.inspect)} / }

      Organization.find(o.id).effective_data_policy
      Organization.find(o.id).effective_data_policy
      expect(Rails.logger).to have_received(:warn).with(logged.(o, 'retention_months', 'abc')).once
      expect(Rails.logger).to have_received(:warn).with(logged.(o, 'max_logging_cutoff_hours', 'abc')).once

      Organization.find(other.id).effective_data_policy
      expect(Rails.logger).to have_received(:warn).with(logged.(other, 'retention_months', 'abc')).once

      o.settings['data_policy']['retention_months'] = '2.5'
      o.save!
      Organization.find(o.id).effective_data_policy
      Organization.find(o.id).effective_data_policy
      expect(Rails.logger).to have_received(:warn).with(logged.(o, 'retention_months', '2.5')).once
      expect(Rails.logger).to have_received(:warn).with(logged.(o, 'retention_months', 'abc')).once
    end

    # retention_months: a purge is irreversible, so a value that is not a whole number above
    # zero is treated as not set (no purge from this organization), matching DataPolicyEnforcer,
    # which purges only for a positive number of months.
    malformed_limits.each do |malformed|
      it "treats a stored retention_months of #{malformed.inspect} as not set, so the well-formed limit governs" do
        parent = org_with_policy({'retention_months' => malformed})
        child = org_with_policy({'retention_months' => 6}, parent: parent)
        expect(child.effective_data_policy['retention_months']).to eq(6)

        parent = org_with_policy({'retention_months' => 6})
        child = org_with_policy({'retention_months' => malformed}, parent: parent)
        expect(child.effective_data_policy['retention_months']).to eq(6)

        alone = org_with_policy({'retention_months' => malformed, 'logging_allowed' => false})
        expect(alone.effective_data_policy.key?('retention_months')).to eq(false)
        expect(alone.effective_data_policy['logging_allowed']).to eq(false)
      end
    end

    [0, '0'].each do |zero|
      it "treats a stored retention_months of #{zero.inspect} as not set rather than the strictest limit" do
        parent = org_with_policy({'retention_months' => zero})
        child = org_with_policy({'retention_months' => 12}, parent: parent)
        expect(child.effective_data_policy['retention_months']).to eq(12)

        expect(org_with_policy({'retention_months' => zero}).effective_data_policy.key?('retention_months')).to eq(false)
      end

      it "applies the parent's retention_months to a child that stores #{zero.inspect}" do
        parent = org_with_policy({'retention_months' => 3})
        child = org_with_policy({'retention_months' => zero}, parent: parent)
        expect(child.effective_data_policy['retention_months']).to eq(3)
      end
    end

    # max_logging_cutoff_hours: hiding history is reversible, so a malformed value is read as a
    # one-hour cutoff, stricter than any well-formed value it is merged with except 0.
    malformed_limits.each do |malformed|
      it "reads a stored max_logging_cutoff_hours of #{malformed.inspect} as a one-hour cutoff" do
        parent = org_with_policy({'max_logging_cutoff_hours' => malformed})
        child = org_with_policy({'max_logging_cutoff_hours' => 6}, parent: parent)
        expect(child.effective_data_policy['max_logging_cutoff_hours']).to eq(1)

        parent = org_with_policy({'max_logging_cutoff_hours' => 6})
        child = org_with_policy({'max_logging_cutoff_hours' => malformed}, parent: parent)
        expect(child.effective_data_policy['max_logging_cutoff_hours']).to eq(1)

        parent = org_with_policy({'max_logging_cutoff_hours' => 0})
        child = org_with_policy({'max_logging_cutoff_hours' => malformed}, parent: parent)
        expect(child.effective_data_policy['max_logging_cutoff_hours']).to eq(0)

        alone = org_with_policy({'max_logging_cutoff_hours' => malformed})
        expect(alone.effective_data_policy['max_logging_cutoff_hours']).to eq(1)
      end
    end

    it "keeps a stored max_logging_cutoff_hours of 0 as the strictest cutoff" do
      parent = org_with_policy({'max_logging_cutoff_hours' => '0'})
      child = org_with_policy({'max_logging_cutoff_hours' => 12}, parent: parent)
      expect(child.effective_data_policy['max_logging_cutoff_hours']).to eq(0)
    end
  end

  describe "external_ai_processing_allowed?" do
    it "should default to allowed when unset" do
      o = Organization.create
      expect(o.external_ai_processing_allowed?).to eq(true)
    end

    it "should return false when explicitly disabled" do
      o = Organization.create
      o.settings['external_ai_processing'] = false
      o.save
      expect(o.external_ai_processing_allowed?).to eq(false)
    end

    it "should persist via process_params" do
      o = Organization.create
      u = User.create
      o.process({'external_ai_processing' => false}, {'updater' => u})
      o.save
      expect(o.reload.external_ai_processing_allowed?).to eq(false)
      o.process({'external_ai_processing' => true}, {'updater' => u})
      o.save
      expect(o.reload.external_ai_processing_allowed?).to eq(true)
    end

    it "should allow unmanaged users" do
      u = User.create
      expect(Organization.external_ai_processing_allowed_for_user?(u)).to eq(true)
      expect(Organization.external_ai_processing_allowed_for_user?(nil)).to eq(true)
    end

    it "should deny when the user's attached org has disabled processing" do
      o = Organization.create(settings: {'total_licenses' => 1, 'external_ai_processing' => false})
      u = User.create
      o.add_user(u.user_name, false, true)
      u.reload
      expect(Organization.external_ai_processing_allowed_for_user?(u)).to eq(false)
    end

    it "should allow when the user's attached org leaves processing enabled" do
      o = Organization.create(settings: {'total_licenses' => 1})
      u = User.create
      o.add_user(u.user_name, false, true)
      u.reload
      expect(Organization.external_ai_processing_allowed_for_user?(u)).to eq(true)
    end

    it "should deny managers when their org has disabled processing" do
      o = Organization.create
      o.settings['external_ai_processing'] = false
      o.save
      u = User.create
      o.add_manager(u.user_name, true)
      u.reload
      expect(Organization.external_ai_processing_allowed_for_user?(u)).to eq(false)
    end
  end

  describe "claim_user" do
    # The seat-claim path is a second, newer attachment path that does not go through
    # add_user's fallback branch, so it skips invariants that branch honours. These examples
    # cover what the path must get right on its own: seats are not double-consumed or lost to
    # a race, the family's purchased time survives, the attach is not wrapped in a transaction
    # it cannot safely roll back, and another organization supporting the same student is left
    # alone.
    #
    # Authorization is deliberately NOT asserted here. LL-1baffd92d5 remains open. Its details
    # are withheld under the security disclosure policy while it is unremediated, and the
    # product decision required to close it is recorded in the private evidence store rather
    # than in this file. Add the authorization examples in the change that closes it.

    it "lets two organizations support the same student at the same time" do
      # A communicator can be supported by more than one organization at once: a student
      # transitioning between districts, or attending one school in the morning and another in
      # the afternoon. Organization.attached_orgs returns one entry per org_user link and
      # licenses.user_id carries no unique index, so the model is built for it. An earlier
      # version of this fix treated the second claim as a transfer and evicted the first
      # district; this example is what forbids that.
      u = User.create
      morning = Organization.create(:settings => {'total_licenses' => 1})
      afternoon = Organization.create(:settings => {'total_licenses' => 1})
      morning_license = License.create!(organization: morning, seat_type: 'student', status: 'active')
      afternoon_license = License.create!(organization: afternoon, seat_type: 'student', status: 'active')

      morning.claim_user(u, 'student', family_approved: true)
      afternoon.claim_user(u.reload, 'student', family_approved: true)

      # Both districts keep their seat.
      expect(morning_license.reload.user_id).to eq(u.id)
      expect(afternoon_license.reload.user_id).to eq(u.id)

      # And both keep their management link.
      links = UserLink.links_for(u.reload, true)
      [morning, afternoon].each do |org|
        code = Webhook.get_record_code(org)
        expect(links.detect{|l| l['type'] == 'org_user' && l['record_code'] == code }).to_not be_nil
      end
    end

    it "makes the organization holding the seat the sponsor" do
      # managing_organization_id is single-valued and drives billing, seat expiry, telemetry
      # attribution and which organization's configuration governs the student. Sponsorship
      # needs no rule of its own because it follows the seat: claim_user is the only writer of
      # the column and reaches that write only after assigning one.
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: org, seat_type: 'student', status: 'active', expires_at: 45.days.from_now)

      org.claim_user(u, 'student', family_approved: true)

      expect(u.reload.managing_organization_id).to eq(org.id)
      expect(u.reload.expires_at.to_i).to be_within(5).of(license.reload.expires_at.to_i)
    end

    it "banks the user's remaining paid time instead of discarding it" do
      u = User.create
      u.expires_at = 30.days.from_now
      u.settings['subscription'] = {'expiration_source' => 'purchase'}
      u.save!
      org = Organization.create(:settings => {'total_licenses' => 1})
      License.create!(organization: org, seat_type: 'student', status: 'active', expires_at: 5.days.from_now)

      org.claim_user(u, 'student', family_approved: true)
      u.reload

      # clear_existing_subscription(:track_seconds_left => true) is what the established
      # path calls: it banks the remaining purchased time so it can be restored when the
      # district releases the seat. Overwriting expires_at with the license expiry destroys
      # time the family paid for.
      # Tightened from `be > 0`, which passed for any future expires_at regardless of source.
      expect(u.settings['subscription']['seconds_left']).to be_within(300).of(30.days.to_i)
    end

    it "records the attachment through the subscription routine" do
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      License.create!(organization: org, seat_type: 'student', status: 'active')

      org.claim_user(u, 'student', family_approved: true)
      u.reload

      # Only update_subscription_organization writes these, so their presence is the
      # mechanical proof that the claim path no longer bypasses it.
      expect(u.settings['subscription']['added_to_organization']).to_not be_nil
      expect(u.settings['subscription']['added_org_id']).to eq(org.global_id)
    end

    it "returns the existing seat rather than consuming a second one" do
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 2})
      first = License.create!(organization: org, seat_type: 'student', status: 'active')
      License.create!(organization: org, seat_type: 'student', status: 'active')

      claimed = org.claim_user(u, 'student', family_approved: true)
      again = org.claim_user(u.reload, 'student', family_approved: true)

      expect(again.id).to eq(claimed.id)
      expect(again.id).to eq(first.id)
      expect(org.licenses.where(user_id: u.id, status: 'active').count).to eq(1)
    end

    it "does not consume a second seat when a sibling request already seated the student" do
      # The "already ours" lookup must happen INSIDE the user lock. Read before it, two
      # concurrent claims of the same student by one district both see no existing seat, then
      # each takes a DIFFERENT empty license and each compare-and-set succeeds, so the district
      # holds two seats for one student and is billed twice. The compare-and-set cannot catch
      # this: it defends a single row and cannot see a sibling request seating the same student.
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 2})
      first = License.create!(organization: org, seat_type: 'student', status: 'active')
      second = License.create!(organization: org, seat_type: 'student', status: 'active')

      # A sibling request seats the student on the OTHER license just before our lock is taken.
      allow(u).to receive(:with_lock).and_wrap_original do |orig, &blk|
        License.where(id: second.id).update_all(user_id: u.id, granted_at: Time.now)
        orig.call(&blk)
      end

      claimed = org.claim_user(u, 'student', family_approved: true)

      # We must adopt the sibling's seat, not add our own on top of it.
      expect(claimed.id).to eq(second.id)
      expect(org.licenses.where(user_id: u.id, status: 'active').count).to eq(1)
      expect(first.reload.user_id).to be_nil
    end

    it "does not claim a seat that stopped being active mid-flight" do
      # The compare-and-set carries a status predicate as well as user_id, because
      # License.expire_stale_licenses! flips status on its own schedule. Without it a claim could
      # assign a student to a seat that had just expired, which reads as a live seat on the
      # roster while the license is no longer valid.
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: org, seat_type: 'student', status: 'active')

      # Expire the row in the window between the SELECT that chose it and the UPDATE that claims
      # it. Raw SQL so the hook cannot re-enter itself.
      flipped = false
      allow(License).to receive(:where).and_wrap_original do |orig, *args|
        if !flipped && args.first.is_a?(Hash) && args.first.key?(:id) &&
           args.first.key?(:user_id) && args.first[:user_id].nil?
          flipped = true
          ActiveRecord::Base.connection.update(
            "UPDATE licenses SET status = 'expired' WHERE id = #{license.id}"
          )
        end
        orig.call(*args)
      end

      expect { org.claim_user(u, 'student', family_approved: true) }.to raise_error(/no longer active/)
      expect(org.licenses.where(user_id: u.id).count).to eq(0)
    end

    it "does not destroy time the family purchased while already sponsored" do
      # The guard that stops a second organization banking the first one's seat time must not
      # reach an expiry the FAMILY paid for. update_subscription moves expires_at forward on a
      # purchase and sets expiration_source to 'purchase' without touching
      # managing_organization_id, so keying the guard on that column destroyed purchased time and
      # did not bank it, because skipping the banking is the whole point of the guard.
      u = User.create
      morning = Organization.create(:settings => {'total_licenses' => 1})
      afternoon = Organization.create(:settings => {'total_licenses' => 1})
      License.create!(organization: morning, seat_type: 'student', status: 'active', expires_at: 200.days.from_now)
      License.create!(organization: afternoon, seat_type: 'student', status: 'active', expires_at: 30.days.from_now)

      morning.claim_user(u, 'student', family_approved: true)
      u.reload
      banked_before_purchase = u.settings['subscription']['seconds_left'] || 0

      # The family buys time while the morning district still sponsors them. This is the state the
      # old guard could not distinguish from an org-granted expiry.
      u.expires_at = 5.years.from_now
      sub = u.settings['subscription'].merge('expiration_source' => 'purchase')
      u.settings = u.settings.merge('subscription' => sub)
      u.save!

      afternoon.claim_user(u.reload, 'student', family_approved: true)
      u.reload

      # The purchase must be banked, not silently discarded.
      expect(u.settings['subscription']['seconds_left']).to be > banked_before_purchase
      expect(u.settings['subscription']['seconds_left']).to be_within(2.days.to_i).of(5.years.to_i)
    end

    it "keeps a purchase that lands just before the seat-time clear" do
      # The guard below clears an expiry that a seat granted. It used to decide from the
      # in-memory user, so a purchase saved after that copy was loaded was wiped by
      # update_columns(expires_at: nil), and update_columns does not advance updated_at, so
      # nothing noticed until the attach raised on the stale row with the purchase already gone.
      # The purchase here is saved through a second instance just before the guard runs.
      u = User.create
      morning = Organization.create(:settings => {'total_licenses' => 1})
      afternoon = Organization.create(:settings => {'total_licenses' => 1})
      License.create!(organization: morning, seat_type: 'student', status: 'active', expires_at: 200.days.from_now)
      License.create!(organization: afternoon, seat_type: 'student', status: 'active', expires_at: 30.days.from_now)
      morning.claim_user(u, 'student', family_approved: true)
      u.reload
      expect(u.settings['subscription']['expiration_source']).to eq('org_license')

      allow(afternoon).to receive(:attached_as_communicator?).and_wrap_original do |orig, *args|
        other = User.find(u.id)
        other.expires_at = 5.years.from_now
        other.settings = other.settings.merge('subscription' => other.settings['subscription'].merge('expiration_source' => 'purchase'))
        other.save!
        orig.call(*args)
      end

      afternoon.claim_user(u, 'student', family_approved: true)

      expect(u.reload.settings['subscription']['seconds_left']).to be_within(2.days.to_i).of(5.years.to_i)
    end

    it "clears seat-granted time under the user lock" do
      # Structure behind the example above: the decision and the clear run inside one user lock,
      # so a purchase either commits before the lock (and is seen) or waits for it (and then
      # writes its own expiry). The interleaving after the lock is taken cannot be reproduced
      # in the transactional suite, which runs on one connection.
      u = User.create
      morning = Organization.create(:settings => {'total_licenses' => 1})
      afternoon = Organization.create(:settings => {'total_licenses' => 1})
      License.create!(organization: morning, seat_type: 'student', status: 'active', expires_at: 200.days.from_now)
      License.create!(organization: afternoon, seat_type: 'student', status: 'active', expires_at: 30.days.from_now)
      morning.claim_user(u, 'student', family_approved: true)
      u.reload

      current = nil
      entries = 0
      allow(u).to receive(:with_lock).and_wrap_original do |orig, *args, &blk|
        orig.call(*args) do
          outer = current
          current = (entries += 1)
          begin
            blk.call
          ensure
            current = outer
          end
        end
      end
      clears = []
      allow(u).to receive(:update_columns).and_wrap_original do |orig, *args|
        clears << current if args.first.is_a?(Hash) && args.first.key?(:expires_at)
        orig.call(*args)
      end

      afternoon.claim_user(u, 'student', family_approved: true)

      expect(clears.length).to eq(1)
      expect(clears.first).to be_a(Integer)
    end

    it "does not bank another organization's seat time as the family's credit" do
      # clear_existing_subscription(:track_seconds_left => true) banks whatever expires_at holds
      # and checks nothing about expiration_source, so a second organization's claim would
      # otherwise credit the family with the first organization's unused seat time, which
      # License#release_user! later restores to them as a free subscription.
      u = User.create
      morning = Organization.create(:settings => {'total_licenses' => 1})
      afternoon = Organization.create(:settings => {'total_licenses' => 1})
      License.create!(organization: morning, seat_type: 'student', status: 'active', expires_at: 200.days.from_now)
      License.create!(organization: afternoon, seat_type: 'student', status: 'active', expires_at: 30.days.from_now)

      morning.claim_user(u, 'student', family_approved: true)
      # The first claim legitimately banks the student's OWN remaining trial.
      banked_after_first = u.reload.settings['subscription']['seconds_left']
      expect(u.reload.expires_at).to_not be_nil

      afternoon.claim_user(u.reload, 'student', family_approved: true)

      # The second claim must add nothing: the family did not buy the morning district's 200 days.
      expect(u.reload.settings['subscription']['seconds_left']).to eq(banked_after_first)
    end

    it "raises when the district has no seat to give" do
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 0})

      expect { org.claim_user(u, 'student', family_approved: true) }.to raise_error(/No seats available/)
    end

    it "does not hand a seat that another request already took" do
      # The lock is on the USER row, so it serializes two districts claiming the same student
      # but not two students being seated by the same district: those lock different rows and
      # race for the same empty seat. An unconditional write let the second claim overwrite the
      # first, leaving one student with no seat while the roster and the seat count both still
      # looked correct. db/schema.rb indexes licenses.user_id but NOT uniquely, so the database
      # does not catch it either.
      first_user = User.create
      second_user = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: org, seat_type: 'student', status: 'active')

      # Take the row in the window the compare-and-set exists to cover: after the SELECT that
      # chose it, before the UPDATE that claims it. The seat lookups go through the
      # `org.licenses` association, so hooking `License.where` fires only on the compare-and-set
      # itself. Raw SQL inside the hook so it cannot re-enter itself.
      stolen = false
      allow(License).to receive(:where).and_wrap_original do |orig, *args|
        if !stolen && args.first.is_a?(Hash) && args.first.key?(:id) &&
           args.first.key?(:user_id) && args.first[:user_id].nil?
          stolen = true
          ActiveRecord::Base.connection.update(
            "UPDATE licenses SET user_id = #{first_user.id}, granted_at = now() WHERE id = #{license.id}"
          )
        end
        orig.call(*args)
      end

      expect { org.claim_user(second_user, 'student', family_approved: true) }.to raise_error(/claimed by another request/)

      # The losing claim must take nothing. The winner's row is not asserted here: the steal
      # runs inside this claim's own transaction, so the raise rolls it back with everything
      # else. What matters, and what is observable, is that the loser did not get the seat.
      expect(org.licenses.where(user_id: second_user.id, status: 'active').count).to eq(0)
    end

    it "attaches only after the seat transaction commits" do
      # update_subscription_organization enqueues irreversible billing work through plain
      # Resque.enqueue, which fires immediately rather than on commit: cancel_subscription
      # from clear_existing_subscription, and an unsubscribe token on every sponsored attach.
      # Called inside the transaction, a later failure would roll the seat back while a
      # paying family's subscription had already been cancelled, with nothing able to undo it.
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      License.create!(organization: org, seat_type: 'student', status: 'active')

      baseline = ActiveRecord::Base.connection.open_transactions
      depth_during_attach = nil
      allow(u).to receive(:update_subscription_organization) do
        depth_during_attach = ActiveRecord::Base.connection.open_transactions
        # Stand in for the routine's observable effect, which claim_user verifies before it
        # reports success. Without this the post-attach check fires and masks what this
        # example is measuring.
        u.settings['subscription'] ||= {}
        u.settings['subscription']['added_org_id'] = org.global_id
        u.save!
      end

      org.claim_user(u, 'student', family_approved: true)

      expect(depth_during_attach).to eq(baseline)
    end

    # claim_user detects that the attach's own save ran by comparing user.updated_at before and
    # after update_subscription_organization (attempt_stamp). User#update_settings_locked moves
    # updated_at on the object it is called on, so a call inside the attach would make a save
    # that did not run look as if it had.
    it "runs no settings lock helper inside the attach" do
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      License.create!(organization: org, seat_type: 'student', status: 'active')
      inside = false
      calls = []
      allow(u).to receive(:update_subscription_organization).and_wrap_original do |orig, *args|
        inside = true
        begin
          orig.call(*args)
        ensure
          inside = false
        end
      end
      allow(User).to receive(:update_settings_locked).and_wrap_original do |orig, *args, **opts, &blk|
        calls << args if inside
        orig.call(*args, **opts, &blk)
      end

      org.claim_user(u, 'student', family_approved: true)

      expect(calls).to eq([])
    end

    it "refuses to report success when the attach did not complete" do
      # update_subscription_organization rescues ActiveRecord::StaleObjectError, saves only the
      # link, reschedules ITSELF and returns normally, so a half-applied attach used to look
      # like success: seat assigned and link saved, but added_org_id, the communicator role,
      # the pending flag and the seconds_left banking all lost.
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      License.create!(organization: org, seat_type: 'student', status: 'active')
      allow(u).to receive(:update_subscription_organization).and_return(true)

      expect { org.claim_user(u, 'student', family_approved: true) }.to raise_error(/did not complete the organization attach/)
    end

    it "does not accept an attach marker left by an earlier attach of the same organization" do
      # Detaching never deletes added_org_id, so a student this organization attached before
      # still carries its id. When the re-attach hits the stale-record rescue, nothing this
      # attempt wrote is saved, and the old marker must not read as this attempt's success.
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      u.settings['subscription'] = {'added_org_id' => org.global_id, 'added_to_organization' => 1.year.ago.iso8601}
      u.expires_at = 2.years.from_now
      u.save!
      expires_before = u.reload.expires_at
      License.create!(organization: org, seat_type: 'student', status: 'active', expires_at: 30.days.from_now)
      allow(u).to receive(:assert_current_record!).and_raise(ActiveRecord::StaleObjectError)

      expect { org.claim_user(u, 'student', family_approved: true) }.to raise_error(/did not complete the organization attach/)

      u.reload
      expect(u.managing_organization_id).to be_nil
      expect(u.expires_at).to eq(expires_before)
    end

    it "does not accept an attach whose save did not run" do
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      u.settings['subscription'] = {'added_org_id' => org.global_id, 'added_to_organization' => 1.year.ago.iso8601}
      u.save!
      License.create!(organization: org, seat_type: 'student', status: 'active')
      allow(u).to receive(:save).and_return(false)

      expect { org.claim_user(u, 'student', family_approved: true) }.to raise_error(/did not complete the organization attach/)
      expect(u.reload.managing_organization_id).to be_nil
    end

    # A failed attach puts the org_user link back as it was. A refresh that ran while the attach's
    # link was in place granted this organization's home boards, so the restore must refresh too.
    describe "restoring the link after a failed attach" do
      def student_and_org_with_private_home_board
        u = User.create
        manager = User.create
        board = Board.create(:user => manager)
        org = Organization.create(:settings => {'total_licenses' => 1})
        org.settings['default_home_boards'] = [{'id' => board.global_id, 'key' => board.key}]
        org.save
        License.create!(organization: org, seat_type: 'student', status: 'active')
        Worker.process_queues
        [u, org, board]
      end

      # Runs the real attach, then a refresh while its link is in place, then `after`.
      def refresh_during_attach(u, board, &after)
        allow(u).to receive(:update_subscription_organization).and_wrap_original do |orig, *args|
          res = orig.call(*args)
          User.find(u.id).update_available_boards
          expect(User.find(u.id).private_viewable_board_ids).to include(board.global_id)
          after ? after.call : res
        end
      end

      it "removes the access when the attach raised" do
        u, org, board = student_and_org_with_private_home_board
        refresh_during_attach(u, board) { raise "attach failed" }

        expect { org.claim_user(u, 'student', family_approved: true) }.to raise_error("attach failed")
        Worker.process_queues

        expect(User.find(u.id).private_viewable_board_ids).not_to include(board.global_id)
      end

      it "schedules a refresh when the attach did not complete" do
        u, org, board = student_and_org_with_private_home_board
        allow(u).to receive(:assert_current_record!).and_raise(ActiveRecord::StaleObjectError)
        refresh_during_attach(u, board)

        expect { org.claim_user(u, 'student', family_approved: true) }.to raise_error(/did not complete the organization attach/)

        expect(RemoteAction.where(path: u.global_id, action: 'update_available_boards').where('act_at <= ?', Time.now).count).to eq(1)
      end
    end

    it "refreshes the student's available boards" do
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      License.create!(organization: org, seat_type: 'student', status: 'active')
      allow(u).to receive(:schedule)

      org.claim_user(u, 'student', family_approved: true)

      expect(u).to have_received(:schedule).with(:update_available_boards)
    end

    it "re-reads the seat and writes the sponsor column under the user lock" do
      # License#release_user! takes the user lock before it frees a seat and repoints the
      # column. The final seat check and the column write must sit inside that same lock, or a
      # release landing between them lets this claim write back an organization that no longer
      # holds a seat. The interleaving itself cannot be reproduced in the transactional suite,
      # which runs on one connection, so this asserts the structure that prevents it.
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: org, seat_type: 'student', status: 'active')

      # Number each lock entry, so the check and the write can be shown to share ONE lock rather
      # than two consecutive ones, which would reopen the window between them.
      entries = 0
      current = nil
      allow(u).to receive(:with_lock).and_wrap_original do |orig, *args, &blk|
        orig.call(*args) do
          outer = current
          current = (entries += 1)
          begin
            blk.call
          ensure
            current = outer
          end
        end
      end
      # Observe the seat reads at the SQL layer: License#reload is defined on a prepended module
      # that RSpec cannot stub.
      seat_reads = []
      subscriber = ActiveSupport::Notifications.subscribe('sql.active_record') do |*, payload|
        seat_reads << current if payload[:sql] =~ /\ASELECT .* FROM "licenses" WHERE "licenses"\."id" = /
      end
      column_writes = []
      allow(u).to receive(:update!).and_wrap_original do |orig, *args|
        column_writes << current if args.first.is_a?(Hash) && args.first.key?(:managing_organization_id)
        orig.call(*args)
      end

      begin
        org.claim_user(u, 'student', family_approved: true)
      ensure
        ActiveSupport::Notifications.unsubscribe(subscriber)
      end

      # Two reads of the seat row: the one after the compare-and-set, and the final check. Both
      # happen under a lock, and the final check shares its lock with the column write.
      expect(seat_reads.length).to eq(2)
      expect(seat_reads).to all(be_a(Integer))
      expect(column_writes.length).to eq(1)
      expect(column_writes.first).to be_a(Integer)
      expect(seat_reads.last).to eq(column_writes.first)
      expect(u.reload.managing_organization_id).to eq(org.id)
    end

    it "does not write sponsorship from a seat that expired during the attach" do
      # License.expire_stale_licenses! sets status 'expired' before it takes the user lock, and
      # expiry keeps user_id. The final check under the lock must therefore require the seat to
      # still be active, or the claim writes the managing column from an expired seat.
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: org, seat_type: 'student', status: 'active', expires_at: 1.year.from_now)
      allow(u).to receive(:update_subscription_organization).and_wrap_original do |orig, *args|
        res = orig.call(*args)
        ActiveRecord::Base.connection.update("UPDATE licenses SET status = 'expired' WHERE id = #{license.id}")
        res
      end

      expect { org.claim_user(u, 'student', family_approved: true) }.to raise_error(/no longer active \(expired\)/)

      expect(u.reload.managing_organization_id).to_not eq(org.id)
      code = Webhook.get_record_code(org)
      expect(UserLink.links_for(u, true).detect{|l| l['type'] == 'org_user' && l['record_code'] == code }).to be_nil
    end

    it "keeps the link when a concurrent claim by the same organization seated the student" do
      # The organization has ONE org_user link per student, so a losing claim's cleanup removes
      # the same link a concurrent claim that succeeded on a different seat relies on. Here the
      # seat this claim took is released during the attach while a sibling claim seats the
      # student on the organization's other seat.
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 2})
      2.times { License.create!(organization: org, seat_type: 'student', status: 'active') }
      allow(u).to receive(:update_subscription_organization).and_wrap_original do |orig, *args|
        res = orig.call(*args)
        held = License.where(organization_id: org.id, user_id: u.id).first
        other = License.where(organization_id: org.id).where.not(id: held.id).first
        ActiveRecord::Base.connection.update("UPDATE licenses SET user_id = NULL WHERE id = #{held.id}")
        ActiveRecord::Base.connection.update("UPDATE licenses SET user_id = #{u.id}, granted_at = NOW() WHERE id = #{other.id}")
        res
      end

      expect { org.claim_user(u, 'student', family_approved: true) }.to raise_error(/lost a concurrent race/)

      code = Webhook.get_record_code(org)
      link = UserLink.links_for(u.reload, true).detect{|l| l['type'] == 'org_user' && l['record_code'] == code }
      expect(link).to_not be_nil
      expect(link['state']['sponsored']).to eq(true)
    end

    it "keeps the link when its seat expired but another of the organization's seats holds the student" do
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 2})
      2.times { License.create!(organization: org, seat_type: 'student', status: 'active', expires_at: 1.year.from_now) }
      allow(u).to receive(:update_subscription_organization).and_wrap_original do |orig, *args|
        res = orig.call(*args)
        held = License.where(organization_id: org.id, user_id: u.id).first
        other = License.where(organization_id: org.id).where.not(id: held.id).first
        ActiveRecord::Base.connection.update("UPDATE licenses SET status = 'expired' WHERE id = #{held.id}")
        ActiveRecord::Base.connection.update("UPDATE licenses SET user_id = #{u.id}, granted_at = NOW() WHERE id = #{other.id}")
        res
      end

      expect { org.claim_user(u, 'student', family_approved: true) }.to raise_error(/no longer active \(expired\)/)

      code = Webhook.get_record_code(org)
      expect(UserLink.links_for(u.reload, true).detect{|l| l['type'] == 'org_user' && l['record_code'] == code }).to_not be_nil
    end

    it "removes the link when the organization's only other seat for the student is a supervisor seat" do
      # The link this cleanup removes is the communicator link, so only a student seat keeps it.
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: org, seat_type: 'student', status: 'active')
      License.create!(organization: org, seat_type: 'supervisor', status: 'active', user: u)
      allow(u).to receive(:update_subscription_organization).and_wrap_original do |orig, *args|
        res = orig.call(*args)
        ActiveRecord::Base.connection.update("UPDATE licenses SET user_id = NULL WHERE id = #{license.id}")
        res
      end

      expect { org.claim_user(u, 'student', family_approved: true) }.to raise_error(/lost a concurrent race/)

      code = Webhook.get_record_code(org)
      expect(UserLink.links_for(u.reload, true).detect{|l| l['type'] == 'org_user' && l['record_code'] == code }).to be_nil
    end

    it "removes view access to the organization's private home board when a lost claim removes the link" do
      # The student was already attached (unsponsored), so a refresh had granted the org's home
      # board. The losing claim's cleanup removes that link and must refresh view access.
      u = User.create
      manager = User.create
      board = Board.create(:user => manager)
      org = Organization.create(:settings => {'total_licenses' => 1})
      org.settings['default_home_boards'] = [{'id' => board.global_id, 'key' => board.key}]
      org.save
      org.add_user(u.user_name, false, false)
      Worker.process_queues
      expect(User.find(u.id).private_viewable_board_ids).to include(board.global_id)
      license = License.create!(organization: org, seat_type: 'student', status: 'active')
      u.reload
      allow(u).to receive(:update_subscription_organization).and_wrap_original do |orig, *args|
        res = orig.call(*args)
        ActiveRecord::Base.connection.update("UPDATE licenses SET user_id = NULL WHERE id = #{license.id}")
        res
      end

      expect { org.reload.claim_user(u) }.to raise_error(/lost a concurrent race/)
      Worker.process_queues

      expect(User.find(u.id).private_viewable_board_ids).not_to include(board.global_id)
    end

    it "re-checks the organization's seats and removes the link under one user lock" do
      # Structure behind the two examples above: a sibling claim assigns its seat under the user
      # lock, so the losing claim's re-check and removal must share one lock, or the sibling can
      # seat the student between them. The interleaving itself cannot be reproduced in the
      # transactional suite, which runs on one connection.
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: org, seat_type: 'student', status: 'active')
      allow(u).to receive(:update_subscription_organization).and_wrap_original do |orig, *args|
        res = orig.call(*args)
        ActiveRecord::Base.connection.update("UPDATE licenses SET user_id = NULL WHERE id = #{license.id}")
        res
      end

      entries = 0
      current = nil
      allow(u).to receive(:with_lock).and_wrap_original do |orig, *args, &blk|
        orig.call(*args) do
          outer = current
          current = (entries += 1)
          begin
            blk.call
          ensure
            current = outer
          end
        end
      end
      seat_checks = []
      subscriber = ActiveSupport::Notifications.subscribe('sql.active_record') do |*, payload|
        seat_checks << current if payload[:sql] =~ /\ASELECT 1 AS one FROM "licenses"/
      end
      removals = []
      allow(UserLink).to receive(:remove).and_wrap_original do |orig, *args|
        removals << current if args[2] == 'org_user'
        orig.call(*args)
      end

      begin
        expect { org.claim_user(u, 'student', family_approved: true) }.to raise_error(/lost a concurrent race/)
      ensure
        ActiveSupport::Notifications.unsubscribe(subscriber)
      end

      expect(removals.length).to eq(1)
      expect(removals.first).to be_a(Integer)
      expect(seat_checks.last).to eq(removals.first)
    end

    it "reports a seat that disappeared mid-claim without blaming another request" do
      # The compare-and-set fails for more than one reason, and a message naming the wrong one
      # sends a district manager looking for a competing claim that never happened.
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      license = License.create!(organization: org, seat_type: 'student', status: 'active')

      gone = false
      allow(License).to receive(:where).and_wrap_original do |orig, *args|
        if !gone && args.first.is_a?(Hash) && args.first.key?(:id) &&
           args.first.key?(:user_id) && args.first[:user_id].nil?
          gone = true
          ActiveRecord::Base.connection.delete("DELETE FROM licenses WHERE id = #{license.id}")
        end
        orig.call(*args)
      end

      expect { org.claim_user(u, 'student', family_approved: true) }.to raise_error(/changed before it could be assigned/)
      expect(License.where(user_id: u.id).count).to eq(0)
    end

    it "refuses a supervisor seat and leaves a paying supporter untouched" do
      # The claim path runs the communicator attach, which cancels the family's subscription and
      # sets the communicator role. A supervisor seat has no attach routine of its own here, so
      # the claim is refused before anything is written.
      u = User.create
      u.settings['preferences']['role'] = 'supporter'
      u.expires_at = 3.years.from_now
      u.settings['subscription'] = {'expiration_source' => 'purchase', 'subscription_id' => 'sub_1', 'customer_id' => 'cus_1', 'started' => 1.month.ago.iso8601, 'plan_id' => 'slp_monthly_5'}
      u.save!
      expires_before = u.reload.expires_at
      org = Organization.create(:settings => {'total_licenses' => 1})
      seat = License.create!(organization: org, seat_type: 'supervisor', status: 'active')

      expect { org.claim_user(u, 'supervisor') }.to raise_error(/only student seats/i)

      u.reload
      expect(seat.reload.user_id).to be_nil
      expect(u.settings['preferences']['role']).to eq('supporter')
      expect(u.settings['subscription']['subscription_id']).to eq('sub_1')
      expect(u.settings['subscription']['expiration_source']).to eq('purchase')
      expect(u.expires_at).to eq(expires_before)
      expect(u.managing_organization_id).to be_nil
    end

    it "refuses any seat type that is not a student seat, including a missing one" do
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      License.create!(organization: org, seat_type: 'student', status: 'active')

      [nil, '', 'Student', 'teacher', 'supervisor'].each do |seat_type|
        expect { org.claim_user(u, seat_type) }.to raise_error(/only student seats/i)
      end
      expect(License.where(user_id: u.id).count).to eq(0)
    end

    it "converts an accepted eval link into a regular seat when a student seat is claimed" do
      # An eval link is sponsored and accepted, but attached_users('user') excludes it, so a
      # student seat claimed over it must still run the attach that clears the eval state.
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1, 'total_eval_licenses' => 1})
      org.add_user(u.user_name, false, true, true)
      expect(u.reload.settings['subscription']['eval_account']).to eq(true)
      License.create!(organization: org, seat_type: 'student', status: 'active')

      org.claim_user(u.reload)

      u.reload
      link = UserLink.links_for(u, true).detect{|l| l['type'] == 'org_user' && l['record_code'] == Webhook.get_record_code(org) }
      expect(link['state']['eval']).to eq(false)
      expect(u.settings['subscription']['eval_account']).to be_nil
      expect(org.attached_users('user').map(&:id)).to include(u.id)
    end

    it "undoes a half-applied attach so a re-run completes it" do
      # update_subscription_organization's stale-record rescue saves the link but not the user's
      # settings. Left in place, that link reads as a completed attach, so the re-run the error
      # asks for skipped the attach and its verification and reported success.
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      License.create!(organization: org, seat_type: 'student', status: 'active')
      allow(u).to receive(:update_subscription_organization) do |target, *_rest|
        link = UserLink.generate(u, target, 'org_user')
        link.data['state']['sponsored'] = true
        link.data['state']['pending'] = false
        link.data['state']['added'] = Time.now.iso8601
        link.save!
        true
      end

      expect { org.claim_user(u, 'student', family_approved: true) }.to raise_error(/did not complete the organization attach/)
      code = Webhook.get_record_code(org)
      expect(UserLink.links_for(u.reload, true).detect{|l| l['type'] == 'org_user' && l['record_code'] == code }).to be_nil

      allow(u).to receive(:update_subscription_organization).and_call_original
      org.claim_user(u.reload, 'student', family_approved: true)

      expect(u.reload.settings['subscription']['added_org_id']).to eq(org.global_id)
    end

    it "undoes the link when the attach raises" do
      # The attach routine saves the link before it saves the user, so an error in between
      # leaves the same half-applied link as the stale-record path.
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      License.create!(organization: org, seat_type: 'student', status: 'active')
      allow(u).to receive(:save_with_sync).and_raise(ActiveRecord::StatementInvalid.new("boom"))

      expect { org.claim_user(u, 'student', family_approved: true) }.to raise_error(ActiveRecord::StatementInvalid)

      code = Webhook.get_record_code(org)
      expect(UserLink.links_for(u.reload, true).detect{|l| l['type'] == 'org_user' && l['record_code'] == code }).to be_nil
    end

    it "puts back an invitation it found when the attach did not complete" do
      # The undo restores the link's prior state rather than deleting it, so a pending
      # invitation from this organization is not lost along with the failed attach.
      u = User.create
      org = Organization.create(:settings => {'total_licenses' => 1})
      invite = UserLink.generate(u, org, 'org_user')
      invite.data['state'] = {'pending' => true, 'sponsored' => true, 'added' => 2.days.ago.iso8601}
      invite.save!
      License.create!(organization: org, seat_type: 'student', status: 'active')
      allow(u).to receive(:update_subscription_organization) do |target, *_rest|
        link = UserLink.generate(u, target, 'org_user')
        link.data['state']['pending'] = false
        link.save!
        true
      end

      expect { org.claim_user(u, 'student', family_approved: true) }.to raise_error(/did not complete the organization attach/)

      restored = UserLink.find(invite.id)
      expect(restored.data['state']['pending']).to eq(true)
      expect(restored.data['state']['added']).to eq(invite.data['state']['added'])
    end
  end
end
