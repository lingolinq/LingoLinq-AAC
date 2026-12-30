class Api::LogsController < ApplicationController
  before_action :require_api_token, :except => [:lam, :trends, :trends_slice, :anonymous_logs]

  def logging_code_for(user)
    request.headers["HTTP_X_LOGGING_CODE_FOR_#{user.global_id}"] || request.headers["X-Logging-Code-For-#{user.global_id}"]
  end

  def index
    # Handle special case where user_id is 'cache' (from boards cache endpoint)
    # Return empty result set since there are no logs for a cache user
    # Security: require_api_token already ensures authentication
    user_id_param = params['user_id'] || params[:user_id]
    if user_id_param.to_s == 'cache'
      # Return empty result set since there are no logs for a cache user
      logs = LogSession.none
      json = JsonApi::Log.paginate(params, logs)
      return render json: json
    end
    
    # Validate user exists before proceeding
    user = User.find_by_path(user_id_param)
    return unless exists?(user, user_id_param)
    # Full log history requires supervise. Scoped tokens (e.g. basic_supervision) can
    # grant set_goals without supervise — use allows? here so we never double-render
    # (allowed? always renders on failure). Goal-scoped reads keep goal pages working.
    scopes = api_permission_scopes
    if @api_user && user.allows?(@api_user, 'supervise', scopes)
      logs_ok = true
    elsif params['goal_id'].present? && @api_user && user.allows?(@api_user, 'set_goals', scopes)
      goal = UserGoal.find_by_global_id(params['goal_id'])
      logs_ok = goal.present? && goal.user_id == user.id
    else
      logs_ok = false
    end
    unless logs_ok
      allowed?(user, 'supervise')
      return
    end
    if user.modeling_only?
      return unless allowed?(user, 'never_allow')
    elsif user.private_logging? && (@true_user || @api_user) != user
      return unless allowed?(user, 'never_allow')
    end

    user_id_cutoffs = {}
    user_ids = [user.id]
    for_self = true
    user_ids = [] if params['supervisees']
    if params['supervisees']
      # Each supervisee needs its own authorization check against the CALLER.
      # The gate above evaluates `user.allows?(@api_user, 'supervise')` against
      # `user` ONLY, and this branch then fans out to a third party's supervisee
      # list, so without a per-supervisee check the caller receives logs for
      # communicators they have no relationship with. `private_logging?` is a
      # per-user preference, not an authorization decision, and was carrying that
      # weight alone.
      #
      # Reachable today: an org manager holds `supervise` over a supporter S
      # (user.rb:87, via Organization.manager_for?), while S also supervises
      # communicators outside that org -- a contracting SLP with a private
      # caseload. `?user_id=<S>&supervisees=true` returned those children's logs.
      #
      # The payload is not a summary: lib/json_api/log.rb serializes
      # journal.vocalization / journal.sentence (actual utterance text), the
      # tiered_eval block (intake, SLP notes, SETT, AI narrative), geo
      # latitude/longitude, and readable_ip_address. FERPA education records plus
      # HIPAA-class clinical content plus child geolocation, across the district
      # isolation boundary.
      #
      # `supervise` is the same bar this controller already applies to `user` at
      # the gate above, so this makes the per-supervisee standard identical to
      # the per-user one rather than inventing a new one. The check itself is the
      # shared ApplicationController#supervisee_readable?, which is where the
      # identical defect in badges#index and users#supervisees also resolves;
      # `private_logging?` stays alongside it because that is a communicator
      # PREFERENCE, not an authorization, and the two are not interchangeable.
      sups = user.supervisees.select{|u| !u.private_logging? && supervisee_readable?(u, 'supervise') }
      sups.each do |sup|
        user_ids << sup.id
        cutoff = sup.effective_logging_cutoff_for(@api_user, logging_code_for(sup))
        user_id_cutoffs[sup.id] = cutoff if cutoff
      end
      for_self = false
    else
      cutoff = user.effective_logging_cutoff_for(@api_user, logging_code_for(user))
      # Users can always see their own logs when cutoff is 0 (which would otherwise hide everything)
      cutoff = nil if cutoff == 0 && @api_user == user
      if cutoff
        user_id_cutoffs[user.id] = cutoff
      end
    end
    
    options = {:start => params['start'], :end => params['end']}
    Stats.sanitize_find_options!(options)
    logs = LogSession.where({:user_id => user_ids}).where.not({:started_at => nil})
    if user_id_cutoffs.keys.length > 0
      # limit results for cutoffs
      query_string = ""
      query_params = []
      user_ids.each do |id, cutoff|
        cutoff = user_id_cutoffs[id]
        query_string += " OR " if query_string.length > 0
        if cutoff == 0
          # A zero cutoff shows none of this user's sessions; the clause matches no rows.
          query_string += "(1 = 0)"
        elsif cutoff
          query_string += "(user_id = ? AND started_at > ?)"
          query_params << id
          query_params << cutoff.hours.ago
        else
          query_string += "(user_id = ?)"
          query_params << id
        end
      end
      query_params = [query_string] + query_params
      logs = logs.where(query_params)
    end
    params['type'] ||= 'all'
    if params['type'] == 'journal'
      return unless allowed?(user, 'delete')
    end
    if params['type'] != 'all' && ['session', 'note', 'assessment', 'eval', 'profile', 'journal'].include?(params['type'])
      # type=note includes assessments so the "Messages about X" view shows both notes and quick assessments
      if params['type'] == 'note'
        logs = logs.where(:log_type => ['note', 'assessment'])
      else
        logs = logs.where(:log_type => params['type'])
      end
    else
      logs = logs.where(:log_type => ['session', 'note', 'assessment', 'eval', 'profile'])
    end
    if for_self && user.supporter_role?
      logs = logs.where(:log_type => ['profile', 'note', 'eval'])
    end
    if params['highlighted']
      logs = logs.where(:highlighted => true)
    end
    if params['goal_id']
      goal = UserGoal.find_by_global_id(params['goal_id'])
      if goal && goal.user == user
        logs = logs.where(:user_id => user.id, :goal_id => goal.id)
      else
        logs = LogSession.none
      end
    end
    if params['location_id']
      location = ClusterLocation.find_by_global_id(params['location_id'])
      if location
        if location.cluster_type == 'geo'
          logs = logs.where(:geo_cluster_id => location.id)
        else
          logs = logs.where(:ip_cluster_id => location.id)
        end
      else
        logs = LogSession.none
      end
    end
    if params['device_id']
      device = Device.find_by_global_id(params['device_id'])
      if device
        logs = logs.where(:device_id => device.id)
      else
        logs = LogSession.none
      end
    end
    if params['start']
      logs = logs.where(['started_at > ?', options[:start_at]])
    end
    if params['end']
      logs = logs.where(['ended_at < ?', options[:end_at]])
    end
    logs = logs.order('started_at DESC, id')
    json = JsonApi::Log.paginate(params, logs, viewer: @api_user, true_user: @true_user)
    if user_id_cutoffs.keys.length > 0
      json[:meta]['logging_cutoffs'] = true 
      json[:meta]['logging_cutoff_min'] = user_id_cutoffs.values.compact.min
    end
    # Prevent HTTP caching so we always return fresh log data (avoids 304 serving stale empty responses)
    response.headers['Cache-Control'] = 'no-store, no-cache, must-revalidate'
    response.headers['Pragma'] = 'no-cache'
    render json: json
  end

  def code_check
    user = User.find_by_path(params['user_id'])
    return unless exists?(user, params['user_id'])
    return unless allowed?(user, 'supervise')
    if user.private_logging? && (@true_user || @api_user) != user
      return unless allowed?(user, 'never_allow')
    end
    matches = user.settings['preferences']['logging_code'] && params['code'] == user.settings['preferences']['logging_code']
    render json: {valid: !!matches}
  end
  
  def show
    log = LogSession.find_by_global_id(params['id'])
    return unless exists?(log, params['id'])
    user = log && log.user
    return unless log_viewable?(user)
    # Private logging and the logging cutoff; the same rule decides reply quotes (LogSession.find_reply),
    # which also refuse a modeling-password (valet) session.
    unless log.readable_by?(@api_user, true_reader: (@true_user || @api_user), scopes: api_permission_scopes, logging_code: logging_code_for(user))
      return unless allowed?(user, 'never_allow')
    end
    render json: JsonApi::Log.as_json(log, :wrapper => true, :permissions => @api_user, :true_user => @true_user, :encryption_allowed => (request.headers["X-SUPPORTS-REMOTE-ENCRYPTION"] == 'true'))
  end

  def create
    ip = request.remote_ip
    # `.presence`, not a bare truthiness check: the Ember client form-encodes the
    # WHOLE Log model on every push, so an unset `user_id` arrives as the empty
    # string rather than being omitted. "" is truthy in Ruby, so the old check
    # sent it to find_by_path, got nil back, and rejected the request with
    # `Not authorized (permission: model)` — which is what silently blocked EVERY
    # log push from the web app (usage logs, evals, assessments alike), while
    # looking like a permission problem.
    #
    # Blank means "no user specified", which is the @api_user's own log.
    user_id = params['user_id'].presence || (params['log'] && params['log']['user_id'].presence)
    user = user_id ? User.find_by_path(user_id) : @api_user
    return unless allowed?(user, 'model')
    
    log_data = params['log']
    log_data = log_data.permit! if log_data.is_a?(ActionController::Parameters)
    log = LogSession.process_as_follow_on(log_data.to_unsafe_h, {
      :author => @api_user,
      :ip_address => ip,
      :user => user,
      :device => Device.find_by_global_id(@api_device_id),
      :request_id => request.request_id
    })
    if !log || log.errored?
      errs = log && log.processing_errors
      Rails.logger.warn("Log creation failed: errors=#{errs.inspect}")
      api_error(400, {error: "log creation failed", errors: errs})
    else
      render json: JsonApi::Log.as_json(log, :wrapper => true, :viewer => @api_user, :true_user => @true_user).to_json
    end
  end
  
  def import
    user = User.find_by_path(params['user_id'])
    return unless exists?(user, params['user_id'])
    return unless allowed?(user, 'supervise')
    if params['url'] || params['content']
      data = params['url'] || params['content']
      # Exporter.process_log fetches the data as a URL when any line starts with http
      # (lib/exporter.rb:530), so only the importer's own log upload (the URL the no-url branch below
      # hands out) may be one, as for board and sound import.
      if data.to_s.match?(/^http/) && !Uploader.valid_import_upload_url?(data.to_s, @api_user.global_id, :logs)
        return api_error(400, { error: 'invalid import URL' })
      end
      type = 'unspecified'
      type = 'obl' if params['type'] == 'obl'
      type = 'lam' if params['type'] == 'lam'
      progress = Progress.schedule(Exporter, :process_log, params['url'] || params['content'], type, user.global_id, @api_user.global_id, @api_device_id, for_user: @api_user)
      render json: JsonApi::Progress.as_json(progress, :wrapper => true).to_json
    else
      remote_path = "imports/logs/#{@api_user.global_id}/upload-#{GoSecure.nonce('filename')}.txt"
      content_type = "text/plain"
      upload_params = Uploader.client_upload_params(remote_path, content_type)
      url = upload_params[:upload_url] + remote_path
      upload_params[:success_url] = "/api/v1/logs/import?user_id=#{params['user_id']}&type=#{params['type']}&url=#{CGI.escape(url)}"
      render json: {'remote_upload' => upload_params}.to_json
    end
  end

  def update
    log = LogSession.find_by_global_id(params['id'])
    user = log && log.user
    return unless exists?(log, params['id'])
    return unless allowed?(user, 'supervise')
    if user.private_logging? && (@true_user || @api_user) != user
      return unless allowed?(user, 'never_allow')
    end
    cutoff = user.effective_logging_cutoff_for(@api_user, logging_code_for(user))
    if cutoff && log.started_at < cutoff.hours.ago
      return unless allowed?(user, 'never_allow')
    end    
    
    log_update_data = params['log']
    log_update_data = log_update_data.permit! if log_update_data.is_a?(ActionController::Parameters)
    log.process(log_update_data, {
      :author => @api_user,
      :user => user,
      :device => Device.find_by_global_id(@api_device_id),
      :update_only => true
    })
    
    render json: JsonApi::Log.as_json(log, :wrapper => true, :viewer => @api_user, :true_user => @true_user).to_json
  end
  
  def lam
    log = LogSession.find_by_global_id(params['log_id'])
    if !log || (log.data['nonce'] != params['nonce'])
      render plain: "Not found"
    else
      render plain: Stats.lam([log])
    end
  end

  # GET /api/v1/logs/:log_id/eval_pdf
  #
  # Prawn-rendered PDF of a tiered-eval LogSession (Quick Screen,
  # Targeted, or Comprehensive). Authorization mirrors `show` so the
  # caller must be the log owner with view_detailed/model, or a
  # supervisor. Returns 404 unless the log carries a tiered_eval
  # payload (`data['eval_mode']`). The PDF includes recommendation
  # summary, subtest detail, DAGG-style goals grid, AI narrative
  # (if drafted), and SLP notes — suitable for an IEP attachment.
  def eval_pdf
    log = LogSession.find_by_global_id(params['log_id'])
    return unless exists?(log, params['log_id'])
    user = log && log.user
    return unless log_viewable?(user)
    if user.private_logging? && (@true_user || @api_user) != user
      return unless allowed?(user, 'never_allow')
    end
    cutoff = user.effective_logging_cutoff_for(@api_user, logging_code_for(user))
    if cutoff && log.started_at < cutoff.hours.ago
      return unless allowed?(user, 'never_allow')
    end
    if !log.data || !log.data['eval_mode']
      api_error 404, { error: 'log is not a tiered-eval session' }
      return
    end

    require 'eval_goals_grid'
    require 'eval_pdf'
    pdf_bytes = EvalPdf.render(log)
    filename = "lingolinq-eval-#{log.global_id}.pdf"
    send_data pdf_bytes,
      type: 'application/pdf',
      disposition: "attachment; filename=\"#{filename}\""
  end
  
  def obl
    if params['log_id']
      log = LogSession.find_by_global_id(params['log_id'])
      return unless exists?(log, params['log_id'])
      return unless exists?(log.user)
      return unless allowed?(log.user, 'supervise')
      if log.user.private_logging? && (@true_user || @api_user) != log.user
        return unless allowed?(log.user, 'never_allow')
      end
      cutoff = log.user.effective_logging_cutoff_for(@api_user, logging_code_for(log.user))
      if cutoff && log.started_at < cutoff.hours.ago
        return unless allowed?(log.user, 'never_allow')
      end    
  
      progress = Progress.schedule(Exporter, :export_log, log.global_id, for_user: @api_user)
      render json: JsonApi::Progress.as_json(progress, :wrapper => true).to_json
    elsif params['user_id']
      user = User.find_by_global_id(params['user_id'])
      return unless exists?(user, params['user_id'])
      return unless allowed?(user, 'supervise')
      if user.private_logging? && (@true_user || @api_user) != user
        return unless allowed?(user, 'never_allow')
      end
      cutoff = user.effective_logging_cutoff_for(@api_user, logging_code_for(user))
      if cutoff
        return unless allowed?(user, 'never_allow')
      end    
      progress = Progress.schedule(Exporter, :export_logs, user.global_id, !!params['anonymized'], for_user: @api_user)
      render json: JsonApi::Progress.as_json(progress, :wrapper => true).to_json
    end
  end
  
  def trends
    extra_data = !!(@api_user && @api_user.allows?(@api_user, 'admin_support_actions'))
    res = JSON.parse(Permissable.permissions_redis.get('global/stats/trends')) rescue nil
    if !res
      progress = Progress.schedule(WeeklyStatsSummary, :trends)
      res = JsonApi::Progress.as_json(progress, :wrapper => true)
      res[:message] = "Data is generating, please check back soon..."
      Permissions.setex(Permissable.permissions_redis, 'global/stats/trends', 1.hour.to_i, res.to_json)
    end
    if !extra_data
      res.delete(:admin) 
      res.delete('admin') 
    end
    
    render json: res
  end

  def trends_slice
    secret = params['integration_secret']
    id = params['integration_id']
    dk = DeveloperKey.find_by(key: id, secret: secret)
    ui = dk && dk.user_integration
    if ui && ui.settings['allow_trends']
      obfuscated_user_ids = (params['user_ids'] || '').split(/,/).compact.map(&:strip).uniq
      if obfuscated_user_ids.length < 5 || obfuscated_user_ids.length > 10
        return api_error(400, {error: "users must be requested in blocks of between five to ten at a time"})
      end
      ids = JSON.parse(Permissable.permissions_redis.get("integration/#{ui.global_id}/checked_user_ids")) rescue nil
      ids ||= {}

      users = []
      overused_ids = []
      missing_ids = []
      obfuscated_user_ids.each do |id|
        user = ui.user_from_token(id)
        if user
          ids[user.global_id] ||= 0
          if ids[user.global_id] > 5
            overused_ids << id
          end
          ids[user.global_id] += 1
          users << user
        else
          missing_ids << id
        end
      end
      if !missing_ids.empty?
        return api_error(400, {error: "invalid user ids", ids: missing_ids})
      elsif !overused_ids.empty?
        return api_error(400, {error: "exceeded quota for user ids", ids: overused_ids})
      end
      users = users.select{|u| u.settings['preferences']['allow_log_reports'] && u.communicator_role? }

      cutoff = WeeklyStatsSummary.trends_duration.ago
      cutoffweekyear = WeeklyStatsSummary.date_to_weekyear(cutoff)
      # TODO: Sharding
      summarized_user_ids = WeeklyStatsSummary.where(['weekyear > ?', cutoffweekyear]).where(user_id: users.map(&:id)).select('user_id, weekyear').map(&:user_id).uniq
      summarized_users = users.select{|u| summarized_user_ids.include?(u.id) }
      if summarized_user_ids.length <= 2
        other_users = users - summarized_users
        other_users.each{|u| ids[u.global_id] += 5 }
        Permissions.setex(Permissable.permissions_redis, "integration/#{ui.global_id}/checked_user_ids", 72.hours.to_i, ids.to_json)
        return api_error(400, {error: "not enough users for report, only the specified ids contained usage data", ids: summarized_users.map{|u| ui.user_token(u) }})
      end
      trends_user_ids = summarized_users.map(&:global_id)

      Permissions.setex(Permissable.permissions_redis, "integration/#{ui.global_id}/checked_user_ids", 72.hours.to_i, ids.to_json)
      
      progress = Progress.schedule(WeeklyStatsSummary, :trends_for, trends_user_ids)
      res = JsonApi::Progress.as_json(progress, :wrapper => true)
      res[:message] = "Data is generating, please check back soon..."
      render json: res
    else
      api_error(400, {error: 'Invalid credentials'})
    end

  end

  def anonymous_logs
    res = JSON.parse(Permissable.permissions_redis.get('global/anonymous/logs/url')) rescue nil
    if !res
      progress = Progress.schedule(LogSession, :anonymous_logs)
      res = JsonApi::Progress.as_json(progress, :wrapper => true)
      res[:message] = "Data is generating and could take a few days, please check back soon..."
      Permissions.setex(Permissable.permissions_redis, 'global/anonymous/logs/url', 3.days.to_i, res.to_json)
    end
    
    render json: res
  end
  
  protected

  # A log's owner reads their own log via view_detailed/model; anyone else needs
  # supervise. Self is checked FIRST so a log owner in valet mode — who has
  # view_detailed/model but not supervise — isn't rejected by the supervise rule.
  #
  # `allows?` is the PURE predicate. `allowed?` renders a 400 as a side effect
  # before returning false, so two of them in one boolean expression render twice:
  # a DoubleRenderError (500) both when the later check passes and when it fails.
  # Exactly ONE `allowed?` may remain, and it must be last so it renders the error.
  #
  # Scopes are passed explicitly because a bare `allows?` falls back to the RAW
  # `user.permission_scopes` (permissable.rb:72) and so skips the normalization
  # `api_permission_scopes` performs — blank (integration / dev-key devices) and a
  # legacy lone '*' both normalize to 'full', and without that neither intersects
  # the 'full' that supervision rules require, denying legitimate callers.
  #
  # The authorization DECISION here is identical to the expression this replaced;
  # only which calls render changed.
  def log_viewable?(user)
    return false unless user
    scopes = api_permission_scopes
    self_access = user == @api_user &&
                  (user.allows?(@api_user, 'view_detailed', scopes) || user.allows?(@api_user, 'model', scopes))
    self_access || allowed?(user, 'supervise')
  end

end
