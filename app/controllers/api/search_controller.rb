require 'mime/types'
class Api::SearchController < ApplicationController
  before_action :require_api_token, :except => [:audio, :focuses]
  def symbols
    # Extract query and parameters
    query = params['q']
    locale = (params['locale'] || 'en').split(/-|_/)[0]
    safe = params['safe'] != '0'

    # Determine library - default to 'opensymbols' for backward compatibility
    library = params['library'] || 'opensymbols'

    # Handle premium repository searches
    protected_source = nil
    if query.match(/premium_repo:pcs$/)
      user_allowed = @api_user && @api_user.subscription_hash['extras_enabled']
      if !user_allowed && @api_user && params['user_name']
        ref_user = User.find_by_path(params['user_name'])
        user_allowed = ref_user && ref_user.allows?(@api_user, 'edit') && ref_user.subscription_hash['extras_enabled']
      end
      if user_allowed
        query = query.sub(/premium_repo:pcs$/, '')
        library = 'pcs'
        protected_source = 'pcs'
      else
        return api_error 400, {error: 'premium search not allowed'}
      end
    elsif query.match(/premium_repo:symbolstix$/)
      user_allowed = @api_user && @api_user.subscription_hash['extras_enabled']
      if !user_allowed && @api_user && params['user_name']
        ref_user = User.find_by_path(params['user_name'])
        user_allowed = ref_user && ref_user.allows?(@api_user, 'edit') && ref_user.subscription_hash['extras_enabled']
      end
      if user_allowed
        query = query.sub(/premium_repo:symbolstix$/, '')
        library = 'symbolstix'
        protected_source = 'symbolstix'
      else
        return api_error 400, {error: 'premium search not allowed'}
      end
    end

    # Use Uploader to get results (handles v2 API with OPENSYMBOLS_SECRET fallback to v1)
    Uploader.clear_find_images_error
    results = Uploader.find_images(query, library, locale, @api_user, nil, false, false)

    # The symbol service failed (lib/uploader.rb last_find_images_error): say so, rather than
    # answering 200 [] which the browser shows as "No results found" (#1399 section 2C). Not
    # tallied as a missing symbol.
    if (results.blank?) && Uploader.last_find_images_error
      return api_error 503, {error: 'symbol search failed'}
    end

    # Track missing symbols
    if results.empty? && query && RedisInit.default
      RedisInit.default.hincrby('missing_symbols', query.to_s, 1)
    end

    # Rails 7: render json: expects a hash/array, not a pre-encoded string
    render json: results
  end

  def protected_symbols
    res = false
    ref_user = @api_user
    if params['library'] != 'giphy_asl' && params['user_name'] && params['user_name'] != ''
      maybe_ref_user = User.find_by_path(params['user_name'])
      return unless exists?(maybe_ref_user, params['user_name'])
      if maybe_ref_user.allows?(@api_user, 'edit')
        ref_user = maybe_ref_user
      end
    end
    if params['library']
      res = Uploader.find_images(params['q'], params['library'], 'en', ref_user, @api_user)
    end
    if res == false
      return allowed?(@api_user, 'never_allowed')
    end

    formatted = []
    res.each do |item|
      formatted << {
        'image_url' => item['url'],
        'thumbnail_url' => item['thumbnail_url'] || item['url'],
        'content_type' => item['content_type'],
        'name' => item['name'],
        'width' => item['width'],
        'height' => item['height'],
        'external_id' => item['external_id'],
        'finding_user_name' => @api_user.user_name,
        'protected' => !!item['protected'],
        'protected_source' => params['library'],
        'public' => false,
        'license' => item['license']['type'],
        'author' => item['license']['author_name'],
        'author_url' => item['license']['author_url'],
        'source_url' => item['license']['source_url'],
        'copyright_notice_url' => item['license']['copyright_notice_url']
      }
    end
    # Rails 7: render json: expects a hash/array, not a pre-encoded string
    render json: formatted
  end
  
  def external_resources
    ref_user = @api_user
    if params['user_name'] && params['user_name'] != ''
      ref_user = User.find_by_path(params['user_name'])
      return unless exists?(ref_user, params['user_name'])
      return unless allowed?(ref_user, 'edit')
    end
    res = Uploader.find_resources(params['q'], params['source'], ref_user)
    # Rails 7: render json: expects a hash/array, not a pre-encoded string
    render json: res
  end

  def focuses
    req = Typhoeus.get("https://workshop.openaac.org/api/v1/search/focus?locale=#{CGI.escape(params['locale'] || 'en')}&q=#{CGI.escape(params['q'] || '')}&category=#{CGI.escape(params['category'] || '')}&type=#{CGI.escape(params['type'] || '')}&sort=#{CGI.escape(params['sort'] || '')}", timeout: 10)
    if req.respond_to?(:success?) && !req.success?
      return api_error(502, { error: 'focus search unavailable' })
    end

    json = JSON.parse(req.body)
    return api_error(502, { error: 'invalid focus search response' }) unless json.is_a?(Array)

    render json: json
  rescue JSON::ParserError
    api_error(502, { error: 'invalid focus search response' })
  rescue StandardError => e
    Rails.logger.warn("Focus search proxy failed: #{e.class}: #{e.message}")
    api_error(502, { error: 'focus search unavailable' })
  end
    
  def batch_parts_of_speech
    words = (params['words'] || '').split(',').map(&:strip).reject(&:blank?).uniq.first(100)
    results = {}
    words.each do |word|
      data = WordData.find_word(word)
      if data && data['types']
        results[word] = { 'types' => data['types'], 'word' => data['word'] }
      end
    end
    render json: { results: results }
  end

  def parts_of_speech
    data = WordData.find_word(params['q'])
    res = {}
    if !data && params['suggestions']
      str = "#{params['q']}-not_defined"
      RedisInit.default.hincrby('overridden_parts_of_speech', str, 1) if RedisInit.default
      return api_error 404, {error: 'word not found'} unless data
    end
    
    if params['suggestions']
      # TODO: this is too slow to return real-time, consider caching it on the word_data record
      # res['recent_usage'] = WeeklyStatsSummary.word_trends(params['q'])
    end
    
    if params['suggestions'] && (data['sentences'] || []).length == 0
      str = "#{params['q']}-no_sentences"
      RedisInit.default.hincrby('overridden_parts_of_speech', str, 1) if RedisInit.default
    end

    # Rails 7: render json: expects a hash, not a pre-encoded string
    render json: res.merge(data || {})
  end
  
  def proxy
    # TODO: must be escaped to correctly handle URLs like 
    # "https://opensymbols.s3.amazonaws.com/libraries/arasaac/to be reflected.png"
    # but it must also work for already-escaped URLs like
    # "http://www.stephaniequinn.com/Music/Commercial%2520DEMO%2520-%252013.mp3"
    url_param = params['url'] || ''
    
    # Handle S3 paths - convert relative S3 paths to full S3 URLs
    # Paths like /extras.../BoardDownstreamButtonSet/... are S3 paths, not server paths
    if url_param.start_with?('/extras') || url_param.start_with?('/extras-')
      # Reject directory traversal attempts (e.g. /extras-/../../../ or double-encoded %252e%252e)
      decoded = url_param
      10.times do
        prev = decoded
        decoded = URI.decode_www_form_component(decoded) rescue decoded
        break if decoded == prev
      end
      if decoded.include?('..')
        Rails.logger.error("Invalid proxy URL - path traversal rejected: #{url_param}")
        return api_error 400, {error: "Invalid URL: path traversal not allowed", original_url: params['url']}
      end
      # This is an S3 path - convert to full S3 URL
      bucket = ENV['UPLOADS_S3_BUCKET']
      if bucket
        url_param = "https://#{bucket}.s3.amazonaws.com#{url_param}"
      else
        Rails.logger.error("S3 bucket not configured, cannot proxy S3 path: #{url_param}")
        return api_error 400, {error: "S3 bucket not configured", original_url: params['url']}
      end
    # Handle other relative URLs - convert to absolute if they start with /
    elsif url_param.start_with?('/')
      # Relative URL - construct absolute URL from request
      url_param = "#{request.protocol}#{request.host_with_port}#{url_param}"
    end
    
    a, b = url_param.split(/\/\//, 2)
    # Check if b exists and matches pattern before calling .match() to avoid NoMethodError on nil
    b = (b || '').sub(/\/\//, '/').to_s if b && b.match(/^opensymbols/)
    url = [a, b].join("//")
    
    # Validate that we have a proper absolute URL
    unless url.match(/^https?:\/\//)
      # Distinguish between S3 configuration issues and general URL format issues
      original_url = params['url'] || url_param
      if original_url.start_with?('/extras') || original_url.start_with?('/extras-')
        Rails.logger.error("Invalid proxy URL - S3 path could not be converted to absolute URL: #{original_url}")
        return api_error 400, {error: "S3 path could not be converted to absolute URL. Check S3 bucket configuration.", original_url: original_url}
      else
        Rails.logger.error("Invalid proxy URL (not absolute): #{original_url}")
        return api_error 400, {error: "Invalid URL: must be an absolute URL (starting with http:// or https://)", original_url: original_url}
      end
    end
    
    uri = URI.parse(url) rescue nil
    Rails.logger.warn("proxying #{url}")
    
    unless uri
      # Try escaping the URL
      begin
        uri = URI.parse(URI.escape(url))
      rescue => e
        Rails.logger.error("Failed to parse proxy URL: #{url} - #{e.message}")
        return api_error 400, {error: "Invalid URL format: #{e.message}"}
      end
    end
    
    error = nil
    error_status = 400
    s3_cache_miss = false
    fetched_content_type = nil
    fetched_body = nil
    begin
      request = safe_proxy_request(uri.to_s)
      redirects = 0
      loop do
        fetched_content_type, fetched_body = get_url_in_chunks(request)
        break unless fetched_content_type == 'redirect'

        redirects += 1
        raise BadFileError, 'too many redirects' if redirects > SafeHttp::MAX_REDIRECTS

        request = safe_proxy_request(fetched_body)
      end
    rescue BadFileError => e
      error = e.message
      # A sync tries a picture again after a 5xx and gives up on a 4xx (passing_failure, sync_board_fallback.js).
      error_status = 504 if e.is_a?(DownloadTimeoutError)
      s3_cache_miss = e.message.match?(/(?:status |, )(403|404)\b/)
      Rails.logger.error("Proxy error for #{url}: #{error}")
    rescue => e
      error = "Failed to fetch URL: #{e.message}"
      Rails.logger.error("Proxy exception for #{url}: #{e.class.name} - #{e.message}")
      Rails.logger.error(e.backtrace.join("\n"))
    end

    # If fetching a button_set_cache URL got a 403/404 from S3, the DB pointer
    # is stale: regenerate the button_set and retry the fetch against the new URL.
    # Without this, a single missing S3 object leaves users stuck with a
    # spinning "Loading..." forever (observed 2026-04-20..22, staging).
    # Only self-heal on 403/404 cache misses, not timeouts or other errors,
    # to avoid masking real upstream problems.
    if s3_cache_miss && @api_user
      retried = attempt_button_set_regenerate(url)
      if retried
        fetched_content_type, fetched_body = retried
        error = nil
      end
    end

    if !error
      render json: proxy_answer_json(fetched_content_type, fetched_body)
    else
      api_error error_status, {error: error}
    end
  end

  private

  # The proxy's answer, {"content_type":...,"data":"data:<type>;base64,<data>"}, written into one buffer of
  # the exact size: the same bytes as `render json: {content_type:, data:}`, without the separate base64,
  # data and JSON copies of the data (about 5.6 times the body before, 1.33 now; P18). The content type comes
  # from the remote server, so it is JSON-encoded, never interpolated.
  def proxy_answer_json(content_type, body)
    head = +'{"content_type":'
    head << content_type.to_json << ',"data":'
    # The encoded prefix ends with its closing quote; drop it so the base64 data continues the string.
    head << ('data:' + content_type + ';base64,').to_json.chomp('"')
    # pack(buffer:) marks the whole string 7-bit, which is wrong once the head holds non-ASCII bytes (its length
    # and hash would disagree with its bytes). A content type like that is rare; build that answer the old way.
    return {content_type: content_type, data: 'data:' + content_type + ';base64,' + Base64.strict_encode64(body)}.to_json unless head.ascii_only?
    out = String.new(capacity: head.bytesize + ((body.bytesize + 2) / 3) * 4 + 2)
    out << head
    [body].pack('m0', buffer: out)
    out << '"}'
    out.force_encoding(Encoding::UTF_8)
  end

  def safe_proxy_request(url)
    request = SafeHttp.build_typhoeus_request(url)
    raise BadFileError, 'blocked or invalid URL' unless request
    request
  end

  def attempt_button_set_regenerate(url)
    match = url.to_s.match(%r{/button_set_cache/([^/]+)/})
    return nil unless match
    button_set_gid = match[1]

    cooldown_key = "proxy_regen/#{button_set_gid}"
    if RedisInit.default && RedisInit.default.get(cooldown_key)
      Rails.logger.warn("Proxy regen cooldown active for #{button_set_gid}, skipping")
      return nil
    end
    RedisInit.default.setex(cooldown_key, 60, '1') if RedisInit.default

    button_set = BoardDownstreamButtonSet.find_by_global_id(button_set_gid)
    return nil unless button_set

    board = button_set.board
    return nil unless board && board.allows?(@api_user, 'view')

    if button_set.data['remote_paths'].is_a?(Hash)
      remote_paths = button_set.data['remote_paths']
      original_count = remote_paths.size
      remote_paths.delete_if do |_hash, obj|
        obj.is_a?(Hash) && obj['path'] && url.to_s.include?(obj['path'])
      end
      button_set.save if remote_paths.size < original_count
    end

    board_id = button_set.related_global_id(button_set.board_id)
    Rails.logger.warn("Proxy regenerating button_set #{button_set_gid} (board #{board_id}) after miss on #{url}")
    result = BoardDownstreamButtonSet.generate_for(board_id, @api_user.global_id) rescue nil
    return nil unless result && result[:success] && result[:url]
    return nil if result[:url] == url

    retry_request = safe_proxy_request(result[:url])
    content_type, body = get_url_in_chunks(retry_request)
    [content_type, body]
  rescue => e
    Rails.logger.error("Proxy regenerate-and-retry failed for #{url}: #{e.class.name} - #{e.message}")
    nil
  end

  public
  
  def apps
    res = AppSearcher.find(params['q'], params['os'])
    # Rails 7: render json: expects a hash/array, not a pre-encoded string
    render json: res
  end
  
  def audio
    req = nil
    content_type = 'audio/wav'
    if params['locale'] && params['locale'].match(/^ga/)
      # Irish (Gaeilge) TTS via abair.ie is DISABLED. The Trinity College Dublin / ADAPT
      # endpoint has no DPA/SCCs on file and would receive raw, unscrubbed user utterance
      # text (finding LL-a167848115, docs/legal/SUBPROCESSORS.md #17). Disabled 2026-07-23
      # per CEO decision rather than executing a DPA. Re-enable only once a DPA/SCCs exist.
      return api_error 400, {error: 'irish tts disabled'}
    # elsif params['locale'] && params['locale'].match(/^uk/)
    #   req = Typhoeus.post("https://hf.space/gradioiframe/robinhad/ukrainian-tts/+/api/predict/", body: {data: [params['text'], "uk/mai/vits-tts"]}.to_json, headers: {'Content-Type': 'application/json'})
    #   json = JSON.parse(req.body) rescue nil
    #   req = nil
    #   if json
    #     req = nil
    #     pre, data = json['data'][0].split(/,/)
    #     type = pre.match(/data:([^;]+);/)[1]
    #     if data && type
    #       bytes = Base64.decode64(data)
    #       req = OpenStruct.new(body: bytes, headers: {'Content-Type' => type})
    #     end
    #   end
    elsif ENV['GOOGLE_TTS_TOKEN']
      # TODO: API for getting a list of all available remote languages
      json = nil
      cache = RedisInit.permissions.get("google/voices/#{params['locale'] || 'en'}") rescue nil
      if cache
        json = JSON.parse(cache) rescue nil
      end
      if !json || json['voices'].length == 0
        req = Typhoeus.get("https://texttospeech.googleapis.com/v1/voices?languageCode=#{CGI.escape(params['locale'] || 'en')}&key=#{ENV['GOOGLE_TTS_TOKEN']}")
        json = JSON.parse(req.body) rescue nil
        if json && (!json['voices'] || json['voices'].length == 0)
          req = Typhoeus.get("https://texttospeech.googleapis.com/v1/voices?languageCode=#{CGI.escape((params['locale'] || 'en').split(/-|_/)[0])}&key=#{ENV['GOOGLE_TTS_TOKEN']}")
          json = JSON.parse(req.body) rescue nil
        end
        cache = nil
      end

      req = nil
      if json && !cache
        Permissions.setex(RedisInit.permissions, "google/voices/#{params['locale']}", 72.hours.to_i, json.to_json)
      end
      return api_error 400, {error: 'no voice found', locale: params['locale']} unless json && json['voices'] && json['voices'][0]
      if json && json['voices'] && json['voices'][0]
        gender = params['voice_id'] if ['male', 'female'].include?(params['voice_id'])
        voices = json['voices'].sort_by{|v| (v['name'] || '').match(/neural2/i) ? 0 : ((v['name'] || '').match(/wavenet/i) ? 1 : 2)}
        voice = voices.detect{|v| v['ssmlGender'] && v['ssmlGender'].upcase == (params['voice_id'] || '').upcase && v['languageCodes'].include?(params['locale']) }
        voice = voices.detect{|v| (v['languageCodes'] || []).include?(params['locale']) }
        voice = voices.detect{|v| v['ssmlGender'] && v['ssmlGender'].upcase == (params['voice_id'] || '').upcase }
        voice ||= voices[0]
        loc = params['locale']
        if voice && voice['languageCodes'] && !(voice['languageCodes'] || []).include?(params['locale'])
          loc = voice['languageCodes'][0]
        end
        # https://cloud.google.com/text-to-speech/?hl=en_US&_ga=2.240949507.-1294930961.1646091692
        content_type = 'audio/mp3' if params['mp3'] != '0'
        res = Typhoeus.post("https://texttospeech.googleapis.com/v1/text:synthesize?key=#{ENV['GOOGLE_TTS_TOKEN']}", body: 
          {
            audioConfig: {audioEncoding: content_type == 'audio/mp3' ? 'MP3' : 'LINEAR16', pitch: 0, speakingRate: 1},
            input: {text: params['text']},
            voice: {languageCode: loc, name: voice['name']}
          }.to_json, headers: {'Content-Type': 'application/json'}
        )
        json = JSON.parse(res.body) rescue nil
        if json && json['audioContent']
          bytes = Base64.decode64(json['audioContent'])
          req = OpenStruct.new(body: bytes, headers: {'Content-Type' => 'audio/wav'})
        end
      end
    else
      # No contracted TTS provider is configured (GOOGLE_TTS_TOKEN unset) and the
      # locale is not Irish/Abair. The former consumer translate.google.com/translate_tts
      # fallback was removed: it is an unauthenticated consumer endpoint with no DPA/BAA
      # basis and must never receive user utterance text (finding LL-a167848115).
      return api_error 400, {error: 'no tts provider configured'}
    end
    return api_error 400, {error: 'remote request failed'} unless req && !req.body.blank?
    response.headers['Content-Type'] = content_type
    send_data req.body, :type => content_type, :disposition => 'inline'
  end
  

  # The proxy's own download limit, below Uploader::CONTENT_LENGTH_RANGE (200 MB). The answer holds the body
  # and its base64 copy, so a file near 200 MB would take about 0.6 GB of a 2 GiB web instance. Until P18 the
  # per-chunk copying made files over roughly 35 to 40 MB run past the 14 s download limit, so the 200 MB limit
  # was never reached in practice. A picture the server downloads is kept up to 20 MB
  # (Uploadable::LARGE_IMAGE_MAX_BYTES); a direct upload may be larger. The largest production proxy answer
  # from 2026-11-01 to 2026-12-18 was 5.1 MB.
  PROXY_MAX_BYTES = 32.megabytes.to_i

  def get_url_in_chunks(request)
    content_type = nil
    # Added to in place: `body += chunk` copied the whole body for each chunk (about 800 MB allocated for a
    # 5 MB picture in 16 KB chunks), which the web server then kept (P18).
    body = String.new(encoding: Encoding::BINARY)
    limit = [Uploader::CONTENT_LENGTH_RANGE, PROXY_MAX_BYTES].min
    so_far = 0
    done = false
    url_response = nil
    redirect_url = nil
    request.on_headers do |response|
      # For some reason, headers aren't populated until first body chunk
     url_response = response
    end
    # This block runs inside libcurl (Ethon's Curl.easy_perform). Never leave it with `return`: that jumps
    # out through libcurl's C frames mid-transfer, which ffi does not guard (it rescues only exceptions)
    # and which abandons the handle. Answering :abort ends the transfer through libcurl instead.
    request.on_body do |chunk|
      next :abort if redirect_url
      if url_response
        response = url_response
        # Some services (ahem, flickr) are returning a Location header, along with the response body
        if response.headers['Location'] && (response.code >= 300 || (response.headers['Content-Length'] && response.headers['Content-Length'].to_i <= response.headers['Location'].length))
          redirect_url = URI.escape(response.headers['Location'])
          next :abort
        elsif response.code == 302 && response.headers['Link']
          redirect_url = URI.escape(response.headers['Link'].split(/<|>/)[1])
          next :abort
        end
        if response.success? || response.code == 200
          content_type = response.headers['Content-Type']
          if !content_type.match(/^image/) && !content_type.match(/^audio/) && !content_type.match(/text\/json/)
            raise BadFileError, "Invalid file type, #{content_type}"
          end
        else
          raise BadFileError, "File not retrieved, status #{response.code} for #{request.url}"
        end
        url_response = nil
      end
      so_far += chunk.size
      if so_far < limit
        body << chunk
      else
        raise BadFileError, "File too big (> #{limit})"
      end
    end
    request.on_complete do |response|
      # An aborted redirect ends with curl's write_error; it is not a failed download.
      next if redirect_url
      if !response.success? && response.code != 200
        raise DownloadTimeoutError, 'Download timed out' if response.try(:timed_out?)
        raise BadFileError, "Bad file, #{response.code}"
      end
      # A transfer cut off part way still reports HTTP 200; curl's return code says it did not finish
      # (e.g. :partial_file). Refuse it, or the app saves a broken picture (#1221).
      return_code = response.respond_to?(:return_code) ? response.return_code : nil
      raise DownloadTimeoutError, 'Download timed out' if return_code == :operation_timedout
      raise BadFileError, "Download did not finish (#{return_code})" if return_code && return_code != :ok
      done = true
    end
    request.run
    return ['redirect', redirect_url] if redirect_url
    content_type ||= request.headers['Content-Type']
    return [content_type, body]
  end
  
  class BadFileError < StandardError
  end

  class DownloadTimeoutError < BadFileError
  end
end
