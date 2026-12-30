import { module, test } from 'qunit';
import Service from '@ember/service';
import EmberObject from '@ember/object';
import { render, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { setupRenderingTest } from 'frontend/tests/helpers';
import i18n from 'frontend/utils/i18n';

module('Integration | Component | one-time supervisor command', function(hooks) {
  setupRenderingTest(hooks);

  test('only the account holder sees Add Start Code', async function(assert) {
    this.owner.register('service:app-state', Service.extend({}));
    this.owner.register('service:session', Service.extend({}));
    let state = this.owner.lookup('service:app-state');
    let session = this.owner.lookup('service:session');
    let student = EmberObject.create({ id: '1_77', permissions: { edit: true, delete: true } });
    this.set('options', { user: student });
    state.set('sessionUser', { id: 'self', _actual_id: '1_77' });
    await render(hbs`<AddSupervisor @model={{this.options}} />`);
    let choices = '.md-add-supervisor__options';
    let label = i18n.t('add_start_code', 'Add Start Code');
    assert.dom(choices).includesText(label);
    session.set('as_user_id', '1_77');
    await settled();
    assert.dom(choices).doesNotIncludeText(label, 'acting as someone else');
    session.set('as_user_id', null);
    // The modeling login lacks the account permission. valet_login alone just
    // means the owner has enabled a second password on this account.
    student.set('permissions', { model: true });
    state.set('sessionUser', { id: '1_77', permissions: { model: true } });
    await settled();
    assert.dom(choices).doesNotIncludeText(label, 'restricted session');
    state.set('sessionUser', { id: '1_77', valet_login: true });
    student.set('permissions', { edit: true, delete: true });
    await settled();
    assert.dom(choices).includesText(label, 'full owner with modeling enabled');
    student.set('permissions', { edit: true });
    await settled();
    assert.dom(choices).doesNotIncludeText(label, 'limited access');
    state.set('sessionUser', { id: '1_20' });
    student.set('permissions', { edit: true, delete: true });
    await settled();
    assert.dom(choices).doesNotIncludeText(label, 'another account');
    assert.dom(choices).includesText(i18n.t('add_existing_user', 'Add an Existing User'));
  });
});
