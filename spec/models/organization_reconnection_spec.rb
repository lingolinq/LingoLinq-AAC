require 'spec_helper'

describe Organization, 'a school reconnecting an account it created' do
  let(:school) { Organization.create!(settings: {'total_licenses' => 2}) }
  let(:manager) { User.create! }
  let(:student) do
    user = User.create!
    user.settings['authored_organization_id'] = school.global_id
    user.settings['school_authorization'] = {'basis' => 'school_official', 'organization_id' => school.global_id}
    user.save!
    user.update_column(:created_at, 3.weeks.ago)
    user.reload
  end
  let(:seat) { License.create!(organization: school, expires_at: 6.months.from_now) }

  def enroll
    school.add_user(student.user_name, true)
    expect(school.pending_user?(student.reload)).to eq(false)
    expect(school.attached_as_communicator?(student)).to eq(true)
  end

  def disconnect
    school.remove_user(student.user_name, birth_month: 1, birth_year: Time.current.year - 10)
    expect(school.org_user_link_state(student.reload)).to be_nil
    expect(student.settings['authored_organization_id']).to eq(school.global_id)
  end

  it 'withholds manager access on a link-only re-invitation after a school hand-back' do
    allow(JsonApi::Json).to receive(:coppa_parental_consent_enabled?).and_return(true)
    school.add_manager(manager.user_name, true)
    enroll
    expect(student.permissions_for(manager.reload)['edit']).to eq(true)
    disconnect
    expect(student.settings.dig('school_authorization_ended', 'ended_org_id')).to eq(school.global_id)
    school.add_user(student.user_name, true)
    expect(school.pending_user?(student.reload)).to eq(true)
    expect(student.permissions_for(manager.reload)['edit']).not_to eq(true)
    expect(SamlLoginPolicy.may_link?(school, student, manager)).to eq(false)
    pending = school.org_user_link_state(student)['state']
    school.answer_legacy_invitation(student, "legacy:#{pending['added']}", true)
    expect(school.pending_user?(student.reload)).to eq(false)
    expect(student.permissions_for(manager.reload)['edit']).to eq(true)
    disconnect
    school.add_user(student.user_name, true)
    expect(school.pending_user?(student.reload)).to eq(true)
  end

  it 'also keeps a direct pending subscription link pending after a disconnect' do
    enroll
    disconnect
    student.update_subscription_organization(school, true, false)
    expect(school.pending_user?(student.reload)).to eq(true)
  end

  it 'does not give a former school a shortcut through a new supervisor link on a young account' do
    student.update_column(:created_at, 1.day.ago)
    enroll
    disconnect
    school.add_supervisor(student.user_name, true)
    expect(school.pending_supervisor?(student.reload)).to eq(true)
  end

  it 'recognizes an older recorded departure and keeps it separate from another organization' do
    student.settings['subscription'] ||= {}
    student.settings['subscription']['org_detach'] = "r#{school.global_id}"
    student.save!
    team = Organization.create!
    team.add_user(student.user_name, false, false)
    team.remove_user(student.user_name)
    school.add_user(student.user_name, true)
    expect(school.pending_user?(student.reload)).to eq(true)
  end

  it 'does not spend the creation exception when an unrelated link is removed' do
    team = Organization.create!
    team.add_user(student.user_name, false, false)
    team.remove_user(student.user_name)
    enroll
  end

  it 'holds after an explicit seat release, including a declined re-invite, then renews after approval' do
    seat
    enroll
    disconnect
    expect(seat.reload.user_id).to be_nil
    expect { school.claim_user(student) }.to raise_error(/accept/)
    school.add_user(student.user_name, true)
    expect(seat.reload.status).to eq('reserved')
    declined = seat.reservation_id
    school.withdraw_reservation(student.reload, invitation_id: declined)
    school.add_user(student.user_name, true)
    expect(seat.reload.status).to eq('reserved')
    expect(seat.reservation_id).not_to eq(declined)
    expect(school.can_manage_user?(student.reload)).to eq(false)
    school.claim_user(student, invitation_id: seat.reservation_id)
    expect(school.can_manage_user?(student.reload)).to eq(true)
    expire_and_renew
  end

  def expire_and_renew
    seat.reload.update!(expires_at: 1.day.ago)
    License.expire_stale_licenses!
    expect(seat.reload.status).to eq('expired')
    replacement = License.create!(organization: school, expires_at: 1.year.from_now)
    school.claim_user(student.reload)
    expect(replacement.reload.user_id).to eq(student.id)
    expect(replacement.status).to eq('active')
    expect(school.can_manage_user?(student.reload)).to eq(true)
  end

  it 'keeps the first placement and routine expiry/reissue automatic even after two weeks' do
    seat
    enroll
    expire_and_renew
  end

  it 'releases every student seat for the departing school when older rows overlap' do
    seat
    enroll
    second = License.create!(organization: school, user: student, expires_at: 7.months.from_now)
    disconnect
    expect(school.can_manage_user?(student)).to eq(false)
    expect([seat.reload, second.reload].map(&:user_id)).to eq([nil, nil])
    school.add_user(student.user_name, true)
    expect(school.licenses.reservations.where(user_id: student.id).count).to eq(1)
  end

  it 'keeps another sponsor active while waiting for a fresh decision' do
    seat
    enroll
    team = Organization.create!
    other = License.create!(organization: team, expires_at: 8.months.from_now)
    team.claim_user(student.reload, family_approved: true)
    disconnect
    school.add_user(student.user_name, true)
    expect(seat.reload.status).to eq('reserved')
    expect(other.reload.user_id).to eq(student.id)
    expect(student.reload.managing_organization_id).to eq(team.id)
    expect(school.can_manage_user?(student)).to eq(false)
  end
end
