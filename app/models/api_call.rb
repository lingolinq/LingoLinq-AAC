class ApiCall < ApplicationRecord
  include SecureSerialize
  # raise "replicate should be a separate sub-class"
  include Replicate
  secure_serialize :data
  require_relative '../../lib/retention_purge_pause'
  
  def self.log(token, user, request, response, time)
    # TODO: log all calls from external developer keys
    return true if ENV['DISABLE_API_CALL_LOGGING']
    return true if ENV['DISABLE_SHORT_API_CALL_LOGGING'] && (!time || time < 15)
    if request && request.path && request.path.match(/^\/api\/v\d+/) && token && user && response
      call = ApiCall.new
      call.user_id = user.id
      call.data ||= {}
      # The route pattern the router matched (/api/v1/gifts/:id(.:format)), never the path or
      # the URL: query strings have carried sign-in tokens (access_token, tmp_token), and some
      # paths carry secrets (gift codes, utterance reply codes). Set by the router
      # (action_dispatch/journey/router.rb), so nil outside a routed request.
      call.data['route'] = request.route_uri_pattern
      call.data['method'] = request.method
      call.data['access_token_prefix'] = token[0..7]
      call.data['access_token_hash'] = Digest::SHA256.hexdigest(token)
      call.data['status'] = response.code
      call.data['time'] = time
      call.save
    else
      false
    end
  end
  
  RETENTION_MONTHS = 2

  # Deletes calls older than RETENTION_MONTHS, run daily by purge_old_api_calls in
  # lib/tasks/scheduler.rake. Batches walk the primary key (in_batches) because api_calls has
  # no created_at index; ids only grow, so the old rows are the low ids.
  # Paused from the audited console with RetentionPurgePause.pause!('api_calls').
  def self.purge_old_calls!(months: RETENTION_MONTHS, batch_size: 1000)
    raise ArgumentError, 'months must be an integer of at least 1' unless months.class == Integer && months >= 1
    raise ArgumentError, 'batch_size must be a positive integer' unless batch_size.is_a?(Integer) && batch_size > 0
    if RetentionPurgePause.paused?('api_calls')
      Rails.logger.warn("ApiCall.purge_old_calls! paused (RetentionPurgePause 'api_calls'); nothing deleted")
      return 0
    end
    cutoff = months.months.ago
    deleted = 0
    where('created_at < ?', cutoff).in_batches(of: batch_size) do |batch|
      deleted += batch.delete_all
    end
    deleted
  end
end
