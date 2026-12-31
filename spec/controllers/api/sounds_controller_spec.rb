 require 'spec_helper'

describe Api::SoundsController, :type => :controller do
  describe "create" do
    it "should require api token" do
      post :create, params: {}
      assert_missing_token
    end
    
    env_wrap('UPLOADS_S3_BUCKET' => 'lingolinq-dev-uploads') do
      it "should create a sound based on the passer parameters" do
        token_user
        url = "https://lingolinq-dev-uploads.s3.amazonaws.com/bacon.mp3"
        post :create, params: {:sound => {'url' => url, 'content_type' => 'audio/mp3'}}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['sound']['id']).not_to eq(nil)
        expect(json['sound']['url']).to match(/bacon\.mp3$/)
        expect(json['meta']).to eq(nil)
      end
    end
    
    it "should return meta (upload information) for pending sounds" do
      token_user
      url = "https://www.example.com/pic.mp3"
      post :create, params: {:sound => {'url' => url, 'content_type' => 'audio/mp3'}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['sound']['id']).not_to eq(nil)
      expect(json['sound']['pending']).to eq(true)
      expect(json['sound']['url']).to eq(nil)
      expect(json['meta']).not_to eq(nil)
    end
    
    it "should error gracefully on sound create fail" do
      token_user
      url = "https://www.example.com/pic.mp3"
      expect_any_instance_of(ButtonSound).to receive(:process_params){|u| u.add_processing_error("bacon") }.and_return(false)
      post :create, params: {:sound => {'url' => url, 'content_type' => 'audio/mp3'}}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq("sound creation failed")
      expect(json['errors']).to eq(["bacon"])
    end

    env_wrap('UPLOADS_S3_BUCKET' => 'lingolinq-dev-uploads') do
      it "should allow creating sounds on behalf of a supervisee" do
        token_user
        u = User.create
        User.link_supervisor_to_user(@user, u)
        url = "https://lingolinq-dev-uploads.s3.amazonaws.com/bacon.mp3"
        post :create, params: {:sound => {'user_id' => u.global_id, 'url' => url, 'content_type' => 'audio/mp3'}}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['sound']['id']).not_to eq(nil)
        expect(json['sound']['url']).to match(/bacon\.mp3$/)
        expect(json['meta']).to eq(nil)
        bs = ButtonSound.find_by_global_id(json['sound']['id'])
        expect(bs).to_not eq(nil)
        expect(bs.user).to eq(u)
      end
    end
    
    it "should not allow creating sounds for someone who is not a supervisee" do
      token_user
      u = User.create
      url = "https://#{ENV['UPLOADS_S3_BUCKET']}.s3.amazonaws.com/bacon.mp3"
      post :create, params: {:sound => {'user_id' => u.global_id, 'url' => url, 'content_type' => 'audio/mp3'}}
      assert_unauthorized
    end

    env_wrap('UPLOADS_S3_BUCKET' => 'lingolinq-dev-uploads') do
      it "should treat nested sound[user_id]=self as the authenticated user" do
        token_user
        url = "https://lingolinq-dev-uploads.s3.amazonaws.com/bacon.mp3"
        post :create, params: {:sound => {'user_id' => 'self', 'url' => url, 'content_type' => 'audio/mp3'}}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json['sound']['id']).not_to eq(nil)
        bs = ButtonSound.find_by_global_id(json['sound']['id'])
        expect(bs).to_not eq(nil)
        expect(bs.user).to eq(@user)
      end

      it "should ignore blank nested sound[user_id] and own the sound as the authenticated user" do
        token_user
        url = "https://lingolinq-dev-uploads.s3.amazonaws.com/bacon.mp3"
        post :create, params: {:sound => {'user_id' => '', 'url' => url, 'content_type' => 'audio/mp3'}}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        bs = ButtonSound.find_by_global_id(json['sound']['id'])
        expect(bs.user).to eq(@user)
      end
    end
  end
  
  describe "upload_success" do
    it "should not require api token" do
      get :upload_success, params: {:sound_id => "1234"}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'confirmed' => false, 'message' => 'Invalid confirmation key'})
    end
    
    it "should error for bad confirmation key" do
      get :upload_success, params: {:sound_id => "1234"}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'confirmed' => false, 'message' => 'Invalid confirmation key'})
    end
    
    it "should error for valid confirmation key but missing from server" do
      token_user
      s = ButtonSound.create(:user => @user, :settings => {'content_type' => 'audio/mp3'})
      config = Uploader.remote_upload_config
      expect(Uploader).to receive(:remote_upload_exists?).with(config[:upload_url] + s.full_filename).and_return(false)
      get :upload_success, params: {:sound_id => s.global_id, :confirmation => s.confirmation_key}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({'confirmed' => false, 'message' => 'File not found'})
    end
    
    it "should succeed for valid confirmation key that is found on server" do
      token_user
      s = ButtonSound.create(:user => @user, :settings => {'content_type' => 'audio/mp3'})
      config = Uploader.remote_upload_config
      expect(Uploader).to receive(:remote_upload_exists?).with(config[:upload_url] + s.full_filename).and_return(true)
      get :upload_success, params: {:sound_id => s.global_id, :confirmation => s.confirmation_key}
      json = JSON.parse(response.body)
      expect(response).to be_successful
      expect(s.reload.url).not_to eq(nil)
      expect(s.settings['pending']).to eq(false)
      expect(json).to eq({'confirmed' => true, 'url' => s.url})
    end

    # Prod Block Public Access makes unsigned HEAD 403 even after a successful
    # SigV4 POST. Confirmation must use Uploader.remote_upload_exists?
    # (authenticated head_object), not Typhoeus.head of the raw bucket URL
    # (app/controllers/concerns/remote_uploader.rb).
    it "should confirm when authenticated head finds the object even if the public HEAD fails" do
      token_user
      s = ButtonSound.create(:user => @user, :settings => {'content_type' => 'audio/mp3'})
      config = Uploader.remote_upload_config
      url = config[:upload_url] + s.full_filename
      allow(Typhoeus).to receive(:head).with(url).and_return(OpenStruct.new(:success? => false))
      expect(Uploader).to receive(:remote_upload_exists?).with(url).and_return(true)
      get :upload_success, params: {:sound_id => s.global_id, :confirmation => s.confirmation_key}
      json = JSON.parse(response.body)
      expect(response).to be_successful
      expect(s.reload.url).to eq(url)
      expect(s.settings['pending']).to eq(false)
      expect(json).to eq({'confirmed' => true, 'url' => url})
    end

    # Ember sets sound.url from this JSON (content-grabbers.js) and Button
    # Settings plays <audio src={{model.sound.url}}> (button-settings.hbs).
    # JsonApi::Sound already returns best_url (lib/json_api/sound.rb:11), which
    # is why a hard refresh plays; confirm must return the same playback URL
    # (Uploader.fronted_url, lib/uploader.rb:398) while storing the canonical
    # bucket URL on the record.
    it "should return the CDN playback URL without changing the stored bucket URL" do
      token_user
      s = ButtonSound.create(:user => @user, :settings => {'content_type' => 'audio/mp3'})
      config = Uploader.remote_upload_config
      canonical = config[:upload_url] + s.full_filename
      cdn = 'https://cdn.example.net/' + s.full_filename
      expect(Uploader).to receive(:remote_upload_exists?).with(canonical).and_return(true)
      expect(Uploader).to receive(:fronted_url).with(canonical).and_return(cdn)
      get :upload_success, params: {:sound_id => s.global_id, :confirmation => s.confirmation_key}
      json = JSON.parse(response.body)
      expect(response).to be_successful
      expect(s.reload.url).to eq(canonical)
      expect(json).to eq({'confirmed' => true, 'url' => cdn})
    end
  end
  
  describe "upload form for a pending sound" do
    before { allow(Uploader).to receive(:client_uploads_configured?).and_return(true) }

    it "is given to the owner" do
      token_user
      s = ButtonSound.create(:user => @user, :settings => {'content_type' => 'audio/mp3', 'pending' => true})
      get :show, params: {:id => s.global_id}
      expect(JSON.parse(response.body)['meta']['remote_upload']).to be_present
    end

    # sounds#create needs only supervise on the communicator (sounds_controller.rb:30), so a
    # read-only supervisor recording for them must still get the form for the sound just made.
    it "is given to a read-only supervisor on the sound they just created for a communicator" do
      token_user
      communicator = User.create
      User.link_supervisor_to_user(@user, communicator, nil, false)
      expect(communicator.reload.allows?(@user.reload, 'edit')).to eq(false)
      post :create, params: {:sound => {'user_id' => communicator.global_id, 'content_type' => 'audio/mp3'}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(ButtonSound.find_by_global_id(json['sound']['id']).user_id).to eq(communicator.id)
      expect(json['meta']['remote_upload']).to be_present
    end

    it "is not given to another user" do
      owner = User.create
      s = ButtonSound.create(:user => owner, :settings => {'content_type' => 'audio/mp3', 'pending' => true})
      token_user
      get :show, params: {:id => s.global_id}
      expect(response).to be_successful
      expect(JSON.parse(response.body)['meta']).to eq(nil)
    end
  end

  describe "show" do
    it "should require api token" do
      get :show, params: {:id => 1}
      assert_missing_token
    end
    
    it "should error on not found" do
      token_user
      get :show, params: {:id => '1234'}
      assert_not_found('1234')
    end
    
    it "should return a found object" do
      token_user
      s = ButtonSound.create(:user => @user, :settings => {'content_type' => 'audio/mp3'})
      get :show, params: {:id => s.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['sound']['id']).to eq(s.global_id)
      expect(json['sound']['content_type']).to eq('audio/mp3')
    end
  end
  
  describe "update" do
    it "should require api token" do
      put :update, params: {:id => "1234"}
      assert_missing_token
    end
    
    it "should error on not found" do
      token_user
      put :update, params: {:id => "1234"}
      assert_not_found('1234')
    end
    
    it "should update an object" do
      token_user
      s = ButtonSound.create(:user => @user, :settings => {'content_type' => 'audio/mp3'})
      put :update, params: {:id => s.global_id, :sound => {:license => {'type' => 'CC-By'}}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['sound']['id']).to eq(s.global_id)
      expect(json['sound']['license']).to eq({'type' => 'CC-By'})
    end
    
    it "should error gracefully on sound update fail" do
      expect_any_instance_of(ButtonSound).to receive(:process_params){|u| u.add_processing_error("bacon") }.and_return(false)
      token_user
      s = ButtonSound.create(:user => @user, :settings => {'content_type' => 'audio/mp3'})
      put :update, params: {:id => s.global_id, :sound => {:license => {'type' => 'CC-By'}}}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq("sound update failed")
      expect(json['errors']).to eq(["bacon"])
    end
  end
  
  describe "index" do
    it "should require api token" do
      get 'index'
      assert_missing_token
    end
    
    it "should return a valid user" do
      token_user
      get 'index', params: {'user_id' => 'asdf'}
      assert_not_found('asdf')
    end
    
    it "should require authorization" do
      token_user
      u = User.create
      get 'index', params: {'user_id' => u.global_id}
      assert_unauthorized
    end
    
    it "should return a list of sounds" do
      token_user
      bs = ButtonSound.create(:user => @user)
      get 'index', params: {'user_id' => @user.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['sound'].length).to eq(1)
      expect(json['sound'][0]['id']).to eq(bs.global_id)
    end
  end
  
  describe "destroy" do
    it "should require api token" do
      delete :destroy, params: {id: 'asdf'}
      assert_missing_token
    end
    
    it "should require a valid sound" do
      token_user
      delete :destroy, params: {id: 'asdf'}
      assert_not_found('asdf')
    end
    
    it "should return an error" do
      token_user
      s = ButtonSound.create(user: @user)
      delete :destroy, params: {id: s.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['sound']['id']).to eq(s.global_id)
    end

    # Uploader.removable_by_destroyed_row? decides; see spec/models/concerns/uploadable_removal_spec.rb.
    env_wrap('UPLOADS_S3_BUCKET' => 'lingolinq-dev-uploads') do
      it "should not delete another record's file when a sound with the same address is deleted" do
        owner = User.create
        picture = ButtonImage.create(user: owner)
        url = "https://lingolinq-dev-uploads.s3.amazonaws.com/images/#{picture.id.to_s.split(//).join('/')}/#{picture.global_id}-#{'a' * 128}.png"
        picture.update_columns(url: url, removable: true)
        token_user
        post :create, params: {:sound => {'url' => url, 'content_type' => 'audio/mp3'}}
        expect(response).to be_successful
        sound = ButtonSound.find_by_global_id(JSON.parse(response.body)['sound']['id'])
        expect(sound.url).to eq(url)
        expect(sound.removable).to eq(true)
        allow(Worker).to receive(:schedule).and_call_original
        expect(Worker).not_to receive(:schedule).with(Uploader, :remote_remove, url) # decided at destroy, not only seen in the job
        expect(Uploader).not_to receive(:remote_remove)
        delete :destroy, params: {id: sound.global_id}
        expect(response).to be_successful
        Worker.process_queues
      end
    end
  end
  
  describe "import" do
    it "should require api token" do
      post :import, params: {:url => 'http://www.example.com/sound.zip'}
      assert_missing_token
    end
    
    # Changed 2026-12-22 with Traci's approval: import now accepts only the importer's own upload
    # URL (the one the no-url branch below hands out).
    it "should schedule processing for the importer's own upload url" do
      token_user
      uploads_bucket = ENV['UPLOADS_S3_BUCKET'] || 'lingolinq-dev-uploads'
      url = "https://#{uploads_bucket}.s3.amazonaws.com/imports/sounds/#{@user.global_id}/upload-abc123.zip"
      p = Progress.create
      expect(Progress).to receive(:schedule).with(ButtonSound, :import_for, @user.global_id, url, for_user: @user).and_return(p)
      post :import, params: {:url => url}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['progress']['id']).to eq(p.global_id)
    end

    it "should refuse a url outside the importer's own uploads" do
      token_user
      uploads_bucket = ENV['UPLOADS_S3_BUCKET'] || 'lingolinq-dev-uploads'
      expect(Progress).not_to receive(:schedule)
      [
        'http://www.example.com/sound.zip',
        'https://www.example.com/sound.zip',
        "https://#{uploads_bucket}.s3.amazonaws.com/imports/sounds/#{@user.global_id}0/upload-abc123.zip",
        "https://#{uploads_bucket}.s3.amazonaws.com/imports/boards/#{@user.global_id}/upload-abc123.obz"
      ].each do |url|
        post :import, params: {:url => url}
        expect(response.status).to eq(400), url
        expect(JSON.parse(response.body)['error']).to eq('invalid import URL')
      end
    end
    
    it "should return import upload parameters for no url" do
      token_user
      post :import, params: {:type => 'zip'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['remote_upload']).to_not eq(nil)
      expect(json['remote_upload']['upload_url']).to_not eq(nil)
    end

    it "should answer 503 instead of an unusable upload form when S3 is not configured" do
      token_user
      allow(Uploader).to receive(:client_uploads_configured?).and_call_original
      allow(Uploader).to receive(:remote_upload_config).and_return({
        upload_url: 'https://.s3.amazonaws.com/', access_key: '', secret: '', bucket_name: '', static_bucket_name: ''
      })
      post :import, params: {:type => 'zip'}
      assert_error('File uploads are not available right now', 503)
      expect(response.body).to_not match(/remote_upload/)
    end

    describe "for someone else" do
      # the signed-in person's own upload, so only the person named can be what is refused
      let(:uploads) { "https://#{ENV['UPLOADS_S3_BUCKET'] || 'lingolinq-dev-uploads'}.s3.amazonaws.com/" }
      let(:url) { "#{uploads}imports/sounds/#{@user.global_id}/upload-abc123.zip" }
      let(:communicator) { User.create }

      def link(edit)
        User.link_supervisor_to_user(@user, communicator, nil, edit)
        communicator.reload
        @user.reload
      end

      it "should carry the person from the first request to the import job" do
        token_user
        link(true)
        # spec_helper's stand-in form points at example.com, which the second request refuses
        allow(Uploader).to receive(:remote_upload_params).and_return(upload_url: uploads, upload_params: {})
        post :import, params: {:user_id => communicator.global_id}
        expect(response).to be_successful
        remote = JSON.parse(response.body)['remote_upload']
        # stored under the uploader, imported for the communicator
        expect(remote['success_url']).to include(CGI.escape("imports/sounds/#{@user.global_id}/"))
        carried = Rack::Utils.parse_nested_query(URI.parse(remote['success_url']).query)
        expect(carried['user_id']).to eq(communicator.global_id)

        p = Progress.create
        expect(Progress).to receive(:schedule).with(ButtonSound, :import_for, communicator.global_id, carried['url'], for_user: @user).and_return(p)
        post :import, params: carried
        expect(response).to be_successful
        expect(JSON.parse(response.body)['progress']['id']).to eq(p.global_id)
      end

      it "should import for the signed-in person when they are named" do
        token_user
        expect(Progress).to receive(:schedule).with(ButtonSound, :import_for, @user.global_id, url, for_user: @user).and_return(Progress.create)
        post :import, params: {:url => url, :user_id => 'self'}
        expect(response).to be_successful
      end

      it "should refuse a supporter who can view but not edit, on both requests" do
        token_user
        link(false)
        expect(communicator.allows?(@user, 'supervise')).to eq(true)
        expect(Progress).not_to receive(:schedule)
        [{}, {:url => url}].each do |extra|
          post :import, params: {:user_id => communicator.global_id}.merge(extra)
          assert_unauthorized
        end
      end

      it "should refuse someone who may edit but not supervise" do
        token_user
        link(true)
        allow_any_instance_of(User).to receive(:allows?) { |_, _, permission| permission != 'supervise' }
        expect(Progress).not_to receive(:schedule)
        [{}, {:url => url}].each do |extra|
          post :import, params: {:user_id => communicator.global_id}.merge(extra)
          assert_unauthorized
        end
      end

      it "should refuse an unrelated person, on both requests" do
        token_user
        expect(Progress).not_to receive(:schedule)
        [{}, {:url => url}].each do |extra|
          post :import, params: {:user_id => communicator.global_id}.merge(extra)
          assert_unauthorized
        end
      end

      it "should refuse a blank or unknown person instead of using the signed-in one" do
        token_user
        expect(Progress).not_to receive(:schedule)
        ['', '1_999999'].each do |id|
          [{}, {:url => url}].each do |extra|
            post :import, params: {:user_id => id}.merge(extra)
            assert_not_found(id)
          end
        end
      end
    end
  end

  # No upload form can be issued: a create that needs a client upload must not leave a pending
  # record behind, and reading a pending record must still work, just without the form.
  describe "without S3 configured" do
    before(:each) { allow(Uploader).to receive(:client_uploads_configured?).and_return(false) }

    it "should answer 503 and keep no record when the create needs a client upload" do
      token_user
      expect {
        post :create, params: {:sound => {'url' => 'https://www.example.com/file.mp3', 'content_type' => 'audio/mp3'}}
      }.to_not change(ButtonSound, :count)
      assert_error('File uploads are not available right now', 503)
    end

    it "should still create a record that needs no client upload" do
      token_user
      allow(Uploader).to receive(:valid_remote_url?).and_return(true)
      post :create, params: {:sound => {'url' => 'https://www.example.com/file.mp3', 'content_type' => 'audio/mp3'}}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['sound']['pending']).to eq(false)
      expect(json['meta']).to eq(nil)
    end

    it "should show a pending record without upload params" do
      token_user
      record = ButtonSound.create!(user: @user, settings: {'pending' => true, 'content_type' => 'audio/mp3'})
      get :show, params: {:id => record.global_id}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['sound']['id']).to eq(record.global_id)
      expect(json['sound']['pending']).to eq(true)
      expect(json['meta']).to eq(nil)
    end
  end
end
