require 'spec_helper'
require 'digest'

describe BoardsController, :type => :controller do
  describe "index" do
    it "should render" do
      get "index"
      expect(response).to be_successful
    end
  end

  # Add to Home Screen reads apple-touch-icon from layouts/application, not the
  # title-bar <img>. The old coral/teal files in public/icons/ were a leftover
  # from the 2025 rebrand (application.html.erb apple-touch-icon links).
  describe "homescreen apple-touch-icon" do
    render_views

    def png_dimensions(path)
      File.open(path, 'rb') do |f|
        expect(f.read(8)).to eq("\x89PNG\r\n\x1a\n".b)
        f.read(8) # chunk length + IHDR
        f.read(8).unpack('NN')
      end
    end

    it "should point Add to Home Screen at the current-brand 180 icon" do
      get "index"
      expect(response).to be_successful
      expect(response.body).to include('rel="apple-touch-icon"')
      expect(response.body).to include('/icons/logo-180.png')
      expect(response.body).not_to include('https://www.lingolinq.com/icons/logo-60.png')
    end

    it "should ship square current-brand PNGs for each apple-touch size" do
      {
        60 => 'public/icons/logo-60.png',
        76 => 'public/icons/logo-76.png',
        120 => 'public/icons/logo-120.png',
        152 => 'public/icons/logo-152.png',
        180 => 'public/icons/logo-180.png'
      }.each do |size, rel|
        path = Rails.root.join(rel)
        expect(File.exist?(path)).to eq(true), "missing #{rel}"
        expect(png_dimensions(path)).to eq([size, size])
      end
      # Guard against restoring the Nov 2025 coral/teal logo-152.png.
      expect(Digest::MD5.file(Rails.root.join('public/icons/logo-152.png')).hexdigest).not_to eq('09aafcc5c7757360bd0067355aa056ca')
    end

    it "should point ember serve at the same 180 icon" do
      html = File.read(Rails.root.join('app/frontend/app/index.html'))
      expect(html).to include('icons/logo-180.png')
      expect(html).not_to include('rel="apple-touch-icon" href="{{rootURL}}images/LL_Logo_Light_Muted.png')
    end
  end

  # Dev and Staging label the tab and the Home Screen icons by the exact request host
  # (ApplicationHelper#environment_tab_label); every other host keeps the production markup.
  describe "Dev and Staging environment badge" do
    render_views

    {'dev.lingolinq.com' => ['DEV', 'dev'], 'staging.lingolinq.com' => ['STAGING', 'staging']}.each do |host, (label, slug)|
      it "labels the tab and badges the Home Screen icons on #{host}" do
        request.host = host
        get "index"
        expect(response).to be_successful
        body = response.body
        expect(body).to include(%(data-tab-environment="#{label}"))
        expect(body).to match(/<title>[^<]* \[#{label}\]<\/title>/)
        expect(body).to include(%(href="/images/favicon-#{slug}.svg"))
        [180, 152, 120, 76].each do |size|
          expect(body).to include(%(href="/icons/logo-#{size}-#{slug}.png"))
        end
        expect(body).not_to include('/icons/logo-180.png?v=7')
        expect(body).not_to include('LL_Logo_Light_Muted_favicon.png')
      end
    end

    ['www.lingolinq.com', 'app.lingolinq.com', 'dev.lingolinq.com.example.com', 'test.host'].each do |host|
      it "keeps the production tab and Home Screen icons on #{host}" do
        request.host = host
        get "index"
        expect(response).to be_successful
        body = response.body
        expect(body).not_to include('data-tab-environment')
        expect(body).not_to match(/\[(DEV|STAGING)\]/)
        expect(body).to include('/images/LL_Logo_Light_Muted_favicon.png?v=6')
        expect(body).to include('/icons/logo-180.png?v=7')
        expect(body).not_to match(/logo-\d+-(dev|staging)\.png/)
        expect(body).not_to include('favicon-dev.svg')
        expect(body).not_to include('favicon-staging.svg')
      end
    end
  end

  # weblinger loads only from the copy in public/weblinger/. If that load fails,
  # the page reports the failure (weblingerScriptFailed) instead of trying an
  # outside host.
  describe "weblinger script load" do
    render_views

    it "should load weblinger same-origin and report a failed load" do
      get "index"
      expect(response).to be_successful
      expect(response.body).to include("src='/weblinger/weblinger.js'")
      expect(response.body).to include("onerror='weblingerScriptFailed()'")
      expect(response.body).not_to include('weblingerLoadFallback')
      expect(response.body).not_to include('covidspeak')
    end

    it "should do the same in the ember index.html" do
      html = File.read(Rails.root.join('app/frontend/app/index.html'))
      expect(html).to include('src="/weblinger/weblinger.js"')
      expect(html).to include('onerror="weblingerScriptFailed()"')
      expect(html).not_to include('weblingerLoadFallback')
      expect(html).not_to include('covidspeak')
    end
  end

  # iPad Add-to-Home-Screen can finish application.js (js_loaded) and still
  # never reach app-state setup_controller if capabilities.init hangs.
  # Production must not define LingoLinqHideBootOverlay (that would hide on
  # the first routeDidChange and flash signed-in index → home). The escape
  # is a late, scoped remove for standalone/anonymous after js_loaded.
  describe "homescreen boot overlay safety" do
    render_views

    it "should include a js_loaded standalone-or-anonymous overlay escape" do
      get "index"
      expect(response).to be_successful
      expect(response.body).to include('load_state.js_loaded')
      expect(response.body).to include('navigator.standalone')
      expect(response.body).to include('is-anonymous')
      expect(response.body).not_to include('window.LingoLinqHideBootOverlay =')
    end
  end
  
  describe "about" do
    it "should render" do
      get "about"
      expect(response).to be_successful
      expect(assigns[:meta_record]).not_to eq(nil)
    end
  end
  
  describe "log_goal_status" do
    it "should render if status not set" do
      ls = LogSession.new
      expect(LogSession).to receive(:find_by_global_id).with('oho').and_return(ls)
      get "log_goal_status", params: {:goal_id => 'asdf', :goal_code => 'asdf', :log_id => 'oho'}
      expect(response).to be_successful
      expect(assigns[:log]).to eq(ls)
    end
    
    it "should call process_status_from_code if status set" do
      u = User.create
      g = UserGoal.create(:user => u)
      expect(UserGoal).to receive(:process_status_from_code).with(g.global_id, '4', 'asdf').and_return(nil)
      get "log_goal_status", params: {:goal_id => g.global_id, :goal_code => 'asdf', :status => '4'}
      expect(response).to be_successful
      expect(assigns[:error]).to eq(true)
    end
    
    it "should redirect if status successfully set" do
      u = User.create
      d = Device.create(:user => u)
      g = UserGoal.create(:user => u)
      get "log_goal_status", params: {:goal_id => g.global_id, :goal_code => g.goal_code(u), :status => '3'}
      expect(response).to be_redirect
      s = LogSession.last
      expect(s.user).to eq(u)
      expect(s.data['goal']['id']).to eq(g.global_id)
      expect(s.data['goal']['status']).to eq(3)
      expect(response.location).to match(/goal_status\/#{g.global_id}\/.+\?log_id=#{s.global_id}\&result_status=3/)
    end
    
    it "should render with error if status unsuccessfully set" do
      u = User.create
      g = UserGoal.create(:user => u)
      expect(UserGoal).to receive(:process_status_from_code).with(g.global_id, '4', 'asdf').and_return(nil)
      get "log_goal_status", params: {:goal_id => g.global_id, :goal_code => 'asdf', :status => '4'}
      expect(response).to be_successful
      expect(assigns[:error]).to eq(true)
    end

    it "should allow logging on a user's general status" do
      u = User.create
      d = Device.create(:user => u)
      get "log_goal_status", params: {:goal_id => "status-#{u.global_id}", :goal_code => UserGoal.goal_code('status', u), :status => '3'}
      expect(response).to be_redirect
      s = LogSession.last
      expect(s.user).to eq(u)
      expect(s.data['goal']['id']).to eq(nil)
      expect(s.data['goal']['global']).to eq(true)
      expect(s.data['goal']['status']).to eq(3)
      expect(response.location).to match(/goal_status\/status-#{u.global_id}\/.+\?log_id=#{s.global_id}\&result_status=3/)
    end
  end
  
  describe "board" do
    it "should set a meta attribute if public" do
      u = User.create
      b = Board.create(:user => u, :public => true)
      meta = b.meta_record
      expect_any_instance_of(Board).to receive(:meta_record).and_return(meta)
      get :board, params: {:id => b.key}
      expect(response).to be_successful
    end

    it "should not set a meta attribute if private" do
      u = User.create
      b = Board.create(:user => u)
      meta = b.meta_record
      expect_any_instance_of(Board).to_not receive(:meta_record)
      get :board, params: {:id => b.key}
      expect(response).to be_successful
    end
    
    it "should redirect when old key found" do
      u = User.create
      b = Board.create(:user => u)
      OldKey.create(:type => 'board', :key => 'bob/fred', :record_id => b.global_id)
      get :board, params: {:id => 'bob/fred'}
      expect(response).to be_redirect
      expect(response.location).to match(/\/#{b.key}$/)
    end
  end
  
  describe "user" do
    it "should set a meta attribute" do
      u = User.create(:settings => {'public' => true})
      meta = u.meta_record
      expect_any_instance_of(User).to receive(:meta_record).and_return(meta)
      get :user, params: {:id => u.global_id}
      expect(response).to be_successful
    end

    it "should redirect when old key found" do
      u = User.create
      OldKey.create(:type => 'user', :key => 'bobfred', :record_id => u.global_id)
      get :user, params: {:id => 'bobfred'}
      expect(response).to be_redirect
      expect(response.location).to match(/\/#{u.user_name}$/)
    end
  end
  
  describe "icon" do
    it "should redirect to the icon's url" do
      u = User.create
      b = Board.create(:user => u)
      get :icon, params: {:id => b.global_id}
      expect(response).to be_redirect
      expect(response.location).to eq("http://test.host#{b.icon_url_or_fallback}")
    end
  end
  
  describe "utterance" do
    it "should render templates, right now it's rendering empty string in tests"
    
    it "should load the utterance record" do
      user = User.create
      u = Utterance.create(:user => user, :data => {:sentence => "ok guys"})
      get :utterance, params: {:id => u.global_id}
#      response.should be_success
    end
    
    it "should set a meta attribute" do
      user = User.create
      u = Utterance.create(:user => user, :data => {:sentence => "ok guys"})
      meta = u.meta_record
      expect_any_instance_of(Utterance).to receive(:meta_record).and_return(meta)
      get :utterance, params: {:id => u.global_id}
      expect(response).to be_successful
      expect(assigns[:meta_record]).not_to eq(nil)
#      response.body.should match(/meta name="twitter:description" content="ok guys"/)
    end
  end

  
  describe "lesson" do
    it "should render the app shell when the lesson exists but the share token is expired" do
      u = User.create
      l = Lesson.create
      expired_ts = (Time.now - 1.day).to_i
      sig = GoSecure.sha512("#{u.global_id}-#{expired_ts}", 'lesson_share_token verifier')[0, 30]
      token = "#{u.global_id}-#{expired_ts}-#{sig}"
      get :lesson, params: {lesson_id: l.global_id, lesson_code: l.nonce, user_token: token}
      expect(response).to render_template(:index)
      expect(response).not_to be_redirect
    end

    it "should render the app shell when the token is unresolvable/malformed" do
      l = Lesson.create
      get :lesson, params: {lesson_id: l.global_id, lesson_code: l.nonce, user_token: 'not-a-real-token'}
      expect(response).to render_template(:index)
      expect(response).not_to be_redirect
    end

    it "should redirect to /404 when the lesson is missing" do
      get :lesson, params: {lesson_id: '0_999999999', lesson_code: 'whatever', user_token: 'whatever'}
      expect(response).to redirect_to('/404')
    end

    it "should redirect to /404 when the lesson_code (nonce) does not match" do
      l = Lesson.create
      get :lesson, params: {lesson_id: l.global_id, lesson_code: 'wrong-code', user_token: 'whatever'}
      expect(response).to redirect_to('/404')
    end

    it "should render the app shell for a valid unexpired token" do
      u = User.create
      l = Lesson.create
      future_ts = (Time.now + 1.day).to_i
      sig = GoSecure.sha512("#{u.global_id}-#{future_ts}", 'lesson_share_token verifier')[0, 30]
      token = "#{u.global_id}-#{future_ts}-#{sig}"
      get :lesson, params: {lesson_id: l.global_id, lesson_code: l.nonce, user_token: token}
      expect(response).to render_template(:index)
      expect(response).not_to be_redirect
    end
  end

  describe "GET utterance_redirect" do
    it 'should not require an access token' do
      get 'utterance_redirect', params: {'reply_code' => 'asdf'}
      expect(response).to be_redirect
    end

    it 'should redirect to an error if not found' do
      u = User.create
      ut = Utterance.create(user: u)
      get 'utterance_redirect', params: {'reply_code' => 'asdf'}
      expect(response).to be_redirect
      expect(response.location).to match(/\/utterances\/not_found/)
    end

    it 'should redirect to an error if expired' do
      u = User.create
      ut = Utterance.create(user: u)
      Utterance.where(id: ut.id).update_all(created_at: 6.weeks.ago)
      get 'utterance_redirect', params: {'reply_code' => ut.reply_nonce}
      expect(response).to be_redirect
      expect(response.location).to match(/\/utterances\/expired/)
    end

    it 'should redirect to not_found with invalid share index' do
      u = User.create
      ut = Utterance.create(user: u)
      ut.data['share_user_ids'] = ['a', 'b']
      ut.save
      get 'utterance_redirect', params: {'reply_code' => "#{ut.reply_nonce}#{Utterance.to_alpha_code(2)}"}
      expect(response).to be_redirect
      expect(response.location).to match(/\/utterances\/not_found/)
    end

    it 'should include the share index if set' do
      u = User.create
      ut = Utterance.create(user: u)
      ut.data['share_user_ids'] = ['a', 'b']
      ut.save
      get 'utterance_redirect', params: {'reply_code' => "#{ut.reply_nonce}#{Utterance.to_alpha_code(1)}"}
      expect(response).to be_redirect
      expect(response.location).to match(/\/utterances\/#{ut.global_id}x#{ut.reply_nonce}#{Utterance.to_alpha_code(1)}/)
    end
  end
end
