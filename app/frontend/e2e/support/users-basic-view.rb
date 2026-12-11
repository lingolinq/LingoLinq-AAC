# Creates (or resets) the synthetic user e2e/basic-view.spec.js signs in as.
# LOCAL DEV DATABASE ONLY: the spec clicks real buttons. Every value here is made up.
#
#   DB_USER=... bin/rails runner app/frontend/e2e/support/users-basic-view.rb
#
# A supporter in the Basic view (a communicator's home page goes straight to their board instead of
# the Basic home page), who manages a made-up organization, supervises one made-up communicator and
# has a home board.
require_relative 'local_e2e'
assert_local_e2e_database!

user = e2e_user('e2e_basic_view', 'board_view_style' => 'classic', 'dashboard_layout' => 'gentle', 'locale' => 'en', 'role' => 'supporter')
communicator = e2e_user('e2e_basic_view_comm', 'board_view_style' => 'classic', 'locale' => 'en', 'role' => 'communicator')
User.link_supervisor_to_user(user, communicator, nil, true) unless user.supervisor_for?(communicator)

board = Board.find_by(key: "#{user.user_name}/view-home") || Board.process_new({
  'name' => 'View Home', 'key' => 'view-home', 'public' => false, 'locale' => 'en',
  'grid' => { 'rows' => 1, 'columns' => 2, 'order' => [[1, 2]] },
  'buttons' => [{ 'id' => 1, 'label' => 'hello' }, { 'id' => 2, 'label' => 'goodbye' }]
}, { user: user })
user.reload
user.settings['preferences']['home_board'] = { 'id' => board.global_id, 'key' => board.key, 'locale' => 'en' }
user.save!

ORG = 'E2E Basic View Org'
org = nil
Organization.find_each { |o| org = o if o.settings['name'] == ORG }
org ||= Organization.create!(settings: { 'name' => ORG })
org.add_manager(user.user_name, true) unless org.manager?(user.reload)

# The spec switches views and puts them back; start every run in Basic.
user.reload
user.settings['preferences']['board_view_style'] = 'classic'
user.save!
puts "seeded basic view e2e user (org #{org.global_id}, home #{board.key})"
