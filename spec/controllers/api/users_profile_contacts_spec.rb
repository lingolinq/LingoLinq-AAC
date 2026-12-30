require 'spec_helper'

describe Api::UsersController, type: :controller do
  describe 'profile contact fields' do
    let(:profile) do
      User.create!(settings: {
        'public' => true, 'name' => 'Test Communicator', 'description' => 'My public boards',
        'email' => 'test-communicator@example.com', 'cell_phone' => '202-555-0142'
      })
    end

    def shown_profile
      get :show, params: {id: profile.global_id}
      expect(response).to be_successful
      JSON.parse(response.body).fetch('user')
    end

    def expect_public_details(row)
      expect(row).to include('id' => profile.global_id, 'user_name' => profile.user_name,
                             'name' => 'Test Communicator', 'description' => 'My public boards', 'public' => true)
      expect(row['avatar_url']).to be_present
      expect(row).not_to have_key('email')
      expect(row).not_to have_key('cell_phone')
      expect(row.to_json).not_to include(profile.settings.fetch('email'))
      expect(row.to_json).not_to include(profile.settings.fetch('cell_phone'))
    end

    it 'keeps the public profile visible to a signed-out visitor' do
      expect_public_details(shown_profile)
    end

    it 'shows the same public details to an unrelated account' do
      token_user
      expect_public_details(shown_profile)
    end

    it 'also limits a public listing that supplies no viewer' do
      expect_public_details(JsonApi::User.build_json(profile))
    end

    it 'keeps a private profile private' do
      profile.settings['public'] = false
      profile.save!
      row = shown_profile
      %w[email cell_phone name description].each { |field| expect(row).not_to have_key(field) }
    end

    it 'keeps modeling access separate from contact editing' do
      token_user
      profile.settings['registration'] = {'country' => 'DE', 'under_16' => true, 'eu_under_16' => true}
      profile.save!
      User.link_supervisor_to_user(@user, profile, nil, 'modeling_only')
      row = shown_profile
      expect(row.dig('permissions', 'model')).to eq(true)
      expect(row.dig('permissions', 'edit')).not_to eq(true)
      expect(row).to include('country' => 'DE', 'eu_under_16' => true)
      expect(row).not_to have_key('cell_phone')
      expect_public_details(row)
    end

    it 'does not grant contact access through a limited device scope on the same account' do
      viewer = User.find(profile.id)
      viewer.permission_scopes = ['read_profile']
      row = JsonApi::User.build_json(profile, permissions: viewer)
      expect(row.dig('permissions', 'edit')).not_to eq(true)
      expect_public_details(row)
    end

    it 'retains both fields for the owner on either profile setting' do
      [true, false].each do |visible|
        profile.settings['public'] = visible
        profile.save!
        row = JsonApi::User.build_json(profile, permissions: profile)
        expect(row).to include(profile.settings.slice('email', 'cell_phone'))
      end
    end

    it 'retains both fields for a delegated editor' do
      token_user
      User.link_supervisor_to_user(@user, profile, nil, 'edit')
      row = shown_profile
      expect(row.dig('permissions', 'edit')).to eq(true)
      expect(row).to include(profile.settings.slice('email', 'cell_phone'))
    end

    it 'keeps email opt-in for accepted school roster rows' do
      school = Organization.create!
      school.add_user(profile.user_name, false, false)
      options = {limited_identity: true, organization: school}
      expect(JsonApi::User.build_json(profile.reload, options)).not_to have_key('email')
      row = JsonApi::User.build_json(profile, options.merge(include_email: true))
      expect(row['email']).to eq('test-communicator@example.com')
      expect(row).not_to have_key('cell_phone')
    end
  end
end
