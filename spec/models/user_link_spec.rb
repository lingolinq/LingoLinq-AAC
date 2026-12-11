require 'spec_helper'

describe UserLink, :type => :model do
  describe "touch_connections" do
    it "should touch all connected records on save" do
      u = User.create
      b = Board.create(user: u)
      User.all.update_all(updated_at: 2.weeks.ago)
      Board.all.update_all(updated_at: 2.weeks.ago)
      link = UserLink.generate(u, b, 'bacon')
      link.save
      expect(u.reload.updated_at).to be > 1.hour.ago
      expect(b.reload.updated_at).to be > 1.hour.ago
    end
    
    it "should touch all connected records on destroy" do
      u = User.create
      b = Board.create(user: u)
      User.all.update_all(updated_at: 2.weeks.ago)
      Board.all.update_all(updated_at: 2.weeks.ago)
      link = UserLink.generate(u, b, 'bacon')
      link.save
      expect(u.reload.updated_at).to be > 1.hour.ago
      expect(b.reload.updated_at).to be > 1.hour.ago

      User.all.update_all(updated_at: 2.weeks.ago)
      Board.all.update_all(updated_at: 2.weeks.ago)
      link.destroy
      expect(u.reload.updated_at).to be > 1.hour.ago
      expect(b.reload.updated_at).to be > 1.hour.ago
    end
  end
  
  describe "generate" do
    it "should assert the specified values" do
      u = User.create
      b = Board.create(user: u)
      link = UserLink.generate(u, b, 'bacon')
      expect(link.user).to eq(u)
      expect(link.record_code).to eq(Webhook.get_record_code(b))
      expect(link.data['type']).to eq('bacon')
    end
    
    it "should set state if defined" do
      u = User.create
      b = Board.create(user: u)
      link = UserLink.generate(u, b, 'bacon', {a: 1, b: 2})
      expect(link.user).to eq(u)
      expect(link.record_code).to eq(Webhook.get_record_code(b))
      expect(link.data['type']).to eq('bacon')
      expect(link.data['state']).to eq({a: 1, b: 2})
    end
    
    it "should assert state if not defined" do
      u = User.create
      b = Board.create(user: u)
      link = UserLink.generate(u, b, 'bacon')
      expect(link.user).to eq(u)
      expect(link.record_code).to eq(Webhook.get_record_code(b))
      expect(link.data['type']).to eq('bacon')
      expect(link.data['state']).to eq({})
    end
  end

  describe "remove" do
    it "should remove the specified record, if any" do
      u = User.create
      b = Board.create(user: u)
      link = UserLink.generate(u, b, 'bacon')
      link.save
      expect(UserLink.count).to eq(1)

      UserLink.remove(u, b, 'something')
      expect(UserLink.count).to eq(1)
      
      UserLink.remove(User.create, b, 'bacon')
      expect(UserLink.count).to eq(1)
      
      UserLink.remove(u, Board.create(user: u), 'bacon')
      expect(UserLink.count).to eq(1)
      
      UserLink.remove(u, b, 'bacon')
      expect(UserLink.count).to eq(0)
    end
  end

  describe "links_for" do
    it "should include both old and new user links" do
      u = User.create
      u2 = User.create
      b = Board.create(user: u)
      o = Organization.create
      ou = OrganizationUnit.create(organization: o)
      ou.settings['supervisors'] = [
        {},
        {'user_id' => u.global_id, 'edit_permission' => true}
      ]
      ou.settings['communicators'] = [
        {'user_id' => u.global_id}
      ]
      ou.save
      link = UserLink.generate(u, b, 'bacon')
      link.save
      u.settings['boards_shared_with_me'] = [{
        'board_id' => '1_12345',
        'include_downstream' => true,
        'allow_editing' => true,
        'pending' => true,
        'board_key' => 'a/b'
      }]
      u.settings['supervisors'] = [{
        'user_id' => u2.global_id,
        'edit_permission' => true, 
        'organization_unit_ids' => ['a', 'b']
      }]
      u.settings['supervisees'] = [{
        'user_id' => u2.global_id,
        'edit_permission' => true,
        'organization_unit_ids' => ['c', 'd']
      }]
      u.settings['managed_by'] = {}
      u.settings['managed_by'][o.global_id] = {
        'sponsored' => true,
        'pending' => true
      }
      u.settings['manager_for'] = {}
      u.settings['manager_for'][o.global_id] = {
        'full_manager' => true
      }
      u.settings['supervisor_for'] = {}
      u.settings['supervisor_for'][o.global_id] = {
        'pending' => true
      }
      u.save
      expect(UserLink.links_for(u)).to eq([
        {
          'user_id' => u.global_id,
          'record_code' => Webhook.get_record_code(b),
          'type' => 'bacon', 
          'state' => {}
        }
      ])
    end

    it "should include both old and new org links" do
      u = User.create
      u2 = User.create
      u3 = User.create
      u4 = User.create
      o = Organization.create
      o.settings['attached_user_ids'] = {
        'user' => [u.global_id, u2.global_id, u3.global_id],
        'sponsored_user' => [u.global_id],
        'approved_user' => [u.global_id, u2.global_id],
        'manager' => [u4.global_id],
        'supervisor' => [u4.global_id],
        'subscription' => [u4.global_id]
      }
      link = UserLink.generate(u, o, 'bacon')
      link.save
      expect(UserLink.links_for(o)).to eq([
        {
          'user_id' => u.global_id,
          'record_code' => Webhook.get_record_code(o),
          'type' => 'bacon',
          'state' => {}
        },
      ])
    end
    
    it "should include both old and new board links" do
      u = User.create
      u2 = User.create
      u3 = User.create
      u4 = User.create
      b = Board.create(user: u)
      link = UserLink.generate(u, b, 'bacon')
      link.save
      b.share_with(u4, true, false)
      u.settings['boards_i_shared'] = {}
      u.settings['boards_i_shared'][b.global_id] = [
        {
          'user_id' => u2.global_id,
          'include_downstream' => true,
          'allow_editing' => true,
          'pending' => true,
          'user_name' => 'whatever'
        },
        {
          'user_id' => u3.global_id,
          'user_name' => 'bob'
        },
        {
          'user_id' => '11111',
          'user_name' => 'sally',
          'include_downstream' => false,
          'allow_editing' => false,
          'pending' => false
        }
      ]
      u.save
      expect(UserLink.links_for(b)).to eq([
        {
          'user_id' => u.global_id,
          'record_code' => Webhook.get_record_code(b),
          'type' => 'bacon',
          'state' => {}
        },
        {
          'user_id' => u4.global_id,
          'record_code' => Webhook.get_record_code(b),
          'type' => 'board_share',
          'state' => {
            'board_key' => b.key,
            'sharer_id' => u.global_id,
            'sharer_user_name' => u.user_name,
            'include_downstream' => true,
            'pending' => false,
            'user_name' => u4.user_name
          }
        },
      ])
    end
    
    # The database returns rows in no promised order (seen 2026-12-11: this file's "old and new board
    # links" example failed in CI with the same two links swapped)
    it "should list links oldest first, whatever order the database returns them in" do
      u = User.create
      u2 = User.create
      b = Board.create(user: u)
      UserLink.generate(u, b, 'first').save
      UserLink.generate(u2, b, 'second').save
      # A database free to return rows in any order: here, newest first unless told otherwise
      allow(UserLink).to receive(:where).and_wrap_original do |original, *args|
        rows = original.call(*args)
        rows.define_singleton_method(:to_ary) { order_values.empty? ? to_a.reverse : to_a }
        rows
      end
      expect(UserLink.links_for(b, true).map{|l| l['type'] }).to eq(['first', 'second'])
    end

    it "should list a person's links oldest first in each group, whatever order the database returns them in" do
      u = User.create
      other = User.create
      b1 = Board.create(user: other)
      b2 = Board.create(user: other)
      UserLink.generate(u, b1, 'own_first').save
      UserLink.generate(u, b2, 'own_second').save
      [['second_party_first', b1], ['second_party_second', b2]].each do |type, board|
        link = UserLink.generate(other, board, type)
        link.secondary_user_id = u.id
        link.save
      end
      allow(UserLink).to receive(:where).and_wrap_original do |original, *args|
        rows = original.call(*args)
        rows.define_singleton_method(:to_ary) { order_values.empty? ? to_a.reverse : to_a }
        rows
      end
      expect(UserLink.links_for(u, true).map{|l| l['type'] }).to eq(['own_first', 'own_second', 'second_party_first', 'second_party_second'])
    end

    it "should include both old and new unit links" do
      o = Organization.create
      ou = OrganizationUnit.create(organization: o)
      u = User.create
      u2 = User.create
      ou.settings['supervisors'] = [{
        'user_id' => u.global_id,
        'user_name' => 'jobs',
        'edit_permission' => true
      }]
      ou.settings['communicators'] = [{
        'user_id' => u2.global_id,
        'user_name' => 'blech'
      }]
      link = UserLink.generate(u, ou, 'bacon')
      link.save
      expect(UserLink.links_for(ou)).to eq([
        {
          'user_id' => u.global_id,
          'record_code' => Webhook.get_record_code(ou),
          'type' => 'bacon',
          'state' => {}
        },
      ])
    end
  end

  describe "assert_links" do
    it "should assert and remove old user links" do
      u = User.create
      u2 = User.create
      b = Board.create(user: u)
      o = Organization.create
      ou = OrganizationUnit.create(organization: o)
      ou.settings['supervisors'] = [
        {},
        {'user_id' => u.global_id, 'edit_permission' => true}
      ]
      ou.settings['communicators'] = [
        {'user_id' => u.global_id}
      ]
      ou.save
      link = UserLink.generate(u, b, 'bacon')
      link.save
      u.settings['boards_i_shared'] = []
      u.settings['boards_shared_with_me'] = [{
        'board_id' => b.global_id,
        'include_downstream' => true,
        'allow_editing' => true,
        'pending' => true,
        'board_key' => 'a/b'
      },
      {
        'board_id' => '12345',
        'include_downstream' => true,
        'allow_editing' => true,
        'pending' => true,
        'board_key' => 'a/b'
      }]
      u.settings['supervisors'] = [{
        'user_id' => u2.global_id,
        'edit_permission' => true, 
        'organization_unit_ids' => ['a', 'b']
      }]
      u.settings['supervisees'] = [{
        'user_id' => u2.global_id,
        'edit_permission' => true,
        'organization_unit_ids' => ['c', 'd']
      }]
      u.settings['managed_by'] = {}
      u.settings['managed_by'][o.global_id] = {
        'sponsored' => true,
        'pending' => true
      }
      u.settings['manager_for'] = {}
      u.settings['manager_for'][o.global_id] = {
        'full_manager' => true
      }
      u.settings['supervisor_for'] = {}
      u.settings['supervisor_for'][o.global_id] = {
        'pending' => true
      }
      u.save
      expect(UserLink.links_for(u).length).to eq(1)
      expect(UserLink.assert_links(u)).to eq(true)
      expect(UserLink.links_for(u.reload).length).to eq(1)
      expect(UserLink.links_for(u.reload).sort_by{|l| [l['type'], l['user_id'], l['record_code']] }).to eq([
        {
          'user_id' => u.global_id,
          'record_code' => Webhook.get_record_code(b),
          'type' => 'bacon', 
          'state' => {}
        }
      ])

      # ['boards_shared_with_me', 'boards_i_shared', 'supervisors', 'supervisees', 'managed_by', 'manager_for', 'supervisor_for'].each do |key|
      #   expect(u.settings[key]).to eq(nil)
      #   expect(u.settings["#{key}_old"]).to_not eq(nil)
      # end
    end
    
    it "should assert and remove old org links" do
      u = User.create
      u2 = User.create
      u3 = User.create
      u4 = User.create
      o = Organization.create
      o.settings['attached_user_ids'] = {
        'user' => [u.global_id, u2.global_id, u3.global_id],
        'sponsored_user' => [u.global_id],
        'approved_user' => [u.global_id, u2.global_id],
        'manager' => [u4.global_id],
        'supervisor' => [u4.global_id],
        'subscription' => [u4.global_id]
      }
      link = UserLink.generate(u, o, 'bacon')
      link.save
      expect(UserLink.links_for(o).length).to eq(1)
      expect(UserLink.assert_links(o)).to eq(true)
      expect(UserLink.links_for(o.reload).length).to eq(1)
      expect(UserLink.links_for(o).sort_by{|l| [l['type'], l['user_id'], l['record_code']] }).to eq([
        {
          'user_id' => u.global_id,
          'record_code' => Webhook.get_record_code(o),
          'type' => 'bacon',
          'state' => {}
        },
      ])
    end
    
    it "should assert and remove old unit links" do
      o = Organization.create
      ou = OrganizationUnit.create(organization: o)
      u = User.create
      u2 = User.create
      ou.settings['supervisors'] = [{
        'user_id' => u.global_id,
        'user_name' => 'jobs',
        'edit_permission' => true
      }]
      ou.settings['communicators'] = [{
        'user_id' => u2.global_id,
        'user_name' => 'blech'
      }]
      link = UserLink.generate(u, ou, 'bacon')
      link.save
      expect(UserLink.links_for(ou).length).to eq(1)
      expect(UserLink.assert_links(ou)).to eq(true)
      expect(UserLink.links_for(ou.reload).length).to eq(1)
      expect(UserLink.links_for(ou)).to eq([
        {
          'user_id' => u.global_id,
          'record_code' => Webhook.get_record_code(ou),
          'type' => 'bacon',
          'state' => {}
        },
      ])
    end
  end
end
