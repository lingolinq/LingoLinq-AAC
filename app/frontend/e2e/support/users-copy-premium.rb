# Creates (or resets) the synthetic local users and board e2e/copy-dialog-premium.spec.js uses.
# LOCAL DEV DATABASE ONLY: the spec clicks real buttons. Every value here is made up.
#
#   DB_USER=... bin/rails runner app/frontend/e2e/support/users-copy-premium.rb
#
# Two Basic supporters, one with premium symbols (extras) and one without, and a public board
# owned by a third user for them to copy.
require_relative 'local_e2e'
assert_local_e2e_database!

def premium_home(user, name)
  key = "#{user.user_name}/#{name.parameterize}"
  home = Board.find_by(key: key) || Board.process_new({
    'name' => name, 'key' => name.parameterize, 'public' => false, 'locale' => 'en',
    'grid' => { 'rows' => 1, 'columns' => 1, 'order' => [[1]] },
    'buttons' => [{ 'id' => 1, 'label' => 'hello' }]
  }, { user: user })
  # Copies an earlier run made: every check starts from an account with only its home board.
  Board.where(user_id: user.id).where.not(id: home.id).each(&:destroy)
  user.process_home_board({ 'id' => home.global_id, 'key' => home.key }, {})
  user.save!
  home
end

# Supporters: a communicator account opens boards in Speak Mode, without the More menu.
premium = e2e_user('e2e_copy_premium', 'board_view_style' => 'classic', 'locale' => 'en', 'role' => 'supporter')
premium.settings['subscription']['extras'] = { 'enabled' => true }
premium.settings.delete('extras_disabled')
premium.save!
premium_home(premium, 'E2E Premium Home')

plain = e2e_user('e2e_copy_no_premium', 'board_view_style' => 'classic', 'locale' => 'en', 'role' => 'supporter')
plain.settings['subscription'].delete('extras')
plain.save!
premium_home(plain, 'E2E No Premium Home')

# A supervisor with two premium communicators: one they can edit, one they can only supervise.
supervisor = e2e_user('e2e_copy_premium_sup', 'board_view_style' => 'classic', 'locale' => 'en', 'role' => 'supporter')
supervisor.settings['subscription']['extras'] = { 'enabled' => true }
supervisor.save!
premium_home(supervisor, 'E2E Premium Sup Home')
{ 'e2e_copy_premium_comm' => 'edit', 'e2e_copy_premium_view' => nil }.each do |name, type|
  comm = e2e_user(name, 'board_view_style' => 'classic', 'locale' => 'en')
  comm.settings['subscription']['extras'] = { 'enabled' => true }
  comm.save!
  premium_home(comm, "#{name.tr('_', ' ')} home")
  User.unlink_supervisor_from_user(supervisor, comm) if comm.supervisor_user_ids.include?(supervisor.global_id)
  User.link_supervisor_to_user(supervisor.reload, comm.reload, nil, type == 'edit' ? true : nil)
end

library = e2e_user('e2e_copy_premium_library', 'board_view_style' => 'classic', 'locale' => 'en')
source = Board.find_by(key: "#{library.user_name}/premium-copy-source") || Board.process_new({
  'name' => 'Premium Copy Source', 'key' => 'premium-copy-source', 'public' => true, 'locale' => 'en',
  'grid' => { 'rows' => 1, 'columns' => 2, 'order' => [[1, 2]] },
  'buttons' => [{ 'id' => 1, 'label' => 'cat' }, { 'id' => 2, 'label' => 'dog' }]
}, { user: library })

puts({ users: [premium.user_name, plain.user_name],
       extras: [premium.subscription_hash['extras_enabled'], plain.subscription_hash['extras_enabled']],
       source: source.key }.to_json)
