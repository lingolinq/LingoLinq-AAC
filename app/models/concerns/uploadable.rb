require 'mime/types'
require 'uri'
require Rails.root.join('lib/svg_sanitizer').to_s
require Rails.root.join('lib/image_magick_runner').to_s

module Uploadable
  extend ActiveSupport::Concern

  # Worker/job argument: upload bytes from settings['data_uri'] instead of fetching a URL.
  UPLOAD_FROM_STORED_DATA_URI = '__upload_stored_data_uri__'

  # Max size for data URIs stored in DB when S3 upload fails. Prevents DB bloat from large images.
  # 512KB is enough for typical button images (400x400) but blocks oversized photos.
  DATA_URI_STORE_MAX_BYTES = 512 * 1024

  # A failed server-side post is retried by retry_failed_uploads (hourly, through
  # scheduler:dispatch), never by check_for_pending, with back-off and a cap (lingolinq_mobile#3).
  UPLOAD_RETRY_LIMIT = 6
  UPLOAD_FAILURE_KEYS = ['upload_failed_at', 'upload_failures', 'upload_retry_at', 'upload_rejection_reason', 'stand_in'].freeze
  # A stand-in copy is a shrunk one: the first retries download the original again (F6).
  STAND_IN_ADDRESS_RETRIES = 2

  # F6 large pictures. A raster image may be downloaded up to LARGE_IMAGE_MAX_BYTES; one over
  # SvgSanitizer::MAX_BYTES (5 MB, still the limit for sounds, SVGs and what is stored) is shrunk to fit
  # SHRINK_MAX_SIDE first. Its header is read before any decode, and the decode is refused past these
  # budgets: measured 2026-12-12 under Debian bookworm's ImageMagick limits, a shrink costs about 15-30
  # bytes a pixel (temp files included, which are memory on Cloud Run), and the worker has 2 GiB.
  LARGE_IMAGE_MAX_BYTES = 20 * 1024 * 1024
  SHRINK_MAX_SIDE = 1024
  JPEG_MAX_SIDE = 16_384 # decoded with a jpeg:size hint, so the cost stays small
  STILL_PIXEL_BUDGET = 24_000_000
  GIF_PIXEL_BUDGET = 12_000_000 # frames x the full canvas, which -coalesce draws every frame at
  # identify -ping still builds a structure per frame (measured 2026-12-12: 3 GB for a 1.5 MB GIF of 100,000
  # 1x1 frames), so the header read stops after this many; a picture with more is over budget.
  MAX_HEADER_FRAMES = 300
  TOO_LARGE_REASONS = ['too_large', 'too_large_no_size'].freeze

  PROTECTED_IMAGE_URL_MATCHER = /\/api\/v1\/users\/.+\/protected_image/

  # Shared by url_for and ButtonImage#settings_for so the protected_image
  # token-minting logic (and any future changes to it) lives in one place.
  def self.tokenize_protected_image_url(url, user)
    return url unless user && url && url.match(PROTECTED_IMAGE_URL_MATCHER)
    url + (url.match(/\?/) ? '&' : '?') + "user_token=#{user.protected_image_token}"
  end

  def file_type 
    if self.is_a?(ButtonImage)
      'images'
    elsif self.is_a?(ButtonSound)
      'sounds'
    elsif self.is_a?(UserVideo)
      'videos'
    else
      'objects'
    end
  end
  
  def confirmation_key
    GoSecure.sha512(self.global_id + self.class.to_s, 'uploadable_file')
  end
  
  def best_url
    res = nil
    if self.settings && self.settings['cached_copy_url']
      res = self.settings['cached_copy_url']
    else
      res = Uploader.fronted_url(self.url)
    end
    # URI.decode was removed; use the default parser to unescape percent-encoded spaces
    res = URI::DEFAULT_PARSER.unescape(res) if res && res.match(/%20/)
    res
  end

  def full_filename
    return self.settings['full_filename'] if self.settings['full_filename']
    extension = ""
    type = MIME::Types[self.content_type]
    type = type && type[0]
    extension = ("." + type.extensions.first) if type && type.extensions && type.extensions.length > 0
    self.settings['full_filename'] = self.file_path + self.file_prefix + extension
    self.save
    self.settings['full_filename']
  end
  
  def url_for(user)
    Uploadable.tokenize_protected_image_url(self.url, user)
  end
  
  def file_prefix
    sha = GoSecure.sha512(self.global_id, self.created_at.iso8601)
    self.global_id + "-" + sha
  end
  
  def file_path
    digits = self.id.to_s.split(//)
    self.file_type + "/" + digits.join("/") + "/"
  end
  
  def content_type
    self.settings['content_type'] || raise("content type required for uploads")
  end
  
  def pending_upload?
    !!self.settings['pending']
  end
  
  def process_url(url, non_user_params)
    already_stored = Uploader.valid_remote_url?(url)
    if already_stored || non_user_params[:download] == false
      self.url = url
    else
      self.settings['pending_url'] = url
    end
    self.settings.delete('upload_rejection_reason') # a new address starts over
    @remote_upload_possible = non_user_params[:remote_upload_possible]
    url
  end
  
  def check_for_pending
    self.settings ||= {}
    self.settings['pending'] = !!(!self.url || self.settings['pending_url'])

    remote_upload_possible = @remote_upload_possible
    remote_upload_possible = false if requires_server_sanitized_upload?

    # If there's no client to handle remote upload, go ahead and unmark it as
    # pending and schedule a bg job to download server-side
    if !remote_upload_possible && self.settings['pending']
      if self.settings['pending_url'].present?
        self.settings['pending'] = false
        self.url = self.settings['pending_url'].to_s
        @upload_to_remote_arg = self.settings['pending_url'].to_s
      elsif !self.url && self.settings['data_uri'].present? && requires_server_sanitized_upload?
        self.settings['pending'] = false
        # Not again after a failed post (retry_failed_uploads owns it) or during an upload.
        @upload_to_remote_arg = UPLOAD_FROM_STORED_DATA_URI unless self.settings['upload_failed_at'] || @uploading_to_remote
      end
    end
    # TODO: check if it's a protected image (i.e. lessonpix) and download a cached
    # copy according. Keep the link pointing to our API for permission checks,
    # but store somewhere and allow for redirects
    true
  end

  def requires_server_sanitized_upload?
    return false unless file_type == 'images'
    return true if SvgSanitizer.svg_content_type?(self.settings['content_type'])
    return true if self.settings['data_uri'].to_s.match?(/\Adata:image\/svg\+xml/i)

    stored = self.data if respond_to?(:data)
    stored.to_s.match?(/\Adata:image\/svg\+xml/i)
  end
  
  def check_for_removable
    if self.url && Uploader.removable_remote_url?(self.url)
      self.removable = true
    end
    true
  end
  
  # Runs inside the destroy's transaction, where the destroyed row is already gone. If the job cannot be queued, the
  # error rolls the destroy back. A job already queued is not withdrawn if a later step rolls the destroy back (as
  # before this check existed). The file is deleted only when this row may delete it
  # (Uploader.removable_by_destroyed_row?); a kept file is logged by the row's class and id, never by its key.
  def schedule_remote_removal_if_unique
    if self.url && self.removable
      if Uploader.removable_by_destroyed_row?(self.url)
        Worker.schedule(Uploader, :remote_remove, self.url)
        return true
      end
      Rails.logger.info("Remote removal not scheduled for #{self.class.name} #{self.global_id}: not this record's unused media upload")
    end
    false
  end

  def check_for_cached_copy
    if self.url && Uploader.protected_remote_url?(self.url) && self.settings && !self.settings['cached_copy_url']
      # Try a little bit to find an existing cache url before resorting to a bg job
      found = ButtonImage.where(url: self.url).limit(3)
      found.each do |bi|
        self.settings['cached_copy_url'] ||= bi.settings['cached_copy_url'] if bi.settings['cached_copy_url']
        label = self.settings['button_label'] || self.settings['search_term']
        if label && bi.settings['fallback'] && (bi.settings['button_label'] == label || bi.settings['search_term'] == label)
          self.settings['fallback'] ||= bi.settings['fallback']
        end
      end
    end
  end
    
  def upload_after_save
    if @upload_to_remote_arg
      self.schedule(:upload_to_remote, @upload_to_remote_arg)
      @upload_to_remote_arg = nil
    end
    if self.url && Uploader.protected_remote_url?(self.url) && self.settings && !self.settings['cached_copy_url']
      if !self.settings['cached_copy_url']
        self.schedule(:assert_cached_copy)
      end
    end
    if self.url && self.settings && self.settings['content_type'] && self.settings['content_type'].match(/image\/svg/) && !self.settings['rasterized']
      if self.settings['raster_attempted_at'] && self.settings['raster_attempted_at'] > 24.hours.ago.iso8601
        # prevent scheduling loop
      else
        self.schedule(:assert_raster)
      end
    end
    true
  end

  def assert_raster
    if self.settings && self.settings['rasterized'] == 'pending' && (!self.settings['rasterized_at'] || self.settings['rasterized_at'] < 1.week.ago.iso8601)
      self.settings['rasterized'] = nil
    end
    if self.url && self.settings && self.settings['content_type'] && self.settings['content_type'].match(/image\/svg/) && !self.settings['rasterized']
      self.settings['rasterized'] = 'pending'
      self.settings['rasterized_at'] = Time.now.iso8601
      res = SafeHttp.head(URI.escape("#{self.url}.raster.png"))
      # check if there's already a .raster.png for the image (i.e. on opensymbols)
      if res.success?
        self.settings['rasterized'] = 'from_url'
        self.save
      else
        self.settings['raster_attempted_at'] = Time.now.iso8601
        self.save
        self.schedule(:upload_to_remote, self.url, true)
      end
    end
  end

  def raster_url(skinned_url=nil)
    if self.settings && self.settings['rasterized'] == 'from_url' && self.url
      "#{skinned_url || self.url}.raster.png"
    elsif self.settings && self.settings['rasterized'] == 'from_filename' && self.full_filename
      if skinned_url
        "#{skinned_url}.raster.png"
      else
        "#{ENV['UPLOADS_S3_CDN'] || "https://#{ENV['UPLOADS_S3_BUCKET']}.s3.amazonaws.com"}/#{self.full_filename}.raster.png"
      end
    else
      nil
    end
  end

  def possible_raster(skinned_url=nil)
    url = skinned_url || self.url
    res = nil
    if url && url.match(/libraries\/mulberry/) && url.match(/\.svg$/)
      res = "#{url}.raster.png"
    elsif url && url.match(/libraries\/noun-project/) && url.match(/\.svg$/)
      res = "#{url}.raster.png"
    end
    res = res.sub(/varianted-skin\.svg\./, '') if res
    res
  end
  
  def assert_cached_copy
    self.class.assert_cached_copy(self.url)
  end
  
  def remote_upload_params(rasterize=false)
    fn = rasterize ? "#{self.full_filename}.raster.png" : self.full_filename
    # Cached for a year only when this write is the key's final copy, so pictures only: a replaced video
    # with the same extension is stored at its old key again (MediaObject#release_stored_file), and
    # sounds and videos are played from their converted files, not this upload. A picture picked by web
    # address is posted twice: the browser's copy, then the server's own download of the address
    # (upload_success keeps it as pending_url, check_for_pending queues the fetch), which may be shrunk
    # or newer; upload_to_remote clears pending_url before it posts, so its copy is the one cached.
    final = self.file_type == 'images' && !(self.settings || {})['pending_url'].to_s.match?(/\Ahttps?:/i)
    cache = final ? {immutable: true} : {}
    res = Uploader.remote_upload_params(fn, rasterize ? 'image/png' : self.content_type, **cache)
    res[:success_url] = "#{JsonApi::Json.current_host}/api/v1/#{self.file_type}/#{self.global_id}/upload_success?confirmation=#{self.confirmation_key}"
    res
  end

  def upload_to_remote(source, rasterize=false)
    raise "must have id first" unless self.id
    Uploader.ensure_deployed_uploads_configured!
    # The saves made during an upload (full_filename's first save, the result) must not schedule
    # another upload of the same record from check_for_pending.
    @uploading_to_remote = true
    @retriable_failure_noted = false
    self.settings['pending_url'] = nil
    url = resolve_upload_source(source)
    unless url
      record_upload_rejection(source, 'missing_upload_source')
      return
    end
    file = Tempfile.new(["stash", rasterize ? ".svg" : ""])
    file.binmode
    if url.match(/^data:/)
      self.settings['content_type'] = SvgSanitizer.data_uri_content_type(url) || self.settings['content_type']
      payload = decode_data_uri_body(url)
      if payload.nil?
        record_upload_rejection(url, 'invalid_data_uri')
        return
      end
      if payload.bytesize > SvgSanitizer::MAX_BYTES
        record_upload_rejection(url, 'too_large_no_size') # a 5 MB limit: "under 10 MB" would be wrong
        return
      end
      file.write(payload)
    else
      self.settings['source_url'] = url if !rasterize
      fetch_url = Uploader.sanitize_url(url) || url.to_s
      max_download = file_type == 'images' ? LARGE_IMAGE_MAX_BYTES : SvgSanitizer::MAX_BYTES
      res = SafeHttp.get(fetch_url, maxfilesize: max_download)
      response_content_type = res.headers && res.headers['Content-Type']
      if !res.success? && res.respond_to?(:return_code) && res.return_code == :filesize_exceeded
        record_upload_rejection(url, 'too_large')
        return
      end
      if res.success? && acceptable_remote_content_type?(response_content_type, url)
        body = res.body.to_s
        over_store_limit = body.bytesize > SvgSanitizer::MAX_BYTES
        if body.bytesize > max_download
          record_upload_rejection(url, 'too_large')
          return
        elsif over_store_limit && (file_type != 'images' || SvgSanitizer.looks_like_svg?(body))
          # Only 5 MB is allowed here, so "under 10 MB" would be wrong advice (an SVG; a sound never shows it).
          record_upload_rejection(url, 'too_large_no_size')
          return
        end
        if file_type == 'images' && SvgSanitizer.looks_like_svg?(body)
          self.settings['content_type'] = 'image/svg+xml'
        else
          self.settings['content_type'] = stored_content_type_for_download(response_content_type, url)
        end
        file.write(body)
        if over_store_limit
          file.flush
          case shrink_large_picture!(file)
          when :too_large_no_size
            record_upload_rejection(url, 'too_large_no_size')
            return
          when :keep_outside
            keep_outside_address!(url)
            return
          end
        end

        if file_type == 'images' && !self.settings['width'] && !SvgSanitizer.svg_content_type?(self.settings['content_type'])
          file.flush
          match = ImageMagickRunner.capture('identify', '-format', '%w %h', "#{file.path}[0]").match(/\A(\d+) (\d+)/)
          if match
            self.settings['width'] = match[1].to_i
            self.settings['height'] = match[2].to_i
          end
        end
      else
        # No answer, a 5xx, 408 or 429 can pass: mark it so retry_failed_uploads tries the address again.
        # A wrong content type, another 4xx, or an address SafeHttp refused will not change: a plain rejection.
        if !res.success? && retriable_download_failure?(res)
          note_retriable_upload_failure
        elsif self.settings['stand_in'] && resolve_upload_source(UPLOAD_FROM_STORED_DATA_URI)
          # The original is gone for good: retry from the stand-in instead of giving up.
          self.settings.delete('stand_in')
          note_retriable_upload_failure
        end
        record_upload_rejection(url, 'fetch_failed')
        return
      end
    end
    unless sanitize_stored_image_file!(file, url)
      return
    end
    file.rewind
    if rasterize
      convert_image(file.path)
      file.close
      if !File.exist?("#{file.path}.raster.png")
        if self.settings['rasterized'] == 'pending' && rasterize
          self.settings['rasterized'] = nil 
          self.save
        end
        return
      end
      file = File.open("#{file.path}.raster.png", 'rb')
    end
    params = self.remote_upload_params(rasterize)
    post_params = params[:upload_params]
    post_params[:file] = file

    # upload to s3 from tempfile
    res = Typhoeus.post(params[:post_url], body: post_params)
    if rasterize
      if res.success?
        self.settings['rasterized'] = 'from_filename'
        self.save
      else
        self.settings['rasterized'] = false if self.settings['rasterized'] == 'pending'
        self.save
      end
    else
      if res.success?
        self.url = params[:upload_url] + self.full_filename
        self.settings['pending'] = false
        self.settings['data_uri'] = nil
        self.settings['pending_url'] = nil
        self.settings['errored_pending_url'] = nil
        self.data = nil if self.respond_to?(:data=)
        # Records whose upload failed before transcoding waited for S3 (MediaObject#schedule_transcoding,
        # #1242) can still carry transcoding_attempted from that attempt; let this save schedule it again.
        self.settings.delete('transcoding_attempted') if self.settings['upload_failed_at'] && self.respond_to?(:schedule_transcoding)
        clear_upload_failure
        self.save
      else
        # S3 upload failed - fall back to storing data URI directly when small enough
        # This allows images to work without S3 configuration, but we limit size to prevent DB bloat
        if url.match(/^data:/)
          if url.bytesize <= DATA_URI_STORE_MAX_BYTES
            self.data = url
            self.settings['pending'] = false
            self.settings['pending_url'] = nil
            Rails.logger.warn("S3 upload failed, storing data URI directly for #{self.class.name} #{self.id}")
          else
            self.settings['errored_pending_url'] = url
            Rails.logger.warn("S3 upload failed, data URI too large (#{url.bytesize} bytes > #{DATA_URI_STORE_MAX_BYTES}) for #{self.class.name} #{self.id}")
          end
        elsif store_downloaded_file_fallback!(file, url)
          Rails.logger.warn("S3 upload failed, stored downloaded #{file_type} locally for #{self.class.name} #{self.id}")
        else
          self.settings['errored_pending_url'] = url
        end
        # Every failed post is marked, embedded or not, so check_for_pending stops re-scheduling
        # it (an SVG used to reschedule itself on each save) and retry_failed_uploads owns it.
        note_retriable_upload_failure
        self.save
      end
    end
  ensure
    @uploading_to_remote = false
  end

  # One retry of a failed server-side upload, for retry_failed_uploads and repair:embedded_images
  # (lib/embedded_image_repair.rb). Only a record marked failed that still holds a stored copy, and whose url
  # is still nil or the last outside address upload_to_remote fetched (settings['source_url']), under the cap
  # and past its back-off, is scheduled; the attempt is counted before the job is queued. A successful upload
  # replaces url, so a protected-library cache row keyed by its lingolinq:// url (assert_cached_copy) is never
  # retried. source_url is the last address tried, not where the copy came from: a record given a new web
  # address drops its old copy first (drop_replaced_failed_copy), so the copy is never the one it replaced.
  # Returns true when it scheduled the upload.
  def retry_upload!
    return false unless self.settings && self.settings['upload_failed_at'] && (self.url.nil? || self.url == self.settings['source_url'])
    source = retry_upload_source
    return false unless source
    failures = self.settings['upload_failures'].to_i
    if failures >= UPLOAD_RETRY_LIMIT
      # No more tries: leave the retry index so the hourly job stops loading this record.
      if has_attribute?(:upload_retry_at) && self.upload_retry_at
        self.upload_retry_at = nil
        self.save
      end
      return false
    end
    last = [self.settings['upload_failed_at'].to_i, self.settings['upload_retry_at'].to_i].max
    return false if last > ((2 ** failures).hours - 5.minutes).ago.to_i
    self.settings['upload_failures'] = failures + 1
    self.settings['upload_retry_at'] = Time.now.to_i
    self.save
    self.schedule_for(:slow, :upload_to_remote, source)
    true
  end

  # The stored copy when there is one, else the outside address the failed upload came from (F6: an outside
  # picture over DATA_URI_STORE_MAX_BYTES, an outside sound, or a download that got no answer keep no copy).
  def retry_upload_source
    address = self.settings['source_url'].to_s
    address = nil unless address.match?(%r{\Ahttps?://}i)
    copy = resolve_upload_source(UPLOAD_FROM_STORED_DATA_URI) ? UPLOAD_FROM_STORED_DATA_URI : nil
    # A stand-in is shrunk (shrunk_stand_in): the original, while it may still be there, is better.
    return address if copy && address && self.settings['stand_in'] && self.settings['upload_failures'].to_i < STAND_IN_ADDRESS_RETRIES
    copy || address
  end

  # A failure retry_failed_uploads owns: the marker in settings (encrypted, so not searchable) and the
  # upload_retry_at column the hourly job selects on (button_images and button_sounds only).
  def note_retriable_upload_failure
    @retriable_failure_noted = true
    self.settings['upload_failed_at'] = Time.now.to_i
    self.upload_retry_at = Time.now if has_attribute?(:upload_retry_at)
  end

  # A raster picture downloaded over the 5 MB store limit: shrink it in place to fit SHRINK_MAX_SIDE
  # (every GIF frame kept), within the budgets above. Returns :shrunk, :too_large (a still picture that
  # cannot be made to fit) or :keep_outside (a GIF that cannot: it keeps loading from its address,
  # Traci 2026-12-12). The header is read with identify -ping, which decodes nothing.
  def shrink_large_picture!(file)
    header = picture_header(file.path)
    return :too_large_no_size unless header
    gif = header[:format] == 'GIF'
    return(gif ? :keep_outside : :too_large_no_size) unless decode_affordable?(header)
    out = "#{file.path}-shrunk.#{gif ? 'gif' : header[:format].downcase}"
    # A run that fails can still leave a partial file (a GIF cut short past ImageMagick's limits): only a
    # run that succeeded counts.
    ran = ImageMagickRunner.run(*shrink_args(file.path, header, out, SHRINK_MAX_SIDE))
    unless ran && File.exist?(out) && File.size(out) > 0 && File.size(out) <= SvgSanitizer::MAX_BYTES
      return gif ? :keep_outside : :too_large_no_size
    end
    replace_file_contents!(file, out)
    :shrunk
  ensure
    FileUtils.rm_f(out) if out
  end

  # When the upload of a downloaded still picture over DATA_URI_STORE_MAX_BYTES fails, a copy shrunk to fit
  # that limit is kept instead (store_downloaded_file_fallback!), so the picture shows from our own copy and
  # the retry uploads it (F6, Traci 2026-12-12). Smaller sizes are tried until one fits; nil when none does,
  # for a GIF (which keeps its outside address), or past the decode budgets.
  STAND_IN_SIDES = [1024, 768, 512].freeze

  def shrunk_stand_in(file)
    path = file.respond_to?(:path) ? file.path : nil
    return nil unless path
    header = picture_header(path)
    return nil unless header && header[:format] != 'GIF' && decode_affordable?(header)
    STAND_IN_SIDES.each do |side|
      out = "#{path}-stand-in-#{side}.#{header[:format].downcase}"
      begin
        ran = ImageMagickRunner.run(*shrink_args(path, header, out, side, stand_in: true))
        if ran && File.exist?(out) && File.size(out) > 0 && File.size(out) <= DATA_URI_STORE_MAX_BYTES
          size = ImageMagickRunner.capture('identify', '-ping', '-format', '%w %h', "#{out}[0]").to_s.match(/\A(\d+) (\d+)/)
          return [File.binread(out), size && size[1].to_i, size && size[2].to_i]
        end
      ensure
        FileUtils.rm_f(out)
      end
    end
    nil
  end

  # identify -ping reads headers and decodes nothing, for at most MAX_HEADER_FRAMES + 1 frames: format,
  # first-frame size, canvas size, frame count, and whether a JPEG is progressive. nil when it is not a
  # picture ImageMagick knows.
  def picture_header(path)
    frames = ImageMagickRunner.capture('identify', '-ping', '-format', "%m %w %h %W %H %[interlace]\n", "#{path}[0-#{MAX_HEADER_FRAMES}]").to_s.lines.map(&:split).select { |f| f.length == 6 }
    return nil if frames.empty?
    first = frames[0]
    {format: first[0].upcase, width: first[1].to_i, height: first[2].to_i,
     canvas: [first[1].to_i, first[3].to_i].max * [first[2].to_i, first[4].to_i].max,
     frames: frames.length, progressive: first[0].upcase == 'JPEG' && first[5].to_s.upcase != 'NONE'}
  end

  # Whether decoding it stays within the measured memory budgets above. A progressive JPEG gets the still
  # budget: libjpeg keeps full-size buffers for it whatever the size hint.
  def decode_affordable?(header)
    case header[:format]
    when 'GIF'
      header[:frames] <= MAX_HEADER_FRAMES && header[:frames] * header[:canvas] <= GIF_PIXEL_BUDGET
    when 'JPEG'
      if header[:progressive]
        header[:width] * header[:height] <= STILL_PIXEL_BUDGET
      else
        header[:width] <= JPEG_MAX_SIDE && header[:height] <= JPEG_MAX_SIDE
      end
    else
      header[:width] * header[:height] <= STILL_PIXEL_BUDGET
    end
  end

  # Fit side x side, every GIF frame kept; a JPEG decoded with a size hint. A stand-in is squeezed further:
  # JPEG and WebP at quality 75, other stills to a 256-colour palette.
  def shrink_args(path, header, out, side, stand_in: false)
    fit = "#{side}x#{side}>"
    case header[:format]
    when 'GIF'
      ['convert', path, '-coalesce', '-resize', fit, '-layers', 'optimize', out]
    when 'JPEG'
      ['convert', '-define', "jpeg:size=#{side * 2}x#{side * 2}", path, '-resize', fit, '-strip', '-quality', stand_in ? '75' : '85', out]
    when 'WEBP'
      ['convert', "#{path}[0]", '-resize', fit, '-strip', '-quality', stand_in ? '75' : '85', out]
    else
      ['convert', "#{path}[0]", '-resize', fit, '-strip'] + (stand_in ? ['-colors', '256'] : []) + [out]
    end
  end

  def replace_file_contents!(file, path)
    file.rewind
    file.truncate(0)
    file.write(File.binread(path))
    file.flush
    file.rewind
    size = ImageMagickRunner.capture('identify', '-ping', '-format', '%w %h', "#{path}[0]").to_s.match(/\A(\d+) (\d+)/)
    if size
      self.settings['width'] = size[1].to_i
      self.settings['height'] = size[2].to_i
    end
  end

  # A GIF too large to store keeps loading from its address: shown, not pending, never retried.
  def keep_outside_address!(address)
    clear_upload_failure # final: no retry
    self.url = address
    self.settings['pending'] = false
    self.settings['pending_url'] = nil
    self.settings['errored_pending_url'] = nil
    save(validate: false)
  end

  # curl's own codes for a server that did not answer. A refusal by SafeHttp (a blocked address, too many
  # redirects: SafeHttp.failed_response) also has code 0 but no curl code, and is never retried.
  NO_ANSWER_CURL_CODES = [:couldnt_connect, :couldnt_resolve_host, :operation_timedout, :got_nothing,
                          :recv_error, :send_error, :ssl_connect_error, :partial_file].freeze

  def retriable_download_failure?(res)
    code = res.respond_to?(:code) ? res.code.to_i : 0
    return true if code >= 500 || code == 408 || code == 429
    curl = res.respond_to?(:return_code) ? res.return_code : nil
    code == 0 && NO_ANSWER_CURL_CODES.include?(curl)
  end

  # New picture data starts over: a stale failure count must not hold back its upload.
  def clear_upload_failure
    UPLOAD_FAILURE_KEYS.each { |key| self.settings.delete(key) }
    self.upload_retry_at = nil if has_attribute?(:upload_retry_at)
  end

  # A record whose upload failed keeps its copy in data with the failure marker. When an update gives it a web
  # address instead (process_params, while url is nil), that copy is the picture or sound being replaced: drop it
  # with the marker, so retry_upload! never uploads it over the new choice. A failure of the new address marks
  # the record again with its own copy, if one is kept.
  def drop_replaced_failed_copy
    return unless self.settings && self.settings['upload_failed_at']
    self.data = nil if respond_to?(:data=)
    self.settings['data_uri'] = nil
    self.settings['errored_pending_url'] = nil
    clear_upload_failure
  end

  def convert_image(path)
    # TODO: PCS images aren't getting sized correctly with 
    # server-side convert, other SVGs probably have problems too
    # TODO: remove font-family from svg's as a tag attribute, it causes problems with rendering
    ImageMagickRunner.run('convert', '-background', 'none', '-density', '300', '-resize', '400x400',
      '-gravity', 'center', '-extent', '400x400', path, "#{path}.raster.png")
  end

  # Images stay on SvgSanitizer (image/* only, SVG XSS path). Audio data URIs
  # from curated OBF/OBZ imports (e.g. jokes.obf rimshot) are data:audio/mpeg
  # and must not go through the image decoder or upload_to_remote rejects them
  # as invalid_data_uri and the button falls back to TTS of the label.
  def decode_data_uri_body(data_uri)
    str = data_uri.to_s
    if str.match?(/\Adata:audio\//i)
      decode_audio_data_uri_payload(str)
    else
      SvgSanitizer.decode_image_data_uri_payload(str)
    end
  end

  def decode_audio_data_uri_payload(data_uri)
    str = data_uri.to_s
    return nil unless str.match?(/\Adata:audio\//i)

    payload = str.sub(/\Adata:[^,]*,/, '')
    if str.match?(/;base64,/i)
      Base64.strict_decode64(payload)
    else
      URI.decode_www_form_component(payload)
    end
  rescue StandardError
    nil
  end

  # When S3 is unavailable, keep imported media usable:
  # - images: data_uri (≤512KB) or trusted symbol CDN URL
  # - sounds: keep the already-fetched source URL playable (no DB data_uri —
  #   audio blobs are often large; signed source URLs may expire later)
  def store_downloaded_file_fallback!(file, source_url)
    if file_type == 'sounds'
      kept = encode_source_url_for_fetch(source_url)
      return false if kept.blank? || !kept.match?(%r{\Ahttps?://}i)

      self.url = kept
      self.settings['pending'] = false
      self.settings['pending_url'] = nil
      self.settings['errored_pending_url'] = nil
      return true
    end

    return false unless file_type == 'images'

    file.rewind
    byte_size = file.respond_to?(:size) ? file.size : File.size(file.path)
    if byte_size > DATA_URI_STORE_MAX_BYTES
      if importable_symbol_cdn_url?(source_url)
        self.url = encode_source_url_for_fetch(source_url)
        self.settings['pending'] = false
        self.settings['pending_url'] = nil
        self.settings['errored_pending_url'] = nil
        return true
      end
      stand_in = shrunk_stand_in(file)
      return false unless stand_in
      body, width, height = stand_in
      self.settings['width'] = width if width
      self.settings['height'] = height if height
      self.settings['stand_in'] = true # retry_upload_source tries the original first
    else
      body = file.read
    end
    return false if body.blank?

    ct = self.settings['content_type'].presence || 'application/octet-stream'
    data_uri = "data:#{ct};base64,#{Base64.strict_encode64(body)}"
    self.data = data_uri if respond_to?(:data=)
    self.settings['data_uri'] = data_uri
    self.settings['pending'] = false
    self.settings['pending_url'] = nil
    self.settings['errored_pending_url'] = nil
    true
  end

  # S3/CloudFront often serves mp3/wav as application/octet-stream. Accept those
  # for sounds when the URL extension or declared content_type is clearly audio.
  def acceptable_remote_content_type?(content_type, source_url)
    ct = content_type.to_s
    case file_type
    when 'images'
      ct.match?(/\Aimage\b/i)
    when 'videos'
      ct.match?(/\Avideo\b/i)
    when 'sounds'
      return true if ct.match?(/\Aaudio\b/i)
      return false unless ct.match?(%r{\A(application|binary)/octet-stream\b}i)

      declared = (settings && settings['content_type']).to_s
      return true if declared.match?(/\Aaudio\b/i)
      source_url.to_s.match?(/\.(mp3|wav|ogg|m4a|aac|webm)(?:\?|#|$)/i)
    else
      ct.present?
    end
  end

  def stored_content_type_for_download(response_content_type, source_url)
    ct = response_content_type.to_s
    return ct if file_type != 'sounds'
    return ct if ct.match?(/\Aaudio\b/i)

    declared = (settings && settings['content_type']).to_s
    return declared if declared.match?(/\Aaudio\b/i)

    inferred_audio_content_type(source_url) || 'audio/mpeg'
  end

  def inferred_audio_content_type(source_url)
    case source_url.to_s
    when /\.wav(?:\?|#|$)/i then 'audio/wav'
    when /\.ogg(?:\?|#|$)/i then 'audio/ogg'
    when /\.m4a(?:\?|#|$)/i then 'audio/mp4'
    when /\.aac(?:\?|#|$)/i then 'audio/aac'
    when /\.webm(?:\?|#|$)/i then 'audio/webm'
    when /\.mp3(?:\?|#|$)/i then 'audio/mpeg'
    else nil
    end
  end

  def importable_symbol_cdn_url?(url)
    str = url.to_s
    return true if str.match?(%r{\Ahttps://d18vdu4p71yql0\.cloudfront\.net/})
    return true if str.match?(%r{\Ahttps://dc5pvf6xvgi7y\.cloudfront\.net/})

    cdn = ENV['OPENSYMBOLS_S3_CDN'].to_s
    cdn.present? && str.start_with?(cdn)
  end

  def encode_source_url_for_fetch(url)
    uri = Uploader.parse_http_uri(url.to_s)
    return url.to_s unless uri

    port_suffix = ''
    if (uri.scheme == 'http' && uri.port != 80) || (uri.scheme == 'https' && uri.port != 443)
      port_suffix = ":#{uri.port}"
    end
    "#{uri.scheme}://#{uri.host}#{port_suffix}#{uri.path}#{uri.query ? "?#{uri.query}" : ''}"
  end

  def resolve_upload_source(source)
    if source == UPLOAD_FROM_STORED_DATA_URI
      stored = self.settings['data_uri'].presence
      stored ||= (respond_to?(:data) ? self.data : nil)
      return stored if stored.to_s.match?(/\Adata:/)

      nil
    else
      source.to_s.presence
    end
  end

  def sanitize_stored_image_file!(file, source_url)
    return true unless file_type == 'images'

    file.rewind
    body = file.read
    file.rewind
    svg = SvgSanitizer.svg_content_type?(self.settings['content_type']) || SvgSanitizer.looks_like_svg?(body)
    return true unless svg

    self.settings['content_type'] = 'image/svg+xml' if SvgSanitizer.looks_like_svg?(body)

    result = SvgSanitizer.sanitize(body)
    unless result[:ok]
      record_upload_rejection(source_url, result[:error])
      return false
    end

    if result[:changed]
      Rails.logger.info("SvgSanitizer stripped active content from #{self.class.name} #{self.global_id}")
    end

    file.rewind
    file.truncate(0)
    file.write(result[:bytes])
    file.rewind
    true
  end

  def verify_stored_s3_upload!(s3_url)
    return true unless file_type == 'images'

    svg_expected = SvgSanitizer.svg_content_type?(self.settings['content_type'])
    unless svg_expected
      sample = fetch_uploaded_object_range(s3_url)
      if sample && !sample.empty?
        return true unless SvgSanitizer.looks_like_svg?(sample)
        svg_expected = true
      end
    end

    body, unread_reason = fetch_uploaded_object_body(s3_url)
    if body.nil?
      # A declared or sniffed SVG that cannot be sanitized is rejected, as the
      # link and data-URI path rejects one over MAX_BYTES (upload_to_remote).
      # Anything else is accepted as before: no read means no evidence of SVG.
      return true unless svg_expected
      record_upload_rejection(s3_url, "svg_verification_failed:#{unread_reason}")
      return false
    end
    return true if body.empty?
    return true unless SvgSanitizer.looks_like_svg?(body)

    result = SvgSanitizer.sanitize(body)
    unless result[:ok]
      Rails.logger.warn("Rejected stored SVG upload for #{self.class.name} #{self.global_id}: #{result[:error]}")
      record_upload_rejection(s3_url, "svg_verification_failed:#{result[:error]}")
      return false
    end

    self.settings['content_type'] = 'image/svg+xml'
    return true unless result[:changed]

    replace_stored_upload_body!(result[:bytes], 'image/svg+xml')
  end

  def fetch_uploaded_object_range(s3_url)
    last_byte = SvgSanitizer::SNIFF_BYTES - 1
    # The uploads bucket blocks public reads: an unsigned GET 403s and the check reads nothing
    res = Typhoeus.get(Uploader.signed_internal_url(s3_url), headers: { 'Range' => "bytes=0-#{last_byte}" })
    return nil unless res.code == 206 || res.code == 200

    res.body.to_s.b.byteslice(0, SvgSanitizer::SNIFF_BYTES)
  end

  # Returns [body, nil], or [nil, reason] when the body cannot be sanitized.
  # Reads at most MAX_BYTES + 1 bytes: uploads may be up to 200 MB
  # (Uploader::CONTENT_LENGTH_RANGE) and this runs inside upload_success.
  def fetch_uploaded_object_body(s3_url)
    res = Typhoeus.get(Uploader.signed_internal_url(s3_url), headers: { 'Range' => "bytes=0-#{SvgSanitizer::MAX_BYTES}" })
    return [nil, "unreadable_#{res.code}"] unless res.success?

    body = res.body.to_s
    return [nil, 'too_large'] if body.bytesize > SvgSanitizer::MAX_BYTES

    [body, nil]
  end

  def replace_stored_upload_body!(bytes, content_type)
    file = Tempfile.new(['stash', '.svg'])
    file.binmode
    file.write(bytes)
    file.rewind
    params = remote_upload_params(false)
    post_params = params[:upload_params]
    post_params['Content-Type'] = content_type
    post_params[:file] = file
    res = Typhoeus.post(params[:post_url], body: post_params)
    file.close
    unless res.success?
      Rails.logger.warn("Failed to replace sanitized SVG for #{self.class.name} #{self.global_id}")
      return false
    end
    true
  ensure
    file.unlink if file
  end

  def record_upload_rejection(source_url, reason=nil)
    safe_source = source_url.to_s.gsub(/[\r\n]/, '')[0, 500]
    safe_reason = reason.to_s.gsub(/[\r\n]/, '')[0, 200]
    self.settings['errored_pending_url'] = safe_source unless safe_source == UPLOAD_FROM_STORED_DATA_URI
    self.settings['errored_pending_url'] ||= self.settings['data_uri']
    # A rejection is permanent, unless this upload noted a failure that can pass (note_retriable_upload_failure):
    # leave the retry index, so the hourly job stops trying it.
    clear_upload_failure unless @retriable_failure_noted
    # Sent to editors as upload_error (json_api/image.rb): 'too_large' (a file size the app can name) or
    # 'too_large_no_size' (too many pixels, or an SVG over 5 MB), so the app says which.
    self.settings['upload_rejection_reason'] = safe_reason if TOO_LARGE_REASONS.include?(safe_reason)
    Rails.logger.warn("Upload rejected for #{self.class.name} #{self.global_id}: #{safe_reason}")
    save(validate: false)
  rescue StandardError => e
    Rails.logger.error("Upload rejection save failed for #{self.class.name} #{self.global_id}: #{e.class}: #{e.message}")
  end

  # Backward-compatible alias for callers/tests.
  alias_method :reject_svg_upload, :record_upload_rejection

  module ClassMethods
    # Retries server-side uploads that failed: those that kept a stored copy in data (url nil, or an outside
    # address), and those that kept none, found by the upload_retry_at index (F6).
    # Runs on a worker (scheduler:dispatch only enqueues it): a candidate row holds the picture
    # in data and again in settings, so records are loaded one at a time. The attempt is counted
    # when it is scheduled, so a backed-up queue does not schedule a record twice and a raise
    # before the failure branch still reaches the cap. Back-off doubles from 1 hour; the 5
    # minutes of slack keep an hourly run from skipping a whole hour.
    def retry_failed_uploads(limit: 500)
      scheduled = 0
      recent = self.where(['updated_at > ?', 2.weeks.ago])
      ids = recent.where.not(data: nil).pluck(:id)
      ids |= recent.where.not(upload_retry_at: nil).pluck(:id) if self.column_names.include?('upload_retry_at')
      ids = ids.sort
      ids.each do |id|
        break if scheduled >= limit
        record = self.find_by(id: id)
        scheduled += 1 if record && record.retry_upload!
      end
      scheduled
    end

    def assert_cached_copies(urls)
      res = {}
      ref_urls = urls.map{|u| (self.cached_copy_identifiers(u) || {})[:url] }
      bis = ButtonImage.where(:url => ref_urls.compact.uniq).to_a
      urls.each_with_index do |url, idx|
        bi = bis.detect{|bi| bi.url == ref_urls[idx] }
        if bi && bi.settings['cached_copy_url']
          res[url] = true
        else
          res[url] = assert_cached_copy(url)
        end
      end
      res
    end
    
    def assert_cached_copy(url)
      if url && Uploader.protected_remote_url?(url)
        ref = self.cached_copy_identifiers(url)
        return false unless ref
        bi = ButtonImage.find_by(url: ref[:url])
        if bi && (bi.settings['copy_attempts'] || []).select{|a| a > 24.hours.ago.to_i }.length > 2
          return false
        end
        if !bi || !bi.settings['cached_copy_url']
          user = User.find_by_path(ref[:user_id])
          remote_url = Uploader.found_image_url(ref[:image_id], ref[:library], user)
          if remote_url
            bi ||= ButtonImage.create(url: ref[:url], public: false, settings: {'skip_tracking' => true})
            bi.upload_to_remote(remote_url)
            if bi.settings['errored_pending_url']
              bi.settings['copy_attempts'] ||= []
              bi.settings['copy_attempts'] << Time.now.to_i
              bi.save
              self.schedule(:assert_cached_copies, [url])
              return false
            else
              bi.settings['cached_copy_url'] = bi.url
              bi.settings['copy_attempts'] = []
              bi.url = ref[:url]
              bi.save
              return true
            end
          else
            return false
          end
        else
          return true
        end
      else
        false
      end
    end

    def cached_copy_urls(records, user, allow_fallbacks=true, protected_sources=nil)
      # returns a mapping of canonical URLs to cached or
      # fallback URLs (we locally cache results from third-party
      # image libraries like lessonpix) . Also stores on any 
      # records that have
      # a cached result, a reference to the cached and fallback URLs
      sources = {}
      if protected_sources
        protected_sources.each{|s| sources[s.to_sym] = true}
      else
        sources[:lessonpix] = true if user && Uploader.lessonpix_credentials(user)
      end
      lookups = {}
      caches = {}
      fallbacks = {}
      records.each do |record|
        # Retrieve the attributes for the source image
        url = record.is_a?(String) ? record : record.url
        url = URI::DEFAULT_PARSER.unescape(url) if url && url.match(/%20/)
        ref = self.cached_copy_identifiers(url)
        next unless ref
        if !record.is_a?(String) && record.settings['cached_copy_url']
          # If the record has a cached url already, use that
          # along with whatever fallback is available
          if ref[:library] == 'lessonpix'
            fallbacks[url] = Uploader.fallback_image_url(ref[:image_id], ref[:library])
            if sources[:lessonpix]
              caches[url] = record.settings['cached_copy_url']
            end
          end
        else
          # Otherwise, set the fallback and note
          # that the cached url needs to be looked up on another record
          if url && Uploader.protected_remote_url?(url)
            if ref[:library] == 'lessonpix'
              fallbacks[url] = Uploader.fallback_image_url(ref[:image_id], ref[:library])
              if sources[:lessonpix]
                lookups[ref[:url]] = url
              end
            end
          end
        end
      end
      if lookups.keys.length > 0 || fallbacks.keys.length > 0
        if lookups.keys.length > 0
          # For any where a cache url couldn't be found, look
          # on other records with the same url
          ButtonImage.where(:url => lookups.keys).each do |bi|
            if bi.settings['cached_copy_url']
              caches[lookups[bi.url]] = bi.settings['cached_copy_url'] 
            elsif bi && (bi.settings['copy_attempts'] || []).select{|a| a > 48.hours.ago.to_i }.length == 0
              bi.schedule(:assert_cached_copy)
            end
          end
        end
        # For all records without a cached url, try 
        # setting/updating it now if it was just found
        records.each do |record|
          url = record.is_a?(String) ? record : record.url
          if !record.is_a?(String)
            record.settings['fallback_copy_url'] ||= fallbacks[url] || caches[url]
            if caches[url] && record.settings['cached_copy_url'] != caches[url]
              record.settings['cached_copy_url'] = caches[url]
              record.save
            end
          end
        end
      end
      fallbacks = {} if !allow_fallbacks
      fallbacks.merge(caches)
    end
    
    def cached_copy_url(url, user, allow_fallbacks=true)
      cached_copy_urls([url], user, allow_fallbacks)[url]
    end

    def cached_copy_identifiers(url)
      return nil unless url
      parts = url.match(/api\/v\d+\/users\/([^\/]+)\/protected_image\/(\w+)\/(\w+)/)
      if parts && parts[1] && parts[2] && parts[3]
        res = {
          user_id: parts[1],
          library: parts[2],
          image_id: parts[3],
          original_url: url,
          url: "lingolinq://protected_image/#{parts[2]}/#{parts[3]}"
        }
        return res
      end
      nil
    end
  end
  
  included do
    before_save :check_for_pending
    before_save :check_for_removable
    before_save :check_for_cached_copy
    after_save :upload_after_save
    after_destroy :schedule_remote_removal_if_unique
  end
end
