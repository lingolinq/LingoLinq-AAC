require 'spec_helper'

describe 'access left behind when someone leaves a classroom or a school' do
  let(:school) { Organization.create!(settings: {'total_licenses' => 5}) }
  let(:student) { User.create! }
  let(:teacher) { User.create! }
  let(:room) { OrganizationUnit.create!(organization: school) }

  def run_jobs
    6.times { Worker.process_queues }
  end

  def may?(staff, permission, account = student)
    User.find(account.id).allows?(User.find(staff.id), permission)
  end

  def fresh_room(classroom = room)
    OrganizationUnit.find(classroom.id)
  end

  def enroll(teacher_edits: true, classroom: room)
    school.add_user(student.user_name, false, true)
    school.add_supervisor(teacher.user_name, false)
    classroom.add_supervisor(teacher.user_name, teacher_edits)
    classroom.add_communicator(student.user_name)
    run_jobs
  end

  def family_leaves
    key = "remove_supervisor-org-#{school.global_id}"
    expect(SupervisorKeyProcessor.new(User.find(student.id), key).call).to be_truthy
    run_jobs
  end

  describe "a student's copy of a classroom goal" do
    let(:manager) { User.create! }
    let(:classmate) { User.create! }

    def goal_access(goal, staff)
      ['view', 'comment', 'edit'].select { |permission| UserGoal.find(goal.id).allows?(User.find(staff.id), permission) }
    end

    def copy_for(account)
      UserGoal.where(user_id: account.id).detect { |goal| goal.settings['organization_unit_id'] == room.global_id }
    end

    before do
      school.add_manager(manager.user_name, true)
      enroll
      school.add_user(classmate.user_name, false, true)
      room.add_communicator(classmate.user_name)
      @root = UserGoal.process_new({'summary' => 'Room goal', 'unit_id' => room.global_id}, {user: teacher, author: User.find(teacher.id)})
      classroom = fresh_room
      classroom.process({'goal' => {'id' => @root.global_id}}, {})
      run_jobs
      # a copy younger than a day is deleted when the student leaves; an older one is kept
      UserGoal.where(user_id: [student.id, classmate.id]).update_all(created_at: 3.days.ago)
    end

    it 'closes to the classroom staff and the school when the student leaves' do
      copy = copy_for(student)
      expect(goal_access(copy, teacher)).to eq(['view', 'comment', 'edit'])
      expect(goal_access(copy, manager)).to eq(['view', 'comment', 'edit'])
      family_leaves
      expect(UserGoal.find_by(id: copy.id)).not_to eq(nil)
      expect(goal_access(copy, teacher)).to eq([])
      expect(goal_access(copy, manager)).to eq([])
      expect(goal_access(copy, student)).to eq(['view', 'comment', 'edit'])
    end

    it 'closes even after a teacher edited the copy, which marks it as a template' do
      copy = copy_for(student)
      expect(copy.process({'summary' => 'Edited', 'unit_id' => room.global_id}, {author: User.find(teacher.id)})).to be_truthy
      expect(UserGoal.find(copy.id).template).to eq(true)
      family_leaves
      expect(goal_access(copy, teacher)).to eq([])
      expect(goal_access(copy, manager)).to eq([])
    end

    it "keeps the classroom's own goal and a remaining student's copy open" do
      family_leaves
      expect(goal_access(@root, manager)).to eq(['view', 'comment', 'edit'])
      expect(goal_access(copy_for(classmate), teacher)).to eq(['view', 'comment', 'edit'])
      expect(goal_access(copy_for(classmate), manager)).to eq(['view', 'comment', 'edit'])
    end
  end

  describe 'edit access that came from a classroom' do
    def family_adds(type)
      User.link_supervisor_to_user(User.find(teacher.id), User.find(student.id), nil, type)
    end

    it 'ends with the classroom for a supporter the family added as view-only' do
      family_adds('read_only')
      expect(may?(teacher, 'edit')).to eq(false)
      enroll
      expect(may?(teacher, 'edit')).to eq(true)
      family_leaves
      expect(may?(teacher, 'supervise')).to eq(true)
      expect(may?(teacher, 'edit')).to eq(false)
    end

    it 'ends when the family added the view-only supporter after the classroom did' do
      enroll
      family_adds('read_only')
      family_leaves
      expect(may?(teacher, 'supervise')).to eq(true)
      expect(may?(teacher, 'edit')).to eq(false)
    end

    it 'ends when the teacher is taken out of the classroom' do
      family_adds('read_only')
      enroll
      fresh_room.remove_supervisor(teacher.user_name)
      run_jobs
      expect(may?(teacher, 'supervise')).to eq(true)
      expect(may?(teacher, 'edit')).to eq(false)
    end

    it 'ends when the classroom is deleted' do
      family_adds('read_only')
      enroll
      fresh_room.destroy
      run_jobs
      expect(may?(teacher, 'supervise')).to eq(true)
      expect(may?(teacher, 'edit')).to eq(false)
    end

    it 'ends when only a view-only classroom is left' do
      enroll
      view_room = OrganizationUnit.create!(organization: school)
      enroll(teacher_edits: false, classroom: view_room)
      fresh_room.remove_communicator(student.user_name)
      run_jobs
      expect(may?(teacher, 'supervise')).to eq(true)
      expect(may?(teacher, 'edit')).to eq(false)
    end

    it 'stays while another classroom still gives it' do
      family_adds('read_only')
      enroll
      enroll(classroom: OrganizationUnit.create!(organization: school))
      fresh_room.remove_communicator(student.user_name)
      run_jobs
      expect(may?(teacher, 'edit')).to eq(true)
    end

    it 'stays when the family gave edit access, before or after the classroom' do
      family_adds('edit')
      enroll
      family_leaves
      expect(may?(teacher, 'edit')).to eq(true)
    end

    it 'stays when the family raised the supporter to edit during the classroom' do
      family_adds('read_only')
      enroll
      family_adds('edit')
      family_leaves
      expect(may?(teacher, 'edit')).to eq(true)
    end

    it 'stays on an older link that does not record who gave it' do
      family_adds('read_only')
      enroll
      link = UserLink.generate(User.find(student.id), teacher, 'supervisor')
      link.data = link.data.slice('type', 'state', 'origin')
      link.save!
      family_leaves
      expect(may?(teacher, 'edit')).to eq(true)
    end
  end

  describe 'a staff member who leaves the school themselves' do
    def staff_leaves(before_jobs: nil)
      expect(User.find(teacher.id).process_supervisor_key("remove_supervision-#{school.global_id}")).to be_truthy
      before_jobs&.call
      run_jobs
    end

    it 'is taken out of its classrooms at once and loses the access they gave' do
      enroll
      at_once = nil
      staff_leaves(before_jobs: -> { at_once = fresh_room.supervisor?(User.find(teacher.id)) })
      expect(at_once).to eq(false)
      expect(fresh_room.allows?(User.find(teacher.id), 'view')).to eq(false)
      expect(may?(teacher, 'supervise')).to eq(false)
    end

    it "keeps a student who added them directly, and another school's classroom" do
      enroll
      User.link_supervisor_to_user(User.find(teacher.id), User.find(student.id), nil, 'edit')
      other_school = Organization.create!(settings: {'total_licenses' => 5})
      other_school.add_supervisor(teacher.user_name, false)
      other_room = OrganizationUnit.create!(organization: other_school)
      other_room.add_supervisor(teacher.user_name, true)
      run_jobs
      staff_leaves
      expect(may?(teacher, 'edit')).to eq(true)
      expect(fresh_room(other_room).supervisor?(User.find(teacher.id))).to eq(true)
    end
  end
end
