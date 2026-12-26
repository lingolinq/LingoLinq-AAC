require 'spec_helper'

describe JsonApi::User, 'contact access for linked viewers' do
  let(:profile) do
    User.create!(settings: {'public' => true, 'name' => 'Test Author', 'email' => 'author@example.com',
                            'cell_phone' => '202-555-0181', 'registration' => {'country' => 'DE'}})
  end

  it 'allows modeling on the account in valet mode without exposing contact fields' do
    viewer = User.find(profile.id)
    viewer.permission_scopes = ['modeling']
    viewer.assert_valet_mode!
    row = JsonApi::User.build_json(profile, permissions: viewer)
    expect(row.dig('permissions', 'model')).to eq(true)
    expect(row.dig('permissions', 'edit')).not_to eq(true)
    expect(row['country']).to eq('DE')
    expect(row.keys & %w[email cell_phone]).to be_empty
  end

  [false, true].each do |admin|
    it "retains contacts for an editing #{admin ? 'admin' : 'school'} manager" do
      org = Organization.create!(admin: admin)
      manager = User.create!
      org.add_manager(manager.user_name, true)
      org.add_user(profile.user_name, false, false) unless admin
      row = JsonApi::User.build_json(profile.reload, permissions: manager.reload)
      expect(row.dig('permissions', 'edit')).to eq(true)
      expect(row).to include(profile.settings.slice('email', 'cell_phone'))
      expect(row['country']).to eq('DE')
    end
  end
end
