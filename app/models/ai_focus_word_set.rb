require 'digest'
require 'json'
# Art50Marker is require_relative'd (not autoloaded) so it is defined even on the
# Resque-worker path where lib/ autoload is skipped, matching app/models/board.rb.
require_relative '../../lib/art50_marker'

class AiFocusWordSet < ApplicationRecord
  include GlobalId

  MAX_STORED_WORDS = 200
  STATUSES = %w[generated reviewed curated hidden].freeze
  SOURCES = %w[ai curated workshop].freeze

  before_validation :normalize_defaults

  validates :scrubbed_prompt, presence: true
  validates :normalized_prompt, presence: true
  validates :prompt_hash, presence: true, uniqueness: true
  validates :locale, presence: true
  validates :status, inclusion: { in: STATUSES }
  validates :source, inclusion: { in: SOURCES }

  scope :visible, -> { where.not(status: 'hidden') }
  scope :low_value, -> {
    where('cache_hit_count = 0 AND applied_count = 0 AND created_at < ?', 90.days.ago)
  }

  # Retention (#1282, Scot 2026-11-10: the same 12-month purge as AiApiLog). An AI-generated set
  # keeps a scrubbed prompt and the id of the person who first asked for it, so it is deleted 12
  # months after it was created, however often it has been reused since; the next request for
  # that topic generates a fresh set. Sets staff curated (source curated or workshop) are not AI
  # request records and are kept. created_at never moves, so a plucked row is still eligible
  # when deleted, and the cutoff is computed once, so the loop always ends.
  #
  # Returns the number of sets deleted.
  RETENTION_MONTHS = 12

  # RetentionPurgePause is require_relative'd (not autoloaded) so it is defined even on the
  # Resque-worker path where lib/ autoload is skipped, matching app/models/board.rb.
  require_relative '../../lib/retention_purge_pause'

  def self.purge_old_sets!(months: RETENTION_MONTHS, batch_size: 1000)
    raise ArgumentError, 'months must be an integer of at least 1' unless months.class == Integer && months >= 1
    raise ArgumentError, 'batch_size must be a positive integer' unless batch_size.class == Integer && batch_size > 0
    # Paused from the audited console with RetentionPurgePause.pause!('ai_focus_word_sets').
    if RetentionPurgePause.paused?('ai_focus_word_sets')
      Rails.logger.warn("AiFocusWordSet.purge_old_sets! paused (RetentionPurgePause 'ai_focus_word_sets'); nothing deleted")
      return 0
    end
    cutoff = months.months.ago
    deleted = 0
    loop do
      ids = where(source: 'ai').where('created_at < ?', cutoff).limit(batch_size).pluck(:id)
      break if ids.empty?
      batch = where(id: ids).delete_all
      break if batch.zero?
      deleted += batch
    end
    deleted
  end

  # EU AI Act Article 50(2), one-time backfill (Scot, 2026-12-07). Sets the AI generated before
  # marking reached production (2026-07-13) carry no marker, and cached sets are shared across users. Each
  # source 'ai' set without a marker that verifies gets one now. Which provider and model wrote
  # those words was not recorded, so both read "unknown", dated when the set was created. The
  # words are not regenerated. A later AI accretion replaces this marker with a real one
  # (record_generation!). Staff-curated sets (curated, workshop) are not AI output and stay
  # unmarked. update_column leaves updated_at and validations alone: only the marker changes.
  # Safe to run again: a set that verifies is skipped.
  #
  # Run once per environment from the audited console:
  #   bin/audit_console runner 'puts AiFocusWordSet.mark_legacy_ai_sets!'
  #
  # Returns the number of sets marked.
  LEGACY_MARKER_PROVIDER = 'unknown'
  LEGACY_MARKER_MODEL = 'unknown'

  def self.mark_legacy_ai_sets!(batch_size: 500)
    raise ArgumentError, 'batch_size must be a positive integer' unless batch_size.class == Integer && batch_size > 0
    marked = 0
    where(source: 'ai').find_each(batch_size: batch_size) do |set|
      next if set.ai_generated_marker
      marker = Art50Marker.build(
        provider: LEGACY_MARKER_PROVIDER,
        model: LEGACY_MARKER_MODEL,
        generated_at: set.created_at.utc
      )
      set.update_column(:ai_generated, Art50Marker.normalized(marker).to_json)
      marked += 1
    end
    marked
  end

  def self.normalize_prompt(prompt)
    prompt.to_s.downcase.gsub(/\s+/, ' ').strip
  end

  def self.normalize_locale(locale)
    locale.to_s.presence || 'en'
  end

  def self.hash_for(scrubbed_prompt:, locale:, include_core_words:)
    normalized = normalize_prompt(scrubbed_prompt)
    locale_key = normalize_locale(locale)
    core_key = include_core_words ? 'core' : 'topic'
    Digest::SHA256.hexdigest([normalized, locale_key, core_key].join('|'))
  end

  def self.find_for(scrubbed_prompt:, locale:, include_core_words:)
    visible.find_by(prompt_hash: hash_for(
      scrubbed_prompt: scrubbed_prompt,
      locale: locale,
      include_core_words: include_core_words
    ))
  end

  def words
    decode_word_list(self[:words])
  end

  def words=(list)
    encoded = normalize_word_list(list)
    self[:words] = encoded.to_json
    self.word_count = encoded.length
  end

  def applied_words
    decode_word_list(self[:applied_words])
  end

  def applied_words=(list)
    self[:applied_words] = normalize_word_list(list).to_json
  end

  def add_generated_words(new_words)
    self.words = words + normalize_word_list(new_words)
  end

  def record_generation!(new_words:, title: nil, user: nil, marker: nil)
    self.title = title.to_s.strip.presence || self.title
    self.seed_user_global_id ||= user.global_id if user && user.respond_to?(:global_id)
    org = user && user.respond_to?(:managing_organization) ? user.managing_organization : nil
    self.seed_organization_global_id ||= org.global_id if org && org.respond_to?(:global_id)
    add_generated_words(new_words)
    self.generated_count = generated_count.to_i + 1
    self.last_generated_at = Time.now
    # EU AI Act Article 50(2): mark the AI-generated word list. Guarded on `marker` so a
    # nil (e.g. a cache-hit re-record) never wipes an existing valid marker; the setter
    # re-verifies, so only a freshly signed marker replaces the stored one.
    self.ai_generated_marker = marker if marker
    save!
  end

  # EU AI Act Article 50(2) marker for the AI-generated word list, stored as a JSON blob
  # in the `ai_generated` text column (mirrors board.settings['ai_generated']). Every read
  # re-verifies via Art50Marker, so a forged or key-rotation-invalidated marker reads as
  # unmarked (nil), never as "verified AI-generated".
  def ai_generated_marker
    Art50Marker.normalized(parsed_ai_generated)
  end

  # Non-secret provenance view for API exposure (withholds signature + content_id).
  def ai_generated_public_view
    Art50Marker.public_view(parsed_ai_generated)
  end

  def ai_generated_marker=(marker)
    normalized = marker && Art50Marker.normalized(marker)
    self[:ai_generated] = normalized ? normalized.to_json : nil
  end

  def record_cache_hit!
    self.cache_hit_count = cache_hit_count.to_i + 1
    save!
  end

  def record_usage!(final_words:, action:)
    self.applied_words = applied_words + normalize_word_list(final_words)
    if action.to_s == 'analyze_focus_words'
      self.analysis_count = analysis_count.to_i + 1
      self.last_analyzed_at = Time.now
    else
      self.applied_count = applied_count.to_i + 1
      self.last_applied_at = Time.now
    end
    self.status = 'reviewed' if status == 'generated' && applied_words.any?
    save!
  end

  private

  # Parses the stored ai_generated JSON blob into a hash for Art50Marker to verify.
  # Returns nil for a blank column or unparseable content (treated as unmarked).
  def parsed_ai_generated
    raw = self[:ai_generated]
    return nil if raw.blank?
    JSON.parse(raw)
  rescue JSON::ParserError
    nil
  end

  def normalize_defaults
    self.scrubbed_prompt = scrubbed_prompt.to_s.strip
    self.normalized_prompt = self.class.normalize_prompt(scrubbed_prompt)
    self.locale = self.class.normalize_locale(locale)
    self.source = source.presence || 'ai'
    self.status = status.presence || 'generated'
    self.include_core_words = true if include_core_words.nil?
    self.prompt_hash = self.class.hash_for(
      scrubbed_prompt: scrubbed_prompt,
      locale: locale,
      include_core_words: include_core_words
    )
    self.words = words if self[:words].blank?
    self.applied_words = applied_words if self[:applied_words].blank?
  end

  def decode_word_list(raw)
    parsed = JSON.parse(raw.to_s) rescue []
    normalize_word_list(parsed)
  end

  def normalize_word_list(list)
    Array(list)
      .flat_map { |item| item.to_s.split(/[,;\s]+/) }
      .map { |word| word.strip }
      .reject(&:blank?)
      .uniq { |word| word.downcase }
      .first(MAX_STORED_WORDS)
  end
end
