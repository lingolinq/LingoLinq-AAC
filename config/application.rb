require File.expand_path('../boot', __FILE__)

require 'rails/all'

# Require the gems listed in Gemfile, including any gems
# you've limited to :test, :development, or :production.
Bundler.require(:default, Rails.env)

# Load environment variables in development/test (dotenv is in Gemfile for all envs for build compatibility).
#
# ORDER IS FIRST-WINS, and the list below is deliberately MOST-SPECIFIC FIRST.
# `Dotenv.load` does NOT overwrite a key that is already set — the first file to define a
# key wins, and a real shell variable beats all of them. (`Dotenv.overload` is the one that
# overrides, and it would also clobber vars the operator passed in deliberately, so it is
# not used here.)
#
# This comment previously said "later files override earlier" and listed
# `.env.op.template` FIRST, which produced the exact opposite of the documented intent:
# the COMMITTED template silently beat the developer's own `.env` / `.env.local`, and those
# two files — the ones documented as the place to keep your own values — could never
# override it. Concretely, `.env.op.template` pins DEFAULT_HOST=localhost:3000 while a
# local `.env` setting it to the real port was ignored, so every URL built without a
# request context (`JsonApi::Json.current_host`, i.e. anything generated in a Resque
# worker) pointed at a dead port.
#
# Keep ops/1Password-style vars in .env.op.template (committed) + .env.op.local
# (gitignored); keep your own values and secrets in .env / .env.local, which now win.
unless Rails.env.production?
  require 'dotenv'
  if defined?(Dotenv)
    root = Pathname.new(__FILE__).join('..', '..').expand_path
    paths = %w[.env.local .env .env.op.local .env.op.template].map do |name|
      path = root.join(name).to_s
      path if File.exist?(path)
    end.compact
    Dotenv.load(*paths) unless paths.empty?
  end

  # Tests: an unresolved 1Password reference (`op://...`, from the committed .env.op.template or
  # .env.op.local) is not a value. Left in place, a "configured?" check passes on it and specs send
  # requests to S3, OpenSymbols, Bedrock, ... with a placeholder credential, in CI too. Drop them;
  # the values boot requires (config/environment.rb, ExternalNonce) get test stand-ins when nothing
  # real supplied them. CI passes real ones in the environment, which win.
  #
  # This runs as a `before_configuration` hook, not right here: outside rspec, Bundler.require
  # (above) installs dotenv's Rails hook, which loads .env.test.local, .env.test and .env in its own
  # `before_configuration` hook (dotenv-3.1.8 lib/dotenv/rails.rb:107) when the Application class
  # below is defined, and would put back a reference dropped here. Hooks run in the order they were
  # registered, so this one runs after dotenv's. Registered only in the test environment.
  if Rails.env.test?
    ActiveSupport.on_load(:before_configuration) do
      ENV.keys.each { |key| ENV.delete(key) if ENV[key].to_s.start_with?('op://') }
      ENV['DEFAULT_EMAIL_FROM'] ||= 'noreply@example.com'
      ENV['SYSTEM_ERROR_EMAIL'] ||= 'errors@example.com'
      ENV['SECURE_NONCE_KEY'] ||= SecureRandom.hex(32)
    end
  end
end

module LingoLinq
  class Application < Rails::Application
    # Initialize configuration defaults for Rails 7.2
    config.load_defaults 7.2

    # The app has no channels, and sync.js connects to LLWEBSOCKET_URL, so it serves no socket of its own.
    config.action_cable.mount_path = nil

    # Nothing attaches a file and no storage service is configured, so Active Storage serves no route.
    config.active_storage.draw_routes = false

    # Settings in config/environments/* take precedence over those specified here.
    # Application configuration should go into files in config/initializers
    # -- all .rb files in that directory are automatically loaded.

    # Set Time.zone default to the specified zone and make Active Record auto-convert to this zone.
    # Run "rake -D time" for a list of tasks for finding time zone names. Default is UTC.
    # config.time_zone = 'Central Time (US & Canada)'

    # The default locale is :en and all translations from config/locales/*.rb,yml are auto loaded.
    # config.i18n.load_path += Dir[Rails.root.join('my', 'locales', '*.{rb,yml}').to_s]
    # config.i18n.default_locale = :de
    config.api_only = false

    # Every request reaches the app from Cloud Run's link-local address, and the client is in X-Forwarded-For:
    # Cloud Run appends the address it saw after any value the client sent (measured on staging 2026-12-13,
    # docs/task-management/2026-12-13_web-memory-and-overload.md). In production the load balancer
    # (lingolinq-lb-ip, docs/INFRASTRUCTURE.md) adds its own address last, so it is trusted here and remote_ip
    # is the client the balancer saw. Rails' defaults are kept: setting trusted_proxies replaces them.
    config.action_dispatch.trusted_proxies = ActionDispatch::RemoteIp::TRUSTED_PROXIES + [IPAddr.new('136.68.41.122')]

    # No proxy in front of the app sets Client-IP, so drop a client-supplied one before remote_ip reads it
    # (lib/client_ip_header_filter.rb).
    require_relative '../lib/client_ip_header_filter'
    config.middleware.insert_before 0, ClientIpHeaderFilter

    # Zeitwerk is the default autoloader in Rails 7.0
    # config.autoloader = :zeitwerk  # This is the default, no need to set explicitly
    
    # Autoload lib/ via Zeitwerk (also adds to eager_load_paths). Skip for Resque
    # workers to reduce memory footprint.
    unless ENV['RESQUE_WORKER'] == 'true'
      config.autoload_lib(
        ignore: %w[
          audit
          converters
          templates
          obf_lingolinq_patch.rb
          seed_organization.rb
          seed_reporting_logs.rb
        ]
      )
    end

    # Ignore files/directories that don't conform to Zeitwerk naming conventions
    Rails.autoloaders.main.ignore(
      "#{config.root}/app/frontend"
    )
#    config.autoload_paths += %W(#{config.root}/app/mailers/concerns)
  end
end
