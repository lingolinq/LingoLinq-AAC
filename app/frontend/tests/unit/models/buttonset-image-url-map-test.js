import { module, test } from 'qunit';
import RSVP from 'rsvp';
import LingoLinq from 'frontend/app';
import { setupTest } from '../../helpers';
import { stubOnPersistence } from '../../helpers/persistence-stub';
import { restoreStubs } from '../../helpers/jasmine';

/*
 * A stored button-set file (the remote JSON behind root_url) carries each button's picture
 * address as the server stored it, which can be the raw uploads-bucket address. Where the
 * bucket blocks public reads, that address never loads, and the offline cache never holds it:
 * offline sync stores board pictures under the CDN address (lib/json_api/image.rb best_url ->
 * Uploader.fronted_url). The server sends the bucket-to-CDN prefixes as image_url_map
 * (lib/json_api/button_set.rb) and load_buttons applies them once, so every consumer
 * (prediction rail via fix_image, find-a-button combos via find_sequence) gets the CDN address.
 * Hosts below are made up.
 */
var MAP = [
  ['https://uploads-bucket.s3.amazonaws.com/', 'https://cdn.example.test/'],
  ['https://s3.amazonaws.com/uploads-bucket/', 'https://cdn.example.test/']
];
var RAW = 'https://uploads-bucket.s3.amazonaws.com/images/1_1/will.png';
var PATH_STYLE = 'https://s3.amazonaws.com/uploads-bucket/images/1_1/you.png';
var CDN_WILL = 'https://cdn.example.test/images/1_1/will.png';
var CDN_YOU = 'https://cdn.example.test/images/1_1/you.png';
var OTHER = 'https://images.example.test/libraries/cat.png';

function stored_buttons() {
  return [
    {id: 1, label: 'will', image: RAW, image_id: 'img-will', board_id: 'board-1', depth: 0},
    {id: 2, label: 'you', image: PATH_STYLE, image_id: 'img-you', board_id: 'board-1', depth: 0},
    {id: 3, label: 'cat', image: OTHER, image_id: 'img-cat', board_id: 'board-1', depth: 0},
    {id: 4, label: 'dog', image: null, board_id: 'board-1', depth: 0},
    {id: 5, label: 'pig', board_id: 'board-1', depth: 0}
  ];
}

module('Unit | Model | buttonset image url map', function(hooks) {
  setupTest(hooks);

  hooks.afterEach(function() {
    restoreStubs();
  });

  function loaded_set(owner, map, buttons) {
    var store = owner.lookup('service:store');
    var bs = store.createRecord('buttonset', {
      id: 'board-1',
      root_url: 'https://uploads-bucket.s3.amazonaws.com/extras/buttons.json',
      full_set_revision: 'abc',
      buttons_loaded: false,
      image_url_map: map
    });
    stubOnPersistence('find_json', function() { return RSVP.resolve(buttons); });
    return bs.load_buttons().then(function() { return bs; });
  }

  test('load_buttons gives every button from a stored file its CDN address', async function(assert) {
    var bs = await loaded_set(this.owner, MAP, stored_buttons());
    var images = (bs.get('buttons') || []).map(function(b) { return b.image; });
    assert.deepEqual(images, [CDN_WILL, CDN_YOU, OTHER, null, undefined],
      'bucket addresses (both forms) move to the CDN; other hosts, null and missing stay as they were');
  });

  test('load_buttons leaves addresses alone when the server sent no map', async function(assert) {
    var bs = await loaded_set(this.owner, undefined, stored_buttons());
    var images = (bs.get('buttons') || []).map(function(b) { return b.image; });
    assert.deepEqual(images, [RAW, PATH_STYLE, OTHER, null, undefined], 'no map, no change');
  });

  test('prediction path: fix_image looks up the CDN address for a button from a stored file', async function(assert) {
    var bs = await loaded_set(this.owner, MAP, stored_buttons());
    var looked_up = [];
    stubOnPersistence('find_url', function(url) {
      looked_up.push(url);
      return url === CDN_WILL ? RSVP.resolve('data:image/png;base64,AAAA') : RSVP.reject({error: 'url not in storage'});
    });
    var will = bs.get('buttons').find(function(b) { return b.label === 'will'; });
    var you = bs.get('buttons').find(function(b) { return b.label === 'you'; });
    await LingoLinq.Buttonset.fix_image(will, []);
    await LingoLinq.Buttonset.fix_image(you, []);
    assert.deepEqual(looked_up, [CDN_WILL, CDN_YOU], 'the offline lookup key is the CDN address');
    assert.strictEqual(will.original_image, CDN_WILL, 'original_image is the CDN address');
    assert.strictEqual(will.image, 'data:image/png;base64,AAAA', 'a cached CDN entry is used');
    assert.strictEqual(you.image, CDN_YOU, 'with no cached copy the rail loads the CDN address');
  });

  test('combo path: find_sequence steps carry the CDN address from a stored file', async function(assert) {
    var bs = await loaded_set(this.owner, MAP, stored_buttons());
    var looked_up = [];
    stubOnPersistence('find_url', function(url) {
      looked_up.push(url);
      return RSVP.reject({error: 'url not in storage'});
    });
    var combos = await bs.find_sequence('will', 'board-1', null, false);
    var step_buttons = [];
    (combos || []).forEach(function(c) { (c.steps || []).forEach(function(s) { if(s.button) { step_buttons.push(s.button); } }); });
    var will = step_buttons.find(function(b) { return b.label === 'will'; });
    var will_image = will ? will.original_image : null;
    assert.ok(will, 'find_sequence found the button');
    assert.strictEqual(will_image, CDN_WILL, 'the step image is the CDN address');
    assert.notStrictEqual(looked_up.indexOf(CDN_WILL), -1, 'the offline lookup key is the CDN address');
    assert.strictEqual(looked_up.indexOf(RAW), -1, 'the raw bucket address is never looked up');
  });
});
