# Pause switch for the retention purges that delete rows for good (#1282).
#
# Scot (2026-11-10) asked for a simple on/off flag for the purges so they can be paused
# without a deploy. It is a stored Setting rather than an env var: the deploy workflow sets the
# scheduler Job's environment with --set-env-vars, which replaces the whole set, so a pause
# written by hand on the Job would be lifted silently by the next deploy. A Setting survives
# deploys, and the purge reads it fresh on every run.
#
# From the audited console (bin/audit_console), which records who did it:
#   RetentionPurgePause.pause!('ai_api_logs')        # or 'cluster_locations', 'ai_focus_word_sets', 'api_calls', 'telemetry_events'
#   RetentionPurgePause.resume!('ai_api_logs')
#   RetentionPurgePause.paused?('ai_api_logs')
#
# A value written by hand pauses the purge unless it is an explicit off value (false, 0, off,
# no, or blank): a pause that silently does nothing is the worse failure for a delete.
module RetentionPurgePause
  PURGES = %w[ai_api_logs cluster_locations ai_focus_word_sets api_calls telemetry_events].freeze
  OFF_VALUES = %w[false 0 off no].freeze

  def self.key(purge)
    raise ArgumentError, "unknown retention purge #{purge.inspect}; expected one of #{PURGES.join(', ')}" unless PURGES.include?(purge)
    "retention_purge_paused/#{purge}"
  end

  # Setting.get, not get_cached: a pause must apply to the very next run.
  def self.paused?(purge)
    value = Setting.get(key(purge))
    return false if value.nil?
    return true unless value.is_a?(String)
    normalized = value.strip.downcase
    !(normalized.empty? || OFF_VALUES.include?(normalized))
  end

  def self.pause!(purge)
    write(purge, 'true')
  end

  def self.resume!(purge)
    write(purge, 'false')
  end

  # Clears data as well as value: Setting.get returns `data || value`, so anything stored as data
  # (Setting.set(key, value, true)) would otherwise override the switch, keeping a pause after a
  # resume or, worse, letting the purge run after a pause.
  def self.write(purge, value)
    name = key(purge)
    setting = Setting.find_or_initialize_by(key: name)
    setting.data = nil
    setting.value = value
    setting.save!
    RedisInit.default.del("setting/#{name}")
    value
  end
  private_class_method :write
end
