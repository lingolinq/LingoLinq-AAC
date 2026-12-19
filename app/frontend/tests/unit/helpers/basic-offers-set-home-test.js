import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import Service from '@ember/service';
import { setupTest } from '../../helpers';

/* ONE RULE FOR BASIC'S "SET AS HOME" (#1032, fifth review). The board header's button and the phone menu's item
 * (templates/application.hbs) wrote the same condition out twice, and the copies drifted apart once (2026-10-14).
 * Both now read this helper: offered on a board that is not the home board (and not while supervising), and not
 * while the board on screen is a Basic trial, where the trial bar (components/trial-bar.js) is the home button. */
module('Unit | Helper | basic-offers-set-home', function(hooks) {
  setupTest(hooks);

  function helperWith(owner, props) {
    owner.unregister('service:app-state');
    owner.register('service:app-state', Service.extend(Object.assign({
      currentUser: EmberObject.create({ id: '1_3', user_name: 'slp_ana' }),
      currentBoardState: { key: 'lingolinq/vocal-flair-60' },
      current_board_not_home_or_supervising: true,
      basic_try_home: null
    }, props)));
    return owner.factoryFor('helper:basic-offers-set-home').create();
  }

  test('offered on a board that is not home, outside a trial', function(assert) {
    assert.true(helperWith(this.owner, {}).compute([]));
  });

  test('not on the home board or while supervising', function(assert) {
    assert.false(helperWith(this.owner, { current_board_not_home_or_supervising: false }).compute([]));
  });

  test('not during a trial for yourself or for someone else', function(assert) {
    assert.false(helperWith(this.owner, { basic_try_home: { key: 'lingolinq/vocal-flair-60', user_id: '1_3', user_name: 'slp_ana' } }).compute([]), 'for yourself');
    assert.false(helperWith(this.owner, { basic_try_home: { key: 'lingolinq/vocal-flair-60', user_id: '1_7', user_name: 'test_student' } }).compute([]), 'for someone else');
  });
});
