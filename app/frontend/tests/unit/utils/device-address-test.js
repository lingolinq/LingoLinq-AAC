import { module, test } from 'qunit';
import { is_device_address, shareable_address, without_device_addresses } from 'frontend/utils/device_address';

module('Unit | Utility | device_address', function() {
  // The forms persistence.find_url hands back (services/persistence.js, capabilities.storage.fix_url).
  const device = [
    'data:image/png;base64,AAAA',
    'blob:https://app.lingolinq.com/1234',
    'file:///var/mobile/Containers/Data/pics/cat.png',
    'cdvfile://localhost/library-nosync/pics/cat.png',
    'filesystem:http://localhost/persistent/sound/cat.mp3',
    'capacitor://localhost/_capacitor_file_/pics/cat.png',
    'http://localhost/_capacitor_file_/data/pics/cat.png',
    'https://localhost/_capacitor_file_/data/pics/cat.png', // Android production (androidScheme: https)
    'http://localhost:8080/local-filesystem/Library/pics/cat.png'
  ];
  // Dev serves real addresses from http://localhost:5000, so localhost alone does not make a device address.
  const shared = [
    'https://example.com/cat.png',
    'http://localhost:5000/api/v1/images/1_2/cat.png',
    '/images/cat.png'
  ];

  test('recognises every device address form, and nothing else', function(assert) {
    assert.deepEqual(device.filter((url) => !is_device_address(url)), [], 'every device form is recognised');
    assert.deepEqual(shared.filter((url) => is_device_address(url)), [], 'no shareable address is taken for one');
    assert.false(is_device_address(null));
    assert.false(is_device_address({ url: 'data:x' }));
  });

  test('a shareable address is kept, a device address maps back through url_cache, else null', function(assert) {
    const persistence = { url_cache: { 'https://example.com/cat.png': device[5] } };
    assert.strictEqual(shareable_address(shared[0], persistence), shared[0]);
    assert.strictEqual(shareable_address(device[5], persistence), 'https://example.com/cat.png');
    assert.strictEqual(shareable_address(device[0], persistence), null);
    assert.strictEqual(shareable_address(device[5], {}), null);
  });

  test('without_device_addresses copies the entry, cleans image and sound, and drops a field with nothing to share', function(assert) {
    const persistence = { url_cache: { 'https://example.com/cat.png': device[5] } };
    const entry = { label: 'cat', image: device[5], sound: device[0], image_license: { type: 'CC' } };
    const clean = without_device_addresses(entry, persistence);
    assert.deepEqual(clean, { label: 'cat', image: 'https://example.com/cat.png', image_license: { type: 'CC' } });
    assert.notStrictEqual(clean, entry);
    assert.strictEqual(entry.image, device[5], 'the original keeps its device copy');
    assert.strictEqual(entry.sound, device[0]);
  });

  test('a kept online address is shared in place of a device copy, and never leaves itself', function(assert) {
    const entry = { label: 'cat', image: device[0], remote_image: shared[0], sound: device[5], remote_sound: device[0] };
    assert.deepEqual(without_device_addresses(entry, {}), { label: 'cat', image: shared[0] },
      'the kept image address is shared; a kept address that is itself a device copy is not');
    assert.deepEqual(without_device_addresses({ label: 'dog', image: shared[1], remote_image: shared[0] }, {}),
      { label: 'dog', image: shared[1] }, 'a shareable image stays as it is');
  });

  test('nested entries and suggestion_image are cleaned too', function(assert) {
    const entry = { label: 'cats', modifications: [{ label: 's', image: device[0] }], pre_substitution: [{ label: 'cat', sound: device[2], remote_sound: shared[0] }], suggestion_image: device[1] };
    assert.deepEqual(without_device_addresses(entry, {}),
      { label: 'cats', modifications: [{ label: 's' }], pre_substitution: [{ label: 'cat', sound: shared[0] }] });
    assert.strictEqual(entry.modifications[0].image, device[0], 'nested originals keep their device copies');
  });

  test('an entry with nothing to clean comes back unchanged', function(assert) {
    const entry = { label: 'dog', image: shared[0] };
    assert.deepEqual(without_device_addresses(entry, {}), entry);
    assert.strictEqual(without_device_addresses(null, {}), null);
  });
});
