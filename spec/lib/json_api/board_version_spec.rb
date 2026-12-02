require 'spec_helper'

describe JsonApi::BoardVersion do
  it "should have defined pagination defaults" do
    expect(JsonApi::BoardVersion::TYPE_KEY).to eq('boardversion')
    expect(JsonApi::BoardVersion::DEFAULT_PAGE).to eq(25)
    expect(JsonApi::BoardVersion::MAX_PAGE).to eq(50)
  end

  describe "build_json" do
    # Board#update_privacy (the batch privacy cascade) describes its save; history must list it.
    it "lists a version saved by the batch privacy change" do
      u = User.create
      b = Board.create(:user => u)
      b.update_privacy('public', u, [b.global_id])
      expect(b.reload.settings['edit_description']['notes']).to eq(['batch set to public'])

      json = nil
      expect { json = JsonApi::BoardVersion.paginate({}, Board.user_versions(b.global_id)) }.not_to raise_error
      expect(json['boardversion'].map { |v| v['action'] }).to include('batch set to public')
    end

    # Board#update_privacy makes any level other than public or unlisted private.
    it "describes a batch change to private as private" do
      u = User.create
      b = Board.create(:user => u, :public => true)
      b.update_privacy('private', u, [b.global_id])
      b.reload
      expect(b.public).to eq(false)
      expect(b.settings['edit_description']['notes']).to eq(['batch set to private'])

      b.update_privacy('anything else', u, [b.global_id])
      expect(b.reload.settings['edit_description']['notes']).to eq(['batch set to private'])
    end

    it "describes a batch change to unlisted as unlisted" do
      u = User.create
      b = Board.create(:user => u)
      b.update_privacy('unlisted', u, [b.global_id])
      b.reload
      expect(b.settings['unlisted']).to eq(true)
      expect(b.settings['edit_description']['notes']).to eq(['batch set to unlisted'])

      json = JsonApi::BoardVersion.paginate({}, Board.user_versions(b.global_id))
      version = json['boardversion'].detect { |v| v['action'] == 'batch set to unlisted' }
      expect(version['modifier']['user_name']).to eq(u.user_name)
    end

    # Board#generate_defaults keeps LAMP/WFL-named and protected-vocabulary boards private
    # (app/models/board.rb:984-997); the note names the level the save left, not the one asked for.
    it "describes a batch change that the board's own rules keep private as private" do
      u = User.create
      lamp = Board.create(:user => u, :settings => {'name' => 'LAMP words'})
      lamp.update_privacy('public', u, [lamp.global_id])
      lamp.reload
      expect(lamp.public).to eq(false)
      expect(lamp.settings['edit_description']['notes']).to eq(['batch set to private'])

      protected_board = Board.create(:user => u, :settings => {'protected' => {'vocabulary' => true}})
      protected_board.update_privacy('unlisted', u, [protected_board.global_id])
      protected_board.reload
      expect(protected_board.public).to eq(false)
      expect(protected_board.settings['edit_description']['notes']).to eq(['batch set to private'])
    end

    # Versions already stored in production hold that description's notes as a single String.
    it "labels a version whose stored notes are a single String" do
      u = User.create
      stored = Board.new(settings: {'name' => 'stored', 'edit_description' => {'timestamp' => 1.0, 'notes' => 'batch set to public'}})
      version = PaperTrail::Version.new(item_type: 'Board', event: 'update', whodunnit: "user:#{u.global_id}", created_at: Time.now)
      allow(Board).to receive(:load_version).with(version).and_return(stored)

      json = nil
      expect { json = JsonApi::BoardVersion.build_json(version) }.not_to raise_error
      expect(json['action']).to eq('batch set to public')
    end
    it "should return appropriate attributes" do
      u = User.create
      PaperTrail.request.whodunnit = "user:#{u.global_id}"
      b = Board.process_new({'name' => 'fred'}, {'user' => u})
      expect(b.settings['edit_description']).to eq(nil)
      b.process({'name' => 'jed'}, {'user' => u})
      expect(b.settings['edit_description']['notes']).to eq(['renamed the board'])
      PaperTrail.request.whodunnit = "admin:somebody@example.com"
      b.process({'buttons' => [{'id' => 1, 'label' => 'something'}]})
      expect(b.settings['edit_description']['notes']).to eq(['modified buttons'])
      PaperTrail.request.whodunnit = "user:#{u.global_id}"
      b.process({'name' => 'jed'}, {'user' => u})
      expect(b.settings['edit_description']).to eq(nil)
      b.destroy
      
      vs = PaperTrail::Version.where(:item_type => 'Board', :item_id => b.id)
      version_count = vs.length
      expect(version_count).to be >= 5
      
      versions = Board.user_versions(b.global_id)
      expect(versions.length).to eq(version_count)
      
      versions_json = JsonApi::BoardVersion.paginate({}, versions)
      expect(versions_json['boardversion'].length).to eq(version_count)
      expect(versions_json['boardversion'][0]['action']).to eq('deleted')
      expect(versions_json['boardversion'][0]['modifier']['user_name']).to eq(u.user_name)
      expect(versions_json['boardversion'][1]['action']).to eq('updated')
      expect(versions_json['boardversion'][1]['modifier']['user_name']).to eq(u.user_name)
      expect(versions_json['boardversion'][2]['action']).to eq('modified buttons')
      expect(versions_json['boardversion'][2]['modifier']['description']).to eq('LingoLinq Admin')
      expect(versions_json['boardversion'][3]['action']).to eq('renamed the board')
      expect(versions_json['boardversion'][3]['modifier']['user_name']).to eq(u.user_name)
      expect(versions_json['boardversion'][-1]['action']).to eq('created')
      expect(versions_json['boardversion'][-1]['modifier']['user_name']).to eq(u.user_name)
    end
    
    it "should return appropriate version descriptions" do
      u = User.create
      PaperTrail.request.whodunnit = "user:#{u.global_id}"
      b = Board.process_new({'name' => 'fred'}, {'user' => u})
      expect(b.settings['edit_description']).to eq(nil)
      b.process({'name' => 'jed'}, {'user' => u})
      expect(b.settings['edit_description']['notes']).to eq(['renamed the board'])
      PaperTrail.request.whodunnit = "admin:somebody@example.com"
      b.process({'buttons' => [{'id' => 1, 'label' => 'something'}]})
      expect(b.settings['edit_description']['notes']).to eq(['modified buttons'])
      PaperTrail.request.whodunnit = "user:#{u.global_id}"
      b.process({'name' => 'jed'}, {'user' => u})
      expect(b.settings['edit_description']).to eq(nil)
      b.destroy
      
      vs = PaperTrail::Version.where(:item_type => 'Board', :item_id => b.id)
      version_count = vs.length
      expect(version_count).to be >= 5
      
      versions = Board.user_versions(b.global_id)
      expect(versions.length).to eq(version_count)
      
      versions_json = JsonApi::BoardVersion.paginate({}, versions)
      expect(versions_json['boardversion'].length).to eq(version_count)
      expect(versions_json['boardversion'][0]['action']).to eq('deleted')
      expect(versions_json['boardversion'][1]['action']).to eq('updated')
      expect(versions_json['boardversion'][2]['action']).to eq('modified buttons')
      expect(versions_json['boardversion'][3]['action']).to eq('renamed the board')
      expect(versions_json['boardversion'][-1]['action']).to eq('created')
    end
    
    it "should return modifier if available" do
      u = User.create
      PaperTrail.request.whodunnit = "user:#{u.global_id}"
      b = Board.process_new({'name' => 'fred'}, {'user' => u})
      expect(b.settings['edit_description']).to eq(nil)
      b.process({'name' => 'jed'}, {'user' => u})
      expect(b.settings['edit_description']['notes']).to eq(['renamed the board'])
      PaperTrail.request.whodunnit = "admin:somebody@example.com"
      b.process({'buttons' => [{'id' => 1, 'label' => 'something'}]})
      expect(b.settings['edit_description']['notes']).to eq(['modified buttons'])
      PaperTrail.request.whodunnit = "user:#{u.global_id}"
      b.process({'name' => 'jed'}, {'user' => u})
      expect(b.settings['edit_description']).to eq(nil)
      b.destroy
      
      vs = PaperTrail::Version.where(:item_type => 'Board', :item_id => b.id)
      version_count = vs.length
      expect(version_count).to be >= 5
      
      versions = Board.user_versions(b.global_id)
      expect(versions.length).to eq(version_count)
      
      versions_json = JsonApi::BoardVersion.paginate({}, versions)
      expect(versions_json['boardversion'].length).to eq(version_count)
      expect(versions_json['boardversion'][0]['action']).to eq('deleted')
      expect(versions_json['boardversion'][0]['modifier']['user_name']).to eq(u.user_name)
      expect(versions_json['boardversion'][1]['action']).to eq('updated')
      expect(versions_json['boardversion'][1]['modifier']['user_name']).to eq(u.user_name)
      expect(versions_json['boardversion'][2]['action']).to eq('modified buttons')
      expect(versions_json['boardversion'][2]['modifier']['description']).to eq('LingoLinq Admin')
      expect(versions_json['boardversion'][3]['action']).to eq('renamed the board')
      expect(versions_json['boardversion'][3]['modifier']['user_name']).to eq(u.user_name)
      expect(versions_json['boardversion'][-1]['action']).to eq('created')
      expect(versions_json['boardversion'][-1]['modifier']['user_name']).to eq(u.user_name)
    end
    
    it "should return a fallback modifier if none specified" do
      u = User.create
      PaperTrail.request.whodunnit = "user:asdf"
      b = Board.process_new({'name' => 'fred'}, {'user' => u})
      expect(b.settings['edit_description']).to eq(nil)
      b.process({'name' => 'jed'}, {'user' => u})
      expect(b.settings['edit_description']['notes']).to eq(['renamed the board'])
      PaperTrail.request.whodunnit = "admin:somebody@example.com"
      b.process({'name' => 'ned', 'buttons' => [{'id' => 1, 'label' => 'something'}]})
      expect(b.settings['edit_description']['notes']).to eq(['renamed the board', 'modified buttons'])
      PaperTrail.request.whodunnit = "user:#{u.global_id}"
      b.process({}, {'user' => u})
      expect(b.settings['edit_description']).to eq(nil)
      expect(b.settings['name']).to eq('ned')
      b.destroy
      
      vs = PaperTrail::Version.where(:item_type => 'Board', :item_id => b.id)
      version_count = vs.length
      expect(version_count).to be >= 5
      
      versions = Board.user_versions(b.global_id)
      expect(versions.length).to eq(version_count)
      
      versions_json = JsonApi::BoardVersion.paginate({}, versions)
      expect(versions_json['boardversion'].length).to eq(version_count)
      expect(versions_json['boardversion'][0]['action']).to eq('deleted')
      expect(versions_json['boardversion'][0]['modifier']['user_name']).to eq(u.user_name)
      expect(versions_json['boardversion'][0]['name']).to eq('ned')
      expect(versions_json['boardversion'][1]['action']).to eq('updated')
      expect(versions_json['boardversion'][1]['modifier']['user_name']).to eq(u.user_name)
      expect(versions_json['boardversion'][1]['name']).to eq('ned')
      expect(versions_json['boardversion'][2]['action']).to eq('renamed the board, modified buttons')
      expect(versions_json['boardversion'][2]['modifier']['description']).to eq('LingoLinq Admin')
      expect(versions_json['boardversion'][2]['name']).to eq('ned')
      renamed_idx = versions_json['boardversion'].index { |v| v['action'] == 'renamed the board' }
      expect(renamed_idx).to_not be_nil
      expect(versions_json['boardversion'][renamed_idx]['modifier']['description']).to eq('Unknown User')
      expect(versions_json['boardversion'][renamed_idx]['modifier']['image']).to eq("#{JsonApi::Json.absolute_host}/avatars/avatar-0.png")
      expect(versions_json['boardversion'][renamed_idx]['name']).to eq('jed')
      expect(versions_json['boardversion'][-1]['action']).to eq('created')
      expect(versions_json['boardversion'][-1]['modifier']['description']).to eq('Unknown User')
      expect(versions_json['boardversion'][-1]['name']).to eq(nil)
    end
    
    it "should include immediately upstream board ids if admin specified" do
      u = User.create
      PaperTrail.request.whodunnit = "user:#{u.global_id}"
      b = Board.create(:user => u)
      b2 = Board.create(:user => u)
      b2.process({'buttons' => [
        {'id' => 1, 'load_board' => {'id' => b.global_id, 'key' => b.key}}
      ]}, {'user' => u})
      PaperTrail.request.whodunnit = nil
      Worker.process_queues
      expect(b.reload.settings['immediately_upstream_board_ids']).to eq([b2.global_id])
      
      PaperTrail.request.whodunnit = "user:#{u.global_id}"
      b.process({'name' => 'jed'}, {'user' => u})
      b.destroy
      
      vs = PaperTrail::Version.where(:item_type => 'Board', :item_id => b.id)
      version_count = vs.length
      expect(version_count).to be >= 3
      
      versions = Board.user_versions(b.global_id)
      expect(versions.length).to eq(version_count)
      
      versions_json = JsonApi::BoardVersion.paginate({}, versions, {:admin => true})
      expect(versions_json['boardversion'].length).to eq(version_count)
      expect(versions_json['boardversion'][0]['immediately_upstream_boards']).to eq([{:id => b2.global_id, :key => b2.key}])
      expect(versions_json['boardversion'][1]['immediately_upstream_boards']).to eq([{:id => b2.global_id, :key => b2.key}])
      expect(versions_json['boardversion'][-1]['immediately_upstream_boards']).to eq([])

      versions_json = JsonApi::BoardVersion.paginate({}, versions)
      expect(versions_json['boardversion'].length).to eq(version_count)
      expect(versions_json['boardversion'][0]['immediately_upstream_boards']).to eq(nil)
      expect(versions_json['boardversion'][1]['immediately_upstream_boards']).to eq(nil)
      expect(versions_json['boardversion'][-1]['immediately_upstream_boards']).to eq(nil)
    end
    
    it "should include grid" do
      u = User.create
      PaperTrail.request.whodunnit = "user:#{u.global_id}"
      b = Board.process_new({'name' => 'fred', 'buttons' => [{'id' => 1, 'label' => 'bacon'}], 'grid' => {'rows' => 1, 'columns' => 1, 'order' => [[1]]}}, {'user' => u})
      b.process({'name' => 'jed', 'buttons' => [{'id' => 2, 'label' => 'choice'}], 'grid' => {'rows' => 2, 'columns' => 2, 'order' => [[nil, 2], [nil, nil]]}}, {'user' => u})
      PaperTrail.request.whodunnit = "admin:somebody@example.com"
      b.process({'buttons' => [{'id' => 1, 'label' => 'something'}], 'grid' => {'rows' => 1, 'columns' => 2, 'order' => [[nil, 1]]}})
      PaperTrail.request.whodunnit = "user:#{u.global_id}"
      b.process({'name' => 'jed', 'buttons' => [{'id' => 2, 'label' => 'face'}], 'grid' => {'rows' => 1, 'columns' => 3, 'order' => [[nil, 3, nil]]}}, {'user' => u})
      b.destroy
      
      vs = PaperTrail::Version.where(:item_type => 'Board', :item_id => b.id)
      version_count = vs.length
      expect(version_count).to be >= 5
      
      versions = Board.user_versions(b.global_id)
      expect(versions.length).to eq(version_count)
      
      versions_json = JsonApi::BoardVersion.paginate({}, versions)
      expect(versions_json['boardversion'].length).to eq(version_count)
      expect(versions_json['boardversion'][0]['action']).to eq('deleted')
      expect(versions_json['boardversion'][0]['modifier']['user_name']).to eq(u.user_name)
      expect(versions_json['boardversion'][0]['grid']['columns']).to eq(3)
      expect(versions_json['boardversion'][0]['grid']['rows']).to eq(1)
      expect(versions_json['boardversion'][0]['grid']['order'][0]).to include(3)
      expect(versions_json['boardversion'][1]['action']).to eq('modified buttons')
      expect(versions_json['boardversion'][1]['modifier']['user_name']).to eq(u.user_name)
      expect(versions_json['boardversion'][1]['grid']['rows']).to eq(1)
      expect(versions_json['boardversion'][1]['grid']['columns']).to eq(3)
      expect(versions_json['boardversion'][1]['grid']['order'][0]).to include(3)
      expect(versions_json['boardversion'][2]['action']).to eq('modified buttons')
      expect(versions_json['boardversion'][2]['modifier']['description']).to eq('LingoLinq Admin')
      expect(versions_json['boardversion'][2]['grid']).to eq({'rows' => 1, 'columns' => 2, 'order' => [[nil, 1]]})
      expect(versions_json['boardversion'][3]['action']).to eq('renamed the board, modified buttons')
      expect(versions_json['boardversion'][3]['modifier']['user_name']).to eq(u.user_name)
      expect(versions_json['boardversion'][3]['grid']).to eq({'rows' => 2, 'columns' => 2, 'order' => [[nil, 2], [nil, nil]]})
      expect(versions_json['boardversion'][-1]['action']).to eq('created')
      expect(versions_json['boardversion'][-1]['modifier']['user_name']).to eq(u.user_name)
      expect(versions_json['boardversion'][-1]['grid']).to eq(nil)
    end
    
    it "should include button labels" do
      u = User.create
      PaperTrail.request.whodunnit = "user:#{u.global_id}"
      b = Board.process_new({'name' => 'fred', 'buttons' => [{'id' => 1, 'label' => 'bacon'}], 'grid' => {'rows' => 1, 'columns' => 1, 'order' => [[1]]}}, {'user' => u})
      b.process({'name' => 'jed', 'buttons' => [{'id' => 2, 'label' => 'choice'}], 'grid' => {'rows' => 2, 'columns' => 2, 'order' => [[nil, 2], [nil, nil]]}}, {'user' => u})
      PaperTrail.request.whodunnit = "admin:somebody@example.com"
      b.process({'buttons' => [{'id' => 1, 'label' => 'something'}], 'grid' => {'rows' => 1, 'columns' => 2, 'order' => [[nil, 1]]}})
      PaperTrail.request.whodunnit = "user:#{u.global_id}"
      b.process({'name' => 'jed', 'buttons' => [{'id' => 2, 'label' => 'face'}], 'grid' => {'rows' => 1, 'columns' => 3, 'order' => [[nil, 3, nil]]}}, {'user' => u})
      b.destroy
      
      vs = PaperTrail::Version.where(:item_type => 'Board', :item_id => b.id)
      version_count = vs.length
      expect(version_count).to be >= 5
      
      versions = Board.user_versions(b.global_id)
      expect(versions.length).to eq(version_count)
      
      versions_json = JsonApi::BoardVersion.paginate({}, versions)
      expect(versions_json['boardversion'].length).to eq(version_count)
      expect(versions_json['boardversion'][0]['action']).to eq('deleted')
      expect(versions_json['boardversion'][0]['modifier']['user_name']).to eq(u.user_name)
      expect(versions_json['boardversion'][0]['button_labels']).to eq(['face'])
      expect(versions_json['boardversion'][1]['action']).to eq('modified buttons')
      expect(versions_json['boardversion'][1]['modifier']['user_name']).to eq(u.user_name)
      expect(versions_json['boardversion'][1]['button_labels']).to eq(['face'])
      expect(versions_json['boardversion'][2]['action']).to eq('modified buttons')
      expect(versions_json['boardversion'][2]['modifier']['description']).to eq('LingoLinq Admin')
      expect(versions_json['boardversion'][2]['button_labels']).to eq(['something'])
      expect(versions_json['boardversion'][3]['action']).to eq('renamed the board, modified buttons')
      expect(versions_json['boardversion'][3]['modifier']['user_name']).to eq(u.user_name)
      expect(versions_json['boardversion'][3]['button_labels']).to eq(['choice'])
      expect(versions_json['boardversion'][-1]['action']).to eq('created')
      expect(versions_json['boardversion'][-1]['modifier']['user_name']).to eq(u.user_name)
      expect(versions_json['boardversion'][-1]['button_labels']).to eq(nil)
    end
  end
end
