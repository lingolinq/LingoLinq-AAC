module JsonApi::User
  extend JsonApi::Json
  
  TYPE_KEY = 'user'
  DEFAULT_PAGE = 25
  MAX_PAGE = 50

  def self.paginate_meta(params, json)
    meta = {}
    meta[:sort_by] = params['sort_by'] if params['sort_by'].present?
    meta[:sort_order] = params['sort_order'] if params['sort_order'].present?
    filter_val = params['filter'].presence || params['q'].presence
    meta[:filter] = filter_val if filter_val
    meta[:recent] = params['recent'] if params['recent'].present?
    meta
  end
    
  # True when the viewer is the account itself (a saved record with the same id).
  def self.own_record?(user, viewer)
    viewer.respond_to?(:id) && viewer.id.present? && viewer.id == user.id
  end

  # The account itself, or someone the account is linked to (supervisor, modeling supporter,
  # editor, organization manager). A public profile gives everyone view_existence and
  # view_detailed (app/models/user.rb:58) and none of these, so view_detailed alone cannot tell
  # a linked viewer from someone who sees the profile only because it is public.
  def self.linked_viewer?(user, json, viewer)
    return true if own_record?(user, viewer)
    perms = json['permissions']
    !!(perms && (perms['model'] || perms['supervise'] || perms['edit']))
  end

  def self.build_json(user, args={})
    json = {}
    
    json['id'] = user.global_id
    json['user_name'] = user.user_name
    if args[:limited_identity] && args[:pending_ids]&.include?(user.id)
      pending_flag = args[:pending_supervisors] ? 'org_supervision_pending' : 'org_pending'
      return json.merge(pending_flag => true, 'avatar_url' => user.generated_avatar_url('fallback'))
    end

    # Primary avatar must reflect settings['avatar_url'] when set; passing 'fallback'
    # to generated_avatar_url forces the default slot/gravatar path and would hide custom pics.
    json['avatar_url'] = user.generated_avatar_url
    json['fallback_avatar_url'] = user.generated_avatar_url('fallback')
    json['link'] = "#{JsonApi::Json.current_host}/#{user.user_name}"
    
    
    if args.key?(:permissions)
      json['permissions'] = user.permissions_for(args[:permissions])
      # Sent only on the user's own record, like site_admin below. Under masquerade the acted-as user
      # is the viewer (ApplicationController sets @api_user to them), so their record is their own.
      json['admin'] = true if own_record?(user, args[:permissions]) && user.admin?
      # Site admin (settings['admin']) is narrower than admin? (which also counts admin-organization
      # managers). System Settings shows its site-wide scopes only for this; the server still
      # enforces it (Api::SystemSettingsAccess#require_site_admin!). Sent only on the user's own
      # record, always as true or false, so a revoked admin's cached record is overwritten.
      if own_record?(user, args[:permissions])
        json['site_admin'] = user.settings['admin'] == true
      end
      # Signup copies still running (#1143), for the person and their supervisors, who both set a new account's home
      # board and wait for that board's copy (SignupCopies). Always sent to them, as {} when empty, so a cached
      # record's old list is overwritten.
      if json['permissions']['supervise']
        json['pending_signup_copies'] = SignupCopies.pending(user)
        # Which of them are a start code's full home-board copy, waited for longer (utils/board-copy.js).
        json['pending_signup_home_copies'] = SignupCopies.pending_home_copies(user)
      end
    end
        
    if json['permissions'] && json['permissions']['model']
      json['needs_billing_update'] = !!user.settings['purchase_bounced']
      json['sync_stamp'] = (user.sync_stamp || user.updated_at).utc.iso8601
      json['unread_messages'] = user.settings['unread_messages'] || 0
      json['unread_alerts'] = user.settings['unread_alerts'] || 0
      json['user_token'] = user.user_token
      json['lesson_share_token'] = user.lesson_share_token
      json['protected_image_token'] = user.protected_image_token
      json['access_methods'] = user.access_methods
      if user.settings['external_device']
        json['external_device'] = user.settings['external_device']
      end
      journal_cutoff = 2.weeks.ago.to_i
      json['vocalizations'] = (user.settings['vocalizations'] || []).select{|v| v['category'] != 'journal' || (v['ts'] && v['ts'] > journal_cutoff) }
      if json['permissions']['delete']
        json['seat_invitations'] = License.invitations_for(user)
        json['valet_login'] = true if user.valet_allowed?
        json['valet_password_set'] = true if user.settings['valet_password']
        json['valet_disabled'] = true if user.settings['valet_password'] && !user.valet_allowed?
        json['valet_long_term'] = true if user.settings['valet_long_term']
        json['valet_prevent_disable'] = true if user.settings['valet_prevent_disable']
        if user.settings['activation_settings']
          json['start_codes'] = Organization.start_codes(user)
        end
  
      else
        json['vocalizations'] = json['vocalizations'].select{|v| v['category'] != 'journal' }
      end
      if json['permissions']['supervise']
        json['sign_in_locked'] = PasswordAttempts.locked?(user)
        json['state_2fa'] = user.state_2fa
        json['external_nonce'] = ExternalNonce.for_user(user)
      end
      json['contacts'] = (user.settings['contacts'] || []).map { |c| DefaultAvatar.contact(c) }
      json['global_integrations'] = UserIntegration.global_integrations
      json['preferences'] = {}
      ::User::PREFERENCE_PARAMS.each do |attr|
        json['preferences'][attr] = user.settings['preferences'][attr]
      end
      json['has_logging_code'] = !json['preferences']['logging_code'].blank?
      json['preferences'].delete('logging_code')
      json['target_words'] = user.settings['target_words'].slice('generated', 'list') if user.settings['target_words']
      json['preferences']['home_board'] = user.settings['preferences']['home_board']
      json['home_board_key'] = user.settings['preferences'] && user.settings['preferences']['home_board'] && user.settings['preferences']['home_board']['key']
      # Omit default so setup shows "Mix of Tones" until user picks a skin; image code uses skin || 'default'
