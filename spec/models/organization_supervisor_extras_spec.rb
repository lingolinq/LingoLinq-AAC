require 'spec_helper'

# A school can add premium symbols for a supervisor it adds, while that supervisor's invitation is
# still pending, as before. A student whose invitation is pending gets them only on acceptance.
describe Organization, 'extras for pending members' do
  let(:school) { Organization.create!(settings: {'total_licenses' => 1, 'total_extras' => 2}) }
  let(:manager) { User.create! }

  before { school.add_manager(manager.user_name, true) }

  it 'adds premium symbols for an existing account added as a pending supervisor' do
    supervisor = User.create!
    expect(school.reload.process({management_action: "add_supervisor-plus_extras-#{supervisor.user_name}"}, {'updater' => manager})).to eq(true)
    expect(school.reload.pending_supervisor?(supervisor.reload)).to eq(true)
    expect(supervisor.extras_for_org?(school)).to eq(true)
  end

  it 'still refuses premium symbols for a student whose invitation is pending' do
    student = User.create!
    school.add_user(student.user_name, true, false)
    expect(school.reload.pending_user?(student.reload)).to eq(true)
    expect { school.add_extras_to_user(student.user_name) }.to raise_error(/not attached/)
    expect(student.reload.extras_for_org?(school)).to eq(false)
  end
end
