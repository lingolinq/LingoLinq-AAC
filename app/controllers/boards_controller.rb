class BoardsController < ApplicationController
  before_action :load_chart_scripts_for_ember_shell,
                only: %i[index about board user lesson utterance]
  before_action :allow_public_pages_in_search

  def index
    @meta_record = OpenStruct.new
    @meta_record.title = "LingoLinq - Every voice should be heard"
    @meta_record.summary = "Let's help those with complex communication needs make their voices heard, using good technology that actually makes things easier and supports everyone in helping the individual succeed."
    if !@domain_overrides['settings']['full_domain']
      @meta_record.title = @domain_overrides['settings']['app_name']
      @meta_record.summary = "#{@domain_overrides['settings']['app_name']} is a flexible AAC application"
    end
    @meta_record.link = "#{request.protocol}#{request.host_with_port}/"
    @meta_record.created = Time.parse("Jan 1 2014").iso8601
    @meta_record.updated = Time.now.iso8601
    if request.headers['Accept'] == 'image/*'
      redirect_to '/images/logo-small.png'
    end
    
  end
  
  def about
    @meta_record = OpenStruct.new
    @meta_record.title = "About LingoLinq"
    @meta_record.summary = "Why \"LingoLinq\"? The name LingoLinq comes from linking language to the people who need it most. If you're new to the world of augmentative communication, just about every part of it feels intimidating."
    if !@domain_overrides['settings']['full_domain']
      @meta_record.title = "About #{@domain_overrides['settings']['app_name']}"
      @meta_record.summary = "A little information about the #{@domain_overrides['settings']['app_name']} AAC application"
    end
    @meta_record.link = "#{request.protocol}#{request.host_with_port}/about"
    @meta_record.created = Time.parse("Jan 1 2014").iso8601
    @meta_record.updated = Time.now.iso8601
    render :index
  end
  
  def terms
    @meta_record = OpenStruct.new
    @meta_record.title = "Terms of Service - LingoLinq"
    @meta_record.summary = "LingoLinq Terms of Service"
    @meta_record.link = "#{request.protocol}#{request.host_with_port}/terms"
    @meta_record.created = Time.parse("Jan 1 2014").iso8601
    @meta_record.updated = Time.now.iso8601
    render :index
  end

  def privacy
    @meta_record = OpenStruct.new
    @meta_record.title = "Privacy Policy - LingoLinq"
    @meta_record.summary = "LingoLinq Privacy Policy"
    @meta_record.link = "#{request.protocol}#{request.host_with_port}/privacy"
    @meta_record.created = Time.parse("Jan 1 2014").iso8601
    @meta_record.updated = Time.now.iso8601
    render :index
  end
  
  def utterance_redirect
    match = params['reply_code'].match(/^([0-9a-f]+)([A-Z]+)?$/)
    reply_code = match && match[1]
    utterance = Utterance.find_by(reply_nonce: reply_code)
    return redirect_to "/utterances/not_found" if !utterance
    return redirect_to "/utterances/expired" if utterance.created_at < 7.days.ago && !utterance.data['private_only']
    share_index = match[2]
    idx = Utterance.from_alpha_code(share_index) rescue nil
    return redirect_to "/utterances/not_found" if !idx || !(utterance.data['share_user_ids'] || [])[idx]
    redirect_to "/utterances/#{utterance.global_id}x#{utterance.reply_nonce}#{share_index}"
  end
  
  def log_goal_status
    if params['status']
      log = UserGoal.process_status_from_code(params['goal_id'], params['status'], params['goal_code'])
      if log
        redirect_to action: 'log_goal_status', result_status: params['status'], log_id: log.global_id
        return
      else
        @error = true
      end
    else
      @log = LogSession.find_by_global_id(params['log_id'])
    end
  end
  
  def board
    board = Board.find_by_possibly_old_path(params['id'])
    if board && board.old_link? && request.path != "/#{board.key}"
      return redirect_to "/#{board.key}"
    end
    @meta_record = board && board.public && board.meta_record
    allow_search_listing if SearchListing.board?(board) && request.path == "/#{board.key}"
    if request.path.match(/\./)
      return redirect_to "/404"
      #raise ActiveRecord::RecordNotFound.new("Board paths can't have dots, so this is invalid: #{request.path}")
    end
    if params['embed']
      response.headers.except! 'X-Frame-Options'
    end
    render :index
  end

  # The free public boards, for search engines (lib/search_listing.rb).
  def sitemap
    return head(:not_found) if helpers.environment_tab_label
    @boards = SearchListing.boards
    render :formats => [:xml], :layout => false
  end

  def lesson
    @lesson = Lesson.find_by_path(params['lesson_id'])
    # Nil-safe guard (intentional in-scope hardening): a genuinely missing lesson must 404,
    # not raise NoMethodError->500, when calling .nonce on a nil @lesson.
    @lesson = nil unless @lesson && @lesson.nonce == params['lesson_code']
    return redirect_to '/404' unless @lesson
    # @user is intentionally unused below (render :index doesn't branch on it) — kept only so an
    # accepted legacy permanent-token still logs [lesson_share_legacy_token] for LL-310b464be4
    # sunset telemetry.
    @user = User.find_by_lesson_share_token(params['user_token'])
    # The lesson exists and its nonce matched, so boot the Ember app even when the share token is
    # missing/expired/invalid, so routes/lesson.js can show the explanatory link-expired state
    # (LL-90045bb29c follow-up). Do not distinguish expired-vs-invalid here to avoid a
    # token-validity oracle (UX-05).
    render :index
    #render :lesson, :layout => false
  end
  
  def user
    user = User.find_by_possibly_old_path(params['id'])
    if user && user.old_link? && request.path != "/#{user.user_name}"
      return redirect_to "/#{user.user_name}"
    end
    @meta_record = user && user.settings['public'] && user.meta_record
    if request.path.match(/\./)
      return redirect_to "/404"
      #raise ActiveRecord::RecordNotFound.new("User paths can't have dots, so this is invalid: #{request.path}")
    end
    render :index
  end
  
  def video
    response.headers.except! 'X-Frame-Options'
    render :layout => false
  end

  ICON_REDIRECT_ALLOWED_HOSTS = [
    'opensymbols.s3.amazonaws.com',
    /\.s3\.amazonaws\.com\z/,
    /\.s3\.[a-z0-9-]+\.amazonaws\.com\z/,
    'lessonpix.com',
    'www.lessonpix.com'
  ].freeze

  def icon
    board = Board.find_by_path(params['id'])
    url = board ? board.icon_url_or_fallback : Board::DEFAULT_ICON
    host = URI.parse(url).host rescue nil
    allowed = host && (request.host == host || ICON_REDIRECT_ALLOWED_HOSTS.any? { |h| h.is_a?(Regexp) ? host.match?(h) : host == h })
    redirect_to allowed ? url : Board::DEFAULT_ICON, allow_other_host: true
  end
  
  def utterance
    utterance = Utterance.find_by_global_id(params['id'])
    @meta_record = utterance && utterance.meta_record
    render :index
  end

  private

  def allow_public_pages_in_search
    allow_search_listing if SearchListing.page?(request.path)
  end

  def load_chart_scripts_for_ember_shell
    @load_chart_scripts = true
  end
end
