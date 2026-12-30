require 'obf'
require_relative 'import_protection'
require_relative 'import_media'

module Converters::LingoLinq
  EXT_PARAMS = ['link_disabled', 'add_to_vocalization', 'add_vocalization', 'hide_label', 'home_lock', 'blocking_speech', 'part_of_speech', 'external_id', 'video', 'book']

  # OpenBoards / CoughDrop-origin OBF/OBZ files namespace their extension
  # attributes as ext_coughdrop_*, while LingoLinq exports use ext_lingolinq_*.
  # LingoLinq is a CoughDrop fork, so accept either namespace on import. Without
  # this, button settings like hide_label and add_vocalization (and board-level
  # settings/background) are silently dropped from upstream boards. Prefers the
  # ext_lingolinq_* value when both are present.
  def self.ext_attr(obj, param)
    return nil unless obj
    val = obj["ext_lingolinq_#{param}"]
    val = obj["ext_coughdrop_#{param}"] if val.nil?
    val
  end

  # OBF keyboard / control buttons store the protocol in `action` or `actions`
  # (`:shift`, `:space`, `+a`). LingoLinq speak mode reads `vocalization`.
  # A blank `actions` array is truthy in Ruby and must not hide `action`.
  def self.vocalization_from_obf_button(button)
    return nil unless button.is_a?(Hash)
    actions = Array(button['actions']).map { |a| a.to_s.strip }.reject(&:blank?)
    spoken = button['vocalization'].presence
    if actions.any?
      return spoken ? "#{spoken} && #{actions.join(' && ')}" : actions.join(' && ')
    end
    return button['action'] if button['action'].present?
    spoken
  end

  def self.to_obf(board, dest_path, path_hash=nil)
    json = nil
    Progress.as_percent(0, 0.1) do
      json = to_external(board, {})
    end
    Progress.as_percent(0.1, 1.0) do
      OBF::External.to_obf(json, dest_path, path_hash)
    end
  end

  def self.to_external(board, opts)
    res = OBF::Utils.obf_shell
    res['id'] = board.global_id
    res['name'] = board.settings['name']
    res['locale'] = board.settings['locale'] || 'en'
    res['default_layout'] = 'landscape'
    res['ext_lingolinq_image_url'] = board.settings['image_url']
    res['url'] = "#{JsonApi::Json.current_host}/#{board.key}"
    if opts && opts['simple']
      res['data_url'] = "#{JsonApi::Json.current_host}/api/v1/boards/#{board.key}/simple.obf"
    else
      res['data_url'] = "#{JsonApi::Json.current_host}/api/v1/boards/#{board.key}"
    end
    res['description_html'] = board.settings['description'] || "built with LingoLinq"
    res['license'] = OBF::Utils.parse_license(board.settings['license'])
    # Load translations once and reuse below in the buttons loop. Previously this method
    # called BoardContent.load_content(board, 'translations') twice per board.
    all_translations = nil
    if !opts || !opts['simple']
      all_translations = BoardContent.load_content(board, 'translations')
      if all_translations
        res['default_locale'] = all_translations['default']
        res['label_locale'] = all_translations['current_label']
        res['vocalization_locale'] = all_translations['current_vocalization']
      end
      bg = BoardContent.load_content(board, 'background')
      if bg
        res['ext_lingolinq_background'] = {
          'image_url' => bg['image'] || bg['image_url'],
          'ext_lingolinq_image_exclusion' => bg['ext_lingolinq_image_exclusion'],
          'color' => bg['color'],
          'position' => bg['position'],
          'text' => bg['text'],
          'prompt_text' => bg['prompt'] || bg['prompt_text'],
          'delayed_prompts' => bg['delay_prompts'] || bg['delayed_prompts'],
          'delay_prompt_timeout' => bg['delay_prompt_timeout']
        }
        res['ext_lingolinq_background'].keys.each { |key| res['ext_lingolinq_background'].delete(key) unless res['ext_lingolinq_background'][key] }
      end

      res['ext_lingolinq_settings'] = {
        'private' => !board.public,
        'key' => board.key,
        'word_suggestions' => !!board.settings['word_suggestions'],
        'protected' => board.protected_material?,
        'home_board' => board.settings['home_board'],
        'categories' => board.settings['categories'],
        'text_only' => board.settings['text_only'],
        'hide_empty' => board.settings['hide_empty']
      }
      if board.protected_material? && board.user
        # Include owner identifier so the author can re-import their own board
        res['protected_content_user_identifier'] = board.user.settings['email'] || "nobody@example.com"
        res['ext_lingolinq_settings']['protected_user_id'] = board.user.global_id
      end
    end
    grid = []
    res['buttons'] = []
    button_count = (board.buttons || []).length
    locs = ['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se']
    which_skinner = ButtonImage.which_skinner(opts && opts['user'] && opts['user'].settings && opts['user'].settings['preferences']['skin'])
    # Pre-build id-keyed lookups so the per-button loop is O(1) instead of O(N) per access.
    # known_button_images / known_button_sounds is an Array; using detect inside a loop
    # with B buttons made the body of to_external O(B*I) per board.
    known_images_by_id = (board.known_button_images || []).each_with_object({}) { |i, h| h[i.global_id] = i }
    known_sounds_by_id = (board.known_button_sounds || []).each_with_object({}) { |s, h| h[s.global_id] = s }
    Progress.update_current_progress(0.3, "externalizing board #{board.global_id}")
    Progress.as_percent(0.3, 1.0) do
      (board.buttons || []).each_with_index do |original_button, idx|
        button = {
          'id' => original_button['id'],
          'label' => original_button['label'],
          'left' => original_button['left'],
          'top' => original_button['top'],
          'width' => original_button['width'],
          'height' => original_button['height'],
          'border_color' => original_button['border_color'] || "#aaa",
          'background_color' => original_button['background_color'] || "#fff",
          'hidden' => original_button['hidden'],
        }
        button['ext_lingolinq_rules'] = original_button['rules'] if original_button['rules']
        if !opts || !opts['simple']
          all_translations ||= {}
          inflection_defaults = nil
          trans = {}
          all_translations.each do |loc, hash|
            next unless hash && hash.is_a?(Hash)
            if hash[original_button['id'].to_s] || hash[original_button['id']]
              trans[loc] = hash[original_button['id'].to_s] || hash[original_button['id']]
            end
          end
          trans[board.settings['locale']] ||= original_button if original_button['inflections']
          trans.each do |loc, hash|
            button['translations'] ||= {}
            button['translations'][loc] ||= {}
            button['translations'][loc] ||= {}
            button['translations'][loc]['label'] = hash['label']
            button['translations'][loc]['vocalization'] = hash['vocalization'] if !hash['vocalization'].to_s.match(/^(\:|=+)/) || !hash['vocalization'].to_s.match(/&&/)
            button['translations'][loc]['ext_lingolinq_rules'] = hash['rules'] if hash['rules']
            inflections = hash['inflections']
            inflections = inflections.is_a?(Array) ? inflections : []
            inflections.each_with_index do |str, idx| 
              next unless str
              button['translations'][loc]['inflections'] ||= {}
              button['translations'][loc]['inflections'][locs[idx]] = str
            end
            (hash['inflection_defaults'] || []).each do |key, str|
              if button['translations'][loc]['inflections'][key]
              elsif locs.include?(key)
                button['translations'][loc]['inflections'][key] = str
                button['translations'][loc]['inflections']['ext_lingolinq_defaults'] ||= []
                button['translations'][loc]['inflections']['ext_lingolinq_defaults'].push(key)
              end
            end
          end
          if original_button['vocalization']
            if original_button['vocalization'].match(/^(\:|\+)/) || original_button['vocalization'].match(/&&/)
              if original_button['vocalization'].match(/&&/)
                button['actions'] = original_button['vocalization'].split(/&&/).map{|v| v.strip }
                vocs = button['actions'].select{|a| !a.match(/^(\+|:)/)}
                button['actions'] -= vocs
                button['vocalization'] = vocs.join(' ') if vocs.length > 0
                button['action'] = button['actions'][0]
              else
                button['action'] = original_button['vocalization']
              end
            else
              button['vocalization'] = original_button['vocalization']
            end
          end
        end
          
        if original_button['load_board']
          button['load_board'] = {
            'id' => original_button['load_board']['id'],
            'url' => "#{JsonApi::Json.current_host}/#{original_button['load_board']['key']}",
            'data_url' => "#{JsonApi::Json.current_host}/api/v1/boards/#{original_button['load_board']['key']}"
          }
          if opts && opts['simple']
            button['load_board']['data_url'] = "#{JsonApi::Json.current_host}/api/v1/boards/#{original_button['load_board']['key']}/simple.obf"
          end
        end

        if !opts || !opts['simple']
          if original_button['url']
            button['url'] = original_button['url']
          end
          EXT_PARAMS.each do |param|
            if original_button[param]
              button["ext_lingolinq_#{param}"] = original_button[param]
            end
          end

          if original_button['apps']
            button['ext_lingolinq_apps'] = original_button['apps']
            if original_button['apps']['web'] && original_button['apps']['web']['launch_url']
              button['url'] = original_button['apps']['web']['launch_url']
            end
          end
        end
        if original_button['image_id']
          image = known_images_by_id[original_button['image_id']]
          if image
            image_settings = image.settings_for(opts['user'], nil, nil)
            
            skinned_url = ButtonImage.skinned_url(Uploader.fronted_url(image_settings['url']), which_skinner)
            image_record = image
            image = {
              'id' => image.global_id,
              'width' => image_settings['width'],
              'height' => image_settings['height'],
              'ext_lingolinq_protected' => image_settings['protected'],
              'ext_lingolinq_protected_source' => image_settings['protected_source'],
              'license' => OBF::Utils.parse_license(image_settings['license']),
              'url' => image_settings['url'].present? ? Uploader.fronted_url(image_settings['url']) : nil,
              'data_url' => "#{JsonApi::Json.current_host}/api/v1/images/#{image.global_id}",
              'content_type' => image_settings['content_type']
            }
            # Word Art, webcam, file upload: stored as data URI only. OBF needs data to embed.
            if image['url'].blank? && (image_record.data.present? || image_record.settings['data_uri'].present?)
              image['data'] = image_record.data.presence || image_record.settings['data_uri']
              image['content_type'] ||= image_record.settings['content_type']
              image['width'] ||= image_record.settings['width'].to_i
              image['height'] ||= image_record.settings['height'].to_i
            end
            if skinned_url && skinned_url != image['url']
              image['ext_lingolinq_unskinned_url'] = image['url']
              image['url'] = Uploader.fronted_url(skinned_url)
            end
            alt_urls = []
            if image['ext_lingolinq_protected_source'] == 'pcs' && image['url'] && image['url'].match(/\.svg$/)
              if image['url'].match(/varianted-skin/)
                alt_urls << image['url'].sub(/varianted-skin\.svg/, '') + 'png'
                alt_urls << image['url'].sub(/varianted-skin\.svg/, '') + 'raster.png'
              elsif image['url'].match(/variant-/)
                alt_urls << image['url'] + '.raster.png'
              else
                # apparently some are raster.png, some are .png
                alt_urls << image['url'] + '.raster.png'
                alt_urls << image['url'] + '.png'
              end
            elsif opts['for_pdf'] && image_record.raster_url
              alt_urls << Uploader.fronted_url(image_record.raster_url(skinned_url != image['url'] ? skinned_url : nil))
            elsif opts['for_pdf'] && image_record.possible_raster
              alt_urls << Uploader.fronted_url(image_record.possible_raster)
            end
            if alt_urls.length > 0
              found = false
              alt_urls.each do |alt_url|
                next if found
                # alt_url is derived from the stored image url, which a user can set.
                req = SafeHttp.head(alt_url)
                if req.success?
                  image['fallback_url'] ||= image['url']
                  image['url'] = alt_url
                  image['content_type'] = 'image/png'
                  image['width'] = 400
                  image['height'] = 400
                  found = true
                end
              end
            end

            res['images'] << image
            button['image_id'] = image['id']
          end
        end
        if !opts || !opts['simple']
          if original_button['sound_id']
            sound_record = known_sounds_by_id[original_button['sound_id']]
            if sound_record
              duration = sound_record.settings['duration']
              duration = 1 if !duration.is_a?(Numeric) || duration <= 0
              duration = duration.to_i if duration.is_a?(Float)
              sound = {
                'id' => sound_record.global_id,
                'duration' => duration,
                'ext_lingolinq_protected' => sound_record.settings['protected'],
                'ext_lingolinq_protected_source' => sound_record.settings['protected_source'],
                'license' => OBF::Utils.parse_license(sound_record.settings['license']),
                'url' => sound_record.url_for(opts['user']),
                'data_url' => "#{JsonApi::Json.current_host}/api/v1/sounds/#{sound_record.global_id}",
                'content_type' => sound_record.settings['content_type']
              }
            
              res['sounds'] << sound
              button['sound_id'] = original_button['sound_id']
            end
          end
        end
        res['buttons'] << button
        Progress.update_current_progress(idx.to_f / button_count.to_f, "hashify button #{button['id']} from #{board.global_id}")
      end
    end
    grid = BoardContent.load_content(board, 'grid') || {}
    # Ensure grid['order'] is an array of arrays (can be String/Hash from legacy/import data)
    if grid['order']
      if grid['order'].is_a?(Hash)
        order_array = grid['order'].keys.sort_by(&:to_i).map do |k|
          row = grid['order'][k]
          row.is_a?(Array) ? row : (row.is_a?(Hash) ? row.keys.sort_by(&:to_i).map { |j| row[j] } : [])
        end
        grid = grid.merge('order' => order_array)
      elsif grid['order'].is_a?(String)
        grid = grid.merge('order' => [])
      elsif grid['order'].is_a?(Array)
        # Ensure each row is an array (rows can be Hash from Rails params)
        grid = grid.merge('order' => grid['order'].map do |row|
          row.is_a?(Array) ? row : (row.is_a?(Hash) ? row.keys.sort_by(&:to_i).map { |j| row[j] } : [])
        end)
      end
    end
    res['grid'] = grid
    res
  end
  
  def self.from_obf(obf_json_or_path, opts)
    json = OBF::External.from_obf(obf_json_or_path, opts)
    from_external(json, opts)
  end
  
  def self.from_external(json, opts)
    Uploader.ensure_deployed_uploads_configured!
    obj = OBF::Utils.parse_obf(json)

    raise "user required" unless opts['user']
    raise "missing id" unless obj['id']
    protected_sources = opts['user'] ? opts['user'].enabled_protected_sources(true) : []
    if opts['private_import'] && Converters::ImportProtection.restricted?(obj)
      raise Progress::ProgressError, "cannot import protected boards as the home board"
    end
    guard_settings = Converters::LingoLinq.ext_attr(obj, 'settings') || {}
    media = opts['private_import'] && Converters::ImportProtection.media_settings(obj)
    external_media = media && !obj['ext_lingolinq_settings'] && guard_settings.dig('protected_settings', 'media') == true
    if guard_settings['protected'] && guard_settings['key'] && !external_media
      importer = opts['user']
      board_owner_id = guard_settings['protected_user_id']
      user_name = guard_settings['key'].split(/\//)[0]
      # Allow import if: (1) key says same user, (2) importer is board owner, or
      # (3) importer has edit permission on the board owner (supervisor/manager)
      board_owner = board_owner_id && User.find_by_global_id(board_owner_id)
      allowed = (user_name == importer.user_name) ||
                (board_owner_id == importer.global_id) ||
                (board_owner && board_owner.allows?(importer, 'edit'))
      raise "can't import protected boards to a different user" unless allowed
    end

    libraries = Array(media && media['media_sources']) & JsonApi::Image::PROTECTED_SOURCES
    gated_images = {}
    gated_sounds = Set.new
    media_ids = {}
    referenced = {}
    referenced['images_hash_ids'] = obj['buttons'].map { |b| b && b['image_id'] }.compact.map(&:to_s)
    referenced['sounds_hash_ids'] = obj['buttons'].map { |b| b && b['sound_id'] }.compact.map(&:to_s)
    [['images_hash', ButtonImage], ['sounds_hash', ButtonSound]].each do |list, klass|
      media_ids[list] = {}
      (obj[list] || {}).each_value do |item|
        item_id = item['id'].to_s
        next unless referenced["#{list}_ids"].include?(item_id)
        record = Converters::Utils.find_by_data_url(item['data_url'])
        local_protected = record.is_a?(klass) && record.protected?
        if opts['private_import'] && (local_protected || Converters::ImportMedia.gated?(item, media))
          # Native exports identify the original by data_url. Reuse a licensed
          # local library record or an editable personal item without copying
          # its URL. Media view permission alone is granted to everyone.
          library = record.settings['protected_source'] if local_protected
          if local_protected && library.present? && protected_sources.include?(library) &&
             (record.allows?(opts['user'], 'edit') || (klass == ButtonImage && !record.user_id)) &&
             [nil, library].include?(Converters::ImportMedia.source(item))
            media_ids[list][item_id] = record.global_id
            next
          end
          if klass == ButtonImage
            source = Converters::ImportMedia.source(item) || (libraries.first if libraries.one?)
            gated_images[item_id] = JsonApi::Image::PROTECTED_SOURCES.include?(source) ? source : nil
          else
            gated_sounds.add(item_id)
          end
          next
        end
        # OBZ assets can be referenced by many pages. Keep the original id and
        # URL intact for every later page in the same set.
        item = item.dup
        protected_val =
          if item.key?('ext_lingolinq_protected')
            item['ext_lingolinq_protected']
          else
            item['protected']
          end
        protected_src =
          if item.key?('ext_lingolinq_protected_source')
            item['ext_lingolinq_protected_source']
          else
            item['protected_source']
          end
        if protected_val && protected_src && !protected_sources.include?(protected_src)
          # If the image/sound is protected and the user doesn't have permission
          # to access the source, then skip importing it rather than failing
          next
        end
        if record
          media_ids[list][item_id] = record.global_id
          # Round-trip .obz reuses ButtonImage via data_url. Still mark it so
          # background enrichment cannot swap the imported art by label search.
          # Only a picture the importer may edit: a shared library picture or another user's is
          # linked unchanged, since the mark would change how it shows for everyone
          # (ButtonImage#settings_for, preserve_source_image).
          if klass == ButtonImage && !record.preserve_source_image? && record.allows?(opts['user'], 'edit')
            record.settings['preserve_source_image'] = true
            record.settings.delete('library_url_for_skin')
            record.save
          end
        elsif item['data']
          ImportLimits.charge_stored_media!(item['data'])
          record = klass.create(:user => opts['user'])
          item['ref_url'] = item['data']
        elsif item['url']
          ImportLimits.charge_stored_media!(item['ext_lingolinq_unskinned_url'] || item['url'])
          record = klass.create(:user => opts['user'])
          item['ref_url'] = item['ext_lingolinq_unskinned_url'] || item['url']
        end
        if record && !media_ids[list][item_id]
          data_uri = item.delete('data') || item['ref_url']
          item.delete('url')

          if Uploader.valid_remote_url?(item['ref_url'])
            item['url'] = item['ref_url']
            item.delete('ref_url')
          elsif data_uri.to_s.match(/^data:/)
            # Data URIs (from OBZ path→base64) must be passed to process so ButtonImage stores them.
            # Use both data_url (checked first) and url for maximum compatibility.
            item['data_url'] = data_uri
            item['url'] = data_uri
            item['ref_url'] ||= data_uri  # Keep for upload_to_remote
          end

          record.process(item)

          # Keep imported button art as the author attached it (JSON-bundle,
          # .obf, and .obz all enter through from_external / from_obf).
          # Background skin enrichment otherwise searches by label and can
          # swap custom photos (or S3 copies of library symbols) for a
          # different OpenSymbols/ARASAAC match. User must change the button
          # explicitly to replace an imported image.
          if klass == ButtonImage
            record.settings['preserve_source_image'] = true
            # Drop any enrichment-sourced rewrite targets; do not clear the
            # imported url itself. Skin tones may still apply when the
            # imported url is already a skinnable /libraries/ asset.
            record.settings.delete('library_url_for_skin')
            record.save
          end

          if item['ref_url']
            record.upload_to_remote(item['ref_url']) if item['ref_url']
          end
          media_ids[list][item_id] = record.global_id
        end
      end
    end

    params = {}
    non_user_params = {'user' => opts['user']}
    params['name'] = obj['name']
    params['description'] = obj['description_html']
    params['image_url'] = Converters::LingoLinq.ext_attr(obj, 'image_url') || obj['image_url']
    params['license'] = OBF::Utils.parse_license(obj['license'])
    params['locale'] = obj['locale'] || 'en'
    params.delete('image_url') if media
    if opts['private_import']
      # Older bundles can have button IDs without a record or URL. Include
      # them in the same label restoration and notice as withheld media.
      (referenced['images_hash_ids'] - media_ids['images_hash'].keys).each do |id|
        gated_images[id] = nil unless gated_images.key?(id)
      end
      gated_sounds.merge(referenced['sounds_hash_ids'] - media_ids['sounds_hash'].keys)
    end
    fallbacks = Converters::ImportMedia.fallbacks(obj['buttons'], gated_images, params['locale'], opts['user'])

    if obj['default_locale']
      params['translations'] ||= {}
      params['translations']['default'] = obj['default_locale'] if obj['default_locale']
      params['translations']['current_label'] = obj['label_locale'] if obj['label_locale']
      params['translations']['current_vocalization'] = obj['vocalization_locale'] if obj['vocalization_locale']
    end

    loc_hash = {'nw' => 0, 'n' => 1, 'ne' => 2, 'w' => 3, 'e' => 4, 'sw' => 5, 's' => 6, 'se' => 7};
    affected = 0
    params['buttons'] = obj['buttons'].map do |button|
      if gated_images.key?(button['image_id'].to_s) || gated_sounds.include?(button['sound_id'].to_s)
        affected += 1
      end
      new_button = {
        'id' => button['id'],
        'label' => button['label'],
        'left' => button['left'],
        'top' => button['top'],
        'width' => button['width'],
        'height' => button['height'],
        'border_color' => button['border_color'],
        'background_color' => button['background_color'],
        'hidden' => button['hidden']
      }
      voc = vocalization_from_obf_button(button)
      new_button['vocalization'] = voc if voc
      if button['image_id']
        image_id = button['image_id'].to_s
        fallback = fallbacks[[image_id, button['label']]]
        mapped_image_id = fallback&.global_id || media_ids['images_hash'][image_id]
        new_button['image_id'] = mapped_image_id if mapped_image_id
      end
      if button['sound_id']
        mapped_sound_id = media_ids['sounds_hash'][button['sound_id'].to_s]
        new_button['sound_id'] = mapped_sound_id if mapped_sound_id
      end
      EXT_PARAMS.each do |param|
        val = Converters::LingoLinq.ext_attr(button, param)
        # Set on presence, not truthiness, so an explicit boolean false
        # (e.g. hide_label: false) is preserved rather than dropped to the
        # LingoLinq default. Several EXT_PARAMS are booleans.
        new_button[param] = val unless val.nil?
      end

      if gated_images.key?(button['image_id'].to_s) && !fallback&.url
        new_button['hide_label'] = false
      end

      if button['translations']
        new_button['translations'] ||= {}
        button['translations'].each do |loc, hash|
          ref = nil
          if button['translations'].keys == [params['locale']] && (hash['label'] || button['label']) == button['label'] && (hash['vocalization'] || button['vocalization']) == button['vocalization']
            ref = button
          else
            new_button['translations'][loc] ||= {'locale' => loc}
            ref = new_button['translations'][loc]
          end
          ref['label'] ||= hash['label'] if hash['label']
          ref['vocalization'] ||= hash['vocalization'] if hash['vocalization']
          trans_rules = Converters::LingoLinq.ext_attr(hash, 'rules')
          ref['rules'] ||= trans_rules if trans_rules
          (hash['inflections'] || {}).each do |key, str|
            if str == 'ext_lingolinq_defaults'
            elsif loc_hash[key] && !(hash['inflections']['ext_lingolinq_defaults'] || []).include?(key)
              ref['inflections'] ||= []
              ref['inflections'][loc_hash[key]] = str.to_s if str
            end
          end
        end
      end

      if button['load_board']
        load_board = button['load_board']
        target_id = load_board['id'].to_s
        mapped = opts['boards'] && opts['boards'][target_id]
        mapped ||= opts['boards_by_key'] && load_board['key'] && opts['boards_by_key'][load_board['key']]
        if mapped
          new_button['load_board'] = mapped
        else
          link = Board.find_by_path(load_board['key'] || load_board['id'])
          if link
            new_button['load_board'] = {
              'id' => link.global_id,
              'key' => link.key
            }
          end
        end
      elsif button['url']
        ext_apps = Converters::LingoLinq.ext_attr(button, 'apps')
        if ext_apps
          new_button['apps'] = ext_apps
        else
          new_button['url'] = button['url']
        end
      end
      new_button
    end
    params['grid'] = obj['grid']
    ext_settings = Converters::LingoLinq.ext_attr(obj, 'settings') || {}
    # User imports stay private regardless of the source's visibility.
    params['public'] = !(opts['private_import'] || ext_settings['private'])
    params['home_board'] = ext_settings['home_board'] || false
    params['categories'] = ext_settings['categories'] || []
    params['word_suggestions'] = ext_settings['word_suggestions']
    params['text_only'] = ext_settings['text_only'] || false
    params['hide_empty'] = ext_settings['hide_empty'] || false

    ext_background = Converters::LingoLinq.ext_attr(obj, 'background')
    if !media && (ext_background || obj['background'])
      params['background'] = ext_background || obj['background']
    end

    non_user_params[:key] = (ext_settings['key'] && ext_settings['key'].split(/\//)[-1])
    # The preload pass already gave this board its key, and other boards may link to it.
    non_user_params[:key] = nil if opts['private_import'] && opts['boards'] && opts['boards'][obj['id']]
    board = nil
    if opts['boards'] && opts['boards'][obj['id']]
      board = Board.find_by_path(opts['boards'][obj['id']]['id']) || Board.find_by_path(opts['boards'][obj['id']]['key'])
      board.process(params, non_user_params)
    else
      board = Board.process_new(params, non_user_params)
    end
    opts['boards'] ||= {}
    board.import_media_fallback_buttons = affected if affected.positive?
    board.import_dropped_links = dropped_link_count(obj, board)
    opts['boards'][obj['id']] = {
      'id' => board.global_id,
      'key' => board.key
    }
    board
  end
  
  # Visible folder buttons on the saved board that had a link in the file and lost it, because
  # the link could not be resolved above or was refused by Board#process_buttons.
  def self.dropped_link_count(obj, board)
    linked = Array(obj['buttons']).select { |button| button['load_board'].present? }.map { |button| button['id'].to_s }.to_set
    return 0 if linked.empty?

    placed = Array((board.settings['grid'] || {})['order']).flatten.compact.map(&:to_s).to_set
    board.buttons.count do |button|
      id = button['id'].to_s
      !button['load_board'] && !button['hidden'] && linked.include?(id) && placed.include?(id)
    end
  end

  def self.to_obz(board, dest_path, opts)
    content = nil
    Progress.as_percent(0, 0.1) do
      content = to_external_nested(board, opts)
    end
    Progress.as_percent(0.1, 1.0) do
      OBF::External.to_obz(content, dest_path, opts)
    end
  end
  
  def self.to_external_nested(board, opts)
    started = Time.now
    boards = []
    images = []
    sounds = []
    seen_image_ids = {}
    seen_sound_ids = {}

    board.track_downstream_boards!
    Progress.update_current_progress(0.1, 'tracked downstreams')

    lookup_boards = [board]
    board.downstream_board_ids.each do |id|
      b = Board.find_by_path(id)
      if b && b.allows?(opts['user'], 'view')
        lookup_boards << b
      end
    end
    Rails.logger.info("[export_perf] to_external_nested processing #{lookup_boards.length} boards rooted at #{board.global_id}")

    incr = (1.0 / lookup_boards.length.to_f) * 0.9
    tally = 0.1
    lookup_boards.each do |b|
      if b
        Progress.as_percent(tally, tally + incr) do
          res = to_external(b, opts)
          res['images'].each do |img|
            unless seen_image_ids[img['id']]
              images << img
              seen_image_ids[img['id']] = true
            end
          end
          res.delete('images')
          res['sounds'].each do |snd|
            unless seen_sound_ids[snd['id']]
              sounds << snd
              seen_sound_ids[snd['id']] = true
            end
          end
          res.delete('sounds')
          boards << res
        end
        tally += incr
      end
    end

    Rails.logger.info("[export_perf] to_external_nested took #{(Time.now - started).round(2)}s for #{lookup_boards.length} boards rooted at #{board.global_id}, #{images.length} images, #{sounds.length} sounds")
    return {
      'boards' => boards,
      'images' => images,
      'sounds' => sounds
    }
  end
  
  def self.from_obz(obz_path, opts)
    content = OBF::External.from_obz(obz_path, opts)
    from_external_nested(content, opts) { |count| yield count if block_given? }
  end
  
  def self.from_external_nested(content, opts)
    # Before the preload below, which creates every board in the set before any picture uploads.
    Uploader.ensure_deployed_uploads_configured!
    result = []
    
    pages = content['boards']
    if opts['private_import']
      pages = Converters::ImportProtection.permitted(pages) { |count| yield count if block_given? }
    end

    # pre-load all the boards so they already exist when we go to look for them as links
    pages.each do |obj|
      board_id = obj['id'].to_s
      if opts['boards'] && opts['boards'][board_id]
        board = Board.find_by_path(opts['boards'][board_id]['id']) || Board.find_by_path(opts['boards'][board_id]['key'])
      else
        non_user_params = {'user' => opts['user']}
        preload_settings = Converters::LingoLinq.ext_attr(obj, 'settings') || {}
        non_user_params[:key] = (preload_settings['key'] && preload_settings['key'].split(/\//)[-1])
        params = {}
        params['name'] = obj['name']
        # The placeholder is saved before the content pass, even if that pass fails.
        params['public'] = false if opts['private_import']
        board = Board.process_new(params, non_user_params)
      end
      if board
        board.reload
        opts['boards'] ||= {}
        opts['boards'][board_id] = {
          'id' => board.global_id,
          'key' => board.key
        }
        source_key = obj['ext_lingolinq_settings'] && obj['ext_lingolinq_settings']['key']
        if source_key.present?
          opts['boards_by_key'] ||= {}
          opts['boards_by_key'][source_key] = opts['boards'][board_id]
        end
      end
    end
    
    pages.each do |board|
      board['images'] = content['images'] || []
      board['sounds'] = content['sounds'] || []
      result << from_obf(board, opts)
    end
    return result
  end
  
  def self.to_pdf(board, dest_path, opts)
    # TODO: option to select locale for printing
    json = nil
    Progress.as_percent(0, 0.5) do
      opts['for_pdf'] = true
      if opts['packet']
        json = to_external_nested(board, opts)
      else
        json = to_external(board, opts)
      end
    end
    res = nil
    Progress.as_percent(0.5, 1.0) do
      res = OBF::External.to_pdf(json, dest_path, opts)
    end
    return res
  end
  
  def self.to_png(board, dest_path)
    json = to_external(board, {})
    OBF::External.to_png(json, dest_path)
  end
end
