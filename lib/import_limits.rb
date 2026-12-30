# Resource limits for one board or sound import (Converters::Utils.remote_to_boards,
# Uploader.remote_zip). Inside `during_import`:
# - opening a zip first checks how many entries it declares;
# - every zip read is charged its declared size (at least MIN_READ_CHARGE) against a per-entry cap
#   and a running total, and board JSON has its own, smaller caps, because parsed JSON takes far
#   more memory than its bytes;
# - entries are looked up by exact name, never as a glob pattern;
# - a plain .obf download is size-checked before it is read; every board's JSON is size-checked
#   before it is parsed, whatever its entry is named, and each parsed board is checked for how many
#   buttons, images and sounds it lists;
# - the boards, buttons, images and sounds of the whole import are counted, which bounds the
#   records the import creates afterwards (one picture or sound per referencing button,
#   Converters::LingoLinq.from_external), and the picture and sound data those records store is
#   counted before each record is made.
# A breach raises Progress::ProgressError, so the import ends as an errored progress.
#
# The declared size bounds the read: rubyzip >= 3.9 refuses to return more data than an entry's
# central-directory size (Gemfile floor). Reads outside an import (for example the PDF export of an
# OBZ the server built) are not limited. Applied by config/initializers/import_limits.rb.
module ImportLimits
  # The largest file an upload may carry (Uploadable::LARGE_IMAGE_MAX_BYTES).
  MAX_ENTRY_BYTES = 20 * 1024 * 1024
  MAX_ENTRIES = 20_000
  # Total read per import, counting every read: a set reads one file once per item that names it.
  MAX_READ_BYTES = 300 * 1024 * 1024
  # Each read costs at least this much, so the number of reads is bounded too.
  MIN_READ_CHARGE = 16 * 1024
  # Board JSON: a .obf or .json entry, a plain .obf download, and any string obf parses as a board.
  MAX_JSON_ENTRY_BYTES = 4 * 1024 * 1024
  MAX_JSON_BYTES = 32 * 1024 * 1024
  # Buttons, images or sounds one board may list.
  MAX_BOARD_ITEMS = 5_000
  # Across the whole import: boards, buttons in total, and images or sounds in total. The largest
  # public example sets have 247 boards and 4,552 buttons (task log, 2026-12-28 measurements).
  MAX_BOARDS = 1_000
  MAX_IMPORT_BUTTONS = 50_000
  MAX_IMPORT_ITEMS = 50_000
  # Picture and sound data the import stores, counted per record it makes: a set makes one record
  # per board that uses an item, each keeping the item's data. The largest public example set stores
  # 103.5 MiB (task log, 2026-12-29).
  MAX_STORED_MEDIA_BYTES = 300 * 1024 * 1024

  KEY = :lingolinq_import_limits
  JSON_ENTRY = /\.(obf|json)\z/i

  def self.during_import
    return yield if active?

    Thread.current[KEY] = { read_bytes: 0, json_bytes: 0, board_bytes: 0, boards: 0, buttons: 0, images: 0, sounds: 0, stored_media_bytes: 0 }
    begin
      yield
    ensure
      Thread.current[KEY] = nil
    end
  end

  def self.active?
    !Thread.current[KEY].nil?
  end

  def self.read_bytes
    (Thread.current[KEY] || {})[:read_bytes].to_i
  end

  def self.refuse!(message)
    raise Progress::ProgressError, message
  end

  def self.check_entry_count!(path)
    return unless active?

    refuse!("the file has too many entries to import") if Zip::File.count_entries(path) > MAX_ENTRIES
  end

  # A plain .obf download, before anything reads it.
  def self.check_json_file!(path)
    return unless active?

    refuse!("the board file is too large to import") if File.size(path) > MAX_JSON_ENTRY_BYTES
  end

  # `entry` is the Zip::Entry about to be read; nil means the caller's own not-found handling runs.
  def self.charge!(entry)
    return unless active? && entry

    size = entry.size.to_i
    refuse!("a file inside the import is too large") if size > MAX_ENTRY_BYTES
    state = Thread.current[KEY]
    if entry.name.to_s.match?(JSON_ENTRY)
      refuse!("a board inside the import is too large") if size > MAX_JSON_ENTRY_BYTES
      state[:json_bytes] += size
      refuse!("the import has too many boards to process") if state[:json_bytes] > MAX_JSON_BYTES
    end
    state[:read_bytes] += [size, MIN_READ_CHARGE].max
    refuse!("the import is too large to process") if state[:read_bytes] > MAX_READ_BYTES
  end

  # A board's JSON string, before it is parsed. Counted apart from the entry reads above, so a board
  # file is capped whatever it is named.
  def self.check_board_json!(str)
    return unless active?

    size = str.bytesize
    refuse!("a board inside the import is too large") if size > MAX_JSON_ENTRY_BYTES
    state = Thread.current[KEY]
    state[:board_bytes] += size
    refuse!("the import has too many boards to process") if state[:board_bytes] > MAX_JSON_BYTES
  end

  # One parsed board: its own lists, then the import's running totals.
  def self.check_board!(json)
    return unless active? && json.is_a?(Hash)

    state = Thread.current[KEY]
    state[:boards] += 1
    refuse!("the import has too many boards") if state[:boards] > MAX_BOARDS
    { 'buttons' => MAX_IMPORT_BUTTONS, 'images' => MAX_IMPORT_ITEMS, 'sounds' => MAX_IMPORT_ITEMS }.each do |key, total_cap|
      list = json[key]
      count = list.respond_to?(:length) ? list.length : 0
      refuse!("a board inside the import has too many #{key}") if count > MAX_BOARD_ITEMS
      state[key.to_sym] += count
      refuse!("the import has too many #{key}") if state[key.to_sym] > total_cap
    end
  end

  # Picture or sound data about to be stored in a new record (Converters::LingoLinq.from_external).
  # Counts data: URIs, which carry the media itself; other values (links) and the record's other
  # fields are not counted.
  def self.charge_stored_media!(value)
    return unless active? && value.is_a?(String) && value.start_with?('data:')

    state = Thread.current[KEY]
    state[:stored_media_bytes] += value.bytesize
    refuse!("the import's pictures and sounds are too large to store") if state[:stored_media_bytes] > MAX_STORED_MEDIA_BYTES
  end

  # Prepended onto OBF::Utils::Zipper: obf's import reads entries only through these two.
  module ZipperReads
    # Same as obf 0.9.9.3's Zipper#read (lib/obf/utils.rb:428-431), except that the entry is looked
    # up once and by exact name: obf globs the path, and a path comes from the upload (rubyzip globs
    # with FNM_EXTGLOB, so a brace pattern costs time exponential in its length). The app's own
    # globs (ButtonSound.import_for) call Zipper#glob, which is unchanged. rubyzip keeps entry names
    # as binary strings (no Zip.force_entry_names_encoding here) while paths from JSON are UTF-8, so a
    # non-ASCII name is found by its binary form.
    def read(path)
      return super unless ImportLimits.active?

      entry = (@zipfile.find_entry(path) || @zipfile.find_entry(path.to_s.b) rescue nil)
      ImportLimits.charge!(entry)
      entry ? entry.get_input_stream.read : nil
    end

    def read_as_data(path)
      ImportLimits.charge!(@zipfile.find_entry(path)) if ImportLimits.active?
      super
    end
  end

  # Prepended onto OBF::Utils' singleton class.
  module ObfUtils
    # Ahead of Zip::File.open.
    def load_zip(path, &block)
      ImportLimits.check_entry_count!(path) if ImportLimits.active?
      super
    end

    # A string is one board's own JSON (obf's from_obz and from_obf read them, lib/obf/external.rb:304,
    # 389, 404): size-checked, parsed and counted here, before obf walks its lists. A hash is a board
    # already counted, passed on by Converters::LingoLinq.from_external after from_external_nested
    # gave it the whole set's images and sounds (lib/converters/lingo_linq.rb:721-723, 328), so it is
    # not counted again.
    def parse_obf(obj, opts = nil)
      return super unless ImportLimits.active? && obj.is_a?(String)

      ImportLimits.check_board_json!(obj)
      json = JSON.parse(obj)
      # Anything else (a JSON string holding a board, an array) would skip the counts here and be
      # parsed again by obf (lib/obf/utils.rb:304-305).
      ImportLimits.refuse!("a board inside the import is not a board") unless json.is_a?(Hash)
      ImportLimits.check_board!(json)
      super(json, opts)
    end
  end
end
