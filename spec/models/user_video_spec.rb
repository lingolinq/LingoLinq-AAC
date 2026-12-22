require 'spec_helper'

describe UserVideo, type: :model do
  it "should show correct permissions" do
    v = UserVideo.new
    User.count
    expect(v.permissions_for(nil)).to eq({'user_id' => nil, 'view' => true})
    u = User.create
    expect(v.permissions_for(u)).to eq({'user_id' => u.global_id, 'view' => true})
    v.user = u
    expect(v.permissions_for(u)).to eq({'user_id' => u.global_id, 'view' => true, 'edit' => true})
  end
  
  describe "summary_hash" do
    it "should return a valid summary" do
      v = UserVideo.new
      expect(v.summary_hash).to eq({
        'id' => nil,
        'duration' => nil,
        'url' => nil
      })
      v.save
      v.settings ||= {}
      v.settings['duration'] = 12
      v.url = 'http://www.example.com/video.mp4'
      expect(v.summary_hash).to eq({
        'id' => v.global_id,
        'duration' => 12,
        'url' => 'http://www.example.com/video.mp4'
      })
    end
  end
  
  describe "generate_defaults" do
    it "should generate defaults" do
      v = UserVideo.new
      v.generate_defaults
      expect(v.settings['license']).to eq({'type' => 'private'})
      expect(v.public).to eq(false)
    end
  end
  
  describe "process_params" do
    it "should error if no author defined" do
      expect{ UserVideo.process_new({}, {}) }.to raise_error('user required as video author')
    end
    
    it "should update parameters" do
      u = User.create
      v = UserVideo.new
      expect(v).to receive(:process_url).with('http://www.example.com/video.wmv', {'user' => u})
      expect(v).to receive(:process_license).with('asdf')
      v.process({
        'url' => 'http://www.example.com/video.wmv', 
        'license' => 'asdf', 
        'content_type' => 'video/mp4', 
        'public' => true, 
        'duration' => '14'
      }, {
        'user' => u
      })
      expect(v.url).to eq(nil)
      expect(v.public).to eq(true)
      expect(v.settings['content_type']).to eq('video/mp4')
      expect(v.settings['duration']).to eq(14)
    end

    # A video url is an http(s) url or a data:video/* URI (the frontend sends recorded and picked
    # videos as data:video/...;base64, app/frontend/app/models/video.js:77-79). Anything else is
    # dropped, as ButtonImage#process_params drops a data: URI whose MIME is not image/*.
    describe "url scheme" do
      let(:user) { User.create }
      let(:non_user_params) { {:user => user, :remote_upload_possible => true} }

      it "drops a data: URI that is not a video" do
        v = UserVideo.process_new({'url' => 'data:text/html,<p>x</p>', 'content_type' => 'video/mp4'}, non_user_params)
        expect(v.errored?).to eq(false)
        expect(v.url).to eq(nil)
        expect(v.settings['pending_url']).to eq(nil)
      end

      it "drops a javascript: url" do
        v = UserVideo.process_new({'url' => 'javascript:void(0)', 'content_type' => 'video/mp4'}, non_user_params)
        expect(v.errored?).to eq(false)
        expect(v.url).to eq(nil)
        expect(v.settings['pending_url']).to eq(nil)
      end

      it "drops a url that only contains an allowed scheme after another one" do
        v = UserVideo.process_new({'url' => 'javascript:void(0)//https://www.example.com/video.mp4', 'content_type' => 'video/mp4'}, non_user_params)
        expect(v.url).to eq(nil)
        expect(v.settings['pending_url']).to eq(nil)
      end

      it "drops a url that is not a string, without raising" do
        [{'a' => 1}, ['https://www.example.com/video.mp4']].each do |url|
          v = UserVideo.process_new({'url' => url, 'content_type' => 'video/mp4'}, non_user_params)
          expect(v.errored?).to eq(false)
          expect(v.url).to eq(nil)
          expect(v.settings['pending_url']).to eq(nil)
        end
      end

      it "keeps an upper-case https url" do
        v = UserVideo.process_new({'url' => 'HTTPS://www.example.com/video.mp4', 'content_type' => 'video/mp4'}, non_user_params)
        expect(v.settings['pending_url']).to eq('HTTPS://www.example.com/video.mp4')
      end

      it "keeps a data:video URI pending for the client upload" do
        data = 'data:video/webm;base64,' + Base64.strict_encode64('not really a video')
        v = UserVideo.process_new({'url' => data, 'content_type' => 'video/webm'}, non_user_params)
        expect(v.url).to eq(nil)
        expect(v.settings['pending_url']).to eq(data)
        expect(v.settings['pending']).to eq(true)
      end

      it "keeps an https url pending for the client upload" do
        v = UserVideo.process_new({'url' => 'https://www.example.com/video.mp4', 'content_type' => 'video/mp4'}, non_user_params)
        expect(v.url).to eq(nil)
        expect(v.settings['pending_url']).to eq('https://www.example.com/video.mp4')
        expect(v.settings['pending']).to eq(true)
      end

      # Only a create can hand the bytes to a client upload (remote_upload_possible); on update a
      # data:video URI would be copied into url by check_for_pending and overflow the column.
      it "drops a data:video url sent on update, without failing the save" do
        v = UserVideo.create(:user => user, :url => 'https://www.example.com/video.mp4', :settings => {'content_type' => 'video/mp4'})
        data = 'data:video/webm;base64,' + Base64.strict_encode64('v' * 6000)
        expect(v.process({'url' => data}, {:user => user})).to eq(true)
        v.reload
        expect(v.url).to eq('https://www.example.com/video.mp4')
        expect(v.settings['pending_url']).to eq(nil)
      end

      it "drops a non-video url sent on update" do
        v = UserVideo.create(:user => user, :url => 'https://www.example.com/video.mp4', :settings => {'content_type' => 'video/mp4'})
        expect(v.process({'url' => 'data:text/html,<p>x</p>'}, {:user => user})).to eq(true)
        v.reload
        expect(v.url).to eq('https://www.example.com/video.mp4')
        expect(v.settings['pending_url']).to eq(nil)
      end
    end
  end
  # A video PUT with a new web address is fetched and uploaded by the server
  # (UserVideo#process_params -> Uploadable#process_url/check_for_pending -> upload_to_remote). Once the
  # video has been converted, full_filename names the MediaConvert output (MediaObject#update_media_object)
  # and transcoding_attempted is set, so the new file must not be posted over that output key, and it
  # must be converted once it is stored.
  describe "replacing a converted video's file" do
    let(:user) { User.create }
    let(:new_url) { 'https://videos.example.com/new-recording.mov' }

    def converted_video
      v = UserVideo.create(:user => user, :settings => {'content_type' => 'video/webm'})
      source_key = v.full_filename
      v.url = Uploader.remote_upload_config[:upload_url] + source_key
      v.save
      action = Worker.scheduled_actions.detect { |a| a['args'][0..2] == ['Transcoder', 'convert_video', v.global_id] }
      expect(action).not_to eq(nil)
      prefix, key = action['args'][3], action['args'][4]
      expect(v.reload.update_media_object('transcoding_key' => key, 'filename' => "#{prefix}.mp4", 'content_type' => 'video/mp4')).to eq(true)
      Worker.flush_queues
      v.reload
      expect(v.settings['full_filename']).to eq("#{prefix}.mp4")
      expect(v.settings['transcoding_attempted']).to eq(true)
      expect(v.stored_at_full_filename?).to eq(true)
      v
    end

    def transcode_jobs(v)
      Worker.scheduled_actions.select { |a| a['args'][0..2] == ['Transcoder', 'convert_video', v.global_id] }
    end

    env_wrap('UPLOADS_S3_BUCKET' => 'uploads-bucket', 'UPLOADS_S3_CDN' => nil) do
      it "uploads the new file to its own key, keeps the old output for the sweep, and converts it once" do
        allow(Uploader).to receive(:client_uploads_configured?).and_return(true)
        v = converted_video
        output_key = v.settings['full_filename']
        stub_request(:get, new_url).to_return(status: 200, body: 'new video bytes', headers: {'Content-Type' => 'video/quicktime'})
        posted_keys = []
        allow(Uploader).to receive(:remote_upload_params).and_wrap_original do |original, key, *rest|
          posted_keys << key
          original.call(key, *rest)
        end
        allow(Typhoeus).to receive(:post).and_return(OpenStruct.new(success?: true))

        expect(v.process({'url' => new_url}, {:user => user})).to eq(true)
        v.reload
        expect(v.url).to eq(new_url)
        expect(transcode_jobs(v)).to eq([])
        upload = Worker.scheduled_actions.detect { |a| a['args'][0] == 'UserVideo' && a['args'][2].is_a?(Hash) && a['args'][2]['method'] == 'upload_to_remote' }
        expect(upload && upload['args'][2]['arguments']).to eq([new_url])
        Worker.flush_queues

        v.upload_to_remote(new_url)
        v.reload
        expect(posted_keys.length).to eq(1)
        expect(posted_keys[0]).not_to eq(output_key)
        expect(posted_keys[0]).to eq(v.settings['full_filename'])
        expect(v.url).to eq(Uploader.remote_upload_config[:upload_url] + posted_keys[0])
        expect(v.settings['prior_full_filenames']).to include(output_key)
        expect(transcode_jobs(v).length).to eq(1)
        expect(v.settings['transcoding_attempted']).to eq(true)
      end

      it "leaves a converted video's file alone when the same address is sent again" do
        allow(Uploader).to receive(:client_uploads_configured?).and_return(true)
        v = converted_video
        output_key = v.settings['full_filename']
        expect(v.process({'url' => v.url}, {:user => user})).to eq(true)
        v.reload
        expect(v.settings['full_filename']).to eq(output_key)
        expect(v.settings['transcoding_attempted']).to eq(true)
        expect(v.settings['prior_full_filenames'] || []).not_to include(output_key)
      end
    end
  end
end
