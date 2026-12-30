import { module, test } from 'qunit';
import Service from '@ember/service';
import EmberObject from '@ember/object';
import { click, findAll, render, settled, fillIn } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { setupRenderingTest } from 'frontend/tests/helpers';
import i18n from 'frontend/utils/i18n';

module('Integration | Component | one-time supervisor command', function(hooks) {
  setupRenderingTest(hooks);

  hooks.beforeEach(function() {
    this.owner.register('service:app-state', Service.extend({}));
    this.owner.register('service:session', Service.extend({}));
    this.student = EmberObject.create({ id: '1_77', permissions: { edit: true, delete: true } });
    // As in ModalService.open, pass the user in the settings for this template.
    this.owner.lookup('service:modal').set('settingsFor', { 'add-supervisor': { user: this.student } });
    this.owner.lookup('service:app-state').set('sessionUser', { id: 'self', _actual_id: '1_77' });
  });

  test('only the account holder sees Add Start Code', async function(assert) {
    let state = this.owner.lookup('service:app-state');
    let session = this.owner.lookup('service:session');
    let student = this.student;
    await render(hbs`<AddSupervisor />`);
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

  test('changing from edit access to Start Code submits the code once and shows a refusal', async function(assert) {
    let sent = [];
    this.student.set('save', () => {
      sent.push(this.student.get('supervisor_key'));
      return Promise.reject({ status: 400 });
    });
    await render(hbs`<AddSupervisor />`);
    await click('#supervisor_type');
    const edit = i18n.t('edit_access', "[Modify] boards and settings, and [View] reports");
    await click(findAll('.bound-select__option').find(option => option.textContent.trim() === edit));
    assert.dom('#supervisor_type').includesText(edit);
    const label = i18n.t('add_start_code', 'Add Start Code');
    await click(findAll('.md-add-supervisor__options button').find(button => button.textContent.trim() === label));
    await fillIn('#add_start_code_key', 'school');
    await click('.md-add-supervisor .md-modal-btn--primary');
    assert.deepEqual(sent, ['start-school']);
    assert.dom('.md-add-supervisor .md-modal-btn--primary').isNotDisabled();
    assert.dom('.md-add-supervisor').includesText(i18n.t('start_code_failed', "The start code failed to process completely, and may need to be re-tried"));
  });

  for (let inline of [true, false]) {
    test('school disconnect requires the account holder in the ' + (inline ? 'inline' : 'standalone') + ' view', async function(assert) {
      this.student.setProperties({
        supervisors_or_managing_org: true, managing_orgs: [{ id: '1_23', name: 'Test school' }]
      });
      this.set('inline', inline);
      await render(hbs`<SupervisionSettings @model={{this.student}} @inline={{this.inline}} @standalone={{true}} />`);
      let control = inline ? '.ll-bento-supervision-inline .glyphicon-trash' : '.md-modal-shared-user__remove';
      assert.dom(control).exists({ count: 1 });
      this.owner.lookup('service:session').set('as_user_id', '1_77');
      await settled();
      assert.dom(control).doesNotExist('acting as someone else');
      this.owner.lookup('service:session').set('as_user_id', null);
      this.student.set('permissions', { edit: true });
      await settled();
      assert.dom(control).doesNotExist('editor of another account');
    });
  }
});
