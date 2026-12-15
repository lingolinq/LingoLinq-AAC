require 'spec_helper'

describe Uploadable, :type => :model do
  let(:u) { User.create }

  class FakeUploadable
    def self.before_save(*args); end
    def self.after_save(*args); end
    def self.after_destroy(*args); end
    include Uploadable
  end
  
  describe "file_type" do
    it "should return the correct file type" do
      expect(ButtonImage.new.file_type).to eq('images')
      expect(ButtonSound.new.file_type).to eq('sounds')
      expect(UserVideo.new.file_type).to eq('videos')
      expect(FakeUploadable.new.file_type).to eq('objects')
    end
  end
  
  describe "confirmation_key" do
    it "should generate a valid key" do
      i = ButtonImage.create(user: u)
      i2 = ButtonImage.create(user: u)
      k = i.confirmation_key
      expect(k).not_to eq(nil)
      expect(k.length).to be > 64
      expect(i.confirmation_key).to eq(k)
      expect(i2.confirmation_key).not_to eq(k)
    end
  end
  
  describe "full_filename" do
    it "should used the cached value if available" do
      i = ButtonImage.new(:settings => {'full_filename' => 'once/upon/a/time.png'})
      expect(i.full_filename).to eq('once/upon/a/time.png')
    end
    
    it "should add extensions only for known file types" do
      i = ButtonImage.create(user: u, :settings => {'content_type' => 'image/png'})
      expect(i.full_filename).to match(/\.png$/)
      i.settings['full_filename'] = nil
      i.settings['content_type'] = 'bacon/bacon'
      expect(i.full_filename).not_to match(/\./)
    end
    
    it "should add a hashed value for security" do
      i = ButtonImage.create(user: u, :settings => {'content_type' => 'image/png'})
      expect(i.full_filename.length).to be > 150
    end
    
    it "should store the value when returned" do
      i = ButtonImage.create(user: u, :settings => {'content_type' => 'image/png'})
      fn = i.full_filename
      i.reload
      expect(i.settings['full_filename']).to eq(fn)
    end
  end
  
  describe "content_type" do
    it "should return the value set in settings" do
      i = ButtonImage.new(:settings => {'content_type' => 'hippo/potamus'})
      expect(i.content_type).to eq('hippo/potamus')
    end
    
    it "should raise if no value found" do
      i = ButtonImage.new(:settings => {})
      expect { i.content_type }.to raise_error("content type required for uploads")
    end
  end

  describe "pending_upload?" do
    it "should return the correct boolean result" do
      i = ButtonImage.new(:settings => {})
      expect(i.pending_upload?).to eq(false)
      i.settings['pending'] = true
      expect(i.pending_upload?).to eq(true)
    end
  end

  describe "process_url" do
    it "should check if it's an already-stored URL, and not force re-upload if so" do
      i = ButtonImage.new(:settings => {})
      expect(Uploader).to receive(:valid_remote_url?).with("http://www.example.com/pic.png").and_return(true)
      i.process_url("http://www.example.com/pic.png", {})
      expect(i.url).to eq("http://www.example.com/pic.png")
    end
    
    it "should set to pending only if it's not already-stored and download is possible" do
      i = ButtonImage.new(:settings => {})
      expect(Uploader).to receive(:valid_remote_url?).with("http://www.example.com/pic.png").and_return(false)
      i.process_url("http://www.example.com/pic.png", {})
      expect(i.url).to eq(nil)
      expect(i.settings['pending_url']).to eq("http://www.example.com/pic.png")
      
      i = ButtonImage.new(:settings => {})
      expect(Uploader).to receive(:valid_remote_url?).with("http://www.example.com/pic.png").and_return(false)
      i.process_url("http://www.example.com/pic.png", {:download => false})
      expect(i.url).to eq("http://www.example.com/pic.png")
    end
    
    it "should set the instance variable @remote_upload_possible if specified during processing" do
      i = ButtonImage.new(:settings => {})
      expect(Uploader).to receive(:valid_remote_url?).with("http://www.example.com/pic.png").and_return(true)
      expect(i.instance_variable_get('@remote_upload_possible')).to eq(nil)
      i.process_url("http://www.example.com/pic.png", {:remote_upload_possible => true})
      expect(i.instance_variable_get('@remote_upload_possible')).to eq(true)
    end
  end

  describe "check_for_pending" do
    it "should set to pending if not already saved and a valid pending_url set" do
      i = ButtonImage.new(:settings => {})
      i.check_for_pending
      expect(i.settings['pending']).to eq(true)
      
      i.url = "http://www.pic.com"
      i.check_for_pending
      expect(i.settings['pending']).not_to eq(true)
      
      i.instance_variable_set('@remote_upload_possible', true)
      i.settings['pending_url'] = "http://www.pic.com"
      i.check_for_pending
      expect(i.settings['pending']).to eq(true)
    end
    
    it "should unset from pending and schedule a background download if client can't upload" do
      i = ButtonImage.new(:settings => {})
      i.settings['pending_url'] = "http://www.example.com"
      i.instance_variable_set('@remote_upload_possible', false)
      i.check_for_pending
      expect(i.settings['pending']).to eq(false)
      expect(i.url).to eq("http://www.example.com")
      expect(i.instance_variable_get('@upload_to_remote_arg')).to eq('http://www.example.com')
    end

    it "should schedule server-side upload for SVG data URIs even when client upload is possible" do
      i = ButtonImage.new(settings: { 'content_type' => 'image/svg+xml', 'data_uri' => 'data:image/svg+xml,<svg/>' })
      i.instance_variable_set('@remote_upload_possible', true)
      i.check_for_pending
      expect(i.settings['pending']).to eq(false)
      expect(i.instance_variable_get('@upload_to_remote_arg')).to eq(Uploadable::UPLOAD_FROM_STORED_DATA_URI)
    end
  end

  describe "upload_after_save" do
    it "should schedule an upload only if set" do
      s = ButtonSound.create(user: u, :settings => {})
      s.settings['pending_url'] = 'http://www.example.com/pic.png'
      s.instance_variable_set('@upload_to_remote_arg', nil)
      s.upload_after_save
      expect(Worker.scheduled?(ButtonSound, 'perform_action', {'id' => s.id, 'method' => 'upload_to_remote', 'arguments' => ['http://www.example.com/pic.png']})).to eq(false)

      s.instance_variable_set('@upload_to_remote_arg', 'http://www.example.com/pic.png')
      s.upload_after_save
      expect(Worker.scheduled?(ButtonSound, 'perform_action', {'id' => s.id, 'method' => 'upload_to_remote', 'arguments' => ['http://www.example.com/pic.png']})).to eq(true)
    end
  end

  describe "remote_upload_params" do
    it "should collect upload parameters, including a success callback" do
      s = ButtonSound.create(user: u, :settings => {'content_type' => 'image/png'})
      res = s.remote_upload_params
      expect(res[:upload_url]).not_to eq(nil)
      expect(res[:upload_params]).not_to eq(nil)
      expect(res[:success_url]).to eq("#{JsonApi::Json.current_host}/api/v1/#{s.file_type}/#{s.global_id}/upload_success?confirmation=#{s.confirmation_key}")
    end

    describe "Cache-Control" do
      # spec_helper stubs Uploader.remote_upload_params whenever AWS_SECRET is blank (as in CI); these
      # examples check the real form
      before(:each) do
        allow(Uploader).to receive(:remote_upload_config).and_return({upload_url: 'https://test-bucket.s3.amazonaws.com/',
          access_key: 'test_key', secret: 'test_secret', bucket_name: 'test-bucket'})
        allow(Uploader).to receive(:remote_upload_params).and_call_original
      end

      it "asks for a one-year immutable cache on a picture's form and its raster copy" do
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/png'})
        expect(bi.remote_upload_params[:upload_params]['Cache-Control']).to eq('public, max-age=31536000, immutable')
        expect(bi.remote_upload_params(true)[:upload_params]['Cache-Control']).to eq('public, max-age=31536000, immutable')
      end

      # A picture picked by web address is posted twice to one key: the browser's copy first, then the server's own
      # download (upload_success keeps the web address as pending_url, and check_for_pending queues the fetch), which
      # can be shrunk or newer. Only the server's copy is final, so only it is cached for a year.
      it "leaves it off the browser's form while a web address is still to be fetched, and puts it on the server's post" do
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/png', 'pending_url' => 'http://www.example.com/pic.png'})
        expect(bi.remote_upload_params[:upload_params]['Cache-Control']).to eq(nil)

        allow(Uploader).to receive(:client_uploads_configured?).and_return(true)
        body = nil
        expect(Typhoeus).to receive(:post) { |url, opts| body = opts[:body]; OpenStruct.new(success?: true) }
        bi.upload_to_remote("data:image/webp;base64,UklGRjIAAABXRUJQVlA4ICYAAACyAgCdASoCAAEALmk0mk0iIiIiIgBoSygABc6zbAAA/v56QAAAAA==")
        expect(body && body['Cache-Control']).to eq('public, max-age=31536000, immutable')
      end

      # Pictures only: a replaced video with the same extension is stored again at its old key
      # (MediaObject#release_stored_file), and sounds are played from their converted files
      it "leaves sounds and videos without it" do
        s = ButtonSound.create(user: u, settings: {'content_type' => 'audio/mpeg'})
        expect(s.remote_upload_params[:upload_params]['Cache-Control']).to eq(nil)
        v = UserVideo.create(user: u, settings: {'content_type' => 'video/mp4'})
        expect(v.remote_upload_params[:upload_params]['Cache-Control']).to eq(nil)
      end
    end
  end

  describe "upload_to_remote" do
    # spec_helper stubs Uploader.remote_upload_params whenever AWS_SECRET is blank (as in CI); these
    # examples check the real presigned upload target
    before(:each) { allow(Uploader).to receive(:remote_upload_params).and_call_original }

    # The backstop behind the importer's own check (lingolinq_mobile#3): a deployed surface without
    # S3 must not fall back to embedding the picture. spec_helper fakes S3 as configured when
    # AWS_SECRET is blank, so these set both sides explicitly.
    describe "without S3 configured" do
      let(:uri) { "data:image/webp;base64,UklGRjIAAABXRUJQVlA4ICYAAACyAgCdASoCAAEALmk0mk0iIiIiIgBoSygABc6zbAAA/v56QAAAAA==" }
      before { allow(Uploader).to receive(:client_uploads_configured?).and_return(false) }

      it "refuses in a deployed environment, before posting or changing the record" do
        bi = ButtonImage.create(user: u, settings: {'pending_url' => 'http://example.com/p.png'})
        settings = bi.reload.settings.dup
        url = bi.url
        allow(Rails).to receive(:env).and_return(ActiveSupport::StringInquirer.new('production'))
        expect(Typhoeus).not_to receive(:post)
        expect { bi.upload_to_remote(uri) }.to raise_error(Uploader::RemoteCredentialsMissing)
        expect(bi.settings).to eq(settings)
        bi.reload
        expect(bi.data).to eq(nil)
        expect(bi.url).to eq(url)
        expect(bi.settings).to eq(settings)
      end

      it "keeps the embedded fallback in development and test" do
        bi = ButtonImage.create(user: u, settings: {})
        expect(Typhoeus).to receive(:post).and_return(OpenStruct.new(:success? => false))
        bi.upload_to_remote(uri)
        expect(bi.data).to eq(uri)
      end
    end

    it "should fail unless the record is saved" do
      s = ButtonSound.new
      expect { s.upload_to_remote("") }.to raise_error("must have id first")
    end
    
    it "should handle data-uris" do
      uri = "data:image/webp;base64,UklGRjIAAABXRUJQVlA4ICYAAACyAgCdASoCAAEALmk0mk0iIiIiIgBoSygABc6zbAAA/v56QAAAAA=="
      s = ButtonSound.create(user: u, :settings => {})
      res = OpenStruct.new(:success? => true)
      expect(Typhoeus).to receive(:post) { |url, args|
        f = args[:body][:file]
        expect(f.size).to eq(58)
      }.and_return(res)
      s.upload_to_remote(uri)
      expect(s.url).not_to eq(nil)
      expect(s.settings['pending']).to eq(false)
      expect(s.settings['content_type']).to eq('image/webp')
    end

    it "uploads audio data URIs from curated OBF imports instead of rejecting them as invalid" do
      payload = 'ID3fake'
      uri = "data:audio/mpeg;base64,#{Base64.strict_encode64(payload)}"
      s = ButtonSound.create(user: u, :settings => {})
      expect(Typhoeus).to receive(:post) { |_url, args|
        f = args[:body][:file]
        f.rewind
        expect(f.read).to eq(payload)
      }.and_return(OpenStruct.new(:success? => true))
      s.upload_to_remote(uri)
      expect(s.url).not_to eq(nil)
      expect(s.settings['pending']).to eq(false)
      expect(s.settings['content_type']).to eq('audio/mpeg')
      expect(s.settings['errored_pending_url']).to eq(nil)
    end

    it "rejects a malformed audio data URI without posting to S3" do
      s = ButtonSound.create(user: u, :settings => {})
      expect(Typhoeus).not_to receive(:post)
      s.upload_to_remote('data:audio/mpeg;base64,%%%not-base64%%%')
      expect(s.url).to eq(nil)
      expect(s.settings['errored_pending_url']).to eq('data:audio/mpeg;base64,%%%not-base64%%%')
    end
    
    it "should handle downloads" do
      s = ButtonSound.create(user: u, :settings => {})
      res = OpenStruct.new(:success? => true, :headers => {'Content-Type' => 'audio/mp3'}, :body => "abcdefg")
      expect(Typhoeus).to receive(:get).and_return(res)
      res = OpenStruct.new(:success? => true)
      expect(Typhoeus).to receive(:post) { |url, args|
        f = args[:body][:file]
        expect(f.size).to eq(7)
      }.and_return(res)
      s.upload_to_remote("http://pic.com/cow.png")
      expect(s.url).not_to eq(nil)
      expect(s.settings['pending']).to eq(false)
      expect(s.settings['content_type']).to eq('audio/mp3')
    end
    
    it "should error gracefully on mismatched content type header" do
      s = ButtonSound.create(user: u, :settings => {})
      res = OpenStruct.new(:success? => true, :headers => {'Content-Type' => 'image/png'}, :body => "abcdefg")
      expect(Typhoeus).to receive(:get).and_return(res)
      s.upload_to_remote("http://pic.com/cow.png")
      expect(s.url).to eq(nil)
      expect(s.settings['source_url']).to eq("http://pic.com/cow.png")
      expect(s.settings['errored_pending_url']).to eq("http://pic.com/cow.png")
      expect(s.settings['pending']).to eq(true)
    end
    
    it "should error gracefully on bad http response" do
      s = ButtonSound.create(user: u, :settings => {})
      res = OpenStruct.new(:success? => false, :headers => {'Content-Type' => 'audio/mp3'}, :body => "abcdefg")
      expect(Typhoeus).to receive(:get).and_return(res)
      s.upload_to_remote("http://pic.com/cow.png")
      expect(s.url).to eq(nil)
      expect(s.settings['source_url']).to eq("http://pic.com/cow.png")
      expect(s.settings['errored_pending_url']).to eq("http://pic.com/cow.png")
      expect(s.settings['pending']).to eq(true)
    end
    
    it "should upload to the remote location" do
      s = ButtonSound.create(user: u, :settings => {})
      res = OpenStruct.new(:success? => true, :headers => {'Content-Type' => 'audio/mp3'}, :body => "abcdefg")
      expect(Typhoeus).to receive(:get).and_return(res)
      res = OpenStruct.new(:success? => true)
      expect(Typhoeus).to receive(:post) { |url, args|
        # SigV4 presigned POSTs target the bucket's regional endpoint, not the
        # static global "bucket.s3.amazonaws.com" host used by remote_upload_config.
        expect(url).to match(%r{\Ahttps://#{Regexp.escape(Uploader.remote_upload_config[:bucket_name])}\.s3[.\-][\w-]*\.amazonaws\.com/\z})
      }.and_return(res)
      s.upload_to_remote("http://pic.com/cow.png")
      expect(s.url).not_to eq(nil)
      expect(s.settings['pending']).to eq(false)
      expect(s.settings['content_type']).to eq('audio/mp3')
    end
    
    it "should convert for rasterization if specified" do
      s = ButtonSound.create(user: u, :settings => {})
      res = OpenStruct.new(:success? => true, :headers => {'Content-Type' => 'audio/mp3'}, :body => "abcdefg")
      expect(Typhoeus).to receive(:get).and_return(res)
      res = OpenStruct.new(:success? => true)
      expect(Typhoeus).to receive(:post) { |url, args|
        # SigV4 presigned POSTs target the bucket's regional endpoint, not the
        # static global "bucket.s3.amazonaws.com" host used by remote_upload_config.
        expect(url).to match(%r{\Ahttps://#{Regexp.escape(Uploader.remote_upload_config[:bucket_name])}\.s3[.\-][\w-]*\.amazonaws\.com/\z})
      }.and_return(res)


      expect(s).to receive(:convert_image) do |path|
        file = File.open("#{path}.raster.png", 'wb')
        file.puts("asdf")
      end
      expect(File).to receive(:exist?).and_return(true)
  
      expect(s.settings['content_type']).to eq(nil)
      s.upload_to_remote("http://pic.com/cow.png", true)
      expect(s.url).to eq(nil)
      expect(s.settings['rasterized']).to eq('from_filename')
      expect(s.settings['content_type']).to eq('audio/mp3')
    end

    it "should measure image height if not already set" do
      s = ButtonImage.create(user: u, :settings => {})
      res = OpenStruct.new(:success? => true, :headers => {'Content-Type' => 'image/png'}, :body => "abcdefg")
      expect(Typhoeus).to receive(:get).and_return(res)
      res = OpenStruct.new(:success? => true)
      expect(Typhoeus).to receive(:post) { |url, args|
        f = args[:body][:file]
        expect(f.size).to eq(7)
      }.and_return(res)
      
      expect(ImageMagickRunner).to receive(:capture).with('identify', '-format', '%w %h', kind_of(String)).and_return('100 150')
      s.upload_to_remote("http://pic.com/cow.png")
      expect(s.url).not_to eq(nil)
      expect(s.settings['pending']).to eq(false)
      expect(s.settings['content_type']).to eq('image/png')
      expect(s.settings['width']).to eq(100)
      expect(s.settings['height']).to eq(150)
    end
    
    it "should use the data uri if specified" do
      s = ButtonImage.create(user: u, :settings => {'data_uri' => 'data:image/png;base64,R0lGODdh'})
      res = OpenStruct.new(:success? => true)
      expect(Typhoeus).to receive(:post) { |url, args|
        f = args[:body][:file]
        expect(f.size).to eq(6)
      }.and_return(res)
      
      s.upload_to_remote(Uploadable::UPLOAD_FROM_STORED_DATA_URI)
      expect(s.url).not_to eq(nil)
      expect(s.settings['pending']).to eq(false)
      expect(s.settings['content_type']).to eq('image/png')
      expect(s.settings['data_uri']).to eq(nil)
    end
    
    it "should clear the data uri on success" do
      s = ButtonImage.create(user: u, :settings => {'data_uri' => 'data:image/png;base64,000'})
      res = OpenStruct.new(:success? => true, :headers => {'Content-Type' => 'image/png'}, :body => "abcdefg")
      expect(Typhoeus).to receive(:get).and_return(res)
      res = OpenStruct.new(:success? => true)
      expect(Typhoeus).to receive(:post) { |url, args|
        f = args[:body][:file]
        expect(f.size).to eq(7)
      }.and_return(res)
      
      expect(ImageMagickRunner).to receive(:capture).with('identify', '-format', '%w %h', kind_of(String)).and_return('100 150')
      s.upload_to_remote("http://pic.com/cow.png")
      expect(s.url).not_to eq(nil)
      expect(s.settings['pending']).to eq(false)
      expect(s.settings['content_type']).to eq('image/png')
      expect(s.settings['data_uri']).to eq(nil)
    end

    it "stores downloaded image bytes when S3 upload fails" do
      s = ButtonImage.create(user: u, :settings => {})
      res = OpenStruct.new(:success? => true, :headers => {'Content-Type' => 'image/svg+xml'}, :body => "<svg></svg>")
      expect(Typhoeus).to receive(:get).and_return(res)
      expect(Typhoeus).to receive(:post).and_return(OpenStruct.new(:success? => false))

      s.upload_to_remote("https://d18vdu4p71yql0.cloudfront.net/libraries/mulberry/lunch%202.svg")
      expect(s.settings['pending']).to eq(false)
      expect(s.settings['data_uri']).to match(/^data:image\/svg\+xml;base64,/)
      expect(s.settings['errored_pending_url']).to eq(nil)
    end

    it "should sanitize SVG fetched over http before uploading" do
      evil_svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle cx="5" cy="5" r="4"/></svg>'
      s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/svg+xml', 'width' => 100, 'height' => 100 })
      res = OpenStruct.new(success?: true, headers: { 'Content-Type' => 'image/svg+xml' }, body: evil_svg)
      expect(Typhoeus).to receive(:get).and_return(res)
      uploaded_body = nil
      expect(Typhoeus).to receive(:post) { |url, args|
        args[:body][:file].rewind
        uploaded_body = args[:body][:file].read
      }.and_return(OpenStruct.new(success?: true))
      s.upload_to_remote('http://pic.com/evil.svg')
      expect(s.url).not_to eq(nil)
      expect(uploaded_body).not_to include('<script')
      expect(uploaded_body).to include('<circle')
    end

    it "should decode percent-encoded SVG data URIs" do
      svg = '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="4"/></svg>'
      data_uri = 'data:image/svg+xml,' + CGI.escape(svg)
      s = ButtonImage.create(user: u, settings: { 'data_uri' => data_uri, 'content_type' => 'image/svg+xml' })
      uploaded_body = nil
      expect(Typhoeus).to receive(:post) { |url, args|
        args[:body][:file].rewind
        uploaded_body = args[:body][:file].read
      }.and_return(OpenStruct.new(success?: true))
      s.upload_to_remote(Uploadable::UPLOAD_FROM_STORED_DATA_URI)
      expect(uploaded_body).to include('<circle')
    end

    it "should sanitize SVG even when HTTP Content-Type is spoofed as image/png" do
      evil_svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle cx="5" cy="5" r="4"/></svg>'
      s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/png', 'width' => 100, 'height' => 100 })
      res = OpenStruct.new(success?: true, headers: { 'Content-Type' => 'image/png' }, body: evil_svg)
      expect(Typhoeus).to receive(:get).and_return(res)
      uploaded_body = nil
      expect(Typhoeus).to receive(:post) { |url, args|
        args[:body][:file].rewind
        uploaded_body = args[:body][:file].read
      }.and_return(OpenStruct.new(success?: true))
      s.upload_to_remote('http://pic.com/spoofed.png')
      expect(s.settings['content_type']).to eq('image/svg+xml')
      expect(uploaded_body).not_to include('<script')
    end

    it "should reject unsalvageable SVG uploads" do
      s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/svg+xml', 'data_uri' => 'data:image/svg+xml,not-valid' })
      s.upload_to_remote(Uploadable::UPLOAD_FROM_STORED_DATA_URI)
      expect(s.url).to eq(nil)
      expect(s.settings['errored_pending_url']).to eq('data:image/svg+xml,not-valid')
    end

    it "keeps the source URL for sound S3 fallback without reading bytes into memory" do
      s = ButtonSound.create(user: u, settings: {})
      file = instance_double(File)
      expect(file).not_to receive(:rewind)
      expect(file).not_to receive(:read)
      expect(s.store_downloaded_file_fallback!(file, 'https://example.com/sound.mp3')).to eq(true)
      expect(s.url).to eq('https://example.com/sound.mp3')
      expect(s.settings['pending']).to eq(false)
      expect(s.settings['errored_pending_url']).to eq(nil)
    end

    it "accepts application/octet-stream for sounds when the URL looks like audio" do
      s = ButtonSound.create(user: u, settings: { 'content_type' => 'audio/mpeg' })
      res = OpenStruct.new(success?: true, headers: { 'Content-Type' => 'application/octet-stream' }, body: 'ID3fake')
      expect(Typhoeus).to receive(:get).and_return(res)
      expect(Typhoeus).to receive(:post).and_return(OpenStruct.new(success?: true))
      s.upload_to_remote('https://coughdrop-usercontent.s3.amazonaws.com/sounds/rimshot.mp3')
      expect(s.url).not_to eq(nil)
      expect(s.settings['pending']).to eq(false)
      expect(s.settings['content_type']).to eq('audio/mpeg')
    end

    it "stores the source URL when sound S3 upload fails after a successful fetch" do
      s = ButtonSound.create(user: u, settings: {})
      res = OpenStruct.new(success?: true, headers: { 'Content-Type' => 'audio/mpeg' }, body: 'ID3fake')
      expect(Typhoeus).to receive(:get).and_return(res)
      expect(Typhoeus).to receive(:post).and_return(OpenStruct.new(success?: false))
      s.upload_to_remote('https://example.com/rimshot.mp3')
      expect(s.url).to eq('https://example.com/rimshot.mp3')
      expect(s.settings['pending']).to eq(false)
      expect(s.settings['errored_pending_url']).to eq(nil)
    end

    it "does not read large downloaded images when falling back to a symbol CDN URL" do
      s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/png' })
      cdn_url = 'https://d18vdu4p71yql0.cloudfront.net/libraries/mulberry/lunch.png'
      file = instance_double(File, size: Uploadable::DATA_URI_STORE_MAX_BYTES + 1)
      expect(file).to receive(:rewind).once
      expect(file).not_to receive(:read)
      expect(s.store_downloaded_file_fallback!(file, cdn_url)).to eq(true)
      expect(s.url).to eq(cdn_url)
    end

    # F6 (Traci 2026-12-12, replacing "does not read large downloaded images when no CDN fallback is available",
    # whose specification changed): a large downloaded still picture keeps a copy shrunk to fit
    # DATA_URI_STORE_MAX_BYTES, within the decode budgets; a GIF or a picture past them keeps none.
    describe "a stand-in for a large downloaded picture" do
      before(:each) do
        skip('ImageMagick not installed') unless system('convert', '-version', :out => File::NULL, :err => File::NULL)
        @dir = Dir.mktmpdir('f6-stand-in')
      end
      after(:each) { FileUtils.rm_rf(@dir) if @dir }

      def picture_file(name, *args)
        path = File.join(@dir, name)
        system('convert', *args, path, :out => File::NULL, :err => File::NULL) || raise("could not make #{name}")
        expect(File.size(path)).to be > Uploadable::DATA_URI_STORE_MAX_BYTES
        File.open(path, 'rb')
      end

      it "keeps a copy shrunk to fit when no CDN fallback is available" do
        s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/jpeg', 'width' => 2400, 'height' => 1800 })
        file = picture_file('photo.jpg', '-size', '2400x1800', 'plasma:fractal', '-quality', '95')
        expect(s.store_downloaded_file_fallback!(file, 'http://example.com/huge.jpg')).to eq(true)
        expect(s.data).to start_with('data:image/jpeg;base64,')
        bytes = Base64.strict_decode64(s.data.sub(/\Adata:[^,]*,/, ''))
        expect(bytes.bytesize).to be <= Uploadable::DATA_URI_STORE_MAX_BYTES
        expect([s.settings['width'], s.settings['height']].max).to be <= 1024
        expect(s.settings['pending']).to eq(false)
      end

      it "tries smaller sizes until the copy fits" do
        s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/png' })
        # measured: palette copies of this are 1.3 MB at 1024, 0.7 MB at 768 and 0.35 MB at 512
        file = picture_file('noisy.png', '-size', '1400x1400', 'plasma:fractal')
        expect(s.store_downloaded_file_fallback!(file, 'http://example.com/noisy.png')).to eq(true)
        bytes = Base64.strict_decode64(s.data.sub(/\Adata:[^,]*,/, ''))
        expect(bytes.bytesize).to be <= Uploadable::DATA_URI_STORE_MAX_BYTES
        expect([s.settings['width'], s.settings['height']]).to eq([512, 512])
      end

      it "keeps no copy of a picture past the decode budget, without decoding it" do
        s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/png' })
        file = picture_file('poster.png', '-size', '5500x5000', 'gradient:red-blue', '-attenuate', '0.03', '+noise', 'Impulse')
        expect(ImageMagickRunner).not_to receive(:run)
        expect(s.store_downloaded_file_fallback!(file, 'http://example.com/poster.png')).to eq(false)
        expect(s.data).to eq(nil)
      end

      it "keeps no copy of a GIF, which keeps its outside address" do
        s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/gif' })
        file = picture_file('anim.gif', '-size', '400x400', 'plasma:fractal', '-duplicate', '9', '-delay', '5')
        expect(ImageMagickRunner).not_to receive(:run)
        expect(s.store_downloaded_file_fallback!(file, 'http://example.com/anim.gif')).to eq(false)
        expect(s.data).to eq(nil)
      end
    end
  end

  describe "verify_stored_s3_upload!" do
    let(:s3_url) { 'https://bucket.s3.amazonaws.com/images/test.png' }

    it "should range-fetch raster uploads and skip the full download" do
      s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/png' })
      range_res = OpenStruct.new(code: 206, body: "\x89PNG\r\n\x1a\n")
      expect(Typhoeus).to receive(:get).once.with(
        s3_url,
        headers: { 'Range' => "bytes=0-#{SvgSanitizer::SNIFF_BYTES - 1}" }
      ).and_return(range_res)

      expect(s.verify_stored_s3_upload!(s3_url)).to eq(true)
    end

    it "should full-fetch when a range sample looks like SVG" do
      evil_svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle cx="5" cy="5" r="4"/></svg>'
      s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/png' })
      range_res = OpenStruct.new(code: 206, body: evil_svg.byteslice(0, 200))
      full_res = OpenStruct.new(success?: true, body: evil_svg)
      expect(Typhoeus).to receive(:get).with(
        s3_url,
        headers: { 'Range' => "bytes=0-#{SvgSanitizer::SNIFF_BYTES - 1}" }
      ).and_return(range_res)
      expect(Typhoeus).to receive(:get).with(s3_url, headers: { 'Range' => "bytes=0-#{SvgSanitizer::MAX_BYTES}" }).and_return(full_res)
      expect(Typhoeus).to receive(:post).and_return(OpenStruct.new(success?: true))

      expect(s.verify_stored_s3_upload!(s3_url)).to eq(true)
      expect(s.settings['content_type']).to eq('image/svg+xml')
    end

    it "should full-fetch declared SVG uploads without a range request" do
      svg = '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="4"/></svg>'
      s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/svg+xml' })
      full_res = OpenStruct.new(success?: true, body: svg)
      expect(Typhoeus).to receive(:get).once.with(s3_url, headers: { 'Range' => "bytes=0-#{SvgSanitizer::MAX_BYTES}" }).and_return(full_res)

      expect(s.verify_stored_s3_upload!(s3_url)).to eq(true)
    end

    it "should read the stored upload through a signed URL, since the uploads bucket blocks public reads" do
      bucket = ENV['UPLOADS_S3_BUCKET'] || 'lingolinq-dev-uploads'
      raw = "https://#{bucket}.s3.amazonaws.com/images/test.png"
      signed = "#{raw}?X-Amz-Signature=test"
      evil_svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle cx="5" cy="5" r="4"/></svg>'
      s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/png' })
      allow(Uploader).to receive(:signed_internal_url).with(raw).and_return(signed)
      expect(Typhoeus).to receive(:get).with(
        signed,
        headers: { 'Range' => "bytes=0-#{SvgSanitizer::SNIFF_BYTES - 1}" }
      ).and_return(OpenStruct.new(code: 206, body: evil_svg.byteslice(0, 200)))
      expect(Typhoeus).to receive(:get).with(signed, headers: { 'Range' => "bytes=0-#{SvgSanitizer::MAX_BYTES}" }).and_return(OpenStruct.new(success?: true, body: evil_svg))
      expect(Typhoeus).to receive(:post).and_return(OpenStruct.new(success?: true))

      expect(s.verify_stored_s3_upload!(raw)).to eq(true)
      expect(s.settings['content_type']).to eq('image/svg+xml')
    end

    it "should persist rejection state when stored SVG fails verification" do
      s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/svg+xml' })
      invalid_svg = '<svg xmlns="http://www.w3.org/2000/svg"><unclosed'
      full_res = OpenStruct.new(success?: true, body: invalid_svg)
      expect(Typhoeus).to receive(:get).with(s3_url, headers: { 'Range' => "bytes=0-#{SvgSanitizer::MAX_BYTES}" }).and_return(full_res)

      expect(s.verify_stored_s3_upload!(s3_url)).to eq(false)
      expect(s.reload.settings['errored_pending_url']).to eq(s3_url)
    end

    it "should reject a declared SVG too large to sanitize, as the link and data-URI path does" do
      s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/svg+xml' })
      big_svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script>' + (' ' * SvgSanitizer::MAX_BYTES) + '</svg>'
      expect(Typhoeus).to receive(:get).with(s3_url, headers: { 'Range' => "bytes=0-#{SvgSanitizer::MAX_BYTES}" }).and_return(OpenStruct.new(success?: true, code: 200, body: big_svg))
      expect(Typhoeus).not_to receive(:post)

      expect(s.verify_stored_s3_upload!(s3_url)).to eq(false)
      expect(s.reload.settings['errored_pending_url']).to eq(s3_url)
    end

    it "should reject an upload whose first bytes look like SVG when the whole file is too large to sanitize" do
      s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/png' })
      big_svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script>' + (' ' * SvgSanitizer::MAX_BYTES) + '</svg>'
      expect(Typhoeus).to receive(:get).with(
        s3_url,
        headers: { 'Range' => "bytes=0-#{SvgSanitizer::SNIFF_BYTES - 1}" }
      ).and_return(OpenStruct.new(code: 206, body: big_svg.byteslice(0, SvgSanitizer::SNIFF_BYTES)))
      expect(Typhoeus).to receive(:get).with(s3_url, headers: { 'Range' => "bytes=0-#{SvgSanitizer::MAX_BYTES}" }).and_return(OpenStruct.new(success?: true, code: 200, body: big_svg))

      expect(s.verify_stored_s3_upload!(s3_url)).to eq(false)
      expect(s.reload.settings['errored_pending_url']).to eq(s3_url)
    end

    it "should reject a declared SVG that cannot be read back, rather than pass it unchecked" do
      s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/svg+xml' })
      expect(Typhoeus).to receive(:get).with(s3_url, headers: { 'Range' => "bytes=0-#{SvgSanitizer::MAX_BYTES}" }).and_return(OpenStruct.new(success?: false, code: 503, body: ''))

      expect(s.verify_stored_s3_upload!(s3_url)).to eq(false)
      expect(s.reload.settings['errored_pending_url']).to eq(s3_url)
    end

    it "should still accept a non-SVG upload when the stored object cannot be read back" do
      s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/png' })
      expect(Typhoeus).to receive(:get).with(
        s3_url,
        headers: { 'Range' => "bytes=0-#{SvgSanitizer::SNIFF_BYTES - 1}" }
      ).and_return(OpenStruct.new(code: 503, body: ''))
      expect(Typhoeus).to receive(:get).with(s3_url, headers: { 'Range' => "bytes=0-#{SvgSanitizer::MAX_BYTES}" }).and_return(OpenStruct.new(success?: false, code: 503, body: ''))

      expect(s.verify_stored_s3_upload!(s3_url)).to eq(true)
      expect(s.reload.settings['errored_pending_url']).to eq(nil)
    end

    it "should read at most MAX_BYTES + 1 bytes of a stored SVG, since uploads may be up to 200 MB" do
      s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/svg+xml' })
      requested = []
      allow(Typhoeus).to receive(:get) do |url, opts = {}|
        requested << opts[:headers]
        OpenStruct.new(success?: true, code: 206, body: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script>' + (' ' * SvgSanitizer::MAX_BYTES))
      end

      expect(s.verify_stored_s3_upload!(s3_url)).to eq(false)
      expect(requested).to eq([{ 'Range' => "bytes=0-#{SvgSanitizer::MAX_BYTES}" }])
    end

    it "should reject blank upload sources without fetching" do
      s = ButtonImage.create(user: u, settings: { 'content_type' => 'image/png' })
      expect(SafeHttp).not_to receive(:get)
      s.upload_to_remote(nil)
      expect(s.url).to eq(nil)
    end

    it "should parse content_type from percent-encoded SVG data URIs" do
      svg = '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="4"/></svg>'
      data_uri = 'data:image/svg+xml,' + CGI.escape(svg)
      s = ButtonImage.create(user: u, settings: { 'data_uri' => data_uri })
      uploaded_body = nil
      expect(Typhoeus).to receive(:post) { |url, args|
        args[:body][:file].rewind
        uploaded_body = args[:body][:file].read
      }.and_return(OpenStruct.new(success?: true))
      s.upload_to_remote(Uploadable::UPLOAD_FROM_STORED_DATA_URI)
      expect(s.settings['content_type']).to eq('image/svg+xml')
      expect(uploaded_body).to include('<circle')
    end
  end

  describe "url_for" do
    it 'should return the correct value' do
      u = User.create
      i = ButtonImage.new(url: 'http://www.example.com/api/v1/users/1234/protected_images/bacon')
      expect(i.url_for(nil)).to eq('http://www.example.com/api/v1/users/1234/protected_images/bacon')
      result = i.url_for(u)
      expect(result).to match(/\Ahttp:\/\/www\.example\.com\/api\/v1\/users\/1234\/protected_images\/bacon\?user_token=.+\z/)
      expect(User.find_by_protected_image_token(result.split('user_token=').last)).to eq(u)

      i.url = "http://www.example.com/api/v1/users/1234/protected_images/bacon?a=1"
      result = i.url_for(u)
      expect(result).to match(/\Ahttp:\/\/www\.example\.com\/api\/v1\/users\/1234\/protected_images\/bacon\?a=1&user_token=.+\z/)
      expect(User.find_by_protected_image_token(result.split('user_token=').last)).to eq(u)
    end
  end
  
  describe "cached_copy" do
    it "should schedule to cache a copy for protected images" do
      i = ButtonImage.new(user: u)
      expect(Uploader).to receive(:protected_remote_url?).with("http://www.example.com/pic.png").and_return(true).at_least(1).times
      i.url = "http://www.example.com/pic.png"
      i.save
      expect(Worker.scheduled?(ButtonImage, 'perform_action', {'id' => i.id, 'method' => 'assert_cached_copy', 'arguments' => []})).to eq(true)
    end
    
    it "should return false on no url" do
      i = ButtonImage.new
      expect(i.assert_cached_copy).to eq(false)
    end
    
    it "should return false on no identifiers" do
      i = ButtonImage.new(url: 'http://www.example.com/pic.png')
      expect(i.assert_cached_copy).to eq(false)
    end

    it "should not create a new record on error, just use the same record again" do
      i = ButtonImage.new(url: 'http://www.example.com/pic.svg')
      bi = ButtonImage.create(user: u, url: 'bacon')
      expect(Uploader).to receive(:protected_remote_url?).with('http://www.example.com/pic.svg').and_return(true)
      expect(Uploader).to receive(:protected_remote_url?).with('bacon').and_return(false).at_least(1).times
      expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/pic.svg').and_return({url: 'bacon'})
      expect(Uploader).to receive(:found_image_url).and_return('http://www.example.com/cache/pic.svg')
      expect(ButtonImage).to receive(:find_by).with(url: 'bacon').and_return(bi)
      expect(bi).to receive(:upload_to_remote) do |url|
        bi.settings['errored_pending_url'] = 'http://something'
        expect(url).to eq('http://www.example.com/cache/pic.svg')
      end
      expect(i.assert_cached_copy).to eq(false)
      expect(ButtonImage.count).to eq(1)
      expect(bi.reload.settings['copy_attempts'].length).to eq(1)
      expect(bi.reload.settings['copy_attempts'][0]).to be > 2.seconds.ago.to_i
    end
    
    it "should return false if too many failed attempts" do
      i = ButtonImage.new(url: 'http://www.example.com/pic.svg')
      bi = ButtonImage.create(user: u, url: 'bacon', settings: {'copy_attempts' => [2.hours.ago.to_i, 1.hour.ago.to_i, 30.minutes.ago.to_i]})
      expect(Uploader).to receive(:protected_remote_url?).with('http://www.example.com/pic.svg').and_return(true)
      expect(Uploader).to_not receive(:found_image_url)
      expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/pic.svg').and_return({url: 'bacon'})
      expect(i.assert_cached_copy).to eq(false)
    end
    
    it "should not stop if too few failed attempts" do
      i = ButtonImage.new(url: 'http://www.example.com/pic.svg')
      bi = ButtonImage.create(user: u, url: 'bacon', settings: {'copy_attempts' => [2.hours.ago.to_i, 1.hour.ago.to_i]})
      expect(Uploader).to receive(:protected_remote_url?).with('http://www.example.com/pic.svg').and_return(true)
      expect(Uploader).to receive(:found_image_url).and_return(nil)
      expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/pic.svg').and_return({url: 'bacon'})
      expect(i.assert_cached_copy).to eq(false)
    end
    
    it "should return false if no remote url found" do
      i = ButtonImage.new(url: 'http://www.example.com/pic.svg', settings: {})
      expect(Uploader).to receive(:protected_remote_url?).with('http://www.example.com/pic.svg').and_return(true)
      expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/pic.svg').and_return({
        user_id: 'asdf',
        library: 'bacon',
        image_id: 'id'
      })
      expect(Uploader).to receive(:found_image_url).with('id', 'bacon', nil).and_return(nil)
      expect(i.assert_cached_copy).to eq(false)
    end
    
    it "should not error if cached button_image is found, but no result on it yet" do
      u_local = User.create
      bi = ButtonImage.new(user: u_local)
      bi2 = ButtonImage.create(user: u_local, url: 'lingolinq://something.png', settings: {'error_pending_url' => 'lingolinq://something.png', 'copy_attempts' => [2.hours.ago.to_i, 1.hour.ago.to_i]})
      expect(bi.assert_cached_copy).to eq(false)
      bi.url = "http://www.example.com/pic.png"
      bi.save
      expect(Uploader).to receive(:protected_remote_url?).with("http://www.example.com/pic.png").and_return(true)
      expect(Uploader).to receive(:protected_remote_url?).with("http://www.example.com/uploads/pic.png").and_return(false).at_least(1).times
      expect(Uploader).to receive(:protected_remote_url?).with("lingolinq://something.png").and_return(false).at_least(1).times
      expect(ButtonImage).to receive(:cached_copy_identifiers).with("http://www.example.com/pic.png").and_return({
        library: 'lessonpix',
        user_id: u_local.global_id,
        image_id: '12345',
        url: 'lingolinq://something.png'
      })
      expect(Uploader).to receive(:found_image_url).with('12345', 'lessonpix', u_local).and_return('http://www.example.com/pics/pic.png')
      expect(ButtonImage).to receive(:find_by).with(url: 'lingolinq://something.png').and_return(bi2)
      expect(bi2).to receive(:upload_to_remote){|url|
        expect(url).to eq('http://www.example.com/pics/pic.png')
        bi2.url = 'http://www.example.com/uploads/pic.png'
        bi2.save
      }.and_return(true)
      expect(bi.settings['errored_pending_url']).to eq(nil)
      expect(bi.assert_cached_copy).to eq(true)
      bi2.reload
      expect(bi2.url).to eq("lingolinq://something.png")
      expect(bi2.settings['cached_copy_url']).to eq('http://www.example.com/uploads/pic.png')
      expect(bi2.settings['copy_attempts']).to eq([])
    end
    
    it "should assert a cached copy" do
      u_local = User.create
      bi = ButtonImage.new(user: u_local)
      bi2 = ButtonImage.create(user: u_local)
      expect(bi.assert_cached_copy).to eq(false)
      bi.url = "http://www.example.com/pic.png"
      bi.save
      expect(Uploader).to receive(:protected_remote_url?).with("http://www.example.com/pic.png").and_return(true)
      expect(Uploader).to receive(:protected_remote_url?).with("http://www.example.com/uploads/pic.png").and_return(false).at_least(1).times
      expect(Uploader).to receive(:protected_remote_url?).with("lingolinq://something.png").and_return(false).at_least(1).times
      expect(ButtonImage).to receive(:cached_copy_identifiers).with("http://www.example.com/pic.png").and_return({
        library: 'lessonpix',
        user_id: u_local.global_id,
        image_id: '12345',
        url: 'lingolinq://something.png'
      })
      expect(Uploader).to receive(:found_image_url).with('12345', 'lessonpix', u_local).and_return('http://www.example.com/pics/pic.png')
      expect(ButtonImage).to receive(:create).and_return(bi2)
      expect(bi2).to receive(:upload_to_remote){|url|
        expect(url).to eq('http://www.example.com/pics/pic.png')
        bi2.url = 'http://www.example.com/uploads/pic.png'
        bi2.save
      }.and_return(true)
      expect(bi.assert_cached_copy).to eq(true)
      bi2.reload
      expect(bi2.url).to eq("lingolinq://something.png")
      expect(bi2.settings['cached_copy_url']).to eq('http://www.example.com/uploads/pic.png')
    end
    
    it "should retry on failed cache copy assertion" do
      u_local = User.create
      bi = ButtonImage.new(user: u_local)
      bi2 = ButtonImage.create(user: u_local)
      expect(bi.assert_cached_copy).to eq(false)
      bi.url = "http://www.example.com/api/v1/users/bob/protected_image/pic/123"
      bi.save
      expect(ButtonImage).to receive(:cached_copy_identifiers).with("http://www.example.com/api/v1/users/bob/protected_image/pic/123").and_return({
        library: 'lessonpix',
        user_id: u_local.global_id,
        image_id: '12345',
        url: 'lingolinq://something.png'
      })
      expect(Uploader).to receive(:found_image_url).with('12345', 'lessonpix', u_local).and_return('http://www.example.com/pics/pic.png')
      expect(ButtonImage).to receive(:create).and_return(bi2)
      bi2.settings['errored_pending_url'] = 'asdf'
      bi2.save
      expect(bi2).to receive(:upload_to_remote).with('http://www.example.com/pics/pic.png').and_return(true)
      Worker.flush_queues
      expect(bi.assert_cached_copy).to eq(false)
      expect(ButtonImage.find_by(id: bi2.id)).to_not eq(nil)
      bi2.reload
      expect(bi2.settings['cached_copy_url']).to eq(nil)
      expect(bi2.settings['copy_attempts'].length).to eq(1)
      bi.reload
      expect(Worker.scheduled?(ButtonImage, 'perform_action', {'method' => 'assert_cached_copies', 'arguments' => [["http://www.example.com/api/v1/users/bob/protected_image/pic/123"]]})).to eq(true)
    end
    
    it "should find the cached copy if available" do
      bi = ButtonImage.new
      u = User.create
      expect(ButtonImage.cached_copy_url("http://www.example.com/api/v1/users/#{u.global_id}/protected_image/lessonpix/12345", u)).to eq("https://lessonpix.com/drawings/12345/100x100/12345.png")
      
      bi2 = ButtonImage.create(user: u, url: 'lingolinq://protected_image/lessonpix/12345', settings: {'cached_copy_url' => 'http://www.example.com/pic.png'})
      expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return({})
      expect(ButtonImage.cached_copy_url("http://www.example.com/api/v1/users/#{u.global_id}/protected_image/lessonpix/12345", u)).to eq('http://www.example.com/pic.png')
    end
    
    it "should find the cached copy for a different user who is also authorized" do
      bi = ButtonImage.new
      u = User.create
      u2 = User.create
      expect(ButtonImage.cached_copy_url("http://www.example.com/api/v1/users/#{u.global_id}/protected_image/lessonpix/12345", u)).to eq("https://lessonpix.com/drawings/12345/100x100/12345.png")
      
      bi2 = ButtonImage.create(user: u, url: 'lingolinq://protected_image/lessonpix/12345', settings: {'cached_copy_url' => 'http://www.example.com/pic.png'})
      expect(Uploader).to receive(:lessonpix_credentials).with(u2).and_return({})
      expect(ButtonImage.cached_copy_url("http://www.example.com/api/v1/users/#{u.global_id}/protected_image/lessonpix/12345", u2)).to eq('http://www.example.com/pic.png')
    end
    
    it "should not find the cached copy for a different user who is not authorized" do
      bi = ButtonImage.new
      u = User.create
      u2 = User.create
      expect(ButtonImage.cached_copy_url("http://www.example.com/api/v1/users/#{u.global_id}/protected_image/lessonpix/12345", u)).to eq("https://lessonpix.com/drawings/12345/100x100/12345.png")
      
      bi2 = ButtonImage.create(user: u, url: 'lingolinq://protected_image/lessonpix/12345', settings: {'cached_copy_url' => 'http://www.example.com/pic.png'})
      expect(Uploader).to receive(:lessonpix_credentials).with(u2).and_return(nil)
      expect(ButtonImage.cached_copy_url("http://www.example.com/api/v1/users/#{u.global_id}/protected_image/lessonpix/12345", u2)).to eq("https://lessonpix.com/drawings/12345/100x100/12345.png")
    end
    
    describe "assert_cached_copies" do
      it "should call assert_cached_copy for any non-cached urls" do
        url1 = "http://www.example.com/pics/1"
        url2 = "http://www.example.com/pics/1"
        url3 = "http://www.example.com/pics/2"
        url4 = "http://www.example.com/pics/3"
        url5 = "http://www.example.com/pics/4"
        url6 = "http://www.example.com/pics/5"
        bi = ButtonImage.create(user: u, :url => 'pic:1', :settings => {'cached_copy_url' => 'http://www.example/cache/1'})
        bi = ButtonImage.create(user: u, :url => 'pic:2', :settings => {'cached_copy_url' => 'http://www.example/cache/2'})
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/pics/1').and_return({
          user_id: 'sue', library: 'lessonpix', image_id: '123', url: 'pic:1'
        }).exactly(2).times
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/pics/2').and_return({
          user_id: 'jane', library: 'lessonpix', image_id: '234', url: 'pic:2'
        }).exactly(1).times
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/pics/3').and_return({
          user_id: 'alice', library: 'lessonpix', image_id: '345', url: 'pic:3'
        }).exactly(1).times
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/pics/4').and_return({
          user_id: 'minnie', library: 'lessonpix', image_id: '456', url: 'pic:4'
        })
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/pics/5').and_return(nil)
        expect(ButtonImage).to receive(:assert_cached_copy).with('http://www.example.com/pics/3').and_return(true)
        expect(ButtonImage).to receive(:assert_cached_copy).with('http://www.example.com/pics/4').and_return(false)
        expect(ButtonImage).to receive(:assert_cached_copy).with('http://www.example.com/pics/5').and_return(false)
        res = ButtonImage.assert_cached_copies([url1, url2, url3, url4, url5, url6])
        expect(res).to eq({
          'http://www.example.com/pics/1' => true,
          'http://www.example.com/pics/2' => true,
          'http://www.example.com/pics/3' => true,
          'http://www.example.com/pics/4' => false,
          'http://www.example.com/pics/5' => false
        })
      end
    end
    
    describe "cached_copy_urls" do
      it "should return a list of url mappings" do
        bi1 = ButtonImage.create(user: u, :url => "bacon:1", :settings => {'cached_copy_url' => 'http://www.example.com/bacon/cache/1'})
        bi2 = ButtonImage.create(user: u, :url => "bacon:2", :settings => {'cached_copy_url' => 'http://www.example.com/bacon/cache/2'})
        bbi1 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/1')
        bbi2 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/1')
        bbi3 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/2')
        bbi4 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/3')
        bbi5 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/4')
        u = User.create
        expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return({})
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/1').and_return({
          user_id: 'sam',
          library: 'lessonpix',
          image_id: '123',
          url: 'bacon:1'
        }).exactly(2).times
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/2').and_return({
          user_id: 'sam',
          library: 'lessonpix',
          image_id: '123',
          url: 'bacon:2'
        })
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/3').and_return({
          user_id: 'sam',
          library: 'lessonpix',
          image_id: '123',
          url: 'bacon:3'
        })
        expect(Uploader).to receive(:protected_remote_url?).and_return(true).at_least(7).times
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/4').and_return(nil)
        expect(Uploader).to receive(:fallback_image_url).and_return("http://www.example.com/bacon/cache/fallback").at_least(4).times
        hash = ButtonImage.cached_copy_urls([bbi1, bbi2, bbi3, bbi4, bbi5], u)
        expect(hash).to eq({
          'http://www.example.com/bacon/1' => 'http://www.example.com/bacon/cache/1',
          'http://www.example.com/bacon/2' => 'http://www.example.com/bacon/cache/2',
          'http://www.example.com/bacon/3' => 'http://www.example.com/bacon/cache/fallback'
        })
        expect(bbi1.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/1')
        expect(bbi1.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi2.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/1')
        expect(bbi2.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi3.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/2')
        expect(bbi3.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi4.settings['cached_copy_url']).to eq(nil)
        expect(bbi4.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi5.settings['cached_copy_url']).to eq(nil)
        expect(bbi5.settings['fallback_copy_url']).to eq(nil)
      end

      it "should update any records where a cached url is found" do
        bi1 = ButtonImage.create(user: u, :url => "bacon:1", :settings => {'cached_copy_url' => 'http://www.example.com/bacon/cache/1'})
        bi2 = ButtonImage.create(user: u, :url => "bacon:2", :settings => {'cached_copy_url' => 'http://www.example.com/bacon/cache/2'})
        bbi1 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/1')
        bbi2 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/1')
        bbi3 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/2')
        bbi4 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/3')
        bbi5 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/4')
        u = User.create
        expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return({})
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/1').and_return({
          user_id: 'sam',
          library: 'lessonpix',
          image_id: '123',
          url: 'bacon:1'
        }).exactly(2).times
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/2').and_return({
          user_id: 'sam',
          library: 'lessonpix',
          image_id: '123',
          url: 'bacon:2'
        })
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/3').and_return({
          user_id: 'sam',
          library: 'lessonpix',
          image_id: '123',
          url: 'bacon:3'
        })
        expect(Uploader).to receive(:protected_remote_url?).and_return(true).at_least(7).times
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/4').and_return(nil)
        expect(Uploader).to receive(:fallback_image_url).and_return("http://www.example.com/bacon/cache/fallback").at_least(4).times
        hash = ButtonImage.cached_copy_urls([bbi1, bbi2, bbi3, bbi4, bbi5], u)
        expect(hash).to eq({
          'http://www.example.com/bacon/1' => 'http://www.example.com/bacon/cache/1',
          'http://www.example.com/bacon/2' => 'http://www.example.com/bacon/cache/2',
          'http://www.example.com/bacon/3' => 'http://www.example.com/bacon/cache/fallback'
        })
        expect(bbi1.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/1')
        expect(bbi1.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi2.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/1')
        expect(bbi2.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi3.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/2')
        expect(bbi3.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi4.settings['cached_copy_url']).to eq(nil)
        expect(bbi4.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi5.settings['cached_copy_url']).to eq(nil)
        expect(bbi5.settings['fallback_copy_url']).to eq(nil)
        expect(bbi1.reload.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/1')
        expect(bbi1.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi2.reload.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/1')
        expect(bbi2.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi3.reload.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/2')
        expect(bbi3.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi4.reload.settings['cached_copy_url']).to eq(nil)
        expect(bbi4.settings['fallback_copy_url']).to eq(nil)
        expect(bbi5.reload.settings['cached_copy_url']).to eq(nil)
        expect(bbi5.settings['fallback_copy_url']).to eq(nil)
      end
      
      it "should not update records where a cached url is found if it already has a cached url (unless it happens to find a better url)" do
        bi1 = ButtonImage.create(user: u, :url => "bacon:1", :settings => {'cached_copy_url' => 'http://www.example.com/bacon/cache/1'})
        bi2 = ButtonImage.create(user: u, :url => "bacon:2", :settings => {'cached_copy_url' => 'http://www.example.com/bacon/cache/2'})
        bbi1 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/1')
        bbi2 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/1', :settings => {'cached_copy_url' => 'http://www.example.com/cheddar/cache/1'})
        bbi3 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/2', :settings => {'cached_copy_url' => 'http://www.example.com/cheddar/cache/2'})
        bbi4 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/3')
        bbi5 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/4')
        u = User.create
        expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return({})
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/1').and_return({
          user_id: 'sam',
          library: 'lessonpix',
          image_id: '123',
          url: 'bacon:1'
        }).exactly(2).times
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/2').and_return({
          user_id: 'sam',
          library: 'lessonpix',
          image_id: '123',
          url: 'bacon:2'
        })
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/3').and_return({
          user_id: 'sam',
          library: 'lessonpix',
          image_id: '123',
          url: 'bacon:3'
        })
        expect(Uploader).to receive(:protected_remote_url?).and_return(true).at_least(4).times
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/4').and_return(nil)
        expect(Uploader).to receive(:fallback_image_url).and_return("http://www.example.com/bacon/cache/fallback").at_least(4).times
        hash = ButtonImage.cached_copy_urls([bbi1, bbi2, bbi3, bbi4, bbi5], u)
        expect(hash).to eq({
          'http://www.example.com/bacon/1' => 'http://www.example.com/bacon/cache/1',
          'http://www.example.com/bacon/2' => 'http://www.example.com/cheddar/cache/2',
          'http://www.example.com/bacon/3' => 'http://www.example.com/bacon/cache/fallback'
        })
        expect(bbi1.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/1')
        expect(bbi1.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi2.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/1')
        expect(bbi2.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi3.settings['cached_copy_url']).to eq('http://www.example.com/cheddar/cache/2')
        expect(bbi3.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi4.settings['cached_copy_url']).to eq(nil)
        expect(bbi4.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi5.settings['cached_copy_url']).to eq(nil)
        expect(bbi5.settings['fallback_copy_url']).to eq(nil)
        expect(bbi1.reload.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/1')
        expect(bbi1.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi2.reload.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/1')
        expect(bbi2.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi3.reload.settings['cached_copy_url']).to eq('http://www.example.com/cheddar/cache/2')
        expect(bbi3.settings['fallback_copy_url']).to eq(nil)
        expect(bbi4.reload.settings['cached_copy_url']).to eq(nil)
        expect(bbi4.settings['fallback_copy_url']).to eq(nil)
        expect(bbi5.reload.settings['cached_copy_url']).to eq(nil)
        expect(bbi5.settings['fallback_copy_url']).to eq(nil)
      end
      
      it "should not update records that only have fallback urls" do
        bi1 = ButtonImage.create(user: u, :url => "bacon:1", :settings => {'cached_copy_url' => 'http://www.example.com/bacon/cache/1'})
        bi2 = ButtonImage.create(user: u, :url => "bacon:2", :settings => {'cached_copy_url' => 'http://www.example.com/bacon/cache/2'})
        bbi1 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/1')
        bbi2 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/1')
        bbi3 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/2')
        bbi4 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/3')
        bbi5 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/4')
        u = User.create
        expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return({})
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/1').and_return({
          user_id: 'sam',
          library: 'lessonpix',
          image_id: '123',
          url: 'bacon:1'
        }).exactly(2).times
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/2').and_return({
          user_id: 'sam',
          library: 'lessonpix',
          image_id: '123',
          url: 'bacon:2'
        })
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/3').and_return({
          user_id: 'sam',
          library: 'lessonpix',
          image_id: '123',
          url: 'bacon:3'
        })
        expect(Uploader).to receive(:protected_remote_url?).and_return(true).at_least(7).times
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/4').and_return(nil)
        expect(Uploader).to receive(:fallback_image_url).and_return("http://www.example.com/bacon/cache/fallback").at_least(4).times
        hash = ButtonImage.cached_copy_urls([bbi1, bbi2, bbi3, bbi4, bbi5], u)
        expect(hash).to eq({
          'http://www.example.com/bacon/1' => 'http://www.example.com/bacon/cache/1',
          'http://www.example.com/bacon/2' => 'http://www.example.com/bacon/cache/2',
          'http://www.example.com/bacon/3' => 'http://www.example.com/bacon/cache/fallback'
        })
        expect(bbi1.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/1')
        expect(bbi1.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi2.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/1')
        expect(bbi2.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi3.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/2')
        expect(bbi3.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi4.settings['cached_copy_url']).to eq(nil)
        expect(bbi4.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi5.settings['cached_copy_url']).to eq(nil)
        expect(bbi5.settings['fallback_copy_url']).to eq(nil)
        expect(bbi1.reload.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/1')
        expect(bbi1.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi2.reload.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/1')
        expect(bbi2.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi3.reload.settings['cached_copy_url']).to eq('http://www.example.com/bacon/cache/2')
        expect(bbi3.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi4.reload.settings['cached_copy_url']).to eq(nil)
        expect(bbi4.settings['fallback_copy_url']).to eq(nil)
        expect(bbi5.reload.settings['cached_copy_url']).to eq(nil)
        expect(bbi5.settings['fallback_copy_url']).to eq(nil)
      end
      
      it "should return fallback urls if available and the user isn't authorized for the real one" do
        bi1 = ButtonImage.create(user: u, :url => "bacon:1", :settings => {'cached_copy_url' => 'http://www.example.com/bacon/cache/1'})
        bi2 = ButtonImage.create(user: u, :url => "bacon:2", :settings => {'cached_copy_url' => 'http://www.example.com/bacon/cache/2'})
        bbi1 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/1')
        bbi2 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/1')
        bbi3 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/2')
        bbi4 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/3')
        bbi5 = ButtonImage.create(user: u, :url => 'http://www.example.com/bacon/4')
        u = User.create
        expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return(nil)
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/1').and_return({
          user_id: 'sam',
          library: 'lessonpix',
          image_id: '123',
          url: 'bacon:1'
        }).exactly(2).times
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/2').and_return({
          user_id: 'sam',
          library: 'lessonpix',
          image_id: '123',
          url: 'bacon:2'
        })
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/3').and_return({
          user_id: 'sam',
          library: 'lessonpix',
          image_id: '123',
          url: 'bacon:3'
        })
        expect(Uploader).to receive(:protected_remote_url?).and_return(true).at_least(4).times
        expect(ButtonImage).to receive(:cached_copy_identifiers).with('http://www.example.com/bacon/4').and_return(nil)
        expect(Uploader).to receive(:fallback_image_url).and_return("http://www.example.com/bacon/cache/fallback").at_least(4).times
        hash = ButtonImage.cached_copy_urls([bbi1, bbi2, bbi3, bbi4, bbi5], u)
        expect(hash).to eq({
          'http://www.example.com/bacon/1' => 'http://www.example.com/bacon/cache/fallback',
          'http://www.example.com/bacon/2' => 'http://www.example.com/bacon/cache/fallback',
          'http://www.example.com/bacon/3' => 'http://www.example.com/bacon/cache/fallback'
        })
        expect(bbi1.settings['cached_copy_url']).to eq(nil)
        expect(bbi1.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi2.settings['cached_copy_url']).to eq(nil)
        expect(bbi2.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi3.settings['cached_copy_url']).to eq(nil)
        expect(bbi3.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi4.settings['cached_copy_url']).to eq(nil)
        expect(bbi4.settings['fallback_copy_url']).to eq('http://www.example.com/bacon/cache/fallback')
        expect(bbi5.settings['cached_copy_url']).to eq(nil)
        expect(bbi5.settings['fallback_copy_url']).to eq(nil)
        expect(bbi1.reload.settings['cached_copy_url']).to eq(nil)
        expect(bbi1.settings['fallback_copy_url']).to eq(nil)
        expect(bbi2.reload.settings['cached_copy_url']).to eq(nil)
        expect(bbi2.settings['fallback_copy_url']).to eq(nil)
        expect(bbi3.reload.settings['cached_copy_url']).to eq(nil)
        expect(bbi3.settings['fallback_copy_url']).to eq(nil)
        expect(bbi4.reload.settings['cached_copy_url']).to eq(nil)
        expect(bbi4.settings['fallback_copy_url']).to eq(nil)
        expect(bbi5.reload.settings['cached_copy_url']).to eq(nil)
        expect(bbi5.settings['fallback_copy_url']).to eq(nil)
      end
      
    end
    
    describe "cached_copy_identifiers" do
      it "should return matching parameters" do
        expect(ButtonImage.cached_copy_identifiers(nil)).to eq(nil)
        expect(ButtonImage.cached_copy_identifiers('')).to eq(nil)
        expect(ButtonImage.cached_copy_identifiers('http://www.example.com/api/v1/users/bob/protected_image/lessonpix/12345?a=1234')).to eq({
          user_id: 'bob',
          library: 'lessonpix',
          image_id: '12345',
          original_url: 'http://www.example.com/api/v1/users/bob/protected_image/lessonpix/12345?a=1234',
          url: 'lingolinq://protected_image/lessonpix/12345'
        })
      end
      
      it "should return nil if not a valid address" do
        expect(ButtonImage.cached_copy_identifiers(nil)).to eq(nil)
        expect(ButtonImage.cached_copy_identifiers('')).to eq(nil)
        expect(ButtonImage.cached_copy_identifiers('http://www.example.com/pic.png')).to eq(nil)
      end
    end
  end
  
  describe "best_url" do
    it 'should return the cached url if defined' do
      bi = ButtonImage.new(:settings => {'cached_copy_url' => 'asdf'})
      expect(bi.best_url).to eq('asdf')
    end
    
    it 'should return the frontend url if defined' do
      expect(Uploader).to receive(:fronted_url).with('asdf').and_return('jkl')
      bi = ButtonImage.new(:url => 'asdf', :settings => {})
      expect(bi.best_url).to eq('jkl')
    end
  end

  describe "raster_url" do
    it "should return nil by default" do
      bi = ButtonImage.new
      expect(bi.raster_url).to eq(nil)
    end

    it "should return url-based options" do
      bi = ButtonImage.new
      bi.settings = {'rasterized' => 'from_url'}
      expect(bi.raster_url).to eq(nil)
      bi.url = "http://www.example.com/pic.svg"
      expect(bi.raster_url).to eq("http://www.example.com/pic.svg.raster.png")
    end

    it "should return filename-based rasters" do
      bi = ButtonImage.new
      bi.settings = {'rasterized' => 'from_filename'}
      expect(bi).to receive(:full_filename).and_return(nil)
      expect(bi.raster_url).to eq(nil)
      expect(bi).to receive(:full_filename).and_return("a/b/c/d.svg").at_least(1).times
      expect(bi.raster_url).to eq("#{ENV['UPLOADS_S3_CDN'] || "https://#{ENV['UPLOADS_S3_BUCKET']}.s3.amazonaws.com"}/a/b/c/d.svg.raster.png")
    end

    it "should return skinned url if passed" do
      bi = ButtonImage.new
      bi.settings = {'rasterized' => 'from_url'}
      expect(bi.raster_url).to eq(nil)
      bi.url = "http://www.example.com/pic.svg"
      expect(bi.raster_url("skinned_url")).to eq("skinned_url.raster.png")

      bi.settings = {'rasterized' => 'from_filename'}
      expect(bi).to receive(:full_filename).and_return(nil)
      expect(bi.raster_url('skinned_url')).to eq(nil)
      expect(bi).to receive(:full_filename).and_return("a/b/c/d.svg").at_least(1).times
      expect(bi.raster_url('skinned_url')).to eq("skinned_url.raster.png")
    end
  end

  describe "assert_raster" do
    it "should do nothing by default" do
      bi = ButtonImage.new
      expect(SafeHttp).to_not receive(:head)
      expect(bi.assert_raster).to eq(nil)
    end

    it "should do nothing if already rasterized" do
      bi = ButtonImage.new
      bi.settings = {'content_type' => 'image/svg', 'rasterized' => true}
      expect(SafeHttp).to_not receive(:head)
      expect(bi.assert_raster).to eq(nil)
    end

    it "should do a HEAD request for svg images" do
      bi = ButtonImage.new
      bi.url = "http://www.example.com/pic.svg"
      bi.settings = {'content_type' => 'image/svg'}
      res = OpenStruct.new
      expect(res).to receive(:success?).and_return(false)
      expect(SafeHttp).to receive(:head).with("http://www.example.com/pic.svg.raster.png").and_return(res)
      bi.assert_raster
    end

    it "should use the existing raster if there" do
      bi = ButtonImage.new
      bi.url = "http://www.example.com/pic.svg"
      bi.settings = {'content_type' => 'image/svg'}
      res = OpenStruct.new
      expect(res).to receive(:success?).and_return(true)
      expect(SafeHttp).to receive(:head).with("http://www.example.com/pic.svg.raster.png").and_return(res)
      bi.assert_raster
      expect(bi.settings['rasterized']).to eq('from_url')
    end

    it "should schedule remote upload if no existing raster" do
      bi = ButtonImage.new
      bi.url = "http://www.example.com/pic.svg"
      bi.settings = {'content_type' => 'image/svg'}
      res = OpenStruct.new
      expect(res).to receive(:success?).and_return(false)
      expect(bi).to receive(:schedule).with(:upload_to_remote, bi.url, true)
      expect(SafeHttp).to receive(:head).with("http://www.example.com/pic.svg.raster.png").and_return(res)
      bi.assert_raster
    end
  end

  # A failed server-side S3 post used to leave an SVG rescheduling itself on every save and a
  # PNG embedded with nothing retrying it (lingolinq_mobile#3). These fake S3 as configured
  # and make the post fail.
  describe "failed upload retries" do
    let(:svg) { 'data:image/svg+xml,' + CGI.escape('<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="4"/></svg>') }
    let(:big_svg) { 'data:image/svg+xml,' + CGI.escape('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0' + (' L1 1' * 120_000) + '"/></svg>') }
    let(:png) { "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==" }
    let(:mp3) { "data:audio/mpeg;base64,#{Base64.strict_encode64('ID3fake')}" }
    before(:each) do
      allow(Uploader).to receive(:client_uploads_configured?).and_return(true)
      allow(Uploader).to receive(:remote_upload_params).and_call_original
    end

    def upload_jobs(record)
      ['slow', 'default', 'priority'].flat_map { |q| Resque.peek(q, 0, 1000).to_a }.select do |job|
        args = job['args'] || []
        args[0] == record.class.to_s && args[2].is_a?(Hash) && args[2]['id'] == record.id && args[2]['method'] == 'upload_to_remote'
      end
    end

    def fail_post
      allow(Typhoeus).to receive(:post).and_return(OpenStruct.new(success?: false))
    end

    def failed_image(source, settings = {'content_type' => 'image/png'})
      bi = ButtonImage.create(user: u, settings: settings)
      fail_post
      bi.upload_to_remote(source)
      Worker.flush_queues
      bi.reload
    end

    def age(record, hours)
      record.settings['upload_failed_at'] = hours.hours.ago.to_i
      record.save
      Worker.flush_queues
      record.reload
    end

    it "does not reschedule a failed SVG upload when the record is saved" do
      bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/svg+xml', 'data_uri' => svg})
      Worker.flush_queues
      fail_post
      bi.upload_to_remote(Uploadable::UPLOAD_FROM_STORED_DATA_URI)
      expect(upload_jobs(bi)).to eq([])
      bi.reload.save
      expect(upload_jobs(bi)).to eq([])
    end

    it "queues no second upload of an SVG while the first one runs" do
      bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/svg+xml', 'data_uri' => svg})
      Worker.flush_queues
      allow(Typhoeus).to receive(:post).and_return(OpenStruct.new(success?: true))
      bi.upload_to_remote(Uploadable::UPLOAD_FROM_STORED_DATA_URI)
      expect(bi.reload.url).to be_present
      expect(upload_jobs(bi)).to eq([])
    end

    it "lets later saves schedule again after an upload raised" do
      bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/svg+xml', 'data_uri' => svg})
      Worker.flush_queues
      allow(bi).to receive(:resolve_upload_source).and_raise(RuntimeError, 'boom')
      expect { bi.upload_to_remote(Uploadable::UPLOAD_FROM_STORED_DATA_URI) }.to raise_error(RuntimeError, 'boom')
      bi.save
      expect(upload_jobs(bi).length).to eq(1)
    end

    it "does not reschedule a failed SVG upload too large to embed" do
      expect(big_svg.bytesize).to be > Uploadable::DATA_URI_STORE_MAX_BYTES
      bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/svg+xml', 'data_uri' => big_svg})
      Worker.flush_queues
      fail_post
      bi.upload_to_remote(Uploadable::UPLOAD_FROM_STORED_DATA_URI)
      expect(upload_jobs(bi)).to eq([])
    end

    it "keeps showing the embedded picture after a failed upload" do
      bi = failed_image(png)
      expect(bi.data).to eq(png)
      expect(bi.url).to eq(nil)
      expect(bi.settings['upload_failed_at']).to be_present
    end

    it "retries a failed PNG once its back-off has passed, and only once per back-off" do
      bi = failed_image(png)
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi)).to eq([])
      bi = age(bi, 2)
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi).length).to eq(1)
      expect(upload_jobs(bi)[0]['args'][2]['arguments']).to eq([Uploadable::UPLOAD_FROM_STORED_DATA_URI])
      expect(bi.reload.settings['upload_failures']).to eq(1)
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi).length).to eq(1)
    end

    it "waits longer after each attempt" do
      bi = failed_image(png)
      bi.settings['upload_failures'] = 2
      bi.settings['upload_retry_at'] = 3.hours.ago.to_i
      bi = age(bi, 3)
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi)).to eq([])
      bi.settings['upload_retry_at'] = 5.hours.ago.to_i
      bi.settings['upload_failed_at'] = 5.hours.ago.to_i
      bi.save
      Worker.flush_queues
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi).length).to eq(1)
    end

    # F6: a failed upload that kept no stored copy (an outside picture over 512 KB, any outside sound, or a download
    # that got no answer) is retried from its address. The upload_retry_at column is how the hourly job finds it:
    # settings, which hold the failure marker, are encrypted.
    def big_png_body
      "\x89PNG".b + ('x' * (Uploadable::DATA_URI_STORE_MAX_BYTES + 10))
    end

    def answer_get(res)
      allow(Typhoeus).to receive(:get).and_return(res)
    end

    def outside_failed_image(address)
      bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/png', 'width' => 10, 'height' => 10})
      answer_get(OpenStruct.new(success?: true, code: 200, headers: {'Content-Type' => 'image/png'}, body: big_png_body))
      fail_post
      bi.upload_to_remote(address)
      Worker.flush_queues
      bi.reload
    end

    it "retries an outside picture too large to keep a copy of, from its address" do
      bi = outside_failed_image('https://pics.example.com/big.png')
      expect(bi.data).to eq(nil)
      expect(bi.settings['upload_failed_at']).to be_present
      expect(bi.upload_retry_at).to be_present
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi)).to eq([])
      bi = age(bi, 2)
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi).length).to eq(1)
      expect(upload_jobs(bi)[0]['args'][2]['arguments']).to eq(['https://pics.example.com/big.png'])
    end

    it "retries an outside sound whose upload failed, from its address" do
      bs = ButtonSound.create(user: u, settings: {'content_type' => 'audio/mpeg'})
      answer_get(OpenStruct.new(success?: true, code: 200, headers: {'Content-Type' => 'audio/mpeg'}, body: 'ID3fake'))
      fail_post
      bs.upload_to_remote('https://sounds.example.com/moo.mp3')
      Worker.flush_queues
      bs.reload
      expect(bs.url).to eq('https://sounds.example.com/moo.mp3')
      expect(bs.upload_retry_at).to be_present
      bs = age(bs, 2)
      ButtonSound.retry_failed_uploads
      expect(upload_jobs(bs).length).to eq(1)
      expect(upload_jobs(bs)[0]['args'][2]['arguments']).to eq(['https://sounds.example.com/moo.mp3'])
    end

    [[0, :couldnt_connect], [0, :operation_timedout], [503, :ok], [429, :ok]].each do |code, curl|
      it "marks and retries an outside picture whose download got #{code == 0 ? curl : code}" do
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/png'})
        answer_get(OpenStruct.new(success?: false, code: code, return_code: curl, headers: {}, body: ''))
        bi.upload_to_remote('https://pics.example.com/down.png')
        Worker.flush_queues
        bi.reload
        expect(bi.settings['upload_failed_at']).to be_present
        expect(bi.upload_retry_at).to be_present
        bi = age(bi, 2)
        ButtonImage.retry_failed_uploads
        expect(upload_jobs(bi).length).to eq(1)
      end
    end

    [
      ['a 404', OpenStruct.new(success?: false, code: 404, headers: {}, body: '')],
      ['a refusal by SafeHttp', SafeHttp.send(:failed_response, 'blocked or invalid URL')],
      ['a web page', OpenStruct.new(success?: true, code: 200, headers: {'Content-Type' => 'text/html'}, body: '<html></html>')]
    ].each do |name, res|
      it "does not retry an outside picture whose download got #{name}" do
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/png'})
        answer_get(res)
        bi.upload_to_remote('https://pics.example.com/gone.png')
        Worker.flush_queues
        bi.reload
        expect(bi.upload_retry_at).to eq(nil)
        bi.settings['upload_failed_at'] = 2.hours.ago.to_i
        bi.save
        Worker.flush_queues
        ButtonImage.retry_failed_uploads
        expect(upload_jobs(bi)).to eq([])
      end
    end

    it "keeps a shrunk stand-in when the upload of a large outside photo fails, and retries from it" do
      skip('ImageMagick not installed') unless system('convert', '-version', :out => File::NULL, :err => File::NULL)
      dir = Dir.mktmpdir('f6-e2e')
      begin
        path = File.join(dir, 'photo.jpg')
        system('convert', '-size', '2400x1800', 'plasma:fractal', '-quality', '95', path, :out => File::NULL, :err => File::NULL)
        expect(File.size(path)).to be > Uploadable::DATA_URI_STORE_MAX_BYTES
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/jpeg'})
        answer_get(OpenStruct.new(success?: true, code: 200, headers: {'Content-Type' => 'image/jpeg'}, body: File.binread(path)))
        fail_post
        bi.upload_to_remote('https://pics.example.com/photo.jpg')
        Worker.flush_queues
        bi.reload
        expect(bi.data).to start_with('data:image/jpeg;base64,')
        expect(bi.settings['stand_in']).to eq(true)
        expect(bi.upload_retry_at).to be_present
        # the original first (a stand-in is shrunk), then the stand-in
        expect(bi.retry_upload_source).to eq('https://pics.example.com/photo.jpg')
        bi = age(bi, 2)
        ButtonImage.retry_failed_uploads
        expect(upload_jobs(bi)[0]['args'][2]['arguments']).to eq(['https://pics.example.com/photo.jpg'])
        bi.settings['upload_failures'] = Uploadable::STAND_IN_ADDRESS_RETRIES
        bi.save
        expect(bi.retry_upload_source).to eq(Uploadable::UPLOAD_FROM_STORED_DATA_URI)

        # the original gone for good: straight to the stand-in, still retrying
        bi.settings['upload_failures'] = 0
        bi.save
        answer_get(OpenStruct.new(success?: false, code: 404, return_code: :ok, headers: {}, body: ''))
        bi.upload_to_remote('https://pics.example.com/photo.jpg')
        bi.reload
        expect(bi.settings['stand_in']).to eq(nil)
        expect(bi.upload_retry_at).to be_present
        expect(bi.retry_upload_source).to eq(Uploadable::UPLOAD_FROM_STORED_DATA_URI)
      ensure
        FileUtils.rm_rf(dir)
      end
    end

    it "stops retrying at the cap and leaves the retry index" do
      bi = outside_failed_image('https://pics.example.com/capped.png')
      bi.settings['upload_failures'] = Uploadable::UPLOAD_RETRY_LIMIT
      bi = age(bi, 1000)
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi)).to eq([])
      expect(bi.reload.upload_retry_at).to eq(nil)
    end

    it "leaves the retry index once a retry from the address succeeds" do
      bi = outside_failed_image('https://pics.example.com/later.png')
      allow(Typhoeus).to receive(:post).and_return(OpenStruct.new(success?: true))
      allow(Uploader).to receive(:remote_upload_exists?).and_return(true)
      bi.upload_to_remote('https://pics.example.com/later.png')
      bi.reload
      expect(bi.settings['upload_failed_at']).to eq(nil)
      expect(bi.upload_retry_at).to eq(nil)
    end

    describe "large outside pictures (F6)" do
      before(:each) do
        skip('ImageMagick not installed') unless system('convert', '-version', :out => File::NULL, :err => File::NULL)
        @dir = Dir.mktmpdir('f6-pictures')
      end
      after(:each) { FileUtils.rm_rf(@dir) if @dir }

      # Made-up pictures, tuned to the limits: noise compresses like a photo.
      def make_picture(name, *args)
        path = File.join(@dir, name)
        system('convert', *args, path, :out => File::NULL, :err => File::NULL) || raise("could not make #{name}")
        File.binread(path)
      end

      def download(body, content_type)
        allow(Typhoeus).to receive(:get).and_return(OpenStruct.new(success?: true, code: 200, return_code: :ok, headers: {'Content-Type' => content_type}, body: body))
      end

      def capture_upload
        uploaded = {}
        allow(Typhoeus).to receive(:post) { |_url, args|
          f = args[:body][:file]
          f.rewind
          uploaded[:bytes] = f.read
        }.and_return(OpenStruct.new(success?: true))
        uploaded
      end

      def picture_size(bytes)
        path = File.join(@dir, 'check')
        File.binwrite(path, bytes)
        `identify -ping -format '%m %w %h %n\n' #{path}`.lines.first.split
      end

      it "shrinks a photo over 5 MB to 1024 pixels and stores it" do
        body = make_picture('big.jpg', '-size', '3000x2400', 'plasma:fractal', '-quality', '97')
        expect(body.bytesize).to be > SvgSanitizer::MAX_BYTES
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/jpeg'})
        download(body, 'image/jpeg')
        uploaded = capture_upload
        bi.upload_to_remote('https://pics.example.com/big.jpg')
        expect(bi.url).to match(/\Ahttps?:/)
        expect(bi.url).not_to eq('https://pics.example.com/big.jpg')
        expect(uploaded[:bytes].bytesize).to be < SvgSanitizer::MAX_BYTES
        expect(picture_size(uploaded[:bytes])[0..2]).to eq(['JPEG', '1024', '819'])
        expect([bi.settings['width'], bi.settings['height']]).to eq([1024, 819])
        expect(bi.settings['upload_rejection_reason']).to eq(nil)
      end

      it "leaves a picture at or under 5 MB as it was" do
        body = make_picture('small.png', '-size', '800x600', 'plasma:fractal')
        expect(body.bytesize).to be <= SvgSanitizer::MAX_BYTES
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/png'})
        download(body, 'image/png')
        uploaded = capture_upload
        bi.upload_to_remote('https://pics.example.com/small.png')
        expect(uploaded[:bytes]).to eq(body)
      end

      it "shrinks a GIF over 5 MB within its budget and keeps every frame" do
        body = make_picture('anim.gif', '-size', '700x700', 'plasma:fractal', '-duplicate', '23', '-delay', '5')
        expect(body.bytesize).to be > SvgSanitizer::MAX_BYTES
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/gif'})
        download(body, 'image/gif')
        uploaded = capture_upload
        bi.upload_to_remote('https://gifs.example.com/anim.gif')
        expect(bi.url).not_to eq('https://gifs.example.com/anim.gif')
        out = picture_size(uploaded[:bytes])
        expect(out[0]).to eq('GIF')
        expect(out[3]).to eq('24')
      end

      it "keeps a GIF over its budget loading from its address, with no message and no retry" do
        # 2 frames of 2600x2600: 13.5 MP, over the budget, yet it would shrink to about 0.5 MB
        body = make_picture('long.gif', '-size', '2600x2600', 'plasma:fractal', '-duplicate', '1', '-delay', '5')
        expect(body.bytesize).to be > SvgSanitizer::MAX_BYTES
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/gif'})
        download(body, 'image/gif')
        expect(Typhoeus).not_to receive(:post)
        bi.upload_to_remote('https://gifs.example.com/long.gif')
        bi.reload
        expect(bi.url).to eq('https://gifs.example.com/long.gif')
        expect(bi.settings['pending']).to eq(false)
        expect(bi.settings['upload_rejection_reason']).to eq(nil)
        expect(bi.upload_retry_at).to eq(nil)
      end

      it "rejects a still picture over its pixel budget as too large, without decoding it" do
        body = make_picture('huge.png', '-size', '5500x5000', 'gradient:red-blue', '-attenuate', '0.4', '+noise', 'Impulse')
        expect(body.bytesize).to be > SvgSanitizer::MAX_BYTES
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/png'})
        download(body, 'image/png')
        expect(Typhoeus).not_to receive(:post)
        expect(ImageMagickRunner).not_to receive(:run)
        bi.upload_to_remote('https://pics.example.com/huge.png')
        expect(bi.reload.settings['upload_rejection_reason']).to eq('too_large_no_size') # no size can be promised
        expect(bi.upload_retry_at).to eq(nil)
      end

      it "rejects a download over 20 MB as too large" do
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/jpeg'})
        download("\xFF\xD8".b + ('x' * (Uploadable::LARGE_IMAGE_MAX_BYTES + 1)), 'image/jpeg')
        expect(Typhoeus).not_to receive(:post)
        expect(ImageMagickRunner).not_to receive(:capture) # refused before anything reads it
        expect(ImageMagickRunner).not_to receive(:run)
        bi.upload_to_remote('https://pics.example.com/enormous.jpg')
        expect(bi.reload.settings['upload_rejection_reason']).to eq('too_large')
      end

      it "asks curl to stop a picture download past 20 MB, and a sound past 5 MB" do
        expect(SafeHttp).to receive(:get).with(anything, maxfilesize: Uploadable::LARGE_IMAGE_MAX_BYTES).and_return(SafeHttp.send(:failed_response))
        ButtonImage.create(user: u, settings: {'content_type' => 'image/png'}).upload_to_remote('https://pics.example.com/a.png')
        expect(SafeHttp).to receive(:get).with(anything, maxfilesize: SvgSanitizer::MAX_BYTES).and_return(SafeHttp.send(:failed_response))
        ButtonSound.create(user: u, settings: {'content_type' => 'audio/mpeg'}).upload_to_remote('https://sounds.example.com/a.mp3')
      end

      it "treats curl stopping the download as too large" do
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/jpeg'})
        allow(Typhoeus).to receive(:get).and_return(OpenStruct.new(success?: false, code: 0, return_code: :filesize_exceeded, headers: {}, body: ''))
        bi.upload_to_remote('https://pics.example.com/stopped.jpg')
        expect(bi.reload.settings['upload_rejection_reason']).to eq('too_large')
        expect(bi.upload_retry_at).to eq(nil)
      end

      it "still rejects a sound or an SVG over 5 MB" do
        bs = ButtonSound.create(user: u, settings: {'content_type' => 'audio/mpeg'})
        download('ID3'.b + ('x' * (SvgSanitizer::MAX_BYTES + 1)), 'audio/mpeg')
        expect(Typhoeus).not_to receive(:post)
        bs.upload_to_remote('https://sounds.example.com/long.mp3')
        expect(bs.reload.url).not_to match(/amazonaws/)
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/svg+xml'})
        download('<svg xmlns="http://www.w3.org/2000/svg">' + ('<!-- x -->' * 600_000) + '</svg>', 'image/svg+xml')
        bi.upload_to_remote('https://pics.example.com/huge.svg')
        expect(bi.reload.settings['upload_rejection_reason']).to eq('too_large_no_size') # 5 MB, not 10
      end

      # Second adversarial review of F6: the decode guard itself must stay bounded, and only a run that
      # succeeded may replace the picture.
      def shrink_file(name, *args)
        path = File.join(@dir, name)
        system('convert', *args, path, :out => File::NULL, :err => File::NULL) || raise("could not make #{name}")
        File.open(path, 'r+b')
      end

      it "reads the header of at most a bounded number of frames, and treats more as over budget" do
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/gif'})
        file = shrink_file('many.gif', '-size', '4x4', 'xc:red', '-duplicate', (Uploadable::MAX_HEADER_FRAMES + 9).to_s, '-delay', '5')
        expect(ImageMagickRunner).to receive(:capture).with('identify', '-ping', '-format', anything, "#{file.path}[0-#{Uploadable::MAX_HEADER_FRAMES}]").and_call_original
        expect(ImageMagickRunner).not_to receive(:run)
        expect(bi.send(:shrink_large_picture!, file)).to eq(:keep_outside)
      end

      it "budgets a GIF on its full canvas, which every frame is drawn at" do
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/gif'})
        # two 1x1 frames on a 4000x4000 canvas: 32 MP once coalesced
        file = shrink_file('canvas.gif', '-page', '4000x4000+0+0', '-size', '1x1', 'xc:red', 'xc:blue')
        expect(ImageMagickRunner).not_to receive(:run)
        expect(bi.send(:shrink_large_picture!, file)).to eq(:keep_outside)
      end

      it "holds a progressive JPEG to the still-picture budget, and lets a baseline one through" do
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/jpeg'})
        progressive = shrink_file('prog.jpg', '-size', '5000x5000', 'gradient:red-blue', '-interlace', 'JPEG', '-quality', '85')
        expect(ImageMagickRunner).not_to receive(:run)
        expect(bi.send(:shrink_large_picture!, progressive)).to eq(:too_large_no_size)
        RSpec::Mocks.space.proxy_for(ImageMagickRunner).reset
        baseline = shrink_file('base.jpg', '-size', '5000x5000', 'gradient:red-blue', '-quality', '85')
        expect(bi.send(:shrink_large_picture!, baseline)).to eq(:shrunk)
      end

      it "does not keep a partial file from a run that failed" do
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/gif'})
        file = shrink_file('anim.gif', '-size', '40x40', 'xc:red', 'xc:blue', '-delay', '5')
        original = File.binread(file.path)
        allow(ImageMagickRunner).to receive(:run) { |*args| File.binwrite(args.last, 'GIF89a-cut'); false }
        expect(bi.send(:shrink_large_picture!, file)).to eq(:keep_outside)
        expect(File.binread(file.path)).to eq(original)
        still = shrink_file('photo.png', '-size', '40x40', 'xc:red')
        expect(bi.send(:shrink_large_picture!, still)).to eq(:too_large_no_size)
        expect(bi.send(:shrunk_stand_in, still)).to eq(nil)
      end

      # Third adversarial review: a permanent rejection or keep-outside ends the retries.
      it "stops retrying an address that turned out too large or a GIF kept outside" do
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/jpeg'})
        allow(Typhoeus).to receive(:get).and_return(OpenStruct.new(success?: false, code: 503, return_code: :ok, headers: {}, body: ''))
        bi.upload_to_remote('https://pics.example.com/later-big.jpg')
        expect(bi.reload.upload_retry_at).to be_present
        download("\xFF\xD8".b + ('x' * (Uploadable::LARGE_IMAGE_MAX_BYTES + 1)), 'image/jpeg')
        bi.upload_to_remote('https://pics.example.com/later-big.jpg')
        bi.reload
        expect(bi.settings['upload_rejection_reason']).to eq('too_large')
        expect(bi.settings['upload_failed_at']).to eq(nil)
        expect(bi.upload_retry_at).to eq(nil)

        gif = ButtonImage.create(user: u, settings: {'content_type' => 'image/gif'})
        allow(Typhoeus).to receive(:get).and_return(OpenStruct.new(success?: false, code: 503, return_code: :ok, headers: {}, body: ''))
        gif.upload_to_remote('https://gifs.example.com/later.gif')
        body = make_picture('later.gif', '-size', '2600x2600', 'plasma:fractal', '-duplicate', '1', '-delay', '5')
        download(body, 'image/gif')
        gif.upload_to_remote('https://gifs.example.com/later.gif')
        gif.reload
        expect(gif.url).to eq('https://gifs.example.com/later.gif')
        expect(gif.settings['upload_failed_at']).to eq(nil)
        expect(gif.upload_retry_at).to eq(nil)
      end

      it "keeps retrying when the download got no answer again" do
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/png'})
        allow(Typhoeus).to receive(:get).and_return(OpenStruct.new(success?: false, code: 0, return_code: :couldnt_connect, headers: {}, body: ''))
        bi.upload_to_remote('https://pics.example.com/flaky.png')
        bi.upload_to_remote('https://pics.example.com/flaky.png')
        expect(bi.reload.upload_retry_at).to be_present
        expect(bi.settings['upload_failed_at']).to be_present
      end

      it "starts over when the picture gets a new address" do
        bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/jpeg', 'upload_rejection_reason' => 'too_large'})
        bi.process({'url' => 'https://pics.example.com/other.jpg'}, {user: u})
        expect(bi.reload.settings['upload_rejection_reason']).to eq(nil)
      end
    end

    # Every writer of an image's data_uri also stores data (button_image.rb:226-227,
    # uploadable.rb:447-448), so an SVG too large to embed is still a sweep candidate.
    it "retries a failed SVG too large to embed, created the way the app creates it" do
      bi = ButtonImage.process_new({'url' => big_svg, 'content_type' => 'image/svg+xml'}, {:user => u})
      expect(bi.data).to be_present
      Worker.flush_queues
      fail_post
      bi.upload_to_remote(Uploadable::UPLOAD_FROM_STORED_DATA_URI)
      bi = age(bi.reload, 2)
      expect(bi.settings['errored_pending_url']).to be_present
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi).length).to eq(1)
    end

    # An outside picture keeps its address in url (check_for_pending, uploadable.rb:110-114); when the
    # S3 post fails, the downloaded copy is kept in data (store_downloaded_file_fallback!).
    def failed_outside_image(outside_url)
      bi = ButtonImage.create(user: u, settings: {'content_type' => 'image/png', 'pending_url' => outside_url})
      Worker.flush_queues
      bytes = Base64.decode64(png.split(',', 2)[1])
      allow(Typhoeus).to receive(:get).and_return(OpenStruct.new(success?: true, headers: {'Content-Type' => 'image/png'}, body: bytes))
      allow(ImageMagickRunner).to receive(:capture).and_return('1 1')
      fail_post
      bi.reload.upload_to_remote(bi.url)
      Worker.flush_queues
      bi.reload
    end

    it "retries a failed outside picture from its stored copy" do
      bi = failed_outside_image('https://pic.example.com/outside-1.png')
      expect(bi.url).to eq('https://pic.example.com/outside-1.png')
      expect(bi.data).to be_present
      expect(bi.settings['upload_failed_at']).to be_present
      bi = age(bi, 2)
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi).length).to eq(1)
      expect(upload_jobs(bi)[0]['args'][2]['arguments']).to eq([Uploadable::UPLOAD_FROM_STORED_DATA_URI])
      expect(bi.reload.settings['upload_failures']).to eq(1)
    end

    it "uploads a retried outside picture to S3 and clears the stored copy" do
      bi = age(failed_outside_image('https://pic.example.com/outside-2.png'), 2)
      allow(Typhoeus).to receive(:post).and_return(OpenStruct.new(success?: true))
      expect(Typhoeus).not_to receive(:get)
      ButtonImage.retry_failed_uploads
      Worker.process_queues
      bi.reload
      expect(bi.url).not_to eq('https://pic.example.com/outside-2.png')
      expect(bi.data).to eq(nil)
      expect(bi.settings['upload_failed_at']).to eq(nil)
    end

    it "never schedules a library link, which was never uploaded" do
      bi = ButtonImage.create(user: u, url: 'https://pic.example.com/library-1.png', data: png, settings: {'content_type' => 'image/png'})
      Worker.flush_queues
      bi.update_column(:updated_at, 1.hour.ago)
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi)).to eq([])
    end

    # retry_upload! uploads the stored copy and then sets url (uploadable.rb upload_to_remote success branch), so it
    # must act only while url is still nil or the address the copy came from (settings['source_url']).
    # An embedded picture whose post failed has no url, so an update may still give it one (button_image.rb
    # process_params handles url only while url is nil); the update drops its failure marker and stored copy
    # (Uploadable#drop_replaced_failed_copy), so the retry has nothing to upload over the new link.
    it "never retries the old copy of a failed embedded picture that was then given a library link" do
      bi = failed_image(png)
      expect(bi.url).to eq(nil)
      expect(bi.data).to be_present
      bi.process({'url' => 'https://pic.example.com/library-2.png'}, {user: u, download: false})
      expect(bi.url).to eq('https://pic.example.com/library-2.png')
      expect(bi.settings['upload_failed_at']).to eq(nil)
      expect(bi.data).to eq(nil)
      bi = age(bi, 2)
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi)).to eq([])
      expect(bi.reload.url).to eq('https://pic.example.com/library-2.png')
    end

    # The image and sound update endpoints pass only the user (images_controller#update), so a new web address
    # goes through pending_url and a server-side upload; if that upload fails before replacing the copy, url and
    # source_url both name the new address while data still holds the picture or sound it replaced.
    it "never retries the replaced copy when a failed embedded picture is given a web address that then fails" do
      bi = failed_image(png)
      expect(bi.url).to eq(nil)
      allow(Typhoeus).to receive(:get).and_return(OpenStruct.new(success?: false, headers: {}, body: ''))
      bi.process({'url' => 'https://pic.example.com/new-1.png'}, {user: u})
      Worker.process_queues
      bi.reload
      expect(bi.url).to eq('https://pic.example.com/new-1.png')
      bi = age(bi, 2)
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi)).to eq([])
      expect(bi.reload.url).to eq('https://pic.example.com/new-1.png')
    end

    it "never retries the replaced copy when a failed embedded sound is given a web address that then fails" do
      s = ButtonSound.create(user: u, settings: {'content_type' => 'audio/mpeg'})
      fail_post
      s.upload_to_remote(mp3)
      Worker.flush_queues
      s.reload
      expect(s.url).to eq(nil)
      expect(s.data).to be_present
      expect(s.settings['upload_failed_at']).to be_present
      allow(Typhoeus).to receive(:get).and_return(OpenStruct.new(success?: false, headers: {}, body: ''))
      s.process({'url' => 'https://pic.example.com/new-1.mp3'}, {user: u})
      Worker.process_queues
      s.reload
      expect(s.url).to eq('https://pic.example.com/new-1.mp3')
      s = age(s, 2)
      ButtonSound.retry_failed_uploads
      expect(upload_jobs(s)).to eq([])
      expect(s.reload.url).to eq('https://pic.example.com/new-1.mp3')
    end

    # A protected-library cache row keeps its lingolinq:// address as the lookup key (assert_cached_copy).
    it "never retries a failed protected-library cache row, whose address is its lookup key" do
      bi = ButtonImage.create(user: u, url: 'lingolinq://protected_image/lessonpix/1', settings: {'content_type' => 'image/png'})
      Worker.flush_queues
      bytes = Base64.decode64(png.split(',', 2)[1])
      allow(Typhoeus).to receive(:get).and_return(OpenStruct.new(success?: true, headers: {'Content-Type' => 'image/png'}, body: bytes))
      allow(ImageMagickRunner).to receive(:capture).and_return('1 1')
      fail_post
      bi.upload_to_remote('https://lessonpix.example.com/drawings/1.png')
      Worker.flush_queues
      bi.reload
      expect(bi.data).to be_present
      expect(bi.settings['upload_failed_at']).to be_present
      bi = age(bi, 2)
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi)).to eq([])
      expect(bi.reload.url).to eq('lingolinq://protected_image/lessonpix/1')
    end

    # A failed post of a stored copy over 512 KB keeps it in errored_pending_url (upload_to_remote failure branch);
    # a later successful upload must not leave it there.
    it "clears errored_pending_url when a retried upload succeeds" do
      bi = failed_outside_image('https://pic.example.com/outside-4.png')
      bi.settings['errored_pending_url'] = bi.data
      bi = age(bi, 2)
      allow(Typhoeus).to receive(:post).and_return(OpenStruct.new(success?: true))
      ButtonImage.retry_failed_uploads
      Worker.process_queues
      bi.reload
      expect(bi.url).not_to eq('https://pic.example.com/outside-4.png')
      expect(bi.settings['errored_pending_url']).to eq(nil)
    end

    it "retries a failed SVG through the sweep" do
      bi = failed_image(svg, {'content_type' => 'image/svg+xml', 'data_uri' => svg})
      bi = age(bi, 2)
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi).length).to eq(1)
    end

    it "stops after six attempts" do
      bi = failed_image(png)
      bi.settings['upload_failures'] = 6
      bi = age(bi, 1000)
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi)).to eq([])
    end

    it "never schedules a record that has not failed, such as a client upload in progress" do
      bi = ButtonImage.create(user: u, data: png, settings: {'content_type' => 'image/png', 'data_uri' => png})
      Worker.flush_queues
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi)).to eq([])
    end

    it "leaves failures older than two weeks alone" do
      bi = age(failed_image(png), 2)
      bi.update_column(:updated_at, 3.weeks.ago)
      ButtonImage.retry_failed_uploads
      expect(upload_jobs(bi)).to eq([])
    end

    it "schedules no more than the limit in one run" do
      images = 3.times.map { age(failed_image(png), 2) }
      ButtonImage.retry_failed_uploads(limit: 2)
      expect(images.map { |i| upload_jobs(i).length }.sum).to eq(2)
    end

    it "clears the failure state when a retry succeeds" do
      bi = failed_image(png)
      allow(Typhoeus).to receive(:post).and_return(OpenStruct.new(success?: true))
      bi.upload_to_remote(Uploadable::UPLOAD_FROM_STORED_DATA_URI)
      bi.reload
      expect(bi.url).to be_present
      expect(bi.data).to eq(nil)
      expect(bi.settings['upload_failed_at']).to eq(nil)
      expect(bi.settings['upload_failures']).to eq(nil)
      expect(bi.settings['upload_retry_at']).to eq(nil)
    end

    it "clears the failure state when new picture data is stored" do
      bi = failed_image(png)
      bi.settings['upload_failures'] = 6
      bi.process({'url' => svg, 'content_type' => 'image/svg+xml'}, {user: u})
      bi.reload
      expect(bi.settings['upload_failed_at']).to eq(nil)
      expect(bi.settings['upload_failures']).to eq(nil)
    end

    it "runs when the scheduler enqueues it" do
      bi = age(failed_image(png), 2)
      expect(ButtonImage).to receive(:retry_failed_uploads).and_call_original
      ButtonImage.schedule_for(:slow, :retry_failed_uploads)
      Worker.process_queues
      expect(bi.reload.settings['upload_failures']).to eq(1)
    end

    # Transcoding waits until the file is at its own S3 key (MediaObject#schedule_transcoding), so a
    # failed post queues nothing, and the retried upload that succeeds queues it.
    it "transcodes a sound once a retried upload succeeds" do
      bs = ButtonSound.create(user: u, settings: {})
      fail_post
      bs.upload_to_remote(mp3)
      bs.reload
      expect(bs.settings['transcoding_attempted']).to eq(nil)
      expect(Worker.scheduled_actions.select { |a| a['args'][0] == 'Transcoder' && a['args'][2] == bs.global_id }).to eq([])
      Worker.flush_queues
      allow(Typhoeus).to receive(:post).and_return(OpenStruct.new(success?: true))
      bs.upload_to_remote(Uploadable::UPLOAD_FROM_STORED_DATA_URI)
      expect(bs.reload.url).to be_present
      expect(Worker.scheduled?(Transcoder, :convert_audio, bs.global_id, anything, anything) || Resque.peek('default', 0, 100).to_a.any? { |j| j['args'][0] == 'Transcoder' && j['args'][2] == bs.global_id }).to eq(true)
    end

    # Rows that failed before transcoding waited for S3 still carry transcoding_attempted; a retried
    # upload that succeeds clears it (uploadable.rb, the upload_failed_at branch) so they convert.
    it "transcodes a sound left marked as attempted by an earlier failed upload once its retry succeeds" do
      bs = ButtonSound.create(user: u, settings: {})
      fail_post
      bs.upload_to_remote(mp3)
      bs.reload
      bs.settings['transcoding_attempted'] = true
      bs.save
      expect(bs.reload.settings['upload_failed_at']).to be_present
      Worker.flush_queues
      allow(Typhoeus).to receive(:post).and_return(OpenStruct.new(success?: true))
      bs.upload_to_remote(Uploadable::UPLOAD_FROM_STORED_DATA_URI)
      expect(Worker.scheduled_actions.select { |a| a['args'][0..2] == ['Transcoder', 'convert_audio', bs.global_id] }.length).to eq(1)
    end

    it "retries a failed sound" do
      bs = ButtonSound.create(user: u, settings: {})
      fail_post
      bs.upload_to_remote(mp3)
      Worker.flush_queues
      bs = age(bs.reload, 2)
      ButtonSound.retry_failed_uploads
      expect(upload_jobs(bs).length).to eq(1)
    end
  end
end
