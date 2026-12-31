require 'spec_helper'

describe Organization, 'classrooms after a student leaves the school' do
  let(:school) { Organization.create!(settings: {'total_licenses' => 5}) }
  let(:student) { User.create! }
  let(:teacher) { User.create! }
  let(:later_teacher) { User.create! }
  let(:room) { OrganizationUnit.create!(organization: school) }

  def run_jobs
    6.times { Worker.process_queues }
  end

  def supervises?(staff)
    User.find(student.id).allows?(User.find(staff.id), 'supervise')
  end

  def in_room?(classroom = room)
    OrganizationUnit.find(classroom.id).communicator?(User.find(student.id))
  end

  def enroll(seated)
    if seated
      License.create!(organization: school, seat_type: 'student', expires_at: 6.months.from_now)
      school.claim_user(student, family_approved: true)
    else
      school.add_user(student.user_name, false, true)
    end
    [teacher, later_teacher].each { |staff| school.add_supervisor(staff.user_name, false) }
    room.add_supervisor(teacher.user_name, true)
    room.add_communicator(student.user_name)
    run_jobs
    expect(in_room?).to eq(true)
    expect(supervises?(teacher)).to eq(true)
  end

  def family_leaves
    account = User.find(student.id)
    expect(SupervisorKeyProcessor.new(account, "remove_supervisor-org-#{school.global_id}").call).to be_truthy
    run_jobs
  end

  def school_removes
    school.remove_user(student.user_name, birth_month: 1, birth_year: 1990)
    run_jobs
  end

  [true, false].each do |seated|
    plan = seated ? 'an individual seat' : 'a link-only plan'

    {'the family disconnects' => :family_leaves, 'the school removes the student' => :school_removes}.each do |who, leave|
      it "ends classroom access when #{who} on #{plan}" do
        enroll(seated)
        send(leave)
        expect(in_room?).to eq(false)
        expect(supervises?(teacher)).to eq(false)
        OrganizationUnit.find(room.id).add_supervisor(later_teacher.user_name, true)
        run_jobs
        expect(supervises?(later_teacher)).to eq(false)
      end
    end

    it "keeps a teacher the family added directly, and another school's classroom, on #{plan}" do
      enroll(seated)
      User.link_supervisor_to_user(User.find(teacher.id), User.find(student.id), nil, true)
      other_school = Organization.create!(settings: {'total_licenses' => 5})
      other_school.add_user(student.user_name, false, false)
      other_room = OrganizationUnit.create!(organization: other_school)
      other_room.add_communicator(student.user_name)
      run_jobs
      family_leaves
      expect(in_room?).to eq(false)
      expect(supervises?(teacher)).to eq(true)
      expect(in_room?(other_room)).to eq(true)
    end
  end

  it 'takes the student out of every classroom, including two that share a teacher, before any job runs' do
    enroll(false)
    second_room = OrganizationUnit.create!(organization: school)
    second_room.add_supervisor(teacher.user_name, true)
    second_room.add_communicator(student.user_name)
    run_jobs
    account = User.find(student.id)
    SupervisorKeyProcessor.new(account, "remove_supervisor-org-#{school.global_id}").call
    expect([in_room?(room), in_room?(second_room)]).to eq([false, false])
    run_jobs
    expect(supervises?(teacher)).to eq(false)
  end

  it 'keeps an older family-added supporter who staffs a classroom the student was never in' do
    enroll(false)
    therapist = User.create!
    school.add_supervisor(therapist.user_name, false)
    OrganizationUnit.create!(organization: school).add_supervisor(therapist.user_name, true)
    User.link_supervisor_to_user(therapist, User.find(student.id), nil, true)
    run_jobs
    # links made before 2026-10-14 (#1117) have no recorded origin
    link = UserLink.generate(User.find(student.id), therapist, 'supervisor')
    link.data.delete('origin')
    link.save!
    family_leaves
    expect(in_room?).to eq(false)
    expect(supervises?(teacher)).to eq(false)
    expect(supervises?(therapist)).to eq(true)
  end

  it 'ends access for a teacher taken out of the classroom just before the disconnect' do
    enroll(false)
    OrganizationUnit.find(room.id).remove_supervisor(teacher.user_name)
    family_leaves
    expect(supervises?(teacher)).to eq(false)
  end

  it 'keeps a family-added supporter of a student in another classroom when the school removes that staff member' do
    enroll(false)
    User.link_supervisor_to_user(later_teacher, User.find(student.id), nil, true)
    link = UserLink.generate(User.find(student.id), later_teacher, 'supervisor')
    link.data.delete('origin')
    link.save!
    own_room = OrganizationUnit.create!(organization: school)
    own_room.add_supervisor(later_teacher.user_name, true)
    run_jobs
    school.remove_supervisor(later_teacher.user_name)
    run_jobs
    expect(OrganizationUnit.find(own_room.id).supervisor?(User.find(later_teacher.id))).to eq(false)
    expect(supervises?(later_teacher)).to eq(true)
  end

  it 'leaves the classrooms alone when a seat simply expires' do
    enroll(true)
    school.licenses.update_all(expires_at: 1.day.ago)
    expect(License.expire_stale_licenses!).to eq(1)
    run_jobs
    expect(in_room?).to eq(true)
    expect(supervises?(teacher)).to eq(true)
  end
end
