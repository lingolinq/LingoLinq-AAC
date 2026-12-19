import { setupApplicationTest } from 'ember-qunit';
import { setupMirage } from 'ember-cli-mirage/test-support';
import { visit, settled, click } from '@ember/test-helpers';
import EmberObject, { notifyPropertyChange } from '@ember/object';
import * as QUnit from 'qunit';

/* THE SPEAK MODE SIDEBAR AND THE LANGUAGE MENU ACT ON THEIR ITEM AGAIN (2026-12-19). When #625 (2026-07-17) moved
   templates/application.hbs from {{action}} to the controller's ctrlAction, three links lost their item argument:
   a sidebar board (`{{action "jump" board.key "sidebar" board}}` became `ctrlAction "jump" "sidebar"`, so `jump`
   got the path "sidebar"), a sidebar special item (`{{action "special" board}}`, so `special` got nothing), and a
   language in the board header's globe menu (`{{action "set_locale" loc.locale}}`, so the language became
   undefined). {{action}} also prevented the link's default, and the application controller's ctrlAction does not, so
   these `href="#"` links also followed "#". This drives the REAL application template (the render the sibling
   speak-sidebar-no-theme-links-test.js uses) and checks each click reaches its action with its item and does not
   follow the link. */
QUnit.module('Acceptance | Speak Mode sidebar and language links act on their item', function(hooks) {
  setupApplicationTest(hooks);
  setupMirage(hooks);

  var sidebar_boards = [
    { name: 'Home board', key: 'tester/home', image: '', home_lock: true, level: 3 },
    { name: 'Say hello', special: true, action: ':test-only', image: '' }
  ];
  var original_prefs, prevented, on_click;

  hooks.beforeEach(function() {
    original_prefs = window.user_preferences;
    window.user_preferences = { any_user: { default_sidebar_boards: sidebar_boards } };
    prevented = [];
    // Bubble phase on window: runs after the link's own handler, so it sees whether that handler prevented the default.
    on_click = function(e) { prevented.push(e.defaultPrevented); if(!e.defaultPrevented) { e.preventDefault(); } };
    window.addEventListener('click', on_click);
  });

  hooks.afterEach(function() {
    window.removeEventListener('click', on_click);
    window.user_preferences = original_prefs;
  });

  function make_board(server, user_name, key) {
    server.create('user', { user_name: user_name });
    server.create('board', {
      key: user_name + '/' + key,
      user_name: user_name,
      buttons: [],
      grid: { rows: 1, columns: 1, order: [[null]] },
      permissions: { view: true, edit: true }
    });
  }

  async function open_speak_mode(owner, key) {
    var app_state = owner.lookup('service:app-state');
    app_state.set('current_route', 'user.board-alt.index');
    app_state.set('currentBoardState', EmberObject.create({ id: '1_2', key: key }));
    app_state.set('speak_mode', true);
    notifyPropertyChange(app_state, 'current_sidebar_boards');
    await settled();
    return app_state;
  }

  QUnit.test('a sidebar board opens that board, from the sidebar, with its settings', async function(assert) {
    assert.timeout(60000);
    make_board(this.server, 'tester', 'empty');
    await visit('/tester/board-detail/empty');
    var app_state = await open_speak_mode(this.owner, 'tester/empty');
    var jumps = [];
    var original_jump = app_state.jump_to_board;
    app_state.jump_to_board = function(new_state) { jumps.push(new_state); };
    try {
      await click('#sidebar a.sidebar_item[data-key="tester/home"]');
    } finally {
      app_state.jump_to_board = original_jump;
    }
    var jump = jumps[0] || {};
    assert.strictEqual(jumps.length, 1, 'one jump');
    assert.strictEqual(jump.key, 'tester/home', 'to the board tapped, not "sidebar"');
    assert.strictEqual(jump.source, 'sidebar', 'from the sidebar');
    assert.true(!!jump.home_lock, 'with the entry\'s home lock');
    assert.strictEqual(jump.level, 3, 'and its level');
    assert.deepEqual(prevented, [true], 'the link does not follow "#"');
  });

  QUnit.test('a sidebar special item runs with its item', async function(assert) {
    assert.expect(4);
    assert.timeout(60000);
    make_board(this.server, 'tester', 'empty');
    await visit('/tester/board-detail/empty');
    await open_speak_mode(this.owner, 'tester/empty');
    var controller = this.owner.lookup('controller:application');
    var sent = [];
    var original_send = controller.send;
    controller.send = function(name) {
      if(name === 'special') { sent.push(arguments[1]); return; }
      return original_send.apply(this, arguments);
    };
    try {
      var items = this.element.querySelectorAll('#sidebar a.sidebar_item');
      var special = Array.prototype.find.call(items, function(a) { return a.textContent.indexOf('Say hello') !== -1; });
      assert.ok(special, 'the special item rendered');
      await click(special);
    } finally {
      controller.send = original_send;
    }
    assert.strictEqual(sent.length, 1, 'special ran once');
    var item = sent[0] || {};
    assert.strictEqual(item.get ? item.get('action') : item.action, ':test-only', 'with the item tapped');
    assert.deepEqual(prevented, [true], 'the link does not follow "#"');
  });

  /* The language menu itself is not rendered here: the Basic board header does not render in this harness (board-detail
     is the only board page that settles under Mirage). So this calls the handler the menu's links are built with, as
     the template builds it, `(this.ctrlActionPrevent "set_locale" loc.locale)`, and checks it passes the language on and
     stops the link. It does NOT check the template line itself (Traci, 2026-12-19). */
  QUnit.test('the language menu handler switches to the language it is given and does not follow "#"', async function(assert) {
    assert.expect(4);
    assert.timeout(60000);
    make_board(this.server, 'tester', 'empty');
    await visit('/tester/board-detail/empty');
    var app_state = this.owner.lookup('service:app-state');
    var stashes = this.owner.lookup('service:stashes');
    var controller = this.owner.lookup('controller:application');
    var original = [app_state.get('label_locale'), app_state.get('vocalization_locale')];
    var stash_keys = ['label_locale', 'vocalization_locale', 'override_label_locale', 'override_vocalization_locale'];
    var stashed = stash_keys.map(function(k) { return stashes.get(k); });
    var event = new MouseEvent('click', { cancelable: true });
    try {
      assert.strictEqual(typeof controller.ctrlActionPrevent, 'function', 'the preventing handler exists');
      controller.ctrlActionPrevent('set_locale', 'es')(event);
      assert.strictEqual(app_state.get('label_locale'), 'es', 'the board shows in Spanish');
      assert.strictEqual(app_state.get('vocalization_locale'), 'es', 'and speaks Spanish');
      assert.true(event.defaultPrevented, 'the link does not follow "#"');
    } finally {
      app_state.set('label_locale', original[0]);
      app_state.set('vocalization_locale', original[1]);
      stash_keys.forEach(function(k, i) { stashes.persist(k, stashed[i]); });
    }
  });
});
