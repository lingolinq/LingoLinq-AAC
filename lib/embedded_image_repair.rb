# One-off repair for pictures stored embedded because their S3 upload failed before
# upload_failed_at existed (lingolinq_mobile#3, step S6). The September library imports ran in a
# Job with no S3, so each ButtonImage kept its data: URI in data with url nil, and the API serves
# that data (lib/json_api/image.rb). retry_failed_uploads only takes records marked with
# upload_failed_at and changed in the last two weeks, so it never sees them.
#
# Run through `rake repair:embedded_images` (lib/tasks/backfill_embedded_images.rake). Steps, each opt-in:
# - dry run (default): counts by shape and the boards that show the pictures. Saves and queues nothing.
# - apply: marks each eligible picture as failed two hours ago with no tries, saved through the
#   model one at a time. The save queues no upload (Uploadable#check_for_pending skips a record
#   with upload_failed_at), and the record becomes a retry_failed_uploads candidate.
# - queue (with apply): schedules the upload of every marked picture now, through the sweep's own
#   Uploadable#retry_upload! (same cap, back-off and counting), a batch at a time, waiting while
#   the slow queue is long.
# - refresh (with apply): once the uploads have landed, rebuilds the button sets of the boards that
#   show the repaired pictures and of the boards above them, whose sets hold their buttons.
class EmbeddedImageRepair
  # Set on every picture this repair marks. Uploadable#clear_upload_failure leaves it in place, so
  # a later refresh run can find the pictures once their upload has succeeded.
  MARKER = 'embedded_repair_at'
  SLOW_QUEUE_PAUSE_AT = 5_000
  BOARD_BATCH = 100
  LOAD_BATCH = 50

  attr_accessor :sleeper

  def initialize(apply: false, queue: false, refresh: false, batch_size: 500, pause_seconds: 60,
                 refresh_since: 30.days.ago, out: $stdout)
    @apply = !!apply
    @queue = !!queue
    @refresh = !!refresh
    @batch_size = [batch_size.to_i, 1].max
    @pause_seconds = pause_seconds
    @refresh_since = refresh_since
    @out = out
    @sleeper = lambda { |seconds| sleep(seconds) }
  end

  def self.from_env(env = ENV, out: $stdout)
    flag = lambda { |key| env[key].to_s.match?(/\A(1|true|yes)\z/i) }
    since_days = env['SINCE_DAYS'].to_s.match?(/\A\d+\z/) ? env['SINCE_DAYS'].to_i : 30
    new(apply: flag.call('APPLY'), queue: flag.call('QUEUE'), refresh: flag.call('REFRESH'),
        batch_size: (env['BATCH'] || 500).to_i, refresh_since: since_days.days.ago, out: out)
  end

  def run
    say(@apply ? 'APPLY run' : 'DRY RUN: nothing will be saved or queued (set APPLY=1 to apply)')
    report = survey
    report[:marked] = 0
    report[:queued] = 0
    report[:refreshed] = 0
    if @apply
      report[:marked] = mark!(report.delete(:eligible_ids))
    else
      report.delete(:eligible_ids)
      say('QUEUE and REFRESH need APPLY=1; skipped') if @queue || @refresh
    end
    report[:queued] = queue! if @apply && @queue
    report[:refreshed] = refresh! if @apply && @refresh
    say("marked #{report[:marked]}, queued #{report[:queued]}, button sets scheduled #{report[:refreshed]}")
    report
  end

  # Embedded pictures: url nil with data present. url = '' is another shape and is only counted.
  def self.stuck_scope
    ButtonImage.where(url: nil).where.not(data: nil)
  end

  # Whether a stuck picture can be handed to the sweep, and if not, why. Mirrors what
  # Uploadable#upload_to_remote would do with UPLOAD_FROM_STORED_DATA_URI: no data: URI or one that
  # does not decode is rejected as missing_upload_source or invalid_data_uri, and one over
  # SvgSanitizer::MAX_BYTES as too_large.
  def self.ineligible_reason(image)
    settings = image.settings || {}
    return :not_embedded unless image.url.nil? && image.data.present?
    return :errored_pending_url if settings['errored_pending_url'].present?
    return :already_marked if settings['upload_failed_at']
    return :not_data_uri unless image.data.to_s.match?(/\Adata:/)
    payload = image.decode_data_uri_body(image.data)
    return :invalid_data_uri if payload.nil?
    return :over_5mb if payload.bytesize > SvgSanitizer::MAX_BYTES
    nil
  end

  private

  def say(line)
    @out.puts(line)
  end

  def each_image(ids)
    ids.each_slice(LOAD_BATCH) do |slice|
      ButtonImage.where(id: slice).order(:id).each { |image| yield image }
    end
  end

  def survey
    report = {
      url_nil: ButtonImage.where(url: nil).count,
      url_nil_data_nil: ButtonImage.where(url: nil, data: nil).count,
      url_blank: ButtonImage.where(url: '').count,
      stuck: 0, eligible: 0, pending: 0, data_uri_set: 0, errored_pending_url: 0, errored_over_512kb: 0,
      already_marked: 0, not_data_uri: 0, invalid_data_uri: 0, over_5mb: 0,
      content_types: Hash.new(0), eligible_ids: [], stuck_global_ids: []
    }
    each_image(self.class.stuck_scope.order(:id).pluck(:id)) do |image|
      settings = image.settings || {}
      report[:stuck] += 1
      report[:stuck_global_ids] << image.global_id
      report[:content_types][settings['content_type'].presence || '(none)'] += 1
      report[:pending] += 1 if settings['pending']
      report[:data_uri_set] += 1 if settings['data_uri'].present?
      report[:errored_over_512kb] += 1 if settings['errored_pending_url'].present? && image.data.to_s.bytesize > Uploadable::DATA_URI_STORE_MAX_BYTES
      reason = self.class.ineligible_reason(image)
      if reason
        report[reason] += 1
      else
        report[:eligible] += 1
        report[:eligible_ids] << image.id
      end
    end
    report[:content_types] = report[:content_types].to_h
    print_survey(report)
    print_boards('boards showing stuck pictures', boards_showing(report.delete(:stuck_global_ids)))
    report
  end

  def print_survey(report)
    say("pictures with url nil: #{report[:url_nil]} (data nil: #{report[:url_nil_data_nil]}); url '': #{report[:url_blank]}")
    say("stuck (url nil, data set): #{report[:stuck]}")
    report[:content_types].sort_by { |type, count| [-count, type] }.each { |type, count| say("  #{type}: #{count}") }
    say("  pending: #{report[:pending]}, settings data_uri set: #{report[:data_uri_set]}")
    say("  errored_pending_url (left alone): #{report[:errored_pending_url]} (embedded over 512 KB: #{report[:errored_over_512kb]})")
    say("  already marked upload_failed_at (the sweep owns them): #{report[:already_marked]}")
    say("  data not a data: URI: #{report[:not_data_uri]}, data: URI that does not decode: #{report[:invalid_data_uri]}")
    say("  over 5 MB: #{report[:over_5mb]}")
    say("  eligible to mark: #{report[:eligible]}")
  end

  def print_boards(label, boards)
    library = boards.select { |board| board.key.to_s.start_with?('lingolinq/') }
    say("#{label}: #{boards.length} (lingolinq/* #{library.length}, others #{boards.length - library.length})")
    library.map(&:key).sort.each { |key| say("  #{key}") }
  end

  def mark!(ids)
    marked = 0
    each_image(ids) do |image|
      # Re-checked on the loaded record: another run or a client may have changed it since the survey.
      next if self.class.ineligible_reason(image)
      image.settings['upload_failed_at'] = 2.hours.ago.to_i
      image.settings[MARKER] = Time.now.to_i
      image.save
      marked += 1
    end
    marked
  end

  def queue!
    queued = 0
    ids = self.class.stuck_scope.order(:id).pluck(:id)
    ids.each_slice(@batch_size) do |slice|
      wait_for_slow_queue
      each_image(slice) do |image|
        next unless image.settings && image.settings[MARKER]
        queued += 1 if image.retry_upload!
      end
    end
    queued
  end

  def slow_queue_size
    Resque.size('slow')
  end

  def wait_for_slow_queue
    while (size = slow_queue_size) > SLOW_QUEUE_PAUSE_AT
      say("slow queue at #{size}, waiting #{@pause_seconds}s")
      @sleeper.call(@pause_seconds)
    end
  end

  # BoardDownstreamButtonSet.update_for rebuilds a set from the live ButtonImage rows whatever its
  # full_set_revision (it compares revisions only for the boards above, board_downstream_button_set.rb
  # step 1); it skips only when the set changed after the job was queued (last_scheduled_stamp), and
  # that newer build already read the urls. A set built for a board below another takes its buttons
  # from the set above (source_id), so the boards above are rebuilt too. Boards with no set are left
  # alone: their set is built on demand.
  def refresh!
    repaired = []
    ids = ButtonImage.where.not(url: [nil, '']).where(data: nil).where(['updated_at > ?', @refresh_since]).order(:id).pluck(:id)
    each_image(ids) do |image|
      repaired << image.global_id if image.settings && image.settings[MARKER]
    end
    boards = boards_showing(repaired)
    print_boards('boards showing repaired pictures', boards)
    board_ids = with_boards_above(boards)
    with_sets = BoardDownstreamButtonSet.where(board_id: board_ids, user_id: nil).distinct.pluck(:board_id)
    Board.where(id: with_sets).order(:id).each do |board|
      BoardDownstreamButtonSet.schedule_for(:slow, :update_for, board.global_id)
    end
    with_sets.length
  end

  def boards_showing(image_global_ids)
    wanted = {}
    image_global_ids.each { |id| wanted[id] = true }
    found = []
    return found if wanted.empty?
    Board.find_each(batch_size: BOARD_BATCH) do |board|
      found << board if board.grid_buttons.any? { |button| button && wanted[button['image_id']] }
    end
    found
  end

  def with_boards_above(boards)
    ids = boards.map(&:id)
    seen = {}
    ids.each { |id| seen[id] = true }
    frontier = boards
    while frontier.any?
      up_ids = frontier.flat_map { |board| (board.settings || {})['immediately_upstream_board_ids'] || [] }.uniq
      frontier = Board.find_all_by_global_id(up_ids).select { |board| !seen[board.id] }
      frontier.each { |board| seen[board.id] = true; ids << board.id }
    end
    ids
  end
end
