module FeatureFlags
  # TODO: remove unused feature flags after like December 2019
  # NOTE: 'customize_menu' is currently registered in BOTH lists below —
  # it ships ON for everyone temporarily during the current testing
  # window (per Scot #1 review + Traci's direction 2026-05-27). When
  # testing is complete and we move to the canonical "off by default,
  # beta opt-in per user" pattern, REMOVE 'customize_menu' from
  # ENABLED_FRONTEND_FEATURES (keeping it in AVAILABLE_FRONTEND_FEATURES)
  # so it switches to a per-user-flag. See:
  # app/frontend/app/templates/user/board-detail.hbs ({{#if … customize_menu}})
  # app/frontend/app/controllers/user/board-detail.js set_speak_menu_item_hidden
  AVAILABLE_FRONTEND_FEATURES = ['subscriptions', 'assessments', 'custom_sidebar',
              'canvas_render', 'snapshots', 'enable_all_buttons',
              'video_recording', 'goals', 'app_connections', 'translation', 'geo_sidebar',
              'modeling', 'edit_before_copying', 'core_reports', 'lessonpix',
              'audio_recordings', 'fast_render', 'badge_progress', 'board_levels', 'premium_symbols',
              'find_multiple_buttons', 'new_speak_menu', 'native_keyboard', 'inflections_overlay',
              'app_store_purchases', 'emergency_boards', 'evaluations', 'swipe_pages',
              'app_store_monthly_purchases', 'ios_head_tracking', 'vertical_ios_head_tracking',
              'auto_inflections', 'remote_modeling', 'focus_word_highlighting', 'profiles',
              'skin_tones', 'lessons', 'other_menu', 'shallow_clones', 'ai_board_generation',
              'ai_word_prediction', 'ai_board_suggestions', 'ai_symbol_search',
              'ai_compliance_logging', 'supervisor_consent_flow', 'product_telemetry',
              'telemetry_admin_panel',
              'tarheel_reader', 'auth_spa_transition', 'google_sso', 'quick_screen_eval',
              'comprehensive_eval_ai', 'multi_user_board_import', 'customize_menu',
              'home_tour', 'paste_html_import', 'coughdrop_url_import', 'catalog_board_prefetch',
              'background_board_prefetch',
              'portrait_orientation_overlay', 'signup_default_library_boards',
              'english_first_board_generation', 'signup_spanish_library_boards',
              'eval_single_library',
              'dashboard_drag_layout', 'boards_page_owner_dedup', 'edit_sidebar',
              'sidebar_buttons', 'visual_scenes',
              # RETIRED 2026-09-18: 'boards_side_by_side_layout' was registered here. The
              # Boards page offered a selector between SIDE-BY-SIDE and TOP-DOWN so the two
              # arrangements could be compared on the real page. The answer is that each one
              # suits a different amount of room, so the arrangement is now decided by width
              # (app/frontend/app/styles/app.scss, `@media (max-width: 900px)` on the split
              # rule) and is an inherent part of the page rather than a feature. Do not
              # re-register it: membership here is the hard ceiling that would advertise a
              # control the page no longer has. The remaining plumbing
              # (components/boards-layout-toggle.js, the `boards_layout` preference,
              # utils/boards_layout_state.js) is unreferenced by this flag; see
              # spec/lib/feature_flags_spec.rb "boards_side_by_side_layout (retired)".
              'sentence_bar_editing',
              'text_symbol_fallback',
              # IN PROGRESS, OFF FOR EVERYONE (2026-09-28): 'board_category_grouping' was
              # registered here. Board-detail Fitzgerald category grouping renders a board's
              # buttons inside per-category panels instead of the uniform grid, with a
              # user-orderable category sequence. It MOVES vocabulary out of the cells a user
              # has built positional motor memory on, and it is not finished, so it is out of
              # BOTH lists: membership here is the ceiling that the default Setting, canary,
              # beta opt-in and org features are all intersected with
              # (lib/system_feature_settings.rb), so any entry here could switch it on.
              # With the flag absent the edit page's Categorize button opens a Coming Soon page
              # (app/frontend/app/components/board-categorize-coming-soon.hbs) and every board
              # renders the uniform grid, including for users whose saved
              # preferences.board_category_grouping says enabled. The code, the preference and
              # its sanitizer are kept for when the work resumes; re-register it here only
              # (beta opt-in), not in ENABLED. Pinned by spec/lib/feature_flags_spec.rb.
              # User#sanitize_board_category_grouping! stores "on" as off without this flag; new users
              # default off. Saved values are not reset on deploy (that migration was removed
              # 2026-10-01) and are inert while the flag is off, so run BoardCategoryGroupingReset.run
              # (lib/board_category_grouping_reset.rb) before re-registering the flag. Also
              # note that registering it here alone reaches more than beta opt-in: canary users
              # get every AVAILABLE flag not in DISABLED_CANARY_FEATURES, and a stored
              # default/org Setting that still lists it switches it on for everyone
              # (lib/system_feature_settings.rb:6-30). Add it to DISABLED_CANARY_FEATURES and
              # check the stored Settings first.
              # Per-user session resume: return a user to the page they were last
              # on when they log back in. Communicator-only accounts are exempt by
              # design (they always land on their board). Read by
              # app/frontend/app/routes/index.js#afterModel; the recording side
              # (utils/session_history.js) runs regardless so flipping this on
              # takes effect immediately.
              'session_resume', 'disable_transcription_alternatives', # inverted: ON turns transcription language hints OFF (read only by lib/speech_language.rb); never add it to ENABLED
              # Supporter-facing "Viewing <communicator>'s account" pill, fixed to
              # the upper-left of any page that isn't the supporter's own. Read by
              # app-state#supervising_context; with it OFF the computed returns
              # null and the component renders nothing at all.
              'supervising_context_banner',
              # EU launch (GDPR Art. 8): make the registration parental-consent
              # age gate jurisdiction-aware (EU under-16 vs default under-13).
              # AVAILABLE-only => OFF for everyone by default; with it OFF the
              # registration flow is identical to today. Add to
              # ENABLED_FRONTEND_FEATURES to activate (see eu_consent_age_enabled?).
              'eu_consent_age',
              # EU AI Act Article 50(1) first-AI-use disclosure modal (Art50 Phase 5,
              # RLL-01). Reaches the client via frontend_flags_for(user) on the gate
              # SUBJECT (art50Subject = sessionUser, the authenticated account),
              # which is the ONLY input utils/article50_gate.js#needsAcknowledgement
              # reads before it will show the modal. Do not read
              # appState.feature_flags here: that computed is derived from
              # currentUser and in speak mode is the communicator. CAUTION, corrected 2026-08-25: AVAILABLE-only describes the
              # ENABLED_FRONTEND_FEATURES default, not production. Production resolves the
              # effective list through SystemFeatureSettings.effective_enabled_for, where a
              # default_enabled_features DB Setting REPLACES ENABLED_FRONTEND_FEATURES
              # (system_feature_settings.rb:11). Membership in THIS constant
              # (AVAILABLE_FRONTEND_FEATURES) is a hard CEILING the Setting is intersected
              # against (`stored & AVAILABLE_FRONTEND_FEATURES`, system_feature_settings.rb:9):
              # removing 'article_50_disclosure' from this list would silently TURN OFF the
              # live production disclosure. Do not treat this list as inert against production. A direct
              # audited read on 2026-08-23 found article_50_disclosure PRESENT in that
              # Setting and feature_enabled_for? true for all 34 then-existing accounts.
              # So the Phase 3/4 disclosure path is LIVE in production, NOT inert -- an
              # earlier version of this comment said it "stays inert", which was true of
              # this file and false of the running system. An org's
              # settings['enabled_features'] still wins over the default row (even when
              # empty), so a district override can disable it for that org's users.
              # The 2026-08-02 release gate's OUTCOME is satisfied in the current
              # production Setting; whether it was discharged by the explicit sign-off
              # the gate required is unrecoverable, since Setting carries no version
              # history. Do NOT blanket-enable here; change the Setting deliberately.
              # See docs/legal/2026-08-23_article-50-production-flag-verification.md.
              'article_50_disclosure',
              # Privacy Compliance Kernel (lib/compliance/): segment + jurisdiction +
              # digital-consent-age profile. AVAILABLE-only => OFF by default so
              # registration / EuJurisdiction / coppa_consent_age stay identical to
              # today. Add to ENABLED_FRONTEND_FEATURES to persist settings.compliance
              # and expose Compliance::Profile in user JSON / domain_settings.
              'compliance_workflow_kernel',
              # Recipient SMS opt-in page (TCPA/CTIA). AVAILABLE-only => OFF by
              # default. The public page and invite minting check
              # FeatureFlags.sms_recipient_consent_enabled?(communicator), which
              # follows frontend_flags_for (beta opt-in / system settings), not a
              # blanket ENABLED_FRONTEND_FEATURES on. Do not add this flag to
              # ENABLED until rollout. The recipient has no account; the
              # communicator's flag gates their invite links.
              'sms_recipient_consent', 'updates_pill', 'multilingual_grammar', 'location_maps', # location_maps: session-location maps on the stats and log pages; AVAILABLE-only and in DISABLED_CANARY_FEATURES, so OFF for everyone including canary users. multilingual_grammar: RESERVED for schema-2 language data (db/language/, lib/language/schema2_generator.rb). AVAILABLE-only => OFF by default, except for canary users: the canary pool gets every AVAILABLE flag not in DISABLED_CANARY_FEATURES unless a stored canary list says otherwise (lib/system_feature_settings.rb canary_enabled_features). Nothing reads this flag or the generated files yet, so turning it on changes nothing today; the first reader must gate on it, keep English unchanged when it is off, and add it to DISABLED_CANARY_FEATURES or check the canary setting. Kept on this line so later lines keep the numbers the capability ledger cites.
              # 'compressed_view' (Compressed View, a per-user density preference toggled from
              # the View menu) was registered here until 2026-10-10, when the feature was removed
              # from the project. A stored preference value is left in place and read by
              # nothing (no backfill was landed). These lines stay as a
              # note so the line numbers below, which docs/legal/CAPABILITY_LEDGER.md cites, do
              # not move.
              ]
  ENABLED_FRONTEND_FEATURES = ['subscriptions', 'assessments', 'custom_sidebar', 'snapshots',
              'video_recording', 'goals', 'modeling', 'geo_sidebar', 'edit_before_copying',
              'core_reports', 'lessonpix', 'translation', 'fast_render',
              'audio_recordings', 'app_connections', 'enable_all_buttons', 'badge_progress',
              'premium_symbols', 'board_levels', 'native_keyboard', 'app_store_purchases',
              'find_multiple_buttons', 'new_speak_menu', 'swipe_pages', 'inflections_overlay',
              'ios_head_tracking', 'emergency_boards', 'evaluations',
              'vertical_ios_head_tracking', 'remote_modeling', 'auto_inflections', 'focus_word_highlighting',
              'skin_tones', 'lessons', 'profiles', 'other_menu', 'ai_board_generation', 'ai_word_prediction',
              'eval_single_library',
              'google_sso', 'quick_screen_eval', 'multi_user_board_import',
              'customize_menu', # TEMPORARY: forced ON for everyone during testing. Before production go-live, gate for staged rollout — return to AVAILABLE-only (beta opt-in per user) instead of blanket-ON (see the rollout policy above AVAILABLE_FRONTEND_FEATURES).
              'home_tour', # Default ON, PERMANENTLY — do NOT remove from this list. This was a temporary spike entry (2026-05-27), but the guided tour is now the ONBOARDING PATH, not a preview: the setup wizard was retired on 2026-08-15 (routes/setup.js blanket-redirects, and the Extras card / org-People toast / user-index action that reached it are gone), and the `intro` action's self-serve branch (components/dashboard/authenticated-view.js#intro) sets `auto_open_home_tour`, which only <GuidedTour /> consumes — and app-navbar-authenticated-inner.hbs gates that component on THIS flag. Removing it would leave a self-managing user who clicks "Learn about LingoLinq" in Getting Started bounced to the dashboard with no onboarding at all. Kept registered so it stays available for rollback through system feature settings, same as text_symbol_fallback below. Pinned by spec/lib/feature_flags_spec.rb.
              'portrait_orientation_overlay', # TEMPORARY (2026-05-29): forced ON for everyone to validate the ≤640px landscape-orientation overlay + immersive tool consolidation in the browser. Before production go-live, gate for staged rollout — return to AVAILABLE-only (beta opt-in per user) instead of blanket-ON, per the rollout policy above AVAILABLE_FRONTEND_FEATURES.
              'background_board_prefetch',
              'signup_default_library_boards', 'english_first_board_generation',
              'dashboard_drag_layout', # TEMPORARY (2026-06-09): forced ON for everyone pre-production to validate the Getting Started drag-to-swap home layout. Before production go-live, gate for staged rollout — return to AVAILABLE-only (beta opt-in per user) instead of blanket-ON, per the rollout policy above AVAILABLE_FRONTEND_FEATURES.
              'edit_sidebar', # TEMPORARY (2026-06-25): forced ON for everyone so Traci can validate the speak-mode "Edit Sidebar" panel in the browser. Before production go-live, gate for staged rollout — return to AVAILABLE-only (beta opt-in per user) instead of blanket-ON, per the rollout policy above AVAILABLE_FRONTEND_FEATURES.
              'sentence_bar_editing', # TEMPORARY (2026-06-27): forced ON for everyone to validate the speak-bar active-edit controls (remove + reorder chips) in the browser. Before production go-live, gate for staged rollout — return to AVAILABLE-only (beta opt-in per user) instead of blanket-ON, per the rollout policy above AVAILABLE_FRONTEND_FEATURES.
              'supervisor_consent_flow', # TEMPORARY (2026-08-12): forced ON for everyone to validate supervisor→communicator consent invites (request by username/email + approve). Before production go-live, gate for staged rollout — return to AVAILABLE-only (beta opt-in per user) instead of blanket-ON, per the rollout policy above AVAILABLE_FRONTEND_FEATURES.
              'text_symbol_fallback', # Default ON so imported OBF text-only buttons render their labels as symbols; keep registered for rollback through system feature settings.
              # IN PROGRESS (2026-09-28): 'board_category_grouping' is no longer forced ON; it is off for everyone. See the note in AVAILABLE_FRONTEND_FEATURES above.
              'supervising_context_banner', # ON for everyone, production included (Traci 2026-11-29): the supporter "Viewing X's account" pill. Originally forced ON 2026-08-09 for browser validation; kept ON as a shipped default, not a temporary one. Production reads the stored System Settings list, which must include it.
              # 'compressed_view' was forced ON here for evaluation until 2026-10-10, when the feature was removed (see the note in AVAILABLE_FRONTEND_FEATURES). Kept as a line so the numbers below do not move.
              'session_resume', # TEMPORARY (2026-08-09): forced ON for everyone to validate per-user session resume in the browser. Before production go-live, gate for staged rollout — return to AVAILABLE-only (beta opt-in per user) instead of blanket-ON, per the rollout policy above AVAILABLE_FRONTEND_FEATURES.
              'updates_pill'] # ON for everyone, production included (Traci 2026-11-29): the Card-view Updates pill (primary nav -> the user's notes log, with the unread counter classic already shows on its Updates tab). Originally forced ON 2026-09-14 for browser validation; kept ON as a shipped default, not a temporary one. Production reads the stored System Settings list, which must include it. Removing it stops the pill rendering, returns the nav to its other items, and `?nav=home` on the logs page no longer marks a rail row as current. Read by components/user-pill-nav.hbs (the one primary nav; the home dashboard's own nav was retired 2026-09-21), utils/primary_nav.js and utils/basic_landing.js, and by the account rail's current-row logic (components/account-rail.js, controllers/application.js).
  DISABLED_CANARY_FEATURES = ['location_maps']
  FEATURE_DATES = {
    'word_suggestion_images' => 'Jan 21, 2017',
    'hidden_buttons' => 'Feb 2, 2017',
    'browser_no_autosync' => 'Feb 22, 2017',
    'folder_icons' => 'Mar 7, 2017',
    'symbol_background' => 'May 10, 2017',
    'new_index' => 'Feb 17, 2018',
    'click_buttons' => 'May 1, 2019',
    'token_refresh' => 'July 4, 2019',
    'battery_sounds' => 'February 25, 2020',
    'auto_capitalize' => 'May 1, 2021',
    'utterance_interruptions' => 'May 15, 2021',
    'utterance_core_access' => 'May 1, 2021',
    'recent_cleared_phrases' => 'Sep 1, 2021',
    'skin_tones' => 'Feb 14, 2022',
    'ai_board_generation' => 'Feb 1, 2026',
    'ai_word_prediction' => 'Feb 21, 2026',
    'ai_board_suggestions' => 'Feb 21, 2026',
    'ai_symbol_search' => 'Feb 21, 2026',
    'ai_compliance_logging' => 'Feb 21, 2026',
    'supervisor_consent_flow' => 'Mar 22, 2026',
    'tarheel_reader' => 'Apr 14, 2026',
    'auth_spa_transition' => 'Apr 25, 2026',
    'google_sso' => 'May 18, 2026',
    'quick_screen_eval' => 'May 9, 2026',
    'comprehensive_eval_ai' => 'May 12, 2026',
    'multi_user_board_import' => 'May 15, 2026',
    'compliance_workflow_kernel' => 'Jul 23, 2026',
    'text_symbol_fallback' => 'Jul 28, 2026'
  }
  AI_FEATURES = %w[ai_board_generation ai_word_prediction ai_board_suggestions
                   ai_symbol_search ai_compliance_logging comprehensive_eval_ai].freeze
  # Per-user preference keys that require an explicit true when the master
  # ai_features_enabled pref is on. Other AI_FEATURES follow the master only.
  USER_PREF_AI_FEATURES = %w[ai_board_generation ai_word_prediction
                             ai_board_suggestions ai_symbol_search].freeze
  def self.frontend_flags_for(user)
    flags = {}
    enabled_list = SystemFeatureSettings.effective_enabled_for(user)
    canary_list = SystemFeatureSettings.canary_enabled_features
    beta_list = SystemFeatureSettings.beta_opt_in_features
    user_flags = user && user.settings && user.settings['feature_flags']
    AVAILABLE_FRONTEND_FEATURES.each do |feature|
      if enabled_list.include?(feature)
        flags[feature] = true
      elsif user_flags && user_flags[feature] && beta_list.include?(feature)
        flags[feature] = true
      elsif user_flags && user_flags['canary'] && canary_list.include?(feature)
        flags[feature] = true
      end
    end
    flags
  end
  
  def self.user_created_after?(user, feature)
    return false unless FEATURE_DATES[feature]
    date = Date.parse(FEATURE_DATES[feature]) rescue Date.today
    created = (user.created_at || Time.now).to_date
    return !!(created >= date)
  end
  
  def self.feature_enabled_for?(feature, user)
    flags = frontend_flags_for(user)
    !!flags[feature]
  end

  # Kill-switch for LL-90045bb29c option (b): whether User#lesson_share_token MINTS the new
  # expiring token (default) or reverts to the legacy permanent user_token. Accept points
  # (User.find_by_lesson_share_token) always accept BOTH formats, so this only controls what
  # NEW lesson/board share URLs embed, never what resolves. Default is ON (the hardening);
  # set EXPIRING_LESSON_SHARE_TOKENS=off (or 0/false/no) in the environment to revert
  # construction to the legacy token in one switch, no code deploy.
  def self.expiring_lesson_share_tokens_enabled?(_user = nil)
    return false if ENV['EXPIRING_LESSON_SHARE_TOKENS'].to_s =~ /^(0|false|no|off)$/i
    true
  end

  # Server-side gate for copying default vocab boards into new user libraries.
  def self.signup_default_library_boards_enabled?(_user = nil)
    return true if ENV['SIGNUP_DEFAULT_LIBRARY_BOARDS'].to_s =~ /^(1|true|yes)$/i
    list = _user ? SystemFeatureSettings.effective_enabled_for(_user) : SystemFeatureSettings.default_enabled_features
    list.include?('signup_default_library_boards')
  end

  def self.signup_spanish_library_boards_enabled?(user = nil)
    return true if ENV['SIGNUP_SPANISH_LIBRARY_BOARDS'].to_s =~ /^(1|true|yes)$/i
    list = user ? SystemFeatureSettings.effective_enabled_for(user) : SystemFeatureSettings.default_enabled_features
    return false unless list.include?('signup_spanish_library_boards')
    return true unless user
    prefs = user.settings && user.settings['preferences']
    locale = (prefs && prefs['locale']) || (user.settings && user.settings['locale'])
    locale.to_s.match?(/^es/i)
  end

  # Check if AI features are allowed for a user's organization.
  # Organizations can opt out of all AI processing (required for FERPA/HIPAA compliance).
  def self.ai_enabled_for?(user)
    return true unless user
    org = user.respond_to?(:managing_organization) ? user.managing_organization : nil
    org ||= user.respond_to?(:organization) ? user.organization : nil
    return true unless org
    return false if org.respond_to?(:settings) && org.settings && org.settings['disable_ai_features']
    true
  end

  # Check if a specific AI feature is enabled for a user (combines feature flag +
  # org opt-out + COPPA / EU under-16 parental gates + per-user AI prefs).
  def self.ai_feature_enabled_for?(feature, user)
    return false unless AI_FEATURES.include?(feature)
    return false unless ai_enabled_for?(user)
    return false if coppa_blocks_ai_for?(user)
    return false if eu_under16_blocks_ai_for?(user)
    return false unless user_pref_allows_ai?(feature, user)
    feature_enabled_for?(feature, user)
  end

  # Legacy: injects domain_settings.coppa_consent_age (13 vs 16) when enabled.
  # Registration signup parental consent is ALWAYS under-13 (COPPA account
  # activation) and does not consume this flag. GDPR Art. 8 for EU under-16 is
  # handled post-signup via settings['eu_ai_parental_consent'] (AI prefer-gate),
  # not by blocking account creation. Keep OFF (AVAILABLE-only) unless a
  # non-registration consumer needs the injected age.
  def self.eu_consent_age_enabled?
    ENABLED_FRONTEND_FEATURES.include?('eu_consent_age')
  end

  # Compliance Kernel (lib/compliance/). AVAILABLE-only until rollout; when OFF,
  # User#process_params skips settings['compliance'] persistence and serializers
  # omit the compliance profile blob.
  def self.compliance_workflow_kernel_enabled?
    ENABLED_FRONTEND_FEATURES.include?('compliance_workflow_kernel')
  end

  # Recipient SMS consent page and invite minting. AVAILABLE-only; ON when the
  # communicator's frontend flags include it (beta opt-in or system settings).
  def self.sms_recipient_consent_enabled?(user)
    return false unless user
    !!frontend_flags_for(user)['sms_recipient_consent']
  end

  # COPPA Final Rule (16 CFR 312.5) hard-gate. Default ON.
  # Set COPPA_AI_HARD_GATE=false in env for emergency rollback only.
  def self.coppa_ai_hard_gate_enabled?
    ENV['COPPA_AI_HARD_GATE'].to_s.downcase != 'false'
  end

  # Returns true when AI calls must be blocked for this user: COPPA parental consent is pending, or a
  # school handed a child's account back and no parent has consented yet (User#school_handoff_blocks_ai?).
  # Used by every AI call site as a short-circuit before PiiScrubber and any provider request.
  def self.coppa_blocks_ai_for?(user)
    return false unless coppa_ai_hard_gate_enabled?
    return false unless user
    return false unless user.respond_to?(:coppa_parental_consent_blocks_access?)
    user.coppa_parental_consent_blocks_access? || (user.respond_to?(:school_handoff_blocks_ai?) && user.school_handoff_blocks_ai?)
  end

  # AI data-sharing consent hard-gate (#1136). Default ON.
  # Set AI_CONSENT_HARD_GATE=false in env for emergency rollback only.
  def self.ai_consent_hard_gate_enabled?
    ENV['AI_CONSENT_HARD_GATE'].to_s.downcase != 'false'
  end

  # True when AI calls must be blocked for this account because no current AI
  # data-sharing consent covers it. Checked at every AI call site, before any cache
  # read, PiiScrubber call or provider request.
  # - An account a district manages (an accepted org_user attachment) is covered by
  #   the district's own authorization, and only by that: every such district must
  #   have a current, unrevoked one (Organization#ai_authorized?).
  # - Any other account is covered by its own record (User#ai_consent_granted?).
  # A nil user is not blocked here, the same as coppa_blocks_ai_for?: there is no
  # account whose consent could be read.
  def self.ai_consent_blocks_ai_for?(user)
    return false unless ai_consent_hard_gate_enabled?
    return false unless user
    orgs = Organization.ai_consent_orgs_for(user)
    return !orgs.all?(&:ai_authorized?) if orgs.any?
    return true unless user.respond_to?(:ai_consent_granted?)
    !user.ai_consent_granted?
  end

  # EU under-16 AI parental-consent hard-gate. Default ON.
  # Set EU_AI_PARENTAL_HARD_GATE=false in env for emergency rollback only.
  def self.eu_ai_parental_hard_gate_enabled?
    ENV['EU_AI_PARENTAL_HARD_GATE'].to_s.downcase != 'false'
  end

  # True when AI must be blocked because the user is EU under-16 without active
  # parental consent for AI enablement.
  def self.eu_under16_blocks_ai_for?(user)
    return false unless eu_ai_parental_hard_gate_enabled?
    return false unless user
    return false unless user.respond_to?(:eu_under_16?)
    return false unless user.respond_to?(:eu_ai_parental_consent_active?)
    user.eu_under_16? && !user.eu_ai_parental_consent_active?
  end

  # The ONE boolean vocabulary for AI preference values. Both the read gate below
  # and the write path (User.normalize_ai_preference_value, which delegates here)
  # use it, so a value that can be WRITTEN as an opt-out is always READ as one.
  #
  # These lists must stay in sync with the JS mirror in
  # app/frontend/app/utils/ai_feature_gate.js.
  AI_PREF_TRUE_VALUES = [true, 'true', '1', 1].freeze
  AI_PREF_FALSE_VALUES = [false, 'false', '0', 0].freeze

  # Interpret a stored AI preference: true, false, or nil when the value records
  # no recognizable decision.
  #
  # Ruby keeps the two lists from colliding on their own: `1 == true` and
  # `0 == false` are both false, so a numeric value can only ever match the list
  # it is written in.
  def self.ai_pref_value(val)
    return true if AI_PREF_TRUE_VALUES.include?(val)
    return false if AI_PREF_FALSE_VALUES.include?(val)
    nil
  end

  # Per-user AI preference gate. AI features are OFF until they are turned on for
  # the account, the same default as usage logging (product direction 2026-09-30).
  # - No user, no preferences Hash, or master (ai_features_enabled) ABSENT (nil)
  #   => off.
  # - Master an explicit opt-out (false/'false'/0/'0') => block all AI.
  # - Master PRESENT but unrecognized ("", "maybe", a stray Hash) => block all
  #   AI. A value we cannot read is not consent.
  # - Master an explicit opt-in => USER_PREF_AI_FEATURES additionally require
  #   prefs[feature] == true; other AI_FEATURES follow the master.
  #
  # The unrecognized-master case fails CLOSED on purpose, and that decision cost
  # a review cycle to get right. Production holds 9 of 31 users with master=""
  # (blocked from board generation), and the tempting fix — read "" as "never
  # decided" and grandfather it — converts an unreadable value into an ALLOW.
  # PaperTrail cannot say how those rows reached ""; `object_changes` is absent
  # from the schema and `reify` raises on secure_serialize'd settings, so the
  # intent behind the value is not merely unknown, it is unrecoverable. (Absent
  # was grandfathered as allowed until 2026-09-30; it is now off, like "".)
  # The recovery path is the user checking the box in preferences, which writes
  # a real boolean — an affirmative act, which is what consent has to be.
  #
  # A blank per-feature CHILD key under an explicitly-true master is likewise
  # BLOCKED: that state is an INCOMPLETE opt-in, and reading it as permission
  # would manufacture consent for a specific AI feature the user never gave.
  def self.user_pref_allows_ai?(feature, user)
    return false unless user
    prefs = user.settings && user.settings['preferences']
    return false unless prefs.is_a?(Hash)
    master = prefs['ai_features_enabled']
    return false if master.nil?
    # `unless == true` (not `if == false`) so that BOTH an explicit opt-out and
    # an unrecognized value deny, and they deny for EVERY AI feature. An earlier
    # revision returned only on an explicit false, which let an unrecognized
    # master fall through to the line below and allow the two features outside
    # USER_PREF_AI_FEATURES — one of which is comprehensive_eval_ai, narration
    # over student assessment data.
    #
    # Read through the shared vocabulary, NOT a literal `master == false ||
    # master.to_s == 'false'`. That narrower test missed the numeric forms: a
    # stored 0 or "0" is neither nil nor equal to false, so it read as allowed.
    return false unless ai_pref_value(master) == true
    return true unless USER_PREF_AI_FEATURES.include?(feature.to_s)
    # The child must be an explicit opt-IN. nil (absent, blank, or unrecognized)
    # is an INCOMPLETE opt-in and stays blocked.
    ai_pref_value(prefs[feature.to_s]) == true
  end
end
