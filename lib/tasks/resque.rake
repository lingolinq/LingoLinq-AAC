require 'resque/tasks'

require_relative '../import_guard'

task "resque:setup" => :environment do
  # The parent reaps processes orphaned by a killed import job before forking the next one
  # (lib/import_guard.rb, reap_orphans).
  Resque.before_fork = Proc.new { ImportGuard.reap_orphans; ActiveRecord::Base.establish_connection }
  # Runs in the job child only, so imports are guarded only there.
  Resque.after_fork = Proc.new { ImportGuard.arm! }
end