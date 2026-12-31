# Runs the jobs that sync-measure.rb queued, which fill in each home board's folder list (downstream_board_ids).
#
# Worker.process_queues takes every job from every queue in the Redis it is given. The app ignores the database number in
# REDIS_URL, so on the usual port those would include another local stack's jobs, run here against the wrong database.
# So this runs only with a Redis started for the measurement, on another port:
#
#   redis-server --port 6390 --save '' &
#   REDIS_URL=redis://127.0.0.1:6390 ... bin/rails runner app/frontend/e2e/support/sync-measure-jobs.rb
require_relative 'local_e2e'
assert_local_e2e_database!
redis = URI.parse(ENV['REDIS_URL'].to_s)
unless %w[127.0.0.1 localhost].include?(redis.host) && redis.port && redis.port != 6379
  raise 'set REDIS_URL to a local Redis of its own, not on port 6379: this empties every queue it finds'
end
Worker.process_queues
home = Board.find_by!(key: 'sync_m_big/sync-m-big-home')
listed = (home.settings['downstream_board_ids'] || []).length
raise "the home board lists #{listed} folders, not 56" unless listed == 56
puts "home board lists #{listed} folders"
