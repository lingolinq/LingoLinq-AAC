require 'spec_helper'

describe OpenSymbols do
  describe "access_token" do
    it "should generate a new token if not cached" do
      expect(ENV).to receive(:[]).with('OPENSYMBOLS_SECRET').and_return('test_secret').at_least(1).times
      
      response = double(success?: true, body: '{"access_token": "test_token_123"}', code: 200)
      expect(Typhoeus).to receive(:post).with(
        "https://www.opensymbols.org/api/v2/token",
        body: { secret: 'test_secret' },
        timeout: 10
      ).and_return(response)
      
      token = OpenSymbols.access_token
      expect(token).to eq('test_token_123')
    end
    
    it "should return nil if OPENSYMBOLS_SECRET is not configured" do
      expect(ENV).to receive(:[]).with('OPENSYMBOLS_SECRET').and_return(nil)
      
      token = OpenSymbols.access_token
      expect(token).to be_nil
    end
    
    it "should return nil if token generation fails" do
      expect(ENV).to receive(:[]).with('OPENSYMBOLS_SECRET').and_return('test_secret').at_least(1).times
      
      response = double(success?: false, body: 'Error', code: 403)
      expect(Typhoeus).to receive(:post).and_return(response)

      token = OpenSymbols.access_token
      expect(token).to be_nil
    end

    env_wrap('OPENSYMBOLS_SECRET' => 'spec-secret') do
      it "should return nil and log if the token request raises" do
        expect(Typhoeus).to receive(:post).and_raise(StandardError.new('connection reset'))
        allow(Rails.logger).to receive(:error)

        expect(OpenSymbols.access_token).to be_nil
        expect(Rails.logger).to have_received(:error).with('OpenSymbols token generation exception: connection reset')
      end
    end

    describe "token cache" do
      let(:token_response) { double(success?: true, body: '{"access_token": "cached_token_1"}', code: 200) }

      env_wrap('OPENSYMBOLS_SECRET' => 'spec-secret') do
        it "should reuse a cached token instead of requesting a new one" do
          expect(Typhoeus).to receive(:post).once.and_return(token_response)

          expect(OpenSymbols.access_token).to eq('cached_token_1')
          expect(OpenSymbols.access_token).to eq('cached_token_1')
        end

        it "should not store the secret in the cache" do
          allow(Typhoeus).to receive(:post).and_return(token_response)
          OpenSymbols.access_token

          stored = RedisInit.default.get("#{OpenSymbols::CACHE_KEY_PREFIX}:token")
          expect(stored).to be_present
          expect(stored).not_to include('spec-secret')
        end

        it "should request a new token when the cached one is about to expire" do
          RedisInit.default.setex("#{OpenSymbols::CACHE_KEY_PREFIX}:token", 3000,
            {token: 'old_token', expires_at: (Time.now + OpenSymbols::TOKEN_EXPIRY_BUFFER - 1).iso8601}.to_json)
          expect(Typhoeus).to receive(:post).once.and_return(token_response)

          expect(OpenSymbols.access_token).to eq('cached_token_1')
        end

        it "should keep the cached token no longer than 3000 seconds" do
          allow(Typhoeus).to receive(:post).and_return(token_response)
          OpenSymbols.access_token

          ttl = RedisInit.default.ttl("#{OpenSymbols::CACHE_KEY_PREFIX}:token")
          expect(ttl).to be > 0
          expect(ttl).to be <= 3000
        end

        it "should request a new token after the cache is cleared" do
          expect(Typhoeus).to receive(:post).twice.and_return(token_response)

          OpenSymbols.access_token
          OpenSymbols.send(:clear_token_cache)
          expect(OpenSymbols.access_token).to eq('cached_token_1')
        end

        it "should still return a token when the cache read and write fail" do
          allow(RedisInit.default).to receive(:get).and_raise(Redis::CannotConnectError.new('down'))
          allow(RedisInit.default).to receive(:setex).and_raise(Redis::CannotConnectError.new('down'))
          expect(Typhoeus).to receive(:post).once.and_return(token_response)

          expect(OpenSymbols.access_token).to eq('cached_token_1')
        end

        it "should not raise when clearing the cache fails" do
          allow(RedisInit.default).to receive(:del).and_raise(Redis::CannotConnectError.new('down'))

          expect { OpenSymbols.send(:clear_token_cache) }.not_to raise_error
        end

        it "should request a token each time when Redis is not configured" do
          allow(RedisInit).to receive(:default).and_return(nil)
          expect(Typhoeus).to receive(:post).twice.and_return(token_response)

          expect(OpenSymbols.access_token).to eq('cached_token_1')
          expect(OpenSymbols.access_token).to eq('cached_token_1')
        end
      end
    end
  end
  
  describe "search" do
    it "should search for symbols with basic query" do
      expect(OpenSymbols).to receive(:access_token).and_return('test_token_123')
      
      response_body = [{
        'id' => 123,
        'symbol_key' => 'cat-abc',
        'name' => 'cat',
        'locale' => 'en',
        'license' => 'CC BY-SA',
        'license_url' => 'https://creativecommons.org/licenses/by-sa/4.0/',
        'author' => 'Test Author',
        'author_url' => 'https://example.com',
        'source_url' => 'https://example.com/cat',
        'skins' => false,
        'repo_key' => 'arasaac',
        'hc' => false,
        'extension' => 'png',
        'image_url' => 'https://example.com/cat.png',
        'width' => 500,
        'height' => 500,
        'search_string' => nil,
        'unsafe_result' => false
      }].to_json
      
      response = double(success?: true, body: response_body, code: 200)
      expect(Typhoeus).to receive(:get).with(
        "https://www.opensymbols.org/api/v2/symbols",
        params: { q: 'cat', locale: 'en', safe: 1 },
        headers: { 'Authorization' => 'Bearer test_token_123' },
        timeout: 10
      ).and_return(response)
      
      results = OpenSymbols.search('cat')
      expect(results.length).to eq(1)
      expect(results[0]['name']).to eq('cat')
      expect(results[0]['repo_key']).to eq('arasaac')
    end
    
    it "should add repo modifier to query" do
      expect(OpenSymbols).to receive(:access_token).and_return('test_token_123')
      
      response = double(success?: true, body: '[]', code: 200)
      expect(Typhoeus).to receive(:get).with(
        "https://www.opensymbols.org/api/v2/symbols",
        params: { q: 'dog repo:arasaac', locale: 'en', safe: 1 },
        headers: { 'Authorization' => 'Bearer test_token_123' },
        timeout: 10
      ).and_return(response)
      
      results = OpenSymbols.search('dog', repo: 'arasaac')
      expect(results).to eq([])
    end
    
    it "should add favor modifier to query" do
      expect(OpenSymbols).to receive(:access_token).and_return('test_token_123')
      
      response = double(success?: true, body: '[]', code: 200)
      expect(Typhoeus).to receive(:get).with(
        "https://www.opensymbols.org/api/v2/symbols",
        params: { q: 'house favor:tawasol', locale: 'en', safe: 1 },
        headers: { 'Authorization' => 'Bearer test_token_123' },
        timeout: 10
      ).and_return(response)
      
      results = OpenSymbols.search('house', favor: 'tawasol')
      expect(results).to eq([])
    end
    
    it "should add high contrast modifier to query" do
      expect(OpenSymbols).to receive(:access_token).and_return('test_token_123')
      
      response = double(success?: true, body: '[]', code: 200)
      expect(Typhoeus).to receive(:get).with(
        "https://www.opensymbols.org/api/v2/symbols",
        params: { q: 'sun hc:1', locale: 'en', safe: 1 },
        headers: { 'Authorization' => 'Bearer test_token_123' },
        timeout: 10
      ).and_return(response)
      
      results = OpenSymbols.search('sun', high_contrast: true)
      expect(results).to eq([])
    end
    
    it "should handle 401 token expiry and retry" do
      expect(OpenSymbols).to receive(:access_token).and_return('expired_token').ordered
      
      # First request returns 401
      expired_response = double(success?: false, body: '{"token_expired": true}', code: 401)
      expect(Typhoeus).to receive(:get).and_return(expired_response).ordered
      
      # Should clear cache and generate new token
      expect(OpenSymbols).to receive(:clear_token_cache).ordered
      expect(OpenSymbols).to receive(:generate_new_token).and_return('new_token').ordered
      
      # Second request succeeds
      success_response = double(success?: true, body: '[]', code: 200)
      expect(Typhoeus).to receive(:get).and_return(success_response).ordered
      
      results = OpenSymbols.search('test')
      expect(results).to eq([])
    end
    
    # OpenSymbols answers a token it no longer accepts (not just an expired one) with 400 and
    # invalid_token, checked against the live API 2026-12-22. With the token cached, that has to
    # clear the cache too, or every search fails until the cached entry runs out.
    it "should handle a 400 invalid token and retry" do
      expect(OpenSymbols).to receive(:access_token).and_return('rejected_token').ordered
      invalid_response = double(success?: false, body: '{"error":"invalid access token","invalid_token":true}', code: 400)
      expect(Typhoeus).to receive(:get).and_return(invalid_response).ordered
      expect(OpenSymbols).to receive(:clear_token_cache).ordered
      expect(OpenSymbols).to receive(:generate_new_token).and_return('new_token').ordered
      success_response = double(success?: true, body: '[]', code: 200)
      expect(Typhoeus).to receive(:get).and_return(success_response).ordered

      expect(OpenSymbols.search('test')).to eq([])
    end

    it "should not retry a 400 that is not an invalid token" do
      expect(OpenSymbols).to receive(:access_token).and_return('test_token_123')
      bad_request = double(success?: false, body: '{"error":"missing q"}', code: 400)
      expect(Typhoeus).to receive(:get).once.and_return(bad_request)
      expect(OpenSymbols).not_to receive(:clear_token_cache)
      expect(OpenSymbols).not_to receive(:generate_new_token)

      expect(OpenSymbols.search_result('test')[:error]).to eq(:http)
    end

    it "should handle 429 throttling" do
      expect(OpenSymbols).to receive(:access_token).and_return('test_token_123')
      
      response = double(success?: false, body: '{"throttled": true}', code: 429)
      expect(Typhoeus).to receive(:get).and_return(response)
      
      results = OpenSymbols.search('test')
      expect(results).to eq([])
    end
    
    it "should return empty array if no access token" do
      expect(OpenSymbols).to receive(:access_token).and_return(nil)
      
      results = OpenSymbols.search('test')
      expect(results).to eq([])
    end
    
    it "should return empty array for blank query" do
      results = OpenSymbols.search('')
      expect(results).to eq([])
      
      results = OpenSymbols.search(nil)
      expect(results).to eq([])
    end
  end

  describe "search_result" do
    it "should mark a 429 as throttled, not as an ok empty miss" do
      expect(OpenSymbols).to receive(:access_token).and_return('test_token_123')
      response = double(success?: false, timed_out?: false, body: '{"throttled": true}', code: 429)
      expect(Typhoeus).to receive(:get).and_return(response)

      result = OpenSymbols.search_result('test')
      expect(result[:ok]).to eq(false)
      expect(result[:error]).to eq(:throttled)
      expect(result[:results]).to eq([])
    end

    it "should mark a timed-out request as timeout" do
      expect(OpenSymbols).to receive(:access_token).and_return('test_token_123')
      response = double(success?: false, timed_out?: true, body: '', code: 0)
      expect(Typhoeus).to receive(:get).and_return(response)

      result = OpenSymbols.search_result('test')
      expect(result[:ok]).to eq(false)
      expect(result[:error]).to eq(:timeout)
      expect(result[:results]).to eq([])
    end

    it "should mark a 500 as http" do
      expect(OpenSymbols).to receive(:access_token).and_return('test_token_123')
      response = double(success?: false, timed_out?: false, body: 'nope', code: 500)
      expect(Typhoeus).to receive(:get).and_return(response)

      result = OpenSymbols.search_result('test')
      expect(result[:ok]).to eq(false)
      expect(result[:error]).to eq(:http)
      expect(result[:results]).to eq([])
    end

    it "should mark a 200 with an empty list as an ok miss" do
      expect(OpenSymbols).to receive(:access_token).and_return('test_token_123')
      response = double(success?: true, timed_out?: false, body: '[]', code: 200)
      expect(Typhoeus).to receive(:get).and_return(response)

      result = OpenSymbols.search_result('test')
      expect(result[:ok]).to eq(true)
      expect(result[:error]).to eq(nil)
      expect(result[:results]).to eq([])
    end

    it "should mark a 200 with a non-JSON body as http, not raise" do
      expect(OpenSymbols).to receive(:access_token).and_return('test_token_123')
      response = double(success?: true, timed_out?: false, body: '<html>', code: 200)
      expect(Typhoeus).to receive(:get).and_return(response)

      result = OpenSymbols.search_result('test')
      expect(result[:ok]).to eq(false)
      expect(result[:error]).to eq(:http)
      expect(result[:results]).to eq([])
    end
  end
  
  describe "find_images" do
    it "should convert search results to LingoLinq format" do
      search_results = [{
        'id' => 123,
        'symbol_key' => 'cat-abc',
        'name' => 'cat',
        'locale' => 'en',
        'license' => 'CC BY-SA',
        'license_url' => 'https://creativecommons.org/licenses/by-sa/4.0/',
        'author' => 'Test Author',
        'author_url' => 'https://example.com',
        'source_url' => 'https://example.com/cat',
        'skins' => false,
        'repo_key' => 'arasaac',
        'hc' => false,
        'extension' => 'png',
        'image_url' => 'https://example.com/cat.png',
        'width' => 500,
        'height' => 500
      }]
      
      expect(OpenSymbols).to receive(:search).with('cat', locale: 'en', repo: 'arasaac', favor: nil).and_return(search_results)
      
      results = OpenSymbols.find_images('cat', 'arasaac', 'en')
      
      expect(results.length).to eq(1)
      expect(results[0]['url']).to eq('https://example.com/cat.png')
      expect(results[0]['thumbnail_url']).to eq('https://example.com/cat.png')
      expect(results[0]['content_type']).to eq('image/png')
      expect(results[0]['width']).to eq(500)
      expect(results[0]['height']).to eq(500)
      expect(results[0]['external_id']).to eq(123)
      expect(results[0]['public']).to eq(true)
      expect(results[0]['protected']).to eq(false)
      expect(results[0]['license']['type']).to eq('CC BY-SA')
      expect(results[0]['license']['author_name']).to eq('Test Author')
    end
    
    it "should use repo modifier for specific libraries" do
      expect(OpenSymbols).to receive(:search).with('dog', locale: 'en', repo: 'arasaac', favor: nil).and_return([])
      OpenSymbols.find_images('dog', 'arasaac', 'en')
      
      expect(OpenSymbols).to receive(:search).with('cat', locale: 'en', repo: 'mulberry', favor: nil).and_return([])
      OpenSymbols.find_images('cat', 'mulberry', 'en')
      
      expect(OpenSymbols).to receive(:search).with('house', locale: 'en', repo: 'twemoji', favor: nil).and_return([])
      OpenSymbols.find_images('house', 'twemoji', 'en')
    end
    
    it "should use favor modifier for tawasol" do
      expect(OpenSymbols).to receive(:search).with('test', locale: 'en', repo: nil, favor: 'tawasol').and_return([])
      OpenSymbols.find_images('test', 'tawasol', 'en')
    end
    
    it "should not use repo modifier for opensymbols library" do
      expect(OpenSymbols).to receive(:search).with('test', locale: 'en', repo: nil, favor: nil).and_return([])
      OpenSymbols.find_images('test', 'opensymbols', 'en')
    end

    it "should mark protected sources correctly" do
      search_results = [{
        'id' => 123,
        'image_url' => 'https://example.com/test.png',
        'extension' => 'png',
        'license' => 'Private',
        'license_url' => 'https://example.com/license',
        'author' => 'PCS',
        'author_url' => 'https://example.com'
      }]

      expect(OpenSymbols).to receive(:search).and_return(search_results)

      results = OpenSymbols.find_images('test', 'pcs', 'en', protected_source: 'pcs')

      expect(results[0]['public']).to eq(false)
      expect(results[0]['protected']).to eq(true)
      expect(results[0]['protected_source']).to eq('pcs')
    end
  end

  describe 'defaults' do
    it 'should use bulk API for specific repositories' do
      expect(OpenSymbols).to receive(:access_token).and_return('test_token')
      expect(Typhoeus).to receive(:post).with(
        'https://www.opensymbols.org/api/v2/repositories/arasaac/defaults',
        hash_including(
          body: { words: ['cat', 'dog'], allow_search: true, locale: 'en' }.to_json,
          headers: { 'Authorization' => 'Bearer test_token', 'Content-Type' => 'application/json' }
        )
      ).and_return(double(success?: true, body: {
        'cat' => { 'image_url' => 'https://example.com/cat.png', 'extension' => 'png', 'width' => 100, 'height' => 100, 'id' => '1', 'license' => 'CC', 'license_url' => nil, 'author' => nil, 'author_url' => nil, 'source_url' => nil }
      }.to_json, code: 200))

      results = OpenSymbols.defaults('arasaac', ['cat', 'dog'], 'en')
      expect(results.keys).to eq(['cat'])
      expect(results['cat']['image_url']).to eq('https://example.com/cat.png')
    end

    it 'should clear the token cache and retry the bulk API on a 400 invalid token' do
      expect(OpenSymbols).to receive(:access_token).and_return('rejected_token')
      expect(OpenSymbols).to receive(:clear_token_cache)
      expect(OpenSymbols).to receive(:generate_new_token).and_return('new_token')
      invalid_response = double(success?: false, body: '{"error":"invalid access token","invalid_token":true}', code: 400)
      success_response = double(success?: true, body: {
        'cat' => { 'image_url' => 'https://example.com/cat.png', 'extension' => 'png', 'width' => 100, 'height' => 100, 'id' => '1', 'license' => 'CC', 'license_url' => nil, 'author' => nil, 'author_url' => nil, 'source_url' => nil }
      }.to_json, code: 200)
      expect(Typhoeus).to receive(:post).and_return(invalid_response, success_response)

      results = OpenSymbols.defaults('arasaac', ['cat'], 'en')
      expect(results['cat']['image_url']).to eq('https://example.com/cat.png')
    end

    it 'should fall back to per-word search for opensymbols meta-repo' do
      expect(OpenSymbols).to receive(:search_many).with(['cat', 'dog'], locale: 'en', repo: nil, favor: nil).and_return({
        results: {'cat' => { 'image_url' => 'https://example.com/cat.png', 'id' => 1 }},
        errors: {}
      })

      results = OpenSymbols.defaults('opensymbols', ['cat', 'dog'], 'en')
      expect(results).to eq('cat' => { 'image_url' => 'https://example.com/cat.png', 'id' => 1 })
    end

    it 'should fall back to per-word search for tawasol' do
      expect(OpenSymbols).to receive(:search_many).with(['house'], locale: 'en', repo: nil, favor: 'tawasol').and_return({
        results: {},
        errors: {}
      })

      results = OpenSymbols.defaults('tawasol', ['house'], 'en')
      expect(results).to eq({})
    end

    it 'should omit a timed-out word from defaults rather than treating it as a miss hit' do
      expect(OpenSymbols).to receive(:search_many).with(['a', 'b'], locale: 'en', repo: nil, favor: nil).and_return({
        results: {'a' => { 'image_url' => 'https://example.com/a.png' }},
        errors: {'b' => :timeout}
      })
      results = OpenSymbols.defaults('opensymbols', ['a', 'b'], 'en')
      expect(results.keys).to eq(['a'])
    end

    it 'should queue opensymbols per-word searches on Hydra instead of waiting sequentially' do
      expect(OpenSymbols).to receive(:access_token).and_return('test_token')
      hydra = double('hydra')
      queued = []
      expect(Typhoeus::Hydra).to receive(:new).with(hash_including(:max_concurrency)).and_return(hydra)
      expect(hydra).to receive(:queue) { |req| queued << req }.exactly(3).times
      expect(hydra).to receive(:run)

      OpenSymbols.defaults('opensymbols', %w[a b c], 'en')
      expect(queued.length).to eq(3)
    end
  end

  describe "search_many" do
    # Declared through WebMock, which sees a request before Typhoeus.stub does (with real requests
    # blocked, a Typhoeus.stub answer is never reached): the given responses in order, then an empty
    # result for any further request.
    def stub_symbols_responses(*responses)
      answers = responses.map { |res| {status: res.code, body: res.body} } + [{status: 200, body: '[]'}]
      stub_request(:get, %r{opensymbols\.org/api/v2/symbols}).to_return(*answers)
    end

    it "should not raise when Hydra gets a non-JSON 200, and should omit that word from results" do
      expect(OpenSymbols).to receive(:access_token).and_return('test_token')
      stub_symbols_responses(Typhoeus::Response.new(code: 200, body: '<html>'))

      result = nil
      expect { result = OpenSymbols.search_many(['cat']) }.not_to raise_error
      expect(result[:results]).to eq({})
      expect(result[:errors]['cat']).to eq(:http)
    end

    ['<html>Bad Request</html>', ''].each do |body|
      it "should not raise when Hydra gets a 400 with a #{body.empty? ? 'blank' : 'non-JSON'} body" do
        expect(OpenSymbols).to receive(:access_token).and_return('test_token')
        expect(OpenSymbols).not_to receive(:generate_new_token)
        stub_symbols_responses(Typhoeus::Response.new(code: 400, body: body))

        result = nil
        expect { result = OpenSymbols.search_many(['cat']) }.not_to raise_error
        expect(result[:results]).to eq({})
        expect(result[:errors]['cat']).to eq(:http)
      end
    end

    it "should clear the token cache and retry Hydra words that returned 401" do
      expect(OpenSymbols).to receive(:access_token).and_return('expired_token')
      expect(OpenSymbols).to receive(:clear_token_cache)
      expect(OpenSymbols).to receive(:generate_new_token).and_return('new_token')
      stub_symbols_responses(
        Typhoeus::Response.new(code: 401, body: '{"token_expired":true}'),
        Typhoeus::Response.new(code: 200, body: [{'id' => 1, 'name' => 'cat', 'image_url' => 'https://example.com/cat.png', 'extension' => 'png'}].to_json)
      )

      result = OpenSymbols.search_many(['cat'])
      expect(result[:errors]).to eq({})
      expect(result[:results]['cat']['image_url']).to eq('https://example.com/cat.png')
    end

    it "should clear the token cache and retry Hydra words that returned a 400 invalid token" do
      expect(OpenSymbols).to receive(:access_token).and_return('rejected_token')
      expect(OpenSymbols).to receive(:clear_token_cache)
      expect(OpenSymbols).to receive(:generate_new_token).and_return('new_token')
      stub_symbols_responses(
        Typhoeus::Response.new(code: 400, body: '{"error":"invalid access token","invalid_token":true}'),
        Typhoeus::Response.new(code: 200, body: [{'id' => 1, 'name' => 'cat', 'image_url' => 'https://example.com/cat.png', 'extension' => 'png'}].to_json)
      )

      result = OpenSymbols.search_many(['cat'])
      expect(result[:errors]).to eq({})
      expect(result[:results]['cat']['image_url']).to eq('https://example.com/cat.png')
    end
  end
end
