require 'spec_helper'

describe 'Profile contact access', type: :request do
  let(:communicator) do
    User.create!(settings: {'public' => true, 'name' => 'Test Author', 'email' => 'author@example.com',
                            'cell_phone' => '202-555-0181', 'registration' => {'country' => 'DE'}})
  end

  it 'shows the public name without contacts or registration data when signed out' do
    get "/api/v1/users/#{communicator.user_name}"
    expect(response).to be_successful
    row = JSON.parse(response.body).fetch('user')
    expect(row['name']).to eq('Test Author')
    expect(row.keys & %w[email cell_phone country]).to be_empty
    expect(response.body).not_to include(communicator.settings['email'])
    expect(response.body).not_to include(communicator.settings['cell_phone'])
  end
end
