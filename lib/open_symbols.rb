# OpenSymbols API v2 Integration
# Handles authentication and symbol search via the OpenSymbols API
module OpenSymbols
  CACHE_KEY_PREFIX = 'opensymbols_v2'
  TOKEN_EXPIRY_BUFFER = 300 # 5 minutes before actual expiry
  
  class << self
    # Get a valid access token, using cache if available
    def access_token
      cached = get_cached_token
      return cached if cached
      
      generate_new_token
    end
    
    # Search for symbols using the v2 API
    # @param query [String] search term(s)
    # @param locale [String] language/locale (2-char lowercase, default 'en')
    # @param safe [Boolean] enable safe search (default true)
    # @param repo [String] optional repository key to limit results
    # @param favor [String] optional repository key to favor in results
    # @param high_contrast [Boolean] favor high-contrast results
    # @return [Array<Hash>] array of symbol objects
    def search(query, locale: 'en', safe: true, repo: nil, favor: nil, high_contrast: false)
      search_result(query, locale: locale, safe: safe, repo: repo, favor: favor, high_contrast: high_contrast)[:results]
    end

    # Same request as search, but a 429 / timeout / non-2xx is not folded
    # into an empty miss. Uploader.find_images must not cache those as
    # add_missing_word (lib/uploader.rb write site).
    # @return [Hash] {ok:, error:, results:} error is :throttled, :timeout, :http, or :auth
    def search_result(query, locale: 'en', safe: true, repo: nil, favor: nil, high_contrast: false)
      return {ok: true, error: nil, results: []} if query.blank?

      search_str = query.to_s
      search_str += " repo:#{repo}" if repo.present?
      search_str += " favor:#{favor}" if favor.present?
      search_str += " hc:1" if high_contrast

      token = access_token
      return {ok: false, error: :auth, results: []} unless token

      params = {
        q: search_str,
        locale: locale,
        safe: safe ? 1 : 0
      }

      url = "https://www.opensymbols.org/api/v2/symbols"

      begin
        response = Typhoeus.get(
          url,
          params: params,
          headers: { 'Authorization' => "Bearer #{token}" },
          timeout: search_timeout
        )

        if token_rejected?(response)
          clear_token_cache
          token = generate_new_token
          return {ok: false, error: :auth, results: []} unless token

          response = Typhoeus.get(
            url,
            params: params,
            headers: { 'Authorization' => "Bearer #{token}" },
            timeout: search_timeout
          )
        end

        classify_search_response(response)
      rescue => e
        Rails.logger.error "OpenSymbols API exception: #{e.message}"
        {ok: false, error: :http, results: []}
      end
    end

    # Get default symbols for a list of queries.
    # Uses bulk /defaults endpoint for specific repos (single request) or
    # per-word search for the 'opensymbols' meta-repo (no bulk endpoint).
    # @param library [String] the repository key (e.g., 'opensymbols', 'arasaac')
    # @param queries [Array<String>] list of terms to search for
    # @param locale [String] locale code
    # @return [Hash] mapping of query to symbol object
    def defaults(library, queries, locale)
      defaults_result(library, queries, locale)[:results]
    end

    # Same mapping as defaults, plus per-word transport errors for the
    # opensymbols/tawasol Hydra path. Uploader.default_images puts those
    # keys on `_transport` so swap_images can skip find_images without
    # treating a 429/timeout as `_missing`.
    def defaults_result(library, queries, locale)
      return {results: {}, errors: {}} if queries.blank?
      library = 'opensymbols' if library == 'original'
      words = queries.compact.reject(&:blank?)
      return {results: {}, errors: {}} if words.blank?

      repo = nil
      favor = nil
      case library
      when 'opensymbols'
      when 'tawasol'
        favor = 'tawasol'
      when 'noun-project', 'sclera', 'arasaac', 'mulberry', 'twemoji', 'pcs', 'symbolstix'
        repo = library
      end

      if repo
        {results: fetch_defaults_bulk(repo, words, locale), errors: {}}
      else
        search_many(words, locale: locale, repo: repo, favor: favor)
      end
    end

    # Parallel per-word search. The combined opensymbols library has no
    # bulk /defaults endpoint, so each uncached word is one HTTP call.
    # Hydra runs them concurrently; a timed-out / 429 word is omitted
    # (errors hash) rather than recorded as a hit.
    def search_many(queries, locale: 'en', repo: nil, favor: nil)
      words = Array(queries).compact.reject(&:blank?)
      return {results: {}, errors: {}} if words.blank?

      token = access_token
      unless token
        errors = {}
        words.each { |word| errors[word] = :auth }
        return {results: {}, errors: errors}
      end

      results, errors = run_search_hydra(words, locale: locale, repo: repo, favor: favor, token: token)

      auth_failed = errors.select { |_word, err| err == :auth }.keys
      if auth_failed.any?
        clear_token_cache
        token = generate_new_token
        if token
          retry_results, retry_errors = run_search_hydra(auth_failed, locale: locale, repo: repo, favor: favor, token: token)
          auth_failed.each { |word| errors.delete(word) }
          results.merge!(retry_results)
          errors.merge!(retry_errors)
        end
      end

      {results: results, errors: errors}
    end
    
    # Search for symbols and return in LingoLinq format
    # This maintains compatibility with the existing find_images interface
    def find_images(keyword, library, locale, protected_source: nil)
      mapped = repo_params_for(library)
      return [] unless mapped

      results = search(keyword, locale: locale, repo: mapped[:repo], favor: mapped[:favor])
      format_lingolinq_images(results, protected_source)
    end

    def find_images_result(keyword, library, locale, protected_source: nil)
      mapped = repo_params_for(library)
      return {ok: true, error: nil, results: []} unless mapped

      result = search_result(keyword, locale: locale, repo: mapped[:repo], favor: mapped[:favor])
      {
        ok: result[:ok],
        error: result[:error],
        results: format_lingolinq_images(result[:results], protected_source)
      }
    end
    
    private

    def search_timeout
      n = ENV['OPENSYMBOLS_SEQUENTIAL_SEARCH_TIMEOUT'].to_i
      n = 10 if n <= 0
      [n, 60].min
    end

    def hydra_search_timeout
      n = ENV['OPENSYMBOLS_SEARCH_TIMEOUT'].to_i
      n = 3 if n <= 0
      [n, 30].min
    end

    def search_concurrency
      n = ENV['OPENSYMBOLS_HYDRA_CONCURRENCY'].to_i
      n = 6 if n <= 0
      [n, 16].min
    end

    def run_search_hydra(words, locale:, repo:, favor:, token:)
      results = {}
      errors = {}
      hydra = Typhoeus::Hydra.new(max_concurrency: search_concurrency)
      words.each do |word|
        hydra.queue(build_search_request(word, locale: locale, repo: repo, favor: favor, token: token) do |classified|
          if classified[:ok]
            results[word] = classified[:results].first if classified[:results].any?
          else
            errors[word] = classified[:error]
          end
        end)
      end
      hydra.run
      [results, errors]
    end

    def build_search_request(query, locale:, repo:, favor:, token:, &on_classified)
      search_str = query.to_s
      search_str += " repo:#{repo}" if repo.present?
      search_str += " favor:#{favor}" if favor.present?
      request = Typhoeus::Request.new(
        "https://www.opensymbols.org/api/v2/symbols",
        method: :get,
        params: {q: search_str, locale: locale, safe: 1},
        headers: { 'Authorization' => "Bearer #{token}" },
        timeout: hydra_search_timeout
      )
      request.on_complete do |response|
        on_classified.call(classify_search_response(response))
      end
      request
    end

    # OpenSymbols turns a token down with 401 when it has expired and with 400 plus
    # "invalid_token": true when it is no longer accepted at all (checked against the live API
    # 2026-12-22). Either way the cached token is useless and a new one is needed.
    def token_rejected?(response)
      return true if response.code == 401
      return false unless response.code == 400
      data = JSON.parse(response.body.to_s) rescue nil
      data.is_a?(Hash) && data['invalid_token'] == true
    end

    def classify_search_response(response)
      if response.respond_to?(:timed_out?) && response.timed_out?
        Rails.logger.warn "OpenSymbols API timeout"
        return {ok: false, error: :timeout, results: []}
      end
      if response.code == 429
        Rails.logger.warn "OpenSymbols API throttled"
        return {ok: false, error: :throttled, results: []}
      end
      if token_rejected?(response)
        Rails.logger.error "OpenSymbols API error: #{response.code} (token rejected)"
        return {ok: false, error: :auth, results: []}
      end
      if response.success?
        begin
          {ok: true, error: nil, results: parse_search_results(JSON.parse(response.body))}
        rescue JSON::ParserError, TypeError
          Rails.logger.error "OpenSymbols API error: #{response.code} - non-JSON body"
          {ok: false, error: :http, results: []}
        end
      else
        body = response.body.to_s
        body = body[0, 200] if body.length > 200
        Rails.logger.error "OpenSymbols API error: #{response.code} - #{body}"
        {ok: false, error: :http, results: []}
      end
    end

    def repo_params_for(library)
      case library
      when 'opensymbols', 'original'
        {repo: nil, favor: nil}
      when 'tawasol'
        {repo: nil, favor: 'tawasol'}
      when 'noun-project', 'sclera', 'arasaac', 'mulberry', 'twemoji', 'pcs', 'symbolstix'
        {repo: library, favor: nil}
      else
        nil
      end
    end

    def format_lingolinq_images(results, protected_source)
      results.map do |symbol|
        {
          'url' => symbol['image_url'],
          'image_url' => symbol['image_url'],
          'thumbnail_url' => symbol['image_url'],
          'content_type' => content_type_for_extension(symbol['extension']),
          'width' => symbol['width'],
          'height' => symbol['height'],
          'external_id' => symbol['id'],
          'public' => !protected_source,
          'protected' => !!protected_source,
          'protected_source' => protected_source,
          'license' => {
            'type' => symbol['license'],
            'copyright_notice_url' => symbol['license_url'],
            'source_url' => symbol['source_url'],
            'author_name' => symbol['author'],
            'author_url' => symbol['author_url'],
            'uneditable' => true
          }
        }
      end
    end
    
    # The token cache lives in the app's shared Redis (RedisInit.default). It is best effort: with no
    # Redis configured, or Redis failing, the token is requested anew, as it was before this cache
    # worked. A Redis error must not escape, because search_result and search_many read the token
    # outside their own error handling. Only the token and its expiry are stored, never the secret.
    def token_cache
      RedisInit.default
    end

    def get_cached_token
      redis = token_cache
      return nil unless redis
      token_data = redis.get("#{CACHE_KEY_PREFIX}:token")
      if token_data
        data = JSON.parse(token_data) rescue nil
        if data && data['token'] && data['expires_at']
          expires_at = Time.parse(data['expires_at']) rescue nil
          if expires_at && expires_at > (Time.now + TOKEN_EXPIRY_BUFFER)
            return data['token']
          end
        end
      end
      nil
    rescue Redis::BaseError => e
      Rails.logger.warn "OpenSymbols token cache read failed: #{e.class}"
      nil
    end

    def cache_token(token, expires_in_seconds = 3600)
      redis = token_cache
      return unless redis
      expires_at = Time.now + expires_in_seconds - TOKEN_EXPIRY_BUFFER
      token_data = {
        token: token,
        expires_at: expires_at.iso8601
      }
      redis.setex("#{CACHE_KEY_PREFIX}:token", expires_in_seconds, token_data.to_json)
    rescue Redis::BaseError => e
      Rails.logger.warn "OpenSymbols token cache write failed: #{e.class}"
    end

    def clear_token_cache
      redis = token_cache
      redis.del("#{CACHE_KEY_PREFIX}:token") if redis
    rescue Redis::BaseError => e
      Rails.logger.warn "OpenSymbols token cache clear failed: #{e.class}"
    end

    def generate_new_token
      secret = ENV['OPENSYMBOLS_SECRET']
      
      unless secret
        Rails.logger.error "OPENSYMBOLS_SECRET not configured"
        return nil
      end
      
      begin
        response = Typhoeus.post(
          "https://www.opensymbols.org/api/v2/token",
          body: { secret: secret },
          timeout: 10
        )
        
        if response.success?
          data = JSON.parse(response.body)
          token = data['access_token']
          
          if token
            # Cache for 50 minutes (tokens typically last 1 hour)
            cache_token(token, 3000)
            return token
          else
            Rails.logger.error "No access_token in OpenSymbols response"
            return nil
          end
        else
          Rails.logger.error "Failed to generate OpenSymbols token: #{response.code} - #{response.body}"
          return nil
        end
      rescue => e
        Rails.logger.error "OpenSymbols token generation exception: #{e.message}"
        return nil
      end
    end
    
    def parse_search_results(results)
      return [] unless results.is_a?(Array)
      
      results.map do |result|
        {
          'id' => result['id'],
          'symbol_key' => result['symbol_key'],
          'name' => result['name'],
          'locale' => result['locale'],
          'license' => result['license'],
          'license_url' => result['license_url'],
          'author' => result['author'],
          'author_url' => result['author_url'],
          'source_url' => result['source_url'],
          'skins' => result['skins'],
          'repo_key' => result['repo_key'],
          'hc' => result['hc'],
          'extension' => result['extension'],
          'image_url' => result['image_url'],
          'width' => result['width'],
          'height' => result['height'],
          'search_string' => result['search_string'],
          'unsafe_result' => result['unsafe_result']
        }
      end
    end
    
    def fetch_defaults_bulk(repo, words, locale)
      token = access_token
      return {} unless token

      url = "https://www.opensymbols.org/api/v2/repositories/#{repo}/defaults"
      body = { words: words, allow_search: true, locale: locale }.to_json
      headers = { 'Authorization' => "Bearer #{token}", 'Content-Type' => 'application/json' }

      begin
        response = Typhoeus.post(url, body: body, headers: headers, timeout: 10)

        if token_rejected?(response)
          clear_token_cache
          token = generate_new_token
          return {} unless token
          response = Typhoeus.post(url, body: body, headers: { 'Authorization' => "Bearer #{token}", 'Content-Type' => 'application/json' }, timeout: 10)
        end

        if response.code == 429
          Rails.logger.warn 'OpenSymbols API throttled'
          return {}
        end

        return {} unless response.success?

        raw = JSON.parse(response.body)
        transform_defaults_results(raw.is_a?(Hash) ? raw : {})
      rescue => e
        Rails.logger.error "OpenSymbols Defaults API exception: #{e.message}"
        {}
      end
    end

    # Transform defaults API response to LingoLinq format
    # The defaults endpoint returns {word => symbol_object}
    # We preserve the hash structure but transform each symbol_object
    def transform_defaults_results(results)
      return {} unless results.is_a?(Hash)

      transformed = {}
      results.each do |word, symbol|
        next unless symbol.is_a?(Hash) && symbol['image_url']

        # Keep the API field names that uploader.rb expects
        transformed[word] = {
          'id' => symbol['id'],
          'image_url' => symbol['image_url'],
          'extension' => symbol['extension'],
          'width' => symbol['width'],
          'height' => symbol['height'],
          'license' => symbol['license'],
          'license_url' => symbol['license_url'],
          'author' => symbol['author'],
          'author_url' => symbol['author_url'],
          'source_url' => symbol['source_url']
        }
      end

      transformed
    end

    def content_type_for_extension(ext)
      return 'image/png' unless ext
      
      type = MIME::Types.type_for(ext)[0]
      type ? type.content_type : 'image/png'
    end
  end
end
