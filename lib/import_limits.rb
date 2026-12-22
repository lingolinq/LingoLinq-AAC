# Resource limits for one board or sound import (Converters::Utils.remote_to_boards,
# Uploader.remote_zip). Inside `during_import`, opening a zip first checks how many entries it
# declares, and every zip read is charged its declared size. A breach raises
# Progress::ProgressError, so the import ends as an errored progress.
#
# The declared size bounds the read: rubyzip >= 3.9 refuses to return more data than an entry's
# central-directory size (Gemfile floor). Reads outside an import (for example the PDF export of an
# OBZ the server built) are not limited. Applied by config/initializers/import_limits.rb.
module ImportLimits
  # The largest file an upload may carry (Uploadable::LARGE_IMAGE_MAX_BYTES).
  MAX_ENTRY_BYTES = 20 * 1024 * 1024
  MAX_ENTRIES = 20_000
  # Total read per import, counting every read: a set reads one file once per item that names it.
  MAX_READ_BYTES = 400 * 1024 * 1024

  KEY = :lingolinq_import_limits

  def self.during_import
    return yield if active?

    Thread.current[KEY] = { read_bytes: 0 }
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

  def self.check_entry_count!(path)
    return unless active?

    count = Zip::File.count_entries(path)
    raise Progress::ProgressError, "the file has too many entries to import" if count > MAX_ENTRIES
  end

  # `entry` is the Zip::Entry about to be read; nil means rubyzip will raise its own not-found error.
  def self.charge!(entry)
    return unless active? && entry

    size = entry.size.to_i
    raise Progress::ProgressError, "a file inside the import is too large" if size > MAX_ENTRY_BYTES

    state = Thread.current[KEY]
    state[:read_bytes] += size
    raise Progress::ProgressError, "the import is too large to process" if state[:read_bytes] > MAX_READ_BYTES
  end

  # Prepended onto OBF::Utils::Zipper: obf's import reads entries only through these two.
  module ZipperReads
    def read(path)
      ImportLimits.charge!((@zipfile.glob(path).first rescue nil)) if ImportLimits.active?
      super
    end

    def read_as_data(path)
      ImportLimits.charge!(@zipfile.find_entry(path)) if ImportLimits.active?
      super
    end
  end

  # Prepended onto OBF::Utils' singleton class, ahead of Zip::File.open.
  module LoadZip
    def load_zip(path, &block)
      ImportLimits.check_entry_count!(path) if ImportLimits.active?
      super
    end
  end
end
