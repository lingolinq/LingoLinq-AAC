# Resource limits for one board or sound import (Converters::Utils.remote_to_boards,
# Uploader.remote_zip). Inside `during_import`:
# - opening a zip first checks how many entries it declares;
# - every zip read is charged its declared size (at least MIN_READ_CHARGE) against a per-entry cap
#   and a running total, and board JSON has its own, smaller caps, because parsed JSON takes far
#   more memory than its bytes;
# - a plain .obf download is size-checked before it is read, and each parsed board is checked for
#   how many buttons, images and sounds it lists.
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
  # Board JSON (.obf, .json entries, or a plain .obf download).
  MAX_JSON_ENTRY_BYTES = 4 * 1024 * 1024
  MAX_JSON_BYTES = 32 * 1024 * 1024
  # Buttons, images or sounds one board may list.
  MAX_BOARD_ITEMS = 5_000

  KEY = :lingolinq_import_limits
  JSON_ENTRY = /\.(obf|json)\z/i

  def self.during_import
    return yield if active?

    Thread.current[KEY] = { read_bytes: 0, json_bytes: 0 }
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

  def self.check_board!(json)
    return unless active? && json.is_a?(Hash)

    %w[buttons images sounds].each do |key|
      list = json[key]
      refuse!("a board inside the import has too many #{key}") if list.respond_to?(:length) && list.length > MAX_BOARD_ITEMS
    end
  end

  # Prepended onto OBF::Utils::Zipper: obf's import reads entries only through these two.
  module ZipperReads
    # Same as obf 0.9.9.3's Zipper#read (lib/obf/utils.rb:428-431), with the entry looked up once.
    def read(path)
      return super unless ImportLimits.active?

      entry = (@zipfile.glob(path).first rescue nil)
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

    # Parsed here when given a string, so the counts are checked before obf walks the lists.
    def parse_obf(obj, opts = nil)
      return super unless ImportLimits.active?

      json = obj.is_a?(String) ? JSON.parse(obj) : obj
      ImportLimits.check_board!(json)
      super(json, opts)
    end
  end
end
