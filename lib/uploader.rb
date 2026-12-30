require 'aws-sdk-s3'
require 'accessible-books'
require 'ipaddr'
require_relative 'safe_http'

module Uploader
  S3_EXPIRATION_TIME=60*60
  CONTENT_LENGTH_RANGE=200.megabytes.to_i

  # Strip whitespace — a trailing space in .env breaks S3 (InvalidAccessKeyId on the literal key).
  # Also accept standard AWS env names for local dev convenience.
  def self.aws_access_key
    (ENV['AWS_KEY'].presence || ENV['AWS_ACCESS_KEY_ID']).to_s.strip
  end

  def self.aws_secret_key
    (ENV['AWS_SECRET'].presence || ENV['AWS_SECRET_ACCESS_KEY']).to_s.strip
  end

  def self.aws_credentials
    Aws::Credentials.new(aws_access_key, aws_secret_key)
  end

  # "Are upload credentials configured?" aws_access_key / aws_secret_key return '' when nothing is
  # set, and '' is truthy in Ruby, so a plain truthiness check never saw missing credentials.
  def self.remote_credentials?(config)
    config[:access_key].present? && config[:secret].present?
  end

  # Deleting user data is required (retention, erasure requests). When it cannot happen because S3
  # is not configured, say so at error level rather than skipping in silence. No path in the
  # message: it can identify a user's file.
  def self.log_skipped_remote_delete(method_name)
    Rails.logger.error("Uploader.#{method_name}: S3 credentials or bucket not configured; remote delete skipped")
  end

  # Raised when a remote delete cannot run because S3 is not configured, so the job fails visibly
  # (Resque failed list) instead of returning nil to a caller that has already dropped its pointer.
  class RemoteCredentialsMissing < StandardError; end

  # Pending retry rows for deletes deferred for missing credentials. 'delete_retry' carries a path
  # and an optional checksum (extra); 'delete_thumbnail_family_retry' carries a thumbnail stem and
  # "OwnerClass::owner_global_id" (extra). RemoteAction#process_action schedules retry_remote_delete.
  REMOTE_DELETE_RETRY_ACTIONS = ['delete_retry', 'delete_thumbnail_family_retry'].freeze
  REMOTE_DELETE_RETRY_DELAY = 24.hours

  # Keeps exactly one pending row per (action, path), pushed out by REMOTE_DELETE_RETRY_DELAY on
  # every attempt so an environment without credentials retries once a day, not in a loop.
  # first_requested_at keeps the original request time across retries, so the 3-month created_at
  # purge in remote_remove_batch bounds an environment that never gets credentials.
  def self.record_remote_delete_retry(action, path, extra, first_requested_at=nil)
    ra = RemoteAction.find_or_initialize_by(action: action, path: path)
    ra.extra = extra
    ra.act_at = REMOTE_DELETE_RETRY_DELAY.from_now
    ra.created_at = Time.at(first_requested_at.to_i) if first_requested_at && ra.new_record?
    ra.save!
    ra
  end

  # Whether a remote delete can run now. A blank bucket means S3 is not set up at all (local, CI):
  # log and answer false, as develop did, so nothing piles up there. A bucket without credentials
  # records a retry and raises RemoteCredentialsMissing.
  def self.remote_delete_ready?(method_name, action, path, extra)
    config = remote_upload_config
    if config[:bucket_name].blank?
      log_skipped_remote_delete(method_name)
      return false
    end
    return true if remote_credentials?(config)
    log_skipped_remote_delete(method_name)
    record_remote_delete_retry(action, path, extra)
    raise RemoteCredentialsMissing, "Uploader.#{method_name}: S3 credentials or bucket not configured; delete deferred for retry"
  end

  # Worker entry point for a deferred delete. While credentials are still missing it re-records the
  # row and returns nil (no extra failed job: the original already failed visibly). An attempt that
  # completes deletes the row RemoteAction#process_action kept; one that raises leaves it for retry.
  def self.retry_remote_delete(action, path, extra=nil, first_requested_at=nil)
    raise ArgumentError, "unknown remote delete retry action: #{action}" unless REMOTE_DELETE_RETRY_ACTIONS.include?(action)
    config = remote_upload_config
    unless remote_credentials?(config) && config[:bucket_name].present?
      log_skipped_remote_delete('retry_remote_delete')
      record_remote_delete_retry(action, path, extra, first_requested_at)
      return nil
    end
    if action == 'delete_retry'
      # Uploadable#schedule_remote_removal_if_unique (uploadable.rb:148) checked the URL was unused
      # at destroy time; a retry can run months later, after a record reuses the URL.
      in_use = remote_path_in_use?(path)
      Rails.logger.warn("Uploader.retry_remote_delete: object in use again; deferred delete dropped") if in_use
      res = in_use ? false : remote_remove(path, extra.presence)
    else
      owner_class_name, owner_global_id = extra.to_s.split('::', 2)
      res = remote_remove_thumbnail_family(path, owner_class_name, owner_global_id)
    end
    # A family removal answers false when a key delete failed (each is rescued and logged there):
    # the row stays, pushed out a day by RemoteAction#process_action, so the family is retried.
    family_incomplete = action == 'delete_thumbnail_family_retry' && res == false
    RemoteAction.where(action: action, path: path).delete_all unless family_incomplete
    res
  end

  # Exact-match lookups on the URL forms records store for an uploads-bucket key (indexed on
  # button_images.url and button_sounds.url).
  def self.remote_path_in_use?(remote_path)
    bucket = remote_upload_config[:bucket_name]
    key = remote_path.to_s.sub(/\A\//, '')
    urls = ["https://#{bucket}.s3.amazonaws.com/#{key}", "https://s3.amazonaws.com/#{bucket}/#{key}"]
    urls << "#{ENV['UPLOADS_S3_CDN']}/#{key}" if ENV['UPLOADS_S3_CDN'].present?
    [ButtonImage, ButtonSound, UserVideo].any? { |klass| klass.where(url: urls).exists? }
  end

  # A new upload to a path cancels any delete still pending for it (remote_remove_later rows and
  # deferred retries), so a late retry cannot remove the new object. remote_remove strips a leading
  # slash before recording, so both spellings are matched.
  def self.cancel_pending_remote_deletes(remote_path)
    paths = [remote_path, remote_path.to_s.sub(/\A\//, '')].uniq
    RemoteAction.where(action: ['delete', 'delete_retry'], path: paths).delete_all
  end

  def self.s3_region
    ENV['AWS_REGION'].presence || 'us-west-2'
  end

  def self.s3_client(config)
    Aws::S3::Client.new(
      region: s3_region,
      credentials: Aws::Credentials.new(config[:access_key].to_s.strip, config[:secret].to_s.strip),
      http_open_timeout: 3,
      http_read_timeout: 3
    )
  end

  def self.presigned_get_url(client, bucket, key, expires_in: S3_EXPIRATION_TIME)
    Aws::S3::Presigner.new(client: client).presigned_url(
      :get_object,
      bucket: bucket,
      key: key,
      expires_in: expires_in
    ).sub(/\Ahttp:/, 'https:')
  end
  
  def self.remote_upload(remote_path, local_path, content_type, checksum=nil)
    # NOTE: if you specify checksum, you may get back a different
    # remote path than you sent, but if checksum=nil then remote_path won't change
    if checksum
      # If something is there and it's identical, just touch and return it
      res = check_existing_upload(remote_path, checksum)
      if res[:url]
        remote_touch(remote_path)
        cancel_pending_remote_deletes(remote_path)
        return {url: res[:url], path: remote_path}
      elsif res[:mismatch]
        # If something is already there and it's not identical, change to a different url
        remote_path = remote_path.sub(/\/chksm[^\/]+/, '').sub(/.*\K\//, "/chksm#{checksum[0, 5]}/")
      end
    end
    params = remote_upload_params(remote_path, content_type)
    post_params = params[:upload_params]
    return nil unless File.exist?(local_path)
    cancel_pending_remote_deletes(remote_path)
    post_params[:file] = File.open(local_path, 'rb')

    # upload to s3 from tempfile
    res = Typhoeus.post(params[:post_url], body: post_params)
    if res.success?
      return {url: params[:upload_url] + remote_path, path: remote_path, uploaded: true}
    else
      if res.body && res.body.match(/SlowDown/)
        raise "throttled uploading to #{remote_path}"
      else
        raise res.body
      end
      return nil
    end
  end

  def self.sanitize_url(url)
    str = url.to_s
    uri = parse_http_uri(str)
    return nil unless uri
    # Only ever fetch over http(s) — reject file://, gopher://, ftp://, data:, etc.
    # (also prevents a nil-host crash on schemeless/opaque URIs below).
    return nil unless ['http', 'https'].include?(uri.scheme)
    return nil if uri.host.to_s.strip.empty?
    unless Rails.env.development?
      return nil if uri.host.match(/^127/) || uri.host.match(/localhost/) || uri.host.match(/^0/) || uri.host.to_s == uri.host.to_i.to_s
      # Block IP-literal hosts pointing at loopback / link-local / private space —
      # the SSRF targets the string checks above miss: cloud metadata
      # 169.254.169.254 (link-local), RFC1918 10.x / 172.16-31.x / 192.168.x
      # (private), ::1, fe80::, fc00::, and carrier-grade NAT 100.64/10. Only
      # applies to literal IPs; hostname DNS-to-internal and rebinding are blocked
      # at fetch time by SafeHttp (resolve + CURLOPT_RESOLVE pin).
      literal = (IPAddr.new(uri.host.sub(/^\[/, '').sub(/\]$/, '')) rescue nil)
      return nil if literal && SafeHttp.blocked_address?(literal)
    end
    # Keep any port that is not the scheme's default (80 for http, 443 for https): SafeHttp fetches and
    # pins this rebuilt url, so a dropped port would fetch a different endpoint.
    port_suffix = ""
    port_suffix = ":#{uri.port}" if uri.port != uri.default_port
    "#{uri.scheme}://#{uri.host}#{port_suffix}#{uri.path}#{uri.query && "?#{uri.query}"}"
  end

  # OpenSymbols/Mulberry URLs often include spaces (e.g. "lunch 2.svg").
  def self.parse_http_uri(str)
    URI.parse(str)
  rescue URI::InvalidURIError
    escaped = URI.escape(str) rescue nil
    return nil if escaped.blank?

    begin
      URI.parse(escaped)
    rescue URI::InvalidURIError
      nil
    end
  end

  # No live callers (each call site is commented out). Without credentials the CloudFront SDK raises
  # MissingCredentialsError, so answer "not invalidated" instead, like the S3 helpers in this file.
  def self.invalidate_cdn(remote_path)
    return false unless remote_credentials?(remote_upload_config)
    remote_path = "/" + remote_path unless remote_path.match(/^\//)
    cred = aws_credentials
    client = Aws::CloudFront::Client.new(
      region: ENV['UPLOADS_S3_CDN_REGION'],
      credentials: cred
    )
    res = true
    begin
      client.create_invalidation({
        distribution_id: ENV['UPLOADS_S3_CDN_ID'],
        invalidation_batch: {
          paths: {
            quantity: 1,
            items: [remote_path]
          },
          caller_reference: "manual:#{Time.now.to_i}"
        }
      })
    rescue Aws::CloudFront::Errors::InvalidArgument => e       
      res = false
    end
    res
  end
  
  def self.check_existing_upload(remote_path, checksum=nil)
    return {found: false} unless remote_path
    config = remote_upload_config
    return {found: false} unless remote_credentials?(config) && config[:bucket_name].present?
    key = remote_path.to_s.sub(/\A\//, '')
    begin
      client = s3_client(config)
      resp = client.head_object(bucket: config[:bucket_name], key: key)
      raw_etag = resp.etag
      etag = raw_etag.to_s.delete('"')
      return {found: true, mismatch: true} if checksum && raw_etag && checksum != etag

      exp_header = resp.expiration.to_s
      exp = ((exp_header.match(/expiry-date="([^"]+)"/) || [])[1])
      exp = Time.parse(exp) rescue nil
      if exp && exp < 48.hours.from_now
        return {found: true, expired: true}
      end
      # Use full S3 URL when CDN not set; relative URLs cause app to intercept the request
      url = if ENV['UPLOADS_S3_CDN'].present?
        "#{ENV['UPLOADS_S3_CDN']}/#{key}"
      else
        "#{config[:upload_url]}#{key}"
      end
      {found: true, url: url}
    rescue Aws::S3::Errors::NotFound, Aws::S3::Errors::NoSuchKey
      {found: false}
    rescue Aws::S3::Errors::ServiceError => e
      Rails.logger.warn("Uploader.check_existing_upload Aws::S3::Errors::ServiceError path=#{key} code=#{e.code} message=#{e.message}")
      {found: false}
    end
  end

  def self.remote_touch(path)
    config = remote_upload_config
    return false unless remote_credentials?(config) && config[:bucket_name].present?
    key = path.to_s.sub(/\A\//, '')
    bucket_name = config[:bucket_name]
    client = s3_client(config)
    client.head_object(bucket: bucket_name, key: key)
    copy_opts = {
      bucket: bucket_name,
      key: key,
      copy_source: "#{bucket_name}/#{key}",
      metadata_directive: 'COPY'
    }
    copy_opts[:acl] = 'public-read' unless ENV['UPLOADS_S3_NO_ACL'].to_s.match(/\A(1|true|yes)\z/i)
    client.copy_object(copy_opts)
    true
  rescue Aws::S3::Errors::ServiceError, StandardError
    false
  end

  # Files lib/exporter.rb writes: downloads/logs/user, downloads/logs/log and downloads/users, each
  # followed by a time, one person's or log's name, and the file name.
  def self.data_export_key?(remote_path)
    remote_path.to_s.match?(/\Adownloads\/(logs\/user|logs\/log|users)(\/[\w%.-]+){3}\z/)
  end

  # Deletes the object once wait has passed. The row uses the deferred-delete action, so
  # RemoteAction#process_action keeps it until the delete has succeeded.
  def self.remote_remove_after(path, wait)
    ra = RemoteAction.find_or_initialize_by(action: 'delete_retry', path: path)
    ra.act_at = wait.from_now
    ra.save!
    ra
  end

  def self.remote_remove_later(path, checksum)
    RemoteAction.where(path: path, action: 'delete', extra: checksum).delete_all if checksum
    RemoteAction.create(path: path, extra: checksum, act_at: 24.hours.from_now, action: 'delete')
  end

  def self.remote_remove_batch
    total = 0
    started_at = Time.now
    RemoteAction.where(['act_at < ?', started_at]).find_in_batches(batch_size: 100) do |batch|
      updated_ids = []
      puts "#{batch[0].id}..."
      batch.each do |ra|
        # kept: a row its job deletes on completion, or one whose action this build does not know
        updated_ids << ra.id unless ra.process_action == :keep
      end
      # A job scheduled above can run before this line and re-record its row with a later act_at
      # (retry_remote_delete without credentials); only rows still due are removed.
      RemoteAction.where(id: updated_ids).where(['act_at < ?', started_at]).delete_all
      total += updated_ids.length
    end
    purge_before = 3.months.ago
    report_purged_remote_delete_retries(purge_before)
    report_purged_kept_remote_actions(purge_before)
    RemoteAction.where(['created_at < ?', purge_before]).delete_all
    total
  end

  # Deferred deletes dropped by the 3-month purge are user data left in S3: report the counts (no
  # paths, they can identify a user's file) at error level and as a system AuditEvent.
  def self.report_purged_remote_delete_retries(purge_before)
    counts = RemoteAction.where(action: REMOTE_DELETE_RETRY_ACTIONS).where(['created_at < ?', purge_before]).group(:action).count
    return if counts.empty?
    Rails.logger.error("Uploader.remote_remove_batch: purging #{counts.values.sum} delete retries older than 3 months without S3 credentials: #{counts.to_json}")
    AuditEvent.log_command('system', {'type' => 'remote_delete_retries_purged', 'counts' => counts})
  end

  # Rows RemoteAction#process_action keeps until their job completes, other than delete retries.
  KEPT_REMOTE_ACTIONS = RemoteAction::KEPT_UNTIL_DONE_ACTIONS

  # A kept row still present after 3 months is work that never finished (a cleanup, a room
  # member's removal, a board-access refresh): report the counts (no paths, they identify a user, a
  # room or an organization) at error level and as a system AuditEvent before the purge drops them.
  def self.report_purged_kept_remote_actions(purge_before)
    counts = RemoteAction.where(action: KEPT_REMOTE_ACTIONS).where(['created_at < ?', purge_before]).group(:action).count
    return if counts.empty?
    Rails.logger.error("Uploader.remote_remove_batch: purging #{counts.values.sum} unfinished kept actions older than 3 months: #{counts.to_json}")
    AuditEvent.log_command('system', {'type' => 'kept_remote_actions_purged', 'counts' => counts})
  end

  # Transcoder thumbnails are <video_key>.mp4.<count>.<fmt>: five digits
  # (Elastic Transcoder leftovers, starting at 00001) or seven (MediaConvert
  # Frame Capture). jpg or png only. Two extension-like segments after the
  # media stem, where the generic remote_remove rule allows just one. Keep
  # this exception narrow: videos/ prefix, .mp4 container, 5- or 7-digit
  # counter, jpg|png, anchored start-to-end.
  def self.transcoded_thumbnail_key?(remote_path)
    !!remote_path.to_s.match(/\Avideos\/.+\/\w+-\w+\.mp4\.(?:\d{5}|\d{7})\.(jpg|png)\z/)
  end

  # A re-transcode output (transcode_family_key?): <stem>v<ts>, one or more _<global_id>-<hex>v<ts>,
  # then mp3|wav (sounds) or mp4 and its stills (videos). It has more '-' segments than the generic remote_remove rule allows; keep this
  # as narrow as the thumbnail rule above: record-shaped folder and stems, anchored start-to-end.
  def self.transcoded_output_chain_key?(remote_path)
    !!remote_path.to_s.match(/\A(?:sounds\/(?:\d\/)+\w+-\h{128}v\d+(?:_\w+-\h{128}v\d+)+\.(?:mp3|wav)|videos\/(?:\d\/)+\w+-\h{128}v\d+(?:_\w+-\h{128}v\d+)+\.mp4(?:\.(?:\d{5}|\d{7})\.(?:jpg|png))?)\z/)
  end

  def self.elastic_transcoder_thumbnail_key?(remote_path)
    transcoded_thumbnail_key?(remote_path)
  end

  # Read-only, caller-bounded prefix listing -- used by MediaObject's
  # thumbnail-family erasure sweep to discover the actual Elastic
  # Transcoder-generated objects for one record (count and format are not
  # reliably knowable ahead of time; see media_object.rb) without turning
  # remote_remove into a generic prefix-delete mechanism. Never raises: an
  # AccessDenied (ListBucket may not be granted to this app's S3 credentials
  # even though GetObject/PutObject/DeleteObject already are -- it's a
  # separate IAM permission, unverified in this environment) or any other
  # S3 error here must not propagate into Flusher's after_destroy_commit
  # sweep. Returns nil on failure, which callers must treat differently from
  # an empty array (a genuine "no objects under this prefix" result, e.g.
  # because an earlier lifecycle step already deleted them). Pages through
  # the full result set (S3 truncates at 1000 keys/page and only sets
  # is_truncated -- silently taking page one would leave later pages, and
  # therefore later real thumbnails, undiscovered and undeleted). Bounded by
  # BOTH overall_cap (total keys) and max_pages (total requests): overall_cap
  # alone doesn't backstop a response that reports is_truncated with empty
  # Contents, which would never advance keys.length and loop until S3 stops
  # sending a token -- max_pages is the actual iteration-count safety net.
  # Neither is a normal case: one record's own thumbnail family is expected
  # to be a handful of objects at most.
  def self.list_remote_keys_with_prefix(prefix, overall_cap: 1000, max_pages: 25, log_label: nil)
    # log_label replaces the prefix in log lines for a caller whose prefix identifies a record's files.
    label = log_label || "prefix=#{prefix}"
    config = remote_upload_config
    unless remote_credentials?(config) && config[:bucket_name].present?
      Rails.logger.warn("Uploader.list_remote_keys_with_prefix skipped for #{label}: S3 not configured")
      return nil
    end
    client = s3_client(config)
    keys = []
    token = nil
    pages = 0
    loop do
      resp = client.list_objects_v2(bucket: config[:bucket_name], prefix: prefix, max_keys: 1000, continuation_token: token)
      keys.concat((resp.contents || []).map(&:key))
      pages += 1
      if resp.is_truncated && !resp.next_continuation_token.present?
        Rails.logger.error("Uploader.list_remote_keys_with_prefix: S3 reported truncated with no continuation_token for #{label} -- results may be incomplete")
      end
      break unless resp.is_truncated && resp.next_continuation_token.present?
      if keys.length >= overall_cap || pages >= max_pages
        Rails.logger.error("Uploader.list_remote_keys_with_prefix hit pagination cap (keys=#{keys.length}/overall_cap=#{overall_cap}, pages=#{pages}/max_pages=#{max_pages}) for #{label} with more results remaining -- results are incomplete")
        break
      end
      token = resp.next_continuation_token
    end
    keys
  rescue StandardError => e
    # e.class/e.message is the actual diagnostic; the caller (remote_remove_thumbnail_family)
    # sees only nil and can't tell an AccessDenied from a timeout from anything
    # else, so it must not assert a specific cause on our behalf.
    Rails.logger.error("Uploader.list_remote_keys_with_prefix failed for #{label}: #{e.class}#{log_label ? '' : ": #{e.message}"}")
    nil
  end

  # Worker-invoked (via Worker.schedule from MediaObject#remove_derivative_remote_data,
  # never called synchronously from a commit callback -- listing is a network
  # call same as any delete, so it belongs in the background same as those).
  # `stem` is the record-owned thumbnail prefix (see MediaObject#thumbnail_stem);
  # everything returned under it is re-checked against the exact AWS thumbnail
  # grammar before any delete is attempted, so listing only ever informs --
  # it is never itself the safety boundary, and every matched key still goes
  # through remote_remove's own "scary delete" guard.
  # Fallback used only when listing itself fails (see below): tries a short,
  # contiguous, bounded sequence of guessed indices in both formats ETS can
  # produce, stopping as soon as an index comes back empty in both. This is
  # NOT a durable retry mechanism (no persistence, no future re-attempt,
  # single synchronous pass) -- it only widens the same best-effort guess a
  # single hardcoded key would have made, using remote_remove's existing
  # head_object precheck as the "does this exist" signal. FALLBACK_MAX_GUESS
  # bounds it so a permanently-denied ListBucket can't turn into an unbounded
  # guessing loop.
  FALLBACK_MAX_GUESS = 5

  def self.fallback_thumbnail_counts
    [
      (1..FALLBACK_MAX_GUESS).map { |n| n.to_s.rjust(5, '0') },
      (0..FALLBACK_MAX_GUESS).map { |n| n.to_s.rjust(7, '0') }
    ]
  end

  # Answers false when any key delete failed (rescued and logged below), true otherwise, and nil
  # when deletes are not set up (remote_delete_ready?).
  def self.remote_remove_thumbnail_family(stem, owner_class_name=nil, owner_global_id=nil)
    # One retry for the whole family. Without this guard the guessed fallback below would defer
    # every guessed key separately through remote_remove.
    return nil unless remote_delete_ready?('remote_remove_thumbnail_family', 'delete_thumbnail_family_retry', stem, "#{owner_class_name}::#{owner_global_id}")
    owner = "#{owner_class_name}:#{owner_global_id}"
    found = list_remote_keys_with_prefix("#{stem}.")
    if found.nil?
      # Enumeration failing (e.g. s3:ListBucket not granted -- a separate IAM
      # permission from GetObject/PutObject/DeleteObject, unverified in this
      # environment; could also be a timeout or any other S3 error, see the
      # list_remote_keys_with_prefix log line above for the actual cause)
      # must not silently drop thumbnail coverage to a single guessed key
      # when the family may hold more.
      Rails.logger.error("Uploader.remote_remove_thumbnail_family enumeration failed owner=#{owner} stem=#{stem}; falling back to a bounded guessed-sequence delete")
      deleted = 0
      failed = 0
      fallback_thumbnail_counts.each do |counts|
        counts.each do |count|
          found_this_index = false
          errored_this_index = false
          ['png', 'jpg'].each do |ext|
            key = "#{stem}.#{count}.#{ext}"
            begin
              if remote_remove(key)
                found_this_index = true
                deleted += 1
              end
            rescue StandardError => e
              # remote_remove itself already treats a confirmed-absent object
              # (head_object 404) as a clean nil return, never a raise -- so
              # anything landing here is a genuine error (permission, network,
              # throttling), not proof this index doesn't exist. Stopping on it
              # the same way as a clean "not found" would silently truncate the
              # guess sequence on a transient blip, defeating the whole point
              # of this fallback (see the enumeration-failure log line above).
              errored_this_index = true
              failed += 1
              Rails.logger.error("Uploader.remote_remove_thumbnail_family fallback delete failed owner=#{owner} stem=#{stem} key=#{key}: #{e.class}: #{e.message}")
            end
          end
          break if !found_this_index && !errored_this_index
        end
      end
      Rails.logger.info("Uploader.remote_remove_thumbnail_family fallback owner=#{owner} stem=#{stem} deleted=#{deleted} failed=#{failed}")
      return failed == 0
    end
    strict = /\A#{Regexp.escape(stem)}\.(?:\d{5}|\d{7})\.(jpg|png)\z/
    matched = found.select { |k| k.match?(strict) }
    if matched.empty?
      Rails.logger.info("Uploader.remote_remove_thumbnail_family found no matching objects owner=#{owner} stem=#{stem}")
      return true
    end
    deleted = 0
    failed = 0
    matched.each do |key|
      begin
        deleted += 1 if remote_remove(key)
      rescue StandardError => e
        failed += 1
        Rails.logger.error("Uploader.remote_remove_thumbnail_family delete failed owner=#{owner} stem=#{stem} key=#{key}: #{e.class}: #{e.message}")
      end
    end
    Rails.logger.info("Uploader.remote_remove_thumbnail_family owner=#{owner} stem=#{stem} matched=#{matched.length} deleted=#{deleted} failed=#{failed}")
    failed == 0
  end

  # A record's transcode stem: its folder (every digit of its id) plus Uploadable#file_prefix,
  # global_id + '-' + sha512 hex. Every transcode output of the record starts with it.
  TRANSCODE_FAMILY_STEM = /\A(?:sounds|videos)\/(?:\d\/)+\w+-\h{128}\z/
  # The second sweep, at least this long after the destroy, catches a job that was still running.
  TRANSCODE_SWEEP_SETTLE = 1.day

  def self.transcode_family_stem(key)
    m = key.to_s.match(/\A((?:sounds|videos)\/(?:\d\/)+\w+-\h{128})/)
    m && m[1]
  end

  # Output names MediaConvert and Elastic Transcoder give a record's jobs (lib/transcoder.rb
  # name_modifier_for): <stem>v<ts>, then for a re-transcode _<global_id>-<hex>v<ts> per round,
  # then the extension. Sounds are mp3/wav; videos are mp4 and its stills (5- or 7-digit counter).
  def self.transcode_family_key?(stem, key)
    return false unless key.start_with?(stem)
    tail = key[stem.length..-1]
    chain = 'v\d+(?:_\w+-\h{128}v\d+)*'
    if stem.start_with?('sounds/')
      tail.match?(/\A#{chain}\.(?:mp3|wav)\z/)
    else
      tail.match?(/\A#{chain}\.mp4(?:\.(?:\d{5}|\d{7})\.(?:jpg|png))?\z/)
    end
  end

  # Worker-invoked from RemoteAction#process_action for a 'transcode_family_sweep' row (written at
  # destroy by MediaObject#record_transcode_family_sweep). Lists the stem and deletes the record's
  # transcode outputs that no record still uses. Until Setting 'transcode_sweep_delete' is 'true'
  # it only counts (a dark launch: rows are kept, so turning it on later catches up). Logs carry
  # the owner's global_id and counts, never the stem or a key.
  def self.transcode_sweep_delete?
    Setting.get_cached('transcode_sweep_delete') == 'true'
  end

  def self.remote_remove_transcode_family(stem, owner=nil, requested_at=nil)
    row = RemoteAction.where(action: 'transcode_family_sweep', path: stem)
    unless stem.to_s.match?(TRANSCODE_FAMILY_STEM)
      Rails.logger.error("Uploader.remote_remove_transcode_family dropped a row with no record stem owner=#{owner}")
      row.delete_all
      return false
    end
    # A stem whose record is live again (restored with the same id and created_at) is not an orphan.
    klass_name, global_id = owner.to_s.split('::', 2)
    klass = {'ButtonSound' => ButtonSound, 'UserVideo' => UserVideo}[klass_name]
    live = klass && global_id && klass.find_by_global_id(global_id)
    if live && live.file_path + live.file_prefix == stem
      Rails.logger.error("Uploader.remote_remove_transcode_family dropped a row whose owner is live owner=#{owner}")
      row.delete_all
      return false
    end
    config = remote_upload_config
    if config[:bucket_name].blank?
      # S3 not set up at all (local, CI): nothing to sweep, as remote_delete_ready? does.
      log_skipped_remote_delete('remote_remove_transcode_family')
      row.delete_all
      return nil
    end
    # A bucket without credentials keeps the row for a later run.
    return nil unless remote_credentials?(config)
    keys = list_remote_keys_with_prefix(stem, log_label: "transcode family owner=#{owner}")
    return false if keys.nil?
    matched = keys.select { |key| transcode_family_key?(stem, key) }
    # The original upload is <stem>.<ext>, or exactly <stem> when its content type has no extension
    # (uploadable.rb:52-61); anything else under the stem is a name this code does not know.
    unmatched = keys.reject { |key| matched.include?(key) || key == stem || key[stem.length..-1].to_s.match?(/\A\.\w+\z/) }
    unless transcode_sweep_delete?
      Rails.logger.info("Uploader.remote_remove_transcode_family report-only owner=#{owner} matched=#{matched.length} unmatched=#{unmatched.length}")
      return true
    end
    deleted = 0
    in_use = 0
    failed = 0
    matched.each do |key|
      if remote_path_in_use?(key)
        in_use += 1
        next
      end
      begin
        deleted += 1 if remote_remove(key)
      rescue StandardError => e
        failed += 1
        Rails.logger.error("Uploader.remote_remove_transcode_family delete failed owner=#{owner}: #{e.class}")
      end
    end
    summary = "owner=#{owner} matched=#{matched.length} deleted=#{deleted} in_use=#{in_use} failed=#{failed} unmatched=#{unmatched.length}"
    if unmatched.any?
      Rails.logger.error("Uploader.remote_remove_transcode_family kept its row for unexpected names #{summary}")
    else
      Rails.logger.info("Uploader.remote_remove_transcode_family #{summary}")
    end
    settled = requested_at.present? && Time.at(requested_at.to_i) <= TRANSCODE_SWEEP_SETTLE.ago
    row.delete_all if failed == 0 && unmatched.empty? && settled
    failed == 0
  end

  # The bucket key an uploads-bucket address names, from either S3 form or the CDN form.
  def self.remote_key_for(url)
    remote_path = url.sub(/^https:\/\/#{ENV['UPLOADS_S3_BUCKET']}\.s3\.amazonaws\.com\//, '')
    remote_path = remote_path.sub(/^https:\/\/s3\.amazonaws\.com\/#{ENV['UPLOADS_S3_BUCKET']}\//, '')
    remote_path = remote_path.sub(/^#{ENV['UPLOADS_S3_CDN']}/, '')
    remote_path.sub(/^\//, '')
  end

  # Whether a picture, sound or video row still names the file an address names: in any form a row stores for that key
  # (remote_path_in_use?), or by exactly this address. A row can name another row's file (any uploads-bucket address is
  # accepted, Uploadable#process_url), so a file is in use if ANY of the three kinds still names it.
  def self.remote_url_in_use?(url)
    remote_path_in_use?(remote_key_for(url)) || [ButtonImage, ButtonSound, UserVideo].any? { |klass| klass.where(url: url).exists? }
  end

  # An upload key a picture, sound or video row was uploaded under (Uploadable#full_filename: the kind's folder, the
  # row id's digits as folders, then "<global id>-<sha512>", then an extension or a transcode suffix).
  MEDIA_KEY = /\A(images|sounds|videos)\/((?:\d\/)+)\d+_(\d+)(?:_\w+)?-\h{128}[^\/]*\z/
  MEDIA_KEY_CLASSES = {'images' => 'ButtonImage', 'sounds' => 'ButtonSound', 'videos' => 'UserVideo'}.freeze

  # The row a media key was uploaded for, as [class name, database id]; nil for any other key (extras/ files, other
  # folders, a key whose folder digits do not match its id).
  def self.media_key_owner(key)
    m = key.to_s.match(MEDIA_KEY)
    return nil unless m && m[2].delete('/') == m[3]
    [MEDIA_KEY_CLASSES[m[1]], m[3].to_i]
  end

  # Whether destroying a row may delete the file its address names. Called inside the destroy's transaction
  # (Uploadable#schedule_remote_removal_if_unique), where the destroyed row is already gone:
  # - only a key in a media folder (images/, sounds/, videos/), with no dot segments, escapes or control characters:
  #   anything else in the bucket (button sets and logs under extras/) is never deleted this way;
  # - never a derived `.raster.png` (made from an uploaded SVG, uploadable.rb raster_url). Nothing deletes rasters
  #   today; deleting a raster with its own upload is follow-up work, not this check;
  # - for an upload key (media_key_owner), only when the row that uploaded it no longer exists;
  # - and only when no picture, sound or video row still names it (remote_url_in_use?).
  def self.removable_by_destroyed_row?(url)
    key = remote_key_for(url)
    return false unless key.match?(/\A(images|sounds|videos)\//)
    return false if key.split('/').any? { |seg| seg == '.' || seg == '..' } || key.match?(/[%[:cntrl:]]/) # no key the app writes has these
    return false if key.match?(/\.raster\.png\z/i)
    owner = media_key_owner(key)
    return false if owner && owner[0].constantize.where(id: owner[1]).exists?
    !remote_url_in_use?(url)
  end

  def self.remote_remove(url, checksum=nil)
    remote_path = remote_key_for(url)
    unless remote_path.match(/\w+\/.+\/\w+-\w+(\.\w+)?$/) || remote_path.match(/^extras/) || transcoded_thumbnail_key?(remote_path) || transcoded_output_chain_key?(remote_path) || data_export_key?(remote_path)
      raise "scary delete, not a path I'm comfortable deleting: #{remote_path}"
    end

    # Most callers have already dropped their pointer to this object (uploadable.rb:140,
    # media_object.rb:179, extra_data.rb:301-305), so a retry is recorded before the job fails.
    # board_downstream_button_set.rb:415 drops its remote_paths entry only after this returns,
    # so a raise keeps that pointer as well.
    return nil unless remote_delete_ready?('remote_remove', 'delete_retry', remote_path, checksum)
    config = remote_upload_config

    do_remove = true
    if checksum
      check = check_existing_upload(remote_path, checksum)
      if check && (!check[:found] || check[:mismatch])
        do_remove = false
      end
    end
    if do_remove
      client = s3_client(config)
      begin
        client.head_object(bucket: config[:bucket_name], key: remote_path)
      rescue Aws::S3::Errors::NotFound, Aws::S3::Errors::NoSuchKey
        return nil
      end
      client.delete_object(bucket: config[:bucket_name], key: remote_path)
      true
    else
      return false
    end
  end
  
  def self.fronted_url(url)
    return nil unless url
    maps = [[ENV['UPLOADS_S3_BUCKET'], ENV['UPLOADS_S3_CDN']], [ENV['OPENSYMBOLS_S3_BUCKET'], ENV['OPENSYMBOLS_S3_CDN']]]
    maps.each do |bucket, cdn|
      if bucket && url.match(/^https:\/\/#{bucket}\.s3\.amazonaws\.com\//) && cdn
        url = url.sub(/^https:\/\/#{bucket}\.s3\.amazonaws\.com\//, cdn + "/")
      elsif bucket && url.match(/^https:\/\/s3\.amazonaws\.com\/#{bucket}\//) && cdn
        url= url.sub(/^https:\/\/s3\.amazonaws\.com\/#{bucket}\//, cdn + "/")
      end
    end
    url
  end
  
  # The bucket-to-CDN prefixes fronted_url applies, as [from, to] pairs, for clients that
  # must rewrite addresses fronted_url never saw (stored button-set files). Same ENV pairs and
  # both address forms as fronted_url; a bucket without a CDN is left out.
  def self.fronted_url_map
    maps = [[ENV['UPLOADS_S3_BUCKET'], ENV['UPLOADS_S3_CDN']], [ENV['OPENSYMBOLS_S3_BUCKET'], ENV['OPENSYMBOLS_S3_CDN']]]
    res = []
    maps.each do |bucket, cdn|
      next unless bucket.present? && cdn.present?
      res << ["https://#{bucket}.s3.amazonaws.com/", cdn + "/"]
      res << ["https://s3.amazonaws.com/#{bucket}/", cdn + "/"]
    end
    res
  end

  def self.signed_download_url(url)
    remote_path = url.sub(/^https:\/\/#{ENV['STATIC_S3_BUCKET']}\.s3\.amazonaws\.com\//, '')
    remote_path = remote_path.sub(/^https:\/\/s3\.amazonaws\.com\/#{ENV['STATIC_S3_BUCKET']}\//, '')

    config = remote_upload_config
    return nil unless remote_credentials?(config) && config[:static_bucket_name].present?
    bucket_name = config[:static_bucket_name]
    client = s3_client(config)
    client.head_object(bucket: bucket_name, key: remote_path)
    presigned_get_url(client, bucket_name, remote_path)
  rescue Aws::S3::Errors::NotFound, Aws::S3::Errors::NoSuchKey, Aws::S3::Errors::ServiceError
    nil
  end

  # Presigned URL for uploads bucket (board downloads, etc). Works even when bucket blocks public access.
  def self.presigned_url_for_uploads(url_or_path)
    remote_path = url_or_path.to_s
    remote_path = remote_path.sub(/^https:\/\/#{ENV['UPLOADS_S3_BUCKET']}\.s3\.amazonaws\.com\//, '')
    remote_path = remote_path.sub(/^https:\/\/s3\.amazonaws\.com\/#{ENV['UPLOADS_S3_BUCKET']}\//, '')
    remote_path = remote_path.sub(/^https?:\/\/[^\/]+\//, '') if remote_path.match?(/^https?:\/\//)
    remote_path = remote_path[1..-1] if remote_path.start_with?('/')

    config = remote_upload_config
    return nil unless remote_credentials?(config) && config[:bucket_name].present?
    bucket_name = config[:bucket_name]
    client = s3_client(config)
    client.head_object(bucket: bucket_name, key: remote_path)
    presigned_get_url(client, bucket_name, remote_path)
  rescue Aws::S3::Errors::NotFound, Aws::S3::Errors::NoSuchKey, Aws::S3::Errors::ServiceError
    nil
  end

  # Rewrites an uploads-bucket URL to a presigned GET for server-internal HTTP
  # fetches (extra_data reassembly, OBF export image embedding). The bucket
  # blocks all public access, so an unsigned GET on the raw URL 403s. Unlike
  # presigned_url_for_uploads there is no head_object existence check (the
  # caller already tolerates fetch failure), and any non-bucket URL (CDN,
  # external, data:) passes through untouched.
  def self.signed_internal_url(url)
    remote_path = nil
    bucket = ENV['UPLOADS_S3_BUCKET']
    if bucket.present? && url.present?
      bucket_re = Regexp.escape(bucket)
      if url.match(/^https:\/\/#{bucket_re}\.s3\.amazonaws\.com\//)
        remote_path = url.sub(/^https:\/\/#{bucket_re}\.s3\.amazonaws\.com\//, '')
      elsif url.match(/^https:\/\/s3\.amazonaws\.com\/#{bucket_re}\//)
        remote_path = url.sub(/^https:\/\/s3\.amazonaws\.com\/#{bucket_re}\//, '')
      end
    end
    # Unlike presigned_url_for_uploads, a leading slash is deliberately KEPT:
    # legacy extra_data version-0 paths start with '/' (extra_data_remote_paths
    # prepends it), the object was uploaded under that literal key, and the old
    # unsigned double-slash URL resolved to the same slash-prefixed key.
    return url unless remote_path.present?

    config = remote_upload_config
    return url unless remote_credentials?(config)
    presigned_get_url(s3_client(config), bucket, remote_path)
  rescue StandardError
    # Graceful pass-through by design: callers (assert_extra_data, OBF
    # save_image) tolerate a failed fetch but have no rescue around URL
    # construction, so signing must never raise into them.
    url
  end

  # SigV4-signed browser POST policy (via Aws::S3::PresignedPost). A hand-signed
  # SigV2 policy (AWSAccessKeyId + HMAC-SHA1) can't satisfy buckets that require
  # SSE-KMS ("Requests specifying Server Side Encryption with AWS KMS managed
  # keys require AWS Signature Version 4") -- see LL-705b10bcd7.
  # Stored on a write that is its key's final copy (a picture's, see Uploadable#remote_upload_params),
  # so browsers and the CDN keep it for a year without asking again. S3 keeps it with the object: an
  # object written with it must never be rewritten in place, or devices keep the old bytes for a year.
  IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable'

  def self.remote_upload_params(remote_path, content_type, max_bytes: CONTENT_LENGTH_RANGE, private_upload: false, immutable: false)
    config = remote_upload_config
    use_acl = !private_upload && !ENV['UPLOADS_S3_NO_ACL'].to_s.match(/\A(1|true|yes)\z/i)

    post_options = {
      key: remote_path,
      content_type: content_type,
      content_length_range: 1..max_bytes,
      success_action_status: '200',
      signature_expiration: S3_EXPIRATION_TIME.seconds.from_now
    }
    post_options[:acl] = 'public-read' if use_acl
    post_options[:cache_control] = IMMUTABLE_CACHE_CONTROL if immutable
    # TODO: for pdfs, post_options[:content_disposition] = 'inline'

    post = Aws::S3::PresignedPost.new(
      Aws::Credentials.new(config[:access_key], config[:secret]),
      s3_region,
      config[:bucket_name],
      post_options
    )

    {
      # upload_url stays the static global-style endpoint (unchanged from the old
      # SigV2 shape): every consumer that builds/matches a final object URL by
      # concatenating upload_url + key (Uploader.remote_upload, uploadable.rb,
      # media_object.rb, button_sound.rb, the *_controller.rb upload_success
      # actions) -- and every helper that pattern-matches a stored self.url
      # against it (valid_import_bundle_url?, removable_remote_url?, fronted_url,
      # remote_remove) -- expects this exact global form, not a regional one.
      # post_url is the actual SigV4 POST target: it MUST be the bucket's real
      # regional endpoint, since the presigned policy's credential scope is
      # bound to that region. Deliberately NOT relying on the global endpoint's
      # cross-region 307 redirect for this (AWS's own guidance: many HTTP
      # clients handle non-GET redirects incorrectly, and regions launched
      # after 2019-03-20 get a hard 400 instead of a redirect at all).
      # Known limitation: a browser tab with the frontend already loaded before
      # this field was introduced will still POST to upload_url (global) with a
      # region-bound signature, which can fail during the deploy window. Not
      # fixed here: zero real users on any environment as of this writing
      # (staging-only pre-MVP), and the failure is self-healing on next page
      # load. Revisit before real users land on a rolling-deploy environment.
      :upload_url => config[:upload_url],
      :post_url => "#{post.url}/",
      :upload_params => post.fields
    }
  end

  # remote_upload_params signs a form even with empty credentials or bucket (Aws::S3::PresignedPost
  # does not check), and the browser upload then 403s. Callers that hand the form to a client go
  # through client_upload_params; URL-only callers (button_sound.rb:138, media_object.rb:62) and
  # server-side posts keep calling remote_upload_params.
  def self.client_uploads_configured?
    config = remote_upload_config
    remote_credentials?(config) && config[:bucket_name].present?
  end

  def self.ensure_client_uploads_configured!
    raise RemoteCredentialsMissing, 'S3 credentials or bucket not configured; upload form not issued' unless client_uploads_configured?
  end

  # Every deployed surface runs RAILS_ENV=production. One without S3 (the migrate Jobs) used to
  # finish a library import with each picture embedded in the database, because
  # Uploadable#upload_to_remote falls back to the data URI when the post fails
  # (lingolinq_mobile#3). Imports call this before creating anything; upload_to_remote calls it
  # as a backstop. Development and test keep the fallback.
  def self.ensure_deployed_uploads_configured!
    return unless Rails.env.production?
    raise RemoteCredentialsMissing, 'S3 credentials or bucket not configured; server-side uploads and imports must run where S3 is (the scheduler Job pattern)' unless client_uploads_configured?
  end

  def self.client_upload_params(remote_path, content_type, **opts)
    ensure_client_uploads_configured!
    remote_upload_params(remote_path, content_type, **opts)
  end

  def self.remote_upload_config
    @remote_upload_config ||= {
      :upload_url => "https://#{ENV['UPLOADS_S3_BUCKET'].to_s.strip}.s3.amazonaws.com/",
      :access_key => aws_access_key,
      :secret => aws_secret_key,
      :bucket_name => ENV['UPLOADS_S3_BUCKET'].to_s.strip,
      :static_bucket_name => ENV['STATIC_S3_BUCKET'].to_s.strip
    }
  end

  def self.remote_upload_exists?(url_or_path)
    remote_path = url_or_path.to_s
    remote_path = remote_path.sub(/^https:\/\/#{ENV['UPLOADS_S3_BUCKET']}\.s3\.amazonaws\.com\//, '')
    remote_path = remote_path.sub(/^https:\/\/s3\.amazonaws\.com\/#{ENV['UPLOADS_S3_BUCKET']}\//, '')
    remote_path = remote_path.sub(/^https?:\/\/[^\/]+\//, '') if remote_path.match?(/^https?:\/\//)
    remote_path = remote_path[1..-1] if remote_path.start_with?('/')

    config = remote_upload_config
    return false unless remote_credentials?(config) && config[:bucket_name].present?

    client = s3_client(config)
    client.head_object(bucket: config[:bucket_name], key: remote_path)
    true
  rescue Aws::S3::Errors::NotFound, Aws::S3::Errors::NoSuchKey, Aws::S3::Errors::ServiceError
    false
  end

  def self.remote_remove_upload_path(path)
    remote_path = path.to_s.sub(/\A\//, '')
    raise "scary delete, not a beta feedback recording path: #{remote_path}" unless remote_path.match(/\Abeta_feedback_recordings\/\d{4}\/\d{2}\/\d{2}\/[\w\-]+\.(webm|mp4)\z/)

    config = remote_upload_config
    unless remote_credentials?(config) && config[:bucket_name].present?
      log_skipped_remote_delete('remote_remove_upload_path')
      return nil
    end

    client = s3_client(config)
    client.delete_object(bucket: config[:bucket_name], key: remote_path)
    true
  end
  
  def self.remote_zip(url, &block)
    result = []
    Progress.update_current_progress(0.1, :downloading_file)
    # Private uploads bucket: unsigned GET 403s; sign before fetch (see
    # Converters::Utils.remote_to_boards / signed_internal_url).
    fetch_url = signed_internal_url(url).presence || url
    response = SafeHttp.get(fetch_url)
    raise "failed to download zip (#{response.code})" unless response.success?
    Progress.update_current_progress(0.2, :processing_file)
    file = Tempfile.new('stash')
    file.binmode
    file.write response.body
    file.close
    ImportLimits.during_import do
      OBF::Utils.load_zip(file.path) do |zipper|
        Progress.as_percent(0.2, 1.0) do
          block.call(zipper)
        end
      end
    end
    file.unlink
  end
  
  def self.generate_zip(urls, filename)
    Progress.update_current_progress(0.2, :checking_files)
    path = OBF::Utils.temp_path("stash")

    content_type = 'application/zip'
    
    hash = Digest::MD5.hexdigest(urls.to_json)
    key = GoSecure.sha512(hash, 'url_list')
    remote_path = "downloads/#{key}/#{filename}"
    url = Uploader.check_existing_upload(remote_path)[:url]
    return url if url
    Progress.update_current_progress(0.3, :zipping_files)
    
    Progress.as_percent(0.3, 0.8) do
      OBF::Utils.build_zip(path) do |zipper|
        urls.each_with_index do |ref, idx|
          if ref['url']
            # download the file; uploads-bucket URLs must be signed (the bucket
            # blocks public reads). The cache key above stays on the raw URLs.
            fetch = OBF::Utils.get_url(signed_internal_url(ref['url']))
            # get_url returns data: nil when the GET fails; failing the export
            # beats a zip holding an empty recording. No name or URL in the
            # message: Progress stores it where the user can read it.
            raise "A recording file could not be downloaded" if fetch.nil? || fetch['data'].nil?
            url_filename = ref['name']
            # add it to the zip
            zipper.add(url_filename, fetch['data'])
          elsif ref['data']
            zipper.add(ref['name'], ref['data'])
          end
          Progress.update_current_progress(idx.to_f / urls.length.to_f)
        end
      end
    end
    Progress.update_current_progress(0.9, :uploading_file)
    url = (Uploader.remote_upload(remote_path, path, content_type) || {})[:url]
    raise "File not uploaded" unless url
    return url
  ensure
    File.unlink(path) if path && File.exist?(path)
  end
  
  def self.valid_remote_url?(url)
    res = self.removable_remote_url?(url)
    # don't re-download files that have already been downloaded
    res ||= url.match(/^https:\/\/#{ENV['OPENSYMBOLS_S3_BUCKET']}\.s3\.amazonaws\.com\//) if ENV['OPENSYMBOLS_S3_BUCKET']
    res ||= url.match(/^https:\/\/s3\.amazonaws\.com\/#{ENV['OPENSYMBOLS_S3_BUCKET']}\//) if ENV['OPENSYMBOLS_S3_BUCKET']
    res ||= url.match(/^#{ENV['OPENSYMBOLS_S3_CDN']}\//) if ENV['OPENSYMBOLS_S3_CDN']
    res ||= protected_remote_url?(url)
    !!res
  end
  
  def self.protected_remote_url?(url)
    !!(url && url.match(/\/api\/v\d+\/users\/.+\/protected_image/))
  end
  
  def self.removable_remote_url?(url)
    res = url.match(/^https:\/\/#{ENV['UPLOADS_S3_BUCKET']}\.s3\.amazonaws\.com\//)
    res ||= url.match(/^https:\/\/s3\.amazonaws\.com\/#{ENV['UPLOADS_S3_BUCKET']}\//)
    !!res
  end

  # The key a URL names in the uploads bucket (or its CDN), with the host stripped. A URL on any other
  # host comes back unchanged, so it cannot match an `imports/...` key pattern.
  def self.uploads_remote_path(url)
    path = url.to_s
    if ENV['UPLOADS_S3_BUCKET'].present?
      bucket = Regexp.escape(ENV['UPLOADS_S3_BUCKET'].to_s.strip)
      path = path.sub(%r{\Ahttps://#{bucket}\.s3\.amazonaws\.com/}, '')
      path = path.sub(%r{\Ahttps://s3\.amazonaws\.com/#{bucket}/}, '')
    end
    if ENV['UPLOADS_S3_CDN'].present?
      cdn = Regexp.escape(ENV['UPLOADS_S3_CDN'].to_s.sub(%r{/+\z}, ''))
      path = path.sub(%r{\A#{cdn}/}, '')
    end
    path.sub(%r{\A/+}, '')
  end

  # Remote path for a JSON bundle the user uploaded via from_json_bundle presign
  # (imports/boards/{global_id}/bundle-*.json), or nil if the URL is not allowed.
  def self.import_bundle_remote_path(user_global_id, url)
    return nil if user_global_id.blank? || url.blank?

    path = uploads_remote_path(url)
    gid = Regexp.escape(user_global_id.to_s)
    return path if path.match?(%r{\Aimports/boards/#{gid}/bundle-[\w-]+\.json\z}i)

    nil
  end

  def self.valid_import_bundle_url?(url, user_global_id)
    return false unless url.to_s.start_with?('https://')

    import_bundle_remote_path(user_global_id, url).present?
  end

  # The upload keys Api::BoardsController#import, Api::SoundsController#import and
  # Api::LogsController#import hand out when called without a url
  # (imports/{boards,sounds,logs}/{global_id}/upload-{nonce}.{ext}).
  IMPORT_UPLOAD_EXTENSIONS = { boards: 'obf|obz', sounds: 'zip', logs: 'txt' }.freeze

  # True only for an https URL naming this user's own board, sound or log import upload.
  def self.valid_import_upload_url?(url, user_global_id, kind)
    exts = IMPORT_UPLOAD_EXTENSIONS[kind]
    return false unless exts && user_global_id.present? && url.to_s.start_with?('https://')

    gid = Regexp.escape(user_global_id.to_s)
    uploads_remote_path(url).match?(%r{\Aimports/#{kind}/#{gid}/upload-[\w-]+\.(?:#{exts})\z}i)
  end
  
  def self.lessonpix_credentials(opts)
    return nil unless ENV['LESSONPIX_PID'] && ENV['LESSONPIX_SECRET']
    username = nil
    password_md5 = nil
    if opts.is_a?(User) && opts.subscription_hash['extras_enabled'] && ENV['LESSONPIX_USER'] && ENV['LESSONPIX_MD5']
      username = ENV['LESSONPIX_USER']
      password_md5 = ENV['LESSONPIX_MD5']
    elsif opts.is_a?(User)
      template = UserIntegration.find_by(template: true, integration_key: 'lessonpix')
      ui = template && UserIntegration.find_by(user: opts, template_integration: template)
      return nil unless ui && ui.settings && ui.settings['user_settings'] && ui.settings['user_settings']['username']
      username = ui.settings['user_settings']['username']['value']
      password_md5 = GoSecure.decrypt(ui.settings['user_settings']['password']['value_crypt'], ui.settings['user_settings']['password']['salt'], 'integration_password')
    elsif opts.is_a?(UserIntegration)
      username = opts.settings['user_settings']['username']['value']
      password_md5 = GoSecure.decrypt(opts.settings['user_settings']['password']['value_crypt'], opts.settings['user_settings']['password']['salt'], 'integration_password')
    elsif opts.is_a?(Hash)
      username = opts['username']
      password_md5 = Digest::MD5.hexdigest((opts['password'] || '').downcase)
    else
      return nil
    end
    {
      'pid' => ENV['LESSONPIX_PID'],
      'username' => username,
      'token' => Digest::MD5.hexdigest(password_md5 + ENV['LESSONPIX_SECRET'])
    }
  end
  
  def self.found_image_url(image_id, library, user)
    if library == 'lessonpix'
      cred = lessonpix_credentials(user)
      return nil unless cred
      url = "https://lessonpix.com/apiGetImage.php?pid=#{cred['pid']}&username=#{cred['username']}&token=#{cred['token']}&image_id=#{image_id}&h=300&w=300&fmt=png"
    else
      return nil
    end
  end
  
  def self.fallback_image_url(image_id, library)
    if library == 'lessonpix'
      return "https://lessonpix.com/drawings/#{image_id}/100x100/#{image_id}.png"
    else
      return nil
    end
  end

  def self.default_images(library, words, locale, user, find_missing=true, cache_forever=false)
    cache = library.instance_variable_get('@library_cache')
    cache ||= LibraryCache.find_or_create_by(library: library, locale: locale)
    library.instance_variable_set('@library_cache', cache)
    found_words = {}
    found_words = cache.find_words(words, user) if cache && (!user || !user.subscription_hash['skip_cache'])
    if ['noun-project', 'sclera', 'arasaac', 'mulberry', 'tawasol', 'twemoji', 'opensymbols', 'pcs', 'symbolstix'].include?(library)
      list = words - found_words.keys
      transport_words = []

      # Use OpenSymbols v2 API if OPENSYMBOLS_SECRET is configured
      if ENV['OPENSYMBOLS_SECRET'].present?
        require 'open_symbols' unless defined?(OpenSymbols)
        
        protected_source = nil
        if library == 'pcs' && user && user.subscription_hash['extras_enabled']
          protected_source = 'pcs'
        elsif library == 'symbolstix' && user && user.subscription_hash['extras_enabled']
          protected_source = 'symbolstix'
        end
        
        # opensymbols (and tawasol) have no bulk defaults endpoint;
        # OpenSymbols.defaults_result parallelizes those per-word searches.
        lookup = OpenSymbols.defaults_result(library, list, locale)
        results = lookup[:results] || {}
        transport_words = (lookup[:errors] || {}).keys
      else
        # Fallback to v1 API with OPENSYMBOLS_TOKEN
        token = ENV['OPENSYMBOLS_TOKEN']
        protected_source = nil
        if library == 'pcs' && user && user.subscription_hash['extras_enabled']
          token += ":pcs"
          protected_source = 'pcs'
        elsif library == 'symbolstix' && user && user.subscription_hash['extras_enabled']
          token += ":symbolstix"
          protected_source = 'symbolstix'
        end
        url = "https://www.opensymbols.org/api/v2/repositories/#{library}/defaults"
        res = Typhoeus.post(url, body: {
          words: list,
          allow_search: find_missing,
          locale: locale,
          search_token: token
        }.to_json, headers: { 'Accept-Encoding' => 'application/json', 'Content-Type' => 'application/json' }, timeout: 10)
        results = {}
        results = JSON.parse(res.body) unless res.code >= 400
      end
      hash = {}
      found_words.each do |word, h|
        hash[word] = h if !h['missing']
        hash['_missing'] ||= []
        hash['_missing'] << word if h['missing']
      end
      results.each do |word, result|
        if result['extension']
          type = MIME::Types.type_for(result['extension'])[0]
          result['content_type'] = type.content_type
        end
      end
      results.each do |word, obj|
        obj['protected'] = !!protected_source
        obj['public'] = true
        obj['protected_source'] = protected_source
        obj['default'] = true
        image_id = cache.add_word(word, obj, cache_forever)
        next unless words.include?(word)
        hash[word] = {
          'url' => obj['image_url'],
          'image_url' => obj['image_url'],
          'thumbnail_url' => obj['image_url'],
          'content_type' => obj['content_type'],
          'width' => obj['width'],
          'height' => obj['height'],
          'external_id' => obj['id'],
          'lingolinq_image_id' => image_id,
          'public' => true,
          'protected' => !!protected_source,
          'protected_source' => protected_source,
          'license' => {
            'type' => obj['license'],
            'copyright_notice_url' => obj['license_url'],
            'source_url' => obj['source_url'],
            'author_name' => obj['author'],
            'author_url' => obj['author_url'],
            'uneditable' => true
          }
        }        
      end
      hash['_transport'] = transport_words if transport_words.any?
      cache.save_if_added
      return hash
    elsif found_words
      res = {}
      found_words.each do |word, hash|
        res[word] = hash if !hash['missing']
      end
      return res
    end
    {}
  end
  
  # Why the last find_images call on this thread came back empty: :throttled, :timeout, :http or
  # :auth when the symbol service failed, nil otherwise. find_images still returns a plain list, so
  # its many callers are unchanged; Api::SearchController#symbols reads this to tell an outage from
  # a word with no symbol (#1399 section 2C).
  def self.last_find_images_error
    Thread.current[:uploader_find_images_error]
  end

  def self.clear_find_images_error
    Thread.current[:uploader_find_images_error] = nil
  end

  def self.find_images(keyword, library, locale, user, alt_user=nil, batch=false, cache_forever=false)
    clear_find_images_error
    return false if (keyword || '').strip.blank? || (library || '').strip.blank?
    list = nil
    transport_error = nil
    if library == 'ss'
      return false
    elsif library == 'lessonpix'
      cred = lessonpix_credentials(user)
      valid = true
      valid = false unless cred
      results = nil
      if cred
        url = "https://lessonpix.com/apiKWSearch.php?pid=#{cred['pid']}&username=#{cred['username']}&token=#{cred['token']}&word=#{CGI.escape(keyword)}&fmt=json&allstyles=n&limit=30"
        req = Typhoeus.get(url, timeout: 5, followlocation: true)
        valid = true
        valid = false if req.body && (req.body.match(/Token Mismatch/) || req.body.match(/Unkonwn User/) || req.body.match(/Unknown User/))
        results = JSON.parse(req.body) rescue nil
        valid = false if !results
      end
      if !valid
        if alt_user && alt_user != user
          return find_images(keyword, library, locale, alt_user, nil, batch, cache_forever)
        else
          return false
        end
      end
      list = []
      results.each do |obj|
        next if !obj || obj['iscategory'] == 't'
        list << {
          'url' => "#{JsonApi::Json.current_host}/api/v1/users/#{user.global_id}/protected_image/lessonpix/#{obj['image_id']}",
          'thumbnail_url' => self.fallback_image_url(obj['image_id'], 'lessonpix'),
          'content_type' => 'image/png',
          'name' => obj['title'],
          'width' => 300,
          'height' => 300,
          'external_id' => obj['image_id'],
          'public' => false,
          'protected' => true,
          'protected_source' => 'lessonpix',
          'license' => {
            'type' => 'private',
            'source_url' => "https://lessonpix.com/pictures/#{obj['image_id']}/#{CGI.escape(obj['title'] || '')}",
            'author_name' => 'LessonPix',
            'author_url' => 'https://lessonpix.com',
            'uneditable' => true,
            'copyright_notice_url' => 'https://lessonpix.com/articles/11/28/LessonPix+Terms+and+Conditions'
          }          
        }
      end
      if list.length > 0
        Worker.schedule_for(batch ? :whenever : :slow, ButtonImage, :perform_action, {
          'method' => 'assert_cached_copies',
          'arguments' => [list.map{|r| r['url'] }]
        })
      end
    elsif ['pixabay_vectors', 'pixabay_photos'].include?(library)
      type = library.match(/vector/) ? 'vector' : 'photo'
      key = ENV['PIXABAY_KEY']
      return false unless key
      url = "https://pixabay.com/api/?key=#{key}&q=#{CGI.escape(keyword)}&image_type=#{type}&per_page=30&safesearch=true"
      req = Typhoeus.get(url, timeout: 5)
      results = JSON.parse(req.body) rescue nil
      return [] unless results && results['hits']
      list = []
      results['hits'].each do |obj|
        ext = obj['webformatURL'].split(/\./)[-1]
        type = MIME::Types.type_for(ext)[0]
        list << {
          'url' => obj['webformatURL'],
          'thumbnail_url' => obj['previewURL'] || obj['webformatURL'],
          'content_type' => (type && type.content_type) || 'image/jpeg',
          'width' => obj['webformatWidth'],
          'height' => obj['webformatHeight'],
          'external_id' => obj['id'],
          'public' => true,
          'license' => {
            'type' => 'public_domain',
            'copyright_notice_url' => 'https://creativecommons.org/publicdomain/zero/1.0/',
            'source_url' => obj['pageURL'],
            'author_name' => 'unknown',
            'author_url' => 'https://creativecommons.org/publicdomain/zero/1.0/',
            'uneditable' => true
          }          
        }
      end
    elsif ['giphy_asl', 'giphy'].include?(library)
      str = keyword
      lang = 'en'
      rating = 'pg'
      if library == 'giphy_asl'
        str = "#asl #{keyword}" 
        rating = 'pg13'
      else
      end
      key = ENV['GIPHY_KEY']
      list = []
      # Every step here is guarded because none of them are guaranteed. An unset
      # GIPHY_KEY is the commonest case -- it is absent from .env.example, so a
      # fresh checkout has none and every GIF search fails -- but a rate limit, an
      # outage or an HTML error page produce the same shape: a response with no
      # `data` array. `results['data'].each` on that raised NoMethodError and
      # surfaced to the client as a 500, which the GIF modal renders as
      # "Error loading results", indistinguishable from a genuine search failure.
      # Degrade to an empty result set and log the reason instead.
      data = nil
      if key.blank?
        Rails.logger.warn('giphy search skipped: GIPHY_KEY is not configured')
      else
        res = Typhoeus.get("https://api.giphy.com/v1/gifs/search?q=#{CGI.escape(str)}&api_key=#{key}&lang=#{lang}&rating=#{rating}", timeout: 5)
        results = JSON.parse(res.body) rescue nil
        data = results && results['data']
        if !data.is_a?(Array)
          # Deliberately logs the response, never the request URL or `key` -- the
          # key is a credential and the URL embeds it.
          Rails.logger.warn("giphy search failed: code=#{res.respond_to?(:code) ? res.code : 'none'} body=#{res.body.to_s[0, 120]}")
          data = nil
        end
      end
      (data || []).each do |result|
        if library == 'giphy' || (result['slug'].match(/signwithrobert/) || result['slug'].match(/asl/))
          list << {
            'url' => (result['images']['original']['url'] || '').sub(/^http:/, 'https:'),
            'thumbnail_url' => (result['images']['downsized_still']['url'] || '').sub(/^http:/, 'https:'),
            'content_type' => 'image/gif',
            'width' => result['images']['original']['width'].to_i,
            'height' => result['images']['original']['height'].to_i,
            'public' => false,
            'license' => {
              'type' => 'private',
              'copyright_notice_url' => 'https://giphy.com/terms',
              'source_url' => result['url'],
              'author_name' => result['username'],
              'author_url' => result['user'] && result['user']['profile_url'],
              'uneditable' => true
            }
          }
        end
      end
    elsif ['noun-project', 'sclera', 'arasaac', 'mulberry', 'tawasol', 'twemoji', 'opensymbols', 'pcs', 'symbolstix'].include?(library)
      # Use OpenSymbols v2 API if OPENSYMBOLS_SECRET is configured
      # Otherwise fall back to v1 API with OPENSYMBOLS_TOKEN
      if ENV['OPENSYMBOLS_SECRET'].present?
        # Determine protected source for premium libraries
        protected_source = nil
        if library == 'pcs' && user && user.subscription_hash['extras_enabled']
          protected_source = 'pcs'
        elsif library == 'symbolstix' && user && user.subscription_hash['extras_enabled']
          protected_source = 'symbolstix'
        end
        
        # Use the new OpenSymbols v2 API module
        require 'open_symbols' unless defined?(OpenSymbols)
        lookup = OpenSymbols.find_images_result(keyword, library, locale, protected_source: protected_source)
        list = lookup[:results]
        transport_error = lookup[:error] unless lookup[:ok]
      else
        # Fall back to v1 API (legacy)
        str = keyword.to_s
        if library == 'tawasol'
          str += " favor:#{library}"
        elsif library != 'opensymbols'
          str += " repo:#{library}"
        end
        token = ENV['OPENSYMBOLS_TOKEN']
        protected_source = nil
        if library == 'pcs' && user && user.subscription_hash['extras_enabled']
          token += ":pcs"
          protected_source = 'pcs'
        elsif library == 'symbolstix' && user && user.subscription_hash['extras_enabled']
          token += ":symbolstix"
          protected_source = 'symbolstix'
        end
        res = Typhoeus.get("https://www.opensymbols.org/api/v1/symbols/search?q=#{CGI.escape(str)}&search_token=#{token}", timeout: 5)
        transport_error = classify_opensymbols_transport(res)
        results = []
        if !transport_error
          begin
            results = JSON.parse(res.body)
          rescue JSON::ParserError, TypeError
            transport_error = :http
            results = []
          end
        end
        results.each do |result|
          next unless result.is_a?(Hash)
          if result['extension']
            type = MIME::Types.type_for(result['extension'])[0]
            result['content_type'] = type.content_type
          end
        end
        list = []
        results.each do |obj|
          list << {
            'url' => obj['image_url'],
            'thumbnail_url' => obj['image_url'],
            'content_type' => obj['content_type'],
            'width' => obj['width'],
            'height' => obj['height'],
            'external_id' => obj['id'],
            'public' => true,
            'protected' => !!protected_source,
            'protected_source' => protected_source,
            'license' => {
              'type' => obj['license'],
              'copyright_notice_url' => obj['license_url'],
              'source_url' => obj['source_url'],
              'author_name' => obj['author'],
              'author_url' => obj['author_url'],
              'uneditable' => true
            }
          }        
        end
      end
    end
    Thread.current[:uploader_find_images_error] = transport_error if transport_error && !(list && list[0])
    cache = library.instance_variable_get('@library_cache')
    # puts " GETTING NEW CACHE find" if !cache
    cache ||= LibraryCache.find_or_create_by(library: library, locale: locale)
    library.instance_variable_set('@library_cache', cache)
    if cache && list && list[0]
      cache.add_word(keyword, list[0], cache_forever)
    elsif cache_forever && !transport_error
      # Genuine empty result only. A 429 / timeout / non-2xx must not stamp
      # missing 6 months forward (library_cache.rb:141) or swap_incomplete
      # retries stay blocked until the stamp ages out.
      cache.add_missing_word(keyword, cache_forever)
    end
    cache.save_if_added
    return list || false
  end

  def self.classify_opensymbols_transport(res)
    return :timeout if res.respond_to?(:timed_out?) && res.timed_out?
    code = res.respond_to?(:code) ? res.code.to_i : 0
    return nil if code == 0 && !(res.respond_to?(:success?) && res.success? == false)
    return :throttled if code == 429
    return :http if code >= 400 || code == 0
    nil
  end
  
  def self.find_resources(query, source, user)
    if (source == 'tarheel' || source == 'tarheel_book') && !FeatureFlags.feature_enabled_for?('tarheel_reader', user)
      # Tarheel Reader was acquired by Building Wings and moved to Monarch Reader
      # (Sept 2024). The tarheelreader.org JSON endpoints now 301-redirect to a
      # closed SPA, so live calls return HTML that fails to parse. Gated behind
      # the 'tarheel_reader' feature flag (off by default) until a partnership
      # or alternate book source is in place.
      return []
    end
    tarheel_prefix = "https://tarheelreader.org" #ENV['TARHEEL_PROXY'] || "https://images.weserv.nl/?url=tarheelreader.org"
    if source == 'tarheel'
      url = "https://tarheelreader.org/find/?search=#{CGI.escape(query)}&category=&reviewed=R&audience=E&language=en&page=1&json=1"
      res = Typhoeus.get(url, timeout: 5)
      results = JSON.parse(res.body)
      list = []
      results['books'].each do |book|
        list << {
          'url' => "https://tarheelreader.org#{book['link']}",
          'image' => tarheel_prefix + book['cover']['url'],
          'title' => book['title'],
          'author' => book['author'],
          'id' => book['slug'],
          'image_attribution' => "https://tarheelreader.org/photo-credits/?id=#{book['ID']}"
        }
      end
      return list
    elsif source == 'tarheel_book'
      url = "https://tarheelreader.org/book-as-json/?slug=#{CGI.escape(query)}"
      if query.match(/^http/)
        url = query
      end
      results = AccessibleBooks.find_json(url)
      list = []
      results['pages'].each_with_index do |page, idx|
        list << {
          'id' => page['id'] || "#{results['slug']}-#{idx}",
          'title' => page['text'],
          'image' => page['image_url'] || (tarheel_prefix + page['url']),
          'image_content_type' => page['image_content_type'] || 'image/jpeg',
          'url' => results['book_url'] || "https://tarheelreader.org#{results['link']}",
          'image_attribution' => page['image_attribution_url'] || "https://tarheelreader.org/photo-credits/?id=#{results['ID']}",
          'image_author' => page['image_attribution_author'] || 'Flickr User'
        }
      end
      return list
    end
    []
  end
end