json['preferences']['skin'] = user.settings['preferences']['skin']
      json['preferences']['progress'] = user.settings['preferences']['progress']
      json['preferences']['protected_usage'] = !user.external_email_allowed?
      if json['preferences']['cookies'] == nil
        json['preferences']['cookies'] = true
      end
      if FeatureFlags.user_created_after?(user, 'word_suggestion_images')
        json['preferences']['word_suggestion_images'] = true if user.settings['preferences']['word_suggestion_images'] == nil
      end
      if json['preferences']['speak_mode_edit'] == nil
        json['preferences']['speak_mode_edit'] = !!user.supporter_role?
      end
      if json['preferences']['symbol_background'] == nil
        json['preferences']['symbol_background'] = FeatureFlags.user_created_after?(user, 'symbol_background') ? 'clear' : 'white'
      end
      json['feature_flags'] = FeatureFlags.frontend_flags_for(user)
      json['prior_avatar_urls'] = user.prior_avatar_urls
      
      json['goal'] = user.settings['primary_goal']
      json['cell_phone'] = user.settings['cell_phone'] if json['permissions']['edit']
      
      json['preferences']['sidebar_boards'] = user.sidebar_boards
      
      user.settings['preferences']['devices'] ||= {}
      nearest_device = nil
      if user.settings['preferences']['devices'].keys.length > 0
        devices = ::Device.where(:user_id => user.id, :user_integration_id => nil).order('updated_at DESC').limit(10).sort_by{|d| (d.settings['token_history'] || [])[-1] || 0 }.reverse
        last_access = devices.map(&:last_used_at).compact.max
        json['last_access'] = last_access && last_access.iso8601
        if args[:device]
          nearest_device = devices.detect{|d| d != args[:device] && d.settings['name'] == args[:device].settings['name'] && user.settings['preferences']['devices'][d.unique_device_key] }
        end
        nearest_device ||= devices.detect{|d| d.settings['token_history'] && d.settings['token_history'].length > 3 && user.settings['preferences']['devices'][d.unique_device_key] }
        if !nearest_device && user.settings['preferences']['devices'].keys.length == 2
          nearest_device ||= devices.detect{|d| user.settings['preferences']['devices'][d.unique_device_key] }
        end
        json['devices'] = devices.select{|d| !d.hidden? }.map{|d| JsonApi::Device.as_json(d, :current_device => args[:device]) }
      end
      nearest_device_key = (nearest_device && nearest_device.unique_device_key) || 'default'
      
      json['premium_voices'] = user.refresh_premium_voices
      json['premium_voices'] = {}.merge(json['premium_voices']) if json['premium_voices']
      json['premium_voices']['always_allowed'] = true if json['premium_voices'] && ((json['premium_voices']['allowed'] || 0) > 0 || (json['premium_voices']['claimed'] || []).length > 0)
      json['premium_voices'] ||= {}.merge(user.default_premium_voices)
      json['premium_voices'].delete('expired_state')
      json['preferences']['device'] = {}.merge(user.settings['preferences']['devices'][nearest_device_key] || {})
      json['preferences']['device'].delete('ever_synced')
      if args[:device] && user.settings['preferences']['devices'][args[:device].unique_device_key]
        json['preferences']['device'] = json['preferences']['device'].merge(user.settings['preferences']['devices'][args[:device].unique_device_key])
        json['preferences']['device']['id'] = args[:device].global_id
        json['preferences']['device']['name'] = args[:device].settings['name'] || json['preferences']['device']['name']
      end
      # The "Trust this Device" choice is this device's own, never borrowed from the device whose
      # preferences were copied above: nil until it is chosen here. The app keeps the offline shell only
      # when it is true (app/frontend/app/utils/offline_shell.js device_trust), and a borrowed true sent
      # back on a save would mark this device trusted without anyone choosing it (User#process_device).
      json['preferences']['device']['long_token'] = args[:device].settings['long_token'] if args[:device]
      if !args[:device] || FeatureFlags.user_created_after?(args[:device], 'browser_no_autosync')
        json['preferences']['device']['ever_synced'] ||= false
      else
        json['preferences']['device']['ever_synced'] = true if json['preferences']['device']['ever_synced'] == nil
      end
      if user.eval_account?
        json['preferences']['eval'] = user.settings['eval_reset']
      end

      json['preferences']['folder_icons'] ||= false
      json['preferences']['device']['voice'] ||= {}
      json['preferences']['device']['alternate_voice'] ||= {}
      if json['preferences']['device']['alternate_voice']['enabled']
        if json['preferences']['device']['alternate_voice']['for_scanning'] == nil
          json['preferences']['device']['alternate_voice']['for_scanning'] = true
        end
        ['for_scanning', 'for_fishing', 'for_buttons'].each do |key|
          json['preferences']['device']['alternate_voice'][key] ||= false
        end
      end

      json['prior_home_boards'] = (user.settings['all_home_boards'] || []).reverse
      if user.settings['preferences']['home_board']
        json['prior_home_boards'] = json['prior_home_boards'].select{|b| b['key'] != user.settings['preferences']['home_board']['key'] }
      end
      
      user_topics = []
      json['premium'] = user.any_premium_or_grace_period?
      json['terms_agree'] = !!user.settings['terms_agreed']
      json['subscription'] = user.subscription_hash
      set_enabled_protected_sources(json, user)
      json['organizations'] = user.organization_hash
      json['purchase_duration'] = (user.purchase_credit_duration / 1.year.to_f).round(1)
      json['pending_board_shares'] = UserLink.links_for(user).select{|l| l['user_id'] == user.global_id && l['state'] && l['state']['pending'] }.map{|link|
        {
          'user_name' => link['state']['sharer_user_name'] || (link['state']['board_key'] || '').split(/\//)[0],
          'board_key' => link['state']['board_key'],
          'board_id' => link['record_code'].split(/:/)[1],
          'include_downstream' => !!link['state']['include_downstream'],
          'allow_editing' => !!link['state']['allow_editing'],
          'pending' => !!link['state']['pending'],
          'user_id' => link['user_id']
        }
      }

      if !args[:paginated]
        extra = user.user_extra
        if extra
          json['lesson_ids'] = (extra.settings['lessons'] || []).map{|l| l['id'] }
          user_topics += extra.settings['topics'] || []
          board_tags_hash = (extra.settings['board_tags'] || {})
          tags = board_tags_hash.to_a.map(&:first).sort
          json['board_tags'] = tags if !tags.blank?
          if !board_tags_hash.blank?
            json['board_tag_map'] = board_tags_hash.transform_values { |v| v || [] }
          end
          json['focus_words'] = extra.active_focus_words
          if json['permissions']['supervise']
            soonest = nil
            (extra.settings['recent_profiles'] || {}).each do |profile_id, list|
              if list.length > 0 && (!soonest || list[-1]['added'] > soonest['added'])
                soonest = {'profile_id' => profile_id}.merge(list[-1] || {})
              end 
            end
            json['last_profile'] = soonest
          end
        end
        if json['organizations'].length > 0
          unit_ids = UserLink.links_for(user).select{|l| l['record_code'].match(/OrganizationUnit/) }.map{|l| l['record_code'].split(/:/, 2)[1] }
          OrganizationUnit.find_all_by_global_id(unit_ids).each do |unit|
            user_topics += unit.settings['topics'] || []
            json['lesson_ids'] ||= []
            json['lesson_ids'] << unit.settings['lesson']
          end
        end
  
      end
      
      supervisors = user.supervisors
      # Nested supervisees are the same fan-out as GET /users/:id/supervisees.
      # The `model` gate on this block is the LIST OWNER; each child still
      # needs an affirmative check against the caller. `limited_identity` is
      # not a redaction -- it emits name, avatar, unread counts, org_status
      # and goals.
      #
      # ROSTER identity, so listable_as_supervisee_by? ('model') rather than
      # readable_as_supervisee_by? ('supervise'), whose modeling_only conjunct
      # emptied this list for billing-lapsed supporters looking at their own
      # caseload. See User#listable_as_supervisee_by?.
      #
      # Held in its own local: `supervisees` is reassigned further down by the
      # args[:organization] branch, and the board-set block below needs the
      # AUTHORIZED list, not that one.
      caller = args[:permissions]
      scopes = PermissionScopesNormalize.for_api(caller && caller.permission_scopes)
      listable_supervisees = user.supervisees.select { |s|
        s.listable_as_supervisee_by?(caller, scopes)
      }
      supervisees = listable_supervisees
      if supervisors.length > 0
        json['supervisors'] = supervisors[0, 10].map{|u| JsonApi::User.as_json(u, limited_identity: true, supervisee: user) }
      end
      if supervisees.length > 0
        json['premium_voices']['claimed'] ||= []
        # Supervisors can download voices activated by supervisees
        supervisees.each do |sup|
          json['premium_voices']['claimed'] = json['premium_voices']['claimed'] | ((sup.settings['premium_voices'] || {})['claimed'] || [])
        end
        # org_status (for the "Communicators Need Attention" card) is set inside
        # as_json's limited_identity+supervisor branch via org_status_for, so it is
        # also present on the /supervisees index the client refetches for 10+
        # communicators. See JsonApi::User.org_status_for.
        json['supervisees'] = supervisees[0, 10].map{|u| JsonApi::User.as_json(u, limited_identity: true, supervisor: user, viewer: caller) }
        json['supervised_units'] = OrganizationUnit.supervised_units(user).map{|ou|
          {
            'id' => ou.global_id,
            'organization_id' => ou.related_global_id(ou.organization_id),
            'name' => ou.settings['name'],
            'lesson_ids' => (ou.settings['lessons'] || []).map{|l| l['id']},
          }
        }
        if json['supervised_units'].empty?
          # If a parent is supervising some communicators,
          # then they should be assigned org/unit-level lessons as well
          json['supervisee_lesson_ids'] = []
          user_ids = supervisees[0, 10].map(&:global_id)
          unit_links = UserLink.where(user_id: User.local_ids(user_ids)).select{|l| l.record_code.match(/OrganizationUnit/)}
          user_links = {}
          sup_links = {}
          ids = []
          unit_links.each do |link|
            id = link.record_code.split(/:/)[1]
            ids << id
            if link.data['type'] == 'org_unit_communicator'
              user_links[id] = true 
            elsif link.data['type'] == 'org_unit_supervisor'
              sup_links[id] = true
            end
          end
          OrganizationUnit.find_all_by_global_id(ids.uniq).each do |unit|
            if user_links[unit.global_id] && unit.settings['lesson'] && unit.settings['lesson']['types'].include?('user')
              json['supervisee_lesson_ids'] << unit.settings['lesson']['id']
            elsif sup_links[unit.global_id] && unit.settings['lesson'] && unit.settings['lesson']['types'].include?('supervisor')
              json['supervisee_lesson_ids'] << unit.settings['lesson']['id']
            end
          end
          supervisees.each do |sup|
            json['supervisee_lesson_ids'] += (sup.organization_hash.map{|h| h['lesson_ids'] || []})
          end
        end
      elsif user.supporter_role?
        json['supervisees'] = []
      end

      if json['subscription'] && json['subscription']['premium_supporter']
        json['subscription']['limited_supervisor'] = true
        # in case you get stuck on the comparator again, this is saying for anybody who signed up
        # less than 2 months ago
        json['subscription']['limited_supervisor'] = false if user.created_at > 2.months.ago 
        json['subscription']['limited_supervisor'] = false if json['subscription']['limited_supervisor'] && Organization.supervisor?(user)
        json['subscription']['limited_supervisor'] = false if json['subscription']['limited_supervisor'] && supervisees.any?{|u| u.any_premium_or_grace_period? }
      end
      
      if user.settings['user_notifications'] && user.settings['user_notifications'].length > 0
        cutoff = 6.weeks.ago.iso8601
        unread_cutoff = user.settings['user_notifications_cutoff'] || user.created_at.utc.iso8601
        json['notifications'] = user.settings['user_notifications'].select{|n| n['added_at'] > cutoff }
        json['notifications'].each{|n| n['unread'] = true if n['added_at'] > unread_cutoff }
      end
      json['read_notifications'] = false
    elsif json['permissions'] && json['permissions']['admin_support_actions']
      json['subscription'] = user.subscription_hash
      ::Device.where(:user_id => user.id).sort_by{|d| (d.settings['token_history'] || [])[-1] || 0 }.reverse
      json['devices'] = devices.select{|d| !d.hidden? }.map{|d| JsonApi::Device.as_json(d, :current_device => args[:device]) }
    elsif args[:include_subscription]
      json['subscription'] = user.subscription_hash
    end

    if json['permissions'] && json['permissions']['model'] && !args[:paginate]
      all_lesson_ids = []
      sources = {}
      json['organizations'].each{|o| 
        (o['lesson_ids'] || []).each do |id|
          all_lesson_ids << id
          sources[id] = 'org'
        end
      }
      all_lesson_ids += 
      (json['lesson_ids'] || []).each do |id|
        sources[id] = 'user'
        all_lesson_ids << id
      end
      (json['supervised_units'] || []).each{|o| 
        (o['lesson_ids'] || []).each do |id|
          sources[id] = 'unit'
          all_lesson_ids << id
        end
      }
      (json['supervisee_lesson_ids'] || []).each do |id|
        sources[id] = 'supervisee'
        all_lesson_ids << id
      end
      lessons = []
      if all_lesson_ids.length > 0
        lessons = ::Lesson.find_all_by_global_id(all_lesson_ids.uniq)
      end
      json['lessons'] = lessons.map{|l| JsonApi::Lesson.as_json(l) }
      if json['lessons'].length > 0
        json['lessons'].each{|l| l['source'] = sources[l['id']] || 'unknown' }
        json['lessons'] = ::Lesson.decorate_completion(user, json['lessons'])
      end
      json['topics'] = user_topics
    end
    
    
    if args[:limited_identity]
      json['name'] = user.settings['name']
      json['avatar_url'] = user.generated_avatar_url
      json['unread_messages'] = user.settings['unread_messages'] || 0
      json['unread_alerts'] = user.settings['unread_alerts'] || 0
      json['email'] = user.settings['email'] if args[:include_email]
      json['remote_modeling'] = !!user.settings['preferences']['remote_modeling']
      if user.settings['external_device']
        json['external_device'] = user.settings['external_device']
      end
      json['preferred_symbols'] = user.settings['preferences']['preferred_symbols']
      if args[:supervisor]
        json['edit_permission'] = args[:supervisor].edit_permission_for?(user)
        json['modeling_only'] = args[:supervisor].modeling_only_for?(user)
        # Supervisee rows and the org roster (organizations#users, org edit only), read by the
        # set-as-home dialog when a supervisee is picked.
        set_enabled_protected_sources(json, user)
        # org_status drives the supervisor home's "Communicators Need Attention"
        # card. Set here (not only in the dashboard loop) so it survives the
        # /supervisees index refetch the client runs for 10+ communicators —
        # otherwise the reload overwrites supervisees without it and the card
        # silently empties for exactly the largest caseloads.
        json['org_status'] = org_status_for(user)
        # edit_permission and modeling_only above label the listed supervisor's link, which
        # supervision-settings.hbs shows. Goal access is about the person asking: on another
        # supporter's caseload the list owner is not the caller (#1277), so callers pass
        # viewer:. Without it the supervisor is the caller, and a nil viewer gets no goals.
        goal_viewer = args.key?(:viewer) ? args[:viewer] : args[:supervisor]
        # Match Api::GoalsController#create: same scope normalization as ApplicationController#allowed?
        scopes = PermissionScopesNormalize.for_api((goal_viewer && goal_viewer.permission_scopes) || [])
        json['can_set_goals'] = !!goal_viewer && user.allows?(goal_viewer, 'set_goals', scopes)
        json['premium'] = user.any_premium_or_grace_period?
        json['skin'] = user.settings['preferences']['skin']
        json['symbols'] = user.settings['preferences']['preferred_symbols']
        # create-board-new makes a board for this communicator in their language, which needs
        # edit access (boards#create). On another supporter's caseload this follows the list
        # owner's link, but anyone listed here can already read it in preferences.home_board.
        json['locale'] = (user.settings['preferences']['home_board'] || {})['locale'] || user.settings['preferences']['locale'] if json['edit_permission'] && !args[:organization]
        json['goal'] = user.settings['primary_goal']
        # Total count + a small slice of this user's active goals so the
        # supervisor's caseload card can show a real "GOALS n" count
        # and (when more than one) render the expandable list. Capped
        # to keep the payload light — the caseload is a quick overview,
        # not the full goals page. Existing index
        # `index_user_goals_on_user_id_and_active` keeps both queries cheap.
        # Goal summaries are free-text therapy/IEP content -- FERPA education
        # records, and clinical content under HIPAA for the hospital deployments.
        # They are NOT needed to pick a communicator to model for, which is all
        # the roster row exists to support, so they hang off can_set_goals rather
        # than off the row. Without this a per-link modeling-only supporter --
        # a caller user.rb:77 explicitly bars from goals -- received up to ten
        # goal summaries immediately next to `can_set_goals: false`.
        if json['can_set_goals']
          json['goals_count'] = UserGoal.where(:user_id => user.id, :active => true).count
          json['active_goals'] = UserGoal.where(:user_id => user.id, :active => true)
            .order('"primary" DESC NULLS LAST, updated_at DESC').limit(10).map do |g|
              # Derived status — surfaces a high-level state the
              # caseload card can color-code without the supporter
              # having to open the goal detail page.
              #   'achieved'    → goal is no longer active but ended
              #   'in_progress' → started + updated within 14 days
              #   'paused'      → active but no recent updates
              #   'active'      → default (started, currently active)
              status =
                if !g.active && g.settings && g.settings['ended_at']
                  'achieved'
                elsif g.updated_at && g.updated_at > 14.days.ago
                  'in_progress'
                elsif g.settings && g.settings['started_at'].nil?
                  'paused'
                else
                  'active'
                end
              { 'id' => g.global_id, 'summary' => g.summary, 'primary' => !!g.primary, 'status' => status }
            end
          json['target_words'] = user.settings['target_words'].slice('generated', 'list') if user.settings['target_words']
          json['home_board_key'] = user.settings['preferences'] && user.settings['preferences']['home_board'] && user.settings['preferences']['home_board']['key']
        end
      elsif args[:supervisee]
        json['edit_permission'] = user.edit_permission_for?(args[:supervisee])
        json['modeling_only'] = user.modeling_only_for?(args[:supervisee])
        org_unit = (user.org_units_for_supervising(args[:supervisee]) || [])[0]
        if org_unit
          # json['organization_unit_name'] = org_unit.settings['name']
          json['organization_unit_id'] = org_unit.global_id
        end
      elsif args[:include_goal]
        json['goal'] = user.settings['primary_goal']
      end
      sub_hash = user.subscription_hash
      json['extras_enabled'] = true if sub_hash['extras_enabled']
      if args[:subscription]
        json['subscription'] = sub_hash
        json['subscription']['lessonpix'] = true if UserIntegration.integration_keys_for(user).include?('lessonpix')
      end
      if args[:organization]
        links = UserLink.links_for(user)
        org_code = Webhook.get_record_code(args[:organization])

        manager = !!links.detect{|l| l['type'] == 'org_manager' && l['record_code'] == org_code }
        sup = links.detect{|l| l['type'] == 'org_supervisor' && l['record_code'] == org_code }
        org_user = links.detect{|l| l['type'] == 'org_user' && l['record_code'] == org_code } 
        mngd = !!org_user
    
        if args[:profile_type]
          args[:cutoff] ||= args[:organization].profile_frequency(args[:profile_type])          
          link = links.detect{|l| l['type'] == (args[:profile_type] == 'supervisor' ? 'org_supervisor' : 'org_user') && l['record_code'] == org_code}
          if link && link['state']['profile_history'] && link['state']['profile_history'][0]
            if link['state']['profile_history'][0]['added'] > (Time.now - args[:cutoff]).to_i
              json['recent_org_profile'] = true
            end
          end
        end
        if args[:organization_manager]
          json['goal'] = user.settings['primary_goal']
        end
        if manager
          json['org_manager'] = args[:organization].manager?(user)
          json['org_assistant'] = args[:organization].assistant?(user)
        end
        if sup
          json['org_supervision_pending'] = args[:organization].pending_supervisor?(user)
          json['org_premium_supervisor'] = true if sup['state']['premium']
          if !json['org_supervision_pending']
            supervisees = []
            if args[:paginated]
              if !args[:org_users]
                hash = {}
                args[:organization].users.select('id', 'user_name').each{|u| hash[u.global_id] = {'id' => u.global_id, 'user_name' => u.user_name } }
                args[:org_users] ||= hash
              end
              json['org_supervisees'] = []
              user.supervised_user_ids.each{|uid| json['org_supervisees'] << args[:org_users][uid] if args[:org_users][uid] }
              json['org_supervisees'].sort_by{|u| u['user_name'] }
            else
              supervisees = args[:organization].users.select('id', 'user_name').limit(10).find_all_by_global_id(user.supervised_user_ids)
              if supervisees.length > 0
                json['org_supervisees'] = supervisees[0, 10].map{|u| 
                  {'id' => u.global_id, 'user_name' => u.user_name }
              }.sort_by{|u| u['user_name'] }
              end
            end
          end
        end
        if mngd
          json['org_pending'] = !!org_user.dig('state', 'pending')
          json['org_sponsored'] = args[:organization].sponsored_user?(user)
          json['org_eval'] = args[:organization].eval_user?(user)
          json['org_status'] = org_user['state']['status']
          json['org_status'] ||= {'state' => (user.settings['preferences'] && user.settings['preferences']['home_board'] ? 'tree-deciduous' : 'unchecked')}
          json['joined'] = user.created_at.iso8601
        end
      end
    elsif user.settings['public'] || (json['permissions'] && json['permissions']['view_detailed'])
      json['avatar_url'] = user.generated_avatar_url
      json['joined'] = user.created_at.iso8601
      json['email'] = user.settings['email'] if json.dig('permissions', 'edit')
      json.merge! user.settings.slice('name', 'public', 'description', 'details_url', 'location')
      json['pending'] = true if user.settings['pending']

      json['membership_type'] = user.any_premium_or_grace_period? ? 'premium' : 'free'
      json['membership_type'] = 'lapsed' if json['membership_type'] == 'free' && user.fully_purchased?

      json['stats'] = {}
      json['stats']['starred_boards'] = user.settings['starred_boards'] || 0
      if json['permissions'] && json['permissions']['supervise']
        brds = {}
        json['stats']['starred_board_refs'] = user.starred_board_refs
      end
      board_ids = user.board_set_ids
      # json['stats']['board_set'] = board_ids.uniq.length
      json['stats']['user_boards'] = Board.where(:user_id => user.id).select('id').limit(1)[0] ? 1 : 0
      if json['permissions'] && json['permissions']['view_detailed']
        json['stats']['board_set_ids'] = board_ids.uniq
        if json['supervisees']
          # Filtering json['supervisees'] above is not enough: board_set_ids
          # re-walks `self.supervisees` unfiltered (user.rb:1933), so the home
          # board and its whole downstream set still shipped for children whose
          # identity had just been withheld. Board ids ARE the disclosure here --
          # they are directly fetchable. Pass the authorized list through.
          json['stats']['board_set_ids_including_supervisees'] = user.board_set_ids(:include_supervisees => true, :supervisees => listable_supervisees)
        else 
          json['stats']['board_set_ids_including_supervisees'] = json['stats']['board_set_ids']
        end
      end
    end
    linked = linked_viewer?(user, json, args[:permissions])
    # Exposed for registration (COPPA): lets the client detect pending consent even if response meta is not matched.
    if linked
      json['coppa_parental_consent_pending'] = true if user.coppa_parental_consent_pending?
      json['coppa_parental_consent_revoked'] = true if user.coppa_parental_consent_revoked?
    end
    # A school handed this child back and no parent has consented yet (#1063): AI stays off.
    # Sent as true or false, so a client holding an earlier true sees the block lift, and only to
    # someone who can supervise or edit the account, since it reveals age and consent status.
    if json['permissions'] && (json['permissions']['supervise'] || json['permissions']['edit'])
      json['school_handoff_ai_blocked'] = !!user.school_handoff_blocks_ai?
    end
    # EU registration / AI parental-consent flags (GDPR Art. 8 AI enablement). Linked viewers
    # only: the AI gate reads them from currentUser, which speak mode loads through users#show
    # with the signed-in supporter's permissions (services/app-state.js:2374).
    if linked
      country = user.registration_country
      json['country'] = country if country.present?
      json['under_16'] = true if user.under_16?
      json['eu_under_16'] = true if user.eu_under_16?
      json['eu_ai_parental_consent_pending'] = true if user.eu_ai_parental_consent_pending?
      json['eu_ai_parental_consent_active'] = true if user.eu_ai_parental_consent_active?
    end
    # Compliance Kernel profile (self / detailed view only when flag ON).
    if FeatureFlags.compliance_workflow_kernel_enabled? &&
       json['permissions'] && json['permissions']['model']
      profile = user.compliance_profile
      json['compliance'] = profile.to_h if profile
    end
    # EU AI Act Article 50(1) disclosure gate + acknowledgement state (Phase 3, F1/F2).
    # SELF ONLY. Scoped to permissions['model'] for two independent reasons:
    #
    # 1. Cost. EuJurisdiction.disclosure_required? resolves the user's managing
    #    organization, and Organization.attached_orgs / find_by_global_id are NOT
    #    cached (concerns/global_id.rb) even though UserLink.links_for is. Emitting
    #    these unconditionally put an org lookup on every serialized user, including
    #    limited-identity list rows -- and org user lists paginate at up to 500 per
    #    page (organizations_controller#users) with 10 more nested supervisees per
    #    row. That was a straight N+1 on a path that previously did no org lookup.
    # 2. Scope. Every consumer of these fields is the session user reading its own
    #    state: the Ember gate (utils/article50_gate.js) reads appState.currentUser,
    #    and appState.feature_flags is itself computed from currentUser. A supervisor
    #    never needs a supervisee's disclosure state -- eval narration gates on the
    #    clinician, deliberately (see eval-comprehensive-runner.js), and the
    #    server-side backstop in boards_controller reads @api_user directly rather
    #    than trusting anything serialized here.
    #
    # WITHIN that scope the pair is still assigned UNCONDITIONALLY (unlike the
    # neighbouring '= true if' flags): the gate must distinguish "not required"
    # (false) from "absent" (D-04, 03-02-PLAN Task 2). Absent now means exactly one
    # thing -- "not the session user" -- and needsAcknowledgement() reads a missing
    # field as falsy, which fails toward not prompting a user we have no state for.
    if json['permissions'] && json['permissions']['model']
      json['article_50_disclosure_required'] = EuJurisdiction.disclosure_required?(user)
      json['article_50_disclosure_shown'] = user.article_50_disclosure_shown?
    end
    # AI data-sharing consent (#1136): only the account itself is told, so nobody
    # else is offered a way to agree while looking at this account. `route` says who
    # can give it: the account ('self'), its district ('organization') or a parent
    # or guardian ('parent').
    if own_record?(user, args[:permissions])
      json['ai_consent_required'] = FeatureFlags.ai_consent_blocks_ai_for?(user)
      json['ai_consent_route'] = if Organization.ai_consent_orgs_for(user).any?
        'organization'
      elsif user.ai_consent_parent_route?
        'parent'
      else
        'self'
      end
      json['ai_consent_disclosures_version'] = LingoLinq::AiConsentDisclosures::CURRENT_VERSION
    end
    # Prefill Resend modal after reload (edit only; account holder entered this address).
    if user.eu_ai_parental_consent_pending? && json['permissions'] && json['permissions']['edit']
      pe = user.settings.dig('eu_ai_parental_consent', 'parent_email')
      json['eu_ai_parental_consent_parent_email'] = pe if pe.present?
    end
    json
  end

  # The protected symbol libraries (lessonpix, pcs, symbolstix) this user may use, exactly as the
  # server enforces them (User#enabled_protected_sources, Board#swap_images), for the client's
  # symbol-library choices (app/frontend/app/utils/symbol-access.js). The user's OWN access
  # (false): copies are swapped as the copy's owner or the caller, never the union of a
  # supervisor's supervisees. Left out when it cannot be computed (an unreadable stored LessonPix
  # password makes Uploader.lessonpix_credentials raise), so one account never breaks a record,
  # a supervisor's JSON or a roster page; the client then falls back to the extras rule.
  def self.set_enabled_protected_sources(json, user)
    json['enabled_protected_sources'] = user.enabled_protected_sources(false)
  rescue StandardError => e
    Rails.logger.warn("enabled_protected_sources omitted for #{user.global_id}: #{e.class}")
    json.delete('enabled_protected_sources')
  end

  # Derive a communicator's org_status for the supervisor-facing views (the
  # dashboard "Communicators Need Attention" card AND the /supervisees index that
  # the client refetches once a supervisor has 10+ communicators). Uses the
  # explicit org_user status when set; otherwise derives one from setup:
  # 'tree-deciduous' (making progress) when a home board is set, else
  # 'no-home-board' so the card can name WHY they need attention. Always a hash
  # like {'state' => '<status-id>', ...} — the contract every org_status consumer
  # reads (dashboard_sections.js, user-status.js, json_api/user.rb org branch).
  def self.org_status_for(user)
    status_link = UserLink.links_for(user).detect{|l| l['type'] == 'org_user' && l['state'] && l['state']['status'] }
    (status_link ? status_link['state']['status'] : nil) ||
      {'state' => (user.settings['preferences'] && user.settings['preferences']['home_board'] ? 'tree-deciduous' : 'no-home-board')}
  end
end
