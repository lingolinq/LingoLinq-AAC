require 'spec_helper'

describe Api::BoardsController, type: :controller do
  env_wrap('UPLOADS_S3_BUCKET' => 'example-test-uploads') do
    before do
      token_user
      allow(FeatureFlags).to receive(:feature_enabled_for?).and_call_original
      allow(FeatureFlags).to receive(:feature_enabled_for?).with('paste_html_import', @user).and_return(false)
      allow(FeatureFlags).to receive(:feature_enabled_for?).with('coughdrop_url_import', @user).and_return(true)
    end

    it 'allows both upload steps with the CoughDrop flag alone' do
      bucket = ENV.fetch('UPLOADS_S3_BUCKET')
      prefix = "https://#{bucket}.s3.amazonaws.com/"
      allow(Uploader).to receive(:client_upload_params).and_return({ upload_url: prefix })
      post :from_json_bundle
      expect(response).to be_successful
      callback = JSON.parse(response.body).fetch('remote_upload').fetch('success_url')
      url = CGI.parse(URI.parse(callback).query).fetch('url').first
      expect(url).to start_with("#{prefix}imports/boards/#{@user.global_id}/bundle-")
      expect(Progress).to receive(:schedule).with(Board, :import_json_bundle, @user.global_id, url, {}, for_user: @user).and_return(Progress.create)
      post :from_json_bundle, params: { url: url }
      expect(response).to be_successful
    end

    it 'keeps both upload steps disabled without either import flag' do
      allow(FeatureFlags).to receive(:feature_enabled_for?).with('coughdrop_url_import', @user).and_return(false)
      expect(Uploader).not_to receive(:client_upload_params)
      expect(Progress).not_to receive(:schedule)
      post :from_json_bundle
      expect(response.status).to eq(403)
      post :from_json_bundle, params: { url: 'https://example.com/bundle-test.json' }
      expect(response.status).to eq(403)
    end

    it 'still refuses a URL outside the importer upload prefix' do
      expect(Progress).not_to receive(:schedule)
      post :from_json_bundle, params: { url: 'https://example.com/imports/boards/other/bundle-test.json' }
      expect(response.status).to eq(400)
    end
  end
end
