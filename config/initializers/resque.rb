module RedisInit
  cattr_accessor :cache_token

  def self.redis_uri
    redis_url = ENV["REDISCLOUD_URL"] || ENV["OPENREDIS_URL"] || ENV["REDISGREEN_URL"] || ENV["REDISTOGO_URL"] || ENV["REDIS_URL"]
    return nil unless redis_url
    URI.parse(redis_url)
  end

  # Builds the option hash for Redis.new from a parsed redis URI. Backward
  # compatible: a redis:// URI yields exactly the historical {host, port,
  # password} hash with no :ssl key, so a plain redis:// environment is unchanged.
  # A rediss:// URI (GCP Memorystore with AUTH + TLS, SERVER_AUTHENTICATION
  # mode) additionally enables :ssl and validates the server cert against the
  # supplied CA. SERVER_AUTHENTICATION presents no client cert.
  def self.redis_options(uri, extra = {})
    opts = { :host => uri.host, :port => uri.port, :password => uri.password }
    if uri.scheme == 'rediss'
      opts[:ssl] = true
      ssl_params = redis_ssl_params
      opts[:ssl_params] = ssl_params unless ssl_params.empty?
    end
    opts.merge(extra)
  end

  # SSL params for a rediss:// (TLS) connection, passed straight to
  # OpenSSL::SSL::SSLContext#set_params by redis-rb. Prefers a CA file path
  # (REDIS_CA_FILE), falling back to inline PEM contents (REDIS_CA_CERT) which
  # suits Cloud Run + Secret Manager where mounting a file is extra work.
  # Either source may hold multiple concatenated certificates so a Memorystore
  # CA rotation does not drop the connection. When neither is set the OpenSSL
  # default trust store is used (verification still on); the Memorystore
  # per-instance CA is NOT in that store, so one of these env vars must be set
  # against a live instance.
  #
  # REDIS_TLS_VERIFY_HOSTNAME=false additionally turns OFF hostname matching
  # while leaving CA-chain verification (VERIFY_PEER) ON. This is required for
  # Memorystore: redis-client sets the TLS SNI hostname to the connection host
  # (the instance's private IP), and set_params defaults verify_hostname=true,
  # so the handshake rejects the server cert -- which is issued for the instance,
  # not the IP -- even with a correct CA. Default (unset) leaves hostname
  # verification ON, so redis:// and any DNS-named TLS endpoint are
  # unchanged.
  def self.redis_ssl_params
    require 'openssl'

    params = {}

    ca_file = ENV['REDIS_CA_FILE']
    ca_cert = ENV['REDIS_CA_CERT']
    if ca_file && !ca_file.empty?
      params[:ca_file] = ca_file
    elsif ca_cert && !ca_cert.empty?
      store = OpenSSL::X509::Store.new
      added = 0
      ca_cert.scan(/-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----/m).each do |pem|
        begin
          store.add_cert(OpenSSL::X509::Certificate.new(pem))
          added += 1
        rescue OpenSSL::OpenSSLError
          # Skip a bad cert rather than crashing boot, which would defeat the
          # rotation resilience above. Both failure modes descend from
          # OpenSSLError: a duplicate (old + new blob overlapping during a CA
          # rotation) raises X509::StoreError ("cert already in hash table"),
          # and a malformed body inside valid fences raises X509::CertificateError.
        end
      end
      # Name the misconfiguration at boot rather than failing later as an opaque
      # handshake error: REDIS_CA_CERT was set but produced no usable anchors.
      raise 'REDIS_CA_CERT set but no valid certificates parsed' if added == 0
      params[:cert_store] = store
    end

    if tls_hostname_verification_disabled?
      # Disabling hostname verification is only safe while the chain is still
      # pinned to a known CA. With no REDIS_CA_FILE/REDIS_CA_CERT we would fall
      # back to the system trust store with hostname matching off, which accepts
      # ANY publicly-trusted cert -- a silent MITM hole. Fail closed instead.
      if params[:ca_file].nil? && params[:cert_store].nil?
        raise 'REDIS_TLS_VERIFY_HOSTNAME is off but no REDIS_CA_FILE/REDIS_CA_CERT is set; ' \
              'refusing to skip hostname verification without a pinned CA'
      end
      params[:verify_hostname] = false
    end

    params
  end

  # True only when REDIS_TLS_VERIFY_HOSTNAME is explicitly set to a false-y
  # value (false / 0 / no / off, case-insensitive). Unset, blank, or anything
  # else leaves hostname verification ON -- secure by default.
  def self.tls_hostname_verification_disabled?
    val = ENV['REDIS_TLS_VERIFY_HOSTNAME']
    return false if val.nil? || val.strip.empty?
    %w[false 0 no off].include?(val.strip.downcase)
  end

  def self.init
    uri = redis_uri
    return if !uri && ENV['SKIP_VALIDATIONS']
    raise "redis URI needed for resque" unless uri
    if ENV['REDIS_NAMESPACE_SUFFIX']
      ns_suffix = ENV['REDIS_NAMESPACE_SUFFIX']
    elsif !Rails.env.production?
      ns_suffix = "-#{Rails.env}"
    else
      ns_suffix = ""
    end
    @ns_suffix = ns_suffix
    if defined?(Resque)
      Resque.redis = Redis.new(redis_options(uri))
      Resque.redis.namespace = "lingolinq#{ns_suffix}"
    end
    @redis_inst = Redis.new(redis_options(uri, :timeout => 5))
    @default = Redis::Namespace.new("lingolinq-stash#{ns_suffix}", :redis => @redis_inst)
    @permissions = Redis::Namespace.new("lingolinq-permissions#{ns_suffix}", :redis => @redis_inst)
    self.cache_token = resolved_cache_token
  end

  # The cache_token namespaces the shared permission cache (see Permissable
  # below), so EVERY web/worker process in a deploy MUST resolve to the SAME
  # value or they would read/write disjoint permission caches. A static 'abc'
  # (LL-c6dd65a2aa) was predictable and never rotated. Resolve from env in
  # preference order, all of which are process-invariant within a deploy:
  #   CACHE_TOKEN       - explicit operator-set secret (preferred; in BOOT_SECRETS in
  #                       deploy-cloudrun.yml, so web, the worker pool, the scheduler
  #                       and the migrate Job, with one-off runners through it, all mount it)
  #   K_REVISION        - a revision name. Unreachable on Cloud Run, where services also
  #                       carry K_SERVICE and a missing CACHE_TOKEN refuses to boot first
  #                       (see below). No known host reaches this tier; it is kept only
  #                       until a reviewed change removes it
  # (RENDER_GIT_COMMIT was a second tier until Render was decommissioned 2026-09-09.)
  # Falling back to 'abc' where none are set: local development, the test suite, CI and the
  # Docker image build. On Cloud Run (a service,
  # a Job or a worker pool, detected from the variables Cloud Run itself injects) a missing
  # CACHE_TOKEN raises instead, so a misconfigured surface fails at boot rather than quietly
  # using its own K_REVISION (a web/worker split) or the shared static token (GitHub #423).
  # Keyed on Cloud Run, not Rails.env.production?, because the Docker build runs
  # assets:precompile in production mode with no CACHE_TOKEN (Dockerfile).
  # The guard catches a missing or blank value only. Changing the value is not caught: Cloud
  # Run reads the secret when an instance starts, so running instances keep the old value
  # until every surface restarts or redeploys.
  # Deterministic: no per-process randomness.
  def self.resolved_cache_token
    token = ENV['CACHE_TOKEN'].presence
    return token if token
    if ENV['K_SERVICE'].present? || ENV['CLOUD_RUN_JOB'].present? || ENV['CLOUD_RUN_WORKER_POOL'].present?
      raise 'CACHE_TOKEN is not set on this Cloud Run service, Job or worker pool. Every deployed ' \
            'process must share it: mount it from Secret Manager (BOOT_SECRETS in deploy-cloudrun.yml).'
    end
    ENV['K_REVISION'].presence || 'abc'
  end

  def self.memory
    return nil unless @redis_inst
    @redis_inst.info(:memory)
  end

  def self.flush_resque_errors
    redis = @redis_inst
    key = "lingolinq#{@ns_suffix}:failed"
    redis.type(key)
    len = redis.llen(key)
    if len > 500
      redis.ltrim(key, -500, -1)
    end
    redis = @default
    ['missing_words', 'missing_symbols', 'overridden_parts_of_speech'].each do |key|
      if redis.hlen(key) > 1000
        full = redis.hgetall(key)
        cutoff = full.values.map{|v| v.to_i }.sort.reverse[0, 1000][-1]
        full.each do |k, v|
          redis.hdel(key, k) if v.to_i < cutoff
        end
        # redis.ltrim(key, -1000, -1)
      end
    end
  end

  def self.errors
    uri = RedisInit.redis_uri
    redis = Redis.new(redis_options(uri))
    key = "lingolinq#{@ns_suffix}:failed"
    redis.type(key)
    len = redis.llen(key)
    puts JSON.pretty_generate(redis.lrange(key, 0, len))
  end

  def self.queue_size(queue)
    key = "#{queue}_queue_size"
    size = Resque.redis.get(key)
    if !size
      size = Resque.redis.llen("queue:#{queue}") rescue 0
      Resque.redis.setex(key, size > 30000 ? 1.minute.to_i : 5.minutes.to_i, size.to_s)
    end
    size.to_i
  end

  def self.reset_queue_pressure_cache!
    @any_queue_pressure = nil
  end

  def self.any_queue_pressure?
    return @any_queue_pressure['res'] if @any_queue_pressure != nil && @any_queue_pressure['ts'] > 1.minute.ago.to_i
    @any_queue_pressure = {
      'res' => (queue_size('slow') > (ENV['QUEUE_SLOW_BOG'] || 20000).to_i) ||
            (queue_size('default') > (ENV['QUEUE_DEFAULT_BOG'] || 10000).to_i) ||
            queue_pressure?,
      'ts' => Time.now.to_i
    }
    !!@any_queue_pressure['res']
  end

  def self.queue_pressure?
    # also true if queue has been half of queue_max for more than 24 hours
    slow_size = queue_size('slow')
    if ENV['QUEUE_MAX'] && slow_size > (ENV['QUEUE_MAX'].to_i / 2)
      slow_ts = ((Resque.redis.get('slow_bog_started') rescue 0) || 0).to_i
      if slow_ts == 0
        Resque.redis.setex('slow_bog_started', 48.hours.to_i, Time.now.to_i)
      elsif slow_ts < 24.hours.ago.to_i
        return true
      end
    end
    !!(ENV['STOP_CACHING'] || 
        ENV['QUEUE_PRESSURE'] || 
        (ENV['QUEUE_MAX'] && slow_size > ENV['QUEUE_MAX'].to_i))
  end

  def self.size_check(verbose=false)
    uri = redis_uri
    redis = Redis.new(redis_options(uri))
    total =  0
    prefixes = {}
    redis.keys.each do |key|
      type = redis.type(key)
      size = 0
      if type == 'list'
        len = redis.llen(key)
        size = redis.lrange(key, 0, len).to_json.length
      elsif type == 'string'
        size = redis.get(key).length
      elsif type == 'none'
      elsif type == 'set'
        size = redis.smembers(key).to_json.length
      elsif type == 'hash'
        size = redis.hgetall(key).to_json.length
      else
        raise "unknown type: #{type}"
      end
      total += size
      key = key.sub(/jobs_from_/, 'jobs_from/')
      key = key.sub(/lingolinq:stat:/, 'lingolinq:stat/')
      prefix = key.split(/\//)[0]
      prefixes[prefix] = (prefixes[prefix] || 0) + size
      if size > 500000
        puts "#{key}\t#{size}"
      elsif verbose
        puts key
      end
    end
    puts JSON.pretty_generate(prefixes)
    prefixes.to_a.sort{|k, v| v.to_i }.each{|k, v| puts "#{k}\t\t#{v}" }
    puts "total size\t#{total}"
  end
  
  def self.default
    @default
  end
  
  def self.permissions
    @permissions
  end
end

RedisInit.init

require 'permissable'
[ 'read_logs', 'full', 'modeling', 'read_boards', 'read_profile' ].each{|s| Permissable.add_scope(s) }
Permissable.set_redis(RedisInit.permissions, RedisInit.cache_token)
