# Creates (or resets) the synthetic local users and boards e2e/board-copy.spec.js uses.
# LOCAL DEV DATABASE ONLY: the spec clicks real buttons and makes real copies. Every value
# here is made up.
#
#   DB_USER=... bin/rails runner app/frontend/e2e/support/users-copy.rb
#
# The copies need a Resque worker on the stack's Redis: copying a board set is a background job.
require_relative 'local_e2e'
assert_local_e2e_database!

def copy_home(user, name)
  key = "#{user.user_name}/#{name.parameterize}"
  home = Board.find_by(key: key) || Board.process_new({
    'name' => name, 'key' => name.parameterize, 'public' => false, 'locale' => 'en',
    'grid' => { 'rows' => 1, 'columns' => 2, 'order' => [[1, 2]] },
    'buttons' => [{ 'id' => 1, 'label' => 'hello' }, { 'id' => 2, 'label' => 'more' }]
  }, { user: user })
  # Copies an earlier run made: every check starts from an account with only its home board.
  Board.where(user_id: user.id).where.not(id: home.id).each(&:destroy)
  user.process_home_board({ 'id' => home.global_id, 'key' => home.key }, {})
  user.save!
  home
end

def copy_source(user, name, locale, labels, links = [])
  key = "#{user.user_name}/#{name.parameterize}"
  b = Board.find_by(key: key)
  unless b
    buttons = labels.each_with_index.map { |label, i| { 'id' => i + 1, 'label' => label } }
    links.each do |sub|
      buttons << { 'id' => buttons.length + 1, 'label' => sub.settings['name'], 'load_board' => { 'id' => sub.global_id, 'key' => sub.key } }
    end
    b = Board.process_new({
      'name' => name, 'key' => name.parameterize, 'public' => true, 'locale' => locale,
      'grid' => { 'rows' => 1, 'columns' => buttons.length, 'order' => [buttons.map { |btn| btn['id'] }] },
      'buttons' => buttons
    }, { user: user })
  end
  b
end

# Supporters: a communicator account opens boards in Speak Mode, without the More menu, and Modern
# hides Share & Print, where Make a Copy lives, from a communicator-only account.
basic = e2e_user('e2e_copy_basic', 'board_view_style' => 'classic', 'locale' => 'en', 'role' => 'supporter')
copy_home(basic, 'E2E Copy Basic Home')
modern = e2e_user('e2e_copy_modern', 'board_view_style' => 'modern', 'locale' => 'en', 'role' => 'supporter')
copy_home(modern, 'E2E Copy Modern Home')

library = e2e_user('e2e_copy_library', 'board_view_style' => 'modern', 'locale' => 'en')
# The sub-board's slug ends in "-home": #1094 fixed a copy that picked such a board as the set's top.
at_home = copy_source(library, 'Copy Source Things at Home', 'en', ['bed', 'lamp'])
source = copy_source(library, 'Copy Source', 'en', ['hello'], [at_home])
# Spanish with no translations: #1283 fixed copies of these coming out English.
spanish = copy_source(library, 'Fuente Copia', 'es', ['sombrero', 'gato'])

puts({ users: [basic.user_name, modern.user_name], source: source.key, sub: at_home.key, spanish: spanish.key }.to_json)
