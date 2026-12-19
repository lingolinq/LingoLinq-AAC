# frozen_string_literal: true

# Resolve only through LingoLinq's local libraries. A source URL or subscription
# is never proof of access. No private vocabulary goes to a symbol search API.
module Converters::ImportMedia
  FREE = %w[opensymbols arasaac twemoji mulberry].freeze
  PREFIXES = ['', 'ext_sweetsuite_', 'ext_coughdrop_', 'ext_lingolinq_'].freeze

  def self.source(item)
    PREFIXES.filter_map { |prefix| item["#{prefix}protected_source"].presence }.first
  end

  def self.gated?(item, media)
    markers = PREFIXES.map { |prefix| item["#{prefix}protected"] }.compact
    item['fallback'] || source(item) || markers.any? || (media && !markers.include?(false)) ||
      %w[url skin_url data_url ext_lingolinq_unskinned_url].any? { |key| Uploader.protected_remote_url?(item[key].to_s) }
  end

  def self.library_images(libraries, locale, words, user)
    found = {}
    locales = [locale, locale.split(/[-_]/).first].compact.uniq
    caches = LibraryCache.where(library: libraries, locale: locales).index_by { |cache| [cache.library, cache.locale] }
    libraries.product(locales).each do |key|
      cache = caches[key]
      next unless cache

      matches = cache.find_words(words - found.keys, user)
      ids = matches.transform_values { |value| value['lingolinq_image_id'] }
      images = ButtonImage.find_all_by_global_id(ids.values.compact.uniq).index_by(&:global_id)
      ids.each do |word, id|
        image = images[id]
        next unless image && !image.user_id && image.url.present?
        next unless yield(image)

        found[word] = image
      end
      break if found.size == words.size
    end
    found
  end

  # The imported record holds free art and a library name only. Never put a
  # paid URL into a personal image, its export, or the shared library cache.
  def self.fallbacks(buttons, gated, locale, user)
    return {} if gated.empty?

    words = buttons.filter_map { |b| b['label'].presence if b && gated.key?(b['image_id'].to_s) }.uniq
    return {} if words.empty?

    free = library_images(FREE, locale, words, nil) do |image|
      !image.protected? && image.settings['protected_source'].blank? && !Uploader.protected_remote_url?(image.url)
    end
    results = {}
    buttons.compact.each do |button|
      id = button['image_id'].to_s
      next unless gated.key?(id) && button['label'].present?

      word = button['label']
      match = free[word]
      library = gated[id]
      next unless match || library
      next if results.key?([id, word])

      settings = match ? match.settings.slice('license', 'content_type', 'width', 'height') : {}
      settings['preserve_source_image'] = true
      settings['imported_symbol_library'] = library if library
      fallback = ButtonImage.create!(user: user, url: match&.url, settings: settings)
      results[[id, word]] = fallback
    end
    results
  end

  # Resolve again for the viewer so upgrades, sharing and loss of access take
  # effect without editing the board or changing the button's image id.
  def self.for_viewer(images, records, board, user, sources)
    return if !user || sources.empty?

    groups = images.each_index.group_by { |index| records[index].settings&.dig('imported_symbol_library') }
    (groups.keys & sources & JsonApi::Image::PROTECTED_SOURCES).each do |library|
      labels = board.buttons.compact.to_h { |button| [button['image_id'], button['label']] }
      words = groups[library].filter_map { |index| labels[images[index]['id']].presence }.uniq
      matches = library_images([library], board.settings['locale'].presence || 'en', words, user) do |image|
        image.protected? && image.settings['protected_source'] == library
      end
      groups[library].each do |index|
        id = images[index]['id']
        licensed = matches[labels[id]]
        next unless licensed

        images[index] = JsonApi::Image.as_json(licensed, allowed_sources: sources).merge('id' => id)
      end
    end
  end
end
