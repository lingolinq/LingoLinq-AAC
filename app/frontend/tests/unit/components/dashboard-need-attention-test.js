import { module, test } from 'qunit';
import Service from '@ember/service';
import EmberObject from '@ember/object';
import { setupTest } from '../../helpers';

/* The Need Attention card on the Modern home page (components/dashboard/authenticated-view.js
 * #attentionShown / #attentionOverflow): three rows, and "View all communicators" whenever more
 * than three are flagged (spec 2026-09-29). Kept from dashboard-compressed-home-test.js, which
 * ran these in both modes, when Compressed View was removed (2026-10-10).
 *
 * app-state is stubbed with only what these computeds read, and re-registered for each case (a bare
 * `register` over an existing service is ignored, as the view-switcher availability module notes). */
module('Unit | Component | dashboard need attention', function(hooks) {
  setupTest(hooks);

  // `flagged` supervisees whose org_status is one of ATTENTION_STATUS_IDS
  // (utils/dashboard_sections.js), which is what feeds attentionCommunicators.
  function stub(context, flagged) {
    var supervisees = [];
    for (var i = 0; i < (flagged || 0); i++) {
      supervisees.push({ user_name: 'c' + i, org_status: { state: 'unchecked' } });
    }
    context.owner.unregister('service:app-state');
    context.owner.register('service:app-state', Service.extend({
      currentUser: EmberObject.create({ preferences: {}, supervisees: supervisees }),
      feature_flags: {}
    }));
  }

  function home(context) {
    return context.owner.factoryFor('component:dashboard/authenticated-view').create();
  }

  test('Need Attention lists three and links to the rest', function(assert) {
    stub(this, 6);
    var c = home(this);
    assert.strictEqual(c.get('attentionCommunicators.length'), 6, 'six flagged');
    assert.strictEqual(c.get('attentionShown.length'), 3, 'three rows');
    assert.true(c.get('attentionOverflow'), 'a View all link');
  });

  test('Need Attention with three or fewer shows them all and no link', function(assert) {
    stub(this, 3);
    var c = home(this);
    assert.strictEqual(c.get('attentionShown.length'), 3, 'all three');
    assert.false(c.get('attentionOverflow'), 'no View all link at exactly three');
    stub(this, 2);
    assert.strictEqual(home(this).get('attentionShown.length'), 2, 'both of two');
  });

  /* The whole caseload (#1606 follow-up). The user JSON carries 10 supervisees, and a save of the
   * user puts those 10 back into `supervisees` after the model refetched the full list; the full
   * list stays in `all_supervisees`, which `known_supervisees` reads (models/user.js). Here the 10
   * are unflagged and the two flagged communicators sort after them. */
  function caseloadUser(fullListNow) {
    var first = [];
    for (var i = 0; i < 10; i++) {
      first.push({ id: 'u' + i, user_name: 'a' + i, org_status: { state: 'ok' } });
    }
    var rest = [
      { id: 'u10', user_name: 'z1', org_status: { state: 'no-home-board' } },
      { id: 'u11', user_name: 'z2', org_status: { state: 'exclamation-sign' } }
    ];
    return EmberObject.create({
      preferences: {},
      supporter_role: 'supervisor',
      supervisees: first,
      known_supervisees: fullListNow ? first.concat(rest) : first,
      full: first.concat(rest)
    });
  }

  function stubUser(context, user) {
    context.owner.unregister('service:app-state');
    context.owner.register('service:app-state', Service.extend({ currentUser: user, feature_flags: {} }));
  }

  test('Need Attention and the count cover the whole caseload, not the 10 the user record carries', function(assert) {
    stubUser(this, caseloadUser(true));
    var c = home(this);
    assert.deepEqual(c.get('attentionCommunicators').map(function(s) { return s.user_name; }), ['z1', 'z2'], 'both flagged communicators past the first 10');
    assert.true(!!c.get('sectionAvailable.attention'), 'the card is offered');
    assert.strictEqual(c.get('slpCommunicatorCount'), 12, 'the count is the whole caseload');
  });

  test('the card appears when the full caseload arrives after the first render', function(assert) {
    var user = caseloadUser(false);
    stubUser(this, user);
    var c = home(this);
    assert.false(!!c.get('sectionAvailable.attention'), 'nobody flagged in the first 10');
    assert.strictEqual(c.get('attentionCommunicators.length'), 0, 'no rows yet');
    user.set('known_supervisees', user.get('full'));
    assert.true(!!c.get('sectionAvailable.attention'), 'offered once the full list lands');
    assert.strictEqual(c.get('attentionCommunicators.length'), 2, 'both rows');
    assert.strictEqual(c.get('slpCommunicatorCount'), 12, 'the count follows');
  });
});
