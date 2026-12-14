module JsonApi::Image
  extend JsonApi::Json
  
  TYPE_KEY = 'image'
  DEFAULT_PAGE = 25
  MAX_PAGE = 50
  PROTECTED_SOURCES = ['lessonpix', 'pcs', 'symbolstix']

  def self.build_json(image, args={})
    json = {}
    json['id'] = image.global_id
    json['url'] = image.best_url
    allowed_sources = args[:allowed_sources]
    allowed_sources ||= args[:permissions] && args[:permissions].enabled_protected_sources(true)
    allowed_sources ||= []
    settings = image.settings_for(args[:permissions], allowed_sources, args[:preferred_source])
    settings['protected_source'] ||= 'lessonpix' if settings['license'] && settings['license']['source_url'] && settings['license']['source_url'].match(/lessonpix/)
    json['url'] = settings['url'] if settings['used_library'] != image.image_library
    protected_source = settings['protected']
    if settings && protected_source && args[:original_and_fallback]
      fb = settings['fallback'] || {}
      json['fallback_url'] = Uploader.fronted_url(fb['url'])
    elsif settings && protected_source && !allowed_sources.include?(settings['protected_source'])
      # A protected image is served to the viewer ONLY if its source is in their
      # allowed list; otherwise they get the unlicensed fallback.
      #
      # NOTE: a BLANK `protected_source` must keep falling back. Records exist with
      # `protected => true` and no recorded source, and the rest of the codebase
      # treats those as lessonpix (Board#track_protected_sources does
      # `settings['protected_source'] || 'lessonpix'`), so exempting them here would
      # hand a gated library symbol to a viewer with no subscription. This was
      # briefly relaxed to `protected_source.present?` on the theory that a user's
      # own upload is protected-with-a-blank-source — it is not: `generate_defaults`
      # gives an upload a 'private' LICENSE but never sets `settings['protected']`,
      # so `protected?` is false for uploads and they never reach this branch at all.
      # See the specs directly below, which pin both halves of that.
      settings = settings['fallback'] || {}
      json['url'] = Uploader.fronted_url(settings['url'])
      json['fallback'] = true
      protected_source = false
    end
    ['pending', 'content_type', 'width', 'height', 'source_url', 'hc'].each do |key|
      json[key] = settings[key]
    end
    json['preserve_source_image'] = true if image.preserve_source_image?
    json['protected'] = protected_source
    json['protected_source'] = settings['protected_source'] if json['protected']
    json['license'] = OBF::Utils.parse_license(settings['license'])
    if (args[:data] || !image.url) && image.data
      json['url'] = image.data
    end
    # Fall back to errored_pending_url for images where S3 upload failed
    # This handles images imported when S3 wasn't configured
    if !json['url'] && image.settings && image.settings['errored_pending_url']
      json['url'] = image.settings['errored_pending_url']
    end
    if args[:permissions]
      json['permissions'] = image.permissions_for(args[:permissions])
    end
    # A picture the server could not store because it is too large (Uploadable#record_upload_rejection),
    # for its editors only, so the app can say so (F6).
    if (json['permissions'] || {})['edit'] && image.settings && Uploadable::TOO_LARGE_REASONS.include?(image.settings['upload_rejection_reason'])
      json['upload_error'] = image.settings['upload_rejection_reason']
    end
    skin_url = image.skin_capable_url
    json['skin_url'] = skin_url if skin_url && skin_url != json['url']
    if args[:include_other_sources] || (json['permissions'] || {})['edit']
      json['alternates'] = []
      libs = {}.merge(image.settings['library_alternates'] || {})
      best_url = image.best_url
      libs.delete('original') if libs['original'] && libs['original']['url'] != best_url
      il = image.image_library
      if settings['used_library'] != 'original' || !libs['original'] || !libs[il]
        lib = {
          'library' => il,
          'url' => best_url,
          'license' => OBF::Utils.parse_license(image.settings['license']),
          'content_type' => image.settings['content_type']
        }
        libs['original'] ||= lib
        libs[il] ||= lib
      end

      main_license = OBF::Utils.parse_license(image.settings['license'])
      libs.each do |lib, alternate|
        if allowed_sources.include?(lib) || !PROTECTED_SOURCES.include?(lib)
          # Inherit main image license when alternate has none (e.g. rasterized/cached copies)
          alt_license = alternate['license'].present? ? OBF::Utils.parse_license(alternate['license']) : main_license
          json['alternates'] << {
            'library' => lib,
            'url' => alternate['url'],
            'license' => alt_license,
            'content_type' => alternate['content_type']
          }
        end
      end
      json.delete('alternates') if json['alternates'] && json['alternates'].length == 0
    end

    json
  end
  
  def self.meta(image, args={})
    json = {}
    # no upload form when S3 is not configured (Uploader.client_uploads_configured?); a create that
    # needs one answers 503 instead (RemoteUploader#ensure_upload_form_available!). Only for
    # someone who can edit the record, or on the response to the create that just made it
    # (:upload_form, set by the create actions after their own permission check): the form and
    # its confirmation key replace the file (RemoteUploader#upload_success), and every user can
    # view any image.
    if image.pending_upload? && Uploader.client_uploads_configured? && (args[:upload_form] || image.allows?(args[:permissions], 'edit'))
      params = image.remote_upload_params
      json = {'remote_upload' => params}
    end
    json
  end
end