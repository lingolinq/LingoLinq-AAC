module JsonApi::Sound
  extend JsonApi::Json
  
  TYPE_KEY = 'sound'
  DEFAULT_PAGE = 25
  MAX_PAGE = 50
    
  def self.build_json(sound, args={})
    json = {}
    json['id'] = sound.global_id
    json['url'] = sound.best_url
    json['created'] = sound.created_at && sound.created_at.iso8601
    ['pending', 'content_type', 'duration', 'name', 'transcription', 'tags'].each do |key|
      json[key] = sound.settings[key]
    end
    # No transcript is coming, so the page stops polling. The cause is never sent.
    outcome = sound.transcription_outcome(args[:transcription_blocked])
    json['untranscribable'] = true if outcome
    json['transcription_skipped'] = true if outcome == :skipped
    if args.key?(:transcription_blocked)
      # The recordings page asked: say false too, since the browser keeps an old value when a key is missing.
      json['untranscribable'] ||= false
      json['transcription_skipped'] ||= false
    end
    json['name'] ||= 'Sound'
    json['protected'] = !!sound.protected?
    json['license'] = OBF::Utils.parse_license(sound.settings['license'])
    if (args[:data] || !sound.url) && sound.data
      json['url'] = sound.data
    end
    if args[:permissions]
      json['permissions'] = sound.permissions_for(args[:permissions])
      if json['permissions']['edit']
        json['boards'] = BoardButtonSound.where(:button_sound_id => sound.id).count
        json['original_board_key'] = sound.board && sound.board.key
      end
    end
    json
  end
  
  def self.meta(sound, args={})
    json = {}
    # no upload form when S3 is not configured; only for an editor or on the create response, where
    # a read-only supervisor may record for a communicator (see JsonApi::Image.meta)
    if sound.pending_upload? && !sound.destroyed? && Uploader.client_uploads_configured? && (args[:upload_form] || sound.allows?(args[:permissions], 'edit'))
      params = sound.remote_upload_params
      json = {'remote_upload' => params}
    end
    json
  end
end