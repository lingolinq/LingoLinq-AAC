require 'obf'
require 'zip'
require Rails.root.join('lib/import_limits').to_s

# Always on, unlike lib/obf_lingolinq_patch.rb (OBF_LINGOLINQ_PATCH): the limits apply only inside
# ImportLimits.during_import, which Converters::Utils.remote_to_boards and Uploader.remote_zip open.
OBF::Utils::Zipper.prepend(ImportLimits::ZipperReads)
OBF::Utils.singleton_class.prepend(ImportLimits::ObfUtils)
