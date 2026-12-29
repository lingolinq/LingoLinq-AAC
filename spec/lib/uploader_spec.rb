require 'spec_helper'

describe Uploader do
  describe "remote_upload" do
    it "should request upload parameters" do
      expect(Uploader).to receive(:remote_upload_params).with("bacon", "hat/beret").and_return({})
      Uploader.remote_upload("bacon", "/hat", "hat/beret")
    end
    it "should fail gracefully if the file is not found" do
      allow(Uploader).to receive(:remote_upload_params).and_return(upload_url: 'https://example.com/', upload_params: {})
      expect(Uploader.remote_upload("bacon", "/hat", "hat/beret")).to eq(nil)
    end
    
    it "should post the upload, including a file handle" do
      expect(Uploader).to receive(:remote_upload_params).with("bacon", "text/plaintext").and_return({
        :upload_params => {:a => 1, :b => 2},
        :upload_url => "http://www.upload.com/",
        :post_url => "http://www.upload.com/"
      })
      res = OpenStruct.new(:success? => true)
      f = Tempfile.new("stash")
      expect(Typhoeus).to receive(:post) { |url, args|
        expect(url).to eq("http://www.upload.com/")
        expect(args[:body][:a]).to eq(1)
        expect(args[:body][:b]).to eq(2)
        expect(args[:body][:file].path).to eq(f.path)
      }.and_return(res)
      Uploader.remote_upload("bacon", f.path, "text/plaintext")
      f.unlink
    end
    
    it "should return the url to the uploaded object if successful" do
      expect(Uploader).to receive(:remote_upload_params).with("bacon", "text/plaintext").and_return({
        :upload_params => {:a => 1, :b => 2},
        :upload_url => "http://www.upload.com/",
        :post_url => "http://www.upload.com/"
      })
      res = OpenStruct.new(:success? => true)
      f = Tempfile.new("stash")
      expect(Typhoeus).to receive(:post).and_return(res)
      expect(Uploader.remote_upload("bacon", f.path, "text/plaintext")).to eq({url: "http://www.upload.com/bacon", path: 'bacon', uploaded: true})
      f.unlink
    end

    it "should return nil if upload unsuccessful" do
      expect(Uploader).to receive(:remote_upload_params).with("bacon", "text/plaintext").and_return({
        :upload_params => {:a => 1, :b => 2},
        :upload_url => "http://www.upload.com/",
        :post_url => "http://www.upload.com/"
      })
      res = OpenStruct.new(:success? => false, body: 'nothing')
      f = Tempfile.new("stash")
      expect(Typhoeus).to receive(:post).and_return(res)
      expect{ Uploader.remote_upload("bacon", f.path, "text/plaintext") }.to raise_error("nothing")
      f.unlink
    end

    it "should return existing url if the checksum matches" do
      f = Tempfile.new("stash")
      expect(Uploader).to receive(:check_existing_upload).with("a/b/c", "chksum").and_return({url: "https://a.b.c/file.txt"})
      expect(Uploader).to receive(:remote_touch).with("a/b/c").and_return(true)
      expect(Uploader.remote_upload("a/b/c", f.path, "text/plaintext", "chksum")).to eq({:path=>"a/b/c", :url=>"https://a.b.c/file.txt"})
    end

    it "should return an updated path if the checksum is different" do
      f = Tempfile.new("stash")
      expect(Uploader).to receive(:check_existing_upload).with("a/b/c", "chksum").and_return({mismatch: true})

      expect(Uploader).to receive(:remote_upload_params).with("a/b/chksmchksu/c", "text/plaintext").and_return({
        :upload_params => {:a => 1, :b => 2},
        :upload_url => "http://www.upload.com/",
        :post_url => "http://www.upload.com/"
      })
      res = OpenStruct.new(:success? => true)
      f = Tempfile.new("stash")
      expect(Typhoeus).to receive(:post) { |url, args|
        expect(url).to eq("http://www.upload.com/")
        expect(args[:body][:a]).to eq(1)
        expect(args[:body][:b]).to eq(2)
        expect(args[:body][:file].path).to eq(f.path)
      }.and_return(res)

      expect(Uploader.remote_upload("a/b/c", f.path, "text/plaintext", "chksum")).to eq({:path=>"a/b/chksmchksu/c", :uploaded=>true, :url=>"http://www.upload.com/a/b/chksmchksu/c"})
    end

    it "should strip the old checksum from the path when updating the path if needed" do
      f = Tempfile.new("stash")
      expect(Uploader).to receive(:check_existing_upload).with("a/b/chksm8888", "chksum").and_return({mismatch: true})

      expect(Uploader).to receive(:remote_upload_params).with("a/chksmchksu/b", "text/plaintext").and_return({
        :upload_params => {:a => 1, :b => 2},
        :upload_url => "http://www.upload.com/",
        :post_url => "http://www.upload.com/"
      })
      res = OpenStruct.new(:success? => true)
      f = Tempfile.new("stash")
      expect(Typhoeus).to receive(:post) { |url, args|
        expect(url).to eq("http://www.upload.com/")
        expect(args[:body][:a]).to eq(1)
        expect(args[:body][:b]).to eq(2)
        expect(args[:body][:file].path).to eq(f.path)
      }.and_return(res)

      expect(Uploader.remote_upload("a/b/chksm8888", f.path, "text/plaintext", "chksum")).to eq({:path=>"a/chksmchksu/b", :uploaded=>true, :url=>"http://www.upload.com/a/chksmchksu/b"})
    end

    it "should remove any pending delete remote actions" do
      expect(Uploader).to receive(:remote_upload_params).with("bacon", "text/plaintext").and_return({
        :upload_params => {:a => 1, :b => 2},
        :upload_url => "http://www.upload.com/",
        :post_url => "http://www.upload.com/"
      })
      res = OpenStruct.new(:success? => true)
      f = Tempfile.new("stash")
      RemoteAction.create(action: 'delete', path: 'bacon', extra: 'chksum')
      RemoteAction.create(action: 'delete', path: 'radish', extra: 'chksum2')
      expect(RemoteAction.count).to eq(2)
      expect(Typhoeus).to receive(:post).and_return(res)
      expect(Uploader.remote_upload("bacon", f.path, "text/plaintext")).to eq({url: "http://www.upload.com/bacon", path: 'bacon', uploaded: true})
      f.unlink
      expect(RemoteAction.count).to eq(1)
      expect(RemoteAction.last.path).to eq('radish')
    end

    it "should remove pending delete remote actions if file already exists" do
      RemoteAction.create(action: 'delete', path: 'a/b/c', extra: 'chksum')
      RemoteAction.create(action: 'delete', path: 'a/b/c', extra: 'chksum2')
      expect(RemoteAction.count).to eq(2)
      f = Tempfile.new("stash")
      expect(Uploader).to receive(:check_existing_upload).with("a/b/c", "chksum").and_return({url: "https://a.b.c/file.txt"})
      expect(Uploader).to receive(:remote_touch).with("a/b/c").and_return(true)
      expect(Uploader.remote_upload("a/b/c", f.path, "text/plaintext", "chksum")).to eq({:path=>"a/b/c", :url=>"https://a.b.c/file.txt"})
      expect(RemoteAction.count).to eq(0)
    end

    it "should remove pending delete remote actions if checksum was appended" do
      RemoteAction.create(action: 'delete', path: 'a/b/c', extra: 'chksum')
      RemoteAction.create(action: 'delete', path: 'a/b/chksmchksu/c', extra: 'chksum')
      expect(RemoteAction.count).to eq(2)
      f = Tempfile.new("stash")
      expect(Uploader).to receive(:check_existing_upload).with("a/b/c", "chksum").and_return({mismatch: true})

      expect(Uploader).to receive(:remote_upload_params).with("a/b/chksmchksu/c", "text/plaintext").and_return({
        :upload_params => {:a => 1, :b => 2},
        :upload_url => "http://www.upload.com/",
        :post_url => "http://www.upload.com/"
      })
      res = OpenStruct.new(:success? => true)
      f = Tempfile.new("stash")
      expect(Typhoeus).to receive(:post) { |url, args|
        expect(url).to eq("http://www.upload.com/")
        expect(args[:body][:a]).to eq(1)
        expect(args[:body][:b]).to eq(2)
        expect(args[:body][:file].path).to eq(f.path)
      }.and_return(res)

      expect(Uploader.remote_upload("a/b/c", f.path, "text/plaintext", "chksum")).to eq({:path=>"a/b/chksmchksu/c", :uploaded=>true, :url=>"http://www.upload.com/a/b/chksmchksu/c"})
      expect(RemoteAction.count).to eq(1)
      expect(RemoteAction.last.path).to eq('a/b/c')
    end
  end

  describe "check_existing_upload" do
    let(:upload_config) do
      { access_key: 'test_key', secret: 'test_secret', bucket_name: 'test-bucket', upload_url: 'https://example.com/' }
    end
    let(:s3_client) { instance_double(Aws::S3::Client) }

    before do
      allow(Uploader).to receive(:remote_upload_config).and_return(upload_config)
      @orig_cdn = ENV['UPLOADS_S3_CDN']
      ENV['UPLOADS_S3_CDN'] = 'https://example.com'
      allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
    end

    after do
      ENV['UPLOADS_S3_CDN'] = @orig_cdn
    end

    it "should return false without a path" do
      expect(Uploader.check_existing_upload(nil)).to eq({found: false})
    end

    it "should return false if the object is not found" do
      expect(s3_client).to receive(:head_object).with(bucket: 'test-bucket', key: 'a/b/c').and_raise(Aws::S3::Errors::NotFound.new(nil, 'Not Found'))
      expect(Uploader.check_existing_upload("a/b/c")).to eq({found: false})
    end

    it "should strip the leading slash" do
      expect(s3_client).to receive(:head_object).with(bucket: 'test-bucket', key: 'a/b/c').and_raise(Aws::S3::Errors::NotFound.new(nil, 'Not Found'))
      expect(Uploader.check_existing_upload("/a/b/c")).to eq({found: false})
    end

    it "should return the found record" do
      head = Aws::S3::Types::HeadObjectOutput.new(
        etag: '""',
        expiration: "expiry-date=\"#{7.days.from_now.iso8601}\""
      )
      expect(s3_client).to receive(:head_object).with(bucket: 'test-bucket', key: 'a/b/c').and_return(head)
      expect(Uploader.check_existing_upload("/a/b/c")).to eq({found: true, url: "https://example.com/a/b/c"})
    end

    it "should return expiration status" do
      head = Aws::S3::Types::HeadObjectOutput.new(
        etag: '""',
        expiration: "expiry-date=\"#{7.hours.from_now.iso8601}\""
      )
      expect(s3_client).to receive(:head_object).with(bucket: 'test-bucket', key: 'a/b/c').and_return(head)
      expect(Uploader.check_existing_upload("/a/b/c")).to eq({found: true, expired: true})
    end

    it "should return mismatch status" do
      head = Aws::S3::Types::HeadObjectOutput.new(
        etag: 'chksum2',
        expiration: "expiry-date=\"#{7.days.from_now.iso8601}\""
      )
      expect(s3_client).to receive(:head_object).with(bucket: 'test-bucket', key: 'a/b/c').and_return(head)
      expect(Uploader.check_existing_upload("/a/b/c", "chksum")).to eq({found: true, mismatch: true})
    end

    it "should return the found record if checksum matches" do
      head = Aws::S3::Types::HeadObjectOutput.new(
        etag: 'chksum',
        expiration: "expiry-date=\"#{7.days.from_now.iso8601}\""
      )
      expect(s3_client).to receive(:head_object).with(bucket: 'test-bucket', key: 'a/b/c').and_return(head)
      expect(Uploader.check_existing_upload("/a/b/c", "chksum")).to eq({found: true, url: "https://example.com/a/b/c"})
    end

    it "should return found false when S3 raises a service error (e.g. access denied)" do
      err = Aws::S3::Errors::AccessDenied.new(nil, 'Access Denied')
      expect(s3_client).to receive(:head_object).with(bucket: 'test-bucket', key: 'a/b/c').and_raise(err)
      expect(Rails.logger).to receive(:warn).with(/Uploader\.check_existing_upload Aws::S3::Errors::ServiceError/)
      expect(Uploader.check_existing_upload("/a/b/c")).to eq({found: false})
    end

    it "should return found false when bucket_name is blank" do
      allow(Uploader).to receive(:remote_upload_config).and_return(upload_config.merge(bucket_name: nil))
      expect(Aws::S3::Client).not_to receive(:new)
      expect(Uploader.check_existing_upload("/a/b/c")).to eq({found: false})
    end
  end  

  describe "remote_upload_params" do
    let(:upload_config) do
      {
        upload_url: 'https://test-bucket.s3.amazonaws.com/',
        access_key: 'test_key',
        secret: 'test_secret',
        bucket_name: 'test-bucket',
        static_bucket_name: 'static-bucket'
      }
    end

    before do
      Uploader.instance_variable_set('@remote_upload_config', nil)
      allow(Uploader).to receive(:remote_upload_config).and_return(upload_config)
      # spec_helper stubs remote_upload_params whenever AWS_SECRET is blank (as in CI); these
      # examples test the real method
      allow(Uploader).to receive(:remote_upload_params).and_call_original
    end

    it "should generate a SigV4-signed upload policy (Aws::S3::PresignedPost)" do
      res = Uploader.remote_upload_params("downloads/file.png", "image/png")
      # upload_url stays the canonical global-style endpoint -- every consumer that
      # builds/matches a final object URL (valid_import_bundle_url?, removable_remote_url?,
      # fronted_url, remote_remove, etc) depends on this exact form.
      expect(res[:upload_url]).to eq(upload_config[:upload_url])
      # post_url is the actual SigV4 POST target: the bucket's real regional endpoint,
      # since the presigned policy's credential scope is bound to that region.
      expect(res[:post_url]).to match(%r{\Ahttps://test-bucket\.s3[.\-][\w-]*\.amazonaws\.com/\z})
      expect(res[:upload_params]).not_to eq(nil)
      expect(res[:upload_params]['AWSAccessKeyId']).to eq(nil)
      expect(res[:upload_params]['signature']).to eq(nil)
      expect(res[:upload_params]['Content-Type']).to eq('image/png')
      expect(res[:upload_params]['key']).to eq('downloads/file.png')
      expect(res[:upload_params]['policy']).not_to eq(nil)
      expect(res[:upload_params]['x-amz-algorithm']).to eq('AWS4-HMAC-SHA256')
      expect(res[:upload_params]['x-amz-credential']).to start_with('test_key/')
      expect(res[:upload_params]['x-amz-signature']).not_to eq(nil)
      expect(res[:upload_params]['success_action_status']).to eq('200')
    end

    # Pins BOTH suppressors named in the description. The UPLOADS_S3_NO_ACL half was
    # previously unexercised, and worse, the example read the AMBIENT env: a developer
    # with UPLOADS_S3_NO_ACL=1 in their own .env (which .env.op.template now recommends,
    # because the dev bucket has ACLs disabled) saw this spec fail locally while CI —
    # where the var is unset — stayed green. Set the var explicitly per branch and
    # restore it, so the example asserts behavior rather than the machine it runs on.
    it "should include acl unless private_upload or UPLOADS_S3_NO_ACL is set" do
      prior = ENV['UPLOADS_S3_NO_ACL']
      begin
        ENV.delete('UPLOADS_S3_NO_ACL')

        res = Uploader.remote_upload_params("downloads/file.png", "image/png")
        expect(res[:upload_params]['acl']).to eq('public-read')

        res = Uploader.remote_upload_params("downloads/file.png", "image/png", private_upload: true)
        expect(res[:upload_params]['acl']).to eq(nil)

        # ACL-disabled bucket (Object Ownership = "Bucket owner enforced"): sending an
        # acl at all makes S3 reject the upload with AccessControlListNotSupported.
        ENV['UPLOADS_S3_NO_ACL'] = '1'
        res = Uploader.remote_upload_params("downloads/file.png", "image/png")
        expect(res[:upload_params]['acl']).to eq(nil)
      ensure
        prior.nil? ? ENV.delete('UPLOADS_S3_NO_ACL') : ENV['UPLOADS_S3_NO_ACL'] = prior
      end
    end

    # A picture's final copy asks S3 to store a one-year Cache-Control (Uploadable#remote_upload_params decides
    # which write is final). The policy must carry the same condition, or S3 refuses the field.
    it "adds a one-year immutable Cache-Control only when asked" do
      res = Uploader.remote_upload_params("images/1/2/1_2-abc.png", "image/png", immutable: true)
      expect(res[:upload_params]['Cache-Control']).to eq('public, max-age=31536000, immutable')
      policy = JSON.parse(Base64.decode64(res[:upload_params]['policy']))
      expect(policy['conditions']).to include({'Cache-Control' => 'public, max-age=31536000, immutable'})

      res = Uploader.remote_upload_params("downloads/file.zip", "application/zip")
      expect(res[:upload_params]['Cache-Control']).to eq(nil)
      expect(Base64.decode64(res[:upload_params]['policy'])).not_to include('Cache-Control')

      res = Uploader.remote_upload_params("beta_feedback_recordings/a.webm", "audio/webm", private_upload: true)
      expect(res[:upload_params]['Cache-Control']).to eq(nil)
    end
  end

  describe "remote_upload_config" do
    it "should return data from environment variables" do
      Uploader.instance_variable_set('@remote_upload_config', nil)
      expect(Uploader.remote_upload_config).to eq({
        :upload_url => "https://#{ENV['UPLOADS_S3_BUCKET'].to_s.strip}.s3.amazonaws.com/",
        :access_key => Uploader.aws_access_key,
        :secret => Uploader.aws_secret_key,
        :bucket_name => ENV['UPLOADS_S3_BUCKET'].to_s.strip,
        :static_bucket_name => ENV['STATIC_S3_BUCKET'].to_s.strip
      })
    end
  end
  
  describe "signed_download_url" do
    let(:static_bucket) { 'spec-static-bucket' }
    let(:remote_config) do
      {
        upload_url: 'https://spec-uploads.s3.amazonaws.com/',
        access_key: 'test_key',
        secret: 'test_secret',
        bucket_name: 'spec-uploads',
        static_bucket_name: static_bucket
      }
    end
    let(:s3_client) { instance_double(Aws::S3::Client) }
    let(:presigner) { instance_double(Aws::S3::Presigner) }

    before do
      @orig_static_s3_bucket = ENV['STATIC_S3_BUCKET']
      ENV['STATIC_S3_BUCKET'] = static_bucket
      Uploader.instance_variable_set('@remote_upload_config', nil)
      allow(Uploader).to receive(:remote_upload_config).and_return(remote_config)
      allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
      allow(Aws::S3::Presigner).to receive(:new).with(client: s3_client).and_return(presigner)
    end

    after do
      if @orig_static_s3_bucket.nil?
        ENV.delete('STATIC_S3_BUCKET')
      else
        ENV['STATIC_S3_BUCKET'] = @orig_static_s3_bucket
      end
    end

    it "should return a signed url if the object is found" do
      expect(s3_client).to receive(:head_object).with(bucket: static_bucket, key: 'asdf').and_return(Aws::S3::Types::HeadObjectOutput.new)
      expect(presigner).to receive(:presigned_url).with(
        :get_object,
        hash_including(bucket: static_bucket, key: 'asdf', expires_in: Uploader::S3_EXPIRATION_TIME)
      ).and_return('asdfjkl')
      expect(Uploader.signed_download_url("asdf")).to eq("asdfjkl")
    end

    it "should return nil if an object is not found" do
      expect(s3_client).to receive(:head_object).and_raise(Aws::S3::Errors::NotFound.new(nil, 'Not Found'))
      expect(Uploader.signed_download_url("asdf")).to eq(nil)
    end

    it "should return nil if head_object raises a service error" do
      expect(s3_client).to receive(:head_object).and_raise(Aws::S3::Errors::NoSuchBucket.new(nil, 'no bucket'))
      expect(Uploader.signed_download_url("asdf")).to eq(nil)
    end

    it "should filter out the bucket host and protocol" do
      expect(s3_client).to receive(:head_object).with(bucket: static_bucket, key: 'asdf').and_return(Aws::S3::Types::HeadObjectOutput.new).exactly(3).times
      expect(presigner).to receive(:presigned_url).exactly(3).times.and_return('asdfjkl')
      expect(Uploader.signed_download_url("asdf")).to eq("asdfjkl")
      expect(Uploader.signed_download_url("https://#{static_bucket}.s3.amazonaws.com/asdf")).to eq("asdfjkl")
      expect(Uploader.signed_download_url("https://s3.amazonaws.com/#{static_bucket}/asdf")).to eq("asdfjkl")
    end
  end

  describe "signed_internal_url" do
    let(:uploads_bucket) { 'spec-uploads' }
    let(:remote_config) do
      {
        upload_url: 'https://spec-uploads.s3.amazonaws.com/',
        access_key: 'test_key',
        secret: 'test_secret',
        bucket_name: uploads_bucket
      }
    end
    let(:s3_client) { instance_double(Aws::S3::Client) }
    let(:presigner) { instance_double(Aws::S3::Presigner) }

    before do
      @orig_uploads_s3_bucket = ENV['UPLOADS_S3_BUCKET']
      ENV['UPLOADS_S3_BUCKET'] = uploads_bucket
      allow(Uploader).to receive(:remote_upload_config).and_return(remote_config)
      allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
      allow(Aws::S3::Presigner).to receive(:new).with(client: s3_client).and_return(presigner)
    end

    after do
      if @orig_uploads_s3_bucket.nil?
        ENV.delete('UPLOADS_S3_BUCKET')
      else
        ENV['UPLOADS_S3_BUCKET'] = @orig_uploads_s3_bucket
      end
    end

    it "should presign virtual-hosted and path-style uploads-bucket urls without a head_object check" do
      expect(s3_client).to_not receive(:head_object)
      expect(presigner).to receive(:presigned_url).exactly(2).times.with(
        :get_object,
        hash_including(bucket: uploads_bucket, key: 'extras/foo.json')
      ).and_return('signed-url')
      expect(Uploader.signed_internal_url("https://#{uploads_bucket}.s3.amazonaws.com/extras/foo.json")).to eq('signed-url')
      expect(Uploader.signed_internal_url("https://s3.amazonaws.com/#{uploads_bucket}/extras/foo.json")).to eq('signed-url')
    end

    it "should keep the leading slash for legacy version-0 extra_data double-slash urls" do
      expect(s3_client).to_not receive(:head_object)
      expect(presigner).to receive(:presigned_url).with(
        :get_object,
        hash_including(bucket: uploads_bucket, key: '/extras0/LogSession/1_1/nonce/data-x.json')
      ).and_return('signed-url')
      expect(Uploader.signed_internal_url("https://#{uploads_bucket}.s3.amazonaws.com//extras0/LogSession/1_1/nonce/data-x.json")).to eq('signed-url')
    end

    it "should pass through a bare bucket url with no key" do
      expect(Aws::S3::Presigner).to_not receive(:new)
      url = "https://#{uploads_bucket}.s3.amazonaws.com/"
      expect(Uploader.signed_internal_url(url)).to eq(url)
    end

    it "should pass through non-bucket urls untouched" do
      expect(Aws::S3::Presigner).to_not receive(:new)
      expect(Uploader.signed_internal_url("https://example.com/pic.png")).to eq("https://example.com/pic.png")
      expect(Uploader.signed_internal_url("https://cdn.example.com/extras/foo.json")).to eq("https://cdn.example.com/extras/foo.json")
      expect(Uploader.signed_internal_url(nil)).to eq(nil)
    end

    it "should return the original url when credentials are missing or signing fails" do
      allow(Uploader).to receive(:remote_upload_config).and_return({})
      url = "https://#{uploads_bucket}.s3.amazonaws.com/extras/foo.json"
      expect(Uploader.signed_internal_url(url)).to eq(url)
    end

    it "should return the original url when presigning raises unexpectedly" do
      allow(presigner).to receive(:presigned_url).and_raise(Aws::Errors::MissingRegionError.new(nil, 'missing region'))
      url = "https://#{uploads_bucket}.s3.amazonaws.com/extras/foo.json"
      expect { Uploader.signed_internal_url(url) }.to_not raise_error
      expect(Uploader.signed_internal_url(url)).to eq(url)
    end
  end

  describe "valid_remote_url?" do
    it "should return true only for known URLs" do
      uploads_bucket = ENV['UPLOADS_S3_BUCKET'] || 'lingolinq-dev-uploads'
      orig_uploads = ENV['UPLOADS_S3_BUCKET']
      orig_opensymbols = ENV['OPENSYMBOLS_S3_BUCKET']
      ENV['UPLOADS_S3_BUCKET'] = uploads_bucket
      ENV['OPENSYMBOLS_S3_BUCKET'] = ENV['OPENSYMBOLS_S3_BUCKET'] || 'opensymbols'
      begin
        opensymbols_bucket = ENV['OPENSYMBOLS_S3_BUCKET']
        expect(Uploader.valid_remote_url?("https://#{uploads_bucket}.s3.amazonaws.com/bacon")).to eq(true)
        expect(Uploader.valid_remote_url?("http://#{uploads_bucket}.s3.amazonaws.com/bacon")).to eq(false)
        expect(Uploader.valid_remote_url?("https://#{uploads_bucket}.s3.amazonaws.com/bacon/downloads/maple.zip")).to eq(true)
        expect(Uploader.valid_remote_url?("https://#{opensymbols_bucket}.s3.amazonaws.com/hat.png")).to eq(true)
        expect(Uploader.valid_remote_url?("http://#{opensymbols_bucket}.s3.amazonaws.com/hat.png")).to eq(false)
        expect(Uploader.valid_remote_url?("https://#{opensymbols_bucket}.s3.amazonaws.com2/hat.png")).to eq(false)
        expect(Uploader.valid_remote_url?("https://images.com/cow.png")).to eq(false)
      ensure
        ENV['UPLOADS_S3_BUCKET'] = orig_uploads
        ENV['OPENSYMBOLS_S3_BUCKET'] = orig_opensymbols
      end
    end
  end

  describe "valid_import_upload_url?" do
    def with_upload_env(bucket, cdn)
      orig_uploads = ENV['UPLOADS_S3_BUCKET']
      orig_cdn = ENV['UPLOADS_S3_CDN']
      ENV['UPLOADS_S3_BUCKET'] = bucket
      cdn ? ENV['UPLOADS_S3_CDN'] = cdn : ENV.delete('UPLOADS_S3_CDN')
      yield
    ensure
      ENV['UPLOADS_S3_BUCKET'] = orig_uploads
      orig_cdn.nil? ? ENV.delete('UPLOADS_S3_CDN') : ENV['UPLOADS_S3_CDN'] = orig_cdn
    end

    it "accepts only this user's own board or sound import upload" do
      bucket = 'lingolinq-dev-uploads'
      gid = '1_42'
      host = "https://#{bucket}.s3.amazonaws.com"
      with_upload_env(bucket, 'https://cdn.example.com') do
        {
          "#{host}/imports/boards/#{gid}/upload-abc123.obf" => true,
          "#{host}/imports/boards/#{gid}/upload-abc123.obz" => true,
          "https://s3.amazonaws.com/#{bucket}/imports/boards/#{gid}/upload-abc123.obz" => true,
          "https://cdn.example.com/imports/boards/#{gid}/upload-abc123.obz" => true,
          "#{host}/imports/boards/1_4/upload-abc123.obz" => false,
          "#{host}/imports/boards/1_420/upload-abc123.obz" => false,
          "#{host}/imports/boards/#{gid}/upload-abc123.obz?x=1" => false,
          "#{host}/imports/boards/#{gid}/upload-abc123.obz#x" => false,
          "#{host}/imports/boards/#{gid}/upload-../x.obz" => false,
          "#{host}/imports/boards/#{gid}/upload-a%2Fb.obz" => false,
          "#{host}/imports/boards/#{gid}/upload-abc123.zip" => false,
          "#{host}/imports/boards/#{gid}/bundle-abc123.json" => false,
          "http://#{bucket}.s3.amazonaws.com/imports/boards/#{gid}/upload-abc123.obz" => false,
          "https://#{bucket}.s3.amazonaws.com.evil.com/imports/boards/#{gid}/upload-abc123.obz" => false,
          "https://evil.com/imports/boards/#{gid}/upload-abc123.obz" => false,
          "https://cdn.example.com.evil.com/imports/boards/#{gid}/upload-abc123.obz" => false
        }.each do |url, ok|
          expect(Uploader.valid_import_upload_url?(url, gid, :boards)).to eq(ok), url
        end
        expect(Uploader.valid_import_upload_url?("#{host}/imports/sounds/#{gid}/upload-abc123.zip", gid, :sounds)).to eq(true)
        expect(Uploader.valid_import_upload_url?("#{host}/imports/sounds/#{gid}/upload-abc123.obz", gid, :sounds)).to eq(false)
        expect(Uploader.valid_import_upload_url?("#{host}/imports/boards/#{gid}/upload-abc123.obz", gid, :logs)).to eq(false)
        expect(Uploader.valid_import_upload_url?("#{host}/imports/boards/#{gid}/upload-abc123.obz", nil, :boards)).to eq(false)
      end
    end

    it "accepts only this user's own log import upload" do
      bucket = 'lingolinq-dev-uploads'
      gid = '1_42'
      host = "https://#{bucket}.s3.amazonaws.com"
      with_upload_env(bucket, nil) do
        expect(Uploader.valid_import_upload_url?("#{host}/imports/logs/#{gid}/upload-abc123.txt", gid, :logs)).to eq(true)
        expect(Uploader.valid_import_upload_url?("#{host}/imports/logs/1_4/upload-abc123.txt", gid, :logs)).to eq(false)
        expect(Uploader.valid_import_upload_url?("#{host}/imports/logs/#{gid}/upload-abc123.obz", gid, :logs)).to eq(false)
        expect(Uploader.valid_import_upload_url?("#{host}/imports/boards/#{gid}/upload-abc123.txt", gid, :logs)).to eq(false)
        expect(Uploader.valid_import_upload_url?("https://evil.com/imports/logs/#{gid}/upload-abc123.txt", gid, :logs)).to eq(false)
      end
    end
  end

  describe "valid_import_bundle_url?" do
    it "allows only HTTPS bundle uploads under imports/boards/{global_id}/" do
      uploads_bucket = ENV['UPLOADS_S3_BUCKET'] || 'lingolinq-dev-uploads'
      orig_uploads = ENV['UPLOADS_S3_BUCKET']
      orig_cdn = ENV['UPLOADS_S3_CDN']
      ENV['UPLOADS_S3_BUCKET'] = uploads_bucket
      ENV.delete('UPLOADS_S3_CDN')
      gid = '1_42'
      good = "https://#{uploads_bucket}.s3.amazonaws.com/imports/boards/#{gid}/bundle-abc123.json"
      begin
        expect(Uploader.valid_import_bundle_url?(good, gid)).to eq(true)
        expect(Uploader.valid_import_bundle_url?(good, '1_99')).to eq(false)
        expect(Uploader.valid_import_bundle_url?("https://#{uploads_bucket}.s3.amazonaws.com/imports/boards/#{gid}/upload-abc.json", gid)).to eq(false)
        expect(Uploader.valid_import_bundle_url?("https://evil.com/imports/boards/#{gid}/bundle-abc.json", gid)).to eq(false)
        expect(Uploader.valid_import_bundle_url?("http://#{uploads_bucket}.s3.amazonaws.com/imports/boards/#{gid}/bundle-abc.json", gid)).to eq(false)
      ensure
        ENV['UPLOADS_S3_BUCKET'] = orig_uploads
        if orig_cdn.nil?
          ENV.delete('UPLOADS_S3_CDN')
        else
          ENV['UPLOADS_S3_CDN'] = orig_cdn
        end
      end
    end

    it "accepts CDN-fronted bundle upload URLs" do
      uploads_bucket = 'lingolinq-dev-uploads'
      cdn = 'https://cdn.example.com'
      orig_uploads = ENV['UPLOADS_S3_BUCKET']
      orig_cdn = ENV['UPLOADS_S3_CDN']
      ENV['UPLOADS_S3_BUCKET'] = uploads_bucket
      ENV['UPLOADS_S3_CDN'] = cdn
      gid = '1_42'
      url = "#{cdn}/imports/boards/#{gid}/bundle-abc123.json"
      begin
        expect(Uploader.valid_import_bundle_url?(url, gid)).to eq(true)
      ensure
        ENV['UPLOADS_S3_BUCKET'] = orig_uploads
        if orig_cdn.nil?
          ENV.delete('UPLOADS_S3_CDN')
        else
          ENV['UPLOADS_S3_CDN'] = orig_cdn
        end
      end
    end
  end  

  describe "remote_remove" do
    let(:uploads_bucket) { 'spec-uploads-for-remote-remove' }
    let(:remote_config) do
      {
        upload_url: "https://#{uploads_bucket}.s3.amazonaws.com/",
        access_key: 'test_key',
        secret: 'test_secret',
        bucket_name: uploads_bucket,
        static_bucket_name: 'spec-static'
      }
    end

    before do
      @orig_uploads_bucket = ENV['UPLOADS_S3_BUCKET']
      @orig_uploads_cdn = ENV['UPLOADS_S3_CDN']
      ENV['UPLOADS_S3_BUCKET'] = uploads_bucket
      ENV.delete('UPLOADS_S3_CDN')
      Uploader.instance_variable_set('@remote_upload_config', nil)
      allow(Uploader).to receive(:remote_upload_config).and_return(remote_config)
    end

    after do
      if @orig_uploads_bucket.nil?
        ENV.delete('UPLOADS_S3_BUCKET')
      else
        ENV['UPLOADS_S3_BUCKET'] = @orig_uploads_bucket
      end
      if @orig_uploads_cdn.nil?
        ENV.delete('UPLOADS_S3_CDN')
      else
        ENV['UPLOADS_S3_CDN'] = @orig_uploads_cdn
      end
    end

    it "should raise error on unexpected path" do
      expect{ Uploader.remote_remove("https://www.google.com/bacon") }.to raise_error("scary delete, not a path I'm comfortable deleting: https://www.google.com/bacon")
      expect{ Uploader.remote_remove("https://#{uploads_bucket}.s3.amazonaws.com/images/abcdefg/asdf/asdfasdf.asdf") }.to raise_error("scary delete, not a path I'm comfortable deleting: images/abcdefg/asdf/asdfasdf.asdf")
    end

    it "should remove the object if found" do
      s3_client = instance_double(Aws::S3::Client)
      expect(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:head_object).with(
        bucket: uploads_bucket,
        key: 'images/abcdefg/asdf-asdf.asdf'
      ).and_return(Aws::S3::Types::HeadObjectOutput.new)
      expect(s3_client).to receive(:delete_object).with(
        bucket: uploads_bucket,
        key: 'images/abcdefg/asdf-asdf.asdf'
      ).and_return(true)
      res = Uploader.remote_remove("https://#{uploads_bucket}.s3.amazonaws.com/images/abcdefg/asdf-asdf.asdf")
      expect(res).to eq(true)
    end

    it "should not error if the object is not found" do
      s3_client = instance_double(Aws::S3::Client)
      expect(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:head_object).and_raise(Aws::S3::Errors::NotFound.new(nil, 'Not Found'))
      expect(s3_client).not_to receive(:delete_object)
      res = Uploader.remote_remove("https://#{uploads_bucket}.s3.amazonaws.com/images/abcdefg/asdf-asdf.asdf")
      expect(res).to eq(nil)
    end

    it "should remove with a nil checksum" do
      s3_client = instance_double(Aws::S3::Client)
      expect(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:head_object).and_return(Aws::S3::Types::HeadObjectOutput.new)
      expect(s3_client).to receive(:delete_object).and_return(true)
      res = Uploader.remote_remove("https://#{uploads_bucket}.s3.amazonaws.com/images/abcdefg/asdf-asdf.asdf")
      expect(res).to eq(true)
    end

    it "should not remove with a mismatched checksum" do
      s3_client = instance_double(Aws::S3::Client)
      expect(Aws::S3::Client).to receive(:new).and_return(s3_client)
      head = Aws::S3::Types::HeadObjectOutput.new(
        etag: 'remote_checksum',
        expiration: "expiry-date=\"#{7.days.from_now.iso8601}\""
      )
      expect(s3_client).to receive(:head_object).and_return(head)
      expect(s3_client).not_to receive(:delete_object)
      res = Uploader.remote_remove("https://#{uploads_bucket}.s3.amazonaws.com/images/abcdefg/asdf-asdf.asdf", "bad_chksum")
      expect(res).to eq(false)
    end

    it "should not remove if checksum is passed and object is not found" do
      s3_client = instance_double(Aws::S3::Client)
      expect(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:head_object).and_raise(Aws::S3::Errors::NotFound.new(nil, 'Not Found'))
      expect(s3_client).not_to receive(:delete_object)
      res = Uploader.remote_remove("https://#{uploads_bucket}.s3.amazonaws.com/images/abcdefg/asdf-asdf.asdf", "bad_chksum")
      expect(res).to eq(false)
    end

    it "should remove a real Elastic Transcoder thumbnail key via the bounded thumbnail exception" do
      key = 'videos/1/2/3/1_5-abcdefv1723500000.mp4.00001.png'
      s3_client = instance_double(Aws::S3::Client)
      expect(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: key).and_return(Aws::S3::Types::HeadObjectOutput.new)
      expect(s3_client).to receive(:delete_object).with(bucket: uploads_bucket, key: key).and_return(true)
      res = Uploader.remote_remove("https://#{uploads_bucket}.s3.amazonaws.com/#{key}")
      expect(res).to eq(true)
    end

    it "should remove a MediaConvert 7-digit frame-capture thumbnail key via the same exception" do
      key = 'videos/1/2/3/1_5-abcdefv1723500000.mp4.0000001.jpg'
      s3_client = instance_double(Aws::S3::Client)
      expect(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: key).and_return(Aws::S3::Types::HeadObjectOutput.new)
      expect(s3_client).to receive(:delete_object).with(bucket: uploads_bucket, key: key).and_return(true)
      res = Uploader.remote_remove("https://#{uploads_bucket}.s3.amazonaws.com/#{key}")
      expect(res).to eq(true)
    end
  end

  # Standalone regex-level coverage for the narrow thumbnail exception, kept
  # separate from the full remote_remove integration test above so every
  # boundary case (right/wrong digit count, format, prefix, trailing junk) is
  # cheap to assert without stubbing S3 for each one.
  describe "transcoded_thumbnail_key?" do
    it "should accept the verified real Elastic Transcoder thumbnail shape" do
      expect(Uploader.transcoded_thumbnail_key?('videos/1/2/3/1_5-abcdefv1723500000.mp4.00001.png')).to eq(true)
    end

    it "should accept a jpg-format thumbnail" do
      expect(Uploader.transcoded_thumbnail_key?('videos/1/2/3/1_5-abcdefv1723500000.mp4.00001.jpg')).to eq(true)
    end

    it "should accept a later sequence number (00002) if a preset ever produces more than one thumbnail" do
      expect(Uploader.transcoded_thumbnail_key?('videos/1/2/3/1_5-abcdefv1723500000.mp4.00002.png')).to eq(true)
    end

    it "should accept a MediaConvert 7-digit frame-capture counter" do
      expect(Uploader.transcoded_thumbnail_key?('videos/1/2/3/1_5-abcdefv1723500000.mp4.0000001.jpg')).to eq(true)
    end

    it "should reject a four-digit counter" do
      expect(Uploader.transcoded_thumbnail_key?('videos/1/2/3/1_5-abcdefv1723500000.mp4.0001.png')).to eq(false)
    end

    it "should reject a six-digit counter" do
      expect(Uploader.transcoded_thumbnail_key?('videos/1/2/3/1_5-abcdefv1723500000.mp4.000012.png')).to eq(false)
    end

    it "should reject a key missing the video container extension" do
      expect(Uploader.transcoded_thumbnail_key?('videos/1/2/3/1_5-abcdefv1723500000.00001.png')).to eq(false)
    end

    it "should reject a thumbnail format the transcoder path does not produce" do
      expect(Uploader.transcoded_thumbnail_key?('videos/1/2/3/1_5-abcdefv1723500000.mp4.00001.gif')).to eq(false)
    end

    it "should reject an arbitrary double-extension file that isn't a thumbnail" do
      expect(Uploader.transcoded_thumbnail_key?('sounds/1/2/3/1_5-abcdef.tar.gz')).to eq(false)
    end

    it "should reject a suffix trailing the thumbnail extension" do
      expect(Uploader.transcoded_thumbnail_key?('videos/1/2/3/1_5-abcdefv1723500000.mp4.00001.png.bak')).to eq(false)
    end

    it "should reject a key outside the 'videos/' prefix UserVideo actually uses" do
      expect(Uploader.transcoded_thumbnail_key?('sounds/1/2/3/1_5-abcdefv1723500000.mp4.00001.png')).to eq(false)
    end

    it "should reject a real (non-thumbnail) primary media key" do
      expect(Uploader.transcoded_thumbnail_key?('videos/1/2/3/1_5-abcdefv1723500000.mp4')).to eq(false)
    end

    it "should reject nil" do
      expect(Uploader.transcoded_thumbnail_key?(nil)).to eq(false)
    end
  end

  describe "list_remote_keys_with_prefix" do
    let(:uploads_bucket) { 'spec-uploads-for-list' }

    before do
      Uploader.instance_variable_set('@remote_upload_config', nil)
      allow(Uploader).to receive(:remote_upload_config).and_return({
        access_key: 'test_key', secret: 'test_secret', bucket_name: uploads_bucket, static_bucket_name: 'spec-static'
      })
    end

    it "should return the keys found under the prefix" do
      s3_client = instance_double(Aws::S3::Client)
      expect(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:list_objects_v2).with(bucket: uploads_bucket, prefix: 'videos/1/2/3/x.mp4.', max_keys: 1000, continuation_token: nil).and_return(
        Aws::S3::Types::ListObjectsV2Output.new(contents: [
          Aws::S3::Types::Object.new(key: 'videos/1/2/3/x.mp4.00001.png'),
          Aws::S3::Types::Object.new(key: 'videos/1/2/3/x.mp4.00002.png')
        ])
      )
      expect(Uploader.list_remote_keys_with_prefix('videos/1/2/3/x.mp4.')).to eq([
        'videos/1/2/3/x.mp4.00001.png', 'videos/1/2/3/x.mp4.00002.png'
      ])
    end

    it "should page through a truncated result set until every key is collected" do
      s3_client = instance_double(Aws::S3::Client)
      allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:list_objects_v2).with(bucket: uploads_bucket, prefix: 'videos/1/2/3/x.mp4.', max_keys: 1000, continuation_token: nil).and_return(
        Aws::S3::Types::ListObjectsV2Output.new(
          contents: [Aws::S3::Types::Object.new(key: 'videos/1/2/3/x.mp4.00001.png')],
          is_truncated: true,
          next_continuation_token: 'page2token'
        )
      )
      expect(s3_client).to receive(:list_objects_v2).with(bucket: uploads_bucket, prefix: 'videos/1/2/3/x.mp4.', max_keys: 1000, continuation_token: 'page2token').and_return(
        Aws::S3::Types::ListObjectsV2Output.new(
          contents: [Aws::S3::Types::Object.new(key: 'videos/1/2/3/x.mp4.00002.png')],
          is_truncated: false
        )
      )
      expect(Uploader.list_remote_keys_with_prefix('videos/1/2/3/x.mp4.')).to eq([
        'videos/1/2/3/x.mp4.00001.png', 'videos/1/2/3/x.mp4.00002.png'
      ])
    end

    it "should stop and log once overall_cap is reached, rather than paginating forever" do
      s3_client = instance_double(Aws::S3::Client)
      allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
      allow(s3_client).to receive(:list_objects_v2).and_return(
        Aws::S3::Types::ListObjectsV2Output.new(
          contents: [Aws::S3::Types::Object.new(key: 'videos/1/2/3/x.mp4.00001.png')],
          is_truncated: true,
          next_continuation_token: 'nexttoken'
        )
      )
      allow(Rails.logger).to receive(:error)
      res = Uploader.list_remote_keys_with_prefix('videos/1/2/3/x.mp4.', overall_cap: 2)
      expect(res.length).to eq(2)
      expect(Rails.logger).to have_received(:error).with(/overall_cap=2/)
    end

    it "should stop via max_pages even when Contents is empty and overall_cap could never trip" do
      # overall_cap only counts accumulated keys; a response that reports
      # is_truncated with an empty Contents page never advances that count,
      # so max_pages is the actual iteration-count backstop against an
      # infinite loop.
      s3_client = instance_double(Aws::S3::Client)
      allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
      allow(s3_client).to receive(:list_objects_v2).and_return(
        Aws::S3::Types::ListObjectsV2Output.new(contents: [], is_truncated: true, next_continuation_token: 'sametoken')
      )
      allow(Rails.logger).to receive(:error)
      res = Uploader.list_remote_keys_with_prefix('videos/1/2/3/x.mp4.', max_pages: 3)
      expect(res).to eq([])
      expect(s3_client).to have_received(:list_objects_v2).exactly(3).times
      expect(Rails.logger).to have_received(:error).with(/pages=3\/max_pages=3/)
    end

    it "should log when S3 reports truncated with no continuation_token" do
      s3_client = instance_double(Aws::S3::Client)
      allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
      allow(s3_client).to receive(:list_objects_v2).and_return(
        Aws::S3::Types::ListObjectsV2Output.new(
          contents: [Aws::S3::Types::Object.new(key: 'videos/1/2/3/x.mp4.00001.png')],
          is_truncated: true,
          next_continuation_token: nil
        )
      )
      allow(Rails.logger).to receive(:error)
      res = Uploader.list_remote_keys_with_prefix('videos/1/2/3/x.mp4.')
      expect(res).to eq(['videos/1/2/3/x.mp4.00001.png'])
      expect(Rails.logger).to have_received(:error).with(/truncated with no continuation_token/)
    end

    it "should return an empty array (not nil) when nothing is found" do
      s3_client = instance_double(Aws::S3::Client)
      expect(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:list_objects_v2).and_return(Aws::S3::Types::ListObjectsV2Output.new(contents: []))
      expect(Uploader.list_remote_keys_with_prefix('videos/1/2/3/x.mp4.')).to eq([])
    end

    it "should return nil (not an empty array) and log when S3 raises, e.g. ListBucket denied" do
      s3_client = instance_double(Aws::S3::Client)
      expect(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:list_objects_v2).and_raise(Aws::S3::Errors::AccessDenied.new(nil, 'denied'))
      allow(Rails.logger).to receive(:error)
      expect(Uploader.list_remote_keys_with_prefix('videos/1/2/3/x.mp4.')).to eq(nil)
      expect(Rails.logger).to have_received(:error).with(/list_remote_keys_with_prefix failed/)
    end

    it "should return nil without attempting a call when S3 isn't configured, and should warn (not error) so it isn't mistaken for a real failure" do
      allow(Uploader).to receive(:remote_upload_config).and_return({access_key: nil, secret: nil, bucket_name: nil})
      expect(Aws::S3::Client).to_not receive(:new)
      allow(Rails.logger).to receive(:warn)
      expect(Uploader.list_remote_keys_with_prefix('videos/1/2/3/x.mp4.')).to eq(nil)
      expect(Rails.logger).to have_received(:warn).with(/not configured/)
    end
  end

  describe "remote_remove_thumbnail_family" do
    let(:uploads_bucket) { 'spec-uploads-for-thumb-family' }

    before do
      Uploader.instance_variable_set('@remote_upload_config', nil)
      allow(Uploader).to receive(:remote_upload_config).and_return({
        access_key: 'test_key', secret: 'test_secret', bucket_name: uploads_bucket, static_bucket_name: 'spec-static'
      })
    end

    it "should delete every strictly-matching object found under the stem" do
      stem = 'videos/1/2/3/1_5-familyv1723500000.mp4'
      s3_client = instance_double(Aws::S3::Client)
      # remote_remove builds its own client per call (once for the list, once
      # per matched delete), so this must tolerate multiple constructions.
      allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:list_objects_v2).with(bucket: uploads_bucket, prefix: "#{stem}.", max_keys: 1000, continuation_token: nil).and_return(
        Aws::S3::Types::ListObjectsV2Output.new(contents: [
          Aws::S3::Types::Object.new(key: "#{stem}.00001.png"),
          Aws::S3::Types::Object.new(key: "#{stem}.00002.jpg")
        ])
      )
      expect(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: "#{stem}.00001.png").and_return(Aws::S3::Types::HeadObjectOutput.new)
      expect(s3_client).to receive(:delete_object).with(bucket: uploads_bucket, key: "#{stem}.00001.png").and_return(true)
      expect(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: "#{stem}.00002.jpg").and_return(Aws::S3::Types::HeadObjectOutput.new)
      expect(s3_client).to receive(:delete_object).with(bucket: uploads_bucket, key: "#{stem}.00002.jpg").and_return(true)
      Uploader.remote_remove_thumbnail_family(stem, 'UserVideo', '1_5')
    end

    it "should delete a MediaConvert 7-digit frame-capture key found under the stem" do
      stem = 'videos/1/2/3/1_5-mcfamilyv1723500000.mp4'
      s3_client = instance_double(Aws::S3::Client)
      allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:list_objects_v2).and_return(
        Aws::S3::Types::ListObjectsV2Output.new(contents: [
          Aws::S3::Types::Object.new(key: "#{stem}.0000001.jpg")
        ])
      )
      expect(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: "#{stem}.0000001.jpg").and_return(Aws::S3::Types::HeadObjectOutput.new)
      expect(s3_client).to receive(:delete_object).with(bucket: uploads_bucket, key: "#{stem}.0000001.jpg").and_return(true)
      Uploader.remote_remove_thumbnail_family(stem, 'UserVideo', '1_5')
    end

    it "should reject a returned key that doesn't strictly match this stem's grammar" do
      stem = 'videos/1/2/3/1_5-strictv1723500000.mp4'
      s3_client = instance_double(Aws::S3::Client)
      allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:list_objects_v2).and_return(
        Aws::S3::Types::ListObjectsV2Output.new(contents: [
          Aws::S3::Types::Object.new(key: "#{stem}.00001.png"),
          Aws::S3::Types::Object.new(key: "#{stem}extra-unrelated.00001.png"),
          Aws::S3::Types::Object.new(key: "#{stem}.0001.png"),
          Aws::S3::Types::Object.new(key: "#{stem}.00001.png.bak")
        ])
      )
      expect(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: "#{stem}.00001.png").and_return(Aws::S3::Types::HeadObjectOutput.new)
      expect(s3_client).to receive(:delete_object).with(bucket: uploads_bucket, key: "#{stem}.00001.png").and_return(true)
      expect(s3_client).to_not receive(:head_object).with(bucket: uploads_bucket, key: "#{stem}extra-unrelated.00001.png")
      Uploader.remote_remove_thumbnail_family(stem, 'UserVideo', '1_5')
    end

    it "should let a real, bounded fallback delete a genuine multi-thumbnail family when enumeration fails" do
      # Stubs only Aws::S3::Client (not Uploader.remote_remove itself), so the
      # real "scary delete" guard actually executes on every guessed key --
      # matching the higher-fidelity pattern used elsewhere in this file,
      # rather than a mock that would still pass if the guard regressed.
      # First call (the listing attempt) raises; every call after that is a
      # real remote_remove -> real S3 client, so this also proves the
      # fallback recovers a SECOND thumbnail via the bounded guess sequence,
      # not just the first, and stops once an index is empty in both formats.
      stem = 'videos/1/2/3/1_5-fallbackfamilyv1723500000.mp4'
      s3_client = instance_double(Aws::S3::Client)
      call_count = 0
      allow(Aws::S3::Client).to receive(:new) do
        call_count += 1
        raise Aws::S3::Errors::AccessDenied.new(nil, 'denied') if call_count == 1
        s3_client
      end
      allow(Rails.logger).to receive(:error)
      allow(Rails.logger).to receive(:info)
      allow(s3_client).to receive(:head_object).and_raise(Aws::S3::Errors::NotFound.new(nil, 'Not Found'))

      exists = ["#{stem}.00001.png", "#{stem}.00002.png"]
      exists.each do |key|
        allow(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: key).and_return(Aws::S3::Types::HeadObjectOutput.new)
        allow(s3_client).to receive(:delete_object).with(bucket: uploads_bucket, key: key).and_return(true)
      end
      missing = ["#{stem}.00001.jpg", "#{stem}.00002.jpg", "#{stem}.00003.png", "#{stem}.00003.jpg"]
      missing.each do |key|
        allow(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: key).and_raise(Aws::S3::Errors::NotFound.new(nil, 'Not Found'))
      end

      Uploader.remote_remove_thumbnail_family(stem, 'UserVideo', '1_5')

      exists.each { |key| expect(s3_client).to have_received(:delete_object).with(bucket: uploads_bucket, key: key) }
      # Bounded: stops after index 3 comes back empty in both formats, never
      # probes index 4 -- proves this isn't an unbounded guessing loop.
      expect(s3_client).to_not have_received(:head_object).with(bucket: uploads_bucket, key: "#{stem}.00004.png")
      expect(Rails.logger).to have_received(:info).with(/fallback.*deleted=2/)
    end

    it "should not raise when a fallback guessed delete itself errors, and should still try the next index" do
      # A genuine delete error (permission, network, throttling) is not proof
      # an index doesn't exist -- remote_remove already returns a clean nil
      # for a confirmed-absent object (head_object 404), so anything that
      # raises here is a real error. Stopping on it the same way as a clean
      # "not found" would silently truncate the guess sequence on a transient
      # blip; this proves index 2 is still attempted (and recovered) despite
      # index 1 erroring on both extensions.
      stem = 'videos/1/2/3/1_5-deniedfailv1723500000.mp4'
      s3_client = instance_double(Aws::S3::Client)
      call_count = 0
      allow(Aws::S3::Client).to receive(:new) do
        call_count += 1
        raise Aws::S3::Errors::AccessDenied.new(nil, 'denied') if call_count == 1
        s3_client
      end
      allow(Rails.logger).to receive(:error)
      allow(Rails.logger).to receive(:info)
      allow(s3_client).to receive(:head_object).and_raise(Aws::S3::Errors::NotFound.new(nil, 'Not Found'))

      errored = ["#{stem}.00001.png", "#{stem}.00001.jpg"]
      errored.each do |key|
        allow(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: key).and_raise(Aws::S3::Errors::ServiceUnavailable.new(nil, 'unavailable'))
      end
      allow(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: "#{stem}.00002.png").and_return(Aws::S3::Types::HeadObjectOutput.new)
      allow(s3_client).to receive(:delete_object).with(bucket: uploads_bucket, key: "#{stem}.00002.png").and_return(true)
      absent = ["#{stem}.00002.jpg", "#{stem}.00003.png", "#{stem}.00003.jpg"]
      absent.each do |key|
        allow(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: key).and_raise(Aws::S3::Errors::NotFound.new(nil, 'Not Found'))
      end

      expect { Uploader.remote_remove_thumbnail_family(stem, 'UserVideo', '1_5') }.to_not raise_error

      expect(s3_client).to have_received(:delete_object).with(bucket: uploads_bucket, key: "#{stem}.00002.png")
      expect(Rails.logger).to have_received(:error).with(/fallback delete failed/).twice
      expect(Rails.logger).to have_received(:info).with(/fallback.*deleted=1/)
      # Bounded: stops after index 3 comes back cleanly empty in both
      # formats (not the errored index 1), never probes index 4.
      expect(s3_client).to_not have_received(:head_object).with(bucket: uploads_bucket, key: "#{stem}.00004.png")
    end

    it "should log a positive success-path summary with matched/deleted counts" do
      stem = 'videos/1/2/3/1_5-summaryv1723500000.mp4'
      s3_client = instance_double(Aws::S3::Client)
      allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
      allow(s3_client).to receive(:list_objects_v2).and_return(
        Aws::S3::Types::ListObjectsV2Output.new(contents: [Aws::S3::Types::Object.new(key: "#{stem}.00001.png")])
      )
      allow(s3_client).to receive(:head_object).and_return(Aws::S3::Types::HeadObjectOutput.new)
      allow(s3_client).to receive(:delete_object).and_return(true)
      allow(Rails.logger).to receive(:info)
      Uploader.remote_remove_thumbnail_family(stem, 'UserVideo', '1_5')
      expect(Rails.logger).to have_received(:info).with(/matched=1 deleted=1/)
    end

    it "should log at info (not error) and attempt no delete when nothing matches" do
      s3_client = instance_double(Aws::S3::Client)
      expect(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:list_objects_v2).and_return(Aws::S3::Types::ListObjectsV2Output.new(contents: []))
      expect(s3_client).to_not receive(:delete_object)
      allow(Rails.logger).to receive(:info)
      Uploader.remote_remove_thumbnail_family('videos/1/2/3/x.mp4', 'UserVideo', '1_5')
      expect(Rails.logger).to have_received(:info).with(/found no matching objects/)
    end

    it "should not let one matching object's delete failure suppress an attempt at its sibling" do
      stem = 'videos/1/2/3/1_5-siblingv1723500000.mp4'
      s3_client = instance_double(Aws::S3::Client)
      allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:list_objects_v2).and_return(
        Aws::S3::Types::ListObjectsV2Output.new(contents: [
          Aws::S3::Types::Object.new(key: "#{stem}.00001.png"),
          Aws::S3::Types::Object.new(key: "#{stem}.00002.png")
        ])
      )
      expect(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: "#{stem}.00001.png").and_raise(Aws::S3::Errors::AccessDenied.new(nil, 'denied'))
      expect(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: "#{stem}.00002.png").and_return(Aws::S3::Types::HeadObjectOutput.new)
      expect(s3_client).to receive(:delete_object).with(bucket: uploads_bucket, key: "#{stem}.00002.png").and_return(true)
      allow(Rails.logger).to receive(:error)
      expect { Uploader.remote_remove_thumbnail_family(stem, 'UserVideo', '1_5') }.to_not raise_error
    end
  end

  describe 'remote_touch' do
    let(:bucket) { 'spec-uploads-for-remote-touch' }
    let(:key) { 'images/abcdefg/asdf-asdf.asdf' }
    let(:remote_config) do
      {
        upload_url: "https://#{bucket}.s3.amazonaws.com/",
        access_key: 'test_key',
        secret: 'test_secret',
        bucket_name: bucket,
        static_bucket_name: 'spec-static'
      }
    end

    before do
      Uploader.instance_variable_set('@remote_upload_config', nil)
      allow(Uploader).to receive(:remote_upload_config).and_return(remote_config)
    end

    it 'should copy the path to the same location' do
      s3_client = instance_double(Aws::S3::Client)
      expect(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:head_object).with(bucket: bucket, key: key).and_return(Aws::S3::Types::HeadObjectOutput.new)
      expect(s3_client).to receive(:copy_object) do |opts|
        expect(opts).to include(
          bucket: bucket,
          key: key,
          copy_source: "#{bucket}/#{key}",
          metadata_directive: 'COPY'
        )
        expect(opts[:acl]).to eq('public-read') unless ENV['UPLOADS_S3_NO_ACL'].to_s.match(/\A(1|true|yes)\z/i)
      end.and_return(true)
      expect(Uploader.remote_touch(key)).to eq(true)
    end

    it 'should return false on failed update' do
      s3_client = instance_double(Aws::S3::Client)
      expect(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:head_object).and_return(Aws::S3::Types::HeadObjectOutput.new)
      expect(s3_client).to receive(:copy_object).and_raise(StandardError.new('bacon'))
      expect(Uploader.remote_touch(key)).to eq(false)
    end

    it 'should return false on missing path' do
      s3_client = instance_double(Aws::S3::Client)
      expect(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:head_object).and_raise(Aws::S3::Errors::NotFound.new(nil, 'Not Found'))
      expect(Uploader.remote_touch(key)).to eq(false)
    end

    it 'should return true on success' do
      s3_client = instance_double(Aws::S3::Client)
      expect(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:head_object).and_return(Aws::S3::Types::HeadObjectOutput.new)
      expect(s3_client).to receive(:copy_object).with(
        hash_including(bucket: bucket, key: key, copy_source: "#{bucket}/#{key}")
      ).and_return(true)
      expect(Uploader.remote_touch(key)).to eq(true)
    end
  end
  
  describe 'find_images' do
    # Use v1 API so specs can mock Typhoeus.get with search_token
    before do
      allow(ENV).to receive(:[]).and_call_original
      allow(ENV).to receive(:[]).with('OPENSYMBOLS_SECRET').and_return(nil)
      allow(ENV).to receive(:[]).with('OPENSYMBOLS_TOKEN').and_return('test_token')
    end

    it 'should return nothing for unknown libraries' do
      expect(Typhoeus).to_not receive(:get)
      expect(Uploader.find_images('bacon', 'cool-pics', 'en', nil)).to eq(false)
      expect(Uploader.find_images('bacon', '', 'en', nil)).to eq(false)
      expect(Uploader.find_images('bacon', nil, 'en', nil)).to eq(false)
      expect(Uploader.find_images('bacon', '   ', 'en', nil)).to eq(false)
    end
    
    it 'should return nothing for empty queries' do
      expect(Typhoeus).to_not receive(:get)
      expect(Uploader.find_images(nil, 'arasaac', 'en', nil)).to eq(false)
      expect(Uploader.find_images('', 'arasaac', 'en', nil)).to eq(false)
      expect(Uploader.find_images('    ', 'arasaac', 'en', nil)).to eq(false)
    end
    
    it 'should make a remote request' do
      res = OpenStruct.new(body: [
      ].to_json)
      expect(Typhoeus).to receive(:get).with("https://www.opensymbols.org/api/v1/symbols/search?q=bacon+repo%3Aarasaac&search_token=#{ENV['OPENSYMBOLS_TOKEN']}", timeout: 5).and_return(res)
      images = Uploader.find_images('bacon', 'arasaac', 'en', nil)
      expect(images).to eq([])
    end

    it 'should pass the search token' do
      res = OpenStruct.new(body: [
      ].to_json)
      expect(Typhoeus).to receive(:get).with("https://www.opensymbols.org/api/v1/symbols/search?q=bacon+repo%3Aarasaac&search_token=#{ENV['OPENSYMBOLS_TOKEN']}", timeout: 5).and_return(res)
      images = Uploader.find_images('bacon', 'arasaac', 'en', nil)
      expect(images).to eq([])
    end

    it 'should allow searching all public images via opensymbols key' do
      res = OpenStruct.new(body: [
      ].to_json)
      expect(Typhoeus).to receive(:get).with("https://www.opensymbols.org/api/v1/symbols/search?q=bacon&search_token=#{ENV['OPENSYMBOLS_TOKEN']}", timeout: 5).and_return(res)
      images = Uploader.find_images('bacon', 'opensymbols', 'en', nil)
      expect(images).to eq([])
    end

    it 'should not allow searching for pcs and marking results as from a protected source if not authorized for the user' do
      res = OpenStruct.new(body: [
      ].to_json)
      u = User.create
      u.settings['extras_disabled'] = true
      u.save
      expect(Typhoeus).to receive(:get).with("https://www.opensymbols.org/api/v1/symbols/search?q=bacon+repo%3Apcs&search_token=#{ENV['OPENSYMBOLS_TOKEN']}", timeout: 5).and_return(res)
      images = Uploader.find_images('bacon', 'pcs', 'en', u)
      expect(images).to eq([])
    end

    it 'should allow searching for pcs and marking results as from a protected source' do
      res = OpenStruct.new(body: [
        {
          'image_url' => 'http://www.example.com/pic.png',
          'extension' => 'png',
          'width' => '200',
          'height' => '200',
          'id' => '123',
          'license' => 'public_domain',
          'license_url' => 'http://www.example.com/cc0',
          'source_url' => 'http://www.example.com/pics',
          'author' => 'bob',
          'author_url' => 'http://www.example.com/bob'
        }
      ].to_json)
      u = User.create
      User.purchase_extras({'premium_symbols' => true, 'user_id' => u.global_id})
      u.reload
      expect(Typhoeus).to receive(:get).with("https://www.opensymbols.org/api/v1/symbols/search?q=bacon+repo%3Apcs&search_token=#{ENV['OPENSYMBOLS_TOKEN']}:pcs", timeout: 5).and_return(res)
      images = Uploader.find_images('bacon', 'pcs', 'en', u)
      expect(images).to eq([{
        'url' => 'http://www.example.com/pic.png',
        'thumbnail_url' => 'http://www.example.com/pic.png',
        'content_type' => 'image/png',
        'width' => '200',
        'height' => '200',
        'external_id' => '123',
        'public' => true,
        'protected' => true,
        'protected_source' => 'pcs',
        'license' => {
          'type' => 'public_domain',
          'copyright_notice_url' => 'http://www.example.com/cc0',
          'source_url' => 'http://www.example.com/pics',
          'author_name' => 'bob',
          'author_url' => 'http://www.example.com/bob',
          'uneditable' => true
        }
      }])
    end

    it 'should not allow searching PCS if a superisee has access but not the user' do
      res = OpenStruct.new(body: [
      ].to_json)
      u = User.create
      u2 = User.create
      User.purchase_extras({'premium_symbols' => true, 'user_id' => u2.global_id})
      u.reload
      u2.reload

      u.settings['extras_disabled'] = true
      u.save
      expect(Typhoeus).to receive(:get).with("https://www.opensymbols.org/api/v1/symbols/search?q=bacon+repo%3Apcs&search_token=#{ENV['OPENSYMBOLS_TOKEN']}", timeout: 5).and_return(res)
      images = Uploader.find_images('bacon', 'pcs', 'en', u)
      expect(images).to eq([])
    end
    
    it 'should parse results' do
      res = OpenStruct.new(body: [
        {
          'image_url' => 'http://www.example.com/pic.png',
          'extension' => 'png',
          'width' => '200',
          'height' => '200',
          'id' => '123',
          'license' => 'public_domain',
          'license_url' => 'http://www.example.com/cc0',
          'source_url' => 'http://www.example.com/pics',
          'author' => 'bob',
          'author_url' => 'http://www.example.com/bob'
        }
      ].to_json)
      expect(Typhoeus).to receive(:get).with("https://www.opensymbols.org/api/v1/symbols/search?q=bacon+repo%3Aarasaac&search_token=#{ENV['OPENSYMBOLS_TOKEN']}", timeout: 5).and_return(res)
      images = Uploader.find_images('bacon', 'arasaac', 'en', nil)
      expect(images).to eq([{
        'url' => 'http://www.example.com/pic.png',
        'thumbnail_url' => 'http://www.example.com/pic.png',
        'content_type' => 'image/png',
        'width' => '200',
        'height' => '200',
        'external_id' => '123',
        'public' => true,
        'protected' => false,
        'protected_source' => nil,
        'license' => {
          'type' => 'public_domain',
          'copyright_notice_url' => 'http://www.example.com/cc0',
          'source_url' => 'http://www.example.com/pics',
          'author_name' => 'bob',
          'author_url' => 'http://www.example.com/bob',
          'uneditable' => true
        }
      }])
    end
    
    it 'should handle pixabay searches' do
      ENV['PIXABAY_KEY'] = 'pixkey'
      res = OpenStruct.new(body: {'hits' => [
        {
          'webformatURL' => 'http://www.example.com/pic.png',
          'webformatWidth' => 200,
          'webformatHeight' => 200,
          'id' => '123',
          'pageURL' => 'http://www.example.com/pics',
        }, {
          'webformatURL' => 'http://www.example.com/pic2.jpg',
          'webformatWidth' => 123,
          'webformatHeight' => 234,
          'id' => '1234',
          'pageURL' => 'http://www.example.com/pics2',
        }]}.to_json)
      expect(Typhoeus).to receive(:get).with('https://pixabay.com/api/?key=pixkey&q=bacon&image_type=vector&per_page=30&safesearch=true', timeout: 5).and_return(res)
      images = Uploader.find_images('bacon', 'pixabay_vectors', 'en', nil)
      expect(images).to eq([{
        'url' => 'http://www.example.com/pic.png',
        'thumbnail_url' => 'http://www.example.com/pic.png',
        'content_type' => 'image/png',
        'width' => 200,
        'height' => 200,
        'external_id' => '123',
        'public' => true,
        'license' => {
          'type' => 'public_domain',
          'copyright_notice_url' => 'https://creativecommons.org/publicdomain/zero/1.0/',
          'source_url' => 'http://www.example.com/pics',
          'author_name' => 'unknown',
          'author_url' => 'https://creativecommons.org/publicdomain/zero/1.0/',
          'uneditable' => true
        }
      }, {
        'url' => 'http://www.example.com/pic2.jpg',
        'thumbnail_url' => 'http://www.example.com/pic2.jpg',
        'content_type' => 'image/jpeg',
        'width' => 123,
        'height' => 234,
        'external_id' => '1234',
        'public' => true,
        'license' => {
          'type' => 'public_domain',
          'copyright_notice_url' => 'https://creativecommons.org/publicdomain/zero/1.0/',
          'source_url' => 'http://www.example.com/pics2',
          'author_name' => 'unknown',
          'author_url' => 'https://creativecommons.org/publicdomain/zero/1.0/',
          'uneditable' => true
        }
      }])
    end
    
    it "should handle lessonpix searches" do
      expect(Uploader).to receive(:lessonpix_credentials).with(nil).and_return(nil)
      expect(Uploader.find_images('bacon', 'lessonpix', 'en', nil)).to eq(false)
      
      u = User.create
      expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return({
        'username' => 'pocatello',
        'pid' => '99999',
        'token' => 'for_the_team'
      }).exactly(2).times
      expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=99999&username=pocatello&token=for_the_team&word=bacon&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new(body: 'Token Mismatch'))
      expect(Uploader.find_images('bacon', 'lessonpix', 'en', u)).to eq(false)

      expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=99999&username=pocatello&token=for_the_team&word=cheddar&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new(body: [
        {'iscategory' => 't'},
        {
          'image_id' => '2345',
          'title' => 'good pic'
        }
      ].to_json))
      expect(Uploader.find_images('cheddar', 'lessonpix', 'en', u)).to eq([
        {
          'url' => "#{JsonApi::Json.current_host}/api/v1/users/#{u.global_id}/protected_image/lessonpix/2345",
          'thumbnail_url' => "https://lessonpix.com/drawings/2345/100x100/2345.png",
          'content_type' => 'image/png',
          'name' => 'good pic',
          'width' => 300,
          'height' => 300,
          'external_id' => '2345',
          'public' => false,
          'protected' => true,
          'protected_source' => 'lessonpix',
          'license' => {
            'type' => 'private',
            'source_url' => "https://lessonpix.com/pictures/2345/good+pic",
            'author_name' => 'LessonPix',
            'author_url' => 'https://lessonpix.com',
            'uneditable' => true,
            'copyright_notice_url' => 'https://lessonpix.com/articles/11/28/LessonPix+Terms+and+Conditions'
          }
        }
      ])
    end

    it "should fall back to the alt_user for lessonpix searches if needed" do
      expect(Uploader).to receive(:lessonpix_credentials).with(nil).and_return(nil)
      expect(Uploader.find_images('bacon', 'lessonpix', 'en', nil)).to eq(false)
      
      u = User.create
      u2 = User.create
      expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return({
        'username' => 'pocatello',
        'pid' => '99999',
        'token' => 'for_the_team'
      }).exactly(1).times
      expect(Uploader).to receive(:lessonpix_credentials).with(u2).and_return({
        'username' => 'nimue',
        'pid' => '88888',
        'token' => 'i_got_wet'
      }).exactly(1).times

      expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=99999&username=pocatello&token=for_the_team&word=cheddar&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new(body: "Token Mismatch"))
      expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=88888&username=nimue&token=i_got_wet&word=cheddar&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new(body: [
        {'iscategory' => 't'},
        {
          'image_id' => '2345',
          'title' => 'good pic'
        }
      ].to_json))
      expect(Uploader.find_images('cheddar', 'lessonpix', 'en', u, u2)).to eq([
        {
          'url' => "#{JsonApi::Json.current_host}/api/v1/users/#{u2.global_id}/protected_image/lessonpix/2345",
          'thumbnail_url' => "https://lessonpix.com/drawings/2345/100x100/2345.png",
          'content_type' => 'image/png',
          'name' => 'good pic',
          'width' => 300,
          'height' => 300,
          'external_id' => '2345',
          'public' => false,
          'protected' => true,
          'protected_source' => 'lessonpix',
          'license' => {
            'type' => 'private',
            'source_url' => "https://lessonpix.com/pictures/2345/good+pic",
            'author_name' => 'LessonPix',
            'author_url' => 'https://lessonpix.com',
            'uneditable' => true,
            'copyright_notice_url' => 'https://lessonpix.com/articles/11/28/LessonPix+Terms+and+Conditions'
          }
        }
      ])
    end

    # Giphy failures previously reached `results['data'].each` with data nil and
    # raised NoMethodError -> 500. The commonest trigger is simply not having
    # GIPHY_KEY set (it is absent from .env.example), but a rate limit, an outage
    # or an HTML error page do the same thing.
    it "returns no results, and does not call giphy, when GIPHY_KEY is unset" do
      orig = ENV['GIPHY_KEY']
      ENV.delete('GIPHY_KEY')
      begin
        expect(Typhoeus).not_to receive(:get)
        expect(Uploader.find_images('bacon', 'giphy', 'en', nil)).to eq([])
      ensure
        ENV['GIPHY_KEY'] = orig if orig
      end
    end

    it "returns no results when giphy responds without a data array" do
      ENV['GIPHY_KEY'] = 'giphy'
      expect(Typhoeus).to receive(:get).and_return(OpenStruct.new({
        body: {meta: {status: 401, msg: 'Unauthorized'}}.to_json, code: 401, success?: false
      }))
      expect(Uploader.find_images('bacon', 'giphy', 'en', nil)).to eq([])
    end

    it "returns no results when giphy responds with a non-JSON body" do
      ENV['GIPHY_KEY'] = 'giphy'
      expect(Typhoeus).to receive(:get).and_return(OpenStruct.new({
        body: '<html>502 Bad Gateway</html>', code: 502, success?: false
      }))
      expect(Uploader.find_images('bacon', 'giphy', 'en', nil)).to eq([])
    end

    it "should handle giphy searches" do
      ENV['GIPHY_KEY'] = 'giphy'
      expect(Typhoeus).to receive(:get).with("https://api.giphy.com/v1/gifs/search?q=%23asl+bacon&api_key=giphy&lang=en&rating=pg13", {timeout: 5}).and_return(OpenStruct.new({
        body: {
          data: [
            {
              slug: 'signwithrobert',
              url: 'http://www.example.com/pic1',
              username: 'bob',
              user: {profile_url: 'http://www.example.com/bob'},
              images: {
                original: {url: 'http://www.example.com/pic1.gif', width: 100, height: 100},
                downsized_still: {url: 'http://www.example.com/pic1-small.gif'}
              }
            },
            {
              slug: 'asl-is-cool',
              url: 'http://www.example.com/pic2',
              username: 'sue',
              user: {profile_url: 'http://www.example.com/sue'},
              images: {
                original: {url: 'http://www.example.com/pic2.gif', width: 100, height: 100},
                downsized_still: {url: 'http://www.example.com/pic2-small.gif'}
              }
            },
            {
              slug: 'good-stuff',
              url: 'http://www.example.com/pic3',
              username: 'max',
              user: {profile_url: 'http://www.example.com/max'},
              images: {
                original: {url: 'http://www.example.com/pic3.gif', width: 100, height: 100},
                downsized_still: {url: 'http://www.example.com/pic3-small.gif'}
              }
            },
            {
              slug: 'signwithrobert',
              url: 'http://www.example.com/pic4',
              username: 'ren',
              user: {profile_url: 'http://www.example.com/ren'},
              images: {
                original: {url: 'http://www.example.com/pic4.gif', width: 100, height: 100},
                downsized_still: {url: 'http://www.example.com/pic4-small.gif'}
              }
            }
          ]
        }.to_json
      }))
      expect(Uploader.find_images('bacon', 'giphy_asl', 'en', nil)).to eq([
        {
          'url' => 'https://www.example.com/pic1.gif',
          'thumbnail_url' => 'https://www.example.com/pic1-small.gif',
          'content_type' => 'image/gif',
          'width' => 100,
          'height' => 100,
          'public' => false,
          'license' => {
            'type' => 'private',
            'copyright_notice_url' => 'https://giphy.com/terms',
            'source_url' => 'http://www.example.com/pic1',
            'author_name' => 'bob',
            'author_url' => 'http://www.example.com/bob',
            'uneditable' => true
          }
        },
        {
          'url' => 'https://www.example.com/pic2.gif',
          'thumbnail_url' => 'https://www.example.com/pic2-small.gif',
          'content_type' => 'image/gif',
          'width' => 100,
          'height' => 100,
          'public' => false,
          'license' => {
            'type' => 'private',
            'copyright_notice_url' => 'https://giphy.com/terms',
            'source_url' => 'http://www.example.com/pic2',
            'author_name' => 'sue',
            'author_url' => 'http://www.example.com/sue',
            'uneditable' => true
          }
        },
        {
          'url' => 'https://www.example.com/pic4.gif',
          'thumbnail_url' => 'https://www.example.com/pic4-small.gif',
          'content_type' => 'image/gif',
          'width' => 100,
          'height' => 100,
          'public' => false,
          'license' => {
            'type' => 'private',
            'copyright_notice_url' => 'https://giphy.com/terms',
            'source_url' => 'http://www.example.com/pic4',
            'author_name' => 'ren',
            'author_url' => 'http://www.example.com/ren',
            'uneditable' => true
          }
        }
      ])
    end
        
    it 'should schedule caching action for returned results' do
      expect(Uploader).to receive(:lessonpix_credentials).with(nil).and_return(nil)
      expect(Uploader.find_images('bacon', 'lessonpix', 'en', nil)).to eq(false)
      
      u = User.create
      expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return({
        'username' => 'pocatello',
        'pid' => '99999',
        'token' => 'for_the_team'
      }).exactly(2).times
      expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=99999&username=pocatello&token=for_the_team&word=bacon&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new(body: 'Token Mismatch'))
      expect(Uploader.find_images('bacon', 'lessonpix', 'en', u)).to eq(false)

      expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=99999&username=pocatello&token=for_the_team&word=cheddar&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new(body: [
        {'iscategory' => 't'},
        {
          'image_id' => '2345',
          'title' => 'good pic'
        }
      ].to_json))
      expect(JsonApi::Json).to receive(:current_host).and_return("http://test.host")
      expect(Worker).to receive(:schedule_for) do |speed, klass, method, opts|
        if opts['method'] == 'assert_cached_copies'
          expect(klass).to eq(ButtonImage)
          expect(speed).to eq(:slow)
          expect(opts['arguments']).to eq([["http://test.host/api/v1/users/#{u.global_id}/protected_image/lessonpix/2345"]])
        end
      end.at_least(1).times
      
      expect(Uploader.find_images('cheddar', 'lessonpix', 'en', u)).to eq([
        {
          'url' => "http://test.host/api/v1/users/#{u.global_id}/protected_image/lessonpix/2345",
          'thumbnail_url' => "https://lessonpix.com/drawings/2345/100x100/2345.png",
          'content_type' => 'image/png',
          'name' => 'good pic',
          'width' => 300,
          'height' => 300,
          'external_id' => '2345',
          'public' => false,
          'protected' => true,
          'protected_source' => 'lessonpix',
          'license' => {
            'type' => 'private',
            'source_url' => "https://lessonpix.com/pictures/2345/good+pic",
            'author_name' => 'LessonPix',
            'author_url' => 'https://lessonpix.com',
            'uneditable' => true,
            'copyright_notice_url' => 'https://lessonpix.com/articles/11/28/LessonPix+Terms+and+Conditions'
          }
        }
      ])
    end

    it "should save to the library cache on results" do
      expect(Uploader).to receive(:lessonpix_credentials).with(nil).and_return(nil)
      expect(Uploader.find_images('bacon', 'lessonpix', 'en', nil)).to eq(false)
      
      u = User.create
      u2 = User.create
      expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return({
        'username' => 'pocatello',
        'pid' => '99999',
        'token' => 'for_the_team'
      }).exactly(1).times
      expect(Uploader).to receive(:lessonpix_credentials).with(u2).and_return({
        'username' => 'nimue',
        'pid' => '88888',
        'token' => 'i_got_wet'
      }).exactly(1).times

      expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=99999&username=pocatello&token=for_the_team&word=cheddar&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new(body: "Token Mismatch"))
      expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=88888&username=nimue&token=i_got_wet&word=cheddar&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new(body: [
        {'iscategory' => 't'},
        {
          'image_id' => '2345',
          'title' => 'good pic'
        }
      ].to_json))
      expect(Uploader.find_images('cheddar', 'lessonpix', 'en', u, u2)).to eq([
        {
          'url' => "#{JsonApi::Json.current_host}/api/v1/users/#{u2.global_id}/protected_image/lessonpix/2345",
          'thumbnail_url' => "https://lessonpix.com/drawings/2345/100x100/2345.png",
          'content_type' => 'image/png',
          'name' => 'good pic',
          'width' => 300,
          'height' => 300,
          'external_id' => '2345',
          'public' => false,
          'protected' => true,
          'protected_source' => 'lessonpix',
          'license' => {
            'type' => 'private',
            'source_url' => "https://lessonpix.com/pictures/2345/good+pic",
            'author_name' => 'LessonPix',
            'author_url' => 'https://lessonpix.com',
            'uneditable' => true,
            'copyright_notice_url' => 'https://lessonpix.com/articles/11/28/LessonPix+Terms+and+Conditions'
          }
        }
      ])
      cache = LibraryCache.find_by(library: 'lessonpix', locale: 'en')
      expect(cache).to_not eq(nil)
      expect(cache.data['fallbacks']['cheddar']).to_not eq(nil)
      expect(cache.data['fallbacks']['cheddar']['url']).to eq("#{JsonApi::Json.current_host}/api/v1/users/#{u2.global_id}/protected_image/lessonpix/2345")
      expect(cache.data['fallbacks']['cheddar']['image_id']).to_not eq(nil)
      expect(cache.data['fallbacks']['cheddar']['added']).to be >  5.seconds.ago.to_i
      expect(cache.data['fallbacks']['cheddar']['data']).to_not eq(nil)
    end

    it "should cache to the library long-term if specified" do
      expect(Uploader).to receive(:lessonpix_credentials).with(nil).and_return(nil)
      expect(Uploader.find_images('bacon', 'lessonpix', 'en', nil)).to eq(false)
      
      u = User.create
      u2 = User.create
      expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return({
        'username' => 'pocatello',
        'pid' => '99999',
        'token' => 'for_the_team'
      }).exactly(1).times
      expect(Uploader).to receive(:lessonpix_credentials).with(u2).and_return({
        'username' => 'nimue',
        'pid' => '88888',
        'token' => 'i_got_wet'
      }).exactly(1).times

      expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=99999&username=pocatello&token=for_the_team&word=cheddar&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new(body: "Token Mismatch"))
      expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=88888&username=nimue&token=i_got_wet&word=cheddar&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new(body: [
        {'iscategory' => 't'},
        {
          'image_id' => '2345',
          'title' => 'good pic'
        }
      ].to_json))
      expect(Uploader.find_images('cheddar', 'lessonpix', 'en', u, u2, false, true)).to eq([
        {
          'url' => "#{JsonApi::Json.current_host}/api/v1/users/#{u2.global_id}/protected_image/lessonpix/2345",
          'thumbnail_url' => "https://lessonpix.com/drawings/2345/100x100/2345.png",
          'content_type' => 'image/png',
          'name' => 'good pic',
          'width' => 300,
          'height' => 300,
          'external_id' => '2345',
          'public' => false,
          'protected' => true,
          'protected_source' => 'lessonpix',
          'license' => {
            'type' => 'private',
            'source_url' => "https://lessonpix.com/pictures/2345/good+pic",
            'author_name' => 'LessonPix',
            'author_url' => 'https://lessonpix.com',
            'uneditable' => true,
            'copyright_notice_url' => 'https://lessonpix.com/articles/11/28/LessonPix+Terms+and+Conditions'
          }
        }
      ])
      cache = LibraryCache.find_by(library: 'lessonpix', locale: 'en')
      expect(cache).to_not eq(nil)
      expect(cache.data['fallbacks']['cheddar']).to_not eq(nil)
      expect(cache.data['fallbacks']['cheddar']['url']).to eq("#{JsonApi::Json.current_host}/api/v1/users/#{u2.global_id}/protected_image/lessonpix/2345")
      expect(cache.data['fallbacks']['cheddar']['image_id']).to_not eq(nil)
      expect(cache.data['fallbacks']['cheddar']['added']).to be > 5.years.from_now.to_i
      expect(cache.data['fallbacks']['cheddar']['data']).to_not eq(nil)
    end

    it "should surface Hydra transport errors on _transport rather than as _missing" do
      allow(ENV).to receive(:[]).and_call_original
      allow(ENV).to receive(:[]).with('OPENSYMBOLS_SECRET').and_return('secret')
      allow(OpenSymbols).to receive(:defaults_result).and_return({
        results: {
          'cat' => {
            'image_url' => 'https://example.com/cat.png',
            'extension' => 'png',
            'id' => '1',
            'license' => 'CC',
            'width' => 10,
            'height' => 10
          }
        },
        errors: {'hat' => :timeout}
      })
      hash = Uploader.default_images('opensymbols', ['hat', 'cat'], 'en', nil)
      expect(hash['_transport']).to eq(['hat'])
      expect(hash['cat']['url']).to eq('https://example.com/cat.png')
      expect(hash['_missing']).to eq(nil).or eq([])
    end

    it "should not cache a throttled result as a missing word even when cache_forever" do
      allow(ENV).to receive(:[]).with('OPENSYMBOLS_SECRET').and_return('secret')
      allow(OpenSymbols).to receive(:find_images_result).and_return({
        ok: false, error: :throttled, results: []
      })
      expect(Uploader.find_images('bacon', 'opensymbols', 'en', nil, nil, false, true)).to eq([])
      expect(Uploader.last_find_images_error).to eq(:throttled)
      cache = LibraryCache.find_by(library: 'opensymbols', locale: 'en')
      expect(cache).to eq(nil).or satisfy { |c| c.data['missing'].blank? || c.data['missing']['bacon'].nil? }
    end

    it "should not cache a timeout as a missing word even when cache_forever" do
      allow(ENV).to receive(:[]).with('OPENSYMBOLS_SECRET').and_return('secret')
      allow(OpenSymbols).to receive(:find_images_result).and_return({
        ok: false, error: :timeout, results: []
      })
      expect(Uploader.find_images('bacon', 'opensymbols', 'en', nil, nil, false, true)).to eq([])
      expect(Uploader.last_find_images_error).to eq(:timeout)
      cache = LibraryCache.find_by(library: 'opensymbols', locale: 'en')
      expect(cache).to eq(nil).or satisfy { |c| c.data['missing'].blank? || c.data['missing']['bacon'].nil? }
    end

    it "should still cache a genuine empty result as missing when cache_forever" do
      allow(ENV).to receive(:[]).with('OPENSYMBOLS_SECRET').and_return('secret')
      allow(OpenSymbols).to receive(:find_images_result).and_return({
        ok: true, error: nil, results: []
      })
      expect(Uploader.find_images('bacon', 'opensymbols', 'en', nil, nil, false, true)).to eq([])
      expect(Uploader.last_find_images_error).to eq(nil)
      cache = LibraryCache.find_by(library: 'opensymbols', locale: 'en')
      expect(cache).to_not eq(nil)
      expect(cache.data['missing']['bacon']).to_not eq(nil)
    end

    it "should not cache a malformed 200 as a missing word on the v1 path" do
      allow(ENV).to receive(:[]).with('OPENSYMBOLS_SECRET').and_return(nil)
      allow(ENV).to receive(:[]).with('OPENSYMBOLS_TOKEN').and_return('tok')
      res = double(success?: true, timed_out?: false, code: 200, body: '<html>')
      expect(Typhoeus).to receive(:get).and_return(res)
      expect(Uploader.find_images('bacon', 'opensymbols', 'en', nil, nil, false, true)).to eq([])
      cache = LibraryCache.find_by(library: 'opensymbols', locale: 'en')
      expect(cache).to eq(nil).or satisfy { |c| c.data['missing'].blank? || c.data['missing']['bacon'].nil? }
    end

    it "should cache as missing to the library if long-term" do
      expect(Uploader).to receive(:lessonpix_credentials).with(nil).and_return(nil)
      expect(Uploader.find_images('bacon', 'lessonpix', 'en', nil)).to eq(false)
      
      u = User.create
      u2 = User.create
      expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return({
        'username' => 'pocatello',
        'pid' => '99999',
        'token' => 'for_the_team'
      }).exactly(1).times
      expect(Uploader).to receive(:lessonpix_credentials).with(u2).and_return({
        'username' => 'nimue',
        'pid' => '88888',
        'token' => 'i_got_wet'
      }).exactly(1).times

      expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=99999&username=pocatello&token=for_the_team&word=cheddar&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new(body: "Token Mismatch"))
      expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=88888&username=nimue&token=i_got_wet&word=cheddar&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new(body: [].to_json))
      expect(Uploader.find_images('cheddar', 'lessonpix', 'en', u, u2, false, true)).to eq([
      ])
      cache = LibraryCache.find_by(library: 'lessonpix', locale: 'en')
      expect(cache).to_not eq(nil)
      expect(cache.data['fallbacks']['cheddar']).to eq(nil)
      expect(cache.data['missing']['cheddar']).to_not eq(nil)
    end    
  end

  describe 'default_images' do
    # Use v1 API fallback so specs can mock Typhoeus.post with search_token
    before do
      allow(ENV).to receive(:[]).and_call_original
      allow(ENV).to receive(:[]).with('OPENSYMBOLS_SECRET').and_return(nil)
      allow(ENV).to receive(:[]).with('OPENSYMBOLS_TOKEN').and_return('test_token')
    end

    it 'should to nothing on invalid library' do
      expect(Typhoeus).to_not receive(:post)
      res = Uploader.default_images('bacon', [], 'en', nil)
      expect(res).to eq({})
    end

    it 'should make an API call to look for images' do
      expect(Typhoeus).to receive(:post).with('https://www.opensymbols.org/api/v2/repositories/arasaac/defaults', body: {
        words: ['a', 'b', 'c'],
        allow_search: true,
        locale: 'en',
        search_token: "#{ENV['OPENSYMBOLS_TOKEN']}"
      }.to_json, headers: { 'Accept-Encoding' => 'application/json', 'Content-Type' => 'application/json' }, timeout: 10).and_return(OpenStruct.new({
        body: {
          'a' => {},
          'b' => {},
          'd' => {}
         }.to_json,
        code: 200
      }))
      res = Uploader.default_images('arasaac', ['a', 'b', 'c'], 'en', nil)
      expect(res.keys).to eq(['a', 'b'])
    end

    it 'should properly format any matching results' do
      expect(Typhoeus).to receive(:post).with('https://www.opensymbols.org/api/v2/repositories/arasaac/defaults', body: {
        words: ['a', 'b', 'c'],
        allow_search: true,
        locale: 'en',
        search_token: "#{ENV['OPENSYMBOLS_TOKEN']}"
      }.to_json, headers: { 'Accept-Encoding' => 'application/json', 'Content-Type' => 'application/json' }, timeout: 10).and_return(OpenStruct.new({
        body: {
          'a' => {
            'image_url' => 'http://www.example.com/pic.png',
            'content_type' => 'image/png',
            'width' => 200,
            'height' => 200,
            'id' => 'aaaa',
            'license' => 'private',
            'license_url' => 'http://www.example.com/license',
            'source_url' => 'http://www.example.com/pic',
            'author' => 'bob',
            'author_url' => 'http://www.example.com/bob'
          },
          'b' => {
            'image_url' => 'http://www.example.com/pic2.png',
            'extension' => '.png',
            'width' => 300,
            'height' => 300,
            'id' => 'bbbb'
          },
          'd' => {}
         }.to_json,
        code: 200
      }))
      res = Uploader.default_images('arasaac', ['a', 'b', 'c'], 'en', nil)
      bi1 = ButtonImage.find_by(url: 'http://www.example.com/pic.png', user_id: nil)
      bi2 = ButtonImage.find_by(url: 'http://www.example.com/pic2.png', user_id: nil)
      expect(res['a']).to include("url"=>"http://www.example.com/pic.png", "lingolinq_image_id"=>bi1.global_id, "thumbnail_url"=>"http://www.example.com/pic.png", "content_type"=>"image/png", "width"=>200, "height"=>200, "external_id"=>"aaaa", "public"=>true, "protected"=>false, "protected_source"=>nil)
      expect(res['a']['license']).to eq({"type"=>"private", "copyright_notice_url"=>"http://www.example.com/license", "source_url"=>"http://www.example.com/pic", "author_name"=>"bob", "author_url"=>"http://www.example.com/bob", "uneditable"=>true})
      expect(res['b']).to include("url"=>"http://www.example.com/pic2.png", "lingolinq_image_id"=>bi2.global_id, "thumbnail_url"=>"http://www.example.com/pic2.png", "content_type"=>"image/png", "width"=>300, "height"=>300, "external_id"=>"bbbb", "public"=>true, "protected"=>false, "protected_source"=>nil)
      expect(res['b']['license']).to include("uneditable"=>true)
    end

    it 'should not send premium library token if not enabled' do
      u = User.create
      u.settings['extras_disabled'] = true
      u.save
      expect(Typhoeus).to receive(:post).with('https://www.opensymbols.org/api/v2/repositories/pcs/defaults', body: {
        words: ['a', 'b', 'c'],
        allow_search: true,
        locale: 'en',
        search_token: "#{ENV['OPENSYMBOLS_TOKEN']}"
      }.to_json, headers: { 'Accept-Encoding' => 'application/json', 'Content-Type' => 'application/json' }, timeout: 10).and_return(OpenStruct.new({
        body: {}.to_json,
        code: 200
      }))
      res = Uploader.default_images('pcs', ['a', 'b', 'c'], 'en', u)
      expect(res.keys).to eq([])
    end

    it 'should search premium libraries if enabled' do
      u = User.create
      User.purchase_extras({
        'premium_symbols' => true, 
        'user_id' => u.global_id,
        'source' => 'admin_override'
      })
      expect(Typhoeus).to receive(:post).with('https://www.opensymbols.org/api/v2/repositories/pcs/defaults', body: {
        words: ['a', 'b', 'c'],
        allow_search: true,
        locale: 'en',
        search_token: "#{ENV['OPENSYMBOLS_TOKEN']}:pcs"
      }.to_json, headers: { 'Accept-Encoding' => 'application/json', 'Content-Type' => 'application/json' }, timeout: 10).and_return(OpenStruct.new({
        body: {
          'a' => {},
          'b' => {},
          'd' => {}
         }.to_json,
        code: 200
      }))
      res = Uploader.default_images('pcs', ['a', 'b', 'c'], 'en', u.reload)
      expect(res.keys).to eq(['a', 'b'])
    end

    it "should use library cache results if available" do
      cache = LibraryCache.create(library: 'arasaac', locale: 'en')
      cache.data['defaults']['a'] = {
        'url' => 'http://www.example.com/pic3.png',
        'data' =>  {
          'url' => 'http://www.example.com/pic3.png',
          'content_type' => 'image/png',
          'width' => 200,
          'height' => 200,
        },
        'added' => 1.hour.ago.to_i,
        'image_id' => 'aaa'
      }
      cache.save!
      expect(Typhoeus).to receive(:post).with('https://www.opensymbols.org/api/v2/repositories/arasaac/defaults', body: {
        words: ['b', 'c'],
        allow_search: true,
        locale: 'en',
        search_token: "#{ENV['OPENSYMBOLS_TOKEN']}"
      }.to_json, headers: { 'Accept-Encoding' => 'application/json', 'Content-Type' => 'application/json' }, timeout: 10).and_return(OpenStruct.new({
        body: {
          'b' => {
            'image_url' => 'http://www.example.com/pic2.png',
            'extension' => '.png',
            'width' => 300,
            'height' => 300,
            'id' => 'bbbb'
          },
          'd' => {}
         }.to_json,
        code: 200
      }))
      res = Uploader.default_images('arasaac', ['a', 'b', 'c'], 'en', nil)
      bi2 = ButtonImage.find_by(url: 'http://www.example.com/pic2.png', user_id: nil)
      expect(res['a']).to include("url"=>"http://www.example.com/pic3.png", "lingolinq_image_id"=>"aaa", "width"=>200, "height"=>200, "content_type"=>"image/png")
      expect(res['b']).to include("url"=>"http://www.example.com/pic2.png", "lingolinq_image_id"=>bi2.global_id, "thumbnail_url"=>"http://www.example.com/pic2.png", "content_type"=>"image/png", "width"=>300, "height"=>300, "external_id"=>"bbbb", "public"=>true, "protected"=>false, "protected_source"=>nil)
      expect(res['_missing']).to eq([])
      expect(cache).to_not eq(nil)
      cache.reload
      expect(cache.data['defaults']['a']).to_not eq(nil)
      expect(cache.data['defaults']['a']['url']).to eq('http://www.example.com/pic3.png')
      expect(cache.data['defaults']['a']['image_id']).to eq('aaa')
      expect(cache.data['defaults']['b']).to_not eq(nil)
      expect(cache.data['defaults']['b']['url']).to eq('http://www.example.com/pic2.png')
      expect(cache.data['defaults']['b']['image_id']).to eq(bi2.global_id)
    end

    it "should use library cache with different case if available" do
      cache = LibraryCache.create(library: 'arasaac', locale: 'en')
      cache.data['defaults']['a'] = {
        'url' => 'http://www.example.com/pic3.png',
        'data' =>  {
          'url' => 'http://www.example.com/pic3.png',
          'content_type' => 'image/png',
          'width' => 200,
          'height' => 200,
        },
        'added' => 1.hour.ago.to_i,
        'image_id' => 'aaa'
      }
      cache.save!
      expect(Typhoeus).to receive(:post).with('https://www.opensymbols.org/api/v2/repositories/arasaac/defaults', body: {
        words: ['b', 'c'],
        allow_search: true,
        locale: 'en',
        search_token: "#{ENV['OPENSYMBOLS_TOKEN']}"
      }.to_json, headers: { 'Accept-Encoding' => 'application/json', 'Content-Type' => 'application/json' }, timeout: 10).and_return(OpenStruct.new({
        body: {
          'b' => {
            'image_url' => 'http://www.example.com/pic2.png',
            'extension' => '.png',
            'width' => 300,
            'height' => 300,
            'id' => 'bbbb'
          },
          'd' => {}
         }.to_json,
        code: 200
      }))
      res = Uploader.default_images('arasaac', ['A', 'b', 'c'], 'en', nil)
      bi2 = ButtonImage.find_by(url: 'http://www.example.com/pic2.png', user_id: nil)
      expect(res['A']).to include("url"=>"http://www.example.com/pic3.png", "lingolinq_image_id"=>"aaa", "width"=>200, "height"=>200, "content_type"=>"image/png")
      expect(res['b']).to include("url"=>"http://www.example.com/pic2.png", "lingolinq_image_id"=>bi2.global_id, "thumbnail_url"=>"http://www.example.com/pic2.png", "content_type"=>"image/png", "width"=>300, "height"=>300, "external_id"=>"bbbb", "public"=>true, "protected"=>false, "protected_source"=>nil)
      expect(res['_missing']).to eq([])
      expect(cache).to_not eq(nil)
      cache.reload
      expect(cache.data['defaults']['a']).to_not eq(nil)
      expect(cache.data['defaults']['a']['url']).to eq('http://www.example.com/pic3.png')
      expect(cache.data['defaults']['a']['image_id']).to eq('aaa')
      expect(cache.data['defaults']['b']).to_not eq(nil)
      expect(cache.data['defaults']['b']['url']).to eq('http://www.example.com/pic2.png')
      expect(cache.data['defaults']['b']['image_id']).to eq(bi2.global_id)
    end    

    it "should save looked-up results to the library cache" do
      expect(Typhoeus).to receive(:post).with('https://www.opensymbols.org/api/v2/repositories/arasaac/defaults', body: {
        words: ['a', 'b', 'c'],
        allow_search: true,
        locale: 'en',
        search_token: "#{ENV['OPENSYMBOLS_TOKEN']}"
      }.to_json, headers: { 'Accept-Encoding' => 'application/json', 'Content-Type' => 'application/json' }, timeout: 10).and_return(OpenStruct.new({
        body: {
          'a' => {
            'image_url' => 'http://www.example.com/pic.png',
            'content_type' => 'image/png',
            'width' => 200,
            'height' => 200,
            'id' => 'aaaa',
            'license' => 'private',
            'license_url' => 'http://www.example.com/license',
            'source_url' => 'http://www.example.com/pic',
            'author' => 'bob',
            'author_url' => 'http://www.example.com/bob'
          },
          'b' => {
            'image_url' => 'http://www.example.com/pic2.png',
            'extension' => '.png',
            'width' => 300,
            'height' => 300,
            'id' => 'bbbb'
          },
          'd' => {}
         }.to_json,
        code: 200
      }))
      res = Uploader.default_images('arasaac', ['a', 'b', 'c'], 'en', nil)
      bi1 = ButtonImage.find_by(url: 'http://www.example.com/pic.png', user_id: nil)
      bi2 = ButtonImage.find_by(url: 'http://www.example.com/pic2.png', user_id: nil)
      expect(res['a']).to include("url"=>"http://www.example.com/pic.png", "lingolinq_image_id"=>bi1.global_id, "thumbnail_url"=>"http://www.example.com/pic.png", "content_type"=>"image/png", "width"=>200, "height"=>200, "external_id"=>"aaaa", "public"=>true, "protected"=>false, "protected_source"=>nil)
      expect(res['a']['license']).to eq({"type"=>"private", "copyright_notice_url"=>"http://www.example.com/license", "source_url"=>"http://www.example.com/pic", "author_name"=>"bob", "author_url"=>"http://www.example.com/bob", "uneditable"=>true})
      expect(res['b']).to include("url"=>"http://www.example.com/pic2.png", "lingolinq_image_id"=>bi2.global_id, "thumbnail_url"=>"http://www.example.com/pic2.png", "content_type"=>"image/png", "width"=>300, "height"=>300, "external_id"=>"bbbb", "public"=>true, "protected"=>false, "protected_source"=>nil)
      cache = LibraryCache.find_by(library: 'arasaac', locale: 'en')
      expect(cache).to_not eq(nil)
      expect(cache.data['defaults']['a']).to_not eq(nil)
      expect(cache.data['defaults']['a']['url']).to eq('http://www.example.com/pic.png')
      expect(cache.data['defaults']['a']['image_id']).to eq(bi1.global_id)
      expect(cache.data['defaults']['b']).to_not eq(nil)
      expect(cache.data['defaults']['b']['url']).to eq('http://www.example.com/pic2.png')
      expect(cache.data['defaults']['b']['image_id']).to eq(bi2.global_id)
    end

    it "should cache long-term if specified" do
      expect(Typhoeus).to receive(:post).with('https://www.opensymbols.org/api/v2/repositories/arasaac/defaults', body: {
        words: ['a', 'b', 'c'],
        allow_search: true,
        locale: 'en',
        search_token: "#{ENV['OPENSYMBOLS_TOKEN']}"
      }.to_json, headers: { 'Accept-Encoding' => 'application/json', 'Content-Type' => 'application/json' }, timeout: 10).and_return(OpenStruct.new({
        body: {
          'a' => {
            'image_url' => 'http://www.example.com/pic.png',
            'content_type' => 'image/png',
            'width' => 200,
            'height' => 200,
            'id' => 'aaaa',
            'license' => 'private',
            'license_url' => 'http://www.example.com/license',
            'source_url' => 'http://www.example.com/pic',
            'author' => 'bob',
            'author_url' => 'http://www.example.com/bob'
          },
          'b' => {
            'image_url' => 'http://www.example.com/pic2.png',
            'extension' => '.png',
            'width' => 300,
            'height' => 300,
            'id' => 'bbbb'
          },
          'd' => {}
         }.to_json,
        code: 200
      }))
      res = Uploader.default_images('arasaac', ['a', 'b', 'c'], 'en', nil, true, true)
      bi1 = ButtonImage.find_by(url: 'http://www.example.com/pic.png', user_id: nil)
      bi2 = ButtonImage.find_by(url: 'http://www.example.com/pic2.png', user_id: nil)
      expect(res['a']).to include("url"=>"http://www.example.com/pic.png", "lingolinq_image_id"=>bi1.global_id, "thumbnail_url"=>"http://www.example.com/pic.png", "content_type"=>"image/png", "width"=>200, "height"=>200, "external_id"=>"aaaa", "public"=>true, "protected"=>false, "protected_source"=>nil)
      expect(res['b']).to include("url"=>"http://www.example.com/pic2.png", "lingolinq_image_id"=>bi2.global_id, "thumbnail_url"=>"http://www.example.com/pic2.png", "content_type"=>"image/png", "width"=>300, "height"=>300, "external_id"=>"bbbb", "public"=>true, "protected"=>false, "protected_source"=>nil)
      cache = LibraryCache.find_by(library: 'arasaac', locale: 'en')
      expect(cache).to_not eq(nil)
      expect(cache.data['defaults']['a']).to_not eq(nil)
      expect(cache.data['defaults']['a']['url']).to eq('http://www.example.com/pic.png')
      expect(cache.data['defaults']['a']['image_id']).to eq(bi1.global_id)
      expect(cache.data['defaults']['a']['added']).to be > 5.years.ago.to_i
      expect(cache.data['defaults']['b']).to_not eq(nil)
      expect(cache.data['defaults']['b']['url']).to eq('http://www.example.com/pic2.png')
      expect(cache.data['defaults']['b']['image_id']).to eq(bi2.global_id)
      expect(cache.data['defaults']['b']['added']).to be > 5.years.ago.to_i
    end

    it "should not try to find images that are known as missing" do
      cache = LibraryCache.create(library: 'arasaac', locale: 'en')
      cache.data['defaults']['a'] = {
        'url' => 'http://www.example.com/pic3.png',
        'data' =>  {
          'url' => 'http://www.example.com/pic3.png',
          'content_type' => 'image/png',
          'width' => 200,
          'height' => 200,
        },
        'added' => 1.hour.ago.to_i,
        'image_id' => 'aaa'
      }
      cache.data['missing']['water'] = {'added' => Time.now.to_i}
      cache.save!
      expect(Typhoeus).to receive(:post).with('https://www.opensymbols.org/api/v2/repositories/arasaac/defaults', body: {
        words: ['b', 'c'],
        allow_search: true,
        locale: 'en',
        search_token: "#{ENV['OPENSYMBOLS_TOKEN']}"
      }.to_json, headers: { 'Accept-Encoding' => 'application/json', 'Content-Type' => 'application/json' }, timeout: 10).and_return(OpenStruct.new({
        body: {
          'b' => {
            'image_url' => 'http://www.example.com/pic2.png',
            'extension' => '.png',
            'width' => 300,
            'height' => 300,
            'id' => 'bbbb'
          },
          'd' => {}
         }.to_json,
        code: 200
      }))
      res = Uploader.default_images('arasaac', ['a', 'b', 'c', 'water'], 'en', nil)
      bi2 = ButtonImage.find_by(url: 'http://www.example.com/pic2.png', user_id: nil)
      expect(res['a']).to include("url"=>"http://www.example.com/pic3.png", "lingolinq_image_id"=>"aaa", "width"=>200, "height"=>200, "content_type"=>"image/png")
      expect(res['b']).to include("url"=>"http://www.example.com/pic2.png", "lingolinq_image_id"=>bi2.global_id, "thumbnail_url"=>"http://www.example.com/pic2.png", "content_type"=>"image/png", "width"=>300, "height"=>300, "external_id"=>"bbbb", "public"=>true, "protected"=>false, "protected_source"=>nil)
      expect(res['_missing']).to eq(['water'])
      expect(cache).to_not eq(nil)
      cache.reload
      expect(cache.data['defaults']['a']).to_not eq(nil)
      expect(cache.data['defaults']['a']['url']).to eq('http://www.example.com/pic3.png')
      expect(cache.data['defaults']['a']['image_id']).to eq('aaa')
      expect(cache.data['defaults']['b']).to_not eq(nil)
      expect(cache.data['defaults']['b']['url']).to eq('http://www.example.com/pic2.png')
      expect(cache.data['defaults']['b']['image_id']).to eq(bi2.global_id)
    end
  end

  describe "lessonpix_credentials" do
    it "should return the correct value" do
      ENV['LESSONPIX_PID'] = nil
      ENV['LESSONPIX_SECRET'] = nil
      expect(Uploader.lessonpix_credentials({})).to eq(nil)
      ENV['LESSONPIX_PID'] = '90123'
      expect(Uploader.lessonpix_credentials({})).to eq(nil)
      ENV['LESSONPIX_SECRET'] = 'asdfuiop'
      expect(Uploader.lessonpix_credentials({})).to eq({
        'username' => nil,
        'pid' => '90123',
        'token' => 'e64ff981c5100fe1d0ed87f3fc029890'
      })
      expect(Uploader.lessonpix_credentials(nil)).to eq(nil)
      expect(Uploader.lessonpix_credentials('asdf')).to eq(nil)
      expect(Uploader.lessonpix_credentials({'username' => 'fred', 'password' => 'passy'})).to eq({
        'username' => 'fred',
        'pid' => '90123',
        'token' => Digest::MD5.hexdigest(Digest::MD5.hexdigest('passy') + 'asdfuiop')
      })
      template = UserIntegration.create(template: true, integration_key: 'lessonpix')
      u = User.create
      u.settings['extras_disabled'] = true
      u.save
      ui = UserIntegration.create(user: u, template_integration: template)
      secret, salt = GoSecure.encrypt('secretss', 'integration_password')

      ui.settings['user_settings'] = {
        'username' => {'value' => 'susan'},
        'password' => {'value_crypt' => secret, 'salt' => salt}
      }
      ui.save
      expect(Uploader.lessonpix_credentials(ui)).to eq({
        'username' => 'susan',
        'pid' => '90123',
        'token' => Digest::MD5.hexdigest('secretss' + 'asdfuiop')
      })
      expect(Uploader.lessonpix_credentials(u)).to eq({
        'username' => 'susan',
        'pid' => '90123',
        'token' => Digest::MD5.hexdigest('secretss' + 'asdfuiop')
      })
    end
  end
  
  describe "found_image_url" do
    it "should return the correct value" do
      u = User.create
      expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return({
        'username' => 'amelia',
        'pid' => 'qwert',
        'token' => 'tokenss'
      })
      expect(Uploader.found_image_url('asdf', 'lessonpix', u)).to eq("https://lessonpix.com/apiGetImage.php?pid=qwert&username=amelia&token=tokenss&image_id=asdf&h=300&w=300&fmt=png")
      
      expect(Uploader).to receive(:lessonpix_credentials).with(nil).and_return(nil)
      expect(Uploader.found_image_url('qwer', 'lessonpix', nil)).to eq(nil)
    end
  end
  
  describe "protected_remote_url?" do
    it "should return a correct result" do
      expect(Uploader.protected_remote_url?('http://www.example.com')).to eq(false)
      expect(Uploader.protected_remote_url?('/api/v1/users/bob/protected_image/a/b')).to eq(true)
    end
  end
  
  describe "remote_zip" do
    it "should call the block with the loaded zip" do
      expect(OBF::Utils).to receive(:load_zip).and_yield({zipper: true})
      res = OpenStruct.new(body: 'abc', success?: true, code: 200)
      expect(SafeHttp).to receive(:get).with('http://www.example.com/import.zip').and_return(res)
      Uploader.remote_zip('http://www.example.com/import.zip') do |zipper|
        expect(zipper).to eq({zipper: true})
      end
    end

    it "should fetch uploads-bucket URLs via signed_internal_url" do
      uploads_bucket = ENV['UPLOADS_S3_BUCKET'] || 'lingolinq-dev-uploads'
      raw = "https://#{uploads_bucket}.s3.amazonaws.com/imports/sounds/bank.zip"
      signed = "#{raw}?X-Amz-Signature=test"
      expect(Uploader).to receive(:signed_internal_url).with(raw).and_return(signed)
      expect(OBF::Utils).to receive(:load_zip).and_yield({zipper: true})
      res = OpenStruct.new(body: 'abc', success?: true, code: 200)
      expect(SafeHttp).to receive(:get).with(signed).and_return(res)
      Uploader.remote_zip(raw) { |zipper| expect(zipper).to eq({zipper: true}) }
    end

    it "should raise when the download is not successful" do
      res = OpenStruct.new(body: 'AccessDenied', success?: false, code: 403)
      expect(SafeHttp).to receive(:get).with('http://www.example.com/import.zip').and_return(res)
      expect {
        Uploader.remote_zip('http://www.example.com/import.zip') { }
      }.to raise_error('failed to download zip (403)')
    end
  end
 
  describe "generate_zip" do
    class TestZipper
      def add(filename, data)
        @files ||= []
        @files << [filename, data]
      end
      
      def files
        @files
      end
    end
    
    it "should return the known url if known" do
      hash = Digest::MD5.hexdigest([].to_json)
      key = GoSecure.sha512(hash, 'url_list')
      expect(Uploader).to receive(:check_existing_upload).with("downloads/#{key}/zippy.zip").and_return({url: 'http://www.example.com/zip.zip'})
      res = Uploader.generate_zip([], 'zippy.zip')
      expect(res).to eq('http://www.example.com/zip.zip')
    end
    
    it "should add urls to the zip" do
      zipper = TestZipper.new
      hash = Digest::MD5.hexdigest([
        { 'name' => 'file.png', 'url' => 'http://www.example.com/pic.png' },
        { 'name' => 'file2.png', 'data' => 'data:image/png;base64,R0lGODdh' }
      ].to_json)
      key = GoSecure.sha512(hash, 'url_list')
      expect(Uploader).to receive(:check_existing_upload).with("downloads/#{key}/zippy.zip").and_return({ found: false })
      expect(OBF::Utils).to receive(:build_zip).and_yield(zipper)
      expect(Uploader).to receive(:remote_upload).and_return({ url: 'http://www.example.com/import.zip' })
      expect(OBF::Utils).to receive(:get_url).with('http://www.example.com/pic.png').and_return({ 'data' => 'data:image/png;base64,R0lGODdh' })
      res = Uploader.generate_zip([
        {
          'name' => 'file.png',
          'url' => 'http://www.example.com/pic.png'
        },
        {
          'name' => 'file2.png',
          'data' => 'data:image/png;base64,R0lGODdh'
        }
      ], 'zippy.zip')
      expect(res).to eq('http://www.example.com/import.zip')
      expect(zipper.files).to eq([
        ['file.png', 'data:image/png;base64,R0lGODdh'],
        ['file2.png', 'data:image/png;base64,R0lGODdh']
      ])
    end

    it "should fetch uploads-bucket URLs through a signed URL, keeping the cache key on the raw URL" do
      bucket = ENV['UPLOADS_S3_BUCKET'] || 'lingolinq-dev-uploads'
      raw = "https://#{bucket}.s3.amazonaws.com/sounds/1/1/sound.mp3"
      signed = "#{raw}?X-Amz-Signature=test"
      urls = [{ 'name' => 'sound.mp3', 'url' => raw }]
      zipper = TestZipper.new
      key = GoSecure.sha512(Digest::MD5.hexdigest(urls.to_json), 'url_list')
      expect(Uploader).to receive(:check_existing_upload).with("downloads/#{key}/zippy.zip").and_return({ found: false })
      expect(OBF::Utils).to receive(:build_zip).and_yield(zipper)
      expect(Uploader).to receive(:remote_upload).and_return({ url: 'http://www.example.com/import.zip' })
      expect(Uploader).to receive(:signed_internal_url).with(raw).and_return(signed)
      expect(OBF::Utils).to receive(:get_url).with(signed).and_return({ 'data' => 'ID3' })
      expect(Uploader.generate_zip(urls, 'zippy.zip')).to eq('http://www.example.com/import.zip')
      expect(zipper.files).to eq([['sound.mp3', 'ID3']])
    end

    it "should fail rather than zip an empty file when a download fails" do
      urls = [{ 'name' => 'sound.mp3', 'url' => 'http://www.example.com/sound.mp3' }]
      zipper = TestZipper.new
      key = GoSecure.sha512(Digest::MD5.hexdigest(urls.to_json), 'url_list')
      expect(Uploader).to receive(:check_existing_upload).with("downloads/#{key}/zippy.zip").and_return({ found: false })
      expect(OBF::Utils).to receive(:build_zip).and_yield(zipper)
      # OBF::Utils.get_url returns data: nil when the GET does not succeed.
      expect(OBF::Utils).to receive(:get_url).with('http://www.example.com/sound.mp3').and_return({ 'content_type' => nil, 'data' => nil })
      expect(Uploader).not_to receive(:remote_upload)
      expect { Uploader.generate_zip(urls, 'zippy.zip') }.to raise_error(/could not be downloaded/)
      expect(zipper.files).to eq(nil)
    end
  end
  
  describe "find_resources" do
    it 'should return an empty list by default' do
      expect(Uploader.find_resources('bacon', 'something', nil)).to eq([])
      expect(Uploader.find_resources('bacon', 'whatever', nil)).to eq([])
      expect(Uploader.find_resources('bacon', nil, nil)).to eq([])
    end

    it 'should return [] for tarheel sources when tarheel_reader flag is off' do
      allow(FeatureFlags).to receive(:feature_enabled_for?).with('tarheel_reader', nil).and_return(false)
      expect(Typhoeus).not_to receive(:get)
      expect(Uploader.find_resources('bacon', 'tarheel', nil)).to eq([])
      expect(Uploader.find_resources('bacon-1', 'tarheel_book', nil)).to eq([])
    end

    it 'should search for tarheel results' do
      allow(FeatureFlags).to receive(:feature_enabled_for?).with('tarheel_reader', nil).and_return(true)
      expect(Typhoeus).to receive(:get).with("https://tarheelreader.org/find/?search=bacon&category=&reviewed=R&audience=E&language=en&page=1&json=1", {timeout: 5}).and_return(OpenStruct.new(body: {
        books: [
          {
            'link' => '/bacon1',
            'cover' => {
              'url' => '/bacon.png'
            },
            'title' => 'Bacon One',
            'author' => 'Amir',
            'slug' => 'bacon-1',
            'ID' => '12345'
          },
          {
            'link' => '/bacon2',
            'cover' => {
              'url' => '/bacon.png'
            },
            'title' => 'Bacon Two',
            'author' => 'Radish',
            'slug' => 'bacon-2',
            'ID' => '123456'
          }
        ]
      }.to_json))
      expect(Uploader.find_resources('bacon', 'tarheel', nil)).to eq([
        {
          'url' => 'https://tarheelreader.org/bacon1',
          'image' => 'https://tarheelreader.org/bacon.png',
          'title' => 'Bacon One',
          'author' => 'Amir',
          'id' => 'bacon-1',
          'image_attribution' => 'https://tarheelreader.org/photo-credits/?id=12345'
        },
        {
          'url' => 'https://tarheelreader.org/bacon2',
          'image' => 'https://tarheelreader.org/bacon.png',
          'title' => 'Bacon Two',
          'author' => 'Radish',
          'id' => 'bacon-2',
          'image_attribution' => 'https://tarheelreader.org/photo-credits/?id=123456'
        }
      ])
    end
    
    it 'should return tarheel book pages' do
      allow(FeatureFlags).to receive(:feature_enabled_for?).with('tarheel_reader', nil).and_return(true)
      expect(Typhoeus).to receive(:get).with("https://tarheelreader.org/book-as-json/?slug=bacon-1", {:followlocation=>true}).and_return(OpenStruct.new(headers: {}, body: {
        'slug' => 'bacon-1',
        'ID' => '12345',
        'link' => '/bacon',
        'pages' => [
          {
            'text' => 'Bacon is Yummy',
            'url' => '/bacon-yum.png'
          },
          {
            'text' => 'I Love Bacon',
            'url' => '/heart.png'
          },
          {
            'text' => 'We Should Get Some Bacon',
            'url' => '/shopping.png'
          }
        ]
      }.to_json))
      expect(Uploader.find_resources('bacon-1', 'tarheel_book', nil)).to eq([
        {
          'id' => 'bacon-1-0',
          'title' => 'Bacon is Yummy',
          'image' => 'https://tarheelreader.org/bacon-yum.png',
          'image_content_type' => 'image/jpeg',
          'url' => 'https://tarheelreader.org/bacon',
          'image_attribution' => 'https://tarheelreader.org/photo-credits/?id=12345',
          'image_author' => 'Flickr User'
        },
        {
          'id' => 'bacon-1-1',
          'title' => 'I Love Bacon',
          'image' => 'https://tarheelreader.org/heart.png',
          'image_content_type' => 'image/jpeg',
          'url' => 'https://tarheelreader.org/bacon',
          'image_attribution' => 'https://tarheelreader.org/photo-credits/?id=12345',
          'image_author' => 'Flickr User'
        },
        {
          'id' => 'bacon-1-2',
          'title' => 'We Should Get Some Bacon',
          'image' => 'https://tarheelreader.org/shopping.png',
          'image_content_type' => 'image/jpeg',
          'url' => 'https://tarheelreader.org/bacon',
          'image_attribution' => 'https://tarheelreader.org/photo-credits/?id=12345',
          'image_author' => 'Flickr User'
        }
      ])
    end

    it "should return custom book pages" do
      allow(FeatureFlags).to receive(:feature_enabled_for?).with('tarheel_reader', nil).and_return(true)
      expect(Typhoeus).to receive(:get).with("http://www.example.com/book.json", {:followlocation=>true}).and_return(OpenStruct.new(headers: {}, body: {
        "book_url": "http://github.com/whitmer",
        "author": "Brian",
        "attribution_url": "http://github.com/whitmer",
        "pages": [
          {
            "id": "title_page",
            "text": "Test Book",
            "image_url": "https://opensymbols.s3.amazonaws.com/libraries/noun-project/Test-Tube_89_g.svg",
            "image_content_type": "image/svg",
            "image_attribution_url": "http://creativecommons.org/licenses/by/3.0/us/",
            "image_attribution_author": "Hopkins"
          },
          {
            "id": "page_1",
            "text": "I like cats",
            "image_url": "https://opensymbols.s3.amazonaws.com/libraries/mulberry/cat.svg",
            "image_content_type": "image/svg",
            "image_attribution_url": "http://creativecommons.org/licenses/by-sa/2.0/uk",
            "image_attribution_author": "Paxtoncrafts Charitable Trust"
          },
          {
            "id": "page_2",
            "text": "Actually I really prefer dogs",
            "image_url": "https://opensymbols.s3.amazonaws.com/libraries/arasaac/dog.png",
            "image_content_type": "image/png",
            "image_attribution_url": "http://creativecommons.org/licenses/by-nc-sa/3.0/",
            "image_attribution_author": "ARASAAC"
          }
        ]
      }.to_json))
      expect(Uploader.find_resources('http://www.example.com/book.json', 'tarheel_book', nil)).to eq([
        {
          'id' => 'title_page',
          'title' => 'Test Book',
          'image' => 'https://opensymbols.s3.amazonaws.com/libraries/noun-project/Test-Tube_89_g.svg',
          'image_content_type' => 'image/svg',
          'url' => 'http://github.com/whitmer',
          'image_attribution' => 'http://creativecommons.org/licenses/by/3.0/us/',
          'image_author' => 'Hopkins'
        },
        {
          'id' => 'page_1',
          'title' => 'I like cats',
          'image' => 'https://opensymbols.s3.amazonaws.com/libraries/mulberry/cat.svg',
          'image_content_type' => 'image/svg',
          'url' => 'http://github.com/whitmer',
          'image_attribution' => 'http://creativecommons.org/licenses/by-sa/2.0/uk',
          'image_author' => 'Paxtoncrafts Charitable Trust'
        },
        {
          'id' => 'page_2',
          'title' => 'Actually I really prefer dogs',
          'image' => 'https://opensymbols.s3.amazonaws.com/libraries/arasaac/dog.png',
          'image_content_type' => 'image/png',
          'url' => 'http://github.com/whitmer',
          'image_attribution' => 'http://creativecommons.org/licenses/by-nc-sa/3.0/',
          'image_author' => 'ARASAAC'
        }
      ])
    end
  end
  
  describe "fronted_url" do
    it 'should return nil on nil' do
      expect(Uploader.fronted_url(nil)).to eq(nil)
    end
    
    it 'should return the same url on no match' do
      expect(Uploader.fronted_url('asdf')).to eq('asdf')
      expect(Uploader.fronted_url('http://www.example.com/pig.png')).to eq('http://www.example.com/pig.png')
    end
    
    it 'should return the CDN url if matching' do
      expect(ENV).to receive('[]').with('UPLOADS_S3_BUCKET').and_return(nil).at_least(1).times
      expect(ENV).to receive('[]').with('UPLOADS_S3_CDN').and_return('bacon').at_least(1).times
      expect(ENV).to receive('[]').with('OPENSYMBOLS_S3_BUCKET').and_return('cheese').at_least(1).times
      expect(ENV).to receive('[]').with('OPENSYMBOLS_S3_CDN').and_return('https://abc.cdn.com').at_least(1).times
      expect(Uploader.fronted_url('https://cheese.s3.amazonaws.com/c/d/pic.png')).to eq('https://abc.cdn.com/c/d/pic.png')
      expect(Uploader.fronted_url('https://cheese.s3.amazonaws.com/pic.png')).to eq('https://abc.cdn.com/pic.png')
      expect(Uploader.fronted_url('https://cheese.s3.amazonaws.com/c/d/pic.png')).to eq('https://abc.cdn.com/c/d/pic.png')
    end
  end

  describe "fronted_url_map" do
    env_wrap('UPLOADS_S3_BUCKET' => 'uploads-bucket', 'UPLOADS_S3_CDN' => 'https://cdn.example.test', 'OPENSYMBOLS_S3_BUCKET' => 'symbols-bucket', 'OPENSYMBOLS_S3_CDN' => nil) do
      it 'should list only buckets that have a CDN' do
        expect(Uploader.fronted_url_map).to eq([
          ['https://uploads-bucket.s3.amazonaws.com/', 'https://cdn.example.test/'],
          ['https://s3.amazonaws.com/uploads-bucket/', 'https://cdn.example.test/']
        ])
      end

      it 'should agree with fronted_url for every entry' do
        Uploader.fronted_url_map.each do |from, to|
          expect(Uploader.fronted_url(from + 'images/pic.png')).to eq(to + 'images/pic.png')
        end
        expect(Uploader.fronted_url('https://symbols-bucket.s3.amazonaws.com/pic.png')).to eq('https://symbols-bucket.s3.amazonaws.com/pic.png')
      end
    end

    env_wrap('UPLOADS_S3_BUCKET' => nil, 'UPLOADS_S3_CDN' => 'https://cdn.example.test', 'OPENSYMBOLS_S3_BUCKET' => nil, 'OPENSYMBOLS_S3_CDN' => nil) do
      it 'should be empty without a bucket' do
        expect(Uploader.fronted_url_map).to eq([])
      end
    end
  end

  describe "sanitize_url" do
    it 'should sanitize correctly' do
      expect(Uploader.sanitize_url("http://127.0.0.1:25/%0D%0AHELO")).to eq(nil)
      expect(Uploader.sanitize_url("http://127.0.0.1:25/%0D%0AHELO orange.tw%0D%0AMAIL FROM…")).to eq(nil)
      expect(Uploader.sanitize_url("http://127.0.0.1:11211:80/")).to eq(nil)
      expect(Uploader.sanitize_url("http://google.com#@evil.com/")).to eq("http://google.com.com/")
      expect(Uploader.sanitize_url("http://foo@evil.com:80@google.com/")).to eq(nil)
      expect(Uploader.sanitize_url("http://orange.tw/sandbox/\xFF\x2E\xFF\x2E/passwd")).to eq(nil)
      expect(Uploader.sanitize_url("http://127.0.0.1:6379/\r\nSLAVEOF orange.tw 6379\r\nFF0D U+FF0A")).to eq(nil)
      expect(Uploader.sanitize_url("http://127.0.0.1:6379/－＊SLAVEOF＠orange.tw＠6379－＊")).to eq(nil)
      expect(Uploader.sanitize_url("http://127.0.0.1\tfoo.google.com")).to eq(nil)
      expect(Uploader.sanitize_url("http://127.0.0.1%09foo.google.com")).to eq(nil)
      expect(Uploader.sanitize_url("http://127.0.0.1%2509foo.google.com")).to eq(nil)
      expect(Uploader.sanitize_url("http://127.0.0.1\r\nSLAVEOF orange.tw 6379\r\n:6379/")).to eq(nil)
      expect(Uploader.sanitize_url("http://0/")).to eq(nil)
      expect(Uploader.sanitize_url("http://0%09foo.google.com/")).to eq(nil)
      expect(Uploader.sanitize_url("http://0:8000/composer/send_email?to=orange@chroot.org&url=http://127.0.0.1:6379/%0D%0ASET")).to eq(nil)
      expect(Uploader.sanitize_url("http://0:8000/composer/send_email?to=orange@chroot.org&url=http://127.0.0.1:11211/%0D%0Aset%20githubproductionsearch/queries/code_query%3A857be82362ba02525cef496458ffb09cf30f6256%3Av3%3Acount%200%2060%20150%0D%0A%04%08o%3A%40ActiveSupport%3A%3ADeprecation%3A%3ADeprecatedInstanceVariableProxy%07%3A%0E%40instanceo%3A%08ERB%07%3A%09%40srcI%22%1E%60id%20%7C%20nc%20orange.tw%2012345%60%06%3A%06ET%3A%0C%40linenoi%00%3A%0C%40method%3A%0Bresult%0D%0A%0D%0A")).to eq(nil)
      expect(Uploader.sanitize_url("http://www.example.com:3000/asdf?a=4#awagw")).to eq("http://www.example.com:3000/asdf?a=4")
      expect(Uploader.sanitize_url("https://www.example.com:443/asdf")).to eq("https://www.example.com/asdf")
      expect(Uploader.sanitize_url("http://www.example.com:80/asdf")).to eq("http://www.example.com/asdf")
      expect(Uploader.sanitize_url("http://www.yahoo.com/?asdf=1")).to eq("http://www.yahoo.com/?asdf=1")
      expect(Uploader.sanitize_url("http://13.142.13.1512:12345/?asdf=1")).to eq("http://13.142.13.1512:12345/?asdf=1")
      expect(Uploader.sanitize_url("http://username:password@example.com")).to eq("http://example.com")
    end

    it 'should keep a non-default https port' do
      # SafeHttp fetches the sanitized url, so a dropped port fetches a different endpoint (port 443).
      expect(Uploader.sanitize_url("https://media.example.com:8443/a.png?x=1")).to eq("https://media.example.com:8443/a.png?x=1")
      expect(Uploader.sanitize_url("https://media.example.com:80/a.png")).to eq("https://media.example.com:80/a.png")
      expect(Uploader.sanitize_url("http://media.example.com:443/a.png")).to eq("http://media.example.com:443/a.png")
    end

    it 'should block IP-literal SSRF targets (cloud metadata, link-local, private ranges)' do
      # Cloud metadata endpoint — the canonical SSRF target.
      expect(Uploader.sanitize_url("http://169.254.169.254/latest/meta-data/iam/security-credentials/")).to eq(nil)
      # Link-local + RFC1918 private ranges (not caught by the 127/0/localhost checks).
      expect(Uploader.sanitize_url("http://169.254.1.1/")).to eq(nil)
      expect(Uploader.sanitize_url("http://10.0.0.5/internal")).to eq(nil)
      expect(Uploader.sanitize_url("http://172.16.4.4/")).to eq(nil)
      expect(Uploader.sanitize_url("http://172.31.255.255/")).to eq(nil)
      expect(Uploader.sanitize_url("http://192.168.1.1/admin")).to eq(nil)
      expect(Uploader.sanitize_url("http://100.64.0.1/")).to eq(nil)
      # IPv6 loopback / link-local / unique-local literals.
      expect(Uploader.sanitize_url("http://[::1]/")).to eq(nil)
      expect(Uploader.sanitize_url("http://[fe80::1]/")).to eq(nil)
      expect(Uploader.sanitize_url("http://[fc00::1]/")).to eq(nil)
      # Public addresses still pass (172.15/172.32 are OUTSIDE the 172.16-31 private block).
      expect(Uploader.sanitize_url("http://8.8.8.8/asdf")).to eq("http://8.8.8.8/asdf")
      expect(Uploader.sanitize_url("http://172.15.0.1/")).to eq("http://172.15.0.1/")
      expect(Uploader.sanitize_url("http://172.32.0.1/")).to eq("http://172.32.0.1/")
    end

    it 'should only allow http(s) schemes' do
      expect(Uploader.sanitize_url("file:///etc/passwd")).to eq(nil)
      expect(Uploader.sanitize_url("gopher://127.0.0.1:6379/_SET")).to eq(nil)
      expect(Uploader.sanitize_url("ftp://example.com/x")).to eq(nil)
      expect(Uploader.sanitize_url("data:text/html,<script>alert(1)</script>")).to eq(nil)
    end
  end

  describe "remote_remove_later" do
    it "should create a remove action" do
      expect(RemoteAction.count).to eq(0)
      Uploader.remote_remove_later('asdf', 'checksum')
      expect(RemoteAction.count).to eq(1)
      expect(RemoteAction.last.act_at).to be > 23.hours.from_now
      expect(RemoteAction.last.path).to eq('asdf')
      expect(RemoteAction.last.extra).to eq('checksum')
      expect(RemoteAction.last.action).to eq('delete')
    end

    it "should delete any existing remote_remove calls" do
      expect(RemoteAction.count).to eq(0)
      RemoteAction.create(action: 'delete', path: 'asdf', extra: 'checksum')
      RemoteAction.create(action: 'delete', path: 'asdf', extra: 'checksum')
      RemoteAction.create(action: 'delete', path: 'asdf', extra: 'checksum')
      Uploader.remote_remove_later('asdf', 'checksum')
      expect(RemoteAction.count).to eq(1)
      expect(RemoteAction.last.act_at).to be > 23.hours.from_now
      expect(RemoteAction.last.path).to eq('asdf')
      expect(RemoteAction.last.extra).to eq('checksum')
      expect(RemoteAction.last.action).to eq('delete')
    end

    describe "remote_remove_batch" do
      it "should keep a due row whose action this code does not know, and still clear the rest" do
        unknown = RemoteAction.create!(action: 'action_from_a_newer_build', path: 'x', act_at: 1.hour.ago)
        Uploader.remote_remove_later("file/1/pic.png", "chk1")
        RemoteAction.update_all(act_at: 6.hours.ago)
        expect(Uploader.remote_remove_batch).to eq(1)
        expect(RemoteAction.find_by(id: unknown.id)).not_to eq(nil)
        expect(RemoteAction.count).to eq(1)
      end

      it "should still purge a row older than three months, whatever its action" do
        old = RemoteAction.create!(action: 'action_from_a_newer_build', path: 'x', act_at: 1.hour.ago)
        old.update_column(:created_at, 4.months.ago)
        Uploader.remote_remove_batch
        expect(RemoteAction.find_by(id: old.id)).to eq(nil)
      end

      it "should schedule remove actions" do
        10.times do |i|
          Uploader.remote_remove_later("file/#{i}/pic.png", "chk#{i}")
        end
        expect(RemoteAction.count).to eq(10)
        expect(Uploader.remote_remove_batch).to eq(0)
        expect(Worker.scheduled_actions).to eq([])
        expect(RemoteAction.count).to eq(10)
        RemoteAction.update_all(act_at: 6.hours.ago)
        expect(Uploader.remote_remove_batch).to eq(10)
        expect(RemoteAction.count).to eq(0)
        expect(Worker.scheduled_actions).to eq([])
      end

      it "should return the count of actions cleared" do
        10.times do |i|
          Uploader.remote_remove_later("file/#{i}/pic.png", "chk#{i}")
        end
        expect(RemoteAction.count).to eq(10)
        expect(Uploader.remote_remove_batch).to eq(0)
        expect(Worker.scheduled_actions).to eq([])
        expect(RemoteAction.count).to eq(10)
        RemoteAction.update_all(act_at: 6.hours.ago)
        expect(Uploader.remote_remove_batch).to eq(10)
        expect(RemoteAction.count).to eq(0)
        expect(Worker.scheduled_actions).to eq([])
      end
    end
  end

  describe "retry_remote_delete" do
    let(:uploads_bucket) { 'spec-uploads-for-delete-retry' }
    let(:key) { 'images/abcdefg/asdf-asdf.asdf' }
    before do
      Uploader.instance_variable_set('@remote_upload_config', nil)
      allow(Uploader).to receive(:remote_upload_config).and_return({
        upload_url: "https://#{uploads_bucket}.s3.amazonaws.com/", access_key: 'test_key', secret: 'test_secret',
        bucket_name: uploads_bucket, static_bucket_name: 'spec-static'
      })
    end

    it "deletes the path once credentials exist, and leaves no pending retry" do
      RemoteAction.create!(action: 'delete_retry', path: key, act_at: 1.hour.ago)
      s3_client = instance_double(Aws::S3::Client)
      expect(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: key).and_return(Aws::S3::Types::HeadObjectOutput.new)
      expect(s3_client).to receive(:delete_object).with(bucket: uploads_bucket, key: key).and_return(true)
      expect(Uploader.remote_remove_batch).to eq(0)
      # the queued job alone: Worker.process_queues also re-processes the kept row (RemoteAction.process_all ignores act_at)
      job = Resque.pop('slow')
      SlowWorker.perform(*job['args'])
      expect(RemoteAction.count).to eq(0)
    end

    it "re-runs a thumbnail family removal with its owner once credentials exist" do
      stem = 'videos/1/2/3/1_5-familyv1723500000.mp4'
      expect(Uploader).to receive(:remote_remove_thumbnail_family).with(stem, 'UserVideo', '1_5')
      Uploader.retry_remote_delete('delete_thumbnail_family_retry', stem, 'UserVideo::1_5', 2.days.ago.to_i)
      expect(RemoteAction.count).to eq(0)
    end

    it "is cancelled when the same path is uploaded again" do
      RemoteAction.create!(action: 'delete_retry', path: 'bacon', act_at: 1.hour.ago)
      expect(Uploader).to receive(:remote_upload_params).and_return(upload_params: {}, upload_url: 'http://www.upload.com/', post_url: 'http://www.upload.com/')
      expect(Typhoeus).to receive(:post).and_return(OpenStruct.new(:success? => true))
      f = Tempfile.new('stash')
      begin
        Uploader.remote_upload('bacon', f.path, 'text/plaintext')
      ensure
        f.close!
      end
      expect(RemoteAction.where(action: 'delete_retry').count).to eq(0)
    end

    it "is cancelled when the same key is uploaded again under its leading-slash spelling" do
      RemoteAction.create!(action: 'delete_retry', path: 'extras/abc/data-x.json', act_at: 1.hour.ago)
      expect(Uploader).to receive(:remote_upload_params).and_return(upload_params: {}, upload_url: 'http://www.upload.com/', post_url: 'http://www.upload.com/')
      expect(Typhoeus).to receive(:post).and_return(OpenStruct.new(:success? => true))
      f = Tempfile.new('stash')
      begin
        Uploader.remote_upload('/extras/abc/data-x.json', f.path, 'text/plaintext')
      ensure
        f.close!
      end
      expect(RemoteAction.where(action: 'delete_retry').count).to eq(0)
    end

    it "forwards the stored checksum, so a mismatched object is not deleted" do
      s3_client = instance_double(Aws::S3::Client)
      allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
      head = Aws::S3::Types::HeadObjectOutput.new(etag: 'remote_checksum', expiration: "expiry-date=\"#{7.days.from_now.iso8601}\"")
      expect(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: key).and_return(head)
      expect(s3_client).to_not receive(:delete_object)
      expect(Uploader.retry_remote_delete('delete_retry', key, 'stored_checksum', 2.days.ago.to_i)).to eq(false)
    end

    it "drops the retry without deleting when a record uses the object again" do
      ButtonImage.create!(url: "https://#{uploads_bucket}.s3.amazonaws.com/#{key}")
      allow(Rails.logger).to receive(:warn)
      expect(Aws::S3::Client).to_not receive(:new)
      expect(Uploader.retry_remote_delete('delete_retry', key, nil, 2.days.ago.to_i)).to eq(false)
      expect(RemoteAction.count).to eq(0)
      expect(Rails.logger).to have_received(:warn).with(/in use again/)
    end

    # The row is the only record of the deferred delete: removed at enqueue, a lost job or a failed
    # S3 call lost the delete. It is kept (pushed out a day) until the retry completes.
    it "keeps a due retry row through the hourly batch until the retry deletes the object" do
      ra = RemoteAction.create!(action: 'delete_retry', path: key, act_at: 1.hour.ago)
      Uploader.remote_remove_batch
      expect(RemoteAction.where(id: ra.id).count).to eq(1)
      expect(ra.reload.act_at).to be > 23.hours.from_now
      s3_client = instance_double(Aws::S3::Client)
      allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
      expect(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: key).and_return(Aws::S3::Types::HeadObjectOutput.new)
      expect(s3_client).to receive(:delete_object).with(bucket: uploads_bucket, key: key).and_return(true)
      expect(Uploader.retry_remote_delete('delete_retry', key, nil, ra.created_at.to_i)).to eq(true)
      expect(RemoteAction.where(id: ra.id).count).to eq(0)
    end

    # The family removal rescues and logs each failed key delete, so a retry whose deletes failed
    # used to complete and drop its row, leaving those thumbnails in S3 with nothing to retry them.
    describe "a thumbnail family retry whose key deletes fail" do
      let(:stem) { 'videos/1/2/3/1_5-familyv1723500000.mp4' }
      let(:s3_client) { instance_double(Aws::S3::Client) }

      def family_retry_with_listing
        ra = RemoteAction.create!(action: 'delete_thumbnail_family_retry', path: stem, extra: 'UserVideo::1_5', act_at: 1.hour.ago)
        allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
        allow(s3_client).to receive(:list_objects_v2).and_return(
          Aws::S3::Types::ListObjectsV2Output.new(contents: [
            Aws::S3::Types::Object.new(key: "#{stem}.00001.png"),
            Aws::S3::Types::Object.new(key: "#{stem}.00002.jpg")
          ])
        )
        allow(s3_client).to receive(:head_object).and_return(Aws::S3::Types::HeadObjectOutput.new)
        allow(Rails.logger).to receive(:error)
        ra
      end

      it "keeps its row when one key delete fails" do
        ra = family_retry_with_listing
        allow(s3_client).to receive(:delete_object).with(bucket: uploads_bucket, key: "#{stem}.00001.png").and_return(true)
        allow(s3_client).to receive(:delete_object).with(bucket: uploads_bucket, key: "#{stem}.00002.jpg").and_raise(Aws::S3::Errors::ServiceError.new(nil, 'throttled'))

        expect(Uploader.retry_remote_delete('delete_thumbnail_family_retry', stem, 'UserVideo::1_5', ra.created_at.to_i)).to eq(false)

        expect(RemoteAction.where(id: ra.id).count).to eq(1)
      end

      it "keeps its row when a guessed delete fails after listing fails" do
        ra = family_retry_with_listing
        allow(s3_client).to receive(:list_objects_v2).and_raise(Aws::S3::Errors::ServiceError.new(nil, 'denied'))
        allow(s3_client).to receive(:head_object).and_raise(Aws::S3::Errors::NotFound.new(nil, 'absent'))
        allow(s3_client).to receive(:head_object).with(bucket: uploads_bucket, key: "#{stem}.00001.png").and_return(Aws::S3::Types::HeadObjectOutput.new)
        allow(s3_client).to receive(:delete_object).and_raise(Aws::S3::Errors::ServiceError.new(nil, 'throttled'))

        Uploader.retry_remote_delete('delete_thumbnail_family_retry', stem, 'UserVideo::1_5', ra.created_at.to_i)

        expect(RemoteAction.where(id: ra.id).count).to eq(1)
      end

      it "drops its row when every key delete succeeds" do
        ra = family_retry_with_listing
        allow(s3_client).to receive(:delete_object).and_return(true)

        expect(Uploader.retry_remote_delete('delete_thumbnail_family_retry', stem, 'UserVideo::1_5', ra.created_at.to_i)).to eq(true)

        expect(RemoteAction.where(id: ra.id).count).to eq(0)
      end
    end

    it "keeps a due thumbnail family retry row through the hourly batch until the family removal completes" do
      stem = 'videos/1/2/3/1_5-familyv1723500000.mp4'
      ra = RemoteAction.create!(action: 'delete_thumbnail_family_retry', path: stem, extra: 'UserVideo::1_5', act_at: 1.hour.ago)
      Uploader.remote_remove_batch
      expect(RemoteAction.where(id: ra.id).count).to eq(1)
      expect(Uploader).to receive(:remote_remove_thumbnail_family).with(stem, 'UserVideo', '1_5')
      Uploader.retry_remote_delete('delete_thumbnail_family_retry', stem, 'UserVideo::1_5', ra.created_at.to_i)
      expect(RemoteAction.where(id: ra.id).count).to eq(0)
    end

    it "keeps the retry row when the S3 delete raises" do
      ra = RemoteAction.create!(action: 'delete_retry', path: key, act_at: 1.hour.ago)
      s3_client = instance_double(Aws::S3::Client)
      allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
      allow(s3_client).to receive(:head_object).and_return(Aws::S3::Types::HeadObjectOutput.new)
      allow(s3_client).to receive(:delete_object).and_raise(Aws::S3::Errors::ServiceError.new(nil, 'denied'))
      expect { Uploader.retry_remote_delete('delete_retry', key, nil, ra.created_at.to_i) }.to raise_error(Aws::S3::Errors::ServiceError)
      expect(RemoteAction.where(id: ra.id).count).to eq(1)
    end
  end

  # With no AWS credentials set, the "configured?" checks must see them as missing. The key helpers
  # return '' when unset, and '' is truthy, so the checks used to pass and the S3 SDK raised
  # MissingCredentialsError instead of the method's "not configured" answer.
  describe "with no AWS credentials" do
    env_wrap('AWS_KEY' => nil, 'AWS_SECRET' => nil, 'AWS_ACCESS_KEY_ID' => nil, 'AWS_SECRET_ACCESS_KEY' => nil, 'UPLOADS_S3_BUCKET' => 'spec-uploads') do
      before(:each) { Uploader.instance_variable_set('@remote_upload_config', nil) }
      after(:each) { Uploader.instance_variable_set('@remote_upload_config', nil) }

      it "presigned_url_for_uploads answers nil without building an S3 client" do
        expect(Aws::S3::Client).to_not receive(:new)
        expect(Uploader.presigned_url_for_uploads('extras/x.json')).to eq(nil)
      end

      it "check_existing_upload answers not found without building an S3 client" do
        expect(Aws::S3::Client).to_not receive(:new)
        expect(Uploader.check_existing_upload('extras/x.json')).to eq({found: false})
      end

      it "invalidate_cdn answers false without building a CloudFront client" do
        expect(Aws::CloudFront::Client).to_not receive(:new)
        expect(Uploader.invalidate_cdn('extras/x.json')).to eq(false)
      end

      # the browser upload would 403 later; say so before handing out the form
      it "client_upload_params raises instead of signing a form the client cannot use" do
        allow(Uploader).to receive(:client_uploads_configured?).and_call_original
        allow(Uploader).to receive(:remote_upload_params).and_call_original
        expect { Uploader.client_upload_params('imports/sounds/1_1/upload-x.zip', 'application/zip') }.to raise_error(Uploader::RemoteCredentialsMissing)
      end

      it "remote_upload_params still answers for URL-only callers" do
        allow(Uploader).to receive(:remote_upload_params).and_call_original
        expect(Uploader.remote_upload_params('sounds/1/2/a-b.mp3', 'audio/mpeg')[:upload_url]).to eq('https://spec-uploads.s3.amazonaws.com/')
      end

      it "signed_internal_url hands back the URL unsigned without building an S3 client" do
        expect(Aws::S3::Client).to_not receive(:new)
        url = 'https://spec-uploads.s3.amazonaws.com/extras/x.json'
        expect(Uploader.signed_internal_url(url)).to eq(url)
      end

      # deleting user data is required (retention, erasure requests): when it cannot happen, it must
      # not be skipped in silence, and it must not be lost (callers have already dropped the pointer)
      it "remote_remove logs, records exactly one pending retry for the path, and raises, without building an S3 client" do
        allow(Rails.logger).to receive(:error)
        expect(Aws::S3::Client).to_not receive(:new)
        expect { Uploader.remote_remove('extras/x.json', 'checksum') }.to raise_error(Uploader::RemoteCredentialsMissing)
        expect(Rails.logger).to have_received(:error).with(/remote_remove: S3 credentials or bucket not configured/)
        expect { Uploader.remote_remove('extras/x.json', 'checksum') }.to raise_error(Uploader::RemoteCredentialsMissing)
        retries = RemoteAction.where(action: 'delete_retry', path: 'extras/x.json')
        expect(retries.count).to eq(1)
        expect(retries.first.extra).to eq('checksum')
        expect(retries.first.act_at).to be > 23.hours.from_now
      end

      it "remote_remove_thumbnail_family records one pending retry for the stem and raises, without building an S3 client" do
        allow(Rails.logger).to receive(:error)
        expect(Aws::S3::Client).to_not receive(:new)
        stem = 'videos/1/2/3/1_5-familyv1723500000.mp4'
        2.times do
          expect { Uploader.remote_remove_thumbnail_family(stem, 'UserVideo', '1_5') }.to raise_error(Uploader::RemoteCredentialsMissing)
        end
        retries = RemoteAction.where(action: 'delete_thumbnail_family_retry', path: stem)
        expect(retries.count).to eq(1)
        expect(retries.first.extra).to eq('UserVideo::1_5')
        expect(RemoteAction.where(action: 'delete_retry').count).to eq(0)
      end

      it "retry_remote_delete keeps the retry pending under its first request time, without raising" do
        allow(Rails.logger).to receive(:error)
        expect(Aws::S3::Client).to_not receive(:new)
        first_requested_at = 2.days.ago.to_i
        expect(Uploader.retry_remote_delete('delete_retry', 'extras/x.json', nil, first_requested_at)).to eq(nil)
        ra = RemoteAction.find_by(action: 'delete_retry', path: 'extras/x.json')
        expect(ra.created_at.to_i).to eq(first_requested_at)
        expect(ra.act_at).to be > 23.hours.from_now
      end

      # the retry job can run before remote_remove_batch deletes the rows it processed
      it "a retry run inline by the batch stays pending under its first request time" do
        allow(Rails.logger).to receive(:error)
        first_requested_at = 2.days.ago.change(usec: 0)
        RemoteAction.create!(action: 'delete_retry', path: 'extras/x.json', act_at: 1.hour.ago, created_at: first_requested_at)
        allow(Worker).to receive(:schedule_for) { |_queue, klass, method_name, *args| klass.send(method_name, *args) }
        expect(Uploader.remote_remove_batch).to eq(0)
        rows = RemoteAction.where(action: 'delete_retry', path: 'extras/x.json')
        expect(rows.count).to eq(1)
        expect(rows.first.created_at.to_i).to eq(first_requested_at.to_i)
        expect(rows.first.act_at).to be > 23.hours.from_now
      end

      it "a retry row kept by the batch stays recorded under its first request time until the retry completes" do
        allow(Rails.logger).to receive(:error)
        first_requested_at = 2.days.ago.change(usec: 0)
        RemoteAction.create!(action: 'delete_retry', path: 'extras/x.json', act_at: 1.hour.ago, created_at: first_requested_at)
        expect(Uploader.remote_remove_batch).to eq(0)
        expect(RemoteAction.count).to eq(1)
        Worker.process_queues
        rows = RemoteAction.where(action: 'delete_retry', path: 'extras/x.json')
        expect(rows.count).to eq(1)
        expect(rows.first.created_at.to_i).to eq(first_requested_at.to_i)
      end

      it "the 3-month purge reports dropped delete retries by count, without paths" do
        allow(Rails.logger).to receive(:error)
        RemoteAction.create!(action: 'delete_retry', path: 'extras/x.json', act_at: 1.day.from_now, created_at: 4.months.ago)
        RemoteAction.create!(action: 'delete_thumbnail_family_retry', path: 'videos/1/2/3/a-b.mp4', act_at: 1.day.from_now, created_at: 4.months.ago)
        expect(AuditEvent).to receive(:log_command).with('system', hash_including('type' => 'remote_delete_retries_purged', 'counts' => {'delete_retry' => 1, 'delete_thumbnail_family_retry' => 1}))
        Uploader.remote_remove_batch
        expect(RemoteAction.count).to eq(0)
        expect(Rails.logger).to have_received(:error).with(/purging 2 delete retries/)
        expect(Rails.logger).to_not have_received(:error).with(/extras\/x\.json/)
      end

      it "remote_remove_upload_path logs that the delete was skipped, without building an S3 client" do
        allow(Rails.logger).to receive(:error)
        expect(Aws::S3::Client).to_not receive(:new)
        expect(Uploader.remote_remove_upload_path('beta_feedback_recordings/2026/10/09/abc.webm')).to eq(nil)
        expect(Rails.logger).to have_received(:error).with(/remote_remove_upload_path: S3 credentials or bucket not configured/)
      end
    end
  end

  # No bucket means S3 is not set up at all (local, CI): as on develop, answer nil and record nothing.
  describe "with no uploads bucket" do
    env_wrap('AWS_KEY' => nil, 'AWS_SECRET' => nil, 'AWS_ACCESS_KEY_ID' => nil, 'AWS_SECRET_ACCESS_KEY' => nil, 'UPLOADS_S3_BUCKET' => nil) do
      before(:each) { Uploader.instance_variable_set('@remote_upload_config', nil) }
      after(:each) { Uploader.instance_variable_set('@remote_upload_config', nil) }

      it "remote_remove logs and answers nil without recording a retry" do
        allow(Rails.logger).to receive(:error)
        expect(Uploader.remote_remove('extras/x.json', 'checksum')).to eq(nil)
        expect(Uploader.remote_remove_thumbnail_family('videos/1/2/3/1_5-familyv1723500000.mp4', 'UserVideo', '1_5')).to eq(nil)
        expect(RemoteAction.count).to eq(0)
        expect(Rails.logger).to have_received(:error).with(/remote_remove: S3 credentials or bucket not configured/)
      end
    end
  end

  describe "remote_remove_transcode_family" do
    let(:bucket) { 'spec-uploads-for-transcode-family' }
    let(:sound_stem) { "sounds/1/2/3/1_123_abc-#{'a' * 128}" }
    let(:video_stem) { "videos/1/2/3/1_123_abc-#{'a' * 128}" }
    let(:s3_client) { instance_double(Aws::S3::Client) }

    before do
      Uploader.instance_variable_set('@remote_upload_config', nil)
      allow(Uploader).to receive(:remote_upload_config).and_return({
        access_key: 'test_key', secret: 'test_secret', bucket_name: bucket, static_bucket_name: 'spec-static'
      })
      allow(Aws::S3::Client).to receive(:new).and_return(s3_client)
      allow(Rails.logger).to receive(:error)
      allow(Rails.logger).to receive(:info)
      Setting.set('transcode_sweep_delete', 'true')
    end

    def tombstone(stem, created_at=2.days.ago)
      RemoteAction.create!(action: 'transcode_family_sweep', path: stem, extra: 'ButtonSound::1_123', act_at: 1.day.from_now, created_at: created_at)
    end

    def listing(stem, keys)
      expect(s3_client).to receive(:list_objects_v2).with(bucket: bucket, prefix: stem, max_keys: 1000, continuation_token: nil).and_return(
        Aws::S3::Types::ListObjectsV2Output.new(contents: keys.map { |k| Aws::S3::Types::Object.new(key: k) })
      )
    end

    def expect_delete(key)
      expect(s3_client).to receive(:head_object).with(bucket: bucket, key: key).and_return(Aws::S3::Types::HeadObjectOutput.new)
      expect(s3_client).to receive(:delete_object).with(bucket: bucket, key: key).and_return(true)
    end

    def expect_no_logged_stem(stem)
      expect(Rails.logger).to_not have_received(:error).with(/#{Regexp.escape(stem)}/)
      expect(Rails.logger).to_not have_received(:info).with(/#{Regexp.escape(stem)}/)
    end

    it "should delete a sound's transcode outputs, keep its original upload, and settle the row" do
      tombstone(sound_stem)
      retranscode = "#{sound_stem}v1723500000_1_123_abc-#{'c' * 128}v1723600000.mp3"
      listing(sound_stem, ["#{sound_stem}.wav", "#{sound_stem}v1723500000.mp3", "#{sound_stem}v1723500000.wav", retranscode])
      expect_delete("#{sound_stem}v1723500000.mp3")
      expect_delete("#{sound_stem}v1723500000.wav")
      expect_delete(retranscode)
      expect(Uploader.remote_remove_transcode_family(sound_stem, 'ButtonSound::1_123', 2.days.ago.to_i)).to eq(true)
      expect(RemoteAction.where(action: 'transcode_family_sweep').count).to eq(0)
      expect_no_logged_stem(sound_stem)
    end

    it "should delete a video's outputs and stills, but not sound-shaped names" do
      tombstone(video_stem)
      listing(video_stem, ["#{video_stem}v1.mp4", "#{video_stem}v1.mp4.0000001.jpg", "#{video_stem}v1.mp4.00001.png", "#{video_stem}v1.mp3"])
      expect_delete("#{video_stem}v1.mp4")
      expect_delete("#{video_stem}v1.mp4.0000001.jpg")
      expect_delete("#{video_stem}v1.mp4.00001.png")
      expect(s3_client).to_not receive(:delete_object).with(bucket: bucket, key: "#{video_stem}v1.mp3")
      Uploader.remote_remove_transcode_family(video_stem, 'UserVideo::1_123', 2.days.ago.to_i)
      # an unexpected name under the stem keeps the row and is reported by count
      expect(RemoteAction.where(action: 'transcode_family_sweep').count).to eq(1)
      expect(Rails.logger).to have_received(:error).with(/unmatched=1/)
    end

    it "should keep the row, delete nothing it does not recognise, and report names that only start like ours" do
      tombstone(sound_stem)
      listing(sound_stem, ["#{sound_stem}vx.mp3", "#{sound_stem}v1.mp3.bak", "#{sound_stem}v1.mp4"])
      expect(s3_client).to_not receive(:head_object)
      expect(s3_client).to_not receive(:delete_object)
      Uploader.remote_remove_transcode_family(sound_stem, 'ButtonSound::1_123', 2.days.ago.to_i)
      expect(RemoteAction.where(action: 'transcode_family_sweep').count).to eq(1)
      expect(Rails.logger).to have_received(:error).with(/owner=ButtonSound::1_123 .*unmatched=3/)
      expect_no_logged_stem(sound_stem)
    end

    # A content type MIME::Types has no extension for (audio/mp3, every TTS sound) stores the
    # original at exactly the stem (uploadable.rb:52-61).
    it "should treat an original stored at exactly the stem as the original, and settle the row" do
      tombstone(sound_stem)
      listing(sound_stem, [sound_stem, "#{sound_stem}v1.mp3"])
      expect_delete("#{sound_stem}v1.mp3")
      expect(s3_client).to_not receive(:delete_object).with(bucket: bucket, key: sound_stem)
      expect(Uploader.remote_remove_transcode_family(sound_stem, 'ButtonSound::1_123', 2.days.ago.to_i)).to eq(true)
      expect(RemoteAction.where(action: 'transcode_family_sweep').count).to eq(0)
      expect(Rails.logger).to have_received(:info).with(/matched=1 deleted=1 in_use=0 failed=0 unmatched=0/)
    end

    it "should report an original stored at exactly the stem as no unexpected name in report-only mode" do
      Setting.set('transcode_sweep_delete', nil)
      tombstone(sound_stem)
      listing(sound_stem, [sound_stem, "#{sound_stem}v1.mp3"])
      expect(s3_client).to_not receive(:delete_object)
      expect(Uploader.remote_remove_transcode_family(sound_stem, 'ButtonSound::1_123', 2.days.ago.to_i)).to eq(true)
      expect(Rails.logger).to have_received(:info).with(/report-only owner=ButtonSound::1_123 matched=1 unmatched=0/)
    end

    it "should still report an unknown name with no extension" do
      tombstone(sound_stem)
      listing(sound_stem, [sound_stem, "#{sound_stem}v1", "#{sound_stem}x"])
      expect(s3_client).to_not receive(:head_object)
      expect(s3_client).to_not receive(:delete_object)
      Uploader.remote_remove_transcode_family(sound_stem, 'ButtonSound::1_123', 2.days.ago.to_i)
      expect(RemoteAction.where(action: 'transcode_family_sweep').count).to eq(1)
      expect(Rails.logger).to have_received(:error).with(/unmatched=2/)
    end

    it "should skip a key another record still uses" do
      tombstone(sound_stem)
      key = "#{sound_stem}v1.mp3"
      other = ButtonSound.create(:user => User.create, :settings => {}, :url => "https://#{bucket}.s3.amazonaws.com/#{key}")
      expect(other).to be_persisted
      listing(sound_stem, [key])
      expect(s3_client).to_not receive(:delete_object)
      expect(Uploader.remote_remove_transcode_family(sound_stem, 'ButtonSound::1_123', 2.days.ago.to_i)).to eq(true)
      expect(RemoteAction.where(action: 'transcode_family_sweep').count).to eq(0)
    end

    it "should keep the row until a sweep at least a day after the destroy" do
      tombstone(sound_stem, 1.hour.ago)
      listing(sound_stem, ["#{sound_stem}v1.mp3"])
      expect_delete("#{sound_stem}v1.mp3")
      expect(Uploader.remote_remove_transcode_family(sound_stem, 'ButtonSound::1_123', 1.hour.ago.to_i)).to eq(true)
      expect(RemoteAction.where(action: 'transcode_family_sweep').count).to eq(1)
    end

    it "should only count, delete nothing and keep the row while the delete switch is off" do
      Setting.set('transcode_sweep_delete', nil)
      tombstone(sound_stem)
      listing(sound_stem, ["#{sound_stem}v1.mp3"])
      expect(s3_client).to_not receive(:head_object)
      expect(s3_client).to_not receive(:delete_object)
      Uploader.remote_remove_transcode_family(sound_stem, 'ButtonSound::1_123', 2.days.ago.to_i)
      expect(RemoteAction.where(action: 'transcode_family_sweep').count).to eq(1)
      expect(Rails.logger).to have_received(:info).with(/report-only owner=ButtonSound::1_123 matched=1 unmatched=0/)
    end

    it "should stay report-only for any switch value but 'true'" do
      Setting.set('transcode_sweep_delete', 'false')
      tombstone(sound_stem)
      listing(sound_stem, ["#{sound_stem}v1.mp3"])
      expect(s3_client).to_not receive(:delete_object)
      Uploader.remote_remove_transcode_family(sound_stem, 'ButtonSound::1_123', 2.days.ago.to_i)
      expect(RemoteAction.where(action: 'transcode_family_sweep').count).to eq(1)
    end

    it "should delete a re-transcoded video's still, which the scary-delete guard must accept" do
      tombstone(video_stem)
      still = "#{video_stem}v1_1_123_abc-#{'c' * 128}v2.mp4.0000001.jpg"
      listing(video_stem, [still])
      expect_delete(still)
      expect(Uploader.remote_remove_transcode_family(video_stem, 'UserVideo::1_123', 2.days.ago.to_i)).to eq(true)
      expect(RemoteAction.where(action: 'transcode_family_sweep').count).to eq(0)
    end

    it "should drop the row without listing when its owner is a live record with this stem" do
      owner = ButtonSound.create(:user => User.create, :settings => {})
      stem = owner.file_path + owner.file_prefix
      tombstone(stem)
      expect(s3_client).to_not receive(:list_objects_v2)
      expect(Uploader.remote_remove_transcode_family(stem, "ButtonSound::#{owner.global_id}", 2.days.ago.to_i)).to eq(false)
      expect(RemoteAction.where(action: 'transcode_family_sweep').count).to eq(0)
    end

    it "should keep the row when the listing fails" do
      tombstone(sound_stem)
      expect(s3_client).to receive(:list_objects_v2).and_raise(Aws::S3::Errors::AccessDenied.new(nil, 'denied'))
      expect(Uploader.remote_remove_transcode_family(sound_stem, 'ButtonSound::1_123', 2.days.ago.to_i)).to eq(false)
      expect(RemoteAction.where(action: 'transcode_family_sweep').count).to eq(1)
      expect_no_logged_stem(sound_stem)
    end

    it "should keep the row when a delete fails, and log without the key" do
      tombstone(sound_stem)
      listing(sound_stem, ["#{sound_stem}v1.mp3", "#{sound_stem}v1.wav"])
      expect(s3_client).to receive(:head_object).with(bucket: bucket, key: "#{sound_stem}v1.mp3").and_raise(Aws::S3::Errors::AccessDenied.new(nil, 'denied'))
      expect_delete("#{sound_stem}v1.wav")
      expect(Uploader.remote_remove_transcode_family(sound_stem, 'ButtonSound::1_123', 2.days.ago.to_i)).to eq(false)
      expect(RemoteAction.where(action: 'transcode_family_sweep').count).to eq(1)
      expect_no_logged_stem(sound_stem)
    end

    it "should let only record-shaped re-transcode names past the scary-delete guard" do
      hex = 'c' * 128
      expect(Uploader.transcoded_output_chain_key?("#{sound_stem}v1_1_123_abc-#{hex}v2.mp3")).to eq(true)
      expect(Uploader.transcoded_output_chain_key?("#{video_stem}v1_1_123_abc-#{hex}v2_1_123_abc-#{hex}v3.mp4")).to eq(true)
      expect(Uploader.transcoded_output_chain_key?("#{sound_stem}v1.mp3")).to eq(false)
      expect(Uploader.transcoded_output_chain_key?("#{sound_stem}v1_x-yv2.mp3")).to eq(false)
      expect(Uploader.transcoded_output_chain_key?("images/1/2/1_123_abc-#{'a' * 128}v1_1_123_abc-#{hex}v2.mp3")).to eq(false)
      expect(Uploader.transcoded_output_chain_key?("#{sound_stem}v1_1_123_abc-#{hex}v2.mp3/../x")).to eq(false)
      expect { Uploader.remote_remove("sounds/x_1-#{hex}v1_y-zv2.mp3") }.to raise_error(/scary delete/)
    end

    it "should drop a row whose stem is not a record stem, without listing" do
      tombstone('sounds/')
      expect(s3_client).to_not receive(:list_objects_v2)
      expect(Uploader.remote_remove_transcode_family('sounds/', 'ButtonSound::1_123', 2.days.ago.to_i)).to eq(false)
      expect(RemoteAction.where(action: 'transcode_family_sweep').count).to eq(0)
    end

    it "should drop the row when no uploads bucket is configured, and keep it when only credentials are missing" do
      tombstone(sound_stem)
      allow(Uploader).to receive(:remote_upload_config).and_return({access_key: '', secret: '', bucket_name: bucket})
      expect(s3_client).to_not receive(:list_objects_v2)
      expect { Uploader.remote_remove_transcode_family(sound_stem, 'ButtonSound::1_123', 2.days.ago.to_i) }.to_not raise_error
      expect(RemoteAction.where(action: 'transcode_family_sweep').count).to eq(1)
      allow(Uploader).to receive(:remote_upload_config).and_return({access_key: 'k', secret: 's', bucket_name: ''})
      Uploader.remote_remove_transcode_family(sound_stem, 'ButtonSound::1_123', 2.days.ago.to_i)
      expect(RemoteAction.where(action: 'transcode_family_sweep').count).to eq(0)
    end
  end
end
