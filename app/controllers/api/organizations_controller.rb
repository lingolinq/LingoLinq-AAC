class Api::OrganizationsController < ApplicationController
  before_action :require_api_token, :except => [:start_code_lookup]
  before_action :require_org, :except => [:show, :create, :index, :update, :destroy, :start_code_lookup]

  def require_org
    @org = Organization.find_by_global_id(params['organization_id'])
    return false unless exists?(@org, params['organization_id'])
    true
  end
  
  def show
    org = Organization.find_by_global_id(params['id'])
    return unless exists?(org, params['id'])
    return unless allowed?(org, 'view')
    render json: JsonApi::Organization.as_json(org, :wrapper => true, :permissions => @api_user).to_json
  end
  
  def users
    return unless allowed?(@org, 'edit')
    reserved_ids = @org.licenses.reservations.unexpired.pluck(:user_id).to_set
    users = @org.users.or(User.where(id: reserved_ids.to_a))
    pending_ids = reserved_ids | @org.pending_roster_ids
    filter_str = (params['filter'] || params['q'] || '').to_s.strip
    if filter_str.present?
      users = users.where('user_name ILIKE ?', "%#{ActiveRecord::Base.sanitize_sql_like(filter_str)}%")
    end
    sort_by = (params['sort_by'] || 'user_name').to_s
    sort_order = (params['sort_order'] || 'asc').to_s
    sort_order = 'asc' unless ['asc', 'desc'].include?(sort_order)
    if params['recent']
      users = users.order(id: :desc)
    elsif sort_by == 'joined'
      users = users.order("created_at #{sort_order == 'asc' ? 'ASC' : 'DESC'}, id #{sort_order == 'asc' ? 'ASC' : 'DESC'}")
    else
      users = users.order("user_name #{sort_order == 'asc' ? 'ASC' : 'DESC'}")
    end
    prefix = "/organizations/#{@org.global_id}/users"
    org_manager = @org.allows?(@api_user, 'manage')
    render json: JsonApi::User.paginate(params, users, {
      limited_identity: true, supervisor: @api_user, viewer: @api_user, include_email: true,
      organization: @org, pending_ids: pending_ids, prefix: prefix,
      organization_manager: org_manager, profile_type: 'supervisor'
    })
  end

  def set_status
    if !@org.supervisor?(@api_user) && !@org.manager?(@api_user)
      return unless allowed?(@org, 'manage')
    end

    link = UserLink.links_for(@org).detect{|l| l['type'] == 'org_user' && l['user_id'] == params['user_id'] }
    if !@org.admin?
      @org.downstream_orgs.each do |o|
        link ||= UserLink.links_for(o).detect{|l| l['type'] == 'org_user' && l['user_id'] == params['user_id'] }
      end
    end
    user = link && User.find_by_path(link['user_id'])
    return unless exists?(user, params['user_id'])
    return unless allowed?(user, 'supervise')
    status_data = params['status']
    status_data = status_data.permit(:state, :note) if status_data.is_a?(ActionController::Parameters)
    link = UserLink.where(user_id: user.id, record_code: link['record_code']).detect{|l| l.data['type'] == 'org_user' }
    if link
      link.data['state'] ||= {}
      link.data['state']['status'] = {
        'date' => Time.now.to_i,
        'state' => status_data['state']
      }
      if status_data['note']
        link.data['state']['status']['note'] = status_data['note']
      end
      link.save
      states = {
        'unchecked' => "Unknown/Nothing",
        'hourglass' => "Waiting for Evaluation",
        'equalizer'=> "Waiting for Recommendation from Eval",
        'piggy-bank' => "Temporary Solution, Waiting for Funding",
        'phone' => "Waiting for Device",
        'hand-up' => "Training Started",
        'grain' => "Implemented Recently",
        'tree-deciduous' => "Implemented, Making Progress",
        'exclamation-sign' => "Needing Additional Support"
      }
      if @org.settings['status_overrides']
        @org.settings['status_overrides'].each do |status|
          states[status['id']] = status['label']
        end
      end
      state = states[status_data['state']] || status_data['state']
      log_note = "Status set to #{status_data['state']}"
      log_note += " - #{status_data['note']}" if status_data['note']
      LogSession.message({
        recipient: user,
        sender: @api_user,
        message: log_note,
        notify: false
      })
      render json: {updated: true, link_id: link.id, status: link.data['state']['status']}
    else
      return api_error 400, {error: 'user not found in org'}
    end
  end

  def start_code
    return unless allowed?(@org, 'edit')
    users = @org.users
    if params['delete'] && params['code']
      res = Organization.remove_start_code(@org, params['code'])
      return api_error(400, {error: 'code not found'}) unless res
      render json: {code: params['code'], deleted: true}
    else
      code = nil
      begin
        overrides = params['overrides']
        overrides = overrides.permit! if overrides.is_a?(ActionController::Parameters)
        code = Organization.activation_code(@org, overrides)
      rescue => e
        err = {error: e.message}
        err[:code_taken] = true if e.message == 'code is taken'
        err[:invalid_board] = true if e.message == 'invalid home board'
        return api_error(400, err)
      end
      api_error(400, {error: 'code generation failed'}) unless code
      render json: {code: code}
    end
  end

  def start_code_lookup
    code = Organization.parse_activation_code(params['code'])
    if code && !code[:disabled] && code[:target]
      valid = false
      include_users = false
      # Anonymous lookups must present the share-link verifier; accepts the
      # current 16-char and legacy 5-char values (LL-4e243f3e16).
      if Organization.valid_start_code_verifier?(code[:target], params['v'])
        valid = true
      elsif code[:target].is_a?(User) && code[:target].allows?(@api_user, 'edit')
        valid = true
        include_users = true
      elsif code[:target].is_a?(Organization) && code[:target].allows?(@api_user, 'edit')
        valid = true
        include_users = true
      end
      if valid
        type = code[:target].is_a?(User) ? 'supervisor' : 'organization'
        json = {
          code: params['code'],
          valid: true,
          supervisor: type == 'supervisor',
          organization: type == 'organization',
          type: type,
          target_id: code[:target].global_id,
          image_url: code[:target].is_a?(User) ? code[:target].generated_avatar_url('fallback') : code[:target].settings['image_url'],
          name: code[:target].settings['name']
        }
        # Signup name is optional. When the target filled it in, this payload
        # returns that real name; otherwise the client would show an empty
        # "Invited By Supervisor" string. Resolve the fallback HERE.
        # Resolve the fallback HERE rather than shipping `user_name` for the
        # client to fall back to: this action is exempt from require_api_token
        # (see the before_action at the top of this file), so its payload is
        # readable by anyone holding a forwarded start-code link, and user_name
        # is accepted as a login credential by session_controller -- emitting it
        # would hand out a credential-stuffing target. #obfuscated_display_name
        # returns the real name when there is one and an obfuscated handle
        # ("j...e") when there is not. Organizations always have a name
        # (generate_defaults seeds "Unnamed Organization") and no handle, so
        # this is User-only.
        json[:name] = code[:target].obfuscated_display_name if code[:target].is_a?(User)
        if include_users && code[:user_ids]
          user_ids = code[:user_ids] || []
          json['overrides'] = code[:overrides]
          json['users'] = User.find_all_by_global_id(user_ids[0, 50]).map{|u| r = JsonApi::User.as_json(u, limited_identity: true); }
        end
        return render json: json        
      end
    end
    api_error 400, {error: 'invalid code', code: params['code']}
  end

  def extras
    return unless allowed?(@org, 'edit')
    users = @org.extras_users(true).sort_by(&:user_name)
    prefix = "/organizations/#{@org.global_id}/extras"
    render json: JsonApi::User.paginate(params, users, {
      limited_identity: true, include_email: true, organization: @org, prefix: prefix, per_page: 500,
      pending_ids: @org.pending_roster_ids | @org.pending_roster_ids('org_supervisor')
    })
  end
  
  def supervisors
    return unless allowed?(@org, 'edit')
    users = @org.supervisors
    filter_str = (params['filter'] || params['q'] || '').to_s.strip
    if filter_str.present?
      users = users.where('user_name ILIKE ?', "%#{ActiveRecord::Base.sanitize_sql_like(filter_str)}%")
    end
    sort_by = (params['sort_by'] || 'user_name').to_s
    sort_order = (params['sort_order'] || 'asc').to_s
    sort_order = 'asc' unless ['asc', 'desc'].include?(sort_order)
    if sort_by == 'joined'
      users = users.order("created_at #{sort_order == 'asc' ? 'ASC' : 'DESC'}, id #{sort_order == 'asc' ? 'ASC' : 'DESC'}")
    else
      users = users.order("user_name #{sort_order == 'asc' ? 'ASC' : 'DESC'}")
    end
    prefix = "/organizations/#{@org.global_id}/supervisors"
    render json: JsonApi::User.paginate(params, users, {
      limited_identity: true, include_email: true, organization: @org, prefix: prefix, profile_type: 'supervisor',
      pending_ids: @org.pending_roster_ids('org_supervisor'), pending_supervisors: true
    })
  end

  def managers
    return unless allowed?(@org, 'edit')
    users = @org.managers.order('user_name')
    prefix = "/organizations/#{@org.global_id}/managers"
    render json: JsonApi::User.paginate(params, users, {:limited_identity => true, :include_email => true, :organization => @org, :prefix => prefix})
  end
  
  def evals
    return unless allowed?(@org, 'edit')
    users = @org.evals
    filter_str = (params['filter'] || params['q'] || '').to_s.strip
    if filter_str.present?
      users = users.where('user_name ILIKE ?', "%#{ActiveRecord::Base.sanitize_sql_like(filter_str)}%")
    end
    sort_by = (params['sort_by'] || 'user_name').to_s
    sort_order = (params['sort_order'] || 'asc').to_s
    sort_order = 'asc' unless ['asc', 'desc'].include?(sort_order)
    if sort_by == 'joined'
      users = users.order("created_at #{sort_order == 'asc' ? 'ASC' : 'DESC'}, id #{sort_order == 'asc' ? 'ASC' : 'DESC'}")
    else
      users = users.order("user_name #{sort_order == 'asc' ? 'ASC' : 'DESC'}")
    end
    prefix = "/organizations/#{@org.global_id}/evals"
    render json: JsonApi::User.paginate(params, users, {
      limited_identity: true, include_email: true, organization: @org, prefix: prefix, pending_ids: @org.pending_roster_ids
    })
  end
  
  def licenses
    return unless allowed?(@org, 'edit')
    licenses = @org.licenses
    if params['status'].present?
      licenses = licenses.where(status: params['status'])
    end
    if params['available'] == 'true'
      licenses = licenses.where(user_id: nil)
    end
    allowed_sort_columns = %w[id status seat_type granted_at expires_at created_at].freeze
    sort_by = allowed_sort_columns.include?(params['sort_by']) ? params['sort_by'] : 'id'
    sort_order = (params['sort_order'] || 'desc').to_s
    sort_order = 'asc' unless ['asc', 'desc'].include?(sort_order)
    licenses = licenses.order("#{sort_by} #{sort_order == 'asc' ? 'ASC' : 'DESC'}")
    
    render json: JsonApi::License.paginate(params, licenses, {prefix: "/organizations/#{@org.global_id}/licenses"})
  end

  def claim_user
    return unless allowed?(@org, 'manage')
    user = User.find_by_path(params['user_id'])
    return unless exists?(user, params['user_id'])
    
    seat_type = params['seat_type'] || 'student'
    begin
      license = @org.claim_user(user, seat_type)
      AuditEvent.log_command(@api_user.global_id, {
        'type' => 'license_claim',
        'organization_id' => @org.global_id,
        'user_id' => user.global_id,
        'license_id' => license.global_id,
        'seat_type' => seat_type
      })
      render json: {success: true, license: JsonApi::License.as_json(license)}
    rescue => e
      api_error 400, {error: e.message}
    end
  end

  def stats
    org = Organization.find_by_path(params['organization_id'])
    return unless allowed?(org, 'edit')

    approved_users = org.approved_users(false)
    # if it's a shell org, go ahead and report on its children
    if approved_users.count == 0
      approved_users += org.downstream_orgs.map{|o| o.approved_users(false) }.flatten
    end

    res = Organization.usage_stats(approved_users.uniq, org.admin?)
    if org.settings['communicator_profile']
      com_ids = approved_users.uniq.map(&:id)
      # TODO: sharding
      com_extras = UserExtra.where(user_id: com_ids)
      recents = []
      com_extras.find_in_batches(batch_size: 50) do |batch|
        batch.each do |extra|
          profs = (extra.settings['recent_profiles'] || {})[org.settings['communicator_profile']['profile_id']]
          recents << profs[-1] if profs && profs[-1] && profs[-1]['added'] > (Time.now - org.profile_frequency('communicator')).to_i
        end
      end
      res['user_counts']['communicators'] = com_ids.length
      res['user_counts']['communicator_recent_profiles'] = recents.length
    end
    if org.settings['supervisor_profile']
      sup_ids = org.attached_users('supervisor').map(&:id)
      # TODO: sharding
      sup_extras = UserExtra.where(user_id: sup_ids)
      recents = []
      sup_extras.find_in_batches(batch_size: 50) do |batch|
        batch.each do |extra|
          profs = (extra.settings['recent_profiles'] || {})[org.settings['supervisor_profile']['profile_id']] || []
          recents << profs[-1] if profs[-1] && profs[-1]['added'] > (Time.now - org.profile_frequency('supervisor')).to_i
        end
      end
      res['user_counts']['supervisors'] = sup_ids.length
      res['user_counts']['supervisor_recent_profiles'] = recents.length

      sessions = LogSession.where(log_type: 'daily_use', user_id:sup_ids)
      cutoff = 12.weeks.ago.to_date.iso8601
      models = {}
      sessions.each do |session|
        user_id = session.related_global_id(session.user_id)
        (session.data['days'] || []).each do |str, day|
          if str > cutoff
            week = Date.parse(str).beginning_of_week(:monday)
            ts = week.to_time(:utc).to_i
            key = 'modeled'
            if(day[key])
              if(key == 'modeled') 
                day[key].each do |word|
                  models[word] = (models[word] || 0) + 1
                end
              end
            end
          end
        end
      end 
      res['user_counts']['supervisor_models'] = models     
    end

    recent_sessions = LogSession.where(log_type: 'session').where(['started_at > ?', 2.weeks.ago])
    if !org.admin?
      recent_sessions = recent_sessions.where(:user_id => User.local_ids(approved_users.map(&:global_id)))
    end
    res['user_counts']['recent_session_count'] = recent_sessions.count
    res['user_counts']['recent_session_user_count'] = recent_sessions.distinct.count('user_id')
    # The total those recent users are out of (2026-10-02). The org page's pie subtracts one from
    # the other (components/stats/recent-sessions.js), so both must count the same people: every
    # user on the site-admin org, whose recent sessions are system-wide (the `org.admin?` bypass
    # above), and the approved users everywhere else.
    res['user_counts']['recent_session_total_users'] = org.admin? ? User.count : res['user_counts']['total_users']

    render json: res.to_json
  end
  
  def admin_reports
    org = Organization.find_by_path(params['organization_id'])
    return unless allowed?(org, 'edit')
    report_name = params['report'].is_a?(String) ? params['report'] : ''
    # Only the reports in the list should be allowed for non-admins. \A, not ^:
    # ^ also matches after a line break, so "home_boards\nstatus-x" got through (#1182).
    if !['logged_2', 'not_logged_2', 'unused_3', 'unused_6', 'summaries'].include?(report_name) && !report_name.match?(/\A(status|access|device|vocab|grid)-/)
      if !org.admin?
        return unless allowed?(org, 'impossible')
      end
    end
    if !params['report'].is_a?(String)
      return api_error 400, {:error => "report parameter required"}
    end
    users = nil
    stats = nil
    # TODO: make these actually efficient lookups
    if params['report'].match(/^unused_/)
      # logins not used in the last X months
      x = params['report'].split(/_/)[1].to_i
      users = User.where(['created_at < ?', x.months.ago])
      if !org.admin?
        # TODO: sharding
        users = users.where(:id => org.approved_users(false).map(&:id))
        # if it's a shell org, go ahead and report on its children
        if users.count == 0
          users += org.downstream_orgs.map{|o| o.approved_users(false) }.flatten
        end
      end
      users = users.select{|u| u.devices.where(['updated_at < ?', x.months.ago]).count > 0 }
    elsif params['report'] == 'setup_but_expired'
      # TODO: too slow
      # logins that have set a home board, used it at least a week after registering, and have an expired trial
      x = 2
      users = User.where(['expires_at < ?', Time.now]).select{|u| u.settings['preferences'] && u.settings['preferences']['home_board'] && u.devices.where(['updated_at > ?', u.created_at + x.weeks]).count > 0 }
    elsif params['report'] == 'current_but_expired'
      # logins that have set a home board, used it in the last two weeks, and have an expired trial
      x = 2
      log_user_ids = LogSession.where(log_type: 'daily_use').where(['updated_at > ?', x.weeks.ago]).select('id, user_id').map(&:user_id)
      users = User.where(id: log_user_ids).where(['expires_at < ?', Time.now]).select{|u| u.settings && u.settings['preferences'] && u.settings['preferences']['home_board'] }
      # TODO: sharding
      active_user_ids = Device.where(:user_id => users.map(&:id)).where(['updated_at > ?', x.weeks.ago]).map(&:user_id).uniq
      users = users.select{|u| active_user_ids.include?(u.id) }
    elsif params['report'] == 'free_supervisor_without_supervisees'
      # logins that have changed to a free subscription after their trial but don't have any supervisees
      users = User.where({:expires_at => nil}).select{|u| u.modeling_only? && u.supervised_user_ids.blank? }
      users = users.select{|u| !Organization.supervisor?(u) && !Organization.manager?(u) }
    elsif params['report'] == 'active_free_supervisor_without_supervisees_or_org'
      log_user_ids = LogSession.where(log_type: 'daily_use').where(['updated_at > ?', 2.weeks.ago]).select('id, user_id').map(&:user_id)
      users = User.where(id: log_user_ids).where({:expires_at => nil}).select{|u| u.modeling_only? && u.supervised_user_ids.blank? && !Organization.supervisor?(u) }
      # TODO: sharding
      active_user_ids = Device.where(:user_id => users.map(&:id)).where(['updated_at > ?', 2.weeks.ago]).map(&:user_id).uniq
      users = users.select{|u| active_user_ids.include?(u.id) && !Organization.supervisor?(u) && !Organization.manager?(u) }
    elsif params['report'] == 'eval_accounts'
      users = User.where({:expires_at => nil}).select{|u| u.settings['subscription'] && (u.settings['subscription']['plan_id'] || '').match(/^eval/)}
    elsif params['report'] == 'org_sizes'
      stats = {}
      Organization.all.each do |org|
        links = UserLink.links_for(org).select{|l| l['type'] == 'org_user'}
        stats[org.settings['name']] = links.length
      end
    # Exact names only. An unanchored /home_boards/ match ran this system-wide
    # census for allowlisted prefixes such as status-home_boards (#1182).
    elsif params['report'] == 'home_boards' || params['report'] == 'recent_home_boards'
      home_connections = UserBoardConnection.where(:home => true)
      if params['report'].match(/recent/)
        home_connections = home_connections.where(['updated_at > ?', 3.months.ago])
      end
      counts = home_connections.group('parent_board_id').count
      home_connections.where(parent_board_id: nil).group('board_id').count.each do |id, cnt|
        counts[id] ||= 0
        counts[id] += cnt
      end
      board_ids = counts.map(&:first)
      boards = Board.where(:id => board_ids)
      boards_by_id = {}
      boards.each{|b| boards_by_id[b.id] = b }
      
      stats = {}
      boards.each do |board|
        ref = board
        level = 0
        while ref.parent_board_id && boards_by_id[ref.parent_board_id] && level < 5
          level += 1
          ref = boards_by_id[ref.parent_board_id]
        end
        stats[ref.key] ||= 0
        stats[ref.key] += (counts[board.id] || 0)
      end
      stats.each{|k, v| stats.delete(k) if stats[k] <= 1 }
    # elsif params['report'].match(/recent_/)
    #   # logins signed up more than 3 weeks ago that have been used in the last week
    #   x = 3
    #   log_user_ids = LogSession.where(log_type: 'daily_use').where(['updated_at > ?', 1.week.ago]).select('id, user_id').map(&:user_id)
    #   users = User.where(['created_at < ?', x.weeks.ago])
    #   # TODO: sharding
    #   active_user_ids = Device.where(:user_id => users.map(&:id)).where(['updated_at > ?', 1.week.ago]).map(&:user_id).uniq 
    #   users = users.select{|u| active_user_ids.include?(u.id) }
    elsif params['report'] == 'new_users'
      x = 2
      users = User.where(['created_at > ?', x.weeks.ago])
    elsif params['report'].match(/status-/) || params['report'].match(/access-/) || params['report'].match(/device-/) || 
              params['report'].match(/vocab-/) || params['report'].match(/grid-/)
      type, lookup = params['report'].split(/-/, 2)
      links = UserLink.links_for(org).select{|l| l['type'] == 'org_user' && !l['state']['pending'] && (type != 'status' || (((l['state'] || {})['status'] || {})['state'] || 'unchecked') == lookup) }
      statuses = {}
      if !org.admin?
        org.downstream_orgs.each do |o|
          links += UserLink.links_for(o).select{|l| l['type'] == 'org_user' && !l['state']['pending'] && (type != 'status' || (((l['state'] || {})['status'] || {})['state'] || 'unchecked') == lookup) }
        end
      end
      links.each{|l| statuses[l['user_id']] ||= l['state']['status'] || {'state' => 'unchecked'} }

      users = User.find_all_by_global_id(links.map{|l| l['user_id'] }.uniq)
      boards_hash = {}
      if ['vocab', 'grid'].include?(type)
        board_ids = users.map{|u| u.settings['preferences'] && u.settings['preferences']['home_board'] && u.settings['preferences']['home_board']['id']}.compact.uniq
        Board.find_batches_by_global_id(board_ids) do |brd|
          boards_hash[brd.global_id] = brd
        end
      end

      users = users.select do |u|
        u.instance_variable_set('@org_status', statuses[u.global_id])
        if type == 'access'
          u.access_methods.include?(lookup)
        elsif type == 'device'
          dn = 'No Device'
          if u.settings['external_device']
            dn = u.settings['external_device']['device_name']
            dn = "Unnamed" if dn.blank?
          elsif u.settings['preferences']['home_board']
            dn = 'LingoLinq'
          end
          lookup == dn
        elsif type == 'vocab'
          if u.settings['external_device']
            u.instance_variable_set('@vocab_name', u.settings['external_device']['vocab_name']);
            lookup == u.settings['external_device']['vocab_name'] || lookup == 'Other'
          elsif u.settings['preferences']['home_board']
            vn = Board.vocab_name(boards_hash[u.settings['preferences']['home_board']['id']])
            u.instance_variable_set('@vocab_name', vn);
            lookup == vn || lookup == 'Other'
          else
            false
          end
        elsif type == 'grid'
          size = -1
          if u.settings['external_device']
            size = u.settings['external_device']['size']
          elsif u.settings['preferences']['home_board']
            brd = boards_hash[u.settings['preferences']['home_board']['id']]
            grid = BoardContent.load_content(brd, 'grid') if brd
            size = -1
            if grid
              size = (grid['rows'] || 3) * (grid['columns'] || 4)
            end
          end
          lookup.to_i - (lookup.to_i % 30) == size - (size % 30)
        else
          true
        end
      end
    # Anchored so not_logged_2 reaches its own branch below instead of this one.
    elsif params['report'].match(/\Alogged_/)
      # logins that have generated logs in the last 2 weeks
      x = params['report'].split(/_/)[1].to_i
      sessions = LogSession.where(['created_at > ?', x.weeks.ago])
      if !org.admin?
        # TODO: sharding
        sessions = sessions.where(:user_id => org.approved_users(false).map(&:id))
      end
      user_ids = sessions.group('id, user_id').count('user_id').map(&:first)
      users = User.where(:id => user_ids)
    elsif params['report'] == 'subscriptions'
      stats = {}
      User.where(:possibly_full_premium => true).where(['created_at > ? OR expires_at > ?', 4.months.ago, 3.years.from_now]).each do |user|
        if user.full_premium?
          amount = nil
          ts = nil
          if user.long_term_purchase?
            ts = user.settings['subscription']['last_purchased'] || (user.expires_at - 5.years).iso8601
            match = user.settings['subscription']['last_purchase_plan_id'].match(/long_term_(\d+)/)
            amount = match && match[1].to_i
          elsif user.recurring_subscription?
            ts = user.settings['subscription']['started']
            match = user.settings['subscription']['plan_id'].match(/monthly_(\d+)/)
            amount = match && match[1].to_i
          end
          if amount && ts && amount > 0
            key = ts[0, 7] + "_" + amount.to_s
            stats[key] ||= 0
            stats[key] += 1
          end
        end
      end
    elsif params['report'].match(/not_logged_/)
      # logins that have generated logs in the last 2 weeks
      x = params['report'][/(\d+)\z/, 1].to_i
      sessions = LogSession.where(['created_at > ?', x.weeks.ago])
      approved_user_ids = org.approved_users(false).map(&:id)
      # TODO: sharding
      sessions = sessions.where(:user_id => org.approved_users(false).map(&:id))
      session_user_ids = sessions.group('id, user_id').count('user_id').map(&:first)
      missing_user_ids = approved_user_ids - session_user_ids
      users = User.where(:id => missing_user_ids)
    elsif params['report'] == 'missing_words'
      stats = RedisInit.default ? RedisInit.default.hgetall('missing_words') : {}
    elsif params['report'] == 'missing_symbols'
      stats = RedisInit.default ? RedisInit.default.hgetall('missing_symbols') : {}
    elsif params['report'] == 'overridden_parts_of_speech'
      stats = RedisInit.default ? RedisInit.default.hgetall('overridden_parts_of_speech') : {}
    # elsif params['report'] == 'multiple_emails'
    #   counts = User.all.group('email_hash').having('count(*) > 1').count
    #   users = User.where({email_hash: counts.map(&:first)}); users.count
    #   hashes = {}
    #   stats = {}
    #   users.find_in_batches(batch_size: 500).each do |batch|
    #     batch.each do |u|
    #       hashes[u.email_hash] = (u.settings['email'] || 'none') unless hashes[u.email_hash]
    #       stats[hashes[u.email_hash]] ||= []
    #       stats[hashes[u.email_hash]] << u.user_name
    #     end
    #   end
    #   stats.each{|k, v| stats[k] = stats[k].join(',') }
    elsif params['report'] == 'premium_voices'
      voices = AuditEvent.where(['created_at > ? AND event_type = ?', 8.months.ago, 'voice_added'])
      stats = {}
      repeats = {}
      voices.each do |event|
        str = "#{event.created_at.strftime('%m-%Y')} #{event.data['voice_id']} #{event.data['system'] || 'iOS'}"
        if !repeats["#{event.data['user_id']}-#{event.data['voice_id']}-#{event.data['system']||'iOS'}"]
          # There is a slight risk of replay audit on voice claiming
          repeats["#{event.data['user_id']}-#{event.data['voice_id']}-#{event.data['system']||'iOS'}"] = true
          stats[str] ||= 0
          stats[str] += 1
        end
      end
    elsif params['report'] == 'extras'
      extras = AuditEvent.where(['created_at > ? AND event_type = ?', 8.months.ago, 'extras_added'])
      stats = {}
      extras.each do |event|
        str = "#{event.created_at.strftime('%m-%Y')} #{event.data['source']}"
        stats[str] ||= 0
        stats[str] += 1
      end
    elsif params['report'] == 'protected_sources'
      extras = AuditEvent.where(['created_at > ? AND event_type = ?', 8.months.ago, 'source_activated'])
      stats = {}
      extras.each do |event|
        str = "#{event.created_at.strftime('%m-%Y')} #{event.data['source']}"
        stats[str] ||= 0
        stats[str] += 1
      end
    elsif params['report'] == 'feature_flags'
      available = FeatureFlags::AVAILABLE_FRONTEND_FEATURES
      enabled = FeatureFlags::ENABLED_FRONTEND_FEATURES
      stats = {}
      available.each do |flag|
        key = flag
        key += " (enabled)" if enabled.include?(flag)
        stats[key] = enabled.include?(flag) ? 1 : 0
      end
    elsif params['report'] == 'totals'
      stats = {}
      stats['users'] = User.count
      stats['boards'] = Board.count
      stats['devices'] = Device.count
      stats['logs'] = LogSession.count
      stats['organizations'] = Organization.count
      stats['versions'] = PaperTrail::Version.count
    elsif params['report'] == 'summaries'
      # TODO: Users clustered by total available words
      approved_users = org.attached_users('approved_user')
      # if it's a shell org, go ahead and report on its children
      if approved_users.count == 0
        approved_users += org.downstream_orgs.map{|o| o.attached_users('approved_user') }.flatten
      end
      methods = {}
      devices = {}
      vocabs = {}
      statuses = {}
      sizes = []
      board_ids = []
      links = UserLink.links_for(org).select{|l| l['type'] == 'org_user' && (l['state'] || {})['status'] }
      approved_users.each do |user|
        pref = (user.settings || {})['preferences'] || {}
        if pref['home_board'] && pref['home_board']['id']
          board_ids.push(pref['home_board']['id'])
        end
        link = links.detect{|l| l['user_id'] == user.global_id }
        state = link && link['state'] && link['state']['status'] && link['state']['status']['state']
        state ||= 'unchecked'
        statuses[state] = (statuses[state] || 0) + 1
      end
      boards_hash = {}
      Board.find_batches_by_global_id(board_ids.uniq){|b| boards_hash[b.global_id] = b }
      approved_users.each do |user|
        user.access_methods.each{|m| methods[m] = (methods[m] || 0) + 1 }
        ext_dev = (user.settings || {})['external_device']
        pref = (user.settings || {})['preferences'] || {}
        if ext_dev
          dn = ext_dev['device_name']
          dn = "Unnamed" if dn.blank?
          devices[dn] = (devices[dn] || 0) + 1
          vn = ext_dev['vocab_name']
          vn = 'Unknown' if vn.blank?
          vocabs[vn] = (vocabs[vn] || 0) + 1
          sizes << ext_dev['size'] if ext_dev['size']
        elsif pref['home_board'] && pref['home_board']['id']
          brd = boards_hash[pref['home_board']['id']]
          if brd
            grid = BoardContent.load_content(brd, 'grid')
            devices['LingoLinq'] = (devices['LingoLinq'] || 0) + 1
            vn = Board.vocab_name(brd)
            vocabs[vn] = (vocabs[vn] || 0) + 1 if vn
            sizes << (grid['rows'] || 3) * (grid['columns'] || 4)
          end
        else
          devices['No Device'] = (devices['No Device'] || 0) + 1
        end
      end
      stats = {}
      stats['access_methods'] = methods
      stats['devices'] = devices
      if vocabs.keys.length > 8
        clumped_vocabs = {}
        vocabs.each do |voc, cnt|
          if cnt <= (vocabs.keys.length / 6) && voc.instance_variable_get('@board_key')
            clumped_vocabs['Other'] = (clumped_vocabs['Other'] || 0) + 1
          else
            clumped_vocabs[voc] = cnt
          end
        end
        vocabs = clumped_vocabs
      end
      stats['vocabs'] = vocabs
      stats['statuses'] = statuses
      sizes_hash = {}
      sizes.each do |size|
        lower = size - (size % 30)
        range = "#{lower}-#{lower + 29} cells"
        sizes_hash[range] = (sizes_hash[range] || 0) + 1
      end
      stats['sizes'] = sizes_hash
    else
      return api_error 400, {:error => "unrecognized report: #{params['report']}"}
    end
    res = {}
    if users
      # Convert to array if needed (some branches return ActiveRecord::Relation)
      user_list = users.respond_to?(:to_a) ? users.to_a : users
      # Apply filter (search by user_name or email)
      filter_str = (params['filter'] || params['q'] || '').to_s.strip.downcase
      if filter_str.present?
        user_list = user_list.select do |u|
          (u.user_name || '').downcase.include?(filter_str) ||
            (u.settings['email'] || '').downcase.include?(filter_str)
        end
      end
      # Apply sort
      sort_by = (params['sort_by'] || 'user_name').to_s
      sort_order = (params['sort_order'] || 'asc').to_s
      sort_order = 'asc' unless ['asc', 'desc'].include?(sort_order)
      user_list = user_list.sort_by do |u|
        val = case sort_by
        when 'joined'
          u.created_at&.to_i || 0
        when 'email'
          (u.settings['email'] || '').downcase
        else
          (u.user_name || '').downcase
        end
        [val.is_a?(String) ? val : val, u.id]
      end
      user_list = user_list.reverse if sort_order == 'desc'
      # Pagination
      per_page = params['per_page'] ? [JsonApi::User::MAX_PAGE, params['per_page'].to_i].min : JsonApi::User::DEFAULT_PAGE
      per_page = JsonApi::User::DEFAULT_PAGE if per_page < 1
      offset = params['offset'].to_i
      offset = 0 if offset < 0
      page_users = user_list.slice(offset, per_page + 1)
      more = page_users && page_users.length > per_page
      page_users = page_users ? page_users[0, per_page] : []
      serialized = page_users.map do |u|
        r = JsonApi::User.as_json(u, limited_identity: true)
        r['org_status'] = u.instance_variable_get('@org_status') if u.instance_variable_get('@org_status')
        r['vocab_name'] = u.instance_variable_get('@vocab_name') if u.instance_variable_get('@vocab_name')
        r['email'] = u.settings['email']
        if org.admin?
          r['referrer'] = u.settings['referrer']
          r['ad_referrer'] = u.settings['ad_referrer']
          r['registration_type'] = u.registration_type
          r['joined'] = u.created_at.iso8601
        end
        r
      end
      res[:user] = serialized
      prefix = "#{JsonApi::Json.current_host}/api/v1/organizations/#{org.global_id}/admin_reports"
      meta = {
        per_page: per_page,
        offset: offset,
        next_offset: offset + per_page,
        more: more
      }
      if more
        next_params = "report=#{CGI.escape(params['report'])}&offset=#{offset + per_page}&per_page=#{per_page}"
        next_params += "&sort_by=#{CGI.escape(sort_by)}" if sort_by != 'user_name'
        next_params += "&sort_order=#{CGI.escape(sort_order)}" if sort_order != 'asc'
        next_params += "&filter=#{CGI.escape(filter_str)}" if filter_str.present?
        meta[:next_url] = "#{prefix}?#{next_params}"
      end
      res[:meta] = meta
    end
    res[:stats] = stats if stats
    render json: res.to_json
  end
  
  def logs
    return unless allowed?(@org, 'manage')
    logs = @org.log_sessions
    if params['user_id'].present?
      user = User.find_by_path(params['user_id'])
      logs = logs.where(user_id: user.id) if user
    end
    sort_order = (params['sort_order'] || 'desc').to_s
    sort_order = 'desc' unless ['asc', 'desc'].include?(sort_order)
    logs = logs.order("started_at #{sort_order == 'asc' ? 'ASC' : 'DESC'}, id #{sort_order == 'asc' ? 'ASC' : 'DESC'}")
    prefix = "/organizations/#{@org.global_id}/logs"
    render json: JsonApi::Log.paginate(params, logs, {:prefix => prefix})
  end
  
  def blocked_emails
    if !@org.admin
      return allowed?(@org, 'never_allowed')
    end
    return unless allowed?(@org, 'manage')
    render json: {emails: Setting.blocked_emails}
  end
  
  def blocked_cells
    if !@org.admin
      return allowed?(@org, 'never_allowed')
    end
    return unless allowed?(@org, 'manage')
    render json: {cells: Setting.blocked_cells}
  end

  def alias
    return unless allowed?(@org, 'edit')
    user = @org.attached_users('all').find_by_path(params['user_id'])
    return unless exists?(user, params['user_id'])
    # if !@org.settings['saml_metadata_url']
    #   return allowed?(@org, 'never_allowed')
    # end
    external_alias = params['alias']
    return api_error(400, {error: 'invalid alias'}) if external_alias.blank? || external_alias.length < 3
    return api_error(400, {error: 'org not configured for external auth'}) unless @org.settings['saml_metadata_url']
    res = @org.link_saml_alias(user, external_alias)
    if res
      render json: {linked: true, alias: external_alias, user_id: user.global_id}
    else
      api_error 400, {error: 'link failed'}
    end
  end

  def extra_action
    if !@org.admin
      return allowed?(@org, 'never_allowed')
    end
    return unless allowed?(@org, 'manage')
    success = false
    if params['extra_action'] == 'block_email'
      success = "found action"
      if params['email']
        success = "found email"
        Setting.block_email!(params['email'])        
        success = true
      end
    elsif params['extra_action'] == 'add_sentence_suggestion'
      success = false
      if params['word'] && params['sentence']
        success = WordData.add_suggestion(params['word'], params['sentence'], params['locale'])
      end
    elsif params['extra_action'] == 'word_data_import'
      WordData.schedule(:ingest, params['url'])
    end
    render json: {success: success}
  end
  
  def index
    admin_org = Organization.admin
    return unless allowed?(admin_org, 'edit')
    orgs = Organization.all.order(id: :desc)
    render json: JsonApi::Organization.paginate(params, orgs)
  end

  def create
    admin_org = Organization.admin
    return unless allowed?(admin_org, 'manage')
    org_data = params['organization']
    org_data = org_data.permit! if org_data.is_a?(ActionController::Parameters)
    org = Organization.process_new(org_data, {'updater' => @api_user})
    if org.errored?
      api_error(400, {error: "organization creation failed", errors: org && org.processing_errors})
    else
      render json: JsonApi::Organization.as_json(org, :wrapper => true, :permissions => @api_user).to_json
    end
  end

  def update
    org = Organization.find_by_global_id(params['id'])
    return unless exists?(org, params['id'])
    return unless allowed?(org, 'edit')
    org_data = params['organization']
    org_data = org_data.permit! if org_data.is_a?(ActionController::Parameters)
    if org_data && !org.allows?(@api_user, 'update_licenses')
      org_data.delete('allotted_licenses')
      org_data.delete('licenses_expire')
      org_data.delete('include_extras')
      org_data.delete('org_access')
      org_data.delete('inactivity_timeout')
      org_data.delete('premium')
      # External auth settings decide which identity provider this org trusts
      # for sign-in (Organization#generate_defaults, Organization.find_by_saml_issuer),
      # so only site admins may set or clear them.
      org_data.delete('saml_metadata_url')
      org_data.delete('saml_sso_url')
      org_data.delete('saml_enforced')
      org_data.delete('external_auth_shortcut')
    end
    if org_data && !org.allows?(@api_user, 'delete')
      org_data.delete('parent_org')
    end
    # AI authorization for the accounts this organization manages (#1136). It is its
    # own audited record, not a plain setting, so it is taken out of the general update
    # and applied only for someone who may manage the organization (an assistant can
    # edit but not manage), acting as themselves. The settings page sends the value it
    # loaded with every save, so it counts only when the save also says the switch was
    # changed (ai_authorized_changed): a page opened before another manager changed the
    # switch must not put it back.
    ai_authorized = nil
    if org_data && (org_data.key?('ai_authorized') || org_data.key?(:ai_authorized))
      raw = org_data.delete('ai_authorized')
      raw = org_data.delete(:ai_authorized) if raw.nil?
      changed = org_data.delete('ai_authorized_changed')
      changed = org_data.delete(:ai_authorized_changed) if changed.nil?
      if [true, 'true', '1', 1].include?(changed) && org.allows?(@api_user, 'manage') && !@true_user
        ai_authorized = [true, 'true', '1', 1].include?(raw) ? true : ([false, 'false', '0', 0].include?(raw) ? false : nil)
      end
    end
    org_data.delete('ai_authorized_changed') if org_data
    org_data.delete(:ai_authorized_changed) if org_data
    # Turning the switch on is an authorization against the current disclosure, so the
    # page has to say which version it linked to. A page left open across a version
    # change is refused before anything is saved.
    shown_version = nil
    if org_data
      shown_version = org_data.delete('ai_disclosure_version')
      alt = org_data.delete(:ai_disclosure_version)
      shown_version = alt if shown_version.nil?
    end
    if ai_authorized == true && !org.ai_authorized?
      unless shown_version.to_s =~ /\A\d+\z/ && shown_version.to_i == LingoLinq::AiConsentDisclosures::CURRENT_VERSION
        return api_error(400, {error: 'disclosure_version_stale', disclosures_version: LingoLinq::AiConsentDisclosures::CURRENT_VERSION})
      end
    end
    if org.process(org_data, {'updater' => @api_user})
      if ai_authorized == true
        org.authorize_ai!(authorized_by: @api_user, ip: request.remote_ip)
      elsif ai_authorized == false
        org.revoke_ai_authorization!(revoked_by: @api_user)
      end
      render json: JsonApi::Organization.as_json(org, :wrapper => true, :permissions => @api_user).to_json
    else
      api_error(400, {error: "organization update failed", errors: (Array(org.processing_errors) + Array(org.errors.full_messages)).uniq})
    end
  end
  
  def destroy
    org = Organization.find_by_global_id(params['id'])
    return unless exists?(org, params['id'])
    return unless allowed?(org, 'delete')
    org.destroy
    render json: JsonApi::Organization.as_json(org, :wrapper => true, :permissions => @api_user).to_json
  end

  def update_data_policy
    return unless allowed?(@org, 'manage')
    policy_params = params[:data_policy]
    attrs = case policy_params
    when ActionController::Parameters
      policy_params.permit!.to_h
    when Hash
      policy_params
    else
      {}
    end
    unless @org.update_data_policy(attrs.stringify_keys, @api_user)
      return api_error(400, {error: "invalid data policy", errors: @org.processing_errors})
    end
    if @org.save
      render json: JsonApi::Organization.as_json(@org, :wrapper => true, :permissions => @api_user).to_json
    else
      api_error(400, {error: "failed to update data policy"})
    end
  end
end
