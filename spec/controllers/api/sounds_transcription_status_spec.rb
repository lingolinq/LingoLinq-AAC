require 'spec_helper'

# KAN-276. User Recordings polls a recording for two hours, showing "checking for transcription...",
# unless the API says no transcript is coming (app/frontend/app/models/sound.js check_transcription).
describe Api::SoundsController, 'transcription status', :type => :controller do
  def converted_sound(user, settings={})
    ButtonSound.create(:user => user, :settings => {
      'content_type' => 'audio/mp3', 'secondary_output' => {'filename' => 'sounds/test.wav', 'content_type' => 'audio/wav'}
    }.merge(settings))
  end

  def block_with_org(user)
    org = Organization.create(settings: {'total_licenses' => 1, 'external_ai_processing' => false})
    org.add_user(user.user_name, false, true)
    user.reload
    org
  end

  def listed(sound, user=@user)
    get :index, params: {:user_id => user.global_id}
    expect(response).to be_successful
    JSON.parse(response.body)['sound'].detect{|s| s['id'] == sound.global_id }
  end

  def shown(sound)
    get :show, params: {:id => sound.global_id}
    expect(response).to be_successful
    JSON.parse(response.body)['sound']
  end

  def expect_skipped(json)
    expect(json['untranscribable']).to eq(true)
    expect(json['transcription_skipped']).to eq(true)
  end

  def expect_pending(json)
    expect(json['untranscribable']).to eq(false)
    expect(json['transcription_skipped']).to eq(false)
  end

  before(:each) { token_user }

  describe 'when transcription was skipped' do
    it 'says so when the organization turned third-party processing off' do
      block_with_org(@user)
      sound = converted_sound(@user)
      expect_skipped(listed(sound))
      expect_skipped(shown(sound))
    end

    it 'says so when the organization turned all AI features off' do
      org = Organization.create(settings: {'total_licenses' => 1, 'disable_ai_features' => true})
      org.add_user(@user.user_name, false, true)
      @user.reload
      expect_skipped(listed(converted_sound(@user)))
    end

    it 'says so while parental consent is missing' do
      child = User.create(:settings => {'coppa' => {'pending_parent_consent' => true}})
      eu_child = User.create(:settings => {'registration' => {'eu_under_16' => true}})
      [child, eu_child].each do |user|
        User.link_supervisor_to_user(@user, user)
        expect_skipped(listed(converted_sound(user), user))
      end
    end

    it 'says so when the person turned AI features off' do
      @user.settings['preferences']['ai_features_enabled'] = false
      @user.save
      expect_skipped(listed(converted_sound(@user)))
    end

    it 'says so for a language that cannot be transcribed' do
      expect_skipped(listed(converted_sound(@user, 'transcription_status' => 'unavailable')))
    end

    it 'gives the same answer for every cause, so the response does not reveal which one applies' do
      block_with_org(@user)
      by_org = listed(converted_sound(@user))
      other = User.create(:settings => {'coppa' => {'pending_parent_consent' => true}})
      User.link_supervisor_to_user(@user, other)
      by_consent = listed(converted_sound(other), other)
      expect(by_org.keys.sort).to eq(by_consent.keys.sort)
      expect(by_org.to_json).not_to match(/organi|consent|coppa|ai_features/i)
    end
  end

  describe 'when a transcript can still arrive' do
    it 'reports nothing for an account with no restriction' do
      sound = converted_sound(@user)
      expect_pending(listed(sound))
      expect_pending(shown(sound))
    end

    it 'reports nothing until the recording is converted, because the page also polls for the converted file' do
      block_with_org(@user)
      sound = ButtonSound.create(:user => @user, :settings => {'content_type' => 'audio/webm'})
      expect_pending(listed(sound))
      expect_pending(shown(sound))
    end

    it 'keeps an existing transcript when processing is now off' do
      block_with_org(@user)
      json = listed(converted_sound(@user, 'transcription' => 'hello'))
      expect(json['transcription']).to eq('hello')
      expect_pending(json)
    end
  end

  it 'stops the wait after two failed attempts without calling it skipped' do
    json = listed(converted_sound(@user, 'transcription_errors' => 2))
    expect(json['untranscribable']).to eq(true)
    expect(json['transcription_skipped']).to eq(false)
  end

  it 'keeps waiting after one failed attempt, which is retried' do
    expect_pending(listed(converted_sound(@user, 'transcription_errors' => 1)))
  end

  it 'clears the status once the setting is turned back on' do
    org = block_with_org(@user)
    sound = converted_sound(@user)
    expect_skipped(listed(sound))
    org.settings['external_ai_processing'] = true
    org.save
    expect_pending(listed(sound))
  end

  it 'leaves the account restriction out of responses that did not check the viewer, such as boards' do
    block_with_org(@user)
    json = JsonApi::Sound.as_json(converted_sound(@user))
    expect(json.keys).not_to include('untranscribable', 'transcription_skipped')
  end

  it 'does not tell someone who cannot supervise the owner about the owner\'s restrictions' do
    owner = User.create
    block_with_org(owner)
    expect_pending(shown(converted_sound(owner)))
  end

  it 'does not tell a sign-in without supervision scope either' do
    block_with_org(@user)
    allow(controller).to receive(:api_permission_scopes).and_return(['read_profile'])
    expect_pending(shown(converted_sound(@user)))
  end

  it 'does not write another skip record each time the page asks' do
    block_with_org(@user)
    sound = converted_sound(@user)
    expect(Organization).not_to receive(:log_external_ai_processing_skip)
    listed(sound)
    shown(sound)
  end
end
