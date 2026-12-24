require 'safe_http'

module Converters::Utils
  require_relative 'lingo_linq'

  def self.find_by_data_url(data_url)
    return nil unless data_url.is_a?(String)
    pre, path = data_url.split(/\/api\/v1\//)
    return nil unless path
    return nil unless pre == JsonApi::Json.current_host
    type, key = path.split(/\//, 2)
    if type == 'images'
      return ButtonImage.find_by_global_id(key)
    elsif type == 'sounds'
      return ButtonSound.find_by_global_id(key)
    elsif type == 'boards'
      return Board.find_by_path(key)
    end
    nil
  end
  
  def self.board_to_remote(board, user, opts)
    user = User.find_by_path(user) if user.is_a?(String)
    file_type = opts['file_type']
    includes = opts['include']
    headerless = opts['headerless'] || false
    text_on_top = opts['text_on_top'] || false
    transparent_background = opts['transparent_background'] || false
    symbol_background = opts['symbol_background'] || (transparent_background ? 'transparent' : 'white')
    text_case = opts['text_case'] || 'default'
    text_only = opts['text_only'] || false

    font = nil
    if opts['font']
      if opts['font'] == 'default'
        font = File.expand_path('../../../public/fonts/TimesNewRoman.ttf', __FILE__)
      elsif opts['font'] == 'comic_sans'
        font = File.expand_path('../../../public/fonts/ComicSans.ttf', __FILE__)
      elsif opts['font'] == 'open_dyslexic'
        font = File.expand_path('../../../public/fonts/OpenDyslexicAlta-Regular.ttf', __FILE__)
      elsif opts['font'] == 'architects_daughter'
        font = File.expand_path('../../../public/fonts/ArchitectsDaughter.ttf', __FILE__)
      end
    end
    Progress.update_current_progress(0.1, :preconverting_file)
    path = OBF::Utils.temp_path("stash")

    content_type = nil
    if file_type == 'obf'
      content_type = 'application/obf'
    elsif file_type == 'obz'
      content_type = 'application/obz'
    elsif file_type == 'pdf'
      content_type = 'application/pdf'
    else
      raise "Unrecognized conversion type: #{file_type}"
    end
    opts['version'] = '1.0'
    key = GoSecure.sha512(board.id.to_s, 'board_id')
    
    opts_hash = Digest::MD5.hexdigest(opts.to_json)[0, 20]
    
    filename = "board_" + board.current_revision + opts_hash + "." + file_type.to_s
    remote_path = "downloads/#{key}/#{filename}"
    url = Uploader.check_existing_upload(remote_path)[:url]
    return url if url
    Progress.update_current_progress(0.2, :converting_file)
    
    Progress.as_percent(0.2, 0.9) do
      if file_type == 'obz'
        Converters::LingoLinq.to_obz(board, path, {'user' => user})
      elsif file_type == 'obf'
        Converters::LingoLinq.to_obf(board, path)
      elsif file_type == 'pdf'
        Converters::LingoLinq.to_pdf(board, path, {
          'user' => user, 
          'packet' => (includes == 'all'), 
          'headerless' => !!headerless, 
          'text_on_top' => !!text_on_top, 
          'transparent_background' => !!transparent_background,
          'symbol_background' => symbol_background,
          'font' => font,
          'text_case' => text_case,
          'text_only' => text_only
        })
      end
    end
    Progress.update_current_progress(0.9, :uploading_file)
    if file_type == 'obf' || file_type == 'obz'
      size = File.size(path) rescue 0
      if file_type == 'obf' && size < 200
        raise "OBF export produced invalid file (#{size} bytes)"
      end
      if file_type == 'obf'
        content = File.read(path, encoding: 'UTF-8')
        if content && content.length > 0
          begin
            JSON.parse(content)
          rescue JSON::ParserError, Encoding::UndefinedConversionError, Encoding::InvalidByteSequenceError => e
            raise "OBF export produced invalid JSON: #{e.class}: #{e.message}"
          end
        end
      end
    end
    url = (Uploader.remote_upload(remote_path, path, content_type) || {})[:url]
    raise "File not uploaded" unless url
    File.unlink(path) if File.exist?(path)
    return url
  end
  
  def self.remote_to_boards(user, url)
    result = []
    Progress.update_current_progress(0.1, :downloading_file)
    # Uploads bucket blocks public access; unsigned GETs return 403 XML which
    # rubyzip misreports as "Zip end of central directory signature not found".
    # Same signing path as Converters::ApiJsonBundle (JSON board import).
    fetch_url = Uploader.signed_internal_url(url).presence || url
    response = SafeHttp.get(fetch_url)
    raise "failed to download board file (#{response.code})" unless response.success?
    file = Tempfile.new('stash')
    file.binmode
    file.write response.body
    file.close
    Progress.update_current_progress(0.2, :processing_file)
    ImportLimits.during_import do
      Progress.as_percent(0.2, 1.0) do
        if url.match(/\.obz$/) || response.headers['Content-Type'] == 'application/obz'
          boards = Converters::LingoLinq.from_obz(file.path, {'user' => user, 'private_import' => true}) do |count|
            yield count if block_given?
          end
          result = boards
        elsif url.match(/\.obf$/) || response.headers['Content-Type'] == 'application/obf'
          ImportLimits.check_json_file!(file.path)
          board = Converters::LingoLinq.from_obf(file.path, {'user' => user, 'private_import' => true})
          result = [board]
        else
          raise "Unrecognized file type: #{response.headers['Content-Type']}"
        end
        file.unlink
      end
    end
    return result
  end
end
