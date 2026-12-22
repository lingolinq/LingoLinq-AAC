require 'spec_helper'

describe Api::SearchController, :type => :controller do
  describe "symbols" do
    it "should require api token" do
      get :symbols, params: {:q => 'hat'}
      assert_missing_token
    end
    
    it "should make an opensymbols api call and return the adjusted results" do
      token_user
      list = [
        {'extension' => 'png', 'content_type' => 'image/png', 'name' => 'bob', 'thumbnail_url' => nil},
        {'extension' => 'gif', 'content_type' => 'image/gif', 'name' => 'fred', 'thumbnail_url' => nil}
      ]
      expect(Uploader).to receive(:find_images).with('hat', 'opensymbols', 'en', @user, nil, false, false).and_return(list)
      get :symbols, params: {:q => 'hat'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq(list)
    end
    
    it "should tally any search queries that have no results" do
      RedisInit.default.del('missing_symbols')
      token_user
      list2 = [
        {'extension' => 'png', 'content_type' => 'image/png', 'name' => 'bob', 'thumbnail_url' => nil},
        {'extension' => 'gif', 'content_type' => 'image/gif', 'name' => 'fred', 'thumbnail_url' => nil}
      ]
      expect(Uploader).to receive(:find_images).with('hat', 'opensymbols', 'en', @user, nil, false, false).and_return([])
      expect(Uploader).to receive(:find_images).with('hats', 'opensymbols', 'en', @user, nil, false, false).and_return(list2)
      get :symbols, params: {:q => 'hat'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq([])
      get :symbols, params: {:q => 'hats'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json.length).to eq(2)
      
      hash = RedisInit.default.hgetall('missing_symbols')
      expect(hash).not_to eq(nil)
      expect(hash['hat']).to eq('1')
      expect(hash['hats']).to eq(nil)
    end

    # #1399 section 2C: an upstream symbol-service failure used to reach the browser as 200 [],
    # which Button Settings shows as "No results found" and the automatic symbol treats as no symbol.
    def stub_opensymbols_v1(code, body)
      allow(ENV).to receive(:[]).and_call_original
      allow(ENV).to receive(:[]).with('OPENSYMBOLS_SECRET').and_return(nil)
      allow(ENV).to receive(:[]).with('OPENSYMBOLS_TOKEN').and_return('test_token')
      res = OpenStruct.new(code: code, body: body, timed_out?: false, success?: code < 400)
      expect(Typhoeus).to receive(:get).and_return(res)
    end

    it "should answer with an error when the symbol service fails, not an empty list" do
      token_user
      RedisInit.default.hdel('missing_symbols', 'kite')
      stub_opensymbols_v1(503, 'busy')
      get :symbols, params: {:q => 'kite'}
      expect(response.status).to eq(503)
      expect(JSON.parse(response.body)['error']).to eq('symbol search failed')
      # An outage is not a missing symbol.
      expect(RedisInit.default.hget('missing_symbols', 'kite')).to eq(nil)
    end

    it "should still answer 200 with an empty list when the symbol service finds nothing" do
      token_user
      stub_opensymbols_v1(200, '[]')
      get :symbols, params: {:q => 'zzqx'}
      expect(response).to be_successful
      expect(JSON.parse(response.body)).to eq([])
    end

    it 'should not allow searching for pcs symbols if not allowed' do
      token_user
      @user.settings['extras_disabled'] = true
      @user.save
      list = [
        {'extension' => 'png', 'name' => 'bob'},
        {'extension' => 'gif', 'name' => 'fred'}
      ]
      res = OpenStruct.new(:body => list.to_json)
      get :symbols, params: {:q => 'hat premium_repo:pcs'}
      assert_error('premium search not allowed')
    end

    it "should search for pcs symbols if allowed" do
      token_user
      User.purchase_extras({'premium_symbols' => true, 'user_id' => @user.global_id})
      list = [
        {'extension' => 'png', 'protected' => true, 'protected_source' => 'pcs', 'content_type' => 'image/png', 'name' => 'bob', 'thumbnail_url' => nil},
        {'extension' => 'gif', 'protected' => true, 'protected_source' => 'pcs', 'content_type' => 'image/gif', 'name' => 'fred', 'thumbnail_url' => nil}
      ]
      expect(Uploader).to receive(:find_images).with('hat ', 'pcs', 'en', @user, nil, false, false).and_return(list)
      get :symbols, params: {:q => 'hat premium_repo:pcs'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq(list)
    end

    it 'should not allow searching for symbolstix symbols if not allowed' do
      token_user
      @user.settings['extras_disabled'] = true
      @user.save
      list = [
        {'extension' => 'png', 'name' => 'bob'},
        {'extension' => 'gif', 'name' => 'fred'}
      ]
      res = OpenStruct.new(:body => list.to_json)
      get :symbols, params: {:q => 'hat premium_repo:symbolstix'}
      assert_error('premium search not allowed')
    end

    it "should search for symbolstix symbols if allowed" do
      token_user
      User.purchase_extras({'premium_symbols' => true, 'user_id' => @user.global_id})
      list = [
        {'extension' => 'png', 'protected' => true, 'protected_source' => 'symbolstix', 'content_type' => 'image/png', 'name' => 'bob', 'thumbnail_url' => nil},
        {'extension' => 'gif', 'protected' => true, 'protected_source' => 'symbolstix', 'content_type' => 'image/gif', 'name' => 'fred', 'thumbnail_url' => nil}
      ]
      expect(Uploader).to receive(:find_images).with('hat ', 'symbolstix', 'en', @user, nil, false, false).and_return(list)
      get :symbols, params: {:q => 'hat premium_repo:symbolstix'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq(list)
    end

    it "should search for pcs symbols if not allowed for the user but for the referenced supervisee" do
      token_user
      u = User.create
      User.purchase_extras({'premium_symbols' => true, 'user_id' => u.global_id})
      u.reload
      expect(u.subscription_hash['extras_enabled']).to eq(true)
      User.link_supervisor_to_user(@user, u, nil, true)
      Worker.process_queues
      list = [
        {'extension' => 'png', 'protected' => true, 'protected_source' => 'pcs', 'content_type' => 'image/png', 'name' => 'bob', 'thumbnail_url' => nil},
        {'extension' => 'gif', 'protected' => true, 'protected_source' => 'pcs', 'content_type' => 'image/gif', 'name' => 'fred', 'thumbnail_url' => nil}
      ]
      expect(Uploader).to receive(:find_images).with('hat ', 'pcs', 'en', @user, nil, false, false).and_return(list)
      get :symbols, params: {:q => 'hat premium_repo:pcs', :user_name => u.user_name}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq(list)
    end

    it "should mark protected symbols as such when found via search" do
      token_user
      User.purchase_extras({'premium_symbols' => true, 'user_id' => @user.global_id})
      list = [
        {'extension' => 'png', 'protected' => true, 'protected_source' => 'pcs', 'content_type' => 'image/png', 'name' => 'bob', 'thumbnail_url' => nil},
        {'extension' => 'gif', 'protected' => true, 'protected_source' => 'pcs', 'content_type' => 'image/gif', 'name' => 'fred', 'thumbnail_url' => nil}
      ]
      expect(Uploader).to receive(:find_images).with('hat ', 'pcs', 'en', @user, nil, false, false).and_return(list)
      get :symbols, params: {:q => 'hat premium_repo:pcs'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq(list)
    end
  end
  
  describe "protected_symbols" do
    it "should require api token" do
      get :protected_symbols, params: {:q => 'hats'}
      assert_missing_token
    end
    
    it "should require access to the integration" do
      token_user
      get :protected_symbols, params: {:q => 'hats'}
      assert_unauthorized
    end
    
    it "should return a result if authorized" do
      token_user
      expect(Uploader).to receive(:find_images).with('gerbils', 'lessonpix', 'en', @user, @user).and_return([])
      get :protected_symbols, params: {:q => 'gerbils', :library => 'lessonpix'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq([])
    end
    
    it "should check for the existence of a user if specified" do
      token_user
      get :protected_symbols, params: {:q => 'feather', :user_name => 'nobody'}
      assert_not_found('nobody')
    end
    
    it "should check for edit permission for the user if specified" do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u, nil, false)
      get :protected_symbols, params: {:q => 'walrus', :user_name => u.user_name}
      assert_unauthorized
    end
    
    it "should allow searching on behalf of an authorized user" do
      token_user
      u = User.create
      expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return({'pid' =>  '1', 'username' => 'bob', 'token' => 'asdf'})
      expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=1&username=bob&token=asdf&word=snowman&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new({body: [
      ].to_json}))
      User.link_supervisor_to_user(@user, u, nil, true)
      get :protected_symbols, params: {:q => 'snowman', :library => 'lessonpix', :user_name => u.user_name}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq([])
    end

    it "should allow searching LessonPix without an integration if premium symbols are enabled" do
      uid = ENV['LESSONPIX_USER']
      md5 = ENV['LESSONPIX_MD5']
      sec = ENV['LESSONPIX_SECRET']
      pid = ENV['LESSONPIX_PID']
      begin
        ENV['LESSONPIX_USER'] = 'bacon'
        ENV['LESSONPIX_MD5'] = '24tq3tq24t23r1'
        ENV['LESSONPIX_SECRET'] = 'test_secret'
        ENV['LESSONPIX_PID'] = '99' if ENV['LESSONPIX_PID'].blank?
        token_user
        u = User.create
        User.purchase_extras({'premium_symbols' => true, 'user_id' => u.global_id})
        token = Digest::MD5.hexdigest('24tq3tq24t23r1' + ENV['LESSONPIX_SECRET'])
        expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=#{ENV['LESSONPIX_PID']}&username=bacon&token=#{token}&word=snowman&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new({body: [
        ].to_json}))
        User.link_supervisor_to_user(@user, u.reload, nil, true)
        get :protected_symbols, params: {:q => 'snowman', :library => 'lessonpix', :user_name => u.user_name}
        expect(response).to be_successful
        json = JSON.parse(response.body)
        expect(json).to eq([])
      ensure
        ENV['LESSONPIX_USER'] = uid
        ENV['LESSONPIX_MD5'] = md5
        ENV['LESSONPIX_SECRET'] = sec
        ENV['LESSONPIX_PID'] = pid
      end
    end

    it "should fall back to api user if authorized user isn't authorized" do
      token_user
      u = User.create
      expect(Uploader).to receive(:lessonpix_credentials).with(@user).and_return({'pid' =>  '1', 'username' => 'bob', 'token' => 'asdf'})
      expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return(nil)
      expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=1&username=bob&token=asdf&word=snowman&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new({body: [
      ].to_json}))
      User.link_supervisor_to_user(@user, u, nil, true)
      get :protected_symbols, params: {:q => 'snowman', :library => 'lessonpix', :user_name => u.user_name}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq([])
    end

    it "should fall back to api user if authorized user has expired lessonpix account" do
      token_user
      u = User.create
      expect(Uploader).to receive(:lessonpix_credentials).with(@user).and_return({'pid' =>  '1', 'username' => 'bob', 'token' => 'asdf'})
      expect(Uploader).to receive(:lessonpix_credentials).with(u).and_return({'pid' =>  '1', 'username' => 'sue', 'token' => 'jkl'})
      expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=1&username=bob&token=asdf&word=snowman&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new({body: [
      ].to_json}))
      expect(Typhoeus).to receive(:get).with("https://lessonpix.com/apiKWSearch.php?pid=1&username=sue&token=jkl&word=snowman&fmt=json&allstyles=n&limit=30", {timeout: 5, followlocation: true}).and_return(OpenStruct.new({body: "Unknown User"}))
      User.link_supervisor_to_user(@user, u, nil, true)
      get :protected_symbols, params: {:q => 'snowman', :library => 'lessonpix', :user_name => u.user_name}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq([])
    end

    it 'should search for symbols' do
      token_user
      expect(Uploader).to receive(:find_images).with('cheese', 'some_library', 'en', @user, @user).and_return([
        {
          'url' => 'http://www.example.com/pic1.png',
          'content_type' => 'image/png',
          'name' => 'my pic',
          'width' => 200,
          'height' => 200,
          'protected' => true,
          'license' => {
            'type' => 'public_domain',
            'author_name' => 'bob',
            'author_url' => 'http://www.example.com/bob',
            'source_url' => 'http://www.example.com/bob/pic1'
          }
        },
        {
          'url' => 'http://www.example.com/pic2.jpg',
          'content_type' => 'image/jpeg',
          'name' => 'my pic',
          'width' => 300,
          'height' => 300,
          'protected' => true,
          'license' => {
            'type' => 'private',
            'author_name' => 'fred',
            'author_url' => 'http://www.example.com/fred',
            'source_url' => 'http://www.example.com/fred/pic2',
            'copyright_notice_url' => 'http://www.example.com/c'
          }
        }
      ])
      get 'protected_symbols', params: {'q' => 'cheese', 'library' => 'some_library'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq([
        {
         'image_url' => 'http://www.example.com/pic1.png',
         'thumbnail_url' => 'http://www.example.com/pic1.png',
         'content_type' => 'image/png',
         'name' => 'my pic',
         'width' => 200,
         'height' => 200,
         'external_id' => nil,
         'finding_user_name' => @user.user_name,
         'protected' => true,
         'protected_source' => 'some_library',
         'public' => false,
         'license' => 'public_domain',
         'author' => 'bob',
         'author_url' => 'http://www.example.com/bob',
         'source_url' => 'http://www.example.com/bob/pic1',
         'copyright_notice_url' => nil
        },
        {
         'image_url' => 'http://www.example.com/pic2.jpg',
         'thumbnail_url' => 'http://www.example.com/pic2.jpg',
         'content_type' => 'image/jpeg',
         'name' => 'my pic',
         'width' => 300,
         'height' => 300,
         'external_id' => nil,
         'finding_user_name' => @user.user_name,
         'protected' => true,
         'protected_source' => 'some_library',
         'public' => false,
         'license' => 'private',
         'author' => 'fred',
         'author_url' => 'http://www.example.com/fred',
         'source_url' => 'http://www.example.com/fred/pic2',
         'copyright_notice_url' => 'http://www.example.com/c'
        }
      ])
    end
  end
  
  describe "proxy" do
    class ProxyFakeRequest
      attr_reader :url

      def initialize(content_type: 'image/png', body: '12345', url: 'http://www.example.com/pic.png', return_code: nil)
        @content_type = content_type
        @body = body
        @url = url
        @return_code = return_code
      end

      def headers
        { 'Content-Type' => @content_type }
      end

      def on_headers(&block)
        @header_block = block
      end

      def on_body(&block)
        @body_block = block
      end

      def on_complete(&block)
        @complete_block = block
      end

      def run
        res = OpenStruct.new(success?: true, code: 200, headers: { 'Content-Type' => @content_type })
        @header_block.call(res)
        @body_block.call(@body)
        # A real Typhoeus response reports how the transfer ended; success? is false unless it is :ok
        # (typhoeus 1.5.0, response/status.rb:49).
        done = @return_code ? OpenStruct.new(success?: @return_code == :ok, code: 200, return_code: @return_code, headers: res.headers) : res
        @complete_block.call(done)
      end
    end

    def stub_proxy_request(content_type: 'image/png', body: '12345', url: 'http://www.example.com/pic.png', return_code: nil)
      req = ProxyFakeRequest.new(content_type: content_type, body: body, url: url, return_code: return_code)
      allow(SafeHttp).to receive(:build_typhoeus_request).and_return(req)
      req
    end

    it "should require api token" do
      get :proxy, params: {:url => 'http://www.example.com/pic.png'}
      assert_missing_token
    end
    
    it "should return content type and data-uri" do
      token_user
      stub_proxy_request
      get :proxy, params: {:url => 'http://www.example.com/pic.png'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['content_type']).to eq('image/png')
      expect(json['data']).to eq('data:image/png;base64,MTIzNDU=')
    end

    # The answer is built in one buffer to avoid extra copies of a large body (P18); its bytes stay those of
    # encoding the hash. The content type comes from the remote server, so it holds characters JSON escapes.
    it "should answer the same bytes as encoding the hash, for binary data and an unusual content type" do
      token_user
      body = ((0..255).map(&:chr).join.b * 41) + "\xFF\x00".b
      content_type = %q{image/png; name="a<b>&c\\d"} + " "
      stub_proxy_request(content_type: content_type, body: body)
      get :proxy, params: {:url => 'http://www.example.com/pic.png'}
      expect(response).to be_successful
      expect(response.media_type).to eq('application/json')
      expected = {content_type: content_type, data: "data:" + content_type + ";base64," + Base64.strict_encode64(body)}.to_json
      expect(response.body).to eq(expected)
    end

    it "should build its answer with the one-buffer builder" do
      token_user
      stub_proxy_request
      expect(controller).to receive(:proxy_answer_json).with('image/png', '12345').and_call_original
      get :proxy, params: {:url => 'http://www.example.com/pic.png'}
      expect(response).to be_successful
    end

    # Building the answer allocated about 5.6 times the body (the base64 string, the data string, the JSON).
    it "should build the answer without extra copies of the data" do
      body = Random.new(7).bytes(5 * 1024 * 1024)
      GC.start
      GC.disable
      begin
        before = GC.stat(:malloc_increase_bytes)
        json = controller.send(:proxy_answer_json, 'image/png', body)
        grown = GC.stat(:malloc_increase_bytes) - before
      ensure
        GC.enable
      end
      expect(json).to eq({content_type: 'image/png', data: "data:image/png;base64," + Base64.strict_encode64(body)}.to_json)
      expect(grown).to be < 2.5 * body.bytesize
      # One buffer of the exact size, not one grown by appending.
      require 'objspace'
      expect(ObjectSpace.memsize_of(json)).to be < json.bytesize + 64
    end

    # pack(buffer:) marks the whole string as 7-bit, so a non-ASCII content type (from the remote header) must
    # not leave a string whose length and hash disagree with its bytes.
    it "should give a correct string for a content type with non-ASCII characters" do
      content_type = 'image/png; name="é"'
      json = controller.send(:proxy_answer_json, content_type, "abc")
      expected = {content_type: content_type, data: "data:" + content_type + ";base64,YWJj"}.to_json
      expect(json).to eq(expected)
      expect(json.length).to eq(expected.length)
      expect(json.hash).to eq(expected.hash)
    end

    # JSON escapes U+2028, U+2029 and control characters to ASCII, so a content type holding them still takes the
    # one-buffer path; its bytes must stay those of encoding the hash (senior-dev review of #1597).
    it "should answer the same bytes for a content type with line separators and control characters" do
      content_type = "image/png; name=\"a\u2028b\u2029c\u0001d\u001fe\""
      json = controller.send(:proxy_answer_json, content_type, "\x00\xFFabc".b)
      expected = {content_type: content_type, data: "data:" + content_type + ";base64," + Base64.strict_encode64("\x00\xFFabc".b)}.to_json
      expect(json).to eq(expected)
      expect(json.ascii_only?).to eq(true)
    end

    # The remote header arrives as a binary string (Typhoeus header values are BINARY), so the same check
    # runs on that shape too.
    it "should give a correct string for a binary content type with non-ASCII bytes" do
      content_type = 'image/png; name="é"'.b
      json = controller.send(:proxy_answer_json, content_type, "abc")
      expected = {content_type: content_type, data: "data:" + content_type + ";base64,YWJj"}.to_json
      expect(json).to eq(expected)
      expect(json.length).to eq(expected.length)
      expect(json.hash).to eq(expected.hash)
    end

    # A download cut off part way still reports HTTP 200, with return_code :partial_file (or :recv_error).
    # The proxy accepted it, so the app saved a broken picture; with no file storage an iPad then keeps
    # reusing that copy (#1221).
    it "should reject a download that did not finish" do
      token_user
      stub_proxy_request(body: '0123456789', return_code: :partial_file)
      get :proxy, params: {:url => 'http://www.example.com/pic.png'}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to match(/did not finish/)
    end

    it "should reject a download whose connection failed part way" do
      token_user
      stub_proxy_request(body: '0123456789', return_code: :recv_error)
      get :proxy, params: {:url => 'http://www.example.com/pic.png'}
      expect(response).not_to be_successful
      expect(JSON.parse(response.body)['error']).to eq('Download did not finish (recv_error)')
    end

    # 504, not 400: a sync tries a picture again after a 5xx and gives up on a 4xx (passing_failure, sync_board_fallback.js).
    it "should report a download that ran out of time part way as a timeout" do
      token_user
      stub_proxy_request(body: '0123456789', return_code: :operation_timedout)
      get :proxy, params: {:url => 'http://www.example.com/pic.png'}
      expect(response).to have_http_status(504)
      expect(JSON.parse(response.body)['error']).to eq('Download timed out')
    end

    it "should report a server that never answered as a timeout" do
      token_user
      req = stub_proxy_request
      def req.run
        @complete_block.call(Typhoeus::Response.new(code: 0, return_code: :operation_timedout))
      end
      get :proxy, params: {:url => 'http://www.example.com/pic.png'}
      expect(response).to have_http_status(504)
      expect(JSON.parse(response.body)['error']).to eq('Download timed out')
    end

    it "should still answer 400 when the server could not be reached" do
      token_user
      req = stub_proxy_request
      def req.run
        @complete_block.call(Typhoeus::Response.new(code: 0, return_code: :couldnt_connect))
      end
      get :proxy, params: {:url => 'http://www.example.com/pic.png'}
      expect(response).to have_http_status(400)
      expect(JSON.parse(response.body)['error']).to eq('Bad file, 0')
    end

    it "should accept a download that finished" do
      token_user
      stub_proxy_request(return_code: :ok)
      get :proxy, params: {:url => 'http://www.example.com/pic.png'}
      expect(response).to be_successful
      expect(JSON.parse(response.body)['data']).to eq('data:image/png;base64,MTIzNDU=')
    end

    it "should return error response if there are unexpected problems" do
      token_user
      expect(controller).to receive(:get_url_in_chunks).and_raise(Api::SearchController::BadFileError, 'something bad')
      get :proxy, params: {:url => 'http://www.example.com/pic.png'}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('something bad')
    end

    it "should reject SSRF targets before fetching" do
      token_user
      expect(controller).not_to receive(:get_url_in_chunks)
      get :proxy, params: {:url => 'http://169.254.169.254/latest/meta-data/'}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('blocked or invalid URL')
    end
    
    it "should escape the URI if needed" do
      token_user
      expect(SafeHttp).to receive(:build_typhoeus_request).with('http://www.example.com/a%20good%20pic.png').and_return(
        ProxyFakeRequest.new(url: 'http://www.example.com/a%20good%20pic.png')
      )
      get :proxy, params: {:url => 'http://www.example.com/a good pic.png'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['content_type']).to eq('image/png')
      expect(json['data']).to eq('data:image/png;base64,MTIzNDU=')
    end

    it "should not re-escape the URI if not needed" do
      token_user
      expect(SafeHttp).to receive(:build_typhoeus_request).with('http://www.example.com/a%20good%20pic.png').and_return(
        ProxyFakeRequest.new(url: 'http://www.example.com/a%20good%20pic.png')
      )
      get :proxy, params: {:url => 'http://www.example.com/a%20good%20pic.png'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['content_type']).to eq('image/png')
      expect(json['data']).to eq('data:image/png;base64,MTIzNDU=')
    end

    it "should regenerate and retry when a button_set_cache URL misses" do
      token_user
      b = Board.create(user: @user)
      bs = BoardDownstreamButtonSet.create(board: b)
      bs.data['remote_paths'] = {'h1' => {'path' => "button_set_cache/#{bs.global_id}/h1.json", 'generated' => Time.now.to_i}}
      bs.save
      stale_url = "https://example.s3.amazonaws.com/extras-cache/button_set_cache/#{bs.global_id}/h1.json"
      fresh_url = "https://example.s3.amazonaws.com/extras-cache/button_set_cache/#{bs.global_id}/chksm12345/h1.json"

      # First fetch (stale URL) raises BadFileError; retry (fresh URL) succeeds
      stale_req = ProxyFakeRequest.new(content_type: 'text/json', body: '{"buttons":[]}', url: stale_url)
      fresh_req = ProxyFakeRequest.new(content_type: 'text/json', body: '{"buttons":[]}', url: fresh_url)
      expect(SafeHttp).to receive(:build_typhoeus_request).with(stale_url).and_return(stale_req)
      expect(SafeHttp).to receive(:build_typhoeus_request).with(fresh_url).and_return(fresh_req)
      expect(controller).to receive(:get_url_in_chunks).with(stale_req).and_raise(
        Api::SearchController::BadFileError, "File not retrieved, status 403 for #{stale_url}"
      )
      expect(controller).to receive(:get_url_in_chunks).with(fresh_req).and_return(['text/json', '{"buttons":[]}'])
      expect(BoardDownstreamButtonSet).to receive(:generate_for).with(b.global_id, @user.global_id).and_return({success: true, state: 'uploaded', url: fresh_url})

      get :proxy, params: {:url => stale_url}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json['content_type']).to eq('text/json')
      expect(json['data']).to eq("data:text/json;base64,#{Base64.strict_encode64('{"buttons":[]}')}")

      # Stale remote_paths entry is cleared
      bs.reload
      expect(bs.data['remote_paths']['h1']).to be_nil
    end

    it "should return original error if button_set_cache URL miss cannot be regenerated" do
      token_user
      b = Board.create(user: @user)
      bs = BoardDownstreamButtonSet.create(board: b)
      stale_url = "https://example.s3.amazonaws.com/extras-cache/button_set_cache/#{bs.global_id}/h1.json"

      expect(controller).to receive(:get_url_in_chunks).once.and_raise(Api::SearchController::BadFileError, 'File not retrieved, status 403')
      expect(BoardDownstreamButtonSet).to receive(:generate_for).and_return({success: false, error: 'whatever'})

      get :proxy, params: {:url => stale_url}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('File not retrieved, status 403')
    end

    it "should NOT attempt regenerate for non-cache URLs" do
      token_user
      expect(controller).to receive(:get_url_in_chunks).once.and_raise(Api::SearchController::BadFileError, 'something bad')
      expect(BoardDownstreamButtonSet).not_to receive(:generate_for)
      get :proxy, params: {:url => 'http://www.example.com/pic.png'}
      expect(response).not_to be_successful
    end

    it "should NOT attempt regenerate for cache URL errors that are not 403/404" do
      token_user
      b = Board.create(user: @user)
      bs = BoardDownstreamButtonSet.create(board: b)
      cache_url = "https://example.s3.amazonaws.com/extras-cache/button_set_cache/#{bs.global_id}/h1.json"
      expect(controller).to receive(:get_url_in_chunks).once.and_raise(Api::SearchController::BadFileError, 'Invalid file type, text/html')
      expect(BoardDownstreamButtonSet).not_to receive(:generate_for)
      get :proxy, params: {:url => cache_url}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Invalid file type, text/html')
    end

    it "should NOT attempt regenerate for generic cache URL exceptions" do
      token_user
      b = Board.create(user: @user)
      bs = BoardDownstreamButtonSet.create(board: b)
      cache_url = "https://example.s3.amazonaws.com/extras-cache/button_set_cache/#{bs.global_id}/h1.json"
      expect(controller).to receive(:get_url_in_chunks).once.and_raise(Timeout::Error, 'request timed out')
      expect(BoardDownstreamButtonSet).not_to receive(:generate_for)
      get :proxy, params: {:url => cache_url}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('Failed to fetch URL: request timed out')
    end

    it "should NOT attempt regenerate if user does not have view permission on the board" do
      token_user
      other_user = User.create
      b = Board.create(user: other_user)
      bs = BoardDownstreamButtonSet.create(board: b)
      stale_url = "https://example.s3.amazonaws.com/extras-cache/button_set_cache/#{bs.global_id}/h1.json"
      expect(controller).to receive(:get_url_in_chunks).once.and_raise(Api::SearchController::BadFileError, 'File not retrieved, status 403')
      expect(BoardDownstreamButtonSet).not_to receive(:generate_for)
      get :proxy, params: {:url => stale_url}
      expect(response).not_to be_successful
      json = JSON.parse(response.body)
      expect(json['error']).to eq('File not retrieved, status 403')
    end
  end
  
  describe "apps" do
    it "should require an api token" do
      get :apps, params: {:q => 'hat', :os => 'ios'}
      assert_missing_token
    end
    
    it "should return the results of a call to AppSearcher" do
      token_user
      expect(AppSearcher).to receive(:find).with('hat', 'ios').and_return({})
      get :apps, params: {:q => 'hat', :os => 'ios'}
      expect(response).to be_successful
      expect(response.body).to eq("{}")
      
      expect(AppSearcher).to receive(:find).with('hat', 'android').and_return([])
      get :apps, params: {:q => 'hat', :os => 'android'}
      expect(response).to be_successful
      expect(response.body).to eq("[]")
    end
  end
  
  describe "get_url_in_chunks" do
    class FakeRequest
      def initialize(header_ok=true, content_type="text/text", body_size=100, headers=nil)
        @header_ok = header_ok
        @content_type = content_type
        @body_size = body_size
        @headers = headers
      end
      def on_headers(&block)
        @header_block = block
      end
      
      def on_body(&block)
        @body_block = block
      end
      
      def on_complete(&block)
        @complete_block = block
      end

      def url
        "whatevs"
      end
      
      def run
        code = 200 if @header_ok == true
        code = 400 if @header_ok == false
        code = @header_ok if @header_ok.is_a?(Numeric)
        code = code.to_i
        res = OpenStruct.new(:success? => (code <= 200), :code => code, :headers => {'Content-Type' => @content_type})
        if @headers
          @headers.each{|k, v| res.headers[k] = v }
        end
        if @body_size.is_a?(String)
          @header_block.call(res)
          @body_block.call(@body_size)
        elsif @body_size > 0
          @header_block.call(res)
          so_far = 0
          while so_far < @body_size
            so_far += 100
            str = "0123456789" * 10
            @body_block.call(str)
          end
        end
        @complete_block.call(res)
      end
    end
    it "should raise on invalid file types" do
      req = FakeRequest.new
      expect { controller.get_url_in_chunks(req) }.to raise_error(Api::SearchController::BadFileError, 'Invalid file type, text/text')
    end
    
    it "should raise on non-200 response" do
      req = FakeRequest.new(false)
      expect { controller.get_url_in_chunks(req) }.to raise_error(Api::SearchController::BadFileError, 'File not retrieved, status 400 for whatevs')
    end
    
    it "should raise on too-large a file" do
      stub_const("Uploader::CONTENT_LENGTH_RANGE", 200)
      req = FakeRequest.new(true, "image/png", Uploader::CONTENT_LENGTH_RANGE + 1)
      expect { controller.get_url_in_chunks(req) }.to raise_error(Api::SearchController::BadFileError, 'File too big (> 200)')
    end
    
    it "should raise on a fail that only calls complete" do
      req = FakeRequest.new(false, "text/text", 0)
      expect { controller.get_url_in_chunks(req) }.to raise_error(Api::SearchController::BadFileError, 'Bad file, 400')
    end
    
    it "should return content_type and binary data on success" do
      req = FakeRequest.new(true, "image/png", 100)
      expect(controller.get_url_in_chunks(req)).to eq(['image/png', '0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789'])
    end
    
    it "should redirect with a Location header" do
      url = "http://www.example.com/pic.png:"
      req = FakeRequest.new(301, "image/png", url, {'Location' => url})
      expect(controller.get_url_in_chunks(req)).to eq(['redirect', url])
    end
    
    it "should not redirect with  a Location header AND a valid body" do
      url = "http://www.example.com/pic.png:"
      req = FakeRequest.new(200, "image/png", url * 2, {'Location' => url})
      expect(controller.get_url_in_chunks(req)).to eq(['image/png', url * 2])
    end

    # A download is added to in place. Copying the whole body for each chunk made a 5 MB picture allocate
    # about 800 MB, which the web server then kept (P18, web out-of-memory).
    it "should not copy the whole body for each chunk" do
      chunked = Class.new do
        def initialize(chunk, count)
          @chunk = chunk
          @count = count
        end
        def url; 'whatevs'; end
        def on_headers(&block); @header_block = block; end
        def on_body(&block); @body_block = block; end
        def on_complete(&block); @complete_block = block; end
        def run
          res = OpenStruct.new(:success? => true, :code => 200, :headers => {'Content-Type' => 'image/png'})
          @header_block.call(res)
          @count.times { @body_block.call(@chunk) }
          @complete_block.call(res)
        end
      end
      req = chunked.new(('x' * 16_384).b, 320)
      GC.start
      GC.disable
      begin
        before = GC.stat(:malloc_increase_bytes)
        content_type, body = controller.get_url_in_chunks(req)
        grown = GC.stat(:malloc_increase_bytes) - before
      ensure
        GC.enable
      end
      expect(content_type).to eq('image/png')
      expect(body.bytesize).to eq(320 * 16_384)
      expect(grown).to be < 4 * body.bytesize
    end

    # Copying per chunk made anything over about 35 MB run past the 14 s download limit, so the proxy never
    # finished a file near the upload limit (200 MB). It has its own lower limit instead (P18).
    it "should refuse a download over the proxy's own limit even when the upload limit is higher" do
      stub_const("Api::SearchController::PROXY_MAX_BYTES", 300)
      req = FakeRequest.new(true, "image/png", 400)
      expect { controller.get_url_in_chunks(req) }.to raise_error(Api::SearchController::BadFileError, 'File too big (> 300)')
    end

    it "should keep the proxy's own limit at 32 MB" do
      expect(Api::SearchController::PROXY_MAX_BYTES).to eq(32 * 1024 * 1024)
    end

    # The callbacks run inside libcurl (Ethon's Curl.easy_perform). A redirect must end the transfer through
    # libcurl (an :abort from on_body), not by leaving the block, so the transfer finishes and Typhoeus gets the
    # handle back (typhoeus easy_factory.rb, on_complete -> Typhoeus::Pool.release).
    describe "with a real request to a local server" do
      def serve_once(response)
        server = TCPServer.new('127.0.0.1', 0)
        thread = Thread.new do
          sock = server.accept
          while (line = sock.gets) && line != "\r\n"; end
          sock.write(response)
          sock.close
        end
        [server, thread]
      end

      def pooled_handles
        Typhoeus::Pool.send(:easies).length
      end

      it "returns the redirect and hands the curl handle back for a Location header with a body" do
        body = '<html>moved</html>' * 50
        server, thread = serve_once("HTTP/1.1 301 Moved\r\nLocation: http://www.example.com/pic.png\r\nContent-Type: text/html\r\nContent-Length: #{body.bytesize}\r\nConnection: close\r\n\r\n#{body}")
        Typhoeus::Pool.clear
        req = Typhoeus::Request.new("http://127.0.0.1:#{server.addr[1]}/r", timeout: 5)
        expect(controller.get_url_in_chunks(req)).to eq(['redirect', 'http://www.example.com/pic.png'])
        expect(pooled_handles).to eq(1)
      ensure
        thread&.join(5)
        server&.close
      end

      it "returns the redirect and hands the curl handle back for a 302 with a Link header" do
        body = 'moved'
        server, thread = serve_once("HTTP/1.1 302 Found\r\nLink: <http://www.example.com/pic.png>; rel=\"alternate\"\r\nContent-Type: text/html\r\nContent-Length: #{body.bytesize}\r\nConnection: close\r\n\r\n#{body}")
        Typhoeus::Pool.clear
        req = Typhoeus::Request.new("http://127.0.0.1:#{server.addr[1]}/r", timeout: 5)
        expect(controller.get_url_in_chunks(req)).to eq(['redirect', 'http://www.example.com/pic.png'])
        expect(pooled_handles).to eq(1)
      ensure
        thread&.join(5)
        server&.close
      end

      it "stops downloading a redirect's body" do
        total = 64.megabytes
        chunk = 'x' * 64.kilobytes
        sent = 0
        server = TCPServer.new('127.0.0.1', 0)
        thread = Thread.new do
          sock = server.accept
          while (line = sock.gets) && line != "\r\n"; end
          sock.write("HTTP/1.1 301 Moved\r\nLocation: http://www.example.com/pic.png\r\nContent-Type: text/html\r\nContent-Length: #{total}\r\nConnection: close\r\n\r\n")
          sent += sock.write(chunk) while sent < total
        rescue Errno::EPIPE, Errno::ECONNRESET
          # expected: the client hung up
        ensure
          sock&.close
        end
        req = Typhoeus::Request.new("http://127.0.0.1:#{server.addr[1]}/r", timeout: 20)
        expect(controller.get_url_in_chunks(req)).to eq(['redirect', 'http://www.example.com/pic.png'])
        expect(thread.join(20)).to eq(thread)
        expect(sent).to be < total
      ensure
        thread&.kill
        server&.close
      end

      it "still returns an image and hands the curl handle back" do
        body = "\x89PNG".b + ('x' * 500)
        server, thread = serve_once("HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: #{body.bytesize}\r\nConnection: close\r\n\r\n".b + body)
        Typhoeus::Pool.clear
        req = Typhoeus::Request.new("http://127.0.0.1:#{server.addr[1]}/ok", timeout: 5)
        expect(controller.get_url_in_chunks(req)).to eq(['image/png', body])
        expect(pooled_handles).to eq(1)
      ensure
        thread&.join(5)
        server&.close
      end
    end
  end
  
  describe "parts_of_speech" do
    it "should require api token" do
      get :parts_of_speech, params: {:q => 'hat'}
      assert_missing_token
    end
    
    it "should look up a word" do
      token_user
      expect(WordData).to receive(:find_word).with('hat').and_return({
        :word => 'hat',
        :types => ['noun']
      })
      get :parts_of_speech, params: {:q => 'hat'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq({
        'word' => 'hat',
        'types' => ['noun']
      })
    end
  end
  
  describe "external_resources" do
    it 'should require api token' do
      get :external_resources
      assert_missing_token
    end
    
    it 'should require a valid user_name if specified' do
      token_user
      get :external_resources, params: {'user_name' => 'asdf'}
      assert_not_found('asdf')
    end
    
    it 'should require authorization if user_name specified' do
      token_user
      u = User.create
      get :external_resources, params: {'user_name' => u.user_name}
      assert_unauthorized
    end
    
    it 'should not require authorization if user_name not specified' do
      token_user
      expect(Uploader).to receive(:find_resources).with('a', 'b', @user).and_return([])
      get :external_resources, params: {'q' => 'a', 'source' => 'b'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq([])
    end
    
    it 'should lookup for the specified user' do
      token_user
      u = User.create
      User.link_supervisor_to_user(@user, u, nil, true)
      expect(Uploader).to receive(:find_resources).with('a', 'b', u).and_return([])
      get :external_resources, params: {'q' => 'a', 'source' => 'b', 'user_name' => u.user_name}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq([])
    end
    
    it 'should call Uploader and return results' do
      token_user
      expect(Uploader).to receive(:find_resources).with('a', 'b', @user).and_return([{a: 1}, {b: 1}])
      get :external_resources, params: {'q' => 'a', 'source' => 'b'}
      expect(response).to be_successful
      json = JSON.parse(response.body)
      expect(json).to eq([{'a' => 1}, {'b' => 1}])
    end
  end
  
  describe "audio" do
    before(:each) do
      RedisInit.permissions.del("google/voices/fr")
    end
    it 'returns an error when no TTS provider is configured (consumer fallback removed)' do
      # The unauthenticated consumer translate.google.com/translate_tts fallback was
      # removed: no DPA/BAA basis, must never receive user utterance text (LL-a167848115).
      # With no GOOGLE_TTS_TOKEN and a non-Irish locale, no external call is made.
      allow(ENV).to receive(:[]).and_call_original
      allow(ENV).to receive(:[]).with('GOOGLE_TTS_TOKEN').and_return(nil)
      expect(Typhoeus).to_not receive(:get)
      expect(Typhoeus).to_not receive(:post)
      get :audio, params: {text: 'asdf'}
      expect(response.code).to eq('400')
      expect(JSON.parse(response.body)['error']).to eq('no tts provider configured')
    end

    env_wrap('GOOGLE_TTS_TOKEN' => 'test_tts_key') do
      it "should use the token if there is one" do
        expect(Typhoeus).to receive(:get).with("https://texttospeech.googleapis.com/v1/voices?languageCode=fr&key=test_tts_key").and_return(OpenStruct.new({
          body: {voices: [{'ssmlGender' => 'male', 'name' => 'Bob'}]}.to_json
        }))
        expect(Typhoeus).to receive(:post).with("https://texttospeech.googleapis.com/v1/text:synthesize?key=test_tts_key", body: {
          audioConfig: {audioEncoding: 'MP3', pitch: 0, speakingRate: 1},
          input: {text: 'asdf'},
          voice: {languageCode: 'fr', name: 'Bob'}
        }.to_json, headers: {'Content-Type': 'application/json'}).and_return(OpenStruct.new({
          headers: {'Content-Type' => 'audio/mp3'},
          body: {audioContent: Base64.strict_encode64('asdf')}.to_json
        }))
        get :audio, params: {text: 'asdf', locale: 'fr'}
        expect(response).to be_successful
      end

      it "should cache the voices list when retrieved" do
        expect(Typhoeus).to receive(:get).with("https://texttospeech.googleapis.com/v1/voices?languageCode=fr&key=test_tts_key").and_return(OpenStruct.new({
          body: {voices: [{'ssmlGender' => 'male', 'name' => 'Bob'}]}.to_json
        }))
        expect(Typhoeus).to receive(:post).with("https://texttospeech.googleapis.com/v1/text:synthesize?key=test_tts_key", body: {
          audioConfig: {audioEncoding: 'MP3', pitch: 0, speakingRate: 1},
          input: {text: 'asdf'},
          voice: {languageCode: 'fr', name: 'Bob'}
        }.to_json, headers: {'Content-Type': 'application/json'}).and_return(OpenStruct.new({
          headers: {'Content-Type' => 'audio/mp3'},
          body: {audioContent: Base64.strict_encode64('asdf')}.to_json
        }))
        fount_setex = false
        expect(Permissions).to receive(:setex) do |a, b, c, d|
          if b == 'google/voices/fr'
            expect(a).to eq(RedisInit.permissions)
            expect(b).to eq("google/voices/fr")
            expect(c).to eq(72.hours.to_i)
            fount_setex = true
          end
        end.at_least(1).times
        get :audio, params: {text: 'asdf', locale: 'fr'}
        expect(fount_setex).to eq(true)
      end

      it "should use the cached voices list when available" do
        RedisInit.permissions.setex("google/voices/fr", 10.seconds.to_i, {voices: [{'ssmlGender' => 'male', 'name' => 'Bob'}]}.to_json)
        expect(Typhoeus).to_not receive(:get).with("https://texttospeech.googleapis.com/v1/voices?languageCode=fr&key=test_tts_key")
        expect(Typhoeus).to receive(:post).with("https://texttospeech.googleapis.com/v1/text:synthesize?key=test_tts_key", body: {
          audioConfig: {audioEncoding: 'MP3', pitch: 0, speakingRate: 1},
          input: {text: 'asdf'},
          voice: {languageCode: 'fr', name: 'Bob'}
        }.to_json, headers: {'Content-Type': 'application/json'}).and_return(OpenStruct.new({
          headers: {'Content-Type' => 'audio/mp3'},
          body: {audioContent: Base64.strict_encode64('asdf')}.to_json
        }))
        get :audio, params: {text: 'asdf', locale: 'fr'}
        expect(response).to be_successful
      end
    end

    it "returns an error for Irish (ga) locales without calling Abair (disabled, no DPA -- LL-a167848115)" do
      expect(Typhoeus).not_to receive(:post)
      get :audio, params: {locale: 'ga', text: 'aha', voice_id: 'a1'}
      assert_error('irish tts disabled', 400)
    end
  end

  describe 'focuses' do
    it "should return the results of a remote call" do
      expect(Typhoeus).to receive(:get).with("https://workshop.openaac.org/api/v1/search/focus?locale=en&q=bacon&category=&type=&sort=", timeout: 10).and_return(OpenStruct.new(body: [
        {a: 1}, {b: 2}
      ].to_json))
      get 'focuses', params: {q: 'bacon'}
      json = assert_success_json
      expect(json).to eq([{'a' => 1}, {'b' => 2}])
    end

    it "should pass valid query parameters" do
      expect(Typhoeus).to receive(:get).with("https://workshop.openaac.org/api/v1/search/focus?locale=es&q=bacon&category=chocolate&type=cool&sort=popularity", timeout: 10).and_return(OpenStruct.new(body: [
        {a: 1}, {b: 2}
      ].to_json))
      get 'focuses', params: {q: 'bacon', locale: 'es', category: 'chocolate', type: 'cool', sort: 'popularity', limit: 10}
      json = assert_success_json
      expect(json).to eq([{'a' => 1}, {'b' => 2}])
    end

    it "should return an empty array from a successful empty remote response" do
      expect(Typhoeus).to receive(:get).with("https://workshop.openaac.org/api/v1/search/focus?locale=en&q=missing&category=&type=&sort=", timeout: 10).and_return(OpenStruct.new(body: [].to_json))
      get 'focuses', params: {q: 'missing'}
      json = assert_success_json
      expect(json).to eq([])
    end

    it "should error predictably on invalid remote JSON" do
      expect(Typhoeus).to receive(:get).with("https://workshop.openaac.org/api/v1/search/focus?locale=en&q=bacon&category=&type=&sort=", timeout: 10).and_return(OpenStruct.new(body: '<html>nope</html>'))
      get 'focuses', params: {q: 'bacon'}
      expect(response).to have_http_status(502)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('invalid focus search response')
    end

    it "should error predictably on a failed remote response" do
      failed = double('workshop_response', body: '', success?: false)
      expect(Typhoeus).to receive(:get).with("https://workshop.openaac.org/api/v1/search/focus?locale=en&q=bacon&category=&type=&sort=", timeout: 10).and_return(failed)
      get 'focuses', params: {q: 'bacon'}
      expect(response).to have_http_status(502)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('focus search unavailable')
    end

    it "should error predictably on a non-array remote JSON response" do
      expect(Typhoeus).to receive(:get).with("https://workshop.openaac.org/api/v1/search/focus?locale=en&q=bacon&category=&type=&sort=", timeout: 10).and_return(OpenStruct.new(body: {error: 'bad'}.to_json))
      get 'focuses', params: {q: 'bacon'}
      expect(response).to have_http_status(502)
      json = JSON.parse(response.body)
      expect(json['error']).to eq('invalid focus search response')
    end
  end

end
