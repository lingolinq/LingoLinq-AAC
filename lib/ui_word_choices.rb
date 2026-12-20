require 'json'

# Chosen words for UI strings whose English has more than one meaning (#1614).
#
# Machine translation sees each locale string on its own, so "Back", "Clear" or
# "Home" often comes out as the body part, "obvious" or "a house". The table at
# docs/translations/ui-word-choices.csv lists those keys, the meaning the app
# uses, and one chosen word per locale (a column per locale file name).
#
# - action "choose": the locale's cell is used instead of asking Google. An empty
#   cell, or a missing locale column, means nobody has chosen a word yet, so the
#   string stays in English rather than shipping a guess.
# - action "skip": the key looks risky but isn't (for example the "Back-" half of
#   "Back-ground"), so it is translated the usual way.
#
# A choice only applies while the table's English matches the string's English.
# If the English changes, the key stays in English until the table is updated.
module UiWordChoices
  TABLE_PATH = File.expand_path('../docs/translations/ui-word-choices.csv', __dir__)
  WORD_LIST_PATH = File.expand_path('../docs/translations/multi-meaning-words.csv', __dir__)
  FIXED_COLUMNS = %w[key english meaning action note].freeze
  UNTRANSLATED = /\A\*\*\*\s/.freeze
  MACHINE_SEPARATOR = ' [[ '.freeze

  # key => row hash. Raises when the table is missing, so a translation run can't
  # quietly fall back to Google for every risky word.
  def self.table(path = TABLE_PATH)
    raise "Missing #{path}" unless File.file?(path)
    rows = {}
    read_csv(path).each do |row|
      key = row['key'].to_s.strip
      next if key.empty?
      rows[key] = row
    end
    rows
  end

  # The csv library is no longer a default gem from Ruby 3.4 and isn't in the
  # Gemfile, so this reads the two small tables itself: comma-separated, a
  # header row, and double-quoted fields that may hold commas, newlines or "".
  # Returns one hash per row, keyed by the header.
  def self.read_csv(path)
    records = parse_csv(File.read(path, encoding: 'UTF-8'))
    header = records.shift || []
    records.reject { |r| r == [''] }.map { |r| header.each_with_index.to_h { |name, i| [name, r[i]] } }
  end

  def self.parse_csv(text)
    records = []
    record = []
    field = +''
    quoted = false
    i = 0
    while i < text.length
      ch = text[i]
      if quoted
        if ch == '"' && text[i + 1] == '"'
          field << '"'
          i += 1
        elsif ch == '"'
          quoted = false
        else
          field << ch
        end
      elsif ch == '"'
        quoted = true
      elsif ch == ','
        record << field
        field = +''
      elsif ch == "\n" || ch == "\r"
        i += 1 if ch == "\r" && text[i + 1] == "\n"
        record << field
        records << record
        record = []
        field = +''
      else
        field << ch
      end
      i += 1
    end
    unless field.empty? && record.empty?
      record << field
      records << record
    end
    records
  end

  # Locale columns in the table (everything that isn't a fixed column).
  def self.locales(table)
    table.values.first.to_h.keys - FIXED_COLUMNS
  end

  REASONS = {
    stale: 'the English changed since the word was chosen',
    no_word: 'no chosen word for this language yet'
  }.freeze

  # What to do with one string.
  #   [:translate]         not a risky key: send it to the translator as usual
  #   [:word, word]        use this chosen word
  #   [:english, reason]   risky, but no usable choice: keep it in English
  #                        (reason is :stale or :no_word, see REASONS)
  def self.decide(table, locale, key, english)
    row = table[key]
    return [:translate] unless row && row['action'] == 'choose'
    return [:english, :stale] unless row['english'] == english
    word = row[locale].to_s
    return [:english, :no_word] if word.strip.empty?
    [:word, word]
  end

  # The locale value for a chosen word. It keeps the machine-translation marker,
  # because a chosen word is a provisional draft, not an approved translation.
  def self.locale_value(word, english)
    "#{word}#{MACHINE_SEPARATOR}#{english}"
  end

  # What the app shows for a locale value.
  def self.shown(value)
    value.to_s.split(/\s\[\[\s/)[0].to_s
  end

  # Put the chosen words into a parsed locale file (step 4 of #1614). Only a value
  # that is untranslated (`*** `) or machine translated (` [[ `) is replaced; a plain
  # value is a person's approved translation and is reported instead.
  # english_json is the parsed en.json. Returns {changed:, human:, stale:, missing:}.
  def self.apply(json, english_json, table, locale)
    result = { changed: [], human: [], stale: [], missing: [] }
    table.each do |key, row|
      next unless row['action'] == 'choose'
      english = english_json[key]
      next unless english.is_a?(String) && json.key?(key)
      kind, word = decide(table, locale, key, english)
      if kind == :english
        (word == :stale ? result[:stale] : result[:missing]) << key
        next
      end
      current = json[key].to_s
      next if shown(current) == word
      machine = current.match?(UNTRANSLATED) || current.include?(MACHINE_SEPARATOR)
      unless machine
        result[:human] << key
        next
      end
      json[key] = locale_value(word, english)
      result[:changed] << key
    end
    result
  end

  # Keys whose English is a word on the multi-meaning list (UI meanings only) but
  # that the table doesn't cover yet, so a new string like that can't slip through.
  def self.uncovered_keys(english_json, table, word_list_path = WORD_LIST_PATH)
    words = []
    read_csv(word_list_path).each do |row|
      words << row['word'].to_s.strip.downcase if %w[ui both].include?(row['where'].to_s.strip)
    end
    english_json.each_with_object([]) do |(key, value), list|
      next unless value.is_a?(String) && !table.key?(key)
      list << key if words.include?(value.downcase.gsub(/[^a-z ]/, '').strip)
    end
  end

  # Lines for the end-of-run report (step 3 of #1614): risky keys still in English,
  # chosen words that differ from what the app shows, and risky keys not in the table.
  def self.report(json, english_json, table, locale)
    lines = []
    unless locales(table).include?(locale)
      lines << "No column for #{locale} in #{File.basename(TABLE_PATH)}: every risky key stays in English until its words are chosen."
    end
    still_english = []
    differs = []
    table.each do |key, row|
      next unless row['action'] == 'choose' && json[key].is_a?(String)
      kind, word = decide(table, locale, key, english_json[key])
      if kind == :english
        still_english << "#{key} (#{REASONS[word]})" if json[key].match?(UNTRANSLATED)
      elsif shown(json[key]) != word
        differs << "#{key}: shows #{shown(json[key]).inspect}, chosen #{word.inspect}"
      end
    end
    lines << "Risky words left in English (#{still_english.length}): #{still_english.join(', ')}" if still_english.any?
    lines << "Shown word differs from the chosen word (#{differs.length}):" if differs.any?
    differs.each { |d| lines << "  #{d}" }
    uncovered = uncovered_keys(english_json, table)
    lines << "Risky English not in the table yet, add a row (#{uncovered.length}): #{uncovered.join(', ')}" if uncovered.any?
    lines << 'Risky words: nothing to report.' if lines.empty?
    lines
  end
end
