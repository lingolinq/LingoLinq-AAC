import { module, test } from 'qunit';
import { setupTest } from 'frontend/tests/helpers';
import { forget_refused_preserve } from 'frontend/utils/refused_preserve';

// A replayed offline image change (services/persistence.js sync_changed) from someone who cannot
// edit the image comes back unchanged and without preserve_source_image (images_controller#update,
// json_api/image.rb). The record must not keep the value it sent (mobile #3 F5).
module('Unit | Utility | refused preserve', function(hooks) {
  setupTest(hooks);

  var image = function(store, id, attrs) {
    return store.push({data: {id: id, type: 'image', attributes: Object.assign({url: 'https://example.com/' + id + '.png'}, attrs)}});
  };

  test('clears the flag a refused replay sent', function(assert) {
    var store = this.owner.lookup('service:store');
    var record = image(store, '1_9170', {preserve_source_image: true, permissions: {user_id: '1_2', view: true}});
    assert.strictEqual(forget_refused_preserve('image', {preserve_source_image: true}, record, store), record);
    assert.notStrictEqual(record.get('preserve_source_image'), true);
  });

  test('keeps the flag when the person could edit the image', function(assert) {
    var store = this.owner.lookup('service:store');
    var record = image(store, '1_9171', {preserve_source_image: true, permissions: {edit: true}});
    forget_refused_preserve('image', {preserve_source_image: true}, record, store);
    assert.true(record.get('preserve_source_image'));
  });

  test('leaves other records and replays that did not send the flag alone', function(assert) {
    var store = this.owner.lookup('service:store');
    var record = image(store, '1_9172', {preserve_source_image: true, permissions: {view: true}});
    forget_refused_preserve('board', {preserve_source_image: true}, record, store);
    forget_refused_preserve('image', {label: 'x'}, record, store);
    assert.true(record.get('preserve_source_image'));
    assert.strictEqual(forget_refused_preserve('image', {preserve_source_image: true}, null, store), null);
  });
});
